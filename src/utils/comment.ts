export type TCommentSource =
  | { type: "BlockComment"; content: string }
  | { type: "LineComment"; content: string[] };

export function normalizeComment(comment: TCommentSource): string {
  if (comment.type === "BlockComment") {
    return normalizeBlockComment(comment.content);
  }
  return normalizeLineComment(comment.content);
}

function normalizeLineComment(contents: string[]): string {
  const lines = contents.map((line) => line.replace(/^\/\/\s?/, ""));
  const minTrailingWhitespace = Math.min(
    ...lines.map((line) => line.match(/\s*$/)?.[0].length ?? 0),
  );
  return lines
    .map((line) => line.slice(0, line.length - minTrailingWhitespace))
    .join("\n")
    .replace(/\r\n/g, "\n")
    .trim();
}

function normalizeBlockComment(raw: string): string {
  const body = raw
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*\/\*+/, "")
    .replace(/\*\/\s*$/, "");
  const lines = dropOuterEmpty(body.split("\n"));
  if (lines.length === 0) {
    return "";
  }
  if (lines.every((line) => line.trim().startsWith("*"))) {
    return dropOuterEmpty(lines.map((line) => line.replace(/^\s*\*\s?/, "")))
      .join("\n")
      .trim();
  }
  const [first, ...rest] = lines;
  const indents = rest
    .filter((line) => line.trim() !== "")
    .map((line) => leadingWhitespaceLength(line));
  const commonIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return [first, ...rest.map((line) => line.slice(commonIndent))].join("\n").trim();
}

function leadingWhitespaceLength(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

function dropOuterEmpty(lines: string[]): string[] {
  const out = lines.slice();
  while (out.length > 0 && out[0].trim() === "") out.shift();
  while (out.length > 0 && out[out.length - 1].trim() === "") out.pop();
  return out;
}
