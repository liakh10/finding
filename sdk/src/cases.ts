/**
 * Stating a case and asking for a review, as transactions (CONTRACT §2, §3, §9): the Record account (`create_record` sized for the
 * Record bytes and the escaped prompt, `grow_record` past 10,240 bytes, `write_record` chunks), then `ask`. All instructions come
 * from the committed IDL through `buildIx`; reads are by address. The x402 settle checks a payment carries exactly these
 * instructions (signed by the payer) before it submits anything.
 */
import { SYSTEM_PROGRAM_ID, buildIx, caseAddress, findingAddress, recordAddress, programId as idlProgramId, readAs, getSlot, type Instruction, SYSVAR_SLOT_HASHES } from "./chain.js";
import { findProgramAddress } from "./apostille/pda.js";
import { toAddress, type AddressLike } from "./apostille/base58.js";
import { utf8, toBase64, fromBase64 } from "./apostille/bytes.js";
import { assemblePrompt, encodeRecord, jsonEscape, validateCaseText, type CaseText } from "./bytes.js";
import { caseFees, reviewDeposit, STANDARD, type Standard } from "./tally.js";
import { compileMessage, serializeTransaction, latestBlockhash, parseTransaction, sameInstructions, setComputeUnitLimit, verifySignatures, sendAndConfirm, simulate } from "./tx.js";
import type { Rpc } from "./apostille/chain.js";

export const REC_HEAD = 168; // Record layout v2 FOFREC02 (program 27868d7)
export const MAX_ACCOUNT_GROWTH = 10_240;
/** bytes of record data per write_record transaction (fits the 1,232-byte packet with one signer) */
export const RECORD_CHUNK = 900;
export const ASK_COMPUTE_UNITS = 400_000;
/** record-text bytes escaped per `prepare_record` call (FZ-16: the prompt is written in chunks before `ask`) */
export const PREPARE_CHUNK = 4096;
export const PREPARE_COMPUTE_UNITS = 1_400_000;
/** the ask rides in the head transaction (with the one prepare_record) when the escaped prompt is at most this long */
export const ASK_WITH_PREPARE_MAX_PROMPT = 4_000;
export const PACKET_BYTES = 1_232;

/** The record-text spans `prepare_record` walks: [cur, end) per call, `end` moved back to a UTF-8 character boundary (program rule). */
export function prepareSpans(recordText: string, maxBytes = PREPARE_CHUNK): [number, number][] {
  const t = utf8(recordText);
  const out: [number, number][] = [];
  let cur = 0;
  for (;;) {
    let end = Math.min(cur + maxBytes, t.length);
    while (end < t.length && end > cur && (t[end] & 0xc0) === 0x80) end--;
    out.push([cur, end]);
    if (end === t.length) return out;
    cur = end;
  }
}

export const poolAddress = (kind: 1 | 2, p?: AddressLike) => findProgramAddress([utf8("pool"), Uint8Array.of(kind)], p ? toAddress(p) : idlProgramId());
export const POOL_REVIEW_FUND = 1 as const;
export const POOL_TREASURY = 2 as const;

export interface StateCaseInput {
  /** the wallet that pays (and, unless `asker` is given, asks) */
  payer: AddressLike;
  /** the asker (a wallet, or a program's PDA when a program asks through invoke_signed); defaults to the payer */
  asker?: AddressLike;
  text: CaseText;
  bench: number;
  standard: Standard | number;
  answer_slots?: number;
  review_slots?: number;
  nonce?: bigint | number | null;
  callback?: { program: AddressLike; accounts: AddressLike[]; writable: number } | null;
  /** the payer's root-coin token account, for the holder exemption (no scans) */
  fee_token_account?: AddressLike | null;
  /** the bench's review bench id (Bench.review_bench); required when review_slots > 0 (FF-32). stateCaseTxs reads it. */
  review_bench_id?: number | null;
  programId?: AddressLike;
}

/** The Record and ask instructions, grouped per transaction, in order. Pure: no RPC. */
export async function stateCaseInstructions(a: StateCaseInput & { nonce: bigint | number }) {
  const problems = validateCaseText(a.text);
  if (problems.length) throw new Error(problems.join("; "));
  const programId = a.programId ? toAddress(a.programId) : idlProgramId();
  const payer = toAddress(a.payer);
  const asker = toAddress(a.asker ?? a.payer);
  const nonce = BigInt(a.nonce);
  const [record] = await recordAddress(asker, nonce, programId);
  const [c] = await caseAddress(asker, nonce, programId);
  const [finding] = await findingAddress(c, programId);
  const raw = encodeRecord(a.text);
  const promptLen = jsonEscape(assemblePrompt(c, a.text)).length;
  const full = REC_HEAD + raw.length + promptLen;
  const groups: Instruction[][] = [];
  const first: Instruction[] = [await buildIx("create_record", { programId, accounts: { payer, asker, record }, args: { nonce, raw_len: raw.length, prompt_len: promptLen } })];
  for (let size = Math.min(full, MAX_ACCOUNT_GROWTH); size < full; size = Math.min(full, size + MAX_ACCOUNT_GROWTH)) first.push(await buildIx("grow_record", { programId, accounts: { payer, record }, args: { nonce } }));
  groups.push(first);
  const [reviewFund] = await poolAddress(POOL_REVIEW_FUND, programId);
  const [treasury] = await poolAddress(POOL_TREASURY, programId);
  const standard = typeof a.standard === "number" ? a.standard : STANDARD[a.standard];
  const callback = a.callback ? { program: toAddress(a.callback.program), accounts: a.callback.accounts.map(toAddress), writable: a.callback.writable } : null;
  const reviewSlots = BigInt(a.review_slots ?? 9000);
  if (reviewSlots > 0n && (a.review_bench_id === undefined || a.review_bench_id === null || a.review_bench_id === 65535)) throw new Error("a case with a review window needs the bench's review bench (review_bench_id)");
  const reviewBench = reviewSlots > 0n ? (await findProgramAddress([utf8("bench"), Uint8Array.of(a.review_bench_id! & 0xff, (a.review_bench_id! >> 8) & 0xff)], programId))[0] : null;
  const ask = await buildIx("ask", {
    programId,
    accounts: { payer, asker, record, case: c, finding, review_bench: reviewBench, review_fund: reviewFund, treasury, holder_token: a.fee_token_account ?? null, slot_hashes: SYSVAR_SLOT_HASHES },
    args: { nonce, bench_id: a.bench, standard, answer_slots: BigInt(a.answer_slots ?? 1500), review_slots: reviewSlots, callback },
  });
  // FZ-16: the escaped prompt is written by prepare_record calls before ask. FF-34 (until prepare_record is signed by the asker): the
  // chunk holding the Record's head (offset 0: version, question, options) goes LAST, in the same transaction as the first
  // prepare_record (and the ask when it fits), so nobody can prepare a half-written Record: before that transaction the head is
  // zero and prepare_record refuses it.
  const spans = prepareSpans(a.text.record ?? "", PREPARE_CHUNK);
  const prepare = async () => buildIx("prepare_record", { programId, accounts: { record, asker }, args: { nonce, max_bytes: PREPARE_CHUNK } });
  const write = async (off: number, end: number) => buildIx("write_record", { programId, accounts: { asker, record }, args: { nonce, offset: off, bytes: raw.subarray(off, end) } });
  const askWithHead = spans.length === 1 && promptLen <= ASK_WITH_PREPARE_MAX_PROMPT;
  const signers = asker === payer ? 1 : 2;
  const fits = (ixs: Instruction[]) => 1 + 64 * signers + compileMessage({ payer, instructions: ixs, blockhash: SYSTEM_PROGRAM_ID }).bytes.length <= PACKET_BYTES;
  const finalGroup = async (k: number) => [setComputeUnitLimit(PREPARE_COMPUTE_UNITS), await write(0, k), await prepare(), ...(askWithHead ? [ask] : [])];
  let head = Math.min(raw.length, RECORD_CHUNK);
  let last = await finalGroup(head);
  while (!fits(last) && head > 1) {
    head = Math.max(1, head - 32);
    last = await finalGroup(head);
  }
  if (!fits(last)) throw new Error("the record head does not fit a transaction with prepare_record");
  for (let off = head; off < raw.length; off += RECORD_CHUNK) groups.push([await write(off, Math.min(raw.length, off + RECORD_CHUNK))]);
  groups.push(last);
  for (let i = 1; i < spans.length; i++) groups.push([setComputeUnitLimit(PREPARE_COMPUTE_UNITS), await prepare()]);
  if (!askWithHead) groups.push([setComputeUnitLimit(ASK_COMPUTE_UNITS), ask]);
  return { case: c, record, finding, asker, payer, nonce, raw_len: raw.length, prompt_len: promptLen, record_size: full, prepare_calls: spans.length, head_bytes: head, ask_with_head: askWithHead, groups };
}

/** A fresh nonce: random 48 bits (cases are PDAs of (asker, nonce); a collision only fails `create_record`). */
export function newNonce(): bigint {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
}

/** Seat fees of a bench (read by address) and the quote of what the payer pays (CONTRACT §7). */
export async function quoteCase(rpc: Rpc, a: { bench: number; review_slots?: number; callback?: boolean; programId?: AddressLike }) {
  const programId = a.programId ? toAddress(a.programId) : idlProgramId();
  const [benchAddr] = await findProgramAddress([utf8("bench"), Uint8Array.of(a.bench & 0xff, (a.bench >> 8) & 0xff)], programId);
  const bench = await readAs(rpc, "Bench", benchAddr, programId);
  if (!bench) throw new Error(`no bench ${a.bench}`);
  const [cfgAddr] = await findProgramAddress([utf8("config")], programId);
  const cfg = await readAs(rpc, "Config", cfgAddr, programId);
  if (!cfg) throw new Error("the finding program has no Config at this RPC");
  const p = cfg.params;
  let courtSeatFees: bigint[] = [];
  if ((a.review_slots ?? 9000) > 0 && bench.review_bench !== 65535) {
    const [cb] = await findProgramAddress([utf8("bench"), Uint8Array.of(bench.review_bench & 0xff, (bench.review_bench >> 8) & 0xff)], programId);
    const court = await readAs(rpc, "Bench", cb, programId);
    courtSeatFees = (court?.seats ?? []).map((s: any) => BigInt(s.fee));
  }
  const fees = caseFees({ seat_fees: bench.seats.map((s: any) => s.fee), court_seat_fees: courtSeatFees, callback: !!a.callback, review_slots: a.review_slots ?? 9000, params: { court_fee_bps: p.court_fee_bps, review_fund_share_bps: p.review_fund_share_bps, crank_fee: p.crank_fee, finding_bond_min: p.finding_bond_min, finding_bond_bps: p.finding_bond_bps } });
  return { bench, config: cfg, fees, total: fees.payer_pays, review_bench_id: bench.review_bench as number };
}

/** Unsigned transactions (base64, legacy, fee payer = payer) that state the case, plus the quote. */
export async function stateCaseTxs(a: StateCaseInput & { rpc: Rpc }) {
  const nonce = a.nonce === undefined || a.nonce === null ? newNonce() : BigInt(a.nonce);
  const q = await quoteCase(a.rpc, { bench: a.bench, review_slots: a.review_slots, callback: !!a.callback, programId: a.programId });
  const built = await stateCaseInstructions({ ...a, nonce, review_bench_id: a.review_bench_id ?? q.review_bench_id });
  const rent = BigInt(await a.rpc("getMinimumBalanceForRentExemption", [built.record_size]));
  const { blockhash } = await latestBlockhash(a.rpc);
  const transactions = built.groups.map((g) => {
    const m = compileMessage({ payer: built.payer, instructions: g, blockhash });
    return toBase64(serializeTransaction(m.bytes, Array(m.numSigners).fill(null)));
  });
  return {
    case: built.case,
    record: built.record,
    finding: built.finding,
    payer: built.payer,
    asker: built.asker,
    nonce: built.nonce.toString(),
    prepare_calls: built.prepare_calls,
    quote: {
      seat_fees: q.fees.seat_fees.toString(),
      court_fee: q.fees.court_fee.toString(),
      crank_reserve: q.fees.crank_reserve.toString(),
      finding_bond: q.fees.finding_bond.toString(),
      record_rent: rent.toString(),
      /** the most the payer spends (the court fee is 0 for holders; unanswered seats and the bond come back by the program's rules) */
      total: (q.fees.payer_pays + rent).toString(),
    },
    transactions,
  };
}

/**
 * x402 settle (CONTRACT §9): the signed transactions must carry exactly the instructions this body produces for this payer and nonce
 * (compute budget and blockhash aside), be signed by the payer (the fee payer), and simulate; then they go out in order.
 */
export async function submitStatedCase(a: StateCaseInput & { rpc: Rpc; signed: string[]; nonce: bigint | number | string; maxAmount?: string }) {
  if (a.nonce === undefined || a.nonce === null) throw new Error("the payment must carry the quoted nonce");
  const q = await quoteCase(a.rpc, { bench: a.bench, review_slots: a.review_slots, callback: !!a.callback, programId: a.programId });
  const built = await stateCaseInstructions({ ...a, nonce: BigInt(a.nonce), review_bench_id: a.review_bench_id ?? q.review_bench_id });
  if (a.signed.length !== built.groups.length) throw new Error(`expected ${built.groups.length} signed transactions`);
  const parsed = a.signed.map((b64) => parseTransaction(fromBase64(b64)));
  for (const [i, p] of parsed.entries()) {
    if (p.accounts[0] !== built.payer) throw new Error(`transaction ${i}: the fee payer is not the payer`);
    if (!sameInstructions(p, built.groups[i].filter((x) => x.programId !== "ComputeBudget111111111111111111111111111111"))) throw new Error(`transaction ${i}: not the quoted instructions`);
    if (!(await verifySignatures(p))) throw new Error(`transaction ${i}: bad or missing signature`);
  }
  if (a.maxAmount !== undefined && q.total > BigInt(a.maxAmount)) throw new Error("the case costs more than the payment allows");
  const sim = await simulate(a.rpc, fromBase64(a.signed[0]));
  if (sim?.value?.err) throw new Error(`the first transaction does not simulate: ${JSON.stringify(sim.value.err)}`);
  const signatures: string[] = [];
  for (const s of a.signed) signatures.push(await sendAndConfirm(a.rpc, fromBase64(s)));
  return { case: built.case, signatures };
}

/** The unsigned `request_review` transaction and the deposit it takes (CONTRACT §7). */
export async function requestReviewTx(a: { rpc: Rpc; reviewer: AddressLike; case: AddressLike; programId?: AddressLike }) {
  const programId = a.programId ? toAddress(a.programId) : idlProgramId();
  const c = await readAs(a.rpc, "Case", a.case, programId);
  if (!c) throw new Error("no such case");
  const [court] = await findProgramAddress([utf8("bench"), Uint8Array.of(c.review_bench & 0xff, (c.review_bench >> 8) & 0xff)], programId);
  const bench = await readAs(a.rpc, "Bench", court, programId);
  if (!bench) throw new Error("this case's bench has no Full Court");
  const [cfgAddr] = await findProgramAddress([utf8("config")], programId);
  const cfg = await readAs(a.rpc, "Config", cfgAddr, programId);
  const d = reviewDeposit({ court_seat_fees: bench.seats.map((s: any) => s.fee), case_seat_fees: c.seat_fees, case_court_fee: c.court_fee, params: { review_stake_min: cfg!.params.review_stake_min, review_stake_mult_bps: cfg!.params.review_stake_mult_bps, crank_fee: cfg!.params.crank_fee } });
  const ix = await buildIx("request_review", { programId, accounts: { reviewer: a.reviewer, case: a.case, court_bench: court, slot_hashes: SYSVAR_SLOT_HASHES }, data: { case: c } });
  const { blockhash } = await latestBlockhash(a.rpc);
  const m = compileMessage({ payer: toAddress(a.reviewer), instructions: [setComputeUnitLimit(400_000), ix], blockhash });
  return { case: toAddress(a.case), deposit: d.deposit.toString(), stake: d.stake.toString(), transaction: toBase64(serializeTransaction(m.bytes, Array(m.numSigners).fill(null))) };
}

/** What a reader accepts (FF-10): sealed seats only by default; attested seats (votes under a bond) only on purpose. */
export interface FindingPolicy {
  allowAttested?: boolean;
  /** least grade among the voting seats: 1 sealed B (default), 2 sealed A, 3 sealed A+ (0 needs allowAttested) */
  minGrade?: number;
}

/** The Finding account of a case, decoded and owner-checked, with its effective finality and whether it meets the policy. */
export async function readFinding(rpc: Rpc, c: AddressLike, programId?: AddressLike, policy: FindingPolicy = {}) {
  const pid = programId ? toAddress(programId) : idlProgramId();
  const [addr] = await findingAddress(c, pid);
  const f = await readAs(rpc, "Finding", addr, pid);
  if (!f) return null;
  if (toAddress(f.case) !== toAddress(c)) throw new Error("the Finding account names another case");
  const slot = await getSlot(rpc);
  const status = f.status;
  const isFinal = status === 2 || status === 3 || ((status === 1 || status === 4) && !f.review_pending && BigInt(slot) >= BigInt(f.final_after_slot));
  const attested = f.grade === 0;
  const minGrade = policy.minGrade ?? 1;
  const accepted = (!attested || !!policy.allowAttested) && f.grade !== 255 && f.grade >= (attested ? 0 : minGrade);
  return { address: addr, ...f, slot, is_final: isFinal, attested, accepted };
}

/**
 * The option of a FINAL finding that meets the policy, or an error that says why not (the SDK twin of finding-cpi `require_final`).
 * Default policy: sealed seats only (FF-10).
 */
export async function requireFinal(rpc: Rpc, c: AddressLike, policy: FindingPolicy = {}, programId?: AddressLike): Promise<number> {
  const f: any = await readFinding(rpc, c, programId, policy);
  if (!f) throw new Error("no finding for this case");
  if (f.status === 0) throw new Error("the case has no finding yet");
  if (!f.is_final) throw new Error("the finding is not final yet");
  if (f.option === 255 || f.status === 4) throw new Error("final, but the bench reached no finding");
  if (f.attested && !policy.allowAttested) throw new Error("the finding has attested seats (votes under a bond, no proof of a model call); pass allowAttested to accept them");
  if (!f.accepted) throw new Error("the finding's lowest grade is below the policy");
  return f.option;
}
