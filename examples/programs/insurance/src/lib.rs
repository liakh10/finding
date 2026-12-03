//! Example (Anchor): cover that pays on a finding about a public record (e.g. "Did flight X land more than 3 hours late, per the
//! published arrivals record quoted below?"). The insurer locks the coverage; the insured pays the premium to the insurer at once.
//! `resolve` reads the case's Finding with `finding_cpi::require_final` (owner, discriminator, PDA of this case, final, at least
//! the policy's grade), cites it, then pays the coverage to the insured on the trigger option, or returns it to the insurer on any
//! other final outcome. A provisional finding moves nothing.

use anchor_lang::prelude::*;
use finding_cpi::{invoke, require_final, FindingError, Policy as Accept};

declare_id!("HvPT5MRjbLwEKKrxNT5xgiDrm5jd3KTL9oUquQPyXx2K");

#[error_code]
pub enum CoverError {
    #[msg("the finding is not final yet, or is not this policy's case")]
    NotActionable,
    #[msg("bad option")]
    BadOption,
}

#[program]
pub mod example_insurance {
    use super::*;

    pub fn create_policy(ctx: Context<CreatePolicy>, id: u64, case: Pubkey, trigger_option: u8, coverage: u64, premium: u64, min_grade: u8, allow_attested: bool) -> Result<()> {
        require!(trigger_option < 6, CoverError::BadOption);
        let p = &mut ctx.accounts.policy;
        p.insurer = ctx.accounts.insurer.key();
        p.insured = ctx.accounts.insured.key();
        p.case = case;
        p.id = id;
        p.trigger_option = trigger_option;
        p.coverage = coverage;
        p.min_grade = min_grade;
        p.allow_attested = allow_attested;
        p.bump = ctx.bumps.policy;
        let sys = ctx.accounts.system_program.key();
        anchor_lang::system_program::transfer(CpiContext::new(sys, anchor_lang::system_program::Transfer { from: ctx.accounts.insurer.to_account_info(), to: ctx.accounts.policy.to_account_info() }), coverage)?;
        anchor_lang::system_program::transfer(CpiContext::new(sys, anchor_lang::system_program::Transfer { from: ctx.accounts.insured.to_account_info(), to: ctx.accounts.insurer.to_account_info() }), premium)?;
        Ok(())
    }

    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        let p = &ctx.accounts.policy;
        let slot = Clock::get()?.slot;
        let pays = match require_final(&ctx.accounts.finding, &p.case, slot, Accept { min_grade: p.min_grade, allow_attested: p.allow_attested }) {
            Ok(option) => option == p.trigger_option,
            Err(FindingError::NoFinding) => false,
            Err(e) => {
                msg!("cover: cannot act yet: {:?}", e);
                return err!(CoverError::NotActionable);
            }
        };
        invoke::cite(&ctx.accounts.finding_config, &ctx.accounts.finding, &ctx.accounts.instructions, &ctx.accounts.finding_program)?;
        let to = if pays { ctx.accounts.insured.to_account_info() } else { ctx.accounts.insurer.to_account_info() };
        let amount = p.coverage;
        **ctx.accounts.policy.to_account_info().try_borrow_mut_lamports()? -= amount;
        **to.try_borrow_mut_lamports()? += amount;
        msg!("cover {} resolved: coverage to the {}", p.id, if pays { "insured" } else { "insurer" });
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Policy {
    pub insurer: Pubkey,
    pub insured: Pubkey,
    pub case: Pubkey,
    pub id: u64,
    pub coverage: u64,
    pub trigger_option: u8,
    pub min_grade: u8,
    /// accept attested seats (votes under a bond, no proof of a model call: FF-10); false = sealed seats only
    pub allow_attested: bool,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct CreatePolicy<'info> {
    #[account(mut)]
    pub insurer: Signer<'info>,
    #[account(mut)]
    pub insured: Signer<'info>,
    #[account(init, payer = insurer, space = 8 + Policy::INIT_SPACE, seeds = [b"policy", insurer.key().as_ref(), &id.to_le_bytes()], bump)]
    pub policy: Account<'info, Policy>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(mut, close = insurer, has_one = insurer, has_one = insured, seeds = [b"policy", insurer.key().as_ref(), &policy.id.to_le_bytes()], bump = policy.bump)]
    pub policy: Account<'info, Policy>,
    /// CHECK: checked by finding_cpi::require_final (owner, discriminator, PDA of the policy's case)
    pub finding: UncheckedAccount<'info>,
    /// CHECK: receives the coverage or the rest
    #[account(mut)]
    pub insurer: UncheckedAccount<'info>,
    /// CHECK: receives the coverage on the trigger option
    #[account(mut)]
    pub insured: UncheckedAccount<'info>,
    /// CHECK: the finding program's Config (checked by the finding program in `cite`)
    #[account(mut)]
    pub finding_config: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar (checked by the finding program)
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the finding program
    #[account(address = finding_cpi::ID)]
    pub finding_program: UncheckedAccount<'info>,
}
