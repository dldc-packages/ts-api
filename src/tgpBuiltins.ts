import * as v from "valibot";
import { getTemporalKind, type TTemporalNamespace } from "typed-graph-protocol";
import { builtin, type TBuiltinConfig } from "./core/server/builtins.ts";

const BIGINT_WIRE = /^(?:0|-?[1-9][0-9]*)n$/;

type TTemporalKind =
  | "Instant"
  | "ZonedDateTime"
  | "PlainDateTime"
  | "PlainDate"
  | "PlainTime"
  | "PlainYearMonth"
  | "PlainMonthDay"
  | "Duration";

const dateEncoded = v.pipe(
  v.string(),
  v.check((value) => {
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
  }),
  v.transform((value) => new Date(value)),
);

const bigintEncoded = v.pipe(
  v.string(),
  v.check((value) => BIGINT_WIRE.test(value)),
  v.transform((value) => BigInt(value.slice(0, -1))),
);

const urlEncoded = v.pipe(
  v.string(),
  v.check((value) => {
    try {
      return new URL(value).href === value;
    } catch {
      return false;
    }
  }),
  v.transform((value) => new URL(value)),
);

function parseRegExp(value: string): RegExp | undefined {
  const closingSlash = value.lastIndexOf("/");
  if (!value.startsWith("/") || closingSlash <= 0) {
    return undefined;
  }
  const source = value.slice(1, closingSlash);
  const flags = value.slice(closingSlash + 1);
  try {
    const parsed = new RegExp(source, flags);
    return RegExp.prototype.toString.call(parsed) === value ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const regexpEncoded = v.pipe(
  v.string(),
  v.check((value) => parseRegExp(value) !== undefined),
  v.transform((value) => parseRegExp(value) as RegExp),
);

function globalTemporal(): TTemporalNamespace | undefined {
  const temporal = (globalThis as { Temporal?: unknown }).Temporal;
  if (temporal === null || (typeof temporal !== "object" && typeof temporal !== "function")) {
    return undefined;
  }
  return temporal as TTemporalNamespace;
}

function parseTemporal(kind: TTemporalKind, value: string): unknown {
  const ctor = globalTemporal()?.[kind];
  if (!ctor || typeof ctor.from !== "function") {
    return undefined;
  }
  try {
    const parsed = ctor.from(value);
    const textual = (parsed as { toString?: () => string }).toString?.();
    return textual === value ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function temporalBuiltin(kind: TTemporalKind): TBuiltinConfig<any> {
  const runtime = v.custom<unknown>((value) => getTemporalKind(value) === kind);
  const encoded = v.pipe(
    v.string(),
    v.check((value) => parseTemporal(kind, value) !== undefined),
    v.transform((value) => parseTemporal(kind, value)),
  );
  return builtin<any>({
    getSchema: () => v.union([runtime, encoded]),
  });
}

export type TTgpBuiltins = {
  Date: TBuiltinConfig<Date>;
  BigInt: TBuiltinConfig<bigint>;
  URL: TBuiltinConfig<URL>;
  RegExp: TBuiltinConfig<RegExp>;
  "Temporal.Instant": TBuiltinConfig<any>;
  "Temporal.ZonedDateTime": TBuiltinConfig<any>;
  "Temporal.PlainDateTime": TBuiltinConfig<any>;
  "Temporal.PlainDate": TBuiltinConfig<any>;
  "Temporal.PlainTime": TBuiltinConfig<any>;
  "Temporal.PlainYearMonth": TBuiltinConfig<any>;
  "Temporal.PlainMonthDay": TBuiltinConfig<any>;
  "Temporal.Duration": TBuiltinConfig<any>;
};

export const tgpBuiltins: TTgpBuiltins = {
  Date: builtin<Date>({
    getSchema: () => v.union([v.date(), dateEncoded]),
  }),
  BigInt: builtin<bigint>({
    getSchema: () => v.union([v.bigint(), bigintEncoded]),
  }),
  URL: builtin<URL>({
    getSchema: () => v.union([v.instance(URL), urlEncoded]),
  }),
  RegExp: builtin<RegExp>({
    getSchema: () => v.union([v.instance(RegExp), regexpEncoded]),
  }),
  "Temporal.Instant": temporalBuiltin("Instant"),
  "Temporal.ZonedDateTime": temporalBuiltin("ZonedDateTime"),
  "Temporal.PlainDateTime": temporalBuiltin("PlainDateTime"),
  "Temporal.PlainDate": temporalBuiltin("PlainDate"),
  "Temporal.PlainTime": temporalBuiltin("PlainTime"),
  "Temporal.PlainYearMonth": temporalBuiltin("PlainYearMonth"),
  "Temporal.PlainMonthDay": temporalBuiltin("PlainMonthDay"),
  "Temporal.Duration": temporalBuiltin("Duration"),
};
