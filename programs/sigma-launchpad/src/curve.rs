//! Bonding-curve math (pump.fun constant-product on virtual reserves) +
//! merkle whitelist verification. All curve math is u128-checked. The forward
//! helpers (`buy_tokens_out`, `sell_sol_out`, `fee_cut`) floor their division;
//! the two INVERSES (`sol_in_for_tokens`, `gross_up`) round UP on purpose, so
//! the SOL a clamped fill is charged can never fall short of what it costs.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

use crate::constants::BPS_DENOMINATOR;
use crate::constants::{SNIPE_FEE_HALF_LIFE_SECONDS, SNIPE_FEE_OPENING_BPS, SNIPE_FEE_WINDOW_SECONDS};
use crate::errors::LaunchpadError;

/// Fee cut: `amount * bps / 10_000`, floored.
pub fn fee_cut(amount: u64, bps: u16) -> Result<u64> {
    let v = (amount as u128)
        .checked_mul(bps as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(v).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// Tokens out for a buy of `sol_for_curve` (post-fee) against the virtual
/// reserves. Constant product: k = vs * vt; tokens_out = vt - k/(vs + dsol).
pub fn buy_tokens_out(
    virtual_sol: u64,
    virtual_token: u64,
    sol_for_curve: u64,
) -> Result<u64> {
    let vs = virtual_sol as u128;
    let vt = virtual_token as u128;
    let k = vs.checked_mul(vt).ok_or(LaunchpadError::MathOverflow)?;
    let new_vs = vs
        .checked_add(sol_for_curve as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    // FLOOR, not a ceiling — `checked_div` truncates. Since `out = vt - new_vt`,
    // flooring new_vt makes the fill up to one token base unit LARGER, and the
    // caller stores vs+dsol / vt-out, so k shrinks by (k mod new_vs) per buy.
    // The rounding therefore runs in the BUYER's favour, never the curve's.
    // Deliberate (it matches pump.fun) and load-bearing: `sol_in_for_tokens`
    // below is the exact inverse of THIS floor and is only safe because of it.
    // Do not "fix" this to a real ceiling without changing that helper in
    // lockstep — it would make the clamped-fill price under-deliver.
    let new_vt = k.checked_div(new_vs).ok_or(LaunchpadError::MathOverflow)?;
    let out = vt.checked_sub(new_vt).ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(out).map_err(|_| LaunchpadError::MathOverflow.into())
}

// ── PORTED FROM programs/sigma-launchpad/src/curve.rs ──
// The fork was branched before the curve-exhaustion overcharge fix and
// never received these two helpers, so its buy() clamped tokens_out
// without re-deriving what to charge. Kept byte-identical to the
// original so the two curves cannot drift.
/// Minimum `sol_for_curve` that buys AT LEAST `tokens_out` on this curve.
///
/// The exact inverse of `buy_tokens_out`, which computes
/// `out = vt - floor(k / (vs + sol))`. Solving for the smallest `sol`:
///   target_vt = vt - out
///   new_vs    = ceil(k / target_vt)      // so floor(k/new_vs) <= target_vt
///   sol       = new_vs - vs
/// Rounding UP is what makes it safe: it can only ever deliver slightly MORE
/// than `tokens_out`, never less, so no caller can be short-changed by it.
pub fn sol_in_for_tokens(
    virtual_sol: u64,
    virtual_token: u64,
    tokens_out: u64,
) -> Result<u64> {
    let vs = virtual_sol as u128;
    let vt = virtual_token as u128;
    let out = tokens_out as u128;
    let target_vt = vt.checked_sub(out).ok_or(LaunchpadError::MathOverflow)?;
    // Draining the virtual reserve entirely has no finite price; the caller
    // clamps to real_token_reserves, which is always strictly below vt.
    require!(target_vt > 0, LaunchpadError::MathOverflow);
    let k = vs.checked_mul(vt).ok_or(LaunchpadError::MathOverflow)?;
    let new_vs = k
        .checked_add(target_vt - 1)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(target_vt)
        .ok_or(LaunchpadError::MathOverflow)?;
    let sol = new_vs.checked_sub(vs).ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(sol).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// Smallest fee-INCLUSIVE amount whose net (after `fee_cut`) is at least `net`.
///
/// `buy` is quoted gross: the user names a total and the fee comes out of it.
/// So reducing the curve leg on a clamped fill also has to reduce the fee, or
/// the fee stays sized to a trade that did not happen.
pub fn gross_up(net: u64, bps: u16) -> Result<u64> {
    let denom = (BPS_DENOMINATOR as u128)
        .checked_sub(bps as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    require!(denom > 0, LaunchpadError::MathOverflow);
    let g = (net as u128)
        .checked_mul(BPS_DENOMINATOR as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_add(denom - 1)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(denom)
        .ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(g).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// SOL out (gross, pre-fee) for a sell of `tokens_in` against the virtual
/// reserves. sol_out = vs - k/(vt + dtok).
pub fn sell_sol_out(
    virtual_sol: u64,
    virtual_token: u64,
    tokens_in: u64,
) -> Result<u64> {
    let vs = virtual_sol as u128;
    let vt = virtual_token as u128;
    let k = vs.checked_mul(vt).ok_or(LaunchpadError::MathOverflow)?;
    let new_vt = vt
        .checked_add(tokens_in as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    let new_vs = k.checked_div(new_vt).ok_or(LaunchpadError::MathOverflow)?;
    let out = vs.checked_sub(new_vs).ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(out).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// Verify `leaf` is in the merkle tree with `root`, using sorted-pair SHA-256
/// (the standard the off-chain whitelist builder must mirror).
pub fn verify_merkle(root: &[u8; 32], leaf: [u8; 32], proof: &[[u8; 32]]) -> bool {
    let mut computed = leaf;
    for sibling in proof {
        computed = if computed <= *sibling {
            hashv(&[&computed, sibling]).to_bytes()
        } else {
            hashv(&[sibling, &computed]).to_bytes()
        };
    }
    &computed == root
}

/// Leaf for a whitelisted buyer = SHA-256(wallet pubkey).
pub fn whitelist_leaf(wallet: &Pubkey) -> [u8; 32] {
    hashv(&[wallet.as_ref()]).to_bytes()
}

/// The snipe fee in bps, `elapsed` seconds after the market OPENED.
///
/// ⚠️ MIRRORS EVM's `snipeTaxBps` (SigmaBondingCurve.sol) BIT FOR BIT: the opening
/// rate halves every half-life and is zero once the window has passed. Solana had
/// no anti-snipe at all before this; the shape is lifted rather than designed, so
/// the same launch behaves the same way on both chains.
///
/// Measured FROM THE OPEN, not from creation — see Market.trading_starts_at. A
/// negative elapsed cannot reach here: every caller is behind the open gate.
pub fn snipe_fee_bps(elapsed: i64) -> u16 {
    if elapsed >= SNIPE_FEE_WINDOW_SECONDS {
        return 0;
    }
    let halvings = (elapsed.max(0) / SNIPE_FEE_HALF_LIFE_SECONDS) as u32;
    SNIPE_FEE_OPENING_BPS >> halvings.min(15)
    }
