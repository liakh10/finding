#!/usr/bin/env node
/* The verifier's live end to end on the local stack (watch/test/e2e/stack.sh: validator 34899 with the quick `finding` build and
   Apostille's quick build, the lab notary registered Grade A on this local chain, Apostille's gateway on 5956 in lab mode with the
   budget guard as `finding-verifier`). LOCAL ONLY (refuses any RPC that is not 127.0.0.1).
   1. governance: init_config(domain), quick params, templates (Haiku 5.5 messages + chat), Bench of Three and a Full Court of Five,
      a roll for Anthropic, three clerks registered and on the roll;
   2. a seeded random run: N cases (random questions from a small docket, 2..4 options, standards, review windows), each seat
      answered for real through the notary (take_seat → wait the take gap → sealed call → batch on chain → post) or left empty;
      one case asked by the example consumer (its settle cites the finding by CPI); tallies; one review to the Full Court;
   3. a cherry-pick drill: on one seat the designated clerk first calls STREAMED under its one commit, then posts a normal call;
      the hunter (watch/lib) finds the streamed receipt in the gateway's log store by itself and proves it on chain;
   4. the indexer folds the program's history and must equal the chain (chain_match, counters, every case, finding, clerk, review).
   Writes <run>/e2e-report.json. Model spend: Haiku through the gateway's lab guard (≤ $2/day for finding-verifier).
     node watch/test/e2e/run.mjs --run <dir> [--cases 5] [--seed 1] */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const req = createRequire(path.join(repo, 'clerk/package.json'));
const web3 = req('@solana/web3.js');
const { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL, TransactionInstruction } = web3;
const { FindingChain, SYSVAR_SLOT_HASHES, SYSVAR_INSTRUCTIONS } = await import(path.join(repo, 'clerk/lib/finding.mjs'));
const { ApostilleChain, receiptView, waitPosted } = await import(path.join(repo, 'clerk/lib/apostille.mjs'));
const { requestBody, canonicalResponse, authHeaders } = await import(path.join(repo, 'clerk/lib/template.mjs'));
const { jcs } = await import(path.join(repo, 'clerk/lib/json.mjs'));
const { encodePayload, chunks } = await import(path.join(repo, 'clerk/lib/payload.mjs'));
const { KeyVault } = await import(path.join(repo, 'clerk/lib/vault.mjs'));
const B = await import(path.join(repo, 'program/lib/bytes.mjs'));
const { IdlCoder } = await import(path.join(repo, 'indexer/lib/idl.mjs'));
const { Indexer } = await import(path.join(repo, 'indexer/lib/indexer.mjs'));
const { Rpc } = await import(path.join(repo, 'indexer/lib/rpc.mjs'));
const { stats } = await import(path.join(repo, 'indexer/lib/fold.mjs'));
const { census } = await import(path.join(repo, 'indexer/lib/census.mjs'));
const V = await import(path.join(repo, 'indexer/lib/views.mjs'));
const { answers: answersOf } = await import(path.join(repo, 'indexer/lib/server.mjs'));
const { ReceiptIndex } = await import(path.join(repo, 'watch/lib/receipts.mjs'));
const { ApostilleReader } = await import(path.join(repo, 'watch/lib/apostille-chain.mjs'));
const { hunt } = await import(path.join(repo, 'watch/lib/hunter.mjs'));
const { prng } = await import(path.join(repo, 'indexer/test/sim.mjs'));

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i < 0 ? d : argv[i + 1]; };
const run = opt('run', process.env.FOF_VERIFIER_RUN);
const RPC = opt('rpc', process.env.FOF_RPC || 'http://127.0.0.1:34899');
const NOTARY_URL = opt('notary-url', process.env.FOF_NOTARY_URL || 'http://127.0.0.1:5956');
const N = Number(opt('cases', 5));
const SEED = Number(opt('seed', 1));
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) { console.error('local validator only'); process.exit(2); }
if (!run) { console.error('--run <dir> (from stack.sh) required'); process.exit(2); }
if (fs.existsSync(path.join(repo, '../_x/flagship4/STOP'))) { console.error('STOP file present'); process.exit(1); }
const say = m => process.stdout.write(`[e2e] ${m}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = prng(SEED);

const conn = new Connection(RPC, 'confirmed');
const idl = JSON.parse(fs.readFileSync(path.join(run, 'finding.json'), 'utf8'));
const fc = new FindingChain({ conn, idl });
const ap = new ApostilleChain({ conn, idl: JSON.parse(fs.readFileSync(path.join(run, 'apostille.json'), 'utf8')) });
const lab = JSON.parse(fs.readFileSync(path.join(run, 'lab.json'), 'utf8'));
const consumerIdl = JSON.parse(fs.readFileSync(path.join(repo, 'program/idl/finding_consumer.json'), 'utf8'));
const consumer = new IdlCoder(consumerIdl);
const CONSUMER = new PublicKey(consumerIdl.address);
const vault = KeyVault.fromEnv();
const pk = k => (k instanceof PublicKey ? k : new PublicKey(k));
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const slot = () => conn.getSlot('confirmed');
const waitSlot = async s => { while ((await slot()) < s) await sleep(150); };

/* ---------- keys (this run only, in <run>/keys; never ~/keys, never printed) ---------- */
const keysDir = path.join(run, 'keys');
fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });
function key(name) {
  const f = path.join(keysDir, `${name}.json`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
}
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(run, 'authority.json'), 'utf8'))));
const asker = key('asker'), cranker = key('cranker'), reviewer = key('reviewer'), hunter = key('hunter');
const clerks = [0, 1, 2].map(i => key(`clerk${i}`));
async function fund(kp, sol) {
  const bal = await conn.getBalance(kp.publicKey);
  if (bal >= sol * LAMPORTS_PER_SOL / 2) return;
  const sig = await conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL);
  const bh = await conn.getLatestBlockhash();
  await conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
}
const ix = (name, args, accounts, remaining = []) => { const i = fc.ix(name, args, accounts); i.keys.push(...remaining); return i; };
const send = (ixs, signers, o = {}) => fc.send(ixs, signers, o);

const config = fc.config, reviewFund = fc.pool(1), treasury = fc.pool(2);
const eventAuthority = fc.pda('__event_authority');
const roll0 = fc.rollPda(1, 0);
const ro = k => ({ pubkey: pk(k), isSigner: false, isWritable: false });
const rw = k => ({ pubkey: pk(k), isSigner: false, isWritable: true });

/* ---------- 1. governance ---------- */
const T = ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5'].map(id => JSON.parse(fs.readFileSync(path.join(repo, 'templates', `${id}.json`), 'utf8')));
const tKey = t => fc.templatePda(Buffer.from(t.template_hash, 'hex'));

async function governance() {
  for (const k of [admin, asker, cranker, reviewer, hunter, ...clerks]) await fund(k, 20);
  if (!(await fc.info(config))) {
    const programData = PublicKey.findProgramAddressSync([fc.program.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0];
    const domain = Buffer.from(B.b58decode(lab.domain));
    await send([ix('init_config', { apostille_program: ap.program, domain }, { admin: admin.publicKey, config, review_fund: reviewFund, treasury, program_data: programData, system_program: SystemProgram.programId })], [admin]);
    const cfg = await fc.readConfig();
    const p = { ...cfg.params, designated_slots: 400n, reveal_slots: 50n, notice_delay: 2n, exit_slots: 2n, min_answer_slots: 50n, finding_bond_min: 10_000_000n };
    await send([ix('set_params', { params: p }, { admin: admin.publicKey, config })], [admin]);
    say('config + quick params');
  }
  for (const t of T) {
    const k = tKey(t);
    if (await fc.info(k)) continue;
    const prefix = Buffer.from(t.prefix, 'utf8'), body = Buffer.concat([prefix, Buffer.from(t.suffix, 'utf8')]);
    await send([ix('propose_template', { hash: Buffer.from(t.template_hash, 'hex'), provider: t.provider_id, endpoint: t.endpoint_id, model: Buffer.from(t.model), max_tokens: t.max_tokens, prefix_len: prefix.length, body_len: body.length, locator: Buffer.from(t.locator), stop_ok: Buffer.from(t.stop_ok), close: Buffer.from(t.close ?? '') }, { admin: admin.publicKey, config, template: k, system_program: SystemProgram.programId })], [admin]);
    for (let o = 0; o < body.length; o += 800) await send([ix('write_template', { offset: o, bytes: body.subarray(o, o + 800) }, { admin: admin.publicKey, config, template: k })], [admin]);
    await send([ix('publish_template', {}, { admin: admin.publicKey, config, template: k })], [admin]);
    await waitSlot((await slot()) + 3);
    await send([ix('activate_template', {}, { template: k })], [admin]);
    say(`template ${t.id} active`);
  }
  const benches = [[1, 'Bench of Three', [T[0], T[1], T[0]], 2], [2, 'Full Court', [T[0], T[1], T[0], T[1], T[0]], 2]];
  for (const [id, name, ts, review] of benches) {
    const bk = fc.benchPda(id);
    if (await fc.info(bk)) continue;
    await send([ix('propose_bench', { id, name: Buffer.from(name), weights: ts.map(() => 1), fees: ts.map(() => 2_000_000n), min_grade: 0, mode: 0, min_seats: 1, require_witnessed: false, review_bench: review }, { admin: admin.publicKey, config, bench: bk, system_program: SystemProgram.programId }, ts.map(t => ro(tKey(t))))], [admin]);
    await waitSlot((await slot()) + 3);
    await send([ix('activate_bench', {}, { bench: bk }, ts.map(t => ro(tKey(t))))], [admin]);
    say(`bench ${id} ${name} active`);
  }
  if (!(await fc.info(roll0))) await send([ix('open_roll', { provider: 1, page: 0 }, { payer: admin.publicKey, config, roll: roll0, previous: null, system_program: SystemProgram.programId })], [admin]);
  for (const c of clerks) {
    const ck = fc.clerkPda(c.publicKey);
    if (!(await fc.info(ck))) await send([ix('register_clerk', { owner: c.publicKey, bond: 200_000_000n, region: 0 }, { key: c.publicKey, owner_account: c.publicKey, config, clerk: ck, system_program: SystemProgram.programId })], [c]);
    const k = await fc.readClerk(c.publicKey);
    if (!(Number(k.caps) & 2)) await send([ix('set_cap', { provider: 1, on: true }, { key: c.publicKey, config, clerk: ck }, [rw(roll0)])], [c]);
  }
  say('3 clerks on the Anthropic roll');
}

/* ---------- 2. cases ---------- */
const DOCKET = [
  { question: 'Did the contractor deliver the audit report by the agreed date?', options: ['Yes, on time', 'No, late', 'Undeterminable from the record'], record: 'Agreement: report due 14 March.\nEmail 14 March 23:10: "Attached is the final audit report."\nClient reply 15 March: "Received, thanks."' },
  { question: 'Is the claimed refund owed under the stated policy?', options: ['Owed', 'Not owed'], record: 'Policy: refunds within 30 days of purchase for unopened items.\nPurchase: 2 May. Return request: 20 May. Item status: opened and used.' },
  { question: 'Which team scored more goals in the match described?', options: ['Home team', 'Away team', 'A draw', 'Undeterminable from the record'], record: 'Match report: the home side led 2-0 at half time. The visitors scored three times after the break. No further goals.' },
  { question: 'Does the pull request description say tests were added?', options: ['Yes', 'No'], record: 'PR #41: "Refactor the parser. Added unit tests for the tokenizer and two regression tests."' },
  { question: 'Was the grant milestone met according to the reviewer note?', options: ['Met', 'Not met', 'Undeterminable from the record'], record: 'Milestone 2: public beta with 100 users.\nReviewer note: "Beta launched, 37 active users so far."' },
];
const cases = [];

/** prepare_record until the Record is prepared (FZ-16, Record v2 prep byte @82 == 2); anyone may send it */
async function prepare(record, nonce, viaConsumer = null) {
  for (let k = 0; k < 64; k++) {
    const a = await fc.info(record);
    if (Buffer.from(a.data.subarray(0, 8)).toString('latin1') !== 'FOFREC02' || a.data[82] === 2) return;
    // the asker signs (FF-34); a consumer's bounty PDA is the asker, so its own `prepare` CPIs for it
    const i = viaConsumer ? viaConsumer.cix('prepare', { max_bytes: 4096 }, viaConsumer.base) : ix('prepare_record', { nonce, max_bytes: 4096 }, { asker: asker.publicKey, record });
    await send([i], [asker], { cu: 1_400_000 });
  }
  throw new Error('prepare_record did not finish');
}

async function askCase(i, { benchId = 1, viaConsumer = false } = {}) {
  const d = DOCKET[i % DOCKET.length];
  const rec = { question: d.question, options: d.options, record: d.record };
  const raw = B.encodeRecord(rec);
  const standard = rnd.int(3);
  const reviewSlots = viaConsumer ? 0n : rnd.chance(0.3) ? 0n : 4000n;
  const answerSlots = 1500n;
  const nonce = BigInt(Date.now()) * 1000n + BigInt(i);
  let caseKey, record, payer = asker;
  if (!viaConsumer) {
    caseKey = fc.casePda(asker.publicKey, nonce);
    record = fc.recordPda(asker.publicKey, nonce);
    const plen = B.escapedPrompt(caseKey, rec).length;
    await send([ix('create_record', { nonce, raw_len: raw.length, prompt_len: plen }, { payer: asker.publicKey, asker: asker.publicKey, config, record, system_program: SystemProgram.programId })], [asker]);
    for (const ch of chunks(raw, 800)) await send([ix('write_record', { nonce, offset: ch.offset, bytes: ch.bytes }, { asker: asker.publicKey, record })], [asker]);
    await prepare(record, nonce);
    await send([ix('ask', { nonce, bench_id: benchId, standard, answer_slots: answerSlots, review_slots: reviewSlots, callback: null }, { payer: asker.publicKey, asker: asker.publicKey, config, bench: fc.benchPda(benchId), review_bench: fc.benchPda(2), record, case: caseKey, finding: fc.findingPda(caseKey), review_fund: reviewFund, treasury, holder_token: null, slot_hashes: SYSVAR_SLOT_HASHES, system_program: SystemProgram.programId })], [asker], { cu: 1_400_000 });
  } else {
    // the example consumer: a bounty PDA is the asker; open_bounty makes the record, write fills it, ask CPIs into finding
    const id = nonce;
    const bounty = PublicKey.findProgramAddressSync([Buffer.from('bounty'), asker.publicKey.toBuffer(), u64(id)], CONSUMER)[0];
    record = fc.recordPda(bounty, id);
    caseKey = fc.casePda(bounty, id);
    const plen = B.escapedPrompt(caseKey, rec).length;
    const cix = (name, args, accounts) => { const { data, keys } = consumer.instruction(name, args, accounts); return new TransactionInstruction({ programId: CONSUMER, data: Buffer.from(data), keys: keys.map(k => ({ ...k, pubkey: pk(k.pubkey) })) }); };
    const base = { creator: asker.publicKey, bounty, config, record, finding_program: fc.program, system_program: SystemProgram.programId };
    await send([cix('open_bounty', { id, hunter: hunter.publicKey, pay_option: 0, lamports: 10_000_000n, raw_len: raw.length, prompt_len: plen }, base)], [asker]);
    for (const ch of chunks(raw, 800)) await send([cix('write', { offset: ch.offset, bytes: ch.bytes }, base)], [asker]);
    await prepare(record, id, { cix, base });
    await send([cix('ask', { bench_id: benchId, standard, answer_slots: answerSlots, review_slots: 0n, with_callback: false }, { ...base, bench: fc.benchPda(benchId), case: caseKey, finding: fc.findingPda(caseKey), review_fund: reviewFund, treasury, slot_hashes: SYSVAR_SLOT_HASHES })], [asker], { cu: 1_400_000 });
    cases.push({ consumer: { bounty, cix, base } });
  }
  const c = { i, caseKey, record, rec, nOptions: rec.options.length, standard, reviewSlots, payer, ...(viaConsumer ? cases.pop() : {}) };
  cases.push(c);
  say(`case ${i} asked ${caseKey.toBase58().slice(0, 8)}… (${rec.options.length} options, standard ${standard}, review ${reviewSlots}${viaConsumer ? ', via the consumer' : ''})`);
  return c;
}

async function assign(c, review = false) {
  const acc = { cranker: cranker.publicKey, config, case: c.caseKey, review: review ? fc.reviewPda(c.caseKey) : null, slot_hashes: SYSVAR_SLOT_HASHES };
  for (let t = 0; t < 40; t++) {
    try { return await send([ix('assign', {}, acc, [ro(roll0)])], [cranker]); } catch (e) { if (!/BadSlotHashes/.test(e.message)) throw e; await sleep(400); }
  }
  throw new Error('assign: slot hashes never ready');
}

/** one sealed seat: take_seat → gap → call (optionally a streamed call first, the drill) → batch on chain → post */
async function seat(c, code, { cheat = false } = {}) {
  const review = code >= 16;
  const acct = review ? await fc.readReview(fc.reviewPda(c.caseKey)) : await fc.readCase(c.caseKey);
  const s = acct.seats[review ? code - 16 : code];
  const clerk = clerks.find(k => k.publicKey.toBase58() === s.drawn[0]);
  if (!clerk) return { code, skipped: 'nobody drawn' };
  const t = T.find(x => tKey(x).toBase58() === s.template);
  const secret = crypto.randomBytes(32);
  const salt = B.salt(Buffer.from(B.b58decode(lab.domain)), fc.program, c.caseKey, code, clerk.publicKey, secret);
  const take = fc.pda('take', c.caseKey, Buffer.from([code]), clerk.publicKey);
  await send([ix('take_seat', { seat: code, salt_hash: B.saltHash(salt) }, { key: clerk.publicKey, config, case: c.caseKey, review: review ? fc.reviewPda(c.caseKey) : null, clerk: fc.clerkPda(clerk.publicKey), take, system_program: SystemProgram.programId }, [ro(roll0)])], [clerk]);
  const takeSlot = Number((await fc.decoded('Take', take)).slot);
  // the gateway's slot reading must pass take + gap (it may lag by up to ~20 s on a fresh reading)
  for (;;) { const h = await fetch(`${NOTARY_URL}/healthz`).then(r => r.json()).catch(() => null); if (h && Number(h.clock?.slot ?? h.slot) >= takeSlot + 4) break; await sleep(500); }
  const promptText = B.prompt(c.caseKey, c.rec);
  const call = async stream => {
    const body = requestBody(t, promptText);
    if (stream) body.stream = true;
    const url = NOTARY_URL + t.route + (t.query ? `?${t.query}` : '');
    const r = await vault.use(t.provider, k => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'apostille-salt': Buffer.from(salt).toString('hex'), ...authHeaders(t, k), ...(t.headers || {}) }, body: jcs(body), signal: AbortSignal.timeout(120_000) }));
    const bytes = Buffer.from(await r.arrayBuffer());
    return { status: r.status, bytes, id: r.headers.get('apostille-id'), sealed: r.headers.get('apostille-sealed') };
  };
  let streamedId = null;
  if (cheat) { const st = await call(true); streamedId = st.id; say(`  drill: streamed call sealed (${st.status}) under the seat's commit`); await sleep(1500); }
  const r = await call(false);
  if (r.status !== 200 || !r.id) throw new Error(`notary ${r.status}`);
  const canon = canonicalResponse(r.status, r.bytes);
  const ans = B.readAnswer(canon, t, c.nOptions);
  if (ans.error) throw new Error(`unreadable answer (${ans.error}): the seat stays empty, never a second call`);
  ans.letter = B.LETTERS[ans.option];
  const { view, batchLog } = await waitPosted({ base: NOTARY_URL, id: r.id, ap, notaryKey: lab.notary });
  const payload = encodePayload({ receipt: Buffer.from(view.receipt_hex, 'hex'), proof: view.proof.path.map(h => Buffer.from(h, 'hex')), response: canon });
  // FF-23 post gap after the call's after_slot
  await waitSlot(Number(view.receipt?.after_slot ?? 0) + 6);
  const buffer = fc.answerPda(c.caseKey, code, clerk.publicKey);
  const acc = { key: clerk.publicKey, owner: clerk.publicKey, config, case: c.caseKey, review: review ? fc.reviewPda(c.caseKey) : null, record: c.record, template: tKey(t), clerk: fc.clerkPda(clerk.publicKey), take, buffer, apostille_program: ap.program, apostille_config: ap.configPda, notary: ap.notaryPda(lab.notary), batch_log: batchLog, epoch: null, event_authority: eventAuthority, program: fc.program, system_program: SystemProgram.programId };
  await send([ix('open_answer', { seat: code, len: payload.length }, acc)], [clerk]);
  for (const ch of chunks(payload)) await send([ix('write_answer', { seat: code, offset: ch.offset, bytes: ch.bytes }, acc)], [clerk]);
  await send([ix('post_sealed_answer', { seat: code, secret }, acc)], [clerk], { cu: 1_400_000 });
  return { code, clerk: clerk.publicKey.toBase58(), letter: ans.letter, streamedId };
}

async function tally(c) {
  const payer = pk((await fc.readCase(c.caseKey)).payer);
  await send([ix('tally', {}, { cranker: cranker.publicKey, config, case: c.caseKey, finding: fc.findingPda(c.caseKey), payer })], [cranker]);
}

/* ---------- 3. the hunter, proving on chain ---------- */
const { prover } = await import(path.join(repo, 'watch/lib/prove.mjs'));
const P = await prover({ rpcUrl: RPC, findingIdl: idl, apostilleIdl: JSON.parse(fs.readFileSync(path.join(run, 'apostille.json'), 'utf8')) });
const proveFound = f => P.prove(f, hunter);

async function runHunter(indexerState) {
  const rpc = new Rpc(RPC);
  const store = path.join(run, 'data', 'log');
  const logDir = fs.existsSync(store) ? store : path.join(run, 'data');
  const index = new ReceiptIndex({ store: logDir });
  const reader = new ApostilleReader({ rpc, idl: JSON.parse(fs.readFileSync(path.join(run, 'apostille.json'), 'utf8')) });
  await reader.refresh(lab.notary);
  await index.update([lab.notary]);
  return { r: await hunt({ state: indexerState, index, apostille: reader, store: index.store, revealMargin: 2 }), receipts: index.data.count, logDir }; // the quick build's EVIDENCE_GAP
}

/* ---------- main ---------- */
const report = { seed: SEED, cases: [], started: new Date().toISOString() };
const VERIFY_ONLY = argv.includes('--verify-only'); // re-run the indexer and the hunter on what is already on chain
if (!VERIFY_ONLY) await governance();
const asked = [];
for (let i = 0; i < (VERIFY_ONLY ? 0 : N); i++) asked.push(await askCase(i, { viaConsumer: i === N - 1 }));
for (const c of asked) await assign(c);
await sleep(1000);
const drillCase = asked[0];
if (VERIFY_ONLY) say('verify only: no new cases');
const results = [];
for (const c of asked) {
  const acct = await fc.readCase(c.caseKey);
  const jobs = acct.seats.map((_, code) => {
    const cheat = c === drillCase && code === 0;
    if (!cheat && rnd.chance(0.15)) return Promise.resolve({ code, skipped: 'left empty' });
    return seat(c, code, { cheat }).catch(e => ({ code, error: String(e.message).slice(0, 300) }));
  });
  const rs = await Promise.all(jobs);
  results.push({ case: c.caseKey.toBase58(), seats: rs });
  say(`case ${c.i}: ${rs.map(x => x.letter ?? (x.skipped ? '-' : 'x')).join(' ')}`);
  for (const x of rs) if (x.error) say(`  seat ${x.code}: ${x.error}`);
}
// tally: cases with every seat answered at once; the rest after their window
for (const c of asked) {
  for (let t = 0; ; t++) {
    try { await tally(c); break; } catch (e) { if (!/WindowOpen/.test(e.message) || t > 600) throw e; await sleep(1000); }
  }
}
say('all tallied');
// one review to the Full Court, on a provisional finding
const rc = asked.find(c => c.reviewSlots > 0n && c !== drillCase) ?? asked.find(c => c.reviewSlots > 0n);
if (rc) {
  const cs = await fc.readCase(rc.caseKey);
  await send([ix('request_review', {}, { reviewer: reviewer.publicKey, config, case: rc.caseKey, finding: fc.findingPda(rc.caseKey), court_bench: fc.benchPda(cs.review_bench), review: fc.reviewPda(rc.caseKey), slot_hashes: SYSVAR_SLOT_HASHES, system_program: SystemProgram.programId })], [reviewer], { cu: 1_400_000 });
  await assign(rc, true);
  const rv = await fc.readReview(fc.reviewPda(rc.caseKey));
  const rs = await Promise.all(rv.seats.map((_, i) => seat(rc, 16 + i).catch(e => ({ code: 16 + i, error: String(e.message).slice(0, 300) }))));
  say(`review: ${rs.map(x => x.letter ?? 'x').join(' ')}`);
  const voters = (await fc.readCase(rc.caseKey)).seats.filter(x => x.status === 1 || x.status === 2).map(x => rw(fc.clerkPda(x.clerk)));
  for (;;) { try { await send([ix('tally_review', {}, { cranker: cranker.publicKey, config, case: rc.caseKey, finding: fc.findingPda(rc.caseKey), review: fc.reviewPda(rc.caseKey), review_fund: reviewFund, reviewer: reviewer.publicKey }, voters)], [cranker]); break; } catch (e) { if (!/WindowOpen/.test(e.message)) throw e; await sleep(1000); } }
  report.review = { case: rc.caseKey.toBase58(), seats: rs };
}
// the consumer settles its bounty on the final finding (cite by CPI)
const cc = asked.find(c => c.consumer);
if (cc) {
  const f = await fc.decoded('Finding', fc.findingPda(cc.caseKey));
  try {
    await send([cc.consumer.cix('settle', {}, { bounty: cc.consumer.bounty, creator: asker.publicKey, hunter: hunter.publicKey, finding: fc.findingPda(cc.caseKey), config, instructions: SYSVAR_INSTRUCTIONS, finding_program: fc.program })], [asker]);
    report.consumer = { case: cc.caseKey.toBase58(), status: f.status, settled: true };
  } catch (e) { report.consumer = { case: cc.caseKey.toBase58(), status: f.status, settled: false, error: String(e.message).slice(0, 200) }; }
  say(`consumer: ${JSON.stringify(report.consumer)}`);
}

// the indexer, then the hunter on its state, then the indexer again
const stateFile = path.join(run, 'indexer', 'state.json');
fs.rmSync(path.dirname(stateFile), { recursive: true, force: true });
const coder = new IdlCoder(idl);
const ixr = new Indexer({ rpc: new Rpc(RPC), coder, programId: fc.program.toBase58(), stateFile, pageLimit: 50 });
await ixr.poll();
await waitSlot((await slot()) + 2);
const h = await runHunter(ixr.state);
say(`hunter: ${h.receipts} receipts in ${path.relative(run, h.logDir)}, found ${h.r.found.length} (${h.r.found.map(f => f.kind).join(', ')}), redraws ${h.r.redraws.length}, pending ${h.r.pending.length}`);
report.hunter = { receipts: h.receipts, found: h.r.found.map(f => ({ id: f.id, kind: f.kind, other: f.other })), redraws: h.r.redraws.length, pending: h.r.pending, skipped: h.r.skipped.slice(0, 20) };
for (const f of h.r.found) {
  try { const sig = await proveFound(f); report.hunter.proven = [...(report.hunter.proven || []), { id: f.id, sig }]; say(`proven on chain: ${f.id}`); }
  catch (e) { report.hunter.prove_errors = [...(report.hunter.prove_errors || []), { id: f.id, error: String(e.message).slice(0, 300) }]; say(`prove ${f.id} failed: ${e.message.slice(0, 200)}`); }
}
await ixr.poll();
await ixr.refresh({ all: true });
ixr.save();
const st = ixr.state;
// the case pages: every sealed seat of this run shows the model's reasons, decoded from the posted bytes and checked against reasons_hash
let sealedSeats = 0, withReasons = 0;
for (const c of asked) {
  const v = V.caseView(st, c.caseKey.toBase58(), answersOf(path.join(path.dirname(stateFile), 'answers'), c.caseKey.toBase58()));
  for (const x of [...v.seats, ...(v.review?.seats || [])]) if (x.status === 'sealed') { sealedSeats++; if (x.reasons) withReasons++; }
}
report.reasons = { sealed_seats: sealedSeats, with_reasons: withReasons };
say(`case pages: ${withReasons}/${sealedSeats} sealed seats show their reasons`);
// A2-13: the registry the wind-down uses: every account the program created, from events and instruction data, checked by address
const reg = V.accounts(st);
const regInfos = [];
for (let i = 0; i < reg.length; i += 100) regInfos.push(...(await conn.getMultipleAccountsInfo(reg.slice(i, i + 100).map(r => pk(r.address)), 'confirmed')));
const regCount = {}; let regMissing = 0;
reg.forEach((r, i) => { const live = !!regInfos[i] && regInfos[i].owner.equals(fc.program); regCount[r.kind] = regCount[r.kind] || { listed: 0, live: 0 }; regCount[r.kind].listed++; if (live) regCount[r.kind].live++; else if (['config', 'review_fund', 'treasury', 'clerk', 'bench', 'template', 'roll', 'finding'].includes(r.kind)) regMissing++; });
report.registry = regCount;
say(`registry: ${Object.entries(regCount).map(([k, v]) => `${k} ${v.live}/${v.listed}`).join(', ')}`);
report.indexer = { chain_match: st.chain_match, mismatches: st.mismatches, compared: st.compared, stats: ixr.stats(), events: st.n, cases: Object.keys(st.cases).length };
report.census = census(st);
report.seats = results;
report.finished = new Date().toISOString();
fs.writeFileSync(path.join(run, 'e2e-report.json'), JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v), 1));
say(`indexer: chain_match ${st.chain_match}, ${st.n} events, ${Object.keys(st.cases).length} cases, compared ${JSON.stringify(st.compared)}`);
if (!st.chain_match) say(`mismatches: ${JSON.stringify(st.mismatches.slice(0, 5))}`);
const ok = st.chain_match && (report.hunter.proven?.length || 0) >= 1 && st.counters.cheats >= 1 && (VERIFY_ONLY || (sealedSeats > 0 && withReasons === sealedSeats)) && regMissing === 0;
say(ok ? 'E2E PASS' : 'E2E FAIL');
process.exit(ok ? 0 : 1);
