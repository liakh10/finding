---
title: Threat model
order: 5
description: Every threat we know against a finding, its impact and what stops it. The audit's items with their tests are on the reports page.
---
# Threat model

The audit keeps every item with its severity, owner and proving test on the [reports](/reports) page. This is the map.

| threat | impact | what stops it |
|---|---|---|
| A clerk posts a lucky answer after many tries | a biased finding | the clerk commits to its salt on chain before it calls, so every call lands under one request commit; a second sealed answer voids the seat, and one that states another letter slashes the bond |
| Someone forges evidence with a weaker key | an honest seat voided | evidence must be sealed at the seat's own grade or higher, by a notary that is not faulted |
| A stranger seals a receipt under a clerk's commit | an honest clerk slashed | the salt holds a secret only the clerk knows, revealed with the answer |
| A clerk fakes an answer | a false finding | sealed seats are checked against Apostille's receipt and the on-chain rebuild of the request; attested seats need two clerks and are labelled |
| A notary is compromised (a hardware break, a Grade B key) | forged seats | a grade per seat and per finding; benches set a minimum grade; Apostille's own faults; benches across providers |
| Clerks collude in attested mode | a false finding | two random clerks per seat, bonds, review; attested is a fallback, never the default once a notary is live |
| A provider serves another model under the name | a true seal of a misleading answer | the stated scope (trust point 1); benches across providers; review by the Full Court |
| Prompt injection in the record | the model follows the record's text | the record is fenced as quoted material; findings say "on this record"; the asker owns the record |
| An ambiguous question | a split bench | standards, no finding, the recommended "Undeterminable from the record" option, refunds |
| A provider changes its API shape | seats fail to verify | templates are versioned and retired with notice; vectors per template; clerks drop the capability |
| A seat fee below the model bill | no clerk answers | a public fee table, parameters, a house clerk with a cap; unanswered seats refund |
| Spam cases or spam reviews | load | fees escrowed up front; the review stake; per-asker rate parameters |
| A clerk takes seats and stays silent | a stalled bench | a take locks the bond; after an honest window the next phase is drawn and the silent taker loses a tenth of its bond |
| Grinding the draw by joining or leaving a roll | a chosen clerk | the designation is stored at `assign` from a slot hash after the roll's last change; a clerk changes its rolls at most once every 750 slots |
| Parameters changed while a case runs | rules moved under a case | the crank fee, the phase length and the reveal window are fixed in the case at `ask` |
| A callback that claims to come from another case | a consumer acting on the wrong finding | each case has its own callback authority `["callback", case]`; consumers check it is their case's |
| A clerk owner that is a program | bond or earnings stuck or redirected | `register_clerk` accepts only a wallet as the owner |
| Sybil clerks to win assignments | capture | a random draw per seat from a slot hash fixed after `ask`, a bond per clerk, an exit delay, cheats public; anyone can prune a cheating or under-bonded clerk from a roll |
| A record too large to process | a case that can never be asked | the prompt is prepared in chunks before `ask`; the size limits are tested at their largest on chain |
| Acting on a provisional finding | someone acts before review | programs that need finality read `final`; the status is explicit |
| Account substitution in a CPI | a spoofed finding | programs check the owner is the finding program and the case is the PDA they derived; `finding_of` returns the case key |
| The admin key or the upgrade authority | a program swap | trust point 6; notice delays; the freeze plan |
