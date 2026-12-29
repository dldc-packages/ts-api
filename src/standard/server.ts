import type { TEngine } from "../server/engine.ts";
import { extractApi, type ApiTree } from "../server/extract.ts";
import { handleWeb, type TWebHandleOptions } from "../transports/web/server.ts";
import {
  createWebCodec,
  type TNamedCodec,
  type TTemporalNamespace,
  type TWebCustomTypeInput,
} from "../codecs/web/mod.ts";
import { STANDARD_PROTOCOL_VERSION, type TStandardDiscovery } from "./types.ts";

/** Options for {@link handleStandard}. */
export interface TStandardHandleOptions extends Omit<TWebHandleOptions, "codec"> {
  /**
   * The codec used to encode/decode endpoint calls. Its `name` is advertised
   * as `codec` in the discovery document.
   *
   * When omitted, the default `"web"` codec is derived from the strict
   * web custom types plus any explicit `customTypes` passed in these options.
   */
  codec?: TNamedCodec;
  /**
   * Temporal constructors used by the derived/adhoc codec to restore Temporal
   * values. When omitted the codec falls back lazily to `globalThis.Temporal`.
   */
  temporal?: TTemporalNamespace;
  /**
   * Extra custom type descriptors enabled by the derived `"web"` codec. Only
   * used when no explicit `codec` is provided.
   */
  customTypes?: readonly TWebCustomTypeInput[];
}

interface TCustomTypeCodecCache {
  defaultCodec?: TNamedCodec;
  temporalCodecs?: WeakMap<object, TNamedCodec>;
}

interface TEngineCache {
  api?: ApiTree;
  defaultCodec?: TNamedCodec;
  temporalCodecs?: WeakMap<object, TNamedCodec>;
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

function getDerivedCodec(
  engine: TEngine,
  temporal?: TTemporalNamespace,
  customTypes?: readonly TWebCustomTypeInput[],
): TNamedCodec {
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

function buildDiscovery(engine: TEngine, codec: TNamedCodec): TStandardDiscovery {
  return {
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: codec.name,
    api: getApiTree(engine),
  };
}

function getCachedDiscovery(engine: TEngine, codec: TNamedCodec): TStandardDiscovery {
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

/**
 * Build the standard preset's discovery document (protocol v2) for an
 * engine.
 *
 * The document is always plain JSON, independent of the codec used for
 * endpoint calls. It contains only the protocol version, the codec name and
 * the API tree. The web custom types and endpoint marker kinds are fixed by
 * the protocol version, and builtins are represented in the API tree.
 *
 * @param engine The engine to describe.
 * @param options Optional codec override (defaults to the derived `"web"`
 *   codec).
 */
export function createStandardDiscovery(
  engine: TEngine,
  options: {
    codec?: TNamedCodec;
  } = {},
): TStandardDiscovery {
  const codec = options.codec ?? getDerivedCodec(engine);
  return getCachedDiscovery(engine, codec);
}

/**
 * Handle a request for the standard preset.
 *
 * A `GET` on the base URL with no endpoint path returns the discovery document
 * as plain JSON:
 *
 * ```json
 * {
 *   "protocolVersion": 2,
 *   "codec": "web",
 *   "api": { "entries": [], "types": [] }
 * }
 * ```
 *
 * Every other request is delegated to the web transport's {@link handleWeb},
 * so endpoints are called exactly as with the web transport (including its
 * GET/POST/SSE rules, GET self-check/POST fallback, standard marker kinds,
 * codec handling, limits and status mapping).
 *
 * @param engine The engine instance used to run the query.
 * @param request The request to handle.
 * @param options See {@link TStandardHandleOptions}.
 */
export async function handleStandard(
  engine: TEngine,
  request: Request,
  options: TStandardHandleOptions = {},
): Promise<Response> {
  const codec = options.codec ?? getDerivedCodec(engine, options.temporal, options.customTypes);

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

/**
 * Whether the request targets the API base URL itself (no endpoint path),
 * after stripping the optional `basePath` prefix.
 */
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
