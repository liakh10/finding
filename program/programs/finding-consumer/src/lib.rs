//! An example Finding of Fact consumer: a bounty that states its own case by CPI and pays only on a final finding.
//!
//! The creator escrows lamports for a named hunter and names the option that pays (e.g. "A. Delivered"). The bounty PDA is the case's
//! asker: `open_bounty` makes the Record (CPI `create_record`), `write` fills it (CPI `write_record`), `ask` states the case (CPI `ask`,
//! the creator pays the fees). `settle` reads the Finding account straight from the account data and acts only when the account is
//! owned by the finding program, sits at the PDA of this bounty's own case, and is final at this slot: the paying option sends the
//! escrow to the hunter, any other final outcome (another option, no finding) returns it to the creator. It cites the finding by CPI.
//! `on_finding` is the optional push: it checks the caller is the finding program's callback authority and only logs.
//!
//! Copy this pattern: derive the case and finding addresses yourself, check the owner, read `status` and `final_after_slot` (or call
//! `finding_of` for the effective status), and never act on a provisional finding.

use anchor_lang::prelude::*;
use finding::state::{CallbackSpec, Finding, CASE_SEED, CALLBACK_SEED, FINDING_SEED, NONE};

declare_id!("2YHxtAjpXya7B6qrie3Sq8JcMJYESKihLPzZRssHeUaU");

pub const BOUNTY_SEED: &[u8] = b"bounty";

#[error_code]
pub enum ConsumerError {
    #[msg("not this bounty's finding")]
    WrongFinding,
    #[msg("the finding is not final yet")]
    NotFinal,
    #[msg("not the finding program's callback authority")]
    NotCallback,
    #[msg("bad option")]
    BadOption,
}

#[program]
pub mod finding_consumer {
    use super::*;

    pub fn open_bounty(ctx: Context<OpenBounty>, id: u64, hunter: Pubkey, pay_option: u8, lamports: u64, raw_len: u32, prompt_len: u32) -> Result<()> {
        require!((pay_option as usize) < 6, ConsumerError::BadOption);
        anchor_lang::system_program::transfer(CpiContext::new(ctx.accounts.system_program.key(), anchor_lang::system_program::Transfer { from: ctx.accounts.creator.to_account_info(), to: ctx.accounts.bounty.to_account_info() }), lamports)?;
        let b = &mut ctx.accounts.bounty;
        b.creator = ctx.accounts.creator.key();
        b.hunter = hunter;
        b.id = id;
        b.pay_option = pay_option;
        b.lamports = lamports;
        b.bump = ctx.bumps.bounty;
        let id_b = id.to_le_bytes();
        let seeds: &[&[u8]] = &[BOUNTY_SEED, ctx.accounts.creator.key.as_ref(), &id_b, &[b.bump]];
        let signer = &[seeds];
        finding::cpi::create_record(
            CpiContext::new_with_signer(
                ctx.accounts.finding_program.key(),
                finding::cpi::accounts::CreateRecord {
                    payer: ctx.accounts.creator.to_account_info(),
                    asker: ctx.accounts.bounty.to_account_info(),
                    config: ctx.accounts.config.to_account_info(),
                    record: ctx.accounts.record.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                signer,
            ),
            id,
            raw_len,
            prompt_len,
        )
    }

    pub fn write(ctx: Context<WriteBounty>, offset: u32, bytes: Vec<u8>) -> Result<()> {
        let b = &ctx.accounts.bounty;
        let id_b = b.id.to_le_bytes();
        let seeds: &[&[u8]] = &[BOUNTY_SEED, b.creator.as_ref(), &id_b, &[b.bump]];
        let signer = &[seeds];
        finding::cpi::write_record(
            CpiContext::new_with_signer(ctx.accounts.finding_program.key(), finding::cpi::accounts::WriteRecord { asker: ctx.accounts.bounty.to_account_info(), record: ctx.accounts.record.to_account_info() }, signer),
            b.id,
            offset,
            bytes,
        )
    }

    /// prepare_record for the bounty's Record (the asker = this bounty's PDA signs), as many times as it takes.
    pub fn prepare(ctx: Context<WriteBounty>, max_bytes: u32) -> Result<()> {
        let b = &ctx.accounts.bounty;
        let id_b = b.id.to_le_bytes();
        let seeds: &[&[u8]] = &[BOUNTY_SEED, b.creator.as_ref(), &id_b, &[b.bump]];
        let signer = &[seeds];
        finding::cpi::prepare_record(
            CpiContext::new_with_signer(ctx.accounts.finding_program.key(), finding::cpi::accounts::PrepareRecord { asker: ctx.accounts.bounty.to_account_info(), record: ctx.accounts.record.to_account_info() }, signer),
            b.id,
            max_bytes,
        )
    }

    pub fn ask(ctx: Context<AskBounty>, bench_id: u16, standard: u8, answer_slots: u64, review_slots: u64, with_callback: bool) -> Result<()> {
        let b = &ctx.accounts.bounty;
        let id_b = b.id.to_le_bytes();
        let seeds: &[&[u8]] = &[BOUNTY_SEED, b.creator.as_ref(), &id_b, &[b.bump]];
        let signer = &[seeds];
        let a = &ctx.accounts;
        // this example asks without a review window (review_slots 0: final at the tally); a bounty with a review window passes the
        // bench's review bench as `review_bench`
        require!(review_slots == 0, ConsumerError::BadOption);
        let callback = with_callback.then(|| CallbackSpec { program: crate::ID, accounts: vec![a.bounty.key()], writable: 0 });
        finding::cpi::ask(
            CpiContext::new_with_signer(
                a.finding_program.key(),
                finding::cpi::accounts::Ask {
                    payer: a.creator.to_account_info(),
                    asker: a.bounty.to_account_info(),
                    config: a.config.to_account_info(),
                    bench: a.bench.to_account_info(),
                    review_bench: None,
                    record: a.record.to_account_info(),
                    case: a.case.to_account_info(),
                    finding: a.finding.to_account_info(),
                    review_fund: a.review_fund.to_account_info(),
                    treasury: a.treasury.to_account_info(),
                    holder_token: None,
                    slot_hashes: a.slot_hashes.to_account_info(),
                    system_program: a.system_program.to_account_info(),
                },
                signer,
            ),
            b.id,
            bench_id,
            standard,
            answer_slots,
            review_slots,
            callback,
        )
    }

    /// Pays the hunter on a final finding of the paying option; any other final outcome returns the escrow to the creator.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let b = &ctx.accounts.bounty;
        let id_b = b.id.to_le_bytes();
        let case = Pubkey::find_program_address(&[CASE_SEED, b.key().as_ref(), &id_b], &finding::ID).0;
        let fk = Pubkey::find_program_address(&[FINDING_SEED, case.as_ref()], &finding::ID).0;
        let fi = &ctx.accounts.finding;
        require_keys_eq!(*fi.owner, finding::ID, ConsumerError::WrongFinding);
        require_keys_eq!(fi.key(), fk, ConsumerError::WrongFinding);
        let f = Finding::try_deserialize(&mut &fi.try_borrow_data()?[..])?;
        require_keys_eq!(f.case, case, ConsumerError::WrongFinding);
        require!(f.is_final(Clock::get()?.slot), ConsumerError::NotFinal);
        let pays = f.option != NONE && f.option == b.pay_option;
        finding::cpi::cite(CpiContext::new(
            ctx.accounts.finding_program.key(),
            finding::cpi::accounts::Cite { config: ctx.accounts.config.to_account_info(), finding: fi.to_account_info(), instructions: ctx.accounts.instructions.to_account_info() },
        ))?;
        let to = if pays { &ctx.accounts.hunter } else { &ctx.accounts.creator };
        let amount = b.lamports;
        **ctx.accounts.bounty.to_account_info().try_borrow_mut_lamports()? -= amount;
        **to.try_borrow_mut_lamports()? += amount;
        msg!("bounty {} settled on finding option {} status {}: {}", b.id, f.option, f.status, if pays { "paid to the hunter" } else { "returned to the creator" });
        Ok(())
    }

    /// The finding program's push after a tally (signed by its callback authority PDA).
    pub fn on_finding(ctx: Context<OnFinding>, case: Pubkey, option: u8, status: u8) -> Result<()> {
        // the push is for this bounty's own case, signed by that case's callback authority (A2-09)
        let b = &ctx.accounts.bounty;
        let own = Pubkey::find_program_address(&[CASE_SEED, b.key().as_ref(), &b.id.to_le_bytes()], &finding::ID).0;
        require_keys_eq!(case, own, ConsumerError::NotCallback);
        require_keys_eq!(ctx.accounts.case.key(), own, ConsumerError::NotCallback);
        let auth = Pubkey::find_program_address(&[CALLBACK_SEED, own.as_ref()], &finding::ID).0;
        require_keys_eq!(ctx.accounts.authority.key(), auth, ConsumerError::NotCallback);
        msg!("finding for case {} pushed: option {} status {} (bounty {})", case, option, status, ctx.accounts.bounty.id);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Bounty {
    pub creator: Pubkey,
    pub hunter: Pubkey,
    pub id: u64,
    pub pay_option: u8,
    pub lamports: u64,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct OpenBounty<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(init, payer = creator, space = 8 + Bounty::INIT_SPACE, seeds = [BOUNTY_SEED, creator.key().as_ref(), &id.to_le_bytes()], bump)]
    pub bounty: Account<'info, Bounty>,
    /// CHECK: the finding program's config (checked there)
    #[account(mut)]
    pub config: UncheckedAccount<'info>,
    /// CHECK: the Record PDA (made by the finding program)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    pub finding_program: Program<'info, finding::program::Finding>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WriteBounty<'info> {
    pub creator: Signer<'info>,
    #[account(has_one = creator, seeds = [BOUNTY_SEED, creator.key().as_ref(), &bounty.id.to_le_bytes()], bump = bounty.bump)]
    pub bounty: Account<'info, Bounty>,
    /// CHECK: the Record (checked by the finding program)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    pub finding_program: Program<'info, finding::program::Finding>,
}

#[derive(Accounts)]
pub struct AskBounty<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(has_one = creator, seeds = [BOUNTY_SEED, creator.key().as_ref(), &bounty.id.to_le_bytes()], bump = bounty.bump)]
    pub bounty: Account<'info, Bounty>,
    /// CHECK: checked by the finding program
    #[account(mut)]
    pub config: UncheckedAccount<'info>,
    /// CHECK: checked by the finding program
    #[account(mut)]
    pub bench: UncheckedAccount<'info>,
    /// CHECK: checked by the finding program
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    /// CHECK: made by the finding program
    #[account(mut)]
    pub case: UncheckedAccount<'info>,
    /// CHECK: made by the finding program
    #[account(mut)]
    pub finding: UncheckedAccount<'info>,
    /// CHECK: checked by the finding program
    #[account(mut)]
    pub review_fund: UncheckedAccount<'info>,
    /// CHECK: checked by the finding program
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the SlotHashes sysvar
    pub slot_hashes: UncheckedAccount<'info>,
    pub finding_program: Program<'info, finding::program::Finding>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, close = creator, seeds = [BOUNTY_SEED, bounty.creator.as_ref(), &bounty.id.to_le_bytes()], bump = bounty.bump, has_one = creator, has_one = hunter)]
    pub bounty: Account<'info, Bounty>,
    /// CHECK: the bounty's creator (gets the rent, and the escrow unless the hunter is paid)
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: the bounty's hunter
    #[account(mut)]
    pub hunter: UncheckedAccount<'info>,
    /// CHECK: the Finding account (owner, address and case checked by hand)
    pub finding: UncheckedAccount<'info>,
    /// CHECK: the finding program's config (cite counts)
    #[account(mut)]
    pub config: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar
    pub instructions: UncheckedAccount<'info>,
    pub finding_program: Program<'info, finding::program::Finding>,
}

#[derive(Accounts)]
pub struct OnFinding<'info> {
    pub authority: Signer<'info>,
    /// CHECK: the Finding (unused here)
    pub finding: UncheckedAccount<'info>,
    /// CHECK: the case (unused here)
    pub case: UncheckedAccount<'info>,
    pub bounty: Account<'info, Bounty>,
}
