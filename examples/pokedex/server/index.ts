/**
 * The pokedex server.
 *
 * It builds the engine (see `graph.ts`, `resolvers.ts`, `database.ts`) and
 * serves the API with the standard preset: `handleStandard` serves discovery
 * on `GET /api` and delegates `/api/*` to the web transport for GET queries,
 * POST mutations and SSE streams. The derived default `"web"` codec encodes
 * and decodes every value with the strict standard zenjson custom types.
 */
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createEngine } from "../../../src/server/mod.ts";
import { handleStandard } from "../../../src/standard/server.ts";
import { graph } from "./graph.ts";
import { resolvers } from "./resolvers.ts";

const engine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers,
});

/**
 * Handle any request targeting `/api` or `/api/*`. `handleStandard` serves
 * the protocol v2 discovery document on `GET /api`; every other request is
 * delegated to the web transport, which picks the right behaviour from the
 * request: the endpoint path travels in the URL, the args come from the JsonURL
 * query string (GET) or the JSON body (POST), and streams are selected by
 * `Accept: text/event-stream` — all decoded with the derived standard codec.
 */
export async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
    return new Response("Not found", { status: 404 });
  }
  return await handleStandard(engine, request, { basePath: "/api" });
}

export interface TPokedexServer {
  server: Server;
  port: number;
  shutdown: () => Promise<void>;
}

/**
 * Serve the pokedex API on a real HTTP server (`node:http`), adapting
 * IncomingMessage/ServerResponse to the Web-standard handler shape and piping
 * response bodies so SSE streams stay live.
 */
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
              : (Readable.toWeb(req) as unknown as BodyInit),
          duplex: "half",
        } as RequestInit,
      );
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) {
        await pipeline(
          Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream),
          res,
        );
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

  server.listen(port, () => {
    const address = server.address() as AddressInfo | null;
    const hostname = address ? address.address : "localhost";
    console.log(`Pokedex API ready at http://${hostname}:${port}/api`);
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

// Run the server on its own: `pnpm example:pokedex:server`
const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  startServer();
}
