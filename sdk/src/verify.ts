/**
 * Re-verify a finding offline from its sealed receipts (SPEC §3 trust points 1–4): for every sealed seat, the derived salt, the
 * prompt rebuilt from the case text, the canonical request around the seat's template, both Apostille commits, the answer locator and
 * the option; each receipt checked by Apostille's own offline verifier (leaf, promise, inclusion proof, signed head); then the tally
 * recomputed under the asked standard. No network: everything runs on the bytes in the bundle. Chain checks (the batch root on chain,
 * the notary's registered grade) are `verifyFindingOnChain`.
 */
import { fromBase64, toHex, utf8, sha256 } from "./apostille/bytes.js";
import { verifyBundle, toBundle, type Bundle, type Check } from "./apostille/verify.js";
import { verifyOnChain } from "./apostille/chain.js";
import { decodeFlags } from "./apostille/receipt.js";
import type { AddressLike } from "./apostille/base58.js";
import type { Rpc } from "./apostille/chain.js";
import {
  assemblePrompt,
  canonicalRequest,
  locateAnswer,
  modelHash,
  recordHash,
  requestCommit,
  responseCommit,
  seatSalt,
  validateCaseText,
  LETTERS,
  RULE_TEXT_1,
  type CaseText,
  type TemplateBytes,
} from "./bytes.js";
import { tally, NONE, sealedGrade, type Standard } from "./tally.js";

export const FINDING_BUNDLE_FORMAT = "finding-bundle-1";

export interface SeatBundle {
  seat: number;
  clerk: string;
  /** "sealed" (Apostille receipt) or "attested" (two clerks' reveals; nothing to re-verify offline but the commits) */
  kind: "sealed" | "attested" | "empty" | "void";
  weight: number;
  template?: TemplateBytes & { address?: string };
  /** the option the program recorded (0..5, or 255) */
  option: number;
  grade: number;
  reasons_hash?: string;
  /** Apostille receipt bundle (`apostille-bundle-1`, or the gateway's /r/:id view) */
  receipt?: Bundle | any;
  /** the canonical response bytes the clerk posted (base64) */
  response_b64?: string;
  court?: boolean;
}

export interface FindingBundle {
  format?: string;
  program_id?: string;
  apostille_program_id?: string;
  case: string;
  text: CaseText;
  record_hash?: string;
  standard: Standard | number;
  min_seats: number;
  /** the FOF-RULE text (defaults to RULE_TEXT_1) */
  rule_text?: string;
  seats: SeatBundle[];
  finding: { option: number; status?: string; weights?: number[] };
}

export interface SeatCheck {
  seat: number;
  ok: boolean;
  kind: SeatBundle["kind"];
  option: number;
  letter: string | null;
  receipt_level?: string;
  checks: Check[];
  reasons_text?: string;
}

export interface FindingVerifyResult {
  ok: boolean;
  case: string;
  option: number;
  letter: string | null;
  recomputed_option: number;
  seats: SeatCheck[];
  checks: Check[];
}

const hex = (x: Uint8Array) => toHex(x);

export async function verifySeat(f: FindingBundle, s: SeatBundle): Promise<SeatCheck> {
  const checks: Check[] = [];
  const out = (ok: boolean, extra: Partial<SeatCheck> = {}): SeatCheck => ({ seat: s.seat, ok, kind: s.kind, option: s.option, letter: s.option < 6 ? LETTERS[s.option] : null, checks, ...extra });
  if (s.kind !== "sealed") {
    checks.push({ name: "seat kind", ok: true, detail: `${s.kind}: no sealed receipt to check offline` });
    return out(true);
  }
  if (!s.template || !s.receipt || !s.response_b64) {
    checks.push({ name: "bundle complete", ok: false, detail: "a sealed seat needs its template, receipt and response bytes" });
    return out(false);
  }
  const tpl = s.template;
  let bundle: Bundle;
  try {
    bundle = toBundle(s.receipt, f.apostille_program_id);
  } catch (e) {
    checks.push({ name: "receipt format", ok: false, detail: (e as Error).message });
    return out(false);
  }
  const r = bundle.receipt;
  const resp = fromBase64(s.response_b64);
  const salt = await seatSalt(f.case, s.seat, s.clerk);
  const prompt = assemblePrompt(f.case, f.text, f.rule_text ?? RULE_TEXT_1);
  const canon = canonicalRequest(tpl, prompt);
  const rc = hex(await requestCommit(salt, canon));
  const pc = hex(await responseCommit(salt, resp));
  const flags = decodeFlags(r.flags);
  checks.push({ name: "provider and endpoint", ok: r.provider_id === tpl.provider_id && r.endpoint_id === tpl.endpoint_id, detail: `${r.provider_id}/${r.endpoint_id}` });
  checks.push({ name: "model requested", ok: hex(await modelHash(r.model_requested)) === hex(await modelHash(tpl.model)), detail: r.model_requested });
  checks.push({ name: "request rebuilt from the case", ok: rc === r.request_commit.toLowerCase(), detail: "sha256(APOSTILLE-REQ-1 ‖ salt ‖ prefix ‖ json_escape(prompt) ‖ suffix)" });
  checks.push({ name: "response bytes match the seal", ok: pc === r.response_commit.toLowerCase() });
  checks.push({ name: "no upstream error", ok: !flags.upstream_error });
  checks.push({ name: "seat grade equals the receipt's", ok: flags.grade !== "unknown" && sealedGrade(["B", "A", "A+"].indexOf(flags.grade)) === s.grade, detail: `claimed ${flags.grade}; the registered grade is checked on chain` });
  const loc = await locateAnswer(resp, tpl, f.text.options.length);
  checks.push({ name: "answer located once", ok: loc.ok, detail: loc.ok ? `option ${loc.letter}` : `${loc.error}: ${loc.reason}` });
  if (loc.ok) checks.push({ name: "option equals the recorded vote", ok: loc.option === s.option, detail: `${loc.letter} vs ${s.option < 6 ? LETTERS[s.option] : "none"}` });
  if (loc.ok && s.reasons_hash) checks.push({ name: "reasons hash", ok: loc.reasons_hash === s.reasons_hash.toLowerCase() });
  const v = await verifyBundle(bundle, { programId: f.apostille_program_id });
  checks.push({ name: "Apostille receipt (offline)", ok: v.ok, detail: `${v.level}, claimed grade ${v.claimed_grade}` });
  return out(checks.every((c) => c.ok), { receipt_level: v.level, reasons_text: loc.reasons_text });
}

/** Verify a whole finding bundle offline. */
export async function verifyFinding(f: FindingBundle): Promise<FindingVerifyResult> {
  const checks: Check[] = [];
  if (f.format && f.format !== FINDING_BUNDLE_FORMAT) checks.push({ name: "format", ok: false, detail: `unknown format ${f.format}` });
  const problems = validateCaseText(f.text);
  checks.push({ name: "case text within limits", ok: problems.length === 0, detail: problems.join("; ") || undefined });
  if (f.record_hash) checks.push({ name: "record hash", ok: (await recordHash(f.text)) === f.record_hash.toLowerCase() });
  const seats: SeatCheck[] = [];
  for (const s of f.seats.filter((x) => !x.court)) seats.push(await verifySeat(f, s));
  const votes = f.seats.filter((x) => !x.court).map((s, i) => ({ option: seats[i].ok && (s.kind === "sealed" || s.kind === "attested") ? s.option : null, weight: s.weight, grade: s.grade }));
  const t = tally(votes, f.standard, f.min_seats, f.text.options.length);
  checks.push({ name: "tally recomputed", ok: t.option === f.finding.option, detail: t.reason });
  const ok = checks.every((c) => c.ok) && seats.every((s) => s.ok);
  return { ok, case: f.case, option: f.finding.option, letter: f.finding.option !== NONE && f.finding.option < 6 ? LETTERS[f.finding.option] : null, recomputed_option: t.option, seats, checks };
}

/** The offline checks plus the chain: each sealed receipt's batch root on chain and the notary's registered grade (Apostille). */
export async function verifyFindingOnChain(f: FindingBundle, opts: { rpc: Rpc }): Promise<FindingVerifyResult> {
  const res = await verifyFinding(f);
  for (const [i, s] of f.seats.filter((x) => !x.court).entries()) {
    if (s.kind !== "sealed" || !s.receipt) continue;
    const c = await verifyOnChain(toBundle(s.receipt, f.apostille_program_id), { rpc: opts.rpc, programId: f.apostille_program_id });
    res.seats[i].checks.push({ name: "Apostille receipt (chain)", ok: c.ok, detail: `${c.level}, registered grade ${c.chain.registered_grade}` });
    res.seats[i].ok = res.seats[i].ok && c.ok;
    res.seats[i].receipt_level = c.level;
  }
  res.ok = res.checks.every((c) => c.ok) && res.seats.every((s) => s.ok);
  return res;
}

/** sha256 of a reasons text as the program hashes the escaped bytes (helper for tests and fixtures). */
export async function hashText(t: string): Promise<string> {
  return hex(await sha256(utf8(t)));
}

export type { AddressLike };
