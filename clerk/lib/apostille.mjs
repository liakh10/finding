// The clerk's side of Apostille (consumed, never changed): the notary HTTP call with the derived salt, the receipt view
// (GET /r/:id: receipt bytes, batch position, inclusion path once the batch is closed), whether the batch is on chain, and the
// `verify` instruction + VerifyResult decoding (Apostille CONTRACT §2, read with the program id checked). No account scans.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import web3 from '@solana/web3.js';
import { IdlCoder } from './idl.mjs';
import { readU32, readU64, b58 } from './bytes.mjs';
import { requestBody, authHeaders } from './template.mjs';
import { jcs } from './json.mjs';

const { PublicKey, TransactionInstruction } = web3;
const here = path.dirname(fileURLToPath(import.meta.url));
export const APOSTILLE_PROGRAM_ID = '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym';

/** The Apostille IDL: FOF_APOSTILLE_IDL, else finding/vendor/apostille (pinned), else the copy shipped with the clerk. */
export function loadApostilleIdl(p = process.env.FOF_APOSTILLE_IDL) {
  const tries = [p, path.resolve(here, '../../vendor/apostille/apostille.json'), path.resolve(here, '../../vendor/apostille/idl/apostille.json'), path.resolve(here, '../vendor/apostille.json')].filter(Boolean);
  for (const f of tries) if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  throw new Error('no Apostille IDL (set FOF_APOSTILLE_IDL or vendor it in finding/vendor/apostille/)');
}

export class ApostilleChain {
  constructor({ conn, idl = loadApostilleIdl(), programId = idl.address || APOSTILLE_PROGRAM_ID }) {
    this.conn = conn;
    this.program = new PublicKey(programId);
    this.coder = new IdlCoder({ ...idl, address: this.program.toBase58() });
  }
  pda(...seeds) { return PublicKey.findProgramAddressSync(seeds.map(s => (typeof s === 'string' ? Buffer.from(s) : s instanceof PublicKey ? s.toBuffer() : Buffer.from(s))), this.program)[0]; }
  get configPda() { return this.pda('config'); }
  notaryPda(key) { return this.pda('notary', new PublicKey(key)); }
  epochPda(notary, n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return this.pda('epoch', new PublicKey(notary), b); }
  async decoded(name, addr) {
    const a = await this.conn.getAccountInfo(new PublicKey(addr), 'confirmed');
    if (!a || !a.owner.equals(this.program)) return null;
    return this.coder.account(name, new Uint8Array(a.data));
  }
  config() { return this.decoded('Config', this.configPda); }
  notary(key) { return this.decoded('Notary', this.notaryPda(key)); }
  /** the posted ring entry of `seq` in a BatchLog (raw layout, Apostille CONTRACT §1), or null when not posted / overwritten */
  async ringEntry(batchLog, seq) {
    const a = await this.conn.getAccountInfo(new PublicKey(batchLog), 'confirmed');
    if (!a || !a.owner.equals(this.program)) return null;
    const d = new Uint8Array(a.data);
    const ring = readU32(d, 40);
    const at = 8 + 64 + Number(BigInt(seq) % BigInt(ring)) * 96;
    const e = { seq: readU64(d, at), root: Buffer.from(d.slice(at + 8, at + 40)), size: readU32(d, at + 40), cosigns: d[at + 44], posted: d[at + 45] === 1, posted_slot: readU64(d, at + 48) };
    return e.posted && e.seq === BigInt(seq) ? e : null;
  }
  /** the accounts `verify` takes (and that post_sealed_answer forwards to it) */
  async verifyAccounts(notaryKey, epoch = null) {
    const n = await this.notary(notaryKey);
    if (!n) throw new Error(`notary ${notaryKey} is not registered on this chain`);
    return { config: this.configPda, notary: this.notaryPda(notaryKey), batch_log: new PublicKey(n.batch_log), epoch };
  }
  verifyIx({ receipt, proof, epochProof = null }, accounts) {
    const { data, keys } = this.coder.instruction('verify', { receipt: Uint8Array.from(receipt), proof: proof.map(p => Uint8Array.from(p)), epoch_proof: epochProof }, accounts);
    return new TransactionInstruction({ programId: this.program, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) });
  }
  decodeVerifyResult(bytes) { return this.coder.decode({ defined: { name: 'VerifyResult' } }, new Uint8Array(bytes), 0)[0]; }
  /** simulate `verify` alone and return the decoded VerifyResult (return data program id checked) */
  async simulateVerify(payer, args, accounts) {
    const ix = this.verifyIx(args, accounts);
    const { blockhash } = await this.conn.getLatestBlockhash('confirmed');
    const msg = new web3.TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ix] }).compileToV0Message();
    const r = await this.conn.simulateTransaction(new web3.VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    if (r.value.err) throw Object.assign(new Error(`verify failed: ${JSON.stringify(r.value.err)}`), { logs: r.value.logs });
    const rd = r.value.returnData;
    if (!rd || rd.programId !== this.program.toBase58()) throw new Error('verify returned no data from the Apostille program');
    return { result: this.decodeVerifyResult(Buffer.from(rd.data[0], 'base64')), cu: r.value.unitsConsumed };
  }
}

/** Calls a notary: POST <base><route> with the template body (its JCS text), the derived salt and the provider key from the vault
 *  (sent to the notary's pass-through only; the plain key lives only inside this call). Never streams, never sets Apostille-Publish
 *  (a published view would show the salt before the seat is posted, FF-01). */
export async function notaryCall({ base, template, prompt, salt, vault, tab, onId = () => {}, timeoutMs = 120_000, fetchImpl = fetch }) {
  const body = jcs(requestBody(template, prompt));
  const url = base.replace(/\/$/, '') + template.route + (template.query ? `?${template.query}` : '');
  const r = await vault.use(template.provider, key => {
    const headers = { 'content-type': 'application/json', 'apostille-salt': Buffer.from(salt).toString('hex'), ...authHeaders(template, key), ...(template.headers || {}) };
    if (tab) headers['apostille-tab'] = tab;
    return fetchImpl(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  });
  if (r.headers.get('apostille-id')) onId(r.headers.get('apostille-id')); // journalled before the body is read (FF-03 lookup)
  const bytes = Buffer.from(await r.arrayBuffer());
  const h = n => r.headers.get(n);
  return {
    status: r.status, bytes, id: h('apostille-id'), notary: h('apostille-notary'), grade: h('apostille-grade'), sealed: h('apostille-sealed'),
    salt: h('apostille-salt'), requestCommit: h('apostille-request-commit'), responseCommit: h('apostille-response-commit'),
    seq: h('apostille-seq'), index: h('apostille-index'), leaf: h('apostille-leaf'), error: h('apostille-error'),
  };
}

/** A direct provider call (attested seats: no notary). Same template body; the provider's own host. */
export const PROVIDER_BASE = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com', google: 'https://generativelanguage.googleapis.com', xai: 'https://api.x.ai', openrouter: 'https://openrouter.ai/api' };
export async function providerCall({ template, prompt, vault, base = PROVIDER_BASE[template.provider], timeoutMs = 120_000, fetchImpl = fetch }) {
  const body = jcs(requestBody(template, prompt));
  const route = template.route.replace(/^\/(anthropic|openai|google|xai|openrouter)/, '');
  const r = await vault.use(template.provider, key => fetchImpl(base + route + (template.query ? `?${template.query}` : ''), { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(template, key), ...(template.headers || {}) }, body, signal: AbortSignal.timeout(timeoutMs) }));
  return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) };
}

/** GET <base>/r/:id (the gateway's receipt view: receipt_hex, seq, index, leaf, status, proof once closed). */
export async function receiptView(base, id, fetchImpl = fetch) {
  const r = await fetchImpl(`${base.replace(/\/$/, '')}/r/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  return r.json();
}

/** Waits until the receipt's batch is closed and posted on chain with the root its path proves; returns {view, entry}. */
export async function waitPosted({ base, id, ap, notaryKey, timeoutMs = 180_000, pollMs = 1000, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const t0 = Date.now();
  let batchLog = null;
  for (;;) {
    const v = await receiptView(base, id, fetchImpl).catch(() => null);
    if (v?.status === 'closed' && v.proof) {
      batchLog ??= (await ap.notary(notaryKey))?.batch_log;
      if (batchLog) {
        const e = await ap.ringEntry(batchLog, v.seq);
        if (e) {
          if (!e.root.equals(Buffer.from(v.head.root, 'hex')) || e.size !== v.proof.size) throw new Error(`the chain holds another root for batch ${v.seq} of ${notaryKey}`);
          return { view: v, entry: e, batchLog: new PublicKey(batchLog) };
        }
      }
    }
    if (Date.now() - t0 > timeoutMs) throw Object.assign(new Error(`receipt ${id} not on chain after ${timeoutMs} ms (status ${v?.status ?? 'unknown'})`), { code: 'not_posted' });
    await sleep(pollMs);
  }
}

export { b58 };
