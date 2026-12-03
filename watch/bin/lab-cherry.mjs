#!/usr/bin/env node
/* Lab hook (site /lab, BOARD 2026-12-02): node watch/bin/lab-cherry.mjs <case>
   Folds the program's history (indexer, no scans), runs the cherry-pick hunter over the local Apostille log store for that case
   and proves what it finds on the LOCAL chain. Prints one JSON object as its last stdout line: {case, seat, kind, proven, sig?, why?}.
   Env: FOF_RPC (127.0.0.1 only), APOSTILLE_LOG (the gateway's data dir), FOF_PROVER_KEY (a keypair file; made under
   ~/.config/finding/lab-prover.json, chmod 600, when absent; never printed). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rpc } from '../../indexer/lib/rpc.mjs';
import { IdlCoder } from '../../indexer/lib/idl.mjs';
import { Indexer } from '../../indexer/lib/indexer.mjs';
import { ReceiptIndex } from '../lib/receipts.mjs';
import { ApostilleReader } from '../lib/apostille-chain.mjs';
import { hunt, countedSeats } from '../lib/hunter.mjs';
import { prover } from '../lib/prove.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const caseKey = process.argv[2];
const out = o => { console.log(JSON.stringify(o)); process.exit(o.error ? 1 : 0); };
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:34899';
if (!caseKey) out({ error: 'usage: lab-cherry.mjs <case>' });
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) out({ error: 'local validator only' });
const logDir = process.env.APOSTILLE_LOG;
if (!logDir) out({ error: 'APOSTILLE_LOG (the gateway data dir) is required' });
const findingIdl = JSON.parse(fs.readFileSync(path.join(repo, 'program/idl/finding.json'), 'utf8'));
const apostilleIdl = JSON.parse(fs.readFileSync(path.join(repo, 'vendor/apostille/apostille.json'), 'utf8'));
const rpc = new Rpc(RPC);
const ix = new Indexer({ rpc, coder: new IdlCoder(findingIdl), programId: findingIdl.address });
await ix.poll({ compare: false });
const state = { ...ix.state, cases: ix.state.cases[caseKey] ? { [caseKey]: ix.state.cases[caseKey] } : {} };
if (!countedSeats(state).length) out({ case: caseKey, seat: null, proven: false, why: 'no counted sealed seat on this case' });
const notaries = [...new Set(countedSeats(state).map(s => s.notary))];
const reader = new ApostilleReader({ rpc, idl: apostilleIdl });
for (const n of notaries) await reader.refresh(n);
const index = new ReceiptIndex({ store: logDir });
await index.update(notaries);
const r = await hunt({ state, index, apostille: reader, store: index.store });
const f = r.found[0];
if (!f) out({ case: caseKey, seat: null, proven: false, why: r.redraws.length ? 'a redraw without bytes (not provable)' : r.pending.length ? 'pending: batch not on chain yet' : 'no cherry-pick under this case', redraws: r.redraws.length });
const keyFile = process.env.FOF_PROVER_KEY || path.join(os.homedir(), '.config/finding/lab-prover.json');
const P = await prover({ rpcUrl: RPC, findingIdl, apostilleIdl });
if (!fs.existsSync(keyFile)) { fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(keyFile, JSON.stringify([...P.web3.Keypair.generate().secretKey]), { mode: 0o600 }); }
const signer = P.web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyFile, 'utf8'))));
if ((await P.fc.conn.getBalance(signer.publicKey)) < 50_000_000) { const s = await P.fc.conn.requestAirdrop(signer.publicKey, 1e9); await P.fc.conn.confirmTransaction(s, 'confirmed'); }
try { const sig = await P.prove(f, signer); out({ case: caseKey, seat: f.seat, kind: f.kind, proven: true, sig }); }
catch (e) { out({ case: caseKey, seat: f.seat, kind: f.kind, proven: false, why: String(e.message).slice(0, 200) }); }
