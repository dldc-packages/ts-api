import type { TBuiltinConfig } from "./builtins.ts";
import type { TBuiltinStructure } from "./structure.types.ts";

export function createBuiltinStructure<T>(
  name: string,
  config: TBuiltinConfig<T>,
): TBuiltinStructure {
  return {
    kind: "builtin",
    key: `builtin.${name}`,
    name,
    getSchema: config.getSchema,
  };
}

/**
 * Validate a final builtin registry: names must be unique.
 */
export function validateBuiltinStructures(structures: readonly TBuiltinStructure[]): void {
  const names = new Set<string>();

  for (const structure of structures) {
    if (names.has(structure.name)) {
      throw new Error(`Duplicate builtin name: ${structure.name}`);
    }
    names.add(structure.name);
  }
}
