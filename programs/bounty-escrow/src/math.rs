//! Pure arithmetic behind the escrow — shares, deadlines, the rent floor and
//! lamport debits — kept free of `Context`, `Clock` and `Rent` so the
//! `#[cfg(test)]` module below can pin every boundary on the host
//! (`cargo test -p bounty-escrow --lib`) without a validator.
//!
//! The handlers in lib.rs read the clock / rent sysvar and pass the numbers
//! in; nothing here reads chain state.

use crate::constants::{MAX_REFUND_DEADLINE_SECS, MAX_WINNERS, REVOKE_GRACE_SECS};
use crate::errors::BountyError;

/// Validate a new bounty's pool and winner count and return each winner's
/// share, floor(amount / winners). Dust (amount % winners) stays in custody
/// and returns to the poster via refund/close.
pub fn share_for(amount: u64, winners: u16) -> Result<u64, BountyError> {
    if amount == 0 {
        return Err(BountyError::InvalidAmount);
    }
    if !(1..=MAX_WINNERS).contains(&winners) {
        return Err(BountyError::InvalidWinners);
    }
    let share = amount
        .checked_div(winners as u64)
        .ok_or(BountyError::MathOverflow)?;
    if share == 0 {
        return Err(BountyError::ShareTooSmall);
    }
    Ok(share)
}

/// A native-SOL share is credited straight onto the claimer's wallet. If that
/// wallet holds nothing, the runtime refuses any credit that leaves it below
/// the rent-exempt minimum for a 0-byte account, so `redeem` would fail for
/// ever. Requiring `share >= rent_floor` at create (where `rent_floor` is
/// `Rent::minimum_balance(0)`) makes every SOL ticket redeemable to a brand-new
/// wallet. SPL shares land in a token account and have no such floor.
pub fn check_sol_share_rent_floor(share: u64, rent_floor: u64) -> Result<(), BountyError> {
    if share < rent_floor {
        return Err(BountyError::ShareBelowRentFloor);
    }
    Ok(())
}

/// `refund_after` must be strictly in the future and at most a year out.
pub fn refund_deadline_ok(now: i64, refund_after: i64) -> bool {
    refund_after > now && refund_after <= now.saturating_add(MAX_REFUND_DEADLINE_SECS)
}

/// Past the deadline: permissionless refund, and the config authority may
/// arbitrate approvals / revokes.
pub fn deadline_passed(now: i64, refund_after: i64) -> bool {
    now >= refund_after
}

/// A ticket may be revoked only once its claimer has had the full grace
/// window to redeem.
pub fn revoke_unlocked(now: i64, approved_at: i64) -> bool {
    now >= approved_at.saturating_add(REVOKE_GRACE_SECS)
}

/// The Bounty PDA's balance after paying `amount` out, refusing any debit that
/// would take it below its rent reserve.
pub fn lamports_after_debit(cur: u64, amount: u64, rent_reserve: u64) -> Result<u64, BountyError> {
    let after = cur.checked_sub(amount).ok_or(BountyError::MathOverflow)?;
    if after < rent_reserve {
        return Err(BountyError::MathOverflow);
    }
    Ok(after)
}

/// Everything above the rent reserve — what a SOL refund returns.
pub fn refundable_lamports(cur: u64, rent_reserve: u64) -> Result<u64, BountyError> {
    cur.checked_sub(rent_reserve).ok_or(BountyError::MathOverflow)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `Rent::default().minimum_balance(0)` — (0 + 128) * 3480 * 2. Literal so a
    /// change in the runtime's default shows up here rather than silently.
    const RENT_FLOOR_0: u64 = 890_880;

    #[test]
    fn rent_floor_literal_matches_the_runtime_default() {
        use anchor_lang::prelude::Rent;
        assert_eq!(Rent::default().minimum_balance(0), RENT_FLOOR_0);
    }

    // ── shares ──────────────────────────────────────────────────────────────

    #[test]
    fn share_is_floor_of_amount_over_winners() {
        assert_eq!(share_for(100, 1).unwrap(), 100);
        assert_eq!(share_for(100, 3).unwrap(), 33);
        assert_eq!(share_for(u64::MAX, 50).unwrap(), u64::MAX / 50);
        // Conservation: winners * share + dust == amount, dust < winners.
        for (amount, w) in [(7u64, 3u16), (1_000_000_007, 50), (50, 50), (u64::MAX, 7)] {
            let s = share_for(amount, w).unwrap();
            let dust = amount - s * w as u64;
            assert!(dust < w as u64, "dust < winners at amount={amount} w={w}");
        }
    }

    #[test]
    fn share_refusals_are_the_named_errors() {
        assert!(matches!(share_for(0, 1), Err(BountyError::InvalidAmount)));
        assert!(matches!(share_for(10, 0), Err(BountyError::InvalidWinners)));
        assert!(matches!(share_for(10, 51), Err(BountyError::InvalidWinners)));
        assert!(matches!(share_for(49, 50), Err(BountyError::ShareTooSmall)));
        assert!(share_for(50, 50).is_ok());
    }

    // ── the SOL rent floor (#23) ────────────────────────────────────────────

    #[test]
    fn sol_share_below_rent_floor_is_refused() {
        assert!(matches!(
            check_sol_share_rent_floor(RENT_FLOOR_0 - 1, RENT_FLOOR_0),
            Err(BountyError::ShareBelowRentFloor)
        ));
        assert!(check_sol_share_rent_floor(RENT_FLOOR_0, RENT_FLOOR_0).is_ok());
        assert!(check_sol_share_rent_floor(RENT_FLOOR_0 + 1, RENT_FLOOR_0).is_ok());
    }

    /// The app's 0.01 SOL minimum split 50 ways is 200_000 lamports — below
    /// the floor. That is exactly the bounty that used to fund and then never
    /// redeem; the smallest 50-winner SOL pool that passes is 50 * floor.
    #[test]
    fn app_minimum_split_fifty_ways_is_below_the_floor() {
        let s = share_for(10_000_000, 50).unwrap();
        assert_eq!(s, 200_000);
        assert!(check_sol_share_rent_floor(s, RENT_FLOOR_0).is_err());
        let s = share_for(50 * RENT_FLOOR_0, 50).unwrap();
        assert!(check_sol_share_rent_floor(s, RENT_FLOOR_0).is_ok());
        // 0.01 SOL to ONE winner is fine.
        assert!(check_sol_share_rent_floor(share_for(10_000_000, 1).unwrap(), RENT_FLOOR_0).is_ok());
    }

    // ── deadlines ───────────────────────────────────────────────────────────

    #[test]
    fn refund_deadline_bounds() {
        let now = 1_700_000_000i64;
        assert!(!refund_deadline_ok(now, now), "must be strictly in the future");
        assert!(refund_deadline_ok(now, now + 1));
        assert!(refund_deadline_ok(now, now + MAX_REFUND_DEADLINE_SECS));
        assert!(!refund_deadline_ok(now, now + MAX_REFUND_DEADLINE_SECS + 1));
        assert!(!refund_deadline_ok(now, 0));
        // saturating: a clock near i64::MAX cannot wrap into accepting the past.
        assert!(!refund_deadline_ok(i64::MAX, i64::MAX));
    }

    #[test]
    fn deadline_passed_is_inclusive() {
        assert!(!deadline_passed(99, 100));
        assert!(deadline_passed(100, 100));
        assert!(deadline_passed(101, 100));
    }

    #[test]
    fn revoke_grace_is_seven_days_inclusive() {
        let t = 1_000i64;
        assert!(!revoke_unlocked(t + REVOKE_GRACE_SECS - 1, t));
        assert!(revoke_unlocked(t + REVOKE_GRACE_SECS, t));
        assert_eq!(REVOKE_GRACE_SECS, 604_800);
        assert!(!revoke_unlocked(i64::MAX - 1, i64::MAX - 1), "saturating, never wraps");
    }

    // ── lamport debits ──────────────────────────────────────────────────────

    #[test]
    fn debit_never_crosses_the_rent_reserve() {
        let reserve = 2_000_000u64;
        assert_eq!(lamports_after_debit(reserve + 500, 500, reserve).unwrap(), reserve);
        assert!(matches!(
            lamports_after_debit(reserve + 500, 501, reserve),
            Err(BountyError::MathOverflow)
        ));
        assert!(matches!(lamports_after_debit(10, 11, 0), Err(BountyError::MathOverflow)));
        assert_eq!(lamports_after_debit(10, 0, 5).unwrap(), 10);
    }

    #[test]
    fn refund_returns_everything_above_reserve() {
        assert_eq!(refundable_lamports(3_000, 1_000).unwrap(), 2_000);
        assert_eq!(refundable_lamports(1_000, 1_000).unwrap(), 0);
        assert!(matches!(refundable_lamports(999, 1_000), Err(BountyError::MathOverflow)));
    }

    /// End to end on the numbers: create → every winner redeems → the PDA sits
    /// at reserve + dust, which close_bounty returns to the poster.
    #[test]
    fn full_payout_leaves_reserve_plus_dust() {
        let reserve = 2_500_000u64;
        let amount = 7 * RENT_FLOOR_0 + 3;
        let winners = 7u16;
        let share = share_for(amount, winners).unwrap();
        check_sol_share_rent_floor(share, RENT_FLOOR_0).unwrap();
        let mut bal = reserve + amount;
        for _ in 0..winners {
            bal = lamports_after_debit(bal, share, reserve).unwrap();
        }
        assert_eq!(bal, reserve + 3);
        assert_eq!(refundable_lamports(bal, reserve).unwrap(), 3);
    }
}
