import type { ApiTree } from "../server/extract.ts";

export type { TNamedCodec } from "../codecs/web/mod.ts";

/**
 * Version of the standard preset's discovery protocol.
 *
 * Version 2 advertises only the codec name and the API tree. The standard
 * web custom types and endpoint marker kinds are fixed by the protocol version, and
 * builtins are part of the API graph rather than separate discovery metadata.
 * Clients reject protocol versions they do not know.
 */
export const STANDARD_PROTOCOL_VERSION = 2;

/**
 * The discovery document served by the standard preset on `GET <baseUrl>`
 * when no endpoint path is given.
 */
export interface TStandardDiscovery {
  /** Discovery protocol version (currently {@link STANDARD_PROTOCOL_VERSION}). */
  protocolVersion: 2;
  /** Name of the codec used to encode/decode endpoint calls. */
  codec: string;
  /** The full API tree (entries, endpoints, argument/return types and declarations). */
  api: ApiTree;
}
