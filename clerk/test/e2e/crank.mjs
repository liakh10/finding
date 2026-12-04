#!/usr/bin/env node
/* The crank on the local stack (audit2 A2-06; clerk/test/stack/stack.sh start first; LOCAL ONLY). This script never sends assign,
   tally, settle_attested, callback, tally_review or close_case: the CRANK daemon does, next to clerk daemons that answer the seats.
     S1 sealed case with a review: crank assign → clerk seats → crank tally (provisional) → a reviewer requests the Full Court → crank
        assign (review) → the clerk answers the court seat (code 16) → crank tally_review → crank close_case after the exit window
     S2 a program asks (the example consumer's bounty PDA, with a callback): crank assign → seats → crank tally → crank callback (the
        consumer's on_finding runs) → crank close_case
     S3 attested bench with a split: one honest clerk daemon and a scripted clerk that commits another letter → crank settle (split)
        → the third clerk (a second daemon) takes the seat through the daemon's phase watch → crank settle → crank tally → close
   Every crank transaction must have landed without an error and none was sent twice. About seven Haiku calls (ledger + budget guard). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import web3 from '@solana/web3.js';
import { Court, sleep } from './court.mjs';
import { Clerk } from '../../lib/daemon.mjs';
import { Crank } from '../../lib/crank.mjs';
import { KeyVault } from '../../lib/vault.mjs';
import { attestedCommit } from '../../lib/case.mjs';
import * as tx from '../../lib/txs.mjs';

const run = process.env.FOF_CLERK_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-clerk/run';
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const NOTARY = process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951';
const LEDGER = process.env.FOF_LEDGER || '/Users/artem/Desktop/sol/_x/flagship4/MODEL_LEDGER.tsv';
const t0 = Date.now();
const report = { steps: [] };
const big = v => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x?.type === 'Buffer' ? Buffer.from(x.data).toString('hex') : x)));
const step = (name, data = {}) => { report.steps.push({ name, ...big(data) }); process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(big(data))}\n`); };
const book = (t, u) => fs.appendFileSync(LEDGER, [new Date().toISOString(), 'finding-clerk', '', `anthropic/${t.model}`, u.input_tokens || 0, u.output_tokens || 0, 0, 0, (((u.input_tokens || 0) * 0.10 + (u.output_tokens || 0) * 0.50) / 1e6).toFixed(6), '', 'finding clerk crank e2e: attested seat (direct provider call)'].join('\t') + '\n');
const until = async (what, f, ms = 240_000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`); await sleep(700); } };

const court = new Court({ run, rpc: RPC });
const fc = court.fc;
const daemons = [];
let crank;
try {
  const T2 = ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5'], T1 = ['anthropic-messages-claude-haiku-5-5'];
  await court.setup({ templates: T2, benchId: 1 });
  await court.setup({ templates: T1, benchId: 4, minSeats: 1, name: 'Lab Full Court' });
  await court.setup({ templates: T2, benchId: 3, name: 'Lab Bench with review', reviewBench: 4 });
  await court.setup({ templates: T1, benchId: 2, mode: 2, minSeats: 1, name: 'Lab Attested Bench' });
  const apiKey = fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim();
  const stamp = Date.now();
  const mkClerk = async (name, bond, extra = {}) => {
    const kp = court.key(name); await court.fund(kp, 20);
    const vault = new KeyVault(); vault.put('anthropic', Buffer.from(apiKey));
    const d = new Clerk({ rpc: RPC, signer: kp, vault, notary: NOTARY, dataDir: path.join(run, `crank-e2e-${name}-${stamp}`), healthPort: 0, takeGap: 2, postGap: 16, evidenceGap: 2, lateTake: 24, pollMs: 800, onUsage: book, log: m => step(`clerk ${name}`, { m }), ...extra });
    await tx.register(d, { bond, providers: [1] });
    return d;
  };
  // only this run's clerks are on the provider's roll
  for (const f of fs.readdirSync(path.join(run, 'keys')).filter(x => /^(clerk|att\d|attS|cheater-\d+)\.json$/.test(x))) await court.leaveRoll(court.key(f.replace('.json', ''))).catch(() => {});

  const crankKey = court.key(`crank-${stamp}`); await court.fund(crankKey, 5);
  crank = new Crank({ rpc: RPC, signer: crankKey, dataDir: path.join(run, `crank-e2e-crank-${stamp}`), pollMs: 700, lateTake: 24, log: m => step('crank', { m }) });
  const crankStart = await court.conn.getBalance(crankKey.publicKey, 'confirmed');
  await crank.start();
  const clerk = await mkClerk('clerk', 100_000_000n);
  await clerk.start(); daemons.push(clerk);
  assert.deepEqual(await court.roll(1), [clerk.me.toBase58()], 'only this run\'s sealed clerk is on the roll');
  const asker = court.key('asker'), reviewer = court.key('reviewer');
  await court.fund(asker); await court.fund(reviewer, 5);
  const sent = a => crank.history.filter(h => h.action === a).length;

  // ---- S1: a sealed case with a review window, sent to the Full Court
  court.benchId = 3;
  const s1 = await court.ask({ asker, nonce: BigInt(Date.now()), question: 'Did the bounty submission fix the bug described in the record?', options: ['Yes', 'No', 'Undeterminable from the record'],
    record: 'Issue #41: the Login button does nothing on Safari 19.\nSubmission: binds the click handler on pointerup instead of touchend.\nCI log: Safari 19 login test passed (3/3 runs).\nReporter: confirmed fixed.', reviewSlots: 3000n, reviewBench: 4 });
  step('S1 asked (the crank must assign)', { case: s1.case.toBase58() });
  const f1 = await until('S1 tally by the crank', async () => { const f = await court.finding(s1.case); return f && f.status !== 0 ? f : null; });
  assert.equal(f1.status, 1, 'provisional while the review window is open'); assert.equal(f1.option, 0);
  step('S1 tallied by the crank', { option: 'ABCDEF'[f1.option], status: f1.status, final_after_slot: f1.final_after_slot });
  await court.requestReview(s1.case, reviewer);
  step('S1 review requested', { review: fc.reviewPda(s1.case).toBase58() });
  const f1b = await until('S1 tally_review by the crank', async () => { const f = await court.finding(s1.case); return f && !f.review_pending && (f.status === 2 || f.status === 3) ? f : null; });
  const r1 = await fc.readReview(fc.reviewPda(s1.case));
  step('S1 Full Court tallied by the crank', { status: f1b.status, option: 'ABCDEF'[f1b.option], court_seat: r1 ? { status: r1.seats[0].status, option: r1.seats[0].option, clerk: String(r1.seats[0].clerk) } : 'review closed', overturned: r1?.overturned });
  assert.equal(f1b.status, 2, 'upheld: final');
  await until('S1 close_case by the crank', async () => !(await fc.readCase(s1.case)));
  step('S1 closed by the crank', { finding_kept: !!(await court.finding(s1.case)) });

  // ---- S2: a program asks with a callback (the example consumer)
  const creator = court.key(`creator-${stamp}`); await court.fund(creator, 5);
  const s2 = await court.consumerAsk({ creator, id: 7, benchId: 1, question: 'Is 91 a prime number?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Worked note: 91 = 7 x 13.' });
  step('S2 asked by the consumer program (callback named)', { case: s2.case.toBase58(), asker: s2.bounty.toBase58() });
  await until('S2 callback by the crank', async () => crank.history.some(h => h.action === 'callback' && h.case === s2.case.toBase58()));
  const cbSig = crank.history.find(h => h.action === 'callback' && h.case === s2.case.toBase58()).sig;
  const cbTx = await until('the callback transaction', () => fc.tx(cbSig).catch(() => null));
  assert.ok(cbTx.meta.logMessages.some(l => l.includes('pushed')), 'the consumer\'s on_finding ran');
  const f2 = await court.finding(s2.case);
  step('S2 callback fired by the crank', { option: 'ABCDEF'[f2.option], status: f2.status, log: cbTx.meta.logMessages.find(l => l.includes('pushed')) });
  await until('S2 close_case by the crank', async () => !(await fc.readCase(s2.case)));
  step('S2 closed by the crank');

  // ---- S3: attested bench, a split, the third clerk
  await clerk.stop(); daemons.pop();
  await court.leaveRoll(court.key('clerk'));
  await court.waitSlot((await court.slot()) + 3n);
  const wanted = new Set();
  const att1 = await mkClerk('att1', 600_000_000n, { caseFilter: k => wanted.has(k) });
  const att3 = await mkClerk('att3', 600_000_000n, { caseFilter: k => wanted.has(k) });
  const attS = court.key('attS'); await court.fund(attS, 20);
  const scripted = { fc, ap: null, conn: court.conn, me: attS.publicKey, o: { signer: attS } };
  await tx.register(scripted, { bond: 600_000_000n, providers: [1] });
  await att1.start(); await att3.start(); daemons.push(att1, att3);
  assert.equal((await court.roll(1)).length, 3, 'the roll holds the three attested clerks');
  court.benchId = 2;
  let s3 = null, pair = null;
  for (let attempt = 0; attempt < 30 && !s3; attempt++) {
    const x = await court.ask({ asker, nonce: BigInt(Date.now()), question: 'Does the record say the shipment arrived before the deadline?', options: ['Yes', 'No', 'Undeterminable from the record'],
      record: 'Contract: delivery due by the end of day 10.\nCarrier log: delivered on day 8, signed by the receiving clerk.', answerSlots: 4000n });
    const c = await until('S3 assign by the crank', async () => { const c = await fc.readCase(x.case); return c && c.assigned_slot ? c : null; });
    pair = c.seats[0].drawn.slice(0, 2).map(String);
    // the pair must be the scripted clerk and one honest daemon (a draw on the left clerk's tombstone names nobody: ask again)
    if (pair.includes(attS.publicKey.toBase58()) && [att1, att3].some(d => pair.includes(d.me.toBase58()))) s3 = x;
  }
  assert.ok(s3, 'a case whose attested pair holds the scripted clerk');
  const key3 = s3.case.toBase58();
  wanted.add(key3);
  const honest = [att1, att3].find(d => pair.includes(d.me.toBase58())), third = [att1, att3].find(d => d !== honest);
  honest.enqueue(key3, 0, 'attested');
  third.track(key3, false);
  // the scripted clerk commits another letter (B) and reveals it: an honest disagreement as the program sees it
  const nonce = crypto.randomBytes(32), rh = crypto.randomBytes(32);
  await tx.commitAttested(scripted, { caseKey: s3.case, seat: 0, commit: attestedCommit({ caseKey: s3.case, seat: 0, clerk: attS.publicKey, option: 1, reasonsHash: rh, nonce }), provider: 1 });
  await until('the honest commit', async () => (await fc.readCase(s3.case)).seats[0].n_commits >= 2);
  await tx.revealAttested(scripted, { caseKey: s3.case, seat: 0, option: 1, reasonsHash: rh, nonce });
  step('S3 pair committed (one honest daemon, one scripted B)', { case: key3, pair });
  const split = await until('S3 split settled by the crank and the third clerk in', async () => { const s = (await fc.readCase(s3.case))?.seats[0]; return s && s.needed === 3 && s.n_commits === 3 ? s : null; });
  step('S3 split: the third clerk committed', { committers: split.committers.map(String), third: third.me.toBase58() });
  assert.equal(String(split.committers[2]), third.me.toBase58());
  const f3 = await until('S3 tally by the crank', async () => { const f = await court.finding(s3.case); return f && f.status !== 0 ? f : null; });
  assert.equal(f3.option, 0); assert.equal(f3.grade, 0, 'attested');
  step('S3 settled twice and tallied by the crank', { option: 'ABCDEF'[f3.option], status: f3.status, grade: f3.grade, settles: sent('settle_attested') });
  await until('S3 close_case by the crank', async () => !(await fc.readCase(s3.case)));

  // ---- the crank's own record: every transaction landed, none twice, fees earned
  await sleep(1500);
  const sigs = await court.conn.getSignaturesForAddress(crankKey.publicKey, { limit: 200 }, 'confirmed');
  const failed = sigs.filter(s => s.err);
  const byCase = {};
  for (const h of crank.history) { const k = `${h.case}:${h.action}:${h.seat ?? ''}`; byCase[k] = (byCase[k] || 0) + 1; }
  const twice = Object.entries(byCase).filter(([k, n]) => n > (k.includes(':settle_attested:') ? 2 : 1));
  const counts = Object.fromEntries(['assign', 'assign_review', 'settle_attested', 'tally', 'callback', 'tally_review', 'close_case'].map(a => [a, sent(a)]));
  const spent = crankStart - await court.conn.getBalance(crankKey.publicKey, 'confirmed');
  step('crank record', { sent: crank.stats.sent, on_chain: sigs.length - 1, failed: failed.length, counts, twice, earned: crank.stats.earned, net_lamports: -spent, errors: crank.stats.errors, last_error: crank.stats.last_error });
  assert.equal(failed.length, 0, 'no crank transaction failed on chain');
  assert.deepEqual(twice, [], 'no action was sent twice for one case');
  assert.ok(counts.assign >= 3 && counts.assign_review === 1 && counts.tally >= 3 && counts.callback === 1 && counts.tally_review === 1 && counts.settle_attested >= 2 && counts.close_case >= 3, JSON.stringify(counts));
  assert.ok(crank.stats.earned > 0n, 'crank fees were paid to the cranker');
  report.ok = true;
} catch (e) {
  report.ok = false; report.error = String(e.message).slice(0, 800); report.logs = (e.logs || e.transactionLogs || []).slice(-12);
  step('FAILED', { error: report.error, logs: report.logs, crank: crank ? { ...crank.status(), history: crank.history.slice(-12) } : null, clerks: daemons.map(d => d.status()) });
} finally {
  for (const d of daemons) await d.stop().catch(() => {});
  await crank?.stop().catch(() => {});
  report.seconds = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(run, 'crank-report.json'), JSON.stringify(big(report), null, 1));
  console.log(`crank e2e ${report.ok ? 'GREEN' : 'RED'} in ${report.seconds.toFixed(0)} s`);
  process.exit(report.ok ? 0 : 1);
}
