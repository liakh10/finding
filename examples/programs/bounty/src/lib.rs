//! Example (native, no Anchor): a bounty that pays on a final finding.
//!
//! The creator escrows lamports for a hunter against a case already stated to the bench (e.g. "Was milestone 2 delivered as the
//! record describes?") and names the option that pays. `settle` reads the case's Finding with `finding_cpi::require_final`
//! (owner, discriminator, PDA of this case, final at this slot), cites it by CPI, then pays the hunter on the paying option or
//! returns the escrow to the creator on any other final outcome, including "no finding". A provisional finding moves nothing.
//!
//! Instructions (first byte):
//!   0 open   [creator (s, w), bounty PDA ["bounty", creator, id] (w), system program]
//!            data: id u64 · case [32] · hunter [32] · pay_option u8 · lamports u64 · min_grade u8 · allow_attested u8
//!            (allow_attested = 1 accepts attested seats: votes under a bond with no proof of a model call, FF-10; 0 = sealed only)
//!   1 settle [bounty (w), finding, hunter (w), creator (w), finding config (w), instructions sysvar, finding program]

use finding_cpi::{invoke, require_final, FindingError, Policy};
use solana_account_info::{next_account_info, AccountInfo};
use solana_msg::msg;
use solana_program_error::{ProgramError, ProgramResult};
use solana_pubkey::Pubkey;
use solana_sysvar::{clock::Clock, rent::Rent, Sysvar};

solana_pubkey::declare_id!("CBbAExd8rQyFahr3TtU8TkKD46bbjwsoMGUZoAEPs5NC");

#[cfg(not(feature = "no-entrypoint"))]
solana_program_entrypoint::entrypoint!(process);

pub const SEED: &[u8] = b"bounty";
/// creator 32 · hunter 32 · case 32 · id 8 · lamports 8 · pay_option 1 · min_grade 1 · bump 1 · settled 1 · allow_attested 1
pub const LEN: usize = 117;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.first() {
        Some(0) => open(program_id, accounts, &data[1..]),
        Some(1) => settle(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn key_at(d: &[u8], at: usize) -> Pubkey {
    Pubkey::new_from_array(d[at..at + 32].try_into().unwrap())
}
fn u64_at(d: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(d[at..at + 8].try_into().unwrap())
}

fn open(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let creator = next_account_info(it)?;
    let bounty = next_account_info(it)?;
    let system = next_account_info(it)?;
    if !creator.is_signer || d.len() != 8 + 32 + 32 + 1 + 8 + 1 + 1 {
        return Err(ProgramError::InvalidArgument);
    }
    let id = u64_at(d, 0);
    let case = key_at(d, 8);
    let hunter = key_at(d, 40);
    let pay_option = d[72];
    let lamports = u64_at(d, 73);
    let min_grade = d[81];
    let allow_attested = d[82] == 1;
    if pay_option >= 6 || lamports == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    let (pda, bump) = Pubkey::find_program_address(&[SEED, creator.key.as_ref(), &id.to_le_bytes()], program_id);
    if pda != *bounty.key {
        return Err(ProgramError::InvalidSeeds);
    }
    let rent = Rent::get()?.minimum_balance(LEN);
    let ix = solana_system_interface::instruction::create_account(creator.key, bounty.key, rent + lamports, LEN as u64, program_id);
    solana_cpi::invoke_signed(&ix, &[creator.clone(), bounty.clone(), system.clone()], &[&[SEED, creator.key.as_ref(), &id.to_le_bytes(), &[bump]]])?;
    let mut b = bounty.try_borrow_mut_data()?;
    b[0..32].copy_from_slice(creator.key.as_ref());
    b[32..64].copy_from_slice(hunter.as_ref());
    b[64..96].copy_from_slice(case.as_ref());
    b[96..104].copy_from_slice(&id.to_le_bytes());
    b[104..112].copy_from_slice(&lamports.to_le_bytes());
    b[112] = pay_option;
    b[113] = min_grade;
    b[114] = bump;
    b[115] = 0;
    b[116] = allow_attested as u8;
    msg!("bounty {} open on case {}: option {} pays {} lamports", id, case, pay_option, lamports);
    Ok(())
}

fn settle(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let bounty = next_account_info(it)?;
    let finding = next_account_info(it)?;
    let hunter = next_account_info(it)?;
    let creator = next_account_info(it)?;
    let config = next_account_info(it)?;
    let instructions = next_account_info(it)?;
    let finding_program = next_account_info(it)?;
    if bounty.owner != program_id || bounty.data_len() != LEN {
        return Err(ProgramError::InvalidAccountData);
    }
    let (case, pay_option, policy, lamports, settled) = {
        let b = bounty.try_borrow_data()?;
        if key_at(&b, 0) != *creator.key || key_at(&b, 32) != *hunter.key {
            return Err(ProgramError::InvalidArgument);
        }
        (key_at(&b, 64), b[112], Policy { min_grade: b[113], allow_attested: b[116] == 1 }, u64_at(&b, 104), b[115])
    };
    if settled != 0 {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let slot = Clock::get()?.slot;
    let to = match require_final(finding, &case, slot, policy) {
        Ok(option) if option == pay_option => hunter,
        Ok(_) | Err(FindingError::NoFinding) => creator,
        Err(e) => {
            msg!("bounty: the finding cannot be acted on yet ({:?})", e);
            return Err(e.into());
        }
    };
    invoke::cite(config, finding, instructions, finding_program)?;
    // pay the escrow, then close the bounty to the creator
    **bounty.try_borrow_mut_lamports()? -= lamports;
    **to.try_borrow_mut_lamports()? += lamports;
    let rest = bounty.lamports();
    **bounty.try_borrow_mut_lamports()? = 0;
    **creator.try_borrow_mut_lamports()? += rest;
    bounty.try_borrow_mut_data()?.fill(0);
    msg!("bounty settled: {} lamports to {}", lamports, if to.key == hunter.key { "the hunter" } else { "the creator" });
    Ok(())
}
