import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { handlePayload, localBackend } from "../core.js";
import { mcpHttp } from "../http.js";
import { memorySource } from "../../api/v1/_source.js";
import { fixtureState } from "../../api/v1/_fixture.js";

const fx = await fixtureState();
const [A, S] = fx.cases;
const backend = await localBackend(memorySource(fx), { site: "https://example.test", wallet: fx.state.cases[A].asker }, { FINDING_PROGRAM_ID: fx.program_id, FINDING_DOMAIN: fx.domain });
const call = async (name, args) => (await handlePayload({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, backend)).result;

test("initialize and tools/list", async () => {
  const i = await handlePayload({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, backend);
  assert.equal(i.result.protocolVersion, "2025-06-18");
  assert.match(i.result.instructions, /never the truth/);
  const t = await handlePayload({ jsonrpc: "2.0", id: 2, method: "tools/list" }, backend);
  assert.deepEqual(t.result.tools.map((x) => x.name), ["state_case", "get_finding", "list_docket", "my_cases", "explain_finding", "verify_finding"]);
});

test("get_finding, list_docket, my_cases", async () => {
  const f = await call("get_finding", { case: A });
  assert.equal(f.isError, false);
  assert.match(f.content[0].text, /Finding: A \(Yes\) · standard clear · provisional/);
  assert.match(f.content[0].text, /sealed B/);
  const d = await call("list_docket", { limit: 5 });
  assert.equal(d.structuredContent.cases.length, 2);
  const m = await call("my_cases", {});
  assert.equal(m.structuredContent.cases.length, 2);
  const n = await call("get_finding", { case: "11111111111111111111111111111112" });
  assert.equal(n.isError, true);
});

test("explain_finding shows each seat's reasons and the scope", async () => {
  const e = await call("explain_finding", { case: A });
  const t = e.content[0].text;
  assert.match(t, /Seat 0 · anthropic claude-haiku-5-5 · A · sealed B/);
  assert.match(t, /"The record says \\"?paid in full\\"? on the invoice."|paid in full/);
  assert.match(t, /does not prove: which weights/);
  const s = await call("explain_finding", { case: S });
  assert.match(s.content[0].text, /no finding/);
});

test("verify_finding re-checks locally", async () => {
  const v = await call("verify_finding", { case: A });
  assert.match(v.content[0].text, /^Verified locally: 3 seats/);
  assert.equal(v.structuredContent.ok, true);
});

test("state_case validates locally and reports not ready before the IDL", async () => {
  const bad = await call("state_case", { question: "q", options: ["a", "b".repeat(40)] });
  assert.equal(bad.isError, true);
  const r = await call("state_case", { question: "Is it paid?", options: ["Yes", "No"] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /IDL|RPC/);
});

test("JSON-RPC errors: unknown method, unknown tool, notifications, batches", async () => {
  assert.equal((await handlePayload({ jsonrpc: "2.0", id: 1, method: "nope" }, backend)).error.code, -32601);
  assert.equal((await handlePayload({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x" } }, backend)).error.code, -32602);
  assert.equal(await handlePayload({ jsonrpc: "2.0", method: "notifications/initialized" }, backend), null);
  const b = await handlePayload([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: 2, method: "ping" }], backend);
  assert.equal(b.length, 2);
});

test("stdio transport over the fixture state", async () => {
  const p = spawn(process.execPath, [new URL("../stdio.js", import.meta.url).pathname], { env: { ...process.env, FINDING_STATE: "fixture", FINDING_API: "" }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  p.stdout.on("data", (d) => lines.push(...d.toString().split("\n").filter(Boolean)));
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_finding", arguments: { case: A } } }) + "\n");
  p.stdin.end();
  await new Promise((r) => p.on("close", r));
  const out = lines.map((l) => JSON.parse(l));
  assert.equal(out.find((m) => m.id === 2).result.structuredContent.option, "A");
});

test("Streamable HTTP transport", async () => {
  const srv = http.createServer((req, res) => mcpHttp(req, res, backend)).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_docket", arguments: {} } }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).result.structuredContent.cases.length, 2);
    assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/mcp`)).status, 405);
  } finally {
    srv.close();
  }
});
