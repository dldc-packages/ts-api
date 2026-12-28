import type { TStructure } from "../../server/structure.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";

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
 * Fixed mapping from endpoint marker builtin names to web endpoint kinds. The
 * web transport owns this mapping so core builtins stay metadata-free.
 */
export type TWebMarkerKinds = Readonly<Record<string, TWebEndpointKind>>;

/** Endpoint marker kinds fixed by the web transport. */
export const WEB_MARKER_KINDS: TWebMarkerKinds = Object.freeze({
  QueryResult: "query",
  MutationResult: "mutation",
  StreamResult: "stream",
});

/**
 * Map an endpoint's response structure to its web transport kind, or
 * `undefined` when it is not wrapped in one of the fixed marker types
 * (`QueryResult` / `MutationResult` / `StreamResult`) — whether that is a
 * non-function node or a plain endpoint that is not governed by the transport
 * contract.
 */
export function webKindFromStructure(
  structure: TStructure | undefined,
): TWebEndpointKind | undefined {
  if (structure?.kind !== "ref") {
    return undefined;
  }
  return WEB_MARKER_KINDS[structure.ref];
}
