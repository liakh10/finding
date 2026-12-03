// Shared page behaviour: the header link row (X button only when X is set, the $FACT chip), the phone menu, copy buttons,
// ?theme=light|dark for checks and screenshots.
const cfg = (typeof window !== 'undefined' && window.FINDING) || {};
const X_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77zm-1.08 16.2h1.7L7.4 4.7H5.57z"/></svg>';

export async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  if (btn) {
    const was = btn.textContent;
    btn.textContent = 'Copied'; btn.classList.add('done');
    setTimeout(() => { btn.textContent = was; btn.classList.remove('done'); }, 1400);
  }
}

/** the header link row: the X button only when X is set; $FACT shows SOON with no copy button until the CA exists, then the
    full address on one line with a copy button */
export function linksHTML(cfg) {
  const parts = [];
  const x = String(cfg.X || '').trim();
  if (x) parts.push(`<a class="ico" href="${x}" target="_blank" rel="noopener" aria-label="Finding of Fact on X">${X_ICON}</a>`);
  const ca = String(cfg.CA || '').trim();
  if (!ca || ca.toUpperCase() === 'SOON') parts.push('<span class="ca soon"><span class="k">$FACT</span><b>SOON</b></span>');
  else parts.push(`<span class="ca"><span class="k">$FACT</span><code>${ca}</code><button class="btn-copy" type="button" data-copy="${ca}" aria-label="Copy the contract address">Copy</button></span>`);
  return parts.join('');
}

function links() {
  const box = document.querySelector('[data-links]');
  if (box) box.innerHTML = linksHTML(cfg);
  const ca = String(cfg.CA || '').trim();
  if (ca && ca.toUpperCase() !== 'SOON') document.body.classList.add('ca-live');
}

if (typeof document !== 'undefined') document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (b) { copy(b.dataset.copy, b); return; }
  const c = e.target.closest('.code-copy');
  if (c) { copy(c.parentElement.querySelector('code').textContent, c); return; }
  const m = e.target.closest('[data-menu]');
  if (m) {
    const open = document.body.classList.toggle('menu-open');
    m.setAttribute('aria-expanded', String(open));
  }
});

if (typeof document !== 'undefined') links();

if (typeof location !== 'undefined') {
  const t = new URLSearchParams(location.search).get('theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
}
