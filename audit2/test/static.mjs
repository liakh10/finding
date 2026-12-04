// audit2 static checks, round 6 (program bcd01aa: R5-0x fixes): the status of the round-1 findings that need no chain, and the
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
fixed('R2-01', /fn draw_hash\(sh: &AccountInfo, target: u64/.test(libR) && /pick\(roll, seed, case, code, \(phase % 64\) as u8, t, n, &\[\]\)/.test(libR),
  'draws use the hash of the fixed target slot over the roll as it was then (named bound n): no roll change re-rolls a pending draw');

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
fixed('A2-11', /require!\(slot \+ floors::LATE_TAKE <= end, E::WindowOver\)/.test(ts) && G.LATE === 1164,
  'take_seat refuses a take that could no longer post (slot + LATE_TAKE <= answer_end)', `LATE_TAKE ${G.LATE}`);
/* R2-06 / R2-07 (round 3): two phases fit, LATE_TAKE has room */
const lastTake = G.ANSWER - G.LATE, phase1 = G.ASSIGN + G.DESIGNATED;
fixed('R2-06', G.ANSWER === 2 * G.DESIGNATED + G.LATE && lastTake > phase1 && /min_answer_slots: 3_000/.test(st),
  'answer floor ' + G.ANSWER + ' (launch minimum 3,000): the last allowed take (ask + ' + lastTake + ') is inside phase 1 (from ask + ' + phase1 + ')');
fixed('R2-07', G.LATE === 1164 && G.LATE - (G.TAKE + G.MERGE + G.POST) >= 300,
  'LATE_TAKE ' + G.LATE + ' leaves ' + (G.LATE - G.TAKE - G.MERGE - G.POST) + ' slots beyond take gap + batch merge + post gap for the notary clock, the call and the posting transactions');
/* round 4: the round-3 findings */
const pk = lib.slice(lib.indexOf('fn pick('), lib.indexOf('fn designated_sealed'));
const rr = lib.slice(lib.indexOf('fn roll_remove'), lib.indexOf('fn charge_taker'));
const relS = fnBody('release_seat'), prR = fnBody('prove_released');
const ex = read('program/programs/finding/src/ext.rs'), revS = fnBody('reveal_release'), chS = fnBody('charge_release');
fixed('R3-03', /roll\.created\(n - 1\)\? < t\) && \(n == total \|\| roll\.created\(n\)\? >= t\)/.test(pk) && !/roll_prefix\(/.test(lib),
  'the caller names the roll bound n; the program checks created[n-1] < t <= created[n] (O(1))');
fixed('R3-02', /roll_set_left/.test(rr) && !/Pubkey::default\(\)\)\?;/.test(rr) && /one entry per Clerk account for its life: a rejoin reuses it/.test(fnBody('set_cap')) && /DRAW_TRIES/.test(pk),
  'a leave keeps the entry (left marked), a rejoin reuses it, an exited clerk\'s entry can be taken over; a draw retries past departed entries (32 tries)');
fixed('R3-04', !/buffer_head|apostille::verify/.test(relS), 'release_seat needs no receipt');
mark('NARROWED', 'R3-01', /read_answer\(pl\.resp/.test(prR) && /sha256\(&\[TAG_RESP, &take\.salt, pl\.resp\]\) == vr\.response_commit/.test(prR),
  'prove_released slashes a dropped answer only when it is streamed or its response bytes are passed and read: the receipt alone (what Apostille\'s public log shows) is not enough');
fixed('R4-01', /for i in 0\.\.DRAW_TRIES/.test(pk) && /roll\.entry\(idx\)\?/.test(pk) && !/ext::roll_(joined|left|at)\(pages/.test(pk) && /Roll::load\(pages, s\.provider\)/.test(fnBody('assign')),
  'roll pages are checked once per instruction (ext::Roll) and a draw try reads its entry from one page');
fixed('R4-02', /if joined >= t \{\s*continue;/.test(pk) && /if left != 0 && left < t \{\s*continue/.test(pk),
  'an entry (re)joined at or after t is skipped like one off the roll at t: a rejoin after the target never ends the draw');
fixed('R4-03', /while lo < hi/.test(ex) && !/for i in 0\.\.n \{\s*if slot_at\(i\) < target/.test(ex) && !/draw_hash\(/.test(fnBody('assign')),
  'seed_from finds the target by binary search, and assign searches once (every seat draws from the seed)');
fixed('R4-04', !/secret/.test(relS.split('{')[0]) && !/salt\(/.test(relS) && /floors::EVIDENCE_GAP, E::TooEarly/.test(revS) && /vr\.after_slot <= take\.released_slot/.test(prR) && /take\.revealed/.test(prR) && /floors::RELEASE_REVEAL, E::TooEarly/.test(chS),
  'release_seat keeps the salt secret; reveal_release opens it from released_slot + ' + num('EVIDENCE_GAP') + '; prove_released counts every call started at or before the release; a release never revealed is charged (charge_release)');
/* round 6 (program 4f5b68f..bcd01aa): the round-5 fixes */
const crankSrc = read('clerk/lib/crank.mjs');
fixed('R5-04', !/Math\.min\(r\.pages, 12\)/.test(crankSrc) && fs.existsSync(path.join(repo, 'clerk/lib/lookup.mjs')) && /Lookups/.test(crankSrc),
  'the crank passes every roll page and sends large instructions through address lookup tables (clerk/lib/lookup.mjs)');
fixed('R5-03', num('EVIDENCE_GAP') === 128 && num('POST_GAP') === 192 && num('POST_GAP') > num('EVIDENCE_GAP'),
  'EVIDENCE_GAP 128 (a 20 s clock reading is ≤ 64 slots even at 312 ms): margin ≥ 64 slots; POST_GAP 192 > EVIDENCE_GAP, so every answer that could have been posted started inside the provable window');
fixed('R5-02', /let charge = cheat\.saturating_add\(miss\)\.min\(k\.bond\);/.test(chS) && /k\.cheats \+= 1;/.test(chS),
  'charge_release = min(bond, cheat_bps·bond + max(miss_bps·bond, fee)) and a cheat mark');
const exS = fnBody('exit_clerk'), scS = fnBody('set_cap');
fixed('R5-01', /require_keys_eq!\(ext::roll_key\(page, j\)\?, key, E::WrongClerk\)/.test(exS) && /ROLL_LEFT_AT \+ 4 \* j\)\? != 0/.test(exS) && /ext::free_key\(head\)/.test(exS) && /let head = ext::roll_u32\(p0, ROLL_FREE_AT\)\?;/.test(scS) && /require!\(head < total/.test(scS) && /ext::free_next\(page, pos % ROLL_PAGE\)\?/.test(scS) && /d\[at \+ 4\.\.at \+ 32\]\.iter\(\)\.all\(\|b\| \*b == 0\)/.test(ex),
  'free list: exit_clerk frees only its own entry (key match) that is off the roll; a join takes the head only if it is a real free entry (left set, key = next ‖ 28 zero bytes) below total; the Clerk account closes with the exit, so an entry cannot be freed twice');
fixed('R6-02', num('RELEASE_REVEAL') >= 9000 && /k\.cheats \+= 1;/.test(chS),
  'the reveal window after a release is RELEASE_REVEAL >= 9,000 slots (about an hour) after the 128-slot gap, so an honest clerk survives a restart or an RPC outage; take_seat locks the bond past it (lock >= answer_end + exit_slots)');
/* A2-17 */
fixed('A2-17', /pub owner_account: Signer<'info>/.test(lib), 'register_clerk: the owner signs, so no reserved address can be an owner');
/* A2-13 */
const wd = read('program/wind-down.mjs');
fixed('A2-13', /--accounts <file>/.test(wd) && /registry/.test(wd), 'wind-down.mjs reads the indexer\'s account registry by address (--accounts); getProgramAccounts only as a fallback');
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
