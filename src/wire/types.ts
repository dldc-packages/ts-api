/**
 * Shared wire-format types.
 *
 * The wire layer is transport-agnostic: a {@link TWireType} describes how a
 * single runtime value is transformed into JSON-safe data and restored back.
 * Codecs and transports receive these descriptors explicitly (for example via
 * `createStandardCodec({ wireTypes })`) and turn the enabled descriptors into a
 * strict zenjson registry. Builtins are validation-only and carry no wire
 * metadata.
 */

import type { TTemporalTypeName } from "../utils/temporal.ts";

export { getTemporalKind, isTemporalTypeName, TEMPORAL_TYPE_NAMES } from "../utils/temporal.ts";
export type { TTemporalTypeName } from "../utils/temporal.ts";

export interface TTemporalConstructor {
  from(value: string): unknown;
}

/**
 * The subset of the `Temporal` namespace needed to restore serialized Temporal
 * values. Passing an explicit namespace lets a codec restore Temporal values
 * without `globalThis.Temporal` being available.
 */
export type TTemporalNamespace = {
  readonly [K in TTemporalTypeName]?: TTemporalConstructor | undefined;
};

/**
 * Generic encode/decode codec shape shared by the wire layer and transport
 * helpers. A codec transforms values to and from JSON-compatible data.
 * Transport-specific public types may alias this shape.
 */
export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}

/** Context passed to custom wire `deserialize` callbacks. */
export interface TWireContext {
  readonly temporal?: TTemporalNamespace;
}

/**
 * Describes a custom value type on the wire.
 *
 * `tag` is the stable zenjson custom type name emitted in metadata (for
 * example `"date"` or `"point"`). `check` decides whether a value uses this
 * wire type, `serialize` produces its JSON-safe payload and `deserialize`
 * validates that payload and rebuilds the value.
 */
export interface TWireType<T = unknown, Encoded = unknown> {
  readonly tag: string;
  readonly check: (value: unknown) => value is T;
  readonly serialize: (value: T) => Encoded;
  readonly deserialize: (value: Encoded, ctx: TWireContext) => T;
}

/** Identity helper that gives a wire descriptor its contextual type. */
export function defineWireType<T, Encoded>(wire: TWireType<T, Encoded>): TWireType<T, Encoded> {
  return wire;
}

export function isValidWireType(value: unknown): value is TWireType<any, any> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const wire = value as Record<string, unknown>;
  return (
    typeof wire.tag === "string" &&
    wire.tag.trim().length > 0 &&
    typeof wire.check === "function" &&
    typeof wire.serialize === "function" &&
    typeof wire.deserialize === "function"
  );
}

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
 * Error thrown by the strict codecs. Carries stable machine-readable fields:
 * `code` identifies the failure, `tag` the involved wire tag (when any), `path`
 * the JSON path (when zenjson/guard provides one) and `cause` the original
 * error.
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
