import { createErreurStore, type TReadonlyErreurStore } from "@dldc/erreur";

/**
 * Stable error codes thrown by the zenjson codec. Codes mirror the underlying
 * zenjson failure kind where applicable and add codec-specific limit/registry
 * errors.
 */
export type TCodecErrorCode =
  | "InvalidJsonValue"
  | "InvalidResult"
  | "InvalidMetaPath"
  | "CustomTypeNotFound"
  | "InvalidCustomTypeValue"
  | "InvalidSanitizedValue"
  | "CycleDetected"
  | "MaxDepthExceeded"
  | "MaxNodesExceeded"
  | "DuplicateCustomType"
  | "InvalidCustomType"
  | "UnsupportedCustomType"
  | "TemporalUnavailable"
  | "InvalidCodecOptions"
  | "EncodeFailed"
  | "DecodeFailed";

/**
 * Data attached to codec errors: `code` identifies the failure, `tag` the
 * involved zenjson type name (when any) and `path` the JSON path (when
 * zenjson/guard provides one).
 */
export interface TCodecErreurData {
  readonly code: TCodecErrorCode;
  readonly tag?: string;
  readonly path?: string;
}

export interface TCodecErrorInit extends TCodecErreurData {
  readonly cause?: unknown;
}

const CodecErreurPrivate = createErreurStore<TCodecErreurData>();

/** Readonly store for errors thrown by codecs. */
export const CodecErreur: TReadonlyErreurStore<TCodecErreurData> = CodecErreurPrivate.asReadonly;

/** Create an `Error` tagged in {@link CodecErreur}. */
export function createCodecError(message: string, init: TCodecErrorInit): Error {
  const { cause, code, tag, path } = init;
  const error = new Error(message, cause !== undefined ? { cause } : undefined);
  return CodecErreurPrivate.setAndReturn(error, { code, tag, path });
}
