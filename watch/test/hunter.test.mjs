import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReceiptIndex } from '../lib/receipts.mjs';
import { hunt, earlier } from '../lib/hunter.mjs';
import { rootFromPath, leafOf } from '../../indexer/lib/apostille-log.mjs';
import { equal, fromHex } from '../../indexer/lib/bytes.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { KitStore, commit, stateWith, keyOf } from './kit.mjs';

test('earlier: same notary by position, other notary by posted slot, unknown waits', () => {
  const counted = { notary: 'A', batch_seq: '5', leaf_index: 3, before_slot: '1000' };
  assert.equal(earlier({ notary: 'A', seq: 5n, index: 2 }, counted), true);
  assert.equal(earlier({ notary: 'A', seq: 5n, index: 4 }, counted), false);
  assert.equal(earlier({ notary: 'A', seq: 4n, index: 9 }, counted), true);
  assert.equal(earlier({ notary: 'B', seq: 99n, index: 0, posted_slot: 999n }, counted), true);
  assert.equal(earlier({ notary: 'B', seq: 0n, index: 0, posted_slot: 1000n }, counted), false);
  assert.equal(earlier({ notary: 'B', seq: 0n, index: 0, posted_slot: null }, counted), null);
});

test('redraws are found without ordering; streamed is slashable; honest 529 retries and repeats are not evidence', async () => {
  const k = new KitStore();
  const req = commit('seat-0-request'), good = commit('answer-A'), other = commit('answer-B');
  const reqErr = commit('seat-1-request');
  k.batch('notary1', 0, [{ request_commit: commit('unrelated'), response_commit: commit('x') }, { request_commit: req, response_commit: other }], { posted_slot: 900 });
  const b1 = k.batch('notary1', 1, [
    { request_commit: req, response_commit: good },
    { request_commit: reqErr, response_commit: commit('529 overloaded'), flags: 2 | 32 },
    { request_commit: reqErr, response_commit: commit('answer-C') },
    { request_commit: req, response_commit: good },
  ], { posted_slot: 1000 });
  const reqS = commit('seat-2-request');
  k.batch('notary1', 2, [{ request_commit: reqS, response_commit: commit('streamed one'), flags: 2 | 1 }, { request_commit: reqS, response_commit: commit('counted-2') }], { posted_slot: 1100 });
  const caseKey = keyOf('case1');
  const state = stateWith([
    { case: caseKey, seat: 0, request_commit: req, response_commit: good, notary: b1.notary, batch_seq: 1, leaf_index: 0, leaf: b1.leaves[0], before_slot: 1000 },
    { case: caseKey, seat: 1, request_commit: reqErr, response_commit: commit('answer-C'), notary: b1.notary, batch_seq: 1, leaf_index: 2, leaf: b1.leaves[2], before_slot: 1000 },
    { case: caseKey, seat: 2, request_commit: reqS, response_commit: commit('counted-2'), notary: b1.notary, batch_seq: 2, leaf_index: 1, leaf: null, before_slot: 1100 },
  ]);
  const ix = new ReceiptIndex({ store: k.root });
  assert.equal(await ix.update(), 8);
  assert.equal(await ix.update(), 0, 'closed batches are read once');
  const r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length, 2);
  const byseat = Object.fromEntries(r.found.map(f => [f.seat, f.kind]));
  assert.deepEqual(byseat, { 0: 'redraw', 2: 'streamed' });
  assert.equal(r.redraws.length, 1);
  const d = r.redraws[0];
  assert.equal(d.seat, 0); assert.equal(d.seq, '0'); assert.equal(d.index, 1); assert.equal(d.response_commit, other); assert.equal(d.earlier, true);
  const leaf = leafOf(d.evidence.receipt);
  assert.ok(equal(rootFromPath(leaf, 1, 2, d.evidence.proof), k.onchain[`${b1.notary}/0`].root), 'the proof verifies against the on-chain root');
  assert.ok(r.skipped.some(s => s.id.endsWith('/1') && /honest retry/.test(s.why)), 'the 529 before seat 1 is an honest retry');
  const r2 = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store, includeErrors: true });
  assert.equal(r2.redraws.length, 2, 'with includeErrors the error receipt would count');
  assert.equal(r2.found.length, 3);
});

test('published bytes decide: a different letter is slashable, the same letter is nothing', async () => {
  const k = new KitStore();
  const req = commit('pub'), counted = commit('counted');
  k.batch('np', 0, [{ request_commit: req, response_commit: commit('other answer') }], { posted_slot: 50 });
  fs.writeFileSync(path.join(k.root, keyOf('np'), '0', 'published.jsonl'), JSON.stringify({ index: 0, salt: '00', request: {}, response: { v: 1, status: 200, body: { letter: 'B' } } }) + '\n');
  const b = k.batch('np', 1, [{ request_commit: req, response_commit: counted }], { posted_slot: 60 });
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  const st = stateWith([{ case: keyOf('c9'), seat: 0, request_commit: req, response_commit: counted, notary: b.notary, batch_seq: 1, leaf_index: 0, leaf: b.leaves[0], before_slot: 600 }]);
  st.cases[keyOf('c9')].seats[0].option = 0;
  const readLetter = async ({ response }) => JSON.parse(Buffer.from(response).toString()).body.letter.charCodeAt(0) - 65;
  let r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store, readLetter });
  assert.equal(r.found.length, 1); assert.equal(r.found[0].kind, 'different_letter'); assert.ok(r.found[0].evidence.response.length > 0);
  st.cases[keyOf('c9')].seats[0].option = 1;
  r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store, readLetter });
  assert.equal(r.found.length, 1); assert.equal(r.found[0].kind, 'redraw', 'same letter: the vote is still void, no slash');
});

test('cross-notary needs no order; an unposted batch is pending; a withheld batch is refused', async () => {
  const k = new KitStore();
  const req = commit('cross'), counted = commit('counted');
  const a = k.batch('nA', 0, [{ request_commit: req, response_commit: counted }], { posted_slot: 2000 });
  k.batch('nB', 7, [{ request_commit: req, response_commit: commit('later on B') }], { posted_slot: 2500 });
  k.batch('nC', 3, [{ request_commit: req, response_commit: commit('not posted') }]);
  const state = stateWith([{ case: keyOf('c2'), seat: 0, request_commit: req, response_commit: counted, notary: a.notary, batch_seq: 0, leaf_index: 0, leaf: a.leaves[0], before_slot: 2000 }]);
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  let r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.redraws.length, 1); assert.equal(r.redraws[0].notary, keyOf('nB')); assert.equal(r.redraws[0].earlier, false, 'later, still a redraw');
  assert.equal(r.found.length, 1); assert.equal(r.found[0].kind, 'redraw');
  assert.ok(r.pending.some(p => p.x.notary === keyOf('nC')));
  k.onchain[`${keyOf('nB')}/7`].root = new Uint8Array(32).fill(9);
  r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.redraws.length + r.found.length, 0);
  assert.ok(r.skipped.some(s => /does not hash/.test(s.why)));
});

test('another model under the same commit is never evidence; void seats are not hunted', async () => {
  const k = new KitStore();
  const req = commit('m'), counted = commit('c');
  k.batch('n1', 0, [{ request_commit: req, response_commit: commit('gpt said'), provider_id: 2, endpoint_id: 2, model: 'gpt-6-mini' }], { posted_slot: 10 });
  const b = k.batch('n1', 1, [{ request_commit: req, response_commit: counted }], { posted_slot: 20 });
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  const st = stateWith([{ case: keyOf('c3'), seat: 0, request_commit: req, response_commit: counted, notary: b.notary, batch_seq: 1, leaf_index: 0, leaf: b.leaves[0], before_slot: 600 }]);
  let r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length + r.redraws.length, 0); assert.ok(r.skipped.some(s => /other provider/.test(s.why)));
  st.cases[keyOf('c3')].seats[0].status = 'void';
  r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length + r.skipped.length + r.redraws.length, 0);
});

test('FF-23: a receipt sealed after the reveal is never evidence', async () => {
  const k = new KitStore();
  const req = commit('reveal'), counted = commit('counted');
  const b = k.batch('nr', 0, [{ request_commit: req, response_commit: counted, after_slot: 900 }, { request_commit: req, response_commit: commit('griefer streamed'), flags: 2 | 1, after_slot: 1000 }, { request_commit: req, response_commit: commit('griefer'), after_slot: 950 }], { posted_slot: 1100 });
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  const st = stateWith([{ case: keyOf('c10'), seat: 0, request_commit: req, response_commit: counted, notary: b.notary, batch_seq: 0, leaf_index: 0, leaf: b.leaves[0], before_slot: 1000 }]); // posted at 1005
  const r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length + r.redraws.length, 0);
  assert.equal(r.skipped.filter(s => /FF-23/.test(s.why)).length, 2);
});
