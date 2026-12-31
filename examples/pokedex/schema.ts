/**
 * The pokedex schema.
 *
 * Each endpoint declares its TGP kind with a JSDoc `@endpoint` tag and maps
 * directly to its declared result (or streamed item) type. `tgpBuiltins`
 * registers `Date`, `BigInt`, `URL`, `RegExp` and the eight `Temporal.*`
 * builtins; the `"web"` codec carries `caughtAt` and other rich values.
 */

export type PokemonType = "electric" | "fire" | "grass" | "water" | "normal";

export interface Pokemon {
  id: string;
  name: string;
  types: PokemonType[];
  /** When the pokemon was caught — a real `Date` on both sides, thanks to the codec. */
  caughtAt: Date;
  shiny: boolean;
}

export interface ListPokemonParams {
  search?: string;
  types?: PokemonType[];
  /** Only pokemon caught after this `Date` (also transported with the codec). */
  since?: Date;
}

export interface PokedexNamespace {
  /**
   * Lists pokemon, optionally filtered.
   * @endpoint query
   */
  list: (params?: ListPokemonParams) => Pokemon[];
  /** @endpoint query */
  byId: (id: string) => Pokemon | null;
  /** @endpoint mutation */
  catch: (name: string, shiny?: boolean) => Pokemon;
  /** @endpoint mutation */
  release: (id: string) => Pokemon | null;
  /**
   * Emits every matching pokemon one by one, as a live stream.
   * @endpoint stream
   */
  search: (name: string) => Pokemon;
}

/** @entry */
export interface Graph {
  pokedex: PokedexNamespace;
}
