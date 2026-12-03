// One attested seat (CONTRACT §6 client side): the same template straight at the provider, the answer read with the program's checks,
// a random 32-byte nonce journalled BEFORE the commit transaction (a lost nonce = a missed reveal = miss_bps of the bond), then the
// reveal once commits close, well inside reveal_slots. One commit per (case, seat, clerk), never a second one.
import crypto from 'node:crypto';
import { canonicalResponse, readAnswer, AnswerError } from './template.mjs';
import { attestedCommit } from './case.mjs';
import { providerCall } from './apostille.mjs';

/**
 * @param s {caseKey, seat, clerk (pubkey), template, prompt, nOptions}
 * @param ctx {journal, vault, commit: async (commit32) => sig}
 */
export async function attestedCommitPhase(s, ctx) {
  const { journal } = ctx;
  const es = journal.read(s.caseKey, s.seat);
  const had = es.find(e => e.kind === 'attested_answer');
  if (es.some(e => e.kind === 'attested_committed')) return { state: 'committed' };
  let ans = had;
  if (!ans) {
    const r = await providerCall({ template: s.template, prompt: s.prompt, vault: ctx.vault });
    const canon = canonicalResponse(r.status, r.bytes);
    try { ctx.onUsage?.(s.template, JSON.parse(r.bytes.toString('utf8')).usage || {}); } catch { /* no usage in a non-JSON answer */ }
    let a;
    try { a = readAnswer(s.template, canon, s.nOptions); } catch (e) { if (!(e instanceof AnswerError)) throw e; journal.append(s.caseKey, s.seat, { kind: 'attested_unreadable', status: r.status, why: e.code }); return { state: 'unreadable', why: e.code }; }
    ans = { kind: 'attested_answer', option: a.option, letter: a.letter, reasons_hash: a.reasonsHash.toString('hex'), nonce: crypto.randomBytes(32).toString('hex'), response_b64: canon.toString('base64') };
    journal.append(s.caseKey, s.seat, ans);
  }
  const commit = attestedCommit({ caseKey: s.caseKey, seat: s.seat, clerk: s.clerk, option: ans.option, reasonsHash: Buffer.from(ans.reasons_hash, 'hex'), nonce: Buffer.from(ans.nonce, 'hex') });
  const sig = await ctx.commit(commit);
  journal.append(s.caseKey, s.seat, { kind: 'attested_committed', sig, commit: commit.toString('hex') });
  return { state: 'committed', sig, letter: ans.letter };
}

/** @param ctx {journal, reveal: async ({option, reasonsHash, nonce}) => sig} */
export async function attestedRevealPhase(s, ctx) {
  const { journal } = ctx;
  const es = journal.read(s.caseKey, s.seat);
  if (es.some(e => e.kind === 'attested_revealed')) return { state: 'revealed' };
  const ans = es.find(e => e.kind === 'attested_answer');
  if (!ans || !es.some(e => e.kind === 'attested_committed')) return { state: 'nothing_to_reveal' };
  const sig = await ctx.reveal({ option: ans.option, reasonsHash: Buffer.from(ans.reasons_hash, 'hex'), nonce: Buffer.from(ans.nonce, 'hex') });
  journal.append(s.caseKey, s.seat, { kind: 'attested_revealed', sig });
  return { state: 'revealed', sig, letter: ans.letter };
}
