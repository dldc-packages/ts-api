import { describe, test } from "vite-plus/test";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "@std/assert";
import { Temporal } from "temporal-polyfill";
import {
  ApiContext,
  CodecErreur,
  TGP_PROTOCOL_VERSION,
  TransportError,
  createBuiltins,
  createEngine,
  createKey,
  createTgpDiscovery,
  execMutation,
  execQuery,
  execStream,
  extractApi,
  fn,
  getDiscovery,
  handleTgp,
  parse,
  streamFn,
  stringifyGetQuery,
  tgpBuiltins,
  webCodecDecode,
  webCodecDecodeArgs,
  webCodecEncode,
  webCodecEncodeArgs,
  type TEngine,
  type TTgpHandleOptions,
} from "@dldc/ts-api";
import { serve } from "./utils/serve.ts";

const schema = `
export interface RecordItem {
  id: string;
  at: Date;
  big: BigInt;
  url: URL;
  pattern: RegExp;
  plainDate?: Temporal.PlainDate;
  instant?: Temporal.Instant;
  note?: string;
}

export interface Graph {
  /**
   * Echo a record.
   * @endpoint query
   */
  echo: (item: RecordItem) => RecordItem;
  /**
   * Add two numbers.
   * @endpoint query
   */
  add: (a: number, b: number) => number;
  /**
   * Return a fixed string.
   * @endpoint query
   */
  ping: () => string;
  /**
   * Echo a long string.
   * @endpoint query
   */
  long: (value: string) => string;
  /**
   * Create a record.
   * @endpoint mutation
   */
  create: (item: RecordItem) => RecordItem;
  /**
   * Count up to a number.
   * @endpoint stream
   */
  count: (count: number) => number;
  /**
   * Yield one item then fail.
   * @endpoint stream
   */
  blast: () => number;
  /**
   * Throw a plain error.
   * @endpoint query
   */
  fail: () => string;
  /**
   * Throw a coded error.
   * @endpoint query
   */
  codedFail: () => string;
  /**
   * Read a context key.
   * @endpoint query
   */
  context: () => string;
}
`;

interface RecordItem {
  id: string;
  at: Date;
  big: bigint;
  url: URL;
  pattern: RegExp;
  plainDate?: Temporal.PlainDate;
  instant?: Temporal.Instant;
  note?: string;
}

interface RichRecordItem extends RecordItem {
  plainDate: Temporal.PlainDate;
  instant: Temporal.Instant;
}

interface ServerGraph {
  echo: (item: RecordItem) => RecordItem;
  add: (a: number, b: number) => number;
  ping: () => string;
  long: (value: string) => string;
  create: (item: RecordItem) => RecordItem;
  count: (count: number) => number;
  blast: () => number;
  fail: () => string;
  codedFail: () => string;
  context: () => string;
}

const builtins = createBuiltins({ ...tgpBuiltins });

const graph = parse<{ Graph: ServerGraph }>(schema, { builtins });

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    fn(graph.Graph.echo, (_ctx, [item]) => item),
    fn(graph.Graph.add, (_ctx, [a, b]) => a + b),
    fn(graph.Graph.ping, () => "pong"),
    fn(graph.Graph.long, (_ctx, [value]) => value),
    fn(graph.Graph.create, (_ctx, [item]) => item),
    streamFn(graph.Graph.count, (_ctx, [count]) =>
      (async function* () {
        for (let index = 1; index <= count; index += 1) {
          yield index;
        }
      })(),
    ),
    streamFn(graph.Graph.blast, () =>
      (async function* () {
        yield 1;
        throw new Error("stream boom");
      })(),
    ),
    fn(graph.Graph.fail, () => {
      throw new Error("boom");
    }),
    fn(graph.Graph.codedFail, () => {
      throw Object.assign(new Error("coded boom"), { code: "MyCode" });
    }),
    fn(graph.Graph.context, (ctx) => ctx.getOrFail(ContextKey.Consumer)),
  ],
});

const ContextKey = createKey<string>("tgp-context");

function richItem(): RichRecordItem {
  return {
    id: "item-1",
    at: new Date("2024-01-15T00:00:00.000Z"),
    big: -12345678901234567890n,
    url: new URL("https://example.com/path?x=1"),
    pattern: /ab+c/gi,
    plainDate: Temporal.PlainDate.from("2024-01-15"),
    instant: Temporal.Instant.from("2024-01-15T12:34:56.789Z"),
    note: undefined,
  };
}

function deepItem(depth: number): unknown {
  let value: unknown = "leaf";
  for (let index = 0; index < depth; index += 1) {
    value = { nested: value };
  }
  return value;
}

function errorBody(response: Response): Promise<{ message?: string; code?: string }> {
  return response.json() as Promise<{ message?: string; code?: string }>;
}

function sseEvents(text: string): Array<{ event: string; data: unknown }> {
  const events: Array<{ event: string; data: unknown }> = [];
  for (const block of text.split("\n\n")) {
    if (block.trim() === "") {
      continue;
    }
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) {
        event = line.slice("event: ".length);
      } else if (line.startsWith("data: ")) {
        data.push(line.slice("data: ".length));
      }
    }
    events.push({ event, data: JSON.parse(data.join("\n")) });
  }
  return events;
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of iterable) {
    values.push(value);
  }
  return values;
}

async function startServer(
  eng: TEngine = engine,
  options: TTgpHandleOptions = { basePath: "/api" },
  onRequest?: (request: Request) => void,
) {
  const server = await serve((request) => {
    onRequest?.(request);
    return handleTgp(eng, request, options);
  });
  return {
    base: `${server.baseUrl}/api`,
    origin: server.baseUrl,
    port: server.port,
    shutdown: server.shutdown,
  };
}

describe("tgp discovery", () => {
  test("discovery returns plain JSON with api, codec and getSupport on base URL and trailing slash", async () => {
    const { base, shutdown } = await startServer();
    try {
      for (const url of [base, `${base}/`]) {
        const response = await fetch(url);
        assertEquals(response.status, 200);
        assertStringIncludes(response.headers.get("content-type") ?? "", "application/json");
        const body = await response.json();
        assertEquals(Object.keys(body).sort(), ["api", "codec", "getSupport", "protocolVersion"]);
        assertEquals(body.protocolVersion, TGP_PROTOCOL_VERSION);
        assertEquals(body.protocolVersion, 1);
        assertEquals(body.codec, "web");
        assertEquals(body.getSupport, "urlEncoded");
        assertEquals(body.json, undefined);
        assertEquals(body.meta, undefined);
        assertEquals(body.api.entries[0].name, "Graph");
        assertEquals("path" in body.api.entries[0], false);
        const ping = body.api.entries[0].children.find(
          (node: { name: string }) => node.name === "ping",
        );
        assertEquals(ping.type, "query");
        assertEquals("path" in ping, false);
        const create = body.api.entries[0].children.find(
          (node: { name: string }) => node.name === "create",
        );
        assertEquals(create.type, "mutation");
        const count = body.api.entries[0].children.find(
          (node: { name: string }) => node.name === "count",
        );
        assertEquals(count.type, "stream");
      }
    } finally {
      await shutdown();
    }
  });

  test("discovery works at root mount without basePath and rejects non-GET with 405", async () => {
    const server = await serve((request) => handleTgp(engine, request));
    try {
      const response = await fetch(server.baseUrl);
      assertEquals(response.status, 200);
      assertEquals((await response.json()).protocolVersion, 1);

      const post = await fetch(server.baseUrl, { method: "POST", body: "[]" });
      assertEquals(post.status, 405);
      assertEquals(post.headers.get("allow"), "GET");
      assertStringIncludes(post.headers.get("content-type") ?? "", "application/json");
      const body = await errorBody(post);
      assertEquals(typeof body.message, "string");
    } finally {
      await server.shutdown();
    }
  });

  test("createTgpDiscovery validates options, caches per engine/options and matches handleTgp", async () => {
    const first = createTgpDiscovery(engine);
    const second = createTgpDiscovery(engine);
    assertEquals(first === second, true);
    assertEquals(first.protocolVersion, 1);
    assertEquals(first.codec, "web");
    assertEquals(first.getSupport, "urlEncoded");
    const api = extractApi(engine.graph, engine.entries);
    assertEquals(first.api, api);

    const json = createTgpDiscovery(engine, { codec: "json" });
    assertEquals(json.codec, "json");
    assertEquals(json === first, false);
    assertEquals(json.api === first.api, true);

    const never = createTgpDiscovery(engine, { codec: "json", getSupport: "never" });
    assertEquals(never.getSupport, "never");
    assertEquals(never.codec, "json");
    assertEquals(never === json, false);

    const emptyOnly = createTgpDiscovery(engine, { getSupport: "emptyOnly" });
    assertEquals(emptyOnly.getSupport, "emptyOnly");
    assertEquals(emptyOnly.codec, "web");
    assertEquals(emptyOnly === first, false);

    assertThrows(
      () => createTgpDiscovery(engine, { codec: "custom" as never }),
      Error,
      'Unsupported codec "custom" (expected "web" or "json")',
    );
    assertThrows(
      () => createTgpDiscovery(engine, { codec: { name: "custom-web" } as never }),
      Error,
      'Unsupported codec "custom-web" (expected "web" or "json")',
    );
    assertThrows(
      () => createTgpDiscovery(engine, { getSupport: "sometimes" as never }),
      Error,
      'Unsupported getSupport "sometimes"',
    );

    const { base, shutdown } = await startServer(engine, {
      basePath: "/api",
      codec: "json",
      getSupport: "emptyOnly",
    });
    try {
      const fetched = await getDiscovery(base);
      assertEquals(fetched.codec, "json");
      assertEquals(fetched.getSupport, "emptyOnly");
      assertEquals(
        fetched,
        JSON.parse(
          JSON.stringify(
            createTgpDiscovery(engine, {
              codec: "json",
              getSupport: "emptyOnly",
            }),
          ),
        ),
      );
    } finally {
      await shutdown();
    }
  });
});

describe("tgp endpoint routing and payloads", () => {
  test("urlEncoded GET and POST queries decode web codec args and encode results", async () => {
    const args = [2, 3];
    const get = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.add?${stringifyGetQuery(args)}`, {
        headers: { Accept: "application/json" },
      }),
      { basePath: "/api" },
    );
    assertEquals(get.status, 200);
    assertStringIncludes(get.headers.get("content-type") ?? "", "application/json");
    assertEquals(await get.json(), webCodecEncode(5));

    const post = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs(args)),
      }),
      { basePath: "/api" },
    );
    assertEquals(post.status, 200);
    assertEquals(await post.json(), webCodecEncode(5));
  });

  test("absent and empty GET query strings mean [] and zero-argument queries get JSON", async () => {
    for (const suffix of ["", "?"]) {
      const response = await handleTgp(
        engine,
        new Request(`http://localhost/api/Graph.ping${suffix}`),
        { basePath: "/api" },
      );
      assertEquals(response.status, 200);
      assertEquals(await response.json(), webCodecEncode("pong"));
    }
  });

  test("mutations are POST-only and return 405 on GET", async () => {
    const item = richItem();
    const response = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(response.status, 405);
    assertEquals(response.headers.get("allow"), "POST");
    assertStringIncludes(response.headers.get("content-type") ?? "", "application/json");
    assertEquals(typeof (await errorBody(response)).message, "string");

    const post = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs([item])),
      }),
      { basePath: "/api", temporal: Temporal as any },
    );
    assertEquals(post.status, 200);
    assertEquals(await post.json(), webCodecEncode(item, { temporal: Temporal as any }));
  });

  test("unknown endpoints, invalid names and outside basePath return 404", async () => {
    for (const path of [
      "/api/Graph.missing",
      "/api/Graph.bad%20name",
      "/api/Graph.bad.name",
      "/api/Graph.bad%60name",
      "/other",
    ]) {
      const response = await handleTgp(engine, new Request(`http://localhost${path}`), {
        basePath: "/api",
      });
      assertEquals(response.status, 404, path);
      assertStringIncludes(response.headers.get("content-type") ?? "", "application/json");
      assertEquals(typeof (await errorBody(response)).message, "string");
    }
  });

  test("JSON codec exchanges plain JSON for discovery, requests and responses", async () => {
    const { base, shutdown } = await startServer(engine, {
      basePath: "/api",
      codec: "json",
      getSupport: "urlEncoded",
    });
    try {
      const discovery = await getDiscovery(base);
      assertEquals(discovery.codec, "json");
      assertEquals(discovery.getSupport, "urlEncoded");
      assertEquals(
        await execQuery(base, ["Graph", "add"], [4, 5], {
          codec: "json",
          getSupport: "urlEncoded",
        }),
        9,
      );
      const post = await fetch(`${base}/Graph.add`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ args: [4, 5] }),
      });
      assertEquals(post.status, 200);
      assertEquals(await post.json(), { data: 9 });
    } finally {
      await shutdown();
    }
  });

  test("emptyOnly allows GET only without a query string", async () => {
    const { base, shutdown } = await startServer(engine, {
      basePath: "/api",
      getSupport: "emptyOnly",
    });
    try {
      const zeroArgs = await handleTgp(engine, new Request("http://localhost/api/Graph.ping"), {
        basePath: "/api",
        getSupport: "emptyOnly",
      });
      assertEquals(zeroArgs.status, 200);

      const withQuery = await handleTgp(
        engine,
        new Request(`http://localhost/api/Graph.add?${stringifyGetQuery([1, 2])}`),
        { basePath: "/api", getSupport: "emptyOnly" },
      );
      assertEquals(withQuery.status, 400);
      const body = await errorBody(withQuery);
      assertStringIncludes(body.message ?? "", "emptyOnly");

      assertEquals(
        await execQuery(base, ["Graph", "add"], [2, 2], {
          codec: "web",
          getSupport: "emptyOnly",
        }),
        4,
      );
    } finally {
      await shutdown();
    }
  });

  test("never rejects GET on query and stream and allows POST", async () => {
    for (const path of ["Graph.ping", "Graph.count"]) {
      const response = await handleTgp(
        engine,
        new Request(`http://localhost/api/${path}`, {
          headers: { Accept: path.endsWith("count") ? "text/event-stream" : "application/json" },
        }),
        { basePath: "/api", getSupport: "never" },
      );
      assertEquals(response.status, 405, path);
      assertEquals(response.headers.get("allow"), "POST");
    }

    const { base, shutdown } = await startServer(engine, {
      basePath: "/api",
      getSupport: "never",
    });
    try {
      assertEquals(
        await execQuery(base, ["Graph", "ping"], [], {
          codec: "web",
          getSupport: "never",
        }),
        "pong",
      );
      assertEquals(
        await execQuery(base, ["Graph", "add"], [1, 3], {
          codec: "web",
          getSupport: "never",
        }),
        4,
      );
      assertEquals(
        await collect(
          execStream(base, ["Graph", "count"], [2], {
            codec: "web",
            getSupport: "never",
          }),
        ),
        [1, 2],
      );
    } finally {
      await shutdown();
    }
  });

  test("query and stream enforce Accept headers", async () => {
    const streamWithoutAccept = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.count?1"),
      { basePath: "/api" },
    );
    assertEquals(streamWithoutAccept.status, 406);

    const streamWithAccept = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.count?1", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(streamWithAccept.status, 200);
    assertEquals(streamWithAccept.headers.get("content-type"), "text/event-stream");

    const queryWithEventStream = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.ping", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(queryWithEventStream.status, 406);

    const queryWithJson = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.ping", {
        headers: { Accept: "application/json" },
      }),
      { basePath: "/api" },
    );
    assertEquals(queryWithJson.status, 200);

    const mutationWithEventStream = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { Accept: "text/event-stream" },
        body: JSON.stringify(webCodecEncodeArgs([richItem()])),
      }),
      { basePath: "/api", temporal: Temporal as any },
    );
    assertEquals(mutationWithEventStream.status, 406);
  });

  test("streams send SSE message events encoded with the active codec", async () => {
    const get = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.count?${stringifyGetQuery([3])}`, {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(get.status, 200);
    assertEquals(get.headers.get("content-type"), "text/event-stream");
    const text = await get.text();
    const events = sseEvents(text);
    assertEquals(
      events.map((event) => event.event),
      ["message", "message", "message"],
    );
    assertEquals(
      events.map((event) => event.data),
      [webCodecEncode(1), webCodecEncode(2), webCodecEncode(3)],
    );

    const post = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.count", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(webCodecEncodeArgs([2])),
      }),
      { basePath: "/api" },
    );
    assertEquals(post.status, 200);
    assertEquals(
      sseEvents(await post.text()).map((event) => event.data),
      [webCodecEncode(1), webCodecEncode(2)],
    );
  });

  test("stream argument failures and resolver failures are plain-JSON SSE error events", async () => {
    const invalidArgs = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.count?${stringifyGetQuery(["bad"])}`, {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(invalidArgs.status, 200);
    assertEquals(invalidArgs.headers.get("content-type"), "text/event-stream");
    const invalidEvents = sseEvents(await invalidArgs.text());
    assertEquals(invalidEvents.length, 1);
    assertEquals(invalidEvents[0].event, "error");
    assertEquals(invalidEvents[0].data, {
      message: "Invalid arguments passed to root.Graph.count",
    });

    const resolverFailure = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.blast", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    const failureEvents = sseEvents(await resolverFailure.text());
    assertEquals(failureEvents[0], { event: "message", data: webCodecEncode(1) });
    assertEquals(failureEvents[1], { event: "error", data: { message: "stream boom" } });
  });

  test("errors are always plain JSON regardless of codec", async () => {
    const invalidJson = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not json",
      }),
      { basePath: "/api" },
    );
    assertEquals(invalidJson.status, 400);
    assertStringIncludes(invalidJson.headers.get("content-type") ?? "", "application/json");
    const malformed = await invalidJson.json();
    assertEquals(malformed, { message: "Invalid JSON body", code: "InvalidJson" });

    const invalidTag = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ args: ["x"], meta: { "0": "bogus" } }),
      }),
      { basePath: "/api" },
    );
    assertEquals(invalidTag.status, 400);
    const tagBody = await invalidTag.json();
    assertStringIncludes(tagBody.message, "bogus");
    assertEquals(tagBody.code, "CustomTypeNotFound");
    assertEquals("json" in tagBody, false);

    const invalidArgs = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.add?${stringifyGetQuery([1])}`),
      { basePath: "/api" },
    );
    assertEquals(invalidArgs.status, 400);
    assertEquals(await errorBody(invalidArgs), {
      message: "Invalid arguments passed to root.Graph.add",
    });

    const failing = await handleTgp(engine, new Request("http://localhost/api/Graph.fail"), {
      basePath: "/api",
    });
    assertEquals(failing.status, 500);
    assertEquals(await errorBody(failing), { message: "boom" });

    const coded = await handleTgp(engine, new Request("http://localhost/api/Graph.codedFail"), {
      basePath: "/api",
    });
    assertEquals(coded.status, 500);
    assertEquals(await errorBody(coded), { message: "coded boom", code: "MyCode" });
  });

  test("encode failures produce plain-JSON 500 errors and SSE error events with codec codes", async () => {
    const strictEngine = createEngine({
      graph,
      entries: ["Graph"],
      validateOutput: false,
      resolvers: [
        fn(graph.Graph.fail, () => new Map([["a", 1]]) as any),
        streamFn(graph.Graph.blast, () =>
          (async function* () {
            yield new Map([["a", 1]]) as any;
          })(),
        ),
      ],
    });

    const query = await handleTgp(strictEngine, new Request("http://localhost/api/Graph.fail"), {
      basePath: "/api",
    });
    assertEquals(query.status, 500);
    const queryBody = await errorBody(query);
    assertEquals(queryBody.code, "InvalidJsonValue");
    assertEquals(typeof queryBody.message, "string");
    assertEquals("json" in queryBody, false);

    const stream = await handleTgp(
      strictEngine,
      new Request("http://localhost/api/Graph.blast", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(stream.status, 200);
    const events = sseEvents(await stream.text());
    assertEquals(events.length, 1);
    assertEquals(events[0].event, "error");
    const streamBody = events[0].data as { message?: string; code?: string };
    assertEquals(streamBody.code, "InvalidJsonValue");
    assertEquals(typeof streamBody.message, "string");
    assertEquals("json" in streamBody, false);

    const directError = assertThrows(() => webCodecEncode(new Map()));
    assertEquals(CodecErreur.get(directError)?.code, "InvalidJsonValue");
  });

  test("body and URL limits return plain-JSON 413 and 414 errors", async () => {
    const tooLarge = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs([richItem()])),
      }),
      { basePath: "/api", maxBodyBytes: 10 },
    );
    assertEquals(tooLarge.status, 413);
    const largeBody = await errorBody(tooLarge);
    assertStringIncludes(largeBody.message ?? "", "maximum size");
    assertEquals(largeBody.code, "PayloadTooLarge");

    const tooLong = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.add?${stringifyGetQuery([1, 2])}`),
      { basePath: "/api", maxUrlLength: 10 },
    );
    assertEquals(tooLong.status, 414);
    const longBody = await errorBody(tooLong);
    assertStringIncludes(longBody.message ?? "", "maximum length");
    assertEquals(longBody.code, "UriTooLong");

    const streamTooLong = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.count?${stringifyGetQuery([2])}`, {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api", maxUrlLength: 10 },
    );
    assertEquals(streamTooLong.status, 414);
    assertStringIncludes(streamTooLong.headers.get("content-type") ?? "", "application/json");
  });

  test("extendsCtx runs for single responses and streams", async () => {
    const extEngine = createEngine({
      graph,
      entries: ["Graph"],
      resolvers: [
        fn(graph.Graph.context, (ctx) => ctx.getOrFail(ContextKey.Consumer)),
        streamFn(graph.Graph.count, (ctx, [count]) => {
          const value = ctx.getOrFail(ContextKey.Consumer);
          return (async function* () {
            for (let index = 1; index <= count; index += 1) {
              yield value.length + index;
            }
          })();
        }),
      ],
    });
    const { base, shutdown } = await startServer(extEngine, {
      basePath: "/api",
      extendsCtx: (ctx: ApiContext) => ctx.with(ContextKey.Provider("on")),
    });
    try {
      assertEquals(
        await execQuery(base, ["Graph", "context"], [], { codec: "web", getSupport: "urlEncoded" }),
        "on",
      );
      assertEquals(
        await collect(
          execStream(base, ["Graph", "count"], [2], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        ),
        [3, 4],
      );
    } finally {
      await shutdown();
    }
  });

  test("web codec round-trips rich values through GET and POST with injected Temporal", async () => {
    const originalTemporal = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
    try {
      delete (globalThis as { Temporal?: unknown }).Temporal;
      const item = richItem();
      const methods: string[] = [];
      const { base, shutdown } = await startServer(
        engine,
        { basePath: "/api", temporal: Temporal as any },
        (request) => methods.push(request.method),
      );
      try {
        methods.length = 0;
        const viaGet = await execQuery<typeof item>(base, ["Graph", "echo"], [item], {
          codec: "web",
          getSupport: "urlEncoded",
          temporal: Temporal as any,
        });
        assertEquals(methods, ["GET"]);
        assertEquals(viaGet.at instanceof Date, true);
        assertEquals(viaGet.at.toISOString(), item.at.toISOString());
        assertEquals(viaGet.big, item.big);
        assertEquals(viaGet.url instanceof URL, true);
        assertEquals(viaGet.url.href, item.url.href);
        assertEquals(viaGet.pattern instanceof RegExp, true);
        assertEquals(viaGet.pattern.source, item.pattern.source);
        assertEquals(viaGet.pattern.flags, item.pattern.flags);
        assertEquals(viaGet.plainDate instanceof Temporal.PlainDate, true);
        assertEquals(viaGet.plainDate?.equals(item.plainDate), true);
        assertEquals(viaGet.instant instanceof Temporal.Instant, true);
        assertEquals(viaGet.instant?.equals(item.instant), true);
        assertEquals(Object.hasOwn(viaGet, "note"), true);
        assertEquals(viaGet.note, undefined);

        methods.length = 0;
        const viaPost = await execMutation<typeof item>(base, ["Graph", "create"], [item], {
          codec: "web",
          temporal: Temporal as any,
        });
        assertEquals(methods, ["POST"]);
        assertEquals(viaPost.at.toISOString(), item.at.toISOString());
        assertEquals(viaPost.big, item.big);
        assertEquals(viaPost.plainDate?.equals(item.plainDate), true);

        const values = await collect(
          execStream(base, ["Graph", "count"], [2], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        );
        assertEquals(values, [1, 2]);
      } finally {
        await shutdown();
      }
    } finally {
      if (originalTemporal) {
        Object.defineProperty(globalThis, "Temporal", originalTemporal);
      } else {
        delete (globalThis as { Temporal?: unknown }).Temporal;
      }
    }
  });

  test("codec limits maxDepth and maxNodes reject deep or large payloads with plain JSON errors", async () => {
    const tooDeep = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs([deepItem(4)])),
      }),
      { basePath: "/api", maxDepth: 2 },
    );
    assertEquals(tooDeep.status, 400);
    assertEquals((await errorBody(tooDeep)).code, "MaxDepthExceeded");

    const tooMany = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs([{ a: 1, b: 2, c: 3 }])),
      }),
      { basePath: "/api", maxNodes: 2 },
    );
    assertEquals(tooMany.status, 400);
    assertEquals((await errorBody(tooMany)).code, "MaxNodesExceeded");
  });
});

describe("TGP client against handleTgp", () => {
  test("getDiscovery, execQuery, execMutation and execStream work end to end", async () => {
    const methods: string[] = [];
    const { base, shutdown } = await startServer(
      engine,
      { basePath: "/api", temporal: Temporal as any },
      (request) => methods.push(request.method),
    );
    try {
      const discovery = await getDiscovery(base);
      assertEquals(discovery.protocolVersion, 1);
      assertEquals(discovery.codec, "web");
      assertEquals(discovery.getSupport, "urlEncoded");

      methods.length = 0;
      assertEquals(
        await execQuery(base, ["Graph", "add"], [7, 8], {
          codec: "web",
          getSupport: "urlEncoded",
        }),
        15,
      );
      assertEquals(methods, ["GET"]);

      methods.length = 0;
      assertEquals(
        await execQuery(base, ["Graph", "ping"], [], {
          codec: "web",
          getSupport: "urlEncoded",
        }),
        "pong",
      );
      assertEquals(methods, ["GET"]);

      methods.length = 0;
      const item = richItem();
      const created = await execMutation<typeof item>(base, ["Graph", "create"], [item], {
        codec: "web",
        temporal: Temporal as any,
      });
      assertEquals(methods, ["POST"]);
      assertEquals(created.at.toISOString(), item.at.toISOString());
      assertEquals(created.big, item.big);
      assertEquals(created.plainDate?.equals(item.plainDate), true);

      methods.length = 0;
      assertEquals(
        await collect(
          execStream(base, ["Graph", "count"], [3], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        ),
        [1, 2, 3],
      );
      assertEquals(methods, ["GET"]);
    } finally {
      await shutdown();
    }
  });

  test("long GET arguments fall back to POST", async () => {
    const methods: string[] = [];
    const { base, shutdown } = await startServer(engine, { basePath: "/api" }, (request) =>
      methods.push(request.method),
    );
    try {
      const large = "a".repeat(3000);
      const result = await execQuery<string>(base, ["Graph", "long"], [large], {
        codec: "web",
        getSupport: "urlEncoded",
      });
      assertEquals(result, large);
      assertEquals(methods, ["POST"]);
    } finally {
      await shutdown();
    }
  });

  test("client surfaces transport errors and SSE error events", async () => {
    const { base, shutdown } = await startServer(engine, { basePath: "/api" });
    try {
      const notFound = await assertRejects(() =>
        execQuery(base, ["Graph", "missing"], [], {
          codec: "web",
          getSupport: "urlEncoded",
        }),
      );
      assertEquals(notFound instanceof TransportError, true);
      assertEquals((notFound as TransportError).status, 404);

      const coded = await assertRejects(() =>
        execQuery(base, ["Graph", "codedFail"], [], {
          codec: "web",
          getSupport: "urlEncoded",
        }),
      );
      assertEquals(coded instanceof TransportError, true);
      assertEquals((coded as TransportError).status, 500);
      assertEquals((coded as TransportError).code, "MyCode");
      assertEquals((coded as Error).message, "coded boom");

      const streamValues: number[] = [];
      const streamError = await assertRejects(async () => {
        for await (const value of execStream<number>(base, ["Graph", "blast"], [], {
          codec: "web",
          getSupport: "urlEncoded",
        })) {
          streamValues.push(value);
        }
      });
      assertEquals(streamValues, [1]);
      assertEquals(streamError instanceof TransportError, true);
      assertEquals((streamError as Error).message, "stream boom");

      const invalidStreamArgs = await assertRejects(() =>
        collect(
          execStream(base, ["Graph", "count"], ["bad"], {
            codec: "web",
            getSupport: "urlEncoded",
          }),
        ),
      );
      assertEquals(invalidStreamArgs instanceof TransportError, true);
      assertEquals(
        (invalidStreamArgs as Error).message,
        "Invalid arguments passed to root.Graph.count",
      );
    } finally {
      await shutdown();
    }
  });

  test("client works with json codec and emptyOnly GET support", async () => {
    const methods: string[] = [];
    const { base, shutdown } = await startServer(
      engine,
      { basePath: "/api", codec: "json", getSupport: "emptyOnly" },
      (request) => methods.push(request.method),
    );
    try {
      const discovery = await getDiscovery(base);
      assertEquals(discovery.codec, "json");
      assertEquals(discovery.getSupport, "emptyOnly");
      const options = {
        codec: discovery.codec,
        getSupport: discovery.getSupport,
      };
      methods.length = 0;
      assertEquals(await execQuery(base, ["Graph", "ping"], [], options), "pong");
      assertEquals(methods, ["GET"]);
      methods.length = 0;
      assertEquals(await execQuery(base, ["Graph", "add"], [2, 2], options), 4);
      assertEquals(methods, ["POST"]);
    } finally {
      await shutdown();
    }
  });
});

test("web codec decode helper is used by server payloads", () => {
  const encoded = webCodecEncodeArgs([1, 2]);
  assertEquals(webCodecDecodeArgs(encoded), [1, 2]);
  const result = webCodecEncode(5);
  assertEquals(webCodecDecode(result), 5);
});

describe("TGP 0.2 envelopes and GET metadata", () => {
  test("GET query with web metadata decodes rich args and returns a data envelope", async () => {
    const item = richItem();
    const encoded = webCodecEncodeArgs([item]);
    const query = stringifyGetQuery(encoded.args, encoded.meta);
    const response = await handleTgp(
      engine,
      new Request(`http://localhost/api/Graph.echo?${query}`, {
        headers: { Accept: "application/json" },
      }),
      { basePath: "/api", temporal: Temporal as any },
    );
    assertEquals(response.status, 200);
    assertEquals(await response.json(), webCodecEncode(item, { temporal: Temporal as any }));
  });

  test("GET query parsing is strict and json codec ignores meta", async () => {
    const jsonEngine = await startServer(engine, {
      basePath: "/api",
      codec: "json",
      getSupport: "urlEncoded",
    });
    try {
      const ignored = await fetch(`${jsonEngine.base}/Graph.add?args=2,3&meta=!!!`, {
        headers: { Accept: "application/json" },
      });
      assertEquals(ignored.status, 200);
      assertEquals(await ignored.json(), { data: 5 });
    } finally {
      await jsonEngine.shutdown();
    }

    for (const search of [
      "meta=date&args=1,2",
      "args=1&args=2",
      "args=1,2&meta=date&meta=date",
      "args=1,2&unknown=3",
      "args=(1",
    ]) {
      const response = await handleTgp(
        engine,
        new Request(`http://localhost/api/Graph.add?${search}`, {
          headers: { Accept: "application/json" },
        }),
        { basePath: "/api" },
      );
      assertEquals(response.status, 400, search);
    }

    const malformedWebMeta = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.add?args=1,2&meta=date", {
        headers: { Accept: "application/json" },
      }),
      { basePath: "/api" },
    );
    assertEquals(malformedWebMeta.status, 400);

    const badStreamQuery = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.count?args=1&args=2", {
        headers: { Accept: "text/event-stream" },
      }),
      { basePath: "/api" },
    );
    assertEquals(badStreamQuery.status, 200);
    const badEvents = sseEvents(await badStreamQuery.text());
    assertEquals(badEvents.length, 1);
    assertEquals(badEvents[0].event, "error");
  });

  test("POST and responses use unified args and data envelopes", async () => {
    const webResponse = await handleTgp(
      engine,
      new Request("http://localhost/api/Graph.add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webCodecEncodeArgs([2, 3])),
      }),
      { basePath: "/api" },
    );
    assertEquals(webResponse.status, 200);
    assertEquals(await webResponse.json(), { data: 5 });

    for (const body of [
      [2, 3],
      { data: [2, 3] },
      { args: [2, 3], extra: true },
      { args: [2, 3], meta: { "0": "bogus" } },
    ]) {
      const response = await handleTgp(
        engine,
        new Request("http://localhost/api/Graph.add", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { basePath: "/api" },
      );
      assertEquals(response.status, 400);
    }

    const { base, shutdown } = await startServer(engine, {
      basePath: "/api",
      codec: "json",
      getSupport: "urlEncoded",
    });
    try {
      const withMeta = await fetch(`${base}/Graph.add`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ args: [2, 3], meta: { malformed: true } }),
      });
      assertEquals(withMeta.status, 200);
      assertEquals(await withMeta.json(), { data: 5 });

      for (const body of [[2, 3], { data: [2, 3] }, { args: [2, 3], extra: true }]) {
        const rejected = await fetch(`${base}/Graph.add`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
        });
        assertEquals(rejected.status, 400);
      }

      const stream = await fetch(`${base}/Graph.count?args=2`, {
        headers: { Accept: "text/event-stream" },
      });
      assertEquals(stream.status, 200);
      const events = sseEvents(await stream.text());
      assertEquals(
        events.map((event) => event.data),
        [{ data: 1 }, { data: 2 }],
      );
    } finally {
      await shutdown();
    }
  });
});
