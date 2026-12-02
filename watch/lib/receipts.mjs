/* The receipt index the cherry-pick hunter needs: every receipt in Apostille's public log store, by request_commit
   (Apostille CONTRACT §3/§6). Closed batches never change, so each (notary, seq) is read once; a cursor per notary remembers
   the next seq. Kept: position, response_commit, flags, provider/endpoint, the model hash and after_slot (for pruning).
   A local store lists its notaries; an HTTP mirror lists none, so the hunter also walks every notary the counted seats name. */
import fs from 'node:fs';
import path from 'node:path';
import { storeFrom, readBatch, decodeReceipt } from '../../indexer/lib/apostille-log.mjs';
import { b58, hex, sha256, enc } from '../../indexer/lib/bytes.mjs';

export class ReceiptIndex {
  constructor({ store, file = null, log = () => {} }) {
    this.store = typeof store === 'string' ? storeFrom(store) : store;
    Object.assign(this, { file, log });
    this.data = { v: 1, cursors: {}, by: {}, count: 0, bad: [] };
    if (file) { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (d.v === 1) this.data = d; } catch { /* fresh */ } }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  /** read every closed batch not seen yet; `notaries` adds names an HTTP mirror cannot list */
  async update(notaries = []) {
    const listed = (await this.store.notaries?.()) || [];
    const all = [...new Set([...listed, ...notaries])];
    let added = 0;
    for (const notary of all) {
      const known = (await this.store.seqs?.(notary)) || null;
      let seq = BigInt(this.data.cursors[notary] ?? (known?.[0] ?? 0n));
      for (;;) {
        if (known && !known.some(s => s === seq)) {
          const next = known.find(s => s > seq);
          if (next === undefined) break;
          seq = next;
        }
        const b = await readBatch(this.store, notary, seq).catch(e => { this.log(`batch ${notary}/${seq}: ${e.message}`); return null; });
        if (!b) break; // open (no head.json yet) or missing: the cursor waits here
        b.receipts.forEach((bytes, i) => {
          let r;
          try { r = decodeReceipt(bytes); } catch (e) { if (this.data.bad.length < 100) this.data.bad.push({ notary, seq: String(seq), index: i, error: e.message }); return; }
          if (b58(r.notary) !== notary || r.batch_seq !== seq || r.leaf_index !== i) { if (this.data.bad.length < 100) this.data.bad.push({ notary, seq: String(seq), index: i, error: 'position fields disagree with the store' }); return; }
          const k = hex(r.request_commit);
          (this.data.by[k] ||= []).push([notary, String(seq), i, hex(r.response_commit), r.flags, r.provider_id, r.endpoint_id, hex(sha256(enc.encode(r.model_requested))), String(r.after_slot)]);
          this.data.count++; added++;
        });
        seq += 1n;
        this.data.cursors[notary] = String(seq);
      }
    }
    if (added) this.log(`receipt index: +${added} (${this.data.count})`);
    return added;
  }

  /** receipts under one request commit: [{notary, seq, index, response_commit, flags, provider_id, endpoint_id, model_hash, after_slot}] */
  under(requestCommitHex) {
    return (this.data.by[requestCommitHex] || []).map(([notary, seq, index, response_commit, flags, provider_id, endpoint_id, model_hash, after_slot]) =>
      ({ notary, seq: BigInt(seq), index, response_commit, flags, provider_id, endpoint_id, model_hash, after_slot: BigInt(after_slot) }));
  }

  /** drop receipts older than a slot horizon (nothing before it can still be proven) */
  prune(minAfterSlot) {
    let n = 0;
    for (const [k, list] of Object.entries(this.data.by)) {
      const keep = list.filter(x => BigInt(x[8]) >= BigInt(minAfterSlot));
      n += list.length - keep.length;
      if (keep.length) this.data.by[k] = keep; else delete this.data.by[k];
    }
    this.data.count -= n;
    return n;
  }
}
