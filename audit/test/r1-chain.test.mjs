// Finding of Fact audit: chain statements not yet run as proofs. The proofs that run on the local validator are in audit/chain/
// (zsh audit/chain/build.sh && zsh audit/chain/chain.sh start && node --test audit/chain/). What stays here waits for a part or a
// decision; each line states the secure behaviour.
import test from 'node:test';

const todo = (id, what) => test(`${id}: ${what}`, { todo: 'not yet a chain proof' }, () => {});

todo('FF-08b', 'a take made in phase p posts after phase p ends (batch latency) and before the window ends (launch floors, not the quick build)');
todo('FF-12', 'post_sealed_answer refuses a Google response whose located part carries "thought":true (covered by the encoder and the Rust unit vectors; no Google template on the audit chain)');
todo('FF-18', 'one 1M $FACT bag moved between payers inside one slot exempts one case per holding window, not every case');
todo('FF-19', 'cite at top level does not count as "a program that cited" (covered by the Rust: counted under CPI only; verifier dedupes)');
todo('FF-21', 'callback CPI: one shot, after the Finding is written; a consumer checks the passed finding is its own case');
todo('FF-25', 'phases and the answer window run from ask_slot; a late assign cannot give a lone cranker a second seed');
todo('FF-32', 'a correct overturn returns the reviewer its stake and the whole Full Court cost');
todo('C1-C3', 'the example consumer checks the Finding owner, the case PDA it derived, finality and the minimum grade before acting');
todo('INV', 'lamport conservation over a randomized run (with fuzz): escrows + bonds + pools + paid + refunded = asks + bonds + deposits - withdrawals');
