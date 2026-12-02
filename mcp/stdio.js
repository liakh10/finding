#!/usr/bin/env node
// Finding of Fact MCP server over stdio (newline-delimited JSON-RPC).
//   FINDING_API=https://<site> node mcp/stdio.js   reads a deployed /v1
//   (no FINDING_API)                              runs the /v1 router in-process over FINDING_STATE (api/v1/_source.js)
// state_case returns the transactions to sign; with FINDING_KEYPAIR=<path to a local keypair file> and FINDING_RPC it signs and sends.
import readline from "node:readline";
import { handlePayload, httpBackend, localBackend, configFromEnv } from "./core.js";

const config = configFromEnv(process.env);
const backend = process.env.FINDING_API
  ? httpBackend(process.env.FINDING_API, config)
  : await localBackend(await (await import("../api/v1/_source.js")).sourceFromEnv(process.env), config);

const write = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending = 0;
let closing = false;
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    return;
  }
  pending++;
  try {
    const out = await handlePayload(msg, backend);
    if (out) write(out);
  } finally {
    pending--;
    if (closing && pending === 0) process.exit(0);
  }
});
rl.on("close", () => {
  closing = true;
  if (pending === 0) process.exit(0);
});
