// Finding of Fact audit, round 1: proofs that need the program on a local validator (with Apostille's pinned .so and a local
// Grade B notary). They are `todo` until the program lands; each then becomes a real test that states the secure behaviour and
// fails while its finding is open. The r0 design statements are repeated here against the program once it runs.
import test from 'node:test';

const todo = (id, what) => test(`${id}: ${what}`, { todo: 'waiting for the program to land' }, () => {});

todo('FF-01', 'prove_cherry_pick refuses a receipt sealed by a third party under the seat commit before the clerk posted');
todo('FF-02', 'Review Fund balance after tally_review >= before, on every path where the reviewer is the asker (overturn, upheld, no finding)');
todo('FF-02b', 'tally_review: a Full Court with no finding is not an overturn (stake back, no reward, original goes final)');
todo('FF-03', 'prove_cherry_pick refuses an earlier receipt with flag bit5 (upstream error) and one whose letter equals the counted letter');
todo('FF-04', 'prove_cherry_pick accepts an earlier draw (by after_slot) at another notary that batched later');
todo('FF-05', 'tally with one seat unanswered never yields an option the full bench would not yield');
todo('FF-06', 'assign at two different slots designates the same clerks for the same case');
todo('FF-07', 'post_sealed_answer refuses a clerk that is not the seat\'s designated clerk for the current phase');
todo('FF-08', 'a sealed answer batched max_merge_slots after the call (and witnessed) posts inside the designated window and the minimum answer window');
todo('FF-09', 'register_clerk succeeds for an honest clerk when the roll page is full (pages or bond-weighted draw)');
todo('FF-12', 'post_sealed_answer refuses a Google response whose located part carries "thought":true');
todo('FF-13', 'a seat whose notary is faulted at fault_seq <= the seat batch_seq before final is voided by a permissionless instruction and the finding re-tallied');
todo('FF-14', 'exit_clerk refuses while any seat the clerk answered is not final (+ cherry-pick window); claim_clerk pays only final seats');
todo('FF-15', 'Finding account read alone (no clock) says final only when final; request_review marks it under review; finding_of returns the effective status');
todo('FF-16', 'close_case keeps the Finding account (or needs the asker), so a consumer reading it later never fails');
todo('FF-17', 'the seat salt includes the cluster domain (genesis hash) and the program id');
todo('FF-18', 'one 1M $FACT bag moved between payers inside one slot exempts one case per holding window, not every case');
todo('FF-19', 'cite at top level does not count as "a program that cited"; repeated cites by one program count once');
todo('FF-21', 'callback CPI: one shot, after the Finding is written, cranker-chosen accounts cannot carry a finding PDA as signer other than the case');
todo('C1-C3', 'the example consumer checks the Finding owner, the case PDA it derived, status final and the minimum grade before acting');
todo('FF-22', 'post_sealed_answer refuses a receipt whose after_slot <= take.taken_slot');
todo('FF-23', 'prove_cherry_pick refuses evidence with after_slot + 64 >= seat.posted_slot; post refuses slot < vr.after_slot + 128');
todo('FF-24', 'Grade B evidence voids the seat without slashing; Grade A evidence slashes');
todo('FF-25', 'phases and the answer window run from ask_slot; a late assign cannot give a cranker a second seed it previewed');
todo('FF-08b', 'a take made in phase p posts after phase p ends (batch latency) and before the window ends; a later take does not erase it');
todo('INV', 'lamport conservation over a randomized run: escrows + bonds + review_fund + treasury + paid + refunded = asks + bonds + deposits - withdrawals');
