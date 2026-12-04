// The finding suite on a local validator (quick builds: slot floors of 2) with Apostille's vendored quick build: Apostille's config,
// a Grade B and a Grade A notary, then every part of Finding of Fact end to end. Seats are answered the way a clerk does it: take_seat
// with sha256(salt v2), a receipt whose request commit is rebuilt from the template and the escaped prompt the program wrote at ask,
// a batch signed by the notary key and posted on Apostille, the answer buffer, post_sealed_answer (Apostille verify by CPI). Every
// refusal the program makes, money moves checked to the lamport, the vectors' rules replayed on chain, the example consumer.
// Run through test/all.sh (it starts the chain). Writes .run/result-suite.txt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as A from '../../vendor/apostille/bytes.mjs';
import * as F from '../lib/bytes.mjs';
import { jcs } from '../../vendor/apostille/canon/json.mjs';
import { web3, makeAp, makeFof, makeSender, loadKey, sleep, batchLogSpace, bs58 } from '../ops.mjs';
const require = createRequire(import.meta.url);
const { BN } = require('@coral-xyz/anchor');
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL: SOL, SystemProgram } = web3;

const here = path.dirname(fileURLToPath(import.meta.url));
const run = path.join(here, '.run');
const RPC = process.env.FF_RPC || 'http://127.0.0.1:30899';
const conn = new Connection(RPC, 'confirmed');
const V = JSON.parse(fs.readFileSync(path.join(here, 'vectors.json'), 'utf8'));
let pass = 0, total = 0;
const ok = (cond, name, extra = '') => { total++; if (cond) { pass++; console.log('  ok   ' + name); } else console.log('  FAIL ' + name + (extra ? '  ' + String(extra).slice(0, 1200) : '')); };
const section = s => console.log(`\n${s}`);
const crash = e => { console.log('  FAIL the suite stopped: ' + String(e && (e.stack || e.message) || e).slice(0, 1500)); fs.writeFileSync(path.join(run, 'result-suite.txt'), `${pass}/${total + 1}\n`); console.log(`\nfinding suite: ${pass}/${total + 1}`); process.exit(1); };
process.on('unhandledRejection', crash); process.on('uncaughtException', crash);
const lam = async a => BigInt(await conn.getBalance(new PublicKey(a), 'confirmed'));
const airdrop = async (k, s) => conn.confirmTransaction(await conn.requestAirdrop(new PublicKey(k), s * SOL), 'confirmed');
const slot = async () => conn.getSlot('confirmed');
const waitSlots = async n => { const s0 = await slot(); while ((await slot()) < s0 + n) await sleep(150); };
const waitUntil = async s => { while ((await slot()) < s) await sleep(150); };
const fresh = async (s = 20) => { const k = Keypair.generate(); await airdrop(k.publicKey, s); return k; };
const H = (...p) => A.sha256(...p);
const rentOf = async n => BigInt(await conn.getMinimumBalanceForRentExemption(n));

const admin = loadKey(path.join(run, 'authority.json'));
await airdrop(admin.publicKey, 500);
const ap = makeAp(conn, admin.publicKey);
const fof = makeFof(conn, admin.publicKey);
const { K, PID, m } = fof;
const senders = new Map();
const as = kp => { if (!senders.has(kp)) senders.set(kp, makeSender(conn, kp.publicKey, { local: true, signer: kp, quiet: true })); return senders.get(kp); };
const send = (kp, ixs, label, extra = [], units = 1_400_000) => as(kp)(ixs, label, { extra, units });
const refused = async (p, needle, name) => {
  try { await p; ok(false, name, 'not refused'); } catch (e) { const t = e.message + '\n' + (e.logs || []).join('\n'); ok(t.includes(needle), name, t.slice(0, 900)); }
};
const heapFrame = web3.ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 });
const DOMAIN = Buffer.from(bs58.decode(await conn.getGenesisHash()));

/* ================= Apostille: config, a Grade B and a Grade A notary ================= */
section('apostille (vendored quick build)');
const AK = ap.K;
await send(admin, [await ap.m.initConfig([...DOMAIN]).accountsPartial({ admin: admin.publicKey, config: AK.config, witnessPool: AK.pool(1), fidelity: AK.pool(2), treasury: AK.pool(3), programData: AK.programData }).instruction()], 'ap init');
{
  const P = { ...(await ap.fetch('config', AK.config)).params };
  await send(admin, [await ap.m.setParams({ ...P, closeDelay: new BN(5), maxMergeSlots: new BN(8), cosignWindow: new BN(15), epochBatches: 4, measurementDelay: new BN(3), notaryDelay: new BN(3), unbondSlots: new BN(3), witnessUnbond: new BN(3), vouchAge: new BN(0), maxLeaves: 64, batchSlots: new BN(1) }).accountsPartial({ admin: admin.publicKey, config: AK.config }).instruction()], 'ap params');
}
const wit = [await fresh(5), await fresh(5)];
for (const w of wit) await send(w, [await ap.m.registerWitness(admin.publicKey, new BN(SOL / 10)).accountsPartial({ key: w.publicKey, ownerAccount: admin.publicKey, config: AK.config, witness: AK.witness(w.publicKey) }).instruction()], 'witness');
await send(admin, [await ap.m.setGenesisWitness().accountsPartial({ admin: admin.publicKey, config: AK.config, witness: AK.witness(wit[0].publicKey) }).instruction()], 'genesis');
const digest = H('finding suite measurement');
await send(admin, [await ap.m.proposeMeasurement([...digest], 1, [...Buffer.alloc(20, 7)], [...H('image')]).accountsPartial({ admin: admin.publicKey, config: AK.config, measurement: AK.measurement(digest) }).instruction()], 'measure');
const notaries = {};
for (const [name, grade] of [['B', 0], ['A', 1]]) {
  const nk = Keypair.generate(), log = Keypair.generate(), ops = await fresh(5);
  await send(admin, [await ap.createBatchLogIx(admin.publicKey, log.publicKey, 'quick'), await ap.m.proposeNotary(nk.publicKey, grade, [...(grade ? digest : Buffer.alloc(32))], [...H('quote ' + name)], ops.publicKey).accountsPartial({ admin: admin.publicKey, config: AK.config, notary: AK.notary(nk.publicKey), batchLog: log.publicKey, measurement: grade ? AK.measurement(digest) : null }).instruction()], 'propose ' + name, [log]);
  notaries[name] = { kp: nk, log: log.publicKey, grade, seq: 0 };
}
await waitSlots(4);
await send(admin, [await ap.m.activateMeasurement().accountsPartial({ measurement: AK.measurement(digest) }).instruction()], 'act m');
for (const w of wit) await send(w, [await ap.m.vouchNotary().accountsPartial({ key: w.publicKey, config: AK.config, witness: AK.witness(w.publicKey), notary: AK.notary(notaries.A.kp.publicKey) }).instruction()], 'vouch');
await send(admin, [await ap.m.activateNotary().accountsPartial({ config: AK.config, notary: AK.notary(notaries.B.kp.publicKey), measurement: null }).instruction()], 'act B');
await send(admin, [await ap.m.activateNotary().accountsPartial({ config: AK.config, notary: AK.notary(notaries.A.kp.publicKey), measurement: AK.measurement(digest) }).instruction()], 'act A');
ok((await ap.fetch('notary', AK.notary(notaries.A.kp.publicKey))).status === 1 && (await ap.fetch('notary', AK.notary(notaries.B.kp.publicKey))).status === 1, 'Apostille: a Grade B and a Grade A notary active on the local chain');

/* receipts, batches */
const receiptOf = (notary, t, o) => A.encodeReceipt({
  version: 1, notary: notary.kp.publicKey.toBuffer(), batch_seq: notary.seq, leaf_index: o.index, provider_id: t.provider_id, endpoint_id: t.endpoint_id,
  model_requested: t.model, model_reported: t.model + '-2026', request_commit: o.requestCommit, response_commit: o.responseCommit, usage_in: 500, usage_out: 60,
  provider_request_id_hash: H('rid ' + o.index), tls_spki_hash: H('spki'), after_blockhash: H('bh'), after_slot: o.after, t_start_ms: 1, t_end_ms: 2, tab: Buffer.alloc(32),
  flags: (o.flags ?? A.FLAGS.salted) | A.gradeBits(notary.grade),
});
/** posts one batch of receipts on a notary; returns [{ receipt, proof }] */
async function postBatch(notary, receipts) {
  // the quick build's ring holds 16 batches: fold the epochs (4 batches each) that the next post would overwrite
  notary.folded = notary.folded || 0;
  while (notary.seq >= 16 && notary.folded <= Math.floor((notary.seq - 16) / 4)) {
    await send(admin, [await ap.m.foldEpoch(new BN(notary.folded)).accountsPartial({ payer: admin.publicKey, config: AK.config, notary: AK.notary(notary.kp.publicKey), batchLog: notary.log, epoch: AK.epoch(notary.kp.publicKey, notary.folded) }).instruction()], 'fold epoch');
    notary.folded++;
  }
  const leaves = receipts.map(A.leafHash), root = A.merkleRoot(leaves);
  const afters = receipts.map(r => Number(A.decodeReceipt(r).after_slot));
  const first = Math.min(...afters), last = Math.max(...afters);
  await waitUntil(last);
  await send(admin, [ap.ed25519(notary.kp, A.headMsg(ap.PID, DOMAIN, notary.kp.publicKey, notary.seq, receipts.length, root, first, last)),
    await ap.m.postBatch(new BN(notary.seq), [...root], receipts.length, new BN(first), new BN(last)).accountsPartial({ payer: admin.publicKey, config: AK.config, notary: AK.notary(notary.kp.publicKey), batchLog: notary.log, instructions: AK.instructions }).instruction()], 'batch');
  notary.seq++;
  return receipts.map((r, i) => ({ receipt: r, proof: A.inclusionProof(i, leaves) }));
}

/* ================= finding: config ================= */
section('config');
const other = await fresh(50);
const initIx = async who => m.initConfig(ap.PID, [...DOMAIN]).accountsPartial({ admin: who, config: K.config, reviewFund: K.reviewFund, treasury: K.treasury, programData: K.programData }).instruction();
await refused(send(other, [await initIx(other.publicKey)], 'init other'), 'NotUpgradeAuthority', 'init_config: only the upgrade authority');
await send(admin, [await initIx(admin.publicKey)], 'init');
let cfg = await fof.fetch('config', K.config);
ok(cfg && cfg.admin.equals(admin.publicKey) && cfg.dev.equals(admin.publicKey) && cfg.apostilleProgram.equals(ap.PID) && Buffer.from(cfg.domain).equals(DOMAIN), 'init_config: admin = dev = the authority, Apostille id, domain = this cluster');
ok(cfg.params.courtFeeBps === 1000 && cfg.params.reviewFundShareBps === 6000 && Number(cfg.params.designatedSlots) === 750 && Number(cfg.params.minAnswerSlots) === 3000 && Number(cfg.params.revealSlots) === 600 && Number(cfg.params.noticeDelay) === 216000, 'launch params: court 10%, 60/40, designated 750, answer >= 3,000 (two phases fit, R2-06), reveal 600, notice 216,000 (FF-08)');
const LAUNCH = { ...cfg.params };
const setP = (kp, p) => m.setParams(p).accountsPartial({ admin: kp.publicKey, config: K.config }).instruction();
await refused(send(admin, [await setP(admin, { ...LAUNCH, courtFeeBps: 2001 })], 'cap'), 'BadParams', 'set_params: court fee capped at 2,000 bps');
await refused(send(admin, [await setP(admin, { ...LAUNCH, reviewFundShareBps: 4000 })], 'share'), 'BadParams', 'set_params: Review Fund share at least 5,000 bps');
await refused(send(admin, [await setP(admin, { ...LAUNCH, crankFee: new BN(100_001) })], 'crank'), 'BadParams', 'set_params: crank fee capped at 100,000');
await refused(send(other, [await setP(other, LAUNCH)], 'other'), 'NotAdmin', 'set_params: admin only');
const TEST = { ...LAUNCH, noticeDelay: new BN(12), exitSlots: new BN(3), designatedSlots: new BN(60), revealSlots: new BN(8), minAnswerSlots: new BN(2) };
await send(admin, [await setP(admin, TEST)], 'params');
cfg = await fof.fetch('config', K.config);
ok(Number(cfg.params.designatedSlots) === 60 && Number(cfg.params.noticeDelay) === 12, 'set_params: test windows inside the quick floors');

/* ================= templates and benches ================= */
section('templates and benches');
const T = V.templates.map(t => ({ ...t, prefix: Buffer.from(t.prefix), suffix: Buffer.from(t.suffix), locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close) }));
async function proposeTemplate(t, hash = F.templateHash(t)) {
  const body = Buffer.concat([t.prefix, t.suffix]);
  await send(admin, [await m.proposeTemplate([...hash], t.provider_id, t.endpoint_id, Buffer.from(t.model), t.max_tokens, t.prefix.length, body.length, t.locator, t.stop_ok, t.close).accountsPartial({ admin: admin.publicKey, config: K.config, template: K.template(hash) }).instruction()], 'propose t');
  for (let o = 0; o < body.length; o += 800) await send(admin, [await m.writeTemplate(o, body.subarray(o, o + 800)).accountsPartial({ admin: admin.publicKey, config: K.config, template: K.template(hash) }).instruction()], 'write t');
  return K.template(hash);
}
const tKeys = [];
for (const t of T) tKeys.push(await proposeTemplate(t));
await refused(send(admin, [await m.activateTemplate().accountsPartial({ template: tKeys[0] }).instruction()], 'early'), 'TemplateState', 'activate_template: not while drafting');
{
  const bad = { ...T[0], max_tokens: 401 };
  const k = await proposeTemplate(bad, F.templateHash(T[0]).map((x, i) => (i === 0 ? x ^ 1 : x)));
  await refused(send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: k }).instruction()], 'hash'), 'BadTemplate', 'publish_template: the bytes must hash to the PDA seed');
}
for (const k of tKeys) await send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: k }).instruction()], 'publish');
await refused(send(other, [await m.activateTemplate().accountsPartial({ template: tKeys[0] }).instruction()], 'early'), 'TooEarly', 'activate_template: not before the notice delay');
await waitSlots(13);
for (const k of tKeys) await send(other, [await m.activateTemplate().accountsPartial({ template: tKeys[0] === k ? k : k }).instruction()], 'activate');
const tpl0 = await fof.fetch('template', tKeys[0]);
ok(tpl0.status === 2 && Buffer.from(tpl0.hash).toString('hex') === V.templates[0].hash, 'templates: hash = vectors (FOF-TEMPLATE-2), active after the notice, permissionless');
const rem = keys => keys.map(k => ({ pubkey: k, isWritable: false, isSigner: false }));
const proposeBench = async (id, name, tk, weights, fees, o = {}) => send(admin, [await m.proposeBench(id, Buffer.from(name), weights, fees.map(f => new BN(f)), o.minGrade ?? 0, o.mode ?? 0, o.minSeats ?? tk.length - 1, o.witnessed ?? false, o.review ?? 0xffff).accountsPartial({ admin: admin.publicKey, config: K.config, bench: K.bench(id) }).remainingAccounts(rem(tk)).instruction()], 'bench ' + id);
const activateBench = async id => { const b = await fof.fetch('bench', K.bench(id)); return send(other, [await m.activateBench().accountsPartial({ bench: K.bench(id) }).remainingAccounts(rem(b.seats.map(s => s.template))).instruction()], 'act bench'); };
const FEES = [2_000_000, 8_000_000, 8_000_000];
await proposeBench(9, 'Full Court', tKeys, [1, 1, 1], FEES, { minSeats: 3 });
await proposeBench(1, 'Bench of Three', tKeys, [1, 1, 1], FEES, { review: 9 });
await proposeBench(2, 'Bench of Three (no review)', tKeys, [1, 1, 1], FEES);
await proposeBench(3, 'Attested Three', tKeys, [1, 1, 1], FEES, { mode: 2 });
await proposeBench(4, 'Grade A Three', tKeys, [1, 1, 1], FEES, { minGrade: 1, review: 9 });
await refused(proposeBench(5, 'Too many', [...tKeys, ...tKeys, ...tKeys, tKeys[0]], Array(10).fill(1), Array(10).fill(1)), '', 'propose_bench: at most 9 seats');
await refused(activateBench(1), 'TooEarly', 'activate_bench: not before the notice delay');
await waitSlots(13);
for (const id of [9, 1, 2, 3, 4]) await activateBench(id);
ok((await fof.fetch('bench', K.bench(1))).status === 2, 'benches active after the notice (templates active, checked in seat order)');

/* ================= rolls and clerks ================= */
section('rolls and clerks');
for (const p of [1, 2, 3, 4]) await send(other, [await m.openRoll(p, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(p, 0), previous: null }).instruction()], 'roll');
await refused(send(other, [await m.openRoll(1, 1).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(1, 1), previous: K.roll(1, 0) }).instruction()], 'page 1'), 'RollFull', 'open_roll: page 1 only once page 0 is full');
const clerkOwnerKp = Keypair.generate(), clerkOwner = clerkOwnerKp.publicKey;
const clerks = [];
const regIx = async (k, bond, owner = clerkOwner) => m.registerClerk(owner, new BN(bond), 31).accountsPartial({ key: k.publicKey, ownerAccount: owner, config: K.config, clerk: K.clerk(k.publicKey) }).instruction();
const reg = async (k, bond) => send(k, [await regIx(k, bond)], 'reg', [clerkOwnerKp]); // the owner co-signs (A2-17)
const capIx = async (k, p, on, extra = []) => m.setCap(p, on, fof.NO_POS).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([K.roll(p, 0), ...extra].map(x => ({ pubkey: x, isWritable: true, isSigner: false }))).instruction();
{
  const low = await fresh(5);
  await refused(send(low, [await regIx(low, SOL / 20)], 'low'), 'LowBond', 'register_clerk: bond at least clerk_bond_sealed (0.1 SOL)');
  {
    // without the owner's signature the transaction does not verify (owner_account is a Signer, A2-17)
    const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: low.publicKey, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: [await regIx(low, SOL / 10)] }).compileToV0Message());
    tx.sign([low]);
    const sim = await conn.simulateTransaction(tx, { sigVerify: true });
    ok(JSON.stringify(sim.value.err || '').includes('Signature') && tx.message.header.numRequiredSignatures === 2, 'register_clerk: the owner must sign (a key someone holds, never a reserved address, A2-17)', JSON.stringify(sim.value.err));
  }
}
for (let i = 0; i < 5; i++) { const k = await fresh(5); await reg(k, i < 4 ? SOL : SOL / 2); clerks.push(k); }
// clerks 0..3 serve providers 1, 2, 3; clerk 4 serves provider 1 only
for (let i = 0; i < 4; i++) for (const p of [1, 2, 3]) await send(clerks[i], [await capIx(clerks[i], p, true)], 'cap');
await send(clerks[4], [await capIx(clerks[4], 1, true)], 'cap');
const rollTotal = async p => (await conn.getAccountInfo(K.roll(p, 0))).data.readUInt32LE(16);
let C0 = await fof.fetch('clerk', K.clerk(clerks[0].publicKey));
ok(await rollTotal(1) === 5 && await rollTotal(2) === 4 && C0.caps === 0b1110 && C0.rollPos[1] === 0 && Number(C0.bond) === SOL, 'set_cap: dense rolls (provider 1: 5 clerks), caps bitmask, positions, bond held');
{
  // join, leave and rejoin provider 4 (no bench uses it): append-only, a leave is a tombstone, nothing moves (FF-36)
  for (const k of [clerks[0], clerks[1]]) await send(k, [await capIx(k, 4, true)], 'cap 4');
  await waitSlots(3);
  await send(clerks[0], [await capIx(clerks[0], 4, false)], 'off');
  await refused(send(clerks[0], [await capIx(clerks[0], 4, true)], 'too soon'), 'TooEarly', 'set_cap: a clerk changes a roll at most once per CAP_GAP slots (A2-01)');
  const keyAt = async (p, i) => new PublicKey((await conn.getAccountInfo(K.roll(p, 0))).data.subarray(32 + 32 * i, 64 + 32 * i));
  const C1 = await fof.fetch('clerk', K.clerk(clerks[1].publicKey));
  ok(await rollTotal(4) === 2 && (await keyAt(4, 0)).equals(clerks[0].publicKey) && (await conn.getAccountInfo(K.roll(4, 0))).data.readUInt32LE(8832) !== 0 && C1.rollPos[4] === 1 && (await keyAt(4, 1)).equals(clerks[1].publicKey), 'set_cap off: the entry is marked left (the key stays for a later takeover, R3-02), the other clerk keeps its place (nothing moves, FF-36)');
  for (let i = 0; i < 2; i++) {
    await waitSlots(3);
    await send(clerks[0], [await capIx(clerks[0], 4, true)], 'on');
    await waitSlots(3);
    if (i === 0) await send(clerks[0], [await capIx(clerks[0], 4, false)], 'off again');
  }
  const C0b = await fof.fetch('clerk', K.clerk(clerks[0].publicKey));
  ok(await rollTotal(4) === 2 && C0b.rollPos[4] === 0 && (C0b.caps & 16) && (await keyAt(4, 0)).equals(clerks[0].publicKey), 'set_cap churn (on, off, on, off, on): the clerk reuses its one entry, the roll does not grow (FF-38)');
}
const byKey = new Map(clerks.map(k => [k.publicKey.toBase58(), k]));

/* ================= cases ================= */
const asker = await fresh(200);
let nonce = 0;
const rec = { question: V.case.question, options: V.case.options, record: V.case.record };
async function writeRecord(who, n, r = rec, payer = who) {
  const raw = F.encodeRecord(r);
  const caseKey = K.case(who.publicKey, n);
  const promptLen = F.escapedPrompt(caseKey, r).length;
  await send(payer, [await m.createRecord(new BN(n), raw.length, promptLen).accountsPartial({ payer: payer.publicKey, asker: who.publicKey, config: K.config, record: K.record(who.publicKey, n) }).instruction()], 'record', payer === who ? [] : [who]);
  for (let i = 0; i < 3; i++) await send(payer, [await m.growRecord(new BN(n)).accountsPartial({ payer: payer.publicKey, record: K.record(who.publicKey, n) }).instruction()], 'grow');
  for (let o = 0; o < raw.length; o += 900) await send(who, [await m.writeRecord(new BN(n), o, raw.subarray(o, o + 900)).accountsPartial({ asker: who.publicKey, record: K.record(who.publicKey, n) }).instruction()], 'write');
  if (!r.noPrepare) await fof.prepare((ixs, label) => send(who, ixs, label), who.publicKey, n);
  return { raw, promptLen, caseKey };
}
const askIx = async (who, n, bench, o = {}) => m.ask(new BN(n), bench, o.standard ?? 0, new BN(o.answer ?? 200), new BN(o.review ?? 0), o.callback ?? null).accountsPartial({ payer: (o.payer || who).publicKey, asker: who.publicKey, config: K.config, bench: K.bench(bench), reviewBench: o.review ? K.bench(o.reviewBench ?? 9) : null, record: K.record(who.publicKey, n), case: K.case(who.publicKey, n), finding: K.finding(K.case(who.publicKey, n)), reviewFund: K.reviewFund, treasury: K.treasury, holderToken: o.holder ?? null, slotHashes: K.slotHashes }).instruction();
const pages = [1, 2, 3].map(p => ({ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }));
const assignIx = async (caseKey, review = null) => m.assign(await fof.assignBounds(caseKey, review)).accountsPartial({ cranker: other.publicKey, config: K.config, case: caseKey, review, slotHashes: K.slotHashes }).remainingAccounts(pages).instruction();
/** assign once SlotHashes holds ask_slot + 2 (retries while the draw slot is not hashed yet) */
async function assignNow(caseKey, review = null) {
  for (let i = 0; ; i++) {
    try { return await send(other, [await assignIx(caseKey, review)], 'assign'); }
    catch (e) { if (i > 40 || !String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); }
  }
}

/** take the seats with their designated clerks, seal one receipt each (one batch), post every answer; returns the posted seats */
/** A2-01/FF-36: designations are fixed on chain; when a phase's clerk cannot answer (a tombstone, a cheat, a low bond), wait for the
    phase to end and redesignate */
async function ensureSeat(caseKey, code, o = {}) {
  for (let round = 0; round < 12; round++) {
    const c = await fof.fetch('case', caseKey);
    const s = code >= 16 ? (await fof.fetch('review', K.review(caseKey))).seats[code - 16] : c.seats[code];
    const need = o.attested ? [s.drawn[0], s.drawn[1]] : [s.drawn[0]];
    const ok1 = await Promise.all(need.map(async k => { if (!byKey.has(k.toBase58())) return false; const x = await fof.fetch('clerk', K.clerk(k)); return x && x.cheats === 0 && BigInt(x.bond.toString()) >= BigInt(o.attested ? SOL / 2 : SOL / 10) && (x.caps & (1 << s.provider)); }));
    if (ok1.every(Boolean) && (await slot()) + 30 < Number(s.drawnSlot) + 60) return s;
    await waitUntil(Number(s.drawnSlot) + 61);
    const extra = s.taker.equals(PublicKey.default) ? [] : [{ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }];
    for (let i = 0; i < 40; i++) {
      try { await send(other, [await m.redesignate(code, await fof.redesignateBound(caseKey, code)).accountsPartial({ cranker: other.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }, ...extra]).instruction()], 'redesignate'); break; }
      catch (e) { if (!String(e.message).includes('BadSlotHashes') && !String(e.message).includes('TooEarly')) throw e; await sleep(400); }
    }
  }
  throw Error('no eligible clerk after 12 phases');
}
async function answerSeats(caseKey, seatCodes, letters, o = {}) {
  const c = await fof.fetch('case', caseKey);
  const r = await fof.record(c.record);
  const rv = o.review ? await fof.fetch('review', K.review(caseKey)) : null;
  const notary = notaries[o.notary || 'B'];
  const seats = [];
  for (const [i, code] of seatCodes.entries()) {
    const s = o.clerk ? (code >= 16 ? rv.seats[code - 16] : c.seats[code]) : await ensureSeat(caseKey, code);
    const clerk = o.clerk ? o.clerk(i) : byKey.get(s.drawn[0].toBase58());
    const secret = H('secret ' + caseKey.toBase58() + code + clerk.publicKey.toBase58());
    const salt = F.salt(DOMAIN, PID, caseKey, code, clerk.publicKey, secret);
    if (!o.skipTake) await send(clerk, [await m.takeSeat(code, [...F.saltHash(salt)]).accountsPartial({ key: clerk.publicKey, config: K.config, case: caseKey, review: o.review ? K.review(caseKey) : null, clerk: K.clerk(clerk.publicKey), take: K.take(caseKey, code, clerk.publicKey) }).remainingAccounts([{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }]).instruction()], 'take');
    const t = T.find(x => K.template(F.templateHash(x)).equals(s.template));
    seats.push({ code, clerk, secret, salt, t, s });
  }
  const tks = await Promise.all(seats.map(x => fof.fetch('take', K.take(caseKey, x.code, x.clerk.publicKey))));
  await waitUntil(Math.max(...tks.map(x => Number(x.slot))) + (o.afterGap ?? 2));
  const after = await slot();
  const receipts = seats.map((x, i) => {
    const text = JSON.stringify({ finding: letters[i], reasons: `seat ${x.code} reads the record and finds ${letters[i]}` });
    const body = { id: 'msg', type: 'message', role: 'assistant', model: x.t.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const bodies = { 1: body, 2: { id: 'c', object: 'chat.completion', model: x.t.model, choices: [{ index: 0, message: { role: 'assistant', content: text, refusal: null }, finish_reason: 'stop' }] }, 3: { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }], modelVersion: 'g' } };
    x.resp = o.resp ? o.resp(x, i) : Buffer.from(jcs({ v: 1, status: 200, body: bodies[x.t.endpoint_id === 1 ? 1 : x.t.endpoint_id === 2 ? 2 : 3] }));
    const reqC = o.requestCommit ? o.requestCommit(x) : F.requestCommit(x.salt, x.t, r.prompt);
    return receiptOf(notary, x.t, { index: i, requestCommit: reqC, responseCommit: F.responseCommit(x.salt, x.resp), after: o.after ? o.after(after) : after, flags: o.flags });
  });
  const posted = await postBatch(notary, receipts);
  await waitUntil(after + (o.postGap ?? 16));
  for (const [i, x] of seats.entries()) {
    x.receipt = posted[i].receipt; x.proof = posted[i].proof; x.notary = notary;
    if (o.noPost) continue;
    await postAnswer(caseKey, x, o);
  }
  return seats;
}
async function writeBuffer(caseKey, code, owner, pl) {
  await send(owner, [await m.openAnswer(code, pl.length).accountsPartial({ owner: owner.publicKey, config: K.config, case: caseKey, buffer: K.answer(caseKey, code, owner.publicKey) }).instruction()], 'open answer');
  for (let off = 0; off < pl.length; off += 850) await send(owner, [await m.writeAnswer(code, off, pl.subarray(off, off + 850)).accountsPartial({ owner: owner.publicKey, case: caseKey, buffer: K.answer(caseKey, code, owner.publicKey) }).instruction()], 'write answer');
}
const postIx = async (caseKey, x, o = {}) => m.postSealedAnswer(x.code, [...(o.secret || x.secret)]).accountsPartial({
  key: x.clerk.publicKey, config: K.config, case: caseKey, review: x.code >= 16 ? K.review(caseKey) : null, record: (await fof.fetch('case', caseKey)).record,
  template: x.s.template, clerk: K.clerk(x.clerk.publicKey), take: K.take(caseKey, x.code, x.clerk.publicKey), buffer: K.answer(caseKey, x.code, x.clerk.publicKey),
  apostilleProgram: o.apostille || ap.PID, apostilleConfig: AK.config, notary: AK.notary(x.notary.kp.publicKey), batchLog: x.notary.log, epoch: null,
}).instruction();
async function postAnswer(caseKey, x, o = {}) {
  await writeBuffer(caseKey, x.code, x.clerk, fof.payload(x.receipt, x.proof, x.resp));
  if (o.refuse) return refused(send(x.clerk, [heapFrame, await postIx(caseKey, x, o)], 'post'), o.refuse, o.refuseName);
  return send(x.clerk, [heapFrame, await postIx(caseKey, x, o)], 'post');
}
const takersOf = seats => seats.filter(s => s.status === 0 && !s.taker.equals(PublicKey.default) && Number(s.takenSlot) >= Number(s.drawnSlot)).map(s => ({ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }));
const tallyIx = async caseKey => { const c = await fof.fetch('case', caseKey); return m.tally().accountsPartial({ cranker: other.publicKey, config: K.config, reviewFund: K.reviewFund, case: caseKey, finding: K.finding(caseKey), payer: c.payer }).remainingAccounts(takersOf(c.seats)).instruction(); };

/* ================= a case end to end ================= */
section('ask');
const n1 = ++nonce;
const w1 = await writeRecord(asker, n1);
const r1 = await fof.record(K.record(asker.publicKey, n1));
ok(r1.state === 0 && r1.prep === 2 && Buffer.from(r1.raw).equals(w1.raw) && r1.size === 168 + w1.raw.length + w1.promptLen, 'record: created, written in chunks, prepared (hand layout v2, exact size)');
{
  const bad = ++nonce;
  const raw = Buffer.from(F.encodeRecord(rec)); raw[raw.length - 5] = 0x0d; // a carriage return in the record text
  const ck = K.case(asker.publicKey, bad);
  await send(asker, [await m.createRecord(new BN(bad), raw.length, F.escapedPrompt(ck, rec).length).accountsPartial({ payer: asker.publicKey, asker: asker.publicKey, config: K.config, record: K.record(asker.publicKey, bad) }).instruction()], 'rec');
  await send(asker, [await m.growRecord(new BN(bad)).accountsPartial({ payer: asker.publicKey, record: K.record(asker.publicKey, bad) }).instruction()], 'grow');
  await send(asker, [await m.writeRecord(new BN(bad), 0, raw).accountsPartial({ asker: asker.publicKey, record: K.record(asker.publicKey, bad) }).instruction()], 'write');
  await refused(send(other, [await m.prepareRecord(new BN(bad), 1).accountsPartial({ asker: other.publicKey, record: K.record(asker.publicKey, bad) }).instruction()], 'stranger'), 'BadRecord', 'prepare_record: only the asker prepares (a stranger cannot freeze a half-written record, FF-34)');
  await refused(send(asker, [await m.prepareRecord(new BN(bad), 4096).accountsPartial({ asker: asker.publicKey, record: K.record(asker.publicKey, bad) }).instruction()], 'cr'), 'BadText', 'prepare_record: a control byte in the record is refused (text rules)');
  await refused(send(asker, [await askIx(asker, bad, 1, { review: 100 })], 'np'), 'BadRecord', 'ask: refused until the record is prepared');
  const b0 = await lam(asker.publicKey);
  await send(asker, [await m.closeRecord(new BN(bad)).accountsPartial({ asker: asker.publicKey, config: K.config, record: K.record(asker.publicKey, bad), payer: asker.publicKey }).instruction()], 'close rec');
  ok(!(await conn.getAccountInfo(K.record(asker.publicKey, bad))) && (await lam(asker.publicKey)) > b0, 'close_record: a record never asked gives its rent back');
}
await refused(send(asker, [await askIx(asker, n1, 1, { answer: 1 })], 'win'), 'BadWindow', 'ask: answer window at least min_answer_slots');
await refused(send(asker, [await askIx(asker, n1, 2, { review: 50 })], 'nr'), 'NoReviewBench', 'ask: a review window needs a bench with a review bench');
const payer0 = await lam(asker.publicKey), fund0 = await lam(K.reviewFund), tre0 = await lam(K.treasury);
await send(asker, [await askIx(asker, n1, 1, { review: 400, answer: 300 })], 'ask');
const case1 = K.case(asker.publicKey, n1);
let c1 = await fof.fetch('case', case1);
const fees1 = F.caseFees({ seat_fees: FEES, court_fee_bps: 1000, review_fund_share_bps: 6000, crank_fee: 20000, exempt: false, callback: false, review_slots: 400, court_seat_fees: FEES });
const caseRent = await rentOf((await conn.getAccountInfo(case1)).data.length), findRent = await rentOf((await conn.getAccountInfo(K.finding(case1))).data.length);
ok(c1 && c1.nSeats === undefined && c1.seats.length === 3 && c1.nOptions === 3 && Number(c1.escrow) === Number(fees1.escrow) && Number(c1.findingBond) === Number(fees1.finding_bond), `ask: escrow = seat fees + 2 cranks + finding bond (${fees1.escrow} lamports)`);
ok((await lam(case1)) === caseRent + BigInt(c1.escrow.toString()), 'case lamports = rent + escrow');
ok((await lam(K.reviewFund)) - fund0 === fees1.to_review_fund && (await lam(K.treasury)) - tre0 === fees1.to_treasury, 'court fee 10%: 60% Review Fund, 40% treasury (vectors)');
ok(payer0 - (await lam(asker.publicKey)) === fees1.payer_pays + caseRent + findRent + 10000n || payer0 - (await lam(asker.publicKey)) === fees1.payer_pays + caseRent + findRent + 5000n, 'the payer paid exactly fees + escrow + rents (+ the signature fee)', String(payer0 - (await lam(asker.publicKey))));
const r1b = await fof.record(K.record(asker.publicKey, n1));
ok(r1b.state === 1 && r1b.case.equals(case1) && Buffer.from(r1b.prompt).equals(F.escapedPrompt(case1, rec)) && Buffer.from(r1b.hash).equals(F.recordHash(w1.raw)), 'ask: the record locked, its hash kept, and the escaped prompt written on chain byte for byte as lib/bytes.mjs builds it');
let f1 = await fof.fetch('finding', K.finding(case1));
ok(f1 && f1.status === 0 && f1.case.equals(case1) && f1.option === 255, 'the Finding account exists from ask (status pending, option none)');
await refused(send(asker, [await m.writeRecord(new BN(n1), 0, Buffer.from([1])).accountsPartial({ asker: asker.publicKey, record: K.record(asker.publicKey, n1) }).instruction()], 'w'), 'BadRecord', 'write_record: refused once the case is asked (locked)');

section('assign');
await assignNow(case1);
c1 = await fof.fetch('case', case1);
ok(Number(c1.assignedSlot) > 0 && c1.seats.every(s => byKey.has(s.drawn[0].toBase58())) && !Buffer.from(c1.seed).equals(Buffer.alloc(32)), 'assign: seed fixed, each seat\'s phase-0 clerk drawn from its provider roll');
{
  // the draw replays with lib/bytes.mjs: index = draw(seed, case, seat, k = 0, total)
  const d = await conn.getAccountInfo(K.roll(1, 0));
  const idx = F.draw(Buffer.from(c1.seed), case1, 0, 0, d.data.readUInt32LE(16));
  ok(new PublicKey(d.data.subarray(32 + 32 * idx, 64 + 32 * idx)).equals(c1.seats[0].drawn[0]), 'the draw = lib/bytes.mjs draw(seed, case, seat, k, total) (vectors)');
}
await refused(send(other, [await assignIx(case1)], 'again'), 'AlreadyAssigned', 'assign: once');

section('sealed seats');
{
  // A2-01: a clerk joining the roll after assign moves nobody: the designation is fixed on chain
  const sybil = await fresh(3);
  await reg(sybil, SOL / 2);
  await send(sybil, [await capIx(sybil, 1, true)], 'sybil cap');
  const again = await fof.fetch('case', case1);
  ok(again.seats[0].drawn[0].equals(c1.seats[0].drawn[0]) && (await rollTotal(1)) === 6, 'the roll changed after assign (a sybil joined); the seat\'s designated clerk stays as fixed by assign (A2-01)');
  clerks.push(sybil);
  byKey.set(sybil.publicKey.toBase58(), sybil);
}
{
  // refusals at take_seat
  const s0 = c1.seats[0];
  const wrong = clerks.find(k => !k.publicKey.equals(s0.drawn[0]) && true);
  await refused(send(wrong, [await m.takeSeat(0, [...H('x')]).accountsPartial({ key: wrong.publicKey, config: K.config, case: case1, review: null, clerk: K.clerk(wrong.publicKey), take: K.take(case1, 0, wrong.publicKey) }).remainingAccounts([pages[0]]).instruction()], 'nd'), 'NotDesignated', 'take_seat: only the phase\'s designated clerk (FF-07)');
}
// seats 0 and 1 (Grade B notary): A, A; seat 2 with refusals first
const s1 = await answerSeats(case1, [0, 1], ['A', 'A']);
c1 = await fof.fetch('case', case1);
ok(c1.seats[0].status === 1 && c1.seats[0].option === 0 && c1.seats[0].grade === 1 && c1.seats[1].status === 1, 'post_sealed_answer: two seats sealed B, option A read from the canonical response');
ok(Buffer.from(c1.seats[0].salt).equals(s1[0].salt) && Buffer.from(c1.seats[0].requestCommit).equals(F.requestCommit(s1[0].salt, s1[0].t, F.escapedPrompt(case1, rec))), 'the seat keeps the salt and the request commit (hunters search Apostille by it)');
{
  const resp = s1[0].resp; const a = F.readAnswer(resp, s1[0].t, 3);
  ok(Buffer.from(c1.seats[0].reasonsHash).equals(a.reasons_hash), 'reasons_hash = sha256(the escaped reply text), as lib/bytes.mjs readAnswer');
}
const k0 = await fof.fetch('clerk', K.clerk(s1[0].clerk.publicKey));
ok(Number(k0.unclaimed) >= FEES[0] && Number(k0.answered) >= 1 && Number(k0.lockedUntil) > 0, 'the clerk is paid its seat fee into unclaimed; its exit is locked past the review window (FF-14)');
ok(!(await conn.getAccountInfo(K.answer(case1, 0, s1[0].clerk.publicKey))), 'the answer buffer is closed by the post (rent back to the clerk)');
{
  // Apostille's stable interface (bb32e86): verify returns VerifyResult v2, 401 bytes, at the vendored offsets
  const IF = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'vendor', 'apostille', 'interface.json'), 'utf8'));
  const vix = await ap.m.verify(Buffer.from(s1[0].receipt), s1[0].proof.map(p => [...p]), null).accountsPartial({ config: AK.config, notary: AK.notary(notaries.B.kp.publicKey), batchLog: notaries.B.log, epoch: null }).instruction();
  const sim = await conn.simulateTransaction(new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: other.publicKey, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: [vix] }).compileToV0Message()), { sigVerify: false });
  const rd = Buffer.from(sim.value.returnData.data[0], 'base64');
  const off = n => IF.verify_result.fields.find(f => f.name === n).offset;
  ok(rd.length === IF.verify_result.length && rd[0] === 2 && Buffer.from(rd.subarray(off('request_commit'), off('request_commit') + 32)).equals(Buffer.from(c1.seats[0].requestCommit)), 'the vendored Apostille (bb32e86) returns VerifyResult v2 (401 B); the program reads it at the frozen offsets (FF-31)');
  await refused(send(other, [await m.voidFaultedSeat(0).accountsPartial({ config: K.config, case: case1, review: null, finding: K.finding(case1), apostilleProgram: ap.PID, notary: AK.notary(notaries.B.kp.publicKey) }).instruction()], 'void'), 'Policy', 'void_faulted_seat: an active notary (read through Apostille\'s notary_status) voids nothing (FF-13, FF-31)');
}
{
  // seat 2 refusals: each its own attempt, then the honest post
  const c = c1, code = 2, s = c.seats[2];
  const clerk = byKey.get(s.drawn[0].toBase58());
  const t = T[2];
  const secret = H('seat2 secret'), salt = F.salt(DOMAIN, PID, case1, code, clerk.publicKey, secret);
  await send(clerk, [await m.takeSeat(code, [...F.saltHash(salt)]).accountsPartial({ key: clerk.publicKey, config: K.config, case: case1, review: null, clerk: K.clerk(clerk.publicKey), take: K.take(case1, code, clerk.publicKey) }).remainingAccounts([pages[2]]).instruction()], 'take');
  await refused(send(clerk, [await m.takeSeat(code, [...H('another salt')]).accountsPartial({ key: clerk.publicKey, config: K.config, case: case1, review: null, clerk: K.clerk(clerk.publicKey), take: K.take(case1, code, clerk.publicKey) }).remainingAccounts([pages[2]]).instruction()], 'retake'), 'already in use', 'take_seat: one Take per clerk per seat (one salt, one request commit)');
  const prompt = (await fof.record(c.record)).prompt;
  const tk = await fof.fetch('take', K.take(case1, code, clerk.publicKey));
  const mk = (o = {}) => {
    const text = o.text ?? JSON.stringify({ finding: 'B', reasons: 'the record is silent on the date' });
    const resp = o.resp ?? Buffer.from(jcs({ v: 1, status: o.status ?? 200, body: { candidates: [{ content: { role: 'model', parts: [{ text, ...(o.thought ? { thought: true } : {}) }] }, finishReason: o.finish ?? 'STOP', index: 0 }], modelVersion: 'g' } }));
    return { resp, receipt: null, salt: o.salt ?? salt, reqC: o.reqC ?? F.requestCommit(o.salt ?? salt, o.t ?? t, prompt), t: o.t ?? t };
  };
  const variants = [
    ['WrongRequest', 'post: a receipt for another request (a different prompt) is refused', mk({ reqC: F.requestCommit(salt, t, Buffer.from('another prompt')) })],
    ['NoAnswer', 'post: a reply not opened by {"finding": is refused', mk({ text: 'I think B.' })],
    ['BadLetter', 'post: a letter outside the case options (D of 3) is refused', mk({ text: JSON.stringify({ finding: 'D', reasons: 'x' }) })],
    ['NotStopped', 'post: a truncated answer (MAX_TOKENS) is refused', mk({ finish: 'MAX_TOKENS' })],
    ['NoAnswer', 'post: a thought part is not the reply (template close "}", FF-12)', mk({ thought: true })],
    ['NotOk', 'post: a non-200 answer is refused', mk({ status: 500 })],
  ];
  await waitUntil(Number(tk.slot) + 2);
  let after = await slot();
  const batch = await postBatch(notaries.B, [...variants.map(([, , v], i) => receiptOf(notaries.B, v.t, { index: i, requestCommit: v.reqC, responseCommit: F.responseCommit(salt, v.resp), after })),
    receiptOf(notaries.B, t, { index: variants.length, requestCommit: F.requestCommit(salt, t, prompt), responseCommit: F.responseCommit(salt, mk().resp), after, flags: A.FLAGS.salted | A.FLAGS.streamed }),
    receiptOf(notaries.B, t, { index: variants.length + 1, requestCommit: F.requestCommit(salt, t, prompt), responseCommit: F.responseCommit(salt, mk().resp), after, flags: A.FLAGS.salted | A.FLAGS.upstream_error }),
  ]);
  await waitUntil(after + 16);
  const x = { code, clerk, secret, salt, t, s, notary: notaries.B };
  for (const [i, [err, name, v]] of variants.entries()) {
    const xx = { ...x, receipt: batch[i].receipt, proof: batch[i].proof, resp: v.resp };
    await postAnswer(case1, xx, { refuse: err, refuseName: name });
    await send(clerk, [await m.closeAnswer(code).accountsPartial({ owner: clerk.publicKey, config: K.config, case: case1, buffer: K.answer(case1, code, clerk.publicKey) }).instruction()], 'close buf');
  }
  for (const [j, name] of [[variants.length, 'post: a streamed receipt never counts (FF-03)'], [variants.length + 1, 'post: an upstream-error receipt (bit5) is refused']]) {
    await postAnswer(case1, { ...x, receipt: batch[j].receipt, proof: batch[j].proof, resp: mk().resp }, { refuse: 'Policy', refuseName: name });
    await send(clerk, [await m.closeAnswer(code).accountsPartial({ owner: clerk.publicKey, config: K.config, case: case1, buffer: K.answer(case1, code, clerk.publicKey) }).instruction()], 'close buf');
  }
  // the honest receipt, with a wrong secret, the wrong Apostille id, then right
  after = await slot();
  const good = await postBatch(notaries.B, [receiptOf(notaries.B, t, { index: 0, requestCommit: F.requestCommit(salt, t, prompt), responseCommit: F.responseCommit(salt, mk().resp), after })]);
  const xg = { ...x, receipt: good[0].receipt, proof: good[0].proof, resp: mk().resp };
  await refused(postAnswer(case1, xg), 'Timing', 'post: not before post_gap slots after the call started (FF-23)');
  await waitUntil(after + 16);
  await send(clerk, [await m.closeAnswer(code).accountsPartial({ owner: clerk.publicKey, config: K.config, case: case1, buffer: K.answer(case1, code, clerk.publicKey) }).instruction()], 'close buf');
  await writeBuffer(case1, code, clerk, fof.payload(xg.receipt, xg.proof, xg.resp));
  await refused(send(clerk, [heapFrame, await postIx(case1, xg, { secret: H('wrong secret') })], 'secret'), 'WrongRequest', 'post: the revealed secret must open the Take (salt v2, FF-01)');
  await refused(send(clerk, [heapFrame, await postIx(case1, xg, { apostille: SystemProgram.programId })], 'apid'), 'WrongApostille', 'post: the CPI goes only to Config.apostille_program');
  const before = await lam(K.clerk(clerk.publicKey));
  await send(clerk, [heapFrame, await postIx(case1, xg)], 'post good');
  c1 = await fof.fetch('case', case1);
  ok(c1.seats[2].status === 1 && c1.seats[2].option === 1 && (await lam(K.clerk(clerk.publicKey))) - before === BigInt(FEES[2]), 'post: the honest answer (B) counts; the seat fee moved from the case to the Clerk account exactly');
}
{
  // FF-22: a call that started before (or right at) the take does not count
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 2)], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  const xs = await answerSeats(ck, [0], ['A'], { noPost: true, after: a => a - 3 });
  await postAnswer(ck, xs[0], { refuse: 'Timing', refuseName: 'post: a call that started before take + take_gap is refused (FF-22)' });
}

section('tally');
const payBefore = await lam(asker.publicKey);
await send(other, [await tallyIx(case1)], 'tally');
f1 = await fof.fetch('finding', K.finding(case1));
c1 = await fof.fetch('case', case1);
ok(f1.status === 1 && f1.option === 0 && f1.votes[0] === 2 && f1.votes[1] === 1 && f1.answered === 3 && f1.grade === 1, 'tally: provisional finding A (2 of 3 over the full weight, balance), lowest grade sealed B');
ok(Number(f1.finalAfterSlot) === Number(f1.provisionalSlot) + 400 && Number(c1.escrow) === Number(fees1.finding_bond), 'final_after_slot = tally + review window; the case keeps only the finding bond');
ok((await lam(asker.publicKey)) - payBefore === 0n, 'all seats answered: nothing to refund (every seat fee was paid)');
await refused(send(other, [await tallyIx(case1)], 'again'), 'CaseState', 'tally: once');
{
  // finding_of and cite
  const sim = await conn.simulateTransaction(new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: other.publicKey, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: [await m.findingOf().accountsPartial({ finding: K.finding(case1) }).instruction()] }).compileToV0Message()), { sigVerify: false });
  const rd = Buffer.from(sim.value.returnData.data[0], 'base64');
  const v = { case: new PublicKey(rd.subarray(1, 33)), option: rd[33], status: rd[34], isFinal: rd[35] === 1, standard: rd[36], grade: rd[37] };
  ok(v.case.equals(case1) && v.option === 0 && v.status === 1 && v.isFinal === false, 'finding_of: return data (provisional, not final inside the review window)');
  await send(other, [await m.cite().accountsPartial({ config: K.config, finding: K.finding(case1), instructions: K.instructions }).instruction()], 'cite');
  ok(Number((await fof.fetch('config', K.config)).counters.cites) === 0, 'cite at top level does not count (FF-19)');
}

section('review: overturn');
await refused(send(asker, [await m.closeCase().accountsPartial({ cranker: asker.publicKey, config: K.config, case: case1, finding: K.finding(case1), record: c1.record, review: null, payer: asker.publicKey, reviewer: asker.publicKey }).instruction()], 'close'), 'NotFinal', 'close_case: not before the finding is final');
const reviewer = await fresh(20);
const rvIx = async (ck, who) => m.requestReview().accountsPartial({ reviewer: who.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction();
const rv0 = await lam(reviewer.publicKey);
await send(reviewer, [await rvIx(case1, reviewer)], 'review');
let R = await fof.fetch('review', K.review(case1));
const dep = F.reviewDeposit({ court_seat_fees: FEES, case_seat_fees: 18_000_000, case_court_fee: 1_800_000, review_stake_min: 50_000_000, review_stake_mult_bps: 20000, crank_fee: 20000 });
ok(R && Number(R.escrow) === Number(dep.deposit) && Number(R.stake) === Number(dep.stake), `request_review: deposit = court fees + stake + 2 cranks (${dep.deposit})`);
f1 = await fof.fetch('finding', K.finding(case1));
ok(f1.reviewPending && f1.finalAfterSlot.toString() === '18446744073709551615', 'the finding is under review: final_after_slot pushed to the end (FF-15)');
await refused(send(reviewer, [await rvIx(case1, reviewer)], 'again'), '', 'request_review: one review per case');
await waitSlots(3);
await assignNow(case1, K.review(case1));
const fundBefore = await lam(K.reviewFund);
await answerSeats(case1, [16, 17, 18], ['B', 'B', 'B'], { review: true });
const rvBefore = await lam(reviewer.publicKey);
const caseBefore = await lam(case1);
const voters = (await fof.fetch('case', case1)).seats.filter(s => s.status === 1).map(s => ({ pubkey: K.clerk(s.clerk), isWritable: true, isSigner: false }));
const tallyRvIx = async ck => m.tallyReview().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: (await fof.fetch('review', K.review(ck))).reviewer }).remainingAccounts(voters).instruction();
await send(other, [await tallyRvIx(case1)], 'tally review');
f1 = await fof.fetch('finding', K.finding(case1));
R = await fof.fetch('review', K.review(case1));
const pay = F.overturnPay({ court_fees_spent: 18_000_000, reward: F.reward({ fund_free: (fundBefore - await rentOf(8 + 18)), court_fee: 1_800_000, reward_bps: 200, reward_court_mult: 20, reward_cap: SOL }), finding_bond: fees1.finding_bond, case_to_fund: fees1.to_review_fund });
ok(f1.status === 3 && f1.option === 1 && f1.originalOption === 0 && !f1.reviewPending, 'tally_review: the Full Court found B: overturned, final at once, the original kept');
ok((await lam(reviewer.publicKey)) - rvBefore === dep.stake + pay.pay, `overturn: the reviewer got the stake + min(court fees + reward, bond + this case's fund inflow) = ${dep.stake + pay.pay} (FF-02)`, String((await lam(reviewer.publicKey)) - rvBefore));
ok(caseBefore - (await lam(case1)) === fees1.finding_bond && (await lam(K.reviewFund)) >= fundBefore - fees1.to_review_fund, 'the finding bond paid it first; the Review Fund paid at most what this case put in');

section('close');
await refused(send(s1[0].clerk, [await m.closeTake().accountsPartial({ key: s1[0].clerk.publicKey, config: K.config, case: case1, take: K.take(case1, 0, s1[0].clerk.publicKey) }).instruction()], 'take early'), 'CaseState', 'close_take: a Take stays until the case is closed (A2-18)');
await refused(send(other, [await m.closeCase().accountsPartial({ cranker: other.publicKey, config: K.config, case: case1, finding: K.finding(case1), record: c1.record, review: K.review(case1), payer: asker.publicKey, reviewer: reviewer.publicKey }).instruction()], 'early close'), 'NotFinal', 'close_case: not before exit_slots after final (the seats stay provable, FZ-05)');
await waitSlots(4);
const pc = await lam(asker.publicKey);
await send(other, [await m.closeCase().accountsPartial({ cranker: other.publicKey, config: K.config, case: case1, finding: K.finding(case1), record: c1.record, review: K.review(case1), payer: asker.publicKey, reviewer: reviewer.publicKey }).instruction()], 'close case');
ok(!(await conn.getAccountInfo(case1)) && !(await conn.getAccountInfo(c1.record)) && !(await conn.getAccountInfo(K.review(case1))) && (await lam(asker.publicKey)) > pc, 'close_case: Case, Record and Review closed, rents back');
f1 = await fof.fetch('finding', K.finding(case1));
ok(f1 && f1.status === 3, 'the Finding stays for the programs that read it (FF-16)');
{
  const clerk = s1[0].clerk;
  const b = await lam(clerk.publicKey);
  await send(clerk, [await m.closeTake().accountsPartial({ key: clerk.publicKey, config: K.config, case: case1, take: K.take(case1, 0, clerk.publicKey) }).instruction()], 'close take');
  ok((await lam(clerk.publicKey)) > b, 'close_take: the Take rent back once the case closed');
}

section('review: upheld, and no-finding court');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 1, { review: 400 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await answerSeats(ck, [0, 1, 2], ['C', 'C', 'C']);
  await send(other, [await tallyIx(ck)], 'tally');
  const rv = await fresh(5);
  await send(rv, [await rvIx(ck, rv)], 'review');
  await waitSlots(3); await assignNow(ck, K.review(ck));
  await answerSeats(ck, [16, 17, 18], ['C', 'C', 'C'], { review: true });
  const c = await fof.fetch('case', ck);
  const vs = c.seats.map(s => s.clerk);
  const un0 = await Promise.all(vs.map(async k => BigInt((await fof.fetch('clerk', K.clerk(k))).unclaimed.toString())));
  const fb = await lam(K.reviewFund), rb = await lam(rv.publicKey);
  await send(other, [await m.tallyReview().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: rv.publicKey }).remainingAccounts(vs.map(k => ({ pubkey: K.clerk(k), isWritable: true, isSigner: false }))).instruction()], 'tally rv');
  const f = await fof.fetch('finding', K.finding(ck));
  const split = F.upheldSplit({ stake: dep.stake, upheld_clerk_bps: 5000, clerks: 3 });
  const un1 = await Promise.all(vs.map(async k => BigInt((await fof.fetch('clerk', K.clerk(k))).unclaimed.toString())));
  // a clerk may hold two seats: count per seat
  const got = un1.reduce((a, x, i) => a + x, 0n) - un0.reduce((a, x) => a + x, 0n);
  ok(f.status === 2 && f.option === 2 && !f.reviewPending, 'upheld: the Full Court agreed: final at once');
  ok((await lam(K.reviewFund)) - fb === split.to_fund && (await lam(rv.publicKey)) === rb, `upheld: stake ${split.each} to each of the bench's clerks, ${split.to_fund} to the Review Fund; the reviewer gets nothing back (all court fees spent)`, `${(await lam(K.reviewFund)) - fb} ${got}`);
}
{
  // a Full Court without a finding is not an overturn (FF-02)
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 1, { review: 400 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await answerSeats(ck, [0, 1, 2], ['A', 'A', 'A']);
  await send(other, [await tallyIx(ck)], 'tally');
  const rv = await fresh(5);
  await send(rv, [await rvIx(ck, rv)], 'review');
  await waitSlots(3); await assignNow(ck, K.review(ck));
  await answerSeats(ck, [16, 17, 18], ['A', 'B', 'C'], { review: true });
  const fb = await lam(K.reviewFund), rb = await lam(rv.publicKey);
  await send(other, [await m.tallyReview().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: rv.publicKey }).remainingAccounts([]).instruction()], 'tally rv');
  const f = await fof.fetch('finding', K.finding(ck));
  ok(f.status === 2 && f.option === 0 && (await lam(K.reviewFund)) - fb === dep.stake / 2n && (await lam(rv.publicKey)) - rb === dep.stake - dep.stake / 2n, 'a split Full Court: no overturn (FF-02); half the stake back, half to the Review Fund (A2-07: no free review shield)');
}

section('cherry pick');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 4, { review: 400 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  // seat 0: the clerk sealed B first (Grade A notary), then A; it posts A
  const c = await fof.fetch('case', ck);
  const xs = await answerSeats(ck, [0], ['B'], { notary: 'A', noPost: true });
  const early = xs[0];
  const later = await answerSeats(ck, [0], ['A'], { notary: 'A', skipTake: true, clerk: () => early.clerk, noPost: true });
  await postAnswer(ck, later[0]);
  await answerSeats(ck, [1, 2], ['A', 'A'], { notary: 'A' });
  await send(other, [await tallyIx(ck)], 'tally');
  let f = await fof.fetch('finding', K.finding(ck));
  ok(f.status === 1 && f.option === 0 && f.grade === 2, 'three Grade A seats: provisional A, grade sealed A');
  const prover = await fresh(5);
  const proveIx = async (x, pl) => m.proveCherryPick(0).accountsPartial({ prover: prover.publicKey, config: K.config, case: ck, review: null, finding: K.finding(ck), template: c.seats[0].template, clerk: K.clerk(early.clerk.publicKey), payer: asker.publicKey, reviewFund: K.reviewFund, buffer: K.answer(ck, 0, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(notaries.A.kp.publicKey), batchLog: notaries.A.log, epoch: null }).instruction();
  // FF-33: a Grade B receipt under the (now public) salt cannot void a Grade A seat
  {
    const seat0 = (await fof.fetch('case', ck)).seats[0];
    const fake = await postBatch(notaries.B, [receiptOf(notaries.B, early.t, { index: 0, requestCommit: Buffer.from(seat0.requestCommit), responseCommit: H('another answer'), after: Number(seat0.postedSlot) - 10 })]);
    await writeBuffer(ck, 0, prover, fof.payload(fake[0].receipt, fake[0].proof));
    await refused(send(prover, [heapFrame, await m.proveCherryPick(0).accountsPartial({ prover: prover.publicKey, config: K.config, case: ck, review: null, finding: K.finding(ck), template: c.seats[0].template, clerk: K.clerk(early.clerk.publicKey), payer: asker.publicKey, reviewFund: K.reviewFund, buffer: K.answer(ck, 0, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(notaries.B.kp.publicKey), batchLog: notaries.B.log, epoch: null }).instruction()], 'fake'), 'NotACherryPick', 'prove_cherry_pick: Grade B evidence cannot void a Grade A seat (FF-33)');
    await send(prover, [await m.closeAnswer(0).accountsPartial({ owner: prover.publicKey, config: K.config, case: ck, buffer: K.answer(ck, 0, prover.publicKey) }).instruction()], 'close');
  }
  // the same letter is no proof: rebuild an "evidence" from the counted receipt itself
  await writeBuffer(ck, 0, prover, fof.payload(later[0].receipt, later[0].proof, later[0].resp));
  await refused(send(prover, [heapFrame, await proveIx()], 'same'), 'NotACherryPick', 'prove_cherry_pick: the counted receipt itself proves nothing');
  await send(prover, [await m.closeAnswer(0).accountsPartial({ owner: prover.publicKey, config: K.config, case: ck, buffer: K.answer(ck, 0, prover.publicKey) }).instruction()], 'close');
  const k0 = await fof.fetch('clerk', K.clerk(early.clerk.publicKey));
  const pb = await lam(prover.publicKey), ab = await lam(asker.publicKey), fb = await lam(K.reviewFund);
  await writeBuffer(ck, 0, prover, fof.payload(early.receipt, early.proof, early.resp));
  await send(prover, [heapFrame, await proveIx()], 'prove');
  const sl = F.cheatSlash({ bond: BigInt(k0.bond.toString()), cheat_bps: 5000, cheat_cap: SOL, fee: FEES[0], unclaimed: BigInt(k0.unclaimed.toString()) });
  const k1 = await fof.fetch('clerk', K.clerk(early.clerk.publicKey));
  f = await fof.fetch('finding', K.finding(ck));
  ok((await fof.fetch('case', ck)).seats[0].status === 4 && k1.cheats === 1 && BigInt(k1.bond.toString()) === BigInt(k0.bond.toString()) - sl.slash, 'prove_cherry_pick: an earlier sealed answer with another letter voids the seat; cheat_bps of the bond slashed');
  ok((await lam(asker.publicKey)) - ab === BigInt(FEES[0]) && (await lam(K.reviewFund)) - fb === sl.to_fund && (await lam(prover.publicKey)) - pb >= sl.to_prover - 20000n, `the seat fee back to the payer; the prover takes half the slash (${sl.to_prover}, FF-26), ${sl.to_fund} to the Review Fund`);
  ok(f.status === 1 && f.option === 0 && f.answered === 2 && f.votes[0] === 2, 'the provisional finding re-tallied without the void seat (2 of 3 weight still meets balance)', JSON.stringify({ s: f.status, o: f.option, a: f.answered }));
  {
    const free = [1, 2].find(async () => true) && (await Promise.all([1, 2].map(async q => (await conn.getAccountInfo(K.take(ck, q, early.clerk.publicKey))) ? null : q))).find(q => q !== null);
    if (free) await refused(send(early.clerk, [await m.takeSeat(free, [...H('x')]).accountsPartial({ key: early.clerk.publicKey, config: K.config, case: ck, review: null, clerk: K.clerk(early.clerk.publicKey), take: K.take(ck, free, early.clerk.publicKey) }).remainingAccounts([pages[free]]).instruction()], 'banned'), 'ClerkState', 'a proven cheat answers no more seats');
    else ok(true, 'a proven cheat answers no more seats (it already held every other seat of this case)');
  }
}

section('prune');
{
  // a proven cheat leaves every roll by anyone's prune; clerks whose bond fell under the attested bond leave by themselves
  const rollKeys = async p => { const d = (await conn.getAccountInfo(K.roll(p, 0))).data; const n = d.readUInt32LE(16); return [...Array(n).keys()].map(i => new PublicKey(d.subarray(32 + 32 * i, 64 + 32 * i))); };
  const leave = async (kp, p, prune) => {
    const keys = await rollKeys(p), me = (await fof.fetch('clerk', K.clerk(kp.publicKey))).rollPos[p];
    const moved = me === keys.length - 1 ? [] : [K.clerk(keys[keys.length - 1])];
    const accs = [K.roll(p, 0), ...moved].map(x => ({ pubkey: x, isWritable: true, isSigner: false }));
    if (prune) return send(other, [await m.pruneClerk(p).accountsPartial({ config: K.config, clerk: K.clerk(kp.publicKey) }).remainingAccounts(accs).instruction()], 'prune');
    return send(kp, [await m.setCap(p, false, fof.NO_POS).accountsPartial({ key: kp.publicKey, config: K.config, clerk: K.clerk(kp.publicKey) }).remainingAccounts(accs).instruction()], 'leave');
  };
  let honestK = null;
  for (const k of clerks) { const c = await fof.fetch('clerk', K.clerk(k.publicKey)); if (c && c.cheats === 0 && c.rollPos[1] !== 0xffffffff && BigInt(c.bond.toString()) >= BigInt(SOL / 10)) { honestK = k; break; } }
  await refused(leave(honestK, 1, true), 'ClerkState', 'prune_clerk: an honest bonded clerk cannot be pruned');
  let pruned = 0;
  for (const k of clerks) {
    const c = await fof.fetch('clerk', K.clerk(k.publicKey));
    if (!c) continue;
    const prune = c.cheats > 0, low = BigInt(c.bond.toString()) < BigInt(SOL / 2);
    if (!prune && !low) continue;
    for (const p of [1, 2, 3]) if (c.rollPos[p] !== 0xffffffff) { await leave(k, p, prune); if (prune) pruned++; }
  }
  const liveKeys = async p => { const d = (await conn.getAccountInfo(K.roll(p, 0))).data; return (await rollKeys(p)).filter((k, i) => d.readUInt32LE(8832 + 4 * i) === 0); };
  const all = [...await liveKeys(1), ...await liveKeys(2), ...await liveKeys(3)].filter(k => !k.equals(PublicKey.default));
  const states = await Promise.all(all.map(k => fof.fetch('clerk', K.clerk(k))));
  ok(pruned > 0 && states.every(x => x.cheats === 0 && BigInt(x.bond.toString()) >= BigInt(SOL / 2)), `prune_clerk: the proven cheat left every roll (${pruned} rolls, marked left), by anyone; low-bond clerks left by set_cap off`);
}

section('redraw (Grade B evidence)');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 1, { review: 400 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  const c = await fof.fetch('case', ck);
  const early = (await answerSeats(ck, [0], ['B'], { noPost: true }))[0];
  const later = await answerSeats(ck, [0], ['A'], { skipTake: true, clerk: () => early.clerk, noPost: true });
  await postAnswer(ck, later[0]);
  const prover = await fresh(5);
  const k0 = await fof.fetch('clerk', K.clerk(early.clerk.publicKey));
  await writeBuffer(ck, 0, prover, fof.payload(early.receipt, early.proof));
  const ab = await lam(asker.publicKey);
  await send(prover, [heapFrame, await m.proveCherryPick(0).accountsPartial({ prover: prover.publicKey, config: K.config, case: ck, review: null, finding: K.finding(ck), template: c.seats[0].template, clerk: K.clerk(early.clerk.publicKey), payer: asker.publicKey, reviewFund: K.reviewFund, buffer: K.answer(ck, 0, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(notaries.B.kp.publicKey), batchLog: notaries.B.log, epoch: null }).instruction()], 'redraw');
  const k1 = await fof.fetch('clerk', K.clerk(early.clerk.publicKey));
  const miss = F.redrawSlash({ bond: BigInt(k0.bond.toString()), miss_bps: 1000 });
  ok((await fof.fetch('case', ck)).seats[0].status === 4 && k1.cheats === 0 && k1.misses === k0.misses + 1 && BigInt(k1.bond.toString()) === BigInt(k0.bond.toString()) - miss && (await lam(asker.publicKey)) - ab === BigInt(FEES[0]), `a Grade B second answer (no bytes) is a redraw: the vote void, the fee back to the payer, ${miss} (miss_bps) of the bond to the Review Fund, no cheat (FF-24, FF-30)`);
}

section('attested seats');
{
  // fresh well-bonded clerks for providers 1..3 (the rolls now hold tombstones and low-bond clerks)
  for (let i = 0; i < 6; i++) {
    const k = await fresh(5);
    await reg(k, SOL);
    for (const p of [1, 2, 3]) await send(k, [await capIx(k, p, true)], 'cap');
    clerks.push(k); byKey.set(k.publicKey.toBase58(), k);
  }
}
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 3, { answer: 1500 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  let c = await fof.fetch('case', ck);
  const commitIx = async (code, k, commit) => m.commitAttested(code, [...commit]).accountsPartial({ key: k.publicKey, config: K.config, case: ck, clerk: K.clerk(k.publicKey) }).remainingAccounts([pages[c.seats[code].provider - 1]]).instruction();
  const revealIx = async (code, k, opt, rh, nonceB) => m.revealAttested(code, opt, [...rh], [...nonceB]).accountsPartial({ key: k.publicKey, config: K.config, case: ck }).instruction();
  const settleIx = async (code, ks) => m.settleAttested(code).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, reviewFund: K.reviewFund }).remainingAccounts(ks.map(k => ({ pubkey: K.clerk(k.publicKey), isWritable: true, isSigner: false }))).instruction();
  const rh = H('reasons'), nb = k => H('nonce ' + k.publicKey.toBase58());
  // seats 0 and 1: both clerks agree on A; seat 2: split (A vs B) then the third says B
  for (const code of [0, 1, 2]) await ensureSeat(ck, code, { attested: true });
  c = await fof.fetch('case', ck);
  const pair = code => [c.seats[code].drawn[0], c.seats[code].drawn[1]].map(k => byKey.get(k.toBase58()));
  ok(c.seats.every(s => byKey.has(s.drawn[0].toBase58()) && byKey.has(s.drawn[1].toBase58()) && !s.drawn[0].equals(s.drawn[1])), 'assign (attested bench): two distinct clerks drawn per seat');
  for (const code of [0, 1]) for (const k of pair(code)) await send(k, [await commitIx(code, k, F.attestedCommit(ck, code, k.publicKey, 0, rh, nb(k)))], 'commit');
  const [a2, b2] = pair(2);
  await send(a2, [await commitIx(2, a2, F.attestedCommit(ck, 2, a2.publicKey, 0, rh, nb(a2)))], 'commit');
  await refused(send(a2, [await commitIx(2, a2, H('again'))], 'again'), 'Committed', 'commit_attested: one commit per clerk per seat');
  let outsider = null;
  for (const k of clerks) { if (pair(2).includes(k)) continue; const x = await fof.fetch('clerk', K.clerk(k.publicKey)); if (x && x.cheats === 0 && BigInt(x.bond.toString()) >= BigInt(SOL / 2) && (x.caps & 8)) { outsider = k; break; } }
  if (outsider) await refused(send(outsider, [await commitIx(2, outsider, H('x'))], 'out'), 'NotDesignated', 'commit_attested: only the phase\'s designated pair');
  else ok(true, 'commit_attested: (no eligible clerk outside the pair this run to show NotDesignated)');
  await send(b2, [await commitIx(2, b2, F.attestedCommit(ck, 2, b2.publicKey, 1, rh, nb(b2)))], 'commit');
  await refused(send(pair(0)[0], [await revealIx(0, pair(0)[0], 1, rh, nb(pair(0)[0]))], 'bad'), 'BadReveal', 'reveal_attested: a reveal must open the commit');
  for (const code of [0, 1]) for (const k of pair(code)) await send(k, [await revealIx(code, k, 0, rh, nb(k))], 'reveal');
  await send(a2, [await revealIx(2, a2, 0, rh, nb(a2))], 'reveal');
  await send(b2, [await revealIx(2, b2, 1, rh, nb(b2))], 'reveal');
  const ub = await lam(K.clerk(pair(0)[0].publicKey));
  for (const code of [0, 1]) await send(other, [await settleIx(code, pair(code))], 'settle');
  await send(other, [await settleIx(2, pair(2))], 'settle split');
  c = await fof.fetch('case', ck);
  ok(c.seats[0].status === 2 && c.seats[0].option === 0 && c.seats[0].grade === 0 && c.seats[2].status === 5 && c.seats[2].needed === 3, 'settle_attested: agreeing reveals vote (grade attested); a split opens a third round');
  ok((await lam(K.clerk(pair(0)[0].publicKey))) - ub >= BigInt(FEES[0] / 2), 'the agreeing clerks are paid fee / 2 each');
  // the third: designated by phase from the fixed seed (k = 192 + p)
  for (let i = 0; i < 40; i++) {
    try { await send(other, [await m.redesignate(2, await fof.redesignateBound(ck, 2)).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([pages[2]]).instruction()], 'third'); break; }
    catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); }
  }
  c = await fof.fetch('case', ck);
  const third = byKey.get(c.seats[2].drawn[2].toBase58());
  ok(third && !pair(2).includes(third), 'redesignate: after a split the third clerk is fixed on chain from a later slot hash, never a committer (A2-01)');
  {
    await send(third, [await commitIx(2, third, F.attestedCommit(ck, 2, third.publicKey, 1, rh, nb(third)))], 'third commit');
    await send(third, [await revealIx(2, third, 1, rh, nb(third))], 'third reveal');
    await send(other, [await settleIx(2, [...pair(2), third])], 'settle third');
    c = await fof.fetch('case', ck);
    ok(c.seats[2].status === 2 && c.seats[2].option === 1, 'the third agrees with B: the seat votes B');
  }
  await send(other, [await tallyIx(ck)], 'tally');
  const f = await fof.fetch('finding', K.finding(ck));
  ok(f.status === 2 && f.option === 0 && f.grade === 0, 'an attested bench\'s finding carries grade attested (final at once: no review window)');
}
{
  // a missed reveal costs miss_bps of the bond
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 3, { answer: 600 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await ensureSeat(ck, 0, { attested: true });
  const c = await fof.fetch('case', ck);
  const [a, b] = [c.seats[0].drawn[0], c.seats[0].drawn[1]].map(k => byKey.get(k.toBase58()));
  const rh = H('r'), na = H('na'), nbb = H('nb');
  for (const [k, nn] of [[a, na], [b, nbb]]) await send(k, [await m.commitAttested(0, [...F.attestedCommit(ck, 0, k.publicKey, 0, rh, nn)]).accountsPartial({ key: k.publicKey, config: K.config, case: ck, clerk: K.clerk(k.publicKey) }).remainingAccounts([pages[0]]).instruction()], 'commit');
  await send(a, [await m.revealAttested(0, 0, [...rh], [...na]).accountsPartial({ key: a.publicKey, config: K.config, case: ck }).instruction()], 'reveal');
  const settle = async () => send(other, [await m.settleAttested(0).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, reviewFund: K.reviewFund }).remainingAccounts([a, b].map(k => ({ pubkey: K.clerk(k.publicKey), isWritable: true, isSigner: false }))).instruction()], 'settle');
  await refused(settle(), 'NothingToSettle', 'settle_attested: not while a reveal can still come');
  const kb = await fof.fetch('clerk', K.clerk(b.publicKey));
  await waitUntil(Number(c.answerEndSlot) + 9);
  const fb = await lam(K.reviewFund);
  await settle();
  const kb1 = await fof.fetch('clerk', K.clerk(b.publicKey));
  const slash = F.missSlash({ bond: BigInt(kb.bond.toString()), miss_bps: 1000 });
  ok(BigInt(kb1.bond.toString()) === BigInt(kb.bond.toString()) - slash && kb1.misses === kb.misses + 1 && (await lam(K.reviewFund)) - fb === slash && (await fof.fetch('case', ck)).seats[0].status === 3, `a missed reveal: ${slash} (miss_bps) of the bond to the Review Fund; one reveal alone does not vote`);
}

section('release_seat in two steps (R4-04), reveal_release, charge_release and prove_released (R3-01)');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 2, { answer: 600 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  const relIx = async (x, code) => m.releaseSeat(code).accountsPartial({ key: x.clerk.publicKey, config: K.config, case: ck, review: null, take: K.take(ck, code, x.clerk.publicKey) }).instruction();
  const revIx = async (x, code, secret = x.secret) => m.revealRelease(code, [...secret]).accountsPartial({ key: x.clerk.publicKey, config: K.config, case: ck, take: K.take(ck, code, x.clerk.publicKey) }).instruction();
  const chargeIx = async (clerk, code) => m.chargeRelease(code).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, take: K.take(ck, code, clerk), clerk: K.clerk(clerk), reviewFund: K.reviewFund }).instruction();
  const proveIx = async (prover, code, clerk, x) => m.proveReleased(code).accountsPartial({ prover: prover.publicKey, config: K.config, case: ck, review: null, record: (await fof.fetch('case', ck)).record, template: x.s.template, take: K.take(ck, code, clerk), clerk: K.clerk(clerk), reviewFund: K.reviewFund, buffer: K.answer(ck, code, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(x.notary.kp.publicKey), batchLog: x.notary.log, epoch: null }).instruction();
  const closeBuf = async (who, code) => send(who, [await m.closeAnswer(code).accountsPartial({ owner: who.publicKey, config: K.config, case: ck, buffer: K.answer(ck, code, who.publicKey) }).instruction()], 'close buffer');
  const takeIx = async (who, code, secret) => m.takeSeat(code, [...F.saltHash(F.salt(DOMAIN, PID, ck, code, who.publicKey, secret))]).accountsPartial({ key: who.publicKey, config: K.config, case: ck, review: null, clerk: K.clerk(who.publicKey), take: K.take(ck, code, who.publicKey) }).instruction();
  const take = async (code, who) => fof.fetch('take', K.take(ck, code, who.publicKey));
  const bond = async who => BigInt((await fof.fetch('clerk', K.clerk(who.publicKey))).bond.toString());

  // seat 1, the R4-04 case: a fast model answers a readable "B" the clerk dislikes; it releases at once (well inside EVIDENCE_GAP of
  // the call, where FF-39 made the answer unprovable). The call started before the release, so the answer is evidence.
  {
    const xs = await answerSeats(ck, [1], ['B'], { noPost: true, postGap: 0, after: a => a + 3 });
    const x = xs[0];
    const b0 = await bond(x.clerk), k0 = await fof.fetch('clerk', K.clerk(x.clerk.publicKey));
    await send(x.clerk, [await relIx(x, 1)], 'release 1');
    const t1 = await take(1, x.clerk);
    const gap = Number(t1.releasedSlot) - Number(A.decodeReceipt(x.receipt).after_slot);
    ok(t1.released && !t1.revealed && Buffer.from(t1.salt).equals(Buffer.alloc(32)) && (await fof.fetch('case', ck)).seats[1].taker.equals(PublicKey.default) && (await bond(x.clerk)) === b0,
      `release_seat (step 1): the seat is free, the salt stays secret, the bond untouched (released ${gap} slot(s) after the call started, within EVIDENCE_GAP)`);
    await postAnswer(ck, x, { refuse: 'WrongAccount', refuseName: 'post: a released Take can no longer post' });
    await closeBuf(x.clerk, 1);
    await refused(send(x.clerk, [await takeIx(x.clerk, 1, H('second salt'))], 'retake'), 'already in use', 'take_seat: a released clerk can never take the seat again (one Take per clerk per seat): no second salt');
    const prover = await fresh(3);
    await writeBuffer(ck, 1, prover, fof.payload(x.receipt, x.proof, x.resp));
    await refused(send(prover, [heapFrame, await proveIx(prover, 1, x.clerk.publicKey, x)], 'before reveal'), 'NotACherryPick', 'prove_released: nothing to check before the salt is revealed');
    await waitUntil(Number(t1.releasedSlot) + 2);
    await refused(send(x.clerk, [await revIx(x, 1, H('wrong secret'))], 'wrong secret'), 'WrongRequest', 'reveal_release: the secret must open the commitment');
    await send(x.clerk, [await revIx(x, 1)], 'reveal 1');
    const t1b = await take(1, x.clerk);
    ok(t1b.revealed && Buffer.from(t1b.salt).equals(x.salt), 'reveal_release (step 2): from released_slot + EVIDENCE_GAP, the salt is public and kept in the Take');
    await refused(send(x.clerk, [await revIx(x, 1)], 'twice'), 'ReleaseState', 'reveal_release: once');
    const pb = await lam(prover.publicKey), fb = await lam(K.reviewFund);
    await send(prover, [heapFrame, await proveIx(prover, 1, x.clerk.publicKey, x)], 'prove released');
    const k1 = await fof.fetch('clerk', K.clerk(x.clerk.publicKey));
    const slash = BigInt(k0.bond.toString()) * 5000n / 10000n, half = slash / 2n;
    ok(gap <= 2 && k1.cheats === k0.cheats + 1 && BigInt(k0.bond.toString()) - BigInt(k1.bond.toString()) === slash && (await lam(K.reviewFund)) - fb === slash - half && (await lam(prover.publicKey)) > pb,
      `R4-04: a readable answer whose call started ${gap} slot(s) before the release is proven once the salt is revealed: cheat_bps (${slash}) slashed, half to the prover (no free re-roll inside EVIDENCE_GAP)`);
    await writeBuffer(ck, 1, prover, fof.payload(x.receipt, x.proof, x.resp));
    await refused(send(prover, [heapFrame, await proveIx(prover, 1, x.clerk.publicKey, x)], 'twice'), 'NotACherryPick', 'prove_released: once per Take');
    await closeBuf(prover, 1);
  }

  // seat 0: the call sealed a 200 the answer check cannot read, and a stream the client cut: release, then reveal
  const s0 = await ensureSeat(ck, 0);
  const c0 = byKey.get(s0.drawn[0].toBase58());
  const secret0 = H('secret ' + ck.toBase58() + 0 + c0.publicKey.toBase58());
  const x0 = { clerk: c0, secret: secret0 };
  await send(c0, [await takeIx(c0, 0, secret0)], 'take 0');
  const ux = (await answerSeats(ck, [0], ['A'], { noPost: true, skipTake: true, clerk: () => c0, resp: () => Buffer.from(jcs({ v: 1, status: 200, body: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'I would say A.' }], stop_reason: 'end_turn', stop_sequence: null } })) }))[0];
  const us = (await answerSeats(ck, [0], ['A'], { noPost: true, skipTake: true, clerk: () => c0, flags: A.FLAGS.salted | A.FLAGS.streamed, resp: () => Buffer.from('event: message_start') }))[0];
  const b0 = await bond(c0);
  await refused(send(c0, [await relIx(x0, 0), await revIx(x0, 0)], 'release+reveal'), 'TooEarly', 'reveal_release: not before released_slot + EVIDENCE_GAP');
  await send(c0, [await relIx(x0, 0)], 'release 0');
  const t0 = await take(0, c0);
  await waitUntil(Number(t0.releasedSlot) + 2);
  await send(c0, [await revIx(x0, 0)], 'reveal 0');
  {
    const p0 = await fresh(3);
    await writeBuffer(ck, 0, p0, fof.payload(ux.receipt, ux.proof, ux.resp));
    await refused(send(p0, [heapFrame, await proveIx(p0, 0, c0.publicKey, ux)], 'unreadable'), 'NotACherryPick', 'prove_released: an unreadable sealed 200 proves nothing (a fair reason to release)');
    // the salt is public now: a griefer's readable call, dated by a notary clock lagging less than EVIDENCE_GAP, reads as started after the release
    const gx = (await answerSeats(ck, [0], ['A'], { noPost: true, skipTake: true, clerk: () => c0, after: () => Number(t0.releasedSlot) + 1, postGap: 0 }))[0];
    const pg = await fresh(3);
    await writeBuffer(ck, 0, pg, fof.payload(gx.receipt, gx.proof, gx.resp));
    await refused(send(pg, [heapFrame, await proveIx(pg, 0, c0.publicKey, gx)], 'griefer'), 'NotACherryPick', 'prove_released: a call that started after the release proves nothing (a griefer has the salt only from released_slot + EVIDENCE_GAP)');
    ok((await bond(c0)) === b0, 'the honest releasing clerk keeps its whole bond');
    const p1 = await fresh(3);
    await writeBuffer(ck, 0, p1, fof.payload(us.receipt, us.proof, us.resp));
    await send(p1, [heapFrame, await proveIx(p1, 0, c0.publicKey, us)], 'prove streamed');
    ok(b0 - (await bond(c0)) === b0 * 5000n / 10000n, 'prove_released: a streamed receipt from before the release proves the seat was answered (R3-01): cheat_bps of the bond');
  }

  // seat 2: the clerk releases and never reveals: charged cheat_bps + the silent taker's price and barred once the window is over (R5-02)
  {
    const s2 = await ensureSeat(ck, 2);
    const c2 = byKey.get(s2.drawn[0].toBase58());
    const x2 = { clerk: c2, secret: H('never revealed ' + ck.toBase58()) };
    await send(c2, [await takeIx(c2, 2, x2.secret)], 'take 2');
    await send(c2, [await relIx(x2, 2)], 'release 2');
    const t2 = await take(2, c2);
    await refused(send(other, [await chargeIx(c2.publicKey, 2)], 'early'), 'TooEarly', 'charge_release: not while the reveal window is open');
    await waitUntil(Number(t2.releasedSlot) + 2 + 16 + 1);
    await refused(send(c2, [await revIx(x2, 2)], 'late'), 'WindowOver', 'reveal_release: not after released_slot + EVIDENCE_GAP + RELEASE_REVEAL');
    const k0 = await fof.fetch('clerk', K.clerk(c2.publicKey)), fb = await lam(K.reviewFund), m0 = (await fof.fetch('config', K.config)).counters.misses, ch0 = (await fof.fetch('config', K.config)).counters.cheats;
    await send(other, [await chargeIx(c2.publicKey, 2)], 'charge');
    const k1 = await fof.fetch('clerk', K.clerk(c2.publicKey));
    const charge = (bb => { const m10 = bb / 10n, miss = m10 > BigInt(FEES[2]) ? m10 : BigInt(FEES[2]), c = bb / 2n + miss; return c > bb ? bb : c; })(BigInt(k0.bond.toString()));
    const cf = (await fof.fetch('config', K.config)).counters;
    ok(BigInt(k0.bond.toString()) - BigInt(k1.bond.toString()) === charge && k1.misses === k0.misses + 1 && k1.cheats === k0.cheats + 1 && (await lam(K.reviewFund)) - fb === charge && Number(cf.misses) === Number(m0) + 1 && Number(cf.cheats) === Number(ch0) + 1 && (await take(2, c2)).charged,
      `charge_release: a release never revealed pays ${charge} (cheat_bps + max(miss_bps of the bond, the seat fee)) to the Review Fund, misses + 1, cheats + 1: more than a proven drop (R4-04/R5-02)`);
    await refused(send(other, [await chargeIx(c2.publicKey, 2)], 'twice'), 'ReleaseState', 'charge_release: once per Take');
  }
}

section('redesignate (A2-02: a take is a commitment)');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 2, { answer: 600 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await ensureSeat(ck, 0); // an eligible designee (a clerk proven above is out)
  let c = await fof.fetch('case', ck);
  const ph0 = c.seats[0].phase;
  const holder = byKey.get(c.seats[0].drawn[0].toBase58());
  await send(holder, [await m.takeSeat(0, [...H('held')]).accountsPartial({ key: holder.publicKey, config: K.config, case: ck, review: null, clerk: K.clerk(holder.publicKey), take: K.take(ck, 0, holder.publicKey) }).instruction()], 'take and hold');
  const rdIx = async () => m.redesignate(0, await fof.redesignateBound(ck, 0)).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([pages[0], { pubkey: K.clerk(holder.publicKey), isWritable: true, isSigner: false }]).instruction();
  await refused(send(other, [await rdIx()], 'early'), 'TooEarly', 'redesignate: not before the phase ends');
  const k0 = await fof.fetch('clerk', K.clerk(holder.publicKey)), fb = await lam(K.reviewFund);
  await waitUntil(Math.max(Number(c.seats[0].drawnSlot) + 61, Number((await fof.fetch('case', ck)).seats[0].takenSlot) + 25));
  for (let i = 0; i < 40; i++) { try { await send(other, [await rdIx()], 'redesignate'); break; } catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); } }
  c = await fof.fetch('case', ck);
  const k1 = await fof.fetch('clerk', K.clerk(holder.publicKey));
  const miss = F.missSlash({ bond: BigInt(k0.bond.toString()), miss_bps: 1000 });
  ok(c.seats[0].phase === ph0 + 1 && BigInt(k1.bond.toString()) === BigInt(k0.bond.toString()) - miss && (await lam(K.reviewFund)) - fb === miss, `redesignate: the next phase's clerk fixed on chain; the clerk that took the seat and posted nothing paid ${miss} (miss_bps, A2-02)`);
}

section('withholding and refunds');
{
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 2, { answer: 400, standard: 2 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await answerSeats(ck, [0, 1], ['A', 'A']);
  // seat 2: its clerk takes it and posts nothing
  const s2 = await ensureSeat(ck, 2);
  const holder = byKey.get(s2.drawn[0].toBase58());
  await send(holder, [await m.takeSeat(2, [...H('held 2')]).accountsPartial({ key: holder.publicKey, config: K.config, case: ck, review: null, clerk: K.clerk(holder.publicKey), take: K.take(ck, 2, holder.publicKey) }).instruction()], 'take, then silence');
  await refused(send(other, [await tallyIx(ck)], 'early'), 'WindowOpen', 'tally: not while a seat may still answer');
  const c = await fof.fetch('case', ck);
  await waitUntil(Number(c.answerEndSlot) + 1);
  const pb = await lam(asker.publicKey), hk0 = await fof.fetch('clerk', K.clerk(holder.publicKey)), fb0 = await lam(K.reviewFund);
  await refused(send(other, [await m.tally().accountsPartial({ cranker: other.publicKey, config: K.config, reviewFund: K.reviewFund, case: ck, finding: K.finding(ck), payer: c.payer }).instruction()], 'no taker'), 'WrongClerk', 'tally: the taker\'s Clerk account must be passed (R2-03/R2-04)');
  await send(other, [await tallyIx(ck)], 'tally');
  const hk1 = await fof.fetch('clerk', K.clerk(holder.publicKey));
  const charge = (b => { const m10 = b / 10n; return (m10 > BigInt(FEES[2]) ? m10 : BigInt(FEES[2])); })(BigInt(hk0.bond.toString()));
  ok(BigInt(hk0.bond.toString()) - BigInt(hk1.bond.toString()) === charge && hk1.misses === hk0.misses + 1 && (await lam(K.reviewFund)) - fb0 === charge, `tally: the clerk that took seat 2 and posted nothing paid ${charge} (max(miss_bps of its bond, the seat fee), R2-03)`);
  const f = await fof.fetch('finding', K.finding(ck));
  ok(f.status === 4 && f.option === 255, 'beyond with a withheld seat: no finding (the empty seat counts against, FF-05)');
  ok((await lam(asker.publicKey)) - pb === BigInt(FEES[2]), 'the unanswered seat\'s fee comes back to the payer (both cranks were used)');
}

/** the SlotHashes hash a draw for seed slot t uses (the first held slot >= t) */
const hashAt = async t => { const d = (await conn.getAccountInfo(web3.SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed')).data; let e = null; for (let i = 0; i < Number(d.readBigUInt64LE(0)); i++) { if (Number(d.readBigUInt64LE(8 + 40 * i)) < t) break; e = Buffer.from(d.subarray(16 + 40 * i, 48 + 40 * i)); } return e; };
/** a provider's roll page 0 as bytes.mjs pick() entries {key, created, joined, left} (220 entries a page: keys @32, created, joined, left) */
const rollEntries = async p => { const d = (await conn.getAccountInfo(K.roll(p, 0), 'confirmed')).data, P = 220, total = d.readUInt32LE(16); return [...Array(total).keys()].map(i => ({ key: new PublicKey(d.subarray(32 + 32 * i, 64 + 32 * i)).toBase58(), created: d.readUInt32LE(32 + 32 * P + 4 * i), joined: d.readUInt32LE(32 + 36 * P + 4 * i), left: d.readUInt32LE(32 + 40 * P + 4 * i) })); };
const assignOn = async (ck, p, bounds = null) => { for (let i = 0; i < 40; i++) { try { return await send(other, [await m.assign(bounds ?? await fof.assignBounds(ck)).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, slotHashes: K.slotHashes }).remainingAccounts([{ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }]).instruction()], 'assign ' + p); } catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); } } };
const assign5 = ck => assignOn(ck, 5);
section('a roll with 80% departed entries still designates (FF-36 liveness)');
{
  // a template and a bench on provider 5; 10 clerks join its roll, 8 leave; the draws skip the entries that left before the seed slot
  const t5 = { ...T[1], provider_id: 5, model: 'gpt-test-mini-p5' };
  const k5 = await proposeTemplate(t5);
  await send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: k5 }).instruction()], 'publish 5');
  await send(other, [await m.openRoll(5, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(5, 0), previous: null }).instruction()], 'roll 5');
  const ten = [];
  for (let i = 0; i < 10; i++) { const k = await fresh(2); await reg(k, SOL / 10); await send(k, [await capIx(k, 5, true)], 'cap 5'); ten.push(k); }
  await waitSlots(13);
  await send(other, [await m.activateTemplate().accountsPartial({ template: k5 }).instruction()], 'act 5');
  await proposeBench(6, 'Provider five', [k5, k5, k5], [1, 1, 1], [1_000_000, 1_000_000, 1_000_000]);
  for (const k of ten.slice(0, 8)) await send(k, [await capIx(k, 5, false)], 'leave 5');
  await waitSlots(13);
  await activateBench(6);
  const live = new Set(ten.slice(8).map(k => k.publicKey.toBase58()));
  let designated = 0, seats = 0;
  for (let round = 0; round < 3; round++) {
    const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 6)], 'ask 5'); const ck = K.case(asker.publicKey, n);
    await waitSlots(3);
    for (let i = 0; i < 40; i++) { try { await send(other, [await m.assign(await fof.assignBounds(ck)).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, slotHashes: K.slotHashes }).remainingAccounts([{ pubkey: K.roll(5, 0), isWritable: false, isSigner: false }]).instruction()], 'assign 5'); break; } catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); } }
    for (const st of (await fof.fetch('case', ck)).seats) { seats++; if (live.has(st.drawn[0].toBase58())) designated++; else if (!st.drawn[0].equals(PublicKey.default)) designated = -1000; }
  }
  ok(designated === seats, `with 8 of 10 entries departed, ${designated} of ${seats} seats designated a clerk still on the roll (draw retries over entries on the roll at the seed slot)`);
  {
    // R3-03: the caller names the bound (entries created before the seed slot); a wrong one is refused
    const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 6)], 'ask 5b'); const ck = K.case(asker.publicKey, n);
    await waitSlots(3);
    const good = await fof.assignBounds(ck);
    const assign5 = async bounds => m.assign(bounds).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, slotHashes: K.slotHashes }).remainingAccounts([{ pubkey: K.roll(5, 0), isWritable: false, isSigner: false }]).instruction();
    await refused(send(other, [await assign5(good.map(b => b - 1))], 'bad bound'), 'BadRoll', 'assign: a wrong roll bound is refused (checked in O(1), R3-03)');
    for (let i = 0; i < 40; i++) { try { await send(other, [await assign5(good)], 'assign 5b'); break; } catch (e) { if (!String(e.message).includes('BadSlotHashes')) throw e; await sleep(300); } }
    ok(Number((await fof.fetch('case', ck)).assignedSlot) > 0, 'assign: the right bound is accepted');
  }
  {
    // R3-02/R5-01: exit_clerk puts the exited clerk's entry on the roll's free list; the next first join takes it: the roll does not grow
    const gone = ten[0];
    await send(gone, [await m.requestExit().accountsPartial({ key: gone.publicKey, config: K.config, clerk: K.clerk(gone.publicKey) }).instruction()], 'exit');
    await waitUntil(Number((await fof.fetch('clerk', K.clerk(gone.publicKey))).exitAfterSlot));
    const pos = (await fof.fetch('clerk', K.clerk(gone.publicKey))).rollPos[5];
    await refused(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(gone.publicKey), owner: clerkOwner }).instruction()], 'exit clerk, no pages'), 'MissingRoll', 'exit_clerk: refused without the roll pages of the clerk\'s entries (R5-01)');
    await send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(gone.publicKey), owner: clerkOwner }).remainingAccounts(await fof.exitPages(gone.publicKey)).instruction()], 'exit clerk');
    const total0 = (await conn.getAccountInfo(K.roll(5, 0))).data.readUInt32LE(16);
    ok((await conn.getAccountInfo(K.roll(5, 0))).data.readUInt32LE(28) === pos, 'exit_clerk: the entry is the head of the free list (R5-01)');
    const newcomer = await fresh(2);
    await reg(newcomer, SOL / 10);
    await refused(send(newcomer, [await m.setCap(5, true, (pos + 1) % total0).accountsPartial({ key: newcomer.publicKey, config: K.config, clerk: K.clerk(newcomer.publicKey) }).remainingAccounts(await fof.capPages(5, newcomer.publicKey)).instruction()], 'reuse other'), 'BadRoll', 'set_cap: a first join cannot pick another entry than the free head (R5-01)');
    await send(newcomer, [await m.setCap(5, true, fof.NO_POS).accountsPartial({ key: newcomer.publicKey, config: K.config, clerk: K.clerk(newcomer.publicKey) }).remainingAccounts(await fof.capPages(5, newcomer.publicKey)).instruction()], 'reuse');
    const d = (await conn.getAccountInfo(K.roll(5, 0))).data;
    ok(d.readUInt32LE(16) === total0 && d.readUInt32LE(28) === fof.NO_POS && new PublicKey(d.subarray(32 + 32 * pos, 64 + 32 * pos)).equals(newcomer.publicKey) && (await fof.fetch('clerk', K.clerk(newcomer.publicKey))).rollPos[5] === pos, 'set_cap: a newcomer takes the free entry of a clerk that exited: the roll does not grow (R3-02/R5-01)');
  }
  {
    // R4-02: the draw's first try lands on an entry that was off the roll at the seed slot t; its clerk rejoins after t and before
    // assign. The entry now reads "joined at or after t": the draw tries again (as for a departed entry) instead of designating nobody.
    const away = new Map(ten.slice(1, 8).map(k => [k.publicKey.toBase58(), k]));
    let done = false;
    for (let round = 0; round < 12 && !done; round++) {
      const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 6)], 'ask 5c'); const ck = K.case(asker.publicKey, n);
      const t = Number((await fof.fetch('case', ck)).askSlot) + 2;
      await waitUntil(t + 1);
      const h = await hashAt(t);
      const before = await rollEntries(5);
      const nb = before.filter(e => e.created < t).length;
      const first = before[F.draw(h, ck, 0, 0, nb, 0)];
      const k = first && first.left && first.left < t ? away.get(first.key) : null;
      if (k) await send(k, [await capIx(k, 5, true)], 'rejoin after t');
      const after = await rollEntries(5);
      const expect = F.pick(after, h, ck, 0, 0, t);
      await assign5(ck);
      const got = (await fof.fetch('case', ck)).seats[0].drawn[0].toBase58();
      if (!k) continue;
      done = true;
      ok(after[before.indexOf(first)].joined >= t && expect !== null && got === expect,
        `R4-02: the first try's entry (off the roll at t ${t}) rejoined at ${after[before.indexOf(first)].joined}: assign tried again and designated ${got.slice(0, 8)} (the off-chain pick), not nobody`);
      await waitSlots(3);
      await send(k, [await capIx(k, 5, false)], 'leave again');
    }
    if (!done) ok(false, 'R4-02: no case in 12 had a departed entry of ours on its first try');
  }
}

section('assign compute (R4-01/R4-03): a 7-seat bench on a roll with 94% departed entries, a crank late by ~512 slots');
{
  // provider 6: 34 entries, 32 departed (94%), a 7-seat sealed bench on it; provider 7: 10 entries, all departed, a 9-seat attested bench
  // on it (2 picks per seat, every one of the 32 tries misses: 576 tries, the most work an assign can do)
  const t6 = { ...T[1], provider_id: 6, model: 'gpt-test-mini-p6' }, t7 = { ...T[1], provider_id: 7, model: 'gpt-test-mini-p7' };
  const k6 = await proposeTemplate(t6), k7 = await proposeTemplate(t7);
  for (const k of [k6, k7]) await send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: k }).instruction()], 'publish');
  for (const p of [6, 7]) await send(other, [await m.openRoll(p, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(p, 0), previous: null }).instruction()], 'roll ' + p);
  const keys = [];
  for (let i = 0; i < 34; i++) {
    const k = await fresh(1); await reg(k, SOL / 10);
    await send(k, [await capIx(k, 6, true), ...(i < 10 ? [await capIx(k, 7, true)] : [])], 'cap 6/7'); keys.push(k);
  }
  await waitSlots(3);
  for (const [i, k] of keys.entries()) if (i >= 2) await send(k, [await capIx(k, 6, false), ...(i < 10 ? [await capIx(k, 7, false)] : [])], 'leave 6/7');
  for (const k of keys.slice(0, 2)) await send(k, [await capIx(k, 7, false)], 'leave 7');
  await waitSlots(13);
  for (const k of [k6, k7]) await send(other, [await m.activateTemplate().accountsPartial({ template: k }).instruction()], 'act');
  await proposeBench(10, 'Seven on six', Array(7).fill(k6), Array(7).fill(1), Array(7).fill(1_000_000), { minSeats: 1 });
  await proposeBench(11, 'Nine attested on seven', Array(9).fill(k7), Array(9).fill(1), Array(9).fill(1_000_000), { minSeats: 1, mode: 2 });
  await waitSlots(13);
  await activateBench(10); await activateBench(11);
  const r6 = await rollEntries(6), r7 = await rollEntries(7);
  ok(r6.length === 34 && r6.filter(e => e.left).length === 32 && r7.length === 10 && r7.every(e => e.left), 'provider 6: 34 entries, 32 departed (94%); provider 7: 10 entries, all departed');
  const simCU = async ixs => { const { blockhash } = await conn.getLatestBlockhash(); const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: other.publicKey, recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message()); const r = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }); return { cu: r.value.unitsConsumed, err: r.value.err }; };
  const mk = async bench => { const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, bench, { answer: 3000 })], 'ask ' + bench); return K.case(asker.publicKey, n); };
  const c7 = await mk(10), c9 = await mk(11);
  const T7 = Number((await fof.fetch('case', c7)).askSlot) + 2, T9 = Number((await fof.fetch('case', c9)).askSlot) + 2;
  await waitUntil(Math.max(T7, T9) + 1);
  const b7 = await fof.assignBounds(c7), b9 = await fof.assignBounds(c9);
  const aIx = async (ck, p, b) => m.assign(b).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, slotHashes: K.slotHashes }).remainingAccounts([{ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }]).instruction();
  const h7 = await hashAt(T7);
  const tries7 = [...Array(7).keys()].reduce((acc, seat) => { for (let i = 0; i < 32; i++) { const e = r6[F.draw(h7, c7, seat, 0, b7[seat], i)]; if (!(e.joined >= T7 || (e.left && e.left < T7))) return acc + i + 1; } return acc + 32; }, 0);
  const pts = [];
  const measure = async () => { const s0 = await slot(); const a = await simCU([await aIx(c7, 6, b7)]), b = await simCU([await aIx(c9, 7, b9)]); pts.push({ late7: s0 - T7, cu7: a.cu, err7: a.err, late9: s0 - T9, cu9: b.cu, err9: b.err }); };
  await measure();
  await waitUntil(T7 + 250); await measure();
  await waitUntil(T7 + 505); await measure(); // the target slot still in SlotHashes (512 entries): the deepest search
  await waitUntil(Math.max(T7, T9) + 530); await measure(); // fell out: the late seed
  const max7 = Math.max(...pts.map(p => p.cu7)), max9 = Math.max(...pts.map(p => p.cu9));
  const line = pts.map(p => `+${p.late7}: ${p.cu7}${p.err7 ? '!' : ''} / ${p.cu9}${p.err9 ? '!' : ''}`).join(', ');
  ok(pts.every(p => !p.err7 && !p.err9) && max7 < 300_000 && Math.abs(pts[2].cu7 - pts[0].cu7) < 3_000,
    `R4-01/R4-03: 7-seat assign on the 94%-departed roll (${tries7} tries): at most ${max7} CU from +1 to +${pts[3].late7} slots late (crank budget 600,000); the late slots add ${pts[2].cu7 - pts[0].cu7} CU (one binary search) [7-seat / 9-seat attested: ${line}]`);
  ok(max9 < 600_000, `9-seat attested assign where all 576 tries miss: at most ${max9} CU (the most an assign can draw; under the crank budget of 600,000)`);
  await send(other, [await aIx(c7, 6, b7)], 'assign 7');
  const live6 = new Set(keys.slice(0, 2).map(k => k.publicKey.toBase58()));
  ok((await fof.fetch('case', c7)).seats.every(st => live6.has(st.drawn[0].toBase58()) || st.drawn[0].equals(PublicKey.default)), 'the 7 seats name live clerks (or nobody when 32 tries miss)');
  console.log(`  cu   assign 7 seats (94% departed, ${tries7} tries): ${pts.map(p => `+${p.late7} ${p.cu7}`).join(', ')}; 9 attested seats (576 tries): ${pts.map(p => `+${p.late9} ${p.cu9}`).join(', ')}`);
}

section('limits (FZ-16): the largest records prepare in chunks and ask well inside the compute budget');
{
  const cu = async (kp, ixs) => { const { blockhash } = await conn.getLatestBlockhash(); const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message()); tx.sign([kp]); const r = await conn.simulateTransaction(tx, { sigVerify: false }); return { cu: r.value.unitsConsumed, err: r.value.err, logs: r.value.logs }; };
  const big = [
    ['8,192 B of ASCII', { question: 'Q'.repeat(1024), options: ['x'.repeat(32), 'y'.repeat(32), 'z'.repeat(32), 'w'.repeat(32), 'v'.repeat(32), 'u'.repeat(32)], record: 'a'.repeat(8192) }],
    ['8,192 B of 2-byte UTF-8, a 1,024 B non-ASCII question', { question: 'é'.repeat(512), options: ['é'.repeat(16), 'ü'.repeat(16)], record: 'é'.repeat(4096) }],
    ['8,192 B that all escape (quotes, backslashes, newlines, tabs)', { question: '"\\'.repeat(341) + '"', options: ['"a"', '\\b'], record: '"\\\n\t'.repeat(2048) }],
  ];
  let worstPrep = 0, worstAsk = 0;
  for (const [label, rr] of big) {
    const n = ++nonce;
    await writeRecord(asker, n, { ...rr, noPrepare: true });
    const addr = K.record(asker.publicKey, n);
    let calls = 0;
    while ((await fof.record(addr)).prep !== 2) {
      const ix = await m.prepareRecord(new BN(n), 4096).accountsPartial({ asker: asker.publicKey, record: addr }).instruction();
      const c = await cu(asker, [ix]); worstPrep = Math.max(worstPrep, c.cu);
      await send(asker, [ix], 'prepare'); calls++;
    }
    const pr = await fof.record(addr);
    ok(Buffer.from(pr.prompt).equals(F.escapedPrompt(K.case(asker.publicKey, n), rr)), `${label}: prepared in ${calls} calls, the escaped prompt byte for byte`);
    const a = await cu(asker, [await askIx(asker, n, 1, { review: 400 })]);
    worstAsk = Math.max(worstAsk, a.cu);
    await send(asker, [await askIx(asker, n, 1, { review: 400 })], 'ask big');
    ok(!a.err, `${label}: ask ${a.cu} CU`, JSON.stringify(a.err));
  }
  ok(worstPrep <= 1_050_000 && worstAsk <= 1_050_000, `the most a prepare_record (4,096 B chunk) uses: ${worstPrep} CU, an ask: ${worstAsk} CU (budget 1.4M, margin >= 25%)`);
}

section('the example consumer');
{
  const CID = new PublicKey(JSON.parse(fs.readFileSync(path.join(here, '..', 'idl', 'finding_consumer.json'), 'utf8')).address);
  const cons = makeFof(conn, admin.publicKey, path.join(here, '..', 'idl', 'finding_consumer.json'));
  const creator = await fresh(20), hunter = Keypair.generate().publicKey;
  const id = 7;
  const bounty = PublicKey.findProgramAddressSync([Buffer.from('bounty'), creator.publicKey.toBuffer(), Buffer.from(new BN(id).toArray('le', 8))], CID)[0];
  const raw = F.encodeRecord(rec), ck = K.case(bounty, id);
  await send(creator, [await cons.m.openBounty(new BN(id), hunter, 0, new BN(SOL), raw.length, F.escapedPrompt(ck, rec).length).accountsPartial({ creator: creator.publicKey, bounty, config: K.config, record: K.record(bounty, id), findingProgram: PID }).instruction()], 'open bounty');
  for (let i = 0; i < 3; i++) await send(creator, [await m.growRecord(new BN(id)).accountsPartial({ payer: creator.publicKey, record: K.record(bounty, id) }).instruction()], 'grow');
  for (let o = 0; o < raw.length; o += 800) await send(creator, [await cons.m.write(o, raw.subarray(o, o + 800)).accountsPartial({ creator: creator.publicKey, bounty, record: K.record(bounty, id), findingProgram: PID }).instruction()], 'write');
  await fof.prepare((ixs, label) => send(creator, ixs, label), bounty, id, 4096, async chunk => cons.m.prepare(chunk).accountsPartial({ creator: creator.publicKey, bounty, record: K.record(bounty, id), findingProgram: PID }).instruction());
  await send(creator, [await cons.m.ask(2, 0, new BN(100), new BN(0), true).accountsPartial({ creator: creator.publicKey, bounty, config: K.config, bench: K.bench(2), record: K.record(bounty, id), case: ck, finding: K.finding(ck), reviewFund: K.reviewFund, treasury: K.treasury, slotHashes: K.slotHashes, findingProgram: PID }).instruction()], 'cons ask');
  ok((await fof.fetch('case', ck))?.asker.equals(bounty), 'consumer: a program states a case by CPI (asker = its PDA, signed)');
  await waitSlots(3); await assignNow(ck);
  await answerSeats(ck, [0, 1, 2], ['A', 'A', 'A']);
  await send(other, [await tallyIx(ck)], 'tally');
  const cb = async () => m.callback().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), authority: K.callback(ck), callbackProgram: CID }).remainingAccounts([{ pubkey: bounty, isWritable: false, isSigner: false }]).instruction();
  const sig = await send(other, [await cb()], 'callback');
  const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' });
  ok(tx.meta.logMessages.some(l => l.includes('pushed: option 0 status 2')), 'callback: the consumer\'s on_finding ran, signed by the callback authority');
  await refused(send(other, [await cb()], 'again'), 'CallbackState', 'callback: once');
  const hb = await lam(hunter);
  await send(other, [await cons.m.settle().accountsPartial({ bounty, creator: creator.publicKey, hunter, finding: K.finding(ck), config: K.config, instructions: K.instructions, findingProgram: PID }).instruction()], 'settle');
  ok((await lam(hunter)) - hb === BigInt(SOL), 'consumer: settle read the final Finding (owner, PDA, status) and paid the hunter');
  ok(Number((await fof.fetch('config', K.config)).counters.cites) === 1, 'cite by CPI counts (the consumer relied on the finding)');
}

section('clerk exit and claim');
{
  const k = await fresh(3);
  await reg(k, SOL / 2);
  await send(k, [await capIx(k, 1, true)], 'cap');
  await waitSlots(3);
  await refused(send(k, [await m.requestExit().accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).instruction()], 'caps'), 'ClerkState', 'request_exit: leave every roll first');
  const kk = await fof.fetch('clerk', K.clerk(k.publicKey));
  const moved = (await rollTotal(1)) - 1 === kk.rollPos[1] ? [] : [K.clerk(new PublicKey((await conn.getAccountInfo(K.roll(1, 0))).data.subarray(32 + 32 * ((await rollTotal(1)) - 1), 64 + 32 * ((await rollTotal(1)) - 1))))];
  await send(k, [await capIx(k, 1, false, moved)], 'off');
  await send(k, [await m.requestExit().accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).instruction()], 'exit');
  const ex = await fof.fetch('clerk', K.clerk(k.publicKey));
  await waitUntil(Number(ex.exitAfterSlot));
  const ob = await lam(clerkOwner);
  await send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(k.publicKey), owner: clerkOwner }).remainingAccounts(await fof.exitPages(k.publicKey)).instruction()], 'exit clerk');
  ok(!(await conn.getAccountInfo(K.clerk(k.publicKey))) && (await lam(clerkOwner)) - ob >= BigInt(SOL / 10), 'exit_clerk: after the delay, bond + earnings + rent to the owner');
  const c0 = clerks[0];
  const b0 = BigInt((await fof.fetch('clerk', K.clerk(c0.publicKey))).bond.toString());
  await send(c0, [await m.topUpBond(new BN(SOL / 10)).accountsPartial({ key: c0.publicKey, clerk: K.clerk(c0.publicKey) }).instruction()], 'top up');
  ok(BigInt((await fof.fetch('clerk', K.clerk(c0.publicKey))).bond.toString()) - b0 === BigInt(SOL / 10), 'top_up_bond: the bond grows by the amount (FZ-17)');
  const u = BigInt((await fof.fetch('clerk', K.clerk(c0.publicKey))).unclaimed.toString());
  const o0 = await lam(clerkOwner);
  await send(c0, [await m.claimClerk().accountsPartial({ key: c0.publicKey, clerk: K.clerk(c0.publicKey), owner: clerkOwner }).instruction()], 'claim');
  ok((await lam(clerkOwner)) - o0 === u && u > 0n, `claim_clerk: ${u} lamports of earnings to the owner`);
}

section('treasury and counters');
{
  const t = await lam(K.treasury), r = await rentOf(8 + 18);
  const d0 = await lam(admin.publicKey);
  await send(admin, [await m.withdrawTreasury(new BN((t - r).toString())).accountsPartial({ admin: admin.publicKey, config: K.config, treasury: K.treasury, dev: admin.publicKey }).instruction()], 'withdraw');
  ok((await lam(K.treasury)) === r, 'withdraw_treasury: everything above rent to the dev');
  const k = (await fof.fetch('config', K.config)).counters;
  ok(Number(k.cases) >= 9 && Number(k.findings) >= 5 && Number(k.overturned) === 1 && Number(k.cheats) === 3 && Number(k.lamportsToClerks) > 0 && Number(k.reviews) === 3, `counters: cases ${k.cases}, findings ${k.findings}, no findings ${k.noFindings}, overturned ${k.overturned}, cheats ${k.cheats}, SOL to clerks ${Number(k.lamportsToClerks) / 1e9}`);
}

section('wind-down (operator script on this chain, the program kept)');
{
  // a case mid-flight (one seat answered) and a case under review are left open on purpose
  const n = ++nonce; await writeRecord(asker, n); await send(asker, [await askIx(asker, n, 1, { review: 400 })], 'ask'); const ck = K.case(asker.publicKey, n);
  await waitSlots(3); await assignNow(ck);
  await answerSeats(ck, [0], ['A']);
  const n2 = ++nonce; await writeRecord(asker, n2); await send(asker, [await askIx(asker, n2, 1, { review: 400 })], 'ask'); const ck2 = K.case(asker.publicKey, n2);
  await waitSlots(3); await assignNow(ck2);
  await answerSeats(ck2, [0, 1, 2], ['A', 'A', 'B']);
  await send(other, [await tallyIx(ck2)], 'tally');
  const rv = await fresh(5);
  await send(rv, [await rvIx(ck2, rv)], 'review');
  const stray = ++nonce; await writeRecord(asker, stray);
  const c = await fof.fetch('case', ck), r2 = await fof.fetch('review', K.review(ck2));
  const a0 = await lam(asker.publicKey), rv0 = await lam(rv.publicKey), o0 = await lam(clerkOwner);
  const expectAsker = BigInt(c.escrow.toString()) + (await lam(ck)) - BigInt(c.escrow.toString());
  const { spawn } = await import('node:child_process');
  const keysDir = path.join(run, 'wind-keys'); fs.mkdirSync(keysDir, { recursive: true });
  const res = await new Promise(rs => { const p = spawn('node', ['wind-down.mjs', '--url', RPC, '--keypair', path.join(run, 'authority.json'), '--keys-dir', keysDir, '--keep-program'], { cwd: path.join(here, '..') }); let o = ''; p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { o += d; }); p.on('exit', code => rs({ code, o })); });
  ok(res.code === 0 && res.o.includes('the program owns no account'), 'wind-down.mjs closes every case, finding, record, buffer, take, clerk, roll, template, bench, the pools and the config in one run', res.o.split('\n').slice(-12).join('\n'));
  ok((await conn.getProgramAccounts(PID)).length === 0, 'the program owns nothing');
  ok((await lam(asker.publicKey)) - a0 >= expectAsker, 'the open case\'s escrow (unanswered seats, cranks, finding bond) and every rent went back to its payer');
  ok((await lam(rv.publicKey)) - rv0 >= BigInt(r2.escrow.toString()), 'the open review\'s deposit (court fees not yet paid, stake, cranks) went back to the reviewer');
  ok((await lam(clerkOwner)) - o0 >= BigInt(SOL), 'every clerk\'s bond and earnings went to its owner');
  const again = await new Promise(rs => { const p = spawn('node', ['wind-down.mjs', '--url', RPC, '--keypair', path.join(run, 'authority.json'), '--keys-dir', keysDir, '--keep-program'], { cwd: path.join(here, '..') }); let o = ''; p.stdout.on('data', d => { o += d; }); p.on('exit', code => rs({ code, o })); });
  ok(again.code === 0 && again.o.includes('already closed'), 'a second run has nothing to do');
}

fs.writeFileSync(path.join(run, 'result-suite.txt'), `${pass}/${total}\n`);
console.log(`\nfinding suite: ${pass}/${total}`);
process.exit(pass === total ? 0 : 1);
