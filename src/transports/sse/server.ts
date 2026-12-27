import type { TEngine } from "../../server/engine.ts";
import { resolveCodec } from "../core/codec.ts";
import { TransportError, jsonErrorResponse } from "../core/errors.ts";
import { parseEnvelope, parseJsonText, readBodyText } from "../core/http.ts";
import type { TCodec } from "../../codecs/shared/types.ts";
import { createSseErrorResponse, createSseResponse, encodeSseEvent } from "../core/sse.ts";

export { TransportError } from "../core/errors.ts";

/** Options for {@link handleQuery}. */
export interface TSseHandleOptions {
  /** Codec applied to `args`, streamed values and error payloads. */
  codec?: TCodec;
  /** Optional maximum request body size in bytes (413 when exceeded). */
  maxBodyBytes?: number;
}

/**
 * Build the bytes of a single Server-Sent Events block.
 *
 * A payload containing real newlines (e.g. pretty-printed JSON) is split into
 * several `data:` lines, which the SSE spec joins back with a `\n` on the
 * receiving side — so any JSON payload survives the round-trip unchanged.
 */
export function encodeSSEEvent(event: string, data: string): Uint8Array {
  return encodeSseEvent(event, data);
}

/**
 * Run the query carried by an HTTP request against the engine and stream every
 * produced value back as a Server-Sent Events (SSE) response.
 *
 * The request body is the plain `{ path, args }` envelope; `codec` decodes
 * `args`, encodes each streamed value, and encodes `{ message, code? }` error
 * payloads. If running the query throws, a single `error` event is sent.
 *
 * @param engine The engine instance used to run the query.
 * @param request The HTTP request containing the query.
 * @param options Optional codec and request-size limit.
 * @returns A `text/event-stream` Response (or a 413 JSON response for an
 *   oversized request body).
 */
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
