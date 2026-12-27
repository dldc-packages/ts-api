/**
 * Stable error codes thrown by codecs. Codes mirror the underlying zenjson
 * failure kind where applicable and add codec-specific limit/registry errors.
 */
export type TCodecErrorCode =
  | "InvalidJsonValue"
  | "InvalidResult"
  | "InvalidMetaPath"
  | "CustomTypeNotFound"
  | "InvalidWireValue"
  | "InvalidSanitizedValue"
  | "CycleDetected"
  | "MaxDepthExceeded"
  | "MaxNodesExceeded"
  | "DuplicateWireType"
  | "InvalidWireType"
  | "UnsupportedWireType"
  | "TemporalUnavailable"
  | "InvalidCodecOptions"
  | "EncodeFailed"
  | "DecodeFailed";

export interface TCodecErrorInit {
  code: TCodecErrorCode;
  tag?: string;
  path?: string;
  cause?: unknown;
}

/**
 * Error thrown by codecs. Carries stable machine-readable fields: `code`
 * identifies the failure, `tag` the involved zenjson type name (when any),
 * `path` the JSON path (when zenjson/guard provides one) and `cause` the
 * original error.
 */
export class CodecError extends Error {
  readonly code: TCodecErrorCode;
  readonly tag?: string;
  readonly path?: string;
  readonly cause?: unknown;

  constructor(message: string, init: TCodecErrorInit) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "CodecError";
    this.code = init.code;
    this.tag = init.tag;
    this.path = init.path;
    this.cause = init.cause;
  }
}
