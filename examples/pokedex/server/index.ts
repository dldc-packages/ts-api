import { serve } from "@hono/node-server";
import { Hono } from "hono";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";
import { createEngine, handleTgp } from "../../../src/index.ts";
import { graph } from "./graph.ts";
import { resolvers } from "./resolvers.ts";

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers,
});

export const app = new Hono();

app.all("/api/*", (context) => handleTgp(engine, context.req.raw, { basePath: "/api" }));

export interface TPokedexServer {
  server: Server;
  port: number;
  shutdown: () => Promise<void>;
}

export function startServer(port = 8000): TPokedexServer {
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
    console.log(`Pokedex API ready at http://localhost:${info.port}/api`);
  }) as Server;

  return {
    server,
    port,
    shutdown: () =>
      new Promise<void>((resolveShutdown) => {
        server.closeAllConnections();
        server.close(() => resolveShutdown());
      }),
  };
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  startServer();
}
