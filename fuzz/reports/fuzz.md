# Finding of Fact fuzz report

Part `fuzz` of the build (`_x/flagship4/BUILD.md`). Invariants: `fuzz/INVARIANTS.md`. Model: `fuzz/model/` (bytes, tally, fees, the money
and lifecycle state machine with wind-down), written from CONTRACT, SPEC and the BOARD lines that fix bytes, never from another part's
code. Every run is reproducible from its seed; any single case replays alone.

## How to run
```
node fuzz/vectors-check.mjs                      # program/test/vectors.json recomputed by the model → results/vectors-check.json
SEED=1 node fuzz/props.mjs                       # 64,002 cases, ~1 min → results/props-1.json
SEED=1 ONLY=walk:217 node fuzz/props.mjs         # replay one case (or ONLY=walk for a suite); SCALE=0.1 for a tenth
SNAP_REF=<commit> zsh fuzz/chain/build.sh        # snapshot of program/ (quick feature) + its IDL + the Apostille build vendored at that commit
zsh fuzz/chain/run.sh 150 1 2                    # one fresh validator per seed (RPC 38899), the driver, validator stopped
CU_PROBE=1 SEED=cu node fuzz/chain/drive.mjs     # ask compute units by record size and content → results (cu-ask.json)
```
Targets the suites cross-check (each loads if present, else a note in the result): Apostille's gateway canonicaliser (read-only),
`program/lib/bytes.mjs`, `program/test/vectors.json`, `clerk/lib/{case,template}.mjs`, `templates/*.json` + `templates/vectors.json`.

## Results (2026-12-03, program 5fe084d = audit2 893ac1b + FF-35, Apostille bc4a570)
| check | run 1 | run 2 |
|---|---|---|
| `vectors-check.mjs` vs program/test/vectors.json (draws included) | 221 comparisons, 0 mismatches | same file, 0 mismatches |
| `props.mjs` (71,002 cases: + commitments 3k: takes, no-shows, redesignation, self-proofs) | seed 1: 530,389 checks, 0 new failures | seed 2: 530,862 checks, 0 new failures |
| known, reported not counted: H1 on the superseded §5 draft | 578 | 598 |
| `chain/drive.mjs`: 150 random steps + 18 scripted chains + wind-down, quick build of program 5fe084d | seed 1: 6,466 checks, **0 unexpected**; 33 cases, 48 sealed seats, 6 redesignations, 2 no-show takers charged, 8 voids, a self-proof; 265 hostile probes of 39 kinds refused; wind-down 9.78 SOL returned, 0 accounts left | seed 2 (rerun after the draw check learnt the late seed): 8,745 checks, **0 unexpected**; 45 sealed seats, 8 redesignations, 276 probes of 41 kinds refused; wind-down 10.73 SOL returned, 0 accounts left |

Audit2 paths on chain, all green: the stored designation = our own draw from SlotHashes after the roll's last change, or the late seed
when the target fell out (D1, 93 checks); sybils joining right before assign push the draw after their change and roll changes after
assign never move a designation (D3); a set_cap within CAP_GAP refused; redesignation phase by phase and the third attested clerk after
a split (D2, D4, D5); a no-show taker pays exactly miss_bps at redesignate, refused inside the phase, inside its honest window (FF-35)
and without its Clerk account (C1); close_take refused before close_case (A2-18); a commit locks the clerk, exit refused (E5);
register_clerk refused with a program, a sysvar, a program-owned account, the system program or a mismatched owner_account (A2-17);
callback signed by ["callback", case] (A2-09); upheld review with a voter left out: its share to the fund (A2-05); no court finding:
half the stake to the fund (A2-07); redraw prover half (A2-03); self-proofs: the Review Fund never falls, the clerk never gains (S4, S5).

Note: program 6daea6d (R2 round: append-only rolls, release_seat, silent-taker charge at tally, owner signs register_clerk, answer floor
2,600) landed while these runs went; it is not covered here. Re-run: `SNAP_REF=6daea6d zsh fuzz/chain/build.sh && zsh fuzz/chain/run.sh 150 1 2`
after the driver follows its IDL.

What the runs show, all green: json_escape = JCS in four implementations (C1–C5); prefix ‖ json_escape(prompt) ‖ suffix = Apostille's
JCS and request commit on 10k random prompts at max lengths (R1–R6); chunked prepare = the whole-text rule and json_escape (Q1–Q4);
the locator never reads another letter than the reply states on 12k honest and hostile responses (L1, L5, L6 = program readAnswer);
tally = program tally, withholding never strengthens (T1–T12); in the model: lamport conservation after every step (L1–L7),
refusals change nothing (L4), caps (K1–K3), no payout without evidence (P1), an honest clerk is never slashed or voided (H1, H5),
self-dealing never drains the pools or profits (S1–S3), a case closes only exit_slots after final and a cheat stays provable until
then (E4), wind-down from 4,000 random mid-states (W1–W3). On chain: every program account's lamports = rent + what it holds (B1),
every transaction's wallet deltas = the model (M1, F0–F4, K1–K4, P3), the Record's chunk-prepared prompt and hash, every sealed seat's
letter, reasons hash, commit and salt = the model (R7–R10, S1), tallies and court tallies = the model (T11, T14), the consumer by CPI
(record, prepare through its PDA, ask, callback once, settle only on its own final finding, cite), the holder exemption (G1–G2), a
witnessed bench (G3), a receipt through its epoch (G4), seats of a faulted notary voided (G5), and the wind-down from the state the
walk stopped in returns every lamport and leaves the program owning no account (W2, W3). Largest compute seen: prepare_record 955k
CU, post_sealed_answer 201k, prove_cherry_pick 130k, consumer ask by CPI 102k, ask 85k.

Still not covered on chain: a consumer program with a review window (the example asks without one), witnessed + epoch on one
receipt (the epoch leaf with cosigners), Grade A+ notaries, roll pages past the first (more than 256 clerks of one provider).

## Findings
| id | severity | part | what | status |
|---|---|---|---|---|
| FZ-01 | Critical (as drafted) | program, clerk | §5 draft salt is public: anyone seals an earlier receipt under a seat's commit and takes an honest clerk's bond; an honest retry after an upstream error is slashed too. Same as audit FF-01/FF-03 | closed (salt v2 + take_seat, evidence rule): H1 green in the model and on chain (wrong secret, second take refused) |
| FZ-02 | Low | program, site | text rules pass C1 controls, U+2028/2029, bidi and zero-width characters (harmless for the commit; a display spoofing surface) | open: site should render them visibly |
| FZ-03 | Medium (as drafted) | program, clerk | with "<<<"/">>>" allowed, two different (question, record) pairs of one case give one prompt | closed by the fence rule: V4/V5 green |
| FZ-05 | Medium | program | a cherry pick nobody proved before `close_case` can no longer be proven: the Case account (the seat's commit, salt, leaf) is gone while the clerk is still locked. With review window 0 the case closes right after the tally (seen on chain: closed 596 slots after the cheating post) | closed in 50a54b2 (close_case waits exit_slots after final): E4 in the model, C2 on chain green |
| FZ-06 | Medium | program, clerk | after the designated phase a second clerk of one operator redraws a seat unprovably. Same as audit FF-07 | narrowed by phased designation (one designated clerk per phase) |
| FZ-08 | Info | program | CONTRACT §3 said borsh(Record); the program fixed compact lengths | closed (CONTRACT.md in the repo) |
| FZ-09 | Low | program | a bench whose seats all weigh 0 finds A under beyond; a weight-0 seat can dissent from "beyond" | closed: propose_bench refuses weight 0 (probed on chain) |
| FZ-10 | Medium | program, verifier | with salt v2 a non-streamed, unpublished cherry pick is unprovable by a third party | closed by the redraw proof (void without bytes; FF-30 cost miss_bps) |
| FZ-11 | Info | program | fee vectors omit inputs (upheld stake 50,000,001) | open, cosmetic |
| FZ-12 | Info | clerk | templates without close bytes accepted replies the program refuses | closed (clerk 4dfc18d) |
| FZ-13 | High | program | = audit FF-33: the operator of one Grade B notary seals a receipt under an honest seat's public request commit, dated before the post, and `prove_cherry_pick` voided the seat, took the fee back from the honest clerk and miss_bps of its bond | closed in e2436f6 (evidence grade ≥ the seat's): on chain a Grade B forgery on a Grade A seat is refused (NotACherryPick) in every run. Residual, by design: a seat sealed Grade B is voided by any Grade B notary's forgery (seen on chain: the clerk repaid 62,000,000 lamports); a bench that takes Grade B trusts every Grade B notary: say so in /docs |
| FZ-14 | Low | program | on an overturn the reviewer is repaid "court fees spent" counting voided court seats, whose fee already came back to the reviewer at the void (FF-28): the fee is paid twice, the second time from the asker's finding bond (bounded by bond + to_fund). On chain at e2436f6: reviewer got 59,070,404, model 57,070,404 | closed in 27868d7: the scripted chain pays the model's amount |
| FZ-16 | High | program | `ask` runs out of the 1.4M CU budget inside the stated limits: ~155 CU per ASCII record byte, ~300 per newline or quote byte. 8,192 B of ASCII = 1,379,749 CU; 8,192 B of any multibyte text, or 6,000 B of newlines or quotes = out of CU (`results/cu-ask.json`). A record of logs or JSON over ~4.3 KB could never be asked | closed in 27868d7 / 19fda9e (prepare_record in chunks, signed by the asker; ask only locks): the largest Records of every content are prepared and asked on chain; prepare ≤ 955k CU per 4,096-byte chunk at the worst content, ask ≤ 87k |
| FZ-17 | Info | program | a clerk at the bond floor that takes one miss or redraw (−10 %) is below clerk_bond_sealed for good: there was no top-up | closed in 50a54b2 (`top_up_bond`), exercised on chain |
| FZ-18 | Info | program, devx | `prepare_record` with max_bytes below the width of the next character (1–3 bytes before a multi-byte character) is accepted and makes no progress: a client looping on it never finishes | open, harmless (asker-signed): refuse max_bytes < 4 or say so in §1 |
| FZ-15 | Info | clerk | model: an honest clerk that calls again after a failed post (window, phase) is voided as a redraw by its own two answers | clerk policy already says so (journal, never call twice); H5 asserts it |

E1 on chain: every post locks the clerk until the case's answer window, review window and court window have passed plus exit_slots
(FF-14); `exit_clerk` before the lock is refused (probed), and a clerk that never answered leaves exit_slots after its request.
