import type { TCodec } from "../shared/types.ts";

export type { TCodec } from "../shared/types.ts";

export interface TJsonCodec extends TCodec {
  readonly name: "json";
  readonly customTypes: readonly [];
}

export const jsonCodec: TJsonCodec = Object.freeze({
  name: "json",
  customTypes: Object.freeze([]) as readonly [],
  encode: (value: unknown) => value,
  decode: (value: unknown) => value,
});
