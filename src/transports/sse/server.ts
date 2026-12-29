import type { TEngine } from "../../core/server/engine.ts";
import { resolveCodec } from "../core/codec.ts";
import { TransportError, jsonErrorResponse } from "../core/errors.ts";
import { parseEnvelope, parseJsonText, readBodyText } from "../core/http.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { createSseErrorResponse, createSseResponse, encodeSseEvent } from "../core/sse.ts";

export { TransportError } from "../core/errors.ts";

export interface TSseHandleOptions {
  codec?: TCodec;
  maxBodyBytes?: number;
}

export function encodeSSEEvent(event: string, data: string): Uint8Array {
  return encodeSseEvent(event, data);
}

export async function handleQuery(
  engine: TEngine,
  request: Request,
  options: TSseHandleOptions = {},
): Promise<Response> {
  const codec = resolveCodec(options.codec);

  let parsed: { path: string[]; args: unknown };
  try {
    const text = await readBodyText(request, options.maxBodyBytes);
    parsed = parseEnvelope(parseJsonText(text));
  } catch (error) {
    if (error instanceof TransportError && error.status === 413) {
      return jsonErrorResponse(error, 413, codec);
    }
    return createSseErrorResponse(error, codec);
  }

  let args: unknown;
  try {
    args = codec.decode(parsed.args);
    if (!Array.isArray(args)) {
      throw new Error("Query args must be an array");
    }
  } catch (error) {
    return createSseErrorResponse(error, codec);
  }

  const iterable = engine.runIterable({ path: parsed.path, args });
  return createSseResponse(iterable, codec);
}
