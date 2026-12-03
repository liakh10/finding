// Replays every byte of the program's committed test/vectors.json (git HEAD, never the program agent's working tree).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as sdk from "../dist/index.js";

let V = null;
try {
  V = JSON.parse(execFileSync("git", ["show", "HEAD:program/test/vectors.json"], { cwd: new URL("../..", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
} catch {}
const t = V ? test : test.skip;
const enc = (s) => new TextEncoder().encode(s);
const hex = sdk.toHex;
const tplOf = (label) => {
  const x = V.templates.find((y) => y.label === label);
  return { ...x, provider_id: Number(x.provider_id), endpoint_id: Number(x.endpoint_id), max_tokens: Number(x.max_tokens) };
};
const str = (o) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

t("tags, rule text, limits", () => {
  assert.deepEqual(V.tags, sdk.TAGS);
  assert.equal(V.rule.text, sdk.RULE_TEXT_1);
  assert.equal(V.rule.answer_open, sdk.ANSWER_OPEN);
  assert.equal(V.rule.resp_open, sdk.RESP_OPEN);
  assert.equal(V.rule.resp_close, sdk.RESP_CLOSE);
  for (const [k, v] of Object.entries(V.limits)) assert.equal(sdk.LIMITS[k], Number(v), k);
});

t("templates: hash and model hash", async () => {
  for (const x of V.templates) {
    const tpl = tplOf(x.label);
    assert.equal(hex(await sdk.templateHash(tpl)), x.hash, x.label);
    assert.equal(hex(await sdk.modelHash(tpl.model)), x.model_hash);
  }
});

t("record bytes, record hash, prompt, escaped prompt", async () => {
  const c = V.case;
  const text = { question: c.question, options: c.options, record: c.record };
  assert.equal(hex(sdk.encodeRecord(text)), c.record_bytes);
  assert.deepEqual(sdk.decodeRecord(sdk.fromHex(c.record_bytes)), text);
  assert.equal(await sdk.recordHash(text), c.record_hash);
  assert.equal(sdk.encodeBase58(sdk.fromHex(c.key)), c.key_base58);
  const p = sdk.assemblePrompt(c.key_base58, text);
  assert.equal(new TextDecoder().decode(p), c.prompt_utf8);
  assert.equal(p.length, Number(c.prompt_len));
  const e = sdk.jsonEscape(p);
  assert.equal(e.length, Number(c.escaped_prompt_len));
  assert.equal(hex(await sdk.sha256(e)), c.escaped_prompt_sha256);
});

t("every seat: salt, request commit, response commit, letter, reasons hash", async () => {
  const c = V.case;
  const text = { question: c.question, options: c.options, record: c.record };
  const prompt = sdk.assemblePrompt(c.key_base58, text);
  for (const s of c.seats) {
    const tpl = tplOf(s.template);
    const si = V.salt_inputs;
    const salt = await sdk.seatSalt({ domain: si.domain, programId: si.program_id, case: c.key, seat: s.seat, clerk: s.clerk, secret: s.secret });
    assert.equal(hex(salt), s.salt, `seat ${s.seat} salt`);
    assert.equal(hex(await sdk.saltHash(salt)), s.salt_hash);
    const canon = sdk.canonicalRequest(tpl, prompt);
    assert.equal(canon.length, Number(s.canonical_request_len));
    assert.equal(hex(await sdk.requestCommit(salt, canon)), s.request_commit, `seat ${s.seat} request`);
    const resp = enc(s.response_utf8);
    assert.equal(hex(await sdk.responseCommit(salt, resp)), s.response_commit);
    const a = await sdk.locateAnswer(resp, tpl, c.options.length);
    assert.equal(a.ok, true, a.reason);
    assert.equal(a.option, s.answer.option);
    assert.equal(a.letter, s.answer.letter);
    assert.equal(a.text_start, s.answer.text_start);
    assert.equal(a.text_end, s.answer.text_end);
    assert.equal(a.reasons_hash, s.answer.reasons_hash);
  }
});

t("refusals carry the program's error names", async () => {
  for (const r of V.refusals) {
    const a = await sdk.locateAnswer(enc(r.response_utf8), tplOf(r.template), r.n_options);
    assert.equal(a.ok, false, r.label);
    assert.equal(a.error, r.error, r.label);
  }
});

t("a quoted locator inside the reasons does not count twice", async () => {
  const q = V.quoted_locator;
  const a = await sdk.locateAnswer(enc(q.response_utf8), tplOf("anthropic messages"), 3);
  assert.equal(a.option, q.option);
  assert.equal(a.reasons_hash, q.reasons_hash);
});

t("text rules", () => {
  for (const r of V.text_rules) assert.equal(sdk.textError(r.text, r.kind), r.error, `${r.kind}: ${JSON.stringify(r.text)}`);
});

t("tally", () => {
  for (const x of V.tally) {
    const r = sdk.tally(x.seats, x.standard, x.min_seats, x.n_options);
    const { reason, ...got } = r;
    assert.deepEqual(got, x.result, x.label);
  }
});

t("fees and payouts", () => {
  const F = V.fees;
  const params = F.params;
  const bench = [2_000_000, 8_000_000, 8_000_000];
  const court = [2_000_000, 8_000_000, 8_000_000, 8_000_000, 2_000_000, 2_000_000, 8_000_000];
  assert.deepEqual(str(sdk.caseFees({ seat_fees: bench, params })), F.case_paying);
  assert.deepEqual(str(sdk.caseFees({ seat_fees: bench, exempt: true, callback: true, params })), F.case_holder_exempt_with_callback);
  assert.deepEqual(str(sdk.caseFees({ seat_fees: [1_234_567, 7], params })), F.case_odd_rounding);
  assert.deepEqual(str(sdk.reviewDeposit({ court_seat_fees: court, case_seat_fees: 18_000_000, case_court_fee: 1_800_000, params })), F.review_deposit);
  assert.deepEqual(str(sdk.reviewDeposit({ court_seat_fees: court, case_seat_fees: 90_000_000, case_court_fee: 9_000_000, params })), F.review_deposit_big_case);
  for (const k of ["reward_small_fund", "reward_court_bound", "reward_cap_bound"]) assert.equal(String(sdk.reviewReward({ fund_free: F[k].fund_free, court_fee: F[k].court_fee, params })), F[k].reward, k);
  assert.deepEqual(str(sdk.upheldSplit({ stake: 50_000_001, clerks: 3, params })), F.upheld_3_clerks);
  assert.deepEqual(str(sdk.cheatSlash({ bond: 100_000_000, params })), F.cheat_small_bond);
  assert.deepEqual(str(sdk.cheatSlash({ bond: 5_000_000_000, params })), F.cheat_capped);
  assert.deepEqual(str(sdk.cheatSlash({ bond: 100_000_000, fee: 8_000_000, unclaimed: 3_000_000, params })), F.cheat_after_claim);
  assert.equal(String(sdk.missSlash({ bond: F.miss.bond, params })), F.miss.slash);
  assert.deepEqual(str(sdk.caseFees({ seat_fees: bench, review_slots: 0, params })), F.case_no_review_window);
  assert.deepEqual(str(sdk.caseFees({ seat_fees: bench, court_seat_fees: court, params })), F.case_court_bond);
  assert.deepEqual(str(sdk.overturnPay({ court_fees_spent: 38_000_000, reward: 36_000_000, finding_bond: 18_000_000, case_to_fund: 1_080_000 })), F.overturn_paid_by_bond);
  assert.deepEqual(str(sdk.overturnPay({ court_fees_spent: 2_000_000, reward: 1_000_000, finding_bond: 18_000_000, case_to_fund: 1_080_000 })), F.overturn_small);
  assert.deepEqual(str(sdk.attestedPay(8_000_001, 2)), F.attested_pay_2);
  assert.deepEqual(str(sdk.attestedPay(8_000_000, 3)), F.attested_pay_3);
});

t("cherry-pick evidence rule", () => {
  for (const x of V.cherry_pick) assert.equal(sdk.cherryEvidence(x), x.proves, x.label);
});

t("attested commit and seat draw", async () => {
  const a = V.attested;
  assert.equal(hex(await sdk.attestedCommit({ case: a.case, seat: a.seat, clerk: a.clerk, option: a.option, reasonsHash: a.reasons_hash, nonce: a.nonce })), a.commit);
  for (const d of V.draw.draws) assert.equal(await sdk.drawIndex(V.draw.slot_hash, V.draw.case, d.seat, d.k, d.len), d.index, JSON.stringify(d));
});

test("the clerk's committed templates hash like the program", async () => {
  const root = new URL("../..", import.meta.url).pathname;
  const git = (...a) => execFileSync("git", a, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString();
  const files = git("ls-tree", "--name-only", "HEAD", "templates/").split("\n").filter((f) => f.endsWith(".json") && !/(specs|vectors)\.json$/.test(f));
  assert.ok(files.length >= 3);
  let checked = 0;
  for (const f of files) {
    const t = JSON.parse(git("show", `HEAD:${f}`));
    if (t.close === undefined) continue; // FOF-TEMPLATE-1 file: the clerk regenerates with `close` (FOF-TEMPLATE-2)
    const tpl = { close: t.close, provider_id: Number(t.provider_id), endpoint_id: Number(t.endpoint_id), model: t.model, max_tokens: Number(t.max_tokens), prefix: t.prefix, suffix: t.suffix, locator: t.locator, stop_ok: t.stop_ok };
    assert.equal(hex(await sdk.templateHash(tpl)), t.template_hash, f);
    checked++;
  }
  console.log(`# committed templates checked: ${checked} of ${files.length}`);
});

test("the vendored Apostille SDK speaks the IDL pinned in finding/vendor/apostille (frozen interface)", async () => {
  const root = new URL("../..", import.meta.url).pathname;
  let pinned;
  try {
    pinned = JSON.parse(execFileSync("git", ["show", "HEAD:vendor/apostille/apostille.json"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString());
  } catch {
    return;
  }
  const { APOSTILLE_IDL } = await import("../dist/apostille/idl/index.js");
  assert.deepEqual(JSON.parse(JSON.stringify(APOSTILLE_IDL)), pinned);
});
