import { resolve } from "@std/path";
import { createBuiltins } from "../../../src/server/mod.ts";
import { parseFromFile } from "../../../src/server/filesystem.ts";
import { standardBuiltins } from "../../../src/standard/codecs.ts";
import type { Graph } from "../schema.ts";

const SCHEMA_PATH = resolve("./examples/pokedex/schema.ts");

/**
 * Parse the pokedex schema with the standard builtin preset registered
 * explicitly: `QueryResult`, `MutationResult`, `StreamResult`, `Date`,
 * `BigInt`, `URL`, `RegExp` and the eight `Temporal.*` types with
 * validation-only schemas. Builtins are validation-only; value encoding is
 * handled by the standard codec derived by `handleStandard`.
 * Core `parseFromFile` does not auto-inject transport builtins, so the
 * standard preset's builtins are registered with `createBuiltins`.
 */
export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...standardBuiltins }),
});
