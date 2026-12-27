import { standardCodec } from "../../src/transports/standard/codecs.ts";
import type { TWebCodec } from "../../src/transports/web/types.ts";

/**
 * The web transport always sends JSON on the wire; the codec is the bridge
 * between a value and the JSON-compatible object it is serialized as.
 *
 * `standardCodec` is the strict zenjson-backed "web" codec: it encodes `Date`
 * (canonical ISO), `BigInt`, `URL`, `RegExp`, special numbers, `undefined` and
 * `Temporal.*` values, so `caughtAt: Date` round-trips as a real `Date` on both
 * sides — and it is applied to args, results and streamed values alike.
 *
 * The **same** codec must be passed to `handleWeb` (server) and to
 * `execQuery` / `execMutation` / `execStream` (client). The standard transport
 * derives this codec from the standard wire types plus any explicit `wireTypes`
 * option passed to `handleStandard` (builtins are validation-only).
 */
export const codec: TWebCodec = standardCodec;
