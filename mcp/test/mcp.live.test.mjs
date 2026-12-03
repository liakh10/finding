// state_case over MCP against the local validator: prepare-only without a keypair; signed and sent with one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { handlePayload, localBackend } from "../core.js";
import { memorySource } from "../../api/v1/_source.js";
import { fixtureState } from "../../api/v1/_fixture.js";
import * as sdk from "../../sdk/dist/index.js";
import { setup, localKey, airdrop, BENCH_ATTESTED } from "../../examples/local/stack.mjs";

const RPC = process.env.FINDING_LOCAL_RPC;
const t = RPC ? test : test.skip;

t("state_case prepares, or signs and sends with a local keypair", async () => {
  const rpc = sdk.httpRpc(RPC);
  await setup(rpc);
  const k = await localKey("mcp asker");
  await airdrop(rpc, k.publicKey, 5);
  const source = memorySource(await fixtureState());
  const args = { question: "Is the invoice paid?", options: ["Yes", "No"], bench: BENCH_ATTESTED, standard: "clear", review_slots: 0 };
  const call = async (b) => (await handlePayload({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "state_case", arguments: args } }, b)).result;
  const prep = await call(await localBackend(source, { wallet: k.publicKey }, { FINDING_RPC: RPC }));
  assert.equal(prep.isError, false, prep.content[0].text);
  assert.match(prep.content[0].text, /prepared: sign and send [0-9]+ transaction/);
  const dir = process.env.FINDING_DEVX_SCRATCH || "/Users/artem/Desktop/sol/scratchpad/finding-devx";
  const file = path.join(dir, `mcp-asker-${process.pid}.json`);
  const seed = await sdk.sha256(new TextEncoder().encode("finding devx local key: mcp asker"));
  fs.writeFileSync(file, JSON.stringify([...seed, ...sdk.decodeBase58(k.publicKey)]), { mode: 0o600 });
  try {
    const sent = await call(await localBackend(source, { wallet: k.publicKey, keypair: file, rpc: RPC }, { FINDING_RPC: RPC }));
    assert.equal(sent.isError, false, sent.content[0].text);
    assert.match(sent.content[0].text, /^Case stated: /);
    assert.equal(sent.structuredContent.signatures.length, sent.structuredContent.transactions.length);
    assert.ok(await sdk.readAs(rpc, "Case", sent.structuredContent.case));
    assert.ok(!sent.content[0].text.includes(String(seed[0]) + "," + String(seed[1])));
  } finally {
    fs.rmSync(file, { force: true });
  }
});
