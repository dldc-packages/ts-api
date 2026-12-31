import type { SyntaxNode } from "@lezer/common";
import type { TRootStructure, TTopLevelStructure } from "../structure.types.ts";

export const TYPE_NODE_NAMES = new Set([
  "TypeName",
  "ParameterizedType",
  "IndexedType",
  "ArrayType",
  "UnionType",
  "IntersectionType",
  "LiteralType",
  "NullType",
  "ObjectType",
  "FunctionSignature",
  "VoidType",
  "ReadonlyType",
  "ParenthesizedType",
  "TupleType",
  "ConditionalType",
  "KeyofType",
  "TypeofType",
  "InferredType",
  "UniqueType",
  "ImportType",
  "TemplateType",
  "ThisType",
]);

export const TS_KEYWORDS: Record<string, string | undefined> = {
  any: "AnyKeyword",
  unknown: "UnknownKeyword",
  never: "NeverKeyword",
  undefined: "UndefinedKeyword",
  object: "ObjectKeyword",
  symbol: "SymbolKeyword",
  bigint: "BigIntKeyword",
  this: "ThisType",
};

export function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const cur = node.cursor();
  if (cur.firstChild()) {
    do {
      const name = cur.node.type.name;
      if (name === "LineComment" || name === "BlockComment" || name === "Hashbang") {
        continue;
      }
      out.push(cur.node);
    } while (cur.nextSibling());
  }
  return out;
}

export function typeChild(node: SyntaxNode): SyntaxNode | undefined {
  return children(node).find((c) => TYPE_NODE_NAMES.has(c.type.name));
}

export function childByName(node: SyntaxNode, name: string): SyntaxNode | undefined {
  return children(node).find((n) => n.type.name === name);
}

export function hasChild(node: SyntaxNode, name: string): boolean {
  return children(node).some((n) => n.type.name === name);
}

export function textOf(node: SyntaxNode, sourceText: string): string {
  return sourceText.slice(node.from, node.to);
}

export function lineAt(node: SyntaxNode, sourceText: string): number {
  let line = 1;
  const end = Math.min(node.from, sourceText.length);
  for (let i = 0; i < end; i++) {
    if (sourceText.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

export function throwUnknown(node: SyntaxNode, sourceText: string, kindName?: string): never {
  const kind = kindName ?? node.type.name;
  console.info(textOf(node, sourceText), `at line ${lineAt(node, sourceText)}`);
  throw new Error(
    `Unknown node: ${textOf(node, sourceText)} (${kind}) at line ${lineAt(node, sourceText)}`,
  );
}

export function unquote(raw: string): string {
  const q = raw.charCodeAt(0);
  const last = raw.charCodeAt(raw.length - 1);
  if (q === 34 && last === 34) {
    return JSON.parse(raw);
  }
  if (q === 39 && last === 39) {
    const inner = raw.slice(1, -1);
    try {
      return JSON.parse('"' + inner.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"');
    } catch {
      return inner;
    }
  }
  throw new Error(`Unsupported literal type: ${raw}`);
}

export function requiredType(node: SyntaxNode, label: string): SyntaxNode {
  const child = typeChild(node);
  if (!child) {
    throw new Error(`Expected a ${label} type for ${node.type.name}`);
  }
  return child;
}

export function findType(
  rootStructure: TRootStructure,
  name: string,
): TTopLevelStructure | undefined {
  return rootStructure.types.find((t) => t.name === name);
}

export function startsLine(sourceText: string, pos: number): boolean {
  const lineStart = sourceText.lastIndexOf("\n", pos - 1) + 1;
  for (let i = lineStart; i < pos; i++) {
    const code = sourceText.charCodeAt(i);
    if (code !== 32 && code !== 9) {
      return false;
    }
  }
  return true;
}
