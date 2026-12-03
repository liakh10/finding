// /status: /v1/status, plainly. The cells and their idle rules are statusCells() in rows.js.
import * as api from './data.js';
import { esc, short } from './fmt.js';
import { statusCells } from './rows.js';
const st = await api.stats();

const $ = s => document.querySelector(s);
const s = await api.status();
if (!s) {
  $('[data-top]').innerHTML = '<div><div class="n alarm">Not answering</div><div class="l k">public API</div></div>';
  $('[data-notaries]').innerHTML = $('[data-benches]').innerHTML = '<p class="unavail">Not available right now.</p>';
} else {
  const cells = statusCells(s, st, window.FINDING || {});
  const started = Number(s.indexed_slot ?? s.slot ?? 0) > 0;
  const note = $('[data-note]');
  if (note) { note.hidden = started; note.textContent = started ? '' : 'Idle: the indexer has not folded a transaction of the program, so there is nothing to report. Values appear here as soon as it does; none is ever estimated.'; }
  $('[data-top]').innerHTML = cells.map(([n, l]) => `<div><div class="n">${n}</div><div class="l k">${l}</div></div>`).join('');
  const nn = s.notaries || [];
  $('[data-notaries]').innerHTML = nn.length ? `<div class="table"><table><thead><tr><th>Notary</th><th>Grade</th><th>Reachable</th></tr></thead><tbody>${nn.map(n => `<tr><td><code>${esc(short(n.key))}</code></td><td>${n.grade === 'A' ? '<span class="cin">sealed A</span>' : n.grade === 'B' ? 'sealed B (server key)' : esc(n.grade || '')}</td><td><span class="dot ${n.reachable ? 'ok' : 'bad'}"></span>${n.reachable ? 'yes' : 'no'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No notary is registered with the bench yet.</p>';
  const bb = s.benches || [];
  $('[data-benches]').innerHTML = bb.length ? `<div class="table"><table><thead><tr><th>Bench</th><th>Mode</th><th>Status</th></tr></thead><tbody>${bb.map(b => `<tr><td>${esc(b.name)}</td><td>${esc(b.mode)}</td><td>${esc(b.status)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No bench is active yet. Benches activate only after a public notice delay.</p>';
}
