# Standard Preset

The standard preset (source `src/standard`) is not a transport: it combines
the [web transport](../transports/web/README.md), the strict web
[codec](../codecs/web/mod.ts) (`webCodec` / `createWebCodec`, named `"web"`),
validation-only builtins (`standardBuiltins`, the same set as `webBuiltins`),
and the strict web custom types (`standardZenjsonTypes`, an alias of
`webCustomTypes`), and adds one convention:

> A `GET` on the API base URL with no endpoint path returns a plain-JSON
> discovery document describing the API.

A client that knows nothing about the API can fetch that document, discover the
codec and API graph (endpoint paths, argument/return types and type
declarations), and call the API using raw paths and arguments.

## Discovery document (protocol v2)

With the transport mounted at `/api`, `GET /api` (or `GET /api/`) returns:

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

- **`protocolVersion`** versions the discovery protocol itself. It is `2` and
  exported as `STANDARD_PROTOCOL_VERSION` from
  `@dldc/ts-api/standard/types`. Clients reject versions they do not
  know with `Unsupported standard protocol version ...`. The standard custom
  types and endpoint marker kinds are fixed by the protocol version and are not
  repeated in the document.
- **`codec`** is the name of the codec used for endpoint calls (not for the
  discovery document itself). It is `"web"` by default (the strict web codec using the web custom types),
  and can be `"json"` or a custom named codec.
- **`api`** is the serializable `ApiTree` produced by
  `extractApi(graph, engine.entries)`: one entry namespace per configured
  entry, with all nested endpoints, arguments, return types, doc comments and
  top-level type declarations. Generic type arguments are preserved in
  `params`, including on builtins such as `QueryResult<Todo>`, `Page<T>` or
  `Date`. Builtins are part of the graph as `{ kind: "builtin", name, params }`
  nodes, not separate discovery metadata.

The discovery document is **always plain JSON**, independent of the endpoint
codec, so a client can read it before it knows which codec the API uses. A
non-`GET` request on the discovery URL is rejected with `405` and an
`Allow: GET` header. Discovery is cached per engine and codec identity.

Every other path is handled by the web transport's `handleWeb` exactly as usual
(GET/POST/SSE rules, GET self-check + POST fallback, codec decoding/encoding,
validation, limits and status mapping).

## Schema, parse and resolvers

The standard preset reuses the web transport's endpoint wrappers and
resolver helpers, so the schema, parse and resolver setup is identical to the
[web transport](../transports/web/README.md):

- Wrap endpoints in `QueryResult<T>`, `MutationResult<T>` or `StreamResult<T>`
  from `@dldc/ts-api/transports/web/types`.
- Core `parse` / `parseFromFile` are transport-agnostic and do not auto-inject
  transport builtins; only the default `Date` builtin is registered unless you
  pass `builtins`. Register the standard preset's builtins explicitly with
  `createBuiltins({ ...standardBuiltins })` (from
  `@dldc/ts-api/standard/codecs`; it is the same set as
  `webBuiltins` from `@dldc/ts-api/transports/web/builtins`). The preset
  contains `QueryResult`, `MutationResult`, `StreamResult`, `Date`, `BigInt`,
  `URL`, `RegExp` and the eight `Temporal.*` types with validation-only
  schemas. Add custom builtins in the same `createBuiltins` call, override an
  entry by name, or remove one with
  `createBuiltins({ ...standardBuiltins, Name: null })`.
- Resolve with `queryResolver`, `mutationResolver`, `streamResolver` from
  `@dldc/ts-api/transports/web/resolvers`.
- Endpoint marker kinds are fixed to the standard three markers below on both
  the web transport and the standard preset; there is no marker override
  option.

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

Each endpoint's return wrapper is matched against the standard marker kinds
(`QueryResult` → `"query"`, `MutationResult` → `"mutation"`, `StreamResult` →
`"stream"`); the standard server and standard clients both use those fixed
markers to choose GET/POST query, POST mutation or SSE stream handling.

## Server

`handleStandard(engine, request, options)` serves discovery on `GET <baseUrl>`
with no path and delegates every other request to `handleWeb`.

```ts
import { resolve } from "node:path";
import { createBuiltins, createEngine } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { handleStandard } from "@dldc/ts-api/standard/server";
import { standardBuiltins } from "@dldc/ts-api/standard/codecs";
import { queryResolver, streamResolver } from "@dldc/ts-api/transports/web/resolvers";
import type { Graph } from "./schema.ts";

const graph = parseFromFile<{ Graph: Graph }>(resolve("./schema.ts"), {
  builtins: createBuiltins({ ...standardBuiltins }),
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
    // `codec` is optional: the default "web" codec uses the strict web
    // custom types plus any explicit `customTypes` option below.
    // customTypes: [pointCustomType],
  });
}
```

`handleStandard` accepts the web transport options plus standard-specific ones:

- **`basePath`** — URL prefix stripped before endpoint routing and used to
  recognize the discovery URL. Omit it when mounted at the server root.
- **`extendsCtx`** — forwarded to `engine.run` / `engine.runIterable` to inject
  request-scoped data (e.g. the authenticated user).
- **`maxBodyBytes`** / **`maxUrlLength`** — forwarded to `handleWeb` (413/414).
- **`codec`** — a named `TNamedCodec` used for endpoint calls. Its `name` is
  advertised in the discovery document. If omitted, `handleStandard` derives
  `createWebCodec({ temporal: options.temporal, customTypes: options.customTypes })`,
  which has the strict web custom types plus any explicit custom type
  descriptors. There is no graph introspection or fail-fast graph tag coverage
  check.
- **`customTypes`** — extra custom `TCustomTypeDescriptor` descriptors enabled by the derived
  `"web"` codec. Only used when no explicit `codec` is provided. Custom type
  descriptors are not advertised in discovery; clients must supply matching
  descriptors or a custom codec.
- **`temporal`** — optional `TTemporalNamespace` passed to the derived codec so
  `Temporal.*` values can be restored without `globalThis.Temporal`.

The web transport and standard preset both use the fixed endpoint marker kinds
(`QueryResult`, `MutationResult`, `StreamResult`); no marker override option is
available.

`createStandardDiscovery(engine, options?)` returns the v2 discovery document
directly (cached per engine and codec identity). `options.codec` overrides the
advertised codec.

With a Hono-style router, mount a single route for the base URL and all
endpoint paths:

```ts
const hono = new Hono();
hono.all("/api", (c) => handleStandard(engine, c.request, { basePath: "/api" }));
hono.all("/api/*", (c) => handleStandard(engine, c.request, { basePath: "/api" }));
```

Discovery responses are handled before endpoint dispatch and are not passed
through `extendsCtx` or the API codec.

## Codecs

The codec layer lives in one folder per codec under `src/codecs`
(`TCodec` with `encode` / `decode`) and is exported independently:
`@dldc/ts-api/codecs/json` (`src/codecs/json/mod.ts`) exports the identity
`jsonCodec` without any zenjson dependency,
`@dldc/ts-api/codecs/web` (`src/codecs/web/mod.ts`) exports the strict
`"web"` codec (`webCodec`, `createWebCodec`) and its custom type helpers, and
`@dldc/ts-api/codecs/zenjson` (`src/codecs/zenjson/mod.ts`) exports
`createZenjsonCodec(zenjsonTypes, options?)` (strict zenjson codec from an
explicit list of zenjson custom types: `{ name, check, sanitize, restore }`),
its default `zenjsonCodec` using zenjson's own types, and the `CodecErreur`
`@dldc/erreur` store. They are also re-exported from
`@dldc/ts-api/standard/codecs` for compatibility with the standard preset
subpath; there is no root `src/codecs/mod.ts` barrel.

The strict web codec layers its preconfigured `webCustomTypes` on top of
`createZenjsonCodec`: `webCodec` is the default `"web"` instance, and
`createWebCodec(options?)` builds an isolated one. The standard preset
re-exports `webCodec`, `createWebCodec`, `webCustomTypes` and the custom type
helpers from `@dldc/ts-api/standard/codecs` for compatibility, and owns
`standardCodecs`, `standardBuiltins` (an alias of `webBuiltins`) and
`standardZenjsonTypes` (an alias of `webCustomTypes`).

A named codec is a web-transport codec (`encode` / `decode`) with a stable
`name` and optional custom-type capability list:

```ts
export interface TNamedCodec extends TWebCodec {
  readonly name: string;
  /** Custom type tags accepted/emitted; [] for json, null/undefined = opaque custom codec. */
  readonly customTypes?: readonly string[] | null;
}
```

The canonical web codec APIs live in `@dldc/ts-api/codecs/web`:

- **`webCodec`** (`name: "web"`) — the default strict zenjson-backed codec.
  Handles plain JSON plus `Date` (canonical ISO), `BigInt` (`{ negative, digits }`
  GET-safe payload), `URL` (href), `RegExp` (`{ source, flags }`), special
  numbers (`"NaN" | "Infinity" | "-Infinity" | "NegZero"`; restore also accepts
  `"-0"`), `undefined` (`null`) and all eight `Temporal.*` types (shared
  `{ kind, value }` payload). `Map`, `Set`, `Error`, unknown tags and other
  non-JSON values are rejected with errors tagged in `CodecErreur` carrying
  stable `code`/`tag`/`path` data (and the standard Error `cause` when
  applicable).
- **`createWebCodec(options?)`** — build an isolated strict codec on top of
  `createZenjsonCodec`: `{ name?, temporal?, customTypes?, includeDefaults?,
  allowTags?, maxDepth?, maxNodes? }`. `customTypes` is an array of custom
  zenjson types (or `TCustomTypeDescriptor` descriptors from `defineCustomType`)
  added after the strict web defaults (`webCustomTypes`, unless
  `includeDefaults: false`); `allowTags` restricts encode/decode to an allowlist
  and fails fast on unknown tags. Invalid types, duplicate tags with different
  objects, and conflicts with default tags fail fast at codec construction.
  There is no `builtins` option: builtins are validation-only.
- **`webCustomTypes`** — the strict web custom type descriptors in canonical
  order (`date`, `bigint`, `url`, `regexp`, `number`, `temporal`, `undefined`).
- Custom type helpers and types: `TCustomTypeDescriptor`, `defineCustomType`,
  `TCustomTypeContext`, `TNamedCodec`, `TWebCodecOptions`, `TTemporalNamespace`,
  `TEMPORAL_TYPE_NAMES`, `TTemporalTypeName`, `getTemporalKind`,
  `isTemporalTypeName`, `CodecErreur`, and the web custom type descriptors
  (`dateCustomType`, `bigintCustomType`, `urlCustomType`, `regexpCustomType`,
  `numberCustomType`, `temporalCustomType`, `undefinedCustomType`). These are
  exported from `@dldc/ts-api/codecs/web`, not from `@dldc/ts-api/server`.

The standard preset's `@dldc/ts-api/standard/codecs` subpath re-exports the web
codec APIs above for compatibility and owns:

- **`standardCodecs`** — the built-in named codecs: `{ web: webCodec, json:
  jsonCodec }`.
- **`standardBuiltins`** — the preset's validation-only builtin set (an alias of
  `webBuiltins`).
- **`standardZenjsonTypes`** — the codec's default custom types array (an alias
  of `webCustomTypes`).
- **`jsonCodec`** (`name: "json"`) — permissive identity (`encode`/`decode`
  return their input untouched, `customTypes: []`). Only safe for plain JSON.
- Generic codecs: `zenjsonCodec`, `createZenjsonCodec`, `TJsonCodec`,
  `TZenjsonCodec`, `TZenjsonCodecOptions`, `TZenjsonType`.

### Rich values with the default web codec

No codec configuration is needed for `Date`, `Temporal`, `BigInt`, `URL`,
`RegExp`, `-0`, `undefined` and friends; the standard server derives the
`"web"` codec from the web custom types (plus explicit `customTypes`) and the
client auto-builds it from the advertised codec name:

```ts
const value = {
  createdAt: new Date(),
  birthday: Temporal.PlainDate.from("2024-01-15"),
  instant: Temporal.Instant.from("2024-01-15T12:34:56.789Z"),
  count: 12345678901234567890n,
  link: new URL("https://example.com"),
  pattern: /ab+c/gi,
  negZero: -0,
};
const result = await client.exec<typeof value>(["Graph", "echo"], [value]);
```

Temporal values are restored with the codec's injected `temporal` namespace. If
no namespace is passed, restore looks up `globalThis.Temporal` lazily and throws
a clear `CodecErreur` error with code `TemporalUnavailable` when absent; ts-api never imports a
Temporal polyfill at runtime. Custom type descriptors are tag-based and work across
native/polyfill realms.

### Custom types

Builtins are validation-only (`builtin({ getSchema })`). Custom type descriptors are
independent: declare a `TCustomTypeDescriptor` with `defineCustomType` and pass it explicitly
to the server's derived codec (`handleStandard({ customTypes })`), to an explicit
codec (`createWebCodec({ customTypes })`), or to the client that
auto-builds `"web"`:

```ts
import * as v from "valibot";
import { builtin, createBuiltins, parse } from "@dldc/ts-api/server";
import {
  createWebCodec,
  defineCustomType,
} from "@dldc/ts-api/codecs/web";
import { handleStandard } from "@dldc/ts-api/standard/server";

const pointCustomType = defineCustomType<Point, [number, number]>({
  tag: "point",
  check: (value): value is Point => value instanceof Point,
  serialize: (value) => [value.x, value.y],
  deserialize: (value) => {
    if (!Array.isArray(value) || value.length !== 2) throw new Error("Bad point");
    return new Point(value[0], value[1]);
  },
});

const graph = parse(source, {
  builtins: createBuiltins({
    Point: builtin<Point>({ getSchema: () => v.instance(Point) }),
  }),
});

// Server: derived "web" codec has web defaults + "point".
return handleStandard(engine, request, { basePath: "/api", customTypes: [pointCustomType] });

// Client: supply the same descriptor when auto-building the advertised "web" codec.
const client = await createStandardClient(baseUrl, { customTypes: [pointCustomType] });
```

Custom type descriptors are not included in the discovery document: the
web custom types are fixed by the protocol version, so a client without the
matching descriptor cannot encode/decode custom values. Web/http/sse codecs are
explicit on both sides: pass the same `createWebCodec({ customTypes:
[pointCustomType] })` instance (or equivalent) to the client and server. The standard
server's derived codec is cached per engine and `customTypes` array identity, so
repeated requests with the same array reuse the same codec while distinct
arrays stay isolated.

### Explicit codecs

On the server, pass a named codec to `handleStandard`:

```ts
import { createWebCodec } from "@dldc/ts-api/codecs/web";
import { jsonCodec } from "@dldc/ts-api/codecs/json";

// Same as omitting `codec` (derived from web custom types + options.customTypes).
return handleStandard(engine, request, { basePath: "/api" });

// Plain JSON only. Discovery advertises codec "json".
return handleStandard(engine, request, { basePath: "/api", codec: jsonCodec });

// Custom strict codec with extra custom type descriptors.
const custom = createWebCodec({ customTypes: [pointCustomType] });
return handleStandard(engine, request, { basePath: "/api", codec: custom });

// Custom codec advertised by name as "wrapped"; clients supply it via codecs.
const wrappedCodec = {
  name: "wrapped",
  encode: (value: unknown) => ({ wrapped: value }),
  decode: (value: unknown) => (value as { wrapped?: unknown }).wrapped,
};
return handleStandard(engine, request, { basePath: "/api", codec: wrappedCodec });
```

**The discovery document is always plain JSON**, even for custom codecs. Only
endpoint requests and responses use the codec. Errors (malformed/decode 400,
resolver/encode 500, limits 413/414) use the same codec when encodable, falling
back to minimal safe JSON.

## Client

`@dldc/ts-api/standard/client` exports:

- **`fetchDiscovery(baseUrl, init?)`** — performs `GET baseUrl` and strictly
  validates the document (`protocolVersion === 2`, non-empty codec string, and
  `api` tree). Unknown extra fields are accepted for forward compatibility.
  Non-2xx/network failures throw a `TransportError` with
  `status`/`body`/`code`/`message`.
- **`createStandardClient(baseUrl, options?)`** — fetches discovery, resolves
  the advertised codec automatically, and returns a client. There are two
  consumption modes, both using the same discovery document and codec
  resolution.
- **`TStandardClient`** — the dynamic schema-less client interface with raw
  `exec` / `stream` methods keyed by endpoint path.
- **`TStandardTypedClient<Types>`** — a standard client typed from a known
  Graph type map at compile time, combining `TStandardClient` with
  `TStandardTypedClientOf<Types>`.
- **`TStandardTypedClientOf<T>`** — maps a Graph type to typed endpoint methods:
  `Promise<Result>` for `QueryResult` / `MutationResult` endpoints and
  `AsyncIterable<Result>` for `StreamResult` endpoints.
- **`TStandardClientOptions`** — options shared by both modes.

### Static typed client (Graph known ahead of time)

When the API's Graph type is known at compile time, pass it as the type argument
(`createStandardClient<{ Graph: Graph }>`). The client still fetches discovery
and resolves the advertised codec automatically — the caller does not pass a
codec. Every endpoint becomes a fully typed method: query and mutation
endpoints return `Promise<Result>`, stream endpoints return
`AsyncIterable<Result>`, and arguments/results are inferred from the schema.

```ts
import { createStandardClient } from "@dldc/ts-api/standard/client";
import type { Graph } from "./schema.ts";

const baseUrl = "https://api.example.com/api";
const client = await createStandardClient<{ Graph: Graph }>(baseUrl);

// Query / mutation endpoints return Promise<Result>.
const result = await client.Graph.aQuery("foo", 123); // string
const changed = await client.Graph.aMutation("id"); // boolean

// Stream endpoints return AsyncIterable<Result>.
for await (const value of client.Graph.aStream("topic")) {
  console.log(value); // number
}
```

The static client also keeps `client.baseUrl`, `client.discovery`, and the
dynamic `client.exec` / `client.stream` escape hatches. The `Graph` type can be
the same schema interface used on the server (for example imported from
`./schema.ts`); endpoint markers (`QueryResult`, `MutationResult`,
`StreamResult`) determine whether a method returns a `Promise` or an
`AsyncIterable`. If the server uses `temporal`, `customTypes`, a different codec
or different limits, pass the matching options (`temporal`, `customTypes`,
`codecs`, `maxDepth`, `maxNodes`) to `createStandardClient`; the advertised
codec name is still resolved automatically.

The lower-level web transport helpers (`query<Types>()` + `execQuery` /
`execMutation` / `execStream` with an explicit `webCodec` from
`@dldc/ts-api/codecs/web`) remain available when you do not want a discovery
request, but `createStandardClient<Types>` is the typed standard client mode.

### Dynamic schema-less client (server/API known at runtime)

When the server is only known at runtime (or the client should not import the
API types), call `createStandardClient(baseUrl, options?)` without a type
argument. It returns a schema-less client with raw `exec` / `stream` methods
keyed by endpoint path:

```ts
import {
  createStandardClient,
  fetchDiscovery,
} from "@dldc/ts-api/standard/client";

const baseUrl = "https://api.example.com/api";

const discovery = await fetchDiscovery(baseUrl);
console.log(discovery.protocolVersion, discovery.codec);

const client = await createStandardClient(baseUrl);

// Query endpoint: GET with AQF-encoded args (POST fallback when too long).
const result = await client.exec<string>(["Graph", "aQuery"], ["foo", 123]);

// Mutation endpoint: POST.
const changed = await client.exec<boolean>(["Graph", "aMutation"], ["id"]);

// Stream endpoint: POST with Accept: text/event-stream, yields SSE values.
for await (const value of client.stream<number>(["Graph", "aStream"], ["topic"])) {
  console.log(value);
}
```

`TStandardClientOptions`:

- **`codecs`** — `{ [name]: TNamedCodec | TWebCodec }` overrides `"web"` /
  `"json"` or supplies custom codecs advertised by the server. A custom codec's
  implementation cannot travel in discovery; if the advertised name is neither
  built in nor supplied, client creation throws `Unsupported codec "<name>"`.
- **`temporal`** — Temporal namespace used when auto-building the `"web"` codec.
- **`customTypes`** — extra custom `TCustomTypeDescriptor[]` descriptors for the auto-built
  `"web"` codec.
- **`init`** — fetch options for the discovery request (per-call `init` is
  passed to `exec` / `stream`).
- **`maxDepth`** / **`maxNodes`** — encode/decode limits for the auto-built
  `"web"` codec (defaults 128 / 100 000).

### Automatic codec resolution

- `"web"` → `options.codecs.web` if supplied, otherwise
  `createWebCodec({ temporal, customTypes, maxDepth, maxNodes })`. Custom
  types are standard for the protocol version, so they are not read from
  discovery; supply custom `customTypes` (or a custom codec) when needed.
- `"json"` → `jsonCodec` (or `options.codecs.json`).
- any other name → requires `options.codecs[name]`, else
  `Unsupported codec "<name>"`.

Endpoint kinds are resolved from the fixed `WEB_MARKER_KINDS` mapping (and from
the Graph marker types at compile time in static mode), not discovery metadata
or builtin metadata:

- query (`QueryResult`) → GET with defensive AQF self-check and POST fallback.
- mutation (`MutationResult`) → POST.
- stream (`StreamResult`) → SSE; the dynamic `exec` rejects with a hint to use
  `stream()`, while the static typed method returns `AsyncIterable<Result>`.
- marker kinds are fixed by the web transport and standard preset; custom
  markers are not configurable.

Schema-less decode is strict codec decode: unknown/invalid tags, non-JSON
payloads, malformed envelopes and exceeded depth/node limits are rejected
client-side; full schema validation remains server-authoritative. Server errors
surface as `TransportError` with `status`, `body`, `code` and `message` (SSE
errors are `error` events decoded with the codec).

## Protocol versioning

- The discovery protocol version is `STANDARD_PROTOCOL_VERSION` (`2`),
  exported from `@dldc/ts-api/standard/types`.
- `fetchDiscovery` rejects unknown protocol versions with
  `Unsupported standard protocol version ...`; protocol v1 clients fail
  clearly against v2 servers.
- The protocol version fixes the web custom types and endpoint marker kinds;
  the document only advertises the codec name and API graph.
- The document deliberately does not include the ts-api package version; the
  protocol version describes the stable discovery/transport contract clients
  rely on.

## Package subpaths

| Subpath | Exports |
| ------- | ------- |
| `@dldc/ts-api/codecs/json` | `jsonCodec`, `TJsonCodec`, `TCodec` |
| `@dldc/ts-api/codecs/web` | `webCodec`, `createWebCodec`, `webCustomTypes`, `TNamedCodec`, `TWebCodecOptions`, custom type helpers/types (`TCustomTypeDescriptor`, `defineCustomType`, `TCustomTypeContext`, `TWebCustomType`, web descriptors), `CodecErreur`, `getTemporalKind`, `isTemporalTypeName`, `TEMPORAL_TYPE_NAMES`, `TTemporalTypeName` |
| `@dldc/ts-api/codecs/zenjson` | `createZenjsonCodec`, `zenjsonCodec`, `isValidZenjsonType`, `CodecErreur`, `TZenjsonCodec`, `TZenjsonCodecOptions`, `TZenjsonType`, `TCodec` |
| `@dldc/ts-api/standard/server` | `handleStandard`, `createStandardDiscovery`, `TStandardHandleOptions` |
| `@dldc/ts-api/standard/client` | `fetchDiscovery`, `createStandardClient`, `TStandardClient`, `TStandardTypedClient`, `TStandardTypedClientOf`, `TStandardClientOptions` |
| `@dldc/ts-api/standard/codecs` | Standard preset (`standardCodecs`, `standardBuiltins`, `standardZenjsonTypes`), web codec re-exports (`webCodec`, `createWebCodec`, `webCustomTypes`), generic codec re-exports (`jsonCodec`, `zenjsonCodec`, `createZenjsonCodec`), `CodecErreur`, custom type helpers/types (`TCustomTypeDescriptor`, `defineCustomType`, `TCustomTypeContext`, web descriptors), `getTemporalKind`, `isTemporalTypeName`, `TEMPORAL_TYPE_NAMES`, `TTemporalTypeName` |
| `@dldc/ts-api/standard/types` | `STANDARD_PROTOCOL_VERSION`, `TNamedCodec`, `TStandardDiscovery` |
