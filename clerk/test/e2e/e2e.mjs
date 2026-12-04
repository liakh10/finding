#!/usr/bin/env node
/* The clerk's end to end on the local stack (clerk/test/stack/stack.sh start first; LOCAL ONLY):
   court setup (config, the two live-tested templates, a bench of two, roll page 0) → the clerk registers (bond, Anthropic) → the asker
   states a case → assign (crank) → the clerk DAEMON follows the events, takes each seat, calls Claude Haiku 5.5 through the local
   Apostille gateway with salt v2, waits for the batch on the local Apostille program and posts → post_sealed_answer accepted by the
   finding program (Apostille verify by CPI, request rebuilt on chain, letter read) → tally writes the Finding → claim.
   Writes <run>/e2e-report.json; exit 1 on any failed expectation. Two real Haiku calls under the gateway's budget guard. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import web3 from '@solana/web3.js';
import { Court, sleep } from './court.mjs';
import { Clerk } from '../../lib/daemon.mjs';
import { KeyVault } from '../../lib/vault.mjs';
import * as tx from '../../lib/txs.mjs';

const run = process.env.FOF_CLERK_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-clerk/run';
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const NOTARY = process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951';
const t0 = Date.now();
const report = { rpc: RPC, notary: NOTARY, steps: [] };
const step = (name, data = {}) => { report.steps.push({ name, ...data }); process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}\n`); };
const big = v => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x?.type === 'Buffer' ? Buffer.from(x.data).toString('hex') : x)));

const court = new Court({ run, rpc: RPC });
let daemon;
try {
  const s = await court.setup();
  step('court', { program: court.fc.program.toBase58(), templates: s.templates, bench: s.bench, designated_slots: s.config.params.designated_slots });

  // the clerk: its own key, bond, provider capability, then the daemon with the owner's Anthropic key (masked, env deleted)
  const clerkKey = court.key('clerk');
  await court.fund(clerkKey, 20);
  const vault = new KeyVault();
  vault.put('anthropic', Buffer.from(fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim()));
  const dataDir = path.join(run, `clerk-data-${Date.now()}`);
  daemon = new Clerk({ rpc: RPC, signer: clerkKey, vault, notary: NOTARY, dataDir, healthPort: 5952, takeGap: 2, postGap: 16, evidenceGap: 2, lateTake: 24, pollMs: 1000, log: m => step('clerk', { m }) });
  const reg = await tx.register(daemon, { bond: 100_000_000n, providers: [1] });
  const k = await court.fc.readClerk(clerkKey.publicKey);
  assert.equal(k.status, 1); assert.ok(k.caps & 2);
  step('clerk registered', { clerk: clerkKey.publicKey.toBase58(), bond: k.bond, caps: k.caps, sigs: reg.length });
  await daemon.start();

  // a case
  const asker = court.key('asker'), cranker = court.key('cranker');
  await court.fund(asker); await court.fund(cranker);
  const nonce = BigInt(Date.now());
  const a = await court.ask({ asker, nonce, question: 'Did the bounty submission fix the bug described in the record?', options: ['Yes', 'No', 'Undeterminable from the record'],
    record: 'Issue #41: the Login button does nothing on Safari 19.\nSubmission: binds the click handler on pointerup instead of touchend.\nCI log: Safari 19 login test passed (3/3 runs); Chrome and Firefox passed.\nReporter: confirmed fixed on my Safari 19.' });
  step('asked', { case: a.case.toBase58(), sig: a.sig });
  const asg = await court.assign(a.case, cranker);
  const ev = (await court.events(asg)).find(e => e.name === 'SeatsAssigned');
  step('assigned', { clerks: ev?.data.clerks.map(String), designated_until_slot: ev?.data.designated_until_slot });

  // the daemon does the rest; wait for both seats to be sealed
  let c;
  for (let i = 0; i < 600; i++) {
    c = await court.fc.readCase(a.case);
    if (c.seats.every(x => x.status === 1)) break;
    if (daemon.stats.gave_up) throw new Error(`the clerk gave a seat up: ${JSON.stringify(daemon.status().jobs)}`);
    await sleep(1000);
  }
  assert.ok(c.seats.every(x => x.status === 1), 'both seats sealed');
  step('seats sealed', { seats: c.seats.map(x => ({ option: x.option, grade: x.grade, notary: String(x.notary), batch_seq: x.batch_seq, leaf_index: x.leaf_index, clerk: String(x.clerk) })), jobs: daemon.status().jobs });

  const tsig = await court.tally(a.case, cranker);
  const f = await court.finding(a.case);
  const te = (await court.events(tsig)).find(e => e.name === 'CaseTallied');
  assert.ok([1, 2].includes(f.status), `finding status ${f.status}`);
  assert.notEqual(f.option, 255, 'a finding');
  step('tally', { finding: court.fc.findingPda(a.case).toBase58(), option: 'ABCDEF'[f.option], status: f.status, votes: f.votes, grade: f.grade, answered: f.answered, event: big(te?.data) });

  const before = await court.fc.readClerk(clerkKey.publicKey);
  const csig = await tx.claim(daemon);
  const after = await court.fc.readClerk(clerkKey.publicKey);
  assert.equal(after.unclaimed, 0n); assert.ok(before.unclaimed > 0n);
  step('claimed', { lamports: before.unclaimed, earned: after.earned, answered: after.answered, sig: csig });
  report.ok = true;
} catch (e) {
  report.ok = false; report.error = String(e.message).slice(0, 800); report.logs = (e.logs || []).slice(-12);
  step('FAILED', { error: report.error, logs: report.logs });
} finally {
  await daemon?.stop().catch(() => {});
  report.seconds = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(run, 'e2e-report.json'), JSON.stringify(big(report), null, 1));
  console.log(`e2e ${report.ok ? 'GREEN' : 'RED'} in ${report.seconds.toFixed(0)} s`);
  process.exit(report.ok ? 0 : 1);
}
