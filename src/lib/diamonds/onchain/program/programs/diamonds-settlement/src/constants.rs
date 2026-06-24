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

/// Minimum listing price. Guards the rounding edge where a sub-10-lamport price
/// would floor the 10% fee to 0 (a fee-free sale) — and is well below any real
/// diamond price. 1000 lamports → fee is always ≥ 100 lamports. (F10)
pub const MIN_PRICE_LAMPORTS: u64 = 1000;

/// Upper bound on merkle-proof nodes passed as `remaining_accounts`, so a caller
/// can't pad the tx with junk accounts. 32 ≥ any real (canopy-truncated) proof for
/// our depth-15 tree; an honest proof is ~4 nodes. (F10)
pub const MAX_PROOF_NODES: usize = 32;
