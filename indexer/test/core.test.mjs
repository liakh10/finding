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
