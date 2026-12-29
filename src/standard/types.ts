import type { ApiTree } from "../server/extract.ts";

export type { TNamedCodec } from "../codecs/web/mod.ts";

export const STANDARD_PROTOCOL_VERSION = 1;

export interface TStandardDiscovery {
  protocolVersion: 1;
  codec: string;
  api: ApiTree;
}
