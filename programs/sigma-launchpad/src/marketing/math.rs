//! Allocation arithmetic, ported from `sigma-marketing/src/math.rs` for the
//! bolt-on (docs/fee-split-pivot-2026-10-11.md §6.2). Pure, u128-checked; the
//! share and cap floor so the sum of what every wallet can ever claim is at
//! most `reserved`, never one base unit over, and the tax rounds UP so a
//! stream of tiny excesses cannot pay nothing. Host-tested
//! (`cargo test -p sigma-launchpad --lib`) because the integration suite has
//! no clock control.
//!
//! New here against the port: the per-launch window (`window_in_range`,
//! `claim_end`), the whole-percent slider (`bps_in_range`), the founder's
//! "five wallets per percent" (`threshold_wallets`), and the three-way split
//! of the paper-hands tax (`split_tax`) — O5: team and dev in tokens, the
//! holders' share BURNED.

use anchor_lang::prelude::*;

use crate::constants::{
    BPS_DENOMINATOR, LEG_BPS, MARKETING_CLAIM_GRACE_SECONDS, MARKETING_MAX_BPS,
    MARKETING_MAX_WINDOW_SECONDS, MARKETING_MEMBER_APPROVED, MARKETING_MIN_BPS,
    MARKETING_MIN_WINDOW_SECONDS, MARKETING_WALLETS_PER_PERCENT, PAPER_HANDS_TAX_BPS, TOTAL_SUPPLY,
};
use crate::errors::LaunchpadError;

/// `a × b / denom`, floored. The intermediate product lives in u128 so two
/// u64 inputs can never overflow it; only the final narrowing can fail.
pub fn mul_div(a: u64, b: u64, denom: u64) -> Result<u64> {
    require!(denom >= 1, LaunchpadError::MathOverflow);
    let v = (a as u128)
        .checked_mul(b as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(denom as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(v).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// A wallet's whole entitlement: its pro-rata share of `reserved`, capped at
/// `cap_bps` of `reserved`. `points > total_points` is a snapshot that cannot
/// exist, so it is refused rather than paid over 100%.
pub fn entitlement(reserved: u64, points: u64, total_points: u64, cap_bps: u16) -> Result<u64> {
    require!(points <= total_points, LaunchpadError::MarketingInvalidPoints);
    let share = mul_div(reserved, points, total_points)?;
    let cap = mul_div(reserved, cap_bps as u64, BPS_DENOMINATOR)?;
    Ok(share.min(cap))
}

/// 33% of the excess, rounded up — the same expression the composite hook
/// uses on its own `TAX_BPS` (sigma-gold, ported from sigma-paperhands), so
/// the number this program moves is the number the hook expects to see
/// prepaid. Rounding down would let a one-unit excess pay zero.
pub fn tax_for_excess(excess: u64) -> Result<u64> {
    let num = (excess as u128)
        .checked_mul(PAPER_HANDS_TAX_BPS as u128)
        .ok_or(LaunchpadError::MathOverflow)?;
    let ceil = num
        .checked_add(BPS_DENOMINATOR as u128 - 1)
        .ok_or(LaunchpadError::MathOverflow)?
        / (BPS_DENOMINATOR as u128);
    u64::try_from(ceil).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// The three-way split of a tax by the launch's `LaunchSplit`, the SAME ratio
/// rule the creator leg uses on every venue (T1): `team = tax × team_bps /
/// LEG_BPS`, `holders = tax × holders_bps / LEG_BPS`, both floored, `dev` the
/// remainder (dust to the dev). Returns `(team, holders, dev)`. A split whose
/// shares exceed the leg cannot exist (`SplitSumMismatch` at creation); it is
/// refused here as an overflow rather than paying a negative dev.
pub fn split_tax(tax: u64, team_bps: u16, holders_bps: u16) -> Result<(u64, u64, u64)> {
    let team = mul_div(tax, team_bps as u64, LEG_BPS as u64)?;
    let holders = mul_div(tax, holders_bps as u64, LEG_BPS as u64)?;
    let dev = tax
        .checked_sub(team)
        .and_then(|d| d.checked_sub(holders))
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok((team, holders, dev))
}

/* ── The creation-time figures ──────────────────────────────────────────── */

/// The slider: whole percents of supply, 1%–20%, expressed in bps — so
/// 100..=2000 AND a multiple of 100. (`marketing_bps == 0` means "no
/// allocation" and never reaches this; the create checks that first.)
pub fn bps_in_range(bps: u16) -> bool {
    (MARKETING_MIN_BPS..=MARKETING_MAX_BPS).contains(&bps) && bps % 100 == 0
}

/// The creator-chosen airdrop window: 24 hours to 21 days, inclusive.
pub fn window_in_range(window_seconds: u32) -> bool {
    (MARKETING_MIN_WINDOW_SECONDS..=MARKETING_MAX_WINDOW_SECONDS).contains(&window_seconds)
}

/// "Five wallets per percent" (founder, P3): 1% → 5, 3% → 15, 10% → 50,
/// 20% → 100. Whole percents only, so the division is exact.
pub fn threshold_wallets(bps: u16) -> u16 {
    (bps / 100) * MARKETING_WALLETS_PER_PERCENT
}

/// The bucket the create mints into the vault: TOTAL_SUPPLY × bps / 10_000.
pub fn reserved_for(bps: u16) -> Result<u64> {
    mul_div(TOTAL_SUPPLY, bps as u64, BPS_DENOMINATOR)
}

/// `launch_at + window`, refusing the wrap a corrupt clock could produce.
pub fn claim_end(now: i64, window_seconds: u32) -> Result<i64> {
    now.checked_add(window_seconds as i64)
        .ok_or(LaunchpadError::MathOverflow.into())
}

/// The gate's `approved_count` after one member write moves a wallet from
/// `prior` to `next` (2026-10-17): +1 into APPROVED, −1 out of it, unchanged
/// otherwise — so the count is exact across every transition, including a
/// rewrite of the same status. A count that would wrap is an invariant break
/// (`MathOverflow`), never a silent zero.
pub fn approved_count_after(count: u32, prior: u8, next: u8) -> Result<u32> {
    let was = prior == MARKETING_MEMBER_APPROVED;
    let is = next == MARKETING_MEMBER_APPROVED;
    match (was, is) {
        (false, true) => count.checked_add(1),
        (true, false) => count.checked_sub(1),
        _ => Some(count),
    }
    .ok_or(LaunchpadError::MathOverflow.into())
}

/* ── The campaign clock, pure so the timeline can be pinned on the host ───
 *
 * Three gates, all measured from `MarketingAllocation.claim_end`.
 * `saturating_add` so a `claim_end` near i64::MAX cannot wrap the grace into
 * the past and open a settle early.
 */

/// A snapshot may be published strictly before the window closes: after it
/// the threshold verdict is final.
pub fn snapshot_open(now: i64, claim_end: i64) -> bool {
    now < claim_end
}

/// Claims stay payable through the window AND the grace that follows it.
pub fn claims_open(now: i64, claim_end: i64) -> bool {
    now < claim_end.saturating_add(MARKETING_CLAIM_GRACE_SECONDS)
}

/// The vault may be burned at `claim_end` when the threshold was never met
/// (no claim was ever possible — P5's "burns instantly"), or at the end of
/// the grace when it was (every claimant has had a week; the remainder burns
/// too — O11). The renamed `sweep_allowed`.
pub fn settle_allowed(now: i64, claim_end: i64, threshold_met: bool) -> bool {
    (now >= claim_end && !threshold_met)
        || now >= claim_end.saturating_add(MARKETING_CLAIM_GRACE_SECONDS)
}

/// A REPLACEMENT snapshot may not shrink `total_points`. Version 0 has nothing
/// to compare against, so the first publish always passes here.
///
/// `total_points` is the DENOMINATOR in `entitlement`, and it is not verifiable
/// on chain — nothing can count a merkle tree's leaves — so it arrives as an
/// assertion by the snapshot authority. Publishing a SMALLER one enlarges every
/// surviving leaf's share, which re-cuts a pie wallets have already claimed
/// against. That is the one move here that moves money, and this closes it.
///
/// ⚠️ `participant_count` IS DELIBERATELY NOT GATED, and the reason is worth
/// keeping: it feeds exactly one line, `threshold_met |= count >= threshold`,
/// and that `|=` LATCHES. It is never read by `claim_marketing`,
/// `settle_marketing` or `entitlement`. So a thinner later count cannot turn
/// claims off and cannot move a single payout — the latch already closes the
/// only harm. Gating it would delete a tested capability (an authority
/// correcting a board downward) and buy nothing.
///
/// MONOTONIC, NOT FROZEN: a board legitimately grows as marketers join, and
/// `claim_marketing` pays the delta when a re-snapshot raises a share. Equal
/// passes too — republishing the same total under a corrected root is a real
/// operation.
///
/// ⚠️ THIS DOES NOT MAKE A FIRST SNAPSHOT HONEST. What bounds a dishonest
/// first publish is elsewhere: `entitlement` refuses `points > total_points`,
/// every wallet is capped at `cap_bps` of `reserved`, and the claim re-checks
/// the book and the vault — so no snapshot can pull more than `reserved` out.
/// What none of it bounds is WHO receives it; that is key custody, the cap,
/// and publishing the leaf set.
pub fn snapshot_monotonic(version: u32, total_points: u64, prior_total_points: u64) -> bool {
    version == 0 || total_points >= prior_total_points
}

/* ── Unit tests: product values, not restated formulas ──────────────────────
 *
 * Each expected figure below is the NUMBER the product promises (20% of a
 * billion-token supply, 33% of a 50-token excess, five wallets per percent),
 * never the implementation's own expression re-evaluated — a test that
 * computes `reserved * bps / 10_000` on both sides agrees with itself whatever
 * the constants become.
 */
#[cfg(test)]
mod tests {
    use super::*;

    /// 1e9 tokens at 6 decimals, the launchpad's fixed curve supply in base units.
    const SUPPLY: u64 = 1_000_000_000_000_000;
    const DAY: i64 = 86_400;

    #[test]
    fn twenty_percent_of_the_supply_is_two_e14() {
        assert_eq!(mul_div(SUPPLY, 2_000, 10_000).unwrap(), 200_000_000_000_000);
        assert_eq!(mul_div(SUPPLY, 500, 10_000).unwrap(), 50_000_000_000_000, "5%");
        assert_eq!(mul_div(SUPPLY, 1, 10_000).unwrap(), 100_000_000_000, "1 bp");
    }

    /// The figure the create mints: the deliverable's `2000 → 2e14`, and the
    /// slider's other end.
    #[test]
    fn reserved_for_the_slider_ends() {
        assert_eq!(TOTAL_SUPPLY, SUPPLY, "the constant this reads is the billion at 6 decimals");
        assert_eq!(reserved_for(2_000).unwrap(), 200_000_000_000_000, "20% → 2e14");
        assert_eq!(reserved_for(100).unwrap(), 10_000_000_000_000, "1% → 1e13 = 10 M tokens");
        assert_eq!(reserved_for(1_000).unwrap(), 100_000_000_000_000, "10%");
    }

    #[test]
    fn mul_div_floors_and_refuses_bad_inputs() {
        assert_eq!(mul_div(7, 1, 2).unwrap(), 3, "3.5 floors to 3");
        assert_eq!(mul_div(0, u64::MAX, 1).unwrap(), 0);
        assert_eq!(mul_div(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX, "u128 holds the product");
        assert_eq!(mul_div(1, 1, 0).unwrap_err(), LaunchpadError::MathOverflow.into());
        assert_eq!(
            mul_div(u64::MAX, 2, 1).unwrap_err(),
            LaunchpadError::MathOverflow.into(),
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
            LaunchpadError::MarketingInvalidPoints.into()
        );
        assert_eq!(entitlement(1_000, 1_000, 1_000, 10_000).unwrap(), 1_000, "equal is fine");
        assert_eq!(
            entitlement(1_000, 0, 0, 10_000).unwrap_err(),
            LaunchpadError::MathOverflow.into(),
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

    /// The hook refuses an outflow whose excess is not prepaid to the unit,
    /// so this figure must be the exact ceiling of 33% on every input —
    /// including the largest, where a u64 excess still yields a u64 tax. The
    /// port compared against `sigma_paperhands::math::tax_for_excess`; that
    /// crate is no longer a dependency, so the ceiling is pinned algebraically:
    /// `tax × 10_000 ≥ excess × 3_300 > (tax − 1) × 10_000`.
    #[test]
    fn tax_is_the_exact_ceiling_to_the_unit() {
        for excess in [1u64, 2, 3, 7, 50, 99, 100, 101, 12_345, 1_000_000_000_000_000, u64::MAX / 4, u64::MAX] {
            let tax = tax_for_excess(excess).unwrap() as u128;
            let num = excess as u128 * 3_300;
            assert!(tax * 10_000 >= num, "excess={excess}: under");
            assert!((tax - 1) * 10_000 < num, "excess={excess}: over by a unit");
        }
    }

    /* ── The three-way tax split (O5) ────────────────────────────────────── */

    /// The deliverable's vector: a 10/20/20 split pays the team 20% of the
    /// tax, burns 40% for the holders and gives the dev the rest — with the
    /// flooring dust landing on the dev, as on every venue (T1).
    #[test]
    fn a_ten_twenty_twenty_split_divides_the_tax_twenty_forty_forty() {
        assert_eq!(split_tax(1_000, 10, 20).unwrap(), (200, 400, 400));
        assert_eq!(split_tax(17, 10, 20).unwrap(), (3, 6, 8), "the worked row's 17: 3.4→3, 6.8→6, dust to the dev");
        assert_eq!(split_tax(1, 10, 20).unwrap(), (0, 0, 1), "one unit: all dev");
        // The three always sum to the tax.
        for tax in 0u64..5_000 {
            let (t, h, d) = split_tax(tax, 10, 20).unwrap();
            assert_eq!(t + h + d, tax, "tax {tax}");
        }
    }

    #[test]
    fn degenerate_splits_route_everything_to_one_leg() {
        assert_eq!(split_tax(1_000, 0, 0).unwrap(), (0, 0, 1_000), "dev takes all");
        assert_eq!(split_tax(1_000, 50, 0).unwrap(), (1_000, 0, 0), "team takes all");
        assert_eq!(split_tax(1_000, 0, 50).unwrap(), (0, 1_000, 0), "holders burn all");
        assert_eq!(split_tax(0, 10, 20).unwrap(), (0, 0, 0));
    }

    #[test]
    fn a_split_past_the_leg_is_refused_not_paid_negative() {
        assert_eq!(split_tax(1_000, 40, 20).unwrap_err(), LaunchpadError::MathOverflow.into());
    }

    /* ── The creation-time figures ───────────────────────────────────────── */

    /// P3 verbatim: 1% → 5, 3% → 15, 10% → 50, 20% → 100.
    #[test]
    fn five_wallets_per_percent() {
        assert_eq!(threshold_wallets(100), 5);
        assert_eq!(threshold_wallets(300), 15);
        assert_eq!(threshold_wallets(1_000), 50);
        assert_eq!(threshold_wallets(2_000), 100);
    }

    #[test]
    fn the_slider_is_whole_percents_one_to_twenty() {
        assert!(bps_in_range(100), "1%");
        assert!(bps_in_range(2_000), "20%");
        assert!(bps_in_range(700));
        assert!(!bps_in_range(0), "0 is 'no allocation', not a slider value");
        assert!(!bps_in_range(99));
        assert!(!bps_in_range(150), "a half percent is not a stop on the slider");
        assert!(!bps_in_range(2_100), "21%");
        assert!(!bps_in_range(1_999));
    }

    /// P4: 24 hours to 21 days, both ends inclusive, one second outside each
    /// end refused.
    #[test]
    fn the_window_is_one_to_twenty_one_days_inclusive() {
        assert!(window_in_range(86_400), "24 h");
        assert!(window_in_range(1_814_400), "21 d");
        assert!(window_in_range(7 * 86_400), "the default");
        assert!(!window_in_range(86_399));
        assert!(!window_in_range(1_814_401));
        assert!(!window_in_range(0));
    }

    #[test]
    fn claim_end_adds_the_window_and_refuses_a_wrap() {
        assert_eq!(claim_end(1_700_000_000, 7 * 86_400).unwrap(), 1_700_604_800);
        assert_eq!(claim_end(i64::MAX, 1).unwrap_err(), LaunchpadError::MathOverflow.into());
    }

    /* ── The campaign clock ──────────────────────────────────────────────── */

    /// The campaign timeline in product seconds — a 7-day window and a 7-day
    /// grace — on the second each gate flips. The localnet suite cannot move
    /// its clock, so THIS is where SnapshotClosed, ClaimsClosed and both
    /// settle windows are pinned; the handlers only feed these predicates.
    #[test]
    fn claim_timeline_opens_and_closes_on_the_second() {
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

        // Settle (burn), threshold never met: the moment the window closes.
        assert!(!settle_allowed(claim_end - 1, claim_end, false), "not while claims could still open");
        assert!(settle_allowed(claim_end, claim_end, false));

        // Settle (burn), threshold met: only once the grace is over.
        assert!(!settle_allowed(claim_end, claim_end, true), "claims are open: the vault stays");
        assert!(!settle_allowed(grace_end - 1, claim_end, true));
        assert!(settle_allowed(grace_end, claim_end, true));

        // A corrupt claim_end at the top of i64 does not wrap: the grace end
        // saturates at i64::MAX, so claims stay open and the settle stays
        // closed right up to it rather than flipping into the past.
        assert!(claims_open(i64::MAX - 1, i64::MAX));
        assert!(!settle_allowed(i64::MAX - 1, i64::MAX, true));
        assert!(!snapshot_open(i64::MAX, i64::MAX));
    }

    /// The window is per-launch now: the same gates hold at the slider's
    /// ends, 24 h and 21 d, with the fixed 7-day grace behind each.
    #[test]
    fn the_timeline_holds_at_both_window_ends() {
        let launch = 1_700_000_000;
        for window in [86_400i64, 21 * DAY] {
            let end = launch + window;
            assert!(snapshot_open(end - 1, end));
            assert!(!snapshot_open(end, end));
            assert!(settle_allowed(end, end, false), "window {window}: unmet burns at the close");
            assert!(!settle_allowed(end + 7 * DAY - 1, end, true));
            assert!(settle_allowed(end + 7 * DAY, end, true), "window {window}: met burns after the grace");
        }
    }

    /* ── Snapshot monotonicity ───────────────────────────────────────────── */

    /// The move this closes: republish with a SMALLER denominator so every
    /// surviving leaf's share grows and a settled pie is re-cut.
    #[test]
    fn a_replacement_snapshot_cannot_shrink_total_points() {
        assert!(!snapshot_monotonic(1, 9_999, 10_000), "one point smaller must be refused");
        assert!(!snapshot_monotonic(1, 1, 10_000), "and far smaller");
        assert!(
            !snapshot_monotonic(7, 10_000, 10_001),
            "the version number does not matter, only that it is a replacement"
        );
    }

    #[test]
    fn a_larger_replacement_snapshot_is_accepted() {
        assert!(snapshot_monotonic(1, 10_001, 10_000), "one point larger");
        assert!(snapshot_monotonic(1, u64::MAX, 10_000), "and far larger");
    }

    /// Equal passes: republishing the same total under a corrected root is a
    /// real operation and must not be refused.
    #[test]
    fn republishing_an_identical_total_is_allowed() {
        assert!(snapshot_monotonic(1, 10_000, 10_000));
        assert!(snapshot_monotonic(42, u64::MAX, u64::MAX), "at the limit");
    }

    /// ⚠️ THE FIRST SNAPSHOT IS NOT GATED BY THIS, said out loud so nobody
    /// reads monotonicity as making the first publish honest. On version 0 the
    /// stored total is the account's zero-initialised default, so comparing
    /// against it would be meaningless.
    #[test]
    fn version_zero_is_never_gated_whatever_it_claims() {
        assert!(snapshot_monotonic(0, 1, 0), "the ordinary first publish");
        assert!(
            snapshot_monotonic(0, 1, u64::MAX),
            "version 0 ignores the stored value entirely"
        );
    }

    /// ⚠️ participant_count IS NOT GATED, BY DECISION, and this test pins the
    /// reason so a future reader does not "complete" the check and silently
    /// delete a tested capability. The count feeds only
    /// `threshold_met |= count >= threshold`, which LATCHES, and is never read
    /// by claim, settle or entitlement — so a thinner later count cannot turn
    /// claims off or move a payout. The predicate therefore takes no count
    /// argument at all: there is nothing for a caller to get wrong.
    #[test]
    fn the_predicate_does_not_consider_participant_count() {
        assert!(snapshot_monotonic(1, 10_000, 10_000));
        assert!(snapshot_monotonic(9, 10_000, 9_999), "a grown total still passes");
    }
}
