#!/usr/bin/env node
// Builds the static Finding of Fact site at the repo root from site/pages (app pages), site/docs (trust points first, the
// threat model and the reference pages), reports, CHANGELOG.md and the shared shell. Deterministic: same inputs, same bytes.
//   node site/build.mjs            write the pages
//   node site/build.mjs --check    build in memory; fail if a committed page differs, an internal link is dead, or the copy
//                                  breaks a house rule (em dash, Cyrillic, clock time, demo labels, betting words, closing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontMatter, render, esc, inline } from './md.mjs';
import { shell } from './layout.mjs';
import { faviconSVG } from '../ui/mark.js';
import { filterClosing, mentionsClosing, CLOSING as CLOSING_RE } from './closing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const CHECK = process.argv.includes('--check');
// /reports is rendered from other parts' files (audit, fuzz), so its pages are build output only: never committed, never compared
// by --check, rebuilt on every deploy. `--reports` writes just those (the tests use it).
const ONLY_REPORTS = process.argv.includes('--reports');
const isReport = p => p === 'reports.html' || p.startsWith('reports/');
const REPO = 'https://github.com/liakh10/finding/blob/main/';
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = p => fs.existsSync(path.join(ROOT, p));

const cfgText = exists('config.js') ? read('config.js') : '';
const cfg = k => (new RegExp(`const ${k}\\s*=\\s*["']([^"']*)["']`).exec(cfgText) || [])[1] || '';
const domain = cfg('DOMAIN').replace(/^https?:\/\//, '').replace(/\/$/, '');
// no domain yet: absolute preview links use the production host Vercel gives the build; locally they stay relative
const vercelHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
const originHost = domain || vercelHost;
const site = { origin: originHost ? `https://${originHost}` : '', domain, x: cfg('X'), program: cfg('PROGRAM') };

if (process.argv.includes('--print-origin')) { console.log(`origin ${site.origin}`); process.exit(0); }
const outputs = new Map();
const emit = (p, s) => outputs.set(p, s);
const pages = new Set(['/', '/v1/openapi.json', '/llms.txt']);   // served by other parts
const route = p => { pages.add(p); };

const subst = s => s
  .replaceAll('{{DOMAIN}}', site.domain)
  .replaceAll('{{ORIGIN}}', site.origin)
  .replaceAll('{{PROGRAM}}', site.program || 'FINDING_PROGRAM_ID');

/* ------------------------------------------------------------------ app pages */
const PAGE_OUT = { home: 'index.html', '404': '404.html' };
for (const f of fs.readdirSync(path.join(here, 'pages')).filter(f => f.endsWith('.html')).sort()) {
  const src = fs.readFileSync(path.join(here, 'pages', f), 'utf8');
  const m = /^<!--\s*page\s*(\{[\s\S]*?\})\s*-->\n?/.exec(src);
  const meta = m ? JSON.parse(m[1]) : {};
  const body = subst(m ? src.slice(m[0].length) : src);
  const slug = f.replace(/\.html$/, '');
  const out = PAGE_OUT[slug] || `${slug}.html`;
  route(slug === 'home' ? '/' : `/${slug}`);
  emit(out, shell({ ...meta, body, canonical: meta.canonical || (slug === 'home' ? '/' : `/${slug}`) }, site));
}

/* ------------------------------------------------------------------ docs */
const DOC_DIR = path.join(here, 'docs');
const docs = fs.readdirSync(DOC_DIR).filter(f => f.endsWith('.md')).map(f => {
  const { meta, body } = frontMatter(fs.readFileSync(path.join(DOC_DIR, f), 'utf8'));
  const slug = f.replace(/\.md$/, '');
  return { slug, meta, body, order: Number(meta.order ?? 99), title: meta.title || slug };
}).sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
const docHref = slug => (slug === 'index' ? '/docs' : `/docs/${slug}`);

function linker(fromDir) {
  return href => {
    if (/^(https?:|mailto:|#|\/)/.test(href)) return href;
    const [p, hash = ''] = href.split('#');
    const h = hash ? `#${hash}` : '';
    const norm = path.posix.normalize(path.posix.join(fromDir, p));
    const base = norm.replace(/\.md$/, '');
    if (norm.startsWith('site/docs/')) return docHref(base.slice('site/docs/'.length)) + h;
    if (/^reports\/[\w.-]+$/.test(base)) return `/reports/${base.slice(8)}${h}`;
    if (norm === 'CHANGELOG.md') return `/changelog${h}`;
    return REPO + norm + h;
  };
}

function docAside(current, outline) {
  const list = docs.map(d => `<a href="${docHref(d.slug)}"${d.slug === current ? ' aria-current="page"' : ''}>${esc(d.title)}</a>`).join('');
  const sub = outline.filter(o => o.depth === 2).map(o => `<a href="#${o.id}">${esc(o.text)}</a>`).join('');
  return `<aside><span class="k">Docs</span>${list}${sub ? `<span class="k">On this page</span>${sub}` : ''}</aside>`;
}

for (const d of docs) {
  const r = render(subst(d.body), { link: linker('site/docs'), origin: site.origin });
  const html = r.html.replace(/<ol>(\s*<li><strong>)/, '<ol class="trust-list">$1');
  const url = docHref(d.slug);
  route(url);
  emit(d.slug === 'index' ? 'docs.html' : `docs/${d.slug}.html`, shell({
    nav: 'docs', title: d.slug === 'index' ? 'Docs' : d.title, canonical: url, description: d.meta.description,
    body: `<div class="doc">${docAside(d.slug, r.outline)}<article class="prose">${html}</article></div>`,
  }, site));
}

/* ------------------------------------------------------------------ changelog and reports */
{
  const src = filterClosing(exists('CHANGELOG.md') ? read('CHANGELOG.md') : '# Changelog\n\nNothing yet.\n').body;
  const r = render(src, { link: linker(''), origin: site.origin });
  route('/changelog');
  emit('changelog.html', shell({ nav: '', title: 'Changelog', canonical: '/changelog', body: `<div class="doc">${docAside('', [])}<article class="prose">${r.html}</article></div>` }, site));
}
{
  // /reports: rendered from the repo at build time (lead's decision 2026-12-02), each page links its source on GitHub.
  //   audit/findings.json      → /reports/audit   every AP-NN finding with its severity and status, Low and open ones included
  //   fuzz/reports/*.md        → /reports/<name>  the fuzz runs
  //   <part>/reports/*.md, reports/*.md          part test reports, when a part publishes one
  // Ranges like S1–S3 print with a hyphen (house rule: no long dashes in site copy); the source files are not touched.
  const dashFix = t => String(t).replace(/(\w)\s?[–—]\s?(\w)/g, '$1-$2');
  const items = [];
  const SRC = p => `${REPO}${p}`;
  const srcLine = p => `<p class="report-src">Source: <a href="${SRC(p)}" rel="noopener" target="_blank">${esc(p)}</a> in the public repository. This page is rebuilt from it on every deploy.</p>`;

  if (exists('audit/findings.json')) {
    const reg = JSON.parse(read('audit/findings.json'));
    // an audit item about closing the project is not published (house rule); with one held back the page does not link the file
    const ALL = reg.findings || [];
    const F = ALL.filter(f => !mentionsClosing(JSON.stringify(f)));
    const auditFiltered = F.length !== ALL.length;
    const SEV = ['Critical', 'High', 'Medium', 'Low', 'Info'];
    const STATUS = {
      open: 'not fixed yet',
      fixed: 'the owning part shipped a fix; the audit has not re-run its test yet',
      verified: 'fixed, and the audit\'s own test confirms it',
      accepted: 'a known limit, kept on purpose and documented',
    };
    const il = t => inline(dashFix(t ?? ''), { link: linker('audit'), origin: site.origin });
    // the audit file's fields are strings or lists; both render
    const list = v => (Array.isArray(v) ? v : v ? [v] : []);
    const owners = f => list(f.owner).join(', ');
    const count = (k, v) => F.filter(f => f[k] === v).length;
    const sevLine = SEV.filter(v => count('severity', v)).map(v => `${count('severity', v)} ${v}`).join(', ');
    // the audit's own summary line wins when it has one
    const stLine = Object.keys(STATUS).filter(v => count('status', v)).map(v => `${count('status', v)} ${v}`).join(', ');
    const aid = id => id.toLowerCase();
    const rows = F.map(f => `<tr data-sev="${esc(f.severity.toLowerCase())}" data-st="${esc(f.status)}"><td class="fid"><a href="#${aid(f.id)}">${esc(f.id)}</a></td><td class="fsev">${esc(f.severity)}</td><td class="fst">${esc(f.status)}</td><td class="frd">r${esc(f.round ?? reg.round)}</td><td class="ftitle">${il(f.title)}</td><td class="fown">${esc(owners(f))}</td></tr>`).join('');
    const full = F.map(f => {
      const prog = f.progress && typeof f.progress === 'object' ? Object.entries(f.progress) : [];
      return `<details class="finding" id="${aid(f.id)}"><summary><b>${esc(f.id)}</b><span class="fs" data-sev="${esc(f.severity.toLowerCase())}">${esc(f.severity)}</span><span class="fst">${esc(f.status)}</span><span class="ft">${il(f.title)}</span></summary>`
        + `<dl><dt>Where</dt><dd>${il(f.where || '')}</dd><dt>Owner</dt><dd>${esc(owners(f))}</dd><dt>Round</dt><dd>${esc(f.round ?? reg.round)}</dd></dl>`
        + `<h4>Problem</h4><p>${il(f.problem || f.issue || '')}</p><h4>Fix</h4><p>${il(f.fix || '')}</p>`
        + (prog.length ? `<h4>Progress by part</h4><ul>${prog.map(([k, v]) => `<li><b>${esc(k)}</b>: ${il(v)}</li>`).join('')}</ul>` : '')
        + `<h4>Proof</h4><ul>${list(f.proof).map(p => `<li>${il(p)}</li>`).join('')}</ul>`
        + (list(f.history).length ? `<h4>History</h4><ul class="hist">${list(f.history).map(h => `<li>${il(h)}</li>`).join('')}</ul>` : '')
        + '</details>';
    }).join('');
    const scaleText = typeof reg.severity === "string" ? `<p>${il(reg.severity)}</p>` : "";
    const scale = reg.severity_scale ? `<div class="table"><table><thead><tr><th>Severity</th><th>Means</th></tr></thead><tbody>${Object.entries(reg.severity_scale).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${il(v)}</td></tr>`).join('')}</tbody></table></div>` : '';
    const statusTable = `<div class="table"><table><thead><tr><th>Status</th><th>Means</th></tr></thead><tbody>${Object.entries(STATUS).map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></div>`;
    const summary = `${F.length} audit items over ${Number(reg.round) + 1} rounds: ${sevLine}; ${stLine}`;
    const body = `<h1 id="audit-findings">Audit findings</h1>`
      + `<p>Every item the audit has raised against the program, the clerk, the templates, the indexer, the SDK and the examples, with its severity, the parts that own the fix and the test that proves it. Low and open ones included. Round ${esc(reg.round)}.</p>`
      + `<p class="report-sum">${esc(summary)}</p>${auditFiltered ? '' : srcLine('audit/findings.json')}`
      + `<h2 id="findings">Findings</h2><div class="table"><table class="findings"><thead><tr><th>Id</th><th>Severity</th><th>Status</th><th>Round</th><th>Finding</th><th>Owner</th></tr></thead><tbody>${rows}</tbody></table></div>`
      + `<h2 id="scale">Severity and status</h2>${scaleText}${scale}${statusTable}`
      + `<h2 id="in-full">Every finding in full</h2>${full}`;
    route('/reports/audit');
    emit('reports/audit.html', shell({ nav: '', title: 'Audit', canonical: '/reports/audit', description: `Finding of Fact audit: ${summary}.`, body: `<div class="doc">${docAside('', [{ depth: 2, id: 'findings', text: 'Findings' }, { depth: 2, id: 'scale', text: 'Severity and status' }, { depth: 2, id: 'in-full', text: 'Every finding in full' }])}<article class="prose report">${body}</article></div>` }, site));
    items.push({ slug: 'audit', title: 'Audit findings', summary });
  }

  const mdSources = [];
  const PARTS = ['fuzz', 'program', 'clerk', 'templates', 'indexer', 'watch', 'sdk', 'cli', 'mcp', 'audit'];
  for (const part of PARTS) {
    const dir = `${part}/reports`;
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith('.md')).sort()) mdSources.push({ dir, f, slug: part === 'fuzz' ? f.replace(/\.md$/, '') : `${part}-${f.replace(/\.md$/, '')}` });
  }
  if (exists('reports')) for (const f of fs.readdirSync(path.join(ROOT, 'reports')).filter(f => f.endsWith('.md')).sort()) mdSources.push({ dir: 'reports', f, slug: f.replace(/\.md$/, '') });
  for (const { dir, f, slug } of mdSources) {
    const src = frontMatter(read(`${dir}/${f}`));
    // house rule: sections, sentences and clauses about closing the project are not published; a filtered page links no source
    const { body, changed } = filterClosing(src.body);
    const meta = Object.fromEntries(Object.entries(src.meta).filter(([, v]) => !mentionsClosing(v)));
    const r = render(dashFix(body), { link: linker(dir), origin: site.origin });
    route(`/reports/${slug}`);
    const html = r.html.replace(/(<\/h1>)/, `$1${changed ? '' : srcLine(`${dir}/${f}`)}`);
    emit(`reports/${slug}.html`, shell({ nav: '', canonical: `/reports/${slug}`, title: meta.title || r.title || slug, description: meta.summary || `${r.title || slug}: Finding of Fact report.`, body: `<div class="doc">${docAside('', r.outline)}<article class="prose report">${html}</article></div>` }, site));
    items.push({ slug, title: meta.title || r.title || slug, summary: meta.summary || '' });
  }
  const list = items.length
    ? `<ul class="report-list">${items.map(i => `<li><a href="/reports/${i.slug}">${esc(i.title)}</a>${i.summary ? `<span>${esc(i.summary)}</span>` : ''}</li>`).join('')}</ul>`
    : '<p class="mute">The first audit and fuzz reports are published here as they land.</p>';
  route('/reports');
  emit('reports.html', shell({ nav: '', title: 'Reports', canonical: '/reports', description: 'Finding of Fact reports: the audit and the fuzz runs, rendered from the public repository.', body: `<div class="doc">${docAside('', [])}<article class="prose"><h1>Reports</h1><p>The audit and the fuzz runs, rendered from the public repository on every deploy. Every audit item has an id, a severity, a fix owner and a test that proves it.</p>${list}</article></div>` }, site));
}

/* ------------------------------------------------------------------ static assets */
emit('favicon.svg', faviconSVG());

/* ------------------------------------------------------------------ checks */
const problems = [];
const routable = new Set([...pages, '/f', '/lab']);
for (const [file, html] of outputs) {
  if (!file.endsWith('.html')) continue;
  const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
  if (/—/.test(text)) problems.push(`${file}: em dash in copy`);
  if (/[\u0400-\u04FF]/.test(html)) problems.push(`${file}: Cyrillic in shipped page`);
  if (/\b\d{1,2}:\d{2}\s?(am|pm|utc|UTC)\b/i.test(text)) problems.push(`${file}: clock time in copy`);
  if (/\b(sandbox|demo mode|not on chain yet|coming soon|pre-launch)\b/i.test(text)) problems.push(`${file}: banned label`);
  if (/\b(bet|bets|betting|wager|wagers|odds|gamble|gambling|jackpot|yield|apy)\b/i.test(text)) problems.push(`${file}: betting or yield word`);
  if (CLOSING_RE.test(text) || /close_config/i.test(html)) problems.push(`${file}: closing on a public surface`);
  if (/<h[1-3][^>]*>[^<]*\.\s*<\/h[1-3]>/.test(html)) problems.push(`${file}: headline ends with a period`);
  for (const m of html.matchAll(/href="(\/[^"#?]*)/g)) {
    const u = m[1].replace(/\/$/, '') || '/';
    if (u.startsWith('/ui/') || u.startsWith('/api/') || u === '/favicon.svg' || u.startsWith('/f/') || u.startsWith('/v1')) continue;
    if (!routable.has(u)) problems.push(`${file}: dead link ${u}`);
  }
}

let changed = 0;
for (const [p, s] of outputs) {
  if (CHECK && isReport(p)) continue;
  if (ONLY_REPORTS && !isReport(p)) continue;
  const f = path.join(ROOT, p);
  const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  if (cur === s) continue;
  changed++;
  if (CHECK) problems.push(`${p}: differs from the build (run node site/build.mjs)`);
  else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); }
}
// pages are written either way (so a local preview shows the problem); the exit code fails a check or a deploy
if (problems.length) { console.error([...new Set(problems)].join('\n')); process.exit(1); }
// report pages of a source that no longer exists are removed, so a deleted report never lingers in a deploy
if (!CHECK && fs.existsSync(path.join(ROOT, 'reports'))) {
  for (const f of fs.readdirSync(path.join(ROOT, 'reports'))) if (f.endsWith('.html') && !outputs.has(`reports/${f}`)) fs.rmSync(path.join(ROOT, 'reports', f));
}
console.log(CHECK ? `site: ${[...outputs.keys()].filter(p => !isReport(p)).length} committed files match, links and copy clean (reports are built on deploy)` : `site: ${outputs.size} files, ${changed} written`);
