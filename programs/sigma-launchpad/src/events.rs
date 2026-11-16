use anchor_lang::prelude::*;

use crate::state::LaunchMode;

/// Consumed by scripts/sigma-indexer.ts to materialize TokenLaunch / TokenTrade
/// rows + the PENDING→LIVE→GRADUATED status flips.

#[event]
pub struct MarketCreated {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: LaunchMode,
    pub virtual_sol: u64,
    pub virtual_token: u64,
}

#[event]
pub struct TradeEvent {
    pub mint: Pubkey,
    pub trader: Pubkey,
    /// true = buy, false = sell.
    pub is_buy: bool,
    pub sol_amount: u64,
    pub token_amount: u64,
    pub virtual_sol: u64,
    pub virtual_token: u64,
    pub real_sol_reserves: u64,
    /// The snipe fee this trade paid, in the market's own denomination. Zero on
    /// every sell (the fee prices entering early, never exiting) and on any buy
    /// past SNIPE_FEE_WINDOW_SECONDS.
    ///
    /// APPENDED, and that is what makes it safe: scripts/sigma-indexer.ts
    /// decodes this event by fixed offsets behind a `buf.length >=` guard, so a
    /// longer struct is read exactly as before and a shorter one still decodes.
    /// Not yet READ anywhere — landing it in the DB is a Prisma migration and
    /// migrations are out of scope by standing instruction. It is emitted now
    /// regardless, because events are not retroactive: a tax charged before this
    /// field exists is unattributable forever, visible only as an unexplained
    /// delta in lp_fee_reserve.
    pub snipe_fee: u64,
}

#[event]
pub struct PresaleContributed {
    pub mint: Pubkey,
    pub contributor: Pubkey,
    pub amount: u64,
    pub total_contributed: u64,
}

#[event]
pub struct Graduated {
    pub mint: Pubkey,
    pub total_sol: u64,
    pub lp_sol: u64,
    pub lp_tokens: u64,
}

// ── Big Red V2 ──

#[event]
pub struct BigRedConfigured {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub enabled: bool,
    /// Slider (bps): buyback share; liquidity share = 10_000 - this.
    pub buyback_bps: u16,
    /// AUTO trigger pool-SOL threshold (0 = auto disabled, manual only).
    pub target_sol: u64,
}

#[event]
pub struct BigRedFired {
    pub mint: Pubkey,
    pub creator: Pubkey,
    /// false = AUTO (threshold, one-shot per token); true = MANUAL (repeatable).
    pub manual: bool,
    /// SOL deployed this fire (after the depth-cap clamp).
    pub pot_spent: u64,
    /// SOL routed to the pure buyback (delivered to the creator as tokens).
    pub buyback_sol: u64,
    /// SOL routed to the buy + two-sided LP leg.
    pub liquidity_sol: u64,
    /// LP tokens transferred to the creator from the liquidity leg.
    pub lp_to_creator: u64,
}

/// Emitted when a stalled market's accrued LP reserve is swept to the treasury.
#[event]
pub struct StalledReserveSwept {
    pub mint: Pubkey,
    pub amount: u64,
}

/// Emitted when a market is given a non-native quote asset.
#[event]
pub struct QuoteConfigInitialised {
    pub mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_decimals: u8,
    pub quote_token_program: Pubkey,
}

/// Emitted once per marketing-allocation launch, alongside the unchanged
/// `MarketCreated`. `reserved` is the bucket minted into the marketing vault:
/// TOTAL_SUPPLY × marketing_bps / 10_000, on top of the curve's supply.
#[event]
pub struct MarketingLaunched {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub marketing_bps: u16,
    pub reserved: u64,
}

/// Emitted once per Gold launch, alongside the unchanged `MarketCreated`.
/// `hour_utc` is the creator's chosen hour at creation; `set_gold_hour` on
/// the Gold program emits its own event when it moves.
#[event]
pub struct GoldLaunched {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub hour_utc: u8,
}

/// Emitted once per launch that names a referral partner (§1.6). One-shot, so
/// there is no "changed" counterpart to this and never will be.
///
/// The indexer needs this because `TokenLaunch.referralWallet` is written by
/// the server from the form, BEFORE the set transaction confirms — two writers
/// for one fact. This event is the chain's half, so a row claiming a partner
/// the chain never got is findable rather than merely unlikely.
#[event]
pub struct LaunchReferralSet {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub wallet: Pubkey,
}

// ── Bagwork (BAGWORK_CONTRACT_SPEC.md) — APPENDED ───────────────────────────

/// Emitted once per Bagwork launch, beside the usual `MarketCreated`. The rate
/// is the whole point of carrying it: it is fixed at creation with the config
/// authority burned, so this log line is the only place the indexer can learn
/// a launch's tax without unpacking the mint's extension data.
#[event]
pub struct BagworkLaunched {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub tax_bps: u16,
}

#[event]
pub struct ReflectionsClaimed {
    pub mint: Pubkey,
    pub owner: Pubkey,
    /// What the wallet NETTED, in the launch token, after the extension's
    /// withheld slice on the grossed-up payout — not what left the vault.
    /// Reporting the gross would overstate every claim by the tax rate.
    pub amount: u64,
}

// ── fee-split events — Stream L ──

/// Emitted once per split launch beside `MarketCreated`: the locked division
/// of the creator leg, so the indexer learns it from the log without a second
/// account read. Immutable thereafter — there is no setter to emit again.
#[event]
pub struct LaunchSplitSet {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub team_wallet: Pubkey,
    pub team_bps: u16,
    pub dev_bps: u16,
    pub holders_bps: u16,
    /// 0–23, or 255 for no Golden Hour (holders_bps == 0).
    pub hour_utc: u8,
}

/// Emitted on every trade of a split market: the three cuts as paid, and the
/// holders cut the Golden Hour waived (kept by the buyer / returned to the
/// seller). `TradeEvent.sol_amount` is already net of `waived`.
///
/// A HANDED-OVER market (fee sharing) emits it only INSIDE its Golden Hour,
/// as `team = dev = holders = 0` and `waived` = the WHOLE creator leg: the
/// sharing config received nothing on that trade. Outside the hour it emits
/// `FeeVaultCredited` role 3 instead and no `SplitPaid`.
#[event]
pub struct SplitPaid {
    pub mint: Pubkey,
    pub trader: Pubkey,
    pub is_buy: bool,
    pub team: u64,
    pub dev: u64,
    pub holders: u64,
    pub waived: u64,
}


// ── marketing bolt-on events — Stream M appends below this line ──

/// Emitted once per marketing launch beside `MarketCreated` and
/// `LaunchSplitSet`, by `marketing::init_allocation` (the create must not
/// emit it a second time). `reserved` is the bucket minted into the marketing
/// vault: TOTAL_SUPPLY × allocation_bps / 10_000.
#[event]
pub struct MarketingAllocated {
    pub mint: Pubkey,
    pub allocation_bps: u16,
    pub reserved: u64,
    pub window_seconds: u32,
    pub threshold_wallets: u16,
    pub claim_end: i64,
}

/// A snapshot published or replaced. `threshold_met` is the LATCHED value
/// after this publish, not whether this one met it.
#[event]
pub struct MarketingSnapshotPublished {
    pub mint: Pubkey,
    pub version: u32,
    pub total_points: u64,
    pub participant_count: u32,
    pub threshold_met: bool,
}

/// One claim paid. `amount` is the delta moved this time; `claimed_total` is
/// the wallet's cumulative claim — the figure `enroll_allocation` was told,
/// the base of the hook's free 20%.
#[event]
pub struct MarketingClaimed {
    pub mint: Pubkey,
    pub claimant: Pubkey,
    pub amount: u64,
    pub claimed_total: u64,
}

/// The book closed and the remainder burned — on BOTH paths (O11).
#[event]
pub struct MarketingSettled {
    pub mint: Pubkey,
    pub burned: u64,
    pub threshold_met: bool,
}

/// A paper-hands tax prepaid and split three ways by the launch's
/// `LaunchSplit`: `team + dev + burned == tax`.
#[event]
pub struct PaperHandsTaxPaid {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub excess: u64,
    pub tax: u64,
    pub team: u64,
    pub dev: u64,
    pub burned: u64,
}

#[event]
pub struct MarketingAuthoritySet {
    pub authority: Pubkey,
}

// ── pre-launch marketing's Open ↔ Whitelist switch and member list
// (docs/pre-launch-marketing-2026-10-17.md §3.3) — APPENDED ──

/// The founder flipped (or re-signed) the allocation's gate.
/// `version` is the gate's NEW version — the compare-and-swap value the next
/// flip must name; `approved_count` is the program-maintained count the
/// whitelist mode was checked against.
#[event]
pub struct MarketingModeSet {
    pub mint: Pubkey,
    pub mode: u8,
    pub version: u32,
    pub approved_count: u32,
}

/// The founder wrote one wallet's standing (0 cleared, 1 approved, 2 removed).
/// `approved_count` is the gate's count AFTER this write.
#[event]
pub struct MarketingMemberSet {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub status: u8,
    pub approved_count: u32,
}

// ── 2026-11-01 security-review fix wave — APPENDED ──

/// A curve fee leg was accrued into a recipient's ["fee_vault", recipient].
/// `role`: 0 creator/dev, 1 split team wallet, 2 launch-referral partner,
/// 3 = sharing config (whole creator leg) — a handed-over market.
#[event]
pub struct FeeVaultCredited {
    pub mint: Pubkey,
    pub recipient: Pubkey,
    pub role: u8,
    pub amount: u64,
    /// One-time rent top-up paid alongside (by the trader on a buy, out of the
    /// seller's proceeds on a sell). 0 once the vault is rent-exempt.
    pub rent_top_up: u64,
}

/// A recipient withdrew everything above their vault's rent floor.
#[event]
pub struct FeeVaultClaimed {
    pub recipient: Pubkey,
    pub amount: u64,
}

/// A PresaleFixed contributor was refunded after the deadline passed short of
/// the target. `amount` is the full contribution (PresaleFixed takes no fee);
/// the Contribution account's rent is returned with it when it closes.
#[event]
pub struct PresaleRefunded {
    pub mint: Pubkey,
    pub contributor: Pubkey,
    pub amount: u64,
    pub total_contributed: u64,
}

/// A Contribution record was closed and its rent returned (L-5).
#[event]
pub struct ContributionClosed {
    pub market: Pubkey,
    pub user: Pubkey,
}

/// The buy that sold the curve out locked it (`finalized = true`) pending a
/// permissionless `graduate` (L-4).
#[event]
pub struct CurveSoldOut {
    pub mint: Pubkey,
    pub real_sol_reserves: u64,
}

/// `migrate` paid the PumpSwap-equivalent migration fee (MIGRATION_FEE_LAMPORTS)
/// to the platform treasury. `from_curve`: true when deducted from the curve's
/// SOL (SOL market), false when the migrating `payer` paid it (quote market).
/// `pool_sol` is the SOL / quote amount the pool was seeded with.
#[event]
pub struct MigrationFeePaid {
    pub mint: Pubkey,
    pub fee: u64,
    pub from_curve: bool,
    pub pool_sol: u64,
}

// ── Fee sharing (founder, 2026-11-15) — APPENDED ──

/// The market's whole creator leg now goes to `recipient` (the fee-sharing
/// program's config for the mint), on the curve and on the DEX. One-shot and
/// irreversible; from here every trade reports `FeeVaultCredited` role 3 and
/// no `SplitPaid` — except inside the launch's Golden Hour, when the whole
/// leg is waived and `SplitPaid { 0, 0, 0, waived }` is the report.
#[event]
pub struct CreatorFeesHandedOver {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub recipient: Pubkey,
}
