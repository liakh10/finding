# Finding of Fact fuzz report

Part `fuzz` of the build (`_x/flagship4/BUILD.md`). Invariants: `fuzz/INVARIANTS.md`. Model: `fuzz/model/` (bytes, tally, fees, the money
and lifecycle state machine with wind-down), written from CONTRACT, SPEC and the BOARD lines that fix bytes, never from another part's
code. Every run is reproducible from its seed; any single case replays alone.

## How to run
```
node fuzz/vectors-check.mjs                      # program/test/vectors.json recomputed by the model → results/vectors-check.json
SEED=1 node fuzz/props.mjs                       # 64,002 cases, ~1 min → results/props-1.json
SEED=1 ONLY=walk:217 node fuzz/props.mjs         # replay one case (or ONLY=walk for a suite); SCALE=0.1 for a tenth
```
Targets the suites cross-check (each loads if present, else a note in the result): Apostille's gateway canonicaliser (read-only),
`program/lib/bytes.mjs`, `program/test/vectors.json`, `clerk/lib/{case,template}.mjs`, `templates/*.json` + `templates/vectors.json`.
The chain driver (`fuzz/chain/`, RPC 38899 / faucet 39900 / gossip 38000 / dynamic 38100-38300) starts when the program's IDL lands.

## Results (2026-12-03)
| check | run 1 | run 2 |
|---|---|---|
| `vectors-check.mjs` vs program/test/vectors.json v2 | 195 comparisons, 0 mismatches | same file, 0 mismatches |
| `props.mjs` (64,002 cases: escape 15k, recompute 10k, record 5k, locator 12k, tally 10k, walks 4k ending in a wind-down, self-dealing 3k, cherry-pick 3k, attested 2k) | seed 1: 471,550 checks, 0 new failures | seed 2: 471,985 checks, 0 new failures |
| known, reported not counted: H1 on the superseded §5 draft (public salt, response-commit evidence) | 572 | 593 |

What the runs show, all green: json_escape = JCS in four implementations (C1–C5); prefix ‖ json_escape(prompt) ‖ suffix = Apostille's
JCS and request commit on 10k random prompts at max lengths (R1–R6; max prompt 9,931 B, escaped 19,368 B, canonical request ≤ 13.9 KB
seen); the locator never reads another letter than the reply states on 12k honest and hostile responses with the flags ignored (L1,
L5, L6 = program readAnswer); tally = program tally, withholding never strengthens (T1–T12); lamport conservation account by account
after every step (L1–L7); refusals change nothing (L4, 10 hostile kinds); caps (K1–K3); no payout without evidence (P1); an honest
clerk is never slashed under salt v2 + take_seat (H1); exit only exit_slots after the last post (E1); self-dealing never drains the
pools or profits under the finding bond (S1–S3); wind-down from 4,000 random mid-states returns every lamport to whom it is owed and
leaves no account (W1–W3).

## Findings
| id | severity | part | what | status |
|---|---|---|---|---|
| FZ-01 | Critical (as drafted) | program, clerk | §5 draft salt is public: anyone seals an earlier receipt under a seat's commit and takes an honest clerk's bond; an honest retry after an upstream error is slashed too (response commits always differ: the provider's id). Same as audit FF-01/FF-03 | closed in program vectors v2 (salt v2 + take_seat, evidence = bit5 clear and another letter or streamed): H1 green in 2k+ walks and every griefing scenario; the draft rules still fail (known, kept as the demonstration) |
| FZ-02 | Low | program, site | text rules pass C1 controls, U+2028/2029, bidi and zero-width characters (harmless for the commit; a display spoofing surface) | open: site should render them visibly |
| FZ-03 | Medium (as drafted) | program, clerk | with "<<<"/">>>" allowed, two different (question, record) pairs of one case give one prompt (a record could close the fence and restate the question) | closed by the fence rule (735fba7): V4/V5 green |
| FZ-05 | Medium | program | a cheat on a case with review window 0 can no longer be proven once the case closes (close is permitted at once): the proof window equals the case life, not exit_slots | open: keep the seat's receipt data after close, or close no earlier than exit_slots after the last post |
| FZ-06 | Medium | program, clerk | after the designated window a second clerk of one operator redraws a seat unprovably (another salt, another commit). Same as audit FF-07 | program's phased draws (FF-06/07) narrow it; model still shows it in the open phase |
| FZ-08 | Info | program | CONTRACT §3 text still says borsh(Record); the program fixed compact u16/u8 lengths (vectors + clerk agree) | CONTRACT text to update |
| FZ-09 | Low | program | a bench whose seats all weigh 0 finds option A under beyond in program tally; a weight-0 seat can dissent and the finding is still beyond | open: propose_bench must refuse weight 0 |
| FZ-10 | Medium | program, verifier | with salt v2 a non-streamed, unpublished cherry-pick is unprovable by a third party (only the cheater holds the response bytes); verifier's `void_redraw` proposal (void the vote on any other 200 receipt, no slash) is modelled: H3 green, honest clerks lose no bond | program decides |
| FZ-11 | Info | program | vectors `upheld_3_clerks` omit the stake input (50,000,001 in the generator); `to_clerks + to_fund` only adds up with it | add inputs to every fee vector |
| FZ-12 | Info | clerk | `anthropic-chat` and Google templates read before close bytes existed accepted thought-part / extra-key replies the program refuses | closed by clerk 4dfc18d (close bytes per template) |

Model notes for E1: the model keeps a cheated clerk bonded until exit_slots after its last post (program's cheat slash leaves
(1 − cheat_bps) of the bond, so its other seats must stay provable). Program: please confirm `exit_clerk` measures from the last post.
