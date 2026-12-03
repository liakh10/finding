/**
 * Re-verify a finding offline from its sealed receipts (SPEC §3 trust points 1–4): for every sealed seat, the derived salt, the
 * prompt rebuilt from the case text, the canonical request around the seat's template, both Apostille commits, the answer locator and
 * the option; each receipt checked by Apostille's own offline verifier (leaf, promise, inclusion proof, signed head); then the tally
 * recomputed under the asked standard. No network: everything runs on the bytes in the bundle. Chain checks (the batch root on chain,
 * the notary's registered grade) are `verifyFindingOnChain`.
 */
import { fromBase64, toHex, utf8, sha256 } from "./apostille/bytes.js";
import { verifyBundle, toBundle, type Bundle, type Check } from "./apostille/verify.js";
import { verifyOnChain, readNotary, ringEntry } from "./apostille/chain.js";
import { decodeFlags, decodeReceipt, leafOf, type Receipt } from "./apostille/receipt.js";
import { verifyInclusion } from "./apostille/merkle.js";
import { encodeBase58, toAddressBytes } from "./apostille/base58.js";
import { fromHex } from "./apostille/bytes.js";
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
  /**
   * The seat's Apostille receipt: a full bundle (`apostille-bundle-1` or the gateway's /r/:id view, with the notary's signatures), or
   * the chain form the program verified (`{receipt_hex, proof[], epoch_proof?, batch_size?, root?}`, from the answer payload).
   */
  receipt?: Bundle | ChainReceipt | any;
  /** the leaf the program recorded (SealedAnswerPosted), hex */
  leaf?: string;
  /** the clerk's revealed secret (post_sealed_answer), hex: with the bundle's domain and program id it rebuilds the salt */
  secret?: string;
  /** the salt the seat stores after the post, hex */
  salt?: string;
  /** the canonical response bytes the clerk posted (base64) */
  response_b64?: string;
  court?: boolean;
}

export interface ChainReceipt {
  receipt_hex: string;
  proof: string[];
  epoch_proof?: unknown;
  /** batch size and root, when known (Apostille's log or the BatchLog ring); the chain check fills them */
  batch_size?: number;
  root?: string;
}

const isChainReceipt = (x: any): x is ChainReceipt => !!x && typeof x.receipt_hex === "string" && Array.isArray(x.proof) && !x.promise_sig;

export interface FindingBundle {
  format?: string;
  program_id?: string;
  /** the cluster's genesis hash (Config.domain), hex: part of salt v2 */
  domain?: string;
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
  let bundle: Bundle | null = null;
  let r: Receipt;
  try {
    if (isChainReceipt(s.receipt)) r = decodeReceipt(fromHex(s.receipt.receipt_hex));
    else {
      bundle = toBundle(s.receipt, f.apostille_program_id);
      r = bundle.receipt;
    }
  } catch (e) {
    checks.push({ name: "receipt format", ok: false, detail: (e as Error).message });
    return out(false);
  }
  const resp = fromBase64(s.response_b64);
  let salt: Uint8Array;
  if (s.secret && f.domain && f.program_id) {
    salt = await seatSalt({ domain: f.domain, programId: f.program_id, case: f.case, seat: s.seat, clerk: s.clerk, secret: s.secret });
    if (s.salt) checks.push({ name: "salt rebuilt from the revealed secret", ok: toHex(salt) === s.salt.toLowerCase(), detail: "FOF-SALT-2 (domain, program, case, seat, clerk, secret)" });
  } else if (s.salt) {
    salt = fromHex(s.salt);
    checks.push({ name: "salt", ok: salt.length === 32, detail: "as the seat stores it (no secret in the bundle to rebuild it)" });
  } else {
    checks.push({ name: "salt", ok: false, detail: "the bundle has neither the seat's salt nor the clerk's secret" });
    return out(false);
  }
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
  const leaf = toHex(await leafOf(r));
  if (s.leaf) checks.push({ name: "leaf equals the one the program recorded", ok: leaf === s.leaf.toLowerCase() });
  let level = "bytes";
  if (bundle) {
    // Apostille binds promises and heads to the cluster (its Config.domain = the genesis hash, the same cluster as ours)
    const v = await verifyBundle(bundle, { programId: f.apostille_program_id, domain: bundle.domain ?? f.domain });
    checks.push({ name: "Apostille receipt (offline)", ok: v.ok, detail: `${v.level}, claimed grade ${v.claimed_grade}` });
    level = v.level;
  } else {
    const cr = s.receipt as ChainReceipt;
    if (cr.root && cr.batch_size) {
      const incl = await verifyInclusion({ leafHash: fromHex(leaf), index: r.leaf_index, treeSize: cr.batch_size, path: cr.proof, rootHash: cr.root });
      checks.push({ name: "inclusion in the batch root", ok: incl, detail: `seq ${r.batch_seq}, index ${r.leaf_index} of ${cr.batch_size} (root unauthenticated offline)` });
      if (incl) level = "proof";
    } else checks.push({ name: "receipt bytes", ok: true, detail: "chain form: commits checked; the batch root is checked on chain (verifyFindingOnChain)" });
  }
  return out(checks.every((c) => c.ok), { receipt_level: level, reasons_text: loc.reasons_text });
}

export interface VerifyOptions {
  /**
   * Accept attested seats (FF-10): votes under a bond, with no proof that a model was called. Off by default: a finding with an
   * attested seat does not verify unless the caller opts in.
   */
  allowAttested?: boolean;
}

/** Verify a whole finding bundle offline. */
export async function verifyFinding(f: FindingBundle, opts: VerifyOptions = {}): Promise<FindingVerifyResult> {
  const checks: Check[] = [];
  const attested = f.seats.filter((s) => !s.court && s.kind === "attested" && s.option !== NONE).length;
  if (attested) checks.push({ name: "attested seats accepted", ok: !!opts.allowAttested, detail: `${attested} attested seat(s): votes under a bond, no proof of a model call (FF-10)${opts.allowAttested ? "; accepted on purpose" : "; pass allowAttested to accept them"}` });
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

/**
 * The offline checks plus the chain (Apostille's program by address, no scans): each sealed receipt's batch root and size in its
 * notary's BatchLog ring (or the full bundle's chain check), the notary's registered grade + 1 equal to the seat's grade, the notary
 * not faulted for that batch.
 */
export async function verifyFindingOnChain(f: FindingBundle, opts: { rpc: Rpc } & VerifyOptions): Promise<FindingVerifyResult> {
  const res = await verifyFinding(f, opts);
  const apostille = f.apostille_program_id;
  for (const [i, s] of f.seats.filter((x) => !x.court).entries()) {
    if (s.kind !== "sealed" || !s.receipt) continue;
    const seat = res.seats[i];
    const add = (c: Check) => {
      seat.checks.push(c);
      seat.ok = seat.ok && c.ok;
    };
    if (!isChainReceipt(s.receipt)) {
      const c = await verifyOnChain(toBundle(s.receipt, apostille), { rpc: opts.rpc, programId: apostille, domain: f.domain });
      add({ name: "Apostille receipt (chain)", ok: c.ok, detail: `${c.level}, registered grade ${c.chain.registered_grade}` });
      seat.receipt_level = c.level;
      continue;
    }
    const r = decodeReceipt(fromHex(s.receipt.receipt_hex));
    const notary = await readNotary(opts.rpc, r.notary, apostille);
    if (!notary) {
      add({ name: "notary registered on chain", ok: false, detail: r.notary });
      continue;
    }
    add({ name: "seat grade equals the notary's registered grade", ok: sealedGrade(notary.grade) === s.grade, detail: `registered ${notary.grade_name}` });
    const faulted = notary.status === 3 && BigInt(r.batch_seq) >= BigInt(notary.fault_seq);
    add({ name: "notary not faulted for this batch", ok: !faulted });
    const bl = await opts.rpc("getAccountInfo", [encodeBase58(toAddressBytes(notary.batch_log)), { encoding: "base64", commitment: "confirmed" }]);
    const entry = bl?.value && bl.value.owner === (apostille ?? bl.value.owner) ? ringEntry(fromBase64(bl.value.data[0]), BigInt(r.batch_seq)) : null;
    if (!entry) {
      add({ name: "batch root on chain", ok: true, detail: "the batch left the BatchLog ring: the program checked it at post time (epoch proofs not re-run here)" });
      continue;
    }
    const incl = await verifyInclusion({ leafHash: await leafOf(r), index: r.leaf_index, treeSize: entry.size, path: s.receipt.proof, rootHash: entry.root });
    add({ name: "inclusion in the batch root on chain", ok: incl, detail: `BatchLog seq ${r.batch_seq}, posted at slot ${entry.posted_slot}` });
    if (incl) seat.receipt_level = "included";
  }
  res.ok = res.checks.every((c) => c.ok) && res.seats.every((s) => s.ok);
  return res;
}

/** sha256 of a reasons text (helper for tests and fixtures). */
export async function hashText(t: string): Promise<string> {
  return hex(await sha256(utf8(t)));
}

export type { AddressLike };
