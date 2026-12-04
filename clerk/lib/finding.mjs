// The clerk's side of the `finding` program: PDAs, account reads by address (no scans), the hand-laid Record account, events from the
// program's own log frame, and the transactions a clerk sends (register, buffer writes, post_sealed_answer, attested commit/reveal,
// claim). Instruction bytes come from the program's committed IDL (finding/program/idl/finding.json) through the IDL-driven coder;
// account maps below are supersets keyed by the names the program uses, so the IDL picks what each instruction needs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import web3 from '@solana/web3.js';
import { IdlCoder } from './idl.mjs';
import { b58decode as bs58decode } from './b58.mjs';

const { PublicKey, TransactionInstruction, SystemProgram, ComputeBudgetProgram, TransactionMessage, VersionedTransaction } = web3;
const here = path.dirname(fileURLToPath(import.meta.url));
let rpcId = 0;
export const SYSVAR_INSTRUCTIONS = new PublicKey('Sysvar1nstructions1111111111111111111111111');
export const SYSVAR_SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');

export function loadFindingIdl(p = process.env.FOF_FINDING_IDL) {
  const tries = [p, path.resolve(here, '../../program/idl/finding.json'), path.resolve(here, '../vendor/finding.json')].filter(Boolean);
  for (const f of tries) if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  throw new Error('no finding IDL (program/idl/finding.json); set FOF_FINDING_IDL');
}

const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pk = k => (k instanceof PublicKey ? k : new PublicKey(k));

/* Record account hand layout v2 (state.rs REC_*, magic FOFREC02, FZ-16): header 168 B, then the Record bytes v1 (raw_len), then the
   escaped prompt (prompt_len) that prepare_record writes in chunks before ask; ask only locks a prepared Record.
   state u8 @80 (0 writing, 1 locked by ask) · prep u8 @82 (0 not started, 1 preparing, 2 ready) · cursor u32 @156 · out u32 @160 */
export const REC = { MAGIC: 'FOFREC02', ASKER: 8, PAYER: 40, NONCE: 72, STATE: 80, PREP: 82, RAW_LEN: 84, PROMPT_LEN: 88, CASE: 92, HASH: 124, CURSOR: 156, OUT: 160, HEAD: 168 };
export const PREP_READY = 2;
export function parseRecordAccount(data) {
  const d = Buffer.from(data);
  const magic = d.subarray(0, 8).toString('latin1');
  if (magic !== REC.MAGIC) throw new Error(/^FOFREC/.test(magic) ? `Record layout ${magic} is not the ${REC.MAGIC} this clerk reads (update the clerk)` : 'not a Record account');
  const rawLen = d.readUInt32LE(REC.RAW_LEN), promptLen = d.readUInt32LE(REC.PROMPT_LEN);
  if (d.length < REC.HEAD + rawLen + promptLen) throw new Error('Record account shorter than its header says');
  const raw = d.subarray(REC.HEAD, REC.HEAD + rawLen);
  if (raw[0] !== 1) throw new Error(`Record bytes version ${raw[0]}`);
  let at = 1; const q = raw.readUInt16LE(at); at += 2;
  const question = raw.subarray(at, at + q).toString('utf8'); at += q;
  const n = raw[at++]; const options = [];
  for (let i = 0; i < n; i++) { const l = raw[at++]; options.push(raw.subarray(at, at + l).toString('utf8')); at += l; }
  const rl = raw.readUInt16LE(at); at += 2;
  const record = raw.subarray(at, at + rl).toString('utf8');
  const prep = d[REC.PREP];
  return {
    asker: new PublicKey(d.subarray(REC.ASKER, REC.ASKER + 32)), payer: new PublicKey(d.subarray(REC.PAYER, REC.PAYER + 32)), nonce: d.readBigUInt64LE(REC.NONCE),
    locked: d[REC.STATE] === 1, prep, prepared: prep === PREP_READY, case: new PublicKey(d.subarray(REC.CASE, REC.CASE + 32)), recordHash: d.subarray(REC.HASH, REC.HASH + 32),
    cursor: d.readUInt32LE(REC.CURSOR), out: d.readUInt32LE(REC.OUT),
    raw, escapedPrompt: d.subarray(REC.HEAD + rawLen, REC.HEAD + rawLen + promptLen), question, options, record,
  };
}

export class FindingChain {
  constructor({ conn, idl = loadFindingIdl(), programId = idl.address, commitment = 'confirmed' }) {
    this.conn = conn;
    this.program = pk(programId);
    this.coder = new IdlCoder({ ...idl, address: this.program.toBase58() });
    this.commitment = commitment;
  }
  pda(...seeds) { return PublicKey.findProgramAddressSync(seeds.map(s => (typeof s === 'string' ? Buffer.from(s) : s instanceof PublicKey ? s.toBuffer() : Buffer.from(s))), this.program)[0]; }
  get config() { return this.pda('config'); }
  pool(kind) { return this.pda('pool', Buffer.from([kind])); }
  templatePda(hash) { return this.pda('template', Buffer.from(hash)); }
  benchPda(id) { return this.pda('bench', u16(id)); }
  clerkPda(key) { return this.pda('clerk', pk(key)); }
  rollPda(provider, page = 0) { return this.pda('roll', u16(provider), u16(page)); }
  recordPda(asker, nonce) { return this.pda('record', pk(asker), u64(nonce)); }
  casePda(asker, nonce) { return this.pda('case', pk(asker), u64(nonce)); }
  findingPda(caseKey) { return this.pda('finding', pk(caseKey)); }
  answerPda(caseKey, seat, owner) { return this.pda('answer', pk(caseKey), Buffer.from([seat]), pk(owner)); }
  reviewPda(caseKey) { return this.pda('review', pk(caseKey)); }

  async info(addr) { return this.conn.getAccountInfo(pk(addr), this.commitment); }
  async decoded(name, addr) {
    const a = await this.info(addr);
    if (!a || !a.owner.equals(this.program)) return null;
    return this.coder.account(name, new Uint8Array(a.data));
  }
  readConfig() { return this.decoded('Config', this.config); }
  readCase(k) { return this.decoded('Case', k); }
  readReview(k) { return this.decoded('Review', k); }
  readClerk(key) { return this.decoded('Clerk', this.clerkPda(key)); }
  readTemplate(addr) { return this.decoded('Template', addr); }
  async readRecord(addr) { const a = await this.info(addr); if (!a || !a.owner.equals(this.program)) return null; return parseRecordAccount(a.data); }

  ix(name, args, accounts) {
    const { data, keys } = this.coder.instruction(name, args, accounts);
    return new TransactionInstruction({ programId: this.program, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: pk(k.pubkey) })) });
  }
  has(name) { return this.coder.ix.has(name); }
  instructionNames() { return [...this.coder.ix.keys()]; }

  /** events emitted by this program (emit! frames and emit_cpi! inner instructions) in a confirmed transaction (the raw JSON of tx()) */
  eventsOf(tx) {
    const out = [];
    const stack = [];
    for (const l of tx?.meta?.logMessages || []) {
      let m;
      if ((m = /^Program (\S+) invoke \[\d+\]/.exec(l))) { stack.push(m[1]); continue; }
      if (/^Program \S+ (success|failed)/.test(l)) { stack.pop(); continue; }
      if ((m = /^Program data: (.+)$/.exec(l)) && stack[stack.length - 1] === this.program.toBase58()) {
        const ev = this.coder.event(new Uint8Array(Buffer.from(m[1], 'base64')));
        if (ev) out.push(ev);
      }
    }
    // emit_cpi!: a self-invocation whose data is sha256("anchor:event")[0..8] ‖ event
    // account indexes run over the static keys, then the addresses loaded from lookup tables (writable, then read-only)
    const la = tx?.meta?.loadedAddresses || {};
    const keys = [...(tx?.transaction?.message?.accountKeys || tx?.transaction?.message?.staticAccountKeys || []), ...(la.writable || []), ...(la.readonly || [])];
    const EV = Buffer.from('e445a52e51cb9a1d', 'hex');
    for (const inner of tx?.meta?.innerInstructions || []) for (const ix of inner.instructions) {
      const prog = keys[ix.programIdIndex];
      if (!prog || pk(prog).toBase58() !== this.program.toBase58()) continue;
      const data = Buffer.from(typeof ix.data === 'string' ? bs58decode(ix.data) : ix.data);
      if (data.length > 16 && data.subarray(0, 8).equals(EV)) { const ev = this.coder.event(new Uint8Array(data.subarray(8))); if (ev) out.push(ev); }
    }
    return out;
  }

  /** builds, signs and sends a v0 transaction (maxSupportedTransactionVersion 1 everywhere), through `lookups` (address lookup table
   *  accounts, R5-04) when given; returns the signature */
  async send(ixs, signers, { cu = 0, payer = signers[0].publicKey, tries = 4, lookups = [] } = {}) {
    let last;
    for (let t = 0; t < tries; t++) {
      try {
        const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash(this.commitment);
        const all = [...(cu ? [ComputeBudgetProgram.setComputeUnitLimit({ units: cu })] : []), ...ixs];
        const msg = new TransactionMessage({ payerKey: pk(payer), recentBlockhash: blockhash, instructions: all }).compileToV0Message(lookups);
        const tx = new VersionedTransaction(msg);
        tx.sign(signers);
        const sig = await this.conn.sendTransaction(tx, { preflightCommitment: this.commitment, maxRetries: 3 });
        const r = await this.conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, this.commitment);
        if (r.value.err) throw Object.assign(new Error(`transaction failed: ${JSON.stringify(r.value.err)}`), { sig, chainErr: r.value.err });
        return sig;
      } catch (e) {
        last = e;
        const text = `${e.message} ${(e.logs || e.transactionLogs || []).join(' ')}`;
        if (e.chainErr || /custom program error|Error Code|already in use|insufficient/i.test(text)) throw this.named(e);
        await new Promise(r => setTimeout(r, 400 * (t + 1)));
      }
    }
    throw this.named(last);
  }
  named(e) {
    const logs = (e.logs || e.transactionLogs || []).join('\n');
    const code = /Error Code: (\w+)/.exec(logs + String(e.message))?.[1];
    if (code) { e.code = code; e.message = `${code}: ${e.message}`; return e; }
    const n = e.chainErr?.InstructionError?.[1]?.Custom ?? Number.parseInt(/custom program error: (0x[0-9a-f]+)/i.exec(String(e.message))?.[1] ?? 'NaN');
    const hit = Number.isFinite(n) && (this.coder.idl.errors || []).find(x => x.code === n);
    if (hit) { e.code = hit.name; e.message = `${hit.name}: ${e.message}`; }
    return e;
  }
  /** one raw JSON-RPC call on the connection's endpoint */
  async rpc(method, params, { timeoutMs = 20_000, fetchImpl = fetch } = {}) {
    const r = await fetchImpl(this.conn.rpcEndpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`${method}: rpc ${r.status}`);
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(`${method}: ${j.error.message}`), { rpc: j.error });
    return j.result;
  }
  /** A confirmed transaction as the RPC's own JSON (raw getTransaction, maxSupportedTransactionVersion 1, encoding json): mainnet sends
   *  v1 transactions and web3.js 1.x cannot decode them, so nothing here goes through its transaction decoder. null = not found yet. */
  async tx(sig) { return this.rpc('getTransaction', [sig, { commitment: this.commitment, maxSupportedTransactionVersion: 1, encoding: 'json' }]); }
}

export { SystemProgram };
