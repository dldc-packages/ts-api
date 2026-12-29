import { readSchemaFile } from "../../src/server/filesystem.ts";

export function loadSchema(path: string): string {
  return readSchemaFile(path);
}
