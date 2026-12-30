import {
  execMutation,
  execQuery,
  execStream,
  getDiscovery,
  query,
  queryToObject,
  type TGPDiscovery,
  type TGPExecOptions,
  type TQuery,
} from "../../../src/index.ts";
import type { ListPokemonParams, Pokemon } from "../schema.ts";
import type { Graph } from "../schema.ts";

const q = query<{ Graph: Graph }>();

export interface TPokedexClient {
  readonly baseUrl: string;
  getDiscovery(): Promise<TGPDiscovery>;
  Graph: {
    pokedex: {
      list(params?: ListPokemonParams): Promise<Pokemon[]>;
      byId(id: string): Promise<Pokemon | null>;
      catch(name: string, shiny?: boolean): Promise<Pokemon>;
      release(id: string): Promise<Pokemon | null>;
      search(name: string): AsyncIterable<Pokemon>;
    };
  };
}

interface TClientState {
  discovery: TGPDiscovery;
  options: TGPExecOptions;
}

export function createClient(baseUrl: string): TPokedexClient {
  let pending: Promise<TClientState> | undefined;

  function load(): Promise<TClientState> {
    if (!pending) {
      const request = getDiscovery(baseUrl).then((discovery) => ({
        discovery,
        options: {
          codec: discovery.codec ?? "json",
          getSupport: discovery.getSupport ?? "emptyOnly",
        },
      }));
      pending = request;
      void request.catch(() => {
        if (pending === request) {
          pending = undefined;
        }
      });
    }
    return pending;
  }

  async function runQuery<R>(descriptor: TQuery<R>): Promise<R> {
    const { path, args } = queryToObject(descriptor);
    const { options } = await load();
    return await execQuery<R>(baseUrl, path, args, options);
  }

  async function runMutation<R>(descriptor: TQuery<R>): Promise<R> {
    const { path, args } = queryToObject(descriptor);
    const { options } = await load();
    return await execMutation<R>(baseUrl, path, args, options);
  }

  async function* runStream<R>(descriptor: TQuery<R>): AsyncIterable<R> {
    const { path, args } = queryToObject(descriptor);
    const { options } = await load();
    yield* execStream<R>(baseUrl, path, args, options);
  }

  return {
    baseUrl,
    async getDiscovery() {
      return (await load()).discovery;
    },
    Graph: {
      pokedex: {
        list: (params) => runQuery(q.Graph.pokedex.list(params)),
        byId: (id) => runQuery(q.Graph.pokedex.byId(id)),
        catch: (name, shiny) => runMutation(q.Graph.pokedex.catch(name, shiny)),
        release: (id) => runMutation(q.Graph.pokedex.release(id)),
        search: (name) => runStream(q.Graph.pokedex.search(name)),
      },
    },
  };
}
