import type { ICustomType } from "@dldc/zenjson";
import { jsonCodec } from "../codecs/json/mod.ts";
import { createCodecError } from "../codecs/zenjson/errors.ts";
import type { TCodec } from "../codecs/shared/types.ts";
import { createZenjsonCodec, type TZenjsonCodec } from "../codecs/zenjson/mod.ts";
import {
  createTemporalWire,
  normalizeWireType,
  STANDARD_WIRE_TYPES,
  temporalWire,
  type TNormalizedCustomType,
  type TStandardWireType,
  type TTemporalNamespace,
  type TWireContext,
  type TWireType,
} from "./zenjson.ts";

/**
 * A web-transport codec with a stable name and optional wire-type capability
 * list. The standard `"web"` codec's wire types are fixed by the protocol
 * version; custom wire types are configured explicitly on both sides.
 */
export interface TStandardCodec extends TCodec {
  readonly name: string;
  /**
   * Wire tags accepted/emitted. `[]` for the JSON codec; `null`/`undefined` is
   * reserved for opaque custom codecs.
   */
  readonly wireTypes?: readonly string[] | null;
}

/** Custom type accepted by standard codec options (zenjson type or wire helper). */
export type TStandardCustomType = TWireType<any, any> | ICustomType<any, any>;

export interface TStandardCodecOptions {
  /** Advertised codec name. Defaults to `"web"`. */
  name?: string;
  /** Temporal constructors used to restore Temporal values. */
  temporal?: TTemporalNamespace;
  /** Additional custom zenjson types. */
  wireTypes?: readonly TStandardCustomType[];
  /** Include the strict standard zenjson types. Defaults to `true`. */
  includeDefaults?: boolean;
  /** Allowlist of wire tags; unknown tags fail fast. */
  allowTags?: readonly string[];
  /** Maximum nesting depth accepted by encode/decode. Defaults to 128. */
  maxDepth?: number;
  /** Maximum node count accepted by encode/decode. Defaults to 100_000. */
  maxNodes?: number;
}

interface TRegisteredCustomType {
  readonly raw: unknown;
  readonly type: TNormalizedCustomType;
}

function normalizedName(type: TNormalizedCustomType): string {
  return type.kind === "wire" ? type.wire.name : type.type.name;
}

function addType(
  registry: Map<string, TRegisteredCustomType>,
  rawType: unknown,
  source: string,
): void {
  const type = normalizeWireType(rawType, source);
  const name = normalizedName(type);
  const existing = registry.get(name);
  if (existing === undefined) {
    registry.set(name, { raw: rawType, type });
    return;
  }
  if (existing.raw === rawType) {
    // The exact same descriptor may be listed several times.
    return;
  }
  throw createCodecError(
    `Duplicate wire type tag "${name}": descriptors must be the same object when sharing a tag`,
    { code: "DuplicateWireType", tag: name },
  );
}

/**
 * Build the standard preset's strict zenjson codec.
 *
 * This is the preconfigured standard codec: it starts from the standard
 * zenjson types (unless `includeDefaults: false`) and adds optional custom
 * types, then delegates encoding/decoding to {@link createZenjsonCodec}.
 */
export function createStandardCodec(
  options: TStandardCodecOptions = {},
): TStandardCodec & TZenjsonCodec {
  const registry = new Map<string, TRegisteredCustomType>();
  const temporalType =
    options.temporal !== undefined ? createTemporalWire(options.temporal) : temporalWire;
  const resolveType = (type: unknown): unknown => {
    if (options.temporal !== undefined && type === temporalWire) {
      return temporalType;
    }
    return type;
  };

  if (options.includeDefaults !== false) {
    for (const type of STANDARD_WIRE_TYPES) {
      addType(registry, resolveType(type), "standard defaults");
    }
  }
  if (options.wireTypes !== undefined) {
    for (const type of options.wireTypes) {
      addType(registry, resolveType(type), "wireTypes option");
    }
  }

  let enabledTypes = [...registry.values()];
  if (options.allowTags !== undefined) {
    const allowSet = new Set<string>();
    for (const tag of options.allowTags) {
      if (typeof tag !== "string" || tag.trim().length === 0) {
        throw createCodecError(`Invalid wire tag in allowTags: ${JSON.stringify(tag)}`, {
          code: "InvalidCodecOptions",
        });
      }
      allowSet.add(tag);
    }
    for (const tag of allowSet) {
      if (!registry.has(tag)) {
        throw createCodecError(`Unsupported wire type "${tag}"`, {
          code: "UnsupportedWireType",
          tag,
        });
      }
    }
    enabledTypes = enabledTypes.filter((entry) => allowSet.has(normalizedName(entry.type)));
  }

  const context: TWireContext = { temporal: options.temporal };
  const zenTypes: ICustomType<any, any>[] = enabledTypes.map((entry) => {
    if (entry.type.kind === "zenjson") {
      return entry.type.type;
    }
    const wire = entry.type.wire;
    return {
      name: wire.name,
      check: (value) => wire.check(value),
      sanitize: (value) => wire.sanitize(value),
      restore: (value) => wire.deserialize(value, context),
    };
  });

  const name = options.name ?? "web";
  if (typeof name !== "string" || name.trim().length === 0) {
    throw createCodecError(
      `Invalid codec name: expected a non-empty string, received ${JSON.stringify(name)}`,
      { code: "InvalidCodecOptions" },
    );
  }
  const codec = createZenjsonCodec(zenTypes, {
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  });
  return { ...codec, name };
}

/** Default strict standard codec, advertised as `"web"`. */
export const standardCodec: TStandardCodec & TZenjsonCodec = createStandardCodec();

export const standardCodecs: Readonly<Record<"web" | "json", TStandardCodec>> = Object.freeze({
  web: standardCodec,
  json: jsonCodec,
});

/** The standard preset's builtin set (shared with the web transport). */
export { webBuiltins as standardBuiltins } from "../transports/web/builtins.ts";

/** The standard preset's strict zenjson types. */
export const standardZenjsonTypes: readonly TStandardWireType<any, any>[] = STANDARD_WIRE_TYPES;

export {
  bigintWire,
  createTemporalWire,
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
} from "./zenjson.ts";
export { CodecErreur } from "../codecs/zenjson/errors.ts";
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
  TStandardWireType,
  TTemporalNamespace,
  TTemporalTypeName,
  TWireContext,
  TWireType,
} from "./zenjson.ts";
