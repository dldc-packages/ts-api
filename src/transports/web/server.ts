import type { TQueryRequest } from "../../client/query.types.ts";
import type { TEngine, TExtendsContext } from "../../server/engine.ts";
import { GraphClientErreur } from "../../server/erreur.ts";
import { getEndpointResponseStructure } from "../../server/graph.ts";
import { resolveCodec } from "../core/codec.ts";
import { DEFAULT_MAX_BODY_BYTES, DEFAULT_WEB_MAX_URL_LENGTH } from "../core/constants.ts";
import {
  acceptsEventStream,
  checkTransport,
  transportKindFromStructure,
} from "../core/endpoint.ts";
import { TransportError, jsonErrorResponse } from "../core/errors.ts";
import { encodeJsonText, parseJsonText, readBodyText, urlTooLong } from "../core/http.ts";
import { decodePath } from "../core/json.ts";
import { createSseErrorResponse, createSseResponse } from "../core/sse.ts";
import { parseJsonURL } from "./helpers/jsonurl.ts";
import { resolveWebMarkerKinds, type TWebCodec, type TWebMarkerKinds } from "./types.ts";

/** Options for {@link handleWeb}. */
export interface TWebHandleOptions {
  /**
   * The URL path prefix to strip from the request pathname before decoding the
   * endpoint path. Defaults to `""` (no prefix).
   */
  basePath?: string;
  /**
   * An optional function that can extend the engine's context before resolvers
   * run, exactly like the `extendsCtx` argument of {@link TEngine.run} and
   * {@link TEngine.runIterable}.
   */
  extendsCtx?: TExtendsContext;
  /**
   * An optional custom encode / decode that transforms values into
   * JSON-compatible objects before they are serialized. Must match the codec
   * used by the client (see {@link TWebCodec}). Defaults to identity JSON.
   */
  codec?: TWebCodec;
  /** Maximum request body size in bytes (POST); defaults to 1 MiB (413). */
  maxBodyBytes?: number;
  /** Maximum accepted URL length (GET); defaults to 8192 (414). */
  maxUrlLength?: number;
  /**
   * Optional endpoint marker overrides mapping response marker builtin names
   * to `"query"`, `"mutation"` or `"stream"`. Merged with the web transport's
   * defaults (`QueryResult`, `MutationResult`, `StreamResult`).
   */
  markers?: TWebMarkerKinds;
}

/**
 * Handle a request coming from the web transport's client.
 *
 * The endpoint path is decoded from the URL (after stripping `basePath`) and
 * the args come from the JsonURL query string (GET requests, parsed with the
 * internal AQF implementation) or the JSON request body (POST requests) — in
 * both cases `codec.decode`d (default identity). Endpoints wrapped in a
 * configured marker (by default `QueryResult`) accept GET or POST;
 * `MutationResult` endpoints only POST; `StreamResult` endpoints only POST
 * with `Accept: text/event-stream`. Marker overrides can be supplied through
 * `markers`. Violations return 405/406, size limits 413 (body) / 414 (URL),
 * malformed/decode errors 400, resolver and encode failures 500. Error bodies
 * use the same codec when encodable with a plain JSON fallback. Streaming
 * errors are SSE `error` events encoded with the codec.
 *
 * @param engine The engine instance used to run the query.
 * @param request The request to handle.
 * @param options See {@link TWebHandleOptions}.
 * @returns A `Response` (JSON or `text/event-stream`).
 */
export async function handleWeb(
  engine: TEngine,
  request: Request,
  options: TWebHandleOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const path = decodeRequestPath(url.pathname, options.basePath);
  const streaming = acceptsEventStream(request);
  const codec = resolveCodec(options.codec);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_WEB_MAX_URL_LENGTH;

  // Enforce the transport kind declared by the endpoint's response marker
  // (by default QueryResult / MutationResult / StreamResult) instead of
  // trusting the request.
  const markers = resolveWebMarkerKinds(options.markers);
  const kind = transportKindFromStructure(
    getEndpointResponseStructure(engine.graph, path),
    markers,
  );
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

/** Decode the endpoint path from the request pathname, stripping `basePath`. */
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
    // Client-caused validation failures (e.g. invalid arguments) are 400;
    // resolver or output encoding failures are 500.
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
