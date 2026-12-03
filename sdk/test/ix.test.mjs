// Instructions from the committed IDL: every instruction builds; PDAs resolve from the IDL seeds and agree with the SDK helpers;
// optional accounts passed as null go as the program id; the state-a-case flow groups fit a transaction.
import test from "node:test";
import assert from "node:assert/strict";
import * as sdk from "../dist/index.js";

const t = sdk.FINDING_IDL ? test : test.skip;
const K = (n) => sdk.encodeBase58(new Uint8Array(32).fill(n));

t("the IDL is the committed one and names the program", () => {
  assert.equal(sdk.programId(), "spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p");
  assert.equal(sdk.listInstructions().length, sdk.FINDING_IDL.instructions.length);
});

t("PDA helpers agree with the IDL seeds", async () => {
  const asker = K(3);
  const ask = await sdk.buildIx("ask", { accounts: { payer: asker, asker, record: K(4), review_fund: K(5), treasury: K(6), holder_token: null, slot_hashes: sdk.SYSVAR_SLOT_HASHES }, args: { nonce: 9n, bench_id: 7, standard: 1, answer_slots: 1500n, review_slots: 0n, callback: null } });
  const names = sdk.FINDING_IDL.instructions.find((x) => x.name === "ask").accounts.map((a) => a.name);
  const at = (n) => ask.keys[names.indexOf(n)].pubkey;
  assert.equal(at("case"), (await sdk.caseAddress(asker, 9n))[0]);
  assert.equal(at("finding"), (await sdk.findingAddress(at("case")))[0]);
  assert.equal(at("bench"), (await sdk.benchAddress(7))[0]);
  assert.equal(at("config"), (await sdk.configAddress())[0]);
  assert.equal(at("holder_token"), sdk.programId(), "an absent optional account is the program id");
  const roll = await sdk.buildIx("open_roll", { accounts: { payer: asker, previous: null }, args: { provider: 3, page: 2 } });
  assert.equal(roll.keys[2].pubkey, (await sdk.rollAddress(3, 2))[0]);
  const tpl = await sdk.buildIx("propose_template", { accounts: { admin: asker }, args: { hash: new Uint8Array(32).fill(1), provider: 1, endpoint: 1, model: sdk.utf8("m"), max_tokens: 1, prefix_len: 1, body_len: 2, locator: sdk.utf8("x"), stop_ok: sdk.utf8("y"), close: sdk.utf8("") } });
  assert.equal(tpl.keys[2].pubkey, (await sdk.templateAddress(new Uint8Array(32).fill(1)))[0]);
  const [rf] = await sdk.poolAddress(1);
  assert.equal(rf, (await sdk.reviewFundAddress())[0]);
});

t("state-a-case groups: create (+grow), record chunks, ask; every group fits a legacy transaction", async () => {
  for (const record of ["", "x".repeat(8192), "\"\\\n".repeat(2000)]) {
    const text = { question: "Did it happen?", options: ["Yes", "No", "Undeterminable from the record"], record };
    const b = await sdk.stateCaseInstructions({ payer: K(3), text, bench: 7, standard: "clear", nonce: 5n, review_slots: 0 });
    const withReview = await sdk.stateCaseInstructions({ payer: K(3), text, bench: 7, standard: "clear", nonce: 5n, review_slots: 9000, review_bench_id: 8 });
    const askIx = withReview.groups.at(-1).at(-1);
    const names = sdk.FINDING_IDL.instructions.find((x) => x.name === "ask").accounts.map((a) => a.name);
    assert.equal(askIx.keys[names.indexOf("review_bench")].pubkey, (await sdk.benchAddress(8))[0]);
    assert.equal(b.groups.at(-1).at(-1).keys[names.indexOf("review_bench")].pubkey, sdk.programId(), "no review window: absent");
    await assert.rejects(sdk.stateCaseInstructions({ payer: K(3), text, bench: 7, standard: "clear", nonce: 5n, review_slots: 9000 }), /review bench/);
    const raw = sdk.encodeRecord(text).length;
    assert.equal(b.groups.length, 1 + Math.ceil((raw - b.head_bytes) / sdk.RECORD_CHUNK) + b.prepare_calls + (b.ask_with_head ? 0 : 1));
    assert.equal(b.groups[0].filter((i) => i.data.length === 8 + 8).length, Math.ceil(b.record_size / sdk.MAX_ACCOUNT_GROWTH) - 1, "grow_record count");
    for (const g of b.groups) {
      const m = sdk.compileMessage({ payer: K(3), instructions: g, blockhash: K(1) });
      assert.ok(m.bytes.length + 1 + 64 <= 1232, `transaction ${m.bytes.length + 65} bytes`);
    }
    assert.equal(b.prompt_len, sdk.jsonEscape(sdk.assemblePrompt(b.case, text)).length);
  }
});

t("every instruction of the IDL builds from placeholder accounts and zero args", async () => {
  const idl = sdk.FINDING_IDL;
  let n = 0;
  for (const def of idl.instructions) {
    const flat = (xs) => xs.flatMap((a) => (a.accounts ? flat(a.accounts) : [a]));
    const accounts = Object.fromEntries(flat(def.accounts).map((a, i) => [a.name, a.address ?? K(10 + i)]));
    const args = Object.fromEntries(def.args.map((x) => [x.name, sdk.borsh.zeroValue(idl, x.type)]));
    const ix = await sdk.buildIx(def.name, { accounts, args });
    assert.deepEqual([...ix.data.subarray(0, 8)], def.discriminator, def.name);
    n++;
  }
  assert.equal(n, idl.instructions.length);
});

t("FZ-16: prepare_record spans follow the program's chunk rule (character boundaries) and appear before ask", async () => {
  assert.deepEqual(sdk.prepareSpans(""), [[0, 0]]);
  assert.deepEqual(sdk.prepareSpans("x".repeat(4096)), [[0, 4096]]);
  assert.deepEqual(sdk.prepareSpans("x".repeat(4097)), [[0, 4096], [4096, 4097]]);
  const e = "x" + "\u00e9".repeat(3000); // 1 + 6000 bytes: 4096 falls inside a 2-byte character
  assert.deepEqual(sdk.prepareSpans(e), [[0, 4095], [4095, 6001]]);
  const q = { question: "Q?", options: ["Yes", "No"] };
  for (const record of ["", '"'.repeat(8000), "\u20ac".repeat(2700)]) {
    const b = await sdk.stateCaseInstructions({ payer: K(3), text: { ...q, record }, bench: 7, standard: "clear", nonce: 1n, review_slots: 0 });
    const nameOf = (i) => sdk.FINDING_IDL.instructions.find((d) => i.programId === sdk.programId() && d.discriminator.every((x, j) => i.data[j] === x))?.name;
    const flat = b.groups.flatMap((g, gi) => g.map((i) => ({ gi, name: nameOf(i), i }))).filter((x) => x.name);
    assert.equal(flat.at(-1).name, "ask");
    assert.equal(flat.filter((x) => x.name === "prepare_record").length, b.prepare_calls);
    // FF-34 interim: the head chunk (offset 0) is the last write, in the transaction of the first prepare_record
    const writes = flat.filter((x) => x.name === "write_record");
    const lastWrite = writes.at(-1);
    const offset0 = (x) => new DataView(x.i.data.buffer, x.i.data.byteOffset).getUint32(16, true) === 0;
    assert.ok(offset0(lastWrite), "the head chunk is written last");
    assert.ok(writes.slice(0, -1).every((x) => !offset0(x)));
    const firstPrep = flat.find((x) => x.name === "prepare_record");
    assert.equal(firstPrep.gi, lastWrite.gi, "same transaction as the head chunk");
    if (b.ask_with_head) assert.equal(flat.at(-1).gi, lastWrite.gi);
    for (const g of b.groups) {
      const m = sdk.compileMessage({ payer: K(3), instructions: g, blockhash: K(1) });
      assert.ok(m.bytes.length + 65 <= 1232);
    }
  }
});
