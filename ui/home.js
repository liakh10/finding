// Home: the newest case settling (its bench figure draws seat by seat, the finding inks once when the tally lands), the six
// live counters, the latest docket rows. All from /v1; with no case yet the figure is the clearly marked specimen.
import * as api from './data.js';
import { mountBench } from './benchview.js';
import { normalize } from './bench.js';
import { SPECIMEN } from './specimen.js';
import { esc, int, short, standard, grade, finality, letterIndex, LETTERS, need } from './fmt.js';
import { rowsHTML, countersHTML } from './rows.js';

const $ = s => document.querySelector(s);
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
let view = null, key = null, slot = null;

function panel(n, { specimen, unavailable }) {
  $('[data-spec]').hidden = !specimen;
  $('[data-case-line]').textContent = specimen ? 'A sample case, drawn from sample values' : 'The newest case, word for word as every model received it';
  $('[data-q]').textContent = n.question;
  const fl = n.finding && n.finding.status !== 'no_finding' ? (n.finding.status === 'overturned' ? n.finding.standing : n.finding.letter) : null;
  $('[data-opts]').innerHTML = n.options.map((o, i) => `<li class="${LETTERS[i] === fl ? 'win' : ''}"><b>${LETTERS[i]}</b><span>${esc(o)}</span></li>`).join('');
  const answered = n.seats.filter(s => s.letter).length;
  const meta = specimen
    ? 'Specimen · sample values, not a real case'
    : `Case <span class="key">${esc(short(n.key))}</span> · ${esc(n.bench?.name || 'bench')} · ${esc(standard(n.standard).name)}`;
  $('[data-case-meta]').innerHTML = meta;
  const v = $('[data-verdict]');
  v.hidden = false;
  const big = $('[data-big]');
  if (fl) {
    big.textContent = fl; big.className = 'big';
    $('[data-lab]').textContent = `${specimen ? 'Specimen finding' : 'Found'} by ${n.seats.filter(s => s.letter === fl).length} of ${n.seats.length} seats · ${grade(n.finding.grade) || 'grade not stated'}`;
    $('[data-val]').textContent = `${n.options[letterIndex(fl)] || ''}. ${specimen ? 'Sample values.' : cap(finality(n.finding, slot))}`;
  } else if (n.finding?.status === 'no_finding') {
    big.textContent = '∅'; big.className = 'big none';
    $('[data-lab]').textContent = `No finding, ${answered} of ${n.seats.length} seats`;
    $('[data-val]').textContent = `The bench did not meet the standard (${standard(n.standard).rule}).`;
  } else {
    big.textContent = `${answered}/${n.seats.length}`; big.className = 'big none';
    $('[data-lab]').textContent = 'Seats answering';
    $('[data-val]').textContent = answered ? `${answered} sealed so far. The finding inks itself when the tally lands.` : 'Clerks are answering. Each sealed answer draws its trace.';
  }
  const open = $('[data-open]');
  if (specimen) { open.href = '/docket'; open.textContent = 'See the docket'; }
  else { open.href = `/f/${encodeURIComponent(n.key)}`; open.textContent = 'Open the finding'; }
  decide(n, { specimen });
  const note = $('[data-spec-note]');
  note.hidden = !specimen;
  note.textContent = unavailable
    ? 'The docket is not answering right now, so this is the specimen. Live cases show here when it answers.'
    : 'No case has been stated yet. The first real case draws here, seat by seat, as its sealed answers land.';
}

/** the three steps that decide this case, filled from the case itself (the strip under the figure) */
function decide(n, { specimen }) {
  const total = n.seats.length;
  const answered = n.seats.filter(s => s.letter).length;
  const nd = need(n.standard, total);
  const counts = n.options.map((_, i) => n.seats.filter(s => s.letter === LETTERS[i]).length);
  const top = Math.max(0, ...counts);
  const lead = top ? LETTERS[counts.indexOf(top)] : null;
  const f = n.finding;
  const st = standard(n.standard);
  const third = f?.status === 'no_finding'
    ? `No option reached ${nd.n} of ${total}: no finding.`
    : f && lead ? `${lead} has ${top} of ${total}, the standard needs ${nd.n}: met.`
      : `It needs ${nd.n} of ${total} seats on one option${lead ? `; ${lead} has ${top} so far` : ''}.`;
  const steps = [
    ['01 \u00b7 answer', 'Each seat answers', specimen ? 'A clerk drawn by slot hash asks the named model through an Apostille notary and posts the sealed receipt.' : `${answered} of ${total} seats sealed. A clerk drawn by slot hash asks each named model through an Apostille notary.`],
    ['02 \u00b7 check', 'The chain checks every word', 'Each receipt is verified by CPI, the request rebuilt from the question on chain, the answer bytes hashed against the seal.'],
    [`03 \u00b7 ${st.short}`, st.name, specimen ? `It needs ${nd.n} of ${total} seats on one option, counting empty seats against.` : third],
  ];
  $('[data-decide]').innerHTML = steps.map(([k, h, p]) => `<li><span class="k">${esc(k)}</span><b>${esc(h)}</b><span>${esc(p)}</span></li>`).join('');
}

async function loadCase() {
  const raw = await api.newest();
  const specimen = !raw || !raw.case;
  const unavailable = raw === null;
  const n = normalize(specimen ? SPECIMEN : raw);
  if (!view) view = mountBench($('[data-home-bench]'), n, { animate: true, specimen });
  else if (!specimen && n.key === key) view.update(n);
  else { view.destroy(); view = mountBench($('[data-home-bench]'), n, { animate: true, specimen }); }
  key = n.key;
  panel(n, { specimen, unavailable });
  return n;
}

async function loadStats() {
  const s = await api.stats();
  slot = s?.slot ?? slot;
  $('[data-counters]').innerHTML = countersHTML(s);
  if (!s) $('[data-counters-note]').textContent = 'The API is not answering right now. The numbers show here when it does; none is ever estimated.';
}

async function loadDocket() {
  const r = await api.cases({ limit: 6 });
  const box = $('[data-docket]');
  if (!r) { box.innerHTML = '<p class="unavail">The docket is not answering right now.</p>'; return; }
  const items = api.listOf(r);
  box.innerHTML = items.length ? rowsHTML(items) : '<div class="empty"><b>No case on the docket yet</b>The first case a program, a person or an agent states shows here with its bench and its finding.</div>';
}

await loadStats();
let n = await loadCase();
loadDocket();

// keep the newest case settling: poll while seats are answering or the review window is open; never animate idle
setInterval(async () => {
  if (document.hidden) return;
  await loadStats();
  if (!n || n.specimen || n.status === 'open' || n.status === 'provisional' || !n.finding) n = await loadCase();
}, 8000);
