// The clerk's journal (FF-03): one append-only JSON-lines file per (case, seat). Every notary call is written BEFORE it is sent; its
// outcome after. The clerk decides retries from the journal only, so a crash, a lost answer or a restart can never make it call twice
// where an earlier answer may have been sealed. Nothing secret goes in (no provider key; the attested nonce is the only secret and it
// stays local until its reveal).
import fs from 'node:fs';
import path from 'node:path';

export class Journal {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  file(caseKey, seat) { return path.join(this.dir, `${caseKey}-${seat}.jsonl`); }
  read(caseKey, seat) {
    const f = this.file(caseKey, seat);
    if (!fs.existsSync(f)) return [];
    return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
  }
  append(caseKey, seat, entry) {
    const fd = fs.openSync(this.file(caseKey, seat), 'a', 0o600);
    try { fs.writeSync(fd, JSON.stringify({ at: Date.now(), ...entry }) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  /**
   * What the seat's history allows next:
   *  - 'post'   : a readable sealed answer exists (its receipt id): post that one, never call again
   *  - 'lookup' : a call was sent and its outcome is unknown (crash or lost answer): only look its receipt up by id; no new call
   *  - 'call'   : nothing sealed yet that could count (no call, or only sealed upstream errors / unreadable answers)
   *  - 'done' / 'gave_up'
   */
  next(caseKey, seat) {
    const es = this.read(caseKey, seat);
    if (es.some(e => e.kind === 'posted')) return { action: 'done' };
    if (es.some(e => e.kind === 'gave_up')) return { action: 'gave_up' };
    const readable = es.find(e => e.kind === 'answer' && e.readable);
    if (readable) return { action: 'post', entry: readable };
    const calls = es.filter(e => e.kind === 'call');
    const outcomes = new Set(es.filter(e => e.kind === 'answer' || e.kind === 'not_sent').map(e => e.call));
    const open = calls.find(c => !outcomes.has(c.call));
    if (open) { const idE = es.find(e => e.kind === 'call_id' && e.call === open.call); return { action: 'lookup', entry: { ...open, id: open.id || idE?.id || null } }; }
    return { action: 'call', attempts: calls.length };
  }
}
