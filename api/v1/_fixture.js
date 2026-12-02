// The /state map built from sdk/fixtures (two synthetic cases: one finding under `clear`, one split bench under `beyond`), shaped
// like the verifier's /state/* (CONTRACT §8). Used by the API/MCP/CLI tests and by the site before the local stack runs.
import fs from "node:fs";
import * as sdk from "../../sdk/dist/index.js";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../../sdk/fixtures/${f}`, import.meta.url), "utf8"));

function caseState(b, { askSlot, status, finalAfter, cites = 0 }) {
  const seats = b.seats.map((s) => {
    const r = s.receipt.receipt;
    return {
      index: s.seat,
      court: false,
      designated: true,
      clerk: s.clerk,
      template: `tpl-${s.template.provider_id}-${s.template.endpoint_id}`,
      provider_id: s.template.provider_id,
      endpoint_id: s.template.endpoint_id,
      model: s.template.model,
      weight: s.weight,
      kind: s.kind,
      status: s.kind,
      option: s.option,
      grade: s.grade,
      reasons_hash: s.reasons_hash,
      response_b64: s.response_b64,
      receipt: {
        id: s.receipt.leaf,
        notary: r.notary,
        batch_seq: r.batch_seq,
        leaf_index: r.leaf_index,
        leaf: s.receipt.leaf,
        before_slot: String(askSlot + 40),
        request_commit: r.request_commit,
        response_commit: r.response_commit,
        bundle: s.receipt,
      },
      posted_slot: String(askSlot + 40 + s.seat),
    };
  });
  const t = sdk.tally(b.seats.map((s) => ({ option: s.option, weight: s.weight, grade: s.grade })), b.standard, b.min_seats, b.text.options.length);
  return {
    case: b.case,
    asker: sdk.encodeBase58(new Uint8Array(32).fill(8)),
    payer: sdk.encodeBase58(new Uint8Array(32).fill(8)),
    bench_id: 1,
    bench_name: "Bench of Three",
    standard: sdk.STANDARDS.indexOf(b.standard),
    min_seats: b.min_seats,
    mode: 0,
    status,
    ask_slot: String(askSlot),
    answer_end_slot: String(askSlot + 1500),
    review_slots: "9000",
    record_hash: b.record_hash,
    question: b.text.question,
    options: b.text.options,
    record_text: b.text.record,
    rule_text: b.rule_text,
    seats,
    finding: {
      option: t.option,
      status,
      standard_met: t.standard_met,
      weights: t.weights,
      seated_weight: t.seated,
      lowest_grade: t.lowest_grade,
      provisional_slot: String(askSlot + 60),
      final_after_slot: String(finalAfter),
      overturned_by: null,
    },
    review: null,
    cites,
    fees: { seat_fees: "18000000", court_fee: "1800000" },
  };
}

export async function fixtureState() {
  const a = read("finding-bundle.json");
  const s = read("finding-bundle-split.json");
  // the split fixture shares the case key; give it its own
  s.case = sdk.encodeBase58(new Uint8Array(32).fill(5));
  const ca = caseState(a, { askSlot: 1000, status: "provisional", finalAfter: 10060, cites: 2 });
  const cs = caseState(s, { askSlot: 900, status: "no_finding", finalAfter: 960 });
  const templates = Object.values(
    Object.fromEntries(
      a.seats.map((x) => [
        x.template.model,
        {
          template: `tpl-${x.template.provider_id}-${x.template.endpoint_id}`,
          provider_id: x.template.provider_id,
          endpoint_id: x.template.endpoint_id,
          model: x.template.model,
          max_tokens: 400,
          prefix: x.template.prefix,
          suffix: x.template.suffix,
          locator: x.template.locator,
          stop_ok: x.template.stop_ok,
          status: "active",
          active_after_slot: "0",
        },
      ]),
    ),
  );
  const row = (c) => ({ case: c.case, asker: c.asker, bench_id: c.bench_id, standard: c.standard, question: c.question.slice(0, 140), status: c.status, seats_answered: c.seats.length, seats: c.seats.length, option: c.finding.option, ask_slot: c.ask_slot, last_slot: c.seats.at(-1).posted_slot, options: c.options, seat_votes: c.seats.map((x) => x.option), lowest_grade: c.finding.lowest_grade });
  const clerks = [...ca.seats, ...cs.seats].reduce((m, x) => {
    const c = (m[x.clerk] ??= { clerk: x.clerk, owner: x.clerk, bond: "100000000", caps: String(1 << x.provider_id), answered: 0, on_time: 0, earned: "0", cheats: 0, misses: 0, status: "active" });
    c.answered++;
    c.on_time++;
    c.earned = String(BigInt(c.earned) + 6000000n);
    return m;
  }, {});
  const map = {
    health: { cursor: "fixture", slot: 2000, lag_slots: 0, events: 12, chain_match: true, mismatches: [] },
    stats: {
      findings: { final: 0, provisional: 1, overturned: 0, no_finding: 1 },
      seats: { sealed_a: 0, sealed_b: 6, attested: 0, void: 0 },
      lamports_to_clerks: "36000000",
      reviews: 0,
      overturned: 0,
      cites: 2,
      citing_programs: 1,
      clerks_active: Object.keys(clerks).length,
      cheats: 0,
      review_fund: { balance: "2160000", paid: "0" },
      cases: 2,
      slot: 2000,
    },
    cases: { cases: [row(ca), row(cs)] },
    [`cases/${ca.case}`]: ca,
    [`cases/${cs.case}`]: cs,
    [`findings/${ca.case}`]: { case: ca.case, ...ca.finding, label: ca.options[ca.finding.option] ?? null, standard: ca.standard },
    [`findings/${cs.case}`]: { case: cs.case, ...cs.finding, label: null, standard: cs.standard },
    clerks: { clerks: Object.values(clerks) },
    ...Object.fromEntries(Object.values(clerks).map((c) => [`clerks/${c.clerk}`, c])),
    templates: { templates },
    benches: { benches: [{ bench_id: 1, name: "Bench of Three", seats: templates.map((t) => ({ template: t.template, weight: 1, seat_fee: "6000000" })), min_grade: 1, mode: 0, min_seats: 2, review_bench: 2, status: "active", active_after_slot: "0" }] },
    census: { pairs: [{ a: "claude-haiku-5-5", b: "gpt-5-nano", both: 2, agree: 2 }, { a: "claude-haiku-5-5", b: "gemini-3-flash-lite", both: 2, agree: 0 }, { a: "gpt-5-nano", b: "gemini-3-flash-lite", both: 2, agree: 0 }], overturned_by_template: [], no_finding_share: 0.5, latency_by_provider: { anthropic: { p50: 40, p90: 40 }, openai: { p50: 41, p90: 41 }, google: { p50: 42, p90: 42 } }, window: { from_slot: "900", to_slot: "2000", seats: 6 } },
    cites: { cites: [{ program: sdk.encodeBase58(new Uint8Array(32).fill(6)), cites: 2, last_slot: "1500" }] },
    events: { events: [{ n: 1, sig: "fixture", slot: 900, name: "CaseAsked", data: { case: cs.case } }, { n: 2, sig: "fixture", slot: 1000, name: "CaseAsked", data: { case: ca.case } }] },
    status: { program: a.program_id, apostille_program: a.apostille_program_id, notaries: [{ key: a.seats[0].receipt.receipt.notary, grade: "B", reachable: true }] },
  };
  return map;
}
