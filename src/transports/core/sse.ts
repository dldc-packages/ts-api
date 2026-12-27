import type { TCodec } from "../../codecs/shared/types.ts";
import { TransportError, encodeErrorPayload, errorPayload } from "./errors.ts";

/** A single Server-Sent Events block. */
export interface TSseEvent {
  event: string;
  data: string;
  id?: string;
}

const EVENT_NAME = "message";
const ERROR_EVENT_NAME = "error";
const encoder = new TextEncoder();

/**
 * Build the bytes of a single Server-Sent Events block. Multi-line payloads
 * are split into several `data:` lines, joined back with `\n` by receivers.
 */
export function encodeSseEvent(event: string, data: string): Uint8Array {
  const dataLines = data.split(/\r?\n/);
  let block = `event: ${event}\n`;
  for (const line of dataLines) {
    block += `data: ${line}\n`;
  }
  block += "\n";
  return encoder.encode(block);
}

export function serializeSseValue(value: unknown): string {
  // `JSON.stringify(undefined)` returns `undefined`, not a string; fall back to
  // `null` so the SSE encoding always receives something it can split.
  return JSON.stringify(value) ?? "null";
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/**
 * Create an SSE response streaming an async iterable. Each value is encoded
 * with the codec before being written as a `message` event; a failure yields a
 * single `error` event carrying the codec-encoded `{ message, code? }` payload.
 */
export function createSseResponse(iterable: AsyncIterable<unknown>, codec: TCodec): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const value of iterable) {
          const encoded = codec.encode(value);
          controller.enqueue(encodeSseEvent(EVENT_NAME, serializeSseValue(encoded)));
        }
      } catch (error) {
        controller.enqueue(
          encodeSseEvent(ERROR_EVENT_NAME, encodeErrorPayload(codec, errorPayload(error))),
        );
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

/** Create an SSE response containing only an error event. */
export function createSseErrorResponse(error: unknown, codec: TCodec): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encodeSseEvent(ERROR_EVENT_NAME, encodeErrorPayload(codec, errorPayload(error))),
      );
      controller.close();
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

/**
 * Consume an SSE response as an async iterable of decoded values. Message
 * events are JSON-parsed and decoded; error events are decoded with the same
 * codec and thrown as a {@link TransportError}.
 */
export async function* readSse<T>(
  response: Response,
  decode: (value: unknown) => unknown = (value) => value,
): AsyncIterable<T> {
  if (!response.body) {
    throw new Error("SSE response has no body");
  }

  const reader = response.body.getReader();
  try {
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const split = splitSseBuffer(buffer);
      buffer = split.rest;
      for (const event of split.events) {
        yield* applySseEvent<T>(event, decode);
      }
    }
    // Flush any held multi-byte UTF-8 sequence plus a trailing unterminated block.
    buffer += decoder.decode();
    const split = splitSseBuffer(buffer);
    for (const event of split.events) {
      yield* applySseEvent<T>(event, decode);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  }
}

function* applySseEvent<T>(event: TSseEvent, decode: (value: unknown) => unknown): Generator<T> {
  const type = event.event || EVENT_NAME;
  if (type === ERROR_EVENT_NAME) {
    throw parseSseError(event.data, decode);
  }
  if (event.data !== "") {
    yield decode(JSON.parse(event.data)) as T;
  }
}

function parseSseError(data: string, decode: (value: unknown) => unknown): TransportError {
  if (data === "") {
    return new TransportError("Stream error", { body: { message: "Stream error" } });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return new TransportError(data, { body: data });
  }

  let decoded = parsed;
  try {
    decoded = decode(parsed);
  } catch {
    decoded = parsed;
  }

  const fields = extractFields(decoded) ?? extractFields(parsed);
  const message =
    fields?.message !== undefined
      ? fields.message
      : typeof parsed === "string"
        ? parsed
        : String(parsed);
  return new TransportError(message, {
    code: fields?.code,
    body: decoded,
  });
}

function extractFields(value: unknown): { message?: string; code?: string } | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const message =
    typeof record.message === "string" && record.message.length > 0 ? record.message : undefined;
  const code = typeof record.code === "string" && record.code.length > 0 ? record.code : undefined;
  if (message === undefined && code === undefined) {
    return undefined;
  }
  return { message, code };
}

function splitSseBuffer(buffer: string): { events: TSseEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const events: TSseEvent[] = [];
  let rest = normalized;
  for (;;) {
    const separator = rest.indexOf("\n\n");
    if (separator === -1) {
      break;
    }
    const block = rest.slice(0, separator);
    rest = rest.slice(separator + 2);
    const event = parseSseBlock(block);
    if (event) {
      events.push(event);
    }
  }
  return { events, rest };
}

function parseSseBlock(block: string): TSseEvent | null {
  if (block.trim() === "") {
    return null;
  }
  let event = EVENT_NAME;
  let id: string | undefined;
  const dataParts: string[] = [];
  for (const line of block.split("\n")) {
    if (line === "" || line.startsWith(":")) {
      continue;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    switch (field) {
      case "event":
        event = value;
        break;
      case "data":
        dataParts.push(value);
        break;
      case "id":
        id = value;
        break;
      case "retry":
        break;
      default:
        break;
    }
  }
  return { event, data: dataParts.join("\n"), id };
}
