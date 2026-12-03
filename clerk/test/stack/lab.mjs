#!/usr/bin/env node
/* The clerk part's local Apostille: Apostille's program (its quick build, read-only copy) on this part's validator, a Grade B lab
   notary, and a relay that posts the gateway's signed batch heads and folds epochs. LOCAL ONLY: refuses any RPC that is not
   127.0.0.1/localhost. Apostille's own batcher is used as soon as it signs APOSTILLE-HEAD-2; this relay only forwards the head the
   gateway signed (it holds no notary key) and never changes a byte of it.
     node test/stack/lab.mjs setup  --run <dir>    init_config(domain) + quick params + propose/activate the lab notary; writes <run>/lab.json
     node test/stack/lab.mjs relay  --run <dir>    posts closed heads in seq order, folds full epochs; loops until killed
   Keys: the lab notary key lives in ~/.config/finding/lab-notary.json (chmod 600, never printed); the run's admin/payer keys in <run>/keys. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import web3 from '@solana/web3.js';
import { IdlCoder } from '../../lib/idl.mjs';
import { u64le } from '../../lib/bytes.mjs';
import { b58encode, b58decode } from '../../lib/b58.mjs';
import { loadApostilleIdl } from '../../lib/apostille.mjs';

const { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, Ed25519Program, ComputeBudgetProgram, LAMPORTS_PER_SOL } = web3;
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const cmd = argv[0];
const run = opt('run', process.env.FOF_CLERK_RUN);
const RPC = opt('rpc', process.env.FOF_RPC || 'http://127.0.0.1:32899');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) { console.error('local validator only'); process.exit(2); }
if (!run) { console.error('--run <dir> required'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = m => process.stdout.write(`[lab] ${m}\n`);

const idl = loadApostilleIdl(opt('idl', process.env.FOF_APOSTILLE_IDL));
const conn = new Connection(RPC, 'confirmed');
const PROGRAM = new PublicKey(idl.address);
const coder = new IdlCoder(idl);
const pda = (...s) => PublicKey.findProgramAddressSync(s.map(x => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : Buffer.from(x))), PROGRAM)[0];
const CONFIG = pda('config');
const pool = k => pda('pool', Uint8Array.of(k));
const notaryPda = k => pda('notary', new PublicKey(k));
const ix = (name, args, accounts) => { const { data, keys } = coder.instruction(name, args, accounts); return new TransactionInstruction({ programId: PROGRAM, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }); };
async function decoded(name, addr) { const a = await conn.getAccountInfo(addr, 'confirmed'); return a && a.owner.equals(PROGRAM) ? coder.account(name, new Uint8Array(a.data)) : null; }
async function send(ixs, signers, cu = 0) {
  for (let t = 0; ; t++) {
    try {
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
      const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight });
      if (cu) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: cu }));
      tx.add(...ixs); tx.sign(...signers);
      const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
      const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
      if (r.value.err) throw Object.assign(new Error(JSON.stringify(r.value.err)), { chain: true });
      return sig;
    } catch (e) {
      if (e.chain || /custom program error|Error Code/.test(String(e.message) + (e.logs || []).join(' ')) || t >= 3) { e.message += ' ' + (e.logs || []).slice(-6).join(' | '); throw e; }
      await sleep(500 * (t + 1));
    }
  }
}
function keyFile(f) {
  if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 }); }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
}
const runKey = n => keyFile(path.join(run, 'keys', `${n}.json`));
async function fund(kp, sol = 20) { if ((await conn.getBalance(kp.publicKey, 'confirmed')) < sol * LAMPORTS_PER_SOL / 2) { const s = await conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL); await conn.confirmTransaction(s, 'confirmed'); } }

/** the lab notary key (gateway format: JSON array of seed32 ‖ pub32), made once, chmod 600, never printed */
export function labNotaryFile() {
  const f = process.env.FOF_LAB_NOTARY_KEY || path.join(os.homedir(), '.config/finding/lab-notary.json');
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const k = crypto.generateKeyPairSync('ed25519').privateKey;
    const seed = k.export({ format: 'der', type: 'pkcs8' }).subarray(16);
    const pub = crypto.createPublicKey(k).export({ format: 'der', type: 'spki' }).subarray(12);
    fs.writeFileSync(f, JSON.stringify([...seed, ...pub]), { mode: 0o600 });
  }
  fs.chmodSync(f, 0o600);
  const a = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { file: f, pub: b58encode(Uint8Array.from(a.slice(32, 64))) };
}

// quick-build lab params: windows of a few slots so notaries activate at once and epochs fold early (Apostille's drill values)
const LAB_PARAMS = { max_merge_slots: 600n, cosign_window: 40n, epoch_batches: 2, notary_delay: 2n, measurement_delay: 2n, batch_slots: 3n, close_delay: 10n, vouch_age: 2n };
// FOF_LAB_GRADE=A (default): the lab key is registered on THIS LOCAL chain as a Grade A notary (a lab measurement and two lab witnesses
// vouch for it), while the gateway still runs in Grade B mode (its receipts claim B, verify returns the registered grade). Only so the
// finding program's FF-24 rule (only Grade A evidence slashes) can be drilled locally; never a statement about any real notary.
const LAB_GRADE = (process.env.FOF_LAB_GRADE || 'A').toUpperCase() === 'B' ? 0 : 1;
const LOG_SPACE_QUICK = 8 + 64 + 16 * 96 + 8 * 120;

async function setup() {
  const admin = keyFile(path.join(run, 'authority.json'));
  const ops = runKey('ops');
  await fund(admin, 50); await fund(ops, 50);
  const domain = b58decode(await conn.getGenesisHash());
  let cfg = await decoded('Config', CONFIG);
  if (!cfg) {
    const programData = PublicKey.findProgramAddressSync([PROGRAM.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0];
    await send([ix('init_config', { domain }, { admin: admin.publicKey, config: CONFIG, witness_pool: pool(1), fidelity: pool(2), treasury: pool(3), program_data: programData, system_program: SystemProgram.programId })], [admin]);
    cfg = await decoded('Config', CONFIG);
    await send([ix('set_params', { params: { ...cfg.params, ...LAB_PARAMS } }, { admin: admin.publicKey, config: CONFIG })], [admin]);
    cfg = await decoded('Config', CONFIG);
    say(`apostille config: domain ${b58encode(cfg.domain)}`);
  }
  const lab = labNotaryFile();
  let n = await decoded('Notary', notaryPda(lab.pub));
  let batchLog = n ? new PublicKey(n.batch_log) : null;
  let labMeasurement = null;
  if (!n) {
    const log = Keypair.generate();
    const rent = await conn.getMinimumBalanceForRentExemption(LOG_SPACE_QUICK);
    let digest = new Uint8Array(32), measurement = null;
    if (LAB_GRADE === 1) {
      digest = crypto.createHash('sha256').update('FOF-LAB-MEASUREMENT-1' + lab.pub).digest();
      measurement = pda('measurement', digest);
      if (!(await decoded('Measurement', measurement))) {
        await send([ix('propose_measurement', { digest, platform: 1, source_commit: new Uint8Array(20), build_hash: new Uint8Array(32) }, { admin: admin.publicKey, config: CONFIG, measurement, system_program: SystemProgram.programId })], [admin]);
        const m = await decoded('Measurement', measurement);
        for (;;) { if (BigInt(await conn.getSlot('confirmed')) >= BigInt(m.active_after_slot)) break; await sleep(200); }
        await send([ix('activate_measurement', {}, { measurement })], [ops]);
      }
      for (const [i, w] of [runKey('w1'), runKey('w2')].entries()) {
        await fund(w, 5);
        if (!(await decoded('Witness', pda('witness', w.publicKey)))) {
          await send([ix('register_witness', { owner: w.publicKey, bond: BigInt(LAMPORTS_PER_SOL / 5) }, { key: w.publicKey, owner_account: w.publicKey, config: CONFIG, witness: pda('witness', w.publicKey), system_program: SystemProgram.programId })], [w]);
          if (i === 0) await send([ix('set_genesis_witness', {}, { admin: admin.publicKey, config: CONFIG, witness: pda('witness', w.publicKey) })], [admin]);
        }
      }
      const s0 = BigInt(await conn.getSlot('confirmed')); while (BigInt(await conn.getSlot('confirmed')) < s0 + 3n) await sleep(150);
    }
    await send([
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: log.publicKey, lamports: rent, space: LOG_SPACE_QUICK, programId: PROGRAM }),
      ix('propose_notary', { key: new PublicKey(lab.pub), grade: LAB_GRADE, measurement: digest, quote_hash: new Uint8Array(32), ops_payer: ops.publicKey },
        { admin: admin.publicKey, config: CONFIG, notary: notaryPda(lab.pub), batch_log: log.publicKey, measurement, system_program: SystemProgram.programId }),
    ], [admin, log]);
    if (LAB_GRADE === 1) for (const w of [runKey('w1'), runKey('w2')]) await send([ix('vouch_notary', {}, { key: w.publicKey, config: CONFIG, witness: pda('witness', w.publicKey), notary: notaryPda(lab.pub) })], [w]);
    labMeasurement = measurement;
    batchLog = log.publicKey;
    n = await decoded('Notary', notaryPda(lab.pub));
  }
  while (n.status === 0) {
    for (;;) { if (BigInt(await conn.getSlot('confirmed')) >= BigInt(n.activate_after_slot)) break; await sleep(200); }
    await send([ix('activate_notary', {}, { config: CONFIG, notary: notaryPda(lab.pub), measurement: n.grade ? pda('measurement', n.measurement) : null })], [ops]);
    n = await decoded('Notary', notaryPda(lab.pub));
  }
  const out = { rpc: RPC, apostille_program: PROGRAM.toBase58(), domain: b58encode(cfg.domain), notary: lab.pub, notary_key_file: lab.file, batch_log: batchLog.toBase58(), grade_on_chain: n.grade ? 'A (lab registration, gateway runs Grade B)' : 'B', gateway_mode: 'B', epoch_batches: n.epoch_batches };
  fs.writeFileSync(path.join(run, 'lab.json'), JSON.stringify(out, null, 1));
  say(`lab notary ${lab.pub} active (on-chain grade ${n.grade ? 'A, lab registration' : 'B'}; gateway Grade B mode), batch log ${batchLog.toBase58()}`);
}

const headMsg = (domain, notary, h) => Buffer.concat([Buffer.from('APOSTILLE-HEAD-2'), PROGRAM.toBuffer(), Buffer.from(domain), new PublicKey(notary).toBuffer(), u64le(BigInt(h.seq)), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(h.size); return b; })(), Buffer.from(h.root, 'hex'), u64le(BigInt(h.first_after_slot)), u64le(BigInt(h.last_after_slot))]);

async function relay() {
  const lab = JSON.parse(fs.readFileSync(path.join(run, 'lab.json'), 'utf8'));
  const ops = runKey('ops');
  const store = path.join(opt('store', path.join(run, 'data')), lab.notary);
  const domain = b58decode(lab.domain);
  const status = { posted: 0, folded: 0, last: null };
  for (;;) {
    try {
      const n = await decoded('Notary', notaryPda(lab.notary));
      const next = BigInt(n.next_seq);
      // fold every full epoch first (the ring slot of an unfolded epoch is never overwritten: FoldFirst)
      const E = BigInt(n.epoch_batches);
      let folded = BigInt(n.epochs_folded);
      while ((folded + 1n) * E <= next) {
        await send([ix('fold_epoch', { n: folded }, { payer: ops.publicKey, config: CONFIG, notary: notaryPda(lab.notary), batch_log: new PublicKey(lab.batch_log), epoch: pda('epoch', new PublicKey(lab.notary), u64le(folded)), system_program: SystemProgram.programId })], [ops], 1_400_000);
        status.folded++; folded++;
      }
      const hf = path.join(store, String(next), 'head.json');
      if (fs.existsSync(hf)) {
        const h = JSON.parse(fs.readFileSync(hf, 'utf8'));
        const msg = headMsg(domain, lab.notary, h);
        await send([
          Ed25519Program.createInstructionWithPublicKey({ publicKey: new PublicKey(lab.notary).toBytes(), message: msg, signature: Buffer.from(h.head_sig, 'hex') }),
          ix('post_batch', { seq: BigInt(h.seq), root: Buffer.from(h.root, 'hex'), size: h.size, first_after_slot: BigInt(h.first_after_slot), last_after_slot: BigInt(h.last_after_slot) },
            { payer: ops.publicKey, config: CONFIG, notary: notaryPda(lab.notary), batch_log: new PublicKey(lab.batch_log), instructions: new PublicKey('Sysvar1nstructions1111111111111111111111111') }),
        ], [ops]);
        status.posted++; status.last = String(h.seq);
        say(`posted batch ${h.seq} (${h.size} leaves)`);
        continue;
      }
    } catch (e) { status.error = String(e.message).slice(0, 300); say(`relay: ${status.error}`); await sleep(1500); }
    fs.writeFileSync(path.join(run, 'relay.json'), JSON.stringify(status));
    await sleep(400);
  }
}

if (cmd === 'setup') await setup();
else if (cmd === 'relay') await relay();
else if (cmd === 'notary-pub') console.log(labNotaryFile().pub);
else { console.error('usage: lab.mjs setup|relay|notary-pub --run <dir>'); process.exit(2); }
