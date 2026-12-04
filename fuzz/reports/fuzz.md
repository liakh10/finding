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

## Results (2026-12-04, program 0110dd2: audit2 round 3, one entry per clerk, draws past departed entries, prove_released)
| check | run 1 | run 2 |
|---|---|---|
| `vectors-check.mjs` vs program/test/vectors.json (draws, tries, the departed-roll picks) | 229 comparisons, 0 mismatches | same file, 0 mismatches |
| `props.mjs` (75,002 cases; + draws over the roll 4k, release / prove_released in the commitments suite) | seed 1: 538,781 checks, 0 new failures | seed 2: 539,250 checks, 0 new failures |
| `chain/drive.mjs`: 150 random steps + 24–25 scripted chains + wind-down, quick build of program 0110dd2 | seed 1: 7,980 checks, **0 unexpected**; 43 sealed seats, 3 releases, a dropped readable answer proven; 271 probes of 49 kinds refused; wind-down 11.41 SOL returned, 0 accounts left | seed 2 (rerun after the R2-05 probe learnt that a closed voter may be skipped): 8,670 checks, **0 unexpected**; 33 sealed seats, 3 releases; 254 probes of 51 kinds refused; wind-down 13.47 SOL returned, 0 accounts left |

Round 3 on chain, green: the stored designation = the model's pick over the roll at the seed slot, walking past departed entries
(D1, the program's vectors too); sybil churn: 24 sybils joined and left, 0 of 12 draws designated nobody (expected 0.3–3 %); a
rejoin reuses its entry, a newcomer takes over an exited clerk's entry and the roll does not grow (F5, F6; taking over a live entry
refused); release_seat without a receipt, free (C3); a readable answer dropped with a 401 is proven by whoever holds its bytes:
cheat_bps, prover half, the clerk banned (C4); an unreadable 200 never proves (C3); a streamed answer before the release proves by
itself (C4); a proof twice, a release twice, a wrong secret: refused.

Residuals (not counted): **FZ-19** a hunter without the response bytes cannot prove a dropped readable answer (prove_released needs the
bytes; only the clerk or a published copy has them); **FZ-20b** the nobody share is ≈ (departed / n)^32: small for churn around a
healthy roll, but 5 of 12 draws designated nobody when 27 of 28 entries had departed, and the model gives ≈ 52 % at 980 departed of
1,000 (departed entries shrink only when newcomers choose to take them over).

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
| FZ-19 | Medium → residual | program | `release_seat` lets a clerk drop a readable answer it does not like for the price of one failing call: it seals the readable answer, then calls again under the same commit so that the call fails upstream (e.g. a bad provider key: 401, bit5), and releases with the failing receipt. No bond moves, the readable receipt cannot be proven (the seat is open: prove_cherry_pick needs a counted seat), and the next phase draws again (an operator with more clerks in the roll gets another draw). Seen on chain in both seeds at 6daea6d | partly closed in b00a02c (prove_released: a readable answer or a stream before the release costs cheat_bps; proven on chain with the bytes). Residual: a hunter without the bytes cannot prove a readable drop. Earlier idea: after a release the salt is public; let anyone void-and-charge it with another bit5-clear receipt under the released commit sealed before the release (the redraw rule: miss_bps, prover half); or accept only provider-side failures (429, 5xx, cut stream) read from the response bytes |
| FZ-20 | High (liveness) → residual | program | append-only rolls keep every tombstone for good and a tombstone designates nobody for its phase. 24 sybil clerks joined and left provider 2's roll and exited with their whole bonds (2,400,000,000 lamports back; the attack cost 860,000 lamports of fees): 25–26 of 27–29 entries are tombstones and 10 of 12 draws designated nobody. With about three phases per window a seat goes unanswered with probability ≈ share³ (≈ 73 % at 90 %). Ordinary churn does the same slowly: after a 150-step walk with a few exits and prunes, 7–9 assigns already drew nobody | closed in f875329/b00a02c (one entry per clerk for life, 32 tries past departed entries, newcomers take over exited entries): 0 of 12 draws with nobody after the same churn. Residual ≈ (departed / n)^32 (5 of 12 with 27 of 28 departed). Earlier idea: draw the k-th LIVE entry of the prefix fixed at the target (leaves after the target change nothing; the hash is unknown when anyone leaves, so no grinding), or compact the roll, or make a leave cost |
| FZ-15 | Info | clerk | model: an honest clerk that calls again after a failed post (window, phase) is voided as a redraw by its own two answers | clerk policy already says so (journal, never call twice); H5 asserts it |

E1 on chain: every post locks the clerk until the case's answer window, review window and court window have passed plus exit_slots
(FF-14); `exit_clerk` before the lock is refused (probed), and a clerk that never answered leaves exit_slots after its request.
