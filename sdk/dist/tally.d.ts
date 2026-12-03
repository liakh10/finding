/**
 * Tally and money maths (CONTRACT §7): standards of proof over the seated weight, "no finding", the lowest grade, case fees, review
 * deposit, reward, upheld split, cheat and miss slashes, attested pay. A port of `program/lib/bytes.mjs`; integers only (bigint for
 * lamports, floors like the program). `test/vectors.test.mjs` replays the tally and fee vectors.
 */
export declare const STANDARDS: readonly ["balance", "clear", "beyond"];
export type Standard = (typeof STANDARDS)[number];
export declare const STANDARD: {
    readonly balance: 0;
    readonly clear: 1;
    readonly beyond: 2;
};
export declare const MODES: readonly ["sealed", "sealed-or-attested", "attested"];
/** Grades on seats and findings: 0 attested, then Apostille's grade + 1 (1 sealed B, 2 sealed A, 3 sealed A+); 255 = none. */
export declare const GRADES: readonly ["attested", "B", "A", "A+"];
export declare const GRADE: {
    readonly attested: 0;
    readonly B: 1;
    readonly A: 2;
    readonly "A+": 3;
};
export declare const NO_GRADE = 255;
export declare function gradeLabel(code: number | null | undefined): string | null;
/** Apostille's `verify` grade (0 B, 1 A, 2 A+) as the seat carries it */
export declare const sealedGrade: (apostilleGrade: number) => number;
/** Finding status codes (0 is "open": no finding written yet). */
export declare const STATUS_NAMES: readonly ["open", "provisional", "final", "overturned", "no_finding"];
export declare const STATUS: {
    readonly open: 0;
    readonly provisional: 1;
    readonly final: 2;
    readonly overturned: 3;
    readonly no_finding: 4;
};
export declare const NONE = 255;
export interface SeatVote {
    /** option index 0..5, or null/255 when the seat did not vote */
    option: number | null;
    weight: number;
    grade: number;
}
export interface TallyResult {
    option: number;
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
export declare function tally(seats: SeatVote[], standard: Standard | number, minSeats: number, nOptions?: number): TallyResult;
/** Status of a Finding as programs should read it: provisional becomes final only after `final_after_slot` with no open review. */
export declare function effectiveStatus(f: {
    status: string;
    final_after_slot?: bigint | number | string;
    review_open?: boolean;
}, slot: bigint | number): string;
type N = bigint | number | string;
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
export declare const DEFAULT_PARAMS: FeeParams;
/**
 * What `ask` takes: seat fees + court fee (0 for holders) + crank reserve (2 cranks, 3 with a callback) + the finding bond (FF-02:
 * max(finding_bond_min, seat fees × finding_bond_bps, the Full Court's seat fees) when the case has a review window (FF-32); back at
 * close unless overturned).
 */
export declare function caseFees(a: {
    seat_fees: N[];
    exempt?: boolean;
    callback?: boolean;
    review_slots?: N;
    court_seat_fees?: N[];
    params?: Partial<FeeParams>;
}): {
    seat_fees: bigint;
    court_fee: bigint;
    to_review_fund: bigint;
    to_treasury: bigint;
    crank_reserve: bigint;
    finding_bond: bigint;
    escrow: bigint;
    payer_pays: bigint;
};
/** FF-02: what an overturn pays the reviewer: min(court fees spent + reward, finding bond + this case's Review Fund inflow), bond first. */
export declare function overturnPay(a: {
    court_fees_spent: N;
    reward: N;
    finding_bond: N;
    case_to_fund: N;
}): {
    pay: bigint;
    from_bond: bigint;
    from_fund: bigint;
    bond_to_fund: bigint;
};
export declare function reviewDeposit(a: {
    court_seat_fees: N[];
    case_seat_fees: N;
    case_court_fee: N;
    params?: Partial<FeeParams>;
}): {
    court_fees: bigint;
    stake: bigint;
    crank_reserve: bigint;
    deposit: bigint;
};
export declare const reviewReward: (a: {
    fund_free: N;
    court_fee: N;
    params?: Partial<FeeParams>;
}) => bigint;
export declare function upheldSplit(a: {
    stake: N;
    clerks: number;
    params?: Partial<FeeParams>;
}): {
    each: bigint;
    to_clerks: bigint;
    to_fund: bigint;
};
/**
 * A proven cherry pick (FF-26, FF-29): the seat fee comes back to the case first (from the clerk's unclaimed earnings, then from its
 * bond); the slash is cheat_bps of the bond left; the prover takes at most half of it (capped at cheat_cap), the rest goes to the fund.
 */
export declare function cheatSlash(a: {
    bond: N;
    fee?: N;
    unclaimed?: N;
    params?: Partial<FeeParams>;
}): {
    refund: bigint;
    from_bond: bigint;
    slash: bigint;
    to_prover: bigint;
    to_fund: bigint;
};
/** FF-30: a redraw (a second sealed answer that is not a slashable cherry pick) costs miss_bps of the bond, all to the Review Fund */
export declare const redrawSlash: (a: {
    bond: N;
    params?: Partial<FeeParams>;
}) => bigint;
export declare const missSlash: (a: {
    bond: N;
    params?: Partial<FeeParams>;
}) => bigint;
/** an attested seat's fee split among the clerks whose reveals opened, in commit order; the first takes the dust */
export declare function attestedPay(fee: N, n: number): bigint[];
export {};
