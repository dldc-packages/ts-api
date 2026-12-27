import {
  createRestore,
  createSanitize,
  defaultTypes,
  ZenjsonErreur,
  type ICustomType,
} from "@dldc/zenjson";
import { guardDepthAndNodes, resolveGuardLimits, type TGuardLimits } from "./guard.ts";
import {
  STANDARD_WIRE_TYPE_NAMES,
  STANDARD_WIRE_TYPES,
  bigintWire,
  dateWire,
  numberWire,
  regexpWire,
  temporalWire,
  undefinedWire,
  urlWire,
} from "./standard.ts";
import {
  CodecError,
  defineWireType,
  getTemporalKind,
  isTemporalTypeName,
  isValidWireType,
  TEMPORAL_TYPE_NAMES,
  type TTemporalNamespace,
  type TCodec,
  type TTemporalTypeName,
  type TWireContext,
  type TWireType,
} from "./types.ts";

export interface TStandardCodec extends TCodec {
  readonly name: string;
  /**
   * Wire tags accepted/emitted. `[]` for the permissive json codec;
   * `null`/`undefined` is reserved for opaque custom codecs.
   */
  readonly wireTypes?: readonly string[] | null;
}

export interface TStandardCodecOptions {
  /** Advertised codec name. Defaults to `"web"`. */
  name?: string;
  /** Temporal constructors used to restore Temporal values. */
  temporal?: TTemporalNamespace;
  /** Additional custom wire descriptors. */
  wireTypes?: readonly TWireType<any, any>[];
  /** Include the strict standard wire types. Defaults to `true`. */
  includeDefaults?: boolean;
  /** Allowlist of wire tags; unknown tags fail fast. */
  allowTags?: readonly string[];
  /** Maximum nesting depth accepted by encode/decode. Defaults to 128. */
  maxDepth?: number;
  /** Maximum node count accepted by encode/decode. Defaults to 100_000. */
  maxNodes?: number;
}

function addWire(
  registry: Map<string, TWireType<any, any>>,
  wire: TWireType<any, any>,
  source: string,
): void {
  if (!isValidWireType(wire)) {
    const tag =
      wire !== null &&
      typeof wire === "object" &&
      typeof (wire as { tag?: unknown }).tag === "string"
        ? (wire as { tag: string }).tag
        : undefined;
    throw new CodecError(`Invalid wire type in ${source}`, {
      code: "InvalidWireType",
      tag,
    });
  }
  const existing = registry.get(wire.tag);
  if (existing === undefined) {
    registry.set(wire.tag, wire);
    return;
  }
  if (existing === wire) {
    // The exact same descriptor may be listed several times (for example when
    // sharing one descriptor between several custom types).
    return;
  }
  throw new CodecError(
    `Duplicate wire type tag "${wire.tag}": descriptors must be the same object when sharing a tag`,
    { code: "DuplicateWireType", tag: wire.tag },
  );
}

function adaptWireType(wire: TWireType<any, any>, ctx: TWireContext): ICustomType<any, any> {
  return {
    name: wire.tag,
    check: (value) => {
      try {
        return wire.check(value);
      } catch (cause) {
        if (cause instanceof CodecError) throw cause;
        throw new CodecError(`Wire type "${wire.tag}" check failed: ${errorMessage(cause)}`, {
          code: "InvalidWireValue",
          tag: wire.tag,
          cause,
        });
      }
    },
    sanitize: (value) => {
      try {
        return wire.serialize(value);
      } catch (cause) {
        if (cause instanceof CodecError) throw cause;
        throw new CodecError(
          `Failed to serialize wire type "${wire.tag}": ${errorMessage(cause)}`,
          { code: "InvalidWireValue", tag: wire.tag, cause },
        );
      }
    },
    restore: (value) => {
      try {
        return wire.deserialize(value, ctx);
      } catch (cause) {
        if (cause instanceof CodecError) throw cause;
        throw new CodecError(
          `Failed to deserialize wire type "${wire.tag}": ${errorMessage(cause)}`,
          { code: "InvalidWireValue", tag: wire.tag, cause },
        );
      }
    },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function wrapCodecError(error: unknown, operation: "encode" | "decode"): CodecError {
  if (error instanceof CodecError) {
    return error;
  }
  const data = ZenjsonErreur.get(error);
  if (data) {
    switch (data.kind) {
      case "InvalidJsonValue":
        return new CodecError(errorMessage(error), {
          code: "InvalidJsonValue",
          path: data.path,
          cause: error,
        });
      case "CycleDetected":
        return new CodecError(errorMessage(error), {
          code: "CycleDetected",
          cause: error,
        });
      case "CustomTypeNotFound":
        return new CodecError(errorMessage(error), {
          code: "CustomTypeNotFound",
          tag: data.typeName,
          cause: error,
        });
      case "InvalidResult":
        return new CodecError(errorMessage(error), {
          code: "InvalidResult",
          cause: error,
        });
      case "InvalidMetaPath":
        return new CodecError(errorMessage(error), {
          code: "InvalidMetaPath",
          path: data.path,
          cause: error,
        });
      case "InvalidSanitizedValue":
        return new CodecError(errorMessage(error), {
          code: "InvalidSanitizedValue",
          tag: data.typeName,
          cause: error,
        });
      case "DuplicatedCustomTypeName":
        return new CodecError(errorMessage(error), {
          code: "DuplicateWireType",
          tag: data.typeName,
          cause: error,
        });
      case "InvalidSerializedSpecialValue":
      case "UnexpectedSpecialValue":
        return new CodecError(errorMessage(error), {
          code: "InvalidWireValue",
          tag: "number",
          cause: error,
        });
      case "InvalidSerializedRegExp":
        return new CodecError(errorMessage(error), {
          code: "InvalidWireValue",
          tag: "regexp",
          cause: error,
        });
      case "InvalidSerializedTemporal":
        return new CodecError(errorMessage(error), {
          code: "InvalidWireValue",
          tag: "temporal",
          cause: error,
        });
      case "TemporalUnavailable":
        return new CodecError(errorMessage(error), {
          code: "TemporalUnavailable",
          tag: "temporal",
          cause: error,
        });
      case "KeyNotFound":
        return new CodecError(errorMessage(error), {
          code: "InvalidResult",
          cause: error,
        });
    }
  }
  return new CodecError(errorMessage(error), {
    code: operation === "encode" ? "EncodeFailed" : "DecodeFailed",
    cause: error,
  });
}

/**
 * Build a strict zenjson codec.
 *
 * Each call builds fresh zenjson closures and a fresh wire registry, so custom
 * wire types and Temporal namespaces never leak between codec instances.
 */
export function createStandardCodec(options: TStandardCodecOptions = {}): TStandardCodec {
  const name = options.name ?? "web";
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new CodecError(
      `Invalid codec name: expected a non-empty string, received ${JSON.stringify(name)}`,
      { code: "InvalidCodecOptions" },
    );
  }
  const limits: TGuardLimits = resolveGuardLimits(options);

  const registry = new Map<string, TWireType<any, any>>();
  const passthroughDefaults: ICustomType<any, any>[] = [];

  if (options.includeDefaults !== false) {
    // Start from zenjson's defaults, replacing the permissive built-in
    // descriptors (number/temporal/date/url/regexp/bigint/undefined) with the
    // strict standard wire types below.
    for (const defaultType of defaultTypes) {
      if (STANDARD_WIRE_TYPE_NAMES.has(defaultType.name)) {
        continue;
      }
      passthroughDefaults.push(defaultType);
    }
    for (const wire of STANDARD_WIRE_TYPES) {
      addWire(registry, wire, "standard defaults");
    }
  }

  if (options.wireTypes !== undefined) {
    for (const wire of options.wireTypes) {
      addWire(registry, wire, "wireTypes option");
    }
  }

  for (const custom of passthroughDefaults) {
    if (registry.has(custom.name)) {
      throw new CodecError(`Duplicate wire type tag "${custom.name}"`, {
        code: "DuplicateWireType",
        tag: custom.name,
      });
    }
  }

  let enabledWires = [...registry.values()];
  if (options.allowTags !== undefined) {
    const allowSet = new Set<string>();
    for (const tag of options.allowTags) {
      if (typeof tag !== "string" || tag.trim().length === 0) {
        throw new CodecError(`Invalid wire tag in allowTags: ${JSON.stringify(tag)}`, {
          code: "InvalidCodecOptions",
        });
      }
      allowSet.add(tag);
    }
    for (const tag of allowSet) {
      if (!registry.has(tag)) {
        throw new CodecError(`Unsupported wire type "${tag}"`, {
          code: "UnsupportedWireType",
          tag,
        });
      }
    }
    enabledWires = enabledWires.filter((wire) => allowSet.has(wire.tag));
  }

  const context: TWireContext = { temporal: options.temporal };
  const zenTypes: ICustomType<any, any>[] = [
    ...passthroughDefaults,
    ...enabledWires.map((wire) => adaptWireType(wire, context)),
  ];
  const sanitize = createSanitize(zenTypes, { invalidValue: "throw" });
  const restore = createRestore(zenTypes, { invalidValue: "throw" });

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

  const wireTypes = Object.freeze(enabledWires.map((wire) => wire.tag));

  return {
    name,
    wireTypes,
    encode,
    decode,
  };
}

/** Default strict web codec, advertised as `"web"`. */
export const standardCodec: TStandardCodec = createStandardCodec();

/**
 * Permissive identity codec, advertised as `"json"`.
 *
 * `encode`/`decode` return their input untouched: no traversal, no validation,
 * no strict rejection. It is only safe for plain JSON values.
 */
export const jsonCodec: TStandardCodec = Object.freeze({
  name: "json",
  wireTypes: Object.freeze([]) as readonly string[],
  encode: (value: unknown) => value,
  decode: (value: unknown) => value,
});

export const standardCodecs: Readonly<Record<"web" | "json", TStandardCodec>> = Object.freeze({
  web: standardCodec,
  json: jsonCodec,
});

export {
  bigintWire,
  CodecError,
  dateWire,
  defineWireType,
  getTemporalKind,
  isTemporalTypeName,
  numberWire,
  regexpWire,
  temporalWire,
  TEMPORAL_TYPE_NAMES,
  undefinedWire,
  urlWire,
};
export type { TTemporalNamespace, TTemporalTypeName, TWireContext, TWireType };
