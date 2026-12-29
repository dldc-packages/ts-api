/**
 * Typed client wrapper for the pokedex example.
 *
 * The Graph type is known ahead of time, so static typed access uses the web
 * transport's typed `execQuery` / `execMutation` / `execStream` helpers with
 * the canonical web codec (`webCodec`), bound to the server base URL. No
 * discovery request is needed; the dynamic schema-less alternative is
 * `createStandardClient(baseUrl)` for servers whose API is only known at
 * runtime.
 */
import type { TQuery } from "../../../src/client/mod.ts";
import { webCodec } from "../../../src/codecs/web/mod.ts";
import {
  execMutation as webExecMutation,
  execQuery as webExecQuery,
  execStream as webExecStream,
} from "../../../src/transports/web/client.ts";
import type {
  MutationResult,
  QueryResult,
  StreamResult,
} from "../../../src/transports/web/types.ts";

/** The three typed exec functions bound to one server (see {@link createClient}). */
export interface TPokedexClient {
  /** Execute a `QueryResult` endpoint (GET, or POST when the URL is too long). */
  execQuery<T>(query: TQuery<QueryResult<T>>, init?: RequestInit): Promise<T>;
  /** Execute a `MutationResult` endpoint (POST). */
  execMutation<T>(query: TQuery<MutationResult<T>>, init?: RequestInit): Promise<T>;
  /** Consume a `StreamResult` endpoint over Server-Sent Events. */
  execStream<T>(query: TQuery<StreamResult<T>>, init?: RequestInit): AsyncIterable<T>;
}

/**
 * Bind the typed web transport helpers, base URL and `webCodec` to one
 * server.
 */
export function createClient(baseUrl: string): TPokedexClient {
  const execQuery = <T>(query: TQuery<QueryResult<T>>, init?: RequestInit): Promise<T> =>
    webExecQuery(query, baseUrl, init, webCodec);

  const execMutation = <T>(query: TQuery<MutationResult<T>>, init?: RequestInit): Promise<T> =>
    webExecMutation(query, baseUrl, init, webCodec);

  const execStream = <T>(query: TQuery<StreamResult<T>>, init?: RequestInit): AsyncIterable<T> =>
    webExecStream(query, baseUrl, init, webCodec);

  return { execQuery, execMutation, execStream };
}
