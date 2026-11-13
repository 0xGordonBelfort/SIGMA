use anchor_lang::prelude::*;

use crate::state::{Comparator, Currency, Resolution, Side, WinningSide};

/// The off-chain mirror (the app's indexer) consumes these to keep the
/// PredictionMarket/PredictionBet Postgres rows fresh.

#[event]
pub struct ConfigUpdated {
    pub authority: Pubkey,
    pub platform_wallet: Pubkey,
    pub platform_fee_bps: u16,
    pub creator_fee_bps: u16,
    pub paused: bool,
}

#[event]
pub struct MarketCreated {
    pub market: Pubkey,
    pub market_id: u64,
    pub creator: Pubkey,
    pub currency: Currency,
    pub resolution: Resolution,
    pub feed_id: [u8; 32],
    pub comparator: Comparator,
    pub threshold_e6: i64,
    pub closes_at: i64,
    pub resolves_at: i64,
}

#[event]
pub struct BetPlaced {
    pub market: Pubkey,
    pub user: Pubkey,
    pub side: Side,
    pub amount: u64,
    pub pool_yes: u64,
    pub pool_no: u64,
}

#[event]
pub struct MarketResolved {
    pub market: Pubkey,
    pub winning_side: WinningSide,
    pub pot: u64,
    pub fee_total: u64,
    pub resolved_at: i64,
}

#[event]
pub struct MarketVoided {
    pub market: Pubkey,
    /// 0 = the pinned Pyth settlement print was unreliable (wide conf /
    /// non-positive), 1 = one-sided pool, 2 = expired unresolved (void_expired).
    pub reason: u8,
    pub resolved_at: i64,
}

#[event]
pub struct PayoutClaimed {
    pub market: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RefundClaimed {
    pub market: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
}
