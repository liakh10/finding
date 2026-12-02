# Finding of Fact watch

Two watchers over the indexer's state (`../indexer`), read-only unless told to prove.

## The cherry-pick hunter (`hunt`)
SPEC trust point 3: a seat counts only the earliest sealed answer under its request commit. The hunter reads Apostille's public log
store (a local `log/.data` directory or an HTTP mirror; Apostille CONTRACT §6) once per closed batch into a receipt index by
`request_commit` (`lib/receipts.mjs`), reads each notary's BatchLog ring and Epoch accounts by address (`lib/apostille-chain.mjs`,
snapshots kept so an epoch hop can be rebuilt after a batch leaves the ring), and for every counted sealed seat looks for another
receipt under the same commit with a different response commit that came earlier (same notary: smaller (seq, index); other notary:
its batch posted before the counted one). Evidence = receipt bytes + inclusion path, checked against the on-chain root
(`lib/hunter.mjs`). Policy: an earlier receipt with flags bit5 (upstream error: non-2xx, error event, cut stream) is an honest retry
and never used (`--include-errors` overrides); another provider, endpoint or model under the same commit is never evidence.
```sh
node bin/watch.mjs hunt --state ../indexer/.data/state.json --log ../../apostille/log/.data --rpc http://127.0.0.1:34899 --once
node bin/watch.mjs hunt ... --prove --key ~/.config/finding/watch.json   # sends prove_cherry_pick (local validators only)
```
Report: `.data/hunt.json` (found, pending, skipped with reasons).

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
`npm test`: earliness rules, the hunter on a synthetic Apostille store (lucky draw found and its path verified against the on-chain
root, honest 529 retry skipped, later re-draws and repeats ignored, cross-notary by posted slot, unposted batch pending, withheld
data refused, another model never evidence, void seats not hunted), the ring parser and an epoch hop rebuilt from snapshots
(batch leaf equal to the vendored Apostille reference), and the review watcher (sample, flags, daily budget stop).
