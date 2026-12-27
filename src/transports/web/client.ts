import { queryToObject } from "../../client/query.ts";
import type { TQuery } from "../../client/query.types.ts";
import { execWebMutation, execWebQuery, execWebStream } from "../core/client.ts";
import type { MutationResult, QueryResult, StreamResult, TWebCodec } from "./types.ts";

export { TransportError } from "../core/errors.ts";

/**
 * Execute a query endpoint and resolve to its returned value.
 *
 * The args are encoded once with the codec, then AQF-encoded into a GET when
 * the URL stays within the client limit and the wire self-check succeeds;
 * otherwise the already-encoded args are POSTed. The codec also decodes the
 * result. Defaults to identity JSON.
 *
 * @param query The query to execute.
 * @param baseUrl The base URL the endpoint path is appended to.
 * @param init Optional fetch options.
 * @param codec Optional custom encode / decode (see {@link TWebCodec}).
 * @returns The returned value of the endpoint.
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
 *
 * @param query The mutation query to execute.
 * @param baseUrl The base URL the endpoint path is appended to.
 * @param init Optional fetch options.
 * @param codec Optional custom encode / decode (see {@link TWebCodec}).
 * @returns The returned value of the endpoint.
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
 *
 * @param query The stream query to execute.
 * @param baseUrl The base URL the endpoint path is appended to.
 * @param init Optional fetch options.
 * @param codec Optional custom encode / decode (see {@link TWebCodec}).
 * @returns An async iterable of the streamed values.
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
