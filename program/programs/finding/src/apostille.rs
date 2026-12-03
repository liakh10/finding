//! The Apostille `verify` CPI, by hand (no crate dependency: the instruction and the return data follow the vendored IDL,
//! `vendor/apostille/apostille.json`, and Apostille CONTRACT §2). The CPI target must be `Config.apostille_program`, and the return
//! data must come from that same program id.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{get_return_data, invoke};

use crate::errors::FindingError as E;
use crate::state::*;

/// sha256("global:verify")[..8] and sha256("global:notary_status")[..8], as the vendored IDL lists them (Apostille bb32e86)
pub const VERIFY_DISC: [u8; 8] = [133, 161, 141, 48, 120, 198, 88, 150];
pub const NOTARY_STATUS_DISC: [u8; 8] = [195, 173, 111, 188, 160, 172, 251, 144];
pub const FLAG_STREAMED: u16 = 1;
pub const FLAG_UPSTREAM_ERROR: u16 = 1 << 5;
/// Apostille's stable external interface (its CONTRACT §3, frozen @bb32e86): VerifyResult version 2, 401 bytes at fixed offsets;
/// NotaryStatus version 1, 79 bytes. Any other version or length is refused (FF-31); Apostille's account layouts are never read.
pub const VERIFY_VERSION: u8 = 2;
pub const VERIFY_LEN: usize = 401;
pub const STATUS_VERSION: u8 = 1;
pub const STATUS_LEN: usize = 79;
pub const NOTARY_FAULTED: u8 = 3;

/// The fields of VerifyResult v2 this program uses.
pub struct VerifyResult {
    pub leaf: [u8; 32],
    pub grade: u8,
    pub notary: Pubkey,
    pub notary_faulted: bool,
    pub batch_seq: u64,
    pub leaf_index: u32,
    pub after_slot: u64,
    pub before_slot: u64,
    pub witnessed: bool,
    pub provider_id: u16,
    pub endpoint_id: u16,
    pub model_requested_hash: [u8; 32],
    pub model_reported_hash: [u8; 32],
    pub request_commit: [u8; 32],
    pub response_commit: [u8; 32],
    pub usage_in: u32,
    pub usage_out: u32,
    pub flags: u16,
}
fn a32(d: &[u8], at: usize) -> [u8; 32] {
    d[at..at + 32].try_into().unwrap()
}
fn le16(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}
fn le32(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(d[at..at + 4].try_into().unwrap())
}
fn le64(d: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(d[at..at + 8].try_into().unwrap())
}
pub fn parse_verify(d: &[u8]) -> Result<VerifyResult> {
    require!(d.len() == VERIFY_LEN && d[0] == VERIFY_VERSION, E::NoReturn);
    require!(d[69] <= 1 && d[112] <= 1, E::NoReturn);
    Ok(VerifyResult {
        leaf: a32(d, 1),
        grade: d[33],
        notary: Pubkey::new_from_array(a32(d, 34)),
        notary_faulted: d[69] == 1,
        batch_seq: le64(d, 78),
        leaf_index: le32(d, 86),
        after_slot: le64(d, 94),
        before_slot: le64(d, 102),
        witnessed: d[112] == 1,
        provider_id: le16(d, 227),
        endpoint_id: le16(d, 229),
        model_requested_hash: a32(d, 231),
        model_reported_hash: a32(d, 263),
        request_commit: a32(d, 295),
        response_commit: a32(d, 327),
        usage_in: le32(d, 359),
        usage_out: le32(d, 363),
        flags: le16(d, 399),
    })
}
/// (notary key, faulted, fault_seq) from NotaryStatus v1.
pub fn parse_status(d: &[u8]) -> Result<(Pubkey, bool, u64)> {
    require!(d.len() == STATUS_LEN && d[0] == STATUS_VERSION && d[37] <= 1, E::NoReturn);
    Ok((Pubkey::new_from_array(a32(d, 1)), d[37] == 1 && d[36] == NOTARY_FAULTED, le64(d, 38)))
}

/// The answer buffer's payload, split in place.
pub struct Payload<'a> {
    pub receipt: &'a [u8],
    pub proof: &'a [u8],
    /// the borsh bytes of Option<EpochProof> (1 byte 0, or 1 + fields)
    pub epoch: &'a [u8],
    pub resp: &'a [u8],
}
pub fn split_payload(p: &[u8]) -> Result<Payload<'_>> {
    let mut at = 0usize;
    let get = |at: &mut usize, n: usize| -> Result<&[u8]> {
        let end = at.checked_add(n).ok_or(E::BadBuffer)?;
        let s = p.get(*at..end).ok_or(E::BadBuffer)?;
        *at = end;
        Ok(s)
    };
    let rl = u16::from_le_bytes(get(&mut at, 2)?.try_into().unwrap()) as usize;
    require!(rl > 0 && rl <= RECEIPT_MAX, E::BadBuffer);
    let receipt = get(&mut at, rl)?;
    let pn = get(&mut at, 1)?[0] as usize;
    require!(pn <= PROOF_MAX, E::BadBuffer);
    let proof = get(&mut at, 32 * pn)?;
    let e0 = at;
    let has = get(&mut at, 1)?[0];
    require!(has <= 1, E::BadBuffer);
    if has == 1 {
        get(&mut at, 4 + 8 + 1 + 32)?;
        let qn = get(&mut at, 1)?[0] as usize;
        require!(qn <= PROOF_MAX, E::BadBuffer);
        get(&mut at, 32 * qn)?;
    }
    let epoch = &p[e0..at];
    let sl = u32::from_le_bytes(get(&mut at, 4)?.try_into().unwrap()) as usize;
    require!(sl <= RESPONSE_MAX, E::ResponseTooLong);
    let resp = get(&mut at, sl)?;
    require!(at == p.len(), E::BadBuffer);
    Ok(Payload { receipt, proof, epoch, resp })
}

/// CPI apostille::verify(receipt, proof, epoch_proof) and decode its return data.
pub fn verify<'info>(
    expected: &Pubkey,
    program: &AccountInfo<'info>,
    config: &AccountInfo<'info>,
    notary: &AccountInfo<'info>,
    batch_log: &AccountInfo<'info>,
    epoch: Option<&AccountInfo<'info>>,
    pl: &Payload,
) -> Result<VerifyResult> {
    require_keys_eq!(program.key(), *expected, E::WrongApostille);
    require!(program.executable, E::WrongApostille);
    let pn = pl.proof.len() / 32;
    let mut data = Vec::with_capacity(8 + 4 + pl.receipt.len() + 4 + pl.proof.len() + 1 + pl.epoch.len() + 4);
    data.extend_from_slice(&VERIFY_DISC);
    data.extend_from_slice(&(pl.receipt.len() as u32).to_le_bytes());
    data.extend_from_slice(pl.receipt);
    data.extend_from_slice(&(pn as u32).to_le_bytes());
    data.extend_from_slice(pl.proof);
    if pl.epoch[0] == 0 {
        data.push(0);
    } else {
        // Option tag, batch_size u32, posted_slot u64, cosigns u8, signers_hash [32], then the path as a borsh Vec (u32 length)
        data.extend_from_slice(&pl.epoch[..1 + 4 + 8 + 1 + 32]);
        let qn = pl.epoch[46] as usize;
        data.extend_from_slice(&(qn as u32).to_le_bytes());
        data.extend_from_slice(&pl.epoch[47..47 + 32 * qn]);
    }
    let epoch_meta = match epoch {
        Some(e) => AccountMeta::new_readonly(e.key(), false),
        None => AccountMeta::new_readonly(*expected, false), // Anchor's "no optional account"
    };
    let ix = Instruction {
        program_id: *expected,
        accounts: vec![
            AccountMeta::new_readonly(config.key(), false),
            AccountMeta::new_readonly(notary.key(), false),
            AccountMeta::new_readonly(batch_log.key(), false),
            epoch_meta,
        ],
        data,
    };
    let mut infos = vec![config.clone(), notary.clone(), batch_log.clone(), program.clone()];
    if let Some(e) = epoch {
        infos.push(e.clone());
    }
    invoke(&ix, &infos)?;
    let (pid, ret) = get_return_data().ok_or(E::NoReturn)?;
    require_keys_eq!(pid, *expected, E::NoReturn);
    parse_verify(&ret)
}

/// CPI apostille::notary_status (read-only; the account: the Notary PDA) and decode NotaryStatus v1.
pub fn notary_status<'info>(expected: &Pubkey, program: &AccountInfo<'info>, notary: &AccountInfo<'info>) -> Result<(Pubkey, bool, u64)> {
    require_keys_eq!(program.key(), *expected, E::WrongApostille);
    require!(program.executable, E::WrongApostille);
    let ix = Instruction { program_id: *expected, accounts: vec![AccountMeta::new_readonly(notary.key(), false)], data: NOTARY_STATUS_DISC.to_vec() };
    invoke(&ix, &[notary.clone(), program.clone()])?;
    let (pid, ret) = get_return_data().ok_or(E::NoReturn)?;
    require_keys_eq!(pid, *expected, E::NoReturn);
    parse_status(&ret)
}
