/**
 * On-chain half (CONTRACT §1–§2): PDAs, every instruction built from the program's committed IDL (accounts resolved from the IDL's
 * PDA seeds), account reads by address (no account scans: Agave 5.0 safe) and the Finding as programs read it.
 * Instructions come back as plain `{ programId, keys, data }`; wrap them with web3.js `new TransactionInstruction(...)` or kit.
 */
import { FINDING_IDL } from "./idl/finding.js";
import { decodeAccount, encode, encodeInstruction, accountDiscriminator, type Idl } from "./apostille/borsh.js";
import { findProgramAddress } from "./apostille/pda.js";
import { encodeBase58, toAddress, toAddressBytes, type AddressLike } from "./apostille/base58.js";
import { equalBytes, fromBase64, u64le, u16le, utf8 } from "./apostille/bytes.js";
import { httpRpc, type Rpc } from "./apostille/chain.js";

export { httpRpc, type Rpc };

export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const SYSVAR_SLOT_HASHES = "SysvarS1otHashes111111111111111111111111111";
export const SYSVAR_INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111";
export const APOSTILLE_PROGRAM_ID = "3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym";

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
export function idl(): Idl {
  if (!FINDING_IDL) throw new Error("no committed finding IDL yet: run `npm run sync-idl` after the program commits program/idl/finding.json");
  return FINDING_IDL as unknown as Idl;
}
export const programId = (): string => idl().address;

// ---------------------------------------------------------------- PDAs (CONTRACT §1 notes; the IDL seeds win, see buildIx)

const s = (x: string) => utf8(x);
const pid = (p?: AddressLike) => (p ? toAddress(p) : programId());
export const configAddress = (p?: AddressLike) => findProgramAddress([s("config")], pid(p));
export const templateAddress = (hash: Uint8Array, p?: AddressLike) => findProgramAddress([s("template"), hash], pid(p));
export const benchAddress = (id: number, p?: AddressLike) => findProgramAddress([s("bench"), u16le(id)], pid(p));
export const clerkAddress = (key: AddressLike, p?: AddressLike) => findProgramAddress([s("clerk"), toAddressBytes(key)], pid(p));
export const rollAddress = (provider: number, page = 0, p?: AddressLike) => findProgramAddress([s("roll"), u16le(provider), u16le(page)], pid(p)); // checked against the IDL seeds in tests
export const recordAddress = (asker: AddressLike, nonce: bigint | number, p?: AddressLike) => findProgramAddress([s("record"), toAddressBytes(asker), u64le(BigInt(nonce))], pid(p));
export const caseAddress = (asker: AddressLike, nonce: bigint | number, p?: AddressLike) => findProgramAddress([s("case"), toAddressBytes(asker), u64le(BigInt(nonce))], pid(p));
export const findingAddress = (c: AddressLike, p?: AddressLike) => findProgramAddress([s("finding"), toAddressBytes(c)], pid(p));
export const answerAddress = (c: AddressLike, seat: number, owner: AddressLike, p?: AddressLike) => findProgramAddress([s("answer"), toAddressBytes(c), Uint8Array.of(seat), toAddressBytes(owner)], pid(p));
export const reviewAddress = (c: AddressLike, p?: AddressLike) => findProgramAddress([s("review"), toAddressBytes(c)], pid(p));
export const reviewFundAddress = (p?: AddressLike) => findProgramAddress([s("pool"), Uint8Array.of(1)], pid(p));
export const treasuryAddress = (p?: AddressLike) => findProgramAddress([s("pool"), Uint8Array.of(2)], pid(p));
export const takeAddress = (c: AddressLike, seat: number, clerk: AddressLike, p?: AddressLike) => findProgramAddress([s("take"), toAddressBytes(c), Uint8Array.of(seat), toAddressBytes(clerk)], pid(p));

// ---------------------------------------------------------------- instructions from the IDL

/* eslint-disable @typescript-eslint/no-explicit-any */
type IdlAccountItem = { name: string; signer?: boolean; writable?: boolean; optional?: boolean; address?: string; pda?: { seeds: any[]; program?: any }; accounts?: IdlAccountItem[] };

function flatAccounts(items: readonly IdlAccountItem[]): IdlAccountItem[] {
  return items.flatMap((a) => (a.accounts ? flatAccounts(a.accounts) : [a]));
}

function argTypeOf(def: any, path: string): any {
  const [head, ...rest] = path.split(".");
  let t = def.args.find((a: any) => a.name === head)?.type;
  if (!t) throw new Error(`${def.name}: seed arg ${path} not in args`);
  for (const f of rest) {
    const d = (idl().types ?? []).find((x: any) => x.name === (typeof t.defined === "string" ? t.defined : t.defined?.name));
    t = (d?.type as any)?.fields?.find((x: any) => x.name === f)?.type;
    if (!t) throw new Error(`${def.name}: seed arg ${path} not found`);
  }
  return t;
}

function pathValue(obj: any, path: string): any {
  return path.split(".").reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}

function seedBytes(def: any, seed: any, accounts: Record<string, AddressLike>, args: Record<string, unknown>, data: Record<string, any>): Uint8Array | null {
  if (seed.kind === "const") return Uint8Array.from(seed.value);
  if (seed.kind === "arg") {
    const v = pathValue(args, seed.path);
    if (v === undefined) return null;
    const t = argTypeOf(def, seed.path);
    if (t === "string") return utf8(String(v));
    if (t === "bytes") return v as Uint8Array;
    return encode(idl(), t, v);
  }
  if (seed.kind === "account") {
    const [name, ...field] = String(seed.path).split(".");
    if (field.length === 0) {
      const v = accounts[name];
      return v === undefined ? null : toAddressBytes(v);
    }
    const v = pathValue(data[name], field.join("."));
    if (v === undefined) return null;
    if (v instanceof Uint8Array) return v;
    if (typeof v === "string") return toAddressBytes(v);
    // a numeric field: encode it with the account type's field type
    const acc = (idl().types ?? []).find((x: any) => x.name === seed.account);
    const ft = (acc?.type as any)?.fields?.find((x: any) => x.name === field[0])?.type;
    return ft ? encode(idl(), ft, v) : null;
  }
  return null;
}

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
export async function buildIx(name: string, a: BuildArgs = {}): Promise<Instruction> {
  const I = idl();
  const program = a.programId ? toAddress(a.programId) : I.address;
  const def: any = I.instructions.find((x) => x.name === name);
  if (!def) throw new Error(`IDL has no instruction ${name}`);
  const items = flatAccounts(def.accounts);
  const acc: Record<string, AddressLike> = {};
  const absent = new Set<string>();
  for (const [k, v] of Object.entries(a.accounts ?? {})) {
    if (v === null) absent.add(k);
    else if (v !== undefined) acc[k] = v;
  }
  const args = a.args ?? {};
  const data = a.data ?? {};
  for (let pass = 0; pass < 4; pass++) {
    let progress = false;
    for (const it of items) {
      if (acc[it.name] !== undefined || absent.has(it.name)) continue;
      if (it.address) {
        acc[it.name] = it.address;
        progress = true;
        continue;
      }
      if (!it.pda) continue;
      const seeds = it.pda.seeds.map((sd: any) => seedBytes(def, sd, acc, args, data));
      if (seeds.some((x: Uint8Array | null) => x === null)) continue;
      let owner = program;
      if (it.pda.program) {
        const p = it.pda.program.kind === "const" ? encodeBase58(Uint8Array.from(it.pda.program.value)) : acc[it.pda.program.path];
        if (!p) continue;
        owner = toAddress(p);
      }
      [acc[it.name]] = await findProgramAddress(seeds as Uint8Array[], owner);
      progress = true;
    }
    if (!progress) break;
  }
  const keys = items.map((it) => {
    if (absent.has(it.name) && !it.optional) throw new Error(`${name}: ${it.name} is not optional`);
    const v = acc[it.name] ?? (it.optional ? program : undefined);
    if (v === undefined) throw new Error(`${name}: missing account ${it.name}`);
    return { pubkey: toAddress(v), isSigner: !!it.signer, isWritable: !!it.writable };
  });
  return { programId: program, keys, data: encodeInstruction(I, name, args) };
}

/** Names of the IDL's instructions with their args and accounts (for the CLI `finding ix` and docs). */
export function listInstructions(): { name: string; args: string[]; accounts: string[] }[] {
  return idl().instructions.map((d: any) => ({ name: d.name, args: d.args.map((x: any) => x.name), accounts: flatAccounts(d.accounts).map((x) => x.name) }));
}

// ---------------------------------------------------------------- reads (getAccountInfo / getMultipleAccounts only)

export interface RawAccount {
  address: string;
  data: Uint8Array;
  owner: string;
  lamports: number;
  slot: number;
}

export async function getAccount(rpc: Rpc, address: AddressLike): Promise<RawAccount | null> {
  const a = toAddress(address);
  const r = await rpc("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }]);
  if (!r?.value) return null;
  return { address: a, data: fromBase64(r.value.data[0]), owner: r.value.owner, lamports: r.value.lamports, slot: r.context?.slot ?? 0 };
}

export async function getAccounts(rpc: Rpc, addresses: AddressLike[]): Promise<(RawAccount | null)[]> {
  const out: (RawAccount | null)[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100).map(toAddress);
    const r = await rpc("getMultipleAccounts", [chunk, { encoding: "base64", commitment: "confirmed" }]);
    (r?.value ?? []).forEach((v: any, j: number) => out.push(v ? { address: chunk[j], data: fromBase64(v.data[0]), owner: v.owner, lamports: v.lamports, slot: r.context?.slot ?? 0 } : null));
  }
  return out;
}

/** Decode an account of the program by IDL type name; refuses a foreign owner or a wrong discriminator (account substitution). */
export function decodeAs(type: string, raw: RawAccount | null, program: string = programId()): Record<string, any> | null {
  if (!raw) return null;
  if (raw.owner !== program) throw new Error(`${raw.address} is not owned by the finding program`);
  if (!equalBytes(raw.data.subarray(0, 8), accountDiscriminator(idl(), type))) throw new Error(`${raw.address} is not a ${type} account`);
  return decodeAccount(idl(), type, raw.data);
}

export async function readAs(rpc: Rpc, type: string, address: AddressLike, program?: string) {
  return decodeAs(type, await getAccount(rpc, address), program ?? programId());
}

export async function getSlot(rpc: Rpc): Promise<number> {
  return rpc("getSlot", [{ commitment: "confirmed" }]);
}

/** Return data of a simulated instruction (e.g. `finding_of`), checked against the program id. */
export function returnDataOf(sim: any, program: string = programId()): Uint8Array | null {
  const rd = sim?.value?.returnData ?? sim?.returnData;
  if (!rd) return null;
  if (rd.programId !== program) throw new Error(`return data from ${rd.programId}, not the finding program`);
  return fromBase64(rd.data[0]);
}
