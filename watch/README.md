# Finding of Fact watch

Two watchers over the indexer's state (`../indexer`), read-only unless told to prove.

## The cherry-pick hunter (`hunt`)
SPEC trust point 3, program vectors v2: with salt v2 a clerk has exactly one request commit per seat, so any other sealed receipt
under a counted seat's commit is a redraw by that clerk. The hunter reads Apostille's public log store (a local `log/.data`
directory or an HTTP mirror; Apostille CONTRACT §6) once per closed batch into a receipt index by `request_commit`
(`lib/receipts.mjs`), reads each notary's BatchLog ring and Epoch accounts by address (`lib/apostille-chain.mjs`, ring snapshots kept
so an epoch hop can be rebuilt after a batch leaves the ring), checks every extra receipt against the on-chain batch root and sorts
it (`lib/hunter.mjs`, no ordering, FF-04):
- **streamed** (bit0): slashable by itself (a counted seat is never streamed);
- **different letter**: slashable when the response bytes are in the store's opt-in `published.jsonl`;
- **same letter**: nothing;
- **redraw**: the bytes are unknown; reported (and shown on `/state/cases/:case` as `redraws`), provable only if the program adopts
  the proposed `void_redraw` kind (BOARD 2026-12-02).
Never evidence: bit5 (upstream error, an honest retry; `--include-errors` overrides), another provider/endpoint/model, a batch whose
stored leaves do not hash to the on-chain root, a batch not on chain yet (pending).
```sh
node bin/watch.mjs hunt --state ../indexer/.data/state.json --log ../../apostille/log/.data --rpc http://127.0.0.1:34899 --once
node bin/watch.mjs hunt ... --prove --key ~/.config/finding/watch.json   # sends prove_cherry_pick (local validators only)
```
Report: `.data/hunt.json` (found, redraws, pending, skipped with reasons).

## The review watcher (`rerun`)
Reruns a deterministic sample of counted sealed seats of provisional findings still open to review, on the seat's exact template and
the case's on-chain text, through a notary with the watcher's own derived salt (its calls can never be read as the seat clerk's).
With the reruns in place of their seats, a bench that would find otherwise is flagged `review`; a changed seat that does not change
the outcome is a `note`. It never posts a review bond. Spend: the notary's lab guard plus this one (per-run cap `--max`, daily cap
`FINDING_BUDGET_USD` on `_x/flagship4/MODEL_LEDGER.tsv` as agent `finding-verifier`). Provider keys come from env
(`ANTHROPIC_API_KEY` or `ANTHROPIC_API_KEY_FILE`, …) through the clerk's vault and are never printed.
```sh
ANTHROPIC_API_KEY_FILE=~/.config/anthropic/api_key node bin/watch.mjs rerun --notary http://127.0.0.1:5951 --key <watcher pubkey> --max 3
```

## Tests
`npm test`: the hunter on a synthetic Apostille store (a redraw found with no ordering and its path verified against the on-chain
root, a streamed receipt slashable, published bytes deciding different vs same letter, an honest 529 retry skipped, repeats ignored,
cross-notary, unposted batch pending, withheld data refused, another model never evidence, void seats not hunted), the ring parser and an epoch hop rebuilt from snapshots
(batch leaf equal to the vendored Apostille reference), and the review watcher (sample, flags, daily budget stop).

## Live end to end (`test/e2e/`)
`ANTHROPIC_API_KEY_FILE=~/.config/anthropic/api_key zsh test/e2e/e2e.sh <seed> [cases]` starts a fresh local stack on the verifier's
ports (`stack.sh`: validator 34899 with the quick `finding` build and Apostille's vendored quick build, the clerk's lab notary
registered Grade A on this local chain, Apostille's gateway on 5956 in lab mode with the budget guard as `finding-verifier`), runs
`run.mjs`, and stops the stack. `run.mjs`: governance (config, quick params, Haiku 5.5 templates, Bench of Three, Full Court of Five, an
Anthropic roll, three clerks), N cases with real sealed seats (take_seat, the take gap, the notary call, the batch on chain, the post) or
left empty, one case asked by the example consumer (its settle cites the finding by CPI), tallies, one review to the Full Court, and
a drill: the designated clerk of one seat first calls streamed under its one commit, then posts a normal call. The hunter then finds the
streamed receipt in the gateway's log store by itself and proves it on chain; the indexer folds the whole history and must end with
`chain_match: true`, every sealed seat must show its reasons on the case page. Report: `<run>/e2e-report.json`. Local only.
