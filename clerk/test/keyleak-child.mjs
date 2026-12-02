// Child of keyleak.test.mjs: runs sealed seats with the key from the environment (masked in a KeyVault, the env variable deleted),
// against the notary in FOF_NOTARY_URL (a mock, or the local gateway with a real key), then writes a V8 heap snapshot and exits.
import v8 from 'node:v8';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { KeyVault } from '../lib/vault.mjs';
import { Journal } from '../lib/journal.mjs';
import { runSealedSeat } from '../lib/seat.mjs';
import { loadTemplate } from '../lib/templates.mjs';
import { promptBytes, seatSalt } from '../lib/case.mjs';

const dir = process.env.FOF_LEAK_DIR;
const vault = KeyVault.fromEnv(process.env);
if (process.env.ANTHROPIC_API_KEY) throw new Error('env key not deleted');
const ids = (process.env.FOF_LEAK_TEMPLATES || 'anthropic-messages-claude-haiku-5-5').split(',');
const ap = process.env.FOF_LEAK_AP === 'chain' ? new (await import('../lib/apostille.mjs')).ApostilleChain({ conn: new (await import('@solana/web3.js')).default.Connection(process.env.FOF_RPC, 'confirmed') })
  : { notary: async () => ({ batch_log: '11111111111111111111111111111111' }), ringEntry: async () => ({ root: Buffer.from(process.env.FOF_LEAK_ROOT, 'hex'), size: 1 }) };
const journal = new Journal(path.join(dir, 'journal'));
const results = [];
for (const id of ids) {
  const t = loadTemplate(id);
  const caseKey = crypto.randomBytes(32), clerk = crypto.randomBytes(32);
  const prompt = promptBytes({ caseKey, question: 'Is 17 a prime number?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Divisors of 17 checked: 1 and 17 only.' });
  const r = await runSealedSeat({ caseKey: caseKey.toString('hex'), seat: 0, template: t, prompt, salt: seatSalt({ domain: crypto.randomBytes(32), programId: crypto.randomBytes(32), caseKey, seat: 0, clerk, secret: crypto.randomBytes(32) }), nOptions: 3, notary: process.env.FOF_NOTARY_URL },
    { journal, vault, ap, log: m => console.log(m), post: async x => { console.log(`would post ${x.answer.letter} (${x.response.length} bytes)`); return 'local'; } });
  console.log(JSON.stringify({ id, state: r.state, letter: r.letter }));
  results.push(r.state);
}
await new Promise(r => setTimeout(r, 200));
const control = vault.providers().join(','); // a string the process does hold
console.log(`control ${control}`);
v8.writeHeapSnapshot(path.join(dir, 'clerk.heapsnapshot'));
fs.writeFileSync(path.join(dir, 'done.json'), JSON.stringify({ results }));
process.exit(0);
