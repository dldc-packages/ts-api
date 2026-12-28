import { queryToObject } from "../../client/query.ts";
import type { TQuery } from "../../client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { postEnvelope } from "../core/client.ts";
import { checkResponse } from "../core/errors.ts";
import { readSse } from "../core/sse.ts";

export { TransportError } from "../core/errors.ts";

/**
 * Execute a query over Server-Sent Events (SSE) and return an async iterable of
 * the decoded values the server streams back.
 *
 * The request is a POST whose body is `{ path, args }`; the optional `codec`
 * transforms `args`, each streamed value and error payloads. Defaults to
 * identity JSON.
 *
 * @param query The query to execute.
 * @param input The URL (or `Request`) to send the query to.
 * @param init Optional fetch options.
 * @param codec Optional codec for args/streamed values/errors.
 * @returns An async iterable of the streamed return values.
 */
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

/**
 * Consume the body of an SSE response as an async iterable of decoded values.
 *
 * - Every `message` event is JSON-parsed and decoded (via the identity, or
 *   `decode` when given) and yielded.
 * - If the server sends an `error` event, its codec-decoded payload is thrown
 *   as a {@link TransportError}.
 *
 * @param response A `text/event-stream` response.
 * @param decode Optional decoder applied to JSON-parsed event data.
 * @returns An async iterable of the streamed values.
 */
export async function* readSSE<T>(
  response: Response,
  decode: (value: unknown) => unknown = (value) => value,
): AsyncIterable<T> {
  yield* readSse<T>(response, decode);
}
