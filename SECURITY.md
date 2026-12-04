# Security

Finding of Fact is an experiment on proven formats. The program, the clerk and the site are audited internally before launch; the audit
lives in `audit/` (threat model `audit/THREAT-MODEL.md`, findings `audit/findings.json` as `FF-NN`, proof tests in `audit/test/`,
each failing while its finding is open). Fuzz invariants live in `fuzz/` (`FZ-NN`).

## What a finding proves
A sealed seat proves that the named provider endpoint returned these exact bytes to this exact request, as seen by an Apostille notary of
the stated grade, and that the recorded option is the one those bytes state. It does not prove which weights ran behind the model name,
and it does not make the model right. Attested seats are bonded clerk answers without a seal and are always labelled.

## For programs that read findings
- Check the Finding account owner is the `finding` program id and its case is the PDA you derived from your own asker key and nonce.
- Act only on status `final`; never on a `provisional` finding or one with a review open.
- Check the grade you need (sealed A, sealed B, attested) before acting.
- Pay once per finding (keep your own nullifier).
- Read finality with `finding_of` (its `is_final`) or the same rule: final, or provisional with no review pending and the slot past
  `final_after_slot`.
- A callback is signed by the PDA `["callback", case]` of the `finding` program: check that PDA is derived from your own case, and that
  the finding and case accounts it passes are yours, before acting.
- Attested findings (grade attested) are bonded clerk answers with no sealed model call behind them: refuse them unless you chose to
  accept them.

## For clerks
- Never stream a seat call; after any sealed status-200 answer under a seat's commit, readable or not, never call again for that seat.
- A seat you cannot answer is released in two steps: `release_seat` (any time after the take; the salt stays secret), then
  `reveal_release` with your secret from EVIDENCE_GAP (128 slots) to EVIDENCE_GAP + 600 slots after it. A release you never reveal is
  charged more than a proven drop (R5-02): half the bond (cheat_bps) plus max(a tenth of the bond, the seat fee), and the clerk is
  barred like a proven cheat. Keep the clerk running until its reveals are sent (the daemon journals them and resends after a restart). Every readable answer (or streamed call) under the seat's commit
  whose call started at or before the release is provable against you once the salt is out; calls made after the reveal never are.
- What proves a dropped readable answer is its response bytes: a receipt in Apostille's public log alone proves nothing, so only the
  clerk, or whoever holds a copy the notary published, can prove one (a streamed call proves without bytes).

## Reporting
Open a private security advisory on the repository, or write to the project's X account by DM. Do not test against mainnet cases that
belong to others. Known issues are listed in `audit/findings.json` with their status.
