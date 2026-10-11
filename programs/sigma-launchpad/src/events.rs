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

// ── Cashback (docs/TOKEN_CONTRACTS_SPEC.md §1.1) — APPENDED ─────────────────

/// Emitted once per Cashback launch, beside the usual `MarketCreated`. The kind
/// is a sibling PDA rather than a Market field, so this log line is how the
/// indexer learns it without a second account read — and it is the chain's
/// half of a fact the metadata row also records from the form.
#[event]
pub struct CashbackLaunched {
    pub mint: Pubkey,
    pub creator: Pubkey,
}

/// Emitted on every trade of a Cashback market that paid the trader back the
/// creator leg. `TradeEvent.sol_amount` is already net of it (the Gold-hour
/// precedent: "what was actually taken"); this carries the figure itself, per
/// trader, so "given back in cashback" is countable from the log stream rather
/// than reconstructed as gross minus net.
#[event]
pub struct CashbackAccrued {
    pub mint: Pubkey,
    pub trader: Pubkey,
    /// In the market's quote denomination — lamports on a SOL market, base
    /// units of the pair asset on a quote market. The 40 beside a named
    /// partner's 10, the whole 50 otherwise.
    pub amount: u64,
}
