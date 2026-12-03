// /clerks: clerks per provider and the leaderboard from /v1/clerks and /v1/stats.
import * as api from './data.js';
import { esc, int, sol, short, provider, PROVIDERS } from './fmt.js';

const $ = s => document.querySelector(s);
const [r, s] = await Promise.all([api.clerks(), api.stats()]);

const byProv = s?.clerks_by_provider || null;
$('[data-prov]').innerHTML = Object.keys(PROVIDERS).map(p => {
  const n = byProv ? Number(byProv[p] || 0) : null;
  return `<div><div class="n">${n === null ? '<span class="mute">n/a</span>' : int(n)}<span class="mute" style="font-size:16px"> / 5</span></div><div class="l k">${esc(provider(p))} clerks</div></div>`;
}).join('');

if (!r) $('[data-board]').innerHTML = '<p class="unavail">The clerk list is not answering right now.</p>';
else {
  const items = api.listOf(r).slice().sort((a, b) => Number(b.answered || 0) - Number(a.answered || 0));
  if (!items.length) $('[data-board]').innerHTML = '<div class="empty"><b>No clerk registered yet</b>The first clerks show here with their sealed answers, on-time rate and earnings. <a href="#run-a-clerk">Run one</a>.</div>';
  else $('[data-board]').innerHTML = `<div class="table"><table><thead><tr><th>Clerk</th><th>Providers</th><th>Region (self-declared)</th><th class="num">Sealed answers</th><th class="num">On time</th><th class="num">Earned</th><th class="num">Bond</th><th class="num">Cheats</th><th>Status</th></tr></thead><tbody>${items.map(c => `<tr><td><code title="${esc(c.clerk)}">${esc(short(c.clerk))}</code></td><td>${esc((c.providers || []).map(provider).join(', '))}</td><td>${esc(c.region || '')}</td><td class="num">${int(c.answered || 0)}</td><td class="num">${Number(c.answered) ? `${Math.round((Number(c.on_time || 0) / Number(c.answered)) * 100)}%` : ''}</td><td class="num">${esc(sol(c.earned || 0))} SOL</td><td class="num">${esc(sol(c.bond || 0))} SOL</td><td class="num${Number(c.cheats) ? ' alarm' : ''}">${int(c.cheats || 0)}</td><td>${esc(c.status || '')}</td></tr>`).join('')}</tbody></table></div>`;
}
