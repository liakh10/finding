#!/usr/bin/env node
/* Lists every account the finding program created, from the indexer's state (events + instruction data; no getProgramAccounts),
   for the wind-down (A2-13). JSON on stdout: [{kind, address, ..., exists?, lamports?}].
     node indexer/bin/accounts.mjs [--state <file>] [--kind case] [--check --rpc <url>]   (--check reads them by address) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accounts } from '../lib/views.mjs';
import { Rpc } from '../lib/rpc.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true; };
const state = JSON.parse(fs.readFileSync(opt('state', path.join(here, '../.data/state.json')), 'utf8'));
let rows = accounts(state, { kind: opt('kind', undefined) === true ? undefined : opt('kind', undefined) });
if (opt('check', false)) {
  const rpc = new Rpc(opt('rpc', process.env.FINDING_RPC || 'http://127.0.0.1:34899'));
  const infos = await rpc.accounts(rows.map(r => r.address));
  rows = rows.map((r, i) => ({ ...r, exists: !!infos[i] && infos[i].owner === state.program_id, lamports: infos[i]?.lamports ?? 0 }));
}
console.log(JSON.stringify(rows, null, 1));
