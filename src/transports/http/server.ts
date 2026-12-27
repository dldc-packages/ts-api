import * as v from "valibot";
import type { TEngine } from "../../server/engine.ts";
import { GraphClientErreur } from "../../server/erreur.ts";
import { resolveCodec } from "../core/codec.ts";
import { toTransportError } from "../core/errors.ts";
import { parseEnvelope, parseJsonText, readBodyText } from "../core/http.ts";
import type { TCodec } from "../../codecs/shared/types.ts";

export { TransportError } from "../core/errors.ts";

const apiBodySchema = v.object({
  path: v.array(v.string()),
  args: v.array(v.unknown()),
});

export function parseBody(body: unknown): { path: string[]; args: unknown[] } {
  return v.parse(apiBodySchema, body);
}

/** Options for {@link handleQuery}. */
export interface THttpHandleOptions {
  /** Codec applied to `args` and the result (envelope/path stay plain). */
  codec?: TCodec;
  /** Optional maximum request body size in bytes (413 when exceeded). */
  maxBodyBytes?: number;
}

/**
 * @param engine The engine instance used to run the query.
 * @param request The HTTP request containing the query.
 * @param options Optional codec and request-size limit.
 * @returns The encoded result of executing the query.
 *
 * Malformed bodies or codec decode failures throw a {@link TransportError}
 * with status 400, oversized bodies status 413 and resolver/encode failures
 * status 500. On success the encoded result value is returned.
 */
export async function handleQuery(
  engine: TEngine,
  request: Request,
  options: THttpHandleOptions = {},
): Promise<unknown> {
  const codec = resolveCodec(options.codec);

  let parsed: { path: string[]; args: unknown };
  try {
    const text = await readBodyText(request, options.maxBodyBytes);
    parsed = parseEnvelope(parseJsonText(text));
  } catch (error) {
    throw toTransportError(error, 400);
  }

  let args: unknown;
  try {
    args = codec.decode(parsed.args);
    if (!Array.isArray(args)) {
      throw new Error("Query args must be an array");
    }
  } catch (error) {
    throw toTransportError(error, 400);
  }

  let result: unknown;
  try {
    result = await engine.run({ path: parsed.path, args });
  } catch (error) {
    throw toTransportError(error, GraphClientErreur.has(error) ? 400 : 500);
  }

  try {
    return codec.encode(result);
  } catch (error) {
    throw toTransportError(error, 500);
  }
}
