// /status: /v1/status, plainly.
import * as api from './data.js';
import { esc, int, sol, short } from './fmt.js';
const st = await api.stats();

const $ = s => document.querySelector(s);
const s = await api.status();
if (!s) {
  $('[data-top]').innerHTML = '<div><div class="n alarm">Not answering</div><div class="l k">public API</div></div>';
  $('[data-notaries]').innerHTML = $('[data-benches]').innerHTML = '<p class="unavail">Not available right now.</p>';
} else {
  const cells = [
    [s.chain_match === false ? '<span class="alarm">mismatch</span>' : s.chain_match ? 'matches chain' : 'unknown', 'Indexer state'],
    [`${int(s.lag_slots ?? 0)} slots`, 'Indexer lag'],
    [int(s.slot), 'Indexed slot'],
    [s.program ? `<code title="${esc(s.program)}" style="font-size:15px">${esc(short(s.program, 6, 6))}</code>` : 'not deployed', 'Finding program'],
    [s.apostille_program ? `<code title="${esc(s.apostille_program)}" style="font-size:15px">${esc(short(s.apostille_program, 6, 6))}</code>` : 'not set', 'Apostille program'],
    [int(Object.values(s.clerks_by_provider || {}).reduce((a, b) => a + Number(b), 0)), 'Clerks per provider, summed'],
    [st?.review_fund ? `${sol(st.review_fund.balance || 0)} <small class="mute" style="font-size:14px">SOL</small>` : '<span class="mute">n/a</span>', 'Review Fund, available'],
    [st?.review_fund ? `${sol(st.review_fund.paid || 0)} <small class="mute" style="font-size:14px">SOL</small>` : '<span class="mute">n/a</span>', 'Paid to reviewers who proved a finding wrong'],
  ];
  $('[data-top]').innerHTML = cells.map(([n, l]) => `<div><div class="n">${n}</div><div class="l k">${l}</div></div>`).join('');
  const nn = s.notaries || [];
  $('[data-notaries]').innerHTML = nn.length ? `<div class="table"><table><thead><tr><th>Notary</th><th>Grade</th><th>Reachable</th></tr></thead><tbody>${nn.map(n => `<tr><td><code>${esc(short(n.key))}</code></td><td>${n.grade === 'A' ? '<span class="cin">sealed A</span>' : n.grade === 'B' ? 'sealed B (server key)' : esc(n.grade || '')}</td><td><span class="dot ${n.reachable ? 'ok' : 'bad'}"></span>${n.reachable ? 'yes' : 'no'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No notary is registered with the bench yet.</p>';
  const bb = s.benches || [];
  $('[data-benches]').innerHTML = bb.length ? `<div class="table"><table><thead><tr><th>Bench</th><th>Mode</th><th>Status</th></tr></thead><tbody>${bb.map(b => `<tr><td>${esc(b.name)}</td><td>${esc(b.mode)}</td><td>${esc(b.status)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No bench is active yet. Benches activate only after a public notice delay.</p>';
}
