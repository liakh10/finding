/* What the suite, launch.mjs and wind-down.mjs share: the RPC (a Helius site key that answers, else publicnode; --url for a rehearsal),
   the dev key (a solana-cli JSON array or the base58 string Phantom exports), the `finding` client from its IDL (PDAs, Record and answer
   buffer helpers), the vendored `apostille` client (PDAs, BatchLog reader, Ed25519 heads) for local suites, a sender that simulates first
   and resends until confirmed, and sol-ops for the program (deployed from a staging folder holding only its .so, keypair and IDL). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const web3 = require('@solana/web3.js');
export const anchor = require('@coral-xyz/anchor');
const bs58m = require('bs58'), bs58 = bs58m.default || bs58m;
export { bs58 };
const { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, Ed25519Program, SystemProgram } = web3;

export const here = path.dirname(fileURLToPath(import.meta.url));
export const SITE = path.resolve(here, '..');
export const OPS = path.resolve(SITE, '..', '_solkit', 'ops');
export const VENDOR = path.resolve(SITE, 'vendor', 'apostille');
export const argv = process.argv.slice(2);
export const flag = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
export const has = n => argv.includes('--' + n);
export const home = p => String(p).replace(/^~(?=$|\/)/, os.homedir());
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const t = () => new Date().toLocaleTimeString();
export const sol = l => (Number(l) / 1e9).toFixed(4);
export const hideKey = s => String(s).replace(/api-key=[\w-]+/g, 'api-key=…');
export function guard() {
  const scrub = e => hideKey((e && (e.stack || e.message)) || e);
  process.on('uncaughtException', e => { console.log('\n  stopped: ' + scrub(e) + '\n'); process.exit(1); });
  process.on('unhandledRejection', e => { console.log('\n  stopped: ' + scrub(e) + '\n'); process.exit(1); });
}

export async function pickUrl() {
  if (flag('url', '')) return flag('url', '');
  const keys = (() => { try { return fs.readFileSync(path.join(os.homedir(), '.config/helius/site_keys'), 'utf8').split(/\s+/).filter(Boolean); } catch { return []; } })();
  for (const k of [...keys].sort(() => Math.random() - 0.5)) {
    try { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${k}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"getSlot"}', signal: AbortSignal.timeout(8000) }); if (r.ok && !(await r.json()).error) return `https://mainnet.helius-rpc.com/?api-key=${k}`; } catch {}
  }
  return 'https://solana-rpc.publicnode.com';
}
export const isLocal = url => /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
export const connOf = url => new Connection(url, 'confirmed');

export function loadKey(file) {
  const raw = fs.readFileSync(home(file), 'utf8').trim();
  return Keypair.fromSecretKey(raw.startsWith('[') ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
}
/* the PUBLIC key of a key file (a JSON array), never its secret */
export function pubOf(file) {
  try { const a = JSON.parse(fs.readFileSync(home(file), 'utf8')); return new PublicKey(Uint8Array.from(a.slice(32, 64))); } catch { return null; }
}

const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const POOL = { witness: 1, fidelity: 2, treasury: 3 };
export const RINGS = { launch: { ring: 1024, cring: 64 }, quick: { ring: 16, cring: 8 } };
export const batchLogSpace = (build = 'launch') => 8 + 64 + RINGS[build].ring * 96 + RINGS[build].cring * 120;

/* the `apostille` client: PDAs, the BatchLog reader and instruction builders from the committed IDL (this wallet object never signs) */
export function makeAp(conn, payer, idlFile = path.join(VENDOR, 'apostille.json')) {
  const idl = JSON.parse(fs.readFileSync(idlFile, 'utf8'));
  const wallet = { publicKey: payer, signTransaction: async x => x, signAllTransactions: async x => x };
  const program = new anchor.Program(idl, new anchor.AnchorProvider(conn, wallet, { commitment: 'confirmed' }));
  const PID = program.programId;
  const pda = (...s) => PublicKey.findProgramAddressSync(s, PID)[0];
  const pk = x => new PublicKey(x).toBuffer();
  const K = {
    config: pda(Buffer.from('config')),
    pool: kind => pda(Buffer.from('pool'), Buffer.from([kind])),
    notary: key => pda(Buffer.from('notary'), pk(key)),
    measurement: digest => pda(Buffer.from('measurement'), Buffer.from(digest)),
    epoch: (key, n) => pda(Buffer.from('epoch'), pk(key), u64(n)),
    witness: key => pda(Buffer.from('witness'), pk(key)),
    tab: (owner, id) => pda(Buffer.from('tab'), pk(owner), u64(id)),
    holder: owner => pda(Buffer.from('holder'), pk(owner)),
    programData: PublicKey.findProgramAddressSync([PID.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0],
    instructions: web3.SYSVAR_INSTRUCTIONS_PUBKEY,
  };
  const fetch = async (kind, addr) => { try { return await program.account[kind].fetch(addr, 'confirmed'); } catch { return null; } };
  /* BatchLog entries by hand (CONTRACT §1) */
  async function batchLog(addr) {
    const info = await conn.getAccountInfo(new PublicKey(addr), 'confirmed');
    if (!info) return null;
    const d = info.data, ring = d.readUInt32LE(40), cring = d.readUInt32LE(44);
    const entry = seq => { const at = 72 + (Number(seq) % ring) * 96; return { seq: d.readBigUInt64LE(at), root: d.subarray(at + 8, at + 40), size: d.readUInt32LE(at + 40), cosigns: d[at + 44], posted: d[at + 45] === 1, postedSlot: d.readBigUInt64LE(at + 48), signersHash: d.subarray(at + 56, at + 88), bondSum: d.readBigUInt64LE(at + 88) }; };
    const cosign = seq => { const at = 72 + ring * 96 + (Number(seq) % cring) * 120; const n = d[at + 72]; return { seq: d.readBigUInt64LE(at), signers: [...Array(n).keys()].map(i => d.readUInt32LE(at + 8 + 4 * i)), n, earned: d[at + 73], budget: d.readBigUInt64LE(at + 80), seed: d.subarray(at + 88, at + 120) }; };
    const find = seq => { const e = entry(seq); return e.posted && e.seq === BigInt(seq) ? e : null; };
    return { notary: new PublicKey(d.subarray(8, 40)), ring, cring, entry, cosign, find, size: d.length };
  }
  /* an Ed25519 precompile instruction in the one layout the program accepts (key 16, sig 48, msg 112, indexes 0xFFFF) */
  const ed25519 = (kp, msg) => Ed25519Program.createInstructionWithPrivateKey({ privateKey: kp.secretKey, message: Buffer.from(msg) });
  const ed25519Sig = (pub, sig, msg) => Ed25519Program.createInstructionWithPublicKey({ publicKey: new PublicKey(pub).toBuffer(), signature: Buffer.from(sig), message: Buffer.from(msg) });
  /* the BatchLog account: made by the client (owner = this program), bound by propose_notary in the same transaction */
  async function createBatchLogIx(payerKey, logKey, build = 'launch') {
    const space = batchLogSpace(build);
    return SystemProgram.createAccount({ fromPubkey: payerKey, newAccountPubkey: logKey, lamports: await conn.getMinimumBalanceForRentExemption(space), space, programId: PID });
  }
  /* AP-16: the cosign sample seed of a batch: kept in its cosign entry from the first cosign, else read from the SlotHashes sysvar
     (the hash of the oldest slot >= posted_slot + cosign_delay); null while that slot is not in the sysvar yet */
  async function sampleSeed(logAddr, seq, cosignDelay) {
    const L = await batchLog(logAddr), e = L && L.find(seq);
    if (!e) return null;
    const c = L.cosign(seq);
    if (c.seq === BigInt(seq) && c.seed.some(x => x)) return Buffer.from(c.seed);
    const sh = (await conn.getAccountInfo(web3.SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed')).data;
    const n = Number(sh.readBigUInt64LE(0)), target = e.postedSlot + BigInt(cosignDelay);
    let found = null;
    for (let i = 0; i < n; i++) { const s = sh.readBigUInt64LE(8 + 40 * i); if (s < target) return found; found = Buffer.from(sh.subarray(16 + 40 * i, 48 + 40 * i)); if (s === target) return found; }
    return null;
  }
  /* verify's return data (Borsh VerifyResult) from a simulation or a transaction's meta */
  const decodeVerify = b64 => program.coder.types.decode('verifyResult', Buffer.from(b64, 'base64'));
  return { program, idl, PID, K, fetch, batchLog, sampleSeed, ed25519, ed25519Sig, createBatchLogIx, decodeVerify, m: program.methods };
}

/* send: simulated first (a refusal stops with the program's logs), resent until confirmed, re-signed when its blockhash expires */
export function makeSender(conn, payer, { local = false, dry = false, signer = null, quiet = false, spent = null } = {}) {
  return async function send(ixs, label, { extra = [], units = 400_000 } = {}) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: local ? 0 : 200_000 }), ...ixs] }).compileToV0Message());
    if (!dry) tx.sign([signer, ...extra]);
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: dry });
    if (sim.value.err) { const e = Error(`${label} REFUSED ${JSON.stringify(sim.value.err)}\n    ${(sim.value.logs || []).slice(-8).join('\n    ')}`); e.refused = true; e.logs = sim.value.logs || []; throw e; }
    if (dry) { if (!quiet) console.log(`  ${label}: simulation ok (${sim.value.unitsConsumed} CU)`); return null; }
    const raw = tx.serialize();
    const sig = await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 5 });
    for (let i = 0; ; i++) {
      await sleep(local ? 300 : 1500);
      const st = (await conn.getSignatureStatuses([sig])).value[0];
      if (st && st.confirmationStatus && st.confirmationStatus !== 'processed') { if (st.err) throw Error(`${label} FAILED ${JSON.stringify(st.err)}`); break; }
      if ((await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) { if (!quiet) console.log(`  ${label}: expired, sending it again`); return send(ixs, label, { extra, units }); }
      if (i % 2 === 1) await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
    if (!quiet) console.log(`  ${t()}  ${label}  ${sig}${spent ? await spent() : ''}`);
    return sig;
  };
}

/* the `finding` client: PDAs and instruction builders from the committed IDL (this wallet object never signs) */
export function makeFof(conn, payer, idlFile = path.join(here, 'idl', 'finding.json')) {
  const idl = JSON.parse(fs.readFileSync(idlFile, 'utf8'));
  const wallet = { publicKey: payer, signTransaction: async x => x, signAllTransactions: async x => x };
  const program = new anchor.Program(idl, new anchor.AnchorProvider(conn, wallet, { commitment: 'confirmed' }));
  const PID = program.programId;
  const pda = (...s) => PublicKey.findProgramAddressSync(s, PID)[0];
  const pk = x => new PublicKey(x).toBuffer();
  const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const K = {
    config: pda(Buffer.from('config')),
    reviewFund: pda(Buffer.from('pool'), Buffer.from([1])),
    treasury: pda(Buffer.from('pool'), Buffer.from([2])),
    template: hash => pda(Buffer.from('template'), Buffer.from(hash)),
    bench: id => pda(Buffer.from('bench'), u16(id)),
    clerk: key => pda(Buffer.from('clerk'), pk(key)),
    roll: (provider, page = 0) => pda(Buffer.from('roll'), u16(provider), u16(page)),
    record: (asker, nonce) => pda(Buffer.from('record'), pk(asker), u64(nonce)),
    case: (asker, nonce) => pda(Buffer.from('case'), pk(asker), u64(nonce)),
    finding: c => pda(Buffer.from('finding'), pk(c)),
    review: c => pda(Buffer.from('review'), pk(c)),
    take: (c, seat, clerk) => pda(Buffer.from('take'), pk(c), Buffer.from([seat]), pk(clerk)),
    answer: (c, seat, owner) => pda(Buffer.from('answer'), pk(c), Buffer.from([seat]), pk(owner)),
    callback: c => pda(Buffer.from('callback'), pk(c)),
    eventAuthority: pda(Buffer.from('__event_authority')),
    programData: PublicKey.findProgramAddressSync([PID.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0],
    slotHashes: web3.SYSVAR_SLOT_HASHES_PUBKEY,
    instructions: web3.SYSVAR_INSTRUCTIONS_PUBKEY,
  };
  const fetch = async (kind, addr) => { try { return await program.account[kind].fetch(addr, 'confirmed'); } catch { return null; } };
  /* the Record's hand layout v2 (CONTRACT §1): header 168 bytes (FOFREC02), Record bytes v1, the escaped prompt */
  async function record(addr) {
    const info = await conn.getAccountInfo(new PublicKey(addr), 'confirmed');
    if (!info) return null;
    const d = info.data, raw = d.readUInt32LE(84), pl = d.readUInt32LE(88), H = 168;
    return { asker: new PublicKey(d.subarray(8, 40)), payer: new PublicKey(d.subarray(40, 72)), nonce: d.readBigUInt64LE(72), state: d[80], prep: d[82], rawLen: raw, promptLen: pl, case: new PublicKey(d.subarray(92, 124)), hash: d.subarray(124, 156), cursor: d.readUInt32LE(156), out: d.readUInt32LE(160), raw: d.subarray(H, H + raw), prompt: d.subarray(H + raw, H + raw + pl), size: d.length };
  }
  /* an answer buffer payload: u16 receipt_len ‖ receipt ‖ u8 n ‖ proof ‖ u8 has_epoch [‖ u32 size ‖ u64 posted ‖ u8 cosigns ‖ 32 signers ‖ u8 n ‖ path] ‖ u32 len ‖ resp */
  function payload(receipt, proof, resp = Buffer.alloc(0), epoch = null) {
    const parts = [u16(receipt.length), Buffer.from(receipt), Buffer.from([proof.length]), ...proof.map(p => Buffer.from(p))];
    if (epoch) { const b = Buffer.alloc(4 + 8 + 1); b.writeUInt32LE(epoch.batchSize); b.writeBigUInt64LE(BigInt(epoch.postedSlot), 4); b[12] = epoch.cosigns; parts.push(Buffer.from([1]), b, Buffer.from(epoch.signersHash), Buffer.from([epoch.path.length]), ...epoch.path.map(p => Buffer.from(p))); }
    else parts.push(Buffer.from([0]));
    const l = Buffer.alloc(4); l.writeUInt32LE(resp.length);
    return Buffer.concat([...parts, l, Buffer.from(resp)]);
  }
  /* prepare_record until the prompt is ready (FZ-16: at most `chunk` record-text bytes per call; signed by the asker, FF-34). `ix` builds
     the instruction for one call (default: the asker signs directly; a program asker passes its own CPI wrapper) */
  async function prepare(send, asker, nonce, chunk = 3072, ix = null) {
    const addr = K.record(asker, nonce);
    for (let i = 0; i < 64; i++) {
      const r = await record(addr);
      if (r.prep === 2) return i;
      await send([ix ? await ix(chunk) : await program.methods.prepareRecord(new anchor.BN(nonce.toString()), chunk).accountsPartial({ asker, record: addr }).instruction()], 'prepare record');
    }
    throw Error('prepare_record did not finish');
  }
  /* R3-03: the bound a draw names: the entries of `provider`'s roll created before slot T (roll pages: 220 entries, created @7,072) */
  const ROLL = { page: 220, createdAt: 32 + 32 * 220, totalAt: 16 };
  async function rollBound(provider, T) {
    const p0 = await conn.getAccountInfo(K.roll(provider, 0), 'confirmed');
    if (!p0) return 0;
    const total = p0.data.readUInt32LE(ROLL.totalAt);
    let n = 0;
    for (let page = 0; page * ROLL.page < total; page++) {
      const d = page === 0 ? p0.data : (await conn.getAccountInfo(K.roll(provider, page), 'confirmed')).data;
      for (let i = 0; i < ROLL.page && page * ROLL.page + i < total; i++) if (d.readUInt32LE(ROLL.createdAt + 4 * i) < T) n++; else return n;
    }
    return n;
  }
  async function assignBounds(caseKey, reviewKey = null) {
    const c = await fetch('case', caseKey);
    const r = reviewKey ? await fetch('review', reviewKey) : null;
    const T = r ? Number(r.requestSlot) + 2 : Number(c.askSlot) + 2;
    return Promise.all((r ? r.seats : c.seats).map(s => rollBound(s.provider, T)));
  }
  async function redesignateBound(caseKey, code) {
    const c = await fetch('case', caseKey);
    const s = code >= 16 ? (await fetch('review', K.review(caseKey))).seats[code - 16] : c.seats[code];
    const third = s.needed === 3 && s.drawn[2].equals(PublicKey.default) && s.status === 5;
    return rollBound(s.provider, third ? Number(s.drawnSlot) + 1 : Number(s.drawnSlot) + Number(c.designatedSlots));
  }
  /* R5-01: the roll pages set_cap(on) needs (page 0 and the page of the clerk's own entry, of the free-list head, or of the append
     position) and the ones exit_clerk needs (page 0 and the entry's page of every provider the clerk has an entry in), writable */
  const NO_POS = 0xffffffff, FREE_AT = 28;
  const rw = pubkey => ({ pubkey, isWritable: true, isSigner: false });
  async function capPages(provider, key) {
    const k = await fetch('clerk', K.clerk(key));
    const p0 = await conn.getAccountInfo(K.roll(provider, 0), 'confirmed');
    const own = k ? k.rollPos[provider] : NO_POS;
    const pos = own !== NO_POS ? own : p0 && p0.data.readUInt32LE(FREE_AT) !== NO_POS ? p0.data.readUInt32LE(FREE_AT) : p0 ? p0.data.readUInt32LE(ROLL.totalAt) : 0;
    const page = Math.floor(pos / ROLL.page);
    return [...new Set([0, page])].map(g => rw(K.roll(provider, g)));
  }
  async function exitPages(key) {
    const k = await fetch('clerk', K.clerk(key));
    const out = [];
    if (k) k.rollPos.forEach((pos, p) => { if (pos !== NO_POS) for (const g of new Set([0, Math.floor(pos / ROLL.page)])) out.push(rw(K.roll(p, g))); });
    return out;
  }
  return { program, idl, PID, K, fetch, record, payload, prepare, rollBound, assignBounds, redesignateBound, capPages, exitPages, NO_POS, m: program.methods };
}

/* a staging folder for the program, shaped as sol-ops expects: <dir>/program/target/{deploy,idl} */
export function stage(name = 'finding') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ff-${name}-`));
  const dep = path.join(dir, 'program', 'target', 'deploy'), idl = path.join(dir, 'program', 'target', 'idl');
  fs.mkdirSync(dep, { recursive: true }); fs.mkdirSync(idl, { recursive: true });
  const src = path.join(here, 'target', 'deploy');
  if (!fs.existsSync(path.join(src, name + '.so'))) throw Error(`no target/deploy/${name}.so: build the program first (zsh test/build.sh)`);
  fs.copyFileSync(path.join(src, name + '.so'), path.join(dep, name + '.so'));
  const kp = fs.existsSync(path.join(src, name + '-keypair.json')) ? path.join(src, name + '-keypair.json') : path.join(os.homedir(), '.config', 'finding', `${name}-program-keypair.json`);
  fs.copyFileSync(kp, path.join(dep, name + '-keypair.json'));
  fs.chmodSync(path.join(dep, name + '-keypair.json'), 0o600);
  fs.copyFileSync(path.join(here, 'idl', name + '.json'), path.join(idl, name + '.json'));
  return { dir, done() { fs.rmSync(dir, { recursive: true, force: true }); } };
}

/* sol-ops <cmd> for the program (deploy or close), the key file as given; returns its exit status and the tail of its output */
export function solOps(cmd, keyFile, url, extraArgs = [], name = 'finding') {
  const s = stage(name);
  try {
    const r = spawnSync('node', ['sol-ops.mjs', cmd, '--project', s.dir, '--keypair', home(keyFile), '--url', url, '--yes', ...(isLocal(url) ? ['--fee', '0'] : []), ...extraArgs], { cwd: OPS, encoding: 'utf8', timeout: 3_600_000 });
    const out = hideKey((r.stdout || '') + (r.stderr || ''));
    return { status: r.status, tail: out.split('\n').filter(l => l.trim()).slice(-6).map(l => '    ' + l.trim()).join('\n') };
  } finally { s.done(); }
}

/* the program's upgrade authority: undefined = not deployed, 'closed' = closed for good, null = frozen */
export async function authorityOf(conn, id) {
  const p = await conn.getAccountInfo(id);
  if (!p) return undefined;
  const pd = await conn.getAccountInfo(new PublicKey(p.data.subarray(4, 36)));
  if (!pd || pd.data.length < 45) return 'closed';
  return pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)) : null;
}
