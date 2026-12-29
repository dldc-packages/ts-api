import type { TEngine } from "../server/engine.ts";
import { extractApi, type ApiTree } from "../server/extract.ts";
import { handleWeb, type TWebHandleOptions } from "../transports/web/server.ts";
import {
  createWebCodec,
  type TNamedCodec,
  type TTemporalNamespace,
  type TWebCustomTypeInput,
} from "../codecs/web/mod.ts";
import {
  STANDARD_PROTOCOL_VERSION,
  type TStandardCodec,
  type TStandardCodecName,
  type TStandardDiscovery,
} from "./types.ts";

export interface TStandardHandleOptions extends Omit<TWebHandleOptions, "codec"> {
  codec?: TStandardCodec;
  temporal?: TTemporalNamespace;
  customTypes?: readonly TWebCustomTypeInput[];
}

interface TCustomTypeCodecCache {
  defaultCodec?: TStandardCodec;
  temporalCodecs?: WeakMap<object, TStandardCodec>;
}

interface TEngineCache {
  api?: ApiTree;
  defaultCodec?: TStandardCodec;
  temporalCodecs?: WeakMap<object, TStandardCodec>;
  customTypeCodecs?: WeakMap<readonly TWebCustomTypeInput[], TCustomTypeCodecCache>;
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

function isStandardCodecName(name: string): name is TStandardCodecName {
  return name === "web" || name === "json";
}

function assertStandardCodec(codec: TNamedCodec): TStandardCodec {
  if (isStandardCodecName(codec.name)) {
    return codec as TStandardCodec;
  }
  throw new Error(`Unsupported codec "${codec.name}" (expected "web" or "json")`);
}

function getDerivedCodec(
  engine: TEngine,
  temporal?: TTemporalNamespace,
  customTypes?: readonly TWebCustomTypeInput[],
): TStandardCodec {
  const cache = cacheFor(engine);
  if (customTypes !== undefined) {
    if (!cache.customTypeCodecs) {
      cache.customTypeCodecs = new WeakMap();
    }
    const customTypeCodecs = cache.customTypeCodecs;
    let customTypeCache = customTypeCodecs.get(customTypes);
    if (!customTypeCache) {
      customTypeCache = {};
      customTypeCodecs.set(customTypes, customTypeCache);
    }
    if (temporal === undefined) {
      if (!customTypeCache.defaultCodec) {
        customTypeCache.defaultCodec = createWebCodec({ temporal, customTypes });
      }
      return customTypeCache.defaultCodec;
    }
    if (typeof temporal === "object" && temporal !== null) {
      if (!customTypeCache.temporalCodecs) {
        customTypeCache.temporalCodecs = new WeakMap();
      }
      let codec = customTypeCache.temporalCodecs.get(temporal);
      if (!codec) {
        codec = createWebCodec({ temporal, customTypes });
        customTypeCache.temporalCodecs.set(temporal, codec);
      }
      return codec;
    }
    return createWebCodec({ temporal, customTypes });
  }
  if (temporal === undefined) {
    if (!cache.defaultCodec) {
      cache.defaultCodec = createWebCodec();
    }
    return cache.defaultCodec;
  }
  if (typeof temporal === "object" && temporal !== null) {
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
    codec?: TStandardCodec;
  } = {},
): TStandardDiscovery {
  const codec = assertStandardCodec(options.codec ?? getDerivedCodec(engine));
  return getCachedDiscovery(engine, codec);
}

export async function handleStandard(
  engine: TEngine,
  request: Request,
  options: TStandardHandleOptions = {},
): Promise<Response> {
  const codec = assertStandardCodec(
    options.codec ?? getDerivedCodec(engine, options.temporal, options.customTypes),
  );

  if (isDiscoveryPath(new URL(request.url), options.basePath)) {
    if (request.method !== "GET") {
      return Response.json(
        { message: "Standard discovery endpoint only accepts GET requests" },
        { status: 405, headers: { Allow: "GET" } },
      );
    }
    return Response.json(getCachedDiscovery(engine, codec));
  }

  const { codec: _codec, temporal: _temporal, customTypes: _customTypes, ...webOptions } = options;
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
