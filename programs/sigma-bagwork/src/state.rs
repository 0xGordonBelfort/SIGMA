use anchor_lang::prelude::*;

use crate::constants::{MAX_USD_STABLES, NATIVE_QUOTE};

/// Per-launch config and the reflection accumulator's index — PDA ["bagwork", mint].
///
/// One row for the whole launch. The index is the Synthetix/MasterChef shape:
/// `acc_per_share` grows by tax × 2^64 / eligible_supply on every taxed
/// movement, and a holder's claimable is pending + tracked_balance ×
/// (acc_per_share − acc_paid) / 2^64. Nothing loops over holders.
#[account]
#[derive(InitSpace)]
pub struct BagworkConfig {
    pub mint: Pubkey,
    /// The creator's reflection tax, 0..=300 bps. Immutable: the mint's
    /// transfer-fee config carries the same rate with its authority burned.
    pub tax_bps: u16,
    // ── The venue's own accounts (A9): counterparties, never holders ──
    pub curve_vault_authority: Pubkey,
    pub pool: Pubkey,
    pub big_red: Pubkey,
    pub accumulator_authority: Pubkey,
    pub accumulator_vault: Pubkey,
    // ── The floor's last reading (spec §4.6) ──
    /// ⚠️ THE FLOOR'S STATE IS RECORDED, NOT INFERRED. The `FloorStatus` of the
    /// last outflow that consulted the floor — `Priced` (0) when the wall is
    /// live, and otherwise WHICH reason the launch could not be valued. A wall
    /// that stops existing quietly is worse than no wall, so there is no path
    /// on which the floor fails without leaving this field and a
    /// `BagworkFloorStatusChanged` event behind. `FloorStatus::Unconsulted`
    /// (255) until the first outflow large enough to reach the wall.
    ///
    /// A non-`Priced` status never LIFTS the wall — an unpriceable bag is
    /// walled (`throttle_core`) — so this field reads "the wall is on and the
    /// floor cannot lift it", never "the protection is off".
    pub floor_status: u8,
    // ── The accumulator ──
    pub acc_per_share: u128,
    pub eligible_supply: u64,
    /// Cumulative tax ever counted as the accumulator's income, in base units.
    /// Monotone; unchanged by claims.
    pub total_tax_collected: u64,
    /// Tax counted while no wallet was eligible; folded in at the next
    /// distribution with a recipient rather than stranded.
    pub undistributed_tax: u64,
    pub bump: u8,
}

/// The venue's dollar-stable set — PDA ["usd_stables"], ONE for the deployment.
///
/// ⚠️ WHY A REGISTRY AT ALL, WHEN THE FLOOR IS SUPPOSED TO COME FROM RESERVES.
/// A pool's reserves give the token's price IN ITS QUOTE ASSET and nothing
/// more. Turning that into dollars needs one further fact — *which mint is a
/// dollar* — and no amount of reserve-reading produces it: it is a name, not a
/// number. §4.6's defect was not that the floor used a second input, it was
/// that the input came from the CREATOR, who could therefore price their own
/// bag at anything and switch their own wall off. So the naming fact is moved
/// to the only party with no stake in any one launch: the launchpad's own
/// `authority`, writing here.
///
/// Everything else the floor needs now comes from the launch's own pool.
///
/// ⚠️ EMPTY IS SAFE, AND THAT IS THE POINT. With nothing registered, no launch
/// can be valued, so no launch's wall can be lifted — the conservative
/// direction. The dangerous direction (a wall that lifts) requires BOTH an
/// authority-registered stable AND the launch's own reserves genuinely valuing
/// the bag under $1,000. A creator reaches neither.
#[account]
#[derive(InitSpace)]
pub struct UsdStableSet {
    /// The launchpad `Config` whose `authority` may write this — recorded so a
    /// decoded account says who governs it rather than leaving it to a reader
    /// to re-derive. Same rule as `QuoteConfig.mint`.
    pub governed_by: Pubkey,
    /// Registered mints, `count` of them live, the rest `Pubkey::default()`.
    /// Fixed-size: an account that never reallocs is an account no admin
    /// instruction can brick halfway.
    pub mints: [Pubkey; MAX_USD_STABLES],
    /// Each entry's decimals, READ OFF THE MINT ACCOUNT at registration and
    /// stored. Parallel to `mints` by index.
    pub decimals: [u8; MAX_USD_STABLES],
    pub count: u8,
    pub bump: u8,
}

impl UsdStableSet {
    /// The decimals registered for `mint`, or `None` when it is not a stable.
    /// Native SOL is never in the set, so a SOL-quoted launch answers `None`.
    pub fn decimals_of(&self, mint: &Pubkey) -> Option<u8> {
        if *mint == NATIVE_QUOTE {
            return None;
        }
        let n = (self.count as usize).min(MAX_USD_STABLES);
        (0..n).find(|&i| self.mints[i] == *mint).map(|i| self.decimals[i])
    }
}

/// Why the floor could — or could not — value a bag, recorded on the config and
/// returned by `quote_holdings_usd`. Only `Priced` can lift the wall.
///
/// ⚠️ THE DISCRIMINANTS ARE SEQUENTIAL AND MUST STAY SEQUENTIAL. Borsh writes
/// an enum's VARIANT INDEX, while `status as u8` writes the declared
/// discriminant; the two agree only while they are the same number, and
/// `BagworkConfig.floor_status` (a stored `u8`, written with `as u8`) has to
/// mean the same thing as this enum on the wire. A gap here would make a client
/// decoding the account and a client decoding `FloorQuote` disagree silently —
/// which is the class of defect this whole round removed.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum FloorStatus {
    /// Valued from this launch's own pool reserves in a registered stable.
    Priced = 0,
    /// The bag is empty. Nothing to value and nothing to sell.
    EmptyBag = 1,
    /// Neither the curve nor the AMM has reserves on both sides: the venue is
    /// unseeded, so there is no price to read. The wall is the default.
    NoVenueReserves = 2,
    /// The venue has not created ["usd_stables"] at all.
    NoStableSet = 3,
    /// The launch is quoted in an asset the venue has not named a dollar
    /// stable — native SOL included. There is no dollar to convert into.
    QuoteNotStable = 4,
    /// The venue's registration and the launch's own quote descriptor disagree
    /// on the quote asset's decimals. Refused rather than guessed at.
    StableDecimalsMismatch = 5,
    /// No outflow has yet reached the wall, so the floor has not been asked.
    Unconsulted = 6,
}

/// What `quote_holdings_usd` answers: the valuation AND why it is or is not
/// usable. A named struct rather than a tuple because Anchor drops a tuple
/// return from the IDL — the return type would silently not exist for clients.
///
/// A zero `usd_e6` with a non-`Priced` status is NOT "worth nothing": it is
/// "not valuable from here, and here is why".
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct FloorQuote {
    /// Micro-dollars, the repo's USD basis.
    pub usd_e6: u64,
    pub status: FloorStatus,
}

/// The prefix of sigma-launchpad's `QuoteConfig` (state.rs): mint, quote_mint,
/// quote_decimals. ⚠️ MUST track that struct's leading fields — same rule, and
/// the same reason for no crate dependency, as `MarketPrefix` below.
///
/// `quote_decimals` is the launchpad's own line "READ FROM THE MINT AND STORED.
/// Re-deriving decimals per trade from a passed account is a decimals value the
/// caller chooses." That is exactly why the floor reads it from HERE — a PDA of
/// the launch mint — instead of from a mint account handed to the hook.
#[derive(AnchorDeserialize)]
pub struct QuoteConfigPrefix {
    pub mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_decimals: u8,
}

/// The prefix of sigma-dex's `PoolQuote` (state.rs): token_mint, quote_mint,
/// quote_decimals. Same rule, same reasoning as `QuoteConfigPrefix`.
#[derive(AnchorDeserialize)]
pub struct PoolQuotePrefix {
    pub token_mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_decimals: u8,
}

/// The prefix of sigma-launchpad's `Config` (state.rs): `authority` first. Read
/// read-only and for one purpose — who may write `UsdStableSet`. This program
/// adds no field to the venue's deployed config and never writes it.
#[derive(AnchorDeserialize)]
pub struct LaunchpadConfigPrefix {
    pub authority: Pubkey,
}

/// One wallet's row — PDA ["holder", mint, wallet]. Constant size, created by
/// `enroll` (anyone may pay the rent for any wallet; it grants nothing).
///
/// `tracked_balance` is the sum of the wallet's token accounts for this mint as
/// seen through the hook since enrollment: every movement of the mint passes
/// the hook, so it stays exact for any account enrolled with its balance.
#[account]
#[derive(InitSpace)]
pub struct HolderState {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub acc_paid: u128,
    pub pending: u64,
    pub tracked_balance: u64,
    pub disqualified: bool,
    /// The wallet's last outflow; the window stays live 24 h from it (A8).
    pub last_outflow_at: i64,
    pub window_base: u64,
    pub window_outflow: u64,
    pub bump: u8,
}

/// The prefix of sigma-launchpad's `Market` (state.rs), read by field order
/// after the 8-byte discriminator. ⚠️ MUST track that struct's leading fields:
/// mint, creator, launch_mode, virtual_sol, virtual_token, real_sol_reserves,
/// real_token_reserves, lp_reserved_tokens, fixed_raise_target,
/// total_contributed, whitelist_root, status, finalized, migrated. No crate
/// dependency, deliberately: the launchpad depends on this crate for its CPIs,
/// and a cycle is not expressible.
#[derive(AnchorDeserialize)]
pub struct MarketPrefix {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: u8,
    pub virtual_sol: u64,
    pub virtual_token: u64,
    pub real_sol_reserves: u64,
    pub real_token_reserves: u64,
    pub lp_reserved_tokens: u64,
    pub fixed_raise_target: u64,
    pub total_contributed: u64,
    pub whitelist_root: [u8; 32],
    pub status: u8,
    pub finalized: bool,
    pub migrated: bool,
}

/// The prefix of sigma-dex's `Pool` (state.rs): token_mint, lp_mint,
/// sol_reserves, token_reserves, lp_supply, fee_bps, graduated. Same rule.
#[derive(AnchorDeserialize)]
pub struct PoolPrefix {
    pub token_mint: Pubkey,
    pub lp_mint: Pubkey,
    pub sol_reserves: u64,
    pub token_reserves: u64,
    pub lp_supply: u64,
    pub fee_bps: u16,
    pub graduated: bool,
}
