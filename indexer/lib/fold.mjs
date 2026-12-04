/* The fold: CONTRACT §8 events → indexer state. Pure (no I/O): `apply(state, event, ctx)` with ctx = {sig, slot}. Events are
   applied once each, in chain order; the indexer's cursor guarantees that. An event about a case the state has not seen (the
   indexer started late, or a test feeds a slice) makes a stub marked `partial`, never a crash.
   Codes (unless the IDL defines enums, whose variant names are accepted the same way):
     standard 0 balance, 1 clear, 2 beyond · mode 0 sealed, 1 sealed_or_attested, 2 attested ·
     finding status 1 provisional, 2 final, 3 overturned, 4 no_finding · grade 0 attested, 1 sealed B, 2 sealed A, 3 sealed A+
     (Apostille grade + 1) · seat codes 0..8 bench seats, 16..24 Full Court seats (an explicit `court` flag also works) ·
     attested outcome 0 voted, 1 split, 2 void · refund reason 1 unanswered seats, 2 expired, 3 review deposit · option 255 none */

export const STANDARD = ['balance', 'clear', 'beyond'];
export const MODE = ['sealed', 'sealed_or_attested', 'attested'];
export const STATUS = { 1: 'provisional', 2: 'final', 3: 'overturned', 4: 'no_finding' };
export const GRADE = { 0: 'attested', 1: 'B', 2: 'A', 3: 'A+' };
export const ATTESTED = 0;
export const COURT_BASE = 16;
/** (index, court) from a seat code (0..8 bench, 16..24 Full Court) or an explicit court flag */
export function seatCode(d) {
  const code = Number(d.seat ?? 0);
  if (code >= COURT_BASE) return [code - COURT_BASE, true];
  return [code, !!d.court];
}
export const OUTCOME = ['voted', 'split', 'void'];
export const REFUND = { 1: 'unanswered', 2: 'cherry_pick_clawback', 3: 'review_deposit', 4: 'finding_bond', 5: 'wind_down' };
export const NONE = 255;
const FEED_MAX = 5000;

const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]/g, '_').toLowerCase();
/** an enum field as a name: IDL enums decode to a variant name, plain u8 codes go through the table */
export function named(v, table) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return snake(v);
  if (typeof v === 'object') return snake(Object.keys(v)[0]);
  const t = Array.isArray(table) ? table[v] : table[v];
  return t ?? `code_${v}`;
}
const big = v => (v === null || v === undefined ? 0n : BigInt(v));
const add = (o, k, v) => { o[k] = (big(o[k]) + big(v)).toString(); };
const hexOf = v => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : typeof v === 'string' ? v : Array.isArray(v) ? Buffer.from(v).toString('hex') : v);
const opt = v => (v === null || v === undefined || Number(v) === NONE ? null : Number(v));
export const letter = i => (i === null || i === undefined ? null : String.fromCharCode(65 + Number(i)));

export function emptyState(programId) {
  return {
    v: 1, program_id: programId, cursor: null, slot: 0, n: 0,
    config: null, templates: {}, benches: {}, clerks: {}, cases: {}, cites: {},
    counters: {
      cases: 0, tallied: 0, provisional: 0, final_at_tally: 0, no_finding: 0, overturned: 0, upheld: 0, reviews: 0,
      seats_sealed_a: 0, seats_sealed_b: 0, seats_attested: 0, seats_void: 0, cheats: 0, misses: 0, cites: 0,
      lamports_to_clerks: '0', refunded: '0', crank_paid: '0', review_fund_in: '0', review_fund_paid: '0', treasury_in: '0',
      treasury_out: '0', cherry_pick_paid: '0', clerks_registered: 0,
    },
    feed: [], unknown: [],
  };
}

function newCase(state, key, ctx, partial) {
  const c = {
    case: key, partial: !!partial, asker: null, payer: null, nonce: null, record: null, record_hash: null, bench_id: null,
    standard: null, n_options: null, seats_n: 0, mode: null, ask_slot: ctx.slot, ask_sig: ctx.sig, answer_end_slot: null,
    review_slots: null, seat_fees: '0', court_fee: '0', fee_exempt: false, callback: null, status: 'asked', text: null,
    seats: [], court: null, finding: null, review: null, closed: false,
    money: { paid_to_clerks: '0', refunded: '0', to_review_fund: '0', to_treasury: '0', crank: '0' },
    callbacks: [], cited: 0, last_slot: ctx.slot, events: [],
  };
  state.cases[key] = c;
  return c;
}
const caseOf = (state, key, ctx) => state.cases[key] || newCase(state, key, ctx, true);

function newSeat(i) {
  return {
    seat: i, designated: null, assigned_slot: null, designated_until_slot: null, status: 'open', kind: null, clerk: null,
    template: null, option: null, grade: null, receipt: null, request_commit: null, response_commit: null,
    model_reported_hash: null, reasons_hash: null, usage: null, posted_slot: null, sig: null, attested: [], paid: '0',
    void_reason: null,
  };
}
function seatList(c, court) {
  if (!court) return c.seats;
  if (!c.review) c.review = newReview(null);
  return c.review.seats;
}
function seatOf(c, i, court) {
  const list = seatList(c, court);
  while (list.length <= i) list.push(newSeat(list.length));
  return list[i];
}
function newReview(ev) {
  return { review: ev?.review ?? null, reviewer: ev?.reviewer ?? null, deposit: '0', stake: '0', court_bench: null, seats_n: 0, answer_end_slot: null, requested_slot: null, seats: [], result: null };
}

function clerkOf(state, key, ctx) {
  if (!state.clerks[key]) {
    state.clerks[key] = {
      clerk: key, owner: null, bond: '0', caps: '0', status: 'active', registered_slot: ctx.slot, exit_after_slot: null,
      assigned: 0, answered: 0, on_time: 0, attested: 0, earned: '0', claimed: '0', cheats: 0, misses: 0, last_slot: ctx.slot, partial: true,
    };
  }
  return state.clerks[key];
}

const crankPaid = (state, c, d) => { if (d.crank_fee !== undefined) { add(state.counters, 'crank_paid', d.crank_fee); if (c) add(c.money, 'crank', d.crank_fee); } };

const H = {
  ConfigInitialized(s, d, ctx) {
    s.config = { ...(s.config || {}), admin: d.admin, dev: d.dev ?? null, treasury: d.treasury ?? null, apostille_program: d.apostille_program, domain: d.domain ? hexOf(d.domain) : null, root_mint: d.root_mint ?? s.config?.root_mint ?? null, init_slot: ctx.slot, paused: 0 };
  },
  ParamsSet(s, d, ctx) { s.config = { ...(s.config || {}), params_slot: ctx.slot }; },
  PausedSet(s, d) { s.config = { ...(s.config || {}), paused: d.flags }; },
  TemplateProposed(s, d, ctx) {
    s.templates[d.template] = {
      template: d.template, hash: hexOf(d.hash), provider_id: d.provider_id, endpoint_id: d.endpoint_id, model: d.model,
      max_tokens: d.max_tokens, active_after_slot: String(d.active_after_slot), status: 'proposed',
      history: [{ what: 'proposed', slot: ctx.slot, sig: ctx.sig }],
    };
  },
  TemplateActivated(s, d, ctx) { const t = s.templates[d.template] || (s.templates[d.template] = { template: d.template, history: [], partial: true }); t.status = 'active'; t.history.push({ what: 'activated', slot: ctx.slot, sig: ctx.sig }); },
  TemplateRetired(s, d, ctx) { const t = s.templates[d.template] || (s.templates[d.template] = { template: d.template, history: [], partial: true }); t.status = 'retired'; t.history.push({ what: 'retired', slot: ctx.slot, sig: ctx.sig }); },
  BenchProposed(s, d, ctx) {
    s.benches[d.bench_id] = {
      bench_id: d.bench_id, name: d.name, seats: d.templates.map((t, i) => ({ template: t, weight: d.weights[i] ?? 1, seat_fee: String(d.seat_fees[i] ?? 0) })),
      min_grade: d.min_grade, mode: named(d.mode, MODE), min_seats: d.min_seats, review_bench: d.review_bench,
      active_after_slot: String(d.active_after_slot), status: 'proposed', history: [{ what: 'proposed', slot: ctx.slot, sig: ctx.sig }],
    };
  },
  BenchActivated(s, d, ctx) { const b = s.benches[d.bench_id] || (s.benches[d.bench_id] = { bench_id: d.bench_id, seats: [], history: [], partial: true }); b.status = 'active'; b.history.push({ what: 'activated', slot: ctx.slot, sig: ctx.sig }); },
  BenchRetired(s, d, ctx) { const b = s.benches[d.bench_id] || (s.benches[d.bench_id] = { bench_id: d.bench_id, seats: [], history: [], partial: true }); b.status = 'retired'; b.history.push({ what: 'retired', slot: ctx.slot, sig: ctx.sig }); },
  TreasuryWithdrawn(s, d) { add(s.counters, 'treasury_out', d.amount); },

  ClerkRegistered(s, d, ctx) {
    const fresh = !s.clerks[d.clerk] || s.clerks[d.clerk].partial;
    const k = clerkOf(s, d.clerk, ctx);
    // top_up_bond re-emits ClerkRegistered with the new bond: same clerk, bond replaced, registration slot kept
    Object.assign(k, { owner: d.owner, bond: String(d.bond), caps: String(d.caps ?? k.caps ?? 0), status: k.status === 'exiting' ? 'exiting' : 'active', registered_slot: fresh ? ctx.slot : k.registered_slot, partial: false, region: d.region ?? null });
    if (fresh) s.counters.clerks_registered++;
  },
  ClerkCapsSet(s, d, ctx) { clerkOf(s, d.clerk, ctx).caps = String(d.caps); },
  ClerkExitRequested(s, d, ctx) { const k = clerkOf(s, d.clerk, ctx); k.status = 'exiting'; k.exit_after_slot = String(d.exit_after_slot); },
  ClerkExited(s, d, ctx) { const k = clerkOf(s, d.clerk, ctx); k.status = 'exited'; k.bond = '0'; k.bond_returned = String(d.bond_returned); },
  ClerkClaimed(s, d, ctx) { add(clerkOf(s, d.clerk, ctx), 'claimed', d.amount); },

  CaseAsked(s, d, ctx) {
    const c = s.cases[d.case] || newCase(s, d.case, ctx, false);
    Object.assign(c, {
      partial: false, asker: d.asker, payer: d.payer, nonce: String(d.nonce), record: d.record, record_hash: hexOf(d.record_hash),
      bench_id: d.bench_id, standard: named(d.standard, STANDARD), n_options: d.n_options, seats_n: d.seats, mode: named(d.mode, MODE),
      ask_slot: ctx.slot, ask_sig: ctx.sig, answer_end_slot: String(d.answer_end_slot), review_slots: String(d.review_slots),
      seat_fees: String(d.seat_fees), court_fee: String(d.court_fee), finding_bond: String(d.finding_bond ?? 0), fee_exempt: !!d.fee_exempt, callback: d.callback ?? null,
    });
    for (let i = 0; i < d.seats; i++) seatOf(c, i, false);
    s.counters.cases++;
  },
  SeatsAssigned(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    d.clerks.forEach((k, i) => {
      const seat = seatOf(c, i, !!d.court);
      seat.designated = k === '11111111111111111111111111111111' ? null : k;
      seat.assigned_slot = ctx.slot;
      seat.designated_until_slot = String(d.designated_until_slot);
      if (seat.designated) clerkOf(s, seat.designated, ctx).assigned++;
    });
    if (!d.court && c.status === 'asked') c.status = 'assigned';
    crankPaid(s, c, d);
  },
  SeatRedesignated(s, d, ctx) {
    // A2-01/A2-02: a new phase's designation fixed on chain; a taker that posted nothing pays miss_bps (to the fund) and a miss
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    const ds = (d.clerks || []).filter(k => k && k !== '11111111111111111111111111111111');
    seat.designated = ds[0] ?? null; seat.phase = d.phase; seat.drawn = d.clerks;
    (seat.phases ||= []).push({ phase: d.phase, clerks: d.clerks, missed: d.missed, slot: ctx.slot });
    if (ds[0]) clerkOf(s, ds[0], ctx).assigned++;
    if (d.missed && d.missed !== '11111111111111111111111111111111' && big(d.to_fund) > 0n) { clerkOf(s, d.missed, ctx).misses++; s.counters.misses++; }
    add(s.counters, 'review_fund_in', d.to_fund);
  },
  SeatTaken(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    (seat.takes ||= []).push({ clerk: d.clerk, phase: d.phase, salt_hash: hexOf(d.salt_hash), slot: ctx.slot });
  },
  RootMintSet(s, d) { s.config = { ...(s.config || {}), root_mint: d.mint, decimals: d.decimals }; },
  RollOpened(s, d, ctx) { (s.rolls ||= []).push({ provider: d.provider, page: d.page, slot: ctx.slot }); },
  // R5-01: an exited clerk's roll entry went on the roll's free list (the next first join takes it)
  RollEntryFreed(s, d, ctx) { (s.rolls_freed ||= []).push({ provider: d.provider, pos: d.pos, clerk: d.clerk, slot: ctx.slot }); if (s.rolls_freed.length > 1000) s.rolls_freed.shift(); },
  ClosingBegun(s, d, ctx) { s.config = { ...(s.config || {}), closing_slot: ctx.slot }; },
  FindingRetallied(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    if (!c.finding) return;
    c.finding.retallied = { from: { option: c.finding.option, status: c.finding.status }, slot: ctx.slot };
    c.finding.option = opt(d.option); c.finding.status = named(d.status, STATUS); c.finding.weights = [...d.votes].map(Number);
    c.finding.answered = d.answered; c.finding.lowest_grade = d.grade;
    delete c.finding.retally;
  },
  SeatVoided(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    if (seat.status !== 'void') s.counters.seats_void++;
    seat.status = 'void'; seat.void_reason = 'notary_faulted'; seat.voided = { notary: d.notary, fault_seq: String(d.fault_seq), slot: ctx.slot };
  },
  SealedAnswerPosted(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    Object.assign(seat, {
      status: 'sealed', kind: 'sealed', clerk: d.clerk, template: d.template, option: opt(d.option), grade: d.grade,
      receipt: { notary: d.notary, batch_seq: String(d.batch_seq), leaf_index: d.leaf_index, leaf: hexOf(d.leaf), before_slot: String(d.before_slot), witnessed: !!d.witnessed },
      request_commit: hexOf(d.request_commit), response_commit: hexOf(d.response_commit), model_reported_hash: hexOf(d.model_reported_hash),
      reasons_hash: hexOf(d.reasons_hash), usage: { in: d.usage_in, out: d.usage_out }, posted_slot: ctx.slot, sig: ctx.sig, designated_post: !!d.designated,
      salt: d.salt ? hexOf(d.salt) : null,
    });
    const k = clerkOf(s, d.clerk, ctx);
    k.answered++; if (d.designated) k.on_time++; k.last_slot = ctx.slot;
    if (Number(d.grade) >= 2) s.counters.seats_sealed_a++; else s.counters.seats_sealed_b++;
  },
  AttestedClerkDrawn(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    seat.kind = 'attested';
    if (!seat.attested.find(a => a.clerk === d.clerk)) seat.attested.push({ clerk: d.clerk, third: !!d.third, commit: null, option: null, reasons_hash: null, drawn_slot: ctx.slot });
  },
  AttestedCommitted(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    seat.kind = 'attested';
    let a = seat.attested.find(x => x.clerk === d.clerk);
    if (!a) { a = { clerk: d.clerk, third: false, commit: null, option: null, reasons_hash: null }; seat.attested.push(a); }
    a.commit = hexOf(d.commit); a.commit_slot = ctx.slot;
  },
  AttestedRevealed(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    let a = seat.attested.find(x => x.clerk === d.clerk);
    if (!a) { a = { clerk: d.clerk, third: false, commit: null }; seat.attested.push(a); }
    a.option = opt(d.option); a.reasons_hash = hexOf(d.reasons_hash); a.reveal_slot = ctx.slot;
  },
  AttestedSettled(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    const outcome = named(d.outcome, OUTCOME);
    seat.kind = 'attested';
    if (outcome === 'voted') {
      seat.status = 'attested'; seat.option = opt(d.option); seat.grade = ATTESTED; seat.posted_slot = ctx.slot; seat.sig = ctx.sig;
      s.counters.seats_attested++;
      for (const a of seat.attested) if (a.option === seat.option) { const k = clerkOf(s, a.clerk, ctx); k.answered++; k.attested++; }
    } else if (outcome === 'split') seat.status = 'split';
    else { seat.status = 'void'; seat.void_reason = 'attested'; s.counters.seats_void++; }
    for (const m of d.missed || []) { clerkOf(s, m, ctx).misses++; s.counters.misses++; }
    add(s.counters, 'review_fund_in', d.to_fund);
    crankPaid(s, c, d);
  },
  // R2-02/R3-01/R4-04: a release in two steps (the salt stays secret until reveal_release), a charge when it never came, a proof of a
  // dropped answer; the seat itself moves on through SeatRedesignated / SealedAnswerPosted
  SeatReleased(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    (seat.releases ||= []).push({ clerk: d.clerk, released_slot: String(d.released_slot), reveal_from_slot: String(d.reveal_from_slot), reveal_until_slot: String(d.reveal_until_slot), slot: ctx.slot });
  },
  ReleaseRevealed(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    const r = (seat.releases || []).find(x => x.clerk === d.clerk);
    if (r) Object.assign(r, { salt: hexOf(d.salt), revealed_slot: ctx.slot }); else (seat.releases ||= []).push({ clerk: d.clerk, released_slot: String(d.released_slot), salt: hexOf(d.salt), revealed_slot: ctx.slot });
  },
  ReleaseCharged(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    const r = (seat.releases || []).find(x => x.clerk === d.clerk);
    if (r) r.charged = { to_fund: String(d.to_fund), slot: ctx.slot };
    // R5-02: a release never revealed is charged cheat_bps + the miss price and bars the clerk (a miss and a cheat)
    const k = clerkOf(s, d.clerk, ctx); k.misses++; k.cheats++; s.counters.misses++; s.counters.cheats++;
    add(s.counters, 'review_fund_in', d.to_fund);
  },
  ReleaseProven(s, d, ctx) {
    const seat = seatOf(caseOf(s, d.case, ctx), ...seatCode(d));
    const r = (seat.releases || []).find(x => x.clerk === d.clerk);
    const proof = { prover: d.prover, leaf: hexOf(d.leaf), to_prover: String(d.to_prover), to_fund: String(d.to_fund), slot: ctx.slot, sig: ctx.sig };
    if (r) r.proven = proof; else (seat.releases ||= []).push({ clerk: d.clerk, proven: proof });
    clerkOf(s, d.clerk, ctx).cheats++; s.counters.cheats++;
    add(s.counters, 'review_fund_in', d.to_fund);
  },
  CherryPickProven(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    const was = seat.status;
    const slashed = d.slashed === undefined ? true : !!d.slashed; // a redraw proof voids the vote without a slash
    seat.status = 'void'; seat.void_reason = slashed ? 'cherry_pick' : 'redraw';
    seat.cherry_pick = { slashed, prover: d.prover, counted_leaf: hexOf(d.counted_leaf), earlier_leaf: hexOf(d.earlier_leaf), earlier_notary: d.earlier_notary, earlier_batch_seq: String(d.earlier_batch_seq), earlier_leaf_index: d.earlier_leaf_index, to_prover: String(d.to_prover), to_fund: String(d.to_fund), slot: ctx.slot, sig: ctx.sig };
    if (was === 'sealed') s.counters.seats_void++;
    // the program re-tallies a provisional bench finding in place (no event): the indexer takes the Finding account on refresh
    if (c.finding && seatCode(d)[0] === Number(d.seat) && !seatCode(d)[1] && c.finding.status !== 'overturned') c.finding.retally = true;
    // a cheat: cheats on the clerk and the Config; a redraw (FF-30): miss_bps of the bond, a miss on the clerk (the Config counts no miss)
    if (slashed) { clerkOf(s, d.clerk, ctx).cheats++; s.counters.cheats++; } else { clerkOf(s, d.clerk, ctx).misses++; s.counters.redraws = (s.counters.redraws || 0) + 1; }
    add(s.counters, 'cherry_pick_paid', d.to_prover);
    add(s.counters, 'review_fund_in', d.to_fund);
  },
  SeatPaid(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const seat = seatOf(c, ...seatCode(d));
    add(seat, 'paid', d.amount);
    add(clerkOf(s, d.clerk, ctx), 'earned', d.amount);
    add(c.money, 'paid_to_clerks', d.amount);
    add(s.counters, 'lamports_to_clerks', d.amount);
  },
  CaseTallied(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const status = named(d.status, STATUS);
    c.finding = {
      finding: d.finding, option: opt(d.option), status, standard: named(d.standard, STANDARD), weights: [...d.weights].map(Number),
      seated_weight: d.seated_weight, total_weight: d.total_weight ?? null, answered: d.answered, lowest_grade: d.lowest_grade, provisional_slot: String(d.provisional_slot),
      final_after_slot: String(d.final_after_slot), tally_slot: ctx.slot, tally_sig: ctx.sig,
    };
    c.status = 'tallied';
    add(c.money, 'refunded', d.refunded); add(c.money, 'to_review_fund', d.to_review_fund); add(c.money, 'to_treasury', d.to_treasury);
    add(s.counters, 'refunded', d.refunded); add(s.counters, 'review_fund_in', d.to_review_fund); add(s.counters, 'treasury_in', d.to_treasury);
    s.counters.tallied++;
    if (status === 'no_finding') s.counters.no_finding++;
    else if (status === 'final') s.counters.final_at_tally++;
    else s.counters.provisional++;
    crankPaid(s, c, d);
  },
  CallbackFired(s, d, ctx) { const c = caseOf(s, d.case, ctx); c.callbacks.push({ program: d.program, ok: !!d.ok, slot: ctx.slot, sig: ctx.sig }); crankPaid(s, c, d); },
  Refunded(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    add(c.money, 'refunded', d.amount); add(s.counters, 'refunded', d.amount);
    (c.refunds ||= []).push({ to: d.to, amount: String(d.amount), reason: named(d.reason, REFUND), slot: ctx.slot });
    crankPaid(s, c, d);
  },
  ReviewRequested(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const r = c.review || newReview(d);
    Object.assign(r, { review: d.review, reviewer: d.reviewer, deposit: String(d.deposit), stake: String(d.stake), court_bench: d.court_bench, seats_n: d.seats, answer_end_slot: String(d.answer_end_slot), requested_slot: ctx.slot, sig: ctx.sig });
    while (r.seats.length < d.seats) r.seats.push(newSeat(r.seats.length));
    c.review = r;
    s.counters.reviews++;
  },
  ReviewTallied(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    const r = c.review || (c.review = newReview(d));
    r.result = {
      original_option: opt(d.original_option), court_option: opt(d.court_option), overturned: !!d.overturned, status: named(d.status, STATUS),
      weights: [...d.weights].map(Number), reward: String(d.reward), stake_to_clerks: String(d.stake_to_clerks), stake_to_fund: String(d.stake_to_fund),
      refund_to_reviewer: String(d.refund_to_reviewer), slot: ctx.slot, sig: ctx.sig,
    };
    if (c.finding) {
      // the review decides at once: overturned, or the bench's finding final now (no_finding when it had none)
      c.finding.final_after_slot = String(ctx.slot);
      if (d.overturned) { c.finding.status = 'overturned'; c.finding.overturned_by = { option: opt(d.court_option), slot: ctx.slot }; }
      else { c.finding.upheld_slot = ctx.slot; c.finding.status = c.finding.option === null ? 'no_finding' : 'final'; }
    }
    // upheld: the stake share is split evenly among the bench's voting clerks (no SeatPaid; ReviewTallied carries the total)
    if (!d.overturned && big(d.stake_to_clerks) > 0n) {
      const voters = c.seats.filter(x => (x.status === 'sealed' || x.status === 'attested') && x.clerk);
      if (voters.length) {
        const each = big(d.stake_to_clerks) / BigInt(voters.length);
        for (const v of voters) { add(clerkOf(s, v.clerk, ctx), 'earned', each); add(v, 'stake_share', each); }
      }
    }
    if (d.overturned) {
      s.counters.overturned++;
      c.finding_bond = '0'; // the overturn pays from the case's finding bond; the rest goes to the Review Fund (program: c.finding_bond = 0)
      // what the reviewer was paid for the overturn: from the finding bond and from the fund (program counter review_fund_paid)
      if (d.paid_from_fund !== undefined || d.paid_from_bond !== undefined) add(s.counters, 'review_fund_paid', big(d.paid_from_bond) + big(d.paid_from_fund));
      else add(s.counters, 'review_fund_paid', big(d.reward) + (big(r.deposit) > big(r.stake) ? big(r.deposit) - big(r.stake) : 0n));
    } else {
      s.counters.upheld++;
      add(s.counters, 'review_fund_in', d.stake_to_fund);
    }
    crankPaid(s, c, d);
  },
  Cited(s, d, ctx) {
    const c = caseOf(s, d.case, ctx);
    // FF-19: a cite at top level is not a program relying on a finding (the event says `cpi`; older shapes: the log frame's caller)
    if (d.cpi === false || (d.cpi === undefined && ctx.via === 'log' && !ctx.caller)) { s.counters.cites_top_level = (s.counters.cites_top_level || 0) + 1; return; }
    c.cited++;
    const p = s.cites[d.by] || (s.cites[d.by] = { program: d.by, cites: 0, cases: [], first_slot: ctx.slot, last_slot: ctx.slot });
    p.cites++; p.last_slot = ctx.slot;
    if (!p.cases.includes(d.case)) { if (p.cases.length < 1000) p.cases.push(d.case); s.counters.cites_distinct = (s.counters.cites_distinct || 0) + 1; }
    s.counters.cites++;
  },
  CaseClosed(s, d, ctx) { const c = caseOf(s, d.case, ctx); c.closed = true; c.closed_slot = ctx.slot; },
};

export const HANDLED = Object.keys(H);

/** `ev` = {name, data}; ctx = {sig, slot}. Returns true when the event changed the state. */
export function apply(state, ev, ctx) {
  const h = H[ev.name];
  state.n++;
  if (ctx.slot > state.slot) state.slot = ctx.slot;
  const entry = { n: state.n, sig: ctx.sig, slot: ctx.slot, name: ev.name, data: ev.data };
  state.feed.push(entry);
  if (state.feed.length > FEED_MAX) state.feed.splice(0, state.feed.length - FEED_MAX);
  if (!h) { if (state.unknown.length < 100) state.unknown.push({ name: ev.name, slot: ctx.slot, sig: ctx.sig }); return false; }
  h(state, ev.data, ctx);
  if (ev.data?.case && state.cases[ev.data.case]) {
    const c = state.cases[ev.data.case];
    c.last_slot = ctx.slot;
    if (c.events.length < 400) c.events.push(state.n);
  }
  return true;
}

/** the finding's status as of a slot: a provisional finding with no open review is final once slot ≥ final_after_slot */
export function findingStatus(c, slot) {
  const f = c?.finding;
  if (!f) return null;
  if (f.status !== 'provisional') return f.status;
  const reviewOpen = c.review && c.review.requested_slot !== null && !c.review.result;
  if (!reviewOpen && BigInt(slot) >= BigInt(f.final_after_slot)) return 'final';
  return 'provisional';
}

/** headline counters (CONTRACT §8 /state/stats), derived as of the state's slot */
export function stats(state, extra = {}) {
  const slot = state.slot;
  let fin = 0, prov = 0, over = 0, none = 0;
  for (const c of Object.values(state.cases)) {
    const st = findingStatus(c, slot);
    if (st === 'final') fin++; else if (st === 'provisional') prov++; else if (st === 'overturned') over++; else if (st === 'no_finding') none++;
  }
  const k = state.counters;
  return {
    slot, cases: k.cases,
    findings: { final: fin, provisional: prov, overturned: over, no_finding: none },
    seats: { sealed_a: k.seats_sealed_a, sealed_b: k.seats_sealed_b, attested: k.seats_attested, void: k.seats_void },
    lamports_to_clerks: k.lamports_to_clerks, reviews: k.reviews, overturned: k.overturned, cites: k.cites, cites_distinct: k.cites_distinct || 0,
    citing_programs: Object.keys(state.cites).length,
    clerks_active: Object.values(state.clerks).filter(c => c.status === 'active' && !c.partial).length,
    cheats: k.cheats, misses: k.misses,
    review_fund: { balance: extra.review_fund_balance ?? null, paid: k.review_fund_paid, received: k.review_fund_in },
    refunded: k.refunded, crank_paid: k.crank_paid,
  };
}
