# 10. Engine execution and API extraction

## Context

Queries can target nested namespaces, generic aliases, middleware wrappers, and streaming endpoints. The same resolution and validation rules must apply to single and streamed execution, and the schema must be exposable as a JSON-serializable API tree.

## Decision

- An engine is created from a parsed graph, root entry names, resolvers, and a `validateOutput` option (default `true`). `run` returns one validated value; `runIterable` streams values lazily, validating each yielded item unless disabled, and yielding any non-async-iterable result as a single item.
- `run` and `runIterable` share one query resolution path: resolve references and aliases into concrete structures, collect middlewares registered on resolved structures and on the queried node, and wrap middlewares in resolution order. `queriedNode` keeps the user-facing path for error messages while the resolved structure drives execution.
- `getEndpointResponseStructure` resolves a graph path's response structure without throwing for empty, unknown, non-function, or out-of-bounds paths, returning `undefined` in those cases.
- `extractApi` walks entry interfaces into a serializable tree of namespaces, endpoints, arguments, and types. References stay as `{ kind: "ref", name, params }`, builtins resolve to `{ kind: "builtin", name }`, and circular interface references produce an empty namespace rather than recursing infinitely. Every node carries its `comment` field, with `undefined` when absent.

## Consequences

- Single-value and streaming transports observe identical middleware and validation behavior.
- API trees can be serialized for documentation, introspection, or transport discovery.
- Error messages reference schema-facing paths, not internal resolved keys.
