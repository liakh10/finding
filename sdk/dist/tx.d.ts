/**
 * Legacy Solana transactions without web3.js: compile a message from `{ programId, keys, data }` instructions, sign it with local
 * secret keys (WebCrypto Ed25519), serialize, parse, send and confirm over JSON-RPC. Used by the CLI, the MCP signer, the x402 check
 * (a signed transaction must carry exactly the quoted message) and the examples. Reads use `maxSupportedTransactionVersion: 1`.
 */
import { fromBase64, toBase64 } from "./apostille/bytes.js";
import type { Instruction } from "./chain.js";
import type { Rpc } from "./apostille/chain.js";
export declare const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
export declare function setComputeUnitLimit(units: number): Instruction;
export declare function setComputeUnitPrice(microLamports: bigint | number): Instruction;
export interface CompiledMessage {
    bytes: Uint8Array;
    accounts: string[];
    numSigners: number;
}
/** Compile a legacy message: the fee payer first, then writable signers, readonly signers, writable, readonly (stable order). */
export declare function compileMessage(a: {
    payer: string;
    instructions: Instruction[];
    blockhash: string;
}): CompiledMessage;
/** Serialize a transaction: compact-u16 signature count, the signatures (zeros where missing), the message. */
export declare function serializeTransaction(message: Uint8Array, signatures: (Uint8Array | null)[]): Uint8Array;
export interface ParsedTransaction {
    signatures: Uint8Array[];
    message: Uint8Array;
    header: {
        numSigners: number;
        roSigned: number;
        roUnsigned: number;
    };
    accounts: string[];
    blockhash: string;
    instructions: {
        programId: string;
        accounts: string[];
        data: Uint8Array;
    }[];
}
/** Parse a legacy transaction (refuses versioned ones: the quote is always legacy). */
export declare function parseTransaction(tx: Uint8Array): ParsedTransaction;
/** Check every signature slot against its signer key; `allowMissing` lets unsigned slots (all zeros) pass. */
export declare function verifySignatures(p: ParsedTransaction, allowMissing?: boolean): Promise<boolean>;
export declare const sameMessage: (a: Uint8Array, b: Uint8Array) => boolean;
/**
 * Does a parsed transaction carry exactly these instructions (program, accounts in order, data), ignoring ComputeBudget
 * instructions and the blockhash? The x402 check: a payment is accepted only when it signs exactly what was quoted.
 */
export declare function sameInstructions(p: ParsedTransaction, expected: Instruction[]): boolean;
/** A local signer from a 64-byte Solana secret key (the usual keypair file is a JSON array of 64 numbers). Never logged. */
export declare function signerFromSecret(secret: Uint8Array): Promise<{
    publicKey: string;
    sign: (m: Uint8Array) => Promise<Uint8Array>;
}>;
/** Sign a compiled message with the signers it needs (by public key) and serialize it. */
export declare function signMessage(m: CompiledMessage, signers: {
    publicKey: string;
    sign: (m: Uint8Array) => Promise<Uint8Array>;
}[]): Promise<Uint8Array>;
export declare function latestBlockhash(rpc: Rpc): Promise<{
    blockhash: string;
    lastValidBlockHeight: number;
}>;
export declare function simulate(rpc: Rpc, tx: Uint8Array, opts?: {
    sigVerify?: boolean;
}): Promise<any>;
/** Send and wait until `confirmed` (or fail with the program's logs). */
export declare function sendAndConfirm(rpc: Rpc, tx: Uint8Array, { timeoutMs, skipPreflight }?: {
    timeoutMs?: number | undefined;
    skipPreflight?: boolean | undefined;
}): Promise<string>;
/** Build, sign and send one transaction. */
export declare function sendInstructions(rpc: Rpc, a: {
    payer: {
        publicKey: string;
        sign: (m: Uint8Array) => Promise<Uint8Array>;
    };
    instructions: Instruction[];
    extraSigners?: {
        publicKey: string;
        sign: (m: Uint8Array) => Promise<Uint8Array>;
    }[];
}): Promise<string>;
export { fromBase64, toBase64 };
