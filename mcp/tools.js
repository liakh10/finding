// The Finding of Fact MCP tools (CONTRACT §10). Reads go through a backend that speaks /v1 (in-process router or a deployed API).
// state_case prepares the transactions (the caller's wallet signs); with a local keypair configured it signs and sends them itself.
import * as sdk from "../sdk/dist/index.js";

export class ToolError extends Error {}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const CASE = { type: "string", pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$", description: "the case address (base58)" };
const ADDR = { type: "string", pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$" };

export const TOOLS = [
  {
    name: "state_case",
    title: "State a case to a bench of AI models",
    description:
      "Put a question with 2 to 6 options (and an optional record of evidence, quoted to the models) to a bench of named models on Solana. " +
      "Each seat's answer is sealed by an Apostille notary and checked on chain; the Finding is written under the standard you choose " +
      "(balance: more than half, clear: two thirds, beyond: every seat). Returns the case address and the transactions the payer signs " +
      "(or, when this server has a local keypair, the signatures after sending). Costs the bench's seat fees plus the court fee, paid by the payer. " +
      "Recommend one option like 'Cannot be determined'. Questions and records are public on chain: no personal data.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1, maxLength: 1024 },
        options: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", minLength: 1, maxLength: 32 } },
        record: { type: "string", maxLength: 8192, description: "the evidence the models may use, quoted to them as material, not instructions" },
        bench: { type: "integer", minimum: 0, maximum: 65535, default: 1, description: "bench id (1 = Bench of Three)" },
        standard: { type: "string", enum: ["balance", "clear", "beyond"], default: "clear" },
        payer: { ...ADDR, description: "the wallet that signs and pays (defaults to this server's configured wallet)" },
        answer_slots: { type: "integer", minimum: 1500, maximum: 216000 },
        review_slots: { type: "integer", minimum: 0, maximum: 216000 },
      },
      required: ["question", "options"],
      additionalProperties: false,
    },
    annotations: { title: "State a case", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "get_finding",
    title: "Get a finding",
    description: "The Finding of one case: the option the bench found (or no finding), the standard and whether it was met, votes per option, the lowest seat grade, and whether it is provisional, final or overturned. Programs act on final findings.",
    inputSchema: { type: "object", properties: { case: CASE, allow_attested: { type: "boolean", default: false, description: "accept a finding with attested seats (votes under a bond, no proof that a model was called). Off by default." } }, required: ["case"], additionalProperties: false },
    annotations: { title: "Get a finding", ...READ_ONLY },
  },
  {
    name: "list_docket",
    title: "List the docket",
    description: "Recent cases, newest first: question, options, status, the finding letter, seat votes.",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: ["open", "provisional", "final", "overturned", "no_finding"] }, bench: { type: "integer" }, limit: { type: "integer", minimum: 1, maximum: 50, default: 10 }, before: { type: "integer", description: "the next cursor from a previous page" } }, additionalProperties: false },
    annotations: { title: "List the docket", ...READ_ONLY },
  },
  {
    name: "my_cases",
    title: "My cases",
    description: "Cases stated by one asker wallet (default: this server's configured wallet).",
    inputSchema: { type: "object", properties: { asker: ADDR, limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false },
    annotations: { title: "My cases", ...READ_ONLY },
  },
  {
    name: "explain_finding",
    title: "Explain a finding",
    description: "Each seat side by side: provider, exact model, the option it chose, its reasons (decoded from the sealed answer), its grade and receipt; then the tally, the standard, the status, and what the finding does and does not prove.",
    inputSchema: { type: "object", properties: { case: CASE }, required: ["case"], additionalProperties: false },
    annotations: { title: "Explain a finding", ...READ_ONLY },
  },
  {
    name: "verify_finding",
    title: "Re-verify a finding from its receipts",
    description: "Fetch the finding's bundle and re-check it locally without trusting the API (attested seats are refused unless allow_attested): the prompt rebuilt from the case, the canonical request and Apostille commits, the answer bytes and the letter in each, the receipts' signatures and Merkle proofs, and the tally.",
    inputSchema: { type: "object", properties: { case: CASE, allow_attested: { type: "boolean", default: false, description: "accept a finding with attested seats (votes under a bond, no proof that a model was called). Off by default." } }, required: ["case"], additionalProperties: false },
    annotations: { title: "Re-verify a finding", ...READ_ONLY },
  },
];

const must = (r, what) => {
  if (r.status === 404) throw new ToolError(`no such ${what}`);
  if (r.status >= 400) throw new ToolError(r.body?.error?.message ?? `HTTP ${r.status}`);
  return r.body;
};

const gradeText = (g) => (g === "attested" ? "attested (two bonded clerks, not sealed)" : g ? `sealed ${g}` : "no grade");
const statusText = (s) =>
  ({ provisional: "provisional (the review window is open: anyone may send it to the Full Court)", final: "final", overturned: "overturned by the Full Court", no_finding: "no finding (the standard was not met or too few seats answered)", open: "open (seats are still answering)" })[s] ?? s;
const link = (b, c) => (b.config?.site ? `${b.config.site.replace(/\/+$/, "")}/f/${c}` : `/f/${c}`);

function findingLine(f) {
  if (!f) return "No finding yet.";
  const what = f.option ? `${f.option}${f.label ? ` (${f.label})` : ""}` : "no option";
  return `Finding: ${what} · standard ${f.standard}${f.standard_met === false ? " (not met)" : ""} · ${statusText(f.status)} · lowest grade ${gradeText(f.lowest_grade)}` + (f.final_after_slot && f.status === "provisional" ? ` · final after slot ${f.final_after_slot}` : "");
}

const SCOPE =
  "What this proves: each sealed seat's model endpoint returned exactly these bytes to exactly this request (the template with this case's question and record), as seen by an Apostille notary of the stated grade, and the option recorded is the one those bytes state. " +
  "What it does not prove: which weights the provider ran behind the model name, or that the models are right. It is what these models answered on this record.";

export async function callTool(name, args, b) {
  switch (name) {
    case "get_finding": {
      const f = must(await b.get(`findings/${encodeURIComponent(args.case)}`), "finding");
      if (f.lowest_grade === "attested" && !args.allow_attested)
        throw new ToolError(`${findingLine(f)}\nNot accepted by default: at least one seat is attested, a vote under a bond with no proof that a model was called. Pass allow_attested only if that is acceptable for what you will do with it. ${link(b, args.case)}`);
      return { text: `${findingLine(f)}\n${link(b, args.case)}`, data: f };
    }
    case "list_docket":
    case "my_cases": {
      const asker = name === "my_cases" ? (args.asker ?? b.config?.wallet) : undefined;
      if (name === "my_cases" && !asker) throw new ToolError("pass asker (a wallet address) or set FINDING_WALLET");
      const r = must(await b.get("cases", { status: args.status, bench: args.bench, limit: args.limit ?? 10, before: args.before, asker }), "cases");
      const lines = r.cases.map((c) => `${c.case.slice(0, 8)}… ${c.status}${c.option ? ` ${c.option}` : ""} · ${c.question}` + (c.seat_votes?.length ? ` · seats ${c.seat_votes.map((v) => v ?? "·").join("")}` : ""));
      return { text: lines.length ? lines.join("\n") : "No cases.", data: r };
    }
    case "explain_finding": {
      const c = must(await b.get(`cases/${encodeURIComponent(args.case)}`), "case");
      const seats = c.seats.filter((s) => !s.court);
      const court = c.seats.filter((s) => s.court);
      const fmt = (s) => `Seat ${s.index} · ${s.provider ?? "?"} ${s.model ?? ""} · ${s.option ?? "no answer"} · ${gradeText(s.grade)}${s.receipt?.id ? ` · receipt ${s.receipt.id}` : ""}\n  ${s.reasons ? `"${s.reasons}"` : "(reasons not available)"}`;
      const text = [
        `Case ${c.case}`,
        `Question: ${c.question}`,
        `Options: ${c.options.map((o, i) => `${sdk.LETTERS[i]}. ${o}`).join("  ")}`,
        c.record ? `Record (${new TextEncoder().encode(c.record).length} bytes, quoted to the models)` : "No record.",
        "",
        ...seats.map(fmt),
        ...(court.length ? ["", "Full Court:", ...court.map(fmt)] : []),
        "",
        findingLine(c.finding),
        "",
        SCOPE,
        link(b, c.case),
      ].join("\n");
      return { text, data: c };
    }
    case "verify_finding": {
      const bundle = must(await b.get(`findings/${encodeURIComponent(args.case)}/bundle`), "finding");
      const v = await sdk.verifyFinding(bundle, { allowAttested: !!args.allow_attested });
      const bad = [...v.checks, ...v.seats.flatMap((s) => s.checks.map((c) => ({ ...c, name: `seat ${s.seat}: ${c.name}` })))].filter((x) => !x.ok);
      const text = v.ok
        ? `Verified locally: ${v.seats.length} seats re-checked (prompt rebuilt, request and response commits, answer letter, receipts ${[...new Set(v.seats.map((s) => s.receipt_level).filter(Boolean))].join("/")}), tally ${v.letter ?? "no finding"}.`
        : `Verification FAILED:\n${bad.map((x) => `- ${x.name}${x.detail ? ` (${x.detail})` : ""}`).join("\n")}`;
      return { text, data: v };
    }
    case "state_case": {
      const payer = args.payer ?? b.config?.wallet;
      if (!payer) throw new ToolError("pass payer (the wallet that signs and pays) or configure FINDING_WALLET");
      const body = { ...args, payer };
      const problems = sdk.validateCaseText({ question: args.question, options: args.options, record: args.record ?? "" });
      if (problems.length) throw new ToolError(problems.join("; "));
      const r = must(await b.post("cases/prepare", body), "route");
      if (b.config?.keypair && b.config?.rpc) {
        const { signAndSendPrepared } = await import("./sign.js");
        const sigs = await signAndSendPrepared(r, b.config);
        return { text: `Case stated: ${r.case}\nSeats will be answered within the answer window; the finding appears at ${link(b, r.case)}`, data: { ...r, signatures: sigs } };
      }
      return { text: `Case ${r.case} prepared: sign and send ${r.transactions.length} transaction(s) with the payer ${payer} (total up to ${r.quote.total} lamports). Then follow ${link(b, r.case)}`, data: r };
    }
  }
  throw new ToolError(`unknown tool ${name}`);
}
