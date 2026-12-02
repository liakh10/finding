/* Byte helpers for the indexer and the watcher (Node only, no dependencies). */
import { createHash } from 'node:crypto';

export const enc = new TextEncoder();
export const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function sha256(...parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' ? enc.encode(p) : p);
  return new Uint8Array(h.digest());
}

export const equal = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
};

export const hex = b => Buffer.from(b).toString('hex');
export function fromHex(h, len) {
  const s = String(h ?? '').replace(/^0x/, '');
  if (!/^([0-9a-fA-F]{2})*$/.test(s)) throw new Error('bad hex');
  const b = new Uint8Array(Buffer.from(s, 'hex'));
  if (len !== undefined && b.length !== len) throw new Error(`bad hex length ${b.length}, want ${len}`);
  return b;
}

export const u8 = n => Uint8Array.of(Number(n) & 0xff);
export function u16le(n) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, Number(n), true); return b; }
export function u32le(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, Number(n), true); return b; }
export function u64le(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; }

const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const AI = Object.fromEntries([...A].map((c, i) => [c, i]));
export function b58(bytes) {
  let z = 0;
  while (z < bytes.length && bytes[z] === 0) z++;
  let n = 0n;
  for (const x of bytes) n = n * 256n + BigInt(x);
  let s = '';
  while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; }
  return '1'.repeat(z) + s;
}
export function fromB58(s, len) {
  s = String(s);
  let z = 0;
  while (z < s.length && s[z] === '1') z++;
  let n = 0n;
  for (const c of s) { const v = AI[c]; if (v === undefined) throw new Error('bad base58'); n = n * 58n + BigInt(v); }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  const out = Uint8Array.from([...new Array(z).fill(0), ...bytes]);
  if (len !== undefined && out.length !== len) throw new Error(`bad base58 length ${out.length}, want ${len}`);
  return out;
}
export const isKey = s => { try { return fromB58(s).length === 32; } catch { return false; } };

/* PDA derivation (ed25519 off-curve check), no dependency */
const P = 2n ** 255n - 19n;
const D = (-121665n * inv(121666n)) % P;
function mod(a) { const r = a % P; return r < 0n ? r + P : r; }
function pow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; }
function inv(a) { return pow(mod(a), P - 2n); }
export function onCurve(b) {
  if (b.length !== 32) return false;
  const c = Uint8Array.from(b);
  c[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(c[i]);
  if (y >= P) return false;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  const x2 = mod(u * inv(v));
  if (x2 === 0n) return (b[31] & 0x80) === 0;
  return pow(x2, (P - 1n) / 2n) === 1n;
}
export function findPda(seeds, programId) {
  const pid = typeof programId === 'string' ? fromB58(programId, 32) : programId;
  const parts = seeds.map(s => (typeof s === 'string' ? enc.encode(s) : s));
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(...parts, Uint8Array.of(bump), pid, 'ProgramDerivedAddress');
    if (!onCurve(h)) return [b58(h), bump];
  }
  throw new Error('no PDA');
}

/** JSON with bigints as decimal strings and Uint8Array as hex */
export const jsonReplacer = (k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? hex(v) : v);
