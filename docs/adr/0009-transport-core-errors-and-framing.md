# 9. Shared transport core, errors, and framing

## Context

HTTP, SSE, web, and standard transports share error reporting, body reading, response checking, and SSE framing. Error handling must preserve useful status codes and messages while tolerating codecs that cannot encode error payloads.

## Decision

- `TransportError` carries HTTP status, status text, server error body, stable error code, and response. Shared helpers build serializable error payloads and wrap thrown values.
- Error payload encoding tries the transport codec first, then plain `JSON.stringify`, then a minimal safe `{ message: "Internal server error" }` payload. Response error parsing prefers the codec-decoded body, then parsed JSON fields, falling back to the historical `HTTP error! status: N` message.
- The plain `{ path, args }` HTTP envelope intentionally leaves `args` unvalidated until the transport codec decodes it, because non-identity codecs may encode the args array into any JSON-compatible value; callers verify the decoded value is an array.
- Body reads enforce an optional byte limit using Content-Length as a fast path and counting actual bytes, cancelling the reader when exceeded.
- SSE frames multi-line payloads as multiple `data:` lines, encodes each streamed value with the codec, and emits a single codec-encoded `error` event when streaming fails. Clients parse message events, decode and throw error events as `TransportError`, and flush held UTF-8 bytes plus any unterminated final block.
- The shared transport core has no upward imports from web, HTTP, SSE, or standard transports; codecs live in independent per-codec folders.

## Consequences

- All transports surface consistent errors, status codes, and fallback behavior.
- Codec-specific argument encodings remain possible without weakening envelope parsing.
- Core transport modules stay reusable and independent of higher-level presets.
