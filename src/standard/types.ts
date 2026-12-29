import type { TNamedCodec } from "../codecs/web/mod.ts";
import type { ApiTree } from "../core/shared/api.ts";

export type { TNamedCodec } from "../codecs/web/mod.ts";

export const STANDARD_PROTOCOL_VERSION = 1;

export type TStandardCodecName = "web" | "json";

export type TStandardCodec = TNamedCodec & { readonly name: TStandardCodecName };

export interface TStandardDiscovery {
  protocolVersion: 1;
  codec: TStandardCodecName;
  api: ApiTree;
}
