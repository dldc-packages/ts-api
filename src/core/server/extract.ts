import type {
  ApiType,
  ApiObjectProperty,
  ApiNode,
  ApiNamespace,
  ApiTypeDeclaration,
  ApiTree,
} from "typed-graph-protocol/discovery";
import { ROOT } from "./constants.ts";
import type { TGraphBaseAny } from "./graph.ts";
import type { TRootStructure, TStructure, TTopLevelStructure } from "./structure.types.ts";
import type { TLocalTypes } from "./types.ts";
export type {
  ApiType,
  ApiObjectProperty,
  ApiArgument,
  ApiNode,
  ApiNamespace,
  ApiEndpoint,
  ApiEndpointType,
  ApiTypeDeclaration,
  ApiTree,
} from "typed-graph-protocol/discovery";

const TGP_NAME = /^[A-Za-z0-9_~-]+$/;

function assertTgpName(name: string, role: string): void {
  if (!TGP_NAME.test(name)) {
    throw new Error(
      `Invalid TGP ${role} name ${JSON.stringify(name)}: expected a non-empty name matching /^[A-Za-z0-9_-~]+$/`,
    );
  }
}

export function getStructure(graph: TGraphBaseAny): TRootStructure {
  return graph[ROOT];
}

export function extractApi(graph: TGraphBaseAny, entries: string[] = graph[ROOT].entries): ApiTree {
  const rootStructure = graph[ROOT];

  const entriesNamespaces = entries.map((entry) => {
    assertTgpName(entry, "namespace");
    const entryType = rootStructure.types.find((t) => t.name === entry);
    if (!entryType) {
      throw new Error(`Entry type "${entry}" not found`);
    }

    const root = walkNamespace(
      rootStructure,
      {},
      entryType.kind === "alias" ? entryType.type : entryType,
      [entry],
      new Set<string>(),
      entryType.comment,
    );

    if (!root) {
      throw new Error(`Entry type "${entry}" is not a namespace`);
    }

    return root;
  });
  const entryNames = new Set(entries);
  const entryTypes = entries
    .map((entry) => rootStructure.types.find((t) => t.name === entry))
    .filter((t): t is TTopLevelStructure => t !== undefined)
    .map((t) => convertTopLevel(rootStructure, t));
  const otherTypes = rootStructure.types
    .filter((t) => !entryNames.has(t.name))
    .map((t) => convertTopLevel(rootStructure, t));
  canonicalizeEntryNamespaces(entryTypes, otherTypes);
  return {
    entries: entriesNamespaces,
    types: [...entryTypes, ...otherTypes],
  };
}

interface TNamespaceCandidate {
  name: string;
  properties: ApiObjectProperty[];
}

function namespaceCandidateProperties(
  declaration: ApiTypeDeclaration,
): ApiObjectProperty[] | undefined {
  if ((declaration.parameters?.length ?? 0) > 0) {
    return undefined;
  }
  if (declaration.kind === "interface") {
    return declaration.properties;
  }
  return declaration.type?.kind === "object" ? declaration.type.properties : undefined;
}

function canonicalizeEntryNamespaces(
  entryTypes: ApiTypeDeclaration[],
  otherTypes: ApiTypeDeclaration[],
): void {
  const candidates: TNamespaceCandidate[] = [];
  for (const declaration of otherTypes) {
    const properties = namespaceCandidateProperties(declaration);
    if (properties !== undefined) {
      candidates.push({ name: declaration.name, properties });
    }
  }
  for (const entry of entryTypes) {
    if (entry.kind !== "interface" || !entry.properties) {
      continue;
    }
    for (const prop of entry.properties) {
      if (prop.type.kind !== "object") {
        continue;
      }
      const serialized = JSON.stringify(prop.type.properties);
      const match = candidates.find(
        (candidate) =>
          candidate.name !== entry.name && JSON.stringify(candidate.properties) === serialized,
      );
      if (match) {
        prop.type = { kind: "ref", name: match.name, params: [] };
      }
    }
  }
}

function walkNamespace(
  rootStructure: TRootStructure,
  localTypes: TLocalTypes,
  structure: TStructure,
  path: string[],
  visited: Set<string>,
  comment?: string,
): ApiNamespace | null {
  const concrete = resolveToConcrete(rootStructure, localTypes, structure);

  if (concrete.kind !== "interface" && concrete.kind !== "object") {
    return null;
  }

  const name = path[path.length - 1];
  assertTgpName(name, "namespace");

  if (concrete.kind === "interface" && visited.has(concrete.name)) {
    return {
      kind: "namespace",
      name,
      comment,
      children: [],
    };
  }

  const newVisited = concrete.kind === "interface" ? new Set(visited).add(concrete.name) : visited;

  const children: ApiNode[] = [];
  for (const prop of concrete.properties) {
    const propPath = [...path, prop.name];
    const propConcrete = resolveToConcrete(rootStructure, localTypes, prop.structure);

    if (propConcrete.kind === "function") {
      assertTgpName(prop.name, "endpoint");
      children.push({
        kind: "endpoint",
        type: prop.endpointType ?? propConcrete.type,
        name: prop.name,
        comment: prop.comment,
        arguments: propConcrete.arguments.arguments.map((a) => ({
          name: a.name,
          type: convertType(rootStructure, localTypes, a.structure),
          optional: a.optional,
          comment: a.comment,
        })),
        returns: convertType(rootStructure, localTypes, propConcrete.returns),
      });
    } else {
      const ns = walkNamespace(
        rootStructure,
        localTypes,
        prop.structure,
        propPath,
        newVisited,
        prop.comment,
      );
      if (ns) {
        children.push(ns);
      }
    }
  }

  return {
    kind: "namespace",
    name,
    comment,
    children,
  };
}

function resolveToConcrete(
  rootStructure: TRootStructure,
  localTypes: TLocalTypes,
  structure: TStructure,
): TStructure {
  switch (structure.kind) {
    case "ref": {
      const local = localTypes[structure.ref];
      if (local) {
        return resolveToConcrete(rootStructure, localTypes, local);
      }
      const topLevel = rootStructure.types.find((t) => t.name === structure.ref);
      if (topLevel) {
        const nextLocalTypes: TLocalTypes = { ...localTypes };
        topLevel.parameters.forEach((name, index) => {
          const param = structure.params[index];
          if (param) {
            nextLocalTypes[name] = param;
          }
        });
        const inner = topLevel.kind === "alias" ? topLevel.type : topLevel;
        return resolveToConcrete(rootStructure, nextLocalTypes, inner);
      }
      const builtin = rootStructure.builtins.find((b) => b.name === structure.ref);
      if (builtin) {
        return builtin;
      }
      return structure;
    }
    case "alias": {
      return resolveToConcrete(rootStructure, localTypes, structure.type);
    }
    default:
      return structure;
  }
}

function convertType(
  rootStructure: TRootStructure,
  localTypes: TLocalTypes,
  structure: TStructure,
): ApiType {
  switch (structure.kind) {
    case "primitive":
      return { kind: "primitive", type: structure.type };
    case "literal":
      return { kind: "literal", value: structure.type };
    case "array":
      return {
        kind: "array",
        items: convertType(rootStructure, localTypes, structure.items),
      };
    case "nullable":
      return {
        kind: "nullable",
        type: convertType(rootStructure, localTypes, structure.type),
      };
    case "union":
      return {
        kind: "union",
        types: structure.types.map((t) => convertType(rootStructure, localTypes, t)),
      };
    case "object":
      return {
        kind: "object",
        properties: structure.properties.map((p) => ({
          name: p.name,
          type: convertType(rootStructure, localTypes, p.structure),
          optional: p.optional,
          comment: p.comment,
        })),
      };
    case "ref": {
      const params = structure.params.map((p) => convertType(rootStructure, localTypes, p));
      const builtin = rootStructure.builtins.find((b) => b.name === structure.ref);
      if (builtin) {
        return { kind: "builtin", name: builtin.name, params };
      }
      return {
        kind: "ref",
        name: structure.ref,
        params,
      };
    }
    case "builtin":
      return { kind: "builtin", name: structure.name, params: [] };
    case "interface":
      return {
        kind: "object",
        properties: structure.properties.map((p) => ({
          name: p.name,
          type: convertType(rootStructure, localTypes, p.structure),
          optional: p.optional,
          comment: p.comment,
        })),
      };
    case "alias":
      return convertType(rootStructure, localTypes, structure.type);
    case "function":
      return {
        kind: "function",
        arguments: structure.arguments.arguments.map((a) => ({
          name: a.name,
          type: convertType(rootStructure, localTypes, a.structure),
          optional: a.optional,
          comment: a.comment,
        })),
        returns: convertType(rootStructure, localTypes, structure.returns),
      };
  }
}

function convertTopLevel(
  rootStructure: TRootStructure,
  struct: TTopLevelStructure,
): ApiTypeDeclaration {
  if (struct.kind === "interface") {
    return {
      name: struct.name,
      kind: "interface",
      parameters: struct.parameters,
      comment: struct.comment,
      properties: struct.properties.map((p) => ({
        name: p.name,
        type: convertType(rootStructure, {}, p.structure),
        optional: p.optional,
        comment: p.comment,
      })),
    };
  }
  return {
    name: struct.name,
    kind: "alias",
    parameters: struct.parameters,
    comment: struct.comment,
    type: convertType(rootStructure, {}, struct.type),
  };
}
