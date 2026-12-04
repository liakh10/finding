//! Finding of Fact (`finding`): an on-chain bench of AI models.
//!
//! Any program, wallet or agent states a case (`ask`): a question, its options and an optional record (written to a `Record`
//! account first), a bench of named models (templates) and a standard of proof. Clerks answer each seat: the seat's designated clerk
//! commits a secret salt (`take_seat`), calls the named model through an Apostille notary with the seat's exact request, and posts the
//! sealed receipt with the canonical response (`post_sealed_answer`). The program checks the receipt by CPI (`apostille::verify`),
//! rebuilds the request from the template and the escaped prompt it wrote at `ask`, hashes the response against the seal and reads
//! the option the model chose. `tally` writes the `Finding` any program reads. Anyone sends a finding to the Full Court with a stake
//! (`request_review`); cherry-picked seats are provable (`prove_cherry_pick`). Bytes and rules: CONTRACT.md §0-§7.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{invoke_signed, set_return_data};

pub mod apostille;
pub mod bytes;
pub mod errors;
pub mod events;
pub mod ext;
pub mod state;

use bytes::*;
use errors::FindingError as E;
use events::*;
use state::*;

declare_id!("spgDoTVEkwvR5R75zziFkJChEVTvT1ifxaKXrcNS42p");

fn now() -> Result<u64> {
    Ok(Clock::get()?.slot)
}
fn bit(p: u16) -> u16 {
    1u16 << p
}
fn provider_ok(p: u16) -> bool {
    (1..PROVIDERS as u16).contains(&p)
}
fn court(code: u8) -> bool {
    code >= COURT
}

/// The seat behind a seat code: 0..8 the case's, 16..24 the review's.
fn seat_mut<'a>(case: &'a mut Case, review: Option<&'a mut Review>, code: u8) -> Result<&'a mut Seat> {
    if court(code) {
        let r = review.ok_or(E::BadSeat)?;
        r.seats.get_mut((code - COURT) as usize).ok_or(error!(E::BadSeat))
    } else {
        case.seats.get_mut(code as usize).ok_or(error!(E::BadSeat))
    }
}

/// A2-01/FF-36: the hash a draw uses: the SlotHashes entry of the first held slot >= target (a slot fixed before anyone sees it);
/// the draw itself reads the roll as it was at that slot (roll_prefix), so no join or leave after it moves anything. Once that slot
/// left SlotHashes: the late seed fixed at ask (FF-25).
fn draw_hash(sh: &AccountInfo, target: u64, late: &[u8; 32]) -> Result<[u8; 32]> {
    match ext::seed_from(sh, target)? {
        ext::Seed::Ready(h) => Ok(h),
        ext::Seed::NotYet => err!(E::BadSlotHashes),
        ext::Seed::FellOut => Ok(*late),
    }
}

/// The clerk designated for a sealed seat now (phase p = (slot - assigned) / designated_slots, k = p mod 64), from the fixed seed.
/// One designation (FF-36 + liveness): the roll as it was at slot `t` (the entries created before t); tries i = 0..DRAW_TRIES-1 of
/// draw_try(h, case, seat, k, i): an entry off the roll at t (left before t), one (re)joined at or after t (its state at t is not
/// kept, R4-02) or one in `exclude` tries again; an entry on the roll at t whose clerk left since designates nobody; all tries missing
/// designates nobody. R4-01: each try reads one entry from a page checked once per instruction (ext::Roll).
fn pick(roll: &ext::Roll, h: &[u8; 32], case: &Pubkey, code: u8, k: u8, t: u64, n: u32, exclude: &[Pubkey]) -> Result<Option<Pubkey>> {
    // R3-03: the caller names n (the entries created before t); the program checks it in O(1)
    let total = roll.total;
    require!(n <= total && (n == 0 || roll.created(n - 1)? < t) && (n == total || roll.created(n)? >= t), E::BadRoll);
    if n == 0 {
        return Ok(None);
    }
    let c = case.to_bytes();
    for i in 0..DRAW_TRIES {
        let idx = draw_try(h, &c, code, k, i, n);
        let (joined, left, key) = roll.entry(idx)?;
        if joined >= t {
            continue; // R4-02: (re)joined at or after t: not known to be on the roll at t: try again (a rejoin never empties a phase)
        }
        if left != 0 && left < t {
            continue; // off the roll at t: try again
        }
        if left != 0 {
            return Ok(None); // on the roll at t, left since: nobody this phase (a leave hands the seat to nobody)
        }
        if exclude.contains(&key) {
            continue;
        }
        return Ok(Some(key));
    }
    Ok(None)
}
/// The clerk designated for a sealed seat in phase p (k = p mod 64).
fn designated_sealed(roll: &ext::Roll, seed: &[u8; 32], case: &Pubkey, code: u8, phase: u64, t: u64, n: u32) -> Result<Option<Pubkey>> {
    pick(roll, seed, case, code, (phase % 64) as u8, t, n, &[])
}
/// The attested pair of phase p (k = 64 + 2(p mod 32) and the next k, the second never the first), or the third (k = 192 + p mod 64,
/// never a committer).
fn designated_attested(roll: &ext::Roll, seed: &[u8; 32], case: &Pubkey, code: u8, phase: u64, third: bool, exclude: &[Pubkey], t: u64, n: u32) -> Result<[Option<Pubkey>; 2]> {
    if third {
        return Ok([pick(roll, seed, case, code, 192 + (phase % 64) as u8, t, n, exclude)?, None]);
    }
    let k = 64 + 2 * (phase % 32) as u8;
    let a = pick(roll, seed, case, code, k, t, n, &[])?;
    let b = pick(roll, seed, case, code, k + 1, t, n, a.as_slice())?;
    Ok([a, b])
}

/// Take a clerk off a provider's roll: its entry keeps its key and gets the slot it left (nothing moves).
fn roll_remove<'info>(k: &mut Clerk, provider: u16, pages: &'info [AccountInfo<'info>]) -> Result<()> {
    // FF-36: entries never move
    let pi = provider as usize;
    let p0 = ext::find_page(pages, provider, 0)?;
    let total = ext::roll_u32(p0, ROLL_TOTAL_AT)?;
    let pos = k.roll_pos[pi];
    require!(k.caps & bit(provider) != 0 && pos != NO_POS && pos < total, E::ClerkState);
    let page = ext::find_page(pages, provider, (pos as usize / ROLL_PAGE) as u16)?;
    require_keys_eq!(ext::roll_key(page, pos as usize % ROLL_PAGE)?, k.key, E::WrongClerk);
    // the key stays (left != 0 marks the entry off the roll); exit_clerk puts the entry on the free list (R5-01)
    ext::roll_set_left(page, pos as usize % ROLL_PAGE, Clock::get()?.slot)?;
    ext::roll_changed(p0, Clock::get()?.slot)?;
    k.caps &= !bit(provider); // FF-38: the entry stays the clerk's (roll_pos kept) for a later rejoin
    Ok(())
}

/// A2-02/R2-03: a phase taker that posted nothing (and did not release the seat) pays max(bond * miss_bps, the seat fee), at most its
/// bond, to the Review Fund. Its Clerk address must be among `accs` (an account really gone pays nothing).
fn charge_taker<'info>(accs: &'info [AccountInfo<'info>], taker: &Pubkey, fee: u64, miss_bps: u64, fund: &AccountInfo<'info>) -> Result<u64> {
    let addr = Pubkey::find_program_address(&[CLERK_SEED, taker.as_ref()], &crate::ID).0;
    let a = accs.iter().find(|a| a.key() == addr).ok_or(E::WrongClerk)?;
    if *a.owner != crate::ID || a.data_is_empty() {
        return Ok(0);
    }
    let mut k: Account<Clerk> = Account::try_from(a)?;
    let charge = mul_bps(k.bond, miss_bps).max(fee).min(k.bond);
    ext::shift(a, fund, charge)?;
    k.bond -= charge;
    k.misses += 1;
    k.exit(&crate::ID)?;
    Ok(charge)
}

fn pay_crank<'info>(from: &AccountInfo<'info>, escrow: &mut u64, cranker: &AccountInfo<'info>, fee: u64) -> Result<u64> {
    let f = fee.min(*escrow);
    ext::shift(from, cranker, f)?;
    *escrow -= f;
    Ok(f)
}

/// Re-reads a case's seats into its Finding (tally rules over the full bench weight, FF-05).
fn write_tally(case: &Case, f: &mut Finding) -> Tally {
    let seats: Vec<(u16, u8, u8)> = case.seats.iter().map(|s| (s.weight, if s.votes() { s.option } else { NONE }, s.grade)).collect();
    let t = bytes::tally(&seats, case.standard, case.min_seats);
    f.option = t.option;
    f.votes = t.weights;
    f.seated_weight = t.seated;
    f.answered = t.answered;
    f.grade = t.lowest;
    t
}

#[program]
pub mod finding {
    use super::*;

    /* ================= governance ================= */

    /// The upgrade authority makes the config: admin = dev = itself, the launch parameters, the Apostille program id and the
    /// cluster's genesis hash (`domain`, bound into every seat salt), and the two pools.
    pub fn init_config(ctx: Context<InitConfig>, apostille_program: Pubkey, domain: [u8; 32]) -> Result<()> {
        let auth = ext::upgrade_authority(&ctx.accounts.program_data, &crate::ID)?;
        require!(auth == Some(ctx.accounts.admin.key()), E::NotUpgradeAuthority);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.dev = ctx.accounts.admin.key();
        c.apostille_program = apostille_program;
        c.domain = domain;
        c.root_mint = Pubkey::default();
        c.params = Params::launch();
        c.bump = ctx.bumps.config;
        ctx.accounts.review_fund.kind = POOL_REVIEW_FUND;
        ctx.accounts.review_fund.bump = ctx.bumps.review_fund;
        ctx.accounts.treasury.kind = POOL_TREASURY;
        ctx.accounts.treasury.bump = ctx.bumps.treasury;
        emit!(ConfigInitialized { admin: c.admin, dev: c.dev, apostille_program, domain });
        Ok(())
    }

    pub fn set_params(ctx: Context<Admin>, params: Params) -> Result<()> {
        require!(params.valid(), E::BadParams);
        ctx.accounts.config.params = params;
        emit!(ParamsSet { by: ctx.accounts.admin.key() });
        Ok(())
    }

    /// bit 0: no new cases, bit 1: no new clerks or capabilities, bit 2: no new reviews
    pub fn set_paused(ctx: Context<Admin>, flags: u8) -> Result<()> {
        require!(flags < 8, E::BadParams);
        ctx.accounts.config.paused = flags;
        emit!(PausedSet { flags });
        Ok(())
    }

    /// The root coin ($FACT): a payer whose passed token account holds holder_threshold whole tokens pays no court fee.
    pub fn set_root_mint(ctx: Context<SetRootMint>) -> Result<()> {
        let d = ext::mint_decimals(&ctx.accounts.mint).ok_or(E::BadMint)?;
        let c = &mut ctx.accounts.config;
        c.root_mint = ctx.accounts.mint.key();
        c.root_decimals = d;
        emit!(RootMintSet { mint: c.root_mint, decimals: d });
        Ok(())
    }

    /// A template's fixed bytes are written in chunks (`write_template`), then `publish_template` checks them against `hash` (the
    /// PDA seed) and starts the public notice.
    #[allow(clippy::too_many_arguments)]
    pub fn propose_template(ctx: Context<ProposeTemplate>, hash: [u8; 32], provider: u16, endpoint: u16, model: Vec<u8>, max_tokens: u32, prefix_len: u32, body_len: u32, locator: Vec<u8>, stop_ok: Vec<u8>, close: Vec<u8>) -> Result<()> {
        require!(!ctx.accounts.config.closing, E::Closing);
        require!(provider_ok(provider) && (1..=4).contains(&endpoint), E::BadTemplate);
        require!(!model.is_empty() && model.len() <= MODEL_MAX, E::BadTemplate);
        require!(prefix_len <= body_len && body_len as usize <= TEMPLATE_BODY_MAX && prefix_len > 0 && max_tokens > 0, E::BadTemplate);
        require!(!locator.is_empty() && locator.len() <= LOCATOR_MAX && !stop_ok.is_empty() && stop_ok.len() <= STOP_MAX && close.len() <= STOP_MAX, E::BadTemplate);
        let t = &mut ctx.accounts.template;
        t.hash = hash;
        t.provider = provider;
        t.endpoint = endpoint;
        t.model = model;
        t.max_tokens = max_tokens;
        t.prefix_len = prefix_len;
        t.body = vec![0u8; body_len as usize];
        t.locator = locator;
        t.stop_ok = stop_ok;
        t.close = close;
        t.status = T_DRAFTING;
        t.bump = ctx.bumps.template;
        ctx.accounts.config.counters.templates += 1;
        Ok(())
    }

    pub fn write_template(ctx: Context<EditTemplate>, offset: u32, bytes: Vec<u8>) -> Result<()> {
        let t = &mut ctx.accounts.template;
        require!(t.status == T_DRAFTING, E::TemplateState);
        let end = (offset as usize).checked_add(bytes.len()).ok_or(E::Overflow)?;
        require!(end <= t.body.len(), E::BadTemplate);
        t.body[offset as usize..end].copy_from_slice(&bytes);
        Ok(())
    }

    pub fn publish_template(ctx: Context<EditTemplate>) -> Result<()> {
        let notice = ctx.accounts.config.params.notice_delay;
        let key = ctx.accounts.template.key();
        let t = &mut ctx.accounts.template;
        require!(t.status == T_DRAFTING, E::TemplateState);
        let h = template_hash(t.provider, t.endpoint, &t.model, t.max_tokens, t.prefix(), t.suffix(), &t.locator, &t.stop_ok, &t.close);
        require!(h == t.hash, E::BadTemplate);
        t.status = T_PROPOSED;
        t.active_after_slot = now()? + notice;
        emit!(TemplateProposed { template: key, hash: h, provider_id: t.provider, endpoint_id: t.endpoint, model: String::from_utf8_lossy(&t.model).into_owned(), max_tokens: t.max_tokens, active_after_slot: t.active_after_slot });
        Ok(())
    }

    /// Permissionless once the notice passed.
    pub fn activate_template(ctx: Context<ActivateTemplate>) -> Result<()> {
        let t = &mut ctx.accounts.template;
        require!(t.status == T_PROPOSED, E::TemplateState);
        require!(now()? >= t.active_after_slot, E::TooEarly);
        t.status = T_ACTIVE;
        emit!(TemplateActivated { template: ctx.accounts.template.key() });
        Ok(())
    }

    /// No new bench may use a retired template; benches that hold it are retired separately.
    pub fn retire_template(ctx: Context<EditTemplate>) -> Result<()> {
        let t = &mut ctx.accounts.template;
        require!(t.status != T_RETIRED, E::TemplateState);
        t.status = T_RETIRED;
        emit!(TemplateRetired { template: ctx.accounts.template.key() });
        Ok(())
    }

    /// The bench's seats are the templates passed as remaining accounts, in order.
    #[allow(clippy::too_many_arguments)]
    pub fn propose_bench<'info>(ctx: Context<'info, ProposeBench<'info>>, id: u16, name: Vec<u8>, weights: Vec<u16>, fees: Vec<u64>, min_grade: u8, mode: u8, min_seats: u8, require_witnessed: bool, review_bench: u16) -> Result<()> {
        require!(!ctx.accounts.config.closing, E::Closing);
        let n = ctx.remaining_accounts.len();
        require!((1..=MAX_SEATS).contains(&n) && weights.len() == n && fees.len() == n, E::BadBench);
        require!(!name.is_empty() && name.len() <= NAME_MAX && core::str::from_utf8(&name).is_ok(), E::BadBench);
        require!(min_grade <= 2 && mode <= MODE_ATTESTED && min_seats >= 1 && min_seats as usize <= n, E::BadBench);
        require!(id != NO_BENCH, E::BadBench);
        let mut seats = Vec::with_capacity(n);
        let mut templates = Vec::with_capacity(n);
        for (i, a) in ctx.remaining_accounts.iter().enumerate() {
            let t: Account<Template> = Account::try_from(a)?;
            require!(t.status == T_PROPOSED || t.status == T_ACTIVE, E::TemplateState);
            require!(weights[i] >= 1 && weights[i] <= 100 && fees[i] > 0 && fees[i] <= 10 * LAMPORTS_PER_SOL, E::BadBench);
            seats.push(BenchSeat { template: a.key(), provider: t.provider, weight: weights[i], fee: fees[i] });
            templates.push(a.key());
        }
        let notice = ctx.accounts.config.params.notice_delay;
        let b = &mut ctx.accounts.bench;
        b.id = id;
        b.name = name.clone();
        b.seats = seats;
        b.min_grade = min_grade;
        b.mode = mode;
        b.min_seats = min_seats;
        b.require_witnessed = require_witnessed;
        b.review_bench = review_bench;
        b.status = T_PROPOSED;
        b.active_after_slot = now()? + notice;
        b.bump = ctx.bumps.bench;
        ctx.accounts.config.counters.benches += 1;
        emit!(BenchProposed { bench_id: id, name: String::from_utf8_lossy(&name).into_owned(), templates, weights, seat_fees: fees, min_grade, mode, min_seats, require_witnessed, review_bench, active_after_slot: b.active_after_slot });
        Ok(())
    }

    /// Permissionless once the notice passed and every template of the bench is active (passed in seat order).
    pub fn activate_bench<'info>(ctx: Context<'info, ActivateBench<'info>>) -> Result<()> {
        let b = &mut ctx.accounts.bench;
        require!(b.status == T_PROPOSED, E::BenchState);
        require!(now()? >= b.active_after_slot, E::TooEarly);
        require!(ctx.remaining_accounts.len() == b.seats.len(), E::BadBench);
        for (s, a) in b.seats.iter().zip(ctx.remaining_accounts.iter()) {
            require_keys_eq!(a.key(), s.template, E::BadBench);
            let t: Account<Template> = Account::try_from(a)?;
            require!(t.status == T_ACTIVE, E::TemplateState);
        }
        b.status = T_ACTIVE;
        emit!(BenchActivated { bench_id: b.id });
        Ok(())
    }

    pub fn retire_bench(ctx: Context<EditBench>) -> Result<()> {
        let b = &mut ctx.accounts.bench;
        require!(b.status != T_RETIRED, E::BenchState);
        b.status = T_RETIRED;
        emit!(BenchRetired { bench_id: b.id });
        Ok(())
    }

    pub fn withdraw_treasury(ctx: Context<WithdrawTreasury>, amount: u64) -> Result<()> {
        let t = ctx.accounts.treasury.to_account_info();
        require!(amount <= ext::above_rent(&t)?, E::Overflow);
        ext::shift(&t, &ctx.accounts.dev.to_account_info(), amount)?;
        ctx.accounts.treasury.outflow += amount;
        emit!(TreasuryWithdrawn { to: ctx.accounts.dev.key(), amount });
        Ok(())
    }

    /* ================= clerks ================= */

    /// A page of a provider's roll (anyone pays its rent; page 0 first, then each page once the previous is full).
    pub fn open_roll(ctx: Context<OpenRoll>, provider: u16, page: u16) -> Result<()> {
        require!(!ctx.accounts.config.closing, E::Closing);
        require!(provider_ok(provider) && page < ROLL_PAGES, E::BadRoll);
        if page > 0 {
            let prev = ctx.accounts.previous.as_ref().ok_or(E::MissingRoll)?;
            ext::roll_check(prev, provider, page - 1)?;
            require!(ext::roll_u32(prev, ROLL_LEN_AT)? as usize == ROLL_PAGE, E::RollFull);
        }
        let mut r = ctx.accounts.roll.load_init()?;
        r.provider = provider;
        r.page = page;
        r.bump = ctx.bumps.roll;
        r.free = NO_POS; // R5-01: the free list starts empty (read on page 0 only)
        drop(r);
        ctx.accounts.config.counters.rolls += 1;
        emit!(RollOpened { provider, page });
        Ok(())
    }

    /// A clerk key registers with its bond (held in the Clerk account); `owner` gets the bond and the earnings back.
    pub fn register_clerk(ctx: Context<RegisterClerk>, owner: Pubkey, bond: u64, region: u16) -> Result<()> {
        let c = &ctx.accounts.config;
        require!(!c.closing, E::Closing);
        require!(c.paused & PAUSE_CLERKS == 0, E::Paused);
        require!(bond >= c.params.clerk_bond_sealed, E::LowBond);
        // A2-17: the owner signs (so it is a key someone holds, never a reserved address) and is a system-owned wallet
        let o = &ctx.accounts.owner_account;
        require_keys_eq!(o.key(), owner, E::WrongRecipient);
        require!(*o.owner == anchor_lang::solana_program::system_program::ID && !o.executable, E::WrongRecipient);
        ext::pay_system(&ctx.accounts.key.to_account_info(), &ctx.accounts.clerk.to_account_info(), &ctx.accounts.system_program.to_account_info(), bond)?;
        let k = &mut ctx.accounts.clerk;
        k.key = ctx.accounts.key.key();
        k.owner = owner;
        k.bond = bond;
        k.region = region;
        k.status = K_ACTIVE;
        k.roll_pos = [NO_POS; PROVIDERS];
        k.registered_slot = now()?;
        k.bump = ctx.bumps.clerk;
        ctx.accounts.config.counters.clerks += 1;
        emit!(ClerkRegistered { clerk: k.key, owner, bond, region });
        Ok(())
    }

    /// Join or leave (off: the entry stays the clerk's with its left slot; nothing moves, FF-36) a provider's roll. A first join
    /// takes the head of the roll's free list (R5-01) and appends only when the list is empty; a rejoin reuses the clerk's own entry.
    /// `reuse` is a check only: NO_POS, or the position the client expects (the free head / its own entry).
    /// Remaining accounts: page 0, and the page of the entry (its own, the free head's, or the append page), writable.
    pub fn set_cap<'info>(ctx: Context<'info, SetCap<'info>>, provider: u16, on: bool, reuse: u32) -> Result<()> {
        require!(provider_ok(provider), E::BadProvider);
        let cfg = &ctx.accounts.config;
        let k = &mut ctx.accounts.clerk;
        let pages = ctx.remaining_accounts;
        let p0 = ext::find_page(pages, provider, 0)?;
        let total = ext::roll_u32(p0, ROLL_TOTAL_AT)?;
        let pi = provider as usize;
        let slot = now()?;
        require!(k.cap_slot[pi] == 0 || slot >= k.cap_slot[pi] + floors::CAP_GAP, E::TooEarly);
        k.cap_slot[pi] = slot;
        if on {
            require!(!cfg.closing, E::Closing);
            require!(cfg.paused & PAUSE_CLERKS == 0, E::Paused);
            require!(k.status == K_ACTIVE && k.cheats == 0, E::ClerkState);
            require!(k.bond >= cfg.params.clerk_bond_sealed, E::LowBond);
            require!(k.caps & bit(provider) == 0, E::ClerkState);
            if k.roll_pos[pi] != NO_POS {
                // FF-38: one entry per Clerk account for its life: a rejoin reuses it (no roll growth from churn)
                require!(reuse == NO_POS || reuse == k.roll_pos[pi], E::BadRoll);
                let pos = k.roll_pos[pi] as usize;
                let page = ext::find_page(pages, provider, (pos / ROLL_PAGE) as u16)?;
                ext::roll_set_key(page, pos % ROLL_PAGE, &k.key)?;
                ext::roll_set_u32_at(page, ROLL_JOINED_AT, pos % ROLL_PAGE, slot)?;
                ext::roll_set_u32_at(page, ROLL_LEFT_AT, pos % ROLL_PAGE, 0)?;
            } else {
                // R5-01: a first join takes the head of the free list (the entry of a clerk whose account closed) before the roll
                // grows, so the roll never holds more entries than Clerk accounts that were open at once. The entry keeps its
                // `created` slot (the bounds stay ordered) and gets joined = now, so a draw for any earlier slot skips it (R4-02).
                let head = ext::roll_u32(p0, ROLL_FREE_AT)?;
                if head != NO_POS {
                    require!(head < total && (reuse == NO_POS || reuse == head), E::BadRoll);
                    let pos = head as usize;
                    let page = ext::find_page(pages, provider, (pos / ROLL_PAGE) as u16)?;
                    let next = ext::free_next(page, pos % ROLL_PAGE)?;
                    ext::roll_set_key(page, pos % ROLL_PAGE, &k.key)?;
                    ext::roll_set_u32_at(page, ROLL_JOINED_AT, pos % ROLL_PAGE, slot)?;
                    ext::roll_set_u32_at(page, ROLL_LEFT_AT, pos % ROLL_PAGE, 0)?;
                    ext::roll_set_u32(p0, ROLL_FREE_AT, next)?;
                    k.roll_pos[pi] = head;
                } else {
                    require!(reuse == NO_POS, E::BadRoll);
                    let page = ext::find_page(pages, provider, (total as usize / ROLL_PAGE) as u16).map_err(|_| error!(E::RollFull))?;
                    let at = total as usize % ROLL_PAGE;
                    ext::roll_set_key(page, at, &k.key)?;
                    ext::roll_set_u32_at(page, ROLL_CREATED_AT, at, slot)?;
                    ext::roll_set_u32_at(page, ROLL_JOINED_AT, at, slot)?;
                    let len = ext::roll_u32(page, ROLL_LEN_AT)?;
                    ext::roll_set_u32(page, ROLL_LEN_AT, len + 1)?;
                    ext::roll_set_u32(p0, ROLL_TOTAL_AT, total + 1)?;
                    k.roll_pos[pi] = total;
                }
            }
            ext::roll_changed(p0, slot)?;
            k.caps |= bit(provider);
        } else {
            roll_remove(k, provider, pages)?;
        }
        emit!(ClerkCapsSet { clerk: k.key, caps: k.caps });
        Ok(())
    }

    /// Anyone: a clerk that can no longer answer (a proven cherry pick, a bond below clerk_bond_sealed, or exiting) is taken out of a
    /// provider's roll, so no phase is drawn for it. Remaining accounts as for set_cap off.
    pub fn prune_clerk<'info>(ctx: Context<'info, PruneClerk<'info>>, provider: u16) -> Result<()> {
        require!(provider_ok(provider), E::BadProvider);
        let min_bond = ctx.accounts.config.params.clerk_bond_sealed;
        let k = &mut ctx.accounts.clerk;
        require!(k.cheats > 0 || k.bond < min_bond || k.status != K_ACTIVE, E::ClerkState);
        roll_remove(k, provider, ctx.remaining_accounts)?;
        emit!(ClerkCapsSet { clerk: k.key, caps: k.caps });
        Ok(())
    }

    /// Leave every roll first (set_cap off); the bond comes back exit_slots later, and not before the clerk's counted answers can
    /// no longer be reviewed or proven (FF-14).
    pub fn request_exit(ctx: Context<ClerkSelf>) -> Result<()> {
        let exit = ctx.accounts.config.params.exit_slots;
        let k = &mut ctx.accounts.clerk;
        require!(k.status == K_ACTIVE && k.caps == 0, E::ClerkState);
        k.status = K_EXITING;
        k.exit_after_slot = (now()? + exit).max(k.locked_until);
        emit!(ClerkExitRequested { clerk: k.key, exit_after_slot: k.exit_after_slot });
        Ok(())
    }

    /// Permissionless after the exit delay: bond, earnings and rent to the owner. R5-01: the clerk's roll entries go on their rolls'
    /// free lists (the next first join takes them before a roll grows), so recycled bonds cannot pile up departed entries.
    /// Remaining accounts (writable): page 0 and the entry's page of every provider the clerk has an entry in (roll_pos != NO_POS).
    pub fn exit_clerk<'info>(ctx: Context<'info, ExitClerk<'info>>) -> Result<()> {
        let k = &ctx.accounts.clerk;
        require!(k.status == K_EXITING && now()? >= k.exit_after_slot.max(k.locked_until), E::TooEarly);
        let bond = k.bond;
        let key = k.key;
        let pages = ctx.remaining_accounts;
        for (pi, pos) in k.roll_pos.iter().enumerate() {
            if *pos == NO_POS {
                continue;
            }
            let provider = pi as u16;
            let p0 = ext::find_page(pages, provider, 0)?;
            let page = ext::find_page(pages, provider, (*pos as usize / ROLL_PAGE) as u16)?;
            let j = *pos as usize % ROLL_PAGE;
            // the entry is this clerk's for the life of its account and off the roll (request_exit needs caps == 0)
            require_keys_eq!(ext::roll_key(page, j)?, key, E::WrongClerk);
            require!(ext::roll_u32(page, ROLL_LEFT_AT + 4 * j)? != 0, E::ClerkState);
            let head = ext::roll_u32(p0, ROLL_FREE_AT)?;
            {
                let mut d = page.try_borrow_mut_data()?;
                d[ROLL_KEYS_AT + 32 * j..ROLL_KEYS_AT + 32 * j + 32].copy_from_slice(&ext::free_key(head));
            }
            ext::roll_set_u32(p0, ROLL_FREE_AT, *pos)?;
            emit!(RollEntryFreed { provider, pos: *pos, clerk: key });
        }
        ext::close(&ctx.accounts.clerk.to_account_info(), &ctx.accounts.owner.to_account_info())?;
        ctx.accounts.config.counters.clerks -= 1;
        emit!(ClerkExited { clerk: key, bond_returned: bond });
        Ok(())
    }

    /// FZ-17: add to the bond (an attested clerk, or one whose bond a miss or a redraw lowered).
    pub fn top_up_bond(ctx: Context<TopUpBond>, amount: u64) -> Result<()> {
        require!(amount > 0 && ctx.accounts.clerk.status == K_ACTIVE, E::ClerkState);
        ext::pay_system(&ctx.accounts.key.to_account_info(), &ctx.accounts.clerk.to_account_info(), &ctx.accounts.system_program.to_account_info(), amount)?;
        let k = &mut ctx.accounts.clerk;
        k.bond = k.bond.checked_add(amount).ok_or(E::Overflow)?;
        emit!(ClerkRegistered { clerk: k.key, owner: k.owner, bond: k.bond, region: k.region });
        Ok(())
    }

    pub fn claim_clerk(ctx: Context<ClaimClerk>) -> Result<()> {
        let amount = ctx.accounts.clerk.unclaimed;
        ext::shift(&ctx.accounts.clerk.to_account_info(), &ctx.accounts.owner.to_account_info(), amount)?;
        ctx.accounts.clerk.unclaimed = 0;
        emit!(ClerkClaimed { clerk: ctx.accounts.clerk.key, to: ctx.accounts.owner.key(), amount });
        Ok(())
    }

    /* ================= records and cases ================= */

    /// The Record account for (asker, nonce): sized for the Record bytes v1 (`raw_len`) and the escaped prompt `ask` writes
    /// (`prompt_len`, computed by the client from CONTRACT §3); grown by `grow_record` past 10,240 bytes.
    pub fn create_record(ctx: Context<CreateRecord>, nonce: u64, raw_len: u32, prompt_len: u32) -> Result<()> {
        require!(!ctx.accounts.config.closing, E::Closing);
        require!(raw_len as usize <= RAW_MAX && raw_len >= 8 && prompt_len as usize <= PROMPT_MAX && prompt_len > 0, E::BadRecord);
        let asker = ctx.accounts.asker.key();
        let (addr, bump) = Pubkey::find_program_address(&[RECORD_SEED, asker.as_ref(), &nonce.to_le_bytes()], &crate::ID);
        require_keys_eq!(addr, ctx.accounts.record.key(), E::WrongAccount);
        let full = REC_HEAD + raw_len as usize + prompt_len as usize;
        ext::create_pda(&ctx.accounts.payer.to_account_info(), &ctx.accounts.record.to_account_info(), &ctx.accounts.system_program.to_account_info(), &[RECORD_SEED, asker.as_ref(), &nonce.to_le_bytes(), &[bump]], full.min(MAX_ACCOUNT_GROWTH))?;
        let mut d = ctx.accounts.record.try_borrow_mut_data()?;
        d[..8].copy_from_slice(REC_MAGIC);
        d[REC_ASKER..REC_ASKER + 32].copy_from_slice(asker.as_ref());
        d[REC_PAYER..REC_PAYER + 32].copy_from_slice(ctx.accounts.payer.key().as_ref());
        d[REC_NONCE..REC_NONCE + 8].copy_from_slice(&nonce.to_le_bytes());
        d[REC_STATE] = 0;
        d[REC_BUMP] = bump;
        d[REC_RAW_LEN..REC_RAW_LEN + 4].copy_from_slice(&raw_len.to_le_bytes());
        d[REC_PROMPT_LEN..REC_PROMPT_LEN + 4].copy_from_slice(&prompt_len.to_le_bytes());
        drop(d);
        ctx.accounts.config.counters.records += 1;
        Ok(())
    }

    pub fn grow_record(ctx: Context<GrowRecord>, nonce: u64) -> Result<()> {
        let r = &ctx.accounts.record;
        let (raw_len, prompt_len) = record_head(r, None, nonce)?;
        ext::grow(&ctx.accounts.payer.to_account_info(), r, &ctx.accounts.system_program.to_account_info(), REC_HEAD + raw_len + prompt_len)
    }

    pub fn write_record(ctx: Context<WriteRecord>, nonce: u64, offset: u32, bytes: Vec<u8>) -> Result<()> {
        let r = &ctx.accounts.record;
        let (raw_len, _) = record_head(r, Some(&ctx.accounts.asker.key()), nonce)?;
        let end = (offset as usize).checked_add(bytes.len()).ok_or(E::Overflow)?;
        require!(end <= raw_len && REC_HEAD + end <= r.data_len(), E::BadRecord);
        let mut d = r.try_borrow_mut_data()?;
        require!(d[REC_STATE] == 0 && d[REC_PREP] == PREP_NONE, E::BadRecord);
        d[REC_HEAD + offset as usize..REC_HEAD + end].copy_from_slice(&bytes);
        Ok(())
    }

    /// A record never asked: its rent back to its payer.
    pub fn close_record(ctx: Context<CloseRecord>, nonce: u64) -> Result<()> {
        let r = &ctx.accounts.record;
        record_head(r, Some(&ctx.accounts.asker.key()), nonce)?;
        {
            let d = r.try_borrow_data()?;
            require!(d[REC_STATE] == 0, E::BadRecord);
            require!(d[REC_PAYER..REC_PAYER + 32] == ctx.accounts.payer.key().to_bytes(), E::WrongRecipient);
        }
        ext::close(r, &ctx.accounts.payer.to_account_info())?;
        ctx.accounts.config.counters.records -= 1;
        Ok(())
    }

    /// The asker (a program through its PDA signer), after the Record is written and full size, as many times as it takes (FZ-16;
    /// signed, FF-34: nobody else can freeze a record half-written): checks the text rules and writes the
    /// escaped prompt for the case ["case", asker, nonce] in place, at most `max_bytes` of the record text per call (the head on the
    /// first call, the closing fence, the rule and the record hash on the last). No write_record after the first call.
    pub fn prepare_record(ctx: Context<PrepareRecord>, nonce: u64, max_bytes: u32) -> Result<()> {
        let r = &ctx.accounts.record;
        let (raw_len, prompt_len) = record_head(r, Some(&ctx.accounts.asker.key()), nonce)?;
        require!(r.data_len() == REC_HEAD + raw_len + prompt_len, E::BadRecord);
        require!(max_bytes >= 1, E::BadRecord);
        let mut d = r.try_borrow_mut_data()?;
        require!(d[REC_STATE] == 0 && d[REC_PREP] != PREP_READY, E::BadRecord);
        let rd = |d: &[u8], at: usize| u32::from_le_bytes(d[at..at + 4].try_into().unwrap()) as usize;
        let (head, rest) = d.split_at_mut(REC_HEAD);
        let (raw, prompt) = rest.split_at_mut(raw_len);
        let raw: &[u8] = raw;
        let lay = layout(raw).ok_or(E::BadRecord)?;
        if head[REC_PREP] == PREP_NONE {
            let asker = Pubkey::new_from_array(head[REC_ASKER..REC_ASKER + 32].try_into().unwrap());
            let case_key = Pubkey::find_program_address(&[CASE_SEED, asker.as_ref(), &nonce.to_le_bytes()], &crate::ID).0;
            let (mut l, mut g) = (0u8, 0u8);
            require!(scan_text(&raw[lay.question.clone()], Kind::Question, &mut l, &mut g), E::BadText);
            let mut labels: [&[u8]; MAX_OPTIONS] = [&[]; MAX_OPTIONS];
            for i in 0..lay.n {
                let (mut l, mut g) = (0u8, 0u8);
                labels[i] = &raw[lay.labels[i].clone()];
                require!(scan_text(labels[i], Kind::Label, &mut l, &mut g), E::BadText);
            }
            let n = write_head(&case_key.to_bytes(), &raw[lay.question.clone()], &labels[..lay.n], prompt).ok_or(E::PromptLength)?;
            head[REC_CASE..REC_CASE + 32].copy_from_slice(case_key.as_ref());
            head[REC_CURSOR..REC_CURSOR + 4].copy_from_slice(&0u32.to_le_bytes());
            head[REC_OUT..REC_OUT + 4].copy_from_slice(&(n as u32).to_le_bytes());
            head[REC_LT] = 0;
            head[REC_GT] = 0;
            head[REC_PREP] = PREP_GOING;
        }
        // the record text, one chunk ending on a character boundary
        let text = &raw[lay.record.clone()];
        let cur = rd(head, REC_CURSOR);
        let mut end = (cur + max_bytes as usize).min(text.len());
        while end < text.len() && end > cur && (text[end] & 0xC0) == 0x80 {
            end -= 1;
        }
        if end == cur && cur < text.len() {
            // FZ-18: always at least one whole character per call
            end = cur + 1;
            while end < text.len() && (text[end] & 0xC0) == 0x80 {
                end += 1;
            }
        }
        let (mut l, mut g) = (head[REC_LT], head[REC_GT]);
        require!(scan_text(&text[cur..end], Kind::Record, &mut l, &mut g), E::BadText);
        let out = rd(head, REC_OUT);
        let w = escape_into(&text[cur..end], &mut prompt[out..]).ok_or(E::PromptLength)?;
        let mut out = out + w;
        head[REC_LT] = l;
        head[REC_GT] = g;
        head[REC_CURSOR..REC_CURSOR + 4].copy_from_slice(&(end as u32).to_le_bytes());
        if end == text.len() {
            out += write_tail(&mut prompt[out..]).ok_or(E::PromptLength)?;
            require!(out == prompt_len, E::PromptLength);
            let h = sha256(&[TAG_RECORD, raw]);
            head[REC_HASH..REC_HASH + 32].copy_from_slice(&h);
            head[REC_PREP] = PREP_READY;
        }
        head[REC_OUT..REC_OUT + 4].copy_from_slice(&(out as u32).to_le_bytes());
        Ok(())
    }

    /// State a case. The Record (written and full size) is checked, hashed, locked and given the escaped prompt; the payer pays the
    /// seat fees, the crank reserve and the finding bond into the case, and the court fee to the pools (none when the passed token
    /// account holds holder_threshold of the root coin). The asker signs (a program asks through invoke_signed).
    pub fn ask(ctx: Context<Ask>, nonce: u64, bench_id: u16, standard: u8, answer_slots: u64, review_slots: u64, callback: Option<CallbackSpec>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let p = cfg.params;
        require!(!cfg.closing, E::Closing);
        require!(cfg.paused & PAUSE_CASES == 0, E::Paused);
        let b = &ctx.accounts.bench;
        require!(b.status == T_ACTIVE && b.id == bench_id, E::BenchState);
        require!(standard <= STD_BEYOND, E::BadStandard);
        let floor = if b.require_witnessed { floors::ANSWER_WITNESSED.max(p.min_answer_slots) } else { p.min_answer_slots };
        require!(answer_slots >= floor && answer_slots <= p.max_answer_slots, E::BadWindow);
        require!(review_slots <= p.max_review_slots, E::BadWindow);
        require!(review_slots == 0 || b.review_bench != NO_BENCH, E::NoReviewBench);
        if let Some(cb) = &callback {
            require!(cb.accounts.len() <= CALLBACK_ACCOUNTS_MAX && cb.writable < 8 && cb.program != crate::ID && cb.program != Pubkey::default(), E::BadCallback);
        }
        let case_key = ctx.accounts.case.key();
        // the record: header, full size, Record bytes v1, then the escaped prompt written in place
        let r = &ctx.accounts.record;
        let (raw_len, prompt_len) = record_head(r, Some(&ctx.accounts.asker.key()), nonce)?;
        require!(r.data_len() == REC_HEAD + raw_len + prompt_len, E::BadRecord);
        let (record_hash, n_options) = {
            // the prompt was prepared for this case by prepare_record (FZ-16); ask only locks it
            let mut d = r.try_borrow_mut_data()?;
            require!(d[REC_STATE] == 0 && d[REC_PREP] == PREP_READY, E::BadRecord);
            require!(d[REC_CASE..REC_CASE + 32] == case_key.to_bytes(), E::BadRecord);
            let lay = layout(&d[REC_HEAD..REC_HEAD + raw_len]).ok_or(E::BadRecord)?;
            d[REC_STATE] = 1;
            let h: [u8; 32] = d[REC_HASH..REC_HASH + 32].try_into().unwrap();
            let _ = prompt_len;
            (h, lay.n as u8)
        };
        // fees
        let seat_fees: u64 = b.seats.iter().map(|s| s.fee).sum();
        let exempt = match &ctx.accounts.holder_token {
            Some(acc) => match ext::token_view(acc) {
                Some((mint, owner, amount)) => {
                    let need = (p.holder_threshold as u128) * 10u128.pow(cfg.root_decimals as u32);
                    cfg.root_mint != Pubkey::default() && mint == cfg.root_mint && owner == ctx.accounts.payer.key() && amount as u128 >= need
                }
                None => false,
            },
            None => false,
        };
        let court_fee = if exempt { 0 } else { mul_bps(seat_fees, p.court_fee_bps as u64) };
        let to_fund = mul_bps(court_fee, p.review_fund_share_bps as u64);
        let to_treasury = court_fee - to_fund;
        let crank_reserve = p.crank_fee * if callback.is_some() { 3 } else { 2 };
        // FF-32: the finding bond covers at least the Full Court's seat fees, so an honest overturn is paid back in full
        let court_fees: u64 = if review_slots > 0 {
            let rb = ctx.accounts.review_bench.as_ref().ok_or(E::NoReviewBench)?;
            require!(rb.id == b.review_bench, E::NoReviewBench);
            rb.seats.iter().map(|s| s.fee).sum()
        } else {
            0
        };
        let finding_bond = if review_slots > 0 { p.finding_bond_min.max(mul_bps(seat_fees, p.finding_bond_bps as u64)).max(court_fees) } else { 0 };
        let escrow = seat_fees + crank_reserve + finding_bond;
        let payer = ctx.accounts.payer.to_account_info();
        let sys = ctx.accounts.system_program.to_account_info();
        ext::pay_system(&payer, &ctx.accounts.case.to_account_info(), &sys, escrow)?;
        ext::pay_system(&payer, &ctx.accounts.review_fund.to_account_info(), &sys, to_fund)?;
        ext::pay_system(&payer, &ctx.accounts.treasury.to_account_info(), &sys, to_treasury)?;
        ctx.accounts.review_fund.inflow += to_fund;
        ctx.accounts.treasury.inflow += to_treasury;
        let slot = now()?;
        let b = &ctx.accounts.bench;
        let c = &mut ctx.accounts.case;
        c.asker = ctx.accounts.asker.key();
        c.payer = ctx.accounts.payer.key();
        c.nonce = nonce;
        c.record = r.key();
        c.record_hash = record_hash;
        c.bench = bench_id;
        c.standard = standard;
        c.mode = b.mode;
        c.n_options = n_options;
        c.min_seats = b.min_seats;
        c.min_grade = b.min_grade;
        c.require_witnessed = b.require_witnessed;
        c.review_bench = b.review_bench;
        c.ask_slot = slot;
        c.seed0 = ext::newest_hash(&ctx.accounts.slot_hashes)?;
        c.answer_end_slot = slot + answer_slots;
        c.review_slots = review_slots;
        c.crank_fee = p.crank_fee;
        c.designated_slots = p.designated_slots;
        c.reveal_slots = p.reveal_slots;
        c.seat_fees = seat_fees;
        c.court_fee = court_fee;
        c.to_fund = to_fund;
        c.finding_bond = finding_bond;
        c.exempt = exempt;
        c.escrow = escrow;
        c.status = C_OPEN;
        c.callback = callback.clone();
        c.seats = b.seats.iter().map(|s| Seat::new(s.template, s.provider, s.weight, s.fee)).collect();
        c.bump = ctx.bumps.case;
        let f = &mut ctx.accounts.finding;
        f.version = 1;
        f.case = case_key;
        f.asker = c.asker;
        f.option = NONE;
        f.standard = standard;
        f.status = F_PENDING;
        f.seats = c.seats.len() as u8;
        f.grade = NONE;
        f.bench = bench_id;
        f.original_option = NONE;
        f.payer = c.payer;
        f.bump = ctx.bumps.finding;
        let bench = &mut ctx.accounts.bench;
        bench.cases += 1;
        let k = &mut ctx.accounts.config.counters;
        k.cases += 1;
        k.open_cases += 1;
        k.finding_accounts += 1;
        emit!(CaseAsked {
            case: case_key,
            asker: c.asker,
            payer: c.payer,
            nonce,
            record: c.record,
            record_hash,
            bench_id,
            standard,
            n_options,
            seats: c.seats.len() as u8,
            mode: c.mode,
            answer_end_slot: c.answer_end_slot,
            review_slots,
            seat_fees,
            court_fee,
            finding_bond,
            fee_exempt: exempt,
            callback: callback.map(|x| x.program),
        });
        Ok(())
    }

    /// Crank: fixes the draw seed (SlotHashes of ask_slot + 2, FF-06) and names each seat's phase-0 clerk(s). Remaining accounts:
    /// page 0 of each seat's provider roll and the pages holding the drawn indexes. Paid crank_fee from the escrow.
    pub fn assign<'info>(ctx: Context<'info, Assign<'info>>, bounds: Vec<u32>) -> Result<()> {
        let fee = ctx.accounts.case.crank_fee;
        let d_slots = ctx.accounts.case.designated_slots;
        let slot = now()?;
        let pages = ctx.remaining_accounts;
        let case_key = ctx.accounts.case.key();
        let cranker = ctx.accounts.cranker.to_account_info();
        let (is_court, target) = match &ctx.accounts.review {
            Some(r) => {
                require!(r.case == case_key && r.status == R_OPEN, E::ReviewState);
                require!(r.assigned_slot == 0, E::AlreadyAssigned);
                (true, r.request_slot + 2)
            }
            None => {
                require!(ctx.accounts.case.status == C_OPEN, E::CaseState);
                require!(ctx.accounts.case.assigned_slot == 0, E::AlreadyAssigned);
                (false, ctx.accounts.case.ask_slot + 2)
            }
        };
        let seed0 = if is_court { ctx.accounts.review.as_ref().unwrap().seed0 } else { ctx.accounts.case.seed0 };
        let late = sha256(&[b"FOF-SEED-LATE", &seed0, case_key.as_ref()]);
        let seed = match ext::seed_from(&ctx.accounts.slot_hashes, target)? {
            ext::Seed::Ready(h) => h,
            ext::Seed::NotYet => return err!(E::BadSlotHashes),
            ext::Seed::FellOut => late,
        };
        let mode = ctx.accounts.case.mode;
        let mut clerks = Vec::new();
        let seats: &mut Vec<Seat> = if is_court { &mut ctx.accounts.review.as_mut().unwrap().seats } else { &mut ctx.accounts.case.seats };
        require!(bounds.len() == seats.len(), E::BadRoll);
        // R4-01: each provider's pages are checked once for the whole bench
        let mut rolls: Vec<ext::Roll> = Vec::new();
        for (i, s) in seats.iter_mut().enumerate() {
            let code = if is_court { COURT + i as u8 } else { i as u8 };
            let n = bounds[i];
            let r = match rolls.iter().position(|r| r.provider == s.provider) {
                Some(j) => j,
                None => {
                    rolls.push(ext::Roll::load(pages, s.provider)?);
                    rolls.len() - 1
                }
            };
            let roll = &rolls[r];
            // A2-01: the phase-0 clerks are fixed here; R4-03: every seat draws from the one seed (one SlotHashes search per assign)
            s.drawn_slot = slot;
            s.phase = 0;
            if mode == MODE_ATTESTED && !is_court {
                let [a, b] = designated_attested(roll, &seed, &case_key, code, 0, false, &[], target, n)?;
                s.drawn[0] = a.unwrap_or_default();
                s.drawn[1] = b.unwrap_or_default();
            } else {
                s.drawn[0] = designated_sealed(roll, &seed, &case_key, code, 0, target, n)?.unwrap_or_default();
            }
            clerks.push(s.drawn[0]);
        }
        let paid = if is_court {
            let r = ctx.accounts.review.as_mut().unwrap();
            r.seed = seed;
            r.assigned_slot = slot;
            let info = r.to_account_info();
            pay_crank(&info, &mut r.escrow, &cranker, fee)?
        } else {
            let c = &mut ctx.accounts.case;
            c.seed = seed;
            c.assigned_slot = slot;
            let info = c.to_account_info();
            pay_crank(&info, &mut c.escrow, &cranker, fee)?
        };
        emit!(SeatsAssigned { case: case_key, court: is_court, clerks, seed, designated_until_slot: slot + d_slots, cranker: cranker.key(), crank_fee: paid });
        Ok(())
    }

    /// Anyone, when a seat's phase ended without an answer (or, after an attested split, at once for the third clerk): the next
    /// phase's clerk(s) are fixed from the hash of the slot the phase ended (later than the roll's last change, A2-01). A sealed seat
    /// whose phase clerk took it and posted nothing loses miss_bps of its bond to the Review Fund (A2-02: a take is a commitment).
    /// Remaining accounts: the provider's roll pages, then the taker's Clerk account when the seat was taken this phase.
    pub fn redesignate<'info>(ctx: Context<'info, Redesignate<'info>>, seat: u8, bound: u32) -> Result<()> {
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let d_slots = ctx.accounts.case.designated_slots.max(1);
        let seed0 = if court(seat) { ctx.accounts.review.as_ref().ok_or(E::BadSeat)?.seed0 } else { ctx.accounts.case.seed0 };
        let end = if court(seat) {
            let r = ctx.accounts.review.as_ref().unwrap();
            require!(r.case == case_key && r.status == R_OPEN && r.assigned_slot > 0, E::ReviewState);
            r.answer_end_slot
        } else {
            let c = &ctx.accounts.case;
            require!(c.status == C_OPEN && c.assigned_slot > 0, E::CaseState);
            c.answer_end_slot
        };
        require!(slot <= end, E::WindowOver);
        let sh = ctx.accounts.slot_hashes.to_account_info();
        let pages = ctx.remaining_accounts;
        let fund = ctx.accounts.review_fund.to_account_info();
        let mut missed = Pubkey::default();
        let mut to_fund = 0u64;
        let attested_now = {
            let c = &ctx.accounts.case;
            !court(seat) && (c.mode == MODE_ATTESTED || (c.mode == MODE_SEALED_OR_ATTESTED && slot >= c.ask_slot + (c.answer_end_slot - c.ask_slot) / 2))
        };
        let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
        let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
        let third = s.needed == 3 && s.drawn[2] == Pubkey::default() && s.status == S_COMMITTING;
        require!(s.status == S_OPEN || s.status == S_COMMITTING, E::SeatState);
        require!(third || slot >= s.drawn_slot + d_slots, E::TooEarly);
        // FF-35: a seat taken this phase moves on only once its taker had the time a post needs (take gap + batch merge + post gap)
        let taken_now = s.taker != Pubkey::default() && s.taken_slot >= s.drawn_slot;
        require!(third || !taken_now || slot >= s.taken_slot + floors::LATE_TAKE, E::TooEarly);
        let target = if third { s.drawn_slot + 1 } else { s.drawn_slot + d_slots };
        // A2-02: the phase's taker that posted nothing pays for holding the seat
        if !third && s.taker != Pubkey::default() && s.taken_slot >= s.drawn_slot {
            to_fund = charge_taker(pages, &s.taker, s.fee, p.miss_bps as u64, &fund)?;
            missed = s.taker;
            s.taker = Pubkey::default();
        }
        let late = sha256(&[b"FOF-SEED-LATE", &seed0, case_key.as_ref(), &[seat], &s.phase.to_le_bytes()]);
        let h = draw_hash(&sh, target, &late)?;
        let roll = ext::Roll::load(pages, s.provider)?;
        if third {
            let [x, _] = designated_attested(&roll, &h, &case_key, seat, s.phase as u64, true, &s.committers[..s.n_commits as usize], target, bound)?;
            s.drawn[2] = x.unwrap_or_default();
        } else {
            s.phase = s.phase.wrapping_add(1);
            if s.needed == 3 {
                let [x, _] = designated_attested(&roll, &h, &case_key, seat, s.phase as u64, true, &s.committers[..s.n_commits as usize], target, bound)?;
                s.drawn[2] = x.unwrap_or_default();
            } else if s.status == S_COMMITTING || attested_now {
                let [a, b] = designated_attested(&roll, &h, &case_key, seat, s.phase as u64, false, &[], target, bound)?;
                s.drawn[0] = a.unwrap_or_default();
                s.drawn[1] = b.unwrap_or_default();
            } else {
                s.drawn[0] = designated_sealed(&roll, &h, &case_key, seat, s.phase as u64, target, bound)?.unwrap_or_default();
            }
        }
        let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
        let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
        s.drawn_slot = slot;
        let (drawn, phase) = (s.drawn, s.phase);
        ctx.accounts.review_fund.inflow += to_fund;
        if to_fund > 0 {
            ctx.accounts.config.counters.misses += 1;
        }
        emit!(SeatRedesignated { case: case_key, seat, court: court(seat), phase, clerks: drawn.to_vec(), missed, to_fund });
        Ok(())
    }

    /* ================= sealed seats ================= */

    /// The phase's designated clerk commits sha256(salt) for a sealed seat before calling the model (FF-01; one Take per clerk per
    /// seat, never replaced). Remaining accounts: the provider's roll page 0 and the page holding the phase's index.
    pub fn take_seat<'info>(ctx: Context<'info, TakeSeat<'info>>, seat: u8, salt_hash: [u8; 32]) -> Result<()> {
        let slot = now()?;
        let d_slots = ctx.accounts.case.designated_slots;
        let case_key = ctx.accounts.case.key();
        let k = &ctx.accounts.clerk;
        require!(k.status == K_ACTIVE && k.cheats == 0 && k.bond >= ctx.accounts.config.params.clerk_bond_sealed, E::ClerkState);
        let (assigned, end) = if court(seat) {
            let r = ctx.accounts.review.as_ref().ok_or(E::BadSeat)?;
            require!(r.case == case_key && r.status == R_OPEN, E::ReviewState);
            (r.assigned_slot, r.answer_end_slot)
        } else {
            let c = &ctx.accounts.case;
            require!(c.status == C_OPEN && c.mode != MODE_ATTESTED, E::CaseState);
            (c.assigned_slot, c.answer_end_slot)
        };
        require!(assigned > 0, E::NotAssigned);
        // A2-11: never a take that can no longer be posted in time
        require!(slot + floors::LATE_TAKE <= end, E::WindowOver);
        let lock = {
            let c = &ctx.accounts.case;
            end + c.review_slots + (c.answer_end_slot - c.ask_slot) + ctx.accounts.config.params.exit_slots
        };
        let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
        let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
        require!(s.status == S_OPEN || s.status == S_COMMITTING, E::SeatState);
        require!(k.caps & bit(s.provider) != 0, E::NoCapability);
        // A2-01: the phase's clerk as fixed on chain by assign / redesignate (later roll changes cannot move it)
        require!(s.drawn[0] == k.key && slot < s.drawn_slot + d_slots.max(1), E::NotDesignated);
        let phase = s.phase;
        s.taker = k.key;
        s.taken_slot = slot;
        // A2-02: holding a seat locks the clerk's bond like an answer does
        let kk = &mut ctx.accounts.clerk;
        kk.locked_until = kk.locked_until.max(lock);
        let k = &ctx.accounts.clerk;
        let t = &mut ctx.accounts.take;
        t.case = case_key;
        t.seat = seat;
        t.clerk = k.key;
        t.salt_hash = salt_hash;
        t.slot = slot;
        t.released = false;
        t.released_slot = 0;
        t.salt = [0; 32];
        t.proven = false;
        t.revealed = false;
        t.charged = false;
        t.bump = ctx.bumps.take;
        emit!(SeatTaken { case: case_key, seat, court: court(seat), clerk: k.key, phase: phase as u32, salt_hash });
        Ok(())
    }

    /// An answer buffer (`["answer", case, seat, owner]`) for the receipt, its proof and the canonical response (payload layout in
    /// CONTRACT §1), grown by write_answer as needed.
    pub fn open_answer(ctx: Context<OpenAnswer>, seat: u8, len: u32) -> Result<()> {
        require!(len as usize <= ANS_PAYLOAD_MAX && len >= 8, E::BadBuffer);
        // A2-10: no new buffer while closing, and only for a live case
        require!(!ctx.accounts.config.closing, E::Closing);
        {
            let c = &ctx.accounts.case;
            require!(*c.owner == crate::ID && c.try_borrow_data()?.get(..8) == Some(&Case::DISCRIMINATOR[..]), E::CaseState);
        }
        let case = ctx.accounts.case.key();
        let owner = ctx.accounts.owner.key();
        let (addr, bump) = Pubkey::find_program_address(&[ANSWER_SEED, case.as_ref(), &[seat], owner.as_ref()], &crate::ID);
        require_keys_eq!(addr, ctx.accounts.buffer.key(), E::WrongAccount);
        let full = ANS_HEAD + len as usize;
        ext::create_pda(&ctx.accounts.owner.to_account_info(), &ctx.accounts.buffer.to_account_info(), &ctx.accounts.system_program.to_account_info(), &[ANSWER_SEED, case.as_ref(), &[seat], owner.as_ref(), &[bump]], full.min(MAX_ACCOUNT_GROWTH))?;
        let mut d = ctx.accounts.buffer.try_borrow_mut_data()?;
        d[..8].copy_from_slice(ANS_MAGIC);
        d[ANS_OWNER..ANS_OWNER + 32].copy_from_slice(owner.as_ref());
        d[ANS_CASE..ANS_CASE + 32].copy_from_slice(case.as_ref());
        d[ANS_SEAT] = seat;
        d[ANS_BUMP] = bump;
        d[ANS_LEN..ANS_LEN + 4].copy_from_slice(&len.to_le_bytes());
        drop(d);
        ctx.accounts.config.counters.buffers += 1;
        Ok(())
    }

    pub fn write_answer(ctx: Context<WriteAnswer>, seat: u8, offset: u32, bytes: Vec<u8>) -> Result<()> {
        let b = &ctx.accounts.buffer;
        let len = buffer_head(b, &ctx.accounts.case.key(), seat, &ctx.accounts.owner.key())?;
        let end = (offset as usize).checked_add(bytes.len()).ok_or(E::Overflow)?;
        require!(end <= len, E::BadBuffer);
        if b.data_len() < ANS_HEAD + end {
            ext::grow(&ctx.accounts.owner.to_account_info(), b, &ctx.accounts.system_program.to_account_info(), ANS_HEAD + len)?;
        }
        require!(b.data_len() >= ANS_HEAD + end, E::BadBuffer);
        let mut d = b.try_borrow_mut_data()?;
        d[ANS_HEAD + offset as usize..ANS_HEAD + end].copy_from_slice(&bytes);
        Ok(())
    }

    /// Abandon a buffer: rent back to its owner.
    pub fn close_answer(ctx: Context<CloseAnswer>, seat: u8) -> Result<()> {
        buffer_head(&ctx.accounts.buffer, &ctx.accounts.case.key(), seat, &ctx.accounts.owner.key())?;
        ext::close(&ctx.accounts.buffer, &ctx.accounts.owner.to_account_info())?;
        ctx.accounts.config.counters.buffers -= 1;
        Ok(())
    }

    /// The sealed answer (CONTRACT §5): the clerk's Take, the receipt verified by CPI, the bench's policy, the request rebuilt from
    /// the template and the prompt with the revealed salt, the response hashed against the seal, the letter read. Pays the seat fee
    /// to the clerk; the buffer's rent goes back to it.
    pub fn post_sealed_answer<'info>(ctx: Context<'info, PostSealedAnswer<'info>>, seat: u8, secret: [u8; 32]) -> Result<()> {
        let slot = now()?;
        let cfg = &ctx.accounts.config;
        let case_key = ctx.accounts.case.key();
        let clerk_key = ctx.accounts.key.key();
        let k = &ctx.accounts.clerk;
        require!(k.status == K_ACTIVE && k.cheats == 0 && k.bond >= cfg.params.clerk_bond_sealed, E::ClerkState);
        let take = &ctx.accounts.take;
        require!(take.case == case_key && take.seat == seat && take.clerk == clerk_key && !take.released, E::WrongAccount);
        let sl = salt(&cfg.domain, &crate::ID.to_bytes(), &case_key.to_bytes(), seat, &clerk_key.to_bytes(), &secret);
        require!(sha256(&[&sl]) == take.salt_hash, E::WrongRequest);
        let (min_grade, need_witness, n_options, end) = {
            let c = &ctx.accounts.case;
            if court(seat) {
                let r = ctx.accounts.review.as_ref().ok_or(E::BadSeat)?;
                require!(r.case == case_key && r.status == R_OPEN, E::ReviewState);
                (r.min_grade, r.require_witnessed, c.n_options, r.answer_end_slot)
            } else {
                require!(c.status == C_OPEN && c.mode != MODE_ATTESTED, E::CaseState);
                (c.min_grade, c.require_witnessed, c.n_options, c.answer_end_slot)
            }
        };
        require!(slot <= end, E::WindowOver);
        let t = &ctx.accounts.template;
        // the buffer, the CPI, the policy
        let b = &ctx.accounts.buffer;
        let blen = buffer_head(b, &case_key, seat, &clerk_key)?;
        require!(b.data_len() == ANS_HEAD + blen, E::BadBuffer);
        let (vr, ans) = {
            let d = b.try_borrow_data()?;
            let pl = apostille::split_payload(&d[ANS_HEAD..])?;
            let vr = apostille::verify(&cfg.apostille_program, &ctx.accounts.apostille_program, &ctx.accounts.apostille_config, &ctx.accounts.notary, &ctx.accounts.batch_log, ctx.accounts.epoch.as_ref().map(|e| e.as_ref()), &pl)?;
            require!(vr.grade >= min_grade && !vr.notary_faulted && (!need_witness || vr.witnessed), E::Policy);
            require!(vr.flags & (apostille::FLAG_UPSTREAM_ERROR | apostille::FLAG_STREAMED) == 0, E::Policy);
            require!(vr.provider_id == t.provider && vr.endpoint_id == t.endpoint && vr.model_requested_hash == sha256(&[&t.model]), E::WrongModel);
            // FF-22: the call started after the take (+ gap); FF-23: the post comes POST_GAP after the call started
            require!(vr.after_slot >= take.slot + floors::TAKE_GAP && slot >= vr.after_slot + floors::POST_GAP, E::Timing);
            // the request: prefix ‖ escaped prompt (written by ask) ‖ suffix under the revealed salt
            let rd = ctx.accounts.record.try_borrow_data()?;
            let (raw_len, prompt_len) = (u32::from_le_bytes(rd[REC_RAW_LEN..REC_RAW_LEN + 4].try_into().unwrap()) as usize, u32::from_le_bytes(rd[REC_PROMPT_LEN..REC_PROMPT_LEN + 4].try_into().unwrap()) as usize);
            let prompt = &rd[REC_HEAD + raw_len..REC_HEAD + raw_len + prompt_len];
            require!(sha256(&[TAG_REQ, &sl, t.prefix(), prompt, t.suffix()]) == vr.request_commit, E::WrongRequest);
            require!(sha256(&[TAG_RESP, &sl, pl.resp]) == vr.response_commit, E::WrongResponse);
            let ans = read_answer(pl.resp, &t.locator, &t.stop_ok, &t.close, n_options).map_err(answer_err)?;
            (vr, ans)
        };
        // the seat
        let designated;
        let fee;
        {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            require!(s.status == S_OPEN || s.status == S_COMMITTING, E::SeatState);
            require_keys_eq!(s.template, ctx.accounts.template.key(), E::WrongAccount);
            designated = s.drawn[0] == clerk_key;
            s.status = S_SEALED;
            s.clerk = clerk_key;
            s.option = ans.option;
            s.grade = vr.grade + 1;
            s.notary = vr.notary;
            s.batch_seq = vr.batch_seq;
            s.leaf_index = vr.leaf_index;
            s.before_slot = vr.before_slot;
            s.leaf = vr.leaf;
            s.salt = sl;
            s.request_commit = vr.request_commit;
            s.response_commit = vr.response_commit;
            s.reasons_hash = ans.reasons_hash;
            s.posted_slot = slot;
            fee = s.fee;
        }
        // pay the clerk from the case's (or the review's) escrow
        let clerk_info = ctx.accounts.clerk.to_account_info();
        if court(seat) {
            let r = ctx.accounts.review.as_mut().unwrap();
            let info = r.to_account_info();
            ext::shift(&info, &clerk_info, fee)?;
            r.escrow -= fee;
        } else {
            let c = &mut ctx.accounts.case;
            let info = c.to_account_info();
            ext::shift(&info, &clerk_info, fee)?;
            c.escrow -= fee;
        }
        let c = &ctx.accounts.case;
        let lock = c.answer_end_slot + c.review_slots + (c.answer_end_slot - c.ask_slot) + ctx.accounts.config.params.exit_slots;
        let k = &mut ctx.accounts.clerk;
        k.unclaimed += fee;
        k.earned += fee;
        k.answered += 1;
        k.locked_until = k.locked_until.max(lock);
        let cn = &mut ctx.accounts.config.counters;
        if vr.grade >= 1 {
            cn.seats_sealed_a += 1;
        } else {
            cn.seats_sealed_b += 1;
        }
        cn.lamports_to_clerks += fee;
        cn.buffers -= 1;
        ext::close(&ctx.accounts.buffer, &ctx.accounts.key.to_account_info())?;
        emit_cpi!(SealedAnswerPosted {
            case: case_key,
            seat,
            court: court(seat),
            clerk: clerk_key,
            designated,
            template: ctx.accounts.template.key(),
            option: ans.option,
            grade: vr.grade + 1,
            notary: vr.notary,
            batch_seq: vr.batch_seq,
            leaf_index: vr.leaf_index,
            leaf: vr.leaf,
            before_slot: vr.before_slot,
            witnessed: vr.witnessed,
            salt: sl,
            request_commit: vr.request_commit,
            response_commit: vr.response_commit,
            model_reported_hash: vr.model_reported_hash,
            reasons_hash: ans.reasons_hash,
            usage_in: vr.usage_in,
            usage_out: vr.usage_out,
        });
        emit_cpi!(SeatPaid { case: case_key, seat, court: court(seat), clerk: clerk_key, amount: fee });
        Ok(())
    }

    /// R2-02/R3-04/R4-04: the seat's taker hands the seat back, with no receipt needed (an answer that cannot count, a notary that
    /// refused, a failed call). Step 1 of 2: the seat is free and the Take can never post, but the salt stays secret; the clerk reveals
    /// it with `reveal_release` from released_slot + EVIDENCE_GAP to released_slot + EVIDENCE_GAP + RELEASE_REVEAL (else
    /// `charge_release` charges it as a silent taker). Every call started at or before the release is then evidence (prove_released):
    /// nobody but the clerk could call under the salt before the reveal, and a notary's clock lags less than EVIDENCE_GAP.
    pub fn release_seat<'info>(ctx: Context<'info, ReleaseSeat<'info>>, seat: u8) -> Result<()> {
        let slot = now()?;
        let case_key = ctx.accounts.case.key();
        let clerk_key = ctx.accounts.key.key();
        let take = &ctx.accounts.take;
        require!(take.case == case_key && take.seat == seat && take.clerk == clerk_key && !take.released, E::WrongAccount);
        {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            require!(s.status == S_OPEN, E::SeatState);
            if s.taker == clerk_key {
                s.taker = Pubkey::default();
            }
        }
        let t = &mut ctx.accounts.take;
        t.released = true;
        t.released_slot = slot;
        let (from, until) = (slot + floors::EVIDENCE_GAP, slot + floors::EVIDENCE_GAP + floors::RELEASE_REVEAL);
        emit!(SeatReleased { case: case_key, seat, court: court(seat), clerk: clerk_key, released_slot: slot, reveal_from_slot: from, reveal_until_slot: until });
        Ok(())
    }

    /// R4-04, step 2 of a release: the clerk reveals its salt (ReleaseRevealed; kept in the Take) no earlier than EVIDENCE_GAP after
    /// the release and no later than RELEASE_REVEAL after that. Hunters then check every receipt under the seat commit (prove_released).
    pub fn reveal_release(ctx: Context<RevealRelease>, seat: u8, secret: [u8; 32]) -> Result<()> {
        let slot = now()?;
        let case_key = ctx.accounts.case.key();
        let clerk_key = ctx.accounts.key.key();
        let t = &mut ctx.accounts.take;
        require!(t.case == case_key && t.seat == seat && t.clerk == clerk_key, E::WrongAccount);
        require!(t.released && !t.revealed && !t.charged, E::ReleaseState);
        require!(slot >= t.released_slot + floors::EVIDENCE_GAP, E::TooEarly);
        require!(slot <= t.released_slot + floors::EVIDENCE_GAP + floors::RELEASE_REVEAL, E::WindowOver);
        let sl = salt(&ctx.accounts.config.domain, &crate::ID.to_bytes(), &case_key.to_bytes(), seat, &clerk_key.to_bytes(), &secret);
        require!(sha256(&[&sl]) == t.salt_hash, E::WrongRequest);
        t.revealed = true;
        t.salt = sl;
        emit!(ReleaseRevealed { case: case_key, seat, court: court(seat), clerk: clerk_key, released_slot: t.released_slot, salt: sl });
        Ok(())
    }

    /// R4-04/R5-02: anyone, once a released Take's reveal window passed without the reveal: the clerk pays what a proven drop costs
    /// (cheat_bps of its bond) plus the silent taker's price (max(bond * miss_bps, the seat fee)), at most its bond, to the Review Fund,
    /// and is barred like a proven drop (cheats + 1). Never revealing is then strictly worse than revealing and being caught, so a
    /// clerk that dropped a readable answer gains nothing by hiding its salt. Once per Take.
    pub fn charge_release(ctx: Context<ChargeRelease>, seat: u8) -> Result<()> {
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let t = &ctx.accounts.take;
        require!(t.case == case_key && t.seat == seat, E::WrongAccount);
        require_keys_eq!(ctx.accounts.clerk.key, t.clerk, E::WrongClerk);
        require!(t.released && !t.revealed && !t.charged, E::ReleaseState);
        require!(slot > t.released_slot + floors::EVIDENCE_GAP + floors::RELEASE_REVEAL, E::TooEarly);
        let fee = if court(seat) {
            ctx.accounts.review.as_ref().ok_or(E::BadSeat)?.seats.get((seat - COURT) as usize).ok_or(E::BadSeat)?.fee
        } else {
            ctx.accounts.case.seats.get(seat as usize).ok_or(E::BadSeat)?.fee
        };
        let k = &mut ctx.accounts.clerk;
        let cheat = mul_bps(k.bond, p.cheat_bps as u64);
        let miss = mul_bps(k.bond, p.miss_bps as u64).max(fee);
        let charge = cheat.saturating_add(miss).min(k.bond);
        ext::shift(&k.to_account_info(), &ctx.accounts.review_fund.to_account_info(), charge)?;
        k.bond -= charge;
        k.misses += 1;
        k.cheats += 1;
        let clerk = k.key;
        ctx.accounts.take.charged = true;
        ctx.accounts.review_fund.inflow += charge;
        ctx.accounts.config.counters.misses += 1;
        ctx.accounts.config.counters.cheats += 1;
        emit!(ReleaseCharged { case: case_key, seat, court: court(seat), clerk, to_fund: charge, cranker: ctx.accounts.cranker.key() });
        Ok(())
    }

    /// R3-01/R4-04: anyone, against a released Take whose salt was revealed: a sealed answer under its request commit (the revealed
    /// salt) whose call started at or before the release (step 1), from a notary of at least the seat's grade floor, not faulted, that
    /// the answer check reads (its bytes in the prover's buffer), or any streamed one, is an answer the clerk dropped. The clerk pays
    /// cheat_bps of its bond (the prover takes half, up to cheat_cap; the rest to the Review Fund) and answers no more.
    pub fn prove_released<'info>(ctx: Context<'info, ProveReleased<'info>>, seat: u8) -> Result<()> {
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let prover = ctx.accounts.prover.key();
        let take = &ctx.accounts.take;
        require!(take.case == case_key && take.seat == seat && take.released && take.revealed && !take.proven, E::NotACherryPick);
        require_keys_eq!(ctx.accounts.clerk.key, take.clerk, E::WrongClerk);
        let min_grade = if court(seat) { ctx.accounts.review.as_ref().ok_or(E::BadSeat)?.min_grade } else { ctx.accounts.case.min_grade };
        {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            require_keys_eq!(s.template, ctx.accounts.template.key(), E::WrongAccount);
        }
        let t = &ctx.accounts.template;
        let b = &ctx.accounts.buffer;
        let blen = buffer_head(b, &case_key, seat, &prover)?;
        require!(b.data_len() == ANS_HEAD + blen, E::BadBuffer);
        let vr = {
            let d = b.try_borrow_data()?;
            let pl = apostille::split_payload(&d[ANS_HEAD..])?;
            let vr = apostille::verify(&ctx.accounts.config.apostille_program, &ctx.accounts.apostille_program, &ctx.accounts.apostille_config, &ctx.accounts.notary, &ctx.accounts.batch_log, ctx.accounts.epoch.as_ref().map(|e| e.as_ref()), &pl)?;
            let rd = ctx.accounts.record.try_borrow_data()?;
            let (raw_len, prompt_len) = (u32::from_le_bytes(rd[REC_RAW_LEN..REC_RAW_LEN + 4].try_into().unwrap()) as usize, u32::from_le_bytes(rd[REC_PROMPT_LEN..REC_PROMPT_LEN + 4].try_into().unwrap()) as usize);
            let prompt = &rd[REC_HEAD + raw_len..REC_HEAD + raw_len + prompt_len];
            require!(sha256(&[TAG_REQ, &take.salt, t.prefix(), prompt, t.suffix()]) == vr.request_commit, E::NotACherryPick);
            require!(vr.provider_id == t.provider && vr.endpoint_id == t.endpoint && vr.model_requested_hash == sha256(&[&t.model]), E::NotACherryPick);
            require!(!vr.notary_faulted && vr.grade >= min_grade, E::NotACherryPick);
            // R4-04: the call started at or before the release. The salt became public no earlier than released_slot + EVIDENCE_GAP,
            // and a notary's clock lags less than EVIDENCE_GAP, so no call but the clerk's own can read as started by then (FF-39)
            require!(vr.after_slot <= take.released_slot, E::NotACherryPick);
            // only an answer the program can read proves a dropped answer (an unreadable sealed 200 is a fair reason to release);
            // a streamed call proves by itself (a seat call is never streamed: a stream cut after the letter is no way out)
            let streamed = vr.flags & apostille::FLAG_STREAMED != 0;
            let n_options = ctx.accounts.case.n_options;
            let readable = vr.flags & apostille::FLAG_UPSTREAM_ERROR == 0
                && sha256(&[TAG_RESP, &take.salt, pl.resp]) == vr.response_commit
                && read_answer(pl.resp, &t.locator, &t.stop_ok, &t.close, n_options).is_ok();
            require!(streamed || readable, E::NotACherryPick);
            vr
        };
        let k = &mut ctx.accounts.clerk;
        let slash = mul_bps(k.bond, p.cheat_bps as u64);
        let to_prover = (slash / 2).min(p.cheat_cap);
        let to_fund = slash - to_prover;
        let ki = k.to_account_info();
        ext::shift(&ki, &ctx.accounts.prover.to_account_info(), to_prover)?;
        ext::shift(&ki, &ctx.accounts.review_fund.to_account_info(), to_fund)?;
        k.bond -= slash;
        k.cheats += 1;
        ctx.accounts.take.proven = true;
        ctx.accounts.review_fund.inflow += to_fund;
        let cn = &mut ctx.accounts.config.counters;
        cn.cheats += 1;
        cn.buffers -= 1;
        ext::close(&ctx.accounts.buffer, &ctx.accounts.prover.to_account_info())?;
        emit!(ReleaseProven { case: case_key, seat, court: court(seat), clerk: ctx.accounts.take.clerk, prover, leaf: vr.leaf, to_prover, to_fund });
        Ok(())
    }

    /// The Take's rent back to its clerk once the case is closed (until then a Take keeps a clerk from a second salt, A2-18).
    pub fn close_take(ctx: Context<CloseTake>) -> Result<()> {
        let t = &ctx.accounts.take;
        let c = &ctx.accounts.case;
        // A2-18: a Take stays (a tombstone: no second salt on the seat) until the case itself is closed
        let alive = c.owner == &crate::ID && !c.data_is_empty();
        require!(!alive || ctx.accounts.config.closing, E::CaseState);
        require_keys_eq!(t.case, c.key(), E::WrongAccount);
        Ok(())
    }

    /* ================= attested seats (a labelled fallback; never in the Full Court) ================= */

    /// commit = sha256("FOF-COMMIT-1" ‖ case ‖ u8 seat ‖ clerk ‖ u8 option ‖ reasons_hash ‖ nonce). Only the phase's designated pair
    /// (or the third after a split) commits; attested benches from the start, sealed-or-attested benches from half the window.
    /// Remaining accounts: the provider's roll pages for the phase's indexes.
    pub fn commit_attested<'info>(ctx: Context<'info, CommitAttested<'info>>, seat: u8, commit: [u8; 32]) -> Result<()> {
        require!(!court(seat), E::NotAttested);
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let key = ctx.accounts.clerk.key;
        {
            let k = &ctx.accounts.clerk;
            require!(k.status == K_ACTIVE && k.cheats == 0 && k.bond >= p.clerk_bond_attested, E::ClerkState);
        }
        let caps = ctx.accounts.clerk.caps;
        let c = &mut ctx.accounts.case;
        require!(c.status == C_OPEN && c.assigned_slot > 0, E::CaseState);
        let (d_slots, reveal) = (c.designated_slots.max(1), c.reveal_slots);
        let lock = c.answer_end_slot + 2 * d_slots + reveal + c.review_slots + (c.answer_end_slot - c.ask_slot) + p.exit_slots;
        let fallback = c.ask_slot + (c.answer_end_slot - c.ask_slot) / 2;
        require!(c.mode == MODE_ATTESTED || (c.mode == MODE_SEALED_OR_ATTESTED && slot >= fallback), E::NotAttested);
        let answer_end = c.answer_end_slot;
        let s = c.seats.get_mut(seat as usize).ok_or(E::BadSeat)?;
        require!(s.status == S_OPEN || s.status == S_COMMITTING, E::SeatState);
        require!(caps & bit(s.provider) != 0, E::NoCapability);
        let third = s.needed == 3;
        let window_end = if third { s.commit_end_slot } else { answer_end };
        require!(slot <= window_end, E::WindowOver);
        require!(s.n_commits < s.needed, E::Committed);
        require!(!s.committers[..s.n_commits as usize].contains(&key), E::Committed);
        // A2-01: the pair (or the third) as fixed on chain by assign / redesignate, within its phase
        let designated = if third { s.drawn[2] == key } else { (s.drawn[0] == key || s.drawn[1] == key) && slot < s.drawn_slot + d_slots };
        require!(designated && key != Pubkey::default(), E::NotDesignated);
        let j = s.n_commits as usize;
        s.commits[j] = commit;
        s.committers[j] = key;
        s.n_commits += 1;
        s.status = S_COMMITTING;
        if !third {
            s.commit_end_slot = answer_end;
        }
        // A2-04: a committed clerk cannot leave before its reveal can be settled
        let kk = &mut ctx.accounts.clerk;
        kk.locked_until = kk.locked_until.max(lock);
        emit!(AttestedCommitted { case: case_key, seat, court: false, clerk: key, commit });
        Ok(())
    }

    /// Opens the commit once the seat has its commits (or the commit window closed), within reveal_slots after that window.
    pub fn reveal_attested(ctx: Context<RevealAttested>, seat: u8, option: u8, reasons_hash: [u8; 32], nonce: [u8; 32]) -> Result<()> {
        let slot = now()?;
        let reveal = ctx.accounts.case.reveal_slots;
        let case_key = ctx.accounts.case.key();
        let me = ctx.accounts.key.key();
        let c = &mut ctx.accounts.case;
        let n_options = c.n_options;
        let s = c.seats.get_mut(seat as usize).ok_or(E::BadSeat)?;
        require!(s.status == S_COMMITTING, E::SeatState);
        require!((s.n_commits == s.needed || slot > s.commit_end_slot) && slot <= s.commit_end_slot + reveal, E::RevealWindow);
        let j = s.committers[..s.n_commits as usize].iter().position(|x| *x == me).ok_or(E::WrongClerk)?;
        require!(s.reveals[j] == NONE, E::BadReveal);
        require!(option < n_options, E::BadLetter);
        require!(attested_commit(&case_key.to_bytes(), seat, &me.to_bytes(), option, &reasons_hash, &nonce) == s.commits[j], E::BadReveal);
        s.reveals[j] = option;
        s.reveal_reasons[j] = reasons_hash;
        emit!(AttestedRevealed { case: case_key, seat, court: false, clerk: me, option, reasons_hash });
        Ok(())
    }

    /// Crank: once every committer revealed or the reveal window closed. Missing reveals lose miss_bps of their bond to the Review
    /// Fund; two agreeing reveals vote (grade attested); a split opens a third round; the fee goes to the clerks whose reveals opened
    /// (fee / 2 each, fee / 3 after a split). Remaining accounts: the committers' Clerk accounts in commit order.
    pub fn settle_attested<'info>(ctx: Context<'info, SettleAttested<'info>>, seat: u8) -> Result<()> {
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let case_info = ctx.accounts.case.to_account_info();
        let fund_info = ctx.accounts.review_fund.to_account_info();
        let c = &mut ctx.accounts.case;
        let (d_slots, reveal_slots) = (c.designated_slots.max(1), c.reveal_slots);
        let s = c.seats.get_mut(seat as usize).ok_or(E::BadSeat)?;
        require!(s.status == S_COMMITTING, E::SeatState);
        let n = s.n_commits as usize;
        let all = n == s.needed as usize && s.reveals[..n].iter().all(|&r| r != NONE);
        require!(all || slot > s.commit_end_slot + reveal_slots, E::NothingToSettle);
        // A2-04: each committer's Clerk account is looked up by its address; one that is gone counts as a miss with nothing to take
        let mut missed = Vec::new();
        let mut to_fund = 0u64;
        let mut clerks: Vec<Option<(usize, Account<Clerk>)>> = Vec::with_capacity(n);
        for j in 0..n {
            let addr = Pubkey::find_program_address(&[CLERK_SEED, s.committers[j].as_ref()], &crate::ID).0;
            // R2-04: every committer's Clerk address must be passed; only an account that is really gone is skipped
            let at = ctx.remaining_accounts.iter().position(|a| a.key() == addr).ok_or(E::WrongClerk)?;
            let live = *ctx.remaining_accounts[at].owner == crate::ID && !ctx.remaining_accounts[at].data_is_empty();
            let found = live.then_some(at);
            let entry = match found {
                Some(i) => {
                    let a = &ctx.remaining_accounts[i];
                    let mut k: Account<Clerk> = Account::try_from(a)?;
                    if s.reveals[j] == NONE {
                        let slash = mul_bps(k.bond, p.miss_bps as u64);
                        ext::shift(a, &fund_info, slash)?;
                        k.bond -= slash;
                        k.misses += 1;
                        to_fund += slash;
                    }
                    Some((i, k))
                }
                None => None,
            };
            if s.reveals[j] == NONE {
                missed.push(s.committers[j]);
            }
            clerks.push(entry);
        }
        // resolution
        let valid: Vec<usize> = (0..n).filter(|&j| s.reveals[j] != NONE).collect();
        let mut outcome = 2u8;
        let mut option = NONE;
        if s.needed == 2 && valid.len() == 2 && s.reveals[0] != s.reveals[1] {
            // split: a third round of designated phases from now
            outcome = 1;
            s.needed = 3;
            s.drawn_slot = slot;
            s.drawn[2] = Pubkey::default(); // fixed by `redesignate` from a slot hash after this one (A2-01)
            s.commit_end_slot = slot + 2 * d_slots;
        } else {
            for &a in valid.iter() {
                if valid.iter().filter(|&&b| s.reveals[b] == s.reveals[a]).count() >= 2 {
                    option = s.reveals[a];
                    s.clerk = s.committers[a];
                    s.reasons_hash = s.reveal_reasons[a];
                    break;
                }
            }
            s.status = if option != NONE { S_ATTESTED } else { S_EMPTY };
            s.option = option;
            s.grade = GRADE_ATTESTED;
            s.posted_slot = slot;
            if option != NONE {
                outcome = 0;
            }
            // pay the clerks whose reveals opened their commits
            let share = s.fee / s.needed as u64;
            let mut paid = 0u64;
            for (i, &j) in valid.iter().enumerate() {
                let amount = if i == 0 && valid.len() as u8 == s.needed { s.fee - share * (s.needed as u64 - 1) } else { share };
                let Some((ai, k)) = clerks[j].as_mut() else { continue };
                ext::shift(&case_info, &ctx.remaining_accounts[*ai], amount)?;
                k.unclaimed += amount;
                k.earned += amount;
                k.answered += 1;
                paid += amount;
                emit!(SeatPaid { case: case_key, seat, court: false, clerk: k.key, amount });
            }
            c.escrow -= paid;
            let cn = &mut ctx.accounts.config.counters;
            cn.lamports_to_clerks += paid;
            if option != NONE {
                cn.seats_attested += 1;
            }
        }
        for (_, k) in clerks.iter().flatten() {
            k.exit(&crate::ID)?;
        }
        ctx.accounts.review_fund.inflow += to_fund;
        ctx.accounts.config.counters.misses += missed.len() as u64;
        emit!(AttestedSettled { case: case_key, seat, court: false, outcome, option, missed, to_fund, cranker: ctx.accounts.cranker.key(), crank_fee: 0 });
        Ok(())
    }

    /* ================= the finding ================= */

    /// Crank: when every seat is resolved or the answer window ended (attested seats settled first). Writes the Finding under the
    /// standard over the full bench weight; refunds what no seat earned (the finding bond and a callback's crank stay).
    pub fn tally<'info>(ctx: Context<'info, TallyCase<'info>>) -> Result<()> {
        let slot = now()?;
        let fee = ctx.accounts.case.crank_fee;
        let case_key = ctx.accounts.case.key();
        let cranker = ctx.accounts.cranker.to_account_info();
        let case_info = ctx.accounts.case.to_account_info();
        let c = &mut ctx.accounts.case;
        require!(c.status == C_OPEN, E::CaseState);
        require!(!c.seats.iter().any(|s| s.status == S_COMMITTING), E::SettleFirst);
        let resolved = c.seats.iter().all(|s| s.status != S_OPEN);
        require!(resolved || slot > c.answer_end_slot, E::WindowOpen);
        let miss_bps = ctx.accounts.config.params.miss_bps as u64;
        let fund = ctx.accounts.review_fund.to_account_info();
        let mut charged = 0u64;
        for s in c.seats.iter_mut() {
            if s.status == S_OPEN {
                // R2-03: a seat still held by its phase's taker at the end: the taker pays (remaining accounts: its Clerk address)
                if s.taker != Pubkey::default() && s.taken_slot >= s.drawn_slot {
                    charged += charge_taker(ctx.remaining_accounts, &s.taker, s.fee, miss_bps, &fund)?;
                    s.taker = Pubkey::default();
                }
                s.status = S_EMPTY;
            }
        }
        ctx.accounts.review_fund.inflow += charged;
        let paid = pay_crank(&case_info, &mut c.escrow, &cranker, fee)?;
        let keep = c.finding_bond + if c.callback.is_some() { fee } else { 0 };
        let refund = c.escrow.saturating_sub(keep);
        ext::shift(&case_info, &ctx.accounts.payer.to_account_info(), refund)?;
        c.escrow -= refund;
        c.status = C_TALLIED;
        let f = &mut ctx.accounts.finding;
        let t = write_tally(c, f);
        f.provisional_slot = slot;
        f.final_after_slot = slot + c.review_slots;
        f.status = if t.met {
            if c.review_slots == 0 { F_FINAL } else { F_PROVISIONAL }
        } else {
            F_NO_FINDING
        };
        let cn = &mut ctx.accounts.config.counters;
        if t.met {
            cn.findings += 1;
        } else {
            cn.no_findings += 1;
        }
        cn.refunded += refund;
        let total: u32 = c.seats.iter().map(|s| s.weight as u32).sum();
        if refund > 0 {
            emit!(Refunded { case: case_key, to: c.payer, amount: refund, reason: 1 });
        }
        emit!(CaseTallied {
            case: case_key,
            finding: ctx.accounts.finding.key(),
            option: t.option,
            status: ctx.accounts.finding.status,
            standard: c.standard,
            weights: t.weights,
            seated_weight: t.seated,
            total_weight: total,
            answered: t.answered,
            lowest_grade: t.lowest,
            provisional_slot: slot,
            final_after_slot: slot + c.review_slots,
            refunded: refund,
            cranker: cranker.key(),
            crank_fee: paid,
        });
        Ok(())
    }

    /// Crank, once, after the tally: CPI into the asker's callback program, signed by the case's `["callback", case]` PDA, with data
    /// sha256("global:on_finding")[..8] ‖ case ‖ u8 option ‖ u8 status and accounts [authority (signer), finding, case, spec...].
    pub fn callback<'info>(ctx: Context<'info, Callback<'info>>) -> Result<()> {
        let fee = ctx.accounts.case.crank_fee;
        let case_key = ctx.accounts.case.key();
        let c = &mut ctx.accounts.case;
        require!(c.status == C_TALLIED && !c.callback_done, E::CallbackState);
        let spec = c.callback.clone().ok_or(E::CallbackState)?;
        require_keys_eq!(ctx.accounts.callback_program.key(), spec.program, E::BadCallback);
        require!(ctx.remaining_accounts.len() == spec.accounts.len(), E::BadCallback);
        c.callback_done = true;
        let f = &ctx.accounts.finding;
        let mut data = Vec::with_capacity(8 + 32 + 2);
        data.extend_from_slice(&sha256(&[b"global:on_finding"])[..8]);
        data.extend_from_slice(case_key.as_ref());
        data.push(f.option);
        data.push(f.status);
        let auth = ctx.accounts.authority.key();
        let mut metas = vec![AccountMeta::new_readonly(auth, true), AccountMeta::new_readonly(f.key(), false), AccountMeta::new_readonly(case_key, false)];
        let mut infos = vec![ctx.accounts.authority.to_account_info(), f.to_account_info(), c.to_account_info()];
        for (i, a) in ctx.remaining_accounts.iter().enumerate() {
            require_keys_eq!(a.key(), spec.accounts[i], E::BadCallback);
            metas.push(if spec.writable & (1 << i) != 0 { AccountMeta::new(a.key(), false) } else { AccountMeta::new_readonly(a.key(), false) });
            infos.push(a.clone());
        }
        infos.push(ctx.accounts.callback_program.to_account_info());
        let ix = Instruction { program_id: spec.program, accounts: metas, data };
        let bump = ctx.bumps.authority;
        invoke_signed(&ix, &infos, &[&[CALLBACK_SEED, case_key.as_ref(), &[bump]]])?;
        let case_info = ctx.accounts.case.to_account_info();
        let c = &mut ctx.accounts.case;
        let paid = pay_crank(&case_info, &mut c.escrow, &ctx.accounts.cranker.to_account_info(), fee)?;
        emit!(CallbackFired { case: case_key, program: spec.program, ok: true, cranker: ctx.accounts.cranker.key(), crank_fee: paid });
        Ok(())
    }

    /// Anyone, within the review window: the Full Court of the case's review bench (always sealed) answers the same case. Deposit =
    /// the court's seat fees + stake (max(review_stake_min, case fees * mult)) + two cranks.
    pub fn request_review(ctx: Context<RequestReview>) -> Result<()> {
        let slot = now()?;
        let cfg = &ctx.accounts.config;
        let p = cfg.params;
        require!(!cfg.closing, E::Closing);
        require!(cfg.paused & PAUSE_REVIEWS == 0, E::Paused);
        let c = &ctx.accounts.case;
        let f = &ctx.accounts.finding;
        require!(c.status == C_TALLIED && c.review == Pubkey::default(), E::ReviewWindow);
        require!((f.status == F_PROVISIONAL || f.status == F_NO_FINDING) && !f.review_pending && slot < f.final_after_slot, E::ReviewWindow);
        let b = &ctx.accounts.court_bench;
        require!(b.id == c.review_bench && b.status == T_ACTIVE && b.mode == MODE_SEALED, E::BenchState);
        let court_fees: u64 = b.seats.iter().map(|s| s.fee).sum();
        let stake = p.review_stake_min.max(mul_bps(c.seat_fees + c.court_fee, p.review_stake_mult_bps as u64));
        let deposit = court_fees + stake + 2 * c.crank_fee;
        ext::pay_system(&ctx.accounts.reviewer.to_account_info(), &ctx.accounts.review.to_account_info(), &ctx.accounts.system_program.to_account_info(), deposit)?;
        let window = c.answer_end_slot - c.ask_slot;
        let r = &mut ctx.accounts.review;
        r.case = c.key();
        r.reviewer = ctx.accounts.reviewer.key();
        r.bench = b.id;
        r.stake = stake;
        r.court_fees = court_fees;
        r.escrow = deposit;
        r.request_slot = slot;
        r.seed0 = ext::newest_hash(&ctx.accounts.slot_hashes)?;
        r.answer_end_slot = slot + window;
        r.mode = MODE_SEALED;
        r.min_seats = b.min_seats;
        r.min_grade = b.min_grade;
        r.require_witnessed = b.require_witnessed;
        r.status = R_OPEN;
        r.option = NONE;
        r.seats = b.seats.iter().map(|s| Seat::new(s.template, s.provider, s.weight, s.fee)).collect();
        r.bump = ctx.bumps.review;
        let review_key = r.key();
        let answer_end = r.answer_end_slot;
        let n = r.seats.len() as u8;
        ctx.accounts.case.review = review_key;
        let f = &mut ctx.accounts.finding;
        f.review_pending = true;
        f.final_after_slot = u64::MAX;
        ctx.accounts.config.counters.reviews += 1;
        emit!(ReviewRequested { case: ctx.accounts.case.key(), review: review_key, reviewer: ctx.accounts.reviewer.key(), deposit, stake, court_bench: b.id, seats: n, answer_end_slot: answer_end });
        Ok(())
    }

    /// Crank: the Full Court's finding against the bench's. Overturned only when the court finds an option and it differs: the
    /// reviewer gets the stake, the unused court fees, and min(court fees spent + reward, finding bond + this case's own Review Fund
    /// inflow), the bond first (FF-02). Upheld: the stake goes upheld_clerk_bps to the bench's voting clerks (remaining accounts,
    /// in seat order), the rest to the Review Fund. No court finding: the stake back, the bench's finding stands. Final at once.
    pub fn tally_review<'info>(ctx: Context<'info, TallyReview<'info>>) -> Result<()> {
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let review_key = ctx.accounts.review.key();
        let review_info = ctx.accounts.review.to_account_info();
        let case_info = ctx.accounts.case.to_account_info();
        let fund_info = ctx.accounts.review_fund.to_account_info();
        let reviewer = ctx.accounts.reviewer.to_account_info();
        let cranker = ctx.accounts.cranker.to_account_info();
        let r = &mut ctx.accounts.review;
        require!(r.status == R_OPEN && r.case == case_key, E::ReviewState);
        require_keys_eq!(reviewer.key(), r.reviewer, E::WrongRecipient);
        let resolved = r.seats.iter().all(|s| s.status != S_OPEN && s.status != S_COMMITTING);
        require!(resolved || slot > r.answer_end_slot, E::WindowOpen);
        let mut charged = 0u64;
        for s in r.seats.iter_mut() {
            if s.status == S_OPEN || s.status == S_COMMITTING {
                if s.taker != Pubkey::default() && s.taken_slot >= s.drawn_slot {
                    charged += charge_taker(ctx.remaining_accounts, &s.taker, s.fee, p.miss_bps as u64, &fund_info)?;
                    s.taker = Pubkey::default();
                }
                s.status = S_EMPTY;
            }
        }
        ctx.accounts.review_fund.inflow += charged;
        let crank_fee = ctx.accounts.case.crank_fee;
        let r = &mut ctx.accounts.review;
        let paid = pay_crank(&review_info, &mut r.escrow, &cranker, crank_fee)?;
        let seats: Vec<(u16, u8, u8)> = r.seats.iter().map(|s| (s.weight, if s.votes() { s.option } else { NONE }, s.grade)).collect();
        let t = bytes::tally(&seats, ctx.accounts.case.standard, r.min_seats);
        let f = &mut ctx.accounts.finding;
        let original = f.option;
        let overturned = t.met && t.option != original;
        // FZ-14: a voided court seat's fee already went back to the reviewer (FF-28): only sealed seats count as spent
        let spent: u64 = r.seats.iter().filter(|s| s.status == S_SEALED).map(|s| s.fee).sum();
        let (mut reward, mut from_bond, mut from_fund, mut to_clerks, mut stake_to_fund) = (0u64, 0u64, 0u64, 0u64, 0u64);
        if overturned {
            let c = &mut ctx.accounts.case;
            let fund_free = ext::above_rent(&fund_info)?;
            reward = mul_bps(fund_free, p.reward_bps as u64).min(p.reward_court_mult as u64 * c.court_fee).min(p.reward_cap);
            let pay = (spent + reward).min(c.finding_bond + c.to_fund);
            from_bond = pay.min(c.finding_bond);
            from_fund = (pay - from_bond).min(fund_free);
            let bond_rest = c.finding_bond - from_bond;
            ext::shift(&case_info, &reviewer, from_bond)?;
            ext::shift(&case_info, &fund_info, bond_rest)?;
            ext::shift(&fund_info, &reviewer, from_fund)?;
            c.escrow -= c.finding_bond;
            c.finding_bond = 0;
            f.original_option = original;
            f.option = t.option;
            f.votes = t.weights;
            f.seated_weight = t.seated;
            f.answered = t.answered;
            f.grade = t.lowest;
            f.status = F_OVERTURNED;
            ctx.accounts.review_fund.outflow += from_fund;
            ctx.accounts.review_fund.inflow += bond_rest;
            let cn = &mut ctx.accounts.config.counters;
            cn.overturned += 1;
            cn.review_fund_paid += from_bond + from_fund;
        } else {
            if t.met {
                // upheld: the stake to the bench's voting clerks and the Review Fund
                let c = &ctx.accounts.case;
                let voters: Vec<Pubkey> = c.seats.iter().filter(|s| s.votes()).map(|s| s.clerk).collect();
                let each = if voters.is_empty() { 0 } else { mul_bps(r.stake, p.upheld_clerk_bps as u64) / voters.len() as u64 };
                // A2-05: each voter's Clerk account is optional (looked up by address); a share without its account goes to the fund
                for v in voters.iter() {
                    let addr = Pubkey::find_program_address(&[CLERK_SEED, v.as_ref()], &crate::ID).0;
                    // R2-05: the voter's Clerk address must be passed; only an account that is really gone gives its share to the fund
                    let a = ctx.remaining_accounts.iter().find(|a| a.key() == addr).ok_or(E::WrongClerk)?;
                    if *a.owner != crate::ID || a.data_is_empty() {
                        continue;
                    }
                    let mut k: Account<Clerk> = Account::try_from(a)?;
                    ext::shift(&review_info, a, each)?;
                    k.unclaimed += each;
                    k.earned += each;
                    k.exit(&crate::ID)?;
                    to_clerks += each;
                }
                stake_to_fund = r.stake - to_clerks;
                ext::shift(&review_info, &fund_info, stake_to_fund)?;
                r.escrow -= r.stake;
                ctx.accounts.review_fund.inflow += stake_to_fund;
            }
            if !t.met {
                // A2-07: a Full Court without a finding is no overturn, but it is not free either: half the stake to the Review Fund
                let half = r.stake / 2;
                ext::shift(&review_info, &fund_info, half)?;
                r.escrow -= half;
                stake_to_fund = half;
                ctx.accounts.review_fund.inflow += half;
            }
            f.status = if f.option == NONE { F_NO_FINDING } else { F_FINAL };
        }
        f.review_pending = false;
        f.final_after_slot = slot;
        // whatever the review still holds (stake when not upheld, unused court fees) goes back to the reviewer
        let r = &mut ctx.accounts.review;
        let refund = r.escrow;
        ext::shift(&review_info, &reviewer, refund)?;
        r.escrow = 0;
        r.status = R_TALLIED;
        r.option = t.option;
        r.overturned = overturned;
        if refund > 0 {
            emit!(Refunded { case: case_key, to: reviewer.key(), amount: refund, reason: 3 });
        }
        emit!(ReviewTallied {
            case: case_key,
            review: review_key,
            original_option: original,
            court_option: t.option,
            overturned,
            status: ctx.accounts.finding.status,
            weights: t.weights,
            reward,
            paid_from_bond: from_bond,
            paid_from_fund: from_fund,
            stake_to_clerks: to_clerks,
            stake_to_fund,
            refund_to_reviewer: refund,
            cranker: cranker.key(),
            crank_fee: paid,
        });
        Ok(())
    }

    /// Anyone, with a second sealed answer under a counted seat's request commit (another leaf and response commit, bit5 clear, its
    /// call started evidence_gap before the post, FF-23): the seat's vote is void and the clerk's seat fee goes back to the payer from
    /// its unclaimed earnings. When the evidence is Grade A or better (FF-24) and streamed, or its response bytes (in the prover's
    /// buffer) read another letter (FF-03), it is a cherry pick: cheat_bps of the bond is slashed (the prover takes half, up to cheat_cap,
    /// the rest goes to the Review Fund) and the clerk answers no more. Otherwise it is a redraw: no slash. A provisional finding is
    /// re-tallied; a final one stands.
    pub fn prove_cherry_pick<'info>(ctx: Context<'info, ProveCherryPick<'info>>, seat: u8) -> Result<()> {
        let slot = now()?;
        let p = ctx.accounts.config.params;
        let case_key = ctx.accounts.case.key();
        let prover = ctx.accounts.prover.key();
        let t = &ctx.accounts.template;
        let (counted, n_options) = {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let n = ctx.accounts.case.n_options;
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            require!(s.status == S_SEALED, E::SeatState);
            require_keys_eq!(s.template, t.key(), E::WrongAccount);
            (s.clone(), n)
        };
        require_keys_eq!(ctx.accounts.clerk.key, counted.clerk, E::WrongClerk);
        let b = &ctx.accounts.buffer;
        let blen = buffer_head(b, &case_key, seat, &prover)?;
        require!(b.data_len() == ANS_HEAD + blen, E::BadBuffer);
        let (vr, slashable) = {
            let d = b.try_borrow_data()?;
            let pl = apostille::split_payload(&d[ANS_HEAD..])?;
            let vr = apostille::verify(&ctx.accounts.config.apostille_program, &ctx.accounts.apostille_program, &ctx.accounts.apostille_config, &ctx.accounts.notary, &ctx.accounts.batch_log, ctx.accounts.epoch.as_ref().map(|e| e.as_ref()), &pl)?;
            require!(vr.request_commit == counted.request_commit && vr.leaf != counted.leaf && vr.response_commit != counted.response_commit, E::NotACherryPick);
            require!(vr.provider_id == t.provider && vr.endpoint_id == t.endpoint && vr.model_requested_hash == sha256(&[&t.model]), E::NotACherryPick);
            require!(vr.flags & apostille::FLAG_UPSTREAM_ERROR == 0 && !vr.notary_faulted, E::NotACherryPick);
            // FF-33: evidence must be sealed at least at the seat's own grade (a Grade B key cannot void a Grade A seat)
            require!(vr.grade + 1 >= counted.grade, E::NotACherryPick);
            // FF-23: the evidence call started before the salt was public
            require!(vr.after_slot + floors::EVIDENCE_GAP < counted.posted_slot, E::NotACherryPick);
            // a slash needs Grade A evidence (FF-24) that is streamed or whose bytes read another letter (FF-03); any other sealed
            // second answer under the seat's commit is a redraw: it voids the vote, no slash (the hunter sees receipts, not bytes)
            let other_letter = vr.flags & apostille::FLAG_STREAMED == 0
                && !pl.resp.is_empty()
                && sha256(&[TAG_RESP, &counted.salt, pl.resp]) == vr.response_commit
                && matches!(read_answer(pl.resp, &t.locator, &t.stop_ok, &t.close, n_options), Ok(a) if a.option != counted.option);
            let slashable = vr.grade >= 1 && (vr.flags & apostille::FLAG_STREAMED != 0 || other_letter);
            (vr, slashable)
        };
        // the seat is void
        {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            s.status = S_VOID;
            s.option = NONE;
        }
        // money: the fee back to the payer from the clerk's unclaimed, the slash to the prover and the fund
        // FF-28: a Full Court seat's fee goes back to the reviewer who paid it, a bench seat's to the case's payer
        let refund_to = if court(seat) { ctx.accounts.review.as_ref().ok_or(E::BadSeat)?.reviewer } else { ctx.accounts.case.payer };
        require_keys_eq!(ctx.accounts.payer.key(), refund_to, E::WrongRecipient);
        let k = &mut ctx.accounts.clerk;
        let clerk_info = k.to_account_info();
        // FF-29: the fee comes back whole: from the unclaimed earnings first, then from the bond
        let from_unclaimed = counted.fee.min(k.unclaimed);
        let from_bond = (counted.fee - from_unclaimed).min(k.bond);
        let refund = from_unclaimed + from_bond;
        ext::shift(&clerk_info, &ctx.accounts.payer.to_account_info(), refund)?;
        k.unclaimed -= from_unclaimed;
        k.bond -= from_bond;
        // FF-30: a redraw costs miss_bps of the bond (all to the Review Fund); a cherry pick cheat_bps, the prover taking at most half
        // (FF-26: a clerk proving its own spare draw still loses half)
        let slash = if slashable { mul_bps(k.bond, p.cheat_bps as u64) } else { mul_bps(k.bond, p.miss_bps as u64) };
        // A2-03: the prover of a redraw takes half the miss too, so hunting redraws pays for its fees
        let to_prover = if slashable { (slash / 2).min(p.cheat_cap) } else { slash / 2 };
        let to_fund = slash - to_prover;
        ext::shift(&clerk_info, &ctx.accounts.prover.to_account_info(), to_prover)?;
        ext::shift(&clerk_info, &ctx.accounts.review_fund.to_account_info(), to_fund)?;
        k.bond -= slash;
        if slashable {
            k.cheats += 1;
        } else {
            k.misses += 1;
        }
        ctx.accounts.review_fund.inflow += to_fund;
        // a provisional finding is re-tallied, never while a review is pending (FF-30: the court compares with the finding as asked)
        if !court(seat) && ctx.accounts.case.status == C_TALLIED {
            let f = &mut ctx.accounts.finding;
            if !f.is_final(slot) && f.status != F_OVERTURNED && !f.review_pending {
                let t2 = write_tally(&ctx.accounts.case, f);
                f.status = if t2.met { F_PROVISIONAL } else { F_NO_FINDING };
                emit!(FindingRetallied { case: case_key, option: f.option, status: f.status, votes: f.votes, answered: f.answered, grade: f.grade });
            }
        }
        let cn = &mut ctx.accounts.config.counters;
        if slashable {
            cn.cheats += 1;
        }
        cn.seats_void += 1;
        cn.buffers -= 1;
        cn.refunded += refund;
        ext::close(&ctx.accounts.buffer, &ctx.accounts.prover.to_account_info())?;
        emit_cpi!(CherryPickProven {
            case: case_key,
            seat,
            court: court(seat),
            clerk: counted.clerk,
            prover,
            counted_leaf: counted.leaf,
            earlier_leaf: vr.leaf,
            earlier_notary: vr.notary,
            earlier_batch_seq: vr.batch_seq,
            earlier_leaf_index: vr.leaf_index,
            slashed: slashable,
            to_prover,
            to_fund,
            refunded: refund,
        });
        Ok(())
    }

    /// Anyone (FF-13): a counted sealed seat whose Apostille notary was later faulted at or before its batch loses its vote before the
    /// finding is final (the clerk keeps its fee: the fault is the notary's). Pass Apostille's Notary account of that seat.
    pub fn void_faulted_seat(ctx: Context<VoidFaultedSeat>, seat: u8) -> Result<()> {
        let slot = now()?;
        // FF-31: the notary's fault status through Apostille's read-only `notary_status` (its stable interface), never its account bytes
        let (key, faulted, fault_seq) = apostille::notary_status(&ctx.accounts.config.apostille_program, &ctx.accounts.apostille_program, &ctx.accounts.notary)?;
        require!(!ctx.accounts.finding.is_final(slot), E::NotFinal);
        {
            let review = ctx.accounts.review.as_mut().map(|r| &mut ***r);
            let s = seat_mut(&mut ctx.accounts.case, review, seat)?;
            require!(s.status == S_SEALED && s.notary == key, E::SeatState);
            require!(faulted && fault_seq <= s.batch_seq, E::Policy);
            s.status = S_VOID;
            s.option = NONE;
        }
        if !court(seat) && ctx.accounts.case.status == C_TALLIED {
            let f = &mut ctx.accounts.finding;
            if f.status != F_OVERTURNED && !f.review_pending {
                let t2 = write_tally(&ctx.accounts.case, f);
                f.status = if t2.met { F_PROVISIONAL } else { F_NO_FINDING };
                emit!(FindingRetallied { case: f.case, option: f.option, status: f.status, votes: f.votes, answered: f.answered, grade: f.grade });
            }
        }
        ctx.accounts.config.counters.seats_void += 1;
        emit!(SeatVoided { case: ctx.accounts.case.key(), seat, court: court(seat), notary: key, fault_seq });
        Ok(())
    }

    /// Crank, exit_slots after the finding is final (FZ-05: proofs stay possible until then): the Record and the Case close (rent and the rest of the escrow, the finding bond included,
    /// to the payer), the Review closes (rent to the reviewer). The Finding stays for the programs that read it (FF-16).
    pub fn close_case(ctx: Context<CloseCase>) -> Result<()> {
        let slot = now()?;
        let c = &ctx.accounts.case;
        require!(c.status == C_TALLIED, E::CaseState);
        require!(ctx.accounts.finding.is_final(slot), E::NotFinal);
        // FZ-05: the seats stay provable for exit_slots after the finding is final (the clerks' bonds are still locked then)
        require!(slot >= ctx.accounts.finding.final_after_slot.saturating_add(ctx.accounts.config.params.exit_slots), E::NotFinal);
        require_keys_eq!(ctx.accounts.record.key(), c.record, E::WrongAccount);
        if c.review != Pubkey::default() {
            let r = ctx.accounts.review.as_ref().ok_or(E::ReviewState)?;
            require!(r.key() == c.review && r.status == R_TALLIED, E::ReviewState);
            require_keys_eq!(ctx.accounts.reviewer.key(), r.reviewer, E::WrongRecipient);
            ext::close(&r.to_account_info(), &ctx.accounts.reviewer.to_account_info())?;
        }
        let f = &mut ctx.accounts.finding;
        if f.status == F_PROVISIONAL {
            f.status = F_FINAL;
        }
        let returned = c.escrow;
        let payer = ctx.accounts.payer.to_account_info();
        ext::close(&ctx.accounts.record, &payer)?;
        ext::close(&ctx.accounts.case.to_account_info(), &payer)?;
        let cn = &mut ctx.accounts.config.counters;
        cn.open_cases -= 1;
        cn.records -= 1;
        if returned > 0 {
            emit!(Refunded { case: ctx.accounts.finding.case, to: payer.key(), amount: returned, reason: 4 });
        }
        emit!(CaseClosed { case: ctx.accounts.finding.case, rent_to: payer.key(), returned });
        Ok(())
    }

    /// "Program P relied on finding F": counted only when called by another program (CPI, FF-19); emits the caller (the top-level
    /// instruction's program).
    pub fn cite(ctx: Context<Cite>) -> Result<()> {
        let cpi = anchor_lang::solana_program::instruction::get_stack_height() > 1;
        let ixs = &ctx.accounts.instructions;
        require_keys_eq!(ixs.key(), ext::INSTRUCTIONS_ID, E::WrongAccount);
        let cur = solana_instructions_sysvar::load_current_index_checked(ixs)?;
        let top = solana_instructions_sysvar::load_instruction_at_checked(cur as usize, ixs)?;
        let f = &ctx.accounts.finding;
        if cpi {
            ctx.accounts.config.counters.cites += 1;
        }
        emit!(Cited { case: f.case, finding: f.key(), by: top.program_id, cpi, status: f.status });
        Ok(())
    }

    /// Return data (borsh FindingView): the finding with its effective finality at this slot.
    pub fn finding_of(ctx: Context<FindingOf>) -> Result<()> {
        let f = &ctx.accounts.finding;
        let v = FindingView {
            version: 1,
            case: f.case,
            option: f.option,
            status: f.status,
            is_final: f.is_final(now()?),
            standard: f.standard,
            grade: f.grade,
            votes: f.votes,
            answered: f.answered,
            seats: f.seats,
            final_after_slot: f.final_after_slot,
        };
        set_return_data(&anchor_lang::prelude::borsh::to_vec(&v)?);
        Ok(())
    }

    /* ================= wind-down (operator only; never on any public surface) ================= */

    pub fn close_begin(ctx: Context<Admin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.closing = true;
        c.paused = PAUSE_CASES | PAUSE_CLERKS | PAUSE_REVIEWS;
        emit!(ClosingBegun {});
        Ok(())
    }

    /// Closing: any case at once. Answered seats were paid at their posts; everything else the case holds (unanswered seat fees,
    /// cranks, the finding bond) and its rent go to the payer, the Record's rent to its payer, a review's escrow and rent to the
    /// reviewer, the Finding's rent to the payer.
    pub fn force_close_case(ctx: Context<ForceCloseCase>) -> Result<()> {
        require!(ctx.accounts.config.closing, E::NotClosing);
        let c = &ctx.accounts.case;
        require_keys_eq!(ctx.accounts.record.key(), c.record, E::WrongAccount);
        if c.review != Pubkey::default() {
            let r = ctx.accounts.review.as_ref().ok_or(E::ReviewState)?;
            require!(r.key() == c.review, E::ReviewState);
            require_keys_eq!(ctx.accounts.reviewer.key(), r.reviewer, E::WrongRecipient);
            ext::close(&r.to_account_info(), &ctx.accounts.reviewer.to_account_info())?;
        }
        let payer = ctx.accounts.payer.to_account_info();
        let returned = c.escrow;
        ext::close(&ctx.accounts.record, &payer)?;
        ext::close(&ctx.accounts.finding.to_account_info(), &payer)?;
        ext::close(&ctx.accounts.case.to_account_info(), &payer)?;
        let cn = &mut ctx.accounts.config.counters;
        cn.open_cases -= 1;
        cn.records -= 1;
        cn.finding_accounts -= 1;
        emit!(Refunded { case: ctx.accounts.finding.case, to: payer.key(), amount: returned, reason: 5 });
        Ok(())
    }

    /// Closing: a Finding whose case already closed: rent to its payer.
    pub fn close_finding(ctx: Context<CloseFinding>) -> Result<()> {
        require!(ctx.accounts.config.closing, E::NotClosing);
        require!(ctx.accounts.case.data_is_empty(), E::CaseState);
        ext::close(&ctx.accounts.finding.to_account_info(), &ctx.accounts.payer.to_account_info())?;
        ctx.accounts.config.counters.finding_accounts -= 1;
        Ok(())
    }

    /// Closing: a Record never asked, an answer buffer, a Take: rent to whoever paid it (the account says).
    pub fn close_stray(ctx: Context<CloseStray>) -> Result<()> {
        require!(ctx.accounts.config.closing, E::NotClosing);
        let a = &ctx.accounts.account;
        require_keys_eq!(*a.owner, crate::ID, E::WrongAccount);
        let to = ctx.accounts.to.key();
        let kind = {
            let d = a.try_borrow_data()?;
            if d.len() >= REC_HEAD && d[..8] == *REC_MAGIC {
                require!(d[REC_PAYER..REC_PAYER + 32] == to.to_bytes(), E::WrongRecipient);
                1
            } else if d.len() >= ANS_HEAD && d[..8] == *ANS_MAGIC {
                require!(d[ANS_OWNER..ANS_OWNER + 32] == to.to_bytes(), E::WrongRecipient);
                2
            } else if d.len() >= 8 && d[..8] == *Take::DISCRIMINATOR {
                let t = Take::try_deserialize(&mut &d[..])?;
                require_keys_eq!(t.clerk, to, E::WrongRecipient);
                3
            } else {
                return err!(E::WrongAccount);
            }
        };
        ext::close(a, &ctx.accounts.to.to_account_info())?;
        let cn = &mut ctx.accounts.config.counters;
        match kind {
            1 => cn.records -= 1,
            2 => cn.buffers -= 1,
            _ => {}
        }
        Ok(())
    }

    /// Closing: a clerk's bond, earnings and rent to its owner (no exit wait).
    pub fn close_clerk(ctx: Context<CloseClerk>) -> Result<()> {
        require!(ctx.accounts.config.closing, E::NotClosing);
        ext::close(&ctx.accounts.clerk.to_account_info(), &ctx.accounts.owner.to_account_info())?;
        ctx.accounts.config.counters.clerks -= 1;
        Ok(())
    }

    /// Closing: a roll page, a template or a bench: rent to the dev.
    pub fn close_admin_account(ctx: Context<CloseAdminAccount>) -> Result<()> {
        require!(ctx.accounts.config.closing, E::NotClosing);
        let a = &ctx.accounts.account;
        require_keys_eq!(*a.owner, crate::ID, E::WrongAccount);
        let kind = {
            let d = a.try_borrow_data()?;
            require!(d.len() >= 8, E::WrongAccount);
            if d[..8] == *RollPage::DISCRIMINATOR {
                1
            } else if d[..8] == *Template::DISCRIMINATOR {
                2
            } else if d[..8] == *Bench::DISCRIMINATOR {
                3
            } else {
                return err!(E::WrongAccount);
            }
        };
        ext::close(a, &ctx.accounts.dev.to_account_info())?;
        let cn = &mut ctx.accounts.config.counters;
        match kind {
            1 => cn.rolls -= 1,
            2 => cn.templates -= 1,
            _ => cn.benches -= 1,
        }
        Ok(())
    }

    /// Closing, last: the Review Fund, the treasury and the config to the dev; nothing of ours stays open.
    pub fn close_config(ctx: Context<CloseConfig>) -> Result<()> {
        let c = &ctx.accounts.config;
        require!(c.closing, E::NotClosing);
        let k = &c.counters;
        require!(k.open_cases == 0 && k.clerks == 0 && k.templates == 0 && k.benches == 0 && k.rolls == 0 && k.records == 0 && k.finding_accounts == 0 && k.buffers == 0, E::AccountsOpen);
        let dev = ctx.accounts.dev.to_account_info();
        ext::close(&ctx.accounts.review_fund.to_account_info(), &dev)?;
        ext::close(&ctx.accounts.treasury.to_account_info(), &dev)?;
        ext::close(&ctx.accounts.config.to_account_info(), &dev)?;
        Ok(())
    }
}

/// FF-37: a response envelope with nothing but its body (or body_b64), its status and v: no error event, no incomplete mark.
#[allow(dead_code)]
fn complete_envelope(r: &[u8]) -> bool {
    let tail = if r.starts_with(RESP_OPEN) {
        match body_end(r) {
            Some(e) => &r[e + 1..],
            None => return false,
        }
    } else if r.starts_with(b"{\"body_b64\":\"") {
        let s = 13;
        match r[s..].iter().position(|&c| c == b'"') {
            Some(q) => &r[s + q + 1..],
            None => return false,
        }
    } else {
        return false;
    };
    tail.len() > 16 && tail.starts_with(b",\"status\":") && tail.ends_with(b",\"v\":1}") && tail[10..tail.len() - 7].iter().all(|c| c.is_ascii_digit())
}

fn answer_err(e: AnswerError) -> Error {
    match e {
        AnswerError::ResponseTooLong => error!(E::ResponseTooLong),
        AnswerError::NotOk => error!(E::NotOk),
        AnswerError::NotStopped => error!(E::NotStopped),
        AnswerError::NoAnswer => error!(E::NoAnswer),
        AnswerError::BadLetter => error!(E::BadLetter),
    }
}

/// A Record's header checked (owner, magic, PDA by its bump, asker when given): (raw_len, prompt_len).
fn record_head(r: &AccountInfo, asker: Option<&Pubkey>, nonce: u64) -> Result<(usize, usize)> {
    require_keys_eq!(*r.owner, crate::ID, E::BadRecord);
    let d = r.try_borrow_data()?;
    require!(d.len() >= REC_HEAD && d[..8] == *REC_MAGIC, E::BadRecord);
    let a = Pubkey::new_from_array(d[REC_ASKER..REC_ASKER + 32].try_into().unwrap());
    if let Some(x) = asker {
        require_keys_eq!(a, *x, E::BadRecord);
    }
    require!(u64::from_le_bytes(d[REC_NONCE..REC_NONCE + 8].try_into().unwrap()) == nonce, E::BadRecord);
    let addr = Pubkey::create_program_address(&[RECORD_SEED, a.as_ref(), &nonce.to_le_bytes(), &[d[REC_BUMP]]], &crate::ID).map_err(|_| E::BadRecord)?;
    require_keys_eq!(addr, r.key(), E::BadRecord);
    Ok((u32::from_le_bytes(d[REC_RAW_LEN..REC_RAW_LEN + 4].try_into().unwrap()) as usize, u32::from_le_bytes(d[REC_PROMPT_LEN..REC_PROMPT_LEN + 4].try_into().unwrap()) as usize))
}
/// An answer buffer's header checked (owner, magic, case, seat, owner key, PDA): the declared payload length.
fn buffer_head(b: &AccountInfo, case: &Pubkey, seat: u8, owner: &Pubkey) -> Result<usize> {
    require_keys_eq!(*b.owner, crate::ID, E::BadBuffer);
    let d = b.try_borrow_data()?;
    require!(d.len() >= ANS_HEAD && d[..8] == *ANS_MAGIC, E::BadBuffer);
    require!(d[ANS_OWNER..ANS_OWNER + 32] == owner.to_bytes() && d[ANS_CASE..ANS_CASE + 32] == case.to_bytes() && d[ANS_SEAT] == seat, E::BadBuffer);
    let addr = Pubkey::create_program_address(&[ANSWER_SEED, case.as_ref(), &[seat], owner.as_ref(), &[d[ANS_BUMP]]], &crate::ID).map_err(|_| E::BadBuffer)?;
    require_keys_eq!(addr, b.key(), E::BadBuffer);
    Ok(u32::from_le_bytes(d[ANS_LEN..ANS_LEN + 4].try_into().unwrap()) as usize)
}

/* ================= accounts ================= */

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump)]
    pub review_fund: Account<'info, Pool>,
    #[account(init, payer = admin, space = 8 + Pool::INIT_SPACE, seeds = [POOL_SEED, &[POOL_TREASURY]], bump)]
    pub treasury: Account<'info, Pool>,
    /// CHECK: this program's ProgramData (checked in ext::upgrade_authority)
    pub program_data: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Admin<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct SetRootMint<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: an SPL Token or Token-2022 mint (checked by hand)
    pub mint: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(hash: [u8; 32], provider: u16, endpoint: u16, model: Vec<u8>, max_tokens: u32, prefix_len: u32, body_len: u32, locator: Vec<u8>, stop_ok: Vec<u8>, close: Vec<u8>)]
pub struct ProposeTemplate<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = Template::space(model.len(), body_len as usize, locator.len(), stop_ok.len(), close.len()), seeds = [TEMPLATE_SEED, &hash], bump)]
    pub template: Box<Account<'info, Template>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct EditTemplate<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TEMPLATE_SEED, &template.hash], bump = template.bump)]
    pub template: Box<Account<'info, Template>>,
}

#[derive(Accounts)]
pub struct ActivateTemplate<'info> {
    #[account(mut, seeds = [TEMPLATE_SEED, &template.hash], bump = template.bump)]
    pub template: Box<Account<'info, Template>>,
}

#[derive(Accounts)]
#[instruction(id: u16)]
pub struct ProposeBench<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + Bench::INIT_SPACE, seeds = [BENCH_SEED, &id.to_le_bytes()], bump)]
    pub bench: Box<Account<'info, Bench>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ActivateBench<'info> {
    #[account(mut, seeds = [BENCH_SEED, &bench.id.to_le_bytes()], bump = bench.bump)]
    pub bench: Box<Account<'info, Bench>>,
}

#[derive(Accounts)]
pub struct EditBench<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [BENCH_SEED, &bench.id.to_le_bytes()], bump = bench.bump)]
    pub bench: Box<Account<'info, Bench>>,
}

#[derive(Accounts)]
pub struct WithdrawTreasury<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin, has_one = dev @ E::WrongRecipient)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_TREASURY]], bump = treasury.bump)]
    pub treasury: Account<'info, Pool>,
    /// CHECK: Config.dev
    #[account(mut)]
    pub dev: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(provider: u16, page: u16)]
pub struct OpenRoll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = payer, space = ROLL_SPACE, seeds = [ROLL_SEED, &provider.to_le_bytes(), &page.to_le_bytes()], bump)]
    pub roll: AccountLoader<'info, RollPage>,
    /// CHECK: the previous page (checked by hand) when page > 0
    pub previous: Option<UncheckedAccount<'info>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterClerk<'info> {
    #[account(mut)]
    pub key: Signer<'info>,
    /// the owner (= the owner arg) signs: a key someone holds (A2-17)
    pub owner_account: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = key, space = 8 + Clerk::INIT_SPACE, seeds = [CLERK_SEED, key.key().as_ref()], bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetCap<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
}

#[derive(Accounts)]
pub struct PruneClerk<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
}

#[derive(Accounts)]
pub struct ClerkSelf<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
}

#[derive(Accounts)]
pub struct ExitClerk<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump, has_one = owner @ E::WrongRecipient)]
    pub clerk: Box<Account<'info, Clerk>>,
    /// CHECK: the clerk's owner
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct TopUpBond<'info> {
    #[account(mut)]
    pub key: Signer<'info>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimClerk<'info> {
    pub key: Signer<'info>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump, has_one = owner @ E::WrongRecipient)]
    pub clerk: Box<Account<'info, Clerk>>,
    /// CHECK: the clerk's owner
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CreateRecord<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub asker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the Record PDA (made and laid out by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GrowRecord<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the Record (checked by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WriteRecord<'info> {
    pub asker: Signer<'info>,
    /// CHECK: the Record (checked by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseRecord<'info> {
    pub asker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the Record (checked by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    /// CHECK: the Record's payer (checked by hand)
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct PrepareRecord<'info> {
    pub asker: Signer<'info>,
    /// CHECK: the Record (checked by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(nonce: u64, bench_id: u16)]
pub struct Ask<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub asker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [BENCH_SEED, &bench_id.to_le_bytes()], bump = bench.bump)]
    pub bench: Box<Account<'info, Bench>>,
    /// the bench's review bench (required with a review window: the finding bond covers its seat fees, FF-32)
    #[account(seeds = [BENCH_SEED, &review_bench.id.to_le_bytes()], bump = review_bench.bump)]
    pub review_bench: Option<Box<Account<'info, Bench>>>,
    /// CHECK: the Record (checked by hand)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = Case::space(bench.seats.len()), seeds = [CASE_SEED, asker.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(init, payer = payer, space = 8 + Finding::INIT_SPACE, seeds = [FINDING_SEED, case.key().as_ref()], bump)]
    pub finding: Box<Account<'info, Finding>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_TREASURY]], bump = treasury.bump)]
    pub treasury: Account<'info, Pool>,
    /// CHECK: the payer's root-coin token account for the court-fee exemption (read by hand; optional)
    pub holder_token: Option<UncheckedAccount<'info>>,
    /// CHECK: the SlotHashes sysvar (address checked in ext::newest_hash)
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Assign<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    /// CHECK: the SlotHashes sysvar (address checked in ext::seed_from)
    pub slot_hashes: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Redesignate<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    /// CHECK: the SlotHashes sysvar (address checked in ext::seed_from)
    pub slot_hashes: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct TakeSeat<'info> {
    #[account(mut)]
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    #[account(init, payer = key, space = 8 + Take::INIT_SPACE, seeds = [TAKE_SEED, case.key().as_ref(), &[seat], key.key().as_ref()], bump)]
    pub take: Box<Account<'info, Take>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OpenAnswer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the case (its key is a seed; the post checks it)
    pub case: UncheckedAccount<'info>,
    /// CHECK: the buffer PDA (made and laid out by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WriteAnswer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: the case (a seed)
    pub case: UncheckedAccount<'info>,
    /// CHECK: the buffer (checked by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseAnswer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the case (a seed)
    pub case: UncheckedAccount<'info>,
    /// CHECK: the buffer (checked by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct PostSealedAnswer<'info> {
    /// the clerk key (signs, gets the buffer's rent back)
    #[account(mut)]
    pub key: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    /// CHECK: the case's Record (address = case.record; read by hand)
    #[account(address = case.record @ E::WrongAccount)]
    pub record: UncheckedAccount<'info>,
    #[account(seeds = [TEMPLATE_SEED, &template.hash], bump = template.bump)]
    pub template: Box<Account<'info, Template>>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    #[account(seeds = [TAKE_SEED, case.key().as_ref(), &[seat], key.key().as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
    /// CHECK: the clerk's answer buffer (checked by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
    /// CHECK: Config.apostille_program (checked before the CPI)
    pub apostille_program: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub apostille_config: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub notary: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub batch_log: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub epoch: Option<UncheckedAccount<'info>>,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct ReleaseSeat<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [TAKE_SEED, case.key().as_ref(), &[seat], key.key().as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct RevealRelease<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [TAKE_SEED, case.key().as_ref(), &[seat], key.key().as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct ChargeRelease<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [TAKE_SEED, case.key().as_ref(), &[seat], take.clerk.as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct ProveReleased<'info> {
    #[account(mut)]
    pub prover: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    /// CHECK: the case's Record (address = case.record; read by hand)
    #[account(address = case.record @ E::WrongAccount)]
    pub record: UncheckedAccount<'info>,
    #[account(seeds = [TEMPLATE_SEED, &template.hash], bump = template.bump)]
    pub template: Box<Account<'info, Template>>,
    #[account(mut, seeds = [TAKE_SEED, case.key().as_ref(), &[seat], take.clerk.as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    /// CHECK: the prover's buffer (checked by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
    /// CHECK: Config.apostille_program (checked before the CPI)
    pub apostille_program: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub apostille_config: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub notary: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub batch_log: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub epoch: Option<UncheckedAccount<'info>>,
}

#[derive(Accounts)]
pub struct CloseTake<'info> {
    #[account(mut)]
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the case (open, tallied, or already closed)
    pub case: UncheckedAccount<'info>,
    #[account(mut, close = key, seeds = [TAKE_SEED, case.key().as_ref(), &[take.seat], key.key().as_ref()], bump = take.bump)]
    pub take: Box<Account<'info, Take>>,
}

#[derive(Accounts)]
pub struct CommitAttested<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [CLERK_SEED, key.key().as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
}

#[derive(Accounts)]
pub struct RevealAttested<'info> {
    pub key: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
}

#[derive(Accounts)]
pub struct SettleAttested<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
}

#[derive(Accounts)]
pub struct TallyCase<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the case's payer (refunds)
    #[account(mut, address = case.payer @ E::WrongRecipient)]
    pub payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Callback<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the case's callback authority PDA ["callback", case] (signs the CPI; per case, A2-09)
    #[account(seeds = [CALLBACK_SEED, case.key().as_ref()], bump)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: the asker's callback program (= case.callback.program)
    pub callback_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RequestReview<'info> {
    #[account(mut)]
    pub reviewer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    #[account(seeds = [BENCH_SEED, &case.review_bench.to_le_bytes()], bump = court_bench.bump)]
    pub court_bench: Box<Account<'info, Bench>>,
    #[account(init, payer = reviewer, space = Review::space(court_bench.seats.len()), seeds = [REVIEW_SEED, case.key().as_ref()], bump)]
    pub review: Box<Account<'info, Review>>,
    /// CHECK: the SlotHashes sysvar (address checked in ext::newest_hash)
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TallyReview<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Box<Account<'info, Review>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    /// CHECK: the reviewer (= review.reviewer)
    #[account(mut)]
    pub reviewer: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct ProveCherryPick<'info> {
    #[account(mut)]
    pub prover: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    #[account(seeds = [TEMPLATE_SEED, &template.hash], bump = template.bump)]
    pub template: Box<Account<'info, Template>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump)]
    pub clerk: Box<Account<'info, Clerk>>,
    /// CHECK: the case's payer (a bench seat) or the reviewer (a Full Court seat): the clawed-back fee
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    /// CHECK: the prover's buffer (checked by hand)
    #[account(mut)]
    pub buffer: UncheckedAccount<'info>,
    /// CHECK: Config.apostille_program (checked before the CPI)
    pub apostille_program: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub apostille_config: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub notary: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub batch_log: UncheckedAccount<'info>,
    /// CHECK: checked by apostille::verify
    pub epoch: Option<UncheckedAccount<'info>>,
}

#[derive(Accounts)]
pub struct VoidFaultedSeat<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: Config.apostille_program (checked before the CPI)
    pub apostille_program: UncheckedAccount<'info>,
    /// CHECK: Apostille's Notary PDA of the seat's notary (read through its notary_status return data)
    pub notary: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseCase<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the case's Record (= case.record)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    /// CHECK: the case's payer
    #[account(mut, address = case.payer @ E::WrongRecipient)]
    pub payer: UncheckedAccount<'info>,
    /// CHECK: the reviewer when there was a review (else any account; untouched)
    #[account(mut)]
    pub reviewer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Cite<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [FINDING_SEED, finding.case.as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the instructions sysvar (address checked)
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct FindingOf<'info> {
    #[account(seeds = [FINDING_SEED, finding.case.as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
}

#[derive(Accounts)]
pub struct ForceCloseCase<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CASE_SEED, case.asker.as_ref(), &case.nonce.to_le_bytes()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(mut, seeds = [FINDING_SEED, case.key().as_ref()], bump = finding.bump)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the case's Record (= case.record)
    #[account(mut)]
    pub record: UncheckedAccount<'info>,
    #[account(mut, seeds = [REVIEW_SEED, case.key().as_ref()], bump = review.bump)]
    pub review: Option<Box<Account<'info, Review>>>,
    /// CHECK: the case's payer
    #[account(mut, address = case.payer @ E::WrongRecipient)]
    pub payer: UncheckedAccount<'info>,
    /// CHECK: the reviewer when there was a review
    #[account(mut)]
    pub reviewer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseFinding<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [FINDING_SEED, finding.case.as_ref()], bump = finding.bump, has_one = payer @ E::WrongRecipient)]
    pub finding: Box<Account<'info, Finding>>,
    /// CHECK: the finding's case (must be closed)
    #[account(address = finding.case @ E::WrongAccount)]
    pub case: UncheckedAccount<'info>,
    /// CHECK: the finding's payer
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseStray<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: a Record, answer buffer or Take of this program (checked by hand)
    #[account(mut)]
    pub account: UncheckedAccount<'info>,
    /// CHECK: whoever paid it (checked by hand)
    #[account(mut)]
    pub to: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseClerk<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CLERK_SEED, clerk.key.as_ref()], bump = clerk.bump, has_one = owner @ E::WrongRecipient)]
    pub clerk: Box<Account<'info, Clerk>>,
    /// CHECK: the clerk's owner
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseAdminAccount<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin, has_one = dev @ E::WrongRecipient)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: a roll page, template or bench of this program (checked by hand)
    #[account(mut)]
    pub account: UncheckedAccount<'info>,
    /// CHECK: Config.dev
    #[account(mut)]
    pub dev: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ E::NotAdmin, has_one = dev @ E::WrongRecipient)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_REVIEW_FUND]], bump = review_fund.bump)]
    pub review_fund: Account<'info, Pool>,
    #[account(mut, seeds = [POOL_SEED, &[POOL_TREASURY]], bump = treasury.bump)]
    pub treasury: Account<'info, Pool>,
    /// CHECK: Config.dev
    #[account(mut)]
    pub dev: UncheckedAccount<'info>,
}
