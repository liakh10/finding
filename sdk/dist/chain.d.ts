import { type Idl } from "./apostille/borsh.js";
import { type AddressLike } from "./apostille/base58.js";
import { httpRpc, type Rpc } from "./apostille/chain.js";
export { httpRpc, type Rpc };
export declare const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export declare const SYSVAR_SLOT_HASHES = "SysvarS1otHashes111111111111111111111111111";
export declare const SYSVAR_INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111";
export declare const APOSTILLE_PROGRAM_ID = "3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym";
export interface AccountMeta {
    pubkey: string;
    isSigner: boolean;
    isWritable: boolean;
}
export interface Instruction {
    programId: string;
    keys: AccountMeta[];
    data: Uint8Array;
}
/** The committed IDL (scripts/sync-idl.mjs), or throws while the program has not committed one yet. */
export declare function idl(): Idl;
export declare const programId: () => string;
export declare const configAddress: (p?: AddressLike) => Promise<[string, number]>;
export declare const templateAddress: (hash: Uint8Array, p?: AddressLike) => Promise<[string, number]>;
export declare const benchAddress: (id: number, p?: AddressLike) => Promise<[string, number]>;
export declare const clerkAddress: (key: AddressLike, p?: AddressLike) => Promise<[string, number]>;
export declare const rollAddress: (provider: number, page?: number, p?: AddressLike) => Promise<[string, number]>;
export declare const recordAddress: (asker: AddressLike, nonce: bigint | number, p?: AddressLike) => Promise<[string, number]>;
export declare const caseAddress: (asker: AddressLike, nonce: bigint | number, p?: AddressLike) => Promise<[string, number]>;
export declare const findingAddress: (c: AddressLike, p?: AddressLike) => Promise<[string, number]>;
export declare const answerAddress: (c: AddressLike, seat: number, owner: AddressLike, p?: AddressLike) => Promise<[string, number]>;
export declare const reviewAddress: (c: AddressLike, p?: AddressLike) => Promise<[string, number]>;
export declare const reviewFundAddress: (p?: AddressLike) => Promise<[string, number]>;
export declare const treasuryAddress: (p?: AddressLike) => Promise<[string, number]>;
export declare const takeAddress: (c: AddressLike, seat: number, clerk: AddressLike, p?: AddressLike) => Promise<[string, number]>;
export interface BuildArgs {
    /** accounts by IDL name; PDAs and fixed addresses are filled in when their seeds are known */
    accounts?: Record<string, AddressLike | null | undefined>;
    args?: Record<string, unknown>;
    /** decoded account data for seeds that read a field (e.g. `case.asker`) */
    data?: Record<string, any>;
    programId?: AddressLike;
}
/**
 * Build any instruction of the committed IDL by name. Accounts the caller does not pass are derived from the IDL (fixed addresses,
 * PDA seeds from consts, args, other accounts or decoded account fields), in a few passes so seeds that depend on other PDAs resolve.
 * An optional account passed as `null` (or left out when its seeds cannot resolve) goes as the program id (Anchor convention).
 */
export declare function buildIx(name: string, a?: BuildArgs): Promise<Instruction>;
/** Names of the IDL's instructions with their args and accounts (for the CLI `finding ix` and docs). */
export declare function listInstructions(): {
    name: string;
    args: string[];
    accounts: string[];
}[];
export interface RawAccount {
    address: string;
    data: Uint8Array;
    owner: string;
    lamports: number;
    slot: number;
}
export declare function getAccount(rpc: Rpc, address: AddressLike): Promise<RawAccount | null>;
export declare function getAccounts(rpc: Rpc, addresses: AddressLike[]): Promise<(RawAccount | null)[]>;
/** Decode an account of the program by IDL type name; refuses a foreign owner or a wrong discriminator (account substitution). */
export declare function decodeAs(type: string, raw: RawAccount | null, program?: string): Record<string, any> | null;
export declare function readAs(rpc: Rpc, type: string, address: AddressLike, program?: string): Promise<Record<string, any> | null>;
export declare function getSlot(rpc: Rpc): Promise<number>;
/** Return data of a simulated instruction (e.g. `finding_of`), checked against the program id. */
export declare function returnDataOf(sim: any, program?: string): Uint8Array | null;
