// Site tests: node --test site/test/
// The bench figure draws every fixture case deterministically and the same on every surface; the prompt preview is byte for
// byte the program's; the standard's threshold agrees with the program's tally; the card is honest (specimen marked, no
// deployment host); copy and layout house rules hold; the build is current; the local server serves every route, the per-case
// link preview, the card PNG and the lab, and the lab never hands a provider key to a hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalize, benchSVG, geometry, findingLetter, describe as describeCase, RATIOS } from '../../ui/bench.js';
import { rowCase, statusCells } from '../../ui/rows.js';
import { cardSVG, wrap, cleanHost } from '../../ui/card.js';
import { SPECIMEN } from '../../ui/specimen.js';
import { promptText, problems } from '../../ui/prompt.js';
import { oneLine, grade, finality, sol, need } from '../../ui/fmt.js';
import { linksHTML } from '../../ui/app.js';
import { cleanEnv, HOOKS } from '../lab.mjs';
import { filterClosing, mentionsClosing } from '../closing.mjs';
import { prompt as programPrompt, tally, STANDARD, encodeRecord, LIMITS as PROGRAM_LIMITS } from '../../program/lib/bytes.mjs';
import { LIMITS as SITE_LIMITS } from '../../ui/prompt.js';
import { voidOf } from '../../ui/fmt.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/fixtures/fixture.json'), 'utf8'));
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
// /reports pages are build output, never committed: render them from the current audit and fuzz files before the tests read them
execFileSync(process.execPath, ['site/build.mjs', '--reports'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: '' } });

/* ------------------------------------------------------------ the figure */

test('bench: every fixture case draws one trace per voting seat, the finding only when one stands, no NaN', () => {
  for (const c of fx.cases) {
    const n = normalize(c);
    const svg = benchSVG(n, { size: 600 });
    const voting = c.seats.filter(s => s.status === 'sealed' || s.status === 'attested').length;
    assert.equal((svg.match(/class="b-trace/g) || []).length, voting, c.case);
    const inked = c.finding && !['no_finding', 'overturned'].includes(c.finding.status);
    assert.equal(/class="b-fig"/.test(svg), !!inked, `${c.case} ${c.status}`);
    assert.doesNotMatch(svg, /NaN|undefined|\[object/);
    assert.match(svg, /^<svg class="bench-fig" viewBox="0 0 600 600"/);
  }
});

test('bench: deterministic, and a docket thumbnail draws the very traces the finding page draws', () => {
  for (const c of fx.cases) {
    const a = benchSVG(normalize(c), { size: 160, quality: 'thumb' });
    assert.equal(a, benchSVG(normalize(structuredClone(c)), { size: 160, quality: 'thumb' }));
    const row = { case: c.case, question: c.question, options: c.options, standard: c.standard, status: c.status, option: c.finding?.option ?? null, seat_votes: c.seats.map(s => (s.status === 'sealed' || s.status === 'attested' ? s.option : null)) };
    const g1 = geometry(normalize(c), { size: 160, quality: 'thumb' }).traces.map(t => t.d);
    const g2 = geometry(normalize(rowCase(row)), { size: 160, quality: 'thumb' }).traces.map(t => t.d);
    assert.deepEqual(g2, g1, c.case);
  }
});

test('bench: traces stay inside the plotting table and agreeing seats share their option\'s ratio', () => {
  const c = fx.cases.find(x => x.status === 'final');
  const g = geometry(normalize(c), { size: 600 });
  for (const t of g.traces) for (const [x, y] of t.pts) { assert.ok(x > 30 && x < 570 && y > 30 && y < 570, `${x},${y}`); }
  assert.equal(RATIOS.length, 6);
  assert.equal(new Set(g.traces.map(t => t.letter)).size, 1);
});

test('bench: overturned and no finding draw no cinnabar; the overturned finding names the one that stands', () => {
  const over = normalize(fx.cases.find(c => c.status === 'overturned'));
  assert.equal(findingLetter(over), null);
  assert.equal(over.finding.standing, 'B');
  assert.equal(over.finding.letter, 'A');
  const none = normalize(fx.cases.find(c => c.status === 'no_finding'));
  assert.equal(findingLetter(none), null);
  assert.match(describeCase(none), /No finding\./);
  assert.equal(normalize(fx.cases.find(c => c.status === 'assigned')).status, 'open');
});

test('bench: the specimen says so in the figure itself', () => {
  const svg = benchSVG(normalize(SPECIMEN), { size: 600, specimen: true });
  assert.match(svg, />SPECIMEN</);
  assert.match(svg, />SAMPLE VALUES, NOT A REAL CASE</);
  assert.match(describeCase({ ...normalize(SPECIMEN), specimen: true }), /^Specimen, sample values\./);
});

/* ------------------------------------------------------------ bytes and maths agree with the program */

test('prompt: the preview is byte for byte the program\'s prompt on 600 random cases', () => {
  const rnd = crypto.createHash('sha256');
  let seed = 7;
  const r = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const pool = ['a', 'Z', ' ', '\n', '\t', '"', '\\', 'é', '·', '中', '\u{1F600}', '<', '>', '{', '}', ':', ' '];
  const str = (n, allowNl = true) => Array.from({ length: Math.floor(r() * n) }, () => pool[Math.floor(r() * pool.length)]).filter(ch => allowNl || (ch !== '\n' && ch !== '\t')).join('');
  for (let i = 0; i < 600; i++) {
    const rec = { question: str(60) || 'q', options: Array.from({ length: 2 + Math.floor(r() * 5) }, () => str(10, false) || 'o'), record: str(200) };
    const key = '11111111111111111111111111111111';
    assert.ok(Buffer.from(promptText(key, rec), 'utf8').equals(programPrompt(key, rec)), JSON.stringify(rec));
  }
  rnd.update('done');
});

test('prompt: the form flags what the program refuses (limits, control characters, the record fence)', () => {
  assert.deepEqual(problems({ question: 'Is it?', options: ['Yes', 'No'], record: 'fine\n\tok' }), []);
  const p = problems({ question: 'x'.repeat(1025), options: ['a\nb', 'x'.repeat(33)], record: 'see >>> here' }).map(x => x[1]).join(' ');
  assert.match(p, /1025 bytes/); assert.match(p, /Option A/); assert.match(p, /Option B is 33 bytes/); assert.match(p, /fence/);
  assert.ok(problems({ question: 'q', options: ['only'], record: '' }).length);
  assert.equal(Buffer.byteLength('Undeterminable from the record'), 30);
});

test('standard: the page\'s threshold is the program\'s tally over the whole bench (FF-05), 3,000 random benches', async () => {
  let seed = 11;
  const r = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 3000; i++) {
    const nSeats = 1 + Math.floor(r() * 9), nOpt = 2 + Math.floor(r() * 4);
    const seats = Array.from({ length: nSeats }, () => ({ weight: 1, option: r() < 0.2 ? 255 : Math.floor(r() * nOpt), grade: 2 }));
    const std = ['balance', 'clear', 'beyond'][Math.floor(r() * 3)];
    const t = tally({ seats, standard: STANDARD[std], min_seats: 0, n_options: nOpt });
    const w = t.weights.slice(0, nOpt);
    const top = Math.max(...w);
    const tie = w.filter(x => x === top).length > 1;
    const page = top > 0 && !tie && top >= need(std, nSeats).n;
    assert.equal(page, t.standard_met, JSON.stringify({ seats, std }));
  }
});

/* ------------------------------------------------------------ card */

test('card: every fixture case and the site card draw; the specimen is marked; no deployment host is printed', () => {
  for (const c of [...fx.cases, null]) {
    const svg = cardSVG(c, { host: 'finding-sol.vercel.app' });
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1200" height="630"/);
    assert.doesNotMatch(svg, /vercel\.app|NaN|undefined/);
    if (!c) assert.match(svg, /SPECIMEN · SAMPLE VALUES, NOT A REAL CASE/);
  }
  assert.match(cardSVG(fx.cases[2], { host: 'findingoffact.example' }), /findingoffact\.example/);
  assert.equal(cleanHost('https://x-y.vercel.app/'), '');
  assert.equal(cleanHost('127.0.0.1:5954'), '');
});

test('card: the question wraps to at most four lines of at most 30 characters', () => {
  const lines = wrap('Does the submission in the record meet all three acceptance criteria of bounty 4112 and every other criterion anyone could ever think of?', 30, 4);
  assert.ok(lines.length <= 4);
  for (const l of lines) assert.ok(l.length <= 30, l);
  assert.match(lines.at(-1), /…$/);
});

test('card: renders to a 1200 x 630 PNG with the shipped fonts only', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { initWasm, Resvg } = require('@resvg/resvg-wasm');
  try { await initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm'))); } catch { /* already */ }
  const fonts = ['plexmono-400.ttf', 'plexmono-500.ttf'].map(f => fs.readFileSync(path.join(ROOT, 'api/_card', f)));
  const png = new Resvg(cardSVG(fx.cases[1], {}), { fitTo: { mode: 'width', value: 1200 }, font: { fontBuffers: fonts, defaultFontFamily: 'IBM Plex Mono', loadSystemFonts: false } }).render();
  assert.equal(png.width, 1200); assert.equal(png.height, 630);
});

/* ------------------------------------------------------------ house rules */

test('header: the X button is hidden while X is empty; SOON has no copy button; a real CA is one line with a copy button', () => {
  const soon = linksHTML({ X: '', CA: 'SOON' });
  assert.doesNotMatch(soon, /class="ico"|btn-copy/);
  assert.match(soon, /SOON/);
  assert.doesNotMatch(linksHTML({ X: '', CA: '' }), /btn-copy/);
  const ca = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
  const live = linksHTML({ X: 'https://x.com/findingoffact', CA: ca });
  assert.match(live, new RegExp(`<code>${ca}</code><button class="btn-copy"`));
  assert.match(live, /class="ico"/);
  assert.match(read('ui/site.css'), /\.ca code \{[^}]*white-space: nowrap/);
  assert.match(read('config.js'), /const X = "";/);
});

test('css: [hidden] always wins, and every tap target is at least 40 px', () => {
  const css = read('ui/site.css');
  assert.match(css, /\[hidden\] \{ display: none !important; \}/);
  const rule = sel => (new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css) || [])[2] || '';
  for (const sel of ['.btn', '.btn-copy', '.nav a', '.filters a', '.foot a', '.brand', '.links .ico', '.ca', '.doc aside a', '.tabs button', '.seg span', '.optrow button', 'input[type="text"], input[type="number"], textarea, select']) {
    const r = rule(sel);
    const m = /min-height: (\d+)px|height: (\d+)px/.exec(r);
    assert.ok(m, `${sel} has no height`);
    assert.ok(Number(m[1] || m[2]) >= 40, `${sel}: ${m[0]}`);
  }
});

test('copy: no em dash, no Cyrillic, no betting or yield words, no clock times in the UI strings and page sources', () => {
  const files = [...fs.readdirSync(path.join(ROOT, 'ui')).filter(f => f.endsWith('.js')).map(f => `ui/${f}`), ...fs.readdirSync(path.join(ROOT, 'site/pages')).map(f => `site/pages/${f}`), ...fs.readdirSync(path.join(ROOT, 'site/docs')).map(f => `site/docs/${f}`)];
  for (const f of files) {
    const s = read(f).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(s, /—/, `${f}: em dash`);
    assert.doesNotMatch(s, /[Ѐ-ӿ]/, `${f}: Cyrillic`);
    assert.doesNotMatch(s, /\b(betting|wager|gamble|jackpot|yield|APY)\b/i, `${f}: betting or yield word`);
    assert.doesNotMatch(s, /\b\d{1,2}:\d{2}\s?(am|pm|UTC)\b/i, `${f}: clock time`);
    assert.doesNotMatch(s, /\b(wind[- ]down|shut ?down|sunset)\b/i, `${f}: closing`);
  }
});

test('domains: no hard-coded site domain; absolute links only to fonts and the public repository', () => {
  const files = [...fs.readdirSync(path.join(ROOT, 'ui')).filter(f => f.endsWith('.js')).map(f => `ui/${f}`), ...fs.readdirSync(path.join(ROOT, 'site/pages')).map(f => `site/pages/${f}`), 'site/layout.mjs', 'api/f.js', 'api/card.js'];
  for (const f of files) {
    for (const m of read(f).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      assert.ok(/^(fonts\.googleapis\.com|fonts\.gstatic\.com|github\.com|www\.w3\.org|127\.0\.0\.1|x\.com)$/.test(m[1]), `${f}: ${m[0]}`);
    }
  }
  assert.match(read('config.js'), /const DOMAIN = "";/);
  assert.match(read('site/build.mjs'), /VERCEL_PROJECT_PRODUCTION_URL/);
});

test('format: one-line model strings, grade labels, finality never prints a clock', () => {
  assert.equal(oneLine('meta-llama/llama-4-maverick-17b-128e-instruct-fp8', 20), 'meta-llama/llama-4-…');
  assert.equal(oneLine('a\nb', 20), 'a b');
  assert.deepEqual(['A', 'B', 'ATTESTED', 'A+'].map(grade), ['sealed A', 'sealed B', 'attested', 'sealed A+']);
  assert.match(finality({ status: 'provisional', final_after_slot: 1000 }, 100), /^provisional, review window open \(900 slots, about 6 minutes\)$/);
  assert.equal(finality({ status: 'provisional', final_after_slot: 1000 }, 1000), 'final, the review window has passed');
  assert.equal(sol('52000000'), '0.052');
  assert.equal(sol('0'), '0');
});

test('build: the committed pages are current, every internal link resolves, the copy is clean', () => {
  const out = execFileSync(process.execPath, ['site/build.mjs', '--check'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: '' } });
  assert.match(out, /committed files match, links and copy clean/);
});

test('build: /reports pages are build output only: rebuilt from the sources, never tracked, never compared by --check', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'reports.html')) && fs.existsSync(path.join(ROOT, 'reports/audit.html')));
  // a stale or foreign report page on disk does not fail the check, and the next build replaces or removes it
  const stale = path.join(ROOT, 'reports/zz-stale-probe.html');
  const audit = path.join(ROOT, 'reports/audit.html');
  const good = fs.readFileSync(audit, 'utf8');
  fs.writeFileSync(stale, '<p>old</p>'); fs.writeFileSync(audit, '<p>stale</p>');
  try {
    execFileSync(process.execPath, ['site/build.mjs', '--check'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: '' } });
    execFileSync(process.execPath, ['site/build.mjs', '--reports'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: '' } });
    assert.equal(fs.existsSync(stale), false);
    assert.equal(fs.readFileSync(audit, 'utf8'), good);
  } finally { fs.rmSync(stale, { force: true }); }
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    assert.equal(execFileSync('git', ['ls-files', 'reports', 'reports.html'], { cwd: ROOT, encoding: 'utf8' }).trim(), '');
    assert.match(read('.gitignore'), /^\/reports\/\*\.html$/m);
  }
  assert.match(read('vercel.json'), /"buildCommand": "node site\/build\.mjs && /);
});

test('status: before the program is deployed every part is idle in grey: no zero slots, no zero SOL, no program id', () => {
  const empty = { slot: 0, indexed_slot: 0, lag_slots: null, chain_match: null, program: 'spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p', apostille_program: '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym', notaries: [], clerks_by_provider: {}, benches: [] };
  const stats = { slot: 0, review_fund: { balance: null, paid: '0', received: '0' } };
  const html = statusCells(empty, stats, { PROGRAM: '' }).map(c => c[0]).join('|');
  assert.doesNotMatch(html, /alarm|spgDo|3Jxef|\b0\b|SOL|slots/);
  assert.match(html, /idle/);
  assert.equal((html.match(/class="nil"/g) || []).length, 7);
  // running: real values; red only for a real fault
  const live = { slot: 500_000, indexed_slot: 499_990, lag_slots: 10, chain_match: true, program: 'spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p', apostille_program: '3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym', clerks_by_provider: { anthropic: 3 } };
  const ok = statusCells(live, { review_fund: { balance: '1284000000', paid: '0' } }, { PROGRAM: 'spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p' }).map(c => c[0]).join('|');
  assert.doesNotMatch(ok, /alarm|class="nil"/);
  assert.match(ok, /matches chain/); assert.match(ok, /10 slots/); assert.match(ok, /1\.284/); assert.match(ok, /spgDoT/);
  assert.match(statusCells({ ...live, chain_match: false }, null, { PROGRAM: 'x' })[0][0], /alarm/);
  assert.match(statusCells({ ...live, lag_slots: 5000 }, null, { PROGRAM: 'x' })[1][0], /alarm/);
  assert.doesNotMatch(statusCells({ ...live, lag_slots: 5000 }, null, { PROGRAM: '' })[1][0], /alarm/);
});

/* ------------------------------------------------------------ the local server */

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

async function serve(env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['site/serve.mjs', '--fixtures', '--port', String(port)], { cwd: ROOT, env: { ...process.env, FINDING_CARD_FONT_FETCH: '0', FINDING_FIXTURE_STILL: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { child.stdout.on('data', d => /finding site on/.test(d) && res()); child.on('exit', rej); setTimeout(() => rej(new Error('server did not start')), 8000); });
  return { base: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

test('server: every route, the per-case preview, the card PNG, the API seam and the lab', async () => {
  const s = await serve();
  try {
    const routes = ['/', '/docket', '/census', '/clerks', '/state-a-case', '/status', '/developers', '/docs', '/docs/cases', '/docs/sealed-seat', '/docs/review', '/docs/fees', '/docs/threat-model', '/changelog', '/reports', '/lab', '/favicon.svg', '/ui/bench.js', '/config.js'];
    for (const r of routes) assert.equal((await fetch(s.base + r)).status, 200, r);
    assert.equal((await fetch(`${s.base}/no-such-page`)).status, 404);
    const key = fx.cases[2].case;
    const page = await (await fetch(`${s.base}/f/${key}`)).text();
    assert.match(page, new RegExp(`<meta property="og:image" content="[^"]*/api/card\\?case=${key}">`));
    assert.match(page, /<title>Finding/);
    assert.equal((await fetch(`${s.base}/f/not-a-key`)).status, 404);
    const card = await fetch(`${s.base}/api/card?case=${key}`);
    assert.equal(card.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await card.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
    assert.equal((await fetch(`${s.base}/api/card?case=home`)).status, 200);
    // an unknown case still unfurls: the site card, never a broken image
    const unknown = await fetch(`${s.base}/api/card?case=${'1'.repeat(40)}`);
    assert.equal(unknown.status, 200);
    assert.equal(unknown.headers.get('content-type'), 'image/png');
    assert.equal(unknown.headers.get('x-finding-card'), 'site');
    const stats = await (await fetch(`${s.base}/v1/stats`)).json();
    assert.equal(typeof stats.findings.final, 'number');
    const list = await (await fetch(`${s.base}/v1/cases?limit=3`)).json();
    assert.equal(list.cases.length, 3);
    const h = await (await fetch(`${s.base}/lab/health`)).json();
    assert.deepEqual(Object.keys(h.hooks).sort(), Object.keys(HOOKS).sort());
    const t = await fetch(`${s.base}/lab/run/tally?case=nope`, { method: 'POST' });
    assert.equal(t.status, 400);
    const a = await fetch(`${s.base}/lab/run/ask?bench=x`, { method: 'POST' });
    assert.equal(a.status, 400);
  } finally { s.stop(); }
});

test('server: an empty docket is honest: zeros, empty lists, the specimen card', async () => {
  const s = await serve({ FINDING_FIXTURE_EMPTY: '1' });
  try {
    const st = await (await fetch(`${s.base}/v1/stats`)).json();
    assert.equal(st.findings.final, 0);
    assert.equal(st.lamports_to_clerks, '0');
    assert.deepEqual((await (await fetch(`${s.base}/v1/cases`)).json()).cases, []);
    assert.equal((await fetch(`${s.base}/api/card?case=home`)).status, 200);
    const unknown = await fetch(`${s.base}/api/card?case=${'1'.repeat(40)}`);
    assert.equal(unknown.status, 200);
    assert.equal(Buffer.from(await unknown.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  } finally { s.stop(); }
});

test('lab: hooks never receive a provider key', () => {
  const env = cleanEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'y', GITHUB_TOKEN: 'z', FINDING_RPC: 'http://127.0.0.1:32899', SOME_SECRET: 's' });
  assert.deepEqual(Object.keys(env).sort(), ['FINDING_RPC', 'PATH']);
});

/* ------------------------------------------------------------ nothing about closing on a public surface */

test('closing: the report filter drops sections, sentences, clauses and items about closing, and keeps JSON "closing quote"', () => {
  const md = '# Run\n\nAll green (bytes, tally, the state machine with wind-down), from the contract. Next line stays.\n\n## Wind-down drill\n\nsecret steps\n\n### deeper\n\nmore\n\n## Kept\n\n- a, close_config b, c\n- plain\n\n| run | what |\n|---|---|\n| one | x 1, walks ending in a shutdown, y 2 |\n\nThe reply\'s closing quote is checked.\n';
  const { body, changed } = filterClosing(md);
  assert.equal(changed, true);
  assert.equal(mentionsClosing(body), false);
  assert.doesNotMatch(body, /secret steps|deeper|close_config/);
  assert.match(body, /All green \(bytes, tally\), from the contract\. Next line stays\./);
  assert.match(body, /- a, c/);
  assert.match(body, /\| one \| x 1, y 2 \|/);
  assert.match(body, /closing quote is checked/);
  assert.equal(filterClosing('nothing here').changed, false);
});

test('closing: no built page says wind-down, close_config, closing, shutdown or sunset; a filtered report links no source', () => {
  const pages = [];
  const walk = d => { for (const f of fs.readdirSync(path.join(ROOT, d))) { const p = path.join(d, f); if (f.endsWith('.html')) pages.push(p); } };
  walk('.'); for (const d of ['docs', 'reports']) if (fs.existsSync(path.join(ROOT, d))) walk(d);
  assert.ok(pages.length >= 15);
  for (const p of pages) {
    const html = read(p);
    const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'");
    assert.equal(mentionsClosing(text), false, `${p}: ${(/.{0,40}(wind|clos|shut|sunset).{0,40}/i.exec(text) || [''])[0]}`);
    assert.doesNotMatch(html, /close_config|wind[- ]?down/i, p);
  }
  const fuzzSrc = fs.existsSync(path.join(ROOT, 'fuzz/reports/fuzz.md')) ? read('fuzz/reports/fuzz.md') : '';
  if (mentionsClosing(fuzzSrc)) assert.doesNotMatch(read('reports/fuzz.html'), /class="report-src"/);
});

/* ------------------------------------------------------------ the record the program accepts (Record v2, prepare_record) */

test('record: the form accepts exactly what the program\'s encodeRecord accepts, at the limits and on 2,000 random drafts', () => {
  for (const k of ['question', 'label', 'record', 'options_min', 'options_max']) assert.equal(SITE_LIMITS[k], PROGRAM_LIMITS[k], k);
  const ok = d => { try { encodeRecord(d); return true; } catch { return false; } };
  const edge = [
    { question: 'q'.repeat(1024), options: ['a'.repeat(32), 'b'], record: 'r'.repeat(8192) },
    { question: 'q'.repeat(1025), options: ['a', 'b'], record: '' },
    { question: 'q', options: ['a'.repeat(33), 'b'], record: '' },
    { question: 'q', options: ['a', 'b'], record: 'r'.repeat(8193) },
    { question: 'q', options: ['a', 'b'], record: '\u00e9'.repeat(4096) },       // 8,192 B of two-byte characters
    { question: 'q', options: ['a', 'b'], record: '\u00e9'.repeat(4097) },
    { question: 'q', options: ['a', 'b'], record: '"\n'.repeat(4096) },          // every byte escapes
    { question: 'q', options: ['a', 'b'], record: '\u{1F600}'.repeat(2048) },
    { question: 'q', options: ['a'], record: '' },
    { question: 'q', options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], record: '' },
    { question: 'a <<< b', options: ['a', 'b'], record: '' },
    { question: 'q', options: ['a', 'b'], record: 'x\u007fy' },
    { question: 'q\tq', options: ['a', 'b'], record: '' },
  ];
  for (const d of edge) assert.equal(problems(d).length === 0, ok(d), JSON.stringify(d).slice(0, 80));
  let seed = 23;
  const r = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const pool = ['a', 'B', ' ', '\n', '\t', '"', '\\', '\u00e9', '\u4e2d', '\u{1F600}', '<', '>', '\u0001', '\u007f', '\r'];
  const str = n => Array.from({ length: Math.floor(r() * n) }, () => pool[Math.floor(r() * pool.length)]).join('');
  for (let i = 0; i < 2000; i++) {
    const d = { question: r() < 0.5 ? str(12) : 'q' + 'a'.repeat(Math.floor(r() * 1030)), options: Array.from({ length: 1 + Math.floor(r() * 7) }, () => (r() < 0.6 ? 'opt' : str(8))), record: r() < 0.5 ? str(40) : 'r'.repeat(Math.floor(r() * 8200)) };
    assert.equal(problems(d).length === 0, ok(d), JSON.stringify(d).slice(0, 120));
  }
});

test('void seats: only a proven cherry pick is a cheat; a redraw, a faulted notary and a split attested seat are not', () => {
  assert.equal(voidOf('cherry_pick').cheat, true);
  for (const k of ['redraw', 'notary_faulted', 'attested', undefined]) assert.equal(voidOf(k).cheat, false);
  const c = fx.cases.find(x => x.seats.some(s => s.status === 'void'));
  assert.equal(normalize(c).seats.find(s => s.status === 'void').void_reason, 'cherry_pick');
});

test('docs: the pages state the current steps and rules (write, prepare, ask; byte limits; evidence grade; the finding bond)', () => {
  const cases = read('docs/cases.html'), seat = read('docs/sealed-seat.html'), review = read('docs/review.html'), dev = read('developers.html');
  for (const w of ['create_record', 'write_record', 'prepare_record', '1,024', '8,192', '1,500 to 216,000']) assert.ok(cases.includes(w), `cases: ${w}`);
  assert.ok(cases.indexOf('write_record') < cases.indexOf('prepare_record') && cases.indexOf('prepare_record') < cases.lastIndexOf('<code>ask</code>'));
  for (const w of ['take_seat', 'own grade or higher', 'redraw', '10% of its bond', 'FOF-SALT-2']) assert.ok(seat.includes(w), `sealed-seat: ${w}`);
  for (const w of ['finding bond', 'review bench', 'from the finding bond first']) assert.ok(review.includes(w), `review: ${w}`);
  for (const w of ['prepare_record(nonce, max_bytes)', 'review_bench', 'finding verify', '1,500 to 216,000']) assert.ok(dev.includes(w), `developers: ${w}`);
  for (const p of [cases, seat, review, dev, read('clerks.html'), read('index.html')]) assert.doesNotMatch(p, /first 300 slots|300 to 216,000|--verify|finding ask case\.json/);
  // audit2 (program 893ac1b + 5fe084d): draws stored on chain, takes are commitments, per-case callback authority, case parameters
  const clerks = read('clerks.html'), fees = read('docs/fees.html'), threat = read('docs/threat-model.html');
  for (const w of ['Fixed at ask', 'The asker signs it']) assert.ok(cases.includes(w), `cases: ${w}`);
  for (const w of ['redesignate', 'A take is a commitment', '792 slots', 'half to the prover', 'one</strong> call per seat']) assert.ok(seat.includes(w), `sealed-seat: ${w}`);
  assert.ok(review.includes('Half the stake goes to the Review Fund'));
  assert.ok(fees.includes('exit delay') && fees.includes('fixed in the case at ask'));
  const has = (html, w) => html.includes(w) || html.includes(w.replace(/"/g, '&quot;'));
  for (const w of ['stays silent', 'once every 750 slots', '["callback", case]', 'only a wallet']) assert.ok(has(threat, w), `threat: ${w}`);
  for (const w of ['["callback", case]', 'signed by the asker', 'asker PDA']) assert.ok(dev.includes(w), `developers: ${w}`);
  for (const w of ['clerk.mjs crank', 'top-up --amount', 'Taking is a promise', 'must be a wallet']) assert.ok(clerks.includes(w), `clerks: ${w}`);
  assert.doesNotMatch(seat, /nothing to the prover/);
  assert.doesNotMatch(dev, /\["callback"\]</);
});
