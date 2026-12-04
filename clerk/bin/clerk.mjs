#!/usr/bin/env node
// finding-clerk: answer seats of Finding of Fact cases with your own provider keys, sealed by an Apostille notary.
//   finding-clerk keygen                      make the clerk key (~/.config/finding/clerk.json, chmod 600; prints the public key only)
//   finding-clerk templates                   the templates this clerk can run
//   finding-clerk doctor                      checks: RPC, program, notary, Apostille registration, which provider keys are present
//   finding-clerk register --bond <lamports> --providers anthropic,openai [--region <n>]
//   finding-clerk run                         the daemon (health on 127.0.0.1:$FOF_HEALTH_PORT)
//   finding-clerk run --crank                 the daemon and the crank in one process
//   finding-clerk crank                       only the crank: the permissionless instructions that move cases along (assign, settle,
//                                             tally, callback, review tally, close); holds no provider key, never answers a seat
//   finding-clerk claim                       move earned seat fees to the clerk's owner
//   finding-clerk top-up --amount <lamports>  add to the clerk's bond
// Environment: FOF_RPC, FOF_WS_RPC, FOF_NOTARY_URL, FOF_APOSTILLE_TAB, FOF_KEYPAIR, FOF_DATA, FOF_HEALTH_PORT, FOF_MIN_SEAT_FEE (lamports),
// FOF_MAX_SEATS_PER_DAY (your own cap: each seat is a model bill), FOF_CRANK_KEYPAIR (default: the clerk key),
// FOF_CRANK_LOOKUP (address lookup tables to use for roll pages, comma-separated: the launch table; R5-04: the crank makes its own
// for the rest), FOF_CRANK_MAX_LAMPORTS_PER_DAY (the crank's transaction fee limit, default 10,000,000), FOF_CRANK_CLOSE=0 (leave close_case to
// others), and provider keys as
// ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / XAI_API_KEY / OPENROUTER_API_KEY (or <NAME>_FILE). Keys go only to the notary's
// pass-through (or the provider itself for attested seats); they are never logged, written or sent anywhere else.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import web3 from '@solana/web3.js';
import { KeyVault, scrub } from '../lib/vault.mjs';
import { Clerk } from '../lib/daemon.mjs';
import { Crank } from '../lib/crank.mjs';
import http from 'node:http';
import { allTemplates } from '../lib/templates.mjs';
import { PROVIDER_IDS } from '../lib/template.mjs';
import * as tx from '../lib/txs.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const env = process.env;
const RPC = opt('rpc', env.FOF_RPC || 'http://127.0.0.1:32899');
const NOTARY = opt('notary', env.FOF_NOTARY_URL || 'http://127.0.0.1:5951');
const KEYPAIR = opt('keypair', env.FOF_KEYPAIR || path.join(os.homedir(), '.config/finding/clerk.json'));
const DATA = opt('data', env.FOF_DATA || path.join(os.homedir(), '.finding-clerk'));
const out = o => console.log(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
const loadSigner = () => { if (!fs.existsSync(KEYPAIR)) throw new Error(`no clerk key at ${KEYPAIR}: run \`finding-clerk keygen\``); return web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, 'utf8')))); };
const isLocal = u => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(u);

function clerk(extra = {}) {
  const vault = KeyVault.fromEnv(env);
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  return new Clerk({ rpc: RPC, wsRpc: env.FOF_WS_RPC, signer: loadSigner(), vault, notary: NOTARY, tab: env.FOF_APOSTILLE_TAB, dataDir: DATA, healthPort: Number(env.FOF_HEALTH_PORT || 5952), healthHost: env.FOF_HEALTH_HOST,
    minSeatFee: env.FOF_MIN_SEAT_FEE ? BigInt(env.FOF_MIN_SEAT_FEE) : 0n, maxSeatsPerDay: Number(env.FOF_MAX_SEATS_PER_DAY || 0), ...extra });
}

function crank() {
  const kf = env.FOF_CRANK_KEYPAIR || KEYPAIR;
  if (!fs.existsSync(kf)) throw new Error(`no crank key at ${kf}: run \`finding-clerk keygen\` or set FOF_CRANK_KEYPAIR`);
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  return new Crank({ rpc: RPC, wsRpc: env.FOF_WS_RPC, signer: web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(kf, 'utf8')))), dataDir: DATA,
    maxLamportsPerDay: Number(env.FOF_CRANK_MAX_LAMPORTS_PER_DAY || 10_000_000), closeCases: env.FOF_CRANK_CLOSE !== '0',
    lookupTables: (env.FOF_CRANK_LOOKUP || '').split(',').filter(Boolean) });
}

try {
  if (cmd === 'keygen') {
    if (fs.existsSync(KEYPAIR)) { out({ exists: KEYPAIR, clerk: loadSigner().publicKey.toBase58() }); process.exit(0); }
    fs.mkdirSync(path.dirname(KEYPAIR), { recursive: true, mode: 0o700 });
    const kp = web3.Keypair.generate();
    fs.writeFileSync(KEYPAIR, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
    out({ written: KEYPAIR, clerk: kp.publicKey.toBase58() });
  } else if (cmd === 'templates') {
    out(allTemplates().map(t => ({ id: t.id, status: t.status, provider: t.provider, endpoint: t.endpoint, model: t.model, route: t.route, template_hash: t.template_hash })));
  } else if (cmd === 'doctor') {
    const c = clerk({ healthPort: 0 });
    const r = { rpc: RPC, notary: NOTARY, clerk: c.me.toBase58(), providers_with_keys: c.o.vault.providers() };
    r.slot = await c.conn.getSlot().catch(e => `error: ${e.message}`);
    r.finding_program = (await c.conn.getAccountInfo(c.fc.program))?.executable ? c.fc.program.toBase58() : 'not deployed on this RPC';
    const h = await fetch(NOTARY.replace(/\/$/, '') + '/healthz').then(x => x.json()).catch(e => ({ error: e.message }));
    r.notary_health = { notary: h.notary, grade: h.grade, slot: h.slot, error: h.error };
    if (h.notary) { const n = await c.ap.notary(h.notary).catch(() => null); r.notary_on_chain = n ? { status: n.status, grade: n.grade } : 'not registered on this cluster'; }
    r.clerk_account = await c.fc.readClerk(c.me).catch(() => null);
    r.balance = await c.conn.getBalance(c.me);
    out(r);
  } else if (cmd === 'register') {
    const providers = (opt('providers', '') || '').split(',').filter(Boolean);
    const ids = providers.map(p => { if (!PROVIDER_IDS[p]) throw new Error(`unknown provider ${p}`); return PROVIDER_IDS[p]; });
    const c = clerk({ healthPort: 0 });
    out({ sigs: await tx.register(c, { bond: opt('bond'), providers: ids, owner: opt('owner', c.me.toBase58()), region: Number(opt('region', 0)) }), clerk: c.me.toBase58(), providers: ids });
  } else if (cmd === 'crank') {
    const k = crank();
    const port = Number(env.FOF_HEALTH_PORT || 5952);
    const health = port ? http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(k.status())); }).listen(port, env.FOF_HEALTH_HOST || '127.0.0.1') : null;
    await k.start();
    console.error(`[crank] ${k.me.toBase58()} on ${RPC}; fee limit ${k.o.maxLamportsPerDay} lamports a day${port ? `; health http://127.0.0.1:${port}` : ''}`);
    const stop = async () => { health?.close(); await k.stop(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } else if (cmd === 'top-up') {
    out({ sig: await tx.topUpBond(clerk({ healthPort: 0 }), { amount: opt('amount') }) });
  } else if (cmd === 'claim') {
    out({ sig: await tx.claim(clerk({ healthPort: 0 })) });
  } else if (cmd === 'run') {
    const c = clerk();
    if (!c.o.vault.providers().length) throw new Error('no provider key in the environment (ANTHROPIC_API_KEY, OPENAI_API_KEY, ...)');
    if (!isLocal(RPC)) console.error('[clerk] note: a non-local RPC; this daemon sends transactions from the clerk key');
    const k = argv.includes('--crank') ? crank() : null;
    if (k) { const st = c.status.bind(c); c.status = () => ({ ...st(), crank: k.status() }); }
    await c.start();
    if (k) await k.start();
    console.error(`[clerk] ${c.me.toBase58()} serving ${c.o.vault.providers().join(', ')} through ${NOTARY}${k ? `; crank ${k.me.toBase58()}` : ''}; health http://127.0.0.1:${c.o.healthPort}`);
    const stop = async () => { await k?.stop(); await c.stop(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } else {
    console.error('usage: finding-clerk keygen | templates | doctor | register --bond <lamports> --providers a,b | run [--crank] | crank | claim | top-up --amount <lamports>');
    process.exit(2);
  }
} catch (e) { console.error(`[clerk] ${scrub(e.message)}`); process.exit(1); }
