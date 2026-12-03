// Second audit (audit2) proofs on a local validator: zsh audit2/test/run.sh (starts audit2/test/chain.sh on 29899, runs this, stops it).
// Each section proves one A2-NN finding of audit2/REPORT.md against the quick build of `finding` (slot floors of 2) and Apostille's
// vendored quick build. "PROVED" lines are the findings; "ok" lines are setup checks. Writes audit2/test/.run/result.json.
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
const proved = (id, cond, name, extra = '') => { results.push({ kind: 'proof', id, name, pass: !!cond, extra: String(extra).slice(0, 400) }); log(`  ${cond ? 'PROVED' : 'NOT PROVED'} ${id}: ${name}${extra ? '  [' + String(extra).slice(0, 400) + ']' : ''}`); };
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
const regIx = async (k, owner, bond) => m.registerClerk(owner, new BN(bond), 0).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).instruction();
const rollOf = async () => { const d = (await conn.getAccountInfo(K.roll(1, 0), 'confirmed')).data; const total = d.readUInt32LE(16); return { total, keys: [...Array(total).keys()].map(i => new PublicKey(d.subarray(24 + 32 * i, 56 + 32 * i)).toBase58()) }; };
async function capOn(k) { await send(k, [await m.setCap(1, true).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]).instruction()], 'cap on'); }
async function capOff(k) {
  const r = await rollOf();
  const last = r.keys[r.total - 1];
  const extra = last === k.publicKey.toBase58() ? [] : [K.clerk(new PublicKey(last))];
  await send(k, [await m.setCap(1, false).accountsPartial({ key: k.publicKey, config: K.config, clerk: K.clerk(k.publicKey) }).remainingAccounts([K.roll(1, 0), ...extra].map(x => ({ pubkey: x, isWritable: true, isSigner: false }))).instruction()], 'cap off');
}
const honest = [], sybils = [];
for (let i = 0; i < 5; i++) { const k = await fresh(5); await send(k, [await regIx(k, honestOwner, SOL)], 'reg'); await capOn(k); honest.push(k); }
for (let i = 0; i < 16; i++) { const k = await fresh(3); await send(k, [await regIx(k, attackerOwner, SOL / 2)], 'reg sybil'); sybils.push(k); }
const byKey = new Map([...honest, ...sybils].map(k => [k.publicKey.toBase58(), k]));
const sybilSet = new Set(sybils.map(k => k.publicKey.toBase58()));
ok((await rollOf()).total === 5, '5 honest clerks in provider 1\'s roll; 16 attacker clerks registered (0.5 SOL each), not in the roll yet');

/* ================= helpers: records, cases, seats ================= */
const rec = { question: V.case.question, options: V.case.options, record: V.case.record };
let nonce = 100;
async function newCase(asker, bench, o = {}) {
  const n = ++nonce;
  const raw = F.encodeRecord(rec), caseKey = K.case(asker.publicKey, n), promptLen = F.escapedPrompt(caseKey, rec).length;
  await send(asker, [await m.createRecord(new BN(n), raw.length, promptLen).accountsPartial({ payer: asker.publicKey, asker: asker.publicKey, config: K.config, record: K.record(asker.publicKey, n) }).instruction()], 'record');
  for (let i = 0; i < 3; i++) await send(asker, [await m.growRecord(new BN(n)).accountsPartial({ payer: asker.publicKey, record: K.record(asker.publicKey, n) }).instruction()], 'grow');
  for (let off = 0; off < raw.length; off += 900) await send(asker, [await m.writeRecord(new BN(n), off, raw.subarray(off, off + 900)).accountsPartial({ asker: asker.publicKey, record: K.record(asker.publicKey, n) }).instruction()], 'write');
  await fof.prepare((ixs, label) => send(asker, ixs, label), asker.publicKey, n);
  await send(asker, [await m.ask(new BN(n), bench, 0, new BN(o.answer ?? 200), new BN(o.review ?? 0), o.callback ?? null).accountsPartial({ payer: asker.publicKey, asker: asker.publicKey, config: K.config, bench: K.bench(bench), reviewBench: o.review ? K.bench(9) : null, record: K.record(asker.publicKey, n), case: caseKey, finding: K.finding(caseKey), reviewFund: K.reviewFund, treasury: K.treasury, holderToken: null, slotHashes: K.slotHashes }).instruction()], 'ask');
  if (o.assign !== false) { await waitSlots(3); await assign(caseKey); }
  return caseKey;
}
const pageRem = [{ pubkey: K.roll(1, 0), isWritable: false, isSigner: false }];
async function assign(caseKey, review = null, cranker = other) { await send(cranker, [await m.assign().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, review, slotHashes: K.slotHashes }).remainingAccounts(pageRem).instruction()], 'assign'); }
const tally = async (caseKey, cranker = other) => send(cranker, [await m.tally().accountsPartial({ cranker: cranker.publicKey, config: K.config, case: caseKey, finding: K.finding(caseKey), payer: (await fof.fetch('case', caseKey)).payer }).instruction()], 'tally');
const holderOf = async (caseKey, code) => (code >= 16 ? await fof.fetch('review', K.review(caseKey)) : await fof.fetch('case', caseKey));
const respOf = text => Buffer.from(jcs({ v: 1, status: 200, body: { id: 'msg', type: 'message', role: 'assistant', model: T0.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
const textOf = letter => letter === 'UNREADABLE' ? '```json\n' + JSON.stringify({ finding: 'B', reasons: 'wrapped in a code fence' }) + '\n```' : JSON.stringify({ finding: letter, reasons: `the record reads ${letter} (${Math.random().toString(36).slice(2, 8)})` });
const phaseNow = async (caseKey, code) => { const h = await holderOf(caseKey, code); return Math.floor(((await slot()) - Number(h.assignedSlot)) / Number(PARAMS.designatedSlots)); };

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
/** the clerk designated now for (case, seat code) as take_seat computes it: draw(seed, case, code, phase mod 64, CURRENT roll total) */
async function designatedNow(caseKey, code) {
  const h = await holderOf(caseKey, code), r = await rollOf();
  const ph = await phaseNow(caseKey, code);
  return { who: r.keys[F.draw(Buffer.from(h.seed), caseKey, code, ph % 64, r.total)], phase: ph, total: r.total };
}
/** A2-01: add or remove attacker clerks until the draw (fixed seed, live total) names an attacker clerk not in `avoid` */
async function steer(caseKey, code, avoid = new Set()) {
  const moves = [];
  for (let i = 0; i < 40; i++) {
    const d = await designatedNow(caseKey, code);
    if (sybilSet.has(d.who) && !avoid.has(d.who)) return { ...d, moves };
    const r = await rollOf(), inRoll = new Set(r.keys);
    const out = sybils.find(k => !inRoll.has(k.publicKey.toBase58()));
    if (out && i < 30) { await capOn(out); moves.push('+'); continue; }
    const lastSybil = sybils.find(k => k.publicKey.toBase58() === r.keys[r.total - 1]);
    if (lastSybil) { await capOff(lastSybil); moves.push('-'); continue; }
    break;
  }
  return null;
}
const takeIx = async (caseKey, code, k, h = H('x')) => m.takeSeat(code, [...h]).accountsPartial({ key: k.publicKey, config: K.config, case: caseKey, review: code >= 16 ? K.review(caseKey) : null, clerk: K.clerk(k.publicKey), take: K.take(caseKey, code, k.publicKey) }).remainingAccounts(pageRem).instruction();

const asker = await fresh(200);

const ONLY = (process.env.A2_ONLY || '').split(',').filter(Boolean);
const guard = async (name, fn) => { if (ONLY.length && !ONLY.includes(name)) return; try { await fn(); } catch (e) { results.push({ kind: 'error', name, err: errText(e).slice(0, 800) }); log(`  SECTION ERROR ${name}: ${errText(e).slice(0, 800)}`); } };

/* ================= A2-01 + A2-02: the draw is steered after the seed is public; withheld sealed answers re-drawn across clerks ================= */
section('A2-01 / A2-02: roll steering and cross-clerk redraws');
await guard('A2-01 / A2-02', async () => {
  PARAMS = { ...PARAMS, designatedSlots: new BN(150) }; await setParams(PARAMS);
  const ck = await newCase(asker, 1, { answer: 400 });
  const c = await fof.fetch('case', ck);
  const drawn0 = c.seats[0].drawn[0].toBase58();
  ok(byKey.has(drawn0) && !sybilSet.has(drawn0), `assign drew honest clerk ${drawn0.slice(0, 6)} for seat 0 (SeatsAssigned names it; the clerk daemon acts on it)`);
  const s0 = await steer(ck, 0);
  const honestTry = await attempt(send(byKey.get(drawn0), [await takeIx(ck, 0, byKey.get(drawn0))], 'honest take'));
  proved('A2-01', s0 && !honestTry.ok && honestTry.err.includes('NotDesignated'),
    'after the seed is public, attacker set_cap on/off moves the draw to an attacker clerk; the honest clerk named by assign is refused (NotDesignated)',
    s0 ? `moves ${s0.moves.join('')} → total ${s0.total}, phase ${s0.phase}, designated ${s0.who.slice(0, 6)} (attacker)` : 'steer failed');
  // phase 0: attacker clerk a takes, seals an answer it does not like ("B") and withholds it
  const a = byKey.get(s0.who);
  const xa = await seal(ck, 0, a, ['B']);
  // phase 1: steer again (k = 1) to another attacker clerk b; it takes and seals "A", posts it
  const c1 = await fof.fetch('case', ck);
  await waitUntil(Number(c1.assignedSlot) + Number(PARAMS.designatedSlots) + 1);
  const s1 = await steer(ck, 0, new Set([s0.who]));
  const b = byKey.get(s1.who);
  const xb = await seal(ck, 0, b, ['A']);
  await post(ck, xb, xb.items[0]);
  const cs = await fof.fetch('case', ck);
  // the withheld "B" is a sealed Grade A receipt made before the post, under a's own request commit: no instruction can use it
  const prover = await fresh(5);
  const pr = await prove(ck, 0, prover, b.publicKey, xa.items[0], true);
  const ka = await fof.fetch('clerk', K.clerk(a.publicKey));
  proved('A2-02', cs.seats[0].status === 1 && cs.seats[0].option === 0 && cs.seats[0].clerk.equals(b.publicKey) && !pr.ok && ka.cheats === 0 && BigInt(ka.bond.toString()) === BigInt(SOL / 2),
    'two sealed draws on one seat by two attacker clerks: "B" withheld (a), "A" posted (b) and counted; the earlier "B" receipt (Grade A, with bytes) is no evidence; a keeps its whole bond',
    `seat status ${cs.seats[0].status} option ${cs.seats[0].option}; prove: ${pr.ok ? 'accepted' : (pr.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]}`);
  await tally(ck); // every seat resolved: no need to wait for the window
  const f = await fof.fetch('finding', K.finding(ck));
  log(`    finding after tally: option ${f.option} status ${f.status} (A chosen by the attacker among two sealed draws)`);
});

/* ================= A2-03: same-clerk redraws carry no slash without the clerk's private response bytes ================= */
section('A2-03: one clerk, two sealed answers under its commit, the preferred one posted');
await guard('A2-03', async () => {
  const ck = await newCase(asker, 1, { answer: 400 });
  const d = await designatedNow(ck, 0);
  const k = byKey.get(d.who);
  const x = await seal(ck, 0, k, ['B', 'A']); // two calls under one commit: B first, A second
  await post(ck, x, x.items[1]);
  const k0 = await fof.fetch('clerk', K.clerk(k.publicKey));
  const prover = await fresh(5);
  const pb = await lam(prover.publicKey);
  const r = await prove(ck, 0, prover, k.publicKey, x.items[0], false); // a hunter sees the receipt in Apostille's log, never the bytes
  const k1 = await fof.fetch('clerk', K.clerk(k.publicKey));
  const cs = await fof.fetch('case', ck);
  const slashed = BigInt(k1.bond.toString()) < BigInt(k0.bond.toString());
  const gain = (await lam(prover.publicKey)) - pb;
  proved('A2-03', k1.cheats === 0 && gain <= 0n,
    'the receipt a hunter can get (no plaintext) is never a cheat: since FF-30 it voids the vote and moves miss_bps of the bond to the Review Fund, but the prover gets nothing (net loss): nobody is paid to send it',
    `prove ${r.ok ? 'accepted' : 'refused ' + ((r.err.match(/Error Code: (\w+)/) || [])[1] || '')}; seat status ${cs.seats[0].status}; bond ${k0.bond}→${k1.bond}; prover net ${gain} lamports`);
});

/* ================= A2-08: an honest FF-03 retry (sealed unreadable 200, then a readable answer) is voidable by anyone ================= */
section('A2-08: the clerk\'s allowed retry after an unreadable sealed answer');
await guard('A2-08', async () => {
  const ck = await newCase(asker, 1, { answer: 400 });
  const d = await designatedNow(ck, 0);
  const k = byKey.get(d.who);
  const x = await seal(ck, 0, k, ['UNREADABLE', 'A']); // clerk/lib/seat.mjs: a sealed unreadable answer allows a new call (same salt)
  await post(ck, x, x.items[1]);
  const before = await fof.fetch('clerk', K.clerk(k.publicKey));
  const prover = await fresh(5);
  const r = await prove(ck, 0, prover, k.publicKey, x.items[0], false);
  const cs = await fof.fetch('case', ck), after = await fof.fetch('clerk', K.clerk(k.publicKey));
  proved('A2-08', r.ok && cs.seats[0].status === 4,
    'anyone voids the honest clerk\'s counted seat with its own earlier unreadable receipt (the retry clerk/lib/seat.mjs allows); the fee is clawed back',
    `prove ${r.ok ? 'accepted' : 'refused ' + ((r.err.match(/Error Code: (\w+)/) || [])[1] || '')}; seat status ${cs.seats[0].status}; unclaimed ${before.unclaimed}→${after.unclaimed}`);
});

/* ================= A2-04: an attested committer exits before settle: settle_attested and tally can never run ================= */
section('A2-04: attested committer exit bricks the case');
await guard('A2-04', async () => {
  const ck = await newCase(asker, 3, { answer: 80 });
  const c = await fof.fetch('case', ck);
  const [a, b] = c.seats[0].drawn.slice(0, 2).map(p => byKey.get(p.toBase58()));
  ok(a && b, 'attested pair drawn');
  for (const k of [a, b]) { const kk = await fof.fetch('clerk', K.clerk(k.publicKey)); if (BigInt(kk.bond.toString()) < BigInt(SOL / 2)) await send(k, [await m.topUpBond(new BN(SOL / 2)).accountsPartial({ key: k.publicKey, clerk: K.clerk(k.publicKey) }).instruction()], 'top up'); }
  const rh = H('reasons'), na = H('na'), nb = H('nb');
  const commitIx = async (k, n) => m.commitAttested(0, [...F.attestedCommit(ck, 0, k.publicKey, 0, rh, n)]).accountsPartial({ key: k.publicKey, config: K.config, case: ck, clerk: K.clerk(k.publicKey) }).remainingAccounts(pageRem).instruction();
  await send(a, [await commitIx(a, na)], 'commit a');
  await send(b, [await commitIx(b, nb)], 'commit b'); // both commit while the roll is unchanged (a roll change moves the pair: A2-01)
  // a leaves at once: off the roll, request_exit (locked_until is 0: it never posted a sealed seat), exit after exit_slots
  await capOff(a);
  await send(a, [await m.requestExit().accountsPartial({ key: a.publicKey, config: K.config, clerk: K.clerk(a.publicKey) }).instruction()], 'request exit');
  const ka = await fof.fetch('clerk', K.clerk(a.publicKey));
  await waitUntil(Number(ka.exitAfterSlot));
  const ownerBefore = await lam(ka.owner);
  await send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(a.publicKey), owner: ka.owner }).instruction()], 'exit a');
  const back = (await lam(ka.owner)) - ownerBefore;
  await send(b, [await m.revealAttested(0, 0, [...rh], [...nb]).accountsPartial({ key: b.publicKey, config: K.config, case: ck }).instruction()], 'reveal b');
  const cc = await fof.fetch('case', ck);
  await waitUntil(Number(cc.seats[0].commitEndSlot) + Number(PARAMS.revealSlots) + 2);
  const settleIx = async ks => m.settleAttested(0).accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, reviewFund: K.reviewFund }).remainingAccounts(ks.map(k => ({ pubkey: K.clerk(k.publicKey), isWritable: true, isSigner: false }))).instruction();
  const s1 = await attempt(send(other, [await settleIx([a, b])], 'settle'));
  const s2 = await attempt(send(other, [await settleIx([b])], 'settle b only'));
  const t1 = await attempt(tally(ck));
  const cz = await fof.fetch('case', ck), fz = await fof.fetch('finding', K.finding(ck));
  proved('A2-04', !s1.ok && !s2.ok && !t1.ok && t1.err.includes('SettleFirst') && cz.status === 1 && fz.status === 0,
    'a committer that exits before settle makes settle_attested impossible (its Clerk account is gone) and tally waits for settle forever; its bond came back unslashed',
    `settle: ${(s1.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]} / ${(s2.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]}; tally: SettleFirst; case status ${cz.status}, finding status ${fz.status}, escrow ${cz.escrow} stuck; exited owner got ${back} lamports back (bond ${ka.bond} + rent, nothing slashed)`);
});

/* ================= A2-05: an upheld review needs every voting clerk's account: one exit bricks review, case and finding ================= */
section('A2-05: upheld tally_review after a voting clerk exited');
await guard('A2-05', async () => {
  const W = 40, R = 60;
  // only honest clerks in the roll from here (attacker clerks leave), so draws land on honest clerks
  for (const k of sybils) { const r = await rollOf(); if (r.keys.includes(k.publicKey.toBase58())) await capOff(k); }
  const ck = await newCase(asker, 1, { answer: W, review: R });
  const d = await designatedNow(ck, 0);
  const x = byKey.get(d.who);
  const sx = await seal(ck, 0, x, ['A']);
  await post(ck, sx, sx.items[0]);
  const c = await fof.fetch('case', ck);
  await tally(ck);
  const reviewer = await fresh(10);
  await send(reviewer, [await m.requestReview().accountsPartial({ reviewer: reviewer.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction()], 'review');
  await waitSlots(3);
  await assign(ck, K.review(ck));
  const dc = await designatedNow(ck, 16);
  const y = byKey.get(dc.who);
  const sy = await seal(ck, 16, y, ['A']);
  await post(ck, sy, sy.items[0]); // the Full Court agrees: upheld
  // x leaves the roll and exits as soon as its lock allows (an honest exit: nothing tells it a review is pending)
  await capOff(x);
  await send(x, [await m.requestExit().accountsPartial({ key: x.publicKey, config: K.config, clerk: K.clerk(x.publicKey) }).instruction()], 'request exit');
  const kx = await fof.fetch('clerk', K.clerk(x.publicKey));
  await waitUntil(Math.max(Number(kx.exitAfterSlot), Number(kx.lockedUntil)) + 1);
  await send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(x.publicKey), owner: kx.owner }).instruction()], 'exit x');
  const trIx = async voters => m.tallyReview().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: reviewer.publicKey }).remainingAccounts(voters.map(p => ({ pubkey: p, isWritable: true, isSigner: false }))).instruction();
  const t1 = await attempt(send(other, [await trIx([K.clerk(x.publicKey)])], 'tally review'));
  const t2 = await attempt(send(other, [await trIx([])], 'tally review, no voters'));
  const cl = await attempt(send(other, [await m.closeCase().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), record: c.record, review: K.review(ck), payer: asker.publicKey, reviewer: reviewer.publicKey }).instruction()], 'close'));
  const f = await fof.fetch('finding', K.finding(ck));
  proved('A2-05', !t1.ok && !t2.ok && !cl.ok && f.reviewPending && f.finalAfterSlot.toString() === '18446744073709551615',
    'with a voting clerk\'s account closed (exited after locked_until), the upheld tally_review fails for every account list; the review, the case and the finding are stuck (never final)',
    `tally_review: ${(t1.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]} / ${(t2.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]}; close_case: ${(cl.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]}; finding review_pending ${f.reviewPending}, final_after u64::MAX; locked_until ${kx.lockedUntil}`);
});

/* ================= A2-18: close_take frees a Full Court seat's Take while the review is open: the same clerk re-takes with a new salt ================= */
section('A2-18: Full Court seat re-take after close_take');
await guard('A2-18', async () => {
  const ck = await newCase(asker, 1, { answer: 150, review: 400 });
  const d = await designatedNow(ck, 0);
  const sx = await seal(ck, 0, byKey.get(d.who), ['A']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const reviewer = await fresh(10);
  await send(reviewer, [await m.requestReview().accountsPartial({ reviewer: reviewer.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction()], 'review');
  await waitSlots(3);
  await assign(ck, K.review(ck));
  const dc = await designatedNow(ck, 16);
  const y = byKey.get(dc.who);
  const first = await seal(ck, 16, y, ['A'], { tag: 'one' }); // the court clerk's first sealed draw agrees with the bench: no reward
  const ct = await attempt(send(y, [await m.closeTake().accountsPartial({ key: y.publicKey, config: K.config, case: ck, take: K.take(ck, 16, y.publicKey) }).instruction()], 'close take'));
  const second = await seal(ck, 16, y, ['B'], { tag: 'two' }); // a new salt, a new request commit, a fresh draw
  await post(ck, second, second.items[0]);
  const rv = await fof.fetch('review', K.review(ck));
  const prover = await fresh(5);
  const pr = await prove(ck, 16, prover, y.publicKey, first.items[0], true);
  proved('A2-18', ct.ok && rv.seats[0].status === 1 && rv.seats[0].option === 1 && !pr.ok && !Buffer.from(first.salt).equals(Buffer.from(second.salt)),
    'while a review is open the case is not C_OPEN, so close_take frees the court seat\'s Take; the clerk takes again with another salt and posts its second draw; the first sealed draw (with bytes) is no evidence',
    `close_take ${ct.ok ? 'accepted' : 'refused'}; court seat option ${rv.seats[0].option} (B, the second draw); prove with the first draw: ${pr.ok ? 'accepted' : (pr.err.match(/Error Code: (\w+)/) || [, 'refused'])[1]}`);
});

/* ================= A2-07: a sham review that the Full Court cannot answer makes the finding final at once, stake back ================= */
section('A2-07: review shield');
await guard('A2-07', async () => {
  const ck = await newCase(asker, 1, { answer: 30, review: 400 });
  const d = await designatedNow(ck, 0);
  const sx = await seal(ck, 0, byKey.get(d.who), ['A']);
  await post(ck, sx, sx.items[0]);
  const c = await fof.fetch('case', ck);
  await tally(ck);
  // the asker (who wants its provisional "A" final and unreviewable) requests the one review and cranks it itself; nobody answers the court
  const b0 = await lam(asker.publicKey);
  await send(asker, [await m.requestReview().accountsPartial({ reviewer: asker.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction()], 'sham review');
  await waitSlots(3);
  await assign(ck, K.review(ck), asker);
  const rv = await fof.fetch('review', K.review(ck));
  await waitUntil(Number(rv.answerEndSlot) + 1);
  await send(asker, [await m.tallyReview().accountsPartial({ cranker: asker.publicKey, config: K.config, case: ck, finding: K.finding(ck), review: K.review(ck), reviewFund: K.reviewFund, reviewer: asker.publicKey }).instruction()], 'tally review');
  const cost = b0 - (await lam(asker.publicKey));
  const f = await fof.fetch('finding', K.finding(ck));
  const honestReviewer = await fresh(10);
  const late = await attempt(send(honestReviewer, [await m.requestReview().accountsPartial({ reviewer: honestReviewer.publicKey, config: K.config, case: ck, finding: K.finding(ck), courtBench: K.bench(9), review: K.review(ck), slotHashes: K.slotHashes }).instruction()], 'honest review'));
  const reviewRent = BigInt(await conn.getMinimumBalanceForRentExemption((await conn.getAccountInfo(K.review(ck))).data.length));
  proved('A2-07', f.status === 2 && !late.ok && cost - reviewRent < 200_000n,
    'one review per case; "no court finding" returns the stake and makes the bench\'s finding final at once: the asker shields its finding for ~tx fees (review rent comes back at close)',
    `finding status ${f.status} (final) ${Number(f.finalAfterSlot) <= (await slot()) ? 'final now' : ''}, review window was 400 slots; net cost ${cost - reviewRent} lamports + review rent; honest request_review refused`);
});

/* ================= A2-09: the callback authority is one global signer: a consumer that trusts it accepts any case's push ================= */
section('A2-09: callback authority not bound to the case');
await guard('A2-09', async () => {
  const CID = new PublicKey(JSON.parse(fs.readFileSync(process.env.A2_CONSUMER_IDL || path.join(repo, 'program/idl/finding_consumer.json'), 'utf8')).address);
  const cons = makeFof(conn, admin.publicKey, process.env.A2_CONSUMER_IDL || path.join(repo, 'program/idl/finding_consumer.json'));
  const victim = await fresh(10), attacker = await fresh(20);
  const id = 77;
  const bounty = PublicKey.findProgramAddressSync([Buffer.from('bounty'), victim.publicKey.toBuffer(), Buffer.from(new BN(id).toArray('le', 8))], CID)[0];
  const raw = F.encodeRecord(rec), vck = K.case(bounty, id);
  await send(victim, [await cons.m.openBounty(new BN(id), Keypair.generate().publicKey, 0, new BN(SOL), raw.length, F.escapedPrompt(vck, rec).length).accountsPartial({ creator: victim.publicKey, bounty, config: K.config, record: K.record(bounty, id), findingProgram: PID }).instruction()], 'victim bounty');
  // the attacker's own case names the victim's program as callback, with the victim's bounty account
  const ck = await newCase(attacker, 1, { answer: 30, callback: { program: CID, accounts: [bounty], writable: 0 } });
  const d = await designatedNow(ck, 0);
  const sx = await seal(ck, 0, byKey.get(d.who), ['B']);
  await post(ck, sx, sx.items[0]);
  await tally(ck);
  const sig = await send(other, [await m.callback().accountsPartial({ cranker: other.publicKey, config: K.config, case: ck, finding: K.finding(ck), authority: K.callback, callbackProgram: CID }).remainingAccounts([{ pubkey: bounty, isWritable: false, isSigner: false }]).instruction()], 'callback');
  const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' });
  const line = tx.meta.logMessages.find(l => l.includes('pushed')) || '';
  proved('A2-09', line.includes(ck.toBase58()) && line.includes(`bounty ${id}`) && !line.includes(vck.toBase58()),
    'the victim program\'s on_finding accepted a push signed by the callback authority for the attacker\'s case, with the victim\'s bounty account (the authority check binds nothing)',
    line.slice(0, 200));
});

/* ================= A2-12: raising crank_fee drains escrow already reserved for seats (admin) ================= */
section('A2-12: crank fee read at crank time, not at ask');
await guard('A2-12', async () => {
  const ck = await newCase(asker, 1, { answer: 20, assign: false });
  const c0 = await fof.fetch('case', ck);
  PARAMS = { ...PARAMS, crankFee: new BN(100_000) }; await setParams(PARAMS);
  await waitSlots(3); await assign(ck);
  const c = await fof.fetch('case', ck);
  await waitUntil(Number(c.answerEndSlot) + 1);
  const pb = await lam(asker.publicKey);
  await tally(ck);
  const refund = (await lam(asker.publicKey)) - pb;
  const escrow0 = BigInt(c0.escrow.toString()), expected = escrow0 - 2n * 20_000n;
  proved('A2-12', refund < expected && refund === escrow0 - 200_000n,
    'a case asked with a 2 × 20,000 crank reserve pays 2 × 100,000 to crankers after set_params: the difference comes out of the unanswered seat fee the payer should get back',
    `escrow at ask ${escrow0}; refund ${refund} instead of ${expected}`);
  PARAMS = { ...PARAMS, crankFee: new BN(20_000) }; await setParams(PARAMS);
});

/* ================= A2-10: during wind-down anyone still opens answer buffers (any case key): close_config waits ================= */
section('A2-10: open_answer ignores closing');
await guard('A2-10', async () => {
  // A2-17: a clerk registered with a reserved key as its owner (here the Clock sysvar): the runtime demotes it to read-only in every
  // transaction, so exit_clerk, claim_clerk and close_clerk (owner is `mut`) can never run; counters.clerks never reaches 0
  const brick = await fresh(2);
  await send(brick, [await regIx(brick, web3.SYSVAR_CLOCK_PUBKEY, SOL / 10)], 'register with a reserved owner');
  await send(admin, [await m.closeBegin().accountsPartial({ admin: admin.publicKey, config: K.config }).instruction()], 'close begin');
  const cc = await attempt(send(admin, [await m.closeClerk().accountsPartial({ admin: admin.publicKey, config: K.config, clerk: K.clerk(brick.publicKey), owner: web3.SYSVAR_CLOCK_PUBKEY }).instruction()], 'close clerk'));
  const ex = await attempt(send(other, [await m.exitClerk().accountsPartial({ config: K.config, clerk: K.clerk(brick.publicKey), owner: web3.SYSVAR_CLOCK_PUBKEY }).instruction()], 'exit clerk'));
  const ccfg = await attempt(send(admin, [await m.closeConfig().accountsPartial({ admin: admin.publicKey, config: K.config, reviewFund: K.reviewFund, treasury: K.treasury, dev: admin.publicKey }).instruction()], 'close config'));
  proved('A2-17', !cc.ok && !ex.ok && !!(await conn.getAccountInfo(K.clerk(brick.publicKey))) && !ccfg.ok,
    'register_clerk accepts any owner key; with a reserved (always read-only) owner the Clerk can never be closed by close_clerk or exit_clerk, so close_config (clerks == 0) can never run: the Review Fund stays locked',
    `close_clerk: ${(cc.err.match(/Error Code: (\w+)/) || cc.err.match(/(ReadonlyLamportChange|ConstraintMut|writable)/) || [, '?'])[1]}; exit_clerk: ${(ex.err.match(/Error Code: (\w+)/) || [, '?'])[1]}; close_config: ${(ccfg.err.match(/Error Code: (\w+)/) || [, '?'])[1]}`);
  const b0 = Number((await fof.fetch('config', K.config)).counters.buffers);
  const griefer = await fresh(2);
  const fake = Keypair.generate().publicKey;
  const r = await attempt(send(griefer, [await m.openAnswer(7, 8).accountsPartial({ owner: griefer.publicKey, config: K.config, case: fake, buffer: K.answer(fake, 7, griefer.publicKey) }).instruction()], 'open answer while closing'));
  const rr = await attempt(send(griefer, [await m.createRecord(new BN(1), 64, 64).accountsPartial({ payer: griefer.publicKey, asker: griefer.publicKey, config: K.config, record: K.record(griefer.publicKey, 1) }).instruction()], 'create record while closing'));
  const b1 = Number((await fof.fetch('config', K.config)).counters.buffers);
  proved('A2-10', r.ok && b1 === b0 + 1 && !rr.ok,
    'after close_begin, create_record is refused but open_answer (any case key, no closing check) still opens counted buffers; close_config needs counters.buffers == 0',
    `buffers ${b0}→${b1}; create_record refused (${(rr.err.match(/Error Code: (\w+)/) || [, '?'])[1]})`);
});

fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify({ so_sha256: soHash, rpc: RPC, at: new Date().toISOString(), results }, null, 2));
const pr = results.filter(r => r.kind === 'proof');
log(`\n${pr.filter(r => r.pass).length}/${pr.length} findings proved on chain`);
process.exit(0);
