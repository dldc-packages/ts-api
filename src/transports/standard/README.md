# Standard Transport

The standard transport is a preconfigured preset built on top of the
[web transport](../web/README.md) and the strict
[zenjson codec](../../codecs/zenjson/mod.ts): it bundles validation-only builtins
(`standardBuiltins`, the same set as `webBuiltins`), the standard zenjson types
(`standardZenjsonTypes`) and the standard codec (`standardCodec`, built with
`createZenjsonCodec`), and adds one convention:

> A `GET` on the API base URL with no endpoint path returns a plain-JSON
> discovery document describing the API.

A client that knows nothing about the API can fetch that document, discover the
endpoint paths, argument/return types, codec, advertised wire tags, builtin
names and endpoint marker kinds, and call the API using raw paths and arguments.

## Discovery document (protocol v2)

With the transport mounted at `/api`, `GET /api` (or `GET /api/`) returns:

```json
{
  "protocolVersion": 2,
  "codec": "web",
  "wireTypes": [
    "date",
    "bigint",
    "url",
    "regexp",
    "number",
    "temporal",
    "undefined"
  ],
  "builtins": ["Date", "QueryResult", "MutationResult", "StreamResult"],
  "markers": {
    "QueryResult": "query",
    "MutationResult": "mutation",
    "StreamResult": "stream"
  },
  "api": {
    "entries": [],
    "types": []
  }
}
```

- **`protocolVersion`** versions the discovery protocol itself. It is `2` and
  exported as `STANDARD_PROTOCOL_VERSION` from
  `@dldc/ts-api/transports/standard/types`. Clients reject versions they do not
  know with `Unsupported standard protocol version ...`.
- **`codec`** is the name of the codec used for endpoint calls (not for the
  discovery document itself). It is `"web"` by default (the strict zenjson
  codec using the standard wire types plus any explicit `wireTypes` option),
  and can be `"json"` or a custom named codec.
- **`wireTypes`** is the full wire-tag list advertised by the server codec:
  `["date", "bigint", "url", "regexp", "number", "temporal", "undefined"]` plus
  any custom `wireTypes` for the derived `"web"` codec, `[]` for `"json"`, or
  `null` for an opaque custom codec that does not expose a wire-tag registry.
  `createStandardDiscovery` can override it explicitly.
- **`builtins`** lists the names of every builtin registered in the parsed graph
  as a `string[]` (unique, non-empty names, in registration order). Builtins are
  validation-only and carry no wire or transport metadata.
- **`markers`** maps endpoint marker builtin names to `"query"`, `"mutation"` or
  `"stream"`. It defaults to `QueryResult` → `"query"`, `MutationResult` →
  `"mutation"`, `StreamResult` → `"stream"`, merged with any server `markers`
  override.
- **`api`** is the serializable `ApiTree` produced by
  `extractApi(graph, engine.entries)`: one entry namespace per configured
  entry, with all nested endpoints, arguments, return types, doc comments and
  top-level type declarations. Generic type arguments are preserved in
  `params`, including on builtins such as `QueryResult<Todo>`, `Page<T>` or
  `Date`.

The discovery document is **always plain JSON**, independent of the endpoint
codec, so a client can read it before it knows which codec the API uses. A
non-`GET` request on the discovery URL is rejected with `405` and an
`Allow: GET` header. Discovery is cached per engine (and per codec/`wireTypes`
configuration).

Every other path is handled by the web transport's `handleWeb` exactly as usual
(GET/POST/SSE rules, GET self-check + POST fallback, codec decoding/encoding,
validation, limits and status mapping).

## Schema, parse and resolvers

The standard transport reuses the web transport's endpoint wrappers and
resolver helpers, so the schema, parse and resolver setup is identical to the
[web transport](../web/README.md):

- Wrap endpoints in `QueryResult<T>`, `MutationResult<T>` or `StreamResult<T>`
  from `@dldc/ts-api/transports/web/types`.
- Core `parse` / `parseFromFile` are transport-agnostic and do not auto-inject
  transport builtins; only the default `Date` builtin is registered unless you
  pass `builtins`. Register the standard preset's builtins explicitly with
  `createBuiltins({ ...standardBuiltins })` (from
  `@dldc/ts-api/transports/standard/codecs`; it is the same set as
  `webBuiltins` from `@dldc/ts-api/transports/web/builtins`). The preset
  contains `QueryResult`, `MutationResult`, `StreamResult`, `Date`, `BigInt`,
  `URL`, `RegExp` and the eight `Temporal.*` types with validation-only
  schemas. Add custom builtins in the same `createBuiltins` call, override an
  entry by name, or remove one with
  `createBuiltins({ ...standardBuiltins, Name: null })`.
- Resolve with `queryResolver`, `mutationResolver`, `streamResolver` from
  `@dldc/ts-api/transports/web/resolvers`.
- Custom endpoint marker kinds are passed explicitly to `handleWeb` /
  `handleStandard` / `createStandardDiscovery` via the `markers` option. For
  example, register a plain validation-only `CustomMutation` builtin and pass
  `markers: { CustomMutation: "mutation" }`.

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

Each endpoint's return wrapper is matched against the discovery `markers`
mapping; schema-less clients use that mapping to choose GET/POST query, POST
mutation or SSE stream handling. Marker kinds default to the three marker names
above and can be overridden or extended via `markers`.

## Server

`handleStandard(engine, request, options)` serves discovery on `GET <baseUrl>`
with no path and delegates every other request to `handleWeb`.

```ts
import { resolve } from "node:path";
import { createBuiltins, createEngine } from "@dldc/ts-api/server";
import { parseFromFile } from "@dldc/ts-api/server/filesystem";
import { handleStandard } from "@dldc/ts-api/transports/standard/server";
import { standardBuiltins } from "@dldc/ts-api/transports/standard/codecs";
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
    // `codec` is optional: the default "web" codec uses the strict standard
    // wire types plus any explicit `wireTypes` option below.
    // wireTypes: [pointWire],
    // markers: { CustomMutation: "mutation" },
  });
}
```

`handleStandard` accepts the web transport options plus standard-specific ones:

- **`basePath`** — URL prefix stripped before endpoint routing and used to
  recognize the discovery URL. Omit it when mounted at the server root.
- **`extendsCtx`** — forwarded to `engine.run` / `engine.runIterable` to inject
  request-scoped data (e.g. the authenticated user).
- **`maxBodyBytes`** / **`maxUrlLength`** — forwarded to `handleWeb` (413/414).
- **`markers`** — optional endpoint marker overrides mapping marker builtin
  names to `"query"`, `"mutation"` or `"stream"`, merged with the web defaults;
  used for both discovery and endpoint enforcement.
- **`codec`** — a named `TStandardCodec` used for endpoint calls. Its `name` is
  advertised in the discovery document. If omitted, `handleStandard` derives
  `createStandardCodec({ temporal: options.temporal, wireTypes: options.wireTypes })`,
  which has the strict standard wire types plus any explicit custom wire
  descriptors. There is no graph introspection or fail-fast graph tag coverage
  check: an explicit codec simply advertises its own `wireTypes` list.
- **`wireTypes`** — extra custom `TWireType` descriptors enabled by the derived
  `"web"` codec. Only used when no explicit `codec` is provided.
- **`temporal`** — optional `TTemporalNamespace` passed to the derived codec so
  `Temporal.*` values can be restored without `globalThis.Temporal`.

`createStandardDiscovery(engine, options?)` returns the v2 discovery document
directly (cached per engine for the default codec/no overrides).
`options.codec` overrides the codec whose name/capabilities are advertised;
`options.wireTypes` (`readonly string[] | null`) overrides the advertised
`wireTypes` list; `options.markers` overrides the endpoint marker mapping.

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

The generic codec layer lives in one folder per codec under `src/codecs`
(`TCodec` with `encode` / `decode`) and is exported independently:
`@dldc/ts-api/codecs/json` (`src/codecs/json/mod.ts`) exports the identity
`jsonCodec` without any zenjson dependency, while
`@dldc/ts-api/codecs/zenjson` (`src/codecs/zenjson/mod.ts`) exports
`createZenjsonCodec(zenjsonTypes, options?)` (strict zenjson codec from an
explicit list of zenjson custom types: `{ name, check, sanitize, restore }`),
its default `zenjsonCodec` using zenjson's own types, and `CodecError`. Both
are also re-exported from `@dldc/ts-api/transports/standard/codecs` for
compatibility with the standard preset subpath; there is no root
`src/codecs/mod.ts` barrel.

The standard preset layers its strict `standardZenjsonTypes` on top of
`createZenjsonCodec`; `standardCodec` is the default `"web"` codec, and
`createStandardCodec(options?)` builds an isolated one. `standardBuiltins` is
the preset's validation-only builtin set (an alias of `webBuiltins`).

A standard codec is a web-transport codec (`encode` / `decode`) with a stable
`name` and optional wire-type capability list:

```ts
export interface TStandardCodec extends TWebCodec {
  readonly name: string;
  /** Wire tags accepted/emitted; [] for json, null/undefined = opaque custom codec. */
  readonly wireTypes?: readonly string[] | null;
}
```

Everything is exported from `@dldc/ts-api/transports/standard/codecs`:

- **`standardCodec`** (`name: "web"`) — the default strict zenjson-backed codec.
  Handles plain JSON plus `Date` (canonical ISO), `BigInt` (`{ negative, digits }`
  GET-safe payload), `URL` (href), `RegExp` (`{ source, flags }`), special
  numbers (`"NaN" | "Infinity" | "-Infinity" | "NegZero"`; restore also accepts
  `"-0"`), `undefined` (`null`) and all eight `Temporal.*` types (shared
  `{ kind, value }` payload). `Map`, `Set`, `Error`, unknown tags and other
  non-JSON values are rejected with a `CodecError` carrying stable
  `code`/`tag`/`path`/`cause`.
- **`jsonCodec`** (`name: "json"`) — permissive identity (`encode`/`decode`
  return their input untouched, `wireTypes: []`). Only safe for plain JSON.
- **`standardCodecs`** — the built-ins keyed by name: `{ web, json }`.
- **`createStandardCodec(options?)`** — build an isolated strict codec on top of
  `createZenjsonCodec`: `{ name?, temporal?, wireTypes?, includeDefaults?,
  allowTags?, maxDepth?, maxNodes? }`. `wireTypes` is an array of custom
  zenjson types (or `TWireType` descriptors from `defineWireType`) added after
  the strict standard defaults (`standardZenjsonTypes`, unless
  `includeDefaults: false`); `allowTags` restricts encode/decode to an allowlist
  and fails fast on unknown tags. Invalid types, duplicate tags with different
  objects, and conflicts with default tags fail fast at codec construction.
  There is no `builtins` option: builtins are validation-only.
- **`standardBuiltins`** / **`standardZenjsonTypes`** — the preset's
  validation-only builtins and strict zenjson types.
- Generic codecs: `jsonCodec`, `zenjsonCodec`, `createZenjsonCodec`,
  `TJsonCodec`, `TZenjsonCodec`, `TZenjsonCodecOptions`, `TZenjsonType`.
- Wire helpers and types: `TWireType`, `defineWireType`, `TWireContext`,
  `TStandardCodec`, `TStandardCodecOptions`, `TTemporalNamespace`,
  `TEMPORAL_TYPE_NAMES`, `TTemporalTypeName`, `getTemporalKind`,
  `isTemporalTypeName`, `CodecError`, and the standard wire descriptors
  (`dateWire`, `bigintWire`, `urlWire`, `regexpWire`, `numberWire`,
  `temporalWire`, `undefinedWire`). These are exported from
  `transports/standard/codecs`, not from `transports/server`.

### Rich values with the default web codec

No codec configuration is needed for `Date`, `Temporal`, `BigInt`, `URL`,
`RegExp`, `-0`, `undefined` and friends; the standard server derives the
`"web"` codec from the standard wire types (plus explicit `wireTypes`) and the
client auto-builds it from discovery:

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
a clear `CodecError` (`TemporalUnavailable`) when absent; ts-api never imports a
Temporal polyfill at runtime. Wire descriptors are tag-based and work across
native/polyfill realms.

### Custom wire types

Builtins are validation-only (`builtin({ getSchema })`). Wire descriptors are
independent: declare a `TWireType` with `defineWireType` and pass it explicitly
to the server's derived codec (`handleStandard({ wireTypes })`), to an explicit
codec (`createStandardCodec({ wireTypes })`), or to the client that
auto-builds `"web"`:

```ts
import * as v from "valibot";
import { builtin, createBuiltins, parse } from "@dldc/ts-api/server";
import {
  createStandardCodec,
  defineWireType,
} from "@dldc/ts-api/transports/standard/codecs";
import { handleStandard } from "@dldc/ts-api/transports/standard/server";

const pointWire = defineWireType<Point, [number, number]>({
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

// Server: derived "web" codec has standard defaults + "point".
return handleStandard(engine, request, { basePath: "/api", wireTypes: [pointWire] });

// Client: supply the same descriptor when auto-building "web" from discovery.
const client = await createStandardClient(baseUrl, { wireTypes: [pointWire] });
```

`handleStandard` advertises the derived codec's full `wireTypes` list (standard
defaults plus `point`). If discovery advertises a tag the client codec does not
support, client creation fails fast with `Unsupported wire type "<tag>"`.
Web/http/sse codecs are explicit on both sides: pass the same
`createStandardCodec({ wireTypes: [pointWire] })` instance (or equivalent) to
the client and server. The standard server's derived codec is cached per engine
and `wireTypes` array identity, so repeated requests with the same array reuse
the same codec/discovery while distinct arrays stay isolated.

### Explicit codecs

On the server, pass a named codec to `handleStandard`:

```ts
import {
  createStandardCodec,
  jsonCodec,
} from "@dldc/ts-api/transports/standard/codecs";

// Same as omitting `codec` (derived from standard wire types + options.wireTypes).
return handleStandard(engine, request, { basePath: "/api" });

// Plain JSON only. Discovery advertises codec "json" and wireTypes [].
return handleStandard(engine, request, { basePath: "/api", codec: jsonCodec });

// Custom strict codec with extra wire descriptors.
const custom = createStandardCodec({ wireTypes: [pointWire] });
return handleStandard(engine, request, { basePath: "/api", codec: custom });

// Opaque custom codec advertised as "wrapped" (wireTypes discover as null).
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

Two functions are exported from
`@dldc/ts-api/transports/standard/client`:

- **`fetchDiscovery(baseUrl, init?)`** — performs `GET baseUrl` and strictly
  validates the document (`protocolVersion === 2`, non-empty codec string,
  `wireTypes` array of non-empty strings or `null`, `builtins` array of unique
  non-empty strings, required plain-object `markers` mapping marker names to
  `"query" | "mutation" | "stream"`, and `api` tree). Unknown extra fields are
  accepted for forward compatibility. Non-2xx/network failures throw a
  `TransportError` with `status`/`body`/`code`/`message`.
- **`createStandardClient(baseUrl, options?)`** — fetches discovery, resolves
  the advertised codec and returns a schema-less client with raw `exec` /
  `stream` methods:

```ts
import {
  createStandardClient,
  fetchDiscovery,
} from "@dldc/ts-api/transports/standard/client";

const baseUrl = "https://api.example.com/api";

const discovery = await fetchDiscovery(baseUrl);
console.log(discovery.protocolVersion, discovery.codec, discovery.wireTypes);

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

- **`codecs`** — `{ [name]: TStandardCodec | TWebCodec }` overrides `"web"` /
  `"json"` or supplies custom codecs advertised by the server. A custom codec's
  implementation cannot travel in discovery; if the advertised name is neither
  built in nor supplied, client creation throws `Unsupported codec "<name>"`.
- **`temporal`** — Temporal namespace used when auto-building the `"web"` codec.
- **`wireTypes`** — extra custom `TWireType[]` descriptors for the auto-built
  `"web"` codec.
- **`init`** — fetch options for the discovery request (per-call `init` is
  passed to `exec` / `stream`).
- **`maxDepth`** / **`maxNodes`** — encode/decode limits for the auto-built
  `"web"` codec (defaults 128 / 100 000).

### Automatic codec resolution

- `"web"` → `options.codecs.web` if supplied, otherwise
  `createStandardCodec({ temporal, wireTypes, allowTags: discovery.wireTypes ?? undefined, maxDepth, maxNodes })`.
  Advertised wire tags not supported by the resolved codec fail fast with
  `Unsupported wire type "<tag>"`.
- `"json"` → `jsonCodec` (or `options.codecs.json`); rejects non-empty
  `wireTypes` with `Unsupported wire type "<tag>"`.
- any other name → requires `options.codecs[name]`, else
  `Unsupported codec "<name>"`.

Endpoint kinds are resolved from `apiEndpointKinds(discovery.api, discovery.markers)` —
the discovery `markers` mapping, not builtin metadata:

- query → `exec` uses GET with defensive AQF self-check and POST fallback.
- mutation → `exec` uses POST.
- stream → `exec` rejects with a hint to use `stream()`; `stream` uses SSE.
- custom markers work automatically as long as the server advertised them in
  `discovery.markers` (maintained via the server's `markers` option).

Schema-less decode is strict codec decode: unknown/invalid tags, non-JSON
payloads, malformed envelopes and exceeded depth/node limits are rejected
client-side; full schema validation remains server-authoritative. Server errors
surface as `TransportError` with `status`, `body`, `code` and `message` (SSE
errors are `error` events decoded with the codec).

## Protocol versioning

- The discovery protocol version is `STANDARD_PROTOCOL_VERSION` (`2`),
  exported from `@dldc/ts-api/transports/standard/types`.
- `fetchDiscovery` rejects unknown protocol versions with
  `Unsupported standard protocol version ...`; protocol v1 clients fail
  clearly against v2 servers.
- The document deliberately does not include the ts-api package version; the
  protocol version describes the stable discovery/transport contract clients
  rely on.

## Package subpaths

| Subpath | Exports |
| ------- | ------- |
| `@dldc/ts-api/codecs/json` | `jsonCodec`, `TJsonCodec`, `TCodec` |
| `@dldc/ts-api/codecs/zenjson` | `createZenjsonCodec`, `zenjsonCodec`, `isValidZenjsonType`, `CodecError`, `TZenjsonCodec`, `TZenjsonCodecOptions`, `TZenjsonType`, `TCodec` |
| `@dldc/ts-api/transports/standard/server` | `handleStandard`, `createStandardDiscovery`, `TStandardHandleOptions` |
| `@dldc/ts-api/transports/standard/client` | `fetchDiscovery`, `createStandardClient`, `TStandardClient`, `TStandardClientOptions` |
| `@dldc/ts-api/transports/standard/codecs` | Standard preset (`standardCodec`, `standardCodecs`, `standardBuiltins`, `standardZenjsonTypes`, `createStandardCodec`), generic codec re-exports (`jsonCodec`, `zenjsonCodec`, `createZenjsonCodec`), `CodecError`, wire helpers/types (`TWireType`, `defineWireType`, `TWireContext`, standard descriptors), `getTemporalKind`, `isTemporalTypeName`, `TEMPORAL_TYPE_NAMES`, `TTemporalTypeName` |
| `@dldc/ts-api/transports/standard/types` | `STANDARD_PROTOCOL_VERSION`, `TStandardCodec`, `TStandardDiscovery` |
