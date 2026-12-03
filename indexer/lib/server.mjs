/* `/state/*` (CONTRACT §8), read-only JSON over the state file, on 127.0.0.1:5955 by default. GET only; no writes, no keys.
   The state is re-read when the file changes (the indexer renames a new file in), so the server can run in its own process. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './views.mjs';
import { jsonReplacer, isKey } from './bytes.mjs';

export function stateSource(file) {
  let cached = null, mtime = 0;
  return () => {
    try {
      const m = fs.statSync(file).mtimeMs;
      if (!cached || m !== mtime) { cached = JSON.parse(fs.readFileSync(file, 'utf8')); mtime = m; }
    } catch { /* keep the last good state */ }
    return cached;
  };
}

/** seat answer bytes (receipt, proof, response) per case, written once by the indexer under <state dir>/answers/ */
export function answers(dir, key) {
  if (!dir) return null;
  try { return JSON.parse(fs.readFileSync(path.join(dir, `${key}.json`), 'utf8')); } catch { return null; }
}

/** the hunter's report (watch/.data/hunt.json): seats with another sealed answer under their commit */
export function huntMarks(file) {
  if (!file) return null;
  try { const h = JSON.parse(fs.readFileSync(file, 'utf8')); const m = {}; for (const x of [...(h.found || []), ...(h.redraws || [])]) (m[`${x.case}/${x.seat}`] ||= []).push({ kind: x.kind || 'redraw', notary: x.other?.notary ?? x.notary, seq: x.other?.seq ?? x.seq, index: x.other?.index ?? x.index }); return m; } catch { return null; }
}

export function route(s, method, url, { answersDir = null, huntFile = null } = {}) {
  if (method !== 'GET' && method !== 'HEAD') return [405, { error: 'read only' }];
  if (!s) return [503, { error: 'no state yet' }];
  const u = new URL(url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const p = u.pathname.replace(/\/+$/, '');
  let m;
  if (p === '/state/health') return [200, V.health(s)];
  if (p === '/state/stats') return [200, V.statsView(s)];
  if (p === '/state/cases') return [200, V.cases(s, q)];
  if ((m = /^\/state\/cases\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(p))) { if (!isKey(m[1])) return [400, { error: 'bad key' }]; const v = V.caseView(s, m[1], answers(answersDir, m[1])); if (!v) return [404, { error: 'unknown case' }]; const hm = huntMarks(huntFile); if (hm) { v.seats.forEach(x => { if (hm[`${m[1]}/${x.seat}`]) x.redraws = hm[`${m[1]}/${x.seat}`]; }); v.review?.seats.forEach(x => { if (hm[`${m[1]}/${16 + x.seat}`]) x.redraws = hm[`${m[1]}/${16 + x.seat}`]; }); } return [200, v]; }
  if ((m = /^\/state\/cases\/([1-9A-HJ-NP-Za-km-z]{32,44})\/answers$/.exec(p))) { if (!s.cases[m[1]]) return [404, { error: 'unknown case' }]; return [200, { case: m[1], seats: answers(answersDir, m[1]) || {} }]; }
  if ((m = /^\/state\/findings\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(p))) { const v = V.findingView(s, m[1]); return v ? [200, v] : [404, { error: 'no finding for this case' }]; }
  if (p === '/state/clerks') return [200, { rows: V.clerks(s) }];
  if ((m = /^\/state\/clerks\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(p))) { const v = V.clerk(s, m[1]); return v ? [200, v] : [404, { error: 'unknown clerk' }]; }
  if (p === '/state/templates') return [200, { rows: V.templates(s) }];
  if (p === '/state/benches') return [200, { rows: V.benches(s) }];
  if (p === '/state/census') return [200, V.censusView(s, q)];
  if (p === '/state/cites') return [200, { rows: V.cites(s) }];
  if (p === '/state/events') return [200, V.events(s, q)];
  if (p === '/state/accounts') return [200, { rows: V.accounts(s, q) }];
  return [404, { error: 'not found' }];
}

export function serve({ file, getState = stateSource(file), host = '127.0.0.1', port = 5955, log = () => {}, huntFile = null }) {
  const srv = http.createServer((req, res) => {
    let code, body;
    try { [code, body] = route(getState(), req.method, req.url, { answersDir: file ? path.join(path.dirname(file), 'answers') : null, huntFile }); } catch (e) { code = 500; body = { error: 'internal' }; log(`state server: ${e.message}`); }
    const out = JSON.stringify(body, jsonReplacer);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : out);
  });
  return new Promise(resolve => srv.listen(port, host, () => resolve(srv)));
}
