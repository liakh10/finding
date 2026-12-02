/**
 * Tally maths (SPEC §4, CONTRACT §7 when the program fixes it): standards of proof over the seated weight, "no finding", the lowest
 * grade. Integer arithmetic only, the same comparisons as the program; `test/vectors.json` (tally section) pins the results.
 */

export const STANDARDS = ["balance", "clear", "beyond"] as const;
export type Standard = (typeof STANDARDS)[number];

/** Seat grades as the Finding carries them. Lower is weaker. Program codes come from the IDL; these names are the public labels. */
export const GRADE_NAMES = ["attested", "sealed B", "sealed A", "sealed A+"] as const;
export type GradeName = (typeof GRADE_NAMES)[number];

export const STATUS_NAMES = ["open", "provisional", "final", "overturned", "no_finding"] as const;
export const NONE = 255;

export interface SeatVote {
  /** option index 0..5, or null/255 when the seat did not answer (or was voided) */
  option: number | null;
  weight: number;
  /** grade code in the program's order (see GRADE_NAMES); ignored for empty seats */
  grade?: number;
}

export interface TallyResult {
  option: number; // NONE = no finding
  met: boolean;
  weights: number[]; // per option (6 entries, like the event)
  seated_weight: number;
  answered: number;
  lowest_grade: number | null;
  reason: string;
}

/**
 * balance: the top option holds more than half of the seated weight; clear: at least two thirds; beyond: every seated seat.
 * Seated weight counts only seats that answered; fewer than `minSeats` answers is "no finding".
 */
export function tally(seats: SeatVote[], standard: Standard | number, minSeats: number, nOptions = 6): TallyResult {
  const std = typeof standard === "number" ? STANDARDS[standard] : standard;
  if (!std) throw new Error(`unknown standard ${standard}`);
  const weights = [0, 0, 0, 0, 0, 0];
  let seated = 0;
  let answered = 0;
  let lowest: number | null = null;
  for (const s of seats) {
    if (s.option === null || s.option === NONE) continue;
    if (!Number.isInteger(s.option) || s.option < 0 || s.option >= nOptions) throw new Error(`seat option ${s.option} out of range`);
    weights[s.option] += s.weight;
    seated += s.weight;
    answered++;
    if (s.grade !== undefined) lowest = lowest === null ? s.grade : Math.min(lowest, s.grade);
  }
  const base = { weights, seated_weight: seated, answered, lowest_grade: lowest };
  if (answered < minSeats || seated === 0) return { option: NONE, met: false, ...base, reason: `${answered} of ${minSeats} required answers` };
  let top = 0;
  for (let i = 1; i < 6; i++) if (weights[i] > weights[top]) top = i;
  const w = weights[top];
  const met = std === "balance" ? 2 * w > seated : std === "clear" ? 3 * w >= 2 * seated : w === seated;
  return met
    ? { option: top, met, ...base, reason: `${std}: ${w} of ${seated}` }
    : { option: NONE, met, ...base, reason: `${std} not met: top option holds ${w} of ${seated}` };
}

/** Status of a Finding as programs should read it: provisional becomes final only after `final_after_slot` with no open review. */
export function effectiveStatus(f: { status: string; final_after_slot?: bigint | number | string; review_open?: boolean }, slot: bigint | number): string {
  if (f.status === "provisional" && !f.review_open && f.final_after_slot !== undefined && BigInt(slot) >= BigInt(f.final_after_slot)) return "final";
  return f.status;
}
