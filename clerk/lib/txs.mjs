// The clerk's transactions against the finding program's IDL. Account maps are supersets (the IDL takes what each instruction names).
// Everything here follows program/idl/finding.json; names that differ in the IDL are mapped in ALIASES.
import web3 from '@solana/web3.js';
import { chunks } from './payload.mjs';
import { SYSVAR_INSTRUCTIONS, SYSVAR_SLOT_HASHES } from './finding.mjs';

const { PublicKey, SystemProgram, ComputeBudgetProgram } = web3;
const pick = (fc, ...names) => names.find(n => fc.has(n)) || names[0];

function common(cl, caseKey, seat) {
  const fc = cl.fc, me = cl.me, c = new PublicKey(caseKey);
  return {
    clerk: fc.clerkPda(me), clerk_account: fc.clerkPda(me), key: me, signer: me, owner: me, payer: me, authority: me,
    config: fc.config, case: c, case_account: c, finding: fc.findingPda(c), review: fc.reviewPda(c),
    answer: fc.answerPda(c, seat, me), take: fc.pda('take', c, Buffer.from([seat]), me), buffer: fc.answerPda(c, seat, me), system_program: SystemProgram.programId,
    instructions: SYSVAR_INSTRUCTIONS, slot_hashes: SYSVAR_SLOT_HASHES, review_fund: fc.pool(1), treasury: fc.pool(2),
  };
}

/** writes the payload into the seat's AnswerBuffer in chunks, then post_sealed_answer (Apostille verify by CPI inside) */
export async function postSealed(cl, { caseKey, seat, secret, payload, notaryKey, batchLog, templateKey, record }) {
  const fc = cl.fc, signer = cl.o.signer;
  const acc = { ...common(cl, caseKey, seat), template: templateKey, record, apostille_program: cl.ap.program, apostille: cl.ap.program,
    apostille_config: cl.ap.configPda, notary: cl.ap.notaryPda(notaryKey), batch_log: batchLog, epoch: null };
  const open = pick(fc, 'open_answer', 'init_answer', 'create_answer');
  if (fc.has(open) && !(await fc.info(acc.answer))) await fc.send([fc.ix(open, { seat, len: payload.length, size: payload.length }, acc)], [signer]);
  const write = pick(fc, 'write_answer_chunk', 'write_answer');
  for (const ch of chunks(payload)) await fc.send([fc.ix(write, { seat, offset: ch.offset, bytes: ch.bytes, data: ch.bytes }, acc)], [signer]);
  return fc.send([fc.ix('post_sealed_answer', { seat, secret }, acc)], [signer], { cu: 1_400_000 });
}
export async function commitAttested(cl, { caseKey, seat, commit }) {
  return cl.fc.send([cl.fc.ix('commit_attested', { seat, commit }, common(cl, caseKey, seat))], [cl.o.signer]);
}
export async function revealAttested(cl, { caseKey, seat, option, reasonsHash, nonce }) {
  return cl.fc.send([cl.fc.ix('reveal_attested', { seat, option, reasons_hash: reasonsHash, nonce }, common(cl, caseKey, seat))], [cl.o.signer]);
}
export async function claim(cl) {
  const fc = cl.fc;
  return fc.send([fc.ix(pick(fc, 'claim_clerk', 'claim'), {}, { ...common(cl, PublicKey.default, 0) })], [cl.o.signer]);
}
export async function register(cl, { bond, caps, region = 0 }) {
  const fc = cl.fc, me = cl.me;
  const acc = { ...common(cl, PublicKey.default, 0) };
  for (let p = 1; p < 8; p++) if (caps & (1 << p)) acc[`roll_${p}`] = fc.rollPda(p, 0);
  return fc.send([fc.ix('register_clerk', { bond: BigInt(bond), caps, region }, acc)], [cl.o.signer]);
}
/** take_seat(seat, salt_hash): the clerk's one commit for this seat, before any model call (salt v2) */
export async function takeSeat(cl, { caseKey, seat, saltHash }) {
  return cl.fc.send([cl.fc.ix('take_seat', { seat, salt_hash: saltHash }, common(cl, caseKey, seat))], [cl.o.signer]);
}
