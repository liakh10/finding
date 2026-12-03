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

## Results (2026-12-03)
| check | run 1 | run 2 |
|---|---|---|
| `vectors-check.mjs` vs program/test/vectors.json | 212 comparisons, 0 mismatches | same file, 0 mismatches |
| `props.mjs` (64,002 cases: escape 15k, recompute 10k, record 5k, locator 12k, tally 10k, walks 4k ending in a wind-down, self-dealing 3k, cherry-pick 3k, attested 2k) | seed 1: 473,520 checks, 0 new failures | seed 2: 473,999 checks, 0 new failures |
| known, reported not counted: H1 on the superseded §5 draft (public salt, response-commit evidence) | 573 | 594 |
| `chain/drive.mjs`, 150 random steps + 2 scripted chains + wind-down, on the quick build of program e2436f6 with Apostille bb32e86 (snapshot hashes in results/snapshot.json) | seed 1: 4,506 checks, 0 unexpected; 26 cases asked (2 by the consumer over CPI), 25 sealed seats (Grade A and B notaries), attested commits/reveals/settles, 16 tallies, 4 reviews (overturned, no court finding), 4 voids (redraws; a Grade B spare refused on a Grade A seat), prune, entry and exit, 87 hostile probes of 13 kinds refused; wind-down: every wallet paid what it was owed (5.14 SOL), 0 accounts left | seed 2: 4,476 checks, 0 unexpected; 20 cases, 39 sealed seats, 13 tallies, 5 reviews (3 overturned, no court finding), 5 voids (a cherry pick slashed, redraws, a Grade B forgery on a Grade B seat), entry and exit, 123 probes of 14 kinds refused; wind-down: 6.02 SOL returned, 0 accounts left |
| known on chain, reported not counted | FZ-16 ×4 (ask out of CU), FZ-14 ×1 (2,000,000 lamports paid twice), FZ-13 asserted fixed ×2 | FZ-16 ×1, FZ-13 asserted fixed ×1 |

What the runs show, all green: json_escape = JCS in four implementations (C1–C5); prefix ‖ json_escape(prompt) ‖ suffix = Apostille's
JCS and request commit on 10k random prompts at max lengths (R1–R6); the locator never reads another letter than the reply states on
12k honest and hostile responses with the flags ignored (L1, L5, L6 = program readAnswer); tally = program tally, withholding never
strengthens (T1–T12); in the model: lamport conservation after every step (L1–L7), refusals change nothing (L4), caps (K1–K3), no payout
without evidence (P1), an honest clerk is never slashed or voided (H1, H5), self-dealing never drains the pools or profits (S1–S3),
wind-down from 4,000 random mid-states (W1–W3). On chain: every program account's lamports = rent + what it holds after every few
steps (B1), every transaction's wallet deltas = the model (M1, F0–F3, K1–K4, P3), the Record's escaped prompt and hash, every sealed
seat's letter, reasons hash, commit and salt = the model (R7, S1), tallies and court tallies = the model (T11, T14), the consumer acts
only on its own final finding (X7–X10), and the wind-down from the state the walk stopped in returns every lamport and leaves the
program owning no account (W2, W3). Largest compute seen: post_sealed_answer 199k CU, consumer ask by CPI 151k, ask up to the limit
(FZ-16).

Not covered on chain (model only, or the program's own suite): the holder exemption (needs the root mint), `void_faulted_seat` (needs
a faulted notary), epoch-path receipts, witnessed benches, the consumer with a review window (the example asks without one).

## Findings
| id | severity | part | what | status |
|---|---|---|---|---|
| FZ-01 | Critical (as drafted) | program, clerk | §5 draft salt is public: anyone seals an earlier receipt under a seat's commit and takes an honest clerk's bond; an honest retry after an upstream error is slashed too. Same as audit FF-01/FF-03 | closed (salt v2 + take_seat, evidence rule): H1 green in the model and on chain (wrong secret, second take refused) |
| FZ-02 | Low | program, site | text rules pass C1 controls, U+2028/2029, bidi and zero-width characters (harmless for the commit; a display spoofing surface) | open: site should render them visibly |
| FZ-03 | Medium (as drafted) | program, clerk | with "<<<"/">>>" allowed, two different (question, record) pairs of one case give one prompt | closed by the fence rule: V4/V5 green |
| FZ-05 | Medium | program | a cherry pick nobody proved before `close_case` can no longer be proven: the Case account (the seat's commit, salt, leaf) is gone while the clerk is still locked. With review window 0 the case closes right after the tally (seen on chain: closed 596 slots after the cheating post) | open: keep the seat data until the clerk lock ends, or let close_case wait |
| FZ-06 | Medium | program, clerk | after the designated phase a second clerk of one operator redraws a seat unprovably. Same as audit FF-07 | narrowed by phased designation (one designated clerk per phase) |
| FZ-08 | Info | program | CONTRACT §3 said borsh(Record); the program fixed compact lengths | closed (CONTRACT.md in the repo) |
| FZ-09 | Low | program | a bench whose seats all weigh 0 finds A under beyond; a weight-0 seat can dissent from "beyond" | closed: propose_bench refuses weight 0 (probed on chain) |
| FZ-10 | Medium | program, verifier | with salt v2 a non-streamed, unpublished cherry pick is unprovable by a third party | closed by the redraw proof (void without bytes; FF-30 cost miss_bps) |
| FZ-11 | Info | program | fee vectors omit inputs (upheld stake 50,000,001) | open, cosmetic |
| FZ-12 | Info | clerk | templates without close bytes accepted replies the program refuses | closed (clerk 4dfc18d) |
| FZ-13 | High | program | = audit FF-33: the operator of one Grade B notary seals a receipt under an honest seat's public request commit, dated before the post, and `prove_cherry_pick` voided the seat, took the fee back from the honest clerk and miss_bps of its bond | closed in e2436f6 (evidence grade ≥ the seat's): on chain a Grade B forgery on a Grade A seat is refused (NotACherryPick) in every run. Residual, by design: a seat sealed Grade B is voided by any Grade B notary's forgery (seen on chain: the clerk repaid 62,000,000 lamports); a bench that takes Grade B trusts every Grade B notary: say so in /docs |
| FZ-14 | Low | program | on an overturn the reviewer is repaid "court fees spent" counting voided court seats, whose fee already came back to the reviewer at the void (FF-28): the fee is paid twice, the second time from the asker's finding bond (bounded by bond + to_fund). On chain (seed 1, scripted chain): reviewer got 59,070,404, model 57,070,404 | open: count sealed seats only |
| FZ-16 | High | program | `ask` runs out of the 1.4M CU budget inside the stated limits: ~155 CU per ASCII record byte, ~300 per newline or quote byte. 8,192 B of ASCII = 1,379,749 CU; 8,192 B of any multibyte text, or 6,000 B of newlines or quotes = out of CU (`results/cu-ask.json`). A record of logs or JSON over ~4.3 KB can never be asked; a CPI caller has less | open: one pass over the text, a faster build profile for it, a chunked prepare crank, or a lower limit in CONTRACT §3 |
| FZ-17 | Info | program | a clerk at the bond floor that takes one miss or redraw (−10 %) is below clerk_bond_sealed for good: there is no top-up, only exit and a new registration | open (owner/program: a `top_up_bond`) |
| FZ-15 | Info | clerk | model: an honest clerk that calls again after a failed post (window, phase) is voided as a redraw by its own two answers | clerk policy already says so (journal, never call twice); H5 asserts it |

E1 on chain: every post locks the clerk until the case's answer window, review window and court window have passed plus exit_slots
(FF-14); `exit_clerk` before the lock is refused (probed), and a clerk that never answered leaves exit_slots after its request.
