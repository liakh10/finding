/** A small client for the public API v1 (CONTRACT §9). fetch only; every number that can exceed 2^53 is a decimal string. */
import { verifyFinding, type FindingBundle, type FindingVerifyResult } from "./verify.js";

export interface ClientOptions {
  /** API origin, e.g. https://<site> (the client appends /v1) */
  base: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body?: unknown) {
    super(message);
  }
}

export class FindingClient {
  private base: string;
  private f: typeof fetch;
  private headers: Record<string, string>;
  constructor(o: ClientOptions) {
    this.base = o.base.replace(/\/+$/, "").replace(/\/v1$/, "");
    this.f = o.fetch ?? fetch;
    this.headers = o.headers ?? {};
  }
  private async req(method: string, path: string, query?: Record<string, unknown>, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
    const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString() : "";
    const res = await this.f(`${this.base}/v1/${path}${qs ? `?${qs}` : ""}`, {
      method,
      headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...this.headers, ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let j: any = null;
    try {
      j = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    if (res.status === 402) return { status: 402, payment: j, headers: { "payment-required": res.headers.get("payment-required"), "x-payment-response": res.headers.get("x-payment-response") } };
    if (!res.ok) throw new ApiError(res.status, j?.error?.code ?? "http_error", j?.error?.message ?? `HTTP ${res.status}`, j);
    return j;
  }
  index() { return this.req("GET", ""); }
  stats() { return this.req("GET", "stats"); }
  cases(q: { status?: string; bench?: number; asker?: string; limit?: number; before?: string } = {}) { return this.req("GET", "cases", q); }
  case(id: string) { return this.req("GET", `cases/${encodeURIComponent(id)}`); }
  finding(id: string) { return this.req("GET", `findings/${encodeURIComponent(id)}`); }
  /** the full verification bundle of a finding (case text, templates, receipts, response bytes) */
  bundle(id: string): Promise<FindingBundle> { return this.req("GET", `findings/${encodeURIComponent(id)}/bundle`); }
  census(q: Record<string, unknown> = {}) { return this.req("GET", "census", q); }
  clerks(q: Record<string, unknown> = {}) { return this.req("GET", "clerks", q); }
  clerk(id: string) { return this.req("GET", `clerks/${encodeURIComponent(id)}`); }
  templates() { return this.req("GET", "templates"); }
  benches() { return this.req("GET", "benches"); }
  cites() { return this.req("GET", "cites"); }
  status() { return this.req("GET", "status"); }
  /** Build the unsigned transactions that state a case (the caller signs). */
  prepareCase(body: unknown) { return this.req("POST", "cases/prepare", undefined, body); }
  /** x402: without `payment` the API answers 402 with an `upto` requirement; retry with the X-PAYMENT header. */
  stateCase(body: unknown, payment?: string) { return this.req("POST", "cases", undefined, body, payment ? { "x-payment": payment } : {}); }
  /** Fetch the bundle and verify it locally (trusts nothing in the API's answer). */
  async verify(id: string): Promise<FindingVerifyResult> {
    return verifyFinding(await this.bundle(id));
  }
}
