import type { ICustomType } from "@dldc/zenjson";
import { jsonCodec } from "../codecs/json/mod.ts";
import { createCodecError } from "../codecs/zenjson/errors.ts";
import type { TCodec } from "../codecs/shared/types.ts";
import { createZenjsonCodec, type TZenjsonCodec } from "../codecs/zenjson/mod.ts";
import {
  createTemporalCustomType,
  normalizeCustomType,
  STANDARD_CUSTOM_TYPES,
  temporalCustomType,
  type TNormalizedCustomType,
  type TStandardCustomType,
  type TTemporalNamespace,
  type TCustomTypeContext,
  type TCustomTypeDescriptor,
} from "./zenjson.ts";

/**
 * A web-transport codec with a stable name and optional custom-type capability
 * list. The standard `"web"` codec's custom types are fixed by the protocol
 * version; additional custom types are configured explicitly on both sides.
 */
export interface TStandardCodec extends TCodec {
  readonly name: string;
  /**
   * Custom type tags accepted/emitted. `[]` for the JSON codec;
   * `null`/`undefined` is reserved for opaque custom codecs.
   */
  readonly customTypes?: readonly string[] | null;
}

/** Custom type accepted by standard codec options (zenjson type or descriptor helper). */
export type TStandardCustomTypeInput = TCustomTypeDescriptor<any, any> | ICustomType<any, any>;

export interface TStandardCodecOptions {
  /** Advertised codec name. Defaults to `"web"`. */
  name?: string;
  /** Temporal constructors used to restore Temporal values. */
  temporal?: TTemporalNamespace;
  /** Additional custom zenjson types. */
  customTypes?: readonly TStandardCustomTypeInput[];
  /** Include the strict standard zenjson types. Defaults to `true`. */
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
    for (const type of STANDARD_CUSTOM_TYPES) {
      addType(registry, resolveType(type), "standard defaults");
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

/** Default strict standard codec, advertised as `"web"`. */
export const standardCodec: TStandardCodec & TZenjsonCodec = createStandardCodec();

export const standardCodecs: Readonly<Record<"web" | "json", TStandardCodec>> = Object.freeze({
  web: standardCodec,
  json: jsonCodec,
});

/** The standard preset's builtin set (shared with the web transport). */
export { webBuiltins as standardBuiltins } from "../transports/web/builtins.ts";

/** The standard preset's strict zenjson types. */
export const standardZenjsonTypes: readonly TStandardCustomType<any, any>[] = STANDARD_CUSTOM_TYPES;

export {
  bigintCustomType,
  createTemporalCustomType,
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
  TStandardCustomType,
  TTemporalNamespace,
  TTemporalTypeName,
  TCustomTypeContext,
  TCustomTypeDescriptor,
} from "./zenjson.ts";
