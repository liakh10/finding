/**
 * Stating a case and asking for a review, as transactions (CONTRACT §2, §3, §9): the Record account (`create_record` sized for the
 * Record bytes and the escaped prompt, `grow_record` past 10,240 bytes, `write_record` chunks), then `ask`. All instructions come
 * from the committed IDL through `buildIx`; reads are by address. The x402 settle checks a payment carries exactly these
 * instructions (signed by the payer) before it submits anything.
 */
import { type Instruction } from "./chain.js";
import { type AddressLike } from "./apostille/base58.js";
import { type CaseText } from "./bytes.js";
import { type Standard } from "./tally.js";
import type { Rpc } from "./apostille/chain.js";
export declare const REC_HEAD = 168;
export declare const MAX_ACCOUNT_GROWTH = 10240;
/** bytes of record data per write_record transaction (fits the 1,232-byte packet with one signer) */
export declare const RECORD_CHUNK = 900;
export declare const ASK_COMPUTE_UNITS = 400000;
/** record-text bytes escaped per `prepare_record` call (FZ-16: the prompt is written in chunks before `ask`) */
export declare const PREPARE_CHUNK = 4096;
export declare const PREPARE_COMPUTE_UNITS = 1400000;
/** the ask rides in the head transaction (with the one prepare_record) when the escaped prompt is at most this long */
export declare const ASK_WITH_PREPARE_MAX_PROMPT = 4000;
export declare const PACKET_BYTES = 1232;
/** The record-text spans `prepare_record` walks: [cur, end) per call, `end` moved back to a UTF-8 character boundary (program rule). */
export declare function prepareSpans(recordText: string, maxBytes?: number): [number, number][];
export declare const poolAddress: (kind: 1 | 2, p?: AddressLike) => Promise<[string, number]>;
export declare const POOL_REVIEW_FUND: 1;
export declare const POOL_TREASURY: 2;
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
    callback?: {
        program: AddressLike;
        accounts: AddressLike[];
        writable: number;
    } | null;
    /** the payer's root-coin token account, for the holder exemption (no scans) */
    fee_token_account?: AddressLike | null;
    /** the bench's review bench id (Bench.review_bench); required when review_slots > 0 (FF-32). stateCaseTxs reads it. */
    review_bench_id?: number | null;
    programId?: AddressLike;
}
/** The Record and ask instructions, grouped per transaction, in order. Pure: no RPC. */
export declare function stateCaseInstructions(a: StateCaseInput & {
    nonce: bigint | number;
}): Promise<{
    case: string;
    record: string;
    finding: string;
    asker: string;
    payer: string;
    nonce: bigint;
    raw_len: number;
    prompt_len: number;
    record_size: number;
    prepare_calls: number;
    head_bytes: number;
    ask_with_head: boolean;
    groups: Instruction[][];
}>;
/** A fresh nonce: random 48 bits (cases are PDAs of (asker, nonce); a collision only fails `create_record`). */
export declare function newNonce(): bigint;
/** Seat fees of a bench (read by address) and the quote of what the payer pays (CONTRACT §7). */
export declare function quoteCase(rpc: Rpc, a: {
    bench: number;
    review_slots?: number;
    callback?: boolean;
    programId?: AddressLike;
}): Promise<{
    bench: Record<string, any>;
    config: Record<string, any>;
    fees: {
        seat_fees: bigint;
        court_fee: bigint;
        to_review_fund: bigint;
        to_treasury: bigint;
        crank_reserve: bigint;
        finding_bond: bigint;
        escrow: bigint;
        payer_pays: bigint;
    };
    total: bigint;
    review_bench_id: number;
}>;
/** Unsigned transactions (base64, legacy, fee payer = payer) that state the case, plus the quote. */
export declare function stateCaseTxs(a: StateCaseInput & {
    rpc: Rpc;
}): Promise<{
    case: string;
    record: string;
    finding: string;
    payer: string;
    asker: string;
    nonce: string;
    prepare_calls: number;
    quote: {
        seat_fees: string;
        court_fee: string;
        crank_reserve: string;
        finding_bond: string;
        record_rent: string;
        /** the most the payer spends (the court fee is 0 for holders; unanswered seats and the bond come back by the program's rules) */
        total: string;
    };
    transactions: string[];
}>;
/**
 * x402 settle (CONTRACT §9): the signed transactions must carry exactly the instructions this body produces for this payer and nonce
 * (compute budget and blockhash aside), be signed by the payer (the fee payer), and simulate; then they go out in order.
 */
export declare function submitStatedCase(a: StateCaseInput & {
    rpc: Rpc;
    signed: string[];
    nonce: bigint | number | string;
    maxAmount?: string;
}): Promise<{
    case: string;
    signatures: string[];
}>;
/** The unsigned `request_review` transaction and the deposit it takes (CONTRACT §7). */
export declare function requestReviewTx(a: {
    rpc: Rpc;
    reviewer: AddressLike;
    case: AddressLike;
    programId?: AddressLike;
}): Promise<{
    case: string;
    deposit: string;
    stake: string;
    transaction: string;
}>;
/** What a reader accepts (FF-10): sealed seats only by default; attested seats (votes under a bond) only on purpose. */
export interface FindingPolicy {
    allowAttested?: boolean;
    /** least grade among the voting seats: 1 sealed B (default), 2 sealed A, 3 sealed A+ (0 needs allowAttested) */
    minGrade?: number;
}
/** The Finding account of a case, decoded and owner-checked, with its effective finality and whether it meets the policy. */
export declare function readFinding(rpc: Rpc, c: AddressLike, programId?: AddressLike, policy?: FindingPolicy): Promise<{
    slot: number;
    is_final: boolean;
    attested: boolean;
    accepted: boolean;
    address: string;
} | null>;
/**
 * The option of a FINAL finding that meets the policy, or an error that says why not (the SDK twin of finding-cpi `require_final`).
 * Default policy: sealed seats only (FF-10).
 */
export declare function requireFinal(rpc: Rpc, c: AddressLike, policy?: FindingPolicy, programId?: AddressLike): Promise<number>;
