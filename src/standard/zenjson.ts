import type { ICustomType } from "@dldc/zenjson";
import { CodecErreur, createCodecError } from "../codecs/zenjson/errors.ts";
import {
  getTemporalKind,
  isTemporalTypeName,
  TEMPORAL_TYPE_NAMES,
  type TTemporalTypeName,
} from "../utils/temporal.ts";

export interface TTemporalConstructor {
  from(value: string): unknown;
}

/**
 * The subset of the `Temporal` namespace needed to restore serialized Temporal
 * values. Passing an explicit namespace lets a standard codec restore Temporal
 * values without `globalThis.Temporal` being available.
 */
export type TTemporalNamespace = {
  readonly [K in TTemporalTypeName]?: TTemporalConstructor | undefined;
};

/** Context passed to custom wire `deserialize` callbacks. */
export interface TWireContext {
  readonly temporal?: TTemporalNamespace;
}

/**
 * Legacy wire descriptor shape kept for backwards compatibility.
 *
 * `tag` is the stable zenjson custom type name, `check` decides whether a
 * value uses this wire type, `serialize` produces its JSON-safe payload and
 * `deserialize` validates that payload and rebuilds the value.
 */
export interface TWireType<T = unknown, Encoded = unknown> {
  readonly tag: string;
  readonly check: (value: unknown) => value is T;
  readonly serialize: (value: T) => Encoded;
  readonly deserialize: (value: Encoded, ctx: TWireContext) => T;
}

/** Input shape accepted by {@link defineWireType}. */
export type TWireDescriptor<T, Encoded> = TWireType<T, Encoded>;

/**
 * A complete standard wire descriptor: the legacy `tag` / `serialize` /
 * `deserialize` aliases plus the zenjson `name` / `sanitize` / `restore`
 * callbacks.
 */
export interface TStandardWireType<T = unknown, Encoded = unknown> extends TWireType<T, Encoded> {
  readonly name: string;
  readonly sanitize: (value: T) => Encoded;
  readonly restore: (value: Encoded, ctx: any) => T;
}

/** Define a standard zenjson type from the legacy wire descriptor shape. */
export function defineWireType<T, Encoded>(
  wire: TWireDescriptor<T, Encoded>,
): TStandardWireType<T, Encoded> {
  const deserialize = (value: Encoded, ctx?: TWireContext): T => wire.deserialize(value, ctx ?? {});
  return {
    name: wire.tag,
    tag: wire.tag,
    check: wire.check,
    sanitize: wire.serialize,
    serialize: wire.serialize,
    restore: (value: Encoded, ctx?: any): T => wire.deserialize(value, (ctx ?? {}) as TWireContext),
    deserialize,
  };
}

/** Whether `value` is a usable legacy wire descriptor. */
export function isValidWireType(value: unknown): value is TWireType<any, any> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const type = value as Record<string, unknown>;
  return (
    typeof type.tag === "string" &&
    type.tag.trim().length > 0 &&
    typeof type.check === "function" &&
    typeof type.serialize === "function" &&
    typeof type.deserialize === "function"
  );
}

export interface TNormalizedWireType {
  readonly kind: "wire";
  readonly raw: unknown;
  readonly wire: TStandardWireType<any, any>;
}

export interface TNormalizedZenjsonType {
  readonly kind: "zenjson";
  readonly raw: unknown;
  readonly type: ICustomType<any, any>;
}

export type TNormalizedCustomType = TNormalizedWireType | TNormalizedZenjsonType;

/**
 * Normalize a supplied custom type, accepting both a plain zenjson custom type
 * (`name` / `check` / `sanitize` / `restore`) and the legacy wire descriptor
 * shape (`tag` / `check` / `serialize` / `deserialize`).
 */
export function normalizeWireType(value: unknown, source: string): TNormalizedCustomType {
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const tag =
      typeof record.tag === "string"
        ? record.tag
        : typeof record.name === "string"
          ? record.name
          : undefined;
    if (
      tag !== undefined &&
      tag.trim().length > 0 &&
      typeof record.check === "function" &&
      typeof record.serialize === "function" &&
      typeof record.deserialize === "function"
    ) {
      const legacy = value as unknown as TWireType<any, any>;
      const restore =
        typeof record.restore === "function"
          ? (payload: unknown, ctx?: unknown) =>
              (record.restore as (payload: unknown, ctx?: unknown) => unknown)(payload, ctx)
          : (payload: unknown) => legacy.deserialize(payload, {});
      const wire: TStandardWireType<any, any> = {
        name: tag,
        tag,
        check: legacy.check,
        sanitize: (payload) => legacy.serialize(payload),
        serialize: (payload) => legacy.serialize(payload),
        restore,
        deserialize: (payload, ctx) => legacy.deserialize(payload, ctx ?? {}),
      };
      return { kind: "wire", raw: value, wire };
    }
    if (
      tag !== undefined &&
      tag.trim().length > 0 &&
      typeof record.check === "function" &&
      typeof record.sanitize === "function" &&
      typeof record.restore === "function"
    ) {
      return {
        kind: "zenjson",
        raw: value,
        type: value as ICustomType<any, any>,
      };
    }
  }
  const tag =
    value !== null &&
    typeof value === "object" &&
    typeof (value as { name?: unknown; tag?: unknown }).name === "string"
      ? (value as { name: string }).name
      : value !== null &&
          typeof value === "object" &&
          typeof (value as { tag?: unknown }).tag === "string"
        ? (value as { tag: string }).tag
        : undefined;
  throw createCodecError(`Invalid wire type in ${source}`, {
    code: "InvalidWireType",
    tag,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function invalidWire(tag: string, message: string, cause?: unknown): Error {
  return createCodecError(message, { code: "InvalidWireValue", tag, cause });
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export type TSpecialNumberToken = "NaN" | "Infinity" | "-Infinity" | "NegZero";

/**
 * Special numbers: `NaN`, `Infinity`, `-Infinity` and `-0`.
 *
 * `-0` is emitted as the GET-safe `"NegZero"` token (AQF/JsonURL would mangle
 * `"-0"`), and restore accepts both `"NegZero"` and `"-0"`.
 */
export const numberWire: TStandardWireType<number, TSpecialNumberToken> = defineWireType({
  tag: "number",
  check: (value): value is number =>
    typeof value === "number" &&
    (Number.isNaN(value) || !Number.isFinite(value) || Object.is(value, -0)),
  serialize: (value) => {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (Object.is(value, -0)) return "NegZero";
    throw invalidWire("number", `Unexpected special number value ${String(value)}`);
  },
  deserialize: (value) => {
    if (value === "NaN") return NaN;
    if (value === "Infinity") return Infinity;
    if (value === "-Infinity") return -Infinity;
    if (value === "NegZero" || (value as string) === "-0") return -0;
    throw invalidWire("number", `Invalid serialized special number: ${safeJson(value)}`);
  },
});

/** `undefined` (root value, optional object property presence, array slot). */
export const undefinedWire: TStandardWireType<undefined, null> = defineWireType({
  tag: "undefined",
  check: (value): value is undefined => value === undefined,
  serialize: () => null,
  deserialize: (value) => {
    if (value !== null) {
      throw invalidWire(
        "undefined",
        `Invalid serialized undefined value: expected null, received ${safeJson(value)}`,
      );
    }
    return undefined;
  },
});

/** `Date` as a strict canonical ISO string. */
export const dateWire: TStandardWireType<Date, string> = defineWireType({
  tag: "date",
  check: (value): value is Date => value instanceof Date,
  serialize: (value) => {
    try {
      if (Number.isNaN(value.getTime())) {
        throw invalidWire("date", "Cannot serialize an invalid Date");
      }
      return value.toISOString();
    } catch (error) {
      if (CodecErreur.has(error)) throw error;
      throw invalidWire("date", "Cannot serialize an invalid Date", error);
    }
  },
  deserialize: (value) => {
    if (typeof value !== "string") {
      throw invalidWire(
        "date",
        `Invalid serialized date: expected a string, received ${safeJson(value)}`,
      );
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw invalidWire("date", `Invalid serialized date: ${JSON.stringify(value)}`);
    }
    let canonical: string;
    try {
      canonical = parsed.toISOString();
    } catch (error) {
      throw invalidWire("date", `Invalid serialized date: ${JSON.stringify(value)}`, error);
    }
    if (canonical !== value) {
      throw invalidWire(
        "date",
        `Invalid serialized date: expected canonical ISO string, received ${JSON.stringify(value)}`,
      );
    }
    return parsed;
  },
});

export interface TBigIntPayload {
  readonly negative: boolean;
  readonly digits: string;
}

const BIGINT_DIGITS = /^(?:0|[1-9][0-9]*)$/;

/**
 * `BigInt` in a GET-safe payload: `{ negative, digits }` with no leading `-`
 * inside the string (negative-number-looking strings trip AQF/JsonURL).
 */
export const bigintWire: TStandardWireType<bigint, TBigIntPayload> = defineWireType({
  tag: "bigint",
  check: (value): value is bigint => typeof value === "bigint",
  serialize: (value) => {
    const negative = value < 0n;
    const digits = (negative ? -value : value).toString();
    return { negative, digits };
  },
  deserialize: (value) => {
    if (!isPlainObject(value) || !hasExactKeys(value, ["negative", "digits"])) {
      throw invalidWire("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
    }
    const { negative, digits } = value;
    if (typeof negative !== "boolean" || typeof digits !== "string") {
      throw invalidWire("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
    }
    if (!BIGINT_DIGITS.test(digits)) {
      throw invalidWire("bigint", `Invalid serialized bigint digits: ${JSON.stringify(digits)}`);
    }
    if (negative && digits === "0") {
      throw invalidWire("bigint", "Invalid serialized bigint: negative zero is not canonical");
    }
    return BigInt(negative ? `-${digits}` : digits);
  },
});

/** `URL` as its `href` string. */
export const urlWire: TStandardWireType<URL, string> = defineWireType({
  tag: "url",
  check: (value): value is URL => typeof URL !== "undefined" && value instanceof URL,
  serialize: (value) => value.href,
  deserialize: (value) => {
    if (typeof value !== "string") {
      throw invalidWire(
        "url",
        `Invalid serialized URL: expected a string, received ${safeJson(value)}`,
      );
    }
    try {
      return new URL(value);
    } catch (error) {
      throw invalidWire("url", `Invalid serialized URL: ${JSON.stringify(value)}`, error);
    }
  },
});

export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

/** `RegExp` as `{ source, flags }`. */
export const regexpWire: TStandardWireType<RegExp, TRegExpPayload> = defineWireType({
  tag: "regexp",
  check: (value): value is RegExp => value instanceof RegExp,
  serialize: (value) => ({ source: value.source, flags: value.flags }),
  deserialize: (value) => {
    if (
      !isPlainObject(value) ||
      !hasExactKeys(value, ["source", "flags"]) ||
      typeof value.source !== "string" ||
      typeof value.flags !== "string"
    ) {
      throw invalidWire("regexp", `Invalid serialized RegExp: ${safeJson(value)}`);
    }
    try {
      return new RegExp(value.source, value.flags);
    } catch (error) {
      throw invalidWire("regexp", `Invalid serialized RegExp: ${safeJson(value)}`, error);
    }
  },
});

export interface TTemporalPayload {
  readonly kind: TTemporalTypeName;
  readonly value: string;
}

function getGlobalTemporal(): TTemporalNamespace | undefined {
  const temporal = (globalThis as { Temporal?: unknown }).Temporal;
  if (temporal === null || (typeof temporal !== "object" && typeof temporal !== "function")) {
    return undefined;
  }
  return temporal as TTemporalNamespace;
}

/**
 * Create the shared `Temporal.*` wire type with an optional injected namespace.
 *
 * All eight `Temporal.*` types travel as `{ kind, value }`. Detection is
 * tag/shape-based; restore uses the injected namespace when present, otherwise
 * falling back lazily to `globalThis.Temporal`.
 */
export function createTemporalWire(
  temporal?: TTemporalNamespace,
): TStandardWireType<object, TTemporalPayload> {
  return defineWireType({
    tag: "temporal",
    check: (value): value is object => getTemporalKind(value) !== undefined,
    serialize: (value) => {
      const kind = getTemporalKind(value);
      if (!kind) {
        throw invalidWire("temporal", "Invalid Temporal value");
      }
      const textual = (value as { toString(): string }).toString();
      if (typeof textual !== "string") {
        throw invalidWire("temporal", "Invalid Temporal value: toString() did not return a string");
      }
      return { kind, value: textual };
    },
    deserialize: (value, ctx) => {
      if (
        !isPlainObject(value) ||
        !hasExactKeys(value, ["kind", "value"]) ||
        !isTemporalTypeName(value.kind) ||
        typeof value.value !== "string"
      ) {
        throw invalidWire("temporal", `Invalid serialized Temporal value: ${safeJson(value)}`);
      }
      const kind = value.kind;
      const namespace =
        temporal !== undefined
          ? temporal
          : ctx.temporal !== undefined
            ? ctx.temporal
            : getGlobalTemporal();
      const ctor = namespace?.[kind];
      if (!ctor || typeof ctor.from !== "function") {
        throw createCodecError(
          `Cannot restore Temporal.${kind}: Temporal constructor is not available`,
          {
            code: "TemporalUnavailable",
            tag: "temporal",
            cause: new Error(`Temporal.${kind} is not available`),
          },
        );
      }
      try {
        return ctor.from(value.value) as object;
      } catch (error) {
        throw invalidWire(
          "temporal",
          `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value.value)}`,
          error,
        );
      }
    },
  });
}

/** Shared Temporal wire type that falls back lazily to `globalThis.Temporal`. */
export const temporalWire: TStandardWireType<object, TTemporalPayload> = createTemporalWire();

/**
 * The strict standard wire types, in canonical order.
 */
export const STANDARD_WIRE_TYPES: readonly TStandardWireType<any, any>[] = Object.freeze([
  dateWire,
  bigintWire,
  urlWire,
  regexpWire,
  numberWire,
  temporalWire,
  undefinedWire,
]);

/** Names of the standard wire types. */
export const STANDARD_WIRE_TYPE_NAMES: ReadonlySet<string> = new Set(
  STANDARD_WIRE_TYPES.map((wire) => wire.name),
);

export { getTemporalKind, isTemporalTypeName, TEMPORAL_TYPE_NAMES };
export type { TTemporalTypeName };

function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}
