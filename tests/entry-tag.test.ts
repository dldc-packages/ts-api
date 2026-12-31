import { test } from "vite-plus/test";
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { createEngine, extractApi, fn, getStructure, parse } from "../src/core/mod.ts";

interface EntryTagTypes {
  Graph: { ping: () => string };
  Other: { pong: () => number };
  Untagged: { hidden: () => string };
}

const source = `
/**
 * Public API
 * @entry
 */
export interface Graph {
  ping: () => string;
}

/** @entry */
export type Other = {
  pong: () => number;
};

export interface Untagged {
  hidden: () => string;
}
`;

test("entry tag: marks top-level interface and alias entries and strips the tag", () => {
  const graph = parse<EntryTagTypes>(source);
  const root = getStructure(graph);

  assertEquals(root.entries, ["Graph", "Other"]);
  assertEquals(root.types.find((type) => type.name === "Graph")?.comment, "Public API");
  assertEquals(root.types.find((type) => type.name === "Other")?.comment, undefined);
});

test("entry tag: createEngine uses schema entries when entries is omitted", async () => {
  const graph = parse<EntryTagTypes>(source);
  const engine = createEngine({
    graph,
    resolvers: [fn(graph.Graph.ping, () => "pong"), fn(graph.Other.pong, () => 42)],
  });

  assertEquals(engine.entries, ["Graph", "Other"]);
  assertEquals(await engine.run({ path: ["Graph", "ping"], args: [] }), "pong");
  assertEquals(await engine.run({ path: ["Other", "pong"], args: [] }), 42);

  const err = await assertRejects(() => engine.run({ path: ["Untagged", "hidden"], args: [] }));
  assertEquals(
    (err as Error).message,
    `Invalid entry, all queries should start from one of ["Graph","Other"] (requested: "Untagged")`,
  );
});

test("entry tag: explicit entries still override schema entries", async () => {
  const graph = parse<EntryTagTypes>(source);
  const engine = createEngine({
    graph,
    entries: ["Untagged"],
    resolvers: [fn(graph.Untagged.hidden, () => "hidden")],
  });

  assertEquals(engine.entries, ["Untagged"]);
  assertEquals(await engine.run({ path: ["Untagged", "hidden"], args: [] }), "hidden");

  const err = await assertRejects(() => engine.run({ path: ["Graph", "ping"], args: [] }));
  assertEquals(
    (err as Error).message,
    `Invalid entry, all queries should start from "Untagged" (requested: "Graph")`,
  );
});

test("entry tag: createEngine fails clearly when entries are omitted and schema has none", () => {
  const graph = parse(`
    export interface Graph {
      ping: () => string;
    }
  `);
  assertThrows(
    () => createEngine({ graph, resolvers: [] }),
    Error,
    "No entries found in schema: mark top-level namespaces with @entry or pass entries explicitly",
  );
});

test("entry tag: invalid arguments fail at parse time", () => {
  assertThrows(
    () =>
      parse(`
        /** @entry extra */
        export interface Graph {
          ping: () => string;
        }
      `),
    Error,
    'Invalid @entry tag on type "root.Graph": expected no arguments, received "extra"',
  );
});

test("entry tag: extractApi defaults to schema entries", () => {
  const graph = parse<EntryTagTypes>(source);
  const api = extractApi(graph);

  assertEquals(
    api.entries.map((entry) => entry.name),
    ["Graph", "Other"],
  );
});
