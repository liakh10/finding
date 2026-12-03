// The clerk's transactions against the finding program's IDL (program/idl/finding.json, 8b0ce70). Account maps are supersets keyed
// by the IDL's names; roll pages go as remaining accounts where the program asks for them.
import web3 from '@solana/web3.js';
import { chunks } from './payload.mjs';
import { SYSVAR_INSTRUCTIONS, SYSVAR_SLOT_HASHES } from './finding.mjs';

const { PublicKey, SystemProgram } = web3;
import { ROLL_PAGE, ROLL_TOTAL_AT } from './draw.mjs';

function common(cl, caseKey, seat = 0) {
  const fc = cl.fc, me = cl.me, c = new PublicKey(caseKey);
  return {
    key: me, owner: me, payer: me, clerk: fc.clerkPda(me), config: fc.config, case: c, finding: fc.findingPda(c),
    buffer: fc.answerPda(c, seat, me), take: fc.pda('take', c, Buffer.from([seat]), me), system_program: SystemProgram.programId,
    instructions: SYSVAR_INSTRUCTIONS, slot_hashes: SYSVAR_SLOT_HASHES, review_fund: fc.pool(1), treasury: fc.pool(2),
    event_authority: fc.pda('__event_authority'), program: fc.program,
  };
}
const ro = pubkey => ({ pubkey: new PublicKey(pubkey), isSigner: false, isWritable: false });
const rw = pubkey => ({ pubkey: new PublicKey(pubkey), isSigner: false, isWritable: true });
/** the provider's roll pages the program reads for a draw: page 0 and (when the roll is longer) every page, read-only */
async function rollPages(cl, provider) {
  const fc = cl.fc;
  const p0 = fc.rollPda(provider, 0);
  const a = await fc.info(p0);
  if (!a) return [];
  const total = Buffer.from(a.data).readUInt32LE(ROLL_TOTAL_AT);
  const pages = Math.max(1, Math.ceil(total / ROLL_PAGE));
  return Array.from({ length: Math.min(pages, 16) }, (_, i) => fc.rollPda(provider, i));
}
const withRemaining = (ixn, keys) => { ixn.keys.push(...keys); return ixn; };

/** take_seat(seat, salt_hash) with the provider's roll pages; returns {sig, slot} (the slot the Take landed in) */
export async function takeSeat(cl, { caseKey, seat, saltHash, provider, review = null }) {
  const acc = { ...common(cl, caseKey, seat), review };
  const ixn = cl.fc.ix('take_seat', { seat, salt_hash: saltHash }, acc); // the stored designation is checked: no roll pages (A2-01)
  const sig = await cl.fc.send([ixn], [cl.o.signer]);
  const t = await cl.fc.decoded('Take', acc.take).catch(() => null);
  return { sig, slot: t ? BigInt(t.slot) : BigInt(await cl.conn.getSlot('confirmed')) };
}

/** open_answer + write_answer chunks, then post_sealed_answer(seat, secret) (Apostille verify by CPI inside) */
export async function postSealed(cl, { caseKey, seat, secret, payload, notaryKey, batchLog, templateKey, record, review = null }) {
  const fc = cl.fc, signer = cl.o.signer;
  const acc = { ...common(cl, caseKey, seat), review, template: templateKey, record, apostille_program: cl.ap.program,
    apostille_config: cl.ap.configPda, notary: cl.ap.notaryPda(notaryKey), batch_log: batchLog, epoch: null };
  const cur = await fc.info(acc.buffer);
  if (!cur) await fc.send([fc.ix('open_answer', { seat, len: payload.length }, acc)], [signer]);
  for (const ch of chunks(payload)) await fc.send([fc.ix('write_answer', { seat, offset: ch.offset, bytes: ch.bytes }, acc)], [signer]);
  return fc.send([fc.ix('post_sealed_answer', { seat, secret }, acc)], [signer], { cu: 1_400_000 });
}
export async function commitAttested(cl, { caseKey, seat, commit, provider }) {
  return cl.fc.send([cl.fc.ix('commit_attested', { seat, commit }, common(cl, caseKey, seat))], [cl.o.signer]);
}
export async function revealAttested(cl, { caseKey, seat, option, reasonsHash, nonce }) {
  return cl.fc.send([cl.fc.ix('reveal_attested', { seat, option, reasons_hash: reasonsHash, nonce }, common(cl, caseKey, seat))], [cl.o.signer]);
}
export async function claim(cl) {
  const c = await cl.fc.readClerk(cl.me);
  return cl.fc.send([cl.fc.ix('claim_clerk', {}, { ...common(cl, PublicKey.default), owner: new PublicKey(c.owner) })], [cl.o.signer]);
}
/** register_clerk(owner, bond, region; the owner co-signs, A2-17), then set_cap(provider, on) per provider. Remaining accounts (FF-36):
 *  roll page 0 and the page of the clerk's entry (a new one is appended at `total`; a rejoin reuses its own), both writable. */
export async function register(cl, { bond, providers, owner = cl.me, ownerSigner = null, region = 0 }) {
  const fc = cl.fc, sigs = [];
  const ownerKey = new PublicKey(owner);
  const signers = ownerKey.equals(cl.me) ? [cl.o.signer] : [cl.o.signer, ownerSigner];
  if (signers.some(x => !x)) throw new Error('register: the owner must sign (pass its keypair)');
  if (!(await fc.readClerk(cl.me))) sigs.push(await fc.send([fc.ix('register_clerk', { owner: ownerKey, bond: BigInt(bond), region }, { ...common(cl, PublicKey.default), owner_account: ownerKey })], signers));
  for (const p of providers) {
    const k = await fc.readClerk(cl.me);
    if (k && (k.caps >> p) & 1) continue; // on this roll now (FF-38: the caps bit says so)
    const p0 = await fc.info(fc.rollPda(p, 0));
    if (!p0) throw new Error(`provider ${p} has no roll yet (open_roll page 0 first)`);
    // a first join appends (the page of entry `total`); a rejoin reuses the clerk's own entry for life (roll_pos)
    const entry = k && k.roll_pos[p] !== 0xffffffff ? k.roll_pos[p] : Buffer.from(p0.data).readUInt32LE(ROLL_TOTAL_AT);
    const keys = [...new Set([fc.rollPda(p, 0), fc.rollPda(p, Math.floor(entry / ROLL_PAGE))].map(String))].map(rw);
    sigs.push(await fc.send([withRemaining(fc.ix('set_cap', { provider: p, on: true }, common(cl, PublicKey.default)), keys)], [cl.o.signer]));
  }
  return sigs;
}
/** set_cap(provider, off): the entry stays, its left slot is set (FF-38). Remaining: page 0 and the entry's own page. */
export async function leave(cl, { provider }) {
  const fc = cl.fc, k = await fc.readClerk(cl.me);
  if (!k || !((k.caps >> provider) & 1)) return null; // not on this roll now
  const page = Math.floor(k.roll_pos[provider] / ROLL_PAGE);
  const keys = [...new Set([fc.rollPda(provider, 0), fc.rollPda(provider, page)].map(String))].map(rw);
  return fc.send([withRemaining(fc.ix('set_cap', { provider, on: false }, common(cl, PublicKey.default)), keys)], [cl.o.signer]);
}
/** release_seat(seat, secret) (R2-02): the taker hands an open seat back without a penalty by showing a sealed answer under its own
 *  commit that cannot count (an upstream error, receipt bit5, or a 2xx the answer check does not read). The buffer holds that receipt,
 *  its proof and the response bytes; the salt becomes public (event SeatReleased) and this Take can never post. */
export async function releaseSeat(cl, { caseKey, seat, secret, payload, notaryKey, batchLog, templateKey, record, review = null }) {
  const fc = cl.fc, signer = cl.o.signer;
  const acc = { ...common(cl, caseKey, seat), review, template: templateKey, record, apostille_program: cl.ap.program,
    apostille_config: cl.ap.configPda, notary: cl.ap.notaryPda(notaryKey), batch_log: batchLog, epoch: null };
  if (!(await fc.info(acc.buffer))) await fc.send([fc.ix('open_answer', { seat, len: payload.length }, acc)], [signer]);
  for (const ch of chunks(payload)) await fc.send([fc.ix('write_answer', { seat, offset: ch.offset, bytes: ch.bytes }, acc)], [signer]);
  return fc.send([fc.ix('release_seat', { seat, secret }, acc)], [signer], { cu: 1_400_000 });
}
