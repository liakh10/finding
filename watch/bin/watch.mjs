#!/usr/bin/env node
/* finding watch
     hunt   --state <indexer state.json> --log <Apostille log dir|mirror URL> --rpc <url> [--prove --key <keypair.json>] [--once]
            [--include-errors]: the cherry-pick hunter; reports to watch/.data/hunt.json; --prove sends prove_cherry_pick
     rerun  --state <state.json> --notary <gateway base URL> --key <watcher pubkey or keypair> [--max 3] [--seed s]: the review
            watcher; reports to watch/.data/rerun.json (provider keys from env, never printed; spend under the ledger cap)
   Read-only unless --prove. Never touches ~/keys. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rpc } from '../../indexer/lib/rpc.mjs';
import { ReceiptIndex } from '../lib/receipts.mjs';
import { ApostilleReader } from '../lib/apostille-chain.mjs';
import { hunt, countedSeats } from '../lib/hunter.mjs';
import { rerun, clerkRunner, templatesByAddress } from '../lib/rerun.mjs';
import { jsonReplacer } from '../../indexer/lib/bytes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [cmd, ...args] = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); if (i < 0) return d; const v = args[i + 1]; return v === undefined || v.startsWith('--') ? true : v; };
const data = opt('data', path.join(here, '../.data'));
fs.mkdirSync(data, { recursive: true });
const write = (f, v) => { const p = path.join(data, f); fs.writeFileSync(`${p}.tmp`, JSON.stringify(v, jsonReplacer, 1)); fs.renameSync(`${p}.tmp`, p); };
const hexEv = e => ({ ...e, receipt: Buffer.from(e.receipt).toString('hex'), proof: e.proof.map(p => Buffer.from(p).toString('hex')), response: e.response ? Buffer.from(e.response).toString('base64') : undefined, epoch: e.epoch ? { ...e.epoch, signers_hash: Buffer.from(e.epoch.signers_hash).toString('hex'), path: e.epoch.path.map(p => Buffer.from(p).toString('hex')) } : null });
const readState = () => JSON.parse(fs.readFileSync(opt('state', path.join(here, '../../indexer/.data/state.json')), 'utf8'));
if (fs.existsSync(path.join(here, '../../../_x/flagship4/STOP'))) { console.error('STOP file present'); process.exit(1); }

if (cmd === 'hunt') {
  const rpc = new Rpc(opt('rpc', process.env.FINDING_RPC || 'http://127.0.0.1:34899'));
  const apIdl = JSON.parse(fs.readFileSync(path.join(here, '../../vendor/apostille/apostille.json'), 'utf8'));
  const snapFile = path.join(data, 'rings.json');
  let snaps = {}; try { snaps = JSON.parse(fs.readFileSync(snapFile, 'utf8')); } catch { /* fresh */ }
  const index = new ReceiptIndex({ store: opt('log', process.env.APOSTILLE_LOG || path.join(here, '../../../apostille/log/.data')), file: path.join(data, 'receipts.json'), log: m => console.log(m) });
  const doneFile = path.join(data, 'proven.json');
  let done = []; try { done = JSON.parse(fs.readFileSync(doneFile, 'utf8')); } catch { /* none */ }
  const prover = opt('prove', false) ? (await import('../lib/prove.mjs')) : null;
  for (;;) {
    const state = readState();
    const apostille = new ApostilleReader({ rpc, idl: apIdl, snapshots: snaps });
    const notaries = [...new Set(countedSeats(state).map(s => s.notary))];
    for (const n of notaries) await apostille.refresh(n).catch(e => console.error(`ring ${n}: ${e.message}`));
    await index.update(notaries);
    index.save();
    const r = await hunt({ state, index, apostille, store: index.store, includeErrors: !!opt('include-errors', false), done: new Set(done) });
    fs.writeFileSync(path.join(data, 'rings.json'), JSON.stringify(snaps));
    write('hunt.json', { at_slot: state.head_slot ?? state.slot, receipts: index.data.count, seats: countedSeats(state).length, found: r.found.map(f => ({ ...f, evidence: hexEv(f.evidence) })), redraws: r.redraws.map(d => ({ ...d, evidence: hexEv(d.evidence) })), pending: r.pending, skipped: r.skipped.slice(0, 200) });
    for (const d of r.redraws) console.log(`redraw: case ${d.case} seat ${d.seat}: another sealed answer ${d.notary}/${d.seq}/${d.index} (bytes not published)`);
    for (const f of r.found) {
      console.log(`cherry-pick (${f.kind}): case ${f.case} seat ${f.seat}: ${f.other.notary}/${f.other.seq}/${f.other.index}`);
      if (prover) {
        try { const sig = await prover.proveCherryPick({ rpcUrl: rpc.urls[0], keyFile: opt('key'), finding: f }); console.log(`proven: ${sig}`); done.push(f.id); fs.writeFileSync(doneFile, JSON.stringify(done)); }
        catch (e) { console.error(`prove ${f.id}: ${e.message}`); }
      }
    }
    if (opt('once', false)) break;
    await new Promise(res => setTimeout(res, Number(opt('interval', 5000))));
  }
} else if (cmd === 'rerun') {
  const state = readState();
  const { allTemplates } = await import('../../clerk/lib/templates.mjs');
  const { KeyVault } = await import('../../clerk/lib/vault.mjs');
  const programId = state.program_id;
  const templates = templatesByAddress(allTemplates(), programId);
  let watcherKey = opt('key');
  if (watcherKey && fs.existsSync(watcherKey)) {
    // a Solana keypair file: the public half is its last 32 bytes (the secret is never printed or kept)
    const raw = Uint8Array.from(JSON.parse(fs.readFileSync(watcherKey, 'utf8')));
    watcherKey = (await import('../../indexer/lib/bytes.mjs')).b58(raw.slice(32, 64));
    raw.fill(0);
  }
  if (!watcherKey) { console.error('--key <watcher pubkey or keypair file> is required (its derived salt keeps reruns apart from the clerks\' commits)'); process.exit(2); }
  const runner = await clerkRunner({ notaryBase: opt('notary', 'http://127.0.0.1:5951'), vault: KeyVault.fromEnv(), watcherKey });
  const r = await rerun({ state, runner, templates, max: Number(opt('max', 3)), seed: opt('seed', String(state.slot)), ledger: path.join(here, '../../../_x/flagship4/MODEL_LEDGER.tsv'), log: m => console.log(m) });
  write('rerun.json', { at_slot: state.head_slot ?? state.slot, ...r });
  for (const f of r.flags) console.log(`${f.level}: case ${f.case}: ${f.note}`);
  console.log(`reruns: ${r.runs.length}, flags: ${r.flags.length}`);
} else {
  console.error('usage: watch.mjs hunt|rerun [options] (see the header of bin/watch.mjs)');
  process.exit(2);
}
