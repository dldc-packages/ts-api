# 5. Schema comment extraction and normalization

## Context

Comments in schema files are part of the API description: they become documentation for types, properties, namespaces, endpoints, and arguments. Extraction must be deterministic across JSDoc blocks, plain block comments, and runs of line comments, and must attach comments to the right declaration.

## Decision

- Raw comments are represented as either a block comment with its delimiters included or a run of consecutive line comments with delimiters included.
- Block normalization normalizes line endings, removes opening `/*`/`/**` and closing `*/` delimiters, drops outer empty lines, and then applies one of two layouts:
  - Star layout, when every line starts with a decorator `*`: remove the star and at most one following space while preserving deeper indentation, Markdown bullets, and code fences.
  - Plain layout otherwise: remove the common leading indentation of continuation lines while preserving relative indentation.
- Line-comment normalization removes `//` plus at most one optional space per line, merges the run with newlines, removes trailing whitespace shared by every line, and trims the result.
- Comments that share a line with preceding code are trailing comments, not documentation for the next declaration, and are ignored. When several comment blocks precede a declaration, the closest block wins; dangling comments before a closing brace do not leak to the following declaration.
- Extracted comments are attached to declarations, properties (including modifiers and nested inline objects), endpoints, arguments, and namespace references, and survive into `extractApi`.
- On endpoint properties, a standalone `@endpoint query`, `@endpoint mutation`, or `@endpoint stream` line is parsed as endpoint metadata and removed from the stored comment; other comment lines are preserved and invalid or conflicting tags fail at parse time.
- On top-level declarations, a standalone `@entry` line is parsed as entry metadata and removed from the stored comment; other comment lines are preserved and `@entry` values fail at parse time.

## Consequences

- Schema documentation formatting is predictable across comment styles and editors.
- Moving a trailing comment onto its own line changes it from ignored to documentation; this behavior is covered by comment extraction tests.
