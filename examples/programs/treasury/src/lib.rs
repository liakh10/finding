//! Example (Anchor): an AI coin's treasury that spends only on a finding. The coin's agent proposes a spend (to, amount) and
//! attaches the case that reviews it ("Does this spend match the treasury policy quoted in the record?", A = approve); anyone may
//! `execute` once the finding is final: A sends the amount, anything else (another option, no finding) rejects the proposal.
//! The agent key alone can never move the treasury.

use anchor_lang::prelude::*;
use finding_cpi::{invoke, require_final, FindingError, Policy};

declare_id!("BrfqbcKi1H4RR6qheyqyH34mjhD8kYtCqShLdnfQqNmA");

pub const OPEN: u8 = 0;
pub const SPENT: u8 = 1;
pub const REJECTED: u8 = 2;

#[error_code]
pub enum TreasuryError {
    #[msg("the proposal is closed, or its finding is not final")]
    NotActionable,
    #[msg("the treasury cannot cover this amount")]
    Short,
}

#[program]
pub mod example_treasury {
    use super::*;

    pub fn init_treasury(ctx: Context<InitTreasury>, min_grade: u8, allow_attested: bool) -> Result<()> {
        let t = &mut ctx.accounts.treasury;
        t.agent = ctx.accounts.agent.key();
        t.min_grade = min_grade;
        t.allow_attested = allow_attested;
        t.bump = ctx.bumps.treasury;
        Ok(())
    }

    pub fn propose(ctx: Context<Propose>, id: u64, to: Pubkey, amount: u64, case: Pubkey) -> Result<()> {
        let p = &mut ctx.accounts.proposal;
        p.treasury = ctx.accounts.treasury.key();
        p.id = id;
        p.to = to;
        p.amount = amount;
        p.case = case;
        p.state = OPEN;
        p.bump = ctx.bumps.proposal;
        Ok(())
    }

    pub fn execute(ctx: Context<Execute>) -> Result<()> {
        let p = &ctx.accounts.proposal;
        require!(p.state == OPEN, TreasuryError::NotActionable);
        let approved = match require_final(&ctx.accounts.finding, &p.case, Clock::get()?.slot, Policy { min_grade: ctx.accounts.treasury.min_grade, allow_attested: ctx.accounts.treasury.allow_attested }) {
            Ok(option) => option == 0,
            Err(FindingError::NoFinding) => false,
            Err(e) => {
                msg!("treasury: cannot act yet: {:?}", e);
                return err!(TreasuryError::NotActionable);
            }
        };
        invoke::cite(&ctx.accounts.finding_config, &ctx.accounts.finding, &ctx.accounts.instructions, &ctx.accounts.finding_program)?;
        let amount = p.amount;
        if approved {
            let t = ctx.accounts.treasury.to_account_info();
            let keep = Rent::get()?.minimum_balance(t.data_len());
            require!(t.lamports() >= keep + amount, TreasuryError::Short);
            **t.try_borrow_mut_lamports()? -= amount;
            **ctx.accounts.to.try_borrow_mut_lamports()? += amount;
        }
        ctx.accounts.proposal.state = if approved { SPENT } else { REJECTED };
        msg!("treasury proposal {}: {}", ctx.accounts.proposal.id, if approved { "spent" } else { "rejected" });
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Treasury {
    pub agent: Pubkey,
    pub min_grade: u8,
    /// accept attested seats (votes under a bond, no proof of a model call: FF-10); false = sealed seats only
    pub allow_attested: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub treasury: Pubkey,
    pub id: u64,
    pub to: Pubkey,
    pub amount: u64,
    pub case: Pubkey,
    pub state: u8,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitTreasury<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(init, payer = agent, space = 8 + Treasury::INIT_SPACE, seeds = [b"treasury", agent.key().as_ref()], bump)]
    pub treasury: Account<'info, Treasury>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct Propose<'info> {
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(has_one = agent, seeds = [b"treasury", agent.key().as_ref()], bump = treasury.bump)]
    pub treasury: Account<'info, Treasury>,
    #[account(init, payer = agent, space = 8 + Proposal::INIT_SPACE, seeds = [b"proposal", treasury.key().as_ref(), &id.to_le_bytes()], bump)]
    pub proposal: Account<'info, Proposal>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Execute<'info> {
    #[account(mut, seeds = [b"treasury", treasury.agent.as_ref()], bump = treasury.bump)]
    pub treasury: Account<'info, Treasury>,
    #[account(mut, has_one = treasury, has_one = to, seeds = [b"proposal", treasury.key().as_ref(), &proposal.id.to_le_bytes()], bump = proposal.bump)]
    pub proposal: Account<'info, Proposal>,
    /// CHECK: checked by finding_cpi::require_final
    pub finding: UncheckedAccount<'info>,
    /// CHECK: the recipient named in the proposal
    #[account(mut)]
    pub to: UncheckedAccount<'info>,
    /// CHECK: the finding program's Config
    #[account(mut)]
    pub finding_config: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the finding program
    #[account(address = finding_cpi::ID)]
    pub finding_program: UncheckedAccount<'info>,
}
