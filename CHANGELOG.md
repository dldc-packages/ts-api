# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Breaking

- **Unified on Typed Graph Protocol (TGP) v1.** The old transports, codecs,
  standard preset, client builder, and shared API duplicates are removed and
  replaced by the published `typed-graph-protocol@^0.2.3` dependency.
  `@dldc/zenjson` is removed. Package exports are now only `.`, `./core`, and
  `./core/filesystem`.
- **Root API re-exports TGP and ts-api integration.** The browser-safe root
  exports the complete TGP root API (discovery types and version, client
  functions, `TransportError`, web codec, URL/AQF helpers, query builder) plus
  `parse`, `createEngine`, `resolver`, `fn`, `streamFn`, `createBuiltins`,
  `builtin`, `ApiContext`/`createKey`, `GraphClientErreur`/`GraphServerErreur`,
  `extractApi`/`getStructure`, `tgpBuiltins`, `handleTgp`, and
  `createTgpDiscovery`.
- **Endpoint kinds use JSDoc tags.** `@endpoint query|mutation|stream` on
  endpoint properties sets the TGP endpoint type, is stripped from the stored
  comment, defaults to `query`, and rejects invalid or conflicting tags.
  Endpoint marker builtins (`QueryResult`, `MutationResult`, `StreamResult`)
  are gone everywhere.
- **TGP-shaped API trees.** `extractApi` returns a TGP `ApiTree`: namespace and
  endpoint nodes have no `path`, endpoints carry `type`, and namespaces/endpoints
  validate the TGP name pattern `^[A-Za-z0-9_~-]+$`. Declarations,
  parameters, comments, and builtin/ref params are preserved, and trees
  round-trip through TGP's `serializeApiTree`.
- **Core builtins are Date-only; TGP builtins are explicit.** `tgpBuiltins`
  provides builtins for `Date`, `BigInt`, `URL`, `RegExp`, and the eight
  `Temporal.*` types. Their schemas accept runtime values and TGP web-encoded
  forms (canonical Date/Temporal strings, `"123n"` BigInt strings, canonical
  URL href strings, canonical `"/ab+c/gi"` RegExp strings) and parse encoded
  payloads automatically. Register it with `createBuiltins({ ...tgpBuiltins })`
  when those types are used.
- **New TGP server and client.** `handleTgp(engine, request, options?)` and
  `createTgpDiscovery(engine, options?)` follow TGP v1: discovery on the base
  URL returns plain JSON `{ protocolVersion: 1, api, codec, getSupport }` with
  defaults `codec: "web"` and `getSupport: "urlEncoded"`; only `"web" | "json"`
  codecs and `"never" | "emptyOnly" | "urlEncoded"` GET modes are accepted.
  Queries and streams accept GET/POST, mutations are POST-only, GET arguments
  use TGP AQF encoding (`args` plus optional `meta`) via `parseGetQuery`,
  requests/responses/SSE items use unified `{ args, meta? }` / `{ data, meta? }`
  envelopes, streams use SSE with `Accept: text/event-stream`, and all non-SSE
  errors are plain JSON `{ message, code? }` (`400`, `404`, `405`, `406`, `413`
  for `maxBodyBytes`, `414` for `maxUrlLength`, `500` for resolver/encode
  failures). The `"web"` codec uses strict direct metadata and the `"json"`
  codec emits no metadata and ignores incoming metadata. `basePath`,
  `extendsCtx`, `temporal`, `maxDepth`, and `maxNodes` are supported, and
  extracted API/discovery data is cached per engine/options.
- **Core subpath cleanup.** `@dldc/ts-api/core` exports transport-free server
  internals, re-exports `@dldc/stack` and the TGP query builder, and no longer
  exports old shared/client/transport modules. Filesystem helpers moved to
  `@dldc/ts-api/core/filesystem`.
- **Examples, tests, and docs updated for V6.** The pokedex example uses TGP
  endpoint tags, `tgpBuiltins`, `handleTgp`, and TGP client functions; the
  family-planner example uses the core subpath. Obsolete transport/codec tests
  and ADRs are removed, and new tests cover parsing, API trees, TGP builtins,
  server behavior, package exports, and core/filesystem.

### Added

- **Schema-declared entries.** Top-level interfaces and type aliases can be
  marked with JSDoc `@entry`; the tag is stripped from stored comments and the
  declaration names are recorded in `TRootStructure.entries`. `createEngine`
  and `extractApi` now accept omitted `entries` and default to those schema
  entries, while explicit `entries` still override them.
- `TGP_PROTOCOL_VERSION`, discovery types, TGP client functions (including
  `execQueryEncoded`, `execMutationEncoded`, and `execStreamEncoded`), web codec
  data/arguments helpers (`webCodecEncode`, `webCodecDecode`,
  `webCodecEncodeArgs`, `webCodecDecodeArgs`), GET query helpers
  (`stringifyGetQuery`, `parseGetQuery`), URL/AQF helpers, and `TransportError`
  re-exported from the root for TGP 0.2.3, including canonical RegExp/URL web
  payloads.
- TGP `serializeApiTree` entry interfaces round-trip through the parser's
  `@entry` tags and `TRootStructure.entries`.
- Upgraded direct dependencies to their latest versions:
  `typed-graph-protocol@^0.2.3` and `tsx@^4.23.18`.
- `tgpBuiltins` validation preset and `handleTgp` / `createTgpDiscovery`
  TGP v1 server implementation with discovery, GET AQF/POST/SSE handling,
  codec limits, context extension, and plain-JSON error reporting.
- `streamFn` resolver helper and safe endpoint structure lookup helpers.
- V6 TGP architecture decision record.

## [5.1.0] - 2026-12-27

### Added

- **Standard transport** — `@dldc/ts-api/transports/standard/{server,client,codecs,types}`.
  Built on top of the web transport, it makes an API self-describing:
  - `handleStandard(engine, request, options)` serves a plain-JSON discovery
    document on `GET <baseUrl>` with no endpoint path (`GET <baseUrl>/` is also
    accepted) and delegates every other request to `handleWeb`. The document is
    `{ protocolVersion, codec, api }`, where `api` is the `ApiTree` produced by
    `extractApi(graph, engine.entries)` and `protocolVersion` is
    `STANDARD_PROTOCOL_VERSION` (`1`). Non-`GET` requests on the discovery URL
    are rejected with `405`.
  - The discovery response is always plain JSON, independent of the codec used
    for endpoint calls (`json` by default, `superjson`, or a custom name).
  - `fetchDiscovery(baseUrl, init?)` fetches and validates the discovery
    document; `createStandardClient(baseUrl, options?)` automatically resolves
    the advertised built-in codec (`jsonCodec` / `superjsonCodec`) and exposes
    `exec(path, args?, init?)` and `stream(path, args?, init?)` so endpoints can
    be called by raw path and args without importing the API's TypeScript types.
  - `createStandardDiscovery(engine, codecName?)` builds the document directly;
    `jsonCodec`, `superjsonCodec` and `standardCodecs` are exported from
    `.../standard/codecs`.
  - Documentation: `src/transports/standard/README.md` plus a standard
    transport section and table entry in the main `README.md`.
- **`TEngine.entries`** — the engine now exposes the configured entry names
  used to build the standard transport discovery document.
- Built-in codecs `jsonCodec`, `superjsonCodec` and the `standardCodecs` map for
  the standard transport.

### Fixed

- **`extractApi` now preserves generic type arguments on builtins.** The
  `ApiType` builtin variant is now `{ kind: "builtin", name, params }`, where
  `params` holds the converted type arguments (an empty array for non-generic
  builtins such as `Date`). Previously builtin type arguments were dropped, so
  generic builtins such as `Page<Todo>`, `Page<Page<number>>` and the web
  transport's `QueryResult<Todo>` / `MutationResult<T>` / `StreamResult<T>`
  lost their parameter types. Generic declared type refs and generic builtins
  now both preserve their full `params` chain.

### Changed

- Upgraded dependencies and toolchain to their latest versions:
  `@dldc/erreur` 7.1.3, `@dldc/stack` 7.0.2, `@lezer/common` 1.5.7,
  `@lezer/javascript` 1.5.8, `superjson` 2.2.7, `valibot` 1.6.0,
  `@types/node` 26.6.12, `@vitest/coverage-v8` 5.1.2, `temporal-polyfill`
  1.0.9, `tsx` 4.23.16, `typescript` 7.1.2 and `vite-plus` 1.12.0; dev
  toolchain versions updated to Node.js 26.15.1 and pnpm 12.31.0.

## [5.0.0] - 2026-10-11

### Changed

- **Ported from Deno/JSR to Node.js/npm with the Vite+ toolchain.** The package
  is published on npm with subpath exports (`publishConfig.access: "public"`);
  Deno/JSR manifests were removed, runtime dependencies use npm specifiers, and
  tests run under Vitest on Node.js (via the Vite+ `vp` CLI). CI validates with
  `vp check` / `vp test` / `vp pack` and publishes via npm OIDC trusted
  publishing on `v*` tags.
- Added `bumpp`-based release tooling and `pnpm-workspace.yaml` supply-chain
  configuration.

## [4.0.1] - 2026-10-08

### Changed

- **Builtins no longer declare `parameters`.** `TBuiltinConfig.parameters` is
  removed. A builtin's `getSchema` now always receives the valibot schemas of
  the type arguments it was used with, in order (an empty array if none) — and
  is itself responsible for validating the count when one is required. This
  allows builtins with optional/omittable type parameters, and removes the
  "Invalid type arguments: expected N parameter(s)" error raised at schema
  resolution time.
- The web transport builtins (`QueryResult` / `MutationResult` / `StreamResult`)
  now enforce their single type argument from `getSchema` instead of the removed
  `parameters` declaration — the error message wording changes.

### Added

- **`Array<T>` is a native array type.** Previously `Array<Foo>` parsed to a ref
  to the global `Array` and failed with "Missing builtin type: Array". It now
  behaves exactly like `Foo[]` in the graph (request and response).

## [4.0.0] - 2026-10-07

### Breaking

- **`createEngine` now takes `entries`, not `entry`.** The `entry` option (a
  single string) was replaced by `entries` — an array of the root interface
  names queries may start from (e.g. `["Graph"]`). A query whose `path[0]`
  matches none of them is rejected with an `InvalidEntry` error that lists the
  accepted entries (e.g. `one of ["Public","Admin"]`).
- **`extractApi` now takes `entries`, not `entry`.** It accepts an array of
  entry interface names and returns an `ApiTree` with an `entries` field — an
  array of `ApiNamespace`, one per entry in the given order — replacing the
  previous `entry` field and single `root` namespace.

### Added

- **Multiple entry points.** A schema can declare any number of root interfaces,
  each exposed as an independent API tree from the same engine and the same
  client type map, while sharing data types across them. A public and an admin
  API can now live in one schema with their own endpoints and resolvers:
  `createEngine({ graph, entries: ["Public", "Admin"], ... })`.
- Multi-entry test coverage (`tests/multi-entry/`): dispatching from any entry,
  `InvalidEntry` errors (message and erreur data), and one `extractApi` tree per
  entry.

## [3.1.0] - 2026-10-05

### Added

- **HTTP transport** — `@dldc/ts-api/transports/http/client` and `/server`.
  `execQuery` POSTs a `{ path, args }` JSON body and returns the parsed
  response; on the server, `parseBody` validates that body and `handleQuery`
  runs it through an engine.
- **SSE transport** — `@dldc/ts-api/transports/sse/client` and `/server`. Same
  `{ path, args }` request, but the response is streamed over Server-Sent
  Events: `execQuery` returns an async iterable of the streamed values (`error`
  events are thrown), and `readSSE` / `encodeSSEEvent` expose the raw parsing
  and framing.
- **`runIterable` on `TEngine`** — a server-side streaming primitive. Like
  `run`, but returns a lazy async iterable: a resolver that returns an async
  iterable is yielded one item at a time (each validated against the return
  schema), any other value as a single item.
- **Web transport** — `@dldc/ts-api/transports/web/*`, an opinionated transport
  bundling HTTP + SSE with the transport contract enforced. Mark every endpoint
  with `QueryResult<T>` / `MutationResult<T>` / `StreamResult<T>`
  (`webBuiltins`), then:
  - `handleWeb(engine, request, { basePath, extendsCtx, codec })` on the server
    enforces the transport kind — queries accept GET (or POST when the JsonURL
    query is too long), mutations are POST-only, streams are POST with
    `Accept: text/event-stream` — answering `405` / `406` on violations.
  - One client function per kind: `execQuery`, `execMutation`, `execStream`.
  - Typed resolver helpers `queryResolver` / `mutationResolver` /
    `streamResolver` (`.../web/resolvers`) that call `fn` underneath with the
    phantom wrappers unwrapped, each typed to a single endpoint kind.
  - A `TWebCodec` (`encode` / `decode`) to carry non-JSON values such as `Date`s
    (e.g. superjson) without changing the transport.
- **`getEndpointResponseStructure(graph, path)`** — a public server API that
  resolves an endpoint's response structure (navigating generic wrappers such as
  `Admin<Graph>` transparently). `TGraphBase` also gained a defaulted `Output`
  type parameter, plus the `TGraphBaseOutput<Output>` helper.
- **`examples/pokedex/`** — a runnable full-stack example of the web transport
  - superjson, split into `server/` and `client/` folders.

## [3.0.0] - 2026-10-04

### Breaking

- **`parse()` fails fast on recursive types.** Schemas containing direct,
  mutual, or generically recursive type references now throw at parse time (e.g.
  "Recursive type detected at root.Node"). Previously such schemas parsed
  successfully and only errored when the offending type's schema was actually
  built at runtime, so they could be introspected with
  `getStructure`/`extractApi` and even serve endpoints that never touched the
  recursive type. There is no opt-out: recursive types must be restructured (or
  removed) for the schema to parse.
- **Generic builtins must declare their type parameters.** A builtin used with
  type arguments (e.g. `Foo<string>`) must declare them via `parameters` in its
  config (`builtin<Foo<any>>({ parameters: ["T"], getSchema })`). Using type
  arguments on a non-generic builtin now throws ("Invalid type arguments:
  expected 0 parameter(s) for builtin Foo, got 1") instead of silently dropping
  them.

### Added

- **Generic builtins.** `getSchema` now receives the valibot schemas of a
  builtin's generic type arguments, so a builtin can build a schema that depends
  on its generic instantiation (e.g. the schema of `Todo` in `Page<Todo>`). A
  non-generic builtin (no `parameters`) receives an empty array.
- `parameters` option on builtin configs (`TBuiltinConfig`) and `parameters`
  field on `TBuiltinStructure`.
- Fully resolved and validated nested generics: declared types, generic
  builtins, and mixed nesting (`Paginated<Paginated<Todo>>`,
  `Page<Page<number>>`, `Page<Box<Todo>>`, `Box<Page<Todo>>`).

### Fixed

- Nested declared generics previously mis-bound type arguments or failed schema
  building; type arguments are now bound as raw refs and re-resolved, so deep
  instantiation builds and validates correctly.

### Changed

- Generic resolution now uses a single path: builtin type arguments are bound
  into `localTypes` exactly like declared generics and reached through normal
  graph navigation (the internal `GENERIC_PARAMS` channel was removed).
- `parse.ts` was refactored into `src/core/server/parse/` (no public API change).
