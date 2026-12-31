import type { SyntaxNode } from "@lezer/common";
import { children, textOf } from "./utils.ts";

export function collectImportedNames(root: SyntaxNode, sourceText: string): Set<string> {
  const names = new Set<string>();
  for (const statement of children(root)) {
    if (statement.type.name !== "ImportDeclaration") {
      continue;
    }
    for (const child of children(statement)) {
      const name = child.type.name;
      if (name === "ImportGroup") {
        for (const specifier of children(child)) {
          if (specifier.type.name === "VariableDefinition") {
            names.add(textOf(specifier, sourceText));
          }
        }
      } else if (name === "VariableDefinition") {
        names.add(textOf(child, sourceText));
      }
    }
  }
  return names;
}
