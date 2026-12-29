# 6. Codec model and errors

## Context

Transports frame messages differently, but all need a uniform way to turn runtime values into JSON-compatible data and back. The standard/web stack also needs strict handling of rich values such as `Date`, `BigInt`, `URL`, `RegExp`, `Temporal.*`, `undefined`, and special numbers, with predictable errors and resource limits.

## Decision

- The codec boundary is `encode`/`decode` between runtime values and JSON-compatible values. Transports own message framing; codecs only transform values.
- `jsonCodec` is the permissive identity codec and the default for the `http` and `sse` transports: it performs no traversal, validation, or strict rejection and is only safe for plain JSON values.
- The strict web codec (`webCodec`) is advertised as `"web"` and is the default codec for the `web` transport and the `standard` preset. Its fixed web custom types are determined by the standard protocol version; additional custom types must be configured explicitly on both sides and may be allowlisted. The codec supports optional advertised-name override, custom type descriptors, Temporal constructors, `includeDefaults`, custom tag allowlists, and maximum depth/node limits.
- Custom type descriptors are normalized from either the descriptor shape (`tag`/`check`/`serialize`/`deserialize`) or the zenjson custom type shape (`name`/`check`/`sanitize`/`restore`). Listing the exact same descriptor multiple times is allowed.
- Strict web custom types cover `undefined`, `Date` as ISO string, `BigInt` as a GET-safe `{ negative, digits }` payload without a leading minus in the digits, `URL` as `href`, `RegExp` as `{ source, flags }`, special numbers (`NaN`, `Infinity`, `-Infinity`, and `-0` as `"NegZero"`), and all eight `Temporal.*` types as `{ kind, value }`. Temporal restore uses an injected namespace and otherwise falls back lazily to `globalThis.Temporal`.
- Each zenjson-backed codec creates fresh zenjson closures so custom types never leak between codec instances. Invalid values are rejected and failures are normalized into `CodecErreur` with stable error codes and `{ code, tag, path }` data.
- Codec limits use an iterative depth/node guard to avoid call-stack overflow on deeply nested inputs. The guard does not validate JSON compatibility or detect cycles itself; a shared `seen` set keeps traversal finite and cycle detection remains delegated to zenjson, surfacing as a wrapped `CycleDetected` error.

## Consequences

- Both client and server must agree on custom types beyond the fixed protocol set; mismatches fail fast as codec errors.
- The permissive JSON codec can carry non-JSON values through in-memory transports, while strict web limits reject them.
- Error codes are part of the public contract and should remain stable.
