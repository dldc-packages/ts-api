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
