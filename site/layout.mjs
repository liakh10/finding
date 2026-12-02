// The one page shell (head, header, footer) every Finding of Fact page is built with. Pages are static HTML; live parts load
// as ES modules from /ui and read /v1/* only. Copy rules: English, no em dashes, no clock times, no betting words; a finding
// is "what these models answered on this record"; sealed B and attested are labelled wherever they appear.
import { esc } from './md.mjs';
import { markSVG } from '../ui/mark.js';

export const NAV = [
  ['docket', '/docket', 'Docket'],
  ['census', '/census', 'Census'],
  ['clerks', '/clerks', 'Clerks'],
  ['state', '/state-a-case', 'State a case'],
  ['docs', '/docs', 'Docs'],
  ['developers', '/developers', 'Developers'],
];

const FOOT = [
  ['Watch', [['/docket', 'The docket'], ['/census', 'Bench census'], ['/clerks', 'Clerks'], ['/status', 'Status']]],
  ['Trust', [['/docs', 'Trust points'], ['/docs/threat-model', 'Threat model'], ['/docs/sealed-seat', 'A sealed seat, byte by byte'], ['/docs/review', 'Review and the Full Court']]],
  ['Build', [['/developers', 'Developers'], ['/developers#ask-by-cpi', 'Ask by CPI'], ['/developers#read-the-finding', 'Read the Finding'], ['/developers#mcp', 'MCP server']]],
  ['Record', [['/state-a-case', 'State a case'], ['/changelog', 'Changelog'], ['/reports', 'Reports'], ['/docs/fees', 'Fees and refunds']]],
];

/**
 * page: { title, description, nav, body, scripts: [module urls], bodyClass, canonical, og, ogTitle, noindex, head, main }
 * site: { origin, x }
 */
export function shell(page, site) {
  const title = page.title ? `${page.title} · Finding of Fact` : 'Finding of Fact';
  const desc = page.description || 'Any Solana program asks a bench of named AI models one question. The chain checks every sealed answer word for word and writes the finding any program reads.';
  const url = site.origin + (page.canonical || '/');
  const og = page.og || `${site.origin}/api/card?case=home`;
  const nav = NAV.map(([id, href, label]) => `<a href="${href}"${page.nav === id ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const scripts = (page.scripts || []).map(s => `<script type="module" src="${s}"></script>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta name="theme-color" content="#10161a">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hahmlet:wght@300;700&family=Readex+Pro:wght@300;400;600&display=swap">
<link rel="preload" href="/ui/fonts/plexmono-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/ui/tokens.css">
<link rel="stylesheet" href="/ui/site.css">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Finding of Fact">
<meta property="og:title" content="${esc(page.ogTitle || title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(og)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(og)}">
${page.noindex ? '<meta name="robots" content="noindex">\n' : ''}${page.head || ''}
<script src="/config.js"></script>
<script type="module" src="/ui/app.js"></script>
${scripts}
</head>
<body class="${esc(page.bodyClass || '')}" data-page="${esc(page.nav || '')}">
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <a class="brand" href="/" aria-label="Finding of Fact, home">${markSVG({ size: 26 })}<span>Finding of Fact</span></a>
  <nav class="nav" aria-label="Main">${nav}</nav>
  <div class="links" data-links></div>
  <button class="menu" type="button" aria-label="Menu" aria-expanded="false" data-menu><span></span><span></span></button>
</header>
<main id="main" class="${esc(page.main || '')}">
${page.body}
</main>
<footer class="foot">
  <div class="foot-grid">
${FOOT.map(([h, links]) => `    <div><h2>${h}</h2>${links.map(([href, label]) => `<a href="${href}">${label}</a>`).join('')}</div>`).join('\n')}
  </div>
  <p class="foot-line"><span>${markSVG({ size: 18 })}</span>A finding is what these named models answered on this record, checked word for word on chain. It is not legal, financial or medical advice. Sealed B and attested seats are labelled on every page.</p>
</footer>
</body>
</html>
`;
}
