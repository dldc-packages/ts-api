import { createErreurStore, type TReadonlyErreurStore } from "@dldc/erreur";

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

export interface TCodecErreurData {
  readonly code: TCodecErrorCode;
  readonly tag?: string;
  readonly path?: string;
}

export interface TCodecErrorInit extends TCodecErreurData {
  readonly cause?: unknown;
}

const CodecErreurPrivate = createErreurStore<TCodecErreurData>();

export const CodecErreur: TReadonlyErreurStore<TCodecErreurData> = CodecErreurPrivate.asReadonly;

export function createCodecError(message: string, init: TCodecErrorInit): Error {
  const { cause, code, tag, path } = init;
  const error = new Error(message, cause !== undefined ? { cause } : undefined);
  return CodecErreurPrivate.setAndReturn(error, { code, tag, path });
}
