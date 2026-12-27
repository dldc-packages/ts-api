import { ARGS, PATH } from "../../client/constants.ts";
import type { TQuery } from "../../client/query.types.ts";
import type { ApiNode, ApiTree, ApiType } from "../../server/extract.ts";
import { execMutation, execQuery, execStream } from "../web/client.ts";
import type {
  MutationResult,
  QueryResult,
  StreamResult,
  TWebCodec,
  TWebEndpointKind,
} from "../web/types.ts";
import { standardCodecs } from "./codecs.ts";
import { STANDARD_PROTOCOL_VERSION, type TStandardDiscovery } from "./types.ts";

/**
 * Fetch and validate the standard transport's discovery document from
 * `baseUrl` (a plain `GET` with no endpoint path).
 *
 * @param baseUrl The API base URL (e.g. `https://api.example.com/api`).
 * @param init Optional fetch options (headers, signal, ...).
 * @returns The parsed discovery document.
 */
export async function fetchDiscovery(
  baseUrl: string,
  init?: RequestInit,
): Promise<TStandardDiscovery> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  const response = await fetch(baseUrl, {
    ...init,
    method: "GET",
    headers,
  });
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return parseDiscovery(await response.json());
}

function parseDiscovery(value: unknown): TStandardDiscovery {
  if (!isRecord(value)) {
    throw new Error("Invalid standard discovery document");
  }
  if (typeof value.protocolVersion !== "number") {
    throw new Error("Invalid standard discovery document: missing protocolVersion");
  }
  if (value.protocolVersion !== STANDARD_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported standard protocol version ${value.protocolVersion} (expected ${STANDARD_PROTOCOL_VERSION})`,
    );
  }
  if (typeof value.codec !== "string") {
    throw new Error("Invalid standard discovery document: missing codec");
  }
  if (
    !isRecord(value.api) ||
    !Array.isArray(value.api.entries) ||
    !Array.isArray(value.api.types)
  ) {
    throw new Error("Invalid standard discovery document: missing api tree");
  }
  return value as unknown as TStandardDiscovery;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Options for {@link createStandardClient}. */
export interface TStandardClientOptions {
  /**
   * Codec implementations keyed by advertised name. Entries override the
   * built-in `"json"` and `"superjson"` codecs. Use this to supply a custom
   * codec that the server advertises in its discovery document.
   */
  codecs?: Record<string, TWebCodec>;
  /** Fetch options used for the discovery request (headers, signal, ...). */
  init?: RequestInit;
}

/**
 * A client for a standard transport server, built from its discovery
 * document. It can execute any endpoint by its `path` and `args` without
 * importing the API's TypeScript types.
 */
export interface TStandardClient {
  readonly baseUrl: string;
  readonly discovery: TStandardDiscovery;
  /**
   * Execute a query or mutation endpoint by path, returning its decoded
   * result. Uses the discovery document to choose GET/URL-encoded args
   * (query) or POST (mutation).
   */
  exec<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  /**
   * Execute a stream endpoint by path and consume its values over
   * Server-Sent Events.
   */
  stream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}

/**
 * Fetch the discovery document from `baseUrl`, resolve the codec it
 * advertises, and return a client exposing raw `exec` / `stream` operations
 * keyed by endpoint path.
 *
 * @param baseUrl The API base URL (e.g. `https://api.example.com/api`).
 * @param options Optional codec overrides and discovery fetch options.
 */
export async function createStandardClient(
  baseUrl: string,
  options: TStandardClientOptions = {},
): Promise<TStandardClient> {
  const discovery = await fetchDiscovery(baseUrl, options.init);
  const codecs = { ...standardCodecs, ...options.codecs };
  const codec = codecs[discovery.codec];
  if (!codec) {
    throw new Error(`Unsupported codec "${discovery.codec}" in standard discovery document`);
  }
  const endpointKinds = indexEndpointKinds(discovery.api);

  return {
    baseUrl,
    discovery,
    async exec<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const kind = endpointKinds.get(pathKey(path));
      if (kind === "stream") {
        throw new Error(`Endpoint ${path.join(".")} is a stream; use stream() instead`);
      }
      if (kind === "mutation") {
        return await execMutation<T>(toQuery<MutationResult<T>>(path, args), baseUrl, init, codec);
      }
      return await execQuery<T>(toQuery<QueryResult<T>>(path, args), baseUrl, init, codec);
    },
    stream<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): AsyncIterable<T> {
      return execStream<T>(toQuery<StreamResult<T>>(path, args), baseUrl, init, codec);
    },
  };
}

function toQuery<R>(path: string[], args: unknown[]): TQuery<R> {
  return { [PATH]: path, [ARGS]: args } as unknown as TQuery<R>;
}

function pathKey(path: string[]): string {
  return JSON.stringify(path);
}

function indexEndpointKinds(api: ApiTree): Map<string, TWebEndpointKind | undefined> {
  const kinds = new Map<string, TWebEndpointKind | undefined>();
  const visit = (node: ApiNode) => {
    if (node.kind === "endpoint") {
      kinds.set(pathKey(node.path), endpointKindFromType(node.returns));
    } else {
      node.children.forEach(visit);
    }
  };
  api.entries.forEach(visit);
  return kinds;
}

function endpointKindFromType(type: ApiType): TWebEndpointKind | undefined {
  if (type.kind !== "builtin") {
    return undefined;
  }
  switch (type.name) {
    case "QueryResult":
      return "query";
    case "MutationResult":
      return "mutation";
    case "StreamResult":
      return "stream";
    default:
      return undefined;
  }
}
