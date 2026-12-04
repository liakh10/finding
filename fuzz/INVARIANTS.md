# Finding of Fact invariants (fuzz)

Three checkers, one list of ids:
- `fuzz/props.mjs`: 75,000 seeded cases per run against the model in `fuzz/model/` (written from CONTRACT, SPEC and the BOARD lines that
  fix bytes, never from code), each also run differentially through the other implementations it can load: Apostille's gateway
  canonicaliser (`apostille/gateway/src`, read-only), `program/lib/bytes.mjs`, `clerk/lib`, the clerk's `templates/`. Replay one case:
  `SEED=<seed> ONLY=<suite>:<index> node fuzz/props.mjs`.
- `fuzz/vectors-check.mjs`: every byte and number of `program/test/vectors.json` recomputed by the model.
- `fuzz/chain/drive.mjs` (when the program builds): a seeded random walk on the fuzz validator (RPC 38899), every accepted instruction
  mirrored in the model, every account compared with it, hostile calls probed by simulation.
Findings are `FZ-NN` in `reports/fuzz.md`. A finding the model demonstrates on a superseded rule is counted under `known`, never as a
new failure, and its fixed form is asserted.

## Model readings (where CONTRACT §1, §2, §7 are not written yet; the program's vectors decide, a difference is a BOARD line)
- **A-01 money flows** follow CONTRACT §7: escrow = seat fees + finding bond (max(0.01 SOL, seat fees, the review bench's seat fees)
  when the review window > 0, FF-32) + crank reserve (2 × crank_fee, +1 with a callback); the court fee goes to the pools at `ask`.
- **A-02 seat pay**: the state model pays a seat at close (after final) into the clerk's account; the program pays at the post and
  takes the fee back on a void, from the clerk's unclaimed earnings, then from its bond (CONTRACT §7, FF-29). Totals, conservation
  and the self-dealing results are the same under both; the chain driver checks the program's rule lamport by lamport (P3, K1).
- **A-03 crank pay** on `assign` and `tally` (review: `assign`, `tally_review`) while the reserve lasts; leftovers to the payer.
- **A-04 overturn** (Full Court finds another option; a Full Court with no finding upholds): the reviewer's claim = Full Court fees +
  min(fund × 2 %, 20 × court fee, 1 SOL), paid from the asker's finding bond, then from this case's own fund inflow, never more; the
  bond's rest goes to the fund; the stake comes back. **Upheld**: stake × upheld_clerk_bps split over the bench's answering clerks
  (attested seats: split among the agreeing clerks, the remainder to the first), the rest to the fund; the bond returns at close.
- **A-05 cheat**: slash = bond × cheat_bps; the prover takes min(slash / 2, cheat_cap) (FF-26), the rest goes to the fund; the clerk
  keeps the rest of its bond, answers no more, and stays locked past the windows of its counted seats. A **redraw** (another sealed
  200 answer under the seat's commit, sealed before the post) voids the vote and costs miss_bps of the bond, all to the fund (FF-30).
- **A-06 exit**: `request_exit` leaves the rolls at once; an exiting clerk cannot post; `exit_clerk` after max(request, last post) +
  `exit_slots` and only with no counted seat unpaid; it returns bond + earnings + rent.
- **A-07 attested**: two distinct drawn clerks with bond ≥ clerk_bond_attested; two equal reveals vote (grade attested); a split draws a
  third clerk once with a window of its own; a missed reveal costs miss_bps of the bond, once.
- **A-08 wind-down** (code only): pay answered seats, refund unanswered seat fees, crank leftovers, finding bonds, open review deposits
  (stake + unspent Full Court fees), return clerk bonds + earnings, send the Review Fund and the treasury to the dev, close everything.

## Bytes (C, R, V, L, X)
- **C1** json_escape = ECMAScript `JSON.stringify` (JCS) on every UTF-8 string = gateway = program bytes.mjs = clerk. **C2** injective
  (round trip). **C3** never a raw byte < 0x20 or an unescaped quote, on any input bytes. **C4** |escaped| ≤ 6 × |raw|. **C5** the strict
  UTF-8 model = a fatal TextDecoder.
- **R1** prefix ‖ json_escape(prompt) ‖ suffix = JCS(RequestEnvelope) by Apostille's gateway, for the clerk's 7 templates and random
  templates (any model string, any system text, 4 endpoint shapes, 9 provider/endpoint routes). **R2** request_commit = the gateway's.
  **R3** the canonical request parses under the gateway's strict parser. **R4** a sentinel split = the model's hole split. **R5** clerk
  prompt, salt v1/v2, canonical request = model; program salt v2 = model. **R6** program prompt = model.
- **V1** the record checker = an independent reading (TextDecoder + regexes). **V2** the clerk refuses exactly what the model refuses.
  **V3** the program's encoder too. **V4** no accepted field holds `<<<` or `>>>`. **V5** the fence rule refuses the
  two-records-one-prompt construction (FZ-03).
- **Q1–Q4 prepare_record (CONTRACT §1, FZ-16)**: checking and escaping the record text in chunks of any size ≥ 4 bytes accepts exactly
  the texts the whole-text rule accepts (UTF-8 across chunk ends, '<' and '>' runs carried over, control characters) and writes
  json_escape(whole text); two chunk sizes agree; calls ≤ ⌈len / (max − 3)⌉ + 1. A max_bytes below one character makes no progress.
- **L1 locator soundness**: on any canonical response (honest or hostile model text, every endpoint shape, random provider fields,
  thought parts, second blocks, reasoning fields, error / incomplete / body_b64 envelopes), the byte reader never reads another letter
  than the reply states, without the receipt's flags. **L2** completeness on the live-tested templates. **L3** reasons_hash =
  sha256(json_escape(the whole reply)). **L4** the clerk's reader = model. **L5** the byte checks alone refuse non-200, error and
  incomplete envelopes. **L6** the program's readAnswer = model (option, reasons_hash, error name).
- **X1–X5** the clerk's templates (prefix, suffix, model hash, ids), template vectors (prompt, escape, salt, canonical request, request
  commit, Record v1 hash, responses, attested commit) recomputed by the model.

## Tally (T)
- **T1** a finding meets its standard over the full bench weight (FF-05). **T2** at most one option meets a standard. **T3** seat order
  never matters. **T4** at least min_seats answered. **T5** seated weight = Σ answered. **T6** lowest grade = min over answered seats.
  **T7** sums fit u32. **T8** beyond ⇒ clear ⇒ balance, same option. **T9** what an unanswered seat would have said never matters.
  **T11** program tally = model. **T12** withholding never strengthens a finding.

## Money and lifecycle (L, K, P, H, E, S, A, W)
- **L1 lamport conservation**: Σ wallets + Σ program accounts = Σ minted after every step and after the wind-down. **L2** no account
  below its rent, no wallet negative. **L3** fund = rent + in − out; treasury the same. **L5** clerk account = rent + bond + earned;
  pending ≥ 0. **L6** case account = rent + Σ held seat fees + crank reserve left + finding bond held. **L7** review account = rent +
  stake + unspent Full Court fees + crank reserve left. **L4** every refused call changes nothing (whole-world snapshot equality; 10
  hostile kinds: foreign receipt, stranger post, late or second review, close before final, early exit, foreign claim, params above a
  cap or below a floor, withdraw beyond the treasury, small bond, a proof with the counted receipt).
- **K1** to_prover ≤ bond × cheat_bps and ≤ cheat_cap. **K2** the fund pays an overturn at most what that case put into it (FF-02);
  the reviewer gets at most Full Court fees + the capped reward. **K3** the fund never goes below its rent.
- **P1 no payout without proof**: every accepted cherry-pick proof has an earlier receipt under the counted request commit that is
  evidence (bit5 clear, and streamed or another readable letter whose bytes the prover holds). **P2** a redraw void (verifier's
  `void_redraw` proposal, modelled) needs another 200 non-streamed receipt under the counted commit and never touches a bond.
- **H1 an honest clerk is never slashed** (salt v2 + take_seat, program evidence rule), whatever griefers seal. **H2** a cherry-pick
  with visible evidence (streamed or published) is provable by anyone. **H3** with `void_redraw` every extra 200 receipt under the
  counted commit voids the vote.
- **E1** a clerk leaves only `exit_slots` after its last post (also after a cheat). **E4** a case closes only exit_slots after its
  finding is final, and a cheat stays provable until then (FZ-05). **F4** a top-up adds exactly its amount to the bond (FZ-17). **E3** the rolls hold exactly the active clerks with
  the capability, no duplicates (swap-remove).
- **S1 funds never decrease on self-dealing**: one owner as asker, payer, reviewer and every clerk: Review Fund + treasury after ≥
  before, whatever the bench and the Full Court answer. **S2** that owner never profits. **S3** an asker who reviews a manufactured
  disagreement against third-party Full Court clerks never profits.
- **C0–C2 commitments (audit2 A2-02/A2-11, FF-35)**: a take is a commitment: an honest taker that posts is never charged; a no-show pays
  exactly miss_bps once, at `redesignate`, never before take + LATE_TAKE (the honest window a post needs); a phase without a take
  charges nobody; no second take by the same clerk, no take by a clerk that is not designated, no take within LATE_TAKE of the window
  end. **H6** honest takers are never charged. **S4** the Review Fund never falls on a self-proof (cherry pick or redraw) and **S5** a
  clerk proving its own spare never gains (prover half of a redraw too, A2-03). A Full Court without a finding sends half the stake to
  the fund (A2-07); an upheld review gives a missing clerk's share to the fund (A2-05).
- **C3–C5 (program 6daea6d, R2)**: a release needs a sealed answer under the taker's own commit that cannot count (bit5, or an
  unreadable 2xx), costs nothing, clears the taker and the Take never posts again; a release twice is refused; a taker that neither
  posts nor releases pays max(⌊bond × miss_bps / 10⁴⌋, the seat fee), at most its bond, to the fund at redesignate or at the tally.
  FZ-19 (reported): a readable answer the clerk dislikes can be dropped by releasing on a forced upstream error.
- **DR1–DR3 draws over the roll (round 3)**: the pick was created before T, on the roll at T, joined before T and not excluded; a
  leave, rejoin or new entry after T never moves a seat to another clerk; nobody share ≈ (departed / n)^32. **C3/C4 (round 3)**: a
  release needs no receipt and costs nothing; prove_released succeeds exactly for a readable answer (with its bytes) or a streamed one
  sealed before the release, once, at cheat_bps with the prover half; an unreadable 200, an upstream error or a call after the release
  never proves.
- **Round 4 (R4-02/R4-04)**: **DR2** now: a leave or a new entry after T never moves a seat to another clerk; only the entry the
  draw stopped at, by its own rejoin after T, moves it (to the next try); **DR4** a departed entry that rejoins after T never changes
  the draw (never nobody). **C3/C4** a release is two steps: the salt stays secret after release_seat (nothing proves before the
  reveal), reveal_release only from released_slot + EVIDENCE_GAP; prove_released counts calls started at or before the release
  (after_slot ≤ released_slot); **C6** (chain) a readable answer dropped by a release inside EVIDENCE_GAP of its call is proven;
  **C7** a release never revealed is charged max(⌊bond × miss_bps / 10⁴⌋, the seat fee) once, only after the reveal window, and no
  reveal is accepted after it.
- **A0–A6 attested**: commits once per drawn clerk; a reveal that does not open its commit is refused (A2); no vote without two matched
  reveals (A1); a miss costs exactly miss_bps once (A3); drawn clerks distinct (A4); a second commit refused (A5); a split draws a third
  once (A6).
- **W1 wind-down owes exactly what the program holds** (entitlements computed from case, seat, review and clerk state, not from the
  ledger). **W2** it leaves no account. **W3** every wallet gets exactly what it is owed. Run from a random mid-state at the end of every
  walk (4,000 per run) and of every attested scenario.

## On chain (`fuzz/chain/drive.mjs`, the snapshot build of `program/` with the quick feature, Apostille's vendored quick build, a Grade B
## lab notary of our own sealing synthetic receipts; one fresh validator per seed, RPC 38899)
- **B1 books, every live program account after every few steps**: Case and Review lamports = rent + escrow; Clerk = rent + bond +
  unclaimed; Review Fund and treasury = rent + inflow − outflow; every other account (Finding, Record, Take, answer buffer, Config,
  Template, Bench, roll page) = rent exactly.
- **M1 wallet deltas from every transaction's meta = the model**, for every account the transaction touched (the fee payer's fee
  excluded); an unlisted wallet must not move. **F0–F3** register, ask (escrow, court-fee split, rents), review deposit = the model.
- **R7** the escaped prompt `ask` writes into the Record = the model's json_escape(prompt); record_hash = model. **S1** a sealed seat
  holds the model's letter, reasons_hash, request commit and salt v2. **F2** a post pays the seat fee to the clerk. **E1** a post locks
  the clerk ≥ exit_slots past the post; exit waits for the lock. **E2** exit returns bond + unclaimed + rent.
- **T11 / T14** chain tally and court tally = model (full bench weight). **T13** provisional with a review window, final without.
  **V1** overturned exactly when the court finds another option. **K2** overturn pay = min(court fees spent + reward, bond + this case's
  to_fund), bond first, the fund never pays more than the case put in. **K4** upheld and no-court-finding refunds.
- **A1/A3/A7** attested: no vote without two matched reveals, a miss costs miss_bps once, the fee split = the model's.
- **X7–X10** the consumer: opens a record, writes it and asks by CPI; a callback fires once; it never settles on a provisional
  finding, on another case's finding, or twice; on a final finding it pays the hunter exactly on its option; a CPI cite is counted.
- **L4** hostile calls refused (simulated): second take, wrong secret, wrong reveal, second review, second callback, foreign claim,
  early exit, params above a cap / below a floor / by a stranger, treasury over-withdraw, force close while running, tally while
  open, close before final, close_config while running, a weight-0 bench (FZ-09), Grade B cherry-pick evidence (FF-24).
- **Audit2 on chain**: **D1** the stored phase-0 designation = the draw from the SlotHashes hash of the first slot after
  max(target, the roll's last change) (A2-01); **D2** `redesignate` moves a seat to the next phase; **D3** roll changes after assign
  never move a stored designation, and sybils joining right before assign push the draw after their change; **D4/D5** phases by
  redesignation, the third attested clerk drawn by redesignate after a split and never one of the pair; **C1** a no-show taker pays
  exactly miss_bps at redesignate, refused inside the phase, inside the honest window and without the taker's account; **E5** a commit
  locks the clerk past its reveal, settle and review windows; `close_take` refused before the case is closed (A2-18); `register_clerk`
  refused with a program, a sysvar, a program-owned account, the system program or a mismatched owner_account as owner (A2-17); the
  callback signed by the per-case authority ["callback", case] (A2-09); upheld with a missing clerk (A2-05); no court finding keeps half
  the stake (A2-07); redraw prover half (A2-03); self-proofs (S4, S5).
- **R2 on chain**: **D1** the stored designation = the draw over the roll as it was at the seed slot (the prefix of entries appended
  before it), a tombstone designating nobody (FF-36); **F5** a leave leaves a tombstone, entries never move; release_seat (honest
  upstream error, and a disliked readable answer: FZ-19), release refused with a readable answer, a wrong secret or twice, a released
  Take cannot post; a silent taker charged at the tally (C5) and the tally refused without its Clerk account; a take locks the clerk
  (E6); the upheld tally_review refused without a voter's Clerk account (R2-05); register_clerk refused unless the owner signs (A2-17);
  tombstone bloat measured (FZ-20).
- **Scripted chains at the end of every run**: a bench finds A and the Full Court finds B with one court seat voided as a redraw
  (the overturn's pay, FZ-14); a clerk enters, asks to leave, is refused before exit_after_slot and leaves after it (E2, E3); a locked
  clerk cannot leave. `prune_clerk` removes only a clerk that can no longer answer.
- **R8–R10 Record v2**: a record the model accepts is prepared by its asker in random chunk sizes (64..4,096) and asked; the escaped
  prompt and the record hash in the account = the model; the largest Records (question 1,024, six labels of 32, record 8,192: ASCII,
  two-byte, every byte escaping) are prepared and asked; a fence split over two chunks, invalid UTF-8 and a wrong prompt length never
  become ready; chunks over 4-byte characters end on character boundaries. Refused: prepare by a stranger (also for a program
  asker), ask before or half-way through the preparation, write_record after it started. **C2** close_case only exit_slots after final.
- **G1–G2 holder exemption**: a payer whose own token account of the root mint holds the threshold pays no court fee (pools unchanged,
  `exempt` set); one token less, someone else's token account, or another mint: the fee is charged.
- **G3 witnessed bench**: a receipt posts only when its batch carries the witness quorum (three cosigns at the sample index); the
  same receipt without cosigns is refused (Policy).
- **G4 epoch path**: a receipt whose batch the notary's ring no longer holds (16 newer batches, its epoch folded) posts with its epoch
  proof and Apostille's Epoch account, and is refused without the account.
- **G5 faulted notary**: after a notary equivocates (proven on Apostille), anyone voids the seats it sealed at or after the fault seq,
  before and after the tally (re-tally = model); the clerk keeps its fee and bond; refused before the fault, with another notary's
  account, and twice.
- **W2/W3 wind-down from the random state the walk stopped in**: every wallet gets exactly what the decoded state owed it, no
  tracked account stays, and the program owns no account (a local `getProgramAccounts` in test code only).
