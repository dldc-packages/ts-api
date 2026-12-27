import * as v from "valibot";
import type { TQueryRequest } from "../client/query.types.ts";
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

/**
 * An engine used to run queries against a parsed graph.
 *
 * Created by {@link createEngine}. Calling `run` validates the query's entry
 * point, arguments and return value, and dispatches to the attached resolvers.
 * Calling `runIterable` does the same but streams the result instead of
 * returning a single value.
 */
export interface TEngine {
  /** The graph the engine was created from. */
  graph: TGraphBaseAny;
  /**
   * The names of the root interfaces queries may start from (the `entries`
   * passed to {@link createEngine}).
   */
  entries: string[];
  /**
   * Executes a query against the engine.
   *
   * @param query A `{ path, args }` object (as produced by the client's
   *   `queryToObject`).
   * @param extendsCtx An optional function that can extend the context before
   *   resolvers run (e.g. to inject request-scoped data).
   * @returns The validated return value of the targeted endpoint.
   */
  run: (query: TQueryRequest, extendsCtx?: TExtendsContext) => Promise<unknown>;
  /**
   * Executes a query against the engine and returns an async iterable of values
   * instead of a single value.
   *
   * Accepts the same `{ path, args }` query (and optional `extendsCtx`) as
   * {@link run}. The query's middlewares are executed with the exact same
   * validation and resolution rules, then the result is streamed:
   *
   * - When the resolver returns an **async iterable** (e.g. an async generator
   *   or an async iterator), each yielded item is emitted lazily — and, unless
   *   `validateOutput` is `false`, validated against the endpoint's return
   *   schema one item at a time.
   * - Any other value (objects, arrays, sync generators, primitives, ...) is
   *   yielded as a single item.
   *
   * This is the server-side primitive used by streaming transports (such as
   * Server-Sent Events). It is lazy: nothing runs until the returned async
   * iterable is consumed, and the stream stops as soon as the consumer stops
   * iterating.
   *
   * @param query A `{ path, args }` object (as produced by the client's
   *   `queryToObject`).
   * @param extendsCtx An optional function that can extend the context before
   *   resolvers run (e.g. to inject request-scoped data).
   * @returns An async iterable of validated return values.
   */
  runIterable: (query: TQueryRequest, extendsCtx?: TExtendsContext) => AsyncIterable<unknown>;
}

/** Options for {@link createEngine}. */
export interface TEngineOptions {
  /** The graph returned by `parse`. */
  graph: TGraphBaseAny;
  /** The resolvers to attach to graph nodes. */
  resolvers: TResolver[];
  /**
   * The names of the root interfaces in the graph that queries may start from
   * (e.g. `["Graph"]`).
   */
  entries: string[];
  /**
   * Whether to validate the returned value of endpoints against their schema.
   *
   * Defaults to `true`. Set to `false` to skip the schema validation of
   * resolver return values (the value is returned as-is). This can improve
   * performance when the return type is already trusted.
   */
  validateOutput?: boolean;
}

/**
 * Create an engine used to run queries against a parsed graph.
 *
 * @param options See {@link TEngineOptions}.
 * @returns A {@link TEngine} exposing `run` (to execute queries), `runIterable`
 *   (to stream results) and the `graph` it was created from.
 */
export function createEngine({
  graph,
  resolvers,
  entries,
  validateOutput = true,
}: TEngineOptions): TEngine {
  const rootStructure = graph[ROOT];
  const schemaContext = createSchemaContext(rootStructure);
  const resolverMap = buildResolverMap(resolvers);

  return {
    graph,
    entries,
    run,
    runIterable,
  };

  /**
   * Resolve and validate a query up to the point where the middlewares are
   * ready to run. Shared by {@link run} (single result) and {@link runIterable}
   * (streamed result) so both use exactly the same rules.
   *
   * @returns The queried node (for error messages), the resolved function node
   *   (to build the return schema) and an executor that runs the middlewares
   *   and returns the raw resolver result.
   */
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
    if (!entries.includes(path[0])) {
      throw createInvalidEntry(graph, entries, path[0]);
    }
    if (!Array.isArray(args)) {
      throw new Error("Query args must be an array");
    }

    const collected: TMiddleware[] = [];

    // Fully resolve refs / aliases (e.g. `Admin<...>` instances) into a
    // concrete structure, collecting middlewares registered on the resolved
    // structures (like a generic `graph.Admin` guard) along the way.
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
      // `queriedNode` keeps the raw node so error messages reference the
      // user-facing path (e.g. `root.Graph.files.admin`) instead of an
      // internal resolved structure key.
      queriedNode = current;
      const ownKey = current[STRUCTURE].key;
      // Resolve before collecting so that middlewares registered on the
      // resolved structure (e.g. `graph.Admin`) wrap middlewares registered
      // on the queried node itself (e.g. the endpoint's `fn`).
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
