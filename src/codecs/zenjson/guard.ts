import { createCodecError } from "./errors.ts";

export const DEFAULT_MAX_DEPTH = 128;
export const DEFAULT_MAX_NODES = 100_000;

export interface TGuardLimits {
  readonly maxDepth: number;
  readonly maxNodes: number;
}

const IDENTIFIER_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function formatPropertyPath(parent: string, key: string): string {
  return IDENTIFIER_KEY.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

function formatIndexPath(parent: string, index: number): string {
  return `${parent}[${index}]`;
}

interface TStackEntry {
  readonly value: unknown;
  readonly depth: number;
  readonly path: string;
}

/**
 * Iterative depth/node guard.
 *
 * It walks the value without recursion so pathologically deep inputs cannot
 * overflow the call stack before the codec enforces its limits. It deliberately
 * does not validate JSON-compatibility (zenjson's strict mode does that, and
 * encode inputs may contain custom values) nor throw on cycles: a shared `seen`
 * set keeps the traversal finite so cycle detection remains delegated to
 * zenjson and surfaces as a wrapped `CycleDetected` error.
 */
export function guardDepthAndNodes(value: unknown, limits: TGuardLimits): void {
  const { maxDepth, maxNodes } = limits;
  const stack: TStackEntry[] = [{ value, depth: 0, path: "$" }];
  const seen = new WeakSet<object>();
  let nodes = 0;

  while (stack.length > 0) {
    const entry = stack.pop()!;
    const { value: current, depth, path } = entry;

    nodes += 1;
    if (nodes > maxNodes) {
      throw createCodecError(`Maximum node count exceeded (${maxNodes}) at ${path}`, {
        code: "MaxNodesExceeded",
        path,
      });
    }
    if (depth > maxDepth) {
      throw createCodecError(`Maximum depth exceeded (${maxDepth}) at ${path}`, {
        code: "MaxDepthExceeded",
        path,
      });
    }

    if (current === null || (typeof current !== "object" && typeof current !== "function")) {
      continue;
    }
    const object = current as object;
    if (seen.has(object)) {
      continue;
    }
    seen.add(object);

    if (Array.isArray(current)) {
      // Push in reverse order so traversal visits items left-to-right.
      for (let index = current.length - 1; index >= 0; index -= 1) {
        stack.push({
          value: current[index],
          depth: depth + 1,
          path: formatIndexPath(path, index),
        });
      }
      continue;
    }

    const keys = Object.keys(current);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index];
      const child = (current as Record<string, unknown>)[key];
      stack.push({
        value: child,
        depth: depth + 1,
        path: formatPropertyPath(path, key),
      });
    }
  }
}

export function resolveGuardLimits(options: {
  readonly maxDepth?: number;
  readonly maxNodes?: number;
}): TGuardLimits {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw createCodecError(
      `Invalid maxDepth option: expected a non-negative integer, received ${String(maxDepth)}`,
      { code: "InvalidCodecOptions" },
    );
  }
  if (!Number.isInteger(maxNodes) || maxNodes < 0) {
    throw createCodecError(
      `Invalid maxNodes option: expected a non-negative integer, received ${String(maxNodes)}`,
      { code: "InvalidCodecOptions" },
    );
  }
  return { maxDepth, maxNodes };
}
