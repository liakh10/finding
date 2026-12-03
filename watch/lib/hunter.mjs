/* The cherry-pick hunter (CONTRACT §5, SPEC trust point 3, program vectors v2). With salt v2 every clerk has exactly one request
   commit per seat; any other sealed receipt under a counted seat's commit is a redraw by that clerk. The hunter reads Apostille's
   public log (receipt index by request_commit), checks each extra receipt against the on-chain batch root (ring, or an epoch hop),
   and classifies it, with no ordering (FF-04):
     streamed (bit0)         → slashable evidence by itself (a counted seat is never streamed)
     different letter        → slashable, when the response bytes are in the store's opt-in published.jsonl
     same letter             → nothing to prove
     redraw (bytes unknown)  → reported; provable only by a `void_redraw` kind if the program adopts it (BOARD 2026-12-02)
   Never evidence: a receipt sealed after the post revealed the salt (after_slot + 64 ≥ the post's slot, FF-23), a receipt with bit5 (upstream_error: honest retry after a provider error, unless `includeErrors`), another
   provider/endpoint/model, a batch whose stored leaves do not hash to the on-chain root, a batch not on chain yet (pending). */
import { readBatch, inclusionPath, rootFromPath, FLAG_UPSTREAM_ERROR, leafOf, decodeReceipt } from '../../indexer/lib/apostille-log.mjs';
export const FLAG_STREAMED = 1;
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
      out.push({ case: c.case, seat: s.seat, code: base + s.seat, clerk: s.clerk, option: s.option, template: s.template, request_commit: s.request_commit, response_commit: s.response_commit, ...s.receipt, posted_slot: s.posted_slot });
    }
  }
  return out;
}

/**
 * Evidence rule (program vectors v2, FF-03/FF-04; no ordering): another receipt under the counted seat's request commit with
 * bit5 (upstream_error) clear that is either streamed (bit0: a counted seat is never streamed, so a streamed one is a redraw by
 * itself) or whose response bytes read a DIFFERENT letter. Response bytes come from the store's opt-in `published.jsonl`
 * (Apostille's Register) when present; otherwise the receipt is a `redraw` the public log shows but cannot prove the letter of
 * (BOARD 2026-12-02: proposed `void_redraw`).
 * @param state     indexer state (cases with seats)
 * @param index     ReceiptIndex
 * @param apostille { batch(notary, seq) → {root, size, posted_slot, in_ring, epoch?, epoch_account?} | null }
 * @param store     Apostille log store
 * @param readLetter optional async ({seat, response, receipt}) → option number | null (the program's readAnswer on the seat's template)
 * @returns {found, redraws, pending, skipped}; found items carry `kind` ('streamed' | 'different_letter') and `evidence`
 */
export async function hunt({ state, index, apostille, store, includeErrors = false, done = new Set(), readLetter = null, revealMargin = Number(process.env.FOF_EVIDENCE_GAP || 64) }) {
  const found = [], redraws = [], pending = [], skipped = [];
  for (const seat of countedSeats(state)) {
    const id = `${seat.case}/${seat.code}`;
    if (done.has(id)) continue;
    const rows = index.under(seat.request_commit);
    if (rows.length < 2) continue;
    const counted = rows.find(r => r.notary === seat.notary && r.seq === BigInt(seat.batch_seq) && r.index === Number(seat.leaf_index));
    let made = null;
    for (const x of rows) {
      if (x === counted) continue;
      if (x.response_commit === seat.response_commit) continue; // the same bytes again: no second answer (program: NotACherryPick)
      if (counted && (x.provider_id !== counted.provider_id || x.endpoint_id !== counted.endpoint_id || x.model_hash !== counted.model_hash)) { skipped.push({ id, why: 'other provider, endpoint or model', x: pos(x) }); continue; }
      // FF-23: once the post reveals the salt anyone can seal under the commit; only receipts sealed before the reveal are the clerk's
      if (seat.posted_slot !== null && seat.posted_slot !== undefined && x.after_slot + BigInt(revealMargin) >= BigInt(seat.posted_slot)) { skipped.push({ id, why: 'sealed after the reveal (FF-23): anyone could have made it', x: pos(x) }); continue; }
      if ((x.flags & FLAG_UPSTREAM_ERROR) && !includeErrors) { skipped.push({ id, why: 'upstream error receipt (honest retry)', x: pos(x) }); continue; }
      const b = await apostille.batch(x.notary, x.seq);
      if (!b) { pending.push({ id, why: 'batch not on chain yet', x: pos(x) }); continue; }
      const ev = await evidence(store, x, b);
      if (!ev.ok) { skipped.push({ id, why: ev.why, x: pos(x) }); continue; }
      if (ev.needs_epoch) { pending.push({ id, why: 'batch left the ring and its epoch is not folded yet', x: pos(x) }); continue; }
      const info = { x: { ...pos(x), response_commit: x.response_commit, flags: x.flags, earlier: earlier({ ...x, posted_slot: b.posted_slot }, seat) }, ev };
      if (x.flags & FLAG_STREAMED) { made = { kind: 'streamed', ...info }; break; }
      const response = await publishedResponse(store, x);
      if (response && readLetter) {
        const letter = await readLetter({ seat, response, receipt: ev.receipt }).catch(() => null);
        if (letter !== null && letter !== undefined && letter !== seat.option) { made = { kind: 'different_letter', ...info, ev: { ...ev, response } }; break; }
      }
      // any other sealed answer under the seat's one commit: a redraw (program 10e19b7: voids the vote, no slash)
      if (!made) made = { kind: 'redraw', ...info };
      redraws.push({ id, case: seat.case, seat: seat.code, clerk: seat.clerk, ...info.x, evidence: ev });
    }
    if (made) found.push({ id, kind: made.kind, case: seat.case, seat: seat.code, clerk: seat.clerk, counted: { notary: seat.notary, batch_seq: String(seat.batch_seq), leaf_index: Number(seat.leaf_index), leaf: seat.leaf, response_commit: seat.response_commit, before_slot: String(seat.before_slot) }, other: made.x, evidence: made.ev });
  }
  return { found, redraws, pending, skipped };
}

/** the opt-in plaintext of one receipt (published.jsonl {"index","salt","request","response"}), as canonical response bytes */
export async function publishedResponse(store, x) {
  let raw = null;
  try { raw = await store.get(`${x.notary}/${x.seq}/published.jsonl`); } catch { return null; }
  if (!raw) return null;
  const { jcsBytes } = await import('../../clerk/lib/json.mjs');
  for (const line of Buffer.from(raw).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o.index === x.index && o.response) return new Uint8Array(jcsBytes(o.response)); } catch { /* torn line */ }
  }
  return null;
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
