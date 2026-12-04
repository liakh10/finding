//! What the program reads by hand: the upgradeable loader (init_config), SPL Token / Token-2022 accounts (the holder exemption, no
//! scans), SlotHashes (the draw seed), the clerk rolls in place, and lamport moves out of accounts this program owns.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::system_instruction;

use crate::errors::FindingError as E;
use crate::state::*;

pub const TOKEN_ID: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_ID: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const LOADER_ID: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
pub const INSTRUCTIONS_ID: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");

fn key_at(d: &[u8], at: usize) -> Pubkey {
    Pubkey::new_from_array(d[at..at + 32].try_into().unwrap())
}

pub fn upgrade_authority(program_data: &AccountInfo, program: &Pubkey) -> Result<Option<Pubkey>> {
    let expect = Pubkey::find_program_address(&[program.as_ref()], &LOADER_ID).0;
    require_keys_eq!(program_data.key(), expect, E::NotUpgradeAuthority);
    require_keys_eq!(*program_data.owner, LOADER_ID, E::NotUpgradeAuthority);
    let d = program_data.try_borrow_data()?;
    require!(d.len() >= 45 && d[..4] == [3, 0, 0, 0], E::NotUpgradeAuthority);
    Ok(if d[12] == 1 { Some(key_at(&d, 13)) } else { None })
}

pub fn is_token_program(key: &Pubkey) -> bool {
    *key == TOKEN_ID || *key == TOKEN_2022_ID
}
pub fn mint_decimals(m: &AccountInfo) -> Option<u8> {
    if !is_token_program(m.owner) {
        return None;
    }
    let d = m.try_borrow_data().ok()?;
    let shape = d.len() == 82 || (*m.owner == TOKEN_2022_ID && d.len() > 165 && d[165] == 1);
    (shape && d[45] == 1).then(|| d[44])
}
/// (mint, owner, amount) of an initialized SPL Token or Token-2022 account.
pub fn token_view(account: &AccountInfo) -> Option<(Pubkey, Pubkey, u64)> {
    if !is_token_program(account.owner) {
        return None;
    }
    let d = account.try_borrow_data().ok()?;
    if d.len() < 165 || d[108] != 1 {
        return None;
    }
    if d.len() > 165 && (*account.owner != TOKEN_2022_ID || d[165] != 2) {
        return None;
    }
    Some((key_at(&d, 0), key_at(&d, 32), u64::from_le_bytes(d[64..72].try_into().unwrap())))
}

pub enum Seed {
    Ready([u8; 32]),
    NotYet,
    FellOut,
}
/// FF-06: the hash of the first slot >= target that SlotHashes holds; NotYet before it is hashed, FellOut once it left the sysvar
/// (the caller then uses the late seed fixed at ask, FF-25). R4-03: entries are newest first, so the entry is found by binary search
/// (at most 10 reads of the 512), whatever the number of slots since the target.
pub fn seed_from(sysvar: &AccountInfo, target: u64) -> Result<Seed> {
    require_keys_eq!(sysvar.key(), SLOT_HASHES_ID, E::BadSlotHashes);
    let d = sysvar.try_borrow_data()?;
    require!(d.len() >= 8, E::BadSlotHashes);
    let n = (u64::from_le_bytes(d[..8].try_into().unwrap()) as usize).min((d.len() - 8) / 40);
    require!(n > 0, E::BadSlotHashes);
    let slot_at = |i: usize| u64::from_le_bytes(d[8 + 40 * i..16 + 40 * i].try_into().unwrap());
    if target < slot_at(n - 1) {
        return Ok(Seed::FellOut);
    }
    if target > slot_at(0) {
        return Ok(Seed::NotYet);
    }
    // the last (oldest) index whose slot is still >= target: slot_at(lo) >= target holds throughout
    let (mut lo, mut hi) = (0usize, n - 1);
    while lo < hi {
        let mid = (lo + hi + 1) / 2;
        if slot_at(mid) >= target {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    Ok(Seed::Ready(d[16 + 40 * lo..48 + 40 * lo].try_into().unwrap()))
}
/// The newest SlotHashes entry (the seed0 kept at ask and at request_review).
pub fn newest_hash(sysvar: &AccountInfo) -> Result<[u8; 32]> {
    require_keys_eq!(sysvar.key(), SLOT_HASHES_ID, E::BadSlotHashes);
    let d = sysvar.try_borrow_data()?;
    require!(d.len() >= 48, E::BadSlotHashes);
    Ok(d[16..48].try_into().unwrap())
}

/// Lamports out of an account this program owns.
pub fn shift(from: &AccountInfo, to: &AccountInfo, lamports: u64) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    let left = from.lamports().checked_sub(lamports).ok_or(E::Overflow)?;
    let now = to.lamports().checked_add(lamports).ok_or(E::Overflow)?;
    **from.try_borrow_mut_lamports()? = left;
    **to.try_borrow_mut_lamports()? = now;
    Ok(())
}
/// Close an account this program owns: every lamport to `to`, handed back to the system program, empty.
pub fn close<'info>(info: &AccountInfo<'info>, to: &AccountInfo<'info>) -> Result<()> {
    require_keys_neq!(info.key(), to.key(), E::WrongRecipient);
    shift(info, to, info.lamports())?;
    info.assign(&anchor_lang::solana_program::system_program::ID);
    info.resize(0)?;
    Ok(())
}
pub fn above_rent(info: &AccountInfo) -> Result<u64> {
    let rent = Rent::get()?.minimum_balance(info.data_len());
    Ok(info.lamports().saturating_sub(rent))
}
pub fn pay_system<'info>(from: &AccountInfo<'info>, to: &AccountInfo<'info>, system: &AccountInfo<'info>, lamports: u64) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    anchor_lang::solana_program::program::invoke(&system_instruction::transfer(from.key, to.key, lamports), &[from.clone(), to.clone(), system.clone()])?;
    Ok(())
}

/// A PDA account of ours made by hand (hand-laid buffers): created at `size` (<= 10,240), owner = this program.
pub fn create_pda<'info>(payer: &AccountInfo<'info>, target: &AccountInfo<'info>, system: &AccountInfo<'info>, seeds: &[&[u8]], size: usize) -> Result<()> {
    require!(target.lamports() == 0 && target.data_is_empty(), E::WrongAccount);
    let lamports = Rent::get()?.minimum_balance(size);
    invoke_signed(
        &system_instruction::create_account(payer.key, target.key, lamports, size as u64, &crate::ID),
        &[payer.clone(), target.clone(), system.clone()],
        &[seeds],
    )?;
    Ok(())
}
/// Grow a hand-laid account by at most 10,240 bytes toward `want`, topping its rent up from `payer`.
pub fn grow<'info>(payer: &AccountInfo<'info>, target: &AccountInfo<'info>, system: &AccountInfo<'info>, want: usize) -> Result<()> {
    let have = target.data_len();
    if have >= want {
        return Ok(());
    }
    let next = want.min(have + MAX_ACCOUNT_GROWTH);
    let need = Rent::get()?.minimum_balance(next).saturating_sub(target.lamports());
    pay_system(payer, target, system, need)?;
    target.resize(next)?;
    Ok(())
}

/* ---------------- clerk rolls, read and written in place ---------------- */
pub fn roll_check(info: &AccountInfo, provider: u16, page: u16) -> Result<()> {
    require_keys_eq!(*info.owner, crate::ID, E::BadRoll);
    let d = info.try_borrow_data()?;
    require!(d.len() == ROLL_SPACE && d[..8] == *RollPage::DISCRIMINATOR, E::BadRoll);
    let p = u16::from_le_bytes([d[ROLL_PROVIDER_AT], d[ROLL_PROVIDER_AT + 1]]);
    let g = u16::from_le_bytes([d[ROLL_PAGE_AT], d[ROLL_PAGE_AT + 1]]);
    require!(p == provider && g == page, E::BadRoll);
    let addr = Pubkey::create_program_address(&[ROLL_SEED, &provider.to_le_bytes(), &page.to_le_bytes(), &[d[ROLL_BUMP_AT]]], &crate::ID).map_err(|_| E::BadRoll)?;
    require_keys_eq!(addr, info.key(), E::BadRoll);
    Ok(())
}
/// The roll page (provider, page) among `accs`, checked.
pub fn find_page<'a, 'info>(accs: &'a [AccountInfo<'info>], provider: u16, page: u16) -> Result<&'a AccountInfo<'info>> {
    for a in accs.iter() {
        if *a.owner != crate::ID || a.data_len() != ROLL_SPACE {
            continue;
        }
        let hit = {
            let d = a.try_borrow_data()?;
            d[..8] == *RollPage::DISCRIMINATOR
                && u16::from_le_bytes([d[ROLL_PROVIDER_AT], d[ROLL_PROVIDER_AT + 1]]) == provider
                && u16::from_le_bytes([d[ROLL_PAGE_AT], d[ROLL_PAGE_AT + 1]]) == page
        };
        if hit {
            roll_check(a, provider, page)?;
            return Ok(a);
        }
    }
    err!(E::MissingRoll)
}
pub fn roll_u32(info: &AccountInfo, at: usize) -> Result<u32> {
    let d = info.try_borrow_data()?;
    Ok(u32::from_le_bytes(d[at..at + 4].try_into().unwrap()))
}
/// page 0: the slot of the last membership change (informational, u32 like every slot on a roll)
pub fn roll_changed(p0: &AccountInfo, slot: u64) -> Result<()> {
    roll_set_u32(p0, ROLL_CHANGED_AT, slot.min(u32::MAX as u64) as u32)
}
/// R5-01: a free entry's key bytes: [next free u32 LE ‖ 28 zero bytes]
pub fn free_key(next: u32) -> [u8; 32] {
    let mut k = [0u8; 32];
    k[..4].copy_from_slice(&next.to_le_bytes());
    k
}
/// R5-01: entry `i` of `page` is free (left != 0 and a free key): the next free position
pub fn free_next(page: &AccountInfo, i: usize) -> Result<u32> {
    let d = page.try_borrow_data()?;
    let at = ROLL_KEYS_AT + 32 * i;
    let left = u32::from_le_bytes(d[ROLL_LEFT_AT + 4 * i..ROLL_LEFT_AT + 4 * i + 4].try_into().unwrap());
    require!(left != 0 && d[at + 4..at + 32].iter().all(|b| *b == 0), E::BadRoll);
    Ok(u32::from_le_bytes(d[at..at + 4].try_into().unwrap()))
}
pub fn roll_set_u32(info: &AccountInfo, at: usize, v: u32) -> Result<()> {
    let mut d = info.try_borrow_mut_data()?;
    d[at..at + 4].copy_from_slice(&v.to_le_bytes());
    Ok(())
}
pub fn roll_key(info: &AccountInfo, i: usize) -> Result<Pubkey> {
    let d = info.try_borrow_data()?;
    Ok(key_at(&d, ROLL_KEYS_AT + 32 * i))
}
pub fn roll_set_key(info: &AccountInfo, i: usize, k: &Pubkey) -> Result<()> {
    let mut d = info.try_borrow_mut_data()?;
    d[ROLL_KEYS_AT + 32 * i..ROLL_KEYS_AT + 32 * i + 32].copy_from_slice(k.as_ref());
    Ok(())
}
pub fn roll_set_left(info: &AccountInfo, i: usize, slot: u64) -> Result<()> {
    let mut d = info.try_borrow_mut_data()?;
    let at = ROLL_LEFT_AT + 4 * i;
    d[at..at + 4].copy_from_slice(&(slot.clamp(1, u32::MAX as u64) as u32).to_le_bytes());
    Ok(())
}
pub fn roll_set_joined(info: &AccountInfo, i: usize, slot: u64) -> Result<()> {
    let mut d = info.try_borrow_mut_data()?;
    let at = ROLL_JOINED_AT + 4 * i;
    d[at..at + 4].copy_from_slice(&(slot.min(u32::MAX as u64) as u32).to_le_bytes());
    Ok(())
}
pub fn roll_set_u32_at(info: &AccountInfo, base: usize, i: usize, v: u64) -> Result<()> {
    let mut d = info.try_borrow_mut_data()?;
    let at = base + 4 * i;
    d[at..at + 4].copy_from_slice(&(v.min(u32::MAX as u64) as u32).to_le_bytes());
    Ok(())
}
/// R4-01: one provider's roll pages among `accs`, each checked once (owner, layout, PDA) when the table is made; a draw try then reads
/// its entry (joined, left, key) from one page in place, with no further lookup or PDA check.
pub struct Roll<'a, 'info> {
    pub provider: u16,
    pub total: u32,
    pages: Vec<(u16, &'a AccountInfo<'info>)>,
}
impl<'a, 'info> Roll<'a, 'info> {
    pub fn load(accs: &'a [AccountInfo<'info>], provider: u16) -> Result<Self> {
        let mut pages: Vec<(u16, &'a AccountInfo<'info>)> = Vec::new();
        for a in accs.iter() {
            if *a.owner != crate::ID || a.data_len() != ROLL_SPACE {
                continue;
            }
            let page = {
                let d = a.try_borrow_data()?;
                if d[..8] != *RollPage::DISCRIMINATOR || u16::from_le_bytes([d[ROLL_PROVIDER_AT], d[ROLL_PROVIDER_AT + 1]]) != provider {
                    continue;
                }
                u16::from_le_bytes([d[ROLL_PAGE_AT], d[ROLL_PAGE_AT + 1]])
            };
            if pages.iter().any(|(p, _)| *p == page) {
                continue; // the same page passed twice (a PDA: one account per page)
            }
            roll_check(a, provider, page)?;
            pages.push((page, a));
        }
        let p0 = pages.iter().find(|(p, _)| *p == 0).ok_or(E::MissingRoll)?.1;
        let total = roll_u32(p0, ROLL_TOTAL_AT)?;
        Ok(Roll { provider, total, pages })
    }
    fn page(&self, i: u32) -> Result<&'a AccountInfo<'info>> {
        let want = (i as usize / ROLL_PAGE) as u16;
        Ok(self.pages.iter().find(|(p, _)| *p == want).ok_or(E::MissingRoll)?.1)
    }
    /// the slot entry `i` was created
    pub fn created(&self, i: u32) -> Result<u64> {
        let d = self.page(i)?.try_borrow_data()?;
        let at = ROLL_CREATED_AT + 4 * (i as usize % ROLL_PAGE);
        Ok(u32::from_le_bytes(d[at..at + 4].try_into().unwrap()) as u64)
    }
    /// entry `i`: (joined, left, key), one page borrow
    pub fn entry(&self, i: u32) -> Result<(u64, u64, Pubkey)> {
        let d = self.page(i)?.try_borrow_data()?;
        let j = i as usize % ROLL_PAGE;
        let u = |at: usize| u32::from_le_bytes(d[at..at + 4].try_into().unwrap()) as u64;
        Ok((u(ROLL_JOINED_AT + 4 * j), u(ROLL_LEFT_AT + 4 * j), key_at(&d, ROLL_KEYS_AT + 32 * j)))
    }
}
