/**
 * Codec exports for the standard transport.
 *
 * The implementation lives in the internal wire layer (`src/wire/codec.ts`);
 * this module keeps the existing `@dldc/ts-api/transports/standard/codecs`
 * public subpath and re-exports the web/json codecs, codec factory, wire
 * types and error helpers.
 */
export {
  bigintWire,
  CodecError,
  createStandardCodec,
  dateWire,
  defineWireType,
  getTemporalKind,
  isTemporalTypeName,
  jsonCodec,
  numberWire,
  regexpWire,
  standardCodec,
  standardCodecs,
  temporalWire,
  TEMPORAL_TYPE_NAMES,
  undefinedWire,
  urlWire,
} from "../../wire/codec.ts";

export type {
  TStandardCodec,
  TStandardCodecOptions,
  TTemporalNamespace,
  TTemporalTypeName,
  TWireContext,
  TWireType,
} from "../../wire/codec.ts";
