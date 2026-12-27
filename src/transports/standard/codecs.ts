import SuperJSON, { type SuperJSONResult } from "superjson";
import type { TStandardCodec } from "./types.ts";

/**
 * Plain JSON codec: values are sent over the wire as-is.
 *
 * This is the standard transport's default codec, advertised as `"json"`.
 */
export const jsonCodec: TStandardCodec = {
  name: "json",
  encode: (value) => value,
  decode: (value) => value,
};

/**
 * SuperJSON codec, advertised as `"superjson"`.
 *
 * Supports values plain JSON cannot represent natively, such as `Date`, `Map`,
 * `Set`, `BigInt` and `URL`. Like every web-transport codec it transforms
 * values into JSON-compatible objects (`{ json, meta }`) before they are
 * JSON-serialized.
 */
export const superjsonCodec: TStandardCodec = {
  name: "superjson",
  encode: (value) => SuperJSON.serialize(value),
  decode: (value) => SuperJSON.deserialize(value as SuperJSONResult),
};

/** Built-in standard codecs, keyed by their advertised name. */
export const standardCodecs: Record<string, TStandardCodec> = {
  json: jsonCodec,
  superjson: superjsonCodec,
};
