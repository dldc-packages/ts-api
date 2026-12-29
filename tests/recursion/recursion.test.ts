import { test } from "vite-plus/test";
import { assertThrows } from "@std/assert";
import { createEngine, fn, parse } from "../../src/core/server/mod.ts";

test("recursion is rejected at parse time (fail fast)", () => {
  assertThrows(
    () =>
      parse(`
      interface Node { next?: Node }
      interface Graph { n: () => Node }
    `),
    Error,
    'Recursive type detected at "root.Node"',
  );

  assertThrows(
    () =>
      parse(`
      interface Group { users: User[] }
      interface User { group: Group }
      interface Graph { u: () => User; g: () => Group }
    `),
    Error,
    'Recursive type detected at "root.User"',
  );

  assertThrows(
    () =>
      parse(`
      interface Tree<T> { children: Tree<T>[] }
      interface Graph { t: () => Tree<string> }
    `),
    Error,
    'Recursive type detected at "root.Tree"',
  );
});

test("finite nested generics are not flagged as recursion at parse", () => {
  parse(`
    interface Page<T> { items: T[]; total: number }
    interface Todo { name: string }
    interface Graph { nested: () => Page<Page<Todo>>; nested2: () => Page<Page<Page<Todo>>> }
  `);
});

test("types reused across independent branches are not recursion", () => {
  parse(`
    interface Shared { value: string }
    type Admin<T> = T;
    interface Graph {
      a: () => Shared;
      b: (x: Shared) => number;
      c: () => { left: Shared; right: Shared };
      users: { create: () => null; admin: Admin<{ delete: () => null }> };
      files: { admin: Admin<() => null>; rename: () => null };
    }
  `);
});

test("recursive data types are rejected even when only used by introspection", () => {
  assertThrows(
    () =>
      parse(`
      interface Node { next?: Node }
    `),
    Error,
    "Recursive type detected",
  );
});

test("a non-recursive schema still parses and runs", async () => {
  interface Todo {
    name: string;
  }
  interface Graph {
    todos: () => Todo[];
  }
  const graph = parse<{ Graph: Graph }>(`
    interface Todo { name: string }
    interface Graph { todos: () => Todo[] }
  `);
  const engine = createEngine({
    graph,
    entries: ["Graph"],
    resolvers: [fn(graph.Graph.todos, () => [{ name: "a" }])],
  });
  const res = await engine.run({ path: ["Graph", "todos"], args: [] });
  if (JSON.stringify(res) !== JSON.stringify([{ name: "a" }])) {
    throw new Error("unexpected result");
  }
});
