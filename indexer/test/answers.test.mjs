import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IdlCoder } from '../lib/idl.mjs';
import { Indexer } from '../lib/indexer.mjs';
import { route } from '../lib/server.mjs';
import { FakeChain, World, keyFrom } from './sim.mjs';
import { concat, u8, u32le, sha256, enc } from '../lib/bytes.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('./fixtures/draft-idl.json', import.meta.url)));
const u16 = n => Uint8Array.of(n & 255, n >> 8);

test('answer payloads rebuilt from write_answer_chunk data, across a restart, served per case', async () => {
  const chain = new FakeChain(idl);
  const w = new World(chain, 5);
  w.setup(); w.play(2);
  const caseKey = w.cases[0].caseKey;
  const clerk = keyFrom('clerk', 0);
  const answer = keyFrom('answer-buffer');
  const receipt = Uint8Array.from({ length: 290 }, (_, i) => (i * 7) & 255);
  const response = enc.encode(`{"body":{"content":[{"text":"{\\"finding\\":\\"A\\"}"}]},"status":200,"v":1}`.repeat(20));
  const payload = concat(u16(receipt.length), receipt, u8(1), sha256('p'), u8(0), u32le(response.length), response);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'finding-ans-')), 'state.json');
  let ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, stateFile: file });
  await ix.poll();
  const half = 600;
  for (const [off, part] of [[0, payload.slice(0, half)]]) {
    const d = chain.coder.instruction('write_answer_chunk', { offset: off, bytes: part }, { owner: clerk, answer });
    chain.push([], { ix: { name: 'write_answer_chunk', keys: d.keys.map(k => k.pubkey), data: d.data } });
  }
  await ix.poll();
  ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, stateFile: file }); // restart between chunks
  const d2 = chain.coder.instruction('write_answer_chunk', { offset: half, bytes: payload.slice(half) }, { owner: clerk, answer });
  chain.push([], { ix: { name: 'write_answer_chunk', keys: d2.keys.map(k => k.pubkey), data: d2.data } });
  const post = chain.coder.instruction('post_sealed_answer', { seat: 0 }, { clerk, case: caseKey, answer });
  const t = w.templates[0];
  chain.push([{ name: 'SealedAnswerPosted', data: { case: caseKey, seat: 0, court: false, clerk, designated: true, template: t.key, option: 0, grade: 2, notary: keyFrom('notary', 2), batch_seq: 9n, leaf_index: 0, leaf: sha256('l'), before_slot: 1n, witnessed: true, request_commit: sha256('r'), response_commit: sha256('s'), model_reported_hash: sha256('m'), reasons_hash: sha256('w'), usage_in: 1, usage_out: 1 } }], { ix: { name: 'post_sealed_answer', keys: post.keys.map(k => k.pubkey), data: post.data } });
  await ix.poll({ compare: false });
  const [code, body] = route(ix.state, 'GET', `/state/cases/${caseKey}/answers`, { answersDir: path.join(path.dirname(file), 'answers') });
  assert.equal(code, 200);
  const a = body.seats['0'];
  assert.equal(a.receipt_hex, Buffer.from(receipt).toString('hex'));
  assert.equal(Buffer.from(a.response_b64, 'base64').toString(), Buffer.from(response).toString());
  assert.equal(a.proof.length, 1);
  assert.equal(ix.buffers.size, 0, 'the buffer is dropped once posted');
});
