import type { TRootStructure, TStructure } from "../structure.types.ts";
import { findType } from "./utils.ts";

export function validateNoRecursiveTypes(rootStructure: TRootStructure): void {
  const path = new Set<string>();
  for (const type of rootStructure.types) {
    walkNoRecursiveTypes(rootStructure, type, path, new Set(type.parameters));
  }
}

function walkNoRecursiveTypes(
  rootStructure: TRootStructure,
  structure: TStructure,
  path: Set<string>,
  locals: Set<string>,
): void {
  switch (structure.kind) {
    case "ref": {
      if (locals.has(structure.ref)) {
        break;
      }
      const resolved = findType(rootStructure, structure.ref);
      if (resolved) {
        if (path.has(resolved.key)) {
          throw new Error(
            `Recursive type detected at "${resolved.key}". Recursive types are not supported by ts-api.`,
          );
        }
        path.add(resolved.key);
        walkNoRecursiveTypes(
          rootStructure,
          resolved.kind === "alias" ? resolved.type : resolved,
          path,
          new Set(resolved.parameters),
        );
        path.delete(resolved.key);
      }
      structure.params.forEach((param) => walkNoRecursiveTypes(rootStructure, param, path, locals));
      break;
    }
    case "interface":
    case "object":
      structure.properties.forEach((prop) =>
        walkNoRecursiveTypes(rootStructure, prop.structure, path, locals),
      );
      break;
    case "alias":
      walkNoRecursiveTypes(rootStructure, structure.type, path, locals);
      break;
    case "array":
      walkNoRecursiveTypes(rootStructure, structure.items, path, locals);
      break;
    case "nullable":
      walkNoRecursiveTypes(rootStructure, structure.type, path, locals);
      break;
    case "union":
      structure.types.forEach((t) => walkNoRecursiveTypes(rootStructure, t, path, locals));
      break;
    case "function":
      structure.arguments.arguments.forEach((a) =>
        walkNoRecursiveTypes(rootStructure, a.structure, path, locals),
      );
      walkNoRecursiveTypes(rootStructure, structure.returns, path, locals);
      break;
    case "primitive":
    case "literal":
    case "builtin":
      break;
  }
}
