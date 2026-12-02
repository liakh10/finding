// A small, dependency-free MCP server core (JSON-RPC 2.0). Transports call handlePayload() and write what it returns.
import { TOOLS, callTool, ToolError } from "./tools.js";

export const SERVER_INFO = { name: "finding", title: "Finding of Fact", version: "0.1.0" };
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const INSTRUCTIONS =
  "Finding of Fact is an on-chain bench of AI models on Solana. A case is a question, 2 to 6 options, an optional record of evidence, " +
  "a bench of named models and a standard of proof. Each seat's answer is sealed by an Apostille notary and re-checked by the program " +
  "word for word; the Finding is what these models answered on this record, never the truth. When you would assert a contested fact " +
  "that a program or a person will act on, state a case (state_case) or cite an existing finding (get_finding, explain_finding) with " +
  "its link instead of asserting it yourself. Always say the grade (sealed A, sealed B, attested) and whether the finding is provisional " +
  "or final. Use verify_finding to re-check a finding from its receipts without trusting this server.";

const err = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
const ok = (id, result) => ({ jsonrpc: "2.0", id, result });

/** Tools a backend can serve: the hosted server (no keypair) lists state_case in its prepare-only form. */
export function toolsFor(backend) {
  return TOOLS;
}

export async function handleMessage(msg, backend) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return err(null, -32600, "invalid request");
  const isRequest = typeof msg.method === "string" && msg.id !== undefined && msg.id !== null;
  if (!isRequest) return null;
  const { id, method, params = {} } = msg;
  try {
    switch (method) {
      case "initialize": {
        const asked = params.protocolVersion;
        const protocolVersion = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return ok(id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case "ping":
        return ok(id, {});
      case "tools/list":
        return ok(id, { tools: toolsFor(backend) });
      case "tools/call": {
        if (!toolsFor(backend).some((t) => t.name === params.name)) return err(id, -32602, `unknown tool: ${params.name}`);
        try {
          const r = await callTool(params.name, params.arguments ?? {}, backend);
          return ok(id, { content: [{ type: "text", text: r.text }], structuredContent: r.data, isError: false });
        } catch (e) {
          const message = e instanceof ToolError || e instanceof Error ? e.message : String(e);
          return ok(id, { content: [{ type: "text", text: `Error: ${message}` }], isError: true });
        }
      }
      case "resources/list":
        return ok(id, { resources: [] });
      case "prompts/list":
        return ok(id, { prompts: [] });
      default:
        return err(id, -32601, `method not found: ${method}`);
    }
  } catch {
    return err(id, -32603, "internal error");
  }
}

export const MAX_BATCH = 10;
export async function handlePayload(payload, backend) {
  if (Array.isArray(payload)) {
    if (payload.length === 0) return err(null, -32600, "empty batch");
    if (payload.length > MAX_BATCH) return err(null, -32600, `a batch holds at most ${MAX_BATCH} messages`);
    const out = (await Promise.all(payload.map((m) => handleMessage(m, backend)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleMessage(payload, backend);
}

/** Config from env. A keypair path is only read when state_case signs; the key is never logged or returned. */
export function configFromEnv(env = process.env) {
  return {
    site: env.FINDING_SITE || null,
    keypair: env.FINDING_KEYPAIR || null,
    rpc: env.FINDING_RPC || null,
    wallet: env.FINDING_WALLET || null,
  };
}

async function asJson(res) {
  const text = await res.text();
  try {
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status: res.status, body: null };
  }
}

/** A backend over a deployed /v1 (HTTP). */
export function httpBackend(apiBase, config = {}, f = fetch) {
  const base = apiBase.replace(/\/+$/, "").replace(/\/v1$/, "");
  return {
    config,
    async get(path, query = {}) {
      const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();
      return asJson(await f(`${base}/v1/${path}${qs ? `?${qs}` : ""}`, { headers: { accept: "application/json" } }));
    },
    async post(path, body, headers = {}) {
      return asJson(await f(`${base}/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    },
  };
}

/** A backend over the /v1 router in-process. */
export async function localBackend(source, config = {}, env = process.env) {
  const { handleV1 } = await import("../api/v1/_core.js");
  const run = async (method, path, query, body, headers) => {
    const r = await handleV1({ method, path: `/v1/${path}`, query, body, headers, source, env, ip: "mcp-local" });
    return { status: r.status, body: r.body ? JSON.parse(r.body) : null };
  };
  return { config, get: (p, q = {}) => run("GET", p, q), post: (p, b, h = {}) => run("POST", p, {}, b, h) };
}
