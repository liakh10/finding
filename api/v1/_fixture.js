// A real indexer state (indexer/lib/fold.mjs `apply` over CONTRACT §8 events) for two synthetic cases from sdk/fixtures: one
// finding under `clear`, one split bench under `beyond`; plus the answers map (receipt bytes, proof, response bytes per seat) the
// indexer writes from the write_answer_chunk data. Used by the API/MCP/CLI tests and the site before the local stack runs.
import { emptyState, apply } from "../../indexer/lib/fold.mjs";
import * as sdk from "../../sdk/dist/index.js";

// built at load time from the same generator as sdk/fixtures/*.json, so it always matches the templates on disk
const { makeFixture } = await import("../../sdk/fixtures/make.mjs");
const key = (n) => sdk.encodeBase58(new Uint8Array(32).fill(n));
export const FIXTURE_ASKER = key(8);
export const FIXTURE_CITER = key(6);

export async function fixtureState() {
  const a = await makeFixture();
  const s = await makeFixture({ standard: "beyond", caseN: 5 });
  const state = emptyState(a.program_id);
  let slot = 100;
  const ev = (name, data, step = 1) => {
    slot += step;
    apply(state, { name, data }, { slot, sig: `fixture${slot}` });
  };
  ev("ConfigInitialized", { admin: key(1), treasury: key(2), apostille_program: a.apostille_program_id, root_mint: key(3) });
  const tplAddr = {};
  for (const x of a.seats) {
    const t = x.template;
    const addr = key(40 + t.provider_id);
    tplAddr[t.id] = addr;
    ev("TemplateProposed", { template: addr, hash: t.template_hash, provider_id: t.provider_id, endpoint_id: t.endpoint_id, model: t.model, max_tokens: t.max_tokens, active_after_slot: 0 });
    ev("TemplateActivated", { template: addr });
  }
  ev("BenchProposed", { bench_id: 1, name: "Bench of Three", templates: a.seats.map((x) => tplAddr[x.template.id]), weights: [1, 1, 1], seat_fees: [6_000_000, 6_000_000, 6_000_000], min_grade: 1, mode: 0, min_seats: 2, review_bench: 2, active_after_slot: 0 });
  ev("BenchActivated", { bench_id: 1 });
  for (const x of a.seats) ev("ClerkRegistered", { clerk: x.clerk, owner: x.clerk, bond: 100_000_000, caps: 1 << x.template.provider_id });

  const answers = {};
  const play = (b, n) => {
    const std = typeof b.standard === "number" ? b.standard : sdk.STANDARD[b.standard];
    ev("CaseAsked", { case: b.case, asker: FIXTURE_ASKER, payer: FIXTURE_ASKER, nonce: n, record: key(60 + n), record_hash: b.record_hash, bench_id: 1, standard: std, n_options: b.text.options.length, seats: b.seats.length, mode: 0, answer_end_slot: slot + 1500, review_slots: 9000, seat_fees: 18_000_000, court_fee: 1_800_000, fee_exempt: false, callback: null }, 10);
    const c = state.cases[b.case];
    c.text = { ...b.text };
    ev("SeatsAssigned", { case: b.case, court: false, clerks: b.seats.map((x) => x.clerk), designated_until_slot: slot + 750, cranker: key(9), crank_fee: 20000 }, 2);
    answers[b.case] = {};
    for (const x of b.seats) {
      const r = x.receipt.receipt;
      ev("SealedAnswerPosted", { case: b.case, seat: x.seat, court: false, clerk: x.clerk, designated: true, template: tplAddr[x.template.id], option: x.option, grade: x.grade, notary: r.notary, batch_seq: r.batch_seq, leaf_index: r.leaf_index, leaf: x.receipt.leaf, before_slot: slot, witnessed: false, request_commit: r.request_commit, response_commit: r.response_commit, model_reported_hash: "00".repeat(32), reasons_hash: x.reasons_hash, usage_in: r.usage_in, usage_out: r.usage_out }, 20);
      // program v2: the seat keeps its salt (and the revealed secret) after the post
      Object.assign(c.seats[x.seat], { salt: x.salt, secret: x.secret });
      answers[b.case][String(x.seat)] = { receipt_hex: sdk.toHex(sdk.apostille.encodeReceipt(r)), proof: x.receipt.proof.path, epoch_proof: null, response_b64: x.response_b64, sig: `fixture${slot}`, clerk: x.clerk };
      ev("SeatPaid", { case: b.case, seat: x.seat, court: false, clerk: x.clerk, amount: 6_000_000 });
    }
    const t = sdk.tally(b.seats.map((x) => ({ option: x.option, weight: x.weight, grade: x.grade })), b.standard, b.min_seats, b.text.options.length);
    ev("CaseTallied", { case: b.case, finding: key(70 + n), option: t.option, status: t.option === sdk.NONE ? 4 : 1, standard: std, weights: t.weights, seated_weight: t.seated, answered: t.answered, lowest_grade: t.lowest_grade, provisional_slot: slot + 1, final_after_slot: slot + 9001, refunded: 0, to_review_fund: 1_080_000, to_treasury: 720_000, cranker: key(9), crank_fee: 20000 }, 5);
  };
  play(s, 1);
  play(a, 2);
  ev("Cited", { case: a.case, finding: key(72), by: FIXTURE_CITER, status: 1 }, 3);
  ev("Cited", { case: a.case, finding: key(72), by: FIXTURE_CITER, status: 1 }, 3);
  state.head_slot = slot + 10;
  state.chain_match = true;
  state.pools = { review_fund: "2160000" };
  return { state, answers, cases: [a.case, s.case], domain: a.domain, program_id: a.program_id, apostille_program_id: a.apostille_program_id };
}
