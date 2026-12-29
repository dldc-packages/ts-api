import { jsonCodec } from "../codecs/json/mod.ts";
import {
  webCodec,
  webCustomTypes,
  type TNamedCodec,
  type TWebCustomType,
} from "../codecs/web/mod.ts";

/** Named codecs available in the standard preset, keyed by advertised name. */
export const standardCodecs: Readonly<Record<"web" | "json", TNamedCodec>> = Object.freeze({
  web: webCodec,
  json: jsonCodec,
});

/** The standard preset's builtin set (shared with the web transport). */
export { webBuiltins as standardBuiltins } from "../transports/web/builtins.ts";

/** The standard preset's strict zenjson types (defaults of the `"web"` codec). */
export const standardZenjsonTypes: readonly TWebCustomType<any, any>[] = webCustomTypes;

export {
  bigintCustomType,
  CodecErreur,
  createTemporalCustomType,
  createWebCodec,
  dateCustomType,
  defineCustomType,
  getTemporalKind,
  isTemporalTypeName,
  numberCustomType,
  regexpCustomType,
  temporalCustomType,
  TEMPORAL_TYPE_NAMES,
  undefinedCustomType,
  urlCustomType,
  webCodec,
  webCustomTypes,
} from "../codecs/web/mod.ts";
export { jsonCodec } from "../codecs/json/mod.ts";
export { createZenjsonCodec, zenjsonCodec } from "../codecs/zenjson/mod.ts";
export type {
  TCodecErreurData,
  TCodecErrorCode,
  TCodecErrorInit,
} from "../codecs/zenjson/errors.ts";
export type { TCodec } from "../codecs/shared/types.ts";
export type { TJsonCodec } from "../codecs/json/mod.ts";
export type { TZenjsonCodec, TZenjsonCodecOptions, TZenjsonType } from "../codecs/zenjson/mod.ts";
export type {
  TNamedCodec,
  TCustomTypeContext,
  TCustomTypeDescriptor,
  TTemporalNamespace,
  TTemporalTypeName,
  TWebCodecOptions,
  TWebCustomType,
  TWebCustomTypeInput,
} from "../codecs/web/mod.ts";
/** Compatibility alias for {@link TWebCustomType}. */
export type { TWebCustomType as TStandardCustomType } from "../codecs/web/mod.ts";
