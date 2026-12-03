#!/usr/bin/env node
/* Cherry-pick drill on the local stack (after e2e.mjs set the court up; LOCAL ONLY). A clerk key that cheats on purpose (driven by this
   script, never by the daemon): it takes seat 0, makes TWO calls under its one request commit (the first streamed, so it is evidence
   by itself, FF-03/FF-04; the second buffered), posts the later one; seat 1 is answered honestly. A prover then shows the earlier
   receipt (its batch proof in the prover's own answer buffer) with prove_cherry_pick: the seat is void, the clerk's bond is slashed
   (prover share + Review Fund), its seat fee goes back to the payer, it can answer no more, and the tally counts the void seat
   against every option (FF-05). Three real Haiku calls under the gateway's budget guard. Writes <run>/drill-report.json. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import web3 from '@solana/web3.js';
import { Court, sleep } from './court.mjs';
import { KeyVault } from '../../lib/vault.mjs';
import { ApostilleChain, notaryCall, waitPosted } from '../../lib/apostille.mjs';
import { seatSalt, seatSecret, saltHash, promptBytes } from '../../lib/case.mjs';
import { requestBody, authHeaders, canonicalResponse, readAnswer } from '../../lib/template.mjs';
import { loadTemplate } from '../../lib/templates.mjs';
import { encodePayload } from '../../lib/payload.mjs';
import { jcs } from '../../lib/json.mjs';
import { waitNotaryClock } from '../../lib/daemon.mjs';
import * as tx from '../../lib/txs.mjs';

const run = process.env.FOF_CLERK_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-clerk/run';
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const NOTARY = process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951';
const t0 = Date.now();
const report = { steps: [] };
const step = (name, data = {}) => { report.steps.push({ name, ...data }); process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name} ${JSON.stringify(data, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}\n`); };
const big = v => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x?.type === 'Buffer' ? Buffer.from(x.data).toString('hex') : x)));

const court = new Court({ run, rpc: RPC });
const fc = court.fc;
const ap = new ApostilleChain({ conn: court.conn });
try {
  await court.setup();
  const tpl = ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5'].map(loadTemplate);
  // a fresh clerk key for this drill (the cheat locks it for good)
  const cheat = court.key(`cheater-${Date.now()}`);
  await court.fund(cheat, 20);
  const vault = new KeyVault();
  vault.put('anthropic', Buffer.from(fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim()));
  const cl = { fc, ap, conn: court.conn, me: cheat.publicKey, o: { signer: cheat } };
  await tx.register(cl, { bond: 100_000_000n, providers: [1] });
  // only this clerk may be drawn: earlier lab clerks leave the roll (set_cap off) so the draw lands here
  const roll = Buffer.from((await fc.info(fc.rollPda(1, 0))).data);
  const total = roll.readUInt32LE(16);
  for (let i = 0; i < total; i++) {
    const k = new web3.PublicKey(roll.subarray(24 + 32 * i, 56 + 32 * i));
    if (!k.equals(cheat.publicKey)) step('note: another clerk on the roll', { clerk: k.toBase58() });
  }

  const asker = court.key('asker'), cranker = court.key('cranker'), prover = court.key(`prover-${Date.now()}`);
  await court.fund(prover, 5);
  const rec = { question: 'Is 91 a prime number?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Worked note: 91 = 7 x 13.' };
  let a, asg, ev;
  for (let attempt = 0; attempt < 20; attempt++) { // the draw may name an earlier lab clerk; ask again until both seats are this clerk's
    a = await court.ask({ asker, nonce: BigInt(Date.now()), ...rec });
    asg = await court.assign(a.case, cranker);
    ev = (await court.events(asg)).find(e => e.name === 'SeatsAssigned');
    if (ev.data.clerks.every(k => new web3.PublicKey(k).equals(cheat.publicKey))) break;
    step('drawn elsewhere, asking again', { clerks: ev.data.clerks.map(String) });
  }
  assert.ok(ev.data.clerks.every(k => new web3.PublicKey(k).equals(cheat.publicKey)), 'the cheating clerk holds both seats');
  const cfg = await fc.readConfig();
  const domain = Buffer.from(cfg.domain);
  const c0 = await fc.readCase(a.case);
  const prompt = promptBytes({ caseKey: a.case, ...rec });
  const posts = [];
  const seatRun = async (seat, cheatIt) => {
    const t = tpl[seat];
    const secret = seatSecret(cheat.secretKey, a.case.toBase58(), seat);
    const salt = seatSalt({ domain, programId: fc.program, caseKey: a.case, seat, clerk: cheat.publicKey, secret });
    const take = await tx.takeSeat(cl, { caseKey: a.case, seat, saltHash: saltHash(salt), provider: 1 });
    await waitNotaryClock(NOTARY, take.slot + 3n);
    let evidence = null;
    if (cheatIt) {
      // call 1: streamed, same body + stream:true (a transport field: the same request commit)
      const body = jcs({ ...requestBody(t, prompt), stream: true });
      const r = await vault.use('anthropic', key => fetch(NOTARY + t.route, { method: 'POST', headers: { 'content-type': 'application/json', 'apostille-salt': salt.toString('hex'), ...authHeaders(t, key), ...t.headers }, body }));
      const id = r.headers.get('apostille-id');
      await r.arrayBuffer();
      evidence = await waitPosted({ base: NOTARY, id, ap, notaryKey: r.headers.get('apostille-notary') });
      step('evidence call (streamed, sealed)', { id, seq: evidence.view.seq, index: evidence.view.index, flags: evidence.view.receipt.flags, request_commit: evidence.view.receipt.request_commit });
    }
    // the counted call (buffered)
    const r = await notaryCall({ base: NOTARY, template: t, prompt, salt, vault });
    assert.equal(r.status, 200);
    const canon = canonicalResponse(r.status, r.bytes);
    const ans = readAnswer(t, canon, rec.options.length);
    const p = await waitPosted({ base: NOTARY, id: r.id, ap, notaryKey: r.notary });
    await court.waitSlot(BigInt(p.view.receipt.after_slot) + 5n);
    const sig = await tx.postSealed(cl, { caseKey: a.case, seat, secret, payload: encodePayload({ receipt: Buffer.from(p.view.receipt_hex, 'hex'), proof: p.view.proof.path.map(h => Buffer.from(h, 'hex')), response: canon }), notaryKey: r.notary, batchLog: p.batchLog, templateKey: c0.seats[seat].template, record: c0.record });
    posts.push(sig);
    step(`seat ${seat} posted${cheatIt ? ' (the later of two calls)' : ''}`, { letter: ans.letter, id: r.id, seq: p.view.seq, index: p.view.index, sig });
    return { evidence, salt };
  };
  const s1 = await seatRun(1, false);
  const s0 = await seatRun(0, true);

  // the prover: evidence receipt + proof in its own buffer (no response bytes: a streamed receipt is evidence by itself)
  const ev0 = s0.evidence;
  const payload = encodePayload({ receipt: Buffer.from(ev0.view.receipt_hex, 'hex'), proof: ev0.view.proof.path.map(h => Buffer.from(h, 'hex')), response: Buffer.alloc(0) });
  const pc = { fc, ap, conn: court.conn, me: prover.publicKey, o: { signer: prover } };
  const buf = fc.answerPda(a.case, 0, prover.publicKey);
  await fc.send([fc.ix('open_answer', { seat: 0, len: payload.length }, { owner: prover.publicKey, config: fc.config, case: a.case, buffer: buf, system_program: web3.SystemProgram.programId })], [prover]);
  await fc.send([fc.ix('write_answer', { seat: 0, offset: 0, bytes: payload }, { owner: prover.publicKey, case: a.case, buffer: buf, system_program: web3.SystemProgram.programId })], [prover]);
  const kBefore = await fc.readClerk(cheat.publicKey);
  const proverBefore = await court.conn.getBalance(prover.publicKey, 'confirmed');
  const notaryKey = ev0.view.notary || court.lab.notary;
  const psig = await fc.send([fc.ix('prove_cherry_pick', { seat: 0 }, {
    prover: prover.publicKey, config: fc.config, case: a.case, review: null, finding: fc.findingPda(a.case), template: c0.seats[0].template, clerk: fc.clerkPda(cheat.publicKey),
    payer: c0.payer, review_fund: fc.pool(1), buffer: buf, apostille_program: ap.program, apostille_config: ap.configPda, notary: ap.notaryPda(notaryKey), batch_log: ev0.batchLog, epoch: null,
    event_authority: fc.pda('__event_authority'), program: fc.program })], [prover], { cu: 1_400_000 });
  const proven = (await court.events(psig)).find(e => e.name === 'CherryPickProven');
  const c1 = await fc.readCase(a.case);
  const kAfter = await fc.readClerk(cheat.publicKey);
  assert.ok(proven, 'CherryPickProven emitted');
  assert.equal(c1.seats[0].status, 4, 'seat 0 void');
  assert.equal(c1.seats[1].status, 1, 'seat 1 still counts');
  assert.ok(kAfter.cheats >= 1 && kAfter.bond < kBefore.bond, 'clerk slashed and marked');
  step('cherry pick proven', { event: big(proven.data), bond_before: kBefore.bond, bond_after: kAfter.bond, cheats: kAfter.cheats, prover_gain: (await court.conn.getBalance(prover.publicKey, 'confirmed')) - proverBefore, sig: psig });

  // the slashed clerk cannot take another seat; the tally counts the void seat against every option (FF-05: 1 of 2 is no majority)
  const tsig = await court.tally(a.case, cranker);
  const f = await court.finding(a.case);
  step('tally after the void seat', { option: f.option === 255 ? 'none' : 'ABCDEF'[f.option], status: f.status, votes: f.votes, answered: f.answered, sig: tsig });
  assert.equal(f.option, 255, 'one seat of two is no finding under balance over the full bench weight');
  report.ok = true;
} catch (e) {
  report.ok = false; report.error = String(e.message).slice(0, 800); report.logs = (e.logs || e.transactionLogs || []).slice(-12);
  step('FAILED', { error: report.error, logs: report.logs });
} finally {
  report.seconds = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(run, 'drill-report.json'), JSON.stringify(big(report), null, 1));
  console.log(`cherry-pick drill ${report.ok ? 'GREEN' : 'RED'} in ${report.seconds.toFixed(0)} s`);
  process.exit(report.ok ? 0 : 1);
}
