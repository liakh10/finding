#!/usr/bin/env node
/* Attested fallback on the clerk's local stack (the site's /lab hook; LOCAL ONLY). Prints ONE JSON object as its last stdout line:
   {ok, case, finding, option, status, grade, label, seats, error?}. Uses an attested bench (one seat, mode attested), two lab clerks
   with the attested bond, and two clerk DAEMONS. Each daemon calls Claude Haiku 5.5 straight at the provider (no notary, so the seat is
   labelled attested), commits sha256(case, seat, clerk, option, reasons_hash, nonce), and reveals once both have committed. The
   cranker then settles the seat and tallies. Makes two real Haiku calls; each is booked in _x/flagship4/MODEL_LEDGER.tsv after the
   agent's daily cap is checked. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Court, sleep } from '../e2e/court.mjs';
import { Clerk } from '../../lib/daemon.mjs';
import { KeyVault } from '../../lib/vault.mjs';
import * as tx from '../../lib/txs.mjs';

const run = process.env.FOF_CLERK_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-clerk/run';
const RPC = process.env.FOF_RPC || 'http://127.0.0.1:32899';
const LEDGER = process.env.FOF_LEDGER || '/Users/artem/Desktop/sol/_x/flagship4/MODEL_LEDGER.tsv';
const AGENT = 'finding-clerk', CAP = Number(process.env.FOF_BUDGET_USD || 2), PRICE = { in: 0.10, out: 0.50 }; // Haiku 5.5, USD per 1M tokens
const out = o => { console.log(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v))); process.exit(o.ok ? 0 : 1); };
function spentToday() {
  const day = new Date().toISOString().slice(0, 10);
  let s = 0;
  try { for (const l of fs.readFileSync(LEDGER, 'utf8').split('\n')) { const f = l.split('\t'); if (f[0]?.startsWith(day) && f[1] === AGENT) s += Number(f[8]) || 0; } } catch { /* no ledger yet */ }
  return s;
}
const book = (t, u) => fs.appendFileSync(LEDGER, [new Date().toISOString(), AGENT, '', `anthropic/${t.model}`, u.input_tokens || 0, u.output_tokens || 0, 0, 0,
  (((u.input_tokens || 0) * PRICE.in + (u.output_tokens || 0) * PRICE.out) / 1e6).toFixed(6), '', 'finding clerk lab: attested seat (direct provider call)'].join('\t') + '\n');

const court = new Court({ run, rpc: RPC });
const daemons = [];
try {
  if (spentToday() + 0.002 > CAP) throw new Error(`budget: $${spentToday().toFixed(4)} spent today by ${AGENT}, cap $${CAP}`);
  await court.setup();
  await court.setup({ templates: ['anthropic-messages-claude-haiku-5-5'], benchId: 2, mode: 2, minSeats: 1, name: 'Lab Attested Bench' });
  // only the two attested lab clerks stay on the provider roll
  for (const f of fs.readdirSync(path.join(run, 'keys')).filter(x => /^(clerk|cheater-\d+)\.json$/.test(x))) await court.leaveRoll(court.key(f.replace('.json', ''))).catch(() => {});
  const key = fs.readFileSync(path.join(os.homedir(), '.config/anthropic/api_key'), 'utf8').trim();
  const wanted = new Set(); // the daemons answer only the case whose attested pair is exactly these two lab clerks
  const clerks = [];
  for (const name of ['att1', 'att2']) {
    const kp = court.key(name);
    await court.fund(kp, 20);
    const vault = new KeyVault();
    vault.put('anthropic', Buffer.from(key));
    const d = new Clerk({ rpc: RPC, signer: kp, vault, notary: 'http://127.0.0.1:5951', dataDir: path.join(run, `att-data-${name}-${Date.now()}`), healthPort: 0, pollMs: 800, lateTake: 24, onUsage: book, caseFilter: k => wanted.has(k), log: () => {} });
    await tx.register(d, { bond: 600_000_000n, providers: [1] });
    await d.start();
    daemons.push(d); clerks.push(kp.publicKey.toBase58());
  }
  const asker = court.key('asker'), cranker = court.key('cranker');
  await court.fund(asker); await court.fund(cranker);
  let a = null;
  for (let attempt = 0; attempt < 40 && !a; attempt++) {
    const x = await court.ask({ asker, nonce: BigInt(Date.now()), question: 'Does the record say the shipment arrived before the deadline?', options: ['Yes', 'No', 'Undeterminable from the record'],
      record: 'Contract: delivery due by the end of day 10.\nCarrier log: delivered on day 8, signed by the receiving clerk.' });
    await court.assign(x.case, cranker);
    const drawn = (await court.fc.readCase(x.case)).seats[0].drawn.slice(0, 2).map(String).sort();
    if (JSON.stringify(drawn) === JSON.stringify([...clerks].sort())) a = x;
  }
  if (!a) throw new Error('the attested pair was never the two lab clerks (other clerks stay on the roll)');
  wanted.add(a.case.toBase58());
  for (const d of daemons) d.enqueue(a.case.toBase58(), 0, 'attested');
  let st;
  for (let i = 0; i < 300; i++) {
    st = (await court.fc.readCase(a.case)).seats[0];
    if (st.n_commits >= 2 && st.reveals.slice(0, st.n_commits).every(r => r !== 255)) break;
    await sleep(1000);
  }
  await court.settleAttested(a.case, 0, cranker);
  await court.tally(a.case, cranker);
  const f = await court.finding(a.case);
  const c = await court.fc.readCase(a.case);
  out({ ok: f.option !== 255 && f.grade === 0, case: a.case.toBase58(), finding: court.fc.findingPda(a.case).toBase58(), option: f.option === 255 ? null : 'ABCDEF'[f.option], status: f.status, grade: f.grade, label: 'attested',
    seats: c.seats.map(s => ({ status: s.status, option: s.option, committers: s.committers.slice(0, s.n_commits).map(String), reveals: s.reveals.slice(0, s.n_commits) })) });
} catch (e) {
  out({ ok: false, error: String(e.message).slice(0, 600), logs: (e.logs || []).slice(-6) });
} finally {
  for (const d of daemons) await d.stop().catch(() => {});
}
