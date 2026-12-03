// The lab harness endpoints (served only by site/serve.mjs on 127.0.0.1; never deployed). Plain glue over the local stack:
//   GET  /lab/health          the local validator (clerk chain 32899), Apostille's Grade B gateway (5951), the clerk (5952),
//                             the API (5953), the indexer (5955)
//   POST /lab/run/:step       runs one part's hook script and returns the JSON it prints. Steps and their owners:
//        ask       program  program/test/lab/ask.mjs [--bench <id>]       states a case on the local validator → {case}
//        tally     program  program/test/lab/tally.mjs <case>              runs assign/tally cranks → {status}
//        review    program  program/test/lab/review.mjs <case>             posts a review deposit → {review}
//        cherry    verifier watch/bin/lab-cherry.mjs <case>                the cherry-pick drill: an earlier receipt proven → {seat, proven}
//        attested  clerk    clerk/test/lab/attested.mjs                    a sealed-or-attested case with the notary off → {case}
// Hooks print one JSON object as their last stdout line; a missing hook answers 501 with the path it expects. Provider keys
// never pass through here: the hooks get an environment with every *_API_KEY removed (the clerk daemon holds its own).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const RPC = process.env.FINDING_RPC || 'http://127.0.0.1:32899';
const GATEWAY = (process.env.FINDING_GATEWAY || 'http://127.0.0.1:5951').replace(/\/$/, '');
const CLERK = (process.env.FINDING_CLERK || 'http://127.0.0.1:5952').replace(/\/$/, '');
const API = (process.env.FINDING_API || 'http://127.0.0.1:5953').replace(/\/$/, '');
const INDEXER = (process.env.FINDING_INDEXER || 'http://127.0.0.1:5955').replace(/\/$/, '');

export const HOOKS = {
  ask: { file: 'program/test/lab/ask.mjs', owner: 'program', args: q => (q.bench ? ['--bench', String(q.bench)] : []) },
  tally: { needsCase: true, file: 'program/test/lab/tally.mjs', owner: 'program', args: q => [q.case] },
  review: { needsCase: true, file: 'program/test/lab/review.mjs', owner: 'program', args: q => [q.case] },
  cherry: { needsCase: true, file: 'watch/bin/lab-cherry.mjs', owner: 'verifier', args: q => [q.case] },
  attested: { file: 'clerk/test/lab/attested.mjs', owner: 'clerk', args: () => [] },
};
const KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const send = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };

async function probe(url, init) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(2500) });
    let j = null;
    try { j = JSON.parse(await r.text()); } catch { /* not json */ }
    return { ok: r.ok, status: r.status, json: j };
  } catch (e) {
    return { ok: false, status: 0, error: e.cause?.code || e.name };
  }
}

/** an environment without any provider key */
export function cleanEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!/(_API_KEY|_KEY|_TOKEN|SECRET)$/i.test(k)) out[k] = v;
  return out;
}

export function hook(root, step, q) {
  const h = HOOKS[step];
  if (!h) return Promise.resolve({ code: 404, out: { error: `no such step: ${step}` } });
  if (h.needsCase && !KEY.test(String(q.case || ''))) return Promise.resolve({ code: 400, out: { error: 'a case key is required' } });
  if (q.bench !== undefined && !/^\d{1,5}$/.test(String(q.bench))) return Promise.resolve({ code: 400, out: { error: 'bench is a number' } });
  const args = h.args(q);
  const file = path.join(root, h.file);
  if (!fs.existsSync(file)) return Promise.resolve({ code: 501, out: { error: `not wired yet: the ${h.owner} part's hook ${h.file} (prints one JSON object)` } });
  return new Promise(resolve => {
    execFile(process.execPath, [file, ...args.map(String)], { cwd: root, timeout: 300_000, maxBuffer: 4 << 20, env: cleanEnv() }, (err, stdout, stderr) => {
      const last = String(stdout).trim().split('\n').pop() || '';
      let out;
      try { out = JSON.parse(last); } catch { out = { error: err ? String(stderr).trim().split('\n').slice(-3).join(' ') || err.message : 'the hook printed no JSON' }; }
      resolve({ code: err ? 500 : 200, out });
    });
  });
}

export async function handle(req, res, url, { root }) {
  const p = url.pathname;
  try {
    if (p === '/lab/health' && req.method === 'GET') {
      const [chain, gateway, clerk, api, indexer] = await Promise.all([
        probe(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' }) }),
        probe(`${GATEWAY}/healthz`),
        probe(`${CLERK}/health`),
        probe(`${API}/v1/stats`),
        probe(`${INDEXER}/state/health`),
      ]);
      return send(res, 200, {
        chain: { url: RPC, ok: chain.ok && chain.json?.result !== undefined, slot: chain.json?.result ?? null },
        gateway: { url: GATEWAY, ok: gateway.ok },
        clerk: { url: CLERK, ok: clerk.ok },
        api: { url: API, ok: api.ok },
        indexer: { url: INDEXER, ok: indexer.ok, lag: indexer.json?.lag_slots ?? null },
        hooks: Object.fromEntries(Object.entries(HOOKS).map(([k, h]) => [k, { file: h.file, owner: h.owner, present: fs.existsSync(path.join(root, h.file)) }])),
      });
    }
    const m = /^\/lab\/run\/(\w+)$/.exec(p);
    if (m && req.method === 'POST') {
      const q = Object.fromEntries(url.searchParams);
      const { code, out } = await hook(root, m[1], q);
      return send(res, code, out);
    }
    return send(res, 404, { error: 'no such lab endpoint' });
  } catch (e) {
    return send(res, 500, { error: String(e.message || e) });
  }
}
