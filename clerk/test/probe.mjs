#!/usr/bin/env node
/* One sealed seat without the finding program: a case prompt → a real model call through the local Apostille gateway with the derived
   salt → the receipt batched and posted on the local Apostille program → `verify` simulated → every check the program will run
   (§5 steps 3–9) done off chain. Proves templates against live bytes. Spends one cheap call per template (budget guard in the gateway).
     source <run>/env && node test/probe.mjs [template-id ...]      prints one JSON line per template; exit 1 on any failure */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import web3 from '@solana/web3.js';
import { promptBytes, seatSalt, sha256 } from '../lib/case.mjs';
import { requestCommit, canonicalResponse, responseCommit, readAnswer, PROVIDER_KEY_ENV } from '../lib/template.mjs';
import { ApostilleChain, notaryCall, waitPosted } from '../lib/apostille.mjs';
import { loadTemplate } from '../lib/templates.mjs';
import { KeyVault } from '../lib/vault.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const NOTARY = process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5951';
const ids = process.argv.slice(2).filter(a => !a.startsWith('--'));
const want = ids.length ? ids : ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5'];
const conn = new web3.Connection(RPC, 'confirmed');
const ap = new ApostilleChain({ conn });
const payer = web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.FOF_CLERK_RUN, 'keys/ops.json'), 'utf8')))).publicKey;
const keyOf = t => process.env[PROVIDER_KEY_ENV[t.provider]] || (t.provider === 'anthropic' && fs.existsSync(`${process.env.HOME}/.config/anthropic/api_key`) ? fs.readFileSync(`${process.env.HOME}/.config/anthropic/api_key`, 'utf8').trim() : null);
const rec = {
  question: 'Did the bounty submission fix the bug described in the record?',
  options: ['Yes', 'No', 'Cannot be determined'],
  record: 'Issue #41: the Login button does nothing on Safari 19.\nSubmission: binds the click handler on pointerup instead of touchend.\nCI log: Safari 19 login test passed (3/3 runs); Chrome and Firefox passed.\nReporter: confirmed fixed on my Safari 19.',
};
let bad = 0;
for (const id of want) {
  const t = loadTemplate(id);
  const out = { template: id };
  try {
    const caseKey = crypto.randomBytes(32), clerk = crypto.randomBytes(32), seat = 0;
    const prompt = promptBytes({ caseKey, ...rec });
    const salt = seatSalt({ domain: crypto.randomBytes(32), programId: crypto.randomBytes(32), caseKey, seat, clerk, secret: crypto.randomBytes(32) });
    const rc = requestCommit(t, salt, prompt);
    const apiKey = keyOf(t);
    if (!apiKey) throw new Error(`no ${PROVIDER_KEY_ENV[t.provider]}`);
    const t0 = Date.now();
    const vault = new KeyVault(); vault.put(t.provider, Buffer.from(apiKey));
    const r = await notaryCall({ base: NOTARY, template: t, prompt, salt, vault });
    out.status = r.status; out.ms = Date.now() - t0; out.sealed = r.sealed; out.id = r.id;
    if (r.status !== 200) throw new Error(`status ${r.status}: ${r.bytes.toString('utf8').slice(0, 300)}`);
    if (r.requestCommit !== rc.toString('hex')) throw new Error(`request commit: gateway ${r.requestCommit}, ours ${rc.toString('hex')}`);
    const canon = canonicalResponse(r.status, r.bytes);
    if (responseCommit(salt, canon).toString('hex') !== r.responseCommit) throw new Error('response commit differs from the gateway header');
    const a = readAnswer(t, canon, rec.options.length);
    out.letter = a.letter; out.reasons = Buffer.from(JSON.parse(`"${a.reasons.toString('utf8')}"`)).toString('utf8').slice(0, 160); out.resp_bytes = canon.length;
    const p = await waitPosted({ base: NOTARY, id: r.id, ap, notaryKey: r.notary });
    out.batch = { seq: p.view.seq, index: p.view.index, size: p.view.proof.size };
    const { result: vr, cu } = await ap.simulateVerify(payer, { receipt: Buffer.from(p.view.receipt_hex, 'hex'), proof: p.view.proof.path.map(h => Buffer.from(h, 'hex')) }, await ap.verifyAccounts(r.notary));
    out.verify_cu = cu;
    const eq = (x, y, what) => { if (!Buffer.from(x).equals(Buffer.from(y))) throw new Error(`verify: ${what} differs`); };
    eq(vr.request_commit, rc, 'request_commit'); eq(vr.response_commit, responseCommit(salt, canon), 'response_commit');
    eq(vr.model_requested_hash, sha256(t.model), 'model_requested_hash');
    if (vr.provider_id !== t.provider_id || vr.endpoint_id !== t.endpoint_id) throw new Error('verify: provider/endpoint');
    if (vr.notary_faulted || (vr.flags & 32)) throw new Error('verify: faulted or upstream error');
    out.grade = vr.grade; out.ok = true;
    fs.mkdirSync(path.join(here, 'fixtures'), { recursive: true });
    fs.writeFileSync(path.join(here, 'fixtures', `live-${id}.json`), JSON.stringify({ about: 'a real call through the local Grade B gateway (clerk probe)', template: id, case_key: caseKey.toString('hex'), seat, clerk: clerk.toString('hex'), record: rec, salt: salt.toString('hex'), request_commit: rc.toString('hex'), canonical_response: canon.toString('utf8'), response_commit: responseCommit(salt, canon).toString('hex'), letter: a.letter, reasons_hash: a.reasonsHash.toString('hex'), receipt_hex: p.view.receipt_hex }, null, 1) + '\n');
  } catch (e) { out.ok = false; out.error = String(e.message).slice(0, 400); bad++; }
  console.log(JSON.stringify(out));
}
process.exit(bad ? 1 : 0);
