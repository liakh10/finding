// The read side against the local stack: a case answered on the devx validator, the verifier's indexer run once over the chain
// (state in the devx scratch), then /v1 and the MCP tools over that state, and the SDK re-verifying the finding from the bundle.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import * as sdk from "../../sdk/dist/index.js";
import { setup, runCase, RPC_URL } from "../local/stack.mjs";
import { handleV1, setRate } from "../../api/v1/_core.js";
import { fileSource } from "../../api/v1/_source.js";
import { handlePayload, localBackend } from "../../mcp/core.js";

const RPC = process.env.FINDING_LOCAL_RPC;
const t = RPC ? test : test.skip;
const ROOT = new URL("../..", import.meta.url).pathname;
const DIR = path.join(process.env.FINDING_DEVX_SCRATCH || "/Users/artem/Desktop/sol/scratchpad/finding-devx", `state-${process.pid}`);
setRate({ read: { perMinute: 1e6, burst: 1e6 }, write: { perMinute: 1e6, burst: 1e6 } });

t("indexer → /v1 → MCP → SDK verify, on a case answered on the local chain", async () => {
  const rpc = sdk.httpRpc(RPC_URL);
  const ctx = await setup(rpc);
  const r = await runCase(rpc, ctx, { text: { question: "Did the courier deliver before noon per the log?", options: ["Yes", "No", "Undeterminable from the record"], record: "Courier log: delivered 11:40, signed.\n\tok" }, votes: [0, 0, 2] });
  assert.equal(r.finding.option, 0);
  fs.mkdirSync(DIR, { recursive: true });
  const stateFile = path.join(DIR, "state.json");
  await new Promise((res, rej) => execFile(process.execPath, [path.join(ROOT, "indexer/bin/indexer.mjs"), "--rpc", RPC_URL, "--state", stateFile, "--once"], (e, so, se) => (e ? rej(new Error(se || e.message)) : res(so))));
  const source = fileSource(stateFile);
  const env = { FINDING_PROGRAM_ID: sdk.programId() };
  const get = async (p) => {
    const x = await handleV1({ method: "GET", path: p, query: {}, source, env, ip: "stack" });
    return { status: x.status, json: JSON.parse(x.body) };
  };
  const st = await get("/v1/status");
  assert.equal(st.json.chain_match, true, JSON.stringify(st.json.mismatches));
  const stats = await get("/v1/stats");
  assert.ok(stats.json.seats.attested >= 3);
  const c = await get(`/v1/cases/${r.case}`);
  assert.equal(c.status, 200);
  assert.equal(c.json.question, "Did the courier deliver before noon per the log?");
  assert.deepEqual(c.json.seats.map((s) => s.option), ["A", "A", "C"]);
  assert.ok(c.json.seats.every((s) => s.grade === "attested"));
  const f = await get(`/v1/findings/${r.case}`);
  assert.equal(f.json.option, "A");
  assert.equal(f.json.status, "final");
  assert.equal(f.json.lowest_grade, "attested");
  const docket = await get("/v1/cases");
  assert.ok(docket.json.cases.some((x) => x.case === r.case && x.option === "A"));
  const b = await get(`/v1/findings/${r.case}/bundle`);
  assert.equal((await sdk.verifyFinding(b.json)).ok, false, "attested seats are refused by default (FF-10)");
  const v = await sdk.verifyFinding(b.json, { allowAttested: true });
  assert.equal(v.ok, true, JSON.stringify(v.checks.concat(v.seats.flatMap((s) => s.checks)).filter((x) => !x.ok)));
  assert.equal(v.letter, "A");
  // MCP over the same state
  const backend = await localBackend(source, {}, env);
  const call = async (name, extra = {}) => (await handlePayload({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { case: r.case, ...extra } } }, backend)).result;
  assert.equal((await call("get_finding")).isError, true, "attested refused by default");
  assert.match((await call("get_finding", { allow_attested: true })).content[0].text, /Finding: A \(Yes\) · standard clear · final · lowest grade attested/);
  assert.match((await call("explain_finding")).content[0].text, /Seat 2 · anthropic claude-haiku-5-5 · C · attested/);
  assert.match((await call("verify_finding")).content[0].text, /^Verification FAILED/);
  assert.match((await call("verify_finding", { allow_attested: true })).content[0].text, /^Verified locally/);
  fs.rmSync(DIR, { recursive: true, force: true });
});
