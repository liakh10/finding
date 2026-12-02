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
    /** Apostille receipt bundle (`apostille-bundle-1`, or the gateway's /r/:id view) */
    receipt?: Bundle | any;
    /** the canonical response bytes the clerk posted (base64) */
    response_b64?: string;
    court?: boolean;
}
export interface FindingBundle {
    format?: string;
    program_id?: string;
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
/** Verify a whole finding bundle offline. */
export declare function verifyFinding(f: FindingBundle): Promise<FindingVerifyResult>;
/** The offline checks plus the chain: each sealed receipt's batch root on chain and the notary's registered grade (Apostille). */
export declare function verifyFindingOnChain(f: FindingBundle, opts: {
    rpc: Rpc;
}): Promise<FindingVerifyResult>;
/** sha256 of a reasons text as the program hashes the escaped bytes (helper for tests and fixtures). */
export declare function hashText(t: string): Promise<string>;
export type { AddressLike };
