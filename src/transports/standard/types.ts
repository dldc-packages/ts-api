import type { ApiTree } from "../../server/extract.ts";
import type { TWebEndpointKind } from "../web/types.ts";

export type { TStandardCodec } from "../../wire/codec.ts";

/**
 * Version of the standard transport's discovery protocol.
 *
 * Version 2 advertises the codec, its enabled wire types, the registered
 * builtin names and the endpoint marker mapping alongside the API tree.
 * Clients reject protocol versions they do not know.
 */
export const STANDARD_PROTOCOL_VERSION = 2;

/**
 * The discovery document served by the standard transport on `GET <baseUrl>`
 * when no endpoint path is given.
 */
export interface TStandardDiscovery {
  /** Discovery protocol version (currently {@link STANDARD_PROTOCOL_VERSION}). */
  protocolVersion: 2;
  /** Name of the codec used to encode/decode endpoint calls. */
  codec: string;
  /**
   * Wire tags enabled and accepted by the server's codec. `null` means the
   * codec is opaque (does not expose a wire-tag registry).
   */
  wireTypes: string[] | null;
  /** Names of the builtins registered on the server graph. */
  builtins: string[];
  /**
   * Endpoint marker builtin names mapped to their web endpoint kind. Defaults
   * to `QueryResult` → `"query"`, `MutationResult` → `"mutation"`,
   * `StreamResult` → `"stream"`, merged with any server marker overrides.
   */
  markers: Record<string, TWebEndpointKind>;
  /** The full API tree (entries, endpoints, argument/return types and declarations). */
  api: ApiTree;
}
