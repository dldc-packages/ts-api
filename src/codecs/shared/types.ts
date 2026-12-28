/**
 * Codec boundary shared by every transport.
 *
 * A codec transforms a runtime value into a JSON-compatible value (and back).
 * Transports own the actual message framing (JSON text, AQF query strings, SSE
 * events); codecs only transform values in between.
 */
export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}
