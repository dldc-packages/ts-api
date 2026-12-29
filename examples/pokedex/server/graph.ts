import { resolve } from "@std/path";
import { createBuiltins } from "../../../src/core/server/mod.ts";
import { parseFromFile } from "../../../src/core/server/filesystem.ts";
import { standardBuiltins } from "../../../src/standard/codecs.ts";
import type { Graph } from "../schema.ts";

const SCHEMA_PATH = resolve("./examples/pokedex/schema.ts");

export const graph = parseFromFile<{ Graph: Graph }>(SCHEMA_PATH, {
  builtins: createBuiltins({ ...standardBuiltins }),
});
