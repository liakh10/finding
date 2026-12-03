// Later phases (FF-07): the draw equals the program's vectors, and the daemon picks a seat up when a later phase names this clerk
// (and only then). Accounts are built from the IDL and served by a mock RPC; no chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import web3 from '@solana/web3.js';
import { draw, phaseOf } from '../lib/draw.mjs';
import { loadFindingIdl, FindingChain } from '../lib/finding.mjs';
import { IdlCoder } from '../lib/idl.mjs';
import { Clerk } from '../lib/daemon.mjs';
import { KeyVault } from '../lib/vault.mjs';

const idl = loadFindingIdl();
const coder = new IdlCoder(idl);
const types = new Map(idl.types.map(t => [t.name, t]));
const ZERO_KEY = web3.PublicKey.default.toBase58();
/** a zero value of any IDL type */
function zero(t) {
  if (typeof t === 'string') return t === 'pubkey' ? ZERO_KEY : t === 'bool' ? false : t === 'bytes' ? new Uint8Array(0) : t === 'string' ? '' : /64|128/.test(t) ? 0n : 0;
  if (t.vec) return [];
  if (t.option) return null;
  if (t.array) return t.array[0] === 'u8' ? new Uint8Array(t.array[1]) : Array.from({ length: t.array[1] }, () => zero(t.array[0]));
  const d = types.get(t.defined.name).type;
  return d.kind === 'struct' ? Object.fromEntries((d.fields || []).map(f => [f.name, zero(f.type)])) : 0;
}
const account = (name, v) => Buffer.concat([Buffer.from(idl.accounts.find(a => a.name === name).discriminator), Buffer.from(coder.encode({ defined: { name } }, v))]);
function rollPage(provider, keys) {
  const b = Buffer.alloc(8 + 24 + 32 * 256);
  Buffer.from(idl.accounts.find(a => a.name === 'RollPage').discriminator).copy(b, 0);
  b.writeUInt16LE(provider, 8); b.writeUInt32LE(keys.length, 12); b.writeUInt32LE(keys.length, 16);
  keys.forEach((k, i) => new web3.PublicKey(k).toBuffer().copy(b, 24 + 32 * i));
  return b;
}

test('draw and phase arithmetic equal the program\'s vectors', () => {
  const v = JSON.parse(fs.readFileSync(new URL('../../program/test/vectors.json', import.meta.url), 'utf8')).draw;
  for (const d of v.draws) assert.equal(draw(Buffer.from(v.slot_hash, 'hex'), Buffer.from(v.case, 'hex'), d.seat, d.k, d.len), d.index, JSON.stringify(d));
  assert.equal(phaseOf(100, 100, 750), 0n); assert.equal(phaseOf(849, 100, 750), 0n); assert.equal(phaseOf(850, 100, 750), 1n); assert.equal(phaseOf(1600, 100, 750), 2n);
});

test('the daemon takes a seat only in the phase that names it', async () => {
  const me = web3.Keypair.generate();
  const others = Array.from({ length: 6 }, () => web3.Keypair.generate().publicKey.toBase58());
  const roll = [...others.slice(0, 3), me.publicKey.toBase58(), ...others.slice(3)]; // this clerk at index 3 of 7
  const caseKey = web3.Keypair.generate().publicKey, seed = crypto.randomBytes(32);
  const D = 750, ASSIGNED = 1000;
  // the first phase ≥ 1 in which the draw names index 3 for seat 0, and one in which it does not
  let mine = 1; while (draw(seed, caseKey.toBytes(), 0, mine, roll.length) !== 3) mine++;
  let notMine = 1; while (draw(seed, caseKey.toBytes(), 0, notMine, roll.length) === 3) notMine++;
  const fcProbe = new FindingChain({ conn: new web3.Connection('http://127.0.0.1:1'), idl });
  const cfg = zero({ defined: { name: 'Config' } }); cfg.params.designated_slots = BigInt(D); cfg.params.reveal_slots = 600n;
  const seat = zero({ defined: { name: 'Seat' } }); seat.provider = 1; seat.fee = 2_000_000n; seat.status = 0;
  const sealedSeat = { ...zero({ defined: { name: 'Seat' } }), provider: 1, status: 1 };
  const c = zero({ defined: { name: 'Case' } });
  Object.assign(c, { status: 1, mode: 0, n_options: 3, assigned_slot: BigInt(ASSIGNED), answer_end_slot: BigInt(ASSIGNED + 64 * D), seed, seats: [seat, sealedSeat] });
  const store = new Map([[fcProbe.config.toBase58(), account('Config', cfg)], [caseKey.toBase58(), account('Case', c)], [fcProbe.rollPda(1, 0).toBase58(), rollPage(1, roll)]]);
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const x of req) b += x;
    const q = JSON.parse(b);
    const d = q.method === 'getAccountInfo' ? store.get(q.params[0]) : null;
    const result = q.method === 'getAccountInfo' ? { context: { slot: 1 }, value: d ? { data: [d.toString('base64'), 'base64'], executable: false, lamports: 1, owner: idl.address, rentEpoch: 0, space: d.length } : null } : null;
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from('sk-ant-test-0000000000000000'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-phase-'));
  const d = new Clerk({ rpc: `http://127.0.0.1:${srv.address().port}`, signer: me, vault, notary: 'http://127.0.0.1:1', dataDir: dir, healthPort: 0, caseFilter: () => true, log: () => {} });
  d.track(caseKey.toBase58(), false);
  await d.checkPhases(ASSIGNED + 5);                       // phase 0: the event's business, nothing here
  assert.equal(d.jobs.size, 0);
  await d.checkPhases(ASSIGNED + notMine * D + 1);         // a phase that names another clerk
  assert.equal(d.jobs.size, 0, `phase ${notMine} names another clerk`);
  d.watch.get(`${caseKey.toBase58()}:0`).next = 0n;
  await d.checkPhases(ASSIGNED + mine * D + 1);            // the phase that names this clerk: seat 0 (open) only, never the sealed seat 1
  assert.deepEqual([...d.jobs.keys()], [`${caseKey.toBase58()}:0`]);
  // a daily cap of one seat and a fee floor leave seats alone
  const capped = new Clerk({ rpc: `http://127.0.0.1:${srv.address().port}`, signer: me, vault, notary: 'x', dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'fof-cap-')), healthPort: 0, maxSeatsPerDay: 1, log: () => {} });
  assert.equal(capped.spendSeat(), true); assert.equal(capped.spendSeat(), false);
  // a tallied case leaves the watch list
  c.status = 2; store.set(caseKey.toBase58(), account('Case', c));
  d.watch.get(`${caseKey.toBase58()}:0`).next = 0n;
  await d.checkPhases(ASSIGNED + (mine + 1) * D + 1);
  assert.equal(d.watch.size, 0);
  await new Promise(r => setTimeout(r, 200));
  srv.closeAllConnections(); srv.close();
});
