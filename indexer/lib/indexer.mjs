/* The indexer (CONTRACT §8): follows the finding program's own transaction history (getSignaturesForAddress on the program id,
   then getTransaction with maxSupportedTransactionVersion 1), folds the events in chain order (fold.mjs), reads the Record text
   once per case (from the `ask` / `write_record_chunk` instruction data in the same history, or the Record account by address),
   then refreshes by address the accounts the events named and compares them with the fold (compare.mjs). No account scans
   (Agave 5.0). The state is written atomically (tmp + rename) where api/v1 and the server read it. */
import fs from 'node:fs';
import path from 'node:path';
import { emptyState, apply, stats } from './fold.mjs';
import { txEvents, programInstructions } from './events.mjs';
import { Comparer, compareConfig, compareCase, compareFinding, compareClerk, compareReview } from './compare.mjs';
import { findPda, fromB58, dec, jsonReplacer, sha256, hex } from './bytes.mjs';
import { pick } from './compare.mjs';
import { emptyRegistry, noteInstruction, noteEvent } from './accounts.mjs';
import { parseRecordAccount, parseAnswerPayload, answerView, isRecordAccount, parseRecordV1 } from './layouts.mjs';

/** PDA seeds (CONTRACT §1 notes; the program's IDL `pda` entries win when present) */
export const SEEDS = {
  config: () => ['config'],
  clerk: key => ['clerk', fromB58(key, 32)],
  review_fund: () => ['pool', Uint8Array.of(1)],
  treasury: () => ['pool', Uint8Array.of(2)],
};

const text = v => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) { try { return dec.decode(v); } catch { return null; } }
  if (Array.isArray(v) && v.every(x => typeof x === 'number')) { try { return dec.decode(Uint8Array.from(v)); } catch { return null; } }
  return null;
};

/** {question, options[], record} from a decoded Record account or `ask` args, whatever names the IDL uses */
export function recordText(o) {
  if (!o) return null;
  const q = pick(o, ['question']);
  const opts = o.options ?? o.labels ?? null;
  const r = pick(o, ['record', 'record_text', 'body', 'text']);
  const question = q ? text(q.value) : null;
  let options = null;
  if (Array.isArray(opts)) options = opts.map(x => text(x?.label ?? x)).filter(x => x !== null);
  else if (opts && typeof opts === 'object') { const labels = opts.labels ?? opts.items; if (Array.isArray(labels)) options = labels.map(x => text(x)).filter(x => x !== null); }
  const record = r && !(r.value && typeof r.value === 'object' && !(r.value instanceof Uint8Array)) ? text(r.value) : null;
  if (question === null && options === null) return null;
  return { question, options, record };
}

/** after a proven cherry-pick the program re-tallies a provisional finding without an event: take option, status and votes from
    the account (chain wins) */
export function adoptRetally(st, c, acc) {
  const f = c.finding;
  const opt = Number(acc.option) === 255 ? null : Number(acc.option);
  const status = ({ 1: 'provisional', 2: 'final', 3: 'overturned', 4: 'no_finding' })[Number(acc.status)] ?? f.status;
  // counters stay as the program keeps them (it does not count a re-tally); /state/stats derives finding counts from statuses
  f.retallied = { from: { option: f.option, status: f.status } };
  f.option = opt; f.status = status;
  if (Array.isArray(acc.votes)) f.weights = acc.votes.map(Number);
  delete f.retally;
}

export class Indexer {
  constructor({ rpc, coder, programId, stateFile = null, log = () => {}, pageLimit = 1000, seeds = SEEDS }) {
    Object.assign(this, { rpc, coder, programId, stateFile, log, pageLimit, seeds });
    this.state = this.load();
    this.rent = new Map();
    this.touched = { cases: new Set(), clerks: new Set(), records: new Set() };
    this.answersDir = stateFile ? path.join(path.dirname(stateFile), 'answers') : null;
    this.loadBuffers();
  }

  load() {
    try {
      const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (s.v === 1 && s.program_id === this.programId) return s;
    } catch { /* fresh */ }
    return emptyState(this.programId);
  }

  /* answer chunks not yet posted survive a restart (they sit in <state dir>/buffers.json, hex) */
  loadBuffers() {
    this.buffers = new Map();
    if (!this.stateFile) return;
    try { for (const [k, parts] of Object.entries(JSON.parse(fs.readFileSync(path.join(path.dirname(this.stateFile), 'buffers.json'), 'utf8')))) this.buffers.set(k, { parts: parts.map(([o, h]) => [o, new Uint8Array(Buffer.from(h, 'hex'))]) }); } catch { /* none */ }
  }
  saveBuffers() {
    if (!this.stateFile) return;
    const o = {};
    for (const [k, b] of this.buffers) o[k] = b.parts.map(([off, d]) => [off, Buffer.from(d).toString('hex')]);
    fs.writeFileSync(path.join(path.dirname(this.stateFile), 'buffers.json'), JSON.stringify(o));
  }

  save() {
    if (!this.stateFile) return;
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, jsonReplacer));
    fs.renameSync(tmp, this.stateFile);
    this.saveBuffers();
  }

  pda(kind, ...args) { return findPda(this.seeds[kind](...args), this.programId)[0]; }

  async newSignatures() {
    const out = [];
    let before;
    for (;;) {
      const page = await this.rpc.signatures(this.programId, { until: this.state.cursor || undefined, before, limit: this.pageLimit });
      out.push(...page);
      if (page.length < this.pageLimit) break;
      before = page[page.length - 1].signature;
    }
    return out.reverse();
  }

  /** fold one transaction (already fetched); returns the number of events */
  foldTx(sig, tx) {
    if (!tx || tx.meta?.err) return 0;
    const slot = tx.slot;
    const touched = this.touched;
    const posts = [];
    // text first: `ask` args or Record chunks in this transaction, keyed by the case / record account
    for (const ix of programInstructions(tx, this.programId, this.coder)) {
      const acc = Object.fromEntries(ix.accounts.map((n, i) => [n, ix.keys[i]]));
      if (ix.name === 'ask') {
        const t = recordText(ix.args);
        if (t && acc.case) (this.pendingText ||= new Map()).set(acc.case, t);
      }
      if (/record/.test(ix.name) && acc.record) touched.records.add(acc.record);
      if (/^write_answer|answer.*chunk|chunk.*answer/.test(ix.name)) this.chunk(acc, ix.args);
      if (/^write_record|record.*chunk/.test(ix.name) && acc.record) this.recordChunk(acc.record, ix.args);
      if (/^post_sealed|^prove_cherry/.test(ix.name)) posts.push({ acc, args: ix.args, name: ix.name });
      noteInstruction(this.state.accounts ||= emptyRegistry(), this.programId, ix, acc, slot);
    }
    let n = 0;
    for (const ev of txEvents(tx, this.programId, this.coder)) {
      apply(this.state, ev, { sig, slot, via: ev.via, caller: ev.caller ?? null });
      noteEvent(this.state.accounts ||= emptyRegistry(), this.programId, ev, slot);
      const d = ev.data || {};
      if (d.case) touched.cases.add(d.case);
      if (d.clerk) touched.clerks.add(d.clerk);
      if (ev.name === 'CaseAsked' && this.pendingText?.has(d.case)) { this.state.cases[d.case].text = this.pendingText.get(d.case); this.pendingText.delete(d.case); }
      if (ev.name === 'CaseAsked' && !this.state.cases[d.case].text && d.record) this.textFromChunks(this.state.cases[d.case], d.record);
      if (Array.isArray(d.clerks)) d.clerks.forEach(k => touched.clerks.add(k));
      if (ev.name === 'SealedAnswerPosted') this.attachAnswer(d, posts, sig);
      n++;
    }
    return n;
  }

  /* Record text from write_record data (offsets into the Record v1 bytes): survives close_record, needs no account read */
  recordChunk(key, args) {
    const data = args.bytes ?? args.data;
    if (!data) return;
    const b = (this.records ||= new Map()).get(key) || { parts: [] };
    b.parts.push([Number(args.offset ?? 0), Uint8Array.from(data)]);
    this.records.set(key, b);
  }
  textFromChunks(c, key) {
    const b = this.records?.get(key);
    if (!b) return;
    const len = Math.max(...b.parts.map(([o, d]) => o + d.length));
    const raw = new Uint8Array(len);
    for (const [o, d] of b.parts) raw.set(d, o);
    try {
      const t = parseRecordV1(raw);
      // only text that hashes to the case's record_hash is kept
      if (c.record_hash && hex(sha256('FOF-RECORD-1', raw)) === c.record_hash) { c.text = t; this.records.delete(key); }
    } catch { /* not complete yet */ }
  }

  /* answer payloads, rebuilt from write_answer_chunk data (devx's bundle needs receipt, proof and response bytes) */
  bufferKey(acc) { return acc.answer ?? acc.buffer ?? acc.answer_buffer ?? null; }
  chunk(acc, args) {
    const key = this.bufferKey(acc);
    const data = args.data ?? args.bytes ?? args.chunk;
    const off = Number(args.offset ?? args.at ?? 0);
    if (!key || !data) return;
    const b = this.buffers.get(key) || { parts: [] };
    b.parts.push([off, Uint8Array.from(data)]);
    this.buffers.set(key, b);
  }
  assemble(key) {
    const b = this.buffers?.get(key);
    if (!b) return null;
    const len = Math.max(...b.parts.map(([o, d]) => o + d.length));
    const out = new Uint8Array(len);
    for (const [o, d] of b.parts) out.set(d, o);
    return out;
  }
  attachAnswer(d, posts, sig) {
    const post = posts.find(p => p.name.startsWith('post_sealed') && (!p.acc.case || p.acc.case === d.case)) || null;
    const key = post && this.bufferKey(post.acc);
    let payload = key ? this.assemble(key) : null;
    if (!payload) return;
    if (payload.length >= 80 && Buffer.from(payload.subarray(0, 8)).toString('latin1') === 'FOFANS01') payload = payload.subarray(80); // chunks counted from the account start
    try {
      const a = parseAnswerPayload(payload);
      if (this.answersDir) {
        const f = path.join(this.answersDir, `${d.case}.json`);
        let cur = {};
        try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first */ }
        cur[String(d.seat)] = { ...answerView(a), sig, clerk: d.clerk };
        fs.mkdirSync(this.answersDir, { recursive: true });
        fs.writeFileSync(f, JSON.stringify(cur));
      }
      this.buffers.delete(key);
    } catch { /* a malformed payload: the program would have refused it; keep nothing */ }
  }

  async poll({ compare = true } = {}) {
    const sigs = await this.newSignatures();
    this.touched = { cases: new Set(), clerks: new Set(), records: new Set() };
    let n = 0;
    for (const s of sigs) {
      if (s.err) { this.state.cursor = s.signature; continue; }
      const tx = await this.rpc.tx(s.signature);
      if (!tx) break; // not visible yet at this commitment: retry next poll from here
      n += this.foldTx(s.signature, tx);
      this.state.cursor = s.signature;
    }
    const slot = await this.rpc.slot().catch(() => this.state.slot);
    this.state.head_slot = slot;
    await this.texts();
    if (compare) await this.refresh();
    this.save();
    if (n) this.log(`indexed ${n} events from ${sigs.length} transactions`);
    return { transactions: sigs.length, events: n, chain_match: this.state.chain_match ?? null };
  }

  /** Record text for cases that still lack it: the Record account by address (once), while it exists */
  async texts() {
    const need = Object.values(this.state.cases).filter(c => !c.text && c.record && !c.text_tried);
    if (!need.length) return;
    const accs = await this.rpc.accounts(need.map(c => c.record));
    need.forEach((c, i) => {
      c.text_tried = true;
      const a = accs[i];
      if (!a || a.owner !== this.programId) return;
      if (isRecordAccount(a.data)) { const r = parseRecordAccount(a.data); if (r) c.text = { question: r.question, options: r.options, record: r.record }; return; }
      if (this.coder.accounts.has('Record')) { try { c.text = recordText(this.coder.account('Record', a.data)); } catch { /* not a Record */ } }
    });
  }

  async free(info) {
    if (!info) return 0n;
    const len = info.data.length;
    if (!this.rent.has(len)) this.rent.set(len, BigInt(await this.rpc.rentFor(len)));
    return BigInt(info.lamports) - this.rent.get(len);
  }

  decodeAs(name, info) {
    if (!info || info.owner !== this.programId || !this.coder.accounts.has(name)) return null;
    try { return this.coder.account(name, info.data); } catch { return null; }
  }

  /** read by address what the state names and compare; `all` re-checks every case (tests), otherwise only touched ones */
  async refresh({ all = false } = {}) {
    const st = this.state;
    const cmp = new Comparer();
    const slot = st.head_slot ?? st.slot;
    const [cfgInfo, fundInfo, treasInfo] = await this.rpc.accounts([this.pda('config'), this.pda('review_fund'), this.pda('treasury')]);
    const config = this.decodeAs('Config', cfgInfo);
    compareConfig(cmp, st, config);
    const pool = info => { const p = this.decodeAs('Pool', info); return p ? { inflow: String(p.inflow), outflow: String(p.outflow) } : {}; };
    st.pools = {
      review_fund: fundInfo ? (await this.free(fundInfo)).toString() : null,
      treasury: treasInfo ? (await this.free(treasInfo)).toString() : null,
      review_fund_flows: pool(fundInfo), treasury_flows: pool(treasInfo),
    };
    if (config) st.config = { ...(st.config || {}), paused: pick(config, ['paused'])?.value ?? st.config?.paused ?? 0 };
    const caseKeys = all ? Object.keys(st.cases) : [...(this.touched?.cases || [])];
    const cases = caseKeys.map(k => st.cases[k]).filter(Boolean);
    const caseInfos = await this.rpc.accounts(cases.map(c => c.case));
    const fCases = cases.filter(c => c.finding?.finding);
    const findingInfos = await this.rpc.accounts(fCases.map(c => c.finding.finding));
    cases.forEach((c, i) => {
      const acc = this.decodeAs('Case', caseInfos[i]);
      if (!caseInfos[i]) c.account = c.closed ? 'closed' : 'missing'; else c.account = acc ? 'ok' : 'undecoded';
      compareCase(cmp, st, c, acc, slot);
    });
    fCases.forEach((c, i) => {
      const acc = this.decodeAs('Finding', findingInfos[i]);
      if (acc && c.finding.retally) adoptRetally(st, c, acc);
      compareFinding(cmp, st, c, acc, slot);
    });
    const rCases = cases.filter(c => c.review?.review);
    const reviewInfos = await this.rpc.accounts(rCases.map(c => c.review.review));
    rCases.forEach((c, i) => compareReview(cmp, st, c, this.decodeAs('Review', reviewInfos[i])));
    // template bytes the views need (locator for reasons), read once per template by address
    const tKeys = Object.keys(st.templates).filter(k => st.templates[k].locator === undefined);
    if (tKeys.length && this.coder.accounts.has('Template')) {
      const tInfos = await this.rpc.accounts(tKeys);
      tKeys.forEach((k, i) => { const t = this.decodeAs('Template', tInfos[i]); if (!t) return; const str = v => (v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : typeof v === 'string' ? v : null); Object.assign(st.templates[k], { locator: str(t.locator), stop_ok: str(t.stop_ok), close: str(t.close) }); });
    }
    const clerkKeys = all ? Object.keys(st.clerks) : [...(this.touched?.clerks || [])].filter(k => st.clerks[k]);
    const clerkInfos = await this.rpc.accounts(clerkKeys.map(k => this.pda('clerk', k)));
    clerkKeys.forEach((k, i) => compareClerk(cmp, st, st.clerks[k], this.decodeAs('Clerk', clerkInfos[i])));
    st.chain_match = cmp.mismatches.length === 0;
    st.mismatches = cmp.mismatches.slice(0, 50);
    st.compared = Object.fromEntries(cmp.compared);
    st.checked_slot = slot;
    return cmp;
  }

  stats() { return stats(this.state, { review_fund_balance: this.state.pools?.review_fund ?? null }); }
}
