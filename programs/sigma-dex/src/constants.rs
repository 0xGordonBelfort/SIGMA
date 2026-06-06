//! Sigma DEX constants — PDA seeds + AMM defaults.

pub const CONFIG_SEED: &[u8] = b"config";
pub const POOL_SEED: &[u8] = b"pool";
pub const POOL_AUTH_SEED: &[u8] = b"pool_auth";
pub const LP_MINT_SEED: &[u8] = b"lp_mint";

pub const BPS_DENOMINATOR: u64 = 10_000;
/// Default swap fee (1%) → stays in the pool (accrues to LPs) unless a protocol
/// cut is configured.
pub const DEFAULT_FEE_BPS: u16 = 100;
pub const MAX_FEE_BPS: u16 = 500;

/// Minimum liquidity locked forever on first deposit (prevents the classic
/// first-LP share-inflation / division-by-zero edge).
pub const MIN_LIQUIDITY_LOCK: u64 = 1_000;

pub const LP_DECIMALS: u8 = 9;
