// Stating a case through the API (CONTRACT §9): `POST /v1/cases/prepare` returns the unsigned transactions the payer signs;
// `POST /v1/cases` is the same under x402 `upto`: the 402 challenge quotes those transactions, the payment is the payer's signatures
// on exactly them, and the API only submits (no relay key, no custody). Transaction building lives in the SDK (`sdk.stateCaseTxs`).
import * as sdk from "../../sdk/dist/index.js";

export class CaseInputError extends Error {
  constructor(code, message, problems = [], status = 400) {
    super(message);
    this.code = code;
    this.problems = problems;
    this.status = status;
  }
}

const u = (v, name, min, max) => {
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new CaseInputError("bad_param", `${name} must be an integer in ${min}..${max}`);
  return n;
};

/** Validate the body of a case under the CONTRACT §3 limits; returns the normalised input. */
export function parseCaseBody(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new CaseInputError("bad_body", "body must be a JSON object");
  const problems = [];
  if (typeof b.payer !== "string" || !sdk.isAddress(b.payer)) problems.push("payer: a base58 wallet address (it signs and pays)");
  if (typeof b.question !== "string") problems.push("question: a string");
  if (!Array.isArray(b.options) || !b.options.every((o) => typeof o === "string")) problems.push("options: 2..6 strings");
  if (b.record !== undefined && typeof b.record !== "string") problems.push("record: a string");
  if (b.callback !== undefined && b.callback !== null && !sdk.isAddress(String(b.callback))) problems.push("callback: a program id");
  const standard = b.standard ?? "clear";
  if (!sdk.STANDARDS.includes(standard)) problems.push("standard: balance|clear|beyond");
  if (problems.length) throw new CaseInputError("bad_case", "the case is not valid", problems);
  const text = { question: b.question, options: b.options, record: b.record ?? "" };
  const lim = sdk.validateCaseText(text);
  if (lim.length) throw new CaseInputError("bad_case", "the case is outside the limits", lim);
  return {
    payer: b.payer,
    text,
    bench: u(b.bench, "bench", 0, 65535) ?? 1,
    standard,
    answer_slots: u(b.answer_slots, "answer_slots", 1500, 216_000) ?? 1500,
    review_slots: u(b.review_slots, "review_slots", 0, 216_000) ?? 9000,
    callback: b.callback ?? null,
    nonce: b.nonce !== undefined ? BigInt(b.nonce) : null,
    fee_token_account: b.fee_token_account ?? null,
  };
}

function rpcFrom(env) {
  if (!env.FINDING_RPC) throw new CaseInputError("not_ready", "this API has no RPC configured for building transactions", [], 503);
  return sdk.httpRpc(env.FINDING_RPC);
}

function needsIdl() {
  if (!sdk.FINDING_IDL) throw new CaseInputError("not_ready", "the program's IDL is not committed yet: stating cases opens with it", [], 503);
}

export async function prepareCase(body, { env }) {
  const input = parseCaseBody(body);
  needsIdl();
  const rpc = rpcFrom(env);
  try {
    return await sdk.stateCaseTxs({ ...input, rpc, programId: env.FINDING_PROGRAM_ID });
  } catch (e) {
    throw new CaseInputError("cannot_prepare", e.message, [], 422);
  }
}

export async function x402Challenge(body, { env }) {
  const p = await prepareCase(body, { env });
  return {
    x402Version: 1,
    error: "X-PAYMENT header is required",
    accepts: [
      {
        scheme: "upto",
        network: env.FINDING_NETWORK ?? "solana-localnet",
        maxAmountRequired: p.quote.total,
        asset: "SOL",
        payTo: p.case,
        resource: "/v1/cases",
        description: "State a case to the bench: the payer signs these transactions; the ask escrows the seat fees and the court fee in the case.",
        mimeType: "application/json",
        maxTimeoutSeconds: 60,
        extra: { case: p.case, record: p.record, payer: p.payer, nonce: p.nonce, quote: p.quote, transactions: p.transactions },
      },
    ],
  };
}

export async function x402Settle(body, header, { env }) {
  const input = parseCaseBody(body);
  needsIdl();
  let pay;
  try {
    pay = JSON.parse(Buffer.from(String(header), "base64").toString("utf8"));
  } catch {
    throw new CaseInputError("bad_payment", "X-PAYMENT is base64 JSON");
  }
  if (pay?.x402Version !== 1 || pay?.scheme !== "upto" || !Array.isArray(pay?.payload?.transactions)) throw new CaseInputError("bad_payment", "X-PAYMENT: {x402Version:1, scheme:'upto', payload:{transactions:[…], nonce}}");
  const rpc = rpcFrom(env);
  const nonce = pay.payload.nonce ?? (input.nonce === null ? undefined : String(input.nonce));
  if (nonce === undefined) throw new CaseInputError("bad_payment", "the payment carries the quoted nonce (payload.nonce)");
  let r;
  try {
    r = await sdk.submitStatedCase({ ...input, rpc, programId: env.FINDING_PROGRAM_ID, signed: pay.payload.transactions, nonce, maxAmount: pay.payload.maxAmount });
  } catch (e) {
    throw new CaseInputError("payment_refused", e.message, [], 402);
  }
  const paymentResponse = Buffer.from(JSON.stringify({ success: true, network: env.FINDING_NETWORK ?? "solana-localnet", transaction: r.signatures.at(-1), payer: input.payer })).toString("base64");
  return { body: { case: r.case, signatures: r.signatures, finding_url: `/f/${r.case}` }, paymentResponse };
}
