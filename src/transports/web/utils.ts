import { parseJsonURL as parseAQF, stringifyJsonURL as stringifyAQF } from "./helpers/jsonurl.ts";

export function stringifyJsonURL(obj: any): string | undefined {
  return stringifyAQF(obj);
}

export function parseJsonURL(str: string): any {
  return parseAQF(str);
}

export { decodePath, encodePath } from "./helpers/path.ts";
