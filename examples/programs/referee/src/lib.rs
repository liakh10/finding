//! Example (native, no Anchor): a game referee. Two players put in equal entries for a match whose result is a case stated to the
//! bench (options: "A. Player one", "B. Player two", "C. Draw or undeterminable"). `settle` asks the finding program itself through
//! the `finding_of` CPI (return data checked to come from the finding program, effective finality at this slot), cites the finding,
//! and sends the prize to the found winner; a draw, any other option or no finding returns both entries.
//!
//! Instructions (first byte):
//!   0 open   [player one (s, w), match PDA ["match", player one, id] (w), system program]  data: id u64 · case [32] · player two [32] · entry u64 · allow_attested u8
//!            (1 accepts attested seats: votes under a bond with no proof of a model call, FF-10; 0 = sealed seats only)
//!   1 join   [player two (s, w), match (w), system program]
//!   2 settle [match (w), finding, player one (w), player two (w), finding config (w), instructions sysvar, finding program]

use finding_cpi::invoke;
use solana_account_info::{next_account_info, AccountInfo};
use solana_msg::msg;
use solana_program_error::{ProgramError, ProgramResult};
use solana_pubkey::Pubkey;
use solana_sysvar::{rent::Rent, Sysvar};

solana_pubkey::declare_id!("3nNnDW7dFnZ4ZgjEPPS3vXiDA3qGpC33VK7WpQi5MgqV");

#[cfg(not(feature = "no-entrypoint"))]
solana_program_entrypoint::entrypoint!(process);

pub const SEED: &[u8] = b"match";
/// one 32 · two 32 · case 32 · id 8 · entry 8 · joined 1 · bump 1 · settled 1 · allow_attested 1
pub const LEN: usize = 116;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.first() {
        Some(0) => open(program_id, accounts, &data[1..]),
        Some(1) => join(program_id, accounts),
        Some(2) => settle(program_id, accounts),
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
    let one = next_account_info(it)?;
    let m = next_account_info(it)?;
    let system = next_account_info(it)?;
    if !one.is_signer || d.len() != 8 + 32 + 32 + 8 + 1 {
        return Err(ProgramError::InvalidArgument);
    }
    let id = u64_at(d, 0);
    let entry = u64_at(d, 72);
    let (pda, bump) = Pubkey::find_program_address(&[SEED, one.key.as_ref(), &id.to_le_bytes()], program_id);
    if pda != *m.key || entry == 0 {
        return Err(ProgramError::InvalidSeeds);
    }
    let rent = Rent::get()?.minimum_balance(LEN);
    let ix = solana_system_interface::instruction::create_account(one.key, m.key, rent + entry, LEN as u64, program_id);
    solana_cpi::invoke_signed(&ix, &[one.clone(), m.clone(), system.clone()], &[&[SEED, one.key.as_ref(), &id.to_le_bytes(), &[bump]]])?;
    let mut b = m.try_borrow_mut_data()?;
    b[0..32].copy_from_slice(one.key.as_ref());
    b[32..64].copy_from_slice(&d[40..72]);
    b[64..96].copy_from_slice(&d[8..40]);
    b[96..104].copy_from_slice(&id.to_le_bytes());
    b[104..112].copy_from_slice(&entry.to_le_bytes());
    b[112] = 0;
    b[113] = bump;
    b[114] = 0;
    b[115] = d[80];
    Ok(())
}

fn join(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let two = next_account_info(it)?;
    let m = next_account_info(it)?;
    let system = next_account_info(it)?;
    if m.owner != program_id || m.data_len() != LEN || !two.is_signer {
        return Err(ProgramError::InvalidAccountData);
    }
    let entry = {
        let b = m.try_borrow_data()?;
        if key_at(&b, 32) != *two.key || b[112] != 0 {
            return Err(ProgramError::InvalidArgument);
        }
        u64_at(&b, 104)
    };
    solana_cpi::invoke(&solana_system_interface::instruction::transfer(two.key, m.key, entry), &[two.clone(), m.clone(), system.clone()])?;
    m.try_borrow_mut_data()?[112] = 1;
    Ok(())
}

fn settle(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let m = next_account_info(it)?;
    let finding = next_account_info(it)?;
    let one = next_account_info(it)?;
    let two = next_account_info(it)?;
    let config = next_account_info(it)?;
    let instructions = next_account_info(it)?;
    let finding_program = next_account_info(it)?;
    if m.owner != program_id || m.data_len() != LEN || *finding_program.key != finding_cpi::ID {
        return Err(ProgramError::InvalidAccountData);
    }
    let (case, entry, joined, settled, allow_attested) = {
        let b = m.try_borrow_data()?;
        if key_at(&b, 0) != *one.key || key_at(&b, 32) != *two.key {
            return Err(ProgramError::InvalidArgument);
        }
        (key_at(&b, 64), u64_at(&b, 104), b[112], b[114], b[115] == 1)
    };
    if settled != 0 || joined == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    // the finding program's own view: the PDA of this case, final at this slot
    if *finding.key != finding_cpi::finding_address(&case).0 {
        return Err(finding_cpi::FindingError::WrongCase.into());
    }
    let v = invoke::finding_of(finding, finding_program)?;
    if v.case != case {
        return Err(finding_cpi::FindingError::WrongCase.into());
    }
    if !v.is_final {
        msg!("referee: the finding is not final yet");
        return Err(finding_cpi::FindingError::NotFinal.into());
    }
    if v.grade == finding_cpi::grade::ATTESTED && !allow_attested {
        msg!("referee: attested seats are not accepted by this match");
        return Err(finding_cpi::FindingError::Attested.into());
    }
    invoke::cite(config, finding, instructions, finding_program)?;
    let winner = match (v.status, v.option) {
        (finding_cpi::status::NO_FINDING, _) => None,
        (_, 0) => Some(one),
        (_, 1) => Some(two),
        _ => None,
    };
    match winner {
        Some(w) => {
            **m.try_borrow_mut_lamports()? -= 2 * entry;
            **w.try_borrow_mut_lamports()? += 2 * entry;
            msg!("referee: prize to player {}", if w.key == one.key { "one" } else { "two" });
        }
        None => {
            **m.try_borrow_mut_lamports()? -= 2 * entry;
            **one.try_borrow_mut_lamports()? += entry;
            **two.try_borrow_mut_lamports()? += entry;
            msg!("referee: entries returned");
        }
    }
    let rest = m.lamports();
    **m.try_borrow_mut_lamports()? = 0;
    **one.try_borrow_mut_lamports()? += rest;
    m.try_borrow_mut_data()?.fill(0);
    Ok(())
}
