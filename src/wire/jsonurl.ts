/*
  Internal AQF-only JsonURL codec derived from @jsonurl/jsonurl 1.1.8.

  MIT License

  Copyright (c) 2020 David MacCormack

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.

  Modifications for ts-api:
  - AQF-only (options AQF: true, noEmptyComposite: true built in), with no
    prototype patching and no generic options/callback machinery.
  - Fixes upstream `!-` decoding: it now unescapes to a literal "-", so strings
    such as "-0", "-1", "-1.5", "-123" and "-1e3" round-trip as strings.
  - Fixes `+` space/plus disambiguation after an escaped bang (`!!+`), by
    checking the parity of the preceding bang tokens instead of only looking at
    the immediately preceding character.
  - Adds parse depth/char/value limits and stringify cycle/depth guards.
*/

export interface TJsonURLLimits {
  /** Maximum number of input characters accepted by the parser. */
  readonly maxChars: number;
  /** Maximum number of values accepted by the parser. */
  readonly maxValues: number;
  /** Maximum composite nesting depth accepted by the parser. */
  readonly maxDepth: number;
}

/** Default parser limits. */
export const JSONURL_LIMITS: TJsonURLLimits = {
  maxChars: 1 << 15,
  maxValues: 1 << 12,
  maxDepth: 128,
};

/** Maximum composite nesting depth accepted by the stringifier. */
const MAX_STRINGIFY_DEPTH = 512;

const MSG_EXPECT_STRUCTCHAR = "JSON->URL: expected comma, open paren, or close paren";
const MSG_EXPECT_MOREARRAY = "JSON->URL: expected comma or close paren";
const MSG_EXPECT_VALUE = "JSON->URL: expected value";
const MSG_EXPECT_LITERAL = "JSON->URL: expected literal value";
const MSG_BADCHAR = "JSON->URL: unexpected character";
const MSG_STILLOPEN = "JSON->URL: unexpected end of text inside composite";
const MSG_LIMIT_MAXCHARS = "JSON->URL: MaxParseChars exceeded";
const MSG_LIMIT_MAXDEPTH = "JSON->URL: MaxParseDepth exceeded";
const MSG_LIMIT_MAXVALUES = "JSON->URL: MaxParseValues exceeded";
const MSG_IMPLIED_STRING_EMPTY = "JSON->URL: the empty string is not allowed";
const MSG_BAD_ESCAPE = "JSON->URL: invalid escape sequence";
const MSG_BAD_PCTENC = "JSON->URL: invalid percent-encoded sequence";
const MSG_EXPECT_OBJVALUE = "JSON->URL: expected object value";

const CHAR_BANG = 0x21;
const CHAR_PERCENT = 0x25;
const CHAR_PAREN_OPEN = 0x28;
const CHAR_PAREN_CLOSE = 0x29;
const CHAR_PLUS = 0x2b;
const CHAR_COMMA = 0x2c;
const CHAR_DASH = 0x2d;
const CHAR_DOT = 0x2e;
const CHAR_0 = 0x30;
const CHAR_9 = 0x39;
const CHAR_COLON = 0x3a;
const CHAR_A = 0x41;
const CHAR_E = 0x45;
const CHAR_a = 0x61;
const CHAR_e = 0x65;
const CHAR_f = 0x66;
const CHAR_Z = 0x5a;
const CHAR_z = 0x7a;
const CHAR_UNDERSCORE = 0x5f;

function fmt(msg: string, pos?: number): string {
  return pos === undefined ? msg : `${msg} at position ${pos}`;
}

// ---------------------------------------------------------------------------
// Encoding (AQF stringify)
// ---------------------------------------------------------------------------

const EMPTY_STRING_AQF = "!e";
const AQF_ENCODE_REGEX = /[!(),:]|%2[01489BC]|%3[AB]/gi;
const AQF_ENCODE_MAP: Record<string, string> = {
  "%20": "+",
  "%21": "!!",
  "!": "!!",
  "%24": "$",
  "%28": "!(",
  "(": "!(",
  "%29": "!)",
  ")": "!)",
  "+": "!+",
  "%2B": "!+",
  "%2C": "!,",
  ",": "!,",
  "%3A": "!:",
  ":": "!:",
  "%3B": ";",
};

const RX_ENCODE_NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][-]?\d+)?$/;
const RX_ENCODE_NUMBER_PLUS = /^-?\d+(?:\.\d+)?[eE]\+\d+$/;
const RX_ENCODE_NUMBER_SPACE = /^-?\d+(?:\.\d+)?[eE] \d+$/;

function encodeStringLiteral(text: string): string {
  return encodeURIComponent(text).replace(AQF_ENCODE_REGEX, (match) => {
    const mapped = AQF_ENCODE_MAP[match];
    return mapped === undefined ? match : mapped;
  });
}

function isBoolNullNoPlusNumber(text: string): boolean {
  return text === "true" || text === "false" || text === "null" || RX_ENCODE_NUMBER.test(text);
}

function stringifyString(text: string, isKey: boolean): string {
  if (text.length === 0) {
    return EMPTY_STRING_AQF;
  }
  if (isBoolNullNoPlusNumber(text)) {
    // Keys are assumed to be strings by the grammar, so only values need the "!" prefix.
    return isKey ? text : "!" + text;
  }
  if (RX_ENCODE_NUMBER_PLUS.test(text)) {
    return text.replace("+", "!+");
  }
  if (RX_ENCODE_NUMBER_SPACE.test(text)) {
    return "!" + text.replace(" ", "+");
  }
  return encodeStringLiteral(text);
}

function stringifyValue(value: unknown, depth: number, ancestors: WeakSet<object>): string {
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "string":
      return stringifyString(value, false);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      return String(value);
    case "undefined":
      return "null";
    case "function":
      // Matches the upstream container behavior with callFunctions disabled.
      return "undefined";
    case "bigint":
    case "symbol":
      throw new TypeError(`Cannot stringify ${typeof value} with JsonURL`);
  }
  if (depth > MAX_STRINGIFY_DEPTH) {
    throw new RangeError("JSON->URL: MaxStringifyDepth exceeded");
  }
  if (ancestors.has(value)) {
    throw new TypeError("JSON->URL: cannot stringify cyclic structure");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      let ret = "";
      let first = true;
      for (let index = 0; index < value.length; index++) {
        if (!(index in value)) {
          continue;
        }
        const element = value[index];
        if (typeof element === "function") {
          continue;
        }
        const encoded =
          element === undefined || element === null
            ? "null"
            : stringifyValue(element, depth + 1, ancestors);
        ret += (first ? "" : ",") + encoded;
        first = false;
      }
      return first ? "()" : `(${ret})`;
    }
    const record = value as Record<string, unknown>;
    let ret = "";
    let first = true;
    for (const key of Object.keys(record)) {
      const member = record[key];
      if (typeof member === "function") {
        continue;
      }
      const encodedValue =
        member === undefined || member === null
          ? "null"
          : stringifyValue(member, depth + 1, ancestors);
      const encodedKey = stringifyString(key, true);
      ret += `${first ? "" : ","}${encodedKey}:${encodedValue}`;
      first = false;
    }
    return first ? "(:)" : `(${ret})`;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Stringify a JSON-compatible value to the AQF wire format.
 * Returns `undefined` when the top-level value is `undefined`.
 */
export function stringifyJsonURL(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "function") {
    return "(:)";
  }
  return stringifyValue(value, 0, new WeakSet<object>());
}

// ---------------------------------------------------------------------------
// Parsing (AQF parse)
// ---------------------------------------------------------------------------

const RX_AQF_DECODE_ESCAPE = /(![\s\S]?)/g;

const UNESCAPE: Record<string, string> = {
  "!": "!",
  "(": "(",
  ")": ")",
  "+": "+",
  ",": ",",
  "-": "-",
  ":": ":",
  "0": "0",
  "1": "1",
  "2": "2",
  "3": "3",
  "4": "4",
  "5": "5",
  "6": "6",
  "7": "7",
  "8": "8",
  "9": "9",
  t: "t",
  f: "f",
  n: "n",
};

interface TDecodedChar {
  readonly code: number;
  readonly next: number;
}

interface TParseContext {
  readonly text: string;
  readonly end: number;
  readonly limits: TJsonURLLimits;
  numValues: number;
  depth: number;
}

function hexDigit(text: string, pos: number): number {
  const code = text.charCodeAt(pos);
  if (code >= CHAR_0 && code <= CHAR_9) {
    return code - CHAR_0;
  }
  if (code >= CHAR_A && code <= 0x46) {
    return code - CHAR_A + 10;
  }
  if (code >= CHAR_a && code <= CHAR_f) {
    return code - CHAR_a + 10;
  }
  throw new SyntaxError(fmt(MSG_BAD_PCTENC, pos));
}

/** Decode one AQF unit (a raw char or a %XX escape) at `pos`. */
function decodeAt(text: string, pos: number, end: number): TDecodedChar {
  const code = text.charCodeAt(pos);
  if (code === CHAR_PERCENT) {
    if (end <= pos + 2) {
      throw new SyntaxError(fmt(MSG_BAD_PCTENC, pos));
    }
    const high = hexDigit(text, pos + 1);
    const low = hexDigit(text, pos + 2);
    return { code: (high << 4) | low, next: pos + 3 };
  }
  return { code, next: pos + 1 };
}

function isRawLiteralSafe(code: number): boolean {
  if (code >= CHAR_0 && code <= CHAR_9) {
    return true;
  }
  if ((code >= CHAR_A && code <= CHAR_Z) || (code >= CHAR_a && code <= CHAR_z)) {
    return true;
  }
  switch (code) {
    case CHAR_BANG:
    case 0x24: // $
    case CHAR_PERCENT:
    case 0x27: // '
    case 0x2a: // *
    case CHAR_PLUS:
    case CHAR_DASH:
    case CHAR_DOT:
    case 0x2f: // /
    case 0x3b: // ;
    case 0x3f: // ?
    case 0x40: // @
    case CHAR_UNDERSCORE:
    case 0x7e: // ~
      return true;
    default:
      return false;
  }
}

function isStructuralCode(code: number): boolean {
  return (
    code === CHAR_PAREN_OPEN ||
    code === CHAR_PAREN_CLOSE ||
    code === CHAR_COMMA ||
    code === CHAR_COLON
  );
}

/**
 * Find the raw end index of the literal starting at `start`.
 * Structural characters end the literal; `!` escapes the next decoded unit.
 */
function findLiteralEnd(ctx: TParseContext, start: number): number {
  const text = ctx.text;
  const end = ctx.end;
  let pos = start;
  let ret = pos;
  for (;;) {
    if (end <= pos) {
      return end;
    }
    const rawCode = text.charCodeAt(pos);
    if (!isRawLiteralSafe(rawCode) && !isStructuralCode(rawCode)) {
      // Includes raw spaces, quotes, '&', '=', non-ASCII and control chars.
      throw new SyntaxError(fmt(MSG_BADCHAR, ret));
    }
    const decoded = decodeAt(text, pos, end);
    pos = decoded.next;
    if (isStructuralCode(decoded.code)) {
      return ret;
    }
    if (decoded.code === CHAR_BANG) {
      if (pos === end) {
        throw new SyntaxError(fmt(MSG_BAD_ESCAPE, ret));
      }
      // Consume the escaped decoded unit (it may itself be percent-encoded).
      pos = decodeAt(text, pos, end).next;
      ret = pos;
      continue;
    }
    ret = pos;
  }
}

/** Peek the decoded char at `pos`, or `undefined` at end of input. */
function peekDecodedCode(ctx: TParseContext, pos: number): TDecodedChar | undefined {
  if (pos >= ctx.end) {
    return undefined;
  }
  return decodeAt(ctx.text, pos, ctx.end);
}

function consumeCode(ctx: TParseContext, pos: number, code: number): number | undefined {
  if (pos >= ctx.end) {
    return undefined;
  }
  const decoded = decodeAt(ctx.text, pos, ctx.end);
  return decoded.code === code ? decoded.next : undefined;
}

function checkValueLimit(ctx: TParseContext, pos: number): void {
  ctx.numValues += 1;
  if (ctx.numValues > ctx.limits.maxValues) {
    throw new Error(fmt(MSG_LIMIT_MAXVALUES, pos));
  }
}

function parseTrueFalseNull(
  text: string,
  start: number,
  litend: number,
  forceString: boolean,
): { matched: boolean; value?: unknown } {
  const raw = text.substring(start, litend);
  switch (raw.length) {
    case 4:
      if (raw === "true") {
        return { matched: true, value: forceString ? "true" : true };
      }
      if (raw === "null") {
        return { matched: true, value: forceString ? "null" : null };
      }
      break;
    case 5:
      if (raw === "false") {
        return { matched: true, value: forceString ? "false" : false };
      }
      break;
  }
  return { matched: false };
}

function parseNumberLiteral(
  ctx: TParseContext,
  start: number,
  litend: number,
  forceString: boolean,
): { matched: boolean; value?: unknown } {
  const text = ctx.text;
  const end = ctx.end;
  let pos = start;

  const accept = (code: number): boolean => {
    if (pos >= litend) {
      return false;
    }
    const decoded = decodeAt(text, pos, end);
    if (decoded.code === code) {
      pos = decoded.next;
      return true;
    }
    return false;
  };

  const acceptPlusRaw = (): boolean => {
    if (pos < litend && text.charCodeAt(pos) === CHAR_PLUS) {
      pos += 1;
      return true;
    }
    return false;
  };

  const parseDigits = (): boolean => {
    let matched = false;
    while (pos < litend) {
      const decoded = decodeAt(text, pos, end);
      if (decoded.code < CHAR_0 || decoded.code > CHAR_9) {
        break;
      }
      pos = decoded.next;
      matched = true;
    }
    return matched;
  };

  const parseFraction = (): boolean => {
    if (litend <= pos) {
      return false;
    }
    const save = pos;
    if (accept(CHAR_DOT) && parseDigits()) {
      return true;
    }
    pos = save;
    return false;
  };

  const parseExponentValue = (): boolean => {
    if (litend <= pos) {
      return false;
    }
    if (!acceptPlusRaw()) {
      accept(CHAR_DASH);
    }
    return parseDigits();
  };

  const parseExponent = (): boolean => {
    const save = pos;
    if (pos < litend) {
      const decoded = decodeAt(text, pos, end);
      if (decoded.code === CHAR_E || decoded.code === CHAR_e) {
        pos = decoded.next;
        if (parseExponentValue()) {
          return true;
        }
      }
    }
    pos = save;
    return false;
  };

  const parseInteger = (): boolean => {
    if (litend <= pos) {
      return false;
    }
    if (accept(CHAR_0)) {
      return true;
    }
    return parseDigits();
  };

  accept(CHAR_DASH);
  if (!parseInteger()) {
    return { matched: false };
  }
  parseFraction();
  parseExponent();
  if (pos !== litend) {
    return { matched: false };
  }
  const rawNumber = decodeURIComponent(text.substring(start, litend));
  return {
    matched: true,
    value: forceString ? rawNumber : Number(rawNumber),
  };
}

/**
 * Whether the raw `+` at `offset` in `raw` is escaped to mean a literal `+`
 * (as opposed to a space). Bangs in AQF are escaped by pairing (`!!`, `%21`),
 * so only an odd count of immediately preceding bang tokens escapes the `+`.
 */
function plusIsEscaped(raw: string, offset: number): boolean {
  let index = offset;
  let bangs = 0;
  for (;;) {
    if (index >= 1 && raw.charCodeAt(index - 1) === CHAR_BANG) {
      bangs += 1;
      index -= 1;
      continue;
    }
    if (
      index >= 3 &&
      raw.charCodeAt(index - 3) === CHAR_PERCENT &&
      raw.charCodeAt(index - 2) === 0x32 &&
      raw.charCodeAt(index - 1) === 0x31
    ) {
      bangs += 1;
      index -= 3;
      continue;
    }
    break;
  }
  return bangs % 2 === 1;
}

function parseStringLiteral(text: string, start: number, litend: number): string {
  const raw = text.substring(start, litend);
  let spaced = "";
  for (let index = 0; index < raw.length; index++) {
    if (raw.charCodeAt(index) === CHAR_PLUS) {
      spaced += plusIsEscaped(raw, index) ? "+" : " ";
    } else {
      spaced += raw[index];
    }
  }
  const decoded = decodeURIComponent(spaced);
  if (decoded === EMPTY_STRING_AQF) {
    return "";
  }
  return decoded.replace(RX_AQF_DECODE_ESCAPE, (match, _capture, offset: number) => {
    if (match.length === 2) {
      const mapped = UNESCAPE[match.charAt(1)];
      if (mapped !== undefined) {
        return mapped;
      }
    }
    throw new SyntaxError(fmt(MSG_BAD_ESCAPE, start + offset));
  });
}

function parseLiteralAt(
  ctx: TParseContext,
  start: number,
  litend: number,
  forceString: boolean,
): unknown {
  if (litend <= start) {
    throw new SyntaxError(fmt(MSG_IMPLIED_STRING_EMPTY, start));
  }
  const tfn = parseTrueFalseNull(ctx.text, start, litend, forceString);
  if (tfn.matched) {
    return tfn.value;
  }
  const number = parseNumberLiteral(ctx, start, litend, forceString);
  if (number.matched) {
    return number.value;
  }
  return parseStringLiteral(ctx.text, start, litend);
}

function parseValueAt(ctx: TParseContext, pos: number): { value: unknown; next: number } {
  if (pos >= ctx.end) {
    throw new SyntaxError(fmt(MSG_STILLOPEN, pos));
  }
  checkValueLimit(ctx, pos);
  const decoded = decodeAt(ctx.text, pos, ctx.end);
  if (decoded.code === CHAR_PAREN_OPEN) {
    return parseComposite(ctx, decoded.next);
  }
  const litend = findLiteralEnd(ctx, pos);
  return { value: parseLiteralAt(ctx, pos, litend, false), next: litend };
}

function parseComposite(ctx: TParseContext, pos: number): { value: unknown; next: number } {
  ctx.depth += 1;
  if (ctx.depth > ctx.limits.maxDepth) {
    throw new Error(fmt(MSG_LIMIT_MAXDEPTH, pos));
  }
  try {
    if (pos >= ctx.end) {
      throw new SyntaxError(fmt(MSG_STILLOPEN, pos));
    }
    // Empty array: ()
    const emptyArrayEnd = consumeCode(ctx, pos, CHAR_PAREN_CLOSE);
    if (emptyArrayEnd !== undefined) {
      return { value: [], next: emptyArrayEnd };
    }
    // Empty object: (:)
    const afterColon = consumeCode(ctx, pos, CHAR_COLON);
    if (afterColon !== undefined) {
      const emptyObjectEnd = consumeCode(ctx, afterColon, CHAR_PAREN_CLOSE);
      if (emptyObjectEnd !== undefined) {
        return { value: {}, next: emptyObjectEnd };
      }
    }

    // First token: a nested composite (always an array element) or a literal.
    const firstDecoded = decodeAt(ctx.text, pos, ctx.end);
    if (firstDecoded.code === CHAR_PAREN_OPEN) {
      const first = parseComposite(ctx, firstDecoded.next);
      return finishArray(ctx, [first.value], first.next);
    }

    const litend = findLiteralEnd(ctx, pos);
    if (litend <= pos) {
      throw new SyntaxError(fmt(MSG_IMPLIED_STRING_EMPTY, pos));
    }
    const nextDecoded = peekDecodedCode(ctx, litend);
    const firstIsKey = nextDecoded?.code === CHAR_COLON;
    const firstLiteral = parseLiteralAt(ctx, pos, litend, firstIsKey);

    if (nextDecoded === undefined) {
      throw new SyntaxError(fmt(MSG_STILLOPEN, litend));
    }
    switch (nextDecoded.code) {
      case CHAR_PAREN_CLOSE:
        // Single-element array: (value)
        return { value: [firstLiteral], next: nextDecoded.next };
      case CHAR_COMMA: {
        // Multi-element array: (value, ...)
        const array = [firstLiteral];
        const secondValue = parseValueAt(ctx, nextDecoded.next);
        array.push(secondValue.value);
        return finishArray(ctx, array, secondValue.next);
      }
      case CHAR_COLON: {
        // Object: (key:value, ...)
        if (typeof firstLiteral !== "string") {
          // Keys are always parsed with forceString; this is unreachable.
          throw new SyntaxError(fmt(MSG_EXPECT_OBJVALUE, pos));
        }
        const object: Record<string, unknown> = {};
        const firstValue = parseValueAt(ctx, nextDecoded.next);
        object[firstLiteral] = firstValue.value;
        return finishObject(ctx, object, firstValue.next);
      }
      default:
        throw new SyntaxError(fmt(MSG_EXPECT_LITERAL, litend));
    }
  } finally {
    ctx.depth -= 1;
  }
}

function finishArray(
  ctx: TParseContext,
  array: unknown[],
  pos: number,
): { value: unknown[]; next: number } {
  for (;;) {
    const decoded = peekDecodedCode(ctx, pos);
    if (decoded === undefined) {
      throw new SyntaxError(fmt(MSG_STILLOPEN, pos));
    }
    if (decoded.code === CHAR_PAREN_CLOSE) {
      return { value: array, next: decoded.next };
    }
    if (decoded.code !== CHAR_COMMA) {
      throw new SyntaxError(fmt(MSG_EXPECT_MOREARRAY, pos));
    }
    const nextValue = parseValueAt(ctx, decoded.next);
    array.push(nextValue.value);
    pos = nextValue.next;
  }
}

function finishObject(
  ctx: TParseContext,
  object: Record<string, unknown>,
  pos: number,
): { value: Record<string, unknown>; next: number } {
  for (;;) {
    const decoded = peekDecodedCode(ctx, pos);
    if (decoded === undefined) {
      throw new SyntaxError(fmt(MSG_STILLOPEN, pos));
    }
    if (decoded.code === CHAR_PAREN_CLOSE) {
      return { value: object, next: decoded.next };
    }
    if (decoded.code !== CHAR_COMMA) {
      throw new SyntaxError(fmt(MSG_EXPECT_STRUCTCHAR, pos));
    }
    const keyStart = decoded.next;
    if (keyStart >= ctx.end) {
      throw new SyntaxError(fmt(MSG_STILLOPEN, keyStart));
    }
    if (peekDecodedCode(ctx, keyStart)?.code === CHAR_PAREN_OPEN) {
      throw new SyntaxError(fmt(MSG_IMPLIED_STRING_EMPTY, keyStart));
    }
    const keyEnd = findLiteralEnd(ctx, keyStart);
    const key = parseLiteralAt(ctx, keyStart, keyEnd, true);
    const colon = consumeCode(ctx, keyEnd, CHAR_COLON);
    if (colon === undefined) {
      throw new SyntaxError(fmt(MSG_EXPECT_OBJVALUE, keyEnd));
    }
    const nextValue = parseValueAt(ctx, colon);
    object[String(key)] = nextValue.value;
    pos = nextValue.next;
  }
}

/**
 * Parse AQF wire text into a JavaScript value. A single leading `?` is ignored
 * so callers can pass either a bare query string or `URL.search`.
 */
export function parseJsonURL(text: string, limits: TJsonURLLimits = JSONURL_LIMITS): any {
  if (text === undefined || text === null) {
    return undefined;
  }
  let input = String(text);
  if (input.startsWith("?")) {
    input = input.slice(1);
  }
  const end = input.length;
  if (end === 0) {
    throw new SyntaxError(fmt(MSG_EXPECT_VALUE, 0));
  }
  if (end > limits.maxChars) {
    throw new Error(MSG_LIMIT_MAXCHARS);
  }
  const ctx: TParseContext = {
    text: input,
    end,
    limits,
    numValues: 0,
    depth: 0,
  };
  const first = decodeAt(input, 0, end);
  let result: { value: unknown; next: number };
  if (first.code === CHAR_PAREN_OPEN) {
    result = parseComposite(ctx, first.next);
  } else {
    checkValueLimit(ctx, 0);
    const litend = findLiteralEnd(ctx, 0);
    result = { value: parseLiteralAt(ctx, 0, litend, false), next: litend };
  }
  if (result.next !== end) {
    throw new SyntaxError(fmt(MSG_EXPECT_LITERAL, 0));
  }
  return result.value;
}
