import * as v from "valibot";
import type { TEngine } from "../../core/server/engine.ts";
import { GraphClientErreur } from "../../core/server/erreur.ts";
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

export interface THttpHandleOptions {
  codec?: TCodec;
  maxBodyBytes?: number;
}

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
