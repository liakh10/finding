// §7 fee and payout maths, the model's reading (CONTRACT §7 is not written yet; readings come from SPEC §5/§7, the notes under CONTRACT,
// audit FF-02 as posted on BOARD, and the program's vectors' labels). feesV1(vectors.fees) recomputes each vector entry from the
// params and the inputs the entry implies, so vectors-check names every number the model reads differently.
const bi = x => BigInt(x);
const minb = (...a) => a.reduce((x, y) => (y < x ? y : x)), maxb = (...a) => a.reduce((x, y) => (y > x ? y : x));
export const BOND_MIN = 10_000_000n; // the finding bond's floor as the vectors imply (0.01 SOL)

export function caseFees(P, seatFees, { holder = false, callback = false, reviewSlots = 9000, courtFees = 0n } = {}) {
  const court = holder ? 0n : (seatFees * bi(P.court_fee_bps)) / 10_000n;
  const toFund = (court * bi(P.review_fund_share_bps)) / 10_000n;
  const crank = bi(P.crank_fee) * (2n + (callback ? 1n : 0n));
  const bond = reviewSlots > 0 ? maxb(seatFees, BOND_MIN, bi(courtFees)) : 0n; // FF-32: never below the review bench's seat fees
  const escrow = seatFees + bond + crank;
  return { seat_fees: seatFees, court_fee: court, to_review_fund: toFund, to_treasury: court - toFund, crank_reserve: crank, finding_bond: bond, escrow, payer_pays: escrow + court };
}
export const reward = (P, fundFree, courtFee) => minb((bi(fundFree) * bi(P.reward_bps)) / 10_000n, bi(courtFee) * bi(P.reward_court_mult), bi(P.reward_cap));
// FF-26 (program 10e19b7): the prover takes half the slash (capped), so a self-proof always costs the cheater the other half
// FF-29: the voided seat's fee goes back whole first, from the clerk's unclaimed earnings, then from its bond; the slash is on the bond left
export function cheat(P, bond, { fee = 0n, unclaimed = 0n } = {}) {
  const fromUnclaimed = minb(bi(fee), bi(unclaimed)), fromBond = minb(bi(fee) - fromUnclaimed, bi(bond));
  const slash = ((bi(bond) - fromBond) * bi(P.cheat_bps)) / 10_000n; const toProver = minb(slash / 2n, bi(P.cheat_cap));
  return { refund: fromUnclaimed + fromBond, from_bond: fromBond, slash, to_prover: toProver, to_fund: slash - toProver };
}
// FF-30: a redraw (another sealed answer under the seat's commit that is no proven cherry pick) costs miss_bps of the bond left, all to the fund
export function redraw(P, bond, { fee = 0n, unclaimed = 0n } = {}) {
  const fromUnclaimed = minb(bi(fee), bi(unclaimed)), fromBond = minb(bi(fee) - fromUnclaimed, bi(bond));
  const slash = ((bi(bond) - fromBond) * bi(P.miss_bps)) / 10_000n;
  return { refund: fromUnclaimed + fromBond, from_bond: fromBond, slash, to_prover: slash / 2n, to_fund: slash - slash / 2n }; // A2-03
}
export const miss = (P, bond) => ({ bond: Number(bond), slash: (bi(bond) * bi(P.miss_bps)) / 10_000n });
export function upheld(P, stake, nClerks) { const pool = (bi(stake) * bi(P.upheld_clerk_bps)) / 10_000n; const each = pool / bi(nClerks); return { each, to_clerks: each * bi(nClerks), to_fund: bi(stake) - each * bi(nClerks) }; }
/** overturn: the reviewer's pay comes from the asker's finding bond first, then from what this case put into the fund; the bond's rest goes to the fund */
export function overturn(pay, bond, caseToFund) { const fromBond = minb(pay, bond); const fromFund = minb(pay - fromBond, caseToFund); return { pay: fromBond + fromFund, from_bond: fromBond, from_fund: fromFund, bond_to_fund: bond - fromBond }; }
export function split(fee, n) { const each = bi(fee) / bi(n); const out = Array(n).fill(each); out[0] += bi(fee) - each * bi(n); return out; }

/** {entry: {got, want}} for every vector entry whose inputs the model can name */
export function feesV1(F) {
  const P = F.params, R = {};
  const put = (k, got, want) => { R[k] = { got: Object.fromEntries(Object.keys(got).filter(f => f in want).map(f => [f, String(got[f])])), want: Object.fromEntries(Object.keys(got).filter(f => f in want).map(f => [f, String(want[f])])) }; };
  if (F.case_paying) put('case_paying', caseFees(P, bi(F.case_paying.seat_fees)), F.case_paying);
  if (F.case_holder_exempt_with_callback) put('case_holder_exempt_with_callback', caseFees(P, bi(F.case_holder_exempt_with_callback.seat_fees), { holder: true, callback: true }), F.case_holder_exempt_with_callback);
  if (F.case_odd_rounding) put('case_odd_rounding', caseFees(P, bi(F.case_odd_rounding.seat_fees)), F.case_odd_rounding);
  if (F.case_no_review_window) put('case_no_review_window', caseFees(P, bi(F.case_no_review_window.seat_fees), { reviewSlots: 0 }), F.case_no_review_window);
  for (const k of ['review_deposit', 'review_deposit_big_case']) if (F[k]) { const d = F[k]; put(k, { deposit: bi(d.court_fees) + bi(d.stake) + bi(d.crank_reserve), stake_floor_ok: bi(d.stake) >= bi(P.review_stake_min), crank_reserve: bi(P.crank_fee) * 2n }, { deposit: d.deposit, stake_floor_ok: true, crank_reserve: d.crank_reserve }); }
  for (const k of ['reward_small_fund', 'reward_court_bound', 'reward_cap_bound']) if (F[k]) put(k, { reward: reward(P, F[k].fund_free, F[k].court_fee) }, F[k]);
  if (F.cheat_small_bond) put('cheat_small_bond (bond 0.1 SOL)', cheat(P, 100_000_000n), F.cheat_small_bond);
  if (F.cheat_capped) put('cheat_capped (bond 5 SOL)', cheat(P, 5_000_000_000n), F.cheat_capped);
  if (F.cheat_after_claim) put('cheat_after_claim (bond 0.1 SOL, fee 8M, unclaimed 3M)', cheat(P, 100_000_000n, { fee: 8_000_000n, unclaimed: 3_000_000n }), F.cheat_after_claim);
  if (F.case_court_bond) put('case_court_bond (court fees 38M)', caseFees(P, bi(F.case_court_bond.seat_fees), { courtFees: 38_000_000n }), F.case_court_bond);
  if (F.miss) put('miss', miss(P, F.miss.bond), F.miss);
  if (F.upheld_3_clerks) put('upheld_3_clerks (stake 50,000,001: the vector omits its input)', upheld(P, 50_000_001, 3), F.upheld_3_clerks);
  if (F.overturn_paid_by_bond) put('overturn_paid_by_bond (reward 36M, bond 18M, case to fund 1.08M)', overturn(36_000_000n, 18_000_000n, 1_080_000n), F.overturn_paid_by_bond);
  if (F.overturn_small) put('overturn_small (pay 3M, bond 18M)', overturn(3_000_000n, 18_000_000n, 1_080_000n), F.overturn_small);
  if (F.attested_pay_2) put('attested_pay_2 (fee 8,000,001)', Object.fromEntries(split(8_000_001n, 2).map((v, i) => [i, v])), Object.fromEntries(F.attested_pay_2.map((v, i) => [i, v])));
  if (F.attested_pay_3) put('attested_pay_3 (fee 8,000,000)', Object.fromEntries(split(8_000_000n, 3).map((v, i) => [i, v])), Object.fromEntries(F.attested_pay_3.map((v, i) => [i, v])));
  return R;
}
