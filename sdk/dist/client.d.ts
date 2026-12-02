/** A small client for the public API v1 (CONTRACT §9). fetch only; every number that can exceed 2^53 is a decimal string. */
import { type FindingBundle, type FindingVerifyResult } from "./verify.js";
export interface ClientOptions {
    /** API origin, e.g. https://<site> (the client appends /v1) */
    base: string;
    fetch?: typeof fetch;
    headers?: Record<string, string>;
}
export declare class ApiError extends Error {
    status: number;
    code: string;
    body?: unknown | undefined;
    constructor(status: number, code: string, message: string, body?: unknown | undefined);
}
export declare class FindingClient {
    private base;
    private f;
    private headers;
    constructor(o: ClientOptions);
    private req;
    index(): Promise<any>;
    stats(): Promise<any>;
    cases(q?: {
        status?: string;
        bench?: number;
        asker?: string;
        limit?: number;
        before?: string;
    }): Promise<any>;
    case(id: string): Promise<any>;
    finding(id: string): Promise<any>;
    /** the full verification bundle of a finding (case text, templates, receipts, response bytes) */
    bundle(id: string): Promise<FindingBundle>;
    census(q?: Record<string, unknown>): Promise<any>;
    clerks(q?: Record<string, unknown>): Promise<any>;
    clerk(id: string): Promise<any>;
    templates(): Promise<any>;
    benches(): Promise<any>;
    cites(): Promise<any>;
    status(): Promise<any>;
    /** Build the unsigned transactions that state a case (the caller signs). */
    prepareCase(body: unknown): Promise<any>;
    /** x402: without `payment` the API answers 402 with an `upto` requirement; retry with the X-PAYMENT header. */
    stateCase(body: unknown, payment?: string): Promise<any>;
    /** Fetch the bundle and verify it locally (trusts nothing in the API's answer). */
    verify(id: string): Promise<FindingVerifyResult>;
}
