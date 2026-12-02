/* A small JSON-RPC client (no dependency): a comma list of endpoints, rotated on failure, with retries. Read methods only, plus
   sendTransaction for the watcher's proofs. Every getTransaction asks maxSupportedTransactionVersion 1 (Agave rule). */
export class Rpc {
  constructor(urls, { commitment = 'confirmed', retries = 4, timeoutMs = 20000, fetchImpl = fetch } = {}) {
    this.urls = (Array.isArray(urls) ? urls : String(urls).split(',')).map(s => s.trim()).filter(Boolean);
    if (!this.urls.length) throw new Error('no RPC url');
    Object.assign(this, { commitment, retries, timeoutMs, fetch: fetchImpl });
    this.i = 0; this.id = 0;
  }

  async call(method, params = []) {
    let last;
    for (let a = 0; a <= this.retries; a++) {
      const url = this.urls[this.i % this.urls.length];
      try {
        const r = await this.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }), signal: AbortSignal.timeout(this.timeoutMs) });
        if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`rpc ${r.status}`), { retry: true });
        const j = await r.json();
        if (j.error) {
          const e = new Error(`${method}: ${j.error.message}`); e.rpc = j.error;
          if (j.error.code === -32005 || j.error.code === -32004 || j.error.code === -32007) { e.retry = true; throw e; }
          throw e;
        }
        return j.result;
      } catch (e) {
        last = e;
        if (e.rpc && !e.retry) throw e;
        this.i++;
        await new Promise(res => setTimeout(res, Math.min(4000, 200 * 2 ** a)));
      }
    }
    throw last;
  }

  slot() { return this.call('getSlot', [{ commitment: this.commitment }]); }
  signatures(address, { until, before, limit = 1000 } = {}) {
    const o = { commitment: this.commitment, limit };
    if (until) o.until = until; if (before) o.before = before;
    return this.call('getSignaturesForAddress', [address, o]);
  }
  tx(sig) { return this.call('getTransaction', [sig, { commitment: this.commitment, maxSupportedTransactionVersion: 1, encoding: 'json' }]); }
  /** accounts by address: [{lamports, owner, data: Uint8Array} | null] (chunks of 100) */
  async accounts(keys) {
    const out = [];
    for (let i = 0; i < keys.length; i += 100) {
      const part = keys.slice(i, i + 100);
      const r = await this.call('getMultipleAccounts', [part, { commitment: this.commitment, encoding: 'base64' }]);
      for (const v of r.value) out.push(v ? { lamports: v.lamports, owner: v.owner, data: new Uint8Array(Buffer.from(v.data[0], 'base64')), executable: v.executable } : null);
    }
    return out;
  }
  async account(key) { return (await this.accounts([key]))[0]; }
  rentFor(len) { return this.call('getMinimumBalanceForRentExemption', [len]); }
  latestBlockhash() { return this.call('getLatestBlockhash', [{ commitment: this.commitment }]).then(r => r.value); }
  send(base64Tx, { skipPreflight = false } = {}) { return this.call('sendTransaction', [base64Tx, { encoding: 'base64', skipPreflight, preflightCommitment: this.commitment, maxRetries: 3 }]); }
  simulate(base64Tx) { return this.call('simulateTransaction', [base64Tx, { encoding: 'base64', commitment: this.commitment, sigVerify: false, replaceRecentBlockhash: true }]).then(r => r.value); }
  status(sig) { return this.call('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]).then(r => r.value[0]); }
}
