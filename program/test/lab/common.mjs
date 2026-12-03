// What the /lab hooks share (site's lab page runs them on the local stack; each prints ONE JSON object as its last stdout line).
// RPC: FINDING_RPC (default the clerk's local stack, http://127.0.0.1:32899). The lab key: ~/.config/finding/lab.json (made here on first
// use, chmod 600, never printed), funded by airdrop on a local chain only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { web3, makeFof, makeSender, loadKey, isLocal } from '../../ops.mjs';
export const RPC = process.env.FINDING_RPC || 'http://127.0.0.1:32899';
export const conn = new web3.Connection(RPC, 'confirmed');
export const out = o => { console.log(JSON.stringify(o)); process.exit(o.error ? 1 : 0); };
export async function labKey() {
  const f = path.join(os.homedir(), '.config', 'finding', 'lab.json');
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    spawnSync('solana-keygen', ['new', '--no-bip39-passphrase', '-s', '-o', f], { stdio: 'ignore' });
    fs.chmodSync(f, 0o600);
  }
  const kp = loadKey(f);
  if (isLocal(RPC) && (await conn.getBalance(kp.publicKey)) < 2e9) await conn.confirmTransaction(await conn.requestAirdrop(kp.publicKey, 10e9), 'confirmed');
  return kp;
}
export const client = kp => ({ fof: makeFof(conn, kp.publicKey), send: (ixs, label) => makeSender(conn, kp.publicKey, { local: isLocal(RPC), signer: kp, quiet: true })(ixs, label, { units: 1_400_000 }) });
export const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
