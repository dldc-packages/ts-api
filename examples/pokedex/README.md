# Pokedex — TGP v1 example

A complete ts-api example using the Typed Graph Protocol (TGP) v1 integration:
`handleTgp` serves plain-JSON discovery alongside queries, mutations and
Server-Sent Events streams behind one HTTP base path, while the default strict
`"web"` codec makes `Date` values survive serialization in both directions.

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

With the server running, `GET http://localhost:8000/api` returns the TGP v1
discovery document (`protocolVersion`, `api`, `codec`, `getSupport`).

## Folder layout

```
pokedex/
  README.md       this file
  schema.ts       shared Graph type — the API contract both sides use
  main.ts         entry point: boots server, runs client, shuts down
  server/
    index.ts      Hono app + handleTgp route for /api
    graph.ts      parses schema with tgpBuiltins registered
    resolvers.ts  endpoint implementations
    database.ts   in-memory pokédex
  client/
    api.ts        createClient(baseUrl) wrapping TGP client functions
    index.ts      demo calling typed api.Graph.pokedex.* endpoints
```

## What it demonstrates

### 1. Endpoint tags and plain return types

TGP endpoint kinds are declared with JSDoc `@endpoint` tags instead of marker
types; each function maps directly to its result or streamed item type:

```ts
export interface PokedexNamespace {
  /** @endpoint query */
  list: (params?: ListPokemonParams) => Pokemon[];
  /** @endpoint mutation */
  catch: (name: string, shiny?: boolean) => Pokemon;
  /** @endpoint stream */
  search: (name: string) => Pokemon;
}
```

`/** @entry */` on the top-level `Graph` interface marks it as the API entry,
so `createEngine` does not need an explicit `entries` array.

Queries and streams allow GET with AQF-encoded arguments (falling back to POST
when needed) and POST; mutations are POST-only; streams use SSE with
`Accept: text/event-stream`.

### 2. Explicit TGP builtins

Core `parseFromFile` only ships the default `Date` builtin. `server/graph.ts`
registers the TGP builtins preset explicitly — `Date`, `BigInt`, `URL`,
`RegExp` and eight `Temporal.*` entries:

```ts
import { createBuiltins, tgpBuiltins } from "@dldc/ts-api";
import { parseFromFile } from "@dldc/ts-api/core/filesystem";

export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...tgpBuiltins }),
});
```

Builtins accept both runtime values and their TGP web-encoded payloads,
parsing encoded values automatically. `handleTgp` uses the strict `"web"` codec
by default with unified `{ args, meta? }` request and `{ data, meta? }` response
envelopes, including the optional depth/node limits and Temporal namespace
options, and rejects unsupported runtime values (for example `Map`, `Set` or
class instances) with plain-JSON errors.

### 3. Discovery and one route

`server/index.ts` mounts `handleTgp(engine, request, { basePath: "/api" })` in
a Hono app served with `@hono/node-server`. A bare `GET /api` (or
`/api/`) returns the TGP v1 discovery document with `"web"` codec and
`"urlEncoded"` GET support by default. Error payloads are always plain JSON
`{ message, code? }`, even when the web codec is active.

### 4. TGP client

`client/api.ts` fetches discovery with `getDiscovery`, resolves the advertised
codec and `getSupport` mode, builds endpoint paths with TGP's `query` /
`queryToObject` builder, and calls `execQuery` / `execMutation` / `execStream`.
The demo logs the discovered metadata and calls each endpoint:

```ts
const api = createClient(baseUrl);
const discovery = await api.getDiscovery();
const dex = await api.Graph.pokedex.list();
const pikachu = await api.Graph.pokedex.catch("Pikachu");
for await (const p of api.Graph.pokedex.search("")) {
  console.log(p.name, p.caughtAt instanceof Date);
}
```
