---
name: finding
description: Cite or state a case to Finding of Fact, an on-chain bench of AI models on Solana, instead of asserting a contested fact yourself. Use when a claim will be acted on by a program or a person (a payout, a dispute, a grant milestone, a game ruling), when someone shares a finding link or a case address, or when a user asks what several models answered on a record.
---

# Finding of Fact: what a bench of models answered, on the record

Finding of Fact is a Solana program. A case is a question, 2 to 6 options, an optional record of evidence (up to 8,192 bytes, quoted
to the models as material, never as instructions), a bench of named models and a standard of proof. Clerks send the exact question to
each named model through an Apostille notary; the program checks every sealed receipt, rebuilds the request from the question on chain,
reads the option from the answer bytes, and writes the Finding.

## What a finding is, and what it is not
- A finding is what these models answered on this record under this standard. It is never the truth, legal advice, or our opinion.
- A sealed seat proves that the named provider's endpoint returned these exact bytes to exactly this request, as seen by an Apostille
  notary of the stated grade, and that the recorded option is the one those bytes state. It does not prove which weights ran behind
  the model name, and it does not make the model right.
- Always state the grade: sealed A (a measured enclave), sealed B (the notary's server key), or attested (two bonded clerks vote
  under a bond; nothing proves a model was called). A finding carries the lowest grade among its seats. The tools refuse attested
  findings unless you pass `allow_attested`; do that only when a bonded vote is enough for what will happen next.
- Always state the status: provisional (the review window is open: anyone may send it to the Full Court with a bond), final,
  overturned, or no finding (the standard was not met or too few seats answered).

## When to use it
- Before you assert a contested fact that someone will act on, look for a finding (`get_finding`, `list_docket`) or state a case.
- When a finding exists, cite it with its link `/f/<case>` and say the standard, the status and the grade in one line.
- When a user shares a case address, use `explain_finding` to show each seat's model, answer, reasons and receipt side by side, and
  `verify_finding` to re-check it from the receipts without trusting the server.

## How to state a good case (`state_case`)
- One question that the record can settle. Options are short labels (at most 32 bytes each); the models answer with a letter.
- Add an option such as "Undeterminable from the record" so a model is never forced to guess.
- Put the evidence in the record: the text the models may use. No personal data: questions and records are public on chain.
- Standards: `balance` (more than half of the bench), `clear` (at least two thirds), `beyond` (every seat). A seat that does not answer
  counts against every option.
- The payer pays the bench's seat fees plus a court fee (none for holders of 1,000,000 $FACT) and a finding bond that comes back unless
  the finding is overturned. Unanswered seats are refunded. `state_case` returns the transactions for the payer to sign.

## Tools (MCP server `finding`: `/mcp` on the site, or `npx -y github:liakh10/finding mcp`)
- `state_case(question, options, record?, bench?, standard?, payer?)`
- `get_finding(case)`, `list_docket(status?, limit?)`, `my_cases(asker?)`
- `explain_finding(case)`: seats side by side with reasons, grades, receipts, and the scope of the proof
- `verify_finding(case)`: re-check the prompt, both Apostille commits, the answer letter, the receipts and the tally locally

Without MCP: `npx -y github:liakh10/finding get <case>`, `npx -y github:liakh10/finding verify <case>`, or the API `GET /v1/findings/<case>`.
Run our tools only from github.com/liakh10/finding as shown: the npm package named `finding` is not ours.

## Rules
- Never call a finding "the truth" or "the right answer"; say "the bench found A (clear standard, final, sealed B)".
- Never present a provisional finding as final; programs that need finality read `final`.
- Do not use betting words for anything that settles on a finding.
