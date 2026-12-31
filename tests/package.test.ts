import { test } from "vite-plus/test";
import { assertEquals } from "@std/assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as root from "@dldc/ts-api";
import * as core from "@dldc/ts-api/core";
import * as filesystem from "@dldc/ts-api/core/filesystem";

const pkg = JSON.parse(readFileSync(resolve("./package.json"), "utf8")) as {
  exports: Record<string, { types: string; default: string }>;
  dependencies: Record<string, string>;
};

test("package: exports only root, core and core/filesystem", () => {
  assertEquals(Object.keys(pkg.exports).sort(), [".", "./core", "./core/filesystem"]);
  assertEquals(pkg.exports["."], {
    types: "./dist/index.d.mts",
    default: "./dist/index.mjs",
  });
  assertEquals(pkg.exports["./core"], {
    types: "./dist/core.d.mts",
    default: "./dist/core.mjs",
  });
  assertEquals(pkg.exports["./core/filesystem"], {
    types: "./dist/core/filesystem.d.mts",
    default: "./dist/core/filesystem.mjs",
  });
});

test("package: dependencies use typed-graph-protocol instead of zenjson", () => {
  assertEquals("typed-graph-protocol" in pkg.dependencies, true);
  assertEquals(pkg.dependencies["typed-graph-protocol"], "^0.2.3");
  assertEquals("@dldc/zenjson" in pkg.dependencies, false);
  assertEquals(Object.keys(pkg.dependencies).sort(), [
    "@dldc/erreur",
    "@dldc/stack",
    "@lezer/common",
    "@lezer/javascript",
    "typed-graph-protocol",
    "valibot",
  ]);
});

test("root: re-exports the complete TGP root API and the ts-api integration", () => {
  assertEquals(root.TGP_PROTOCOL_VERSION, 1);
  for (const name of [
    "query",
    "queryToObject",
    "getDiscovery",
    "fetchDiscovery",
    "parseDiscovery",
    "execQuery",
    "execMutation",
    "execStream",
    "execQueryEncoded",
    "execMutationEncoded",
    "execStreamEncoded",
    "TransportError",
    "webCodecEncode",
    "webCodecDecode",
    "webCodecEncodeArgs",
    "webCodecDecodeArgs",
    "CodecErreur",
    "createCodecError",
    "parseJsonURL",
    "stringifyJsonURL",
    "stringifyGetQuery",
    "parseGetQuery",
    "tryBuildGetUrl",
    "buildEndpointUrl",
    "decodePath",
    "encodePath",
    "getTemporalKind",
    "isTemporalTypeName",
    "TEMPORAL_TYPE_NAMES",
    "parse",
    "createEngine",
    "resolver",
    "fn",
    "streamFn",
    "createBuiltins",
    "builtin",
    "ApiContext",
    "createKey",
    "GraphClientErreur",
    "GraphServerErreur",
    "extractApi",
    "getStructure",
    "tgpBuiltins",
    "createTgpDiscovery",
    "handleTgp",
  ] as const) {
    assertEquals(name in root, true, `missing root export ${name}`);
  }
  assertEquals("serializeApiTree" in root, false);
});

test("root: exposes the TGP builtins preset without marker builtins", () => {
  assertEquals(Object.keys(root.tgpBuiltins).sort(), [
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
  for (const name of ["QueryResult", "MutationResult", "StreamResult"]) {
    assertEquals(name in root.tgpBuiltins, false);
  }
});

test("core: exports core server internals without TGP server or codec helpers", () => {
  for (const name of [
    "parse",
    "createEngine",
    "resolver",
    "fn",
    "streamFn",
    "createBuiltins",
    "builtin",
    "ApiContext",
    "createKey",
    "GraphClientErreur",
    "GraphServerErreur",
    "extractApi",
    "getStructure",
    "getEndpointResponseStructure",
    "getEndpointFunctionStructure",
    "query",
    "queryToObject",
    "ROOT",
    "DEFAULT_BUILTINS",
  ] as const) {
    assertEquals(name in core, true, `missing core export ${name}`);
  }
  for (const name of ["handleTgp", "createTgpDiscovery", "tgpBuiltins", "webCodecEncode"]) {
    assertEquals(name in core, false, `unexpected core export ${name}`);
  }
});

test("core/filesystem: exports schema file helpers", () => {
  assertEquals(typeof filesystem.readSchemaFile, "function");
  assertEquals(typeof filesystem.parseFromFile, "function");
});
