import * as v from "valibot";
import { builtin, type TBuiltinConfig } from "../../core/server/builtins.ts";
import { getTemporalKind, type TTemporalTypeName } from "../../utils/temporal.ts";
import type { MutationResult, QueryResult, StreamResult } from "./types.ts";

function phantom(
  name: string,
): (params: v.BaseSchema<any, any, any>[]) => v.BaseSchema<any, any, any> {
  return (params) => {
    if (params.length !== 1) {
      throw new Error(
        `Web builtin ${name} requires exactly one type argument, got ${params.length}`,
      );
    }
    return params[0];
  };
}

function temporalBuiltin(kind: TTemporalTypeName): TBuiltinConfig<any> {
  return builtin<any>({
    getSchema: () => v.custom<unknown>((value) => getTemporalKind(value) === kind),
  });
}

export type TWebBuiltins = {
  QueryResult: TBuiltinConfig<QueryResult<any>>;
  MutationResult: TBuiltinConfig<MutationResult<any>>;
  StreamResult: TBuiltinConfig<StreamResult<any>>;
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

export const webBuiltins: TWebBuiltins = {
  QueryResult: builtin<QueryResult<any>>({
    getSchema: phantom("QueryResult"),
  }),
  MutationResult: builtin<MutationResult<any>>({
    getSchema: phantom("MutationResult"),
  }),
  StreamResult: builtin<StreamResult<any>>({
    getSchema: phantom("StreamResult"),
  }),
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
