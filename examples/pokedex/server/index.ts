import { createServer, type Server } from "node:http";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { createEngine, handleTgp } from "../../../src/index.ts";
import { graph } from "./graph.ts";
import { resolvers } from "./resolvers.ts";

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers,
});

export function handler(request: Request): Promise<Response> {
  return handleTgp(engine, request, { basePath: "/api" });
}

export interface TPokedexServer {
  server: Server;
  port: number;
  shutdown: () => Promise<void>;
}

export function startServer(port = 8000): TPokedexServer {
  const server = createServer(async (req, res) => {
    try {
      const request = new Request(
        new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`),
        {
          method: req.method,
          headers: req.headers as HeadersInit,
          body:
            req.method === "GET" || req.method === "HEAD"
              ? undefined
              : (req as unknown as BodyInit),
          duplex: "half",
        } as RequestInit,
      );
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        await response.body.pipeTo(Writable.toWeb(res));
      } else {
        res.end();
      }
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end(String(error));
    }
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`Pokedex API ready at http://localhost:${port}/api`);
  });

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
