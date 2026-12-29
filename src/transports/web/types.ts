import type { TStructure } from "../../core/server/structure.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";

const KIND = Symbol("kind");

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

export type TWebEndpointKind = "query" | "mutation" | "stream";

export type TWebMarkerKinds = Readonly<Record<string, TWebEndpointKind>>;

export const WEB_MARKER_KINDS: TWebMarkerKinds = Object.freeze({
  QueryResult: "query",
  MutationResult: "mutation",
  StreamResult: "stream",
});

export function webKindFromStructure(
  structure: TStructure | undefined,
): TWebEndpointKind | undefined {
  if (structure?.kind !== "ref") {
    return undefined;
  }
  return WEB_MARKER_KINDS[structure.ref];
}
