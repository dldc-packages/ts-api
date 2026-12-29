# 8. Web transport markers and standard protocol v1

## Context

Endpoint behavior needs to be described in the schema without coupling core parsing to transport internals. The standard preset adds discovery and a typed client on top of the web transport, while core builtins should stay metadata-free.

## Decision

- `QueryResult<T>`, `MutationResult<T>`, and `StreamResult<T>` are phantom validation-only builtins: their `getSchema` forwards `T` and requires exactly one type argument. Builtins carry no encoding descriptors or transport metadata.
- The web transport owns the fixed mapping from marker names to transport kinds (`query`, `mutation`, `stream`). Codecs own value serialization.
- Web endpoints follow fixed rules: queries accept GET or POST and may not stream; mutations accept POST only; streams accept POST only with `Accept: text/event-stream`. Violations return 405/406; malformed/decode failures 400; payload too large 413; URL too long 414; resolver/encode failures 500.
- Core `parse`/`parseFromFile` never auto-inject transport builtins. The standard preset exports `standardBuiltins` (the web builtin preset) and must be registered explicitly; `handleStandard` derives its default `"web"` codec from the strict web custom types plus optional custom type descriptors, with Temporal fallback behavior.
- Standard protocol version 1 discovery is plain JSON served on `GET` at the base URL with no endpoint path. It contains only `protocolVersion`, advertised `codec` name (`"web"` or `"json"`, a closed string enum), and the extracted `api` tree. Web custom types and marker kinds are fixed by the protocol version; builtins are represented in the API tree. Other requests are delegated to `handleWeb` with the resolved codec. Discovery and derived codecs are cached per engine/codec identity.
- Standard clients are created synchronously and fetch/validate discovery lazily on first use with a shared in-flight promise; they expose async `getDiscovery()` and force-refetching `refreshDiscovery()`. They resolve the advertised `"web"`/`"json"` codec (with optional implementation overrides and custom types) and support both dynamic schema-less execution and static typed clients generated from a known Graph type. Static query/mutation endpoints return `Promise<Result>`, streams return `AsyncIterable<Result>`, and dynamic escape hatches remain available.
- Typed resolver helpers (`queryResolver`, `mutationResolver`, `streamResolver`) constrain the graph path to the matching marker at the type level, unwrap the phantom marker, and pass typed args as the second argument.

## Consequences

- Unknown discovery protocol versions and incompatible custom-type configurations are rejected by clients.
- Transport metadata stays out of core builtins and parsing.
- Static and dynamic clients share the same discovery, codec resolution, and request semantics.
