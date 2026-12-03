// x402 `upto` for cases against the local validator: 402 quotes the transactions, the payer signs exactly them, the API checks and
// submits; a payment that changes one instruction, misses a signature or comes from another payer is refused before anything is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { handleV1, setRate } from "../_core.js";
import { memorySource } from "../_source.js";
import { fixtureState } from "../_fixture.js";
import * as sdk from "../../../sdk/dist/index.js";
import { setup, localKey, airdrop, BENCH_ATTESTED } from "../../../examples/local/stack.mjs";

const RPC = process.env.FINDING_LOCAL_RPC;
const t = RPC ? test : test.skip;
setRate({ read: { perMinute: 1e6, burst: 1e6 }, write: { perMinute: 1e6, burst: 1e6 } });
const env = { FINDING_RPC: RPC, FINDING_NETWORK: "solana-localnet" };
const source = memorySource(await fixtureState());
const post = async (path, body, headers = {}) => {
  const r = await handleV1({ method: "POST", path, query: {}, headers, body, source, env, ip: "x402" });
  return { status: r.status, json: JSON.parse(r.body), headers: r.headers };
};
const pay = (transactions, nonce) => Buffer.from(JSON.stringify({ x402Version: 1, scheme: "upto", network: "solana-localnet", payload: { transactions, nonce } })).toString("base64");
const signAll = async (signer, txs) => Promise.all(txs.map(async (b64) => {
  const p = sdk.parseTransaction(sdk.fromBase64(b64));
  return sdk.toBase64(sdk.serializeTransaction(p.message, [await signer.sign(p.message)]));
}));

t("402 → signed quote → 201 and the case is on chain; tampered payments are refused", async () => {
  const rpc = sdk.httpRpc(RPC);
  await setup(rpc);
  const payer = await localKey("x402 payer");
  await airdrop(rpc, payer.publicKey, 5);
  const body = { payer: payer.publicKey, question: "Does the record show the shipment arrived?", options: ["Yes", "No", "Undeterminable from the record"], record: "Carrier log: delivered, signed by the buyer.", bench: BENCH_ATTESTED, standard: "clear", answer_slots: 1500, review_slots: 0 };
  const ch = await post("/v1/cases", body);
  assert.equal(ch.status, 402, JSON.stringify(ch.json));
  const acc = ch.json.accepts[0];
  assert.equal(acc.scheme, "upto");
  assert.equal(acc.payTo, acc.extra.case);
  assert.ok(BigInt(acc.maxAmountRequired) > 6_000_000n);
  const txs = acc.extra.transactions;
  const nonce = acc.extra.nonce;
  // a different payer's signatures: refused
  const other = await localKey("x402 other");
  assert.equal((await post("/v1/cases", body, { "x-payment": pay(await signAll(other, txs), nonce) })).status, 402);
  // unsigned: refused
  assert.equal((await post("/v1/cases", body, { "x-payment": pay(txs, nonce) })).status, 402);
  // the right signatures for another body (another bench): refused
  const signed = await signAll(payer, txs);
  assert.equal((await post("/v1/cases", { ...body, standard: "beyond" }, { "x-payment": pay(signed, nonce) })).status, 402);
  assert.equal(await sdk.getAccount(rpc, acc.extra.case), null, "nothing was sent");
  // the quoted transactions signed by the payer
  const ok = await post("/v1/cases", body, { "x-payment": pay(signed, nonce) });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.case, acc.extra.case);
  assert.ok(ok.headers["x-payment-response"]);
  const c = await sdk.readAs(rpc, "Case", ok.json.case);
  assert.equal(c.payer, payer.publicKey);
  assert.equal(c.bench, BENCH_ATTESTED);
  assert.equal(c.standard, 1);
  // replaying the same payment cannot state the case twice
  assert.notEqual((await post("/v1/cases", body, { "x-payment": pay(signed, nonce) })).status, 201);
});

t("prepare returns the same shape without a payment", async () => {
  const payer = await localKey("x402 payer");
  const r = await post("/v1/cases/prepare", { payer: payer.publicKey, question: "Q?", options: ["Yes", "No"], bench: BENCH_ATTESTED, review_slots: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.transactions.length >= 2, "create, then the head with prepare (and ask)");
  assert.ok(r.json.quote.total);
});
