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
- A callback is signed by one program-wide authority: it proves the call came from the `finding` program, not that the finding is about
  your case. Check the finding and case accounts it passes against your own case before acting.

## Reporting
Open a private security advisory on the repository, or write to the project's X account by DM. Do not test against mainnet cases that
belong to others. Known issues are listed in `audit/findings.json` with their status.
