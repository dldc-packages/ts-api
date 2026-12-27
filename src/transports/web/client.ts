import { queryToObject } from "../../client/query.ts";
import type { TQuery } from "../../client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { buildTransportHeaders, decodeJsonResponse } from "../core/client.ts";
import { resolveCodec } from "../core/codec.ts";
import { DEFAULT_MAX_URL_LENGTH } from "../core/constants.ts";
import { checkResponse } from "../core/errors.ts";
import { buildEndpointUrl } from "../core/json.ts";
import { readSse } from "../core/sse.ts";
import { tryBuildGetUrl } from "./helpers/getUrl.ts";
import type { MutationResult, QueryResult, StreamResult, TWebCodec } from "./types.ts";

export { TransportError } from "../core/errors.ts";

export interface TWebEndpointRequest {
  baseUrl: string;
  path: string[];
  args: unknown[];
  init?: RequestInit;
  codec?: TCodec;
  maxUrlLength?: number;
}

async function postEncodedJson<T>(
  url: URL,
  encodedArgs: unknown,
  init: RequestInit | undefined,
  codec: TCodec,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    method: "POST",
    body: JSON.stringify(encodedArgs),
    headers: buildTransportHeaders(init, { "Content-Type": "application/json" }),
  });
  return decodeJsonResponse<T>(response, codec);
}

/**
 * Web query endpoint: encode args once, try a self-checked AQF GET URL,
 * otherwise POST the already-encoded args.
 */
export async function execWebQuery<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
  maxUrlLength,
}: TWebEndpointRequest): Promise<T> {
  const resolvedCodec = resolveCodec(codec);
  const encodedArgs = resolvedCodec.encode(args);
  const getUrl = tryBuildGetUrl(baseUrl, path, encodedArgs, {
    maxUrlLength: maxUrlLength ?? DEFAULT_MAX_URL_LENGTH,
  });
  if (getUrl) {
    const response = await fetch(getUrl, {
      ...init,
      method: "GET",
      headers: buildTransportHeaders(init, { "Content-Type": "application/json" }),
    });
    return decodeJsonResponse<T>(response, resolvedCodec);
  }
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, resolvedCodec);
}

/** Web mutation endpoint (POST-only). */
export async function execWebMutation<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
}: TWebEndpointRequest): Promise<T> {
  const resolvedCodec = resolveCodec(codec);
  const encodedArgs = resolvedCodec.encode(args);
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, resolvedCodec);
}

/** Web stream endpoint (POST SSE). */
export async function* execWebStream<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
}: TWebEndpointRequest): AsyncIterable<T> {
  const resolvedCodec = resolveCodec(codec);
  const encodedArgs = resolvedCodec.encode(args);
  const response = await fetch(buildEndpointUrl(baseUrl, path), {
    ...init,
    method: "POST",
    body: JSON.stringify(encodedArgs),
    headers: buildTransportHeaders(init, {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    }),
  });
  await checkResponse(response, (value) => resolvedCodec.decode(value));
  yield* readSse<T>(response, (value) => resolvedCodec.decode(value));
}

/**
 * Execute a query endpoint and resolve to its returned value.
 *
 * The args are encoded once with the codec, then AQF-encoded into a GET when
 * the URL stays within the client limit and the wire self-check succeeds;
 * otherwise the already-encoded args are POSTed. The codec also decodes the
 * result. Defaults to identity JSON.
 */
export async function execQuery<T>(
  query: TQuery<QueryResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  return await execWebQuery<T>({ baseUrl, path, args, init, codec });
}

/**
 * Execute a mutation endpoint with a POST request whose body is the
 * codec-encoded `args` array (the path travels in the URL), and resolve to the
 * decoded result.
 */
export function execMutation<T>(
  query: TQuery<MutationResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  return execWebMutation<T>({ baseUrl, path, args, init, codec });
}

/**
 * Execute a streaming endpoint over Server-Sent Events and return an async
 * iterable of the decoded values the server streams back.
 *
 * The request is always a POST whose body is the codec-encoded `args` array,
 * with `Accept: text/event-stream`. Each `message` event and `error` event
 * payload is decoded with the codec; server errors are thrown as a
 * {@link TransportError}.
 */
export async function* execStream<T>(
  query: TQuery<StreamResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): AsyncIterable<T> {
  const { args, path } = queryToObject(query);
  yield* execWebStream<T>({ baseUrl, path, args, init, codec });
}
