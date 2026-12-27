import type { TCodec } from "../../wire/types.ts";

/** Default transport codec: plain JSON identity. */
export const identityCodec: TCodec = {
  encode: (value) => value,
  decode: (value) => value,
};

export function resolveCodec(codec?: TCodec): TCodec {
  return codec ?? identityCodec;
}
