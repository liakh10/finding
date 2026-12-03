/* The program's hand-laid accounts (program/programs/finding/src/state.rs), read by address:
   Record  "FOFREC02" (27868d7): header 168 bytes (v1 "FOFREC01": 156) (raw_len u32 @84, prompt_len u32 @88, case @92, record_hash @124), then Record v1 bytes:
           u8 1 ‖ u16 qlen ‖ question ‖ u8 n ‖ n × (u8 len ‖ label) ‖ u16 rlen ‖ record  (CONTRACT §3)
   Answer  "FOFANS01": header 80 bytes, then the payload (also rebuilt from write_answer_chunk data):
           u16 receipt_len ‖ receipt ‖ u8 proof_n ‖ proof_n × 32 ‖ u8 has_epoch ‖ [u32 batch_size ‖ u64 posted_slot ‖ u8 cosigns ‖
           signers_hash 32 ‖ u8 path_n ‖ path_n × 32] ‖ u32 resp_len ‖ resp */
import { dec, hex, b58 } from './bytes.mjs';

const MAGIC_ANS = 'FOFANS01';
const magic = (b, m) => b && b.length >= 8 && Buffer.from(b.subarray(0, 8)).toString('latin1') === m;
/** Record hand layouts: v1 FOFREC01 (header 156), v2 FOFREC02 (header 168: prep @82, cursor @156, out @160, lt @164, gt @165) */
export const RECORD_HEADS = { FOFREC01: 156, FOFREC02: 168 };
const recordHead = b => (b && b.length >= 8 ? RECORD_HEADS[Buffer.from(b.subarray(0, 8)).toString('latin1')] ?? null : null);
export const isRecordAccount = b => recordHead(b) !== null;
export const isAnswerAccount = b => magic(b, MAGIC_ANS);

/** Record v1 bytes → {question, options, record} (strict: the whole buffer, version 1) */
export function parseRecordV1(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let o = 0;
  const need = n => { if (o + n > raw.length) throw new Error('record truncated'); };
  need(1); if (raw[o++] !== 1) throw new Error('record version');
  need(2); const ql = dv.getUint16(o, true); o += 2; need(ql); const question = dec.decode(raw.subarray(o, o + ql)); o += ql;
  need(1); const n = raw[o++]; const options = [];
  for (let i = 0; i < n; i++) { need(1); const l = raw[o++]; need(l); options.push(dec.decode(raw.subarray(o, o + l))); o += l; }
  need(2); const rl = dv.getUint16(o, true); o += 2; need(rl); const record = dec.decode(raw.subarray(o, o + rl)); o += rl;
  if (o !== raw.length) throw new Error('record trailing bytes');
  return { question, options, record };
}

export function parseRecordAccount(data) {
  const head = recordHead(data);
  if (head === null || data.length < head) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const rawLen = dv.getUint32(84, true);
  if (head + rawLen > data.length) return null;
  try {
    return { ...parseRecordV1(data.subarray(head, head + rawLen)), case: b58(data.subarray(92, 124)), record_hash: hex(data.subarray(124, 156)), locked: data[80] === 1, layout: head === 168 ? 2 : 1, prepared: head === 168 ? data[82] === 2 : null };
  } catch { return null; }
}

/** answer payload → {receipt, proof[], epoch|null, response} (bytes); throws on a malformed payload */
export function parseAnswerPayload(p) {
  const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
  let o = 0;
  const need = n => { if (o + n > p.length) throw new Error('answer payload truncated'); };
  need(2); const rl = dv.getUint16(o, true); o += 2; need(rl); const receipt = p.slice(o, o + rl); o += rl;
  need(1); const pn = p[o++]; need(32 * pn); const proof = []; for (let i = 0; i < pn; i++) { proof.push(p.slice(o, o + 32)); o += 32; }
  need(1); const he = p[o++];
  let epoch = null;
  if (he) {
    need(4 + 8 + 1 + 32 + 1);
    const batch_size = dv.getUint32(o, true); o += 4; const posted_slot = dv.getBigUint64(o, true); o += 8; const cosigns = p[o++];
    const signers_hash = p.slice(o, o + 32); o += 32; const n = p[o++]; need(32 * n); const path = [];
    for (let i = 0; i < n; i++) { path.push(p.slice(o, o + 32)); o += 32; }
    epoch = { batch_size, posted_slot, cosigns, signers_hash, path };
  }
  need(4); const sl = dv.getUint32(o, true); o += 4; need(sl); const response = p.slice(o, o + sl); o += sl;
  return { receipt, proof, epoch, response, length: o };
}

export function answerView(a) {
  return {
    receipt_hex: hex(a.receipt), proof: a.proof.map(hex),
    epoch_proof: a.epoch ? { batch_size: a.epoch.batch_size, posted_slot: a.epoch.posted_slot.toString(), cosigns: a.epoch.cosigns, signers_hash: hex(a.epoch.signers_hash), path: a.epoch.path.map(hex) } : null,
    response_b64: Buffer.from(a.response).toString('base64'),
  };
}
