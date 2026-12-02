// A self-consistent synthetic finding: three sealed seats (Anthropic messages, OpenAI chat, Google generateContent) answered through a
// test notary key, each receipt signed (promise + head) and batched, the response bytes in the canonical envelope, the tally under
// `clear`. Used by the SDK tests and, written to sdk/fixtures/, by the API, MCP and site tests until the local stack produces real ones.
// Deterministic: the notary key is a fixed test seed; nothing here touches a network or a real key.
import * as sdk from "../dist/index.js";

const A = sdk.apostille;
const enc = new TextEncoder();

export const RULE_TEXT_DRAFT =
  "Answer only from the record above. Reply with one JSON object and nothing else: " +
  '{"finding":"<letter>","reasons":"<at most 120 words>"}';

/** JCS envelope split around a placeholder: the template's prefix and suffix (what the clerk's generator does). */
export function templateFrom(envelope, model, locator, stopOk) {
  const MARK = "\u0000PROMPT\u0000";
  const text = A.jcs(envelope(MARK));
  const esc = JSON.stringify(MARK).slice(1, -1);
  const at = text.indexOf(esc);
  if (at < 0 || text.indexOf(esc, at + 1) >= 0) throw new Error("placeholder must occur once");
  return { prefix: text.slice(0, at), suffix: text.slice(at + esc.length), model, locator, stop_ok: stopOk };
}

export const TEMPLATES = {
  anthropic: {
    provider_id: 1,
    endpoint_id: 1,
    ...templateFrom(
      (p) => ({ v: 1, provider: "anthropic", endpoint: "anthropic.messages", model: "claude-haiku-5-5", headers: { "anthropic-version": "2023-06-01" }, query: {}, body: { model: "claude-haiku-5-5", max_tokens: 400, temperature: 0, system: "You are one seat of a bench.", messages: [{ role: "user", content: p }] } }),
      "claude-haiku-5-5",
      '"content":[{"text":"',
      '"stop_reason":"end_turn"',
    ),
  },
  openai: {
    provider_id: 2,
    endpoint_id: 2,
    ...templateFrom(
      (p) => ({ v: 1, provider: "openai", endpoint: "chat.completions", model: "gpt-5-nano", headers: {}, query: {}, body: { model: "gpt-5-nano", max_completion_tokens: 400, temperature: 0, messages: [{ role: "system", content: "You are one seat of a bench." }, { role: "user", content: p }] } }),
      "gpt-5-nano",
      '"message":{"content":"',
      '"finish_reason":"stop"',
    ),
  },
  google: {
    provider_id: 3,
    endpoint_id: 4,
    ...templateFrom(
      (p) => ({ v: 1, provider: "google", endpoint: "google.generateContent", model: "gemini-3-flash-lite", headers: {}, query: {}, body: { contents: [{ role: "user", parts: [{ text: p }] }], generationConfig: { maxOutputTokens: 400, temperature: 0 }, systemInstruction: { parts: [{ text: "You are one seat of a bench." }] } } }),
      "gemini-3-flash-lite",
      '"parts":[{"text":"',
      '"finishReason":"STOP"',
    ),
  },
};

const reply = (letter, reasons) => JSON.stringify({ finding: letter, reasons });

/** Canonical response bytes as the gateway commits them: JCS({v:1,status:200,body}). */
export function responseFor(provider, model, text) {
  const body = {
    anthropic: { id: "msg_01", type: "message", role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 900, output_tokens: 60 } },
    openai: { id: "chatcmpl-1", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content: text, refusal: null }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } },
    google: { candidates: [{ content: { parts: [{ text }], role: "model" }, finishReason: "STOP", index: 0 }], modelVersion: model, usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 60 } },
  }[provider];
  return A.jcsBytes({ v: 1, status: 200, body });
}

function key(n) {
  const b = new Uint8Array(32);
  b[0] = n;
  b[31] = 1;
  return sdk.encodeBase58(b);
}

const NOTARY_SEED = new Uint8Array(32).fill(7);
export const APOSTILLE_PROGRAM = sdk.APOSTILLE_PROGRAM_ID;
export const FINDING_PROGRAM = key(1);

/**
 * Build the fixture. `answers` = per seat [letter, reasons]; `tamper` lets tests break one thing.
 */
export async function makeFixture({ answers = [["A", 'The record says "paid in full" on the invoice.'], ["A", "The invoice shows full payment."], ["B", "The record is unclear."]], standard = "clear", tamper = {} } = {}) {
  const notary = sdk.encodeBase58(await sdk.apostille.ed25519PublicKey(NOTARY_SEED));
  const c = key(9);
  const text = {
    question: "Did the buyer pay the invoice in full before the due date?",
    options: ["Yes", "No", "Cannot be determined"],
    record: "Invoice 17, due at the end of the month.\nPayment received: 1,200 USDC, memo \"paid in full\".\n\tStatus: closed",
  };
  const prompt = sdk.assemblePrompt(c, text, RULE_TEXT_DRAFT);
  const providers = ["anthropic", "openai", "google"];
  const seats = [];
  const receipts = [];
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    const tpl = TEMPLATES[p];
    const clerk = key(20 + i);
    const salt = await sdk.seatSalt(c, i, clerk);
    const canon = sdk.canonicalRequest(tpl, prompt);
    const [letter, reasons] = answers[i];
    const resp = responseFor(p, tpl.model, reply(letter, reasons));
    const receipt = {
      version: 1,
      notary,
      batch_seq: "4",
      leaf_index: i,
      provider_id: tpl.provider_id,
      endpoint_id: tpl.endpoint_id,
      model_requested: tpl.model,
      model_reported: tpl.model,
      request_commit: sdk.toHex(await sdk.requestCommit(salt, canon)),
      response_commit: sdk.toHex(await sdk.responseCommit(salt, resp)),
      usage_in: 900,
      usage_out: 60,
      provider_request_id_hash: "00".repeat(32),
      tls_spki_hash: "11".repeat(32),
      after_blockhash: "22".repeat(32),
      after_slot: "1000",
      t_start_ms: "0",
      t_end_ms: "0",
      tab: "11111111111111111111111111111111",
      flags: A.encodeFlags({ salted: true, grade: "B" }),
    };
    receipts.push(receipt);
    seats.push({ seat: i, clerk, kind: "sealed", weight: 1, template: tpl, option: letter.charCodeAt(0) - 65, grade: 1, response_b64: sdk.toBase64(resp), _resp: resp });
  }
  const leaves = [];
  for (const r of receipts) leaves.push(await A.leafOf(r));
  const leafHashes = leaves; // leafOf already applies the RFC 6962 leaf prefix
  const root = await A.merkleRoot(leafHashes);
  const headSig = await A.ed25519Sign(NOTARY_SEED, A.headMessage(APOSTILLE_PROGRAM, notary, 4, leaves.length, root, 1000, 1000));
  for (let i = 0; i < seats.length; i++) {
    const promise = await A.ed25519Sign(NOTARY_SEED, A.promiseMessage(APOSTILLE_PROGRAM, notary, 4, i, leaves[i], 1001));
    seats[i].receipt = {
      format: A.BUNDLE_FORMAT,
      program_id: APOSTILLE_PROGRAM,
      receipt: receipts[i],
      leaf: sdk.toHex(leaves[i]),
      promise_sig: sdk.toHex(promise),
      issue_slot: "1001",
      batch: { seq: "4", size: leaves.length, root: sdk.toHex(root), first_after_slot: "1000", last_after_slot: "1000", head_sig: sdk.toHex(headSig) },
      proof: { index: i, size: leaves.length, path: (await A.inclusionPath(i, leafHashes)).map(sdk.toHex) },
    };
    const loc = await sdk.locateAnswer(seats[i]._resp, seats[i].template, text.options.length);
    seats[i].reasons_hash = loc.reasons_hash;
    delete seats[i]._resp;
  }
  const t = sdk.tally(seats.map((s) => ({ option: s.option, weight: s.weight, grade: s.grade })), standard, 2, 3);
  const bundle = {
    format: sdk.FINDING_BUNDLE_FORMAT,
    program_id: FINDING_PROGRAM,
    apostille_program_id: APOSTILLE_PROGRAM,
    case: c,
    text,
    record_hash: await sdk.recordHash(text),
    standard,
    min_seats: 2,
    rule_text: RULE_TEXT_DRAFT,
    seats,
    finding: { option: t.option, status: t.option === sdk.NONE ? "no_finding" : "provisional", weights: t.weights },
  };
  if (tamper.fn) await tamper.fn(bundle);
  return bundle;
}

export { enc };

// node fixtures/make.mjs → writes fixtures/finding-bundle.json (+ a split one) for the API, MCP and site tests
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const fs = await import("node:fs");
  const out = new URL("./", import.meta.url);
  fs.writeFileSync(new URL("finding-bundle.json", out), JSON.stringify(await makeFixture(), null, 1) + "\n");
  fs.writeFileSync(new URL("finding-bundle-split.json", out), JSON.stringify(await makeFixture({ standard: "beyond" }), null, 1) + "\n");
  console.log("fixtures written");
}
