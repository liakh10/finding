// Docket rows (home and /docket) and the live counters (home and /status). Rows come from /v1/cases; the thumbnail is the same
// figure the finding page draws (seeds are case:seat:letter), at thumbnail quality.
import { normalize, benchSVG } from './bench.js';
import { esc, int, sol, short, standard, grade, FINDING_STATUS } from './fmt.js';

/** a docket row → the case shape normalize() takes (seats from seat_votes) */
export function rowCase(r) {
  const votes = r.seat_votes || [];
  return {
    case: r.case, question: r.question, options: r.options || [], standard: r.standard,
    seats: votes.map((l, i) => ({ index: i, option: l, status: l ? 'sealed' : 'assigned' })),
    finding: r.status && !['open', 'asked', 'assigned'].includes(r.status) ? { option: r.option, status: r.status } : null,
    status: r.status,
  };
}

export function rowHTML(r) {
  const n = normalize(rowCase(r));
  const thumb = benchSVG(n, { size: 160, quality: 'thumb', grid: false });
  const st = String(r.status || 'open');
  // overturned rows: the API's option is the one that stands (the Full Court's)
  const l = st === 'overturned' ? String((typeof r.overturned_by === 'string' ? r.overturned_by : r.option) || '') : r.option && st !== 'no_finding' ? String(r.option) : '';
  const votes = (r.seat_votes || []).map(v => `<i class="${v ? (v === l ? 'win' : 'on') : ''}">${esc(v || '')}</i>`).join('');
  const answered = r.seats_answered ?? (r.seat_votes || []).filter(Boolean).length;
  const seats = r.seats ?? (r.seat_votes || []).length;
  const g = grade(r.lowest_grade);
  return `<li><a class="row" href="/f/${encodeURIComponent(r.case)}">`
    + `<span class="thumb">${thumb}</span>`
    + `<span class="rbody"><span class="rq">${esc(r.question || '')}</span><span class="rmeta">${esc(short(r.case))} · ${esc(r.bench_name || (r.bench_id !== undefined && r.bench_id !== null ? `bench ${r.bench_id}` : ''))} · ${esc(standard(r.standard).short)}${r.ask_slot ? ` · slot ${esc(int(r.ask_slot))}` : ''}</span></span>`
    + `<span class="rl${l ? '' : ' none'}" aria-label="${l ? `finding ${esc(l)}` : 'no finding letter'}">${l ? esc(l) : st === 'no_finding' ? '∅' : '·'}</span>`
    + `<span class="rv"><span class="votes">${votes}</span>${esc(int(answered))} of ${esc(int(seats))} seats${g ? ` · ${esc(g)}` : ''}</span>`
    + `<span class="rs"><span class="st-${esc(st)}">${esc(FINDING_STATUS[st] || st)}</span></span>`
    + '</a></li>';
}

export function rowsHTML(items) {
  return `<ul class="rows">${items.map(rowHTML).join('')}</ul>`;
}

/** the six first-screen counters; s = /v1/stats or null (unavailable) */
export function countersHTML(s) {
  const na = '<span class="mute" title="the API is not answering">n/a</span>';
  const f = s?.findings || {};
  const seats = s?.seats || {};
  const delivered = s ? Number(f.final || 0) + Number(f.provisional || 0) + Number(f.overturned || 0) : null;
  const sealed = s ? Number(seats.sealed_a || 0) + Number(seats.sealed_b || 0) : null;
  const cells = [
    [s ? int(delivered) : na, 'Findings delivered', s ? `${int(f.final || 0)} final · ${int(f.provisional || 0)} provisional` : ''],
    [s ? int(sealed) : na, 'Seats sealed', s ? `${int(seats.sealed_a || 0)} A · ${int(seats.sealed_b || 0)} B · ${int(seats.attested || 0)} attested` : ''],
    [s ? `${sol(s.lamports_to_clerks || 0)}<small>SOL</small>` : na, 'Paid to clerks', s ? 'per sealed answer' : ''],
    [s ? int(s.overturned || 0) : na, 'Overturned on review', s ? `${int(s.reviews || 0)} reviews` : ''],
    [s ? int(s.citing_programs || 0) : na, 'Programs that cited a finding', s ? `${int(s.cites || 0)} cites` : ''],
    [s ? int(s.clerks_active || 0) : na, 'Clerks active', s && s.cheats ? `${int(s.cheats)} cheats proven` : s ? 'bonded, per provider' : ''],
  ];
  return cells.map(([n, l, sub]) => `<div><div class="n">${n}</div><div class="l">${l}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`).join('');
}
