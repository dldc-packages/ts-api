import * as v from "valibot";
import type { TCodec } from "../../codecs/shared/types.ts";
import { TransportError } from "./errors.ts";

const envelopeSchema = v.object({
  path: v.array(v.string()),
  args: v.unknown(),
});

export function payloadTooLarge(maxBodyBytes: number): TransportError {
  const message = `Request body exceeds the maximum size of ${maxBodyBytes} bytes`;
  return new TransportError(message, {
    status: 413,
    code: "PayloadTooLarge",
    body: { message, code: "PayloadTooLarge" },
  });
}

export function urlTooLong(maxUrlLength: number): TransportError {
  const message = `Request URL exceeds the maximum length of ${maxUrlLength}`;
  return new TransportError(message, {
    status: 414,
    code: "UriTooLong",
    body: { message, code: "UriTooLong" },
  });
}

/**
 * Read a request body as text, enforcing an optional byte limit while reading
 * (checking Content-Length early as a fast path and counting actual bytes).
 */
export async function readBodyText(request: Request, maxBodyBytes?: number): Promise<string> {
  if (maxBodyBytes !== undefined) {
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
      const declared = Number(contentLength);
      if (Number.isFinite(declared) && declared > maxBodyBytes) {
        throw payloadTooLarge(maxBodyBytes);
      }
    }
  }

  if (!request.body) {
    return "";
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (maxBodyBytes !== undefined && total > maxBodyBytes) {
        await reader.cancel().catch(() => {});
        throw payloadTooLarge(maxBodyBytes);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Reader may already be released/cancelled.
    }
  }

  if (chunks.length === 0) {
    return "";
  }
  if (chunks.length === 1) {
    return new TextDecoder().decode(chunks[0]);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * Parse the plain `{ path, args }` transport envelope. `args` is intentionally
 * unvalidated here because non-identity codecs may encode the args array into
 * any JSON-compatible value; callers decode it and verify it is an array.
 */
export function parseEnvelope(body: unknown): { path: string[]; args: unknown } {
  return v.parse(envelopeSchema, body);
}

export function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new TransportError("Invalid JSON body", {
      status: 400,
      code: "InvalidJson",
      body: { message: "Invalid JSON body" },
      cause,
    });
  }
}

export function encodeJsonText(codec: TCodec, value: unknown): string {
  return JSON.stringify(codec.encode(value)) ?? "null";
}
