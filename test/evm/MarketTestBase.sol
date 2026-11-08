// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaFeeSplit} from "../../contracts/evm/SigmaFeeSplit.sol";
import {SigmaCurveMath} from "../../contracts/evm/SigmaCurveMath.sol";

/// Shared plumbing for every suite that runs against the per-token venue:
/// SigmaLaunchFactory (creates, admin, the shared constants) + one SigmaMarket
/// per token (trading, claims, graduation, the kept `markets` / `splits` ABI) +
/// SigmaMarketLens (the pre-trade quotes).
///
/// ── WHAT MOVED WHERE, FOR A SUITE PORTED FROM SigmaBondingCurve ──
///   curve.createLaunchSplit / launchAndBuySplit / createBagworkLaunch /
///   launchAndBuyBagwork, launchCount, marketCount, admin + timelock,
///   setPaused, setGoldFactory, setBagworkConfig, the fee and curve
///   constants                                       -> factory (same ABI)
///   curve.buy / sell / graduate / migrate / migrateStalled /
///   sweepStalledReserve / claim / claimTo / claimable / markets / splits /
///   twapPrice / curveSpot / isBagwork               -> mkt(token) (same ABI)
///   curve.quoteBuy / quoteBuyFor / quoteSell        -> lens (same ABI)
///   curve.marketGraduationFeeBps(token)             -> mkt(token).graduationFeeBps()
///   curve.syncPoolTreasury(pool) [authority]        -> mkt(token).syncPoolTreasury() [anyone]
///   curve.feeCut / buyTokensOut / ... (pure)        -> SigmaFeeSplit / SigmaCurveMath
///   claimable is PER MARKET now: a recipient's balance on one market is
///   not visible on another.
abstract contract MarketTestBase is Test {
    /// The shared curve's eight constructor arguments, in its order.
    function _newFactory(
        address authority,
        address treasury,
        uint256 initVirtualQuote,
        uint256 minBuyQuote,
        uint16 graduationFeeBps,
        bool snipeTaxToLp,
        address bigRedFactory,
        address poolFactory
    ) internal returns (SigmaLaunchFactory) {
        return new SigmaLaunchFactory(
            authority, treasury, initVirtualQuote, minBuyQuote, graduationFeeBps, snipeTaxToLp, bigRedFactory, poolFactory
        );
    }

    /// The market a factory registered for `token`; fails the test if none.
    function _mkt(SigmaLaunchFactory f, address token) internal view returns (SigmaMarket m) {
        address a = f.marketOf(token);
        require(a != address(0), "MarketTestBase: no market registered for token");
        m = SigmaMarket(a);
    }

    function _lens(SigmaLaunchFactory f) internal returns (SigmaMarketLens) {
        return new SigmaMarketLens(address(f));
    }

    /// The `markets(token)` tuple, by name (the market keeps the curve's
    /// 18-component order; this saves every suite destructuring it).
    struct MarketView {
        address token;
        address creator;
        uint256 virtualQuote;
        uint256 virtualToken;
        uint256 realQuoteReserves;
        uint256 realTokenReserves;
        uint256 lpReservedTokens;
        uint256 lpFeeReserve;
        uint256 protocolFeeReserve;
        uint256 lpReservedQuote;
        uint64 createdAt;
        address bigRed;
        bool graduated;
        bool finalized;
        bool migrated;
        uint64 lastActivityAt;
        address pool;
        uint64 tradingStartsAt;
    }

    /// Decoded straight into the struct (every field is a static type, so the
    /// tuple's ABI encoding IS the struct's): destructuring 18 components
    /// runs out of stack under via-IR.
    function _view(SigmaMarket m) internal view returns (MarketView memory v) {
        (bool ok, bytes memory ret) = address(m).staticcall(abi.encodeCall(SigmaMarket.markets, (m.token())));
        require(ok, "MarketTestBase: markets(token) reverted");
        v = abi.decode(ret, (MarketView));
    }

    // The shared pure math, for suites that called it on the curve.
    function _feeCut(uint256 amount, uint16 bps) internal pure returns (uint256) {
        return SigmaFeeSplit.feeCut(amount, bps);
    }

    function _buyTokensOut(uint256 vs, uint256 vt, uint256 q) internal pure returns (uint256) {
        return SigmaCurveMath.buyTokensOut(vs, vt, q);
    }

    function _sellQuoteOut(uint256 vs, uint256 vt, uint256 t) internal pure returns (uint256) {
        return SigmaCurveMath.sellQuoteOut(vs, vt, t);
    }
}
