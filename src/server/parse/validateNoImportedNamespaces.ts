import type { TRootStructure, TStructure } from "../structure.types.ts";

export function validateNoImportedNamespaces(
  rootStructure: TRootStructure,
  importedNames: Set<string>,
): void {
  if (importedNames.size === 0) {
    return;
  }
  for (const type of rootStructure.types) {
    const locals = new Set(type.parameters);
    const structure = type.kind === "alias" ? type.type : type;
    walkNamespace(structure, locals);
  }

  function walkNamespace(structure: TStructure, locals: Set<string>): void {
    if (structure.kind !== "interface" && structure.kind !== "object") {
      return;
    }
    const hasEndpoint = structure.properties.some((prop) => prop.structure.kind === "function");
    if (!hasEndpoint) {
      return;
    }
    for (const prop of structure.properties) {
      if (prop.structure.kind === "function") {
        continue;
      }
      walkNodeValue(prop.structure, locals);
    }
  }

  function walkNodeValue(structure: TStructure, locals: Set<string>): void {
    switch (structure.kind) {
      case "ref":
        if (
          importedNames.has(structure.ref) &&
          !locals.has(structure.ref) &&
          !rootStructure.types.some((t) => t.name === structure.ref)
        ) {
          throw new Error(
            `Imported type "${structure.ref}" is used as a namespace, which is not supported. ` +
              "Imported types can only be used as function input/output (registered as builtins) " +
              "or as data fields of non-namespace interfaces. " +
              `Declare "${structure.ref}" directly in the schema file instead.`,
          );
        }
        for (const param of structure.params) {
          walkNodeValue(param, locals);
        }
        break;
      case "nullable":
        walkNodeValue(structure.type, locals);
        break;
      case "alias":
        walkNodeValue(structure.type, locals);
        break;
      case "interface":
      case "object": {
        if (structure.properties.some((prop) => prop.structure.kind === "function")) {
          walkNamespace(structure, locals);
        }
        return;
      }
      default:
        break;
    }
  }
}
