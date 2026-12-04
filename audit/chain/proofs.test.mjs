// Finding of Fact audit: proofs on the local chain (zsh audit/chain/build.sh && zsh audit/chain/chain.sh start, then
// node --test audit/chain/). Each test states the secure behaviour against the `finding` program's quick build (from a git archive of
// the commit in build/quick/BUILT_FROM) and fails while its FF finding is open. Receipts are minted by the world's own local notaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { world, fof, BOND, SEAT_FEE, quickGaps } from './world.mjs';

const W = await world();
const fc = W.fc;
const RUN = Date.now().toString(36);
const QUICK = quickGaps(); // state.rs floors of the `quick` build under test
const NONE = 255;
/** the run's one honest clerk on provider 1 (a fresh chain per run; rolls are append-only since 6daea6d, so nobody else joins
    provider 1 until FF-14 and FF-38 at the end); topped up whenever a miss or a redraw took it under the minimum bond */
let H1 = null;
async function solo() {
  if (!H1) H1 = await W.clerk(`H-${RUN}`);
  const k = await fc.readClerk(H1.publicKey);
  const min = BigInt(W.params.clerk_bond_sealed);
  if (BigInt(k.bond) < min) await W.topUp(H1, min - BigInt(k.bond));
  return H1;
}
/** a fresh provider lane (2..7) with n fresh clerks on its own roll: for tests that mark a clerk a cheat or need a roll they control */
let nextLane = 2;
const laneKeys = {};
/** the clerk among `keys` that a seat's stored designation names */
const designee = async (C, seat, keys) => { const d = new W.web3.PublicKey((await seatOf(C, seat)).drawn[0]); const k = keys.find(x => x.publicKey.equals(d)); assert.ok(k, `seat ${seat} designates ${d.toBase58()}, none of this lane's clerks`); return k; };
async function lane(name, n = 1) {
  const p = nextLane++;
  assert.ok(p <= 7, 'out of provider lanes');
  await W.setupLane(p);
  const ks = [];
  for (let i = 0; i < n; i++) ks.push(await W.clerk(`${name}${i}-${RUN}`, p));
  return { p, H: ks[0], ks };
}
const caseOf = C => fc.readCase(C.key);
const seatOf = async (C, i) => (await caseOf(C)).seats[i];
/** a receipt sealed under `salt` reading `letter`, at `after`, by notary N (flags extra) */
async function sealAs(C, salt, letter, after, { N = W.notaryA, flags = 0 } = {}) {
  const provider = C.lane.p;
  const response = W.answer(letter);
  const [sealed] = await W.seal(N, [{ request_commit: W.reqCommit(C, salt), response_commit: fof.responseCommit(salt, response), after_slot: after, flags, provider }]);
  sealed.after_slot = after;
  return { sealed, response };
}

test('sanity: an honest sealed seat posts and votes; the clerk is paid the seat fee', async () => {
  const H = await solo('sanity');
  const C = await W.ask();
  const r = await W.sealedSeat(C, 0, H, 'A');
  assert.ok(r.ok, r.code);
  const s = await seatOf(C, 0);
  assert.equal(s.option, 0);
  assert.equal(BigInt((await fc.readClerk(H.publicKey)).unclaimed), SEAT_FEE);
});

test('FF-01/FF-17: a receipt under any salt but the clerk\'s committed one is never counted (wrong secret refused)', async () => {
  const H = await solo('ff01');
  const C = await W.ask();
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  // a griefer guesses the salt the v1 way (public inputs only) and seals under it; the clerk tries to post with it
  const v1 = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('FOF-SALT-1'), C.key.toBuffer(), Buffer.from([0]), H.publicKey.toBuffer()])).digest();
  await W.waitSlot(tk.slot + 3n);
  const g = await sealAs(C, v1, 'B', tk.slot + 3n);
  const r = await W.post(C, 0, H, crypto.randomBytes(32), g.sealed, g.response);
  assert.equal(r.ok, false, 'a post whose secret does not open the take was accepted');
  // the cluster domain is in the salt: the same secret on another cluster gives another salt
  const other = fof.salt(Buffer.alloc(32, 7), fc.program.toBuffer(), C.key.toBuffer(), 0, H.publicKey.toBuffer(), secret);
  assert.ok(!other.equals(tk.salt));
});

test('FF-22: a receipt whose call started before the take (+ gap) is refused; one after it posts', async () => {
  const H = await solo('ff22');
  const C = await W.ask();
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  const pre = await sealAs(C, tk.salt, 'A', tk.slot - 1n);
  const r1 = await W.post(C, 0, H, secret, pre.sealed, pre.response);
  assert.equal(r1.ok, false, 'a pre-take draw was counted');
  assert.match(String(r1.code), /Timing/);
  const ok = await sealAs(C, tk.salt, 'A', tk.slot + QUICK.TAKE_GAP);
  const r2 = await W.post(C, 0, H, secret, ok.sealed, ok.response);
  assert.ok(r2.ok, r2.code);
});

const wealth = async k => (await W.balance(k.publicKey)) + BigInt((await fc.readClerk(k.publicKey)).bond);
/** take, a spare draw sealed one slot before the counted one (both before the post), post the counted 'A' */
async function seatWithSpare(C, seat, H, spareLetter, spareOpts = {}) {
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, seat, H, secret, C.review ?? null);
  const after = tk.slot + QUICK.TAKE_GAP + 2n;
  await W.waitSlot(after + 1n);
  const spare = await sealAs(C, tk.salt, spareLetter, after - 1n, spareOpts);
  const counted = await sealAs(C, tk.salt, 'A', after);
  const r = await W.post(C, seat, H, secret, counted.sealed, counted.response);
  assert.ok(r.ok, r.code);
  return { tk, spare, counted, s: await seatOf(C, seat) };
}

test('FF-23 + FF-03 + FF-24: only pre-reveal evidence counts; only Grade A evidence that is streamed or reads another letter slashes', async () => {
  const { H, p } = await lane('ff23');
  const prover = await W.newKey(5);
  const C = await W.ask({ provider: p });
  const p0 = await seatWithSpare(C, 0, H, 'A');                       // spare: same letter, Grade A
  const p1 = await seatWithSpare(C, 1, H, 'B', { N: W.notaryB });     // spare: another letter, Grade B
  const p2 = await seatWithSpare(C, 2, H, 'B');                       // spare: another letter, Grade A
  const bond0 = BigInt((await fc.readClerk(H.publicKey)).bond);
  // griefer: after the reveal, another letter, stamped as early as the gap allows
  const grief = await sealAs(C, p0.tk.salt, 'B', BigInt(p0.s.posted_slot) - QUICK.EVIDENCE_GAP + 1n);
  assert.equal((await W.prove(C, 0, prover, H.publicKey, grief.sealed, grief.response)).ok, false, 'post-reveal evidence was accepted');
  // an upstream error (bit5) before the retry is no evidence
  const e5 = await sealAs(C, p0.tk.salt, 'B', p0.spare.sealed.after_slot, { flags: 1 << 5 });
  assert.equal((await W.prove(C, 0, prover, H.publicKey, e5.sealed, e5.response)).ok, false, 'a bit5 receipt was accepted');
  // Grade B evidence against a Grade A seat (seat 1) is refused outright (FF-33); a same-letter Grade A second answer (seat 0) is
  // a redraw: the vote is void, the clerk is not a cheat and loses miss_bps of its bond, never the cherry-pick slash (FF-30)
  const gb = await W.prove(C, 1, prover, H.publicKey, p1.spare.sealed, p1.spare.response);
  assert.equal(gb.ok, false, 'Grade B evidence was accepted against a Grade A seat');
  assert.equal(BigInt((await fc.readClerk(H.publicKey)).bond), bond0);
  const pb0 = await W.balance(prover.publicKey);
  const rd = await W.prove(C, 0, prover, H.publicKey, p0.spare.sealed, p0.spare.response);
  assert.ok(rd.ok, rd.code);
  let k = await fc.readClerk(H.publicKey);
  assert.equal(BigInt(k.cheats), 0n, 'a same-letter second answer marked the clerk a cheat');
  assert.equal(bond0 - BigInt(k.bond), bond0 * BigInt(W.params.miss_bps) / 10_000n, 'a redraw must cost exactly miss_bps of the bond');
  // A2-03 (893ac1b): the prover of a redraw takes at most half the miss (hunting pays its fees); the rest goes to the Review Fund
  const rent = 80_000_000n; // the prover's buffer rent comes back with the proof
  assert.ok((await W.balance(prover.publicKey)) - pb0 <= (bond0 * BigInt(W.params.miss_bps) / 10_000n) / 2n + rent, 'a redraw paid its prover more than half the miss');
  // the cheater's own pre-post draw with another letter, Grade A: slash, the prover takes at most half, the fund never falls
  const fund0 = await W.pool(1);
  const bond1 = BigInt(k.bond), pb = await W.balance(prover.publicKey);
  const r = await W.prove(C, 2, prover, H.publicKey, p2.spare.sealed, p2.spare.response);
  assert.ok(r.ok, `a real cherry pick was not provable: ${r.code}`);
  assert.equal((await seatOf(C, 2)).status, 4); // S_VOID
  k = await fc.readClerk(H.publicKey);
  assert.equal(BigInt(k.cheats), 1n);
  const slash = bond1 - BigInt(k.bond);
  assert.ok(slash * 4n >= bond1, `slash ${slash} of bond ${bond1}`);
  assert.ok(((await W.balance(prover.publicKey)) - pb) * 2n <= slash + 10_000_000n, 'the prover took more than half the slash');
  assert.ok((await W.pool(1)).lamports >= fund0.lamports, 'the Review Fund fell on a cherry-pick proof');
});

test('FF-26: proving one\'s own cherry pick (bytes shown) costs the clerk at least a quarter of its bond', async () => {
  const { H, p: lp } = await lane('ff26');
  const C = await W.ask({ provider: lp });
  const p = await seatWithSpare(C, 0, H, 'B');
  const before = await wealth(H);
  const r = await W.prove(C, 0, H, H.publicKey, p.spare.sealed, p.spare.response); // the clerk proves against itself
  assert.ok(r.ok, r.code);
  const cost = before - (await wealth(H));
  assert.ok(cost * 4n >= BigInt(BOND), `self-proof cost ${cost} lamports of a ${BOND} bond`);
});

test('FF-30: voiding one\'s own counted seat with a spare draw (no bytes shown: a "redraw") is never free', async () => {
  const H = await solo('ff30');
  const C = await W.ask({ standard: 2 });
  const p = await seatWithSpare(C, 0, H, 'B');
  const before = await wealth(H);
  const r = await W.prove(C, 0, H, H.publicKey, p.spare.sealed, Buffer.alloc(0)); // the clerk hides the letter
  if (r.ok) {
    const cost = before - (await wealth(H));
    // the clerk as its own prover gets half the miss back (A2-03): the veto costs at least miss_bps / 2 of the bond and a miss on its record
    assert.ok(cost * 10_000n * 2n >= BigInt(BOND) * BigInt(W.params.miss_bps), `the clerk voided its own seat for ${cost} lamports (bond ${BOND}): a free veto over a provisional finding`);
  }
});

test('FF-30b: voiding a bench seat while a review is pending never turns an upheld finding into an overturn', async () => {
  const H = await solo('ff30b');
  const reviewer = await W.newKey(5);
  const C = await W.ask({ standard: 2, answerSlots: 400n, reviewSlots: 400n }); // beyond
  const p = await seatWithSpare(C, 0, H, 'B');
  assert.ok((await W.sealedSeat(C, 1, H, 'A')).ok);
  assert.ok((await W.sealedSeat(C, 2, H, 'A')).ok);
  assert.ok((await W.tally(C)).ok);
  assert.equal((await fc.decoded('Finding', C.finding)).option, 0);
  await W.requestReview(C, reviewer);
  await W.prove(C, 0, reviewer, H.publicKey, p.spare.sealed, Buffer.alloc(0)); // the reviewer (or its clerk) voids bench seat 0
  await W.topUp(H, BOND); // the redraw left H under the minimum bond; it tops up and answers the Full Court seats it was drawn for
  for (const seat of [16, 17, 18]) { const r = await W.sealedSeat(C, seat, H, 'A'); assert.ok(r.ok, r.code); } // the same option A
  const voters = (await caseOf(C)).seats.filter(s => s.status === 1).map(s => s.clerk);
  const tr = await W.tallyReview(C, voters);
  assert.ok(tr.ok, tr.code);
  const r = await fc.readReview(C.review);
  assert.equal(r.overturned, false, 'the Full Court agreed with the bench (A) and the review was still paid as an overturn from the asker\'s finding bond');
});

test('FF-05 + FF-16: a withheld seat never strengthens a finding; close_case keeps the Finding', async () => {
  const H = await solo('ff05');
  const C = await W.ask({ standard: 2, answerSlots: 160n, reviewSlots: 0n }); // beyond
  assert.ok((await W.sealedSeat(C, 0, H, 'A')).ok);
  assert.ok((await W.sealedSeat(C, 1, H, 'A')).ok);
  // seat 2 (a B in the full bench) is withheld
  const c = await caseOf(C);
  await W.waitSlot(BigInt(c.answer_end_slot) + 1n);
  const t = await W.tally(C);
  assert.ok(t.ok, t.code);
  const f = await fc.decoded('Finding', C.finding);
  assert.equal(f.option, NONE, 'two of three seats made a "beyond" finding');
  await W.waitSlot((await W.slot()) + BigInt(W.params.exit_slots) + 2n); // FZ-05: close_case waits exit_slots after final
  const close = await W.try([fc.ix('close_case', {}, { cranker: W.admin.publicKey, config: fc.config, case: C.key, finding: C.finding, record: C.record, review: null, payer: C.asker.publicKey, reviewer: C.asker.publicKey })], [W.admin]);
  assert.ok(close.ok, close.code);
  assert.ok(await fc.info(C.finding), 'close_case closed the Finding consumers read');
});

async function benchOf(C, letter, H) { for (const seat of [0, 1, 2]) assert.ok((await W.sealedSeat(C, seat, H, letter)).ok); }

test('FF-02: the Review Fund never falls when the asker reviews its own case and the Full Court overturns it', async () => {
  const H = await solo('ff02');
  const before = await W.pool(1);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 400n });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  await W.requestReview(C, C.asker); // self-review
  for (const seat of [16, 17, 18]) assert.ok((await W.sealedSeat(C, seat, H, 'B')).ok);
  const tr = await W.tallyReview(C);
  assert.ok(tr.ok, tr.code);
  const f = await fc.decoded('Finding', C.finding);
  assert.equal(f.status, 3, 'not overturned'); // F_OVERTURNED
  const after = await W.pool(1);
  assert.ok(after.lamports >= before.lamports, `fund ${before.lamports} -> ${after.lamports}`);
});

test('FF-02b: a Full Court that reaches no finding is not an overturn and pays no reward; the bench\'s finding goes final', async () => {
  const H = await solo('ff02b');
  const reviewer = await W.newKey(5);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 400n });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  const fundBefore = await W.pool(1);
  await W.requestReview(C, reviewer);
  const r = await fc.readReview(C.review);
  const bal0 = await W.balance(reviewer.publicKey);
  await W.waitSlot(BigInt(r.answer_end_slot) + 1n); // no court seat answers
  const tr = await W.tallyReview(C);
  assert.ok(tr.ok, tr.code);
  const f = await fc.decoded('Finding', C.finding);
  assert.equal(f.status, 2, 'status'); // F_FINAL
  assert.equal(f.option, 0);
  // A2-07 (893ac1b): a review that ends with no court finding costs half the stake (to the Review Fund), never a reward
  const back = (await W.balance(reviewer.publicKey)) - bal0;
  assert.ok(back >= BigInt(r.stake) / 2n && back <= BigInt(r.stake) + 3n * SEAT_FEE + 100_000n, `the reviewer got ${back} back (stake ${r.stake})`);
  assert.ok((await W.pool(1)).lamports >= fundBefore.lamports);
});

test('FF-27 (INV): every pool holds exactly rent + inflow - outflow after reviews and proofs', async () => {
  for (const kind of [1, 2]) {
    const p = await W.pool(kind);
    assert.equal(p.lamports - p.rent, p.inflow - p.outflow, `pool ${kind}: lamports above rent ${p.lamports - p.rent}, counters say ${p.inflow - p.outflow}`);
  }
});

test('FF-28: a cherry pick proven on a Full Court seat refunds that seat\'s fee to the reviewer who paid it', async () => {
  const { H, p: lp } = await lane('ff28');
  const reviewer = await W.newKey(5);
  const prover = await W.newKey(5);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 400n, provider: lp });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  await W.requestReview(C, reviewer);
  const p = await seatWithSpare(C, 16, H, 'B');
  const bal0 = await W.balance(reviewer.publicKey);
  const r = await W.prove(C, 16, prover, H.publicKey, p.spare.sealed, p.spare.response);
  assert.ok(r.ok, r.code);
  assert.equal((await W.balance(reviewer.publicKey)) - bal0, SEAT_FEE, 'the court seat\'s fee did not come back to the reviewer');
});

test('FF-13: a seat whose notary is faulted at or before its batch loses its vote before final; another notary\'s fault touches nothing', async () => {
  const H = await solo('ff13');
  const F = await W.newNotary(`F-${RUN}`, 0);
  const C = await W.ask({ standard: 2, answerSlots: 400n, reviewSlots: 400n });
  const a = await W.sealedSeat(C, 0, H, 'A', { N: F });
  assert.ok(a.ok, a.code);
  assert.ok((await W.sealedSeat(C, 1, H, 'A')).ok);
  assert.ok((await W.sealedSeat(C, 2, H, 'A')).ok);
  assert.ok((await W.tally(C)).ok);
  assert.equal((await fc.decoded('Finding', C.finding)).option, 0);
  const s0 = await seatOf(C, 0);
  assert.equal((await W.voidFaulted(C, 0, F)).ok, false, 'a seat of a notary in good standing was voided');
  const fl = await W.fault(F, BigInt(s0.batch_seq));
  assert.ok(fl.ok, `could not fault the lab notary: ${fl.code}`);
  assert.equal((await W.voidFaulted(C, 1, F)).ok, false, 'a seat sealed by another notary was voided');
  const v = await W.voidFaulted(C, 0, F);
  assert.ok(v.ok, `a forged seat stays counted after its notary's fault: ${v.code}`);
  const f = await fc.decoded('Finding', C.finding);
  assert.equal(f.option, NONE, 'the finding still rests on the faulted seat ("beyond" with a void seat)');
});

test('FF-06: assign fixes the seed to the SlotHashes entry of the first slot >= ask_slot + 2 and cannot run twice', async () => {
  await solo('ff06');
  const C = await W.ask();
  const c = await caseOf(C);
  const sh = Buffer.from((await W.conn.getAccountInfo(W.SLOT_HASHES, 'confirmed')).data);
  const n = Number(sh.readBigUInt64LE(0));
  let want = null;
  for (let i = 0; i < n; i++) { const slot = sh.readBigUInt64LE(8 + 40 * i); if (slot < BigInt(c.ask_slot) + 2n) break; want = sh.subarray(16 + 40 * i, 48 + 40 * i); }
  assert.ok(want, 'the entry left SlotHashes before this test read it');
  assert.ok(Buffer.from(c.seed).equals(want), 'the seed is not the hash of ask_slot + 2');
  const again = await W.try([W.withRem(fc.ix('assign', { bounds: await W.bounds(C.lane.roll, BigInt((await caseOf(C)).ask_slot) + 2n, 3) }, { cranker: W.admin.publicKey, config: fc.config, case: C.key, review: null, slot_hashes: W.SLOT_HASHES }), [W.ro(W.roll0)])], [W.admin]);
  assert.equal(again.ok, false, 'assign ran twice (a second draw)');
});

test('FF-07: with two clerks on the roll exactly one may take a seat in a phase (no open phase, one commit per clerk)', async () => {
  const { ks: [a, b], p } = await lane('ff07', 2);
  laneKeys.ff07 = { p, ks: [a, b] };
  const C = await W.ask({ provider: p });
  const res = [];
  for (const k of [a, b]) {
    const salt = W.salt(C, 0, k, crypto.randomBytes(32));
    const take = fc.pda('take', C.key, Buffer.from([0]), k.publicKey);
    res.push(await W.try([W.withRem(fc.ix('take_seat', { seat: 0, salt_hash: fof.saltHash(salt) }, { key: k.publicKey, config: fc.config, case: C.key, review: null, clerk: fc.clerkPda(k.publicKey), take, system_program: W.web3.SystemProgram.programId }), [W.ro(C.lane.roll)])], [k]));
  }
  assert.equal(res.filter(r => r.ok).length, 1, `takes accepted in one phase: ${res.map(r => r.ok)}`);
  const winner = res[0].ok ? a : b;
  const salt2 = W.salt(C, 0, winner, crypto.randomBytes(32));
  const second = await W.try([W.withRem(fc.ix('take_seat', { seat: 0, salt_hash: fof.saltHash(salt2) }, { key: winner.publicKey, config: fc.config, case: C.key, review: null, clerk: fc.clerkPda(winner.publicKey), take: fc.pda('take', C.key, Buffer.from([0]), winner.publicKey), system_program: W.web3.SystemProgram.programId }), [W.ro(C.lane.roll)])], [winner]);
  assert.equal(second.ok, false, 'a clerk committed a second salt for the same seat');
});

test('FF-15: the Finding is not final while its window runs or a review is pending (is_final rule on the account)', async () => {
  const H = await solo('ff15');
  const reviewer = await W.newKey(5);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 30n });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  let f = await fc.decoded('Finding', C.finding);
  const isFinal = async () => { const x = await fc.decoded('Finding', C.finding); const slot = await W.slot(); return x.status === 2 || x.status === 3 || ((x.status === 1 || x.status === 4) && !x.review_pending && slot >= BigInt(x.final_after_slot)); };
  assert.equal(f.status, 1);
  assert.equal(await isFinal(), false);
  await W.requestReview(C, reviewer);
  await W.waitSlot(BigInt(f.final_after_slot) + 2n); // the original window has passed, the review is open
  f = await fc.decoded('Finding', C.finding);
  assert.equal(f.review_pending, true);
  assert.equal(await isFinal(), false, 'a finding under review reads as final after its original window');
  const early = await W.try([fc.ix('close_case', {}, { cranker: W.admin.publicKey, config: fc.config, case: C.key, finding: C.finding, record: C.record, review: C.review, payer: C.asker.publicKey, reviewer: reviewer.publicKey })], [W.admin]);
  assert.equal(early.ok, false, 'close_case made a finding under review final');
});

test('FF-29: a clerk that claimed its fee still pays the seat fee back when its cherry pick is proven', async () => {
  const { H, p: lp } = await lane('ff29');
  const prover = await W.newKey(5);
  const C = await W.ask({ provider: lp });
  const p = await seatWithSpare(C, 0, H, 'B');
  await W.send([fc.ix('claim_clerk', {}, { key: H.publicKey, clerk: fc.clerkPda(H.publicKey), owner: H.publicKey })], [H]);
  const bal0 = await W.balance(C.asker.publicKey);
  const r = await W.prove(C, 0, prover, H.publicKey, p.spare.sealed, p.spare.response);
  assert.ok(r.ok, r.code);
  assert.equal((await W.balance(C.asker.publicKey)) - bal0, SEAT_FEE, 'the payer did not get the voided seat\'s fee back');
});

test('FF-32: a reviewer who overturns a finding gets back its stake and the whole Full Court cost', async () => {
  const H = await solo('ff32');
  const reviewer = await W.newKey(5);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 400n });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  const bal0 = await W.balance(reviewer.publicKey);
  await W.requestReview(C, reviewer);
  for (const seat of [16, 17, 18]) assert.ok((await W.sealedSeat(C, seat, H, 'B')).ok);
  const tr = await W.tallyReview(C);
  assert.ok(tr.ok, tr.code);
  assert.equal((await fc.decoded('Finding', C.finding)).status, 3);
  // the Review account's rent comes back to the reviewer when the case closes
  await W.waitSlot((await W.slot()) + BigInt(W.params.exit_slots) + 2n);
  const cl = await W.try([fc.ix('close_case', {}, { cranker: W.admin.publicKey, config: fc.config, case: C.key, finding: C.finding, record: C.record, review: C.review, payer: C.asker.publicKey, reviewer: reviewer.publicKey })], [W.admin]);
  assert.ok(cl.ok, cl.code);
  const net = (await W.balance(reviewer.publicKey)) - bal0;
  assert.ok(net >= -200_000n, `being right cost the reviewer ${-net} lamports (court fees ${3n * SEAT_FEE})`);
});

test('FF-33: evidence from a notary of a lower grade than the counted seat\'s never voids it (a Grade B key cannot kill Grade A seats)', async () => {
  const H = await solo('ff33');
  const C = await W.ask();
  const a = await W.sealedSeat(C, 0, H, 'A'); // sealed by the Grade A notary
  assert.ok(a.ok, a.code);
  const bond0 = BigInt((await fc.readClerk(H.publicKey)).bond);
  // After the post the salt is public. A Grade B notary key holder (its operator, or whoever has the key) mints a receipt under
  // it and writes any after_slot it likes: Apostille bounds after_slot only from above (<= the batch slot).
  const forged = await sealAs(C, a.salt, 'B', a.take.slot - 20n, { N: W.notaryB });
  const r = await W.prove(C, 0, await W.newKey(2), H.publicKey, forged.sealed, forged.response);
  const s = await seatOf(C, 0);
  const lost = bond0 - BigInt((await fc.readClerk(H.publicKey)).bond);
  assert.ok(!r.ok && s.status === 1 && lost === 0n, `a backdated Grade B receipt minted after the reveal voided a Grade A seat (status ${s.status}) and took ${lost} lamports of the honest clerk's bond`);
});

test('FF-34: nobody but the asker can stop the asker from finishing its Record (no premature prepare_record by a stranger)', async () => {
  const asker = await W.newKey(5);
  const griefer = await W.newKey(2);
  const nonce = BigInt(Date.now()) * 1000n + 7n;
  const rec = { question: 'Was the work delivered as the record describes?', options: ['Yes', 'No'], record: 'Line of the public record. '.repeat(70) }; // 1,820 bytes: three write chunks
  const caseKey = fc.casePda(asker.publicKey, nonce);
  const record = fc.recordPda(asker.publicKey, nonce);
  const raw = fof.encodeRecord(rec);
  const esc = fof.escapedPrompt(caseKey.toBuffer(), rec);
  const sys = W.web3.SystemProgram.programId;
  await W.send([fc.ix('create_record', { nonce, raw_len: raw.length, prompt_len: esc.length }, { payer: asker.publicKey, asker: asker.publicKey, config: fc.config, record, system_program: sys })], [asker]);
  // the asker's first chunk lands (version, question, options, record length, the start of the record text)...
  await W.send([fc.ix('write_record', { nonce, offset: 0, bytes: raw.subarray(0, 800) }, { asker: asker.publicKey, record })], [asker]);
  // ...and a stranger calls the permissionless prepare_record before the rest is written
  const g = await W.try([fc.ix('prepare_record', { nonce, max_bytes: 1 }, { asker: griefer.publicKey, record })], [griefer], { cu: 1_400_000 });
  const w = await W.try([fc.ix('write_record', { nonce, offset: 800, bytes: raw.subarray(800, 1600) }, { asker: asker.publicKey, record })], [asker]);
  assert.ok(w.ok, `a stranger's prepare_record (accepted: ${g.ok}) froze the half-written Record: the asker's next chunk is refused (${w.code}); it must close the Record and start again, and the stranger repeats`);
});

test('FF-35: an honest clerk that took its seat in its phase and posts as fast as the program allows is not charged a miss by redesignate', async () => {
  const H = await solo('ff35');
  // a phase barely longer than the program's own minimum take-to-post time (TAKE_GAP + POST_GAP), as 750 vs 64 + up to 600 + 128 at launch
  const phase = QUICK.TAKE_GAP + QUICK.POST_GAP + 12n;
  const setPhase = async d => W.send([fc.ix('set_params', { params: { ...(await fc.decoded('Config', fc.config)).params, designated_slots: d } }, { admin: W.admin.publicKey, config: fc.config })], [W.admin]);
  await setPhase(phase);
  let C;
  try { C = await W.ask({ answerSlots: 400n }); } finally { await setPhase(BigInt(W.params.designated_slots)); }
  const s0 = await seatOf(C, 0);
  const phaseEnd = BigInt(s0.drawn_slot) + phase;
  await W.waitSlot(phaseEnd - 8n); // the clerk's take lands late in its phase (a restart, a slow RPC, a congested slot)
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  assert.ok(tk.slot < phaseEnd, 'the take missed the phase (rerun)');
  const after = tk.slot + QUICK.TAKE_GAP + 1n;
  await W.waitSlot(after + 1n);
  const counted = await sealAs(C, tk.salt, 'A', after);
  const bond0 = BigInt((await fc.readClerk(H.publicKey)).bond);
  await W.waitSlot(phaseEnd + 1n);
  // anyone cranks redesignate the moment the phase ends; the clerk cannot have posted yet (post needs after_slot + POST_GAP)
  const rd = await W.try([W.withRem(fc.ix('redesignate', { seat: 0, bound: await W.rollBound(C.lane.roll, BigInt((await seatOf(C, 0)).drawn_slot) + BigInt((await caseOf(C)).designated_slots)) }, { cranker: W.admin.publicKey, config: fc.config, case: C.key, review: null, review_fund: fc.pool(1), slot_hashes: W.SLOT_HASHES }), [W.ro(W.roll0), W.rw(fc.clerkPda(H.publicKey))])], [W.admin]);
  const post = await W.post(C, 0, H, secret, counted.sealed, counted.response);
  const lost = bond0 - BigInt((await fc.readClerk(H.publicKey)).bond);
  assert.ok(lost === 0n, `redesignate (accepted: ${rd.ok}) took ${lost} lamports of the bond of a clerk whose answer the program then accepted (post ok: ${post.ok}): a take late in a phase is a certain miss`);
});

test('FF-36: a roll change made after the seed slot is hashed cannot re-roll the draw before assign', async () => {
  const { ks: [a, b], p } = await lane('ff36', 2); // two keys of one operator
  const C = await W.ask({ provider: p, assign: false });
  const c0 = await caseOf(C);
  const target = BigInt(c0.ask_slot) + 2n;
  // the hash of ask_slot + 2 is public now; the roll as it stood then (entries joined before the slot)
  const sh = Buffer.from((await W.conn.getAccountInfo(W.SLOT_HASHES, 'confirmed')).data);
  let hash = null;
  for (let i = 0; i < Number(sh.readBigUInt64LE(0)); i++) { const slot = sh.readBigUInt64LE(8 + 40 * i); if (slot < target) break; hash = Buffer.from(sh.subarray(16 + 40 * i, 48 + 40 * i)); }
  assert.ok(hash, 'the entry left SlotHashes before this test read it');
  const before = Buffer.from((await fc.info(C.lane.roll)).data);
  const keyAt = i => new W.web3.PublicKey(before.subarray(W.rollLayout().keys + 32 * i, W.rollLayout().keys + 32 * i + 32));
  const expected = keyAt(fof.drawTry ? fof.drawTry(hash, C.key.toBuffer(), 0, 0, 0, 2) : fof.draw(hash, C.key.toBuffer(), 0, 0, 2));
  // the operator flips the key the draw did not name, and a third key joins: neither may move the draw
  const other = expected.equals(a.publicKey) ? b : a;
  for (let t = 0; t < 20; t++) { const r = await W.try([W.withRem(fc.ix('set_cap', { provider: p, on: false, reuse: 0xffffffff }, { key: other.publicKey, config: fc.config, clerk: fc.clerkPda(other.publicKey) }), [W.rw(C.lane.roll)])], [other]); if (r.ok) break; await new Promise(r => setTimeout(r, 300)); }
  const c3 = await W.clerk(`ff36c-${RUN}`, p);
  laneKeys.ff36 = { p, ks: [a, b, c3] };
  await W.waitSlot((await W.slot()) + 3n);
  const as = await W.try([W.withRem(fc.ix('assign', { bounds: await W.bounds(C.lane.roll, BigInt((await caseOf(C)).ask_slot) + 2n, 3) }, { cranker: W.admin.publicKey, config: fc.config, case: C.key, review: null, slot_hashes: W.SLOT_HASHES }), [W.ro(C.lane.roll)])], [W.admin]);
  assert.ok(as.ok, as.code);
  const s0 = await seatOf(C, 0);
  assert.ok(new W.web3.PublicKey(s0.drawn[0]).equals(expected), `roll changes after the seed slot moved the draw from ${expected.toBase58()} to ${new W.web3.PublicKey(s0.drawn[0]).toBase58()}`);
});

test('FF-37: a streamed draw the clerk cut after reading the letter makes its release provable (no free peek-and-release re-roll)', async () => {
  const L = laneKeys.ff36;
  const prover = await W.newKey(3);
  const C = await W.ask({ provider: L.p });
  const H = await designee(C, 0, L.ks);
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  const after = tk.slot + QUICK.TAKE_GAP + 1n;
  await W.waitSlot(after + 1n);
  // a streamed call cut by the client after `{"finding":"B"`: sealed incomplete (bit0 streamed + bit5)
  const cut = await sealAs(C, tk.salt, 'B', after, { flags: 1 | (1 << 5) });
  await W.waitSlot(after + 3n);
  const rel = await W.release(C, 0, H);
  assert.ok(rel.ok, rel.code);
  // R4-04: the salt is revealed in step 2, EVIDENCE_GAP after the release
  const r0 = BigInt((await fc.decoded('Take', fc.pda('take', C.key, Buffer.from([0]), H.publicKey))).released_slot);
  await W.waitSlot(r0 + QUICK.EVIDENCE_GAP);
  const rv = await W.reveal(C, 0, H, secret);
  assert.ok(rv.ok, rv.code);
  const bond0 = BigInt((await fc.readClerk(H.publicKey)).bond);
  const pr = await W.proveReleased(C, 0, prover, H.publicKey, cut.sealed, cut.response);
  const lost = bond0 - BigInt((await fc.readClerk(H.publicKey)).bond);
  assert.ok(pr.ok && lost * 4n >= bond0, `the cut stream before the release was not provable (${pr.code}); the clerk lost ${lost}`);
});

test('FF-14: a clerk with a counted seat cannot leave before the seat is final', async () => {
  const H = await solo('ff14');
  const C = await W.ask({ answerSlots: 400n, reviewSlots: 400n });
  assert.ok((await W.sealedSeat(C, 0, H, 'A')).ok);
  for (let t = 0; t < 20; t++) { const r = await W.try([W.withRem(fc.ix('set_cap', { provider: 1, on: false, reuse: 0xffffffff }, { key: H.publicKey, config: fc.config, clerk: fc.clerkPda(H.publicKey) }), [W.rw(W.roll0)])], [H]); if (r.ok) break; await new Promise(r => setTimeout(r, 300)); }
  await W.send([fc.ix('request_exit', {}, { key: H.publicKey, config: fc.config, clerk: fc.clerkPda(H.publicKey) })], [H]);
  const k = await fc.readClerk(H.publicKey);
  const c = await caseOf(C);
  assert.ok(BigInt(k.exit_after_slot) >= BigInt(c.answer_end_slot) + BigInt(c.review_slots), `exit at ${k.exit_after_slot}, the case can be reviewed until ${BigInt(c.answer_end_slot) + BigInt(c.review_slots)}`);
  await W.waitSlot((await W.slot()) + 4n);
  const ex = await W.try([fc.ix('exit_clerk', {}, { config: fc.config, clerk: fc.clerkPda(H.publicKey), owner: H.publicKey })], [W.admin]);
  assert.equal(ex.ok, false, 'exit_clerk paid the bond out while the seat can still be reviewed');
});


test('FF-38: one clerk key adds at most one entry to a provider\'s roll (on/off cycling cannot fill the append-only roll)', async () => {
  const X = await W.clerk(`ff38-${RUN}`); // joins provider 1 (H left in FF-14)
  const total = async () => Buffer.from((await fc.info(W.roll0)).data).readUInt32LE(16);
  const t0 = await total();
  for (let i = 0; i < 4; i++) for (const on of [false, true]) {
    for (let t = 0; t < 30; t++) { const r = await W.try([W.withRem(fc.ix('set_cap', { provider: 1, on, reuse: 0xffffffff }, { key: X.publicKey, config: fc.config, clerk: fc.clerkPda(X.publicKey) }), [W.rw(W.roll0)])], [X]); if (r.ok) break; await new Promise(r => setTimeout(r, 300)); }
  }
  const grew = (await total()) - t0;
  assert.ok(grew <= 1, `one key added ${grew} entries in 4 on/off cycles: ${Math.ceil(262144 / grew)} cycles fill a provider's whole roll (RollFull for every honest clerk), and the tombstones dilute every draw`);
});

test('FF-39 / R4-04: once the salt of a release is revealed, nobody can mint evidence that slashes the clerk; and a fast answer dropped by a release inside EVIDENCE_GAP is provable', async () => {
  const L = laneKeys.ff07;
  const griefer = await W.newKey(3);
  const C = await W.ask({ provider: L.p });
  const H = await designee(C, 0, L.ks);
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  await W.waitSlot(tk.slot + QUICK.TAKE_GAP + 4n);
  // the clerk's call failed (no sealed answer it could use); it releases honestly (step 1: the salt stays secret)
  const rel = await W.release(C, 0, H);
  assert.ok(rel.ok, rel.code);
  const releasedAt = BigInt((await fc.decoded('Take', fc.pda('take', C.key, Buffer.from([0]), H.publicKey))).released_slot);
  const early = await W.reveal(C, 0, H, secret);
  assert.ok(!early.ok || (await W.slot()) >= releasedAt + QUICK.EVIDENCE_GAP, 'reveal_release accepted before released_slot + EVIDENCE_GAP');
  if (!early.ok) { await W.waitSlot(releasedAt + QUICK.EVIDENCE_GAP); const rv = await W.reveal(C, 0, H, secret); assert.ok(rv.ok, rv.code); }
  const take = await fc.decoded('Take', fc.pda('take', C.key, Buffer.from([0]), H.publicKey));
  // the salt is public from the reveal: a griefer calls a Grade A notary under it right away; the notary's after_slot is its lowest
  // RPC reading, stale by less than EVIDENCE_GAP (launch: 64 slots against ~50), so the stamp can sit at most GAP - 1 below the reveal
  const salt = Buffer.from(take.salt);
  const revealedAt = BigInt(await W.slot());
  const g = await sealAs(C, salt, 'B', revealedAt - (QUICK.EVIDENCE_GAP - 1n));
  const bond0 = BigInt((await fc.readClerk(H.publicKey)).bond);
  const pr = await W.proveReleased(C, 0, griefer, H.publicKey, g.sealed, g.response);
  const lost = bond0 - BigInt((await fc.readClerk(H.publicKey)).bond);
  assert.ok(!pr.ok && lost === 0n, `a receipt sealed after the reveal (stamped EVIDENCE_GAP - 1 early) slashed the honest clerk ${lost} lamports and banned it`);
  // R4-04: a clerk with a fast readable answer it dislikes releases at once (inside EVIDENCE_GAP of the call): still provable
  const C2 = await W.ask({ provider: L.p });
  const X = await designee(C2, 0, L.ks);
  const secret2 = crypto.randomBytes(32);
  const tk2 = await W.take(C2, 0, X, secret2);
  const after = tk2.slot + QUICK.TAKE_GAP + 1n;
  await W.waitSlot(after);
  const fast = await sealAs(C2, tk2.salt, 'B', after);
  const rel2 = await W.release(C2, 0, X);
  assert.ok(rel2.ok, rel2.code);
  const r2 = BigInt((await fc.decoded('Take', fc.pda('take', C2.key, Buffer.from([0]), X.publicKey))).released_slot);
  await W.waitSlot(r2 + QUICK.EVIDENCE_GAP);
  assert.ok((await W.reveal(C2, 0, X, secret2)).ok);
  const xb0 = BigInt((await fc.readClerk(X.publicKey)).bond);
  const pr2 = await W.proveReleased(C2, 0, griefer, X.publicKey, fast.sealed, fast.response);
  const xlost = xb0 - BigInt((await fc.readClerk(X.publicKey)).bond);
  assert.ok(pr2.ok && xlost > 0n, `a readable answer whose call started ${r2 - after} slot(s) before the release was not provable (${pr2.code})`);
});
