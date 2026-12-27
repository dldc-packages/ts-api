import { ARGS, PATH } from "../client/constants.ts";
import type { TQuery } from "../client/query.types.ts";
import type { ApiTree } from "../server/extract.ts";
import { apiEndpointKinds, endpointPathKey, isTransportKind } from "../transports/core/endpoint.ts";
import { checkResponse } from "../transports/core/errors.ts";
import { execMutation, execQuery, execStream } from "../transports/web/client.ts";
import type {
  MutationResult,
  QueryResult,
  StreamResult,
  TWebCodec,
  TWebEndpointKind,
} from "../transports/web/types.ts";
import {
  CodecError,
  createStandardCodec,
  jsonCodec,
  type TStandardCodec,
  type TStandardCustomType,
  type TTemporalNamespace,
} from "./codecs.ts";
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
  if (!("wireTypes" in value) || value.wireTypes === undefined) {
    throw new Error("Invalid standard discovery document: missing wireTypes");
  }
  const wireTypes = parseWireTypes(value.wireTypes, "wireTypes");
  if (!Array.isArray(value.builtins)) {
    throw new Error(
      "Invalid standard discovery document: builtins must be an array of unique non-empty strings",
    );
  }
  const builtins: string[] = value.builtins.map((item, index) => {
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new Error(
        `Invalid standard discovery document: builtins[${index}] must be a non-empty string`,
      );
    }
    return item;
  });
  const seenBuiltins = new Set<string>();
  for (const builtin of builtins) {
    if (seenBuiltins.has(builtin)) {
      throw new Error(`Invalid standard discovery document: duplicate builtin name "${builtin}"`);
    }
    seenBuiltins.add(builtin);
  }
  if (!("markers" in value) || value.markers === undefined) {
    throw new Error("Invalid standard discovery document: missing markers");
  }
  if (!isPlainObject(value.markers)) {
    throw new Error(
      'Invalid standard discovery document: markers must be a plain object mapping marker names to "query", "mutation" or "stream"',
    );
  }
  const markers: Record<string, TWebEndpointKind> = {};
  for (const [name, kind] of Object.entries(value.markers)) {
    if (name.trim().length === 0) {
      throw new Error(
        "Invalid standard discovery document: marker names must be non-empty strings",
      );
    }
    if (!isTransportKind(kind)) {
      throw new Error(
        `Invalid standard discovery document: marker "${name}" must be "query", "mutation" or "stream"`,
      );
    }
    markers[name] = kind;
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
    wireTypes,
    builtins,
    markers,
    api: value.api as unknown as ApiTree,
  } as TStandardDiscovery;
}

function parseWireTypes(value: unknown, field: string): string[] | null {
  if (value === null) {
    return null;
  }
  if (!Array.isArray(value)) {
    throw new Error(
      `Invalid standard discovery document: ${field} must be an array of strings or null`,
    );
  }
  return value.map((tag, index) => {
    if (typeof tag !== "string" || tag.trim().length === 0) {
      throw new Error(
        `Invalid standard discovery document: ${field}[${index}] must be a non-empty string`,
      );
    }
    return tag;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Options for {@link createStandardClient}. */
export interface TStandardClientOptions {
  /**
   * Codec implementations keyed by advertised name. Entries override the
   * built-in `"web"` / `"json"` codecs or supply a custom codec advertised by
   * the server.
   */
  codecs?: Readonly<Record<string, TStandardCodec | TWebCodec>>;
  /** Temporal constructors used when auto-building the `"web"` codec. */
  temporal?: TTemporalNamespace;
  /** Extra custom wire types for the auto-built `"web"` codec. */
  wireTypes?: readonly TStandardCustomType[];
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
   * result. Uses the discovery document and its `markers` mapping to choose
   * GET/URL-encoded args (query) or POST (mutation).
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
 */
export async function createStandardClient(
  baseUrl: string,
  options: TStandardClientOptions = {},
): Promise<TStandardClient> {
  const discovery = await fetchDiscovery(baseUrl, options.init);
  const codec = resolveClientCodec(discovery, options);
  const endpointKinds = apiEndpointKinds(discovery.api, discovery.markers);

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
): TStandardCodec | TWebCodec {
  const advertised = discovery.codec;
  if (advertised === "web") {
    const override = options.codecs?.web;
    if (override) {
      assertSupportsWireTypes(override, discovery.wireTypes);
      return override;
    }
    return createStandardCodec({
      temporal: options.temporal,
      wireTypes: options.wireTypes,
      allowTags: discovery.wireTypes ?? undefined,
      maxDepth: options.maxDepth,
      maxNodes: options.maxNodes,
    });
  }
  if (advertised === "json") {
    if (discovery.wireTypes === null) {
      throw new CodecError('Codec "json" requires an empty wireTypes list, received null', {
        code: "UnsupportedWireType",
      });
    }
    if (discovery.wireTypes.length > 0) {
      const tag = discovery.wireTypes[0];
      throw new CodecError(`Unsupported wire type "${tag}" for codec "json"`, {
        code: "UnsupportedWireType",
        tag,
      });
    }
    const override = options.codecs?.json;
    if (override) {
      assertSupportsWireTypes(override, discovery.wireTypes);
      return override;
    }
    return jsonCodec;
  }
  const custom = options.codecs?.[advertised];
  if (!custom) {
    throw new Error(`Unsupported codec "${advertised}"`);
  }
  assertSupportsWireTypes(custom, discovery.wireTypes);
  return custom;
}

function assertSupportsWireTypes(
  codec: TStandardCodec | TWebCodec,
  advertised: string[] | null,
): void {
  if (advertised === null) {
    return;
  }
  const declared = (codec as TStandardCodec).wireTypes;
  if (declared === null || declared === undefined) {
    // Opaque custom codec: it does not expose a wire-tag registry.
    return;
  }
  const supported = new Set(declared);
  for (const tag of advertised) {
    if (!supported.has(tag)) {
      throw new CodecError(`Unsupported wire type "${tag}"`, {
        code: "UnsupportedWireType",
        tag,
      });
    }
  }
}

function toQuery<R>(path: string[], args: unknown[]): TQuery<R> {
  return { [PATH]: path, [ARGS]: args } as unknown as TQuery<R>;
}
