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
   *  - 'call'   : nothing sealed yet that could count (no call, or only sealed upstream errors and refusals before sealing)
   *  - 'reveal' : released (step 1) and the salt not revealed yet (R4-04 step 2 is due)
   *  - 'done' / 'gave_up'
   */
  next(caseKey, seat) {
    const es = this.read(caseKey, seat);
    if (es.some(e => e.kind === 'posted')) return { action: 'done' };
    // R4-04: a release is two steps; the salt must be revealed in its window or the clerk is charged more than a proven drop (R5-02)
    if (es.some(e => e.kind === 'released')) return es.some(e => e.kind === 'release_revealed' || e.kind === 'reveal_missed') ? { action: 'done' } : { action: 'reveal' };
    if (es.some(e => e.kind === 'gave_up')) return { action: 'gave_up' };
    const readable = es.find(e => e.kind === 'answer' && e.readable);
    if (readable) return { action: 'post', entry: readable };
    // audit2 A2-08: a sealed 2xx answer the program cannot read ends the seat for this clerk (no second sealed answer, ever)
    if (es.some(e => e.kind === 'answer' && !e.readable && e.id && e.status >= 200 && e.status < 300)) return { action: 'gave_up' };
    const calls = es.filter(e => e.kind === 'call');
    const outcomes = new Set(es.filter(e => e.kind === 'answer' || e.kind === 'not_sent').map(e => e.call));
    const open = calls.find(c => !outcomes.has(c.call));
    if (open) { const idE = es.find(e => e.kind === 'call_id' && e.call === open.call); return { action: 'lookup', entry: { ...open, id: open.id || idE?.id || null } }; }
    return { action: 'call', attempts: calls.length };
  }
}
