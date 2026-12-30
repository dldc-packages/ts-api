import { readFileSync } from "node:fs";
import { parse, type TParseOptions } from "./server/parse.ts";
import type { TTypesBase } from "../utils/types.ts";
import type { TGraphOf } from "./server/types.ts";

export function readSchemaFile(path: string): string {
  return readFileSync(path, "utf-8");
}

export function parseFromFile<Types extends TTypesBase>(
  schemaPath: string,
  options: TParseOptions = {},
): TGraphOf<Types> {
  return parse<Types>(readSchemaFile(schemaPath), options);
}
