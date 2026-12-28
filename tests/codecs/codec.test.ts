import { describe, test } from "vite-plus/test";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { Temporal } from "temporal-polyfill";
import { jsonCodec } from "../../src/codecs/json/mod.ts";
import {
  createZenjsonCodec,
  zenjsonCodec,
  type TZenjsonType,
} from "../../src/codecs/zenjson/mod.ts";
import {
  CodecErreur,
  createStandardCodec,
  dateCustomType,
  defineCustomType,
  standardCodec,
  standardCodecs,
  TEMPORAL_TYPE_NAMES,
  temporalCustomType,
  type TCodecErrorCode,
  type TStandardCodec,
  type TTemporalTypeName,
  type TCustomTypeDescriptor,
} from "../../src/standard/codecs.ts";

function withoutGlobalTemporal<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
  try {
    delete (globalThis as { Temporal?: unknown }).Temporal;
    assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
    return fn();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "Temporal", descriptor);
    } else {
      delete (globalThis as { Temporal?: unknown }).Temporal;
    }
  }
}

function expectCodecError(fn: () => unknown, label: string): Error {
  try {
    fn();
  } catch (error) {
    if (CodecErreur.has(error)) {
      return error as Error;
    }
    throw new Error(`Expected CodecErreur for ${label}, got ${String(error)}`);
  }
  throw new Error(`Expected CodecErreur for ${label}, but nothing was thrown`);
}

function assertJsonSafe(value: unknown, path = "$"): void {
  if (value === null) return;
  const type = typeof value;
  if (type === "string" || type === "boolean") return;
  if (type === "number") {
    assertEquals(
      Number.isFinite(value) && !Object.is(value, -0),
      true,
      `${path} is not a JSON-safe number`,
    );
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertEquals(index in value, true, `${path}[${index}] is a sparse hole`);
      assertJsonSafe(value[index], `${path}[${index}]`);
    }
    return;
  }
  if (type === "object") {
    const proto = Object.getPrototypeOf(value);
    assertEquals(
      proto === Object.prototype || proto === null,
      true,
      `${path} is not a plain object`,
    );
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      assertEquals(item !== undefined, true, `${path}.${key} is undefined`);
      assertJsonSafe(item, `${path}.${key}`);
    }
    return;
  }
  throw new Error(`${path} has non-JSON type ${type}`);
}

function codecRoundTrip<T>(codec: TStandardCodec, value: T): T {
  const encoded = codec.encode(value);
  assertJsonSafe(encoded);
  const text = JSON.stringify(encoded);
  const parsed = JSON.parse(text);
  return codec.decode(parsed) as T;
}

function assertCodecError(
  error: Error,
  expected: {
    code: TCodecErrorCode;
    tag?: string;
    path?: string;
    messageIncludes?: string;
    hasCause?: boolean;
  },
): void {
  const data = CodecErreur.get(error);
  if (!data) {
    throw new Error(`Expected error tagged in CodecErreur (${error.message})`);
  }
  assertEquals(data.code, expected.code, `code (${error.message})`);
  if (expected.tag !== undefined) {
    assertEquals(data.tag, expected.tag, `tag (${error.message})`);
  }
  if (expected.path !== undefined) {
    assertEquals(data.path, expected.path, `path (${error.message})`);
  }
  if (expected.hasCause) {
    assertEquals(error.cause instanceof Error, true, `cause should be an Error (${error.message})`);
  }
  if (expected.messageIncludes !== undefined) {
    assertStringIncludes(error.message, expected.messageIncludes);
  }
}

class Point {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

function makeSparseArray(): unknown[] {
  const sparse: unknown[] = [1];
  sparse[2] = 3;
  return sparse;
}

const pointCustomType: TCustomTypeDescriptor<Point, [number, number]> = defineCustomType<
  Point,
  [number, number]
>({
  tag: "point",
  check: (value): value is Point => value instanceof Point,
  serialize: (value) => [value.x, value.y],
  deserialize: (value) => {
    if (!Array.isArray(value) || value.length !== 2) {
      throw new Error("Point payload must be [x, y]");
    }
    if (typeof value[0] !== "number" || typeof value[1] !== "number") {
      throw new Error("Point coordinates must be numbers");
    }
    return new Point(value[0], value[1]);
  },
});

describe("codec metadata", () => {
  test("standardCodec is the strict web codec", () => {
    assertEquals(standardCodec.name, "web");
    assertEquals(standardCodec.customTypes, [
      "date",
      "bigint",
      "url",
      "regexp",
      "number",
      "temporal",
      "undefined",
    ]);
    assertEquals(standardCodecs.web, standardCodec);
    assertEquals(standardCodecs.json, jsonCodec);
  });

  test("jsonCodec is permissive identity with no traversal", () => {
    assertEquals(jsonCodec.name, "json");
    assertEquals(jsonCodec.customTypes, []);
    const map = new Map([["a", 1]]);
    assertEquals(jsonCodec.encode(map), map);
    const cyclic: any = { name: "cycle" };
    cyclic.self = cyclic;
    assertEquals(jsonCodec.encode(cyclic), cyclic);
    assertEquals(jsonCodec.decode(cyclic), cyclic);
    assertEquals(jsonCodec.encode(new Date("invalid")), jsonCodec.encode(new Date("invalid")));
  });
});

describe("strict codec round-trips", () => {
  test("Date, BigInt, URL, RegExp, special numbers and undefined", () => {
    const codec = createStandardCodec();
    const date = new Date("2024-01-15T12:34:56.789Z");
    const validDate = codecRoundTrip(codec, date);
    assertEquals(validDate instanceof Date, true);
    assertEquals(validDate.toISOString(), date.toISOString());

    for (const bigint of [0n, 1n, -1n, 123456789012345678901234567890n, -98765432109876543210n]) {
      assertEquals(codecRoundTrip(codec, bigint), bigint);
    }

    const url = new URL("https://example.com/a/b?x=1&y=two#frag");
    const restoredUrl = codecRoundTrip(codec, url);
    assertEquals(restoredUrl instanceof URL, true);
    assertEquals(restoredUrl.href, url.href);

    const regexp = /ab+c/gi;
    const restoredRegExp = codecRoundTrip(codec, regexp);
    assertEquals(restoredRegExp instanceof RegExp, true);
    assertEquals(restoredRegExp.source, regexp.source);
    assertEquals(restoredRegExp.flags, regexp.flags);

    assertEquals(codecRoundTrip(codec, Infinity), Infinity);
    assertEquals(codecRoundTrip(codec, -Infinity), -Infinity);
    assertEquals(Number.isNaN(codecRoundTrip(codec, NaN)), true);
    assertEquals(Object.is(codecRoundTrip(codec, -0), -0), true);
    assertEquals(Object.is(codecRoundTrip(codec, 0), 0), true);
    assertEquals(codecRoundTrip(codec, 42), 42);

    assertEquals(codecRoundTrip(codec, undefined), undefined);
    const withUndefined = codecRoundTrip(codec, { a: undefined, b: 1 });
    assertEquals(Object.hasOwn(withUndefined, "a"), true);
    assertEquals(withUndefined.a, undefined);
    assertEquals(withUndefined.b, 1);
    assertEquals(codecRoundTrip(codec, [1, undefined, 2]), [1, undefined, 2]);
  });

  test("encoded payloads match the documented shapes", () => {
    const codec = createStandardCodec();
    assertEquals(codec.encode(123n), {
      json: { negative: false, digits: "123" },
      meta: { values: ["bigint"], v: 1 },
    });
    assertEquals(codec.encode(-123n), {
      json: { negative: true, digits: "123" },
      meta: { values: ["bigint"], v: 1 },
    });
    assertEquals(codec.encode(/ab/gi), {
      json: { source: "ab", flags: "gi" },
      meta: { values: ["regexp"], v: 1 },
    });
    assertEquals(codec.encode(-0), {
      json: "NegZero",
      meta: { values: ["number"], v: 1 },
    });
    assertEquals(codec.encode(undefined), {
      json: null,
      meta: { values: ["undefined"], v: 1 },
    });
    assertEquals(codec.encode({ a: undefined, b: 1 }), {
      json: { a: null, b: 1 },
      meta: { values: { a: ["undefined"] }, v: 1 },
    });
  });

  test("restore accepts both NegZero and -0 number tokens", () => {
    const codec = createStandardCodec();
    assertEquals(
      Object.is(codec.decode({ json: "NegZero", meta: { v: 1, values: ["number"] } }), -0),
      true,
    );
    assertEquals(
      Object.is(codec.decode({ json: "-0", meta: { v: 1, values: ["number"] } }), -0),
      true,
    );
  });

  test("nested values, own constructor key and escaped metadata keys", () => {
    const codec = createStandardCodec();
    const input: any = {
      constructor: "own-constructor-string",
      "a.b": new Date("2024-01-02T03:04:05.006Z"),
      "a\\b": 99n,
      "dots.and\\slashes.": undefined,
      nested: {
        constructor: new Date("2020-02-29T00:00:00.000Z"),
        list: [NaN, -0, Infinity, { "x.y": /foo/g }],
      },
    };
    const decoded = codecRoundTrip(codec, input);
    assertEquals(decoded.constructor, "own-constructor-string");
    assertEquals(Object.getPrototypeOf(decoded), Object.prototype);
    assertEquals(decoded["a.b"] instanceof Date, true);
    assertEquals(decoded["a.b"].toISOString(), "2024-01-02T03:04:05.006Z");
    assertEquals(decoded["a\\b"], 99n);
    assertEquals(Object.hasOwn(decoded, "dots.and\\slashes."), true);
    assertEquals(decoded["dots.and\\slashes."], undefined);
    assertEquals(decoded.nested.constructor instanceof Date, true);
    assertEquals(decoded.nested.constructor.toISOString(), "2020-02-29T00:00:00.000Z");
    assertEquals(Number.isNaN(decoded.nested.list[0]), true);
    assertEquals(Object.is(decoded.nested.list[1], -0), true);
    assertEquals(decoded.nested.list[2], Infinity);
    assertEquals(decoded.nested.list[3]["x.y"] instanceof RegExp, true);
    assertEquals(decoded.nested.list[3]["x.y"].source, "foo");
  });

  test("all 8 Temporal types round-trip with injected namespace and no globalThis.Temporal", () => {
    withoutGlobalTemporal(() => {
      const codec = createStandardCodec({ temporal: Temporal as any });
      const values: [TTemporalTypeName, any][] = [
        ["Instant", Temporal.Instant.from("2024-01-15T12:34:56.789Z")],
        [
          "ZonedDateTime",
          Temporal.ZonedDateTime.from("2024-01-15T12:34:56.789+01:00[Europe/Paris]"),
        ],
        ["PlainDateTime", Temporal.PlainDateTime.from("2024-01-15T12:34:56.789")],
        ["PlainDate", Temporal.PlainDate.from("2024-01-15")],
        ["PlainTime", Temporal.PlainTime.from("12:34:56.789")],
        ["PlainYearMonth", Temporal.PlainYearMonth.from("2024-01")],
        ["PlainMonthDay", Temporal.PlainMonthDay.from("01-15")],
        ["Duration", Temporal.Duration.from({ days: 2, hours: 3, minutes: 4 })],
      ];
      assertEquals(
        values.map(([kind]) => kind),
        [...TEMPORAL_TYPE_NAMES],
      );
      for (const [kind, value] of values) {
        const encoded = codec.encode(value) as any;
        assertJsonSafe(encoded);
        assertEquals(encoded.json, { kind, value: value.toString() });
        assertEquals(encoded.meta, { values: ["temporal"], v: 1 });
        const decoded = codec.decode(JSON.parse(JSON.stringify(encoded))) as any;
        assertEquals(decoded instanceof (Temporal as any)[kind], true, `${kind} instance`);
        assertEquals(decoded.toString(), value.toString(), `${kind} toString`);
        if (typeof decoded.equals === "function") {
          assertEquals(decoded.equals(value), true, `${kind} equals`);
        }
        assertEquals((globalThis as { Temporal?: unknown }).Temporal, undefined);
      }
    });
  });

  test("Temporal restore uses the injected namespace and errors clearly when absent", () => {
    withoutGlobalTemporal(() => {
      const fakeTemporal = {
        PlainDate: {
          from: (value: string) => ({ fakePlainDate: value }),
        },
      };
      const codec = createStandardCodec({ temporal: fakeTemporal });
      const decoded = codec.decode({
        json: { kind: "PlainDate", value: "2024-01-15" },
        meta: { v: 1, values: ["temporal"] },
      });
      assertEquals(decoded, { fakePlainDate: "2024-01-15" });

      const missing = expectCodecError(
        () =>
          createStandardCodec().decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }),
        "missing temporal namespace",
      );
      assertCodecError(missing, {
        code: "TemporalUnavailable",
        tag: "temporal",
        messageIncludes: "Temporal.PlainDate",
        hasCause: true,
      });
      assertStringIncludes(missing.message, "not available");

      const partial = createStandardCodec({ temporal: { Instant: Temporal.Instant as any } });
      const missingKind = expectCodecError(
        () =>
          partial.decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }),
        "missing temporal kind",
      );
      assertCodecError(missingKind, {
        code: "TemporalUnavailable",
        tag: "temporal",
        messageIncludes: "Temporal.PlainDate",
      });
    });
  });

  test("shared references are duplicated, not preserved", () => {
    const codec = createStandardCodec();
    const shared = { x: 1 };
    const decoded = codecRoundTrip(codec, [shared, shared]);
    assertEquals(decoded, [{ x: 1 }, { x: 1 }]);
    assertEquals(decoded[0] === decoded[1], false);

    const sharedDate = new Date("2024-01-15T00:00:00.000Z");
    const decodedDates = codecRoundTrip(codec, { a: sharedDate, b: sharedDate });
    assertEquals(decodedDates.a instanceof Date, true);
    assertEquals(decodedDates.b instanceof Date, true);
    assertEquals(decodedDates.a === decodedDates.b, false);
  });
});

describe("strict codec rejections", () => {
  test("encode rejects Map, Set, Error, class, function, symbol and sparse arrays", () => {
    class MyClass {
      constructor(public x: number) {}
    }
    const cases: [string, unknown, string, string][] = [
      ["Map", new Map([["a", 1]]), "Map", "$"],
      ["Set", new Set([1]), "Set", "$"],
      ["Error", new Error("boom"), "Error", "$"],
      ["class", new MyClass(1), "MyClass", "$"],
      ["function", function namedFn() {}, "function namedFn", "$"],
      ["symbol", Symbol("s"), "Symbol(s)", "$"],
      ["sparse", makeSparseArray(), "undefined", "$[1]"],
    ];
    const codec = createStandardCodec();
    for (const [label, value, fragment, path] of cases) {
      const error = expectCodecError(() => codec.encode(value), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        path,
        messageIncludes: fragment,
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }

    const nested = expectCodecError(() => codec.encode({ x: { y: new Map() } }), "nested Map");
    assertCodecError(nested, {
      code: "InvalidJsonValue",
      path: "$.x.y",
      messageIncludes: "Expected a JSON-compatible value at $.x.y",
    });
  });

  test("encode rejects invalid Date values", () => {
    const codec = createStandardCodec();
    const error = expectCodecError(() => codec.encode(new Date("invalid")), "invalid Date");
    assertCodecError(error, {
      code: "InvalidCustomTypeValue",
      tag: "date",
      messageIncludes: "invalid Date",
    });
  });

  test("encode detects cycles via wrapped CycleDetected", () => {
    const codec = createStandardCodec();
    const cyclicObject: any = { name: "root" };
    cyclicObject.self = cyclicObject;
    const objectError = expectCodecError(() => codec.encode(cyclicObject), "cyclic object");
    assertCodecError(objectError, { code: "CycleDetected", hasCause: true });
    assertEquals(CodecErreur.get(objectError)?.tag, undefined);

    const cyclicArray: any[] = [];
    cyclicArray.push(cyclicArray);
    const arrayError = expectCodecError(() => codec.encode(cyclicArray), "cyclic array");
    assertCodecError(arrayError, { code: "CycleDetected", hasCause: true });
  });

  test("decode rejects non-JSON json trees", () => {
    const codec = createStandardCodec();
    const invalidTrees: [string, unknown][] = [
      ["Map", { json: new Map([["a", 1]]) }],
      ["nested Map", { json: { x: new Set([1]) } }],
      ["Error", { json: new Error("x") }],
      ["Date", { json: new Date() }],
      ["undefined", { json: { a: undefined } }],
      ["NaN", { json: NaN }],
      ["-0", { json: -0 }],
      ["Infinity", { json: Infinity }],
      ["bigint", { json: 1n }],
      ["sparse array", { json: makeSparseArray() }],
      ["function", { json: { f: () => 1 } }],
      ["class", { json: { p: new Point(1, 2) } }],
      ["symbol", { json: Symbol("s") }],
    ];
    for (const [label, input] of invalidTrees) {
      const error = expectCodecError(() => codec.decode(input), label);
      assertCodecError(error, {
        code: "InvalidJsonValue",
        messageIncludes: "Expected a JSON-compatible value",
        hasCause: true,
      });
      assertEquals(CodecErreur.get(error)?.tag, undefined);
    }
  });

  test("decode rejects malformed envelopes and invalid metadata", () => {
    const codec = createStandardCodec();
    const cases: [string, unknown][] = [
      ["missing json", { notJson: 1 }],
      ["null", null],
      ["array", []],
      ["bad meta", { json: 1, meta: [] }],
      ["bad version", { json: 1, meta: { v: 2 } }],
      ["missing version with values", { json: 1, meta: { values: ["number"] } }],
      ["bad meta values", { json: 1, meta: { v: 1, values: "number" } }],
      ["bad meta node", { json: 1, meta: { v: 1, values: ["number", "extra", "third"] } }],
    ];
    for (const [label, input] of cases) {
      const error = expectCodecError(() => codec.decode(input), label);
      assertCodecError(error, { code: "InvalidResult", hasCause: true });
    }
  });

  test("decode rejects Map/Set/Error/unknown tags via CustomTypeNotFound", () => {
    const codec = createStandardCodec();
    for (const tag of ["map", "set", "error", "bogus"]) {
      const error = expectCodecError(
        () => codec.decode({ json: null, meta: { v: 1, values: [tag] } }),
        tag,
      );
      assertCodecError(error, {
        code: "CustomTypeNotFound",
        tag,
        messageIncludes: `custom type "${tag}" not found`,
        hasCause: true,
      });
    }
    const nested = expectCodecError(
      () => codec.decode({ json: { x: 1 }, meta: { v: 1, values: { x: ["bogus"] } } }),
      "nested unknown tag",
    );
    assertCodecError(nested, { code: "CustomTypeNotFound", tag: "bogus" });
  });

  test("decode rejects bad payloads for every standard custom type", () => {
    withoutGlobalTemporal(() => {
      const codec = createStandardCodec({ temporal: Temporal as any });
      const badPayloads: [string, string, unknown][] = [
        ["date non-string", "date", 42],
        ["date invalid", "date", "not-a-date"],
        ["date loose", "date", "2024-01-15"],
        ["date non-canonical", "date", "2024-01-15T00:00:00Z"],
        ["date normalized", "date", "2024-02-30T00:00:00.000Z"],
        ["bigint non-object", "bigint", "123"],
        ["bigint missing field", "bigint", { digits: "1" }],
        ["bigint extra field", "bigint", { negative: false, digits: "1", extra: true }],
        ["bigint bad negative", "bigint", { negative: "no", digits: "1" }],
        ["bigint leading zero", "bigint", { negative: false, digits: "01" }],
        ["bigint signed digits", "bigint", { negative: false, digits: "-1" }],
        ["bigint empty digits", "bigint", { negative: false, digits: "" }],
        ["bigint negative zero", "bigint", { negative: true, digits: "0" }],
        ["url non-string", "url", 42],
        ["url invalid", "url", "not a url"],
        ["regexp non-object", "regexp", "/a/"],
        ["regexp missing flags", "regexp", { source: "a" }],
        ["regexp extra field", "regexp", { source: "a", flags: "", extra: 1 }],
        ["regexp bad flags", "regexp", { source: "a", flags: "gg" }],
        ["regexp bad pattern", "regexp", { source: "(", flags: "" }],
        ["number unknown token", "number", "42"],
        ["number numeric", "number", 42],
        ["number null", "number", null],
        ["temporal non-object", "temporal", "2024-01-15"],
        ["temporal bad kind", "temporal", { kind: "Bogus", value: "x" }],
        ["temporal missing value", "temporal", { kind: "PlainDate" }],
        ["temporal extra field", "temporal", { kind: "PlainDate", value: "2024-01-15", extra: 1 }],
        ["temporal non-string value", "temporal", { kind: "PlainDate", value: 42 }],
        ["temporal invalid value", "temporal", { kind: "PlainDate", value: "not-a-date" }],
        ["undefined non-null", "undefined", false],
        ["undefined number", "undefined", 0],
      ];
      for (const [label, tag, payload] of badPayloads) {
        const error = expectCodecError(
          () => codec.decode({ json: payload, meta: { v: 1, values: [tag] } }),
          label,
        );
        assertCodecError(error, {
          code: "InvalidCustomTypeValue",
          tag,
          hasCause: tag === "temporal" && label === "temporal invalid value",
        });
      }
      // Valid Temporal payload restores.
      assertEquals(
        (
          codec.decode({
            json: { kind: "PlainDate", value: "2024-01-15" },
            meta: { v: 1, values: ["temporal"] },
          }) as any
        ).toString(),
        "2024-01-15",
      );
    });
  });
});

describe("limits, isolation and registries", () => {
  test("maxDepth is enforced iteratively on encode and decode", () => {
    const codec = createStandardCodec({ maxDepth: 2 });
    const nested = { a: { b: { c: 1 } } };
    const encodeError = expectCodecError(() => codec.encode(nested), "maxDepth encode");
    assertCodecError(encodeError, {
      code: "MaxDepthExceeded",
      path: "$.a.b.c",
    });
    assertEquals(codec.encode({ a: { b: 1 } }), { json: { a: { b: 1 } } });

    const decodeError = expectCodecError(
      () => codec.decode({ json: { a: { b: { c: 1 } } } }),
      "maxDepth decode",
    );
    assertCodecError(decodeError, { code: "MaxDepthExceeded" });
    assertStringIncludes(CodecErreur.get(decodeError)?.path ?? "", "$.json.a.b");

    const deep: any = {};
    let cursor = deep;
    for (let index = 0; index < 200; index += 1) {
      cursor.next = {};
      cursor = cursor.next;
    }
    const deepError = expectCodecError(
      () => createStandardCodec().encode(deep),
      "default maxDepth deep input",
    );
    assertCodecError(deepError, { code: "MaxDepthExceeded" });
  });

  test("maxNodes is enforced on encode and decode", () => {
    const codec = createStandardCodec({ maxNodes: 3 });
    const encodeError = expectCodecError(() => codec.encode([1, 2, 3]), "maxNodes encode");
    assertCodecError(encodeError, { code: "MaxNodesExceeded" });
    assertEquals(codec.encode([1, 2]), { json: [1, 2] });

    const decodeError = expectCodecError(
      () => codec.decode({ json: [1, 2, 3, 4] }),
      "maxNodes decode",
    );
    assertCodecError(decodeError, { code: "MaxNodesExceeded" });
  });

  test("invalid limit options fail fast", () => {
    assertCodecError(
      expectCodecError(() => createStandardCodec({ maxDepth: -1 }), "negative maxDepth"),
      { code: "InvalidCodecOptions" },
    );
    assertCodecError(
      expectCodecError(() => createStandardCodec({ maxNodes: 1.5 }), "fractional maxNodes"),
      { code: "InvalidCodecOptions" },
    );
  });

  test("per-codec custom type registry and Temporal namespace isolation", () => {
    const codecA = createStandardCodec({ customTypes: [pointCustomType] });
    const codecB = createStandardCodec();

    const encodedA = codecA.encode(new Point(3, 4));
    assertJsonSafe(encodedA);
    const decodedA = codecA.decode(JSON.parse(JSON.stringify(encodedA)));
    assertEquals(decodedA instanceof Point, true);
    assertEquals([(decodedA as Point).x, (decodedA as Point).y], [3, 4]);
    assertEquals(codecA.customTypes?.includes("point"), true);
    assertEquals(codecB.customTypes?.includes("point"), false);

    const encodeError = expectCodecError(
      () => codecB.encode(new Point(3, 4)),
      "codecB encode point",
    );
    assertCodecError(encodeError, { code: "InvalidJsonValue" });

    const decodeError = expectCodecError(() => codecB.decode(encodedA), "codecB decode point");
    assertCodecError(decodeError, {
      code: "CustomTypeNotFound",
      tag: "point",
    });

    const badPoint = expectCodecError(
      () =>
        codecA.decode({
          json: [3],
          meta: { v: 1, values: ["point"] },
        }),
      "bad point payload",
    );
    assertCodecError(badPoint, {
      code: "InvalidCustomTypeValue",
      tag: "point",
      hasCause: true,
    });
  });

  test("duplicate custom type tags fail fast unless the exact descriptor object is shared", () => {
    const duplicate = expectCodecError(
      () =>
        createStandardCodec({
          customTypes: [
            pointCustomType,
            defineCustomType<Point, [number, number]>({
              tag: "point",
              check: (value): value is Point => value instanceof Point,
              serialize: (value) => [value.x, value.y] as [number, number],
              deserialize: (value) => new Point(value[0], value[1]),
            }),
          ],
        }),
      "duplicate descriptor",
    );
    assertCodecError(duplicate, {
      code: "DuplicateCustomType",
      tag: "point",
      messageIncludes: 'Duplicate custom type tag "point"',
    });

    const defaultConflict = expectCodecError(
      () =>
        createStandardCodec({
          customTypes: [
            defineCustomType<Date, string>({
              tag: "date",
              check: (value): value is Date => value instanceof Date,
              serialize: (value) => value.toISOString(),
              deserialize: (value, ctx) => dateCustomType.deserialize(value, ctx),
            }),
          ],
        }),
      "duplicate default tag",
    );
    assertCodecError(defaultConflict, {
      code: "DuplicateCustomType",
      tag: "date",
    });

    // Sharing the exact TCustomTypeDescriptor object is allowed when listed several times.
    const shared = createStandardCodec({
      customTypes: [temporalCustomType, temporalCustomType, dateCustomType, dateCustomType],
    });
    assertEquals(shared.customTypes?.filter((tag) => tag === "temporal").length, 1);
    assertEquals(shared.customTypes?.filter((tag) => tag === "date").length, 1);
  });

  test("allowTags restricts enabled custom types and rejects unknown tags", () => {
    const codec = createStandardCodec({ allowTags: ["date", "undefined"] });
    assertEquals(codec.customTypes, ["date", "undefined"]);
    const date = codecRoundTrip(codec, new Date("2024-01-01T00:00:00.000Z"));
    assertEquals(date instanceof Date, true);
    assertEquals(codecRoundTrip(codec, undefined), undefined);

    const urlError = expectCodecError(
      () => codec.encode(new URL("https://example.com")),
      "url disabled",
    );
    assertCodecError(urlError, { code: "InvalidJsonValue" });

    const temporalError = expectCodecError(
      () =>
        codec.decode({
          json: { kind: "PlainDate", value: "2024-01-15" },
          meta: { v: 1, values: ["temporal"] },
        }),
      "temporal disabled",
    );
    assertCodecError(temporalError, { code: "CustomTypeNotFound", tag: "temporal" });

    const unsupported = expectCodecError(
      () => createStandardCodec({ allowTags: ["date", "bogus"] }),
      "unsupported allowTag",
    );
    assertCodecError(unsupported, {
      code: "UnsupportedCustomType",
      tag: "bogus",
      messageIncludes: 'Unsupported custom type "bogus"',
    });
  });

  test("includeDefaults: false only enables explicitly supplied custom types", () => {
    const codec = createStandardCodec({ includeDefaults: false, customTypes: [pointCustomType] });
    assertEquals(codec.customTypes, ["point"]);
    const point = codecRoundTrip(codec, new Point(1, 2));
    assertEquals(point instanceof Point, true);
    assertEquals(codecRoundTrip(codec, { plain: [1, "a"] }), { plain: [1, "a"] });
    const dateError = expectCodecError(() => codec.encode(new Date()), "date disabled");
    assertCodecError(dateError, { code: "InvalidJsonValue" });
  });

  test("invalid custom type descriptors fail fast", () => {
    const invalid = expectCodecError(
      () =>
        createStandardCodec({
          customTypes: [
            defineCustomType<unknown, null>({
              tag: "",
              check: (_value): _value is never => false,
              serialize: () => null,
              deserialize: () => null,
            }),
          ],
        }),
      "empty custom type tag",
    );
    assertCodecError(invalid, { code: "InvalidCustomType" });
  });
});

const pointZenjsonType: TZenjsonType<Point, [number, number]> = {
  name: "point",
  check: (value): value is Point => value instanceof Point,
  sanitize: (value) => [value.x, value.y],
  restore: (value) => new Point(value[0], value[1]),
};

describe("generic codecs in src/codecs", () => {
  test("createZenjsonCodec accepts zenjson types directly and round-trips them", () => {
    const codec = createZenjsonCodec([pointZenjsonType]);
    assertEquals("name" in codec, false);
    assertEquals(codec.customTypes, ["point"]);

    const encoded = codec.encode(new Point(3, 4));
    assertJsonSafe(encoded);
    assertEquals((encoded as any).meta, { values: ["point"], v: 1 });
    const decoded = codec.decode(JSON.parse(JSON.stringify(encoded))) as Point;
    assertEquals(decoded instanceof Point, true);
    assertEquals([decoded.x, decoded.y], [3, 4]);
    assertEquals(codec.decode({ json: [1, "a"] }), [1, "a"]);
  });

  test("zenjsonCodec uses zenjson's default types and is strict", () => {
    assertEquals("name" in zenjsonCodec, false);
    assertEquals(zenjsonCodec.customTypes, [
      "date",
      "undefined",
      "number",
      "bigint",
      "url",
      "regexp",
      "temporal",
    ]);
    const date = new Date("2024-01-15T12:34:56.789Z");
    const decoded = zenjsonCodec.decode(zenjsonCodec.encode(date)) as Date;
    assertEquals(decoded instanceof Date, true);
    assertEquals(decoded.toISOString(), date.toISOString());
    const error = expectCodecError(() => zenjsonCodec.encode(new Map()), "zenjson strict map");
    assertCodecError(error, { code: "InvalidJsonValue" });
  });

  test("createZenjsonCodec isolates types, validates descriptors and wraps callback errors", () => {
    const codecA = createZenjsonCodec([pointZenjsonType]);
    const codecB = createZenjsonCodec([]);
    const payload = codecA.encode(new Point(1, 2));
    const missing = expectCodecError(
      () => codecB.decode(payload),
      "custom type not registered in other codec",
    );
    assertCodecError(missing, { code: "CustomTypeNotFound", tag: "point" });

    const duplicate = expectCodecError(
      () => createZenjsonCodec([pointZenjsonType, { ...pointZenjsonType }]),
      "duplicate custom type",
    );
    assertCodecError(duplicate, { code: "DuplicateCustomType", tag: "point" });
    assertEquals(createZenjsonCodec([pointZenjsonType, pointZenjsonType]).customTypes, ["point"]);

    const invalid = expectCodecError(
      () => createZenjsonCodec([{ name: "bad" } as unknown as TZenjsonType]),
      "invalid type",
    );
    assertCodecError(invalid, { code: "InvalidCustomType", tag: "bad" });

    const failingType: TZenjsonType<unknown, unknown> = {
      name: "failing",
      check: () => false,
      sanitize: () => {
        throw new Error("sanitize boom");
      },
      restore: () => {
        throw new Error("restore boom");
      },
    };
    const failingCodec = createZenjsonCodec([failingType]);
    const restoreError = expectCodecError(
      () => failingCodec.decode({ json: "x", meta: { v: 1, values: ["failing"] } }),
      "restore failure",
    );
    assertCodecError(restoreError, {
      code: "InvalidCustomTypeValue",
      tag: "failing",
      hasCause: true,
      messageIncludes: "restore boom",
    });
  });

  test("createZenjsonCodec enforces configurable depth and node limits", () => {
    const limited = createZenjsonCodec([], { maxDepth: 1, maxNodes: 3 });
    const tooDeep = expectCodecError(() => limited.encode({ a: { b: 1 } }), "max depth");
    assertCodecError(tooDeep, { code: "MaxDepthExceeded" });
    const tooMany = expectCodecError(() => limited.encode([1, 2, 3]), "max nodes");
    assertCodecError(tooMany, { code: "MaxNodesExceeded" });
    const invalid = expectCodecError(
      () => createZenjsonCodec([], { maxNodes: 1.5 }),
      "invalid limit",
    );
    assertCodecError(invalid, { code: "InvalidCodecOptions" });
  });

  test("createStandardCodec also accepts plain zenjson types and passes temporal context to custom types", () => {
    const plainCodec = createStandardCodec({ customTypes: [pointZenjsonType] });
    const point = codecRoundTrip(plainCodec, new Point(5, 6));
    assertEquals(point instanceof Point, true);
    assertEquals([point.x, point.y], [5, 6]);

    const namespace = {
      Instant: { from: (value: string) => ({ kind: "Instant", value }) },
    };
    let seenTemporal: unknown;
    const probeCustomType: TCustomTypeDescriptor<string, string> = defineCustomType<string, string>(
      {
        tag: "probe",
        check: (value): value is string => typeof value === "string",
        serialize: (value) => value,
        deserialize: (value, ctx) => {
          seenTemporal = ctx.temporal;
          return value;
        },
      },
    );
    const probeCodec = createStandardCodec({
      temporal: namespace,
      customTypes: [probeCustomType],
    });
    assertEquals(probeCodec.decode({ json: "ok", meta: { v: 1, values: ["probe"] } }), "ok");
    assertEquals(seenTemporal, namespace);
  });
});

describe("custom types via createStandardCodec({ customTypes })", () => {
  test("custom type descriptors extend defaults, round-trip and advertise their tags", () => {
    const codec = createStandardCodec({ customTypes: [pointCustomType] });
    assertEquals(codec.customTypes, [
      "date",
      "bigint",
      "url",
      "regexp",
      "number",
      "temporal",
      "undefined",
      "point",
    ]);

    const encoded = codec.encode(new Point(7, 8));
    assertJsonSafe(encoded);
    assertEquals((encoded as any).meta, { values: ["point"], v: 1 });
    const decoded = codecRoundTrip(codec, new Point(7, 8));
    assertEquals(decoded instanceof Point, true);
    assertEquals([decoded.x, decoded.y], [7, 8]);
  });

  test("invalid custom type descriptors (empty tag, missing callbacks, non-object) fail fast", () => {
    const cases: [string, unknown][] = [
      [
        "empty tag",
        {
          tag: "",
          check: (_value: unknown): _value is never => false,
          serialize: () => null,
          deserialize: () => null as never,
        },
      ],
      [
        "whitespace tag",
        {
          tag: "   ",
          check: (_value: unknown): _value is never => false,
          serialize: () => null,
          deserialize: () => null as never,
        },
      ],
      ["missing callbacks", { tag: "point" }],
      ["null descriptor", null],
    ];
    for (const [label, descriptor] of cases) {
      const error = expectCodecError(
        () => createStandardCodec({ customTypes: [descriptor as TCustomTypeDescriptor<any, any>] }),
        label,
      );
      assertCodecError(error, { code: "InvalidCustomType" });
    }
  });
});
