import { ARGS, PATH } from "../client/constants.ts";
import type { TQuery } from "../client/query.types.ts";
import type { ApiNode, ApiTree, ApiType } from "../server/extract.ts";
import { checkResponse } from "../transports/core/errors.ts";
import { execMutation, execQuery, execStream } from "../transports/web/client.ts";
import {
  WEB_MARKER_KINDS,
  type MutationResult,
  type QueryResult,
  type StreamResult,
  type TWebCodec,
  type TWebEndpointKind,
  type TWebMarkerKinds,
} from "../transports/web/types.ts";
import { jsonCodec } from "../codecs/json/mod.ts";
import {
  createWebCodec,
  type TNamedCodec,
  type TTemporalNamespace,
  type TWebCustomTypeInput,
} from "../codecs/web/mod.ts";
import { STANDARD_PROTOCOL_VERSION, type TStandardDiscovery } from "./types.ts";

/**
 * Fetch and validate the standard preset's discovery document from
 * `baseUrl` (a plain `GET` with no endpoint path).
 *
 * @param baseUrl The API base URL (e.g. `https://api.example.com/api`).
 * @param init Optional fetch options (headers, signal, ...).
 * @returns The parsed protocol v2 discovery document.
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
  await checkResponse(response);
  let value: unknown;
  try {
    value = await response.json();
  } catch (cause) {
    throw new Error("Invalid standard discovery document: malformed JSON", { cause });
  }
  return parseDiscovery(value);
}

function parseDiscovery(value: unknown): TStandardDiscovery {
  if (!isRecord(value)) {
    throw new Error("Invalid standard discovery document");
  }
  if (!("protocolVersion" in value)) {
    throw new Error("Invalid standard discovery document: missing protocolVersion");
  }
  if (typeof value.protocolVersion !== "number") {
    throw new Error("Invalid standard discovery document: protocolVersion must be a number");
  }
  if (value.protocolVersion !== STANDARD_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported standard protocol version ${value.protocolVersion} (expected ${STANDARD_PROTOCOL_VERSION})`,
    );
  }
  if (typeof value.codec !== "string" || value.codec.trim().length === 0) {
    throw new Error("Invalid standard discovery document: codec must be a non-empty string");
  }
  if (
    !isRecord(value.api) ||
    !Array.isArray(value.api.entries) ||
    !Array.isArray(value.api.types)
  ) {
    throw new Error("Invalid standard discovery document: missing api tree");
  }
  return {
    ...value,
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: value.codec,
    api: value.api as unknown as ApiTree,
  } as TStandardDiscovery;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Options for {@link createStandardClient}. */
export interface TStandardClientOptions {
  /**
   * Codec implementations keyed by advertised name. Entries override the
   * built-in `"web"` / `"json"` codecs or supply a custom codec advertised by
   * the server.
   */
  codecs?: Readonly<Record<string, TNamedCodec | TWebCodec>>;
  /** Temporal constructors used when auto-building the `"web"` codec. */
  temporal?: TTemporalNamespace;
  /** Extra custom type descriptors for the auto-built `"web"` codec. */
  customTypes?: readonly TWebCustomTypeInput[];
  /** Fetch options used for the discovery request (headers, signal, ...). */
  init?: RequestInit;
  /** Maximum nesting depth for codec encode/decode limits. */
  maxDepth?: number;
  /** Maximum node count for codec encode/decode limits. */
  maxNodes?: number;
}

/**
 * A client for a standard preset server, built from its discovery
 * document. It can execute any endpoint by its `path` and `args` without
 * importing the API's TypeScript types.
 */
export interface TStandardClient {
  readonly baseUrl: string;
  readonly discovery: TStandardDiscovery;
  /**
   * Execute a query or mutation endpoint by path, returning its decoded
   * result. Uses the standard endpoint markers to choose GET/URL-encoded args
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
 * advertises, and return a schema-less client with raw `exec` / `stream`
 * operations keyed by endpoint path.
 *
 * For a Graph type known ahead of time, use the typed web transport helpers
 * (`query<Types>()` + `execQuery` / `execMutation` / `execStream`) with
 * `webCodec` instead; this client is for runtime-defined APIs.
 */
export async function createStandardClient(
  baseUrl: string,
  options: TStandardClientOptions = {},
): Promise<TStandardClient> {
  const discovery = await fetchDiscovery(baseUrl, options.init);
  const codec = resolveClientCodec(discovery, options);
  const endpointKinds = apiEndpointKinds(discovery.api, WEB_MARKER_KINDS);

  return {
    baseUrl,
    discovery,
    async exec<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const kind = endpointKinds.get(endpointPathKey(path));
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

function resolveClientCodec(
  discovery: TStandardDiscovery,
  options: TStandardClientOptions,
): TNamedCodec | TWebCodec {
  const advertised = discovery.codec;
  if (advertised === "web") {
    const override = options.codecs?.web;
    if (override) {
      return override;
    }
    return createWebCodec({
      temporal: options.temporal,
      customTypes: options.customTypes,
      maxDepth: options.maxDepth,
      maxNodes: options.maxNodes,
    });
  }
  if (advertised === "json") {
    const override = options.codecs?.json;
    if (override) {
      return override;
    }
    return jsonCodec;
  }
  const custom = options.codecs?.[advertised];
  if (!custom) {
    throw new Error(`Unsupported codec "${advertised}"`);
  }
  return custom;
}

function toQuery<R>(path: string[], args: unknown[]): TQuery<R> {
  return { [PATH]: path, [ARGS]: args } as unknown as TQuery<R>;
}

function endpointKindFromApiType(
  type: ApiType,
  markers: TWebMarkerKinds,
): TWebEndpointKind | undefined {
  if (type.kind !== "builtin") {
    return undefined;
  }
  return markers[type.name];
}

function endpointPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function apiEndpointKinds(
  api: ApiTree,
  markers: TWebMarkerKinds,
): Map<string, TWebEndpointKind | undefined> {
  const kinds = new Map<string, TWebEndpointKind | undefined>();
  const visit = (node: ApiNode) => {
    if (node.kind === "endpoint") {
      kinds.set(endpointPathKey(node.path), endpointKindFromApiType(node.returns, markers));
    } else {
      node.children.forEach(visit);
    }
  };
  api.entries.forEach(visit);
  return kinds;
}
