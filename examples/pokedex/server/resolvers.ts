import { fn, streamFn } from "../../../src/index.ts";
import type { Pokemon } from "../schema.ts";
import * as db from "./database.ts";
import { graph } from "./graph.ts";

const listResolver = fn(graph.Graph.pokedex.list, (_ctx, [params]) => {
  return db.listPokemon(params).map(toPokemon);
});

const byIdResolver = fn(graph.Graph.pokedex.byId, (_ctx, [id]) => {
  const pokemon = db.getPokemon(id);
  return pokemon ? toPokemon(pokemon) : null;
});

const catchResolver = fn(graph.Graph.pokedex.catch, (_ctx, [name, shiny = false]) => {
  return toPokemon(db.catchPokemon(name, shiny));
});

const releaseResolver = fn(graph.Graph.pokedex.release, (_ctx, [id]) => {
  const pokemon = db.releasePokemon(id);
  return pokemon ? toPokemon(pokemon) : null;
});

const searchResolver = streamFn(graph.Graph.pokedex.search, (_ctx, [name]) => {
  return (async function* () {
    for (const pokemon of db.listPokemon({ search: name })) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      yield toPokemon(pokemon);
    }
  })();
});

function toPokemon(pokemon: db.DbPokemon): Pokemon {
  return {
    id: pokemon.id,
    name: pokemon.name,
    types: pokemon.types,
    caughtAt: pokemon.caughtAt,
    shiny: pokemon.shiny,
  };
}

export const resolvers = [
  listResolver,
  byIdResolver,
  catchResolver,
  releaseResolver,
  searchResolver,
];
