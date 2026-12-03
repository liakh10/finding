import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { handleV1, setRate, ENDPOINTS } from "../_core.js";
import { memorySource } from "../_source.js";
import { fixtureState } from "../_fixture.js";
import { serveV1 } from "../_http.js";
import * as sdk from "../../../sdk/dist/index.js";

const openapi = JSON.parse(fs.readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
const fx = await fixtureState();
const state = fx;
const source = memorySource(fx);
const env = { FINDING_PROGRAM_ID: fx.program_id, FINDING_DOMAIN: fx.domain };
const get = async (path, query = {}) => {
  const r = await handleV1({ method: "GET", path, query, source, openapi, env, ip: "t" });
  return { ...r, json: r.body ? JSON.parse(r.body) : null };
};
const [A, S] = fx.cases;
setRate({ read: { perMinute: 1e6, burst: 1e6 }, write: { perMinute: 1e6, burst: 1e6 } });

test("every documented endpoint is in the OpenAPI document", () => {
  for (const e of ENDPOINTS) {
    const [m, p] = e.split(" ");
    assert.ok(openapi.paths[p]?.[m.toLowerCase()], e);
  }
});

test("GET /v1 and /v1/stats (slot + clerks_by_provider)", async () => {
  const i = await get("/v1");
  assert.equal(i.status, 200);
  assert.equal(i.json.program, env.FINDING_PROGRAM_ID);
  const s = await get("/v1/stats");
  assert.equal(s.json.slot, fx.state.head_slot);
  assert.deepEqual(s.json.clerks_by_provider, { anthropic: 1, openai: 1, google: 1 });
  assert.equal(s.json.lamports_to_clerks, "36000000");
});

test("docket rows carry letters, names and seat votes; paging", async () => {
  const r = await get("/v1/cases");
  assert.equal(r.status, 200);
  const [a, s] = r.json.cases;
  assert.equal(a.option, "A");
  assert.equal(a.label, "Yes");
  assert.equal(a.standard, "clear");
  assert.equal(a.lowest_grade, "B");
  assert.deepEqual(a.seat_votes, ["A", "A", "B"]);
  assert.equal(s.option, null);
  assert.equal(s.status, "no_finding");
  const p1 = await get("/v1/cases", { limit: "1" });
  assert.equal(p1.json.cases.length, 1);
  assert.equal(p1.json.cases[0].case, A);
  assert.match(p1.json.next, /^[0-9]+$/);
  const p2 = await get("/v1/cases", { limit: "1", before: p1.json.next });
  assert.equal(p2.json.cases[0].case, S);
  assert.equal(p2.json.next, null);
  assert.equal((await get("/v1/cases", { limit: "0" })).status, 400);
  assert.equal((await get("/v1/cases", { status: "won" })).status, 400);
  assert.equal((await get("/v1/cases", { status: "no_finding" })).json.cases.length, 1);
});

test("a case: seats with provider, model, letters, grades, reasons decoded and checked, receipts", async () => {
  const r = await get(`/v1/cases/${A}`);
  assert.equal(r.status, 200);
  const c = r.json;
  assert.equal(c.seats.length, 3);
  assert.deepEqual(c.seats.map((x) => x.provider), ["anthropic", "openai", "google"]);
  assert.equal(c.seats[0].model, "claude-haiku-5-5");
  assert.equal(c.seats[0].option, "A");
  assert.equal(c.seats[0].grade, "B");
  assert.equal(c.seats[0].reasons, 'The record says "paid in full" on the invoice.');
  assert.equal(c.seats[2].reasons, "The record is unclear.");
  assert.match(c.seats[0].receipt.request_commit, /^[0-9a-f]{64}$/);
  assert.equal(c.finding.option, "A");
  assert.equal(c.finding.label, "Yes");
  assert.equal(c.finding.status, "provisional");
  assert.equal(c.record.includes("paid in full"), true);
});

test("reasons are withheld when the response bytes do not match reasons_hash", async () => {
  const st = structuredClone(fx);
  st.state.cases[A].seats[0].reasons_hash = "00".repeat(32);
  const r = await handleV1({ method: "GET", path: `/v1/cases/${A}`, query: {}, source: memorySource(st), openapi, env, ip: "t" });
  assert.equal(JSON.parse(r.body).seats[0].reasons, null);
});

test("a seat without a template in its events (attested, unanswered) takes the bench seat's template", async () => {
  const st = structuredClone(fx);
  st.state.cases[A].seats[2].template = null;
  st.state.cases[A].seats[2].kind = "attested";
  const r = await handleV1({ method: "GET", path: `/v1/cases/${A}`, query: {}, source: memorySource(st), openapi, env, ip: "t" });
  const seat = JSON.parse(r.body).seats[2];
  assert.equal(seat.provider, "google");
  assert.equal(seat.model, "gemini-3.8-flash");
});

test("finding: effective finality from the slot", async () => {
  const f = await get(`/v1/findings/${A}`);
  assert.equal(f.json.status, "provisional");
  const st = structuredClone(fx);
  st.state.head_slot = 20000;
  st.state.slot = 20000;
  const r = await handleV1({ method: "GET", path: `/v1/findings/${A}`, query: {}, source: memorySource(st), openapi, env, ip: "t" });
  assert.equal(JSON.parse(r.body).status, "final");
  assert.match(r.headers["cache-control"], /s-maxage=86400/);
});

test("the bundle from the API verifies offline with the SDK", async () => {
  const b = await get(`/v1/findings/${A}/bundle`);
  assert.equal(b.status, 200);
  const v = await sdk.verifyFinding(b.json);
  assert.equal(v.ok, true, JSON.stringify(v.checks.concat(v.seats.flatMap((s) => s.checks)).filter((c) => !c.ok)));
  assert.equal(v.letter, "A");
});

test("404 and 400 are honest", async () => {
  assert.equal((await get(`/v1/cases/${sdk.encodeBase58(new Uint8Array(32).fill(77))}`)).status, 404);
  assert.equal((await get("/v1/cases/not-a-key")).status, 400);
  assert.equal((await get("/v1/nope")).status, 404);
  assert.equal((await get(`/v1/findings/${A}/x`)).status, 404);
});

test("census, clerks, templates, benches, cites, status, events", async () => {
  assert.equal((await get("/v1/census")).json.pairs.length, 3);
  const tp = (await get("/v1/templates")).json.templates;
  assert.equal(tp.length, 3);
  assert.ok(tp.every((t) => t.prefix && t.file));
  const cl = await get("/v1/clerks");
  assert.equal(cl.json.clerks.length, 3);
  assert.equal(cl.json.clerks[0].answered, 2);
  assert.deepEqual(cl.json.clerks[0].providers, ["anthropic"]);
  assert.equal((await get(`/v1/clerks/${cl.json.clerks[0].clerk}`)).status, 200);
  assert.equal((await get("/v1/templates")).json.templates[0].provider, "anthropic");
  const b = await get("/v1/benches");
  assert.equal(b.json.benches[0].mode, "sealed");
  assert.equal(b.json.benches[0].min_grade, "B");
  assert.equal((await get("/v1/cites")).json.cites.length, 1);
  const s = await get("/v1/status");
  assert.equal(s.json.chain_match, true);
  assert.equal(s.json.benches[0].name, "Bench of Three");
  assert.equal((await get("/v1/events", { after: "1", limit: "5" })).json.events.length, 5);
});

test("POST /v1/cases validates the case and says not ready until the IDL is committed", async () => {
  const post = (path, body, headers = {}) => handleV1({ method: "POST", path, query: {}, headers, body, source, openapi, env, ip: "t" });
  const bad = await post("/v1/cases", { payer: "x", question: "q", options: ["a"] });
  assert.equal(bad.status, 400);
  assert.ok(JSON.parse(bad.body).error.problems.length >= 1);
  const long = await post("/v1/cases/prepare", { payer: A, question: "q", options: ["a", "b".repeat(33)] });
  const fence = await post("/v1/cases/prepare", { payer: A, question: "q", options: ["a", "b"], record: "x >>> y" });
  assert.equal(fence.status, 400);
  assert.equal(long.status, 400);
  const good = await post("/v1/cases", { payer: A, question: "Is it paid?", options: ["Yes", "No"] });
  assert.equal(good.status, sdk.FINDING_IDL ? 503 : 503); // no RPC configured in this test either way
});

test("rate limit answers 429", async () => {
  setRate({ read: { perMinute: 1, burst: 2 }, write: { perMinute: 1, burst: 1 } });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await handleV1({ method: "GET", path: "/v1", query: {}, source, openapi, env, ip: "rl" })).status);
  assert.deepEqual(codes, [200, 200, 429, 429]);
  setRate({ read: { perMinute: 1e6, burst: 1e6 }, write: { perMinute: 1e6, burst: 1e6 } });
});

test("over HTTP: CORS, JSON, body cap", async () => {
  const srv = http.createServer((req, res) => serveV1(req, res, source, undefined, env)).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(`${base}/v1/cases/${A}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.equal((await r.json()).case, A);
    const big = await fetch(`${base}/v1/cases`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: "y".repeat(20000) }) });
    assert.equal(big.status, 413);
    const c = new sdk.FindingClient({ base });
    assert.equal((await c.finding(A)).option, "A");
    assert.equal((await c.verify(A)).ok, true);
  } finally {
    srv.close();
  }
});
