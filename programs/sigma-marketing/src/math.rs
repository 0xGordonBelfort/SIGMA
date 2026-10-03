//! Allocation arithmetic. Pure, u128-checked; the share and cap floor so the
//! sum of what every wallet can ever claim is at most `reserved`, never one
//! base unit over, and the tax rounds UP so a stream of tiny excesses cannot
//! pay nothing. Host-tested (`cargo test -p sigma-marketing --lib`) because
//! the integration suite has no clock control.

use anchor_lang::prelude::*;

use crate::constants::{BPS_DENOMINATOR, CLAIM_GRACE_SECONDS};
use crate::errors::MarketingError;

/// `a × b / denom`, floored. The intermediate product lives in u128 so two
/// u64 inputs can never overflow it; only the final narrowing can fail.
pub fn mul_div(a: u64, b: u64, denom: u64) -> Result<u64> {
    require!(denom >= 1, MarketingError::MathOverflow);
    let v = (a as u128)
        .checked_mul(b as u128)
        .ok_or(MarketingError::MathOverflow)?
        .checked_div(denom as u128)
        .ok_or(MarketingError::MathOverflow)?;
    u64::try_from(v).map_err(|_| MarketingError::MathOverflow.into())
}

/// A wallet's whole entitlement: its pro-rata share of `reserved`, capped at
/// `cap_bps` of `reserved`. `points > total_points` is a snapshot that cannot
/// exist, so it is refused rather than paid over 100%.
pub fn entitlement(reserved: u64, points: u64, total_points: u64, cap_bps: u16) -> Result<u64> {
    require!(points <= total_points, MarketingError::InvalidPoints);
    let share = mul_div(reserved, points, total_points)?;
    let cap = mul_div(reserved, cap_bps as u64, BPS_DENOMINATOR)?;
    Ok(share.min(cap))
}

/// 33% of the excess, rounded up — the same expression the hook uses
/// (`sigma_paperhands::math::tax_for_excess`), on the hook's own constants
/// so the number this program moves is the number the hook expects to see
/// prepaid. Rounding down would let a one-unit excess pay zero.
pub fn tax_for_excess(excess: u64) -> Result<u64> {
    use sigma_paperhands::constants::{BPS, TAX_BPS};
    let num = (excess as u128)
        .checked_mul(TAX_BPS as u128)
        .ok_or(MarketingError::MathOverflow)?;
    let ceil = num
        .checked_add(BPS as u128 - 1)
        .ok_or(MarketingError::MathOverflow)?
        / (BPS as u128);
    u64::try_from(ceil).map_err(|_| MarketingError::MathOverflow.into())
}

/* ── The campaign clock, pure so the timeline can be pinned on the host ───
 *
 * Three gates, all measured from `Allocation.claim_end`. `saturating_add` so
 * a `claim_end` near i64::MAX cannot wrap the grace into the past and open a
 * sweep early.
 */

/// A snapshot may be published strictly before the window closes: after it
/// the threshold verdict is final.
pub fn snapshot_open(now: i64, claim_end: i64) -> bool {
    now < claim_end
}

/// Claims stay payable through the window AND the grace that follows it.
pub fn claims_open(now: i64, claim_end: i64) -> bool {
    now < claim_end.saturating_add(CLAIM_GRACE_SECONDS)
}

/// The vault may return to the founder at `claim_end` when the threshold was
/// never met (no claim was ever possible), or at the end of the grace when it
/// was (every claimant has had a week).
pub fn sweep_allowed(now: i64, claim_end: i64, threshold_met: bool) -> bool {
    (now >= claim_end && !threshold_met) || now >= claim_end.saturating_add(CLAIM_GRACE_SECONDS)
}

/* ── Unit tests: product values, not restated formulas ──────────────────────
 *
 * Each expected figure below is the NUMBER the product promises (20% of a
 * billion-token supply, 33% of a 50-token excess), never the implementation's
 * own expression re-evaluated — a test that computes `reserved * bps / 10_000`
 * on both sides agrees with itself whatever the constants become.
 */
#[cfg(test)]
mod tests {
    use super::*;

    /// 1e9 tokens at 6 decimals, the launchpad's fixed curve supply in base units.
    const SUPPLY: u64 = 1_000_000_000_000_000;

    #[test]
    fn twenty_percent_of_the_supply_is_two_e14() {
        assert_eq!(mul_div(SUPPLY, 2_000, 10_000).unwrap(), 200_000_000_000_000);
        assert_eq!(mul_div(SUPPLY, 500, 10_000).unwrap(), 50_000_000_000_000, "5%");
        assert_eq!(mul_div(SUPPLY, 1, 10_000).unwrap(), 100_000_000_000, "1 bp");
    }

    #[test]
    fn mul_div_floors_and_refuses_bad_inputs() {
        assert_eq!(mul_div(7, 1, 2).unwrap(), 3, "3.5 floors to 3");
        assert_eq!(mul_div(0, u64::MAX, 1).unwrap(), 0);
        assert_eq!(mul_div(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX, "u128 holds the product");
        assert_eq!(mul_div(1, 1, 0).unwrap_err(), MarketingError::MathOverflow.into());
        assert_eq!(
            mul_div(u64::MAX, 2, 1).unwrap_err(),
            MarketingError::MathOverflow.into(),
            "a result past u64 is an error, not a truncation"
        );
    }

    #[test]
    fn a_five_percent_cap_binds_a_fifty_percent_share() {
        let reserved = 200_000_000_000_000; // 20% of SUPPLY
        // Half the points → half the pool, but the 5% cap is 1e13.
        assert_eq!(entitlement(reserved, 500, 1_000, 500).unwrap(), 10_000_000_000_000);
        // A 1% share is under the cap and passes through untouched.
        assert_eq!(entitlement(reserved, 10, 1_000, 500).unwrap(), 2_000_000_000_000);
        // Exactly at the cap: share == cap.
        assert_eq!(entitlement(reserved, 50, 1_000, 500).unwrap(), 10_000_000_000_000);
        // A 100% cap never binds.
        assert_eq!(entitlement(reserved, 1_000, 1_000, 10_000).unwrap(), reserved);
    }

    #[test]
    fn points_over_total_are_refused() {
        assert_eq!(
            entitlement(1_000, 1_001, 1_000, 10_000).unwrap_err(),
            MarketingError::InvalidPoints.into()
        );
        assert_eq!(entitlement(1_000, 1_000, 1_000, 10_000).unwrap(), 1_000, "equal is fine");
        assert_eq!(
            entitlement(1_000, 0, 0, 10_000).unwrap_err(),
            MarketingError::MathOverflow.into(),
            "a zero total is a division by zero, caught before it happens"
        );
    }

    /// The solvency argument in one line: every share floors and the shares
    /// of `total_points` sum to at most 1, so the claims can never exceed
    /// `reserved` — which is what lets the whole bucket pay out at once.
    #[test]
    fn entitlements_never_sum_past_reserved() {
        let reserved = 1_000_003; // deliberately awkward
        let points = [1u64, 2, 3, 5, 8, 13, 21, 34, 55, 89];
        let total: u64 = points.iter().sum();
        let sum: u64 = points.iter().map(|&p| entitlement(reserved, p, total, 10_000).unwrap()).sum();
        assert!(sum <= reserved, "{sum} > {reserved}");
    }

    /// The vectors the spec pins (§2.1) and the ones the hook's own tests use,
    /// so the amount this program moves is the amount the hook lets through.
    #[test]
    fn tax_rounds_up_on_the_spec_vectors() {
        assert_eq!(tax_for_excess(1).unwrap(), 1, "a one-unit excess still pays");
        assert_eq!(tax_for_excess(3).unwrap(), 1, "0.99 rounds up to 1");
        assert_eq!(tax_for_excess(50).unwrap(), 17, "the worked row: 16.5 → 17");
        assert_eq!(tax_for_excess(100).unwrap(), 33, "exact when it divides");
        assert_eq!(tax_for_excess(10_000).unwrap(), 3_300);
        assert_eq!(tax_for_excess(0).unwrap(), 0, "nothing owed on nothing");
    }

    /// The campaign timeline in product seconds — a 7-day window and a 7-day
    /// grace — on the second each gate flips. The localnet suite cannot move
    /// its clock, so THIS is where SnapshotClosed, ClaimWindowClosed and both
    /// sweep windows are pinned; the handlers only feed these predicates.
    #[test]
    fn claim_timeline_opens_and_closes_on_the_second() {
        const DAY: i64 = 86_400;
        let launch = 1_700_000_000;
        let claim_end = launch + 7 * DAY;
        let grace_end = claim_end + 7 * DAY;

        // Snapshots: strictly before claim_end.
        assert!(snapshot_open(launch, claim_end));
        assert!(snapshot_open(claim_end - 1, claim_end), "one second before the close: still open");
        assert!(!snapshot_open(claim_end, claim_end), "at claim_end the verdict is final");

        // Claims: through the window and the whole grace.
        assert!(claims_open(claim_end, claim_end), "claims survive the window's close");
        assert!(claims_open(grace_end - 1, claim_end), "one second before the grace ends");
        assert!(!claims_open(grace_end, claim_end), "the grace ends on the second");

        // Sweep, threshold never met: the moment the window closes.
        assert!(!sweep_allowed(claim_end - 1, claim_end, false), "not while claims could still open");
        assert!(sweep_allowed(claim_end, claim_end, false));

        // Sweep, threshold met: only once the grace is over.
        assert!(!sweep_allowed(claim_end, claim_end, true), "claims are open: the vault stays");
        assert!(!sweep_allowed(grace_end - 1, claim_end, true));
        assert!(sweep_allowed(grace_end, claim_end, true));

        // A corrupt claim_end at the top of i64 does not wrap: the grace end
        // saturates at i64::MAX, so claims stay open and the sweep stays
        // closed right up to it rather than flipping into the past.
        assert!(claims_open(i64::MAX - 1, i64::MAX));
        assert!(!sweep_allowed(i64::MAX - 1, i64::MAX, true));
        assert!(!snapshot_open(i64::MAX, i64::MAX));
    }

    /// The hook refuses an outflow whose excess is not prepaid to the unit,
    /// so this program's figure and the hook's must agree on every input —
    /// including the largest, where a u64 excess still yields a u64 tax.
    #[test]
    fn tax_matches_the_hook_to_the_unit() {
        for excess in [1u64, 2, 3, 7, 50, 99, 100, 101, 12_345, 1_000_000_000_000_000, u64::MAX / 4, u64::MAX] {
            assert_eq!(
                tax_for_excess(excess).unwrap(),
                sigma_paperhands::math::tax_for_excess(excess).unwrap(),
                "excess={excess}"
            );
        }
    }
}
