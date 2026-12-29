export interface TCodec {
  encode(value: unknown): unknown;
  decode(value: unknown): unknown;
}
