//! Constant-product AMM math. u128-checked, floors.

use anchor_lang::prelude::*;

use crate::constants::BPS_DENOMINATOR;
use crate::errors::DexError;

/// Output of a swap: `out = reserve_out * in_after_fee / (reserve_in + in_after_fee)`.
/// Fee taken on the input (stays in the pool → accrues to LPs).
pub fn swap_out(
    reserve_in: u64,
    reserve_out: u64,
    amount_in: u64,
    fee_bps: u16,
) -> Result<u64> {
    let in_after_fee = (amount_in as u128)
        .checked_mul(
            BPS_DENOMINATOR
                .checked_sub(fee_bps as u64)
                .ok_or(DexError::MathOverflow)? as u128,
        )
        .ok_or(DexError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as u128)
        .ok_or(DexError::MathOverflow)?;
    let num = (reserve_out as u128)
        .checked_mul(in_after_fee)
        .ok_or(DexError::MathOverflow)?;
    let den = (reserve_in as u128)
        .checked_add(in_after_fee)
        .ok_or(DexError::MathOverflow)?;
    let out = num.checked_div(den).ok_or(DexError::MathOverflow)?;
    u64::try_from(out).map_err(|_| DexError::MathOverflow.into())
}

/// Integer sqrt (for the first LP mint = sqrt(sol·token)).
pub fn integer_sqrt(n: u128) -> u128 {
    if n == 0 {
        return 0;
    }
    let mut x = n;
    let mut y = (x + 1) / 2;
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

/// LP tokens to mint for a deposit.
/// First deposit → sqrt(sol·token) (minus the locked minimum). Later →
/// proportional: min over both sides.
pub fn lp_to_mint(
    sol_in: u64,
    token_in: u64,
    sol_reserves: u64,
    token_reserves: u64,
    lp_supply: u64,
    min_lock: u64,
) -> Result<u64> {
    if lp_supply == 0 {
        let root = integer_sqrt((sol_in as u128).checked_mul(token_in as u128).ok_or(DexError::MathOverflow)?);
        let lp = root.checked_sub(min_lock as u128).ok_or(DexError::InsufficientLiquidity)?;
        return u64::try_from(lp).map_err(|_| DexError::MathOverflow.into());
    }
    let from_sol = (sol_in as u128)
        .checked_mul(lp_supply as u128)
        .ok_or(DexError::MathOverflow)?
        .checked_div(sol_reserves.max(1) as u128)
        .ok_or(DexError::MathOverflow)?;
    let from_token = (token_in as u128)
        .checked_mul(lp_supply as u128)
        .ok_or(DexError::MathOverflow)?
        .checked_div(token_reserves.max(1) as u128)
        .ok_or(DexError::MathOverflow)?;
    let lp = from_sol.min(from_token);
    u64::try_from(lp).map_err(|_| DexError::MathOverflow.into())
}

/// Token amount required to match `sol_in` at the current pool ratio.
pub fn token_for_sol(sol_in: u64, sol_reserves: u64, token_reserves: u64) -> Result<u64> {
    if sol_reserves == 0 {
        return Ok(0);
    }
    let v = (sol_in as u128)
        .checked_mul(token_reserves as u128)
        .ok_or(DexError::MathOverflow)?
        .checked_div(sol_reserves as u128)
        .ok_or(DexError::MathOverflow)?;
    u64::try_from(v).map_err(|_| DexError::MathOverflow.into())
}

/// Pro-rata reserve amount for `lp_in` LP tokens.
pub fn share_of(lp_in: u64, reserve: u64, lp_supply: u64) -> Result<u64> {
    let v = (lp_in as u128)
        .checked_mul(reserve as u128)
        .ok_or(DexError::MathOverflow)?
        .checked_div(lp_supply.max(1) as u128)
        .ok_or(DexError::MathOverflow)?;
    u64::try_from(v).map_err(|_| DexError::MathOverflow.into())
}
