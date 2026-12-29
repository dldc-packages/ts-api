# 8. Web transport markers and standard protocol v1

## Context

Endpoint behavior needs to be described in the schema without coupling core parsing to transport internals. The standard preset adds discovery and a typed client on top of the web transport, while core builtins should stay metadata-free.

## Decision

- `QueryResult<T>`, `MutationResult<T>`, and `StreamResult<T>` are phantom validation-only builtins: their `getSchema` forwards `T` and requires exactly one type argument. Builtins carry no encoding descriptors or transport metadata.
- The web transport owns the fixed mapping from marker names to transport kinds (`query`, `mutation`, `stream`). Codecs own value serialization.
- Web endpoints follow fixed rules: queries accept GET or POST and may not stream; mutations accept POST only; streams accept POST only with `Accept: text/event-stream`. Violations return 405/406; malformed/decode failures 400; payload too large 413; URL too long 414; resolver/encode failures 500.
- Core `parse`/`parseFromFile` never auto-inject transport builtins. The standard preset exports `standardBuiltins` (the web builtin preset) and must be registered explicitly. `handleStandard` only selects the canonical `"web"` or `"json"` codec through `standardCodecs`; arbitrary codec implementations and `customTypes` are not accepted. The optional `temporal` runtime configuration derives and caches `createWebCodec({ temporal })` per engine and temporal identity, returning canonical `webCodec` when omitted or canonical `jsonCodec` for `"json"`.
- Standard protocol version 1 discovery is plain JSON served on `GET` at the base URL with no endpoint path. It contains only `protocolVersion`, advertised `codec` name (`"web"` or `"json"`, a closed string enum), and the extracted `api` tree. Web custom types and marker kinds are fixed by the protocol version; builtins are represented in the API tree. Other requests are delegated to `handleWeb` with the resolved canonical codec. Discovery is cached per engine and resolved codec identity.
- Standard clients are created synchronously and fetch/validate discovery lazily on first use with a shared in-flight promise; they expose async `getDiscovery()` and force-refetching `refreshDiscovery()`. They resolve the advertised `"web"`/`"json"` codec without overrides or `customTypes`: `"web"` returns canonical `webCodec` when no options are supplied or `createWebCodec({ temporal, maxDepth, maxNodes })` otherwise, and `"json"` uses canonical `jsonCodec`. They support both dynamic schema-less execution and static typed clients generated from a known Graph type. Static query/mutation endpoints return `Promise<Result>`, streams return `AsyncIterable<Result>`, and dynamic escape hatches remain available.
- Typed resolver helpers (`queryResolver`, `mutationResolver`, `streamResolver`) constrain the graph path to the matching marker at the type level, unwrap the phantom marker, and pass typed args as the second argument.

## Consequences

- Unknown discovery protocol versions and codec names outside `"web" | "json"` are rejected by clients.
- Standard schemas can extend builtins with `createBuiltins`, but custom builtin values must be serializable by the selected standard codec: `"json"` transfers values as-is through JSON (possibly creating a TypeScript client type mismatch for non-JSON values), while `"web"` throws `CodecErreur` on unsupported runtime data types such as `Map`, `Set`, or custom class instances. Custom wire types (`defineCustomType`, `customTypes`, codec overrides) remain available through `@dldc/ts-api/codecs/web` and the `web` transport, not the standard preset.
- Transport metadata stays out of core builtins and parsing.
- Static and dynamic clients share the same discovery, codec resolution, and request semantics.
