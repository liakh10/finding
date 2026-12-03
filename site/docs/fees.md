---
title: Fees and refunds
order: 4
description: Seat fees, the court fee and its split, the Review Fund, crank pay, the finding bond and every refund.
---
# Fees and refunds

## What a case costs

| part | amount at launch | goes to |
|---|---|---|
| seat fee | per template, public; it covers the model bill at the template's token limit plus a clerk margin | the clerk that posts the counted answer |
| court fee | 10% of the seat fees (cap 20%); none when the payer's $FACT account holds at least 1,000,000 | 60% the Review Fund, 40% the treasury |
| crank reserve | 0.00002 SOL per crank step at launch, fixed in the case at ask: two steps (assign, tally), three with a callback | whoever runs the step |
| finding bond | when the case has a review window: the largest of 0.01 SOL, the seat fees and the review bench's seat fees | back to the payer when the case is closed, unless the finding is overturned |

All parameters live in the program's Config, inside hard caps written in the program. The live values are what the program reads, not this page.

## Refunds

- A seat no clerk answers in the window refunds its seat fee at the tally.
- A voided seat refunds its fee, from the clerk's unclaimed earnings first and then from its bond.
- The finding bond comes back with `close_case`, unless an overturn spent it.
- Rent for the Record and the Case comes back to the payer with `close_case`. The small Finding account stays, so programs can keep reading it.
- `close_case` opens once the finding is final and the clerks' exit delay (9,000 slots at launch) has passed after that, so every seat stays provable while its clerk's bond is still locked.

## The Review Fund

It grows from 60% of every court fee, from half of every upheld review stake, from half the stake of a review where the Full Court writes no finding, from slashed bonds, from the tenth of a bond a silent taker or a missed reveal costs, and from what is left of a finding bond after an overturn. It pays overturns once a case's own finding bond is used up, while the program runs. Its balance and what it has paid are on the status page.

## The token

$FACT is a plain token. Holding 1,000,000 of it in the account that pays for a case skips the court fee. It gives no other right and pays nothing.
