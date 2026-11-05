//! The paper-hands rule's arithmetic — ported, with its tests, from the
//! retired `programs/sigma-paperhands/src/math.rs` (fee-split pivot §6.3).
//! Pure so the host tests can pin it. `now` is an argument everywhere because
//! the integration suite has no clock control: whether a window has lapsed is
//! whatever the validator says at confirm time, so the rules are proven here
//! and the handlers only feed them.
//!
//! Three things changed in the port, none of them a number: the period is
//! measured from the ROW's `first_claim_at` (O11 — the wallet's first claim)
//! rather than from the allocation's `launch_at`; the errors are `GoldError`'s
//! appended variants (`PaperHandsTaxDue`, `BadAmount`, and the existing
//! `MathOverflow`); and the row carries `first_claim_at`.

use anchor_lang::prelude::*;

use crate::constants::{BPS, FREE_BPS, TAX_BPS, TAX_PERIOD_SECONDS, WINDOW_SECONDS};
use crate::errors::GoldError;
use crate::state::PaperHandsRow;

/// The period is over at `first_claim_at + 7 d` inclusive: a sell in that
/// very second is free. Saturating so a corrupt `first_claim_at` near
/// i64::MAX cannot wrap the end into the past.
pub fn period_over(first_claim_at: i64, now: i64) -> bool {
    now >= first_claim_at.saturating_add(TAX_PERIOD_SECONDS)
}

/// A window that was never opened counts as expired, so the first outflow
/// after enrollment starts from a clean slate.
pub fn window_expired(last_outflow_at: i64, now: i64) -> bool {
    last_outflow_at == 0 || now.saturating_sub(last_outflow_at) >= WINDOW_SECONDS
}

/// 20% of the claimed amount, floored: the wallet never gets a fraction of a
/// base unit more than its share.
pub fn free_amount(claimed: u64) -> u64 {
    // u64 × 2_000 fits u128; dividing by 10_000 brings it back under claimed.
    ((claimed as u128) * (FREE_BPS as u128) / (BPS as u128)) as u64
}

/// What this outflow would push past the free amount, given what already
/// left in the window. Zero while the window's total stays inside `free`.
pub fn needed_excess(window_outflow: u64, amount: u64, free: u64) -> Result<u64> {
    let new_out = window_outflow.checked_add(amount).ok_or(GoldError::MathOverflow)?;
    Ok(new_out.saturating_sub(free))
}

/// 33% of the excess, rounded UP: rounding down would let a stream of
/// tiny excesses pay nothing.
pub fn tax_for_excess(excess: u64) -> Result<u64> {
    let num = (excess as u128) * (TAX_BPS as u128);
    let ceil = (num + (BPS as u128) - 1) / (BPS as u128);
    u64::try_from(ceil).map_err(|_| GoldError::MathOverflow.into())
}

/// Drop the window's tallies when it has lapsed. The clock itself is written
/// by the caller, because a grant and an outflow anchor it the same way.
fn reset_if_expired(row: &mut PaperHandsRow, now: i64) {
    if window_expired(row.last_outflow_at, now) {
        row.window_outflow = 0;
        row.prepaid_excess = 0;
    }
}

/// The hook's decision for one outflow of `amount` from a claimant. `free`
/// is passed in rather than derived so a claim that grew mid-window widens
/// the allowance from the caller's fresh `claimed`.
pub fn apply_outflow(row: &mut PaperHandsRow, amount: u64, now: i64, free: u64) -> Result<()> {
    reset_if_expired(row, now);
    let new_out = row.window_outflow.checked_add(amount).ok_or(GoldError::MathOverflow)?;
    let needed = new_out.saturating_sub(free);
    require!(needed <= row.prepaid_excess, GoldError::PaperHandsTaxDue);
    row.window_outflow = new_out;
    row.last_outflow_at = now;
    Ok(())
}

/// Buy allowance for `excess` plus the `tax` on it. The tax itself leaves
/// the wallet through the hook next, so it is part of what is prepaid; the
/// grant opens or re-anchors the window so that transfer lands inside it.
pub fn apply_grant(row: &mut PaperHandsRow, excess: u64, tax: u64, now: i64) -> Result<()> {
    require!(excess > 0, GoldError::BadAmount);
    reset_if_expired(row, now);
    let bought = excess.checked_add(tax).ok_or(GoldError::MathOverflow)?;
    row.prepaid_excess = row.prepaid_excess.checked_add(bought).ok_or(GoldError::MathOverflow)?;
    row.last_outflow_at = now;
    Ok(())
}

/// The hook's paper-hands decision for one transfer OUT of a wallet that has
/// a row (`execute` returns before this when the source owner has none —
/// the curve vault, a pool, anyone who never claimed). Returns whether the
/// row changed and must be stored. In order, exactly as `execute` ran it
/// before t35u:
///
/// 1. the wallet's 7-day period is over → pass, row untouched;
/// 2. a self-move (same owner) into an account carrying ImmutableOwner →
///    pass (`dst_immutable_owner` is asked only when the owners match);
/// 3. the row must be writable (a read-only pass could only come from a list
///    this program did not write) → else `BadRow`;
/// 4. measure: 20 % of `claimed` per 24 h window free, beyond that only
///    what was prepaid (33 % tax) → else `PaperHandsTaxDue`.
///
/// The DESTINATION's identity never matters beyond step 2: a move to a
/// fresh wallet, an exchange, a pool or a friend is the same outflow.
pub fn on_outflow(
    row: &mut PaperHandsRow,
    src_owner: &Pubkey,
    dst_owner: &Pubkey,
    dst_immutable_owner: impl FnOnce() -> Result<bool>,
    row_writable: bool,
    amount: u64,
    now: i64,
) -> Result<bool> {
    if period_over(row.first_claim_at, now) {
        // The row is left as is: a stale window is harmless once nothing
        // reads it again.
        return Ok(false);
    }
    // A claimant moving between its own accounts is not an outflow — but
    // only when the destination can never change hands. Token-2022 refuses
    // SetAuthority(AccountOwner) solely for accounts carrying ImmutableOwner
    // (ATAs always do); a plain account without it could be handed to a
    // fresh key with no transfer and no hook, so a self-move into one is a
    // handover in two steps and is measured like any other outflow.
    if src_owner == dst_owner && dst_immutable_owner()? {
        return Ok(false);
    }
    require!(row_writable, GoldError::BadRow);
    let free = free_amount(row.claimed);
    apply_outflow(row, amount, now, free)?;
    Ok(true)
}

/* ── Unit tests: the product's numbers, not the formulas re-evaluated ──────
 *
 * Every expected figure is what the spec promises in tokens and seconds
 * (200 free of a 1,000 claim, 17 tax on 50 over, a reset at hour 24 and not
 * at 23:59), never `claimed * FREE_BPS / BPS` computed on both sides. The
 * suite is sigma-paperhands' own, test for test; `period_end_is_inclusive`
 * now reads from the row's first claim.
 */
#[cfg(test)]
mod tests {
    use super::*;

    const H: i64 = 3_600;
    const T0: i64 = 1_700_000_000;

    fn row(claimed: u64) -> PaperHandsRow {
        PaperHandsRow {
            mint: Pubkey::new_unique(),
            wallet: Pubkey::new_unique(),
            claimed,
            first_claim_at: T0,
            last_outflow_at: 0,
            window_outflow: 0,
            prepaid_excess: 0,
            bump: 255,
        }
    }

    fn out(r: &mut PaperHandsRow, amount: u64, at: i64) -> bool {
        apply_outflow(r, amount, at, free_amount(r.claimed)).is_ok()
    }

    fn is_tax_due(r: &mut PaperHandsRow, amount: u64, at: i64) -> bool {
        matches!(
            apply_outflow(r, amount, at, free_amount(r.claimed)),
            Err(e) if e == GoldError::PaperHandsTaxDue.into()
        )
    }

    #[test]
    fn free_amount_is_a_fifth_floored() {
        assert_eq!(free_amount(1_000), 200);
        assert_eq!(free_amount(1_000_000_000_000_000), 200_000_000_000_000);
        assert_eq!(free_amount(7), 1, "1.4 floors to 1");
        assert_eq!(free_amount(4), 0, "0.8 floors to 0: a four-unit claim has no free move");
        assert_eq!(free_amount(u64::MAX), u64::MAX / 5, "no overflow at the top of u64");
    }

    #[test]
    fn exactly_20pct_passes_and_one_more_is_refused() {
        let mut r = row(1_000);
        assert!(out(&mut r, 200, T0), "200 of a 1,000 claim is the free 20%");
        assert_eq!(r.window_outflow, 200);
        assert_eq!(r.last_outflow_at, T0);
        assert!(is_tax_due(&mut r, 1, T0 + 1), "the 201st unit in the window is excess");
        assert_eq!(r.window_outflow, 200, "a refused outflow writes nothing");
        assert_eq!(r.last_outflow_at, T0, "a refused outflow does not touch the clock");

        let mut fresh = row(1_000);
        assert!(is_tax_due(&mut fresh, 201, T0), "201 in one go is refused the same way");
    }

    #[test]
    fn needed_excess_is_zero_inside_the_free_amount() {
        assert_eq!(needed_excess(0, 150, 200).unwrap(), 0);
        assert_eq!(needed_excess(150, 50, 200).unwrap(), 0);
        assert_eq!(needed_excess(150, 100, 200).unwrap(), 50);
        assert_eq!(needed_excess(0, 201, 200).unwrap(), 1);
        assert!(needed_excess(u64::MAX, 1, 0).is_err(), "u64 overflow is an error, not a wrap");
    }

    #[test]
    fn tax_rounds_up() {
        assert_eq!(tax_for_excess(1).unwrap(), 1, "a one-unit excess still pays one unit");
        assert_eq!(tax_for_excess(100).unwrap(), 33);
        assert_eq!(tax_for_excess(3).unwrap(), 1, "0.99 rounds up to 1");
        assert_eq!(tax_for_excess(50).unwrap(), 17, "16.5 rounds up to 17 — the worked row");
        assert_eq!(tax_for_excess(0).unwrap(), 0);
        assert_eq!(tax_for_excess(10_000).unwrap(), 3_300, "an exact multiple does not round up");
        assert!(tax_for_excess(u64::MAX).is_ok(), "u64::MAX × 0.33 still fits u64");
    }

    /// The spec's worked check, the arithmetic the client mirrors.
    #[test]
    fn worked_row_1000_claimed_150_then_100_then_grant_17_then_the_100() {
        let mut r = row(1_000);
        assert!(out(&mut r, 150, T0), "150 ≤ 200 free");
        assert_eq!(r.window_outflow, 150);

        assert!(is_tax_due(&mut r, 100, T0 + H), "needed 50, prepaid 0");

        // The client's quote: excess = outflow + amount − free − prepaid.
        let excess = (r.window_outflow + 100).saturating_sub(free_amount(r.claimed) + r.prepaid_excess);
        assert_eq!(excess, 50);
        let tax = tax_for_excess(excess).unwrap();
        assert_eq!(tax, 17);

        apply_grant(&mut r, excess, tax, T0 + H).unwrap();
        assert_eq!(r.prepaid_excess, 67, "the grant covers the excess and the tax that follows");
        assert_eq!(r.last_outflow_at, T0 + H, "the grant re-anchors the clock");

        assert!(out(&mut r, 17, T0 + H), "the tax transfer passes the hook");
        assert_eq!(r.window_outflow, 167, "needed 0 so far");

        assert!(out(&mut r, 100, T0 + H + 1), "the sell passes");
        assert_eq!(r.window_outflow, 267, "needed 67 ≤ prepaid 67");

        assert!(is_tax_due(&mut r, 1, T0 + H + 2), "the allowance is spent to the unit");

        // 24 quiet hours later the window resets and the free 200 is back.
        let later = T0 + H + 1 + 24 * H;
        assert!(out(&mut r, 200, later));
        assert_eq!(r.window_outflow, 200);
        assert_eq!(r.prepaid_excess, 0, "unused allowance does not carry into the next window");
    }

    #[test]
    fn grant_then_tax_then_sell_from_a_fresh_window() {
        let mut r = row(1_000);
        // Selling 300 at once from a clean window: excess 100, tax 33.
        assert!(is_tax_due(&mut r, 300, T0));
        apply_grant(&mut r, 100, 33, T0).unwrap();
        assert_eq!(r.prepaid_excess, 133);
        assert_eq!(r.last_outflow_at, T0, "a grant opens the window");
        assert!(out(&mut r, 33, T0), "tax out: outflow 33, needed 0");
        assert!(out(&mut r, 300, T0), "sell: outflow 333, needed 133 ≤ 133");
        assert_eq!(r.window_outflow, 333);
        assert!(is_tax_due(&mut r, 1, T0), "nothing left over");
    }

    #[test]
    fn grant_refuses_zero_excess_and_overflow() {
        let mut r = row(1_000);
        assert!(matches!(
            apply_grant(&mut r, 0, 0, T0),
            Err(e) if e == GoldError::BadAmount.into()
        ));
        r.prepaid_excess = u64::MAX - 1;
        r.last_outflow_at = T0;
        assert!(matches!(
            apply_grant(&mut r, 1, 1, T0),
            Err(e) if e == GoldError::MathOverflow.into()
        ));
    }

    #[test]
    fn window_resets_at_24h_and_not_at_23h59m() {
        assert!(window_expired(0, T0), "no window yet counts as expired");
        assert!(!window_expired(T0, T0 + 24 * H - 60), "23 h 59 m: still live");
        assert!(!window_expired(T0, T0 + 24 * H - 1), "one second short: still live");
        assert!(window_expired(T0, T0 + 24 * H), "24 h exactly: expired");
        assert!(window_expired(T0, T0 + 30 * H));

        let mut r = row(1_000);
        assert!(out(&mut r, 200, T0));
        assert!(is_tax_due(&mut r, 1, T0 + 24 * H - 60), "the window is still live at 23:59");
        assert!(out(&mut r, 200, T0 + 24 * H), "at hour 24 the window has reset and 200 is free again");
        assert_eq!(r.window_outflow, 200, "the old 200 was dropped, not summed");
        assert_eq!(r.last_outflow_at, T0 + 24 * H, "the outflow re-anchored the clock");
    }

    #[test]
    fn the_window_runs_from_the_last_outflow_not_the_first() {
        let mut r = row(1_000);
        assert!(out(&mut r, 100, T0));
        assert!(out(&mut r, 100, T0 + 23 * H), "200 total in the window");
        // 24 h after the FIRST outflow but only 1 h after the last: still live.
        assert!(is_tax_due(&mut r, 1, T0 + 24 * H));
        // 24 h after the LAST outflow: reset.
        assert!(out(&mut r, 200, T0 + 47 * H));
    }

    #[test]
    fn period_end_is_inclusive() {
        // O11: the period runs from the wallet's FIRST CLAIM, which is what
        // the row records — not from launch.
        let first_claim = T0;
        let end = first_claim + 7 * 86_400;
        assert!(!period_over(first_claim, first_claim), "the claim second: measured");
        assert!(!period_over(first_claim, end - 1), "one second before: measured");
        assert!(period_over(first_claim, end), "now == first_claim_at + 7 d is free");
        assert!(period_over(first_claim, end + 1));
        assert!(period_over(i64::MAX - 10, i64::MAX), "no wrap near the top");
        assert!(!period_over(first_claim, first_claim - 1), "a clock behind the claim is inside the period");
        // A late claimant is measured for ITS OWN 7 days, whatever the launch date.
        let late = T0 + 30 * 86_400;
        assert!(!period_over(late, late + 6 * 86_400), "day 36 after launch, day 6 after its claim: measured");
        assert!(period_over(late, late + 7 * 86_400));
    }

    #[test]
    fn claimed_growth_raises_the_free_amount_mid_window() {
        let mut r = row(1_000);
        assert!(out(&mut r, 200, T0), "the whole free 200");
        assert!(is_tax_due(&mut r, 1, T0 + H));

        // A second claim (a later snapshot raised the entitlement) re-enrolls
        // with claimed 2,000: free is now 400, and the window's 200 stays.
        r.claimed = 2_000;
        assert!(out(&mut r, 200, T0 + H), "200 more fits under the new 400");
        assert_eq!(r.window_outflow, 400);
        assert!(is_tax_due(&mut r, 1, T0 + H), "and 401 does not");
    }

    #[test]
    fn a_zero_claim_row_has_no_free_move_and_a_grant_still_works() {
        // Cannot be produced by `enroll_allocation` (it refuses
        // claimed_total == 0), but the math must not misbehave if the row
        // were ever in that state.
        let mut r = row(0);
        assert!(is_tax_due(&mut r, 1, T0));
        apply_grant(&mut r, 1, 1, T0).unwrap();
        assert!(out(&mut r, 1, T0), "tax out");
        assert!(out(&mut r, 1, T0), "the unit itself");
        assert!(is_tax_due(&mut r, 1, T0));
    }

    #[test]
    fn outflow_overflow_is_an_error_not_a_wrap() {
        let mut r = row(1_000);
        r.window_outflow = u64::MAX;
        r.last_outflow_at = T0;
        assert!(matches!(
            apply_outflow(&mut r, 1, T0, 200),
            Err(e) if e == GoldError::MathOverflow.into()
        ));
    }
}

/* ── t35u: the claimer → fresh-wallet case, through the hook's own decision ──
 *
 * `on_outflow` is what `execute` runs for a source owner that has a row. The
 * product promise under test: a marketing claimer can move only 20 % of a
 * claim per day for 7 days — to ANY destination, a brand-new wallet of their
 * own included — unless they prepay the 33 % tax on the excess.
 */
#[cfg(test)]
mod claimer_to_fresh_wallet {
    use super::*;

    const H: i64 = 3_600;
    const D: i64 = 86_400;
    const T0: i64 = 1_700_000_000;

    fn claimer(claimed: u64) -> (PaperHandsRow, Pubkey) {
        let wallet = Pubkey::new_unique();
        (
            PaperHandsRow {
                mint: Pubkey::new_unique(),
                wallet,
                claimed,
                first_claim_at: T0,
                last_outflow_at: 0,
                window_outflow: 0,
                prepaid_excess: 0,
                bump: 255,
            },
            wallet,
        )
    }

    /// One transfer from the claimer to `dst` (immutable-owner flag as given).
    fn send(row: &mut PaperHandsRow, src: &Pubkey, dst: &Pubkey, dst_immutable: bool, amount: u64, at: i64) -> Result<bool> {
        on_outflow(row, src, dst, || Ok(dst_immutable), true, amount, at)
    }

    fn tax_due(r: Result<bool>) -> bool {
        matches!(r, Err(e) if e == GoldError::PaperHandsTaxDue.into())
    }

    #[test]
    fn a_fresh_wallet_gets_20pct_a_day_and_not_one_unit_more() {
        let (mut row, me) = claimer(1_000_000);
        let fresh = Pubkey::new_unique(); // never seen, no row, an ATA (immutable)
        assert_eq!(send(&mut row, &me, &fresh, true, 200_000, T0 + H).unwrap(), true);
        assert!(tax_due(send(&mut row, &me, &fresh, true, 1, T0 + 2 * H)), "the 200,001st unit that day is refused");
        // A SECOND fresh wallet is the same outflow: the cap is the claimer's.
        let fresh2 = Pubkey::new_unique();
        assert!(tax_due(send(&mut row, &me, &fresh2, true, 1, T0 + 3 * H)));
        assert_eq!(row.window_outflow, 200_000, "a refused move leaves the tally (the transfer reverts)");
    }

    #[test]
    fn the_cap_holds_every_day_of_the_seven_and_lifts_at_the_end() {
        let (mut row, me) = claimer(1_000_000);
        let fresh = Pubkey::new_unique();
        for day in 0..7 {
            let t = T0 + day * D + H;
            if t >= T0 + 7 * D {
                break;
            }
            assert!(send(&mut row, &me, &fresh, true, 200_000, t).is_ok(), "day {day}: 20% passes");
            assert!(tax_due(send(&mut row, &me, &fresh, true, 1, t + 1)), "day {day}: one more is refused");
        }
        // first_claim_at + 7 d, inclusive: everything left moves freely.
        assert_eq!(send(&mut row, &me, &fresh, true, 1_000_000, T0 + 7 * D).unwrap(), false);
    }

    #[test]
    fn prepaying_33pct_of_the_excess_lets_it_through_to_a_fresh_wallet() {
        let (mut row, me) = claimer(1_000);
        let fresh = Pubkey::new_unique();
        // Wants 300 out today: 200 free, 100 excess, tax ceil(33) = 33.
        let excess = needed_excess(0, 300, free_amount(1_000)).unwrap();
        assert_eq!(excess, 100);
        let tax = tax_for_excess(excess).unwrap();
        assert_eq!(tax, 33);
        apply_grant(&mut row, excess, tax, T0 + H).unwrap();
        // The tax itself leaves the wallet through the hook (it is prepaid too).
        assert!(send(&mut row, &me, &Pubkey::new_unique(), true, tax, T0 + H).is_ok());
        assert!(send(&mut row, &me, &fresh, true, 300, T0 + H).is_ok());
        assert!(tax_due(send(&mut row, &me, &fresh, true, 1, T0 + H)));
    }

    #[test]
    fn a_self_move_is_exempt_only_into_an_immutable_owner_account() {
        let (mut row, me) = claimer(1_000);
        // Own ATA → own ATA: not an outflow.
        assert_eq!(send(&mut row, &me, &me, true, 1_000, T0 + H).unwrap(), false);
        assert_eq!(row.window_outflow, 0);
        // Own plain account (owner can be reassigned with no hook): measured.
        assert!(tax_due(send(&mut row, &me, &me, false, 201, T0 + H)));
        assert!(send(&mut row, &me, &me, false, 200, T0 + H).is_ok());
        assert_eq!(row.window_outflow, 200);
    }

    #[test]
    fn the_immutable_flag_is_only_read_for_a_self_move() {
        let (mut row, me) = claimer(1_000);
        let fresh = Pubkey::new_unique();
        let r = on_outflow(&mut row, &me, &fresh, || panic!("must not read the destination for a non-self move"), true, 10, T0 + H);
        assert!(r.is_ok());
    }

    #[test]
    fn a_read_only_row_is_refused_not_skipped() {
        let (mut row, me) = claimer(1_000);
        let r = on_outflow(&mut row, &me, &Pubkey::new_unique(), || Ok(true), false, 1, T0 + H);
        assert!(matches!(r, Err(e) if e == GoldError::BadRow.into()));
    }
}
