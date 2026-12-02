// /v1/* answered from site/fixtures/fixture.json for local development and the tests (serve.mjs --fixtures). Never deployed.
// The shapes follow CONTRACT §11 (the site's list of what it reads; devx owns §9). To watch the home figure settle, the newest
// fixture case's last seat lands SEAT_MS after the server starts and the tally TALLY_MS after it (FINDING_FIXTURE_STILL=1 keeps
// the fixture as written).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(here, 'fixtures/fixture.json');
const SEAT_MS = 9000, TALLY_MS = 15000;
let fx = null, mtime = 0;
const load = () => {
  const m = fs.statSync(FILE).mtimeMs;
  if (!fx || m !== mtime) { fx = JSON.parse(fs.readFileSync(FILE, 'utf8')); mtime = m; }
  return fx;
};
const T0 = Date.now();

/** the fixture as of now: the newest case settles once, then stays */
function live() {
  const f = structuredClone(load());
  if (process.env.FINDING_FIXTURE_STILL === '1') return f;
  const dt = Date.now() - T0;
  const c = f.cases[0];
  if (c && c.status === 'open') {
    const last = c.seats.at(-1);
    if (dt > SEAT_MS && last.status !== 'sealed') {
      Object.assign(last, { status: 'sealed', option: 'A', grade: 'A', reasons: 'The record lists all three criteria and quotes the line that meets each one.', receipt: { id: 'Fx3Seat3Receipt0000', notary: c.seats[0].receipt?.notary, batch_seq: 9100, leaf_index: 3, leaf: 'ab'.repeat(32), request_commit: 'cd'.repeat(32), response_commit: 'ef'.repeat(32), before_slot: c.ask_slot + 260 }, posted_slot: c.ask_slot + 280 });
      c.seats_answered = 3;
    }
    if (dt > TALLY_MS) {
      c.status = 'provisional';
      c.finding = { option: 'A', label: c.options[0], status: 'provisional', standard: c.standard, standard_met: true, votes: [3, 0, 0], seated: 3, lowest_grade: 'A', provisional_slot: c.ask_slot + 300, final_after_slot: c.ask_slot + 9300, overturned_by: null };
    }
  }
  return f;
}

const row = c => ({
  case: c.case, asker: c.asker, bench_id: c.bench_id, bench_name: c.bench?.name, standard: c.standard,
  question: c.question.slice(0, 140), options: c.options, status: c.status,
  seats_answered: c.seats.filter(s => s.status === 'sealed' || s.status === 'attested').length, seats: c.seats.length,
  seat_votes: c.seats.map(s => (s.status === 'sealed' || s.status === 'attested' ? s.option : null)),
  option: c.finding?.option ?? null, overturned_by: c.finding?.overturned_by ?? null, lowest_grade: c.finding?.lowest_grade ?? null, ask_slot: c.ask_slot, last_slot: c.ask_slot + 300,
});

export function fixtureApi(url, res) {
  const f = live();
  const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  const q = url.searchParams;
  const p = url.pathname.replace(/^\/v1/, '').replace(/\/$/, '');
  const limit = Math.min(100, Number(q.get('limit')) || 25);
  if (process.env.FINDING_FIXTURE_EMPTY === '1') {
    if (p === '/stats') return send(200, { slot: f.stats.slot, cases: 0, findings: { final: 0, provisional: 0, overturned: 0, no_finding: 0 }, seats: { sealed_a: 0, sealed_b: 0, attested: 0, void: 0 }, lamports_to_clerks: '0', reviews: 0, overturned: 0, cites: 0, citing_programs: 0, clerks_active: 0, clerks_by_provider: {}, cheats: 0, review_fund: { balance: '0', paid: '0' } });
    if (['/cases', '/clerks', '/benches', '/templates', '/cites'].includes(p)) return send(200, { items: [], next: null });
    if (p === '/census') return send(200, { window: { from_slot: 0, to_slot: f.stats.slot, seats: 0 }, pairs: [], overturned_by_template: [], no_finding_share: { cases: 0, no_finding: 0 }, latency_by_provider: [] });
    if (p === '/status') return send(200, { ...f.status, notaries: [], clerks_by_provider: {}, benches: [] });
    return send(404, { error: 'no such case' });
  }
  if (p === '/stats') {
    const s = structuredClone(f.stats);
    if (f.cases[0]?.status === 'provisional' && load().cases[0]?.status === 'open') { s.findings.provisional++; s.seats.sealed_a++; s.lamports_to_clerks = String(Number(s.lamports_to_clerks) + 2_000_000); }
    return send(200, s);
  }
  if (p === '/cases') {
    let list = f.cases;
    if (q.get('status')) list = list.filter(c => c.status === q.get('status'));
    if (q.get('before')) { const i = list.findIndex(c => c.case === q.get('before')); if (i >= 0) list = list.slice(i + 1); }
    const items = list.slice(0, limit).map(row);
    return send(200, { items, next: list.length > limit ? items.at(-1).case : null });
  }
  let m;
  if ((m = /^\/cases\/([^/]+)$/.exec(p))) {
    const c = f.cases.find(x => x.case === decodeURIComponent(m[1]));
    return c ? send(200, c) : send(404, { error: 'no such case' });
  }
  if ((m = /^\/findings\/([^/]+)$/.exec(p))) {
    const c = f.cases.find(x => x.case === decodeURIComponent(m[1]));
    return c ? send(200, { case: c.case, ...(c.finding || { status: c.status }) }) : send(404, { error: 'no such case' });
  }
  if (p === '/census') return send(200, f.census);
  if (p === '/clerks') return send(200, { items: f.clerks });
  if (p === '/benches') return send(200, { items: f.benches });
  if (p === '/templates') return send(200, { items: f.templates });
  if (p === '/cites') return send(200, { items: f.cites });
  if (p === '/status') return send(200, f.status);
  return send(404, { error: 'not in the fixture' });
}
