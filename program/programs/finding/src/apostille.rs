//! The Apostille `verify` CPI, by hand (no crate dependency: the instruction and the return data follow the vendored IDL,
//! `vendor/apostille/apostille.json`, and Apostille CONTRACT §2). The CPI target must be `Config.apostille_program`, and the return
//! data must come from that same program id.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{get_return_data, invoke};

use crate::errors::FindingError as E;
use crate::state::*;

/// sha256("global:verify")[..8], as the vendored IDL lists it
pub const VERIFY_DISC: [u8; 8] = [133, 161, 141, 48, 120, 198, 88, 150];
pub const FLAG_STREAMED: u16 = 1;
/// the VerifyResult layout this program decodes (Apostille CONTRACT §2 at the vendored commit)
pub const VERIFY_VERSION: u8 = 1;
/// Apostille's `Notary` account: discriminator, status at 43 (3 = faulted), fault_seq u64 at 305 (vendored IDL layout)
pub const NOTARY_DISC: [u8; 8] = [111, 38, 1, 164, 168, 121, 0, 25];
pub const NOTARY_FAULTED: u8 = 3;
pub const FLAG_UPSTREAM_ERROR: u16 = 1 << 5;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug)]
pub struct VerifyResult {
    pub version: u8,
    pub leaf: [u8; 32],
    pub grade: u8,
    pub notary: Pubkey,
    pub notary_faulted: bool,
    pub batch_seq: u64,
    pub leaf_index: u32,
    pub batch_size: u32,
    pub after_slot: u64,
    pub before_slot: u64,
    pub witnesses: u8,
    pub witnessed: bool,
    pub signers_hash: [u8; 32],
    pub signers_known: bool,
    pub signers: Vec<u32>,
    pub signers_bond: u64,
    pub via_epoch: bool,
    pub provider_id: u16,
    pub endpoint_id: u16,
    pub model_requested_hash: [u8; 32],
    pub model_reported_hash: [u8; 32],
    pub request_commit: [u8; 32],
    pub response_commit: [u8; 32],
    pub usage_in: u32,
    pub usage_out: u32,
    pub tab: Pubkey,
    pub flags: u16,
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
    // FF-31: only the VerifyResult version this program was built against; any other version is refused, and every byte must parse
    require!(ret.first() == Some(&VERIFY_VERSION), E::NoReturn);
    VerifyResult::try_from_slice(&ret).map_err(|_| error!(E::NoReturn))
}
