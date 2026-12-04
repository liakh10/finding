// The clerk daemon (SPEC §6): follow the finding program's events (websocket logs + a signature poll as the fallback, never an account
// scan), pick up the seats drawn for this clerk, run each one (sealed through a notary, or attested), post, and claim earnings.
// It never chooses an answer: it runs the seat's template and posts the first countable sealed result.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import web3 from '@solana/web3.js';
import { FindingChain } from './finding.mjs';
import { ApostilleChain } from './apostille.mjs';
import { Journal } from './journal.mjs';
import { runSealedSeat } from './seat.mjs';
import { attestedCommitPhase, attestedRevealPhase } from './attested.mjs';
import { seatSalt, seatSecret, b58encode, promptBytes, sha256, TAG } from './case.mjs';
import { jsonEscape } from './template.mjs';
import { matchTemplate, allTemplates } from './templates.mjs';
import { encodePayload } from './payload.mjs';
import { scrub } from './vault.mjs';
import * as tx from './txs.mjs';
import { designation, LATE_TAKE } from './draw.mjs';

const { PublicKey } = web3;
const S_OPEN = 0, S_COMMITTING = 5, MODE_ATTESTED = 2;
const FINISHED = new Set(['released', 'posted', 'done', 'gave_up', 'closed', 'revealed', 'error', 'refused', 'no_key', 'fee_below_minimum', 'daily_cap', 'bond_below_attested', 'unreadable']);
const PROVIDER_NAME = { 1: 'anthropic', 2: 'openai', 3: 'google', 4: 'xai', 5: 'openrouter' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/**
 * The prompt of a case, taken from its prepared Record (FZ-16): the escaped prompt prepare_record wrote is exactly what the program
 * hashes into the request commit, so the clerk sends those bytes (unescaped) and refuses the seat unless everything agrees:
 * the Record is prepared and locked for this case, its bytes hash to the case's record_hash, and the clerk's own assembly of the
 * prompt from the question, options and record (CONTRACT §3) gives the same escaped bytes. A mismatch means a rule or layout version
 * this clerk does not know: no model call is made.
 */
export function preparedPrompt({ caseKey, c, rec }) {
  if (!rec) throw new Error(`case ${caseKey}: no Record account`);
  if (!rec.prepared || !rec.locked) throw new Error(`case ${caseKey}: the Record is not prepared and locked (prep ${rec.prep}, locked ${rec.locked})`);
  if (rec.case.toBase58() !== new PublicKey(caseKey).toBase58()) throw new Error(`case ${caseKey}: the Record was prepared for another case`);
  const h = sha256(TAG.RECORD, rec.raw);
  if (!h.equals(Buffer.from(rec.recordHash)) || !h.equals(Buffer.from(c.record_hash))) throw new Error(`case ${caseKey}: the Record bytes do not hash to the case's record_hash`);
  const prompt = Buffer.from(JSON.parse(`"${rec.escapedPrompt.toString('utf8')}"`), 'utf8');
  const own = promptBytes({ caseKey, question: rec.question, options: rec.options, record: rec.record });
  if (!own.equals(prompt) || !jsonEscape(own).equals(rec.escapedPrompt)) throw new Error(`case ${caseKey}: the prompt the program prepared differs from the clerk's (rule or layout version)`);
  return prompt;
}
/** waits until the notary's clock (GET /healthz clock.slot) reaches `slot` */
export async function waitNotaryClock(base, slot, timeoutMs = 300_000) {
  const t0 = Date.now();
  for (;;) {
    const h = await fetch(base.replace(/\/$/, '') + '/healthz', { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null);
    if (h?.clock?.slot && BigInt(h.clock.slot) >= BigInt(slot)) return;
    if (Date.now() - t0 > timeoutMs) throw new Error(`the notary clock did not reach slot ${slot}`);
    await sleep(500);
  }
}

export class Clerk {
  /**
   * @param o {rpc, wsRpc?, signer (Keypair), vault, notary (base URL), tab?, dataDir, findingIdl?, apostilleIdl?, healthPort?, log,
   *           claimEverySlots, pollMs, takeGap/postGap/evidenceGap/lateTake (slots: the program's floors), caseFilter (case => bool: lab runs answer only chosen cases),
   *           minSeatFee (lamports: seats below it are left), maxSeatsPerDay (the operator's daily cap; each seat is a model bill),
   *           onUsage (attested calls: (template, usage) => void)}
   */
  constructor(o) {
    this.o = { pollMs: 2000, claimEverySlots: 9000, takeGap: 64, postGap: 192, evidenceGap: 128, lateTake: LATE_TAKE, ...o };
    this.conn = new web3.Connection(o.rpc, { commitment: 'confirmed', wsEndpoint: o.wsRpc });
    this.fc = new FindingChain({ conn: this.conn, ...(o.findingIdl ? { idl: o.findingIdl } : {}) });
    this.ap = new ApostilleChain({ conn: this.conn, ...(o.apostilleIdl ? { idl: o.apostilleIdl } : {}) });
    this.journal = new Journal(path.join(o.dataDir, 'journal'));
    this.me = o.signer.publicKey;
    this.log = o.log || (m => process.stdout.write(`[clerk] ${scrub(m)}\n`));
    this.jobs = new Map(); // `${case}:${seat}` -> state
    this.watch = new Map(); // open cases watched for later phases
    this.stats = { started: Date.now(), events: 0, seats: 0, posted: 0, gave_up: 0, attested: 0, errors: 0, last_error: null, cursor: null };
    this.templates = allTemplates();
    this.cursorFile = path.join(o.dataDir, 'cursor.json');
    try { this.stats.cursor = JSON.parse(fs.readFileSync(this.cursorFile, 'utf8')).cursor; } catch { /* first run */ }
  }

  async start() {
    this.running = true;
    if (this.o.healthPort) this.health = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(this.status())); }).listen(this.o.healthPort, this.o.healthHost || '127.0.0.1');
    try { this.sub = this.conn.onLogs(this.fc.program, l => { if (!l.err) this.onSignature(l.signature).catch(e => this.fail(e)); }, 'confirmed'); } catch (e) { this.log(`websocket logs unavailable (${e.message}); polling only`); }
    this.loop = this.pollLoop();
    this.ticker = this.tickLoop();
    this.resumeReveals();
  }
  /** R4-04: after a restart, every release still waiting for its reveal (journal) is finished first */
  resumeReveals() {
    let files = [];
    try { files = fs.readdirSync(this.journal.dir).filter(f => f.endsWith('.jsonl')); } catch { return; }
    for (const f of files) {
      const m = /^(.+)-(\d+)\.jsonl$/.exec(f);
      if (m && this.journal.next(m[1], Number(m[2])).action === 'reveal') this.enqueue(m[1], Number(m[2]), 'sealed');
    }
  }
  /** the operator's daily cap on seats (each seat is a model bill): a counter per UTC day in the data directory; false = cap reached */
  spendSeat() {
    const f = path.join(this.o.dataDir, 'seats-per-day.json'), day = new Date().toISOString().slice(0, 10);
    let c = {}; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first seat */ }
    if ((c[day] || 0) >= this.o.maxSeatsPerDay) return false;
    fs.writeFileSync(f, JSON.stringify({ [day]: (c[day] || 0) + 1 }));
    return true;
  }
  async waitSlot(slot) { for (;;) { if (BigInt(await this.conn.getSlot('confirmed')) >= BigInt(slot)) return; await sleep(300); } }
  async stop() { this.running = false; if (this.sub !== undefined) await this.conn.removeOnLogsListener(this.sub).catch(() => {}); this.health?.close(); await Promise.allSettled([this.loop, this.ticker]); }
  status() { return { clerk: this.me.toBase58(), notary: this.o.notary, providers: this.o.vault.providers(), ...this.stats, jobs: [...this.jobs.entries()].map(([k, v]) => ({ seat: k, state: v.state })) }; }
  fail(e) { this.stats.errors++; this.stats.last_error = scrub(e.message).slice(0, 300); this.log(`error: ${this.stats.last_error}`); }

  /** signatures of the program newer than the cursor, oldest first (paged); each transaction read with maxSupportedTransactionVersion 1 */
  async pollLoop() {
    while (this.running) {
      await this.pollOnce().catch(e => this.fail(e));
      await sleep(this.o.pollMs);
    }
  }
  /** one round of the signature poll; returns how many transactions were folded */
  async pollOnce() {
    const sigs = [];
    let before;
    for (let page = 0; page < 10; page++) {
      const got = await this.conn.getSignaturesForAddress(this.fc.program, { until: this.stats.cursor || undefined, before, limit: 200 }, 'confirmed');
      sigs.push(...got);
      if (got.length < 200 || !this.stats.cursor) break;
      before = got[got.length - 1].signature;
    }
    // oldest first; the cursor moves only past transactions that were read (an unreadable one is tried again next round)
    let n = 0;
    for (const s of sigs.reverse()) {
      if (!s.err && !(await this.onSignature(s.signature))) break;
      this.stats.cursor = s.signature; n++;
    }
    if (n) fs.writeFileSync(this.cursorFile, JSON.stringify({ cursor: this.stats.cursor }));
    return n;
  }
  async onSignature(sig) {
    if (this.seenSig?.has(sig)) return true;
    let t = null;
    for (let i = 0; i < (this.o.txTries ?? 10) && !t; i++) { t = await this.fc.tx(sig).catch(() => null); if (!t) await sleep((this.o.txRetryMs ?? 300) * (i + 1)); }
    if (!t) return false; // not readable yet: the signature poll brings it again (it is not marked seen)
    (this.seenSig ??= new Set()).add(sig);
    if (this.seenSig.size > 5000) this.seenSig = new Set([...this.seenSig].slice(-2500));
    for (const ev of this.fc.eventsOf(t)) { this.stats.events++; await this.onEvent(ev).catch(e => this.fail(e)); }
    return true;
  }
  async onEvent({ name, data }) {
    // assign fixes each seat's first clerk(s), redesignate the next phase's (or the third attested clerk); a settle may open a third round
    if ((name === 'SeatsAssigned' || name === 'SeatRedesignated' || name === 'AttestedSettled') && data.case) {
      const caseKey = new PublicKey(data.case).toBase58();
      this.track(caseKey, !!data.court);
      await this.look(caseKey, !!data.court);
    }
  }
  /** open cases are watched: a later phase (redesignate) may name this clerk for a seat that is still open */
  track(caseKey, court) {
    const k = `${caseKey}:${court ? 1 : 0}`;
    if (this.watch.has(k)) return;
    this.watch.set(k, { caseKey, court, next: 0n });
    if (this.watch.size > 5000) this.watch.delete(this.watch.keys().next().value);
  }
  /**
   * Reads a case (and its review for Full Court seats) and takes every seat whose STORED designation names this clerk now
   * (draw.mjs `designation`): sealed for the phase's clerk, attested for the phase's pair or the third clerk after a split.
   * Returns false when the case is no longer open (stop watching).
   */
  async look(caseKey, court, slot = null) {
    slot = BigInt(slot ?? await this.conn.getSlot('confirmed'));
    const c = await this.fc.readCase(new PublicKey(caseKey)).catch(() => null);
    const holder = court ? await this.fc.readReview(this.fc.reviewPda(caseKey)).catch(() => null) : c;
    if (!c || !holder || holder.status !== 1) return false;
    const params = await this.params();
    holder.seats.forEach((st, i) => {
      const code = (court ? 16 : 0) + i;
      if (!this.providerKeyFor(st.provider)) return;
      const kind = designation({ me: this.me.toBase58(), slot, c, holder, st, court, designatedSlots: params.designated_slots, lateTake: this.o.lateTake });
      if (kind) this.enqueue(caseKey, code, kind);
    });
    return slot <= BigInt(holder.answer_end_slot) + BigInt(c.reveal_slots ?? params.reveal_slots) + BigInt(c.designated_slots ?? params.designated_slots);
  }
  /** the backstop for missed events: every watched case is looked at once per phase length */
  async checkPhases(slot) {
    if (!this.watch.size) return;
    slot = BigInt(slot);
    const d = BigInt((await this.params()).designated_slots) > 0n ? BigInt((await this.params()).designated_slots) : 1n;
    for (const [k, w] of [...this.watch]) {
      if (slot < w.next) continue;
      if (!(await this.look(w.caseKey, w.court, slot))) { this.watch.delete(k); continue; }
      w.next = slot + d;
    }
  }
  providerKeyFor(providerId) { const name = PROVIDER_NAME[providerId]; return !!name && this.o.vault.has(name); }
  async params() {
    if (!this.cfg || Date.now() - this.cfgAt > 60_000) { this.cfg = await this.fc.readConfig(); this.cfgAt = Date.now(); }
    return this.cfg.params;
  }
  /** kind 'sealed' (through a notary) or 'attested' (commit and reveal); one job per (case, seat, kind) */
  enqueue(caseKey, seat, kind = 'sealed') {
    const k = `${caseKey}:${seat}${kind === 'attested' ? ':a' : ''}`;
    if (this.jobs.has(k) || (this.o.caseFilter && !this.o.caseFilter(caseKey))) return;
    if (this.jobs.size > 5000) for (const [jk, j] of this.jobs) { if (FINISHED.has(j.state)) this.jobs.delete(jk); if (this.jobs.size <= 2500) break; }
    this.jobs.set(k, { state: 'queued', caseKey, seat, kind });
    this.stats.seats++;
    this.runJob(k).catch(e => { this.jobs.get(k).state = 'error'; this.fail(e); });
  }

  /** case, seat, record, template → the seat's job */
  async loadSeat(caseKey, seat) {
    const court = seat >= 16;
    const holder = court ? await this.fc.readReview(this.fc.reviewPda(caseKey)) : await this.fc.readCase(new PublicKey(caseKey));
    const c = court ? await this.fc.readCase(new PublicKey(caseKey)) : holder;
    if (!c || !holder) throw new Error(`case ${caseKey} not found`);
    const st = holder.seats[seat % 16];
    const rec = await this.fc.readRecord(c.record);
    const tAcc = await this.fc.readTemplate(st.template);
    const body = Buffer.from(tAcc.body), pl = Number(tAcc.prefix_len);
    const template = matchTemplate({ provider_id: tAcc.provider, endpoint_id: tAcc.endpoint, model: Buffer.from(tAcc.model).toString('utf8'), prefix: body.subarray(0, pl), suffix: body.subarray(pl) }, this.templates);
    if (!template) throw new Error(`no local template matches on-chain template ${new PublicKey(st.template).toBase58()} (update the clerk's templates)`);
    const prompt = preparedPrompt({ caseKey, c, rec });
    return { c, holder, st, rec, template, prompt, nOptions: c.n_options, mode: holder.mode ?? c.mode, templateKey: new PublicKey(st.template) };
  }

  async runJob(k) {
    const job = this.jobs.get(k);
    const { caseKey, seat } = job;
    const L = await this.loadSeat(caseKey, seat);
    // R4-04: a release whose salt is not revealed yet is finished whatever the seat's state now (else the clerk is charged)
    const revealDue = job.kind !== 'attested' && this.journal.next(caseKey, seat).action === 'reveal';
    if (!revealDue && !this.o.vault.has(L.template.provider)) { job.state = 'no_key'; return; }
    if (!revealDue && this.o.minSeatFee && BigInt(L.st.fee) < BigInt(this.o.minSeatFee)) { job.state = 'fee_below_minimum'; return; }
    if (!revealDue && this.o.maxSeatsPerDay && !this.spendSeat()) { job.state = 'daily_cap'; this.log(`seat ${caseKey}/${seat}: the daily cap of ${this.o.maxSeatsPerDay} seats is reached`); return; }
    const s = { caseKey, seat, template: L.template, prompt: L.prompt, nOptions: L.nOptions, notary: this.o.notary, tab: this.o.tab, clerk: this.me };
    if (revealDue || (job.kind !== 'attested' && L.st.status === S_OPEN && L.mode !== MODE_ATTESTED)) {
      job.state = 'sealing';
      this.domain ??= Buffer.from((await this.fc.readConfig()).domain);
      const secret = seatSecret(this.o.signer.secretKey, caseKey, seat);
      s.salt = seatSalt({ domain: this.domain, programId: this.fc.program, caseKey, seat, clerk: this.me, secret });
      const r = await runSealedSeat(s, {
        journal: this.journal, vault: this.o.vault, ap: this.ap, log: this.log,
        take: saltHashBytes => tx.takeSeat(this, { caseKey, seat, saltHash: saltHashBytes, provider: L.st.provider, review: seat >= 16 ? this.fc.reviewPda(caseKey) : null }),
        takeGap: this.o.takeGap, postGap: this.o.postGap, evidenceGap: this.o.evidenceGap, retryMs: this.o.retryMs,
        waitNotaryClock: (base, slot) => waitNotaryClock(base, slot), waitSlot: slot => this.waitSlot(slot),
        release: async () => tx.releaseSeat(this, { caseKey, seat, review: seat >= 16 ? this.fc.reviewPda(caseKey) : null }),
        reveal: async () => tx.revealRelease(this, { caseKey, seat, secret }),
        slotNow: async () => BigInt(await this.conn.getSlot('confirmed')),
        post: async x => tx.postSealed(this, { caseKey, seat, secret, review: seat >= 16 ? this.fc.reviewPda(caseKey) : null, payload: encodePayload({ receipt: x.receipt, proof: x.proof, response: x.response }), notaryKey: x.notaryKey, batchLog: x.batchLog, templateKey: L.templateKey, record: L.c.record }),
      });
      job.state = r.state; job.result = r;
      if (r.state === 'posted') { this.stats.posted++; this.log(`seat ${caseKey}/${seat}: posted ${r.letter} (${r.sig})`); }
      else if (r.state === 'released') { this.stats.released = (this.stats.released || 0) + 1; this.log(`seat ${caseKey}/${seat}: released (${r.why})${r.revealed === false ? '; the salt is NOT revealed' : ''}`); }
      else this.stats.gave_up++;
      return;
    }
    if (job.kind === 'attested' && (L.st.status === S_OPEN || L.st.status === S_COMMITTING)) {
      // the attested bond is checked before any model call (commit_attested refuses a lower bond)
      const k = await this.fc.readClerk(this.me);
      if (!k || BigInt(k.bond) < BigInt((await this.params()).clerk_bond_attested)) { job.state = 'bond_below_attested'; return; }
      job.state = 'attested_commit'; this.stats.attested++;
      const r = await attestedCommitPhase(s, { journal: this.journal, vault: this.o.vault, onUsage: this.o.onUsage, commit: commit => tx.commitAttested(this, { caseKey, seat, commit, provider: L.st.provider }) });
      job.state = r.state;
      return;
    }
    job.state = 'closed';
  }

  /** reveals after commits close; claims earnings now and then */
  async tickLoop() {
    let lastClaim = 0n;
    while (this.running) {
      try {
        const slot = BigInt(await this.conn.getSlot('confirmed'));
        await this.checkPhases(slot).catch(e => this.fail(e));
        for (const [k, j] of this.jobs) {
          if (j.state !== 'committed') continue;
          const c = await this.fc.readCase(new PublicKey(j.caseKey)).catch(() => null);
          const st = c?.seats[j.seat];
          if (!st) continue;
          const reveal = BigInt((await this.params()).reveal_slots);
          const open = (st.n_commits >= st.needed || slot > BigInt(st.commit_end_slot)) && slot <= BigInt(st.commit_end_slot) + reveal;
          if (st.status !== 5 || !open) continue;
          j.state = 'revealing';
          const r = await attestedRevealPhase({ caseKey: j.caseKey, seat: j.seat }, { journal: this.journal, reveal: x => tx.revealAttested(this, { caseKey: j.caseKey, seat: j.seat, ...x }) }).catch(e => { this.fail(e); return { state: 'committed' }; });
          j.state = r.state;
          if (r.state === 'revealed') this.log(`seat ${j.caseKey}/${j.seat}: revealed ${r.letter}`);
        }
        if (slot - lastClaim > BigInt(this.o.claimEverySlots)) {
          const c = await this.fc.readClerk(this.me).catch(() => null);
          if (c && BigInt(c.unclaimed) > 0n) { await tx.claim(this).then(sig => this.log(`claimed ${c.unclaimed} lamports (${sig})`)).catch(e => this.fail(e)); }
          lastClaim = slot;
        }
      } catch (e) { this.fail(e); }
      await sleep(this.o.pollMs);
    }
  }
}
export { b58encode };
