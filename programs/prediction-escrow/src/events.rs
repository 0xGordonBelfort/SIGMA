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

// ── APPENDED: thesis markets' order book (THESIS-BOOK-SPEC.md). Codes, in the
// shared vectors' order: outcome 0 filled, 1 fill_cap, 2 ioc, 3 rest,
// 4 book_full; fill type 0 MINT, 1 NORMAL_YES, 2 NORMAL_NO, 3 MERGE; end reason
// 0 filled, 1 cancelled, 2 closed, 3 evicted; order kind 0 BUY_YES, 1 BUY_NO,
// 2 SELL_YES, 3 SELL_NO.
//
// The order events fit Solana's 10,000-byte log limit at every fill cap
// (Solana item 5, 2026-12-12). place_order emits OrderPlaced first, then one
// Filled per fill, then an OrderEnded for an evicted order. A Filled names
// only the maker: the taker is the OrderPlaced before it. A maker that a fill
// empties gets no OrderEnded: its Filled shows maker_left 0, so end reason 0
// (filled) is never emitted. OrderEnded comes from an eviction, a cancel and
// the close crank, which gives back at most 32 orders a call. ──

#[event]
pub struct ThesisMarketCreated {
    pub market: Pubkey,
    pub id: u64,
    pub author: Pubkey,
    pub creator: Pubkey,
    pub feed_id: [u8; 32],
    pub comparator: Comparator,
    pub threshold_e18: u128,
    pub entry_e18: u128,
    pub created_at: i64,
    pub closes_at: i64,
    pub resolves_at: i64,
    pub seed_qty: u64,
    pub seed_price: u8,
    pub seed_pulled: u64,
}

/// A placement, its taker's id and key, and what it moved. place_order emits
/// it first; its `fills` Filled events follow it.
#[event]
pub struct OrderPlaced {
    pub market: Pubkey,
    pub id: u64,
    pub owner: Pubkey,
    pub kind: u8,
    pub price: u8,
    pub qty: u64,
    pub ioc: bool,
    pub pulled: u64,
    pub proceeds: u64,
    pub rested: u64,
    pub lock: u64,
    pub outcome: u8,
    pub fills: u8,
}

/// One fill of the OrderPlaced before it, whose taker it does not repeat: the
/// maker's id and key, the fill, the maker's remainder after it (0: the maker
/// left the book, filled), and each side's value and rake.
#[event]
pub struct Filled {
    pub market: Pubkey,
    pub maker_id: u64,
    pub maker: Pubkey,
    pub fill_type: u8,
    pub x: u8,
    pub qty: u64,
    pub maker_left: u64,
    pub maker_value: u64,
    pub maker_rake: u64,
    pub taker_value: u64,
    pub taker_rake: u64,
}

/// What came back: a buy's lock (credited, or paid on a cancel) or a sell's
/// shares. Emitted for an eviction (reason 3), a cancel (1) and each order the
/// crank returns (2); never for a maker a fill empties (see Filled).
#[event]
pub struct OrderEnded {
    pub market: Pubkey,
    pub id: u64,
    pub owner: Pubkey,
    pub reason: u8,
    pub left: u64,
    pub lock: u64,
}

#[event]
pub struct ThesisResolved {
    pub market: Pubkey,
    pub winning_side: WinningSide,
    pub price: i64,
    pub expo: i32,
    pub publish_time: i64,
    pub anchor_index: u8,
    pub resolved_at: i64,
}

/// reason 2 = the override after 24 h; 3 = cancelled before any fill.
#[event]
pub struct ThesisVoided {
    pub market: Pubkey,
    pub reason: u8,
    pub voided_at: i64,
}

#[event]
pub struct AnchorAdvanced {
    pub market: Pubkey,
    pub anchor_index: u8,
    pub anchor: i64,
    pub unusable_publish_time: i64,
}

/// kind 0 = credit withdrawn, 1 = claim (resolved), 2 = refund (voided).
#[event]
pub struct ThesisPaid {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub kind: u8,
    pub amount: u64,
}

/// leg 0 = Sigma, 1 = author, 2 = creator.
#[event]
pub struct ThesisFeePaid {
    pub market: Pubkey,
    pub leg: u8,
    pub to: Pubkey,
    pub amount: u64,
}

#[event]
pub struct ThesisConfigUpdated {
    pub authority: Pubkey,
    pub override_authority: Pubkey,
    pub treasury: Pubkey,
    pub sigma_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
    pub min_seed: u64,
    pub max_seed: u64,
    pub min_trade: u64,
    pub side_cap: u16,
    pub fill_cap: u8,
    pub sells: bool,
    pub paused: bool,
    pub rate_max: u16,
    pub rate_window: u32,
}

/// A feed's entry on the thesis allowlist, as set: while `enabled`, markets
/// may be created on it and its markets take buys; disabled, it is halted (no
/// new markets, every buy FeedHalted). `session` false = it trades 24/7, true
/// = session hours.
#[event]
pub struct ThesisFeedSet {
    pub feed_id: [u8; 32],
    pub enabled: bool,
    pub session: bool,
}

/// A settled market closed (close_thesis_market): its book closed, every
/// position closed and every leg paid, so nothing in the vault was owed. What
/// it still held, sent to it directly, went to Sigma's treasury (`swept`);
/// the vault's and the market's rent went back to the market's rent payer.
#[event]
pub struct ThesisMarketClosed {
    pub market: Pubkey,
    pub treasury: Pubkey,
    pub swept: u64,
}
