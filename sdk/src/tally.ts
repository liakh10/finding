/**
 * Tally and money maths (CONTRACT §7): standards of proof over the seated weight, "no finding", the lowest grade, case fees, review
 * deposit, reward, upheld split, cheat and miss slashes, attested pay. A port of `program/lib/bytes.mjs`; integers only (bigint for
 * lamports, floors like the program). `test/vectors.test.mjs` replays the tally and fee vectors.
 */

export const STANDARDS = ["balance", "clear", "beyond"] as const;
export type Standard = (typeof STANDARDS)[number];
export const STANDARD = { balance: 0, clear: 1, beyond: 2 } as const;
export const MODES = ["sealed", "sealed-or-attested", "attested"] as const;

/** Grades on seats and findings: 0 attested, then Apostille's grade + 1 (1 sealed B, 2 sealed A, 3 sealed A+); 255 = none. */
export const GRADES = ["attested", "B", "A", "A+"] as const;
export const GRADE = { attested: 0, B: 1, A: 2, "A+": 3 } as const;
export const NO_GRADE = 255;
export function gradeLabel(code: number | null | undefined): string | null {
  if (code === null || code === undefined || code === NO_GRADE) return null;
  return GRADES[code] ?? `grade#${code}`;
}
/** Apostille's `verify` grade (0 B, 1 A, 2 A+) as the seat carries it */
export const sealedGrade = (apostilleGrade: number) => apostilleGrade + 1;

/** Finding status codes (0 is "open": no finding written yet). */
export const STATUS_NAMES = ["open", "provisional", "final", "overturned", "no_finding"] as const;
export const STATUS = { open: 0, provisional: 1, final: 2, overturned: 3, no_finding: 4 } as const;
export const NONE = 255;

export interface SeatVote {
  /** option index 0..5, or null/255 when the seat did not vote */
  option: number | null;
  weight: number;
  grade: number;
}

export interface TallyResult {
  option: number; // NONE = no finding
  standard_met: boolean;
  weights: number[];
  seated: number;
  /** the full bench weight (FF-05: empty and void seats count against every option) */
  total: number;
  answered: number;
  lowest_grade: number;
  reason: string;
}

/**
 * balance: the top option holds more than half of the FULL bench weight; clear: at least two thirds; beyond: every seat (FF-05:
 * a seat that did not vote counts against every option). A tie for the top is never met; fewer than `min_seats` votes is "no finding".
 */
export function tally(seats: SeatVote[], standard: Standard | number, minSeats: number, nOptions = 6): TallyResult {
  const std = typeof standard === "number" ? standard : STANDARD[standard];
  if (!(std in STANDARDS)) throw new Error(`unknown standard ${standard}`);
  const weights = [0, 0, 0, 0, 0, 0];
  let seated = 0;
  let answered = 0;
  let lowest = NO_GRADE;
  const total = seats.reduce((a, s) => a + s.weight, 0);
  for (const s of seats) {
    if (s.option === null || s.option === undefined || s.option === NONE) continue;
    if (!Number.isInteger(s.option) || s.option < 0 || s.option >= nOptions) throw new Error("tally: option out of range");
    weights[s.option] += s.weight;
    seated += s.weight;
    answered++;
    lowest = Math.min(lowest, s.grade);
  }
  let top = 0;
  let topW = 0;
  let tie = false;
  for (let k = 0; k < 6; k++) {
    if (weights[k] > topW) {
      top = k;
      topW = weights[k];
      tie = false;
    } else if (weights[k] === topW && topW > 0) tie = true;
  }
  const enough = answered > 0 && answered >= minSeats;
  const met = enough && !tie && (std === 0 ? 2 * topW > total : std === 1 ? 3 * topW >= 2 * total : topW === total);
  const name = STANDARDS[std];
  const reason = !enough ? `${answered} of ${minSeats} required votes` : tie ? "a tie for the top option" : met ? `${name}: ${topW} of ${total}` : `${name} not met: the top option holds ${topW} of ${total}`;
  return { option: met ? top : NONE, standard_met: met, weights, seated, total, answered, lowest_grade: answered ? lowest : NO_GRADE, reason };
}

/** Status of a Finding as programs should read it: provisional becomes final only after `final_after_slot` with no open review. */
export function effectiveStatus(f: { status: string; final_after_slot?: bigint | number | string; review_open?: boolean }, slot: bigint | number): string {
  if (f.status === "provisional" && !f.review_open && f.final_after_slot !== undefined && f.final_after_slot !== null && BigInt(slot) >= BigInt(f.final_after_slot)) return "final";
  return f.status;
}

// ---------------------------------------------------------------- money (lamports as bigint)

type N = bigint | number | string;
const bps = (x: N, b: N) => (BigInt(x) * BigInt(b)) / 10000n;
const min = (...a: bigint[]) => a.reduce((m, x) => (x < m ? x : m));
const max = (...a: bigint[]) => a.reduce((m, x) => (x > m ? x : m));

export interface FeeParams {
  court_fee_bps: number;
  review_fund_share_bps: number;
  crank_fee: N;
  review_stake_min: N;
  review_stake_mult_bps: number;
  reward_bps: number;
  reward_court_mult: number;
  reward_cap: N;
  upheld_clerk_bps: number;
  cheat_bps: number;
  cheat_cap: N;
  miss_bps: number;
  finding_bond_min: N;
  finding_bond_bps: number;
}

/** launch defaults (CONTRACT §2 / vectors `fees.params`) */
export const DEFAULT_PARAMS: FeeParams = { court_fee_bps: 1000, review_fund_share_bps: 6000, crank_fee: 20000, review_stake_min: 50_000_000, review_stake_mult_bps: 20000, reward_bps: 200, reward_court_mult: 20, reward_cap: 1_000_000_000, upheld_clerk_bps: 5000, cheat_bps: 5000, cheat_cap: 1_000_000_000, miss_bps: 1000, finding_bond_min: 10_000_000, finding_bond_bps: 10000 };

/**
 * What `ask` takes: seat fees + court fee (0 for holders) + crank reserve (2 cranks, 3 with a callback) + the finding bond (FF-02:
 * max(finding_bond_min, seat fees × finding_bond_bps, the Full Court's seat fees) when the case has a review window (FF-32); back at
 * close unless overturned).
 */
export function caseFees(a: { seat_fees: N[]; exempt?: boolean; callback?: boolean; review_slots?: N; court_seat_fees?: N[]; params?: Partial<FeeParams> }) {
  const p = { ...DEFAULT_PARAMS, ...a.params };
  const total = a.seat_fees.reduce<bigint>((s, x) => s + BigInt(x), 0n);
  const court = a.exempt ? 0n : bps(total, p.court_fee_bps);
  const toFund = bps(court, p.review_fund_share_bps);
  const crank = BigInt(p.crank_fee) * (a.callback ? 3n : 2n);
  // FF-32: at least the Full Court's seat fees
  const courtFees = (a.court_seat_fees ?? []).reduce<bigint>((s, x) => s + BigInt(x), 0n);
  const bond = BigInt(a.review_slots ?? 1) > 0n ? max(BigInt(p.finding_bond_min), bps(total, p.finding_bond_bps), courtFees) : 0n;
  return { seat_fees: total, court_fee: court, to_review_fund: toFund, to_treasury: court - toFund, crank_reserve: crank, finding_bond: bond, escrow: total + crank + bond, payer_pays: total + court + crank + bond };
}

/** FF-02: what an overturn pays the reviewer: min(court fees spent + reward, finding bond + this case's Review Fund inflow), bond first. */
export function overturnPay(a: { court_fees_spent: N; reward: N; finding_bond: N; case_to_fund: N }) {
  const want = BigInt(a.court_fees_spent) + BigInt(a.reward);
  const pay = min(want, BigInt(a.finding_bond) + BigInt(a.case_to_fund));
  const fromBond = min(pay, BigInt(a.finding_bond));
  return { pay, from_bond: fromBond, from_fund: pay - fromBond, bond_to_fund: BigInt(a.finding_bond) - fromBond };
}

export function reviewDeposit(a: { court_seat_fees: N[]; case_seat_fees: N; case_court_fee: N; params?: Partial<FeeParams> }) {
  const p = { ...DEFAULT_PARAMS, ...a.params };
  const fees = a.court_seat_fees.reduce<bigint>((s, x) => s + BigInt(x), 0n);
  const stake = max(BigInt(p.review_stake_min), bps(BigInt(a.case_seat_fees) + BigInt(a.case_court_fee), p.review_stake_mult_bps));
  const crank = 2n * BigInt(p.crank_fee);
  return { court_fees: fees, stake, crank_reserve: crank, deposit: fees + stake + crank };
}

export const reviewReward = (a: { fund_free: N; court_fee: N; params?: Partial<FeeParams> }) => {
  const p = { ...DEFAULT_PARAMS, ...a.params };
  return min(bps(a.fund_free, p.reward_bps), BigInt(p.reward_court_mult) * BigInt(a.court_fee), BigInt(p.reward_cap));
};

export function upheldSplit(a: { stake: N; clerks: number; params?: Partial<FeeParams> }) {
  const p = { ...DEFAULT_PARAMS, ...a.params };
  const toClerks = bps(a.stake, p.upheld_clerk_bps);
  const each = a.clerks > 0 ? toClerks / BigInt(a.clerks) : 0n;
  return { each, to_clerks: each * BigInt(a.clerks), to_fund: BigInt(a.stake) - each * BigInt(a.clerks) };
}

/**
 * A proven cherry pick (FF-26, FF-29): the seat fee comes back to the case first (from the clerk's unclaimed earnings, then from its
 * bond); the slash is cheat_bps of the bond left; the prover takes at most half of it (capped at cheat_cap), the rest goes to the fund.
 */
export function cheatSlash(a: { bond: N; fee?: N; unclaimed?: N; params?: Partial<FeeParams> }) {
  const p = { ...DEFAULT_PARAMS, ...a.params };
  const fromUnclaimed = min(BigInt(a.fee ?? 0), BigInt(a.unclaimed ?? 0));
  const fromBond = min(BigInt(a.fee ?? 0) - fromUnclaimed, BigInt(a.bond));
  const left = BigInt(a.bond) - fromBond;
  const slash = bps(left, p.cheat_bps);
  const toProver = min(slash / 2n, BigInt(p.cheat_cap));
  return { refund: fromUnclaimed + fromBond, from_bond: fromBond, slash, to_prover: toProver, to_fund: slash - toProver };
}

/** FF-30: a redraw (a second sealed answer that is not a slashable cherry pick) costs miss_bps of the bond, all to the Review Fund */
export const redrawSlash = (a: { bond: N; params?: Partial<FeeParams> }) => bps(a.bond, { ...DEFAULT_PARAMS, ...a.params }.miss_bps);
export const missSlash = (a: { bond: N; params?: Partial<FeeParams> }) => bps(a.bond, { ...DEFAULT_PARAMS, ...a.params }.miss_bps);

/** an attested seat's fee split among the clerks whose reveals opened, in commit order; the first takes the dust */
export function attestedPay(fee: N, n: number): bigint[] {
  if (!n) return [];
  const each = BigInt(fee) / BigInt(n);
  return [BigInt(fee) - each * BigInt(n - 1), ...Array(n - 1).fill(each)];
}
