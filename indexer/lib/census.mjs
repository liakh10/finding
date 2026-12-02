/* The bench census (CONTRACT §8 /state/census), computed from sealed seats only (attested and void seats never count):
   - pairs: for every case (and every Full Court panel separately), every pair of sealed seats, keyed by the two templates' model
     strings (sorted) and again by the two reported-version hashes (named when the Apostille log gave us the string);
   - overturned_by_template: in decided reviews, how often each bench seat's model stood against the Full Court;
   - no_finding_share: tallied cases that ended with no finding;
   - latency_by_provider: slots from the seat's assignment to its sealed post, p50 and p90, by the template's provider.
   Windows by slot: `from_slot` / `to_slot` filter on the seat's posted slot. */

export const PROVIDER = { 1: 'anthropic', 2: 'openai', 3: 'google', 4: 'xai', 5: 'openrouter' };

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

export function census(state, { from_slot = 0, to_slot = Infinity, versions = {} } = {}) {
  const model = t => state.templates[t]?.model ?? `template:${t}`;
  const provider = t => PROVIDER[state.templates[t]?.provider_id] ?? (state.templates[t] ? `provider_${state.templates[t].provider_id}` : 'unknown');
  const version = h => (h ? versions[h] ?? `sha256:${h.slice(0, 12)}` : 'unknown');
  const inWin = s => s.posted_slot !== null && s.posted_slot >= from_slot && s.posted_slot <= to_slot;
  const sealed = list => (list || []).filter(s => s.status === 'sealed' && s.option !== null && inWin(s));

  const pairs = new Map(), vpairs = new Map();
  const bump = (m, a, b, agree) => {
    const [x, y] = a <= b ? [a, b] : [b, a];
    const k = `${x}\u0000${y}`;
    const e = m.get(k) || { a: x, b: y, both: 0, agree: 0 };
    e.both++; if (agree) e.agree++;
    m.set(k, e);
  };
  const lat = {};
  let seats = 0, tallied = 0, none = 0;
  const over = {};
  const perModel = {};

  for (const c of Object.values(state.cases)) {
    for (const panel of [c.seats, c.review?.seats]) {
      const ss = sealed(panel);
      seats += ss.length;
      for (let i = 0; i < ss.length; i++) {
        const m = model(ss[i].template);
        const pm = perModel[m] || (perModel[m] = { model: m, seats: 0 });
        pm.seats++;
        for (let j = i + 1; j < ss.length; j++) {
          bump(pairs, m, model(ss[j].template), ss[i].option === ss[j].option);
          bump(vpairs, version(ss[i].model_reported_hash), version(ss[j].model_reported_hash), ss[i].option === ss[j].option);
        }
        if (ss[i].assigned_slot !== null && ss[i].posted_slot !== null) {
          const p = provider(ss[i].template);
          (lat[p] ||= []).push(ss[i].posted_slot - ss[i].assigned_slot);
        }
      }
    }
    if (c.finding && c.finding.tally_slot >= from_slot && c.finding.tally_slot <= to_slot) {
      tallied++;
      if (c.finding.status === 'no_finding') none++;
    }
    const res = c.review?.result;
    if (res && res.court_option !== null && res.slot >= from_slot && res.slot <= to_slot) {
      for (const s of c.seats.filter(x => x.status === 'sealed' && x.option !== null)) {
        const m = model(s.template);
        const e = over[m] || (over[m] = { model: m, reviewed: 0, against_court: 0 });
        e.reviewed++;
        if (s.option !== res.court_option) e.against_court++;
      }
    }
  }
  const rate = e => ({ ...e, rate: e.both ? e.agree / e.both : null });
  return {
    window: { from_slot: from_slot === 0 ? null : from_slot, to_slot: to_slot === Infinity ? null : to_slot, seats },
    pairs: [...pairs.values()].map(rate).sort((x, y) => y.both - x.both || (x.a + x.b).localeCompare(y.a + y.b)),
    version_pairs: [...vpairs.values()].map(rate).sort((x, y) => y.both - x.both || (x.a + x.b).localeCompare(y.a + y.b)),
    overturned_by_template: Object.values(over).map(e => ({ ...e, rate: e.reviewed ? e.against_court / e.reviewed : null })).sort((x, y) => (y.rate ?? 0) - (x.rate ?? 0)),
    no_finding_share: tallied ? none / tallied : null, tallied, no_finding: none,
    latency_by_provider: Object.fromEntries(Object.entries(lat).map(([p, v]) => { v.sort((a, b) => a - b); return [p, { seats: v.length, p50: pct(v, 50), p90: pct(v, 90) }]; })),
    models: Object.values(perModel).sort((x, y) => y.seats - x.seats),
  };
}
