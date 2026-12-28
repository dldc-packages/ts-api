import type { TCodec } from "../shared/types.ts";

export type { TCodec } from "../shared/types.ts";

/**
 * Identity JSON codec.
 *
 * `encode`/`decode` return their input untouched: no traversal, no validation,
 * no strict rejection. It is only safe for plain JSON values, and is the
 * default codec of every transport.
 */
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
