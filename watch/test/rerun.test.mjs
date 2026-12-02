import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rerun, pickSample, spentToday, templatesByAddress, flags } from '../lib/rerun.mjs';
import { IdlCoder } from '../../indexer/lib/idl.mjs';
import { Indexer } from '../../indexer/lib/indexer.mjs';
import { FakeChain, World } from '../../indexer/test/sim.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('../../indexer/test/fixtures/draft-idl.json', import.meta.url)));

async function world() {
  const chain = new FakeChain(idl);
  const w = new World(chain, 77);
  w.setup(); w.play(40);
  const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address });
  await ix.poll();
  return ix.state;
}

test('sample: only provisional findings open to review, deterministic, capped', async () => {
  const s = await world();
  const a = pickSample(s, { max: 5, seed: 'x' }), b = pickSample(s, { max: 5, seed: 'x' });
  assert.deepEqual(a, b);
  assert.ok(a.length > 0 && a.length <= 5);
  for (const x of a) { const c = s.cases[x.case]; assert.equal(c.finding.status, 'provisional'); assert.ok(!c.review?.requested_slot); }
  assert.notDeepEqual(pickSample(s, { max: 5, seed: 'y' }).map(x => x.case + x.seat), a.map(x => x.case + x.seat));
});

test('rerun flags a case whose sampled majority differs from the finding; budget stops it', async () => {
  const s = await world();
  const sample = pickSample(s, { max: 6, seed: 'z' });
  const templates = new Map(sample.map(x => [x.template, { id: 't' }]));
  const target = sample[0].case;
  // the runner disagrees on every seat of one case, agrees elsewhere
  const runner = async ({ caseKey, code }) => { const x = sample.find(y => y.case === caseKey && y.code === code); const o = caseKey === target ? (x.finding + 1) % x.n_options : x.option; return { option: o, letter: String.fromCharCode(65 + o) }; };
  const r = await rerun({ state: s, runner, templates, max: 6, seed: 'z' });
  assert.equal(r.runs.length, sample.length);
  const f = r.flags.find(x => x.case === target);
  assert.equal(f.level, 'review');
  assert.ok(r.flags.every(x => x.case === target || x.level === 'note'));
  const ledger = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-')), 'L.tsv');
  fs.writeFileSync(ledger, `at\tbudget_agent\tlineup_agent\tmodel\tin\tout\tcached\tcache_write\tusd\trequest_id\tpurpose\n${new Date().toISOString()}\tfinding-verifier\t\tanthropic/claude-haiku-5-5\t1\t1\t0\t0\t2.5\t\tx\n${new Date().toISOString()}\tfinding-clerk\t\tm\t1\t1\t0\t0\t9\t\tx\n`);
  assert.equal(spentToday(ledger), 2.5);
  const r2 = await rerun({ state: s, runner, templates, max: 6, seed: 'z', ledger, budgetUsd: 2 });
  assert.equal(r2.runs.length, 0, 'over the daily cap: no call');
});

test('flags: a lone changed seat is a note, not a review', () => {
  const counted = { 0: 0, 1: 0, 2: 0 };
  const f = flags([{ case: 'c', seat: 0, rerun: 1, finding: 0, agree: false, counted }, { case: 'c', seat: 1, rerun: 0, finding: 0, agree: true, counted }]);
  assert.equal(f[0].level, 'note'); assert.deepEqual(f[0].changed, [0]);
  const g = flags([{ case: 'c', seat: 0, rerun: 1, finding: 0, agree: false, counted }, { case: 'c', seat: 1, rerun: 1, finding: 0, agree: false, counted }]);
  assert.equal(g[0].level, 'review'); assert.equal(g[0].would_find, 1);
  assert.equal(flags([{ case: 'c', seat: 0, rerun: 0, finding: 0, agree: true, counted }]).length, 0);
});

test('templates map to their on-chain address', () => {
  const dir = new URL('../../templates/', import.meta.url);
  const list = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !['specs.json', 'vectors.json'].includes(f)).map(f => JSON.parse(fs.readFileSync(new URL(f, dir))));
  const m = templatesByAddress(list, 'spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p');
  assert.equal(m.size, list.filter(t => t.template_hash).length);
});
