#!/usr/bin/env node
/* The two ways a clerk ends a seat it cannot answer (LOCAL ONLY), on program 7b65980 (R2-02/R3-01/R3-04, audit2 A2-08):
   A. nothing was ever sealed under the seat's commit (the notary refuses every call: a lab template naming a model the lab gateway's
      budget guard does not allow, 403 before sealing) → after three refused calls the daemon sends release_seat (no receipt): the seat
      is handed back, no penalty, the salt public, the Take can never post.
   B. a sealed 200 the program cannot read (a lab template that cuts Claude Haiku 5.5 off at 8 output tokens) → the daemon never calls
      again (A2-08) and does NOT release (R3-01 would slash a release made while holding a sealed answer without an upstream error):
      the seat is left and the tally charges the silent taker max(miss_bps of its bond, the seat fee).
   The crank daemon sends assign and tally. One Haiku call in all. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Court, sleep } from './court.mjs';
import { Clerk } from '../../lib/daemon.mjs';
import { Crank } from '../../lib/crank.mjs';
import { KeyVault } from '../../lib/vault.mjs';
import { buildTemplate } from '../../lib/template.mjs';
import * as tx from '../../lib/txs.mjs';

const run = process.env.FOF_CLERK_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-clerk/run';
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const NOTARY = process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951';
const t0 = Date.now();
const report = { steps: [] };
const big = v => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x)));
const step = (name, data = {}) => { report.steps.push({ name, ...big(data) }); process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(big(data))}\n`); };
const until = async (what, f, ms = 240_000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`); await sleep(700); } };

const court = new Court({ run, rpc: RPC });
const fc = court.fc;
let clerk, crank;
try {
  const spec = JSON.parse(fs.readFileSync(new URL('../../../templates/specs.json', import.meta.url), 'utf8')).find(t => t.id === 'anthropic-messages-claude-haiku-5-5');
  const refused = buildTemplate({ ...spec, id: 'lab-refused-model', status: 'lab', model: 'claude-haiku-5-5-lab-refused', body: { ...spec.body, model: 'claude-haiku-5-5-lab-refused' } });
  const cut = buildTemplate({ ...spec, id: 'lab-anthropic-messages-cut-8', status: 'lab', max_tokens: 8, body: { ...spec.body, max_tokens: 8 } });
  await court.setup({ templates: [refused], benchId: 7, minSeats: 1, name: 'Lab Refused Bench' });
  await court.setup({ templates: [cut], benchId: 6, minSeats: 1, name: 'Lab Cut Bench' });
  const kp = court.key('clerk'); await court.fund(kp, 20);
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from(fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim()));
  clerk = new Clerk({ rpc: RPC, signer: kp, vault, notary: NOTARY, dataDir: path.join(run, `release-clerk-${Date.now()}`), healthPort: 0, takeGap: 2, postGap: 16, lateTake: 24, pollMs: 800, retryMs: 300, log: m => step('clerk', { m }) });
  clerk.templates.push(refused, cut);
  await tx.register(clerk, { bond: 100_000_000n, providers: [1] });
  assert.deepEqual(await court.roll(1), [kp.publicKey.toBase58()], 'the only clerk on the roll');
  const crankKey = court.key(`crank-r-${Date.now()}`); await court.fund(crankKey, 5);
  crank = new Crank({ rpc: RPC, signer: crankKey, dataDir: path.join(run, `release-crank-${Date.now()}`), pollMs: 700, lateTake: 24, log: m => step('crank', { m }) });
  await clerk.start(); await crank.start();
  const asker = court.key('asker'); await court.fund(asker);
  const journalCalls = ck => { const f = clerk.journal.file(ck.toBase58(), 0); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(l => l.includes('"kind":"call"')).length : 0; };
  const ask = async bench => { court.benchId = bench; const a = await court.ask({ asker, nonce: BigInt(Date.now()), question: 'Is 17 a prime number?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Divisors of 17 checked: 1 and 17 only.', answerSlots: 400n }); return a.case; };

  // ---- A: refused before sealing, three times → release_seat, no penalty
  const bondA = (await fc.readClerk(kp.publicKey)).bond;
  const caseA = await ask(7);
  step('A asked (a model the lab gateway refuses)', { case: caseA.toBase58() });
  const takeA = fc.pda('take', caseA, Buffer.from([0]), kp.publicKey);
  const tA = await until('the release', async () => { const x = await fc.decoded('Take', takeA).catch(() => null); return x?.released ? x : null; });
  const fA = await until('A tallied by the crank', async () => { const x = await court.finding(caseA); return x && x.status !== 0 ? x : null; }, 180_000);
  const kA = await fc.readClerk(kp.publicKey);
  step('A released by the clerk, tallied by the crank', { take_released: tA.released, salt_public: Buffer.from(tA.salt).some(x => x), calls_refused: journalCalls(caseA), option: fA.option === 255 ? 'none' : fA.option, bond_before: bondA, bond_after: kA.bond, misses: kA.misses });
  assert.equal(kA.bond, bondA, 'no penalty for a released seat'); assert.equal(kA.misses, 0);
  assert.equal(journalCalls(caseA), 3, 'three calls, each refused before sealing');

  // ---- B: an unreadable sealed 200 → one call, no release, the silent taker pays at the tally
  const kB0 = await fc.readClerk(kp.publicKey);
  const caseB = await ask(6);
  step('B asked (Haiku cut at 8 output tokens)', { case: caseB.toBase58() });
  const fB = await until('B tallied by the crank', async () => { const x = await court.finding(caseB); return x && x.status !== 0 ? x : null; }, 240_000);
  const takeB = await fc.decoded('Take', fc.pda('take', caseB, Buffer.from([0]), kp.publicKey));
  const kB = await fc.readClerk(kp.publicKey);
  const job = clerk.status().jobs.find(j => j.seat === `${caseB.toBase58()}:0`);
  const fee = (await fc.readCase(caseB).catch(() => null))?.seats?.[0]?.fee ?? 2_000_000n;
  step('B left by the clerk, tallied by the crank', { job: job?.state, take_released: takeB?.released, calls: journalCalls(caseB), option: fB.option === 255 ? 'none' : fB.option, bond_before: kB0.bond, bond_after: kB.bond, misses: kB.misses });
  assert.equal(journalCalls(caseB), 1, 'one model call: never a second after a sealed 200');
  assert.equal(takeB.released, false, 'not released (R3-01)');
  assert.equal(job?.state, 'gave_up');
  assert.equal(fB.option, 255);
  const charge = kB0.bond - kB.bond;
  const expect = [kB0.bond * 1000n / 10000n, BigInt(fee)].reduce((m, x) => (x > m ? x : m));
  assert.equal(charge, expect, `the silent taker paid max(miss_bps of bond, seat fee) = ${expect}`);
  assert.equal(kB.misses, kB0.misses + 1);
  report.ok = true;
} catch (e) {
  report.ok = false; report.error = String(e.message).slice(0, 800); report.logs = (e.logs || []).slice(-10);
  step('FAILED', { error: report.error, logs: report.logs, clerk: clerk?.status(), crank: crank?.status() });
} finally {
  await clerk?.stop().catch(() => {}); await crank?.stop().catch(() => {});
  report.seconds = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(run, 'release-report.json'), JSON.stringify(big(report), null, 1));
  console.log(`release e2e ${report.ok ? 'GREEN' : 'RED'} in ${report.seconds.toFixed(0)} s`);
  process.exit(report.ok ? 0 : 1);
}
