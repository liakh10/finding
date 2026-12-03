// Transactions are read as the RPC's raw JSON with maxSupportedTransactionVersion 1 (mainnet sends v1; web3.js 1.x cannot decode
// them): FindingChain.tx sends exactly that request, eventsOf reads emit! and emit_cpi! events of a version-1 transaction (and only
// from this program's own frames), and the daemon's cursor never passes a transaction it could not read yet. Mock RPC, no chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import web3 from '@solana/web3.js';
import { FindingChain, loadFindingIdl } from '../lib/finding.mjs';
import { IdlCoder } from '../lib/idl.mjs';
import { b58encode } from '../lib/b58.mjs';
import { Clerk } from '../lib/daemon.mjs';
import { KeyVault } from '../lib/vault.mjs';
import * as H from './helpers.mjs';

const idl = loadFindingIdl();
const coder = new IdlCoder(idl);
const PROGRAM = idl.address;
const OTHER = web3.Keypair.generate().publicKey.toBase58();
const EV_TAG = Buffer.from('e445a52e51cb9a1d', 'hex');
const eventBytes = (name, data) => Buffer.concat([Buffer.from(idl.events.find(e => e.name === name).discriminator), Buffer.from(coder.encode({ defined: { name } }, data))]);

function v1Tx({ caseKey, clerks }) {
  const seats = eventBytes('SeatsAssigned', { case: caseKey, court: false, clerks, seed: crypto.randomBytes(32), designated_until_slot: 900n, cranker: clerks[0], crank_fee: 20000n });
  const taken = eventBytes('SeatTaken', { case: caseKey, seat: 1, court: false, clerk: clerks[0], phase: 0, salt_hash: crypto.randomBytes(32) });
  const payer = web3.Keypair.generate().publicKey.toBase58();
  // static keys: payer, the finding program; loaded through a lookup table: one writable, one read-only (OTHER, a foreign program id
  // placed there only to prove the index space covers loaded addresses)
  return {
    slot: 777, version: 1, blockTime: null,
    transaction: { signatures: ['sig'], message: { accountKeys: [payer, PROGRAM], addressTableLookups: [{ accountKey: OTHER, writableIndexes: [0], readonlyIndexes: [1] }], instructions: [{ programIdIndex: 1, accounts: [0], data: '' }], recentBlockhash: b58encode(crypto.randomBytes(32)) } },
    meta: {
      err: null, fee: 5000,
      loadedAddresses: { writable: [web3.Keypair.generate().publicKey.toBase58()], readonly: [OTHER] },
      logMessages: [
        `Program ${PROGRAM} invoke [1]`, 'Program log: Instruction: Assign', `Program data: ${seats.toString('base64')}`,
        `Program ${OTHER} invoke [2]`, `Program data: ${taken.toString('base64')}`, `Program ${OTHER} success`, // a foreign frame: never ours
        `Program ${PROGRAM} success`,
      ],
      innerInstructions: [{ index: 0, instructions: [
        { programIdIndex: 1, accounts: [0], data: b58encode(Buffer.concat([EV_TAG, taken])), stackHeight: 2 }, // emit_cpi! of this program
        { programIdIndex: 3, accounts: [0], data: b58encode(Buffer.concat([EV_TAG, seats])), stackHeight: 2 }, // the same bytes from a foreign program
      ] }],
    },
  };
}

async function mockRpc(handlers) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const q = JSON.parse(b);
    const one = async x => { calls.push(x); const h = handlers[x.method]; return { jsonrpc: '2.0', id: x.id, result: h ? await h(x.params, calls) : null }; };
    const out = Array.isArray(q) ? await Promise.all(q.map(one)) : await one(q);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, calls, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}

test('tx(): raw getTransaction with maxSupportedTransactionVersion 1; a version-1 transaction\'s events are read', async () => {
  const caseKey = web3.Keypair.generate().publicKey.toBase58(), clerk = web3.Keypair.generate().publicKey.toBase58();
  const rpc = await mockRpc({ getTransaction: () => v1Tx({ caseKey, clerks: [clerk, clerk] }) });
  const fc = new FindingChain({ conn: new web3.Connection(rpc.url, 'confirmed'), idl });
  const t = await fc.tx('5igSample');
  const call = rpc.calls.find(c => c.method === 'getTransaction');
  assert.equal(call.params[0], '5igSample');
  assert.deepEqual(call.params[1], { commitment: 'confirmed', maxSupportedTransactionVersion: 1, encoding: 'json' });
  assert.equal(t.version, 1);
  const evs = fc.eventsOf(t);
  assert.deepEqual(evs.map(e => e.name), ['SeatsAssigned', 'SeatTaken'], 'one emit! and one emit_cpi!, nothing from the foreign frames');
  assert.equal(evs[0].data.case, caseKey); assert.deepEqual(evs[0].data.clerks, [clerk, clerk]);
  assert.equal(evs[1].data.seat, 1);
  const empty = await mockRpc({});
  assert.equal(await new FindingChain({ conn: new web3.Connection(empty.url), idl }).tx('none'), null, 'not found = null');
  await empty.close(); await rpc.close();
});

test('an RPC error on getTransaction throws (never read as "no events")', async () => {
  const srv = http.createServer((req, res) => { req.resume(); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32015, message: 'Transaction version (1) is not supported by the requesting client' } })); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const fc = new FindingChain({ conn: new web3.Connection(`http://127.0.0.1:${srv.address().port}`), idl });
  await assert.rejects(() => fc.tx('x'), /not supported/);
  srv.closeAllConnections(); srv.close();
});

test('the daemon: a transaction that is not readable yet is not skipped (cursor stays), then its seats are picked up', async () => {
  const me = web3.Keypair.generate();
  const caseKey = web3.Keypair.generate().publicKey.toBase58();
  let ready = false;
  const Z = web3.PublicKey.default.toBase58();
  const configKey = new FindingChain({ conn: new web3.Connection('http://127.0.0.1:1'), idl }).config.toBase58();
  const cfg = H.zero('Config'); cfg.params.designated_slots = 750n; cfg.params.reveal_slots = 600n;
  const configAccount = H.account('Config', cfg);
  const caseAccount = H.account('Case', { ...H.zero('Case'), status: 1, mode: 0, n_options: 3, ask_slot: 990n, assigned_slot: 1000n, answer_end_slot: 9000n, designated_slots: 750n,
    seats: [H.seat({ drawn: [me.publicKey.toBase58(), Z, Z], drawn_slot: 1000n }), H.seat({ drawn: [OTHER, Z, Z], drawn_slot: 1000n })] });
  const row = (signature, slot) => ({ signature, slot, err: null, memo: null, blockTime: null, confirmationStatus: 'confirmed' });
  const rpc = await mockRpc({
    getSignaturesForAddress: params => (params[1]?.until === 'sigB' ? [] : params[1]?.until === 'sigA' ? [row('sigB', 11)] : [row('sigB', 11), row('sigA', 10)]),
    getTransaction: params => (params[0] === 'sigA' ? { slot: 10, version: 1, transaction: { signatures: ['sigA'], message: { accountKeys: [PROGRAM] } }, meta: { err: null, logMessages: [], innerInstructions: [] } } : ready ? v1Tx({ caseKey, clerks: [me.publicKey.toBase58(), OTHER] }) : null),
    // the Case the event points at: its stored designation names this clerk for seat 0 and another clerk for seat 1
    getAccountInfo: params => { const d = params[0] === caseKey ? caseAccount : params[0] === configKey ? configAccount : null; return { context: { slot: 1 }, value: d ? { data: [d.toString('base64'), 'base64'], executable: false, lamports: 1, owner: PROGRAM, rentEpoch: 0, space: d.length } : null }; },
    getSlot: () => 1005,
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fof-daemon-'));
  const vault = new KeyVault(); vault.put('anthropic', Buffer.from('sk-ant-test-0000000000000000'));
  const d = new Clerk({ rpc: rpc.url, signer: me, vault, notary: 'http://127.0.0.1:1', dataDir: dir, healthPort: 0, txTries: 2, txRetryMs: 5, log: () => {} });
  assert.equal(await d.pollOnce(), 1, 'sigA folded, sigB not readable yet');
  assert.equal(d.stats.cursor, 'sigA');
  assert.equal(d.jobs.size, 0);
  ready = true;
  assert.equal(await d.pollOnce(), 1);
  assert.equal(d.stats.cursor, 'sigB');
  assert.deepEqual([...d.jobs.keys()], [`${caseKey}:0`], 'only the seat whose stored designation names this clerk');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'cursor.json'), 'utf8')).cursor, 'sigB');
  assert.ok(rpc.calls.filter(c => c.method === 'getTransaction').every(c => c.params[1].maxSupportedTransactionVersion === 1 && c.params[1].encoding === 'json'));
  await new Promise(r => setTimeout(r, 100)); // the job fails on the mock (no Case account): an error state, not a crash
  await rpc.close();
});
