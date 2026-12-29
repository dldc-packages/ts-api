import type { TQueryRequest } from "../../src/core/client/mod.ts";
import { createEngine } from "../../src/core/server/mod.ts";
import { graph } from "./graph.ts";
import { resolvers } from "./resolvers.ts";

export const graphEngine = createEngine({
  graph,
  entries: ["Graph"],
  resolvers,
});

export async function server(req: TQueryRequest): Promise<any> {
  return await graphEngine.run(req);
}
