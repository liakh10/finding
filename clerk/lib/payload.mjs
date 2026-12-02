// The AnswerBuffer payload (program state.rs, ANS_* layout): u16 receipt_len ‖ receipt ‖ u8 proof_n ‖ proof_n × 32 ‖ u8 has_epoch ‖
// [u32 batch_size ‖ u64 posted_slot ‖ u8 cosigns ‖ signers_hash 32 ‖ u8 path_n ‖ path_n × 32] ‖ u32 resp_len ‖ resp
export const ANS_HEAD = 80;
export const RECEIPT_MAX = 405, PROOF_MAX = 32, RESPONSE_MAX = 9216;
export function encodePayload({ receipt, proof, epoch = null, response = Buffer.alloc(0) }) {
  const r = Buffer.from(receipt), resp = Buffer.from(response);
  if (r.length > RECEIPT_MAX) throw new Error('receipt over 405 bytes');
  if (proof.length > PROOF_MAX || (epoch && epoch.path.length > PROOF_MAX)) throw new Error('proof over 32 hashes');
  if (resp.length > RESPONSE_MAX) throw new Error('response over 9,216 bytes');
  const parts = [];
  const u8 = n => Buffer.from([n]), u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  parts.push(u16(r.length), r, u8(proof.length), ...proof.map(p => { const b = Buffer.from(p); if (b.length !== 32) throw new Error('proof hash'); return b; }));
  if (epoch) parts.push(u8(1), u32(epoch.batch_size), u64(epoch.posted_slot), u8(epoch.cosigns), Buffer.from(epoch.signers_hash), u8(epoch.path.length), ...epoch.path.map(p => Buffer.from(p)));
  else parts.push(u8(0));
  parts.push(u32(resp.length), resp);
  return Buffer.concat(parts);
}
export function decodePayload(buf) {
  const b = Buffer.from(buf); let o = 0;
  const take = n => { if (o + n > b.length) throw new Error('payload truncated'); const s = b.subarray(o, o + n); o += n; return s; };
  const receipt = take(take(2).readUInt16LE(0));
  const proof = Array.from({ length: take(1)[0] }, () => take(32));
  let epoch = null;
  if (take(1)[0] === 1) epoch = { batch_size: take(4).readUInt32LE(0), posted_slot: take(8).readBigUInt64LE(0), cosigns: take(1)[0], signers_hash: take(32), path: Array.from({ length: take(1)[0] }, () => take(32)) };
  const response = take(take(4).readUInt32LE(0));
  if (o !== b.length) throw new Error('payload: trailing bytes');
  return { receipt, proof, epoch, response };
}
/** chunks of a payload for write transactions (a v0 transaction carries ~1,000 data bytes next to its accounts and signature) */
export function chunks(payload, size = 900) { const out = []; for (let o = 0; o < payload.length; o += size) out.push({ offset: o, bytes: payload.subarray(o, o + size) }); return out; }
