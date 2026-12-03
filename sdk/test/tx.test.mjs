// Transaction building without web3.js: offline round trips always; a live transfer when FINDING_LOCAL_RPC points at a local validator.
import test from "node:test";
import assert from "node:assert/strict";
import * as sdk from "../dist/index.js";

const SYSTEM = "11111111111111111111111111111111";
async function keypair(n) {
  const seed = n === undefined ? crypto.getRandomValues(new Uint8Array(32)) : new Uint8Array(32).fill(n);
  const pub = await sdk.apostille.ed25519PublicKey(seed);
  return sdk.signerFromSecret(sdk.apostille.concat(seed, pub));
}
function transferIx(from, to, lamports) {
  const d = new Uint8Array(12);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, 2, true);
  dv.setBigUint64(4, BigInt(lamports), true);
  return { programId: SYSTEM, keys: [{ pubkey: from, isSigner: true, isWritable: true }, { pubkey: to, isSigner: false, isWritable: true }], data: d };
}

test("compile, sign, serialize, parse round trip", async () => {
  const a = await keypair(1);
  const b = await keypair(2);
  const bh = sdk.encodeBase58(new Uint8Array(32).fill(9));
  const ixs = [sdk.setComputeUnitLimit(400_000), transferIx(a.publicKey, b.publicKey, 1234)];
  const m = sdk.compileMessage({ payer: a.publicKey, instructions: ixs, blockhash: bh });
  assert.equal(m.accounts[0], a.publicKey);
  assert.equal(m.numSigners, 1);
  const tx = await sdk.signMessage(m, [a]);
  const p = sdk.parseTransaction(tx);
  assert.equal(p.blockhash, bh);
  assert.equal(p.instructions.length, 2);
  assert.equal(p.instructions[1].programId, SYSTEM);
  assert.deepEqual(p.instructions[1].accounts, [a.publicKey, b.publicKey]);
  assert.equal(await sdk.verifySignatures(p), true);
  assert.ok(sdk.sameMessage(p.message, m.bytes));
  const bad = tx.slice();
  bad[bad.length - 1] ^= 1;
  assert.equal(await sdk.verifySignatures(sdk.parseTransaction(bad)), false);
  const unsigned = sdk.serializeTransaction(m.bytes, [null]);
  assert.equal(await sdk.verifySignatures(sdk.parseTransaction(unsigned)), false);
  assert.equal(await sdk.verifySignatures(sdk.parseTransaction(unsigned), true), true);
});

test("account order: payer, writable signers, readonly signers, writable, readonly", async () => {
  const [p, s1, s2] = await Promise.all([keypair(3), keypair(4), keypair(5)]);
  const w = sdk.encodeBase58(new Uint8Array(32).fill(6));
  const ix = { programId: SYSTEM, keys: [{ pubkey: w, isSigner: false, isWritable: true }, { pubkey: s2.publicKey, isSigner: true, isWritable: false }, { pubkey: s1.publicKey, isSigner: true, isWritable: true }], data: new Uint8Array(0) };
  const m = sdk.compileMessage({ payer: p.publicKey, instructions: [ix], blockhash: sdk.encodeBase58(new Uint8Array(32).fill(1)) });
  assert.deepEqual(m.accounts, [p.publicKey, s1.publicKey, s2.publicKey, w, SYSTEM]);
  assert.deepEqual([...m.bytes.subarray(0, 3)], [3, 1, 1]);
});

const RPC = process.env.FINDING_LOCAL_RPC;
(RPC ? test : test.skip)("live: airdrop and a transfer on the local validator", async () => {
  const rpc = sdk.httpRpc(RPC);
  const a = await keypair();
  const b = await keypair();
  const air = await rpc("requestAirdrop", [a.publicKey, 1_000_000_000]);
  for (let i = 0; i < 100; i++) {
    const st = await rpc("getSignatureStatuses", [[air]]);
    const bal = await rpc("getBalance", [a.publicKey, { commitment: "confirmed" }]);
    if (["confirmed", "finalized"].includes(st.value[0]?.confirmationStatus) && bal.value > 0) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const sig = await sdk.sendInstructions(rpc, { payer: a, instructions: [sdk.setComputeUnitLimit(10_000), transferIx(a.publicKey, b.publicKey, 5_000_000)] });
  assert.ok(sig);
  const acc = await sdk.getAccount(rpc, b.publicKey);
  assert.equal(acc.lamports, 5_000_000);
});

test("sameInstructions ignores compute budget and blockhash, catches any other change", async () => {
  const a = await keypair(1);
  const b = await keypair(2);
  const ix = transferIx(a.publicKey, b.publicKey, 1000);
  const m = sdk.compileMessage({ payer: a.publicKey, instructions: [sdk.setComputeUnitLimit(5000), ix], blockhash: sdk.encodeBase58(new Uint8Array(32).fill(3)) });
  const p = sdk.parseTransaction(await sdk.signMessage(m, [a]));
  assert.equal(sdk.sameInstructions(p, [ix]), true);
  assert.equal(sdk.sameInstructions(p, [transferIx(a.publicKey, b.publicKey, 1001)]), false);
  assert.equal(sdk.sameInstructions(p, [transferIx(b.publicKey, a.publicKey, 1000)]), false);
  assert.equal(sdk.sameInstructions(p, [ix, ix]), false);
});
