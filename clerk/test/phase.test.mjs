// Who may answer a seat (audit2 A2-01, A2-06): the clerk reads the designation fixed on chain by assign / redesignate and never
// draws for itself. `designation` is the pure rule; the daemon takes a seat only when the stored designation names it now
// (a later sealed phase, the attested pair, the third clerk after a split, the sealed-or-attested fallback), checks the attested
// bond before any model call, and respects the operator's limits. Accounts are built from the IDL and served by a mock RPC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import web3 from '@solana/web3.js';
import { designation, readRoll, LATE_TAKE } from '../lib/draw.mjs';
import { FindingChain } from '../lib/finding.mjs';
import { Clerk } from '../lib/daemon.mjs';
import { KeyVault } from '../lib/vault.mjs';
import { recordBytes, recordHash, promptBytes } from '../lib/case.mjs';
import { jsonEscape } from '../lib/template.mjs';
import { loadTemplate } from '../lib/templates.mjs';
import * as H from './helpers.mjs';

const D = 750n, ASSIGNED = 1000n, END = ASSIGNED + 20n * D;
const meKp = web3.Keypair.generate(), me = meKp.publicKey.toBase58();
const other = () => H.newKey().toBase58();
const Z = H.ZERO_KEY;
const kase = (o = {}) => ({ ...H.zero('Case'), status: 1, mode: 0, n_options: 3, ask_slot: 990n, assigned_slot: ASSIGNED, answer_end_slot: END, designated_slots: D, reveal_slots: 600n, record: other(), ...o });
const st = (o = {}) => H.seat({ drawn: [Z, Z, Z], drawn_slot: ASSIGNED, ...o });
const des = (c, s, slot, extra = {}) => designation({ me, slot, c, holder: extra.holder || c, st: s, court: !!extra.court, lateTake: extra.lateTake });

test('designation: sealed seats', () => {
  const c = kase();
  assert.equal(des(c, st({ drawn: [me, Z, Z] }), ASSIGNED + 5n), 'sealed', 'the phase\'s clerk, inside its phase');
  assert.equal(des(c, st({ drawn: [other(), Z, Z] }), ASSIGNED + 5n), null, 'another clerk\'s phase');
  assert.equal(des(c, st({ drawn: [me, Z, Z] }), ASSIGNED + D), null, 'the phase is over: wait for redesignate');
  assert.equal(des(c, st({ drawn: [me, Z, Z], drawn_slot: ASSIGNED + 3n * D, phase: 3 }), ASSIGNED + 3n * D + 10n), 'sealed', 'a later phase fixed by redesignate');
  assert.equal(des(c, st({ drawn: [me, Z, Z], status: 1 }), ASSIGNED + 5n), null, 'already sealed');
  assert.equal(des(c, st({ drawn: [me, Z, Z], drawn_slot: END - 500n }), END - 400n), null, `no take within LATE_TAKE (${LATE_TAKE}) of the window end`);
  assert.equal(des(c, st({ drawn: [me, Z, Z], drawn_slot: END - 500n }), END - 400n, { lateTake: 24 }), 'sealed');
  assert.equal(des({ ...c, status: 2 }, st({ drawn: [me, Z, Z] }), ASSIGNED + 5n), null, 'the case is tallied');
  assert.equal(des({ ...c, assigned_slot: 0n }, st({ drawn: [me, Z, Z] }), ASSIGNED + 5n), null, 'not assigned yet');
  // a Full Court seat: always sealed, read from the Review
  const review = { ...H.zero('Review'), status: 1, assigned_slot: 5000n, answer_end_slot: 5000n + 20n * D };
  assert.equal(des(kase({ status: 2 }), st({ drawn: [me, Z, Z], drawn_slot: 5000n }), 5010n, { holder: review, court: true }), 'sealed');
  assert.equal(des(kase({ status: 2, mode: 2 }), st({ drawn: [me, me, Z], drawn_slot: 5000n }), 5010n, { holder: review, court: true }), 'sealed', 'a court is sealed whatever the bench was');
});

test('designation: attested seats, the third clerk, the sealed-or-attested fallback', () => {
  const a = kase({ mode: 2 });
  assert.equal(des(a, st({ drawn: [other(), me, Z] }), ASSIGNED + 5n), 'attested', 'one of the phase\'s pair');
  assert.equal(des(a, st({ drawn: [me, Z, Z] }), ASSIGNED + 5n), 'attested', 'an attested bench never takes a sealed seat (a roll of one)');
  assert.equal(des(a, st({ drawn: [other(), other(), Z] }), ASSIGNED + 5n), null);
  assert.equal(des(a, st({ drawn: [other(), me, Z] }), ASSIGNED + D), null, 'the pair\'s phase is over');
  assert.equal(des(a, st({ drawn: [other(), me, Z], status: 5, n_commits: 1, committers: [me, Z, Z] }), ASSIGNED + 5n), null, 'never a second commit');
  assert.equal(des(a, st({ drawn: [other(), me, Z], status: 5, n_commits: 1, committers: [other(), Z, Z] }), ASSIGNED + 5n), 'attested', 'the partner committed first');
  assert.equal(des(a, st({ drawn: [other(), me, Z], status: 5, n_commits: 2, committers: [other(), other(), Z] }), ASSIGNED + 5n), null, 'the seat has its commits');
  // the third clerk after a split: drawn[2], no phase limit but the third round's own window
  const split = o => st({ status: 5, needed: 3, n_commits: 2, committers: [other(), other(), Z], drawn: [other(), other(), me], drawn_slot: 3000n, commit_end_slot: 4000n, ...o });
  assert.equal(des(a, split(), 3900n), 'attested');
  assert.equal(des(a, split(), 4001n), null, 'the third round is over');
  assert.equal(des(a, split({ drawn: [me, other(), Z] }), 3900n), null, 'the third is not drawn yet (redesignate does it)');
  assert.equal(des(a, split({ drawn: [other(), other(), other()] }), 3900n), null);
  // sealed-or-attested: sealed for the phase's clerk; attested only past the middle of the window AND once a pair was drawn
  const m = kase({ mode: 1 }), mid = 990n + (END - 990n) / 2n;
  assert.equal(des(m, st({ drawn: [me, Z, Z] }), ASSIGNED + 5n), 'sealed');
  assert.equal(des(m, st({ drawn: [other(), me, Z], drawn_slot: mid - 10n }), mid - 1n), null, 'before the middle of the window the seat is sealed only');
  assert.equal(des(m, st({ drawn: [other(), me, Z], drawn_slot: mid }), mid + 1n), 'attested');
  assert.equal(des(m, st({ drawn: [me, Z, Z], drawn_slot: mid }), mid + 1n), 'sealed', 'past the middle but no pair drawn: still the sealed clerk');
});

async function world() {
  const rpc = await H.mockRpc(new Map(), { getSlot: () => 1005 });
  const fc = new FindingChain({ conn: new web3.Connection(rpc.url), idl: H.idl });
  const cfg = H.zero('Config'); cfg.params.designated_slots = D; cfg.params.reveal_slots = 600n; cfg.params.clerk_bond_attested = 500_000_000n;
  rpc.store.set(fc.config.toBase58(), H.account('Config', cfg));
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from('sk-ant-test-0000000000000000'));
  const mk = (o = {}) => new Clerk({ rpc: rpc.url, signer: meKp, vault, notary: 'http://127.0.0.1:1', dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'fof-des-')), healthPort: 0, log: () => {}, ...o });
  return { rpc, fc, mk, put: (ck, c) => rpc.store.set(ck.toBase58(), H.account('Case', c)) };
}

test('the daemon: events and the phase watch take exactly the seats the stored designation names', async () => {
  const { rpc, fc, mk, put } = await world();
  const ck = H.newKey(), k = ck.toBase58();
  // SeatsAssigned: seat 1 is this clerk's (sealed); seat 0 is another clerk's
  put(ck, kase({ seats: [st({ drawn: [other(), Z, Z] }), st({ drawn: [me, Z, Z] })] }));
  const d = mk();
  await d.onEvent({ name: 'SeatsAssigned', data: { case: k, court: false, clerks: [] } });
  assert.deepEqual([...d.jobs.keys()], [`${k}:1`]);
  assert.equal(d.jobs.get(`${k}:1`).kind, 'sealed');
  // SeatRedesignated: seat 0 moved to this clerk for phase 1
  put(ck, kase({ seats: [st({ drawn: [me, Z, Z], drawn_slot: 1004n, phase: 1 }), st({ drawn: [me, Z, Z], status: 1 })] }));
  await d.onEvent({ name: 'SeatRedesignated', data: { case: k, seat: 0, court: false, phase: 1, clerks: [me, Z, Z] } });
  assert.deepEqual([...d.jobs.keys()].sort(), [`${k}:0`, `${k}:1`]);
  // a missed event: the phase watch finds the designation by reading the case; a tallied case leaves the watch list
  const d2 = mk(); d2.track(k, false);
  await d2.checkPhases(1005n);
  assert.deepEqual([...d2.jobs.keys()], [`${k}:0`]);
  put(ck, kase({ status: 2, seats: [st({ status: 1 }), st({ status: 1 })] }));
  d2.watch.get(`${k}:0`).next = 0n;
  await d2.checkPhases(1006n);
  assert.equal(d2.watch.size, 0);
  // attested: AttestedSettled opened a third round, then redesignate named this clerk as the third
  const ak = H.newKey();
  put(ak, kase({ mode: 2, seats: [st({ status: 5, needed: 3, n_commits: 2, committers: [other(), other(), Z], drawn: [other(), other(), Z], commit_end_slot: 3000n })] }));
  const d3 = mk();
  await d3.onEvent({ name: 'AttestedSettled', data: { case: ak.toBase58(), seat: 0, court: false, outcome: 1 } });
  assert.equal(d3.jobs.size, 0, 'no third drawn yet');
  put(ak, kase({ mode: 2, seats: [st({ status: 5, needed: 3, n_commits: 2, committers: [other(), other(), Z], drawn: [other(), other(), me], commit_end_slot: 3000n })] }));
  await d3.onEvent({ name: 'SeatRedesignated', data: { case: ak.toBase58(), seat: 0, court: false, phase: 0, clerks: [Z, Z, me] } });
  assert.deepEqual([...d3.jobs.keys()], [`${ak.toBase58()}:0:a`]);
  assert.equal(d3.jobs.get(`${ak.toBase58()}:0:a`).kind, 'attested');
  // a Full Court seat (code 16) comes from the Review
  const rk = H.newKey();
  put(rk, kase({ status: 2, seats: [st({ status: 1 })] }));
  rpc.store.set(fc.reviewPda(rk).toBase58(), H.account('Review', { ...H.zero('Review'), case: rk.toBase58(), status: 1, assigned_slot: 1001n, answer_end_slot: END, seats: [st({ drawn: [me, Z, Z], drawn_slot: 1001n })] }));
  const d4 = mk();
  await d4.onEvent({ name: 'SeatsAssigned', data: { case: rk.toBase58(), court: true, clerks: [me] } });
  assert.deepEqual([...d4.jobs.keys()], [`${rk.toBase58()}:16`]);
  // a provider this clerk holds no key for is left alone
  const pk = H.newKey();
  put(pk, kase({ seats: [st({ drawn: [me, Z, Z], provider: 2 })] }));
  const d5 = mk();
  await d5.onEvent({ name: 'SeatsAssigned', data: { case: pk.toBase58(), court: false, clerks: [me] } });
  assert.equal(d5.jobs.size, 0);
  await new Promise(r => setTimeout(r, 200));
  await rpc.close();
});

test('the daemon: the attested bond is checked before any model call; the daily seat cap holds', async () => {
  const { rpc, fc, mk, put } = await world();
  const ck = H.newKey(), asker = H.newKey();
  const t = loadTemplate('anthropic-messages-claude-haiku-5-5');
  const rec = { question: 'Is 17 prime?', options: ['Yes', 'No'], record: '' };
  const tk = fc.templatePda(Buffer.from(t.template_hash, 'hex')), rk = H.newKey();
  const prefix = Buffer.from(t.prefix), body = Buffer.concat([prefix, Buffer.from(t.suffix)]);
  rpc.store.set(tk.toBase58(), H.account('Template', { ...H.zero('Template'), hash: Buffer.from(t.template_hash, 'hex'), provider: 1, endpoint: 1, model: Buffer.from(t.model), max_tokens: t.max_tokens, prefix_len: prefix.length, body, locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close), status: 2 }));
  rpc.store.set(rk.toBase58(), H.recordAccount({ asker, caseKey: ck, raw: recordBytes(rec), escapedPrompt: jsonEscape(promptBytes({ caseKey: ck, ...rec })), hash: recordHash(rec) }));
  rpc.store.set(fc.clerkPda(meKp.publicKey).toBase58(), H.account('Clerk', { ...H.zero('Clerk'), key: me, owner: me, bond: 100_000_000n, status: 1 }));
  put(ck, kase({ mode: 2, n_options: 2, record: rk.toBase58(), record_hash: recordHash(rec), seats: [st({ template: tk.toBase58(), drawn: [me, other(), Z] })] }));
  const d = mk();
  await d.onEvent({ name: 'SeatsAssigned', data: { case: ck.toBase58(), court: false, clerks: [me] } });
  const jk = `${ck.toBase58()}:0:a`;
  for (let i = 0; i < 60 && ['queued', undefined].includes(d.jobs.get(jk)?.state); i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(d.jobs.get(jk).state, 'bond_below_attested', d.stats.last_error || '');
  assert.equal(d.stats.attested, 0, 'no provider call was made');
  const capped = mk({ maxSeatsPerDay: 1 });
  assert.equal(capped.spendSeat(), true); assert.equal(capped.spendSeat(), false);
  // the roll reader: total and keys at the new offset (32)
  const keys = [H.newKey(), H.newKey(), H.newKey()];
  rpc.store.set(fc.rollPda(1, 0).toBase58(), H.rollPage(1, keys));
  const roll = await readRoll(fc, 1);
  assert.equal(roll.total, 3); assert.ok((await roll.at(2)).equals(keys[2]));
  assert.equal((await readRoll(fc, 3)).exists, false);
  rpc.store.set(fc.rollPda(1, 0).toBase58(), H.rollPage(1, keys, [0, 777, 0]));
  assert.deepEqual(await (await readRoll(fc, 1)).live(), [keys[0].toBase58(), keys[2].toBase58()], 'an entry that left is not live');
  await rpc.close();
});
