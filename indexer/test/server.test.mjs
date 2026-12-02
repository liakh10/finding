import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IdlCoder } from '../lib/idl.mjs';
import { Indexer } from '../lib/indexer.mjs';
import { serve, route } from '../lib/server.mjs';
import { FakeChain, World } from './sim.mjs';

const idl = JSON.parse(fs.readFileSync(new URL('./fixtures/draft-idl.json', import.meta.url)));

test('/state/* serves every §8 view from the state file, read only', async () => {
  const chain = new FakeChain(idl);
  const w = new World(chain, 31);
  w.setup(); w.play(60);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'finding-srv-')), 'state.json');
  const ix = new Indexer({ rpc: chain, coder: new IdlCoder(idl), programId: idl.address, stateFile: file });
  await ix.poll();
  const srv = await serve({ file, port: 0 });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async p => { const r = await fetch(base + p); return [r.status, await r.json()]; };
  try {
    let [c, b] = await get('/state/health');
    assert.equal(c, 200); assert.equal(b.chain_match, true); assert.equal(b.program_id, idl.address);
    [c, b] = await get('/state/stats');
    assert.equal(b.cases, 60); assert.equal(typeof b.lamports_to_clerks, 'string'); assert.ok(b.findings.final + b.findings.provisional > 0);
    assert.equal(b.clerks_active, 7);
    [c, b] = await get('/state/cases?limit=10');
    assert.equal(b.rows.length, 10);
    assert.ok(b.rows[0].ask_slot >= b.rows[9].ask_slot);
    const withText = b.rows.find(r => r.question);
    assert.ok(withText.question.startsWith('Does record'));
    [c, b] = await get(`/state/cases?limit=10&before=${b.next_before}`);
    assert.equal(c, 200);
    const tallied = w.cases.find(x => x.final.status !== 4 && ix.state.cases[x.caseKey].text);
    [c, b] = await get(`/state/cases/${tallied.caseKey}`);
    assert.equal(c, 200); assert.equal(b.text.question, tallied.question); assert.ok(b.seats.length >= 3); assert.ok(b.events.length > 2);
    assert.ok(b.seats.some(s => s.model));
    [c, b] = await get(`/state/findings/${tallied.caseKey}`);
    assert.equal(c, 200); assert.equal(b.option, tallied.final.option); assert.equal(b.label, tallied.options[tallied.final.option]);
    for (const p of ['/state/clerks', '/state/templates', '/state/benches', '/state/cites']) { [c, b] = await get(p); assert.equal(c, 200); assert.ok(b.rows.length > 0, p); }
    [c, b] = await get('/state/census');
    assert.ok(b.pairs.length > 0); assert.ok(b.window.seats > 0);
    [c, b] = await get('/state/events?after=10&limit=5');
    assert.deepEqual(b.rows.map(e => e.n), [11, 12, 13, 14, 15]);
    [c, b] = await get('/state/cases/notakey');
    assert.equal(c, 404);
    const r = await fetch(base + '/state/stats', { method: 'POST' });
    assert.equal(r.status, 405);
  } finally { srv.close(); }
  assert.equal(route(null, 'GET', '/state/stats')[0], 503);
});
