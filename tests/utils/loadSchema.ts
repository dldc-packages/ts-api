import { readSchemaFile } from "../../src/core/filesystem.ts";

export function loadSchema(path: string): string {
  return readSchemaFile(path);
}
