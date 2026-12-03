// The /v1 router (CONTRACT §9): pure (request in, response out), so tests run it without a server. Reads the verifier's /state/*
// through a source (./_source.js) and maps it to the public shapes the site and agents read (§11): letters, grade and standard
// names, effective finality, seat reasons decoded from the posted response bytes and checked against reasons_hash.
// Never scans accounts; never touches keys.
import * as sdk from "../../sdk/dist/index.js";
import { prepareCase, x402Challenge, x402Settle, CaseInputError } from "./_cases.js";
import { templatesByHash } from "./_source.js";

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
// The verifier's /state views (indexer/lib/views.mjs) carry program codes and names; /v1 serves the public shapes of CONTRACT §11:
// option letters, grade and standard names, effective finality, seat reasons decoded from the posted bytes and checked.

export const letter = (o) => (o === null || o === undefined || o === 255 ? null : typeof o === "number" ? (sdk.LETTERS[o] ?? null) : o);
export const standardName = (s) => (typeof s === "number" ? (sdk.STANDARDS[s] ?? `standard#${s}`) : (s ?? null));
const gradeName = (g) => (typeof g === "string" ? g : sdk.gradeLabel(g));
const providerName = (id) => (typeof id === "string" ? id : (PROVIDERS[id] ?? (id === undefined || id === null ? null : `provider#${id}`)));
const isAddr = (s) => typeof s === "string" && sdk.isAddress(s);
const rows = (r, k) => r?.rows ?? r?.[k] ?? [];

function intParam(q, name, def, min, max) {
  if (q[name] === undefined || q[name] === "") return def;
  const n = Number(q[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, "bad_param", `${name} must be an integer in ${min}..${max}`);
  return n;
}

async function currentSlot(src) {
  const h = await src.get("health").catch(() => null);
  if (h) return Number(h.head_slot ?? h.slot);
  const s = await src.get("stats").catch(() => null);
  return s?.slot !== undefined ? Number(s.slot) : null;
}

/** template account → the bytes (committed templates/*.json by hash) + the public fields */
async function templateTable(src) {
  const files = templatesByHash();
  const out = {};
  for (const t of rows(await src.get("templates"), "templates")) {
    const f = t.hash ? files[t.hash] : null;
    out[t.template] = { ...t, provider: providerName(t.provider_id), file: f ? f.id : null, bytes: f ? { prefix: f.prefix, suffix: f.suffix, locator: f.locator, stop_ok: f.stop_ok, close: f.close ?? "" } : null };
  }
  return out;
}

/** The seat's reasons text, decoded from the posted response bytes and checked against reasons_hash and the recorded option. */
async function seatReasons(seat, ans, tpl, nOptions) {
  if (typeof seat.reasons === "string") return seat.reasons;
  if (!ans?.response_b64 || !tpl?.bytes) return null;
  try {
    const loc = await sdk.locateAnswer(sdk.fromBase64(ans.response_b64), tpl.bytes, nOptions);
    if (!loc.ok || loc.option !== seat.option) return null;
    if (seat.reasons_hash && loc.reasons_hash !== String(seat.reasons_hash).toLowerCase()) return null;
    return loc.reasons_text ?? null;
  } catch {
    return null;
  }
}

function reviewOpen(c) {
  return !!(c?.review && c.review.requested_slot !== null && c.review.requested_slot !== undefined && !c.review.result);
}

function findingView(c, f, slot) {
  if (!f) return null;
  const opts = c?.text?.options ?? [];
  const status = f.status_now ?? sdk.effectiveStatus({ status: f.status, final_after_slot: f.final_after_slot, review_open: reviewOpen(c) }, slot ?? 0);
  const opt = status === "overturned" ? (f.overturned_by?.option ?? null) : f.option;
  return {
    case: c?.case ?? f.case,
    option: letter(opt),
    label: typeof opt === "number" && opt !== 255 ? (opts[opt] ?? f.label ?? null) : null,
    status,
    standard: standardName(f.standard ?? c?.standard),
    standard_met: f.standard_met ?? (status === "no_finding" ? false : opt !== null && opt !== undefined),
    votes: (f.weights ?? []).slice(0, Math.max(opts.length, 2)),
    seated_weight: f.seated_weight ?? null,
    answered: f.answered ?? null,
    lowest_grade: gradeName(f.lowest_grade),
    provisional_slot: f.provisional_slot ?? null,
    final_after_slot: f.final_after_slot ?? null,
    original_option: status === "overturned" ? letter(f.option) : undefined,
    overturned_by: f.overturned_by ?? null,
    finding_account: f.finding ?? null,
  };
}

async function seatsView(list, { answers, tpls, nOptions, court, benchSeats = [] }) {
  const out = [];
  for (const s0 of list ?? []) {
    // attested (and unanswered) seats carry no template in their events: the bench's seat names it
    const s = s0.template ? s0 : { ...s0, template: benchSeats[s0.seat]?.template ?? null };
    const code = court ? sdk.COURT + s.seat : s.seat;
    const tpl = tpls[s.template];
    const ans = answers?.[String(code)];
    const voted = s.option !== null && s.option !== undefined && s.option !== 255;
    out.push({
      index: s.seat,
      code,
      court: !!court,
      provider: providerName(s.provider_id ?? tpl?.provider_id),
      model: s.model ?? tpl?.model ?? null,
      template: s.template ?? null,
      status: s.status === "open" ? (s.designated ? "assigned" : "waiting") : s.status,
      option: letter(s.option),
      grade: voted ? gradeName(s.grade) : null,
      reasons: voted ? await seatReasons(s, ans, tpl, nOptions) : null,
      reasons_hash: s.reasons_hash ?? null,
      receipt: s.receipt ? { id: s.receipt.leaf ?? null, notary: s.receipt.notary, batch_seq: s.receipt.batch_seq, leaf_index: s.receipt.leaf_index, leaf: s.receipt.leaf, request_commit: s.request_commit ?? null, response_commit: s.response_commit ?? null, before_slot: s.receipt.before_slot ?? null, witnessed: s.receipt.witnessed ?? null } : null,
      clerk: s.clerk ?? null,
      designated: s.designated ?? null,
      posted_slot: s.posted_slot ?? null,
      usage: s.usage ?? null,
      attested: s.attested?.length ? s.attested : undefined,
      void_reason: s.void_reason ?? undefined,
    });
  }
  return out;
}

async function caseView(src, c, slot) {
  const tpls = await templateTable(src);
  const answers = (await src.get(`cases/${c.case}/answers`).catch(() => null))?.seats ?? {};
  const n = c.text?.options?.length ?? c.n_options ?? 6;
  const finding = findingView(c, c.finding, slot);
  const review = c.review ? { ...c.review, seats: await seatsView(c.review.seats, { answers, tpls, nOptions: n, court: true }), result: c.review.result ? { ...c.review.result, original_option: letter(c.review.result.original_option), court_option: letter(c.review.result.court_option) } : null } : null;
  return {
    case: c.case,
    asker: c.asker,
    payer: c.payer ?? c.asker,
    bench_id: c.bench_id,
    bench_name: c.bench?.name ?? null,
    standard: standardName(c.standard),
    mode: c.mode ?? null,
    status: finding ? finding.status : (c.status_now ?? c.status),
    question: c.text?.question ?? null,
    options: c.text?.options ?? [],
    record: c.text?.record ?? null,
    record_hash: c.record_hash ?? null,
    ask_slot: c.ask_slot ?? null,
    answer_end_slot: c.answer_end_slot ?? null,
    review_slots: c.review_slots ?? null,
    seats: await seatsView(c.seats, { answers, tpls, nOptions: n, court: false, benchSeats: c.bench?.seats ?? [] }),
    finding,
    review,
    cites: c.cited ?? 0,
    callback: c.callback ?? null,
    fees: { seat_fees: c.seat_fees ?? "0", court_fee: c.court_fee ?? "0", fee_exempt: !!c.fee_exempt },
    money: c.money ?? null,
    events: c.events ?? [],
    partial: c.partial || undefined,
  };
}

async function docketRow(src, r, slot) {
  // the feed's row plus what the docket shows (options, seat votes, lowest grade), from the case view when the row lacks them
  let c = null;
  if (r.options === undefined || r.seat_votes === undefined) c = await src.get(`cases/${r.case}`).catch(() => null);
  const opts = r.options ?? c?.text?.options ?? [];
  const status = r.status;
  return {
    case: r.case,
    asker: r.asker,
    bench_id: r.bench_id,
    bench_name: r.bench ?? null,
    standard: standardName(r.standard),
    question: r.question,
    options: opts,
    status,
    option: letter(r.option),
    label: typeof r.option === "number" && r.option !== 255 ? (opts[r.option] ?? null) : null,
    lowest_grade: gradeName(r.lowest_grade ?? c?.finding?.lowest_grade ?? null),
    seats: r.seats,
    seats_answered: r.seats_answered,
    seat_votes: (r.seat_votes ?? c?.seats?.map((s) => s.option) ?? []).map(letter),
    review: r.review ?? null,
    overturned_by: r.overturned_by ?? c?.finding?.overturned_by ?? null,
    ask_slot: r.ask_slot,
    last_slot: r.last_slot,
  };
}

/** Everything `verifyFinding` needs offline (CONTRACT §10 finding-bundle-1), from the feed (chain data) alone. */
async function bundleOf(src, c, programs) {
  const tpls = await templateTable(src);
  const answers = (await src.get(`cases/${c.case}/answers`).catch(() => null))?.seats ?? {};
  const seats = [];
  for (const s of c.seats ?? []) {
    const t = tpls[s.template ?? c.bench?.seats?.[s.seat]?.template];
    const a = answers[String(s.seat)];
    const voted = s.option !== null && s.option !== undefined && s.option !== 255;
    seats.push({
      seat: s.seat,
      clerk: s.clerk,
      kind: s.kind ?? (voted ? "sealed" : "empty"),
      weight: s.weight ?? c.bench?.seats?.[s.seat]?.weight ?? 1,
      template: t?.bytes ? { address: t.template, provider_id: t.provider_id, endpoint_id: t.endpoint_id, model: t.model, max_tokens: t.max_tokens, ...t.bytes } : undefined,
      option: voted ? s.option : 255,
      grade: s.grade ?? 255,
      reasons_hash: s.reasons_hash ?? undefined,
      leaf: s.receipt?.leaf ?? undefined,
      salt: s.salt ?? undefined,
      secret: s.secret ?? undefined,
      receipt: a ? { receipt_hex: a.receipt_hex, proof: a.proof, epoch_proof: a.epoch_proof ?? null } : undefined,
      response_b64: a?.response_b64,
    });
  }
  return {
    format: sdk.FINDING_BUNDLE_FORMAT,
    program_id: programs.program,
    domain: programs.domain ?? undefined,
    apostille_program_id: programs.apostille,
    case: c.case,
    text: c.text ?? null,
    record_hash: c.record_hash,
    standard: typeof c.standard === "number" ? c.standard : sdk.STANDARDS.indexOf(c.standard),
    min_seats: c.bench?.min_seats ?? c.min_seats ?? 1,
    rule_text: sdk.RULE_TEXT_1,
    seats,
    finding: { option: c.finding?.option ?? 255, status: c.finding?.status ?? null, weights: c.finding?.weights ?? [] },
  };
}

function clerkView(c) {
  const caps = BigInt(c.caps ?? 0);
  return { ...c, providers: Object.entries(PROVIDERS).filter(([id]) => (caps >> BigInt(id)) & 1n).map(([, n]) => n) };
}

async function byProvider(src) {
  const out = {};
  for (const c of rows(await src.get("clerks").catch(() => null), "clerks")) if (c.status === "active") for (const p of clerkView(c).providers) out[p] = (out[p] ?? 0) + 1;
  return out;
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
  const programs = { program: env.FINDING_PROGRAM_ID ?? null, apostille: env.APOSTILLE_PROGRAM_ID ?? sdk.APOSTILLE_PROGRAM_ID, domain: env.FINDING_DOMAIN ?? null };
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
        return json(200, { ...s, slot: slot ?? s.slot ?? null, clerks_by_provider: s.clerks_by_provider ?? (await byProvider(src)) }, ITEM);
      }
      case "cases": {
        if (seg.length === 1) {
          const limit = intParam(query, "limit", 25, 1, 100);
          if (query.asker && !isAddr(query.asker)) throw new HttpError(400, "bad_param", "asker must be a base58 address");
          if (query.status && !["open", "asked", "assigned", "provisional", "final", "overturned", "no_finding", "closed"].includes(query.status)) throw new HttpError(400, "bad_param", "status: provisional|final|overturned|no_finding|asked|assigned|closed");
          const before = query.before === undefined || query.before === "" ? undefined : intParam(query, "before", 0, 0, Number.MAX_SAFE_INTEGER);
          const r = await src.get("cases", { status: query.status === "open" ? undefined : query.status, bench: query.bench, asker: query.asker, limit, before });
          let list = rows(r, "cases");
          if (query.status === "open") list = list.filter((x) => ["asked", "assigned"].includes(x.status));
          const out = [];
          for (const x of list) out.push(await docketRow(src, x, slot));
          const next = r?.next_before ?? r?.next ?? null;
          return json(200, { cases: out, next: next === null ? null : String(next) }, LIST);
        }
        if (!isAddr(seg[1])) throw new HttpError(400, "bad_param", "a case is a base58 address");
        if (seg.length > 2) break;
        const c = await need(src.get(`cases/${seg[1]}`), "case");
        const v = await caseView(src, c, slot);
        return json(200, v, v.finding?.status === "final" ? FINAL : ITEM);
      }
      case "findings": {
        if (!seg[1] || !isAddr(seg[1])) throw new HttpError(400, "bad_param", "a case is a base58 address");
        if (seg[2] === "bundle" && seg.length === 3) {
          const c = await need(src.get(`cases/${seg[1]}`), "case");
          return json(200, await bundleOf(src, c, programs), ITEM);
        }
        if (seg.length > 2) break;
        const c = await need(src.get(`cases/${seg[1]}`), "case");
        const f = findingView(c, c.finding, slot);
        if (!f) throw new HttpError(404, "not_found", "no finding yet: the case is open");
        return json(200, f, f.status === "final" ? FINAL : ITEM);
      }
      case "census":
        return json(200, (await src.get("census", { from_slot: query.from_slot, to_slot: query.to_slot })) ?? { pairs: [], overturned_by_template: [], no_finding_share: 0, latency_by_provider: {}, window: null }, cache(300));
      case "clerks": {
        if (seg[1]) {
          if (!isAddr(seg[1])) throw new HttpError(400, "bad_param", "a clerk is a base58 address");
          return json(200, clerkView(await need(src.get(`clerks/${seg[1]}`), "clerk")), ITEM);
        }
        return json(200, { clerks: rows(await src.get("clerks"), "clerks").map(clerkView) }, LIST);
      }
      case "templates": {
        const t = await templateTable(src);
        return json(200, { templates: Object.values(t).map(({ bytes, ...x }) => ({ ...x, prefix: bytes?.prefix ?? null, suffix: bytes?.suffix ?? null, locator: bytes?.locator ?? null, stop_ok: bytes?.stop_ok ?? null, close: bytes?.close ?? null })) }, ITEM);
      }
      case "benches":
        return json(200, { benches: rows(await src.get("benches"), "benches").map((b) => ({ ...b, min_grade: gradeName(b.min_grade), mode: typeof b.mode === "number" ? sdk.MODES[b.mode] : String(b.mode).replace(/_/g, "-") })) }, ITEM);
      case "cites":
        return json(200, { cites: rows(await src.get("cites"), "cites") }, LIST);
      case "events": {
        const after = intParam(query, "after", 0, 0, Number.MAX_SAFE_INTEGER);
        const limit = intParam(query, "limit", 100, 1, 500);
        const r = await src.get("events", { after, limit });
        return json(200, { events: rows(r, "events"), last: r?.last ?? null, gap: r?.gap ?? false }, LIST);
      }
      case "status": {
        const h = (await src.get("health").catch(() => null)) ?? {};
        const b = rows(await src.get("benches").catch(() => null), "benches");
        return json(200, { slot: h.head_slot ?? h.slot ?? slot, indexed_slot: h.slot ?? null, lag_slots: h.lag_slots ?? null, chain_match: h.chain_match ?? null, mismatches: h.mismatches ?? [], program: h.program_id ?? programs.program, apostille_program: programs.apostille, notaries: [], clerks_by_provider: await byProvider(src), benches: b.map((x) => ({ id: x.bench_id, name: x.name, mode: typeof x.mode === "number" ? sdk.MODES[x.mode] : String(x.mode).replace(/_/g, "-"), status: x.status })) }, cache(10));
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
