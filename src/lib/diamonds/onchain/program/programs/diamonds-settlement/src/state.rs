//! On-chain accounts. `#[derive(InitSpace)]` so the account contexts can size
//! with `space = 8 + T::INIT_SPACE` — exactly Fable 5's convention (no manual
//! byte arithmetic).

use anchor_lang::prelude::*;

/// Singleton global config — PDA `[CONFIG_SEED]`.
///
/// `treasury` is the single platform-fee recipient (S4: monolithic, no
/// per-recipient split for v1). The settle instruction hard-constrains the
/// treasury account to this address (S5), so fees can never be redirected.
#[account]
#[derive(InitSpace)]
pub struct Config {
    /// Admin allowed to update config / pause.
    pub authority: Pubkey,
    /// Platform fee recipient. Address-enforced at settle.
    pub treasury: Pubkey,
    /// Platform fee in bps (10% = 1000). Capped by MAX_FEE_BPS at init.
    pub platform_fee_bps: u16,
    /// Kill-switch; blocks list/buy when true.
    pub paused: bool,
    /// Monotonic lifetime count of listings ever created — telemetry only, never
    /// decremented (NOT the active-listing count; query the Listing PDAs for that).
    pub lifetime_listings: u64,
    pub bump: u8,
}

/// Per-asset listing — PDA `[LISTING_SEED, asset_id]`.
///
/// A diamond is a 1-of-1 compressed NFT, so there is no quantity: a listing is
/// either open (this account exists) or not (closed on buy/cancel). The Listing
/// PDA itself is the leaf **delegate** and the CPI signer for the Bubblegum
/// transfer at settle time — it holds no SOL (there is no escrow; the buyer pays
/// the seller directly in the same atomic tx).
#[account]
#[derive(InitSpace)]
pub struct Listing {
    /// The cNFT asset id (Bubblegum leaf asset pubkey) being sold.
    pub asset_id: Pubkey,
    /// Owner who listed it; receives the SOL proceeds and the rent on close.
    pub seller: Pubkey,
    /// Sale price in lamports (buyer pays SOL — S3 direct payout).
    pub price_lamports: u64,
    /// Unix timestamp the listing was created.
    pub created_at: i64,
    pub bump: u8,
}
