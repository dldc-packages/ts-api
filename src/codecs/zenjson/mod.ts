import {
  createRestore,
  createSanitize,
  defaultTypes,
  ZenjsonErreur,
  type ICustomType,
  type TCustomTypes,
} from "@dldc/zenjson";
import { CodecErreur, createCodecError } from "./errors.ts";
import { guardDepthAndNodes, resolveGuardLimits, type TGuardLimits } from "./guard.ts";
import type { TCodec } from "../shared/types.ts";

export { CodecErreur } from "./errors.ts";
export type { TCodecErreurData, TCodecErrorCode, TCodecErrorInit } from "./errors.ts";
export type { TCodec } from "../shared/types.ts";

/** A custom type understood by {@link createZenjsonCodec}. */
export type TZenjsonType<T = any, Encoded = any> = ICustomType<T, Encoded>;

export interface TZenjsonCodec extends TCodec {
  /** Names of the zenjson custom types enabled in this codec. */
  readonly customTypes: readonly string[];
}

export interface TZenjsonCodecOptions {
  /** Maximum nesting depth accepted by encode/decode. Defaults to 128. */
  maxDepth?: number;
  /** Maximum node count accepted by encode/decode. Defaults to 100_000. */
  maxNodes?: number;
}

/** Whether `value` looks like a usable zenjson custom type. */
export function isValidZenjsonType(value: unknown): value is TZenjsonType {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const type = value as Record<string, unknown>;
  return (
    typeof type.name === "string" &&
    type.name.trim().length > 0 &&
    typeof type.check === "function" &&
    typeof type.sanitize === "function" &&
    typeof type.restore === "function"
  );
}

function invalidTypeError(value: unknown, source: string): Error {
  const tag =
    value !== null &&
    typeof value === "object" &&
    typeof (value as { name?: unknown }).name === "string"
      ? (value as { name: string }).name
      : undefined;
  return createCodecError(`Invalid zenjson type in ${source}`, {
    code: "InvalidCustomType",
    tag,
  });
}

function addType(registry: Map<string, TZenjsonType>, type: TZenjsonType, source: string): void {
  if (!isValidZenjsonType(type)) {
    throw invalidTypeError(type, source);
  }
  const existing = registry.get(type.name);
  if (existing === undefined) {
    registry.set(type.name, type);
    return;
  }
  if (existing === type) {
    // The exact same custom type may be listed several times.
    return;
  }
  throw createCodecError(
    `Duplicate custom type tag "${type.name}": descriptors must be the same object when sharing a tag`,
    { code: "DuplicateCustomType", tag: type.name },
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function wrapTypeError(error: unknown, tag: string, action: string): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  return createCodecError(`Failed to ${action} custom type "${tag}": ${errorMessage(error)}`, {
    code: "InvalidCustomTypeValue",
    tag,
    cause: error,
  });
}

function adaptType(type: TZenjsonType): ICustomType<any, any> {
  return {
    name: type.name,
    check: (value, ctx) => {
      try {
        return type.check(value, ctx);
      } catch (error) {
        throw wrapTypeError(error, type.name, "check");
      }
    },
    sanitize: (value, ctx) => {
      try {
        return type.sanitize(value, ctx);
      } catch (error) {
        throw wrapTypeError(error, type.name, "serialize");
      }
    },
    restore: (value, ctx) => {
      try {
        return type.restore(value, ctx);
      } catch (error) {
        throw wrapTypeError(error, type.name, "deserialize");
      }
    },
  };
}

function wrapCodecError(error: unknown, operation: "encode" | "decode"): Error {
  if (CodecErreur.has(error)) {
    return error as Error;
  }
  const data = ZenjsonErreur.get(error);
  if (data) {
    switch (data.kind) {
      case "InvalidJsonValue":
        return createCodecError(errorMessage(error), {
          code: "InvalidJsonValue",
          path: data.path,
          cause: error,
        });
      case "CycleDetected":
        return createCodecError(errorMessage(error), {
          code: "CycleDetected",
          cause: error,
        });
      case "CustomTypeNotFound":
        return createCodecError(errorMessage(error), {
          code: "CustomTypeNotFound",
          tag: data.typeName,
          cause: error,
        });
      case "InvalidResult":
        return createCodecError(errorMessage(error), {
          code: "InvalidResult",
          cause: error,
        });
      case "InvalidMetaPath":
        return createCodecError(errorMessage(error), {
          code: "InvalidMetaPath",
          path: data.path,
          cause: error,
        });
      case "InvalidSanitizedValue":
        return createCodecError(errorMessage(error), {
          code: "InvalidSanitizedValue",
          tag: data.typeName,
          cause: error,
        });
      case "DuplicatedCustomTypeName":
        return createCodecError(errorMessage(error), {
          code: "DuplicateCustomType",
          tag: data.typeName,
          cause: error,
        });
      case "InvalidSerializedSpecialValue":
      case "UnexpectedSpecialValue":
        return createCodecError(errorMessage(error), {
          code: "InvalidCustomTypeValue",
          tag: "number",
          cause: error,
        });
      case "InvalidSerializedRegExp":
        return createCodecError(errorMessage(error), {
          code: "InvalidCustomTypeValue",
          tag: "regexp",
          cause: error,
        });
      case "InvalidSerializedTemporal":
        return createCodecError(errorMessage(error), {
          code: "InvalidCustomTypeValue",
          tag: "temporal",
          cause: error,
        });
      case "TemporalUnavailable":
        return createCodecError(errorMessage(error), {
          code: "TemporalUnavailable",
          tag: "temporal",
          cause: error,
        });
      case "KeyNotFound":
        return createCodecError(errorMessage(error), {
          code: "InvalidResult",
          cause: error,
        });
    }
  }
  return createCodecError(errorMessage(error), {
    code: operation === "encode" ? "EncodeFailed" : "DecodeFailed",
    cause: error,
  });
}

/**
 * Build a strict zenjson-backed codec from an explicit list of zenjson custom
 * types.
 *
 * Each call creates fresh zenjson closures, so custom types never leak between
 * codec instances. Unknown/invalid values are rejected (`invalidValue: throw`)
 * and failures are normalized into {@link CodecErreur} errors.
 */
export function createZenjsonCodec(
  zenjsonTypes: TCustomTypes,
  options: TZenjsonCodecOptions = {},
): TZenjsonCodec {
  const limits: TGuardLimits = resolveGuardLimits(options);

  if (!Array.isArray(zenjsonTypes)) {
    throw createCodecError("Invalid zenjson types: expected an array", {
      code: "InvalidCodecOptions",
    });
  }
  const registry = new Map<string, TZenjsonType>();
  for (const type of zenjsonTypes) {
    addType(registry, type, "zenjsonTypes argument");
  }
  const types = [...registry.values()].map(adaptType);

  let sanitize: ReturnType<typeof createSanitize>;
  let restore: ReturnType<typeof createRestore>;
  try {
    sanitize = createSanitize(types, { invalidValue: "throw" });
    restore = createRestore(types, { invalidValue: "throw" });
  } catch (error) {
    throw wrapCodecError(error, "encode");
  }

  const encode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return sanitize(value);
    } catch (error) {
      throw wrapCodecError(error, "encode");
    }
  };

  const decode = (value: unknown): unknown => {
    try {
      guardDepthAndNodes(value, limits);
      return restore(value);
    } catch (error) {
      throw wrapCodecError(error, "decode");
    }
  };

  return {
    customTypes: Object.freeze([...registry.keys()]),
    encode,
    decode,
  };
}

/** Default zenjson codec using zenjson's own default custom types. */
export const zenjsonCodec: TZenjsonCodec = createZenjsonCodec(defaultTypes);
