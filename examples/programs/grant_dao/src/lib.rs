//! Example (Anchor): a grant DAO that releases each milestone's tranche only on a final finding. The DAO funds a grant with up to
//! four tranches; for each milestone it states a case ("Does the record show milestone N delivered as specified?", A = yes) and
//! attaches it. `release` reads the Finding with `finding_cpi::require_final`, cites it, pays the tranche to the grantee on A, or
//! returns it to the DAO on any other final outcome, and marks the milestone done either way.

use anchor_lang::prelude::*;
use finding_cpi::{invoke, require_final, FindingError, Policy};

declare_id!("DfDQgf99mLBh3tk2YpCJo3ymiBVGgmMmT7iwcWfqKTV8");

pub const MAX_TRANCHES: usize = 4;
pub const PENDING: u8 = 0;
pub const PAID: u8 = 1;
pub const RETURNED: u8 = 2;

#[error_code]
pub enum GrantError {
    #[msg("bad milestone")]
    BadMilestone,
    #[msg("the milestone has no case, is done, or its finding is not final")]
    NotActionable,
}

#[program]
pub mod example_grant_dao {
    use super::*;

    pub fn create_grant(ctx: Context<CreateGrant>, id: u64, grantee: Pubkey, tranches: Vec<u64>, min_grade: u8, allow_attested: bool) -> Result<()> {
        require!(!tranches.is_empty() && tranches.len() <= MAX_TRANCHES, GrantError::BadMilestone);
        let total: u64 = tranches.iter().sum();
        let g = &mut ctx.accounts.grant;
        g.dao = ctx.accounts.dao.key();
        g.grantee = grantee;
        g.id = id;
        g.n = tranches.len() as u8;
        for (i, t) in tranches.iter().enumerate() {
            g.tranches[i] = *t;
        }
        g.min_grade = min_grade;
        g.allow_attested = allow_attested;
        g.bump = ctx.bumps.grant;
        anchor_lang::system_program::transfer(CpiContext::new(ctx.accounts.system_program.key(), anchor_lang::system_program::Transfer { from: ctx.accounts.dao.to_account_info(), to: ctx.accounts.grant.to_account_info() }), total)
    }

    pub fn attach_case(ctx: Context<Attach>, milestone: u8, case: Pubkey) -> Result<()> {
        let g = &mut ctx.accounts.grant;
        let m = milestone as usize;
        require!(m < g.n as usize && g.state[m] == PENDING && g.cases[m] == Pubkey::default(), GrantError::BadMilestone);
        g.cases[m] = case;
        Ok(())
    }

    pub fn release(ctx: Context<Release>, milestone: u8) -> Result<()> {
        let g = &ctx.accounts.grant;
        let m = milestone as usize;
        require!(m < g.n as usize && g.state[m] == PENDING && g.cases[m] != Pubkey::default(), GrantError::NotActionable);
        let delivered = match require_final(&ctx.accounts.finding, &g.cases[m], Clock::get()?.slot, Policy { min_grade: g.min_grade, allow_attested: g.allow_attested }) {
            Ok(option) => option == 0,
            Err(FindingError::NoFinding) => false,
            Err(e) => {
                msg!("grant: cannot act yet: {:?}", e);
                return err!(GrantError::NotActionable);
            }
        };
        invoke::cite(&ctx.accounts.finding_config, &ctx.accounts.finding, &ctx.accounts.instructions, &ctx.accounts.finding_program)?;
        let amount = g.tranches[m];
        let to = if delivered { ctx.accounts.grantee.to_account_info() } else { ctx.accounts.dao.to_account_info() };
        **ctx.accounts.grant.to_account_info().try_borrow_mut_lamports()? -= amount;
        **to.try_borrow_mut_lamports()? += amount;
        ctx.accounts.grant.state[m] = if delivered { PAID } else { RETURNED };
        msg!("grant milestone {}: tranche {}", milestone, if delivered { "paid to the grantee" } else { "returned to the DAO" });
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Grant {
    pub dao: Pubkey,
    pub grantee: Pubkey,
    pub id: u64,
    pub n: u8,
    pub tranches: [u64; MAX_TRANCHES],
    pub cases: [Pubkey; MAX_TRANCHES],
    pub state: [u8; MAX_TRANCHES],
    pub min_grade: u8,
    /// accept attested seats (votes under a bond, no proof of a model call: FF-10); false = sealed seats only
    pub allow_attested: bool,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct CreateGrant<'info> {
    #[account(mut)]
    pub dao: Signer<'info>,
    #[account(init, payer = dao, space = 8 + Grant::INIT_SPACE, seeds = [b"grant", dao.key().as_ref(), &id.to_le_bytes()], bump)]
    pub grant: Account<'info, Grant>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Attach<'info> {
    pub dao: Signer<'info>,
    #[account(mut, has_one = dao)]
    pub grant: Account<'info, Grant>,
}

#[derive(Accounts)]
pub struct Release<'info> {
    #[account(mut, has_one = dao, has_one = grantee, seeds = [b"grant", dao.key().as_ref(), &grant.id.to_le_bytes()], bump = grant.bump)]
    pub grant: Account<'info, Grant>,
    /// CHECK: checked by finding_cpi::require_final
    pub finding: UncheckedAccount<'info>,
    /// CHECK: gets a returned tranche
    #[account(mut)]
    pub dao: UncheckedAccount<'info>,
    /// CHECK: gets a paid tranche
    #[account(mut)]
    pub grantee: UncheckedAccount<'info>,
    /// CHECK: the finding program's Config
    #[account(mut)]
    pub finding_config: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the finding program
    #[account(address = finding_cpi::ID)]
    pub finding_program: UncheckedAccount<'info>,
}
