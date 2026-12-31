import {
  CodecErreur,
  TGP_PROTOCOL_VERSION,
  createCodecError,
  decodePath,
  parseGetQuery,
  webCodecDecodeArgs,
  webCodecEncode,
  type ApiTree,
  type TGPCodecName,
  type TGPDiscovery,
  type TGPGetMode,
  type TTemporalNamespace,
  type TWebCodecOptions,
} from "typed-graph-protocol";
import type { TExtendsContext, TEngine } from "./core/server/engine.ts";
import { GraphClientErreur } from "./core/server/erreur.ts";
import { extractApi } from "./core/server/extract.ts";
import { getEndpointFunctionStructure } from "./core/server/graph.ts";

export interface TTgpDiscoveryOptions {
  codec?: TGPCodecName;
  getSupport?: TGPGetMode;
}

export interface TTgpHandleOptions extends TTgpDiscoveryOptions {
  basePath?: string;
  extendsCtx?: TExtendsContext;
  maxBodyBytes?: number;
  maxUrlLength?: number;
  temporal?: TTemporalNamespace;
  maxDepth?: number;
  maxNodes?: number;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_MAX_URL_LENGTH = 8192;
const TGP_NAME = /^[A-Za-z0-9_~-]+$/;

interface TResolvedCodec {
  name: TGPCodecName;
  encodeData(value: unknown): unknown;
  decodeArgs(envelope: unknown): unknown[];
  decodeGetQuery(query: string): unknown[];
}

interface TEngineCache {
  api?: ApiTree;
  discoveries?: Map<string, TGPDiscovery>;
}

const engineCache = new WeakMap<TEngine, TEngineCache>();

function cacheFor(engine: TEngine): TEngineCache {
  let cache = engineCache.get(engine);
  if (!cache) {
    cache = {};
    engineCache.set(engine, cache);
  }
  return cache;
}

function resolveCodecName(value: unknown): TGPCodecName {
  if (value === "web" || value === "json") {
    return value;
  }
  const name =
    typeof value === "string"
      ? value
      : value !== null &&
          typeof value === "object" &&
          typeof (value as { name?: unknown }).name === "string"
        ? (value as { name: string }).name
        : String(value);
  throw new Error(`Unsupported codec ${JSON.stringify(name)} (expected "web" or "json")`);
}

function resolveGetSupport(value: unknown): TGPGetMode {
  if (value === "never" || value === "emptyOnly" || value === "urlEncoded") {
    return value;
  }
  throw new Error(
    `Unsupported getSupport ${JSON.stringify(String(value))} (expected "never", "emptyOnly" or "urlEncoded")`,
  );
}

function getApiTree(engine: TEngine): ApiTree {
  const cache = cacheFor(engine);
  if (!cache.api) {
    cache.api = extractApi(engine.graph, engine.entries);
  }
  return cache.api;
}

function getCachedDiscovery(
  engine: TEngine,
  codec: TGPCodecName,
  getSupport: TGPGetMode,
): TGPDiscovery {
  const cache = cacheFor(engine);
  if (!cache.discoveries) {
    cache.discoveries = new Map();
  }
  const key = `${codec}:${getSupport}`;
  let discovery = cache.discoveries.get(key);
  if (!discovery) {
    discovery = {
      protocolVersion: TGP_PROTOCOL_VERSION,
      codec,
      getSupport,
      api: getApiTree(engine),
    };
    cache.discoveries.set(key, discovery);
  }
  return discovery;
}

function findEndpointType(api: ApiTree, path: string[]) {
  const entry = api.entries.find((node) => node.name === path[0]);
  let children = entry?.children;
  for (let index = 1; index < path.length; index++) {
    const node = children?.find((child) => child.name === path[index]);
    if (!node) {
      return undefined;
    }
    if (index === path.length - 1) {
      return node.kind === "endpoint" ? node.type : undefined;
    }
    children = node.kind === "namespace" ? node.children : undefined;
  }
  return undefined;
}

export function createTgpDiscovery(
  engine: TEngine,
  options: TTgpDiscoveryOptions = {},
): TGPDiscovery {
  const codec = resolveCodecName(options.codec ?? "web");
  const getSupport = resolveGetSupport(options.getSupport ?? "urlEncoded");
  return getCachedDiscovery(engine, codec, getSupport);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function invalidJsonEnvelope(reason: string): never {
  throw createCodecError(`Invalid JSON endpoint envelope: ${reason}`, { code: "InvalidResult" });
}

function decodeJsonArgs(envelope: unknown): unknown[] {
  if (!isPlainObject(envelope) || !hasOwn(envelope, "args")) {
    return invalidJsonEnvelope("expected an object with an args property");
  }
  const keys = hasOwn(envelope, "meta") ? ["args", "meta"] : ["args"];
  const actualKeys = Object.keys(envelope);
  if (actualKeys.length !== keys.length || !keys.every((key) => hasOwn(envelope, key))) {
    return invalidJsonEnvelope("envelope must contain only args and optional meta");
  }
  if (!Array.isArray(envelope.args)) {
    return invalidJsonEnvelope("args must be an array");
  }
  return envelope.args;
}

function resolveCodec(name: TGPCodecName, options: TTgpHandleOptions): TResolvedCodec {
  if (name === "json") {
    return {
      name,
      encodeData: (value) => ({ data: value }),
      decodeArgs: decodeJsonArgs,
      decodeGetQuery: (query) => parseGetQuery(query, { codec: "json" }).args,
    };
  }
  const webOptions: TWebCodecOptions = {
    temporal: options.temporal,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
  };
  function decodeGetQuery(query: string): unknown[] {
    const parsed = parseGetQuery(query, { codec: "web" });
    const envelope =
      parsed.meta === undefined ? { args: parsed.args } : { args: parsed.args, meta: parsed.meta };
    return webCodecDecodeArgs(envelope, webOptions);
  }
  return {
    name,
    encodeData: (value) => webCodecEncode(value, webOptions),
    decodeArgs: (envelope) => webCodecDecodeArgs(envelope, webOptions),
    decodeGetQuery,
  };
}

class TServerError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  const codecCode = CodecErreur.get(error)?.code;
  if (codecCode !== undefined) {
    return codecCode;
  }
  if (error !== null && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) {
      return code;
    }
  }
  return undefined;
}

function errorPayload(error: unknown): { message: string; code?: string } {
  const message = errorMessage(error);
  const code = errorCode(error);
  return code === undefined ? { message } : { message, code };
}

function jsonErrorResponse(error: unknown, status: number, headers?: HeadersInit): Response {
  const resultHeaders = new Headers(headers);
  if (!resultHeaders.has("Content-Type")) {
    resultHeaders.set("Content-Type", "application/json");
  }
  return new Response(JSON.stringify(errorPayload(error)), { status, headers: resultHeaders });
}

function payloadTooLarge(maxBodyBytes: number): TServerError {
  return new TServerError(
    413,
    `Request body exceeds the maximum size of ${maxBodyBytes} bytes`,
    "PayloadTooLarge",
  );
}

function urlTooLong(maxUrlLength: number): TServerError {
  return new TServerError(
    414,
    `Request URL exceeds the maximum length of ${maxUrlLength}`,
    "UriTooLong",
  );
}

function normalizeBasePath(basePath?: string): string {
  if (!basePath || basePath === "/") {
    return "";
  }
  const withSlash = basePath.startsWith("/") ? basePath : "/" + basePath;
  return withSlash.replace(/\/+$/, "");
}

type TRoute = { kind: "discovery" } | { kind: "endpoint"; path: string[] };

function resolveRoute(url: URL, basePath?: string): TRoute {
  const pathname = url.pathname;
  const prefix = normalizeBasePath(basePath);
  let rest: string;
  if (prefix) {
    if (pathname === prefix || pathname === prefix + "/") {
      return { kind: "discovery" };
    }
    if (!pathname.startsWith(prefix + "/")) {
      return { kind: "endpoint", path: [] };
    }
    rest = pathname.slice(prefix.length + 1);
  } else {
    rest = pathname.replace(/^\/+/, "");
  }
  if (rest === "") {
    return { kind: "discovery" };
  }
  let path: string[];
  try {
    path = decodePath(rest);
  } catch {
    path = [];
  }
  return { kind: "endpoint", path };
}

function parseMediaTypes(header: string): string[] {
  return header
    .split(",")
    .map((part) => part.split(";")[0].trim().toLowerCase())
    .filter((part) => part.length > 0);
}

function acceptsEventStream(request: Request): boolean {
  const header = request.headers.get("accept");
  if (header === null) {
    return false;
  }
  return parseMediaTypes(header).includes("text/event-stream");
}

function acceptsJson(request: Request): boolean {
  const header = request.headers.get("accept");
  if (header === null || header.trim() === "") {
    return true;
  }
  const types = parseMediaTypes(header);
  return types.some(
    (type) => type === "application/json" || type === "application/*" || type === "*/*",
  );
}

async function readBodyText(request: Request, maxBodyBytes: number): Promise<string> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      throw payloadTooLarge(maxBodyBytes);
    }
  }
  if (!request.body) {
    return "";
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel().catch(() => {});
        throw payloadTooLarge(maxBodyBytes);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  if (chunks.length === 0) {
    return "";
  }
  if (chunks.length === 1) {
    return new TextDecoder().decode(chunks[0]);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function readGetArgs(url: URL, getSupport: TGPGetMode, codec: TResolvedCodec): unknown[] {
  const search = url.search;
  if (getSupport === "emptyOnly") {
    if (search !== "" && search !== "?") {
      throw new TServerError(
        400,
        'GET query string is not allowed with getSupport "emptyOnly"',
        "InvalidQuery",
      );
    }
    return [];
  }
  if (getSupport === "never") {
    throw new TServerError(405, "GET requests are not supported by this API", "MethodNotAllowed");
  }
  return codec.decodeGetQuery(search);
}

async function readPostArgs(
  request: Request,
  codec: TResolvedCodec,
  maxBodyBytes: number,
): Promise<unknown[]> {
  const text = await readBodyText(request, maxBodyBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TServerError(400, "Invalid JSON body", "InvalidJson");
  }
  return codec.decodeArgs(parsed);
}

const encoder = new TextEncoder();

function encodeSseEvent(event: string, data: string): Uint8Array {
  const lines = data.split(/\r?\n/);
  let block = `event: ${event}\n`;
  for (const line of lines) {
    block += `data: ${line}\n`;
  }
  block += "\n";
  return encoder.encode(block);
}

function sseHeaders(): Headers {
  return new Headers({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
}

function createSseResponse(iterable: AsyncIterable<unknown>, codec: TResolvedCodec): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let errored = false;
      try {
        for await (const value of iterable) {
          try {
            const encoded = codec.encodeData(value);
            const data = JSON.stringify(encoded) ?? "null";
            controller.enqueue(encodeSseEvent("message", data));
          } catch (error) {
            errored = true;
            controller.enqueue(encodeSseEvent("error", JSON.stringify(errorPayload(error))));
            break;
          }
        }
      } catch (error) {
        if (!errored) {
          controller.enqueue(encodeSseEvent("error", JSON.stringify(errorPayload(error))));
        }
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: sseHeaders() });
}

function createSseErrorResponse(error: unknown): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encodeSseEvent("error", JSON.stringify(errorPayload(error))));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: sseHeaders() });
}

async function jsonEndpointResponse(
  engine: TEngine,
  query: { path: string[]; args: unknown[] },
  options: TTgpHandleOptions,
  codec: TResolvedCodec,
): Promise<Response> {
  try {
    const result = await engine.run(query, options.extendsCtx);
    const encoded = codec.encodeData(result);
    const text = JSON.stringify(encoded) ?? "null";
    return new Response(text, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const status =
      error instanceof TServerError ? error.status : GraphClientErreur.has(error) ? 400 : 500;
    return jsonErrorResponse(error, status);
  }
}

export async function handleTgp(
  engine: TEngine,
  request: Request,
  options: TTgpHandleOptions = {},
): Promise<Response> {
  const codecName = resolveCodecName(options.codec ?? "web");
  const getSupport = resolveGetSupport(options.getSupport ?? "urlEncoded");
  const codec = resolveCodec(codecName, options);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const url = new URL(request.url);
  const route = resolveRoute(url, options.basePath);

  if (route.kind === "discovery") {
    if (request.method !== "GET") {
      return jsonErrorResponse(
        new TServerError(405, "Discovery endpoint only accepts GET requests", "MethodNotAllowed"),
        405,
        { Allow: "GET" },
      );
    }
    return Response.json(getCachedDiscovery(engine, codecName, getSupport));
  }

  const validPath = route.path.length > 0 && route.path.every((segment) => TGP_NAME.test(segment));
  const fnStructure = validPath
    ? getEndpointFunctionStructure(engine.graph, route.path)
    : undefined;
  if (!fnStructure) {
    const requested = route.path.length > 0 ? route.path.join(".") : url.pathname;
    return jsonErrorResponse(
      new TServerError(404, `Unknown endpoint: ${requested}`, "NotFound"),
      404,
    );
  }

  const kind = findEndpointType(getApiTree(engine), route.path) ?? fnStructure.type;
  const method = request.method.toUpperCase();

  if (kind === "mutation") {
    if (method !== "POST") {
      return jsonErrorResponse(
        new TServerError(405, "Mutation endpoints only accept POST requests", "MethodNotAllowed"),
        405,
        { Allow: "POST" },
      );
    }
  } else if (method !== "GET" && method !== "POST") {
    const allow = getSupport === "never" ? "POST" : "GET, POST";
    return jsonErrorResponse(
      new TServerError(
        405,
        allow === "POST"
          ? "Endpoints only accept POST requests"
          : "Endpoint only accepts GET or POST requests",
        "MethodNotAllowed",
      ),
      405,
      { Allow: allow },
    );
  }

  if (method === "GET" && getSupport === "never") {
    return jsonErrorResponse(
      new TServerError(405, "GET requests are not supported by this API", "MethodNotAllowed"),
      405,
      { Allow: "POST" },
    );
  }

  if (kind === "stream") {
    if (!acceptsEventStream(request)) {
      return jsonErrorResponse(
        new TServerError(
          406,
          "Stream endpoints must be called with Accept: text/event-stream",
          "NotAcceptable",
        ),
        406,
      );
    }
  } else if (!acceptsJson(request)) {
    return jsonErrorResponse(
      new TServerError(
        406,
        "Query and mutation endpoints require Accept: application/json",
        "NotAcceptable",
      ),
      406,
    );
  }

  if (method === "GET" && url.toString().length > maxUrlLength) {
    return jsonErrorResponse(urlTooLong(maxUrlLength), 414);
  }

  let args: unknown[];
  try {
    args =
      method === "GET"
        ? readGetArgs(url, getSupport, codec)
        : await readPostArgs(request, codec, maxBodyBytes);
  } catch (error) {
    if (error instanceof TServerError && (error.status === 413 || error.status === 414)) {
      return jsonErrorResponse(error, error.status);
    }
    if (kind === "stream" && method === "GET") {
      return createSseErrorResponse(error);
    }
    const status = error instanceof TServerError ? error.status : 400;
    return jsonErrorResponse(error, status);
  }

  const query = { path: route.path, args };
  if (kind === "stream") {
    const iterable = engine.runIterable(query, options.extendsCtx);
    return createSseResponse(iterable, codec);
  }
  return await jsonEndpointResponse(engine, query, options, codec);
}
