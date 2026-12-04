// Second audit (audit2) proofs on a local validator: zsh audit2/test/run.sh (starts audit2/test/chain.sh on 29899, runs this, stops it).
// Round 4 (program e846014: b00a02c + FF-39; R4-0x sections turned into fix checks on the program's round-4 fixes, for the auditor to re-check): every round-3 finding and the open round-1/round-2 ones are re-run on the new interface
// and marked FIXED / NARROWED / OPEN; regressions the round-4 fixes brought are PROVED (R4-NN). Quick build of `finding` (slot floors of 2, LATE_TAKE 24, POST_GAP 16) and
// Apostille's vendored quick build. "ok" lines are setup checks. Writes audit2/test/.run/result.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const A = await import(path.join(repo, 'vendor/apostille/bytes.mjs'));
const F = await import(path.join(repo, 'program/lib/bytes.mjs'));
const { jcs } = await import(path.join(repo, 'vendor/apostille/canon/json.mjs'));
const { web3, makeAp, makeFof, makeSender, loadKey, sleep, bs58 } = await import(path.join(repo, 'program/ops.mjs'));
const require = createRequire(path.join(repo, 'program/package.json'));
const { BN } = require('@coral-xyz/anchor');
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL: SOL } = web3;

const run = path.join(here, '.run');
fs.mkdirSync(run, { recursive: true });
const RPC = process.env.A2_RPC || 'http://127.0.0.1:29899';
const conn = new Connection(RPC, 'confirmed');
const V = JSON.parse(fs.readFileSync(path.join(repo, 'program/test/vectors.json'), 'utf8'));
const results = [];
const log = s => console.log(s);
const ok = (cond, name, extra = '') => { results.push({ kind: 'setup', name, pass: !!cond }); log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${!cond && extra ? '  ' + String(extra).slice(0, 600) : ''}`); if (!cond) throw new Error('setup failed: ' + name); };
const mark = (state, id, cond, name, extra = '') => { results.push({ kind: 'status', state: cond ? state : 'UNEXPECTED', id, name, pass: !!cond, extra: String(extra).slice(0, 500) }); log(`  ${cond ? state : 'UNEXPECTED (expected ' + state + ')'} ${id}: ${name}${extra ? '  [' + String(extra).slice(0, 500) + ']' : ''}`); };
const proved = (id, cond, name, extra) => mark('PROVED', id, cond, name, extra);
const fixed = (id, cond, name, extra) => mark('FIXED', id, cond, name, extra);
const narrowed = (id, cond, name, extra) => mark('NARROWED', id, cond, name, extra);
const section = s => log(`\n== ${s}`);
const lam = async a => BigInt(await conn.getBalance(new PublicKey(a), 'confirmed'));
const airdrop = async (k, s) => conn.confirmTransaction(await conn.requestAirdrop(new PublicKey(k), s * SOL), 'confirmed');
const slot = async () => conn.getSlot('confirmed');
const waitUntil = async s => { while ((await slot()) < s) await sleep(150); };
const waitSlots = async n => waitUntil((await slot()) + n);
const fresh = async (s = 20) => { const k = Keypair.generate(); await airdrop(k.publicKey, s); return k; };
const H = (...p) => A.sha256(...p);
const errText = e => e.message + '\n' + (e.logs || []).join('\n');
async function attempt(p) { try { await p; return { ok: true, err: '' }; } catch (e) { return { ok: false, err: errText(e) }; } }

const admin = loadKey(path.join(run, 'authority.json'));
await airdrop(admin.publicKey, 500);
const ap = makeAp(conn, admin.publicKey);
const fof = makeFof(conn, admin.publicKey, process.env.A2_IDL || path.join(repo, 'program/idl/finding.json'));
const { K, PID, m } = fof;
const AK = ap.K;
const senders = new Map();
const as = kp => { if (!senders.has(kp)) senders.set(kp, makeSender(conn, kp.publicKey, { local: true, signer: kp, quiet: true })); return senders.get(kp); };
const send = (kp, ixs, label, extra = [], units = 1_400_000) => as(kp)(ixs, label, { extra, units });
const heapFrame = web3.ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 });
const DOMAIN = Buffer.from(bs58.decode(await conn.getGenesisHash()));
const soHash = (() => { try { return A.sha256(fs.readFileSync(process.env.A2_SO || path.join(repo, 'program/target/quick/finding.so'))).toString('hex'); } catch { return '?'; } })();
log(`finding quick build sha256 ${soHash}`);

/* ================= Apostille: config, a Grade B and a Grade A notary (as program/test/test.mjs) ================= */
section('setup: Apostille');
await send(admin, [await ap.m.initConfig([...DOMAIN]).accountsPartial({ admin: admin.publicKey, config: AK.config, witnessPool: AK.pool(1), fidelity: AK.pool(2), treasury: AK.pool(3), programData: AK.programData }).instruction()], 'ap init');
{
  const P = { ...(await ap.fetch('config', AK.config)).params };
  await send(admin, [await ap.m.setParams({ ...P, closeDelay: new BN(5), maxMergeSlots: new BN(8), cosignWindow: new BN(15), epochBatches: 4, measurementDelay: new BN(3), notaryDelay: new BN(3), unbondSlots: new BN(3), witnessUnbond: new BN(3), vouchAge: new BN(0), maxLeaves: 64, batchSlots: new BN(1) }).accountsPartial({ admin: admin.publicKey, config: AK.config }).instruction()], 'ap params');
}
const wit = [await fresh(5), await fresh(5)];
for (const w of wit) await send(w, [await ap.m.registerWitness(admin.publicKey, new BN(SOL / 10)).accountsPartial({ key: w.publicKey, ownerAccount: admin.publicKey, config: AK.config, witness: AK.witness(w.publicKey) }).instruction()], 'witness');
await send(admin, [await ap.m.setGenesisWitness().accountsPartial({ admin: admin.publicKey, config: AK.config, witness: AK.witness(wit[0].publicKey) }).instruction()], 'genesis');
const digest = H('audit2 measurement');
await send(admin, [await ap.m.proposeMeasurement([...digest], 1, [...Buffer.alloc(20, 7)], [...H('image')]).accountsPartial({ admin: admin.publicKey, config: AK.config, measurement: AK.measurement(digest) }).instruction()], 'measure');
const notaries = {};
for (const [name, grade] of [['B', 0], ['A', 1]]) {
  const nk = Keypair.generate(), lg = Keypair.generate(), ops = await fresh(5);
  await send(admin, [await ap.createBatchLogIx(admin.publicKey, lg.publicKey, 'quick'), await ap.m.proposeNotary(nk.publicKey, grade, [...(grade ? digest : Buffer.alloc(32))], [...H('quote ' + name)], ops.publicKey).accountsPartial({ admin: admin.publicKey, config: AK.config, notary: AK.notary(nk.publicKey), batchLog: lg.publicKey, measurement: grade ? AK.measurement(digest) : null }).instruction()], 'propose ' + name, [lg]);
  notaries[name] = { kp: nk, log: lg.publicKey, grade, seq: 0 };
}
await waitSlots(4);
await send(admin, [await ap.m.activateMeasurement().accountsPartial({ measurement: AK.measurement(digest) }).instruction()], 'act m');
for (const w of wit) await send(w, [await ap.m.vouchNotary().accountsPartial({ key: w.publicKey, config: AK.config, witness: AK.witness(w.publicKey), notary: AK.notary(notaries.A.kp.publicKey) }).instruction()], 'vouch');
await send(admin, [await ap.m.activateNotary().accountsPartial({ config: AK.config, notary: AK.notary(notaries.B.kp.publicKey), measurement: null }).instruction()], 'act B');
await send(admin, [await ap.m.activateNotary().accountsPartial({ config: AK.config, notary: AK.notary(notaries.A.kp.publicKey), measurement: AK.measurement(digest) }).instruction()], 'act A');
ok(true, 'Apostille config, Grade B and Grade A notaries');

const receiptOf = (notary, t, o) => A.encodeReceipt({
  version: 1, notary: notary.kp.publicKey.toBuffer(), batch_seq: notary.seq, leaf_index: o.index, provider_id: t.provider_id, endpoint_id: t.endpoint_id,
  model_requested: t.model, model_reported: t.model + '-2026', request_commit: o.requestCommit, response_commit: o.responseCommit, usage_in: 500, usage_out: 60,
  provider_request_id_hash: H('rid ' + o.index + ' ' + Math.random()), tls_spki_hash: H('spki'), after_blockhash: H('bh'), after_slot: o.after, t_start_ms: 1, t_end_ms: 2, tab: Buffer.alloc(32),
  flags: (o.flags ?? A.FLAGS.salted) | A.gradeBits(notary.grade),
});
async function postBatch(notary, receipts) {
  const leaves = receipts.map(A.leafHash), root = A.merkleRoot(leaves);
  const afters = receipts.map(r => Number(A.decodeReceipt(r).after_slot));
  const first = Math.min(...afters), last = Math.max(...afters);
  await waitUntil(last);
  await send(admin, [ap.ed25519(notary.kp, A.headMsg(ap.PID, DOMAIN, notary.kp.publicKey, notary.seq, receipts.length, root, first, last)),
    await ap.m.postBatch(new BN(notary.seq), [...root], receipts.length, new BN(first), new BN(last)).accountsPartial({ payer: admin.publicKey, config: AK.config, notary: AK.notary(notary.kp.publicKey), batchLog: notary.log, instructions: AK.instructions }).instruction()], 'batch');
  notary.seq++;
  return receipts.map((r, i) => ({ receipt: r, proof: A.inclusionProof(i, leaves) }));
}

/* ================= finding: config, one template, benches, a roll, clerks ================= */
section('setup: finding');
const other = await fresh(100);
await send(admin, [await m.initConfig(ap.PID, [...DOMAIN]).accountsPartial({ admin: admin.publicKey, config: K.config, reviewFund: K.reviewFund, treasury: K.treasury, programData: K.programData }).instruction()], 'init');
const LAUNCH = { ...(await fof.fetch('config', K.config)).params };
const setParams = async p => send(admin, [await m.setParams(p).accountsPartial({ admin: admin.publicKey, config: K.config }).instruction()], 'params');
let PARAMS = { ...LAUNCH, noticeDelay: new BN(3), exitSlots: new BN(3), designatedSlots: new BN(150), revealSlots: new BN(8), minAnswerSlots: new BN(2) };
await setParams(PARAMS);
const T0 = { ...V.templates[0], prefix: Buffer.from(V.templates[0].prefix), suffix: Buffer.from(V.templates[0].suffix), locator: Buffer.from(V.templates[0].locator), stop_ok: Buffer.from(V.templates[0].stop_ok), close: Buffer.from(V.templates[0].close) };
const tHash = F.templateHash(T0), tKey = K.template(tHash);
{
  const body = Buffer.concat([T0.prefix, T0.suffix]);
  await send(admin, [await m.proposeTemplate([...tHash], T0.provider_id, T0.endpoint_id, Buffer.from(T0.model), T0.max_tokens, T0.prefix.length, body.length, T0.locator, T0.stop_ok, T0.close).accountsPartial({ admin: admin.publicKey, config: K.config, template: tKey }).instruction()], 'propose t');
  for (let o = 0; o < body.length; o += 800) await send(admin, [await m.writeTemplate(o, body.subarray(o, o + 800)).accountsPartial({ admin: admin.publicKey, config: K.config, template: tKey }).instruction()], 'write t');
  await send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: tKey }).instruction()], 'publish');
  await waitSlots(4);
  await send(other, [await m.activateTemplate().accountsPartial({ template: tKey }).instruction()], 'activate t');
}
const FEE = 2_000_000;
const proposeBench = async (id, name, o = {}) => send(admin, [await m.proposeBench(id, Buffer.from(name), [1], [new BN(FEE)], o.minGrade ?? 0, o.mode ?? 0, 1, false, o.review ?? 0xffff).accountsPartial({ admin: admin.publicKey, config: K.config, bench: K.bench(id) }).remainingAccounts([{ pubkey: tKey, isWritable: false, isSigner: false }]).instruction()], 'bench ' + id);
await proposeBench(9, 'Court One');
await proposeBench(1, 'Sealed One', { review: 9 });
await proposeBench(3, 'Attested One', { mode: 2 });
await send(admin, [await m.proposeBench(7, Buffer.from('Seven'), Array(7).fill(1), Array(7).fill(new BN(FEE)), 0, 0, 1, false, 0xffff).accountsPartial({ admin: admin.publicKey, config: K.config, bench: K.bench(7) }).remainingAccounts(Array(7).fill({ pubkey: tKey, isWritable: false, isSigner: false })).instruction()], 'bench 7');
await waitSlots(4);
await send(other, [await m.activateBench().accountsPartial({ bench: K.bench(7) }).remainingAccounts(Array(7).fill({ pubkey: tKey, isWritable: false, isSigner: false })).instruction()], 'act bench 7');
for (const id of [9, 1, 3]) await send(other, [await m.activateBench().accountsPartial({ bench: K.bench(id) }).remainingAccounts([{ pubkey: tKey, isWritable: false, isSigner: false }]).instruction()], 'act bench');
await send(other, [await m.openRoll(1, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(1, 0), previous: null }).instruction()], 'roll');
const honestOwnerKp = Keypair.generate(), attackerOwnerKp = Keypair.generate();
const honestOwner = honestOwnerKp.publicKey, attackerOwner = attackerOwnerKp.publicKey;
const regIx = async (k, owner, bond) => m.registerClerk(owner, new BN(bond), 0).accountsPartial({ key: k.publicKey, ownerAccount: owner, config: K.config, clerk: K.clerk(k.publicKey) }).instruction();
const ownerKp = o => (o.equals(honestOwner) ? honestOwnerKp : attackerOwnerKp);
const register = async (k, owner, bond) => send(k, [await regIx(k, owner, bond)], 'reg', [ownerKp(owner)]);
const NO_POS = 4294967295;
// state.rs ROLL_PAGE (220 since b00a02c: a page of 9,720 bytes); keys @32, created @32+32P, joined @32+36P, left @32+40P
const ROLL_PAGE = Number((fs.readFileSync(path.join(repo, 'program/programs/finding/src/state.rs'), 'utf8').match(/pub const ROLL_PAGE: usize = (\d+);/) || [, 220])[1]);
const rollOf = async () => {
  const d = (await conn.getAccountInfo(K.roll(1, 0), 'confirmed')).data, total = d.readUInt32LE(16);
  const u = (base, i) => d.readUInt32LE(base + 4 * i), idx = [...Array(total).keys()];
  const keys = idx.map(i => new PublicKey(d.subarray(32 + 32 * i, 64 + 32 * i)).toBase58());
  const P = ROLL_PAGE, created = idx.map(i => u(32 + 32 * P, i)), joined = idx.map(i => u(32 + 36 * P, i)), left = idx.map(i => u(32 + 40 * P, i));
  return { total, keys, created, joined, left, live: keys.filter((k, i) => left[i] === 0) };
};
/** R3-03: the bound a draw at slot t names: the entries created before t */
const boundAt = async t => (await rollOf()).created.filter(c => c < t).length;
// set_cap is limited to once per CAP_GAP slots per clerk (2 in the quick build): wait and retry on TooEarly
const capRetry = async fn => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i > 20 || !errText(e).includes('TooEarly')) throw e; await sleep(400); } } };
async function capOn(k) { await capRetry(async () => send(k, [await m.setCap(1, true, NO_POS).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap on')); }
async function capOff(k) {
  await send(k, [await m.setCap(1, false, NO_POS).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap off');
}
const capOffR = k => capRetry(() => capOff(k));
const honest = [], sybils = [];
for (let i = 0; i < 5; i++) { const k = await fresh(5); await register(k, honestOwner, SOL); await capOn(k); honest.push(k); }
for (let i = 0; i < 16; i++) { const k = await fresh(3); await register(k, attackerOwner, SOL / 2); sybils.push(k); }
const byKey = new Map([...honest, ...sybils].map(k => [k.publicKey.toBase58(), k]));
const sybilSet = new Set(sybils.map(k => k.publicKey.toBase58()));
const inRoll = async k => { const r = await rollOf(), i = r.keys.indexOf(k.publicKey.toBase58()); return i >= 0 && r.left[i] === 0; };
ok((await rollOf()).total === 5, '5 honest clerks (1 SOL) in provider 1\'s roll; 16 attacker clerks registered (0.5 SOL each), not in the roll yet');

/* ================= helpers: records, cases, seats ================= */
const rec = { question: V.case.question, options: V.case.options, record: V.case.record };
let nonce = 100, lastCase = null;
async function newCase(asker, bench, o = {}) {
  const n = ++nonce;
  const raw = F.encodeRecord(rec), caseKey = K.case(asker.publicKey, n), promptLen = F.escapedPrompt(caseKey, rec).length;
  await send(asker, [await m.createRecord(new BN(n), raw.length, promptLen).accountsPartial({ payer: asker.publicKey, asker: asker.publicKey, config: K.config, record: K.record(asker.publicKey, n) }).instruction()], 'record');
  for (let i = 0; i < 3; i++) await send(asker, [await m.growRecord(new BN(n)).accountsPartial({ payer: asker.publicKey, record: K.record(asker.publicKey, n) }).instruction()], 'grow');
  for (let off = 0; off < raw.length; off += 900) await send(asker, [await m.writeRecord(new BN(n), off, raw.subarray(off, off + 900)).accountsPartial({ asker: asker.publicKey, record: K.record(asker.publicKey, n) }).instruction()], 'write');
  await fof.prepare((ixs, label) => send(asker, ixs, label), asker.publicKey, n);
  await send(asker, [await m.ask(new BN(n), bench, 0, new BN(o.answer ?? 200), new BN(o.review ?? 0), o.callback ?? null).accountsPartial({ payer: asker.publicKey, asker: asker.publicKey, config: K.config, bench: K.bench(bench), reviewBench: o.review ? K.bench(9) : null, record: K.record(asker.publicKey, n), case: caseKey, finding: K.finding(caseKey), reviewFund: K.reviewFund, treasury: K.treasury, holderToken: null, slotHashes: K.slotHashes }).instruction()], 'ask');
  lastCase = caseKey;
  if (o.assign !== false) { await waitSlots(3); await assign(caseKey); }
  return caseKey;
}
const pageRem = [{ pubkey: K.roll(1, 0), isWritable: false, isSigner: false }];
async function assign(caseKey, review = null, cranker = other) {
  for (let i = 0; ; i++) {
    const h = review ? await fof.fetch('review', review) : await fof.fetch('case', caseKey);
    const t = Number(review ? h.requestSlot : h.askSlot) + 2;
    const n = await boundAt(t);
    const r = await attempt(send(cranker, [await m.assign(h.seats.map(() => n)).accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review, slotHashes: K.slotHashes }).remainingAccounts(pageRem).instruction()], 'assign'));
    if (r.ok) return;
    if (i > 40 || !r.err.includes('BadSlotHashes')) throw new Error('assign: ' + r.err.slice(0, 300));
    await sleep(300);
  }
}
const takersOf = seats => seats.filter(s => s.status === 0 && s.taker.toBase58() !== PublicKey.default.toBase58() && Number(s.takenSlot) >= Number(s.drawnSlot)).map(s => ({ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }));
const tallyIx = async (caseKey, cranker = other, rem = null) => { const c = await fof.fetch('case', caseKey); return m.tally().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), payer: c.payer, reviewFund: K.reviewFund }).remainingAccounts(rem ?? takersOf(c.seats)).instruction(); };
const tally = async (caseKey, cranker = other, rem = null) => send(cranker, [await tallyIx(caseKey, cranker, rem)], 'tally');
/** tally_review: the voters' Clerk accounts (R2-05) and the takers of open court seats (R2-03), unless `rem` is given */
const tallyReviewIx = async (caseKey, cranker = other, rem = null) => {
  const c = await fof.fetch('case', caseKey), r = await fof.fetch('review', K.review(caseKey));
  const voters = c.seats.filter(s => s.status === 1 || s.status === 2).map(s => ({ pubkey: K.clerk(s.clerk), isWritable: true, isSigner: false }));
  return m.tallyReview().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), review: K.review(caseKey), reviewFund: K.reviewFund, reviewer: r.reviewer }).remainingAccounts(rem ?? [...voters, ...takersOf(r.seats)]).instruction();
};
const holderOf = async (caseKey, code) => (code >= 16 ? await fof.fetch('review', K.review(caseKey)) : await fof.fetch('case', caseKey));
const respOf = text => Buffer.from(jcs({ v: 1, status: 200, body: { id: 'msg', type: 'message', role: 'assistant', model: T0.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
const textOf = letter => letter === 'UNREADABLE' ? '```json\n' + JSON.stringify({ finding: 'B', reasons: 'wrapped in a code fence' }) + '\n```' : JSON.stringify({ finding: letter, reasons: `the record reads ${letter} (${Math.random().toString(36).slice(2, 8)})` });

/** take_seat by `clerk` (unless skipTake), then one sealed receipt per letter under its one request commit (one batch) */
async function seal(caseKey, code, clerk, letters, o = {}) {
  const c = await fof.fetch('case', caseKey);
  const prompt = (await fof.record(c.record)).prompt;
  const secret = H('a2 secret ' + caseKey.toBase58() + code + clerk.publicKey.toBase58() + (o.tag || ''));
  const salt = F.salt(DOMAIN, PID, caseKey, code, clerk.publicKey, secret);
  if (!o.skipTake) await send(clerk, [await m.takeSeat(code, [...F.saltHash(salt)]).accountsPartial({ key: clerk.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, clerk: K.clerk(clerk.publicKey), take: K.take(caseKey, code, clerk.publicKey) }).remainingAccounts(pageRem).instruction()], 'take');
  const tk = await fof.fetch('take', K.take(caseKey, code, clerk.publicKey));
  await waitUntil(Number(tk.slot) + 3);
  const after = await slot();
  const notary = notaries[o.notary || 'A'];
  const items = letters.map(L => ({ letter: L, resp: L === 'ERROR' ? Buffer.from(jcs({ v: 1, status: 401, body: { error: { message: 'invalid x-api-key', type: 'authentication_error' }, type: 'error' } })) : respOf(textOf(L)) }));
  const posted = await postBatch(notary, items.map((it, i) => receiptOf(notary, T0, { index: i, requestCommit: F.requestCommit(salt, T0, prompt), responseCommit: F.responseCommit(salt, it.resp), after, flags: it.letter === 'ERROR' ? A.FLAGS.salted | A.FLAGS.upstream_error : undefined })));
  items.forEach((it, i) => Object.assign(it, posted[i], { after }));
  return { code, clerk, secret, salt, notary, items, after };
}
async function writeBuffer(caseKey, code, owner, pl) {
  await send(owner, [await m.openAnswer(code, pl.length).accountsPartial({ owner: owner.publicKey, config: K.config, case: caseKey, buffer: K.answer(caseKey, code, owner.publicKey) }).instruction()], 'open answer');
  for (let off = 0; off < pl.length; off += 850) await send(owner, [await m.writeAnswer(code, off, pl.subarray(off, off + 850)).accountsPartial({ owner: owner.publicKey, case: caseKey, buffer: K.answer(caseKey, code, owner.publicKey) }).instruction()], 'write answer');
}
async function post(caseKey, x, it) {
  await waitUntil(it.after + 18); // quick POST_GAP is 16
  await writeBuffer(caseKey, x.code, x.clerk, fof.payload(it.receipt, it.proof, it.resp));
  const c = await fof.fetch('case', caseKey);
  return send(x.clerk, [heapFrame, await m.postSealedAnswer(x.code, [...x.secret]).accountsPartial({
    key: x.clerk.publicKey, config: K.config, case: caseKey, review: x.code >= 16 ? K.review(caseKey) : null, record: c.record, template: tKey,
    clerk: K.clerk(x.clerk.publicKey), take: K.take(caseKey, x.code, x.clerk.publicKey), buffer: K.answer(caseKey, x.code, x.clerk.publicKey),
    apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(x.notary.kp.publicKey), batchLog: x.notary.log, epoch: null,
  }).instruction()], 'post');
}
async function prove(caseKey, code, prover, counted, it, withBytes) {
  await writeBuffer(caseKey, code, prover, fof.payload(it.receipt, it.proof, withBytes ? it.resp : Buffer.alloc(0)));
  const c = await fof.fetch('case', caseKey);
  const r = await attempt(send(prover, [heapFrame, await m.proveCherryPick(code).accountsPartial({ prover: prover.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, finding: K.finding(caseKey), template: tKey, clerk: K.clerk(counted), payer: c.payer, reviewFund: K.reviewFund, buffer: K.answer(caseKey, code, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(it.notaryKey || notaries.A.kp.publicKey), batchLog: (it.notaryLog || notaries.A.log), epoch: null }).instruction()], 'prove'));
  if (!r.ok) await send(prover, [await m.closeAnswer(code).accountsPartial({ owner: prover.publicKey, config: K.config, case: caseKey, buffer: K.answer(caseKey, code, prover.publicKey) }).instruction()], 'close buf').catch(() => {});
  return r;
}
const takeIx = async (caseKey, code, k, h = H('x')) => m.takeSeat(code, [...h]).accountsPartial({ key: k.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, clerk: K.clerk(k.publicKey), take: K.take(caseKey, code, k.publicKey) }).remainingAccounts(pageRem).instruction();

/* ================= round 4 helpers ================= */
const ZERO = PublicKey.default.toBase58();
const designated = async (caseKey, code, i = 0) => (await holderOf(caseKey, code)).seats[code % 16].drawn[i].toBase58();
const slotHashes = async () => { const d = (await conn.getAccountInfo(web3.SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed')).data; const n = Number(d.readBigUInt64LE(0)); return [...Array(n).keys()].map(i => ({ slot: Number(d.readBigUInt64LE(8 + 40 * i)), hash: Buffer.from(d.subarray(16 + 40 * i, 48 + 40 * i)) })); };
const hashAt = async t => { let e = null; for (const x of await slotHashes()) { if (x.slot < t) break; e = x; } return e?.hash ?? null; };
/** bytes.rs draw_try: try 0 = draw(h, case, seat, k); try i > 0 = u64_le(sha256(h ‖ case ‖ seat ‖ k ‖ i)[0..8]) mod n */
const drawTry = (h, caseKey, seat, k, i, n) => i === 0 ? F.draw(h, caseKey, seat, k, n) : Number(H(h, caseKey.toBuffer(), Buffer.from([seat]), Buffer.from([k]), Buffer.from([i])).readBigUInt64LE(0) % BigInt(n));
/** program pick() replayed off chain: {who | null, tries, path} */
function pickPath(roll, h, caseKey, seat, k, t, n) {
  const path = [];
  for (let i = 0; i < 32; i++) {
    const idx = drawTry(h, caseKey, seat, k, i, n);
    path.push(idx);
    if (roll.joined[idx] >= t) continue; // R4-02 (fix): a rejoin after t is a skipped try
    const left = roll.left[idx];
    if (left !== 0 && left < t) continue;
    if (left !== 0) return { who: null, tries: i + 1, path, why: 'left after t' };
    return { who: roll.keys[idx], tries: i + 1, path };
  }
  return { who: null, tries: 32, path, why: '32 tries' };
}
async function redesignate(caseKey, code, cranker = other, extra = null) {
  const h = await holderOf(caseKey, code), s = h.seats[code % 16], c = await fof.fetch('case', caseKey);
  const taker = s.taker.toBase58() !== ZERO && Number(s.takenSlot) >= Number(s.drawnSlot) ? [{ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }] : [];
  const n = await boundAt(Number(s.drawnSlot) + Number(c.designatedSlots));
  for (let i = 0; ; i++) {
    const r = await attempt(send(cranker, [await m.redesignate(code, n).accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([...pageRem, ...(extra ?? taker)]).instruction()], 'redesignate'));
    if (r.ok || i > 40 || !r.err.includes('BadSlotHashes')) return r;
    await sleep(300);
  }
}
async function liveDesignee(caseKey, code, avoid = new Set()) {
  for (let i = 0; i < 12; i++) {
    const s = (await holderOf(caseKey, code)).seats[code % 16];
    const who = s.drawn[0].toBase58();
    // a clerk proven in an earlier section (R3-01, R4-04: cheats > 0) can no longer take a seat: move on to the next phase
    if (who !== ZERO && !avoid.has(who) && byKey.has(who) && (await clerkOf(who)).cheats === 0 && big((await clerkOf(who)).bond) >= BigInt(SOL / 10)) return byKey.get(who);
    await waitUntil(Number(s.drawnSlot) + Number(PARAMS.designatedSlots) + 1);
    const r = await redesignate(caseKey, code);
    if (!r.ok) throw new Error('redesignate: ' + r.err.slice(0, 200));
  }
  throw new Error('no live designee in 12 phases');
}
const code_ = r => (r.err.match(/Error Code: (\w+)/) || r.err.match(/(ConstraintMut|already in use)/) || [, r.ok ? 'accepted' : 'refused'])[1];
const clerkOf = async k => fof.fetch('clerk', K.clerk(k.publicKey ?? k));
const big = x => BigInt(x.toString());
const setD = async d => { PARAMS = { ...PARAMS, designatedSlots: new BN(d) }; await setParams(PARAMS); };
const reviewIx = async (ck, who) => m.requestReview().accountsPartial({ reviewer: who.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction();
// R4-04 (fix): release in two steps: release_seat(seat) frees the seat with the salt secret; reveal_release(seat, secret) from
// released_slot + EVIDENCE_GAP opens it
const release = async (caseKey, x) => attempt(send(x.clerk, [await m.releaseSeat(x.code).accountsPartial({ key: x.clerk.publicKey, config: K.config, case: caseKey, review: x.code >= 16 ? K.review(caseKey) : null, take: K.take(caseKey, x.code, x.clerk.publicKey) }).instruction()], 'release'));
const reveal = async (caseKey, x) => {
  const tk = await fof.fetch('take', K.take(caseKey, x.code, x.clerk.publicKey));
  await waitUntil(Number(tk.releasedSlot) + 2); // quick EVIDENCE_GAP
  return attempt(send(x.clerk, [await m.revealRelease(x.code, [...x.secret]).accountsPartial({ key: x.clerk.publicKey, config: K.config, case: caseKey, take: K.take(caseKey, x.code, x.clerk.publicKey) }).instruction()], 'reveal'));
};
async function proveReleased(caseKey, code, prover, clerk, it, withBytes) {
  await writeBuffer(caseKey, code, prover, fof.payload(it.receipt, it.proof, withBytes ? it.resp : Buffer.alloc(0)));
  const c = await fof.fetch('case', caseKey);
  const r = await attempt(send(prover, [heapFrame, await m.proveReleased(code).accountsPartial({ prover: prover.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, record: c.record, template: tKey, take: K.take(caseKey, code, clerk.publicKey), clerk: K.clerk(clerk.publicKey), reviewFund: K.reviewFund, buffer: K.answer(caseKey, code, prover.publicKey), apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(notaries.A.kp.publicKey), batchLog: notaries.A.log, epoch: null }).instruction()], 'prove released'));
  if (!r.ok) await send(prover, [await m.closeAnswer(code).accountsPartial({ owner: prover.publicKey, config: K.config, case: caseKey, buffer: K.answer(caseKey, code, prover.publicKey) }).instruction()], 'close buf').catch(() => {});
  return r;
}
const simulateCU = async (payer, ixs) => {
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const msg = new web3.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message();
  const r = await conn.simulateTransaction(new web3.VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  return { cu: r.value.unitsConsumed, err: r.value.err, why: /Error Code: (\w+)|(exceeded CUs meter|computational budget exceeded)/.exec((r.value.logs || []).join('\n'))?.slice(1).find(Boolean) };
};
const assignIx = async (caseKey, bounds) => m.assign(bounds).accountsPartial({ cranker: other.publicKey, config: K.config, case: caseKey, review: null, slotHashes: K.slotHashes }).remainingAccounts(pageRem).instruction();
const extra = []; // keys registered for the round-4 roll sections
async function moreKeys(n) { for (let i = 0; i < n; i++) { const k = await fresh(2); await register(k, attackerOwner, SOL / 10); extra.push(k); byKey.set(k.publicKey.toBase58(), k); sybilSet.add(k.publicKey.toBase58()); } }

const asker = await fresh(300);
const ONLY = (process.env.A2_ONLY || '').split(',').filter(Boolean);
const guard = async (name, fn) => { if (ONLY.length && !ONLY.includes(name)) return; try { await fn(); } catch (e) { results.push({ kind: 'error', name, err: errText(e).slice(0, 800) }); log(`  SECTION ERROR ${name}: ${errText(e).slice(0, 800)}`); } };

/* ================= R3-01: a readable answer dropped by release_seat ================= */
section('R3-01: release after a readable answer');
await guard('R3-01', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 600 });
  const x = await liveDesignee(ck, 0);
  const sx = await seal(ck, 0, x, ['B']); // the readable answer it does not want; nothing else is needed to release now
  await waitUntil(sx.after + 4);
  const rl = await release(ck, sx);
  const rv = await reveal(ck, sx);
  const tk = await fof.fetch('take', K.take(ck, 0, x.publicKey));
  const saltPublic = Buffer.from(tk.salt).equals(Buffer.from(sx.salt));
  const k0 = await clerkOf(x);
  const hunter = await fresh(5);
  // what a hunter has: Apostille's public log lists the receipt under the now public commit, without its plaintext
  const blind = await proveReleased(ck, 0, hunter, x, sx.items[0], false);
  const k1 = await clerkOf(x);
  // what only the clerk (or an opt-in published notary log) has: the response bytes
  const withBytes = await proveReleased(ck, 0, hunter, x, sx.items[0], true);
  const k2 = await clerkOf(x);
  narrowed('R3-01', rl.ok && rv.ok && saltPublic && !blind.ok && big(k1.bond) === big(k0.bond) && withBytes.ok && k2.cheats === 1,
    'release_seat now reveals the salt and prove_released slashes a readable sealed answer from before the release, but only with its response bytes: the receipt a hunter finds in Apostille\'s public log (no plaintext unless the notary publishes it) proves nothing, so a clerk that keeps its bytes drops a readable draw for free',
    `release (no receipt): ${code_(rl)}; salt public: ${saltPublic}; prove with the receipt only: ${code_(blind)}, bond ${k0.bond}→${k1.bond}; prove with the bytes: ${code_(withBytes)}, bond →${k2.bond}, cheats ${k2.cheats}`);
});

/* ================= R4-04 (fixed): a release inside EVIDENCE_GAP of a fast call; the salt is revealed EVIDENCE_GAP after the release ================= */
section('R4-04: release right after a fast call');
await guard('R4-04', async () => {
  await setD(60);
  for (let attempt_ = 0; attempt_ < 5; attempt_++) {
    const ck = await newCase(asker, 1, { answer: 600 });
    const x = await liveDesignee(ck, 0);
    if ((await clerkOf(x)).cheats > 0) continue;
    const sx = await seal(ck, 0, x, ['B']); // a fast model: the readable answer is back before EVIDENCE_GAP has passed
    const rl = await release(ck, sx);
    const tk = await fof.fetch('take', K.take(ck, 0, x.publicKey));
    if (!rl.ok || Number(tk.releasedSlot) > sx.after + 2) { log(`    (release landed at after + ${Number(tk.releasedSlot) - sx.after}: again)`); continue; }
    const secretBefore = Buffer.from(tk.salt).equals(Buffer.alloc(32)) && !tk.revealed;
    const k0 = await clerkOf(x);
    const hunter = await fresh(5);
    const beforeReveal = await proveReleased(ck, 0, hunter, x, sx.items[0], true);
    const rv = await reveal(ck, sx);
    const withBytes = await proveReleased(ck, 0, hunter, x, sx.items[0], true);
    const k1 = await clerkOf(x);
    fixed('R4-04', rl.ok && secretBefore && !beforeReveal.ok && rv.ok && withBytes.ok && k1.cheats === 1 && big(k1.bond) < big(k0.bond),
      'release_seat keeps the salt secret and reveal_release opens it EVIDENCE_GAP later, so prove_released counts every call started at or before the release: a fast answer dropped by a release inside EVIDENCE_GAP is provable with its bytes',
      `call started at ${sx.after}, released at ${tk.releasedSlot} (gap ${Number(tk.releasedSlot) - sx.after}); salt secret after step 1: ${secretBefore}; prove before the reveal: ${code_(beforeReveal)}; reveal: ${code_(rv)}; prove with the bytes: ${code_(withBytes)}; bond ${k0.bond}→${k1.bond}, cheats ${k1.cheats}`);
    return;
  }
  mark('SKIPPED', 'R4-04', true, 'no release landed within EVIDENCE_GAP of the call in 5 tries (quick build gap is 2 slots)');
});

/* ================= R3-04: a taker with no sealed receipt releases for free ================= */
section('R3-04: release without a receipt');
await guard('R3-04', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 400 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  const secret = H('unsealed ' + ck.toBase58());
  await send(x, [await takeIx(ck, 0, x, F.saltHash(F.salt(DOMAIN, PID, ck, 0, x.publicKey, secret)))], 'take');
  const rl = await release(ck, { code: 0, clerk: x, secret });
  const rv = await reveal(ck, { code: 0, clerk: x, secret });
  const s = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Number(s.drawnSlot) + 41);
  const rd = await redesignate(ck, 0);
  const k1 = await clerkOf(x);
  fixed('R3-04', rl.ok && rv.ok && rd.ok && big(k1.bond) === big(k0.bond) && k1.misses === k0.misses,
    'release_seat needs no receipt: the taker whose call was never sealed hands the seat back and is not charged',
    `release: ${code_(rl)}; redesignate: ${code_(rd)}; bond ${k0.bond}→${k1.bond}`);
  await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1);
  await tally(ck);
});

/* ================= R3-02: churn no longer grows the roll; departed entries are retried ================= */
section('R3-02: churn and departed entries');
await guard('R3-02', async () => {
  await setD(40);
  const r0 = await rollOf();
  for (let round = 0; round < 3; round++) {
    for (const k of sybils) { if (!(await inRoll(k))) await capOn(k); }
    for (const k of sybils) await capOffR(k);
  }
  const r1 = await rollOf();
  const dead = r1.total - r1.live.length;
  const cases = [];
  for (let i = 0; i < 6; i++) cases.push(await newCase(asker, 1, { answer: 200 }));
  const drawn = [];
  for (const ck of cases) drawn.push(await designated(ck, 0));
  const nobody = drawn.filter(d => d === ZERO).length;
  fixed('R3-02', r1.total <= r0.total + sybils.length && nobody === 0,
    'one entry per key for life: 16 keys × 3 on/off add at most 16 entries; a draw retries past departed entries (up to 32 tries), so new cases get a live clerk',
    `roll ${r0.total}→${r1.total} entries (${dead} departed, ${r1.live.length} live); 6/6 new cases got a live clerk at assign`);
  for (const ck of cases) { await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1); await tally(ck); }
});

/* ================= R3-03: the bound is named and checked in O(1) ================= */
section('R3-03: O(1) roll bound');
await guard('R3-03', async () => {
  const ck = await newCase(asker, 1, { answer: 2000, assign: false });
  const c = await fof.fetch('case', ck), t = Number(c.askSlot) + 2;
  await waitUntil(t + 1);
  const n = await boundAt(t);
  const at = async () => { const e = (await slot()) - t; const r = await simulateCU(other, [await assignIx(ck, [n])]); return { e, cu: r.cu, err: r.err }; };
  // control: no roll change, only time passes (the SlotHashes scan grows with the slots since the target: R4-03)
  const a0 = await at();
  await waitSlots(40);
  const a1 = await at();
  const perSlot = (a1.cu - a0.cu) / Math.max(1, a1.e - a0.e);
  await moreKeys(32);
  for (const k of extra) await capOn(k); // 32 entries created after the target
  const a2 = await at();
  const residual = Math.round(a2.cu - (a1.cu + perSlot * (a2.e - a1.e)));
  const wrong = await simulateCU(other, [await assignIx(ck, [n + 1])]);
  fixed('R3-03', !a0.err && !a2.err && Math.abs(residual) < 3000 && wrong.err,
    'assign names the roll bound and the program checks it in O(1): 32 entries created after the target add nothing beyond what the passing slots add (R4-03); a wrong bound is refused',
    `CU ${a0.cu} at +${a0.e}, ${a1.cu} at +${a1.e} (≈${perSlot.toFixed(0)} CU per slot, no roll change), ${a2.cu} at +${a2.e} with 32 entries after the target: residual ${residual} CU; bound n+1: ${wrong.why || JSON.stringify(wrong.err)}`);
  for (const k of extra) await capOffR(k);
});

/* ================= R4-03: every draw scans SlotHashes from the newest slot down to its target, once per seat ================= */
section('R4-03: SlotHashes scan per seat');
await guard('R4-03', async () => {
  const ck = await newCase(asker, 7, { answer: 2000, assign: false });
  const c = await fof.fetch('case', ck), t = Number(c.askSlot) + 2;
  await waitUntil(t + 1);
  const n = await boundAt(t);
  const pts = [];
  for (const e of [1, 100, 200]) {
    await waitUntil(t + e);
    const r = await simulateCU(other, [await assignIx(ck, Array(7).fill(n))]);
    pts.push({ e: (await slot()) - t, cu: r.cu, err: r.err ? (r.why || JSON.stringify(r.err)) : null });
  }
  const f = pts[0], l = pts[pts.length - 1];
  const perSlot = (l.cu - f.cu) / Math.max(1, l.e - f.e);
  const at510 = Math.round(f.cu + perSlot * (510 - f.e));
  fixed('R4-03', Math.abs(perSlot) < 20 && l.cu < 600_000 && pts.every(p => !p.err),
    'assign searches SlotHashes once (binary search) and every seat draws from that seed: the cost of a 7-seat assign no longer grows with the slots the crank is late',
    `7-seat assign, same roll: ${pts.map(p => `+${p.e}:${p.cu}${p.err ? '(' + p.err + ')' : ''}`).join(' ')}; ≈${perSlot.toFixed(0)} CU per slot late → ≈${at510} CU at +510 (crank limit 600,000; 1.4M max), plus the draw tries (R4-01)`);
});

/* ================= R4-01: up to 32 tries per seat, three page lookups each, all seats of a bench in one assign ================= */
section('R4-01: draw cost on a roll of departed entries');
await guard('R4-01', async () => {
  await moreKeys(24);
  for (const k of extra.slice(32)) await capOn(k);
  for (const k of extra.slice(32)) await capOffR(k); // 40 more departed entries (keys stay registered, bonds refundable)
  const roll = await rollOf();
  const p = 1 - roll.live.length / roll.total;
  const ck = await newCase(asker, 7, { answer: 2000, assign: false });
  const c = await fof.fetch('case', ck), t = Number(c.askSlot) + 2;
  await waitUntil(t + 1);
  const n = await boundAt(t), h = await hashAt(t);
  const paths = [...Array(7).keys()].map(i => pickPath(roll, h, ck, i, 0, t, n));
  const tries = paths.reduce((a, x) => a + x.tries, 0);
  const sim = await simulateCU(other, [await assignIx(ck, Array(7).fill(n))]);
  const one = await newCase(asker, 1, { answer: 2000, assign: false });
  const c1 = await fof.fetch('case', one), t1 = Number(c1.askSlot) + 2;
  await waitUntil(t1 + 1);
  const p1 = pickPath(roll, await hashAt(t1), one, 0, 0, t1, await boundAt(t1));
  const sim1 = await simulateCU(other, [await assignIx(one, [await boundAt(t1)])]);
  const perTry = (sim.cu - sim1.cu) / Math.max(1, tries - p1.tries);
  const worst = Math.round(sim1.cu + (7 * 32 - p1.tries) * perTry);
  const overBudget = !!sim.err && /exceed|budget/i.test(String(sim.why) + JSON.stringify(sim.err));
  fixed('R4-01', !overBudget && !sim.err && sim.cu < 600_000 && worst < 600_000,
    'the roll pages are checked once per assign and a draw try reads its entry from one page: a Full Court of 7 at 32 tries a seat stays under the crank\'s 600,000 CU',
    `roll ${roll.total} entries, ${Math.round(100 * p)}% departed; 7-seat assign: ${tries} tries, ${sim.cu} CU${sim.err ? ' (' + (sim.why || JSON.stringify(sim.err)) + ')' : ''}; 1-seat: ${p1.tries} tries, ${sim1.cu} CU → ≈${Math.round(perTry)} CU per try; 7 × 32 tries ≈ ${worst} CU; expected tries per seat at p = ${p.toFixed(2)}: ${(1 / (1 - p)).toFixed(1)}`);
});

/* ================= R4-02: an entry off the roll at t is retried, but one rejoined after t designates nobody ================= */
section('R4-02: rejoin after the target turns a retry into "nobody"');
await guard('R4-02', async () => {
  let done = false;
  for (let attempt_ = 0; attempt_ < 6 && !done; attempt_++) {
    const ck = await newCase(asker, 1, { answer: 400, assign: false });
    const c = await fof.fetch('case', ck), t = Number(c.askSlot) + 2;
    await waitUntil(t + 1);
    const roll = await rollOf(), n = await boundAt(t), h = await hashAt(t);
    const path = pickPath(roll, h, ck, 0, 0, t, n);
    // the first entry the draw tries, if it is an attacker key that was off the roll at t
    const firstIdx = path.path[0], firstKey = roll.keys[firstIdx];
    const k = byKey.get(firstKey);
    if (!path.who || !k || !sybilSet.has(firstKey) || !(roll.left[firstIdx] !== 0 && roll.left[firstIdx] < t) || (await clerkOf(k)).cheats > 0 || big((await clerkOf(k)).bond) < BigInt(SOL / 10)) { await waitUntil(Number(c.answerEndSlot) + 1); await tally(ck).catch(() => {}); continue; }
    await capOn(k); // after t, before the crank: joined >= t
    await assign(ck);
    const stored = await designated(ck, 0);
    fixed('R4-02', path.who && sybilSet.has(firstKey) && stored === path.who,
      'an attacker key that was off the roll at the target rejoins after the target and before assign: its entry reads "joined after t" and is skipped like a departed one; the draw goes on to the live clerk',
      `the draw names ${path.who.slice(0, 6)} after ${path.tries} tries; first try landed on attacker ${firstKey.slice(0, 6)} (off since ${roll.left[firstIdx]} < t ${t}); after its rejoin assign stored ${stored.slice(0, 6)}`);
    done = true;
    await capOffR(k);
  }
  if (!done) mark('SKIPPED', 'R4-02', true, 'no case in 6 had an attacker key on its first try (rerun)');
});

/* ================= round-2/round-3 fixes still hold ================= */
section('regressions: R2-03 / R2-04 / R2-05 / A2-18');
await guard('R2-05', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 200, review: 400 });
  const x = await liveDesignee(ck, 0);
  const sx = await seal(ck, 0, x, ['A']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const reviewer = await fresh(10);
  await send(reviewer, [await reviewIx(ck, reviewer)], 'review');
  await waitSlots(3);
  await assign(ck, K.review(ck));
  const y = await liveDesignee(ck, 16);
  const sy = await seal(ck, 16, y, ['A']);
  const ct = await attempt(send(y, [await m.closeTake().accountsPartial({ key: y.publicKey, config: K.config, case: ck, take: K.take(ck, 16, y.publicKey) }).instruction()], 'close take'));
  fixed('A2-18', !ct.ok, 'a Take stays until the case is closed', `close_take: ${code_(ct)}`);
  await post(ck, sy, sy.items[0]);
  const rv = await fof.fetch('review', K.review(ck));
  const kx0 = await clerkOf(x);
  const none = await attempt(send(other, [await tallyReviewIx(ck, other, [])], 'tally review, no voters'));
  await send(other, [await tallyReviewIx(ck)], 'tally review');
  const kx1 = await clerkOf(x);
  fixed('R2-05', !none.ok && big(kx1.unclaimed) - big(kx0.unclaimed) === big(rv.stake) / 2n, 'upheld review pays the voter, needs its account', `without: ${code_(none)}; voter +${big(kx1.unclaimed) - big(kx0.unclaimed)}`);
});
await guard('R2-03', async () => {
  await setD(400);
  let ck = null, x = null;
  for (let i = 0; i < 6 && !x; i++) {
    ck = await newCase(asker, 1, { answer: 120 });
    const d = await designated(ck, 0);
    if (d !== ZERO && byKey.has(d) && big((await clerkOf(byKey.get(d))).bond) >= BigInt(SOL / 10) && (await clerkOf(byKey.get(d))).cheats === 0) x = byKey.get(d);
    else { await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1); await tally(ck); }
  }
  if (!x) throw new Error('no eligible phase-0 designee in 6 cases');
  const c = await fof.fetch('case', ck), k0 = await clerkOf(x);
  await waitUntil(Number(c.answerEndSlot) - 24 - 3);
  const tk = await attempt(send(x, [await takeIx(ck, 0, x)], 'late take'));
  await waitUntil(Number(c.answerEndSlot) + 1);
  const noAcc = await attempt(tally(ck, other, []));
  await tally(ck);
  const k1 = await clerkOf(x);
  fixed('R2-03', tk.ok && !noAcc.ok && big(k0.bond) > big(k1.bond), 'a silent taker pays at tally', `charged ${big(k0.bond) - big(k1.bond)}`);
});

/* ================= round 5 (program 51f4505): exited keys leave departed entries for ever ================= */
// a second provider (2) with its own template and benches, so the dilution here does not touch provider 1's sections
const rollOfP = async provider => {
  const p0 = (await conn.getAccountInfo(K.roll(provider, 0), 'confirmed')).data, total = p0.readUInt32LE(16), P = ROLL_PAGE;
  const keys = [], created = [], joined = [], left = [];
  for (let pg = 0; pg * P < total; pg++) {
    const d = pg === 0 ? p0 : (await conn.getAccountInfo(K.roll(provider, pg), 'confirmed')).data;
    for (let j = 0; j < P && pg * P + j < total; j++) {
      keys.push(new PublicKey(d.subarray(32 + 32 * j, 64 + 32 * j)).toBase58());
      created.push(d.readUInt32LE(32 + 32 * P + 4 * j)); joined.push(d.readUInt32LE(32 + 36 * P + 4 * j)); left.push(d.readUInt32LE(32 + 40 * P + 4 * j));
    }
  }
  return { total, keys, created, joined, left, live: keys.filter((k, i) => left[i] === 0), pages: Math.ceil(total / P) };
};
const pagesOf = (provider, n) => [...Array(n).keys()].map(i => ({ pubkey: K.roll(provider, i), isWritable: false, isSigner: false }));
const capBit = async (k, provider) => { const c = await clerkOf(k); return c ? ((c.caps >> provider) & 1) === 1 : false; };
const setCapP = async (k, provider, on, pages) => { try { await capRetry(async () => send(k, [await m.setCap(provider, on, NO_POS).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts(pages.map(p => ({ ...p, isWritable: true }))).instruction()], on ? 'cap on' : 'cap off')); } catch (e) { if ((await capBit(k, provider)) !== on) throw e; } }; // a resent transaction that had landed
const par = async (xs, f, width = 24) => { for (let i = 0; i < xs.length; i += width) await Promise.all(xs.slice(i, i + width).map(f)); };
let P2 = null; // {t1Key, bench1, bench7, live}
async function providerTwo() {
  if (P2) return P2;
  if (await conn.getAccountInfo(K.roll(2, 0))) { P2 = { live: honest[0] }; return P2; } // made by an earlier section of this run
  const T1 = { ...V.templates[1], prefix: Buffer.from(V.templates[1].prefix), suffix: Buffer.from(V.templates[1].suffix), locator: Buffer.from(V.templates[1].locator), stop_ok: Buffer.from(V.templates[1].stop_ok), close: Buffer.from(V.templates[1].close) };
  const h1 = F.templateHash(T1), t1Key = K.template(h1), body = Buffer.concat([T1.prefix, T1.suffix]);
  await send(admin, [await m.proposeTemplate([...h1], T1.provider_id, T1.endpoint_id, Buffer.from(T1.model), T1.max_tokens, T1.prefix.length, body.length, T1.locator, T1.stop_ok, T1.close).accountsPartial({ admin: admin.publicKey, config: K.config, template: t1Key }).instruction()], 'propose t1');
  for (let o = 0; o < body.length; o += 800) await send(admin, [await m.writeTemplate(o, body.subarray(o, o + 800)).accountsPartial({ admin: admin.publicKey, config: K.config, template: t1Key }).instruction()], 'write t1');
  await send(admin, [await m.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.config, template: t1Key }).instruction()], 'publish t1');
  await waitSlots(4);
  await send(other, [await m.activateTemplate().accountsPartial({ template: t1Key }).instruction()], 'activate t1');
  const t1 = n => Array(n).fill({ pubkey: t1Key, isWritable: false, isSigner: false });
  for (const [id, n] of [[8, 1], [10, 7]]) await send(admin, [await m.proposeBench(id, Buffer.from(id === 8 ? 'Two One' : 'Two Seven'), Array(n).fill(1), Array(n).fill(new BN(FEE)), 0, 0, 1, false, 0xffff).accountsPartial({ admin: admin.publicKey, config: K.config, bench: K.bench(id) }).remainingAccounts(t1(n)).instruction()], 'bench ' + id);
  await waitSlots(4);
  for (const [id, n] of [[8, 1], [10, 7]]) await send(other, [await m.activateBench().accountsPartial({ bench: K.bench(id) }).remainingAccounts(t1(n)).instruction()], 'act bench ' + id);
  await send(other, [await m.openRoll(2, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(2, 0), previous: null }).instruction()], 'roll 2');
  const live = honest[0];
  await setCapP(live, 2, true, pagesOf(2, 1));
  P2 = { t1Key, live };
  return P2;
}
async function assignP(caseKey, provider, pages) {
  const c = await fof.fetch('case', caseKey), t = Number(c.askSlot) + 2;
  const n = (await rollOfP(provider)).created.filter(x => x < t).length;
  for (let i = 0; ; i++) {
    const r = await attempt(send(other, [await m.assign(c.seats.map(() => n)).accountsPartial({ cranker: other.publicKey, config: K.config, case: caseKey, review: null, slotHashes: K.slotHashes }).remainingAccounts(pages).instruction()], 'assign'));
    if (r.ok || i > 40 || !r.err.includes('BadSlotHashes')) return r;
    await sleep(300);
  }
}

section('R5-01: departed entries of exited keys, recycled bonds');
// Round 5 fix check (R5-01): exit_clerk puts the exited key's entry on the roll's free list and a first join takes the free head
// before the roll grows. The auditor's chain repro (240 entries from exited keys, bonds of at most 3 SOL out at once) must no
// longer dilute the roll: it stays at one batch of entries (the most Clerk accounts open at once) and newcomers take them back.
const freeList = async provider => { const p0 = (await conn.getAccountInfo(K.roll(provider, 0), 'confirmed')).data, out = []; let h = p0.readUInt32LE(28); while (h !== NO_POS && out.length < 100_000) { out.push(h); const d = Math.floor(h / ROLL_PAGE) === 0 ? p0 : (await conn.getAccountInfo(K.roll(provider, Math.floor(h / ROLL_PAGE)), 'confirmed')).data; h = d.readUInt32LE(32 + 32 * (h % ROLL_PAGE)); } return out; };
await guard('R5-01', async () => {
  await providerTwo();
  const ENTRIES = Number(process.env.A2_R5_ENTRIES || 240), BATCH = 30;
  const owner0 = await lam(attackerOwner);
  let maxOut = 0n, opened = 1, exitedAll = true, returned = 0n, exitErr = null, afterFirst = null;
  const totals = [];
  for (let b = 0; b < ENTRIES; b += BATCH) {
    const keys = [...Array(Math.min(BATCH, ENTRIES - b))].map(() => Keypair.generate());
    // bonds outstanding at any time: one batch; at exit they go back to the attacker's owner (exit_slots later at launch: 9,000)
    await par(keys, k => airdrop(k.publicKey, 0.12)); // each key's bond (0.1 SOL), its Clerk rent and fees
    await par(keys, k => register(k, attackerOwner, SOL / 10));
    maxOut = big(keys.length) * BigInt(SOL / 10) > maxOut ? big(keys.length) * BigInt(SOL / 10) : maxOut;
    for (const k of keys) {
      // a page is opened once the previous one is full (anyone may open it)
      if ((await rollOfP(2)).total === opened * ROLL_PAGE) { await send(other, [await m.openRoll(2, opened).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(2, opened), previous: K.roll(2, opened - 1) }).instruction()], 'open page'); opened++; }
      await setCapP(k, 2, true, pagesOf(2, opened)); // the free head first, else appended
    }
    await par(keys, k => setCapP(k, 2, false, pagesOf(2, opened)));
    await par(keys, async k => send(k, [await m.requestExit().accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).instruction()], 'request exit'));
    await waitSlots(5);
    // exit_clerk with the roll pages of the key's entries (R5-01 needs them; the round-5 program ignored them)
    await par(keys, async k => attempt(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(k.publicKey), owner: attackerOwner }).remainingAccounts(pagesOf(2, opened).map(p => ({ ...p, isWritable: true }))).instruction()], 'exit')).then(x => { if (!x.ok) { exitedAll = false; exitErr ??= code_(x) + ' ' + x.err.slice(0, 200); } }), 8);
    returned = (await lam(attackerOwner)) - owner0;
    const r = await rollOfP(2);
    totals.push(r.total);
    afterFirst ??= { total: r.total, departed: r.total - r.live.length };
  }
  const back = returned;
  const roll = await rollOfP(2), free = await freeList(2);
  const departed = roll.total - roll.live.length;
  // newcomers (honest, 1 SOL each) join after the churn: they take the free entries, the roll does not grow
  const NEW = 10, newcomers = [];
  for (let i = 0; i < NEW; i++) { const k = await fresh(3); await register(k, honestOwner, SOL); await setCapP(k, 2, true, pagesOf(2, roll.pages)); newcomers.push(k); }
  const roll2 = await rollOfP(2);
  const tookFree = newcomers.every(k => roll2.keys.indexOf(k.publicKey.toBase58()) >= 0 && roll2.keys.indexOf(k.publicKey.toBase58()) < roll.total);
  const pages = pagesOf(2, roll2.pages);
  const drawn = [];
  for (let i = 0; i < 8; i++) { const ck = await newCase(asker, 8, { answer: 60, assign: false }); await waitSlots(3); const a = await assignP(ck, 2, pages); drawn.push(a.ok ? await designated(ck, 0) : 'ERR ' + code_(a)); }
  const nobody = drawn.filter(d => d === ZERO).length, errs = drawn.filter(d => d.startsWith('ERR')).length;
  const p = departed / roll.total, p2 = 1 - roll2.live.length / roll2.total;
  fixed('R5-01', exitedAll && back >= big(ENTRIES) * BigInt(SOL / 10) && roll.total <= BATCH + 1 && totals.every(t => t === afterFirst.total) && departed === afterFirst.departed && free.length === departed && roll2.total === roll.total && tookFree && nobody === 0 && errs === 0,
    'exit_clerk frees the exited key\'s entry and a first join takes the free head before appending: recycling bonds no longer piles up departed entries (the roll holds at most the Clerk accounts open at once), and newcomers take the departed entries back',
    `${ENTRIES} keys cycled in batches of ${BATCH} (bonds out at most ${Number(maxOut) / SOL} SOL, ${Number(back) / SOL} SOL back to the owner${exitErr ? '; exit refused: ' + exitErr : ''}): roll ${roll.total} entries after every batch (${totals.join(',')}), departed ${departed} (${(100 * p).toFixed(1)}%, the same as after the first batch), free list ${free.length}; ${NEW} newcomers took free entries (roll ${roll2.total}, ${(100 * p2).toFixed(1)}% departed); 8 one-seat cases: ${nobody} got nobody, ${errs} errors`);
});

section('R5-04: a draw needs every roll page its tries land on');
// Round 5 fix check (R5-04): a provider roll past 12 × 220 = 2,640 entries (live clerks, each with its own 0.1 SOL bond: R5-01 bounds
// the roll by the Clerk accounts open at once); the shipped crank (clerk/lib/crank.mjs, the code `finding-clerk crank` runs) must pass
// every page and send the assign through an address lookup table. The round-5 crank passed at most 12 pages.
await guard('R5-04', async () => {
  await providerTwo();
  const WANT = Number(process.env.A2_R5_ROLL || 2700);
  const funder = await fresh(1);
  for (let i = 0; i < 4; i++) await airdrop(funder.publicKey, 100);
  let roll = await rollOfP(2);
  const t0 = Date.now();
  while (roll.total < WANT) {
    // the page the next append lands on must be open (anyone opens it once the previous one is full)
    if (roll.total > 0 && roll.total % ROLL_PAGE === 0 && !(await conn.getAccountInfo(K.roll(2, roll.total / ROLL_PAGE)))) await send(other, [await m.openRoll(2, roll.total / ROLL_PAGE).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(2, roll.total / ROLL_PAGE), previous: K.roll(2, roll.total / ROLL_PAGE - 1) }).instruction()], 'open page');
    const room = ROLL_PAGE - (roll.total % ROLL_PAGE), free = (await freeList(2)).length;
    const n = Math.min(room + free, WANT - roll.total + free);
    const keys = [...Array(n)].map(() => Keypair.generate());
    for (let i = 0; i < keys.length; i += 20) await send(funder, keys.slice(i, i + 20).map(k => web3.SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: k.publicKey, lamports: 0.12 * SOL })), 'fund');
    const pg = [{ pubkey: K.roll(2, 0), isWritable: true, isSigner: false }, ...(roll.total >= ROLL_PAGE ? [{ pubkey: K.roll(2, Math.floor(roll.total / ROLL_PAGE)), isWritable: true, isSigner: false }] : [])];
    await par(keys, async k => send(k, [await regIx(k, attackerOwner, SOL / 10), await m.setCap(2, true, NO_POS).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts(pg).instruction()], 'reg + join', [attackerOwnerKp], 200_000), 32);
    roll = await rollOfP(2);
  }
  log(`    roll of provider 2: ${roll.total} entries on ${roll.pages} pages, ${roll.live.length} live (${Math.round((Date.now() - t0) / 1000)} s)`);
  // a 7-seat case on provider 2, assigned by the shipped crank's own pass (track → tick: nextActions → build → lookup tables → send)
  const ck = await newCase(asker, 10, { answer: 2000, assign: false });
  const c = await fof.fetch('case', ck);
  await waitUntil(Number(c.askSlot) + 4);
  const req = createRequire(path.join(repo, 'clerk/package.json'));
  const CW = req('@solana/web3.js');
  const { Crank } = await import(path.join(repo, 'clerk/lib/crank.mjs'));
  const dataDir = path.join(run, 'crank-r504');
  fs.rmSync(dataDir, { recursive: true, force: true });
  const crank = new Crank({ rpc: RPC, signer: CW.Keypair.fromSecretKey(other.secretKey), dataDir, findingIdl: JSON.parse(fs.readFileSync(process.env.A2_IDL || path.join(repo, 'program/idl/finding.json'), 'utf8')), log: () => {}, pollMs: 400 });
  const passed = (await crank.rollPages(2)).length;
  crank.track(ck);
  let sent = 0;
  for (let i = 0; i < 8 && !sent; i++) sent = await crank.tick();
  const after = await fof.fetch('case', ck);
  const sig = crank.history.find(h => h.action === 'assign' && h.case === ck.toBase58())?.sig;
  const tx = sig ? await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }) : null;
  const viaTable = (tx?.transaction.message.addressTableLookups || []).length > 0;
  const loaded = (tx?.meta?.loadedAddresses?.readonly?.length || 0) + (tx?.meta?.loadedAddresses?.writable?.length || 0);
  const drawn = after.seats.map(st => st.drawn[0].toBase58());
  const h = await hashAt(Number(c.askSlot) + 2), n = roll.created.filter(x => x < Number(c.askSlot) + 2).length;
  const pageOf = [...Array(7).keys()].map(i => pickPath(roll, h, ck, i, 0, Number(c.askSlot) + 2, n)).flatMap(x => x.path.map(j => Math.floor(j / ROLL_PAGE)));
  fixed('R5-04', roll.total > 12 * ROLL_PAGE && passed === roll.pages && Number(after.assignedSlot) > 0 && viaTable && drawn.every(d => d !== ZERO) && crank.stats.errors === 0,
    'the crank passes every roll page (no 12-page cap) and sends an assign with many accounts through an address lookup table (made and extended by the crank, or the launch table), so a draw can land on any page of a roll past 2,640 entries',
    `roll ${roll.total} entries on ${roll.pages} pages; the crank passed ${passed} pages; assign ${sig ? 'sent' : 'NOT sent'} (${crank.stats.errors} crank errors${crank.stats.last_error ? ': ' + crank.stats.last_error : ''}), ${loaded} addresses loaded from ${(tx?.transaction.message.addressTableLookups || []).length} table(s), ${tx?.meta?.computeUnitsConsumed ?? '?'} CU; tries landed on pages ${[...new Set(pageOf)].sort((x, y) => x - y).join(',')}; 7/7 seats got a live clerk: ${drawn.every(d => d !== ZERO)}`);
});

section('R5-02: a release never revealed costs more than a cheat');
await guard('R5-02', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 600 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  const sx = await seal(ck, 0, x, ['B']); // a readable answer it dislikes
  const rl = await release(ck, sx);
  const tk = await fof.fetch('take', K.take(ck, 0, x.publicKey));
  await waitUntil(Number(tk.releasedSlot) + 2 + 16 + 1); // past EVIDENCE_GAP + RELEASE_REVEAL (quick)
  const late = await attempt(send(x, [await m.revealRelease(0, [...sx.secret]).accountsPartial({ key: x.publicKey, config: K.config, case: ck, take: K.take(ck, 0, x.publicKey) }).instruction()], 'late reveal'));
  const ch = await attempt(send(other, [await m.chargeRelease(0).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, take: K.take(ck, 0, x.publicKey), clerk: K.clerk(x.publicKey), reviewFund: K.reviewFund }).instruction()], 'charge release'));
  const hunter = await fresh(5);
  const pr = await proveReleased(ck, 0, hunter, x, sx.items[0], true);
  const k1 = await clerkOf(x);
  const paid = big(k0.bond) - big(k1.bond), cheat = (big(k0.bond) * big(PARAMS.cheatBps)) / 10000n;
  const s = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Number(s.drawnSlot) + 41);
  const rd = await redesignate(ck, 0);
  // R5-02 fix check: never revealing now costs cheat_bps + the silent taker's price and bars the clerk: strictly worse than revealing
  // and being proven (cheat_bps, barred), so hiding the salt buys nothing
  const miss = (big(k0.bond) * big(PARAMS.missBps)) / 10000n > big(FEE) ? (big(k0.bond) * big(PARAMS.missBps)) / 10000n : big(FEE);
  fixed('R5-02', rl.ok && !late.ok && ch.ok && !pr.ok && paid > cheat && paid === (cheat + miss < big(k0.bond) ? cheat + miss : big(k0.bond)) && k1.cheats === 1 && rd.ok,
    'a release never revealed is charged cheat_bps of the bond plus max(miss_bps of the bond, the seat fee) and the clerk is barred (cheats + 1): more than a revealed and proven drop costs (cheat_bps, barred), so never revealing is strictly worse than being caught',
    `release: ${code_(rl)}; reveal after the window: ${code_(late)}; charge_release: ${code_(ch)}, paid ${paid} (cheat_bps alone ${cheat}, + miss ${miss}); cheats ${k1.cheats}; prove (with the bytes, no reveal): ${code_(pr)}; next phase: ${code_(rd)}`);
});

/* ================= round 6 (program 4f5b68f..bcd01aa): the free list of exited entries ================= */
const freeHead = async provider => (await conn.getAccountInfo(K.roll(provider, 0), 'confirmed')).data.readUInt32LE(28);
/** walks the free list from page 0's head: [positions], or throws on a cycle / a live entry */
async function walkFree(provider) {
  const r = await rollOfP(provider), out = [], seen = new Set();
  let at = await freeHead(provider);
  const page = async pg => (await conn.getAccountInfo(K.roll(provider, pg), 'confirmed')).data;
  while (at !== NO_POS) {
    if (seen.has(at) || at >= r.total) throw new Error(`free list broken at ${at}`);
    seen.add(at); out.push(at);
    if (r.left[at] === 0) throw new Error(`free list holds a live entry ${at}`);
    const d = await page(Math.floor(at / ROLL_PAGE)), j = at % ROLL_PAGE;
    at = d.readUInt32LE(32 + 32 * j);
  }
  return out;
}
const exitIx = async (k, provider, npages) => m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(k.publicKey), owner: attackerOwner }).remainingAccounts(pagesOf(provider, npages).map(p => ({ ...p, isWritable: true }))).instruction();
async function cycleBatch(n, opened) {
  const keys = [...Array(n)].map(() => Keypair.generate());
  await par(keys, k => airdrop(k.publicKey, 0.12));
  await par(keys, k => register(k, attackerOwner, SOL / 10));
  for (const k of keys) await setCapP(k, 2, true, pagesOf(2, opened));
  await par(keys, k => setCapP(k, 2, false, pagesOf(2, opened)));
  await par(keys, async k => send(k, [await m.requestExit().accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).instruction()], 'request exit'));
  await waitSlots(5);
  const res = [];
  await par(keys, async k => res.push(await attempt(send(other, [await exitIx(k, 2, opened)], 'exit'))));
  return { keys, exited: res.filter(r => r.ok).length, err: res.find(r => !r.ok)?.err };
}

section('R6-01: free list (R5-01 fix) and the dilution left');
await guard('R6-01', async () => {
  await providerTwo();
  const B = Number(process.env.A2_R6_BATCH || 40);
  const r0 = await rollOfP(2), free0 = (await walkFree(2)).length;
  const a = await cycleBatch(B, 1);
  const rA = await rollOfP(2), fA = await walkFree(2);
  const b = await cycleBatch(B, 1);
  const rB = await rollOfP(2), fB = await walkFree(2);
  // exit without the roll pages: refused (the free list needs the entry's page)
  const k1 = Keypair.generate(); await airdrop(k1.publicKey, 0.12); await register(k1, attackerOwner, SOL / 10);
  await setCapP(k1, 2, true, pagesOf(2, 1)); await setCapP(k1, 2, false, pagesOf(2, 1));
  await send(k1, [await m.requestExit().accountsPartial({ key: k1.publicKey, config: K.config, clerk: K.clerk(k1.publicKey) }).instruction()], 'request exit');
  await waitSlots(5);
  const noPages = await attempt(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(k1.publicKey), owner: attackerOwner }).instruction()], 'exit, no pages'));
  await send(other, [await exitIx(k1, 2, 1)], 'exit');
  const again = await attempt(send(other, [await exitIx(k1, 2, 1)], 'exit twice'));
  // an honest newcomer: a case asked before it joins can never draw its reused entry; one asked after can
  const before = await newCase(asker, 8, { answer: 120, assign: false });
  const cb = await fof.fetch('case', before);
  await waitUntil(Number(cb.askSlot) + 3);
  const head = await freeHead(2);
  const nu = await fresh(3); await register(nu, honestOwner, SOL); byKey.set(nu.publicKey.toBase58(), nu);
  await setCapP(nu, 2, true, pagesOf(2, 1));
  const rN = await rollOfP(2), pos = rN.keys.indexOf(nu.publicKey.toBase58());
  const tB = Number(cb.askSlot) + 2, nB = rN.created.filter(x => x < tB).length;
  const pathB = pickPath(rN, await hashAt(tB), before, 0, 0, tB, nB);
  const grow = Math.max(0, B - free0), freeAfter = free0 - Math.min(B, free0) + B;
  fixed('R5-01', rA.total === r0.total + grow && rB.total === rA.total && fA.length === freeAfter && fB.length === freeAfter && pos === head && rN.total === rB.total && rN.created[pos] < rN.joined[pos] && !pathB.path.filter((i, j) => j < pathB.tries).some(i => i === pos && pathB.who === nu.publicKey.toBase58()),
    'an exited clerk\'s entry goes on the free list and the next join takes it: two batches of the same size leave the roll at one batch of entries; a reused entry keeps its created slot and gets joined = now, so a draw for an earlier slot skips it',
    `roll ${r0.total} (${free0} free) → ${rA.total} after batch A (${a.exited}/${B} exited, ${fA.length} free) → ${rB.total} after batch B (${b.exited}/${B}, ${fB.length} free); exit without pages: ${code_(noPages)}; second exit: ${code_(again)}; newcomer took the head ${head} (created ${rN.created[pos]} < joined ${rN.joined[pos]}); the earlier case's draw names ${pathB.who ? pathB.who.slice(0, 6) : 'nobody'}`);
  // the dilution left is bounded by the attacker's peak: B departed-and-freed entries until honest joins take them
  const live = rN.live.length, dead = rN.total - live, p = dead / rN.total;
  const drawn = [];
  for (let i = 0; i < 8; i++) { const ck = await newCase(asker, 8, { answer: 60, assign: false }); await waitSlots(3); const x = await assignP(ck, 2, pagesOf(2, 1)); drawn.push(x.ok ? await designated(ck, 0) : 'ERR'); }
  const nobody = drawn.filter(d => d === ZERO).length;
  const need = (N, q) => Math.ceil(N * q / (1 - q)); // dead entries for p = q
  const q50 = Math.pow(0.5, 1 / 32), q90 = Math.pow(0.9, 1 / 32);
  mark('OPEN', 'R6-01', true,
    'what is left of R5-01: freed entries stay dead until a new clerk joins, so an attacker holding B bonds at once (0.1 SOL each, back an hour later) leaves B dead entries behind; draws skip them up to 32 times',
    `here ${dead} dead / ${rN.total} (${(100 * p).toFixed(0)}%), ${live} live: ${nobody}/8 one-seat cases got nobody (p^32 = ${(100 * p ** 32).toFixed(0)}%). Launch (≥ 5 clerks a provider): 50% empty phases need ${need(5, q50)} dead entries (${(need(5, q50) / 10).toFixed(1)} SOL at once), 90% need ${need(5, q90)} (${(need(5, q90) / 10).toFixed(0)} SOL); with 20 live: ${need(20, q50)} (${(need(20, q50) / 10).toFixed(0)} SOL) / ${need(20, q90)} (${(need(20, q90) / 10).toFixed(0)} SOL)`);
});

section('R6-02: a release never revealed (R5-02 fix): 60% and a cheat mark');
await guard('R6-02', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 600 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  const sx = await seal(ck, 0, x, ['A']); // an honest clerk; it releases (say the post failed) and crashes before step 2
  const rl = await release(ck, sx);
  const tk = await fof.fetch('take', K.take(ck, 0, x.publicKey));
  await waitUntil(Number(tk.releasedSlot) + 2 + 16 + 1);
  const ch = await attempt(send(other, [await m.chargeRelease(0).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, review: null, take: K.take(ck, 0, x.publicKey), clerk: K.clerk(x.publicKey), reviewFund: K.reviewFund }).instruction()], 'charge release'));
  const k1 = await clerkOf(x);
  const ck2 = await newCase(asker, 1, { answer: 600 });
  const take2 = await attempt(send(x, [await takeIx(ck2, 0, x)], 'take after the charge'));
  const paid = big(k0.bond) - big(k1.bond);
  fixed('R5-02', rl.ok && ch.ok && paid === big(k0.bond) * 6n / 10n && k1.cheats === k0.cheats + 1,
    'a release never revealed now costs cheat_bps + max(miss_bps, fee) (60%) and a cheat mark: more than a proven drop, so not revealing no longer pays',
    `paid ${paid} of ${k0.bond}; cheats ${k0.cheats}→${k1.cheats}`);
  mark('OPEN', 'R6-02', !take2.ok,
    'the same charge falls on an honest clerk that released and then could not reveal within RELEASE_REVEAL (600 slots, about 4 minutes after the 128-slot gap): a restart, an RPC outage or a full disk costs 60% of the bond and the cheat mark bars it from every seat for good',
    `after the charge the clerk's next take: ${code_(take2)}`);
});

/* ================= A2-17 / A2-10 ================= */
section('A2-17 / A2-10');
await guard('A2-17', async () => {
  const brick = await fresh(3);
  const reserved = new PublicKey('Sysvar1111111111111111111111111111111111111');
  const ix = await regIx(brick, reserved, SOL / 10);
  const ownerSigns = ix.keys.find(k => k.pubkey.equals(reserved))?.isSigner === true;
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: brick.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message());
  tx.sign([brick]);
  const sim = await conn.simulateTransaction(tx, { sigVerify: true, commitment: 'confirmed' });
  fixed('A2-17', ownerSigns && !!sim.value.err, 'the owner signs register_clerk', `reserved owner: ${JSON.stringify(sim.value.err)}`);
  const g = await fresh(2);
  await send(admin, [await m.closeBegin().accountsPartial({ admin: admin.publicKey, config: K.config }).instruction()], 'close begin');
  const after = await attempt(send(g, [await m.openAnswer(7, 8).accountsPartial({ owner: g.publicKey, config: K.config, case: lastCase, buffer: K.answer(lastCase, 7, g.publicKey) }).instruction()], 'open answer while closing'));
  fixed('A2-10', !after.ok && after.err.includes('Closing'), 'open_answer refused once closing began', code_(after));
});

fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify({ so_sha256: soHash, rpc: RPC, at: new Date().toISOString(), results }, null, 2));
const st = results.filter(r => r.kind === 'status'), cnt = s => st.filter(r => r.state === s).length;
log(`\nround 4: ${cnt('FIXED')} fixed, ${cnt('NARROWED')} narrowed, ${cnt('OPEN')} open, ${cnt('PROVED')} regression proofs, ${cnt('UNEXPECTED')} unexpected, ${results.filter(r => r.kind === 'error').length} section errors`);
process.exit(0);
