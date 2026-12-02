import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ApostilleReader, parseRing, batchLeaf } from '../lib/apostille-chain.mjs';
import { IdlCoder } from '../../indexer/lib/idl.mjs';
import { findPda, fromB58, sha256, u64le, concat, b58, equal } from '../../indexer/lib/bytes.mjs';
import { merkleRoot, rootFromPath } from '../../indexer/lib/apostille-log.mjs';
import { batchLeaf as refBatchLeaf } from '../../vendor/apostille/bytes.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('../../vendor/apostille/apostille.json', import.meta.url)));
const PID = idl.address;
const coder = new IdlCoder(idl);
const zero = (t) => {
  if (typeof t === 'string') return ['pubkey', 'publicKey'].includes(t) ? b58(new Uint8Array(32)) : ['u64', 'i64', 'u128'].includes(t) ? 0n : t === 'bool' ? false : 0;
  if (t.array) return t.array[0] === 'u8' ? new Uint8Array(t.array[1]) : Array.from({ length: t.array[1] }, () => zero(t.array[0]));
  if (t.vec) return []; if (t.option) return null;
  const d = coder.typeDef(t.defined.name ?? t.defined); return Object.fromEntries(d.type.fields.map(f => [f.name, zero(f.type)]));
};
const account = (name, v) => concat(coder.accounts.get(name), coder.encode({ defined: { name } }, { ...zero({ defined: { name } }), ...v }));

function ringData(ring, entries) {
  const d = new Uint8Array(8 + 64 + ring * 96);
  new DataView(d.buffer).setUint32(40, ring, true);
  for (const e of entries) {
    const at = 72 + Number(e.seq % BigInt(ring)) * 96, dv = new DataView(d.buffer);
    dv.setBigUint64(at, e.seq, true); d.set(e.root, at + 8); dv.setUint32(at + 40, e.size, true); d[at + 44] = e.cosigns; d[at + 45] = 1;
    dv.setBigUint64(at + 48, e.posted_slot, true); d.set(e.signers_hash, at + 56);
  }
  return d;
}

test('batch leaf equals the vendored reference; ring parse; epoch hop rebuilt from snapshots verifies', async () => {
  const notary = b58(sha256('notary'));
  const bl = b58(sha256('batchlog'));
  const E = 4;
  const batches = Array.from({ length: 8 }, (_, i) => ({ seq: BigInt(i), root: sha256('root', String(i)), size: 3 + i, cosigns: i % 3, posted_slot: BigInt(100 + 10 * i), signers_hash: sha256('sh', String(i)) }));
  for (const b of batches) assert.ok(equal(batchLeaf(b.seq, b.size, b.root, b.posted_slot, b.cosigns, b.signers_hash), refBatchLeaf(b.seq, b.size, Buffer.from(b.root), b.posted_slot, b.cosigns, Buffer.from(b.signers_hash))));
  const accounts = new Map();
  accounts.set(findPda(['notary', fromB58(notary, 32)], PID)[0], { owner: PID, data: account('Notary', { key: notary, batch_log: bl, epoch_batches: E }) });
  accounts.set(bl, { owner: PID, data: ringData(4, batches.slice(0, 4)) }); // first the ring holds 0..3
  const rpc = { account: async k => accounts.get(k) ?? null };
  const rd = new ApostilleReader({ rpc, idl });
  const b2 = await rd.batch(notary, 2n);
  assert.equal(b2.in_ring, true); assert.equal(b2.posted_slot, 120n);
  assert.equal(parseRing(accounts.get(bl).data).entries.length, 4);
  // later the ring moved on to 4..7 and epoch 0 (seqs 0..3) was folded
  accounts.set(bl, { owner: PID, data: ringData(4, batches.slice(4, 8)) });
  const leaves = batches.slice(0, 4).map(b => batchLeaf(b.seq, b.size, b.root, b.posted_slot, b.cosigns, b.signers_hash));
  const epochAddr = findPda(['epoch', fromB58(notary, 32), u64le(0n)], PID)[0];
  accounts.set(epochAddr, { owner: PID, data: account('Epoch', { notary, n: 0n, root: merkleRoot(leaves), first_seq: 0n, count: 4 }) });
  await rd.refresh(notary);
  const old = await rd.batch(notary, 1n);
  assert.equal(old.in_ring, false);
  assert.equal(old.epoch_account, epochAddr);
  assert.ok(equal(rootFromPath(leaves[1], 1, 4, old.epoch.path), merkleRoot(leaves)));
  assert.equal(old.epoch.batch_size, 4); assert.equal(old.epoch.posted_slot, 110n);
  // a batch never seen while in the ring cannot be shown
  const rd2 = new ApostilleReader({ rpc, idl });
  assert.equal(await rd2.batch(notary, 1n), null);
});
