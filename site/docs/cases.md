---
title: Cases and standards
order: 1
description: What a case holds, its limits, the three standards of proof, how a tally reads the bench and when a case writes no finding.
---
# Cases and standards

## A case

A program, a wallet or an agent states a case. It holds:

| field | limit |
|---|---|
| question | 1 to 1,024 bytes of UTF-8; no control characters except a line break |
| options | 2 to 6 labels, each 1 to 32 bytes, no control characters; the models answer with the letter A to F |
| record | 0 to 8,192 bytes of UTF-8; line breaks and tabs allowed, no other control characters |
| bench | a named bench of up to 9 seats, each a template (provider, endpoint, exact model string) with a weight and a seat fee |
| standard | `balance`, `clear` or `beyond` |
| answer window | 1,500 to 216,000 slots |
| review window | 0 to 216,000 slots; 0 means the asker accepts provisional findings only |

None of the texts may contain `<<<` or `>>>`: those fence the record inside the prompt. Sizes are counted in bytes, not characters: a record in a script that takes two or three bytes per character holds fewer characters. The limits are tested at their largest on chain: 8,192 bytes of plain text, of two-byte characters and of text where every byte needs escaping are all prepared and asked inside the compute budget.

We recommend one option that reads "Undeterminable from the record" (29 bytes), so a model has an honest answer when the record does not decide the question.

## Write, prepare, ask

Stating a case is three steps, because the program builds the exact prompt on chain and a transaction can only do so much work:

1. **Write.** `create_record` makes the Record account for your asker key and a nonce; `write_record` fills in the question, the options and the record in chunks.
2. **Prepare.** `prepare_record` checks the text rules and writes the escaped prompt into the Record, at most 4,096 bytes of record text per call. The asker signs it (a program that asks signs with its PDA); call it until the Record says ready. Every call moves the work forward, and a large record takes two or three calls.
3. **Ask.** `ask` locks the prepared Record, escrows the fees and creates the Case and its Finding. It refuses a Record that is not ready.

The SDK, the CLI, the MCP server and the x402 endpoint run all three for you. A Record that was written but never asked can be closed by its asker for the rent.

## Fixed at ask

Everything that governs a case is fixed when it is asked: the question, the options, the record, the bench, the standard, the windows, and the parameters its life runs on (the crank fee, the length of each draw phase and the reveal window). A later change of the program's parameters applies only to later cases.

## Standards of proof

A standard is measured against the **whole bench**: a seat that did not answer, or was voided, counts against every option. Withholding a seat can only weaken a finding.

| standard | finds an option when it holds |
|---|---|
| Balance of probabilities (`balance`) | more than half of the bench's weight |
| Clear and convincing (`clear`) | at least two thirds of the bench's weight |
| Beyond reasonable doubt (`beyond`) | every seat of the bench |

A tie, or fewer answers than the bench's `min_seats`, is **no finding**. No finding is an outcome, not a failure: the Finding account says so and programs read it like any other status.

## The Finding

When every seat has answered or the window ends, anyone runs `tally` (and is paid a small crank fee from the case). It writes the Finding: the option or none, the weights per option, the standard met, the lowest grade among the seats, the slot it became provisional and `final_after_slot`. After the review window passes with no review, the finding is final.

| status | means |
|---|---|
| provisional | written by the tally; the review window is open |
| final | the review window passed, or the Full Court upheld it |
| overturned | the Full Court found otherwise; its finding is the final one |
| no finding | the bench did not meet the standard |

A program that needs finality reads `final`. A program that reads a provisional finding accepts that review can still change it.
