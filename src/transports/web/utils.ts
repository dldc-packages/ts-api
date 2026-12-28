import { parseJsonURL as parseAQF, stringifyJsonURL as stringifyAQF } from "./helpers/jsonurl.ts";

/**
 * Encode a JSON-compatible value into the AQF JsonURL wire format.
 * Kept for backwards compatibility; delegates to the internal AQF codec.
 */
export function stringifyJsonURL(obj: any): string | undefined {
  return stringifyAQF(obj);
}

/**
 * Decode AQF JsonURL wire text (with or without a leading `?`).
 */
export function parseJsonURL(str: string): any {
  return parseAQF(str);
}

export { decodePath, encodePath } from "./helpers/path.ts";
