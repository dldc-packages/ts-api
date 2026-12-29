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
3. On the client: `query` the types and call functions — you get the return type
   back, typed and validated.

## Benefits

- **Type-safe client without any build step** — the client is a single Proxy
  that records the path and arguments. Types flow directly from your schema.
- **Very thin client library** — no runtime dependencies, just a Proxy.
- **Input and output validation** — arguments and return values are validated
  against [valibot](https://valibot.dev/) schemas generated from your types.
- **Single source of truth** — your TypeScript file is the spec. No separate
  schema language, no codegen.

## Installation

This package is published on the npm registry. Install it with:

```sh
npm install @dldc/ts-api
```

or with pnpm:

```sh
pnpm add @dldc/ts-api
```

## Permissions

`parse` is pure: it takes the schema **source text** and does no file-system
access, so it runs anywhere — including Node, the browser, and edge runtimes.
No special permissions or flags are required.

The only environment interaction is the parser it imports (`@lezer/lr`), which
reads a single environment variable at load time (used for optional debug
logging):

- `LOG` — read by the lightweight syntax parser at module load time (used for
  optional debug logging). It never touches any other environment variable, and
  you don't need to set it for normal use.

On Node, _you_ are responsible for loading the schema file (either by reading it
yourself, or with `parseFromFile` from `@dldc/ts-api/server/filesystem`).

The rest of the library — `query` on the client, `createEngine`/resolvers on the
server — is pure and needs no permissions at all.

## Quick start

### 1. Define your API

Create a TypeScript file that describes your API. This file is the single source
of truth — it is used by both the server and the client.

```ts
// api/schema.ts

export interface User {
  id: string;
  name: string;
}

export interface Graph {
  // Top-level namespace: organize functions with interfaces/objects
  users: {
    // Each leaf is a function — this is an RPC endpoint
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
  entries: ["Graph"], // the root interface name(s) in your schema file
  resolvers: [
    fn(graph.Graph.users.list, () => {
      return [
        { id: "1", name: "Alice" },
        { id: "2", name: "Bob" },
      ];
    }),
    fn(graph.Graph.users.byId, (_ctx, [id]) => {
      // args are typed as [string] from the graph definition
      return { id, name: "Alice" };
    }),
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

// A helper to send queries to the server
async function executeQuery<R>(query: TQuery<R>): Promise<R> {
  const { path, args } = queryToObject(query);
  const res = await fetch("/api", {
    method: "POST",
    body: JSON.stringify({ path, args }),
  });
  return await res.json();
}

// Now you can call your API with full type safety:
const version = await executeQuery(q.Graph.version()); // string
const users = await executeQuery(q.Graph.users.list()); // User[]
const user = await executeQuery(q.Graph.users.byId("1")); // User
```

## How it works

### The schema file

A ts-api schema is a TypeScript file containing only `interface` and `type`
declarations. One or more interfaces (the **entries**) serve as the root(s) of
your API tree. The leaves of the tree are functions — each function is an RPC
endpoint.

```
Graph (interface, an entry)
├── users (interface — a namespace)
│   ├── list: () => User[]        ← endpoint
│   ├── byId: (id) => User         ← endpoint
│   └── create: (name) => User     ← endpoint
└── version: () => string          ← endpoint
```

You can declare as many entry interfaces as you like — each one becomes an
independent root of the API tree. The engine is created with the `entries`
option listing them all, and every query path must start with one of those names
(see [The engine](#the-engine)).

**Rules:**

1. **Top-level declarations must be `interface` or `type` aliases.**
2. **Function return types must not contain functions.** This means you cannot
   return a namespace or a callable. If a function returns an object, every
   property of that object must be data (string, number, array, nested object,
   etc.). To expose nested operations, use a namespace property instead:

   ```ts
   // ❌ Not allowed — return type contains a function
   interface Graph {
     user: (id: string) => { rename: (name: string) => User };
   }

   // ✅ Allowed — namespace with functions
   interface Graph {
     users: {
       rename: (id: string, name: string) => User;
     };
   }
   ```

3. **Namespace properties must be functions or sub-namespaces.** A bare data
   field like `version: string` is not reachable as an endpoint. Use a function
   instead:

   ```ts
   // ❌ Not reachable — bare data field on a namespace
   interface Graph {
     version: string;
   }

   // ✅ Reachable — a function returning data
   interface Graph {
     version: () => string;
   }
   ```

> **Note:** ts-api does not support all TypeScript syntax. Only a subset of
> types is supported (see [Supported types](#supported-types) for the full
> list). If you need a syntax that isn't supported, please
> [open an issue](https://github.com/dldc-packages/ts-api/issues).

### Generics

Generic interfaces and type aliases are supported. The type parameter is
inferred from usage. For example, a `Paginated<T>` wrapper can be used both as a
return type and as an argument type:

```ts
// api/schema.ts

export interface Paginated<T> {
  data: T[];
  total: number;
}

export interface TodoItem {
  name: string;
  done: boolean;
}

export interface ListParams<T> {
  filter?: T;
  page?: number;
}

export interface Graph {
  // Paginated<TodoItem> as a return type
  todos: () => Paginated<TodoItem>;
  // Paginated<TodoItem> as an input type
  createMany: (items: Paginated<TodoItem>) => TodoItem[];
  // Generic input with inferred type parameter
  search: (params: ListParams<string>) => TodoItem[];
}
```

On the server, resolvers receive and return the concrete instantiation:

```ts
import { fn } from "@dldc/ts-api/server";

fn(graph.Graph.todos, () => ({
  total: 1,
  data: [{ name: "Buy milk", done: false }],
}));

fn(graph.Graph.createMany, (_ctx, [items]) => {
  // items is typed as Paginated<TodoItem>
  return items.data; // TodoItem[]
});

fn(graph.Graph.search, (_ctx, [params]) => {
  // params is typed as ListParams<string>
  return [{ name: params.filter ?? "", done: false }];
});
```

### Generic wrapper middleware (e.g. admin-only endpoints)

A generic type alias is resolved through all its usages in the graph. You can
exploit this to attach a middleware to a **whole category** of endpoints at
once, instead of repeating it on every node. This is useful for e.g.
authorization ("admin-only" operations).

Define a generic "marker" type and wrap the endpoints you want to protect:

```ts
// api/schema.ts

export type Admin<T> = T;

export interface Graph {
  users: {
    create: () => null;
    // object form — a namespace of admin-only operations
    admin: Admin<{ delete: () => null }>;
  };
  posts: {
    create: () => null;
    admin: Admin<{ delete: () => null }>;
  };
  files: {
    // function form — a single admin-only endpoint
    admin: Admin<() => null>;
  };
}
```

> **Note:** endpoint return types cannot be `void` — use `null` instead (see
> [Supported types](#supported-types)).

Then attach a single resolver to the generic type itself. It runs **before every
endpoint wrapped in `Admin<...>`**, anywhere in the graph:

```ts
// server.ts
resolver(
  graph.Admin,
  (ctx, next) => {
    if (currentUser().role !== "admin") {
      throw new Error("Forbidden: admin only");
    }
    // `next` requires the context — call `next(ctx)`, not `next()`
    return next(ctx);
  },
);
```

The generic middleware wraps the endpoints' own resolvers, and namespace
middlewares wrap them in turn:

```
namespace  →  graph.Admin guard  →  endpoint fn
```

Because you reference `graph.Admin` directly (instead of navigating from the
`Graph` entry), `Admin` must be added to the type map — see
[Type maps (advanced)](#type-maps-advanced):

```ts
const graph = parseFromFile<{ Graph: Graph; Admin: Admin<any> }>(
  resolve("./api/schema.ts"),
);
```

### Type maps (advanced)

By default you pass the entry type(s) to `parse` and `query` directly, as
`{ Graph: Graph }` above. Everything reachable from the entries is typed
structurally, so the resolvers and the client get full type safety from the
entries alone — you never have to list every type of your schema.

You only need a bigger type map when a resolver references a **top-level** type
directly, outside of the `Graph` namespace. For example
`resolver(graph.Admin, ...)` (see
[Generic wrapper middleware](#generic-wrapper-middleware-eg-admin-only-endpoints))
must list `Admin`:

```ts
// server.ts
import { resolve } from "node:path";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import type { Admin, Graph } from "./api/schema.ts";

const graph = parseFromFile<{ Graph: Graph; Admin: Admin<any> }>(
  resolve("./api/schema.ts"),
);
```

### The query format

When you call a function on the client, it produces a `TQuery<R>` object
containing:

- `path`: an array of strings describing the navigation to the function (e.g.
  `["Graph", "users", "byId"]`)
- `args`: an array of arguments passed to the function (e.g. `["1"]`)
- `RESULT` (phantom type): the return type `R`, for type inference

The `queryToObject` helper extracts `{ path, args }` so you can serialize and
send them to the server.

### The engine

`createEngine` takes:

- `graph` — the result of `parse`
- `entries` — the names of the root interfaces (e.g. `["Graph"]`) that queries
  may start from
- `resolvers` — an array of resolvers
- `validateOutput` (optional, default `true`) — whether to validate the returned
  value of endpoints against their schema. Set to `false` to skip this
  validation and return the resolver's value as-is.

It returns an engine exposing:

- `run({ path, args })` — executes the query and returns the validated result
- `graph` — the graph it was created from

When `engine.run({ path, args })` is called:

1. It validates that `path[0]` matches one of the configured entries.
2. It navigates the graph along `path`, collecting resolvers attached to each
   node.
3. It validates `args` against the function's argument types (via valibot).
4. It runs the composed middleware chain (resolvers).
5. It validates the return value against the function's return type (unless
   `validateOutput: false`).
6. It returns the value.

## Resolvers

Resolvers are functions attached to nodes in the graph. There are two kinds:

- **`fn`** — a simple resolver that receives typed args and returns a value.
- **`resolver`** — a middleware-style resolver with access to `next` for
  wrapping/composing.

Both use the `@dldc/stack` context system for dependency injection and shared
state.

### Writing a resolver

Use `fn` for simple resolvers. The second argument is the typed args tuple
(inferred from the graph node):

```ts
import { fn } from "@dldc/ts-api/server";

const listUsers = fn(
  graph.Graph.users.list, // attach to this node
  () => {
    return db.listUsers(); // just return the value
  },
);

const byId = fn(
  graph.Graph.users.byId,
  (_ctx, [id]) => {
    // args is typed as [string] from the graph definition
    return db.findUser(id);
  },
);
```

Use `resolver` when you need middleware capabilities (logging, auth, wrapping):

```ts
import { resolver } from "@dldc/ts-api/server";

const listUsers = resolver(
  graph.Graph.users.list,
  (ctx, next) => {
    console.log("before");
    const value = await next(ctx); // value from downstream
    console.log("after");
    return value;
  },
);
```

### Middleware chain

Resolvers attached to parent namespaces run before child resolvers. You can use
`next(ctx)` to delegate to the next resolver in the chain — it returns the value
from downstream:

```ts
resolver(graph.Graph, (ctx, next) => {
  console.log("before");
  const value = await next(ctx);
  console.log("after");
  return value;
});
```

Multiple middlewares can be attached to the same node — they run in order. The
last one should return a value:

```ts
resolver(
  graph.Graph.apps.all,
  (ctx, next) => {
    console.log("first");
    return next(ctx);
  },
  (ctx, next) => {
    console.log("second");
    return next(ctx);
  },
  () => {
    return []; // the final value
  },
);
```

### Sharing data between resolvers

Use `@dldc/stack` keys to share data between resolvers via the context. A common
pattern: a namespace resolver loads data once, and child function resolvers read
it from context instead of refetching:

```ts
import { createKey, fn, resolver } from "@dldc/ts-api/server";

const AppKey = createKey<{ name: string; version: string }>("App");

// Namespace resolver: load the app config once and share it with children
resolver(graph.Graph.apps, (ctx, next) => {
  const app = db.getApp(); // e.g. { name: "TodoApp", version: "2.0" }
  return next(ctx.with(AppKey.Provider(app)));
});

// Function resolver: read the app config from context instead of refetching
fn(graph.Graph.apps.byId, (ctx, [id]) => {
  const app = ctx.getOrFail(AppKey.Consumer);
  const todos = db.getTodos(id);
  return { appName: app.name, todos };
});
```

### Request-scoped context (e.g. authenticated user)

The `engine.run` function accepts an optional second argument — a function that
can extend the context before resolvers run. This is how you inject
request-scoped data like the authenticated user, request ID, etc.

```ts
import { createEngine, createKey, parse } from "@dldc/ts-api/server";

// 1. Define a key for the auth data
const AuthKey = createKey<{ id: string; name: string }>("auth");

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    // Guard: reject unauthenticated requests on the `users` namespace
    resolver(graph.Graph.users, (ctx, next) => {
      const user = ctx.getOrFail(AuthKey.Consumer);
      return next(ctx);
    }),
    // Use the auth data in a resolver
    fn(graph.Graph.auth, (ctx) => {
      const user = ctx.getOrFail(AuthKey.Consumer);
      return user;
    }),
  ],
});

// 2. When running a query, provide the context
const result = await engine.run(
  { path, args },
  (ctx) => ctx.with(AuthKey.Provider(currentUser)),
);
```

In a typical HTTP server:

```ts
async function handler(req: Request): Promise<Response> {
  const { path, args } = await req.json();
  const user = await getUserFromRequest(req); // your auth logic

  const result = await engine.run(
    { path, args },
    (ctx) => ctx.with(AuthKey.Provider(user)),
  );
  return Response.json(result);
}
```

## Builtins

ts-api parses the source of your schema (the entry `.ts` file) to build its
schema. It only works with **that one file** — it does not resolve imports or
global types. This means any type that isn't an `interface` or `type` declared
directly in the schema file needs a **builtin** to tell ts-api how to validate
it at runtime.

There are two common scenarios:

1. **Global types** like `Date` — ts-api sees `Date` in the schema file but
   can't introspect its structure (it's a global, not an interface in the file).
2. **Imported types** — if you `import type { PlainDate } from "./builtins.ts"`,
   ts-api won't follow the import. It just sees the name `PlainDate` and needs a
   builtin to know how to validate it.

A builtin provides a valibot schema for runtime validation. The type itself is
opaque to ts-api — it's treated as a leaf value, not introspected. Builtins are
**validation-only**: they carry no custom type descriptor or transport metadata.

> **Important:** ts-api **does not handle encoding or decoding** (transport). It
> validates values at runtime on both the client side (arguments) and the server
> side (arguments and return values), but it does not serialize or deserialize
> them. If your API only uses JSON-compatible types (`string`, `number`,
> `boolean`, `null`, arrays, plain objects), you don't need to worry about this.
> If you use non-JSON types like `Date` or `Temporal.PlainDate`, custom type descriptors
> are passed explicitly to a codec (`createWebCodec({ customTypes })` or the
> standard server's `customTypes` option). See
> [Transport and encoding](#transport-and-encoding) below.

### Using the default `Date` builtin

`Date` is a common global type, so ts-api ships with a builtin for it included
by default — no extra setup needed:

```ts
// api/schema.ts
export interface Graph {
  now: () => Date;
  formatDate: (date: Date) => string;
}
```

### Creating custom builtins

For any other type ts-api can't introspect (imported types, globals, or opaque
type aliases), you create a custom builtin. The builtin provides a valibot
schema used to validate the value at runtime.

ts-api matches builtins by name. Both simple identifiers (`Date`, `PlainDate`)
and qualified names (`Temporal.PlainDate`) are supported. This means you can use
`Temporal.PlainDate` directly in your graph — no type alias needed:

```ts
// api/builtins.ts
import { builtin } from "@dldc/ts-api/server";
import * as v from "valibot";

export const PlainDateBuiltin = builtin<Temporal.PlainDate>({
  // valibot schema used to validate the value at runtime
  getSchema: () => v.instance(Temporal.PlainDate),
});
```

Register the builtin on the server side — the key must match the name used in
the graph:

```ts
// server.ts
import { createBuiltins, DEFAULT_BUILTINS, parse } from "@dldc/ts-api/server";
import { PlainDateBuiltin } from "./api/builtins.ts";
import type { Graph } from "./api/schema.ts";

const builtins = createBuiltins({
  ...DEFAULT_BUILTINS,
  "Temporal.PlainDate": PlainDateBuiltin,
});

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"), {
  builtins,
});
```

Then use the type directly in your graph:

```ts
// api/schema.ts
export interface Graph {
  birthday: () => Temporal.PlainDate;
  eventsOn: (date: Temporal.PlainDate) => string[];
}
```

### Generic builtins

A builtin can also have type parameters. When a generic builtin like
`Page<Item>` is used in the graph, `getSchema` receives the **schemas of the
type arguments** — so you can build a validation schema that depends on the
concrete generic instantiation:

```ts
// api/builtins.ts
import { builtin } from "@dldc/ts-api/server";
import * as v from "valibot";

export type Page<T> = { items: T[]; cursor: string };

export const PageBuiltin = builtin<Page<unknown>>({
  // params are the valibot schemas of the type arguments (here: the schema of T)
  getSchema: (params) => {
    if (params.length !== 1) {
      throw new Error("Page expects exactly one type argument");
    }
    return v.object({
      items: v.array(params[0]), // schema of `Page<string>` items, schema of `Page<Todo>` items, ...
      cursor: v.string(),
    });
  },
});
```

Register it like any other builtin:

```ts
// server.ts
import { createBuiltins, DEFAULT_BUILTINS, parse } from "@dldc/ts-api/server";
import { PageBuiltin } from "./api/builtins.ts";

const builtins = createBuiltins({
  ...DEFAULT_BUILTINS,
  Page: PageBuiltin,
});

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"), {
  builtins,
});
```

Then every use of `Page<...>` is validated with a schema built from its own type
arguments — as a return type and as an argument type:

```ts
// api/schema.ts
export interface TodoItem {
  name: string;
  done: boolean;
}

export interface Graph {
  // output: `Page<TodoItem>` validated with the schema of `TodoItem`
  todos: () => Page<TodoItem>;
  // input: `Page<string>` validated with the schema of `string`
  saveTodos: (page: Page<string>) => void; // use `null` for no return value
}
```

Details to keep in mind:

- `getSchema` receives the valibot schemas of the builtin's type arguments, in
  order — e.g. `Page<string>` gets the schema of `string`. A builtin used with
  no type arguments receives an empty array (`getSchema([])`). Enforcing an
  exact number of type arguments — or allowing them to be omitted — is the
  builtin's own responsibility: check `params.length` in `getSchema` when it
  matters (see the `PageBuiltin` example above).
- The type arguments can be any supported type: primitives, declared
  interfaces/aliases, unions, arrays, or even other generic builtins
  (`Page<Page<number>>`). Each is resolved to its schema before being handed to
  `getSchema`.
- Because a builtin is matched **by name**, the builtin name must not also be
  declared as an interface/type alias in the schema file (declared types win
  over builtins). Imported types or globals are the usual generic builtin
  candidates.

### Missing builtins

If a type referenced in the schema file is neither declared in the file nor
registered as a builtin, `parse` **fails fast** by default. This catches typos,
forgotten imports, or undeclared global types before any query runs:

```ts
// api/schema.ts
import type { PlainDate } from "./shared.ts"; // never registered as a builtin

export interface Graph {
  birthday: () => PlainDate; // → parse throws
}
```

```ts
parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"));
// Error: Missing builtin type: PlainDate. Register them with createBuiltins()
// or set missingBuiltinAction to 'warn' or 'ignore'.
```

You can opt out with the `missingBuiltinAction` option, which accepts either a
single action or an object with separate actions for inputs and outputs:

- `"throw"` (default) — throw at `parse` time.
- `"warn"` — auto-register the missing type as a builtin (with an `unknown`
  schema) and log a warning to the console.
- `"ignore"` — auto-register the missing type as a builtin (with an `unknown`
  schema) without logging.

```ts
const graph = parseFromFile<{ Graph: Graph }>(
  resolve("./api/schema.ts"),
  { missingBuiltinAction: "warn" }, // auto-register + warn
);
```

To apply different rules for types used as function arguments vs return values,
pass an object `{ input, output }`:

```ts
const graph = parseFromFile<{ Graph: Graph }>(
  resolve("./api/schema.ts"),
  {
    missingBuiltinAction: {
      input: "throw", // fail on unknown types received from clients
      output: "warn", // but auto-register unknown return types
    },
  },
);
```

- A missing type used only as an **input** (function argument) uses the `input`
  action.
- A missing type used only as an **output** (function return value) uses the
  `output` action.
- A missing type used on **both** sides uses the stricter of the two (`throw` >
  `warn` > `ignore`).

Auto-registered builtins are treated as opaque leaf values validated against an
`unknown` schema (anything passes). They are added to the graph's root
structure, so you can inspect them via `getStructure`:

```ts
import { getStructure } from "@dldc/ts-api/server";

console.log(getStructure(graph).builtins.map((b) => b.name));
// ["Date", "PlainDate"]
```

> **Security warning:** Auto-registering a type used as an **input** (function
> argument) means its values will be validated against an `unknown` schema,
> which accepts **anything**. Incoming arguments of that type will not be
> checked at all, so arbitrary/unexpected data can reach your resolvers. Only
> opt into `missingBuiltinAction: "warn"` / `"ignore"` for inputs when you are
> certain it is safe, and prefer declaring a real builtin (with a proper valibot
> schema) or keeping `"throw"` for client-supplied inputs. This risk does not
> apply to outputs (return values), which are produced by your own resolvers.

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

#### `query<Types>()`

Creates a type-safe proxy to build queries.

```ts
const q = query<{ Graph: Graph }>();
const userQuery = q.Graph.users.byId("1"); // TQuery<User>
```

#### `queryToObject<R>(query: TQuery<R>)`

Extracts `{ path, args }` from a query for serialization.

```ts
const { path, args } = queryToObject(q.Graph.users.byId("1"));
// path: ["Graph", "users", "byId"]
// args: ["1"]
```

#### Types

- `TQuery<R>` — a finalized query with return type `R`.
- `TQueryRequest` — `{ path: string[]; args: unknown[] }`, the extracted query
  data, ready for serialization.
- `TQueryOf<T>` — maps a type `T` to its query proxy type (for advanced use).

### Server (`@dldc/ts-api/server`)

#### `parse<Types>(source, options?)`

Parses the **source text** of a TypeScript schema into a graph object. `parse`
is pure — it does no file-system access, so it works anywhere: Deno, Node, the
browser, or edge runtimes. Fails fast by default if the schema references a type
that is neither declared nor registered as a builtin.

```ts
import { parse } from "@dldc/ts-api/server";

// Browser/edge: fetch or import the schema source
const graph = parse<{ Graph: Graph }>(await (await fetch(schemaUrl)).text());

// Node: load the file yourself, then pass the source
import { readFile } from "node:fs/promises";
const graph = parse<{ Graph: Graph }>(
  await readFile("./api/schema.ts", "utf8"),
);
```

- `source`: the TypeScript source of your schema (a string).
- `options` (optional): an object with:
  - `builtins` — a builtins graph from `createBuiltins`. Defaults to
    `DEFAULT_BUILTINS_GRAPH` (includes `Date`).
  - `missingBuiltinAction` — a single `"throw"` (default), `"warn"`, or
    `"ignore"`, or an object `{ input, output }` to use different actions for
    function arguments vs return values. Controls how types referenced in the
    schema but neither declared nor registered as builtins are handled. See
    [Missing builtins](#missing-builtins).

On Deno/Node you can also use the filesystem convenience variant
(`@dldc/ts-api/server/filesystem`, not browser-safe) to read the file for you:
`parseFromFile(path, options?)` behaves like the old path-based `parse`, and
`readSchemaFile(path)` returns the file contents as a string.

```ts
import { parseFromFile } from "@dldc/ts-api/server/filesystem";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"));
```

#### `createEngine(options)`

Creates an engine to run queries.

```ts
const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [...],
});
```

Options:

- `graph` — the graph returned by `parse`.
- `entries` — the names of the root interfaces (e.g. `["Graph"]`) that queries
  may start from.
- `resolvers` — an array of resolvers.
- `validateOutput` (optional, default `true`) — when `false`, skips the schema
  validation of endpoint return values and returns them as-is.

Returns `{ graph, run }` where:

- `graph` — the graph the engine was created from.
- `run({ path, args })` — executes the query and returns the validated result.

#### `fn(path, resolver)`

Attaches a simple resolver. The resolver receives `(ctx, args)` where `args` is
typed from the graph node's function parameters.

```ts
fn(graph.Graph.users.byId, (_ctx, [id]) => {
  return db.findUser(id);
});
```

The resolver returns the value (or a promise of it). The return type is checked
against the graph node's expected output at compile time.

> **Note on literals:** because the expected output flows through a generic
> type, TypeScript widens string/number literals. When a function returns a
> union of literals (enums, literal types), annotate the returned literal with
> `as const` or the expected type to keep it valid:

```ts
fn(graph.Graph.role, () => "admin" as const);
```

#### `resolver(path, ...middlewares)`

Attaches middleware to a graph node. Use this when you need `next` for
wrapping/composing.

```ts
resolver(graph.Graph.users.list, (ctx, next) => {
  console.log("before");
  return next(ctx);
});
```

Middleware returns the value directly (not a context). `next(ctx)` returns the
value from downstream middleware.

#### `ApiContext`

The context object passed to resolvers. Extends `@dldc/stack`'s `Stack`.

Key methods:

- `ctx.getInputOrFail(graph)` — returns the validated arguments, typed to the
  function's parameter types.
- `ctx.get(key.Consumer)` / `ctx.getOrFail(key.Consumer)` — reads a value from
  the stack (for shared state between resolvers).
- `ctx.with(key.Provider(value))` — sets a value in the stack.

#### `createKey<T>(name)`

Creates a typed key for sharing data between resolvers via the stack.
Re-exported from `@dldc/stack`.

#### `createBuiltins(config)`

Creates a builtins graph from a config object.

```ts
const builtins = createBuiltins({
  ...DEFAULT_BUILTINS,
  MyType: builtin<MyType>({ getSchema: () => v.string() }),
});
```

#### `builtin<T>(config)`

Helper to define a builtin type. Builtins are validation-only: a builtin config
contains only `getSchema` (no custom type descriptor or transport kind). `getSchema`
receives the valibot schemas of the builtin's type arguments, in order (an empty
array when the builtin is used with no type arguments), so you can build a
schema that depends on the concrete generic instantiation. Enforcing how many
type arguments a builtin expects — or whether they may be omitted — is
`getSchema`'s job, not the library's:

```ts
builtin<Date>({ getSchema: () => v.date() }); // non-generic: never called with arguments

builtin<Page<unknown>>({
  getSchema: (params) => {
    if (params.length !== 1) {
      throw new Error("Page expects exactly one type argument");
    }
    return v.object({
      items: v.array(params[0]), // the schema of the `Page<T>` type argument
      cursor: v.string(),
    });
  },
});
```

#### `getStructure(graph)`

Extracts the raw parsed structure from a graph returned by `parse`. This gives
full access to the internal parse tree — all top-level interfaces, type aliases,
their properties, and registered builtins. Use this when you need low-level
access that `extractApi` does not provide.

```ts
import { getStructure } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"));
const structure = getStructure(graph);

// List all declared types
console.log(structure.types.map((t) => t.name));
// ["User", "Graph", ...]

// Inspect builtins
console.log(structure.builtins.map((b) => b.name));
// ["Date"]
```

Returns a `TRootStructure` with:

- `types` — array of `TTopLevelStructure` (interfaces and type aliases)
- `builtins` — array of `TBuiltinStructure`
- `mode` — `"graph"` for a parsed schema, `"builtins"` for a builtins graph

#### `extractApi(graph, entries)`

Extracts a serializable API tree from a parsed graph. Walks the graph from the
given entry interfaces and returns one clean tree of namespaces and endpoints
per entry (in the same order as `entries`), plus a flat list of all type
declarations. The result is fully JSON-serializable (no symbols, no circular
references) — suitable for documentation generation, introspection, or any
tooling that needs to understand the API structure.

```ts
import { extractApi } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import type { ApiNode } from "@dldc/ts-api/server";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./api/schema.ts"));
const api = extractApi(graph, ["Graph"]);

// Walk all endpoints
function visit(node: ApiNode) {
  if (node.kind === "endpoint") {
    console.log(node.path.join("."), node.arguments, node.returns);
  } else {
    node.children.forEach(visit);
  }
}
api.entries.forEach(visit);
// Graph.version [] { kind: "primitive", type: "string" }
// Graph.users.list [] { kind: "array", items: { kind: "ref", name: "User", ... } }
// Graph.users.byId [{ name: "id", ... }] { kind: "ref", name: "User", ... }
```

Returns an `ApiTree` with:

- `entries` — array of `ApiNamespace`s (one per `entries` argument, in order),
  each containing nested `ApiNamespace` and `ApiEndpoint` nodes
- `types` — array of `ApiTypeDeclaration` (all interfaces and type aliases from
  the schema)

Every node that can carry a doc comment always has a `comment` field (the
normalized JSDoc comment from the schema file). It holds the comment when the
schema has one above the declaration, property, or argument, and is `undefined`
otherwise.

Each `ApiNamespace` and `ApiEndpoint` has:

- `name`, `path`
- `comment` — the doc comment attached where the node is referenced (for each
  root namespace, its entry declaration's comment)
- namespaces additionally have `children`; endpoints have `arguments` and
  `returns` (see below)

Each `ApiEndpoint` has:

- `arguments` — array of `{ name, type, optional, comment }`
- `returns` — an `ApiType`

Each `ApiTypeDeclaration` has:

- `name`, `kind` (`"interface"` or `"alias"`), `parameters` (generic type
  params), `comment`
- `properties` (for interfaces) — array of `{ name, type, optional, comment }`
- `type` (for aliases) — an `ApiType`

`ApiType` is a discriminated union covering all supported type constructs:
`primitive`, `literal`, `array`, `nullable`, `union`, `object`, `ref`,
`builtin`, and `function`. Refs are preserved as `{ kind: "ref", name, params }`
so that generic types like `Paginated<TodoItem>` stay cross-referenceable.
Builtins are resolved to `{ kind: "builtin", name, params }`, where `params`
holds the converted generic type arguments (an empty array for non-generic
builtins like `Date`; e.g. `Page<Todo>` becomes
`{ kind: "builtin", name: "Page", params: [{ kind: "ref", name: "Todo", params: [] }] }`,
and `QueryResult<Todo>` preserves its `Todo` parameter the same way).

#### Errors

ts-api uses `@dldc/erreur` for error handling. Errors are categorized:

- **Client errors** (`GraphClientErreur`) — caused by the query, safe to send
  back to the client:
  - `ArgsValidationFailed` — arguments didn't match the schema.
  - `InvalidEntry` — the query didn't start from one of the configured entries.
- **Server errors** (`GraphServerErreur`) — caused by the server implementation,
  should be logged:
  - `InvalidResolvedValue` — a resolver returned a value that didn't match the
    return type.
- **Codec errors** (`CodecErreur`) — caused by encoding/decoding or codec
  configuration; the store data carries `code` plus optional `tag`/`path`
  fields:

To inspect an error's data:

```ts
import { GraphClientErreur } from "@dldc/ts-api/server";

try {
  await engine.run({ path, args });
} catch (err) {
  const data = GraphClientErreur.get(err);
  if (data?.kind === "ArgsValidationFailed") {
    // data.issues — valibot issues
    // data.kind === "InvalidEntry" → data.entries, data.requested
  }
}
```

Codec errors use the same pattern with `CodecErreur` from
`@dldc/ts-api/codecs/web`, `@dldc/ts-api/codecs/zenjson` or
`@dldc/ts-api/standard/codecs` (they share the same error store):

```ts
import { CodecErreur } from "@dldc/ts-api/codecs/zenjson";

try {
  codec.decode(value);
} catch (err) {
  const data = CodecErreur.get(err);
  // data = { code, tag?, path? }
}
```

## Transport and encoding

ts-api is transport-agnostic and **does not handle encoding or decoding**. The
client produces a `TQuery<R>` which you turn into a `{ path, args }` object with
`queryToObject` and send however you like (fetch, WebSocket, etc.). The server's
`engine.run` accepts `{ path, args }` directly and returns a plain value.

The layers are deliberately separate:

1. **Core** (`@dldc/ts-api/server`): schema parsing, builtins, graph and engine.
   It has no dependency on codecs or transports and can be used on its own.
2. **Codecs** (`src/codecs`, one folder per codec): the `TCodec` `encode`/`decode`
   boundary with independent public exports
   `@dldc/ts-api/codecs/json` (`jsonCodec`, identity),
   `@dldc/ts-api/codecs/web` (`webCodec`, `createWebCodec`, strict zenjson with
   the web custom types) and `@dldc/ts-api/codecs/zenjson`
   (`createZenjsonCodec(zenjsonTypes)` / `zenjsonCodec`, zenjson-backed). The
   independent subpaths keep unused codec dependencies out of the module graph;
   the standard `/codecs` subpath also re-exports them alongside the preset for
   compatibility.
3. **Transports** (`@dldc/ts-api/transports/{http,sse,web}`): each takes an
   optional codec and owns its message framing. `web` also owns GET query encoding
   (AQF/JsonURL lives in `src/transports/web/helpers/jsonurl.ts`), endpoint
   markers and the web builtin preset.
4. **Standard** (`@dldc/ts-api/standard`, source `src/standard`): not a
   transport, but a preconfigured preset combining the web transport, the strict
   web codec (`webCodec`, re-exported from `@dldc/ts-api/standard/codecs` for
   compatibility), validation-only `standardBuiltins`, `standardZenjsonTypes`
   (an alias of the web codec's `webCustomTypes`), and the discovery metadata
   route.

> **Security:** ts-api validates the structure of incoming `args` against your
> schema, but it does **not** impose limits on payload size, request rate, or
> path length. You are responsible for enforcing body size limits, rate
> limiting, and authentication at the transport layer (e.g., in your HTTP server
> middleware) before calling `engine.run`.

### Sending queries yourself

The serialized format is a JSON object with two fields: `path` (the endpoint path as a
`string[]`) and `args` (the arguments as an array). You can send it with plain
`fetch` and no other dependency:

```ts
// Client side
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

// Server side
async function handler(req: Request): Promise<Response> {
  const { path, args } = await req.json();
  const result = await engine.run({ path, args });
  return Response.json(result);
}
```

This works as long as every value is JSON-compatible (`string`, `number`,
`boolean`, `null`, arrays, and plain objects). For other types, see
[Encoding non-JSON values](#encoding-non-json-values-date-temporal-etc) below.

### Bundled transports

For the common JSON-over-HTTP case, the package ships thin transport subpaths
(each split into a `client` and a `server` entry) so you don't have to write the
fetch wiring yourself. They are independent of each other: use one, several, or
none — the core never forces a transport on you.

| Transport    | When to reach for it                                           | Client returns                     |
| ------------ | -------------------------------------------------------------- | ---------------------------------- |
| **`http`**   | simple POST only request/response JSON                         | `Promise<R>`                       |
| **`sse`**    | streaming endpoints (resolvers that are async generators)      | `AsyncIterable<R>`                 |
| **`web`**    | a mix of queries, mutations _and_ streams, plus non-JSON types | `Promise<R>` or `AsyncIterable<R>` |
| **`standard`** | a self-describing web API (discovery document + web transport) | `Promise<R>` or `AsyncIterable<R>` |

The `http` transport is the minimal default and the `sse` transport streams
every yielded value. The `web` transport is an **opinionated, optional**
extension: it decides how each kind of endpoint is served (and enforces it on
the server). The `standard` preset builds on `web`: it adds a plain-JSON
discovery endpoint on `GET <baseUrl>` so clients can discover the graph and
codec, then call endpoints by raw path and args. Don't like its opinions? Stick
to `http` / `sse` or hand-rolled — ts-api itself doesn't care.

#### The `http` transport

POST `{ path, args }`, get a JSON value back:

```ts
import { query } from "@dldc/ts-api/client";
import { execQuery } from "@dldc/ts-api/transports/http/client";

const client = query<{ Graph: Graph }>();
const result = await execQuery(client.Graph.users.byId("1"), "https://api");
```

`execQuery(query, input, init?)` resolves to the endpoint's return value.
`input` can be a URL, a string, or a `Request`.

On the server, `handleQuery(engine, request)` parses and validates the body and
runs the query, but returns the **result value** — you decide how to serialize
it and which status codes to send:

```ts
import { createServer } from "node:http";

import { handleQuery } from "@dldc/ts-api/transports/http/server";

// `handleQuery` takes a Web-standard `Request` and returns a `Response`, so it
// plugs into any Web-standard server. Here it's mounted over `node:http`.
createServer(async (req, res) => {
  const body = Buffer.concat(await req.toArray());
  const request = new Request(
    new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`),
    { method: req.method, body: body.length ? body : undefined },
  );
  const response = await handleQuery(engine, request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}).listen(8000);
```

`parseBody` is also exported if you want to validate the `{ path, args }`
payload yourself. Because `handleQuery` relies on `request.json()`, requests
must carry a JSON body (a body-less GET will fail).

For non-JSON values, pass the same `codec` as the optional 4th argument to
`execQuery` and via `handleQuery(engine, request, { codec, maxBodyBytes })`.
The codec applies to `args` and the result, not to the `{ path, args }`
envelope; malformed/decode errors map to 400, body limits to 413 and
resolver/encode errors to 500 (`TransportError` carries `status`/`body`/`code`).

#### The `sse` transport

Same `{ path, args }` POST, but the response is a `text/event-stream` that the
server writes to incrementally. Reach for it when an endpoint's resolver returns
an async generator:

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

`execQuery(query, input, init?)` returns an `AsyncIterable<R>`: every `message`
event is JSON-decoded and yielded, and a server `error` event is thrown as an
`Error`.

On the server, `handleQuery(engine, request)` runs the query with
`engine.runIterable` and returns a ready-made `text/event-stream` `Response`:
each yielded value is sent as an SSE `message` event, and an `error` event is
sent if running the query throws.

```ts
import { handleQuery } from "@dldc/ts-api/transports/sse/server";

// Web-standard `Request → Response`, so it mounts like the http transport above.
createServer(...);
```

Streaming is lazy: nothing runs until the client reads the stream, and the
stream stops as soon as the client stops iterating.

`execQuery` / `handleQuery` also accept an optional `codec` (4th argument /
`{ codec, maxBodyBytes }` option): args, each streamed value and error payloads
go through it, while the `{ path, args }` envelope stays plain JSON. Server
errors are `error` events decoded with the same codec and surfaced as
`TransportError` with status/body/code/message.

#### The `web` transport (opinionated, optional)

The `web` transport is a higher-level, **opinionated** extension that mixes
request/response calls and Server-Sent Events behind a single endpoint. It is
fully optional: it only applies where your schema wraps endpoints in one of
three marker types and you use its client / server functions.

Its opinions:

- each endpoint is wrapped in `QueryResult<T>`, `MutationResult<T>` or
  `StreamResult<T>`;
- `QueryResult` endpoints are served as **GET** — or **POST** when the args make
  the URL too long;
- `MutationResult` endpoints are **POST** only;
- `StreamResult` endpoints are served as **Server-Sent Events** (POST with
  `Accept: text/event-stream`).

In exchange you get a typed client with one function per kind, and a server that
**enforces** those rules rather than trusting the request: a GET sent to a
mutation is rejected with `405`, a stream requested without the SSE `Accept`
header with `406` — so a GET on a mutation can never run, which closes a CSRF
vector — plus `extendsCtx` to inject request-scoped context, an integrated
`codec` for non-JSON types, and typed resolver helpers (`queryResolver`,
`mutationResolver` and `streamResolver` from
`@dldc/ts-api/transports/web/resolvers`) that are `fn` underneath with the
phantom wrappers unwrapped — each one is typed to a single endpoint kind, so
wiring the wrong helper to an endpoint is a compile error.

```ts
// schema.ts — wrap every endpoint in one of the three marker types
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

Core `parse` / `parseFromFile` are transport-agnostic: they do not auto-inject
transport builtins and only register the default `Date` builtin unless you pass
`builtins`. The web transport owns its full preset (`QueryResult`,
`MutationResult`, `StreamResult`, `Date`, `BigInt`, `URL`, `RegExp` and the
eight `Temporal.*` types with validation-only schemas) in
`@dldc/ts-api/transports/web/builtins`; register it explicitly with
`createBuiltins`. Because the builtins graph is userland-composable, you can
add custom builtins in the same call, override a preset entry by name, or remove
one with `createBuiltins({ ...webBuiltins, Name: null })`. Mount a single route
that serves every kind:

```ts
import { resolve } from "node:path";
import { createBuiltins } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import { handleWeb } from "@dldc/ts-api/transports/web/server";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...webBuiltins }),
});

// One route handles GET, POST and SSE for /api/*. The `handler` is a
// Web-standard `Request → Response`; the http-transport section above shows how
// to mount it over `node:http`.
async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith("/api/")) {
    return new Response("Not found", { status: 404 });
  }
  return handleWeb(engine, req, { basePath: "/api" });
}
```

Client side, pick the function matching the endpoint kind:

```ts
import { query } from "@dldc/ts-api/client";
import {
  execMutation,
  execQuery,
  execStream,
} from "@dldc/ts-api/transports/web/client";
import type { Graph } from "./schema.ts";

const client = query<{ Graph: Graph }>();
const baseUrl = "https://api.example.com/api";

const queryResult = await execQuery(client.Graph.aQuery("foo", 123), baseUrl);
const mutationResult = await execMutation(
  client.Graph.aMutation("id"),
  baseUrl,
);

const stream = execStream(client.Graph.aStream("topic"), baseUrl);
for await (const value of stream) {
  console.log(value);
}
```

`handleWeb(engine, request, options)` takes `basePath` (the URL prefix to strip;
omit it when mounted at the root), `extendsCtx` (forwarded to `engine.run` /
`engine.runIterable`), `codec` (see below) and optional `maxBodyBytes` /
`maxUrlLength` limits (413/414; defaults 1 MiB and 8192 characters). Endpoint
marker kinds are fixed by the web transport to `QueryResult` → query,
`MutationResult` → mutation and `StreamResult` → stream.

### Encoding non-JSON values (Date, Temporal, etc.)

ts-api validates values at runtime (via valibot schemas), but it does not
serialize them: transports send JSON. Built-in transports accept an optional
`codec` (`{ encode, decode }`) to bridge non-JSON values.

The codecs live in one folder per codec under `src/codecs` and are exported
independently for tree shaking (they are also re-exported from
`@dldc/ts-api/standard/codecs` for compatibility):

- **`jsonCodec`** — from `@dldc/ts-api/codecs/json` (`src/codecs/json/mod.ts`):
  identity (`encode`/`decode` return their input untouched) with no zenjson
  dependency. It is the default codec of `http`, `sse` and `web`.
- **`createZenjsonCodec(zenjsonTypes, options?)`** — from
  `@dldc/ts-api/codecs/zenjson` (`src/codecs/zenjson/mod.ts`): builds a strict
  zenjson-backed codec from an explicit list of zenjson custom types
  (`{ name, check, sanitize, restore }`), with optional depth/node limits.
  **`zenjsonCodec`** is the default instance using zenjson's own types.
- **`webCodec` / `createWebCodec(options?)`** — from
  `@dldc/ts-api/codecs/web` (`src/codecs/web/mod.ts`): the strict
  zenjson-backed codec named **`"web"`**, built with `createZenjsonCodec` and
  the preconfigured `webCustomTypes` (also re-exported by the standard preset as
  `standardZenjsonTypes`). It handles plain JSON plus `Date` (canonical ISO),
  `BigInt` (`{ negative, digits }`, GET-safe), `URL`, `RegExp`, special numbers
  (`NaN`, `Infinity`, `-Infinity` and `"NegZero"` for `-0`), `undefined` and all
  eight `Temporal.*` types. `Map`, `Set`, `Error`, unknown tags and other
  non-JSON values are rejected with errors tagged in `CodecErreur` carrying
  `code`/`tag`/`path` data (and the standard Error `cause` when applicable).
  `createWebCodec(options)` builds an isolated codec with custom `customTypes`,
  `temporal`, tag allowlists and depth/node limits (there is no `builtins` codec
  option: builtins are validation-only and zenjson types are passed explicitly
  via `customTypes`). This strict codec is the standard preset's default.

For `web`, `http` and `sse`, the codec is explicit and must be the same on both
sides (the default is identity JSON). For `standard`, the server derives the
default `"web"` codec from the strict web custom types plus any explicit
`customTypes` passed to `handleStandard`; the client auto-builds it from the
advertised codec name:

```ts
import { webCodec } from "@dldc/ts-api/codecs/web";

// Client (web transport; the 4th argument to execQuery / execMutation / execStream)
const result = await execMutation(
  client.Graph.aMutation("id"),
  baseUrl,
  undefined,
  webCodec,
);

// Server
return handleWeb(engine, request, { basePath: "/api", codec: webCodec });
```

`execQuery` still GETs short queries with the encoded args AQF-encoded into the
URL; it encodes the args once, verifies the query string round-trips through the
internal AQF parser, and falls back to POST with the already-encoded args when
the URL is too long or the self-check fails. The GET encoding format fixes the
upstream JsonURL negative-string bug, so strings like `"-1"` stay strings.

Temporal values are restored with the codec's injected `temporal` namespace; if
none is passed, the codec looks up `globalThis.Temporal` lazily and throws a
clear `CodecErreur` error with code `TemporalUnavailable` when absent. ts-api never imports a
Temporal polyfill at runtime. Custom type descriptors are tag-based and work across
native/polyfill realms.

Custom value types use a validation-only builtin (`builtin({ getSchema })`) and
a separate zenjson type (for example declared with the `defineCustomType` helper,
which maps `tag`/`serialize`/`deserialize` to a zenjson custom type), both
passed explicitly:

```ts
import { builtin, createBuiltins, parse } from "@dldc/ts-api/server";
import {
  createWebCodec,
  defineCustomType,
} from "@dldc/ts-api/codecs/web";
import { handleStandard } from "@dldc/ts-api/standard/server";
import * as v from "valibot";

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

// Standard server: derives the default "web" codec with web defaults + point.
const server = (request: Request) =>
  handleStandard(engine, request, { basePath: "/api", customTypes: [pointCustomType] });

// Client: supplies the matching descriptor when auto-building the advertised "web" codec.
const client = await createStandardClient(baseUrl, { customTypes: [pointCustomType] });

// For web/http/sse, pass an explicit codec to both sides instead.
const codec = createWebCodec({ customTypes: [pointCustomType] });
```

See the
[standard preset README](https://github.com/dldc-packages/ts-api/blob/main/src/standard/README.md#custom-types)
for the full custom type example.

#### The `standard` preset (discovery, built on web)

The `standard` preset builds on the `web` transport and makes an API
self-describing: a `GET` on the base URL with no endpoint path returns a
plain-JSON discovery document, while every other request is handled exactly as
by `handleWeb`. See the detailed
[standard preset README](https://github.com/dldc-packages/ts-api/blob/main/src/standard/README.md)
for the full reference.

The standard preset bundles the builtins (`standardBuiltins`, the same 15
validation-only entries as `webBuiltins`), re-exports the strict web codec
(`webCodec`, `createWebCodec`, `webCustomTypes`) from
`@dldc/ts-api/codecs/web` for compatibility, and aliases the codec's default
custom types as `standardZenjsonTypes`. It reuses the web transport's schema
and resolver setup:
wrap endpoints in `QueryResult` / `MutationResult` / `StreamResult`, register
the builtins explicitly with
`createBuiltins({ ...standardBuiltins })` (or `...webBuiltins`), and resolve
with `queryResolver` / `mutationResolver` / `streamResolver`. Core `parse` /
`parseFromFile` stay transport-agnostic and never auto-inject the preset.

Server setup:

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
  return await handleStandard(engine, req, {
    basePath: "/api",
    // `codec` is optional: the default "web" codec uses the strict standard
    // custom types plus any explicit `customTypes` option below.
    // customTypes: [pointCustomType],
  });
}
```

`handleStandard(engine, request, options)` takes the same options as
`handleWeb` (`basePath`, `extendsCtx`, `maxBodyBytes`, `maxUrlLength` and a
named `codec`) plus `temporal` (an optional `TTemporalNamespace` for restoring
`Temporal.*` values without `globalThis.Temporal`) and `customTypes` (custom
`TCustomTypeDescriptor` descriptors added to the derived default `"web"` codec) and adds no
extra routing: `GET /api` or `GET /api/` returns discovery, every other request
goes to `handleWeb`. A non-`GET` request on the discovery URL is rejected with
`405` and `Allow: GET`. Endpoint marker kinds are fixed by the protocol version
and shared by the web transport and standard preset. `createStandardDiscovery(engine, options?)` is
also exported if you want to serve the document yourself; `options.codec`
overrides the advertised codec.

`GET /api` returns the protocol v2 discovery document:

```json
{
  "protocolVersion": 2,
  "codec": "web",
  "api": {
    "entries": [],
    "types": []
  }
}
```

- **`protocolVersion`** versions the discovery protocol itself
  (`STANDARD_PROTOCOL_VERSION` from `@dldc/ts-api/standard/types`,
  currently `2`). There is no ts-api package version in the document. Clients
  reject versions they do not know.
- **`codec`** is the name of the codec used for endpoint calls, not for the
  discovery document itself: `"web"` by default (the strict zenjson-backed
  codec using the web custom types), `"json"` for permissive plain JSON, or
  a custom name. Discovery responses are always plain JSON, independent of the
  codec, so a client can read them before knowing which codec the API uses.
- **`api`** is the serializable `ApiTree` produced by
  `extractApi(graph, engine.entries)`: all entries, namespaces, endpoints,
  arguments, return types, comments and type declarations. Generic type
  arguments are preserved in `params` on both `ref` and `builtin` nodes (for
  example `QueryResult<Todo>` carries `Todo` in its `params`, and `Page<Page<number>>`
  keeps both nested arguments). Builtins are represented directly in the graph
  as `{ kind: "builtin", name, params }` nodes.

The web custom types and endpoint marker kinds are fixed by the protocol
version, so discovery does not repeat them: custom types are not sent as metadata
(configure custom type descriptors explicitly on both server and client) and
endpoint kinds come from the standard markers `QueryResult` → `query`,
`MutationResult` → `mutation`, `StreamResult` → `stream` (with the payload type
in `params[0]`). There is no builtin metadata or graph introspection.

The default `"web"` codec makes non-JSON values such as `Date`, Temporal types,
`BigInt`, `URL`, `RegExp`, special numbers and `undefined` survive serialization
without codec setup; `Map`, `Set`, `Error` and unknown tags are rejected. The
web builtins preset must be registered explicitly with
`createBuiltins({ ...webBuiltins })`; builtins are validation-only, custom type
descriptors are passed via `customTypes` to `createWebCodec` /
`handleStandard`, and `createBuiltins` also lets you remove an entry with
`Name: null` or override it by name.

Client side, `createStandardClient` can be used in two modes, depending on
whether the API's `Graph` type is known ahead of time.

**Static typed client (Graph known ahead of time)** — pass the Graph type as a
type argument. It still fetches `GET <baseUrl>` discovery and automatically
resolves the advertised codec (no `webCodec` or codec selection needed), then
returns one fully typed method per endpoint: `Promise<Result>` for
`QueryResult` / `MutationResult` endpoints and `AsyncIterable<Result>` for
`StreamResult` endpoints:

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";
import type { Graph } from "./schema.ts";

const baseUrl = "https://api.example.com/api";
const client = await createStandardClient<{ Graph: Graph }>(baseUrl);

// Query / mutation endpoints return Promise<Result>.
const result = await client.Graph.aQuery("foo", 123); // string
const mutationResult = await client.Graph.aMutation("id"); // boolean

// Stream endpoints return AsyncIterable<Result>.
for await (const value of client.Graph.aStream("topic")) {
  console.log(value); // number
}
```

The static client keeps `baseUrl`, `discovery`, and the dynamic `exec` /
`stream` escape hatches. If the server uses a different codec, `temporal`,
`customTypes` or limits, pass the matching options to `createStandardClient`
(for example `{ customTypes: [pointCustomType] }` or `{ codecs: { name:
codec } }`); the advertised codec name is still resolved automatically. The
lower-level web transport helpers (`query<Types>()` + `execQuery` /
`execMutation` / `execStream` with an explicit `webCodec`) remain available
when you do not want a discovery request, but `createStandardClient<Types>` is
the typed standard client mode.

**Dynamic schema-less client (server/API known at runtime)** — call
`createStandardClient(baseUrl)` without a type argument. `fetchDiscovery`
reads and strictly validates the document, and the returned client executes
endpoints by raw path and args without importing the API's TypeScript types:

```ts
import {
  createStandardClient,
  fetchDiscovery,
} from "@dldc/ts-api/standard/client";

const discovery = await fetchDiscovery(baseUrl);
console.log(discovery.protocolVersion, discovery.codec);

const client = await createStandardClient(baseUrl);

// Query endpoint (GET with AQF args, or POST when the URL would be too long)
const result = await client.exec<string>(["Graph", "aQuery"], ["foo", 123]);

// Mutation endpoint (POST)
const mutationResult = await client.exec<boolean>(["Graph", "aMutation"], ["id"]);

// Stream endpoint (SSE)
for await (const value of client.stream<number>(["Graph", "aStream"], ["topic"])) {
  console.log(value);
}
```

Both modes fetch discovery and `createStandardClient` automatically resolves the
codec advertised by the discovery document without a codec argument:

- `"web"` uses `options.codecs.web` if supplied, otherwise
  `createWebCodec({ temporal, customTypes, maxDepth, maxNodes })`.
  Custom type tags are not advertised in discovery, so supply matching
  `customTypes` or a custom codec when the server uses non-standard descriptors.
- `"json"` maps to `jsonCodec`.
- any other name requires `options.codecs[name]`, else `Unsupported codec "<name>"`.

The dynamic client exposes `exec(path, args?, init?)` (query GET/POST or
mutation POST, chosen from `apiEndpointKinds(discovery.api, WEB_MARKER_KINDS)`)
and `stream(path, args?, init?)` (SSE), both using the resolved codec for
arguments and results. The static typed client exposes the same escape hatches
plus one typed method per endpoint. Custom type descriptors for a custom server type are
passed via `customTypes: [pointCustomType]`; a custom codec's implementation cannot be
serialized in discovery, so pass it by name when creating the client:

```ts
const client = await createStandardClient(baseUrl, {
  codecs: { wrapped: wrappedCodec },
});
```

Pass `{ init }` to `fetchDiscovery` or `createStandardClient` for the discovery
request's fetch options (e.g. auth headers), and per-call `init` to `exec` /
`stream`. Server errors surface as `TransportError` with `status`, `body`,
`code` and `message`. The discovery URL exposes the full graph (including type
declarations and comments), so protect it at the HTTP layer if the API
description is not meant to be public.

Package subpaths: `@dldc/ts-api/codecs/json` (`jsonCodec`),
`@dldc/ts-api/codecs/web` (`webCodec`, `createWebCodec`, `webCustomTypes`,
custom type helpers/descriptors, `CodecErreur`),
`@dldc/ts-api/codecs/zenjson` (`createZenjsonCodec`, `zenjsonCodec`,
`CodecErreur`), `@dldc/ts-api/standard/server` (`handleStandard`,
`createStandardDiscovery`), `/client` (`fetchDiscovery`, `createStandardClient`,
`TStandardClient`, `TStandardTypedClient`, `TStandardTypedClientOf`,
`TStandardClientOptions`),
`/codecs` (`standardCodecs`, `standardBuiltins`, `standardZenjsonTypes`, web
codec and generic codec re-exports, `CodecErreur`, custom type helpers/types)
and `/types` (`STANDARD_PROTOCOL_VERSION`, `TNamedCodec`, `TStandardDiscovery`).
Each codec is implemented in its own folder (`src/codecs/json`,
`src/codecs/web`, `src/codecs/zenjson`) with independent public exports for tree
shaking; there is no root `src/codecs/mod.ts` barrel.

## Examples

Look at the `examples/` directory for complete examples.

The `family-planner` example shows the core client/server loop. Run it with:

```sh
pnpm example:family-planner
```

The `pokedex` example shows the **standard preset**: `handleStandard` serves
protocol v2 discovery alongside queries, mutations and SSE streams, the derived
strict web codec keeps `Date` values intact on both sides, and the
ahead-of-time-known Graph uses the static typed standard client
(`createStandardClient<{ Graph: Graph }>`), which fetches discovery and
resolves the advertised codec automatically (server and client are separate
files). Run it with:

```sh
pnpm example:pokedex
```

Just the pokedex server on its own:

```sh
pnpm example:pokedex:server
```

You can also look at the `tests` directory to see all supported features.
