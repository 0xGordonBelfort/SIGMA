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
//!
//! THE TIER IS THE DEX'S OWN COMPUTATION (2026-11-15). The DEX no longer
//! prices a swap off the stored `Pool.large_cap` flag: it computes STANDARD
//! vs LARGE on every swap from the pool's pre-trade reserves and the mint's
//! live supply. So does everything here, through the SAME function
//! (`sigma_dex::constants::swap_tier_is_large`) — `pool_is_large` below is
//! nothing but that call — and the total fee is the DEX's own rounded-up
//! `trade_fee_total`. Nothing in this program reads `Pool.large_cap`.

use anchor_lang::prelude::*;
use sigma_dex::constants::{fee_split, swap_tier_is_large, trade_fee_total};
use sigma_dex::math as dex_math;
use sigma_dex::state::Pool;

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

/// The fee tier the DEX will charge the NEXT swap on this pool: exactly the
/// call `sigma_dex::swap` makes, on the same three numbers it reads — the
/// pool's STORED reserves as they stand right now (pre-trade for the swap
/// about to be sent) and the mint's live supply — plus the two facts that pin
/// a pool to one schedule (`graduated`; a quote pool is never LARGE).
///
/// `is_quote` must be decided the way the DEX decides it: the DEX's
/// `["pool_quote", mint]` account is non-empty. `pool` must be a FRESH read:
/// a snapshot taken before an earlier leg moved the reserves prices the wrong
/// tier when that leg crossed the line.
pub fn pool_is_large(pool: &Pool, is_quote: bool, supply: u64) -> bool {
    swap_tier_is_large(pool.graduated, is_quote, supply, pool.sol_reserves, pool.token_reserves)
}

/// Expected tokens out for a DEX BUY of `sol_in` against `(sol_res, token_res)`,
/// mirroring `sigma_dex::swap`: the tier fee is skimmed off the input, the curve
/// itself runs fee-free.
///
/// THE TOTAL IS THE DEX'S OWN, ROUNDED UP. `sigma_dex::swap` charges
/// `trade_fee_total(sol_in, total_bps, graduated)` — ceiled on a
/// Sigma-launched pool since 2026-11-15 — and prices `sol_in − that`. This
/// calls the same function, so `principal` here IS the DEX's principal and
/// the quote EQUALS what the swap delivers at the same reserves and tier:
/// never above it. (It used to floor, which was conservative only while the
/// DEX floored too; against a ceiling DEX a floored fee here would overstate
/// the principal by a lamport and the minimum-out with it.)
///
/// `large_cap` is `pool_is_large` of the reserves passed — not the pool's
/// stored flag.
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
    let fee = trade_fee_total(sol_in, total_bps, graduated).ok_or(LaunchpadError::MathOverflow)?;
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

#[cfg(test)]
mod tier_tests {
    //! Big Red prices its buys with the DEX's own tier and the DEX's own
    //! rounded-up total (2026-11-15). The reference arithmetic below is
    //! written out by hand — NOT a second call to the helpers under test —
    //! so a drift in either crate shows up here as a number.
    use super::*;
    use sigma_dex::constants::LARGE_TIER_MARKET_CAP_LAMPORTS as T;

    const SUPPLY: u64 = 1_000_000_000_000_000;
    /// Token reserves 1e13 with supply 1e15 → cap = 100 × sol reserves, so the
    /// line sits at exactly 1_704.55 SOL of reserves.
    const TOK: u64 = 10_000_000_000_000;
    const LINE_SOL: u64 = 1_704_550_000_000;

    fn pool(sol: u64, tok: u64, graduated: bool, stored_flag: bool) -> Pool {
        Pool {
            token_mint: Pubkey::default(),
            lp_mint: Pubkey::default(),
            sol_reserves: sol,
            token_reserves: tok,
            lp_supply: 1,
            fee_bps: 130,
            graduated,
            creator: Pubkey::default(),
            large_cap: stored_flag,
            auth_bump: 0,
            bump: 0,
        }
    }

    /// What `sigma_dex::swap` delivers for a BUY, by hand: total fee rounded
    /// UP on a graduated pool (floored on Tier 2), curve fee-free, floored.
    fn dex_delivers(sol_in: u64, sr: u64, tr: u64, bps: u128, graduated: bool) -> u64 {
        let num = sol_in as u128 * bps;
        let fee = if graduated { (num + 9_999) / 10_000 } else { num / 10_000 };
        let principal = sol_in as u128 - fee;
        (tr as u128 * principal / (sr as u128 + principal)) as u64
    }

    #[test]
    fn the_line_is_where_the_dex_puts_it() {
        assert_eq!(T, 170_455_000_000_000);
        assert_eq!(SUPPLY as u128 * LINE_SOL as u128, T as u128 * TOK as u128);
    }

    #[test]
    fn the_tier_is_computed_from_reserves_and_the_stored_flag_is_ignored() {
        for flag in [false, true] {
            assert!(!pool_is_large(&pool(LINE_SOL - 1, TOK, true, flag), false, SUPPLY), "one lamport under, flag={flag}");
            assert!(pool_is_large(&pool(LINE_SOL, TOK, true, flag), false, SUPPLY), "at the line, flag={flag}");
            assert!(pool_is_large(&pool(LINE_SOL + 1, TOK, true, flag), false, SUPPLY), "above, flag={flag}");
            // A quote (pair) pool is pinned to STANDARD; so is anything the
            // launchpad did not seed (Big Red refuses those before it gets
            // here, but the helper answers for itself).
            assert!(!pool_is_large(&pool(LINE_SOL * 9, TOK, true, flag), true, SUPPLY), "quote pool, flag={flag}");
            assert!(!pool_is_large(&pool(LINE_SOL * 9, TOK, false, flag), false, SUPPLY), "not graduated, flag={flag}");
            // Empty sides and a burned-out supply are not LARGE.
            assert!(!pool_is_large(&pool(LINE_SOL, 0, true, flag), false, SUPPLY));
            assert!(!pool_is_large(&pool(0, TOK, true, flag), false, SUPPLY));
            assert!(!pool_is_large(&pool(LINE_SOL, TOK, true, flag), false, 0));
        }
        // A burn at the line lowers the cap: back to STANDARD.
        assert!(!pool_is_large(&pool(LINE_SOL, TOK, true, false), false, SUPPLY - 1));
    }

    #[test]
    fn expected_out_is_exactly_what_the_dex_delivers_never_above() {
        let reserves = [
            (85_000_000_000u64, 206_900_000_000_000u64),
            (LINE_SOL - 1, TOK),
            (LINE_SOL, TOK),
            (3_141_592_653_589, 7_777_777_777_777),
            (999_999_999_999, 123_456_789_012),
        ];
        let amounts = [1u64, 2, 77, 10_000, 10_001, 1_000_001, 76_923_077, 425_000_000, 999_999_999, 8_522_750_001];
        for (sr, tr) in reserves {
            for sol_in in amounts {
                for (large, graduated, bps) in [(false, true, 130u128), (true, true, 30), (false, false, 70), (true, false, 70)] {
                    let want = dex_delivers(sol_in, sr, tr, bps, graduated);
                    let got = expected_buy_out(sol_in, sr, tr, large, graduated).unwrap();
                    assert_eq!(got, want, "sol_in={sol_in} sr={sr} tr={tr} large={large} grad={graduated}");
                    // …and the minimum-out handed to the CPI sits under it.
                    assert!(floor_with_band(got).unwrap() <= want);
                }
            }
        }
    }

    #[test]
    fn a_floored_fee_would_have_quoted_above_the_dex() {
        // Why `expected_buy_out` had to follow the DEX's ceil. With the old
        // floor (`bps_cut`) the principal is one lamport too high whenever
        // the division is inexact; on a pool where a lamport buys at least a
        // whole base unit that is a quote ABOVE the fill.
        let (sr, tr) = (85_000_000_000u64, 206_900_000_000_000u64);
        let sol_in = 1_000_001u64;
        let floored_fee = bps_cut(sol_in, 130).unwrap();
        let old_quote = dex_math::swap_out(sr, tr, sol_in - floored_fee, 0).unwrap();
        let fill = dex_delivers(sol_in, sr, tr, 130, true);
        assert_eq!(floored_fee, 13_000);
        assert!(old_quote > fill, "the floored quote ({old_quote}) overstates the fill ({fill})");
        assert_eq!(expected_buy_out(sol_in, sr, tr, false, true).unwrap(), fill);
    }

    #[test]
    fn leg_b_is_priced_at_the_tier_leg_a_left_behind() {
        // Pool 1 SOL under the line; LEG A buys 5 SOL at the PRE-trade
        // (STANDARD) tier and carries it over; LEG B must be quoted LARGE.
        let p0 = pool(LINE_SOL - 1_000_000_000, TOK, true, false);
        let large_a = pool_is_large(&p0, false, SUPPLY);
        assert!(!large_a);
        let a_in = 5_000_000_000u64;
        let a_out = expected_buy_out(a_in, p0.sol_reserves, p0.token_reserves, large_a, true).unwrap();
        assert_eq!(a_out, dex_delivers(a_in, p0.sol_reserves, p0.token_reserves, 130, true));
        // The DEX's reserve writes for that buy (legacy legs: creator 50 bps
        // folded, house 60 → 110 bps leave; the pool keeps the rest).
        let non_lp = a_in * 50 / 10_000 + a_in * 60 / 10_000;
        let p1 = pool(p0.sol_reserves + a_in - non_lp, p0.token_reserves - a_out, true, false);
        let large_b = pool_is_large(&p1, false, SUPPLY);
        assert!(large_b, "LEG A crossed the line");
        let b_in = 2_000_000_001u64;
        let b_quote = expected_buy_out(b_in, p1.sol_reserves, p1.token_reserves, large_b, true).unwrap();
        let b_fill = dex_delivers(b_in, p1.sol_reserves, p1.token_reserves, 30, true);
        assert_eq!(b_quote, b_fill);
        // Reusing LEG A's tier — what this code did while the tier was a
        // stored flag — would have under-quoted by about the 1% between them.
        let stale = expected_buy_out(b_in, p1.sol_reserves, p1.token_reserves, large_a, true).unwrap();
        assert!(stale < b_fill);
        // And the mirror: a pool that LEG A did NOT carry over stays STANDARD,
        // so a LARGE quote there would sit ABOVE the fill — the direction
        // that must never happen. Recomputing is what rules both out.
        let q0 = pool(LINE_SOL - 100_000_000_000, TOK, true, false);
        let q1 = pool(q0.sol_reserves + a_in - non_lp, q0.token_reserves - 1, true, false);
        assert!(!pool_is_large(&q1, false, SUPPLY));
        let wrong = expected_buy_out(b_in, q1.sol_reserves, q1.token_reserves, true, true).unwrap();
        let right = expected_buy_out(b_in, q1.sol_reserves, q1.token_reserves, false, true).unwrap();
        assert!(wrong > right);
        assert_eq!(right, dex_delivers(b_in, q1.sol_reserves, q1.token_reserves, 130, true));
    }
}
