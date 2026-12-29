import { ROOT } from "./constants.ts";
import type { TGraphBaseAny } from "./graph.ts";
import type { TRootStructure, TStructure, TTopLevelStructure } from "./structure.types.ts";
import type { TLocalTypes } from "./types.ts";

export function getStructure(graph: TGraphBaseAny): TRootStructure {
  return graph[ROOT];
}

export type ApiType =
  | { kind: "primitive"; type: "string" | "number" | "boolean" }
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "array"; items: ApiType }
  | { kind: "nullable"; type: ApiType }
  | { kind: "union"; types: ApiType[] }
  | { kind: "object"; properties: ApiObjectProperty[] }
  | { kind: "ref"; name: string; params: ApiType[] }
  | { kind: "builtin"; name: string; params: ApiType[] }
  | {
      kind: "function";
      arguments: ApiArgument[];
      returns: ApiType;
    };

export interface ApiObjectProperty {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

export interface ApiArgument {
  name: string;
  type: ApiType;
  optional: boolean;
  comment?: string;
}

export type ApiNode = ApiNamespace | ApiEndpoint;

export interface ApiNamespace {
  kind: "namespace";
  name: string;
  path: string[];
  comment?: string;
  children: ApiNode[];
}

export interface ApiEndpoint {
  kind: "endpoint";
  name: string;
  path: string[];
  comment?: string;
  arguments: ApiArgument[];
  returns: ApiType;
}

export interface ApiTypeDeclaration {
  name: string;
  kind: "interface" | "alias";
  parameters: string[];
  comment?: string;
  properties?: ApiObjectProperty[];
  type?: ApiType;
}

export interface ApiTree {
  entries: ApiNamespace[];
  types: ApiTypeDeclaration[];
}

export function extractApi(graph: TGraphBaseAny, entries: string[]): ApiTree {
  const rootStructure = graph[ROOT];

  const entriesNamespaces = entries.map((entry) => {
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
  return {
    entries: entriesNamespaces,
    types: rootStructure.types.map((t) => convertTopLevel(rootStructure, t)),
  };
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

  if (concrete.kind === "interface" && visited.has(concrete.name)) {
    return {
      kind: "namespace",
      name,
      path,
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
      children.push({
        kind: "endpoint",
        name: prop.name,
        path: propPath,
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
    path,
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
