//! Big Red V2 — buyback + two-sided-liquidity quote helpers.
//!
//! These derive the ON-CHAIN floors `execute_big_red` feeds into the DEX swap /
//! add_liquidity CPIs so a permissionless cranker can never pass `min_out = 0`
//! and let the buyback fill at an arbitrary price. We deliberately call
//! `sigma_dex::math` / `sigma_dex::constants` DIRECTLY rather than re-implement
//! the curve math, so the quote can never drift from what the audited DEX
//! computes.
//!
//! IMPORTANT: `floor_with_band` is NOT a sandwich defense. The quote is taken
//! from the same live reserves the CPI executes against, so it cannot detect a
//! front-run that already moved those reserves in an earlier instruction. The
//! anti-sandwich controls live in `execute_big_red`: the per-fire SIZE cap
//! (`MAX_BIGRED_POOL_FRACTION_BPS`) and the LARGE-tier AUTO gate.

use anchor_lang::prelude::*;
use sigma_dex::constants::fee_split;
use sigma_dex::math as dex_math;

use crate::constants::{BPS_DENOMINATOR, MAX_BIGRED_SLIPPAGE_BPS};
use crate::errors::LaunchpadError;

/// `amount * bps / 10_000`, floored. u128-checked.
pub fn bps_cut(amount: u64, bps: u16) -> Result<u64> {
    let v = (amount as u128)
        .checked_mul(bps as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(v).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// `a * b / denom`, floored. u128-checked. (denom clamped to >= 1.)
pub fn mul_div(a: u64, b: u64, denom: u64) -> Result<u64> {
    let v = (a as u128)
        .checked_mul(b as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(denom.max(1) as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(v).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// Expected tokens out for a DEX BUY of `sol_in` against `(sol_res, token_res)`,
/// mirroring `sigma_dex::swap`: the tier fee is skimmed off the input, the curve
/// itself runs fee-free. Using the full-rate `fee_split(..).total` (>= the sum
/// of per-share floors the DEX actually charges) makes `principal` a LOWER bound
/// on the real principal, so this quote is conservative — the realized output is
/// always >= this, never less for a fair-priced pool.
pub fn expected_buy_out(
    sol_in: u64,
    sol_res: u64,
    token_res: u64,
    large_cap: bool,
    graduated: bool,
) -> Result<u64> {
    // `graduated` is threaded from the live pool rather than hardcoded: a
    // Tier 2 pool charges 0.70% and a Tier 1 pool 1.30%/0.30%, so hardcoding
    // either would make this floor wrong at some market cap.
    let total_bps = fee_split(large_cap, graduated).total;
    let fee = bps_cut(sol_in, total_bps)?;
    let principal = sol_in.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
    dex_math::swap_out(sol_res, token_res, principal, 0).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// Apply the max-deviation band to a quote → the minimum the real CPI must beat.
/// e.g. with a 3% band, returns `quote * 9700 / 10000`.
pub fn floor_with_band(quote: u64) -> Result<u64> {
    let keep_bps = (BPS_DENOMINATOR as u16)
        .checked_sub(MAX_BIGRED_SLIPPAGE_BPS)
        .ok_or(LaunchpadError::MathOverflow)?;
    bps_cut(quote, keep_bps)
}
