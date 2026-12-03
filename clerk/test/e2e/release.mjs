#!/usr/bin/env node
/* release_seat on the local stack (R2-02, audit2 A2-08; LOCAL ONLY). A lab template that cuts Claude Haiku 5.5 off at 8 output tokens:
   the sealed answer is a 200 whose stop reason is max_tokens, so the program cannot read it. The clerk daemon must hand the seat back
   with that receipt (release_seat: no penalty, the salt public, the Take can never post) and never call again; the crank tallies
   when the window ends (no finding) and nobody is charged. One Haiku call. */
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
  const cut = buildTemplate({ ...spec, id: 'lab-anthropic-messages-cut-8', status: 'lab', max_tokens: 8, body: { ...spec.body, max_tokens: 8 } });
  await court.setup({ templates: [cut], benchId: 6, minSeats: 1, name: 'Lab Cut Bench' });
  step('lab template: Haiku cut at 8 output tokens', { template: cut.template_hash.slice(0, 16) });
  for (const f of fs.readdirSync(path.join(run, 'keys')).filter(x => /^(clerk|att\d|attS|cheater-\d+)\.json$/.test(x))) await court.leaveRoll(court.key(f.replace('.json', ''))).catch(() => {});
  const kp = court.key('clerk'); await court.fund(kp, 20);
  await court.waitSlot((await court.slot()) + 3n); // set_cap once per CAP_GAP slots per provider
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from(fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim()));
  clerk = new Clerk({ rpc: RPC, signer: kp, vault, notary: NOTARY, dataDir: path.join(run, `release-clerk-${Date.now()}`), healthPort: 0, takeGap: 2, postGap: 16, lateTake: 24, pollMs: 800, log: m => step('clerk', { m }) });
  clerk.templates.push(cut);
  await tx.register(clerk, { bond: 100_000_000n, providers: [1] });
  const roll = await court.roll(1);
  assert.deepEqual(roll, [kp.publicKey.toBase58()], 'the only clerk on the roll');
  const crankKey = court.key(`crank-r-${Date.now()}`); await court.fund(crankKey, 5);
  crank = new Crank({ rpc: RPC, signer: crankKey, dataDir: path.join(run, `release-crank-${Date.now()}`), pollMs: 700, lateTake: 24, log: m => step('crank', { m }) });
  await clerk.start(); await crank.start();
  const bond0 = (await fc.readClerk(kp.publicKey)).bond;
  const asker = court.key('asker'); await court.fund(asker);
  let a = null;
  for (let i = 0; i < 12 && !a; i++) { // a draw may land on a tombstone of the append-only roll: ask again until the clerk holds the seat
    const x = await court.ask({ asker, nonce: BigInt(Date.now()), question: 'Is 17 a prime number?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Divisors of 17 checked: 1 and 17 only.', answerSlots: 400n });
    const c = await until('the assign by the crank', async () => { const c = await fc.readCase(x.case); return c?.assigned_slot ? c : null; });
    if (String(c.seats[0].drawn[0]) === kp.publicKey.toBase58()) a = x; else step('drawn elsewhere (a tombstone), asking again', { case: x.case.toBase58() });
  }
  assert.ok(a, 'a case whose seat the clerk holds');
  step('asked', { case: a.case.toBase58() });
  const take = fc.pda('take', a.case, Buffer.from([0]), kp.publicKey);
  const bond0Case = bond0;
  const t = await until('the release', async () => { const x = await fc.decoded('Take', take).catch(() => null); return x?.released ? x : null; });
  const sig = clerk.status().jobs.find(j => j.state === 'released');
  step('seat released by the clerk', { take_released: t.released, job: sig });
  const f = await until('the tally by the crank', async () => { const x = await court.finding(a.case); return x && x.status !== 0 ? x : null; }, 180_000);
  const k = await fc.readClerk(kp.publicKey);
  const calls = fs.readFileSync(fs.readdirSync(path.join(clerk.o.dataDir, 'journal')).map(x => path.join(clerk.o.dataDir, 'journal', x))[0], 'utf8').split('\n').filter(l => l.includes('"kind":"call"')).length;
  step('tallied by the crank', { option: f.option === 255 ? 'none' : 'ABCDEF'[f.option], status: f.status, bond_before: bond0, bond_after: k.bond, misses: k.misses, model_calls: calls });
  assert.equal(f.option, 255, 'no finding: the only seat was released');
  assert.equal(k.bond, bond0, 'no penalty for a released seat'); assert.equal(k.misses, 0);
  assert.equal(calls, 1, 'one model call: never a second after a sealed 200');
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
