import type { TQueryRequest } from "../../core/client/query.types.ts";
import { webCodec } from "../../codecs/web/mod.ts";
import type { TEngine, TExtendsContext } from "../../core/server/engine.ts";
import { GraphClientErreur } from "../../core/server/erreur.ts";
import { getEndpointResponseStructure } from "../../core/server/graph.ts";
import { TransportError, jsonErrorResponse } from "../core/errors.ts";
import { parseJsonText, readBodyText } from "../core/http.ts";
import { createSseErrorResponse, createSseResponse } from "../core/sse.ts";
import { DEFAULT_MAX_BODY_BYTES, DEFAULT_WEB_MAX_URL_LENGTH } from "./constants.ts";
import { parseJsonURL } from "./helpers/jsonurl.ts";
import { decodePath } from "./helpers/path.ts";
import { webKindFromStructure, type TWebCodec, type TWebEndpointKind } from "./types.ts";

export interface TWebHandleOptions {
  basePath?: string;
  extendsCtx?: TExtendsContext;
  codec?: TWebCodec;
  maxBodyBytes?: number;
  maxUrlLength?: number;
}

export async function handleWeb(
  engine: TEngine,
  request: Request,
  options: TWebHandleOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const path = decodeRequestPath(url.pathname, options.basePath);
  const streaming = acceptsEventStream(request);
  const codec = options.codec ?? webCodec;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_WEB_MAX_URL_LENGTH;

  const kind = webKindFromStructure(getEndpointResponseStructure(engine.graph, path));
  const violation = checkTransport(kind, request.method, streaming);
  if (violation) {
    return jsonErrorResponse(new Error(violation.message), violation.status, codec);
  }

  let args: unknown[];
  try {
    if (request.method === "GET") {
      if (url.toString().length > maxUrlLength) {
        throw urlTooLong(maxUrlLength);
      }
      args = readGetArgs(url, codec);
    } else {
      args = await readPostArgs(request, codec, maxBodyBytes);
    }
  } catch (error) {
    if (error instanceof TransportError && (error.status === 413 || error.status === 414)) {
      return jsonErrorResponse(error, error.status, codec);
    }
    if (streaming) {
      return createSseErrorResponse(error, codec);
    }
    return jsonErrorResponse(error, 400, codec);
  }

  const query = { path, args };
  if (streaming) {
    return streamResponse(engine, query, options, codec);
  }
  return jsonResponse(engine, query, options, codec);
}

function urlTooLong(maxUrlLength: number): TransportError {
  const message = `Request URL exceeds the maximum length of ${maxUrlLength}`;
  return new TransportError(message, {
    status: 414,
    code: "UriTooLong",
    body: { message, code: "UriTooLong" },
  });
}

function encodeJsonText(codec: TWebCodec, value: unknown): string {
  return JSON.stringify(codec.encode(value)) ?? "null";
}

function acceptsEventStream(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/event-stream");
}

interface TTransportViolation {
  status: number;
  message: string;
}

function checkTransport(
  kind: TWebEndpointKind | undefined,
  method: string,
  streaming: boolean,
): TTransportViolation | undefined {
  if (kind === undefined) {
    return undefined;
  }
  switch (kind) {
    case "query":
      if (streaming) {
        return {
          status: 406,
          message: "Only StreamResult endpoints can be streamed",
        };
      }
      if (method !== "GET" && method !== "POST") {
        return {
          status: 405,
          message: "QueryResult endpoints only accept GET or POST requests",
        };
      }
      return undefined;
    case "mutation":
      if (method !== "POST") {
        return {
          status: 405,
          message: "MutationResult endpoints only accept POST requests",
        };
      }
      if (streaming) {
        return {
          status: 406,
          message: "Only StreamResult endpoints can be streamed",
        };
      }
      return undefined;
    case "stream":
      if (method !== "POST") {
        return {
          status: 405,
          message: "StreamResult endpoints only accept POST requests",
        };
      }
      if (!streaming) {
        return {
          status: 406,
          message: "StreamResult endpoints must be called with Accept: text/event-stream",
        };
      }
      return undefined;
  }
}

function decodeRequestPath(pathname: string, basePath?: string): string[] {
  let rest = pathname;
  const prefix = normalizeBasePath(basePath);
  if (prefix) {
    if (rest === prefix) {
      rest = "";
    } else if (rest.startsWith(prefix + "/")) {
      rest = rest.slice(prefix.length);
    }
  }
  rest = rest.replace(/^\/+/, "");
  if (rest === "") {
    return [];
  }
  return decodePath(rest);
}

function normalizeBasePath(basePath?: string): string {
  if (!basePath || basePath === "/") {
    return "";
  }
  const withSlash = basePath.startsWith("/") ? basePath : "/" + basePath;
  return withSlash.replace(/\/+$/, "");
}

function readGetArgs(url: URL, codec: TWebCodec): unknown[] {
  const search = url.search;
  if (search === "" || search === "?") {
    return [];
  }
  const decoded = codec.decode(parseJsonURL(search));
  if (!Array.isArray(decoded)) {
    throw new Error("Query args in the URL must be an array");
  }
  return decoded;
}

async function readPostArgs(
  request: Request,
  codec: TWebCodec,
  maxBodyBytes: number,
): Promise<unknown[]> {
  const text = await readBodyText(request, maxBodyBytes);
  const decoded = codec.decode(parseJsonText(text));
  if (!Array.isArray(decoded)) {
    throw new Error("Request body must be a JSON array of args");
  }
  return decoded;
}

async function jsonResponse(
  engine: TEngine,
  query: TQueryRequest,
  options: TWebHandleOptions,
  codec: TWebCodec,
): Promise<Response> {
  try {
    const result = await engine.run(query, options.extendsCtx);
    const text = encodeJsonText(codec, result);
    return new Response(text, {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    return jsonErrorResponse(error, GraphClientErreur.has(error) ? 400 : 500, codec);
  }
}

function streamResponse(
  engine: TEngine,
  query: TQueryRequest,
  options: TWebHandleOptions,
  codec: TWebCodec,
): Response {
  const iterable = engine.runIterable(query, options.extendsCtx);
  return createSseResponse(iterable, codec);
}
