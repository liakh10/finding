// Hosted Finding of Fact MCP (Streamable HTTP, stateless) at /mcp. No keypair here: state_case returns the transactions to sign.
import { mcpHttp } from "../mcp/http.js";
import { localBackend } from "../mcp/core.js";
import { sourceFromEnv } from "./v1/_source.js";

let backendP = null;
export default async function handler(req, res) {
  backendP ??= (async () => localBackend(await sourceFromEnv(process.env), { site: process.env.FINDING_SITE || null }))();
  return mcpHttp(req, res, await backendP);
}
