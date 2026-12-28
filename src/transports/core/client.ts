import type { TCodec } from "../../codecs/shared/types.ts";
import { resolveCodec } from "./codec.ts";
import { checkResponse } from "./errors.ts";

export function buildTransportHeaders(
  init: RequestInit | undefined,
  defaults: Record<string, string>,
): Headers {
  const headers = new Headers(defaults);
  if (init?.headers) {
    const userHeaders = new Headers(init.headers);
    userHeaders.forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

export async function decodeJsonResponse<T>(response: Response, codec: TCodec): Promise<T> {
  await checkResponse(response, (value) => codec.decode(value));
  const text = await response.text();
  return codec.decode(JSON.parse(text)) as T;
}

export interface TEnvelopeRequest {
  input: string | URL | Request;
  path: string[];
  args: unknown[];
  init?: RequestInit;
  codec?: TCodec;
}

export async function postEnvelope(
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
    headers: buildTransportHeaders(init, defaults),
  });
  return { response, codec: resolvedCodec };
}
