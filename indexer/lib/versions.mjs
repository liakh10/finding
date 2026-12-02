/* Names for reported model versions (census by version): the receipt's model_reported string from Apostille's public log
   store (a local directory or an HTTP mirror, CONTRACT §6 of Apostille), matched by sha256 to the seat's model_reported_hash. */
import { storeFrom, receiptAt } from './apostille-log.mjs';
import { sha256, hex, enc } from './bytes.mjs';

export async function nameVersions(state, storeSpec, { max = 200 } = {}) {
  const store = typeof storeSpec === 'string' ? storeFrom(storeSpec) : storeSpec;
  state.versions ||= {};
  let n = 0;
  for (const c of Object.values(state.cases)) {
    for (const seat of [...c.seats, ...(c.review?.seats || [])]) {
      if (n >= max) return n;
      const h = seat.model_reported_hash;
      if (!h || state.versions[h] || !seat.receipt) continue;
      const r = await receiptAt(store, seat.receipt.notary, seat.receipt.batch_seq, seat.receipt.leaf_index).catch(() => null);
      if (!r) continue;
      if (hex(sha256(enc.encode(r.receipt.model_reported))) === h) { state.versions[h] = r.receipt.model_reported; n++; }
    }
  }
  return n;
}
