// Local signing for state_case when this MCP server runs with FINDING_KEYPAIR (a keypair file path) and FINDING_RPC: it signs exactly
// the prepared transactions (the payer must be the keypair's key) and sends them in order. The key never leaves this process.
import fs from "node:fs";
import * as sdk from "../sdk/dist/index.js";

export async function signAndSendPrepared(prepared, config) {
  const arr = JSON.parse(fs.readFileSync(config.keypair, "utf8"));
  if (!Array.isArray(arr) || arr.length !== 64) throw new Error("FINDING_KEYPAIR is not a keypair file");
  const signer = await sdk.signerFromSecret(Uint8Array.from(arr));
  if (signer.publicKey !== prepared.payer) throw new Error("the prepared payer is not this server's keypair");
  const rpc = sdk.httpRpc(config.rpc);
  const sigs = [];
  for (const b64 of prepared.transactions) {
    const p = sdk.parseTransaction(sdk.fromBase64(b64));
    if (p.accounts[0] !== signer.publicKey) throw new Error("a prepared transaction is not paid by this keypair");
    sigs.push(await sdk.sendAndConfirm(rpc, sdk.serializeTransaction(p.message, [await signer.sign(p.message)])));
  }
  return sigs;
}
