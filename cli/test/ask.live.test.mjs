// `finding ask` against the local validator with a local test keypair file (deterministic local key, written to the devx scratch
// folder with mode 600 and removed after).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import * as sdk from "../../sdk/dist/index.js";
import { setup, localKey, airdrop, BENCH_ATTESTED } from "../../examples/local/stack.mjs";

const RPC = process.env.FINDING_LOCAL_RPC;
const t = RPC ? test : test.skip;
const BIN = new URL("../finding.js", import.meta.url).pathname;
const run = (...args) => new Promise((resolve) => execFile(process.execPath, [BIN, ...args], { env: { ...process.env, FINDING_RPC: RPC } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));

t("ask states a case with a keypair file; the key never appears in the output", async () => {
  const rpc = sdk.httpRpc(RPC);
  await setup(rpc);
  const k = await localKey("cli asker");
  await airdrop(rpc, k.publicKey, 5);
  const seed = await sdk.sha256(new TextEncoder().encode("finding devx local key: cli asker"));
  const secret = [...seed, ...sdk.decodeBase58(k.publicKey)];
  const dir = process.env.FINDING_DEVX_SCRATCH || "/Users/artem/Desktop/sol/scratchpad/finding-devx";
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `cli-asker-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(secret), { mode: 0o600 });
  try {
    const recordFile = path.join(dir, `record-${process.pid}.txt`);
    fs.writeFileSync(recordFile, "Minutes of the board meeting: the motion carried 5 to 2.\n".repeat(40));
    const r = await run("ask", "--question", "Did the motion carry?", "--option", "Yes", "--option", "No", "--option", "Undeterminable from the record", "--record-file", recordFile, "--bench", String(BENCH_ATTESTED), "--standard", "clear", "--review-slots", "0", "--keypair", file, "--json");
    fs.rmSync(recordFile);
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.ok(out.signatures.length >= 4, "create + record chunks + ask");
    const c = await sdk.readAs(rpc, "Case", out.case);
    assert.equal(c.asker, k.publicKey);
    for (const b of secret.slice(0, 32)) void b;
    assert.ok(!r.stdout.includes(JSON.stringify(secret)) && !r.stderr.includes(JSON.stringify(secret)));
    const bad = await run("ask", "--question", "q", "--option", "a", "--option", "b", "--keypair", file, "--rpc", "http://127.0.0.1:1");
    assert.notEqual(bad.code, 0);
  } finally {
    fs.rmSync(file, { force: true });
  }
});
