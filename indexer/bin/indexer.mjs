#!/usr/bin/env node
/* finding indexer: node bin/indexer.mjs --rpc <url[,url]> --program <id> [--idl <path>] [--state <file>] [--serve [port]]
   [--once] [--interval <ms>] [--apostille-log <dir|url>]. Read-only: it never signs or sends. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rpc } from '../lib/rpc.mjs';
import { IdlCoder } from '../lib/idl.mjs';
import { Indexer } from '../lib/indexer.mjs';
import { serve } from '../lib/server.mjs';
import { nameVersions } from '../lib/versions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); if (i < 0) return d; const v = args[i + 1]; return v === undefined || v.startsWith('--') ? true : v; };
const idlPath = opt('idl', path.join(here, '../../program/idl/finding.json'));
if (!fs.existsSync(idlPath)) { console.error(`no IDL at ${idlPath} (the program commits it; pass --idl)`); process.exit(2); }
const idl = JSON.parse(fs.readFileSync(idlPath, 'utf8'));
const programId = opt('program', process.env.FINDING_PROGRAM || idl.address);
const rpc = new Rpc(opt('rpc', process.env.FINDING_RPC || 'http://127.0.0.1:34899'));
const stateFile = opt('state', path.join(here, '../.data/state.json'));
const ix = new Indexer({ rpc, coder: new IdlCoder(idl), programId, stateFile, log: m => console.log(m) });
const logSpec = opt('apostille-log', process.env.APOSTILLE_LOG || null);

if (opt('serve', false)) {
  const port = opt('serve') === true ? 5955 : Number(opt('serve'));
  await serve({ file: stateFile, port, log: m => console.error(m), huntFile: opt('hunt', path.join(here, '../../watch/.data/hunt.json')) });
  console.log(`/state/* on 127.0.0.1:${port}`);
}
const interval = Number(opt('interval', 2000));
for (;;) {
  try {
    const r = await ix.poll();
    if (logSpec) { await nameVersions(ix.state, logSpec).catch(e => console.error(`versions: ${e.message}`)); ix.save(); }
    if (r.chain_match === false) console.error(`chain mismatch: ${JSON.stringify(ix.state.mismatches.slice(0, 3))}`);
  } catch (e) { console.error(`poll: ${e.message}`); }
  if (opt('once', false)) break;
  await new Promise(r => setTimeout(r, interval));
}
