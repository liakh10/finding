// The /v1 router (CONTRACT §9): pure (request in, response out), so tests run it without a server. Reads the verifier's /state/*
// through a source (./_source.js) and maps it to the public shapes the site and agents read (§11): letters, grade and standard
// names, effective finality, seat reasons decoded from the posted response bytes and checked against reasons_hash.
// Never scans accounts; never touches keys.
import * as sdk from "../../sdk/dist/index.js";
import { prepareCase, x402Challenge, x402Settle, CaseInputError } from "./_cases.js";

export const API_VERSION = "1.0.0";
const PROVIDERS = { 1: "anthropic", 2: "openai", 3: "google", 4: "xai", 5: "openrouter" };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, x-payment",
  "access-control-expose-headers": "x-payment-response, x-finding-api",
  "access-control-max-age": "86400",
};
const cache = (s) => `public, max-age=0, s-maxage=${s}, stale-while-revalidate=${s * 6}`;
const LIST = cache(5);
const ITEM = cache(15);
const FINAL = "public, max-age=60, s-maxage=86400";

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(status, body, cacheControl = "no-store", extra = {}) {
  return {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": cacheControl, "x-finding-api": API_VERSION, ...extra },
    body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  };
}

export const ENDPOINTS = [
  "GET /v1",
  "GET /v1/stats",
  "GET /v1/cases",
  "GET /v1/cases/{case}",
  "GET /v1/findings/{case}",
  "GET /v1/findings/{case}/bundle",
  "GET /v1/census",
  "GET /v1/clerks",
  "GET /v1/clerks/{clerk}",
  "GET /v1/templates",
  "GET /v1/benches",
  "GET /v1/cites",
  "GET /v1/status",
  "GET /v1/events",
  "GET /v1/openapi.json",
  "POST /v1/cases/prepare",
  "POST /v1/cases",
];

// ---------------------------------------------------------------- rate limits (per IP token buckets, per instance)
const RATE = { read: { perMinute: 120, burst: 40 }, write: { perMinute: 10, burst: 5 } };
const buckets = new Map();
export function setRate(r) {
  Object.assign(RATE, r);
  buckets.clear();
}
function allow(ip, kind, now = Date.now()) {
  const k = `${kind}:${ip}`;
  const r = RATE[kind];
  const b = buckets.get(k) ?? { tokens: r.burst, at: now };
  b.tokens = Math.min(r.burst, b.tokens + ((now - b.at) / 60_000) * r.perMinute);
  b.at = now;
  buckets.set(k, b);
  if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// ---------------------------------------------------------------- mapping /state → /v1
export const letter = (o) => (o === null || o === undefined || o === 255 || o === "none" ? null : typeof o === "number" ? (sdk.LETTERS[o] ?? null) : o);
export const standardName = (s) => (typeof s === "number" ? (sdk.STANDARDS[s] ?? `standard#${s}`) : (s ?? null));
const gradeName = (g, kind) => (typeof g === "string" ? g : sdk.gradeLabel(g, kind));
const providerName = (id) => (typeof id === "string" ? id : (PROVIDERS[id] ?? (id === undefined ? null : `provider#${id}`)));
const isAddr = (s) => typeof s === "string" && sdk.isAddress(s);

function intParam(q, name, def, min, max) {
  if (q[name] === undefined || q[name] === "") return def;
  const n = Number(q[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, "bad_param", `${name} must be an integer in ${min}..${max}`);
  return n;
}

async function currentSlot(src) {
  const h = await src.get("health").catch(() => null);
  if (h?.slot !== undefined) return Number(h.slot);
  const s = await src.get("stats").catch(() => null);
  return s?.slot !== undefined ? Number(s.slot) : null;
}

/** provisional → final once slot ≥ final_after_slot with no open review (finality is derived, CONTRACT §8) */
function effective(status, finalAfter, reviewOpen, slot) {
  return sdk.effectiveStatus({ status, final_after_slot: finalAfter ?? undefined, review_open: reviewOpen }, slot ?? 0);
}

async function templatesByKey(src) {
  const t = await src.get("templates");
  const list = t?.templates ?? t ?? [];
  return Object.fromEntries(list.map((x) => [x.template, x]));
}

/** The reasons text of a seat: given by the feed, or decoded from the posted response bytes and checked against reasons_hash. */
async function seatReasons(seat, tpl, nOptions) {
  if (typeof seat.reasons === "string") return seat.reasons;
  if (!seat.response_b64 || !tpl?.locator || !tpl?.stop_ok) return null;
  try {
    const loc = await sdk.locateAnswer(sdk.fromBase64(seat.response_b64), tpl, nOptions);
    if (!loc.ok || loc.option !== seat.option) return null;
    if (seat.reasons_hash && loc.reasons_hash !== String(seat.reasons_hash).toLowerCase()) return null;
    return loc.reasons_text ?? null;
  } catch {
    return null;
  }
}

function findingView(c, f, slot) {
  if (!f) return null;
  const reviewOpen = !!(c?.review && !["tallied", "done", "closed"].includes(c.review.status));
  const opts = c?.options ?? [];
  return {
    case: c?.case ?? f.case,
    option: letter(f.option),
    label: f.label ?? (typeof f.option === "number" && f.option !== 255 ? (opts[f.option] ?? null) : null),
    status: effective(f.status, f.final_after_slot, reviewOpen, slot),
    standard: standardName(f.standard ?? c?.standard),
    standard_met: f.standard_met ?? null,
    votes: (f.weights ?? f.votes ?? []).slice(0, Math.max(opts.length, 2)),
    seated_weight: f.seated_weight ?? null,
    lowest_grade: gradeName(f.lowest_grade, f.lowest_kind),
    provisional_slot: f.provisional_slot ?? null,
    final_after_slot: f.final_after_slot ?? null,
    overturned_by: f.overturned_by ?? null,
  };
}

async function caseView(src, c, slot) {
  const tpls = await templatesByKey(src);
  const n = (c.options ?? []).length;
  const seats = [];
  for (const s of c.seats ?? []) {
    const tpl = tpls[s.template];
    const r = s.receipt ?? null;
    seats.push({
      index: s.index ?? s.seat,
      court: !!s.court,
      provider: providerName(s.provider_id ?? tpl?.provider_id),
      model: s.model ?? tpl?.model ?? null,
      template: s.template ?? null,
      weight: s.weight ?? 1,
      status: s.status ?? s.kind ?? "waiting",
      option: letter(s.option),
      grade: s.option === null || s.option === undefined || s.option === 255 ? null : gradeName(s.grade, s.kind),
      reasons: await seatReasons(s, tpl, n),
      reasons_hash: s.reasons_hash ?? null,
      receipt: r ? { id: r.id ?? r.leaf ?? null, notary: r.notary, batch_seq: r.batch_seq, leaf_index: r.leaf_index, leaf: r.leaf, request_commit: r.request_commit, response_commit: r.response_commit, before_slot: r.before_slot ?? null } : null,
      clerk: s.clerk ?? null,
      designated: s.designated ?? null,
      posted_slot: s.posted_slot ?? null,
      attested: s.attested ?? null,
    });
  }
  const finding = findingView(c, c.finding, slot);
  return {
    case: c.case,
    asker: c.asker,
    payer: c.payer ?? c.asker,
    bench_id: c.bench_id,
    bench_name: c.bench_name ?? null,
    standard: standardName(c.standard),
    status: finding ? finding.status : c.status,
    question: c.question,
    options: c.options,
    record: c.record_text ?? c.record ?? "",
    record_hash: c.record_hash ?? null,
    ask_slot: c.ask_slot ?? null,
    answer_end_slot: c.answer_end_slot ?? null,
    review_slots: c.review_slots ?? null,
    seats,
    finding,
    review: c.review ?? null,
    cites: c.cites ?? 0,
    fees: c.fees ?? null,
    events: c.events ?? undefined,
  };
}

function docketRow(r, slot) {
  const opts = r.options ?? [];
  const reviewOpen = !!r.review_open;
  return {
    case: r.case,
    asker: r.asker,
    bench_id: r.bench_id,
    standard: standardName(r.standard),
    question: r.question,
    options: opts,
    status: effective(r.status, r.final_after_slot, reviewOpen, slot),
    option: letter(r.option),
    label: typeof r.option === "number" && r.option !== 255 ? (opts[r.option] ?? null) : null,
    lowest_grade: gradeName(r.lowest_grade, r.lowest_kind),
    seats: r.seats,
    seats_answered: r.seats_answered,
    seat_votes: (r.seat_votes ?? []).map(letter),
    ask_slot: r.ask_slot,
    last_slot: r.last_slot,
  };
}

/** Everything `verifyFinding` needs offline (CONTRACT §10 finding-bundle-1), built from the feed (chain data) alone. */
async function bundleOf(src, c, programs) {
  const tpls = await templatesByKey(src);
  const seats = [];
  for (const s of c.seats ?? []) {
    const t = tpls[s.template];
    const r = s.receipt ?? {};
    const kind = s.kind ?? (s.status === "sealed" || s.status === "attested" ? s.status : s.option === 255 || s.option === null ? "empty" : "sealed");
    seats.push({
      seat: s.index ?? s.seat,
      clerk: s.clerk,
      kind,
      court: !!s.court,
      weight: s.weight ?? 1,
      template: t ? { address: t.template, provider_id: t.provider_id, endpoint_id: t.endpoint_id, model: t.model, prefix: t.prefix, suffix: t.suffix, locator: t.locator, stop_ok: t.stop_ok } : undefined,
      option: typeof s.option === "number" ? s.option : 255,
      grade: s.grade,
      reasons_hash: s.reasons_hash,
      receipt: r.bundle ?? (r.receipt_b64 ? { receipt_b64: r.receipt_b64, proof: r.proof, batch: r.batch } : undefined),
      response_b64: s.response_b64,
    });
  }
  return {
    format: sdk.FINDING_BUNDLE_FORMAT,
    program_id: programs.program,
    apostille_program_id: programs.apostille,
    case: c.case,
    text: { question: c.question, options: c.options, record: c.record_text ?? "" },
    record_hash: c.record_hash,
    standard: typeof c.standard === "number" ? c.standard : sdk.STANDARDS.indexOf(c.standard),
    min_seats: c.min_seats,
    rule_text: c.rule_text,
    seats,
    finding: { option: c.finding?.option ?? 255, status: c.finding?.status, weights: c.finding?.weights },
  };
}

function clerkView(c) {
  const caps = BigInt(c.caps ?? 0);
  return { ...c, providers: Object.entries(PROVIDERS).filter(([id]) => (caps >> BigInt(id)) & 1n).map(([, n]) => n) };
}

const need = async (p, what) => {
  const v = await p;
  if (v === null || v === undefined) throw new HttpError(404, "not_found", `no such ${what}`);
  return v;
};

/** Route one request. `ctx = { method, path, query, headers, body, source, openapi, env, ip }`. */
export async function handleV1(ctx) {
  const { method, query = {}, source: src, env = {} } = ctx;
  const path = ctx.path.replace(/\/+$/, "") || "/v1";
  const ip = ctx.ip ?? "?";
  if (method === "OPTIONS") return { status: 204, headers: { ...CORS }, body: "" };
  if (!["GET", "HEAD", "POST"].includes(method)) return json(405, { error: { code: "method_not_allowed", message: "GET, POST" } });
  if (!allow(ip, method === "POST" ? "write" : "read")) return json(429, { error: { code: "rate_limited", message: "slow down" } }, "no-store", { "retry-after": "5" });
  const programs = { program: env.FINDING_PROGRAM_ID ?? null, apostille: env.APOSTILLE_PROGRAM_ID ?? sdk.APOSTILLE_PROGRAM_ID };
  try {
    const seg = path.split("/").slice(2).map(decodeURIComponent); // ["cases", "<id>"]
    if (method === "POST") {
      if (seg[0] === "cases" && seg[1] === "prepare" && seg.length === 2) return json(200, await prepareCase(ctx.body, { env, source: src }));
      if (seg[0] === "cases" && seg.length === 1) {
        const pay = ctx.headers?.["x-payment"];
        if (!pay) {
          const ch = await x402Challenge(ctx.body, { env, source: src });
          return json(402, ch, "no-store");
        }
        const out = await x402Settle(ctx.body, pay, { env, source: src });
        return json(201, out.body, "no-store", { "x-payment-response": out.paymentResponse });
      }
      return json(404, { error: { code: "not_found", message: "no such route" } });
    }
    if (seg.length === 0) return json(200, { name: "Finding of Fact", version: API_VERSION, program: programs.program, apostille_program: programs.apostille, endpoints: ENDPOINTS }, ITEM);
    const slot = ["stats", "cases", "findings", "status"].includes(seg[0]) ? await currentSlot(src) : null;
    switch (seg[0]) {
      case "openapi.json":
        return json(200, ctx.openapi ?? {}, FINAL);
      case "stats": {
        const s = await need(src.get("stats"), "stats");
        const clerks = await src.get("clerks").catch(() => null);
        const byProvider = {};
        for (const c of clerks?.clerks ?? []) if (c.status === "active") for (const p of clerkView(c).providers) byProvider[p] = (byProvider[p] ?? 0) + 1;
        return json(200, { ...s, slot: slot ?? s.slot ?? null, clerks_by_provider: s.clerks_by_provider ?? byProvider }, ITEM);
      }
      case "cases": {
        if (seg.length === 1) {
          const limit = intParam(query, "limit", 25, 1, 100);
          if (query.asker && !isAddr(query.asker)) throw new HttpError(400, "bad_param", "asker must be a base58 address");
          if (query.status && !["open", "provisional", "final", "overturned", "no_finding"].includes(query.status)) throw new HttpError(400, "bad_param", "status: open|provisional|final|overturned|no_finding");
          const r = await src.get("cases", { status: query.status, bench: query.bench, asker: query.asker, limit: limit + 1, before: query.before });
          const rows = (r?.cases ?? []).map((x) => docketRow(x, slot));
          const more = rows.length > limit;
          return json(200, { cases: rows.slice(0, limit), next: more ? rows[limit - 1].case : null }, LIST);
        }
        if (!isAddr(seg[1])) throw new HttpError(400, "bad_param", "a case is a base58 address");
        const c = await need(src.get(`cases/${seg[1]}`), "case");
        const v = await caseView(src, c, slot);
        return json(200, v, v.finding?.status === "final" || v.finding?.status === "overturned" ? FINAL : ITEM);
      }
      case "findings": {
        if (!seg[1] || !isAddr(seg[1])) throw new HttpError(400, "bad_param", "a case is a base58 address");
        const c = await need(src.get(`cases/${seg[1]}`), "case");
        if (seg[2] === "bundle") return json(200, await bundleOf(src, c, programs), ITEM);
        if (seg.length > 2) break;
        const f = findingView(c, c.finding ?? (await src.get(`findings/${seg[1]}`)), slot);
        if (!f) throw new HttpError(404, "not_found", "no finding yet: the case is open");
        return json(200, f, f.status === "final" ? FINAL : ITEM);
      }
      case "census":
        return json(200, (await src.get("census")) ?? { pairs: [], overturned_by_template: [], no_finding_share: 0, latency_by_provider: {}, window: null }, cache(300));
      case "clerks": {
        if (seg[1]) {
          if (!isAddr(seg[1])) throw new HttpError(400, "bad_param", "a clerk is a base58 address");
          return json(200, clerkView(await need(src.get(`clerks/${seg[1]}`), "clerk")), ITEM);
        }
        const r = await src.get("clerks");
        return json(200, { clerks: (r?.clerks ?? []).map(clerkView) }, LIST);
      }
      case "templates": {
        const r = await src.get("templates");
        return json(200, { templates: (r?.templates ?? []).map((t) => ({ ...t, provider: providerName(t.provider_id) })) }, ITEM);
      }
      case "benches": {
        const r = await src.get("benches");
        return json(200, { benches: (r?.benches ?? []).map((b) => ({ ...b, min_grade: gradeName(b.min_grade), mode: ["sealed", "sealed-or-attested", "attested"][b.mode] ?? b.mode })) }, ITEM);
      }
      case "cites":
        return json(200, (await src.get("cites")) ?? { cites: [] }, LIST);
      case "events": {
        const after = intParam(query, "after", 0, 0, Number.MAX_SAFE_INTEGER);
        const limit = intParam(query, "limit", 100, 1, 500);
        return json(200, (await src.get("events", { after, limit })) ?? { events: [] }, LIST);
      }
      case "status": {
        const h = (await src.get("health").catch(() => null)) ?? {};
        const st = (await src.get("status").catch(() => null)) ?? {};
        const b = await src.get("benches").catch(() => null);
        const clerks = await src.get("clerks").catch(() => null);
        const byProvider = {};
        for (const c of clerks?.clerks ?? []) if (c.status === "active") for (const p of clerkView(c).providers) byProvider[p] = (byProvider[p] ?? 0) + 1;
        return json(200, { slot: h.slot ?? slot, lag_slots: h.lag_slots ?? null, chain_match: h.chain_match ?? null, mismatches: h.mismatches ?? [], program: st.program ?? programs.program, apostille_program: st.apostille_program ?? programs.apostille, notaries: st.notaries ?? [], clerks_by_provider: byProvider, benches: (b?.benches ?? []).map((x) => ({ id: x.bench_id, name: x.name, mode: ["sealed", "sealed-or-attested", "attested"][x.mode] ?? x.mode, status: x.status })) }, cache(10));
      }
    }
    return json(404, { error: { code: "not_found", message: "no such route" } });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: { code: e.code, message: e.message } });
    if (e instanceof CaseInputError) return json(e.status ?? 400, { error: { code: e.code, message: e.message, problems: e.problems } });
    if (e?.upstream) return json(502, { error: { code: "state_unavailable", message: "the indexer feed is not reachable" } });
    return json(500, { error: { code: "internal", message: "internal error" } });
  }
}
