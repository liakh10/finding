/* A synthetic Apostille log store (the layout Apostille's gateway writes) and a fake on-chain side, for the hunter's tests. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeReceipt } from '../../vendor/apostille/bytes.mjs';
import { leafOf, merkleRoot } from '../../indexer/lib/apostille-log.mjs';
import { b58, sha256, fromB58, hex } from '../../indexer/lib/bytes.mjs';

export const keyOf = s => b58(sha256('watch-kit', s));

export class KitStore {
  constructor() { this.root = fs.mkdtempSync(path.join(os.tmpdir(), 'finding-log-')); this.batches = {}; this.onchain = {}; }
  /** receipts: [{request_commit, response_commit, flags?, model?}] → a closed batch; returns [{leaf, receipt}] */
  batch(notaryName, seq, receipts, { posted_slot = null } = {}) {
    const notary = keyOf(notaryName);
    const bytes = receipts.map((r, i) => encodeReceipt({
      notary: Buffer.from(fromB58(notary, 32)), batch_seq: seq, leaf_index: i, provider_id: r.provider_id ?? 1, endpoint_id: r.endpoint_id ?? 1,
      model_requested: r.model ?? 'claude-haiku-5-5', model_reported: r.model ?? 'claude-haiku-5-5-20261015',
      request_commit: Buffer.from(r.request_commit, 'hex'), response_commit: Buffer.from(r.response_commit, 'hex'), usage_in: 900, usage_out: 50,
      provider_request_id_hash: Buffer.alloc(32), tls_spki_hash: Buffer.alloc(32, 1), after_blockhash: Buffer.alloc(32, 2), after_slot: r.after_slot ?? 100 + seq,
      t_start_ms: 0, t_end_ms: 1, tab: Buffer.alloc(32), flags: (r.flags ?? 2) | (1 << 3),
    }));
    const dir = path.join(this.root, notary, String(seq));
    fs.mkdirSync(dir, { recursive: true });
    const recs = Buffer.concat(bytes.flatMap(b => { const l = Buffer.alloc(2); l.writeUInt16LE(b.length); return [l, b]; }));
    fs.writeFileSync(path.join(dir, 'receipts.bin'), recs);
    const leaves = bytes.map(b => leafOf(new Uint8Array(b)));
    const root = merkleRoot(leaves);
    fs.writeFileSync(path.join(dir, 'head.json'), JSON.stringify({ v: 1, notary, seq: String(seq), size: leaves.length, root: hex(root) }));
    if (posted_slot !== null) this.onchain[`${notary}/${seq}`] = { root, size: leaves.length, posted_slot: BigInt(posted_slot), in_ring: true };
    return { notary, leaves: leaves.map(hex), root };
  }
  apostille() { return { batch: async (n, s) => this.onchain[`${n}/${s}`] ?? null }; }
}

export const commit = s => hex(sha256(s));

/** an indexer state with one counted sealed seat */
export function stateWith(seats) {
  const cases = {};
  for (const s of seats) {
    const c = cases[s.case] ||= { case: s.case, seats: [], review: null };
    c.seats[s.seat] = { seat: s.seat, option: s.option ?? 0, status: s.status ?? 'sealed', clerk: s.clerk ?? keyOf('clerk'), template: keyOf('t'), request_commit: s.request_commit, response_commit: s.response_commit, receipt: { notary: s.notary, batch_seq: String(s.batch_seq), leaf_index: s.leaf_index, leaf: s.leaf, before_slot: String(s.before_slot) }, posted_slot: s.before_slot + 5 };
  }
  for (const c of Object.values(cases)) c.seats = Array.from(c.seats, (x, i) => x ?? { seat: i, status: 'open' });
  return { cases };
}
