// One sealed seat, start to finish (SPEC §6, CONTRACT §5 client side, audit FF-01/FF-03 clerk halves):
//   journal says what is allowed → (call the notary with the derived salt, journalled before it is sent) → read the answer with the
//   program's own checks → wait until the receipt's batch is on chain → hand {receipt, proof, response} to the poster.
// Retry policy (FF-03, audit2 A2-08): a new call only when every earlier call ended in a sealed upstream error (non-2xx, receipt
// flag bit5: never evidence) or was refused before sealing. After ANY sealed 2xx answer, readable or not, the clerk never calls
// again. A call whose outcome is unknown (crash, lost answer, no receipt id) is looked up by its id or the seat is given up.
import { canonicalResponse, responseCommit, requestCommit, readAnswer, AnswerError, replyText } from './template.mjs';
import { notaryCall, receiptView, waitPosted } from './apostille.mjs';
import { scrub } from './vault.mjs';
import { saltHash } from './case.mjs';

export const MAX_CALLS = 3;
const hex = b => Buffer.from(b).toString('hex');

/**
 * @param s {caseKey (base58), seat (code), template, prompt (Buffer), salt (Buffer), nOptions, notary (base URL), tab?}
 * @param ctx {journal, vault, ap (ApostilleChain), post: async ({receipt, proof, response, answer, view}) => sig, log}
 * @returns {state: 'posted'|'gave_up'|'done'|'refused', ...}
 */
export async function runSealedSeat(s, ctx) {
  const { journal, log = () => {} } = ctx;
  const J = (e) => journal.append(s.caseKey, s.seat, e);
  const rc = requestCommit(s.template, s.salt, s.prompt);
  for (let guard = 0; guard < MAX_CALLS + 2; guard++) {
    const next = journal.next(s.caseKey, s.seat);
    if (next.action === 'done') return { state: 'done' };
    if (next.action === 'gave_up') return { state: 'gave_up' };
    if (next.action === 'post') return postEntry(s, ctx, next.entry);
    if (next.action === 'reveal') return revealStep(s, ctx, 'resumed: the release is revealed');
    if (next.action === 'lookup') {
      const c = next.entry;
      // the answer of this call never reached the journal: only its receipt id (if the headers arrived) can tell what was sealed
      if (!c.id) { J({ kind: 'gave_up', call: c.call, why: 'a call may have been sealed and its receipt id is unknown (FF-03): the seat is left to the next clerk' }); return { state: 'gave_up' }; }
      const v = await receiptView(c.notary, c.id).catch(() => null);
      const upstreamError = v?.receipt && (Number(v.receipt.flags) & 32);
      if (v && !upstreamError) { J({ kind: 'gave_up', call: c.call, id: c.id, why: 'sealed answer lost on the way back (FF-03: never call again)' }); return { state: 'gave_up' }; }
      J({ kind: 'not_sent', call: c.call, id: c.id, why: v ? 'sealed upstream error' : 'no receipt at the notary' });
      continue;
    }
    // action 'call': the salt hash goes on chain first (take_seat, salt v2): one commit per (case, seat, clerk), set before any call
    if (ctx.take && !journal.read(s.caseKey, s.seat).some(e => e.kind === 'taken')) {
      try { const t = await ctx.take(saltHash(s.salt)); J({ kind: 'taken', sig: t?.sig ?? t, slot: t?.slot !== undefined ? String(t.slot) : null, salt_hash: hex(saltHash(s.salt)) }); }
      catch (e) { J({ kind: 'gave_up', why: `take_seat refused: ${scrub(e.message).slice(0, 160)}` }); return { state: 'gave_up', why: 'take_seat' }; }
    }
    // FF-22: the call's after_slot (the notary's clock reading) must be at least take_gap slots after the take
    const taken = journal.read(s.caseKey, s.seat).find(e => e.kind === 'taken');
    if (taken?.slot && ctx.waitNotaryClock) await ctx.waitNotaryClock(s.notary, BigInt(taken.slot) + BigInt(ctx.takeGap ?? 64) + 1n);
    if (next.attempts >= MAX_CALLS) {
      // every call ended in a sealed upstream error: the last one releases the seat (R2-02), else the seat is left
      return releaseOrGiveUp(s, ctx, { why: `${MAX_CALLS} calls ended in upstream errors` });
    }
    const call = next.attempts + 1;
    J({ kind: 'call', call, notary: s.notary, template: s.template.id, request_commit: hex(rc) });
    let r;
    try {
      r = await notaryCall({ base: s.notary, template: s.template, prompt: s.prompt, salt: s.salt, vault: ctx.vault, tab: s.tab, onId: id => J({ kind: 'call_id', call, id }) });
    } catch (e) {
      // no response: whether the notary sealed something is unknown and there is no id to look up
      // no complete answer: if the headers carried a receipt id the next loop looks it up, else nothing can tell what was sealed
      ctx.log?.(`seat ${s.caseKey}/${s.seat}: call ${call} failed: ${scrub(e.message).slice(0, 160)}`);
      continue;
    }
    if (!r.id || r.sealed !== 'yes') {
      // refused before sealing (400 strict JSON, 401 tab, 402, 429 too many, 503 clock): nothing was sealed, a later call is safe
      J({ kind: 'not_sent', call, status: r.status, error: r.error || null });
      log(`seat ${s.caseKey}/${s.seat}: the notary refused the call (${r.status} ${r.error || ''})`);
      if (r.status === 401 || r.status === 402 || r.status === 400) return releaseOrGiveUp(s, ctx, { why: `the notary refused the call (${r.status} ${r.error || ''})`, refused: r.status });
      await new Promise(res => setTimeout(res, (ctx.retryMs ?? 2000) * call));
      continue;
    }
    if (r.requestCommit !== hex(rc)) {
      J({ kind: 'answer', call, id: r.id, status: r.status, readable: false, why: `the notary committed ${r.requestCommit}, the template says ${hex(rc)}` });
      J({ kind: 'gave_up', call, why: 'request commit mismatch: template and notary disagree' });
      return { state: 'gave_up' };
    }
    const canon = canonicalResponse(r.status, r.bytes);
    if (r.responseCommit && hex(responseCommit(s.salt, canon)) !== r.responseCommit) {
      J({ kind: 'answer', call, id: r.id, status: r.status, readable: false, why: 'response commit mismatch' });
      J({ kind: 'gave_up', call, why: 'response commit mismatch (canonicaliser drift)' });
      return { state: 'gave_up' };
    }
    let a = null, why = null;
    try { a = readAnswer(s.template, canon, s.nOptions); } catch (e) { if (!(e instanceof AnswerError)) throw e; why = e.code; }
    J({ kind: 'answer', call, id: r.id, notary_key: r.notary, status: r.status, readable: !!a, why, letter: a?.letter ?? null, response_b64: canon.toString('base64') });
    if (a) return postEntry(s, ctx, journal.next(s.caseKey, s.seat).entry);
    log(`seat ${s.caseKey}/${s.seat}: call ${call} sealed but not countable (${r.status} ${why})`);
    if (r.status >= 200 && r.status < 300) {
      // audit2 A2-08: a sealed 200 is the seat's one answer even when the program cannot read it. A second call would leave two
      // sealed answers under one commit, and anyone could then void the counted seat. The clerk hands the seat back (release_seat,
      // R2-02: no penalty, the next phase's clerk answers) or, without that instruction, leaves it.
      // A2-08: never a second call. R3-01 (802cd81): only an answer the program can read (or a streamed one) proves a dropped answer,
      // so an unreadable sealed 200 is a fair reason to hand the seat back without a penalty
      return releaseOrGiveUp(s, ctx, { why: `a sealed ${r.status} answer the program cannot read (${why}): never called again (A2-08)`, unreadable: true });
    }
    await new Promise(res => setTimeout(res, (ctx.retryMs ?? 1500) * call));
  }
  J({ kind: 'gave_up', why: 'loop guard' });
  return { state: 'gave_up' };
}

async function postEntry(s, ctx, entry) {
  const { journal, ap } = ctx;
  const canon = Buffer.from(entry.response_b64, 'base64');
  const answer = readAnswer(s.template, canon, s.nOptions);
  const p = await waitPosted({ base: s.notary, id: entry.id, ap, notaryKey: entry.notary_key, timeoutMs: ctx.postTimeoutMs ?? 240_000 });
  // FF-23: the post lands at least post_gap slots after the call's after_slot
  if (ctx.waitSlot && p.view.receipt?.after_slot !== undefined) await ctx.waitSlot(BigInt(p.view.receipt.after_slot) + BigInt(ctx.postGap ?? 192) + 1n);
  const receipt = Buffer.from(p.view.receipt_hex, 'hex');
  const proof = p.view.proof.path.map(h => Buffer.from(h, 'hex'));
  const sig = await ctx.post({ receipt, proof, response: canon, answer, view: p.view, batchLog: p.batchLog, notaryKey: entry.notary_key });
  journal.append(s.caseKey, s.seat, { kind: 'posted', call: entry.call, id: entry.id, sig, letter: answer.letter });
  return { state: 'posted', sig, letter: answer.letter, reply: replyText(answer), id: entry.id, seq: p.view.seq, index: p.view.index };
}

/**
 * release_seat (no receipt, R3-04) when it is safe, else the seat is left; never a second call. Safe = this clerk holds no sealed answer
 * the program can read under the seat's commit (upstream errors, unreadable 200s, refusals before sealing) and no call of unknown
 * outcome (it may have sealed a readable one): R3-01 slashes a release only with a readable (or streamed) sealed answer from before it.
 * R4-04: two steps. release_seat frees the seat with the salt still secret; reveal_release opens it from released_slot +
 * EVIDENCE_GAP (128 since R5-03) to + RELEASE_REVEAL (9,000); a release never revealed is charged cheat_bps + the miss price and barred (charge_release, R5-02).
 */
async function releaseOrGiveUp(s, ctx, { why, refused = null, unreadable = false }) {
  const { journal } = ctx;
  const J = e => journal.append(s.caseKey, s.seat, e);
  const es = journal.read(s.caseKey, s.seat);
  const callIds = new Set(es.filter(e => e.kind === 'call').map(e => e.call));
  const answered = es.filter(e => e.kind === 'answer' || e.kind === 'not_sent');
  const settled = new Set(answered.map(e => e.call));
  const unknown = [...callIds].some(c => !settled.has(c));
  // R3-01 (802cd81) proves a dropped answer only with a READABLE sealed answer (or a streamed one, which this clerk never makes)
  const readable = answered.some(e => e.kind === 'answer' && e.id && e.readable);
  const done = refused ? { state: 'refused', status: refused } : { state: 'gave_up', why: unreadable ? 'unreadable' : 'upstream_errors' };
  if (!ctx.release || unknown || readable) { J({ kind: 'gave_up', why: `${why}${!ctx.release ? '' : ': not released (a sealed answer may exist under the commit, R3-01)'}` }); return done; }
  try {
    const sig = await ctx.release();
    // a slot at or after the release's own (the reveal waits EVIDENCE_GAP from here)
    const slot = ctx.slotNow ? await ctx.slotNow() : null;
    J({ kind: 'released', sig, why, slot: slot === null ? null : String(slot) });
  } catch (e) {
    J({ kind: 'gave_up', why: `${why}; release_seat failed: ${scrub(e.message).slice(0, 160)}` });
    return done;
  }
  return revealStep(s, ctx, why);
}

/** R4-04 step 2: wait EVIDENCE_GAP after the release, then reveal_release (a TooEarly refusal is retried). */
async function revealStep(s, ctx, why) {
  const { journal } = ctx;
  const J = e => journal.append(s.caseKey, s.seat, e);
  const rel = journal.read(s.caseKey, s.seat).find(e => e.kind === 'released');
  if (!ctx.reveal) return { state: 'released', sig: rel?.sig, why, revealed: false };
  if (rel?.slot && ctx.waitSlot) {
    const at = BigInt(rel.slot) + BigInt(ctx.evidenceGap ?? 128) + 1n;
    J({ kind: 'reveal_wait', until_slot: String(at) });
    await ctx.waitSlot(at);
  }
  for (let i = 0; ; i++) {
    try {
      const sig = await ctx.reveal();
      J({ kind: 'release_revealed', sig });
      return { state: 'released', sig: rel?.sig, reveal: sig, why };
    } catch (e) {
      const m = e.code || e.message || '';
      if (i < 6 && /TooEarly/.test(m)) { await new Promise(r => setTimeout(r, ctx.retryMs ?? 1500)); continue; }
      if (/ReleaseState/.test(m)) { J({ kind: 'release_revealed', sig: null, why: 'already revealed' }); return { state: 'released', sig: rel?.sig, why }; }
      if (/WindowOver/.test(m)) { J({ kind: 'reveal_missed', why: scrub(e.message).slice(0, 160) }); return { state: 'released', sig: rel?.sig, why, revealed: false }; }
      J({ kind: 'reveal_failed', why: scrub(e.message).slice(0, 160) });
      return { state: 'released', sig: rel?.sig, why, revealed: false };
    }
  }
}
