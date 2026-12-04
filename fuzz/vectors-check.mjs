// Every byte and number of program/test/vectors.json (and templates/vectors.json) recomputed by the fuzz model, written from CONTRACT
// and the BOARD lines that fix bytes. A mismatch is a finding for whoever owns the section, or a model reading to correct on BOARD.
//   node fuzz/vectors-check.mjs            → fuzz/results/vectors-check.json, exit 1 on a mismatch
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from './lib/rng.mjs';
import * as B from './model/bytes.mjs';
import { tally } from './model/tally.mjs';
import { feesV1 } from './model/fees.mjs';
import { FUZZ, REPO } from './lib/targets.mjs';

const hex = x => Buffer.from(x).toString('hex');
const res = { comparisons: 0, mismatches: [], notes: [] };
const cmp = (what, got, want) => { res.comparisons++; if (String(got) !== String(want)) res.mismatches.push({ what, got: String(got).slice(0, 200), want: String(want).slice(0, 200) }); };
const P = path.join(REPO, 'program/test/vectors.json');
if (!fs.existsSync(P)) { console.log('no program vectors yet'); process.exit(0); }
const V = JSON.parse(fs.readFileSync(P, 'utf8'));
res.source = { file: 'program/test/vectors.json', sha256: hex(sha256(fs.readFileSync(P))) };

// §3 text rules
const kindErr = { question: 'question', label: 'label', record: 'record' };
for (const t of V.text_rules || []) {
  const rec = { question: 'q', options: ['a', 'b'], record: '' };
  if (t.kind === 'question') rec.question = t.text; else if (t.kind === 'label') rec.options[0] = t.text; else rec.record = t.text;
  const e = B.checkRecord(rec);
  cmp(`text rule ${t.kind} ${JSON.stringify(t.text)}`, e === null ? null : e.split(':')[1].toLowerCase(), t.error === null ? null : t.error);
}
// §3 record bytes, hash, prompt, escape
const c = V.case;
const rec = { question: c.question, options: c.options, record: c.record };
cmp('record bytes v1', hex(B.recordBytesV1(rec)), c.record_bytes);
cmp('record_hash', hex(B.recordHashV1(rec)), c.record_hash);
const caseKey = Buffer.from(c.key, 'hex');
cmp('case key base58', B.b58(caseKey), c.key_base58);
const p = B.prompt(caseKey, rec, V.rule.text);
cmp('prompt bytes', p.toString('utf8'), c.prompt_utf8);
cmp('prompt length', p.length, c.prompt_len);
const esc = B.jsonEscape(p);
cmp('escaped prompt length', esc.length, c.escaped_prompt_len);
cmp('escaped prompt sha256', hex(sha256(esc)), c.escaped_prompt_sha256);
// §4 templates as the program carries them
const tpls = {};
for (const t of V.templates) {
  const T = { ...t, prefix: Buffer.from(t.prefix), suffix: Buffer.from(t.suffix), locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: t.close !== undefined ? Buffer.from(t.close) : undefined };
  tpls[t.label] = T;
  cmp(`template ${t.label} model_hash`, hex(sha256(t.model)), t.model_hash);
  const hv = B.templateHashVariants(t);
  const which = Object.entries(hv).find(([, h]) => hex(h) === t.hash)?.[0];
  if (!which) res.notes.push(`template hash of ${t.label}: none of the model's readings (${Object.keys(hv).join(', ')}) gives ${t.hash.slice(0, 16)}…: CONTRACT §4/§1 must state the layout`);
  else res.notes.push(`template hash layout = ${which}`);
}
// §5 seats: salt v2, salt hash, request commit, response commit, the answer
for (const s of c.seats) {
  const t = tpls[s.template];
  const salt = B.saltV2(Buffer.from(V.salt_inputs.domain, 'hex'), B.unb58(V.salt_inputs.program_id), caseKey, s.seat, Buffer.from(s.clerk, 'hex'), Buffer.from(s.secret, 'hex'));
  cmp(`seat ${s.seat} salt v2`, hex(salt), s.salt);
  cmp(`seat ${s.seat} salt_hash`, hex(B.saltHash(salt)), s.salt_hash);
  const canon = Buffer.concat([t.prefix, esc, t.suffix]);
  cmp(`seat ${s.seat} canonical request length`, canon.length, s.canonical_request_len);
  cmp(`seat ${s.seat} request_commit`, hex(B.requestCommit(salt, t, p)), s.request_commit);
  cmp(`seat ${s.seat} response_commit`, hex(B.responseCommit(salt, Buffer.from(s.response_utf8))), s.response_commit);
  const a = B.readAnswer(Buffer.from(s.response_utf8), t, c.options.length, 0);
  cmp(`seat ${s.seat} answer accepted`, a.ok, true);
  if (a.ok) {
    cmp(`seat ${s.seat} option`, a.option, s.answer.option);
    cmp(`seat ${s.seat} text span`, `${a.textStart}..${a.textEnd}`, `${s.answer.text_start}..${s.answer.text_end}`);
    cmp(`seat ${s.seat} reasons_hash`, hex(a.reasons_hash), s.answer.reasons_hash);
  }
}
// §5 refusals and the quoted locator
const tFirst = Object.values(tpls)[0];
for (const r of V.refusals || []) {
  const t = tpls[r.template] || tFirst;
  const a = B.readAnswer(Buffer.from(r.response_utf8), t, r.n_options ?? 3, r.flags ?? 0);
  cmp(`refusal: ${r.label}`, a.ok ? 'accepted' : a.err, r.error);
}
if (V.quoted_locator) {
  const a = B.readAnswer(Buffer.from(V.quoted_locator.response_utf8), tFirst, 3, 0);
  cmp('quoted locator option', a.ok ? a.option : a.err, V.quoted_locator.option);
  if (a.ok) cmp('quoted locator reasons_hash', hex(a.reasons_hash), V.quoted_locator.reasons_hash);
}
// §6 attested commit
if (V.attested) {
  const x = V.attested;
  cmp('attested commit', hex(B.attestedCommit(Buffer.from(x.case, 'hex'), x.seat, Buffer.from(x.clerk, 'hex'), x.option, Buffer.from(x.reasons_hash, 'hex'), Buffer.from(x.nonce, 'hex'))), x.commit);
}
// §7 tally
for (const t of V.tally || []) {
  const r = tally(t.seats.map(s => ({ answered: s.option !== null && s.option !== undefined && s.option !== 255, option: s.option, weight: s.weight, grade: s.grade })), t.standard, t.min_seats, t.n_options);
  cmp(`tally: ${t.label} option`, r.option, t.result.option);
  cmp(`tally: ${t.label} met`, r.met, t.result.standard_met);
  cmp(`tally: ${t.label} seated`, r.seated, t.result.seated);
  if (t.result.total !== undefined) cmp(`tally: ${t.label} total`, r.total, t.result.total);
  if (t.result.lowest_grade !== undefined && r.answered) cmp(`tally: ${t.label} lowest grade`, r.lowest, t.result.lowest_grade);
}
// §7 fees and payouts
if (V.fees) for (const [k, want] of Object.entries(feesV1(V.fees))) for (const [f, v] of Object.entries(want.got)) cmp(`fees ${k}.${f}`, v, want.want[f]);
// §5 cherry-pick evidence rule
for (const x of V.cherry_pick || []) cmp(`cherry-pick evidence: ${x.label}`, B.cherryEvidence({ flags: x.flags, letter: x.letter }, x.counted), x.proves);

// §1 draws (A2-01): index = u64_le(sha256(h ‖ case ‖ u8 seat ‖ u8 k)[0..8]) mod total
if (V.draw) for (const d of V.draw.draws) cmp(`draw seat ${d.seat} k ${d.k}`, Number(sha256(Buffer.from(V.draw.slot_hash, 'hex'), Buffer.from(V.draw.case, 'hex'), Buffer.from([d.seat]), Buffer.from([d.k])).readBigUInt64LE(0) % BigInt(d.len)), d.index);
if (V.draw?.tries) for (const d of V.draw.tries) cmp(`draw try seat ${d.seat} k ${d.k} i ${d.i}`, B.drawIndex(Buffer.from(V.draw.slot_hash, 'hex'), Buffer.from(V.draw.case, 'hex'), d.seat, d.k, d.len, d.i), d.index);
if (V.draw?.roll_80_departed) { const R80 = V.draw.roll_80_departed; for (const p of R80.picks) cmp(`pick past departed entries seat ${p.seat} k ${p.k}`, B.pickEntry(R80.entries, Buffer.from(V.draw.slot_hash, 'hex'), Buffer.from(V.draw.case, 'hex'), p.seat, p.k, p.T, p.exclude ?? []).key, p.key); }
if (V.draw?.roll_rejoined_after_t) { const RJ = V.draw.roll_rejoined_after_t; for (const p of RJ.picks) cmp(`pick past entries rejoined after T (R4-02) seat ${p.seat} k ${p.k}`, B.pickEntry(RJ.entries, Buffer.from(V.draw.slot_hash, 'hex'), Buffer.from(V.draw.case, 'hex'), p.seat, p.k, p.T, p.exclude ?? []).key, p.key); }
res.ok = res.mismatches.length === 0;
fs.mkdirSync(path.join(FUZZ, 'results'), { recursive: true });
fs.writeFileSync(path.join(FUZZ, 'results', 'vectors-check.json'), JSON.stringify(res, null, 1));
console.log(`${res.comparisons} comparisons, ${res.mismatches.length} mismatches`);
for (const m of res.mismatches) console.log('MISMATCH', m.what, '· got', m.got, '· want', m.want);
for (const n of res.notes) console.log('note:', n);
process.exitCode = res.ok ? 0 : 1;
