// Builds api/v1/openapi.json (OpenAPI 3.1) for CONTRACT §9. node api/v1/openapi.build.mjs [--check]
import fs from "node:fs";

const S = (type, extra = {}) => ({ type, ...extra });
const str = (d) => S("string", d ? { description: d } : {});
const addr = { type: "string", pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$", description: "base58 address" };
const hex32 = { type: "string", pattern: "^[0-9a-f]{64}$" };
const u64s = { type: "string", pattern: "^[0-9]+$", description: "u64 as a decimal string" };
const slot = { oneOf: [u64s, { type: "integer" }, { type: "null" }] };
const letter = { type: ["string", "null"], enum: ["A", "B", "C", "D", "E", "F", null] };
const grade = { type: ["string", "null"], enum: ["A+", "A", "B", "attested", null] };
const standard = { type: "string", enum: ["balance", "clear", "beyond"] };
const status = { type: "string", enum: ["open", "provisional", "final", "overturned", "no_finding"] };
const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const Error = { type: "object", properties: { error: { type: "object", properties: { code: str(), message: str(), problems: { type: "array", items: str() } }, required: ["code", "message"] } } };

const schemas = {
  Error,
  Finding: {
    type: "object",
    description: "What these models answered on this record, under the asked standard. Not a statement of truth.",
    properties: { case: addr, option: letter, label: { type: ["string", "null"] }, status, standard, standard_met: { type: ["boolean", "null"] }, votes: { type: "array", items: { type: "integer" } }, seated_weight: { type: ["integer", "null"] }, lowest_grade: grade, provisional_slot: slot, final_after_slot: slot, overturned_by: { type: ["string", "null"] } },
    required: ["case", "option", "status"],
  },
  Receipt: { type: ["object", "null"], properties: { id: str("Apostille receipt id (links /r/:id on Apostille)"), notary: addr, batch_seq: u64s, leaf_index: { type: "integer" }, leaf: hex32, request_commit: hex32, response_commit: hex32, before_slot: slot } },
  Seat: {
    type: "object",
    properties: {
      index: { type: "integer" },
      court: { type: "boolean", description: "a Full Court (review) seat" },
      provider: { type: ["string", "null"], enum: ["anthropic", "openai", "google", "xai", "openrouter", null] },
      model: { type: ["string", "null"], description: "the exact model string of the seat's template" },
      template: { type: ["string", "null"] },
      weight: { type: "integer" },
      status: { type: "string", enum: ["waiting", "assigned", "sealed", "attested", "empty", "void"] },
      option: letter,
      grade,
      reasons: { type: ["string", "null"], description: "the model's reasons, decoded from the posted response bytes and checked against reasons_hash" },
      reasons_hash: { type: ["string", "null"] },
      receipt: ref("Receipt"),
      clerk: { type: ["string", "null"] },
      designated: { type: ["boolean", "null"] },
      posted_slot: slot,
    },
  },
  Case: {
    type: "object",
    properties: {
      case: addr, asker: addr, payer: addr, bench_id: { type: "integer" }, bench_name: { type: ["string", "null"] }, standard, status,
      question: str(), options: { type: "array", items: str(), minItems: 2, maxItems: 6 }, record: str("the evidence text the asker wrote (on chain)"),
      record_hash: { type: ["string", "null"] }, ask_slot: slot, answer_end_slot: slot, review_slots: slot,
      seats: { type: "array", items: ref("Seat") }, finding: { oneOf: [ref("Finding"), { type: "null" }] }, review: { type: ["object", "null"] }, cites: { type: "integer" },
      fees: { type: ["object", "null"], properties: { seat_fees: u64s, court_fee: u64s } },
    },
  },
  DocketRow: { type: "object", properties: { case: addr, asker: addr, bench_id: { type: "integer" }, standard, question: str("first 140 bytes"), options: { type: "array", items: str() }, status, option: letter, label: { type: ["string", "null"] }, lowest_grade: grade, seats: { type: "integer" }, seats_answered: { type: "integer" }, seat_votes: { type: "array", items: letter }, ask_slot: slot, last_slot: slot } },
  Stats: {
    type: "object",
    properties: {
      findings: { type: "object", properties: { final: { type: "integer" }, provisional: { type: "integer" }, overturned: { type: "integer" }, no_finding: { type: "integer" } } },
      seats: { type: "object", properties: { sealed_a: { type: "integer" }, sealed_b: { type: "integer" }, attested: { type: "integer" }, void: { type: "integer" } } },
      lamports_to_clerks: u64s, reviews: { type: "integer" }, overturned: { type: "integer" }, cites: { type: "integer" }, citing_programs: { type: "integer" }, clerks_active: { type: "integer" }, cheats: { type: "integer" },
      review_fund: { type: "object", properties: { balance: u64s, paid: u64s } }, cases: { type: "integer" }, slot, clerks_by_provider: { type: "object", additionalProperties: { type: "integer" } },
    },
  },
  CaseInput: {
    type: "object",
    required: ["payer", "question", "options"],
    properties: {
      payer: { ...addr, description: "the wallet that signs, pays the fees and is the asker" },
      question: { type: "string", maxLength: 1024, description: "≤ 1,024 UTF-8 bytes, no control characters except \\n" },
      options: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", description: "≤ 32 UTF-8 bytes; the models answer with letters A..F in this order" } },
      record: { type: "string", description: "≤ 8,192 UTF-8 bytes of evidence; the models see it fenced as quoted material" },
      bench: { type: "integer", default: 1 },
      standard: { ...standard, default: "clear" },
      answer_slots: { type: "integer", minimum: 1500, maximum: 216000, default: 1500, description: "≥ 2,000 when the bench requires witnessed receipts" },
      review_slots: { type: "integer", minimum: 0, maximum: 216000, default: 9000 },
      callback: { ...addr, description: "optional program to call with the finding" },
      nonce: u64s,
      fee_token_account: { ...addr, description: "the payer's $FACT token account, passed explicitly for the holder exemption" },
    },
  },
  Prepared: { type: "object", properties: { case: addr, record: addr, payer: addr, quote: { type: "object", properties: { seat_fees: u64s, court_fee: u64s, crank_reserve: u64s, rent: u64s, total: u64s } }, transactions: { type: "array", items: { type: "string", description: "base64 unsigned legacy transaction, in order" } } } },
  PaymentRequired: { type: "object", properties: { x402Version: { const: 1 }, error: str(), accepts: { type: "array", items: { type: "object", properties: { scheme: { const: "upto" }, network: str(), maxAmountRequired: u64s, asset: { const: "SOL" }, payTo: addr, resource: str(), maxTimeoutSeconds: { type: "integer" }, extra: ref("Prepared") } } } } },
  Bundle: { type: "object", description: "finding-bundle-1 (CONTRACT §10): what the finding SDK (sdk/ in github.com/liakh10/finding) verifyFinding checks offline", properties: { format: { const: "finding-bundle-1" }, program_id: { type: ["string", "null"] }, apostille_program_id: str(), case: addr, text: { type: "object" }, record_hash: str(), standard: { type: "integer" }, min_seats: { type: "integer" }, rule_text: str(), seats: { type: "array", items: { type: "object" } }, finding: { type: "object" } } },
};

const ok = (schema, d = "OK") => ({ 200: { description: d, content: { "application/json": { schema } } } });
const errs = { 400: { description: "bad parameter", content: { "application/json": { schema: ref("Error") } } }, 404: { description: "not found", content: { "application/json": { schema: ref("Error") } } }, 429: { description: "rate limited" } };
const p = (name, where = "path", schema = str()) => ({ name, in: where, required: where === "path", schema });
const caseParam = p("case", "path", addr);

const paths = {
  "/v1": { get: { summary: "Index", operationId: "index", responses: ok({ type: "object" }) } },
  "/v1/stats": { get: { summary: "Counters: findings, seats sealed, SOL paid to clerks, overturns, cites, clerks", operationId: "stats", responses: ok(ref("Stats")) } },
  "/v1/cases": {
    get: { summary: "The docket, newest first", operationId: "listCases", parameters: [p("status", "query", status), p("bench", "query", { type: "integer" }), p("asker", "query", addr), p("limit", "query", { type: "integer", minimum: 1, maximum: 100, default: 25 }), p("before", "query", { type: "integer", description: "the `next` cursor of the previous page (an ask slot)" })], responses: { ...ok({ type: "object", properties: { cases: { type: "array", items: ref("DocketRow") }, next: { type: ["string", "null"], description: "pass as before= for the next page" } } }), ...errs } },
    post: {
      summary: "State a case (x402 upto): 402 quotes the transactions; pay by signing them",
      operationId: "stateCase",
      parameters: [p("X-PAYMENT", "header", { type: "string", description: "base64 JSON {x402Version:1, scheme:'upto', network, payload:{transactions:[signed base64]}}" })],
      requestBody: { required: true, content: { "application/json": { schema: ref("CaseInput") } } },
      responses: { 201: { description: "submitted", headers: { "X-PAYMENT-RESPONSE": { schema: str() } }, content: { "application/json": { schema: { type: "object", properties: { case: addr, signatures: { type: "array", items: str() }, finding_url: str() } } } } }, 402: { description: "payment required", content: { "application/json": { schema: ref("PaymentRequired") } } }, 503: { description: "not ready (no IDL or no RPC)" }, ...errs },
    },
  },
  "/v1/cases/prepare": { post: { summary: "Build the unsigned transactions that state a case (record chunks, then ask)", operationId: "prepareCase", requestBody: { required: true, content: { "application/json": { schema: ref("CaseInput") } } }, responses: { ...ok(ref("Prepared")), 503: { description: "not ready" }, ...errs } } },
  "/v1/cases/{case}": { get: { summary: "A case: text, seats with reasons and receipts, finding, review, fees", operationId: "getCase", parameters: [caseParam], responses: { ...ok(ref("Case")), ...errs } } },
  "/v1/findings/{case}": { get: { summary: "The Finding (effective status: provisional becomes final after final_after_slot with no open review)", operationId: "getFinding", parameters: [caseParam], responses: { ...ok(ref("Finding")), ...errs } } },
  "/v1/findings/{case}/bundle": { get: { summary: "The verification bundle: re-check every seat offline with the finding SDK (sdk/)", operationId: "getBundle", parameters: [caseParam], responses: { ...ok(ref("Bundle")), ...errs } } },
  "/v1/census": { get: { summary: "Bench census from sealed seats: pairwise agreement, overturns by template, no-finding share, latency", operationId: "census", responses: ok({ type: "object" }) } },
  "/v1/clerks": { get: { summary: "Clerks", operationId: "listClerks", responses: ok({ type: "object" }) } },
  "/v1/clerks/{clerk}": { get: { summary: "One clerk", operationId: "getClerk", parameters: [p("clerk", "path", addr)], responses: { ...ok({ type: "object" }), ...errs } } },
  "/v1/templates": { get: { summary: "Templates (exact request bytes per provider, endpoint and model) with notice history", operationId: "listTemplates", responses: ok({ type: "object" }) } },
  "/v1/benches": { get: { summary: "Benches", operationId: "listBenches", responses: ok({ type: "object" }) } },
  "/v1/cites": { get: { summary: "Programs that cited a finding", operationId: "listCites", responses: ok({ type: "object" }) } },
  "/v1/status": { get: { summary: "Indexer lag, chain match, notaries, clerks by provider, benches", operationId: "status", responses: ok({ type: "object" }) } },
  "/v1/events": { get: { summary: "The folded event feed", operationId: "events", parameters: [p("after", "query", { type: "integer" }), p("limit", "query", { type: "integer", maximum: 500 })], responses: ok({ type: "object" }) } },
  "/v1/openapi.json": { get: { summary: "This document", operationId: "openapi", responses: ok({ type: "object" }) } },
};

const doc = {
  openapi: "3.1.0",
  info: {
    title: "Finding of Fact API",
    version: "1.0.0",
    description: "Read the docket, findings, seats with their sealed receipts and reasons, the bench census and the clerks; state a case with x402. A finding is what the named models answered on the stated record under the stated standard. Bigints are decimal strings, keys base58, hashes hex.",
    license: { name: "Apache-2.0", identifier: "Apache-2.0" },
  },
  servers: [{ url: "/" }],
  paths,
  components: { schemas },
};

const out = new URL("./openapi.json", import.meta.url);
const text = JSON.stringify(doc, null, 1) + "\n";
if (process.argv.includes("--check")) {
  if (fs.readFileSync(out, "utf8") !== text) {
    console.error("openapi.json is stale: run node api/v1/openapi.build.mjs");
    process.exit(1);
  }
  console.log("openapi.json up to date");
} else {
  fs.writeFileSync(out, text);
  console.log(`openapi.json: ${Object.keys(paths).length} paths`);
}
