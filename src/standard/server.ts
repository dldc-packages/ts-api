import type { TEngine } from "../core/server/engine.ts";
import { extractApi } from "../core/server/extract.ts";
import type { ApiTree } from "../core/shared/api.ts";
import { handleWeb, type TWebHandleOptions } from "../transports/web/server.ts";
import { createWebCodec, type TTemporalNamespace } from "../codecs/web/mod.ts";
import { standardCodecs } from "./codecs.ts";
import {
  STANDARD_PROTOCOL_VERSION,
  type TStandardCodec,
  type TStandardCodecName,
  type TStandardDiscovery,
} from "./types.ts";

export interface TStandardHandleOptions extends Omit<TWebHandleOptions, "codec"> {
  codec?: TStandardCodecName;
  temporal?: TTemporalNamespace;
}

interface TEngineCache {
  api?: ApiTree;
  temporalCodecs?: WeakMap<object, TStandardCodec>;
  discoveryByCodec?: WeakMap<object, TStandardDiscovery>;
}

const engineCache = new WeakMap<TEngine, TEngineCache>();

function cacheFor(engine: TEngine): TEngineCache {
  let cache = engineCache.get(engine);
  if (!cache) {
    cache = {};
    engineCache.set(engine, cache);
  }
  return cache;
}

function getApiTree(engine: TEngine): ApiTree {
  const cache = cacheFor(engine);
  if (!cache.api) {
    cache.api = extractApi(engine.graph, engine.entries);
  }
  return cache.api;
}

function assertStandardCodecName(value: unknown): TStandardCodecName {
  if (value === "web" || value === "json") {
    return value;
  }
  const name =
    typeof value === "string"
      ? value
      : value !== null &&
          typeof value === "object" &&
          typeof (value as { name?: unknown }).name === "string"
        ? (value as { name: string }).name
        : String(value);
  throw new Error(`Unsupported codec "${name}" (expected "web" or "json")`);
}

function getTemporalWebCodec(
  engine: TEngine,
  temporal: TTemporalNamespace | undefined,
): TStandardCodec {
  if (temporal === undefined) {
    return standardCodecs.web;
  }
  if (typeof temporal === "object" && temporal !== null) {
    const cache = cacheFor(engine);
    if (!cache.temporalCodecs) {
      cache.temporalCodecs = new WeakMap();
    }
    let codec = cache.temporalCodecs.get(temporal);
    if (!codec) {
      codec = createWebCodec({ temporal });
      cache.temporalCodecs.set(temporal, codec);
    }
    return codec;
  }
  return createWebCodec({ temporal });
}

function resolveStandardCodec(
  engine: TEngine,
  name: unknown,
  temporal?: TTemporalNamespace,
): TStandardCodec {
  const codecName = assertStandardCodecName(name);
  if (codecName === "json") {
    return standardCodecs.json;
  }
  return getTemporalWebCodec(engine, temporal);
}

function buildDiscovery(engine: TEngine, codec: TStandardCodec): TStandardDiscovery {
  return {
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: codec.name,
    api: getApiTree(engine),
  };
}

function getCachedDiscovery(engine: TEngine, codec: TStandardCodec): TStandardDiscovery {
  const cache = cacheFor(engine);
  if (!cache.discoveryByCodec) {
    cache.discoveryByCodec = new WeakMap();
  }
  let discovery = cache.discoveryByCodec.get(codec);
  if (!discovery) {
    discovery = buildDiscovery(engine, codec);
    cache.discoveryByCodec.set(codec, discovery);
  }
  return discovery;
}

export function createStandardDiscovery(
  engine: TEngine,
  options: {
    codec?: TStandardCodecName;
  } = {},
): TStandardDiscovery {
  const codec = resolveStandardCodec(engine, options.codec ?? "web");
  return getCachedDiscovery(engine, codec);
}

export async function handleStandard(
  engine: TEngine,
  request: Request,
  options: TStandardHandleOptions = {},
): Promise<Response> {
  const codec = resolveStandardCodec(engine, options.codec ?? "web", options.temporal);

  if (isDiscoveryPath(new URL(request.url), options.basePath)) {
    if (request.method !== "GET") {
      return Response.json(
        { message: "Standard discovery endpoint only accepts GET requests" },
        { status: 405, headers: { Allow: "GET" } },
      );
    }
    return Response.json(getCachedDiscovery(engine, codec));
  }

  const { codec: _codec, temporal: _temporal, ...webOptions } = options;
  return handleWeb(engine, request, { ...webOptions, codec });
}

function normalizeBasePath(basePath?: string): string {
  if (!basePath || basePath === "/") {
    return "";
  }
  const withSlash = basePath.startsWith("/") ? basePath : "/" + basePath;
  return withSlash.replace(/\/+$/, "");
}

function isDiscoveryPath(url: URL, basePath?: string): boolean {
  let rest = url.pathname;
  const prefix = normalizeBasePath(basePath);
  if (prefix) {
    if (rest === prefix) {
      rest = "";
    } else if (rest.startsWith(prefix + "/")) {
      rest = rest.slice(prefix.length);
    }
  }
  return rest === "" || rest === "/";
}
