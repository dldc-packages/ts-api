import { CodecErreur } from "../../codecs/zenjson/errors.ts";

/**
 * Transport-level error carrying the HTTP status, server error body and stable
 * error code when available. Shared by all transport clients and by server
 * helpers that surface status codes through thrown errors.
 */
export interface TTransportErrorInit {
  status?: number;
  statusText?: string;
  code?: string;
  body?: unknown;
  response?: Response;
  cause?: unknown;
}

export class TransportError extends Error {
  readonly status?: number;
  readonly statusText?: string;
  readonly code?: string;
  readonly body?: unknown;
  readonly response?: Response;

  constructor(message: string, init: TTransportErrorInit = {}) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "TransportError";
    this.status = init.status;
    this.statusText = init.statusText;
    this.code = init.code;
    this.body = init.body;
    this.response = init.response;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown): string | undefined {
  const codecCode = CodecErreur.get(error)?.code;
  if (codecCode !== undefined) {
    return codecCode;
  }
  if (error !== null && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) {
      return code;
    }
  }
  return undefined;
}

export interface TErrorPayload {
  message: string;
  code?: string;
}

/** Build the serializable server/client error payload from any thrown value. */
export function errorPayload(error: unknown): TErrorPayload {
  const message = errorMessage(error);
  const code = errorCode(error);
  return code === undefined ? { message } : { message, code };
}

/** Wrap any thrown value in a {@link TransportError} with the given status. */
export function toTransportError(error: unknown, status: number): TransportError {
  if (error instanceof TransportError && error.status !== undefined) {
    return error;
  }
  return new TransportError(errorMessage(error), {
    status,
    code: errorCode(error),
    body: errorPayload(error),
    cause: error,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractErrorFields(value: unknown): { message?: string; code?: string } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const message =
    typeof value.message === "string" && value.message.length > 0 ? value.message : undefined;
  const code = typeof value.code === "string" && value.code.length > 0 ? value.code : undefined;
  if (message === undefined && code === undefined) {
    return undefined;
  }
  return { message, code };
}

/**
 * Build a {@link TransportError} from a non-OK HTTP response, decoding its
 * body with the transport codec when supplied. Falls back to the raw parsed
 * body or plain text when decoding fails, and keeps the historical
 * `HTTP error! status: N` message when the body carries no message.
 */
export async function responseToTransportError(
  response: Response,
  decode?: (value: unknown) => unknown,
): Promise<TransportError> {
  let text = "";
  try {
    text = await response.text();
  } catch {
    // Ignore body read failures; still surface status and message below.
  }

  let parsed: unknown;
  let isJson = false;
  let body: unknown = text;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
      isJson = true;
      body = parsed;
    } catch {
      body = text;
    }
  }

  let decoded = body;
  let decodedFields: { message?: string; code?: string } | undefined;
  if (isJson && decode !== undefined) {
    try {
      const candidate = decode(parsed);
      if (candidate !== undefined) {
        decoded = candidate;
      } else {
        decoded = parsed;
      }
      decodedFields = extractErrorFields(decoded);
    } catch {
      // Fall back to the raw parsed body below.
      decoded = parsed;
    }
  }

  const fields =
    decodedFields ??
    (isJson ? extractErrorFields(decoded) : undefined) ??
    (isJson ? extractErrorFields(parsed) : undefined);

  const message =
    fields?.message !== undefined ? fields.message : `HTTP error! status: ${response.status}`;

  return new TransportError(message, {
    status: response.status,
    statusText: response.statusText,
    code: fields?.code,
    body: decoded,
    response,
  });
}

/** Throw a {@link TransportError} when an HTTP response has a non-OK status. */
export async function checkResponse(
  response: Response,
  decode?: (value: unknown) => unknown,
): Promise<void> {
  if (!response.ok) {
    throw await responseToTransportError(response, decode);
  }
}

/**
 * Encode an error payload with the transport codec and serialize it as JSON,
 * falling back to plain safe JSON when the codec itself cannot encode/serialize
 * the payload.
 */
export function encodeErrorPayload(
  codec: { encode(value: unknown): unknown },
  payload: unknown,
): string {
  try {
    const encoded = codec.encode(payload);
    const text = JSON.stringify(encoded);
    if (text !== undefined) {
      return text;
    }
  } catch {
    // Fall back to plain JSON below.
  }
  try {
    const fallback = JSON.stringify(payload);
    if (fallback !== undefined) {
      return fallback;
    }
  } catch {
    // Fall back to the minimal safe payload below.
  }
  return JSON.stringify({ message: "Internal server error" });
}

export function jsonErrorResponse(
  error: unknown,
  status: number,
  codec: { encode(value: unknown): unknown },
  headers?: HeadersInit,
): Response {
  const text = encodeErrorPayload(codec, errorPayload(error));
  const resultHeaders = new Headers(headers);
  if (!resultHeaders.has("Content-Type")) {
    resultHeaders.set("Content-Type", "application/json");
  }
  return new Response(text, { status, headers: resultHeaders });
}
