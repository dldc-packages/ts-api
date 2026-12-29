import {
  createStandardClient,
  type TStandardClientOptions,
  type TStandardTypedClient,
} from "../../../src/standard/client.ts";
import type { Graph } from "../schema.ts";

export type TPokedexClient = TStandardTypedClient<{ Graph: Graph }>;

export function createClient(baseUrl: string, options?: TStandardClientOptions): TPokedexClient {
  return createStandardClient<{ Graph: Graph }>(baseUrl, options);
}
