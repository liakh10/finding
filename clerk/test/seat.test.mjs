// The sealed-seat worker against a mock notary (no chain, no money): the FF-03 retry policy, the journal, refusals, mismatches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runSealedSeat, MAX_CALLS } from '../lib/seat.mjs';
import { Journal } from '../lib/journal.mjs';
import { KeyVault } from '../lib/vault.mjs';
import { loadTemplate } from '../lib/templates.mjs';
import { promptBytes, seatSalt } from '../lib/case.mjs';
import { requestCommit, canonicalResponse, responseCommit } from '../lib/template.mjs';

const t = loadTemplate('anthropic-messages-claude-haiku-5-5');
const caseKey = crypto.randomBytes(32), clerk = crypto.randomBytes(32);
const rec = { question: 'Is 17 prime?', options: ['Yes', 'No', 'Undeterminable from the record'], record: '' };
const prompt = promptBytes({ caseKey, ...rec });
const salt = seatSalt({ domain: crypto.randomBytes(32), programId: crypto.randomBytes(32), caseKey, seat: 0, clerk, secret: crypto.randomBytes(32) });
const ROOT = crypto.randomBytes(32);
const answer = txt => ({ model: 'claude-haiku-5-5', id: 'msg_' + crypto.randomBytes(6).toString('hex'), type: 'message', role: 'assistant', content: [{ type: 'text', text: txt }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });

async function mockNotary(script) {
  const receipts = new Map();
  const seen = [];
  let n = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET') {
      const id = req.url.split('/').pop();
      const r = receipts.get(id);
      if (!r) { res.writeHead(404); return res.end('{}'); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ id, status: 'closed', seq: '7', index: 0, receipt_hex: '01ab', receipt: { flags: r.flags }, head: { root: ROOT.toString('hex') }, proof: { index: 0, size: 1, path: [] } }));
    }
    let body = ''; for await (const c of req) body += c;
    seen.push({ headers: req.headers, body });
    const step = script[n++] || 'ok:A';
    const id = crypto.randomBytes(16).toString('hex').slice(0, 22);
    if (step === 'refuse429') { res.writeHead(429, { 'apostille-error': 'too_many', 'apostille-sealed': 'no' }); return res.end('{}'); }
    const status = step === 'error529' ? 529 : 200;
    const bodyOut = step === 'error529' ? { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } } : step === 'unreadable' ? answer('Sure! The answer is A.') : answer(`{"finding":"${step.split(':')[1] || 'A'}","reasons":"17 has no divisors but 1 and itself."}`);
    const bytes = Buffer.from(JSON.stringify(bodyOut));
    receipts.set(id, { flags: status === 200 ? 2 : 34 });
    if (step === 'drop') { res.writeHead(200, { 'apostille-id': id, 'apostille-sealed': 'yes' }); res.write(bytes.subarray(0, 5)); return res.destroy(); }
    if (step === 'dropnoid') return res.destroy();
    res.writeHead(status, { 'content-type': 'application/json', 'apostille-id': id, 'apostille-sealed': 'yes', 'apostille-notary': 'NotaryKey1111111111111111111111111111111111', 'apostille-request-commit': step === 'badcommit' ? '00'.repeat(32) : requestCommit(t, salt, prompt).toString('hex'), 'apostille-response-commit': responseCommit(salt, canonicalResponse(status, bytes)).toString('hex') });
    res.end(bytes);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise(r => srv.close(r)) };
}
const ap = { notary: async () => ({ batch_log: '11111111111111111111111111111111' }), ringEntry: async () => ({ root: ROOT, size: 1 }) };
const KEY = 'sk-ant-test-' + crypto.randomBytes(20).toString('hex');
function ctx(posts) {
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from(KEY));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-seat-'));
  return { journal: new Journal(dir), vault, ap, post: async x => { posts.push(x); return 'sig' + posts.length; }, reveal: async () => 'reveal-sig', dir };
}
const seat = url => ({ caseKey: 'Case1', seat: 0, template: t, prompt, salt, nOptions: 3, notary: url });

test('readable first answer: posted once, key sent only as x-api-key, salt as Apostille-Salt', async () => {
  const m = await mockNotary(['ok:B']); const posts = []; const c = ctx(posts);
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'posted'); assert.equal(r.letter, 'B'); assert.equal(posts.length, 1); assert.equal(m.seen.length, 1);
  assert.equal(m.seen[0].headers['x-api-key'], KEY); assert.equal(m.seen[0].headers['apostille-salt'], salt.toString('hex'));
  assert.equal(m.seen[0].headers['apostille-publish'], undefined);
  assert.equal(JSON.parse(m.seen[0].body).stream, undefined);
  // run again: the journal says done, no second call
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'done'); assert.equal(m.seen.length, 1);
  assert.ok(!fs.readFileSync(c.journal.file('Case1', 0), 'utf8').includes(KEY));
  await m.close();
});

test('sealed upstream error then success: retry allowed, the success is posted', async () => {
  const m = await mockNotary(['error529', 'ok:A']); const posts = []; const c = ctx(posts);
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'posted'); assert.equal(m.seen.length, 2); assert.equal(posts.length, 1);
  await m.close();
});

test('a sealed 200 the program cannot read is never retried (A2-08): one call, the seat is given up, also after a restart', async () => {
  const m = await mockNotary(['unreadable', 'ok:A']); const posts = []; const c = ctx(posts);
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'gave_up'); assert.equal(r.why, 'unreadable'); assert.equal(m.seen.length, 1); assert.equal(posts.length, 0);
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'gave_up'); assert.equal(m.seen.length, 1, 'the journal forbids a second call');
  await m.close();
});

test('sealed upstream errors are retried at most MAX_CALLS times, then the seat is given up', async () => {
  const m = await mockNotary(['error529', 'error529', 'error529', 'ok:A']); const posts = []; const c = ctx(posts); c.retryMs = 5;
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'gave_up'); assert.equal(m.seen.length, MAX_CALLS); assert.equal(posts.length, 0);
  await m.close();
});

test('an answer lost after the receipt id arrived: looked up, never called again (FF-03)', async () => {
  const m = await mockNotary(['drop', 'ok:A']); const posts = []; const c = ctx(posts);
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'gave_up'); assert.equal(m.seen.length, 1); assert.equal(posts.length, 0);
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'gave_up'); assert.equal(m.seen.length, 1);
  await m.close();
});

test('a call that failed with no receipt id: given up (cannot know whether it was sealed)', async () => {
  const m = await mockNotary(['dropnoid', 'ok:A']); const posts = []; const c = ctx(posts);
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'gave_up'); assert.equal(m.seen.length, 1);
  await m.close();
});

test('a crash between the journalled call and its answer: lookup by id decides (sealed answer → give up)', async () => {
  const m = await mockNotary(['ok:A']); const posts = []; const c = ctx(posts);
  // simulate: the call reached the notary (id known from headers) but the process died before the answer was journalled
  const r0 = await fetch(m.url + t.route, { method: 'POST', body: '{}' }); const id = r0.headers.get('apostille-id'); await r0.arrayBuffer();
  c.journal.append('Case1', 0, { kind: 'call', call: 1, notary: m.url });
  c.journal.append('Case1', 0, { kind: 'call_id', call: 1, id });
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'gave_up');
  assert.equal(m.seen.length, 1, 'no new call');
  await m.close();
});

test('a notary refusal before sealing (429) is retried; a request commit mismatch gives the seat up', async () => {
  let m = await mockNotary(['refuse429', 'ok:C']); let posts = []; let c = ctx(posts);
  let r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'posted'); assert.equal(r.letter, 'C'); await m.close();
  m = await mockNotary(['badcommit']); posts = []; c = ctx(posts);
  r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'gave_up'); assert.equal(posts.length, 0); await m.close();
});

test('salt v2: take_seat goes on chain once, before the first call; a refused take gives the seat up without a call', async () => {
  let m = await mockNotary(['error529', 'ok:A']); const posts = []; let c = ctx(posts); c.retryMs = 5;
  const takes = [];
  c.take = async h => { takes.push({ h: h.toString('hex'), calls: m.seen.length }); return 'take-sig'; };
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'posted'); assert.equal(takes.length, 1); assert.equal(takes[0].calls, 0, 'take before any call');
  assert.equal(takes[0].h, crypto.createHash('sha256').update(salt).digest('hex'));
  await m.close();
  m = await mockNotary(['ok:A']); c = ctx([]);
  c.take = async () => { throw new Error('NotYourPhase'); };
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'gave_up'); assert.equal(m.seen.length, 0);
  await m.close();
});

test('R3-01 (802cd81): a sealed unreadable 200 is released without a receipt, never called again', async () => {
  const m = await mockNotary(['unreadable', 'ok:A']); const posts = []; const c = ctx(posts);
  let releases = 0; c.release = async () => { releases++; return 'release-sig'; };
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'released'); assert.equal(releases, 1);
  assert.equal(m.seen.length, 1); assert.equal(posts.length, 0);
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'done'); assert.equal(m.seen.length, 1);
  // without a release instruction (an older program) the seat is left
  const m2 = await mockNotary(['unreadable']); const c2 = ctx([]);
  const r2 = await runSealedSeat(seat(m2.url), c2);
  assert.equal(r2.state, 'gave_up'); assert.equal(r2.why, 'unreadable'); assert.equal(m2.seen.length, 1);
  await m.close(); await m2.close();
});

test('R3-04: three sealed upstream errors (all bit5) → release_seat without a receipt; a failed release leaves the seat', async () => {
  const m = await mockNotary(['error529', 'error529', 'error529']); const c = ctx([]); c.retryMs = 5;
  let releases = 0; c.release = async () => { releases++; return 'release-sig'; };
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'released'); assert.equal(releases, 1); assert.equal(m.seen.length, MAX_CALLS);
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'done', 'a released seat is finished for this clerk');
  const m2 = await mockNotary(['error529', 'error529', 'error529']); const c2 = ctx([]); c2.retryMs = 5;
  c2.release = async () => { throw new Error('SeatState'); };
  assert.equal((await runSealedSeat(seat(m2.url), c2)).state, 'gave_up'); assert.equal(m2.seen.length, MAX_CALLS);
  await m.close(); await m2.close();
});

test('R3-04: refused before sealing → release; a lost answer (unknown outcome) → no release', async () => {
  const m = await mockNotary(['refuse429', 'refuse429', 'refuse429']); const c = ctx([]); c.retryMs = 5;
  let releases = 0; c.release = async () => { releases++; return 'r'; };
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'released'); assert.equal(releases, 1);
  // a sealed answer lost on the way back (receipt id known, outcome unknown to the clerk): no release, the seat is left
  const m2 = await mockNotary(['drop']); const c2 = ctx([]); c2.retryMs = 5;
  let rel2 = 0; c2.release = async () => { rel2++; return 'r'; };
  assert.equal((await runSealedSeat(seat(m2.url), c2)).state, 'gave_up'); assert.equal(rel2, 0); assert.equal(m2.seen.length, 1);
  await m.close(); await m2.close();
});

test('R4-04: release_seat at once (step 1), then reveal_release from the release slot + EVIDENCE_GAP; a TooEarly refusal is retried', async () => {
  const m = await mockNotary(['unreadable']); const c = ctx([]); c.retryMs = 5;
  let chain = 1000n; const waits = []; const steps = [];
  c.evidenceGap = 64;
  c.take = async () => ({ sig: 'take', slot: 1000n });
  c.waitSlot = async s => { waits.push(s); if (chain < s) chain = s; };
  c.slotNow = async () => chain;
  c.release = async () => { steps.push(['release', chain]); return 'release-sig'; };
  let tooEarly = 1;
  c.reveal = async () => { steps.push(['reveal', chain]); if (tooEarly-- > 0) throw Object.assign(new Error('TooEarly: reveal_release'), { code: 'TooEarly' }); return 'reveal-sig'; };
  const r = await runSealedSeat(seat(m.url), c);
  assert.equal(r.state, 'released'); assert.equal(r.reveal, 'reveal-sig');
  assert.deepEqual(steps[0], ['release', 1000n], 'no wait before the release (FF-39 floor gone)');
  assert.ok(waits.includes(1065n), `waited for slot 1065 before the reveal, saw ${waits}`);
  assert.equal(steps.filter(x => x[0] === 'reveal').length, 2, 'one TooEarly refusal, then the reveal');
  assert.ok(steps.filter(x => x[0] === 'reveal').every(x => x[1] >= 1065n), 'no reveal before the release slot + 65');
  const j = c.journal.read('Case1', 0);
  assert.ok(j.findIndex(e => e.kind === 'released') < j.findIndex(e => e.kind === 'reveal_wait') && j.findIndex(e => e.kind === 'reveal_wait') < j.findIndex(e => e.kind === 'release_revealed'));
  assert.equal(m.seen.length, 1, 'still one model call');
  assert.equal((await runSealedSeat(seat(m.url), c)).state, 'done', 'released and revealed: finished');
  await m.close();
});

test('R4-04: a crash between the release and the reveal: the next run only reveals (no call, no second release)', async () => {
  const m = await mockNotary(['unreadable']); const c = ctx([]); c.retryMs = 5;
  let releases = 0, reveals = 0;
  c.release = async () => { releases++; return 'release-sig'; };
  c.reveal = async () => { reveals++; if (reveals === 1) throw new Error('fetch failed'); return 'reveal-sig'; };
  const r1 = await runSealedSeat(seat(m.url), c);
  assert.equal(r1.state, 'released'); assert.equal(r1.revealed, false);
  assert.equal(c.journal.next('Case1', 0).action, 'reveal');
  const r2 = await runSealedSeat(seat(m.url), c);
  assert.equal(r2.state, 'released'); assert.equal(r2.reveal, 'reveal-sig');
  assert.equal(releases, 1); assert.equal(reveals, 2); assert.equal(m.seen.length, 1);
  assert.equal(c.journal.next('Case1', 0).action, 'done');
  // the window passed (WindowOver): recorded, never tried again
  const m2 = await mockNotary(['unreadable']); const c2 = ctx([]); c2.retryMs = 5;
  c2.release = async () => 'r'; c2.reveal = async () => { throw Object.assign(new Error('WindowOver'), { code: 'WindowOver' }); };
  assert.equal((await runSealedSeat(seat(m2.url), c2)).revealed, false);
  assert.equal(c2.journal.next('Case1', 0).action, 'done');
  await m.close(); await m2.close();
});
