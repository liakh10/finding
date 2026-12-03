// The bench figure (S1, STYLE.md): every seat of a case is one damped pendulum trace drawn in a bone hairline; seats that
// answered the same option braid into one figure; the finding inks itself on top as one closed cinnabar figure. Everything is
// computed from the case data, never a raster: option k draws the figure of ratio RATIOS[k]; a seat's detune and phase are
// seeded from case:seat:option, so the same case draws the same figure on every surface.
// Pure functions, no DOM: used by the pages (ui/benchview.js mounts it), the OG card (ui/card.js) and the tests.
import { LETTERS, letter, letterIndex, esc, standard, grade as gradeLabel } from './fmt.js';

export const RATIOS = [[2, 3], [3, 4], [3, 5], [1, 2], [4, 5], [2, 5]];
const DRAWN = new Set(['sealed', 'attested']);

/* ------------------------------------------------------------------ data */

/** /v1/cases/:case (CONTRACT §11) → the few fields the figure and its labels need. null stays null. */
export function normalize(v) {
  if (!v || v.__missing) return null;
  const c = v.case && typeof v.case === 'object' ? { ...v.case, ...v } : v;
  const key = typeof c.case === 'string' ? c.case : c.key || c.pubkey || '';
  const options = (c.options || []).map(o => (typeof o === 'string' ? o : o?.label || ''));
  const seats = (c.seats || []).map((s, i) => {
    const l = letter(s.option);
    const status = String(s.status || (l ? 'sealed' : 'waiting')).toLowerCase();
    return {
      index: Number.isInteger(s.index) ? s.index : i,
      provider: String(s.provider || ''),
      model: String(s.model || s.template?.model || ''),
      status,
      letter: DRAWN.has(status) ? l : null,
      grade: String(s.grade ?? '').toUpperCase() || null,
      receipt: s.receipt || null,
      reasons: s.reasons ?? null,
      clerk: s.clerk || null,
      weight: Number(s.weight || 1),
      court: !!s.court,
      void_reason: s.void_reason || null,
    };
  });
  const f = c.finding || null;
  // an overturned finding: the API's `option` is the Full Court's (the one that stands), `original_option` the bench's
  const over = f && String(f.status || '').toLowerCase() === 'overturned';
  const standing = over ? (f.original_option ? letter(f.option) : letter(typeof f.overturned_by === 'string' ? f.overturned_by : f.overturned_by?.option)) : null;
  const benchLetter = over ? (f.original_option ? letter(f.original_option) : letter(f.option)) : null;
  const finding = f ? {
    letter: over ? benchLetter : letter(f.option),
    standing: over ? standing : letter(f.option),
    label: f.label || (letter(f.option) ? options[letterIndex(letter(f.option))] : null) || null,
    status: String(f.status || '').toLowerCase(),
    votes: f.votes || f.weights || null,
    grade: f.lowest_grade ? String(f.lowest_grade).toUpperCase() : null,
    final_after_slot: f.final_after_slot ?? null,
    provisional_slot: f.provisional_slot ?? null,
    overturned_by: standing,
    review_pending: !!f.review_pending,
  } : null;
  return {
    __n: true,
    key,
    question: String(c.question || ''),
    options,
    standard: String(c.standard || ''),
    bench: c.bench && typeof c.bench === 'object' ? c.bench : { name: c.bench_name || (c.bench_id !== undefined && c.bench_id !== null ? `Bench ${c.bench_id}` : ''), mode: c.mode || '' },
    asker: c.asker || null,
    status: (st => (st === 'asked' || st === 'assigned' ? 'open' : st))(String(c.status || (finding ? finding.status : 'open')).toLowerCase()),
    seats,
    finding,
    review: c.review || null,
    record: c.record ?? null,
    ask_slot: c.ask_slot ?? null,
    answer_end_slot: c.answer_end_slot ?? c.windows?.answer_end_slot ?? null,
    cites: c.cites ?? null,
    specimen: !!c.specimen,
  };
}

/** the finding letter drawn in cinnabar, or null (open, split or no finding) */
export function findingLetter(n) {
  if (!n?.finding) return null;
  if (n.finding.status === 'no_finding') return null;
  // an overturned bench draws no cinnabar: the finding that stands is the Full Court's, drawn on its own figure
  if (n.finding.status === 'overturned') return null;
  return n.finding.letter;
}

/* ------------------------------------------------------------------ deterministic seeds */

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a seat's seed: case, seat and the option it stated. Docket rows and the finding page carry these, so a case draws the same
    figure on every surface (the thumbnail, the page, the card) */
export function seatSeed(n, s) {
  return `${n.key}:${s.court ? 'c' : ''}${s.index}:${s.letter || ''}`;
}

/** pendulum parameters of one seat trace */
export function seatParams(seed, k) {
  const r = rng(fnv(seed));
  const [f1, f2] = RATIOS[Math.max(0, Math.min(5, k))];
  const ph = (r() - 0.5) * 0.18;
  const det = (r() - 0.5) * 0.0040;
  const d = 0.0050 + r() * 0.0010;
  return { f1, f2, det, ph, d1: d, d2: d * 1.48, d3: d * 1.03, d4: d * 1.40 };
}

const QUALITY = {
  full: { n: 6400, dt: 0.026 },
  small: { n: 3800, dt: 0.044 },
  thumb: { n: 1000, dt: 0.08 },
};

const r1 = v => Math.round(v * 10) / 10;

/** points of one damped trace inside a square of side `size` */
export function tracePoints(P, size, quality = 'full') {
  const { n, dt } = QUALITY[quality] || QUALITY.full;
  const c = size / 2, a1 = 0.262 * size, a2 = 0.126 * size;
  const k = 240 / (n * dt);   // damping is tuned for t up to 240: every quality decays to the same inner radius
  const pts = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * dt, e = t * k;
    const x = a1 * Math.sin(P.f1 * t + P.ph) * Math.exp(-P.d1 * e) + a2 * Math.sin((P.f2 + P.det) * t + 1.2 + P.ph * 0.5) * Math.exp(-P.d2 * e);
    const y = a1 * Math.sin((P.f2 - P.det * 0.6) * t + 0.6 - P.ph * 0.8) * Math.exp(-P.d3 * e) + a2 * Math.sin(P.f1 * t + 2.1 - P.ph * 0.3) * Math.exp(-P.d4 * e);
    pts[i] = [c + x, c + y];
  }
  return pts;
}

/** the closed figure of option k (no damping): the finding */
export function figurePoints(k, size, steps = 900) {
  const [f1, f2] = RATIOS[Math.max(0, Math.min(5, k))];
  const c = size / 2, a1 = 0.262 * size * 0.6, a2 = 0.126 * size * 0.38;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push([c + a1 * Math.sin(f1 * t + 0.9) + a2 * Math.sin(f2 * t + 1.2), c + a1 * Math.sin(f2 * t + 0.6) + a2 * Math.sin(f1 * t + 2.1)]);
  }
  return pts;
}

const pathOf = pts => {
  let d = '';
  for (let i = 0; i < pts.length; i++) d += (i ? 'L' : 'M') + r1(pts[i][0]) + ' ' + r1(pts[i][1]);
  return d;
};

/** every computed shape of a case at a size: traces (with points, for leader anchors), the finding figure */
export function geometry(n, { size = 600, quality = 'full' } = {}) {
  const traces = [];
  if (n) {
    for (const s of n.seats) {
      if (!s.letter) continue;
      const k = letterIndex(s.letter);
      const P = seatParams(seatSeed(n, s), k);
      const pts = tracePoints(P, size, quality);
      traces.push({ seat: s.index, court: s.court, letter: s.letter, status: s.status, pts, d: pathOf(pts) });
    }
  }
  const fl = findingLetter(n);
  const fig = fl ? { letter: fl, d: pathOf(figurePoints(letterIndex(fl), size, quality === 'thumb' ? 300 : 900)) } : null;
  return { size, traces, fig };
}

/** a point on a trace toward the right edge, near height y (for a label's leader line) */
export function anchor(pts, size, y) {
  const c = size / 2;
  let best = null, score = Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const [px, py] = pts[i];
    if (px < c + size * 0.08) continue;
    const s = Math.abs(py - y) * 1.0 - (px - c) * 0.35;
    if (s < score) { score = s; best = pts[i]; }
  }
  return best || [c, c];
}

/* ------------------------------------------------------------------ SVG */

/** the figure as one square SVG string. opts: size, quality, uid, inline (explicit colours for the card), specimen, grid */
export function benchSVG(n, opts = {}) {
  const size = opts.size || 600;
  const g = opts.geometry || geometry(n, { size, quality: opts.quality || 'full' });
  const col = opts.inline ? (opts.colors || { ground: '#10161a', bone: '#ece6d8', mute: '#7f8b8f', grid: '#1a2328', cin: '#e0452c' }) : null;
  const stroke = (cls, c) => (col ? ` stroke="${c}"` : '') + ` class="${cls}"`;
  const parts = [];
  const step = size / 20;
  if (opts.grid !== false) {
    let gd = '';
    for (let i = 1; i < 20; i++) { const v = r1(i * step); gd += `M${v} 0V${size}M0 ${v}H${size}`; }
    parts.push(`<path d="${gd}" fill="none" stroke-width="1"${stroke('b-grid', col?.grid)}/>`);
    let td = '';
    for (let i = 0; i <= 40; i++) { const x = r1(i * size / 40); td += `M${x} ${size}v${i % 5 ? -4 : -9}`; }
    for (let i = 0; i <= 40; i++) { const y = r1(i * size / 40); td += `M0 ${y}h${i % 5 ? 4 : 9}`; }
    parts.push(`<path d="${td}" fill="none" stroke-width=".8"${stroke('b-tick', col?.mute)}/>`);
  }
  const tw = size >= 400 ? 0.5 : size >= 160 ? 0.45 : 0.4;
  for (const t of g.traces) {
    parts.push(`<path d="${t.d}" fill="none" stroke-width="${tw}" pathLength="1" data-seat="${t.court ? 'c' : ''}${t.seat}" data-letter="${t.letter}"${col ? ` stroke="${col.bone}" stroke-opacity="${opts.traceOpacity ?? 0.34}"` : ''} class="b-trace${t.status === 'attested' ? ' attested' : ''}"/>`);
  }
  if (g.fig) {
    const hw = size >= 400 ? 5.5 : size >= 160 ? 4 : 3;
    const fw = size >= 400 ? 1.6 : size >= 160 ? 1.3 : 1.1;
    parts.push(`<path d="${g.fig.d}" fill="none" stroke-width="${hw}" stroke-opacity=".9" stroke-linejoin="round"${stroke('b-halo', col?.ground)}/>`);
    parts.push(`<path d="${g.fig.d}" fill="none" stroke-width="${fw}" stroke-linejoin="round" pathLength="1" data-letter="${g.fig.letter}"${stroke('b-fig', col?.cin)}/>`);
    parts.push(`<circle cx="${size / 2}" cy="${size / 2}" r="${size >= 160 ? 3.2 : 2}"${col ? ` fill="${col.cin}"` : ''} class="b-centre"/>`);
  }
  if (opts.specimen) {
    const fs = Math.max(9, Math.round(size / 46));
    parts.push(`<text x="${r1(size * 0.035)}" y="${r1(size * 0.035 + fs)}" font-family="Plex Mono, IBM Plex Mono, monospace" font-size="${fs}" letter-spacing="${fs * 0.18}"${col ? ` fill="${col.cin}"` : ''} class="b-spec">SPECIMEN</text>`);
    parts.push(`<text x="${r1(size * 0.035)}" y="${r1(size * 0.035 + fs * 2.4)}" font-family="Plex Mono, IBM Plex Mono, monospace" font-size="${Math.round(fs * 0.8)}" letter-spacing="${fs * 0.12}"${col ? ` fill="${col.mute}"` : ''} class="b-spec-sub">SAMPLE VALUES, NOT A REAL CASE</text>`);
  }
  const label = describe(n);
  return `<svg class="bench-fig" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(label)}"${opts.uid ? ` id="${esc(opts.uid)}"` : ''}><title>${esc(label)}</title>${parts.join('')}</svg>`;
}

/** one sentence a screen reader (and the figure's title) gets */
export function describe(n) {
  if (!n) return 'No case yet: an empty plotting table.';
  const seats = n.seats.filter(s => !s.court);
  const answered = seats.filter(s => s.letter).length;
  const votes = seats.map((s, i) => `seat ${i + 1} ${s.letter || s.status}`).join(', ');
  const fl = findingLetter(n);
  const end = fl ? `Finding ${fl}${n.finding?.label ? ` (${n.finding.label})` : ''}.` : n.finding?.status === 'no_finding' ? 'No finding.' : 'Not tallied yet.';
  return `${n.specimen ? 'Specimen, sample values. ' : ''}Bench of ${seats.length}, ${answered} answered: ${votes}. ${end}`;
}

/** the seat label lines (shared by the HTML labels, the card and the tests); model kept on one line */
export function seatLine(s, n) {
  const opt = s.letter ? `${s.letter}` : '';
  return {
    head: `Seat ${s.index + 1}${s.provider ? ` · ${s.provider}` : ''}`,
    model: s.model,
    option: opt,
    optionLabel: s.letter ? n.options[letterIndex(s.letter)] || '' : '',
    grade: s.letter ? gradeLabel(s.grade) : '',
    status: s.status,
  };
}

export { LETTERS, standard };
