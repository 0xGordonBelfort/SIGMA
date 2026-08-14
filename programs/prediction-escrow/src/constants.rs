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

/// ── Optimistic oracle ──────────────────────────────────────────────────────
///
/// How long a proposed outcome can be challenged before it may be finalized.
/// 4 hours: long enough for a watcher (or the losing side) to notice a false
/// assertion, short enough that honest markets pay out the same day.
pub const CHALLENGE_WINDOW_SECS: i64 = 14_400;

/// Bond posted by a proposer, and matched by a disputer. ALWAYS lamports, even
/// on USDC markets — bonds never touch the pot, so keeping them in one currency
/// avoids a second token-account path on every propose/dispute.
///
/// This is the entire economic security of the optimistic oracle: without a
/// bond at risk, lying is free and the 4h window only protects markets someone
/// happens to be watching. 0.05 SOL is meaningful next to devnet stakes; revisit
/// against real pot sizes before mainnet, ideally as a fraction of the pot.
pub const PROPOSAL_BOND_LAMPORTS: u64 = 50_000_000;

/// How long the config authority has to adjudicate a dispute before anyone may
/// void the market and return both bonds. Bounds how long a disputed market can
/// hold user funds if the authority never acts. 72 hours.
pub const ADJUDICATION_GRACE_SECS: i64 = 259_200;

/// How long after `resolves_at` a still-Open market counts as abandoned and may
/// be voided by ANYONE via `void_expired`. Long enough that a host who is merely
/// late keeps control of their own market; short enough that bettors are not
/// held hostage by a lost key or a feed that never recovers. 72 hours.
pub const ABANDON_GRACE_SECS: i64 = 259_200;

/// `MarketVoided.reason` codes. Mirrored by the TS decoder.
pub const VOID_ONE_SIDED: u8 = 1;
pub const VOID_ABANDONED: u8 = 2;
pub const VOID_ADJUDICATED: u8 = 3;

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
