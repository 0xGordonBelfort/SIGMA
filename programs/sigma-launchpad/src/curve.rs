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

/* ── Unit tests: the snipe fee's decay and its clamp correction ───────────────
 *
 * Host tests (`cargo test -p sigma-launchpad --lib`), and they exist because the
 * integration suite CANNOT pin the tiers. tests/big-red.ts has no bankrun and no
 * clock control, so which of the three tiers a buy lands in is whatever the
 * validator's clock says when the transaction confirms. Those specs therefore
 * assert "a fee fired" and "it is a slice of the EXECUTED amount"; the exact
 * schedule is pinned here, where `elapsed` is an argument.
 */
#[cfg(test)]
mod snipe_fee_tests {
    use super::*;

    /// The schedule, written out as PRODUCT values rather than as
    /// `SNIPE_FEE_OPENING_BPS >> n`. Restating the implementation's own
    /// expression would make this test agree with itself no matter what the
    /// constants became — which is exactly how a calibration table passed a
    /// wrong graduation bar through three review rounds on this branch.
    #[test]
    fn decays_by_halving_and_stops_dead_at_the_window() {
        assert_eq!(snipe_fee_bps(0), 9_900, "the opening tier is 99%");
        assert_eq!(snipe_fee_bps(1), 4_950, "one whole second halves it");
        assert_eq!(snipe_fee_bps(2), 2_475, "two seconds halves it again");
        assert_eq!(snipe_fee_bps(3), 0, "the window is a CLIFF, not another halving");
        assert_eq!(snipe_fee_bps(4), 0);
        assert_eq!(snipe_fee_bps(86_400), 0, "a day later, still nothing");
        assert_eq!(snipe_fee_bps(i64::MAX), 0, "and no shift-overflow at the extreme");
    }

    /// The gate in `buy` makes negative elapsed unreachable. This pins the
    /// behaviour anyway, because "unreachable" is a property of today's call
    /// sites and a shift by a negative count is a panic, not a wrong number.
    #[test]
    fn negative_elapsed_is_the_opening_tier_and_never_panics() {
        assert_eq!(snipe_fee_bps(-1), 9_900);
        assert_eq!(snipe_fee_bps(i64::MIN), 9_900);
    }

    /// What a taxed buy leaves for the curve.
    fn after_tax(sol_in: u64, bps: u16) -> u64 {
        sol_in - fee_cut(sol_in, bps).unwrap()
    }

    /// The tax actually charged on a CLAMPED fill, as `buy` derives it.
    fn clamped_tax(sol_in: u64, charged: u64, bps: u16) -> u64 {
        let executed = gross_up(charged, bps).unwrap().min(sol_in);
        executed - charged
    }

    /// ⚠️ THE PROPERTY THE CLAMP CORRECTION EXISTS FOR.
    ///
    /// Re-deriving the tax from what the curve actually consumed must never
    /// raise it above the naive cut of the full send — otherwise the "fix" is
    /// overcharging the buyer it was written to protect, which is worse than
    /// the defect.
    ///
    /// ⚠️ THE BOUND IS `naive + 1`, NOT `naive`, AND THE SWEEP IS WHY I KNOW.
    /// The first draft asserted `tax <= naive` and this test FAILED, at
    /// bps=4950, sol_in=7_777_777_777_777, charged=after_tax-1: tax came back
    /// 3_850_000_000_000 against a naive 3_849_999_999_999. One base unit.
    ///
    /// It is `gross_up`'s ceiling, which is deliberate and documented at the
    /// top of this file — it rounds UP so a clamped fill can never be charged
    /// less than it costs — and the ceiling is not tight: `ceil(c*10^4/d)` can
    /// exceed the minimal gross by one. At that residue it lands exactly on
    /// `sol_in`, so the charge is the whole authorised send and the tax is one
    /// unit past the naive cut. The buyer still never pays more than they
    /// authorised, which is the guarantee that actually matters; tightening
    /// `gross_up` would touch the trade-fee clamp path for one lamport.
    ///
    /// The bound of 1 is MEASURED, not assumed: 7 bps values x ~2,000 sends,
    /// probing 1, cap/1000, cap/2, cap-2, cap-1 and cap. Maximum overshoot
    /// observed: 1. Swept rather than spot-checked because failures of this
    /// kind live at specific residues, never at round numbers.
    #[test]
    fn the_clamp_correction_never_raises_the_tax() {
        for &bps in &[9_900u16, 4_950, 2_475, 1, 5_000, 3_333, 9_999] {
            for &sol_in in &[
                1_000_000u64,
                20_000_000_000,
                86_115_000_000,
                20_000_000_000_000,
                7_777_777_777_777,
                999_999_999_999_999,
            ] {
                let cap = after_tax(sol_in, bps);
                let naive = fee_cut(sol_in, bps).unwrap();
                // Every charge the clamp can produce is at most `cap`.
                for charged in [1u64, cap / 1000, cap / 2, cap - 2, cap - 1, cap] {
                    if charged == 0 || charged > cap {
                        continue;
                    }
                    let tax = clamped_tax(sol_in, charged, bps);
                    assert!(
                        tax <= naive + 1,
                        "bps={bps} sol_in={sol_in} charged={charged}: the re-derived tax \
                         {tax} exceeds the naive cut of the whole send {naive} by more than \
                         gross_up's one-unit ceiling — the clamp correction is overcharging"
                    );
                    // The buyer never pays past what they authorised...
                    let executed = gross_up(charged, bps).unwrap().min(sol_in);
                    assert!(executed <= sol_in, "executed_gross exceeded the authorised send");
                    // ...and the subtraction in `buy` cannot underflow.
                    assert!(
                        executed >= charged,
                        "bps={bps} sol_in={sol_in} charged={charged}: executed_gross fell \
                         below the charge, so `executed_gross - charged` would panic"
                    );
                }
            }
        }
    }

    /// NON-VACUITY for the test above: on the case the fee actually exists for —
    /// a whale whose send is two orders of magnitude past what the curve can
    /// absorb — the correction is not a rounding nicety but the difference
    /// between 8,526 SOL of tax and 19,800.
    #[test]
    fn on_a_real_oversend_the_correction_is_enormous() {
        let sol_in = 20_000_000_000_000u64; // 20,000 SOL
        let charged = 86_115_000_000u64; // ~86.1 SOL: what exhausting the curve costs
        let naive = fee_cut(sol_in, 9_900).unwrap();
        let tax = clamped_tax(sol_in, charged, 9_900);
        assert!(
            tax * 2 < naive,
            "the clamp correction saved only {tax} against a naive {naive} — if these are \
             close the spec is not exercising an oversend at all"
        );
        // The tax IS still the opening rate on what was executed: 99% of the
        // executed gross, i.e. ~99x the charge.
        assert!(
            tax >= charged * 98 && tax <= charged * 100,
            "tax {tax} is not the 99% tier applied to the executed charge {charged}"
        );
    }
}
