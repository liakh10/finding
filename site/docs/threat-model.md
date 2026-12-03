---
title: Threat model
order: 5
description: Every threat we know against a finding, its impact and what stops it. The audit's items with their tests are on the reports page.
---
# Threat model

The audit keeps every item with its severity, owner and proving test on the [reports](/reports) page. This is the map.

| threat | impact | what stops it |
|---|---|---|
| A clerk posts a lucky answer after many tries | a biased finding | one request commit per seat and clerk; the earliest sealed answer counts; `prove_cherry_pick` voids the seat and takes the bond |
| A clerk fakes an answer | a false finding | sealed seats are checked against Apostille's receipt and the on-chain rebuild of the request; attested seats need two clerks and are labelled |
| A notary is compromised (a hardware break, a Grade B key) | forged seats | a grade per seat and per finding; benches set a minimum grade; Apostille's own faults; benches across providers |
| Clerks collude in attested mode | a false finding | two random clerks per seat, bonds, review; attested is a fallback, never the default once a notary is live |
| A provider serves another model under the name | a true seal of a misleading answer | the stated scope (trust point 1); benches across providers; review by the Full Court |
| Prompt injection in the record | the model follows the record's text | the record is fenced as quoted material; findings say "on this record"; the asker owns the record |
| An ambiguous question | a split bench | standards, no finding, the recommended "Undeterminable from the record" option, refunds |
| A provider changes its API shape | seats fail to verify | templates are versioned and retired with notice; vectors per template; clerks drop the capability |
| A seat fee below the model bill | no clerk answers | a public fee table, parameters, a house clerk with a cap; unanswered seats refund |
| Spam cases or spam reviews | load | fees escrowed up front; the review stake; per-asker rate parameters |
| Sybil clerks to win assignments | capture | a random draw per seat, a bond per clerk, an exit delay, cheats public |
| Acting on a provisional finding | someone acts before review | programs that need finality read `final`; the status is explicit |
| Account substitution in a CPI | a spoofed finding | programs check the owner is the finding program and the case is the PDA they derived; `finding_of` returns the case key |
| The admin key or the upgrade authority | a program swap | trust point 6; notice delays; the freeze plan |
