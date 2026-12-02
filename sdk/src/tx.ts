/**
 * Legacy Solana transactions without web3.js: compile a message from `{ programId, keys, data }` instructions, sign it with local
 * secret keys (WebCrypto Ed25519), serialize, parse, send and confirm over JSON-RPC. Used by the CLI, the MCP signer, the x402 check
 * (a signed transaction must carry exactly the quoted message) and the examples. Reads use `maxSupportedTransactionVersion: 1`.
 */
import { concat, ed25519PublicKey, ed25519Sign, ed25519Verify, fromBase64, toBase64, equalBytes } from "./apostille/bytes.js";
import { decodeBase58, encodeBase58, toAddress } from "./apostille/base58.js";
import type { Instruction } from "./chain.js";
import type { Rpc } from "./apostille/chain.js";

export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";

function compactU16(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(b);
      return Uint8Array.from(out);
    }
    out.push(b | 0x80);
  }
}

function readCompactU16(b: Uint8Array, at: number): [number, number] {
  let v = 0;
  for (let i = 0; i < 3; i++) {
    const x = b[at + i];
    if (x === undefined) throw new Error("transaction: truncated length");
    v |= (x & 0x7f) << (7 * i);
    if (!(x & 0x80)) return [v, at + i + 1];
  }
  throw new Error("transaction: bad length");
}

export function setComputeUnitLimit(units: number): Instruction {
  const d = new Uint8Array(5);
  d[0] = 2;
  new DataView(d.buffer).setUint32(1, units, true);
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, keys: [], data: d };
}
export function setComputeUnitPrice(microLamports: bigint | number): Instruction {
  const d = new Uint8Array(9);
  d[0] = 3;
  new DataView(d.buffer).setBigUint64(1, BigInt(microLamports), true);
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, keys: [], data: d };
}

export interface CompiledMessage {
  bytes: Uint8Array;
  accounts: string[];
  numSigners: number;
}

/** Compile a legacy message: the fee payer first, then writable signers, readonly signers, writable, readonly (stable order). */
export function compileMessage(a: { payer: string; instructions: Instruction[]; blockhash: string }): CompiledMessage {
  const meta = new Map<string, { s: boolean; w: boolean; order: number }>();
  let order = 0;
  const touch = (k: string, s: boolean, w: boolean) => {
    const m = meta.get(k);
    if (m) {
      m.s ||= s;
      m.w ||= w;
    } else meta.set(k, { s, w, order: order++ });
  };
  touch(toAddress(a.payer), true, true);
  for (const ix of a.instructions) {
    for (const k of ix.keys) touch(toAddress(k.pubkey), k.isSigner, k.isWritable);
    touch(toAddress(ix.programId), false, false);
  }
  const payer = toAddress(a.payer);
  const list = [...meta.entries()].sort(([ka, x], [kb, y]) => {
    if (ka === payer) return -1;
    if (kb === payer) return 1;
    const rank = (m: { s: boolean; w: boolean }) => (m.s ? (m.w ? 0 : 1) : m.w ? 2 : 3);
    return rank(x) - rank(y) || x.order - y.order;
  });
  const accounts = list.map(([k]) => k);
  const numSigners = list.filter(([, m]) => m.s).length;
  const roSigned = list.filter(([, m]) => m.s && !m.w).length;
  const roUnsigned = list.filter(([, m]) => !m.s && !m.w).length;
  const index = new Map(accounts.map((k, i) => [k, i]));
  const ixs = a.instructions.map((ix) =>
    concat(Uint8Array.of(index.get(toAddress(ix.programId))!), compactU16(ix.keys.length), Uint8Array.from(ix.keys.map((k) => index.get(toAddress(k.pubkey))!)), compactU16(ix.data.length), ix.data),
  );
  const bh = decodeBase58(a.blockhash);
  if (bh.length !== 32) throw new Error("blockhash is 32 bytes");
  const bytes = concat(Uint8Array.of(numSigners, roSigned, roUnsigned), compactU16(accounts.length), ...accounts.map(decodeBase58), bh, compactU16(ixs.length), ...ixs);
  return { bytes, accounts, numSigners };
}

/** Serialize a transaction: compact-u16 signature count, the signatures (zeros where missing), the message. */
export function serializeTransaction(message: Uint8Array, signatures: (Uint8Array | null)[]): Uint8Array {
  return concat(compactU16(signatures.length), ...signatures.map((s) => s ?? new Uint8Array(64)), message);
}

export interface ParsedTransaction {
  signatures: Uint8Array[];
  message: Uint8Array;
  header: { numSigners: number; roSigned: number; roUnsigned: number };
  accounts: string[];
  blockhash: string;
  instructions: { programId: string; accounts: string[]; data: Uint8Array }[];
}

/** Parse a legacy transaction (refuses versioned ones: the quote is always legacy). */
export function parseTransaction(tx: Uint8Array): ParsedTransaction {
  let [n, at] = readCompactU16(tx, 0);
  const signatures: Uint8Array[] = [];
  for (let i = 0; i < n; i++, at += 64) signatures.push(tx.slice(at, at + 64));
  const message = tx.slice(at);
  if (message[0] & 0x80) throw new Error("transaction: versioned messages are not accepted here");
  const header = { numSigners: message[0], roSigned: message[1], roUnsigned: message[2] };
  let p = 3;
  let k: number;
  [k, p] = readCompactU16(message, p);
  const accounts: string[] = [];
  for (let i = 0; i < k; i++, p += 32) accounts.push(encodeBase58(message.slice(p, p + 32)));
  const blockhash = encodeBase58(message.slice(p, p + 32));
  p += 32;
  let ni: number;
  [ni, p] = readCompactU16(message, p);
  const instructions = [];
  for (let i = 0; i < ni; i++) {
    const pi = message[p++];
    let na: number;
    [na, p] = readCompactU16(message, p);
    const accs = [...message.slice(p, p + na)].map((x) => accounts[x]);
    p += na;
    let nd: number;
    [nd, p] = readCompactU16(message, p);
    instructions.push({ programId: accounts[pi], accounts: accs, data: message.slice(p, p + nd) });
    p += nd;
  }
  if (p !== message.length) throw new Error("transaction: trailing bytes");
  if (signatures.length !== header.numSigners) throw new Error("transaction: signature count differs from the header");
  return { signatures, message, header, accounts, blockhash, instructions };
}

/** Check every signature slot against its signer key; `allowMissing` lets unsigned slots (all zeros) pass. */
export async function verifySignatures(p: ParsedTransaction, allowMissing = false): Promise<boolean> {
  for (let i = 0; i < p.header.numSigners; i++) {
    const sig = p.signatures[i];
    if (sig.every((x) => x === 0)) {
      if (allowMissing) continue;
      return false;
    }
    if (!(await ed25519Verify(decodeBase58(p.accounts[i]), p.message, sig))) return false;
  }
  return true;
}

export const sameMessage = (a: Uint8Array, b: Uint8Array) => equalBytes(a, b);

/**
 * Does a parsed transaction carry exactly these instructions (program, accounts in order, data), ignoring ComputeBudget
 * instructions and the blockhash? The x402 check: a payment is accepted only when it signs exactly what was quoted.
 */
export function sameInstructions(p: ParsedTransaction, expected: Instruction[]): boolean {
  const got = p.instructions.filter((i) => i.programId !== COMPUTE_BUDGET_PROGRAM_ID);
  if (got.length !== expected.length) return false;
  return got.every((g, i) => {
    const e = expected[i];
    return g.programId === toAddress(e.programId) && g.accounts.length === e.keys.length && g.accounts.every((a, j) => a === toAddress(e.keys[j].pubkey)) && equalBytes(g.data, e.data);
  });
}

/** A local signer from a 64-byte Solana secret key (the usual keypair file is a JSON array of 64 numbers). Never logged. */
export async function signerFromSecret(secret: Uint8Array): Promise<{ publicKey: string; sign: (m: Uint8Array) => Promise<Uint8Array> }> {
  const pub = encodeBase58(await ed25519PublicKey(secret));
  return { publicKey: pub, sign: (m) => ed25519Sign(secret, m) };
}

/** Sign a compiled message with the signers it needs (by public key) and serialize it. */
export async function signMessage(m: CompiledMessage, signers: { publicKey: string; sign: (m: Uint8Array) => Promise<Uint8Array> }[]): Promise<Uint8Array> {
  const sigs: (Uint8Array | null)[] = [];
  for (let i = 0; i < m.numSigners; i++) {
    const s = signers.find((x) => x.publicKey === m.accounts[i]);
    sigs.push(s ? await s.sign(m.bytes) : null);
  }
  return serializeTransaction(m.bytes, sigs);
}

export async function latestBlockhash(rpc: Rpc): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const r = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
  return r.value;
}

export async function simulate(rpc: Rpc, tx: Uint8Array, opts: { sigVerify?: boolean } = {}) {
  return rpc("simulateTransaction", [toBase64(tx), { encoding: "base64", sigVerify: opts.sigVerify ?? true, commitment: "confirmed", replaceRecentBlockhash: false }]);
}

/** Send and wait until `confirmed` (or fail with the program's logs). */
export async function sendAndConfirm(rpc: Rpc, tx: Uint8Array, { timeoutMs = 30_000, skipPreflight = false } = {}): Promise<string> {
  const sig: string = await rpc("sendTransaction", [toBase64(tx), { encoding: "base64", skipPreflight, preflightCommitment: "confirmed", maxRetries: 5 }]);
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const st = await rpc("getSignatureStatuses", [[sig]]);
    const v = st?.value?.[0];
    if (v?.err) {
      const t = await rpc("getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }]).catch(() => null);
      throw Object.assign(new Error(`transaction failed: ${JSON.stringify(v.err)}`), { logs: t?.meta?.logMessages ?? [], signature: sig });
    }
    if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) return sig;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw Object.assign(new Error("transaction not confirmed in time"), { signature: sig });
}

/** Build, sign and send one transaction. */
export async function sendInstructions(rpc: Rpc, a: { payer: { publicKey: string; sign: (m: Uint8Array) => Promise<Uint8Array> }; instructions: Instruction[]; extraSigners?: { publicKey: string; sign: (m: Uint8Array) => Promise<Uint8Array> }[] }) {
  const { blockhash } = await latestBlockhash(rpc);
  const m = compileMessage({ payer: a.payer.publicKey, instructions: a.instructions, blockhash });
  return sendAndConfirm(rpc, await signMessage(m, [a.payer, ...(a.extraSigners ?? [])]));
}

export { fromBase64, toBase64 };
