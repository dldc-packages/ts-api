import type { TTypesBase } from "../../utils/types.ts";
import { GET, PATH, REF, ROOT, STRUCTURE, type TYPES } from "./constants.ts";
import { getStructureProp } from "./getGraphProp.ts";
import type { TAllStructure, TRootStructure, TStructure } from "./structure.types.ts";
import type { TGraphOf, TLocalTypes } from "./types.ts";

export type TGraphBaseAny = TGraphBase<any, any>;

export type TGraphBaseOutput<Output> = TGraphBase<any, Output>;

export type TGraphGet = (prop: string | number | symbol | TAllStructure) => TGraphBaseAny;

export interface TGraphBase<Input, Output = unknown> {
  [TYPES]: { input: Input; output: Output };
  [ROOT]: TRootStructure;
  [STRUCTURE]: TAllStructure;
  [PATH]: TAllStructure[];
  [GET]: TGraphGet;
  [REF]: TGraphBaseAny;
  [Symbol.toStringTag]: () => string;
  _<T extends TGraphBaseAny>(next: T): T;
}

export function graph<Types extends TTypesBase>(rootStructure: TRootStructure): TGraphOf<Types> {
  return graphInternal({
    rootStructure,
    localTypes: {},
    path: [rootStructure],
  }) as TGraphOf<Types>;
}

export interface TGraphInternalParams {
  rootStructure: TRootStructure;
  localTypes: TLocalTypes;
  path: TAllStructure[];
}

export type TGraphCacheKey = string | number | symbol | TAllStructure;
export type TGraphCache = Map<TGraphCacheKey, TGraphBaseAny>;

export function graphInternal({
  rootStructure,
  localTypes,
  path,
}: TGraphInternalParams): TGraphBaseAny {
  const cache: TGraphCache = new Map();
  const structure = path[path.length - 1];

  function get(prop: string | number | symbol | TAllStructure): TGraphBaseAny {
    if (path.length > 10) {
      throw new Error("Path too deep");
    }
    if (cache.has(prop)) {
      return cache.get(prop)!;
    }
    const result = getStructureProp({
      rootStructure,
      localTypes,
      path,
      structure,
      prop,
      get,
    });
    cache.set(prop, result);
    return result;
  }

  return new Proxy(
    {
      [Symbol.for("Deno.customInspect")]() {
        return `Graph(${path.map((p) => p.key).join("/")})`;
      },
      [Symbol.toStringTag]() {
        return structure.key;
      },
      [Symbol.toPrimitive]() {
        return structure.key;
      },
    } as any,
    {
      get(target, prop, receiver) {
        const targetProps = Reflect.get(target, prop, receiver);
        if (targetProps) {
          return targetProps;
        }
        if (prop === PATH) {
          return path;
        }
        if (prop === STRUCTURE) {
          return structure;
        }
        if (prop === GET) {
          return get;
        }
        if (prop === REF) {
          return get(REF);
        }
        if (prop === ROOT) {
          return rootStructure;
        }
        if (prop === "_") {
          return (sub: TGraphBaseAny) => {
            const [base, ...rest] = sub[PATH];
            if (!base) {
              throw new Error("Invalid path");
            }
            if (rest.length > 0) {
              throw new Error("_() expect a top level type");
            }
            return get(base);
          };
        }
        return get(prop);
      },
    },
  ) as TGraphBaseAny;
}

export function graphMatch(base: TGraphBaseAny, item: TGraphBaseAny): boolean {
  const basePathRereved = base[PATH].slice().reverse();
  const itemPathRereved = item[PATH].slice().reverse();
  if (basePathRereved.length < itemPathRereved.length) {
    return false;
  }
  return itemPathRereved.every((item, i) => basePathRereved[i] === item);
}

export function getEndpointResponseStructure(
  graph: TGraphBaseAny,
  path: string[],
): TStructure | undefined {
  try {
    if (!Array.isArray(path) || path.length === 0) {
      return undefined;
    }
    let current = graph[GET](path[0]);
    for (let i = 1; i < path.length; i++) {
      current = current[GET](path[i]);
    }
    return current[GET]("return")[STRUCTURE] as TStructure;
  } catch {
    return undefined;
  }
}
