import * as v from "valibot";
import { validateBuiltinStructures, createBuiltinStructure } from "./builtinsInternal.ts";
import { TYPES } from "./constants.ts";
import { graphInternal } from "./graph.ts";
import type { TBuiltinStructure, TRootStructure } from "./structure.types.ts";
import type { TBuiltinsFromConfig, TGraphBuiltins } from "./types.ts";

export type TBuiltinGetSchema = (
  params: v.BaseSchema<any, any, any>[],
) => v.BaseSchema<any, any, any>;

export interface TBuiltinConfig<T> {
  [TYPES]: T;
  getSchema: TBuiltinGetSchema;
}

export type TBuiltinTypesConfig = Record<string, TBuiltinConfig<any> | null>;

export type TBuiltinTypes = Record<string, TBuiltinStructure>;

export function createBuiltins<Conf extends TBuiltinTypesConfig>(
  config: Conf,
): TGraphBuiltins<TBuiltinsFromConfig<Conf>> {
  const configResolved = {
    ...DEFAULT_BUILTINS,
    ...config,
  };
  const builtins: TBuiltinStructure[] = [];
  for (const [builtinName, builtinConfig] of Object.entries(configResolved)) {
    if (builtinConfig) {
      builtins.push(createBuiltinStructure(builtinName, builtinConfig));
    }
  }
  validateBuiltinStructures(builtins);

  const rootStructure: TRootStructure = {
    kind: "root",
    key: "root",
    mode: "builtins",
    builtins,
    types: [],
    entries: [],
  };

  return graphInternal({
    rootStructure,
    localTypes: {},
    path: [],
  }) as any;
}

export function builtin<T>(config: Omit<TBuiltinConfig<T>, typeof TYPES>): TBuiltinConfig<T> {
  return {
    [TYPES]: null as any,
    ...config,
  };
}

export type TDefaultBuiltins = {
  Date: TBuiltinConfig<Date>;
};

export const DEFAULT_BUILTINS: TDefaultBuiltins = {
  Date: builtin<Date>({
    getSchema: () => v.date(),
  }),
};

export const DEFAULT_BUILTINS_GRAPH: TGraphBuiltins<TBuiltinsFromConfig<TDefaultBuiltins>> =
  createBuiltins<TDefaultBuiltins>(DEFAULT_BUILTINS);
