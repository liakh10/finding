// The crank (audit2 A2-06): what is due is a pure function of chain state (`nextActions`); the daemon sends each due crank once,
// with the accounts the program asks for, backs off after a refusal, wakes on events and stops at the daily fee limit. Mock RPC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import web3 from '@solana/web3.js';
import { nextActions, isFinal, Crank } from '../lib/crank.mjs';
import { FindingChain } from '../lib/finding.mjs';
import { zero, seat, account, rollPage, mockRpc, newKey, idl } from './helpers.mjs';

const params = { ...zero('Params'), designated_slots: 750n, reveal_slots: 600n, exit_slots: 9000n, crank_fee: 20000n };
const baseCase = (o = {}) => ({ ...zero('Case'), status: 1, mode: 0, ask_slot: 100n, assigned_slot: 0n, answer_end_slot: 1600n, designated_slots: 750n, reveal_slots: 600n, payer: newKey().toBase58(), record: newKey().toBase58(), seats: [seat({ drawn_slot: 104n }), seat({ drawn_slot: 104n })], ...o });
const act = r => r.actions.map(a => (a.seat === undefined ? a.action : `${a.action}:${a.seat}`));

test('nextActions: assign, settle, tally', () => {
  assert.deepEqual(nextActions({ slot: 5, params, c: null }), { actions: [], wakeAt: null, done: true });
  let r = nextActions({ slot: 101, params, c: baseCase() });
  assert.deepEqual([act(r), r.wakeAt], [[], 103n], 'assign waits for ask_slot + 2');
  assert.deepEqual(act(nextActions({ slot: 103, params, c: baseCase() })), ['assign']);
  // assigned, seats open inside the window: nothing due, wake after the window
  r = nextActions({ slot: 500, params, c: baseCase({ assigned_slot: 104n }) });
  assert.deepEqual([act(r), r.wakeAt], [[], 854n], 'the next look is when the phase ends (a redesignate may be due)');
  // one seat sealed, one open: still waiting; both resolved: tally at once; window over: tally with an empty seat
  assert.deepEqual(act(nextActions({ slot: 500, params, c: baseCase({ assigned_slot: 104n, seats: [seat({ status: 1 }), seat({ drawn_slot: 104n })] }) })), []);
  assert.deepEqual(act(nextActions({ slot: 500, params, c: baseCase({ assigned_slot: 104n, seats: [seat({ status: 1 }), seat({ status: 4 })] }) })), ['tally']);
  assert.deepEqual(act(nextActions({ slot: 1601, params, c: baseCase({ assigned_slot: 104n, seats: [seat({ status: 1 }), seat()] }) })), ['tally']);
  // attested: committing with both reveals in: settle that seat first (never tally before); reveals missing: wait for the reveal window
  const both = seat({ status: 5, n_commits: 2, needed: 2, reveals: new Uint8Array([0, 0, 255]), commit_end_slot: 1600n });
  assert.deepEqual(act(nextActions({ slot: 700, params, c: baseCase({ mode: 2, assigned_slot: 104n, seats: [both, seat({ status: 2 })] }) })), ['settle_attested:0']);
  const one = seat({ status: 5, n_commits: 2, needed: 2, reveals: new Uint8Array([0, 255, 255]), commit_end_slot: 1600n });
  r = nextActions({ slot: 1700, params, c: baseCase({ mode: 2, assigned_slot: 104n, seats: [one] }) });
  assert.deepEqual([act(r), r.wakeAt], [[], 2201n], 'past the answer window, a committing seat waits for its reveal window, then settles');
  assert.deepEqual(act(nextActions({ slot: 2201, params, c: baseCase({ mode: 2, assigned_slot: 104n, seats: [one] }) })), ['settle_attested:0']);
  // a single commit of two after the window: settled as a miss once the reveal window closed
  const lone = seat({ status: 5, n_commits: 1, needed: 2, reveals: new Uint8Array([1, 255, 255]), commit_end_slot: 1600n });
  assert.deepEqual(act(nextActions({ slot: 1800, params, c: baseCase({ mode: 2, assigned_slot: 104n, seats: [lone] }) })), []);
  assert.deepEqual(act(nextActions({ slot: 2300, params, c: baseCase({ mode: 2, assigned_slot: 104n, seats: [lone] }) })), ['settle_attested:0']);
});

test('nextActions: redesignate (A2-01): a seat still open after its phase, a court seat, the third clerk after a split', () => {
  const Zk = web3.PublicKey.default.toBase58();
  const open = o => seat({ drawn_slot: 104n, ...o });
  const c = o => baseCase({ assigned_slot: 104n, designated_slots: 750n, reveal_slots: 600n, ...o });
  let r = nextActions({ slot: 500, params, c: c({ seats: [open(), seat({ status: 1 })] }) });
  assert.deepEqual([act(r), r.wakeAt], [[], 854n], 'inside the phase: look again when it ends');
  assert.deepEqual(act(nextActions({ slot: 854, params, c: c({ seats: [open(), seat({ status: 1 })] }) })), ['redesignate:0']);
  assert.deepEqual(act(nextActions({ slot: 854, params, c: c({ seats: [open(), open({ drawn_slot: 800n, phase: 1 })] }) })), ['redesignate:0'], 'each seat by its own phase clock');
  assert.deepEqual(act(nextActions({ slot: 1601, params, c: c({ seats: [open(), seat({ status: 1 })] }) })), ['tally'], 'past the window: no redesignate, the tally');
  // FF-35: a seat taken late in its phase moves on only after take + LATE_TAKE (792 at launch), not at the phase end
  const taken = open({ taker: newKey().toBase58(), taken_slot: 800n });
  r = nextActions({ slot: 854, params, c: c({ answer_end_slot: 5000n, seats: [taken] }) });
  assert.deepEqual([act(r), r.wakeAt], [[], 1900n], 'LATE_TAKE 1,100 at launch (6daea6d)');
  assert.deepEqual(act(nextActions({ slot: 1900, params, c: c({ answer_end_slot: 5000n, seats: [taken] }) })), ['redesignate:0']);
  assert.deepEqual(act(nextActions({ slot: 854, params, c: c({ seats: [taken] }), lateTake: 24 })), ['redesignate:0'], 'the quick build\'s LATE_TAKE');
  assert.deepEqual(act(nextActions({ slot: 854, params, c: c({ seats: [open({ taker: newKey().toBase58(), taken_slot: 50n })] }) })), ['redesignate:0'], 'a take from an earlier phase does not delay');
  // attested: one commit of two after the phase → a new pair; both committed → never redesignated (reveals are awaited)
  const oneOfTwo = open({ status: 5, n_commits: 1, needed: 2, commit_end_slot: 1600n });
  assert.deepEqual(act(nextActions({ slot: 900, params, c: c({ mode: 2, seats: [oneOfTwo] }) })), ['redesignate:0']);
  const bothIn = open({ status: 5, n_commits: 2, needed: 2, commit_end_slot: 1600n, reveals: new Uint8Array([0, 255, 255]) });
  assert.deepEqual(act(nextActions({ slot: 900, params, c: c({ mode: 2, seats: [bothIn] }) })), []);
  // a split: the third is drawn at once, whatever the phase clock says; once drawn, only after its phase
  const split = o => open({ status: 5, needed: 3, n_commits: 2, drawn_slot: 700n, commit_end_slot: 1600n, reveals: new Uint8Array([0, 1, 255]), drawn: [newKey().toBase58(), newKey().toBase58(), Zk], ...o });
  assert.deepEqual(act(nextActions({ slot: 701, params, c: c({ mode: 2, seats: [split()] }) })), ['redesignate:0']);
  assert.deepEqual(act(nextActions({ slot: 800, params, c: c({ mode: 2, seats: [split({ drawn: [Zk, Zk, newKey().toBase58()] })] }) })), []);
  assert.deepEqual(act(nextActions({ slot: 1450, params, c: c({ mode: 2, seats: [split({ drawn: [Zk, Zk, newKey().toBase58()] })] }) })), ['redesignate:0'], 'the third did not commit in its phase');
  // a Full Court seat is code 16
  const rk = newKey().toBase58();
  const review = { ...zero('Review'), status: 1, request_slot: 3000n, assigned_slot: 3004n, answer_end_slot: 6000n, reviewer: newKey().toBase58(), seats: [seat({ drawn_slot: 3004n })] };
  const tallied = baseCase({ status: 2, assigned_slot: 104n, designated_slots: 750n, review: rk, seats: [seat({ status: 1 })] });
  assert.deepEqual(act(nextActions({ slot: 3754, params, c: tallied, finding: zero('Finding'), review })), ['redesignate:16']);
});

test('nextActions: callback, review, close', () => {
  const f = (o = {}) => ({ ...zero('Finding'), status: 1, option: 0, final_after_slot: 5000n, review_pending: false, ...o });
  const cb = { program: newKey().toBase58(), accounts: [newKey().toBase58()], writable: 0 };
  const tallied = (o = {}) => baseCase({ status: 2, assigned_slot: 104n, seats: [seat({ status: 1 }), seat({ status: 1 })], ...o });
  assert.deepEqual(act(nextActions({ slot: 2000, params, c: tallied({ callback: cb }), finding: f() })), ['callback'], 'the callback fires right after the tally');
  let r = nextActions({ slot: 2000, params, c: tallied({ callback: cb, callback_done: true }), finding: f() });
  assert.deepEqual([act(r), r.wakeAt, r.done], [[], 5000n, false], 'provisional: wake when the review window ends');
  // final but the clerks' exit window is open (FZ-05): wait, then close
  r = nextActions({ slot: 5000, params, c: tallied(), finding: f() });
  assert.deepEqual([act(r), r.wakeAt], [[], 14000n]);
  assert.deepEqual(act(nextActions({ slot: 14000, params, c: tallied(), finding: f() })), ['close_case']);
  assert.equal(nextActions({ slot: 14000, params, c: tallied(), finding: f(), closeCases: false }).done, true);
  // a review: assign it, then tally it when the court's seats are in or its window ended; the close waits for the review's tally
  const rk = newKey().toBase58();
  const review = (o = {}) => ({ ...zero('Review'), status: 1, request_slot: 3000n, assigned_slot: 0n, answer_end_slot: 4600n, reviewer: newKey().toBase58(), seats: [seat({ drawn_slot: 3004n })], ...o });
  const pend = f({ review_pending: true, final_after_slot: 18446744073709551615n });
  assert.deepEqual(act(nextActions({ slot: 3001, params, c: tallied({ review: rk }), finding: pend, review: review() })), []);
  assert.deepEqual(act(nextActions({ slot: 3003, params, c: tallied({ review: rk }), finding: pend, review: review() })), ['assign_review']);
  assert.deepEqual(act(nextActions({ slot: 3500, params, c: tallied({ review: rk }), finding: pend, review: review({ assigned_slot: 3004n }) })), []);
  assert.deepEqual(act(nextActions({ slot: 3500, params, c: tallied({ review: rk }), finding: pend, review: review({ assigned_slot: 3004n, seats: [seat({ status: 1 })] }) })), ['tally_review']);
  assert.deepEqual(act(nextActions({ slot: 4601, params, c: tallied({ review: rk }), finding: pend, review: review({ assigned_slot: 3004n }) })), ['tally_review']);
  const fin = f({ status: 2, final_after_slot: 4700n });
  assert.deepEqual(act(nextActions({ slot: 13700, params, c: tallied({ review: rk }), finding: fin, review: review({ status: 2 }) })), ['close_case']);
  assert.equal(isFinal(f(), 4999), false); assert.equal(isFinal(f(), 5000), true); assert.equal(isFinal(pend, 10 ** 9), false); assert.equal(isFinal(f({ status: 3 }), 1), true);
});

async function crankOn(store, o = {}) {
  const rpc = await mockRpc(store, { getSlot: () => 200, getLatestBlockhash: () => ({ context: { slot: 1 }, value: { blockhash: web3.PublicKey.default.toBase58(), lastValidBlockHeight: 1 } }) });
  const signer = web3.Keypair.generate();
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'fof-crank-'));
  const c = new Crank({ rpc: rpc.url, signer, dataDir: dir, log: () => {}, ...o });
  const sent = [];
  c.simulate = async () => ({ err: null });
  c.fc.send = async ixs => { sent.push(ixs[0]); return `sig${sent.length}`; };
  return { c, rpc, sent, dir, signer };
}
const keysOf = ixn => ixn.keys.map(k => k.pubkey.toBase58());

test('the daemon: each due crank once, with the program\'s accounts; refusals back off; events wake; the fee limit holds', async () => {
  const probe = new FindingChain({ conn: new web3.Connection('http://127.0.0.1:1'), idl });
  const caseKey = newKey(), clerkA = newKey(), clerkB = newKey();
  const cfg = zero('Config'); Object.assign(cfg.params, params);
  const store = new Map([[probe.config.toBase58(), account('Config', cfg)], [probe.rollPda(1, 0).toBase58(), rollPage(1, [clerkA, clerkB])]]);
  const put = c => store.set(caseKey.toBase58(), account('Case', c));
  put(baseCase());
  const { c, rpc, sent, dir } = await crankOn(store, { maxLamportsPerDay: 15000, feeLamports: 5000 });
  await c.onEvent({ name: 'CaseAsked', data: { case: caseKey.toBase58() } });
  assert.equal(c.cases.size, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'crank-cases.json'), 'utf8')), [caseKey.toBase58()], 'the watch list survives a restart');
  // 1. assign, with the provider's roll page as a remaining account; two ticks racing send it once
  await Promise.all([c.tick(200), c.tick(200)]);
  assert.equal(sent.length, 1);
  assert.equal(Buffer.from(sent[0].data.subarray(0, 8)).toString('hex'), Buffer.from(idl.instructions.find(i => i.name === 'assign').discriminator).toString('hex'));
  assert.ok(keysOf(sent[0]).includes(probe.rollPda(1, 0).toBase58()));
  // 2. the chain refuses now (someone else assigned, the mock state is stale): nothing is sent, the action backs off, then parks
  c.simulate = async () => ({ err: { InstructionError: [1, { Custom: 6000 }] }, why: 'AlreadyAssigned' });
  for (let s = 200; s < 200 + 20000; s += 700) await c.tick(s);
  assert.equal(sent.length, 1, 'a refused crank is never sent');
  const w = c.cases.get(caseKey.toBase58());
  assert.equal([...w.fails.values()][0].n, c.o.maxAttempts, 'parked after maxAttempts refusals');
  // 3. an event about the case wakes it and clears the refusals; the state moved on: an attested seat to settle, then the tally
  c.simulate = async () => ({ err: null });
  const settleSeat = seat({ status: 5, n_commits: 2, needed: 2, reveals: new Uint8Array([1, 1, 255]), commit_end_slot: 1600n, committers: [clerkA.toBase58(), clerkB.toBase58(), web3.PublicKey.default.toBase58()] });
  put(baseCase({ mode: 2, assigned_slot: 104n, seats: [settleSeat] }));
  await c.onEvent({ name: 'AttestedRevealed', data: { case: caseKey.toBase58() } });
  await c.tick(900);
  assert.equal(sent.length, 2);
  assert.deepEqual(keysOf(sent[1]).slice(-2), [probe.clerkPda(clerkA).toBase58(), probe.clerkPda(clerkB).toBase58()], 'settle_attested: the committers\' Clerk accounts in commit order');
  put(baseCase({ mode: 2, assigned_slot: 104n, seats: [seat({ status: 2, clerk: clerkA.toBase58() })] }));
  await c.tick(901);
  assert.equal(sent.length, 3, 'tally');
  // 4. the daily fee limit (15,000 lamports = three transactions) is reached: the callback that is due is not sent
  const spec = { program: newKey().toBase58(), accounts: [newKey().toBase58(), newKey().toBase58()], writable: 2 };
  put(baseCase({ status: 2, assigned_slot: 104n, callback: spec, seats: [seat({ status: 2, clerk: clerkA.toBase58() })] }));
  store.set(probe.findingPda(caseKey).toBase58(), account('Finding', { ...zero('Finding'), status: 1, final_after_slot: 5000n }));
  await c.tick(902);
  assert.equal(sent.length, 3); assert.equal(c.stats.skipped_budget, 1); assert.equal(c.spentToday(), 15000);
  await rpc.close();

  // 5. a fresh crank on the same data directory (restart) with a higher limit: it still knows the case and sends the callback
  const again = await crankOn(store, { dir, maxLamportsPerDay: 10_000_000, lateTake: 24 });
  assert.equal(again.c.cases.size, 1);
  await again.c.tick(903);
  assert.equal(again.sent.length, 1);
  const cbKeys = again.sent[0].keys.slice(-2);
  assert.deepEqual(cbKeys.map(k => [k.pubkey.toBase58(), k.isWritable]), [[spec.accounts[0], false], [spec.accounts[1], true]], 'callback: the spec\'s accounts with their writable bits');
  assert.ok(keysOf(again.sent[0]).includes(probe.pda('callback', caseKey).toBase58()) && keysOf(again.sent[0]).includes(spec.program));
  // 6. review: tally_review carries the bench's voting clerks; then the close (no review account when there is none)
  const rk = probe.reviewPda(caseKey), reviewer = newKey();
  put(baseCase({ status: 2, assigned_slot: 104n, callback: spec, callback_done: true, review: rk.toBase58(), seats: [seat({ status: 1, clerk: clerkA.toBase58() }), seat({ status: 4 }), seat({ status: 2, clerk: clerkB.toBase58() })] }));
  store.set(rk.toBase58(), account('Review', { ...zero('Review'), status: 1, request_slot: 950n, assigned_slot: 953n, answer_end_slot: 2500n, reviewer: reviewer.toBase58(), seats: [seat({ status: 1 })] }));
  await again.c.onEvent({ name: 'SealedAnswerPosted', data: { case: caseKey.toBase58() } });
  await again.c.tick(1000);
  assert.equal(again.sent.length, 2);
  assert.deepEqual(keysOf(again.sent[1]).slice(-2), [probe.clerkPda(clerkA).toBase58(), probe.clerkPda(clerkB).toBase58()], 'tally_review: voting clerks only, in seat order');
  assert.ok(keysOf(again.sent[1]).includes(reviewer.toBase58()));
  // 6b. redesignate: the roll pages, and the phase taker's Clerk account (it pays its miss, A2-02); the review account for a court seat
  const taker = newKey();
  put(baseCase({ assigned_slot: 104n, designated_slots: 750n, seats: [seat({ drawn_slot: 104n, taker: taker.toBase58(), taken_slot: 105n })] }));
  await again.c.onEvent({ name: 'SeatTaken', data: { case: caseKey.toBase58() } });
  await again.c.tick(900);
  assert.equal(again.sent.length, 3);
  const rd = again.sent[2];
  assert.equal(Buffer.from(rd.data.subarray(0, 8)).toString('hex'), Buffer.from(idl.instructions.find(i => i.name === 'redesignate').discriminator).toString('hex'));
  assert.deepEqual(keysOf(rd).slice(-2), [probe.rollPda(1, 0).toBase58(), probe.clerkPda(taker).toBase58()]);
  assert.equal(rd.keys[rd.keys.length - 1].isWritable, true);
  // 6c. tally (R2-03): the review fund, and the Clerk of every taker of a still-open seat that posted nothing (it pays its silence)
  const silent = newKey();
  put(baseCase({ assigned_slot: 104n, designated_slots: 750n, answer_end_slot: 800n, seats: [seat({ drawn_slot: 104n, taker: silent.toBase58(), taken_slot: 110n }), seat({ status: 1, clerk: clerkA.toBase58() })] }));
  await again.c.onEvent({ name: 'SeatTaken', data: { case: caseKey.toBase58() } });
  await again.c.tick(1000);
  const ty = again.sent[again.sent.length - 1];
  assert.equal(Buffer.from(ty.data.subarray(0, 8)).toString('hex'), Buffer.from(idl.instructions.find(i => i.name === 'tally').discriminator).toString('hex'));
  assert.ok(keysOf(ty).includes(probe.pool(1).toBase58()), 'tally takes the review fund');
  assert.equal(keysOf(ty).at(-1), probe.clerkPda(silent).toBase58());
  // 7. CaseClosed drops the case from the watch list
  await again.c.onEvent({ name: 'CaseClosed', data: { case: caseKey.toBase58() } });
  assert.equal(again.c.cases.size, 0);
  await again.rpc.close();
});

test('R4-04: charge_release once a release\'s reveal window closed with no reveal; a reveal drops it; the list survives a restart', async () => {
  const probe = new FindingChain({ conn: new web3.Connection('http://127.0.0.1:1'), idl });
  const caseKey = newKey(), clerk = newKey(), honest = newKey();
  const cfg = zero('Config'); Object.assign(cfg.params, params);
  const store = new Map([[probe.config.toBase58(), account('Config', cfg)]]);
  const { c, rpc, sent, dir } = await crankOn(store, {});
  const rel = k => ({ case: caseKey.toBase58(), seat: 2, court: false, clerk: k.toBase58(), released_slot: 100n, reveal_from_slot: 164n, reveal_until_slot: 764n });
  await c.onEvent({ name: 'SeatReleased', data: rel(clerk) });
  await c.onEvent({ name: 'SeatReleased', data: rel(honest) });
  await c.onEvent({ name: 'ReleaseRevealed', data: { ...rel(honest), salt: new Uint8Array(32) } });
  assert.equal(c.releases.size, 1, 'a revealed release needs nothing');
  await c.tick(764);
  assert.equal(sent.length, 0, 'not while the reveal window is open');
  // restart: a fresh crank on the same data directory still knows the pending release
  const again = await crankOn(store, { dir });
  assert.equal(again.c.releases.size, 1);
  await again.c.tick(765);
  assert.equal(again.sent.length, 1);
  const ix = again.sent[0];
  assert.equal(Buffer.from(ix.data.subarray(0, 8)).toString('hex'), Buffer.from(idl.instructions.find(i => i.name === 'charge_release').discriminator).toString('hex'));
  assert.equal(ix.data[8], 2, 'the seat code');
  const keys = keysOf(ix);
  for (const k of [probe.pda('take', caseKey, Buffer.from([2]), clerk), probe.clerkPda(clerk), probe.pool(1), caseKey]) assert.ok(keys.includes(k.toBase58()), `charge_release passes ${k.toBase58()}`);
  await again.c.tick(900);
  assert.equal(again.sent.length, 1, 'charged once');
  assert.equal(again.c.releases.size, 0);
  // a charge refused as ReleaseState (revealed or charged meanwhile) drops the entry without sending
  await again.c.onEvent({ name: 'SeatReleased', data: rel(newKey()) });
  again.c.simulate = async () => ({ err: { InstructionError: [1, { Custom: 6060 }] }, why: 'ReleaseState' });
  await again.c.tick(2000);
  assert.equal(again.sent.length, 1); assert.equal(again.c.releases.size, 0);
  await rpc.close(); await again.rpc.close();
});

test('the follower keeps its defaults when options are passed as undefined (the crank passes its own)', async () => {
  const { Follower } = await import('../lib/follow.mjs');
  const f = new Follower({ fc: { conn: {}, program: null }, cursorFile: path.join(os.tmpdir(), `fof-cur-${Date.now()}.json`), onEvent: async () => {}, txTries: undefined, txRetryMs: undefined, pollMs: undefined });
  assert.equal(f.o.txTries, 10); assert.equal(f.o.txRetryMs, 300); assert.equal(f.o.pollMs, 2000);
  // and a crank built without them reads transactions (txTries > 0)
  const { c, rpc } = await crankOn(new Map());
  assert.ok(c.follower.o.txTries > 0);
  await rpc.close();
});
