# 12. Typed Graph Protocol v6 integration

## Context

ts-api v5 shipped its own transports, codecs, standard preset, web marker types, and AQF/URL implementation. The Typed Graph Protocol (TGP) v1 now specifies discovery, endpoint types, HTTP semantics, SSE framing, the web codec, and GET URL encoding in a published package. Maintaining parallel implementations duplicated behavior and diverged from the protocol.

## Decision

- `typed-graph-protocol@^0.2.3` is a runtime dependency. Old transports, codecs, standard/client/shared duplicates, their subpaths, and `@dldc/zenjson` are removed. Package exports are limited to `.`, `./core`, and `./core/filesystem`.
- The browser-safe root re-exports the complete TGP root API and the ts-api integration surface: parsing, engine, resolvers, builtins, context/keys, errors, extraction, `tgpBuiltins`, `handleTgp`, and `createTgpDiscovery`. Filesystem access stays isolated in `@dldc/ts-api/core/filesystem`.
- Endpoint kinds use JSDoc `@endpoint query|mutation|stream` tags on endpoint properties. The parser strips the tag line from stored comments, defaults to `query`, rejects invalid or conflicting tags, and preserves other documentation. Endpoint marker builtins do not exist.
- `extractApi` produces a TGP `ApiTree`: entries contain namespaces and endpoints without `path`, endpoints carry `type`, declarations/parameters/comments/params are preserved, and namespace/endpoint names match `^[A-Za-z0-9_~-]+$`. Extraction canonicalizes entry type ordering and expanded namespace references so `serializeApiTree` output parses back to an equal tree; serialized entry interfaces carry `@entry` tags that the parser reads back into schema entries.
- Core builtins remain Date-only. `tgpBuiltins` is an explicit preset containing `Date`, `BigInt`, `URL`, `RegExp`, and the eight `Temporal.*` types. Its schemas accept runtime values as well as TGP web-encoded payloads and parse encoded payloads automatically into runtime values, using TGP's `getTemporalKind` and the available Temporal namespace.
- `handleTgp` implements TGP v1 server behavior using TGP 0.2.3: discovery on the base URL (with or without trailing slash and `basePath`) as plain JSON `{ protocolVersion: 1, api, codec, getSupport }`; defaults `codec: "web"` and `getSupport: "urlEncoded"`; only `"web" | "json"` codecs and `"never" | "emptyOnly" | "urlEncoded"` GET modes; query/stream GET+POST and mutation POST-only routing; unified `{ args, meta? }` request and `{ data, meta? }` response/SSE envelopes; direct web codec metadata and strict payload validation; GET queries parsed with TGP's `parseGetQuery` (`args` then optional `meta`); json codec responses without `meta` and ignored request/query `meta`; SSE message and terminal error events; and plain-JSON `{ message, code? }` errors for 400, 404, 405, 406, 413, 414, and 500 cases. Web codec encode/decode uses `webCodecEncode` / `webCodecEncodeArgs` / `webCodecDecodeArgs` with optional Temporal namespace and depth/node limits. Extracted API and discovery objects are cached per engine/options.
- `@dldc/ts-api/core` exposes transport-free server internals, re-exports `@dldc/stack`, and re-exports TGP's query builder/types for compatibility. Transport/encoding implementations are not part of core.

## Consequences

- Transport behavior is defined by the published TGP package and its published specs rather than local codecs or marker conventions.
- Consumers register `tgpBuiltins` explicitly when schemas use non-Date builtins; encoded web values without metadata are parsed by those builtins into runtime values. Clients use TGP client functions with the advertised codec/getSupport metadata.
- Removed subpaths and marker-based schemas require migration to the root API, core subpaths, and `@endpoint` tags.
- Errors and discovery remain plain JSON regardless of the selected codec, while successful endpoint payloads use the active codec.
