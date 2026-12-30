import { test } from "vite-plus/test";
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { Temporal } from "temporal-polyfill";
import {
  createBuiltins,
  createEngine,
  execQuery,
  fn,
  getStructure,
  handleTgp,
  parse,
  tgpBuiltins,
} from "@dldc/ts-api";
import { serve } from "./utils/serve.ts";

function temporalValues() {
  return {
    instant: Temporal.Instant.from("2024-01-15T12:34:56.789Z"),
    zoned: Temporal.ZonedDateTime.from("2024-01-15T12:34:56+00:00[UTC]"),
    plainDateTime: Temporal.PlainDateTime.from("2024-01-15T12:34:56.123456789"),
    plainDate: Temporal.PlainDate.from("2024-01-15"),
    plainTime: Temporal.PlainTime.from("12:34:56.789"),
    plainYearMonth: Temporal.PlainYearMonth.from("2024-01"),
    plainMonthDay: Temporal.PlainMonthDay.from("01-15"),
    duration: Temporal.Duration.from("P1DT2H3M4.5S"),
  };
}

const allTemporalSchema = `
export interface AllTemporal {
  instant: Temporal.Instant;
  zoned: Temporal.ZonedDateTime;
  plainDateTime: Temporal.PlainDateTime;
  plainDate: Temporal.PlainDate;
  plainTime: Temporal.PlainTime;
  plainYearMonth: Temporal.PlainYearMonth;
  plainMonthDay: Temporal.PlainMonthDay;
  duration: Temporal.Duration;
}

export interface Graph {
  /** @endpoint query */
  echo: (value: AllTemporal) => AllTemporal;
  /** @endpoint query */
  make: () => AllTemporal;
}
`;

interface TemporalValues {
  instant: Temporal.Instant;
  zoned: Temporal.ZonedDateTime;
  plainDateTime: Temporal.PlainDateTime;
  plainDate: Temporal.PlainDate;
  plainTime: Temporal.PlainTime;
  plainYearMonth: Temporal.PlainYearMonth;
  plainMonthDay: Temporal.PlainMonthDay;
  duration: Temporal.Duration;
}

interface TemporalGraph {
  echo: (value: TemporalValues) => TemporalValues;
  make: () => TemporalValues;
}

interface BuiltinRuntimeGraph {
  date: (value: Date) => Date;
  big: (value: bigint) => bigint;
  url: (value: URL) => URL;
  re: (value: RegExp) => RegExp;
  plainDate: (value: Temporal.PlainDate) => Temporal.PlainDate;
}

const allTemporalBuiltins = createBuiltins({ ...tgpBuiltins });
const allTemporalGraph = parse<{ Graph: TemporalGraph }>(allTemporalSchema, {
  builtins: allTemporalBuiltins,
});
const values = temporalValues();

test("tgpBuiltins: exposes Date, BigInt, URL, RegExp and the eight Temporal validation builtins", () => {
  assertEquals(Object.keys(tgpBuiltins).sort(), [
    "BigInt",
    "Date",
    "RegExp",
    "Temporal.Duration",
    "Temporal.Instant",
    "Temporal.PlainDate",
    "Temporal.PlainDateTime",
    "Temporal.PlainMonthDay",
    "Temporal.PlainTime",
    "Temporal.PlainYearMonth",
    "Temporal.ZonedDateTime",
    "URL",
  ]);
  for (const config of Object.values(tgpBuiltins)) {
    assertEquals(Object.keys(config), ["getSchema"]);
  }
  const structure = getStructure(allTemporalGraph);
  assertEquals(structure.builtins.map((builtin) => builtin.name).sort(), [
    "BigInt",
    "Date",
    "RegExp",
    "Temporal.Duration",
    "Temporal.Instant",
    "Temporal.PlainDate",
    "Temporal.PlainDateTime",
    "Temporal.PlainMonthDay",
    "Temporal.PlainTime",
    "Temporal.PlainYearMonth",
    "Temporal.ZonedDateTime",
    "URL",
  ]);
});

test("core default builtins remain Date-only and reject TGP builtins unless registered", () => {
  const graph = parse(`
    interface Graph {
      now: () => Date;
    }
  `);
  assertEquals(
    getStructure(graph).builtins.map((builtin) => builtin.name),
    ["Date"],
  );
  for (const name of ["BigInt", "URL", "RegExp", "Temporal.PlainDate"]) {
    assertThrows(
      () => parse(`interface Graph { value: () => ${name}; }`),
      Error,
      `Missing builtin type: ${name}`,
    );
  }
});

test("tgpBuiltins: validation enforces each builtin runtime type", async () => {
  const graph = parse<{ Graph: BuiltinRuntimeGraph }>(
    `
    export interface Graph {
      date: (value: Date) => Date;
      big: (value: BigInt) => BigInt;
      url: (value: URL) => URL;
      re: (value: RegExp) => RegExp;
      plainDate: (value: Temporal.PlainDate) => Temporal.PlainDate;
    }
    `,
    { builtins: createBuiltins({ ...tgpBuiltins }) },
  );
  const echo = createEngine({
    graph,
    entries: ["Graph"],
    resolvers: [
      fn(graph.Graph.date, (_ctx, [value]) => value),
      fn(graph.Graph.big, (_ctx, [value]) => value),
      fn(graph.Graph.url, (_ctx, [value]) => value),
      fn(graph.Graph.re, (_ctx, [value]) => value),
      fn(graph.Graph.plainDate, (_ctx, [value]) => value),
    ],
  });

  assertEquals(
    await echo.run({ path: ["Graph", "date"], args: [new Date("2024-01-15T00:00:00.000Z")] }),
    new Date("2024-01-15T00:00:00.000Z"),
  );
  assertEquals(await echo.run({ path: ["Graph", "big"], args: [123n] }), 123n);
  const url = new URL("https://example.com/");
  assertEquals(await echo.run({ path: ["Graph", "url"], args: [url] }), url);
  const re = /ab+c/gi;
  const reResult = await echo.run({ path: ["Graph", "re"], args: [re] });
  assertEquals(reResult, re);
  const plainDate = Temporal.PlainDate.from("2024-01-15");
  assertEquals(await echo.run({ path: ["Graph", "plainDate"], args: [plainDate] }), plainDate);

  for (const [path, invalid] of [
    ["date", "2024-01-15"],
    ["big", 1],
    ["url", "not a url"],
    ["re", "ab+c"],
    ["plainDate", Temporal.PlainDateTime.from("2024-01-15T12:00:00")],
  ] as const) {
    const err = await assertRejects(() =>
      echo.run({ path: ["Graph", path], args: [invalid as never] }),
    );
    assertEquals((err as Error).message, `Invalid arguments passed to root.Graph.${path}`);
  }
});

test("tgpBuiltins: web-encoded values parse to runtime values and invalid wire payloads are rejected", async () => {
  const originalTemporal = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
  try {
    Object.defineProperty(globalThis, "Temporal", {
      value: Temporal,
      configurable: true,
      writable: true,
    });
    const graph = parse<{ Graph: BuiltinRuntimeGraph }>(
      `
      export interface Graph {
        date: (value: Date) => Date;
        big: (value: BigInt) => BigInt;
        url: (value: URL) => URL;
        re: (value: RegExp) => RegExp;
        plainDate: (value: Temporal.PlainDate) => Temporal.PlainDate;
      }
      `,
      { builtins: createBuiltins({ ...tgpBuiltins }) },
    );
    const echo = createEngine({
      graph,
      entries: ["Graph"],
      resolvers: [
        fn(graph.Graph.date, (_ctx, [value]) => value),
        fn(graph.Graph.big, (_ctx, [value]) => value),
        fn(graph.Graph.url, (_ctx, [value]) => value),
        fn(graph.Graph.re, (_ctx, [value]) => value),
        fn(graph.Graph.plainDate, (_ctx, [value]) => value),
      ],
    });

    const date = (await echo.run({
      path: ["Graph", "date"],
      args: ["2024-01-15T00:00:00.000Z"],
    })) as Date;
    assertEquals(date instanceof Date, true);
    assertEquals(date.toISOString(), "2024-01-15T00:00:00.000Z");
    assertEquals(await echo.run({ path: ["Graph", "big"], args: ["12345n"] }), 12345n);
    assertEquals(await echo.run({ path: ["Graph", "big"], args: ["-4n"] }), -4n);
    const url = (await echo.run({
      path: ["Graph", "url"],
      args: ["https://example.com/"],
    })) as URL;
    assertEquals(url instanceof URL, true);
    assertEquals(url.href, "https://example.com/");
    const re = (await echo.run({
      path: ["Graph", "re"],
      args: ["/ab+c/gi"],
    })) as RegExp;
    assertEquals(re instanceof RegExp, true);
    assertEquals(re.source, "ab+c");
    assertEquals(re.flags, "gi");
    const plainDate = (await echo.run({
      path: ["Graph", "plainDate"],
      args: ["2024-01-15"],
    })) as Temporal.PlainDate;
    assertEquals(plainDate instanceof Temporal.PlainDate, true);
    assertEquals(plainDate.equals(Temporal.PlainDate.from("2024-01-15")), true);

    for (const [path, invalid] of [
      ["date", "2024-01-15"],
      ["big", "01n"],
      ["big", "123"],
      ["big", "-0n"],
      ["url", "not a url"],
      ["url", "https://example.com"],
      ["url", "HTTPS://EXAMPLE.COM/"],
      ["re", { source: "a", flags: "gi" }],
      ["re", "/a/gg"],
      ["re", "/a/ig"],
      ["re", "a/"],
      ["re", "//"],
      ["plainDate", "2024-01-15T12:00:00"],
      ["plainDate", "2024-1-5"],
    ] as const) {
      const err = await assertRejects(() =>
        echo.run({ path: ["Graph", path], args: [invalid as never] }),
      );
      assertEquals((err as Error).message, `Invalid arguments passed to root.Graph.${path}`);
    }
  } finally {
    if (originalTemporal) {
      Object.defineProperty(globalThis, "Temporal", originalTemporal);
    } else {
      delete (globalThis as { Temporal?: unknown }).Temporal;
    }
  }
});

test("tgpBuiltins: all Temporal values validate and round-trip through the web codec", async () => {
  const engine = createEngine({
    graph: allTemporalGraph,
    entries: ["Graph"],
    resolvers: [
      fn(allTemporalGraph.Graph.echo, (_ctx, [value]) => value),
      fn(allTemporalGraph.Graph.make, () => values),
    ],
  });
  const server = await serve((request) =>
    handleTgp(engine, request, { basePath: "/api", temporal: Temporal as any }),
  );
  try {
    const base = `${server.baseUrl}/api`;
    const echoed = await execQuery<TemporalValues>(base, ["Graph", "echo"], [values], {
      codec: "web",
      getSupport: "urlEncoded",
      temporal: Temporal as any,
    });
    assertEquals(echoed.instant instanceof Temporal.Instant, true);
    assertEquals(echoed.instant.equals(values.instant), true);
    assertEquals(echoed.zoned instanceof Temporal.ZonedDateTime, true);
    assertEquals(echoed.zoned.equals(values.zoned), true);
    assertEquals(echoed.plainDateTime instanceof Temporal.PlainDateTime, true);
    assertEquals(echoed.plainDateTime.equals(values.plainDateTime), true);
    assertEquals(echoed.plainDate instanceof Temporal.PlainDate, true);
    assertEquals(echoed.plainDate.equals(values.plainDate), true);
    assertEquals(echoed.plainTime instanceof Temporal.PlainTime, true);
    assertEquals(echoed.plainTime.equals(values.plainTime), true);
    assertEquals(echoed.plainYearMonth instanceof Temporal.PlainYearMonth, true);
    assertEquals(echoed.plainYearMonth.equals(values.plainYearMonth), true);
    assertEquals(echoed.plainMonthDay instanceof Temporal.PlainMonthDay, true);
    assertEquals(echoed.plainMonthDay.equals(values.plainMonthDay), true);
    assertEquals(echoed.duration instanceof Temporal.Duration, true);
    assertEquals(echoed.duration.toString(), values.duration.toString());

    const made = await execQuery<TemporalValues>(base, ["Graph", "make"], [], {
      codec: "web",
      getSupport: "urlEncoded",
      temporal: Temporal as any,
    });
    assertEquals(made.instant.equals(values.instant), true);
    assertEquals(made.duration.toString(), values.duration.toString());
  } finally {
    await server.shutdown();
  }
});
