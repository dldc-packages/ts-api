import { queryToObject } from "../../client/query.ts";
import type { TQuery } from "../../client/query.types.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { execHttpEnvelopeQuery } from "../core/client.ts";

export { TransportError } from "../core/errors.ts";

/**
 * Execute a query over the http transport (POST `{ path, args }`) and resolve
 * to the decoded result. The optional `codec` transforms only `args` and the
 * result; the envelope and path stay plain JSON. Defaults to identity JSON.
 */
export async function execQuery<T>(
  query: TQuery<T>,
  input: string | URL | Request,
  init?: RequestInit,
  codec?: TCodec,
): Promise<T> {
  const { args, path } = queryToObject(query);
  return await execHttpEnvelopeQuery<T>({ input, path, args, init, codec });
}
