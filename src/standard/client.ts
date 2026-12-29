import { ARGS, PATH } from "../client/constants.ts";
import type { TQuery } from "../client/query.types.ts";
import type { ApiNode, ApiTree, ApiType } from "../server/extract.ts";
import type { TTypesBase } from "../utils/types.ts";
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
import {
  STANDARD_PROTOCOL_VERSION,
  type TStandardCodecName,
  type TStandardDiscovery,
} from "./types.ts";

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
  if (value.codec !== "web" && value.codec !== "json") {
    throw new Error(`Unsupported codec "${value.codec}" (expected "web" or "json")`);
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

export interface TStandardClientOptions {
  codecs?: Readonly<Partial<Record<TStandardCodecName, TNamedCodec | TWebCodec>>>;
  temporal?: TTemporalNamespace;
  customTypes?: readonly TWebCustomTypeInput[];
  init?: RequestInit;
  maxDepth?: number;
  maxNodes?: number;
}

interface TStandardClientState {
  discovery: TStandardDiscovery;
  codec: TNamedCodec | TWebCodec;
  endpointKinds: Map<string, TWebEndpointKind | undefined>;
}

export interface TStandardClient {
  readonly baseUrl: string;
  getDiscovery(): Promise<TStandardDiscovery>;
  refreshDiscovery(): Promise<TStandardDiscovery>;
  exec<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): Promise<T>;
  stream<T = unknown>(path: string[], args?: unknown[], init?: RequestInit): AsyncIterable<T>;
}

type TStandardEndpointResult<R> =
  R extends QueryResult<infer T>
    ? Promise<T>
    : R extends MutationResult<infer T>
      ? Promise<T>
      : R extends StreamResult<infer T>
        ? AsyncIterable<T>
        : never;

export type TStandardTypedClientOf<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => TStandardEndpointResult<R>
  : T extends Record<string, any>
    ? { [K in keyof T]: TStandardTypedClientOf<T[K]> }
    : never;

export type TStandardTypedClient<Types extends TTypesBase> = TStandardClient &
  TStandardTypedClientOf<Types>;

function createTypedCall(
  client: TStandardClient,
  path: string[],
  args: unknown[],
): Promise<unknown> & AsyncIterable<unknown> {
  const promise = client.exec(path, args);
  void promise.catch(() => {});
  return Object.assign(promise, {
    [Symbol.asyncIterator]: () => client.stream(path, args)[Symbol.asyncIterator](),
  }) as Promise<unknown> & AsyncIterable<unknown>;
}

function createTypedClientProxy<Types extends TTypesBase>(
  client: TStandardClient,
): TStandardTypedClient<Types> {
  const pathProxy = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get(_target, prop) {
        if (typeof prop !== "string" || prop === "then") {
          return undefined;
        }
        return pathProxy([...path, prop]);
      },
      apply(_target, _thisArg, args) {
        return createTypedCall(client, path, args as unknown[]);
      },
    });
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) {
        return Reflect.get(target, prop, receiver);
      }
      if (typeof prop !== "string" || prop === "then") {
        return undefined;
      }
      return pathProxy([prop]);
    },
  }) as TStandardTypedClient<Types>;
}

export function createStandardClient(
  baseUrl: string,
  options?: TStandardClientOptions,
): TStandardClient;
export function createStandardClient<Types extends TTypesBase>(
  baseUrl: string,
  options?: TStandardClientOptions,
): TStandardTypedClient<Types>;
export function createStandardClient(
  baseUrl: string,
  options: TStandardClientOptions = {},
): TStandardClient {
  let state: TStandardClientState | undefined;
  let pending: Promise<TStandardClientState> | undefined;

  function loadDiscovery(force: boolean): Promise<TStandardClientState> {
    if (pending) {
      return pending;
    }
    if (!force && state) {
      return Promise.resolve(state);
    }
    const request = fetchDiscovery(baseUrl, options.init).then((discovery) => {
      const next: TStandardClientState = {
        discovery,
        codec: resolveClientCodec(discovery, options),
        endpointKinds: apiEndpointKinds(discovery.api, WEB_MARKER_KINDS),
      };
      state = next;
      return next;
    });
    pending = request;
    const clear = () => {
      if (pending === request) {
        pending = undefined;
      }
    };
    void request.then(clear, clear);
    return request;
  }

  async function ensureState(): Promise<TStandardClientState> {
    return await loadDiscovery(false);
  }

  const client: TStandardClient = {
    baseUrl,
    async getDiscovery() {
      return (await loadDiscovery(false)).discovery;
    },
    async refreshDiscovery() {
      return (await loadDiscovery(true)).discovery;
    },
    async exec<T = unknown>(path: string[], args: unknown[] = [], init?: RequestInit): Promise<T> {
      const current = await ensureState();
      const kind = current.endpointKinds.get(endpointPathKey(path));
      if (kind === "stream") {
        throw new Error(`Endpoint ${path.join(".")} is a stream; use stream() instead`);
      }
      if (kind === "mutation") {
        return await execMutation<T>(
          toQuery<MutationResult<T>>(path, args),
          baseUrl,
          init,
          current.codec,
        );
      }
      return await execQuery<T>(toQuery<QueryResult<T>>(path, args), baseUrl, init, current.codec);
    },
    async *stream<T = unknown>(
      path: string[],
      args: unknown[] = [],
      init?: RequestInit,
    ): AsyncIterable<T> {
      const current = await ensureState();
      yield* execStream<T>(toQuery<StreamResult<T>>(path, args), baseUrl, init, current.codec);
    },
  };

  return createTypedClientProxy<TTypesBase>(client);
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
  const override = options.codecs?.json;
  if (override) {
    return override;
  }
  return jsonCodec;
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
