/**
 * On-chain half (CONTRACT §1–§2): PDAs, every instruction built from the program's committed IDL (accounts resolved from the IDL's
 * PDA seeds), account reads by address (no account scans: Agave 5.0 safe) and the Finding as programs read it.
 * Instructions come back as plain `{ programId, keys, data }`; wrap them with web3.js `new TransactionInstruction(...)` or kit.
 */
import { FINDING_IDL } from "./idl/finding.js";
import { decodeAccount, encode, encodeInstruction, accountDiscriminator } from "./apostille/borsh.js";
import { findProgramAddress } from "./apostille/pda.js";
import { encodeBase58, toAddress, toAddressBytes } from "./apostille/base58.js";
import { equalBytes, fromBase64, u64le, u16le, utf8 } from "./apostille/bytes.js";
import { httpRpc } from "./apostille/chain.js";
export { httpRpc };
export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const SYSVAR_SLOT_HASHES = "SysvarS1otHashes111111111111111111111111111";
export const SYSVAR_INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111";
export const APOSTILLE_PROGRAM_ID = "3JxefZgJaz6XTuzcZ9qvBQbBnBDTVWsebvtgANr9cuym";
/** The committed IDL (scripts/sync-idl.mjs), or throws while the program has not committed one yet. */
export function idl() {
    if (!FINDING_IDL)
        throw new Error("no committed finding IDL yet: run `npm run sync-idl` after the program commits program/idl/finding.json");
    return FINDING_IDL;
}
export const programId = () => idl().address;
// ---------------------------------------------------------------- PDAs (CONTRACT §1 notes; the IDL seeds win, see buildIx)
const s = (x) => utf8(x);
const pid = (p) => (p ? toAddress(p) : programId());
export const configAddress = (p) => findProgramAddress([s("config")], pid(p));
export const templateAddress = (hash, p) => findProgramAddress([s("template"), hash], pid(p));
export const benchAddress = (id, p) => findProgramAddress([s("bench"), u16le(id)], pid(p));
export const clerkAddress = (key, p) => findProgramAddress([s("clerk"), toAddressBytes(key)], pid(p));
export const rollAddress = (provider, page = 0, p) => findProgramAddress([s("roll"), u16le(provider), u16le(page)], pid(p)); // checked against the IDL seeds in tests
export const recordAddress = (asker, nonce, p) => findProgramAddress([s("record"), toAddressBytes(asker), u64le(BigInt(nonce))], pid(p));
export const caseAddress = (asker, nonce, p) => findProgramAddress([s("case"), toAddressBytes(asker), u64le(BigInt(nonce))], pid(p));
export const findingAddress = (c, p) => findProgramAddress([s("finding"), toAddressBytes(c)], pid(p));
export const answerAddress = (c, seat, owner, p) => findProgramAddress([s("answer"), toAddressBytes(c), Uint8Array.of(seat), toAddressBytes(owner)], pid(p));
export const reviewAddress = (c, p) => findProgramAddress([s("review"), toAddressBytes(c)], pid(p));
export const reviewFundAddress = (p) => findProgramAddress([s("pool"), Uint8Array.of(1)], pid(p));
export const treasuryAddress = (p) => findProgramAddress([s("pool"), Uint8Array.of(2)], pid(p));
export const takeAddress = (c, seat, clerk, p) => findProgramAddress([s("take"), toAddressBytes(c), Uint8Array.of(seat), toAddressBytes(clerk)], pid(p));
function flatAccounts(items) {
    return items.flatMap((a) => (a.accounts ? flatAccounts(a.accounts) : [a]));
}
function argTypeOf(def, path) {
    const [head, ...rest] = path.split(".");
    let t = def.args.find((a) => a.name === head)?.type;
    if (!t)
        throw new Error(`${def.name}: seed arg ${path} not in args`);
    for (const f of rest) {
        const d = (idl().types ?? []).find((x) => x.name === (typeof t.defined === "string" ? t.defined : t.defined?.name));
        t = d?.type?.fields?.find((x) => x.name === f)?.type;
        if (!t)
            throw new Error(`${def.name}: seed arg ${path} not found`);
    }
    return t;
}
function pathValue(obj, path) {
    return path.split(".").reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}
function seedBytes(def, seed, accounts, args, data) {
    if (seed.kind === "const")
        return Uint8Array.from(seed.value);
    if (seed.kind === "arg") {
        const v = pathValue(args, seed.path);
        if (v === undefined)
            return null;
        const t = argTypeOf(def, seed.path);
        if (t === "string")
            return utf8(String(v));
        if (t === "bytes")
            return v;
        return encode(idl(), t, v);
    }
    if (seed.kind === "account") {
        const [name, ...field] = String(seed.path).split(".");
        if (field.length === 0) {
            const v = accounts[name];
            return v === undefined ? null : toAddressBytes(v);
        }
        const v = pathValue(data[name], field.join("."));
        if (v === undefined)
            return null;
        if (v instanceof Uint8Array)
            return v;
        if (typeof v === "string")
            return toAddressBytes(v);
        // a numeric field: encode it with the account type's field type
        const acc = (idl().types ?? []).find((x) => x.name === seed.account);
        const ft = acc?.type?.fields?.find((x) => x.name === field[0])?.type;
        return ft ? encode(idl(), ft, v) : null;
    }
    return null;
}
/**
 * Build any instruction of the committed IDL by name. Accounts the caller does not pass are derived from the IDL (fixed addresses,
 * PDA seeds from consts, args, other accounts or decoded account fields), in a few passes so seeds that depend on other PDAs resolve.
 * An optional account passed as `null` (or left out when its seeds cannot resolve) goes as the program id (Anchor convention).
 */
export async function buildIx(name, a = {}) {
    const I = idl();
    const program = a.programId ? toAddress(a.programId) : I.address;
    const def = I.instructions.find((x) => x.name === name);
    if (!def)
        throw new Error(`IDL has no instruction ${name}`);
    const items = flatAccounts(def.accounts);
    const acc = {};
    const absent = new Set();
    for (const [k, v] of Object.entries(a.accounts ?? {})) {
        if (v === null)
            absent.add(k);
        else if (v !== undefined)
            acc[k] = v;
    }
    const args = a.args ?? {};
    const data = a.data ?? {};
    for (let pass = 0; pass < 4; pass++) {
        let progress = false;
        for (const it of items) {
            if (acc[it.name] !== undefined || absent.has(it.name))
                continue;
            if (it.address) {
                acc[it.name] = it.address;
                progress = true;
                continue;
            }
            if (!it.pda)
                continue;
            const seeds = it.pda.seeds.map((sd) => seedBytes(def, sd, acc, args, data));
            if (seeds.some((x) => x === null))
                continue;
            let owner = program;
            if (it.pda.program) {
                const p = it.pda.program.kind === "const" ? encodeBase58(Uint8Array.from(it.pda.program.value)) : acc[it.pda.program.path];
                if (!p)
                    continue;
                owner = toAddress(p);
            }
            [acc[it.name]] = await findProgramAddress(seeds, owner);
            progress = true;
        }
        if (!progress)
            break;
    }
    const keys = items.map((it) => {
        if (absent.has(it.name) && !it.optional)
            throw new Error(`${name}: ${it.name} is not optional`);
        const v = acc[it.name] ?? (it.optional ? program : undefined);
        if (v === undefined)
            throw new Error(`${name}: missing account ${it.name}`);
        return { pubkey: toAddress(v), isSigner: !!it.signer, isWritable: !!it.writable };
    });
    return { programId: program, keys, data: encodeInstruction(I, name, args) };
}
/** Names of the IDL's instructions with their args and accounts (for the CLI `finding ix` and docs). */
export function listInstructions() {
    return idl().instructions.map((d) => ({ name: d.name, args: d.args.map((x) => x.name), accounts: flatAccounts(d.accounts).map((x) => x.name) }));
}
export async function getAccount(rpc, address) {
    const a = toAddress(address);
    const r = await rpc("getAccountInfo", [a, { encoding: "base64", commitment: "confirmed" }]);
    if (!r?.value)
        return null;
    return { address: a, data: fromBase64(r.value.data[0]), owner: r.value.owner, lamports: r.value.lamports, slot: r.context?.slot ?? 0 };
}
export async function getAccounts(rpc, addresses) {
    const out = [];
    for (let i = 0; i < addresses.length; i += 100) {
        const chunk = addresses.slice(i, i + 100).map(toAddress);
        const r = await rpc("getMultipleAccounts", [chunk, { encoding: "base64", commitment: "confirmed" }]);
        (r?.value ?? []).forEach((v, j) => out.push(v ? { address: chunk[j], data: fromBase64(v.data[0]), owner: v.owner, lamports: v.lamports, slot: r.context?.slot ?? 0 } : null));
    }
    return out;
}
/** Decode an account of the program by IDL type name; refuses a foreign owner or a wrong discriminator (account substitution). */
export function decodeAs(type, raw, program = programId()) {
    if (!raw)
        return null;
    if (raw.owner !== program)
        throw new Error(`${raw.address} is not owned by the finding program`);
    if (!equalBytes(raw.data.subarray(0, 8), accountDiscriminator(idl(), type)))
        throw new Error(`${raw.address} is not a ${type} account`);
    return decodeAccount(idl(), type, raw.data);
}
export async function readAs(rpc, type, address, program) {
    return decodeAs(type, await getAccount(rpc, address), program ?? programId());
}
export async function getSlot(rpc) {
    return rpc("getSlot", [{ commitment: "confirmed" }]);
}
/** Return data of a simulated instruction (e.g. `finding_of`), checked against the program id. */
export function returnDataOf(sim, program = programId()) {
    const rd = sim?.value?.returnData ?? sim?.returnData;
    if (!rd)
        return null;
    if (rd.programId !== program)
        throw new Error(`return data from ${rd.programId}, not the finding program`);
    return fromBase64(rd.data[0]);
}
