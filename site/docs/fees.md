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
| crank reserve | a small fee per crank step (assign, tally, callback, refund) | whoever runs the step |
| finding bond | escrowed when the case has a review window | back at close, unless the finding is overturned |

All parameters live in the program's Config, inside hard caps written in the program. The live values are what the program reads, not this page.

## Refunds

- A seat no clerk answers in the window refunds its seat fee.
- A case that expires with no answers refunds every seat fee.
- The finding bond comes back at close unless an overturn spends it.
- Rent for the Record and the case comes back when the case closes.

## The Review Fund

It grows from 60% of every court fee and from upheld review stakes, and it pays every proven overturn while the program runs. Its balance and what it has paid are on the status page.

## The token

$FACT is a plain token. Holding 1,000,000 of it in the account that pays for a case skips the court fee. It gives no other right and pays nothing.
