// Who may answer a seat now (audit2 A2-01): the designation is FIXED ON CHAIN by `assign` and, phase after phase, by the permissionless
// `redesignate` (Seat.drawn, Seat.phase, Seat.drawn_slot; a phase lasts Case.designated_slots). The clerk never draws for itself: it
// reads the stored designation. `designation` is the pure rule the daemon applies; the roll helpers read a provider's roll by address.
import web3 from '@solana/web3.js';

// RollPage (FF-36/37/38, R5-01): one entry per Clerk account per provider while the account lives, 220 entries a page: keys 220×32 @32,
// created 220×u32, joined 220×u32 (the last (re)join), left 220×u32 (0 = on the roll). A leave keeps the entry; a rejoin reuses it.
// Page 0: changed u32 @24, free u32 @28 (head of the free list: entries of exited clerks, key = [next u32 LE ‖ 28 zero bytes];
// the next first join takes the head before the roll grows). Nothing moves.
export const ROLL_PAGE = 220, ROLL_TOTAL_AT = 16, ROLL_CHANGED_AT = 24, ROLL_FREE_AT = 28, ROLL_KEYS_AT = 32, ROLL_CREATED_AT = 32 + 32 * 220, ROLL_JOINED_AT = 32 + 36 * 220, ROLL_LEFT_AT = 32 + 40 * 220;
export const S_OPEN = 0, S_COMMITTING = 5, MODE_SEALED_OR_ATTESTED = 1, MODE_ATTESTED = 2;
/** take_seat is refused this close to the end of the window (program floors::LATE_TAKE, 1,100 at launch since 6daea6d) */
export const LATE_TAKE = 1100;
const ZERO = web3.PublicKey.default.toBase58();
const b58 = k => new web3.PublicKey(k).toBase58();
const B = v => BigInt(v ?? 0);

/**
 * 'sealed' | 'attested' | null: what this clerk (`me`, base58) may do on a seat at `slot`.
 *   sealed    the phase's clerk (drawn[0]) of an open seat, inside its phase, early enough to post (LATE_TAKE)
 *   attested  one of the phase's pair (drawn[0], drawn[1]) on an attested bench, or on a sealed-or-attested bench once a pair was
 *             drawn after the middle of the window; or the third clerk (drawn[2]) after a split; never a second commit
 * @param c the Case; holder the Case or the Review holding the seat; st the Seat; court true for a Full Court seat (always sealed)
 */
export function designation({ me, slot, c, holder, st, court = false, designatedSlots = 0, lateTake = LATE_TAKE }) {
  slot = B(slot);
  const d = B(c.designated_slots) > 0n ? B(c.designated_slots) : B(designatedSlots) > 0n ? B(designatedSlots) : 1n;
  const end = B(holder.answer_end_slot);
  if (holder.status !== 1 || !B(holder.assigned_slot)) return null;
  const mine = i => b58(st.drawn[i]) === me;
  const inPhase = slot < B(st.drawn_slot) + d;
  const committed = [...st.committers].slice(0, st.n_commits).some(k => b58(k) === me);
  if (!court && st.needed === 3) return st.status === S_COMMITTING && mine(2) && !committed && st.n_commits < 3 && slot <= B(st.commit_end_slot) ? 'attested' : null;
  const fallback = B(c.ask_slot) + (B(c.answer_end_slot) - B(c.ask_slot)) / 2n;
  const pairDrawn = b58(st.drawn[1]) !== ZERO;
  const attestedSeat = !court && (c.mode === MODE_ATTESTED || (c.mode === MODE_SEALED_OR_ATTESTED && slot >= fallback && pairDrawn));
  if (attestedSeat) return (st.status === S_OPEN || st.status === S_COMMITTING) && st.n_commits < st.needed && !committed && inPhase && (mine(0) || mine(1)) && slot <= end ? 'attested' : null;
  return st.status === S_OPEN && mine(0) && inPhase && slot + B(lateTake) <= end ? 'sealed' : null;
}

/** a provider's roll read by address: total and the key at an index (pages fetched once each) */
export async function readRoll(fc, provider) {
  const pages = new Map();
  const page = async n => { if (!pages.has(n)) pages.set(n, await fc.info(fc.rollPda(provider, n))); return pages.get(n); };
  const p0 = await page(0);
  const total = p0 ? Buffer.from(p0.data).readUInt32LE(ROLL_TOTAL_AT) : 0;
  return {
    total, pages: Math.max(1, Math.ceil(total / ROLL_PAGE)), exists: !!p0,
    async at(i) {
      const acc = await page(Math.floor(i / ROLL_PAGE));
      if (!acc) return null;
      const o = ROLL_KEYS_AT + 32 * (i % ROLL_PAGE);
      return new web3.PublicKey(Buffer.from(acc.data).subarray(o, o + 32));
    },
    /** the slot the entry's clerk left (0: still on the roll) */
    async left(i) {
      const acc = await page(Math.floor(i / ROLL_PAGE));
      return acc ? Buffer.from(acc.data).readUInt32LE(ROLL_LEFT_AT + 4 * (i % ROLL_PAGE)) : 0;
    },
    /** the slot the entry was created (one entry per clerk for life) */
    async created(i) {
      const acc = await page(Math.floor(i / ROLL_PAGE));
      return acc ? Buffer.from(acc.data).readUInt32LE(ROLL_CREATED_AT + 4 * (i % ROLL_PAGE)) : 0;
    },
    /** the keys still on the roll */
    async live() { const out = []; for (let i = 0; i < total; i++) if (!(await this.left(i))) out.push((await this.at(i)).toBase58()); return out; },
  };
}

/** R3-03: the roll bound a draw for seed slot T names: the number of entries created before T (created is increasing). */
export async function rollBound(fc, provider, T) {
  const r = await readRoll(fc, provider);
  let n = 0;
  for (let i = 0; i < r.total; i++) { if (BigInt(await r.created(i)) < BigInt(T)) n++; else break; }
  return n;
}
