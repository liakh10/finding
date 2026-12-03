// Follows the finding program's transactions without account scans: getSignaturesForAddress from a persisted cursor (oldest first),
// each transaction read as raw JSON (FindingChain.tx, maxSupportedTransactionVersion 1), its events handed to onEvent. The cursor
// moves only past transactions that were read, so nothing is skipped when a transaction is not readable yet. A websocket log
// subscription only makes it faster; the poll is the source of truth.
import fs from 'node:fs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Follower {
  /** @param o {fc (FindingChain), cursorFile, onEvent: async ({name, data}, {sig, slot}) => void, pollMs, txTries, txRetryMs, onError} */
  constructor(o) {
    // options left undefined keep their defaults (a spread would overwrite them with undefined)
    this.o = { pollMs: 2000, txTries: 10, txRetryMs: 300, onError: () => {}, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) };
    this.fc = o.fc; this.conn = o.fc.conn;
    this.cursor = null; this.events = 0; this.seen = new Set();
    try { this.cursor = JSON.parse(fs.readFileSync(o.cursorFile, 'utf8')).cursor; } catch { /* first run */ }
  }
  async start({ websocket = true } = {}) {
    this.running = true;
    if (websocket) { try { this.sub = this.conn.onLogs(this.fc.program, l => { if (!l.err) this.onSignature(l.signature).catch(this.o.onError); }, 'confirmed'); } catch { /* polling only */ } }
    this.loop = (async () => { while (this.running) { await this.pollOnce().catch(this.o.onError); await sleep(this.o.pollMs); } })();
  }
  async stop() { this.running = false; if (this.sub !== undefined) await this.conn.removeOnLogsListener(this.sub).catch(() => {}); await this.loop; }
  /** one round; returns how many transactions were folded */
  async pollOnce() {
    const sigs = [];
    let before;
    for (let page = 0; page < 10; page++) {
      const got = await this.conn.getSignaturesForAddress(this.fc.program, { until: this.cursor || undefined, before, limit: 200 }, 'confirmed');
      sigs.push(...got);
      if (got.length < 200 || !this.cursor) break;
      before = got[got.length - 1].signature;
    }
    let n = 0;
    for (const s of sigs.reverse()) {
      if (!s.err && !(await this.onSignature(s.signature))) break;
      this.cursor = s.signature; n++;
    }
    if (n) fs.writeFileSync(this.o.cursorFile, JSON.stringify({ cursor: this.cursor }));
    return n;
  }
  /** true when the transaction was read (now or earlier) */
  async onSignature(sig) {
    if (this.seen.has(sig)) return true;
    let t = null;
    for (let i = 0; i < this.o.txTries && !t; i++) { t = await this.fc.tx(sig).catch(() => null); if (!t) await sleep(this.o.txRetryMs * (i + 1)); }
    if (!t) return false;
    this.seen.add(sig);
    if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-2500));
    for (const ev of this.fc.eventsOf(t)) { this.events++; await this.o.onEvent(ev, { sig, slot: t.slot }).catch(this.o.onError); }
    return true;
  }
}
