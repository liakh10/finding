//! `finding-cpi`: what a Solana program needs to rely on Finding of Fact (CONTRACT §10).
//!
//! * [`read_finding`] checks a `Finding` account the caller passes in: owned by the finding program, the `Finding` discriminator,
//!   the PDA `["finding", case]` of the case you asked, the exact size, then decodes it. Account substitution fails here.
//! * [`Finding::is_final`] / [`require_final`]: a provisional finding (or "no finding") with no review pending becomes final once the
//!   slot reaches `final_after_slot`; programs that move value should act on final findings only.
//! * [`Policy`]: by default only findings whose seats are all sealed pass. Attested seats are votes under a bond with no proof that a
//!   model was called (FF-10); accept them only on purpose (`Policy::ALLOW_ATTESTED`).
//! * Instruction builders for `ask`, `cite` and `finding_of` follow the program's committed IDL (see `ix`).
//!
//! A finding is what the named models answered on the stated record under the stated standard. It is never a statement of truth.
//! No Anchor dependency: the types are `solana-account-info` / `solana-pubkey`, the same ones Anchor 1.x re-exports.

#![no_std]
extern crate alloc;

use solana_account_info::AccountInfo;
use solana_program_error::ProgramError;
pub use solana_pubkey::Pubkey;

pub mod ix;

/// The finding program (CONTRACT §1).
pub const ID: Pubkey = solana_pubkey::pubkey!("spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p");
pub const FINDING_SEED: &[u8] = b"finding";
pub const CASE_SEED: &[u8] = b"case";
/// sha256("account:Finding")[0..8]
pub const FINDING_DISCRIMINATOR: [u8; 8] = [207, 23, 56, 14, 197, 170, 203, 34];
/// 8 discriminator + 152 bytes of fields
pub const FINDING_LEN: usize = 160;
pub const MAX_OPTIONS: usize = 6;
/// option index meaning "no option" (no finding)
pub const NONE: u8 = 255;

/// Finding status codes.
pub mod status {
    pub const PENDING: u8 = 0;
    pub const PROVISIONAL: u8 = 1;
    pub const FINAL: u8 = 2;
    pub const OVERTURNED: u8 = 3;
    pub const NO_FINDING: u8 = 4;
}
/// Grade codes: 0 attested, then Apostille's grade + 1.
pub mod grade {
    pub const ATTESTED: u8 = 0;
    pub const SEALED_B: u8 = 1;
    pub const SEALED_A: u8 = 2;
    pub const SEALED_A_PLUS: u8 = 3;
}
/// Standards of proof.
pub mod standard {
    pub const BALANCE: u8 = 0;
    pub const CLEAR: u8 = 1;
    pub const BEYOND: u8 = 2;
}

/// The decoded `Finding` account (program `state.rs`, version 1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Finding {
    pub version: u8,
    pub case: Pubkey,
    pub asker: Pubkey,
    /// option index (0 = A), [`NONE`] when there is no finding
    pub option: u8,
    pub standard: u8,
    pub status: u8,
    pub votes: [u32; MAX_OPTIONS],
    pub seated_weight: u32,
    pub answered: u8,
    pub seats: u8,
    /// lowest grade among the voting seats ([`grade`]), [`NONE`] when none voted
    pub grade: u8,
    pub bench: u16,
    pub provisional_slot: u64,
    pub final_after_slot: u64,
    pub review_pending: bool,
    /// the bench's option before an overturn ([`NONE`] otherwise)
    pub original_option: u8,
    pub payer: Pubkey,
    pub bump: u8,
}

/// Why a finding cannot be relied on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FindingError {
    /// the account is not owned by the finding program
    WrongOwner,
    /// wrong size or wrong discriminator: not a Finding account
    NotAFinding,
    /// the account is not the PDA ["finding", case] of the case you asked (or its stored case differs)
    WrongCase,
    /// an unknown layout version
    UnknownVersion,
    /// the case has no finding yet (still open)
    Pending,
    /// the finding exists but is not final at this slot (review window open or a review pending)
    NotFinal,
    /// final, but the bench reached no finding
    NoFinding,
    /// final, but its lowest seat grade is below what the caller requires
    GradeTooLow,
    /// final, but at least one seat is attested (votes under a bond, no proof of a model call: FF-10) and the policy does not allow it
    Attested,
}

/// What a consumer accepts (FF-10). The default accepts only sealed seats (grade >= sealed B); attested seats are votes under a bond
/// with no proof that a model was called, so a program must opt in to them explicitly.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy {
    /// the least grade among the voting seats (see [`grade`])
    pub min_grade: u8,
    /// accept findings with attested seats (grade 0)
    pub allow_attested: bool,
}

impl Policy {
    /// sealed seats only, any sealed grade
    pub const SEALED: Policy = Policy { min_grade: grade::SEALED_B, allow_attested: false };
    /// sealed Grade A (measured enclave) or better only
    pub const SEALED_A: Policy = Policy { min_grade: grade::SEALED_A, allow_attested: false };
    /// explicitly accepts attested seats (votes under a bond, no proof of a model call)
    pub const ALLOW_ATTESTED: Policy = Policy { min_grade: grade::ATTESTED, allow_attested: true };
}

impl Default for Policy {
    fn default() -> Self {
        Policy::SEALED
    }
}

impl From<FindingError> for ProgramError {
    fn from(e: FindingError) -> Self {
        // custom codes 0x4646_00xx ("FF")
        ProgramError::Custom(0x4646_0000 + e as u32)
    }
}

fn pk(d: &[u8], at: usize) -> Pubkey {
    let mut a = [0u8; 32];
    a.copy_from_slice(&d[at..at + 32]);
    Pubkey::new_from_array(a)
}
fn u32le(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}
fn u64le(d: &[u8], at: usize) -> u64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    u64::from_le_bytes(a)
}

impl Finding {
    /// Decode the account data (discriminator and length checked; owner and PDA are checked by [`read_finding`]).
    pub fn decode(data: &[u8]) -> Result<Finding, FindingError> {
        if data.len() != FINDING_LEN || data[..8] != FINDING_DISCRIMINATOR {
            return Err(FindingError::NotAFinding);
        }
        let d = &data[8..];
        if d[0] != 1 {
            return Err(FindingError::UnknownVersion);
        }
        let mut votes = [0u32; MAX_OPTIONS];
        for (i, v) in votes.iter_mut().enumerate() {
            *v = u32le(d, 68 + 4 * i);
        }
        Ok(Finding {
            version: d[0],
            case: pk(d, 1),
            asker: pk(d, 33),
            option: d[65],
            standard: d[66],
            status: d[67],
            votes,
            seated_weight: u32le(d, 92),
            answered: d[96],
            seats: d[97],
            grade: d[98],
            bench: u16::from_le_bytes([d[99], d[100]]),
            provisional_slot: u64le(d, 101),
            final_after_slot: u64le(d, 109),
            review_pending: d[117] != 0,
            original_option: d[118],
            payer: pk(d, 119),
            bump: d[151],
        })
    }

    /// Final at `slot`: final or overturned; or provisional / no finding with no review pending once `slot >= final_after_slot`.
    pub fn is_final(&self, slot: u64) -> bool {
        match self.status {
            status::FINAL | status::OVERTURNED => true,
            status::PROVISIONAL | status::NO_FINDING => !self.review_pending && slot >= self.final_after_slot,
            _ => false,
        }
    }

    /// The option the bench found (`Some(0)` = A), or `None` for no finding / still open.
    pub fn found(&self) -> Option<u8> {
        if self.status == status::PENDING || self.status == status::NO_FINDING || self.option == NONE {
            None
        } else {
            Some(self.option)
        }
    }

    /// `b'A'..=b'F'` for display, `b'-'` for none.
    pub fn letter(&self) -> u8 {
        self.found().map(|o| b'A' + o).unwrap_or(b'-')
    }
}

/// The Finding PDA of a case: `["finding", case]` under the finding program.
pub fn finding_address(case: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[FINDING_SEED, case.as_ref()], &ID)
}

/// The finding program's callback authority for one case (A2-09): `["callback", case]`. A consumer's `on_finding` checks that its
/// signer is exactly this address for the case it expects.
pub fn callback_authority(case: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"callback", case.as_ref()], &ID).0
}

/// The Case PDA: `["case", asker, u64 nonce]`.
pub fn case_address(asker: &Pubkey, nonce: u64) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[CASE_SEED, asker.as_ref(), &nonce.to_le_bytes()], &ID)
}

/// Read and check a Finding account for the case you asked (owner, discriminator, size, PDA with its stored bump, stored case).
pub fn read_finding(account: &AccountInfo, expected_case: &Pubkey) -> Result<Finding, FindingError> {
    read_finding_of(account, expected_case, &ID)
}

/// As [`read_finding`] for a finding program deployed at another id (a local validator, a test build).
pub fn read_finding_of(account: &AccountInfo, expected_case: &Pubkey, program_id: &Pubkey) -> Result<Finding, FindingError> {
    if account.owner != program_id {
        return Err(FindingError::WrongOwner);
    }
    let data = account.try_borrow_data().map_err(|_| FindingError::NotAFinding)?;
    let f = Finding::decode(&data)?;
    if f.case != *expected_case {
        return Err(FindingError::WrongCase);
    }
    let pda = Pubkey::create_program_address(&[FINDING_SEED, expected_case.as_ref(), &[f.bump]], program_id).map_err(|_| FindingError::WrongCase)?;
    if pda != *account.key {
        return Err(FindingError::WrongCase);
    }
    Ok(f)
}

/// The one call most programs need: the option of a FINAL finding of this case that meets the policy, or an error to return.
/// Pass the current slot (`Clock::get()?.slot`) and a [`Policy`] (`Policy::default()` = sealed seats only).
pub fn require_final(account: &AccountInfo, expected_case: &Pubkey, slot: u64, policy: Policy) -> Result<u8, FindingError> {
    require_final_of(account, expected_case, slot, policy, &ID)
}

pub fn require_final_of(account: &AccountInfo, expected_case: &Pubkey, slot: u64, policy: Policy, program_id: &Pubkey) -> Result<u8, FindingError> {
    let f = read_finding_of(account, expected_case, program_id)?;
    if f.status == status::PENDING {
        return Err(FindingError::Pending);
    }
    if !f.is_final(slot) {
        return Err(FindingError::NotFinal);
    }
    let o = f.found().ok_or(FindingError::NoFinding)?;
    if f.grade == grade::ATTESTED && !policy.allow_attested {
        return Err(FindingError::Attested);
    }
    if f.grade == NONE || f.grade < policy.min_grade {
        return Err(FindingError::GradeTooLow);
    }
    Ok(o)
}

/// `finding_of` return data (borsh, 72 bytes).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

impl FindingView {
    pub const LEN: usize = 72;
    pub fn decode(d: &[u8]) -> Option<FindingView> {
        if d.len() != Self::LEN || d[0] != 1 {
            return None;
        }
        let mut votes = [0u32; MAX_OPTIONS];
        for (i, v) in votes.iter_mut().enumerate() {
            *v = u32le(d, 38 + 4 * i);
        }
        Some(FindingView { version: d[0], case: pk(d, 1), option: d[33], status: d[34], is_final: d[35] != 0, standard: d[36], grade: d[37], votes, answered: d[62], seats: d[63], final_after_slot: u64le(d, 64) })
    }
}

/// CPI helpers (on chain only). Account infos must include the finding program's account.
pub mod invoke {
    use super::*;
    use solana_cpi::{get_return_data, invoke as inv, invoke_signed};

    /// Cite a finding by CPI: the finding program records "program P relied on finding F". Pass the Config, the Finding, the
    /// instructions sysvar and the finding program.
    pub fn cite<'a>(config: &AccountInfo<'a>, finding: &AccountInfo<'a>, instructions: &AccountInfo<'a>, finding_program: &AccountInfo<'a>) -> Result<(), ProgramError> {
        inv(&crate::ix::cite(finding.key), &[config.clone(), finding.clone(), instructions.clone(), finding_program.clone()])
    }

    /// `finding_of` by CPI, returning the decoded view (return data checked to come from the finding program).
    pub fn finding_of<'a>(finding: &AccountInfo<'a>, finding_program: &AccountInfo<'a>) -> Result<FindingView, ProgramError> {
        inv(&crate::ix::finding_of(finding.key), &[finding.clone(), finding_program.clone()])?;
        let (pid, data) = get_return_data().ok_or(ProgramError::InvalidAccountData)?;
        if pid != ID {
            return Err(ProgramError::IncorrectProgramId);
        }
        FindingView::decode(&data).ok_or(ProgramError::InvalidAccountData)
    }

    /// Any finding instruction signed by the asking program's PDA (`ask`, `create_record`, `write_record` as a program asker).
    pub fn signed(ix: &solana_instruction::Instruction, infos: &[AccountInfo], seeds: &[&[&[u8]]]) -> Result<(), ProgramError> {
        invoke_signed(ix, infos, seeds)
    }
}

#[cfg(test)]
mod tests;
