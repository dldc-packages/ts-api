/**
 * Client factory for the pokedex example.
 *
 * Uses the standard preset's schema-less discovery client:
 * `createStandardClient` fetches the protocol v2 discovery document, resolves
 * the advertised `"web"` codec automatically, and exposes `exec` / `stream`
 * calls keyed by endpoint path.
 */
import {
  createStandardClient,
  type TStandardClient,
  type TStandardClientOptions,
} from "../../../src/standard/client.ts";

/** The standard discovery client bound to one server. */
export type TPokedexClient = TStandardClient;

/**
 * Fetch discovery from `baseUrl` and return a client for the pokedex API.
 */
export function createClient(
  baseUrl: string,
  options?: TStandardClientOptions,
): Promise<TPokedexClient> {
  return createStandardClient(baseUrl, options);
}
