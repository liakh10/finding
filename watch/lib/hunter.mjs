/* The cherry-pick hunter (CONTRACT §5, SPEC trust point 3). For every counted sealed seat in the indexer's state, it looks in
   Apostille's public log for another receipt under the seat's request_commit with a different response_commit that came
   EARLIER than the counted one:
     same notary  → (batch_seq, leaf_index) smaller;
     other notary → its batch was posted on chain in a slot before the counted batch's (`before_slot`).
   Only proofs the program can check are kept: the earlier batch is on chain (a ring entry or a known epoch), and the store's
   leaves hash to the on-chain root. Policy (BOARD 2026-12-02): an earlier receipt with flags bit5 (upstream_error: non-2xx, error
   event, incomplete stream) is an honest retry and is never used, unless `includeErrors`; the earlier receipt must name the same
   provider, endpoint and model as the counted one. The result is a list of findings, each with the evidence a
   `prove_cherry_pick` transaction carries (receipt bytes, inclusion path, and the epoch hop when the batch left the ring). */
import { readBatch, inclusionPath, rootFromPath, FLAG_UPSTREAM_ERROR, leafOf, decodeReceipt } from '../../indexer/lib/apostille-log.mjs';
import { hex, equal, fromHex } from '../../indexer/lib/bytes.mjs';

const lt = (a, b) => (a < b ? true : a > b ? false : null);
export function earlier(x, counted) {
  if (x.notary === counted.notary) {
    const s = lt(BigInt(x.seq), BigInt(counted.batch_seq));
    if (s !== null) return s;
    return x.index < Number(counted.leaf_index);
  }
  if (x.posted_slot === null || x.posted_slot === undefined) return null; // unknown yet
  return BigInt(x.posted_slot) < BigInt(counted.before_slot);
}

/** counted sealed seats (bench and Full Court) from the indexer state */
export function countedSeats(state) {
  const out = [];
  for (const c of Object.values(state.cases)) {
    const panels = [[c.seats, 0], [c.review?.seats || [], 16]];
    for (const [list, base] of panels) for (const s of list) {
      if (s.status !== 'sealed' || !s.request_commit || !s.receipt) continue;
      out.push({ case: c.case, seat: s.seat, code: base + s.seat, clerk: s.clerk, template: s.template, request_commit: s.request_commit, response_commit: s.response_commit, ...s.receipt, posted_slot: s.posted_slot });
    }
  }
  return out;
}

/**
 * @param state   indexer state (cases with seats)
 * @param index   ReceiptIndex
 * @param apostille { batch(notary, seq) → {root(hex|bytes), size, posted_slot, in_ring, epoch?} | null }
 * @param store   Apostille log store (for the receipt bytes and the inclusion path)
 * @returns {found: [...], pending: [...], skipped: [...]} — found items carry `evidence`
 */
export async function hunt({ state, index, apostille, store, includeErrors = false, done = new Set() }) {
  const found = [], pending = [], skipped = [];
  for (const seat of countedSeats(state)) {
    const id = `${seat.case}/${seat.code}`;
    if (done.has(id)) continue;
    const rows = index.under(seat.request_commit);
    if (rows.length < 2) continue;
    const counted = rows.find(r => r.notary === seat.notary && r.seq === BigInt(seat.batch_seq) && r.index === Number(seat.leaf_index));
    const cands = [];
    for (const x of rows) {
      if (x === counted) continue;
      if (x.response_commit === seat.response_commit) continue; // the same answer again is no cherry-pick
      if (counted && (x.provider_id !== counted.provider_id || x.endpoint_id !== counted.endpoint_id || x.model_hash !== counted.model_hash)) { skipped.push({ id, why: 'other provider, endpoint or model', x: pos(x) }); continue; }
      if ((x.flags & FLAG_UPSTREAM_ERROR) && !includeErrors) { skipped.push({ id, why: 'earlier receipt is an upstream error (honest retry)', x: pos(x) }); continue; }
      const b = await apostille.batch(x.notary, x.seq);
      const e = earlier({ ...x, posted_slot: b?.posted_slot ?? null }, seat);
      if (e === null) { pending.push({ id, why: 'earlier batch not on chain yet', x: pos(x) }); continue; }
      if (!e) continue;
      cands.push({ x, b });
    }
    if (!cands.length) continue;
    // the earliest candidate makes the strongest proof
    cands.sort((p, q) => (p.x.notary === q.x.notary ? (p.x.seq === q.x.seq ? p.x.index - q.x.index : p.x.seq < q.x.seq ? -1 : 1) : (BigInt(p.b.posted_slot) < BigInt(q.b.posted_slot) ? -1 : 1)));
    let made = null;
    for (const { x, b } of cands) {
      const ev = await evidence(store, x, b);
      if (ev.ok && ev.needs_epoch) { pending.push({ id, why: 'earlier batch left the ring and its epoch is not folded yet', x: pos(x) }); continue; }
      if (ev.ok) { made = { x, ev }; break; }
      skipped.push({ id, why: ev.why, x: pos(x) });
    }
    if (made) found.push({ id, case: seat.case, seat: seat.code, clerk: seat.clerk, counted: { notary: seat.notary, batch_seq: String(seat.batch_seq), leaf_index: Number(seat.leaf_index), leaf: seat.leaf, response_commit: seat.response_commit, before_slot: String(seat.before_slot) }, earlier: { ...pos(made.x), response_commit: made.x.response_commit, flags: made.x.flags }, evidence: made.ev });
  }
  return { found, pending, skipped };
}
const pos = x => ({ notary: x.notary, seq: String(x.seq), index: x.index });

/** receipt bytes + inclusion path, checked against the on-chain root (ring) or carried with the epoch hop */
export async function evidence(store, x, b) {
  const batch = await readBatch(store, x.notary, x.seq);
  if (!batch) return { ok: false, why: 'batch not in the log store' };
  const receipt = batch.receipts[x.index];
  if (!receipt) return { ok: false, why: 'index outside the stored batch' };
  const leaf = leafOf(receipt);
  const root = b.root instanceof Uint8Array ? b.root : fromHex(b.root, 32);
  if (batch.leaves.length !== Number(b.size) || !equal(batch.root, root)) return { ok: false, why: 'stored batch does not hash to the on-chain root' };
  const proof = inclusionPath(batch.leaves, x.index);
  if (!equal(rootFromPath(leaf, x.index, batch.leaves.length, proof), root)) return { ok: false, why: 'internal: path does not verify' };
  const r = decodeReceipt(receipt);
  return {
    ok: true, receipt, leaf: hex(leaf), proof, epoch: b.in_ring ? null : b.epoch ?? null, needs_epoch: !b.in_ring && !b.epoch,
    request_commit: hex(r.request_commit), response_commit: hex(r.response_commit), flags: r.flags,
  };
}
