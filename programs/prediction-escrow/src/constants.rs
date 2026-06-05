//! Program constants — PDA seeds, limits, and oracle guards.

/// PDA seeds.
pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const POSITION_SEED: &[u8] = b"position";

/// Market duration bounds (the create slider): 5 min .. 24 h.
pub const MIN_DURATION_SECS: i64 = 300;
pub const MAX_DURATION_SECS: i64 = 86_400;

/// Buffer between bet-close and resolve so nobody snipes a near-certain
/// outcome at the buzzer. `closes_at` must be <= `resolves_at - this`.
pub const RESOLVE_BUFFER_SECS: i64 = 5;

/// Basis-point denominator.
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Hard cap on total fees so a misconfig can never rug bettors (10%).
pub const MAX_TOTAL_FEE_BPS: u16 = 1_000;

/// Pyth freshness: the verified price update must be no older than this many
/// seconds when `resolve` runs (the resolver posts a fresh update first).
pub const MAX_PRICE_AGE_SECS: u64 = 90;

/// Pyth confidence guard: reject if conf/price exceeds this (in bps). 50 = 0.5%.
pub const MAX_CONF_BPS: u128 = 50;

/// USD scaling used for the price threshold (micro-USD).
pub const USD_SCALE_EXPO: i32 = 6;

/// Claim grace before the authority may `close_market` and sweep residual dust
/// + reclaim rent. Long on purpose: closing the Market account makes the
/// remaining Positions unclaimable, so this is the hard deadline by which
/// winners must have claimed. 90 days.
pub const CLAIM_GRACE_SECS: i64 = 7_776_000;
