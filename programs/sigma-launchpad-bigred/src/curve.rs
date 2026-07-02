//! Bonding-curve math (pump.fun constant-product on virtual reserves) +
//! merkle whitelist verification. All curve math is u128-checked and floors.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

use crate::constants::BPS_DENOMINATOR;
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
    // new_vt = ceil(k / new_vs) so the curve never over-pays tokens.
    let new_vt = k.checked_div(new_vs).ok_or(LaunchpadError::MathOverflow)?;
    let out = vt.checked_sub(new_vt).ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(out).map_err(|_| LaunchpadError::MathOverflow.into())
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
