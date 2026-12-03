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
export const spl = require('@solana/spl-token');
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
  const aidl = JSON.parse(fs.readFileSync(fs.existsSync(path.join(SCRATCH, 'vendor/apostille.json')) ? path.join(SCRATCH, 'vendor/apostille.json') : path.join(REPO, 'vendor/apostille/apostille.json'), 'utf8'));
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
        const base = { logs, sig, fee: BigInt(t.meta.fee), deltas, feePayer: keys[0], slot: t.slot, cu: t.meta.computeUnitsConsumed ?? null };
        if (st.value.err) return { ok: false, err: reason(st.value.err, logs, o.consumer), ...base };
        return { ok: true, ...base };
      } catch (e) {
        if (/Blockhash not found|block height exceeded/i.test(String(e)) && attempt < 3) { blockhash = null; continue; }
        return { ok: false, err: reason(String(e.message || e), e.logs, o.consumer), logs: e.logs || [] };
      }
    }
  }
  /** simulate by raw JSON-RPC with replaceRecentBlockhash (a stale cached blockhash never decides a probe) */
  async function sim(ixs, signers, o = {}) {
    const tx = await build(ixs, signers, o.cu);
    const body = { jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: [tx.serialize({ verifySignatures: false }).toString('base64'), { encoding: 'base64', commitment: 'confirmed', sigVerify: false, replaceRecentBlockhash: true }] };
    const j = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json());
    if (j.error) return { ok: false, err: 'rpc: ' + JSON.stringify(j.error).slice(0, 120), logs: [] };
    const v = j.result.value, logs = v.logs || [];
    return v.err ? { ok: false, err: reason(v.err, logs, o.consumer), logs, cu: v.unitsConsumed } : { ok: true, logs, returnData: v.returnData, cu: v.unitsConsumed };
  }
  const slot = async () => BigInt(await conn.getSlot('confirmed'));
  async function waitSlot(s) { while ((await slot()) < BigInt(s)) await sleep(60); }
  const rents = new Map();
  async function rent(size) { if (!rents.has(size)) rents.set(size, BigInt(await conn.getMinimumBalanceForRentExemption(size))); return rents.get(size); }
  async function fund(kp, sol) { const s = await conn.requestAirdrop(kp.publicKey, Math.round(sol * 1e9)); await conn.confirmTransaction(s, 'confirmed'); }
  const info = a => conn.getAccountInfo(new PublicKey(a), 'confirmed');
  async function fetchAcc(kind, addr) { try { return await P.account[kind].fetch(addr, 'confirmed'); } catch { return null; } }
  const lam = async a => BigInt((await info(a))?.lamports ?? 0);
  return { conn, authority, idl, aidl, P, C, A, PID, AID, K, pda, send, sim, slot, waitSlot, rent, fund, info, fetchAcc, lam, reason, getTx };
}

/* ------------------------------------------------------------------ Apostille: the fuzz lab notaries, receipts, batches */
// Two lab notaries of our own on the local chain: Grade B (a server key) and Grade A (a measurement activated and two witness
// vouches, one of them the genesis witness, exactly as Apostille's CONTRACT §2 asks). Keys in ~/.config/finding/ (chmod 600, never
// printed). They seal the synthetic receipts the driver needs: honest answers, a cheater's spare draws, and (Grade B) forgeries.
export function notaryKey(name = 'fuzz-notary') {
  const f = path.join(os.homedir(), '.config/finding', name + '.json');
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
const LAB_PARAMS = { maxMergeSlots: 600, cosignWindow: 45, epochBatches: 2, notaryDelay: 2, measurementDelay: 2, batchSlots: 1, closeDelay: 10, vouchAge: 0 };
export const RING_QUICK = 16;
export const batchLeaf = b => sha256(Buffer.from([0]), 'APOSTILLE-BATCH-2', u64(b.seq), u32(b.size), b.root, u64(b.postedSlot), u8(b.cosigns), b.signersHash);
const LOG_SPACE_QUICK = 8 + 64 + 16 * 96 + 8 * 120;

export async function apostilleLab(h) {
  const { A, K, conn, authority, send } = h;
  const apda = (...s) => PublicKey.findProgramAddressSync(s.map(x => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : Buffer.from(x))), h.AID)[0];
  const domain = Buffer.from(anchor.utils.bytes.bs58.decode(await conn.getGenesisHash()));
  const A_PD = PublicKey.findProgramAddressSync([h.AID.toBuffer()], LOADER)[0];
  const must = async (name, ixs, signers = [authority]) => { const r = await send(ixs, signers); if (!r.ok) throw Error(`apostille ${name}: ${r.err}`); return r; };
  let cfg = await A.account.config.fetchNullable(K.A_CONFIG);
  if (cfg) throw Error('the fuzz chain is used once: start a fresh validator (zsh fuzz/chain/chain.sh)');
  await must('init_config', [await A.methods.initConfig([...domain]).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, witnessPool: K.apool(1), fidelity: K.apool(2), treasury: K.apool(3), programData: A_PD, systemProgram: SystemProgram.programId }).instruction()]);
  cfg = await A.account.config.fetch(K.A_CONFIG);
  const params = { ...cfg.params }; for (const [k, v] of Object.entries(LAB_PARAMS)) { if (!(k in params)) throw Error('apostille param ' + k); params[k] = typeof cfg.params[k] === 'number' ? v : new BN(v); }
  await must('set_params', [await A.methods.setParams(params).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG }).instruction()]);
  // witnesses, the genesis witness, a measurement
  const wit = [Keypair.generate(), Keypair.generate(), Keypair.generate()]; // witness_quorum is 3
  const NEEDS_OWNER = h.aidl.instructions.find(i => i.name === 'register_witness').accounts.some(a => a.name === 'owner_account');
  for (const w of wit) { await h.fund(w, 2); await must('register_witness', [await A.methods.registerWitness(authority.publicKey, new BN(100_000_000)).accountsPartial({ key: w.publicKey, ...(NEEDS_OWNER ? { ownerAccount: authority.publicKey } : {}), config: K.A_CONFIG, witness: apda('witness', w.publicKey), systemProgram: SystemProgram.programId }).instruction()], [w]); }
  await must('set_genesis_witness', [await A.methods.setGenesisWitness().accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, witness: apda('witness', wit[0].publicKey) }).instruction()]);
  const digest = sha256('finding fuzz measurement');
  const meas = apda('measurement', digest);
  await must('propose_measurement', [await A.methods.proposeMeasurement([...digest], 1, [...Buffer.alloc(20, 7)], [...sha256('image')]).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, measurement: meas, systemProgram: SystemProgram.programId }).instruction()]);
  const notaries = {};
  // B and A seal the walk's receipts; F (Grade B) seals one scripted case and is then faulted by its own equivocation
  for (const [name, grade, file] of [['B', 0, 'fuzz-notary'], ['A', 1, 'fuzz-notary-a'], ['F', 0, 'fuzz-notary-f']]) {
    const nk = notaryKey(file), log = Keypair.generate();
    const lamports = await conn.getMinimumBalanceForRentExemption(LOG_SPACE_QUICK);
    await must('propose_notary ' + name, [
      SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: log.publicKey, lamports, space: LOG_SPACE_QUICK, programId: h.AID }),
      await A.methods.proposeNotary(nk.pub, grade, [...(grade ? digest : Buffer.alloc(32))], [...sha256('quote ' + name)], authority.publicKey).accountsPartial({ admin: authority.publicKey, config: K.A_CONFIG, notary: K.notary(nk.pub), batchLog: log.publicKey, measurement: grade ? meas : null, systemProgram: SystemProgram.programId }).instruction(),
    ], [authority, log]);
    notaries[name] = { name, grade, key: nk, notary: K.notary(nk.pub), batchLog: log.publicKey, lastPosted: 0n, batches: new Map() };
  }
  await h.waitSlot((await h.slot()) + 4n);
  await must('activate_measurement', [await A.methods.activateMeasurement().accountsPartial({ measurement: meas }).instruction()]);
  for (const w of wit) await must('vouch_notary', [await A.methods.vouchNotary().accountsPartial({ key: w.publicKey, config: K.A_CONFIG, witness: apda('witness', w.publicKey), notary: notaries.A.notary }).instruction()], [w]);
  for (const g of ['B', 'F']) await must('activate_notary ' + g, [await A.methods.activateNotary().accountsPartial({ config: K.A_CONFIG, notary: notaries[g].notary, measurement: null }).instruction()]);
  await must('activate_notary A', [await A.methods.activateNotary().accountsPartial({ config: K.A_CONFIG, notary: notaries.A.notary, measurement: meas }).instruction()]);
  for (const n of Object.values(notaries)) { const acc = await A.account.notary.fetch(n.notary); if (acc.status !== 1 || acc.grade !== n.grade) throw Error(`notary ${n.name} not active at grade ${n.grade}`); }
  const acfg = await A.account.config.fetch(K.A_CONFIG);
  const lab = { domain, notaries, wit, cosignDelay: big(acfg.params.cosignDelay), epochBatches: acfg.params.epochBatches };
  /** seal receipts into the next batch of notary `g` ('A' | 'B') and post its head; returns [{receipt, leaf, proof, seq, index, notary, batchLog, grade}] */
  lab.seal = async (receipts, g = 'B') => {
    const N = notaries[g], nk = N.key;
    const nn = await A.account.notary.fetch(N.notary);
    const seq = big(nn.nextSeq);
    // fold every full epoch first so the ring never needs an unfolded slot (FoldFirst)
    const E = BigInt(nn.epochBatches); let folded = big(nn.epochsFolded);
    while ((folded + 1n) * E <= seq) {
      // an epoch folds once the cosign window of its last batch has closed (Apostille E2): wait for it
      for (let t = 0; ; t++) {
        const r = await send([await A.methods.foldEpoch(new BN(folded.toString())).accountsPartial({ payer: authority.publicKey, config: K.A_CONFIG, notary: N.notary, batchLog: N.batchLog, epoch: K.epoch(nk.pub, folded), systemProgram: SystemProgram.programId }).instruction()], [authority]);
        if (r.ok) break;
        if (!/EpochNotReady/.test(r.err) || t > 60) throw Error('apostille fold_epoch: ' + r.err);
        await h.waitSlot((await h.slot()) + 5n);
      }
      folded++;
    }
    const bytes = receipts.map((r, i) => encodeReceipt({ ...r, notary: nk.pub.toBuffer(), batch_seq: seq, leaf_index: i, flags: ((r.flags ?? 2) & ~0x18) | (N.grade << 3) }));
    const leaves = bytes.map(leafOf), root = mth(leaves);
    const afters = receipts.map(r => BigInt(r.after_slot));
    const first = afters.reduce((a, b) => (b < a ? b : a)), last = afters.reduce((a, b) => (b > a ? b : a));
    while ((await h.slot()) < last + 1n || (await h.slot()) < N.lastPosted + 2n) await sleep(60);
    const msg = Buffer.concat([Buffer.from('APOSTILLE-HEAD-2'), h.AID.toBuffer(), domain, nk.pub.toBuffer(), u64(seq), u32(leaves.length), root, u64(first), u64(last)]);
    const r = await must('post_batch', [
      Ed25519Program.createInstructionWithPublicKey({ publicKey: nk.pub.toBytes(), message: msg, signature: nk.sign(msg) }),
      await A.methods.postBatch(new BN(seq.toString()), [...root], leaves.length, new BN(first.toString()), new BN(last.toString())).accountsPartial({ payer: authority.publicKey, config: K.A_CONFIG, notary: N.notary, batchLog: N.batchLog, instructions: IXS_SYSVAR }).instruction(),
    ]);
    N.lastPosted = BigInt(r.slot);
    N.batches.set(seq, { seq, size: leaves.length, root, postedSlot: BigInt(r.slot), cosigns: 0, signersHash: Buffer.alloc(32), bytes, leaves, first, last });
    return bytes.map((b, i) => ({ receipt: b, leaf: leaves[i], proof: proof(i, leaves), seq, index: i, notary: N.notary, batchLog: N.batchLog, grade: N.grade, g }));
  };
  const noise = async () => ({ provider_id: 1, endpoint_id: 1, model_requested: 'noise', model_reported: 'noise', request_commit: crypto.randomBytes(32), response_commit: crypto.randomBytes(32), after_slot: await h.slot() });
  /** every witness cosigns batch `seq` of notary g: each shows the receipt at its sample index (seed = the SlotHashes hash of the oldest slot ≥ posted + cosign_delay) */
  lab.cosign = async (g, seq) => {
    const N = notaries[g], b = N.batches.get(seq);
    await h.waitSlot(b.postedSlot + lab.cosignDelay + 2n);
    for (const w of wit) {
      const sh = (await conn.getAccountInfo(SLOT_HASHES, 'confirmed')).data, cnt = Number(sh.readBigUInt64LE(0));
      let best = null;
      for (let i = 0; i < cnt; i++) { const sl = sh.readBigUInt64LE(8 + i * 40); if (sl >= b.postedSlot + lab.cosignDelay && (best === null || sl < best.slot)) best = { slot: sl, hash: Buffer.from(sh.subarray(16 + i * 40, 48 + i * 40)) }; }
      if (!best) throw Error('cosign: no seed in SlotHashes');
      const idx = sha256('APOSTILLE-COSIGN-2', best.hash, b.root, w.publicKey.toBuffer()).readUInt32LE(0) % b.size;
      await must('cosign', [await A.methods.cosign(new BN(seq.toString()), b.bytes[idx], proof(idx, b.leaves).map(x => [...x])).accountsPartial({ key: w.publicKey, config: K.A_CONFIG, witness: apda('witness', w.publicKey), notary: N.notary, batchLog: N.batchLog, witnessPool: K.apool(1), slotHashes: SLOT_HASHES }).instruction()], [w]);
      b.cosigns++; b.signersHash = sha256(b.signersHash, w.publicKey.toBuffer());
    }
  };
  /** post batches until the ring of notary g no longer holds `seq` and its epoch is folded */
  lab.evict = async (g, seq) => {
    const N = notaries[g], E = BigInt(lab.epochBatches);
    for (;;) {
      const nn = await A.account.notary.fetch(N.notary);
      if (big(nn.nextSeq) > seq + BigInt(RING_QUICK) && big(nn.epochsFolded) > seq / E) return;
      await lab.seal([await noise(), await noise()], g);
    }
  };
  /** the epoch proof of batch `seq` for the answer payload: u8 1 ‖ u32 size ‖ u64 posted_slot ‖ u8 cosigns ‖ signers_hash ‖ u8 n ‖ path */
  lab.epochProof = (g, seq) => {
    const N = notaries[g], E = BigInt(lab.epochBatches), n = seq / E, b = N.batches.get(seq);
    const leaves = []; for (let q = n * E; q < (n + 1n) * E; q++) leaves.push(batchLeaf(N.batches.get(q)));
    const path = proof(Number(seq - n * E), leaves);
    return { account: K.epoch(N.key.pub, n), bytes: Buffer.concat([u8(1), u32(b.size), u64(b.postedSlot), u8(b.cosigns), b.signersHash, u8(path.length), ...path]) };
  };
  /** the notary equivocates: a second signed head for an already posted seq with another root; anyone proves it, the notary is faulted from that seq */
  lab.fault = async (g, seq) => {
    const N = notaries[g], b = N.batches.get(seq), nk = N.key, root2 = sha256('another root', u64(seq));
    const msg = Buffer.concat([Buffer.from('APOSTILLE-HEAD-2'), h.AID.toBuffer(), domain, nk.pub.toBuffer(), u64(seq), u32(b.size), root2, u64(b.first), u64(b.last)]);
    await must('prove_equivocation', [
      Ed25519Program.createInstructionWithPublicKey({ publicKey: nk.pub.toBytes(), message: msg, signature: nk.sign(msg) }),
      await A.methods.proveEquivocation(new BN(seq.toString()), { size: b.size, root: [...root2], firstAfterSlot: new BN(b.first.toString()), lastAfterSlot: new BN(b.last.toString()) }, null, null).accountsPartial({ prover: authority.publicKey, recipient: authority.publicKey, config: K.A_CONFIG, notary: N.notary, batchLog: N.batchLog, fidelity: K.apool(2), instructions: IXS_SYSVAR, epoch: null }).instruction(),
    ]);
    N.faulted = seq;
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
export const answerPayload = (sealed, resp, epoch = null) => Buffer.concat([u16(sealed.receipt.length), sealed.receipt, u8(sealed.proof.length), ...sealed.proof, epoch ?? u8(0), u32(resp.length), resp]);
