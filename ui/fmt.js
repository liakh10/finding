// Formatting shared by every page, the bench figure and the card (browser and Node). No data is invented here: a missing
// value prints as an em-free placeholder the caller chooses, never as a number.

export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU → 7xKX…gAsU */
export const short = (k, a = 4, b = 4) => {
  const s = String(k || '');
  return s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s;
};

/** 1234567 → "1,234,567"; null → "" */
export const int = n => (n === null || n === undefined || n === '' || Number.isNaN(Number(n)) ? '' : Number(n).toLocaleString('en-US'));

/** lamports (number or decimal string) → SOL with up to `dp` decimals, trailing zeros trimmed */
export function sol(lamports, dp = 3) {
  if (lamports === null || lamports === undefined || lamports === '') return '';
  let v;
  try { v = Number(BigInt(String(lamports).split('.')[0])) / 1e9; } catch { v = Number(lamports) / 1e9; }
  if (!Number.isFinite(v)) return '';
  if (v === 0) return '0';
  if (v < 10 ** -dp) return `<${(10 ** -dp).toFixed(dp)}`;
  return v.toLocaleString('en-US', { maximumFractionDigits: dp, minimumFractionDigits: 0 });
}

/** one-line model string: cut at `max` characters with an ellipsis; the caller keeps the full string in a title */
export function oneLine(s, max = 28) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export const letter = o => (o === null || o === undefined || o === 255 || o === '' ? null : typeof o === 'number' ? LETTERS[o] ?? null : String(o).toUpperCase().slice(0, 1));
export const letterIndex = l => (l ? LETTERS.indexOf(String(l).toUpperCase()) : -1);

export const STANDARDS = {
  balance: { name: 'Balance of probabilities', short: 'balance', rule: 'more than half of the bench, empty seats counting against' },
  clear: { name: 'Clear and convincing', short: 'clear', rule: 'at least two thirds of the bench, empty seats counting against' },
  beyond: { name: 'Beyond reasonable doubt', short: 'beyond', rule: 'every seat of the bench' },
};
export const standard = s => STANDARDS[String(s || '').toLowerCase()] || { name: String(s || ''), short: String(s || ''), rule: '' };

export const PROVIDERS = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI', openrouter: 'OpenRouter' };
export const provider = p => PROVIDERS[String(p || '').toLowerCase()] || String(p || '');

/** grade label as every page prints it: sealed A, sealed B, attested */
export function grade(g) {
  const s = String(g ?? '').toUpperCase();
  if (s === 'A+') return 'sealed A+';
  if (s === 'A') return 'sealed A';
  if (s === 'B') return 'sealed B';
  if (s === 'ATTESTED') return 'attested';
  return '';
}

export const FINDING_STATUS = {
  provisional: 'provisional',
  final: 'final',
  overturned: 'overturned on review',
  no_finding: 'no finding',
  open: 'seats answering',
  asked: 'waiting for assignment',
  assigned: 'seats answering',
  closed: 'closed, final',
};

export const SEAT_STATUS = {
  waiting: 'waiting for assignment',
  assigned: 'assigned, answering',
  sealed: 'sealed',
  attested: 'attested',
  empty: 'no answer, fee refunded',
  void: 'void',
};

/** why a seat is void (the API's void_reason). Only a proven cherry pick is a cheat; the rest are not */
export const VOID = {
  cherry_pick: { label: 'void, cherry pick proven', cheat: true, text: 'Void. Someone proved an earlier sealed answer for this seat under the same request commit that stated another letter. The clerk was slashed, the seat fee went back and this seat does not vote.' },
  redraw: { label: 'void, another sealed answer shown', cheat: false, text: 'Void. Another sealed answer for this seat was shown under the same request commit, without proof of a different letter. No cheat is proven: the seat fee went back, the clerk lost a small share of its bond to the Review Fund and this seat does not vote.' },
  notary_faulted: { label: 'void, its notary was faulted', cheat: false, text: 'Void. The notary that sealed this seat was faulted on Apostille, so its receipt no longer counts. The seat fee went back and this seat does not vote.' },
  attested: { label: 'void, reveals missing or split', cheat: false, text: 'Void. The clerks drawn for this attested seat did not reveal matching answers. The seat fee went back and this seat does not vote.' },
};
export const voidOf = r => VOID[String(r || '')] || { label: 'void', cheat: false, text: 'Void. This seat does not vote and its fee went back.' };

/** slots → a rough span in words, never a clock time ("about 40 minutes") */
export function span(slots) {
  const n = Number(slots);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = n * 0.4;
  if (s < 90) return `about ${Math.max(1, Math.round(s))} seconds`;
  const m = s / 60;
  if (m < 90) return `about ${Math.round(m)} minutes`;
  const h = m / 60;
  if (h < 36) return `about ${Math.round(h)} hours`;
  return `about ${Math.round(h / 24)} days`;
}

/** finality words for a finding given the indexer slot */
export function finality(f, slot) {
  if (!f) return '';
  if (f.status === 'final') return 'final';
  if (f.status === 'overturned') return 'overturned on review';
  if (f.status === 'no_finding') return 'no finding';
  if (f.status === 'provisional') {
    const left = Number(f.final_after_slot) - Number(slot);
    if (Number.isFinite(left) && left <= 0 && !f.review_pending) return 'final, the review window has passed';
    if (Number.isFinite(left) && left > 0) return `provisional, review window open (${int(left)} slots, ${span(left)})`;
    return 'provisional, review window open';
  }
  return String(f.status || '');
}

/** the case key a URL carries: base58, 32..44 chars */
export const isCaseKey = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || ''));

/** what the standard needs, measured against the FULL bench weight (audit FF-05: an empty or void seat counts against every
    option), with program/lib/bytes.mjs tally() as the reference */
export function need(std, total) {
  if (!total) return { n: 0, text: 'no seat on the bench' };
  if (std === 'beyond') return { n: total, text: `every seat of the bench: ${total} of ${total}` };
  if (std === 'clear') { const n = Math.ceil((total * 2) / 3); return { n, text: `at least two thirds of ${total} seats: ${n}` }; }
  const n = Math.floor(total / 2) + 1;
  return { n, text: `more than half of ${total} seats: ${n}` };
}
