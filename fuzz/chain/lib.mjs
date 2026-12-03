// The fuzz chain harness: the snapshot's finding program and the vendored Apostille quick build on the fuzz validator (RPC 38899),
// an Apostille lab notary of our own (Grade B, key in ~/.config/finding/fuzz-notary.json, chmod 600, never printed) that seals
// synthetic receipts into batches and posts their signed heads, and a client that sends or simulates, names the program error of a
// refusal, and returns every touched account's lamport delta from the transaction meta (maxSupportedTransactionVersion 1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../..');
export const SCRATCH = process.env.FUZZ_SCRATCH || '/Users/artem/Desktop/sol/scratchpad/finding-fuzz';
export const RPC = process.env.FUZZ_RPC || 'http://127.0.0.1:38899';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(RPC)) throw Error('local validator only');
const require = createRequire(path.join(REPO, 'program/package.json'));
export const anchor = require('@coral-xyz/anchor');
export const web3 = anchor.web3;
export const BN = anchor.BN;
const { Keypair, PublicKey, Transaction, ComputeBudgetProgram, SystemProgram, Ed25519Program } = web3;
export { Keypair, PublicKey, SystemProgram };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const sha256 = (...p) => crypto.createHash('sha256').update(Buffer.concat(p.map(x => (typeof x === 'string' ? Buffer.from(x) : Buffer.from(x))))).digest();
export const u8 = n => Buffer.from([n]);
export const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
export const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
export const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const big = x => BigInt(x.toString());
export const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
export const IXS_SYSVAR = new PublicKey('Sysvar1nstructions1111111111111111111111111');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');

export function harness() {
  const conn = new web3.Connection(RPC, 'confirmed');
  const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(SCRATCH, 'authority.json'), 'utf8'))));
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(authority), { commitment: 'confirmed' });
  const idlDir = fs.existsSync(path.join(SCRATCH, 'idl/finding.json')) ? path.join(SCRATCH, 'idl') : path.join(REPO, 'program/idl');
  const idl = JSON.parse(fs.readFileSync(path.join(idlDir, 'finding.json'), 'utf8'));
  const cidl = JSON.parse(fs.readFileSync(path.join(idlDir, 'finding_consumer.json'), 'utf8'));
  const aidl = JSON.parse(fs.readFileSync(path.join(REPO, 'vendor/apostille/apostille.json'), 'utf8'));
  const P = new anchor.Program(idl, provider), C = new anchor.Program(cidl, provider), A = new anchor.Program(aidl, provider);
  const PID = P.programId, AID = A.programId;
  const pda = (...s) => PublicKey.findProgramAddressSync(s.map(x => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : Buffer.from(x))), PID)[0];
  const apda = (...s) => PublicKey.findProgramAddressSync(s.map(x => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : Buffer.from(x))), AID)[0];
  const K = {
    CONFIG: pda('config'), FUND: pda('pool', u8(1)), TREASURY: pda('pool', u8(2)), CALLBACK: pda('callback'),
    PROGRAM_DATA: PublicKey.findProgramAddressSync([PID.toBuffer()], LOADER)[0],
    template: h => pda('template', h), bench: id => pda('bench', u16(id)), clerk: k => pda('clerk', k), roll: (p, g) => pda('roll', u16(p), u16(g)),
    record: (asker, n) => pda('record', asker, u64(n)), case: (asker, n) => pda('case', asker, u64(n)), finding: c => pda('finding', c),
    review: c => pda('review', c), answer: (c, s, o) => pda('answer', c, u8(s), o), take: (c, s, k) => pda('take', c, u8(s), k),
    EVENT_AUTH: pda('__event_authority'),
    A_CONFIG: apda('config'), notary: k => apda('notary', k), apool: k => apda('pool', u8(k)), epoch: (n, e) => apda('epoch', n, u64(e)),
    bounty: (creator, id) => PublicKey.findProgramAddressSync([Buffer.from('bounty'), creator.toBuffer(), u64(id)], C.programId)[0],
  };
  const errByCode = Object.fromEntries([...(idl.errors || []).map(e => [e.code, e.name]), ...(cidl.errors || []).map(e => ['c' + e.code, e.name])]);
  const cerr = Object.fromEntries((cidl.errors || []).map(e => [e.code, e.name]));
  function reason(err, logs, consumer) {
    const s = (logs || []).join('\n');
    const m = /Error Code: (\w+)/.exec(s); if (m) return m[1];
    const c = /custom program error: 0x([0-9a-f]+)/.exec(s) || /"Custom":(\d+)/.exec(JSON.stringify(err || ''));
    if (c) { const code = c[0].includes('0x') ? parseInt(c[1], 16) : Number(c[1]); return (consumer && cerr[code]) || errByCode[code] || 'Custom' + code; }
    if (/panicked|Program failed to complete|exceeded CUs/.test(s)) return 'Panic:' + ((/panicked at [^\n]*/.exec(s) || /(exceeded CUs[^\n]*)/.exec(s) || [''])[0]).slice(0, 120);
    return typeof err === 'string' ? err.slice(0, 160) : JSON.stringify(err).slice(0, 160);
  }
  let counter = 0, blockhash = null, bhAt = 0;
  async function bh() { if (!blockhash || Date.now() - bhAt > 4_000) { blockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; bhAt = Date.now(); } return blockhash; }
  async function build(ixs, signers, cu) {
    const tx = new Transaction();
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: (cu || 1_400_000) - (++counter % 40_000) }));
    for (const ix of ixs) tx.add(ix);
    tx.feePayer = signers[0].publicKey;
    tx.recentBlockhash = await bh();
    const uniq = []; for (const s of signers) if (!uniq.find(u => u.publicKey.equals(s.publicKey))) uniq.push(s);
    tx.sign(...uniq);
    return tx;
  }
  async function rawTx(sig) {
    const body = { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 1 }] };
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json());
    return r.result || null;
  }
  async function getTx(sig) { for (let i = 0; i < 60; i++) { const t = await rawTx(sig); if (t) return t; await sleep(100); } return null; }
  /** send and confirm; {ok, err, logs, sig, fee, deltas: Map(base58 → bigint), feePayer} — never throws for a program refusal */
  async function send(ixs, signers, o = {}) {
    for (let attempt = 0; ; attempt++) {
      const tx = await build(ixs, signers, o.cu);
      let sig;
      try {
        sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
        const st = await conn.confirmTransaction(sig, 'confirmed');
        const t = await getTx(sig);
        const logs = t?.meta?.logMessages || [];
        const keys = t.transaction.message.accountKeys;
        const deltas = new Map(keys.map((k, i) => [k, BigInt(t.meta.postBalances[i]) - BigInt(t.meta.preBalances[i])]));
        const base = { logs, sig, fee: BigInt(t.meta.fee), deltas, feePayer: keys[0], slot: t.slot };
        if (st.value.err) return { ok: false, err: reason(st.value.err, logs, o.consumer), ...base };
        return { ok: true, ...base };
      } catch (e) {
        if (/Blockhash not found|block height exceeded/i.test(String(e)) && attempt < 3) { blockhash = null; continue; }
        return { ok: false, err: reason(String(e.message || e), e.logs, o.consumer), logs: e.logs || [] };
      }
    }
  }
  async function sim(ixs, signers, o = {}) {
    let r;
    for (let t = 0; t < 3; t++) {
      const tx = await build(ixs, signers, o.cu);
      r = await conn.simulateTransaction(tx, undefined, false);
      if (!/BlockhashNotFound/.test(JSON.stringify(r.value.err || ''))) break;
      blockhash = null;
    }
    const logs = r.value.logs || [];
    return r.value.err ? { ok: false, err: reason(r.value.err, logs, o.consumer), logs } : { ok: true, logs, returnData: r.value.returnData };
  }
  const slot = async () => BigInt(await conn.getSlot('confirmed'));
  async function waitSlot(s) { while ((await slot()) < BigInt(s)) await sleep(60); }
  const rents = new Map();
  async function rent(size) { if (!rents.has(size)) rents.set(size, BigInt(await conn.getMinimumBalanceForRentExemption(size))); return rents.get(size); }
  async function fund(kp, sol) { const s = await conn.requestAirdrop(kp.publicKey, Math.round(sol * 1e9)); await conn.confirmTransaction(s, 'confirmed'); }
  const info = a => conn.getAccountInfo(new PublicKey(a), 'confirmed');
  async function fetchAcc(kind, addr) { try { return await P.account[kind].fetch(addr, 'confirmed'); } catch { return null; } }
  const lam = async a => BigInt((await info(a))?.lamports ?? 0);
  return { conn, authority, idl, P, C, A, PID, AID, K, send, sim, slot, waitSlot, rent, fund, info, fetchAcc, lam, reason, getTx };
}

/* ------------------------------------------------------------------ Apostille: the fuzz lab notary, receipts, batches */
export function notaryKey() {
  const f = process.env.FUZZ_NOTARY_KEY || path.join(os.homedir(), '.config/finding/fuzz-notary.json');
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    fs.writeFileSync(f, JSON.stringify([...crypto.randomBytes(32)]), { mode: 0o600 });
  }
  fs.chmodSync(f, 0o600);
  const seed = Buffer.from(JSON.parse(fs.readFileSync(f, 'utf8')));
  const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(12);
  return { pub: new PublicKey(pub), sign: m => crypto.sign(null, m, priv) };
}
// RFC 6962 / 9162 Merkle tree over receipt leaves
export const leafOf = receipt => sha256(Buffer.from([0]), 'APOSTILLE-1', receipt);
const node = (l, r) => sha256(Buffer.from([1]), l, r);
const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k; };
export function mth(leaves) { if (leaves.length === 1) return leaves[0]; const k = split(leaves.length); return node(mth(leaves.slice(0, k)), mth(leaves.slice(k))); }
export function proof(i, leaves) { if (leaves.length <= 1) return []; const k = split(leaves.length); return i < k ? [...proof(i, leaves.slice(0, k)), mth(leaves.slice(k))] : [...proof(i - k, leaves.slice(k)), mth(leaves.slice(0, k))]; }
const LAB_PARAMS = { maxMergeSlots: 600, cosignWindow: 40, epochBatches: 2, notaryDelay: 2, measurementDelay: 2, batchSlots: 2, closeDelay: 10 };
const LOG_SPACE_QUICK = 8 + 64 + 16 * 96 + 8 * 120;

export async function apostilleLab(h) {
  const { A, K, conn, authority, send } = h;
  const nk = notaryKey();
  const domain = Buffer.from(anchor.utils.bytes.bs58.decode(await conn.getGenesisHash()));
  const A_PD = PublicKey.findProgramAddressSync([h.AID.toBuffer()], LOADER)[0];
  let cfg = await A.account.config.fetchNullable(K.A_CONFIG);
  if (!cfg) {
    let r = await send([await A.methods.initConfig([...domain]).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, witnessPool: K.apool(1), fidelity: K.apool(2), treasury: K.apool(3), programData: A_PD, systemProgram: SystemProgram.programId }).instruction()], [authority]);
    if (!r.ok) throw Error('apostille init_config: ' + r.err);
    cfg = await A.account.config.fetch(K.A_CONFIG);
    const params = { ...cfg.params }; for (const [k, v] of Object.entries(LAB_PARAMS)) params[k] = typeof cfg.params[k] === 'number' ? v : new BN(v);
    r = await send([await A.methods.setParams(params).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG }).instruction()], [authority]);
    if (!r.ok) throw Error('apostille set_params: ' + r.err);
  }
  let n = await A.account.notary.fetchNullable(K.notary(nk.pub));
  if (!n) {
    const log = Keypair.generate();
    const lamports = await conn.getMinimumBalanceForRentExemption(LOG_SPACE_QUICK);
    const r = await send([
      SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: log.publicKey, lamports, space: LOG_SPACE_QUICK, programId: h.AID }),
      await A.methods.proposeNotary(nk.pub, 0, [...Buffer.alloc(32)], [...Buffer.alloc(32)], authority.publicKey).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, notary: K.notary(nk.pub), batchLog: log.publicKey, measurement: null, systemProgram: SystemProgram.programId }).instruction(),
    ], [authority, log]);
    if (!r.ok) throw Error('apostille propose_notary: ' + r.err);
    n = await A.account.notary.fetch(K.notary(nk.pub));
  }
  while (n.status === 0) {
    await h.waitSlot(big(n.activateAfterSlot));
    const r = await send([await A.methods.activateNotary().accountsPartial({ config: K.A_CONFIG, notary: K.notary(nk.pub), measurement: null }).instruction()], [authority]);
    if (!r.ok && !/TooEarly/.test(r.err)) throw Error('apostille activate_notary: ' + r.err);
    n = await A.account.notary.fetch(K.notary(nk.pub));
  }
  const lab = { key: nk, domain, notary: K.notary(nk.pub), batchLog: n.batchLog, lastPosted: 0n };
  /** seal receipts into the next batch and post its head; returns [{receipt, leaf, proof, seq, index}] */
  lab.seal = async (receipts) => {
    const nn = await A.account.notary.fetch(lab.notary);
    const seq = big(nn.nextSeq);
    // fold every full epoch first so the ring never needs an unfolded slot (FoldFirst)
    const E = BigInt(nn.epochBatches); let folded = big(nn.epochsFolded);
    while ((folded + 1n) * E <= seq) {
      const r = await send([await A.methods.foldEpoch(new BN(folded.toString())).accountsPartial({ payer: authority.publicKey, config: K.A_CONFIG, notary: lab.notary, batchLog: lab.batchLog, epoch: K.epoch(nk.pub, folded), systemProgram: SystemProgram.programId }).instruction()], [authority]);
      if (!r.ok) throw Error('fold_epoch: ' + r.err);
      folded++;
    }
    const bytes = receipts.map((r, i) => encodeReceipt({ ...r, notary: nk.pub.toBuffer(), batch_seq: seq, leaf_index: i }));
    const leaves = bytes.map(leafOf), root = mth(leaves);
    const afters = receipts.map(r => BigInt(r.after_slot));
    const first = afters.reduce((a, b) => (b < a ? b : a)), last = afters.reduce((a, b) => (b > a ? b : a));
    while ((await h.slot()) < last + 1n || (await h.slot()) < lab.lastPosted + 3n) await sleep(60);
    const msg = Buffer.concat([Buffer.from('APOSTILLE-HEAD-2'), h.AID.toBuffer(), domain, nk.pub.toBuffer(), u64(seq), u32(leaves.length), root, u64(first), u64(last)]);
    const r = await send([
      Ed25519Program.createInstructionWithPublicKey({ publicKey: nk.pub.toBytes(), message: msg, signature: nk.sign(msg) }),
      await A.methods.postBatch(new BN(seq.toString()), [...root], leaves.length, new BN(first.toString()), new BN(last.toString())).accountsPartial({ payer: authority.publicKey, config: K.A_CONFIG, notary: lab.notary, batchLog: lab.batchLog, instructions: IXS_SYSVAR }).instruction(),
    ], [authority]);
    if (!r.ok) throw Error('post_batch: ' + r.err);
    lab.lastPosted = BigInt(r.slot);
    return bytes.map((b, i) => ({ receipt: b, leaf: leaves[i], proof: proof(i, leaves), seq, index: i }));
  };
  return lab;
}

/** Apostille receipt bytes (APOSTILLE-1, CONTRACT §3 of Apostille) */
export function encodeReceipt(r) {
  const str = s => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u8(b.length), b]); };
  return Buffer.concat([u8(1), Buffer.from(r.notary), u64(r.batch_seq), u32(r.leaf_index), u16(r.provider_id), u16(r.endpoint_id), str(r.model_requested), str(r.model_reported),
    Buffer.from(r.request_commit), Buffer.from(r.response_commit), u32(r.usage_in ?? 900), u32(r.usage_out ?? 60), r.provider_request_id_hash ?? sha256('id' + Math.random()), Buffer.alloc(32, 1), Buffer.alloc(32, 2),
    u64(r.after_slot), u64(0), u64(1), Buffer.alloc(32), u16(r.flags ?? 2)]);
}
/** the answer buffer payload: u16 receipt_len ‖ receipt ‖ u8 n ‖ proof ‖ u8 has_epoch 0 ‖ u32 resp_len ‖ resp */
export const answerPayload = (sealed, resp) => Buffer.concat([u16(sealed.receipt.length), sealed.receipt, u8(sealed.proof.length), ...sealed.proof, u8(0), u32(resp.length), resp]);
