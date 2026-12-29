# ts-api

> Use a TypeScript file as an RPC spec.

`@dldc/ts-api` lets you define your API as a regular TypeScript file. The same
file is used on the server (to validate inputs/outputs and dispatch to
resolvers) and on the client (to get a fully type-safe function caller). No code
generation, no build step.

## TL;DR

1. Write a TypeScript file that defines your API (a tree of namespaces whose
   leaves are functions).
2. On the server: `parse` the file, write resolvers, create an engine.
3. On the client: build a query proxy with `query` and call functions — or use
   one of the bundled transports/clients.

## Benefits

- **Type-safe client without a build step** — a typed Proxy records the path
  and arguments; types flow directly from your schema.
- **Input and output validation** — arguments and return values are validated
  against [valibot](https://valibot.dev/) schemas generated from your types.
- **Single source of truth** — your TypeScript file is the spec. No separate
  schema language, no codegen.
- **Transport-agnostic core** — use the core engine directly or add the
  bundled HTTP, SSE, web or standard layers.

## Installation

```sh
npm install @dldc/ts-api
# or
pnpm add @dldc/ts-api
```

## Permissions

`parse` is pure: it takes the schema **source text** and does no file-system
access, so it runs in Node, the browser and edge runtimes. No special
permissions or flags are required.

The parser it imports (`@lezer/lr`) reads one environment variable, `LOG`, at
load time for optional debug logging. You do not need to set it for normal use.

In Node, you are responsible for loading the schema file yourself, or use
`parseFromFile` from `@dldc/ts-api/server/filesystem`. The rest of the library
is pure and needs no permissions.

## Quick start

### 1. Define your API

```ts
// api/schema.ts
export interface User {
  id: string;
  name: string;
}

export interface Graph {
  users: {
    list: () => User[];
    byId: (id: string) => User;
    create: (name: string) => User;
  };
  version: () => string;
}
```

### 2. Set up the server

```ts
// server.ts
import { resolve } from "node:path";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { createEngine, fn } from "@dldc/ts-api/server";
import type { Graph } from "./api/schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"));

export const engine = createEngine({
  graph,
  entries: ["Graph"], // root interface name(s) in your schema file
  resolvers: [
    fn(graph.Graph.users.list, () => [
      { id: "1", name: "Alice" },
      { id: "2", name: "Bob" },
    ]),
    fn(graph.Graph.users.byId, (_ctx, [id]) => ({ id, name: "Alice" })),
    fn(graph.Graph.version, () => "1.0.0"),
  ],
});
```

### 3. Set up the client

```ts
// client.ts
import { query, queryToObject, type TQuery } from "@dldc/ts-api/client";
import type { Graph } from "./api/schema.ts";

const q = query<{ Graph: Graph }>();

async function executeQuery<R>(query: TQuery<R>): Promise<R> {
  const { path, args } = queryToObject(query);
  const res = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, args }),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

const version = await executeQuery(q.Graph.version()); // string
const users = await executeQuery(q.Graph.users.list()); // User[]
const user = await executeQuery(q.Graph.users.byId("1")); // User
```

## Core concepts

### The schema file

A ts-api schema is a TypeScript file containing `interface` and `type`
declarations. One or more interfaces (the **entries**) serve as the roots of
your API tree. The leaves are functions — each function is an RPC endpoint.

```ts
interface Graph {
  users: {
    list: () => User[]; // endpoint
    byId: (id: string) => User; // endpoint
  };
  version: () => string; // endpoint
}
```

You can declare as many entry interfaces as you like; each becomes an
independent root. Pass their names to `createEngine({ entries })`, and every
query path must start with one of them.

**Rules:**

1. **Top-level declarations must be `interface` or `type` aliases.**
2. **Function return types must not contain functions.** To expose nested
   operations, use a namespace property instead of returning a callable object.
3. **Namespace properties must be functions or sub-namespaces.** A bare data
   field such as `version: string` is not an endpoint; use `version: () => string`.

ts-api supports a subset of TypeScript syntax; see
[Supported types](#supported-types).

### Generics

Generic interfaces and type aliases are supported. Type parameters are inferred
from each usage:

```ts
export interface Paginated<T> {
  data: T[];
  total: number;
}

export interface Graph {
  todos: () => Paginated<TodoItem>;
  createMany: (items: Paginated<TodoItem>) => TodoItem[];
}
```

On the server, resolvers receive and return the concrete instantiation:

```ts
fn(graph.Graph.createMany, (_ctx, [items]) => {
  // items is Paginated<TodoItem>
  return items.data;
});
```

### Generic wrapper middleware

A generic type alias is resolved through every usage in the graph, so you can
wrap a whole category of endpoints in one middleware:

```ts
export type Admin<T> = T;

export interface Graph {
  users: {
    create: () => null;
    admin: Admin<{ delete: () => null }>;
  };
  files: {
    admin: Admin<() => null>;
  };
}
```

Attach one resolver to the generic type itself; it runs before every endpoint
wrapped in `Admin<...>`:

```ts
resolver(graph.Admin, (ctx, next) => {
  if (currentUser().role !== "admin") {
    throw new Error("Forbidden: admin only");
  }
  return next(ctx);
});
```

Reference `graph.Admin` directly, so list `Admin` in the type map used with
`parse` / `parseFromFile` (see below). Namespace middlewares wrap these guards
in turn: `namespace → graph.Admin guard → endpoint fn`.

### Type maps

By default, pass the entry type(s) directly, as `{ Graph: Graph }`. Everything
reachable from the entries is typed structurally, so you rarely need to list
every type.

Add a top-level type to the map only when a resolver references that type
directly outside the entry tree, such as `resolver(graph.Admin, ...)`:

```ts
const graph = parseFromFile<{ Graph: Graph; Admin: Admin<any> }>(
  resolve("./api/schema.ts"),
);
```

### The query format

Calling a function on the client produces a `TQuery<R>` containing:

- `path`: navigation path to the function, e.g. `["Graph", "users", "byId"]`.
- `args`: arguments array, e.g. `["1"]`.
- `RESULT` (phantom): the return type `R`, for inference.

`queryToObject(query)` extracts `{ path, args }` for serialization.

### The engine

`createEngine` takes:

- `graph` — the result of `parse`.
- `entries` — root interface names queries may start from.
- `resolvers` — an array of resolvers.
- `validateOutput` (optional, default `true`) — set to `false` to skip
  return-value schema validation.

It returns an engine exposing `graph`, `entries`, `run({ path, args }, extendsCtx?)`
and `runIterable({ path, args }, extendsCtx?)` (used by streaming transports).

`engine.run` validates that `path[0]` is a configured entry, navigates the
graph collecting resolvers, validates `args`, runs the composed middleware
chain, validates the return value (unless `validateOutput: false`), and returns
the value.

## Resolvers

Resolvers are functions attached to nodes in the graph:

- **`fn`** — a simple resolver that receives typed args and returns a value.
- **`resolver`** — a middleware-style resolver with `next` for wrapping.

Both use the `@dldc/stack` context system for dependency injection and shared
state.

```ts
import { fn, resolver } from "@dldc/ts-api/server";

// Simple resolver: (ctx, args) => value
const byId = fn(graph.Graph.users.byId, (_ctx, [id]) => db.findUser(id));

// Middleware resolver: (ctx, next) => value
const users = resolver(graph.Graph.users, async (ctx, next) => {
  console.log("before");
  const value = await next(ctx);
  console.log("after");
  return value;
});
```

Resolvers attached to parent namespaces run before child resolvers. Multiple
middlewares can be attached to the same node and run in order; the last one
returns a value. `next(ctx)` returns the downstream value.

> **Literals:** TypeScript widens string/number literals through the generic
> resolver type. When a resolver returns a literal union, use `as const` or
> annotate the expected type, e.g. `fn(graph.Graph.role, () => "admin" as const)`.

### Sharing data between resolvers

Use `@dldc/stack` keys to share data through the context. For example, load data
once in a namespace resolver and read it in child resolvers:

```ts
import { createKey, fn, resolver } from "@dldc/ts-api/server";

const AppKey = createKey<{ name: string; version: string }>("App");

resolver(graph.Graph.apps, (ctx, next) => {
  const app = db.getApp();
  return next(ctx.with(AppKey.Provider(app)));
});

fn(graph.Graph.apps.byId, (ctx, [id]) => {
  const app = ctx.getOrFail(AppKey.Consumer);
  return { appName: app.name, todos: db.getTodos(id) };
});
```

### Request-scoped context

`engine.run` accepts an optional second argument that extends the context
before resolvers run — useful for authenticated users, request IDs, etc.:

```ts
const AuthKey = createKey<{ id: string; name: string }>("auth");

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    resolver(graph.Graph.users, (ctx, next) => {
      const _user = ctx.getOrFail(AuthKey.Consumer);
      return next(ctx);
    }),
    fn(graph.Graph.auth, (ctx) => ctx.getOrFail(AuthKey.Consumer)),
  ],
});

const result = await engine.run(
  { path, args },
  (ctx) => ctx.with(AuthKey.Provider(currentUser)),
);
```

## Builtins

ts-api parses only the schema source file; it does not resolve imports or
global types. Any type that is not an `interface` or `type` declared in that
file needs a **builtin** so ts-api knows how to validate it at runtime — for
example globals like `Date`, imported types like `Temporal.PlainDate`, or opaque
aliases.

An imported type is treated as a builtin: ts-api does not follow imports into
other files, so a type imported from another module must be registered by the
name used in the schema, just like a global type.

A builtin provides a valibot schema for runtime validation. The type is opaque to
ts-api (treated as a leaf, not introspected). Builtins are **validation-only**:
they carry no serialization or transport metadata.

> **Encoding is separate:** ts-api validates values at runtime but does not
> serialize them. JSON-compatible types need no extra setup. The `web` and
> `standard` presets include codecs for built-in non-JSON types such as `Date`
> and `Temporal.PlainDate`. Custom builtins can still be added to standard
> schemas with `createBuiltins`, but their values must be serializable by the
> selected standard codec. Custom wire types require a codec such as
> `createWebCodec({ customTypes })` with the `web` transport. See
> [Transport and encoding](#transport-and-encoding).

### Using `Date`

`Date` is included in the default builtins — no extra setup is needed:

```ts
export interface Graph {
  now: () => Date;
  formatDate: (date: Date) => string;
}
```

### Custom and generic builtins

Match builtins by name. Both simple identifiers (`Date`, `PlainDate`) and
qualified names (`Temporal.PlainDate`) are supported:

```ts
// api/builtins.ts
import { builtin } from "@dldc/ts-api/server";
import * as v from "valibot";

export const PlainDateBuiltin = builtin<Temporal.PlainDate>({
  getSchema: () => v.instance(Temporal.PlainDate),
});
```

Register it on the server under the same name used in the schema:

```ts
import { createBuiltins, parse } from "@dldc/ts-api/server";
import { PlainDateBuiltin } from "./api/builtins.ts";

const builtins = createBuiltins({
  "Temporal.PlainDate": PlainDateBuiltin,
});

const graph = parse<{ Graph: Graph }>(source, { builtins });
```

`createBuiltins` includes the default builtins (`Date`) and lets you add,
override, or remove entries (`Name: null`).

A builtin can be generic. `getSchema` receives the valibot schemas of the type
arguments, in order (an empty array for non-generic uses), so it can build a
schema for each concrete instantiation:

```ts
export const PageBuiltin = builtin<Page<unknown>>({
  getSchema: (params) => {
    if (params.length !== 1) {
      throw new Error("Page expects exactly one type argument");
    }
    return v.object({ items: v.array(params[0]), cursor: v.string() });
  },
});
```

Enforcing the expected number of type arguments is the builtin's responsibility.
Because builtins are matched by name, a builtin name must not also be declared
as an interface/type alias in the schema file (declared types win).

### Missing builtins

If a referenced type is neither declared in the file nor registered as a
builtin, `parse` fails fast by default. Both imported and global types count as
builtins:

```ts
// schema.ts
import type { Pokemon } from "./types.ts";

export interface Graph {
  getPokemon: (id: string) => Pokemon; // imported type → builtin "Pokemon"
  source: () => URL; // global type → builtin "URL"
}
```

With no builtins registered, this schema fails:

```ts
parse(source);
// Error: Missing builtin types: Pokemon, URL. Register them with createBuiltins()
// or set missingBuiltinAction to 'warn' or 'ignore'.
```

Both `Pokemon` (imported) and `URL` (global) need builtins here. `Date` is the
only builtin provided by default; the web and standard presets provide `URL`
and the other web types via `webBuiltins` / `standardBuiltins`.

Use `missingBuiltinAction` to opt out:

- `"throw"` (default) — throw at parse time.
- `"warn"` — auto-register the type with an `unknown` schema and warn.
- `"ignore"` — auto-register the type with an `unknown` schema silently.

Pass an object `{ input, output }` to use different actions for function
arguments vs return values. A type used on both sides uses the stricter action
(`throw` > `warn` > `ignore`).

```ts
const graph = parse(source, {
  missingBuiltinAction: { input: "throw", output: "warn" },
});
```

> **Security warning:** an auto-registered **input** validates against
> `unknown`, so anything passes and reaches your resolvers unchecked. Prefer a
> real builtin or keep `"throw"` for client-supplied inputs. Outputs are
> produced by your own resolvers, so this risk does not apply to them.

## Supported types

| TypeScript construct                               | Supported | Notes                                  |
| -------------------------------------------------- | --------- | -------------------------------------- |
| `string`, `number`, `boolean`                      | ✅        | Primitives                             |
| `null`                                             | ✅        | Literal null                           |
| String literals (`"admin" \| "user"`)              | ✅        | Unions of string literals              |
| Number/boolean literals                            | ✅        |                                        |
| Arrays (`T[]`)                                     | ✅        |                                        |
| Nullable (`T \| null`)                             | ✅        |                                        |
| Objects (`{ foo: string }`)                        | ✅        | Inline type literals                   |
| Interfaces                                         | ✅        | Named, reusable                        |
| Type aliases                                       | ✅        | Including unions                       |
| References to other interfaces                     | ✅        | `ref: OtherInterface`                  |
| Generics                                           | ✅        | `interface Paginated<T> { data: T[] }` |
| Optional properties (`foo?: string`)               | ✅        |                                        |
| Functions `(arg: T) => R`                          | ✅        | RPC endpoints                          |
| Function return types containing functions         | ❌        | Rejected at parse time                 |
| Recursive types (`interface Node { next?: Node }`) | ❌        | Rejected at parse time                 |
| `undefined`                                        | ❌        | Use `null` instead                     |
| `void`                                             | ❌        | Use `null` instead                     |
| Methods on interfaces                              | ❌        | Use `prop: () => T` instead            |

## API reference

### Client (`@dldc/ts-api/client`)

- `query<Types>()` — creates the type-safe proxy:
  `const q = query<{ Graph: Graph }>(); q.Graph.users.byId("1")`.
- `queryToObject<R>(query: TQuery<R>)` — extracts `{ path, args }`.
- Types: `TQuery<R>`, `TQueryRequest` (`{ path: string[]; args: unknown[] }`),
  `TQueryOf<T>`.

### Server (`@dldc/ts-api/server`)

#### `parse<Types>(source, options?)`

Parses the **source text** of a TypeScript schema into a graph. Pure and
browser-safe. Options:

- `builtins` — a builtins graph from `createBuiltins`; defaults to
  `DEFAULT_BUILTINS_GRAPH` (includes `Date`).
- `missingBuiltinAction` — `"throw"` (default), `"warn"`, `"ignore"`, or
  `{ input, output }`; see [Missing builtins](#missing-builtins).

#### `parseFromFile(path, options?)` and `readSchemaFile(path)`

From `@dldc/ts-api/server/filesystem` (Node/Deno only, not browser-safe).
`parseFromFile` reads the file and calls `parse(source, options)`;
`readSchemaFile` returns the file contents as a string.

#### `createEngine(options)`

Takes `graph`, `entries`, `resolvers` and optional `validateOutput` (default
`true`). Returns `{ graph, entries, run, runIterable }`.

#### `fn(path, resolver)` and `resolver(path, ...middlewares)`

`fn` attaches `(ctx, args) => value`. `resolver` attaches
`(ctx, next) => value` middleware. `next(ctx)` returns the downstream value.

#### `ApiContext` and `createKey<T>(name)`

`ApiContext` extends `@dldc/stack`'s `Stack`. Methods include:

- `ctx.getInputOrFail(graph)` — validated arguments typed to the endpoint.
- `ctx.get(key.Consumer)` / `ctx.getOrFail(key.Consumer)` — read shared state.
- `ctx.with(key.Provider(value))` — set shared state.

`createKey` creates a typed context key and is re-exported from `@dldc/stack`.

#### `createBuiltins(config)` and `builtin<T>(config)`

`builtin<T>({ getSchema })` defines a validation-only builtin (`getSchema`
receives the valibot schemas of the type arguments). `createBuiltins` builds a
builtins graph, merging the default `Date` builtin and allowing overrides or
removal via `null`.

#### `getStructure(graph)` and `extractApi(graph, entries)`

- `getStructure(graph)` returns the raw parsed `TRootStructure` with `types`,
  `builtins` and `mode` (`"graph"` or `"builtins"`).
- `extractApi(graph, entries)` returns a JSON-serializable `ApiTree` with
  `entries` (namespaces/endpoints with `path`, `comment`, `arguments`,
  `returns`) and `types` (`ApiTypeDeclaration`s). `ApiType` covers primitives,
  literals, arrays, nullables, unions, objects, refs, builtins and functions,
  preserving generic arguments in `params`.

#### Errors

ts-api uses `@dldc/erreur`:

- **`GraphClientErreur`** (`@dldc/ts-api/server`) — client-caused query errors:
  `ArgsValidationFailed` and `InvalidEntry`.
- **`GraphServerErreur`** — server implementation errors, such as
  `InvalidResolvedValue`.
- **`CodecErreur`** — codec encode/decode/configuration errors; data carries
  `code` plus optional `tag`/`path`. Exported from the web and zenjson codec
  subpaths and `@dldc/ts-api/standard/codecs` (they share one error store).

```ts
import { GraphClientErreur } from "@dldc/ts-api/server";

try {
  await engine.run({ path, args });
} catch (err) {
  const data = GraphClientErreur.get(err);
  if (data?.kind === "ArgsValidationFailed") {
    // data.issues — valibot issues
  }
}
```

## Transport and encoding

### On top of the core

On top of the core (`parse`, `createEngine`, `builtins`), ts-api provides
optional layers that can be used independently:

- **Transports** — ease sending and receiving queries and results over HTTP.
- **Codecs** — transform values and allow you to use non-JSON data over HTTP.
- **Standard presets** — combine the `web` transport, the strict `"web"` codec,
  validation-only `standardBuiltins` and discovery into a ready-to-use setup.

The core itself is transport-agnostic and does not serialize values itself. The
client produces a `TQuery<R>` which you turn into `{ path, args }` with
`queryToObject`; `engine.run` accepts `{ path, args }` and returns a plain
value.

> **Security:** ts-api validates the structure of incoming `args` against your
> schema, but does not impose payload-size, rate or path-length limits itself.
> Enforce body limits, rate limiting and authentication at the transport layer
> before calling the engine.

### Sending queries yourself

When all values are pure JSON, you can implement a minimal transport yourself —
for example, POST a JSON object `{ path, args }`:

```ts
// Client
async function executeQuery<R>(query: TQuery<R>): Promise<R> {
  const { path, args } = queryToObject(query);
  const res = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, args }),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

// Server
async function handler(req: Request): Promise<Response> {
  const { path, args } = await req.json();
  return Response.json(await engine.run({ path, args }));
}
```

This is an example of a hand-written JSON-only transport, not a fixed ts-api
wire format: each transport defines its own framing and encoding. For non-JSON
values, use a codec or one of the bundled transports; see
[Codecs and non-JSON values](#codecs-and-non-json-values).

### Bundled transports

Each transport is split into `client` and `server` subpaths and is optional:

| Transport  | Use case                                        | Client returns                     |
| ---------- | ----------------------------------------------- | ---------------------------------- |
| **`http`** | simple POST request/response JSON               | `Promise<R>`                       |
| **`sse`**  | streaming endpoints (async generator resolvers) | `AsyncIterable<R>`                 |
| **`web`**  | queries, mutations and streams behind one URL   | `Promise<R>` or `AsyncIterable<R>` |

All three transports accept an optional codec: `http` and `sse` default to
`jsonCodec` (identity JSON), while `web` defaults to the strict `webCodec`.
The `standard` preset is not a transport: it builds on `web`, adding discovery
and the strict web codec. See [The `standard` preset](#the-standard-preset).

#### The `http` transport

Client: `execQuery(query, input, init?, codec?)` POSTs `{ path, args }` and
resolves to the decoded result. `input` can be a URL, string or `Request`.

```ts
import { query } from "@dldc/ts-api/client";
import { execQuery } from "@dldc/ts-api/transports/http/client";

const client = query<{ Graph: Graph }>();
const result = await execQuery(client.Graph.users.byId("1"), "https://api");
```

Server: `handleQuery(engine, request, { codec?, maxBodyBytes? })` parses the
request body, validates and runs the query, and returns the encoded result
value. Malformed bodies/decode errors throw a `TransportError` with status 400,
body limits 413, and resolver/encode failures 500. `parseBody(body)` is also
exported for validating a `{ path, args }` payload yourself.

```ts
import { handleQuery, TransportError } from "@dldc/ts-api/transports/http/server";

async function handler(request: Request): Promise<Response> {
  try {
    const result = await handleQuery(engine, request);
    return Response.json(result);
  } catch (error) {
    if (error instanceof TransportError && error.status !== undefined) {
      return Response.json(error.body ?? { message: error.message }, {
        status: error.status,
      });
    }
    throw error;
  }
}
```

The codec applies to `args` and the result, not the `{ path, args }` envelope.

#### The `sse` transport

Same `{ path, args }` POST, with a `text/event-stream` response. Use it for
endpoints whose resolvers return an async generator:

```ts
import { query } from "@dldc/ts-api/client";
import { execQuery } from "@dldc/ts-api/transports/sse/client";

const client = query<{ Graph: Graph }>();
for await (
  const app of execQuery(client.Graph.apps.all(), "http://localhost:8000")
) {
  console.log(app);
}
```

`execQuery` returns an `AsyncIterable<R>`. Each SSE `message` event is decoded
and yielded; a server `error` event is thrown as a `TransportError`.

Server: `handleQuery(engine, request, { codec?, maxBodyBytes? })` runs
`engine.runIterable` and returns a `text/event-stream` `Response`. Each yielded
value is an SSE `message` event; errors are `error` events. Streaming is lazy:
nothing runs until the client reads, and it stops when the client stops
iterating. The optional codec applies to args, streamed values and error
payloads. Exports: `handleQuery`, `encodeSSEEvent`, `TransportError`.

#### The `web` transport

The `web` transport mixes queries and SSE streams behind one endpoint and
**enforces** the endpoint kind declared by markers in the schema:

- `QueryResult<T>` → **query**: GET with AQF-encoded args, or POST fallback.
- `MutationResult<T>` → **mutation**: POST only.
- `StreamResult<T>` → **stream**: POST with `Accept: text/event-stream` (SSE).

Marker kinds are fixed by the web transport (`WEB_MARKER_KINDS`); there is no
marker override option. Wrong methods return `405`, wrong streaming `Accept`
headers `406`, size limits `413`/`414`, malformed/decode errors `400`, and
resolver/encode failures `500`.

Schema, builtins and resolvers:

```ts
// schema.ts
import type {
  MutationResult,
  QueryResult,
  StreamResult,
} from "@dldc/ts-api/transports/web/types";

export interface Graph {
  aQuery: (foo: string, bar: number) => QueryResult<string>;
  aMutation: (id: string) => MutationResult<boolean>;
  aStream: (topic: string) => StreamResult<number>;
}
```

Core `parse` / `parseFromFile` are transport-agnostic and never auto-inject
transport builtins. Register the web preset explicitly:

```ts
import { resolve } from "node:path";
import { createBuiltins } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...webBuiltins }),
});
```

`webBuiltins` contains validation-only builtins for `QueryResult`,
`MutationResult`, `StreamResult`, `Date`, `BigInt`, `URL`, `RegExp` and the
eight `Temporal.*` types. Add, override or remove entries in the same
`createBuiltins` call (`Name: null`).

Resolvers use the typed helpers from `@dldc/ts-api/transports/web/resolvers`
(they wrap `fn` and unwrap the phantom marker return type):

```ts
import {
  mutationResolver,
  queryResolver,
  streamResolver,
} from "@dldc/ts-api/transports/web/resolvers";

const resolvers = [
  queryResolver(graph.Graph.aQuery, (_ctx, [foo, bar]) => `${foo}${bar}`),
  mutationResolver(graph.Graph.aMutation, (_ctx, [id]) => id === "keep"),
  streamResolver(graph.Graph.aStream, (_ctx, [topic]) => (async function* () {
    for (let i = 0; i < 3; i++) yield i + topic.length;
  })()),
];
```

Server: mount one route with `handleWeb(engine, request, options)`:

```ts
import { handleWeb } from "@dldc/ts-api/transports/web/server";

async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) {
    return new Response("Not found", { status: 404 });
  }
  return handleWeb(engine, request, { basePath: "/api" });
}
```

`handleWeb` options: `basePath`, `extendsCtx` (forwarded to `engine.run` /
`engine.runIterable`), `codec` (defaults to `webCodec`), `maxBodyBytes` (default
1 MiB) and `maxUrlLength` (default 8192). Client: `execQuery`, `execMutation` and
`execStream` from `@dldc/ts-api/transports/web/client`; each takes an optional
4th `codec` argument. `execQuery` encodes args once, builds an AQF GET URL and
self-checks that it round-trips, falling back to POST with the already-encoded
args when the URL is too long (client default 2000 characters) or the check
fails. See the
[web transport README](https://github.com/dldc-packages/ts-api/blob/main/src/transports/web/README.md)
for details.

### Codecs and non-JSON values

Transports send JSON; a codec's `encode`/`decode` bridge non-JSON values. The
independent codec subpaths are:

- **`jsonCodec`** — `@dldc/ts-api/codecs/json`: permissive identity codec, the
  default for `http` and `sse`.
- **`createZenjsonCodec(zenjsonTypes, options?)` / `zenjsonCodec`** —
  `@dldc/ts-api/codecs/zenjson`: strict zenjson-backed codec built from
  explicit zenjson custom types (`{ name, check, sanitize, restore }`), with
  optional `maxDepth` / `maxNodes` limits.
- **`webCodec` / `createWebCodec(options?)` / `webCustomTypes`** —
  `@dldc/ts-api/codecs/web`: the strict codec named `"web"` and the default
  for the `web` transport. It handles plain JSON plus `Date`, `BigInt`, `URL`,
  `RegExp`, special numbers (`NaN`, `Infinity`, `-Infinity`, `-0`),
  `undefined` and the eight `Temporal.*` types.
  `Map`, `Set`, `Error`, unknown tags and other non-JSON values are rejected
  with `CodecErreur` data (`code`, optional `tag`/`path`).

`createWebCodec(options?)` accepts `{ name?, temporal?, customTypes?,
includeDefaults?, allowTags?, maxDepth?, maxNodes? }`. Custom types are passed
explicitly via `customTypes`. The strict `"web"` codec is canonical in
`@dldc/ts-api/codecs/web`; `@dldc/ts-api/standard/codecs` owns the standard
preset exports and re-exports the codec APIs.

The codec must match on both sides. `http` and `sse` default to `jsonCodec`,
while `web` defaults to `webCodec`; pass matching codecs explicitly when
overriding the default or adding custom types:

```ts
import { webCodec } from "@dldc/ts-api/codecs/web";

const result = await execMutation(
  client.Graph.aMutation("id"),
  baseUrl,
  undefined,
  webCodec,
);

return handleWeb(engine, request, { basePath: "/api", codec: webCodec });
```

Temporal values restore through the codec's `temporal` namespace; without one,
the codec lazily looks up `globalThis.Temporal` and throws
`CodecErreur` with code `TemporalUnavailable` if unavailable. ts-api never
imports a Temporal polyfill at runtime.

Custom value types pair a validation-only builtin with a separate custom type
descriptor (`defineCustomType` with `tag`, `check`, `serialize`,
`deserialize`), passed explicitly to `createWebCodec` on both sides. This is
available through `@dldc/ts-api/codecs/web` and the `web` transport, not the
standard preset:

```ts
import * as v from "valibot";
import { builtin, createBuiltins, parse } from "@dldc/ts-api/server";
import {
  createWebCodec,
  defineCustomType,
} from "@dldc/ts-api/codecs/web";

const pointCustomType = defineCustomType<Point, [number, number]>({
  tag: "point",
  check: (value): value is Point => value instanceof Point,
  serialize: (value) => [value.x, value.y],
  deserialize: (value) => new Point(value[0], value[1]),
});

const graph = parse(source, {
  builtins: createBuiltins({
    Point: builtin<Point>({ getSchema: () => v.instance(Point) }),
  }),
});

const codec = createWebCodec({ customTypes: [pointCustomType] });
```

### The `standard` preset

The `standard` preset builds on the `web` transport and makes the API
self-describing: `GET <baseUrl>` (with no endpoint path) returns a plain-JSON
discovery document, while every other request is handled by `handleWeb`. See
the
[standard preset README](https://github.com/dldc-packages/ts-api/blob/main/src/standard/README.md)
for the full reference.

It bundles `standardBuiltins` (the same validation-only entries as
`webBuiltins`), re-exports the strict web codec APIs and owns `standardCodecs`,
`standardBuiltins` and `standardZenjsonTypes` (the web codec's default custom
types). Endpoints still use the `QueryResult` / `MutationResult` /
`StreamResult` markers and the web resolver helpers. The standard preset only
selects the canonical `"web"` or `"json"` codecs; it does not accept codec
implementations or custom wire types.

```ts
import { resolve } from "node:path";
import { createBuiltins, createEngine } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { handleStandard } from "@dldc/ts-api/standard/server";
import { standardBuiltins } from "@dldc/ts-api/standard/codecs";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...standardBuiltins }),
});
const engine = createEngine({ graph, entries: ["Graph"], resolvers });

async function handler(req: Request): Promise<Response> {
  return await handleStandard(engine, req, { basePath: "/api" });
}
```

`handleStandard(engine, request, options)` accepts the `handleWeb` options plus
`codec` (`"web"` by default or `"json"`, resolved through `standardCodecs`) and
`temporal` (runtime Temporal namespace for the `"web"` codec). Arbitrary codec
implementations and `customTypes` are not accepted; invalid codec names throw
`Unsupported codec ...`. Discovery is returned for `GET /api` or `GET /api/`;
other methods on that URL return `405` with `Allow: GET`.
`createStandardDiscovery(engine, options?)` returns the discovery document
directly and likewise only accepts the canonical `"web" | "json"` codec names.

The protocol v1 discovery document is minimal and always plain JSON:

```json
{
  "protocolVersion": 1,
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

- `protocolVersion` is `STANDARD_PROTOCOL_VERSION` (`1` from
  `@dldc/ts-api/standard/types`); clients reject unknown versions.
- `codec` is the codec name for endpoint calls (`"web"` by default, or
  `"json"`). It does not apply to the discovery document itself.
- `api` is the `ApiTree` produced by `extractApi(graph, engine.entries)`.

Endpoint marker kinds and the standard web custom types are fixed by the
protocol version and are not repeated in discovery; builtins appear only as
`{ kind: "builtin", name, params }` nodes in `api`. Standard schemas can still
be extended with `createBuiltins`, but custom builtins must produce values that
the selected standard codec can serialize: `"json"` transfers values through
JSON as-is (so non-JSON values can lose their runtime type and create a
TypeScript client type mismatch), while `"web"` throws `CodecErreur` for
unsupported runtime data types such as `Map`, `Set`, `Error`, or custom class
instances. Custom wire types (`defineCustomType`, `customTypes`, codec
overrides) remain available through `@dldc/ts-api/codecs/web` and the `web`
transport, not the standard preset.

#### Standard client

`@dldc/ts-api/standard/client` exports `fetchDiscovery`, `createStandardClient`,
`TStandardClient`, `TStandardTypedClient`, `TStandardTypedClientOf` and
`TStandardClientOptions`. `fetchDiscovery(baseUrl, init?)` GETs the base URL,
validates the document and rejects unknown protocol versions.

`createStandardClient` is synchronous and returns the client immediately in one
of two modes. Discovery is fetched lazily before the first request (a single
shared fetch for concurrent requests), and the advertised codec and endpoint
kinds are resolved automatically. `await client.getDiscovery()` returns the
cached discovery, and `await client.refreshDiscovery()` force-refetches it and
updates the client's codec and endpoint metadata.

**Static typed client** — pass the Graph type as a type argument:

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";
import type { Graph } from "./schema.ts";

const client = createStandardClient<{ Graph: Graph }>(baseUrl);

const result = await client.Graph.aQuery("foo", 123); // Promise<string>
const changed = await client.Graph.aMutation("id"); // Promise<boolean>

for await (const value of client.Graph.aStream("topic")) {
  console.log(value); // number
}
```

Queries and mutations return `Promise<Result>`; streams return
`AsyncIterable<Result>`. The static client also exposes `baseUrl`,
`getDiscovery()`, `refreshDiscovery()` and the dynamic `exec` / `stream` escape
hatches.

**Dynamic schema-less client** — omit the type argument to execute endpoints by
raw path and args:

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";

const client = createStandardClient(baseUrl);
const discovery = await client.getDiscovery();

const result = await client.exec<string>(["Graph", "aQuery"], ["foo", 123]);
const changed = await client.exec<boolean>(["Graph", "aMutation"], ["id"]);
for await (const value of client.stream<number>(["Graph", "aStream"], ["topic"])) {
  console.log(value);
}
```

`createStandardClient` options (`TStandardClientOptions`):

- `temporal`, `maxDepth`, `maxNodes` — used when building the `"web"` codec
  with `createWebCodec({ temporal, maxDepth, maxNodes })`.
- `init` — fetch options for discovery requests (`getDiscovery` / first
  request / `refreshDiscovery`). Per-call `init` on `exec` / `stream` applies to
  the endpoint request.

There are no codec override or `customTypes` options. Codec resolution:
`"web"` returns the canonical `webCodec` when no `temporal`, `maxDepth` or
`maxNodes` option is supplied, otherwise `createWebCodec({ temporal, maxDepth,
maxNodes })`; `"json"` uses canonical `jsonCodec`. Discovery only advertises the
`"web" | "json"` codec enum; any other name is rejected as unsupported, and an
explicit server `codec` must use one of those names. `exec` chooses GET/POST for
queries and POST for mutations; `stream` uses SSE. Server errors surface as
`TransportError` with `status`, `body`, `code` and `message`. The discovery URL
exposes the full API description, so protect it at the HTTP layer if it should
not be public.

### Package subpaths

| Subpath | Main exports |
| ------- | ------------ |
| `@dldc/ts-api/client` | `query`, `queryToObject`, query types |
| `@dldc/ts-api/server` | `parse`, `createEngine`, `fn`, `resolver`, `builtin`, `createBuiltins`, `getStructure`, `extractApi`, errors, context/keys |
| `@dldc/ts-api/server/filesystem` | `parseFromFile`, `readSchemaFile` |
| `@dldc/ts-api/codecs/json` | `jsonCodec` |
| `@dldc/ts-api/codecs/web` | `webCodec`, `createWebCodec`, `webCustomTypes`, custom type helpers, `CodecErreur` |
| `@dldc/ts-api/codecs/zenjson` | `zenjsonCodec`, `createZenjsonCodec`, `CodecErreur` |
| `@dldc/ts-api/transports/http/{client,server}` | `execQuery`; `handleQuery`, `parseBody` |
| `@dldc/ts-api/transports/sse/{client,server}` | `execQuery`, `readSSE`; `handleQuery`, `encodeSSEEvent` |
| `@dldc/ts-api/transports/web/{builtins,client,resolvers,server,types}` | `webBuiltins`; `execQuery` / `execMutation` / `execStream`; resolver helpers; `handleWeb`; markers and `WEB_MARKER_KINDS` |
| `@dldc/ts-api/standard/{client,codecs,server,types}` | standard client, preset codecs/builtins, `handleStandard`, discovery types |

## Examples

- **`family-planner`** — core client/server loop. Run with
  `pnpm example:family-planner`.
- **`pokedex`** — the standard preset: `handleStandard` serves discovery
  alongside queries, mutations and SSE streams; the strict web codec preserves
  `Date` values; the static typed standard client
  (`createStandardClient<{ Graph: Graph }>`) fetches discovery lazily and
  resolves the codec automatically. Run with `pnpm example:pokedex`, or just the server with
  `pnpm example:pokedex:server`.

See the `examples/` directory for complete examples and `tests/` for supported
features.
