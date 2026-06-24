//! Events. Same `#[event]` + `emit!()` pattern as Fable 5.

use anchor_lang::prelude::*;

#[event]
pub struct ConfigInitialized {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub platform_fee_bps: u16,
}

#[event]
pub struct TreasuryUpdated {
    pub old_treasury: Pubkey,
    pub new_treasury: Pubkey,
    pub updated_by: Pubkey,
}

#[event]
pub struct PausedSet {
    pub paused: bool,
    pub authority: Pubkey,
}

#[event]
pub struct AuthorityUpdated {
    pub old_authority: Pubkey,
    pub new_authority: Pubkey,
}

#[event]
pub struct DiamondListed {
    pub asset_id: Pubkey,
    pub seller: Pubkey,
    pub price_lamports: u64,
}

#[event]
pub struct DiamondSold {
    pub asset_id: Pubkey,
    pub seller: Pubkey,
    pub buyer: Pubkey,
    pub price_lamports: u64,
    pub platform_fee: u64,
    pub seller_proceeds: u64,
}

#[event]
pub struct ListingCancelled {
    pub asset_id: Pubkey,
    pub seller: Pubkey,
}
