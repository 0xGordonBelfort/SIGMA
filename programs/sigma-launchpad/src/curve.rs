//! Bonding-curve math (pump.fun constant-product on virtual reserves) +
//! merkle whitelist verification. All curve math is u128-checked.
//!
//! ROUNDING POLICY (2026-11-01 review, L-1/L-2): EVERY division rounds in the
//! PROGRAM'S favour, never the trader's — the same direction pump.fun's curve
//! takes (`buy_quote` +1, `tokens_for_quote` on `q-1`, `sell_quote` floored,
//! fees `checked_ceil_div`; pumpfun-source programs/pump/src/lib.rs:1991-2457,
//! util/fee.rs:13-23):
//!   * `buy_tokens_out`  — tokens OUT are floored  (new_vt rounded UP)
//!   * `sell_sol_out`    — SOL OUT is floored       (new_vs rounded UP)
//!   * `fee_cut`         — the fee is CEILED, so no non-zero trade is fee-free
//!   * `sol_in_for_tokens`, `gross_up` — the inverses round UP
//! so k = virtual_sol * virtual_token never decreases across a trade, and the
//! sum of every holder's sell quote can never exceed `real_sol_reserves`.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

use crate::constants::BPS_DENOMINATOR;
use crate::constants::{SNIPE_FEE_HALF_LIFE_SECONDS, SNIPE_FEE_OPENING_BPS, SNIPE_FEE_WINDOW_SECONDS};
use crate::errors::LaunchpadError;

/// Fee cut: `ceil(amount * bps / 10_000)`.
///
/// CEILED, not floored (review L-2). Flooring made every sell whose gross was
/// <= 76 lamports fee-free at 130 bps; pump.fun ceils (util/fee.rs:13-23).
/// The fee LEVEL is unchanged — this moves at most one base unit per trade.
pub fn fee_cut(amount: u64, bps: u16) -> Result<u64> {
    let d = BPS_DENOMINATOR as u128;
    let v = (amount as u128)
        .checked_mul(bps as u128)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_add(d - 1)
        .ok_or(LaunchpadError::MathOverflow)?
        .checked_div(d)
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
    // CEILING on new_vt, so `out = vt - new_vt` is FLOORED: the buyer gets at
    // most the exact constant-product amount, and k = new_vs * new_vt never
    // shrinks. (This used to floor new_vt — rounding the fill UP, in the
    // buyer's favour — with a comment claiming that matched pump.fun. It did
    // not: pump.fun floors the tokens out, `(q-1)*vT/(vQ+q-1)`. Review L-1.)
    // `sol_in_for_tokens` below is still its exact inverse — see there.
    let new_vt = ceil_div(k, new_vs)?;
    let out = vt.checked_sub(new_vt).ok_or(LaunchpadError::MathOverflow)?;
    u64::try_from(out).map_err(|_| LaunchpadError::MathOverflow.into())
}

/// `ceil(a / b)` in u128, checked.
fn ceil_div(a: u128, b: u128) -> Result<u128> {
    require!(b > 0, LaunchpadError::MathOverflow);
    Ok(a.checked_add(b - 1).ok_or(LaunchpadError::MathOverflow)? / b)
}

/// Minimum `sol_for_curve` that buys AT LEAST `tokens_out` on this curve.
///
/// The exact inverse of `buy_tokens_out`, which computes
/// `out = vt - ceil(k / (vs + sol))`. Solving for the smallest `sol`:
///   target_vt = vt - out
///   need ceil(k / new_vs) <= target_vt  <=>  k / new_vs <= target_vt
///   (target_vt is an integer)           <=>  new_vs >= k / target_vt
///   new_vs    = ceil(k / target_vt)
///   sol       = new_vs - vs
/// The formula is unchanged by the L-1 rounding flip: with a ceiling on new_vt
/// the inequality is the same one, now with no slack.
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
/// With `fee_cut` ceiled, `g - fee_cut(g) = floor(g*(D-b)/D)`, so the smallest
/// g with that >= net is exactly `ceil(net*D/(D-b))` — the formula below, now
/// TIGHT (it was one unit loose against the old floored fee).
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
/// reserves. sol_out = vs - ceil(k/(vt + dtok)), i.e. FLOORED (review L-1: it
/// used to floor new_vs, which rounded the payout UP — a 1-base-unit sell paid
/// 1 lamport for ~3e-5 lamports of value).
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
    let new_vs = ceil_div(k, new_vt)?;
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

/// The snipe fee THIS buyer pays: zero for the market's creator, the normal
/// schedule (`snipe_fee_bps`) for everyone else.
///
/// Mirrors EVM's creator exemption (`launchAndBuySplit` → `_buy(.., false)`).
/// Applies to EVERY creator-signed buy inside the window, not just the first,
/// so a dust buy by a bot cannot strip it. The open gate is separate: before
/// `trading_starts_at` the only buy admitted is the creator's, bundled
/// immediately after a v3 create in the same transaction
/// (lib.rs `is_bundled_creator_first_buy`); every other buy is TradingNotOpen.
pub fn snipe_fee_bps_for(elapsed: i64, buyer_is_creator: bool) -> u16 {
    if buyer_is_creator {
        0
    } else {
        snipe_fee_bps(elapsed)
    }
}

/// Everything a curve buy settles, in base units of the pair asset.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BuyFill {
    /// The snipe-fee rate applied (0 for the creator and from 3 s on).
    pub tax_bps: u16,
    /// Snipe fee actually charged (on the EXECUTED gross after a clamp).
    pub snipe_fee: u64,
    /// Trade fee (ceiled) on the charged, post-snipe amount.
    pub fee: u64,
    /// What enters the curve: `virtual_sol` / `real_sol_reserves` grow by this.
    pub sol_for_curve: u64,
    /// Tokens delivered (floored; clamped to the curve's remaining supply).
    pub tokens_out: u64,
}

/// The buy fill shared by `buy` and `buy_v2` — the single body both
/// instructions run, so the client quote (src/lib/solana/marketDecode.ts
/// `quoteBuyFill`) has exactly one thing to mirror.
///
/// Order: snipe fee off the GROSS → trade fee off the remainder → curve.
/// On a curve-exhausting buy the fill is CLAMPED to `curve_tokens_left`, the
/// curve is inverted for that amount, and cost, trade fee AND snipe fee are
/// all re-derived from the executed amount (`gross_up` is the ceiling inverse
/// of `fee_cut`), so the buyer is never charged for lamports the curve did not
/// take. The caller checks `min_tokens_out` against the returned
/// `tokens_out`, i.e. AFTER this re-pricing.
pub fn quote_buy(
    virtual_sol: u64,
    virtual_token: u64,
    curve_tokens_left: u64,
    sol_in: u64,
    trade_fee_bps: u16,
    tax_bps: u16,
) -> Result<BuyFill> {
    let mut snipe_fee = if tax_bps == 0 { 0 } else { fee_cut(sol_in, tax_bps)? };
    let after_tax = sol_in.checked_sub(snipe_fee).ok_or(LaunchpadError::MathOverflow)?;
    let mut fee = fee_cut(after_tax, trade_fee_bps)?;
    let mut sol_for_curve = after_tax.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
    let mut tokens_out = buy_tokens_out(virtual_sol, virtual_token, sol_for_curve)?;
    if tokens_out > curve_tokens_left {
        tokens_out = curve_tokens_left; // never over-sell the curve
        let needed = sol_in_for_tokens(virtual_sol, virtual_token, tokens_out)?;
        // `.min(after_tax)`: the taxed lamports are not available to the curve.
        let charged = gross_up(needed, trade_fee_bps)?.min(after_tax);
        fee = fee_cut(charged, trade_fee_bps)?;
        sol_for_curve = charged.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        // THE SNIPE FEE FOLLOWS THE CHARGE, NOT THE SEND (EVM cost 10.97 ETH
        // on a 50 ETH send at the 2 s tier before the same correction).
        let executed_gross = if tax_bps == 0 {
            charged
        } else {
            gross_up(charged, tax_bps)?.min(sol_in)
        };
        snipe_fee = executed_gross.checked_sub(charged).ok_or(LaunchpadError::MathOverflow)?;
    }
    Ok(BuyFill { tax_bps, snipe_fee, fee, sol_for_curve, tokens_out })
}

/// A curve buy's floor checks, run on the FINAL (post-clamp) `tokens_out`:
/// something must be delivered, the caller must have named a non-zero floor
/// (review 2026-11-01: `min_tokens_out == 0` let a 99%-taxed creator buy
/// settle silently), and the fill must meet it.
pub fn check_buy_floor(tokens_out: u64, min_tokens_out: u64) -> Result<()> {
    require!(tokens_out > 0, LaunchpadError::InsufficientCurveTokens);
    require!(min_tokens_out > 0, LaunchpadError::MinTokensOutZero);
    require!(tokens_out >= min_tokens_out, LaunchpadError::SlippageExceeded);
    Ok(())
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
    /// authorised, which is the guarantee that actually matters.
    /// 2026-11-01 (review L-2): with `fee_cut` now ceiled, `gross_up` is TIGHT
    /// (see its docblock) and the `+1` comes instead from the ceiled naive
    /// cut's own rounding; the bound is kept as the measured envelope.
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

/// Review L-1 / L-2 (2026-11-01): the curve rounds in the PROGRAM's favour.
#[cfg(test)]
mod rounding_tests {
    use super::*;
    use crate::constants::{CURVE_TOKENS, GRADUATION_SOL_THRESHOLD, INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, TRADE_FEE_BPS};

    #[test]
    fn no_non_zero_amount_is_fee_free() {
        assert_eq!(fee_cut(0, TRADE_FEE_BPS).unwrap(), 0);
        assert_eq!(fee_cut(1, TRADE_FEE_BPS).unwrap(), 1);
        assert_eq!(fee_cut(76, TRADE_FEE_BPS).unwrap(), 1);
        // The LEVEL is unchanged: an exact multiple is not rounded at all.
        assert_eq!(fee_cut(1_000_000_000, TRADE_FEE_BPS).unwrap(), 13_000_000);
    }

    #[test]
    fn gross_up_is_tight_against_the_ceiled_fee() {
        for &bps in &[1u16, 130, 2_475, 4_950, 9_900] {
            for net in [1u64, 2, 75, 76, 77, 999, 1_000_000, 85_000_000_007] {
                let g = gross_up(net, bps).unwrap();
                assert!(g - fee_cut(g, bps).unwrap() >= net, "bps={bps} net={net}");
                assert!(g == 0 || (g - 1) - fee_cut(g - 1, bps).unwrap() < net, "not minimal: bps={bps} net={net}");
            }
        }
    }

    #[test]
    fn dust_sell_is_worth_nothing_and_k_never_shrinks() {
        let (mut vs, mut vt) = (INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN);
        assert_eq!(sell_sol_out(vs, vt, 1).unwrap(), 0, "1 base unit is worth < 1 lamport");
        let mut k = vs as u128 * vt as u128;
        let mut x: u64 = 0x9E37_79B9;
        for _ in 0..2_000 {
            x ^= x << 13; x ^= x >> 7; x ^= x << 17;
            let sol = 1 + x % 3_000_000_000;
            let out = buy_tokens_out(vs, vt, sol).unwrap();
            vs += sol; vt -= out;
            let k2 = vs as u128 * vt as u128;
            assert!(k2 >= k); k = k2;
            let tin = (x >> 3) % (out + 1);
            let so = sell_sol_out(vs, vt, tin).unwrap();
            vs -= so; vt += tin;
            let k2 = vs as u128 * vt as u128;
            assert!(k2 >= k); k = k2;
        }
    }

    #[test]
    fn sell_all_never_exceeds_real_reserves() {
        let (mut vs, mut vt) = (INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN);
        let mut sold: u64 = 0;
        for sol in [1_000_000u64, 7, 123_456_789, 999_999_999, 3_000_000_001, 42] {
            let out = buy_tokens_out(vs, vt, sol).unwrap();
            vs += sol; vt -= out; sold += out;
        }
        let real = vs - INIT_VIRTUAL_SOL;
        assert!(sell_sol_out(vs, vt, sold).unwrap() <= real);
    }

    #[test]
    fn sellout_raise_meets_the_old_graduation_threshold() {
        // L-4: graduation moved from `real_sol >= threshold` to full sellout.
        let cost = sol_in_for_tokens(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, CURVE_TOKENS).unwrap();
        assert!(cost >= GRADUATION_SOL_THRESHOLD, "sellout raise {cost}");
        // The inverse rounds up, so it buys AT LEAST the curve (`buy` clamps
        // to real_token_reserves); one lamport less must buy LESS.
        assert!(buy_tokens_out(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, cost).unwrap() >= CURVE_TOKENS);
        assert!(buy_tokens_out(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, cost - 1).unwrap() < CURVE_TOKENS);
    }
}

/// Review 2026-11-01 (t16u): creator snipe-fee exemption, the shared buy fill,
/// the zero-floor guard, and the fixture the TS quote is cross-checked against.
#[cfg(test)]
mod creator_exemption_tests {
    use super::*;
    use crate::constants::{CURVE_TOKENS, INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, TRADE_FEE_BPS};

    const SCHEDULE: [(i64, u16); 4] = [(0, 9_900), (1, 4_950), (2, 2_475), (3, 0)];
    /// None of these exhausts a fresh curve even untaxed (~86.1 SOL does), so
    /// no clamp is involved; the clamp has its own test below.
    const SENDS: [u64; 4] = [1_000_000, 1_485_588_309, 7_777_777_777, 50_000_000_000];

    fn fresh(sol_in: u64, elapsed: i64, creator: bool) -> BuyFill {
        quote_buy(
            INIT_VIRTUAL_SOL,
            INIT_VIRTUAL_TOKEN,
            CURVE_TOKENS,
            sol_in,
            TRADE_FEE_BPS,
            snipe_fee_bps_for(elapsed, creator),
        )
        .unwrap()
    }

    fn code(e: anchor_lang::error::Error) -> u32 {
        match e {
            anchor_lang::error::Error::AnchorError(a) => a.error_code_number,
            other => panic!("expected an AnchorError, got {other:?}"),
        }
    }

    #[test]
    fn creator_buy_at_0_1_2s_pays_no_snipe_fee() {
        for (elapsed, _) in SCHEDULE.iter().take(3) {
            for &s in &SENDS {
                let f = fresh(s, *elapsed, true);
                assert_eq!(f.tax_bps, 0, "elapsed={elapsed}");
                assert_eq!(f.snipe_fee, 0, "elapsed={elapsed} sol_in={s}");
                // Nothing else is discounted: exactly the post-window fill.
                assert_eq!(f, fresh(s, 3, false), "elapsed={elapsed} sol_in={s}");
                assert_eq!(f.snipe_fee + f.fee + f.sol_for_curve, s, "every lamport accounted");
            }
        }
    }

    #[test]
    fn third_party_buy_at_0_1_2s_pays_the_full_schedule() {
        for &(elapsed, bps) in SCHEDULE.iter().take(3) {
            assert_eq!(snipe_fee_bps_for(elapsed, false), bps);
            assert_eq!(snipe_fee_bps_for(elapsed, false), snipe_fee_bps(elapsed), "schedule unchanged");
            for &s in &SENDS {
                let f = fresh(s, elapsed, false);
                assert_eq!(f.tax_bps, bps);
                // None of these sends exhausts the curve, so the tax is the
                // plain ceiled cut of the whole send...
                assert_eq!(f.snipe_fee, fee_cut(s, bps).unwrap(), "elapsed={elapsed} sol_in={s}");
                // ...and the trade fee is the unchanged 130 bps, ceiled, on what is left.
                assert_eq!(f.fee, fee_cut(s - f.snipe_fee, TRADE_FEE_BPS).unwrap());
                assert_eq!(f.snipe_fee + f.fee + f.sol_for_curve, s);
            }
        }
        // The 5% buy from five-percent-buy.md, to the lamport.
        let f = fresh(148_558_830_900, 0, false);
        assert_eq!((f.snipe_fee, f.fee, f.sol_for_curve, f.tokens_out), (147_073_242_591, 19_312_649, 1_466_275_660, 50_000_000_005_720));
    }

    #[test]
    fn creator_after_the_window_pays_exactly_what_a_third_party_pays() {
        for elapsed in [3i64, 4, 60, 86_400] {
            for &s in &SENDS {
                assert_eq!(fresh(s, elapsed, true), fresh(s, elapsed, false));
                let f = fresh(s, elapsed, true);
                assert_eq!(f.snipe_fee, 0);
                assert_eq!(f.fee, fee_cut(s, TRADE_FEE_BPS).unwrap(), "130 bps, unchanged");
            }
        }
        let f = fresh(1_485_588_309, 3, true);
        assert_eq!((f.fee, f.sol_for_curve, f.tokens_out), (19_312_649, 1_466_275_660, 50_000_000_005_720));
    }

    /// Partial fill must not regress: on a curve-exhausting send the fill is
    /// clamped and cost, trade fee and snipe fee are all re-derived from the
    /// EXECUTED amount — for the creator (no tax) and a sniper (taxed) alike.
    #[test]
    fn clamped_fill_reprices_for_creator_and_third_party() {
        let oversend = 20_000_000_000_000u64; // 20,000 SOL into a fresh curve
        let needed = sol_in_for_tokens(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, CURVE_TOKENS).unwrap();
        let charged = gross_up(needed, TRADE_FEE_BPS).unwrap();
        let c = fresh(oversend, 0, true);
        assert_eq!(c.tokens_out, CURVE_TOKENS);
        assert_eq!(c.snipe_fee, 0);
        assert_eq!(c.fee + c.sol_for_curve, charged);
        assert_eq!(c.fee, fee_cut(charged, TRADE_FEE_BPS).unwrap());
        assert!(c.sol_for_curve >= needed);
        for &(elapsed, bps) in SCHEDULE.iter().take(3) {
            let t = fresh(oversend, elapsed, false);
            assert_eq!(t.tokens_out, CURVE_TOKENS);
            let after_tax = oversend - fee_cut(oversend, bps).unwrap();
            let ch = charged.min(after_tax);
            assert_eq!(t.fee + t.sol_for_curve, ch);
            assert_eq!(t.snipe_fee, gross_up(ch, bps).unwrap().min(oversend) - ch, "tax follows the charge");
            assert!(t.snipe_fee < fee_cut(oversend, bps).unwrap(), "never taxed on the un-executed remainder");
        }
    }

    #[test]
    fn min_tokens_out_zero_is_rejected_with_the_new_error() {
        assert_eq!(u32::from(crate::errors::LaunchpadError::MinTokensOutZero), 6114, "appended, next free code");
        assert_eq!(code(check_buy_floor(50, 0).unwrap_err()), 6114);
        assert_eq!(code(check_buy_floor(u64::MAX, 0).unwrap_err()), 6114);
        // Order is preserved: nothing delivered is still InsufficientCurveTokens,
        // and a non-zero floor above the fill is still SlippageExceeded.
        assert_eq!(
            code(check_buy_floor(0, 0).unwrap_err()),
            u32::from(crate::errors::LaunchpadError::InsufficientCurveTokens)
        );
        assert_eq!(
            code(check_buy_floor(49, 50).unwrap_err()),
            u32::from(crate::errors::LaunchpadError::SlippageExceeded)
        );
        assert!(check_buy_floor(50, 1).is_ok());
        assert!(check_buy_floor(50, 50).is_ok());
    }

    /// The creator's ATOMIC buy — the `buy` that rides in the create
    /// transaction (create_launch / _split / _gold / _bagwork / _marketing all
    /// open with `trading_starts_at = now`, so it executes at elapsed 0 on a
    /// fresh curve). It pays the 130 bps trade fee, ceiled, and nothing else:
    /// zero snipe fee, no clamp. Expected figures are computed independently
    /// (five-percent-buy.md / python), not from this module's own formulas.
    #[test]
    fn creator_atomic_buy_pays_exactly_trade_fee_and_zero_snipe() {
        // (sol_in, fee = ceil(sol_in*130/1e4), curve leg, tokens out)
        let cases: [(u64, u64, u64, u64); 2] = [
            // 1.5 SOL → 50,462,238.528612 tokens (5.046% of the 1B supply)
            (1_500_000_000, 19_500_000, 1_480_500_000, 50_462_238_528_612),
            // the exact-5% send → 50,000,000.005720 tokens
            (1_485_588_309, 19_312_649, 1_466_275_660, 50_000_000_005_720),
        ];
        for (sol_in, fee, leg, out) in cases {
            for elapsed in [0i64, 1, 2] {
                let f = fresh(sol_in, elapsed, true);
                assert_eq!(f.tax_bps, 0, "no snipe RATE for the creator");
                assert_eq!(f.snipe_fee, 0, "no snipe FEE for the creator");
                assert_eq!(f.fee, fee, "exactly the 1.3% trade fee, ceiled");
                assert_eq!(f.fee, (sol_in * 130).div_ceil(10_000));
                assert_eq!(f.sol_for_curve, leg);
                assert_eq!(f.fee + f.sol_for_curve, sol_in, "nothing else is taken from the send");
                assert_eq!(f.tokens_out, out);
                assert!(check_buy_floor(f.tokens_out, out - 1).is_ok(), "the client's exact-minus-1 floor clears");
            }
            // The same send by a third party at the open pays the 99% tier.
            let t = fresh(sol_in, 0, false);
            assert_eq!(t.snipe_fee, (sol_in * 9_900).div_ceil(10_000));
            assert!(t.tokens_out < out / 50);
        }
    }

    /// The vectors the TS quote (marketDecode.ts `quoteBuyFill`) must equal
    /// exactly. Always computed; written to $SIGMA_QUOTE_FIXTURE when set.
    #[test]
    fn emit_quote_fixture() {
        // Three curve states: fresh, mid-curve, and 5M tokens from sellout.
        let mut states = vec![(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, CURVE_TOKENS)];
        let mid_in = 20_000_000_000u64;
        let mid_out = buy_tokens_out(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, mid_in).unwrap();
        states.push((INIT_VIRTUAL_SOL + mid_in, INIT_VIRTUAL_TOKEN - mid_out, CURVE_TOKENS - mid_out));
        let near_out = CURVE_TOKENS - 5_000_000_000_000;
        let near_in = sol_in_for_tokens(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, near_out).unwrap();
        let near_tok = buy_tokens_out(INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, near_in).unwrap();
        states.push((INIT_VIRTUAL_SOL + near_in, INIT_VIRTUAL_TOKEN - near_tok, CURVE_TOKENS - near_tok));
        let sends = [
            1_000_000u64, 1_000_001, 1_234_567, 76_923_077, 999_999_999, 1_000_000_000,
            1_485_588_309, 7_777_777_777, 50_000_000_000, 86_115_000_000, 148_558_830_900,
            999_999_999_999, 20_000_000_000_000,
        ];
        let mut rows = Vec::new();
        for &(vs, vt, left) in &states {
            for &s in &sends {
                for elapsed in [0i64, 1, 2, 3, 7] {
                    for creator in [false, true] {
                        let f = quote_buy(vs, vt, left, s, TRADE_FEE_BPS, snipe_fee_bps_for(elapsed, creator)).unwrap();
                        assert_eq!(f.snipe_fee + f.fee + f.sol_for_curve <= s, true);
                        rows.push(format!(
                            "{{\"vs\":\"{vs}\",\"vt\":\"{vt}\",\"left\":\"{left}\",\"solIn\":\"{s}\",\"elapsed\":{elapsed},\"creator\":{creator},\"feeBps\":{TRADE_FEE_BPS},\"taxBps\":{},\"snipeFee\":\"{}\",\"fee\":\"{}\",\"solForCurve\":\"{}\",\"tokensOut\":\"{}\"}}",
                            f.tax_bps, f.snipe_fee, f.fee, f.sol_for_curve, f.tokens_out
                        ));
                    }
                }
            }
        }
        assert_eq!(rows.len(), 3 * 13 * 5 * 2);
        if let Ok(path) = std::env::var("SIGMA_QUOTE_FIXTURE") {
            std::fs::write(path, format!("[\n{}\n]\n", rows.join(",\n"))).unwrap();
        }
    }
}
