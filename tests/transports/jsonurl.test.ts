import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "@std/assert";
import { parseJsonURL, stringifyJsonURL } from "../../src/transports/web/utils.ts";

function roundTrip(value: unknown): unknown {
  const encoded = stringifyJsonURL(value);
  assertEquals(typeof encoded, "string");
  return parseJsonURL(encoded!);
}

test("jsonurl: primitives and empty composites", () => {
  assertEquals(stringifyJsonURL(null), "null");
  assertEquals(stringifyJsonURL(true), "true");
  assertEquals(stringifyJsonURL(false), "false");
  assertEquals(stringifyJsonURL(0), "0");
  assertEquals(stringifyJsonURL(123), "123");
  assertEquals(stringifyJsonURL(-123), "-123");
  assertEquals(stringifyJsonURL(undefined), undefined);

  assertEquals(stringifyJsonURL([]), "()");
  assertEquals(stringifyJsonURL({}), "(:)");
  assertEquals(stringifyJsonURL([[], {}]), "((),(:))");
  assertEquals(stringifyJsonURL({ a: {}, b: [] }), "(a:(:),b:())");

  for (const value of [null, true, false, 0, 1, -1, 1.5, -1.5, 123, -123, 1e21, 1.5e-7]) {
    assertEquals(roundTrip(value), value);
  }
});

test("jsonurl: ordinary negative numbers parse as numbers, negative-looking strings stay strings", () => {
  // Ordinary negative numbers are emitted without the string-escape "!" prefix.
  assertEquals(stringifyJsonURL([-1, -1.5, -123, -1e3]), "(-1,-1.5,-123,-1000)");
  const numbers = parseJsonURL("(-1,-1.5,-123,-1e3)");
  assertEquals(numbers, [-1, -1.5, -123, -1000]);
  for (const value of numbers) {
    assertEquals(typeof value, "number");
  }
  // "-0" parses to the negative-zero number, preserving its sign.
  assertEquals(Object.is(parseJsonURL("-0"), -0), true);

  // Negative-number-looking strings use the AQF "!" literal prefix and must
  // round-trip as strings (upstream decoded "!-" to "," — regression guard).
  const negativeStrings = ["-0", "-1", "-1.5", "-123", "-1e3"];
  assertEquals(stringifyJsonURL(negativeStrings), "(!-0,!-1,!-1.5,!-123,!-1e3)");
  const parsed = parseJsonURL("(!-0,!-1,!-1.5,!-123,!-1e3)");
  assertEquals(parsed, negativeStrings);
  for (const value of parsed) {
    assertEquals(typeof value, "string");
  }
  // Explicitly guard against the upstream bug output ",1".
  assertEquals(parseJsonURL("!-1"), "-1");
  assertEquals(parseJsonURL("(!-0)"), ["-0"]);
  assertEquals(parseJsonURL("(!-1.5)"), ["-1.5"]);
  assertEquals(parseJsonURL("(!!-1)"), ["!-1"]);

  // String vs number distinction for positive-number-looking strings too.
  assertEquals(stringifyJsonURL("0"), "!0");
  assertEquals(parseJsonURL("!0"), "0");
  assertEquals(parseJsonURL("0"), 0);
  assertEquals(parseJsonURL("!1"), "1");
  assertEquals(parseJsonURL("1"), 1);
});

test("jsonurl: boolean/null-like and plus/exponent strings", () => {
  const encodedCases: Array<[string, string]> = [
    ["true", "!true"],
    ["false", "!false"],
    ["null", "!null"],
    ["1e+3", "1e!+3"],
    ["-1e+3", "-1e!+3"],
    ["1e 3", "!1e+3"],
    ["-1e 3", "!-1e+3"],
    ["1.0e+3", "1.0e!+3"],
    ["-1.0e+3", "-1.0e!+3"],
  ];
  for (const [value, encoded] of encodedCases) {
    assertEquals(stringifyJsonURL(value), encoded);
    assertEquals(parseJsonURL(encoded), value);
  }
  // Literal numeric-looking strings without escapes stay strings on round-trip.
  for (const value of ["true", "false", "null", "0", "1", "01", "1e3", "-1e3"]) {
    assertEquals(roundTrip(value), value);
  }
});

test("jsonurl: all string edge cases round-trip", () => {
  const strings = [
    "",
    "!e",
    "!",
    "!!",
    "true",
    "false",
    "null",
    "0",
    "1",
    "-0",
    "-1",
    "-1.5",
    "-123",
    "-1e3",
    "1e3",
    "1e+3",
    "-1e+3",
    "1e 3",
    "-1e 3",
    "1.0e+3",
    "01",
    "a",
    "a b",
    "a+b",
    " ",
    "+",
    "+ ",
    " +",
    "! ",
    " !",
    "! !",
    "!! ",
    "!+",
    "!+ ",
    "!!+",
    "a+b c",
    "a b+c",
    "a!b",
    "!e ",
    "e!",
    "(",
    ")",
    "()",
    "(a,b:c)",
    "!(",
    "!)",
    "!, ",
    "!",
    "!-",
    "!-0",
    "a(b),c:d!e",
    ",",
    ":",
    "!:",
    "!,",
    "%",
    "%20",
    "%2B",
    "%21",
    "%ZZ",
    'has "quotes" + spaces',
    "single 'quote'",
    "both \" and ' quotes",
    '{"a":1}',
    "é",
    "你好",
    "emoji 🚀",
    "tab\tnewline\ncarriage\r",
    "line~dash.dot_under",
    "slash/back\\slash",
    "amp&equals=question?at@dollar$star*semicolon;",
  ];
  const encoded = stringifyJsonURL(strings);
  assertEquals(typeof encoded, "string");
  assertEquals(parseJsonURL(encoded!), strings);
  for (const value of strings) {
    assertEquals(roundTrip(value), value, `round-trip failed for ${JSON.stringify(value)}`);
  }
});

test("jsonurl: exact AQF output for special strings and keys", () => {
  const encodedCases: Array<[unknown, string]> = [
    ["", "!e"],
    ["!", "!!"],
    ["!e", "!!e"],
    ["! ", "!!+"],
    ["! !", "!!+!!"],
    ["!! ", "!!!!+"],
    ["!+", "!!!+"],
    [" ", "+"],
    ["+", "!+"],
    ["a b", "a+b"],
    ["a+b", "a!+b"],
    ["a(b)", "a!(b!)"],
    ["a,b", "a!,b"],
    ["a:b", "a!:b"],
    ["a!b", "a!!b"],
    ["a%b", "a%25b"],
    ["a'b", "a'b"],
    ['a"b', "a%22b"],
    ["a;b", "a;b"],
    ["a/b", "a%2Fb"],
    ["é", "%C3%A9"],
    ["你好", "%E4%BD%A0%E5%A5%BD"],
    [{ a: 1, b: "x" }, "(a:1,b:x)"],
    [{ "": 1 }, "(!e:1)"],
    [{ true: "false" }, "(true:!false)"],
    [{ "-1": "x" }, "(-1:x)"],
    [{ "1e+3": "x" }, "(1e!+3:x)"],
    [{ "1e 3": "x" }, "(!1e+3:x)"],
    [{ "!": "," }, "(!!:!,)"],
    [{ "(": ")" }, "(!(:!))"],
    [{ "a b": "x y" }, "(a+b:x+y)"],
    [["foo", 123], "(foo,123)"],
  ];
  for (const [value, encoded] of encodedCases) {
    assertEquals(stringifyJsonURL(value), encoded);
    assertEquals(parseJsonURL(encoded), value);
  }
});

test("jsonurl: object keys round-trip including special and edge-case keys", () => {
  const keys = [
    "",
    "true",
    "false",
    "null",
    "0",
    "1",
    "-0",
    "-1",
    "-1.5",
    "-1e3",
    "1e+3",
    "1e 3",
    "!",
    "! ",
    "!(",
    ")",
    ",",
    ":",
    "+",
    "a b",
    "a+b",
    "a'b",
    'a"b',
    "a%b",
    "?",
    "é",
    "你好",
  ];
  const object: Record<string, string> = {};
  let index = 0;
  for (const key of keys) {
    object[key] = `value-${index++}`;
  }
  assertEquals(roundTrip(object), object);
  for (const key of keys) {
    assertEquals(roundTrip({ [key]: key }), { [key]: key });
  }
});

test("jsonurl: nested arrays and objects round-trip", () => {
  const value = {
    list: [1, 2.5, -3, "foo", "bar baz", "qux+quux", true, false, null, "", "!e"],
    nested: [[], {}, [[1], [2, [3]]], { a: [], b: {}, c: { d: [null, "x y", "! "] } }],
    "-1": "negative-looking key",
    "1e+3": "plus key",
    "1e 3": "space exponent key",
    "": "empty key",
    "!": "bang key",
  };
  const encoded = stringifyJsonURL(value);
  assertEquals(typeof encoded, "string");
  assertEquals(parseJsonURL(encoded!), value);
});

test("jsonurl: leading '?' is accepted by parseJsonURL", () => {
  const values: unknown[] = [["-1", "-1.5"], { a: "a b", b: "x+y" }, "! ", "?mark", 123, null];
  for (const value of values) {
    const encoded = stringifyJsonURL(value);
    assertEquals(typeof encoded, "string");
    assertEquals(parseJsonURL(encoded!), value);
    assertEquals(parseJsonURL("?" + encoded!), value);
  }
  assertEquals(parseJsonURL("?a+b"), "a b");
  assertEquals(parseJsonURL("?(!-1)"), ["-1"]);
  assertEquals(parseJsonURL("?(:)"), {});
});

test("jsonurl: percent-decoding and AQF escapes are parsed", () => {
  assertEquals(parseJsonURL("%61%20%62"), "a b");
  assertEquals(parseJsonURL("%C3%A9"), "é");
  assertEquals(parseJsonURL("a%2Bb"), "a+b");
  assertEquals(parseJsonURL("a%25b"), "a%b");
  assertEquals(parseJsonURL("%22quoted%22"), '"quoted"');
  assertEquals(parseJsonURL("%27single%27"), "'single'");
  assertEquals(parseJsonURL("a%3Fb"), "a?b");
  assertEquals(parseJsonURL("a%26b"), "a&b");
  assertEquals(parseJsonURL("a%3Db"), "a=b");
  assertEquals(parseJsonURL("a%20b"), "a b");
  assertEquals(parseJsonURL("%21%21"), "!");

  // Escaped structure/space characters.
  assertEquals(parseJsonURL("(a%3A1)"), { a: 1 });
  assertEquals(parseJsonURL("(1%2C2)"), [1, 2]);
  assertEquals(parseJsonURL("a+b"), "a b");
  assertEquals(parseJsonURL("a!+b"), "a+b");
  assertEquals(parseJsonURL("!!+"), "! ");
  assertEquals(parseJsonURL("!!!!+"), "!! ");
  assertEquals(parseJsonURL("!!!+"), "!+");
  assertEquals(parseJsonURL("!e"), "");
  assertEquals(parseJsonURL("!!"), "!");
  assertEquals(parseJsonURL("!("), "(");
  assertEquals(parseJsonURL("!)"), ")");
  assertEquals(parseJsonURL("!,"), ",");
  assertEquals(parseJsonURL("!:"), ":");
  assertEquals(parseJsonURL("!-"), "-");
  assertEquals(parseJsonURL("(!e)"), [""]);
  assertEquals(parseJsonURL("(a:!e)"), { a: "" });
});

test("jsonurl: stringify matches AQF output expectations for objects and literals", () => {
  assertEquals(stringifyJsonURL(["foo", 123]), "(foo,123)");
  assertEquals(stringifyJsonURL({ wrapped: ["foo", 123] }), "(wrapped:(foo,123))");
  assertEquals(stringifyJsonURL('has "quotes" + spaces'), "has+%22quotes%22+!++spaces");
});

test("jsonurl: malformed input throws SyntaxError", () => {
  const malformed = [
    "",
    "?",
    "(",
    "(:",
    "(1",
    "(1,",
    "(a:)",
    "(a:1",
    "(a:1,)",
    "(1,)",
    "(,)",
    "(::)",
    "a b",
    "!x",
    "!",
    "%",
    "%ZZ",
    "1,2",
    "(1))",
    ")b",
  ];
  for (const input of malformed) {
    assertThrows(
      () => parseJsonURL(input),
      SyntaxError,
      undefined,
      `expected SyntaxError for ${JSON.stringify(input)}`,
    );
  }
});

test("jsonurl: depth, length and value guards", () => {
  // Nested composites deeper than the parse depth limit.
  const tooDeep = "(".repeat(200) + ")".repeat(200);
  assertThrows(() => parseJsonURL(tooDeep), Error, "MaxParseDepth");

  // Inputs longer than the parse character limit.
  assertThrows(() => parseJsonURL("a".repeat((1 << 15) + 1)), Error, "MaxParseChars");

  // More values than the parse value limit.
  const tooManyValues = "(" + Array.from({ length: 5000 }, () => "0").join(",") + ")";
  assertThrows(() => parseJsonURL(tooManyValues), Error, "MaxParseValues");

  // Cyclic values and excessive stringify depth are rejected rather than
  // overflowing the call stack.
  const cyclicArray: unknown[] = [];
  cyclicArray.push(cyclicArray);
  assertThrows(() => stringifyJsonURL(cyclicArray), TypeError);
  const cyclicObject: Record<string, unknown> = {};
  cyclicObject.self = cyclicObject;
  assertThrows(() => stringifyJsonURL(cyclicObject), TypeError);

  let tooDeepToEncode: unknown = 0;
  for (let index = 0; index < 600; index++) {
    tooDeepToEncode = [tooDeepToEncode];
  }
  assertThrows(() => stringifyJsonURL(tooDeepToEncode), RangeError);

  // Reasonable nesting within the limits still round-trips.
  let nested: unknown = "leaf";
  for (let index = 0; index < 100; index++) {
    nested = [nested];
  }
  assertEquals(roundTrip(nested), nested);
});

test("jsonurl: does not patch built-in prototypes", () => {
  assertEquals("toJsonURLText" in Array.prototype, false);
  assertEquals("toJsonURLText" in Object.prototype, false);
  assertEquals("toJsonURLText" in String.prototype, false);
  assertEquals("toJsonURLText" in Number.prototype, false);
  assertEquals("toJsonURLText" in Boolean.prototype, false);
});
