import {
  getTemporalKind,
  isTemporalTypeName,
  TEMPORAL_TYPE_NAMES,
  type TTemporalTypeName,
} from "../utils/temporal.ts";
import {
  CodecError,
  defineWireType,
  type TTemporalNamespace,
  type TWireContext,
  type TWireType,
} from "./types.ts";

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

function invalidWire(tag: string, message: string, cause?: unknown): CodecError {
  return new CodecError(message, { code: "InvalidWireValue", tag, cause });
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
export const numberWire: TWireType<number, TSpecialNumberToken> = defineWireType({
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
export const undefinedWire: TWireType<undefined, null> = defineWireType({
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
export const dateWire: TWireType<Date, string> = defineWireType({
  tag: "date",
  check: (value): value is Date => value instanceof Date,
  serialize: (value) => {
    try {
      if (Number.isNaN(value.getTime())) {
        throw invalidWire("date", "Cannot serialize an invalid Date");
      }
      return value.toISOString();
    } catch (error) {
      if (error instanceof CodecError) throw error;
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
export const bigintWire: TWireType<bigint, TBigIntPayload> = defineWireType({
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
export const urlWire: TWireType<URL, string> = defineWireType({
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
export const regexpWire: TWireType<RegExp, TRegExpPayload> = defineWireType({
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
 * All eight `Temporal.*` types in one wire descriptor, shared by the eight
 * `Temporal.*` builtins. Detection is tag/shape-based; restore uses the codec's
 * injected Temporal namespace, falling back lazily to `globalThis.Temporal`.
 */
export const temporalWire: TWireType<object, TTemporalPayload> = defineWireType({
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
    const namespace = ctx.temporal !== undefined ? ctx.temporal : getGlobalTemporal();
    const ctor = namespace?.[kind];
    if (!ctor || typeof ctor.from !== "function") {
      throw new CodecError(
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

/**
 * The strict standard wire types, in canonical order. These replace the
 * corresponding permissive zenjson defaults.
 */
export const STANDARD_WIRE_TYPES: readonly TWireType<any, any>[] = Object.freeze([
  dateWire,
  bigintWire,
  urlWire,
  regexpWire,
  numberWire,
  temporalWire,
  undefinedWire,
]);

/** Names of the zenjson default types replaced by {@link STANDARD_WIRE_TYPES}. */
export const STANDARD_WIRE_TYPE_NAMES: ReadonlySet<string> = new Set(
  STANDARD_WIRE_TYPES.map((wire) => wire.tag),
);

export { getTemporalKind, TEMPORAL_TYPE_NAMES };
export type { TTemporalTypeName, TWireContext };

function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}
