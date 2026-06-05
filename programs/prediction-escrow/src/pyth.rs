//! Pyth (pull oracle) price read for PRICE_PYTH markets.
//!
//! We deserialize the Pyth receiver's `PriceUpdateV2` account DIRECTLY (borsh)
//! instead of depending on `pyth-solana-receiver-sdk`, because that crate's
//! 0.3.x line pulls solana-program 2.x (incompatible with the anchor-0.30.1 /
//! solana-1.18 toolchain). The account layout below mirrors the receiver
//! program's published account exactly. Returns the price normalized to
//! micro-USD (1e6), or an Err that `resolve` treats as a VOID (hard-void on
//! stale / low-confidence / wrong-feed, per the locked design decision).
//!
//! AUDITOR: verify this struct against the live `pyth-solana-receiver-sdk`
//! `PriceUpdateV2` / `PriceFeedMessage` definitions and the receiver program id
//! before mainnet (or migrate to Agave 2.x + Anchor 0.31 and use the SDK).

use anchor_lang::prelude::*;

use crate::constants::{BPS_DENOMINATOR, MAX_CONF_BPS, MAX_PRICE_AGE_SECS, USD_SCALE_EXPO};
use crate::errors::EscrowError;

/// Pyth receiver program (same id on devnet + mainnet). The price-update
/// account MUST be owned by this program or we refuse to read it.
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// 32-byte Pyth feed id.
pub type FeedId = [u8; 32];

#[derive(AnchorDeserialize, Clone)]
pub enum VerificationLevel {
    /// Only some of the guardian signatures were verified.
    Partial { num_signatures: u8 },
    /// All guardian signatures verified.
    Full,
}

#[derive(AnchorDeserialize, Clone)]
pub struct PriceFeedMessage {
    pub feed_id: FeedId,
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prev_publish_time: i64,
    pub ema_price: i64,
    pub ema_conf: u64,
}

#[derive(AnchorDeserialize, Clone)]
pub struct PriceUpdateV2 {
    pub write_authority: Pubkey,
    pub verification_level: VerificationLevel,
    pub price_message: PriceFeedMessage,
    pub posted_slot: u64,
}

/// Verify ownership + feed + freshness + confidence, then return the price
/// scaled to 1e6 USD. Any failure → Err (→ caller voids the market).
pub fn read_price_e6(price_update: &AccountInfo, feed_id: &FeedId) -> Result<i64> {
    // 1. Must be a real Pyth receiver account.
    require_keys_eq!(
        *price_update.owner,
        PYTH_RECEIVER_PROGRAM_ID,
        EscrowError::WrongPythFeed
    );

    // 2. Deserialize past the 8-byte Anchor discriminator.
    let data = price_update.try_borrow_data()?;
    require!(data.len() > 8, EscrowError::WrongPythFeed);
    let update = PriceUpdateV2::try_from_slice(&data[8..])
        .map_err(|_| error!(EscrowError::WrongPythFeed))?;
    let msg = &update.price_message;

    // 3. Right feed.
    require!(msg.feed_id == *feed_id, EscrowError::WrongPythFeed);

    // 4. Freshness — within MAX_PRICE_AGE_SECS of now (and not future-dated).
    let now = Clock::get()?.unix_timestamp;
    require!(msg.publish_time > 0, EscrowError::StalePrice);
    let age = now.checked_sub(msg.publish_time).ok_or(EscrowError::MathOverflow)?;
    require!(age >= 0 && age <= MAX_PRICE_AGE_SECS as i64, EscrowError::StalePrice);

    // 5. Sane price.
    require!(msg.price > 0, EscrowError::StalePrice);

    // 6. Confidence guard: conf / price (bps) must be small.
    let conf_bps = (msg.conf as u128)
        .checked_mul(BPS_DENOMINATOR)
        .ok_or(EscrowError::MathOverflow)?
        .checked_div(msg.price as u128)
        .ok_or(EscrowError::MathOverflow)?;
    require!(conf_bps <= MAX_CONF_BPS, EscrowError::LowConfidence);

    // 7. Pyth value = price * 10^exponent. Re-scale to 1e6: shift = expo + 6.
    let shift = msg.exponent + USD_SCALE_EXPO;
    let value_e6 = if shift >= 0 {
        let factor = 10i64
            .checked_pow(shift as u32)
            .ok_or(EscrowError::MathOverflow)?;
        msg.price.checked_mul(factor).ok_or(EscrowError::MathOverflow)?
    } else {
        let factor = 10i64
            .checked_pow((-shift) as u32)
            .ok_or(EscrowError::MathOverflow)?;
        msg.price.checked_div(factor).ok_or(EscrowError::MathOverflow)?
    };

    Ok(value_e6)
}
