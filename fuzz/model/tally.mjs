// Tally (SPEC §4, CONTRACT §7 notes, audit FF-05 as the program fixed it in its vectors): the standards are measured against the FULL
// bench weight (every seat, answered or not), so an unanswered or void seat counts against every option and withholding a seat can
// never make a finding stronger:
//   balance = 2·w > total · clear = 3·w ≥ 2·total · beyond = w = total.   Fewer than min_seats answers = no finding.
// The finding carries the lowest grade among its answered seats (program codes: 0 attested, 1 sealed B, 2 sealed A, 3 sealed A+).
export const STANDARD = { balance: 0, clear: 1, beyond: 2 };
export const GRADE = { attested: 0, B: 1, A: 2, Aplus: 3 };
export const NONE = 255;

/** seats: [{answered: bool, option, weight, grade}] */
export function tally(seats, standard, minSeats, nOptions) {
  const counted = seats.filter(s => s.answered);
  const weights = Array(6).fill(0);
  let seated = 0, lowest = null;
  const total = seats.reduce((a, s) => a + s.weight, 0);
  for (const s of counted) {
    weights[s.option] += s.weight; seated += s.weight;
    lowest = lowest === null ? s.grade : Math.min(lowest, s.grade);
  }
  const base = { weights, seated, total, answered: counted.length, lowest };
  if (counted.length < minSeats || counted.length === 0 || total === 0) return { ...base, option: NONE, met: false };
  let best = NONE;
  for (let o = 0; o < nOptions; o++) {
    const w = weights[o];
    const ok = standard === STANDARD.balance ? 2 * w > total : standard === STANDARD.clear ? 3 * w >= 2 * total : w === total;
    if (ok && w > 0) { if (best !== NONE) throw Error('two options meet one standard'); best = o; }
  }
  return { ...base, option: best, met: best !== NONE };
}
