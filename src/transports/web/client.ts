import { queryToObject } from "../../core/client/query.ts";
import type { TQuery } from "../../core/client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { webCodec } from "../../codecs/web/mod.ts";
import { buildTransportHeaders, decodeJsonResponse } from "../core/client.ts";
import { checkResponse } from "../core/errors.ts";
import { readSse } from "../core/sse.ts";
import { DEFAULT_MAX_URL_LENGTH } from "./constants.ts";
import { tryBuildGetUrl } from "./helpers/getUrl.ts";
import { buildEndpointUrl } from "./helpers/path.ts";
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

export async function execWebQuery<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
  maxUrlLength,
}: TWebEndpointRequest): Promise<T> {
  const resolvedCodec = codec ?? webCodec;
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

export async function execWebMutation<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
}: TWebEndpointRequest): Promise<T> {
  const resolvedCodec = codec ?? webCodec;
  const encodedArgs = resolvedCodec.encode(args);
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, resolvedCodec);
}

export async function* execWebStream<T>({
  baseUrl,
  path,
  args,
  init,
  codec,
}: TWebEndpointRequest): AsyncIterable<T> {
  const resolvedCodec = codec ?? webCodec;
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

export async function execQuery<T>(
  query: TQuery<QueryResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  return await execWebQuery<T>({ baseUrl, path, args, init, codec });
}

export function execMutation<T>(
  query: TQuery<MutationResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  return execWebMutation<T>({ baseUrl, path, args, init, codec });
}

export async function* execStream<T>(
  query: TQuery<StreamResult<T>>,
  baseUrl: string,
  init?: RequestInit,
  codec?: TWebCodec,
): AsyncIterable<T> {
  const { args, path } = queryToObject(query);
  yield* execWebStream<T>({ baseUrl, path, args, init, codec });
}
