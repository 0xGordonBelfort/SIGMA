//! Fee math. Mirrors Fable 5's `math::fee_cut` exactly: a u128 intermediate to
//! avoid overflow, floored division, then a checked narrow back to u64. Dust
//! (the floored remainder) stays with the seller — same as Fable 5 leaves dust
//! in the vault.

use crate::constants::BPS_DENOMINATOR;
use crate::errors::DiamondSettlementError;
use anchor_lang::prelude::*;

/// `amount * bps / 10_000`, floored. Used to carve the platform fee out of the
/// sale price.
pub fn fee_cut(amount: u64, bps: u16) -> Result<u64> {
    let v = (amount as u128)
        .checked_mul(bps as u128)
        .ok_or(DiamondSettlementError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR)
        .ok_or(DiamondSettlementError::MathOverflow)?;
    u64::try_from(v).map_err(|_| error!(DiamondSettlementError::MathOverflow))
}

/// Split a sale price into (platform_fee, seller_proceeds).
pub fn split_price(price: u64, fee_bps: u16) -> Result<(u64, u64)> {
    let fee = fee_cut(price, fee_bps)?;
    let seller = price
        .checked_sub(fee)
        .ok_or(DiamondSettlementError::MathOverflow)?;
    Ok((fee, seller))
}
