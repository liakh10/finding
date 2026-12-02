/**
 * Finding of Fact bytes (CONTRACT §3, §5, §6): record hash, prompt assembly, json_escape, the canonical request around a template,
 * the derived salt, the answer locator, reasons hash, attested commits. Pure functions over bytes; the program recomputes the same
 * on chain and `test/vectors.json` (the program's) pins every one of them.
 *
 * Everything that is still a draft in CONTRACT (prompt layout strings, the rule text, the Record borsh order) is a named constant or
 * a parameter here, so a contract change is a one-line edit plus the program's new vectors.
 */
import { concat, equalBytes, fromHex, sha256, toHex, utf8 } from "./apostille/bytes.js";
import { type AddressLike } from "./apostille/base58.js";
export declare const TAG_SALT = "FOF-SALT-1";
export declare const TAG_COMMIT = "FOF-COMMIT-1";
export declare const TAG_RECORD = "FOF-RECORD-1";
export declare const TAG_PROMPT = "FOF-PROMPT-1";
export declare const TAG_RULE = "FOF-RULE-1";
export declare const TAG_REQ = "APOSTILLE-REQ-1";
export declare const TAG_RESP = "APOSTILLE-RESP-1";
export declare const LIMITS: {
    readonly questionBytes: 1024;
    readonly minOptions: 2;
    readonly maxOptions: 6;
    readonly labelBytes: 32;
    readonly recordBytes: 8192;
    readonly maxSeats: 9;
    readonly responseBytes: number;
};
export declare const LETTERS: readonly ["A", "B", "C", "D", "E", "F"];
export type Letter = (typeof LETTERS)[number];
export type Bytes = Uint8Array;
export interface CaseText {
    question: string;
    options: string[];
    /** the evidence text the asker writes (may be empty) */
    record?: string;
}
/** Problems with a case text under CONTRACT §3 limits (empty list = valid). The program refuses the same cases. */
export declare function validateCaseText(t: CaseText): string[];
/**
 * Draft Borsh of the Record content (CONTRACT §3): version u8 · question (u32 len ‖ bytes) · options (u8 n ‖ n × (u8 len ‖ bytes)) ·
 * record (u32 len ‖ bytes). The program's vectors decide; `recordHash` takes the encoder as a parameter so the IDL one can replace it.
 */
export declare function encodeRecordDraft(t: CaseText, version?: number): Uint8Array;
/** record_hash = sha256("FOF-RECORD-1" ‖ borsh(Record)) */
export declare function recordHash(t: CaseText, encode?: (t: CaseText) => Uint8Array): Promise<string>;
/** The fixed strings of the prompt layout (FOF-PROMPT-1). The program holds the same bytes. */
export interface PromptLayout {
    caseKey: "base58" | "hex";
    head: string;
    question: string;
    options: string;
    optionSep: string;
    optionEnd: string;
    recordOpen: string;
    recordClose: string;
    /** used instead of recordOpen ‖ record ‖ recordClose when the record is empty (null: always print the fence) */
    noRecord: string | null;
}
export declare const PROMPT_LAYOUT_V1: PromptLayout;
/**
 * The user-message text both the program and the clerk assemble (CONTRACT §3):
 * head ‖ case ‖ question ‖ … ‖ options ‖ record fence ‖ RULE_TEXT(version).
 * `ruleText` is the fixed FOF-RULE text (owned by the clerk section, mirrored in the program); pass the one from the vectors.
 */
export declare function assemblePrompt(c: AddressLike, t: CaseText, ruleText: string, layout?: PromptLayout): Uint8Array;
/** JCS string escaping over UTF-8 bytes (no surrounding quotes). Byte-level, like the program's loop. */
export declare function jsonEscape(input: Uint8Array | string): Uint8Array;
/** The parts of a Template account the bytes depend on (field names follow the IDL; hex or bytes accepted). */
export interface TemplateBytes {
    provider_id: number;
    endpoint_id: number;
    model: string;
    prefix: Uint8Array | string;
    suffix: Uint8Array | string;
    /** where the model's text begins in the canonical response, e.g. `"content":[{"text":"` */
    locator: Uint8Array | string;
    /** the non-truncated stop marker that must occur exactly once, e.g. `"stop_reason":"end_turn"` */
    stop_ok: Uint8Array | string;
}
/** canonical_request = template.prefix ‖ json_escape(prompt) ‖ template.suffix */
export declare function canonicalRequest(tpl: Pick<TemplateBytes, "prefix" | "suffix">, prompt: Uint8Array): Uint8Array;
/** salt = sha256("FOF-SALT-1" ‖ case ‖ u8 seat ‖ clerk). The clerk sends it as `Apostille-Salt` (hex). */
export declare function seatSalt(c: AddressLike, seat: number, clerk: AddressLike): Promise<Uint8Array>;
export declare function requestCommit(salt: Uint8Array | string, canonical: Uint8Array): Promise<Uint8Array>;
export declare function responseCommit(salt: Uint8Array | string, respBytes: Uint8Array): Promise<Uint8Array>;
/** sha256 of a model string (Apostille's model_requested_hash). */
export declare function modelHash(model: string): Promise<Uint8Array>;
export declare const RESPONSE_TAIL = "},\"status\":200,\"v\":1}";
/** the bytes the model's reply opens with, as they appear JSON-escaped inside the response's text string */
export declare const FINDING_OPEN = "{\\\"finding\\\":\\\"";
export declare function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from?: number): number;
export declare function countBytes(hay: Uint8Array, needle: Uint8Array): number;
export interface LocatedAnswer {
    ok: boolean;
    /** why the program would refuse these bytes (first failing rule) */
    reason?: string;
    option?: number;
    letter?: Letter;
    /** byte offset of the letter in the response */
    at?: number;
    /** the escaped reasons bytes as they sit in the response (what reasons_hash covers in the draft) */
    reasons?: Uint8Array;
    reasons_hash?: string;
    /** the reasons text unescaped, for display only */
    reasons_text?: string;
}
/**
 * Read the option from canonical response bytes the way `post_sealed_answer` does (CONTRACT §5 steps 7–9):
 * the response ends with RESPONSE_TAIL, holds `stop_ok` exactly once, holds `locator ‖ FINDING_OPEN` exactly once, the next byte is
 * one of the case's letters, then `\"`. The reasons are the escaped text after `\",\"reasons\":\"` up to the next unescaped `\"`.
 */
export declare function locateAnswer(resp: Uint8Array, tpl: Pick<TemplateBytes, "locator" | "stop_ok">, nOptions: number): Promise<LocatedAnswer>;
/** commit = sha256("FOF-COMMIT-1" ‖ case ‖ u8 seat ‖ clerk ‖ u8 option ‖ reasons_hash[32] ‖ nonce[32]) */
export declare function attestedCommit(a: {
    case: AddressLike;
    seat: number;
    clerk: AddressLike;
    option: number;
    reasonsHash: Uint8Array | string;
    nonce: Uint8Array | string;
}): Promise<Uint8Array>;
export { toHex, fromHex, sha256, utf8, concat, equalBytes };
