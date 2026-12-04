//! Events (CONTRACT §8, the verifier's list; every crank event carries cranker and crank_fee).

use anchor_lang::prelude::*;

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub dev: Pubkey,
    pub apostille_program: Pubkey,
    pub domain: [u8; 32],
}
#[event]
pub struct ParamsSet {
    pub by: Pubkey,
}
#[event]
pub struct PausedSet {
    pub flags: u8,
}
#[event]
pub struct RootMintSet {
    pub mint: Pubkey,
    pub decimals: u8,
}
#[event]
pub struct TemplateProposed {
    pub template: Pubkey,
    pub hash: [u8; 32],
    pub provider_id: u16,
    pub endpoint_id: u16,
    pub model: String,
    pub max_tokens: u32,
    pub active_after_slot: u64,
}
#[event]
pub struct TemplateActivated {
    pub template: Pubkey,
}
#[event]
pub struct TemplateRetired {
    pub template: Pubkey,
}
#[event]
pub struct BenchProposed {
    pub bench_id: u16,
    pub name: String,
    pub templates: Vec<Pubkey>,
    pub weights: Vec<u16>,
    pub seat_fees: Vec<u64>,
    pub min_grade: u8,
    pub mode: u8,
    pub min_seats: u8,
    pub require_witnessed: bool,
    pub review_bench: u16,
    pub active_after_slot: u64,
}
#[event]
pub struct BenchActivated {
    pub bench_id: u16,
}
#[event]
pub struct BenchRetired {
    pub bench_id: u16,
}
#[event]
pub struct TreasuryWithdrawn {
    pub to: Pubkey,
    pub amount: u64,
}
#[event]
pub struct RollOpened {
    pub provider: u16,
    pub page: u16,
}
#[event]
pub struct ClerkRegistered {
    pub clerk: Pubkey,
    pub owner: Pubkey,
    pub bond: u64,
    pub region: u16,
}
#[event]
pub struct ClerkCapsSet {
    pub clerk: Pubkey,
    pub caps: u16,
}
/// R5-01: an exited clerk's roll entry went on its roll's free list (the next first join takes it)
#[event]
pub struct RollEntryFreed {
    pub provider: u16,
    pub pos: u32,
    pub clerk: Pubkey,
}
#[event]
pub struct ClerkExitRequested {
    pub clerk: Pubkey,
    pub exit_after_slot: u64,
}
#[event]
pub struct ClerkExited {
    pub clerk: Pubkey,
    pub bond_returned: u64,
}
#[event]
pub struct ClerkClaimed {
    pub clerk: Pubkey,
    pub to: Pubkey,
    pub amount: u64,
}
#[event]
pub struct CaseAsked {
    pub case: Pubkey,
    pub asker: Pubkey,
    pub payer: Pubkey,
    pub nonce: u64,
    pub record: Pubkey,
    pub record_hash: [u8; 32],
    pub bench_id: u16,
    pub standard: u8,
    pub n_options: u8,
    pub seats: u8,
    pub mode: u8,
    pub answer_end_slot: u64,
    pub review_slots: u64,
    pub seat_fees: u64,
    pub court_fee: u64,
    pub finding_bond: u64,
    pub fee_exempt: bool,
    pub callback: Option<Pubkey>,
}
#[event]
pub struct SeatsAssigned {
    pub case: Pubkey,
    pub court: bool,
    pub clerks: Vec<Pubkey>,
    pub seed: [u8; 32],
    pub designated_until_slot: u64,
    pub cranker: Pubkey,
    pub crank_fee: u64,
}
#[event]
pub struct SeatRedesignated {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub phase: u16,
    /// [0] sealed / first attested, [1] second attested, [2] the third after a split
    pub clerks: Vec<Pubkey>,
    /// the phase's taker that posted nothing (default when none) and what it paid
    pub missed: Pubkey,
    pub to_fund: u64,
}
#[event]
pub struct SeatReleased {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    /// R4-04: step 1; every call under the seat commit started at or before this slot is evidence once the salt is revealed
    pub released_slot: u64,
    /// the clerk reveals its salt (reveal_release) in [reveal_from_slot, reveal_until_slot], else charge_release charges it
    pub reveal_from_slot: u64,
    pub reveal_until_slot: u64,
}
#[event]
pub struct ReleaseRevealed {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub released_slot: u64,
    /// the revealed salt: hunters can check every receipt under this seat commit
    pub salt: [u8; 32],
}
#[event]
pub struct ReleaseCharged {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub to_fund: u64,
    pub cranker: Pubkey,
}
#[event]
pub struct ReleaseProven {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub prover: Pubkey,
    pub leaf: [u8; 32],
    pub to_prover: u64,
    pub to_fund: u64,
}
#[event]
pub struct SeatTaken {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub phase: u32,
    pub salt_hash: [u8; 32],
}
#[event]
pub struct SealedAnswerPosted {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub designated: bool,
    pub template: Pubkey,
    pub option: u8,
    pub grade: u8,
    pub notary: Pubkey,
    pub batch_seq: u64,
    pub leaf_index: u32,
    pub leaf: [u8; 32],
    pub before_slot: u64,
    pub witnessed: bool,
    pub salt: [u8; 32],
    pub request_commit: [u8; 32],
    pub response_commit: [u8; 32],
    pub model_reported_hash: [u8; 32],
    pub reasons_hash: [u8; 32],
    pub usage_in: u32,
    pub usage_out: u32,
}
#[event]
pub struct AttestedCommitted {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub commit: [u8; 32],
}
#[event]
pub struct AttestedRevealed {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub option: u8,
    pub reasons_hash: [u8; 32],
}
#[event]
pub struct AttestedSettled {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    /// 0 voted, 1 split (a third clerk is designated by phase), 2 no vote
    pub outcome: u8,
    pub option: u8,
    pub missed: Vec<Pubkey>,
    pub to_fund: u64,
    pub cranker: Pubkey,
    pub crank_fee: u64,
}
#[event]
pub struct CherryPickProven {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub prover: Pubkey,
    pub counted_leaf: [u8; 32],
    pub earlier_leaf: [u8; 32],
    pub earlier_notary: Pubkey,
    pub earlier_batch_seq: u64,
    pub earlier_leaf_index: u32,
    /// true: a cherry pick (Grade A evidence, streamed or another letter): slashed; false: a redraw: the vote void, no slash
    pub slashed: bool,
    pub to_prover: u64,
    pub to_fund: u64,
    pub refunded: u64,
}
#[event]
pub struct SeatVoided {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub notary: Pubkey,
    pub fault_seq: u64,
}
/// A provisional finding re-tallied after a seat lost its vote (cherry pick, redraw, faulted notary)
#[event]
pub struct FindingRetallied {
    pub case: Pubkey,
    pub option: u8,
    pub status: u8,
    pub votes: [u32; 6],
    pub answered: u8,
    pub grade: u8,
}
#[event]
pub struct SeatPaid {
    pub case: Pubkey,
    pub seat: u8,
    pub court: bool,
    pub clerk: Pubkey,
    pub amount: u64,
}
#[event]
pub struct CaseTallied {
    pub case: Pubkey,
    pub finding: Pubkey,
    pub option: u8,
    pub status: u8,
    pub standard: u8,
    pub weights: [u32; 6],
    pub seated_weight: u32,
    pub total_weight: u32,
    pub answered: u8,
    pub lowest_grade: u8,
    pub provisional_slot: u64,
    pub final_after_slot: u64,
    pub refunded: u64,
    pub cranker: Pubkey,
    pub crank_fee: u64,
}
#[event]
pub struct CallbackFired {
    pub case: Pubkey,
    pub program: Pubkey,
    pub ok: bool,
    pub cranker: Pubkey,
    pub crank_fee: u64,
}
#[event]
pub struct Refunded {
    pub case: Pubkey,
    pub to: Pubkey,
    pub amount: u64,
    /// 1 unanswered seats and unused cranks, 2 cherry-pick clawback, 3 review deposit, 4 finding bond, 5 wind-down
    pub reason: u8,
}
#[event]
pub struct ReviewRequested {
    pub case: Pubkey,
    pub review: Pubkey,
    pub reviewer: Pubkey,
    pub deposit: u64,
    pub stake: u64,
    pub court_bench: u16,
    pub seats: u8,
    pub answer_end_slot: u64,
}
#[event]
pub struct ReviewTallied {
    pub case: Pubkey,
    pub review: Pubkey,
    pub original_option: u8,
    pub court_option: u8,
    pub overturned: bool,
    pub status: u8,
    pub weights: [u32; 6],
    pub reward: u64,
    pub paid_from_bond: u64,
    pub paid_from_fund: u64,
    pub stake_to_clerks: u64,
    pub stake_to_fund: u64,
    pub refund_to_reviewer: u64,
    pub cranker: Pubkey,
    pub crank_fee: u64,
}
#[event]
pub struct Cited {
    pub case: Pubkey,
    pub finding: Pubkey,
    pub by: Pubkey,
    pub cpi: bool,
    pub status: u8,
}
#[event]
pub struct CaseClosed {
    pub case: Pubkey,
    pub rent_to: Pubkey,
    pub returned: u64,
}
#[event]
pub struct ClosingBegun {}
