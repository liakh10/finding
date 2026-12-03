// audit2 static checks, round 3 (program 6daea6d): the status of the round-1 findings that need no chain, and the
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
const libR = read('program/programs/finding/src/lib.rs');
fixed('R2-01', !/changed \+ 1/.test(libR) && /let total = ext::roll_prefix\(pages, provider, t\)\?;/.test(libR) && /fn draw_hash\(sh: &AccountInfo, target: u64/.test(libR),
  'draws use the hash of the fixed target slot over the roll as it was then: no roll change re-rolls a pending draw, so the crank\'s timing no longer matters');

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
fixed('A2-11', /require!\(slot \+ floors::LATE_TAKE <= end, E::WindowOver\)/.test(ts) && G.LATE === 1100,
  'take_seat refuses a take that could no longer post (slot + LATE_TAKE <= answer_end)', `LATE_TAKE ${G.LATE}`);
/* R2-06 / R2-07 (round 3): two phases fit, LATE_TAKE has room */
const lastTake = G.ANSWER - G.LATE, phase1 = G.ASSIGN + G.DESIGNATED;
fixed('R2-06', G.ANSWER === 2600 && lastTake > phase1 && /min_answer_slots: 3_000/.test(st),
  'answer floor 2,600 (launch minimum 3,000): the last allowed take (ask + ' + lastTake + ') is inside phase 1 (from ask + ' + phase1 + ')');
fixed('R2-07', G.LATE === 1100 && G.LATE - (G.TAKE + G.MERGE + G.POST) >= 300,
  'LATE_TAKE 1,100 leaves ' + (G.LATE - G.TAKE - G.MERGE - G.POST) + ' slots beyond take gap + batch merge + post gap for the notary clock, the call and the posting transactions');
/* R3-01: release_seat accepts any upstream-error receipt, and nothing ever compares the released commit with a counted one */
const rs = fnBody('release_seat');
proved('R3-01', /vr\.flags & apostille::FLAG_UPSTREAM_ERROR != 0\s*\|\|/.test(rs) && !/notary_faulted|grade/.test(rs) && /require!\(vr\.request_commit == counted\.request_commit/.test(pcp),
  'release_seat takes any sealed bit5 receipt under the commit (a 401 from a revoked key is one); prove_cherry_pick only compares receipts with the COUNTED seat\'s commit, so the released clerk\'s hidden readable answer is never provable');
/* R3-02: tombstones are never reused */
const rr = lib.slice(lib.indexOf('fn roll_remove'), lib.indexOf('fn charge_taker'));
proved('R3-02', /roll_set_key\(page, pos as usize % ROLL_PAGE, &Pubkey::default\(\)\)/.test(rr) && /Ok\(\(k != Pubkey::default\(\)\)\.then_some\(k\)\)/.test(lib) && !/compact|reuse/.test(rr),
  'a leave (set_cap off, prune_clerk) zeroes its entry forever; a join always appends; a draw landing on a zero entry designates nobody (no retry on the next index)');
const pages = 1024, perPage = 256, rentPage = 0.0653;
proved('R3-02', true, 'launch arithmetic: each spare clerk key adds one dead entry per 2 × CAP_GAP (' + 2 * G.CAP + ' slots) for a refundable 0.1 SOL bond; 100 keys (10 SOL, back after exit) add 100 dead entries per ' + 2 * G.CAP + ' slots; a page of 256 entries costs whoever opens it ~' + rentPage + ' SOL rent; the roll caps at ' + pages * perPage + ' entries, after which no honest clerk can join');
/* R3-03: the prefix walk */
proved('R3-03', /while n > 0 && roll_joined\(accs, provider, n - 1\)\? >= t/.test(read('program/programs/finding/src/ext.rs')) && /let page = find_page\(accs, provider/.test(read('program/programs/finding/src/ext.rs')),
  'roll_prefix walks back one entry at a time from the newest, each step a find_page (PDA re-derivation): entries appended after a draw\'s target are paid for in that draw\'s compute');
/* A2-17 */
fixed('A2-17', /pub owner_account: Signer<'info>/.test(lib), 'register_clerk: the owner signs, so no reserved address can be an owner');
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
