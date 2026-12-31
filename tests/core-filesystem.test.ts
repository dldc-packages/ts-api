import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "@std/assert";
import { resolve } from "@std/path";
import { parseFromFile, readSchemaFile } from "@dldc/ts-api/core/filesystem";
import { getStructure } from "@dldc/ts-api";
import type { BasicTypes } from "./schemas/basic.types.ts";

const schemaPath = resolve("./tests/schemas/basic.ts");

test("core/filesystem: readSchemaFile reads the schema source", () => {
  const text = readSchemaFile(schemaPath);
  assertEquals(text.includes("export interface Graph"), true);
});

test("core/filesystem: parseFromFile parses a schema file with core builtins", () => {
  const graph = parseFromFile<BasicTypes>(schemaPath);
  const structure = getStructure(graph);
  assertEquals(structure.kind, "root");
  assertEquals(
    structure.builtins.map((b) => b.name),
    ["Date"],
  );
  assertEquals(
    structure.types.map((t) => t.name),
    ["Role", "User", "Group", "Graph"],
  );
});

test("core/filesystem: parseFromFile surfaces read errors", () => {
  assertThrows(() => parseFromFile(resolve("./tests/schemas/does-not-exist.ts")));
});
