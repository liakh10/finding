// Finding of Fact audit: proofs on the local chain (zsh audit/chain/build.sh && zsh audit/chain/chain.sh start, then
// node --test audit/chain/). Each test states the secure behaviour against the `finding` program's quick build (from a git archive of
// the commit in build/quick/BUILT_FROM) and fails while its FF finding is open. Receipts are minted by the world's own local notaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { world, fof, BOND, SEAT_FEE } from './world.mjs';

const W = await world();
const fc = W.fc;
const RUN = Date.now().toString(36);
const QUICK = { TAKE_GAP: 2n, POST_GAP: 4n, EVIDENCE_GAP: 2n }; // state.rs floors, `quick` feature
W.postGap = QUICK.POST_GAP;
const NONE = 255;
let current = null;
/** registers a fresh clerk and makes it the only key on provider 1's roll, so every draw designates it */
async function solo(name) {
  if (current) {
    const k = await fc.readClerk(current.publicKey);
    if (k && k.caps !== 0n && BigInt(k.caps) !== 0n) await W.send([W.withRem(fc.ix('set_cap', { provider: 1, on: false }, { key: current.publicKey, config: fc.config, clerk: fc.clerkPda(current.publicKey) }), [W.rw(W.roll0)])], [current]);
  }
  current = await W.clerk(`${name}-${RUN}`);
  return current;
}
const caseOf = C => fc.readCase(C.key);
const seatOf = async (C, i) => (await caseOf(C)).seats[i];
/** a receipt sealed under `salt` reading `letter`, at `after`, by notary N (flags extra) */
async function sealAs(C, salt, letter, after, { N = W.notaryA, flags = 0 } = {}) {
  const response = W.answer(letter);
  const [sealed] = await W.seal(N, [{ request_commit: W.reqCommit(C, salt), response_commit: fof.responseCommit(salt, response), after_slot: after, flags }]);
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

test('FF-23 + FF-03 + FF-24: only pre-reveal, valid, Grade A, different-letter (or streamed) evidence proves a cherry pick', async () => {
  const H = await solo('ff23');
  const prover = await W.newKey(5);
  const C = await W.ask();
  const posted = [];
  for (const seat of [0, 1, 2]) {
    const secret = crypto.randomBytes(32);
    const tk = await W.take(C, seat, H, secret);
    const after = tk.slot + 3n;
    await W.waitSlot(after + 1n);
    // the cheater's second draw, made before the post: B (seat 0, 1) or streamed A (seat 2)
    const early = await sealAs(C, tk.salt, seat === 2 ? 'A' : 'B', after - 1n, { flags: seat === 2 ? 1 : 0 });
    const counted = await sealAs(C, tk.salt, 'A', after);
    const r = await W.post(C, seat, H, secret, counted.sealed, counted.response);
    assert.ok(r.ok, r.code);
    posted.push({ seat, tk, early, s: await seatOf(C, seat) });
  }
  const p0 = posted[0];
  const postedSlot = BigInt(p0.s.posted_slot);
  // griefer: after the reveal, a different letter, stamped as early as staleness allows
  const grief = await sealAs(C, p0.tk.salt, 'B', postedSlot - QUICK.EVIDENCE_GAP + 1n);
  assert.equal((await W.prove(C, 0, prover, H.publicKey, grief.sealed, grief.response)).ok, false, 'post-reveal evidence slashed the clerk');
  // honest retry shapes are not evidence: upstream error (bit5), the same letter, Grade B evidence
  const e5 = await sealAs(C, p0.tk.salt, 'B', p0.early.sealed.after_slot, { flags: 1 << 5 });
  assert.equal((await W.prove(C, 0, prover, H.publicKey, e5.sealed, e5.response)).ok, false, 'a bit5 receipt proved a cherry pick');
  const same = await sealAs(C, p0.tk.salt, 'A', p0.early.sealed.after_slot);
  assert.equal((await W.prove(C, 0, prover, H.publicKey, same.sealed, same.response)).ok, false, 'a same-letter receipt proved a cherry pick');
  const gb = await sealAs(C, p0.tk.salt, 'B', p0.early.sealed.after_slot, { N: W.notaryB });
  assert.equal((await W.prove(C, 0, prover, H.publicKey, gb.sealed, gb.response)).ok, false, 'Grade B evidence slashed the clerk');
  // the cheater's own pre-post draw proves (different letter)
  const fund0 = await W.pool(1);
  const r = await W.prove(C, 0, prover, H.publicKey, p0.early.sealed, p0.early.response);
  assert.ok(r.ok, `a real cherry pick was not provable: ${r.code}`);
  assert.equal((await seatOf(C, 0)).status, 4); // S_VOID
  const k = await fc.readClerk(H.publicKey);
  assert.equal(BigInt(k.cheats), 1n);
  assert.ok((await W.pool(1)).lamports >= fund0.lamports, 'the Review Fund fell on a cherry-pick proof');
});

test('FF-26: proving one\'s own cherry pick costs the clerk at least a quarter of its bond', async () => {
  const H = await solo('ff26');
  const C = await W.ask();
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 0, H, secret);
  const after = tk.slot + 3n;
  await W.waitSlot(after + 1n);
  const spare = await sealAs(C, tk.salt, 'B', after - 1n);
  const counted = await sealAs(C, tk.salt, 'A', after);
  assert.ok((await W.post(C, 0, H, secret, counted.sealed, counted.response)).ok);
  const wealth = async () => (await W.balance(H.publicKey)) + BigInt((await fc.readClerk(H.publicKey)).bond);
  const before = await wealth();
  const r = await W.prove(C, 0, H, H.publicKey, spare.sealed, spare.response); // the clerk proves against itself
  assert.ok(r.ok, r.code);
  const cost = before - (await wealth()) - SEAT_FEE; // the fee refund to the payer is not the cost of the proof
  assert.ok(cost * 4n >= BigInt(BOND), `self-proof cost ${cost} lamports of a ${BOND} bond (the prover takes the whole slash)`);
});

test('FF-05 + FF-16: a withheld seat never strengthens a finding; close_case keeps the Finding', async () => {
  const H = await solo('ff05');
  const C = await W.ask({ standard: 2, answerSlots: 40n, reviewSlots: 0n }); // beyond
  assert.ok((await W.sealedSeat(C, 0, H, 'A')).ok);
  assert.ok((await W.sealedSeat(C, 1, H, 'A')).ok);
  // seat 2 (a B in the full bench) is withheld
  const c = await caseOf(C);
  await W.waitSlot(BigInt(c.answer_end_slot) + 1n);
  const t = await W.tally(C);
  assert.ok(t.ok, t.code);
  const f = await fc.decoded('Finding', C.finding);
  assert.equal(f.option, NONE, 'two of three seats made a "beyond" finding');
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

test('FF-02b: a Full Court that reaches no finding is not an overturn; the stake comes back; the bench\'s finding goes final', async () => {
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
  const back = (await W.balance(reviewer.publicKey)) - bal0;
  assert.ok(back >= BigInt(r.stake), `stake ${r.stake} not returned (got ${back})`);
  assert.ok((await W.pool(1)).lamports >= fundBefore.lamports);
});

test('FF-27 (INV): every pool holds exactly rent + inflow - outflow after reviews and proofs', async () => {
  for (const kind of [1, 2]) {
    const p = await W.pool(kind);
    assert.equal(p.lamports - p.rent, p.inflow - p.outflow, `pool ${kind}: lamports above rent ${p.lamports - p.rent}, counters say ${p.inflow - p.outflow}`);
  }
});

test('FF-28: a cherry pick proven on a Full Court seat refunds that seat\'s fee to the reviewer who paid it', async () => {
  const H = await solo('ff28');
  const reviewer = await W.newKey(5);
  const prover = await W.newKey(5);
  const C = await W.ask({ standard: 0, answerSlots: 400n, reviewSlots: 400n });
  await benchOf(C, 'A', H);
  assert.ok((await W.tally(C)).ok);
  await W.requestReview(C, reviewer);
  const secret = crypto.randomBytes(32);
  const tk = await W.take(C, 16, H, secret, C.review);
  const after = tk.slot + 3n;
  await W.waitSlot(after + 1n);
  const spare = await sealAs(C, tk.salt, 'B', after - 1n);
  const counted = await sealAs(C, tk.salt, 'A', after);
  assert.ok((await W.post(C, 16, H, secret, counted.sealed, counted.response)).ok);
  const bal0 = await W.balance(reviewer.publicKey);
  const r = await W.prove(C, 16, prover, H.publicKey, spare.sealed, spare.response);
  assert.ok(r.ok, r.code);
  assert.equal((await W.balance(reviewer.publicKey)) - bal0, SEAT_FEE, 'the court seat\'s fee went to the case payer, not the reviewer');
});

test('FF-14: a clerk with a counted seat cannot leave before the seat is final', async () => {
  const H = await solo('ff14');
  const C = await W.ask({ answerSlots: 400n, reviewSlots: 400n });
  assert.ok((await W.sealedSeat(C, 0, H, 'A')).ok);
  await W.send([W.withRem(fc.ix('set_cap', { provider: 1, on: false }, { key: H.publicKey, config: fc.config, clerk: fc.clerkPda(H.publicKey) }), [W.rw(W.roll0)])], [H]);
  current = null;
  await W.send([fc.ix('request_exit', {}, { key: H.publicKey, config: fc.config, clerk: fc.clerkPda(H.publicKey) })], [H]);
  const k = await fc.readClerk(H.publicKey);
  const c = await caseOf(C);
  assert.ok(BigInt(k.exit_after_slot) >= BigInt(c.answer_end_slot) + BigInt(c.review_slots), `exit at ${k.exit_after_slot}, the case can be reviewed until ${BigInt(c.answer_end_slot) + BigInt(c.review_slots)}`);
  await W.waitSlot((await W.slot()) + 4n);
  const ex = await W.try([fc.ix('exit_clerk', {}, { config: fc.config, clerk: fc.clerkPda(H.publicKey), owner: H.publicKey })], [W.admin]);
  assert.equal(ex.ok, false, 'exit_clerk paid the bond out while the seat can still be reviewed');
});
