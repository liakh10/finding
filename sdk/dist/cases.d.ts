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
export declare const REC_HEAD = 156;
export declare const MAX_ACCOUNT_GROWTH = 10240;
/** bytes of record data per write_record transaction (fits the 1,232-byte packet with one signer) */
export declare const RECORD_CHUNK = 900;
export declare const ASK_COMPUTE_UNITS = 1400000;
/**
 * FZ-16 (measured on chain, program e2436f6): `ask` writes and hashes the escaped prompt inside one instruction; its cost is about
 * 20k + 156 CU per escaped prompt byte + 12 per non-ASCII record byte. Until the program splits that work, a case whose estimate is
 * above ASK_CU_LIMIT cannot be asked, so the SDK refuses to write its Record (the rent would wait for close_record).
 */
export declare const ASK_CU_LIMIT = 1395000;
export declare function estimateAskCU(escapedPromptLen: number, text: CaseText): number;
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
    /** build even when the ask compute estimate is over ASK_CU_LIMIT (tests only) */
    allow_over_budget?: boolean;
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
    ask_cu_estimate: number;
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
    ask_cu_estimate: number;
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
/** The Finding account of a case, decoded and owner-checked, with its effective finality at the current slot. */
export declare function readFinding(rpc: Rpc, c: AddressLike, programId?: AddressLike): Promise<{
    slot: number;
    is_final: boolean;
    address: string;
} | null>;
