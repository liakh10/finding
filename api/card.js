// GET /api/card?case=<case key> → 1200x630 PNG of that finding (link previews). case=home (or none) → the site card, which draws
// the newest case when there is one and the marked specimen when there is none. ui/card.js draws the SVG; resvg (wasm) rasterises
// it. Reads cases from this deployment's /v1 only (or FINDING_API). Fonts: IBM Plex Mono ships in api/_card (OFL); Hahmlet is
// fetched once per instance from Google Fonts (OFL) and the card falls back to Plex Mono when it cannot be fetched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { cardSVG } from '../ui/card.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const require = createRequire(import.meta.url);
let ready = null, fonts = null;

async function init() {
  const { initWasm } = require('@resvg/resvg-wasm');
  await initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
}

async function loadFonts() {
  const list = ['plexmono-400.ttf', 'plexmono-500.ttf'].map(f => fs.readFileSync(path.join(here, '_card', f)));
  if (process.env.FINDING_CARD_FONT_FETCH !== '0') {
    try {
      const css = await (await fetch('https://fonts.googleapis.com/css2?family=Hahmlet:wght@300;400;700', { headers: { 'user-agent': 'finding-card' }, signal: AbortSignal.timeout(4000) })).text();
      for (const u of [...css.matchAll(/url\((https:[^)]+\.ttf)\)/g)].map(m => m[1])) {
        const r = await fetch(u, { signal: AbortSignal.timeout(4000) });
        if (r.ok) list.push(Buffer.from(await r.arrayBuffer()));
      }
    } catch { /* Plex Mono only */ }
  }
  return list;
}

function base(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return (process.env.FINDING_API || `${proto}://${host}`).replace(/\/$/, '');
}

async function getJSON(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } });
    if (r.status === 404) return { __missing: true };
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

function domain(req) {
  let d = '';
  try { d = (/const DOMAIN\s*=\s*"([^"]*)"/.exec(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8')) || [])[1] || ''; } catch { /* none */ }
  return d || process.env.VERCEL_PROJECT_PRODUCTION_URL || String(req.headers['x-forwarded-host'] || req.headers.host || '');
}

export default async function handler(req, res) {
  const key = String(req.query?.case || 'home').slice(0, 64);
  if (key !== 'home' && key !== 'specimen' && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) { res.statusCode = 400; return res.end('bad case key'); }
  ready ||= init();
  fonts ||= loadFonts();
  await ready;
  let view = null, generic = key === 'home';
  if (key !== 'home' && key !== 'specimen') {
    view = await getJSON(`${base(req)}/v1/cases/${encodeURIComponent(key)}`);
    // an unknown case (or an API that is not answering) still unfurls: the site card, never a broken image
    if (!view || view.__missing) { view = null; generic = true; }
  }
  if (generic) {
    const list = await getJSON(`${base(req)}/v1/cases?limit=1`);
    const top = (list?.cases || list?.items || [])[0];
    if (top) { const c = await getJSON(`${base(req)}/v1/cases/${encodeURIComponent(top.case)}`); if (c && !c.__missing) view = c; }
  }
  const svg = cardSVG(view, { host: domain(req), specimen: !view });
  const { Resvg } = require('@resvg/resvg-wasm');
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 }, font: { fontBuffers: await fonts, defaultFontFamily: 'IBM Plex Mono', loadSystemFonts: false } });
  res.statusCode = 200;
  res.setHeader('content-type', 'image/png');
  const settled = !generic && view && ['final', 'overturned', 'no_finding'].includes(view.finding?.status);
  if (generic && key !== 'home') res.setHeader('x-finding-card', 'site');
  res.setHeader('cache-control', settled ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=30, s-maxage=60');
  res.end(Buffer.from(r.render().asPng()));
}
