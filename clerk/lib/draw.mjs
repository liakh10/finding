// Who is designated for a sealed seat in a phase (program lib.rs designated_sealed, bytes.rs draw; audit FF-06/FF-07): the seed is fixed
// at assign, each phase of `designated_slots` names one clerk of the provider's roll:
//   index = u64_le(sha256(seed ‖ case ‖ u8 seat_code ‖ u8 k)[0..8]) mod total,   k = phase mod 64
// The roll is read by address (page 0 holds the total; 256 keys per page). No account scans.
import { createHash } from 'node:crypto';
import web3 from '@solana/web3.js';

export const ROLL_PAGE = 256, ROLL_TOTAL_AT = 16, ROLL_KEYS_AT = 24;
export function draw(seed, caseKey32, seat, k, len) {
  const h = createHash('sha256').update(Buffer.from(seed)).update(Buffer.from(caseKey32)).update(Buffer.from([seat & 0xff, k & 0xff])).digest();
  return Number(h.readBigUInt64LE(0) % BigInt(len));
}
export const phaseOf = (slot, assignedSlot, designatedSlots) => (BigInt(slot) - BigInt(assignedSlot)) / (BigInt(designatedSlots) > 0n ? BigInt(designatedSlots) : 1n);

/** the clerk key designated for (case, seat code) in `phase`, or null when the provider's roll is empty */
export async function designatedSealed(fc, { seed, caseKey, seat, provider, phase }) {
  const p0 = await fc.info(fc.rollPda(provider, 0));
  if (!p0) return null;
  const total = Buffer.from(p0.data).readUInt32LE(ROLL_TOTAL_AT);
  if (!total) return null;
  const i = draw(seed, new web3.PublicKey(caseKey).toBytes(), seat, Number(BigInt(phase) % 64n), total);
  const page = Math.floor(i / ROLL_PAGE);
  const acc = page === 0 ? p0 : await fc.info(fc.rollPda(provider, page));
  if (!acc) return null;
  const at = ROLL_KEYS_AT + 32 * (i % ROLL_PAGE);
  return new web3.PublicKey(Buffer.from(acc.data).subarray(at, at + 32));
}
