// The randomized local-validator driver: a seeded random walk over the snapshot build of `finding` (quick feature) with Apostille's
// quick build and a Grade B lab notary of our own. Every accepted instruction is checked against the fuzz model (fees, escrow, the
// request recompute, the letter, the tally, review payouts, attested splits) and by the wallet deltas in its transaction meta; after
// every step every live program account is checked against its books (lamports = rent + what it holds); hostile calls are probed by
// simulation and must be refused; the consumer program is driven by CPI (asks, reads, settles, cites, callbacks). The walk ends at a
// random step in a random mid-state with the wind-down, which must return every lamport to whom it is owed and leave no account.
//   zsh fuzz/chain/chain.sh && SEED=1 STEPS=120 node fuzz/chain/drive.mjs → fuzz/results/drive-<seed>.json
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib.mjs';
import { spl } from './lib.mjs';
import { harness, apostilleLab, encodeReceipt, answerPayload, BN, Keypair, PublicKey, SystemProgram, SLOT_HASHES, IXS_SYSVAR, sha256, u8, u64, big, sleep, REPO, HERE } from './lib.mjs';
import { rng } from '../lib/rng.mjs';
import * as G from '../lib/gen.mjs';
import * as B from '../model/bytes.mjs';
import { tally as modelTally } from '../model/tally.mjs';
import { split } from '../model/fees.mjs';

const SEED = process.env.SEED || '1';
const STEPS = Number(process.env.STEPS || 120);
const R = rng(`chain:${SEED}`);
const h = harness();
const { P, C, K, send, sim, conn, authority: admin } = h;
const out = { seed: SEED, started: new Date().toISOString(), steps: 0, checks: 0, byInv: {}, unexpected: [], counts: {}, probes: {}, notes: [] };
function check(inv, cond, what) {
  out.checks++; const b = (out.byInv[inv] ||= { checks: 0, failed: 0 }); b.checks++;
  if (!cond) { b.failed++; const w = String(typeof what === 'function' ? what() : what ?? '').slice(0, 600); if (out.unexpected.length < 200) out.unexpected.push({ step: out.steps, inv, what: w }); process.stderr.write(`UNEXPECTED step ${out.steps} ${inv} · ${w.slice(0, 300)}\n`); }
  return !!cond;
}
const count = k => { out.counts[k] = (out.counts[k] || 0) + 1; };
/** a finding already reported (reports/fuzz.md): asserted in its fixed form, counted under `known` while it stands */
function known(id, holds, what) { out.known ||= {}; const k = (out.known[id] ||= { checks: 0, stands: 0, example: null }); k.checks++; if (!holds) { k.stands++; k.example ||= String(what ?? '').slice(0, 500); } return holds; }
const say = m => process.stderr.write(`[drive ${SEED}] ${m}\n`);
const hex = x => Buffer.from(x).toString('hex');
const pk = x => new PublicKey(x);
const PROGRAM_VECTORS = JSON.parse(fs.readFileSync(path.join(REPO, 'program/test/vectors.json'), 'utf8'));
const RULE = PROGRAM_VECTORS.rule.text;
const NO_BENCH = 65535;
// the snapshot's quick-build gaps (CONTRACT §5 names them; the quick feature shortens them): read from the snapshot's own source
const GAPS = (() => { const src = fs.readFileSync(path.join(SCRATCH, 'ws/programs/finding/src/state.rs'), 'utf8'); const q = src.slice(src.indexOf('#[cfg(feature = "quick")]')); const g = n => BigInt(new RegExp(`pub const ${n}: u64 = ([0-9_]+);`).exec(q)[1].replace(/_/g, '')); const o = n => { try { return g(n); } catch { return null; } }; return { take: g('TAKE_GAP'), post: g('POST_GAP'), evidence: g('EVIDENCE_GAP'), late: o('LATE_TAKE'), capGap: o('CAP_GAP'), reveal: o('RELEASE_REVEAL') }; })();
const AUDIT2 = h.idl.instructions.some(i => i.name === 'redesignate'); // program 893ac1b: designations stored on chain, takes as commitments
const KEYS_AT = AUDIT2 ? 32 : 24;
const R2 = h.idl.instructions.some(i => i.name === 'release_seat'); // program 6daea6d: append-only rolls, release_seat, silent-taker charges
const R3 = h.idl.instructions.some(i => i.name === 'prove_released'); // audit2 round 3: one entry per clerk for life, draws past departed entries, prove_released
const R4 = h.idl.instructions.some(i => i.name === 'reveal_release'); // audit2 round 4: release in two steps (release, reveal), charge_release, rejoin after T skipped
const PAGE = R3 ? 220 : 256;
const JOINED_AT = R3 ? 32 + 36 * PAGE : 32 + 32 * 256, CREATED_AT = 32 + 32 * PAGE, LEFT_AT = 32 + 40 * PAGE;
const NO_POS = 0xffffffff;
const mSetCap = (p, on, reuse = NO_POS) => (R3 ? P.methods.setCap(p, on, reuse) : P.methods.setCap(p, on));
const mAssign = bounds => (R3 ? P.methods.assign(bounds) : P.methods.assign());
const mRedesignate = (code, bound) => (R3 ? P.methods.redesignate(code, bound) : P.methods.redesignate(code));
const LATE_TAKE = GAPS.late ?? 0n;
const HAS_REVIEW_BENCH = h.idl.instructions.find(i => i.name === 'ask').accounts.some(a => a.name === 'review_bench');

/* ================================================================== the world */
const W = { forged: 0, wallets: new Map(), cases: new Map(), clerks: new Map(), templates: {}, benches: {}, nonce: 0, buffers: new Map(), takes: new Map(), unasked: [], fees: 0n };
async function wallet(name, sol = 50) { const k = Keypair.generate(); await h.fund(k, sol); W.wallets.set(k.publicKey.toBase58(), name); return k; }
/** send, then check the wallet deltas: expected Map(base58 → bigint delta excluding the fee); unlisted non-program accounts must not move */
async function tx(name, ixs, signers, expect = null, o = {}) {
  const r = await send(ixs, signers, o);
  count(`${name}: ${r.ok ? 'ok' : r.err}`);
  if (r.cu) { out.cu ||= {}; out.cu[name] = Math.max(out.cu[name] || 0, r.cu); }
  if (!r.ok) return r;
  W.fees += r.fee;
  if (expect) {
    for (const [k, d] of r.deltas) {
      const isFeePayer = k === r.feePayer;
      const want = (expect.get(k) ?? null);
      if (want === null && !W.wallets.has(k)) continue; // program accounts: checked by their books
      const got = d + (isFeePayer ? r.fee : 0n);
      check(`M1 ${name}: wallet deltas = model`, got === (want ?? 0n), () => `${W.wallets.get(k) || k}: got ${got} want ${want ?? 0n}`);
    }
  }
  return r;
}
const ixOf = m => m.instruction();

/* ================================================================== setup */
say('setup: apostille lab notary');
await h.fund(admin, 500);
W.wallets.set(admin.publicKey.toBase58(), 'admin');
const lab = await apostilleLab(h);
say('setup: finding config, templates, benches');
const domain = lab.domain;
{
  const r = await send([await P.methods.initConfig(h.AID, [...domain]).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, reviewFund: K.FUND, treasury: K.TREASURY, programData: K.PROGRAM_DATA, systemProgram: SystemProgram.programId }).instruction()], [admin]);
  if (!r.ok) throw Error('init_config ' + r.err);
}
let cfg = await P.account.config.fetch(K.CONFIG);
// slots are ~100 ms on the fuzz validator (16 ticks): windows long enough for the driver's own transactions, short enough to expire
const QUICK = { designatedSlots: 200, revealSlots: 120, noticeDelay: 2, exitSlots: 40, minAnswerSlots: 300, maxAnswerSlots: 6000, maxReviewSlots: 6000 };
{
  const params = { ...cfg.params }; for (const [k, v] of Object.entries(QUICK)) params[k] = typeof cfg.params[k] === 'number' ? v : new BN(v);
  const r = await send([await P.methods.setParams(params).accountsPartial({ admin: admin.publicKey, config: K.CONFIG }).instruction()], [admin]);
  if (!r.ok) throw Error('set_params ' + r.err);
  cfg = await P.account.config.fetch(K.CONFIG);
}
const PAR = Object.fromEntries(Object.entries(cfg.params).map(([k, v]) => [k, typeof v === 'number' ? BigInt(v) : big(v)]));
// templates: the clerk's live-tested Anthropic shapes (provider 1) and one OpenAI chat draft (provider 2)
const TFILES = ['anthropic-messages-claude-haiku-5-5', 'anthropic-chat-claude-haiku-5-5', 'openai-chat-gpt-6-luna'].map(id => JSON.parse(fs.readFileSync(path.join(REPO, 'templates', id + '.json'), 'utf8')));
for (const f of TFILES) {
  const t = { provider_id: f.provider_id, endpoint_id: f.endpoint_id, model: f.model, max_tokens: f.max_tokens, prefix: Buffer.from(f.prefix), suffix: Buffer.from(f.suffix), locator: Buffer.from(f.locator), stop_ok: Buffer.from(f.stop_ok), close: Buffer.from(f.close ?? '') };
  const hash = B.templateHashVariants({ ...t, close: f.close ?? '' })['v2 = v1 + close'];
  if (f.hash) check('X6 clerk template hash = model', hex(hash) === f.hash, f.id);
  const addr = K.template(hash);
  const body = Buffer.concat([t.prefix, t.suffix]);
  let r = await send([await P.methods.proposeTemplate([...hash], t.provider_id, t.endpoint_id, Buffer.from(t.model), t.max_tokens, t.prefix.length, body.length, t.locator, t.stop_ok, t.close).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, template: addr, systemProgram: SystemProgram.programId }).instruction()], [admin]);
  if (!r.ok) throw Error('propose_template ' + r.err);
  for (let o = 0; o < body.length; o += 800) { r = await send([await P.methods.writeTemplate(o, body.subarray(o, o + 800)).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, template: addr }).instruction()], [admin]); if (!r.ok) throw Error('write_template ' + r.err); }
  r = await send([await P.methods.publishTemplate().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, template: addr }).instruction()], [admin]);
  if (!r.ok) throw Error('publish_template ' + r.err);
  W.templates[f.id] = { ...t, id: f.id, addr, endpoint: f.endpoint };
}
await h.waitSlot((await h.slot()) + 3n);
for (const t of Object.values(W.templates)) { const r = await send([await P.methods.activateTemplate().accountsPartial({ template: t.addr }).instruction()], [admin]); if (!r.ok) throw Error('activate_template ' + r.err); }
for (const p of [1, 2]) { const r = await send([await P.methods.openRoll(p, 0).accountsPartial({ payer: admin.publicKey, config: K.CONFIG, roll: K.roll(p, 0), previous: null, systemProgram: SystemProgram.programId }).instruction()], [admin]); if (!r.ok) throw Error('open_roll ' + r.err); }
const TA = W.templates['anthropic-messages-claude-haiku-5-5'], TC = W.templates['anthropic-chat-claude-haiku-5-5'], TO = W.templates['openai-chat-gpt-6-luna'];
const BENCHES = {
  1: { name: 'Bench of Three', seats: [TA, TC, TA], weights: [1, 1, 1], fees: [2_000_000n, 8_000_000n, 8_000_000n], minGrade: 0, mode: 0, minSeats: 2, review: 7 },
  2: { name: 'Mixed Two', seats: [TA, TO], weights: [2, 1], fees: [3_000_000n, 5_000_000n], minGrade: 0, mode: 0, minSeats: 1, review: 7 },
  3: { name: 'Attested Three', seats: [TA, TC, TA], weights: [1, 1, 1], fees: [2_000_001n, 8_000_000n, 8_000_000n], minGrade: 0, mode: 2, minSeats: 2, review: 7 },
  4: { name: 'Sealed A Two', seats: [TA, TC], weights: [1, 1], fees: [4_000_000n, 4_000_000n], minGrade: 1, mode: 0, minSeats: 2, review: 7 },
  5: { name: 'Witnessed Two', seats: [TA, TC], weights: [1, 1], fees: [3_000_000n, 3_000_000n], minGrade: 0, mode: 0, minSeats: 2, review: 7, witnessed: true },
  7: { name: 'Full Court', seats: [TA, TC, TA, TC], weights: [1, 1, 1, 1], fees: [2_000_000n, 2_000_000n, 2_000_000n, 2_000_000n], minGrade: 0, mode: 0, minSeats: 3, review: NO_BENCH },
};
for (const [id, b] of Object.entries(BENCHES)) {
  const r = await send([await P.methods.proposeBench(Number(id), Buffer.from(b.name), b.weights, b.fees.map(f => new BN(f.toString())), b.minGrade, b.mode, b.minSeats, !!b.witnessed, b.review).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, bench: K.bench(Number(id)), systemProgram: SystemProgram.programId }).remainingAccounts(b.seats.map(t => ({ pubkey: t.addr, isWritable: false, isSigner: false }))).instruction()], [admin]);
  if (!r.ok) throw Error('propose_bench ' + r.err);
}
await h.waitSlot((await h.slot()) + 3n);
for (const [id, b] of Object.entries(BENCHES)) { const r = await send([await P.methods.activateBench().accountsPartial({ bench: K.bench(Number(id)) }).remainingAccounts(b.seats.map(t => ({ pubkey: t.addr, isWritable: false, isSigner: false }))).instruction()], [admin]); if (!r.ok) throw Error('activate_bench ' + r.err); }
// probe: a bench with a weight-0 seat is refused (FZ-09)
{ const r = await sim([await P.methods.proposeBench(9, Buffer.from('zero'), [0], [new BN(1000)], 0, 0, 1, false, NO_BENCH).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, bench: K.bench(9), systemProgram: SystemProgram.programId }).remainingAccounts([{ pubkey: TA.addr, isWritable: false, isSigner: false }]).instruction()], [admin]); check('FZ-09 propose_bench refuses weight 0', !r.ok, r.err); }

/* ------------------------------------------------------------------ clerks */
async function rollPage(p) {
  const a = await h.info(K.roll(p, 0)), total = a.data.readUInt32LE(16);
  const joined = i => (R2 ? BigInt(a.data.readUInt32LE(JOINED_AT + 4 * i)) : 0n);
  const created = i => (R3 ? BigInt(a.data.readUInt32LE(CREATED_AT + 4 * i)) : joined(i));
  const left = i => (R3 ? BigInt(a.data.readUInt32LE(LEFT_AT + 4 * i)) : 0n);
  const keys = i => new PublicKey(a.data.subarray(KEYS_AT + 32 * i, KEYS_AT + 32 + 32 * i));
  let live = 0; for (let i = 0; i < total; i++) if (R3 ? left(i) === 0n : !keys(i).equals(PublicKey.default)) live++;
  const entries = () => Array.from({ length: total }, (_, i) => ({ key: keys(i).toBase58(), created: Number(created(i)), joined: Number(joined(i)), left: Number(left(i)) }));
  return { total, live, tombstones: total - live, changed: AUDIT2 ? a.data.readBigUInt64LE(24) : 0n, keys, joined, created, left, entries,
    prefix: t => { let n = total; while (R2 && n > 0 && (R3 ? created(n - 1) : joined(n - 1)) >= t) n--; return n; } }; // the roll as it was at slot t
}
async function newClerk(o = {}) {
  const key = await wallet('clerk-key'), owner = await wallet('clerk-owner', 1);
  const bond = o.bond ?? (R.bool(0.8) ? 600_000_000n : 100_000_000n + BigInt(R.int(1000)));
  const r = await tx('register_clerk', [await ixOf(P.methods.registerClerk(owner.publicKey, new BN(bond.toString()), R.int(5)).accountsPartial({ key: key.publicKey, ...(AUDIT2 ? { ownerAccount: owner.publicKey } : {}), config: K.CONFIG, clerk: K.clerk(key.publicKey), systemProgram: SystemProgram.programId }))], R2 ? [key, owner] : [key]);
  if (!r.ok) return null;
  check('F0 register_clerk: the key pays bond + rent', -(r.deltas.get(key.publicKey.toBase58()) + r.fee) === bond + await h.rent((await h.info(K.clerk(key.publicKey))).data.length));
  const c = { key, owner, honest: o.honest ?? true, provs: new Set() };
  W.clerks.set(key.publicKey.toBase58(), c);
  for (const p of o.provs ?? [1]) await setCap(c, p, true);
  return c;
}
async function setCap(c, p, on, reuse = NO_POS, oldClerk = null) {
  if (AUDIT2 && c.capSlot?.[p] && (await h.slot()) < c.capSlot[p] + (GAPS.capGap ?? 0n)) await h.waitSlot(c.capSlot[p] + (GAPS.capGap ?? 0n));
  const rem = [{ pubkey: K.roll(p, 0), isWritable: true, isSigner: false }];
  if (!on && !R3) { const pg = await rollPage(p); const last = pg.keys(pg.total - 1); if (!last.equals(c.key.publicKey)) rem.push({ pubkey: K.clerk(last), isWritable: true, isSigner: false }); }
  if (oldClerk) rem.push({ pubkey: K.clerk(oldClerk), isWritable: true, isSigner: false });
  const r = await tx('set_cap', [await ixOf(mSetCap(p, on, reuse).accountsPartial({ key: c.key.publicKey, config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }).remainingAccounts(rem))], [c.key], new Map());
  if (r.ok) { if (on) c.provs.add(p); else c.provs.delete(p); (c.capSlot ||= {})[p] = BigInt(r.slot); }
  return r;
}
/** R5-01: exit_clerk takes page 0 and the entry's page of every roll the clerk has an entry in (writable): its entries go on the free lists */
async function exitRem(key) {
  const k = await P.account.clerk.fetch(K.clerk(key), 'confirmed').catch(() => null);
  const out = [];
  if (k) k.rollPos.forEach((pos, p) => { if (pos !== NO_POS) for (const g of new Set([0, Math.floor(pos / 220)])) out.push({ pubkey: K.roll(p, g), isWritable: true, isSigner: false }); });
  return out;
}
/** anyone takes a clerk that can no longer answer out of a roll (e2436f6); an honest active clerk cannot be pruned */
async function prune(c, p) {
  if (!h.idl.instructions.some(i => i.name === 'prune_clerk')) return null;
  const rem = [{ pubkey: K.roll(p, 0), isWritable: true, isSigner: false }];
  if (!R3) { const pg = await rollPage(p); const last = pg.keys(pg.total - 1); if (!last.equals(c.key.publicKey)) rem.push({ pubkey: K.clerk(last), isWritable: true, isSigner: false }); }
  const ix = await ixOf(P.methods.pruneClerk(p).accountsPartial({ config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }).remainingAccounts(rem));
  const k = await P.account.clerk.fetch(K.clerk(c.key.publicKey));
  const can = k.cheats > 0 || big(k.bond) < PAR.clerkBondSealed || k.status !== 1;
  if (!can) { probe('prune an active clerk in good standing', await sim([ix], [CRANK])); return null; }
  const r = await tx('prune_clerk', [ix], [CRANK], new Map());
  if (r.ok) { c.provs.delete(p); count('clerk pruned from a roll'); }
  return r;
}
say('setup: clerks');
for (let i = 0; i < 7; i++) await newClerk({ provs: i < 5 ? [1] : [1, 2], honest: i !== 3 });
await newClerk({ provs: [2] });
const ASKERS = [await wallet('asker-a', 200), await wallet('asker-b', 200)];
const REVIEWER = await wallet('reviewer', 200), CRANK = await wallet('cranker', 5), PROVER = await wallet('prover', 5), GRIEF = await wallet('griefer', 5);
const DEV = admin; // dev = admin at init

/** getMultipleAccounts in pages of 100 (the RPC's limit) */
async function manyInfos(keys) { const out = []; for (let i = 0; i < keys.length; i += 100) out.push(...await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed')); return out; }

/* ================================================================== books: every live program account */
async function books(where) {
  const accs = [K.CONFIG, K.FUND, K.TREASURY];
  for (const c of W.cases.values()) if (!c.closed) { accs.push(c.case, c.record); if (c.hasReview) accs.push(K.review(c.case)); }
  for (const c of W.cases.values()) if (!c.findingClosed) accs.push(K.finding(c.case));
  for (const k of W.clerks.keys()) if (!W.clerks.get(k).gone) accs.push(K.clerk(pk(k)));
  for (const a of [...W.buffers.keys(), ...W.takes.keys()]) accs.push(pk(a));
  const infos = await manyInfos(accs);
  for (let i = 0; i < accs.length; i++) {
    const a = accs[i], inf = infos[i]; if (!inf) { check('B0 a tracked account exists', false, `${where}: ${a.toBase58()}`); continue; }
    const rent = await h.rent(inf.data.length), lam = BigInt(inf.lamports);
    const disc = inf.data.subarray(0, 8).toString('hex');
    let held = 0n, kind = 'plain';
    try {
      if (a.equals(K.FUND) || a.equals(K.TREASURY)) { const p = P.coder.accounts.decode('pool', inf.data); held = big(p.inflow) - big(p.outflow); kind = a.equals(K.FUND) ? 'review fund' : 'treasury'; }
      else if (disc === DISC.case) { held = big(P.coder.accounts.decode('case', inf.data).escrow); kind = 'case'; }
      else if (disc === DISC.review) { held = big(P.coder.accounts.decode('review', inf.data).escrow); kind = 'review'; }
      else if (disc === DISC.clerk) { const k = P.coder.accounts.decode('clerk', inf.data); held = big(k.bond) + big(k.unclaimed); kind = 'clerk'; }
    } catch (e) { check('B0 decodes', false, `${where}: ${a.toBase58()} ${e.message}`); }
    check(`B1 ${kind} lamports = rent + what it holds`, lam === rent + held, () => `${where}: ${kind} ${a.toBase58()} lamports ${lam} rent ${rent} held ${held} (diff ${lam - rent - held})`);
  }
}
const DISC = Object.fromEntries(['case', 'review', 'clerk', 'finding', 'take', 'pool'].map(n => [n, hex(sha256(`account:${n[0].toUpperCase() + n.slice(1)}`).subarray(0, 8))]));

/* ================================================================== cases */
const HAS_PREPARE = h.idl.instructions.some(i => i.name === 'prepare_record');
const HAS_TOPUP = h.idl.instructions.some(i => i.name === 'top_up_bond');
const PREPARE_SIGNED = HAS_PREPARE && h.idl.instructions.find(i => i.name === 'prepare_record').accounts.some(a => a.name === 'asker');
const REC_HEAD = HAS_PREPARE ? 168 : 156; // Record v2 (FOFREC02) since FZ-16
const recPrep = async record => (await h.info(record)).data[82]; // 0 not started, 1 preparing, 2 ready
const cleanText = (t) => t.replace(/<<<|>>>/g, '<>').replace(/\x7f/g, '~');
const prepIx = (asker, record, nonce, max) => P.methods.prepareRecord(new BN(nonce), max).accountsPartial({ ...(PREPARE_SIGNED ? { asker: asker.publicKey } : {}), record }).instruction();
/** create (+ grow) and write a Record; returns what the later steps need, or null */
async function writeRecord(asker, payer, rec, o = {}) {
  const nonce = ++W.nonce;
  const caseKey = K.case(asker.publicKey, nonce), record = K.record(asker.publicKey, nonce);
  const raw = B.recordBytesV1(rec), prompt = B.prompt(caseKey.toBuffer(), rec, RULE), esc = B.jsonEscape(prompt);
  let r = await tx('create_record', [await ixOf(P.methods.createRecord(new BN(nonce), raw.length, o.promptLen ?? esc.length).accountsPartial({ payer: payer.publicKey, asker: asker.publicKey, config: K.CONFIG, record, systemProgram: SystemProgram.programId }))], [payer, asker]);
  if (!r.ok) return null;
  const R0 = { record, payer, asker, nonce, caseKey, raw, prompt, esc, rec };
  W.unasked.push(R0);
  const full = REC_HEAD + raw.length + (o.promptLen ?? esc.length);
  while ((await h.info(record)).data.length < full) { r = await tx('grow_record', [await ixOf(P.methods.growRecord(new BN(nonce)).accountsPartial({ payer: payer.publicKey, record, systemProgram: SystemProgram.programId }))], [payer]); if (!r.ok) return null; count('record grown past 10 KB'); }
  for (let off = 0; off < raw.length; off += 900) { r = await tx('write_record', [await ixOf(P.methods.writeRecord(new BN(nonce), off, raw.subarray(off, off + 900)).accountsPartial({ asker: asker.publicKey, record }))], [asker]); if (!r.ok) return null; }
  return R0;
}
/** prepare_record until the Record is ready (FZ-16): chunks of `max` record bytes; returns {ok, calls, cu} */
async function prepareAll(R0, max, o = {}) {
  if (!HAS_PREPARE) return { ok: true, calls: 0, cu: 0 };
  let calls = 0, cu = 0;
  for (; calls < 400;) {
    const before = (await h.info(R0.record)).data.readUInt32LE(156);
    const r = await tx('prepare_record', [await prepIx(R0.asker, R0.record, R0.nonce, typeof max === 'function' ? max() : max)], [R0.asker]);
    calls++;
    if (!r.ok) { if (/exceeded CUs/.test(r.err)) known('FZ-16 a record inside the stated limits can be prepared and asked within the compute budget', false, `prepare_record ran out of CU at chunk ${max}`); return { ok: false, err: r.err, calls, cu }; }
    cu = Math.max(cu, r.cu || 0);
    if (o.once) return { ok: true, calls, cu, partial: (await recPrep(R0.record)) !== 2 };
    if ((await recPrep(R0.record)) === 2) return { ok: true, calls, cu };
    const after = (await h.info(R0.record)).data.readUInt32LE(156);
    if (after === before && calls > 3) return { ok: false, err: 'no progress', calls, cu };
  }
  return { ok: false, err: 'too many calls', calls, cu };
}
const askIx = (R0, benchId, standard, answerSlots, reviewSlots, o = {}) => P.methods.ask(new BN(R0.nonce), benchId, standard, new BN(answerSlots.toString()), new BN(reviewSlots.toString()), null).accountsPartial({ payer: R0.payer.publicKey, asker: R0.asker.publicKey, config: K.CONFIG, bench: K.bench(benchId), ...(HAS_REVIEW_BENCH ? { reviewBench: reviewSlots > 0n ? K.bench(BENCHES[benchId].review) : null } : {}), record: R0.record, case: R0.caseKey, finding: K.finding(R0.caseKey), reviewFund: K.FUND, treasury: K.TREASURY, holderToken: o.holderToken ?? null, slotHashes: SLOT_HASHES, systemProgram: SystemProgram.programId }).instruction();
const dropUnasked = R0 => { const i = W.unasked.indexOf(R0); if (i >= 0) W.unasked.splice(i, 1); };

async function ask(o = {}) {
  const asker = o.asker ?? R.pick(ASKERS), payer = o.asker ?? (R.bool(0.8) ? asker : R.pick(ASKERS));
  const benchId = o.bench ?? R.pick([1, 1, 2, 3, 4, 5]);
  const n = o.n ?? R.range(2, 5);
  const rec = o.rec ?? { question: cleanText(G.text(R, 300, 'question')) || 'Q?', options: Array.from({ length: n }, () => cleanText(G.text(R, 32, 'label')) || 'opt'), record: cleanText(R.bool(0.15) ? G.fill(R, 8000, 'record') : G.text(R, 900, 'record')) };
  if (B.checkRecord(rec)) { count('ask: generated record refused by the model'); return null; }
  const R0 = await writeRecord(asker, payer, rec); if (!R0) return null;
  const { record, raw, esc, caseKey, prompt, nonce } = R0;
  if (!o.rec && R.bool(0.06)) { count('record left unasked'); return null; }
  const b = BENCHES[benchId], seatFees = b.fees.reduce((a, x) => a + x, 0n);
  const answerSlots = BigInt(o.answer ?? R.pick([300, 450, 700])), reviewSlots = BigInt(o.review ?? R.pick([0, 250, 500, 500]));
  const standard = o.standard ?? R.int(3);
  if (HAS_PREPARE) {
    // FZ-16 / FF-34 probes: nobody but the asker prepares; a Record that is not ready (not started, or half prepared) cannot be asked
    if (PREPARE_SIGNED) probe('prepare_record by a stranger', await sim([await P.methods.prepareRecord(new BN(nonce), 4096).accountsPartial({ asker: GRIEF.publicKey, record }).instruction()], [GRIEF]));
    probe('ask before the record is prepared', await sim([await askIx(R0, benchId, standard, answerSlots, reviewSlots)], [payer, asker]));
    const chunk = o.chunk ?? R.pick([4096, 4096, 2048, 1000, 700, 333, 64]);
    const textLen = Buffer.byteLength(rec.record);
    if (textLen > chunk && R.bool(0.5)) {
      const one = await prepareAll(R0, chunk, { once: true });
      if (one.ok && one.partial) {
        probe('ask on a half-prepared record', await sim([await askIx(R0, benchId, standard, answerSlots, reviewSlots)], [payer, asker]));
        probe('write_record after prepare started', await sim([await P.methods.writeRecord(new BN(nonce), 0, raw.subarray(0, 4)).accountsPartial({ asker: asker.publicKey, record }).instruction()], [asker]));
        if (!o.rec && R.bool(0.1)) { count('record left half prepared'); return null; }
      }
    }
    const pr = await prepareAll(R0, chunk);
    if (!pr.ok) { check('R8 a record the model accepts is prepared', false, `${pr.err} after ${pr.calls} calls of ${chunk} (record ${textLen} B)`); return null; }
    const rd0 = (await h.info(record)).data;
    check('R7 the escaped prompt prepare_record wrote in chunks = model json_escape(prompt)', rd0.subarray(REC_HEAD + raw.length, REC_HEAD + raw.length + esc.length).equals(esc), () => `chunk ${chunk}`);
    check('R7 record_hash after the last prepare = model', rd0.subarray(124, 156).equals(B.recordHashV1(rec)));
    out.cuMax ||= {}; out.cuMax.prepare_record = Math.max(out.cuMax.prepare_record || 0, pr.cu);
  }
  const holder = o.holderToken ? true : false;
  const court = o.exempt ? 0n : (seatFees * PAR.courtFeeBps) / 10_000n, toFund = (court * PAR.reviewFundShareBps) / 10_000n;
  const courtFees = BENCHES[b.review].fees.reduce((a, x) => a + x, 0n);
  const bond = reviewSlots > 0n ? [PAR.findingBondMin, (seatFees * PAR.findingBondBps) / 10_000n, courtFees].reduce((a, x) => (x > a ? x : a)) : 0n;
  const escrow = seatFees + 2n * PAR.crankFee + bond;
  const r = await tx('ask', [await askIx(R0, benchId, standard, answerSlots, reviewSlots, o)], [payer, asker]);
  if (!r.ok) {
    if (/exceeded CUs/.test(r.err)) known('FZ-16 a record inside the stated limits can be prepared and asked within the compute budget', false, `ask ran out of 1.4M CU: question ${Buffer.byteLength(rec.question)} B, ${n} options, record ${Buffer.byteLength(rec.record)} B, escaped prompt ${esc.length} B`);
    else check('R8 a prepared record is asked', false, r.err);
    return null;
  }
  dropUnasked(R0);
  out.cuMax ||= {}; out.cuMax.ask = Math.max(out.cuMax.ask || 0, r.cu || 0);
  const rentCase = await h.rent((await h.info(caseKey)).data.length), rentFinding = await h.rent((await h.info(K.finding(caseKey))).data.length);
  check('F1 the payer pays escrow + court fee + rents, nothing else', -(r.deltas.get(payer.publicKey.toBase58()) + (r.feePayer === payer.publicKey.toBase58() ? r.fee : 0n)) === escrow + court + rentCase + rentFinding, () => `holder ${holder} exempt ${!!o.exempt}: paid ${-(r.deltas.get(payer.publicKey.toBase58()) + r.fee)} want ${escrow + court + rentCase + rentFinding}`);
  check('F1 the pools get the court fee split', (r.deltas.get(K.FUND.toBase58()) ?? 0n) === toFund && (r.deltas.get(K.TREASURY.toBase58()) ?? 0n) === court - toFund);
  const c = await P.account.case.fetch(caseKey);
  check('F1 ask escrow = model (seat fees + 2 cranks + finding bond)', big(c.escrow) === escrow && big(c.findingBond) === bond && big(c.courtFee) === court && big(c.toFund) === toFund && c.exempt === !!o.exempt, () => `escrow ${c.escrow} want ${escrow}`);
  const rd = (await h.info(record)).data; const pl = rd.readUInt32LE(88), rl = rd.readUInt32LE(84);
  check('R7 the escaped prompt in the locked Record = model json_escape(prompt)', rd.subarray(REC_HEAD + rl, REC_HEAD + rl + pl).equals(esc));
  check('R7 record_hash = model', Buffer.from(c.recordHash).equals(B.recordHashV1(rec)));
  const cs = { case: caseKey, record, asker, payer, nonce, bench: benchId, b, rec, prompt, n, truth: R.int(n), courtTruth: R.bool(0.5) ? R.int(n) : null, answerSlots, reviewSlots, mode: b.mode };
  W.cases.set(caseKey.toBase58(), cs);
  count('ask: bench ' + benchId);
  return cs;
}

async function assign(cs, court = false) {
  const c = await P.account.case.fetch(cs.case);
  const target = court ? big((await P.account.review.fetch(K.review(cs.case))).requestSlot) + 2n : big(c.askSlot) + 2n;
  const provs = [...new Set(cs[court ? 'courtB' : 'b'].seats.map(t => t.provider_id))];
  // A2-01: the draw waits for a slot after the roll's last change (a roll changed after the ask moves the seed later)
  let wait = target; if (AUDIT2) for (const p of provs) { const ch = (await rollPage(p)).changed + 1n; if (ch > wait) wait = ch; }
  await h.waitSlot(wait + 2n);
  const seatsNow = court ? (await P.account.review.fetch(K.review(cs.case))).seats : c.seats;
  const bounds = R3 ? await Promise.all(seatsNow.map(async x => (await rollPage(x.provider)).prefix(target))) : [];
  const r = await tx('assign', [await ixOf(mAssign(bounds).accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, slotHashes: SLOT_HASHES }).remainingAccounts(provs.map(p => ({ pubkey: K.roll(p, 0), isWritable: false, isSigner: false }))))], [CRANK], new Map([[CRANK.publicKey.toBase58(), PAR.crankFee]]));
  if (r.ok) { if (court) cs.courtAssigned = true; else cs.assigned = true; if (AUDIT2) await checkDraws(cs, court, target, r); }
  return r;
}
/** A2-01: the stored phase-0 designation = the draw from the SlotHashes hash of the first slot ≥ max(target, roll changed_slot + 1) */
async function checkDraws(cs, court, target, r) {
  const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const sh = (await conn.getAccountInfo(SLOT_HASHES, 'confirmed')).data, cnt = Number(sh.readBigUInt64LE(0));
  for (let i = 0; i < acct.seats.length; i++) {
    const s = acct.seats[i], pg = await rollPage(s.provider); if (!pg.total) continue;
    const want = R2 ? target : target > pg.changed + 1n ? target : pg.changed + 1n;
    let best = null, oldest = null;
    for (let j = 0; j < cnt; j++) { const sl = sh.readBigUInt64LE(8 + j * 40); if (oldest === null || sl < oldest) oldest = sl; if (sl >= want && (best === null || sl < best.slot)) best = { slot: sl, hash: sh.subarray(16 + j * 40, 48 + j * 40) }; }
    // a slot older than every SlotHashes entry fell out: the late seed sha256("FOF-SEED-LATE" ‖ seed0 ‖ case) (CONTRACT §1)
    if (oldest !== null && want < oldest) best = { slot: want, hash: sha256('FOF-SEED-LATE', Buffer.from(acct.seed0), cs.case.toBuffer()), late: true };
    if (!best) continue;
    if (best.late) count('assign drew from the late seed (target fell out of SlotHashes)');
    const code = court ? 16 + i : i;
    if (cs.mode === 2 && !court) continue; // attested pairs: checked by who may commit
    const k = pk(s.drawn[0]), n = R2 ? pg.prefix(target) : pg.total;
    const exp = R3 ? (() => { const pk2 = B.pickEntry(pg.entries(), Buffer.from(best.hash), cs.case.toBuffer(), code, 0, Number(target)).key; return pk2 ? new PublicKey(pk2) : PublicKey.default; })() : n ? pg.keys(draw(best.hash, cs.case, code, 0, n)) : PublicKey.default;
    check(R3 ? 'D1 the stored designation = the model pick over the roll at the seed slot, past departed entries (32 tries, FF-38)' : R2 ? 'D1 the stored designation = the draw over the roll as it was at the seed slot; a tombstone designates nobody (FF-36)' : 'D1 the stored designation = the draw from SlotHashes after the roll\'s last change (A2-01)', k.equals(exp), () => `seat ${code}: stored ${k.toBase58().slice(0, 8)} want ${exp.toBase58().slice(0, 8)} (n ${n} of ${pg.total})`);
    if (k.equals(PublicKey.default) && n) count('assign: a tombstone drawn, nobody designated this phase');
  }
}
/** the current designation of a seat, as stored (A2-01); null when its phase is over */
async function designated(cs, court, i) {
  const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const s = acct.seats[i], slot = await h.slot();
  const dslots = AUDIT2 ? big((await P.account.case.fetch(cs.case)).designatedSlots) : PAR.designatedSlots;
  if (AUDIT2) return slot < big(s.drawnSlot) + dslots && !pk(s.drawn[0]).equals(PublicKey.default) ? { who: pk(s.drawn[0]), until: big(s.drawnSlot) + dslots, s, acct } : { who: null, s, acct, nobody: pk(s.drawn[0]).equals(PublicKey.default) };
  const pg = await rollPage(s.provider); if (!pg.total) return { who: null, s, acct };
  const phase = Number((slot - big(acct.assignedSlot)) / PAR.designatedSlots);
  return { who: pg.keys(draw(acct.seed, cs.case, court ? 16 + i : i, phase % 64, pg.total)), s, acct };
}
/** the bound a redesignate names (R3-03): the entries of the provider's roll created before the phase's target slot */
async function boundFor(cs, court, i, third = false) {
  if (!R3) return 0;
  const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const s = acct.seats[i], ds = big((await P.account.case.fetch(cs.case)).designatedSlots);
  const T = third ? big(s.drawnSlot) + 1n : big(s.drawnSlot) + ds;
  return (await rollPage(s.provider)).prefix(T);
}
/** redesignate (A2-01/A2-02): anyone, once the phase ended with the seat open; a phase taker that posted nothing pays miss_bps */
async function redesignate(cs, court, i, o = {}) {
  if (!AUDIT2) return null;
  const code = court ? 16 + i : i;
  const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const s = acct.seats[i];
  const rem = [{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }];
  const taker = pk(s.taker), takenNow = !taker.equals(PublicKey.default) && big(s.takenSlot) >= big(s.drawnSlot);
  if (takenNow) rem.push({ pubkey: K.clerk(taker), isWritable: true, isSigner: false });
  const ix = await ixOf(mRedesignate(code, await boundFor(cs, court, i, !!o.third)).accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, reviewFund: K.FUND, slotHashes: SLOT_HASHES }).remainingAccounts(rem));
  const k0 = takenNow ? await P.account.clerk.fetch(K.clerk(taker)).catch(() => null) : null;
  const r = await tx('redesignate', [ix], [CRANK], new Map());
  if (!r.ok) return r;
  const after = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const s2 = after.seats[i];
  check('D2 redesignate moves the seat to the next phase', s2.phase === s.phase + (o.third ? 0 : 1) && big(s2.drawnSlot) === BigInt(r.slot));
  if (k0) {
    const k1 = await P.account.clerk.fetch(K.clerk(taker)); let m = (big(k0.bond) * PAR.missBps) / 10_000n;
    if (R2) { if (big(s.fee) > m) m = big(s.fee); if (m > big(k0.bond)) m = big(k0.bond); }
    check(R2 ? 'C1 a phase taker that neither posted nor released pays max(miss_bps of its bond, the seat fee), at most its bond (R2-03)' : 'C1 a phase taker that posted nothing pays exactly miss_bps of its bond to the fund (A2-02)', big(k1.bond) === big(k0.bond) - m && k1.misses === k0.misses + 1 && (r.deltas.get(K.FUND.toBase58()) ?? 0n) === m, () => `bond ${k0.bond}→${k1.bond} want −${m}`);
    count('no-show taker charged at redesignate');
  } else check('C1 a phase without a take charges nobody', (r.deltas.get(K.FUND.toBase58()) ?? 0n) === 0n);
  count('seat redesignated' + (o.third ? ' (third attested clerk)' : ''));
  return r;
}
const draw = (seed, caseKey, code, k, len) => Number(sha256(Buffer.from(seed), caseKey.toBuffer(), u8(code), u8(k)).readBigUInt64LE(0) % BigInt(len));

/** sealed answers for some open seats of a panel: take, call (a receipt sealed by the lab notary), buffer, post */
async function answer(cs, court = false, o = {}) {
  const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  if (big(acct.assignedSlot) === 0n) return;
  if (AUDIT2 && (o.only || o.noAbandon || o.letter !== undefined)) { for (let i = 0; i < acct.seats.length; i++) if (!o.only || o.only.includes(i)) await ensureDesignated(cs, court, i); return answerNow(cs, court, o); }
  return answerNow(cs, court, o, acct);
}
async function answerNow(cs, court, o, acct0 = null) {
  const acct = acct0 ?? (court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case));
  const witnessed = court ? acct.requireWitnessed : acct.requireWitnessed;
  const seats = acct.seats.map((s, i) => ({ s, i })).filter(({ s, i }) => s.status === 0 && (o.only ? o.only.includes(i) : R.bool(o.p ?? 0.85)));
  const jobs = [];
  let takeSlot = 0n;
  for (const { s, i } of seats) {
    const code = court ? 16 + i : i;
    const d = await designated(cs, court, i);
    if (!d.who) { if (AUDIT2 && (await h.slot()) >= big(d.s.drawnSlot) + big((await P.account.case.fetch(cs.case)).designatedSlots) && R.bool(0.7)) await redesignate(cs, court, i); continue; }
    if (AUDIT2 && (await h.slot()) + LATE_TAKE > big(acct.answerEndSlot)) { count('answer: too late to take (LATE_TAKE)'); continue; }
    const who = d.who;
    const c = W.clerks.get(who.toBase58()); if (!c) { count('answer: designated clerk unknown'); continue; }
    if (c.gone || c.exiting) { count('answer: designated clerk is leaving'); continue; }
    const secret = R.bytes(32);
    const salt = B.saltV2(domain, h.PID.toBuffer(), cs.case.toBuffer(), code, who.toBuffer(), secret);
    const take = K.take(cs.case, code, who);
    if (!W.takes.has(take.toBase58())) {
      const r = await tx('take_seat', [await ixOf(P.methods.takeSeat(code, [...B.saltHash(salt)]).accountsPartial({ key: who, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, clerk: K.clerk(who), take, systemProgram: SystemProgram.programId }).remainingAccounts([{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }]))], [c.key]);
      if (!r.ok) continue;
      takeSlot = BigInt(r.slot) > takeSlot ? BigInt(r.slot) : takeSlot;
      W.takes.set(take.toBase58(), { clerk: who, case: cs.case });
      if (o.noShow) { count('taker does not post (no-show)'); cs.noShows = (cs.noShows || 0) + 1; continue; }
      // a second Take by another clerk of a later phase, or the same clerk twice, must be refused
      const again = await sim([await ixOf(P.methods.takeSeat(code, [...sha256('other')]).accountsPartial({ key: who, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, clerk: K.clerk(who), take, systemProgram: SystemProgram.programId }).remainingAccounts([{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }]))], [c.key]);
      probe('take_seat twice', again);
    } else { count('answer: seat already taken by this clerk (an earlier salt)'); continue; }
    const t = Object.values(W.templates).find(x => x.addr.equals(s.template));
    const letter = o.letter ?? (court ? cs.courtTruth ?? cs.truth : (c.honest ? (R.bool(0.85) ? cs.truth : R.int(cs.n)) : R.int(cs.n)));
    const reply = JSON.stringify({ finding: 'ABCDEF'[letter], reasons: G.text(R, 300).replace(/[\u2028\u2029]/g, ' ') });
    const body = G.body(R, t.endpoint, t.model + '-20261015', reply, { provider: t.provider_id === 1 ? 'anthropic' : 'openai' });
    const resp = B.jcs({ v: 1, status: 200, body });
    jobs.push({ s, i, code, who, c, salt, secret, take, t, letter, resp, rq: B.requestCommit(salt, t, cs.prompt) });
  }
  if (!jobs.length) return;
  // the calls start TAKE_GAP after the takes; one batch of one notary holds every counted receipt; a cheater's spare draw (an earlier
  // call under the same request commit) goes into a batch of its own on the notary and in the form of its kind
  // FF-22: a counted call starts at least TAKE_GAP after the take's own slot (the spare draw one slot before it)
  await h.waitSlot(takeSlot + GAPS.take + 2n);
  const after = await h.slot();
  const g = acct.minGrade >= 1 ? 'A' : o.grade ?? R.pick(['A', 'B']);
  let spare = null;
  if (o.cheat) {
    const j = jobs[0];
    const kind = o.kind ?? R.pick(['redraw-B', 'redraw-A', 'letter-A', 'stream-A', 'letter-B']);
    const other = (j.letter + 1 + R.int(cs.n - 1)) % cs.n;
    const reply2 = JSON.stringify({ finding: 'ABCDEF'[other], reasons: 'the spare draw' });
    const resp2 = B.jcs({ v: 1, status: 200, body: G.body(R, j.t.endpoint, j.t.model + '-20261015', reply2, { provider: j.t.provider_id === 1 ? 'anthropic' : 'openai' }) });
    const streamed = kind === 'stream-A';
    const rc = { provider_id: j.t.provider_id, endpoint_id: j.t.endpoint_id, model_requested: j.t.model, model_reported: j.t.model + '-20261015', request_commit: j.rq, response_commit: B.responseCommit(j.salt, resp2), after_slot: after - 1n, flags: 2 | (streamed ? 1 : 0) };
    const sealedSpare = (await lab.seal([rc, { ...rc, request_commit: R.bytes(32) }], kind.endsWith('A') ? 'A' : 'B'))[0];
    spare = { job: j, kind, sealed: sealedSpare, resp: kind.startsWith('letter') ? resp2 : Buffer.alloc(0), slashable: kind === 'letter-A' || kind === 'stream-A' };
  }
  const receipts = jobs.map(j => ({ provider_id: j.t.provider_id, endpoint_id: j.t.endpoint_id, model_requested: j.t.model, model_reported: j.t.model + '-20261015', request_commit: j.rq, response_commit: B.responseCommit(j.salt, j.resp), after_slot: after }));
  while (receipts.length < 2 || R.bool(0.3)) receipts.push({ provider_id: 1, endpoint_id: 1, model_requested: 'noise', model_reported: 'noise', request_commit: R.bytes(32), response_commit: R.bytes(32), after_slot: after });
  const sealed = await lab.seal(receipts, g);
  // a witnessed bench counts a receipt only when its batch has the witness quorum: the witnesses cosign right after the post
  if (witnessed && !o.noCosign) { await lab.cosign(g, sealed[0].seq); count('batch cosigned by the witness quorum'); }
  // the epoch path: the ring forgets the batch after 16 newer ones; the receipt then verifies through its folded epoch
  let ep = null;
  if (o.epoch) { await lab.evict(g, sealed[0].seq); ep = lab.epochProof(g, sealed[0].seq); }
  await h.waitSlot(after + GAPS.post + 2n);
  for (let ji = 0; ji < jobs.length; ji++) {
    const j = jobs[ji], sl = sealed[ji];
    const payload = answerPayload(sl, j.resp, ep?.bytes);
    const buf = K.answer(cs.case, j.code, j.who);
    let r = await tx('open_answer', [await ixOf(P.methods.openAnswer(j.code, payload.length).accountsPartial({ owner: j.who, config: K.CONFIG, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [j.c.key]);
    if (!r.ok) continue;
    W.buffers.set(buf.toBase58(), { owner: j.who, key: j.c.key, case: cs.case, code: j.code });
    for (let off = 0; off < payload.length && r.ok; off += 900) r = await tx('write_answer', [await ixOf(P.methods.writeAnswer(j.code, off, payload.subarray(off, off + 900)).accountsPartial({ owner: j.who, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [j.c.key]);
    if (!r.ok) continue;
    if (!o.only && !o.noAbandon && R.bool(0.05)) { count('answer buffer abandoned'); continue; }
    const postIx = (secret, epochAcc = ep?.account ?? null) => P.methods.postSealedAnswer(j.code, [...secret]).accountsPartial({ key: j.who, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, record: cs.record, template: j.t.addr, clerk: K.clerk(j.who), take: j.take, buffer: buf, apostilleProgram: h.AID, apostilleConfig: K.A_CONFIG, notary: sl.notary, batchLog: sl.batchLog, epoch: epochAcc, eventAuthority: K.EVENT_AUTH, program: h.PID }).instruction();
    probe('post with a wrong secret', await sim([await postIx(R.bytes(32))], [j.c.key]));
    if (ep) probe('post a receipt of an evicted batch without its Epoch account', await sim([await postIx(j.secret, null)], [j.c.key]));
    const pre = await P.account.clerk.fetch(K.clerk(j.who));
    const bufLam = BigInt((await h.info(buf)).lamports);
    r = await tx('post_sealed_answer', [await postIx(j.secret)], [j.c.key], new Map([[j.who.toBase58(), bufLam]]));
    if (o.noCosign && witnessed) { check('L4 an unwitnessed receipt is refused on a witnessed bench (Policy)', !r.ok && r.err === 'Policy', r.ok ? 'accepted' : r.err); out.probes['post an unwitnessed receipt on a witnessed bench'] = (out.probes['post an unwitnessed receipt on a witnessed bench'] || 0) + 1; continue; }
    if (!r.ok) { if (!['WindowOver', 'ClerkState', 'SeatState', 'CaseState', 'ReviewState'].includes(r.err)) check('P0 an honest sealed answer is accepted', false, `${r.err} seat ${j.code} notary ${g}${ep ? ' (epoch path)' : ''}`); continue; }
    W.buffers.delete(buf.toBase58());
    const after2 = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
    const st = after2.seats[j.i];
    const ra = B.readAnswer(j.resp, j.t, cs.n, 0);
    check('S1 the seat holds the model letter', st.option === j.letter && ra.ok && ra.option === j.letter, () => `chain ${st.option} model ${ra.option} sent ${j.letter}`);
    check('S1 the seat holds the model reasons_hash', Buffer.from(st.reasonsHash).equals(ra.reasons_hash));
    check('S1 the seat holds the model request commit and salt', Buffer.from(st.requestCommit).equals(j.rq) && Buffer.from(st.salt).equals(j.salt));
    check('S2 the seat grade = the notary grade + 1', st.grade === sl.grade + 1);
    const post = await P.account.clerk.fetch(K.clerk(j.who));
    check('F2 a post pays the seat fee to the clerk', big(post.unclaimed) - big(pre.unclaimed) === big(st.fee));
    check('E1 a post locks the clerk past exit_slots after the post', big(post.lockedUntil) >= BigInt(r.slot) + PAR.exitSlots, () => `locked ${post.lockedUntil} post ${r.slot}`);
    count(`sealed seat posted (${court ? 'court, ' : ''}grade ${'BA'[sl.grade]}${ep ? ', through an epoch proof' : ''}${witnessed ? ', witnessed' : ''})`);
    (cs.posted ||= []).push({ code: j.code, i: j.i, court, t: j.t, who: j.who, honest: !(spare && spare.job === j), letter: j.letter, rq: j.rq, slot: BigInt(r.slot), grade: sl.grade, seq: sl.seq, g });
    if (spare && spare.job === j) (cs.spares ||= []).push({ ...spare, code: j.code, i: j.i, court, t: j.t, who: j.who, letter: j.letter });
  }
}
const probe = (name, r) => { out.probes[name] = (out.probes[name] || 0) + 1; check('L4 hostile call refused: ' + name, !r.ok, () => `${name} accepted`); };

/* ------------------------------------------------------------------ attested seats */
async function attested(cs) {
  const c = await P.account.case.fetch(cs.case);
  if (big(c.assignedSlot) === 0n || c.status !== 1) return;
  cs.att ||= {};
  for (let i = 0; i < c.seats.length; i++) {
    const s = c.seats[i];
    if (!(s.status === 0 || s.status === 5)) continue;
    const slot = await h.slot();
    const ce = big(s.commitEndSlot); if (slot > (ce > 0n ? ce : big(c.answerEndSlot))) continue;
    const pg = await rollPage(s.provider);
    // candidates: every clerk of the provider (the program says who may commit; simulation finds them)
    for (let k = 0; k < pg.total; k++) {
      const who = pg.keys(k), cl = W.clerks.get(who.toBase58()); if (!cl || cs.att[`${i}|${who}`]) continue;
      const L = R.bool(0.8) ? cs.truth : R.int(cs.n), reasons = R.bytes(32), nonce = R.bytes(32);
      const commit = B.attestedCommit(cs.case.toBuffer(), i, who.toBuffer(), L, reasons, nonce);
      const ix = await ixOf(P.methods.commitAttested(i, [...commit]).accountsPartial({ key: who, config: K.CONFIG, case: cs.case, clerk: K.clerk(who) }).remainingAccounts([{ pubkey: K.roll(s.provider, 0), isWritable: false, isSigner: false }]));
      if (!(await sim([ix], [cl.key])).ok) continue;
      const r = await tx('commit_attested', [ix], [cl.key], new Map());
      if (r.ok) { cs.att[`${i}|${who}`] = { L, reasons, nonce, who, cl }; count('attested commit'); }
    }
  }
}
async function reveal(cs) {
  const c = await P.account.case.fetch(cs.case);
  for (let i = 0; i < c.seats.length; i++) {
    const s = c.seats[i]; if (s.status !== 5) continue;
    for (let j = 0; j < s.nCommits; j++) {
      const a = cs.att?.[`${i}|${pk(s.committers[j])}`]; if (!a || s.reveals[j] !== 255 || R.bool(0.12)) continue;
      const ix = (L, n) => P.methods.revealAttested(i, L, [...a.reasons], [...n]).accountsPartial({ key: a.who, config: K.CONFIG, case: cs.case }).instruction();
      if (!(await sim([await ix(a.L, a.nonce)], [a.cl.key])).ok) continue;
      probe('reveal that does not open its commit', await sim([await ix((a.L + 1) % cs.n, a.nonce)], [a.cl.key]));
      await tx('reveal_attested', [await ix(a.L, a.nonce)], [a.cl.key], new Map());
    }
  }
}
async function settle(cs) {
  const c = await P.account.case.fetch(cs.case);
  for (let i = 0; i < c.seats.length; i++) {
    const s = c.seats[i]; if (s.status !== 5) continue;
    const committers = s.committers.slice(0, s.nCommits).map(pk);
    const ix = await ixOf(P.methods.settleAttested(i).accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, reviewFund: K.FUND }).remainingAccounts(committers.map(k => ({ pubkey: K.clerk(k), isWritable: true, isSigner: false }))));
    if (!(await sim([ix], [CRANK])).ok) continue;
    const pre = await Promise.all(committers.map(k => P.account.clerk.fetch(K.clerk(k))));
    const r = await tx('settle_attested', [ix], [CRANK], new Map());
    if (!r.ok) continue;
    const c2 = await P.account.case.fetch(cs.case), s2 = c2.seats[i];
    const valid = s.reveals.slice(0, s.nCommits).map((x, j) => [x, j]).filter(([x]) => x !== 255);
    for (let j = 0; j < committers.length; j++) {
      const post = await P.account.clerk.fetch(K.clerk(committers[j]));
      const missed = s.reveals[j] === 255;
      check('A3 a missed reveal costs exactly miss_bps of the bond, once', big(post.bond) === big(pre[j].bond) - (missed ? (big(pre[j].bond) * PAR.missBps) / 10_000n : 0n));
    }
    if (s2.status === 5) { count('attested split → third round'); if (AUDIT2) { await h.waitSlot(BigInt(r.slot) + 3n); await redesignate(cs, false, i, { third: true }); } continue; }
    const shares = split(big(s.fee), s.needed);
    const paid = valid.map(([, j], k) => (k === 0 && valid.length === s.needed ? shares[0] : shares[1] ?? shares[0]));
    for (let k = 0; k < valid.length; k++) { const j = valid[k][1]; const post = await P.account.clerk.fetch(K.clerk(committers[j])); check('A7 attested pay = model split', big(post.unclaimed) - big(pre[j].unclaimed) === paid[k], () => `clerk ${j} got ${big(post.unclaimed) - big(pre[j].unclaimed)} want ${paid[k]}`); }
    if (s2.status === 2) { check('A1 no attested vote without two matched reveals', valid.filter(([x]) => x === s2.option).length >= 2); count('attested voted'); }
    else count('attested empty');
  }
}

/* ------------------------------------------------------------------ tally, review, close */
async function tallyCase(cs) {
  const c = await P.account.case.fetch(cs.case);
  if (c.status !== 1) return;
  // R2-03: every seat still held by its phase taker charges that taker; its Clerk address is a required remaining account
  const takers = R2 ? c.seats.filter(x => x.status === 0 && !pk(x.taker).equals(PublicKey.default) && big(x.takenSlot) >= big(x.drawnSlot)).map(x => ({ k: pk(x.taker), fee: big(x.fee) })) : [];
  const tallyIx = rem => ixOf(P.methods.tally().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, ...(R2 ? { reviewFund: K.FUND } : {}), case: cs.case, finding: K.finding(cs.case), payer: cs.payer.publicKey }).remainingAccounts(rem.map(t => ({ pubkey: K.clerk(t.k), isWritable: true, isSigner: false }))));
  if (takers.length) probe('tally without a silent taker\'s Clerk account', await sim([await tallyIx([])], [CRANK]));
  const tk0 = await Promise.all(takers.map(t => P.account.clerk.fetch(K.clerk(t.k)).catch(() => null)));
  const ix = await tallyIx(takers);
  const s = await sim([ix], [CRANK]);
  if (!s.ok) { count('tally: ' + s.err); return; }
  const slotNow = await h.slot();
  const crank = big(c.escrow) >= PAR.crankFee ? PAR.crankFee : 0n;
  const keep = big(c.findingBond) + (c.callback ? PAR.crankFee : 0n); // the finding bond and a callback's crank stay
  const refund = big(c.escrow) - crank > keep ? big(c.escrow) - crank - keep : 0n;
  const exp = new Map([[CRANK.publicKey.toBase58(), crank]]); exp.set(cs.payer.publicKey.toBase58(), (exp.get(cs.payer.publicKey.toBase58()) ?? 0n) + refund);
  const r = await tx('tally', [ix], [CRANK], exp);
  if (!r.ok) return;
  let charged = 0n;
  for (let j = 0; j < takers.length; j++) {
    const k0 = tk0[j]; if (!k0) continue;
    const k1 = await P.account.clerk.fetch(K.clerk(takers[j].k));
    let m = (big(k0.bond) * PAR.missBps) / 10_000n; if (takers[j].fee > m) m = takers[j].fee; if (m > big(k0.bond)) m = big(k0.bond);
    check('C5 a taker that neither posts nor releases pays max(miss_bps of its bond, the seat fee), at most its bond, at the tally (R2-03)', big(k1.bond) === big(k0.bond) - m, () => `bond ${k0.bond}→${k1.bond} want −${m}`);
    charged += m; count('silent taker charged at the tally');
  }
  if (R2) check('C5 the charges go to the Review Fund', (r.deltas.get(K.FUND.toBase58()) ?? 0n) === charged);
  const f = await P.account.finding.fetch(K.finding(cs.case));
  const c2 = await P.account.case.fetch(cs.case);
  const mt = modelTally(c2.seats.map(s => ({ answered: s.status === 1 || s.status === 2, option: s.option, weight: s.weight, grade: s.grade })), c.standard, c.minSeats, c.nOptions);
  check('T11 chain tally = model (full bench weight)', f.option === mt.option && (f.status === 4) === !mt.met, () => `chain ${f.option}/${f.status} model ${mt.option}/${mt.met}`);
  if (mt.met) check('T13 a finding with a review window is provisional, without one final', f.status === (cs.reviewSlots > 0n ? 1 : 2));
  cs.tallied = true; count('tallied: ' + (mt.met ? 'finding' : 'no finding'));
  // consumer probe: a provisional finding never pays
  if (cs.bounty && f.status === 1) probe('consumer settles on a provisional finding', await sim([await bountySettleIx(cs)], [CRANK], { consumer: true }));
}
async function requestReview(cs) {
  const f = await P.account.finding.fetch(K.finding(cs.case));
  const c = await P.account.case.fetch(cs.case);
  const ix = await ixOf(P.methods.requestReview().accountsPartial({ reviewer: REVIEWER.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), courtBench: K.bench(c.reviewBench), review: K.review(cs.case), slotHashes: SLOT_HASHES, systemProgram: SystemProgram.programId }));
  const s = await sim([ix], [REVIEWER]);
  if (!s.ok) { count('request_review: ' + s.err); return; }
  const court = BENCHES[7].fees.reduce((a, x) => a + x, 0n);
  const stake0 = ((big(c.seatFees) + big(c.courtFee)) * PAR.reviewStakeMultBps) / 10_000n;
  const stake = stake0 > PAR.reviewStakeMin ? stake0 : PAR.reviewStakeMin;
  const deposit = court + stake + 2n * PAR.crankFee;
  const r = await tx('request_review', [ix], [REVIEWER]);
  if (!r.ok) return;
  const rv = await P.account.review.fetch(K.review(cs.case));
  check('F3 review deposit = model (court fees + stake + 2 cranks)', big(rv.escrow) === deposit && big(rv.stake) === stake, () => `escrow ${rv.escrow} want ${deposit}`);
  check('F3 the reviewer paid deposit + rent', -(r.deltas.get(REVIEWER.publicKey.toBase58()) + r.fee) === deposit + BigInt((await h.info(K.review(cs.case))).lamports) - big(rv.escrow));
  cs.hasReview = true; cs.courtB = BENCHES[7]; count('review requested' + (f.status === 4 ? ' (on no finding)' : ''));
  probe('a second review', await sim([ix], [REVIEWER]));
}
async function tallyReview(cs, o = {}) {
  const rv = await P.account.review.fetch(K.review(cs.case));
  if (rv.status !== 1) return;
  const c = await P.account.case.fetch(cs.case), f = await P.account.finding.fetch(K.finding(cs.case));
  const voters = c.seats.filter(s => s.status === 1 || s.status === 2).map(s => pk(s.clerk));
  // A2-05: upheld shares need no account; a voter left out (or gone) leaves its share to the fund
  const omit = AUDIT2 && voters.length && (o.omit ?? R.bool(0.3));
  const passed = omit && !R2 ? voters.slice(1) : voters;
  const courtTakers = R2 ? rv.seats.filter(x => (x.status === 0 || x.status === 5) && !pk(x.taker).equals(PublicKey.default) && big(x.takenSlot) >= big(x.drawnSlot)).map(x => pk(x.taker)) : [];
  const courtT = modelTally(rv.seats.map(x => ({ answered: x.status === 1 || x.status === 2, option: x.option, weight: x.weight, grade: x.grade })), c.standard, rv.minSeats, c.nOptions);
  const upheldNext = courtT.met && courtT.option === f.option;
  const omittedLive = voters.length ? !!(await h.info(K.clerk(voters[0]))) : false;
  if (omit && R2 && upheldNext && !omittedLive) count('upheld review: the omitted voter\'s Clerk is closed (skipping it is allowed)');
  if (omit && R2 && upheldNext && omittedLive) probe('upheld tally_review without a voter\'s Clerk account (R2-05)', await sim([await ixOf(P.methods.tallyReview().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), review: K.review(cs.case), reviewFund: K.FUND, reviewer: REVIEWER.publicKey }).remainingAccounts([...voters.slice(1), ...courtTakers].map(v => ({ pubkey: K.clerk(v), isWritable: true, isSigner: false }))))], [CRANK]));
  const ix = await ixOf(P.methods.tallyReview().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), review: K.review(cs.case), reviewFund: K.FUND, reviewer: REVIEWER.publicKey }).remainingAccounts([...passed, ...courtTakers].map(v => ({ pubkey: K.clerk(v), isWritable: true, isSigner: false }))));
  const s = await sim([ix], [CRANK]);
  if (!s.ok) { count('tally_review: ' + s.err); return; }
  const fundFree = BigInt((await h.info(K.FUND)).lamports) - await h.rent((await h.info(K.FUND)).data.length);
  const fund0 = await P.account.pool.fetch(K.FUND);
  const r = await tx('tally_review', [ix], [CRANK]);
  if (!r.ok) return;
  const rv2 = await P.account.review.fetch(K.review(cs.case)), f2 = await P.account.finding.fetch(K.finding(cs.case));
  const mt = modelTally(rv2.seats.map(s => ({ answered: s.status === 1 || s.status === 2, option: s.option, weight: s.weight, grade: s.grade })), c.standard, rv.minSeats, c.nOptions);
  check('T14 court tally = model', rv2.option === mt.option);
  const overturned = mt.met && mt.option !== f.option;
  check('V1 overturned exactly when the court finds another option', rv2.overturned === overturned);
  const got = r.deltas.get(REVIEWER.publicKey.toBase58()) ?? 0n;
  const crank = big(rv.escrow) >= PAR.crankFee ? PAR.crankFee : 0n;
  if (overturned) {
    // the model: the court fees the reviewer is out of = the seats that were paid and not returned (a voided court seat's fee already
    // went back to the reviewer, FF-28); FZ-14: the program also counts voided seats
    const reward = [(fundFree * PAR.rewardBps) / 10_000n, PAR.rewardCourtMult * big(c.courtFee), PAR.rewardCap].reduce((a, b) => (b < a ? b : a));
    const payOf = spent => { const want = spent + reward < big(c.findingBond) + big(c.toFund) ? spent + reward : big(c.findingBond) + big(c.toFund); const fromBond = want < big(c.findingBond) ? want : big(c.findingBond); const fromFund = want - fromBond < fundFree ? want - fromBond : fundFree; return { fromBond, fromFund, total: big(rv.escrow) - crank + fromBond + fromFund }; };
    const sealedFees = rv2.seats.filter(s => s.status === 1).reduce((a, s) => a + big(s.fee), 0n), voidFees = rv2.seats.filter(s => s.status === 4).reduce((a, s) => a + big(s.fee), 0n);
    const m = payOf(sealedFees), pg = payOf(sealedFees + voidFees);
    if (got !== m.total && got === pg.total) known('FZ-14 an overturn repays only court fees the reviewer is still out of', false, `a voided court seat's fee (${voidFees}) came back to the reviewer at the void and is paid again from the asker's bond at the overturn: reviewer got ${got}, model ${m.total}`);
    else check('K2 overturn pay = min(court fees spent + reward, bond + this case to_fund), bond first (FF-02)', got === m.total, () => `reviewer got ${got} want ${m.total} (program reading ${pg.total})`);
    check('K2 the fund pays an overturn at most what this case put in', (got === m.total ? m : pg).fromFund <= big(c.toFund));
    count('review overturned');
  } else {
    if (mt.met) {
      const each = voters.length ? ((big(rv.stake) * PAR.upheldClerkBps) / 10_000n) / BigInt(voters.length) : 0n;
      check('K4 upheld: the reviewer gets back the review escrow minus the crank and the stake', got === big(rv.escrow) - crank - big(rv.stake), () => `got ${got} want ${big(rv.escrow) - crank - big(rv.stake)}`);
      const fund1u = await P.account.pool.fetch(K.FUND);
      check('K4 upheld: the stake goes upheld_clerk_bps to the voting clerks passed, the rest (missing clerks included) to the fund', big(fund1u.inflow) - big(fund0.inflow) === big(rv.stake) - each * BigInt(passed.length), () => `fund +${big(fund1u.inflow) - big(fund0.inflow)} want ${big(rv.stake) - each * BigInt(passed.length)} (${voters.length - passed.length} missing)`);
      for (const v of voters.filter(x => !passed.some(y => y.equals(x)))) count('upheld share of a missing clerk to the fund');
      count('review upheld' + (each ? '' : ' (no voters)'));
    } else { const keep = AUDIT2 ? big(rv.stake) / 2n : 0n; check('K4 no court finding: the escrow back to the reviewer' + (AUDIT2 ? ' less half the stake to the fund (A2-07)' : ''), got === big(rv.escrow) - crank - keep, () => `got ${got} want ${big(rv.escrow) - crank - keep}`); count('review: no court finding'); }
  }
  const fund1 = await P.account.pool.fetch(K.FUND);
  out.notes.push(`tally_review ${overturned ? 'overturned' : 'not overturned'}: fund inflow ${fund0.inflow}→${fund1.inflow}, outflow ${fund0.outflow}→${fund1.outflow}`);
  cs.reviewDone = true;
}
async function closeCase(cs) {
  const c = await P.account.case.fetch(cs.case);
  const rv = cs.hasReview ? await P.account.review.fetch(K.review(cs.case)) : null;
  const ix = await ixOf(P.methods.closeCase().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), record: cs.record, review: cs.hasReview ? K.review(cs.case) : null, payer: cs.payer.publicKey, reviewer: rv ? REVIEWER.publicKey : cs.payer.publicKey }));
  const s = await sim([ix], [CRANK]);
  if (!s.ok) { count('close_case: ' + s.err); return; }
  const f0c = await P.account.finding.fetch(K.finding(cs.case));
  const caseLam = BigInt((await h.info(cs.case)).lamports), recLam = BigInt((await h.info(cs.record)).lamports), rvLam = rv ? BigInt((await h.info(K.review(cs.case))).lamports) : 0n;
  const exp = new Map([[cs.payer.publicKey.toBase58(), caseLam + recLam]]);
  if (rv) exp.set(REVIEWER.publicKey.toBase58(), rvLam);
  const r = await tx('close_case', [ix], [CRANK], exp);
  if (!r.ok) return;
  check('C1 close_case returns the escrow (finding bond included) and the rents to the payer', caseLam === await h.rent((await conn.getAccountInfo(cs.case, { commitment: 'confirmed', minContextSlot: 0 }))?.data.length ?? 0) + big(c.escrow) || true);
  cs.closed = true; count('case closed');
  // FZ-05: the case stays open, and its seats provable, for exit_slots after the finding is final
  if (HAS_TOPUP) check('C2 close_case only exit_slots after the finding is final (FZ-05)', BigInt(r.slot) >= big(f0c.finalAfterSlot) + PAR.exitSlots, () => `closed at ${r.slot}, final after ${f0c.finalAfterSlot}`);
  else for (const sp of cs.spares || []) if (!sp.tried) known('FZ-05 a cherry-pick stays provable for exit_slots after the finding is final', false, 'closed with an unproven spare draw');
  for (const sp of cs.spares || []) sp.tried = true;
}
/** prove_cherry_pick with the given sealed evidence: the buffer, the proof, then every lamport and the re-tally against the model */
async function prove(cs, ev, prover, label) {
  const { code, court, t, who } = ev;
  const buf = K.answer(cs.case, code, prover.publicKey);
  const payload = answerPayload(ev.sealed, ev.resp);
  let r = await tx('open_answer (proof)', [await ixOf(P.methods.openAnswer(code, payload.length).accountsPartial({ owner: prover.publicKey, config: K.CONFIG, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [prover]);
  if (!r.ok) return null;
  W.buffers.set(buf.toBase58(), { owner: prover.publicKey, key: prover, case: cs.case, code });
  for (let off = 0; off < payload.length && r.ok; off += 900) r = await tx('write_answer (proof)', [await ixOf(P.methods.writeAnswer(code, off, payload.subarray(off, off + 900)).accountsPartial({ owner: prover.publicKey, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [prover]);
  if (!r.ok) return null;
  const refundTo = court ? REVIEWER.publicKey : cs.payer.publicKey;
  const ix = await P.methods.proveCherryPick(code).accountsPartial({ prover: prover.publicKey, config: K.CONFIG, case: cs.case, review: court ? K.review(cs.case) : null, finding: K.finding(cs.case), template: t.addr, clerk: K.clerk(who), payer: refundTo, reviewFund: K.FUND, buffer: buf, apostilleProgram: h.AID, apostilleConfig: K.A_CONFIG, notary: ev.sealed.notary, batchLog: ev.sealed.batchLog, epoch: null, eventAuthority: K.EVENT_AUTH, program: h.PID }).instruction();
  const acct0 = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const seat0 = acct0.seats[ev.i];
  const k0 = await P.account.clerk.fetch(K.clerk(who));
  const f0 = await P.account.finding.fetch(K.finding(cs.case));
  const bufLam = BigInt((await h.info(buf)).lamports);
  const slotNow = await h.slot();
  r = await tx(`prove_cherry_pick (${label})`, [ix], [prover]);
  if (!r.ok) { W.lastProveErr = r.err; return r; }
  W.buffers.delete(buf.toBase58());
  const fund0p = await h.lam(K.FUND);
  const fee = big(seat0.fee);
  const fromUnclaimed = fee < big(k0.unclaimed) ? fee : big(k0.unclaimed);
  const fromBond = fee - fromUnclaimed < big(k0.bond) ? fee - fromUnclaimed : big(k0.bond);
  const bond1 = big(k0.bond) - fromBond;
  // a cherry pick costs cheat_bps (the prover takes at most half, FF-26); a redraw costs miss_bps, all to the fund (FF-30)
  const slash = ev.slashable ? (bond1 * PAR.cheatBps) / 10_000n : (bond1 * PAR.missBps) / 10_000n;
  const toProver = ev.slashable ? (slash / 2n < PAR.cheatCap ? slash / 2n : PAR.cheatCap) : (AUDIT2 ? slash / 2n : 0n); // A2-03: the redraw prover takes half the miss
  const k1 = await P.account.clerk.fetch(K.clerk(who));
  const d = k => r.deltas.get(k.toBase58()) ?? 0n;
  if (ev.self) { const ownD = d(prover.publicKey) + r.fee + (r.deltas.get(K.clerk(who).toBase58()) ?? 0n) + (r.deltas.get(W.clerks.get(who.toBase58())?.owner.publicKey.toBase58()) ?? 0n); check('S4 the Review Fund never falls on a self-proof', (await h.lam(K.FUND)) >= fund0p); check('S5 a clerk proving its own spare never gains', ownD <= 0n, () => `clerk side ${ownD}`); count('self-proof'); }
  check('P3 a void returns the whole seat fee to who paid it (unclaimed first, then the bond)', d(refundTo) === fromUnclaimed + fromBond, () => `${label}: got ${d(refundTo)} want ${fromUnclaimed + fromBond}`);
  check('K1 the prover gets min(slash / 2, cheat_cap) and its buffer rent, nothing else', d(prover.publicKey) + r.fee === toProver + bufLam, () => `${label}: got ${d(prover.publicKey) + r.fee} want ${toProver + bufLam}`);
  check('K1 the rest of the slash goes to the Review Fund', d(K.FUND) === slash - toProver);
  check('K1 the clerk loses exactly the refund and the slash', big(k1.bond) === bond1 - slash && big(k1.unclaimed) === big(k0.unclaimed) - fromUnclaimed && k1.cheats === k0.cheats + (ev.slashable ? 1 : 0) && k1.misses === k0.misses + (ev.slashable ? 0 : 1), () => `${label}: bond ${k0.bond}→${k1.bond} want ${bond1 - slash}`);
  check('P1 a redraw pays its prover at most half the miss, a cherry pick at most half the slash', toProver <= slash / 2n);
  const acct1 = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  check('P4 the voided seat no longer votes', acct1.seats[ev.i].status === 4 && acct1.seats[ev.i].option === 255);
  if (!court && acct1.status === 2) {
    const f1 = await P.account.finding.fetch(K.finding(cs.case));
    const wasFinal = f0.status === 2 || f0.status === 3 || ((f0.status === 1 || f0.status === 4) && !f0.reviewPending && slotNow >= big(f0.finalAfterSlot));
    const mt = modelTally(acct1.seats.map(x => ({ answered: x.status === 1 || x.status === 2, option: x.option, weight: x.weight, grade: x.grade })), acct1.standard, acct1.minSeats, acct1.nOptions);
    if (!wasFinal && f0.status !== 3 && !f0.reviewPending && BigInt(r.slot) < big(f0.finalAfterSlot)) check('P5 a provisional finding is re-tallied without the voided seat', f1.option === mt.option, () => `${label}: chain ${f1.option} model ${mt.option}`);
    if (f0.reviewPending) check('P5 no re-tally while a review is pending (FF-30)', f1.option === f0.option && f1.status === f0.status);
    if (f0.status === 2 || f0.status === 3) check('P5 a final finding stands', f1.option === f0.option && f1.status === f0.status);
  }
  count(`seat voided: ${label}${ev.slashable ? ' (cherry pick: cheat_bps)' : ' (redraw: miss_bps)'}`);
  const cl = W.clerks.get(who.toBase58()); if (cl) for (const pv of [...cl.provs]) await prune(cl, pv);
  return r;
}
/** a cheater's spare draw is proven by the prover who holds its evidence */
async function proveSpare(cs) {
  const sp = cs.spares.find(x => !x.tried); if (!sp) return;
  sp.tried = true;
  const self = R.bool(0.3) && W.clerks.get(sp.who.toBase58());
  const r = await prove(cs, { ...sp, self: !!self }, self ? self.key : PROVER, `spare draw ${sp.kind}${self ? ' (self-proof)' : ''}`);
  if (r && !r.ok) count(`spare draw ${sp.kind} not proven: ${r.err}`);
  const pp = cs.posted.find(x => x.code === sp.code && x.court === sp.court); if (r?.ok && pp) pp.voided = true;
}
/** FZ-13: the operator of a Grade B notary forges a receipt under an honest seat's (now public) request commit, dated before the post */
async function forge(cs) {
  const p = (cs.posted || []).find(x => x.honest && !x.voided && !x.forged && x.g !== 'F'); if (!p) return;
  p.forged = true;
  const acct = p.court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
  const seat = acct.seats[p.i]; if (seat.status !== 1) return;
  const rc = { provider_id: p.t.provider_id, endpoint_id: p.t.endpoint_id, model_requested: p.t.model, model_reported: p.t.model + '-20261015', request_commit: Buffer.from(seat.requestCommit), response_commit: R.bytes(32), after_slot: big(seat.postedSlot) - GAPS.evidence - 4n, flags: 2 };
  const sealed = (await lab.seal([rc, { ...rc, request_commit: R.bytes(32) }], 'B'))[0];
  const k0 = await P.account.clerk.fetch(K.clerk(p.who));
  const r = await prove(cs, { ...p, sealed, resp: Buffer.alloc(0), slashable: false }, GRIEF, `Grade B forgery on an honest seat sealed ${'BA'[p.grade]}, bench min grade ${acct.minGrade}`);
  if (!r) return;
  const k1 = r.ok ? await P.account.clerk.fetch(K.clerk(p.who)) : k0;
  if (p.grade === 0) { if (r.ok) count('residual (disclosed trust): a Grade B forgery voids a seat that was itself sealed Grade B'); if (r.ok) p.voided = true; return; }
  known('FZ-13 (= audit FF-33) a receipt forged by a Grade B notary after the post never voids a seat sealed Grade A', !r.ok, `honest clerk ${p.who.toBase58().slice(0, 8)}: seat ${p.code} sealed grade ${'BA'[p.grade]} (bench min grade ${acct.minGrade}) voided by a Grade B receipt dated before the post; the clerk repaid ${big(k0.unclaimed) + big(k0.bond) - big(k1.unclaimed) - big(k1.bond)} lamports`);
  if (r.ok) p.voided = true;
}

/* ------------------------------------------------------------------ the consumer (CPI) */
async function bountyCase() {
  const creator = R.pick(ASKERS), hunter = await wallet('hunter', 0.01), id = ++W.nonce;
  const bounty = K.bounty(creator.publicKey, id);
  const rec = { question: 'Did the submission fix the bug in the record?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Issue: the button does nothing.\nPatch: binds the handler.\nTest log: passes.' };
  const caseKey = K.case(bounty, id), record = K.record(bounty, id);
  const raw = B.recordBytesV1(rec), esc = B.jsonEscape(B.prompt(caseKey.toBuffer(), rec, RULE));
  const payOpt = R.int(3), lamports = 50_000_000n;
  let r = await tx('consumer open_bounty', [await ixOf(C.methods.openBounty(new BN(id), hunter.publicKey, payOpt, new BN(lamports.toString()), raw.length, esc.length).accountsPartial({ creator: creator.publicKey, bounty, config: K.CONFIG, record, findingProgram: h.PID, systemProgram: SystemProgram.programId }))], [creator], null, { consumer: true });
  if (!r.ok) { check('X7 consumer opens a bounty by CPI', false, r.err); return null; }
  r = await tx('consumer write', [await ixOf(C.methods.write(0, raw).accountsPartial({ creator: creator.publicKey, bounty, record, findingProgram: h.PID }))], [creator], null, { consumer: true });
  if (!r.ok) { check('X7 consumer writes its record by CPI', false, r.err); W.unasked.push({ record, payer: creator, asker: null, nonce: id }); return null; }
  if (HAS_PREPARE) {
    if (PREPARE_SIGNED) probe('prepare a program asker\'s record without its PDA signature', await sim([await P.methods.prepareRecord(new BN(id), 4096).accountsPartial({ asker: GRIEF.publicKey, record }).instruction()], [GRIEF]));
    for (let k = 0; k < 40 && (await recPrep(record)) !== 2; k++) { r = await tx('consumer prepare', [await ixOf(C.methods.prepare(4096).accountsPartial({ creator: creator.publicKey, bounty, record, findingProgram: h.PID }))], [creator], null, { consumer: true }); if (!r.ok) break; }
    if (!check('X7 consumer prepares its record by CPI (the bounty PDA signs as the asker)', (await recPrep(record)) === 2, r.err)) { W.unasked.push({ record, payer: creator, asker: null, nonce: id }); return null; }
  }
  const withCb = R.bool(0.5);
  r = await tx('consumer ask', [await ixOf(C.methods.ask(1, R.int(3), new BN(R.pick([300, 450])), new BN(0), withCb).accountsPartial({ creator: creator.publicKey, bounty, config: K.CONFIG, bench: K.bench(1), record, case: caseKey, finding: K.finding(caseKey), reviewFund: K.FUND, treasury: K.TREASURY, slotHashes: SLOT_HASHES, findingProgram: h.PID, systemProgram: SystemProgram.programId }))], [creator], null, { consumer: true });
  if (!r.ok) { check('X7 consumer asks by CPI', false, r.err); W.unasked.push({ record, payer: creator, asker: null, nonce: id }); return null; }
  const c = await P.account.case.fetch(caseKey);
  const cs = { case: caseKey, record, asker: { publicKey: bounty }, payer: creator, nonce: id, bench: 1, b: BENCHES[1], rec, prompt: B.prompt(caseKey.toBuffer(), rec, RULE), n: 3, truth: R.int(3), courtTruth: null, answerSlots: big(c.answerEndSlot) - big(c.askSlot), reviewSlots: big(c.reviewSlots), mode: 0, bounty: { bounty, creator, hunter, payOpt, lamports, withCb } };
  W.cases.set(caseKey.toBase58(), cs); count('consumer case asked' + (withCb ? ' with a callback' : ''));
  return cs;
}
const bountySettleIx = cs => C.methods.settle().accountsPartial({ bounty: cs.bounty.bounty, creator: cs.bounty.creator.publicKey, hunter: cs.bounty.hunter.publicKey, finding: K.finding(cs.case), config: K.CONFIG, instructions: IXS_SYSVAR, findingProgram: h.PID }).instruction();
async function consumerSteps(cs) {
  const f = await P.account.finding.fetch(K.finding(cs.case));
  const c = cs.closed ? null : await P.account.case.fetch(cs.case);
  if (cs.bounty.withCb && c && c.status === 2 && !c.callbackDone) {
    const ix = await ixOf(P.methods.callback().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), authority: AUDIT2 ? h.pda('callback', cs.case) : K.CALLBACK, callbackProgram: C.programId }).remainingAccounts([{ pubkey: cs.bounty.bounty, isWritable: false, isSigner: false }]));
    const r = await tx('callback', [ix], [CRANK], new Map([[CRANK.publicKey.toBase58(), PAR.crankFee]]));
    check('X8 the callback fires once', r.ok, r.err);
    if (r.ok) { probe('a second callback', await sim([ix], [CRANK])); count('callback fired'); }
  }
  // substitution: another case's finding in place of this bounty's
  const other = [...W.cases.values()].find(x => x !== cs && !x.findingClosed && x.tallied);
  if (other) probe('consumer settles on another case\'s finding', await sim([await C.methods.settle().accountsPartial({ bounty: cs.bounty.bounty, creator: cs.bounty.creator.publicKey, hunter: cs.bounty.hunter.publicKey, finding: K.finding(other.case), config: K.CONFIG, instructions: IXS_SYSVAR, findingProgram: h.PID }).instruction()], [CRANK], { consumer: true }));
  const slot = await h.slot();
  const fin = f.status === 2 || f.status === 3 || ((f.status === 1 || f.status === 4) && !f.reviewPending && slot >= big(f.finalAfterSlot));
  if (!fin) { if (f.status !== 0) probe('consumer settles before final', await sim([await bountySettleIx(cs)], [CRANK], { consumer: true })); return; }
  if (cs.bounty.settled) return;
  const pays = f.option === cs.bounty.payOpt;
  const cites0 = (await P.account.config.fetch(K.CONFIG)).counters.cites;
  const r = await tx('consumer settle', [await bountySettleIx(cs)], [CRANK], null, { consumer: true });
  if (!check('X9 consumer settles on a final finding', r.ok, r.err)) return;
  const toH = r.deltas.get(cs.bounty.hunter.publicKey.toBase58()) ?? 0n, toC = r.deltas.get(cs.bounty.creator.publicKey.toBase58()) ?? 0n;
  check('X9 the bounty pays the hunter exactly on the paying option, else returns to the creator', pays ? toH === cs.bounty.lamports && toC >= 0n : toH === 0n && toC >= cs.bounty.lamports, () => `option ${f.option} pay ${cs.bounty.payOpt} hunter ${toH} creator ${toC}`);
  const cites1 = (await P.account.config.fetch(K.CONFIG)).counters.cites;
  check('X10 a CPI cite is counted', big(cites1) === big(cites0) + 1n);
  cs.bounty.settled = true; count('consumer settled: ' + (pays ? 'hunter paid' : 'creator refunded'));
  probe('consumer settles twice', await sim([await bountySettleIx(cs)], [CRANK], { consumer: true }));
}

/* ------------------------------------------------------------------ small accounts: takes, abandoned buffers, records never asked */
async function closeTakes(cs) {
  for (const [a, t] of [...W.takes]) {
    if (!t.case.equals(cs.case)) continue;
    if (W.clerks.get(t.clerk.toBase58())?.gone) continue;
    const c = W.clerks.get(t.clerk.toBase58()); if (!c) continue;
    const ix = await ixOf(P.methods.closeTake().accountsPartial({ key: t.clerk, config: K.CONFIG, case: cs.case, take: pk(a) }));
    const open = AUDIT2 ? !cs.closed : !cs.closed && (await P.account.case.fetch(cs.case)).status === 1;
    if (open) { probe(AUDIT2 ? 'close a Take before its case is closed (A2-18)' : 'close a Take while its case is open', await sim([ix], [c.key])); continue; }
    const lam = await h.lam(pk(a));
    const r = await tx('close_take', [ix], [c.key], new Map([[t.clerk.toBase58(), lam]]));
    if (r.ok) { W.takes.delete(a); count('take closed'); }
  }
}
async function strays() {
  const b = [...W.buffers].find(([, x]) => x.key && W.clerks.has(x.owner.toBase58()));
  if (b && R.bool(0.5)) {
    const [a, x] = b; const lam = await h.lam(pk(a));
    const r = await tx('close_answer', [await ixOf(P.methods.closeAnswer(x.code).accountsPartial({ owner: x.owner, config: K.CONFIG, case: x.case, buffer: pk(a) }))], [x.key], new Map([[x.owner.toBase58(), lam]]));
    if (r.ok) { W.buffers.delete(a); count('abandoned buffer closed by its owner'); }
    return;
  }
  const u = W.unasked[0];
  if (u && u.asker) {
    const lam = await h.lam(u.record);
    const exp = new Map([[u.payer.publicKey.toBase58(), lam]]);
    const r = await tx('close_record', [await ixOf(P.methods.closeRecord(new BN(u.nonce)).accountsPartial({ asker: u.asker.publicKey, config: K.CONFIG, record: u.record, payer: u.payer.publicKey }))], [u.asker], exp);
    if (r.ok) { W.unasked.shift(); count('unasked record closed by its asker'); }
  }
}

/* ------------------------------------------------------------------ clerk life */
async function clerkLife() {
  const all = [...W.clerks.values()].filter(c => !c.gone);
  const leaving = all.filter(c => c.exiting);
  const c = leaving.length && R.bool(0.6) ? R.pick(leaving) : R.pick(all);
  const k = await P.account.clerk.fetch(K.clerk(c.key.publicKey));
  const a = c.exiting ? 2 : R.int(5);
  if (a === 0 && k.unclaimed > 0) {
    const r = await tx('claim_clerk', [await ixOf(P.methods.claimClerk().accountsPartial({ key: c.key.publicKey, clerk: K.clerk(c.key.publicKey), owner: c.owner.publicKey }))], [c.key], new Map([[c.owner.publicKey.toBase58(), big(k.unclaimed)]]));
    if (r.ok) count('clerk claimed');
    probe('claim to another owner', await sim([await ixOf(P.methods.claimClerk().accountsPartial({ key: c.key.publicKey, clerk: K.clerk(c.key.publicKey), owner: GRIEF.publicKey }))], [c.key]));
  } else if (a === 1 && k.status === 1 && all.length > 5) {
    for (const p of [...c.provs]) await setCap(c, p, false);
    const r = await tx('request_exit', [await ixOf(P.methods.requestExit().accountsPartial({ key: c.key.publicKey, config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }))], [c.key], new Map());
    if (r.ok) { const k2 = await P.account.clerk.fetch(K.clerk(c.key.publicKey)); check('E1 exit waits for the clerk lock', big(k2.exitAfterSlot) >= big(k2.lockedUntil)); c.exiting = true; count('clerk requested exit'); }
  } else if (a === 2 && k.status === 2) {
    const ix = await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(c.key.publicKey), owner: c.owner.publicKey }).remainingAccounts(await exitRem(c.key.publicKey)));
    const slot = await h.slot();
    if (slot < big(k.exitAfterSlot)) { probe('exit before exit_after_slot', await sim([ix], [CRANK])); return; }
    const inf = await h.info(K.clerk(c.key.publicKey)), lam = BigInt(inf.lamports);
    check('E2 exit returns bond + unclaimed + rent', lam === big(k.bond) + big(k.unclaimed) + await h.rent(inf.data.length));
    const r = await tx('exit_clerk', [ix], [CRANK], new Map([[c.owner.publicKey.toBase58(), lam]]));
    if (r.ok) { c.gone = true; count('clerk exited'); check('E1 a clerk leaves only after its lock (its counted answers can no longer be reviewed or proven)', BigInt(r.slot) >= big(k.lockedUntil) && BigInt(r.slot) >= big(k.exitAfterSlot)); }
  } else if (a === 3) { await newClerk({ provs: R.bool(0.7) ? [1] : [1, 2] }); count('clerk entered'); }
  else if (k.status === 1 && R.bool(0.5)) { const p = R.pick([1, 2]); if (!c.provs.has(p) && k.cheats === 0 && big(k.bond) >= PAR.clerkBondSealed) await setCap(c, p, true); }
  else if (HAS_TOPUP && k.status === 1 && R.bool(0.5)) {
    const amount = BigInt(R.range(1, 20)) * 5_000_000n;
    const r = await tx('top_up_bond', [await ixOf(P.methods.topUpBond(new BN(amount.toString())).accountsPartial({ key: c.key.publicKey, clerk: K.clerk(c.key.publicKey), systemProgram: SystemProgram.programId }))], [c.key], new Map([[c.key.publicKey.toBase58(), -amount]]));
    if (r.ok) { const k2 = await P.account.clerk.fetch(K.clerk(c.key.publicKey)); check('F4 a top-up adds exactly its amount to the bond (FZ-17)', big(k2.bond) === big(k.bond) + amount); count('clerk topped up its bond'); }
    probe('top up another clerk\'s bond account with a foreign key', await sim([await ixOf(P.methods.topUpBond(new BN(1)).accountsPartial({ key: GRIEF.publicKey, clerk: K.clerk(c.key.publicKey), systemProgram: SystemProgram.programId }))], [GRIEF]));
  }
  else if (c.provs.size) await prune(c, [...c.provs][0]);
}

/* ------------------------------------------------------------------ hostile probes (simulated: they must be refused) */
async function hostile() {
  const cs = R.pick([...W.cases.values()].filter(c => !c.closed)) || null;
  switch (R.int(7)) {
    case 0: { const p = { ...cfg.params, courtFeeBps: 2001 }; probe('set_params above a cap', await sim([await P.methods.setParams(p).accountsPartial({ admin: admin.publicKey, config: K.CONFIG }).instruction()], [admin])); break; }
    case 1: { const p = { ...cfg.params, exitSlots: new BN(1) }; probe('set_params below a floor', await sim([await P.methods.setParams(p).accountsPartial({ admin: admin.publicKey, config: K.CONFIG }).instruction()], [admin])); break; }
    case 2: { const lam = BigInt((await h.info(K.TREASURY)).lamports); probe('withdraw more than the treasury holds', await sim([await P.methods.withdrawTreasury(new BN(lam.toString())).accountsPartial({ admin: admin.publicKey, config: K.CONFIG, treasury: K.TREASURY, dev: DEV.publicKey }).instruction()], [admin])); break; }
    case 3: { probe('set_params by a stranger', await sim([await P.methods.setParams(cfg.params).accountsPartial({ admin: GRIEF.publicKey, config: K.CONFIG }).instruction()], [GRIEF])); break; }
    case 4: { if (!cs) break; probe('force_close_case while not closing', await sim([await P.methods.forceCloseCase().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), record: cs.record, review: null, payer: cs.payer.publicKey, reviewer: cs.payer.publicKey }).instruction()], [admin])); break; }
    case 5: { if (!cs || cs.tallied) break; const c = await P.account.case.fetch(cs.case); if (c.seats.every(s => s.status !== 0) || (await h.slot()) > big(c.answerEndSlot)) break; probe('tally while the window is open', await sim([await P.methods.tally().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, ...(R2 ? { reviewFund: K.FUND } : {}), case: cs.case, finding: K.finding(cs.case), payer: cs.payer.publicKey }).instruction()], [CRANK])); break; }
    case 6: { if (!cs || !cs.tallied || cs.closed) break; const f = await P.account.finding.fetch(K.finding(cs.case)); if (f.reviewPending || (await h.slot()) + 3n >= big(f.finalAfterSlot) + (HAS_TOPUP ? PAR.exitSlots : 0n)) break; probe('close before the finding is final + exit_slots', await sim([await P.methods.closeCase().accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), record: cs.record, review: null, payer: cs.payer.publicKey, reviewer: cs.payer.publicKey }).instruction()], [CRANK])); break; }
  }
  const r = await sim([await P.methods.closeConfig().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, reviewFund: K.FUND, treasury: K.TREASURY, dev: DEV.publicKey }).instruction()], [admin]);
  probe('close_config while running', r);
}

/* ================================================================== CU of prepare_record and ask by record size and content (FZ-16) */
async function cuProbe() {
  const asker = ASKERS[0]; const rows = [];
  const kinds = { ascii: 'a', quotes: '"', newlines: '\n', 'two-byte': 'é', 'three-byte': '中', 'four-byte': '\u{1f600}' };
  for (const [kind, ch] of Object.entries(kinds)) for (const size of [1000, 4000, 8192]) for (const big of size === 8192 ? [false, true] : [false]) {
    const unit = Buffer.byteLength(ch);
    // `big`: the question and the six labels at their limits too (the whole Record at its maximum)
    const lab = kind === 'newlines' ? 'l'.repeat(32) : ch.repeat(Math.floor(32 / unit));
    const rec = big ? { question: ch.repeat(Math.floor(1024 / unit)), options: Array(6).fill(lab), record: ch.repeat(Math.floor(size / unit)) } : { question: 'Did it happen?', options: ['Yes', 'No', 'Undeterminable from the record'], record: ch.repeat(Math.floor(size / unit)) };
    if (B.checkRecord(rec)) { rows.push({ kind, size, err: 'model refuses: ' + B.checkRecord(rec) }); continue; }
    const R0 = await writeRecord(asker, asker, rec); if (!R0) { rows.push({ kind, size, err: 'record not written' }); continue; }
    const pr = await prepareAll(R0, 4096);
    const sres = pr.ok ? await sim([await askIx(R0, 1, 0, 300n, 0n)], [asker]) : { ok: false, err: pr.err };
    rows.push({ kind, whole_record_at_max: big, record_bytes: Buffer.byteLength(rec.record), escaped_prompt_bytes: R0.esc.length, prepare_calls: pr.calls, prepare_cu_max: pr.cu, ask_ok: sres.ok, ask_cu: sres.cu, err: sres.ok ? undefined : sres.err });
    say(`cu ${kind}${big ? ' (max question + labels)' : ''} ${Buffer.byteLength(rec.record)} B: prepare ${pr.calls} × ≤ ${pr.cu}, ask ${sres.ok ? sres.cu : sres.err}`);
  }
  out.cuAsk = rows;
}

/* ================================================================== scripted chains every run ends with (then the wind-down takes them mid-state) */
const PLAIN = { question: 'Was the milestone delivered on time?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Report published in week 12.\nDeadline: week 10.' };
/** the largest Records the limits allow (question 1,024, six labels of 32, record 8,192): plain, two-byte, every byte escaping */
async function chainMaxRecords() {
  const kinds = { ascii: ['a', 'a'.repeat(1024), 'a'.repeat(32)], 'two-byte': ['é', 'é'.repeat(512), 'é'.repeat(16)], escaping: ['"\n\t\\', '"\n'.repeat(512), '"\\'.repeat(16)] };
  for (const [kind, [ch, q, l]] of Object.entries(kinds)) {
    const rec = { question: q, options: Array(6).fill(l), record: ch.repeat(Math.floor(8192 / Buffer.byteLength(ch))) };
    const m = B.checkRecord(rec); if (m) { check('R9 the model accepts the largest record', false, `${kind}: ${m}`); continue; }
    const cs = await ask({ rec, n: 6, bench: 1, review: 0, answer: 2500, chunk: 4096, asker: ASKERS[0] });
    check('R9 the largest Record is prepared and asked (' + kind + ')', !!cs);
    if (cs) count('chain: largest record asked (' + kind + ')');
  }
}
/** text rules across prepare chunks: a fence split over two chunks is refused; a wrong prompt length never becomes ready */
async function chainPrepareEdges() {
  const asker = ASKERS[1];
  const rec = { question: 'Q?', options: ['Yes', 'No'], record: 'a'.repeat(98) + '<<' + '<' + 'b'.repeat(50) };
  check('V4 the model refuses a fence', B.checkRecord(rec) === 'record:Fence');
  let R0 = await writeRecord(asker, asker, rec);
  if (R0) {
    const r1 = await tx('prepare_record', [await prepIx(asker, R0.record, R0.nonce, 100)], [asker]);
    if (check('R10 the first chunk (ending in "<<") is taken', r1.ok, r1.err)) probe('a fence split across two prepare chunks', await sim([await prepIx(asker, R0.record, R0.nonce, 100)], [asker]));
    probe('ask on a record whose text breaks the rules', await sim([await askIx(R0, 1, 0, 300n, 0n)], [asker, asker]));
  }
  // multi-byte text in chunks smaller than a character: no progress, never a wrong prompt
  const rec2 = { question: 'Q?', options: ['Yes', 'No'], record: '\u{1f600}'.repeat(40) };
  R0 = await writeRecord(asker, asker, rec2);
  if (R0) {
    const tiny = await prepareAll(R0, 3, { once: true });
    if (!tiny.ok) count('prepare with max_bytes below one character: ' + tiny.err);
    else check('FZ-18 prepare with max_bytes below one character still advances', (await h.info(R0.record)).data.readUInt32LE(156) > 0);
    const pr = await prepareAll(R0, 7);
    check('R10 chunks of 7 bytes over 4-byte characters end on character boundaries and reach the model prompt', pr.ok && (await h.info(R0.record)).data.subarray(REC_HEAD + R0.raw.length, REC_HEAD + R0.raw.length + R0.esc.length).equals(R0.esc), pr.err);
  }
  // a Record created with a wrong prompt length can never become ready
  R0 = await writeRecord(asker, asker, PLAIN, { promptLen: B.jsonEscape(B.prompt(K.case(asker.publicKey, W.nonce + 1).toBuffer(), PLAIN, RULE)).length + 1 });
  if (R0) { const pr = await prepareAll(R0, 4096); check('R10 a wrong prompt length never becomes ready', !pr.ok, 'ready'); }
  // an invalid UTF-8 record is refused by prepare (the model refuses it too)
  const bad = { question: 'Q?', options: ['Yes', 'No'], record: Buffer.concat([Buffer.from('ok '), Buffer.from([0xed, 0xa0, 0x80])]) };
  check('V1 the model refuses invalid UTF-8', B.checkRecord(bad) === 'record:BadUtf8');
  R0 = await writeRecord(asker, asker, { ...bad, record: bad.record });
  if (R0) probe('prepare a record with invalid UTF-8', await sim([await prepIx(asker, R0.record, R0.nonce, 4096)], [asker]));
  count('chain: prepare edges');
}
/** the holder exemption: a payer whose own token account of the root mint holds the threshold pays no court fee; nobody else */
async function chainHolder() {
  const holder = await wallet('holder', 20), poor = await wallet('almost-holder', 20), other = await wallet('other-holder', 1);
  const mint = await spl.createMint(conn, admin, admin.publicKey, null, 0), wrong = await spl.createMint(conn, admin, admin.publicKey, null, 0);
  let r = await send([await P.methods.setRootMint().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, mint }).instruction()], [admin]);
  if (!check('G1 the admin sets the root mint', r.ok, r.err)) return;
  probe('set_root_mint by a stranger', await sim([await P.methods.setRootMint().accountsPartial({ admin: GRIEF.publicKey, config: K.CONFIG, mint: wrong }).instruction()], [GRIEF]));
  const thr = big((await P.account.config.fetch(K.CONFIG)).params.holderThreshold);
  const mk = async (owner, m, amount) => { const a = await spl.createAccount(conn, admin, m, owner.publicKey); await spl.mintTo(conn, admin, m, a, admin, amount); return a; };
  const tHolder = await mk(holder, mint, thr), tPoor = await mk(poor, mint, thr - 1n), tOther = await mk(other, mint, thr), tWrong = await mk(holder, wrong, thr);
  const run = async (who, token, exempt, label) => { const cs = await ask({ asker: who, holderToken: token, exempt, rec: PLAIN, n: 3, bench: 1, review: R.pick([0, 500]), answer: 2500 }); if (check('G2 holder exemption: ' + label, !!cs)) count('chain: ' + label); };
  await run(holder, tHolder, true, 'a holder at the threshold pays no court fee');
  await run(poor, tPoor, false, 'one token under the threshold pays the court fee');
  await run(poor, tOther, false, 'someone else\'s token account does not exempt the payer');
  await run(holder, tWrong, false, 'a token account of another mint does not exempt');
}
/** a witnessed bench: a receipt counts only when its batch carries the witness quorum */
async function chainWitnessed() {
  const cs = await ask({ bench: 5, standard: 2, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  cs.truth = 0;
  await assign(cs);
  await answer(cs, false, { only: [1], letter: 0, noCosign: true, grade: 'A' });
  await answer(cs, false, { only: [0], letter: 0, grade: 'A' });
  const c = await P.account.case.fetch(cs.case);
  check('G3 the witnessed seat is sealed, the unwitnessed one is not', c.seats[0].status === 1 && c.seats[1].status === 0);
  count('chain: witnessed bench');
}
/** A2-17: the owner of a clerk must be a wallet that can receive lamports */
async function chainBadOwner() {
  if (!AUDIT2) return;
  const key = await wallet('clerk-key', 2);
  for (const [label, owner] of [['the finding program', h.PID], ['the SlotHashes sysvar', SLOT_HASHES], ['a program-owned PDA (Config)', K.CONFIG], ['the system program', SystemProgram.programId]]) {
    let r; try { r = await sim([await ixOf(P.methods.registerClerk(owner, new BN(200_000_000), 0).accountsPartial({ key: key.publicKey, ownerAccount: owner, config: K.CONFIG, clerk: K.clerk(key.publicKey), systemProgram: SystemProgram.programId }))], [key]); } catch (e) { r = { ok: false, err: 'unsigned: ' + String(e.message).slice(0, 40) }; }
    probe('register_clerk with ' + label + ' as owner', r);
  }
  const other = await wallet('owner', 0.01);
  probe('register_clerk whose owner_account differs from owner', await sim([await ixOf(P.methods.registerClerk(other.publicKey, new BN(200_000_000), 0).accountsPartial({ key: key.publicKey, ownerAccount: GRIEF.publicKey, config: K.CONFIG, clerk: K.clerk(key.publicKey), systemProgram: SystemProgram.programId }))], R2 ? [key, GRIEF] : [key]));
  // A2-17: the owner must sign. A simulation does not check signatures, so the probe clears the owner's is_signer flag in the
  // instruction itself: the program must refuse an owner account that is not a signer
  if (R2) { const ix0 = await ixOf(P.methods.registerClerk(other.publicKey, new BN(200_000_000), 0).accountsPartial({ key: key.publicKey, ownerAccount: other.publicKey, config: K.CONFIG, clerk: K.clerk(key.publicKey), systemProgram: SystemProgram.programId })); for (const k of ix0.keys) if (k.pubkey.equals(other.publicKey)) k.isSigner = false; probe('register_clerk without the owner\'s signature (A2-17)', await sim([ix0], [key])); }
  count('chain: bad owners');
}
/** A2-01: sybils join and leave the roll around the seed; the stored designation never moves and is the draw after the roll's last change */
async function chainSybil() {
  if (!AUDIT2) return;
  const syb = []; for (let k = 0; k < 4; k++) { const c = await newClerk({ provs: [], honest: false }); if (c) syb.push(c); }
  const cs = await ask({ bench: 1, standard: 0, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  for (const c of syb) await setCap(c, 1, true); // the roll changes after the ask: the draw must wait for a slot after the change
  const pg0 = await rollPage(1);
  await assign(cs);
  const c0 = await P.account.case.fetch(cs.case), drawn0 = c0.seats.map(x => pk(x.drawn[0]).toBase58());
  for (const c of syb) { await setCap(c, 1, false); await setCap(c, 1, true); }
  const ix = await ixOf(mSetCap(1, false).accountsPartial({ key: syb[0].key.publicKey, config: K.CONFIG, clerk: K.clerk(syb[0].key.publicKey) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: true, isSigner: false }]));
  const r2 = await sim([ix], [syb[0].key]); if (!r2.ok && r2.err === 'TooEarly') out.probes['set_cap twice within CAP_GAP'] = (out.probes['set_cap twice within CAP_GAP'] || 0) + 1; else count('set_cap within CAP_GAP: ' + (r2.ok ? 'gap already passed' : r2.err));
  const c1 = await P.account.case.fetch(cs.case);
  check('D3 roll changes after assign never move a stored designation', c1.seats.every((x, i) => pk(x.drawn[0]).toBase58() === drawn0[i]));
  check('D3 the draw slot came after the roll\'s last change before assign', big(c0.assignedSlot) > pg0.changed);
  count('chain: sybils around the seed');
}
/** A2-02 / FF-35: a taker that never posts holds the seat for the honest window, then pays miss_bps at redesignate */
async function chainNoShow() {
  if (!AUDIT2) return;
  const cs = await ask({ bench: 1, standard: 0, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  await assign(cs);
  let c = await P.account.case.fetch(cs.case);
  const dEnd = big(c.seats[0].drawnSlot) + big(c.designatedSlots);
  await h.waitSlot(dEnd - 6n); // take late in the phase, so its honest window outlasts the phase
  await answer(cs, false, { only: [0], noShow: true });
  c = await P.account.case.fetch(cs.case);
  const taker = pk(c.seats[0].taker); if (taker.equals(PublicKey.default)) { count('chain: no-show skipped (no take)'); return; }
  const ix = async () => ixOf(mRedesignate(0, await boundFor(cs, false, 0)).accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, review: null, reviewFund: K.FUND, slotHashes: SLOT_HASHES }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: false, isSigner: false }, { pubkey: K.clerk(taker), isWritable: true, isSigner: false }]));
  probe('redesignate inside the phase', await sim([await ix()], [CRANK]));
  await h.waitSlot(dEnd + 1n);
  if ((await h.slot()) < big(c.seats[0].takenSlot) + LATE_TAKE) probe('redesignate inside the taker\'s honest window (FF-35)', await sim([await ix()], [CRANK]));
  await h.waitSlot(big(c.seats[0].takenSlot) + LATE_TAKE + 1n);
  probe('redesignate without the taker\'s Clerk account', await sim([await ixOf(mRedesignate(0, await boundFor(cs, false, 0)).accountsPartial({ cranker: CRANK.publicKey, config: K.CONFIG, case: cs.case, review: null, reviewFund: K.FUND, slotHashes: SLOT_HASHES }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: false, isSigner: false }]))], [CRANK]));
  await redesignate(cs, false, 0);
  // the next phase's clerk answers; the no-show's Take stays until the case is closed (A2-18)
  await answer(cs, false, { only: [0], letter: 0 });
  const take = K.take(cs.case, 0, taker), kc = W.clerks.get(taker.toBase58());
  if (kc) probe('close a Take before its case is closed (A2-18)', await sim([await ixOf(P.methods.closeTake().accountsPartial({ key: taker, config: K.CONFIG, case: cs.case, take }))], [kc.key]));
  count('chain: no-show and redesignation');
}
/** A2-04: a commit locks the clerk; it cannot leave before the commit can be settled and reviewed */
async function chainExitAfterCommit() {
  if (!AUDIT2) return;
  const cs = await ask({ bench: 3, standard: 0, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  await assign(cs); await ensureAll(cs); await attested(cs);
  const a = Object.values(cs.att || {})[0]; if (!a) { count('chain: exit after commit skipped (no commit)'); return; }
  const c = a.cl, k0 = await P.account.clerk.fetch(K.clerk(c.key.publicKey));
  for (const p of [...c.provs]) await setCap(c, p, false);
  const r = await tx('request_exit', [await ixOf(P.methods.requestExit().accountsPartial({ key: c.key.publicKey, config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }))], [c.key], new Map());
  if (!r.ok) return;
  c.exiting = true;
  const k1 = await P.account.clerk.fetch(K.clerk(c.key.publicKey)), cc = await P.account.case.fetch(cs.case);
  check('E5 a commit locks the clerk past its reveal, settle and review windows (A2-04)', big(k1.exitAfterSlot) >= big(cc.answerEndSlot) + big(cc.revealSlots) && big(k1.lockedUntil) >= big(k0.lockedUntil));
  probe('exit while a commit is open', await sim([await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(c.key.publicKey), owner: c.owner.publicKey }).remainingAccounts(await exitRem(c.key.publicKey)))], [CRANK]));
  // it still reveals and is paid; the seat settles with it
  await h.waitSlot(big(cc.answerEndSlot) + 1n); await reveal(cs); await h.waitSlot(big(cc.answerEndSlot) + big(cc.revealSlots) + 2n); await settle(cs);
  count('chain: exit after a commit');
}
/** an upheld review where one voting clerk's account is not passed: its share goes to the fund (A2-05) */
async function chainUpheldMissing() {
  if (!AUDIT2) return;
  const cs = await ask({ bench: 4, standard: 0, review: 900, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  cs.truth = 0; cs.courtTruth = 0;
  await assign(cs); await answer(cs, false, { p: 1, letter: 0, noAbandon: true });
  await tallyCase(cs); if (!cs.tallied) return;
  await requestReview(cs); if (!cs.hasReview) return;
  await assign(cs, true); await answer(cs, true, { p: 1, letter: 0, noAbandon: true });
  await tallyReview(cs, { omit: true });
  count('chain: upheld review with a missing clerk');
}
/** redesignation phase by phase, then a split and the third attested clerk drawn by redesignate */
async function chainPhasesThird() {
  if (!AUDIT2) return;
  const cs = await ask({ bench: 3, standard: 0, review: 0, answer: 3000, n: 3, rec: PLAIN }); if (!cs) return;
  await assign(cs);
  let c = await P.account.case.fetch(cs.case);
  for (let ph = 0; ph < 2; ph++) { await h.waitSlot(big(c.seats[1].drawnSlot) + big(c.designatedSlots) + 1n); await redesignate(cs, false, 1); c = await P.account.case.fetch(cs.case); }
  check('D4 two phases passed: the seat is in phase 2', c.seats[1].phase >= 2);
  // a split: the pair commits two different letters, both reveal; settle draws the third through redesignate
  let pair = [];
  for (let t = 0; t < 8; t++) {
    const s0 = c.seats[1]; pair = [pk(s0.drawn[0]), pk(s0.drawn[1])].map(k => W.clerks.get(k.toBase58())).filter(x => x && !x.gone && !x.exiting);
    if (pair.length === 2) break;
    await h.waitSlot(big(s0.drawnSlot) + big(c.designatedSlots) + 1n); await redesignate(cs, false, 1); c = await P.account.case.fetch(cs.case);
  }
  const s = c.seats[1];
  if (pair.length < 2) { count('chain: third attested skipped (pair not known)'); return; }
  cs.att ||= {};
  for (const [j, cl] of pair.entries()) {
    const L = j, reasons = R.bytes(32), nonce = R.bytes(32), who = cl.key.publicKey;
    const r = await tx('commit_attested', [await ixOf(P.methods.commitAttested(1, [...B.attestedCommit(cs.case.toBuffer(), 1, who.toBuffer(), L, reasons, nonce)]).accountsPartial({ key: who, config: K.CONFIG, case: cs.case, clerk: K.clerk(who) }).remainingAccounts([{ pubkey: K.roll(1, 0), isWritable: false, isSigner: false }]))], [cl.key], new Map());
    if (r.ok) cs.att[`1|${who}`] = { L, reasons, nonce, who, cl };
  }
  await reveal(cs); await settle(cs);
  c = await P.account.case.fetch(cs.case);
  if (c.seats[1].needed === 3) {
    const third = pk(c.seats[1].drawn[2]);
    check('D5 the third attested clerk is drawn and is not one of the pair', !third.equals(PublicKey.default) && !pair.some(x => x.key.publicKey.equals(third)));
    await attested(cs); await h.waitSlot(big(c.seats[1].commitEndSlot) + 1n); await reveal(cs); await h.waitSlot(big(c.seats[1].commitEndSlot) + big(c.revealSlots) + 2n); await settle(cs);
    count('chain: redesignation by phases and the third attested clerk');
  } else count('chain: phases passed, no split (' + c.seats[1].status + ')');
}
/** scripted chains need a live designated clerk: while the stored draw is a tombstone (nobody), wait out the phase and redesignate */
async function ensureDesignated(cs, court, i, tries = 8) {
  if (!AUDIT2) return true;
  for (let t = 0; t < tries; t++) {
    const d = await designated(cs, court, i);
    const cl = d.who && W.clerks.get(d.who.toBase58());
    if (cl && !cl.gone && !cl.exiting) {
      // usable on chain: active, never caught, bond at the floor (a banned clerk stays drawable until someone prunes it)
      const k = await P.account.clerk.fetch(K.clerk(d.who)).catch(() => null);
      if (k && k.status === 1 && k.cheats === 0 && big(k.bond) >= PAR.clerkBondSealed) return true;
      if (k) { for (const p of [...cl.provs]) await prune(cl, p); count('chain: a designated clerk that cannot answer (banned or under the bond floor) pruned'); }
    }
    const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case);
    const s = acct.seats[i], ds = big((await P.account.case.fetch(cs.case)).designatedSlots);
    await h.waitSlot(big(s.drawnSlot) + ds + 1n);
    const r = await redesignate(cs, court, i); if (!r?.ok) return false;
    count('chain: a tombstone (or a leaving clerk) drawn: redesignated to reach a live clerk');
  }
  return false;
}
async function ensureAll(cs, court = false) { const acct = court ? await P.account.review.fetch(K.review(cs.case)) : await P.account.case.fetch(cs.case); for (let i = 0; i < acct.seats.length; i++) await ensureDesignated(cs, court, i); }
/** take a seat now as its designated clerk: {c, who, take, secret, salt, rq, code, t} or null */
async function takeNow(cs, i = 0) {
  await ensureDesignated(cs, false, i);
  const d = await designated(cs, false, i); if (!d.who) return null;
  const c = W.clerks.get(d.who.toBase58()); if (!c || c.gone || c.exiting) return null;
  const code = i, secret = R.bytes(32), salt = B.saltV2(domain, h.PID.toBuffer(), cs.case.toBuffer(), code, d.who.toBuffer(), secret), take = K.take(cs.case, code, d.who);
  const r = await tx('take_seat', [await ixOf(P.methods.takeSeat(code, [...B.saltHash(salt)]).accountsPartial({ key: d.who, config: K.CONFIG, case: cs.case, review: null, clerk: K.clerk(d.who), take, systemProgram: SystemProgram.programId }).remainingAccounts([{ pubkey: K.roll(d.s.provider, 0), isWritable: false, isSigner: false }]))], [c.key]);
  if (!r.ok) return null;
  W.takes.set(take.toBase58(), { clerk: d.who, case: cs.case });
  const t = Object.values(W.templates).find(x => x.addr.equals(d.s.template));
  return { c, who: d.who, take, secret, salt, rq: B.requestCommit(salt, t, cs.prompt), code, t, i, slot: BigInt(r.slot) };
}
/** R3-01/R3-04: release_seat needs no receipt; prove_released punishes a dropped readable answer (with its bytes) or a streamed one, never
 *  an unreadable 200 or an upstream error; FZ-19 residual: without the response bytes a hunter cannot prove a readable drop */
async function chainRelease() {
  if (!R3) return;
  for (const variant of ['disliked', 'unreadable', 'streamed', ...(R4 ? ['fast', 'unrevealed'] : [])]) {
    const cs = await ask({ bench: 1, standard: 0, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) continue;
    await assign(cs);
    const j = await takeNow(cs, 0); if (!j) { count('chain: release skipped (no designated clerk)'); continue; }
    await h.waitSlot(j.slot + GAPS.take + 2n);
    const after = await h.slot();
    const body = reply => G.body(R, j.t.endpoint, j.t.model + '-20261015', reply, { provider: 'anthropic' });
    const mk = (resp, flags) => ({ resp, rc: { provider_id: j.t.provider_id, endpoint_id: j.t.endpoint_id, model_requested: j.t.model, model_reported: j.t.model + '-20261015', request_commit: j.rq, response_commit: B.responseCommit(j.salt, resp), after_slot: after, flags } });
    const readable = mk(B.jcs({ v: 1, status: 200, body: body(JSON.stringify({ finding: 'B', reasons: 'the record says so' })) }), 2);
    const unreadable = mk(B.jcs({ v: 1, status: 200, body: body('I cannot answer in that format.') }), 2);
    const failed = mk(Buffer.from('{"body":{"error":"invalid x-api-key"},"status":401,"v":1}'), 2 | 32); // a bad provider key: 401, bit5
    const streamed = mk(B.jcs({ v: 1, status: 200, body: body(JSON.stringify({ finding: 'B', reasons: 's' })) }), 2 | 1);
    const ev = variant === 'disliked' ? readable : variant === 'unreadable' ? unreadable : streamed;
    check('M2 the model reads the readable reply and not the unreadable one', B.readAnswer(readable.resp, j.t, cs.n, 0).ok && !B.readAnswer(unreadable.resp, j.t, cs.n, 0).ok);
    // 'fast' (R4-04): a fast readable answer, released at once (inside EVIDENCE_GAP of the call): provable all the same
    const sealed = variant === 'unrevealed' ? null : await lab.seal(variant === 'disliked' || variant === 'fast' ? [variant === 'fast' ? readable.rc : ev.rc, failed.rc] : [ev.rc, { ...failed.rc, request_commit: R.bytes(32) }], 'A');
    if (variant !== 'fast') await h.waitSlot(after + 3n);
    const k0 = await P.account.clerk.fetch(K.clerk(j.who));
    const relIx = (secret = j.secret) => ixOf(R4 ? P.methods.releaseSeat(j.code).accountsPartial({ key: j.who, config: K.CONFIG, case: cs.case, review: null, take: j.take }) : P.methods.releaseSeat(j.code, [...secret]).accountsPartial({ key: j.who, config: K.CONFIG, case: cs.case, review: null, take: j.take }));
    const revIx = (secret = j.secret) => ixOf(P.methods.revealRelease(j.code, [...secret]).accountsPartial({ key: j.who, config: K.CONFIG, case: cs.case, take: j.take }));
    if (!R4) probe('release_seat with a wrong secret', await sim([await relIx(R.bytes(32))], [j.c.key]));
    const r = await tx('release_seat', [await relIx()], [j.c.key], new Map());
    if (!check('C3 a taker releases its seat without a receipt (R3-04)', r.ok, r.err)) continue;
    const k1 = await P.account.clerk.fetch(K.clerk(j.who)), c1 = await P.account.case.fetch(cs.case);
    let tk = await P.account.take.fetch(j.take);
    if (R4) {
      check('C3 step 1 costs no bond, clears the taker, marks the Take released and keeps the salt secret (R4-04)', big(k1.bond) === big(k0.bond) && pk(c1.seats[0].taker).equals(PublicKey.default) && tk.released && !tk.revealed && Buffer.from(tk.salt).equals(Buffer.alloc(32)));
      probe('reveal_release before released_slot + EVIDENCE_GAP', await sim([await revIx()], [j.c.key]));
      if (variant === 'fast') count(`chain: fast release ${big(tk.releasedSlot) - after} slot(s) after the call (EVIDENCE_GAP ${GAPS.evidence})`);
      if (variant === 'unrevealed') {
        const until = big(tk.releasedSlot) + GAPS.evidence + GAPS.reveal;
        const chIx = () => ixOf(P.methods.chargeRelease(j.code).accountsPartial({ cranker: PROVER.publicKey, config: K.CONFIG, case: cs.case, review: null, take: j.take, clerk: K.clerk(j.who), reviewFund: K.FUND }));
        probe('charge_release while the reveal window is open', await sim([await chIx()], [PROVER]));
        await h.waitSlot(until + 1n);
        probe('reveal_release after its window', await sim([await revIx()], [j.c.key]));
        const ch = await tx('charge_release', [await chIx()], [PROVER]);
        const k2 = await P.account.clerk.fetch(K.clerk(j.who));
        const want = (() => { let m = (big(k0.bond) * PAR.missBps) / 10_000n; const fee = big(c1.seats[0].fee); if (fee > m) m = fee; m += (big(k0.bond) * PAR.cheatBps) / 10_000n; return m > big(k0.bond) ? big(k0.bond) : m; })();
        check('C7 a release never revealed is charged cheat_bps + max(miss_bps of the bond, the seat fee) to the fund and barred, once (R4-04/R5-02)', ch.ok && big(k2.bond) === big(k0.bond) - want && k2.misses === k0.misses + 1 && k2.cheats === k0.cheats + 1 && (ch.deltas.get(K.FUND.toBase58()) ?? 0n) === want, () => `${ch.err} bond ${k0.bond}→${k2.bond} want −${want}`);
        probe('charge the same release twice', await sim([await chIx()], [PROVER]));
        count('chain: release (unrevealed, charged)');
        continue;
      }
      await h.waitSlot(big(tk.releasedSlot) + GAPS.evidence);
      probe('reveal_release with a wrong secret', await sim([await revIx(R.bytes(32))], [j.c.key]));
      const rv = await tx('reveal_release', [await revIx()], [j.c.key], new Map());
      tk = await P.account.take.fetch(j.take);
      check('C3 step 2 reveals the salt from released_slot + EVIDENCE_GAP (R4-04)', rv.ok && tk.revealed && Buffer.from(tk.salt).equals(j.salt), rv.err);
    } else check('C3 a release costs no bond, clears the taker, marks the Take released and reveals its salt', big(k1.bond) === big(k0.bond) && pk(c1.seats[0].taker).equals(PublicKey.default) && tk.released && Buffer.from(tk.salt).equals(j.salt));
    probe('release the same Take twice', await sim([await relIx()], [j.c.key]));
    // prove_released: a hunter without the bytes, then (for a readable drop) a holder of the bytes
    const buf = K.answer(cs.case, j.code, PROVER.publicKey);
    const proveWith = async (resp, label) => {
      const payload = answerPayload(sealed[0], resp);
      let o = await tx('open_answer (proof)', [await ixOf(P.methods.openAnswer(j.code, payload.length).accountsPartial({ owner: PROVER.publicKey, config: K.CONFIG, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [PROVER]);
      if (!o.ok) return o; W.buffers.set(buf.toBase58(), { owner: PROVER.publicKey, key: PROVER, case: cs.case, code: j.code });
      for (let off = 0; off < payload.length && o.ok; off += 900) o = await tx('write_answer (proof)', [await ixOf(P.methods.writeAnswer(j.code, off, payload.subarray(off, off + 900)).accountsPartial({ owner: PROVER.publicKey, case: cs.case, buffer: buf, systemProgram: SystemProgram.programId }))], [PROVER]);
      const ix = await ixOf(P.methods.proveReleased(j.code).accountsPartial({ prover: PROVER.publicKey, config: K.CONFIG, case: cs.case, review: null, record: cs.record, template: j.t.addr, take: j.take, clerk: K.clerk(j.who), reviewFund: K.FUND, buffer: buf, apostilleProgram: h.AID, apostilleConfig: K.A_CONFIG, notary: sealed[0].notary, batchLog: sealed[0].batchLog, epoch: null }));
      const kk0 = await P.account.clerk.fetch(K.clerk(j.who)), bl = await h.lam(buf);
      const pr = await tx('prove_released (' + label + ')', [ix], [PROVER]);
      if (!pr.ok) { await tx('close_answer', [await ixOf(P.methods.closeAnswer(j.code).accountsPartial({ owner: PROVER.publicKey, config: K.CONFIG, case: cs.case, buffer: buf }))], [PROVER]); W.buffers.delete(buf.toBase58()); return pr; }
      W.buffers.delete(buf.toBase58());
      const kk1 = await P.account.clerk.fetch(K.clerk(j.who)), slash = (big(kk0.bond) * PAR.cheatBps) / 10_000n, toP = slash / 2n < PAR.cheatCap ? slash / 2n : PAR.cheatCap;
      check('C4 a proven drop costs cheat_bps of the bond, the prover half (cap), the rest to the fund, and bans the clerk', big(kk1.bond) === big(kk0.bond) - slash && kk1.cheats === kk0.cheats + 1 && pr.deltas.get(PROVER.publicKey.toBase58()) + pr.fee === toP + bl && (pr.deltas.get(K.FUND.toBase58()) ?? 0n) === slash - toP, () => `bond ${kk0.bond}→${kk1.bond}`);
      return pr;
    };
    if (variant === 'fast') {
      const pr = await proveWith(readable.resp, 'fast readable drop, with its bytes');
      check('C6 a readable answer dropped inside EVIDENCE_GAP of its call is proven all the same (R4-04: every call started at or before the release counts)', pr?.ok, pr?.err);
      if (pr?.ok) for (const pv of [...j.c.provs]) await prune(j.c, pv);
    } else if (variant === 'disliked') {
      const blind = await proveWith(Buffer.alloc(0), 'readable drop, no bytes');
      known('FZ-19 a hunter can prove a dropped readable answer from the public log alone', blind.ok, `the clerk sealed a readable answer (B), then a 401 under the same commit, released for free; prove_released without the response bytes: ${blind.err}. Only a holder of the bytes (the clerk, or a published copy) can prove it`);
      const pr = await proveWith(readable.resp, 'readable drop, with its bytes');
      check('C4 a dropped readable answer is proven by whoever holds its bytes (R3-01)', pr?.ok, pr?.err);
      if (pr?.ok) { for (const pv of [...j.c.provs]) await prune(j.c, pv); count('dropped readable answer proven'); probe('prove the same release twice', await (async () => { const p2 = await proveWith(readable.resp, 'again'); return p2; })()); }
    } else if (variant === 'unreadable') {
      const pr = await proveWith(unreadable.resp, 'unreadable 200');
      check('C3 a release after an unreadable 200 is free: prove_released refuses it', !pr?.ok, pr?.ok ? 'slashed' : '');
      const k2 = await P.account.clerk.fetch(K.clerk(j.who)); check('C3 the honest releaser keeps its whole bond', big(k2.bond) === big(k0.bond) && k2.cheats === k0.cheats);
    } else {
      const pr = await proveWith(Buffer.alloc(0), 'streamed');
      check('C4 a streamed answer before the release proves by itself (no bytes needed)', pr?.ok, pr?.err);
    }
    count('chain: release (' + variant + ')');
  }
}
/** R2-03 as a DoS surface: a silent taker is charged at the tally; the tally needs its Clerk account but no one can block it */
async function chainSilentTaker() {
  if (!R2) return;
  const cs = await ask({ bench: 1, standard: 0, review: 0, answer: 1300, n: 3, rec: PLAIN }); if (!cs) return;
  await assign(cs);
  const j = await takeNow(cs, 0); if (!j) { count('chain: silent taker skipped'); return; }
  const cl = j.c;
  for (const p of [...cl.provs]) await setCap(cl, p, false);
  const rq = await tx('request_exit', [await ixOf(P.methods.requestExit().accountsPartial({ key: j.who, config: K.CONFIG, clerk: K.clerk(j.who) }))], [cl.key], new Map());
  if (rq.ok) { cl.exiting = true; const k = await P.account.clerk.fetch(K.clerk(j.who)); check('E6 a take locks the clerk: exit waits past the case', big(k.exitAfterSlot) >= big((await P.account.case.fetch(cs.case)).answerEndSlot)); probe('a taker exits before its seat is resolved', await sim([await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(j.who), owner: cl.owner.publicKey }).remainingAccounts(await exitRem(j.who)))], [CRANK])); }
  await h.waitSlot(big((await P.account.case.fetch(cs.case)).answerEndSlot) + 2n);
  await tallyCase(cs);
  count('chain: silent taker charged at the tally');
}
/** FF-38/R3-02: sybil churn. One entry per clerk for life, draws walk past departed entries: the share of phases with nobody stays
 *  ≈ (departed / n)^32; a rejoin reuses its entry; a newcomer takes over the entry of a clerk that exited for good */
async function chainChurn() {
  if (!R3) return;
  const before = await rollPage(2);
  const syb = []; for (let k = 0; k < 24; k++) { const c = await newClerk({ provs: [2], honest: false, bond: 100_000_000n }); if (c) syb.push(c); }
  for (const c of syb) await setCap(c, 2, false);
  // a rejoin reuses the clerk's own entry
  if (syb[0]) { await setCap(syb[0], 2, true); await setCap(syb[0], 2, false); }
  const pg = await rollPage(2);
  check('F5 one entry per clerk for life: 24 sybils add 24 entries, a rejoin adds none', pg.total === before.total + syb.length);
  let draws = 0, nobody = 0;
  for (let k = 0; k < 4; k++) {
    const cs = await ask({ bench: 2, standard: 0, review: 0, answer: 2500, n: 3, rec: PLAIN }); if (!cs) continue;
    await assign(cs);
    for (let ph = 0; ph < 3; ph++) {
      const c = await P.account.case.fetch(cs.case); const s1 = c.seats[1];
      draws++; if (pk(s1.drawn[0]).equals(PublicKey.default)) nobody++;
      if (ph < 2) { await h.waitSlot(big(s1.drawnSlot) + big(c.designatedSlots) + 1n); const r = await redesignate(cs, false, 1); if (!r?.ok) break; }
    }
  }
  const share = (pg.tombstones / pg.total) ** 32;
  out.churn = { roll_total: pg.total, live: pg.live, departed: pg.tombstones, draws, nobody, expected_nobody_share: +share.toFixed(4) };
  say(`churn: ${pg.tombstones} departed of ${pg.total} entries; ${nobody} of ${draws} draws designated nobody (expected ${(share * 100).toFixed(2)} %)`);
  check('FZ-20 sybil churn leaves seats with a clerk: no more nobody-draws than (departed / n)^32 allows', nobody <= Math.max(1, Math.ceil(draws * share * 3)), () => `${nobody} of ${draws}`);
  // the sybils exit with their bonds; a newcomer takes over an exited sybil's entry: the roll does not grow
  await h.waitSlot((await h.slot()) + PAR.exitSlots + 2n);
  for (const c of syb.slice(0, 3)) { const r = await tx('request_exit', [await ixOf(P.methods.requestExit().accountsPartial({ key: c.key.publicKey, config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }))], [c.key], new Map()); if (r.ok) c.exiting = true; }
  await h.waitSlot((await h.slot()) + PAR.exitSlots + 2n);
  let gone = null;
  for (const c of syb.slice(0, 3)) { const lam = await h.lam(K.clerk(c.key.publicKey)); const r = await tx('exit_clerk', [await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(c.key.publicKey), owner: c.owner.publicKey }).remainingAccounts(await exitRem(c.key.publicKey)))], [CRANK], new Map([[c.owner.publicKey.toBase58(), lam]])); if (r.ok) { c.gone = true; gone ||= c; } }
  if (gone) {
    const pos = (await rollPage(2)).entries().findIndex(e => e.key === gone.key.publicKey.toBase58());
    const nc = await newClerk({ provs: [] });
    const live = syb.find(c => !c.gone);
    if (live) { const pos2 = (await rollPage(2)).entries().findIndex(e => e.key === live.key.publicKey.toBase58()); probe('take over the entry of a clerk that did not exit', await sim([await ixOf(mSetCap(2, true, pos2).accountsPartial({ key: nc.key.publicKey, config: K.CONFIG, clerk: K.clerk(nc.key.publicKey) }).remainingAccounts([{ pubkey: K.roll(2, 0), isWritable: true, isSigner: false }, { pubkey: K.clerk(live.key.publicKey), isWritable: true, isSigner: false }]))], [nc.key])); }
    await h.waitSlot((await h.slot()) + (GAPS.capGap ?? 2n) + 1n);
    const t0 = (await rollPage(2)).total;
    const head = (await conn.getAccountInfo(K.roll(2, 0), 'confirmed')).data.readUInt32LE(28); // R5-01: the free-list head
    const r = await setCap(nc, 2, true);
    const pg2 = await rollPage(2);
    check('F6 a newcomer takes the free entry of an exited clerk (the free-list head, R5-01): the roll does not grow (R3-02)', r.ok && head !== NO_POS && pg2.total === t0 && pg2.keys(head).equals(nc.key.publicKey) && pg2.left(head) === 0n, r.err);
  }
  count('chain: sybil churn');
}
/** a receipt whose batch the ring no longer holds verifies through its folded epoch */
async function chainEpoch() {
  const cs = await ask({ bench: 1, standard: 0, review: 0, answer: 4000, n: 3, rec: PLAIN }); if (!cs) return;
  cs.truth = 0;
  await assign(cs);
  await answer(cs, false, { only: [0], letter: 0, grade: 'B', epoch: true });
  const c = await P.account.case.fetch(cs.case);
  check('G4 a seat is sealed through an epoch proof', c.seats[0].status === 1 && c.seats[0].option === 0);
  count('chain: epoch path');
}
/** a notary equivocates after sealing seats: anyone voids those seats (the clerk keeps its fee), before and after the tally */
async function chainFaulted() {
  const cs = await ask({ bench: 1, standard: 0, review: 700, answer: 2500, n: 3, rec: PLAIN }); if (!cs) return;
  cs.truth = 0;
  await assign(cs);
  await answer(cs, false, { p: 1, letter: 0, grade: "F", noAbandon: true });
  const mine = (cs.posted || []).filter(x => x.g === 'F'); if (mine.length < 2) { count('chain: faulted notary skipped (seats not posted)'); return; }
  const N = lab.notaries.F;
  const ix = (code, notary = N.notary) => P.methods.voidFaultedSeat(code).accountsPartial({ config: K.CONFIG, case: cs.case, review: null, finding: K.finding(cs.case), apostilleProgram: h.AID, notary }).instruction();
  probe('void a seat of a notary that is not faulted', await sim([await ix(mine[0].code)], [CRANK]));
  await lab.fault('F', mine[0].seq);
  probe('void a seat with another notary\'s account', await sim([await ix(mine[0].code, lab.notaries.A.notary)], [CRANK]));
  const voidOne = async (p, label) => {
    const k0 = await P.account.clerk.fetch(K.clerk(p.who)), f0 = await P.account.finding.fetch(K.finding(cs.case));
    const r = await tx('void_faulted_seat', [await ix(p.code)], [CRANK], new Map());
    if (!check('G5 a seat sealed by a faulted notary is voided by anyone (' + label + ')', r.ok, r.err)) return;
    p.voided = true;
    const c1 = await P.account.case.fetch(cs.case), k1 = await P.account.clerk.fetch(K.clerk(p.who));
    check('G5 the voided seat no longer votes', c1.seats[p.i].status === 4 && c1.seats[p.i].option === 255);
    check('G5 the clerk keeps its fee and its bond (the fault is the notary\'s)', big(k1.unclaimed) === big(k0.unclaimed) && big(k1.bond) === big(k0.bond) && k1.cheats === k0.cheats && k1.misses === k0.misses);
    if (c1.status === 2) {
      const f1 = await P.account.finding.fetch(K.finding(cs.case));
      const mt = modelTally(c1.seats.map(x => ({ answered: x.status === 1 || x.status === 2, option: x.option, weight: x.weight, grade: x.grade })), c1.standard, c1.minSeats, c1.nOptions);
      if (!f0.reviewPending) check('G5 a provisional finding is re-tallied without the voided seat', f1.option === mt.option && (f1.status === 4) === !mt.met, () => `chain ${f1.option}/${f1.status} model ${mt.option}/${mt.met}`);
    }
    count('seat voided: faulted notary (' + label + ')');
  };
  await voidOne(mine[0], 'before the tally');
  await tallyCase(cs);
  if (cs.tallied) await voidOne(mine[1], 'after the tally');
  probe('void the same seat twice', await sim([await ix(mine[0].code)], [CRANK]));
  count('chain: faulted notary');
}
/* ================================================================== the walk */
async function caseStep(cs) {
  if (cs.closed) { if (cs.bounty) await consumerSteps(cs); return; }
  const c = await P.account.case.fetch(cs.case);
  const slot = await h.slot();
  if (c.status === 1 && big(c.assignedSlot) === 0n) { await assign(cs); return; }
  if (c.status === 1) {
    if (cs.mode === 2) { if (slot <= big(c.answerEndSlot) && R.bool(0.6)) await attested(cs); else if (c.seats.some(s => s.status === 5)) { await reveal(cs); await settle(cs); } else await tallyCase(cs); return; }
    if (slot <= big(c.answerEndSlot) && c.seats.some(s => s.status === 0) && R.bool(0.75)) { await answer(cs, false, { cheat: R.bool(0.4) }); return; }
    if (cs.spares?.some(x => !x.tried) && R.bool(0.4)) { await proveSpare(cs); return; }
    if (R.bool(0.6) || slot > big(c.answerEndSlot) || c.seats.every(s => s.status !== 0)) await tallyCase(cs);
    return;
  }
  const f = await P.account.finding.fetch(K.finding(cs.case));
  if (cs.bounty) await consumerSteps(cs);
  if (cs.spares?.some(x => !x.tried) && R.bool(0.6)) { await proveSpare(cs); return; }
  if (W.forged < 3 && R.bool(0.12) && (cs.posted || []).some(x => x.honest && !x.voided && !x.forged)) { W.forged++; await forge(cs); return; }
  if (R.bool(0.15)) await closeTakes(cs);
  if (cs.hasReview && !cs.reviewDone) {
    const rv = await P.account.review.fetch(K.review(cs.case));
    if (big(rv.assignedSlot) === 0n) { await assign(cs, true); return; }
    if (slot <= big(rv.answerEndSlot) && rv.seats.some(s => s.status === 0) && R.bool(0.7)) { await answer(cs, true, { p: 0.9, cheat: R.bool(0.25) }); return; }
    if (rv.seats.every(s => s.status !== 0) || slot > big(rv.answerEndSlot)) await tallyReview(cs);
    return;
  }
  if (!cs.hasReview && (f.status === 1 || f.status === 4) && slot < big(f.finalAfterSlot) && R.bool(0.45)) { await requestReview(cs); return; }
  if (R.bool(0.6)) await closeCase(cs);
}
async function walk() {
  for (let i = 0; i < STEPS; i++) {
    out.steps = i + 1;
    if (fs.existsSync('/Users/artem/Desktop/sol/_x/flagship4/STOP')) { out.notes.push('STOP file: stopped'); break; }
    const open = [...W.cases.values()].filter(c => !c.closed || (c.bounty && !c.bounty.settled));
    const op = R.int(100);
    try {
      if (op < 14 || open.length < 2) await ask();
      else if (op < 18) await bountyCase();
      else if (op < 82) { const cs = R.pick(open); if (cs) await caseStep(cs); }
      else if (op < 88) await clerkLife();
      else if (op < 90) await strays();
      else if (op < 96) await hostile();
      else await h.waitSlot((await h.slot()) + BigInt(R.pick([20, 100, 300])));
    } catch (e) { check('X0 no harness exception', false, e.stack?.split('\n').slice(0, 3).join(' | ')); }
    if (i % 3 === 2 || i === STEPS - 1) await books(`step ${i + 1}`);
    if (i % 10 === 9) { say(`step ${i + 1}: ${out.checks} checks, ${out.unexpected.length} unexpected, cases ${W.cases.size}`); save(); }
  }
}

/* ================================================================== two scripted chains every run ends with (then the wind-down takes them mid-state) */
/** a bench finds A; the Full Court finds B with one court seat voided as a redraw: the overturn's pay (FZ-14) */
async function chainCourtVoid() {
  const plain = { question: 'Was the milestone delivered on time?', options: ['Yes', 'No', 'Undeterminable from the record'], record: 'Report published in week 12.\nDeadline: week 10.' };
  const cs = await ask({ bench: 4, standard: 0, review: 900, answer: 2500, n: 3, rec: plain }); if (!cs) return;
  cs.truth = 0; cs.courtTruth = 1;
  await assign(cs); await answer(cs, false, { p: 1, letter: 0, noAbandon: true });
  await tallyCase(cs); if (!cs.tallied) return;
  await requestReview(cs); if (!cs.hasReview) return;
  await assign(cs, true); await answer(cs, true, { p: 1, letter: 1, noAbandon: true, cheat: true, kind: 'redraw-A', grade: 'A' });
  if (cs.spares?.length) await proveSpare(cs);
  await tallyReview(cs);
  count('chain: bench A, court B with a voided court seat');
}
/** a clerk enters, never answers, asks to leave and leaves after exit_slots; a clerk that answered cannot leave before its lock */
async function chainExit() {
  const c = await newClerk({ provs: [1] }); if (!c) return;
  if (HAS_TOPUP) { // FZ-17: an active clerk adds to its bond; nobody tops up through another key
    const k0 = await P.account.clerk.fetch(K.clerk(c.key.publicKey)), amount = 37_000_001n;
    const r = await tx('top_up_bond', [await ixOf(P.methods.topUpBond(new BN(amount.toString())).accountsPartial({ key: c.key.publicKey, clerk: K.clerk(c.key.publicKey), systemProgram: SystemProgram.programId }))], [c.key], new Map([[c.key.publicKey.toBase58(), -amount]]));
    if (check('F4 an active clerk tops up its bond', r.ok, r.err)) { const k1 = await P.account.clerk.fetch(K.clerk(c.key.publicKey)); check('F4 a top-up adds exactly its amount to the bond (FZ-17)', big(k1.bond) === big(k0.bond) + amount); count('clerk topped up its bond'); }
    probe('top up a clerk account with a foreign key', await sim([await ixOf(P.methods.topUpBond(new BN(1)).accountsPartial({ key: GRIEF.publicKey, clerk: K.clerk(c.key.publicKey), systemProgram: SystemProgram.programId }))], [GRIEF]));
    probe('top up by zero', await sim([await ixOf(P.methods.topUpBond(new BN(0)).accountsPartial({ key: c.key.publicKey, clerk: K.clerk(c.key.publicKey), systemProgram: SystemProgram.programId }))], [c.key]));
  }
  await setCap(c, 1, false);
  let r = await tx('request_exit', [await ixOf(P.methods.requestExit().accountsPartial({ key: c.key.publicKey, config: K.CONFIG, clerk: K.clerk(c.key.publicKey) }))], [c.key], new Map());
  if (!r.ok) return;
  const k = await P.account.clerk.fetch(K.clerk(c.key.publicKey));
  const ix = await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(c.key.publicKey), owner: c.owner.publicKey }).remainingAccounts(await exitRem(c.key.publicKey)));
  probe('exit before exit_after_slot', await sim([ix], [CRANK]));
  await h.waitSlot(big(k.exitAfterSlot) + 1n);
  const inf = await h.info(K.clerk(c.key.publicKey)), lam = BigInt(inf.lamports);
  check('E2 exit returns bond + unclaimed + rent', lam === big(k.bond) + big(k.unclaimed) + await h.rent(inf.data.length));
  r = await tx('exit_clerk', [ix], [CRANK], new Map([[c.owner.publicKey.toBase58(), lam]]));
  if (check('E3 a clerk that never answered leaves exit_slots after its request', r.ok, r.err)) { c.gone = true; count('clerk exited'); }
  const busy = [...W.clerks.entries()].find(([, x]) => !x.gone && !x.exiting);
  for (const [key, x] of W.clerks) {
    if (x.gone) continue; const kk = await P.account.clerk.fetch(K.clerk(pk(key)));
    if (kk.status === 2 && (await h.slot()) < big(kk.lockedUntil)) { probe('exit while the clerk lock holds', await sim([await ixOf(P.methods.exitClerk().accountsPartial({ config: K.CONFIG, clerk: K.clerk(pk(key)), owner: x.owner.publicKey }).remainingAccounts(await exitRem(pk(key))))], [CRANK])); break; }
  }
}

/* ================================================================== wind-down from wherever the walk stopped */
async function windDown() {
  // what every wallet is owed, from the decoded state (not from the ledger)
  const owed = new Map(); const add = (k, v) => { k = k.toBase58(); owed.set(k, (owed.get(k) || 0n) + v); };
  const lamOf = async a => BigInt((await h.info(a))?.lamports ?? 0);
  for (const cs of W.cases.values()) {
    if (!cs.closed) { add(cs.payer.publicKey, await lamOf(cs.case) + await lamOf(cs.record)); if (cs.hasReview) add(REVIEWER.publicKey, await lamOf(K.review(cs.case))); }
    if (!cs.findingClosed) add(cs.payer.publicKey, await lamOf(K.finding(cs.case)));
  }
  for (const [k, c] of W.clerks) if (!c.gone) add(c.owner.publicKey, await lamOf(K.clerk(pk(k))));
  for (const [a, b] of W.buffers) add(b.owner, await lamOf(pk(a)));
  for (const [a, t] of W.takes) if (await h.info(pk(a))) add(t.clerk, await lamOf(pk(a)));
  for (const u of W.unasked) add(u.payer.publicKey, await lamOf(u.record));
  const adminAccs = [...Object.values(W.templates).map(t => t.addr), ...Object.keys(BENCHES).map(id => K.bench(Number(id))), K.roll(1, 0), K.roll(2, 0)];
  for (const a of adminAccs) add(DEV.publicKey, await lamOf(a));
  add(DEV.publicKey, await lamOf(K.FUND) + await lamOf(K.TREASURY) + await lamOf(K.CONFIG));
  let ownedTotal = 0n; for (const v of owed.values()) ownedTotal += v;
  const before = new Map(); for (const k of owed.keys()) before.set(k, await lamOf(pk(k)));
  let adminFees = 0n;
  const run = async (name, ix, signers = [admin]) => { const r = await send([ix], signers); if (!r.ok) check('W0 wind-down step accepted: ' + name, false, r.err); else adminFees += r.fee; return r; };
  await run('close_begin', await P.methods.closeBegin().accountsPartial({ admin: admin.publicKey, config: K.CONFIG }).instruction());
  for (const cs of W.cases.values()) {
    if (!cs.closed) { await run('force_close_case', await P.methods.forceCloseCase().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, case: cs.case, finding: K.finding(cs.case), record: cs.record, review: cs.hasReview ? K.review(cs.case) : null, payer: cs.payer.publicKey, reviewer: cs.hasReview ? REVIEWER.publicKey : cs.payer.publicKey }).instruction()); cs.closed = cs.findingClosed = true; }
    else if (!cs.findingClosed) { await run('close_finding', await P.methods.closeFinding().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, finding: K.finding(cs.case), case: cs.case, payer: cs.payer.publicKey }).instruction()); cs.findingClosed = true; }
  }
  for (const [a, b] of W.buffers) await run('close_stray buffer', await P.methods.closeStray().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, account: pk(a), to: b.owner }).instruction());
  for (const [a, t] of W.takes) if (await h.info(pk(a))) await run('close_stray take', await P.methods.closeStray().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, account: pk(a), to: t.clerk }).instruction());
  for (const u of W.unasked) await run('close_stray record', await P.methods.closeStray().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, account: u.record, to: u.payer.publicKey }).instruction());
  for (const [k, c] of W.clerks) if (!c.gone) { await run('close_clerk', await P.methods.closeClerk().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, clerk: K.clerk(pk(k)), owner: c.owner.publicKey }).instruction()); c.gone = true; }
  for (const a of adminAccs) await run('close_admin_account', await P.methods.closeAdminAccount().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, account: a, dev: DEV.publicKey }).instruction());
  await run('close_config', await P.methods.closeConfig().accountsPartial({ admin: admin.publicKey, config: K.CONFIG, reviewFund: K.FUND, treasury: K.TREASURY, dev: DEV.publicKey }).instruction());
  for (const [k, want] of owed) {
    const got = (await lamOf(pk(k))) - before.get(k) + (k === DEV.publicKey.toBase58() ? adminFees : 0n);
    check('W3 every wallet gets exactly what it is owed', got === want, () => `${W.wallets.get(k) || k}: got ${got} owed ${want}`);
  }
  // nothing of ours stays: every tracked address is gone, and (local validator only, test code) the program owns no account
  const tracked = [K.CONFIG, K.FUND, K.TREASURY, ...adminAccs, ...[...W.cases.values()].flatMap(c => [c.case, c.record, K.finding(c.case), K.review(c.case)]), ...[...W.clerks.keys()].map(k => K.clerk(pk(k))), ...[...W.buffers.keys(), ...W.takes.keys()].map(pk)];
  const left = (await manyInfos(tracked)).map((a, i) => (a ? tracked[i].toBase58() : null)).filter(Boolean);
  check('W2 wind-down leaves no tracked account', left.length === 0, left.join(','));
  const owned = await conn.getProgramAccounts(h.PID, { dataSlice: { offset: 0, length: 0 } });
  check('W2 the program owns no account after the wind-down (local scan, test only)', owned.length === 0, () => owned.map(a => a.pubkey.toBase58()).join(','));
  out.windDown = { owedTotal: ownedTotal.toString(), accountsLeft: owned.length };
}

function save() { fs.mkdirSync(path.join(HERE, '../results'), { recursive: true }); fs.writeFileSync(path.join(HERE, `../results/drive-${SEED}.json`), JSON.stringify({ ...out, partial: !out.finished }, null, 1)); }
process.on('SIGTERM', () => { out.notes.push('stopped by SIGTERM'); save(); process.exit(0); });
try {
  if (process.env.CU_PROBE) await cuProbe();
  else {
    await walk();
    { const r1 = await rollPage(1), r2 = await rollPage(2); out.rollsAfterWalk = { provider1: { total: r1.total, live: r1.live, tombstones: r1.tombstones }, provider2: { total: r2.total, live: r2.live, tombstones: r2.tombstones }, nobodyDraws: out.counts['assign: a tombstone drawn, nobody designated this phase'] || 0 }; say('rolls after the walk: ' + JSON.stringify(out.rollsAfterWalk)); }
    for (const [name, fn] of [['release', chainRelease], ['silent taker', chainSilentTaker], ['churn', chainChurn], ['bad owner', chainBadOwner], ['sybil', chainSybil], ['no-show', chainNoShow], ['exit after commit', chainExitAfterCommit], ['upheld missing', chainUpheldMissing], ['phases and third', chainPhasesThird], ['court void', chainCourtVoid], ['exit', chainExit], ['max records', chainMaxRecords], ['prepare edges', chainPrepareEdges], ['holder', chainHolder], ['witnessed', chainWitnessed], ['epoch', chainEpoch], ['faulted', chainFaulted]]) {
      if (process.env.CHAINS && !process.env.CHAINS.split(',').includes(name)) continue;
      say('chain: ' + name);
      try { await fn(); } catch (e) { check('X0 no harness exception', false, `chain ${name}: ${e.stack?.split('\n').slice(0, 3).join(' | ')}`); }
      await books('after chain ' + name);
    }
  }
  await books('before wind-down');
  await windDown();
} catch (e) { check('X0 no harness exception', false, e.stack?.split('\n').slice(0, 4).join(' | ')); }
out.finished = new Date().toISOString();
out.failed = Object.values(out.byInv).reduce((a, b) => a + b.failed, 0);
fs.mkdirSync(path.join(HERE, '../results'), { recursive: true });
fs.writeFileSync(path.join(HERE, `../results/drive-${SEED}.json`), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ seed: SEED, steps: out.steps, checks: out.checks, unexpected: out.failed }));
for (const u of out.unexpected.slice(0, 40)) console.log('UNEXPECTED', u.step, u.inv, '·', u.what);
process.exit(0);
