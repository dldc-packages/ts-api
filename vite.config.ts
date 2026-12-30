import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@dldc/ts-api/core/filesystem",
        replacement: resolve(root, "src/core/filesystem.ts"),
      },
      {
        find: "@dldc/ts-api/core",
        replacement: resolve(root, "src/core/mod.ts"),
      },
      {
        find: "@dldc/ts-api",
        replacement: resolve(root, "src/index.ts"),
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
      index: "src/index.ts",
      core: "src/core/mod.ts",
      "core/filesystem": "src/core/filesystem.ts",
    },
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
  },
});
