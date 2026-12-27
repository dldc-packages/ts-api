# Standard Transport

The standard transport makes a ts-api self-describing. It is built on top of
the [web transport](../web/README.md): endpoints are declared, parsed, resolved
and called exactly as with the web transport, and one extra convention is added:

> A `GET` on the API base URL with no endpoint path returns a plain-JSON
> discovery document describing the API.

A client that knows nothing about the API can fetch that document, discover the
endpoint paths, argument/return types and codec, and call the API using raw
paths and arguments.

## Discovery document

With the transport mounted at `/api`, `GET /api` (or `GET /api/`) returns:

```json
{
  "protocolVersion": 1,
  "codec": "json",
  "api": {
    "entries": [],
    "types": []
  }
}
```

- **`protocolVersion`** versions the discovery protocol itself. It is exported
  as `STANDARD_PROTOCOL_VERSION` from
  `@dldc/ts-api/transports/standard/types`. Bump it when the shape or semantics
  of the discovery document change; clients reject versions they do not know.
- **`codec`** is the name of the codec used for endpoint calls (not for the
  discovery document itself). It is `"json"` by default, `"superjson"` when
  using the built-in superjson codec, or a custom name. The discovery document
  is **always plain JSON**, independent of that codec, so a client can read it
  before it knows which codec the API uses.
- **`api`** is the serializable `ApiTree` produced by
  `extractApi(graph, engine.entries)`: one entry namespace per configured
  entry, with all nested endpoints, arguments, return types, doc comments and
  top-level type declarations. Generic type arguments are preserved in
  `params`, including on builtins such as `QueryResult<Todo>`, `Page<T>` or
  `Date`.

A non-`GET` request on the discovery URL is rejected with `405` and an
`Allow: GET` header. Every other path is handled by the web transport's
`handleWeb` exactly as usual (GET/POST/SSE rules, codec decoding, validation).

## Schema, parse and resolvers

The standard transport reuses the web transport's endpoint wrappers and
resolver helpers, so the schema, parse and resolver setup is identical to the
[web transport](../web/README.md):

- Wrap endpoints in `QueryResult<T>`, `MutationResult<T>` or `StreamResult<T>`
  from `@dldc/ts-api/transports/web/types`.
- Parse with `webBuiltins` from `@dldc/ts-api/transports/web/builtins`.
- Resolve with `queryResolver`, `mutationResolver`, `streamResolver` from
  `@dldc/ts-api/transports/web/resolvers`.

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

The discovery document carries the web transport endpoint kind through the
`QueryResult` / `MutationResult` / `StreamResult` builtin name in each
endpoint's `returns` (with the wrapped return type in `params`). For example:

```json
{
  "kind": "endpoint",
  "name": "aQuery",
  "path": ["Graph", "aQuery"],
  "arguments": [
    { "name": "foo", "type": { "kind": "primitive", "type": "string" }, "optional": false },
    { "name": "bar", "type": { "kind": "primitive", "type": "number" }, "optional": false }
  ],
  "returns": {
    "kind": "builtin",
    "name": "QueryResult",
    "params": [{ "kind": "primitive", "type": "string" }]
  }
}
```

## Server

`handleStandard(engine, request, options)` serves discovery on `GET <baseUrl>`
with no path and delegates every other request to `handleWeb`.

```ts
import { resolve } from "node:path";
import { createBuiltins, createEngine } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import { handleStandard } from "@dldc/ts-api/transports/standard/server";
import { superjsonCodec } from "@dldc/ts-api/transports/standard/codecs";
import { queryResolver, streamResolver } from "@dldc/ts-api/transports/web/resolvers";
import type { Graph } from "./schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...webBuiltins }),
});

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    // ...
  ],
});

async function handler(request: Request): Promise<Response> {
  return await handleStandard(engine, request, {
    basePath: "/api",
    codec: superjsonCodec, // optional; plain JSON is the default
  });
}
```

`handleStandard` accepts the same options as `handleWeb`:

- **`basePath`** — URL prefix stripped before endpoint routing and used to
  recognize the discovery URL. Omit it when mounted at the server root.
- **`extendsCtx`** — forwarded to `engine.run` / `engine.runIterable` to inject
  request-scoped data (e.g. the authenticated user).
- **`codec`** — a named `TStandardCodec` used for endpoint calls. Its `name` is
  advertised in the discovery document. Defaults to plain JSON (`"json"`).

With a Hono-style router, mount a single route for the base URL and all
endpoint paths:

```ts
const hono = new Hono();
hono.all("/api", (c) => handleStandard(engine, c.request, { basePath: "/api" }));
hono.all("/api/*", (c) => handleStandard(engine, c.request, { basePath: "/api" }));
```

The discovery document is computed from `engine.graph` and `engine.entries`
and cached per engine, so it is cheap to serve on every `GET <baseUrl>`.
Discovery responses are handled before endpoint dispatch and are not passed
through `extendsCtx` or the API codec.

## Codecs

A standard codec is a web-transport codec (`encode` / `decode`) with a stable
`name`:

```ts
export interface TStandardCodec extends TWebCodec {
  readonly name: string;
}
```

Two codecs are built in and exported from
`@dldc/ts-api/transports/standard/codecs`:

- **`jsonCodec`** (`name: "json"`) — the default; values are sent as-is.
- **`superjsonCodec`** (`name: "superjson"`) — encodes/decodes `Date`, `Map`,
  `Set`, `BigInt`, `URL`, etc. via superjson's `{ json, meta }` envelope.

### Built-in and custom codecs

On the server, pass a named codec to `handleStandard`:

```ts
import {
  jsonCodec,
  superjsonCodec,
} from "@dldc/ts-api/transports/standard/codecs";

// Plain JSON (same as omitting `codec`)
return handleStandard(engine, request, { basePath: "/api" });

// SuperJSON
return handleStandard(engine, request, { basePath: "/api", codec: superjsonCodec });

// Custom codec advertised as "wrapped"
const wrappedCodec = {
  name: "wrapped",
  encode: (value: unknown) => ({ wrapped: value }),
  decode: (value: unknown) => (value as { wrapped?: unknown }).wrapped,
};
return handleStandard(engine, request, { basePath: "/api", codec: wrappedCodec });
```

**The discovery document is always plain JSON**, even when `codec` is
`superjsonCodec` or a custom codec. Only endpoint requests and responses use
the codec.

## Client

Two functions are exported from
`@dldc/ts-api/transports/standard/client`:

- **`fetchDiscovery(baseUrl, init?)`** — performs `GET baseUrl`, validates the
  document (including `protocolVersion`) and returns `TStandardDiscovery`.
- **`createStandardClient(baseUrl, options?)`** — fetches discovery, resolves
  the advertised codec and returns a client with `exec` / `stream` methods
  taking raw endpoint paths and arguments, so you do not need to import the
  API's TypeScript types.

```ts
import {
  createStandardClient,
  fetchDiscovery,
} from "@dldc/ts-api/transports/standard/client";

const baseUrl = "https://api.example.com/api";

const discovery = await fetchDiscovery(baseUrl);
console.log(discovery.protocolVersion, discovery.codec, discovery.api.entries);

const client = await createStandardClient(baseUrl);

// Query endpoint: GET with JsonURL-encoded args (POST if the URL is too long).
const result = await client.exec<string>(["Graph", "aQuery"], ["foo", 123]);

// Mutation endpoint: POST with a JSON args array.
const changed = await client.exec<boolean>(["Graph", "aMutation"], ["id"]);

// Stream endpoint: POST with Accept: text/event-stream, yields SSE messages.
for await (const value of client.stream<number>(["Graph", "aStream"], ["topic"])) {
  console.log(value);
}
```

### Automatic codec resolution

`createStandardClient` automatically uses the codec advertised in the discovery
document:

- `"json"` → `jsonCodec` (identity).
- `"superjson"` → `superjsonCodec`.

No codec argument is needed for either built-in; every `exec` / `stream` call
on the returned client uses the resolved codec for both arguments and results.

A custom codec's implementation cannot be serialized in the discovery JSON (only
its name is advertised), so supply its implementation client-side:

```ts
const client = await createStandardClient(baseUrl, {
  codecs: { wrapped: wrappedCodec },
});
```

If discovery advertises a codec name that is neither built in nor supplied via
`codecs`, `createStandardClient` throws
`Unsupported codec "<name>" in standard discovery document`.

### Endpoint kind detection

`createStandardClient` reads the discovered `ApiTree` and looks at each
endpoint's `returns` builtin name to pick the right web-transport call:

- `QueryResult<...>` → `exec` uses the web transport's `execQuery` (GET, or
  POST when args are too long).
- `MutationResult<...>` → `exec` uses `execMutation` (POST).
- `StreamResult<...>` → `exec` rejects with a hint to use `stream()`;
  `stream` uses `execStream` (SSE).

`exec<T>(path, args?, init?)` resolves to the decoded result, and
`stream<T>(path, args?, init?)` returns an `AsyncIterable<T>`. The generic `T`
is a TypeScript convenience for the caller; it is not inferred from the
runtime discovery document.

### Fetch options and auth

- Pass `init` to `fetchDiscovery(baseUrl, init)` or via
  `createStandardClient(baseUrl, { init })` for the discovery request (e.g.
  `Authorization` headers or an abort `signal`).
- Pass per-call `init` to `client.exec(path, args, init)` and
  `client.stream(path, args, init)` for endpoint requests.
- Authentication and rate limiting remain the responsibility of your HTTP
  layer: `handleStandard` exposes the full graph (including type declarations
  and JSDoc comments) on the discovery URL, so protect that URL if the API
  description is not meant to be public.

## Protocol versioning

- The discovery protocol version is `STANDARD_PROTOCOL_VERSION` (currently
  `1`), exported from `@dldc/ts-api/transports/standard/types`.
- `fetchDiscovery` rejects unknown protocol versions with
  `Unsupported standard protocol version ...`.
- The document deliberately does not include the ts-api package version; the
  protocol version describes the stable discovery/transport contract clients
  rely on.

## Package subpaths

| Subpath | Exports |
| ------- | ------- |
| `@dldc/ts-api/transports/standard/server` | `handleStandard`, `createStandardDiscovery`, `TStandardHandleOptions` |
| `@dldc/ts-api/transports/standard/client` | `fetchDiscovery`, `createStandardClient`, `TStandardClient`, `TStandardClientOptions` |
| `@dldc/ts-api/transports/standard/codecs` | `jsonCodec`, `superjsonCodec`, `standardCodecs` |
| `@dldc/ts-api/transports/standard/types` | `STANDARD_PROTOCOL_VERSION`, `TStandardCodec`, `TStandardDiscovery` |
