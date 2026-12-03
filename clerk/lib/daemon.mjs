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
import { seatSalt, seatSecret, b58encode, promptBytes } from './case.mjs';
import { jsonEscape } from './template.mjs';
import { matchTemplate, allTemplates } from './templates.mjs';
import { encodePayload } from './payload.mjs';
import { scrub } from './vault.mjs';
import * as tx from './txs.mjs';

const { PublicKey } = web3;
const S_OPEN = 0, S_COMMITTING = 5, MODE_ATTESTED = 2;
const sleep = ms => new Promise(r => setTimeout(r, ms));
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
   *           claimEverySlots, pollMs, takeGap/postGap (slots, FF-22/23), caseFilter (case => bool: lab runs answer only chosen cases),
   *           onUsage (attested calls: (template, usage) => void)}
   */
  constructor(o) {
    this.o = { pollMs: 2000, claimEverySlots: 9000, answerOpen: false, takeGap: 64, postGap: 128, ...o };
    this.conn = new web3.Connection(o.rpc, { commitment: 'confirmed', wsEndpoint: o.wsRpc });
    this.fc = new FindingChain({ conn: this.conn, ...(o.findingIdl ? { idl: o.findingIdl } : {}) });
    this.ap = new ApostilleChain({ conn: this.conn, ...(o.apostilleIdl ? { idl: o.apostilleIdl } : {}) });
    this.journal = new Journal(path.join(o.dataDir, 'journal'));
    this.me = o.signer.publicKey;
    this.log = o.log || (m => process.stdout.write(`[clerk] ${scrub(m)}\n`));
    this.jobs = new Map(); // `${case}:${seat}` -> state
    this.stats = { started: Date.now(), events: 0, seats: 0, posted: 0, gave_up: 0, attested: 0, errors: 0, last_error: null, cursor: null };
    this.templates = allTemplates();
    this.cursorFile = path.join(o.dataDir, 'cursor.json');
    try { this.stats.cursor = JSON.parse(fs.readFileSync(this.cursorFile, 'utf8')).cursor; } catch { /* first run */ }
  }

  async start() {
    this.running = true;
    if (this.o.healthPort) this.health = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(this.status())); }).listen(this.o.healthPort, '127.0.0.1');
    try { this.sub = this.conn.onLogs(this.fc.program, l => { if (!l.err) this.onSignature(l.signature).catch(e => this.fail(e)); }, 'confirmed'); } catch (e) { this.log(`websocket logs unavailable (${e.message}); polling only`); }
    this.loop = this.pollLoop();
    this.ticker = this.tickLoop();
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
    if (name === 'SeatsAssigned') {
      const caseKey = new PublicKey(data.case).toBase58();
      const court = !!data.court;
      const clerks = (data.clerks || []).map(k => new PublicKey(k).toBase58());
      clerks.forEach((k, i) => { if (k === this.me.toBase58()) this.enqueue(caseKey, (court ? 16 : 0) + i); });
      // attested seats draw two clerks; the event names the first, the Case holds both (drawn[0..2])
      if (!court) {
        const c = await this.fc.readCase(new PublicKey(caseKey)).catch(() => null);
        c?.seats.forEach((s, i) => { if (s.drawn.some(k => new PublicKey(k).equals(this.me))) this.enqueue(caseKey, i); });
      }
    }
  }
  enqueue(caseKey, seat) {
    const k = `${caseKey}:${seat}`;
    if (this.jobs.has(k) || (this.o.caseFilter && !this.o.caseFilter(caseKey))) return;
    this.jobs.set(k, { state: 'queued', caseKey, seat });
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
    const prompt = promptBytes({ caseKey, question: rec.question, options: rec.options, record: rec.record });
    if (rec.escapedPrompt.length && !jsonEscape(prompt).equals(rec.escapedPrompt)) throw new Error(`case ${caseKey}: the prompt the program stored differs from the clerk's (rule or layout version)`);
    return { c, holder, st, rec, template, prompt, nOptions: c.n_options, mode: holder.mode ?? c.mode, templateKey: new PublicKey(st.template) };
  }

  async runJob(k) {
    const job = this.jobs.get(k);
    const { caseKey, seat } = job;
    const L = await this.loadSeat(caseKey, seat);
    if (!this.o.vault.has(L.template.provider)) { job.state = 'no_key'; return; }
    const s = { caseKey, seat, template: L.template, prompt: L.prompt, nOptions: L.nOptions, notary: this.o.notary, tab: this.o.tab, clerk: this.me };
    if (L.st.status === S_OPEN && L.mode !== MODE_ATTESTED) {
      job.state = 'sealing';
      this.domain ??= Buffer.from((await this.fc.readConfig()).domain);
      const secret = seatSecret(this.o.signer.secretKey, caseKey, seat);
      s.salt = seatSalt({ domain: this.domain, programId: this.fc.program, caseKey, seat, clerk: this.me, secret });
      const r = await runSealedSeat(s, {
        journal: this.journal, vault: this.o.vault, ap: this.ap, log: this.log,
        take: saltHashBytes => tx.takeSeat(this, { caseKey, seat, saltHash: saltHashBytes, provider: L.st.provider, review: seat >= 16 ? this.fc.reviewPda(caseKey) : null }),
        takeGap: this.o.takeGap, postGap: this.o.postGap,
        waitNotaryClock: (base, slot) => waitNotaryClock(base, slot), waitSlot: slot => this.waitSlot(slot),
        post: async x => tx.postSealed(this, { caseKey, seat, secret, review: seat >= 16 ? this.fc.reviewPda(caseKey) : null, payload: encodePayload({ receipt: x.receipt, proof: x.proof, response: x.response }), notaryKey: x.notaryKey, batchLog: x.batchLog, templateKey: L.templateKey, record: L.c.record }),
      });
      job.state = r.state; job.result = r;
      if (r.state === 'posted') { this.stats.posted++; this.log(`seat ${caseKey}/${seat}: posted ${r.letter} (${r.sig})`); } else this.stats.gave_up++;
      return;
    }
    if (L.st.status === S_OPEN || L.st.status === S_COMMITTING) {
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
        for (const [k, j] of this.jobs) {
          if (j.state !== 'committed') continue;
          const c = await this.fc.readCase(new PublicKey(j.caseKey)).catch(() => null);
          const st = c?.seats[j.seat];
          if (!st) continue;
          const reveal = BigInt((await this.fc.readConfig()).params.reveal_slots);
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
