#!/usr/bin/env node
// Writes site/fixtures/fixture.json: a deterministic local docket in the /v1 shapes of CONTRACT §11, for the tests and for
// `node site/serve.mjs --fixtures` only. Never deployed, never read by a deployed page. Model strings and texts are samples.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const H = s => crypto.createHash('sha256').update(String(s)).digest();
const hex = s => H(s).toString('hex');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(buf) {
  let n = BigInt('0x' + buf.toString('hex')), s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  return s.padStart(43, '1');
}
const key = s => b58(H(`key:${s}`));

const SLOT = 476_470_669;
const MODELS = {
  anthropic: 'claude-haiku-5-5', openai: 'gpt-6-mini', google: 'gemini-3-flash', xai: 'grok-4-3-mini', openrouter: 'meta-llama/llama-4-maverick',
};
const COURT = [['anthropic', 'claude-sonnet-5-5'], ['openai', 'gpt-6-2'], ['google', 'gemini-3-pro'], ['xai', 'grok-4-3'], ['openrouter', 'deepseek/deepseek-v4'], ['anthropic', 'claude-opus-5-5'], ['openai', 'o6-mini']];
const BENCHES = [
  { id: 1, name: 'Bench of Three', mode: 'sealed', min_grade: 'B', min_seats: 2, review_bench: 3, providers: ['anthropic', 'openai', 'google'], status: 'active' },
  { id: 2, name: 'Bench of Five', mode: 'sealed', min_grade: 'B', min_seats: 4, review_bench: 3, providers: ['anthropic', 'openai', 'google', 'xai', 'openrouter'], status: 'active' },
  { id: 3, name: 'Full Court', mode: 'sealed', min_grade: 'B', min_seats: 6, review_bench: 0, providers: COURT.map(c => c[0]), status: 'active' },
  { id: 4, name: 'Bench of Three, sealed or attested', mode: 'sealed-or-attested', min_grade: 'B', min_seats: 2, review_bench: 3, providers: ['anthropic', 'openai', 'google'], status: 'active' },
];
const FEES = { 'claude-haiku-5-5': 2_000_000, 'gpt-6-mini': 2_000_000, 'gemini-3-flash': 2_000_000, 'grok-4-3-mini': 2_500_000, 'meta-llama/llama-4-maverick': 1_500_000 };

const REASONS = {
  A: [
    'The record shows every listed criterion met: the tests pass, the licence header is present and the endpoint answers as specified.',
    'Each acceptance point in the bounty is matched by a line of the submission quoted in the record; nothing required is missing.',
    'The submission covers the three required items and the record contains the maintainer note confirming the build.',
  ],
  B: [
    'The record does not show the second criterion: there is no evidence the migration was run against the stated network.',
    'One required item is absent from the record, so the criteria are not met as written.',
  ],
  C: ['The record is silent on the deciding fact, so it cannot be determined from the record alone.'],
};

let caseN = 0;
function mkCase({ bench, question, options, record, standard = 'balance', votes, statuses = [], grades = [], status, review = null, asker, ago = 0, cites = 0 }) {
  caseN++;
  const b = BENCHES.find(x => x.id === bench);
  const ckey = key(`case${caseN}`);
  const ask_slot = SLOT - ago;
  const seats = b.providers.map((p, i) => {
    const model = bench === 3 ? COURT[i][1] : MODELS[p];
    const v = votes[i] ?? null;
    const st = statuses[i] || (v ? 'sealed' : 'assigned');
    const g = grades[i] || (st === 'attested' ? 'attested' : 'A');
    const drawn = st === 'sealed' || st === 'attested' || st === 'void';
    const r = drawn ? {
      id: `${b58(H(`r${caseN}.${i}`)).slice(0, 20)}`,
      notary: key('notary1'), batch_seq: 9000 + caseN * 3 + i, leaf_index: (caseN * 7 + i) % 64,
      leaf: hex(`leaf${caseN}.${i}`), request_commit: hex(`req${caseN}.${i}`), response_commit: hex(`resp${caseN}.${i}`),
      before_slot: ask_slot + 140 + i * 37,
    } : null;
    const reasons = drawn && v ? (REASONS[v] || REASONS.A)[(caseN + i) % (REASONS[v] || REASONS.A).length] : null;
    return {
      index: i, provider: p, model, weight: 1, seat_fee: String(FEES[model] || 4_000_000), status: st, option: drawn ? v : null, grade: drawn ? g : null,
      reasons, reasons_hash: reasons ? hex(reasons) : null, receipt: st === 'attested' ? null : r, clerk: drawn || st === 'assigned' ? key(`clerk${(caseN + i) % 9}`) : null,
      posted_slot: drawn ? ask_slot + 160 + i * 41 : null, designated: true, void_reason: st === 'void' ? 'cherry_pick' : undefined,
    };
  });
  const answered = seats.filter(s => s.status === 'sealed' || s.status === 'attested');
  const counts = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].slice(0, options.length).map(l => [l, answered.filter(s => s.option === l).length]));
  let finding = null;
  if (status && status !== 'open') {
    const top = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
    const lowest = answered.some(s => s.grade === 'attested') ? 'attested' : answered.some(s => s.grade === 'B') ? 'B' : 'A';
    const opt = status === 'no_finding' ? null : top[0];
    finding = {
      option: opt, label: opt ? options['ABCDEF'.indexOf(opt)] : null, status, standard, standard_met: status !== 'no_finding',
      votes: Object.values(counts), seated_weight: answered.length, answered: answered.length, lowest_grade: lowest,
      provisional_slot: ask_slot + 1500, final_after_slot: ask_slot + 1500 + 9000, overturned_by: null,
    };
  }
  const fees = seats.reduce((a, s) => a + Number(s.seat_fee), 0);
  return {
    case: ckey, asker: asker || key(`asker${caseN % 4}`), payer: key(`payer${caseN % 4}`), nonce: String(caseN),
    bench_id: bench, bench_name: b.name, mode: b.mode,
    standard, question, options, record, record_hash: hex(record),
    status: status && status !== 'open' ? status : 'assigned', ask_slot, answer_end_slot: ask_slot + 1500, review_slots: 9000,
    seats, finding, review, cites,
    fees: { seat_fees: String(fees), court_fee: String(Math.round(fees / 10)), fee_exempt: false },
    seats_answered: answered.length,
  };
}

const R = {
  bounty: 'Bounty 4112: "Add a JSON export to the CLI. Acceptance: (1) `export --json` prints valid JSON for every command, (2) tests added and passing, (3) MIT header in new files."\n\nSubmission (pull request 88, summary written by the bounty program from the repository):\n- Adds `--json` to all 11 commands.\n- 14 new tests; CI run 3121 passed.\n- New files carry the MIT header.',
  insurance: 'Policy 77: pays if the public status page of the named service reported a full outage longer than 30 minutes in the covered window.\n\nStatus page entries copied by the pool program:\n- "Investigating elevated error rates" (resolved after 18 minutes)\n- "Partial outage in one region" (resolved after 52 minutes)',
  grant: 'Grant 19, milestone 2: "Ship the indexer with a public read API and docs."\n\nReport by the grantee:\nThe indexer is live and documented. The read API is in private beta for three partners.',
  referee: 'Round 6 of a word game. Rule: a word scores only if it appears in a standard English dictionary and uses only the tiles shown.\nTiles: R, E, T, A, I, N, S\nWord played: "RETAINS"',
  treasury: 'Spend request 5 from the treasury agent: 2 SOL to a market-making service.\nPolicy of the treasury: spend only on development, audits and listings; no market making, no paid promotion.',
};

const cases = [
  mkCase({ bench: 1, question: 'Does the submission in the record meet all three acceptance criteria of bounty 4112?', options: ['Meets all three', 'Does not meet them', 'Undeterminable from the record'], record: R.bounty, votes: ['A', 'A', null], statuses: ['sealed', 'sealed', 'assigned'], status: 'open', ago: 220 }),
  mkCase({ bench: 1, question: 'Under policy 77, did the record show a full outage longer than 30 minutes?', options: ['Yes, a covered outage', 'No covered outage', 'Undeterminable from the record'], record: R.insurance, votes: ['B', 'B', 'B'], status: 'provisional', ago: 2400, cites: 1, standard: 'clear' }),
  mkCase({ bench: 2, question: 'Is the word played a valid play under the rule in the record?', options: ['Valid', 'Not valid', 'Undeterminable from the record'], record: R.referee, votes: ['A', 'A', 'A', 'A', 'A'], status: 'final', ago: 14000, cites: 2, standard: 'beyond' }),
  mkCase({ bench: 1, question: 'Has the grantee completed milestone 2 as written in the record?', options: ['Completed', 'Not completed', 'Undeterminable from the record'], record: R.grant, votes: ['B', 'A', 'C'], status: 'no_finding', ago: 21000, standard: 'clear' }),
  mkCase({ bench: 4, question: 'Does spend request 5 comply with the treasury policy in the record?', options: ['Complies', 'Does not comply'], record: R.treasury, votes: ['B', 'B', 'B'], statuses: ['attested', 'attested', 'attested'], status: 'final', ago: 30000, cites: 1 }),
  mkCase({ bench: 2, question: 'Does the submission in the record meet all three acceptance criteria of bounty 4108?', options: ['Meets all three', 'Does not meet them', 'Undeterminable from the record'], record: R.bounty.replace('4112', '4108'), votes: ['A', 'B', 'A', 'A', 'A'], statuses: ['sealed', 'void', 'sealed', 'sealed', 'sealed'], grades: ['A', 'A', 'B', 'A', 'B'], status: 'provisional', ago: 3100 }),
  mkCase({ bench: 1, question: 'Did the grantee report in the record ship a public read API?', options: ['Yes', 'No', 'Undeterminable from the record'], record: R.grant, votes: ['A', 'A', 'B'], status: 'overturned', ago: 26000, review: { reviewer: key('reviewer1'), deposit: String(150_000_000), stake: String(50_000_000), status: 'tallied', court_option: 'B', overturned: true, reward: String(12_000_000) } }),
  mkCase({ bench: 1, question: 'Is the word played a valid play under the rule in the record?', options: ['Valid', 'Not valid'], record: R.referee.replace('RETAINS', 'STAINER'), votes: ['A', 'A', 'A'], status: 'final', ago: 40000, cites: 1, standard: 'beyond' }),
];
// the overturned case carries its Full Court seats
{
  const c = cases[6];
  const court = mkCase({ bench: 3, question: c.question, options: c.options, record: c.record, votes: ['B', 'B', 'B', 'A', 'B', 'B', 'B'], status: 'final', ago: 20000 });
  c.review.seats = court.seats.map(s => ({ ...s, court: true, code: 16 + s.index }));
  c.review.result = { original_option: 'A', court_option: 'B', overturned: true };
  // the API's overturned finding: option = the one that stands (the Full Court's), original_option = the bench's
  Object.assign(c.finding, { option: 'B', label: c.options[1], original_option: 'A', overturned_by: { option: 1 } });
  caseN--;
}

const sum = (f) => cases.reduce((a, c) => a + f(c), 0);
const sealed = g => sum(c => c.seats.filter(s => s.status === 'sealed' && s.grade === g).length);
const paid = sum(c => c.seats.filter(s => s.status === 'sealed' || s.status === 'attested').reduce((a, s) => a + Number(s.seat_fee), 0));
const clerks = Array.from({ length: 9 }, (_, i) => ({
  clerk: key(`clerk${i}`), owner: key(`owner${i}`), bond: String(100_000_000 + i * 10_000_000),
  providers: [['anthropic'], ['openai'], ['google'], ['anthropic', 'openai'], ['xai'], ['openrouter'], ['google', 'anthropic'], ['openai', 'google'], ['anthropic']][i],
  region: ['eu-central', 'us-east', 'ap-south', 'eu-west', 'us-west', 'eu-central', 'sa-east', 'us-east', 'ap-east'][i],
  answered: [41, 33, 28, 25, 12, 9, 7, 4, 2][i], on_time: [40, 32, 27, 25, 11, 8, 7, 3, 2][i],
  earned: String([82, 66, 56, 50, 30, 14, 14, 8, 4][i] * 1_000_000), cheats: i === 7 ? 1 : 0, misses: 0, status: i === 8 ? 'exiting' : 'active',
}));
const byProv = {};
for (const c of clerks) if (c.status === 'active') for (const p of c.providers) byProv[p] = (byProv[p] || 0) + 1;

const fixture = {
  note: 'Local fixture for site tests and serve.mjs --fixtures. Sample values, not real cases.',
  stats: {
    slot: SLOT, cases: cases.length,
    findings: { final: cases.filter(c => c.status === 'final').length, provisional: cases.filter(c => c.status === 'provisional').length, overturned: cases.filter(c => c.status === 'overturned').length, no_finding: cases.filter(c => c.status === 'no_finding').length },
    seats: { sealed_a: sealed('A'), sealed_b: sealed('B'), attested: sum(c => c.seats.filter(s => s.status === 'attested').length), void: sum(c => c.seats.filter(s => s.status === 'void').length) },
    lamports_to_clerks: String(paid), reviews: 1, overturned: 1, cites: sum(c => c.cites), citing_programs: 3, clerks_active: clerks.filter(c => c.status === 'active').length,
    clerks_by_provider: byProv, cheats: 1, review_fund: { balance: String(1_284_000_000), paid: String(12_000_000) },
  },
  cases,
  benches: BENCHES.map(b => ({ bench_id: b.id, name: b.name, mode: b.mode, min_grade: b.min_grade, min_seats: b.min_seats, review_bench: b.review_bench, status: b.status, seats: b.providers.map((p, i) => ({ template: key(`tpl:${b.id === 3 ? COURT[i][1] : MODELS[p]}`), weight: 1, seat_fee: String(b.id === 3 ? 4_000_000 : FEES[MODELS[p]]) })), active_after_slot: SLOT - 400_000, history: [{ what: 'proposed', slot: SLOT - 616_000 }, { what: 'activated', slot: SLOT - 400_000 }] })),
  templates: [...Object.entries(MODELS), ...COURT].map(([p, m]) => ({ template: key(`tpl:${m}`), hash: hex(`tpl:${m}`), provider: p, endpoint: p === 'anthropic' ? 'messages' : 'chat_completions', model: m, max_tokens: 400, status: 'active', active_after_slot: SLOT - 400_000 })).filter((t, i, a) => a.findIndex(x => x.model === t.model) === i),
  clerks,
  census: {
    window: { from_slot: SLOT - 216_000, to_slot: SLOT, seats: sealed('A') + sealed('B') },
    pairs: [
      { a: 'claude-haiku-5-5', b: 'gpt-6-mini', both: 7, agree: 6 },
      { a: 'claude-haiku-5-5', b: 'gemini-3-flash', both: 7, agree: 5 },
      { a: 'gpt-6-mini', b: 'gemini-3-flash', both: 7, agree: 5 },
      { a: 'claude-haiku-5-5', b: 'grok-4-3-mini', both: 2, agree: 2 },
      { a: 'gpt-6-mini', b: 'grok-4-3-mini', both: 2, agree: 1 },
      { a: 'gemini-3-flash', b: 'grok-4-3-mini', both: 2, agree: 2 },
      { a: 'claude-haiku-5-5', b: 'meta-llama/llama-4-maverick', both: 2, agree: 2 },
      { a: 'gpt-6-mini', b: 'meta-llama/llama-4-maverick', both: 2, agree: 1 },
      { a: 'gemini-3-flash', b: 'meta-llama/llama-4-maverick', both: 2, agree: 2 },
      { a: 'grok-4-3-mini', b: 'meta-llama/llama-4-maverick', both: 2, agree: 2 },
    ],
    overturned_by_template: [{ model: 'claude-haiku-5-5', reviewed: 1, against_court: 1, rate: 1 }, { model: 'gpt-6-mini', reviewed: 1, against_court: 1, rate: 1 }, { model: 'gemini-3-flash', reviewed: 1, against_court: 0, rate: 0 }],
    no_finding_share: 1 / 7, tallied: 7, no_finding: 1,
    latency_by_provider: { anthropic: { seats: 9, p50: 31, p90: 74 }, openai: { seats: 9, p50: 36, p90: 90 }, google: { seats: 9, p50: 29, p90: 61 }, xai: { seats: 2, p50: 44, p90: 120 }, openrouter: { seats: 2, p50: 52, p90: 140 } },
  },
  cites: [{ program: key('bountyprog'), cites: 3, last_slot: SLOT - 900 }, { program: key('poolprog'), cites: 1, last_slot: SLOT - 2000 }, { program: key('gameprog'), cites: 1, last_slot: SLOT - 13000 }],
  status: {
    slot: SLOT, lag_slots: 3, chain_match: true, program: key('program'), apostille_program: '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym',
    notaries: [{ key: key('notary1'), grade: 'B', reachable: true }],
    clerks_by_provider: byProv,
    benches: BENCHES.map(b => ({ id: b.id, name: b.name, mode: b.mode, status: b.status })),
  },
};

fs.writeFileSync(path.join(here, 'fixture.json'), JSON.stringify(fixture, null, 1) + '\n');
console.log(`fixture: ${cases.length} cases, ${clerks.length} clerks`);
