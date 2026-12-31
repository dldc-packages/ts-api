# 4. Schema parsing and type-graph validation

## Context

ts-api converts a TypeScript schema source string into a serializable graph. It intentionally does not type-check or compile TypeScript, and it must fail predictably on unsupported syntax, opaque imported types, missing builtins, and recursive types.

## Decision

- Parsing uses `@lezer/javascript` in TypeScript dialect with strict syntax parsing. This keeps the parser dependency small compared with embedding the TypeScript compiler; no type checking or compiler API is used.
- Structural type nodes are recognized by their Lezer node names because token and named nodes cannot be distinguished reliably through node flags in the current `@lezer/common` build. Comments and hashbangs are dropped from AST traversal everywhere because they carry no structural meaning for ts-api.
- `Array<Foo>` is parsed as the native array structure rather than as a reference to a global `Array` type. Unsupported constructs such as mapped and indexed access types are rejected loudly. Inline object method signatures and plain index signatures are ignored.
- `parse` is pure and takes source text. Filesystem access lives in the separate `@dldc/ts-api/core/filesystem` subpath so the main root and core entries remain browser-safe. JSDoc `@endpoint` tags on endpoint properties set TGP endpoint kinds and are validated/stripped from stored comments. JSDoc `@entry` tags on top-level declarations add their names to the root structure's `entries` list and are validated/stripped from stored comments.
- Referenced types that are neither declared nor registered as builtins follow `missingBuiltinAction`: `throw` by default, `warn` (auto-register as an opaque `unknown` builtin and log), or `ignore` (auto-register silently). Per-side configuration applies separately to inputs and outputs, taking the stricter action when both apply.
- Imported types are opaque and never followed. They may be used as data (arguments, return values, and fields of non-namespace interfaces) when registered as builtins, but using one as a namespace property is rejected at parse time.
- Structurally recursive types are rejected at parse time by tracking the active expansion path; types reused across independent branches and finite nested generic instantiations remain valid.
- Builtin type arguments are bound positionally into `localTypes` and passed to the builtin's `getSchema` in order. Arity validation and optional-argument policy belong to each builtin's `getSchema`.
- Each parse clones the builtin registry before adding missing builtins so the shared default graph is never mutated, and validates that builtin names are unique.

## Consequences

- New TypeScript syntax support requires explicit Lezer node handling and tests; unsupported constructs fail rather than being silently misread.
- Consumers must register builtins for imported data types or choose a missing-builtin policy.
- Generic builtins own their arity rules, keeping the graph navigator generic.
