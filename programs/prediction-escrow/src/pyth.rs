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
/// Read a Pyth price, anchored to `anchor_ts` — the moment the market is ABOUT.
///
/// `anchor_ts` is the market's `resolves_at`, NOT `now`. That distinction is the
/// whole point: freshness used to be measured against the clock at call time,
/// and `resolve()` is permissionless for PRICE_PYTH with only a
/// `now >= resolves_at` lower bound. Between them, WHOEVER CALLS RESOLVE CHOSE
/// WHICH PRICE THE MARKET SETTLED ON.
///
/// "SOL >= $200 at 15:00" with SOL at $201 at 15:00 has won for YES on the
/// market's own terms. But nobody is obliged to resolve it: there is no cron in
/// vercel.json for this, and the product's resolve UI is gated off for
/// PRICE_PYTH entirely. At 17:20 SOL prints $198, a NO holder posts a fresh
/// Pyth update and calls resolve — `now >= resolves_at` passes, the age against
/// `now` is 0 seconds, the comparator is false, and the whole pot minus the fee
/// pays the side that lost. The question silently became "was the price above
/// the threshold whenever a bettor chose to submit".
///
/// Anchoring to `resolves_at` makes the window two-sided, as
/// ESCROW_PROGRAM_SPEC.md:185 already specifies: the update must have been
/// published within MAX_PRICE_AGE_SECS EITHER SIDE of the resolution time, so
/// no later print can be substituted.
pub fn read_price_e6(
    price_update: &AccountInfo,
    feed_id: &FeedId,
    anchor_ts: i64,
) -> Result<i64> {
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

    // 4. Freshness, measured against ANCHOR_TS — a TWO-SIDED window.
    //
    // Both bounds are load-bearing. The lower one rejects a price from before
    // the market's question applies; the UPPER one is what stops a caller
    // waiting for a later print that suits them and resolving on that. A
    // one-sided check against `now` satisfies neither.
    //
    // Still rejected outright: a non-positive publish_time, and any update
    // published after the current clock (a future-dated price is not evidence
    // of anything).
    let now = Clock::get()?.unix_timestamp;
    require!(msg.publish_time > 0, EscrowError::StalePrice);
    require!(msg.publish_time <= now, EscrowError::StalePrice);
    let skew = msg
        .publish_time
        .checked_sub(anchor_ts)
        .ok_or(EscrowError::MathOverflow)?
        .abs();
    require!(skew <= MAX_PRICE_AGE_SECS as i64, EscrowError::StalePrice);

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
