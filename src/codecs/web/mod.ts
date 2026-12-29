import type { ICustomType } from "@dldc/zenjson";
import { createCodecError } from "../zenjson/errors.ts";
import type { TCodec } from "../shared/types.ts";
import { createZenjsonCodec, type TZenjsonCodec } from "../zenjson/mod.ts";
import {
  createTemporalCustomType,
  normalizeCustomType,
  temporalCustomType,
  WEB_CUSTOM_TYPES,
  type TCustomTypeContext,
  type TCustomTypeDescriptor,
  type TNormalizedCustomType,
  type TTemporalNamespace,
} from "./customTypes.ts";

/**
 * A codec with a stable name and optional custom-type capability list.
 *
 * The strict `"web"` codec's custom types are fixed by the standard protocol
 * version; additional custom types are configured explicitly on both sides.
 */
export interface TNamedCodec extends TCodec {
  readonly name: string;
  /**
   * Custom type tags accepted/emitted. `[]` for the JSON codec;
   * `null`/`undefined` is reserved for opaque custom codecs.
   */
  readonly customTypes?: readonly string[] | null;
}

/** Custom type accepted by web codec options (zenjson type or descriptor helper). */
export type TWebCustomTypeInput = TCustomTypeDescriptor<any, any> | ICustomType<any, any>;

export interface TWebCodecOptions {
  /** Advertised codec name. Defaults to `"web"`. */
  name?: string;
  /** Temporal constructors used to restore Temporal values. */
  temporal?: TTemporalNamespace;
  /** Additional custom zenjson types. */
  customTypes?: readonly TWebCustomTypeInput[];
  /** Include the strict web zenjson types. Defaults to `true`. */
  includeDefaults?: boolean;
  /** Allowlist of custom type tags; unknown tags fail fast. */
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
  return type.kind === "descriptor" ? type.descriptor.name : type.type.name;
}

function addType(
  registry: Map<string, TRegisteredCustomType>,
  rawType: unknown,
  source: string,
): void {
  const type = normalizeCustomType(rawType, source);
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
    `Duplicate custom type tag "${name}": descriptors must be the same object when sharing a tag`,
    { code: "DuplicateCustomType", tag: name },
  );
}

/**
 * Build the strict web codec.
 *
 * This is the preconfigured strict codec: it starts from the web zenjson types
 * (unless `includeDefaults: false`) and adds optional custom types, then
 * delegates encoding/decoding to {@link createZenjsonCodec}.
 */
export function createWebCodec(options: TWebCodecOptions = {}): TNamedCodec & TZenjsonCodec {
  const registry = new Map<string, TRegisteredCustomType>();
  const temporalType =
    options.temporal !== undefined
      ? createTemporalCustomType(options.temporal)
      : temporalCustomType;
  const resolveType = (type: unknown): unknown => {
    if (options.temporal !== undefined && type === temporalCustomType) {
      return temporalType;
    }
    return type;
  };

  if (options.includeDefaults !== false) {
    for (const type of WEB_CUSTOM_TYPES) {
      addType(registry, resolveType(type), "web defaults");
    }
  }
  if (options.customTypes !== undefined) {
    for (const type of options.customTypes) {
      addType(registry, resolveType(type), "customTypes option");
    }
  }

  let enabledTypes = [...registry.values()];
  if (options.allowTags !== undefined) {
    const allowSet = new Set<string>();
    for (const tag of options.allowTags) {
      if (typeof tag !== "string" || tag.trim().length === 0) {
        throw createCodecError(`Invalid custom type tag in allowTags: ${JSON.stringify(tag)}`, {
          code: "InvalidCodecOptions",
        });
      }
      allowSet.add(tag);
    }
    for (const tag of allowSet) {
      if (!registry.has(tag)) {
        throw createCodecError(`Unsupported custom type "${tag}"`, {
          code: "UnsupportedCustomType",
          tag,
        });
      }
    }
    enabledTypes = enabledTypes.filter((entry) => allowSet.has(normalizedName(entry.type)));
  }

  const context: TCustomTypeContext = { temporal: options.temporal };
  const zenTypes: ICustomType<any, any>[] = enabledTypes.map((entry) => {
    if (entry.type.kind === "zenjson") {
      return entry.type.type;
    }
    const descriptor = entry.type.descriptor;
    return {
      name: descriptor.name,
      check: (value) => descriptor.check(value),
      sanitize: (value) => descriptor.sanitize(value),
      restore: (value) => descriptor.deserialize(value, context),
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

/** Default strict web codec, advertised as `"web"`. */
export const webCodec: TNamedCodec & TZenjsonCodec = createWebCodec();

export {
  bigintCustomType,
  createTemporalCustomType,
  dateCustomType,
  defineCustomType,
  getTemporalKind,
  isTemporalTypeName,
  isValidCustomTypeDescriptor,
  normalizeCustomType,
  numberCustomType,
  regexpCustomType,
  temporalCustomType,
  TEMPORAL_TYPE_NAMES,
  undefinedCustomType,
  urlCustomType,
  webCustomTypes,
  WEB_CUSTOM_TYPES,
  WEB_CUSTOM_TYPE_NAMES,
} from "./customTypes.ts";
export { CodecErreur, createCodecError } from "../zenjson/errors.ts";
export type { TCodecErreurData, TCodecErrorCode, TCodecErrorInit } from "../zenjson/errors.ts";
export type { TCodec } from "../shared/types.ts";
export type { TZenjsonCodec, TZenjsonCodecOptions, TZenjsonType } from "../zenjson/mod.ts";
export type {
  TBigIntPayload,
  TCustomTypeContext,
  TCustomTypeDescriptor,
  TNormalizedCustomType,
  TNormalizedCustomTypeDescriptor,
  TNormalizedZenjsonType,
  TRegExpPayload,
  TSpecialNumberToken,
  TTemporalConstructor,
  TTemporalNamespace,
  TTemporalPayload,
  TTemporalTypeName,
  TWebCustomType,
} from "./customTypes.ts";
