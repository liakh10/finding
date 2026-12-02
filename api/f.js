// /f/:case (vercel.json rewrite → /api/f?case=:case): the static finding page with per-case link preview tags, so a finding
// link posted anywhere unfurls as its own card (/api/card?case=). The page itself reads the case from /v1 in the browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let page = null;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function handler(req, res) {
  page ||= fs.readFileSync(path.join(ROOT, 'f.html'), 'utf8');
  const key = String(req.query?.case || '').slice(0, 64);
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) {
    res.statusCode = 404;
    return res.end(page);
  }
  const canon = /<link rel="canonical" href="([^"]*)\/f">/.exec(page);
  // a configured domain (or the Vercel production host) is baked into the page at build; without one, previews point at
  // the host that served this request
  const origin = canon && canon[1] ? canon[1] : `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host'] || req.headers.host || ''}`;
  const url = `${origin}/f/${encodeURIComponent(key)}`;
  const card = `${origin}/api/card?case=${encodeURIComponent(key)}`;
  const title = `Finding of Fact, case ${key.slice(0, 4)}…${key.slice(-4)}`;
  const html = page
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(url)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${esc(url)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title)}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${esc(card)}">`)
    .replace(/<meta name="twitter:image" content="[^"]*">/, `<meta name="twitter:image" content="${esc(card)}">`);
  res.statusCode = 200;
  res.setHeader('cache-control', 'public, max-age=60, s-maxage=300');
  res.end(html);
}
