// The audit's proof world on the local chain (audit/chain/chain.sh): Apostille's quick build with two local lab notaries (one Grade A
// with an active measurement and two genesis witnesses' vouches, one Grade B), and the `finding` program's quick build. Receipts are
// minted here, exactly as a notary would seal them (APOSTILLE-1 receipt, RFC 6962 batch, signed head, post_batch), so a test can stamp
// any after_slot, flag, letter or salt and ask the program what it accepts. Client code for instruction bytes is the clerk's IDL-driven
// codec (clerk/lib, read-only); every check of program behaviour is stated by the tests themselves. LOCAL ONLY.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { FindingChain } from '../../clerk/lib/finding.mjs';
import { IdlCoder } from '../../clerk/lib/idl.mjs';
import { encodePayload, chunks } from '../../clerk/lib/payload.mjs';
import * as fof from '../../program/lib/bytes.mjs';
import { encodeReceipt, leafOf, headMessage, FLAG, gradeBits } from '../../../apostille/gateway/src/receipt.mjs';
import * as merkle from '../../../apostille/gateway/src/merkle.mjs';
import * as canon from '../../../apostille/gateway/src/canon.mjs';
import { jcs } from '../../../apostille/gateway/src/json.mjs';

const require = createRequire(new URL('../../clerk/package.json', import.meta.url));
const web3 = require('@solana/web3.js');
const { Connection, Keypair, PublicKey, SystemProgram, Ed25519Program, LAMPORTS_PER_SOL } = web3;
export { web3, fof };

export const RUN = process.env.FOF_AUDIT_RUN || '/Users/artem/Desktop/sol/scratchpad/finding-audit/run';
export const RPC = process.env.FOF_AUDIT_RPC || 'http://127.0.0.1:32899';
const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
const INSTRUCTIONS = new PublicKey('Sysvar1nstructions1111111111111111111111111');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const TEMPLATE = JSON.parse(fs.readFileSync(new URL('../../templates/anthropic-messages-claude-haiku-5-5.json', import.meta.url), 'utf8'));
export const SEAT_FEE = 2_000_000n;
export const BOND = LAMPORTS_PER_SOL / 10;
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** the quick build's gaps, read from the source the .so was built from (audit/chain/build.sh) */
export function quickGaps() {
  const src = fs.readFileSync('/Users/artem/Desktop/sol/scratchpad/finding-audit/build/src/program/programs/finding/src/state.rs', 'utf8');
  const q = src.slice(src.lastIndexOf('#[cfg(feature = "quick")]'));
  const g = n => BigInt(q.match(new RegExp(`pub const ${n}: u64 = ([0-9_]+);`))[1].replace(/_/g, ''));
  const o = n => { try { return g(n); } catch { return null; } };
  return { TAKE_GAP: g('TAKE_GAP'), POST_GAP: g('POST_GAP'), EVIDENCE_GAP: g('EVIDENCE_GAP'), RELEASE_REVEAL: o('RELEASE_REVEAL') };
}
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };

function keyFile(name) {
  const f = path.join(RUN, 'keys', `${name}.json`);
  if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 }); }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
}
/** an Ed25519 notary key for node:crypto signing (the run's test key, never printed) */
function notaryKey(name) {
  const kp = keyFile(`notary-${name}`);
  const seed = Buffer.from(kp.secretKey.subarray(0, 32));
  const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return { pk: kp.publicKey, priv };
}

export async function world() {
  const W = {};
  const conn = new Connection(RPC, 'confirmed');
  W.conn = conn;
  const fidl = JSON.parse(fs.readFileSync(path.join(RUN, 'finding.json'), 'utf8'));
  const aidl = JSON.parse(fs.readFileSync(path.join(RUN, 'apostille.json'), 'utf8'));
  const fc = new FindingChain({ conn, idl: fidl });
  W.fc = fc;
  const AP = new PublicKey(aidl.address);
  const acoder = new IdlCoder(aidl);
  const apda = (...s) => PublicKey.findProgramAddressSync(s.map(x => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : Buffer.from(x))), AP)[0];
  const aix = (name, args, accounts) => { const { data, keys } = acoder.instruction(name, args, accounts); return new web3.TransactionInstruction({ programId: AP, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }); };
  const adecoded = async (name, addr) => { const a = await conn.getAccountInfo(addr, 'confirmed'); return a && a.owner.equals(AP) ? acoder.account(name, new Uint8Array(a.data)) : null; };
  W.slot = async () => BigInt(await conn.getSlot('confirmed'));
  W.waitSlot = async s => { while ((await W.slot()) < BigInt(s)) await sleep(150); };
  W.send = (ixs, signers, o) => fc.send(ixs, signers, o);
  /** sends and returns { ok, code, sig } instead of throwing (refusals are what most tests check) */
  W.try = async (ixs, signers, o) => { try { return { ok: true, sig: await fc.send(ixs, signers, o) }; } catch (e) { return { ok: false, code: e.code || String(e.message).slice(0, 200), err: e }; } };
  W.fund = async (kp, sol = 10) => { const s = await conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL); await conn.confirmTransaction(s, 'confirmed'); };
  W.balance = async k => BigInt(await conn.getBalance(new PublicKey(k), 'confirmed'));
  W.newKey = async (sol = 10) => { const k = Keypair.generate(); await W.fund(k, sol); return k; };

  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(RUN, 'authority.json'), 'utf8'))));
  W.admin = admin;
  await W.fund(admin, 100);
  W.domain = Buffer.from(new PublicKey(await conn.getGenesisHash()).toBytes());

  // ---- Apostille: config, lab params, a Grade A notary (measurement + 2 genesis witnesses) and a Grade B notary ----
  const ACONFIG = apda('config');
  W.ap = { program: AP, config: ACONFIG };
  if (!(await adecoded('Config', ACONFIG))) {
    const programData = PublicKey.findProgramAddressSync([AP.toBuffer()], LOADER)[0];
    await W.send([aix('init_config', { domain: W.domain }, { admin: admin.publicKey, config: ACONFIG, witness_pool: apda('pool', Uint8Array.of(1)), fidelity: apda('pool', Uint8Array.of(2)), treasury: apda('pool', Uint8Array.of(3)), program_data: programData, system_program: SystemProgram.programId })], [admin]);
    const cfg = await adecoded('Config', ACONFIG);
    const lab = { max_merge_slots: 600n, cosign_window: 40n, epoch_batches: 2, notary_delay: 2n, measurement_delay: 2n, batch_slots: 3n, close_delay: 10n };
    await W.send([aix('set_params', { params: { ...cfg.params, ...lab } }, { admin: admin.publicKey, config: ACONFIG })], [admin]);
  }
  const LOG_SPACE = 8 + 64 + 16 * 96 + 8 * 120;
  async function notary(name, grade) {
    const k = notaryKey(name);
    const npda = apda('notary', k.pk);
    let n = await adecoded('Notary', npda);
    let measurement = null;
    if (!n) {
      let digest = Buffer.alloc(32);
      if (grade > 0) {
        digest = crypto.createHash('sha256').update(`audit-measurement-${name}`).digest();
        measurement = apda('measurement', digest);
        if (!(await adecoded('Measurement', measurement))) {
          await W.send([aix('propose_measurement', { digest, platform: 1, source_commit: Buffer.alloc(20), build_hash: Buffer.alloc(32) }, { admin: admin.publicKey, config: ACONFIG, measurement, system_program: SystemProgram.programId })], [admin]);
          await W.waitSlot((await W.slot()) + 3n);
          await W.send([aix('activate_measurement', {}, { measurement })], [admin]);
        }
        for (const wn of ['w1', 'w2']) {
          const wk = keyFile(`witness-${wn}`);
          const wpda = apda('witness', wk.publicKey);
          if (!(await adecoded('Witness', wpda))) {
            await W.fund(wk, 2);
            await W.send([aix('register_witness', { owner: wk.publicKey, bond: BigInt(BOND) }, { key: wk.publicKey, owner_account: wk.publicKey, config: ACONFIG, witness: wpda, system_program: SystemProgram.programId })], [wk]);
            await W.send([aix('set_genesis_witness', {}, { admin: admin.publicKey, config: ACONFIG, witness: wpda })], [admin]);
          }
        }
        await W.waitSlot((await W.slot()) + 1n);
      }
      const log = Keypair.generate();
      const rent = await conn.getMinimumBalanceForRentExemption(LOG_SPACE);
      await W.send([
        SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: log.publicKey, lamports: rent, space: LOG_SPACE, programId: AP }),
        aix('propose_notary', { key: k.pk, grade, measurement: digest, quote_hash: Buffer.alloc(32), ops_payer: admin.publicKey },
          { admin: admin.publicKey, config: ACONFIG, notary: npda, batch_log: log.publicKey, measurement, system_program: SystemProgram.programId }),
      ], [admin, log]);
      if (grade > 0) for (const wn of ['w1', 'w2']) {
        const wk = keyFile(`witness-${wn}`);
        await W.send([aix('vouch_notary', {}, { key: wk.publicKey, config: ACONFIG, witness: apda('witness', wk.publicKey), notary: npda })], [wk]);
      }
      n = await adecoded('Notary', npda);
      await W.waitSlot(BigInt(n.activate_after_slot));
      await W.send([aix('activate_notary', {}, { config: ACONFIG, notary: npda, measurement })], [admin]);
      n = await adecoded('Notary', npda);
    }
    return { name, grade, key: k, pda: npda, batchLog: new PublicKey(n.batch_log) };
  }
  W.newNotary = notary;
  /** prove_equivocation: a head the notary signed for `seq` that contradicts the batch on chain (the notary is faulted at seq) */
  W.fault = async (N, seq) => {
    const head = { size: 1, root: crypto.randomBytes(32), first_after_slot: 1n, last_after_slot: 1n };
    const msg = headMessage({ programId: AP.toBuffer(), domain: W.domain, notary: N.key.pk.toBuffer(), seq, size: head.size, root: head.root, firstAfterSlot: 1n, lastAfterSlot: 1n });
    return W.try([
      Ed25519Program.createInstructionWithPublicKey({ publicKey: N.key.pk.toBytes(), message: msg, signature: crypto.sign(null, msg, N.key.priv) }),
      aix('prove_equivocation', { seq: BigInt(seq), a: head, b: null, old: null }, { prover: admin.publicKey, recipient: admin.publicKey, config: ACONFIG, notary: N.pda, batch_log: N.batchLog, fidelity: apda('pool', Uint8Array.of(2)), instructions: INSTRUCTIONS, epoch: null }),
    ], [admin]);
  };
  W.voidFaulted = (C, seat, N) => W.try([fc.ix('void_faulted_seat', { seat }, { config: fc.config, case: C.key, review: C.review ?? null, finding: C.finding, apostille_program: AP, notary: N.pda })], [admin], { cu: 400_000 });
  W.notaryA = await notary('A', 1);
  W.notaryB = await notary('B', 0);

  /** seal receipts in one batch of notary N and post it; items: { request_commit, response_commit, after_slot, flags } -> { receipt, proof } */
  W.seal = async (N, items) => {
    const n = await adecoded('Notary', N.pda);
    const seq = BigInt(n.next_seq);
    // fold full epochs before the quick ring (16 batches) wraps onto them; a fold waits for its cosign window (lab: 40 slots)
    const E = BigInt(n.epoch_batches);
    for (let f = BigInt(n.epochs_folded); (f + 1n) * E <= seq; f++) {
      const must = seq - f * E >= 12n;
      let done = false;
      for (let t = 0; t < 80 && !done; t++) {
        const r = await W.try([aix('fold_epoch', { n: f }, { payer: admin.publicKey, config: ACONFIG, notary: N.pda, batch_log: N.batchLog, epoch: apda('epoch', N.key.pk, u64(f)), system_program: SystemProgram.programId })], [admin], { cu: 1_400_000 });
        if (r.ok) done = true;
        else if (!must) break;
        else await sleep(500);
      }
      if (!done) break;
    }
    const receipts = items.map((it, i) => encodeReceipt({
      version: 1, notary: N.key.pk.toBuffer(), batch_seq: seq, leaf_index: i, provider_id: it.provider ?? 1, endpoint_id: 1,
      model_requested: TEMPLATE.model, model_reported: TEMPLATE.model, request_commit: it.request_commit, response_commit: it.response_commit,
      usage_in: 200, usage_out: 30, after_slot: it.after_slot, t_start_ms: 1, t_end_ms: 2,
      flags: (it.flags ?? 0) | FLAG.salted | gradeBits(N.grade === 1 ? 'A' : 'B'),
    }));
    const leaves = receipts.map(leafOf);
    const root = merkle.root(leaves);
    const afters = items.map(it => BigInt(it.after_slot));
    const first = afters.reduce((a, b) => (b < a ? b : a)), last = afters.reduce((a, b) => (b > a ? b : a));
    await W.waitSlot(last + 1n);
    const msg = headMessage({ programId: AP.toBuffer(), domain: W.domain, notary: N.key.pk.toBuffer(), seq, size: receipts.length, root, firstAfterSlot: first, lastAfterSlot: last });
    const sig = crypto.sign(null, msg, N.key.priv);
    for (let t = 0; ; t++) {
      const r = await W.try([
        Ed25519Program.createInstructionWithPublicKey({ publicKey: N.key.pk.toBytes(), message: msg, signature: sig }),
        aix('post_batch', { seq, root, size: receipts.length, first_after_slot: first, last_after_slot: last }, { payer: admin.publicKey, config: ACONFIG, notary: N.pda, batch_log: N.batchLog, instructions: INSTRUCTIONS }),
      ], [admin]);
      if (r.ok) break;
      if (t > 20 || !/FreeBatchTooSoon/.test(String(r.code) + String(r.err?.message))) throw r.err;
      await sleep(300);
    }
    return receipts.map((receipt, i) => ({ receipt, proof: merkle.proof(leaves, i), leaf: leaves[i], notary: N }));
  };

  // ---- finding: config, params for the quick build, a template, two benches (bench 1, Full Court 2), a roll ----
  const fcfg = await fc.decoded('Config', fc.config).catch(() => null);
  if (!fcfg) {
    const programData = PublicKey.findProgramAddressSync([fc.program.toBuffer()], LOADER)[0];
    await W.send([fc.ix('init_config', { apostille_program: AP, domain: W.domain }, { admin: admin.publicKey, config: fc.config, review_fund: fc.pool(1), treasury: fc.pool(2), program_data: programData, system_program: SystemProgram.programId })], [admin]);
    const c = await fc.decoded('Config', fc.config);
    const params = { ...c.params, designated_slots: 300n, reveal_slots: 6n, notice_delay: 2n, exit_slots: 2n, min_answer_slots: 2n };
    await W.send([fc.ix('set_params', { params }, { admin: admin.publicKey, config: fc.config })], [admin]);
  }
  W.params = (await fc.decoded('Config', fc.config)).params;
  const t = { ...TEMPLATE, prefix: Buffer.from(TEMPLATE.prefix), suffix: Buffer.from(TEMPLATE.suffix) };
  const thash = fof.templateHash(t);
  W.template = fc.templatePda(thash);
  W.tpl = t;
  if (!(await fc.info(W.template))) {
    const body = Buffer.concat([t.prefix, t.suffix]);
    await W.send([fc.ix('propose_template', { hash: thash, provider: 1, endpoint: 1, model: Buffer.from(t.model), max_tokens: t.max_tokens, prefix_len: t.prefix.length, body_len: body.length, locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close) }, { admin: admin.publicKey, config: fc.config, template: W.template, system_program: SystemProgram.programId })], [admin]);
    for (let o = 0; o < body.length; o += 800) await W.send([fc.ix('write_template', { offset: o, bytes: body.subarray(o, o + 800) }, { admin: admin.publicKey, config: fc.config, template: W.template })], [admin]);
    await W.send([fc.ix('publish_template', {}, { admin: admin.publicKey, config: fc.config, template: W.template })], [admin]);
    await W.waitSlot((await W.slot()) + 3n);
    await W.send([fc.ix('activate_template', {}, { template: W.template })], [admin]);
  }
  const ro = k => ({ pubkey: new PublicKey(k), isSigner: false, isWritable: false });
  const rw = k => ({ pubkey: new PublicKey(k), isSigner: false, isWritable: true });
  const withRem = (ix, keys) => { ix.keys.push(...keys); return ix; };
  W.ro = ro; W.rw = rw; W.withRem = withRem;
  async function bench(id, review, tpl = W.template) {
    const b = fc.benchPda(id);
    if (await fc.info(b)) return b;
    await W.send([withRem(fc.ix('propose_bench', { id, name: Buffer.from(`audit ${id}`), weights: [1, 1, 1], fees: [SEAT_FEE, SEAT_FEE, SEAT_FEE], min_grade: 0, mode: 0, min_seats: 1, require_witnessed: false, review_bench: review }, { admin: admin.publicKey, config: fc.config, bench: b, system_program: SystemProgram.programId }), [ro(tpl), ro(tpl), ro(tpl)])], [admin]);
    await W.waitSlot((await W.slot()) + 3n);
    await W.send([withRem(fc.ix('activate_bench', {}, { bench: b }), [ro(tpl), ro(tpl), ro(tpl)])], [admin]);
    return b;
  }
  W.court = await bench(2, 65535);
  W.bench = await bench(1, 2);
  W.roll0 = fc.rollPda(1, 0);
  if (!(await fc.info(W.roll0))) await W.send([fc.ix('open_roll', { provider: 1, page: 0 }, { payer: admin.publicKey, config: fc.config, roll: W.roll0, previous: null, system_program: SystemProgram.programId })], [admin]);
  W.lanes = { 1: { p: 1, template: W.template, bench: 1, court: W.court, roll: W.roll0 } };
  /** a provider "lane": its own template (same bytes, provider id p), bench 10+p with Full Court 20+p, and its own roll (append-only
      rolls keep every tombstone, so a test that needs a roll it controls takes a fresh lane: providers 2..7) */
  W.setupLane = async p => {
    if (W.lanes[p]) return W.lanes[p];
    const tp = { ...t, provider_id: p };
    const h = fof.templateHash(tp);
    const tpl = fc.templatePda(h);
    if (!(await fc.info(tpl))) {
      const body = Buffer.concat([t.prefix, t.suffix]);
      await W.send([fc.ix('propose_template', { hash: h, provider: p, endpoint: 1, model: Buffer.from(t.model), max_tokens: t.max_tokens, prefix_len: t.prefix.length, body_len: body.length, locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close) }, { admin: admin.publicKey, config: fc.config, template: tpl, system_program: SystemProgram.programId })], [admin]);
      for (let o = 0; o < body.length; o += 800) await W.send([fc.ix('write_template', { offset: o, bytes: body.subarray(o, o + 800) }, { admin: admin.publicKey, config: fc.config, template: tpl })], [admin]);
      await W.send([fc.ix('publish_template', {}, { admin: admin.publicKey, config: fc.config, template: tpl })], [admin]);
      await W.waitSlot((await W.slot()) + 3n);
      await W.send([fc.ix('activate_template', {}, { template: tpl })], [admin]);
    }
    const court = await bench(20 + p, 65535, tpl);
    await bench(10 + p, 20 + p, tpl);
    const roll = fc.rollPda(p, 0);
    if (!(await fc.info(roll))) await W.send([fc.ix('open_roll', { provider: p, page: 0 }, { payer: admin.publicKey, config: fc.config, roll, previous: null, system_program: SystemProgram.programId })], [admin]);
    W.lanes[p] = { p, template: tpl, bench: 10 + p, court, roll };
    return W.lanes[p];
  };

  /** a registered clerk on provider 1's roll (its own key file in the run dir) */
  W.clerk = async (name, p = 1) => {
    const k = keyFile(`clerk-${name}`);
    if (!(await fc.readClerk(k.publicKey))) {
      await W.fund(k, 5);
      await W.send([fc.ix('register_clerk', { owner: k.publicKey, bond: BigInt(BOND), region: 0 }, { key: k.publicKey, owner_account: k.publicKey, config: fc.config, clerk: fc.clerkPda(k.publicKey), system_program: SystemProgram.programId })], [k]);
      await W.send([withRem(fc.ix('set_cap', { provider: p, on: true, reuse: 0xffffffff }, { key: k.publicKey, config: fc.config, clerk: fc.clerkPda(k.publicKey) }), [rw(fc.rollPda(p, 0))])], [k]);
    }
    return k;
  };

  /** takes every clerk off provider 1's roll, last place first (keys are this run dir's clerk key files) */
  W.clearRoll = async () => {
    const src = fs.readFileSync('/Users/artem/Desktop/sol/scratchpad/finding-audit/build/src/program/programs/finding/src/state.rs', 'utf8');
    const KEYS = Number((src.match(/pub const ROLL_KEYS_AT: usize = (\d+);/) || [0, 24])[1]);
    const files = fs.readdirSync(path.join(RUN, 'keys')).filter(f => f.startsWith('clerk-'));
    const byKey = new Map(files.map(f => { const k = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(RUN, 'keys', f), 'utf8')))); return [k.publicKey.toBase58(), k]; }));
    for (;;) {
      const a = await fc.info(W.roll0);
      const total = Buffer.from(a.data).readUInt32LE(16);
      if (!total) return;
      const last = new PublicKey(Buffer.from(a.data).subarray(KEYS + 32 * (total - 1), KEYS + 32 * total));
      const k = byKey.get(last.toBase58());
      if (!k) throw new Error(`roll holds a clerk this run dir has no key for: ${last.toBase58()}`);
      for (let t = 0; ; t++) { // set_cap waits CAP_GAP slots per clerk and provider
        const r = await W.try([withRem(fc.ix('set_cap', { provider: 1, on: false }, { key: k.publicKey, config: fc.config, clerk: fc.clerkPda(k.publicKey) }), [rw(W.roll0)])], [k]);
        if (r.ok) break;
        if (t > 20) throw r.err;
        await sleep(400);
      }
    }
  };
  W.rollLayout = () => {
    const src = fs.readFileSync('/Users/artem/Desktop/sol/scratchpad/finding-audit/build/src/program/programs/finding/src/state.rs', 'utf8');
    const page = Number(src.match(/pub const ROLL_PAGE: usize = (\d+);/)[1]);
    return { page, keys: 32, created: 32 + 32 * page, joined: 32 + 36 * page, left: 32 + 40 * page };
  };
  /** the number of roll entries created before slot t (the program checks it: R3-03) */
  W.rollBound = async (roll, t) => {
    const L = W.rollLayout();
    const d = Buffer.from((await fc.info(roll)).data);
    const total = d.readUInt32LE(16);
    let n = 0;
    while (n < total && BigInt(d.readUInt32LE(L.created + 4 * n)) < BigInt(t)) n++;
    return n;
  };
  W.rollKey = async (roll, i) => { const L = W.rollLayout(); const d = Buffer.from((await fc.info(roll)).data); return new PublicKey(d.subarray(L.keys + 32 * i, L.keys + 32 * i + 32)); };
  W.setCap = (k, provider, on) => W.try([withRem(fc.ix('set_cap', { provider, on, reuse: 0xffffffff }, { key: k.publicKey, config: fc.config, clerk: fc.clerkPda(k.publicKey) }), [rw(fc.rollPda(provider, 0))])], [k]);
  W.bounds = async (roll, t, n) => { const b = await W.rollBound(roll, t); return Array(n).fill(b); };
  W.topUp = (k, amount) => W.send([fc.ix('top_up_bond', { amount: BigInt(amount) }, { key: k.publicKey, clerk: fc.clerkPda(k.publicKey), system_program: SystemProgram.programId })], [k]);

  const REC = { question: 'Did the record show the invoice was paid?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Invoice 17 marked paid on the ledger page.' };
  /** asks a case on bench 1 (or `benchId`), assigns it; returns the case context */
  W.ask = async ({ standard = 0, answerSlots = 400n, reviewSlots = 60n, rec = REC, provider = 1, assign = true } = {}) => {
    const lane = W.lanes[provider]; const benchId = lane.bench;
    const asker = await W.newKey(5);
    const nonce = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
    const caseKey = fc.casePda(asker.publicKey, nonce);
    const record = fc.recordPda(asker.publicKey, nonce);
    const raw = fof.encodeRecord(rec);
    const esc = fof.escapedPrompt(caseKey.toBuffer(), rec);
    await W.send([fc.ix('create_record', { nonce, raw_len: raw.length, prompt_len: esc.length }, { payer: asker.publicKey, asker: asker.publicKey, config: fc.config, record, system_program: SystemProgram.programId })], [asker]);
    for (let o = 0; o < raw.length; o += 800) await W.send([fc.ix('write_record', { nonce, offset: o, bytes: raw.subarray(o, o + 800) }, { asker: asker.publicKey, record })], [asker]);
    // FZ-16: the escaped prompt is written by prepare_record in chunks before ask (Record v2); ask only locks
    if (fc.has('prepare_record')) for (let i = 0; i < 64; i++) {
      const a = await fc.info(record);
      if (Buffer.from(a.data)[82] === 2) break; // REC_PREP == PREP_READY
      await W.send([fc.ix('prepare_record', { nonce, max_bytes: 1500 }, { asker: asker.publicKey, record })], [asker], { cu: 1_400_000 });
    }
    await W.send([fc.ix('ask', { nonce, bench_id: benchId, standard, answer_slots: answerSlots, review_slots: reviewSlots, callback: null }, { payer: asker.publicKey, asker: asker.publicKey, config: fc.config, bench: fc.benchPda(benchId), record, case: caseKey, finding: fc.findingPda(caseKey), review_fund: fc.pool(1), treasury: fc.pool(2), holder_token: null, review_bench: reviewSlots > 0n ? lane.court : null, slot_hashes: SLOT_HASHES, system_program: SystemProgram.programId })], [asker], { cu: 1_400_000 });
    const C = { asker, nonce, key: caseKey, record, esc, rec, finding: fc.findingPda(caseKey), lane };
    const c = await fc.readCase(caseKey);
    await W.waitSlot(BigInt(c.ask_slot) + 4n);
    if (!assign) return C;
    await W.send([withRem(fc.ix('assign', { bounds: await W.bounds(lane.roll, BigInt(c.ask_slot) + 2n, c.seats.length) }, { cranker: admin.publicKey, config: fc.config, case: caseKey, review: null, slot_hashes: SLOT_HASHES }), [ro(lane.roll)])], [admin]);
    return C;
  };
  W.requestReview = async (C, reviewer) => {
    const review = fc.reviewPda(C.key);
    await W.send([fc.ix('request_review', {}, { reviewer: reviewer.publicKey, config: fc.config, case: C.key, finding: C.finding, court_bench: C.lane.court, review, slot_hashes: SLOT_HASHES, system_program: SystemProgram.programId })], [reviewer]);
    const r = await fc.readReview(review);
    await W.waitSlot(BigInt(r.request_slot) + 4n);
    await W.send([withRem(fc.ix('assign', { bounds: await W.bounds(C.lane.roll, BigInt(r.request_slot) + 2n, r.seats.length) }, { cranker: admin.publicKey, config: fc.config, case: C.key, review, slot_hashes: SLOT_HASHES }), [ro(C.lane.roll)])], [admin]);
    C.review = review;
    return review;
  };
  /** the salt of (case, seat, clerk, secret) and the request commit the program rebuilds */
  W.salt = (C, seat, clerk, secret) => fof.salt(W.domain, fc.program.toBuffer(), C.key.toBuffer(), seat, clerk.publicKey.toBuffer(), secret);
  W.reqCommit = (C, salt) => fof.requestCommit(salt, t, C.esc);
  /** a canonical Anthropic answer (JCS of the ResponseEnvelope) that reads `letter` */
  W.answer = (letter, id = 'msg_' + crypto.randomBytes(6).toString('hex')) => {
    const body = { model: t.model, id, type: 'message', role: 'assistant', content: [{ type: 'text', text: JSON.stringify({ finding: letter, reasons: 'The ledger page says so.' }) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 200, output_tokens: 30 } };
    return Buffer.from(jcs(canon.responseEnvelopeBuffered(200, Buffer.from(JSON.stringify(body)))));
  };
  W.take = async (C, seat, clerk, secret, review = null) => {
    const salt = W.salt(C, seat, clerk, secret);
    const take = fc.pda('take', C.key, Buffer.from([seat]), clerk.publicKey);
    await W.send([withRem(fc.ix('take_seat', { seat, salt_hash: fof.saltHash(salt) }, { key: clerk.publicKey, config: fc.config, case: C.key, review, clerk: fc.clerkPda(clerk.publicKey), take, system_program: SystemProgram.programId }), [ro(C.lane.roll)])], [clerk]);
    return { salt, take, slot: BigInt((await fc.decoded('Take', take)).slot) };
  };
  /** writes the payload into owner's answer buffer for (case, seat) */
  async function buffer(C, seat, owner, sealed, response) {
    const buf = fc.answerPda(C.key, seat, owner.publicKey);
    const payload = encodePayload({ receipt: sealed.receipt, proof: sealed.proof, response });
    if (await fc.info(buf)) await W.send([fc.ix('close_answer', { seat }, { owner: owner.publicKey, config: fc.config, case: C.key, buffer: buf })], [owner]);
    await W.send([fc.ix('open_answer', { seat, len: payload.length }, { owner: owner.publicKey, config: fc.config, case: C.key, buffer: buf, system_program: SystemProgram.programId })], [owner]);
    for (const ch of chunks(payload)) await W.send([fc.ix('write_answer', { seat, offset: ch.offset, bytes: ch.bytes }, { owner: owner.publicKey, case: C.key, buffer: buf, system_program: SystemProgram.programId })], [owner]);
    return buf;
  }
  const apAccounts = sealed => ({ apostille_program: AP, apostille_config: ACONFIG, notary: sealed.notary.pda, batch_log: sealed.notary.batchLog, epoch: null, event_authority: fc.pda('__event_authority'), program: fc.program });
  /** post_sealed_answer; returns W.try's result */
  W.post = async (C, seat, clerk, secret, sealed, response, { waitPost = true } = {}) => {
    const buf = await buffer(C, seat, clerk, sealed, response);
    if (waitPost) await W.waitSlot(BigInt(sealed.after_slot ?? 0) + quickGaps().POST_GAP + 1n);
    return W.try([fc.ix('post_sealed_answer', { seat, secret }, { key: clerk.publicKey, config: fc.config, case: C.key, review: C.review ?? null, record: C.record, template: C.lane.template, clerk: fc.clerkPda(clerk.publicKey), take: fc.pda('take', C.key, Buffer.from([seat]), clerk.publicKey), buffer: buf, ...apAccounts(sealed) })], [clerk], { cu: 1_400_000 });
  };
  W.prove = async (C, seat, prover, clerkKey, sealed, response) => {
    const buf = await buffer(C, seat, prover, sealed, response);
    const c = await fc.readCase(C.key);
    const refundTo = seat >= 16 ? new PublicKey((await fc.readReview(C.review)).reviewer) : new PublicKey(c.payer);
    return W.try([fc.ix('prove_cherry_pick', { seat }, { prover: prover.publicKey, config: fc.config, case: C.key, review: C.review ?? null, finding: C.finding, template: C.lane.template, clerk: fc.clerkPda(clerkKey), payer: refundTo, review_fund: fc.pool(1), buffer: buf, ...apAccounts(sealed) })], [prover], { cu: 1_400_000 });
  };
  /** release_seat(seat): since 0110dd2 no receipt (R3-04); since R4-04 step 1 of 2: the seat is free, the salt still secret */
  W.release = async (C, seat, clerk) => W.try([fc.ix('release_seat', { seat }, { key: clerk.publicKey, config: fc.config, case: C.key, review: C.review ?? null, take: fc.pda('take', C.key, Buffer.from([seat]), clerk.publicKey) })], [clerk]);
  /** reveal_release(seat, secret) (R4-04 step 2): from released_slot + EVIDENCE_GAP; the salt is then kept in the Take */
  W.reveal = async (C, seat, clerk, secret) => W.try([fc.ix('reveal_release', { seat, secret }, { key: clerk.publicKey, config: fc.config, case: C.key, take: fc.pda('take', C.key, Buffer.from([seat]), clerk.publicKey) })], [clerk]);
  /** prove_released: a sealed answer under a released Take's salt (prover's buffer) */
  W.proveReleased = async (C, seat, prover, clerkKey, sealed, response) => {
    const buf = await buffer(C, seat, prover, sealed, response);
    return W.try([fc.ix('prove_released', { seat }, { prover: prover.publicKey, config: fc.config, case: C.key, review: C.review ?? null, record: C.record, template: C.lane.template, take: fc.pda('take', C.key, Buffer.from([seat]), new PublicKey(clerkKey)), clerk: fc.clerkPda(clerkKey), review_fund: fc.pool(1), buffer: buf, ...apAccounts(sealed) })], [prover], { cu: 1_400_000 });
  };
  W.tally = async C => {
    const c = await fc.readCase(C.key);
    return W.try([fc.ix('tally', {}, { cranker: admin.publicKey, config: fc.config, review_fund: fc.pool(1), case: C.key, finding: C.finding, payer: new PublicKey(c.payer) })], [admin]);
  };
  W.tallyReview = async (C, voters = []) => {
    const r = await fc.readReview(C.review);
    return W.try([withRem(fc.ix('tally_review', {}, { cranker: admin.publicKey, config: fc.config, case: C.key, finding: C.finding, review: C.review, review_fund: fc.pool(1), reviewer: new PublicKey(r.reviewer) }), voters.map(v => rw(fc.clerkPda(v))))], [admin]);
  };
  /** one sealed answer end to end: take, wait TAKE_GAP, seal at a chosen after_slot, post */
  W.sealedSeat = async (C, seat, clerk, letter, { N = W.notaryA, afterDelta = 0n } = {}) => {
    const secret = crypto.randomBytes(32);
    const tk = await W.take(C, seat, clerk, secret, C.review ?? null);
    const after = tk.slot + quickGaps().TAKE_GAP + 1n + afterDelta;
    await W.waitSlot(after);
    const response = W.answer(letter);
    const [sealed] = await W.seal(N, [{ request_commit: W.reqCommit(C, tk.salt), response_commit: fof.responseCommit(tk.salt, response), after_slot: after, provider: C.lane.p }]);
    sealed.after_slot = after;
    const r = await W.post(C, seat, clerk, secret, sealed, response);
    return { ...r, secret, salt: tk.salt, take: tk, sealed, response, after };
  };
  W.pool = async kind => { const a = await fc.info(fc.pool(kind)); const p = await fc.decoded('Pool', fc.pool(kind)); return { lamports: BigInt(a.lamports), rent: BigInt(await conn.getMinimumBalanceForRentExemption(a.data.length)), inflow: BigInt(p.inflow), outflow: BigInt(p.outflow) }; };
  W.SLOT_HASHES = SLOT_HASHES;
  W.web3 = web3;
  return W;
}
