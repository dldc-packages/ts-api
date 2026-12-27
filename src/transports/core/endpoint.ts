import type { ApiNode, ApiTree, ApiType } from "../../server/extract.ts";
import type { TStructure } from "../../server/structure.types.ts";

export type TTransportKind = "query" | "mutation" | "stream";

export function isTransportKind(value: unknown): value is TTransportKind {
  return value === "query" || value === "mutation" || value === "stream";
}

/**
 * Resolve the transport kind from a response structure using the caller's
 * marker mapping (`ref` name → kind).
 */
export function transportKindFromStructure(
  structure: TStructure | undefined,
  markers: Readonly<Record<string, TTransportKind>>,
): TTransportKind | undefined {
  if (structure?.kind !== "ref") {
    return undefined;
  }
  return markers[structure.ref];
}

/** Whether the client requested Server-Sent Events via `Accept`. */
export function acceptsEventStream(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/event-stream");
}

export interface TTransportViolation {
  status: number;
  message: string;
}

/**
 * Check a request against an endpoint's declared transport kind:
 * - query: GET or POST, non-streaming
 * - mutation: POST only, non-streaming
 * - stream: POST only, `Accept: text/event-stream`
 */
export function checkTransport(
  kind: TTransportKind | undefined,
  method: string,
  streaming: boolean,
): TTransportViolation | undefined {
  if (kind === undefined) {
    return undefined;
  }
  switch (kind) {
    case "query":
      if (streaming) {
        return {
          status: 406,
          message: "Only StreamResult endpoints can be streamed",
        };
      }
      if (method !== "GET" && method !== "POST") {
        return {
          status: 405,
          message: "QueryResult endpoints only accept GET or POST requests",
        };
      }
      return undefined;
    case "mutation":
      if (method !== "POST") {
        return {
          status: 405,
          message: "MutationResult endpoints only accept POST requests",
        };
      }
      if (streaming) {
        return {
          status: 406,
          message: "Only StreamResult endpoints can be streamed",
        };
      }
      return undefined;
    case "stream":
      if (method !== "POST") {
        return {
          status: 405,
          message: "StreamResult endpoints only accept POST requests",
        };
      }
      if (!streaming) {
        return {
          status: 406,
          message: "StreamResult endpoints must be called with Accept: text/event-stream",
        };
      }
      return undefined;
  }
}

export function endpointKindFromApiType(
  type: ApiType,
  markers: Readonly<Record<string, TTransportKind>>,
): TTransportKind | undefined {
  if (type.kind !== "builtin") {
    return undefined;
  }
  return markers[type.name];
}

export function endpointPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

/**
 * Index endpoint transport kinds from a discovery-style API tree using the
 * advertised marker mapping.
 */
export function apiEndpointKinds(
  api: ApiTree,
  markers: Readonly<Record<string, TTransportKind>>,
): Map<string, TTransportKind | undefined> {
  const kinds = new Map<string, TTransportKind | undefined>();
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
