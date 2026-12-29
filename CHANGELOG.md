# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Breaking

- **Removed the SuperJSON and rich codecs.** `superjsonCodec`, `richCodec`,
  the `"rich"` and `"superjson"` codec names/aliases, and the `superjson` and
  `@jsonurl/jsonurl` dependencies are gone. `standardCodecs` is now
  `{ web, json }`.
- **Standard discovery protocol v1.** `STANDARD_PROTOCOL_VERSION` is `1` and
  discovery documents are `{ protocolVersion, codec, api }`; `codec` is the
  closed string enum `"web" | "json"` (`TStandardCodecName`). Clients reject
  unknown protocol versions and codec names with clear errors. The new
  `"web"` codec's serialized format is not SuperJSON-compatible. Standard
  custom types and endpoint marker kinds (`QueryResult` → `"query"`, `MutationResult`
  → `"mutation"`, `StreamResult` → `"stream"`) are fixed by the protocol
  version and are not sent in discovery. Builtins are part of the API graph as
  `{ kind: "builtin", name, params }` nodes rather than separate discovery
  metadata. Custom type descriptors remain explicit codec configuration on the
  web transport and `@dldc/ts-api/codecs/web`; the standard preset only selects
  the canonical `"web"` or `"json"` codecs and accepts no `customTypes` or codec
  implementation overrides.
- **Standard preset codecs are closed to canonical `"web"` and `"json"`.**
  `TStandardHandleOptions.codec` and `createStandardDiscovery` accept only codec
  names (`TStandardCodecName`), mapped through `standardCodecs`; `customTypes`
  and `codecs` overrides are removed from the standard server and client. Custom
  builtins can still extend standard schemas with `createBuiltins`, but their
  values must be serializable by the selected codec: `"json"` transfers values
  through JSON as-is and may create a TypeScript client type mismatch for
  non-JSON values, while `"web"` throws `CodecErreur` on unsupported runtime
  data types (for example `Map`, `Set`, or custom class instances). Custom wire
  types (`defineCustomType`, `customTypes`, codec overrides) remain available
  through `@dldc/ts-api/codecs/web` and the `web` transport, not the standard
  preset.
- **Builtins are validation-only and web builtins require explicit
  registration.** `builtin({ getSchema })`, `TBuiltinConfig` and
  `TBuiltinStructure` carry only validation schema data — no custom type descriptors or
  endpoint marker kinds. Core `parse` / `parseFromFile` are
  transport-agnostic and no longer auto-inject transport builtins; they only
  ship the generic `Date` builtin by default. The full web preset
  (`QueryResult`, `MutationResult`, `StreamResult`, `Date`, `BigInt`, `URL`,
  `RegExp`, and the eight `Temporal.*` types with validation-only schemas) now
  lives in `@dldc/ts-api/transports/web/builtins` as `webBuiltins` and is
  registered explicitly with `createBuiltins({ ...webBuiltins })` for
  web/standard schemas. Custom builtins compose in the same call, override by
  name, or remove an entry via `createBuiltins({ Name: null })`. Declared
  schema/builtin name collisions fail at parse time.
- **Custom type descriptors are explicit; endpoint marker kinds are fixed.**
  `TCustomTypeDescriptor`, `defineCustomType`, `TCustomTypeContext`, `TTemporalNamespace`,
  the strict web codec (`webCodec`, `createWebCodec`) and the
  `dateCustomType`/`bigintCustomType`/`urlCustomType`/`regexpCustomType`/`numberCustomType`/
  `temporalCustomType`/`undefinedCustomType` descriptors are exported from
  `@dldc/ts-api/codecs/web` (and re-exported from
  `@dldc/ts-api/standard/codecs` for compatibility; not from
  `@dldc/ts-api/server`). `createWebCodec({ customTypes })` accepts custom
  type descriptors for the web transport and `@dldc/ts-api/codecs/web`; the
  standard preset does not accept `customTypes` or codec overrides and only
  selects the canonical `"web"` or `"json"` codecs. Endpoint marker kinds are
  fixed by the web transport
  (`WEB_MARKER_KINDS`, `webKindFromStructure` in
  `@dldc/ts-api/transports/web/types`) to `QueryResult` / `MutationResult` /
  `StreamResult`; `handleWeb`, `handleStandard` and `createStandardDiscovery`
  have no marker override option.
- **Standard preset moved out of transports.** The preset now lives in
  `src/standard` with public subpaths `@dldc/ts-api/standard/{client,codecs,server,types}`
  (replacing `@dldc/ts-api/transports/standard/*`). It is not a transport:
  it combines the web transport, the strict web codec and the discovery
  metadata route. `@dldc/ts-api/standard/codecs` re-exports the web codec APIs
  for compatibility and owns `standardCodecs`, `standardBuiltins` and
  `standardZenjsonTypes`.
- **Web transport and standard preset default to the strict web `"web"`
  codec.** The web transport uses `webCodec` when no `codec` is supplied,
  supporting `Date`, `BigInt`, `URL`, `RegExp`, special numbers/`-0`,
  `undefined` and `Temporal.*`, rejecting `Map`/`Set`/`Error`/unknown tags and
  restoring Temporal values via an injected namespace or lazy
  `globalThis.Temporal` (no polyfill import required). The standard preset
  selects the canonical strict web codec by default (`"web"`) or `"json"` via
  its closed codec name, with no `customTypes` or codec override option. `http`
  and `sse` remain identity (`jsonCodec`) defaults unless `webCodec` /
  `createWebCodec(...)` is passed.

### Added

- **New `@dldc/ts-api/codecs/web` subpath** (`src/codecs/web/mod.ts`): canonical
  home of the strict `"web"` codec (`webCodec`, `createWebCodec`,
  `webCustomTypes`, `TNamedCodec`, `TWebCodecOptions`, `TWebCustomTypeInput`,
  custom type helpers/descriptors and `CodecErreur`). `webCodec.name` stays
  `"web"` with default custom types `["date", "bigint", "url", "regexp",
  "number", "temporal", "undefined"]`. It is the default codec for both the
  web transport and the standard preset and
  is re-exported from `@dldc/ts-api/standard/codecs` for compatibility while
  all existing public subpaths stay intact.
- **Optional codec support across http, sse and web transports**, including
  codec-encoded error payloads, typed `TransportError` status/body/code/message
  surfacing, and configurable body/URL limits (413/414).
- **Independent custom type descriptor APIs and fixed endpoint markers**: explicit
  `customTypes` on codecs for the web transport, fixed `WEB_MARKER_KINDS` shared
  by web and standard transports, strict duplicate/invalid custom-type-tag
  validation at codec construction, and per-codec/per-`customTypes` caching and
  isolation. Standard server/client discovery caching is keyed per engine and
  canonical codec identity (or temporal identity for derived web codecs).
- **Standard client in dynamic and static modes** with strict discovery
  validation, automatic codec resolution (no codec argument needed),
  standard-marker endpoint kind detection, and depth/node limit enforcement.
  `createStandardClient` is synchronous and returns immediately; discovery is
  fetched lazily before the first request with a shared in-flight promise so
  concurrent calls fetch once. Clients expose async `getDiscovery()` (cached)
  and `refreshDiscovery()` (force refetch and refresh codec/endpoint metadata).
  `createStandardClient(baseUrl)` returns the schema-less dynamic `exec` /
  `stream` client; `createStandardClient<{ Graph: Graph }>(baseUrl)` returns a
  fully typed client with one method per endpoint (`Promise` for
  queries/mutations, `AsyncIterable` for streams). The pokedex example uses the
  static typed standard client.
- **Architecture Decision Records and code-comment ratchet.** Durable design
  decisions now live under `docs/adr/`; hand-written code comments are removed
  and `pnpm check` fails on new comments unless explicitly baselined. READMEs
  are refreshed to describe current behavior only and trimmed to a high-level
  guide.

### Changed

- **Core folder reorganization.** Core client, server and shared API types now
  live under `src/core` (`src/core/client`, `src/core/server` including
  `parse/`, and `src/core/shared/api.ts`). Public subpaths and dist output names
  are unchanged.
- **Codec and transport layers split for isolation.** Core schema parsing,
  builtins, graph and engine live in `src/core/server` (with core client in
  `src/core/client` and shared API types in `src/core/shared`) with no codec or
  transport dependencies. Codecs live in one folder per codec under `src/codecs`
  (`json/mod.ts`, `web/mod.ts`, `zenjson/mod.ts`, shared internals; no root
  barrel) with independent package subpaths for tree shaking:
  `@dldc/ts-api/codecs/json` (`jsonCodec`, identity),
  `@dldc/ts-api/codecs/web` (`webCodec`, `createWebCodec`, `webCustomTypes`,
  `CodecErreur`) and `@dldc/ts-api/codecs/zenjson`
  (`createZenjsonCodec(zenjsonTypes)`, `zenjsonCodec`, `CodecErreur`). Codec
  failures are plain `Error`s tagged in the readonly `CodecErreur` store from
  `@dldc/erreur` (no custom error class). The
  standard `@dldc/ts-api/standard/codecs` subpath re-exports the web and generic
  codecs alongside the standard preset (`src/standard`), owning
  `standardCodecs`, validation-only `standardBuiltins` (alias of `webBuiltins`)
  and `standardZenjsonTypes` (alias of `webCustomTypes`).
  The `http`, `sse` and `web` transports take a codec and define their own message
  framing; `web` owns the internal JsonURL implementation in
  `src/transports/web/helpers/jsonurl.ts` and the GET fallback helper.
  `standard` is a preset built on the web transport and the strict `"web"`
  codec (`webCodec` / `createWebCodec`).
- **Internal AQF-only JsonURL implementation** replaces `@jsonurl/jsonurl`
  (same `AQF: true`/`noEmptyComposite: true` serialized format, MIT attribution
  retained) and fixes upstream `!-` decoding so negative-looking strings such
  as `"-1"` stay strings.
- **GET query fallback is encode-once and self-checked**: args are encoded once,
  the AQF query is round-tripped and deep-compared, and the client falls back to
  POST with the already-encoded args when the URL is too long or mismatched.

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
