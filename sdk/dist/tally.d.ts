/**
 * Tally maths (SPEC §4, CONTRACT §7 when the program fixes it): standards of proof over the seated weight, "no finding", the lowest
 * grade. Integer arithmetic only, the same comparisons as the program; `test/vectors.json` (tally section) pins the results.
 */
export declare const STANDARDS: readonly ["balance", "clear", "beyond"];
export type Standard = (typeof STANDARDS)[number];
/** Seat grades as the Finding carries them. Lower is weaker. Program codes come from the IDL; these names are the public labels. */
export declare const GRADE_NAMES: readonly ["attested", "sealed B", "sealed A", "sealed A+"];
export type GradeName = (typeof GRADE_NAMES)[number];
export declare const STATUS_NAMES: readonly ["open", "provisional", "final", "overturned", "no_finding"];
export declare const NONE = 255;
export interface SeatVote {
    /** option index 0..5, or null/255 when the seat did not answer (or was voided) */
    option: number | null;
    weight: number;
    /** grade code in the program's order (see GRADE_NAMES); ignored for empty seats */
    grade?: number;
}
export interface TallyResult {
    option: number;
    met: boolean;
    weights: number[];
    seated_weight: number;
    answered: number;
    lowest_grade: number | null;
    reason: string;
}
/**
 * balance: the top option holds more than half of the seated weight; clear: at least two thirds; beyond: every seated seat.
 * Seated weight counts only seats that answered; fewer than `minSeats` answers is "no finding".
 */
export declare function tally(seats: SeatVote[], standard: Standard | number, minSeats: number, nOptions?: number): TallyResult;
/** Status of a Finding as programs should read it: provisional becomes final only after `final_after_slot` with no open review. */
export declare function effectiveStatus(f: {
    status: string;
    final_after_slot?: bigint | number | string;
    review_open?: boolean;
}, slot: bigint | number): string;
