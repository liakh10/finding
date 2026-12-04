// The crank (audit2 A2-06): the permissionless instructions that move a case along, sent by anyone who runs this:
//   assign (a case, then its review) · redesignate (a seat's next phase, or the third attested clerk) · settle_attested (per seat) ·
//   tally · callback · tally_review · close_case · charge_release (R4-04: a release whose salt was not revealed in its window)
// It follows the program's events (no account scans), reads each open case by address, decides from chain state what is due
// (`nextActions`, a pure function), simulates before it sends (another cranker's success costs nothing), never sends the same action
// twice at once, backs off after a refusal, and stops at the operator's daily fee limit. It holds no provider key and never answers
// a seat; `finding-clerk run --crank` runs it next to the clerk, `finding-clerk crank` on its own.
import fs from 'node:fs';
import path from 'node:path';
import web3 from '@solana/web3.js';
import { FindingChain, SYSVAR_SLOT_HASHES } from './finding.mjs';
import { Follower } from './follow.mjs';
import { readRoll, rollBound, LATE_TAKE } from './draw.mjs';
import { Lookups, LOOKUP_OVER } from './lookup.mjs';
import { scrub } from './vault.mjs';

const { PublicKey } = web3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ZERO = PublicKey.default.toBase58();
export const C_OPEN = 1, C_TALLIED = 2, R_OPEN = 1, R_TALLIED = 2;
export const S_OPEN = 0, S_SEALED = 1, S_ATTESTED = 2, S_COMMITTING = 5, NONE = 255;
export const F_PROVISIONAL = 1, F_FINAL = 2, F_OVERTURNED = 3, F_NO_FINDING = 4;
export const ASSIGN_DELAY = 2;
/** the compute budget of an assign: the measured worst case 286,545 CU (9 attested seats, every try missing) with a margin */
export const ASSIGN_CU = 400_000;
const B = v => BigInt(v ?? 0);
const key = k => (k ? new PublicKey(k).toBase58() : ZERO);

export function isFinal(f, slot) {
  if (!f) return false;
  if (f.status === F_FINAL || f.status === F_OVERTURNED) return true;
  return (f.status === F_PROVISIONAL || f.status === F_NO_FINDING) && !f.review_pending && B(slot) >= B(f.final_after_slot);
}

/**
 * What is due for one case at `slot`. Pure: chain state in, actions out.
 * @returns {actions: [{action, seat?}], wakeAt: bigint|null (the next slot worth a look when nothing is due), done: bool (stop watching)}
 */
export function nextActions({ slot, params, c, finding, review, closeCases = true, lateTake = LATE_TAKE }) {
  slot = B(slot);
  if (!c) return { actions: [], wakeAt: null, done: true };
  const actions = [];
  let wakeAt = null;
  const wake = s => { s = B(s); if (wakeAt === null || s < wakeAt) wakeAt = s; };
  // A2-01: a seat still open when its phase ended gets the next phase's clerk(s); right after a split, the third clerk
  const redesignateDue = (seats, holder, court) => {
    const end = B(holder.answer_end_slot);
    if (slot > end) return;
    const d = B(c.designated_slots) > 0n ? B(c.designated_slots) : B(params.designated_slots) > 0n ? B(params.designated_slots) : 1n;
    seats.forEach((s, i) => {
      const seat = (court ? 16 : 0) + i;
      if (!court && s.status === S_COMMITTING && s.needed === 3 && key(s.drawn[2]) === ZERO) { actions.push({ action: 'redesignate', seat }); return; }
      const open = s.status === S_OPEN || (!court && s.status === S_COMMITTING && s.n_commits < s.needed);
      if (!open) return;
      // FF-35: a seat taken in this phase moves on only after max(phase end, take + LATE_TAKE) (its clerk may still post)
      let at = B(s.drawn_slot) + d;
      if (key(s.taker) !== ZERO && B(s.taken_slot) >= B(s.drawn_slot) && B(s.taken_slot) + B(lateTake) > at) at = B(s.taken_slot) + B(lateTake);
      if (slot >= at) actions.push({ action: 'redesignate', seat }); else wake(at);
    });
  };
  const settleDue = seats => {
    let waiting = false;
    seats.forEach((s, i) => {
      if (s.status !== S_COMMITTING) return;
      const n = s.n_commits;
      const all = n === s.needed && [...s.reveals].slice(0, n).every(r => r !== NONE);
      const closes = B(s.commit_end_slot) + B(c.reveal_slots ?? params.reveal_slots);
      if (all || slot > closes) actions.push({ action: 'settle_attested', seat: i });
      else { waiting = true; wake(closes + 1n); }
    });
    return waiting;
  };
  if (c.status === C_OPEN) {
    if (!B(c.assigned_slot)) {
      const at = B(c.ask_slot) + BigInt(ASSIGN_DELAY) + 1n;
      if (slot >= at) actions.push({ action: 'assign' }); else wake(at);
      return { actions, wakeAt, done: false };
    }
    const committing = settleDue(c.seats);
    if (actions.length) return { actions, wakeAt, done: false }; // settle first, then look again
    redesignateDue(c.seats, c, false);
    const resolved = c.seats.every(s => s.status !== S_OPEN && s.status !== S_COMMITTING);
    if (!committing && (resolved || slot > B(c.answer_end_slot))) actions.push({ action: 'tally' });
    else if (!committing) wake(B(c.answer_end_slot) + 1n);
    return { actions, wakeAt, done: false };
  }
  if (c.status === C_TALLIED) {
    if (c.callback && !c.callback_done) actions.push({ action: 'callback' });
    const hasReview = key(c.review) !== ZERO;
    if (hasReview && review && review.status === R_OPEN) {
      if (!B(review.assigned_slot)) {
        const at = B(review.request_slot) + BigInt(ASSIGN_DELAY) + 1n;
        if (slot >= at) actions.push({ action: 'assign_review' }); else wake(at);
      } else {
        redesignateDue(review.seats, review, true);
        const resolved = review.seats.every(s => s.status !== S_OPEN && s.status !== S_COMMITTING);
        if (resolved || slot > B(review.answer_end_slot)) actions.push({ action: 'tally_review' });
        else wake(B(review.answer_end_slot) + 1n);
      }
      return { actions, wakeAt, done: false };
    }
    if (actions.length) return { actions, wakeAt, done: false };
    // nothing pending but the close: after the finding is final and the clerks' exit window passed (FZ-05)
    if (!finding) return { actions, wakeAt: null, done: true };
    if (!isFinal(finding, slot)) { if (!finding.review_pending && B(finding.final_after_slot) < (1n << 63n)) wake(B(finding.final_after_slot)); return { actions, wakeAt, done: false }; }
    if (!closeCases) return { actions, wakeAt: null, done: true };
    const closeAt = B(finding.final_after_slot) + B(params.exit_slots);
    if (hasReview && (!review || review.status !== R_TALLIED)) return { actions, wakeAt: null, done: true };
    if (slot >= closeAt) actions.push({ action: 'close_case' }); else wake(closeAt);
    return { actions, wakeAt, done: false };
  }
  return { actions: [], wakeAt: null, done: true };
}

export class Crank {
  /**
   * @param o {rpc, wsRpc?, signer (Keypair), dataDir, pollMs, maxLamportsPerDay (fee limit, default 0.01 SOL), feeLamports (per
   *           transaction, default 5,000), closeCases (default true), maxAttempts (per case and action before it waits for the next
   *           event, default 6), log, findingIdl?, lookupTables? (addresses of address lookup tables to use, e.g. the launch table;
   *           FOF_CRANK_LOOKUP)}
   */
  constructor(o) {
    this.o = { pollMs: 2000, maxLamportsPerDay: 10_000_000, feeLamports: 5000, closeCases: true, maxAttempts: 6, lateTake: LATE_TAKE, ...o };
    this.conn = o.conn || new web3.Connection(o.rpc, { commitment: 'confirmed', wsEndpoint: o.wsRpc });
    this.fc = o.fc || new FindingChain({ conn: this.conn, ...(o.findingIdl ? { idl: o.findingIdl } : {}) });
    this.me = o.signer.publicKey;
    this.log = o.log || (m => process.stdout.write(`[crank] ${scrub(m)}\n`));
    fs.mkdirSync(o.dataDir, { recursive: true, mode: 0o700 });
    this.casesFile = path.join(o.dataDir, 'crank-cases.json');
    this.spendFile = path.join(o.dataDir, 'crank-spend.json');
    this.cases = new Map(); // case -> {wakeAt: bigint, fails: Map(action -> {n, until})}
    try { for (const k of JSON.parse(fs.readFileSync(this.casesFile, 'utf8'))) this.cases.set(k, { wakeAt: 0n, fails: new Map() }); } catch { /* first run */ }
    // R4-04: releases waiting for their reveal (SeatReleased → ReleaseRevealed / ReleaseCharged): case:seat:clerk -> {until}
    this.releasesFile = path.join(o.dataDir, 'crank-releases.json');
    this.releases = new Map();
    try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(this.releasesFile, 'utf8')))) this.releases.set(k, { until: B(v.until), fails: 0, next: 0n }); } catch { /* first run */ }
    this.inflight = new Set();
    this.history = []; // the last cranks sent: {action, seat?, case, sig, slot}
    this.stats = { started: Date.now(), sent: 0, earned: 0n, skipped_budget: 0, errors: 0, last_error: null, by_action: {} };
    // R5-04: an instruction with many roll pages goes through lookup tables (the given ones, then the crank's own)
    this.lookups = new Lookups({ conn: this.conn, signer: o.signer, file: path.join(o.dataDir, 'crank-lookup.json'), tables: o.lookupTables || [],
      send: ixs => this.fc.send(ixs, [o.signer]), log: m => this.log(m) });
    this.follower = new Follower({ fc: this.fc, cursorFile: path.join(o.dataDir, 'crank-cursor.json'), pollMs: this.o.pollMs, txTries: o.txTries, txRetryMs: o.txRetryMs,
      onEvent: ev => this.onEvent(ev), onError: e => this.fail(e) });
  }
  fail(e) { this.stats.errors++; this.stats.last_error = scrub(e?.message || String(e)).slice(0, 300); }
  status() { return { cranker: this.me.toBase58(), watching: this.cases.size, events: this.follower.events, cursor: this.follower.cursor, spent_today: this.spentToday(), limit_per_day: this.o.maxLamportsPerDay, ...this.stats, earned: this.stats.earned.toString() }; }
  save() { fs.writeFileSync(this.casesFile, JSON.stringify([...this.cases.keys()])); }
  saveReleases() { fs.writeFileSync(this.releasesFile, JSON.stringify(Object.fromEntries([...this.releases].map(([k, v]) => [k, { until: String(v.until) }])))); }
  track(caseKey) {
    const k = key(caseKey);
    const w = this.cases.get(k);
    if (w) { w.wakeAt = 0n; w.fails.clear(); return; } // an event about a watched case: look again now, forget old refusals
    this.cases.set(k, { wakeAt: 0n, fails: new Map() });
    if (this.cases.size > 20_000) this.cases.delete(this.cases.keys().next().value);
    this.save();
  }
  async onEvent({ name, data }) {
    if (data?.case) this.track(data.case);
    if (data?.cranker && key(data.cranker) === this.me.toBase58() && data.crank_fee !== undefined) this.stats.earned += B(data.crank_fee);
    if (name === 'CaseClosed') { this.cases.delete(key(data.case)); this.save(); }
    const rk = data?.clerk !== undefined && data?.seat !== undefined ? `${key(data.case)}:${data.seat}:${key(data.clerk)}` : null;
    if (name === 'SeatReleased' && rk) { this.releases.set(rk, { until: B(data.reveal_until_slot), fails: 0, next: 0n }); this.saveReleases(); }
    if ((name === 'ReleaseRevealed' || name === 'ReleaseCharged') && rk && this.releases.delete(rk)) this.saveReleases();
  }

  // ---- the operator's daily fee limit
  spentToday() { const day = new Date().toISOString().slice(0, 10); try { const c = JSON.parse(fs.readFileSync(this.spendFile, 'utf8')); return c.day === day ? c.lamports : 0; } catch { return 0; } }
  spend() {
    const day = new Date().toISOString().slice(0, 10), now = this.spentToday();
    if (now + this.o.feeLamports > this.o.maxLamportsPerDay) return false;
    fs.writeFileSync(this.spendFile, JSON.stringify({ day, lamports: now + this.o.feeLamports }));
    return true;
  }

  async start({ websocket = true } = {}) {
    this.running = true;
    await this.follower.start({ websocket });
    this.loop = (async () => { while (this.running) { await this.tick().catch(e => this.fail(e)); await sleep(this.o.pollMs); } })();
  }
  async stop() { this.running = false; await this.follower.stop(); await this.loop; }

  async params() {
    if (!this.cfg || Date.now() - this.cfgAt > 60_000) { this.cfg = await this.fc.readConfig(); this.cfgAt = Date.now(); }
    return this.cfg.params;
  }
  /** one pass over the watched cases that are due for a look */
  async tick(slot = null) {
    slot = B(slot ?? await this.conn.getSlot('confirmed'));
    let charged = await this.stepReleases(slot).catch(e => { this.fail(e); return 0; });
    if (!this.cases.size) return charged;
    const params = await this.params();
    let sent = 0;
    for (const [k, w] of [...this.cases]) {
      if (slot < w.wakeAt) continue;
      sent += await this.step(k, w, slot, params).catch(e => { this.fail(e); return 0; });
    }
    return sent + charged;
  }
  /** R4-04: charge_release for every release whose reveal window closed without the reveal (simulated first: a reveal or another
   *  cranker's charge makes it ReleaseState, and the entry is dropped) */
  async stepReleases(slot) {
    let sent = 0;
    for (const [rk, r] of [...this.releases]) {
      if (slot <= r.until || slot < r.next) continue;
      const [caseKey, seat, clerk] = rk.split(':');
      const id = `${rk}:charge_release`;
      if (this.inflight.has(id)) continue;
      this.inflight.add(id);
      try {
        const c = new PublicKey(caseKey), k = new PublicKey(clerk), code = Number(seat);
        const ixn = this.fc.ix('charge_release', { seat: code }, { cranker: this.me, config: this.fc.config, case: c, review: code >= 16 ? this.fc.reviewPda(c) : null,
          take: this.fc.pda('take', c, Buffer.from([code]), k), clerk: this.fc.clerkPda(k), review_fund: this.fc.pool(1) });
        const sim = await this.simulate(ixn);
        if (sim.err) {
          if (/ReleaseState|AccountNotInitialized|ConstraintSeeds/.test(sim.why || '') || ++r.fails >= this.o.maxAttempts) { this.releases.delete(rk); this.saveReleases(); }
          else r.next = slot + BigInt(Math.min(600, 15 * 2 ** r.fails));
          continue;
        }
        if (!this.spend()) { this.stats.skipped_budget++; r.next = slot + 150n; continue; }
        const sig = await this.fc.send([ixn], [this.o.signer], { cu: 100_000 });
        this.stats.sent++; this.stats.by_action.charge_release = (this.stats.by_action.charge_release || 0) + 1; sent++;
        this.releases.delete(rk); this.saveReleases();
        this.history.push({ action: 'charge_release', seat: code, case: caseKey, sig, slot: Number(slot) }); if (this.history.length > 1000) this.history.shift();
        this.log(`charge_release seat ${code} ${caseKey} clerk ${clerk} (${sig})`);
      } catch (e) {
        r.next = slot + BigInt(Math.min(600, 15 * 2 ** ++r.fails)); this.fail(e);
      } finally { this.inflight.delete(id); }
    }
    return sent;
  }
  async step(k, w, slot, params) {
    const caseKey = new PublicKey(k);
    const c = await this.fc.readCase(caseKey);
    const finding = c ? await this.fc.decoded('Finding', this.fc.findingPda(caseKey)) : null;
    const review = c && key(c.review) !== ZERO ? await this.fc.readReview(new PublicKey(c.review)) : null;
    const r = nextActions({ slot, params, c, finding, review, closeCases: this.o.closeCases, lateTake: this.o.lateTake });
    if (r.done) { this.cases.delete(k); this.save(); return 0; }
    let sent = 0, waiting = false;
    for (const a of r.actions) {
      const id = `${k}:${a.action}:${a.seat ?? ''}`;
      const f = w.fails.get(id);
      if (this.inflight.has(id)) { waiting = true; continue; }
      if (f && (f.n >= this.o.maxAttempts || slot < f.until)) { if (f.n < this.o.maxAttempts) waiting = true; continue; } // parked until the next event, or backing off
      this.inflight.add(id);
      try {
        const ixn = await this.build(a, { caseKey, c, finding, review });
        const lookups = await this.lookupsFor(ixn);
        const sim = await this.simulate(ixn, lookups);
        if (sim.err) { // not due after all, or another cranker was first: nothing is sent, nothing is spent
          const n = (f?.n || 0) + 1;
          w.fails.set(id, { n, until: slot + BigInt(Math.min(600, 15 * 2 ** n)), why: sim.why });
          waiting = true;
          continue;
        }
        if (!this.spend()) { this.stats.skipped_budget++; if (!this.budgetLogged) { this.budgetLogged = true; this.log(`the daily fee limit of ${this.o.maxLamportsPerDay} lamports is reached: no more cranks today`); } waiting = true; continue; }
        // CU (program suite, R4-01/R4-03): an assign of 7 seats on a roll with 94% departed entries 97,085 (105,382 past SlotHashes);
        // the most an assign can draw (9 attested seats, 576 tries all missing) 286,545, flat however late the crank is
        const cu = a.action === 'assign' || a.action === 'assign_review' ? ASSIGN_CU : a.action === 'tally_review' ? 600_000 : 400_000;
        const sig = await this.fc.send([ixn], [this.o.signer], { cu, lookups });
        this.stats.sent++; this.stats.by_action[a.action] = (this.stats.by_action[a.action] || 0) + 1; sent++;
        w.fails.delete(id);
        this.history.push({ action: a.action, seat: a.seat, case: k, sig, slot: Number(slot) }); if (this.history.length > 1000) this.history.shift();
        this.log(`${a.action}${a.seat !== undefined ? ` seat ${a.seat}` : ''} ${k} (${sig})`);
      } catch (e) {
        const n = (f?.n || 0) + 1;
        w.fails.set(id, { n, until: slot + BigInt(Math.min(600, 15 * 2 ** n)), why: scrub(e.message).slice(0, 160) });
        this.fail(e); waiting = true;
      } finally { this.inflight.delete(id); }
    }
    // after a send the state changed: look again next round; else sleep until the next deadline (an event wakes the case earlier)
    w.wakeAt = sent ? 0n : waiting ? slot + 15n : r.wakeAt ?? slot + 1500n;
    return sent;
  }
  /** R5-04: the lookup tables for an instruction with more than LOOKUP_OVER accounts (every roll page of a draw); none otherwise */
  async lookupsFor(ixn) { return ixn.keys.length > LOOKUP_OVER ? this.lookups.tablesFor([ixn]) : []; }
  async simulate(ixn, lookups = []) {
    const { blockhash } = await this.conn.getLatestBlockhash('confirmed');
    const msg = new web3.TransactionMessage({ payerKey: this.me, recentBlockhash: blockhash, instructions: [web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ixn] }).compileToV0Message(lookups);
    const r = await this.conn.simulateTransaction(new web3.VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    if (!r.value.err) return { err: null };
    return { err: r.value.err, why: /Error Code: (\w+)/.exec((r.value.logs || []).join('\n'))?.[1] || JSON.stringify(r.value.err).slice(0, 80) };
  }

  /** every page of a provider's roll (page 0 holds the total), read-only: a draw may land on any of them (R5-04: no cap; the
   *  transaction carries them through lookup tables) */
  async rollPages(provider) {
    const r = await readRoll(this.fc, provider);
    return r.exists ? Array.from({ length: r.pages }, (_, i) => this.fc.rollPda(provider, i)) : [];
  }
  async build(a, { caseKey, c, finding, review }) {
    const fc = this.fc, me = this.me;
    const ro = pubkey => ({ pubkey: new PublicKey(pubkey), isSigner: false, isWritable: false });
    const rw = pubkey => ({ pubkey: new PublicKey(pubkey), isSigner: false, isWritable: true });
    const base = { cranker: me, config: fc.config, case: caseKey, finding: fc.findingPda(caseKey), review_fund: fc.pool(1), slot_hashes: SYSVAR_SLOT_HASHES, payer: new PublicKey(c.payer) };
    const add = (ixn, keys) => { ixn.keys.push(...keys); return ixn; };
    // a seat still open at the tally whose phase clerk took it and posted nothing: that clerk pays (R2-03), so its Clerk is passed
    const takers = (seats, court) => [...new Set(seats.filter(s => (s.status === S_OPEN || (court && s.status === S_COMMITTING)) && key(s.taker) !== ZERO && B(s.taken_slot) >= B(s.drawn_slot))
      .map(s => fc.clerkPda(new PublicKey(s.taker)).toBase58()))].map(rw);
    const pagesOf = async seats => { const out = []; for (const p of [...new Set(seats.map(s => s.provider))]) out.push(...(await this.rollPages(p)).map(ro)); return out; };
    switch (a.action) {
      // R3-03: per seat, the entries of its provider's roll created before the seed slot (ask_slot + 2; a review's request_slot + 2)
      case 'assign': return add(fc.ix('assign', { bounds: await Promise.all(c.seats.map(s => rollBound(fc, s.provider, B(c.ask_slot) + 2n))) }, { ...base, review: null }), await pagesOf(c.seats));
      case 'assign_review': return add(fc.ix('assign', { bounds: await Promise.all(review.seats.map(s => rollBound(fc, s.provider, B(review.request_slot) + 2n))) }, { ...base, review: new PublicKey(c.review) }), await pagesOf(review.seats));
      case 'redesignate': {
        const court = a.seat >= 16, st = (court ? review : c).seats[a.seat % 16];
        const keys = (await this.rollPages(st.provider)).map(ro);
        if (!keys.length || !(await readRoll(fc, st.provider)).total) throw new Error(`no clerk on the roll of provider ${st.provider}: nothing to designate`);
        // A2-02: the phase's taker that posted nothing pays its miss here: its Clerk account, writable
        if (key(st.taker) !== ZERO && B(st.taken_slot) >= B(st.drawn_slot)) keys.push(rw(fc.clerkPda(new PublicKey(st.taker))));
        // R3-03: the seed slot is the phase end (the third attested clerk: drawn_slot + 1)
        const third = !court && st.needed === 3 && key(st.drawn[2]) === ZERO && st.status === S_COMMITTING;
        const d = B(c.designated_slots) > 0n ? B(c.designated_slots) : 1n;
        const bound = await rollBound(fc, st.provider, third ? B(st.drawn_slot) + 1n : B(st.drawn_slot) + d);
        return add(fc.ix('redesignate', { seat: a.seat, bound }, { ...base, review: court ? new PublicKey(c.review) : null }), keys);
      }
      case 'settle_attested': {
        const s = c.seats[a.seat];
        return add(fc.ix('settle_attested', { seat: a.seat }, base), [...s.committers].slice(0, s.n_commits).map(k => rw(fc.clerkPda(new PublicKey(k)))));
      }
      case 'tally': return add(fc.ix('tally', {}, base), takers(c.seats, false)); // R2-03: the Clerk of every silent taker of an open seat
      case 'callback': {
        const spec = c.callback;
        return add(fc.ix('callback', {}, { ...base, authority: fc.pda('callback', caseKey), callback_program: new PublicKey(spec.program) }),
          spec.accounts.map((k, i) => ((spec.writable >> i) & 1 ? rw(k) : ro(k))));
      }
      case 'tally_review': {
        // upheld pays the bench's voting clerks: their Clerk accounts in seat order
        const voters = c.seats.filter(s => s.status === S_SEALED || s.status === S_ATTESTED).map(s => rw(fc.clerkPda(new PublicKey(s.clerk))));
        const seen = new Set(voters.map(k => k.pubkey.toBase58()));
        return add(fc.ix('tally_review', {}, { ...base, review: new PublicKey(c.review), reviewer: new PublicKey(review.reviewer) }), [...voters, ...takers(review.seats, true).filter(k => !seen.has(k.pubkey.toBase58()))]);
      }
      case 'close_case': {
        const hasReview = key(c.review) !== ZERO;
        return fc.ix('close_case', {}, { ...base, record: new PublicKey(c.record), review: hasReview ? new PublicKey(c.review) : null, reviewer: hasReview && review ? new PublicKey(review.reviewer) : new PublicKey(c.payer) });
      }
      default: throw new Error(`unknown crank action ${a.action}`);
    }
  }
}
