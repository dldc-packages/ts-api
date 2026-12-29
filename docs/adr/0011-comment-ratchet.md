# 11. Code comment policy and ratchet

## Context

Explanatory code comments drift, repeat logic already visible in types and names, and preserve stale implementation notes. The repository's formatter/linter has no built-in way to ban new comments, and schema fixture files intentionally contain comments that are parsed as test data.

## Decision

- Hand-written code and configuration comments are subject to a repository-local ratchet enforced by `pnpm check`, CI, and the release check.
- The ratchet uses the TypeScript scanner for `.ts` files and a quote-aware hash-comment scanner for YAML and `.gitignore`. It ignores generated/vendored/build output, Markdown prose, snapshots, and the explicitly listed schema fixture files whose comments are test data.
- The baseline is keyed by relative file plus exact comment text, with counts for duplicates. The check fails on any comment exceeding its baseline count and on stale baseline entries whose count dropped, so deletions must be recorded.
- `pnpm run check:comments:update` rewrites the baseline from the current tree only after review.
- The only permanently allowed baseline entries are required compiler directives and the upstream MIT license header in the derived AQF JsonURL implementation. Directive explanations are stripped to the minimal directive; removing the directives is tracked in issue #7.

## Consequences

- New explanatory comments fail verification unless explicitly reviewed and recorded.
- Removing comments requires updating the baseline, preventing the baseline from hiding comment growth.
- Legal notices and behaviorally required schema fixture comments remain protected.
