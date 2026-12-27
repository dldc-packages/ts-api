import type { TEngine } from "../../server/engine.ts";
import { extractApi, type ApiTree } from "../../server/extract.ts";
import { handleWeb, type TWebHandleOptions } from "../web/server.ts";
import {
  STANDARD_PROTOCOL_VERSION,
  type TStandardCodec,
  type TStandardDiscovery,
} from "./types.ts";

/** Options for {@link handleStandard}. */
export interface TStandardHandleOptions extends Omit<TWebHandleOptions, "codec"> {
  /**
   * The codec used to encode/decode endpoint calls. Its `name` is advertised
   * as `codec` in the discovery document. Defaults to plain JSON (`"json"`).
   */
  codec?: TStandardCodec;
}

const apiCache = new WeakMap<TEngine, ApiTree>();

function getApiTree(engine: TEngine): ApiTree {
  let api = apiCache.get(engine);
  if (!api) {
    api = extractApi(engine.graph, engine.entries);
    apiCache.set(engine, api);
  }
  return api;
}

/**
 * Build the standard transport's discovery document for an engine.
 *
 * The document is always plain JSON, independent of the codec used for
 * endpoint calls, so a client that knows nothing about the API can read it
 * even when the API itself uses e.g. superjson.
 *
 * @param engine The engine to describe.
 * @param codecName The advertised codec name. Defaults to `"json"`.
 */
export function createStandardDiscovery(
  engine: TEngine,
  codecName: string = "json",
): TStandardDiscovery {
  return {
    protocolVersion: STANDARD_PROTOCOL_VERSION,
    codec: codecName,
    api: getApiTree(engine),
  };
}

/**
 * Handle a request for the standard transport.
 *
 * A `GET` on the base URL with no endpoint path (e.g. `GET /api` or
 * `GET /api/` when mounted with `basePath: "/api"`) returns the discovery
 * document as plain JSON:
 *
 * ```json
 * { "protocolVersion": 1, "codec": "json", "api": { "entries": [], "types": [] } }
 * ```
 *
 * Every other request is delegated to the web transport's {@link handleWeb},
 * so endpoints are called exactly as with the web transport (including its
 * GET/POST/SSE rules and codec handling).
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
  if (isDiscoveryPath(new URL(request.url), options.basePath)) {
    if (request.method !== "GET") {
      return Response.json(
        { message: "Standard discovery endpoint only accepts GET requests" },
        { status: 405, headers: { Allow: "GET" } },
      );
    }
    const discovery = createStandardDiscovery(engine, options.codec?.name ?? "json");
    return Response.json(discovery);
  }
  return handleWeb(engine, request, options);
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
