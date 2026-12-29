import { readSchemaFile } from "../../src/core/server/filesystem.ts";

export function loadSchema(path: string): string {
  return readSchemaFile(path);
}
