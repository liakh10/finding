/* Builds test/fixtures/draft-idl.json: the CONTRACT §8 draft events (and a few accounts) in Anchor 0.30+ IDL shape, so the codec,
   the fold and the census are tested before the program commits its IDL. When finding/program/idl/finding.json exists, the
   tests also run against it (test/idl-sync.test.mjs). */
import fs from 'node:fs';
import { disc } from '../../lib/idl.mjs';
import { b58, sha256 } from '../../lib/bytes.mjs';

const pk = 'pubkey', b32 = { array: ['u8', 32] }, crank = [['cranker', pk], ['crank_fee', 'u64']];
const E = {
  ConfigInitialized: [['admin', pk], ['treasury', pk], ['apostille_program', pk], ['root_mint', pk]],
  ParamsSet: [['by', pk]],
  PausedSet: [['flags', 'u8']],
  TemplateProposed: [['template', pk], ['hash', b32], ['provider_id', 'u16'], ['endpoint_id', 'u16'], ['model', 'string'], ['max_tokens', 'u32'], ['active_after_slot', 'u64']],
  TemplateActivated: [['template', pk]],
  TemplateRetired: [['template', pk]],
  BenchProposed: [['bench_id', 'u16'], ['name', 'string'], ['templates', { vec: pk }], ['weights', { vec: 'u16' }], ['seat_fees', { vec: 'u64' }], ['min_grade', 'u8'], ['mode', 'u8'], ['min_seats', 'u8'], ['review_bench', 'u16'], ['active_after_slot', 'u64']],
  BenchActivated: [['bench_id', 'u16']],
  BenchRetired: [['bench_id', 'u16']],
  TreasuryWithdrawn: [['to', pk], ['amount', 'u64']],
  ClerkRegistered: [['clerk', pk], ['owner', pk], ['bond', 'u64'], ['caps', 'u64']],
  ClerkCapsSet: [['clerk', pk], ['caps', 'u64']],
  ClerkExitRequested: [['clerk', pk], ['exit_after_slot', 'u64']],
  ClerkExited: [['clerk', pk], ['bond_returned', 'u64']],
  ClerkClaimed: [['clerk', pk], ['to', pk], ['amount', 'u64']],
  CaseAsked: [['case', pk], ['asker', pk], ['payer', pk], ['nonce', 'u64'], ['record', pk], ['record_hash', b32], ['bench_id', 'u16'], ['standard', 'u8'], ['n_options', 'u8'], ['seats', 'u8'], ['mode', 'u8'], ['answer_end_slot', 'u64'], ['review_slots', 'u64'], ['seat_fees', 'u64'], ['court_fee', 'u64'], ['fee_exempt', 'bool'], ['callback', { option: pk }]],
  SeatsAssigned: [['case', pk], ['court', 'bool'], ['clerks', { vec: pk }], ['designated_until_slot', 'u64'], ...crank],
  SealedAnswerPosted: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['designated', 'bool'], ['template', pk], ['option', 'u8'], ['grade', 'u8'], ['notary', pk], ['batch_seq', 'u64'], ['leaf_index', 'u32'], ['leaf', b32], ['before_slot', 'u64'], ['witnessed', 'bool'], ['request_commit', b32], ['response_commit', b32], ['model_reported_hash', b32], ['reasons_hash', b32], ['usage_in', 'u32'], ['usage_out', 'u32']],
  AttestedClerkDrawn: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['third', 'bool']],
  AttestedCommitted: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['commit', b32]],
  AttestedRevealed: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['option', 'u8'], ['reasons_hash', b32]],
  AttestedSettled: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['outcome', 'u8'], ['option', 'u8'], ['missed', { vec: pk }], ['to_fund', 'u64'], ...crank],
  CherryPickProven: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['prover', pk], ['counted_leaf', b32], ['earlier_leaf', b32], ['earlier_notary', pk], ['earlier_batch_seq', 'u64'], ['earlier_leaf_index', 'u32'], ['to_prover', 'u64'], ['to_fund', 'u64']],
  SeatPaid: [['case', pk], ['seat', 'u8'], ['court', 'bool'], ['clerk', pk], ['amount', 'u64']],
  CaseTallied: [['case', pk], ['finding', pk], ['option', 'u8'], ['status', 'u8'], ['standard', 'u8'], ['weights', { array: ['u32', 6] }], ['seated_weight', 'u32'], ['answered', 'u8'], ['lowest_grade', 'u8'], ['provisional_slot', 'u64'], ['final_after_slot', 'u64'], ['refunded', 'u64'], ['to_review_fund', 'u64'], ['to_treasury', 'u64'], ...crank],
  CallbackFired: [['case', pk], ['program', pk], ['ok', 'bool'], ...crank],
  Refunded: [['case', pk], ['to', pk], ['amount', 'u64'], ['reason', 'u8'], ...crank],
  ReviewRequested: [['case', pk], ['review', pk], ['reviewer', pk], ['deposit', 'u64'], ['stake', 'u64'], ['court_bench', 'u16'], ['seats', 'u8'], ['answer_end_slot', 'u64']],
  ReviewTallied: [['case', pk], ['review', pk], ['original_option', 'u8'], ['court_option', 'u8'], ['overturned', 'bool'], ['status', 'u8'], ['weights', { array: ['u32', 6] }], ['reward', 'u64'], ['stake_to_clerks', 'u64'], ['stake_to_fund', 'u64'], ['refund_to_reviewer', 'u64'], ...crank],
  Cited: [['case', pk], ['finding', pk], ['by', pk], ['status', 'u8']],
  CaseClosed: [['case', pk], ['rent_to', pk]],
};
// accounts and one instruction, only so the compare and text paths are testable before the real IDL exists
const ACC = {
  Config: [['admin', pk], ['counters', { defined: { name: 'Counters' } }], ['paused', 'u8']],
  Case: [['asker', pk], ['bench_id', 'u16'], ['record_hash', b32], ['seats', { vec: { defined: { name: 'SeatAcc' } } }], ['finding_option', 'u8']],
  Finding: [['case', pk], ['option', 'u8'], ['status', 'u8'], ['final_after_slot', 'u64']],
  Clerk: [['key', pk], ['caps', 'u64'], ['answered', 'u32'], ['cheats', 'u32']],
  Record: [['question', 'bytes'], ['options', { vec: 'string' }], ['record', 'bytes']],
};
const TYPES = {
  Counters: [['cases', 'u64'], ['no_findings', 'u64'], ['seats_sealed_a', 'u64'], ['seats_sealed_b', 'u64'], ['seats_attested', 'u64'], ['lamports_to_clerks', 'u64'], ['reviews', 'u64'], ['overturned', 'u64'], ['cites', 'u64'], ['cheats', 'u64']],
  SeatAcc: [['option', 'u8'], ['answering_clerk', pk]],
};
const struct = ([name, fields]) => ({ name, type: { kind: 'struct', fields: fields.map(([n, t]) => ({ name: n, type: t })) } });
// when the program's events.rs exists, its #[event] structs replace the draft list (the IDL itself wins once committed)
const eventsRs = new URL('../../../program/programs/finding/src/events.rs', import.meta.url);
function rustType(t) {
  t = t.trim();
  const m = /^\[(\w+);\s*(\d+)\]$/.exec(t); if (m) return { array: [rustType(m[1]), Number(m[2])] };
  const v = /^Vec<(.+)>$/.exec(t); if (v) return { vec: rustType(v[1]) };
  const o = /^Option<(.+)>$/.exec(t); if (o) return { option: rustType(o[1]) };
  return { Pubkey: 'pubkey', String: 'string', bool: 'bool' }[t] ?? t;
}
// the committed IDL first (the fixture then equals it), else events.rs while the IDL was not there
const realIdl = new URL('../../../program/idl/finding.json', import.meta.url);
if (fs.existsSync(realIdl) && !process.env.DRAFT_ONLY) {
  const ri = JSON.parse(fs.readFileSync(realIdl, 'utf8'));
  const rt = new Map(ri.types.map(t => [t.name, t]));
  for (const k of Object.keys(E)) delete E[k];
  for (const e of ri.events) E[e.name] = (rt.get(e.name)?.type.fields || []).map(f => [f.name, f.type]);
} else if (fs.existsSync(eventsRs) && !process.env.DRAFT_ONLY) {
  const src = fs.readFileSync(eventsRs, 'utf8');
  const re = /#\[event\]\s*pub struct (\w+)\s*\{([^}]*)\}/g;
  let m; const fromRs = {};
  while ((m = re.exec(src))) {
    fromRs[m[1]] = m[2].split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(l => l.startsWith('pub ')).map(l => { const [, n, t] = /^pub (\w+):\s*(.+?),?$/.exec(l); return [n, rustType(t)]; });
  }
  for (const k of Object.keys(E)) delete E[k];
  Object.assign(E, fromRs);
}
const idl = {
  address: b58(sha256('finding-draft-idl')),
  metadata: { name: 'finding', version: '0.0.0-draft', spec: '0.1.0', description: 'CONTRACT §8 draft events (verifier test fixture, not the program IDL)' },
  instructions: [
    { name: 'write_answer_chunk', discriminator: [...disc('global', 'write_answer_chunk')], accounts: [{ name: 'owner', signer: true }, { name: 'answer', writable: true }], args: [{ name: 'offset', type: 'u32' }, { name: 'bytes', type: 'bytes' }] },
    { name: 'post_sealed_answer', discriminator: [...disc('global', 'post_sealed_answer')], accounts: [{ name: 'clerk', signer: true }, { name: 'case', writable: true }, { name: 'answer', writable: true }], args: [{ name: 'seat', type: 'u8' }] },
    { name: 'ask', discriminator: [...disc('global', 'ask')], accounts: [{ name: 'asker', signer: true, writable: true }, { name: 'case', writable: true }, { name: 'record' }], args: [{ name: 'nonce', type: 'u64' }, { name: 'question', type: 'string' }, { name: 'options', type: { vec: 'string' } }] },
  ],
  accounts: Object.keys(ACC).map(name => ({ name, discriminator: [...disc('account', name)] })),
  events: Object.keys(E).map(name => ({ name, discriminator: [...disc('event', name)] })),
  types: [...Object.entries(E), ...Object.entries(ACC), ...Object.entries(TYPES)].map(struct),
};
fs.writeFileSync(new URL('./draft-idl.json', import.meta.url), JSON.stringify(idl, null, 1) + '\n');
console.log(`draft IDL: ${idl.events.length} events`);
