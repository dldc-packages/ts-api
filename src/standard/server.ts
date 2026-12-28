import type { TEngine } from "../server/engine.ts";
import { extractApi, type ApiTree } from "../server/extract.ts";
import { handleWeb, type TWebHandleOptions } from "../transports/web/server.ts";
import {
  createStandardCodec,
  type TStandardCustomType,
  type TTemporalNamespace,
} from "./codecs.ts";
import {
  STANDARD_PROTOCOL_VERSION,
  type TStandardCodec,
  type TStandardDiscovery,
} from "./types.ts";

/** Options for {@link handleStandard}. */
export interface TStandardHandleOptions extends Omit<TWebHandleOptions, "codec" | "markers"> {
  /**
   * The codec used to encode/decode endpoint calls. Its `name` is advertised
   * as `codec` in the discovery document.
   *
   * When omitted, the default `"web"` codec is derived from the strict
   * standard wire types plus any explicit `wireTypes` passed in these options.
   */
  codec?: TStandardCodec;
  /**
   * Temporal constructors used by the derived/adhoc codec to restore Temporal
   * values. When omitted the codec falls back lazily to `globalThis.Temporal`.
   */
  temporal?: TTemporalNamespace;
  /**
   * Extra custom wire descriptors enabled by the derived `"web"` codec. Only
   * used when no explicit `codec` is provided.
   */
  wireTypes?: readonly TStandardCustomType[];
}

interface TWireCodecCache {
  defaultCodec?: TStandardCodec;
  temporalCodecs?: WeakMap<object, TStandardCodec>;
}

interface TEngineCache {
  api?: ApiTree;
  defaultCodec?: TStandardCodec;
  temporalCodecs?: WeakMap<object, TStandardCodec>;
  wireCodecs?: WeakMap<readonly TStandardCustomType[], TWireCodecCache>;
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
  wireTypes?: readonly TStandardCustomType[],
): TStandardCodec {
  const cache = cacheFor(engine);
  if (wireTypes !== undefined) {
    if (!cache.wireCodecs) {
      cache.wireCodecs = new WeakMap();
    }
    const wireCodecs = cache.wireCodecs;
    let wireCache = wireCodecs.get(wireTypes);
    if (!wireCache) {
      wireCache = {};
      wireCodecs.set(wireTypes, wireCache);
    }
    if (temporal === undefined) {
      if (!wireCache.defaultCodec) {
        wireCache.defaultCodec = createStandardCodec({ temporal, wireTypes });
      }
      return wireCache.defaultCodec;
    }
    if (typeof temporal === "object" && temporal !== null) {
      if (!wireCache.temporalCodecs) {
        wireCache.temporalCodecs = new WeakMap();
      }
      let codec = wireCache.temporalCodecs.get(temporal);
      if (!codec) {
        codec = createStandardCodec({ temporal, wireTypes });
        wireCache.temporalCodecs.set(temporal, codec);
      }
      return codec;
    }
    return createStandardCodec({ temporal, wireTypes });
  }
  if (temporal === undefined) {
    if (!cache.defaultCodec) {
      cache.defaultCodec = createStandardCodec();
    }
    return cache.defaultCodec;
  }
  if (typeof temporal === "object" && temporal !== null) {
    if (!cache.temporalCodecs) {
      cache.temporalCodecs = new WeakMap();
    }
    let codec = cache.temporalCodecs.get(temporal);
    if (!codec) {
      codec = createStandardCodec({ temporal });
      cache.temporalCodecs.set(temporal, codec);
    }
    return codec;
  }
  return createStandardCodec({ temporal });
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

/**
 * Build the standard preset's discovery document (protocol v2) for an
 * engine.
 *
 * The document is always plain JSON, independent of the codec used for
 * endpoint calls. It contains only the protocol version, the codec name and
 * the API tree. The standard wire types and endpoint marker kinds are fixed by
 * the protocol version, and builtins are represented in the API tree.
 *
 * @param engine The engine to describe.
 * @param options Optional codec override (defaults to the derived `"web"`
 *   codec).
 */
export function createStandardDiscovery(
  engine: TEngine,
  options: {
    codec?: TStandardCodec;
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
  const codec = options.codec ?? getDerivedCodec(engine, options.temporal, options.wireTypes);

  if (isDiscoveryPath(new URL(request.url), options.basePath)) {
    if (request.method !== "GET") {
      return Response.json(
        { message: "Standard discovery endpoint only accepts GET requests" },
        { status: 405, headers: { Allow: "GET" } },
      );
    }
    return Response.json(getCachedDiscovery(engine, codec));
  }

  const {
    codec: _codec,
    temporal: _temporal,
    wireTypes: _wireTypes,
    markers: _markers,
    ...webOptions
  } = options as TStandardHandleOptions & { markers?: unknown };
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
