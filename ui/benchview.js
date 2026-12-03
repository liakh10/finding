// Mounts the bench figure in a page: the square figure, the seat labels (HTML, stacked, so they never overlap) and the leader
// lines from each label to a point on its seat's trace. Wide containers put the labels beside the figure; narrow ones (a real
// 375 px phone) put them below it with no leaders. A sealed answer draws its trace once in 900 ms; the finding inks once when
// the tally lands; nothing loops, nothing bobs. prefers-reduced-motion draws at once.
import { normalize, geometry, benchSVG, anchor, seatLine } from './bench.js';
import { esc, oneLine, short, SEAT_STATUS, voidOf } from './fmt.js';

const reduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const cfg = (typeof window !== 'undefined' && window.FINDING) || {};

export function receiptHref(r) {
  const base = String(cfg.APOSTILLE_SITE || '').replace(/\/$/, '');
  return r?.id && base ? `${base}/r/${encodeURIComponent(r.id)}` : null;
}

function seatHTML(s, n) {
  const L = seatLine(s, n);
  const st = s.status;
  let v;
  if (s.letter) v = `<b class="opt">${esc(L.option)}</b><span class="olab">${esc(L.optionLabel)}</span>`;
  else v = `<span class="${st === 'void' && voidOf(s.void_reason).cheat ? 'alarm' : 'mute'}">${esc(st === 'void' ? voidOf(s.void_reason).label : SEAT_STATUS[st] || st)}</span>`;
  let g = '';
  if (s.letter) {
    const href = receiptHref(s.receipt);
    const rid = s.receipt?.id ? `r/${short(s.receipt.id, 4, 4)}` : s.status === 'attested' ? 'two clerks, commit and reveal' : '';
    g = `<span class="gr">${esc(L.grade)}</span>${rid ? ` · ${href ? `<a href="${esc(href)}" rel="noopener">${esc(rid)}</a>` : `<span>${esc(rid)}</span>`}` : ''}`;
  } else if (st === 'void') {
    g = '<span>does not vote, fee returned</span>';
  }
  return `<li class="b-seat" data-i="${esc((s.court ? 'c' : '') + s.index)}" data-status="${esc(st)}">`
    + `<span class="k">${esc(L.head)}</span>`
    + `<span class="m" title="${esc(L.model)}">${esc(oneLine(L.model, 40))}</span>`
    + `<span class="v">${v}</span>`
    + (g ? `<span class="g">${g}</span>` : '')
    + '</li>';
}

/**
 * root: an element; view: /v1/cases/:case (or a normalized case); opts: { animate: true, court: false, specimen: false }
 * returns { update(view), destroy() }
 */
export function mountBench(root, view, opts = {}) {
  let n = null, geo = null, size = 600, quality = 'full', layout = '';
  let drawn = new Set(), inked = false, first = true;
  root.classList.add('bench');
  root.innerHTML = '<div class="b-figure"></div><ol class="b-seats"></ol><svg class="b-leaders" aria-hidden="true"></svg>';
  const fig = root.querySelector('.b-figure');
  const list = root.querySelector('.b-seats');
  const lead = root.querySelector('.b-leaders');

  function pickLayout() {
    const w = root.clientWidth || 600;
    layout = w >= (opts.wideAt || 640) ? 'wide' : 'tall';
    root.dataset.layout = layout;
    const fw = layout === 'wide' ? Math.min(w * 0.64, 640) : w;
    quality = fw >= 420 ? 'full' : 'small';
  }

  function render(animate) {
    if (!n) { fig.innerHTML = benchSVG(null, { size }); list.innerHTML = ''; lead.innerHTML = ''; return; }
    const v = opts.court ? normalize({ case: n.key, question: n.question, options: n.options, seats: (n.review?.seats || []).map((s, i) => ({ ...s, index: i, court: true })), finding: n.review?.finding || null }) : n;
    geo = geometry(v, { size, quality });
    fig.innerHTML = benchSVG(v, { size, geometry: geo, specimen: n.specimen || opts.specimen });
    list.innerHTML = v.seats.map(s => seatHTML(s, v)).join('');
    const motion = animate && !reduce();
    const svg = fig.querySelector('svg');
    let delay = 0;
    const now = new Set();
    for (const p of svg.querySelectorAll('.b-trace')) {
      const k = p.dataset.seat;
      now.add(k);
      if (motion && !drawn.has(k)) { draw(p, delay, 900); delay += first ? 260 : 0; }
    }
    const f = svg.querySelector('.b-fig');
    const halo = svg.querySelector('.b-halo');
    if (f && motion && !inked) {
      const d = delay + (first ? 500 : 900);
      draw(f, d, 1400);
      if (halo) { halo.style.opacity = '0'; setTimeout(() => { halo.style.transition = 'opacity .6s'; halo.style.opacity = ''; }, d); }
    }
    drawn = now;
    inked = !!f;
    first = false;
    requestAnimationFrame(leaders);
  }

  function draw(p, delay, dur) {
    p.style.strokeDasharray = '1';
    p.style.strokeDashoffset = '1';
    p.getBoundingClientRect();
    setTimeout(() => {
      p.style.transition = `stroke-dashoffset ${dur}ms cubic-bezier(.45,.05,.3,1)`;
      p.style.strokeDashoffset = '0';
      setTimeout(() => { p.style.transition = ''; p.style.strokeDasharray = ''; p.style.strokeDashoffset = ''; }, dur + 60);
    }, delay);
  }

  function leaders() {
    lead.innerHTML = '';
    if (!geo || layout !== 'wide') return;
    const R = root.getBoundingClientRect();
    const F = fig.getBoundingClientRect();
    if (!F.width) return;
    const k = F.width / size;
    lead.setAttribute('viewBox', `0 0 ${R.width} ${R.height}`);
    lead.setAttribute('width', R.width);
    lead.setAttribute('height', R.height);
    let out = '';
    for (const t of geo.traces) {
      const li = list.querySelector(`.b-seat[data-i="${t.court ? 'c' : ''}${t.seat}"]`);
      if (!li) continue;
      const L = li.getBoundingClientRect();
      const ly = L.top + Math.min(L.height / 2, 14) - R.top;
      const y = Math.max(size * 0.1, Math.min(size * 0.9, (ly - (F.top - R.top)) / k));
      const [ax, ay] = anchor(t.pts, size, y);
      const x1 = F.left - R.left + ax * k, y1 = F.top - R.top + ay * k;
      const x2 = L.left - R.left - 10;
      out += `<path class="b-lead" d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${(x2 - 18).toFixed(1)} ${ly.toFixed(1)}H${x2.toFixed(1)}"/><circle class="b-dot" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.6"/>`;
    }
    lead.innerHTML = out;
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const was = layout + quality;
    pickLayout();
    if (layout + quality !== was) render(false);
    else leaders();
  }) : null;

  function update(v) {
    n = v && v.__n ? v : normalize(v);
    if (n && opts.specimen) n.specimen = true;
    render(opts.animate !== false);
  }

  pickLayout();
  update(view);
  ro?.observe(root);
  return {
    update,
    get view() { return n; },
    destroy() { ro?.disconnect(); },
  };
}
