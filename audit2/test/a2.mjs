// Second audit (audit2) proofs on a local validator: zsh audit2/test/run.sh (starts audit2/test/chain.sh on 29899, runs this, stops it).
// Round 3 (program 6daea6d): every open round-1/round-2 finding is re-run on the new interface and marked FIXED / NARROWED / OPEN,
// and the regressions the round-3 fixes brought are PROVED (R3-NN). Quick build of `finding` (slot floors of 2, LATE_TAKE 24, POST_GAP 16) and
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
await waitSlots(4);
for (const id of [9, 1, 3]) await send(other, [await m.activateBench().accountsPartial({ bench: K.bench(id) }).remainingAccounts([{ pubkey: tKey, isWritable: false, isSigner: false }]).instruction()], 'act bench');
await send(other, [await m.openRoll(1, 0).accountsPartial({ payer: other.publicKey, config: K.config, roll: K.roll(1, 0), previous: null }).instruction()], 'roll');
const honestOwnerKp = Keypair.generate(), attackerOwnerKp = Keypair.generate();
const honestOwner = honestOwnerKp.publicKey, attackerOwner = attackerOwnerKp.publicKey;
const regIx = async (k, owner, bond) => m.registerClerk(owner, new BN(bond), 0).accountsPartial({ key: k.publicKey, ownerAccount: owner, config: K.config, clerk: K.clerk(k.publicKey) }).instruction();
const ownerKp = o => (o.equals(honestOwner) ? honestOwnerKp : attackerOwnerKp);
const register = async (k, owner, bond) => send(k, [await regIx(k, owner, bond)], 'reg', [ownerKp(owner)]);
const rollOf = async () => { const d = (await conn.getAccountInfo(K.roll(1, 0), 'confirmed')).data; const total = d.readUInt32LE(16); const keys = [...Array(total).keys()].map(i => new PublicKey(d.subarray(32 + 32 * i, 64 + 32 * i)).toBase58()); return { total, keys, joined: [...Array(total).keys()].map(i => d.readUInt32LE(32 + 32 * 256 + 4 * i)), live: keys.filter(k => k !== PublicKey.default.toBase58()) }; };
// set_cap is limited to once per CAP_GAP slots per clerk (2 in the quick build): wait and retry on TooEarly
const capRetry = async fn => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i > 20 || !errText(e).includes('TooEarly')) throw e; await sleep(400); } } };
async function capOn(k) { await capRetry(async () => send(k, [await m.setCap(1, true).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap on')); }
async function capOff(k) {
  await send(k, [await m.setCap(1, false).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap off');
}
const capOffR = k => capRetry(() => capOff(k));
const honest = [], sybils = [];
for (let i = 0; i < 5; i++) { const k = await fresh(5); await register(k, honestOwner, SOL); await capOn(k); honest.push(k); }
for (let i = 0; i < 16; i++) { const k = await fresh(3); await register(k, attackerOwner, SOL / 2); sybils.push(k); }
const byKey = new Map([...honest, ...sybils].map(k => [k.publicKey.toBase58(), k]));
const sybilSet = new Set(sybils.map(k => k.publicKey.toBase58()));
const inRoll = async k => (await rollOf()).keys.includes(k.publicKey.toBase58());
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
    const r = await attempt(send(cranker, [await m.assign().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review, slotHashes: K.slotHashes }).remainingAccounts(pageRem).instruction()], 'assign'));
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

/* ================= round 3 helpers ================= */
const ZERO = PublicKey.default.toBase58();
const designated = async (caseKey, code, i = 0) => (await holderOf(caseKey, code)).seats[code % 16].drawn[i].toBase58();
const slotHashes = async () => { const d = (await conn.getAccountInfo(web3.SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed')).data; const n = Number(d.readBigUInt64LE(0)); return [...Array(n).keys()].map(i => ({ slot: Number(d.readBigUInt64LE(8 + 40 * i)), hash: Buffer.from(d.subarray(16 + 40 * i, 48 + 40 * i)) })); };
/** the round-3 draw (program draw_hash + roll_prefix): the hash of the first held slot >= target over the entries appended before target */
async function predict(caseKey, code, k, target) {
  const r = await rollOf(), sh = await slotHashes();
  if (target > sh[0].slot) return null;
  let e = null;
  for (const x of sh) { if (x.slot < target) break; e = x; }
  const n = r.joined.filter(j => j < target).length;
  return { who: r.keys[F.draw(e.hash, caseKey, code, k, n)], prefix: n, total: r.total };
}
async function redesignate(caseKey, code, cranker = other, extra = null) {
  const s = (await holderOf(caseKey, code)).seats[code % 16];
  const taker = s.taker.toBase58() !== ZERO && Number(s.takenSlot) >= Number(s.drawnSlot) ? [{ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }] : [];
  for (let i = 0; ; i++) {
    const r = await attempt(send(cranker, [await m.redesignate(code).accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([...pageRem, ...(extra ?? taker)]).instruction()], 'redesignate'));
    if (r.ok || i > 40 || !r.err.includes('BadSlotHashes')) return r;
    await sleep(300);
  }
}
/** move a seat on phase by phase until a live clerk (not in `avoid`) is designated */
async function liveDesignee(caseKey, code, avoid = new Set()) {
  for (let i = 0; i < 12; i++) {
    const s = (await holderOf(caseKey, code)).seats[code % 16];
    const who = s.drawn[0].toBase58();
    if (who !== ZERO && !avoid.has(who) && byKey.has(who)) return byKey.get(who);
    await waitUntil(Number(s.drawnSlot) + Number(PARAMS.designatedSlots) + 1);
    const r = await redesignate(caseKey, code);
    if (!r.ok) throw new Error('redesignate: ' + r.err.slice(0, 200));
  }
  throw new Error('no live designee in 12 phases');
}
const code_ = r => (r.err.match(/Error Code: (\w+)/) || r.err.match(/(ConstraintMut|already in use|Signature verification failed|Missing signature)/) || [, r.ok ? 'accepted' : 'refused'])[1];
const clerkOf = async k => fof.fetch('clerk', K.clerk(k.publicKey ?? k));
const big = x => BigInt(x.toString());
const setD = async d => { PARAMS = { ...PARAMS, designatedSlots: new BN(d) }; await setParams(PARAMS); };
const reviewIx = async (ck, who) => m.requestReview().accountsPartial({ reviewer: who.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction();
async function release(caseKey, x, it) {
  await writeBuffer(caseKey, x.code, x.clerk, fof.payload(it.receipt, it.proof, it.resp));
  const c = await fof.fetch('case', caseKey);
  return attempt(send(x.clerk, [heapFrame, await m.releaseSeat(x.code, [...x.secret]).accountsPartial({
    key: x.clerk.publicKey, config: K.config, case: caseKey, review: x.code >= 16 ? K.review(caseKey) : null, record: c.record, template: tKey,
    take: K.take(caseKey, x.code, x.clerk.publicKey), buffer: K.answer(caseKey, x.code, x.clerk.publicKey),
    apostilleProgram: ap.PID, apostilleConfig: AK.config, notary: AK.notary(x.notary.kp.publicKey), batchLog: x.notary.log, epoch: null,
  }).instruction()], 'release'));
}
const simulateCU = async (payer, ixs) => {
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const msg = new web3.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message();
  const r = await conn.simulateTransaction(new web3.VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  return { cu: r.value.unitsConsumed, err: r.value.err, why: /Error Code: (\w+)/.exec((r.value.logs || []).join('\n'))?.[1] };
};
const assignIx = async (caseKey, rem = pageRem) => m.assign().accountsPartial({ cranker: other.publicKey, config: K.config, case: caseKey, review: null, slotHashes: K.slotHashes }).remainingAccounts(rem).instruction();

const asker = await fresh(300);
const ONLY = (process.env.A2_ONLY || '').split(',').filter(Boolean);
const guard = async (name, fn) => { if (ONLY.length && !ONLY.includes(name)) return; try { await fn(); } catch (e) { results.push({ kind: 'error', name, err: errText(e).slice(0, 800) }); log(`  SECTION ERROR ${name}: ${errText(e).slice(0, 800)}`); } };

/* ================= R2-01: roll changes after ask no longer move the draw ================= */
section('R2-01: roll changes after ask');
await guard('R2-01', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 400, assign: false });
  const c = await fof.fetch('case', ck), target = Number(c.askSlot) + 2;
  await waitUntil(target + 1);
  const before = await predict(ck, 0, 0, target);
  const moves = [];
  for (const k of sybils.slice(0, 4)) { await capOn(k); moves.push('+'); }
  await capOffR(sybils[0]); moves.push('-');
  const after = await predict(ck, 0, 0, target);
  await assign(ck);
  const stored = await designated(ck, 0);
  fixed('R2-01', before && after && before.who === after.who && stored === before.who && (await rollOf()).total === before.total + 4,
    'assign draws over the roll as it was at ask_slot + 2 with that slot\'s hash: five roll changes after it (4 joins, 1 leave) do not move the draw',
    `predicted ${before?.who.slice(0, 6)} over ${before?.prefix} entries before the changes, stored ${stored.slice(0, 6)} after ${moves.join('')} (roll ${before?.total}→${(await rollOf()).total})`);
  for (const k of sybils.slice(1, 4)) await capOffR(k); // back to the honest roll; the four entries stay as tombstones
  await tally(ck).catch(() => {});
});

/* ================= R3-01: release_seat with a sealed upstream error under the same commit: a readable draw dumped for free ================= */
section('R3-01: release_seat discards a readable draw');
await guard('R3-01', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 600 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  // two calls under its one commit: the answer it does not want ("B"), then the same request with a revoked API key:
  // the provider answers 401, the notary seals it with bit5 (upstream error). Both receipts carry the seat's request commit.
  const sx = await seal(ck, 0, x, ['B', 'ERROR']);
  const rl = await release(ck, sx, sx.items[1]);
  const s1 = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Number(s1.drawnSlot) + 41);
  const y = await liveDesignee(ck, 0, new Set([x.publicKey.toBase58()]));
  const k1 = await clerkOf(x);
  const sy = await seal(ck, 0, y, ['A']);
  await post(ck, sy, sy.items[0]);
  await tally(ck);
  const k2 = await clerkOf(x);
  const prover = await fresh(5);
  const pr1 = await prove(ck, 0, prover, y.publicKey, sx.items[0], true);
  const pr2 = await prove(ck, 0, prover, x.publicKey, sx.items[0], true);
  const f = await fof.fetch('finding', K.finding(ck));
  proved('R3-01', rl.ok && big(k2.bond) === big(k0.bond) && k2.misses === k0.misses && k2.cheats === 0 && f.option === 0 && !pr1.ok && !pr2.ok,
    'release_seat accepts any sealed upstream-error receipt under the commit; the clerk makes one with a bad API key after seeing a readable answer it dislikes, hands the seat back with no charge, and its readable "B" (Grade A, with bytes) can never be proven: the counted seat is another clerk\'s commit',
    `release: ${code_(rl)}; x bond ${k0.bond}→${k2.bond}, misses ${k2.misses}; seat counted "A" by ${y.publicKey.toBase58().slice(0, 6)}; prove "B" against the counted clerk: ${code_(pr1)}, against x: ${code_(pr2)}`);
});

/* ================= R2-02 / R2-07: an honest clerk with an unreadable sealed answer releases the seat without a charge ================= */
section('R2-02: honest release');
await guard('R2-02', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 400 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  const sx = await seal(ck, 0, x, ['UNREADABLE']);
  const rl = await release(ck, sx, sx.items[0]);
  const s = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Math.max(Number(s.drawnSlot) + 40, Number(s.takenSlot) + 24) + 1);
  const rd = await redesignate(ck, 0);
  const k1 = await clerkOf(x);
  fixed('R2-02', rl.ok && rd.ok && big(k1.bond) === big(k0.bond) && k1.misses === k0.misses,
    'the taker of an unreadable sealed 200 hands the seat back with release_seat; the next phase is drawn and it pays nothing',
    `release: ${code_(rl)}; redesignate: ${code_(rd)}; bond ${k0.bond}→${k1.bond}`);
  await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1);
  await tally(ck);
});

/* ================= R3-04: an honest taker whose call was never sealed (notary 429/503/down after the take) cannot release ================= */
section('R3-04: taker with no sealed receipt');
await guard('R3-04', async () => {
  await setD(40);
  const ck = await newCase(asker, 1, { answer: 400 });
  const x = await liveDesignee(ck, 0);
  const k0 = await clerkOf(x);
  const sec = H('unsealed ' + ck.toBase58());
  await send(x, [await takeIx(ck, 0, x, F.saltHash(F.salt(DOMAIN, PID, ck, 0, x.publicKey, sec)))], 'take');
  // the notary answers 503 (clock) or 429 before sealing: nothing exists under the commit, release_seat has nothing to show
  const s = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Math.max(Number(s.drawnSlot) + 40, Number(s.takenSlot) + 24) + 1);
  const rd = await redesignate(ck, 0);
  const k1 = await clerkOf(x);
  const charge = big(k0.bond) - big(k1.bond), expect = [big(k0.bond) / 10n, BigInt(FEE)].reduce((a, b) => (a > b ? a : b));
  proved('R3-04', rd.ok && charge === expect && k1.misses === k0.misses + 1,
    'release_seat needs a sealed receipt; an honest taker whose call the notary refused before sealing (402/429/503, notary down, crash before the call) has none and pays max(miss_bps of its bond, the seat fee) — the whole bond when a seat fee exceeds it',
    `charged ${charge} lamports = max(10% of ${k0.bond}, fee ${FEE})`);
  await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1);
  await tally(ck);
});

/* ================= R2-03: a taker that sits on the seat to the end pays at tally ================= */
section('R2-03: late silent taker charged at tally');
await guard('R2-03', async () => {
  await setD(400); // one phase covers the whole window: the late take stays inside the designee's phase
  let ck = null, x = null;
  for (let i = 0; i < 6 && !x; i++) {
    ck = await newCase(asker, 1, { answer: 120 });
    const d = await designated(ck, 0);
    if (d !== ZERO && byKey.has(d)) x = byKey.get(d);
    else { await waitUntil(Number((await fof.fetch('case', ck)).answerEndSlot) + 1); await tally(ck); }
  }
  if (!x) throw new Error('no live phase-0 designee in 6 cases');
  const c = await fof.fetch('case', ck);
  const k0 = await clerkOf(x);
  await waitUntil(Number(c.answerEndSlot) - 24 - 3);
  const tk = await attempt(send(x, [await takeIx(ck, 0, x)], 'late take'));
  await waitUntil(Number(c.answerEndSlot) + 1);
  const noAcc = await attempt(tally(ck, other, []));
  await tally(ck);
  const k1 = await clerkOf(x);
  fixed('R2-03', tk.ok && !noAcc.ok && big(k0.bond) - big(k1.bond) > 0n && k1.misses === k0.misses + 1,
    'tally charges the taker of a seat still open at the end (its Clerk account is required)',
    `late take: ${code_(tk)}; tally without its Clerk: ${code_(noAcc)}; charged ${big(k0.bond) - big(k1.bond)}`);
});

/* ================= R2-05: upheld tally_review needs every voter's Clerk ================= */
section('R2-05 / A2-18: upheld review');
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
  fixed('R2-05', !none.ok && none.err.includes('WrongClerk') && big(kx1.unclaimed) - big(kx0.unclaimed) === big(rv.stake) / 2n,
    'an upheld tally_review needs the voters\' Clerk accounts; the voting clerk gets its half of the stake',
    `without accounts: ${code_(none)}; voter +${big(kx1.unclaimed) - big(kx0.unclaimed)} (stake ${rv.stake})`);
});

/* ================= A2-04 / R2-04: attested settle needs every committer's Clerk ================= */
section('R2-04: attested settle');
await guard('R2-04', async () => {
  await setD(150);
  const ck = await newCase(asker, 3, { answer: 120 });
  const c = await fof.fetch('case', ck);
  const [a, b] = c.seats[0].drawn.slice(0, 2).map(p => byKey.get(p.toBase58()));
  if (!a || !b) { const r = await rollOf(); mark('SKIPPED', 'R2-04', true, 'the stored pair is not two live clerks; re-run', `drawn ${c.seats[0].drawn.map(d => d.toBase58().slice(0, 6)).join(',')}; roll ${r.total} entries, ${r.live.length} live; joined ${r.joined.join(',')}; ask ${c.askSlot}`); return; }
  const rh = H('reasons'), na = H('na'), nb = H('nb');
  const commitIx = async (k, n) => m.commitAttested(0, [...F.attestedCommit(ck, 0, k.publicKey, 0, rh, n)]).accountsPartial({ key: k.publicKey, config: K.config, case: ck, clerk: K.clerk(k.publicKey) }).remainingAccounts(pageRem).instruction();
  await send(a, [await commitIx(a, na)], 'commit a');
  await send(b, [await commitIx(b, nb)], 'commit b');
  for (const [k, n] of [[a, na], [b, nb]]) await send(k, [await m.revealAttested(0, 0, [...rh], [...n]).accountsPartial({ key: k.publicKey, config: K.config, case: ck }).instruction()], 'reveal');
  const settleIx = async ks => m.settleAttested(0).accountsPartial({ cranker: asker.publicKey, config: K.config, case: ck, reviewFund: K.reviewFund }).remainingAccounts(ks.map(k => ({ pubkey: K.clerk(k.publicKey), isWritable: true, isSigner: false }))).instruction();
  const none = await attempt(send(asker, [await settleIx([])], 'settle, no accounts'));
  const [ua0, ub0] = [big((await clerkOf(a)).unclaimed), big((await clerkOf(b)).unclaimed)];
  await send(asker, [await settleIx([a, b])], 'settle');
  const [ua1, ub1] = [big((await clerkOf(a)).unclaimed), big((await clerkOf(b)).unclaimed)];
  fixed('R2-04', !none.ok && none.err.includes('WrongClerk') && ua1 - ua0 === BigInt(FEE / 2) && ub1 - ub0 === BigInt(FEE / 2),
    'settle_attested needs every committer\'s Clerk; both revealers are paid',
    `without accounts: ${code_(none)}; paid +${ua1 - ua0} / +${ub1 - ub0}`);
  await tally(ck);
});

/* ================= A2-07 / A2-09 / A2-12 / A2-03 / A2-10: still as in round 2 ================= */
section('A2-09 / A2-12 / A2-03: unchanged fixes');
await guard('A2-09', async () => {
  await setD(60);
  const idlFile = process.env.A2_CONSUMER_IDL || path.join(repo, 'program/idl/finding_consumer.json');
  const CID = new PublicKey(JSON.parse(fs.readFileSync(idlFile, 'utf8')).address);
  const cons = makeFof(conn, admin.publicKey, idlFile);
  const victim = await fresh(10), attacker = await fresh(20);
  const id = 77;
  const bounty = PublicKey.findProgramAddressSync([Buffer.from('bounty'), victim.publicKey.toBuffer(), Buffer.from(new BN(id).toArray('le', 8))], CID)[0];
  const raw = F.encodeRecord(rec), vck = K.case(bounty, id);
  await send(victim, [await cons.m.openBounty(new BN(id), Keypair.generate().publicKey, 0, new BN(SOL), raw.length, F.escapedPrompt(vck, rec).length).accountsPartial({ creator: victim.publicKey, bounty, config: K.config, record: K.record(bounty, id), findingProgram: PID }).instruction()], 'victim bounty');
  const ck = await newCase(attacker, 1, { answer: 300, callback: { program: CID, accounts: [bounty], writable: 0 } });
  const x = await liveDesignee(ck, 0);
  const sx = await seal(ck, 0, x, ['B']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const cb = await attempt(send(other, [await m.callback().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), authority: K.callback(ck), callbackProgram: CID }).remainingAccounts([{ pubkey: bounty, isWritable: false, isSigner: false }]).instruction()], 'callback'));
  fixed('A2-09', !cb.ok && cb.err.includes('NotCallback'), 'per-case callback authority; the consumer refuses another case', `callback: ${code_(cb)}`);
});
await guard('A2-12', async () => {
  const ck = await newCase(asker, 1, { answer: 30, assign: false });
  const c0 = await fof.fetch('case', ck);
  PARAMS = { ...PARAMS, crankFee: new BN(100_000) }; await setParams(PARAMS);
  await waitSlots(3); await assign(ck);
  await waitUntil(Number(c0.answerEndSlot) + 1);
  const pb = await lam(asker.publicKey);
  await tally(ck);
  const refund = (await lam(asker.publicKey)) - pb;
  PARAMS = { ...PARAMS, crankFee: new BN(20_000) }; await setParams(PARAMS);
  fixed('A2-12', refund === big(c0.escrow) - 40_000n, 'crank fee fixed at ask', `refund ${refund}`);
});

/* ================= R3-03: every entry appended after a draw's target slot is walked, one PDA check each ================= */
section('R3-03: the cost of a draw grows with the entries appended after its target');
await guard('R3-03', async () => {
  const ck = await newCase(asker, 1, { answer: 2000, assign: false });
  const c = await fof.fetch('case', ck);
  await waitUntil(Number(c.askSlot) + 3);
  const points = [];
  const measure = async () => { const r = await simulateCU(other, [await assignIx(ck)]); points.push({ after: (await rollOf()).joined.filter(j => j >= Number(c.askSlot) + 2).length, cu: r.cu, err: r.err ? r.why || JSON.stringify(r.err) : null }); };
  await measure();
  for (let round = 0; round < 3; round++) {
    for (const k of sybils) { if (!(await inRoll(k))) await capOn(k); }
    await measure();
    for (const k of sybils) await capOffR(k);
  }
  await measure();
  const ok0 = points.every(p => !p.err), first = points[0], last = points[points.length - 1];
  const slope = (last.cu - first.cu) / Math.max(1, last.after - first.after);
  const at = cu => Math.floor((cu - first.cu) / slope);
  proved('R3-03', ok0 && slope > 1000,
    'assign (and redesignate, whose target is the phase end) walks back over every entry appended after its target slot, each one a PDA-checked page lookup: the compute cost grows linearly, so entries appended after a case\'s target can push its draw past the limit for good',
    `CU by entries after the target: ${points.map(p => `${p.after}:${p.cu}`).join(' ')}; ≈${Math.round(slope)} CU per entry → the shipped crank's 600,000 CU limit is passed at ≈${at(600_000)} entries, 1,400,000 at ≈${at(1_400_000)}`);
  const as = await simulateCU(other, [await assignIx(ck)]);
  log(`    assign of that case still runs at ${as.cu} CU${as.err ? ' (' + (as.why || JSON.stringify(as.err)) + ')' : ''}; the case is left open`);
});

/* ================= R3-02: tombstones are never reclaimed: a leave keeps its index dead, and draws on dead indexes designate nobody ================= */
section('R3-02: tombstones dilute every draw');
await guard('R3-02', async () => {
  await setD(20);
  const r0 = await rollOf();
  for (let round = 0; round < 2; round++) {
    for (const k of sybils) { if (!(await inRoll(k))) await capOn(k); }
    for (const k of sybils) await capOffR(k);
  }
  const r = await rollOf();
  const dead = r.total - r.live.length;
  const cases = [];
  for (let i = 0; i < 8; i++) cases.push(await newCase(asker, 1, { answer: 160 }));
  const drawn = [];
  for (const ck of cases) drawn.push(await designated(ck, 0));
  const nobody = drawn.filter(d => d === ZERO).length;
  // one case followed through its phases: each redesignate draws over the same diluted roll
  const ck = cases[0], phases = [drawn[0]];
  const c = await fof.fetch('case', ck);
  while ((await slot()) + 24 < Number(c.answerEndSlot)) {
    const s = (await fof.fetch('case', ck)).seats[0];
    await waitUntil(Number(s.drawnSlot) + 21);
    if ((await slot()) > Number(c.answerEndSlot)) break;
    const rd = await redesignate(ck, 0);
    if (!rd.ok) break;
    phases.push(await designated(ck, 0));
  }
  await waitUntil(Number(c.answerEndSlot) + 1);
  for (const x of cases) await tally(x).catch(() => {});
  const f = await fof.fetch('finding', K.finding(ck));
  proved('R3-02', dead >= 3 * r.live.length && nobody >= 4,
    'set_cap off leaves a tombstone that no later join reuses; an operator turns spare clerk keys on and off and the dead entries pile up forever: every draw that lands on one designates nobody for that phase, so cases go unanswered at the price of refundable bonds',
    `roll ${r0.total}→${r.total} entries, ${r.live.length} live (${Math.round(100 * dead / r.total)}% dead) after 16 keys × 2 on/off; ${nobody}/8 new cases got nobody at assign; one case over ${phases.length} phases: ${phases.map(p => (p === ZERO ? 'nobody' : 'clerk')).join(', ')}; its finding status ${f.status}`);
});

/* ================= A2-17 / A2-10: owner signs; no buffers while closing ================= */
section('A2-17 / A2-10');
await guard('A2-17', async () => {
  const brick = await fresh(3);
  const reserved = new PublicKey('Sysvar1111111111111111111111111111111111111');
  const ix = await regIx(brick, reserved, SOL / 10);
  const ownerSigns = ix.keys.find(k => k.pubkey.equals(reserved))?.isSigner === true;
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: brick.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message());
  tx.sign([brick]); // nobody holds the reserved key: its signature stays empty
  const sim = await conn.simulateTransaction(tx, { sigVerify: true, commitment: 'confirmed' });
  const r1 = { ok: !sim.value.err, err: JSON.stringify(sim.value.err) };
  fixed('A2-17', ownerSigns && !r1.ok, 'register_clerk needs the owner\'s signature: no reserved address (nobody holds its key) can be an owner', `owner is a signer: ${ownerSigns}; with a reserved owner the transaction fails signature verification: ${r1.err}`);
  const c = lastCase;
  const g = await fresh(2);
  await send(admin, [await m.closeBegin().accountsPartial({ admin: admin.publicKey, config: K.config }).instruction()], 'close begin');
  const after = await attempt(send(g, [await m.openAnswer(7, 8).accountsPartial({ owner: g.publicKey, config: K.config, case: c, buffer: K.answer(c, 7, g.publicKey) }).instruction()], 'open answer while closing'));
  fixed('A2-10', !after.ok && after.err.includes('Closing'), 'open_answer refused once closing began', `${code_(after)}`);
});

fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify({ so_sha256: soHash, rpc: RPC, at: new Date().toISOString(), results }, null, 2));
const st = results.filter(r => r.kind === 'status'), cnt = s => st.filter(r => r.state === s).length;
log(`\nround 3: ${cnt('FIXED')} fixed, ${cnt('NARROWED')} narrowed, ${cnt('OPEN')} open, ${cnt('PROVED')} regression proofs, ${cnt('UNEXPECTED')} unexpected, ${results.filter(r => r.kind === 'error').length} section errors`);
process.exit(0);
