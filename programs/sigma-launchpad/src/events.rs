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

/// Emitted when a stalled market's accrued LP reserve is swept to the treasury.
#[event]
pub struct StalledReserveSwept {
    pub mint: Pubkey,
    pub amount: u64,
}
