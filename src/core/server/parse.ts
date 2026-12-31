import type { SyntaxNode } from "@lezer/common";
import type { ApiEndpointType } from "typed-graph-protocol/discovery";
import { parser } from "@lezer/javascript";
import type { TTypesBase } from "../../utils/types.ts";
import { DEFAULT_BUILTINS_GRAPH } from "./builtins.ts";
import { validateBuiltinStructures } from "./builtinsInternal.ts";
import { ROOT } from "./constants.ts";
import { graph, type TGraphBaseAny } from "./graph.ts";
import { buildCommentsMap, type CommentsMap } from "./parse/buildCommentsMap.ts";
import { collectImportedNames } from "./parse/collectImportedNames.ts";
import {
  handleMissingBuiltins,
  type TMissingBuiltinAction,
  type TMissingBuiltinActionConfig,
} from "./parse/handleMissingBuiltins.ts";
import {
  childByName,
  children,
  hasChild,
  requiredType,
  textOf,
  throwUnknown,
  TS_KEYWORDS,
  typeChild,
  unquote,
} from "./parse/utils.ts";
import { validateNoFunctionsInReturns } from "./parse/validateNoFunctionsInReturns.ts";
import { validateNoImportedNamespaces } from "./parse/validateNoImportedNamespaces.ts";
import { validateNoRecursiveTypes } from "./parse/validateNoRecursiveTypes.ts";
import type {
  TBuiltinStructure,
  TFunctionArgumentStructure,
  TRootStructure,
  TStructure,
  TStructureAlias,
  TStructureArgumentItem,
  TStructureArguments,
  TStructureInterface,
  TStructureObjectProperty,
  TStructureUnion,
} from "./structure.types.ts";
import type { TGraphOf } from "./types.ts";

const tsParser = parser.configure({ dialect: "ts", strict: true });

export interface TParseOptions {
  builtins?: TGraphBaseAny;
  missingBuiltinAction?: TMissingBuiltinActionConfig;
}

export type { TMissingBuiltinAction, TMissingBuiltinActionConfig };

export function parse<Types extends TTypesBase>(
  sourceText: string,
  options: TParseOptions = {},
): TGraphOf<Types> {
  const tree = tsParser.parse(sourceText);
  const commentsMap = buildCommentsMap(sourceText, tree);
  const key = "root";

  const builtins = options.builtins ?? DEFAULT_BUILTINS_GRAPH;
  const builtinsRootStructure = builtins[ROOT];
  if (builtinsRootStructure.mode !== "builtins") {
    throw new Error("Builtins must be in builtins mode");
  }

  const finalBuiltins = builtinsRootStructure.builtins.map(cloneBuiltinStructure);
  validateBuiltinStructures(finalBuiltins);
  const builtinNames = new Set(finalBuiltins.map((structure) => structure.name));

  const rootStructure: TRootStructure = {
    kind: "root",
    key,
    types: [],
    entries: [],
    builtins: finalBuiltins,
    mode: "graph",
  };

  const topNodes = children(tree.topNode);
  const importedNames = collectImportedNames(tree.topNode, sourceText);

  for (const node of topNodes) {
    if (node.type.name === "ImportDeclaration") {
      continue;
    }
    if (node.type.name === ";" || node.type.name === "export") {
      continue;
    }
    let structNode = node;
    if (node.type.name === "ExportDeclaration") {
      structNode =
        children(node).find(
          (c) => c.type.name === "InterfaceDeclaration" || c.type.name === "TypeAliasDeclaration",
        ) ?? node;
    }
    const struct = parseNode(commentsMap, structNode, key, sourceText);
    if (struct.kind !== "interface" && struct.kind !== "alias") {
      throw new Error(
        `Only interfaces and type aliases are supported at the root level, found: ${struct.kind}`,
      );
    }
    const alreadyExists = rootStructure.types.find((s) => s.name === struct.name);
    if (alreadyExists) {
      throw new Error(`Duplicate type name: ${struct.name}`);
    }
    const parsedEntry = parseEntryComment(struct.comment, struct.key);
    struct.comment = parsedEntry.comment;
    if (parsedEntry.isEntry) {
      rootStructure.entries.push(struct.name);
    }
    rootStructure.types.push(struct);
  }

  for (const structure of rootStructure.types) {
    if (builtinNames.has(structure.name)) {
      throw new Error(`Type name "${structure.name}" collides with builtin "${structure.name}"`);
    }
  }
  validateNoRecursiveTypes(rootStructure);
  validateNoFunctionsInReturns(rootStructure);
  validateNoImportedNamespaces(rootStructure, importedNames);
  handleMissingBuiltins(rootStructure, options.missingBuiltinAction ?? "throw");

  return graph(rootStructure) as TGraphOf<Types>;
}

function cloneBuiltinStructure(structure: TBuiltinStructure): TBuiltinStructure {
  return {
    kind: "builtin",
    key: structure.key,
    name: structure.name,
    getSchema: structure.getSchema,
  };
}

function parseNode(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  switch (node.type.name) {
    case "TypeAnnotation":
      return parseNode(commentsMap, requiredType(node, "type"), parentKey, sourceText);
    case "ReadonlyType":
    case "ParenthesizedType":
      return parseNode(commentsMap, requiredType(node, "type"), parentKey, sourceText);
    case "TypeName":
      return parseTypeName(node, parentKey, sourceText);
    case "ParameterizedType":
      return parseParameterizedType(commentsMap, node, parentKey, sourceText);
    case "IndexedType":
      return parseIndexedType(node, parentKey, sourceText);
    case "ArrayType":
      return parseArrayType(commentsMap, node, parentKey, sourceText);
    case "UnionType":
      return parseUnionType(commentsMap, node, parentKey, sourceText);
    case "LiteralType":
      return parseLiteralType(node, parentKey, sourceText);
    case "NullType":
      return { kind: "literal", key: parentKey, type: null };
    case "ObjectType":
      return parseObjectType(commentsMap, node, parentKey, sourceText);
    case "FunctionSignature":
      return parseFunctionSignature(commentsMap, node, parentKey, sourceText);
    case "InterfaceDeclaration":
      return parseInterfaceDeclaration(commentsMap, node, parentKey, sourceText);
    case "TypeAliasDeclaration":
      return parseTypeAliasDeclaration(commentsMap, node, parentKey, sourceText);
    case "VoidType":
      throw new Error("Void expressions are not supported, use null instead");
    default:
      return throwUnknown(node, sourceText);
  }
}

function parseTypeName(node: SyntaxNode, parentKey: string, sourceText: string): TStructure {
  const name = textOf(node, sourceText);
  if (name === "string") {
    return { kind: "primitive", key: parentKey, type: "string" };
  }
  if (name === "number") {
    return { kind: "primitive", key: parentKey, type: "number" };
  }
  if (name === "boolean") {
    return { kind: "primitive", key: parentKey, type: "boolean" };
  }
  const keywordKind = TS_KEYWORDS[name];
  if (keywordKind) {
    return throwUnknown(node, sourceText, keywordKind);
  }
  return { kind: "ref", key: parentKey, ref: name, params: [] };
}

function parseParameterizedType(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  const base = typeChild(node);
  if (!base) {
    throw new Error("Generic type must have a base type");
  }
  const refName =
    base.type.name === "TypeName" || base.type.name === "IndexedType"
      ? textOf(base, sourceText)
      : null;
  if (refName === null) {
    throw new Error(
      `Only identifiers and qualified names are supported for now, received: ${base.type.name}`,
    );
  }
  const argsList = childByName(node, "TypeArgList");
  const paramNodes = argsList
    ? children(argsList).filter(
        (c) => c.type.name !== "<" && c.type.name !== ">" && c.type.name !== ",",
      )
    : [];

  if (refName === "Array") {
    if (paramNodes.length !== 1) {
      throw new Error(`Array<T> must have exactly one type argument, got ${paramNodes.length}`);
    }
    return {
      kind: "array",
      key: parentKey,
      items: parseNode(commentsMap, paramNodes[0], `${parentKey}.items`, sourceText),
    };
  }

  const params = paramNodes.map((param, index) =>
    parseNode(commentsMap, param, `${parentKey}.params.${index}`, sourceText),
  );
  return { kind: "ref", key: parentKey, ref: refName, params };
}

function parseIndexedType(node: SyntaxNode, parentKey: string, sourceText: string): TStructure {
  if (hasChild(node, "[")) {
    return throwUnknown(node, sourceText, "IndexedAccessType");
  }
  return {
    kind: "ref",
    key: parentKey,
    ref: textOf(node, sourceText),
    params: [],
  };
}

function parseArrayType(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  return {
    kind: "array",
    key: parentKey,
    items: parseNode(commentsMap, requiredType(node, "element"), `${parentKey}.items`, sourceText),
  };
}

function parseUnionType(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  const all = children(node).filter((n) => n.type.name !== "LogicOp");
  const hasNull = all.some((n) => n.type.name === "NullType");
  const subTypes = hasNull ? all.filter((n) => n.type.name !== "NullType") : all;
  if (hasNull && subTypes.length === 1) {
    return {
      kind: "nullable",
      key: parentKey,
      type: parseNode(commentsMap, subTypes[0], `${parentKey}.type`, sourceText),
    };
  }
  const types: TStructure[] = subTypes.map((typeNode, i) =>
    parseNode(commentsMap, typeNode, `${parentKey}.${i}`, sourceText),
  );
  const union: TStructureUnion = { kind: "union", key: parentKey, types };
  return hasNull ? { kind: "nullable", key: parentKey, type: union } : union;
}

function parseLiteralType(node: SyntaxNode, parentKey: string, sourceText: string): TStructure {
  const raw = textOf(node, sourceText).trim();
  if (raw === "true") {
    return { kind: "literal", key: parentKey, type: true };
  }
  if (raw === "false") {
    return { kind: "literal", key: parentKey, type: false };
  }
  const q = raw[0];
  if (q === '"' || q === "'") {
    return { kind: "literal", key: parentKey, type: unquote(raw) };
  }
  if (/^[+-]?\d/.test(raw)) {
    return {
      kind: "literal",
      key: parentKey,
      type: Number(raw.replaceAll("_", "")),
    };
  }
  throw new Error(`Unsupported literal type: ${raw}`);
}

function parseObjectType(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  return {
    kind: "object",
    key: parentKey,
    properties: parseMembers(commentsMap, node, parentKey, sourceText, false),
  };
}

function parseMembers(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
  interfaceContext: boolean,
): TStructureObjectProperty[] {
  const properties: TStructureObjectProperty[] = [];
  for (const member of children(node)) {
    const name = member.type.name;
    if (name === "PropertyType") {
      properties.push(parsePropertyType(commentsMap, member, parentKey, sourceText));
    } else if (name === "MethodType") {
      if (interfaceContext) {
        throw new Error(
          "Methods are not supported yet, please use `property: () => void;` instead.",
        );
      }
    } else if (name === "IndexSignature") {
      if (hasChild(member, "in")) {
        return throwUnknown(member, sourceText, "MappedType");
      }
    } else if (name !== "{" && name !== "}" && name !== ";" && name !== ",") {
      return throwUnknown(member, sourceText);
    }
  }
  return properties;
}

function parsePropertyType(
  commentsMap: CommentsMap,
  member: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructureObjectProperty {
  const annotation = childByName(member, "TypeAnnotation");
  if (!annotation) {
    throw new Error(`Property must have a type annotation`);
  }
  const valueNode = requiredType(annotation, "property");
  const keyNode = children(member).find(
    (n) =>
      n.type.name !== "TypeAnnotation" && n.type.name !== "Optional" && n.type.name !== "readonly",
  );
  if (!keyNode || keyNode.type.isError) {
    throwUnknown(keyNode ?? member, sourceText);
  }
  const propName =
    keyNode.type.name === "String"
      ? unquote(textOf(keyNode, sourceText))
      : textOf(keyNode, sourceText);
  const propKey = `${parentKey}.${propName}`;
  const parsedComment = parseEndpointComment(commentsMap.get(member.from), propKey);
  const structure = parseNode(commentsMap, valueNode, propKey, sourceText);
  if (structure.kind === "function" && parsedComment.endpointType !== undefined) {
    structure.type = parsedComment.endpointType;
  }
  const property: TStructureObjectProperty = {
    name: propName,
    structure,
    optional: hasChild(member, "Optional"),
    comment: parsedComment.comment,
  };
  if (parsedComment.endpointType !== undefined && structure.kind !== "function") {
    property.endpointType = parsedComment.endpointType;
  }
  return property;
}

function parseEndpointComment(
  comment: string | undefined,
  propKey: string,
): { comment: string | undefined; endpointType: ApiEndpointType | undefined } {
  if (comment === undefined) {
    return { comment: undefined, endpointType: undefined };
  }
  const lines = comment.split("\n");
  let endpointType: ApiEndpointType | undefined;
  let found = false;
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("@endpoint")) {
      kept.push(line);
      continue;
    }
    if (!/^@endpoint(?:\s|$)/.test(trimmed)) {
      kept.push(line);
      continue;
    }
    found = true;
    const rest = trimmed.slice("@endpoint".length).trim();
    if (rest !== "query" && rest !== "mutation" && rest !== "stream") {
      throw new Error(
        `Invalid @endpoint tag on property "${propKey}": expected "query", "mutation" or "stream"${
          rest === "" ? "" : `, received ${JSON.stringify(rest)}`
        }`,
      );
    }
    if (endpointType !== undefined && endpointType !== rest) {
      throw new Error(
        `Conflicting @endpoint tags on property "${propKey}": "${endpointType}" and "${rest}"`,
      );
    }
    endpointType = rest;
  }
  if (!found) {
    return { comment, endpointType: undefined };
  }
  const stripped = kept
    .join("\n")
    .replace(/^\n+|\n+$/g, "")
    .trim();
  return { comment: stripped === "" ? undefined : stripped, endpointType };
}

function parseEntryComment(
  comment: string | undefined,
  typeKey: string,
): { comment: string | undefined; isEntry: boolean } {
  if (comment === undefined) {
    return { comment: undefined, isEntry: false };
  }
  const lines = comment.split("\n");
  let isEntry = false;
  let found = false;
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("@entry")) {
      kept.push(line);
      continue;
    }
    if (!/^@entry(?:\s|$)/.test(trimmed)) {
      kept.push(line);
      continue;
    }
    found = true;
    const rest = trimmed.slice("@entry".length).trim();
    if (rest !== "") {
      throw new Error(
        `Invalid @entry tag on type "${typeKey}": expected no arguments, received ${JSON.stringify(rest)}`,
      );
    }
    isEntry = true;
  }
  if (!found) {
    return { comment, isEntry: false };
  }
  const stripped = kept
    .join("\n")
    .replace(/^\n+|\n+$/g, "")
    .trim();
  return { comment: stripped === "" ? undefined : stripped, isEntry };
}

function parseFunctionSignature(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructure {
  const argsKey = `${parentKey}.arguments`;
  const argumentsStruct: TStructureArguments = {
    kind: "arguments",
    key: argsKey,
    arguments: [],
  };
  const paramList = childByName(node, "ParamList");
  if (paramList) {
    let param: {
      name: string;
      optional: boolean;
      type: SyntaxNode | null;
      node: SyntaxNode;
    } | null = null;
    for (const part of children(paramList)) {
      const name = part.type.name;
      if (name === "VariableDefinition") {
        if (param) {
          argumentsStruct.arguments.push(flushParam(commentsMap, param, argsKey, sourceText));
        }
        param = {
          name: textOf(part, sourceText),
          optional: false,
          type: null,
          node: part,
        };
      } else if (name === "Optional") {
        if (param) param.optional = true;
      } else if (name === "TypeAnnotation") {
        if (param) param.type = requiredType(part, "parameter");
      } else if (name !== "," && name !== "(" && name !== ")" && name !== "...") {
        throw new Error(`Unsupported function parameter: ${textOf(part, sourceText)}`);
      }
    }
    if (param) {
      argumentsStruct.arguments.push(flushParam(commentsMap, param, argsKey, sourceText));
    }
  }
  const returnsNode = children(node).find(
    (n) => n.type.name !== "ParamList" && n.type.name !== "Arrow",
  );
  if (!returnsNode) {
    throw new Error("Function type must have a return type");
  }
  return {
    kind: "function",
    key: parentKey,
    type: "query",
    arguments: argumentsStruct,
    returns: parseNode(commentsMap, returnsNode, `${parentKey}.returns`, sourceText),
  };
}

function flushParam(
  commentsMap: CommentsMap,
  param: {
    name: string;
    optional: boolean;
    type: SyntaxNode | null;
    node: SyntaxNode;
  },
  argsKey: string,
  sourceText: string,
): TStructureArgumentItem {
  const type = param.type;
  if (!type) {
    throw new Error(`Parameter "${param.name}" must have a type annotation`);
  }
  const argKey = `${argsKey}.${param.name}`;
  return {
    name: param.name,
    structure: parseNode(commentsMap, type, argKey, sourceText) as TFunctionArgumentStructure,
    optional: param.optional,
    comment: commentsMap.get(param.node.from),
  };
}

function parseTypeParameters(node: SyntaxNode, sourceText: string): string[] {
  const paramList = childByName(node, "TypeParamList");
  if (!paramList) {
    return [];
  }
  if (hasChild(paramList, "Equals")) {
    throw new Error("Type parameters with default values are not supported yet.");
  }
  return children(paramList)
    .filter((param) => param.type.name === "TypeDefinition")
    .map((param) => textOf(param, sourceText));
}

function parseTypeAliasDeclaration(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructureAlias {
  const nameNode = childByName(node, "TypeDefinition");
  if (!nameNode) {
    throw new Error("Type alias must have a name");
  }
  const name = textOf(nameNode, sourceText);
  const key = `${parentKey}.${name}`;
  const valueNode = typeChild(node);
  if (!valueNode) {
    throw new Error("Type alias must have a type");
  }
  return {
    kind: "alias",
    key,
    name,
    type: parseNode(commentsMap, valueNode, `${key}.type`, sourceText),
    parameters: parseTypeParameters(node, sourceText),
    comment: commentsMap.get(node.from),
  };
}

function parseInterfaceDeclaration(
  commentsMap: CommentsMap,
  node: SyntaxNode,
  parentKey: string,
  sourceText: string,
): TStructureInterface {
  const nameNode = childByName(node, "TypeDefinition");
  if (!nameNode) {
    throw new Error("Interface must have a name");
  }
  const name = textOf(nameNode, sourceText);
  const key = `${parentKey}.${name}`;
  const properties: TStructureObjectProperty[] = [];
  const body = childByName(node, "ObjectType");
  if (body) {
    properties.push(...parseMembers(commentsMap, body, key, sourceText, true));
  }
  return {
    kind: "interface",
    key,
    name,
    properties,
    parameters: parseTypeParameters(node, sourceText),
    comment: commentsMap.get(node.from),
  };
}
