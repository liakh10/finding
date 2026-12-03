// /census: /v1/census drawn as hairline arcs and bars. Sealed seats only; empty is said plainly.
import * as api from './data.js';
import { esc, int, oneLine, provider, span } from './fmt.js';

const $ = s => document.querySelector(s);
const c = await api.census();

function arc(p) {
  // share p (0..1) as a cinnabar arc on a faint ring, 40x40
  const r = 14, cx = 20, cy = 18, a = Math.min(0.9999, Math.max(0, p)) * Math.PI * 2;
  const x = cx + r * Math.sin(a), y = cy - r * Math.cos(a);
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--rule)" stroke-width="1"/>`;
  const seg = p > 0 ? `<path d="M${cx} ${cy - r}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}" fill="none" stroke="var(--cinnabar)" stroke-width="1.6"/>` : '';
  return `<svg viewBox="0 0 40 40" aria-hidden="true">${ring}${seg}</svg>`;
}

if (!c) {
  $('[data-window]').textContent = 'The census is not answering right now';
  for (const k of ['matrix', 'overturn', 'latency', 'nofind']) $(`[data-${k}]`).innerHTML = '<p class="unavail">Not available right now.</p>';
} else {
  const w = c.window || {};
  $('[data-window]').textContent = w.seats ? `${int(w.seats)} sealed seats${w.from_slot ? ` · from slot ${int(w.from_slot)}` : ', since the first case'}` : 'No sealed seat yet';
  const pairs = c.pairs || [];
  if (!pairs.length) $('[data-matrix]').innerHTML = '<div class="empty"><b>No pair has sat together yet</b>Agreement shows here once two models answer the same case.</div>';
  else {
    const models = [...new Set(pairs.flatMap(p => [p.a, p.b]))];
    const get = (a, b) => pairs.find(p => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    const head = `<tr><th></th>${models.map(m => `<th class="col" title="${esc(m)}"><span>${esc(oneLine(m, 24))}</span></th>`).join('')}</tr>`;
    const body = models.map(a => `<tr><th class="rowh" title="${esc(a)}">${esc(oneLine(a, 26))}</th>${models.map(b => {
      if (a === b) return '<td class="self"></td>';
      const p = get(a, b);
      if (!p || !p.both) return '<td title="never sat together"></td>';
      const share = p.agree / p.both;
      return `<td title="${esc(a)} and ${esc(b)}: agreed on ${p.agree} of ${p.both} cases">${arc(share)}<span class="pct">${Math.round(share * 100)}%<span class="ct"> · ${p.both}</span></span></td>`;
    }).join('')}</tr>`).join('');
    $('[data-matrix]').innerHTML = `<table class="matrix">${head}${body}</table>`;
  }
  const ov = c.overturned_by_template || [];
  $('[data-overturn]').innerHTML = ov.length ? '<p class="mute" style="font-size:14px">Each model\'s seats on reviewed cases, and how many answered differently from the Full Court.</p>' + ov.map(o => {
    const p = o.reviewed ? o.against_court / o.reviewed : 0;
    return `<div class="hbar"><span class="nm" title="${esc(o.model)}">${esc(oneLine(o.model, 30))}</span><span class="track"><span class="fill cin" style="width:${p * 100}%"></span></span><span class="vv">${int(o.against_court)} of ${int(o.reviewed)} seats</span></div>`;
  }).join('') : '<p class="mute">No review has been tallied yet.</p>';
  const L = c.latency_by_provider || {};
  const lat = Array.isArray(L) ? L : Object.entries(L).map(([provider, v]) => ({ provider, ...v }));
  const max = Math.max(1, ...lat.map(l => Number(l.p90) || 0));
  $('[data-latency]').innerHTML = lat.length ? lat.map(l => `<div class="hbar"><span class="nm">${esc(provider(l.provider))}</span><span class="track"><span class="fill" style="width:${(l.p50 / max) * 100}%"></span><span class="mark" style="left:${(l.p90 / max) * 100}%"></span></span><span class="vv">${int(l.p50)} / ${int(l.p90)} slots</span></div>`).join('') + `<p class="mute" style="font-size:13px">A slot is about 0.4 seconds: the slowest median here is ${esc(span(Math.max(...lat.map(l => l.p50))))}.</p>` : '<p class="mute">No sealed seat yet.</p>';
  const tallied = Number(c.tallied || 0), none = Number(c.no_finding || 0);
  $('[data-nofind]').innerHTML = tallied ? `<p style="font:300 34px/1.2 var(--display)">${int(none)} of ${int(tallied)} tallied cases <span class="mute" style="font-size:20px">(${Math.round((none / tallied) * 100)}%)</span></p><p class="mute">A bench that does not meet its standard writes no finding and refunds unanswered seats. A high share usually means questions the record cannot decide: add the option "Undeterminable from the record".</p>` : '<p class="mute">No case has been tallied yet.</p>';
}
