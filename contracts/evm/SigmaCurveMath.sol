// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaFeeSplit} from "./SigmaFeeSplit.sol";

/// @title SigmaCurveMath
/// @notice The constant-product curve over virtual reserves, its token-side
///         constants, the snipe-tax schedule and the clamped-fill pricing of a
///         buy. Inlined (internal only). Mirrors programs/sigma-launchpad
///         curve.rs / constants.rs at 1e18; see SigmaBondingCurve's CURVE SHAPE
///         note for why the shape is shared and the quote scale is not.
///
/// ⚠️ EVERY ROUNDING RUNS IN THE CURVE'S FAVOUR (review 2026-11-01, #5/#6):
/// the forward helpers CEIL the new reserve, so k never decreases;
/// `quoteInForTokens` and `grossUp` are the exact smallest inputs under that.
library SigmaCurveMath {
    error MathError();

    // ── Token side (constants.rs at 1e18) ──
    uint256 internal constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint256 internal constant INIT_VIRTUAL_TOKEN = 1_073_000_000e18;
    uint256 internal constant CURVE_TOKENS = 793_100_000e18;
    uint256 internal constant LP_RESERVED_TOKENS = TOTAL_SUPPLY - CURVE_TOKENS;

    /// Graduation as a ratio of the virtual quote reserve: 85/30
    /// (GRADUATION_SOL_THRESHOLD / INIT_VIRTUAL_SOL). Graduation fires at
    /// SELLOUT, whose raise is fixed by the two token constants above, so the
    /// raise is always initVirtualQuote × 85/30 (founder 2026-11-06: the
    /// threshold stays this fixed ratio on every quote).
    uint256 internal constant GRADUATION_NUM = 85;
    uint256 internal constant GRADUATION_DEN = 30;

    // ── Snipe tax: 99%, halving each tier, hard zero at the window ──
    uint16 internal constant SNIPE_TAX_OPENING_BPS = 9_900;
    uint32 internal constant SNIPE_TAX_WINDOW = 3 seconds;
    uint32 internal constant SNIPE_TAX_HALF_LIFE = 1 seconds;

    /// out = vt - ceil(k / (vs + dQuote)).
    function buyTokensOut(uint256 vs, uint256 vt, uint256 quoteForCurve) internal pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVs = vs + quoteForCurve;
        uint256 newVt = (k + newVs - 1) / newVs; // ceilDiv: the curve keeps the dust
        return vt - newVt;
    }

    /// Smallest quote that buys AT LEAST `tokensOut` (curve.rs:58-78).
    function quoteInForTokens(uint256 vs, uint256 vt, uint256 tokensOut) internal pure returns (uint256) {
        uint256 targetVt = vt - tokensOut;
        if (targetVt == 0) revert MathError();
        uint256 k = vs * vt;
        uint256 newVs = (k + targetVt - 1) / targetVt; // ceilDiv
        return newVs - vs;
    }

    /// Smallest fee-inclusive amount whose net is at least `net` (curve.rs:85-98).
    function grossUp(uint256 net, uint16 bps) internal pure returns (uint256) {
        uint256 denom = SigmaFeeSplit.BPS_DENOMINATOR - bps;
        if (denom == 0) revert MathError();
        return (net * SigmaFeeSplit.BPS_DENOMINATOR + denom - 1) / denom; // ceilDiv
    }

    /// out = vs - ceil(k / (vt + dTok)).
    function sellQuoteOut(uint256 vs, uint256 vt, uint256 tokensIn) internal pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVt = vt + tokensIn;
        uint256 newVs = (k + newVt - 1) / newVt; // ceilDiv: the curve keeps the dust
        return vs - newVs;
    }

    /// Snipe tax in bps `elapsed` seconds after the open, with `step` seconds
    /// per tier: 9900, 4950, 2475, then 0 from the window on.
    function snipeTaxBps(uint64 elapsed, uint256 step) internal pure returns (uint16) {
        if (elapsed >= SNIPE_TAX_WINDOW * step) return 0;
        uint256 halvings = elapsed / (SNIPE_TAX_HALF_LIFE * step);
        return uint16(uint256(SNIPE_TAX_OPENING_BPS) >> halvings);
    }

    /// Seconds per snipe-tax tier for a chain id: 12 on Ethereum and its
    /// testnets, 2 on Base, 1 everywhere else (Solana's schedule). Mirrored by
    /// scripts/evm/chainTargets.ts `snipeTaxStepSeconds`.
    function snipeStepFor(uint256 chainId) internal pure returns (uint32) {
        if (chainId == 1 || chainId == 11155111 || chainId == 17000 || chainId == 560048) return 12;
        if (chainId == 8453 || chainId == 84532) return 2;
        return 1;
    }

    /// What a buy of `quoteIn` executes as.
    struct BuyFill {
        uint256 tokensOut;
        uint256 fee;
        uint256 snipeTax;
        uint256 quoteForCurve;
        uint256 refund;
    }

    /// THE ONE PRICING OF A BUY, shared by the trade and its quote so the two
    /// cannot drift: snipe tax off the gross, then the 1.30% fee, then the
    /// curve — and A CLAMPED FILL COSTS A CLAMPED PRICE. When the fill would
    /// exceed what the curve holds, the curve is inverted for the clamped
    /// amount, the fee re-cut from what is charged, and THE SNIPE TAX
    /// RE-DERIVED ON THE EXECUTED AMOUNT (the tax on refunded wei is never
    /// kept). Conservation: quoteForCurve + fee + snipeTax + refund == quoteIn.
    function priceBuy(uint256 vq, uint256 vt, uint256 realTokens, uint256 quoteIn, uint16 taxBps)
        internal
        pure
        returns (BuyFill memory f)
    {
        f.snipeTax = taxBps == 0 ? 0 : SigmaFeeSplit.feeCut(quoteIn, taxBps);
        uint256 afterTax = quoteIn - f.snipeTax;
        f.fee = SigmaFeeSplit.feeCut(afterTax, SigmaFeeSplit.TRADE_FEE_BPS);
        f.quoteForCurve = afterTax - f.fee;
        f.tokensOut = buyTokensOut(vq, vt, f.quoteForCurve);
        if (f.tokensOut > realTokens) {
            f.tokensOut = realTokens;
            uint256 needed = quoteInForTokens(vq, vt, f.tokensOut);
            uint256 charged = grossUp(needed, SigmaFeeSplit.TRADE_FEE_BPS);
            if (charged > afterTax) charged = afterTax;
            f.fee = SigmaFeeSplit.feeCut(charged, SigmaFeeSplit.TRADE_FEE_BPS);
            f.quoteForCurve = charged - f.fee;
            uint256 executedGross = taxBps == 0 ? charged : grossUp(charged, taxBps);
            if (executedGross > quoteIn) executedGross = quoteIn;
            f.snipeTax = executedGross - charged;
            f.refund = quoteIn - executedGross;
        }
    }
}
