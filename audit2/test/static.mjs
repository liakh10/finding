// audit2 static proofs (no chain): what the shipped components send and react to (A2-06), and the code facts behind the Low
// findings that the on-chain run does not exercise. node audit2/test/static.mjs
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
const proved = (id, cond, name, extra = '') => { n++; if (cond) good++; console.log(`  ${cond ? 'PROVED' : 'NOT PROVED'} ${id}: ${name}${extra ? '  [' + extra + ']' : ''}`); };

/* A2-06: the instructions each shipped component sends */
const shipped = ['clerk/lib', 'clerk/bin', 'watch/lib', 'watch/bin', 'indexer/lib', 'indexer/bin', 'sdk/src', 'cli', 'mcp', 'api'];
const sent = new Map();
for (const d of shipped) for (const f of walk(d)) {
  const s = read(f);
  for (const m of s.matchAll(/(?:\.ix|buildIx)\(\s*['"]([a-z_]+)['"]/g)) sent.set(m[1], [...(sent.get(m[1]) || []), f]);
}
const cranks = ['assign', 'tally', 'settle_attested', 'tally_review', 'callback', 'close_case', 'close_take'];
const missing = cranks.filter(c => !sent.has(c));
proved('A2-06', missing.length === cranks.length,
  'no shipped component (clerk daemon, watch, indexer, SDK, CLI, MCP, API) sends any crank the case lifecycle needs',
  `sent: ${[...sent.keys()].sort().join(', ')}; never sent: ${missing.join(', ')}`);
const daemon = read('clerk/lib/daemon.mjs');
const attestedSkipped = /\(holder\.mode \?\? c\.mode\) === MODE_ATTESTED/.test(daemon) && !/third|needed === 3|n_commits < st\.needed/.test(daemon) && !/SEALED_OR_ATTESTED|sealed_or_attested|fallback = /.test(daemon.replace(/\/\/.*$/gm, ''));
proved('A2-06', attestedSkipped,
  'the clerk daemon now follows later sealed phases (9b2c928), but never an attested seat after phase 0 (later pairs, the third clerk after a split) nor the sealed-or-attested fallback from half the window',
  'daemon: later-phase watch skips MODE_ATTESTED; no code path commits on a sealed-or-attested seat');

/* A2-11, A2-13, A2-14, A2-15, A2-16: code facts in the program (working tree) */
const lib = read('program/programs/finding/src/lib.rs');
const fnBody = name => { const i = lib.indexOf(`pub fn ${name}`); const j = lib.indexOf('\n    pub fn ', i + 10); return lib.slice(i, j < 0 ? undefined : j); };
const pcp = fnBody('prove_cherry_pick'), tr = fnBody('tally_review');
/* found independently, already fixed in 10e19b7 (first audit FF-27/FF-28/FF-29): kept as checks that the fixes hold */
proved('dup FF-28', /refund_to = if court\(seat\)/.test(pcp), 'a voided Full Court seat refunds the reviewer (fixed in 10e19b7)');
proved('dup FF-27', /inflow \+= bond_rest/.test(tr), 'the bond remainder sent to the Review Fund is counted in inflow (fixed in 10e19b7)');
proved('dup FF-29', /from_bond = \(counted\.fee - from_unclaimed\)\.min\(k\.bond\)/.test(pcp), 'the payer gets the fee back from the bond after a claim (fixed in 10e19b7)');
/* A2-11: take_seat allows a take that can no longer post */
const ts = fnBody('take_seat'), st = read('program/programs/finding/src/state.rs');
const gaps = { TAKE: 64, POST: 128, MERGE: 600, DESIGNATED: 750, ANSWER: 1500, ASSIGN: 2 };
const slack = gaps.ANSWER - (gaps.ASSIGN + gaps.DESIGNATED) - (gaps.TAKE + Math.max(gaps.MERGE, gaps.POST));
proved('A2-11', /require!\(slot <= end, E::WindowOver\)/.test(ts) && !/end\s*-\s*|TAKE_GAP\s*\+\s*floors::POST_GAP/.test(ts) && /TAKE_GAP: u64 = 64/.test(st) && /POST_GAP: u64 = 128/.test(st),
  'take_seat accepts a take up to answer_end; a sealed post needs take + 64 (call) + up to 600 (Apostille batch) before answer_end: phase 1 of a minimum window leaves ' + slack + ' slots, later takes pay the model and the notary for nothing',
  `phase 1 of the 1,500-slot window starts at +752; a take later than +${752 + slack} cannot post when the batch takes max_merge_slots`);
/* A2-13: the closing run needs getProgramAccounts */
const wd = read('program/wind-down.mjs');
proved('A2-13', /getProgramAccounts|account\[kind\]\.all\(\)/.test(wd) && /Agave 5\.0:\*\* the clerk follows program logs over websockets and reads accounts by address; no `getProgramAccounts`/.test(read('../_x/flagship4/SPEC.md')),
  'the wind-down enumerates every account with getProgramAccounts (Anchor .all() and raw memcmp scans), which SPEC §6 plans around for Agave 5.0; nothing else lists open cases, clerks, buffers or Takes');
/* A2-15: review_slots = 0 is final at tally (SPEC: provisional only) */
proved('A2-15', /if c\.review_slots == 0 \{ F_FINAL \}/.test(fnBody('tally')) && /0 means the asker accepts provisional findings only/.test(read('../_x/flagship4/SPEC.md').replace(/\s+/g, ' ')),
  'a case asked with review_slots = 0 is FINAL at tally (SPEC says provisional only): prove_cherry_pick and void_faulted_seat can never change it, consumers that require final accept it at once');
const seeds = fnBody('assign');
proved('A2-14', /FOF-SEED-LATE", &seed0, case_key/.test(seeds) && /newest_hash/.test(fnBody('ask')),
  'the late seed sha256("FOF-SEED-LATE" ‖ seed0 ‖ case) is fully known at ask (seed0 = SlotHashes[0] then): whoever delays assign past 512 slots draws a seed known in advance');
proved('A2-14', /pub fn prune_clerk/.test(lib) && /roll_remove\(k, provider/.test(fnBody('prune_clerk')) && !/Signer/.test((lib.match(/pub struct PruneClerk[\s\S]*?\n}/) || [''])[0]),
  'cheats and under-bonded clerks can now be pruned (prune_clerk, permissionless): fixed for liveness, but each prune is one more roll-total change anyone can time after the seed is public (A2-01)');
const cc = fnBody('close_case');
proved('A2-16', /ext::close\(&ctx\.accounts\.record, &payer\)/.test(cc),
  'close_case sends the Record\'s rent to the case payer, not to the Record\'s own payer (REC_PAYER), when they differ');
const ic = fnBody('init_config');
proved('A2-16', /c\.domain = domain;/.test(ic) && !/genesis/.test(ic.split('\n').filter(l => !l.trim().startsWith('///')).join('\n')),
  'Config.domain (bound into every salt, FF-17) is whatever the init_config caller passes; nothing on chain ties it to this cluster');
console.log(`\n${good}/${n} static facts proved`);
