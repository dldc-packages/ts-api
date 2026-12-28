# Pokedex — standard preset

A complete ts-api example using the **standard preset**: `handleStandard`
serves a protocol v2 discovery document alongside queries, mutations and
Server-Sent Events streams behind one HTTP base path, while the derived strict
zenjson codec makes `Date` values survive serialization in both directions. The
API's Graph type is known ahead of time, so the client uses the **static typed**
approach: `query<{ Graph: Graph }>()` plus the web transport's typed
`execQuery` / `execMutation` / `execStream` helpers with `standardCodec`. No
discovery request is needed for this mode; for servers whose API is only known
at runtime, `createStandardClient(baseUrl)` from the standard preset fetches
discovery and returns a schema-less `exec` / `stream` client. The server and
client are split into separate folders.

## Run it

Boot the server on `http://localhost:8000/api`, fetch discovery and run the
client against it, then stop:

```sh
pnpm example:pokedex
```

Or start just the server (keep it running):

```sh
pnpm example:pokedex:server
```

With the server running, `GET http://localhost:8000/api` returns the protocol v2
discovery document.

## Folder layout

```
pokedex/
  README.md     this file
  schema.ts     shared: the Graph type — the API contract both sides type-check against
  main.ts       entry point: boots the server, runs the client, shuts down
  server/       server-side code
    index.ts    engine + a single `handleStandard` route for /api (discovery + API)
    graph.ts    parses the schema with `standardBuiltins` registered
    resolvers.ts  the endpoint implementations
    database.ts   a tiny in-memory pokédex
  client/       client-side code
    api.ts      `createClient(baseUrl)` binding execQuery / execMutation / execStream + standardCodec
    index.ts    the demo, calling typed `client.Graph.pokedex.*` queries
```

## What it demonstrates

### 1. The schema wraps every endpoint in a standard transport kind

The standard preset builds on the **web transport** and reuses its three
endpoint marker types:

- `QueryResult<T>` — served as **GET** (a POST is used when the args make the
  URL too long).
- `MutationResult<T>` — served as **POST**.
- `StreamResult<T>` — served as **Server-Sent Events** (POST +
  `Accept: text/event-stream`).

```ts
export interface PokedexNamespace {
  list: (params?: ListPokemonParams) => QueryResult<Pokemon[]>;
  byId: (id: string) => QueryResult<Pokemon | null>;
  catch: (name: string, shiny?: boolean) => MutationResult<Pokemon>;
  release: (id: string) => MutationResult<Pokemon | null>;
  search: (name: string) => StreamResult<Pokemon>;
}
```

### 2. Register the standard builtins explicitly

`schema.ts` uses `QueryResult` / `MutationResult` / `StreamResult` and `Date`.
Core `parseFromFile` stays transport-agnostic: it only includes the default
`Date` builtin and does not auto-inject transport presets. The standard preset
ships `standardBuiltins` (the same 15 validation-only entries as
`webBuiltins`: `QueryResult`, `MutationResult`, `StreamResult`, `Date`,
`BigInt`, `URL`, `RegExp` and the eight `Temporal.*` types), which
`server/graph.ts` registers explicitly. Serialization is separate from builtins
and handled by the standard codec derived by `handleStandard`:

```ts
import { createBuiltins } from "@dldc/ts-api/server";
import { standardBuiltins } from "@dldc/ts-api/standard/codecs";

export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...standardBuiltins }),
});
```

Because the builtins graph is userland-composable, you can add extra builtins in
the same `createBuiltins` call, override a standard preset entry by name, or
remove one with `createBuiltins({ ...standardBuiltins, Name: null })`.

### 3. The standard server derives the strict codec and serves discovery

`handleStandard(engine, request, { basePath: "/api" })` serves discovery on
`GET /api` and delegates every other request to the web transport. When no
explicit `codec` is passed, it derives the default `"web"` codec from the strict
standard zenjson custom types, so `Date` is encoded as its canonical ISO string
and restored as a real `Date` on both args and results (including streamed
values). Builtins only validate; the codec owns serialization.

`GET /api` returns the protocol v2 discovery document:

```json
{
  "protocolVersion": 2,
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

The document advertises only the protocol version, codec name and API tree.
Standard custom types and endpoint marker kinds are fixed by the protocol
version and are not repeated in discovery. If you add custom values, pass the
same `customTypes` descriptors to `handleStandard` and the client (or a custom
codec); this example only uses the standard types.

### 4. One route serves discovery and everything else

`server/index.ts` routes `/api` and `/api/*` to `handleStandard`; discovery is
returned for a bare `GET /api`, while endpoint calls are picked from the
request (JsonURL query string for GET, JSON body for POST,
`Accept: text/event-stream` for streams):

```ts
export async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
    return new Response("Not found", { status: 404 });
  }
  return await handleStandard(engine, request, { basePath: "/api" });
}
```

The server also **enforces** the declared kind instead of trusting the request:
for example a GET sent to a `MutationResult` endpoint is rejected with `405`,
and a stream requested without the SSE `Accept` header with `406`.

### 5. Two ways to consume a standard server

The standard preset supports both consumption styles:

- **Static typed (this example):** when the Graph type is known ahead of time,
  use the web transport's typed helpers (`query<{ Graph: Graph }>()` plus
  `execQuery` / `execMutation` / `execStream`) with the preset's
  `standardCodec`. It needs no discovery request; the endpoint markers in the
  Graph type select the helper and its result type. `client/api.ts` binds the
  base URL and `standardCodec` to those three helpers, so `client/index.ts` can
  call `api.execQuery(client.Graph.pokedex.list())`,
  `api.execMutation(client.Graph.pokedex.catch("Pikachu"))` and
  `for await (const p of api.execStream(client.Graph.pokedex.search("")))`.
- **Dynamic schema-less:** when the API is only known at runtime, call
  `createStandardClient(baseUrl, options?)`. It fetches `GET /api` discovery,
  resolves the advertised codec, and returns raw `exec<T>(path, args?)` /
  `stream<T>(path, args?)` methods keyed by endpoint path. See the
  [standard preset README](../../src/standard/README.md#dynamic-schema-less-client-serverapi-known-at-runtime)
  for that mode.

The server still exposes discovery (`GET /api`) for dynamic clients, while this
example's static client skips that request and talks to the standard server's
endpoints directly. If the server uses custom codecs, `temporal`, `customTypes`
or different limits, pass the matching codec instance to the web helpers (the
default `standardCodec` matches the default derived server codec).

### 6. A note on resolvers

The standard preset reuses the web transport's `QueryResult` /
`MutationResult` / `StreamResult` markers, which are _phantom_ types — they only
exist at the type level. Resolvers therefore use the typed helpers
`queryResolver` / `mutationResolver` / `streamResolver` (from
`@dldc/ts-api/transports/web/resolvers`) instead of `fn`: they're `fn`
underneath, with the phantom wrapper unwrapped and the typed args passed as the
second argument:

```ts
const catchResolver = mutationResolver(
  graph.Graph.pokedex.catch,
  (_ctx, [name, shiny = false]) => {
    return toPokemon(db.catchPokemon(name, shiny));
  },
);
```

`StreamResult` endpoints return an async generator, and each yielded value is
streamed to the client as an SSE message. Each helper is also typed to a single
endpoint kind, so handing a `MutationResult` to `queryResolver` is a compile
error rather than a silent mis-wiring.
