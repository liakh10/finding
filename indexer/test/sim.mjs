/* Test kit: a fake chain (the RPC surface the indexer uses, transactions with real log frames and event-cpi inner
   instructions, accounts by address) and a seeded random world that plays cases the way the program will (CONTRACT §3–§8):
   ask → assign → sealed / attested / empty seats → cherry-pick proofs → pay → tally under the standard → review → cite → close.
   The world keeps the accounts the program would keep (Config counters, Case, Finding, Clerk, Record) and the expected
   headline numbers, so a test can require "indexer state equal to chain state" on thousands of random cases. */
import { IdlCoder, EVENT_IX_TAG } from '../lib/idl.mjs';
import { b58, sha256, concat, findPda, u64le } from '../lib/bytes.mjs';

export const APOSTILLE = '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym';
const SYSTEM = '11111111111111111111111111111111';

export function prng(seed) {
  let s = BigInt.asUintN(64, BigInt(seed) * 0x9e3779b97f4a7c15n + 1n);
  const next = () => { s ^= s << 13n; s = BigInt.asUintN(64, s); s ^= s >> 7n; s ^= s << 17n; s = BigInt.asUintN(64, s); return Number(s >> 11n) / 2 ** 53; };
  return { next, int: n => Math.floor(next() * n), pick: a => a[Math.floor(next() * a.length)], chance: p => next() < p };
}
export const keyFrom = (...p) => b58(sha256('sim', ...p.map(String)));

export class FakeChain {
  constructor(idl) {
    this.coder = new IdlCoder(idl);
    this.programId = idl.address;
    this.sigs = []; // oldest first: {signature, slot, err}
    this.txs = new Map();
    this.accts = new Map();
    this.slotNow = 1000;
    this.hidden = new Set(); // signatures whose getTransaction returns null (not visible yet)
  }
  /** one transaction: events emitted by `form` ('log' | 'cpi'), optional instruction, optional noise frames */
  /** the world speaks the §8 draft; the program's events.rs may drop or add fields: unknown events are skipped, missing fields zero */
  fit(events) {
    const zero = t => (typeof t === 'string' ? (t === 'pubkey' ? SYSTEM : t === 'string' ? '' : t === 'bool' ? false : ['u64', 'i64', 'u128'].includes(t) ? 0n : 0)
      : t.array ? (t.array[0] === 'u8' ? new Uint8Array(t.array[1]) : Array.from({ length: t.array[1] }, () => zero(t.array[0]))) : t.vec ? [] : t.option ? null : 0);
    return events.filter(e => this.coder.eventNames.has(e.name)).map(e => ({ name: e.name, data: Object.fromEntries(this.coder.eventFields(e.name).map(f => [f.name, e.data[f.name] ?? zero(f.type)])) }));
  }
  push(events, { form = 'log', ix = null, apostilleNoise = true, failed = false, slotStep = 1, caller = null } = {}) {
    events = this.fit(events);
    this.slotNow += slotStep;
    const sig = b58(sha256('sig', String(this.sigs.length), String(this.slotNow)));
    const keys = [keyFrom('payer'), this.programId, APOSTILLE, SYSTEM, ...(ix?.keys || [])];
    const d = caller ? 2 : 1; // a consumer program CPIs into finding (cite)
    const logs = caller ? [`Program ${caller} invoke [1]`, `Program ${this.programId} invoke [2]`] : [`Program ${this.programId} invoke [1]`];
    const inner = [];
    if (ix) logs.push(`Program log: Instruction: ${ix.name}`);
    if (apostilleNoise) {
      // a CPI into Apostille that logs a "Program data" line carrying one of OUR discriminators: never ours
      const fake = events[0] ? this.coder.encodeEvent(events[0].name, events[0].data) : new Uint8Array(8);
      logs.push(`Program ${APOSTILLE} invoke [${d + 1}]`, `Program data: ${Buffer.from(fake).toString('base64')}`, `Program ${APOSTILLE} success`);
    }
    for (const e of events) {
      const bytes = this.coder.encodeEvent(e.name, e.data);
      if (form === 'cpi') {
        logs.push(`Program ${this.programId} invoke [${d + 1}]`, `Program ${this.programId} success`);
        inner.push({ programIdIndex: 1, accounts: [], data: b58(concat(EVENT_IX_TAG, bytes)), stackHeight: 2 });
      } else logs.push(`Program data: ${Buffer.from(bytes).toString('base64')}`);
    }
    logs.push(`Program ${this.programId} success`);
    if (caller) logs.push(`Program ${caller} success`);
    const instructions = [];
    if (ix) instructions.push({ programIdIndex: 1, accounts: ix.keys.map((_, i) => 4 + i), data: b58(ix.data) });
    else instructions.push({ programIdIndex: 1, accounts: [], data: b58(new Uint8Array(8)) });
    const tx = {
      slot: this.slotNow,
      transaction: { message: { accountKeys: keys, instructions }, signatures: [sig] },
      meta: { err: failed ? { InstructionError: [0, 'Custom'] } : null, logMessages: logs, innerInstructions: inner.length ? [{ index: 0, instructions: inner }] : [] },
    };
    this.txs.set(sig, tx);
    this.sigs.push({ signature: sig, slot: this.slotNow, err: tx.meta.err });
    return sig;
  }
  setAccount(key, name, value, lamports = 1_000_000) {
    const data = concat(this.coder.accounts.get(name), this.coder.encode({ defined: { name } }, value));
    this.accts.set(key, { lamports, owner: this.programId, data });
  }
  setLamports(key, lamports) { this.accts.set(key, { lamports, owner: this.programId, data: new Uint8Array(8) }); }
  dropAccount(key) { this.accts.delete(key); }

  /* the Rpc surface */
  async signatures(address, { until, before, limit = 1000 } = {}) {
    if (address !== this.programId) return [];
    const desc = [...this.sigs].reverse();
    let start = 0;
    if (before) { start = desc.findIndex(s => s.signature === before) + 1; if (start === 0) return []; }
    const out = [];
    for (let i = start; i < desc.length && out.length < limit; i++) {
      if (until && desc[i].signature === until) break;
      out.push({ signature: desc[i].signature, slot: desc[i].slot, err: desc[i].err });
    }
    return out;
  }
  async tx(sig) { return this.hidden.has(sig) ? null : structuredClone(this.txs.get(sig) || null); }
  async accounts(keys) { return keys.map(k => { const a = this.accts.get(k); return a ? { ...a, data: a.data.slice() } : null; }); }
  async account(k) { return (await this.accounts([k]))[0]; }
  async slot() { return this.slotNow; }
  async rentFor(len) { return (len + 128) * 6960; }
}

/** a random world over a FakeChain; `play(n)` writes n cases; `expect` holds what the indexer must report */
export class World {
  constructor(chain, seed = 1, { form = 'mixed' } = {}) {
    this.c = chain; this.r = prng(seed); this.form = form;
    this.pid = chain.programId;
    this.counters = { cases: 0n, no_findings: 0n, seats_sealed_a: 0n, seats_sealed_b: 0n, seats_attested: 0n, lamports_to_clerks: 0n, reviews: 0n, overturned: 0n, cites: 0n, cheats: 0n };
    this.expect = { final_or_prov: 0, no_finding: 0, overturned: 0, voids: 0, misses: 0, refunded: 0n, crank: 0n, cites_by: {} };
    this.clerks = []; this.clerkAcc = {};
    this.cases = [];
    this.n = 0;
  }
  emit(events, opts = {}) {
    const form = this.form === 'mixed' ? (this.r.chance(0.5) ? 'cpi' : 'log') : this.form;
    return this.c.push(events, { form, slotStep: 1 + this.r.int(3), ...opts });
  }
  pda(...seeds) { return findPda(seeds, this.pid)[0]; }
  writeConfig() { this.c.setAccount(this.pda('config'), 'Config', { admin: keyFrom('admin'), counters: this.counters, paused: 0 }); }
  writeClerk(k) { const a = this.clerkAcc[k]; this.c.setAccount(this.pda('clerk', b58ToBytes(k)), 'Clerk', { key: k, caps: a.caps, answered: a.answered, cheats: a.cheats }); }

  setup({ clerks = 7 } = {}) {
    const crank = { cranker: keyFrom('crank'), crank_fee: 20000n };
    this.crank = crank;
    this.emit([{ name: 'ConfigInitialized', data: { admin: keyFrom('admin'), treasury: keyFrom('treasury'), apostille_program: APOSTILLE, root_mint: keyFrom('mint') } }]);
    this.templates = [1, 2, 3, 4, 5].map(p => ({ key: keyFrom('template', p), provider: p, model: ['claude-haiku-5-5', 'gpt-6-mini', 'gemini-4-flash', 'grok-5-mini', 'llama-5-70b'][p - 1] }));
    for (const t of this.templates) {
      this.emit([{ name: 'TemplateProposed', data: { template: t.key, hash: sha256(t.key), provider_id: t.provider, endpoint_id: t.provider === 1 ? 1 : 2, model: t.model, max_tokens: 400, active_after_slot: 0n } }]);
      this.emit([{ name: 'TemplateActivated', data: { template: t.key } }]);
    }
    const bench = (id, name, ts, review) => this.emit([{ name: 'BenchProposed', data: { bench_id: id, name, templates: ts.map(t => t.key), weights: ts.map(() => 1), seat_fees: ts.map(() => 2_000_000n), min_grade: 0, mode: id === 3 ? 1 : 0, min_seats: ts.length - 1, review_bench: review, active_after_slot: 0n } }, { name: 'BenchActivated', data: { bench_id: id } }]);
    bench(1, 'Bench of Three', this.templates.slice(0, 3), 2);
    bench(2, 'Full Court', this.templates.concat(this.templates.slice(0, 2)), 2);
    bench(3, 'Bench of Five', this.templates, 2);
    this.benches = { 1: this.templates.slice(0, 3), 2: this.templates.concat(this.templates.slice(0, 2)), 3: this.templates };
    for (let i = 0; i < clerks; i++) {
      const k = keyFrom('clerk', i);
      this.clerks.push(k);
      this.clerkAcc[k] = { caps: 31n, answered: 0, cheats: 0 };
      this.emit([{ name: 'ClerkRegistered', data: { clerk: k, owner: keyFrom('owner', i), bond: 100_000_000n, caps: 31n } }, { name: 'ClerkCapsSet', data: { clerk: k, caps: 31 } }]);
      this.writeClerk(k);
    }
    this.writeConfig();
  }

  /** seats of one panel: returns [{option|null, kind, clerk, grade}] and emits their events */
  panel(caseKey, templates, nOpt, court, truth) {
    const r = this.r;
    // the program's seat codes: 16.. for Full Court seats; half the time the sim sends the code, half the explicit flag
    const codes = court && r.chance(0.5);
    const seatArg = i => (codes ? { seat: 16 + i, court: false } : { seat: i, court });
    const seats = templates.map(() => null);
    const designated = templates.map(() => r.pick(this.clerks));
    this.emit([{ name: 'SeatsAssigned', data: { case: caseKey, court, clerks: designated, designated_until_slot: BigInt(this.c.slotNow + 300), ...this.crank } }]);
    this.expect.crank += this.crank.crank_fee;
    templates.forEach((t, i) => {
      const roll = r.next();
      const option = r.chance(0.75) ? truth : r.int(nOpt);
      if (roll < 0.72) {
        const clerk = r.chance(0.85) ? designated[i] : r.pick(this.clerks);
        const grade = r.chance(0.6) ? 2 : 1; // seat grade = Apostille grade + 1 (0 is attested)
        const req = sha256('req', caseKey, String(i), clerk, String(court));
        this.emit([{ name: 'SealedAnswerPosted', data: {
          case: caseKey, ...seatArg(i), clerk, designated: clerk === designated[i], template: t.key, option, grade, notary: keyFrom('notary', grade),
          batch_seq: BigInt(this.n), leaf_index: i, leaf: sha256('leaf', req), before_slot: BigInt(this.c.slotNow), witnessed: true,
          request_commit: req, response_commit: sha256('resp', req), model_reported_hash: sha256(`${t.model}-v${r.int(2)}`), reasons_hash: sha256('why', req), usage_in: 900, usage_out: 60,
        } }]);
        this.clerkAcc[clerk].answered++;
        if (grade >= 2) this.counters.seats_sealed_a++; else this.counters.seats_sealed_b++;
        seats[i] = { option, kind: 'sealed', clerk, grade };
        if (r.chance(0.06)) {
          const slashed = r.chance(0.5); // a redraw proof voids without a slash (program 10e19b7)
          this.emit([{ name: 'CherryPickProven', data: { case: caseKey, ...seatArg(i), clerk, prover: keyFrom('hunter'), counted_leaf: sha256('leaf', req), earlier_leaf: sha256('early', req), earlier_notary: keyFrom('notary', grade), earlier_batch_seq: BigInt(Math.max(0, this.n - 1)), earlier_leaf_index: 0, slashed, to_prover: 50_000_000n, to_fund: 50_000_000n } }]);
          if (slashed) { this.clerkAcc[clerk].cheats++; this.counters.cheats++; } else this.clerkAcc[clerk].misses = (this.clerkAcc[clerk].misses || 0) + 1;
          this.expect.voids++;
          seats[i] = { option: null, kind: 'void', clerk };
        }
      } else if (roll < 0.86) {
        const [a, b] = [r.pick(this.clerks), r.pick(this.clerks)];
        const pair = a === b ? [a, this.clerks[(this.clerks.indexOf(a) + 1) % this.clerks.length]] : [a, b];
        for (const k of pair) this.emit([{ name: 'AttestedClerkDrawn', data: { case: caseKey, ...seatArg(i), clerk: k, third: false } }]);
        for (const k of pair) this.emit([{ name: 'AttestedCommitted', data: { case: caseKey, ...seatArg(i), clerk: k, commit: sha256('commit', caseKey, k) } }]);
        const miss = r.chance(0.1);
        if (!miss) for (const k of pair) this.emit([{ name: 'AttestedRevealed', data: { case: caseKey, ...seatArg(i), clerk: k, option, reasons_hash: sha256('why', k) } }]);
        if (miss) {
          this.emit([{ name: 'AttestedSettled', data: { case: caseKey, ...seatArg(i), outcome: 2, option: 255, missed: pair, to_fund: 100_000n, ...this.crank } }]);
          this.expect.misses += 2; this.expect.voids++;
          seats[i] = { option: null, kind: 'void' };
        } else {
          this.emit([{ name: 'AttestedSettled', data: { case: caseKey, ...seatArg(i), outcome: 0, option, missed: [], to_fund: 0n, ...this.crank } }]);
          this.counters.seats_attested++;
          for (const k of pair) this.clerkAcc[k].answered++;
          seats[i] = { option, kind: 'attested', clerk: pair[0], grade: 0 };
        }
        this.expect.crank += this.crank.crank_fee;
      }
    });
    // pay counted seats
    seats.forEach((s, i) => {
      if (s && (s.kind === 'sealed' || s.kind === 'attested')) {
        this.emit([{ name: 'SeatPaid', data: { case: caseKey, ...seatArg(i), clerk: s.clerk, amount: 2_000_000n } }]);
        this.counters.lamports_to_clerks += 2_000_000n;
      }
    });
    return seats;
  }

  static tally(seats, nOpt, standard) {
    const w = new Array(6).fill(0);
    let seated = 0, lowest = 255;
    for (const s of seats) if (s && s.option !== null) { w[s.option]++; seated++; lowest = Math.min(lowest, s.grade ?? 0); }
    const top = w.indexOf(Math.max(...w));
    const need = standard === 0 ? Math.floor(seated / 2) + 1 : standard === 1 ? Math.ceil((2 * seated) / 3) : seated;
    const ok = seated > 0 && w[top] >= need && w.filter(x => x === w[top]).length === 1;
    return { weights: w, seated, option: ok ? top : 255, lowest: lowest === 255 ? 0 : lowest };
  }

  playCase() {
    const r = this.r;
    const i = this.n++;
    const asker = r.chance(0.3) ? keyFrom('program-asker', r.int(3)) : keyFrom('asker', r.int(20));
    const caseKey = this.pda('case', b58ToBytes(asker), u64le(i));
    const record = this.pda('record', b58ToBytes(asker), u64le(i));
    const benchId = r.pick([1, 1, 3]);
    const nOpt = 2 + r.int(5);
    const standard = r.int(3);
    const options = Array.from({ length: nOpt }, (_, j) => `Option ${String.fromCharCode(65 + j)} for case ${i}`);
    const question = `Does record ${i} show the deliverable was shipped? ü ✓`;
    const recordText = `line one\nline two of case ${i}`;
    const recordHash = sha256('FOF-RECORD-1', question, recordText);
    this.c.setAccount(record, 'Record', { question: Buffer.from(question), options, record: Buffer.from(recordText) });
    const ixData = this.c.coder.instruction('ask', { nonce: BigInt(i), question, options }, { asker, case: caseKey, record });
    const reviewSlots = r.chance(0.2) ? 0n : 9000n;
    const viaIx = r.chance(0.5);
    this.emit([{ name: 'CaseAsked', data: {
      case: caseKey, asker, payer: asker, nonce: BigInt(i), record, record_hash: recordHash, bench_id: benchId, standard, n_options: nOpt,
      seats: this.benches[benchId].length, mode: 0, answer_end_slot: BigInt(this.c.slotNow + 1500), review_slots: reviewSlots,
      seat_fees: 6_000_000n, court_fee: 600_000n, fee_exempt: false, callback: r.chance(0.2) ? keyFrom('cb') : null,
    } }], viaIx ? { ix: { name: 'ask', keys: ixData.keys.map(k => k.pubkey), data: ixData.data } } : {});
    this.counters.cases++;
    const truth = r.int(nOpt);
    const seats = this.panel(caseKey, this.benches[benchId], nOpt, false, truth);
    const t = World.tally(seats, nOpt, standard);
    const unanswered = seats.filter(s => !s || s.option === null).length;
    const status = t.option === 255 ? 4 : reviewSlots === 0n ? 2 : 1;
    const finding = this.pda('finding', b58ToBytes(caseKey));
    let finalAfter = BigInt(this.c.slotNow) + reviewSlots;
    this.emit([{ name: 'CaseTallied', data: {
      case: caseKey, finding, option: t.option, status, standard, weights: t.weights, seated_weight: t.seated, answered: seats.length - unanswered,
      lowest_grade: t.lowest, provisional_slot: BigInt(this.c.slotNow), final_after_slot: finalAfter, refunded: BigInt(unanswered) * 2_000_000n,
      to_review_fund: 360_000n, to_treasury: 240_000n, ...this.crank,
    } }]);
    this.expect.crank += this.crank.crank_fee;
    this.expect.refunded += BigInt(unanswered) * 2_000_000n;
    if (status === 4) { this.counters.no_findings++; this.expect.no_finding++; }
    let final = { option: t.option, status };
    let seatOpts = seats.map(s => (s && s.option !== null ? s.option : 255));
    if (status === 1 && r.chance(0.25)) {
      const review = this.pda('review', b58ToBytes(caseKey));
      this.emit([{ name: 'ReviewRequested', data: { case: caseKey, review, reviewer: keyFrom('reviewer', r.int(5)), deposit: 60_000_000n, stake: 50_000_000n, court_bench: 2, seats: 5, answer_end_slot: BigInt(this.c.slotNow + 1500) } }]);
      this.counters.reviews++;
      const court = this.panel(caseKey, this.benches[2], nOpt, true, r.chance(0.7) ? truth : r.int(nOpt));
      const ct = World.tally(court, nOpt, standard);
      const overturned = ct.option !== 255 && ct.option !== t.option;
      this.emit([{ name: 'ReviewTallied', data: { case: caseKey, review, original_option: t.option, court_option: ct.option, overturned, status: overturned ? 3 : 1, weights: ct.weights, reward: overturned ? 1_000_000n : 0n, stake_to_clerks: overturned ? 0n : 25_000_000n, stake_to_fund: overturned ? 0n : 25_000_000n, refund_to_reviewer: overturned ? 50_000_000n : 0n, ...this.crank } }]);
      this.expect.crank += this.crank.crank_fee;
      finalAfter = BigInt(this.c.slotNow); // the review decides at once (program: f.final_after_slot = slot)
      if (overturned) { this.counters.overturned++; this.expect.overturned++; final = { option: ct.option, status: 3 }; }
      else final = { option: t.option, status: t.option === 255 ? 4 : 2 };
    }
    if (status !== 4 && final.status !== 3) this.expect.final_or_prov++;
    // cites by consumer programs
    const nc = r.chance(0.3) ? 1 + r.int(3) : 0;
    for (let j = 0; j < nc; j++) {
      const by = keyFrom('consumer', r.int(4));
      this.emit([{ name: 'Cited', data: { case: caseKey, finding, by, cpi: true, status: final.status } }], { caller: by });
      this.counters.cites++;
      this.expect.cites_by[by] = (this.expect.cites_by[by] || 0) + 1;
    }
    // accounts the program keeps
    this.c.setAccount(caseKey, 'Case', { asker, bench_id: benchId, record_hash: recordHash, seats: seatOpts.map((o, j) => ({ option: o, answering_clerk: seats[j]?.kind === 'sealed' ? seats[j].clerk : SYSTEM })), finding_option: t.option });
    this.c.setAccount(finding, 'Finding', { case: caseKey, option: final.option, status: final.status, final_after_slot: finalAfter });
    if (r.chance(0.1)) { this.emit([{ name: 'CaseClosed', data: { case: caseKey, rent_to: asker } }]); this.c.dropAccount(caseKey); this.c.dropAccount(record); }
    this.cases.push({ caseKey, question, options, recordText, viaIx, final });
    return caseKey;
  }

  play(n) { for (let i = 0; i < n; i++) this.playCase(); for (const k of this.clerks) this.writeClerk(k); this.writeConfig(); }
}

export function b58ToBytes(s) {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n; let z = 0;
  while (z < s.length && s[z] === '1') z++;
  for (const c of s) n = n * 58n + BigInt(A.indexOf(c));
  const out = [];
  while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  return Uint8Array.from([...new Array(z).fill(0), ...out]);
}
