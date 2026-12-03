// The only data seam of the site: every page reads /v1/* through these functions (CONTRACT §9 owned by devx, the fields the
// site needs in §11). There is no client-side fixture: a page shows what /v1 returns, or an honest empty or unavailable state.
// (Local development can point /v1 at a fixture: node site/serve.mjs --fixtures.) Errors return null; a 404 returns
// { __missing: true }.

const cfg = (typeof window !== 'undefined' && window.FINDING) || {};
const API = String(cfg.API_BASE || '').replace(/\/$/, '');

async function get(path, { timeout = 8000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`${API}/v1${path}`, { signal: ctl.signal, headers: { accept: 'application/json' } });
    if (r.status === 404) return { __missing: true };
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const qs = q => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  return p.size ? `?${p}` : '';
};

export const stats = () => get('/stats');
export const cases = (q = {}) => get(`/cases${qs(q)}`);
export const caseOf = key => get(`/cases/${encodeURIComponent(key)}`);
export const census = () => get('/census');
export const clerks = () => get('/clerks');
export const benches = () => get('/benches');
export const templates = () => get('/templates');
export const status = () => get('/status');
export const cites = () => get('/cites');

/** the newest case with its seats (the home figure) */
export async function newest() {
  const list = await cases({ limit: 1 });
  if (!list) return null;
  const row = listOf(list)[0];
  if (!row) return { items: [] };
  const full = await caseOf(row.case);
  return full && !full.__missing ? full : null;
}

/** a list response's rows: devx names the array after the resource ({cases}, {clerks}, {benches}, {templates}, {cites}) */
export const listOf = r => {
  if (Array.isArray(r)) return r;
  if (!r || typeof r !== 'object') return [];
  for (const k of ['items', 'cases', 'clerks', 'benches', 'templates', 'cites', 'rows']) if (Array.isArray(r[k])) return r[k];
  return [];
};
