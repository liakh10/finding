/**
 * Finding of Fact bytes (CONTRACT §3, §5, §6): Record v1 and its hash, the prompt, json_escape, templates and their hash, the derived
 * salt, the canonical request and both commits, the answer check (locator, letter, reasons hash), the attested commit and the seat draw.
 * A TypeScript port of the program's reference encoder (`program/lib/bytes.mjs`); `test/vectors.test.mjs` replays every byte of
 * `program/test/vectors.json` against it.
 */
import { concat, equalBytes, fromHex, sha256, toHex, utf8 } from "./apostille/bytes.js";
import { type AddressLike } from "./apostille/base58.js";
export declare const TAGS: {
    readonly record: "FOF-RECORD-1";
    readonly salt: "FOF-SALT-2";
    readonly commit: "FOF-COMMIT-1";
    readonly template: "FOF-TEMPLATE-2";
    readonly req: "APOSTILLE-REQ-1";
    readonly resp: "APOSTILLE-RESP-1";
};
export declare const LIMITS: {
    readonly question: 1024;
    readonly options_min: 2;
    readonly options_max: 6;
    readonly label: 32;
    readonly record: 8192;
    readonly model: 64;
    readonly template_body: 4096;
    readonly locator: 96;
    readonly stop: 64;
    readonly response: 9216;
    readonly name: 32;
    readonly seats: 9;
    readonly callback_accounts: 3;
};
export declare const LETTERS: readonly ["A", "B", "C", "D", "E", "F"];
export type Letter = (typeof LETTERS)[number];
/** seat codes: 0..8 the bench's seats, 16..24 the Full Court's (a review); the salt's u8 seat is the code */
export declare const COURT = 16;
/** FOF-RULE-1: the fixed closing text of every prompt. */
export declare const RULE_TEXT_1: string;
export declare const RULE_VERSION = 1;
/** the escaped reply opening the program looks for right after the template's locator */
export declare const ANSWER_OPEN = "{\\\"finding\\\":\\\"";
export declare const RESP_OPEN = "{\"body\":{";
export declare const RESP_CLOSE = "},\"status\":200,\"v\":1}";
export interface CaseText {
    question: string;
    options: string[];
    /** the evidence text the asker writes (may be empty) */
    record?: string;
}
export type TextKind = "question" | "label" | "record";
/**
 * Text rules: valid UTF-8; question: no control byte but 0x0A; labels: none; record: 0x0A and 0x09 only; 0x7F is a control byte;
 * none may contain "<<<" or ">>>" (the record fence). Returns "utf8" | "control" | "fence" | null.
 */
export declare function textError(text: string | Uint8Array, kind: TextKind): "utf8" | "control" | "fence" | null;
/** Problems with a case text under the CONTRACT §3 limits and text rules (empty list = the program accepts it). */
export declare function validateCaseText(t: CaseText): string[];
/** Record bytes v1: u8 1 ‖ u16 qlen ‖ question ‖ u8 n ‖ n × (u8 len ‖ label) ‖ u16 rlen ‖ record. Throws when outside the rules. */
export declare function encodeRecord(t: CaseText): Uint8Array;
export declare function decodeRecord(raw: Uint8Array): CaseText;
/** record_hash = sha256("FOF-RECORD-1" ‖ Record bytes v1), hex */
export declare function recordHash(t: CaseText | Uint8Array): Promise<string>;
/** The prompt (the user message the models read): case key in base58, the options, the record always fenced, then the rule. */
export declare function assemblePrompt(c: AddressLike, t: CaseText | Uint8Array, rule?: string): Uint8Array;
/** JCS string escaping over UTF-8 bytes (no surrounding quotes), byte for byte like the program. */
export declare function jsonEscape(input: Uint8Array | string): Uint8Array;
/** The parts of a Template the bytes depend on (IDL field names; strings are UTF-8). */
export interface TemplateBytes {
    provider_id: number;
    endpoint_id: number;
    model: string;
    max_tokens?: number;
    prefix: Uint8Array | string;
    suffix: Uint8Array | string;
    /** the structural place the model's text begins, e.g. `"content":[{"text":"` (the program appends ANSWER_OPEN) */
    locator: Uint8Array | string;
    /** the non-truncated stop marker that must occur exactly once, e.g. `"stop_reason":"end_turn"` */
    stop_ok: Uint8Array | string;
    /** the bytes that must follow the reply's closing quote (FF-12), e.g. `,"type":"text"}`; empty when none */
    close?: Uint8Array | string;
}
/** template hash = sha256("FOF-TEMPLATE-2" ‖ u16 provider ‖ u16 endpoint ‖ u8 len ‖ model ‖ u32 max_tokens ‖ u32 len ‖ prefix ‖ u32 len ‖ suffix ‖ u8 len ‖ locator ‖ u8 len ‖ stop_ok ‖ u8 len ‖ close) */
export declare function templateHash(t: TemplateBytes): Promise<Uint8Array>;
/** The sentinel a template generator puts where the prompt string goes before canonicalising (program/lib/bytes.mjs). */
export declare const SENTINEL = "@@FOF-PROMPT@@";
export declare function splitEnvelope(jcsText: string): {
    prefix: string;
    suffix: string;
};
/** canonical_request = template.prefix ‖ json_escape(prompt) ‖ template.suffix */
export declare function canonicalRequest(tpl: Pick<TemplateBytes, "prefix" | "suffix">, prompt: Uint8Array): Uint8Array;
/**
 * salt v2 (FF-01/FF-17) = sha256("FOF-SALT-2" ‖ domain[32] (the cluster's genesis hash, Config.domain) ‖ program_id ‖ case ‖ u8 seat
 * code ‖ clerk ‖ secret[32]). The clerk commits sha256(salt) with `take_seat` before calling the model, reveals `secret` in
 * `post_sealed_answer`; the seat then stores the salt. The clerk sends the salt as `Apostille-Salt` (hex).
 */
export declare function seatSalt(a: {
    domain: Uint8Array | string;
    programId: AddressLike;
    case: AddressLike;
    seat: number;
    clerk: AddressLike;
    secret: Uint8Array | string;
}): Promise<Uint8Array>;
/** what take_seat commits: sha256(salt) */
export declare const saltHash: (salt: Uint8Array | string) => Promise<Uint8Array<ArrayBufferLike>>;
export declare function requestCommit(salt: Uint8Array | string, canonical: Uint8Array): Promise<Uint8Array>;
export declare function responseCommit(salt: Uint8Array | string, respBytes: Uint8Array): Promise<Uint8Array>;
/** sha256 of a model string (Apostille's model_requested_hash). */
export declare function modelHash(model: string): Promise<Uint8Array>;
export declare function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from?: number): number;
export declare function countBytes(hay: Uint8Array, needle: Uint8Array): number;
/** index of the '}' that closes the envelope's body object (string-aware brace matching from `{"body":{`), or -1 */
export declare function bodyEnd(r: Uint8Array): number;
/** the program's error names for refused answers */
export type AnswerError = "ResponseTooLong" | "NotOk" | "NotStopped" | "NoAnswer" | "BadLetter";
export interface LocatedAnswer {
    ok: boolean;
    /** the program's error name when it would refuse these bytes */
    error?: AnswerError;
    reason?: string;
    option?: number;
    letter?: Letter;
    /** offsets of the model's reply text inside the response (escaped JSON string, without the quotes) */
    text_start?: number;
    text_end?: number;
    /** sha256 of the escaped reply text (what the program records), hex */
    reasons_hash?: string;
    /** the model's reasons, unescaped, for display only */
    reasons_text?: string;
}
/**
 * Read the option from canonical response bytes exactly as `post_sealed_answer` does: `{"body":{` … `},"status":200,"v":1}` with
 * nothing after the body, `stop_ok` once, `locator ‖ ANSWER_OPEN` once, an upper-case letter of the case, then `\"`. The reasons hash
 * covers the escaped reply text from after the locator to the first quote not escaped by an odd run of backslashes.
 */
export declare function locateAnswer(resp: Uint8Array, tpl: Pick<TemplateBytes, "locator" | "stop_ok" | "close">, nOptions: number): Promise<LocatedAnswer>;
/** commit = sha256("FOF-COMMIT-1" ‖ case ‖ u8 seat ‖ clerk ‖ u8 option ‖ reasons_hash[32] ‖ nonce[32]) */
export declare function attestedCommit(a: {
    case: AddressLike;
    seat: number;
    clerk: AddressLike;
    option: number;
    reasonsHash: Uint8Array | string;
    nonce: Uint8Array | string;
}): Promise<Uint8Array>;
/** seat draw: index = u64_le(sha256(slot_hash ‖ case ‖ u8 seat ‖ u8 k)[0..8]) mod len (k = 0 designated, 1 second, 2 third) */
export declare function drawIndex(slotHash: Uint8Array | string, c: AddressLike, seat: number, k: number, len: number): Promise<number>;
export { toHex, fromHex, sha256, utf8, concat, equalBytes };
/**
 * Cherry-pick evidence (FF-03/FF-04): a receipt under a counted seat's request commit proves a cherry pick only when it is a valid
 * answer with a different letter (bit5 upstream_error clear), or when it is streamed (bit0: a seat call is never streamed). No order.
 */
export declare const cherryEvidence: (a: {
    flags: number;
    letter: number | null | undefined;
    counted: number;
}) => boolean;
