import { expect, test } from "vite-plus/test";
import { assertEquals, assertRejects } from "@std/assert";
import { resolve } from "@std/path";
import { query, queryToObject } from "../../src/core/client/mod.ts";
import { PATH, ROOT } from "../../src/core/server/constants.ts";
import { createEngine, fn, parse } from "../../src/core/server/mod.ts";
import { loadSchema } from "../utils/loadSchema.ts";
import type { Foo, Graph } from "./graph.ts";

interface AllTypes {
  Graph: Graph;
  Foo: Foo;
}

const graph = parse<AllTypes>(loadSchema(resolve("./tests/array/graph.ts")));

const client = query<AllTypes>();

function engine(resolvers: Parameters<typeof createEngine>[0]["resolvers"]) {
  return createEngine({
    graph,
    entries: ["Graph"],
    resolvers,
  });
}

test("Snapshot structure", async () => {
  expect(graph[ROOT]).toMatchSnapshot();
});

test("Array<Foo> is parsed as a native array (like Foo[])", () => {
  const ret = graph.Graph.list.return;
  assertEquals(
    ret[PATH].map((p) => `${p.key}(${p.kind})`),
    ["root.Graph.list.returns(array)"],
  );
  assertEquals(
    ret.items[PATH].map((p) => `${p.key}(${p.kind})`),
    ["root.Graph.list.returns.items(ref)"],
  );
});

const ALL = [
  { name: "Buy milk", done: false },
  { name: "Write code", done: true },
];

test("Array<Foo> as a response type", async () => {
  const e = engine([fn(graph.Graph.list, () => ALL)]);

  const q = client.Graph.list();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, ALL);
});

test("Array<Foo> response is validated against Foo", async () => {
  const e = engine([fn(graph.Graph.list, () => [{ name: "Buy milk", done: "yes" }] as any)]);

  const q = client.Graph.list();
  const { path, args } = queryToObject(q);
  const err = await assertRejects(() => e.run({ path, args }));
  assertEquals(
    (err as Error).message.startsWith("Invalid resolved value for root.Graph.list"),
    true,
  );
});

test("Array<Foo> as a request type", async () => {
  const e = engine([fn(graph.Graph.count, (_ctx, [items]) => items.length)]);

  const q = client.Graph.count([
    { name: "a", done: false },
    { name: "b", done: true },
    { name: "c", done: false },
  ]);
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, 3);
});

test("Array<Foo> request is validated against Foo", async () => {
  const e = engine([fn(graph.Graph.count, (_ctx, [items]) => items.length)]);

  const q = client.Graph.count([{ name: "a", done: "no" }] as any);
  const { path, args } = queryToObject(q);
  const err = await assertRejects(() => e.run({ path, args }));
  assertEquals((err as Error).message, "Invalid arguments passed to root.Graph.count");
});
