import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IdlCoder } from '../lib/idl.mjs';
import { Indexer } from '../lib/indexer.mjs';
import { FakeChain, World, prng, keyFrom } from './sim.mjs';
import { stats, findingStatus } from '../lib/fold.mjs';
import { census } from '../lib/census.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('./fixtures/draft-idl.json', import.meta.url)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'finding-ix-'));

async function run(seed, n, { pageLimit = 7, polls = 5, form = 'mixed' } = {}) {
  const chain = new FakeChain(idl);
  const w = new World(chain, seed, { form });
  w.setup();
  const file = path.join(tmp(), 'state.json');
  const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, stateFile: file, pageLimit });
  // play in slices, polling in between (cursor, paging and restarts from the file)
  const r = prng(seed + 99);
  let left = n;
  let indexer = ix;
  for (let p = 0; p < polls; p++) {
    const k = p === polls - 1 ? left : r.int(left + 1);
    w.play(k); left -= k;
    await indexer.poll();
    if (r.chance(0.5)) indexer = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, stateFile: file, pageLimit }); // restart from disk
  }
  return { chain, w, ix: indexer, file };
}

function assertMatchesWorld({ w, ix, chain }) {
  const s = ix.state;
  const c = w.counters;
  assert.equal(s.chain_match, true, JSON.stringify(s.mismatches?.slice(0, 5)));
  assert.equal(BigInt(s.counters.cases), c.cases);
  assert.equal(BigInt(s.counters.seats_sealed_a), c.seats_sealed_a);
  assert.equal(BigInt(s.counters.seats_sealed_b), c.seats_sealed_b);
  assert.equal(BigInt(s.counters.seats_attested), c.seats_attested);
  assert.equal(BigInt(s.counters.lamports_to_clerks), c.lamports_to_clerks);
  assert.equal(BigInt(s.counters.reviews), c.reviews);
  assert.equal(BigInt(s.counters.overturned), c.overturned);
  assert.equal(BigInt(s.counters.cites), c.cites);
  assert.equal(BigInt(s.counters.cheats), c.cheats);
  assert.equal(s.counters.seats_void, w.expect.voids);
  assert.equal(s.counters.misses, w.expect.misses);
  assert.equal(BigInt(s.counters.refunded), w.expect.refunded);
  assert.equal(BigInt(s.counters.crank_paid), w.expect.crank);
  const st = stats(s);
  assert.equal(st.findings.final + st.findings.provisional, w.expect.final_or_prov);
  assert.equal(st.findings.overturned, w.expect.overturned);
  assert.equal(st.findings.no_finding, w.expect.no_finding);
  for (const [by, n] of Object.entries(w.expect.cites_by)) assert.equal(s.cites[by].cites, n);
  // text: from the ask instruction, or the Record account while it existed
  for (const x of w.cases) {
    const cs = s.cases[x.caseKey];
    assert.ok(cs, 'case indexed');
    if (cs.text) { assert.equal(cs.text.question, x.question); assert.deepEqual(cs.text.options, x.options); }
    else assert.ok(cs.closed && !x.viaIx, 'only a closed case asked without the instruction in view may lack its text');
  }
  // coverage: the compare really looked at these fields
  for (const k of ['config.cases', 'config.seats_sealed_a', 'config.lamports_to_clerks', 'config.cites', 'finding.option', 'finding.status', 'clerk.answered', 'clerk.cheats']) assert.ok(s.compared[k] > 0, `compared ${k}`);
}

test('randomized run: indexer state equals chain state (4 seeds × 120 cases, paging, restarts, both event forms)', async () => {
  for (const seed of [1, 2, 3, 4]) {
    const x = await run(seed, 120, { form: ['mixed', 'log', 'cpi', 'mixed'][seed - 1] });
    await x.ix.refresh({ all: true });
    assertMatchesWorld(x);
  }
});

test('a tampered account is caught and named', async () => {
  const x = await run(5, 40);
  const k = x.w.cases.find(c => x.ix.state.cases[c.caseKey].finding?.status === 'provisional' && !x.ix.state.cases[c.caseKey].closed).caseKey;
  const f = x.ix.state.cases[k].finding.finding;
  const acc = x.chain.coder.account('Finding', x.chain.accts.get(f).data);
  x.chain.setAccount(f, 'Finding', { ...acc, option: (acc.option + 1) % 6 });
  const cmp = await x.ix.refresh({ all: true });
  assert.equal(x.ix.state.chain_match, false);
  assert.ok(cmp.mismatches.some(m => m.where === `finding:${f}` && m.field === 'option'));
  // a counter off by one on Config
  const x2 = await run(6, 20);
  x2.w.counters.cites += 1n; x2.w.writeConfig();
  await x2.ix.refresh({ all: true });
  assert.ok(x2.ix.state.mismatches.some(m => m.where === 'config' && m.field === 'cites'));
});

test('failed and not-yet-visible transactions: skipped, and polling resumes at the invisible one', async () => {
  const chain = new FakeChain(idl);
  const w = new World(chain, 9);
  w.setup();
  w.play(3);
  chain.push([{ name: 'PausedSet', data: { flags: 1 } }], { failed: true });
  const hiddenSig = chain.push([{ name: 'PausedSet', data: { flags: 2 } }]);
  chain.hidden.add(hiddenSig);
  w.play(2);
  const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, pageLimit: 4 });
  await ix.poll({ compare: false });
  assert.equal(ix.state.counters.cases, 3, 'stops before the invisible transaction');
  assert.notEqual(ix.state.config.paused, 1, 'a failed transaction changes nothing');
  chain.hidden.clear();
  await ix.poll();
  assert.equal(ix.state.counters.cases, 5);
  const paused = ix.state.feed.filter(e => e.name === 'PausedSet').map(e => e.data.flags);
  assert.deepEqual(paused, [2], 'the failed one never, the late one once');
  assert.equal(ix.state.chain_match, true, JSON.stringify(ix.state.mismatches));
});

test('FF-19: a cite at top level is not a citing program; repeats count once per (program, case)', async () => {
  const chain = new FakeChain(idl);
  const w = new World(chain, 44);
  w.setup(); w.play(3);
  const c = w.cases[0].caseKey;
  const before = (await (async () => { const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address }); await ix.poll({ compare: false }); return ix.state; })());
  const by = keyFrom('signer-not-program');
  chain.push([{ name: 'Cited', data: { case: c, finding: c, by, cpi: false, status: 1 } }], { form: 'log' });
  const p = keyFrom('consumer-x');
  for (let i = 0; i < 3; i++) chain.push([{ name: 'Cited', data: { case: c, finding: c, by: p, cpi: true, status: 1 } }], { form: 'log', caller: p });
  const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address });
  await ix.poll({ compare: false });
  assert.equal(ix.state.cites[by], undefined);
  assert.equal(ix.state.counters.cites_top_level, 1);
  assert.equal(ix.state.cites[p].cites, 3);
  assert.equal(ix.state.counters.cites_distinct - (before.counters.cites_distinct || 0), 1);
});

test('finality by slot: provisional becomes final after final_after_slot unless a review is open', async () => {
  const x = await run(12, 60);
  const s = x.ix.state;
  const prov = Object.values(s.cases).filter(c => c.finding?.status === 'provisional');
  assert.ok(prov.length > 0);
  for (const c of prov) {
    const fa = Number(c.finding.final_after_slot);
    const open = c.review && !c.review.result;
    assert.equal(findingStatus(c, fa - 1), 'provisional');
    assert.equal(findingStatus(c, fa), open ? 'provisional' : 'final');
  }
});

test('census: pairs count only sealed seats; agreement and latency are consistent', async () => {
  const x = await run(21, 150);
  const s = x.ix.state;
  const cz = census(s);
  let sealedPairs = 0;
  for (const c of Object.values(s.cases)) for (const p of [c.seats, c.review?.seats || []]) { const k = p.filter(z => z.status === 'sealed').length; sealedPairs += (k * (k - 1)) / 2; }
  assert.equal(cz.pairs.reduce((a, p) => a + p.both, 0), sealedPairs);
  assert.equal(cz.version_pairs.reduce((a, p) => a + p.both, 0), sealedPairs);
  for (const p of cz.pairs) { assert.ok(p.agree <= p.both); assert.ok(p.a <= p.b); }
  assert.ok(Object.keys(cz.latency_by_provider).every(k => ['anthropic', 'openai', 'google', 'xai', 'openrouter'].includes(k)));
  for (const v of Object.values(cz.latency_by_provider)) assert.ok(v.p50 <= v.p90 && v.p50 >= 0);
  assert.equal(cz.no_finding_share, s.counters.no_finding / s.counters.tallied);
  const win = census(s, { from_slot: s.slot + 1 });
  assert.equal(win.window.seats, 0);
});

test('A2-13: the account registry lists what the program created, from events and instructions, no scans', async () => {
  const x = await run(17, 30);
  const { accounts } = await import('../lib/views.mjs');
  const rows = accounts(x.ix.state);
  const by = k => rows.filter(r => r.kind === k).map(r => r.address);
  for (const c of x.w.cases) { assert.ok(by('case').includes(c.caseKey)); }
  assert.equal(by('clerk').length, 7);
  assert.equal(by('bench').length, 3);
  assert.equal(by('config').length, 1);
  assert.ok(by('finding').length >= x.w.cases.length);
  // every listed clerk/finding/case address is one the fake chain holds (or a closed case)
  for (const a of [...by('clerk'), ...by('finding')]) assert.ok(x.chain.accts.has(a), a);
});
