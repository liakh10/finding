// /state-a-case: the draft case, the exact prompt (ui/prompt.js), the cost from the bench's public seat fees, and the same case as
// a CLI file, an MCP call and an x402 request. Nothing is sent from this page; the case is stated by the tool you copy.
import * as api from './data.js';
import { esc, sol, int, standard, provider, oneLine } from './fmt.js';
import { promptText, problems, bytes, LIMITS } from './prompt.js';

const $ = s => document.querySelector(s);
const LETTERS = 'ABCDEF';
let options = ['', '', 'Undeterminable from the record'];
let benches = [], bench = null, tab = 'cli', touched = false;

function optionsUI() {
  $('[data-options]').innerHTML = options.map((o, i) => `<div class="optrow"><b>${LETTERS[i]}</b><input type="text" value="${esc(o)}" data-opt="${i}" aria-label="Option ${LETTERS[i]}" placeholder="${i === 0 ? 'Meets the criteria' : i === 1 ? 'Does not meet them' : ''}"><button type="button" data-del="${i}" aria-label="Remove option ${LETTERS[i]}" ${options.length <= 2 ? 'disabled' : ''}>&times;</button></div>`).join('');
  $('[data-add-option]').hidden = options.length >= LIMITS.options_max;
}

function draft() {
  return { question: $('#q').value, options: options.map(o => o.trim()), record: $('#r').value, standard: document.querySelector('[name=std]:checked').value, review_slots: Math.max(0, Math.min(216000, Number($('#rv').value) || 0)), bench: bench?.id ?? null };
}

function price(d) {
  if (!bench) return '<span class="mute">Pick a bench to see the cost.</span><span></span>';
  const seats = bench.seats || [];
  const fees = seats.reduce((a, s) => a + Number(s.seat_fee || 0), 0);
  const court = Math.round(fees * 0.10);
  const lines = seats.map(s => `<span>${esc(provider(s.provider))} · ${esc(oneLine(s.model, 26))}</span><span>${esc(sol(s.seat_fee, 4))} SOL</span>`).join('');
  return `${lines}<span>Court fee, 10% at launch (none for holders of 1M $FACT)</span><span>${esc(sol(court, 4))} SOL</span>`
    + `<span class="tot">Seat fees and court fee</span><span class="tot">${esc(sol(fees + court, 4))} SOL</span>`
    + `<span class="mute" style="grid-column:1/-1;font-size:12px">${d.review_slots ? 'A case with a review window also escrows a finding bond, returned at close unless the finding is overturned. ' : ''}A small crank reserve pays whoever runs assign and tally. Unanswered seats refund their fee. The program's Config holds the live parameters.</span>`;
}

function outputs(d) {
  const body = { bench: d.bench, standard: d.standard, question: d.question, options: d.options, record: d.record, review_slots: d.review_slots };
  const json = JSON.stringify(body, null, 2);
  if (tab === 'cli') return [`# case.json\n${json}\n\nnpx finding ask case.json`, 'The CLI derives the case and record accounts, writes the record in chunks, sends ask from your wallet and prints the case key.'];
  if (tab === 'mcp') return [`state_case ${JSON.stringify(body)}`, 'Any MCP client (Claude, Cursor and others) calls state_case with these arguments; get_finding reads it back.'];
  return [`POST /v1/cases\ncontent-type: application/json\n\n${json}`, 'Answered with 402 and an upto price; the payment funds the case. No Solana integration needed.'];
}

function render() {
  const d = draft();
  $('[data-count="q"]').textContent = `${int(bytes(d.question))} / ${int(LIMITS.question)} bytes`;
  $('[data-count="q"]').classList.toggle('over', bytes(d.question) > LIMITS.question);
  $('[data-count="r"]').textContent = `${int(bytes(d.record))} / ${int(LIMITS.record)} bytes`;
  $('[data-count="r"]').classList.toggle('over', bytes(d.record) > LIMITS.record);
  $('[data-count="o"]').textContent = `${options.length} of 2 to 6, each up to 32 bytes`;
  $('[data-prompt]').textContent = promptText('<case key>', { question: d.question || '<question>', options: d.options.map((o, i) => o || `<option ${LETTERS[i]}>`), record: d.record });
  $('[data-std-rule]').textContent = `Finds an option only with ${standard(d.standard).rule}; otherwise no finding.`;
  $('[data-price]').innerHTML = price(d);
  const p = problems(d);
  const box = $('[data-problems]');
  box.hidden = !p.length || !touched;
  box.innerHTML = p.map(([, m]) => esc(m)).join('<br>');
  const [out, note] = outputs(d);
  $('[data-out]').textContent = out;
  $('[data-out-note]').textContent = p.length ? (touched ? 'Fix the problems on the left first: the program refuses this case as it stands.' : 'Write the question and the options; this fills in as you type.') : note;
}

document.addEventListener('input', e => {
  touched = true;
  if (e.target.dataset.opt !== undefined) options[Number(e.target.dataset.opt)] = e.target.value;
  render();
});
document.addEventListener('change', e => {
  if (e.target.name === 'bench') bench = benches.find(b => String(b.id) === e.target.value) || null;
  render();
});
document.addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del && options.length > 2) { options.splice(Number(del.dataset.del), 1); optionsUI(); render(); return; }
  if (e.target.closest('[data-add-option]') && options.length < 6) { options.push(''); optionsUI(); render(); $(`[data-opt="${options.length - 1}"]`)?.focus(); return; }
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b === t)); render(); }
});

optionsUI();
render();
const [r, t] = await Promise.all([api.benches(), api.templates()]);
const tpl = Object.fromEntries(api.listOf(t).map(x => [x.template, x]));
// a bench's seats name templates; the template table gives each seat its provider and exact model
const isCourt = b => api.listOf(r).some(x => Number(x.review_bench) === Number(b.bench_id ?? b.id)) || /full court/i.test(b.name || '');
benches = api.listOf(r).filter(b => b.status === 'active' && !isCourt(b)).map(b => ({
  ...b, id: b.bench_id ?? b.id,
  seats: (b.seats || []).map(s => ({ ...s, provider: s.provider || tpl[s.template]?.provider || '', model: s.model || tpl[s.template]?.model || '' })),
}));
if (!r) $('[data-benches]').innerHTML = '<span class="unavail">The benches are not answering right now.</span>';
else if (!benches.length) $('[data-benches]').innerHTML = '<span class="mute">No bench is active yet. Benches activate after a public notice delay.</span>';
else {
  bench = benches[0];
  $('[data-benches]').innerHTML = benches.map((b, i) => `<label><input type="radio" name="bench" value="${esc(b.id)}" ${i ? '' : 'checked'}><span>${esc(b.name)} · ${(b.seats || []).length} seats</span></label>`).join('');
}
render();
