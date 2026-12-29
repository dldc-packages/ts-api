import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "@std/assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as v from "valibot";
import * as server from "../../src/server/mod.ts";
import * as jsonCodecsMod from "@dldc/ts-api/codecs/json";
import * as webCodecsMod from "@dldc/ts-api/codecs/web";
import * as zenjsonCodecsMod from "@dldc/ts-api/codecs/zenjson";
import * as standardClient from "@dldc/ts-api/standard/client";
import * as standardCodecsMod from "@dldc/ts-api/standard/codecs";
import * as standardServer from "@dldc/ts-api/standard/server";
import * as standardTypes from "@dldc/ts-api/standard/types";
import * as webBuiltinsMod from "@dldc/ts-api/transports/web/builtins";
import * as httpClient from "@dldc/ts-api/transports/http/client";
import * as httpServer from "@dldc/ts-api/transports/http/server";
import * as sseClient from "@dldc/ts-api/transports/sse/client";
import * as sseServer from "@dldc/ts-api/transports/sse/server";
import * as webClient from "@dldc/ts-api/transports/web/client";
import * as webServer from "@dldc/ts-api/transports/web/server";
import * as webTypesMod from "@dldc/ts-api/transports/web/types";

const pkg = JSON.parse(readFileSync(resolve("./package.json"), "utf8")) as {
  exports: Record<string, { types: string; default: string }>;
  dependencies: Record<string, string>;
};

test("public API: package exports and vite entry map keep existing subpaths", () => {
  assertEquals(Object.keys(pkg.exports).sort(), [
    "./client",
    "./codecs/json",
    "./codecs/web",
    "./codecs/zenjson",
    "./server",
    "./server/filesystem",
    "./standard/client",
    "./standard/codecs",
    "./standard/server",
    "./standard/types",
    "./transports/http/client",
    "./transports/http/server",
    "./transports/sse/client",
    "./transports/sse/server",
    "./transports/web/builtins",
    "./transports/web/client",
    "./transports/web/resolvers",
    "./transports/web/server",
    "./transports/web/types",
  ]);
  assertEquals(pkg.exports["./standard/codecs"]?.default, "./dist/standard/codecs.mjs");
  assertEquals(pkg.exports["./codecs/json"]?.default, "./dist/codecs/json.mjs");
  assertEquals(pkg.exports["./codecs/web"]?.default, "./dist/codecs/web.mjs");
  assertEquals(pkg.exports["./codecs/web"]?.types, "./dist/codecs/web.d.mts");
  assertEquals(pkg.exports["./codecs/zenjson"]?.default, "./dist/codecs/zenjson.mjs");
});

test("public API: dependencies match the approved runtime dependency set", () => {
  assertEquals(Object.keys(pkg.dependencies).sort(), [
    "@dldc/erreur",
    "@dldc/stack",
    "@dldc/zenjson",
    "@lezer/common",
    "@lezer/javascript",
    "valibot",
  ]);
  assertEquals(pkg.dependencies["@dldc/zenjson"], "^5.0.1");
});

test("public API: expected runtime exports exist on public subpaths", () => {
  assertEquals(typeof server.builtin, "function");
  assertEquals(typeof server.createBuiltins, "function");
  assertEquals(typeof server.parse, "function");
  assertEquals("defineCustomType" in server, false);

  assertEquals(typeof standardServer.handleStandard, "function");
  assertEquals(typeof standardServer.createStandardDiscovery, "function");
  assertEquals(typeof standardClient.createStandardClient, "function");
  assertEquals(typeof standardClient.fetchDiscovery, "function");
  assertEquals(standardTypes.STANDARD_PROTOCOL_VERSION, 2);

  assertEquals(typeof webCodecsMod.createWebCodec, "function");
  assertEquals(webCodecsMod.webCodec.name, "web");
  assertEquals(webCodecsMod.webCodec.customTypes, [
    "date",
    "bigint",
    "url",
    "regexp",
    "number",
    "temporal",
    "undefined",
  ]);
  assertEquals("CodecError" in webCodecsMod, false);
  for (const name of [
    "CodecErreur",
    "defineCustomType",
    "getTemporalKind",
    "isTemporalTypeName",
    "TEMPORAL_TYPE_NAMES",
    "dateCustomType",
    "bigintCustomType",
    "urlCustomType",
    "regexpCustomType",
    "numberCustomType",
    "temporalCustomType",
    "undefinedCustomType",
    "webCustomTypes",
  ] as const) {
    assertEquals(name in webCodecsMod, true, `missing codecs/web export ${name}`);
  }

  assertEquals(typeof standardCodecsMod.createWebCodec, "function");
  assertEquals(standardCodecsMod.createWebCodec, webCodecsMod.createWebCodec);
  assertEquals(standardCodecsMod.webCodec, webCodecsMod.webCodec);
  assertEquals("standardCodec" in standardCodecsMod, false);
  assertEquals("createStandardCodec" in standardCodecsMod, false);
  assertEquals(standardCodecsMod.jsonCodec.name, "json");
  assertEquals(jsonCodecsMod.jsonCodec, standardCodecsMod.jsonCodec);
  assertEquals(typeof zenjsonCodecsMod.createZenjsonCodec, "function");
  assertEquals(typeof zenjsonCodecsMod.CodecErreur, "object");
  assertEquals("CodecError" in zenjsonCodecsMod, false);
  assertEquals("name" in zenjsonCodecsMod.zenjsonCodec, false);
  assertEquals(zenjsonCodecsMod.createZenjsonCodec, standardCodecsMod.createZenjsonCodec);
  assertEquals(zenjsonCodecsMod.zenjsonCodec, standardCodecsMod.zenjsonCodec);
  assertEquals(Object.keys(standardCodecsMod.standardCodecs), ["web", "json"]);
  assertEquals(standardCodecsMod.standardCodecs.web, standardCodecsMod.webCodec);
  assertEquals(standardCodecsMod.standardCodecs.json, standardCodecsMod.jsonCodec);
  assertEquals("CodecError" in standardCodecsMod, false);
  for (const name of [
    "CodecErreur",
    "defineCustomType",
    "getTemporalKind",
    "isTemporalTypeName",
    "TEMPORAL_TYPE_NAMES",
    "dateCustomType",
    "bigintCustomType",
    "urlCustomType",
    "regexpCustomType",
    "numberCustomType",
    "temporalCustomType",
    "undefinedCustomType",
    "webCodec",
    "createWebCodec",
    "webCustomTypes",
  ] as const) {
    assertEquals(name in standardCodecsMod, true, `missing standard/codecs export ${name}`);
  }

  assertEquals(typeof webBuiltinsMod.webBuiltins, "object");
  assertEquals(typeof webTypesMod.WEB_MARKER_KINDS, "object");
  assertEquals("resolveWebMarkerKinds" in webTypesMod, false);
  assertEquals(webTypesMod.WEB_MARKER_KINDS, {
    QueryResult: "query",
    MutationResult: "mutation",
    StreamResult: "stream",
  });
  assertEquals(typeof webClient.execQuery, "function");
  assertEquals(typeof webClient.execMutation, "function");
  assertEquals(typeof webClient.execStream, "function");
  assertEquals(typeof webClient.TransportError, "function");
  assertEquals(typeof webServer.handleWeb, "function");
  assertEquals(typeof httpClient.execQuery, "function");
  assertEquals(typeof httpClient.TransportError, "function");
  assertEquals(typeof httpServer.handleQuery, "function");
  assertEquals(typeof httpServer.parseBody, "function");
  assertEquals(typeof httpServer.TransportError, "function");
  assertEquals(typeof sseClient.execQuery, "function");
  assertEquals(typeof sseClient.readSSE, "function");
  assertEquals(typeof sseClient.TransportError, "function");
  assertEquals(typeof sseServer.handleQuery, "function");
  assertEquals(typeof sseServer.encodeSSEEvent, "function");
  assertEquals(typeof sseServer.TransportError, "function");
});

test("public API: bare parse exposes only default/generic builtins and declared types", () => {
  const graph = server.parse(`
    interface Custom {
      value: string;
    }
    interface Graph {
      date: () => Date;
      custom: () => Custom;
    }
  `);
  const structure = server.getStructure(graph);
  assertEquals(
    structure.builtins.map((builtin) => builtin.name),
    ["Date"],
  );
  assertEquals(
    structure.types.map((type) => type.name),
    ["Custom", "Graph"],
  );
  for (const reference of ["QueryResult<string>", "URL", "BigInt", "RegExp"]) {
    assertThrows(
      () => server.parse(`interface Graph { value: () => ${reference}; }`),
      Error,
      `Missing builtin type: ${reference.split("<")[0]}`,
    );
  }
});

test("public API: userland custom builtin + explicit customTypes + custom marker kind work without builtin metadata", () => {
  class RpcPoint {
    constructor(
      public x: number,
      public y: number,
    ) {}
  }
  const pointCustomType = webCodecsMod.defineCustomType<RpcPoint, [number, number]>({
    tag: "userland-rpc-point",
    check: (value): value is RpcPoint => value instanceof RpcPoint,
    serialize: (value) => [value.x, value.y],
    deserialize: (value) => {
      if (!Array.isArray(value) || value.length !== 2) {
        throw new Error("Expected [x, y]");
      }
      return new RpcPoint(value[0], value[1]);
    },
  });
  const builtins = server.createBuiltins({
    RpcPoint: server.builtin<RpcPoint>({
      getSchema: () => v.instance(RpcPoint),
    }),
    RpcResult: server.builtin<{ value: number }>({
      getSchema: (params) => {
        if (params.length !== 1) {
          throw new Error(`RpcResult requires exactly one type argument`);
        }
        return params[0];
      },
    }),
  });
  const graph = server.parse(
    `
      interface Graph {
        point: (point: RpcPoint) => RpcResult<RpcPoint>;
      }
    `,
    { builtins },
  );
  const byName = new Map(
    server.getStructure(graph).builtins.map((builtin) => [builtin.name, builtin]),
  );
  for (const name of ["RpcPoint", "RpcResult"]) {
    const builtin = byName.get(name);
    assertEquals(builtin !== undefined, true, `${name} registered`);
    assertEquals(Object.keys(builtin!).sort(), ["getSchema", "key", "kind", "name"]);
    assertEquals("transportKind" in builtin!, false);
  }

  const codec = webCodecsMod.createWebCodec({ customTypes: [pointCustomType] });
  const encoded = codec.encode(new RpcPoint(1, 2));
  const decoded = codec.decode(JSON.parse(JSON.stringify(encoded))) as RpcPoint;
  assertEquals(decoded instanceof RpcPoint, true);
  assertEquals([decoded.x, decoded.y], [1, 2]);

  // Endpoint marker kinds are fixed by the web transport, not by builtins or
  // custom options.
  assertEquals(webTypesMod.WEB_MARKER_KINDS, {
    QueryResult: "query",
    MutationResult: "mutation",
    StreamResult: "stream",
  });
});

test("public API: explicit webBuiltins registration exposes validation-only builtins with no metadata", () => {
  const graph = server.parse(
    `
      interface Graph {
        query: () => QueryResult<string>;
        date: () => Date;
      }
    `,
    { builtins: server.createBuiltins({ ...webBuiltinsMod.webBuiltins }) },
  );
  const builtins = server.getStructure(graph).builtins;
  assertEquals(builtins.length, 15);
  for (const builtin of builtins) {
    assertEquals(Object.keys(builtin).sort(), ["getSchema", "key", "kind", "name"]);
    assertEquals("transportKind" in builtin, false);
  }
  for (const name of Object.keys(webBuiltinsMod.webBuiltins)) {
    const config = webBuiltinsMod.webBuiltins[name as keyof typeof webBuiltinsMod.webBuiltins];
    assertEquals(Object.keys(config), ["getSchema"]);
    assertEquals("transportKind" in config, false);
  }
});
