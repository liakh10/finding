/* The review watcher: reruns a sample of counted sealed seats through its OWN clerk key (its own derived salt, so its calls never
   share a request commit with the seat's clerk and can never be read as that clerk's earlier answer) on the seat's exact template
   and the case's on-chain text, then compares. A disagreement is flagged for review in the report; the watcher never posts a
   review bond itself (that is an owner decision with SOL). Temperature 0 does not make models deterministic, so one differing
   rerun is a signal, a differing majority of the sampled seats against the finding is a flag.
   Spend: every call goes through the notary's lab budget guard, plus this guard: a per-run seat cap and the daily cap of the
   shared ledger (_x/flagship4/MODEL_LEDGER.tsv, agent `finding-verifier`, FINDING_BUDGET_USD, default $2). */
import fs from 'node:fs';
import { sha256, hex, fromB58, findPda } from '../../indexer/lib/bytes.mjs';
import { findingStatus } from '../../indexer/lib/fold.mjs';

export const AGENT = 'finding-verifier';

/** today's spend of one agent in the shared ledger (UTC day) */
export function spentToday(ledger, agent = AGENT, now = new Date()) {
  let usd = 0;
  const day = now.toISOString().slice(0, 10);
  try {
    for (const line of fs.readFileSync(ledger, 'utf8').split('\n').slice(1)) {
      const f = line.split('\t');
      if (f[1] === agent && f[0].startsWith(day)) usd += Number(f[8]) || 0;
    }
  } catch { /* no ledger yet */ }
  return usd;
}

/** seats worth a rerun: provisional findings still open to review, text known; deterministic order by seed */
export function pickSample(state, { max = 3, seed = 'watch', slot = state.head_slot ?? state.slot, perCase = 3 } = {}) {
  const out = [];
  for (const c of Object.values(state.cases)) {
    if (!c.text || findingStatus(c, slot) !== 'provisional' || c.review?.requested_slot) continue;
    const seats = c.seats.filter(s => s.status === 'sealed' && s.template).slice(0, perCase);
    const counted = Object.fromEntries(c.seats.filter(s => (s.status === 'sealed' || s.status === 'attested') && s.option !== null).map(s => [s.seat, s.option]));
    for (const s of seats) out.push({ case: c.case, seat: s.seat, code: s.seat, template: s.template, option: s.option, n_options: c.text.options.length, finding: c.finding.option, final_after_slot: c.finding.final_after_slot, counted, text: c.text, rank: hex(sha256(seed, c.case, String(s.seat))) });
  }
  out.sort((a, b) => (a.rank < b.rank ? -1 : 1));
  return out.slice(0, max);
}

/** local template files by their on-chain Template address (["template", template_hash]) */
export function templatesByAddress(list, programId) {
  const m = new Map();
  for (const t of list) if (t.template_hash) m.set(findPda(['template', Buffer.from(t.template_hash, 'hex')], programId)[0], t);
  return m;
}

/**
 * @param runner async ({template, text, caseKey, code}) → {option, letter, reasons, receipt_id} (throws on a failed call)
 */
export async function rerun({ state, runner, templates, max = 3, seed = 'watch', ledger = null, budgetUsd = Number(process.env.FINDING_BUDGET_USD || 2), log = () => {} }) {
  const sample = pickSample(state, { max, seed });
  const runs = [];
  for (const s of sample) {
    if (ledger && spentToday(ledger) >= budgetUsd) { log(`budget: ${AGENT} reached $${budgetUsd} today, stopping`); break; }
    const template = templates.get(s.template);
    if (!template) { runs.push({ ...strip(s), error: 'no local template for this seat' }); continue; }
    try {
      const r = await runner({ template, text: s.text, caseKey: s.case, code: s.code });
      runs.push({ ...strip(s), rerun: r.option, letter: r.letter, reasons: r.reasons ?? null, receipt_id: r.receipt_id ?? null, agree: r.option === s.option });
    } catch (e) { runs.push({ ...strip(s), error: String(e.message).slice(0, 200) }); }
  }
  return { runs, flags: flags(runs) };
}
const strip = s => ({ case: s.case, seat: s.seat, template: s.template, option: s.option, finding: s.finding, final_after_slot: s.final_after_slot, counted: s.counted });

/** per case: the counted votes with each rerun in place of its seat; if that bench would find otherwise (a clear plurality that is
    not the finding), flag for review; a seat that changed without changing the outcome is a note */
export function flags(runs) {
  const by = new Map();
  for (const r of runs) if (r.rerun !== undefined && r.rerun !== null) (by.get(r.case) || by.set(r.case, []).get(r.case)).push(r);
  const out = [];
  for (const [c, rs] of by) {
    const finding = rs[0].finding;
    const changed = rs.filter(r => !r.agree).map(r => r.seat);
    if (!changed.length) continue;
    const votes = { ...(rs[0].counted || {}) };
    for (const r of rs) votes[r.seat] = r.rerun;
    const tally = {};
    for (const o of Object.values(votes)) tally[o] = (tally[o] || 0) + 1;
    const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    const clear = sorted.length === 1 || sorted[0][1] > sorted[1][1];
    const top = Number(sorted[0][0]);
    if (clear && top !== finding) out.push({ case: c, level: 'review', finding, would_find: top, reruns: rs.length, changed, final_after_slot: rs[0].final_after_slot, note: 'with the reruns in place of their seats this bench would find otherwise: worth sending to the Full Court before it is final' });
    else out.push({ case: c, level: 'note', finding, reruns: rs.length, changed, note: 'some reruns answered differently without changing the outcome (models are not deterministic at temperature 0)' });
  }
  return out;
}

/** the default runner: the clerk's own notary path (template bytes, derived salt with the watcher's key, the program's checks) */
export async function clerkRunner({ notaryBase, vault, watcherKey }) {
  const { promptBytes, seatSalt } = await import('../../clerk/lib/case.mjs');
  const { notaryCall } = await import('../../clerk/lib/apostille.mjs');
  const { canonicalResponse, readAnswer, replyText } = await import('../../clerk/lib/template.mjs');
  return async ({ template, text, caseKey, code }) => {
    const prompt = promptBytes({ caseKey, question: text.question, options: text.options, record: text.record ?? '' });
    const salt = seatSalt(caseKey, code, fromB58(watcherKey, 32));
    const r = await notaryCall({ base: notaryBase, template, prompt, salt, vault });
    if (r.sealed !== 'yes' || r.status !== 200) throw new Error(`notary ${r.status} ${r.error || ''}`.trim());
    const a = readAnswer(template, canonicalResponse(r.status, r.bytes), text.options.length);
    let reasons = null;
    try { reasons = JSON.parse(replyText(a)).reasons ?? null; } catch { /* the reasons are optional for the comparison */ }
    return { option: a.option, letter: a.letter, reasons, receipt_id: r.id };
  };
}
