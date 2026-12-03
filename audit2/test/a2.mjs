// Second audit (audit2) proofs on a local validator: zsh audit2/test/run.sh (starts audit2/test/chain.sh on 29899, runs this, stops it).
// Round 2 (program 893ac1b + 5fe084d): every round-1 finding is re-run on the new interface and marked FIXED / NARROWED / OPEN, and
// the regressions the fixes brought are PROVED (R2-NN). Quick build of `finding` (slot floors of 2, LATE_TAKE 24, POST_GAP 16) and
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
const honestOwner = Keypair.generate().publicKey, attackerOwner = Keypair.generate().publicKey;
const regIx = async (k, owner, bond) => m.registerClerk(owner, new BN(bond), 0).accountsPartial({ key: k.publicKey, ownerAccount: owner, config: K.config, clerk: K.clerk(k.publicKey) }).instruction();
const rollOf = async () => { const d = (await conn.getAccountInfo(K.roll(1, 0), 'confirmed')).data; const total = d.readUInt32LE(16); return { total, changed: Number(d.readBigUInt64LE(24)), keys: [...Array(total).keys()].map(i => new PublicKey(d.subarray(32 + 32 * i, 64 + 32 * i)).toBase58()) }; };
// set_cap is limited to once per CAP_GAP slots per clerk (2 in the quick build): wait and retry on TooEarly
const capRetry = async fn => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i > 20 || !errText(e).includes('TooEarly')) throw e; await sleep(400); } } };
async function capOn(k) { await capRetry(async () => send(k, [await m.setCap(1, true).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap on')); }
async function capOff(k) {
  const r = await rollOf();
  const last = r.keys[r.total - 1];
  const extra = last === k.publicKey.toBase58() ? [] : [K.clerk(new PublicKey(last))];
  await send(k, [await m.setCap(1, false).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([K.roll(1, 0), ...extra].map(x => ({ pubkey: x, isWritable: true, isSigner: false }))).instruction()], 'cap off');
}
const capOffR = k => capRetry(() => capOff(k));
const honest = [], sybils = [];
for (let i = 0; i < 5; i++) { const k = await fresh(5); await send(k, [await regIx(k, honestOwner, SOL / 10)], 'reg'); await capOn(k); honest.push(k); }
for (let i = 0; i < 16; i++) { const k = await fresh(3); await send(k, [await regIx(k, attackerOwner, SOL / 2)], 'reg sybil'); sybils.push(k); }
const byKey = new Map([...honest, ...sybils].map(k => [k.publicKey.toBase58(), k]));
const sybilSet = new Set(sybils.map(k => k.publicKey.toBase58()));
ok((await rollOf()).total === 5, '5 honest clerks at the bond floor (0.1 SOL) in provider 1\'s roll; 16 attacker clerks registered (0.5 SOL each), not in the roll yet');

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
const tally = async (caseKey, cranker = other) => send(cranker, [await m.tally().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), payer: (await fof.fetch('case', caseKey)).payer }).instruction()], 'tally');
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
  const items = letters.map(L => ({ letter: L, resp: respOf(textOf(L)) }));
  const posted = await postBatch(notary, items.map((it, i) => receiptOf(notary, T0, { index: i, requestCommit: F.requestCommit(salt, T0, prompt), responseCommit: F.responseCommit(salt, it.resp), after })));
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

/* ================= round 2 helpers: designations stored on chain, SlotHashes, the draw a call would make ================= */
const ZERO = PublicKey.default.toBase58();
const designated = async (caseKey, code, i = 0) => (await holderOf(caseKey, code)).seats[code % 16].drawn[i].toBase58();
const slotHashes = async () => { const d = (await conn.getAccountInfo(web3.SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed')).data; const n = Number(d.readBigUInt64LE(0)); return [...Array(n).keys()].map(i => ({ slot: Number(d.readBigUInt64LE(8 + 40 * i)), hash: Buffer.from(d.subarray(16 + 40 * i, 48 + 40 * i)) })); };
/** what assign / redesignate would draw if it ran now (program draw_hash): the hash of the first held slot >= max(target, the roll's
 *  last change + 1); null while that slot is not hashed yet (the call would answer BadSlotHashes) */
async function candidate(caseKey, code, k, target) {
  const r = await rollOf(), sh = await slotHashes();
  const t = Math.max(target, r.changed + 1);
  if (t > sh[0].slot || t < sh[sh.length - 1].slot) return null;
  let e = null;
  for (const x of sh) { if (x.slot < t) break; e = x; }
  return { who: r.keys[F.draw(e.hash, caseKey, code, k, r.total)], hashSlot: e.slot, total: r.total };
}
/** one roll change by an attacker clerk (a spare one joins; else one in the roll leaves): the pending draw moves to a later hash */
async function veto() {
  const r = await rollOf(), inRoll = new Set(r.keys);
  const spare = sybils.find(k => !inRoll.has(k.publicKey.toBase58()));
  if (spare) { await capOn(spare); return '+'; }
  await capOffR(sybils.find(k => inRoll.has(k.publicKey.toBase58()))); return '-';
}
async function redesignate(caseKey, code, cranker = other) {
  const s = (await holderOf(caseKey, code)).seats[code % 16];
  const extra = s.taker.toBase58() !== ZERO && Number(s.takenSlot) >= Number(s.drawnSlot) ? [{ pubkey: K.clerk(s.taker), isWritable: true, isSigner: false }] : [];
  for (let i = 0; ; i++) {
    const r = await attempt(send(cranker, [await m.redesignate(code).accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, reviewFund: K.reviewFund, slotHashes: K.slotHashes }).remainingAccounts([...pageRem, ...extra]).instruction()], 'redesignate'));
    if (r.ok || i > 40 || !r.err.includes('BadSlotHashes')) return r;
    await sleep(300);
  }
}
const code_ = r => (r.err.match(/Error Code: (\w+)/) || r.err.match(/(ConstraintMut|already in use)/) || [, r.ok ? 'accepted' : 'refused'])[1];
const clerkOf = async k => fof.fetch('clerk', K.clerk(k.publicKey ?? k));
const big = x => BigInt(x.toString());
const setD = async d => { PARAMS = { ...PARAMS, designatedSlots: new BN(d) }; await setParams(PARAMS); };
const reviewIx = async (ck, who) => m.requestReview().accountsPartial({ reviewer: who.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction();

const asker = await fresh(200);
const ONLY = (process.env.A2_ONLY || '').split(',').filter(Boolean);
const guard = async (name, fn) => { if (ONLY.length && !ONLY.includes(name)) return; try { await fn(); } catch (e) { results.push({ kind: 'error', name, err: errText(e).slice(0, 800) }); log(`  SECTION ERROR ${name}: ${errText(e).slice(0, 800)}`); } };

/* ================= A2-01 (round-1 vector): roll changes after assign no longer move the designation ================= */
section('A2-01: roll changes after assign');
await guard('A2-01', async () => {
  await setD(150);
  const ck = await newCase(asker, 1, { answer: 400 });
  const d0 = await designated(ck, 0);
  for (const k of sybils.slice(0, 3)) await capOn(k);
  const d1 = await designated(ck, 0);
  const syb = await attempt(send(sybils[0], [await takeIx(ck, 0, sybils[0])], 'attacker take'));
  const x = await seal(ck, 0, byKey.get(d0), ['A']);
  await post(ck, x, x.items[0]);
  const s = (await fof.fetch('case', ck)).seats[0];
  fixed('A2-01', d0 === d1 && !syb.ok && syb.err.includes('NotDesignated') && s.status === 1 && s.clerk.toBase58() === d0,
    'the phase clerk is stored at assign: three attacker set_cap after it change nothing, the clerk named by assign takes and posts, an attacker clerk is refused',
    `designated ${d0.slice(0, 6)} before and after; attacker take: ${code_(syb)}`);
  await tally(ck);
});

/* ================= R2-01 + A2-02: the stored draw waits for "a hash after the roll's last change": whoever changes the roll re-rolls it ================= */
section('R2-01 / A2-02: veto-grind of assign and redesignate; a withheld draw re-drawn by a second clerk');
await guard('R2-01', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 500, assign: false });
  const c0 = await fof.fetch('case', ck);
  const hunt = async (k, target, avoid = new Set()) => {
    const seen = [];
    for (let i = 0; i < 60; i++) {
      const cand = await candidate(ck, 0, k, target);
      if (!cand) { await sleep(200); continue; }
      const mine = sybilSet.has(cand.who) && !avoid.has(cand.who);
      seen.push(`${mine ? 'attacker' : sybilSet.has(cand.who) ? 'attacker(used)' : 'honest'}@${cand.hashSlot}`);
      // at least one veto is always shown: the first candidate is thrown away whatever it is
      if (mine && seen.length > 1) return { cand, seen };
      await veto();
    }
    return { cand: null, seen };
  };
  // assign: the attacker reads each candidate draw off chain and vetoes it with one set_cap until its own clerk comes up
  const h0 = await hunt(0, Number(c0.askSlot) + 2);
  await assign(ck);
  const a58 = await designated(ck, 0);
  proved('R2-01', h0.cand && a58 === h0.cand.who && sybilSet.has(a58),
    'assign draws from the first slot hash after the roll\'s last change: the attacker computes the pending draw, re-rolls it with one set_cap per try and calls assign when its clerk comes up',
    `candidates ${h0.seen.join(' → ')}; assign stored ${a58.slice(0, 6)} = predicted (attacker); roll ${h0.cand?.total} clerks`);
  // phase 0: attacker clerk a takes, seals "B" (not the answer it wants), withholds
  const a = byKey.get(a58);
  const xa = await seal(ck, 0, a, ['B']);
  const s0 = (await fof.fetch('case', ck)).seats[0];
  const bondA0 = big((await clerkOf(a)).bond);
  await waitUntil(Math.max(Number(s0.drawnSlot) + 60, Number(s0.takenSlot) + 24) + 1);
  // phase 1: the same grind on redesignate (target = the slot the phase ended), then b takes, seals "A" and posts
  const h1 = await hunt(1, Number(s0.drawnSlot) + 60, new Set([a58]));
  const rd = await redesignate(ck, 0);
  const b58 = await designated(ck, 0);
  const bondA1 = big((await clerkOf(a)).bond);
  proved('R2-01', rd.ok && h1.cand && b58 === h1.cand.who && sybilSet.has(b58) && b58 !== a58,
    'redesignate is ground the same way: the next phase goes to a second attacker clerk',
    `candidates ${h1.seen.join(' → ')}; redesignate stored ${b58.slice(0, 6)} = predicted (attacker)`);
  const b = byKey.get(b58);
  const xb = await seal(ck, 0, b, ['A']);
  await post(ck, xb, xb.items[0]);
  const cs = await fof.fetch('case', ck);
  const prover = await fresh(5);
  const pr = await prove(ck, 0, prover, b.publicKey, xa.items[0], true);
  const ka = await clerkOf(a);
  narrowed('A2-02', cs.seats[0].status === 1 && cs.seats[0].option === 0 && cs.seats[0].clerk.equals(b.publicKey) && !pr.ok && ka.cheats === 0 && bondA0 - bondA1 === bondA0 / 10n,
    'a take is now a commitment (the silent taker pays miss_bps at redesignate), but the redraw itself stands: "B" withheld by a, "A" posted by b and counted, the "B" receipt (Grade A, with bytes) is still no evidence',
    `seat option ${cs.seats[0].option} by ${b58.slice(0, 6)}; a paid ${bondA0 - bondA1} lamports (10% of its bond; 0.01 SOL at the 0.1 SOL floor), cheats ${ka.cheats}; prove: ${code_(pr)}`);
  await tally(ck);
});

/* ================= R2-03: the miss is charged only by redesignate, which needs take + LATE_TAKE <= slot <= answer_end ================= */
section('R2-03: a late take withholds for free');
await guard('R2-03', async () => {
  await setD(60);
  for (let attemptNo = 0; attemptNo < 3; attemptNo++) {
    const ck = await newCase(asker, 1, { answer: 80 });
    const c = await fof.fetch('case', ck);
    const end = Number(c.answerEndSlot), w = byKey.get(await designated(ck, 0));
    const k0 = await clerkOf(w);
    await waitUntil(end - 24 - 3); // take as late as take_seat allows (slot + LATE_TAKE <= end), still inside phase 0
    const tk = await attempt(send(w, [await takeIx(ck, 0, w)], 'late take'));
    if (!tk.ok) { log(`    (take landed too late: ${code_(tk)}; again)`); continue; }
    const taken = Number((await fof.fetch('take', K.take(ck, 0, w.publicKey))).slot);
    const early = await redesignate(ck, 0);
    await waitUntil(end + 1);
    const late = await redesignate(ck, 0);
    await tally(ck);
    const k1 = await clerkOf(w), s = (await fof.fetch('case', ck)).seats[0];
    proved('R2-03', !early.ok && !late.ok && late.err.includes('WindowOver') && s.status === 3 && big(k1.bond) === big(k0.bond) && k1.misses === k0.misses,
      'a clerk that takes at answer_end - LATE_TAKE can be charged only in the few slots where take + LATE_TAKE <= slot <= answer_end; after the window redesignate is refused and tally charges nothing: it saw its answer and withheld for free',
      `take at end-${end - taken}; redesignate could charge it during ${end - (taken + 24) + 1} slot(s) only (launch numbers: take at +708 of a 1,500 window → exactly 1 slot); before: ${code_(early)}, after the window: ${code_(late)}; seat empty, bond ${k0.bond}→${k1.bond}, misses ${k1.misses}`);
    return;
  }
  throw new Error('three takes landed too late');
});

/* from here only honest clerks are on the roll */
await guard('R2-02', async () => { for (const k of sybils) { if ((await rollOf()).keys.includes(k.publicKey.toBase58())) await capOffR(k); } });

/* ================= R2-02: the same miss falls on an honest clerk whose model call gave nothing countable; anyone then prunes it ================= */
section('R2-02: an unanswerable case costs each honest taker miss_bps and its place on the roll');
await guard('R2-02', async () => {
  await setD(40);
  const griefer = await fresh(20);
  const ck = await newCase(asker, 1, { answer: 110 });
  const c = await fof.fetch('case', ck);
  const x58 = await designated(ck, 0), x = byKey.get(x58);
  const k0 = await clerkOf(x);
  // the clerk does what the daemon does: take_seat first (the program wants the take before the call), then the model call.
  // The sealed 200 answer is unreadable (code fence, max_tokens stop, refusal: the asker words the question for it): clerk/lib/seat.mjs gives up
  await seal(ck, 0, x, ['UNREADABLE']);
  const s0 = (await fof.fetch('case', ck)).seats[0];
  await waitUntil(Math.max(Number(s0.drawnSlot) + 40, Number(s0.takenSlot) + 24) + 1);
  const rd = await redesignate(ck, 0, griefer);
  const k1 = await clerkOf(x), total0 = (await rollOf()).total;
  const r = await rollOf();
  const lastKey = r.keys[r.total - 1];
  const pr = await attempt(send(griefer, [await m.pruneClerk(1).accountsPartial({ config: K.config, clerk: K.clerk(x.publicKey) }).remainingAccounts([K.roll(1, 0), ...(lastKey === x58 ? [] : [K.clerk(new PublicKey(lastKey))])].map(p => ({ pubkey: p, isWritable: true, isSigner: false }))).instruction()], 'prune'));
  const total1 = (await rollOf()).total;
  await waitUntil(Number(c.answerEndSlot) + 1);
  const pb = await lam(asker.publicKey);
  await tally(ck);
  const refund = (await lam(asker.publicKey)) - pb;
  const minBond = big((await fof.fetch('config', K.config)).params.clerkBondSealed);
  proved('R2-02', rd.ok && big(k0.bond) - big(k1.bond) === big(k0.bond) / 10n && k1.misses === k0.misses + 1 && big(k1.bond) < minBond && pr.ok && total1 === total0 - 1 && refund === BigInt(FEE),
    'an honest clerk that took the seat and got an unreadable sealed answer (it never calls again, A2-08) is charged miss_bps like a withholder; at the bond floor it falls under clerk_bond_sealed and anyone prunes it off the roll; the asker gets the seat fee back',
    `honest ${x58.slice(0, 6)}: bond ${k0.bond}→${k1.bond} (< floor ${minBond}), misses ${k1.misses}; prune_clerk by a stranger: ${code_(pr)}, roll ${total0}→${total1}; asker refunded ${refund} (the whole seat fee): the case cost it the court fee ${c.courtFee} + 2 cranks`);
});

/* ================= A2-18 fixed; A2-05 fixed; R2-05: the cranker of an upheld review decides whether the bench's clerks are paid ================= */
section('A2-18 / A2-05 / R2-05: Full Court take, upheld review without clerk accounts');
await guard('R2-05', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 110, review: 400 });
  const x = byKey.get(await designated(ck, 0));
  const sx = await seal(ck, 0, x, ['A']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const reviewer = await fresh(10);
  await send(reviewer, [await reviewIx(ck, reviewer)], 'review');
  await waitSlots(3);
  await assign(ck, K.review(ck));
  const y = byKey.get(await designated(ck, 16));
  const sy = await seal(ck, 16, y, ['A']);
  const ct = await attempt(send(y, [await m.closeTake().accountsPartial({ key: y.publicKey, config: K.config, case: ck, take: K.take(ck, 16, y.publicKey) }).instruction()], 'close take'));
  const again = await attempt(send(y, [await takeIx(ck, 16, y)], 'second take'));
  fixed('A2-18', !ct.ok && !again.ok,
    'a Take stays until the case is closed: a Full Court clerk cannot free its Take and take the seat again with another salt',
    `close_take: ${code_(ct)}; second take_seat: ${code_(again)}`);
  await post(ck, sy, sy.items[0]); // the court agrees: upheld
  const rv = await fof.fetch('review', K.review(ck));
  const kx0 = await clerkOf(x), f0 = await lam(K.reviewFund);
  // any cranker; it passes no Clerk account at all
  const tr = await attempt(send(other, [await m.tallyReview().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: reviewer.publicKey }).instruction()], 'tally review'));
  const kx1 = await clerkOf(x), f1 = await lam(K.reviewFund), f = await fof.fetch('finding', K.finding(ck));
  fixed('A2-05', tr.ok && f.status === 2 && !f.reviewPending,
    'an upheld tally_review needs no Clerk account: a voter that exited can no longer brick the review, the case or the finding',
    `tally_review without accounts: ${code_(tr)}; finding status ${f.status}`);
  proved('R2-05', tr.ok && big(kx1.unclaimed) === big(kx0.unclaimed) && f1 - f0 === big(rv.stake),
    'the fix made every voter account optional: whoever cranks tally_review first and passes none sends the clerks\' half of the stake to the Review Fund; the bench clerk that was right gets nothing',
    `stake ${rv.stake}: voting clerk unclaimed ${kx0.unclaimed}→${kx1.unclaimed} (owed ${big(rv.stake) / 2n}); Review Fund +${f1 - f0}`);
});

/* ================= A2-04 fixed; R2-04: settle_attested without the committers' accounts: revealers unpaid, the payer refunded ================= */
section('A2-04 / R2-04: attested committer exit, settle without clerk accounts');
await guard('R2-04', async () => {
  await setD(150);
  const ck = await newCase(asker, 3, { answer: 120 });
  const c = await fof.fetch('case', ck);
  const [a, b] = c.seats[0].drawn.slice(0, 2).map(p => byKey.get(p.toBase58()));
  ok(a && b, 'attested pair drawn and stored');
  for (const k of [a, b]) { const kk = await clerkOf(k); if (big(kk.bond) < BigInt(SOL / 2)) await send(k, [await m.topUpBond(new BN(SOL / 2)).accountsPartial({ key: k.publicKey, clerk: K.clerk(k.publicKey) }).instruction()], 'top up'); }
  const rh = H('reasons'), na = H('na'), nb = H('nb');
  const commitIx = async (k, n) => m.commitAttested(0, [...F.attestedCommit(ck, 0, k.publicKey, 0, rh, n)]).accountsPartial({ key: k.publicKey, config: K.config, case: ck, clerk: K.clerk(k.publicKey) }).remainingAccounts(pageRem).instruction();
  await send(a, [await commitIx(a, na)], 'commit a');
  await send(b, [await commitIx(b, nb)], 'commit b');
  // round 1: a left the roll, asked to exit and was gone 3 slots later. Now the commit locks it
  await capOffR(a);
  await send(a, [await m.requestExit().accountsPartial({ key: a.publicKey, config: K.config, clerk: K.clerk(a.publicKey) }).instruction()], 'request exit');
  const ka = await clerkOf(a);
  await waitSlots(6);
  const ex = await attempt(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(a.publicKey), owner: ka.owner }).instruction()], 'exit a'));
  fixed('A2-04', !ex.ok && Number(ka.lockedUntil) >= Number(c.answerEndSlot) + 8 && Number(ka.exitAfterSlot) >= Number(ka.lockedUntil),
    'a commit locks the clerk past its reveal and settle: it cannot exit in between',
    `exit_clerk: ${code_(ex)}; locked_until ${ka.lockedUntil} (answer end ${c.answerEndSlot})`);
  for (const [k, n] of [[a, na], [b, nb]]) await send(k, [await m.revealAttested(0, 0, [...rh], [...n]).accountsPartial({ key: k.publicKey, config: K.config, case: ck }).instruction()], 'reveal');
  const [ua0, ub0] = [big((await clerkOf(a)).unclaimed), big((await clerkOf(b)).unclaimed)];
  // the payer itself cranks the settle and passes no Clerk account
  const st = await attempt(send(asker, [await m.settleAttested(0).accountsPartial({ cranker: asker.publicKey, config: K.config, case: ck, reviewFund: K.reviewFund }).instruction()], 'settle, no accounts'));
  const s = (await fof.fetch('case', ck)).seats[0];
  const pb = await lam(asker.publicKey);
  await tally(ck);
  const refund = (await lam(asker.publicKey)) - pb;
  const [ua1, ub1] = [big((await clerkOf(a)).unclaimed), big((await clerkOf(b)).unclaimed)];
  const f = await fof.fetch('finding', K.finding(ck));
  proved('R2-04', st.ok && s.status === 2 && s.option === 0 && ua1 === ua0 && ub1 === ub0 && refund === BigInt(FEE) && f.option === 0,
    'settle_attested now treats a Clerk account that is not passed as "gone": the payer settles with no accounts, both honest revealers are paid nothing, the seat still votes and tally refunds the whole seat fee to the payer (a non-revealer skips its miss the same way)',
    `settle: ${code_(st)}; seat attested, option ${s.option}; clerks unclaimed +${ua1 - ua0} / +${ub1 - ub0} (owed ${FEE / 2} each); payer refunded ${refund}; finding option ${f.option}`);
});

/* ================= A2-07: a review the Full Court does not answer now costs half the stake; it still ends the review window at once ================= */
section('A2-07: review shield');
await guard('A2-07', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 60, review: 400 });
  const sx = await seal(ck, 0, byKey.get(await designated(ck, 0)), ['A']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const b0 = await lam(asker.publicKey);
  await send(asker, [await reviewIx(ck, asker)], 'sham review');
  await waitSlots(3);
  await assign(ck, K.review(ck), asker);
  const rv = await fof.fetch('review', K.review(ck));
  await waitUntil(Number(rv.answerEndSlot) + 1);
  await send(asker, [await m.tallyReview().accountsPartial({ cranker: asker.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: asker.publicKey }).instruction()], 'tally review');
  const reviewRent = BigInt(await conn.getMinimumBalanceForRentExemption((await conn.getAccountInfo(K.review(ck))).data.length));
  const cost = b0 - (await lam(asker.publicKey)) - reviewRent;
  const f = await fof.fetch('finding', K.finding(ck));
  const honestReviewer = await fresh(10);
  const late = await attempt(send(honestReviewer, [await reviewIx(ck, honestReviewer)], 'honest review'));
  narrowed('A2-07', f.status === 2 && !late.ok && cost >= big(rv.stake) / 2n && cost < big(rv.stake) / 2n + 200_000n,
    'a Full Court without a finding now keeps half the stake, but the finding is still final at once and no second review is possible: closing the review window early costs stake / 2',
    `finding status ${f.status} (final) with ~${400 - 60} slots of its review window unused; cost ${cost} lamports (stake ${rv.stake} / 2 + fees); honest request_review: ${code_(late)}`);
});

/* ================= A2-09: the callback authority is per case; the example consumer checks its own case ================= */
section('A2-09: callback authority');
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
  const ck = await newCase(attacker, 1, { answer: 60, callback: { program: CID, accounts: [bounty], writable: 0 } });
  const sx = await seal(ck, 0, byKey.get(await designated(ck, 0)), ['B']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const cb = await attempt(send(other, [await m.callback().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), authority: K.callback(ck), callbackProgram: CID }).remainingAccounts([{ pubkey: bounty, isWritable: false, isSigner: false }]).instruction()], 'callback'));
  fixed('A2-09', !cb.ok && cb.err.includes('NotCallback'),
    'the callback is signed by ["callback", case]; the consumer derives its own case and refuses a push of the attacker\'s case that names the victim\'s bounty',
    `callback into the victim program: ${code_(cb)}`);
});

/* ================= A2-12: the crank fee a case pays is the one fixed at ask ================= */
section('A2-12: crank fee fixed at ask');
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
  fixed('A2-12', refund === big(c0.escrow) - 40_000n && Number(c0.crankFee) === 20_000,
    'set_params after ask no longer changes what a case pays its crankers',
    `escrow ${c0.escrow}; refund ${refund} = escrow - 2 × 20,000 with crank_fee raised to 100,000 meanwhile`);
});

/* ================= A2-03: the hunter that proves a redraw without the bytes is paid half the miss ================= */
section('A2-03: redraw proof pays the prover');
await guard('A2-03', async () => {
  await setD(60);
  const ck = await newCase(asker, 1, { answer: 200 });
  const k = byKey.get(await designated(ck, 0));
  const x = await seal(ck, 0, k, ['B', 'A']);
  await post(ck, x, x.items[1]);
  const k0 = await clerkOf(k);
  const prover = await fresh(5);
  const pb = await lam(prover.publicKey);
  const r = await prove(ck, 0, prover, k.publicKey, x.items[0], false);
  const k1 = await clerkOf(k), gain = (await lam(prover.publicKey)) - pb;
  fixed('A2-03', r.ok && gain > 0n && (await fof.fetch('case', ck)).seats[0].status === 4 && big(k1.bond) < big(k0.bond),
    'a second sealed answer under the seat\'s commit, proven without its bytes, voids the seat, costs the clerk miss_bps and pays the prover half of it',
    `prove: ${code_(r)}; bond ${k0.bond}→${k1.bond}; prover net +${gain} lamports`);
});

/* ================= wind-down: A2-17 (owner must be able to receive), A2-10 (no new buffers while closing) ================= */
section('A2-17 / A2-10: clerk owner, buffers while closing');
await guard('A2-17', async () => {
  const brick = await fresh(3);
  const clock = await attempt(send(brick, [await regIx(brick, web3.SYSVAR_CLOCK_PUBKEY, SOL / 10)], 'register, owner = Clock sysvar'));
  // reserved keys with no account behind them look like empty system wallets to the new check, and are read-only in every transaction
  const reserved = ['Sysvar1111111111111111111111111111111111111', 'NativeLoader1111111111111111111111111111111', 'Feature111111111111111111111111111111111111'];
  let used = null; const tried = [];
  for (const r of reserved) {
    const info = await conn.getAccountInfo(new PublicKey(r));
    const t = await attempt(send(brick, [await regIx(brick, new PublicKey(r), SOL / 10)], 'register, reserved owner'));
    tried.push(`${r.slice(0, 12)}…: ${info ? 'account owned by ' + info.owner.toBase58().slice(0, 8) : 'no account'} → ${code_(t)}`);
    if (t.ok) { used = new PublicKey(r); break; }
  }
  const c = lastCase ?? await newCase(asker, 1, { answer: 60, assign: false }); // a live Case account for the closing check
  const fake = Keypair.generate().publicKey, g = await fresh(2);
  const strayBefore = await attempt(send(g, [await m.openAnswer(7, 8).accountsPartial({ owner: g.publicKey, config: K.config, case: fake, buffer: K.answer(fake, 7, g.publicKey) }).instruction()], 'open answer, no case'));
  await send(admin, [await m.closeBegin().accountsPartial({ admin: admin.publicKey, config: K.config }).instruction()], 'close begin');
  if (used) {
    const cc = await attempt(send(admin, [await m.closeClerk().accountsPartial({ admin: admin.publicKey, config: K.config, clerk: K.clerk(brick.publicKey), owner: used }).instruction()], 'close clerk'));
    const ex = await attempt(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(brick.publicKey), owner: used }).instruction()], 'exit clerk'));
    mark('OPEN', 'A2-17', !clock.ok && !cc.ok && !!(await conn.getAccountInfo(K.clerk(brick.publicKey))),
      'the Clock sysvar is refused now, but a reserved key with no account passes the "system-owned wallet" check and is still read-only in every transaction: close_clerk and exit_clerk can never pay it, close_config still waits for clerks == 0',
      `Clock sysvar owner: ${code_(clock)}; ${tried.join('; ')}; close_clerk: ${code_(cc)}; exit_clerk: ${code_(ex)}`);
  } else {
    fixed('A2-17', !clock.ok, 'no reserved key is accepted as a clerk owner', `Clock: ${code_(clock)}; ${tried.join('; ')}`);
  }
  const after = await attempt(send(g, [await m.openAnswer(7, 8).accountsPartial({ owner: g.publicKey, config: K.config, case: c, buffer: K.answer(c, 7, g.publicKey) }).instruction()], 'open answer while closing'));
  fixed('A2-10', !strayBefore.ok && !after.ok && after.err.includes('Closing'),
    'open_answer needs a live Case account and refuses everything once closing began',
    `before closing, a key that is no case: ${code_(strayBefore)}; after close_begin, a real case: ${code_(after)}`);
});

fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify({ so_sha256: soHash, rpc: RPC, at: new Date().toISOString(), results }, null, 2));
const st = results.filter(r => r.kind === 'status'), cnt = s => st.filter(r => r.state === s).length;
log(`\nround 2: ${cnt('FIXED')} fixed, ${cnt('NARROWED')} narrowed, ${cnt('OPEN')} open, ${cnt('PROVED')} regression proofs, ${cnt('UNEXPECTED')} unexpected, ${results.filter(r => r.kind === 'error').length} section errors`);
process.exit(0);
