# Web Transport

The web transport lets you mix request/response calls and Server-Sent Events
streams behind one URL, with typed clients and server-side enforcement of each
endpoint's kind.

## Schema

Wrap every endpoint in one of the three marker types from
`@dldc/ts-api/transports/web/types`:

- **`QueryResult<T>`** — query: GET with AQF-encoded args, or POST fallback.
- **`MutationResult<T>`** — mutation: POST only.
- **`StreamResult<T>`** — stream: POST with `Accept: text/event-stream` (SSE).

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

Marker kinds are fixed by the web transport (`WEB_MARKER_KINDS`); there is no
marker override option. Endpoints not wrapped in a marker are not governed by
the web transport.

## Parse and engine

Core `parse` / `parseFromFile` are transport-agnostic and never auto-inject
transport builtins; only the default `Date` builtin is registered unless you
pass `builtins`. The web transport owns the full web preset in
`@dldc/ts-api/transports/web/builtins`: `QueryResult`, `MutationResult`,
`StreamResult`, `Date`, `BigInt`, `URL`, `RegExp` and the eight `Temporal.*`
types with validation-only schemas. Builtins validate only; serialization is
handled separately by a codec. Register the preset explicitly:

```ts
import { resolve } from "node:path";
import { createBuiltins } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import type { Graph } from "./schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...webBuiltins }),
});
```

Add custom builtins in the same `createBuiltins` call, override an entry by name,
or remove one with `createBuiltins({ ...webBuiltins, Name: null })`.

## Resolvers

The markers are phantom types: resolvers return the plain `T`. Use the typed
helpers from `@dldc/ts-api/transports/web/resolvers` (they wrap `fn` with the
wrapper unwrapped and the args passed as the second argument):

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

Each helper accepts only its matching endpoint kind at the type level, so a
wrong helper is a compile error. `StreamResult` resolvers return an async
iterable; each yielded value is sent as an SSE message.

## Server

`handleWeb(engine, request, options)` handles GET, POST and SSE for the routes
you mount. The endpoint path is decoded from the URL after stripping `basePath`
(omit it when mounted at the root); args come from the AQF query string (GET) or
the JSON body (POST).

```ts
import { handleWeb } from "@dldc/ts-api/transports/web/server";

const hono = new Hono();
hono.get("/api/:path", (c) => handleWeb(engine, c.request, { basePath: "/api" }));
hono.post("/api/:path", (c) => handleWeb(engine, c.request, { basePath: "/api" }));
```

`handleWeb` enforces the marker kind instead of trusting the request:

- query endpoints accept GET or POST and return JSON;
- mutation endpoints accept POST only and return JSON;
- stream endpoints accept POST only with `Accept: text/event-stream` and return
  `text/event-stream`.

Violations return JSON `405` (bad method) or `406` (bad `Accept`) instead of
executing the endpoint, so a GET sent to a mutation cannot run.

Options:

- **`basePath`** — URL prefix stripped before endpoint routing.
- **`extendsCtx`** — forwarded to `engine.run` / `engine.runIterable` for
  request-scoped context.
- **`codec`** — transforms values to/from JSON-compatible objects; must match
  the client codec. Defaults to the strict `webCodec` from
  `@dldc/ts-api/codecs/web` (`webCodec`, `createWebCodec`). Use `jsonCodec` from
  `@dldc/ts-api/codecs/json` for identity JSON, or a custom codec such as
  `createZenjsonCodec`.
- **`maxBodyBytes`** / **`maxUrlLength`** — bound bodies (413) and GET URLs
  (414). Defaults are 1 MiB and 8192 characters.

The default `webCodec` handles plain JSON plus `Date`, `BigInt`, `URL`,
`RegExp`, special numbers, `undefined` and the eight `Temporal.*` types;
`Map`, `Set`, `Error` and unknown tags are rejected. It has no `builtins`
option; custom types are passed explicitly via
`createWebCodec({ customTypes: [pointCustomType] })` (using `defineCustomType`
from `@dldc/ts-api/codecs/web`) and paired with a validation-only builtin
(`builtin({ getSchema })`). Pass a `codec` explicitly on both sides when
overriding the default or using custom types.

```ts
hono.post("/api/:path", (c) =>
  handleWeb(engine, c.request, {
    basePath: "/api",
    extendsCtx: (ctx) => ctx, // inject request-scoped data
  }),
);
```

## Client

Use the helper matching the endpoint kind with `query<{ Graph: Graph }>()`:

```ts
import { query } from "@dldc/ts-api/client";
import {
  execMutation,
  execQuery,
  execStream,
} from "@dldc/ts-api/transports/web/client";

const client = query<{ Graph: Graph }>();
const baseUrl = "https://example.com/api";

const queryResult = await execQuery(client.Graph.aQuery("foo", 123), baseUrl);
const mutationResult = await execMutation(client.Graph.aMutation("id"), baseUrl);

for await (const value of execStream(client.Graph.aStream("topic"), baseUrl)) {
  console.log(value);
}
```

`execQuery` and `execMutation` resolve to the returned value; `execStream`
returns an `AsyncIterable` of the values streamed by the server. Each accepts an
optional 4th `codec` argument; by default both client and server use
`webCodec`. Pass the same codec explicitly on both sides when overriding it
(for example `jsonCodec`).

`execQuery` encodes args once, builds an AQF GET URL and self-checks that it
round-trips; it falls back to POST with the already-encoded args when the URL
exceeds the client limit (default 2000 characters) or the check fails. Server
errors carry `status`, `body`, `code` and `message` via `TransportError`.
