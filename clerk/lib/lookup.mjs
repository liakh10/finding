// R5-04 (audit2 round 5): a draw needs every roll page its tries land on, and a provider's roll grows past what a transaction's
// static account list holds (~35 keys in 1,232 bytes). The crank therefore sends an instruction with many accounts through Address
// Lookup Tables: the tables it is given (launch makes one, program/launch.mjs) are used as they are, and every address none of them
// holds goes into a table the crank owns (made on first need, extended as pages open; its address is kept in the crank's data dir).
// A table holds 256 addresses; a transaction still locks at most 64 accounts, so one assign reaches about 57 roll pages (12,540
// entries per provider); the roll is bounded by the Clerk accounts open at once (R5-01), each with a bond of at least 0.1 SOL.
import fs from 'node:fs';
import web3 from '@solana/web3.js';

const { AddressLookupTableProgram, PublicKey } = web3;
/** an instruction with more accounts than this goes through lookup tables */
export const LOOKUP_OVER = 16;
const EXTEND_CHUNK = 20;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b58 = k => new PublicKey(k).toBase58();

export class Lookups {
  /**
   * @param o {conn, signer (Keypair: pays for and owns the crank's table), file (where the own table's address is kept), tables
   *           (addresses of tables to use read-only, e.g. the launch table), send (async (ixs) => signature, signed by `signer`),
   *           log}
   */
  constructor(o) {
    this.o = o;
    this.conn = o.conn;
    this.me = o.signer.publicKey;
    this.given = (o.tables || []).filter(Boolean).map(t => new PublicKey(t));
    this.own = null;
    try { this.own = new PublicKey(JSON.parse(fs.readFileSync(o.file, 'utf8')).address); } catch { /* first need makes it */ }
  }
  async fetch(addr) { return (await this.conn.getAddressLookupTable(addr, { commitment: 'confirmed' })).value; }
  /** the tables that hold `keys` (signers and program ids stay static), extending (or first making) the crank's own table */
  async tablesFor(ixs) {
    const keys = new Map();
    for (const ix of ixs) for (const k of ix.keys) if (!k.isSigner) keys.set(b58(k.pubkey), k.pubkey);
    for (const ix of ixs) keys.delete(b58(ix.programId));
    const tables = [];
    for (const t of this.given) { const v = await this.fetch(t).catch(() => null); if (v && v.isActive()) tables.push(v); }
    let own = this.own ? await this.fetch(this.own).catch(() => null) : null;
    const held = () => new Set([...tables, ...(own ? [own] : [])].flatMap(t => t.state.addresses.map(b58)));
    const missing = [...keys.values()].filter(k => !held().has(b58(k)));
    if (missing.length) {
      if (!own) {
        const slot = await this.conn.getSlot('finalized');
        const [ix, addr] = AddressLookupTableProgram.createLookupTable({ authority: this.me, payer: this.me, recentSlot: slot });
        await this.o.send([ix]);
        this.own = addr;
        fs.writeFileSync(this.o.file, JSON.stringify({ address: addr.toBase58() }));
        this.o.log?.(`lookup table ${addr.toBase58()} made for the roll pages (R5-04)`);
      }
      for (let i = 0; i < missing.length; i += EXTEND_CHUNK) {
        await this.o.send([AddressLookupTableProgram.extendLookupTable({ lookupTable: this.own, authority: this.me, payer: this.me, addresses: missing.slice(i, i + EXTEND_CHUNK) })]);
      }
      // addresses added in slot s are usable from slot s + 1
      for (let i = 0; i < 60; i++) {
        own = await this.fetch(this.own).catch(() => null);
        const slot = await this.conn.getSlot('confirmed');
        if (own && missing.every(k => own.state.addresses.some(a => a.equals(k))) && BigInt(slot) > BigInt(own.state.lastExtendedSlot)) break;
        await sleep(400);
      }
    }
    const want = new Set(keys.keys());
    return [...tables, ...(own ? [own] : [])].filter(t => t.state.addresses.some(a => want.has(b58(a))));
  }
}
