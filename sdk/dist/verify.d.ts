import { type Bundle, type Check } from "./apostille/verify.js";
import type { AddressLike } from "./apostille/base58.js";
import type { Rpc } from "./apostille/chain.js";
import { type CaseText, type TemplateBytes } from "./bytes.js";
import { type Standard } from "./tally.js";
export declare const FINDING_BUNDLE_FORMAT = "finding-bundle-1";
export interface SeatBundle {
    seat: number;
    clerk: string;
    /** "sealed" (Apostille receipt) or "attested" (two clerks' reveals; nothing to re-verify offline but the commits) */
    kind: "sealed" | "attested" | "empty" | "void";
    weight: number;
    template?: TemplateBytes & {
        address?: string;
    };
    /** the option the program recorded (0..5, or 255) */
    option: number;
    grade: number;
    reasons_hash?: string;
    /**
     * The seat's Apostille receipt: a full bundle (`apostille-bundle-1` or the gateway's /r/:id view, with the notary's signatures), or
     * the chain form the program verified (`{receipt_hex, proof[], epoch_proof?, batch_size?, root?}`, from the answer payload).
     */
    receipt?: Bundle | ChainReceipt | any;
    /** the leaf the program recorded (SealedAnswerPosted), hex */
    leaf?: string;
    /** the clerk's revealed secret (post_sealed_answer), hex: with the bundle's domain and program id it rebuilds the salt */
    secret?: string;
    /** the salt the seat stores after the post, hex */
    salt?: string;
    /** the canonical response bytes the clerk posted (base64) */
    response_b64?: string;
    court?: boolean;
}
export interface ChainReceipt {
    receipt_hex: string;
    proof: string[];
    epoch_proof?: unknown;
    /** batch size and root, when known (Apostille's log or the BatchLog ring); the chain check fills them */
    batch_size?: number;
    root?: string;
}
export interface FindingBundle {
    format?: string;
    program_id?: string;
    /** the cluster's genesis hash (Config.domain), hex: part of salt v2 */
    domain?: string;
    apostille_program_id?: string;
    case: string;
    text: CaseText;
    record_hash?: string;
    standard: Standard | number;
    min_seats: number;
    /** the FOF-RULE text (defaults to RULE_TEXT_1) */
    rule_text?: string;
    seats: SeatBundle[];
    finding: {
        option: number;
        status?: string;
        weights?: number[];
    };
}
export interface SeatCheck {
    seat: number;
    ok: boolean;
    kind: SeatBundle["kind"];
    option: number;
    letter: string | null;
    receipt_level?: string;
    checks: Check[];
    reasons_text?: string;
}
export interface FindingVerifyResult {
    ok: boolean;
    case: string;
    option: number;
    letter: string | null;
    recomputed_option: number;
    seats: SeatCheck[];
    checks: Check[];
}
export declare function verifySeat(f: FindingBundle, s: SeatBundle): Promise<SeatCheck>;
export interface VerifyOptions {
    /**
     * Accept attested seats (FF-10): votes under a bond, with no proof that a model was called. Off by default: a finding with an
     * attested seat does not verify unless the caller opts in.
     */
    allowAttested?: boolean;
}
/** Verify a whole finding bundle offline. */
export declare function verifyFinding(f: FindingBundle, opts?: VerifyOptions): Promise<FindingVerifyResult>;
/**
 * The offline checks plus the chain (Apostille's program by address, no scans): each sealed receipt's batch root and size in its
 * notary's BatchLog ring (or the full bundle's chain check), the notary's registered grade + 1 equal to the seat's grade, the notary
 * not faulted for that batch.
 */
export declare function verifyFindingOnChain(f: FindingBundle, opts: {
    rpc: Rpc;
} & VerifyOptions): Promise<FindingVerifyResult>;
/** sha256 of a reasons text (helper for tests and fixtures). */
export declare function hashText(t: string): Promise<string>;
export type { AddressLike };
