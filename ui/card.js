// The link-preview card (1200 x 630) of a finding, and of the site when there is no case: the bench figure on the left, the
// case on the right. Pure SVG string (rasterised by api/card.js with resvg). Hahmlet when the function could load it, IBM Plex
// Mono always. The host printed is the configured domain only: a *.vercel.app address is never printed.
import { normalize, benchSVG, findingLetter } from './bench.js';
import { esc, short, standard, grade, letterIndex, LETTERS } from './fmt.js';
import { markPath } from './mark.js';
import { SPECIMEN } from './specimen.js';

const C = { ground: '#10161a', ground2: '#141c21', bone: '#ece6d8', bone2: '#c9c3b6', mute: '#7f8b8f', rule: '#2a343a', grid: '#1a2328', cin: '#e0452c' };
const MONO = 'IBM Plex Mono';
const DISPLAY = 'Hahmlet, IBM Plex Mono';

/** greedy wrap by an average glyph width; the last line ends with an ellipsis when the text does not fit */
export function wrap(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length > maxLines) lines.length = maxLines;
  const used = lines.join(' ').length;
  if (used < words.join(' ').length - 1) {
    const last = lines[maxLines - 1] || lines[lines.length - 1] || '';
    lines[lines.length - 1] = `${last.slice(0, Math.max(0, maxChars - 1)).replace(/\s+\S*$/, '')}…`;
  }
  return lines;
}

export function cleanHost(h) {
  const s = String(h || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return /\.vercel\.app$/i.test(s) || /^(localhost|127\.)/.test(s) ? '' : s;
}

/** view: /v1/cases/:case, or null for the site card; opts: { host, specimen } */
export function cardSVG(view, opts = {}) {
  const specimen = !view || opts.specimen || view.specimen;
  const n = normalize(view || SPECIMEN);
  if (specimen) n.specimen = true;
  const host = cleanHost(opts.host);
  const fig = benchSVG(n, { size: 560, inline: true, colors: { ground: C.ground, bone: C.bone, mute: C.mute, grid: C.grid, cin: C.cin }, specimen: n.specimen, traceOpacity: 0.36 })
    .replace('<svg ', '<svg x="34" y="35" width="560" height="560" ');
  const X = 650, W = 1200 - X - 56;
  const parts = [];
  parts.push(`<rect width="1200" height="630" fill="${C.ground}"/>`);
  parts.push(`<path d="${markPath(28, 3)}" transform="translate(${X} 46)" fill="none" stroke="${C.cin}" stroke-width="2" stroke-linejoin="round"/>`);
  parts.push(`<text x="${X + 40}" y="66" font-family="${MONO}" font-size="15" font-weight="500" letter-spacing="4.2" fill="${C.bone}">FINDING OF FACT</text>`);
  const caseLine = n.specimen ? 'SPECIMEN · SAMPLE VALUES, NOT A REAL CASE' : `CASE ${short(n.key, 4, 4)} · ${String(n.bench?.name || '').toUpperCase()}`;
  parts.push(`<text x="${X}" y="122" font-family="${MONO}" font-size="13" letter-spacing="2" fill="${n.specimen ? C.cin : C.mute}">${esc(caseLine)}</text>`);
  const q = wrap(n.question, 30, 4);
  q.forEach((l, i) => parts.push(`<text x="${X}" y="${172 + i * 40}" font-family="${DISPLAY}" font-size="32" font-weight="300" fill="${C.bone}">${esc(l)}</text>`));
  const y0 = 172 + q.length * 40 + 24;
  parts.push(`<line x1="${X}" y1="${y0}" x2="${X + W}" y2="${y0}" stroke="${C.rule}" stroke-width="1"/>`);
  const f = n.finding;
  const over = f?.status === 'overturned';
  const fl = over ? f.standing : findingLetter(n);
  const answered = n.seats.filter(s => s.letter).length;
  let big, lab, val;
  if (fl) {
    big = fl;
    lab = over ? `OVERTURNED ON REVIEW · FULL COURT FOUND ${fl}` : `FOUND BY ${n.seats.filter(s => s.letter === fl).length} OF ${n.seats.length} SEATS · ${grade(f.grade).toUpperCase()}`;
    val = n.options[letterIndex(fl)] || '';
  } else if (f?.status === 'no_finding') {
    big = '∅'; lab = `NO FINDING, ${answered} OF ${n.seats.length} SEATS`; val = `The bench did not meet the standard.`;
  } else {
    big = `${answered}/${n.seats.length}`; lab = 'SEATS ANSWERING'; val = 'The finding inks itself when the tally lands.';
  }
  const bigSize = big.length > 1 ? 64 : 112;
  const by = y0 + 30 + (big.length > 1 ? 56 : 92);
  parts.push(`<text x="${X - 4}" y="${by}" font-family="${DISPLAY}" font-size="${bigSize}" font-weight="700" fill="${fl ? C.cin : C.mute}">${esc(big)}</text>`);
  const lx = X + (big.length > 1 ? 150 : 118);
  wrap(lab, 34, 2).forEach((l, i) => parts.push(`<text x="${lx}" y="${by - 46 + i * 19}" font-family="${MONO}" font-size="12.5" letter-spacing="1.6" fill="${C.mute}">${esc(l)}</text>`));
  wrap(val, 30, 1).forEach(l => parts.push(`<text x="${lx}" y="${by - 2}" font-family="${DISPLAY}" font-size="22" fill="${C.bone}">${esc(l)}</text>`));
  const std = `${standard(n.standard).name}${f?.status && !n.specimen ? ` · ${f.status === 'no_finding' ? 'no finding' : f.status}` : ''}`;
  parts.push(`<text x="${X}" y="${578}" font-family="${MONO}" font-size="13" letter-spacing="1" fill="${C.mute}">${esc(std)}</text>`);
  parts.push(`<text x="${X}" y="${600}" font-family="${MONO}" font-size="13" fill="${C.bone2}">${esc(host || 'The chain checks every word.')}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">${parts.join('')}${fig}</svg>`;
}

export { SPECIMEN, LETTERS };
