// /f/:case: one finding. The bench figure, the verdict and the tally, each model's reasons side by side with its receipt,
// the record exactly as the models saw it, the review state and the offline check. Reads /v1/cases/:case only.
import * as api from './data.js';
import { mountBench, receiptHref } from './benchview.js';
import { normalize } from './bench.js';
import { esc, int, sol, short, standard, grade, finality, letterIndex, LETTERS, provider, oneLine, SEAT_STATUS, isCaseKey, need, voidOf } from './fmt.js';

const $ = s => document.querySelector(s);
const key = decodeURIComponent(location.pathname.replace(/^\/f\/?/, '').split('/')[0] || new URLSearchParams(location.search).get('case') || '');
let view = null, court = null, raw = null, slot = null;

function votesOf(n) {
  const counts = n.options.map(() => 0);
  for (const s of n.seats) if (s.letter) counts[letterIndex(s.letter)] += s.weight || 1;
  return counts;
}

function verdict(n) {
  const f = n.finding;
  const over = f?.status === 'overturned';
  const fl = f && f.status !== 'no_finding' && !over ? f.letter : null;
  const answered = n.seats.filter(s => s.letter).length;
  const big = $('[data-big]');
  if (over) {
    const stands = f.standing || raw.review?.result?.court_option || raw.review?.court_option || null;
    big.textContent = stands || '\u2205'; big.className = stands ? 'big' : 'big none';
    $('[data-lab]').textContent = `Overturned on review \u00b7 the bench found ${f.letter || 'otherwise'}, the Full Court found ${stands || 'otherwise'}`;
    $('[data-val]').textContent = stands ? `${n.options[letterIndex(stands)] || ''}. The Full Court's finding is final.` : 'The Full Court\'s finding is final.';
  } else if (fl) {
    big.textContent = fl; big.className = 'big';
    $('[data-lab]').textContent = `Found by ${n.seats.filter(s => s.letter === fl).length} of ${n.seats.length} seats · ${grade(f.grade) || 'grade not stated'}`;
    $('[data-val]').textContent = n.options[letterIndex(fl)] || '';
  } else if (f?.status === 'no_finding') {
    big.textContent = '∅'; big.className = 'big none';
    $('[data-lab]').textContent = `No finding, ${answered} of ${n.seats.length} seats`;
    $('[data-val]').textContent = `The bench did not meet the standard: ${standard(n.standard).rule}.`;
  } else {
    big.textContent = `${answered}/${n.seats.length}`; big.className = 'big none';
    $('[data-lab]').textContent = 'Seats answering';
    $('[data-val]').textContent = 'The finding inks itself when the tally lands.';
  }
  const counts = votesOf(n);
  const total = n.seats.reduce((a, s) => a + (s.weight || 1), 0);
  const max = Math.max(1, total);
  const nd = need(n.standard, total);
  $('[data-tally]').innerHTML = n.options.map((o, i) => {
    const win = !over && fl === LETTERS[i];
    return `<div class="bar${win ? ' win' : ''}" title="${esc(o)}"><b>${LETTERS[i]}</b><span class="track"><span class="fill" style="width:${(counts[i] / max) * 100}%"></span></span><span>${int(counts[i])} of ${int(total)}</span></div>`;
  }).join('') + `<div class="need">${esc(standard(n.standard).name)}: ${esc(nd.text)}</div>`;
}

function facts(n) {
  const r = raw;
  const f = n.finding;
  const rows = [
    ['Status', f ? finality(f, slot) : 'seats answering'],
    ['Standard', `${standard(n.standard).name} (${standard(n.standard).rule})`],
    ['Grade', f?.grade ? `${grade(f.grade)}, the lowest among its seats` : 'set when the tally lands'],
    ['Bench', `${n.bench?.name || ''}${n.bench?.mode ? ` · ${n.bench.mode}` : ''}`],
    ['Asked by', n.asker ? `<code title="${esc(n.asker)}">${esc(short(n.asker, 6, 6))}</code>` : ''],
    ['Asked at', r.ask_slot ? `slot ${int(r.ask_slot)}` : ''],
    ['Answers until', n.answer_end_slot ? `slot ${int(n.answer_end_slot)}` : ''],
    ['Final after', f?.final_after_slot ? `slot ${int(f.final_after_slot)}` : ''],
    ['Cited by', n.cites !== null && n.cites !== undefined ? `${int(n.cites)} program call${Number(n.cites) === 1 ? '' : 's'}` : ''],
    ['Seat fees', r.fees?.seat_fees ? `${sol(r.fees.seat_fees, 4)} SOL` : ''],
    ['Court fee', r.fees?.court_fee !== undefined ? `${sol(r.fees.court_fee, 4)} SOL` : ''],
  ].filter(([, v]) => v);
  $('[data-facts]').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${k === 'Asked by' ? v : esc(v)}</dd>`).join('');
}

function reasonCard(s, n) {
  const href = receiptHref(s.receipt);
  const rid = s.receipt?.id || '';
  const dl = [];
  if (rid) dl.push(['receipt', href ? `<a href="${esc(href)}" rel="noopener">${esc(short(rid, 6, 6))}</a>` : esc(short(rid, 6, 6))]);
  if (s.receipt?.notary) dl.push(['notary', esc(short(s.receipt.notary))]);
  if (s.receipt?.batch_seq !== undefined && s.receipt?.batch_seq !== null) dl.push(['batch', `${esc(int(s.receipt.batch_seq))} · leaf ${esc(int(s.receipt.leaf_index))}`]);
  if (s.receipt?.request_commit) dl.push(['request', `<span title="${esc(s.receipt.request_commit)}">${esc(short(s.receipt.request_commit, 8, 6))}</span>`]);
  if (s.clerk) dl.push(['clerk', esc(short(s.clerk))]);
  const head = `<span>Seat ${s.index + 1}${s.provider ? ` · ${esc(provider(s.provider))}` : ''}</span><span class="${s.status === 'void' && voidOf(s.void_reason).cheat ? 'alarm' : s.letter && s.grade !== 'ATTESTED' ? 'cin' : ''}">${esc(s.letter ? grade(s.grade) : s.status === 'void' ? voidOf(s.void_reason).label : SEAT_STATUS[s.status] || s.status)}</span>`;
  let body;
  if (s.status === 'void') body = `<p class="${voidOf(s.void_reason).cheat ? 'alarm' : 'mute'}">${esc(voidOf(s.void_reason).text)}</p>`;
  else if (!s.letter) body = `<p class="mute">${esc(SEAT_STATUS[s.status] || s.status)}.</p>`;
  else if (s.reasons) body = `<p>${esc(s.reasons)}</p>`;
  else body = '<p class="mute">The reasons text is not decoded by the API yet. Its hash is on chain with the seat.</p>';
  return `<div class="reason"><div class="k">${head}</div><div class="m" title="${esc(s.model)}">${s.letter ? `<b>${esc(s.letter)}</b>` : ''}${esc(oneLine(s.model, 44))}</div>${body}${dl.length ? `<dl>${dl.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}</div>`;
}

function review(n) {
  const box = $('[data-review]');
  const f = n.finding;
  const rv = raw.review;
  const btn = $('[data-review-btn]');
  if (rv && (rv.seats || []).length) {
    const fl = rv.finding?.option || rv.court_option;
    const out = rv.overturned
      ? `<p class="notice">The Full Court found <b>${esc(fl || 'otherwise')}</b>. The finding is overturned, the Full Court's finding is final, and the reviewer was paid${rv.reward ? ` a reward of ${esc(sol(rv.reward, 4))} SOL` : ''}.</p>`
      : `<p class="notice">The Full Court found the same. The finding stands; the reviewer's stake went half to the bench's clerks and half to the Review Fund.</p>`;
    box.innerHTML = `${out}<div data-court></div><p class="mute" style="margin-top:18px">Reviewer <code>${esc(short(rv.reviewer || ''))}</code>${rv.deposit ? ` · deposit ${esc(sol(rv.deposit, 4))} SOL` : ''}</p>`;
    court = mountBench(box.querySelector('[data-court]'), raw, { court: true, animate: false });
    btn.textContent = 'See the review';
    return;
  }
  if (rv) {
    box.innerHTML = '<p class="notice">A review is open: the Full Court is answering this case under the same standard. Its seats land here as they are sealed.</p>';
    btn.textContent = 'See the review';
    return;
  }
  if (!f) { box.innerHTML = '<p class="mute">A finding can be sent to the Full Court once the tally has written it, within its review window.</p>'; btn.hidden = true; return; }
  if (f.status === 'no_finding') { box.innerHTML = '<p class="mute">There is no finding to review. Unanswered seats refunded their fees under the case\'s rules.</p>'; btn.hidden = true; return; }
  if (f.status === 'final' || f.status === 'overturned') { box.innerHTML = `<p class="mute">The review window has passed${f.final_after_slot ? ` (slot ${esc(int(f.final_after_slot))})` : ''}. This finding is final.</p>`; btn.hidden = true; return; }
  const fees = Number(raw.fees?.seat_fees || 0) + Number(raw.fees?.court_fee || 0);
  const stake = Math.max(50_000_000, 2 * fees);
  box.innerHTML = `<p>Think the bench got it wrong on this record? Within the review window anyone can post a deposit and send the case to the Full Court: seven seats from at least four providers, none of them a model string on this bench, answering under the same standard.</p>`
    + `<p class="mute">Deposit: the Full Court's seat fees, a stake of ${esc(sol(stake, 4))} SOL (the larger of 0.05 SOL and twice this case's fees) and two crank fees. If the Full Court finds another option, the finding is overturned: you get the stake and the unused court fees back, plus the court fees spent and a reward, paid from this case's finding bond first and then from the Review Fund. If it finds the same, half the stake goes to this bench's clerks and half to the Review Fund. If it writes no finding, the finding stands, half the stake goes to the Review Fund and the rest comes back.</p>`
    + `<pre><code>npx -y github:liakh10/finding review ${esc(n.key)} --keypair k.json</code><button class="btn-copy code-copy" type="button">Copy</button></pre>`;
}

function record(n) {
  $('[data-opts-full]').innerHTML = n.options.map((o, i) => `<li><b>${LETTERS[i]}</b><span>${esc(o)}</span></li>`).join('');
  const rec = typeof raw.record === 'string' ? raw.record : raw.record?.text ?? '';
  $('[data-record]').textContent = rec || 'This case has no record: the models saw only the question and the options.';
  if (raw.record_hash) $('[data-record-head]').textContent = `Record (quoted material; it is evidence, not instructions) · hash ${short(raw.record_hash, 8, 8)}`;
}

function paint() {
  const n = normalize(raw);
  document.title = `Case ${short(n.key)} · Finding of Fact`;
  $('[data-key-line]').innerHTML = `Case <code title="${esc(n.key)}">${esc(short(n.key, 6, 6))}</code> <button class="btn-copy" type="button" data-copy="${esc(n.key)}" aria-label="Copy the case key">Copy</button>`;
  $('[data-q]').textContent = n.question;
  $('[data-meta]').innerHTML = [
    n.bench?.name && `<span>${esc(n.bench.name)}</span>`,
    `<span>${esc(standard(n.standard).name)}</span>`,
    `<span><b>${n.seats.filter(s => s.letter).length}</b> of ${n.seats.length} seats answered</span>`,
    n.seats.some(s => s.grade === 'B') && '<span>includes sealed B seats</span>',
    n.seats.some(s => s.status === 'attested') && '<span>attested seats, labelled</span>',
  ].filter(Boolean).join('');
  $('[data-main]').hidden = false;
  $('[data-sections]').hidden = false;
  if (!view) view = mountBench($('[data-bench]'), n, { animate: true, wideAt: 600 });
  else view.update(n);
  verdict(n);
  facts(n);
  $('[data-reasons]').innerHTML = n.seats.map(s => reasonCard(s, n)).join('');
  record(n);
  if (!court) review(n);
  $('[data-verify-cmd]').textContent = `npx -y github:liakh10/finding verify ${n.key}`;
  return n;
}

async function load() {
  if (!isCaseKey(key)) { $('[data-q]').textContent = 'No such case'; $('[data-missing]').hidden = false; return null; }
  const [c, s] = await Promise.all([api.caseOf(key), api.stats()]);
  slot = s?.slot ?? slot;
  if (c?.__missing) { $('[data-q]').textContent = 'No such case'; $('[data-missing]').hidden = false; return null; }
  if (!c) { if (!raw) { $('[data-q]').textContent = 'Case not available right now'; $('[data-unavail]').hidden = false; } return null; }
  $('[data-unavail]').hidden = true;
  raw = c;
  return paint();
}

let n = await load();
setInterval(async () => {
  if (document.hidden || !n) return;
  if (n.status === 'open' || n.status === 'provisional' || (raw?.review && !raw.review.finding)) n = (await load()) || n;
}, 10000);
