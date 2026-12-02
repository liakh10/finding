import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { serveV1 } from "../../api/v1/_http.js";
import { memorySource } from "../../api/v1/_source.js";
import { fixtureState } from "../../api/v1/_fixture.js";
import { setRate } from "../../api/v1/_core.js";

const fx = await fixtureState();
const [A, S] = fx.cases;
setRate({ read: { perMinute: 1e6, burst: 1e6 }, write: { perMinute: 1e6, burst: 1e6 } });
const srv = http.createServer((req, res) => serveV1(req, res, memorySource(fx), undefined, { FINDING_PROGRAM_ID: fx.program_id, FINDING_DOMAIN: fx.domain })).listen(0, "127.0.0.1");
await new Promise((r) => srv.once("listening", r));
const api = `http://127.0.0.1:${srv.address().port}`;
const BIN = new URL("../finding.js", import.meta.url).pathname;
const run = (...args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { env: { ...process.env, FINDING_API: api, FINDING_RPC: "" } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));
test.after(() => srv.close());

test("help and unknown commands", async () => {
  assert.match((await run("help")).stdout, /never a statement of truth/);
  assert.equal((await run("nope")).code, 2);
});

test("get, case, docket, stats", async () => {
  assert.match((await run("get", A)).stdout, /^A · Yes\n  standard clear · provisional/);
  const c = await run("case", A);
  assert.match(c.stdout, /seat 0 · anthropic claude-haiku-5-5 · A · sealed B/);
  assert.match(c.stdout, /"The record says "paid in full" on the invoice\."/);
  assert.match((await run("docket")).stdout, /provisional A  AAB  Did the buyer/);
  assert.match((await run("stats")).stdout, /SOL paid to clerks 0\.036/);
  assert.equal(JSON.parse((await run("get", A, "--json")).stdout).option, "A");
});

test("verify from the API and from a bundle file; a tampered file fails with exit 3", async () => {
  const v = await run("verify", A);
  assert.equal(v.code, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /^VERIFIED · case/);
  const b = await (await fetch(`${api}/v1/findings/${A}/bundle`)).json();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finding-cli-"));
  const f = path.join(dir, "b.json");
  fs.writeFileSync(f, JSON.stringify(b));
  assert.equal((await run("verify", f)).code, 0);
  b.text.record += " ";
  fs.writeFileSync(f, JSON.stringify(b));
  const bad = await run("verify", f);
  assert.equal(bad.code, 3);
  assert.match(bad.stdout, /FAILED/);
  fs.rmSync(dir, { recursive: true });
});

test("ask validates the case before anything else", async () => {
  const r = await run("ask", "--question", "q", "--option", "only one");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /options: 2\.\.6/);
});
