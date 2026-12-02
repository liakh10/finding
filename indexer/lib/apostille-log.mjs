/* Reading Apostille's public log store (Apostille CONTRACT §6; read-only, the same layout its log/ writes):
     <notary_b58>/<seq>/receipts.bin  (u16 len ‖ borsh Receipt)·n   ·   <notary_b58>/<seq>/head.json  (closed batch)
   a local directory or an HTTP mirror (GET <base>/<path>, or Apostille's `/log/raw/<path>`). Receipt bytes as Apostille §3
   (version 1, u8-length model strings, flags with bit5 upstream_error). Merkle as RFC 9162 (leaf = sha256(0x00 ‖ "APOSTILLE-1" ‖ receipt)). */
import fs from 'node:fs';
import path from 'node:path';
import { sha256, concat, dec, b58, hex } from './bytes.mjs';

const SAFE = /^[1-9A-HJ-NP-Za-km-z]{32,44}\/\d{1,20}\/(receipts\.bin|leaves\.bin|head\.json|published\.jsonl)$/;
const batchPath = (notary, seq, file) => `${notary}/${BigInt(seq).toString()}/${file}`;

export class DirStore {
  constructor(root) { this.root = path.resolve(root); }
  async get(p) { if (!SAFE.test(p)) throw new Error(`not a store path: ${p}`); try { return new Uint8Array(await fs.promises.readFile(path.join(this.root, p))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
  async notaries() { try { return (await fs.promises.readdir(this.root)).filter(n => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(n)).sort(); } catch { return []; } }
  async seqs(notary) { try { return (await fs.promises.readdir(path.join(this.root, notary))).filter(n => /^\d{1,20}$/.test(n)).map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); } catch { return []; } }
}
export class HttpStore {
  constructor(base, { fetchImpl = fetch, timeoutMs = 15000 } = {}) { this.base = base.replace(/\/+$/, ''); this.fetch = fetchImpl; this.timeoutMs = timeoutMs; }
  async get(p) {
    if (!SAFE.test(p)) throw new Error(`not a store path: ${p}`);
    const r = await this.fetch(`${this.base}/${p}`, { signal: AbortSignal.timeout(this.timeoutMs) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`log store ${r.status} on ${p}`);
    return new Uint8Array(await r.arrayBuffer());
  }
  /** an HTTP mirror lists nothing; the hunter walks seqs from its cursor until a batch is missing */
  async notaries() { return null; }
  async seqs() { return null; }
}
export const storeFrom = spec => (/^https?:\/\//.test(spec) ? new HttpStore(spec) : new DirStore(spec));

export const FLAG_UPSTREAM_ERROR = 32;
export const leafOf = receipt => sha256(Uint8Array.of(0), 'APOSTILLE-1', receipt);

export function splitReceipts(bytes) {
  const out = [];
  let o = 0;
  while (o < bytes.length) {
    if (o + 2 > bytes.length) throw new Error('receipts.bin truncated length');
    const n = bytes[o] | (bytes[o + 1] << 8);
    o += 2;
    if (o + n > bytes.length) throw new Error('receipts.bin truncated record');
    out.push(bytes.slice(o, o + n));
    o += n;
  }
  return out;
}

/** strict APOSTILLE-1 decode (the fields the hunter and the census need, plus the rest for reports) */
export function decodeReceipt(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const need = n => { if (o + n > b.length) throw new Error('receipt truncated'); };
  const u8 = () => { need(1); return b[o++]; };
  const u16 = () => { need(2); const v = dv.getUint16(o, true); o += 2; return v; };
  const u32 = () => { need(4); const v = dv.getUint32(o, true); o += 4; return v; };
  const u64 = () => { need(8); const v = dv.getBigUint64(o, true); o += 8; return v; };
  const b32 = () => { need(32); const v = b.slice(o, o + 32); o += 32; return v; };
  const str = () => { const n = u8(); if (n > 64) throw new Error('string over 64 bytes'); need(n); const v = dec.decode(b.slice(o, o + n)); o += n; return v; };
  const r = {
    version: u8(), notary: b32(), batch_seq: u64(), leaf_index: u32(), provider_id: u16(), endpoint_id: u16(),
    model_requested: str(), model_reported: str(), request_commit: b32(), response_commit: b32(), usage_in: u32(), usage_out: u32(),
    provider_request_id_hash: b32(), tls_spki_hash: b32(), after_blockhash: b32(), after_slot: u64(), t_start_ms: u64(), t_end_ms: u64(),
    tab: b32(), flags: u16(),
  };
  if (o !== b.length) throw new Error('receipt has trailing bytes');
  if (r.version !== 1) throw new Error(`receipt version ${r.version}`);
  if (r.flags & 0xff00) throw new Error('reserved flag bits set');
  if (((r.flags >> 3) & 3) === 3) throw new Error('grade 3 is reserved');
  return r;
}

/* RFC 9162 */
const nodeHash = (l, r) => sha256(Uint8Array.of(1), l, r);
const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k; };
export function merkleRoot(h, lo = 0, hi = h.length) {
  const n = hi - lo;
  if (n === 1) return h[lo];
  const k = split(n);
  return nodeHash(merkleRoot(h, lo, lo + k), merkleRoot(h, lo + k, hi));
}
export function inclusionPath(h, m, lo = 0, hi = h.length) {
  const n = hi - lo;
  if (n === 1) return [];
  const k = split(n);
  if (m < k) return [...inclusionPath(h, m, lo, lo + k), merkleRoot(h, lo + k, hi)];
  return [...inclusionPath(h, m - k, lo + k, hi), merkleRoot(h, lo, lo + k)];
}
export function rootFromPath(leaf, index, size, path) {
  if (index >= size) return null;
  let fn = index, sn = size - 1, r = leaf;
  for (const p of path) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) { r = nodeHash(p, r); while (fn % 2 === 0 && fn !== 0) { fn >>= 1; sn >>= 1; } }
    else r = nodeHash(r, p);
    fn >>= 1; sn >>= 1;
  }
  return sn === 0 ? r : null;
}

/** a closed batch's receipts (decoded) and leaves; null when not closed yet */
export async function readBatch(store, notary, seq) {
  const head = await store.get(batchPath(notary, seq, 'head.json'));
  if (!head) return null;
  const raw = await store.get(batchPath(notary, seq, 'receipts.bin'));
  if (!raw) return null;
  const receipts = splitReceipts(raw);
  const leaves = receipts.map(leafOf);
  let h = null;
  try { h = JSON.parse(Buffer.from(head).toString('utf8')); } catch { /* bad head: the root check below decides */ }
  return { notary, seq: BigInt(seq), head: h, receipts, leaves, root: leaves.length ? merkleRoot(leaves) : null };
}

/** one receipt by (notary, seq, index) with its inclusion path */
export async function receiptAt(store, notary, seq, index) {
  const b = await readBatch(store, notary, seq);
  if (!b || index >= b.receipts.length) return null;
  return { bytes: b.receipts[index], receipt: decodeReceipt(b.receipts[index]), leaf: b.leaves[index], path: inclusionPath(b.leaves, Number(index)), size: b.leaves.length, root: b.root };
}
export { batchPath, b58, hex, concat };
