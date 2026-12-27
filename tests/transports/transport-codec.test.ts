import { test } from "vite-plus/test";
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { Temporal } from "temporal-polyfill";
import {
  execQuery as httpExecQuery,
  TransportError as HttpTransportError,
} from "@dldc/ts-api/transports/http/client";
import {
  handleQuery as handleHttp,
  type THttpHandleOptions,
} from "@dldc/ts-api/transports/http/server";
import {
  execQuery as sseExecQuery,
  TransportError as SseTransportError,
} from "@dldc/ts-api/transports/sse/client";
import {
  handleQuery as handleSse,
  type TSseHandleOptions,
} from "@dldc/ts-api/transports/sse/server";
import { webBuiltins } from "@dldc/ts-api/transports/web/builtins";
import {
  execMutation as webExecMutation,
  execQuery as webExecQuery,
  execStream as webExecStream,
  TransportError as WebTransportError,
} from "@dldc/ts-api/transports/web/client";
import { handleWeb, type TWebHandleOptions } from "@dldc/ts-api/transports/web/server";
import type {
  MutationResult,
  QueryResult,
  StreamResult,
  TWebCodec,
} from "@dldc/ts-api/transports/web/types";
import {
  mutationResolver,
  queryResolver,
  streamResolver,
} from "@dldc/ts-api/transports/web/resolvers";
import { query } from "../../src/client/mod.ts";
import { createBuiltins, createEngine, parse } from "../../src/server/mod.ts";
import { createStandardCodec } from "../../src/transports/standard/codecs.ts";
import { tryBuildGetUrl } from "../../src/transports/web/helpers/getUrl.ts";
import { stringifyJsonURL } from "../../src/transports/web/utils.ts";
import { serve } from "../utils/serve.ts";

interface RichPayload {
  date: Date;
  bigint: bigint;
  negBigint: bigint;
  url: URL;
  regexp: RegExp;
  negZero: number;
  temporal: Temporal.PlainDate;
}

interface NegativeResult {
  value: string;
  negBig: bigint;
}

interface RichGraph {
  echoQuery: (payload: RichPayload) => QueryResult<RichPayload>;
  echoMutation: (payload: RichPayload) => MutationResult<RichPayload>;
  echoStream: (payload: RichPayload) => StreamResult<RichPayload>;
  negStringQuery: (value: string, negBig: bigint) => QueryResult<NegativeResult>;
  simple: (value: string) => QueryResult<string>;
  fail: (value: string) => QueryResult<string>;
  streamValues: () => StreamResult<string>;
}

const graph = parse<{ Graph: RichGraph }>(
  `
  import type {
    MutationResult,
    QueryResult,
    StreamResult,
  } from "@dldc/ts-api/transports/web/types";

  export interface RichPayload {
    date: Date;
    bigint: BigInt;
    negBigint: BigInt;
    url: URL;
    regexp: RegExp;
    negZero: number;
    temporal: Temporal.PlainDate;
  }

  export interface NegativeResult {
    value: string;
    negBig: BigInt;
  }

  export interface Graph {
    echoQuery: (payload: RichPayload) => QueryResult<RichPayload>;
    echoMutation: (payload: RichPayload) => MutationResult<RichPayload>;
    echoStream: (payload: RichPayload) => StreamResult<RichPayload>;
    negStringQuery: (value: string, negBig: BigInt) => QueryResult<NegativeResult>;
    simple: (value: string) => QueryResult<string>;
    fail: (value: string) => QueryResult<string>;
    streamValues: () => StreamResult<string>;
  }
`,
  { builtins: createBuiltins({ ...webBuiltins }) },
);

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers: [
    queryResolver(graph.Graph.echoQuery, (_ctx, [payload]) => payload),
    mutationResolver(graph.Graph.echoMutation, (_ctx, [payload]) => payload),
    streamResolver(graph.Graph.echoStream, (_ctx, [payload]) =>
      (async function* () {
        yield payload;
        yield { ...payload, bigint: 999n };
      })(),
    ),
    queryResolver(graph.Graph.negStringQuery, (_ctx, [value, negBig]) => ({ value, negBig })),
    queryResolver(graph.Graph.simple, (_ctx, [value]) => value),
    queryResolver(graph.Graph.fail, () => {
      throw new Error("rich-boom");
    }),
    streamResolver(graph.Graph.streamValues, () =>
      (async function* () {
        yield "boom-value";
      })(),
    ),
  ],
});

interface RawRichGraph {
  echoQuery: (payload: RichPayload) => RichPayload;
  echoMutation: (payload: RichPayload) => RichPayload;
  echoStream: (payload: RichPayload) => RichPayload;
  negStringQuery: (value: string, negBig: bigint) => NegativeResult;
  simple: (value: string) => string;
  fail: (value: string) => string;
  streamValues: () => string;
}

// Web endpoints unwrap the phantom result wrappers; HTTP/SSE clients return
// the raw endpoint result types directly.
const client = query<{ Graph: RichGraph }>();
const rawClient = query<{ Graph: RawRichGraph }>();

function makePayload(): RichPayload {
  return {
    date: new Date("2024-01-15T00:00:00.000Z"),
    bigint: 12345678901234567890n,
    negBigint: -98765432109876543210n,
    url: new URL("https://example.com/path?x=1"),
    regexp: /ab+c/gi,
    negZero: -0,
    temporal: Temporal.PlainDate.from("2024-01-15"),
  };
}

function assertRichPayload(actual: RichPayload, expected: RichPayload): void {
  assertEquals(actual.date instanceof Date, true);
  assertEquals(actual.date.toISOString(), expected.date.toISOString());
  assertEquals(actual.bigint, expected.bigint);
  assertEquals(actual.negBigint, expected.negBigint);
  assertEquals(actual.url instanceof URL, true);
  assertEquals(actual.url.href, expected.url.href);
  assertEquals(actual.regexp instanceof RegExp, true);
  assertEquals(actual.regexp.source, expected.regexp.source);
  assertEquals(actual.regexp.flags, expected.regexp.flags);
  assertEquals(Object.is(actual.negZero, -0), true);
  assertEquals(actual.temporal instanceof Temporal.PlainDate, true);
  assertEquals(actual.temporal.equals(expected.temporal), true);
}

const wrappedCodec: TWebCodec = {
  encode: (value) => ({ wrapped: value }),
  decode: (value) => (value as { wrapped?: unknown }).wrapped,
};

function standardCodec(): TWebCodec {
  return createStandardCodec({ temporal: Temporal as any });
}

function httpHandler(
  options?: THttpHandleOptions,
  onRequest?: (request: Request) => Promise<void> | void,
): (request: Request) => Promise<Response> {
  return async (request: Request) => {
    if (onRequest) {
      await onRequest(request.clone());
    }
    try {
      const result = await handleHttp(engine, request, options);
      return Response.json(result);
    } catch (error) {
      if (error instanceof HttpTransportError) {
        const payload = error.body ?? { message: error.message };
        const encoded = options?.codec ? options.codec.encode(payload) : payload;
        return Response.json(encoded, { status: error.status ?? 500 });
      }
      throw error;
    }
  };
}

function sseHandler(options?: TSseHandleOptions): (request: Request) => Promise<Response> {
  return (request) => handleSse(engine, request, options);
}

function webHandler(
  options?: Omit<TWebHandleOptions, "basePath">,
): (request: Request) => Promise<Response> {
  return (request) => handleWeb(engine, request, { basePath: "/api", ...options });
}

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// http
// ---------------------------------------------------------------------------

test("transports: http optional codec round-trips rich values", async () => {
  const codec = standardCodec();
  const server = await serve(httpHandler({ codec }));
  try {
    const payload = makePayload();
    const result = await httpExecQuery(
      rawClient.Graph.echoQuery(payload),
      server.baseUrl,
      undefined,
      codec,
    );
    assertRichPayload(result, payload);
  } finally {
    await server.shutdown();
  }
});

test("transports: http codec applies only to args/result and keeps the envelope plain", async () => {
  let rawBody: unknown;
  const server = await serve(
    httpHandler({ codec: wrappedCodec }, async (request) => {
      rawBody = JSON.parse(await request.text());
    }),
  );
  try {
    const result = await httpExecQuery(
      rawClient.Graph.simple("hello"),
      server.baseUrl,
      undefined,
      wrappedCodec,
    );
    assertEquals(result, "hello");
    assertEquals(rawBody, { path: ["Graph", "simple"], args: { wrapped: ["hello"] } });
  } finally {
    await server.shutdown();
  }
});

test("transports: http handleQuery maps decode/limit/resolver/encode errors to statuses", async () => {
  const malformed = (await assertRejects(() =>
    handleHttp(engine, jsonRequest("{not json")),
  )) as HttpTransportError;
  assertEquals(malformed.status, 400);

  const invalidArgs = (await assertRejects(() =>
    handleHttp(engine, jsonRequest({ path: ["Graph", "simple"], args: [42] })),
  )) as HttpTransportError;
  assertEquals(invalidArgs.status, 400);
  assertStringIncludes(invalidArgs.message, "Invalid arguments passed to root.Graph.simple");

  const decodeFailCodec: TWebCodec = {
    encode: (value) => value,
    decode: () => {
      throw new Error("decode boom");
    },
  };
  const decodeError = (await assertRejects(() =>
    handleHttp(engine, jsonRequest({ path: ["Graph", "simple"], args: ["x"] }), {
      codec: decodeFailCodec,
    }),
  )) as HttpTransportError;
  assertEquals(decodeError.status, 400);
  assertEquals(decodeError.message, "decode boom");

  const resolverError = (await assertRejects(() =>
    handleHttp(engine, jsonRequest({ path: ["Graph", "fail"], args: ["x"] })),
  )) as HttpTransportError;
  assertEquals(resolverError.status, 500);
  assertEquals(resolverError.message, "rich-boom");

  const encodeFailCodec: TWebCodec = {
    encode: (value) => {
      if (Array.isArray(value)) {
        return value;
      }
      throw new Error("encode boom");
    },
    decode: (value) => value,
  };
  const encodeError = (await assertRejects(() =>
    handleHttp(engine, jsonRequest({ path: ["Graph", "simple"], args: ["x"] }), {
      codec: encodeFailCodec,
    }),
  )) as HttpTransportError;
  assertEquals(encodeError.status, 500);
  assertEquals(encodeError.message, "encode boom");

  const tooBig = (await assertRejects(() =>
    handleHttp(engine, jsonRequest({ path: ["Graph", "simple"], args: ["x"] }), {
      maxBodyBytes: 5,
    }),
  )) as HttpTransportError;
  assertEquals(tooBig.status, 413);
  assertEquals(tooBig.code, "PayloadTooLarge");
});

test("transports: http client surfaces server status, decoded body/message and code", async () => {
  const codec = standardCodec();
  const server = await serve(httpHandler({ codec }));
  try {
    const err = (await assertRejects(() =>
      httpExecQuery(rawClient.Graph.simple(42 as any), server.baseUrl, undefined, codec),
    )) as HttpTransportError;
    assertEquals(err instanceof HttpTransportError, true);
    assertEquals(err.status, 400);
    assertStringIncludes(err.message, "Invalid arguments passed to root.Graph.simple");
    assertEquals(err.body, { message: "Invalid arguments passed to root.Graph.simple" });
  } finally {
    await server.shutdown();
  }

  const customServer = await serve(() =>
    Response.json(wrappedCodec.encode({ message: "nope", code: "E_NOPE" }), { status: 422 }),
  );
  try {
    const err = (await assertRejects(() =>
      httpExecQuery(rawClient.Graph.simple("x"), customServer.baseUrl, undefined, wrappedCodec),
    )) as HttpTransportError;
    assertEquals(err.status, 422);
    assertEquals(err.code, "E_NOPE");
    assertEquals(err.message, "nope");
    assertEquals(err.body, { message: "nope", code: "E_NOPE" });
  } finally {
    await customServer.shutdown();
  }

  const limited = await serve(httpHandler({ maxBodyBytes: 10 }));
  try {
    const err = (await assertRejects(() =>
      httpExecQuery(rawClient.Graph.simple("this body is too long"), limited.baseUrl),
    )) as HttpTransportError;
    assertEquals(err.status, 413);
    assertEquals(err.code, "PayloadTooLarge");
  } finally {
    await limited.shutdown();
  }
});

// ---------------------------------------------------------------------------
// sse
// ---------------------------------------------------------------------------

test("transports: sse optional codec round-trips streamed rich values", async () => {
  const codec = standardCodec();
  const server = await serve(sseHandler({ codec }));
  try {
    const payload = makePayload();
    const values: RichPayload[] = [];
    for await (const value of sseExecQuery(
      rawClient.Graph.echoStream(payload),
      server.baseUrl,
      undefined,
      codec,
    )) {
      values.push(value);
    }
    assertEquals(values.length, 2);
    assertRichPayload(values[0], payload);
    assertRichPayload(values[1], { ...payload, bigint: 999n });
  } finally {
    await server.shutdown();
  }
});

test("transports: sse error events are decoded through the codec", async () => {
  const server = await serve(sseHandler({ codec: wrappedCodec }));
  try {
    const err = (await assertRejects(async () => {
      for await (const _value of sseExecQuery(
        rawClient.Graph.fail("x"),
        server.baseUrl,
        undefined,
        wrappedCodec,
      )) {
        // Unreachable: the server emits an error event.
      }
    })) as SseTransportError;
    assertEquals(err instanceof SseTransportError, true);
    assertEquals(err.message, "rich-boom");
    assertEquals(err.body, { message: "rich-boom" });
  } finally {
    await server.shutdown();
  }
});

test("transports: sse error payload code survives codec decode", async () => {
  const failingEncodeCodec: TWebCodec = {
    encode: (value) => {
      if (value === "boom-value") {
        const error = new Error("value encode failed") as Error & { code: string };
        error.code = "E_ENCODE";
        throw error;
      }
      return value;
    },
    decode: (value) => value,
  };
  const server = await serve(sseHandler({ codec: failingEncodeCodec }));
  try {
    const err = (await assertRejects(async () => {
      for await (const _value of sseExecQuery(
        rawClient.Graph.streamValues(),
        server.baseUrl,
        undefined,
        failingEncodeCodec,
      )) {
        // Unreachable: encoding the streamed value emits an error event.
      }
    })) as SseTransportError;
    assertEquals(err.message, "value encode failed");
    assertEquals(err.code, "E_ENCODE");
  } finally {
    await server.shutdown();
  }
});

test("transports: sse maxBodyBytes returns 413 surfaced by the client", async () => {
  const limited = await serve(sseHandler({ maxBodyBytes: 10 }));
  try {
    const err = (await assertRejects(async () => {
      for await (const _value of sseExecQuery(
        rawClient.Graph.simple("long body"),
        limited.baseUrl,
      )) {
        // Unreachable: request body is rejected with 413.
      }
    })) as SseTransportError;
    assertEquals(err.status, 413);
    assertEquals(err.code, "PayloadTooLarge");
  } finally {
    await limited.shutdown();
  }
});

// ---------------------------------------------------------------------------
// web
// ---------------------------------------------------------------------------

test("transports: web query/mutation/stream round-trip rich values through the codec", async () => {
  const codec = standardCodec();
  const server = await serve(webHandler({ codec }));
  const base = `${server.baseUrl}/api`;
  try {
    const payload = makePayload();
    const queryResult = await webExecQuery(client.Graph.echoQuery(payload), base, undefined, codec);
    assertRichPayload(queryResult, payload);

    const mutationResult = await webExecMutation(
      client.Graph.echoMutation(payload),
      base,
      undefined,
      codec,
    );
    assertRichPayload(mutationResult, payload);

    const streamResults: RichPayload[] = [];
    for await (const value of webExecStream(
      client.Graph.echoStream(payload),
      base,
      undefined,
      codec,
    )) {
      streamResults.push(value);
    }
    assertEquals(streamResults.length, 2);
    assertRichPayload(streamResults[0], payload);
    assertRichPayload(streamResults[1], { ...payload, bigint: 999n });
  } finally {
    await server.shutdown();
  }
});

test("transports: web GET preserves negative-looking strings and negative BigInt with standard codec", async () => {
  const codec = standardCodec();
  let method: string | null = null;
  const server = await serve(async (request) => {
    method = request.method;
    return await handleWeb(engine, request, { basePath: "/api", codec });
  });
  const base = `${server.baseUrl}/api`;
  const negBig = -12345678901234567890n;
  try {
    for (const value of ["-1", "-0", "-1.5", "-123", "-1e3"]) {
      method = null;
      const result = await webExecQuery(
        client.Graph.negStringQuery(value, negBig),
        base,
        undefined,
        codec,
      );
      assertEquals(method, "GET");
      assertEquals(result.value, value);
      assertEquals(result.negBig, negBig);
    }
  } finally {
    await server.shutdown();
  }
});

test("transports: web GET falls back to POST with already-encoded args and encodes once", async () => {
  let encodeCalls = 0;
  const spyCodec: TWebCodec = {
    encode: (value) => {
      encodeCalls++;
      return { wrapped: value };
    },
    decode: (value) => (value as { wrapped?: unknown }).wrapped,
  };
  const serverCodec: TWebCodec = {
    encode: (value) => ({ wrapped: value }),
    decode: (value) => (value as { wrapped?: unknown }).wrapped,
  };
  let method: string | null = null;
  let bodyText: string | undefined;
  const server = await serve(async (request) => {
    method = request.method;
    if (request.method === "POST") {
      bodyText = await request.clone().text();
    }
    return await handleWeb(engine, request, { basePath: "/api", codec: serverCodec });
  });
  const base = `${server.baseUrl}/api`;
  try {
    const short = await webExecQuery(client.Graph.simple("hello"), base, undefined, spyCodec);
    assertEquals(short, "hello");
    assertEquals(method, "GET");
    assertEquals(encodeCalls, 1);

    encodeCalls = 0;
    method = null;
    bodyText = undefined;
    const big = "a".repeat(3000);
    const long = await webExecQuery(client.Graph.simple(big), base, undefined, spyCodec);
    assertEquals(long, big);
    assertEquals(method, "POST");
    assertEquals(encodeCalls, 1);
    // Must be encoded exactly once (not double-wrapped).
    assertEquals(bodyText, JSON.stringify({ wrapped: [big] }));
  } finally {
    await server.shutdown();
  }
});

test("transports: AQF GET self-check rejects mangled wire and respects URL limits", () => {
  const normal = tryBuildGetUrl("http://localhost/api", ["Graph", "simple"], ["hello"]);
  assertEquals(
    normal?.toString(),
    "http://localhost/api/Graph.simple?" + stringifyJsonURL(["hello"]),
  );

  const mangled = tryBuildGetUrl("http://localhost/api", ["Graph", "simple"], ["hello"], {
    parse: () => ["mangled"],
  });
  assertEquals(mangled, undefined);

  const tooLong = tryBuildGetUrl("http://localhost/api", ["Graph", "simple"], ["hello"], {
    maxUrlLength: 10,
  });
  assertEquals(tooLong, undefined);
});

test("transports: web handleWeb enforces limits and malformed/decode 400s", async () => {
  const defaultLongUrl = new Request("http://localhost/api/Graph.simple?" + "a".repeat(9000));
  const defaultLongUrlResponse = await handleWeb(engine, defaultLongUrl, { basePath: "/api" });
  assertEquals(defaultLongUrlResponse.status, 414);
  const defaultLongUrlBody = await defaultLongUrlResponse.json();
  assertStringIncludes(defaultLongUrlBody.message, "maximum length");

  const tooLong = await handleWeb(
    engine,
    new Request(`http://localhost/api/Graph.simple?${stringifyJsonURL(["hello"])}`),
    { basePath: "/api", maxUrlLength: 10 },
  );
  assertEquals(tooLong.status, 414);
  assertEquals((await tooLong.json()).code, "UriTooLong");

  const tooBig = await handleWeb(
    engine,
    new Request("http://localhost/api/Graph.simple", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(["hello"]),
    }),
    { basePath: "/api", maxBodyBytes: 5 },
  );
  assertEquals(tooBig.status, 413);
  assertEquals((await tooBig.json()).code, "PayloadTooLarge");

  const defaultTooBig = await handleWeb(
    engine,
    new Request("http://localhost/api/Graph.simple", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "a".repeat(1024 * 1024 + 1),
    }),
    { basePath: "/api" },
  );
  assertEquals(defaultTooBig.status, 413);

  const decodeFailCodec: TWebCodec = {
    encode: (value) => value,
    decode: () => {
      throw new Error("decode boom");
    },
  };
  const decodeFail = await handleWeb(
    engine,
    new Request(`http://localhost/api/Graph.simple?${stringifyJsonURL(["hello"])}`),
    { basePath: "/api", codec: decodeFailCodec },
  );
  assertEquals(decodeFail.status, 400);
  assertEquals(await decodeFail.json(), { message: "decode boom" });
});

test("transports: web client surfaces decoded errors and server encode failures", async () => {
  const server = await serve(webHandler({ codec: wrappedCodec }));
  const base = `${server.baseUrl}/api`;
  try {
    const err = (await assertRejects(() =>
      webExecQuery(client.Graph.simple(42 as any), base, undefined, wrappedCodec),
    )) as WebTransportError;
    assertEquals(err instanceof WebTransportError, true);
    assertEquals(err.status, 400);
    assertStringIncludes(err.message, "Invalid arguments passed to root.Graph.simple");
    assertEquals(err.body, { message: "Invalid arguments passed to root.Graph.simple" });
  } finally {
    await server.shutdown();
  }

  const encodeFailCodec: TWebCodec = {
    encode: (value) => {
      if (Array.isArray(value)) {
        return value;
      }
      throw new Error("encode boom");
    },
    decode: (value) => value,
  };
  const healthyServer = await serve(webHandler({ codec: encodeFailCodec }));
  try {
    const err = (await assertRejects(() =>
      webExecQuery(
        client.Graph.simple("hi"),
        `${healthyServer.baseUrl}/api`,
        undefined,
        encodeFailCodec,
      ),
    )) as WebTransportError;
    assertEquals(err.status, 500);
    assertEquals(err.message, "encode boom");
    assertEquals(err.body, { message: "encode boom" });
  } finally {
    await healthyServer.shutdown();
  }
});
