//! Parimutuel payout + fee math. All intermediates in u128 with checked ops;
//! results floor to u64. Floor remainders (dust) stay in the vault.

use anchor_lang::prelude::*;

use crate::constants::BPS_DENOMINATOR;
use crate::errors::EscrowError;

/// Fee cut for a given pot and bps. `pot * bps / 10_000`, floored.
pub fn fee_cut(pot: u64, bps: u16) -> Result<u64> {
    let v = (pot as u128)
        .checked_mul(bps as u128)
        .ok_or(EscrowError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR)
        .ok_or(EscrowError::MathOverflow)?;
    u64::try_from(v).map_err(|_| EscrowError::MathOverflow.into())
}

/// Pro-rata payout: `stake * distributable / winning_pool`, floored.
/// `distributable = pot - fee_total`. Returns 0 if winning_pool is 0.
pub fn payout(stake: u64, distributable: u64, winning_pool: u64) -> Result<u64> {
    if winning_pool == 0 {
        return Ok(0);
    }
    let v = (stake as u128)
        .checked_mul(distributable as u128)
        .ok_or(EscrowError::MathOverflow)?
        .checked_div(winning_pool as u128)
        .ok_or(EscrowError::MathOverflow)?;
    u64::try_from(v).map_err(|_| EscrowError::MathOverflow.into())
}
