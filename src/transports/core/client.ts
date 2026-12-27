import { DEFAULT_MAX_URL_LENGTH } from "./constants.ts";
import { resolveCodec } from "./codec.ts";
import { checkResponse } from "./errors.ts";
import { buildEndpointUrl, tryBuildGetUrl } from "./json.ts";
import { readSse } from "./sse.ts";
import type { TCodec } from "../../wire/types.ts";

function buildHeaders(init: RequestInit | undefined, defaults: Record<string, string>): Headers {
  const headers = new Headers(defaults);
  if (init?.headers) {
    const userHeaders = new Headers(init.headers);
    userHeaders.forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

async function handleJsonResponse<T>(response: Response, codec: TCodec): Promise<T> {
  await checkResponse(response, (value) => codec.decode(value));
  const text = await response.text();
  return codec.decode(JSON.parse(text)) as T;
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
    headers: buildHeaders(init, { "Content-Type": "application/json" }),
  });
  return handleJsonResponse<T>(response, codec);
}

export interface TWebEndpointRequest {
  baseUrl: string;
  path: string[];
  args: unknown[];
  init?: RequestInit;
  codec?: TCodec;
  maxUrlLength?: number;
}

/**
 * Core implementation of a web query endpoint: encode args once, try a
 * self-checked AQF GET URL, otherwise POST the already-encoded args.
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
      headers: buildHeaders(init, { "Content-Type": "application/json" }),
    });
    return handleJsonResponse<T>(response, resolvedCodec);
  }
  return postEncodedJson<T>(buildEndpointUrl(baseUrl, path), encodedArgs, init, resolvedCodec);
}

/** Core implementation of a web mutation endpoint (POST-only). */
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

/** Core implementation of a web stream endpoint (POST SSE). */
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
    headers: buildHeaders(init, {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    }),
  });
  await checkResponse(response, (value) => resolvedCodec.decode(value));
  yield* readSse<T>(response, (value) => resolvedCodec.decode(value));
}

export interface TEnvelopeRequest {
  input: string | URL | Request;
  path: string[];
  args: unknown[];
  init?: RequestInit;
  codec?: TCodec;
}

async function postEnvelope(
  { input, path, args, init, codec }: TEnvelopeRequest,
  accept?: string,
): Promise<{ response: Response; codec: TCodec }> {
  const resolvedCodec = resolveCodec(codec);
  const encodedArgs = resolvedCodec.encode(args);
  const body = JSON.stringify({ path, args: encodedArgs });
  const defaults: Record<string, string> = {
    "Content-Type": "application/json",
    ...(accept !== undefined ? { Accept: accept } : {}),
  };
  const response = await fetch(input, {
    signal: init?.signal,
    method: "POST",
    body,
    ...init,
    headers: buildHeaders(init, defaults),
  });
  return { response, codec: resolvedCodec };
}

/** Core implementation of the HTTP transport client: plain POST envelope. */
export async function execHttpEnvelopeQuery<T>(request: TEnvelopeRequest): Promise<T> {
  const { response, codec } = await postEnvelope(request);
  return handleJsonResponse<T>(response, codec);
}

/** Core implementation of the SSE transport client: POST envelope + SSE read. */
export async function* execSseEnvelopeQuery<T>(request: TEnvelopeRequest): AsyncIterable<T> {
  const { response, codec } = await postEnvelope(request, "text/event-stream");
  await checkResponse(response, (value) => codec.decode(value));
  yield* readSse<T>(response, (value) => codec.decode(value));
}
