//! Custom errors. Same `#[error_code]` + `#[msg]` style as Fable 5's
//! `EscrowError` / `LaunchpadError`.

use anchor_lang::prelude::*;

#[error_code]
pub enum DiamondSettlementError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("Price must be greater than zero")]
    ZeroPrice,
    #[msg("Listing price exceeds the buyer's max_price (slippage guard)")]
    PriceExceedsMax,
    #[msg("Wrong treasury account (must equal config.treasury)")]
    WrongTreasury,
    #[msg("Wrong seller account (must equal listing.seller)")]
    WrongSeller,
    #[msg("Buyer cannot be the seller")]
    SelfTrade,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Merkle proof accounts are missing or malformed")]
    InvalidProof,
    #[msg("The cNFT transfer CPI is not wired yet (devnet integration pending)")]
    CnftTransferNotWired,
    #[msg("Listed asset_id does not match the supplied leaf (merkle_tree + nonce)")]
    WrongAsset,
    #[msg("Platform fee must equal the canonical DIAMOND_PLATFORM_FEE_BPS")]
    FeeNotCanonical,
}
