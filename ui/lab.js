// /lab: drives site/lab.mjs (local only) and draws the case it states from /v1, seat by seat.
import * as api from './data.js';
import { mountBench } from './benchview.js';
import { esc } from './fmt.js';

const $ = s => document.querySelector(s);
let key = null, view = null;

async function health() {
  let h = null;
  try { const r = await fetch('/lab/health', { signal: AbortSignal.timeout(6000) }); h = r.ok ? await r.json() : null; } catch { h = null; }
  const box = $('[data-health]');
  if (!h) { box.innerHTML = '<span><span class="dot bad"></span>The lab server is not running here. Start the local stack and <code>node site/serve.mjs</code>.</span>'; for (const b of document.querySelectorAll('[data-run]')) b.disabled = true; return; }
  const item = (ok, label) => `<span><span class="dot ${ok ? 'ok' : 'bad'}"></span>${esc(label)}</span>`;
  box.innerHTML = [
    item(h.chain.ok, `validator${h.chain.slot !== null ? ` · slot ${h.chain.slot}` : ''}`), item(h.gateway.ok, 'gateway 5951'), item(h.clerk.ok, 'clerk 5952'), item(h.api.ok, 'API 5953'), item(h.indexer.ok, 'indexer 5955'),
    ...Object.entries(h.hooks).filter(([, v]) => !v.present).map(([k, v]) => `<span class="mute">${esc(k)}: waiting for ${esc(v.owner)} (${esc(v.file)})</span>`),
  ].join('');
}

async function follow() {
  if (!key) return;
  const c = await api.caseOf(key);
  if (!c || c.__missing) return;
  if (!view) { $('[data-bench]').innerHTML = ''; view = mountBench($('[data-bench]'), c, { animate: true, wideAt: 560 }); }
  else view.update(c);
  for (const s of ['tally', 'review', 'cherry']) $(`[data-run="${s}"]`).disabled = false;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-run]');
  if (!b) return;
  const step = b.dataset.run;
  const li = b.closest('li');
  const out = li.querySelector('.out');
  b.disabled = true; out.textContent = 'running';
  try {
    const r = await fetch(`/lab/run/${step}${key && step !== 'ask' && step !== 'attested' ? `?case=${encodeURIComponent(key)}` : ''}`, { method: 'POST' });
    const j = await r.json();
    out.textContent = JSON.stringify(j, null, 1);
    li.classList.toggle('ok', r.ok);
    if (r.ok && j.case) { key = j.case; view?.destroy(); view = null; await follow(); }
  } catch (err) { out.textContent = String(err.message || err); }
  b.disabled = false;
});

health();
setInterval(() => { if (!document.hidden) follow(); }, 4000);
