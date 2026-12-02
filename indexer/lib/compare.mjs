/* State vs chain (CONTRACT §8: "indexer state equal to chain state"). Accounts are read by address only (the ones the events
   named), decoded with the IDL, flattened to `path → value`, and compared on the fields both sides know. A field the account does
   not have is skipped, never guessed; `compared` lists what was checked so a test can require coverage. */
import { findingStatus, named, STATUS } from './fold.mjs';

/** flatten a decoded account: {a: {b: 1}, seats: [{option: 2}]} → [['a.b', 1], ['seats.0.option', 2]] */
export function flat(o, p = '', out = []) {
  if (o === null || o === undefined || typeof o !== 'object' || o instanceof Uint8Array) { out.push([p, o]); return out; }
  if (Array.isArray(o)) { o.forEach((v, i) => flat(v, p ? `${p}.${i}` : String(i), out)); return out; }
  for (const [k, v] of Object.entries(o)) flat(v, p ? `${p}.${k}` : k, out);
  return out;
}
/** the first field whose last path segment is one of `names` (shallowest first) */
export function pick(account, names) {
  const f = flat(account).sort((a, b) => a[0].split('.').length - b[0].split('.').length);
  for (const n of names) {
    const hit = f.find(([p]) => p === n || p.endsWith(`.${n}`));
    if (hit) return { path: hit[0], value: hit[1] };
  }
  return null;
}
const norm = v => (typeof v === 'bigint' ? v.toString() : typeof v === 'boolean' ? (v ? '1' : '0') : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v === null || v === undefined ? null : String(v));

export class Comparer {
  constructor() { this.mismatches = []; this.compared = new Map(); }
  check(where, field, ours, account, names) {
    const hit = pick(account, names);
    if (!hit) return;
    this.compared.set(`${where.split(':')[0]}.${field}`, (this.compared.get(`${where.split(':')[0]}.${field}`) || 0) + 1);
    const a = norm(ours), b = norm(hit.value);
    if (a !== b) this.mismatches.push({ where, field, ours: a, chain: b, path: hit.path });
  }
}

/** Config counters ↔ state counters (names from SPEC §5 Config) */
export const CONFIG_COUNTERS = [
  ['cases', ['cases', 'case_count']],
  ['no_finding', ['no_findings', 'no_finding']],
  ['seats_sealed_a', ['seats_sealed_a']],
  ['seats_sealed_b', ['seats_sealed_b']],
  ['seats_attested', ['seats_attested']],
  ['lamports_to_clerks', ['lamports_to_clerks']],
  ['reviews', ['reviews']],
  ['overturned', ['overturned']],
  ['cites', ['cites']],
  ['cheats', ['cheats']],
];

export function compareConfig(cmp, state, config) {
  if (!config) return;
  for (const [k, names] of CONFIG_COUNTERS) cmp.check('config', k, state.counters[k], config, names);
  // findings = every tally that wrote an option (provisional + final at tally), when the program keeps that counter
  const findings = state.counters.tallied - state.counters.no_finding;
  cmp.check('config', 'findings', findings, config, ['findings']);
}

const optOf = v => (v === null || v === undefined || Number(v) === 255 ? null : Number(v));

export function compareCase(cmp, state, c, acc, slot) {
  if (!acc) return;
  const w = `case:${c.case}`;
  cmp.check(w, 'asker', c.asker, acc, ['asker']);
  cmp.check(w, 'bench_id', c.bench_id, acc, ['bench_id', 'bench']);
  if (c.record_hash) cmp.check(w, 'record_hash', c.record_hash, acc, ['record_hash']);
  const seatsField = pick(acc, ['seats']);
  const seats = Array.isArray(acc.seats) ? acc.seats : null;
  if (seats) {
    seats.forEach((s, i) => {
      const ours = c.seats[i];
      if (!ours || !s || typeof s !== 'object') return;
      const counted = ours.status === 'sealed' || ours.status === 'attested';
      const o = pick(s, ['option']);
      if (o) {
        cmp.compared.set('case.seat_option', (cmp.compared.get('case.seat_option') || 0) + 1);
        const chainOpt = optOf(o.value);
        const chainVoidOrOpen = chainOpt === null;
        if (counted ? chainOpt !== ours.option : !chainVoidOrOpen && ours.status !== 'void') cmp.mismatches.push({ where: w, field: `seats.${i}.option`, ours: ours.option, chain: chainOpt });
      }
      const k = pick(s, ['answering_clerk', 'clerk']);
      if (k && counted && ours.kind === 'sealed') cmp.check(w, `seats.${i}.clerk`, ours.clerk, s, ['answering_clerk', 'clerk']);
    });
  } else if (seatsField) { /* seats packed differently: skip */ }
  if (c.finding) {
    const f = pick(acc, ['finding_option', 'option']);
    if (f) { cmp.compared.set('case.option', (cmp.compared.get('case.option') || 0) + 1); const chainOpt = optOf(f.value); if (chainOpt !== c.finding.option && c.finding.status !== 'overturned') cmp.mismatches.push({ where: w, field: 'option', ours: c.finding.option, chain: chainOpt }); }
  }
}

export function compareFinding(cmp, state, c, acc, slot) {
  if (!acc || !c.finding) return;
  const w = `finding:${c.finding.finding}`;
  cmp.check(w, 'case', c.case, acc, ['case']);
  const o = pick(acc, ['option']);
  if (o) {
    cmp.compared.set('finding.option', (cmp.compared.get('finding.option') || 0) + 1);
    const ours = c.finding.status === 'overturned' ? c.finding.overturned_by?.option ?? null : c.finding.option;
    if (optOf(o.value) !== ours) cmp.mismatches.push({ where: w, field: 'option', ours, chain: optOf(o.value) });
  }
  const st = pick(acc, ['status']);
  if (st) {
    cmp.compared.set('finding.status', (cmp.compared.get('finding.status') || 0) + 1);
    const chain = named(st.value, STATUS);
    const ours = c.finding.status;
    // the account may never flip to `final` (finality is by slot); a provisional account with a final-by-slot state agrees
    const ok = chain === ours || (chain === 'provisional' && findingStatus(c, slot) === 'final');
    if (!ok) cmp.mismatches.push({ where: w, field: 'status', ours, chain });
  }
  cmp.check(w, 'final_after_slot', c.finding.final_after_slot, acc, ['final_after_slot']);
}

export function compareClerk(cmp, state, k, acc) {
  if (!acc) return;
  const w = `clerk:${k.clerk}`;
  cmp.check(w, 'answered', k.answered, acc, ['answered']);
  cmp.check(w, 'cheats', k.cheats, acc, ['cheats']);
  cmp.check(w, 'caps', k.caps, acc, ['caps', 'capabilities']);
}
