import { expect, test } from "vite-plus/test";
import { assertEquals, assertRejects } from "@std/assert";
import { resolve } from "@std/path";
import * as v from "valibot";
import { query, queryToObject } from "../../src/core/client/mod.ts";
import {
  builtin,
  createBuiltins,
  createEngine,
  fn,
  parse,
  ROOT,
} from "../../src/core/server/mod.ts";
import { loadSchema } from "../utils/loadSchema.ts";
import type { Page } from "./builtins.ts";
import type { Graph } from "./graph.ts";

interface AllTypes {
  Graph: Graph;
}

const seenParamTypes: string[][] = [];
const paramCounts: number[] = [];

const builtins = createBuiltins({
  Page: builtin<Page<any>>({
    getSchema: (params) => {
      paramCounts.push(params.length);
      seenParamTypes.push(params.map((p) => (p as { type?: string }).type ?? "?"));
      const [itemSchema] = params;
      return v.object({
        items: itemSchema ? v.array(itemSchema) : v.unknown(),
        cursor: v.string(),
      });
    },
  }),
});

const graph = parse<AllTypes>(loadSchema(resolve("./tests/builtins-generic/graph.ts")), {
  builtins,
});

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

test("getSchema receives the schema of the generic param (output)", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.todos, () => ({
      cursor: "c1",
      items: [{ title: "Buy milk", done: false }],
    })),
  ]);

  const q = client.Graph.todos();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    cursor: "c1",
    items: [{ title: "Buy milk", done: false }],
  });

  assertEquals(paramCounts, [1]);
  assertEquals(seenParamTypes, [["strict_object"]]);
});

test("generic builtin output is validated against its param schema", async () => {
  const e = engine([
    fn(
      graph.Graph.todos,
      () =>
        ({
          cursor: "c1",
          items: [{ title: "Buy milk" }],
        }) as any,
    ),
  ]);

  const q = client.Graph.todos();
  const { path, args } = queryToObject(q);
  const err = await assertRejects(() => e.run({ path, args }));
  assertEquals(
    (err as Error).message.startsWith("Invalid resolved value for root.Graph.todos"),
    true,
  );
});

test("getSchema receives the schema of the generic param (input)", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([fn(graph.Graph.pageOfStrings, (_ctx, [page]) => page.items.length)]);

  const q = client.Graph.pageOfStrings({
    cursor: "c2",
    items: ["a", "b", "c"],
  });
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, 3);

  assertEquals(paramCounts, [1]);
  assertEquals(seenParamTypes, [["string"]]);
});

test("generic builtin input is validated against its param schema", async () => {
  const e = engine([fn(graph.Graph.pageOfStrings, (_ctx, [page]) => page.items.length)]);

  const q = client.Graph.pageOfStrings({ cursor: "c2", items: ["a", 42] } as any);
  const { path, args } = queryToObject(q);
  const err = await assertRejects(() => e.run({ path, args }));
  assertEquals((err as Error).message, "Invalid arguments passed to root.Graph.pageOfStrings");
});

test("nested generic builtin", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.nested, () => ({
      cursor: "c3",
      items: [{ cursor: "inner", items: [1, 2, 3] }],
    })),
  ]);

  const q = client.Graph.nested();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    cursor: "c3",
    items: [{ cursor: "inner", items: [1, 2, 3] }],
  });

  assertEquals(paramCounts, [1, 1]);
  assertEquals(seenParamTypes, [["number"], ["object"]]);
});

test("generic builtin param can be another generic declared type", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.pageOfMaybeTodo, () => ({
      cursor: "c4",
      items: [null, { title: "x", done: true }],
    })),
  ]);

  const q = client.Graph.pageOfMaybeTodo();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    cursor: "c4",
    items: [null, { title: "x", done: true }],
  });

  assertEquals(paramCounts, [1]);
  assertEquals(seenParamTypes, [["nullable"]]);
});

test("builtin getSchema enforces the number of type arguments", async () => {
  const g = parse(
    `
    interface Graph {
      bad: () => Page;
    }
  `,
    {
      builtins: createBuiltins({
        Page: builtin<Page<any>>({
          getSchema: (params) => {
            if (params.length !== 1) {
              throw new Error(
                `Invalid type arguments: Page expects exactly 1 type argument, got ${params.length}`,
              );
            }
            return v.object({
              items: v.array(params[0]),
              cursor: v.string(),
            });
          },
        }),
      }),
    },
  );
  const engine = createEngine({
    graph: g as any,
    entries: ["Graph"],
    resolvers: [],
  });
  const err = await assertRejects(() => engine.run({ path: ["Graph", "bad"], args: [] }));
  assertEquals(
    (err as Error).message,
    "Invalid type arguments: Page expects exactly 1 type argument, got 0",
  );
});

test("nested declared generic (Box<Box<Todo>>)", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.nestedBox, () => ({
      label: "l1",
      value: { label: "l2", value: { title: "Buy milk", done: false } },
    })),
  ]);

  const q = client.Graph.nestedBox();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    label: "l1",
    value: { label: "l2", value: { title: "Buy milk", done: false } },
  });

  assertEquals(paramCounts, []);
});

test("mixed: generic builtin nested in a declared generic", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.boxOfPage, () => ({
      label: "outer",
      value: { cursor: "c1", items: [{ title: "Buy milk", done: false }] },
    })),
  ]);

  const q = client.Graph.boxOfPage();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    label: "outer",
    value: { cursor: "c1", items: [{ title: "Buy milk", done: false }] },
  });

  assertEquals(paramCounts, [1]);
  assertEquals(seenParamTypes, [["strict_object"]]);
});

test("mixed: declared generic nested in a generic builtin", async () => {
  seenParamTypes.length = 0;
  paramCounts.length = 0;
  const e = engine([
    fn(graph.Graph.pageOfBoxedTodo, () => ({
      cursor: "c2",
      items: [{ label: "a", value: { title: "Buy milk", done: true } }],
    })),
  ]);

  const q = client.Graph.pageOfBoxedTodo();
  const { path, args } = queryToObject(q);
  const res = await e.run({ path, args });
  assertEquals(res, {
    cursor: "c2",
    items: [{ label: "a", value: { title: "Buy milk", done: true } }],
  });

  assertEquals(paramCounts, [1]);
  assertEquals(seenParamTypes, [["strict_object"]]);
});

test("mixed output is validated deeply through the builtin schema", async () => {
  const e = engine([
    fn(
      graph.Graph.boxOfPage,
      () =>
        ({
          label: "outer",
          value: {
            cursor: "c3",
            items: [{ title: "Buy milk", done: "yes" }],
          },
        }) as any,
    ),
  ]);

  const q = client.Graph.boxOfPage();
  const { path, args } = queryToObject(q);
  const err = await assertRejects(() => e.run({ path, args }));
  assertEquals(
    (err as Error).message.startsWith("Invalid resolved value for root.Graph.boxOfPage"),
    true,
  );
});
