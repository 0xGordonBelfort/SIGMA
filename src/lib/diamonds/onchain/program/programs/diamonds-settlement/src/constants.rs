//! Program constants. The fee numbers MUST stay in lockstep with the TypeScript
//! source of truth at `src/lib/diamonds/onchain/fees.ts`
//! (DIAMOND_PLATFORM_FEE_BPS = 1000). Changing one without the other breaks the
//! 10% enforcement — exactly the TS<->Rust lockstep Fable 5 keeps between
//! `fees.ts` and its program `constants.rs`.

/// PDA seed for the singleton global `Config` account.
pub const CONFIG_SEED: &[u8] = b"config";

/// PDA seed for a per-asset `Listing` account. A diamond is a 1-of-1 cNFT, so a
/// listing is keyed by its asset id alone: `[LISTING_SEED, asset_id]`.
pub const LISTING_SEED: &[u8] = b"listing";

/// BPS denominator (100% = 10_000). Matches Fable 5's `BPS_DENOMINATOR`.
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Platform fee taken on every secondary sale: 10% (1000 bps).
/// Mirrors `DIAMOND_PLATFORM_FEE_BPS` in fees.ts.
pub const DIAMOND_PLATFORM_FEE_BPS: u16 = 1000;

/// Safety ceiling enforced at `initialize_config` so the fee can never be set to
/// an abusive value, even by the program authority. 20%.
pub const MAX_FEE_BPS: u16 = 2000;
