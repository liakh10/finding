---
title: Trust points
order: 0
description: What a finding proves and what it does not, stated first. Sealed seats, grades, no lucky draws, the record as evidence, review, the admin's powers and liveness.
---
# What a finding proves, and what it does not

A finding is a record of what named AI models answered to a stated question on a stated record. It is not the truth, it is not legal, financial or medical advice, and it is not an opinion of ours. These are the points to trust or distrust, stated before anything else.

1. **What a sealed seat proves.** The named provider's endpoint returned these exact bytes to this exact request (the template with this case's question and record inside it), in this slot window, as seen by an Apostille notary of the stated grade; and the option recorded is the one those bytes state. It does **not** prove which weights the provider ran behind the name, and it does not make the model right.
2. **Grades.** A seat sealed by a Grade A notary (measured hardware, reproducible build) is "sealed A"; Grade B (the notary's server key) is "sealed B"; attested seats are "attested". A bench sets its minimum; the Finding carries the lowest grade among its seats; programs read it and choose. Every page says which.
3. **No lucky draws.** A clerk commits to its seat's salt on chain before it calls the model, so every call it makes for that seat lands in Apostille's public log under one request commit. Anyone who shows another sealed answer under that commit voids the seat; if it states a different letter, the clerk is slashed half of its bond. The evidence must be sealed at the seat's own grade or higher.
4. **The record is the evidence.** Models see only the template, the question, the options and the record, all on chain. Phase 1 has no browsing and no tools, so anyone can rerun any seat and see what the model was given. The record is written by the asking program; a finding is "on this record".
5. **Review.** Any finding can be sent to the Full Court (more models, more providers) within the review window by anyone who posts the deposit; if the Full Court finds otherwise, the finding is overturned and the reviewer is paid, first from a bond the case itself escrowed at `ask`. Final means the window passed.
6. **The admin** can pause new cases, change fees inside hard caps, propose templates and benches (each active only after a public notice delay of 216,000 slots), retire them, and withdraw the treasury. Through the program it cannot change a case after `ask` (its windows and crank fee are fixed in it), move escrowed fees except by the case's rules, or touch clerk bonds except by the rules every clerk accepted. While the program is upgradeable, the upgrade authority can replace it; the plan is to freeze it after the first stable weeks or move it to a timelocked multisig.
7. **Liveness.** Each seat's clerk is drawn on chain; if it does not answer in its phase, anyone can draw the next, and a clerk that took the seat and stayed silent pays for it. If no clerk answers a seat in its window, the seat is empty and its fee comes back. If no notary is reachable, benches marked `sealed` wait and benches marked `sealed-or-attested` fall back to attested seats, labelled.

## Read next

- [A sealed seat, byte by byte](sealed-seat.md): the prompt, the template, the request the program rebuilds and the answer it reads.
- [Cases and standards](cases.md): limits, the three standards, no finding and refunds.
- [Review and the Full Court](review.md): the deposit, the overturn and what it pays.
- [Fees and refunds](fees.md): seat fees, the court fee, the Review Fund and crank pay.
- [Threat model](threat-model.md): every threat we know and what stops it.
