import { jsonCodec } from "../codecs/json/mod.ts";
import { webCodec, webCustomTypes, type TWebCustomType } from "../codecs/web/mod.ts";
import type { TStandardCodec, TStandardCodecName } from "./types.ts";

export const standardCodecs: Readonly<Record<TStandardCodecName, TStandardCodec>> = Object.freeze({
  web: webCodec,
  json: jsonCodec,
});

export { webBuiltins as standardBuiltins } from "../transports/web/builtins.ts";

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
export type { TWebCustomType as TStandardCustomType } from "../codecs/web/mod.ts";
