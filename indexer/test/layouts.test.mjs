import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRecordV1, parseRecordAccount, parseAnswerPayload } from '../lib/layouts.mjs';
import { concat, u8, u32le, u64le, enc, sha256, fromB58 } from '../lib/bytes.mjs';

const u16 = n => Uint8Array.of(n & 255, n >> 8);
const recordV1 = (q, opts, r) => concat(u8(1), u16(enc.encode(q).length), enc.encode(q), u8(opts.length), ...opts.flatMap(o => [u8(enc.encode(o).length), enc.encode(o)]), u16(enc.encode(r).length), enc.encode(r));

test('Record v1 and the FOFREC01 account parse; the program vector hashes alike', () => {
  const raw = recordV1('Was it shipped?\nYes or no.', ['Yes', 'No', 'Cannot be determined'], 'log:\n\tshipped 3 units');
  assert.deepEqual(parseRecordV1(raw), { question: 'Was it shipped?\nYes or no.', options: ['Yes', 'No', 'Cannot be determined'], record: 'log:\n\tshipped 3 units' });
  assert.throws(() => parseRecordV1(concat(raw, u8(0))));
  assert.throws(() => parseRecordV1(raw.slice(0, raw.length - 1)));
  const head = new Uint8Array(156); head.set(enc.encode('FOFREC01')); new DataView(head.buffer).setUint32(84, raw.length, true); head[80] = 1;
  const caseKey = new Uint8Array(32).fill(7); head.set(caseKey, 92);
  const acc = parseRecordAccount(concat(head, raw, enc.encode('prompt bytes')));
  assert.equal(acc.options.length, 3); assert.equal(acc.locked, true); assert.equal(acc.layout, 1);
  const head2 = new Uint8Array(168); head2.set(enc.encode('FOFREC02')); new DataView(head2.buffer).setUint32(84, raw.length, true); head2[82] = 2;
  const acc2 = parseRecordAccount(concat(head2, raw, enc.encode('prompt')));
  assert.equal(acc2.layout, 2); assert.equal(acc2.prepared, true); assert.equal(acc2.record, 'log:\n\tshipped 3 units');
  const v = new URL('../../program/test/vectors.json', import.meta.url);
  if (fs.existsSync(v)) {
    const vec = JSON.parse(fs.readFileSync(v, 'utf8'));
    const c = vec.case;
    const rawHex = c?.record_bytes;
    if (rawHex) {
      const raw = Uint8Array.from(Buffer.from(rawHex, 'hex'));
      const parsed = parseRecordV1(raw);
      assert.equal(parsed.question, c.question); assert.deepEqual(parsed.options, c.options); assert.equal(parsed.record, c.record);
      assert.equal(Buffer.from(sha256('FOF-RECORD-1', raw)).toString('hex'), c.record_hash, 'record_hash = sha256("FOF-RECORD-1" ‖ Record v1)');
    }
  }
});

test('answer payload parses with and without an epoch hop', () => {
  const receipt = Uint8Array.from({ length: 300 }, (_, i) => i & 255);
  const proof = [sha256('a'), sha256('b')];
  const resp = enc.encode('{"body":{},"status":200,"v":1}');
  const p1 = concat(u16(receipt.length), receipt, u8(2), ...proof, u8(0), u32le(resp.length), resp);
  const a = parseAnswerPayload(p1);
  assert.deepEqual(a.receipt, receipt); assert.equal(a.proof.length, 2); assert.equal(a.epoch, null); assert.deepEqual(a.response, resp); assert.equal(a.length, p1.length);
  const p2 = concat(u16(receipt.length), receipt, u8(0), u8(1), u32le(7), u64le(123456n), u8(3), sha256('s'), u8(1), sha256('e'), u32le(0));
  const b = parseAnswerPayload(p2);
  assert.equal(b.epoch.batch_size, 7); assert.equal(b.epoch.posted_slot, 123456n); assert.equal(b.response.length, 0);
  assert.throws(() => parseAnswerPayload(p2.slice(0, 50)));
});

test('reasons come from the answer bytes only when they hash to reasons_hash', async () => {
  const { reasonsFrom } = await import('../lib/views.mjs');
  const reply = JSON.stringify({ finding: 'A', reasons: 'The email of 14 March attached the "final" report.' });
  const escaped = JSON.stringify(reply).slice(1, -1);
  const resp = `{"body":{"content":[{"text":"${escaped}","type":"text"}],"stop_reason":"end_turn"},"status":200,"v":1}`;
  const h = Buffer.from(sha256(Buffer.from(escaped, 'utf8'))).toString('hex');
  const b64 = Buffer.from(resp).toString('base64');
  assert.equal(reasonsFrom(b64, '"content":[{"text":"', h), 'The email of 14 March attached the "final" report.');
  assert.equal(reasonsFrom(b64, '"content":[{"text":"', '00'.repeat(32)), null);
});
