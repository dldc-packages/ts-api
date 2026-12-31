import * as v from "valibot";
import type { TQueryRequest } from "typed-graph-protocol/client";
import { compose } from "./compose.ts";
import { GET, REF, ROOT, STRUCTURE } from "./constants.ts";
import { ApiContext } from "./context.ts";
import {
  createArgsValidationFailed,
  createInvalidEntry,
  createInvalidResolvedValue,
} from "./erreur.ts";
import type { TGraphBaseAny } from "./graph.ts";
import type { TResolver } from "./resolver.ts";
import { createSchemaContext, getStructureSchema } from "./schema.ts";
import type { TMiddleware } from "./types.ts";

export type TExtendsContext = (ctx: ApiContext) => ApiContext | Promise<ApiContext>;

export interface TEngine {
  graph: TGraphBaseAny;
  entries: string[];
  run: (query: TQueryRequest, extendsCtx?: TExtendsContext) => Promise<unknown>;
  runIterable: (query: TQueryRequest, extendsCtx?: TExtendsContext) => AsyncIterable<unknown>;
}

export interface TEngineOptions {
  graph: TGraphBaseAny;
  resolvers: TResolver[];
  entries?: string[];
  validateOutput?: boolean;
}

export function createEngine({
  graph,
  resolvers,
  entries,
  validateOutput = true,
}: TEngineOptions): TEngine {
  const rootStructure = graph[ROOT];
  if (entries === undefined && rootStructure.entries.length === 0) {
    throw new Error(
      "No entries found in schema: mark top-level namespaces with @entry or pass entries explicitly",
    );
  }
  const engineEntries = entries ?? rootStructure.entries;
  const schemaContext = createSchemaContext(rootStructure);
  const resolverMap = buildResolverMap(resolvers);

  return {
    graph,
    entries: engineEntries,
    run,
    runIterable,
  };

  async function prepare(
    query: TQueryRequest,
    extendsCtx?: TExtendsContext,
  ): Promise<{
    queriedNode: TGraphBaseAny;
    current: TGraphBaseAny;
    execute: () => Promise<unknown>;
  }> {
    if (typeof query !== "object" || query === null) {
      throw new Error("Query must be an object with path and args");
    }
    const { path, args } = query;

    if (!Array.isArray(path) || path.length === 0) {
      throw new Error("Query path must be a non-empty array");
    }
    if (typeof path[0] !== "string") {
      throw new Error("Query path must start with a string");
    }
    if (!engineEntries.includes(path[0])) {
      throw createInvalidEntry(graph, engineEntries, path[0]);
    }
    if (!Array.isArray(args)) {
      throw new Error("Query args must be an array");
    }

    const collected: TMiddleware[] = [];

    const resolveNode = (node: TGraphBaseAny): TGraphBaseAny => {
      let result = node;
      for (let i = 0; i < 20; i++) {
        const kind = result[STRUCTURE].kind;
        if (kind !== "ref" && kind !== "alias") {
          return result;
        }
        const resolved = result[GET](REF);
        const resolvers = resolverMap.get(resolved[STRUCTURE].key);
        if (resolvers) {
          collected.push(...resolvers);
        }
        result = resolved;
      }
      throw new Error("Too many levels of ref/alias resolution");
    };

    let current = graph;
    let queriedNode = current;
    {
      const resolvers = resolverMap.get(current[STRUCTURE].key);
      if (resolvers) {
        collected.push(...resolvers);
      }
      current = resolveNode(current);
    }

    for (let i = 0; i < path.length; i++) {
      const prop = path[i];
      if (typeof prop !== "string") {
        throw new Error(`Query path element at index ${i} must be a string`);
      }
      current = current[GET](prop);
      queriedNode = current;
      const ownKey = current[STRUCTURE].key;
      current = resolveNode(current);
      const resolvers = resolverMap.get(ownKey);
      if (resolvers) {
        collected.push(...resolvers);
      }
    }

    const fnStructure = current[STRUCTURE];
    if (fnStructure.kind !== "function") {
      throw new Error(
        `Query must target a function, got: ${fnStructure.kind} at ${queriedNode[STRUCTURE].key}`,
      );
    }

    const argsGraph = current[GET]("arguments");
    const argsSchema = getStructureSchema(schemaContext, argsGraph);
    const argsParse = v.safeParse(argsSchema, args);
    if (argsParse.success === false) {
      throw createArgsValidationFailed(queriedNode, argsParse.issues);
    }
    const validatedArgs = argsParse.output;

    const mid = compose(...collected);
    const ctx = ApiContext.create(graph, validatedArgs);
    const extendedCtx = extendsCtx ? await extendsCtx(ctx) : ctx;
    return {
      queriedNode,
      current,
      execute: () => Promise.resolve(mid(extendedCtx, () => Promise.resolve(undefined))),
    };
  }

  async function run(query: TQueryRequest, extendsCtx?: TExtendsContext): Promise<unknown> {
    const { queriedNode, current, execute } = await prepare(query, extendsCtx);
    const result = await execute();

    if (validateOutput === false) {
      return result;
    }

    const returnGraph = current[GET]("return");
    const returnSchema = getStructureSchema(schemaContext, returnGraph);
    const returnParse = v.safeParse(returnSchema, result);
    if (returnParse.success === false) {
      throw createInvalidResolvedValue(queriedNode, result, "valid value");
    }

    return returnParse.output;
  }

  async function* runIterable(
    query: TQueryRequest,
    extendsCtx?: TExtendsContext,
  ): AsyncIterable<unknown> {
    const { queriedNode, current, execute } = await prepare(query, extendsCtx);
    const result = await execute();

    if (isAsyncIterable(result)) {
      if (validateOutput === false) {
        yield* result;
        return;
      }
      const returnGraph = current[GET]("return");
      const returnSchema = getStructureSchema(schemaContext, returnGraph);
      for await (const item of result) {
        const itemParse = v.safeParse(returnSchema, item);
        if (itemParse.success === false) {
          throw createInvalidResolvedValue(queriedNode, item, "valid value");
        }
        yield itemParse.output;
      }
      return;
    }

    if (validateOutput === false) {
      yield result;
      return;
    }

    const returnGraph = current[GET]("return");
    const returnSchema = getStructureSchema(schemaContext, returnGraph);
    const returnParse = v.safeParse(returnSchema, result);
    if (returnParse.success === false) {
      throw createInvalidResolvedValue(queriedNode, result, "valid value");
    }
    yield returnParse.output;
  }
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

function buildResolverMap(resolvers: TResolver[]): Map<string, TMiddleware[]> {
  const map = new Map<string, TMiddleware[]>();
  for (const { path: graph, middlewares } of resolvers) {
    const key = graph[STRUCTURE].key;
    const existing = map.get(key);
    if (existing) {
      existing.push(...middlewares);
    } else {
      map.set(key, [...middlewares]);
    }
  }
  return map;
}
