// The canonical bytes of Finding of Fact (CONTRACT §3, §5, §6, §7), written from lib/bytes.mjs with Apostille's own canonicaliser
// (vendor/apostille/canon, pinned) building the template envelopes. Every part checks itself against test/vectors.json; the program
// suite replays the cases on chain (the recompute, the locator, the tally, the fees).
//   node test/vectors.mjs           writes test/vectors.json
//   node test/vectors.mjs --check   fails on any difference
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as F from '../lib/bytes.mjs';
import * as canon from '../../vendor/apostille/canon/canon.mjs';
import { jcs } from '../../vendor/apostille/canon/json.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'vectors.json');
const hex = b => Buffer.from(b).toString('hex');
const key = s => F.sha256('vector key ' + s); // stand-in 32-byte keys (the case, clerks), shown in base58 as well

/* example system text for the vectors (the clerk part owns the real per-template text) */
const SYSTEM = 'You are one seat of a bench of AI models deciding a stated case. Answer only from the user message. Reply with one JSON object and nothing else: {"finding":"<letter>","reasons":"<at most 120 words>"}.';
const MAX = 400;
const tpl = (label, provider, endpoint, model, body, headers, locator, stop_ok, close) => {
  const env = canon.requestEnvelope({ provider, endpoint, model, headers, query: '', body });
  const { prefix, suffix } = F.splitEnvelope(jcs(env));
  const t = { label, provider, endpoint, provider_id: { anthropic: 1, openai: 2, google: 3, xai: 4, openrouter: 5 }[provider], endpoint_id: { 'anthropic.messages': 1, 'chat.completions': 2, responses: 3, 'google.generateContent': 4 }[endpoint], model, max_tokens: MAX, prefix, suffix, locator: Buffer.from(locator), stop_ok: Buffer.from(stop_ok), close: Buffer.from(close) };
  return t;
};
const templates = [
  tpl('anthropic messages', 'anthropic', 'anthropic.messages', 'claude-haiku-5-5', { model: 'claude-haiku-5-5', max_tokens: MAX, system: SYSTEM, messages: [{ role: 'user', content: F.SENTINEL }] }, { 'anthropic-version': '2023-06-01' }, '"content":[{"text":"', '"stop_reason":"end_turn"', ',"type":"text"}'),
  tpl('openai chat completions', 'openai', 'chat.completions', 'gpt-test-mini', { model: 'gpt-test-mini', max_completion_tokens: MAX, temperature: 0, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: F.SENTINEL }] }, {}, '"content":"', '"finish_reason":"stop"', ',"r'),
  tpl('google generateContent', 'google', 'google.generateContent', 'gemini-test-flash', { contents: [{ role: 'user', parts: [{ text: F.SENTINEL }] }], systemInstruction: { parts: [{ text: SYSTEM }] }, generationConfig: { maxOutputTokens: MAX, temperature: 0 } }, {}, '"parts":[{"text":"', '"finishReason":"STOP"', '}'),
];
const tview = t => ({ label: t.label, provider_id: t.provider_id, endpoint_id: t.endpoint_id, model: t.model, max_tokens: t.max_tokens, prefix: t.prefix.toString('utf8'), suffix: t.suffix.toString('utf8'), locator: t.locator.toString('utf8'), stop_ok: t.stop_ok.toString('utf8'), close: t.close.toString('utf8'), hash: hex(F.templateHash(t)), model_hash: hex(F.sha256(t.model)) });

/* the responses the models give, as Apostille commits them: JCS({v:1,status:200,body}) */
const reply = (letter, reasons) => JSON.stringify({ finding: letter, reasons });
const respBody = (t, text, stop = true) => {
  if (t.endpoint === 'anthropic.messages') return { id: 'msg_vec', type: 'message', role: 'assistant', model: t.model + '-20261015', content: [{ type: 'text', text }], stop_reason: stop ? 'end_turn' : 'max_tokens', stop_sequence: null, usage: { input_tokens: 512, output_tokens: 60 } };
  if (t.endpoint === 'chat.completions') return { id: 'chatcmpl-vec', object: 'chat.completion', model: t.model + '-2026-10-01', choices: [{ index: 0, message: { role: 'assistant', content: text, refusal: null }, finish_reason: stop ? 'stop' : 'length', logprobs: null }], usage: { prompt_tokens: 512, completion_tokens: 60 } };
  return { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: stop ? 'STOP' : 'MAX_TOKENS', index: 0 }], modelVersion: t.model + '-001', responseId: 'vec', usageMetadata: { promptTokenCount: 512, candidatesTokenCount: 60 } };
};
const respBytes = (t, text, o = {}) => Buffer.from(jcs({ v: 1, status: o.status ?? 200, body: respBody(t, text, o.stop ?? true), ...(o.error ? { error: o.error } : {}), ...(o.incomplete ? { incomplete: true } : {}) }), 'utf8');

/* the example case */
const caseKey = key('case 1'), clerk = key('clerk 1'), clerk2 = key('clerk 2');
const DOMAIN = F.sha256('vector cluster genesis hash'), PROGRAM = F.b58decode('spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p'), SECRET = F.sha256('vector clerk secret');
const rec = {
  question: 'Did the grant recipient deliver the "milestone 2" report described in the record before the deadline it states?',
  options: ['Yes, delivered on time', 'No, not delivered on time', 'Cannot be determined from record'],
  record: 'Grant agreement, clause 4: milestone 2 report due at the end of week 12.\nRecipient log:\n\tweek 11: draft shared with reviewers\n\tweek 12: final report published at the address in clause 9\nReviewer note: "received, complete" (week 12).\nPath: C:\\grants\\m2.pdf',
};
const raw = F.encodeRecord(rec);
const promptBytes = F.prompt(caseKey, rec);
const esc = F.jsonEscape(promptBytes);
if (esc.toString('utf8') !== JSON.stringify(promptBytes.toString('utf8')).slice(1, -1)) throw Error('jsonEscape differs from JSON.stringify');
const seats = templates.map((t, i) => {
  const s = F.salt(DOMAIN, PROGRAM, caseKey, i, clerk, SECRET);
  const req = F.canonicalRequest(t, esc);
  // the full envelope through Apostille's canonicaliser gives the same bytes (proves prefix || escape || suffix = JCS)
  const body = JSON.parse(JSON.stringify(jcsBodyWith(t, promptBytes.toString('utf8'))));
  const envJcs = jcs(canon.requestEnvelope({ provider: t.provider, endpoint: t.endpoint, model: t.model, headers: t.provider === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}, query: '', body }));
  if (envJcs !== req.toString('utf8')) throw Error(`template ${t.label}: prefix || escaped prompt || suffix differs from Apostille's JCS`);
  const text = reply(['A', 'A', 'B'][i], i === 2 ? 'The log says "published", but the reviewer note is undated within week 12; I read it as late.\nSee clause 4.' : 'The record shows the final report published in week 12 and the reviewer confirmed it as complete.');
  const resp = respBytes(t, text);
  const a = F.readAnswer(resp, t, 3);
  return { seat: i, template: t.label, clerk: hex(clerk), secret: hex(SECRET), salt: hex(s), salt_hash: hex(F.saltHash(s)), canonical_request_len: req.length, request_commit: hex(F.requestCommit(s, t, esc)), response_utf8: resp.toString('utf8'), response_commit: hex(F.responseCommit(s, resp)), answer: { option: a.option, letter: F.LETTERS[a.option], text_start: a.text_start, text_end: a.text_end, reasons_hash: hex(a.reasons_hash) } };
});
function jcsBodyWith(t, p) {
  if (t.endpoint === 'anthropic.messages') return { model: t.model, max_tokens: MAX, system: SYSTEM, messages: [{ role: 'user', content: p }] };
  if (t.endpoint === 'chat.completions') return { model: t.model, max_completion_tokens: MAX, temperature: 0, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: p }] };
  return { contents: [{ role: 'user', parts: [{ text: p }] }], systemInstruction: { parts: [{ text: SYSTEM }] }, generationConfig: { maxOutputTokens: MAX, temperature: 0 } };
}

/* answers the program refuses (error names are the program's) */
const tA = templates[0];
const refusals = [
  ['the reply is not opened by {"finding":', respBytes(tA, 'Sure. {"finding":"A","reasons":"x"}'), 'NoAnswer'],
  ['a markdown fence before the reply', respBytes(tA, '```json\n{"finding":"A","reasons":"x"}\n```'), 'NoAnswer'],
  ['a letter beyond the case options (D of 3)', respBytes(tA, reply('D', 'x')), 'BadLetter'],
  ['a lower-case letter', respBytes(tA, reply('a', 'x')), 'BadLetter'],
  ['two letters', respBytes(tA, '{"finding":"AB","reasons":"x"}'), 'BadLetter'],
  ['truncated (stop_reason max_tokens)', respBytes(tA, reply('A', 'x'), { stop: false }), 'NotStopped'],
  ['a non-200 status', respBytes(tA, reply('A', 'x'), { status: 529 }), 'NotOk'],
  ['an incomplete stream', respBytes(tA, reply('A', 'x'), { incomplete: true }), 'NotOk'],
  ['an error event after the body', respBytes(tA, reply('A', 'x'), { error: { type: 'overloaded_error' } }), 'NotOk'],
  ['a thought part before the text (Google shape, close "}")', null, 'NoAnswer'],
  ['a non-JSON answer (body_b64)', Buffer.from(jcs({ v: 1, status: 200, body_b64: Buffer.from('<html>').toString('base64') })), 'NotOk'],
].map(([label, resp, error]) => { const tt = resp ? tA : templates[2]; if (!resp) resp = Buffer.from(jcs({ v: 1, status: 200, body: { candidates: [{ content: { role: 'model', parts: [{ text: reply('A', 'x'), thought: true }, { text: reply('B', 'y') }] }, finishReason: 'STOP', index: 0 }], modelVersion: 'g' } })); const a = F.readAnswer(resp, tt, 3); if (a.error !== error) throw Error(`refusal "${label}": got ${a.error}`); return { label, template: tt.label, n_options: 3, response_utf8: resp.toString('utf8'), error }; });

/* a reply whose reasons quote the locator: the escaped quotes keep it from matching (exactly one honest position) */
const tricky = respBytes(tA, '{"finding":"B","reasons":"the record quotes \\"content\\":[{\\"text\\":\\"{\\"finding\\":\\"A\\" verbatim"}');
const trickyA = F.readAnswer(tricky, tA, 3);
if (trickyA.option !== 1) throw Error('tricky reply');

/* text rules */
const textRules = [
  ['question', 'A question\nwith a newline', null], ['question', 'tab\tin a question', 'control'], ['label', 'two\nlines', 'control'],
  ['record', 'tab\tand\nnewline', null], ['record', 'carriage\rreturn', 'control'], ['record', 'DEL\x7f', 'control'], ['record', 'closes the fence >>> early', 'fence'],
  ['question', 'opens <<< a fence', 'fence'], ['label', 'é ☕ ok', null],
].map(([kind, text, error]) => ({ kind, text, error }));

/* tally */
const S = F.STANDARD;
const tallies = [
  ['three seats agree (beyond)', [[1, 0, 2], [1, 0, 1], [1, 0, 2]], S.beyond, 2],
  ['2 of 3 under beyond: no finding', [[1, 0, 2], [1, 0, 1], [1, 1, 2]], S.beyond, 2],
  ['2 of 3 under clear (3*2 >= 2*3)', [[1, 0, 2], [1, 0, 1], [1, 1, 2]], S.clear, 2],
  ['2 of 3 under balance', [[1, 1, 2], [1, 1, 1], [1, 0, 2]], S.balance, 2],
  ['weighted 2+1 vs 2 under balance', [[2, 0, 2], [1, 0, 2], [2, 1, 1]], S.balance, 2],
  ['tie 1-1 with a seat empty: no finding', [[1, 0, 2], [1, 1, 2], [1, null, 0]], S.balance, 2],
  ['under min_seats: no finding', [[1, 0, 2], [1, null, 0], [1, null, 0]], S.balance, 2],
  ['one seat answered, min 1, beyond: the empty seats count against it (FF-05)', [[1, 2, 1], [1, null, 0], [1, null, 0]], S.beyond, 1],
  ['withholding cannot strengthen: 2 of 3 answered agree, beyond fails', [[1, 0, 2], [1, 0, 2], [1, null, 0]], S.beyond, 2],
  ['2 of 3 answered agree, balance holds over the full weight', [[1, 0, 2], [1, 0, 2], [1, null, 0]], S.balance, 2],
  ['attested seat lowers the grade', [[1, 0, 0], [1, 0, 2], [1, 0, 3]], S.beyond, 3],
  ['Full Court 7: 5 of 7 clear', [[1, 0, 2], [1, 0, 2], [1, 0, 2], [1, 0, 2], [1, 0, 2], [1, 1, 2], [1, 1, 2]], S.clear, 6],
  ['Full Court 7: 4 of 7 clear fails', [[1, 0, 2], [1, 0, 2], [1, 0, 2], [1, 0, 2], [1, 1, 2], [1, 1, 2], [1, 2, 2]], S.clear, 6],
].map(([label, ss, standard, min_seats]) => {
  const seatsIn = ss.map(([weight, option, grade]) => ({ weight, option, grade }));
  const r = F.tally({ seats: seatsIn, standard, min_seats, n_options: 3 });
  return { label, seats: seatsIn, standard, min_seats, n_options: 3, result: r };
});

/* fees and payouts (lamports as decimal strings) */
const P = { court_fee_bps: 1000, review_fund_share_bps: 6000, crank_fee: 20000, review_stake_min: 50_000_000, review_stake_mult_bps: 20000, reward_bps: 200, reward_court_mult: 20, reward_cap: 1_000_000_000, upheld_clerk_bps: 5000, cheat_bps: 5000, cheat_cap: 1_000_000_000, miss_bps: 1000 };
const str = o => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
const benchFees = [2_000_000, 8_000_000, 8_000_000];
const courtFees = [2_000_000, 8_000_000, 8_000_000, 8_000_000, 2_000_000, 2_000_000, 8_000_000];
const fees = {
  params: P,
  case_paying: str(F.caseFees({ seat_fees: benchFees, court_fee_bps: P.court_fee_bps, review_fund_share_bps: P.review_fund_share_bps, crank_fee: P.crank_fee, exempt: false, callback: false })),
  case_court_bond: str(F.caseFees({ seat_fees: benchFees, court_fee_bps: P.court_fee_bps, review_fund_share_bps: P.review_fund_share_bps, crank_fee: P.crank_fee, exempt: false, callback: false, court_seat_fees: courtFees })),
  case_holder_exempt_with_callback: str(F.caseFees({ seat_fees: benchFees, court_fee_bps: P.court_fee_bps, review_fund_share_bps: P.review_fund_share_bps, crank_fee: P.crank_fee, exempt: true, callback: true })),
  case_odd_rounding: str(F.caseFees({ seat_fees: [1_234_567, 7], court_fee_bps: 1000, review_fund_share_bps: 6000, crank_fee: 20000, exempt: false, callback: false })),
  review_deposit: str(F.reviewDeposit({ court_seat_fees: courtFees, case_seat_fees: 18_000_000, case_court_fee: 1_800_000, review_stake_min: P.review_stake_min, review_stake_mult_bps: P.review_stake_mult_bps, crank_fee: P.crank_fee })),
  review_deposit_big_case: str(F.reviewDeposit({ court_seat_fees: courtFees, case_seat_fees: 90_000_000, case_court_fee: 9_000_000, review_stake_min: P.review_stake_min, review_stake_mult_bps: P.review_stake_mult_bps, crank_fee: P.crank_fee })),
  reward_small_fund: str({ fund_free: 3_000_000_000, court_fee: 1_800_000, reward: F.reward({ fund_free: 3_000_000_000n, court_fee: 1_800_000, reward_bps: 200, reward_court_mult: 20, reward_cap: 1_000_000_000 }) }),
  reward_court_bound: str({ fund_free: 30_000_000_000, court_fee: 1_800_000, reward: F.reward({ fund_free: 30_000_000_000n, court_fee: 1_800_000, reward_bps: 200, reward_court_mult: 20, reward_cap: 1_000_000_000 }) }),
  reward_cap_bound: str({ fund_free: 900_000_000_000, court_fee: 90_000_000, reward: F.reward({ fund_free: 900_000_000_000n, court_fee: 90_000_000, reward_bps: 200, reward_court_mult: 20, reward_cap: 1_000_000_000 }) }),
  upheld_3_clerks: str(F.upheldSplit({ stake: 50_000_001, upheld_clerk_bps: 5000, clerks: 3 })),
  cheat_small_bond: str(F.cheatSlash({ bond: 100_000_000, cheat_bps: 5000, cheat_cap: 1_000_000_000 })),
  cheat_capped: str(F.cheatSlash({ bond: 5_000_000_000, cheat_bps: 5000, cheat_cap: 1_000_000_000 })),
  cheat_after_claim: str(F.cheatSlash({ bond: 100_000_000, cheat_bps: 5000, cheat_cap: 1_000_000_000, fee: 8_000_000, unclaimed: 3_000_000 })),
  miss: str({ bond: 500_000_000, slash: F.missSlash({ bond: 500_000_000, miss_bps: 1000 }) }),
  case_no_review_window: str(F.caseFees({ seat_fees: benchFees, court_fee_bps: P.court_fee_bps, review_fund_share_bps: P.review_fund_share_bps, crank_fee: P.crank_fee, exempt: false, callback: false, review_slots: 0 })),
  overturn_paid_by_bond: str(F.overturnPay({ court_fees_spent: 38_000_000, reward: 36_000_000, finding_bond: 18_000_000, case_to_fund: 1_080_000 })),
  overturn_small: str(F.overturnPay({ court_fees_spent: 2_000_000, reward: 1_000_000, finding_bond: 18_000_000, case_to_fund: 1_080_000 })),
  attested_pay_2: str(F.attestedPay(8_000_001, 2)),
  attested_pay_3: str(F.attestedPay(8_000_000, 3)),
};

/* attested commit and draws */
const cherry = [
  ['a valid answer with another letter', 0, 1, 0, true], ['the same letter (an honest repeat)', 0, 0, 0, false], ['an upstream error (bit5)', 32, 1, 0, false],
  ['streamed (bit0), any letter', 1, 0, 0, true], ['unreadable (no letter)', 0, null, 0, false],
].map(([label, flags, letter, counted, proves]) => { if (F.cherryEvidence({ flags, letter, counted }) !== proves) throw Error('cherry ' + label); return { label, flags, letter, counted, proves }; });
const nonce = F.sha256('nonce 1');
const attested = { case: hex(caseKey), seat: 1, clerk: hex(clerk2), option: 0, reasons_hash: seats[0].answer.reasons_hash, nonce: hex(nonce), commit: hex(F.attestedCommit(caseKey, 1, clerk2, 0, Buffer.from(seats[0].answer.reasons_hash, 'hex'), nonce)) };
const slotHash = F.sha256('slot hash 1');
const draws = [0, 1, 2].flatMap(seat => [0, 1, 2].map(k => ({ seat, k, len: 7, index: F.draw(slotHash, caseKey, seat, k, 7) })));
const tries = [0, 1, 2, 31].map(i => ({ seat: 1, k: 64, i, len: 50, index: F.draw(slotHash, caseKey, 1, 64, 50, i) }));
// a roll of 10 entries, 8 departed before T = 1000: the designation skips them (vectors for clients and fuzz)
const rollEntries = [...Array(10).keys()].map(j => ({ key: j % 5 === 0 ? 'live' + j : null, created: 10 + j, joined: 10 + j, left: j % 5 === 0 ? 0 : 500 + j }));
const picks = [0, 1, 2, 3].map(seat => ({ seat, k: 0, T: 1000, key: F.pick(rollEntries, slotHash, caseKey, seat, 0, 1000) }));
// R4-02: the same roll after every departed entry rejoined after T (joined >= T): those entries are skipped like departed ones, so
// the picks are the same (a rejoin after the seed slot never empties a phase)
const rejoinedEntries = rollEntries.map(e => (e.left ? { ...e, key: 'back' + e.created, joined: 1000 + e.created, left: 0 } : e));
const rejoinedPicks = [0, 1, 2, 3].map(seat => ({ seat, k: 0, T: 1000, key: F.pick(rejoinedEntries, slotHash, caseKey, seat, 0, 1000) }));

const vectors = {
  about: 'Finding of Fact canonical bytes (CONTRACT §3, §5, §6, §7). Recompute with program/lib/bytes.mjs; templates built with Apostille\'s canonicaliser (vendor/apostille/canon). Keys are 32-byte stand-ins (hex, base58 where the prompt shows them). Lamports are decimal strings.',
  apostille_source: { frozen: 'bb32e86', vendored: 'bc4a570', verify_result_version: 2, notary_status_version: 1, note: 'vendor/apostille/README.md, HASHES.txt and interface.json pin the copy' },
  tags: F.TAGS,
  rule: { version: F.RULE_VERSION, text: F.RULE_TEXT_1, answer_open: F.ANSWER_OPEN.toString('utf8'), resp_open: F.RESP_OPEN.toString('utf8'), resp_close: F.RESP_CLOSE.toString('utf8') },
  limits: F.LIMITS,
  templates: templates.map(tview),
  case: {
    key: hex(caseKey), key_base58: F.b58encode(caseKey), clerk: hex(clerk), clerk_base58: F.b58encode(clerk),
    question: rec.question, options: rec.options, record: rec.record,
    record_bytes: hex(raw), record_hash: hex(F.recordHash(raw)),
    prompt_utf8: promptBytes.toString('utf8'), prompt_len: promptBytes.length, escaped_prompt_len: esc.length, escaped_prompt_sha256: hex(F.sha256(esc)),
    seats,
  },
  refusals,
  quoted_locator: { response_utf8: tricky.toString('utf8'), option: trickyA.option, reasons_hash: hex(trickyA.reasons_hash) },
  text_rules: textRules,
  tally: tallies,
  fees,
  cherry_pick: cherry,
  timing: { take_gap: 64, post_gap: 192, evidence_gap: 128, release_reveal: 600, rules: 'post: receipt.after_slot >= take.slot + take_gap and post slot >= receipt.after_slot + post_gap (FF-22/23); cherry-pick evidence: evidence.after_slot + evidence_gap < seat.posted_slot, evidence grade >= A, notary not faulted (FF-23/24); release (R4-04): release_seat frees the seat with the salt secret, reveal_release(secret) from released_slot + evidence_gap until released_slot + evidence_gap + release_reveal (else charge_release: cheat_bps of the bond + max(miss_bps of the bond, the seat fee), barred, R5-02), prove_released evidence: evidence.after_slot <= released_slot, readable or streamed; late seed when SlotHashes no longer holds ask_slot + 2: sha256("FOF-SEED-LATE" || seed0 || case), seed0 = the newest SlotHashes entry at ask (FF-25). Quick build (local suites): take 2, post 16, evidence 2, release reveal 16.' },
  salt_inputs: { domain: hex(DOMAIN), program_id: 'spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p', secret: hex(SECRET) },
  attested,
  draw: { slot_hash: hex(slotHash), case: hex(caseKey), draws, tries, roll_80_departed: { entries: rollEntries, picks }, roll_rejoined_after_t: { entries: rejoinedEntries, picks: rejoinedPicks } },
};
const text = JSON.stringify(vectors, null, 1) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== text) { console.error('vectors differ from test/vectors.json'); process.exit(1); }
  console.log('vectors: match');
} else { fs.writeFileSync(out, text); console.log(`wrote ${out} (${text.length} bytes)`); }
