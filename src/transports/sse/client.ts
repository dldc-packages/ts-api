import { queryToObject } from "../../core/client/query.ts";
import type { TQuery } from "../../core/client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { postEnvelope } from "../core/client.ts";
import { checkResponse } from "../core/errors.ts";
import { readSse } from "../core/sse.ts";

export { TransportError } from "../core/errors.ts";

export async function* execQuery<T>(
  query: TQuery<T>,
  input: string | URL | Request,
  init?: RequestInit,
  codec?: TCodec,
): AsyncIterable<T> {
  const { args, path } = queryToObject(query);
  const { response, codec: resolvedCodec } = await postEnvelope(
    { input, path, args, init, codec },
    "text/event-stream",
  );
  await checkResponse(response, (value) => resolvedCodec.decode(value));
  yield* readSse<T>(response, (value) => resolvedCodec.decode(value));
}

export async function* readSSE<T>(
  response: Response,
  decode: (value: unknown) => unknown = (value) => value,
): AsyncIterable<T> {
  yield* readSse<T>(response, decode);
}
