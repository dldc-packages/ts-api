import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "@std/assert";
import { serializeApiTree } from "typed-graph-protocol/schema";
import type { ApiEndpoint, ApiNamespace, ApiTypeDeclaration } from "typed-graph-protocol";
import { createBuiltins, extractApi, getStructure, parse, tgpBuiltins } from "@dldc/ts-api";

const source = `
export interface Item {
  name: string;
  count: number;
}

export interface Nested {
  ping: (value: string) => string;
  pong: () => number;
}

export interface Graph {
  /**
   * Fetch an item.
   * @endpoint query
   */
  fetch: (id: string) => Item;
  /** @endpoint mutation */
  rename: (id: string, name: string) => Item | null;
  /**
   * Stream changes
   * @endpoint stream
   */
  watch: (topic?: string) => string;
  /** Plain query without a tag */
  defaulted: () => Item[];
  /** @endpoint query */
  nested: Nested;
}
`;

function property(graph: ReturnType<typeof parse>, typeName: string, propertyName: string) {
  const root = getStructure(graph);
  const type = root.types.find((t) => t.name === typeName);
  if (!type || type.kind !== "interface") {
    throw new Error(`missing interface ${typeName}`);
  }
  const prop = type.properties.find((p) => p.name === propertyName);
  if (!prop) {
    throw new Error(`missing property ${propertyName}`);
  }
  return prop;
}

test("endpoint tags: query, mutation and stream metadata with stripped comments", () => {
  const graph = parse(source);
  const fetchProp = property(graph, "Graph", "fetch");
  assertEquals(fetchProp.comment, "Fetch an item.");
  assertEquals(fetchProp.structure.kind, "function");
  if (fetchProp.structure.kind !== "function") throw new Error("expected function");
  assertEquals(fetchProp.structure.type, "query");

  const renameProp = property(graph, "Graph", "rename");
  assertEquals(renameProp.comment, undefined);
  assertEquals(renameProp.structure.kind, "function");
  if (renameProp.structure.kind !== "function") throw new Error("expected function");
  assertEquals(renameProp.structure.type, "mutation");

  const watchProp = property(graph, "Graph", "watch");
  assertEquals(watchProp.comment, "Stream changes");
  assertEquals(watchProp.structure.kind, "function");
  if (watchProp.structure.kind !== "function") throw new Error("expected function");
  assertEquals(watchProp.structure.type, "stream");

  const defaultProp = property(graph, "Graph", "defaulted");
  assertEquals(defaultProp.comment, "Plain query without a tag");
  assertEquals(defaultProp.structure.kind, "function");
  if (defaultProp.structure.kind !== "function") throw new Error("expected function");
  assertEquals(defaultProp.structure.type, "query");

  const nested = property(graph, "Nested", "ping");
  assertEquals(nested.structure.kind, "function");
  if (nested.structure.kind !== "function") throw new Error("expected function");
  assertEquals(nested.structure.type, "query");
});

test("endpoint tags: invalid or conflicting values fail with clear errors", () => {
  assertThrows(
    () =>
      parse(`
      interface Graph {
        /** @endpoint bogus */
        bad: () => string;
      }
    `),
    Error,
    'Invalid @endpoint tag on property "root.Graph.bad": expected "query", "mutation" or "stream", received "bogus"',
  );
  assertThrows(
    () =>
      parse(`
      interface Graph {
        /** @endpoint */
        missing: () => string;
      }
    `),
    Error,
    'Invalid @endpoint tag on property "root.Graph.missing": expected "query", "mutation" or "stream"',
  );
  assertThrows(
    () =>
      parse(`
      interface Graph {
        /**
         * @endpoint query
         * @endpoint stream
         */
        conflict: () => string;
      }
    `),
    Error,
    'Conflicting @endpoint tags on property "root.Graph.conflict": "query" and "stream"',
  );
});

test("extractApi: produces TGP ApiTree nodes without path and with endpoint type", () => {
  const graph = parse(source);
  const api = extractApi(graph, ["Graph"]);
  const entry = api.entries[0];
  assertEquals("path" in entry, false);
  assertEquals(entry.name, "Graph");

  const find = (children: ApiNamespace["children"], name: string): ApiEndpoint => {
    const node = children.find((child) => child.name === name);
    if (!node || node.kind !== "endpoint") {
      throw new Error(`missing endpoint ${name}`);
    }
    return node;
  };

  const fetch = find(entry.children, "fetch");
  assertEquals(fetch.type, "query");
  assertEquals("path" in fetch, false);
  assertEquals(fetch.comment, "Fetch an item.");
  assertEquals(find(entry.children, "rename").type, "mutation");
  assertEquals(find(entry.children, "watch").type, "stream");
  assertEquals(find(entry.children, "defaulted").type, "query");
  assertEquals(find(entry.children, "defaulted").comment, "Plain query without a tag");

  const nestedNode = entry.children.find((child) => child.name === "nested");
  if (!nestedNode || nestedNode.kind !== "namespace") {
    throw new Error("missing nested namespace");
  }
  assertEquals("path" in nestedNode, false);
  assertEquals(find(nestedNode.children, "ping").type, "query");
  assertEquals(find(nestedNode.children, "pong").type, "query");
});

test("extractApi: accepts hyphens and tildes in namespace and endpoint names", () => {
  const graph = parse(`
    interface Graph {
      "my-ns~1": {
        "fetch-item": () => string;
      };
    }
  `);
  const api = extractApi(graph, ["Graph"]);
  const namespace = api.entries[0].children[0];
  if (namespace.kind !== "namespace") throw new Error("expected namespace");
  assertEquals(namespace.name, "my-ns~1");
  const endpoint = namespace.children[0];
  if (endpoint.kind !== "endpoint") throw new Error("expected endpoint");
  assertEquals(endpoint.name, "fetch-item");
});

test("extractApi: rejects reserved characters in endpoint names", () => {
  for (const name of ["bad`name", "bad^name", "bad/name", "bad name", "bad%name"]) {
    const graph = parse(`
      interface Graph {
        ${JSON.stringify(name)}: () => string;
      }
    `);
    assertThrows(
      () => extractApi(graph, ["Graph"]),
      Error,
      `Invalid TGP endpoint name ${JSON.stringify(name)}`,
    );
  }
});

test("extractApi: rejects names outside the TGP naming rules", () => {
  const graph = parse(`
    interface Graph {
      "bad.name": () => string;
    }
  `);
  assertThrows(() => extractApi(graph, ["Graph"]), Error, 'Invalid TGP endpoint name "bad.name"');
});

test("serializeApiTree: TGP output parses back and round-trips the extracted ApiTree", () => {
  const builtins = createBuiltins({ ...tgpBuiltins });
  const graph = parse(source, { builtins });
  const api = extractApi(graph, ["Graph"]);
  const serialized = serializeApiTree(api);
  assertEquals(serialized.includes("@entry"), true);
  assertEquals(serialized.includes("@endpoint query"), true);
  assertEquals(serialized.includes("@endpoint mutation"), true);
  assertEquals(serialized.includes("@endpoint stream"), true);

  const reparsed = parse(serialized, { builtins });
  assertEquals(getStructure(reparsed).entries, ["Graph"]);
  const reextracted = extractApi(reparsed);
  assertEquals(reextracted, api);

  const types = reextracted.types as ApiTypeDeclaration[];
  assertEquals(
    types.map((t) => t.name),
    ["Graph", "Item", "Nested"],
  );
});

test("serializeApiTree: round-trips an alias namespace property", () => {
  const graph = parse(`
    export type NestedAlias = {
      ping: () => string;
    };
    export interface Graph {
      nested: NestedAlias;
    }
  `);
  const api = extractApi(graph, ["Graph"]);
  const regenerated = serializeApiTree(api);
  const roundTripped = extractApi(parse(regenerated), ["Graph"]);
  assertEquals(roundTripped, api);
});

test("serializeApiTree: handles comments, generics, arrays, unions and nullable types", () => {
  const builtins = createBuiltins({ ...tgpBuiltins });
  const richSource = `
    export type Status = "ok" | "error";

    export interface Box<T> {
      value: T;
    }

    export interface Graph {
      /**
       * List boxes.
       * @endpoint query
       */
      list: (ids: string[]) => Box<string>[];
      /**
       * Resolve.
       * @endpoint mutation
       */
      resolve: (id: string, status: Status) => Box<string> | null;
      /**
       * Events.
       * @endpoint stream
       */
      events: () => { at: Date; status: Status };
    }
  `;
  const api = extractApi(parse(richSource, { builtins }), ["Graph"]);
  const regenerated = serializeApiTree(api);
  const roundTripped = extractApi(parse(regenerated, { builtins }), ["Graph"]);
  assertEquals(roundTripped, api);
});
