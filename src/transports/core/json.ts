import { parseJsonURL as parseAQF, stringifyJsonURL as stringifyAQF } from "../../wire/jsonurl.ts";
import { DEFAULT_MAX_URL_LENGTH } from "./constants.ts";

export function encodePath(path: string[]): string {
  return path.map(encodeURIComponent).join(".");
}

export function decodePath(encodedPath: string): string[] {
  return encodedPath.split(".").map(decodeURIComponent);
}

/** Build the endpoint URL by appending the encoded endpoint path to `baseUrl`. */
export function buildEndpointUrl(baseUrl: string, path: string[]): URL {
  const url = new URL(baseUrl);
  const encodedPath = encodePath(path);
  url.pathname = url.pathname.replace(/\/$/, "") + "/" + encodedPath;
  return url;
}

/** Deep-compare JSON-compatible trees, distinguishing `-0` from `0`. */
export function jsonDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a === "number" && typeof b === "number") {
    return Object.is(a, b);
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!jsonDeepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  const keysA = Object.keys(recordA);
  const keysB = Object.keys(recordB);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recordB, key)) {
      return false;
    }
    if (!jsonDeepEqual(recordA[key], recordB[key])) {
      return false;
    }
  }
  return true;
}

export interface TTryBuildGetUrlOptions {
  /** Maximum complete URL length; defaults to 2000. */
  maxUrlLength?: number;
  /** Internal/testing override for AQF stringify. */
  stringify?: (value: unknown) => string | undefined;
  /** Internal/testing override for AQF parse. */
  parse?: (text: string) => unknown;
}

/**
 * Build the GET URL for already-encoded query args, or return `undefined` when
 * the client must fall back to POST.
 *
 * The AQF wire string is parsed back and deep-compared against the encoded
 * args as a defensive self-check (guarding against any wire format mangling).
 */
export function tryBuildGetUrl(
  baseUrl: string,
  path: string[],
  encodedArgs: unknown,
  options: TTryBuildGetUrlOptions = {},
): URL | undefined {
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const stringify = options.stringify ?? stringifyAQF;
  const parse = options.parse ?? parseAQF;

  let queryString: string | undefined;
  try {
    queryString = stringify(encodedArgs);
  } catch {
    return undefined;
  }
  if (queryString === undefined) {
    return undefined;
  }

  const getUrl = buildEndpointUrl(baseUrl, path);
  getUrl.search = "?" + queryString;
  if (getUrl.toString().length > maxUrlLength) {
    return undefined;
  }

  try {
    const parsed = parse(getUrl.search);
    if (!jsonDeepEqual(parsed, encodedArgs)) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return getUrl;
}
