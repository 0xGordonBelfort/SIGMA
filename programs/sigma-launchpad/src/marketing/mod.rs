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
/// `create_launch_split` / `create_launch_split_v2` when `marketing_bps > 0`,
/// BEFORE it mints `reserved` into the vault; the figures the create needs
/// come from here or from `reserved_for`. Checks `bps` (100..=2000, a
/// multiple of 100 — `MarketingBpsOutOfRange`, the existing 6043) and the
/// window (86_400..=1_814_400 — `MarketingWindowOutOfRange`), then fixes the
/// campaign: `claim_end = now + window`, everything else zero, and by mode —
///   • farmed: `threshold_wallets = (bps / 100) × 5`, `wallet_cap_bps = 500`;
///   • founder-curated (`curated`, founder 2026-10-17: "no farming, no
///     points, no threshold"): `threshold_wallets = 0` (the first publish
///     latches) and `wallet_cap_bps = 10_000` (a slice is paid whole).
/// Emits `MarketingAllocated` — the create must not emit it again. The curated
/// figures are set HERE, inside the fill, so the event carries the threshold
/// the account holds (0), never the farmed one patched over afterwards.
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
    curated: bool,
) -> Result<()> {
    fill_allocation(alloc, mint, founder, allocation_bps, reserved, window_seconds, now, bump, vault_bump, curated)?;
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
    curated: bool,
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
    a.wallet_cap_bps = if curated { MARKETING_CURATED_WALLET_CAP_BPS } else { MARKETING_WALLET_CAP_BPS };
    a.threshold_wallets = if curated { 0 } else { math::threshold_wallets(allocation_bps) };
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

/// `create_launch_split_v2`'s `marketing_mode` byte, read: 0 farmed, 1
/// founder-curated, anything else `MarketingModeInvalid`. (Curated without an
/// allocation is refused by the create body, which knows `marketing_bps`.)
pub fn curated_from_mode(marketing_mode: u8) -> Result<bool> {
    match marketing_mode {
        MARKETING_MODE_FARMED => Ok(false),
        MARKETING_MODE_CURATED => Ok(true),
        _ => Err(LaunchpadError::MarketingModeInvalid.into()),
    }
}

/* ── Handlers (the lib.rs wrappers call these one line each) ──────────────── */

/// The launchpad `Config.authority` names (or rotates) the snapshot
/// publisher. `init_if_needed`: the first call creates the singleton, later
/// calls repoint it. The publisher can move no tokens, so a hot keeper key
/// here is the same exposure the retired program's `Config.authority` was.
pub fn set_marketing_authority(ctx: Context<SetMarketingAuthority>, new_authority: Pubkey) -> Result<()> {
    // Audit #20: a zero publisher can sign nothing — every farmed allocation
    // would sit unpublished until Config.authority repoints it.
    require_keys_neq!(new_authority, Pubkey::default(), LaunchpadError::AdminKeyIsDefault);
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
///
/// A founder-curated allocation is refused (`MarketingCuratedFounderPublish`,
/// 2026-10-17): its slices are the founder's direct allocation and are paid
/// only on the founder's own signature (`publish_curated_snapshot`) — a
/// server key must not be able to point a slice of supply at any wallet.
pub fn publish_marketing_snapshot(
    ctx: Context<PublishMarketingSnapshot>,
    root: [u8; 32],
    total_points: u64,
    participant_count: u32,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts.allocation;
    require!(!a.is_curated(), LaunchpadError::MarketingCuratedFounderPublish);
    write_snapshot(a, root, total_points, participant_count, now)
}

/// The founder publishes (or replaces) a CURATED allocation's slices
/// (founder, 2026-10-17: "you assign specific wallets slices of the
/// percentage directly"). Signed by `allocation.founder`; curated only
/// (`MarketingNotCurated`). The leaves are the snapshot leaf `(wallet,
/// slice)`, the slice in bps of SUPPLY, and `total_points` is fixed at
/// `allocation_bps` — so `entitlement = reserved × slice / allocation_bps` is
/// exactly the slice of supply, every republish keeps the same denominator
/// (`snapshot_monotonic` passes on equality), and Σ slices ≤ allocation_bps
/// keeps the book solvent (`MarketingInsolvent` is the belt). The threshold
/// is 0, so the first publish latches it. Same refusals as the farmed
/// publish: settled, `now ≥ claim_end`, a zero root or count.
///
/// COMPARE-AND-SWAP ON `total_claimed` (review fix, 2026-10-17). The slice
/// rule "never undercut a claim; Σ max(slice, claimed) ≤ allocation_bps" is
/// planned in the founder's browser from the claims it read, and a claim
/// that lands under the still-live root between that read and this publish
/// is invisible to the plan: the new slices can then promise more than is
/// left, and the last claim fails `MarketingInsolvent` with its tokens
/// burning at settle. `total_claimed` only ever grows (every claim adds its
/// delta; nothing subtracts), so equality with the figure the plan was built
/// from proves no claim landed since — and a moved figure is refused
/// (`MarketingCuratedClaimsMoved`) so the founder re-reads and re-plans.
pub fn publish_curated_snapshot(
    ctx: Context<PublishCuratedSnapshot>,
    root: [u8; 32],
    participant_count: u32,
    expected_total_claimed: u64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &mut ctx.accounts.allocation;
    curated_publish_allowed(a, now, expected_total_claimed)?;
    let total_points = a.allocation_bps as u64;
    write_snapshot(a, root, total_points, participant_count, now)
}

/// The curated publish's own refusals, before the shared writer's. The
/// terminal ones come first — a stale read of a settled or closed allocation
/// is named for what it is, not as a moved claim the founder would re-plan
/// against for nothing — then the compare-and-swap. Crate-level (outside the
/// `#[program]` mod) and pure, so the host tests drive it directly.
fn curated_publish_allowed(a: &MarketingAllocation, now: i64, expected_total_claimed: u64) -> Result<()> {
    require!(a.is_curated(), LaunchpadError::MarketingNotCurated);
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(math::snapshot_open(now, a.claim_end), LaunchpadError::MarketingSnapshotClosed);
    require!(a.total_claimed == expected_total_claimed, LaunchpadError::MarketingCuratedClaimsMoved);
    Ok(())
}

/// The one snapshot writer both publishes share: the refusals, the latch and
/// the event. Crate-level, outside the `#[program]` mod (Anchor 0.31.1 turns
/// every fn inside it into an instruction).
fn write_snapshot(
    a: &mut MarketingAllocation,
    root: [u8; 32],
    total_points: u64,
    participant_count: u32,
    now: i64,
) -> Result<()> {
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

/// RETIRED (founder's pre-launch marketing directive, 2026-10-17;
/// docs/pre-launch-marketing-2026-10-17.md §3.3): every claim is
/// `claim_marketing_v2`, which carries the allocation's gate and the wallet's
/// member account so the founder's whitelist and removals are enforced on
/// chain. Left open, this door would pay a removed or unlisted wallet straight
/// past both. The wire stays (deployed); the body refuses BEFORE any write —
/// the `init_if_needed` accounts above it are never created, because a failed
/// instruction rolls the whole transaction back.
pub fn claim_marketing<'info>(
    ctx: Context<'_, '_, '_, 'info, ClaimMarketing<'info>>,
    points: u64,
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    if true {
        return Err(LaunchpadError::MarketingClaimUseV2.into());
    }
    let claim_bump = ctx.bumps.claim;
    let remaining = ctx.remaining_accounts;
    let c = &mut *ctx.accounts;
    pay_claim(
        ClaimParts {
            allocation: &mut c.allocation,
            market: &c.market,
            claim: &mut c.claim,
            claim_bump,
            mint: &c.mint,
            vault: &c.vault,
            claimant: &c.claimant,
            claimant_token: &c.claimant_token,
            row: &c.row,
            gold_program: &c.gold_program,
            token_program: &c.token_program,
            system_program: &c.system_program,
            remaining,
        },
        points,
        proof,
        MARKETING_GATE_OPEN,
        MARKETING_MEMBER_CLEARED,
    )
}

/// The claim (2026-10-17): `claim_marketing`'s accounts and arguments plus
/// the allocation's `["mgate", allocation]` and the claimant's `["mmember",
/// allocation, claimant]`. Both are seed-constrained, so neither can be
/// swapped for another allocation's or omitted; each is READ only when it
/// exists as a launchpad account with the right discriminator and matching
/// keys, and is otherwise ABSENT (open; cleared) — only this program can
/// write data at its own PDA, so absence cannot be spoofed. The rules, on
/// every claim (the list is frozen from `claim_end`, so nothing changes after
/// the final snapshot):
///   • a REMOVED member is refused in either mode (`MarketingMemberRemoved`)
///     — an Open-mode prune is on chain and immediate;
///   • in whitelist mode only an APPROVED member is paid
///     (`MarketingNotWhitelisted`).
/// No second proof: the whitelist is accounts the founder signed, so the
/// claim is 66 bytes over v1 and the 2,048-leaf tree still fits a legacy
/// transaction. Everything else — the gates, the payout, the hook enrolment —
/// is v1's body, shared through `pay_claim`.
pub fn claim_marketing_v2<'info>(
    ctx: Context<'_, '_, '_, 'info, ClaimMarketingV2<'info>>,
    points: u64,
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    let allocation = ctx.accounts.allocation.key();
    let claimant = ctx.accounts.claimant.key();
    let gate_mode = read_gate_mode(&ctx.accounts.marketing_gate.to_account_info(), allocation)?;
    let member_status = read_member_status(&ctx.accounts.marketing_member.to_account_info(), allocation, claimant)?;
    let claim_bump = ctx.bumps.claim;
    let remaining = ctx.remaining_accounts;
    let c = &mut *ctx.accounts;
    pay_claim(
        ClaimParts {
            allocation: &mut c.allocation,
            market: &c.market,
            claim: &mut c.claim,
            claim_bump,
            mint: &c.mint,
            vault: &c.vault,
            claimant: &c.claimant,
            claimant_token: &c.claimant_token,
            row: &c.row,
            gold_program: &c.gold_program,
            token_program: &c.token_program,
            system_program: &c.system_program,
            remaining,
        },
        points,
        proof,
        gate_mode,
        member_status,
    )
}

/// The accounts the claim body touches, borrowed from either claim context so
/// v1 and v2 share ONE body rather than two copies of the payout.
struct ClaimParts<'a, 'info> {
    allocation: &'a mut Box<Account<'info, MarketingAllocation>>,
    market: &'a Box<Account<'info, Market>>,
    claim: &'a mut Box<Account<'info, MarketingClaim>>,
    claim_bump: u8,
    mint: &'a Box<InterfaceAccount<'info, Mint>>,
    vault: &'a Box<InterfaceAccount<'info, TokenAccount>>,
    claimant: &'a Signer<'info>,
    claimant_token: &'a Box<InterfaceAccount<'info, TokenAccount>>,
    row: &'a UncheckedAccount<'info>,
    gold_program: &'a Program<'info, SigmaGold>,
    token_program: &'a Interface<'info, TokenInterface>,
    system_program: &'a Program<'info, System>,
    remaining: &'a [AccountInfo<'info>],
}

/// The membership rule, pure (host-tested): REMOVED is refused in any mode;
/// whitelist mode needs APPROVED. A gate mode or member status this program
/// never writes cannot be read here (the readers return the absent state for
/// anything that is not a well-formed launchpad account).
pub fn membership_allows(gate_mode: u8, member_status: u8) -> Result<()> {
    require!(member_status != MARKETING_MEMBER_REMOVED, LaunchpadError::MarketingMemberRemoved);
    if gate_mode == MARKETING_GATE_WHITELIST {
        require!(member_status == MARKETING_MEMBER_APPROVED, LaunchpadError::MarketingNotWhitelisted);
    }
    Ok(())
}

/// The gate's mode, or OPEN when the account is absent (empty, not owned by
/// the launchpad, not a `MarketingGate`, or a gate of another allocation).
fn read_gate_mode(ai: &AccountInfo, allocation: Pubkey) -> Result<u8> {
    if ai.data_is_empty() || ai.owner != &crate::ID {
        return Ok(MARKETING_GATE_OPEN);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    Ok(match MarketingGate::try_deserialize(&mut slice) {
        Ok(g) if g.allocation == allocation => g.mode,
        _ => MARKETING_GATE_OPEN,
    })
}

/// The member's status, or CLEARED when the account is absent (the gate's
/// rule, plus the wallet must be the claimant).
fn read_member_status(ai: &AccountInfo, allocation: Pubkey, wallet: Pubkey) -> Result<u8> {
    if ai.data_is_empty() || ai.owner != &crate::ID {
        return Ok(MARKETING_MEMBER_CLEARED);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    Ok(match MarketingMember::try_deserialize(&mut slice) {
        Ok(m) if m.allocation == allocation && m.wallet == wallet => m.status,
        _ => MARKETING_MEMBER_CLEARED,
    })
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
///
/// The membership rule (`membership_allows`) runs after the founder refusal
/// and before the proof: who may be paid is decided before what they proved.
fn pay_claim(p: ClaimParts<'_, '_>, points: u64, proof: Vec<[u8; 32]>, gate_mode: u8, member_status: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &**p.allocation;
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(a.snapshot_version > 0, LaunchpadError::MarketingNoSnapshot);
    require!(a.threshold_met, LaunchpadError::MarketingThresholdNotMet);
    require!(math::claims_open(now, a.claim_end), LaunchpadError::MarketingClaimsClosed);
    require!(points > 0, LaunchpadError::MarketingInvalidPoints);

    let claimant = p.claimant.key();
    // The founder is refused on identity alone, before its proof is even
    // read: paying it would be self-dealing from its own vault, and under the
    // burn rule its share simply burns with the remainder. This also removes
    // the one void case the tax had — a founder-claimant's dev leg would have
    // been a transfer to itself.
    require!(claimant != a.founder, LaunchpadError::MarketingFounderCannotClaim);
    membership_allows(gate_mode, member_status)?;
    require!(
        merkle::verify(&a.snapshot_root, merkle::leaf(&claimant, points), &proof),
        LaunchpadError::MarketingInvalidProof
    );

    let entitlement = math::entitlement(a.reserved, points, a.total_points, a.wallet_cap_bps)?;
    let delta = entitlement.saturating_sub(p.claim.claimed);
    require!(delta > 0, LaunchpadError::MarketingNothingToClaim);
    let total_claimed = a
        .total_claimed
        .checked_add(delta)
        .ok_or(LaunchpadError::MathOverflow)?;
    require!(total_claimed <= a.reserved, LaunchpadError::MarketingInsolvent);
    require!(delta <= p.vault.amount, LaunchpadError::MarketingInsolvent);

    let mint_key = a.mint;
    let decimals = p.mint.decimals;
    let market_bump = p.market.bump;

    let claimed_total = {
        let allocation_key = p.allocation.key();
        let a = &mut ***p.allocation;
        let c = &mut ***p.claim;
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
        c.allocation = allocation_key;
        c.claimant = claimant;
        c.bump = p.claim_bump;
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
            p.gold_program.to_account_info(),
            sigma_gold::cpi::accounts::EnrollAllocation {
                market: p.market.to_account_info(),
                payer: p.claimant.to_account_info(),
                wallet: p.claimant.to_account_info(),
                mint: p.mint.to_account_info(),
                row: p.row.to_account_info(),
                system_program: p.system_program.to_account_info(),
            },
            &[market_seeds],
        ),
        claimed_total,
    )?;
    // 2. The payout, hooked. The vault's authority is the market PDA.
    transfer_launch_token(
        &p.token_program.to_account_info(),
        p.vault.to_account_info(),
        p.mint.to_account_info(),
        p.claimant_token.to_account_info(),
        p.market.to_account_info(),
        p.remaining,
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

/// The founder flips the allocation between Open (0) and Whitelist (1)
/// (founder, 2026-10-17: "Open and private are switchable from the dashboard
/// at any time"). Signed by `allocation.founder`, who pays the gate's rent on
/// first use (`init_if_needed`). COMPARE-AND-SWAP: `expected_version` must be
/// the gate's current version (0 for an absent gate), so a second tab or a
/// double click cannot land a flip over one it never saw. Refused, in order:
/// a curated allocation (`MarketingGateCurated` — "curated bypasses the
/// open-private toggle"), a settled one, `now ≥ claim_end`
/// (`MarketingSnapshotClosed` — the list freezes with the snapshot, so a
/// founder cannot zero earned claims during the grace), a mode off the
/// roster (`MarketingModeInvalid`), a stale version (`MarketingGateStale`),
/// whitelist with no approved wallet on chain (`MarketingWhitelistEmpty`).
pub fn set_marketing_mode(ctx: Context<SetMarketingMode>, expected_version: u32, mode: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &ctx.accounts.allocation;
    require!(!a.is_curated(), LaunchpadError::MarketingGateCurated);
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(math::snapshot_open(now, a.claim_end), LaunchpadError::MarketingSnapshotClosed);
    require!(
        mode == MARKETING_GATE_OPEN || mode == MARKETING_GATE_WHITELIST,
        LaunchpadError::MarketingModeInvalid
    );
    let allocation = a.key();
    let mint = a.mint;
    let g = &mut ctx.accounts.marketing_gate;
    require!(g.version == expected_version, LaunchpadError::MarketingGateStale);
    if mode == MARKETING_GATE_WHITELIST {
        require!(g.approved_count > 0, LaunchpadError::MarketingWhitelistEmpty);
    }
    g.allocation = allocation;
    g.mode = mode;
    g.version = g.version.checked_add(1).ok_or(LaunchpadError::MathOverflow)?;
    g.updated_at = now;
    g.bump = ctx.bumps.marketing_gate;
    emit!(MarketingModeSet {
        mint,
        mode,
        version: g.version,
        approved_count: g.approved_count,
    });
    Ok(())
}

/// The founder writes one wallet's standing — cleared (0), approved (1) or
/// removed (2) — and the gate's `approved_count` moves with it, exactly
/// (founder, 2026-10-17: "the dashboard manages the list and the contract
/// enforces it on-chain"). Signed by `allocation.founder`, who pays both
/// rents on first use; the gate is created OPEN at version 0 if it was
/// absent (a member write never bumps the version — only a flip does).
/// Several per transaction: the client chunks the list. Which writes a mode
/// permits (Open: remove / undo only — "the hashtag is the only entry") is
/// the dashboard's rule; the chain stores any status in either mode so a
/// founder can stage the approved list BEFORE flipping to whitelist. Refused:
/// curated, settled, `now ≥ claim_end`, a status off the roster
/// (`MarketingModeInvalid`), the founder's own key
/// (`MarketingFounderCannotClaim` — it could never be paid anyway).
pub fn set_marketing_member(ctx: Context<SetMarketingMember>, wallet: Pubkey, status: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &ctx.accounts.allocation;
    require!(!a.is_curated(), LaunchpadError::MarketingGateCurated);
    require!(!a.settled, LaunchpadError::MarketingAlreadySettled);
    require!(math::snapshot_open(now, a.claim_end), LaunchpadError::MarketingSnapshotClosed);
    require!(status <= MARKETING_MEMBER_REMOVED, LaunchpadError::MarketingModeInvalid);
    require!(wallet != a.founder, LaunchpadError::MarketingFounderCannotClaim);
    let allocation = a.key();
    let mint = a.mint;

    let m = &mut ctx.accounts.marketing_member;
    // A fresh member is all zeros: status 0 is CLEARED, the absent state —
    // so a first write and a rewrite count the same way.
    let prior = m.status;
    let g = &mut ctx.accounts.marketing_gate;
    g.approved_count = math::approved_count_after(g.approved_count, prior, status)?;
    g.allocation = allocation;
    g.updated_at = now;
    g.bump = ctx.bumps.marketing_gate;

    m.allocation = allocation;
    m.wallet = wallet;
    m.status = status;
    m.updated_at = now;
    m.bump = ctx.bumps.marketing_member;

    emit!(MarketingMemberSet {
        mint,
        wallet,
        status,
        approved_count: g.approved_count,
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

/// `claim_marketing_v2` — `ClaimMarketing`'s twelve accounts VERBATIM, in
/// order, then the gate and the member (2026-10-17). Both are
/// `UncheckedAccount`s so an ABSENT one (the common case: a launch whose
/// founder never touched its list) is accepted; the seeds bind each to this
/// allocation and this claimant, so neither can be swapped or omitted, and the
/// handler reads them only as well-formed launchpad accounts. Read-only: the
/// claim never writes either. Remaining accounts: the composite hook's extras,
/// exactly as v1.
#[derive(Accounts)]
pub struct ClaimMarketingV2<'info> {
    #[account(mut, seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    #[account(seeds = [MARKET_SEED, allocation.mint.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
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
    #[account(
        init_if_needed,
        payer = claimant,
        associated_token::mint = mint,
        associated_token::authority = claimant,
        associated_token::token_program = token_program,
    )]
    pub claimant_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the claimant's ["ph", mint, claimant] under sigma_gold — as v1.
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
    /// CHECK: ["mgate", allocation] — absent ⇔ open; read (never written) by
    /// the handler only as a launchpad-owned `MarketingGate` of this allocation.
    #[account(seeds = [MARKETING_GATE_SEED, allocation.key().as_ref()], bump)]
    pub marketing_gate: UncheckedAccount<'info>,
    /// CHECK: ["mmember", allocation, claimant] — absent ⇔ cleared; read only
    /// as a launchpad-owned `MarketingMember` of this allocation and claimant.
    #[account(seeds = [MARKETING_MEMBER_SEED, allocation.key().as_ref(), claimant.key().as_ref()], bump)]
    pub marketing_member: UncheckedAccount<'info>,
}

/// `set_marketing_mode` — the allocation's founder signs and pays the gate's
/// rent on first use. A stranger is refused by `has_one`
/// (`MarketingUnauthorized`).
#[derive(Accounts)]
pub struct SetMarketingMode<'info> {
    #[account(
        seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()],
        bump = allocation.bump,
        has_one = founder @ LaunchpadError::MarketingUnauthorized,
    )]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    #[account(
        init_if_needed,
        payer = founder,
        space = 8 + MarketingGate::INIT_SPACE,
        seeds = [MARKETING_GATE_SEED, allocation.key().as_ref()],
        bump
    )]
    pub marketing_gate: Box<Account<'info, MarketingGate>>,
    #[account(mut)]
    pub founder: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// `set_marketing_member(wallet, status)` — the founder signs; the gate and
/// the member are both `init_if_needed` (rent from the founder) so the first
/// write of a list needs no setup transaction.
#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct SetMarketingMember<'info> {
    #[account(
        seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()],
        bump = allocation.bump,
        has_one = founder @ LaunchpadError::MarketingUnauthorized,
    )]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    #[account(
        init_if_needed,
        payer = founder,
        space = 8 + MarketingGate::INIT_SPACE,
        seeds = [MARKETING_GATE_SEED, allocation.key().as_ref()],
        bump
    )]
    pub marketing_gate: Box<Account<'info, MarketingGate>>,
    #[account(
        init_if_needed,
        payer = founder,
        space = 8 + MarketingMember::INIT_SPACE,
        seeds = [MARKETING_MEMBER_SEED, allocation.key().as_ref(), wallet.as_ref()],
        bump
    )]
    pub marketing_member: Box<Account<'info, MarketingMember>>,
    #[account(mut)]
    pub founder: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// `publish_curated_snapshot` — the allocation's founder signs; nothing is
/// created, so it pays nothing but the fee.
#[derive(Accounts)]
pub struct PublishCuratedSnapshot<'info> {
    #[account(
        mut,
        seeds = [MARKETING_ALLOCATION_SEED, allocation.mint.as_ref()],
        bump = allocation.bump,
        has_one = founder @ LaunchpadError::MarketingUnauthorized,
    )]
    pub allocation: Box<Account<'info, MarketingAllocation>>,
    pub founder: Signer<'info>,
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

    fn fill_mode(bps: u16, window: u32, curated: bool) -> Result<MarketingAllocation> {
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
            curated,
        )?;
        Ok(a)
    }

    fn fill(bps: u16, window: u32) -> Result<MarketingAllocation> {
        fill_mode(bps, window, false)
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
            false,
        )
        .unwrap();
        assert_eq!(a.threshold_wallets, 25);
        assert_eq!(a.claim_end, 1_700_000_000 + 3 * 86_400);
        assert_eq!(a.reserved, 50_000_000_000_000);
    }

    /* ── Pre-launch marketing's modes (founder, 2026-10-17) ──────────────── */

    /// Founder-curated: "no farming, no points, no threshold". The fill zeroes
    /// the threshold and lifts the cap to the whole bucket on every legal bps,
    /// and the event-emitting entry point carries the same figures (the event
    /// reads `alloc.threshold_wallets` after the fill, so 0 reaches the log).
    #[test]
    fn the_curated_fill_zeroes_the_threshold_and_lifts_the_cap() {
        for bps in (100u16..=2_000).step_by(100) {
            let a = fill_mode(bps, 21 * 86_400, true).unwrap();
            assert_eq!(a.threshold_wallets, 0, "bps {bps}");
            assert_eq!(a.wallet_cap_bps, 10_000, "bps {bps}");
            assert!(a.is_curated(), "bps {bps}");
            assert!(!a.threshold_met, "the latch is the first publish's, not the fill's");
            assert_eq!(a.reserved, math::reserved_for(bps).unwrap());
        }
        let mut a = blank();
        init_allocation(
            &mut a,
            Pubkey::new_from_array([1u8; 32]),
            Pubkey::new_from_array([2u8; 32]),
            1_000,
            math::reserved_for(1_000).unwrap(),
            21 * 86_400,
            1_700_000_000,
            7,
            9,
            true,
        )
        .unwrap();
        assert_eq!((a.threshold_wallets, a.wallet_cap_bps), (0, 10_000), "the event reads these after the fill");
        // The curated bounds are the farmed ones: a curated fill outside the
        // slider or the window is refused exactly the same way.
        assert_eq!(fill_mode(2_100, 86_400, true).err().unwrap(), LaunchpadError::MarketingBpsOutOfRange.into());
        assert_eq!(fill_mode(100, 86_399, true).err().unwrap(), LaunchpadError::MarketingWindowOutOfRange.into());
    }

    /// The farmed arm is untouched by the mode parameter: 5 per percent, 5%.
    #[test]
    fn the_farmed_fill_is_unchanged_by_the_mode_arm() {
        let a = fill_mode(1_000, 7 * 86_400, false).unwrap();
        assert_eq!((a.threshold_wallets, a.wallet_cap_bps), (50, 500));
        assert!(!a.is_curated());
        for bps in (100u16..=2_000).step_by(100) {
            let a = fill(bps, 86_400).unwrap();
            assert_eq!(a.threshold_wallets, (bps / 100) * 5, "bps {bps}");
            assert_eq!(a.wallet_cap_bps, 500, "bps {bps}");
        }
    }

    /// The inference `curated ⇔ threshold_wallets == 0` is sound only if no
    /// farmed allocation can ever hold a zero threshold: on the whole grid
    /// the farmed threshold is at least 5.
    #[test]
    fn the_farmed_threshold_is_never_zero_on_the_grid() {
        for bps in 0u16..=u16::MAX {
            if !math::bps_in_range(bps) {
                continue;
            }
            let a = fill(bps, 86_400).unwrap();
            assert!(a.threshold_wallets >= 5, "bps {bps}: {}", a.threshold_wallets);
            assert!(!a.is_curated(), "bps {bps}");
        }
    }

    #[test]
    fn is_curated_reads_the_threshold() {
        let mut a = blank();
        assert!(a.is_curated(), "an all-zero account reads as curated — which is why only the fill writes it");
        a.threshold_wallets = 5;
        assert!(!a.is_curated());
        a.threshold_wallets = 0;
        a.wallet_cap_bps = 500;
        assert!(a.is_curated(), "the threshold is the signal; the cap is the redundant second one");
    }

    /// The curated encoding (§3.3): leaf points = the slice in bps of SUPPLY,
    /// `total_points = allocation_bps`, cap 10_000 — so the entitlement is
    /// EXACTLY the slice of the billion, with no dust, for every legal bps and
    /// every slice up to the whole allocation.
    #[test]
    fn a_curated_entitlement_pays_exactly_the_slice_of_supply() {
        for bps in (100u16..=2_000).step_by(100) {
            let reserved = math::reserved_for(bps).unwrap();
            for slice in [1u64, 7, 99, 100, (bps as u64) / 2, bps as u64 - 1, bps as u64] {
                if slice == 0 || slice > bps as u64 {
                    continue;
                }
                let paid = math::entitlement(reserved, slice, bps as u64, MARKETING_CURATED_WALLET_CAP_BPS).unwrap();
                assert_eq!(paid, math::mul_div(TOTAL_SUPPLY, slice, BPS_DENOMINATOR).unwrap(), "bps {bps} slice {slice}");
                assert_eq!(paid, slice * 100_000_000_000, "one bp of supply is 1e11 base units");
            }
            // The whole allocation as one slice is the whole bucket.
            assert_eq!(math::entitlement(reserved, bps as u64, bps as u64, MARKETING_CURATED_WALLET_CAP_BPS).unwrap(), reserved);
        }
        // The deliverable's row: a 60%-of-the-allocation slice of a 10%
        // allocation is 6% of supply, 6e13 — the farmed 5% cap would have
        // paid 5e12 and burned the rest.
        let reserved = math::reserved_for(1_000).unwrap();
        assert_eq!(math::entitlement(reserved, 600, 1_000, MARKETING_CURATED_WALLET_CAP_BPS).unwrap(), 60_000_000_000_000);
        assert_eq!(math::entitlement(reserved, 600, 1_000, MARKETING_WALLET_CAP_BPS).unwrap(), 5_000_000_000_000);
    }

    #[test]
    fn the_mode_byte_reads_two_values() {
        assert!(!curated_from_mode(MARKETING_MODE_FARMED).unwrap());
        assert!(curated_from_mode(MARKETING_MODE_CURATED).unwrap());
        for bad in [2u8, 3, 127, 255] {
            assert_eq!(curated_from_mode(bad).err().unwrap(), LaunchpadError::MarketingModeInvalid.into());
        }
    }

    /// publish_curated_snapshot's compare-and-swap (review fix, 2026-10-17):
    /// the founder's plan read `total_claimed` = T; the publish lands only
    /// while it is still T. A claim of any size after the read moves it and
    /// the publish is refused; the terminal refusals outrank it.
    #[test]
    fn the_curated_publish_refuses_a_claim_that_landed_after_the_read() {
        let mut a = fill_mode(1_000, 21 * 86_400, true).unwrap();
        let now = a.launch_at + 60;
        // The composer's first publish: nothing can have been claimed yet.
        assert!(curated_publish_allowed(&a, now, 0).is_ok());
        // k1 claimed 6e13 before the founder's read: the plan carries 6e13.
        a.total_claimed = 60_000_000_000_000;
        assert!(curated_publish_allowed(&a, now, 60_000_000_000_000).is_ok(), "nothing landed since the read");
        // k2's 2.5e13 lands while the wallet prompt is open.
        a.total_claimed += 25_000_000_000_000;
        assert_eq!(
            curated_publish_allowed(&a, now, 60_000_000_000_000).err().unwrap(),
            LaunchpadError::MarketingCuratedClaimsMoved.into(),
            "the plan never saw k2's claim"
        );
        // One base unit is enough to move it.
        assert_eq!(
            curated_publish_allowed(&a, now, 85_000_000_000_000 - 1).err().unwrap(),
            LaunchpadError::MarketingCuratedClaimsMoved.into()
        );
        // A figure AHEAD of the chain is refused too: equality, not ≤.
        assert_eq!(
            curated_publish_allowed(&a, now, 85_000_000_000_000 + 1).err().unwrap(),
            LaunchpadError::MarketingCuratedClaimsMoved.into()
        );
        assert!(curated_publish_allowed(&a, now, 85_000_000_000_000).is_ok(), "the re-read figure publishes");
        // The terminal refusals are named before the stale figure.
        assert_eq!(
            curated_publish_allowed(&a, a.claim_end, 0).err().unwrap(),
            LaunchpadError::MarketingSnapshotClosed.into(),
            "from claim_end the window is closed, whatever the figure"
        );
        a.settled = true;
        assert_eq!(curated_publish_allowed(&a, now, 0).err().unwrap(), LaunchpadError::MarketingAlreadySettled.into());
        // A farmed allocation is refused as not curated before anything else.
        let f = fill(1_000, 7 * 86_400).unwrap();
        assert_eq!(curated_publish_allowed(&f, f.launch_at + 60, 0).err().unwrap(), LaunchpadError::MarketingNotCurated.into());
    }

    /// The claim's membership rule: REMOVED refused in either mode; whitelist
    /// pays APPROVED only; open pays cleared and approved.
    #[test]
    fn membership_refuses_removed_everywhere_and_unlisted_in_whitelist() {
        use crate::constants::{MARKETING_GATE_OPEN as OPEN, MARKETING_GATE_WHITELIST as WL};
        use crate::constants::{MARKETING_MEMBER_APPROVED as APP, MARKETING_MEMBER_CLEARED as CLR, MARKETING_MEMBER_REMOVED as REM};
        assert!(membership_allows(OPEN, CLR).is_ok(), "the absent case: a launch whose founder never touched its list");
        assert!(membership_allows(OPEN, APP).is_ok());
        assert_eq!(membership_allows(OPEN, REM).err().unwrap(), LaunchpadError::MarketingMemberRemoved.into());
        assert!(membership_allows(WL, APP).is_ok());
        assert_eq!(membership_allows(WL, CLR).err().unwrap(), LaunchpadError::MarketingNotWhitelisted.into());
        assert_eq!(
            membership_allows(WL, REM).err().unwrap(),
            LaunchpadError::MarketingMemberRemoved.into(),
            "a removal is named as a removal in whitelist mode too"
        );
    }

    /// approved_count is exact across every transition, including rewrites.
    #[test]
    fn approved_count_moves_exactly_with_every_member_write() {
        use crate::constants::{MARKETING_MEMBER_APPROVED as APP, MARKETING_MEMBER_CLEARED as CLR, MARKETING_MEMBER_REMOVED as REM};
        let mut n = 0u32;
        n = math::approved_count_after(n, CLR, APP).unwrap(); // w1 approved
        n = math::approved_count_after(n, CLR, APP).unwrap(); // w2 approved
        assert_eq!(n, 2);
        n = math::approved_count_after(n, APP, APP).unwrap(); // w1 re-approved
        assert_eq!(n, 2, "a rewrite of the same status does not double-count");
        n = math::approved_count_after(n, APP, REM).unwrap(); // w2 removed
        assert_eq!(n, 1);
        n = math::approved_count_after(n, REM, CLR).unwrap(); // w2 cleared
        assert_eq!(n, 1);
        n = math::approved_count_after(n, APP, CLR).unwrap(); // w1 cleared
        assert_eq!(n, 0);
        n = math::approved_count_after(n, REM, REM).unwrap();
        assert_eq!(n, 0);
        assert_eq!(math::approved_count_after(0, APP, CLR).err().unwrap(), LaunchpadError::MathOverflow.into(), "never wraps");
        assert_eq!(math::approved_count_after(u32::MAX, CLR, APP).err().unwrap(), LaunchpadError::MathOverflow.into());
    }

    /// THE SHARED SNAPSHOT VECTOR for the pre-launch publish (2026-10-17):
    /// wallets [1;32], [2;32], [3;32] with points 100 / 200 / 300 — the same
    /// fixture merkle.rs pins — built by the reference builder there. The
    /// leaf hexes and the root below are reproduced byte-for-byte by
    /// src/lib/marketing/snapshotTree.ts (the browser's curated publish) and
    /// the server's src/lib/marketing/merkle.ts, and asserted by
    /// scripts/verify-marketing.ts §6.
    #[test]
    fn the_snapshot_tree_vector_is_pinned() {
        let hex = |b: &[u8; 32]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        let l: Vec<[u8; 32]> = [(1u8, 100u64), (2, 200), (3, 300)]
            .iter()
            .map(|&(w, p)| merkle::leaf(&Pubkey::new_from_array([w; 32]), p))
            .collect();
        let root = merkle::node(&merkle::node(&l[0], &l[1]), &l[2]);
        println!("leaf0 {} leaf1 {} leaf2 {} root {}", hex(&l[0]), hex(&l[1]), hex(&l[2]), hex(&root));
        assert_eq!(hex(&root), SNAPSHOT_TREE_VECTOR_ROOT_HEX);
        assert_eq!([hex(&l[0]), hex(&l[1]), hex(&l[2])], SNAPSHOT_TREE_VECTOR_LEAF_HEX);
        assert!(merkle::verify(&root, l[2], &[merkle::node(&l[0], &l[1])]), "the promoted leaf's one-step proof");
        assert!(merkle::verify(&root, l[0], &[l[1], l[2]]));
    }
    /// Observed 2026-10-17 (`cargo test -p sigma-launchpad --lib -- --nocapture`);
    /// the root is merkle.rs's FIXTURE_ROOT_HEX, re-derived through the leaf.
    const SNAPSHOT_TREE_VECTOR_ROOT_HEX: &str = "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e";
    const SNAPSHOT_TREE_VECTOR_LEAF_HEX: [&str; 3] = [
        "3704030f95718ebf350aa5d54e466fa2134818d26c4267f65d70d1a7421cbcb7",
        "9e091d64e946a11b24ba07fc41cf12c8a66894a45598b74679c931f44cdf2478",
        "ca08e03b71dc8792c1a5848bb06ddc7f3b0d8775ba95af7e52267df4137074c3",
    ];
}
