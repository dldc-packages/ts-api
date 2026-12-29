import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { SyntaxKind } from "typescript/ast";
import { createScanner } from "typescript/ast/scanner";

interface BaselineEntry {
  file: string;
  comment: string;
  count: number;
}

interface Baseline {
  version: number;
  entries: BaselineEntry[];
}

interface CommentOccurrence {
  file: string;
  comment: string;
  line: number;
}

const root = resolve(import.meta.dirname, "..");
const baselinePath = join(import.meta.dirname, "comment-ratchet.baseline.json");

const excludedFixtures = new Set([
  "tests/admin/graph.ts",
  "tests/array/graph.ts",
  "tests/builtins-generic/graph.ts",
  "tests/comments/schema.ts",
  "tests/multi-entry/graph.ts",
  "tests/unsupported/imported-data.ts",
  "tests/unsupported/imported-namespace.ts",
  "tests/unsupported/indexed.ts",
  "tests/unsupported/mapped.ts",
  "examples/pokedex/schema.ts",
  "examples/family-planner/schema.ts",
]);

const ignoredDirectories = new Set([
  "node_modules",
  "dist",
  "coverage",
  ".vitest",
  "__snapshots__",
]);

const valueEndKinds = new Set<number>([
  SyntaxKind.Identifier,
  SyntaxKind.PrivateIdentifier,
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateTail,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBracketToken,
  SyntaxKind.CloseBraceToken,
  SyntaxKind.PlusPlusToken,
  SyntaxKind.MinusMinusToken,
  SyntaxKind.ThisKeyword,
  SyntaxKind.SuperKeyword,
  SyntaxKind.TrueKeyword,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
]);

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    if (source[index] === "\n") {
      starts.push(index + 1);
    }
  }
  return starts;
}

function lineAt(starts: number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low + 1;
}

function scanTsComments(source: string): Array<{ text: string; line: number }> {
  const starts = computeLineStarts(source);
  const scanner = createScanner(false, 0, source);
  const comments: Array<{ text: string; line: number }> = [];
  let regexAllowed = true;
  const templateBraceDepths: number[] = [];

  for (;;) {
    let kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFile) {
      break;
    }
    if (kind === SyntaxKind.SingleLineCommentTrivia || kind === SyntaxKind.MultiLineCommentTrivia) {
      comments.push({
        text: scanner.getTokenText(),
        line: lineAt(starts, scanner.getTokenStart()),
      });
      continue;
    }
    if ((kind === SyntaxKind.SlashToken || kind === SyntaxKind.SlashEqualsToken) && regexAllowed) {
      kind = scanner.reScanSlashToken();
    }
    if (kind === SyntaxKind.TemplateHead) {
      templateBraceDepths.push(0);
      regexAllowed = true;
      continue;
    }
    if (kind === SyntaxKind.TemplateMiddle) {
      regexAllowed = true;
      continue;
    }
    if (kind === SyntaxKind.TemplateTail) {
      templateBraceDepths.pop();
      regexAllowed = false;
      continue;
    }
    if (kind === SyntaxKind.OpenBraceToken) {
      const depthIndex = templateBraceDepths.length - 1;
      if (depthIndex >= 0) {
        templateBraceDepths[depthIndex]++;
      }
      regexAllowed = true;
      continue;
    }
    if (kind === SyntaxKind.CloseBraceToken) {
      const depthIndex = templateBraceDepths.length - 1;
      if (depthIndex >= 0 && templateBraceDepths[depthIndex] === 0) {
        const nextKind = scanner.reScanTemplateToken(false);
        if (nextKind === SyntaxKind.TemplateTail) {
          templateBraceDepths.pop();
          regexAllowed = false;
        } else {
          regexAllowed = true;
        }
        continue;
      }
      if (depthIndex >= 0) {
        templateBraceDepths[depthIndex]--;
      }
      regexAllowed = false;
      continue;
    }
    regexAllowed = !valueEndKinds.has(kind);
  }

  return comments;
}

function findYamlCommentIndex(line: string): number {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (quote === "'") {
      if (character === "'") {
        if (line[index + 1] === "'") {
          index++;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (quote === '"') {
      if (character === "\\") {
        index++;
      } else if (character === '"') {
        quote = null;
      }
      continue;
    }
    if (character === "'") {
      quote = "'";
      continue;
    }
    if (character === '"') {
      quote = '"';
      continue;
    }
    if (character === "#" && (index === 0 || /\s/.test(line[index - 1]))) {
      return index;
    }
  }
  return -1;
}

function scanYamlComments(source: string): Array<{ text: string; line: number }> {
  const comments: Array<{ text: string; line: number }> = [];
  const lines = source.split(/\r?\n/);
  let blockScalarIndent: number | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const indent = line.match(/^ */)?.[0].length ?? 0;
    if (blockScalarIndent !== null) {
      if (line.trim() === "") {
        continue;
      }
      if (indent <= blockScalarIndent) {
        blockScalarIndent = null;
      } else {
        continue;
      }
    }
    const commentIndex = findYamlCommentIndex(line);
    const code = commentIndex === -1 ? line : line.slice(0, commentIndex);
    if (commentIndex !== -1) {
      comments.push({
        text: line.slice(commentIndex).trimEnd(),
        line: index + 1,
      });
    }
    if (/:\s*[|>][+-]?\s*$/.test(code)) {
      blockScalarIndent = indent;
    }
  }
  return comments;
}

function scanGitignoreComments(source: string): Array<{ text: string; line: number }> {
  const comments: Array<{ text: string; line: number }> = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const match = /^(\s*)(#.*)$/.exec(lines[index]);
    if (match) {
      comments.push({ text: match[2].trimEnd(), line: index + 1 });
    }
  }
  return comments;
}

function collectFiles(directory: string, extensions: Set<string>, out: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (ignoredDirectories.has(entry.name)) {
      continue;
    }
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, extensions, out);
      continue;
    }
    const extensionIndex = entry.name.lastIndexOf(".");
    if (extensionIndex === -1) {
      continue;
    }
    if (extensions.has(entry.name.slice(extensionIndex))) {
      out.push(relative(root, fullPath).split(sep).join("/"));
    }
  }
}

function collectScopeFiles(): string[] {
  const files: string[] = [];
  const tsExtensions = new Set([".ts"]);
  const allExtensions = new Set([".ts", ".yml", ".yaml"]);
  for (const directory of ["src", "tests", "examples", "scripts"]) {
    collectFiles(join(root, directory), tsExtensions, files);
  }
  collectFiles(join(root, ".github"), new Set([".yml", ".yaml"]), files);
  for (const file of ["vite.config.ts", "bump.config.ts", "pnpm-workspace.yaml", ".gitignore"]) {
    if (allExtensions.has(file.slice(file.lastIndexOf("."))) || file === ".gitignore") {
      files.push(file);
    }
  }
  return files.filter((file) => !excludedFixtures.has(file)).sort();
}

function scanFile(file: string): Array<{ text: string; line: number }> {
  const source = readFileSync(join(root, file), "utf8");
  if (file.endsWith(".ts")) {
    return scanTsComments(source);
  }
  if (file === ".gitignore") {
    return scanGitignoreComments(source);
  }
  return scanYamlComments(source);
}

function collectOccurrences(): CommentOccurrence[] {
  const occurrences: CommentOccurrence[] = [];
  for (const file of collectScopeFiles()) {
    for (const comment of scanFile(file)) {
      occurrences.push({ file, comment: comment.text, line: comment.line });
    }
  }
  return occurrences;
}

function keyOf(file: string, comment: string): string {
  return `${file}\u0000${comment}`;
}

function groupOccurrences(occurrences: CommentOccurrence[]): Map<string, CommentOccurrence[]> {
  const grouped = new Map<string, CommentOccurrence[]>();
  for (const occurrence of occurrences) {
    const key = keyOf(occurrence.file, occurrence.comment);
    const list = grouped.get(key);
    if (list) {
      list.push(occurrence);
    } else {
      grouped.set(key, [occurrence]);
    }
  }
  return grouped;
}

function loadBaseline(): Baseline {
  return JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline;
}

function preview(comment: string): string {
  const compact = comment.replace(/\s+/g, " ").trim();
  if (compact.length <= 72) {
    return compact;
  }
  return `${compact.slice(0, 69)}...`;
}

function writeBaseline(grouped: Map<string, CommentOccurrence[]>): void {
  const entries: BaselineEntry[] = [...grouped.values()]
    .map((list) => ({
      file: list[0].file,
      comment: list[0].comment,
      count: list.length,
    }))
    .sort(
      (left, right) =>
        left.file.localeCompare(right.file) || left.comment.localeCompare(right.comment),
    );
  const baseline: Baseline = { version: 1, entries };
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  const totalComments = entries.reduce((sum, entry) => sum + entry.count, 0);
  console.log(
    `comment-ratchet: updated baseline with ${entries.length} entries (${totalComments} comments)`,
  );
}

function checkBaseline(grouped: Map<string, CommentOccurrence[]>): boolean {
  const baseline = loadBaseline();
  const allowed = new Map<string, BaselineEntry>();
  for (const entry of baseline.entries) {
    allowed.set(keyOf(entry.file, entry.comment), entry);
  }

  const problems: string[] = [];
  for (const [key, list] of grouped) {
    const entry = allowed.get(key);
    const allowedCount = entry?.count ?? 0;
    if (list.length > allowedCount) {
      const extraLines = list.slice(allowedCount).map((occurrence) => occurrence.line);
      problems.push(
        `new comment in ${list[0].file}:${extraLines.join(",")}: "${preview(list[0].comment)}" (baseline ${allowedCount}, found ${list.length})`,
      );
    }
  }
  for (const [key, entry] of allowed) {
    const list = grouped.get(key);
    const foundCount = list?.length ?? 0;
    if (entry.count > foundCount) {
      problems.push(
        `stale baseline entry for ${entry.file}: "${preview(entry.comment)}" (baseline ${entry.count}, found ${foundCount})`,
      );
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`comment-ratchet: ${problem}`);
    }
    console.error(
      "comment-ratchet: failed; delete new comments or run `pnpm run check:comments:update` after reviewing removals",
    );
    return false;
  }

  const totalComments = [...grouped.values()].reduce((sum, list) => sum + list.length, 0);
  const totalEntries = grouped.size;
  console.log(`comment-ratchet: ok (${totalEntries} baseline entries, ${totalComments} comments)`);
  return true;
}

const args = new Set(process.argv.slice(2));
const grouped = groupOccurrences(collectOccurrences());
if (args.has("--update")) {
  writeBaseline(grouped);
} else if (!checkBaseline(grouped)) {
  process.exit(1);
}
