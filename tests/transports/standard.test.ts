import { test } from "vite-plus/test";
import { createStandardClient, fetchDiscovery } from "@dldc/ts-api/transports/standard/client";
import { superjsonCodec } from "@dldc/ts-api/transports/standard/codecs";
import { handleStandard } from "@dldc/ts-api/transports/standard/server";
import { STANDARD_PROTOCOL_VERSION } from "@dldc/ts-api/transports/standard/types";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import {
  mutationResolver,
  queryResolver,
  streamResolver,
} from "@dldc/ts-api/transports/web/resolvers";
import type { QueryResult } from "@dldc/ts-api/transports/web/types";
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { resolve } from "@std/path";
import { createBuiltins, createEngine, parse, type TEngine } from "../../src/server/mod.ts";
import { loadSchema } from "../utils/loadSchema.ts";
import { serve } from "../utils/serve.ts";
import type { WebTypes } from "./web.types.ts";

const graph = parse<WebTypes>(loadSchema(resolve("./tests/transports/web.ts")), {
  builtins: createBuiltins({ ...webBuiltins }),
});

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    queryResolver(graph.Graph.aQuery, (_ctx, [foo, bar]) => ({
      todoName: foo,
      done: bar > 0,
    })),
    queryResolver(graph.Graph.longQuery, (_ctx, [a, b, c]) => `${a}|${b}|${c}`),
    mutationResolver(graph.Graph.aMutation, (_ctx, [id]) => id === "keep"),
    streamResolver(graph.Graph.aStream, (_ctx, [topic]) =>
      (async function* () {
        for (let i = 0; i < 3; i++) {
          yield i + topic.length;
        }
      })(),
    ),
  ],
});

interface TestServer {
  base: string;
  shutdown: () => Promise<void>;
}

async function startStandardServer(
  options: Parameters<typeof handleStandard>[2] = { basePath: "/api" },
  eng: TEngine = engine,
): Promise<TestServer> {
  const server = await serve((request) => handleStandard(eng, request, options));
  return {
    base: `http://127.0.0.1:${server.port}/api`,
    shutdown: () => server.shutdown(),
  };
}

test("standard: GET baseUrl returns the discovery document", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const response = await fetch(base);
    assertEquals(response.status, 200);
    assertStringIncludes(response.headers.get("content-type") ?? "", "application/json");
    const discovery = await response.json();
    assertEquals(discovery.protocolVersion, STANDARD_PROTOCOL_VERSION);
    assertEquals(discovery.codec, "json");
    assertEquals(discovery.api.entries[0].name, "Graph");
    assertEquals(discovery.api.entries[0].path, ["Graph"]);

    const aQuery = discovery.api.entries[0].children.find(
      (node: { name: string }) => node.name === "aQuery",
    );
    assertEquals(aQuery.returns, {
      kind: "builtin",
      name: "QueryResult",
      params: [{ kind: "ref", name: "Todo", params: [] }],
    });

    const fetched = await fetchDiscovery(base);
    assertEquals(fetched, discovery);
  } finally {
    await shutdown();
  }
});

test("standard: GET baseUrl with a trailing slash returns the discovery document", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const response = await fetch(`${base}/`);
    assertEquals(response.status, 200);
    const discovery = await response.json();
    assertEquals(discovery.protocolVersion, STANDARD_PROTOCOL_VERSION);
  } finally {
    await shutdown();
  }
});

test("standard: discovery works at the root when no basePath is configured", async () => {
  const server = await serve((request) => handleStandard(engine, request));
  try {
    const response = await fetch(server.baseUrl);
    assertEquals(response.status, 200);
    const discovery = await response.json();
    assertEquals(discovery.protocolVersion, STANDARD_PROTOCOL_VERSION);
  } finally {
    await server.shutdown();
  }
});

test("standard: non-GET on baseUrl is rejected with 405", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const response = await fetch(base, { method: "POST", body: "[]" });
    assertEquals(response.status, 405);
    assertEquals(response.headers.get("allow"), "GET");
  } finally {
    await shutdown();
  }
});

test("standard: client executes query, mutation and stream endpoints", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const client = await createStandardClient(base);
    assertEquals(client.discovery.protocolVersion, STANDARD_PROTOCOL_VERSION);

    assertEquals(await client.exec(["Graph", "aQuery"], ["foo", 123]), {
      todoName: "foo",
      done: true,
    });
    assertEquals(await client.exec(["Graph", "aMutation"], ["keep"]), true);

    const values: number[] = [];
    for await (const value of client.stream<number>(["Graph", "aStream"], ["ab"])) {
      values.push(value);
    }
    assertEquals(values, [2, 3, 4]);

    const err = await assertRejects(() => client.exec(["Graph", "aStream"], ["ab"]));
    assertStringIncludes((err as Error).message, "is a stream");
  } finally {
    await shutdown();
  }
});

test("standard: discovery document stays plain JSON while calls use superjson", async () => {
  interface DateGraph {
    now: () => QueryResult<Date>;
    echo: (date: Date) => QueryResult<Date>;
  }
  const dateGraph = parse<{ Graph: DateGraph }>(
    `
    import type { QueryResult } from "@dldc/ts-api/transports/web/types";
    export interface Graph {
      now: () => QueryResult<Date>;
      echo: (date: Date) => QueryResult<Date>;
    }
  `,
    { builtins: createBuiltins({ ...webBuiltins }) },
  );
  const dateEngine = createEngine({
    graph: dateGraph,
    entries: ["Graph"],
    resolvers: [
      queryResolver(dateGraph.Graph.now, () => new Date("2024-01-15T00:00:00.000Z")),
      queryResolver(dateGraph.Graph.echo, (_ctx, [date]) => date),
    ],
  });
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api", codec: superjsonCodec },
    dateEngine,
  );
  try {
    const response = await fetch(base);
    const text = await response.text();
    const discovery = JSON.parse(text);
    assertEquals(response.status, 200);
    assertEquals(discovery.protocolVersion, STANDARD_PROTOCOL_VERSION);
    assertEquals(discovery.codec, "superjson");
    // The handshake itself must not be superjson-wrapped.
    assertEquals(discovery.json, undefined);
    assertEquals(discovery.api.entries[0].name, "Graph");

    const client = await createStandardClient(base);
    const now = await client.exec<Date>(["Graph", "now"]);
    assertEquals(now instanceof Date, true);
    assertEquals(now.toISOString(), "2024-01-15T00:00:00.000Z");

    const input = new Date("2025-02-03T04:05:06.000Z");
    const echoed = await client.exec<Date>(["Graph", "echo"], [input]);
    assertEquals(echoed instanceof Date, true);
    assertEquals(echoed.toISOString(), input.toISOString());
  } finally {
    await shutdown();
  }
});

test("standard: client rejects unsupported codecs and protocol versions", async () => {
  const unsupportedCodec = await serve(() =>
    Response.json({
      protocolVersion: STANDARD_PROTOCOL_VERSION,
      codec: "custom-unknown",
      api: { entries: [], types: [] },
    }),
  );
  try {
    const err = await assertRejects(() => createStandardClient(unsupportedCodec.baseUrl));
    assertStringIncludes((err as Error).message, 'Unsupported codec "custom-unknown"');
  } finally {
    await unsupportedCodec.shutdown();
  }

  const unsupportedVersion = await serve(() =>
    Response.json({
      protocolVersion: STANDARD_PROTOCOL_VERSION + 1,
      codec: "json",
      api: { entries: [], types: [] },
    }),
  );
  try {
    const err = await assertRejects(() => fetchDiscovery(unsupportedVersion.baseUrl));
    assertStringIncludes((err as Error).message, "Unsupported standard protocol version");
  } finally {
    await unsupportedVersion.shutdown();
  }
});

test("standard: client supports a custom codec advertised by name", async () => {
  const wrappedCodec = {
    name: "wrapped",
    encode: (value: unknown) => ({ wrapped: value }),
    decode: (value: unknown) => (value as { wrapped?: unknown }).wrapped,
  };
  const { base, shutdown } = await startStandardServer({
    basePath: "/api",
    codec: wrappedCodec,
  });
  try {
    const err = await assertRejects(() => createStandardClient(base));
    assertStringIncludes((err as Error).message, 'Unsupported codec "wrapped"');

    const client = await createStandardClient(base, {
      codecs: { wrapped: wrappedCodec },
    });
    assertEquals(await client.exec(["Graph", "aQuery"], ["foo", 1]), {
      todoName: "foo",
      done: true,
    });
  } finally {
    await shutdown();
  }
});
