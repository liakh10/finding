// Provider keys in memory, masked: each key is read once (env or a key file), XORed with a random pad and kept only as two Buffers
// (external memory, not V8 strings); the plain string exists only while one request's headers are built. The env variable is deleted
// after it is read, so child processes never inherit it. Keys never enter a log line, an error, the journal or a file
// (test/keyleak.test.mjs takes a heap snapshot after real work and greps it, the logs and the data dir).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { PROVIDER_KEY_ENV } from './template.mjs';

export class KeyVault {
  constructor() { this.keys = new Map(); }
  /** reads <ENV> or <ENV>_FILE for every provider; returns the providers that have a key */
  static fromEnv(env = process.env) {
    const v = new KeyVault();
    for (const [provider, name] of Object.entries(PROVIDER_KEY_ENV)) {
      let raw = null;
      if (env[name]) { raw = Buffer.from(env[name].trim(), 'utf8'); delete env[name]; }
      else if (env[`${name}_FILE`] && fs.existsSync(env[`${name}_FILE`])) raw = Buffer.from(fs.readFileSync(env[`${name}_FILE`], 'utf8').trim(), 'utf8');
      if (raw?.length) v.put(provider, raw);
      if (raw) raw.fill(0);
    }
    return v;
  }
  put(provider, raw) {
    const b = Buffer.from(raw);
    const pad = crypto.randomBytes(b.length);
    for (let i = 0; i < b.length; i++) b[i] ^= pad[i];
    this.keys.set(provider, { masked: b, pad });
  }
  has(provider) { return this.keys.has(provider); }
  providers() { return [...this.keys.keys()]; }
  /** runs fn(key) with the plain key; the string is dropped right after (nothing else references it) */
  async use(provider, fn) {
    const k = this.keys.get(provider);
    if (!k) throw new Error(`no key for provider ${provider}`);
    const plain = Buffer.alloc(k.masked.length);
    for (let i = 0; i < plain.length; i++) plain[i] = k.masked[i] ^ k.pad[i];
    try { return await fn(plain.toString('utf8')); } finally { plain.fill(0); }
  }
  toJSON() { return { providers: this.providers() }; }
  [Symbol.for('nodejs.util.inspect.custom')]() { return `KeyVault(${this.providers().join(', ')})`; }
}

/** strips anything that looks like a credential from text that may reach a log (defence in depth) */
export const scrub = s => String(s).replace(/(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|xai-[A-Za-z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{8,})/g, '[redacted]');
