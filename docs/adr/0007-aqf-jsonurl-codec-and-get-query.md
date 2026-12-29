# 7. Internal AQF JsonURL codec and GET query strategy

## Context

The web transport encodes query arguments in URLs for GET requests. JsonURL/AQF supports compact structured query strings, but the upstream library carries options, prototype patching, and edge-case bugs that conflict with ts-api's needs. GET encoding must also be safe to fall back to POST whenever round-tripping or URL length cannot be trusted.

## Decision

- `src/transports/web/helpers/jsonurl.ts` is an internal AQF-only implementation derived from `@jsonurl/jsonurl` 1.1.8. The upstream MIT license and copyright notice must remain in the file.
- The implementation hard-codes AQF options (`AQF: true`, `noEmptyComposite: true`), removes generic options/callback machinery and prototype patching, fixes `!-` decoding to a literal `"-"` so negative-number-looking strings round-trip, fixes `+` space/plus disambiguation after an escaped bang by checking preceding bang parity, and adds bounded parse limits plus stringify cycle/depth guards.
- Web query execution encodes arguments once with the codec. It attempts a GET only when the complete URL fits within the client limit and the generated AQF string parses back deep-equal to the encoded arguments, distinguishing `-0` from `0`; otherwise it POSTs the already-encoded arguments.
- The web server enforces its own maximum URL length (414), accepts GET query args through the internal AQF parser, and enforces body size limits (413) for POST.

## Consequences

- AQF edge cases such as negative-number-looking strings and escaped plus signs remain regression-tested.
- Encoding once means the GET fallback does not double-encode arguments.
- Any AQF change that breaks round-trip fidelity or URL length naturally degrades to POST rather than sending corrupted arguments.
