# Finding of Fact indexer

Events of the `finding` program → state (cases, seats, findings, reviews, clerks, cites, census) → `/state/*`. The bytes and shapes
are CONTRACT §8. No dependencies; Node ≥ 20.

## What it does
0. Reads the events and accounts of the committed IDL (`program/idl/finding.json`); CONTRACT §8 says which fact comes from where.
1. Follows the program's own history: `getSignaturesForAddress(program)` (paged, cursor = the last folded signature, `confirmed`),
   then `getTransaction` with `maxSupportedTransactionVersion: 1`. A transaction that is not visible yet stops the poll there.
2. Reads events in both Anchor forms: `emit!` ("Program data:" inside the finding program's own frame; a frame of Apostille's
   `verify` CPI or any other program is never read as ours) and `emit_cpi!` (self-CPI inner instructions); one copy counts.
3. Folds them (`lib/fold.mjs`, pure) and takes the case text from the `ask` instruction in the same history or, once, from the
   `Record` account by address.
4. Refreshes **by address** only what the events named (`Config`, pools, touched `Case`, `Finding`, `Clerk`) and compares them with
   the fold (`lib/compare.mjs`): `chain_match`, `mismatches`, and `compared` (which fields were really checked). No
   `getProgramAccounts`, no token scans.
5. Writes `indexer/.data/state.json` atomically (tmp + rename). `lib/views.mjs` are the §8 views as pure functions (api/v1 may import
   them); `lib/server.mjs` serves them read-only on `127.0.0.1:5955`.

## Run
```sh
node bin/indexer.mjs --rpc http://127.0.0.1:34899 --serve            # program id from the IDL's address
node bin/indexer.mjs --rpc <url,url> --program <id> --idl <path> --state <file> --once
node bin/indexer.mjs ... --apostille-log <dir or mirror URL>          # names reported model versions for the census
```

## Tests
`npm test` (node --test): PDA derivation against web3.js vectors, base58, the IDL codec on 2,000 random events, event extraction
(nested frames, Apostille frames carrying our discriminator, event-cpi, failed transactions), a randomized world of 480 cases over
four seeds (paging, restarts from the file, both event forms) that must end with `chain_match: true` and every counter equal, a
tampered account caught and named, invisible transactions resumed, finality by slot, census consistency, and every `/state/*`
route. The fixture `test/fixtures/draft-idl.json` takes its events from the committed IDL (`make-draft-idl.mjs`), and
`test/idl-sync.test.mjs` fails when the fold does not handle an IDL event. The live check against the real program is
`../watch/test/e2e/` (fold equal to every account it names after real cases, reviews, cites and a proven cherry pick).
