import { resolve } from "@std/path";
import { createBuiltins, tgpBuiltins } from "../../../src/index.ts";
import { parseFromFile } from "../../../src/core/filesystem.ts";
import type { Graph } from "../schema.ts";

const SCHEMA_PATH = resolve("./examples/pokedex/schema.ts");

export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...tgpBuiltins }),
});
