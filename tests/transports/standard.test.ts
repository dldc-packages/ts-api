import { test } from "vite-plus/test";
import { Temporal } from "temporal-polyfill";
import { jsonCodec } from "@dldc/ts-api/codecs/json";
import { createStandardClient, fetchDiscovery } from "@dldc/ts-api/transports/standard/client";
import {
  CodecError,
  createStandardCodec,
  dateWire,
  defineWireType,
  standardCodec,
  standardCodecs,
  type TWireType,
} from "@dldc/ts-api/transports/standard/codecs";
import { createStandardDiscovery, handleStandard } from "@dldc/ts-api/transports/standard/server";
import { STANDARD_PROTOCOL_VERSION } from "@dldc/ts-api/transports/standard/types";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import { TransportError } from "@dldc/ts-api/transports/web/client";
import {
  mutationResolver,
  queryResolver,
  streamResolver,
} from "@dldc/ts-api/transports/web/resolvers";
import type { MutationResult, QueryResult, StreamResult } from "@dldc/ts-api/transports/web/types";
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { resolve } from "@std/path";
import * as v from "valibot";
import {
  builtin,
  createBuiltins,
  createEngine,
  parse,
  type TEngine,
} from "../../src/server/mod.ts";
import { loadSchema } from "../utils/loadSchema.ts";
import { serve } from "../utils/serve.ts";
import type { WebTypes } from "./web.types.ts";

// ---------------------------------------------------------------------------
// Shared graph, engine and server helpers
// ---------------------------------------------------------------------------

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
  onRequest?: (request: Request) => void,
): Promise<TestServer> {
  const server = await serve((request) => {
    onRequest?.(request);
    return handleStandard(eng, request, options);
  });
  return {
    base: `http://127.0.0.1:${server.port}/api`,
    shutdown: () => server.shutdown(),
  };
}

async function startDocServer(doc: unknown): Promise<TestServer> {
  const server = await serve(() => Response.json(doc as object));
  return {
    base: `http://127.0.0.1:${server.port}/api`,
    shutdown: () => server.shutdown(),
  };
}

function emptyApi() {
  return { entries: [], types: [] };
}

function baseDiscovery(overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: "web",
    wireTypes: [] as string[] | null,
    builtins: [] as string[],
    markers: {
      QueryResult: "query",
      MutationResult: "mutation",
      StreamResult: "stream",
    } as Record<string, "query" | "mutation" | "stream">,
    api: emptyApi(),
    ...overrides,
  };
}

async function withoutGlobalTemporal<T>(fn: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
  try {
    delete (globalThis as { Temporal?: unknown }).Temporal;
    assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
    return await fn();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "Temporal", descriptor);
    } else {
      delete (globalThis as { Temporal?: unknown }).Temporal;
    }
  }
}

// Rich graph: every standard web wire type is reachable from the API.
interface RichPayload {
  date: Date;
  plainDate: Temporal.PlainDate;
  instant: Temporal.Instant;
  count: bigint;
  url: URL;
  pattern: RegExp;
  negZero: number;
  note?: string;
}

interface RichGraph {
  echo: (value: RichPayload) => QueryResult<RichPayload>;
  negativeString: (value: string) => QueryResult<string>;
  negativeBigint: (value: bigint) => QueryResult<bigint>;
}

const richGraph = parse<{ Graph: RichGraph }>(
  `
  import type { QueryResult } from "@dldc/ts-api/transports/web/types";
  export interface RichPayload {
    date: Date;
    plainDate: Temporal.PlainDate;
    instant: Temporal.Instant;
    count: BigInt;
    url: URL;
    pattern: RegExp;
    negZero: number;
    note?: string;
  }
  export interface Graph {
    echo: (value: RichPayload) => QueryResult<RichPayload>;
    negativeString: (value: string) => QueryResult<string>;
    negativeBigint: (value: BigInt) => QueryResult<BigInt>;
  }
`,
  { builtins: createBuiltins({ ...webBuiltins }) },
);

const richEngine = createEngine({
  graph: richGraph,
  entries: ["Graph"],
  resolvers: [
    queryResolver(richGraph.Graph.echo, (_ctx, [value]) => value),
    queryResolver(richGraph.Graph.negativeString, (_ctx, [value]) => value),
    queryResolver(richGraph.Graph.negativeBigint, (_ctx, [value]) => value),
  ],
});

// Custom wire builtin graph.
class Point {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

const pointWire: TWireType<Point, [number, number]> = defineWireType<Point, [number, number]>({
  tag: "point",
  check: (value): value is Point => value instanceof Point,
  serialize: (value) => [value.x, value.y],
  deserialize: (value) => {
    if (!Array.isArray(value) || value.length !== 2) {
      throw new Error("Point payload must be [x, y]");
    }
    if (typeof value[0] !== "number" || typeof value[1] !== "number") {
      throw new Error("Point coordinates must be numbers");
    }
    return new Point(value[0], value[1]);
  },
});

const pointGraph = parse<{ Graph: { echoPoint: (point: Point) => QueryResult<Point> } }>(
  `
  import type { QueryResult } from "@dldc/ts-api/transports/web/types";
  export interface Graph {
    echoPoint: (point: Point) => QueryResult<Point>;
  }
`,
  {
    builtins: createBuiltins({
      ...webBuiltins,
      Point: builtin<Point>({
        getSchema: () => v.instance(Point),
      }),
    }),
  },
);

const pointEngine = createEngine({
  graph: pointGraph,
  entries: ["Graph"],
  resolvers: [queryResolver(pointGraph.Graph.echoPoint, (_ctx, [point]) => point)],
});

interface FailGraph {
  fail: () => QueryResult<string>;
  invalid: (value: string) => QueryResult<string>;
  failStream: () => StreamResult<number>;
}

const failGraph = parse<{ Graph: FailGraph }>(
  `
  import type {
    QueryResult,
    StreamResult,
  } from "@dldc/ts-api/transports/web/types";
  export interface Graph {
    fail: () => QueryResult<string>;
    invalid: (value: string) => QueryResult<string>;
    failStream: () => StreamResult<number>;
  }
`,
  { builtins: createBuiltins({ ...webBuiltins }) },
);

const failEngine = createEngine({
  graph: failGraph,
  entries: ["Graph"],
  resolvers: [
    queryResolver(failGraph.Graph.fail, () => {
      throw new Error("boom-resolver");
    }),
    queryResolver(failGraph.Graph.invalid, (_ctx, [value]) => value),
    streamResolver(failGraph.Graph.failStream, () =>
      (async function* () {
        yield 0;
        throw new Error("boom-stream");
      })(),
    ),
  ],
});

interface StrictOutputGraph {
  out: (kind: string) => QueryResult<string>;
  echo: (value: string) => QueryResult<string>;
}

const strictOutputGraph = parse<{ Graph: StrictOutputGraph }>(
  `
  import type { QueryResult } from "@dldc/ts-api/transports/web/types";
  export interface Graph {
    out: (kind: string) => QueryResult<string>;
    echo: (value: string) => QueryResult<string>;
  }
`,
  { builtins: createBuiltins({ ...webBuiltins }) },
);

// `validateOutput: false` lets the resolver return values the strict codec
// must reject (Map/Set/Error) so we can test the server 500 path.
const strictOutputEngine = createEngine({
  graph: strictOutputGraph,
  entries: ["Graph"],
  validateOutput: false,
  resolvers: [
    queryResolver(strictOutputGraph.Graph.out, (_ctx, [kind]) => {
      switch (kind) {
        case "map":
          return new Map([["a", 1]]) as unknown as string;
        case "set":
          return new Set([1]) as unknown as string;
        case "error":
          return new Error("boom") as unknown as string;
        default:
          return kind;
      }
    }),
    queryResolver(strictOutputGraph.Graph.echo, (_ctx, [value]) => value),
  ],
});

interface DeepResult {
  a: { b: { c: { d: string } } };
}

interface DeepGraph {
  deep: () => QueryResult<DeepResult>;
}

const deepGraph = parse<{ Graph: DeepGraph }>(
  `
  import type { QueryResult } from "@dldc/ts-api/transports/web/types";
  export interface Deep {
    a: { b: { c: { d: string } } };
  }
  export interface Graph {
    deep: () => QueryResult<Deep>;
  }
`,
  { builtins: createBuiltins({ ...webBuiltins }) },
);

const deepEngine = createEngine({
  graph: deepGraph,
  entries: ["Graph"],
  resolvers: [queryResolver(deepGraph.Graph.deep, () => ({ a: { b: { c: { d: "ok" } } } }))],
});

// ---------------------------------------------------------------------------
// Discovery v2
// ---------------------------------------------------------------------------

// `createBuiltins({ ...webBuiltins })` merges over DEFAULT_BUILTINS, so the
// default `Date` entry keeps its first position before the other web entries.
const EXPECTED_BUILTINS: string[] = [
  "Date",
  "QueryResult",
  "MutationResult",
  "StreamResult",
  "BigInt",
  "URL",
  "RegExp",
  "Temporal.Instant",
  "Temporal.ZonedDateTime",
  "Temporal.PlainDateTime",
  "Temporal.PlainDate",
  "Temporal.PlainTime",
  "Temporal.PlainYearMonth",
  "Temporal.PlainMonthDay",
  "Temporal.Duration",
];
const EXPECTED_DEFAULT_WIRE_TYPES = [
  "date",
  "bigint",
  "url",
  "regexp",
  "number",
  "temporal",
  "undefined",
];
const EXPECTED_MARKERS = {
  QueryResult: "query",
  MutationResult: "mutation",
  StreamResult: "stream",
} as const;

test("standard: discovery v2 returns exact plain JSON metadata on GET baseUrl and caches per engine", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const response = await fetch(base);
    assertEquals(response.status, 200);
    assertStringIncludes(response.headers.get("content-type") ?? "", "application/json");
    const text = await response.text();
    const discovery = JSON.parse(text);
    assertEquals(discovery.protocolVersion, 2);
    assertEquals(STANDARD_PROTOCOL_VERSION, 2);
    assertEquals(discovery.codec, "web");
    assertEquals(discovery.wireTypes, EXPECTED_DEFAULT_WIRE_TYPES);
    assertEquals(discovery.builtins, EXPECTED_BUILTINS);
    assertEquals(discovery.markers, EXPECTED_MARKERS);
    assertEquals(Object.keys(discovery).sort(), [
      "api",
      "builtins",
      "codec",
      "markers",
      "protocolVersion",
      "wireTypes",
    ]);
    // Plain JSON, never wrapped by the endpoint codec.
    assertEquals(discovery.json, undefined);
    assertEquals(discovery.meta, undefined);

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

    // Discovery is cached per engine (createStandardDiscovery returns the same document).
    const first = createStandardDiscovery(engine);
    const second = createStandardDiscovery(engine);
    assertEquals(first === second, true);
    assertEquals(fetched, JSON.parse(JSON.stringify(first)));
  } finally {
    await shutdown();
  }
});

test("standard: discovery supports trailing slash, root mount and rejects non-GET with 405 Allow GET", async () => {
  const { base, shutdown } = await startStandardServer();
  try {
    const slash = await fetch(`${base}/`);
    assertEquals(slash.status, 200);
    assertEquals((await slash.json()).protocolVersion, 2);

    const post = await fetch(base, { method: "POST", body: "[]" });
    assertEquals(post.status, 405);
    assertEquals(post.headers.get("allow"), "GET");
  } finally {
    await shutdown();
  }

  const rootServer = await serve((request) => handleStandard(engine, request));
  try {
    const response = await fetch(rootServer.baseUrl);
    assertEquals(response.status, 200);
    assertEquals((await response.json()).protocolVersion, 2);
  } finally {
    await rootServer.shutdown();
  }
});

test("standard: createStandardDiscovery supports codec, wireTypes and markers options", () => {
  const jsonDiscovery = createStandardDiscovery(engine, { codec: jsonCodec });
  assertEquals(jsonDiscovery.codec, "json");
  assertEquals(jsonDiscovery.wireTypes, []);
  assertEquals(jsonDiscovery.builtins, EXPECTED_BUILTINS);
  assertEquals(jsonDiscovery.markers, EXPECTED_MARKERS);

  const opaque = createStandardDiscovery(engine, { wireTypes: null });
  assertEquals(opaque.wireTypes, null);
  const custom = createStandardDiscovery(engine, { wireTypes: ["custom"] });
  assertEquals(custom.wireTypes, ["custom"]);

  const explicitCodec = createStandardCodec({ name: "custom-web", wireTypes: [pointWire] });
  const explicitDiscovery = createStandardDiscovery(engine, { codec: explicitCodec });
  assertEquals(explicitDiscovery.codec, "custom-web");
  assertEquals(explicitDiscovery.wireTypes, [...EXPECTED_DEFAULT_WIRE_TYPES, "point"]);
  assertEquals(explicitDiscovery.builtins, EXPECTED_BUILTINS);

  const markerDiscovery = createStandardDiscovery(engine, {
    markers: { CustomMarker: "mutation" },
  });
  assertEquals(markerDiscovery.markers, {
    ...EXPECTED_MARKERS,
    CustomMarker: "mutation",
  });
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

// ---------------------------------------------------------------------------
// Web codec round-trips, GET wire and POST fallback
// ---------------------------------------------------------------------------

test("standard: default web codec round-trips rich values over GET without globalThis.Temporal", async () => {
  const value: RichPayload = {
    date: new Date("2024-01-15T00:00:00.000Z"),
    plainDate: Temporal.PlainDate.from("2024-01-15"),
    instant: Temporal.Instant.from("2024-01-15T12:34:56.789Z"),
    count: -12345678901234567890n,
    url: new URL("https://example.com/path?x=1"),
    pattern: /ab+c/gi,
    negZero: -0,
    note: undefined,
  };
  const methods: string[] = [];
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api", temporal: Temporal as any },
    richEngine,
    (request) => {
      methods.push(request.method);
    },
  );
  try {
    await withoutGlobalTemporal(async () => {
      const discovery = await fetchDiscovery(base);
      assertEquals(discovery.protocolVersion, 2);
      assertEquals(discovery.codec, "web");
      assertEquals(discovery.wireTypes, [
        "date",
        "bigint",
        "url",
        "regexp",
        "number",
        "temporal",
        "undefined",
      ]);

      const client = await createStandardClient(base, { temporal: Temporal as any });
      methods.length = 0;
      const result = await client.exec<RichPayload>(["Graph", "echo"], [value]);
      assertEquals(methods, ["GET"]);
      assertEquals(result.date instanceof Date, true);
      assertEquals(result.date.toISOString(), value.date.toISOString());
      assertEquals(result.plainDate instanceof Temporal.PlainDate, true);
      assertEquals(result.plainDate.equals(value.plainDate), true);
      assertEquals(result.instant instanceof Temporal.Instant, true);
      assertEquals(result.instant.equals(value.instant), true);
      assertEquals(typeof result.count, "bigint");
      assertEquals(result.count, -12345678901234567890n);
      assertEquals(result.url instanceof URL, true);
      assertEquals(result.url.href, value.url.href);
      assertEquals(result.pattern instanceof RegExp, true);
      assertEquals(result.pattern.source, value.pattern.source);
      assertEquals(result.pattern.flags, value.pattern.flags);
      assertEquals(Object.is(result.negZero, -0), true);
      assertEquals(Object.hasOwn(result, "note"), true);
      assertEquals(result.note, undefined);
      assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
    });
  } finally {
    await shutdown();
  }
});

test("standard: negative-looking string and negative BigInt round-trip over GET", async () => {
  const methods: string[] = [];
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api" },
    richEngine,
    (request) => methods.push(request.method),
  );
  try {
    const client = await createStandardClient(base);
    methods.length = 0;
    for (const value of ["-0", "-1", "-1.5", "-123", "-1e3"]) {
      assertEquals(await client.exec<string>(["Graph", "negativeString"], [value]), value);
    }
    assertEquals(
      await client.exec<bigint>(["Graph", "negativeBigint"], [-12345678901234567890n]),
      -12345678901234567890n,
    );
    assertEquals(
      methods.every((method) => method === "GET"),
      true,
    );
  } finally {
    await shutdown();
  }
});

test("standard: long query falls back to POST and encodes args once", async () => {
  const methods: string[] = [];
  let bodyText: string | null = null;
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api" },
    engine,
    async (request) => {
      methods.push(request.method);
      if (request.method === "POST") {
        bodyText = await request.clone().text();
      }
    },
  );
  try {
    let encodeCalls = 0;
    const spyCodec = {
      name: "web",
      wireTypes: standardCodec.wireTypes,
      encode: (value: unknown) => {
        encodeCalls++;
        return standardCodec.encode(value);
      },
      decode: (value: unknown) => standardCodec.decode(value),
    };
    const client = await createStandardClient(base, { codecs: { web: spyCodec } });
    methods.length = 0;
    encodeCalls = 0;
    const big = "a".repeat(3000);
    const result = await client.exec<string>(["Graph", "longQuery"], [big, "b", "c"]);
    assertEquals(result, `${big}|b|c`);
    assertEquals(methods, ["POST"]);
    assertEquals(encodeCalls, 1);
    assertEquals(standardCodec.decode(JSON.parse(bodyText ?? "null")), [big, "b", "c"]);
  } finally {
    await shutdown();
  }
});

test("standard: mutation uses POST and stream uses SSE", async () => {
  const methods: string[] = [];
  const { base, shutdown } = await startStandardServer({ basePath: "/api" }, engine, (request) =>
    methods.push(request.method),
  );
  try {
    const client = await createStandardClient(base);
    methods.length = 0;
    assertEquals(await client.exec<boolean>(["Graph", "aMutation"], ["keep"]), true);
    assertEquals(methods, ["POST"]);

    const values: number[] = [];
    for await (const value of client.stream<number>(["Graph", "aStream"], ["ab"])) {
      values.push(value);
    }
    assertEquals(values, [2, 3, 4]);
  } finally {
    await shutdown();
  }
});

// ---------------------------------------------------------------------------
// Custom wire builtins and schema-less client resolution
// ---------------------------------------------------------------------------

test("standard: derived wireTypes option propagates custom wire descriptors through discovery and client", async () => {
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api", wireTypes: [pointWire] },
    pointEngine,
  );
  try {
    const discovery = await fetchDiscovery(base);
    assertEquals(discovery.codec, "web");
    assertEquals(discovery.wireTypes, [...EXPECTED_DEFAULT_WIRE_TYPES, "point"]);
    assertEquals(discovery.builtins, [...EXPECTED_BUILTINS, "Point"]);
    assertEquals(discovery.markers, EXPECTED_MARKERS);

    // Without the client-side wire descriptor the advertised tag is rejected.
    const unsupported = await assertRejects(() => createStandardClient(base));
    assertStringIncludes((unsupported as Error).message, 'Unsupported wire type "point"');

    // A matching custom codec override also works.
    const explicitCodec = createStandardCodec({ wireTypes: [pointWire] });
    const overrideClient = await createStandardClient(base, {
      codecs: { web: explicitCodec },
    });
    const viaOverride = await overrideClient.exec<Point>(["Graph", "echoPoint"], [new Point(3, 4)]);
    assertEquals(viaOverride instanceof Point, true);
    assertEquals([viaOverride.x, viaOverride.y], [3, 4]);

    // The schema-less client can build the codec from supplied wire descriptors.
    const client = await createStandardClient(base, { wireTypes: [pointWire] });
    const result = await client.exec<Point>(["Graph", "echoPoint"], [new Point(1, 2)]);
    assertEquals(result instanceof Point, true);
    assertEquals([result.x, result.y], [1, 2]);
  } finally {
    await shutdown();
  }
});

test("standard: custom endpoint marker kind is supplied explicitly via markers option", async () => {
  const customMutationBuiltin = builtin<MutationResult<boolean>>({
    getSchema: (params) => {
      if (params.length !== 1) {
        throw new Error("CustomMutation expects one type argument");
      }
      return params[0];
    },
  });
  const customGraph = parse<{ Graph: { custom: (id: string) => MutationResult<boolean> } }>(
    `
    export interface Graph {
      custom: (id: string) => CustomMutation<boolean>;
    }
  `,
    { builtins: createBuiltins({ CustomMutation: customMutationBuiltin }) },
  );
  const customEngine = createEngine({
    graph: customGraph,
    entries: ["Graph"],
    resolvers: [mutationResolver(customGraph.Graph.custom, (_ctx, [id]) => id === "ok")],
  });
  const methods: string[] = [];
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api", markers: { CustomMutation: "mutation" } },
    customEngine,
    (request) => methods.push(request.method),
  );
  try {
    const discovery = await fetchDiscovery(base);
    assertEquals(discovery.builtins, ["Date", "CustomMutation"]);
    assertEquals(discovery.markers, {
      ...EXPECTED_MARKERS,
      CustomMutation: "mutation",
    });

    // The server enforces the explicitly supplied custom marker kind too.
    const getResponse = await fetch(`${base}/Graph.custom`);
    assertEquals(getResponse.status, 405);

    const client = await createStandardClient(base);
    methods.length = 0;
    assertEquals(await client.exec<boolean>(["Graph", "custom"], ["ok"]), true);
    // The custom marker kind comes from the discovery markers map and makes
    // the schema-less client use POST.
    assertEquals(methods, ["POST"]);
  } finally {
    await shutdown();
  }
});

test("standard: custom codec advertised by name works with client codecs override", async () => {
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
    const discovery = await fetchDiscovery(base);
    assertEquals(discovery.codec, "wrapped");
    // An opaque codec without wireTypes metadata advertises null.
    assertEquals(discovery.wireTypes, null);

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

// ---------------------------------------------------------------------------
// Discovery validation and protocol/codec/wire errors
// ---------------------------------------------------------------------------

test("standard: fetchDiscovery validates protocol version and document structure", async () => {
  const oldVersion = await startDocServer(baseDiscovery({ protocolVersion: 1 }));
  try {
    const err = await assertRejects(() => fetchDiscovery(oldVersion.base));
    assertStringIncludes(
      (err as Error).message,
      "Unsupported standard protocol version 1 (expected 2)",
    );
  } finally {
    await oldVersion.shutdown();
  }

  const invalidDocs: [string, Record<string, unknown>][] = [
    ["empty codec", baseDiscovery({ codec: "" })],
    ["string wireTypes", baseDiscovery({ wireTypes: "date" })],
    ["number wireType", baseDiscovery({ wireTypes: [1] })],
    ["empty wireType", baseDiscovery({ wireTypes: [""] })],
    ["string builtins", baseDiscovery({ builtins: "nope" })],
    ["old builtins object shape", baseDiscovery({ builtins: [{ name: "Date" }] })],
    ["number builtin", baseDiscovery({ builtins: [1] })],
    ["empty builtin name", baseDiscovery({ builtins: [""] })],
    ["duplicate builtin name", baseDiscovery({ builtins: ["Date", "Date"] })],
    ["array markers", baseDiscovery({ markers: [] })],
    ["null markers", baseDiscovery({ markers: null })],
    ["string markers", baseDiscovery({ markers: "query" })],
    ["invalid marker kind", baseDiscovery({ markers: { QueryResult: "bogus" } })],
    ["non-string marker kind", baseDiscovery({ markers: { QueryResult: 1 } })],
    ["empty marker name", baseDiscovery({ markers: { "": "query" } })],
    ["missing api types", baseDiscovery({ api: { entries: [] } })],
  ];
  for (const [label, doc] of invalidDocs) {
    const server = await startDocServer(doc);
    try {
      const err = await assertRejects(() => fetchDiscovery(server.base));
      assertStringIncludes(
        (err as Error).message,
        "Invalid standard discovery document",
        `label: ${label}`,
      );
    } finally {
      await server.shutdown();
    }
  }

  const missingWireTypes = baseDiscovery();
  delete (missingWireTypes as Record<string, unknown>).wireTypes;
  const missingServer = await startDocServer(missingWireTypes);
  try {
    const err = await assertRejects(() => fetchDiscovery(missingServer.base));
    assertStringIncludes((err as Error).message, "missing wireTypes");
  } finally {
    await missingServer.shutdown();
  }

  const missingMarkers = baseDiscovery();
  delete (missingMarkers as Record<string, unknown>).markers;
  const missingMarkersServer = await startDocServer(missingMarkers);
  try {
    const err = await assertRejects(() => fetchDiscovery(missingMarkersServer.base));
    assertStringIncludes((err as Error).message, "missing markers");
  } finally {
    await missingMarkersServer.shutdown();
  }
});

test("standard: discovery accepts unknown extra fields for forward compatibility", async () => {
  const server = await startDocServer({
    ...baseDiscovery(),
    futureField: { nested: true },
    builtins: ["QueryResult", "Date", "ExtraBuiltin"],
    markers: { ...EXPECTED_MARKERS, CustomMarker: "stream" },
  });
  try {
    const client = await createStandardClient(server.base);
    assertEquals((client.discovery as unknown as { futureField?: unknown }).futureField, {
      nested: true,
    });
    assertEquals(client.discovery.builtins, ["QueryResult", "Date", "ExtraBuiltin"]);
    assertEquals(client.discovery.markers, {
      ...EXPECTED_MARKERS,
      CustomMarker: "stream",
    });
  } finally {
    await server.shutdown();
  }
});

test("standard: client rejects unsupported codecs, non-empty json wire types and unsupported wire tags", async () => {
  const unsupportedCodec = await startDocServer(
    baseDiscovery({ codec: "custom-unknown", wireTypes: null }),
  );
  try {
    const err = await assertRejects(() => createStandardClient(unsupportedCodec.base));
    assertStringIncludes((err as Error).message, 'Unsupported codec "custom-unknown"');
  } finally {
    await unsupportedCodec.shutdown();
  }

  const jsonWithTags = await startDocServer(baseDiscovery({ codec: "json", wireTypes: ["date"] }));
  try {
    const err = await assertRejects(() => createStandardClient(jsonWithTags.base));
    assertStringIncludes((err as Error).message, 'Unsupported wire type "date"');
  } finally {
    await jsonWithTags.shutdown();
  }

  const webWithUnknownTag = await startDocServer(
    baseDiscovery({ codec: "web", wireTypes: ["bogus"] }),
  );
  try {
    const err = await assertRejects(() => createStandardClient(webWithUnknownTag.base));
    assertStringIncludes((err as Error).message, 'Unsupported wire type "bogus"');
  } finally {
    await webWithUnknownTag.shutdown();
  }

  const numberAdvertised = await startDocServer(
    baseDiscovery({ codec: "web", wireTypes: ["number"] }),
  );
  try {
    const identity = { encode: (value: unknown) => value, decode: (value: unknown) => value };
    const err = await assertRejects(() =>
      createStandardClient(numberAdvertised.base, {
        codecs: { web: { ...identity, wireTypes: [] } },
      }),
    );
    assertStringIncludes((err as Error).message, 'Unsupported wire type "number"');
  } finally {
    await numberAdvertised.shutdown();
  }
});

// ---------------------------------------------------------------------------
// Strict codec rejections, json codec and error surfacing
// ---------------------------------------------------------------------------

test("standard: strict codec rejects Map/Set/Error resolver outputs with 500", async () => {
  const { base, shutdown } = await startStandardServer({ basePath: "/api" }, strictOutputEngine);
  try {
    const client = await createStandardClient(base);
    for (const kind of ["map", "set", "error"]) {
      const err = await assertRejects(() => client.exec(["Graph", "out"], [kind]));
      assertEquals(err instanceof TransportError, true);
      assertEquals((err as TransportError).status, 500);
      assertEquals((err as Error).message.length > 0, true);
    }
  } finally {
    await shutdown();
  }
});

test("standard: malformed requests and invalid raw tags return 400 with codec-encoded error bodies", async () => {
  const { base, shutdown } = await startStandardServer({ basePath: "/api" }, strictOutputEngine);
  try {
    const invalidTag = await fetch(`${base}/Graph.echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        json: ["x"],
        meta: { v: 1, values: ["bogus"] },
      }),
    });
    assertEquals(invalidTag.status, 400);
    const decoded = standardCodec.decode(JSON.parse(await invalidTag.text())) as {
      message?: string;
      code?: string;
    };
    assertStringIncludes(decoded.message ?? "", "bogus");
    assertEquals(decoded.code, "CustomTypeNotFound");

    const malformed = await fetch(`${base}/Graph.echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json",
    });
    assertEquals(malformed.status, 400);
    const malformedBody = standardCodec.decode(JSON.parse(await malformed.text())) as {
      message?: string;
    };
    assertStringIncludes(malformedBody.message ?? "", "Invalid JSON body");

    const invalidDate = await fetch(`${base}/Graph.echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        json: ["not-a-date"],
        meta: { v: 1, values: ["date"] },
      }),
    });
    assertEquals(invalidDate.status, 400);
  } finally {
    await shutdown();
  }
});

test("standard: json codec is permissive identity and discovery advertises no wire types", async () => {
  const { base, shutdown } = await startStandardServer({
    basePath: "/api",
    codec: jsonCodec,
  });
  try {
    const discovery = await fetchDiscovery(base);
    assertEquals(discovery.codec, "json");
    assertEquals(discovery.wireTypes, []);

    const client = await createStandardClient(base);
    assertEquals(await client.exec(["Graph", "aQuery"], ["foo", 1]), {
      todoName: "foo",
      done: true,
    });

    // Per the design jsonCodec is permissive identity: it does not reject
    // non-JSON resolver values the way the strict web codec does.
    const permissiveEngine = createEngine({
      graph: strictOutputGraph,
      entries: ["Graph"],
      validateOutput: false,
      resolvers: [
        queryResolver(strictOutputGraph.Graph.out, () => new Map([["a", 1]]) as unknown as string),
        queryResolver(strictOutputGraph.Graph.echo, (_ctx, [value]) => value),
      ],
    });
    const permissiveServer = await startStandardServer(
      { basePath: "/api", codec: jsonCodec },
      permissiveEngine,
    );
    try {
      const response = await fetch(`${permissiveServer.base}/Graph.out`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["map"]),
      });
      assertEquals(response.status, 200);
      assertEquals(await response.text(), "{}");
    } finally {
      await permissiveServer.shutdown();
    }
  } finally {
    await shutdown();
  }
});

test("standard: explicit codec advertises its own wireTypes without graph coverage checks", async () => {
  const limitedCodec = createStandardCodec({
    name: "limited",
    includeDefaults: false,
    wireTypes: [dateWire],
  });
  const { base, shutdown } = await startStandardServer(
    { basePath: "/api", codec: limitedCodec },
    richEngine,
  );
  try {
    const discovery = await fetchDiscovery(base);
    assertEquals(discovery.codec, "limited");
    assertEquals(discovery.wireTypes, ["date"]);
    assertEquals(discovery.builtins, EXPECTED_BUILTINS);
    assertEquals(discovery.markers, EXPECTED_MARKERS);

    const unknownCodec = await assertRejects(() => createStandardClient(base));
    assertStringIncludes((unknownCodec as Error).message, 'Unsupported codec "limited"');

    const client = await createStandardClient(base, {
      codecs: { limited: limitedCodec },
    });
    assertEquals(await client.exec<string>(["Graph", "negativeString"], ["-1"]), "-1");
  } finally {
    await shutdown();
  }
});

test("standard: client surfaces server status, message, body and code", async () => {
  const { base, shutdown } = await startStandardServer({ basePath: "/api" }, failEngine);
  try {
    const client = await createStandardClient(base);

    const resolverError = await assertRejects(() => client.exec(["Graph", "fail"]));
    assertEquals(resolverError instanceof TransportError, true);
    assertEquals((resolverError as TransportError).status, 500);
    assertEquals((resolverError as Error).message, "boom-resolver");
    assertEquals((resolverError as TransportError).body, { message: "boom-resolver" });

    const validationError = await assertRejects(() =>
      client.exec(["Graph", "invalid"], [123 as unknown as string]),
    );
    assertEquals(validationError instanceof TransportError, true);
    assertEquals((validationError as TransportError).status, 400);
    assertStringIncludes((validationError as Error).message, "Invalid arguments passed");

    const streamError = await assertRejects(async () => {
      for await (const _value of client.stream<number>(["Graph", "failStream"])) {
        // Consume until the error event is received.
      }
    });
    assertStringIncludes((streamError as Error).message, "boom-stream");
  } finally {
    await shutdown();
  }

  const notFound = await serve(() =>
    Response.json({ message: "nope", code: "NOT_FOUND" }, { status: 404 }),
  );
  try {
    const err = await assertRejects(() => fetchDiscovery(notFound.baseUrl));
    assertEquals(err instanceof TransportError, true);
    assertEquals((err as TransportError).status, 404);
    assertEquals((err as Error).message, "nope");
    assertEquals((err as TransportError).code, "NOT_FOUND");
  } finally {
    await notFound.shutdown();
  }
});

// ---------------------------------------------------------------------------
// Limits and isolation
// ---------------------------------------------------------------------------

test("standard: server maxBodyBytes/maxUrlLength limits apply and client maxDepth/maxNodes limits work", async () => {
  const limited = await startStandardServer(
    { basePath: "/api", maxBodyBytes: 5, maxUrlLength: 60 },
    strictOutputEngine,
  );
  try {
    const tooBig = await fetch(`${limited.base}/Graph.echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(["xx"]),
    });
    assertEquals(tooBig.status, 413);

    const tooLong = await fetch(`${limited.base}/Graph.echo?${"x".repeat(100)}`);
    assertEquals(tooLong.status, 414);
  } finally {
    await limited.shutdown();
  }

  const deepServer = await startStandardServer({ basePath: "/api" }, deepEngine);
  try {
    const normal = await createStandardClient(deepServer.base);
    assertEquals(await normal.exec<DeepResult>(["Graph", "deep"]), {
      a: { b: { c: { d: "ok" } } },
    });

    const shallow = await createStandardClient(deepServer.base, { maxDepth: 2 });
    const depthErr = await assertRejects(() => shallow.exec(["Graph", "deep"]));
    assertEquals(depthErr instanceof CodecError, true);
    assertEquals((depthErr as CodecError).code, "MaxDepthExceeded");

    const fewNodes = await createStandardClient(deepServer.base, { maxNodes: 2 });
    const nodesErr = await assertRejects(() => fewNodes.exec(["Graph", "deep"]));
    assertEquals(nodesErr instanceof CodecError, true);
    assertEquals((nodesErr as CodecError).code, "MaxNodesExceeded");
  } finally {
    await deepServer.shutdown();
  }
});

test("standard: codecs and discovery caches are isolated per instance/engine", async () => {
  assertEquals(Object.keys(standardCodecs), ["web", "json"]);
  assertEquals(standardCodecs.web, standardCodec);
  assertEquals(standardCodecs.json, jsonCodec);

  // A codec built with an explicit custom wire type includes its tag; the
  // shared default codec does not, and building it does not mutate the default.
  const pointCodec = createStandardCodec({ wireTypes: [pointWire] });
  assertEquals(pointCodec.wireTypes, [...EXPECTED_DEFAULT_WIRE_TYPES, "point"]);
  assertEquals(standardCodec.wireTypes, EXPECTED_DEFAULT_WIRE_TYPES);
  assertEquals(standardCodec.wireTypes?.includes("point"), false);
  const unknown = await assertRejects(async () => {
    standardCodec.decode({
      json: null,
      meta: { v: 1, values: ["point"] },
    });
  });
  assertEquals(unknown instanceof CodecError, true);
  assertEquals((unknown as CodecError).code, "CustomTypeNotFound");

  const pointDiscovery = createStandardDiscovery(pointEngine, { codec: pointCodec });
  const baseDiscoveryDoc = createStandardDiscovery(engine);
  assertEquals(pointDiscovery.wireTypes, [...EXPECTED_DEFAULT_WIRE_TYPES, "point"]);
  assertEquals(baseDiscoveryDoc.wireTypes, EXPECTED_DEFAULT_WIRE_TYPES);
  assertEquals(baseDiscoveryDoc.builtins, EXPECTED_BUILTINS);
  assertEquals(pointDiscovery.builtins, [...EXPECTED_BUILTINS, "Point"]);
  assertEquals(pointDiscovery === baseDiscoveryDoc, false);
  // Discovery caching is keyed by engine and codec identity.
  assertEquals(
    createStandardDiscovery(pointEngine, { codec: pointCodec }) === pointDiscovery,
    true,
  );
  const overrideDiscovery = createStandardDiscovery(pointEngine, {
    codec: pointCodec,
    wireTypes: ["point"],
  });
  assertEquals(overrideDiscovery.wireTypes, ["point"]);
  assertEquals(overrideDiscovery === pointDiscovery, false);
});
