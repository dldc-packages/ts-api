import type { ApiTree } from "../../server/extract.ts";
import type { TWebCodec } from "../web/types.ts";

/**
 * Version of the standard transport's discovery protocol.
 *
 * Bump this whenever the shape or semantics of the discovery document change
 * in a way clients need to handle.
 */
export const STANDARD_PROTOCOL_VERSION = 1;

/**
 * A codec with a stable name that can be advertised in the discovery document.
 *
 * The standard transport ships with the `"json"` (identity) and `"superjson"`
 * codecs (see `codecs.ts`). Custom codecs can be advertised under any other
 * name as long as the client is given the matching implementation.
 */
export interface TStandardCodec extends TWebCodec {
  /** The name advertised as `codec` in the discovery document. */
  readonly name: string;
}

/**
 * The discovery document served by the standard transport on `GET <baseUrl>`
 * when no endpoint path is given.
 */
export interface TStandardDiscovery {
  /** Version of the discovery protocol (currently {@link STANDARD_PROTOCOL_VERSION}). */
  protocolVersion: typeof STANDARD_PROTOCOL_VERSION;
  /** Name of the codec used to encode/decode endpoint calls. */
  codec: string;
  /** The full API tree (entries, endpoints, argument/return types and declarations). */
  api: ApiTree;
}
