//! Accounts, constants and the parameter caps (CONTRACT §1, §2). Large buffers (`Record`, answer buffers) have hand-written layouts
//! (below) so the program reads them in place without copying them to the heap.

use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const TEMPLATE_SEED: &[u8] = b"template";
pub const BENCH_SEED: &[u8] = b"bench";
pub const CLERK_SEED: &[u8] = b"clerk";
pub const ROLL_SEED: &[u8] = b"roll";
pub const RECORD_SEED: &[u8] = b"record";
pub const CASE_SEED: &[u8] = b"case";
pub const FINDING_SEED: &[u8] = b"finding";
pub const ANSWER_SEED: &[u8] = b"answer";
pub const REVIEW_SEED: &[u8] = b"review";
pub const POOL_SEED: &[u8] = b"pool";
pub const CALLBACK_SEED: &[u8] = b"callback";
pub const TAKE_SEED: &[u8] = b"take";

pub const POOL_REVIEW_FUND: u8 = 1;
pub const POOL_TREASURY: u8 = 2;

pub const BPS: u64 = 10_000;
pub const LAMPORTS_PER_SOL: u64 = 1_000_000_000;
pub const MAX_SEATS: usize = 9;
pub const MAX_OPTIONS: usize = 6;
pub const QUESTION_MAX: usize = 1_024;
pub const LABEL_MAX: usize = 32;
pub const RECORD_TEXT_MAX: usize = 8_192;
pub const MODEL_MAX: usize = 64;
pub const NAME_MAX: usize = 32;
pub const TEMPLATE_BODY_MAX: usize = 4_096;
pub const LOCATOR_MAX: usize = 96;
pub const STOP_MAX: usize = 64;
pub const RESPONSE_MAX: usize = 9_216;
pub const RECEIPT_MAX: usize = 405;
pub const PROOF_MAX: usize = 32;
pub const CALLBACK_ACCOUNTS_MAX: usize = 3;
pub const COURT: u8 = 16; // seat codes 0..8 = the bench's seats, 16..24 = the Full Court's
pub const NONE: u8 = 255;
pub const PROVIDERS: usize = 8; // provider ids 1..=7 (Apostille: 1 anthropic, 2 openai, 3 google, 4 xai, 5 openrouter)
pub const ROLL_PAGE: usize = 220;
pub const ROLL_PAGES: u16 = 1_024; // 225,280 clerks per provider, one entry each for life (FF-09, FF-38)
pub const NO_POS: u32 = u32::MAX;
pub const NO_BENCH: u16 = u16::MAX;
pub const MAX_ACCOUNT_GROWTH: usize = 10_240;

// grades on seats and findings: 0 attested, then Apostille's grade + 1
pub const GRADE_ATTESTED: u8 = 0;
// standards
pub const STD_BALANCE: u8 = 0;
pub const STD_CLEAR: u8 = 1;
pub const STD_BEYOND: u8 = 2;
// bench modes
pub const MODE_SEALED: u8 = 0;
pub const MODE_SEALED_OR_ATTESTED: u8 = 1;
pub const MODE_ATTESTED: u8 = 2;
// finding status
pub const F_PENDING: u8 = 0;
pub const F_PROVISIONAL: u8 = 1;
pub const F_FINAL: u8 = 2;
pub const F_OVERTURNED: u8 = 3;
pub const F_NO_FINDING: u8 = 4;
// case status
pub const C_OPEN: u8 = 1;
pub const C_TALLIED: u8 = 2;
// review status
pub const R_OPEN: u8 = 1;
pub const R_TALLIED: u8 = 2;
// seat status
pub const S_OPEN: u8 = 0; // waiting for an answer
pub const S_SEALED: u8 = 1; // a verified sealed answer votes
pub const S_ATTESTED: u8 = 2; // two attested reveals agree: votes
pub const S_EMPTY: u8 = 3; // nobody answered in the window, or the attested seat did not agree: no vote, fee refunded
pub const S_VOID: u8 = 4; // a proven cherry-pick: no vote
pub const S_COMMITTING: u8 = 5; // attested commits in progress
// template / bench status
pub const T_DRAFTING: u8 = 0;
pub const T_PROPOSED: u8 = 1;
pub const T_ACTIVE: u8 = 2;
pub const T_RETIRED: u8 = 3;
// clerk status
pub const K_ACTIVE: u8 = 1;
pub const K_EXITING: u8 = 2;
// paused bits
pub const PAUSE_CASES: u8 = 1;
pub const PAUSE_CLERKS: u8 = 2;
pub const PAUSE_REVIEWS: u8 = 4;

/// Floors the parameters can never go below (the quick build, for the local suite only, lowers the slot floors to 2).
#[cfg(not(feature = "quick"))]
pub mod floors {
    pub const NOTICE: u64 = 216_000;
    pub const EXIT: u64 = 9_000;
    /// FF-08: a phase must outlast Apostille's batch latency (max_merge_slots 600 + margin)
    pub const DESIGNATED: u64 = 750;
    /// R2-06: two full phases fit: 2 x DESIGNATED + LATE_TAKE (R5-03: 2,664)
    pub const ANSWER: u64 = 2_664;
    pub const ANSWER_WITNESSED: u64 = 3_164;
    pub const REVEAL: u64 = 600;
    pub const ASSIGN_DELAY: u64 = 2;
    /// FF-22: a counted call starts at least TAKE_GAP slots after the clerk's take (no salt chosen from calls made before it)
    pub const TAKE_GAP: u64 = 64;
    /// FF-23: a post comes at least POST_GAP slots after its call started, and evidence must have started EVIDENCE_GAP slots
    /// before the post: nobody re-asks after the salt is public. R5-03: EVIDENCE_GAP is 128 slots, so a notary clock reading up to 20 s
    /// stale (what the gateway accepts) stays inside it down to 156 ms slots (64 covered only slots of 312 ms or more); POST_GAP is
    /// 192 so a re-ask up to 64 slots after the counted call (POST_GAP - EVIDENCE_GAP) is still provable, as before.
    pub const POST_GAP: u64 = 192;
    pub const EVIDENCE_GAP: u64 = 128;
    /// A2-01: a clerk changes its rolls at most once per CAP_GAP slots; A2-11: no take later than LATE_TAKE before the window ends
    /// (take gap + Apostille's batch merge window 600 + post gap)
    pub const CAP_GAP: u64 = 750;
    /// R2-07: take gap 64 + the model call and the notary's clock (up to 150) + batch merge 600 + post gap 192 + the post's own
    /// transactions and margin (158)
    pub const LATE_TAKE: u64 = 1_164;
    /// R4-04/R6-02: a release reveals its salt from released_slot + EVIDENCE_GAP until RELEASE_REVEAL slots later (about an hour, so an
    /// honest clerk survives a restart or an RPC outage; the bond stays locked past it by take_seat), else it is
    /// charged cheat_bps + the silent taker's price and barred (R5-02)
    pub const RELEASE_REVEAL: u64 = 9_000;
}
#[cfg(feature = "quick")]
pub mod floors {
    pub const NOTICE: u64 = 2;
    pub const EXIT: u64 = 2;
    pub const DESIGNATED: u64 = 2;
    pub const ANSWER: u64 = 2;
    pub const ANSWER_WITNESSED: u64 = 2;
    pub const REVEAL: u64 = 2;
    pub const ASSIGN_DELAY: u64 = 2;
    pub const TAKE_GAP: u64 = 2;
    pub const POST_GAP: u64 = 16;
    pub const EVIDENCE_GAP: u64 = 2;
    pub const CAP_GAP: u64 = 2;
    pub const LATE_TAKE: u64 = 24;
    pub const RELEASE_REVEAL: u64 = 16;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct Params {
    /// court fee on seat fees (launch 1,000, cap 2,000)
    pub court_fee_bps: u16,
    /// the Review Fund's share of the court fee (6,000; 5,000..=10,000), the treasury takes the rest
    pub review_fund_share_bps: u16,
    /// whole root-coin tokens a payer's token account must hold to pay no court fee (1,000,000)
    pub holder_threshold: u64,
    /// lamports per crank call, paid from the case escrow (20,000; cap 100,000)
    pub crank_fee: u64,
    /// least bond to answer sealed seats (0.1 SOL; 0.1..=100 SOL)
    pub clerk_bond_sealed: u64,
    /// least bond to answer attested seats (0.5 SOL; 0.5..=100 SOL)
    pub clerk_bond_attested: u64,
    /// the length of a designation phase (750; floor 750 = Apostille's max_merge_slots 600 + margin, FF-08; <= 9,000)
    pub designated_slots: u64,
    /// slots to reveal after the attested commits close (600; floor 600, <= 9,000)
    pub reveal_slots: u64,
    /// public notice before a template or bench is active (216,000; floor 216,000)
    pub notice_delay: u64,
    /// slots between an exit request and the bond's return (9,000; floor 9,000)
    pub exit_slots: u64,
    /// share of a cherry-picking clerk's bond slashed (5,000; 1,000..=10,000) and the prover's cap (1 SOL; <= 10 SOL)
    pub cheat_bps: u16,
    pub cheat_cap: u64,
    /// share of the bond slashed for a missed attested reveal (1,000; <= 5,000)
    pub miss_bps: u16,
    /// review stake = max(review_stake_min, case fees * review_stake_mult_bps / 10,000) (0.05 SOL; 20,000)
    pub review_stake_min: u64,
    pub review_stake_mult_bps: u32,
    /// overturn reward = min(fund * reward_bps, reward_court_mult * court fee, reward_cap) (200; 20; 1 SOL)
    pub reward_bps: u16,
    pub reward_court_mult: u16,
    pub reward_cap: u64,
    /// share of an upheld review's stake to the bench's clerks (5,000), the Review Fund takes the rest
    pub upheld_clerk_bps: u16,
    /// FF-02: the finding bond escrowed with a review window = max(finding_bond_min, seat fees * finding_bond_bps / 10,000)
    /// (0.01 SOL; 10,000), back at close unless the finding is overturned
    pub finding_bond_min: u64,
    pub finding_bond_bps: u32,
    /// answer window bounds (3,000..=216,000; floor 2,664, 3,164 for witnessed benches, FF-08/R2-06) and review window bound (<= 216,000)
    pub min_answer_slots: u64,
    pub max_answer_slots: u64,
    pub max_review_slots: u64,
}

impl Params {
    pub fn launch() -> Self {
        Params {
            court_fee_bps: 1_000,
            review_fund_share_bps: 6_000,
            holder_threshold: 1_000_000,
            crank_fee: 20_000,
            clerk_bond_sealed: LAMPORTS_PER_SOL / 10,
            clerk_bond_attested: LAMPORTS_PER_SOL / 2,
            designated_slots: 750,
            reveal_slots: 600,
            notice_delay: 216_000,
            exit_slots: 9_000,
            cheat_bps: 5_000,
            cheat_cap: LAMPORTS_PER_SOL,
            miss_bps: 1_000,
            review_stake_min: LAMPORTS_PER_SOL / 20,
            review_stake_mult_bps: 20_000,
            reward_bps: 200,
            reward_court_mult: 20,
            reward_cap: LAMPORTS_PER_SOL,
            upheld_clerk_bps: 5_000,
            finding_bond_min: LAMPORTS_PER_SOL / 100,
            finding_bond_bps: 10_000,
            min_answer_slots: 3_000,
            max_answer_slots: 216_000,
            max_review_slots: 216_000,
        }
    }

    /// The hard caps (CONTRACT §2).
    pub fn valid(&self) -> bool {
        self.court_fee_bps <= 2_000
            && (5_000..=10_000).contains(&self.review_fund_share_bps)
            && self.holder_threshold >= 1
            && self.crank_fee <= 100_000
            && (LAMPORTS_PER_SOL / 10..=100 * LAMPORTS_PER_SOL).contains(&self.clerk_bond_sealed)
            && (LAMPORTS_PER_SOL / 2..=100 * LAMPORTS_PER_SOL).contains(&self.clerk_bond_attested)
            && (floors::DESIGNATED..=9_000).contains(&self.designated_slots)
            && (floors::REVEAL..=9_000).contains(&self.reveal_slots)
            && self.notice_delay >= floors::NOTICE
            && self.notice_delay <= 2_160_000
            && self.exit_slots >= floors::EXIT
            && self.exit_slots <= 432_000
            && (1_000..=10_000).contains(&self.cheat_bps)
            && self.cheat_cap <= 10 * LAMPORTS_PER_SOL
            && self.miss_bps <= 5_000
            && (LAMPORTS_PER_SOL / 100..=10 * LAMPORTS_PER_SOL).contains(&self.review_stake_min)
            && self.review_stake_mult_bps <= 100_000
            && self.reward_bps <= 1_000
            && self.reward_court_mult <= 100
            && self.reward_cap <= 10 * LAMPORTS_PER_SOL
            && self.upheld_clerk_bps <= 10_000
            && (LAMPORTS_PER_SOL / 1_000..=10 * LAMPORTS_PER_SOL).contains(&self.finding_bond_min)
            && self.finding_bond_bps <= 100_000
            && self.min_answer_slots >= floors::ANSWER
            && self.min_answer_slots <= self.max_answer_slots
            && self.max_answer_slots <= 216_000
            && self.max_review_slots <= 216_000
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, PartialEq, Eq, Debug, InitSpace)]
pub struct Counters {
    pub cases: u64,
    pub open_cases: u64,
    pub findings: u64,
    pub no_findings: u64,
    pub seats_sealed_a: u64,
    pub seats_sealed_b: u64,
    pub seats_attested: u64,
    pub seats_void: u64,
    pub lamports_to_clerks: u64,
    pub reviews: u64,
    pub overturned: u64,
    pub cites: u64,
    pub cheats: u64,
    pub misses: u64,
    pub refunded: u64,
    pub review_fund_paid: u64,
    /// open accounts (close_config needs every one at zero)
    pub clerks: u64,
    pub templates: u64,
    pub benches: u64,
    pub rolls: u64,
    pub records: u64,
    pub finding_accounts: u64,
    pub buffers: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// where the treasury, the pools and every rent of ours go
    pub dev: Pubkey,
    pub apostille_program: Pubkey,
    /// the cluster's genesis hash (set at init_config): bound into every seat salt (FF-17)
    pub domain: [u8; 32],
    pub root_mint: Pubkey,
    pub root_decimals: u8,
    pub paused: u8,
    pub closing: bool,
    pub bump: u8,
    pub params: Params,
    pub counters: Counters,
}

#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub kind: u8,
    pub bump: u8,
    pub inflow: u64,
    pub outflow: u64,
}

#[account]
pub struct Template {
    pub hash: [u8; 32],
    pub provider: u16,
    pub endpoint: u16,
    pub model: Vec<u8>,
    pub max_tokens: u32,
    pub prefix_len: u32,
    /// prefix || suffix (the canonical request bytes around the escaped prompt)
    pub body: Vec<u8>,
    /// the structural bytes right before the model's reply text in the canonical response (e.g. `"content":[{"text":"`)
    pub locator: Vec<u8>,
    /// the bytes that must appear exactly once in a complete answer (e.g. `"stop_reason":"end_turn"`)
    pub stop_ok: Vec<u8>,
    /// the bytes that must follow the reply's closing quote (FF-12; e.g. `}` for Google: no thought part)
    pub close: Vec<u8>,
    pub status: u8,
    pub active_after_slot: u64,
    pub benches: u32,
    pub bump: u8,
}
impl Template {
    pub fn space(model: usize, body: usize, locator: usize, stop: usize, close: usize) -> usize {
        8 + 32 + 2 + 2 + 4 + model + 4 + 4 + 4 + body + 4 + locator + 4 + stop + 4 + close + 1 + 8 + 4 + 1
    }
    pub fn prefix(&self) -> &[u8] {
        &self.body[..self.prefix_len as usize]
    }
    pub fn suffix(&self) -> &[u8] {
        &self.body[self.prefix_len as usize..]
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct BenchSeat {
    pub template: Pubkey,
    pub provider: u16,
    pub weight: u16,
    pub fee: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Bench {
    pub id: u16,
    #[max_len(32)]
    pub name: Vec<u8>,
    #[max_len(9)]
    pub seats: Vec<BenchSeat>,
    /// Apostille grade floor of sealed seats (0 B, 1 A, 2 A+)
    pub min_grade: u8,
    pub mode: u8,
    pub min_seats: u8,
    pub require_witnessed: bool,
    /// the bench a review of this bench's cases goes to (NO_BENCH: no review)
    pub review_bench: u16,
    pub status: u8,
    pub active_after_slot: u64,
    pub cases: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Clerk {
    pub key: Pubkey,
    /// gets the bond and the earnings
    pub owner: Pubkey,
    pub bond: u64,
    pub unclaimed: u64,
    pub earned: u64,
    pub answered: u64,
    /// providers served: bit i = provider id i
    pub caps: u16,
    /// self-declared region (shown as such)
    pub region: u16,
    pub status: u8,
    pub exit_after_slot: u64,
    pub cheats: u32,
    pub misses: u32,
    /// its entry in each provider's roll (NO_POS until it first joins; kept for life, FF-38; on the roll now = caps bit)
    pub roll_pos: [u32; PROVIDERS],
    pub registered_slot: u64,
    /// FF-14: no exit before every counted answer's case can no longer be reviewed or proven (answer end + review window + exit)
    pub locked_until: u64,
    /// A2-01: the last set_cap per provider; a clerk changes a provider's roll at most once per CAP_GAP slots
    pub cap_slot: [u64; PROVIDERS],
    pub bump: u8,
}

/// A page of a provider's dense clerk list (`["roll", u16 provider, u16 page]`); page 0 also holds the total. Read and written in
/// place at fixed offsets (ROLL_* below) so a draw touches 32 bytes, not the page.
#[account(zero_copy)]
#[repr(C)]
pub struct RollPage {
    pub provider: u16,
    pub page: u16,
    pub len: u32,
    pub total: u32,
    pub bump: u8,
    pub _pad: [u8; 3],
    /// page 0: the slot of the last membership change (informational)
    pub changed_slot: u32,
    /// page 0 (R5-01): the head of the free list (NO_POS = empty): the entries of clerks whose Clerk account closed (exit_clerk),
    /// taken by the next first join before the roll grows
    pub free: u32,
    /// entries never move (FF-36); a leave keeps the key (left != 0); a free entry (R5-01) holds [next free u32 LE ‖ 28 zero bytes]
    pub keys: [[u8; 32]; ROLL_PAGE],
    /// the slot each entry was created (appended; never changes): a draw for slot T counts the entries created before T
    pub created: [u32; ROLL_PAGE],
    /// the slot its clerk last joined (FF-38: one entry per clerk for life; a rejoin reuses it)
    pub joined: [u32; ROLL_PAGE],
    /// the slot its clerk left (0 = on the roll now)
    pub left: [u32; ROLL_PAGE],
}
pub const ROLL_PROVIDER_AT: usize = 8;
pub const ROLL_PAGE_AT: usize = 10;
pub const ROLL_LEN_AT: usize = 12;
pub const ROLL_TOTAL_AT: usize = 16;
pub const ROLL_BUMP_AT: usize = 20;
pub const ROLL_CHANGED_AT: usize = 24;
pub const ROLL_FREE_AT: usize = 28;
pub const ROLL_KEYS_AT: usize = 32;
pub const ROLL_CREATED_AT: usize = 32 + 32 * ROLL_PAGE;
pub const ROLL_JOINED_AT: usize = 32 + 36 * ROLL_PAGE;
pub const ROLL_LEFT_AT: usize = 32 + 40 * ROLL_PAGE;
pub const ROLL_SPACE: usize = 8 + 32 + 44 * ROLL_PAGE;
/// a draw tries at most DRAW_TRIES positions for an entry that was on the roll at its slot (a roll with 80% departed entries misses
/// all of them with probability 0.8^32 < 0.1%)
pub const DRAW_TRIES: u8 = 32;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct Seat {
    pub template: Pubkey,
    pub provider: u16,
    pub weight: u16,
    pub fee: u64,
    /// phase-0 clerks drawn by `assign` (for the docket): [0] sealed / first attested, [1] second attested; [2] the third after a split
    pub drawn: [Pubkey; 3],
    pub status: u8,
    /// the clerk holding the seat (the latest take_seat) and the salt of the counted answer (stored at the post, for hunters)
    pub taker: Pubkey,
    pub taken_slot: u64,
    pub salt: [u8; 32],
    /// the clerk whose answer counts (sealed), or the first agreeing revealer (attested)
    pub clerk: Pubkey,
    pub option: u8,
    pub grade: u8,
    pub notary: Pubkey,
    pub batch_seq: u64,
    pub leaf_index: u32,
    pub before_slot: u64,
    pub leaf: [u8; 32],
    pub request_commit: [u8; 32],
    pub response_commit: [u8; 32],
    pub reasons_hash: [u8; 32],
    pub posted_slot: u64,
    /// attested: commits in commit order, their clerks, reveals (NONE = not revealed) and revealed reasons hashes
    pub commits: [[u8; 32]; 3],
    pub committers: [Pubkey; 3],
    pub reveals: [u8; 3],
    pub reveal_reasons: [[u8; 32]; 3],
    pub n_commits: u8,
    /// 2 for the first round, 3 after a split drew a third clerk
    pub needed: u8,
    /// the attested window of this seat: commits until commit_end_slot, reveals until commit_end_slot + reveal_slots
    pub commit_end_slot: u64,
    /// when the designated clerk(s) of this phase were fixed (the phase runs designated_slots from here)
    pub drawn_slot: u64,
    /// the phase number (0 at assign, +1 per redesignate); sealed k = phase mod 64, attested pair 64 + 2(phase mod 32), third 192 + phase
    pub phase: u16,
}
impl Seat {
    pub fn new(template: Pubkey, provider: u16, weight: u16, fee: u64) -> Self {
        Seat {
            template,
            provider,
            weight,
            fee,
            drawn: [Pubkey::default(); 3],
            status: S_OPEN,
            taker: Pubkey::default(),
            taken_slot: 0,
            salt: [0; 32],
            clerk: Pubkey::default(),
            option: NONE,
            grade: 0,
            notary: Pubkey::default(),
            batch_seq: 0,
            leaf_index: 0,
            before_slot: 0,
            leaf: [0; 32],
            request_commit: [0; 32],
            response_commit: [0; 32],
            reasons_hash: [0; 32],
            posted_slot: 0,
            commits: [[0; 32]; 3],
            committers: [Pubkey::default(); 3],
            reveals: [NONE; 3],
            reveal_reasons: [[0; 32]; 3],
            n_commits: 0,
            needed: 2,
            commit_end_slot: 0,
            drawn_slot: 0,
            phase: 0,
        }
    }
    pub fn votes(&self) -> bool {
        self.status == S_SEALED || self.status == S_ATTESTED
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug, InitSpace)]
pub struct CallbackSpec {
    pub program: Pubkey,
    #[max_len(3)]
    pub accounts: Vec<Pubkey>,
    /// bit i: accounts[i] is writable
    pub writable: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Case {
    pub asker: Pubkey,
    pub payer: Pubkey,
    pub nonce: u64,
    pub record: Pubkey,
    pub record_hash: [u8; 32],
    pub bench: u16,
    pub standard: u8,
    pub mode: u8,
    pub n_options: u8,
    pub min_seats: u8,
    pub min_grade: u8,
    pub require_witnessed: bool,
    pub review_bench: u16,
    pub ask_slot: u64,
    pub assigned_slot: u64,
    pub answer_end_slot: u64,
    pub review_slots: u64,
    /// A2-12: the parameters a case lives by, fixed at ask
    pub crank_fee: u64,
    pub designated_slots: u64,
    pub reveal_slots: u64,
    pub seat_fees: u64,
    pub court_fee: u64,
    /// this case's own inflow to the Review Fund (the most the fund ever pays out for it, FF-02)
    pub to_fund: u64,
    /// FF-02: escrowed with a review window, back at close unless overturned
    pub finding_bond: u64,
    pub exempt: bool,
    /// the draw seed (SlotHashes of ask_slot + 2, FF-06), set by `assign`
    pub seed: [u8; 32],
    /// the newest SlotHashes entry at ask: the late fallback seed is sha256("FOF-SEED-LATE" ‖ seed0 ‖ case) (FF-25)
    pub seed0: [u8; 32],
    /// lamports above rent this case holds for seats, cranks and refunds
    pub escrow: u64,
    pub status: u8,
    pub callback: Option<CallbackSpec>,
    pub callback_done: bool,
    pub review: Pubkey,
    #[max_len(9)]
    pub seats: Vec<Seat>,
    pub bump: u8,
}
impl Case {
    pub fn space(seats: usize) -> usize {
        8 + Case::INIT_SPACE - 9 * Seat::INIT_SPACE + seats * Seat::INIT_SPACE
    }
}

#[account]
#[derive(InitSpace)]
pub struct Review {
    pub case: Pubkey,
    pub reviewer: Pubkey,
    pub bench: u16,
    pub stake: u64,
    pub court_fees: u64,
    /// lamports above rent held for the court's seats, cranks and the stake
    pub escrow: u64,
    pub request_slot: u64,
    pub assigned_slot: u64,
    pub answer_end_slot: u64,
    pub seed: [u8; 32],
    pub seed0: [u8; 32],
    pub mode: u8,
    pub min_seats: u8,
    pub min_grade: u8,
    pub require_witnessed: bool,
    pub status: u8,
    pub option: u8,
    pub overturned: bool,
    #[max_len(9)]
    pub seats: Vec<Seat>,
    pub bump: u8,
}
impl Review {
    pub fn space(seats: usize) -> usize {
        8 + Review::INIT_SPACE - 9 * Seat::INIT_SPACE + seats * Seat::INIT_SPACE
    }
}

/// What programs read (`["finding", case]`): small and fixed.
#[account]
#[derive(InitSpace)]
pub struct Finding {
    pub version: u8,
    pub case: Pubkey,
    pub asker: Pubkey,
    /// the option index (0 = A ..), NONE when no finding
    pub option: u8,
    pub standard: u8,
    /// F_PENDING until tally, then provisional / final / overturned / no_finding; a provisional (or no_finding) finding with no
    /// review pending is final once the slot reaches final_after_slot (`finding_of` and the crate's `is_final` say so)
    pub status: u8,
    pub votes: [u32; MAX_OPTIONS],
    pub seated_weight: u32,
    pub answered: u8,
    pub seats: u8,
    /// the lowest grade among the voting seats (0 attested, 1 sealed B, 2 sealed A, 3 sealed A+; NONE when none voted)
    pub grade: u8,
    pub bench: u16,
    pub provisional_slot: u64,
    pub final_after_slot: u64,
    pub review_pending: bool,
    /// the bench's option before an overturn (NONE otherwise)
    pub original_option: u8,
    pub payer: Pubkey,
    pub bump: u8,
}

/// `finding_of` return data (borsh).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug)]
pub struct FindingView {
    pub version: u8,
    pub case: Pubkey,
    pub option: u8,
    pub status: u8,
    pub is_final: bool,
    pub standard: u8,
    pub grade: u8,
    pub votes: [u32; MAX_OPTIONS],
    pub answered: u8,
    pub seats: u8,
    pub final_after_slot: u64,
}

impl Finding {
    pub fn is_final(&self, slot: u64) -> bool {
        match self.status {
            F_FINAL | F_OVERTURNED => true,
            F_PROVISIONAL | F_NO_FINDING => !self.review_pending && slot >= self.final_after_slot,
            _ => false,
        }
    }
}

/// A clerk's one salt commitment for one seat (`["take", case, u8 seat_code, clerk]`), made before it calls the model (FF-01).
#[account]
#[derive(InitSpace)]
pub struct Take {
    pub case: Pubkey,
    pub seat: u8,
    pub clerk: Pubkey,
    pub salt_hash: [u8; 32],
    pub slot: u64,
    /// R2-02/R3-01/R4-04: released by release_seat (step 1): this Take can no longer post; its salt is revealed by reveal_release
    /// (step 2, from released_slot + EVIDENCE_GAP), and then any readable sealed answer under it whose call started at or before the
    /// release is a provable dropped answer (prove_released)
    pub released: bool,
    pub released_slot: u64,
    /// the revealed salt (zero until reveal_release)
    pub salt: [u8; 32],
    pub proven: bool,
    pub revealed: bool,
    /// R4-04/R5-02: the reveal never came: charged by charge_release (cheat_bps + the silent taker's price, barred)
    pub charged: bool,
    pub bump: u8,
}

/* Record account (`["record", asker, u64 nonce]`), hand layout v2 (FZ-16: the prompt is prepared in chunks before `ask`):
   magic "FOFREC02" 8 · asker 32 @8 · payer 32 @40 · nonce u64 @72 · state u8 @80 (0 writing, 1 locked by ask) · bump u8 @81 ·
   prep u8 @82 (0 not started, 1 preparing, 2 ready) · pad 1 · raw_len u32 @84 · prompt_len u32 @88 · case 32 @92 (set by the first
   prepare_record) · record_hash 32 @124 (set by the last) · cursor u32 @156 (record-text bytes escaped so far) · out u32 @160 (escaped
   prompt bytes written so far) · lt u8 @164 · gt u8 @165 (runs of '<' / '>' at the cursor) · pad 2 · = 168 bytes (REC_HEAD), then the
   Record bytes v1 (raw_len), then the escaped prompt (prompt_len). */
pub const REC_MAGIC: &[u8; 8] = b"FOFREC02";
pub const REC_ASKER: usize = 8;
pub const REC_PAYER: usize = 40;
pub const REC_NONCE: usize = 72;
pub const REC_STATE: usize = 80;
pub const REC_BUMP: usize = 81;
pub const REC_PREP: usize = 82;
pub const REC_RAW_LEN: usize = 84;
pub const REC_PROMPT_LEN: usize = 88;
pub const REC_CASE: usize = 92;
pub const REC_HASH: usize = 124;
pub const REC_CURSOR: usize = 156;
pub const REC_OUT: usize = 160;
pub const REC_LT: usize = 164;
pub const REC_GT: usize = 165;
pub const REC_HEAD: usize = 168;
pub const PREP_NONE: u8 = 0;
pub const PREP_GOING: u8 = 1;
pub const PREP_READY: u8 = 2;
pub const RAW_MAX: usize = 1 + 2 + QUESTION_MAX + 1 + MAX_OPTIONS * (1 + LABEL_MAX) + 2 + RECORD_TEXT_MAX;
pub const PROMPT_MAX: usize = 2 * (RAW_MAX + 1024);

/* Answer buffer (`["answer", case, u8 seat_code, owner]`), hand layout:
   magic "FOFANS01" 8 · owner 32 · case 32 · seat u8 · bump u8 · pad 2 · len u32 (the declared payload length) · = 80 bytes (ANS_HEAD),
   then the payload: u16 receipt_len ‖ receipt ‖ u8 proof_n ‖ proof_n × 32 ‖ u8 has_epoch ‖ [u32 batch_size ‖ u64 posted_slot ‖
   u8 cosigns ‖ signers_hash 32 ‖ u8 path_n ‖ path_n × 32] ‖ u32 resp_len ‖ resp (resp_len may be 0 in a cherry-pick proof) */
pub const ANS_MAGIC: &[u8; 8] = b"FOFANS01";
pub const ANS_OWNER: usize = 8;
pub const ANS_CASE: usize = 40;
pub const ANS_SEAT: usize = 72;
pub const ANS_BUMP: usize = 73;
pub const ANS_LEN: usize = 76;
pub const ANS_HEAD: usize = 80;
pub const ANS_PAYLOAD_MAX: usize = 2 + RECEIPT_MAX + 1 + PROOF_MAX * 32 + 1 + 4 + 8 + 1 + 32 + 1 + PROOF_MAX * 32 + 4 + RESPONSE_MAX;
