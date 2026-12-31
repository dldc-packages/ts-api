# ts-api

> Use a TypeScript file as an RPC spec, served over Typed Graph Protocol (TGP) v1.

`@dldc/ts-api` lets you describe an API as a regular TypeScript schema file.
The same file drives runtime validation and resolver dispatch on the server and
a type-safe query builder on the client. No code generation, no build step.

Transport, discovery, encoding, and the TGP client are provided by the published
[`typed-graph-protocol`](https://github.com/etienne-dldc/typed-graph-protocol)
package, re-exported from the root of `@dldc/ts-api`.

## Installation

```sh
npm install @dldc/ts-api
# or
pnpm add @dldc/ts-api
```

## Quick start

### 1. Define the schema

Endpoint kinds are declared with JSDoc `@endpoint` tags. Untagged endpoints
default to `query`.

```ts
// schema.ts
export interface Todo {
  id: string;
  title: string;
  done: boolean;
}

/** @entry */
export interface Graph {
  /** @endpoint query */
  list: () => Todo[];
  /** @endpoint mutation */
  create: (title: string) => Todo;
  /** @endpoint stream */
  watch: () => Todo;
}
```

### 2. Create the server

```ts
// server.ts
import { resolve } from "node:path";
import {
  createBuiltins,
  createEngine,
  fn,
  handleTgp,
  streamFn,
  tgpBuiltins,
} from "@dldc/ts-api";
import { parseFromFile } from "@dldc/ts-api/core/filesystem";
import type { Graph } from "./schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...tgpBuiltins }),
});

const engine = createEngine({
  graph,
  resolvers: [
    fn(graph.Graph.list, () => []),
    fn(graph.Graph.create, (_ctx, [title]) => ({
      id: crypto.randomUUID(),
      title,
      done: false,
    })),
    streamFn(graph.Graph.watch, () => (async function* () {})()),
  ],
});

export function handler(request: Request): Promise<Response> {
  return handleTgp(engine, request, { basePath: "/api" });
}
```

The root entry is browser-safe. Only `@dldc/ts-api/core/filesystem` imports
`node:fs` for `parseFromFile` and `readSchemaFile`.

### 3. Call it with the TGP client

```ts
// client.ts
import {
  execMutation,
  execQuery,
  execStream,
  getDiscovery,
  query,
  queryToObject,
} from "@dldc/ts-api";
import type { Graph, Todo } from "./schema.ts";

const q = query<{ Graph: Graph }>();
const baseUrl = "http://localhost:8000/api";

const discovery = await getDiscovery(baseUrl);
const options = {
  codec: discovery.codec,
  getSupport: discovery.getSupport,
};

const list = queryToObject(q.Graph.list());
const todos = await execQuery<Todo[]>(baseUrl, list.path, list.args, options);

const create = queryToObject(q.Graph.create("Buy milk"));
const todo = await execMutation<Todo>(baseUrl, create.path, create.args, options);

const watch = queryToObject(q.Graph.watch());
for await (const item of execStream<Todo>(baseUrl, watch.path, watch.args, options)) {
  console.log(item);
}
```

## Schema rules

- Top-level declarations must be `interface` or `type` aliases.
- An endpoint is an `interface` property whose type is a function. Other object
  properties are nested namespaces.
- Function return types must not contain functions; use nested namespace
  properties instead.
- Namespace and endpoint names must match `^[A-Za-z0-9_~-]+$`.
- `@endpoint query`, `@endpoint mutation`, and `@endpoint stream` set the TGP
  endpoint type. The tag line is stripped from the stored comment. Invalid or
  conflicting tags fail at parse time.
- `@entry` on a top-level interface or type alias marks it as an API entry.
  The tag line is stripped from the stored comment. Entries are stored in the
  parsed graph and used by `createEngine` and `extractApi` when their `entries`
  argument is omitted.
- Generic interfaces, type aliases, and generic wrapper middleware are
  supported.

### Supported types

| TypeScript construct | Supported | Notes |
| --- | --- | --- |
| `string`, `number`, `boolean` | ✅ | Primitives |
| `null` | ✅ | Literal null |
| String, number, and boolean literals | ✅ | Including unions |
| Arrays (`T[]`) | ✅ | |
| Nullable (`T \| null`) | ✅ | |
| Inline objects (`{ foo: string }`) | ✅ | |
| Interfaces and type aliases | ✅ | Including generics |
| Optional properties (`foo?: string`) | ✅ | |
| Functions `(arg: T) => R` | ✅ | RPC endpoints |
| Function return types containing functions | ❌ | Rejected at parse time |
| Recursive types | ❌ | Rejected at parse time |
| `undefined` / `void` | ❌ | Use `null` instead |
| Interface methods | ❌ | Use `prop: () => T` instead |

### Generics and middleware

```ts
export interface Paginated<T> {
  data: T[];
  total: number;
}

export type Admin<T> = T;

export interface Graph {
  todos: () => Paginated<Todo>;
  admin: Admin<{ delete: (id: string) => null }>;
}
```

Resolvers receive the concrete instantiation. Middleware attaches to a type or
namespace and runs before child resolvers:

```ts
import { resolver } from "@dldc/ts-api";

resolver(graph.Admin, async (ctx, next) => {
  if (!isAdmin(ctx)) {
    throw new Error("Forbidden");
  }
  return await next(ctx);
});
```

## Parsing and validation

### `parse<Types>(source, options?)`

Parses TypeScript source text into a graph. It performs no file-system access,
so it runs in Node, browsers, and edge runtimes.

Options:

- `builtins` — a builtins graph from `createBuiltins`; defaults to the core
  `Date`-only registry.
- `missingBuiltinAction` — `"throw"` (default), `"warn"`, `"ignore"`, or
  `{ input, output }`. Auto-registered inputs accept `unknown`, so prefer a real
  builtin for client-supplied data.

### `parseFromFile(path, options?)` and `readSchemaFile(path)`

From `@dldc/ts-api/core/filesystem` (Node-only). `parseFromFile` reads the file
and calls `parse`.

### Builtins

Builtins are validation-only; they carry no wire-format metadata. A custom
builtin receives the runtime value (or the decoded web codec value when the
payload carried metadata) and returns a valibot schema for that value.

```ts
import * as v from "valibot";
import { builtin, createBuiltins, parse } from "@dldc/ts-api";

const PlainDate = builtin<Temporal.PlainDate>({
  getSchema: () => v.instance(Temporal.PlainDate),
});

const graph = parse(source, {
  builtins: createBuiltins({ "Temporal.PlainDate": PlainDate }),
});
```

`createBuiltins` merges over the default `Date` builtin. Add, override, or
remove entries with `Name: null`.

`tgpBuiltins` is the explicit TGP preset for `Date`, `BigInt`, `URL`, `RegExp`,
and the eight `Temporal.*` types (`Instant`, `ZonedDateTime`, `PlainDateTime`,
`PlainDate`, `PlainTime`, `PlainYearMonth`, `PlainMonthDay`, `Duration`). Each
builtin accepts both runtime values and their TGP web-encoded forms (canonical
ISO `Date` strings, `BigInt` strings such as `"123n"`, canonical URL href
strings, canonical `RegExp.prototype.toString()` strings such as `"/ab+c/gi"`,
and canonical Temporal strings) and parses encoded payloads automatically into
runtime values. It contains no endpoint marker types.

```ts
import { createBuiltins, parse, tgpBuiltins } from "@dldc/ts-api";

const graph = parse(schema, { builtins: createBuiltins({ ...tgpBuiltins }) });
```

## Resolvers and engine

```ts
import { createEngine, fn, resolver, streamFn } from "@dldc/ts-api";

const engine = createEngine({
  graph,
  resolvers: [
    fn(graph.Graph.list, (_ctx, [id]) => db.find(id)),
    resolver(graph.Graph, async (ctx, next) => {
      const started = Date.now();
      const result = await next(ctx);
      console.log("elapsed", Date.now() - started);
      return result;
    }),
    streamFn(graph.Graph.watch, () => db.watch()),
  ],
});
```

`fn(path, (ctx, args) => value)` attaches an endpoint implementation.
`streamFn(path, (ctx, args) => asyncIterable)` attaches a streaming endpoint
implementation. `resolver(path, (ctx, next) => result)` attaches middleware.

`createEngine` takes `graph`, `resolvers`, optional `entries`, and optional
`validateOutput` (default `true`). When `entries` is omitted, the engine uses
the top-level namespaces marked with `@entry` in the schema; explicit
`entries` still overrides them. It returns `{ graph, entries, run, runIterable
}`. `run` and `runIterable` accept `{ path, args }` and an optional `extendsCtx`
callback.

### Context

`ApiContext` extends `@dldc/stack`, and `createKey` is re-exported:

```ts
import { createKey, fn, resolver } from "@dldc/ts-api";

const UserKey = createKey<{ id: string }>("user");

resolver(graph.Graph, (ctx, next) =>
  next(ctx.with(UserKey.Provider(currentUser))),
);

fn(graph.Graph.me, (ctx) => ctx.getOrFail(UserKey.Consumer));
```

`ctx.getInputOrFail(graph)` returns validated arguments, `ctx.get` /
`ctx.getOrFail` read keys, and `ctx.with` extends the stack context.

## TGP server

`handleTgp(engine, request, options?)` serves discovery, queries, mutations,
and streams from one `Request` handler. `createTgpDiscovery(engine, options?)`
returns the same discovery object directly and caches it per engine and
options.

Defaults:

- `codec`: `"web"` (`"web"` or `"json"` only)
- `getSupport`: `"urlEncoded"` (`"never"`, `"emptyOnly"`, or `"urlEncoded"`)
- `maxBodyBytes`: 1 MiB (`413` with code `PayloadTooLarge`)
- `maxUrlLength`: 8192 (`414` with code `UriTooLong`)
- `basePath`, `extendsCtx`, `temporal`, `maxDepth`, `maxNodes` are optional.

Routes use TGP paths such as `/api/Graph.users.byId`. Endpoint behavior follows
the `@endpoint` type:

- `query` and `stream`: `GET` or `POST`.
- `mutation`: `POST` only.
- Stream requests require `Accept: text/event-stream` and return SSE `message`
  events; terminal failures are SSE `error` events.
- Query and mutation responses are JSON.
- GET arguments use TGP AQF encoding (`args=AQF(args)` plus optional
  `meta=AQF(meta)`), parsed with TGP's `parseGetQuery`; absent or empty query
  means `[]`. `emptyOnly` rejects query strings; `never` rejects GET on
  endpoints.
- Requests and responses use TGP's unified envelopes: `POST` bodies are
  `{ args: [...], meta? }`; query/mutation responses and SSE `message` event
  `data` are `{ data, meta? }`. The `"web"` codec uses strict direct metadata
  and TGP's `webCodecEncodeArgs` / `webCodecDecodeArgs`; the `"json"` codec
  emits no `meta` and ignores `meta` when present.

`GET <basePath>` (with or without a trailing slash) returns plain JSON:

```json
{
  "protocolVersion": 1,
  "api": { "entries": [], "types": [] },
  "codec": "web",
  "getSupport": "urlEncoded"
}
```

Errors are always plain JSON `{ message, code? }`, regardless of the active
codec: `400` malformed JSON, decode errors, invalid arguments, or
`GraphClientErreur`; `404` unknown endpoints; `405` wrong method; `406` wrong
`Accept`; `413`/`414` limits; `500` resolver or encode failures. Error codes are
taken from `CodecErreur` or an `error.code` property when present.

## TGP client

The root re-exports the complete `typed-graph-protocol@^0.2.3` API, including
`TGP_PROTOCOL_VERSION`, discovery types, web codec data/arguments helpers, GET
query helpers, URL/AQF helpers, and the client functions:

- `query`, `queryToObject`, and query types
- `getDiscovery`, `fetchDiscovery`, `parseDiscovery`
- `execQuery`, `execMutation`, `execStream`
- `execQueryEncoded`, `execMutationEncoded`, `execStreamEncoded`
- `TransportError`

Use the advertised `discovery.codec` and `discovery.getSupport` values in
`TGPExecOptions`. The client encodes GET arguments with AQF and falls back to
POST when the URL cannot be used. The `*Encoded` helpers accept already-encoded
`args` and optional Web Codec `meta`, forwarding them without re-encoding while
decoding responses or stream items with the selected codec.

## Core API

`@dldc/ts-api/core` exports the transport-free core server internals and
re-exports `@dldc/stack` plus the TGP query builder (`query`, `queryToObject`,
and query types):

- `parse`, `createEngine`, `resolver`, `fn`, `streamFn`
- `createBuiltins`, `builtin`, `DEFAULT_BUILTINS`
- `ApiContext`, `createKey`, `GraphClientErreur`, `GraphServerErreur`
- `getStructure`, `extractApi`, `getEndpointResponseStructure`,
  `getEndpointFunctionStructure`
- structure, graph, engine, and query types

`extractApi(graph, entries?)` returns a TGP `ApiTree`: entries contain
namespaces and endpoints with `type` and no `path`, and `types` preserves
declarations, parameters, comments, and builtin/reference params. When
`entries` is omitted, it defaults to the schema's `@entry` declarations. The
result round-trips through TGP's `serializeApiTree` when the used builtins are
registered; serialized entry interfaces include `@entry` tags that `parse`
reads back into the schema entries.

```ts
import { extractApi, getStructure } from "@dldc/ts-api/core";

const api = extractApi(graph);
const structure = getStructure(graph);
```

## Package subpaths

| Subpath | Main exports |
| --- | --- |
| `@dldc/ts-api` | Complete TGP root API plus ts-api parsing, engine, resolvers, builtins, errors, `tgpBuiltins`, `handleTgp`, and `createTgpDiscovery` |
| `@dldc/ts-api/core` | Core server internals without transport/encoding, stack exports, TGP query builder |
| `@dldc/ts-api/core/filesystem` | `parseFromFile`, `readSchemaFile` (Node-only) |

## Examples

- **`family-planner`** — core client/server loop using the query builder and
  engine. Run with `pnpm example:family-planner`.
- **`pokedex`** — full TGP v1 example: `@endpoint` tags, `tgpBuiltins`,
  `handleTgp`, discovery, queries, mutations, SSE streaming, and the TGP client.
  Run with `pnpm example:pokedex` or `pnpm example:pokedex:server`.

See `examples/` for complete examples and `tests/` for supported features.
