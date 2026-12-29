# Pokedex — standard preset

A complete ts-api example using the **standard preset**: `handleStandard`
serves a protocol v1 discovery document alongside queries, mutations and
Server-Sent Events streams behind one HTTP base path, while the canonical strict
`"web"` codec makes `Date` values survive serialization in both directions.

The API's Graph type is known ahead of time, so the client uses the standard
preset's **static typed client**:
`createStandardClient<{ Graph: Graph }>` returns a typed client immediately,
fetches discovery lazily on first use, resolves the advertised codec and exposes
one typed method per endpoint. (Calling `createStandardClient(baseUrl)` without a
type argument gives the dynamic schema-less `exec` / `stream` client instead.)
The server and client live in separate folders.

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

With the server running, `GET http://localhost:8000/api` returns the protocol v1
discovery document.

## Folder layout

```
pokedex/
  README.md       this file
  schema.ts       shared Graph type — the API contract both sides use
  main.ts         entry point: boots server, runs client, shuts down
  server/
    index.ts      engine + handleStandard route for /api
    graph.ts      parses schema with standardBuiltins registered
    resolvers.ts  endpoint implementations
    database.ts   in-memory pokédex
  client/
    api.ts        createClient(baseUrl) wrapping createStandardClient
    index.ts      demo calling typed api.Graph.pokedex.* endpoints
```

## What it demonstrates

### 1. Schema markers

Every endpoint is wrapped in a standard marker type:

```ts
export interface PokedexNamespace {
  list: (params?: ListPokemonParams) => QueryResult<Pokemon[]>;
  byId: (id: string) => QueryResult<Pokemon | null>;
  catch: (name: string, shiny?: boolean) => MutationResult<Pokemon>;
  release: (id: string) => MutationResult<Pokemon | null>;
  search: (name: string) => StreamResult<Pokemon>;
}
```

`QueryResult` is served as GET (POST when args make the URL too long),
`MutationResult` as POST, and `StreamResult` as SSE over POST with
`Accept: text/event-stream`.

### 2. Explicit standard builtins

Core `parseFromFile` is transport-agnostic and does not auto-inject transport
presets. `server/graph.ts` registers `standardBuiltins` explicitly (the same 15
validation-only entries as `webBuiltins`: the three markers, `Date`, `BigInt`,
`URL`, `RegExp` and the eight `Temporal.*` types):

```ts
import { createBuiltins } from "@dldc/ts-api/server";
import { standardBuiltins } from "@dldc/ts-api/standard/codecs";

export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...standardBuiltins }),
});
```

Builtins only validate; `handleStandard` uses the canonical strict `"web"`
codec for serialization. Its default custom types encode `Date` as canonical
ISO and restore a real `Date` in args, results and streamed values. Standard
builtins can still be extended with `createBuiltins`, but custom builtin values
must be serializable by the selected standard codec: `"json"` transfers values
as-is through JSON (possibly creating a TypeScript client type mismatch for
non-JSON values), while `"web"` throws `CodecErreur` on unsupported runtime data
types such as `Map`, `Set` or custom class instances. Custom wire types remain
available through `@dldc/ts-api/codecs/web` and the `web` transport, not the
standard preset.

### 3. Discovery and one route

`server/index.ts` routes `/api` and `/api/*` to
`handleStandard(engine, request, { basePath: "/api" })`. A bare `GET /api`
returns the minimal protocol v1 document, which advertises only the protocol
version, codec name and API tree; endpoint calls use AQF query strings (GET),
JSON bodies (POST) and `Accept: text/event-stream` (streams). The server enforces
the declared marker kind: a GET to a mutation returns `405`, and a stream call
without the SSE `Accept` header returns `406`.

### 4. Static typed client

Client and server are separate, so the client imports `Graph` and passes it to
`createStandardClient<{ Graph: Graph }>`. The client fetches discovery lazily
before its first request and resolves the advertised `"web"` codec
automatically — no manual codec setup. Each endpoint becomes a typed method:

```ts
const api = createStandardClient<{ Graph: Graph }>(baseUrl);
const discovery = await api.getDiscovery();
const dex = await api.Graph.pokedex.list(); // Promise<Pokemon[]>
const pikachu = await api.Graph.pokedex.catch("Pikachu"); // Promise<Pokemon>
for await (const p of api.Graph.pokedex.search("")) {
  console.log(p.name, p.caughtAt instanceof Date); // AsyncIterable<Pokemon>
}
```

`client/api.ts` wraps this client, and `client/index.ts` logs the discovered
protocol/codec and calls the typed endpoints. The client also exposes `baseUrl`,
`getDiscovery()`, `refreshDiscovery()` and the dynamic `exec` / `stream` escape
hatches.

### 5. Typed resolver helpers

The marker types are phantom, so `server/resolvers.ts` uses
`queryResolver` / `mutationResolver` / `streamResolver` from
`@dldc/ts-api/transports/web/resolvers` instead of `fn`. They unwrap the marker
return type and type-check the endpoint kind at compile time; `StreamResult`
resolvers return an async iterable whose yielded values become SSE messages.
