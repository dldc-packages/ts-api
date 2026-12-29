/**
 * Typed client factory for the pokedex example.
 *
 * The API's Graph type is known ahead of time, so this uses the standard
 * preset's static client mode: `createStandardClient<{ Graph: Graph }>` still
 * fetches discovery and resolves the advertised `"web"` codec, but returns a
 * fully typed client with one method per endpoint (`Promise` for queries and
 * mutations, `AsyncIterable` for streams).
 */
import {
  createStandardClient,
  type TStandardClientOptions,
  type TStandardTypedClient,
} from "../../../src/standard/client.ts";
import type { Graph } from "../schema.ts";

/** The fully typed standard client for the pokedex Graph. */
export type TPokedexClient = TStandardTypedClient<{ Graph: Graph }>;

/**
 * Fetch discovery from `baseUrl` and return a typed client for the pokedex API.
 */
export function createClient(
  baseUrl: string,
  options?: TStandardClientOptions,
): Promise<TPokedexClient> {
  return createStandardClient<{ Graph: Graph }>(baseUrl, options);
}
