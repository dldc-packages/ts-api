# 1. Publish with npm OIDC trusted publishing

## Context

Releases are cut from `v*` tags and published to the public npm registry. The publish workflow must authenticate without a long-lived npm token while keeping release builds reproducible and free of registry credential files. The setup action resolves Node and pnpm from `package.json` `devEngines`, so the project does not maintain a separate `.node-version` file.

## Decision

- CI uses `voidzero-dev/setup-vp@v1.21.2` with dependency caching and resolves Node and pnpm from `devEngines`.
- The publish workflow triggers only on `v*` tags, grants `contents: read` and `id-token: write`, and publishes with `npm publish --access public` through npm OIDC trusted publishing. Prerelease versions publish under their prerelease identifier as the npm dist-tag, while stable versions publish under the default `latest` tag.
- The publish workflow does not pass `registry-url` or `NODE_AUTH_TOKEN` to the setup action. On the pinned setup action version, `registry-url` writes an empty `_authToken=${NODE_AUTH_TOKEN}` line to `.npmrc`, which prevents npm from starting the OIDC exchange and fails with `ENEEDAUTH`.
- Release builds disable dependency caching, following npm's recommendation, and run the full check, test, and pack sequence before publishing.
- `bump.config.ts` uses commit subject `chore: release {tag}` and tag format `v{version}`, matching the publish workflow's `v*` trigger.

## Consequences

- Publishing requires the repository to remain configured as an npm trusted publisher for this workflow; no npm token secret is stored in GitHub.
- The setup action must not be upgraded without rechecking whether it still injects registry auth configuration.
- Release tags and the publish trigger stay coupled through `bump.config.ts`.
