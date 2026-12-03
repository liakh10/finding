// audit2 static checks, round 2 (program 5fe084d, clerk 3478661): the status of the round-1 findings that need no chain, and the
// arithmetic behind the round-2 timing findings. node audit2/test/static.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const read = p => fs.readFileSync(path.join(repo, p), 'utf8');
const walk = dir => fs.readdirSync(path.join(repo, dir), { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return ['node_modules', 'test', 'dist', 'fixtures'].includes(e.name) ? [] : walk(p);
  return /\.(mjs|js|ts)$/.test(e.name) ? [p] : [];
});
let n = 0, good = 0;
const mark = (state, id, cond, name, extra = '') => { n++; if (cond) good++; console.log(`  ${cond ? state : 'UNEXPECTED (expected ' + state + ')'} ${id}: ${name}${extra ? '  [' + extra + ']' : ''}`); };
const proved = (...a) => mark('PROVED', ...a), fixed = (...a) => mark('FIXED', ...a), open = (...a) => mark('OPEN', ...a);

/* A2-06: the cranks a case needs are sent by a shipped component now */
const shipped = ['clerk/lib', 'clerk/bin', 'watch/lib', 'watch/bin', 'indexer/lib', 'indexer/bin', 'sdk/src', 'cli', 'mcp', 'api'];
const sent = new Map();
for (const d of shipped) for (const f of walk(d)) {
  const s = read(f);
  for (const m of s.matchAll(/(?:\.ix|buildIx)\(\s*['"]([a-z_]+)['"]/g)) sent.set(m[1], [...(sent.get(m[1]) || []), f]);
}
const cranks = ['assign', 'redesignate', 'settle_attested', 'tally', 'callback', 'tally_review', 'close_case'];
const missing = cranks.filter(c => !sent.has(c));
fixed('A2-06', missing.length === 0 && cranks.every(c => sent.get(c).some(f => f.includes('crank.mjs'))),
  'clerk/lib/crank.mjs (finding-clerk crank / run --crank) sends every crank of the case lifecycle; the daemon follows SeatRedesignated and AttestedSettled',
  `never sent: ${missing.join(', ') || 'none'}`);
const crank = read('clerk/lib/crank.mjs');
proved('R2-01', /pollMs: 2000/.test(crank) && /const at = B\(c\.ask_slot\) \+ BigInt\(ASSIGN_DELAY\) \+ 1n/.test(crank) && /until: slot \+ BigInt\(Math\.min\(600, 15 \* 2 \*\* n\)\)/.test(crank) && /maxAttempts: 6/.test(crank),
  'the shipped crank looks every 2 s (about 5 slots), simulates before it sends and backs off 30, 60, 120 … 600 slots after each refusal, parking the action after 6: one roll change just before its look (BadSlotHashes) buys the attacker 30 slots alone with the draw, six park the honest assign until the next event',
  'crank.mjs pollMs 2000; backoff min(600, 15 × 2^n) slots; maxAttempts 6');

const lib = read('program/programs/finding/src/lib.rs'), st = read('program/programs/finding/src/state.rs');
const fnBody = name => { const i = lib.indexOf(`pub fn ${name}`); const j = lib.indexOf('\n    pub fn ', i + 10); return lib.slice(i, j < 0 ? undefined : j); };
const pcp = fnBody('prove_cherry_pick'), tr = fnBody('tally_review'), ts = fnBody('take_seat'), rd = fnBody('redesignate'), sa = fnBody('settle_attested');
/* found independently in round 1, fixed in 10e19b7 by the first audit's FF-27/28/29: still fixed */
fixed('dup FF-28', /refund_to = if court\(seat\)/.test(pcp), 'a voided Full Court seat refunds the reviewer');
fixed('dup FF-27', /inflow \+= bond_rest/.test(tr), 'the bond remainder sent to the Review Fund is counted in inflow');
fixed('dup FF-29', /from_bond = \(counted\.fee - from_unclaimed\)\.min\(k\.bond\)/.test(pcp), 'the payer gets the fee back from the bond after a claim');

/* the launch floors the arithmetic below uses */
const num = name => Number((st.slice(0, st.indexOf('#[cfg(feature = "quick")]')).match(new RegExp(`pub const ${name}: u64 = ([0-9_ +]+);`)) || [])[1]?.split('+').reduce((a, x) => a + Number(x.replace(/_/g, '')), 0));
const G = { TAKE: num('TAKE_GAP'), POST: num('POST_GAP'), LATE: num('LATE_TAKE'), DESIGNATED: num('DESIGNATED'), ANSWER: num('ANSWER'), CAP: num('CAP_GAP'), MERGE: 600, ASSIGN: 3 };
fixed('A2-11', /require!\(slot \+ floors::LATE_TAKE <= end, E::WindowOver\)/.test(ts) && G.LATE === 792,
  'take_seat refuses a take that could no longer post (slot + LATE_TAKE <= answer_end)', `LATE_TAKE ${G.LATE}`);
/* R2-06: with the launch floors that rule leaves the default window one usable phase */
const lastTake = G.ANSWER - G.LATE, phase1 = G.ASSIGN + G.DESIGNATED;
proved('R2-06', lastTake < phase1 && /slot < s\.drawn_slot \+ d_slots\.max\(1\)/.test(ts),
  'in the default and minimum window (1,500 slots, phases of 750) the last allowed take is before phase 1 begins: redesignate still runs and names a clerk that can never take, a no-show in phase 0 (free: it took nothing) empties the seat',
  `last take at ask + ${lastTake}; phase 1 starts at ask + ${phase1} at the earliest; a second phase needs answer_slots >= ${phase1 + G.LATE}`);
/* R2-03: the miss is charged in redesignate only, and only inside the window */
proved('R2-03', /require!\(slot <= end, E::WindowOver\)/.test(rd) && /slot >= s\.taken_slot \+ floors::LATE_TAKE/.test(rd) && !/miss_bps/.test(fnBody('tally')),
  'a silent taker is charged by redesignate only, which needs taken_slot + LATE_TAKE <= slot <= answer_end; tally charges nobody: a take at answer_end - LATE_TAKE leaves exactly one slot',
  `launch: take at ask + ${lastTake} (inside phase 0) → chargeable only at slot ask + ${G.ANSWER}`);
/* R2-02: nothing lets an honest taker show that its sealed call gave no countable answer */
proved('R2-02', !/pub fn (release_seat|yield_seat|give_up)/.test(lib) && /let slash = mul_bps\(k\.bond, p\.miss_bps as u64\);/.test(rd) && /never calls\s+\/\/ again|never calls\n\/\/ again/.test(read('clerk/lib/seat.mjs')),
  'no instruction releases a taken seat: the taker of a sealed upstream error (3 calls) or of one unreadable sealed 200 (never called again, A2-08) pays miss_bps exactly like a withholder');
/* R2-07: the honest margin inside LATE_TAKE */
proved('R2-07', G.LATE - (G.TAKE + G.MERGE) === G.POST,
  'redesignate may charge a taker ' + G.LATE + ' slots after its take; take gap 64 + Apostille\'s batch merge 600 leave ' + (G.LATE - G.TAKE - G.MERGE) + ' slots (51 s) for the notary clock lag (up to ~50 slots), the model call and the 4-5 posting transactions: a slow call under load is charged, then posts',
  `LATE_TAKE ${G.LATE} = ${G.TAKE} + ${G.MERGE} + ${G.POST}`);
/* R2-04 / R2-05: optional clerk accounts */
proved('R2-04', /None => \{\s*require!\(!ctx\.remaining_accounts\.iter\(\)\.any\(\|a\| a\.key\(\) == addr\), E::WrongClerk\);\s*None/.test(sa) && /let Some\(\(ai, k\)\) = clerks\[j\]\.as_mut\(\) else \{ continue \};/.test(sa),
  'settle_attested: a committer whose Clerk account is simply not passed is "gone": no miss charged, no share paid; the cranker chooses');
proved('R2-05', /else \{ continue \};/.test(tr) && /stake_to_fund = r\.stake - to_clerks;/.test(tr),
  'tally_review: a voter whose Clerk account is not passed gets no share; it goes to the Review Fund; the cranker chooses');
/* A2-17 */
const rc = fnBody('register_clerk');
open('A2-17', /\*o\.owner == anchor_lang::solana_program::system_program::ID && !o\.executable/.test(rc) && !/is_writable|Signer/.test(rc + (lib.match(/pub struct RegisterClerk[\s\S]*?\n}/) || [''])[0].split('pub owner_account')[1]?.split(';')[0]),
  'register_clerk checks that the owner account is system-owned and not executable; an address with no account passes that check whatever it is (reserved keys included), and nothing asks the owner to sign or be writable');
/* A2-13 */
const wd = read('program/wind-down.mjs');
open('A2-13', /getProgramAccounts|account\[kind\]\.all\(\)/.test(wd) && !/state\/accounts|registry/.test(wd) && fs.existsSync(path.join(repo, 'indexer/lib')) && /accounts/.test(read('indexer/lib/server.mjs')),
  'the indexer now keeps an account registry (/state/accounts, ced940b), but program/wind-down.mjs still lists accounts only through getProgramAccounts and never reads it');
/* A2-14 / A2-15 / A2-16 */
open('A2-14', /FOF-SEED-LATE", &seed0, case_key/.test(fnBody('assign')) && /FOF-SEED-LATE", &seed0, case_key\.as_ref\(\), &\[seat\], &s\.phase/.test(rd),
  'the late seeds of assign and of every redesignate are functions of seed0 fixed at ask: when a draw is made more than 512 slots late on an unchanged roll its result was known at ask (Low; needs every cranker to be away)');
open('A2-15', /if c\.review_slots == 0 \{ F_FINAL \}/.test(fnBody('tally')) && /0 means the asker accepts provisional findings only/.test(read('../_x/flagship4/SPEC.md').replace(/\s+/g, ' ')),
  'review_slots = 0 is FINAL at tally while SPEC says provisional only (Low; one of the two texts has to change)');
open('A2-16', /ext::close\(&ctx\.accounts\.record, &payer\)/.test(fnBody('close_case')) && /c\.domain = domain;/.test(fnBody('init_config')),
  'Info, unchanged: the Record\'s rent goes to the case payer; Config.domain is the caller\'s argument (launch.mjs passes the genesis hash)');
fixed('A2-08', /After ANY sealed 2xx answer, readable or not, the clerk never calls\s*\n\/\/ again/.test(read('clerk/lib/seat.mjs')),
  'the clerk never calls again after any sealed 2xx answer, so its own retry no longer makes a voidable second receipt (the price moved to R2-02)');
console.log(`\n${good}/${n} static checks as expected`);
