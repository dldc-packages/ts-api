/**
 * Run the whole pokedex example end-to-end: boot the standard preset server on
 * port 8000, let the discovery client connect over HTTP, then stop.
 *
 *   pnpm example:pokedex
 */
import { main } from "./client/index.ts";
import { startServer } from "./server/index.ts";

const PORT = 8000;

const server = startServer(PORT);
try {
  await main(`http://127.0.0.1:${PORT}/api`);
} finally {
  await server.shutdown();
}

console.log("Server closed.");
