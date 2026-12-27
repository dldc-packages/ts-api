import { jsonCodec } from "../../codecs/json.ts";
import type { TCodec } from "../../codecs/types.ts";

/** Resolve the optional transport codec to the default identity JSON codec. */
export function resolveCodec(codec?: TCodec): TCodec {
  return codec ?? jsonCodec;
}
