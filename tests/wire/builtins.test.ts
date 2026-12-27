import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, test } from "vite-plus/test";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { resolve as resolvePath } from "@std/path";
import * as v from "valibot";
import { webBuiltins } from "../../src/transports/web/builtins.ts";
import { parseFromFile } from "../../src/server/filesystem.ts";
import {
  builtin,
  createBuiltins,
  createEngine,
  parse,
  ROOT,
  type TBuiltinStructure,
} from "../../src/server/mod.ts";
import { createStandardCodec, defineWireType, type TWireType } from "../../src/standard/codecs.ts";

const PRESET_NAMES = [
  "QueryResult",
  "MutationResult",
  "StreamResult",
  "Date",
  "BigInt",
  "URL",
  "RegExp",
  "Temporal.Instant",
  "Temporal.ZonedDateTime",
  "Temporal.PlainDateTime",
  "Temporal.PlainDate",
  "Temporal.PlainTime",
  "Temporal.PlainYearMonth",
  "Temporal.PlainMonthDay",
  "Temporal.Duration",
];

// `createBuiltins` merges over DEFAULT_BUILTINS, so the default `Date` entry
// keeps its original position before the other explicitly configured entries.
const GRAPH_BUILTIN_NAMES = ["Date", ...PRESET_NAMES.filter((name) => name !== "Date")];

function expectThrow(fn: () => unknown, label: string): Error {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw new Error(`Expected Error for ${label}, got ${String(error)}`);
  }
  throw new Error(`Expected Error for ${label}, but nothing was thrown`);
}

function assertValidationOnlyConfig(config: object, label: string): void {
  assertEquals(Object.keys(config), ["getSchema"], `${label} config keys`);
  assertEquals("getSchema" in config, true, `${label} has getSchema`);
  assertEquals(typeof (config as { getSchema: unknown }).getSchema, "function");
  assertEquals("wire" in config, false, `${label} exposes no wire descriptor`);
  assertEquals("transportKind" in config, false, `${label} exposes no transport kind`);
}

function assertValidationOnlyStructure(structure: TBuiltinStructure, label: string): void {
  assertEquals(
    Object.keys(structure).sort(),
    ["getSchema", "key", "kind", "name"],
    `${label} structure keys`,
  );
  assertEquals(structure.kind, "builtin", `${label} kind`);
  assertEquals(typeof structure.getSchema, "function", `${label} getSchema`);
  assertEquals("wire" in structure, false, `${label} exposes no wire descriptor`);
  assertEquals("transportKind" in structure, false, `${label} exposes no transport kind`);
}

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(path));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(path);
    }
  }
  return files;
}

describe("web builtin preset (owned by the web transport)", () => {
  test("webBuiltins exposes all 15 validation-only web builtins with getSchema only", () => {
    assertEquals(Object.keys(webBuiltins), PRESET_NAMES);
    for (const name of PRESET_NAMES) {
      assertValidationOnlyConfig(webBuiltins[name as keyof typeof webBuiltins], name);
    }
  });

  test("bare parse does not auto-inject web builtins and only has the default Date", () => {
    const graph = parse(`
      interface Custom {
        value: string;
      }
      interface Graph {
        date: () => Date;
        custom: () => Custom;
      }
    `);
    assertEquals(
      graph[ROOT].builtins.map((builtin) => builtin.name),
      ["Date"],
    );
    assertEquals(
      graph[ROOT].types.map((type) => type.name),
      ["Custom", "Graph"],
    );
    const dateBuiltin = graph[ROOT].builtins.find((builtin) => builtin.name === "Date");
    assertEquals(dateBuiltin !== undefined, true);
    assertValidationOnlyStructure(dateBuiltin!, "Date");
  });

  test("bare parse rejects web-only builtin references as missing", () => {
    for (const reference of [
      "QueryResult<string>",
      "MutationResult<string>",
      "StreamResult<string>",
      "BigInt",
      "URL",
      "RegExp",
      "Temporal.PlainDate",
    ]) {
      const error = expectThrow(
        () => parse(`interface Graph { value: () => ${reference}; }`),
        `bare parse of ${reference}`,
      );
      assertStringIncludes(error.message, `Missing builtin type: ${reference.split("<")[0]}`);
    }
  });

  test("parseFromFile does not auto-inject web builtins either", () => {
    const graph = parseFromFile(resolvePath("./tests/date/graph.ts"));
    assertEquals(
      graph[ROOT].builtins.map((builtin) => builtin.name),
      ["Date"],
    );
  });

  test("explicit createBuiltins({ ...webBuiltins }) registers all 15 builtins", () => {
    const graph = parse(
      `
      interface Graph {
        date: () => Date;
        bigint: () => BigInt;
        url: () => URL;
        regexp: () => RegExp;
        instant: () => Temporal.Instant;
        zoned: () => Temporal.ZonedDateTime;
        plainDateTime: () => Temporal.PlainDateTime;
        plainDate: () => Temporal.PlainDate;
        plainTime: () => Temporal.PlainTime;
        plainYearMonth: () => Temporal.PlainYearMonth;
        plainMonthDay: () => Temporal.PlainMonthDay;
        duration: () => Temporal.Duration;
        query: () => QueryResult<string>;
        mutation: () => MutationResult<string>;
        stream: () => StreamResult<string>;
      }
    `,
      { builtins: createBuiltins({ ...webBuiltins }) },
    );
    const builtins = graph[ROOT].builtins;
    assertEquals(
      builtins.map((builtin) => builtin.name),
      GRAPH_BUILTIN_NAMES,
    );
    for (const builtin of builtins) {
      assertValidationOnlyStructure(builtin, builtin.name);
    }
  });

  test("parse with explicit webBuiltins preserves the parseFromFile signature and options", () => {
    const graph = parseFromFile(resolvePath("./tests/date/graph.ts"), {
      builtins: createBuiltins({ ...webBuiltins }),
    });
    const names = graph[ROOT].builtins.map((builtin) => builtin.name);
    assertEquals(names, GRAPH_BUILTIN_NAMES);
    const url = graph[ROOT].builtins.find((builtin) => builtin.name === "URL");
    assertEquals(url !== undefined, true);
    assertValidationOnlyStructure(url!, "URL");
  });

  test("parse does not mutate the shared builtins graph", () => {
    const userBuiltins = createBuiltins({
      ...webBuiltins,
      MyType: builtin<string>({
        getSchema: () => v.string(),
      }),
    });
    const userRoot = userBuiltins[ROOT];
    const beforeBuiltins = userRoot.builtins;
    const beforeNames = beforeBuiltins.map((builtin) => builtin.name);
    const beforeDate = beforeBuiltins.find((builtin) => builtin.name === "Date");

    const graph = parse(
      `
      interface Graph {
        date: () => Date;
        custom: () => MyType;
        auto: () => AutoMissing;
      }
      `,
      { builtins: userBuiltins, missingBuiltinAction: "ignore" },
    );

    assertEquals(
      graph[ROOT].builtins.map((builtin) => builtin.name),
      [...GRAPH_BUILTIN_NAMES, "MyType", "AutoMissing"],
    );
    // Cloned structures are fresh: mutating parse's builtin list must not leak
    // back into the shared builtins graph.
    assertEquals(userRoot.builtins, beforeBuiltins);
    assertEquals(
      userRoot.builtins.map((builtin) => builtin.name),
      beforeNames,
    );
    assertEquals(
      userRoot.builtins.find((builtin) => builtin.name === "Date"),
      beforeDate,
    );
    assertEquals("removedBuiltins" in userRoot, false);
  });

  test("custom userland builtin is builtin({ getSchema }) only and codec wires are explicit", () => {
    class Point {
      constructor(
        public x: number,
        public y: number,
      ) {}
    }
    const pointWire: TWireType<Point, [number, number]> = defineWireType<Point, [number, number]>({
      tag: "userland-point",
      check: (value): value is Point => value instanceof Point,
      serialize: (value) => [value.x, value.y],
      deserialize: (value) => {
        if (!Array.isArray(value) || value.length !== 2) {
          throw new Error("Expected [x, y]");
        }
        return new Point(value[0], value[1]);
      },
    });
    interface RpcResult<T> {
      value: T;
    }
    const builtins = createBuiltins({
      Point: builtin<Point>({
        getSchema: () => v.instance(Point),
      }),
      RpcResult: builtin<RpcResult<any>>({
        getSchema: (params) => {
          if (params.length !== 1) {
            throw new Error(`RpcResult requires exactly one type argument, got ${params.length}`);
          }
          return params[0];
        },
      }),
    });
    const graph = parse(
      `
      interface Graph {
        point: (p: Point) => RpcResult<Point>;
      }
      `,
      { builtins },
    );
    const byName = new Map(graph[ROOT].builtins.map((builtin) => [builtin.name, builtin]));
    assertEquals(
      graph[ROOT].builtins.map((builtin) => builtin.name),
      ["Date", "Point", "RpcResult"],
    );
    assertValidationOnlyStructure(byName.get("Point")!, "Point");
    assertValidationOnlyStructure(byName.get("RpcResult")!, "RpcResult");

    // The wire descriptor is passed to the codec explicitly, not through builtins.
    const codec = createStandardCodec({ wireTypes: [pointWire] });
    const encoded = codec.encode(new Point(1, 2));
    assertEquals(codec.decode(JSON.parse(JSON.stringify(encoded))) instanceof Point, true);
  });
});

describe("builtin overrides, removals and collisions", () => {
  test("user builtin definitions override default and web preset entries by name", () => {
    const customDateSchema = () =>
      v.custom<Date>((value) => value instanceof Date && value.getUTCFullYear() >= 2000);
    const customUrlSchema = () => v.instance(URL);
    const builtins = createBuiltins({
      ...webBuiltins,
      Date: builtin<Date>({
        getSchema: customDateSchema,
      }),
      URL: builtin<URL>({
        // Validation-only override using a new schema.
        getSchema: customUrlSchema,
      }),
    });
    const graph = parse(
      `
      interface Graph {
        date: () => Date;
        url: () => URL;
        bigint: () => BigInt;
      }
      `,
      { builtins },
    );
    const byName = new Map(graph[ROOT].builtins.map((builtin) => [builtin.name, builtin]));
    assertEquals(byName.size, PRESET_NAMES.length);
    assertEquals(byName.get("Date")?.getSchema, customDateSchema);
    assertEquals(byName.get("URL")?.getSchema, customUrlSchema);
    assertEquals(byName.get("URL")?.getSchema === webBuiltins.URL.getSchema, false);
    for (const builtin of graph[ROOT].builtins) {
      assertValidationOnlyStructure(builtin, builtin.name);
    }

    // Date validation now uses the overridden getSchema.
    const engine = createEngine({
      graph,
      entries: ["Graph"],
      resolvers: [],
    });
    assertEquals(typeof engine, "object");
  });

  test("createBuiltins({ Name: null }) removes default and preset entries naturally", () => {
    const withoutUrl = createBuiltins({
      ...webBuiltins,
      URL: null,
      MyType: builtin<string>({ getSchema: () => v.string() }),
    });
    assertEquals(withoutUrl[ROOT].builtins.map((builtin) => builtin.name).includes("URL"), false);
    assertEquals("removedBuiltins" in withoutUrl[ROOT], false);

    const graph = parse(
      `
      interface Graph {
        custom: () => MyType;
        date: () => Date;
      }
      `,
      { builtins: withoutUrl },
    );
    const names = graph[ROOT].builtins.map((builtin) => builtin.name);
    assertEquals(names.includes("URL"), false);
    assertEquals(names.includes("MyType"), true);
    assertEquals(names.includes("Date"), true);
    assertEquals(names.length, PRESET_NAMES.length);

    const withoutDate = createBuiltins({ Date: null });
    assertEquals(
      withoutDate[ROOT].builtins.map((builtin) => builtin.name),
      [],
    );
    const noDateGraph = parse(`interface Graph { x: () => string; }`, {
      builtins: withoutDate,
    });
    assertEquals(
      noDateGraph[ROOT].builtins.map((builtin) => builtin.name),
      [],
    );

    const withoutPresetDate = createBuiltins({ ...webBuiltins, Date: null });
    assertEquals(
      withoutPresetDate[ROOT].builtins.map((builtin) => builtin.name),
      PRESET_NAMES.filter((name) => name !== "Date"),
    );
  });

  test("removed builtins are treated as missing when referenced by the schema", () => {
    const error = expectThrow(
      () =>
        parse(
          `
          interface Graph {
            url: () => URL;
          }
          `,
          { builtins: createBuiltins({ ...webBuiltins, URL: null }) },
        ),
      "removed builtin still referenced",
    );
    assertStringIncludes(error.message, "Missing builtin type: URL");

    const dateError = expectThrow(
      () =>
        parse(`interface Graph { date: () => Date; }`, {
          builtins: createBuiltins({ Date: null }),
        }),
      "removed default Date still referenced",
    );
    assertStringIncludes(dateError.message, "Missing builtin type: Date");
  });

  test("declared schema types colliding with registered builtins fail at parse time", () => {
    for (const name of ["URL", "Date", "QueryResult", "BigInt", "RegExp"]) {
      const source = `
        interface ${name} { x: string; }
        interface Graph { x: () => ${name}; }
      `;
      const error = expectThrow(
        () => parse(source, { builtins: createBuiltins({ ...webBuiltins }) }),
        `collision ${name}`,
      );
      assertStringIncludes(error.message, `Type name "${name}" collides with builtin "${name}"`);
    }

    // The default Date collides even without the web preset.
    const dateError = expectThrow(
      () =>
        parse(
          `
          interface Date { x: string; }
          interface Graph { x: () => Date; }
          `,
        ),
      "collision with default Date",
    );
    assertStringIncludes(dateError.message, 'Type name "Date" collides with builtin "Date"');
  });

  test("declared schema types do not collide with unregistered web builtin names", () => {
    const graph = parse(`
      interface URL {
        href: string;
      }
      interface Graph {
        url: () => URL;
      }
    `);
    assertEquals(
      graph[ROOT].types.map((type) => type.name),
      ["URL", "Graph"],
    );
    assertEquals(
      graph[ROOT].builtins.map((builtin) => builtin.name),
      ["Date"],
    );
  });

  test("removing a builtin allows a declared type with that name", () => {
    const graph = parse(
      `
      interface URL {
        href: string;
      }
      interface Graph {
        url: () => URL;
      }
      `,
      { builtins: createBuiltins({ ...webBuiltins, URL: null }) },
    );
    assertEquals(
      graph[ROOT].types.map((type) => type.name),
      ["URL", "Graph"],
    );
    assertEquals(
      graph[ROOT].builtins.some((builtin) => builtin.name === "URL"),
      false,
    );

    const dateGraph = parse(
      `
      interface Date {
        value: string;
      }
      interface Graph {
        date: () => Date;
      }
      `,
      { builtins: createBuiltins({ Date: null }) },
    );
    assertEquals(
      dateGraph[ROOT].types.map((type) => type.name),
      ["Date", "Graph"],
    );
    assertEquals(dateGraph[ROOT].builtins, []);
  });
});

describe("core transport independence", () => {
  test("core source under src/server, src/codecs, src/client and src/utils has no transports imports", () => {
    const roots = ["src/server", "src/codecs", "src/client", "src/utils"].map((dir) =>
      resolve(dir),
    );
    const files = roots.flatMap((root) => collectTsFiles(root));
    assertEquals(files.length > 0, true);
    const importPattern = /(?:from\s*|import\s*\(\s*)["'][^"']*\/transports\/[^"']*["']/g;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const matches = source.match(importPattern);
      if (matches) {
        offenders.push(`${file}: ${matches.join(", ")}`);
      }
    }
    assertEquals(offenders, []);
  });

  test("core source under src/server has no web preset or web marker special cases", () => {
    const files = collectTsFiles(resolve("src/server"));
    const forbidden =
      /\b(?:QueryResult|MutationResult|StreamResult|WEB_BUILTIN_PRESET|webPreset|webBuiltins)\b/g;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const matches = source.match(forbidden);
      if (matches) {
        offenders.push(`${file}: ${[...new Set(matches)].join(", ")}`);
      }
    }
    assertEquals(offenders, []);
  });

  test("core source under src/server has no wire metadata or transportKind references", () => {
    const files = collectTsFiles(resolve("src/server"));
    const forbidden = /\b(?:TWireType|defineWireType|transportKind|wire|TStandardBuiltinInfo)\b/gi;
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const matches = source.match(forbidden);
      if (matches) {
        offenders.push(`${file}: ${[...new Set(matches)].join(", ")}`);
      }
    }
    assertEquals(offenders, []);
  });

  test("shared transport core has no upward web/http/sse/standard imports and old wire layer is gone", () => {
    const coreFiles = collectTsFiles(resolve("src/transports/core"));
    const forbiddenImport =
      /(?:from\s*|import\s*\(\s*)["'][^"']*\/transports\/(?:web|http|sse|standard)\/[^"']*["']/g;
    const offenders: string[] = [];
    for (const file of coreFiles) {
      const source = readFileSync(file, "utf8");
      const matches = source.match(forbiddenImport);
      if (matches) {
        offenders.push(`${file}: ${matches.join(", ")}`);
      }
    }
    assertEquals(offenders, []);
    assertEquals(existsSync(resolve("src/wire")), false);
    assertEquals(existsSync(resolve("src/transports/web/helpers/jsonurl.ts")), true);
  });

  test("codecs live in independent per-codec folders without a root barrel", () => {
    assertEquals(existsSync(resolve("src/codecs/mod.ts")), false);
    assertEquals(existsSync(resolve("src/codecs/json/mod.ts")), true);
    assertEquals(existsSync(resolve("src/codecs/zenjson/mod.ts")), true);
    const jsonFiles = collectTsFiles(resolve("src/codecs/json"));
    for (const file of jsonFiles) {
      const source = readFileSync(file, "utf8");
      const importsZenjson =
        /(?:from\s*|import\s*\(\s*)["'][^"']*(?:@dldc\/zenjson|zenjson)[^"']*["']/.test(source);
      assertEquals(importsZenjson, false, `${file} must not import zenjson`);
    }
  });

  test("standard preset lives in src/standard, not under transports", () => {
    assertEquals(existsSync(resolve("src/transports/standard")), false);
    assertEquals(existsSync(resolve("src/standard/server.ts")), true);
    assertEquals(existsSync(resolve("src/standard/client.ts")), true);
    assertEquals(existsSync(resolve("src/standard/codecs.ts")), true);
    assertEquals(existsSync(resolve("src/standard/types.ts")), true);
    const standardDirs = readdirSync(resolve("src/transports"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    assertEquals(standardDirs, ["core", "http", "sse", "web"]);
  });
});
