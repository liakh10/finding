import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReceiptIndex } from '../lib/receipts.mjs';
import { hunt, earlier } from '../lib/hunter.mjs';
import { rootFromPath, leafOf } from '../../indexer/lib/apostille-log.mjs';
import { equal, fromHex } from '../../indexer/lib/bytes.mjs';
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

test('the hunter finds an earlier different answer, ignores honest retries, later calls and repeats', async () => {
  const k = new KitStore();
  const req = commit('seat-0-request'), good = commit('answer-A'), other = commit('answer-B');
  const reqErr = commit('seat-1-request');
  // batch 0: the lucky-draw victim (earlier, different answer) and an unrelated receipt
  k.batch('notary1', 0, [{ request_commit: commit('unrelated'), response_commit: commit('x') }, { request_commit: req, response_commit: other }], { posted_slot: 900 });
  // batch 1: the counted answer, a later re-draw of seat 0, and seat 1's error receipt (bit5) then its counted retry
  const b1 = k.batch('notary1', 1, [
    { request_commit: req, response_commit: good },
    { request_commit: reqErr, response_commit: commit('529 overloaded'), flags: 2 | 32 },
    { request_commit: reqErr, response_commit: commit('answer-C') },
    { request_commit: req, response_commit: commit('later') },
    { request_commit: req, response_commit: good },
  ], { posted_slot: 1000 });
  const caseKey = keyOf('case1');
  const state = stateWith([
    { case: caseKey, seat: 0, request_commit: req, response_commit: good, notary: b1.notary, batch_seq: 1, leaf_index: 0, leaf: b1.leaves[0], before_slot: 1000 },
    { case: caseKey, seat: 1, request_commit: reqErr, response_commit: commit('answer-C'), notary: b1.notary, batch_seq: 1, leaf_index: 2, leaf: b1.leaves[2], before_slot: 1000 },
  ]);
  const ix = new ReceiptIndex({ store: k.root });
  assert.equal(await ix.update(), 7);
  assert.equal(await ix.update(), 0, 'closed batches are read once');
  const r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length, 1);
  const f = r.found[0];
  assert.equal(f.seat, 0); assert.equal(f.earlier.seq, '0'); assert.equal(f.earlier.index, 1); assert.equal(f.earlier.response_commit, other);
  const leaf = leafOf(f.evidence.receipt);
  assert.ok(equal(rootFromPath(leaf, 1, 2, f.evidence.proof), k.onchain[`${b1.notary}/0`].root), 'the proof verifies against the on-chain root');
  assert.ok(r.skipped.some(s => s.id.endsWith('/1') && /honest retry/.test(s.why)), 'the 529 before seat 1 is an honest retry');
  const r2 = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store, includeErrors: true });
  assert.equal(r2.found.length, 2, 'with includeErrors the error receipt would count');
});

test('cross-notary: posted slot decides; an unposted batch is pending; a withheld batch is refused', async () => {
  const k = new KitStore();
  const req = commit('cross'), counted = commit('counted');
  const a = k.batch('nA', 0, [{ request_commit: req, response_commit: counted }], { posted_slot: 2000 });
  k.batch('nB', 7, [{ request_commit: req, response_commit: commit('earlier on B') }], { posted_slot: 1500 });
  k.batch('nC', 3, [{ request_commit: req, response_commit: commit('not posted') }]);
  const state = stateWith([{ case: keyOf('c2'), seat: 0, request_commit: req, response_commit: counted, notary: a.notary, batch_seq: 0, leaf_index: 0, leaf: a.leaves[0], before_slot: 2000 }]);
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  let r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length, 1); assert.equal(r.found[0].earlier.notary, keyOf('nB'));
  assert.ok(r.pending.some(p => p.x.notary === keyOf('nC')));
  // the B batch on chain has another root (the store lies): no proof from it
  k.onchain[`${keyOf('nB')}/7`].root = new Uint8Array(32).fill(9);
  r = await hunt({ state, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length, 0);
  assert.ok(r.skipped.some(s => /does not hash/.test(s.why)));
});

test('another model under the same commit is never evidence; void seats are not hunted', async () => {
  const k = new KitStore();
  const req = commit('m'), counted = commit('c');
  k.batch('n1', 0, [{ request_commit: req, response_commit: commit('gpt said'), provider_id: 2, endpoint_id: 2, model: 'gpt-6-mini' }], { posted_slot: 10 });
  const b = k.batch('n1', 1, [{ request_commit: req, response_commit: counted }], { posted_slot: 20 });
  const ix = new ReceiptIndex({ store: k.root });
  await ix.update();
  const st = stateWith([{ case: keyOf('c3'), seat: 0, request_commit: req, response_commit: counted, notary: b.notary, batch_seq: 1, leaf_index: 0, leaf: b.leaves[0], before_slot: 20 }]);
  let r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length, 0); assert.ok(r.skipped.some(s => /other provider/.test(s.why)));
  st.cases[keyOf('c3')].seats[0].status = 'void';
  r = await hunt({ state: st, index: ix, apostille: k.apostille(), store: ix.store });
  assert.equal(r.found.length + r.skipped.length, 0);
});
