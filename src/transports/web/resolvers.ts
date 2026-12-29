import type { TYPES } from "../../core/server/constants.ts";
import type { ApiContext } from "../../core/server/context.ts";
import type { TGraphBaseAny, TGraphBaseOutput } from "../../core/server/graph.ts";
import { fn, type TResolver } from "../../core/server/resolver.ts";
import type { MutationResult, QueryResult, StreamResult } from "./types.ts";

type TWebUnwrap<T> =
  T extends QueryResult<infer U>
    ? U
    : T extends MutationResult<infer U>
      ? U
      : T extends StreamResult<infer U>
        ? U
        : never;

type TWebArgs<G extends TGraphBaseAny> = G[typeof TYPES]["input"];

type TWebQueryEndpoint = TGraphBaseOutput<QueryResult<any>>;

type TWebMutationEndpoint = TGraphBaseOutput<MutationResult<any>>;

type TWebStreamEndpoint = TGraphBaseOutput<StreamResult<any>>;

type TFnResolver<G extends TGraphBaseAny> = (
  ctx: ApiContext,
  args: TWebArgs<G>,
) => G[typeof TYPES]["output"] | Promise<G[typeof TYPES]["output"]>;

export function queryResolver<G extends TWebQueryEndpoint>(
  path: G,
  resolver: (
    ctx: ApiContext,
    args: TWebArgs<G>,
  ) => TWebUnwrap<G[typeof TYPES]["output"]> | Promise<TWebUnwrap<G[typeof TYPES]["output"]>>,
): TResolver {
  return fn(path, resolver as unknown as TFnResolver<G>);
}

export function mutationResolver<G extends TWebMutationEndpoint>(
  path: G,
  resolver: (
    ctx: ApiContext,
    args: TWebArgs<G>,
  ) => TWebUnwrap<G[typeof TYPES]["output"]> | Promise<TWebUnwrap<G[typeof TYPES]["output"]>>,
): TResolver {
  return fn(path, resolver as unknown as TFnResolver<G>);
}

export function streamResolver<G extends TWebStreamEndpoint>(
  path: G,
  resolver: (
    ctx: ApiContext,
    args: TWebArgs<G>,
  ) => AsyncIterable<TWebUnwrap<G[typeof TYPES]["output"]>>,
): TResolver {
  return fn(path, resolver as unknown as TFnResolver<G>);
}
