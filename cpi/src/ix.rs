//! Instruction builders for the CPIs a consumer makes: `create_record`, `write_record`, `prepare_record`, `ask`, `cite`, `finding_of`. Discriminators
//! are Anchor's (`sha256("global:<name>")[0..8]`); account order and argument encoding follow the committed IDL
//! (`program/idl/finding.json`), which `tests::idl_matches` checks byte for byte.

use alloc::vec;
use alloc::vec::Vec;
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

use crate::{case_address, finding_address, ID};

pub const CREATE_RECORD: [u8; 8] = [116, 124, 63, 58, 126, 204, 178, 10];
pub const WRITE_RECORD: [u8; 8] = [93, 157, 43, 93, 131, 228, 111, 131];
pub const PREPARE_RECORD: [u8; 8] = [183, 88, 202, 27, 27, 175, 183, 173];
pub const ASK: [u8; 8] = [97, 30, 35, 43, 106, 251, 150, 185];
pub const CITE: [u8; 8] = [249, 73, 244, 3, 189, 107, 112, 146];
pub const FINDING_OF: [u8; 8] = [147, 98, 14, 150, 188, 96, 73, 15];

pub const SYSTEM_PROGRAM: Pubkey = solana_pubkey::pubkey!("11111111111111111111111111111111");
pub const SLOT_HASHES: Pubkey = solana_pubkey::pubkey!("SysvarS1otHashes111111111111111111111111111");
pub const INSTRUCTIONS: Pubkey = solana_pubkey::pubkey!("Sysvar1nstructions1111111111111111111111111");

pub fn config_address() -> Pubkey {
    Pubkey::find_program_address(&[b"config"], &ID).0
}
pub fn pool_address(kind: u8) -> Pubkey {
    Pubkey::find_program_address(&[b"pool", &[kind]], &ID).0
}
pub fn bench_address(id: u16) -> Pubkey {
    Pubkey::find_program_address(&[b"bench", &id.to_le_bytes()], &ID).0
}
pub fn record_address(asker: &Pubkey, nonce: u64) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"record", asker.as_ref(), &nonce.to_le_bytes()], &ID)
}

/// An instruction of the finding program from its discriminator, ordered accounts and Borsh-encoded args.
pub fn raw(discriminator: [u8; 8], accounts: Vec<AccountMeta>, args: &[u8]) -> Instruction {
    let mut data = Vec::with_capacity(8 + args.len());
    data.extend_from_slice(&discriminator);
    data.extend_from_slice(args);
    Instruction { program_id: ID, accounts, data }
}

/// `create_record(nonce, raw_len, prompt_len)`: the Record account of (asker, nonce), sized for the Record bytes v1 and the
/// escaped prompt (both lengths computed off chain with the finding SDK in sdk/; records above 10,240 bytes also need `grow_record`).
pub fn create_record(payer: &Pubkey, asker: &Pubkey, nonce: u64, raw_len: u32, prompt_len: u32) -> Instruction {
    let mut a = Vec::with_capacity(16);
    a.extend_from_slice(&nonce.to_le_bytes());
    a.extend_from_slice(&raw_len.to_le_bytes());
    a.extend_from_slice(&prompt_len.to_le_bytes());
    raw(
        CREATE_RECORD,
        vec![
            AccountMeta::new(*payer, true),
            AccountMeta::new_readonly(*asker, true),
            AccountMeta::new(config_address(), false),
            AccountMeta::new(record_address(asker, nonce).0, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        &a,
    )
}

/// `write_record(nonce, offset, bytes)`
pub fn write_record(asker: &Pubkey, nonce: u64, offset: u32, bytes: &[u8]) -> Instruction {
    let mut a = Vec::with_capacity(16 + bytes.len());
    a.extend_from_slice(&nonce.to_le_bytes());
    a.extend_from_slice(&offset.to_le_bytes());
    a.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    a.extend_from_slice(bytes);
    raw(WRITE_RECORD, vec![AccountMeta::new_readonly(*asker, true), AccountMeta::new(record_address(asker, nonce).0, false)], &a)
}

/// `prepare_record(nonce, max_bytes)`: escapes up to `max_bytes` of record text into the prompt (FZ-16), signed by the asker (FF-34;
/// a program asker signs with invoke_signed); call until the Record is prepared, then `ask`.
pub fn prepare_record(asker: &Pubkey, nonce: u64, max_bytes: u32) -> Instruction {
    let mut a = Vec::with_capacity(12);
    a.extend_from_slice(&nonce.to_le_bytes());
    a.extend_from_slice(&max_bytes.to_le_bytes());
    raw(PREPARE_RECORD, vec![AccountMeta::new_readonly(*asker, true), AccountMeta::new(record_address(asker, nonce).0, false)], &a)
}

/// A callback the finding program CPIs after the tally (signed by its `["callback"]` PDA).
pub struct Callback<'a> {
    pub program: Pubkey,
    pub accounts: &'a [Pubkey],
    /// bit i: accounts[i] is writable
    pub writable: u8,
}

pub struct Ask<'a> {
    pub payer: Pubkey,
    /// a wallet, or the asking program's PDA (sign with invoke_signed)
    pub asker: Pubkey,
    pub nonce: u64,
    pub bench_id: u16,
    pub standard: u8,
    pub answer_slots: u64,
    pub review_slots: u64,
    pub callback: Option<Callback<'a>>,
    /// the payer's root-coin token account (holder exemption), or None
    pub holder_token: Option<Pubkey>,
    /// the bench's review bench id (Bench.review_bench): required when `review_slots > 0` (FF-32), else None
    pub review_bench_id: Option<u16>,
}

/// `ask(nonce, bench_id, standard, answer_slots, review_slots, callback)`
pub fn ask(a: &Ask) -> Instruction {
    let case = case_address(&a.asker, a.nonce).0;
    let mut d = Vec::with_capacity(64);
    d.extend_from_slice(&a.nonce.to_le_bytes());
    d.extend_from_slice(&a.bench_id.to_le_bytes());
    d.push(a.standard);
    d.extend_from_slice(&a.answer_slots.to_le_bytes());
    d.extend_from_slice(&a.review_slots.to_le_bytes());
    match &a.callback {
        None => d.push(0),
        Some(cb) => {
            d.push(1);
            d.extend_from_slice(cb.program.as_ref());
            d.extend_from_slice(&(cb.accounts.len() as u32).to_le_bytes());
            for k in cb.accounts {
                d.extend_from_slice(k.as_ref());
            }
            d.push(cb.writable);
        }
    }
    raw(
        ASK,
        vec![
            AccountMeta::new(a.payer, true),
            AccountMeta::new_readonly(a.asker, true),
            AccountMeta::new(config_address(), false),
            AccountMeta::new(bench_address(a.bench_id), false),
            AccountMeta::new_readonly(a.review_bench_id.map(bench_address).unwrap_or(ID), false),
            AccountMeta::new(record_address(&a.asker, a.nonce).0, false),
            AccountMeta::new(case, false),
            AccountMeta::new(finding_address(&case).0, false),
            AccountMeta::new(pool_address(1), false),
            AccountMeta::new(pool_address(2), false),
            AccountMeta::new_readonly(a.holder_token.unwrap_or(ID), false),
            AccountMeta::new_readonly(SLOT_HASHES, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        &d,
    )
}

/// `cite`: "this program relied on this finding" (counted only through CPI, FF-19).
pub fn cite(finding: &Pubkey) -> Instruction {
    raw(CITE, vec![AccountMeta::new(config_address(), false), AccountMeta::new_readonly(*finding, false), AccountMeta::new_readonly(INSTRUCTIONS, false)], &[])
}

/// `finding_of`: return data = [`crate::FindingView`] (borsh), with the effective finality at the current slot.
pub fn finding_of(finding: &Pubkey) -> Instruction {
    raw(FINDING_OF, vec![AccountMeta::new_readonly(*finding, false)], &[])
}
