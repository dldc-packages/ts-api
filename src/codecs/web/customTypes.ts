import type { ICustomType } from "@dldc/zenjson";
import { CodecErreur, createCodecError } from "../zenjson/errors.ts";
import {
  getTemporalKind,
  isTemporalTypeName,
  TEMPORAL_TYPE_NAMES,
  type TTemporalTypeName,
} from "../../utils/temporal.ts";

export interface TTemporalConstructor {
  from(value: string): unknown;
}

/**
 * The subset of the `Temporal` namespace needed to restore serialized Temporal
 * values. Passing an explicit namespace lets a web codec restore Temporal
 * values without `globalThis.Temporal` being available.
 */
export type TTemporalNamespace = {
  readonly [K in TTemporalTypeName]?: TTemporalConstructor | undefined;
};

/** Context passed to custom type `deserialize` callbacks. */
export interface TCustomTypeContext {
  readonly temporal?: TTemporalNamespace;
}

/**
 * Custom type descriptor shape.
 *
 * `tag` is the stable zenjson custom type name, `check` decides whether a
 * value uses this custom type, `serialize` produces its JSON-safe payload and
 * `deserialize` validates that payload and rebuilds the value.
 */
export interface TCustomTypeDescriptor<T = unknown, Encoded = unknown> {
  readonly tag: string;
  readonly check: (value: unknown) => value is T;
  readonly serialize: (value: T) => Encoded;
  readonly deserialize: (value: Encoded, ctx: TCustomTypeContext) => T;
}

/**
 * A complete web custom type: the `tag` / `serialize` / `deserialize`
 * aliases plus the zenjson `name` / `sanitize` / `restore` callbacks.
 */
export interface TWebCustomType<T = unknown, Encoded = unknown> extends TCustomTypeDescriptor<
  T,
  Encoded
> {
  readonly name: string;
  readonly sanitize: (value: T) => Encoded;
  readonly restore: (value: Encoded, ctx: any) => T;
}

/** Define a web zenjson type from a custom type descriptor. */
export function defineCustomType<T, Encoded>(
  descriptor: TCustomTypeDescriptor<T, Encoded>,
): TWebCustomType<T, Encoded> {
  const deserialize = (value: Encoded, ctx?: TCustomTypeContext): T =>
    descriptor.deserialize(value, ctx ?? {});
  return {
    name: descriptor.tag,
    tag: descriptor.tag,
    check: descriptor.check,
    sanitize: descriptor.serialize,
    serialize: descriptor.serialize,
    restore: (value: Encoded, ctx?: any): T =>
      descriptor.deserialize(value, (ctx ?? {}) as TCustomTypeContext),
    deserialize,
  };
}

/** Whether `value` is a usable custom type descriptor. */
export function isValidCustomTypeDescriptor(
  value: unknown,
): value is TCustomTypeDescriptor<any, any> {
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

export interface TNormalizedCustomTypeDescriptor {
  readonly kind: "descriptor";
  readonly raw: unknown;
  readonly descriptor: TWebCustomType<any, any>;
}

export interface TNormalizedZenjsonType {
  readonly kind: "zenjson";
  readonly raw: unknown;
  readonly type: ICustomType<any, any>;
}

export type TNormalizedCustomType = TNormalizedCustomTypeDescriptor | TNormalizedZenjsonType;

/**
 * Normalize a supplied custom type, accepting both a plain zenjson custom type
 * (`name` / `check` / `sanitize` / `restore`) and the descriptor shape
 * (`tag` / `check` / `serialize` / `deserialize`).
 */
export function normalizeCustomType(value: unknown, source: string): TNormalizedCustomType {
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
      const descriptor = value as unknown as TCustomTypeDescriptor<any, any>;
      const restore =
        typeof record.restore === "function"
          ? (payload: unknown, ctx?: unknown) =>
              (record.restore as (payload: unknown, ctx?: unknown) => unknown)(payload, ctx)
          : (payload: unknown) => descriptor.deserialize(payload, {});
      const normalized: TWebCustomType<any, any> = {
        name: tag,
        tag,
        check: descriptor.check,
        sanitize: (payload) => descriptor.serialize(payload),
        serialize: (payload) => descriptor.serialize(payload),
        restore,
        deserialize: (payload, ctx) => descriptor.deserialize(payload, ctx ?? {}),
      };
      return { kind: "descriptor", raw: value, descriptor: normalized };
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
  throw createCodecError(`Invalid custom type in ${source}`, {
    code: "InvalidCustomType",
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

function invalidCustomTypeValue(tag: string, message: string, cause?: unknown): Error {
  return createCodecError(message, { code: "InvalidCustomTypeValue", tag, cause });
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
export const numberCustomType: TWebCustomType<number, TSpecialNumberToken> = defineCustomType({
  tag: "number",
  check: (value): value is number =>
    typeof value === "number" &&
    (Number.isNaN(value) || !Number.isFinite(value) || Object.is(value, -0)),
  serialize: (value) => {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (Object.is(value, -0)) return "NegZero";
    throw invalidCustomTypeValue("number", `Unexpected special number value ${String(value)}`);
  },
  deserialize: (value) => {
    if (value === "NaN") return NaN;
    if (value === "Infinity") return Infinity;
    if (value === "-Infinity") return -Infinity;
    if (value === "NegZero" || (value as string) === "-0") return -0;
    throw invalidCustomTypeValue("number", `Invalid serialized special number: ${safeJson(value)}`);
  },
});

/** `undefined` (root value, optional object property presence, array slot). */
export const undefinedCustomType: TWebCustomType<undefined, null> = defineCustomType({
  tag: "undefined",
  check: (value): value is undefined => value === undefined,
  serialize: () => null,
  deserialize: (value) => {
    if (value !== null) {
      throw invalidCustomTypeValue(
        "undefined",
        `Invalid serialized undefined value: expected null, received ${safeJson(value)}`,
      );
    }
    return undefined;
  },
});

/** `Date` as a strict canonical ISO string. */
export const dateCustomType: TWebCustomType<Date, string> = defineCustomType({
  tag: "date",
  check: (value): value is Date => value instanceof Date,
  serialize: (value) => {
    try {
      if (Number.isNaN(value.getTime())) {
        throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date");
      }
      return value.toISOString();
    } catch (error) {
      if (CodecErreur.has(error)) throw error;
      throw invalidCustomTypeValue("date", "Cannot serialize an invalid Date", error);
    }
  },
  deserialize: (value) => {
    if (typeof value !== "string") {
      throw invalidCustomTypeValue(
        "date",
        `Invalid serialized date: expected a string, received ${safeJson(value)}`,
      );
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw invalidCustomTypeValue("date", `Invalid serialized date: ${JSON.stringify(value)}`);
    }
    let canonical: string;
    try {
      canonical = parsed.toISOString();
    } catch (error) {
      throw invalidCustomTypeValue(
        "date",
        `Invalid serialized date: ${JSON.stringify(value)}`,
        error,
      );
    }
    if (canonical !== value) {
      throw invalidCustomTypeValue(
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
export const bigintCustomType: TWebCustomType<bigint, TBigIntPayload> = defineCustomType({
  tag: "bigint",
  check: (value): value is bigint => typeof value === "bigint",
  serialize: (value) => {
    const negative = value < 0n;
    const digits = (negative ? -value : value).toString();
    return { negative, digits };
  },
  deserialize: (value) => {
    if (!isPlainObject(value) || !hasExactKeys(value, ["negative", "digits"])) {
      throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
    }
    const { negative, digits } = value;
    if (typeof negative !== "boolean" || typeof digits !== "string") {
      throw invalidCustomTypeValue("bigint", `Invalid serialized bigint: ${safeJson(value)}`);
    }
    if (!BIGINT_DIGITS.test(digits)) {
      throw invalidCustomTypeValue(
        "bigint",
        `Invalid serialized bigint digits: ${JSON.stringify(digits)}`,
      );
    }
    if (negative && digits === "0") {
      throw invalidCustomTypeValue(
        "bigint",
        "Invalid serialized bigint: negative zero is not canonical",
      );
    }
    return BigInt(negative ? `-${digits}` : digits);
  },
});

/** `URL` as its `href` string. */
export const urlCustomType: TWebCustomType<URL, string> = defineCustomType({
  tag: "url",
  check: (value): value is URL => typeof URL !== "undefined" && value instanceof URL,
  serialize: (value) => value.href,
  deserialize: (value) => {
    if (typeof value !== "string") {
      throw invalidCustomTypeValue(
        "url",
        `Invalid serialized URL: expected a string, received ${safeJson(value)}`,
      );
    }
    try {
      return new URL(value);
    } catch (error) {
      throw invalidCustomTypeValue(
        "url",
        `Invalid serialized URL: ${JSON.stringify(value)}`,
        error,
      );
    }
  },
});

export interface TRegExpPayload {
  readonly source: string;
  readonly flags: string;
}

/** `RegExp` as `{ source, flags }`. */
export const regexpCustomType: TWebCustomType<RegExp, TRegExpPayload> = defineCustomType({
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
      throw invalidCustomTypeValue("regexp", `Invalid serialized RegExp: ${safeJson(value)}`);
    }
    try {
      return new RegExp(value.source, value.flags);
    } catch (error) {
      throw invalidCustomTypeValue(
        "regexp",
        `Invalid serialized RegExp: ${safeJson(value)}`,
        error,
      );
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
 * Create the shared `Temporal.*` custom type with an optional injected namespace.
 *
 * All eight `Temporal.*` types travel as `{ kind, value }`. Detection is
 * tag/shape-based; restore uses the injected namespace when present, otherwise
 * falling back lazily to `globalThis.Temporal`.
 */
export function createTemporalCustomType(
  temporal?: TTemporalNamespace,
): TWebCustomType<object, TTemporalPayload> {
  return defineCustomType({
    tag: "temporal",
    check: (value): value is object => getTemporalKind(value) !== undefined,
    serialize: (value) => {
      const kind = getTemporalKind(value);
      if (!kind) {
        throw invalidCustomTypeValue("temporal", "Invalid Temporal value");
      }
      const textual = (value as { toString(): string }).toString();
      if (typeof textual !== "string") {
        throw invalidCustomTypeValue(
          "temporal",
          "Invalid Temporal value: toString() did not return a string",
        );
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
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal value: ${safeJson(value)}`,
        );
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
        throw invalidCustomTypeValue(
          "temporal",
          `Invalid serialized Temporal.${kind} value: ${JSON.stringify(value.value)}`,
          error,
        );
      }
    },
  });
}

/** Shared Temporal custom type that falls back lazily to `globalThis.Temporal`. */
export const temporalCustomType: TWebCustomType<object, TTemporalPayload> =
  createTemporalCustomType();

/**
 * The strict web custom types, in canonical order.
 */
export const WEB_CUSTOM_TYPES: readonly TWebCustomType<any, any>[] = Object.freeze([
  dateCustomType,
  bigintCustomType,
  urlCustomType,
  regexpCustomType,
  numberCustomType,
  temporalCustomType,
  undefinedCustomType,
]);

/** The strict web custom types, in canonical order (alias of {@link WEB_CUSTOM_TYPES}). */
export const webCustomTypes: readonly TWebCustomType<any, any>[] = WEB_CUSTOM_TYPES;

/** Names of the web custom types. */
export const WEB_CUSTOM_TYPE_NAMES: ReadonlySet<string> = new Set(
  WEB_CUSTOM_TYPES.map((type) => type.name),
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
