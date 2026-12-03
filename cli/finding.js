#!/usr/bin/env node
// The finding CLI, run from our repository: `npx -y github:liakh10/finding <command>` (CONTRACT §10; the npm name `finding` is not ours): read the docket and findings, re-verify a finding from its receipts, state a case or request a
// review with a local keypair, print any instruction of the IDL, start the MCP server, or hand over to the clerk.
// No runtime dependencies. Keys: a keypair file path only (never printed, never sent anywhere but as signatures).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import * as sdk from "../sdk/dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = "0.1.0";
const HELP = `finding ${VERSION}: an on-chain bench of AI models (Finding of Fact)

usage: finding <command> [options]

read
  get <case>                 the finding: option, standard, status (provisional, final, overturned, no finding), grade
  case <case>                the case: question, options, record, each seat's model, answer, reasons, grade, receipt
  verify <case|bundle.json>  re-check a finding from its receipts without trusting the API (--rpc adds the chain checks)
                             findings with attested seats (votes under a bond, no proof of a model call) are refused
                             unless --allow-attested (also for get)
  docket [--status s] [--limit n] [--asker key]
  stats | census | clerks | templates | benches | status

write (signs with a local keypair file; --rpc required)
  ask --question q --option a --option b [--option c..] [--record-file f | --record text]
      [--bench 1] [--standard balance|clear|beyond] [--answer-slots n] [--review-slots n] --keypair k.json
  review <case> --keypair k.json

tools
  ix [name]                  list the program's instructions, or one with its accounts and args
  mcp                        run the MCP server over stdio (FINDING_API or FINDING_STATE)
  clerk ...                  run the clerk (answers seats with your own provider keys)

options
  --api URL    the API origin (env FINDING_API, default http://127.0.0.1:5953)
  --rpc URL    a Solana RPC (env FINDING_RPC)
  --json       print JSON
A finding is what the named models answered on the stated record. It is never a statement of truth.`;

function parse(argv) {
  const out = { _: [], option: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (k === "json" || k === "help" || k === "allow-attested" || k === "verbose") out[k] = true;
      else {
        const v = argv[++i];
        if (v === undefined) throw new Error(`--${k} needs a value`);
        if (k === "option") out.option.push(v);
        else out[k] = v;
      }
    } else out._.push(a);
  }
  return out;
}

const env = process.env;
const say = (s = "") => process.stdout.write(s + "\n");
const fail = (m, code = 1) => {
  process.stderr.write(`finding: ${m}\n`);
  process.exit(code);
};

function client(o) {
  return new sdk.FindingClient({ base: o.api || env.FINDING_API || "http://127.0.0.1:5953" });
}

function rpcOf(o) {
  const u = o.rpc || env.FINDING_RPC;
  if (!u) fail("pass --rpc (or set FINDING_RPC)");
  return sdk.httpRpc(u);
}

async function signerOf(o) {
  const p = o.keypair || env.FINDING_KEYPAIR;
  if (!p) fail("pass --keypair <path to a keypair file>");
  let arr;
  try {
    arr = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    fail("the keypair file is not a JSON array of 64 numbers");
  }
  if (!Array.isArray(arr) || arr.length !== 64) fail("the keypair file is not a JSON array of 64 numbers");
  return sdk.signerFromSecret(Uint8Array.from(arr));
}

const grade = (g) => (g === "attested" ? "attested" : g ? `sealed ${g}` : "-");
const out = (o, data, text) => say(o.json ? JSON.stringify(data, null, 2) : text());

function findingText(f) {
  if (!f) return "no finding yet";
  const what = f.option ? `${f.option}${f.label ? ` · ${f.label}` : ""}` : "no option";
  return `${what}\n  standard ${f.standard}${f.standard_met === false ? " (not met)" : ""} · ${f.status}${f.status === "provisional" && f.final_after_slot ? ` (final after slot ${f.final_after_slot})` : ""} · lowest grade ${grade(f.lowest_grade)}\n  votes ${(f.votes ?? []).map((v, i) => `${sdk.LETTERS[i]}:${v}`).join(" ")}`;
}

async function cmdVerify(o) {
  const t = o._[1];
  if (!t) fail("verify <case|bundle.json>");
  let bundle;
  if (fs.existsSync(t)) bundle = JSON.parse(fs.readFileSync(t, "utf8"));
  else bundle = await client(o).bundle(t);
  const allowAttested = !!o["allow-attested"];
  const v = o.rpc || env.FINDING_RPC ? await sdk.verifyFindingOnChain(bundle, { rpc: rpcOf(o), allowAttested }) : await sdk.verifyFinding(bundle, { allowAttested });
  out(o, v, () => {
    const lines = [`${v.ok ? "VERIFIED" : "FAILED"} · case ${v.case} · finding ${v.letter ?? "none"} (recomputed ${v.recomputed_option === 255 ? "none" : sdk.LETTERS[v.recomputed_option]})`];
    for (const c of v.checks) lines.push(`  ${c.ok ? "ok  " : "FAIL"} ${c.name}${c.detail ? ` · ${c.detail}` : ""}`);
    for (const s of v.seats) {
      lines.push(`  seat ${s.seat} · ${s.kind} · ${s.letter ?? "-"} · receipt ${s.receipt_level ?? "-"} · ${s.ok ? "ok" : "FAIL"}`);
      for (const c of s.checks) if (!c.ok || o.verbose) lines.push(`      ${c.ok ? "ok  " : "FAIL"} ${c.name}${c.detail ? ` · ${c.detail}` : ""}`);
    }
    if (!o.rpc && !env.FINDING_RPC) lines.push("  (offline: add --rpc to check each batch root and notary grade on chain)");
    return lines.join("\n");
  });
  process.exitCode = v.ok ? 0 : 3;
}

async function cmdAsk(o) {
  const record = o["record-file"] ? fs.readFileSync(o["record-file"], "utf8") : (o.record ?? "");
  const text = { question: o.question ?? "", options: o.option, record };
  const problems = sdk.validateCaseText(text);
  if (problems.length) fail(problems.join("\n  "));
  if (!sdk.FINDING_IDL) fail("the program's IDL is not committed yet: stating cases opens with it", 4);
  const signer = await signerOf(o);
  const rpc = rpcOf(o);
  const prepared = await sdk.stateCaseTxs({ rpc, payer: signer.publicKey, text, bench: Number(o.bench ?? 1), standard: o.standard ?? "clear", answer_slots: Number(o["answer-slots"] ?? 1500), review_slots: Number(o["review-slots"] ?? 9000), programId: o.program || env.FINDING_PROGRAM_ID });
  const sigs = [];
  for (const b64 of prepared.transactions) {
    const p = sdk.parseTransaction(sdk.fromBase64(b64));
    const sig = await signer.sign(p.message);
    sigs.push(await sdk.sendAndConfirm(rpc, sdk.serializeTransaction(p.message, [sig])));
  }
  out(o, { ...prepared, signatures: sigs }, () => `case ${prepared.case}\n  paid up to ${prepared.quote.total} lamports · ${sigs.length} transaction(s)\n  follow: finding get ${prepared.case}`);
}

async function cmdReview(o) {
  const c = o._[1];
  if (!c) fail("review <case> --keypair k.json");
  if (!sdk.FINDING_IDL) fail("the program's IDL is not committed yet", 4);
  const signer = await signerOf(o);
  const rpc = rpcOf(o);
  const r = await sdk.requestReviewTx({ rpc, reviewer: signer.publicKey, case: c, programId: o.program || env.FINDING_PROGRAM_ID });
  const p = sdk.parseTransaction(sdk.fromBase64(r.transaction));
  const sig = await sdk.sendAndConfirm(rpc, sdk.serializeTransaction(p.message, [await signer.sign(p.message)]));
  out(o, { ...r, signature: sig }, () => `review requested for ${c}\n  deposit ${r.deposit} lamports · the Full Court answers within its window\n  signature ${sig}`);
}

function cmdIx(o) {
  if (!sdk.FINDING_IDL) fail("the program's IDL is not committed yet", 4);
  const list = sdk.listInstructions();
  const name = o._[1];
  if (!name) return out(o, list, () => list.map((x) => `${x.name}(${x.args.join(", ")})`).join("\n"));
  const x = list.find((y) => y.name === name);
  if (!x) fail(`no instruction ${name}`);
  out(o, x, () => `${x.name}\n  args: ${x.args.join(", ") || "-"}\n  accounts: ${x.accounts.join(", ")}`);
}

async function main() {
  let o;
  try {
    o = parse(process.argv.slice(2));
  } catch (e) {
    fail(e.message, 2);
  }
  const cmd = o._[0];
  if (!cmd || o.help || cmd === "help") return say(HELP);
  if (cmd === "version" || cmd === "--version") return say(VERSION);
  const c = () => client(o);
  switch (cmd) {
    case "get": {
      if (!o._[1]) fail("get <case>");
      const f = await c().finding(o._[1]);
      if (f.lowest_grade === "attested" && !o["allow-attested"]) {
        out(o, f, () => `${findingText(f)}\n  NOT ACCEPTED: attested seats are votes under a bond, with no proof that a model was called (pass --allow-attested to accept)`);
        process.exitCode = 3;
        return;
      }
      return out(o, f, () => findingText(f));
    }
    case "case": {
      if (!o._[1]) fail("case <case>");
      const k = await c().case(o._[1]);
      return out(o, k, () =>
        [
          `case ${k.case} · bench ${k.bench_name ?? k.bench_id} · standard ${k.standard} · ${k.status}`,
          `Q: ${k.question}`,
          ...k.options.map((x, i) => `   ${sdk.LETTERS[i]}. ${x}`),
          k.record ? `record: ${Buffer.byteLength(k.record)} bytes` : "record: none",
          "",
          ...k.seats.map((s) => `seat ${s.index} · ${s.provider ?? "?"} ${s.model ?? ""} · ${s.option ?? "-"} · ${grade(s.grade)} · ${s.status}${s.reasons ? `\n    "${s.reasons}"` : ""}`),
          "",
          `finding: ${findingText(k.finding)}`,
        ].join("\n"),
      );
    }
    case "verify":
      return cmdVerify(o);
    case "docket": {
      const r = await c().cases({ status: o.status, limit: o.limit ? Number(o.limit) : 20, asker: o.asker, before: o.before });
      return out(o, r, () => r.cases.map((x) => `${x.case.slice(0, 10)}… ${String(x.status).padEnd(11)} ${x.option ?? "-"}  ${x.seat_votes.map((v) => v ?? "·").join("")}  ${x.question}`).join("\n") || "no cases");
    }
    case "stats": {
      const s = await c().stats();
      return out(o, s, () => `findings ${s.findings.final} final, ${s.findings.provisional} provisional, ${s.findings.overturned} overturned, ${s.findings.no_finding} no finding\nseats sealed A ${s.seats.sealed_a}, sealed B ${s.seats.sealed_b}, attested ${s.seats.attested}\nSOL paid to clerks ${Number(BigInt(s.lamports_to_clerks)) / 1e9}\nprograms citing ${s.citing_programs} · clerks active ${s.clerks_active}`);
    }
    case "census":
    case "clerks":
    case "templates":
    case "benches":
    case "status": {
      const r = await c()[cmd]();
      return say(JSON.stringify(r, null, 2));
    }
    case "ask":
      return cmdAsk(o);
    case "review":
      return cmdReview(o);
    case "ix":
      return cmdIx(o);
    case "mcp": {
      const p = spawn(process.execPath, [path.join(here, "../mcp/stdio.js")], { stdio: "inherit", env });
      return p.on("exit", (code) => process.exit(code ?? 0));
    }
    case "clerk": {
      const bin = path.join(here, "../clerk/bin/clerk.mjs");
      if (!fs.existsSync(bin) || !fs.existsSync(path.join(here, "../clerk/node_modules"))) fail("run the clerk from a clone: git clone https://github.com/liakh10/finding && cd finding/clerk && npm ci && node bin/clerk.mjs");
      const p = spawn(process.execPath, [bin, ...process.argv.slice(3)], { stdio: "inherit", env });
      return p.on("exit", (code) => process.exit(code ?? 0));
    }
  }
  fail(`unknown command ${cmd} (finding help)`, 2);
}

main().catch((e) => fail(e?.message ?? String(e)));
