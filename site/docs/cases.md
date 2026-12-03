---
title: Cases and standards
order: 1
description: What a case holds, its limits, the three standards of proof, how a tally reads the bench and when a case writes no finding.
---
# Cases and standards

## A case

A program, a wallet or an agent states a case with one instruction, `ask`. It holds:

| field | limit |
|---|---|
| question | at most 1,024 bytes of UTF-8; no control characters except a line break |
| options | 2 to 6 labels, each at most 32 bytes; the models answer with the letter A to F |
| record | at most 8,192 bytes, written to a Record account before `ask` and locked by it; line breaks and tabs allowed |
| bench | a named bench of up to 9 seats, each a template (provider, endpoint, exact model string) with a weight and a seat fee |
| standard | `balance`, `clear` or `beyond` |
| answer window | 300 to 216,000 slots (default 1,500) |
| review window | 0 to 216,000 slots (default 9,000); 0 means the asker accepts provisional findings only |

None of the texts may contain `<<<` or `>>>`: those fence the record inside the prompt. We recommend one option that reads "Undeterminable from the record", so a model has an honest answer when the record does not decide the question.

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
