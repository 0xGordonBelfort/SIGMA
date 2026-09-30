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

// ── Bagwork (BAGWORK_CONTRACT_SPEC.md) ──────────────────────────────────────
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
    /// What the wallet netted, in the launch token, after the extension's
    /// withheld slice on the grossed-up payout.
    pub amount: u64,
}
