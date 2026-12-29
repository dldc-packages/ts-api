import { jsonCodec } from "../../codecs/json/mod.ts";
import type { TCodec } from "../../codecs/shared/types.ts";

export function resolveCodec(codec?: TCodec): TCodec {
  return codec ?? jsonCodec;
}
