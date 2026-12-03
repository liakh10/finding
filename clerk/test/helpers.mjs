// Test helpers: accounts built from the IDL (zero values, then overrides), the hand-laid roll page and Record v2, a mock JSON-RPC.
import http from 'node:http';
import web3 from '@solana/web3.js';
import { loadFindingIdl, REC } from '../lib/finding.mjs';
import { IdlCoder } from '../lib/idl.mjs';

export const idl = loadFindingIdl();
export const coder = new IdlCoder(idl);
const types = new Map(idl.types.map(t => [t.name, t]));
export const ZERO_KEY = web3.PublicKey.default.toBase58();
export const newKey = () => web3.Keypair.generate().publicKey;

/** a zero value of any IDL type (by type object or by name) */
export function zero(t) {
  if (typeof t === 'string' && types.has(t)) t = { defined: { name: t } };
  if (typeof t === 'string') return t === 'pubkey' ? ZERO_KEY : t === 'bool' ? false : t === 'bytes' ? new Uint8Array(0) : t === 'string' ? '' : /64|128/.test(t) ? 0n : 0;
  if (t.vec) return [];
  if (t.option) return null;
  if (t.array) return t.array[0] === 'u8' ? new Uint8Array(t.array[1]) : Array.from({ length: t.array[1] }, () => zero(t.array[0]));
  const d = types.get(t.defined.name).type;
  return d.kind === 'struct' ? Object.fromEntries((d.fields || []).map(f => [f.name, zero(f.type)])) : 0;
}
export const seat = (o = {}) => ({ ...zero('Seat'), provider: 1, fee: 2_000_000n, needed: 2, reveals: new Uint8Array([255, 255, 255]), option: 255, ...o });
export const account = (name, v) => Buffer.concat([Buffer.from(idl.accounts.find(a => a.name === name).discriminator), Buffer.from(coder.encode({ defined: { name } }, v))]);
export function rollPage(provider, keys, left = []) {
  const b = Buffer.alloc(8 + 32 + 44 * 220); // keys at 32 (changed_slot u64 @24), created, joined, left (4de1c79: 220 entries a page)
  Buffer.from(idl.accounts.find(a => a.name === 'RollPage').discriminator).copy(b, 0);
  b.writeUInt16LE(provider, 8); b.writeUInt32LE(keys.length, 12); b.writeUInt32LE(keys.length, 16);
  keys.forEach((k, i) => new web3.PublicKey(k).toBuffer().copy(b, 32 + 32 * i));
  left.forEach((slot, i) => b.writeUInt32LE(slot, 32 + 40 * 220 + 4 * i));
  return b;
}
/** a Record v2 account: {asker, caseKey, raw (Record bytes v1), escapedPrompt, hash, state = 1, prep = 2} */
export function recordAccount({ asker, caseKey, raw, escapedPrompt, hash, state = 1, prep = 2 }) {
  const d = Buffer.alloc(REC.HEAD + raw.length + escapedPrompt.length);
  d.write(REC.MAGIC, 0, 'latin1'); asker.toBuffer().copy(d, REC.ASKER); asker.toBuffer().copy(d, REC.PAYER);
  d[REC.STATE] = state; d[REC.PREP] = prep; d.writeUInt32LE(raw.length, REC.RAW_LEN); d.writeUInt32LE(escapedPrompt.length, REC.PROMPT_LEN);
  caseKey.toBuffer().copy(d, REC.CASE); Buffer.from(hash).copy(d, REC.HASH); d.writeUInt32LE(escapedPrompt.length, REC.OUT);
  raw.copy(d, REC.HEAD); escapedPrompt.copy(d, REC.HEAD + raw.length);
  return d;
}

/** a mock RPC: accounts served from `store` (Map base58 -> Buffer); other methods from `handlers`; every call recorded */
export async function mockRpc(store = new Map(), handlers = {}) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const x of req) b += x;
    const one = async q => {
      calls.push(q);
      let result = null;
      if (handlers[q.method]) result = await handlers[q.method](q.params, calls);
      else if (q.method === 'getAccountInfo') { const d = store.get(q.params[0]); result = { context: { slot: 1 }, value: d ? { data: [d.toString('base64'), 'base64'], executable: false, lamports: 1, owner: idl.address, rentEpoch: 0, space: d.length } : null }; }
      return { jsonrpc: '2.0', id: q.id, result };
    };
    const q = JSON.parse(b);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.map(one)) : await one(q)));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, store, calls, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}
