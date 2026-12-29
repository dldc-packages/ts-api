# Standard Preset

The standard preset (source `src/standard`) combines the
[web transport](../transports/web/README.md), the strict web
[codec](../codecs/web/mod.ts) (`webCodec` / `createWebCodec`, named `"web"`),
validation-only builtins (`standardBuiltins`, the same set as `webBuiltins`)
and the strict web custom types (`standardZenjsonTypes`, an alias of
`webCustomTypes`). It adds one convention:

> A `GET` on the API base URL with no endpoint path returns a plain-JSON
> discovery document describing the API.

## Discovery document (protocol v1)

`GET /api` (or `GET /api/`) returns:

```json
{
  "protocolVersion": 1,
  "codec": "web",
  "api": { "entries": [], "types": [] }
}
```

- **`protocolVersion`** is `STANDARD_PROTOCOL_VERSION` (`1` from
  `@dldc/ts-api/standard/types`). Clients reject unknown versions with
  `Unsupported standard protocol version ...`.
- **`codec`** is the codec name for endpoint calls, not for the discovery
  document: `"web"` by default or `"json"`.
- **`api`** is the `ApiTree` from `extractApi(graph, engine.entries)`:
  entries, endpoints, arguments, return types, comments and type declarations.
  Generic arguments are preserved in `params`; builtins appear as
  `{ kind: "builtin", name, params }` nodes (for example `QueryResult<Todo>`
  carries `Todo`).

The document is always plain JSON, independent of the endpoint codec, so a
client can read it before knowing which codec the API uses. A non-`GET` request
on the discovery URL returns `405` with `Allow: GET`. Discovery is cached per
engine and codec identity.

Standard custom types and endpoint marker kinds are fixed by the protocol
version and are not repeated in the document. Custom type descriptors are not
advertised: configure matching `customTypes` on both sides. Every other request
is delegated to `handleWeb` (GET/POST/SSE rules, AQF GET self-check + POST
fallback, codec handling, validation, limits and status mapping).

## Schema, parse and resolvers

The preset reuses the web transport's endpoint markers and resolver helpers:

- Wrap endpoints in `QueryResult<T>`, `MutationResult<T>` or `StreamResult<T>`
  from `@dldc/ts-api/transports/web/types`.
- Core `parse` / `parseFromFile` are transport-agnostic and never auto-inject
  transport builtins. Register `standardBuiltins` explicitly with
  `createBuiltins({ ...standardBuiltins })` (from
  `@dldc/ts-api/standard/codecs`; the same set as `webBuiltins`). It contains
  the three markers, `Date`, `BigInt`, `URL`, `RegExp` and the eight
  `Temporal.*` types with validation-only schemas. Add custom builtins,
  override an entry by name, or remove one with
  `createBuiltins({ ...standardBuiltins, Name: null })`.
- Resolve with `queryResolver`, `mutationResolver` and `streamResolver` from
  `@dldc/ts-api/transports/web/resolvers`.

Endpoint marker kinds are fixed by `WEB_MARKER_KINDS` (`QueryResult` → query,
`MutationResult` → mutation, `StreamResult` → stream), with no override option.
See the [web transport README](../transports/web/README.md) for schema and
resolver examples.

## Server

`handleStandard(engine, request, options)` serves discovery on `GET <baseUrl>`
with no endpoint path and delegates every other request to `handleWeb`.

```ts
import { resolve } from "node:path";
import { createBuiltins, createEngine } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { handleStandard } from "@dldc/ts-api/standard/server";
import { standardBuiltins } from "@dldc/ts-api/standard/codecs";
import type { Graph } from "./schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...standardBuiltins }),
});
const engine = createEngine({ graph, entries: ["Graph"], resolvers });

async function handler(request: Request): Promise<Response> {
  return await handleStandard(engine, request, { basePath: "/api" });
}
```

`handleStandard` options:

- **`basePath`** — URL prefix stripped before routing and checked for the
  discovery URL. Omit it when mounted at the root.
- **`extendsCtx`** — forwarded to `engine.run` / `engine.runIterable` for
  request-scoped context.
- **`maxBodyBytes`** / **`maxUrlLength`** — forwarded to `handleWeb` (413/414;
  defaults 1 MiB and 8192 characters).
- **`codec`** — a `TStandardCodec` for endpoint calls; its `name` must be
  `"web"` or `"json"` and is advertised in discovery. If omitted, the server
  derives `createWebCodec({ temporal, customTypes })` (strict web defaults plus
  any explicit descriptors).
- **`customTypes`** — extra `TCustomTypeDescriptor` descriptors enabled by the
  derived `"web"` codec (ignored when an explicit `codec` is supplied).
- **`temporal`** — optional `TTemporalNamespace` for restoring `Temporal.*`
  values without `globalThis.Temporal`.

A non-`GET` request on the discovery URL returns `405` with `Allow: GET`;
discovery responses bypass `extendsCtx` and the API codec. Mount one route for
both the base URL and all API paths (for example `hono.all("/api", ...)` and
`hono.all("/api/*", ...)`). `createStandardDiscovery(engine, options?)` returns
the v1 document directly; `options.codec` overrides the advertised codec.

## Codecs and custom types

The canonical codecs live in independent subpaths:

- `@dldc/ts-api/codecs/json` — identity `jsonCodec` (`name: "json"`,
  `customTypes: []`), only safe for plain JSON.
- `@dldc/ts-api/codecs/zenjson` — `createZenjsonCodec(zenjsonTypes, options?)`
  for strict zenjson codecs from explicit custom types
  (`{ name, check, sanitize, restore }`), plus default `zenjsonCodec` and
  optional `maxDepth` / `maxNodes` limits.
- `@dldc/ts-api/codecs/web` — the strict `"web"` codec (`webCodec`,
  `createWebCodec`), `webCustomTypes`, custom type helpers and `CodecErreur`.

A named codec (`TNamedCodec`) is a web codec with a stable `name` and an
optional `customTypes` tag list. `webCodec` handles plain JSON plus `Date`
(canonical ISO), `BigInt` (GET-safe `{ negative, digits }`), `URL`, `RegExp`,
special numbers (`NaN`, `Infinity`, `-Infinity`, `-0`), `undefined` and all
eight `Temporal.*` types. `Map`, `Set`, `Error`, unknown tags and other non-JSON
values are rejected with `CodecErreur` data (`code`, optional `tag`/`path`).

`createWebCodec(options?)` builds an isolated strict codec with
`{ name?, temporal?, customTypes?, includeDefaults?, allowTags?, maxDepth?,
maxNodes? }`. `customTypes` accepts zenjson custom types or descriptors from
`defineCustomType`, added after `webCustomTypes` unless `includeDefaults:
false`; `allowTags` restricts encode/decode to an allowlist. Invalid types,
duplicate tags with different objects and conflicts with default tags fail fast
at construction. There is no `builtins` option: builtins are validation-only,
and custom types are passed explicitly via `customTypes`. Temporal values
restore through `temporal` or lazily through `globalThis.Temporal`; if
unavailable, `CodecErreur` reports `TemporalUnavailable`. ts-api never imports
a Temporal polyfill at runtime.

`@dldc/ts-api/standard/codecs` owns the preset exports and re-exports the codec
APIs (`webCodec`, `createWebCodec`, `webCustomTypes`, `jsonCodec`,
`zenjsonCodec`, `createZenjsonCodec`, `CodecErreur`, custom type helpers/types):

- **`standardCodecs`** — `{ web: webCodec, json: jsonCodec }`.
- **`standardBuiltins`** — alias of `webBuiltins`.
- **`standardZenjsonTypes`** — alias of `webCustomTypes`.

### Custom types

Declare a `TCustomTypeDescriptor` with `defineCustomType` and pass it to the
server's derived codec (or an explicit codec) and to the client:

```ts
import * as v from "valibot";
import { builtin, createBuiltins, parse } from "@dldc/ts-api/server";
import { defineCustomType } from "@dldc/ts-api/codecs/web";
import { handleStandard } from "@dldc/ts-api/standard/server";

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

// Server: the derived "web" codec has the web defaults + "point".
const handler = (request: Request) =>
  handleStandard(engine, request, {
    basePath: "/api",
    customTypes: [pointCustomType],
  });

// Client: supply the same descriptor when auto-building the advertised "web" codec.
const client = createStandardClient(baseUrl, {
  customTypes: [pointCustomType],
});
```

For `web`, `webCodec` is already the default; pass the same
`createWebCodec({ customTypes: [pointCustomType] })` instance (or equivalent)
explicitly on both sides when adding custom types. For `http` and `sse`, pass
an explicit web codec on both sides when you need non-JSON values. The standard
server caches its derived codec per engine and `customTypes` array identity.

Pass an explicit `codec` to `handleStandard` to use `jsonCodec` or a
configured web codec, for example
`createWebCodec({ customTypes: [pointCustomType] })`. Discovery only advertises
the closed codec enum `"web" | "json"`; codec names outside that set are
rejected. To use a custom implementation under one of those names, pass it as
`codec` on the server and override the matching `options.codecs.web` or
`options.codecs.json` on the client. The discovery document stays plain JSON;
only endpoint requests/responses use the codec. Error responses use the same
codec when encodable, falling back to minimal safe JSON.

## Client

`@dldc/ts-api/standard/client` exports `fetchDiscovery`,
`createStandardClient`, `TStandardClient`, `TStandardTypedClient`,
`TStandardTypedClientOf` and `TStandardClientOptions`.

- **`fetchDiscovery(baseUrl, init?)`** GETs `baseUrl`, validates
  `protocolVersion === 1`, `codec` is `"web"` or `"json"`, and the `api` tree;
  it rejects unknown versions and other codec names. Non-2xx responses and
  network failures throw
  `TransportError` with `status`, `body`, `code` and `message`.
- **`createStandardClient(baseUrl, options?)`** is synchronous and returns a
  client in one of two modes immediately. Discovery is fetched lazily before the
  first request through one shared promise, so concurrent calls do not duplicate
  the request; the advertised codec and endpoint kinds are resolved from it.
- **`TStandardClient`** — client with `baseUrl`, `getDiscovery()`,
  `refreshDiscovery()`, `exec` and `stream`. `getDiscovery()` returns the cached
  discovery (fetching on first call), while `refreshDiscovery()` force-refetches
  it and updates the client's codec and endpoint metadata. **`TStandardTypedClient<Types>`**
  combines `TStandardClient` with `TStandardTypedClientOf<Types>`, which maps a
  Graph type to endpoint methods: `Promise<Result>` for
  `QueryResult`/`MutationResult` and `AsyncIterable<Result>` for `StreamResult`.

### Static typed client (Graph known ahead of time)

Pass the Graph type as a type argument. The client fetches discovery lazily
before the first request and resolves the advertised codec automatically; every
endpoint becomes a typed method:

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";
import type { Graph } from "./schema.ts";

const baseUrl = "https://api.example.com/api";
const client = createStandardClient<{ Graph: Graph }>(baseUrl);

const result = await client.Graph.aQuery("foo", 123); // Promise<string>
const changed = await client.Graph.aMutation("id"); // Promise<boolean>

for await (const value of client.Graph.aStream("topic")) {
  console.log(value); // number
}
```

The static client keeps `client.baseUrl`, `client.getDiscovery()`,
`client.refreshDiscovery()` and the dynamic `client.exec` / `client.stream`
escape hatches. Endpoint markers in the Graph
determine whether a method returns a `Promise` or an `AsyncIterable`. Pass
matching `temporal`, `customTypes`, `codecs`, `maxDepth` or `maxNodes` options
when the server uses them; the advertised codec name is still resolved
automatically. The lower-level web helpers (`query<Types>()` + `execQuery` /
`execMutation` / `execStream`) remain available on their own subpath.

### Dynamic schema-less client (API known at runtime)

Omit the type argument to call endpoints by raw path and args:

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";

const client = createStandardClient(baseUrl);
const discovery = await client.getDiscovery();
console.log(discovery.protocolVersion, discovery.codec);

const result = await client.exec<string>(["Graph", "aQuery"], ["foo", 123]);
const changed = await client.exec<boolean>(["Graph", "aMutation"], ["id"]);
for await (const value of client.stream<number>(
  ["Graph", "aStream"],
  ["topic"],
)) {
  console.log(value);
}
```

`TStandardClientOptions`:

- **`codecs`** — `{ web?, json? }` overrides the `"web"` or `"json"` codec
  implementation. Discovery only advertises those two names; any other name is
  rejected as unsupported.
- **`temporal`** — Temporal namespace for the auto-built `"web"` codec.
- **`customTypes`** — extra custom type descriptors for the auto-built `"web"`
  codec.
- **`init`** — fetch options for discovery requests (`getDiscovery`, first
  request and `refreshDiscovery`); per-call `init` is passed to `exec` /
  `stream` for the endpoint request.
- **`maxDepth`** / **`maxNodes`** — codec limits for the auto-built `"web"`
  codec (defaults 128 / 100 000).

### Codec resolution and endpoint kinds

Codec resolution: `"web"` uses `options.codecs.web` or
`createWebCodec({ temporal, customTypes, maxDepth, maxNodes })`; `"json"` uses
`options.codecs.json` or `jsonCodec`. The discovery `codec` is restricted to
`"web" | "json"` and other names are rejected. Endpoint kinds come from the fixed `WEB_MARKER_KINDS`
mapping (and from Graph markers at compile time in static mode), not from
discovery or builtin metadata. `exec` rejects stream endpoints with a hint to
use `stream()`. Client-side codec decode is strict; full schema validation
remains server-authoritative. Server errors surface as `TransportError`; SSE
errors are `error` events decoded with the codec. The discovery URL exposes the
full API description, so protect it if it should not be public.

## Protocol versioning

`STANDARD_PROTOCOL_VERSION` (`1`, from `@dldc/ts-api/standard/types`) versions
discovery. `fetchDiscovery` rejects unknown versions. The protocol version fixes
the web custom types and endpoint marker kinds; the document advertises only the
codec name and API graph, not the ts-api package version.

## Package subpaths

| Subpath | Exports |
| ------- | ------- |
| `@dldc/ts-api/codecs/json` | `jsonCodec`, `TJsonCodec`, `TCodec` |
| `@dldc/ts-api/codecs/web` | `webCodec`, `createWebCodec`, `webCustomTypes`, `TNamedCodec`, `TWebCodecOptions`, custom type helpers/types, `CodecErreur`, temporal helpers/types |
| `@dldc/ts-api/codecs/zenjson` | `createZenjsonCodec`, `zenjsonCodec`, `isValidZenjsonType`, `CodecErreur`, codec types |
| `@dldc/ts-api/standard/server` | `handleStandard`, `createStandardDiscovery`, `TStandardHandleOptions` |
| `@dldc/ts-api/standard/client` | `fetchDiscovery`, `createStandardClient`, `TStandardClient`, `TStandardTypedClient`, `TStandardTypedClientOf`, `TStandardClientOptions` |
| `@dldc/ts-api/standard/codecs` | `standardCodecs`, `standardBuiltins`, `standardZenjsonTypes`, codec API re-exports, custom type helpers/types |
| `@dldc/ts-api/standard/types` | `STANDARD_PROTOCOL_VERSION`, `TNamedCodec`, `TStandardCodecName`, `TStandardCodec`, `TStandardDiscovery` |
