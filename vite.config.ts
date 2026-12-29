import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@dldc/ts-api/client",
        replacement: resolve(root, "src/core/client/mod.ts"),
      },
      {
        find: "@dldc/ts-api/server",
        replacement: resolve(root, "src/core/server/mod.ts"),
      },
      {
        find: "@dldc/ts-api/server/filesystem",
        replacement: resolve(root, "src/core/server/filesystem.ts"),
      },
      {
        find: "@dldc/ts-api/codecs/json",
        replacement: resolve(root, "src/codecs/json/mod.ts"),
      },
      {
        find: "@dldc/ts-api/codecs/web",
        replacement: resolve(root, "src/codecs/web/mod.ts"),
      },
      {
        find: "@dldc/ts-api/codecs/zenjson",
        replacement: resolve(root, "src/codecs/zenjson/mod.ts"),
      },
      {
        find: "@dldc/ts-api",
        replacement: resolve(root, "src"),
      },
    ],
  },

  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.types.ts"],
    },
  },

  fmt: {
    ignorePatterns: [
      "**/__snapshots__/**",
      "**/*.md",
      ".github/**",
      "coverage/**",
      "dist/**",
      "node_modules/**",
    ],
  },

  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "no-explicit-any": "off",
      "only-used-in-recursion": "off",
      "no-useless-fallback-in-spread": "off",
    },
    overrides: [
      {
        files: ["tests/**/schema.ts", "tests/**/graph.ts", "tests/**/types.ts"],
        rules: {
          "no-unused-vars": "off",
        },
      },
    ],
  },

  pack: {
    entry: {
      client: "src/core/client/mod.ts",
      server: "src/core/server/mod.ts",
      "server/filesystem": "src/core/server/filesystem.ts",
      "codecs/json": "src/codecs/json/mod.ts",
      "codecs/web": "src/codecs/web/mod.ts",
      "codecs/zenjson": "src/codecs/zenjson/mod.ts",
      "transports/http/client": "src/transports/http/client.ts",
      "transports/http/server": "src/transports/http/server.ts",
      "transports/sse/client": "src/transports/sse/client.ts",
      "transports/sse/server": "src/transports/sse/server.ts",
      "standard/client": "src/standard/client.ts",
      "standard/codecs": "src/standard/codecs.ts",
      "standard/server": "src/standard/server.ts",
      "standard/types": "src/standard/types.ts",
      "transports/web/builtins": "src/transports/web/builtins.ts",
      "transports/web/client": "src/transports/web/client.ts",
      "transports/web/resolvers": "src/transports/web/resolvers.ts",
      "transports/web/server": "src/transports/web/server.ts",
      "transports/web/types": "src/transports/web/types.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
  },
});
