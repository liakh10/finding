/* Apostille's on-chain side, as the hunter reads it (Apostille CONTRACT §1/§6; read-only, by address, no scans):
   Notary (IDL account at ["notary", key]), its BatchLog ring (raw layout: header 64 at 8, entries of 96 at 72 + (seq % RING)·96:
   seq u64 · root 32 · size u32 · cosigns u8 · state u8 (1 posted) · pad 2 · posted_slot u64 · signers_hash 32 · bond_sum u64), and Epoch
   accounts (["epoch", notary, u64 n]) for batches that left the ring. Ring entries are snapshotted while they are visible, so an
   epoch hop can be rebuilt later from the batch leaves (APOSTILLE-BATCH-2) of the whole epoch. */
import { IdlCoder } from '../../indexer/lib/idl.mjs';
import { findPda, fromB58, b58, hex, sha256, u64le, u32le, u8, enc, equal, fromHex } from '../../indexer/lib/bytes.mjs';
import { inclusionPath, merkleRoot } from '../../indexer/lib/apostille-log.mjs';

export const APOSTILLE_ID = '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym';

export const batchLeaf = (seq, size, root, postedSlot, cosigns, signersHash) =>
  sha256(Uint8Array.of(0), 'APOSTILLE-BATCH-2', u64le(seq), u32le(size), root, u64le(postedSlot), u8(cosigns), signersHash);

export function parseRing(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const ring = dv.getUint32(40, true);
  const out = [];
  for (let i = 0; i < ring; i++) {
    const at = 72 + i * 96;
    if (at + 96 > data.length) break;
    if (data[at + 45] !== 1) continue;
    out.push({ seq: dv.getBigUint64(at, true), root: data.slice(at + 8, at + 40), size: dv.getUint32(at + 40, true), cosigns: data[at + 44], posted_slot: dv.getBigUint64(at + 48, true), signers_hash: data.slice(at + 56, at + 88) });
  }
  return { ring, entries: out };
}

export class ApostilleReader {
  constructor({ rpc, idl, programId = idl.address || APOSTILLE_ID, snapshots = {} }) {
    Object.assign(this, { rpc, programId });
    this.coder = new IdlCoder({ ...idl, address: programId });
    this.snap = snapshots; // "notary/seq" → {root hex, size, posted_slot, cosigns, signers_hash hex}
    this.rings = new Map(); // notary → {seqs Set} for this poll
    this.notaries = new Map();
  }
  pda(...seeds) { return findPda(seeds, this.programId)[0]; }
  async notary(key) {
    if (this.notaries.has(key)) return this.notaries.get(key);
    const a = await this.rpc.account(this.pda('notary', fromB58(key, 32)));
    const n = a && a.owner === this.programId ? this.coder.account('Notary', a.data) : null;
    this.notaries.set(key, n);
    return n;
  }
  /** re-read a notary's ring (call once per poll per notary): updates snapshots */
  async refresh(key) {
    this.notaries.delete(key);
    const n = await this.notary(key);
    if (!n) return null;
    const a = await this.rpc.account(n.batch_log);
    if (!a || a.owner !== this.programId) return null;
    const { entries } = parseRing(a.data);
    const seqs = new Set();
    for (const e of entries) {
      this.snap[`${key}/${e.seq}`] = { root: hex(e.root), size: e.size, posted_slot: String(e.posted_slot), cosigns: e.cosigns, signers_hash: hex(e.signers_hash) };
      seqs.add(String(e.seq));
    }
    this.rings.set(key, seqs);
    return n;
  }
  /** {root, size, posted_slot, in_ring, epoch?, epoch_account?} or null when the batch was never seen on chain */
  async batch(notary, seq) {
    if (!this.rings.has(notary)) await this.refresh(notary);
    const k = `${notary}/${seq}`;
    const s = this.snap[k];
    if (!s) return null;
    const inRing = this.rings.get(notary)?.has(String(seq)) ?? false;
    const out = { root: fromHex(s.root, 32), size: s.size, posted_slot: BigInt(s.posted_slot), in_ring: inRing };
    if (!inRing) Object.assign(out, await this.epochHop(notary, BigInt(seq)));
    return out;
  }
  async epochHop(notary, seq) {
    const n = await this.notary(notary);
    if (!n) return {};
    const E = BigInt(n.epoch_batches);
    const k = seq / E;
    const addr = this.pda('epoch', fromB58(notary, 32), u64le(k));
    const a = await this.rpc.account(addr);
    if (!a || a.owner !== this.programId) return {};
    const ep = this.coder.account('Epoch', a.data);
    const first = BigInt(ep.first_seq);
    const leaves = [];
    let me = null;
    for (let s = first; s < first + BigInt(ep.count); s++) {
      const b = this.snap[`${notary}/${s}`];
      if (!b) return {};
      const root = fromHex(b.root, 32), sh = fromHex(b.signers_hash, 32);
      leaves.push(batchLeaf(s, b.size, root, BigInt(b.posted_slot), b.cosigns, sh));
      if (s === seq) me = { batch_size: b.size, posted_slot: BigInt(b.posted_slot), cosigns: b.cosigns, signers_hash: sh };
    }
    if (!me || !leaves.length || !equal(merkleRoot(leaves), Uint8Array.from(ep.root))) return {};
    return { epoch: { ...me, path: inclusionPath(leaves, Number(seq - first)) }, epoch_account: addr };
  }
}
