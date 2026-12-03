/* CONTRACT §8 `/state/*` views: pure functions of the state file, so api/v1 can import them instead of calling the port. */
import { findingStatus, stats, letter, GRADE } from './fold.mjs';
import { census } from './census.mjs';
import { sha256 } from './bytes.mjs';

/** the model's reasons from the canonical response bytes: the reply text after the template's locator up to its closing quote, kept
    only when sha256(those escaped bytes) is the seat's reasons_hash (the program's own check), then read as the reply JSON */
export function reasonsFrom(responseB64, locator, reasonsHashHex) {
  if (!responseB64 || !locator || !reasonsHashHex) return null;
  const r = Buffer.from(responseB64, 'base64');
  const open = Buffer.concat([Buffer.from(locator, 'utf8'), Buffer.from('{\\"finding\\":\\"', 'utf8')]);
  const at = r.indexOf(open);
  if (at < 0) return null;
  const start = at + Buffer.from(locator, 'utf8').length;
  let end = -1;
  for (let i = start; i < r.length; i++) { if (r[i] !== 0x22) continue; let k = 0; while (r[i - 1 - k] === 0x5c) k++; if (k % 2 === 0) { end = i; break; } }
  if (end < 0) return null;
  const text = r.subarray(start, end);
  if (Buffer.from(sha256(text)).toString('hex') !== reasonsHashHex) return null;
  try { const reply = JSON.parse(JSON.parse(`"${text.toString('utf8')}"`)); return typeof reply.reasons === 'string' ? reply.reasons : null; } catch { return null; }
}

const head = s => s.head_slot ?? s.slot;
const cut = (t, n) => { if (t === null || t === undefined) return null; const b = Buffer.from(t, 'utf8'); if (b.length <= n) return t; let s = b.subarray(0, n).toString('utf8'); return s.replace(/�$/, '') + '…'; };

export function health(s) {
  return { program_id: s.program_id, cursor: s.cursor, slot: s.slot, head_slot: head(s), lag_slots: s.head_slot ? Math.max(0, s.head_slot - s.slot) : null, events: s.n, chain_match: s.chain_match ?? null, mismatches: s.mismatches || [], compared: s.compared || {}, checked_slot: s.checked_slot ?? null };
}

export function statsView(s) { return stats({ ...s, slot: head(s) }, { review_fund_balance: s.pools?.review_fund ?? null }); }

function answered(c) { return c.seats.filter(x => x.status === 'sealed' || x.status === 'attested').length; }

export function docketRow(s, c) {
  const st = findingStatus(c, head(s));
  return {
    case: c.case, asker: c.asker, bench_id: c.bench_id, bench: s.benches[c.bench_id]?.name ?? null, standard: c.standard,
    question: cut(c.text?.question ?? null, 140), status: st ?? (c.closed ? 'closed' : c.status), seats_answered: answered(c), seats: c.seats_n || c.seats.length,
    option: c.finding?.option ?? null, letter: letter(c.finding?.option ?? null), ask_slot: c.ask_slot, last_slot: c.last_slot,
    review: c.review ? (c.review.result ? (c.review.result.overturned ? 'overturned' : 'upheld') : 'open') : null, partial: c.partial || undefined,
  };
}

export function cases(s, { status, bench, asker, limit = 50, before } = {}) {
  let list = Object.values(s.cases);
  if (bench !== undefined && bench !== null && bench !== '') list = list.filter(c => String(c.bench_id) === String(bench));
  if (asker) list = list.filter(c => c.asker === asker);
  let rows = list.map(c => docketRow(s, c));
  if (status) rows = rows.filter(r => r.status === status);
  rows.sort((a, b) => b.ask_slot - a.ask_slot || (a.case < b.case ? 1 : -1));
  if (before !== undefined && before !== null && before !== '') rows = rows.filter(r => r.ask_slot < Number(before));
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  return { rows: rows.slice(0, n), next_before: rows.length > n ? rows[n - 1].ask_slot : null };
}

function seatView(s, seat) {
  const t = s.templates[seat.template];
  return {
    ...seat, model: t?.model ?? null, provider_id: t?.provider_id ?? null, letter: letter(seat.option),
    grade_name: seat.grade === null ? null : GRADE[seat.grade] ?? String(seat.grade),
  };
}

export function caseView(s, key, answers = null) {
  const c = s.cases[key];
  if (!c) return null;
  const st = findingStatus(c, head(s));
  const events = (c.events || []).map(n => s.feed.find(e => e.n === n)).filter(Boolean).map(e => ({ n: e.n, sig: e.sig, slot: e.slot, name: e.name }));
  return {
    ...c, events, status_now: st ?? (c.closed ? 'closed' : c.status),
    bench: s.benches[c.bench_id] ?? null,
    seats: c.seats.map(x => withReasons(s, seatView(s, x), answers?.[String(x.seat)])),
    review: c.review ? { ...c.review, seats: c.review.seats.map(x => withReasons(s, seatView(s, x), answers?.[String(16 + x.seat)])) } : null,
    finding: c.finding ? { ...c.finding, status_now: st, letter: letter(c.finding.option), label: c.text?.options?.[c.finding.option] ?? null } : null,
  };
}

function withReasons(s, v, a) {
  if (!a || v.status !== 'sealed') return v;
  const t = s.templates[v.template];
  return { ...v, reasons: reasonsFrom(a.response_b64, t?.locator, v.reasons_hash) };
}

export function findingView(s, key) {
  const c = s.cases[key];
  if (!c || !c.finding) return null;
  const f = c.finding;
  const st = findingStatus(c, head(s));
  const opt = st === 'overturned' ? f.overturned_by?.option ?? null : f.option;
  return {
    case: c.case, finding: f.finding, option: opt, letter: letter(opt), label: c.text?.options?.[opt] ?? null, status: st, standard: f.standard,
    weights: f.weights, seated_weight: f.seated_weight, answered: f.answered, lowest_grade: f.lowest_grade,
    lowest_grade_name: GRADE[f.lowest_grade] ?? String(f.lowest_grade), provisional_slot: f.provisional_slot, final_after_slot: f.final_after_slot,
    original_option: st === 'overturned' ? f.option : undefined, overturned_by: f.overturned_by ?? null,
  };
}

export function clerks(s) {
  return Object.values(s.clerks).map(k => ({ ...k, on_time_rate: k.assigned ? k.on_time / k.assigned : null })).sort((a, b) => b.answered - a.answered || (a.clerk < b.clerk ? -1 : 1));
}
export const clerk = (s, key) => (s.clerks[key] ? clerks({ clerks: { [key]: s.clerks[key] } })[0] : null);
export const templates = s => Object.values(s.templates);
export const benches = s => Object.values(s.benches);
export const cites = s => Object.values(s.cites).map(p => ({ program: p.program, cites: p.cites, cases: p.cases.length, first_slot: p.first_slot, last_slot: p.last_slot })).sort((a, b) => b.cites - a.cites);

export function events(s, { after = 0, limit = 200 } = {}) {
  const a = Number(after) || 0;
  const n = Math.max(1, Math.min(1000, Number(limit) || 200));
  const rows = s.feed.filter(e => e.n > a).slice(0, n);
  const oldest = s.feed[0]?.n ?? null;
  return { rows, last: s.n, oldest, gap: oldest !== null && a + 1 < oldest };
}

export function censusView(s, q = {}) {
  return census(s, { from_slot: q.from_slot ? Number(q.from_slot) : 0, to_slot: q.to_slot ? Number(q.to_slot) : Infinity, versions: s.versions || {} });
}

/** every account the program created (A2-13: the wind-down enumerates these by address); ?kind= filters */
export function accounts(s, { kind } = {}) {
  const out = [];
  for (const [k, m] of Object.entries(s.accounts?.kinds || {})) { if (kind && k !== kind) continue; for (const [address, x] of Object.entries(m)) out.push({ kind: k, address, ...x }); }
  return out;
}
