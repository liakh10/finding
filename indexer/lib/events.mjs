/* Events of one transaction, in order, emitted by the finding program itself (CONTRACT §8):
   - `emit!`: "Program data: <base64>" lines inside the finding program's own frame (a frame of Apostille's verify CPI, or any
     other program, is never read as ours, even when it logs the same discriminator);
   - `emit_cpi!`: an inner instruction to the finding program whose data starts with EVENT_IX_TAG, invoked by the finding
     program (stack height > 1). Its bytes after the tag are the event.
   A transaction may carry both forms; an event read from the inner instruction is never counted twice (the program uses one form
   per event; when both carry the same bytes in one transaction we keep the inner-instruction copy in log order). */
import { fromB58, equal, b58 } from './bytes.mjs';
import { EVENT_IX_TAG } from './idl.mjs';

export function logEvents(logs, programId, coder) {
  const out = [];
  const stack = [];
  let top = -1;
  for (const l of logs || []) {
    let m;
    if ((m = /^Program (\S+) invoke \[(\d+)\]$/.exec(l))) { if (m[2] === '1') { top++; stack.length = 0; } stack.push(m[1]); continue; }
    if (/^Program (\S+) (success|failed)/.test(l)) { stack.pop(); continue; }
    if ((m = /^Program data: (.+)$/.exec(l)) && stack[stack.length - 1] === programId) {
      let bytes;
      try { bytes = new Uint8Array(Buffer.from(m[1], 'base64')); } catch { continue; }
      const ev = coder.event(bytes);
      if (ev) out.push({ ...ev, via: 'log', top, caller: stack.length > 1 ? stack[stack.length - 2] : null, raw: bytes });
    }
  }
  return out;
}

/** a decoded jsonParsed/json transaction's account keys (static + loaded) as base58 strings */
export function accountKeys(tx) {
  const msg = tx.transaction?.message || {};
  const keys = (msg.accountKeys || msg.staticAccountKeys || []).map(k => (typeof k === 'string' ? k : k.pubkey || String(k)));
  const loaded = tx.meta?.loadedAddresses;
  if (loaded) keys.push(...(loaded.writable || []), ...(loaded.readonly || []));
  return keys;
}

function ixData(ix) {
  if (typeof ix.data !== 'string') return Uint8Array.from(ix.data || []);
  try { return fromB58(ix.data); } catch { return new Uint8Array(0); }
}

export function cpiEvents(tx, programId, coder) {
  const keys = accountKeys(tx);
  const out = [];
  for (const group of tx.meta?.innerInstructions || []) {
    for (const ix of group.instructions || []) {
      const pid = keys[ix.programIdIndex];
      if (pid !== programId) continue;
      const data = ixData(ix);
      if (data.length < 16 || !equal(data.slice(0, 8), EVENT_IX_TAG)) continue;
      const bytes = data.slice(8);
      const ev = coder.event(bytes);
      if (ev) out.push({ ...ev, via: 'cpi', top: group.index, raw: bytes });
    }
  }
  return out;
}

/** every finding event of a transaction (both forms, de-duplicated by bytes: an event body seen in both counts once) */
export function txEvents(tx, programId, coder) {
  if (!tx || tx.meta?.err) return [];
  const fromLogs = logEvents(tx.meta?.logMessages, programId, coder);
  const fromCpi = cpiEvents(tx, programId, coder);
  if (!fromCpi.length) return fromLogs;
  if (!fromLogs.length) return fromCpi;
  const seen = new Map();
  for (const e of fromCpi) { const k = b58(e.raw); seen.set(k, (seen.get(k) || 0) + 1); }
  const kept = fromLogs.filter(e => { const k = b58(e.raw); const n = seen.get(k) || 0; if (n > 0) { seen.set(k, n - 1); return false; } return true; });
  // order by top-level instruction (stable: within one instruction, event-cpi copies first, then log events in log order)
  return [...fromCpi, ...kept].map((e, i) => [e, i]).sort((a, b) => a[0].top - b[0].top || a[1] - b[1]).map(x => x[0]);
}

/** top-level and inner instructions to the finding program that are not event-cpi, decoded by the IDL: [{name, args, keys}] */
export function programInstructions(tx, programId, coder) {
  const keys = accountKeys(tx);
  const out = [];
  const visit = ix => {
    if (keys[ix.programIdIndex] !== programId) return;
    const data = ixData(ix);
    if (data.length >= 8 && equal(data.slice(0, 8), EVENT_IX_TAG)) return;
    const d = coder.decodeInstruction(data);
    if (d) out.push({ ...d, keys: (ix.accounts || []).map(i => keys[i]) });
  };
  for (const ix of tx.transaction?.message?.instructions || tx.transaction?.message?.compiledInstructions || []) visit(ix);
  for (const g of tx.meta?.innerInstructions || []) for (const ix of g.instructions || []) visit(ix);
  return out;
}
