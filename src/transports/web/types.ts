import type { TStructure } from "../../server/structure.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { isTransportKind } from "../core/endpoint.ts";

const KIND = Symbol("kind");

/**
 * Alias of the generic {@link TCodec} encode / decode shape, kept as the
 * public codec type of the web transport.
 *
 * The transport always sends JSON over the wire; the codec transforms between
 * a value and a JSON-compatible object in between. Each method defaults to the
 * identity (plain JSON).
 */
export type TWebCodec = TCodec;

export interface QueryResult<T> {
  [KIND]: "query";
  data: T;
}

export interface MutationResult<T> {
  [KIND]: "mutation";
  data: T;
}

export interface StreamResult<T> {
  [KIND]: "stream";
  data: T;
}

/**
 * The three transport kinds the web transport enforces on the wire. An
 * endpoint maps to one of these through its response marker builtin (by
 * default: `QueryResult` → `"query"`, `MutationResult` → `"mutation"`,
 * `StreamResult` → `"stream"`).
 */
export type TWebEndpointKind = "query" | "mutation" | "stream";

/**
 * Mapping from endpoint marker builtin names to web endpoint kinds. The web
 * transport owns the default mapping so core builtins stay metadata-free.
 */
export type TWebMarkerKinds = Readonly<Record<string, TWebEndpointKind>>;

/** Default endpoint marker kinds owned by the web transport. */
export const WEB_MARKER_KINDS: TWebMarkerKinds = Object.freeze({
  QueryResult: "query",
  MutationResult: "mutation",
  StreamResult: "stream",
});

/**
 * Merge the default endpoint marker kinds with optional overrides and validate
 * the result. Marker names must be non-empty strings and kinds must be
 * `"query"`, `"mutation"` or `"stream"`.
 */
export function resolveWebMarkerKinds(overrides?: TWebMarkerKinds): TWebMarkerKinds {
  const merged: Record<string, TWebEndpointKind> = { ...WEB_MARKER_KINDS };
  if (overrides === undefined) {
    return Object.freeze(merged);
  }
  if (overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new Error("Invalid web marker kinds: expected an object mapping marker names to kinds");
  }
  for (const [name, kind] of Object.entries(overrides)) {
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new Error("Invalid web marker kinds: marker names must be non-empty strings");
    }
    if (!isTransportKind(kind)) {
      throw new Error(
        `Invalid web marker kind "${String(kind)}" for marker "${name}": expected "query", "mutation" or "stream"`,
      );
    }
    merged[name] = kind;
  }
  return Object.freeze(merged);
}

/**
 * Map an endpoint's response structure to its web transport kind, or
 * `undefined` when it is not wrapped in a configured marker type (by default
 * `QueryResult` / `MutationResult` / `StreamResult`) — whether that is a
 * non-function node or a plain endpoint that is not governed by the transport
 * contract.
 */
export function webKindFromStructure(
  structure: TStructure | undefined,
  markers: TWebMarkerKinds = WEB_MARKER_KINDS,
): TWebEndpointKind | undefined {
  if (structure?.kind !== "ref") {
    return undefined;
  }
  return markers[structure.ref];
}
