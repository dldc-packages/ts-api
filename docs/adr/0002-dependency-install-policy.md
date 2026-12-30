# 2. Dependency install policy

## Context

pnpm applies a 24-hour minimum release age as a supply-chain safeguard. Packages published by the repository owner are trusted immediately, and a freshly published `@dldc` dependency would otherwise be rejected right after a release. The build toolchain also requires esbuild's postinstall script to run.

## Decision

- `pnpm-workspace.yaml` exempts `@dldc/*` and the pinned `typed-graph-protocol@0.1.1` release from `minimumReleaseAgeExclude` so required packages can be installed immediately.
- `allowBuilds` permits `esbuild` to run its postinstall script because Vite/Rolldown depends on it.

## Consequences

- New `@dldc` releases and the pinned TGP dependency can be adopted without waiting for the pnpm release-age cutoff.
- Other packages remain subject to pnpm's default release-age protection.
- Adding another dependency with required install scripts needs an explicit `allowBuilds` entry.
