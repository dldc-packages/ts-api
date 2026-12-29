import type { ApiTree } from "../server/extract.ts";

export type { TNamedCodec } from "../codecs/web/mod.ts";

export const STANDARD_PROTOCOL_VERSION = 2;

export interface TStandardDiscovery {
  protocolVersion: 2;
  codec: string;
  api: ApiTree;
}
