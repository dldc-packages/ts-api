import * as v from "valibot";
import { getTemporalKind } from "typed-graph-protocol";
import { builtin, type TBuiltinConfig } from "./core/server/builtins.ts";

function temporalBuiltin(kind: string): TBuiltinConfig<any> {
  return builtin<any>({
    getSchema: () => v.custom<unknown>((value) => getTemporalKind(value) === kind),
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
    getSchema: () => v.date(),
  }),
  BigInt: builtin<bigint>({
    getSchema: () => v.bigint(),
  }),
  URL: builtin<URL>({
    getSchema: () => v.instance(URL),
  }),
  RegExp: builtin<RegExp>({
    getSchema: () => v.instance(RegExp),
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
