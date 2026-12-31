import type { ApiEndpointType } from "typed-graph-protocol/discovery";
import type { TBuiltinGetSchema } from "./builtins.ts";

export interface TStructureObjectProperty {
  name: string;
  structure: TStructure;
  optional: boolean;
  comment?: string;
  endpointType?: ApiEndpointType;
}

export interface TStructureInterface {
  kind: "interface";
  key: string;
  name: string;
  properties: TStructureObjectProperty[];
  parameters: string[];
  comment?: string;
}

export interface TStructureAlias {
  kind: "alias";
  key: string;
  name: string;
  parameters: string[];
  type: TStructure;
  comment?: string;
}

export type TTopLevelStructure = TStructureInterface | TStructureAlias;

export interface TStructureObject {
  kind: "object";
  key: string;
  properties: TStructureObjectProperty[];
}

export interface TStructureRef {
  kind: "ref";
  key: string;
  ref: string;
  params: TStructure[];
}

export interface TStructureUnion {
  kind: "union";
  key: string;
  types: TStructure[];
}

export interface TStructureLiteral {
  kind: "literal";
  key: string;
  type: string | number | boolean | null;
}

export interface TStructurePrimitive {
  kind: "primitive";
  key: string;
  type: "string" | "number" | "boolean";
}

export interface TStructureArray {
  kind: "array";
  key: string;
  items: TStructure;
}

export interface TStructureNullable {
  kind: "nullable";
  key: string;
  type: TStructure;
}

export type TFunctionArgumentStructure =
  | TStructureObject
  | TStructureRef
  | TStructureUnion
  | TStructurePrimitive
  | TStructureArray
  | TStructureLiteral
  | TStructureNullable;

export interface TStructureArguments {
  kind: "arguments";
  key: string;
  arguments: TStructureArgumentItem[];
}

export interface TStructureArgumentItem {
  name: string;
  structure: TFunctionArgumentStructure;
  optional: boolean;
  comment?: string;
}

export interface TStructureFunction {
  kind: "function";
  key: string;
  type: ApiEndpointType;
  arguments: TStructureArguments;
  returns: TStructure;
}

export type TStructureRootMode = "graph" | "builtins";

export type TRootStructure = {
  kind: "root";
  key: string;
  types: TTopLevelStructure[];
  entries: string[];
  builtins: TBuiltinStructure[];
  mode: TStructureRootMode;
};

export interface TBuiltinStructure {
  kind: "builtin";
  key: string;
  name: string;
  getSchema: TBuiltinGetSchema;
}

export type TStructure =
  | TStructureObject
  | TStructureRef
  | TStructureUnion
  | TStructureFunction
  | TStructurePrimitive
  | TStructureArray
  | TStructureLiteral
  | TStructureNullable
  | TStructureInterface
  | TStructureAlias
  | TBuiltinStructure;

export type TAllStructure = TStructure | TRootStructure | TStructureArguments;

export type TStructureKind = TAllStructure["kind"];
