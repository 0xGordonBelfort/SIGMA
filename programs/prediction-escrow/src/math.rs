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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::MAX_TOTAL_FEE_BPS;

    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
    }

    #[test]
    fn fee_cut_floors_and_never_overflows() {
        assert_eq!(fee_cut(0, 400).unwrap(), 0);
        assert_eq!(fee_cut(24, 400).unwrap(), 0); // 0.96 floors to 0
        assert_eq!(fee_cut(25, 400).unwrap(), 1);
        assert_eq!(fee_cut(1_000_000, 400).unwrap(), 40_000);
        assert_eq!(fee_cut(u64::MAX, 0).unwrap(), 0);
        // Max pot at the cap: u64 * u16 always fits u128, and the result is <= pot.
        assert_eq!(fee_cut(u64::MAX, 10_000).unwrap(), u64::MAX);
        assert_eq!(
            fee_cut(u64::MAX, MAX_TOTAL_FEE_BPS).unwrap(),
            ((u64::MAX as u128) * 1_000 / 10_000) as u64
        );
        // bps > 10_000 can exceed the pot and is refused as overflow at u64::MAX
        // (config caps total fees at MAX_TOTAL_FEE_BPS, so unreachable).
        assert!(fee_cut(u64::MAX, u16::MAX).is_err());
    }

    #[test]
    fn fee_cut_property() {
        let mut r = Rng(0xdead_beef_cafe_f00d);
        for _ in 0..20_000 {
            let pot = r.next() >> (r.next() % 64);
            let bps = (r.next() % (MAX_TOTAL_FEE_BPS as u64 + 1)) as u16;
            let c = fee_cut(pot, bps).unwrap();
            assert!(c <= pot);
            // floor: c*10_000 <= pot*bps < (c+1)*10_000
            let exact = pot as u128 * bps as u128;
            assert!((c as u128) * 10_000 <= exact && exact < (c as u128 + 1) * 10_000);
        }
    }

    #[test]
    fn payout_zero_winning_pool_is_zero() {
        assert_eq!(payout(0, 0, 0).unwrap(), 0);
        assert_eq!(payout(100, 1_000, 0).unwrap(), 0);
        assert_eq!(payout(u64::MAX, u64::MAX, 0).unwrap(), 0);
    }

    #[test]
    fn payout_extremes_fit() {
        // stake == winning_pool → whole distributable, even at u64::MAX.
        assert_eq!(payout(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
        assert_eq!(payout(1, u64::MAX, u64::MAX).unwrap(), 1);
        // stake > winning_pool is impossible on-chain; the overflow is caught.
        assert!(payout(u64::MAX, u64::MAX, 1).is_err());
    }

    /// Property: for a random resolved market, the sum of every winner's floored
    /// payout never exceeds distributable, and the dust left is < #winners.
    #[test]
    fn payouts_never_exceed_distributable() {
        let mut r = Rng(0x1234_5678_9abc_def1);
        for _ in 0..5_000 {
            let n = 1 + (r.next() % 20) as usize;
            let scale = r.next() % 60;
            let stakes: Vec<u64> = (0..n).map(|_| 1 + (r.next() >> (4 + scale))).collect();
            let winning_pool: u64 = stakes.iter().sum();
            let losing_pool = r.next() >> (4 + r.next() % 60);
            let pot = winning_pool.checked_add(losing_pool).unwrap();
            let pf = (r.next() % 801) as u16;
            let cf = (r.next() % (MAX_TOTAL_FEE_BPS as u64 - pf as u64 + 1)) as u16;
            let fee_total = fee_cut(pot, pf).unwrap() + fee_cut(pot, cf).unwrap();
            let distributable = pot.checked_sub(fee_total).unwrap();
            let paid: u128 = stakes
                .iter()
                .map(|&s| payout(s, distributable, winning_pool).unwrap() as u128)
                .sum();
            assert!(paid <= distributable as u128);
            assert!((distributable as u128) - paid < n as u128);
            // and every winner gets at least their pro-rata floor of a non-losing market
            if losing_pool == 0 && fee_total == 0 {
                for &s in &stakes {
                    assert_eq!(payout(s, distributable, winning_pool).unwrap(), s);
                }
            }
        }
    }
}
