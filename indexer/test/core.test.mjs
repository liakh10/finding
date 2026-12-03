import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { IdlCoder, EVENT_IX_TAG } from '../lib/idl.mjs';
import { txEvents, logEvents } from '../lib/events.mjs';
import { findPda, b58, sha256, fromB58, fromHex, concat } from '../lib/bytes.mjs';
import { prng } from './sim.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('./fixtures/draft-idl.json', import.meta.url)));
const coder = new IdlCoder(idl);

test('PDA derivation equals web3.js on 64 vectors', () => {
  const v = JSON.parse(fs.readFileSync(new URL('./fixtures/pda-vectors.json', import.meta.url)));
  for (const x of v.vectors) {
    const [pda, bump] = findPda(x.seeds.map(h => fromHex(h)), v.program);
    assert.equal(pda, x.pda); assert.equal(bump, x.bump);
  }
});

test('base58 round-trips, leading zeros kept', () => {
  const r = prng(7);
  for (let i = 0; i < 500; i++) {
    const b = Uint8Array.from({ length: r.int(40) }, () => (r.chance(0.2) ? 0 : r.int(256)));
    assert.deepEqual(fromB58(b58(b)), b);
  }
});

function randomValue(type, r) {
  if (typeof type === 'string') {
    switch (type) {
      case 'u8': return r.int(256); case 'u16': return r.int(65536); case 'u32': return r.int(2 ** 32);
      case 'u64': return BigInt(r.int(2 ** 31)) * BigInt(r.int(2 ** 31) + 1);
      case 'bool': return r.chance(0.5);
      case 'pubkey': return b58(sha256(String(r.next())));
      case 'string': return ['', 'claude-haiku-5-5', 'Bench of Three ✓', 'x'.repeat(64)][r.int(4)];
      case 'bytes': return Uint8Array.from({ length: r.int(50) }, () => r.int(256));
    }
  }
  if (type.array) { const [t, n] = type.array; if (t === 'u8') return Uint8Array.from({ length: n }, () => r.int(256)); return Array.from({ length: n }, () => randomValue(t, r)); }
  if (type.vec) return Array.from({ length: r.int(6) }, () => randomValue(type.vec, r));
  if (type.option) return r.chance(0.5) ? null : randomValue(type.option, r);
  if (type.defined) { const t = coder.typeDef(type.defined.name ?? type.defined); return Object.fromEntries(t.type.fields.map(f => [f.name, randomValue(f.type, r)])); }
  throw new Error(JSON.stringify(type));
}

test('every draft event encodes and decodes back (2,000 random)', () => {
  const r = prng(11);
  for (let i = 0; i < 2000; i++) {
    const e = idl.events[r.int(idl.events.length)];
    const data = Object.fromEntries(coder.eventFields(e.name).map(f => [f.name, randomValue(f.type, r)]));
    const bytes = coder.encodeEvent(e.name, data);
    const back = coder.event(bytes);
    assert.equal(back.name, e.name);
    assert.deepEqual(back.data, data);
    if (coder.eventFields(e.name).length) assert.equal(coder.event(bytes.slice(0, bytes.length - 1)), null, 'truncated → null');
  }
});

test('the event-cpi tag is anchor\'s EVENT_IX_TAG little-endian', () => {
  assert.equal(Buffer.from(EVENT_IX_TAG).toString('hex'), 'e445a52e51cb9a1d');
});

test('foreign discriminators and garbage are not events', () => {
  assert.equal(coder.event(new Uint8Array(8)), null);
  assert.equal(coder.event(sha256('event:Unknown')), null);
  assert.equal(coder.event(new Uint8Array(3)), null);
});

const PID = idl.address, AP = '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym';
const ev = (name, data) => Buffer.from(coder.encodeEvent(name, data)).toString('base64');

test('log events: only the finding frame counts, nested frames and Apostille frames are skipped', () => {
  const a = { flags: 3 };
  const logs = [
    'Program ComputeBudget111111111111111111111111111111 invoke [1]', 'Program ComputeBudget111111111111111111111111111111 success',
    `Program ${PID} invoke [1]`, `Program ${AP} invoke [2]`, `Program data: ${ev('PausedSet', { flags: 9 })}`, `Program ${AP} success`,
    `Program data: ${ev('PausedSet', a)}`, `Program ${PID} success`,
    `Program ${AP} invoke [1]`, `Program data: ${ev('PausedSet', { flags: 7 })}`, `Program ${AP} success`,
    `Program SomeConsumer11111111111111111111111111111 invoke [1]`, `Program ${PID} invoke [2]`, `Program data: ${ev('PausedSet', { flags: 5 })}`, `Program ${PID} success`, `Program SomeConsumer11111111111111111111111111111 success`,
  ];
  const out = logEvents(logs, PID, coder);
  assert.deepEqual(out.map(e => e.data.flags), [3, 5]);
  assert.equal(out[1].caller, 'SomeConsumer11111111111111111111111111111');
});

test('event-cpi inner instructions decode, a copy in the logs is not counted twice', () => {
  const bytes = coder.encodeEvent('PausedSet', { flags: 4 });
  const tx = {
    transaction: { message: { accountKeys: ['payer1111111111111111111111111111111111111', PID], instructions: [{ programIdIndex: 1, accounts: [], data: '1' }] } },
    meta: { err: null, logMessages: [`Program ${PID} invoke [1]`, `Program data: ${Buffer.from(bytes).toString('base64')}`, `Program ${PID} invoke [2]`, `Program ${PID} success`, `Program ${PID} success`], innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, accounts: [], data: b58(concat(EVENT_IX_TAG, bytes)) }, { programIdIndex: 0, accounts: [], data: b58(concat(EVENT_IX_TAG, bytes)) }] }] },
  };
  const out = txEvents(tx, PID, coder);
  assert.equal(out.length, 1);
  assert.equal(out[0].via, 'cpi');
  tx.meta.err = { InstructionError: [0, 'x'] };
  assert.equal(txEvents(tx, PID, coder).length, 0, 'a failed transaction has no events');
});

test('fold: an overturn spends the finding bond; a redraw proof is no cheat; FindingRetallied replaces the finding', async () => {
  const { emptyState, apply } = await import('../lib/fold.mjs');
  const s = emptyState('p');
  const ctx = n => ({ sig: `s${n}`, slot: n });
  const k = b58(sha256('case'));
  apply(s, { name: 'CaseAsked', data: { case: k, asker: k, payer: k, nonce: 1n, record: k, record_hash: new Uint8Array(32), bench_id: 1, standard: 0, n_options: 2, seats: 1, mode: 0, answer_end_slot: 9n, review_slots: 9n, seat_fees: 1n, court_fee: 0n, finding_bond: 10n, fee_exempt: false, callback: null } }, ctx(1));
  assert.equal(s.cases[k].finding_bond, '10');
  apply(s, { name: 'SealedAnswerPosted', data: { case: k, seat: 0, court: false, clerk: k, designated: true, template: k, option: 0, grade: 2, notary: k, batch_seq: 0n, leaf_index: 0, leaf: new Uint8Array(32), before_slot: 1n, witnessed: false, salt: new Uint8Array(32), request_commit: new Uint8Array(32), response_commit: new Uint8Array(32), model_reported_hash: new Uint8Array(32), reasons_hash: new Uint8Array(32), usage_in: 1, usage_out: 1 } }, ctx(2));
  apply(s, { name: 'CaseTallied', data: { case: k, finding: k, option: 0, status: 1, standard: 0, weights: [1, 0, 0, 0, 0, 0], seated_weight: 1, answered: 1, lowest_grade: 2, provisional_slot: 3n, final_after_slot: 12n, refunded: 0n } }, ctx(3));
  apply(s, { name: 'CherryPickProven', data: { case: k, seat: 0, court: false, clerk: k, prover: k, slashed: false, to_prover: 0n, to_fund: 0n, refunded: 1n } }, ctx(4));
  assert.equal(s.counters.cheats, 0); assert.equal(s.counters.redraws, 1); assert.equal(s.cases[k].seats[0].void_reason, 'redraw');
  apply(s, { name: 'FindingRetallied', data: { case: k, option: 255, status: 4, votes: [0, 0, 0, 0, 0, 0], answered: 0, grade: 255 } }, ctx(5));
  assert.equal(s.cases[k].finding.status, 'no_finding'); assert.equal(s.cases[k].finding.option, null);
  apply(s, { name: 'ReviewRequested', data: { case: k, review: k, reviewer: k, deposit: 5n, stake: 2n, court_bench: 2, seats: 1, answer_end_slot: 20n } }, ctx(6));
  apply(s, { name: 'ReviewTallied', data: { case: k, review: k, original_option: 255, court_option: 1, overturned: true, status: 3, weights: [0, 1, 0, 0, 0, 0], reward: 0n, paid_from_bond: 3n, paid_from_fund: 0n, stake_to_clerks: 0n, stake_to_fund: 0n, refund_to_reviewer: 2n } }, ctx(7));
  assert.equal(s.cases[k].finding_bond, '0'); assert.equal(s.cases[k].finding.status, 'overturned'); assert.equal(s.cases[k].finding.final_after_slot, '7');
});

test('fold: SeatRedesignated moves the designation and charges the silent taker a miss', async () => {
  const { emptyState, apply } = await import('../lib/fold.mjs');
  const s = emptyState('p');
  const k = b58(sha256('case-r')), a = b58(sha256('clerk-a')), b = b58(sha256('clerk-b'));
  apply(s, { name: 'SeatsAssigned', data: { case: k, court: false, clerks: [a], seed: new Uint8Array(32), designated_until_slot: 10n, cranker: a, crank_fee: 0n } }, { sig: 's1', slot: 1 });
  apply(s, { name: 'SeatRedesignated', data: { case: k, seat: 0, court: false, phase: 1, clerks: [b, '11111111111111111111111111111111', '11111111111111111111111111111111'], missed: a, to_fund: 5n } }, { sig: 's2', slot: 11 });
  assert.equal(s.cases[k].seats[0].designated, b);
  assert.equal(s.clerks[a].misses, 1); assert.equal(s.counters.misses, 1); assert.equal(s.clerks[b].assigned, 1);
});
