//! The marketing bolt-on (docs/marketing-pivot-2026-10-11.md; contract
//! docs/fee-split-pivot-2026-10-11.md §6.2): the airdrop allocation, its
//! vault, the snapshot, claims, the settle/burn and the paper-hands tax — ON
//! THE LAUNCHPAD (P10), with the paper-hands RULE enforced by the composite
//! hook in sigma-gold (§6.3). `sigma-marketing` is retired; this is its port,
//! with the pivot's changes:
//!
//!   • the window is per-launch (24 h–21 d, P4) and the threshold is five
//!     wallets per percent (P3), both fixed by `init_allocation` at creation;
//!   • BOTH end states burn (`settle_marketing`, O11): unmet at `claim_end`,
//!     met at `claim_end + grace`. There is no sweep to the founder;
//!   • the tax period anchors on the wallet's FIRST CLAIM and is the hook's
//!     to measure (`PaperHandsRow.first_claim_at`); this module keeps no
//!     `tax_end`;
//!   • the tax is split three ways by the launch's `LaunchSplit` (O5): team
//!     and dev in tokens to their ATAs, the holders' share BURNED;
//!   • the hook CPIs go to `sigma_gold::enroll_allocation` / `grant_excess`,
//!     and the signer is the launchpad's own MARKET PDA `["market", mint]`,
//!     as `sigma_gold::initialize` already requires.
//!
//! ── THE VAULT'S AUTHORITY IS THE MARKET PDA, NOT THE ALLOCATION PDA ──
//! `create_launch_split` creates `["marketing_vault", mint]` with
//! `token::authority = market`. One signer therefore covers the sigma_gold
//! CPI and the vault transfer/burn in the same handler, and Anchor's
//! optional-account constraints (the create's `Option<marketing_vault>`)
//! cannot name another optional account as `token::authority` anyway. Every
//! `transfer_launch_token` out of the vault and the settle burn below sign
//! with `[MARKET_SEED, mint, market.bump]`.
//!
//! ── WHY THESE HANDLERS LIVE HERE AND NOT IN lib.rs ──
//! Solana forbids A → Token-2022 → A re-entry, so the program that transfers
//! the hooked mint cannot be its hook — which is why the rule is in sigma-gold
//! and the money is here. Every transfer of the launch mint this module makes
//! goes launchpad → Token-2022 → sigma_gold, with the hook's accounts passed
//! as the instruction's REMAINING accounts (`transfer_launch_token`, the
//! Bagwork pattern). The `#[program]` wrappers in lib.rs are one line each
//! (Stream L); lib.rs needs `use marketing::*;` so Anchor's generated
//! `__client_accounts_*` modules resolve at the crate root.
//!
//! Invariants:
//!   • tokens in  == `reserved` == TOTAL_SUPPLY × bps / 10_000, minted by the
//!     create in the same transaction that filled the allocation
//!   • tokens out == proven claims (each floored, capped) to their own
//!     claimant's ATA — nothing else, ever; the remainder BURNS
//!   • Σ claims ≤ reserved at every instant (`MarketingInsolvent` is the belt
//!     to the floors' braces)
//!   • no allocation can strand: at `claim_end` when the threshold was never
//!     met, or 7 days after it when it was, `settle_marketing` is
//!     permissionless and burns what is left
//!   • the founder never claims (`MarketingFounderCannotClaim`), so it never
//!     holds a claim or a row and the tax has no self-paying case
//!   • the marketing authority cannot move tokens: it publishes roots and
//!     nothing else

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
// `token_interface`, NOT `token`: the mint is Token-2022 and every transfer of
// it needs the hook's accounts, so the transfer helper dispatches on the token
// program the caller passed and forwards the remaining accounts.
use anchor_spl::token_interface::{self as token_interface, Burn, Mint, TokenAccount, TokenInterface};
use sigma_gold::program::SigmaGold;

pub mod math;
pub mod merkle;
pub mod state;

pub use math::reserved_for;
pub use state::*;

use crate::constants::*;
use crate::errors::LaunchpadError;
use crate::events::*;
use crate::state::{Config, LaunchSplit, Market};
use crate::transfer_launch_token;

/* ── The creation half, called by `create_launch_split` (Stream L) ────────── */

/// Fill a freshly `init`ed `MarketingAllocation`. Called by
/// `create_launch_split` when `marketing_bps > 0`, BEFORE it mints `reserved`
/// into the vault; the figures the create needs come from here or from
/// `reserved_for`. Checks `bps` (100..=2000, a multiple of 100 —
/// `MarketingBpsOutOfRange`, the existing 6043) and the window
/// (86_400..=1_814_400 — `MarketingWindowOutOfRange`), then fixes the
/// campaign: `threshold_wallets = (bps / 100) × 5`, `claim_end = now +
/// window`, `wallet_cap_bps = 500`, everything else zero. Emits
/// `MarketingAllocated` — the create must not emit it again.
///
/// Takes the bare struct so `&mut ctx.accounts.marketing_allocation` passes
/// through deref coercion whether the slot is `Account`, `Box<Account>` or
/// an `Option` of either (`.as_mut()`), and so the host tests can call it.
#[allow(clippy::too_many_arguments)]
pub fn init_allocation(
    alloc: &mut MarketingAllocation,
    mint: Pubkey,
    founder: Pubkey,
    allocation_bps: u16,
    reserved: u64,
    window_seconds: u32,
    now: i64,
    bump: u8,
    vault_bump: u8,
) -> Result<()> {
    fill_allocation(alloc, mint, founder, allocation_bps, reserved, window_seconds, now, bump, vault_bump)?;
    emit!(MarketingAllocated {
        mint,
        allocation_bps,
        reserved,
        window_seconds,
        threshold_wallets: alloc.threshold_wallets,
        claim_end: alloc.claim_end,
    });
    Ok(())
}

/// `init_allocation` without the event: the validation and the fill, pure,
/// so the host tests pin the figures without a log stub.
#[allow(clippy::too_many_arguments)]
fn fill_allocation(
    a: &mut MarketingAllocation,
    mint: Pubkey,
    founder: Pubkey,
    allocation_bps: u16,
    reserved: u64,
    window_seconds: u32,
    now: i64,
    bump: u8,
    vault_bump: u8,
) -> Result<()> {
    require!(math::bps_in_range(allocation_bps), LaunchpadError::MarketingBpsOutOfRange);
    require!(math::window_in_range(window_seconds), LaunchpadError::MarketingWindowOutOfRange);
    let claim_end = math::claim_end(now, window_seconds)?;

    a.mint = mint;
    a.founder = founder;
    a.allocation_bps = allocation_bps;
    a.reserved = reserved;
    a.launch_at = now;
    a.claim_end = claim_end;
    a.window_seconds = window_seconds;
    a.wallet_cap_bps = MARKETING_WALLET_CAP_BPS;
    a.threshold_wallets = math::threshold_wallets(allocation_bps);
    a.threshold_met = false;
    a.snapshot_root = [0u8; 32];
    a.total_points = 0;
    a.participant_count = 0;
    a.snapshot_version = 0;
    a.snapshot_at = 0;
    a.total_claimed = 0;
    a.claimant_count = 0;
    a.settled = false;
    a.vault_bump = vault_bump;
    a.bump = bump;
    Ok(())
}

/* ── Handlers (the lib.rs wrappers call these one line each) ──────────────── */

/// The launchpad `Config.authority` names (or rotates) the snapshot
/// publisher. `init_if_needed`: the first call creates the singleton, later
/// calls repoint it. The publisher can move no tokens, so a hot keeper key
/// here is the same exposure the retired program's `Config.authority` was.
pub fn set_marketing_authority(ctx: Context<SetMarketingAuthority>, new_authority: Pubkey) -> Result<()> {
    let m = &mut ctx.accounts.marketing_authority;
    m.authority = new_authority;
    m.bump = ctx.bumps.marketing_authority;
    emit!(MarketingAuthoritySet { authority: new_authority });
    Ok(())
}

/// The marketing authority publishes (or replaces) the leaderboard snapshot.
/// Allowed only while the window is open: after `claim_end` the threshold
/// verdict is final and a new root would let the authority re-cut a settled
/// pie. The threshold latches — once met, a later thinner snapshot cannot
/// un-meet it and turn every claim off. The founder's wallet is excluded from
/// `participant_count` server-side (O11); nothing on chain can count it.
pub fn publish_marketing_snapshot(
    ctx: Context<PublishMarketingSnapshot>,
    root: [u8; 32],
    total_points: u64,
    participant_count: u32,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts.allocation;
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(math::snapshot_open(now, a.claim_end), LaunchpadError::MarketingSnapshotClosed);
    require!(
        root != [0u8; 32] && total_points > 0 && participant_count > 0,
        LaunchpadError::MarketingInvalidSnapshot
    );
    // A REPLACEMENT SNAPSHOT MAY NOT SHRINK `total_points` — it is the
    // denominator of every entitlement and is not verifiable on chain. See
    // `math::snapshot_monotonic` for why the count is deliberately not gated.
    require!(
        math::snapshot_monotonic(a.snapshot_version, total_points, a.total_points),
        LaunchpadError::MarketingSnapshotNotMonotonic
    );

    a.snapshot_root = root;
    a.total_points = total_points;
    a.participant_count = participant_count;
    a.snapshot_version = a
        .snapshot_version
        .checked_add(1)
        .ok_or(LaunchpadError::MathOverflow)?;
    a.snapshot_at = now;
    a.threshold_met |= participant_count >= a.threshold_wallets as u32;

    emit!(MarketingSnapshotPublished {
        mint: a.mint,
        version: a.snapshot_version,
        total_points,
        participant_count,
        threshold_met: a.threshold_met,
    });
    Ok(())
}

/// Claimant proves (wallet, points) against the current root and takes their
/// whole entitlement, less what they already took. Repeatable; a re-snapshot
/// that grew a share pays the delta, one that shrank it pays nothing more.
/// `MarketingInsolvent` is the belt to the math's braces: even if a
/// re-snapshot moved everyone's share after they claimed at the old one, this
/// claim can never pull the book past `reserved` or the vault below zero.
///
/// The bookkeeping is written before the CPIs: the hook's `enroll_allocation`
/// needs the wallet's NEW cumulative total (it is the base of the free 20%),
/// and the payout must be committed before the transfer that realises it.
/// Remaining accounts are the hook's, resolved by the client from the mint's
/// validation account (the composite list: gold config, gold vault, the
/// holder rows of the source owner — the MARKET PDA, which has none — and of
/// the claimant, the claimant's `["ph", mint, claimant]` row, the gold
/// program and the validation account itself). The source owner has no row,
/// so the hook passes the payout untouched.
pub fn claim_marketing<'info>(
    ctx: Context<'_, '_, '_, 'info, ClaimMarketing<'info>>,
    points: u64,
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &ctx.accounts.allocation;
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(a.snapshot_version > 0, LaunchpadError::MarketingNoSnapshot);
    require!(a.threshold_met, LaunchpadError::MarketingThresholdNotMet);
    require!(math::claims_open(now, a.claim_end), LaunchpadError::MarketingClaimsClosed);
    require!(points > 0, LaunchpadError::MarketingInvalidPoints);

    let claimant = ctx.accounts.claimant.key();
    // The founder is refused on identity alone, before its proof is even
    // read: paying it would be self-dealing from its own vault, and under the
    // burn rule its share simply burns with the remainder. This also removes
    // the one void case the tax had — a founder-claimant's dev leg would have
    // been a transfer to itself.
    require!(claimant != a.founder, LaunchpadError::MarketingFounderCannotClaim);
    require!(
        merkle::verify(&a.snapshot_root, merkle::leaf(&claimant, points), &proof),
        LaunchpadError::MarketingInvalidProof
    );

    let entitlement = math::entitlement(a.reserved, points, a.total_points, a.wallet_cap_bps)?;
    let delta = entitlement.saturating_sub(ctx.accounts.claim.claimed);
    require!(delta > 0, LaunchpadError::MarketingNothingToClaim);
    let total_claimed = a
        .total_claimed
        .checked_add(delta)
        .ok_or(LaunchpadError::MathOverflow)?;
    require!(total_claimed <= a.reserved, LaunchpadError::MarketingInsolvent);
    require!(delta <= ctx.accounts.vault.amount, LaunchpadError::MarketingInsolvent);

    let mint_key = a.mint;
    let decimals = ctx.accounts.mint.decimals;
    let market_bump = ctx.accounts.market.bump;

    let claimed_total = {
        let a = &mut ctx.accounts.allocation;
        let c = &mut ctx.accounts.claim;
        // `delta > 0` above means a wallet's first successful claim is the
        // only one that sees `claimed == 0` — so this counts unique wallets.
        if c.claimed == 0 {
            a.claimant_count = a
                .claimant_count
                .checked_add(1)
                .ok_or(LaunchpadError::MathOverflow)?;
        }
        // Idempotent on a re-claim; on the init path this is what fills the
        // fresh account.
        c.allocation = a.key();
        c.claimant = claimant;
        c.bump = ctx.bumps.claim;
        c.claimed = c
            .claimed
            .checked_add(delta)
            .ok_or(LaunchpadError::MathOverflow)?;
        a.total_claimed = total_claimed;
        c.claimed
    };

    let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
    // 1. Tell the hook this wallet is now measured, at its new base. The
    //    market PDA signs (the hook accepts no other caller); the claimant's
    //    own signature carries through as the row's payer, so a row can only
    //    ever be opened by the wallet it taxes.
    sigma_gold::cpi::enroll_allocation(
        CpiContext::new_with_signer(
            ctx.accounts.gold_program.to_account_info(),
            sigma_gold::cpi::accounts::EnrollAllocation {
                market: ctx.accounts.market.to_account_info(),
                payer: ctx.accounts.claimant.to_account_info(),
                wallet: ctx.accounts.claimant.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                row: ctx.accounts.row.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
            &[market_seeds],
        ),
        claimed_total,
    )?;
    // 2. The payout, hooked. The vault's authority is the market PDA.
    transfer_launch_token(
        &ctx.accounts.token_program.to_account_info(),
        ctx.accounts.vault.to_account_info(),
        ctx.accounts.mint.to_account_info(),
        ctx.accounts.claimant_token.to_account_info(),
        ctx.accounts.market.to_account_info(),
        ctx.remaining_accounts,
        delta,
        decimals,
        &[market_seeds],
    )?;

    emit!(MarketingClaimed {
        mint: mint_key,
        claimant,
        amount: delta,
        claimed_total,
    });
    Ok(())
}

/// Burn whatever is left and close the book. PERMISSIONLESS — nothing is
/// paid to anyone, so any cranker may fire it (the house cron at the
/// deadline, or anybody). Allowed at `claim_end` when the threshold was never
/// met (P5: "the allocation burns instantly. No refund, no extension"), or
/// 7 days after it when it was (every claimant has had a week; the remainder
/// burns too — O11). A burn is not a transfer, so the hook does not run and
/// no remaining accounts are needed.
pub fn settle_marketing(ctx: Context<SettleMarketing>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &ctx.accounts.allocation;
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(
        math::settle_allowed(now, a.claim_end, a.threshold_met),
        LaunchpadError::MarketingSettleNotYetAllowed
    );

    let burned = ctx.accounts.vault.amount;
    if burned > 0 {
        let mint_key = a.mint;
        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.accounts.market.bump]];
        token_interface::burn(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.mint.to_account_info(),
                    from: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            burned,
        )?;
    }

    let a = &mut ctx.accounts.allocation;
    a.settled = true;
    emit!(MarketingSettled {
        mint: a.mint,
        burned,
        threshold_met: a.threshold_met,
    });
    Ok(())
}

/// A claimant prepays the paper-hands tax on `excess` — the amount its next
/// outflow would push past the free 20% of its claim in the live window. The
/// hook cannot take the tax itself (a hook can refuse and record, never move
/// tokens), so this program moves 33% of the excess and, FIRST, has the hook
/// record the allowance: the grant re-anchors the window so this very tax —
/// which is itself an outflow the hook measures — and the sell that follows
/// both land inside it and are covered by it.
///
/// The tax leaves the payer's token account three ways by the launch's
/// `LaunchSplit` (O5), the same ratio rule the creator leg uses: `team = tax ×
/// team_bps / 50` to the team wallet's token account (required on the wire
/// when `team_bps > 0` — `TeamWalletMissing`, the split cannot be routed
/// around here either), `holders = tax × holders_bps / 50` BURNED (Gold
/// reflects lamports, not tokens; a burn is the token-denominated reflection),
/// `dev = tax − team − holders` to the founder's ATA. The two transfers are
/// hooked and the burn is not; the hook admits the transfers because the
/// grant prepaid `excess` plus the team and dev legs (the measured outflows).
///
/// Only a wallet with a `MarketingClaim` can owe this; a wallet that never
/// claimed has no row and is never measured. The founder can never hold a
/// claim, so it reads as `MarketingNotAClaimant` like any stranger. Whether
/// the wallet's 7-day period is still running is the HOOK's to know
/// (`PaperHandsRow.first_claim_at`, O11), not this module's.
pub fn pay_paper_hands_tax<'info>(
    ctx: Context<'_, '_, '_, 'info, PayPaperHandsTax<'info>>,
    excess: u64,
) -> Result<()> {
    require!(excess > 0, LaunchpadError::MarketingNothingDue);
    let a = &ctx.accounts.allocation;
    let wallet = ctx.accounts.payer.key();
    require_claimant(&ctx.accounts.claim.to_account_info(), a.key(), wallet)?;

    // `excess > 0` makes this ≥ 1 (it rounds up); the check is the belt.
    let tax = math::tax_for_excess(excess)?;
    require!(tax > 0, LaunchpadError::MarketingNothingDue);
    let s = &ctx.accounts.split;
    let (team, holders, dev) = math::split_tax(tax, s.team_bps, s.holders_bps)?;

    // The team destination is REQUIRED whenever the split pays a team, even
    // when this particular tax floors its cut to 0 — one wire shape per
    // launch, not per amount. Any token account of the mint owned by the
    // team wallet qualifies (its ATA in practice); the money is the team's
    // whichever of its accounts receives it.
    let team_token = if s.team_bps > 0 {
        let t = ctx
            .accounts
            .team_token
            .as_ref()
            .ok_or(LaunchpadError::TeamWalletMissing)?;
        require_keys_eq!(t.owner, s.team_wallet, LaunchpadError::TeamWalletMissing);
        Some(t)
    } else {
        None
    };

    let mint_key = a.mint;
    let decimals = ctx.accounts.mint.decimals;
    let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.accounts.market.bump]];

    // 1. The grant FIRST, for what the hook will MEASURE: the excess the
    //    payer is about to sell, plus the team and dev legs of the tax, which
    //    leave the payer as hooked transfers. The holders' leg is a BURN the
    //    hook never sees — prepaying it too would leave `tax × holders / 50`
    //    of untaxed allowance on the row after every payment (found by the
    //    localnet suite, 2026-10-11).
    let measured = team.checked_add(dev).ok_or(LaunchpadError::MathOverflow)?;
    sigma_gold::cpi::grant_excess(
        CpiContext::new_with_signer(
            ctx.accounts.gold_program.to_account_info(),
            sigma_gold::cpi::accounts::GrantExcess {
                market: ctx.accounts.market.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                wallet: ctx.accounts.payer.to_account_info(),
                row: ctx.accounts.row.to_account_info(),
            },
            &[market_seeds],
        ),
        excess,
        measured,
    )?;

    // 2. Team — hooked, the payer signs its own outflow.
    if team > 0 {
        let t = team_token.expect("team > 0 implies team_bps > 0 implies the account was required");
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.payer_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            t.to_account_info(),
            ctx.accounts.payer.to_account_info(),
            ctx.remaining_accounts,
            team,
            decimals,
            &[],
        )?;
    }
    // 3. Holders — BURNED from the payer's account. Not a transfer: the hook
    //    does not run, every holder's share of supply rises pro-rata.
    if holders > 0 {
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.mint.to_account_info(),
                    from: ctx.accounts.payer_token.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                },
            ),
            holders,
        )?;
    }
    // 4. Dev — hooked, to the founder's ATA (created by the payer if the
    //    founder has never held the coin).
    if dev > 0 {
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.payer_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.founder_token.to_account_info(),
            ctx.accounts.payer.to_account_info(),
            ctx.remaining_accounts,
            dev,
            decimals,
            &[],
        )?;
    }

    emit!(PaperHandsTaxPaid {
        mint: mint_key,
        wallet,
        excess,
        tax,
        team,
        dev,
        burned: holders,
    });
    Ok(())
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/// The payer's `MarketingClaim` for this allocation must exist and be theirs.
/// Read by hand rather than typed so a wallet that never claimed gets
/// `MarketingNotAClaimant` instead of Anchor's generic not-initialized; the
/// PDA seeds already bind the address to (allocation, payer), so the field
/// checks are the belt to that brace.
fn require_claimant(claim: &AccountInfo, allocation: Pubkey, wallet: Pubkey) -> Result<()> {
    require!(
        !claim.data_is_empty() && claim.owner == &crate::ID,
        LaunchpadError::MarketingNotAClaimant
    );
    let data = claim.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let c = MarketingClaim::try_deserialize(&mut slice).map_err(|_| LaunchpadError::MarketingNotAClaimant)?;
    require!(
        c.allocation == allocation && c.claimant == wallet && c.claimed > 0,
        LaunchpadError::MarketingNotAClaimant
    );
    Ok(())
}

/* ── Account contexts ───────────────────────────────────────────────────── */

/// `set_marketing_authority` — the launchpad `Config.authority` signs and
/// pays the singleton's rent on the first call.
#[derive(Accounts)]
pub struct SetMarketingAuthority<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ LaunchpadError::MarketingUnauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + MarketingAuthority::INIT_SPACE,
        seeds = [MARKETING_AUTHORITY_SEED],
        bump
    )]
    pub marketing_authority: Box<Account<'info, MarketingAuthority>>,
    pub system_program: Program<'info, System>,
}

/// `publish_marketing_snapshot` — the marketing authority signs.
#[derive(Accounts)]
pub struct PublishMarketingSnapshot<'info> {
    #[account(
        seeds = [MARKETING_AUTHORITY_SEED],
        bump = marketing_authority.bump,
        has_one = authority @ LaunchpadError::MarketingUnauthorized,
    )]
    pub marketing_authority: Box<Account<'info, MarketingAuthority>>,
    pub authority: Signer<'info>,
    #[account(mut, seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
}

/// `claim_marketing`. Boxed throughout (as every context below that moves or
/// creates token accounts): the typed accounts plus two `init_if_needed`s are
/// past the BPF stack frame on this toolchain, and boxing costs nothing on
/// the wire. Remaining accounts: the composite hook's extras for a transfer
/// whose source owner is the market PDA and whose destination owner is the
/// claimant (see the handler).
#[derive(Accounts)]
pub struct ClaimMarketing<'info> {
    #[account(mut, seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    /// The launch's market — the vault's token authority AND the signer the
    /// sigma_gold CPI requires. Seeds-checked; `has_one` is not needed, the
    /// seed binds it to the allocation's mint.
    #[account(seeds = [MARKET_SEED, allocation.mint.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    /// Running tally for this wallet — created on its first claim (it pays
    /// the rent), reused on every later one.
    #[account(
        init_if_needed,
        payer = claimant,
        space = 8 + MarketingClaim::INIT_SPACE,
        seeds = [MARKETING_CLAIM_SEED, allocation.key().as_ref(), claimant.key().as_ref()],
        bump
    )]
    pub claim: Box<Account<'info, MarketingClaim>>,
    #[account(address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Custody for the whole allocation; authority = the MARKET PDA.
    #[account(
        mut,
        seeds = [MARKETING_VAULT_SEED, allocation.mint.as_ref()],
        bump = allocation.vault_bump,
        token::mint = mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub claimant: Signer<'info>,
    /// Destination — the claimant's ATA, created here if they have never held
    /// the coin (they pay that one-time rent themselves).
    #[account(
        init_if_needed,
        payer = claimant,
        associated_token::mint = mint,
        associated_token::authority = claimant,
        associated_token::token_program = token_program,
    )]
    pub claimant_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the claimant's ["ph", mint, claimant] under sigma_gold — empty
    /// on a first claim, created by the `enroll_allocation` CPI with the
    /// claimant paying; the hook program checks everything about it.
    #[account(
        mut,
        seeds = [sigma_gold::constants::PH_SEED, allocation.mint.as_ref(), claimant.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub row: UncheckedAccount<'info>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// `settle_marketing` — permissionless; no signer at all, nothing is paid.
#[derive(Accounts)]
pub struct SettleMarketing<'info> {
    #[account(mut, seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    /// The vault's token authority — signs the burn.
    #[account(seeds = [MARKET_SEED, allocation.mint.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    /// Writable: a burn lowers the supply.
    #[account(mut, address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        seeds = [MARKETING_VAULT_SEED, allocation.mint.as_ref()],
        bump = allocation.vault_bump,
        token::mint = mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// `pay_paper_hands_tax`. Remaining accounts: the composite hook's extras for
/// transfers whose source owner is the payer and whose destination owners are
/// the founder AND (when `team_bps > 0`) the team wallet — the union, since
/// one instruction makes both transfers.
#[derive(Accounts)]
pub struct PayPaperHandsTax<'info> {
    #[account(seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    /// Signs the `grant_excess` CPI.
    #[account(seeds = [MARKET_SEED, allocation.mint.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    /// The launch's locked split — how the tax divides. Every marketing
    /// launch has one: the allocation is only ever created by
    /// `create_launch_split`.
    #[account(seeds = [SPLIT_SEED, allocation.mint.as_ref()], bump = split.bump)]
    pub split: Box<Account<'info, LaunchSplit>>,
    /// Writable: the holders' share is burned.
    #[account(mut, address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["mclaim", allocation, payer] — unchecked by type so a wallet
    /// that never claimed reads as `MarketingNotAClaimant`; owner,
    /// discriminator and fields are verified in the handler.
    #[account(seeds = [MARKETING_CLAIM_SEED, allocation.key().as_ref(), payer.key().as_ref()], bump)]
    pub claim: UncheckedAccount<'info>,
    /// The claimant paying its own tax — and the one-time rent of the
    /// founder's ATA if the founder has never held the coin.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: pinned to the allocation's founder — the dev leg's recipient.
    #[account(address = allocation.founder)]
    pub founder: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = founder,
        associated_token::token_program = token_program,
    )]
    pub founder_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The team wallet's token account of the mint — REQUIRED when
    /// `split.team_bps > 0` (`TeamWalletMissing`), and checked
    /// `owner == split.team_wallet` in the handler; pass the program id
    /// (Anchor's `None`) on a launch with no team share.
    #[account(mut, token::mint = mint, token::token_program = token_program)]
    pub team_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// CHECK: the payer's ["ph", mint, payer] under sigma_gold; the
    /// `grant_excess` CPI requires it to exist (`BadRow`) and writes it.
    #[account(
        mut,
        seeds = [sigma_gold::constants::PH_SEED, allocation.mint.as_ref(), payer.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub row: UncheckedAccount<'info>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/* ── Unit tests: the creation-time fill ─────────────────────────────────── */
#[cfg(test)]
mod tests {
    use super::*;

    fn blank() -> MarketingAllocation {
        let zeros = [0u8; MarketingAllocation::INIT_SPACE];
        MarketingAllocation::deserialize(&mut &zeros[..]).unwrap()
    }

    fn fill(bps: u16, window: u32) -> Result<MarketingAllocation> {
        let mut a = blank();
        fill_allocation(
            &mut a,
            Pubkey::new_from_array([1u8; 32]),
            Pubkey::new_from_array([2u8; 32]),
            bps,
            math::reserved_for(bps)?,
            window,
            1_700_000_000,
            250,
            251,
        )?;
        Ok(a)
    }

    /// The deliverable's four thresholds, read off a filled account rather
    /// than the predicate alone — so the fill is what is pinned.
    #[test]
    fn the_fill_sets_five_wallets_per_percent() {
        assert_eq!(fill(100, 86_400).unwrap().threshold_wallets, 5);
        assert_eq!(fill(300, 86_400).unwrap().threshold_wallets, 15);
        assert_eq!(fill(1_000, 86_400).unwrap().threshold_wallets, 50);
        assert_eq!(fill(2_000, 86_400).unwrap().threshold_wallets, 100);
    }

    #[test]
    fn the_fill_fixes_the_campaign_and_zeroes_the_rest() {
        let a = fill(2_000, 7 * 86_400).unwrap();
        assert_eq!(a.mint, Pubkey::new_from_array([1u8; 32]));
        assert_eq!(a.founder, Pubkey::new_from_array([2u8; 32]));
        assert_eq!(a.allocation_bps, 2_000);
        assert_eq!(a.reserved, 200_000_000_000_000, "20% of the supply");
        assert_eq!(a.launch_at, 1_700_000_000);
        assert_eq!(a.claim_end, 1_700_000_000 + 7 * 86_400);
        assert_eq!(a.window_seconds, 7 * 86_400);
        assert_eq!(a.wallet_cap_bps, 500);
        assert!(!a.threshold_met);
        assert_eq!(a.snapshot_root, [0u8; 32]);
        assert_eq!((a.total_points, a.participant_count, a.snapshot_version, a.snapshot_at), (0, 0, 0, 0));
        assert_eq!((a.total_claimed, a.claimant_count), (0, 0));
        assert!(!a.settled);
        assert_eq!((a.vault_bump, a.bump), (251, 250));
    }

    /// The slider's bounds through the fill: the existing 6043 for bps, the
    /// new `MarketingWindowOutOfRange` for the window, bps checked first.
    #[test]
    fn the_fill_refuses_the_slider_and_window_bounds() {
        assert_eq!(fill(0, 86_400).err().unwrap(), LaunchpadError::MarketingBpsOutOfRange.into());
        assert_eq!(fill(50, 86_400).err().unwrap(), LaunchpadError::MarketingBpsOutOfRange.into());
        assert_eq!(fill(150, 86_400).err().unwrap(), LaunchpadError::MarketingBpsOutOfRange.into(), "half percents");
        assert_eq!(fill(2_100, 86_400).err().unwrap(), LaunchpadError::MarketingBpsOutOfRange.into());
        assert_eq!(fill(100, 86_399).err().unwrap(), LaunchpadError::MarketingWindowOutOfRange.into());
        assert_eq!(fill(100, 1_814_401).err().unwrap(), LaunchpadError::MarketingWindowOutOfRange.into());
        assert!(fill(100, 86_400).is_ok(), "24 h");
        assert!(fill(100, 1_814_400).is_ok(), "21 d");
        assert_eq!(
            fill(0, 0).err().unwrap(),
            LaunchpadError::MarketingBpsOutOfRange.into(),
            "with both wrong, the slider is named first"
        );
    }

    /// The event-emitting entry point runs the same fill (the host log stub
    /// swallows the emit).
    #[test]
    fn init_allocation_is_the_fill_plus_the_event() {
        let mut a = blank();
        init_allocation(
            &mut a,
            Pubkey::new_from_array([1u8; 32]),
            Pubkey::new_from_array([2u8; 32]),
            500,
            math::reserved_for(500).unwrap(),
            3 * 86_400,
            1_700_000_000,
            7,
            9,
        )
        .unwrap();
        assert_eq!(a.threshold_wallets, 25);
        assert_eq!(a.claim_end, 1_700_000_000 + 3 * 86_400);
        assert_eq!(a.reserved, 50_000_000_000_000);
    }
}
