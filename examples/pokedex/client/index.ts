/**
 * The pokedex client.
 *
 * It uses the standard preset's static typed client: {@link createClient}
 * passes the known Graph type to `createStandardClient<{ Graph: Graph }>`,
 * which fetches `GET /api` discovery, resolves the advertised `"web"` codec
 * and returns typed methods for every endpoint. `Date` values survive
 * serialization because the resolved strict zenjson codec matches the server's
 * derived default codec.
 */
import type { Pokemon } from "../schema.ts";
import { createClient } from "./api.ts";

export async function main(baseUrl: string): Promise<void> {
  // Fetch discovery, resolve the codec and build the typed Graph client.
  const api = await createClient(baseUrl);

  console.log("Pokedex — standard preset (discovery v2 + zenjson codec)\n");

  console.log(
    `0. Discovery: protocol v${api.discovery.protocolVersion}, codec "${api.discovery.codec}"`,
  );

  console.log("\n1. The dex starts empty");
  let dex = await api.Graph.pokedex.list();
  console.log(`   list() -> ${dex.length} pokemon`);

  console.log("\n2. Catching a few pokemon (mutations)");
  const pikachu = await api.Graph.pokedex.catch("Pikachu");
  const shiny = await api.Graph.pokedex.catch("Bulbasaur", true);
  await api.Graph.pokedex.catch("Squirtle");
  const charmander = await api.Graph.pokedex.catch("Charmander");
  for (const p of [pikachu, shiny, charmander]) {
    console.log(`   ${p.name} (${p.types.join(", ")}) caught at ${p.caughtAt.toISOString()}`);
  }
  console.log("   caughtAt is a real Date on the client:", pikachu.caughtAt instanceof Date);

  console.log("\n3. Listing the whole dex");
  dex = await api.Graph.pokedex.list();
  console.log("  ", dex.map(short).join(", "));

  console.log("\n4. Filtering by type");
  const grass = await api.Graph.pokedex.list({ types: ["grass"] });
  console.log("   grass:", grass.map(short).join(", ") || "none");

  console.log("\n5. Filtering by a caught-after Date (codec for args)");
  const since = new Date(Date.now() - 60_000);
  const recent = await api.Graph.pokedex.list({ since });
  console.log("   caught in the last minute:", recent.map(short).join(", "));

  console.log("\n6. byId");
  const found = await api.Graph.pokedex.byId(pikachu.id);
  console.log("   ", found?.name);

  console.log("\n7. Releasing the shiny one");
  const released = await api.Graph.pokedex.release(shiny.id);
  console.log("   released:", released?.name ?? "<already gone>");

  console.log("\n8. Streaming a radar scan (SSE + codec)");
  for await (const p of api.Graph.pokedex.search("")) {
    console.log(
      `   * found ${p.name} caught ${p.caughtAt.toISOString()} (Date=${
        p.caughtAt instanceof Date
      })`,
    );
  }

  console.log("\nDone.");
}

function short(pokemon: Pokemon): string {
  return `${pokemon.name}${pokemon.shiny ? " ✨" : ""}`;
}
