# Finding of Fact threat model (audit, round 0, 2026-12-02)

Sources: SPEC §3 (trust points), §4 (case, seat, finding), §5 (program), §6 (clerk), §7 (review, cheats, Review Fund), §10 (threat
table); CONTRACT §0, §3, §5, §6, §8 and the notes for §1/§2/§7; Apostille CONTRACT §2 (`verify` return data) and §4 (commits);
the program's reference encoder `program/lib/bytes.mjs` and `templates/` as of this round. Findings: `findings.json` (`FF-NN`:
severity, owner, status, where, issue, proof, fix). Every finding has a proof test in `audit/test/` that fails while it is open (`r0-design` runs today against the
rules and the program's JS encoder; `r1-chain` runs against the program on a local validator once it lands).

## 1. Assets
| asset | where | what losing it means |
|---|---|---|
| A1 Truth of a seat | the sealed receipt, the on-chain request recompute, the located letter | a finding that says something no model said |
| A2 Truth of a finding | `Finding` account, `finding_of` return data | consumer programs pay or act on a wrong or premature finding |
| A3 Case escrow | `Case` lamports (seat fees, crank reserve) | the asker's money |
| A4 Clerk bonds and earnings | `Clerk` lamports | an honest clerk loses its bond or its pay |
| A5 Review Fund | `review_fund` PDA | the headline "paid to anyone who proves a finding wrong"; must never shrink on self-dealing paths |
| A6 Treasury | `treasury` PDA | the dev's share |
| A7 Review deposits | `Review` lamports | the reviewer's money |
| A8 Fair assignment | `ClerkRoll`, the draw | sybils capture seats (attested) or withhold them (sealed) |
| A9 Counters and the census | `Config` counters, indexer | public claims on the first screen |
| A10 Admin and upgrade authority | owner keys | everything above (trust point 6) |

## 2. Actors
- **Asker** (a program, a wallet, an agent): writes the question and the record; can also be a reviewer, a clerk and a cranker
  under other keys. Treated as adversarial for every fund it does not own.
- **Clerk** (honest, lazy, cheating, or one of many sybils of one owner); holds provider keys and an Apostille tab.
- **Reviewer** / **prover** (anyone with a bond or a receipt).
- **Cranker** (anyone; paid `crank_fee`); chooses the slot and the accounts of a crank.
- **Griefer**: no stake in the case; wants to burn someone else's bond, brick an account or stall a case.
- **Notary** (Apostille; Grade A, Grade B, compromised, faulted later) and **provider** (honest, or serving another model).
- **Consumer program** and its users (they choose the accounts passed to the consumer).
- **Admin / upgrade authority**.

## 3. Trust boundaries
1. Asker ↔ program (`Record` text, `ask` args, callback target).
2. Clerk ↔ notary ↔ provider (salt, template body, receipt; the notary seals whatever any caller sends under whatever salt).
3. Apostille ↔ program (`verify` CPI, return data, Notary/BatchLog accounts, later faults).
4. Cranker ↔ program (`assign` entropy, callback accounts, crank pay).
5. Program ↔ consumers (`Finding` bytes, `finding_of`, `cite`, callbacks).
6. Cluster ↔ cluster (same program id on local, devnet, mainnet; same Apostille id; same notary keys possible).
7. Admin ↔ everything (params in caps, notice delays, upgrade).

## 4. Threats (SPEC §10 expanded; FF = where a flaw was found)
| # | threat | asset | SPEC mitigation | audit view | FF |
|---|---|---|---|---|---|
| T1 | Clerk cherry-picks a lucky answer | A1 | derived salt, earliest counts, `prove_cherry_pick` | the salt is public, so the proof also slashes honest clerks; ordering by batch slot is not call order; every retry has a new response commit | FF-01, FF-03, FF-04 |
| T2 | Clerk withholds an unwanted sealed answer | A1, A2 | none | one receipt is no cherry-pick; standards over seated weight let a missing seat strengthen a finding | FF-05 |
| T3 | Sybil clerks capture seats | A8 | random draw, bonds, exit delay | the draw is grindable by the cranker; the open phase gives every sybil its own draw; a full roll locks honest clerks out | FF-06, FF-07, FF-09 |
| T4 | Attested collusion | A1 | two bonded clerks, review | agreeing on a false answer costs nothing | FF-10 |
| T5 | Self-dealing on the Review Fund | A5 | review stake | the asker manufactures an overturn and is paid from the fund; "no finding" counts as an overturn | FF-02 |
| T6 | Honest parties faulted under steady load | A4 | windows in params | Apostille batch latency exceeds the designated and minimum answer windows; 429/529 retries count as cherry picks | FF-03, FF-08 |
| T7 | Prompt injection / ambiguous prompt | A1 | record fenced | fence and option block can be forged by the record or question | FF-11 (closed in the encoder) |
| T8 | Locator reads the wrong text | A1 | unique pattern | Google thought parts share the locator | FF-12 |
| T9 | Notary compromise found after the post | A1, A2 | grades | the seat stays counted | FF-13 |
| T10 | Clerk escapes before proof | A4, A5 | exit_slots | exit delay shorter than the longest review | FF-14 |
| T11 | Consumer acts on a provisional finding | A2 | status | finality is derived off chain; the account never says final | FF-15 |
| T12 | Permissionless crank bricks a consumer | A2 | — | `close_case` may close the Finding programs read | FF-16 |
| T13 | Cross-cluster replay | A1, A4 | Apostille heads carry the domain | seat salts and commits do not | FF-17 |
| T14 | Court-fee exemption recycled | A5, A6 | explicit token account | one bag exempts unlimited cases | FF-18 |
| T15 | Counter inflation | A9 | — | `cite` at top level, repeated | FF-19 |
| T16 | Fee arithmetic | A3, A5, A6 | params | remainders, crank reserve | FF-20 (closed in the encoder) |
| T17 | Callback abuse and re-entrancy | A2, A3 | crank | runtime forbids A→B→A; accounts are cranker-chosen | FF-21 |
| T18 | Apostille CPI spoofing | A1 | program id in Config | checks P1–P6 below | — |
| T19 | Admin / upgrade | all | notice delays, freeze plan | trust point 6 | — |

## 5. Checks run against each part as it lands
### Program (`program/`)
- P1 `verify` CPI: the invoked program key equals `Config.apostille_program`; `get_return_data()` program id equals it too; the
  return data is read right after the CPI (no stale data from an earlier CPI); the receipt/proof accounts passed are Apostille's own
  checks (never trusted by us); `vr.leaf` is stored as the seat's receipt id.
- P2 Grade: the seat grade is `vr.grade` (the notary's registered grade, mapped +1), never the receipt's claimed bits; `vr.notary_faulted`
  false; `witnessed` when the bench says; flag bit5 clear; bit0 (streamed) clear on a counted seat (FF-03).
- P3 Recompute: request commit from the stored Record + Template bytes on chain (never from the clerk's buffer); salt as CONTRACT §5
  (after FF-01/FF-17); response commit over the buffer bytes; `readAnswer` byte for byte as `program/lib/bytes.mjs` (vectors).
- P4 Seat state machine: one counted answer per seat; designated clerk only in its phase; seat void on a proven cheat; no vote after the
  window; `assign` once per case (and once per review), entropy fixed (FF-06).
- P5 Tally: integer maths as the encoder; ties → none; standards over the full bench weight (FF-05); lowest grade incl. attested;
  `final_after_slot` = provisional + review window; a review moves the status to under review.
- P6 Money: every lamport move is checked arithmetic; rent-exempt minimum kept in every pool and PDA; crank fee once per crank kind;
  Review Fund outflow on a case ≤ inflow from that case (FF-02); refunds exact; conservation invariant (with fuzz).
- P7 Accounts: PDAs re-derived from their seeds on every instruction; `Record` locked by `ask` and immutable after; `AnswerBuffer` bound
  to (case, seat, clerk) and its writer; large client-created accounts: owner = program, exact size, not initialised twice.
- P8 Permissionless instructions (`assign`, `tally`, `tally_review`, `callback`, `refund_expired`, `close_case`, `settle_attested`,
  `prove_cherry_pick`, `cite`): none can close, lock or overwrite an account another party needs (FF-16), none pays twice.
- P9 Governance: params inside hard caps; notice delay floor 216,000 from the proposal slot; retired templates/benches do not touch open
  cases (each case snapshots its template hashes); `withdraw_treasury` cannot touch the Review Fund or escrows.
- P10 Holder exemption: token account owner = SPL Token or Token-2022, mint = root mint, authority = payer, amount from the mint's
  decimals; recycling (FF-18).

### Clerk (`clerk/`, `templates/`)
- K1 Provider keys never logged, never in a commit, never in an error string (grep test over logs and the image).
- K2 The salt is sent only to the chosen notary; a seat is called through one notary at a time; no retry after a sealed answer is
  lost (look the receipt up instead, FF-03); never streamed.
- K3 Templates: generated from Apostille's canonicaliser; vectors per template; locator unique; no thinking/thought/reasoning-summary
  output enabled (FF-12); `stop_ok` matches the provider's success value.
- K4 Attested: commit nonce random 32 bytes kept until reveal; reveal well inside `reveal_slots` with a margin for congestion.

### Consumers (`finding-cpi`, examples, SDK)
- C1 Owner of the Finding account = the `finding` program id; the case key equals the PDA the consumer derived from its own asker
  key and nonce.
- C2 Status `final` (not provisional, not under review); grade ≥ the consumer's minimum (attested refused by default).
- C3 One finding pays once (consumer-side nullifier), and `finding_of` return data is read with its program id checked.

### Indexer, API, site
- W1 No account scans; events only from the `finding` program frame; counters equal the chain (`chain_match`).
- W2 "Programs that cited" counts distinct CPI callers (FF-19); attested and Grade B labelled everywhere.
