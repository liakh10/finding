// /docket: every case from /v1/cases, newest first, filtered by status, paged with the API's cursor.
import * as api from './data.js';
import { rowHTML } from './rows.js';

const $ = s => document.querySelector(s);
const status = new URLSearchParams(location.search).get('status') || '';
let next = null;
for (const a of document.querySelectorAll('[data-filters] a')) a.setAttribute('aria-current', String(a.dataset.s === status));

async function page(before) {
  const r = await api.cases({ status, limit: 25, before });
  const box = $('[data-list]');
  if (!r) { if (!before) box.innerHTML = '<p class="unavail">The docket is not answering right now. Cases show here when it does.</p>'; return; }
  const items = api.listOf(r);
  if (!before) {
    box.innerHTML = items.length ? '<ul class="rows"></ul>' : `<div class="empty"><b>${status ? 'No case with this status yet' : 'No case on the docket yet'}</b>${status ? 'Try another filter.' : 'The first case a program, a person or an agent states shows here with its bench and its finding.'}</div>`;
  }
  box.querySelector('.rows')?.insertAdjacentHTML('beforeend', items.map(rowHTML).join(''));
  next = r.next || null;
  $('[data-more]').hidden = !next;
}

$('[data-more]').addEventListener('click', () => next && page(next));
page();
