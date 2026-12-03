import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { IdlCoder } from '../lib/idl.mjs';
import { HANDLED } from '../lib/fold.mjs';

const real = new URL('../../program/idl/finding.json', import.meta.url);

test('the program IDL: every event decodes with our coder, the fold handles each one, the test fixture matches it', { skip: !fs.existsSync(real) }, t => {
  const idl = JSON.parse(fs.readFileSync(real, 'utf8'));
  const coder = new IdlCoder(idl);
  const draft = new IdlCoder(JSON.parse(fs.readFileSync(new URL('./fixtures/draft-idl.json', import.meta.url), 'utf8')));
  for (const e of idl.events) {
    assert.ok(HANDLED.includes(e.name), `fold handles ${e.name}`);
    const norm = f => JSON.stringify(f.map(x => [x.name, x.type]));
    assert.equal(norm(draft.eventFields(e.name)), norm(coder.eventFields(e.name)), `fixture fields of ${e.name} equal the IDL`);
    assert.deepEqual([...coder.events.keys()].includes(Buffer.from(e.discriminator).toString('hex')), true);
  }
  // events.rs ahead of the committed IDL is the program's work in progress: a diagnostic, not a failure
  const rs = new URL('../../program/programs/finding/src/events.rs', import.meta.url);
  if (fs.existsSync(rs)) {
    const src = fs.readFileSync(rs, 'utf8');
    for (const m of src.matchAll(/#\[event\]\s*pub struct (\w+)\s*\{([^}]*)\}/g)) {
      const names = [...m[2].matchAll(/pub (\w+):/g)].map(x => x[1]);
      const inIdl = coder.eventFields(m[1]).map(f => f.name);
      if (JSON.stringify(names) !== JSON.stringify(inIdl)) t.diagnostic(`events.rs ${m[1]} differs from the committed IDL: ${names.join(',')} vs ${inIdl.join(',')}`);
    }
  }
  for (const n of ['Config', 'Case', 'Finding', 'Clerk', 'Pool', 'Review']) assert.ok(coder.accounts.has(n), `IDL account ${n}`);
  for (const n of ['write_answer', 'write_record', 'post_sealed_answer', 'prove_cherry_pick']) assert.ok(coder.ix.has(n), `IDL instruction ${n}`);
});
