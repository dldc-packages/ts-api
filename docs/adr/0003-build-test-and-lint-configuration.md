# 3. Build, test, and lint configuration

## Context

The package exposes many public subpaths and is tested against its own published entry points rather than private file paths. Formatting, linting, type-aware fixture parsing, and bundling each need narrow exceptions that should stay explicit.

## Decision

- `vite.config.ts` and `tsconfig.json` map `@dldc/ts-api/client`, `@dldc/ts-api/server`, `@dldc/ts-api/server/filesystem` and the three codec subpaths to their `src/` modules before the `@dldc/ts-api` wildcard/src alias so tests import the package through its public subpaths while executing source files.
- Vitest runs `tests/**/*.test.ts` with `tests/setup.ts` in the Node environment. Coverage uses V8, includes `src/**/*.ts`, and excludes `src/**/*.types.ts`.
- Formatter ignore patterns exclude snapshots, Markdown, `.github`, `coverage`, `dist`, and `node_modules` so generated snapshots, prose, and CI files do not churn.
- Lint runs type-aware with `no-explicit-any` disabled (it was the only excluded rule in the previous lint configuration), `only-used-in-recursion` disabled for intentional proxy/graph-walk recursion, and `no-unused-vars` disabled for parsed fixture files matching `tests/**/schema.ts`, `tests/**/graph.ts`, and `tests/**/types.ts` because the library parses declarations that test code may not reference.
- `no-useless-fallback-in-spread` remains disabled temporarily for legacy header-merging code and is tracked for removal in issue #8.
- The `pack` entry map mirrors the export map in `package.json`: every public subpath emits its own ESM module and type declarations, with sourcemaps and a clean output directory.

## Consequences

- Adding a public export requires adding the matching source alias, pack entry, and `package.json` export.
- Test fixtures may contain types unused by test code without lint failures, while ordinary source/test code remains checked.
- The disabled `no-useless-fallback-in-spread` rule is technical debt; the override should be removed once the legacy spread fallback is fixed.
