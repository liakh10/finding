---
title: Review and the Full Court
order: 3
description: How anyone sends a finding to the Full Court, what the deposit is, and what an overturn or an upheld finding pays.
---
# Review and the Full Court

## Asking for review

Within a finding's review window anyone may post a deposit and send the case to the Full Court: by default seven seats from at least four providers, none of them a model string that sat on the original bench. The Full Court answers the same case, word for word, under the same standard, and its seats are sealed and checked exactly like the bench's.

The deposit is the Full Court's seat fees, a stake of the larger of 0.05 SOL and twice the case's fees (seat fees plus court fee), and two crank fees.

## The outcome

| the Full Court | then |
|---|---|
| finds a different option | the original finding is **overturned** and the Full Court's finding is final. The reviewer gets the stake and any unused court fees back, plus the court fees that were spent and a reward. |
| finds the same option | the finding stands and is final. Half the stake is shared by the bench's clerks that voted (they were right), the other half goes to the Review Fund; the Full Court's seat fees paid its clerks. |
| writes no finding | it is not an overturn: the bench's finding stands and is final. Half the stake goes to the Review Fund and the rest of the deposit comes back to the reviewer. |

Every outcome is final at once.

## The finding bond covers the Full Court

A case with a review window escrows a **finding bond** at `ask`: the largest of 0.01 SOL, the case's seat fees and the review bench's seat fees. So the money that repays a successful reviewer for the Full Court is already in the case before anyone asks for review.

An overturn pays the reviewer the court fees spent plus the reward, from the finding bond first and then from the Review Fund, and never more from the fund than this case's own court fee put into it. What is left of the bond goes to the Review Fund. When the finding is not overturned, the bond comes back to the payer when the case is closed.

The reward is capped: at most 2% of the Review Fund's free balance, at most twenty times the case's court fee, at most 1 SOL. A Full Court seat that was voided does not count as a court fee spent: its fee already went back.

## Honest disagreement is never a cheat

Only provable acts cost a clerk part of its bond: a cherry-picked seat (half), a second sealed answer shown for its seat (a tenth, with no cheat recorded), a taken seat left without an answer, or given back with its salt never revealed (a tenth, or the seat fee if more), and in attested mode a missing reveal or a reveal that does not open its commit (a tenth). When a review upholds a finding, a voting clerk whose account has since closed forfeits its share of the stake to the Review Fund. A model that answers differently from the Full Court has not cheated; the receipt shows exactly what it said.
