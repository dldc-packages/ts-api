import { queryToObject } from "../../core/client/query.ts";
import type { TQuery } from "../../core/client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { decodeJsonResponse, postEnvelope } from "../core/client.ts";

export { TransportError } from "../core/errors.ts";

export async function execQuery<T>(
  query: TQuery<T>,
  input: string | URL | Request,
  init?: RequestInit,
  codec?: TCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  const { response, codec: resolvedCodec } = await postEnvelope({
    input,
    path,
    args,
    init,
    codec,
  });
  return await decodeJsonResponse<T>(response, resolvedCodec);
}
