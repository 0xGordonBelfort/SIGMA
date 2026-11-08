// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Review 2026-11-04 — EVM parity with this week's Solana launchpad fixes:
///   1. creator snipe-tax exemption on EVERY creator buy (Solana curve.rs:192)
///   2. MinTokensOutZero (Solana 6114), after the clamp re-pricing
///   3. per-chain snipe-tax step + step-aligned open (Ethereum 12 s, Base 2 s)
///   4. atomic launch-and-buy on every launch path, delayed included
///
/// Ported from the shared SigmaBondingCurve to the per-token venue: creates
/// and admin on SigmaLaunchFactory, trades on each token's SigmaMarket
/// (`m(t)`), quotes on a SigmaMarketLens per factory (`lensOf(c)`). The snipe
/// step is now a per-MARKET immutable fixed by the chain id at create.
contract ParityFixesTest is MarketTestBase {
    SigmaLaunchFactory internal curve;
    SigmaBagworkFactory internal bagFactory;

    address internal constant AUTH = address(0xA11CE);
    address internal constant TRE = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant SNIPER = address(0x5171E);
    uint256 internal constant VQ = 1.5 ether;
    uint256 internal constant BUY = 0.1 ether;
    uint256 internal constant MAX = type(uint256).max;

    function setUp() public {
        curve = _deploy();
        vm.deal(CREATOR, 1000 ether);
        vm.deal(SNIPER, 1000 ether);
    }

    /// factory -> its lens; token -> its market. Cached so `m(t)` / `lensOf(c)`
    /// are plain storage reads: an external `marketOf` call would consume a
    /// pending vm.prank / vm.expectRevert meant for the trade itself.
    mapping(address => SigmaMarketLens) internal _lensOf;
    mapping(address => SigmaMarket) internal _markets;

    function _deploy() internal returns (SigmaLaunchFactory c) {
        c = _newFactory(AUTH, TRE, VQ, 1 wei, 0, true, address(0), address(new SigmaPoolFactory()));
        _lensOf[address(c)] = _lens(c);
        bagFactory = new SigmaBagworkFactory();
        vm.prank(AUTH);
        c.setBagworkConfig(address(bagFactory));
    }

    function lensOf(SigmaLaunchFactory c) internal view returns (SigmaMarketLens) {
        return _lensOf[address(c)];
    }

    function _reg(SigmaLaunchFactory c, address t) internal returns (address) {
        _markets[t] = _mkt(c, t);
        return t;
    }

    function m(address t) internal view returns (SigmaMarket mk) {
        mk = _markets[t];
        require(address(mk) != address(0), "test: market not registered");
    }

    function _launch(SigmaLaunchFactory c, uint32 delay) internal returns (address t) {
        vm.prank(CREATOR);
        t = _reg(c, c.createLaunchSplit("P", "P", delay, 255, address(0), 0, 70, 0, 0, 0));
    }

    function _buy(SigmaLaunchFactory, address who, address t, uint256 amt) internal returns (uint256 got) {
        SigmaMarket mk = m(t);
        uint256 b = IERC20(t).balanceOf(who);
        vm.prank(who);
        mk.buy{value: amt}(t, 1, address(0), MAX);
        got = IERC20(t).balanceOf(who) - b;
    }

    function _lastWord(bytes memory b) internal pure returns (bytes32 w) {
        uint256 n = b.length;
        assembly {
            w := mload(add(b, n))
        }
    }

    /* ── 1. creator exemption ─────────────────────────────────────────────── */

    /// The reference fill: the same send on a fresh curve, window over, untaxed.
    function _untaxedFill(uint256 amt) internal returns (uint256) {
        address r = _launch(curve, 0);
        vm.warp(vm.getBlockTimestamp() + 3);
        uint256 got = _buy(curve, SNIPER, r, amt);
        vm.warp(vm.getBlockTimestamp() - 3);
        return got;
    }

    function test_CreatorPlainBuyExemptAt0123() public {
        uint256 ref = _untaxedFill(BUY);
        for (uint64 e = 0; e <= 3; e++) {
            address t = _launch(curve, 0);
            vm.warp(vm.getBlockTimestamp() + e);
            (,, uint256 qTax,) = lensOf(curve).quoteBuyFor(t, BUY, CREATOR);
            assertEq(qTax, 0, "creator quoted a snipe tax");
            assertEq(_buy(curve, CREATOR, t, BUY), ref, "creator fill differs from the untaxed fill");
            vm.warp(vm.getBlockTimestamp() - e);
        }
    }

    function test_ThirdPartyStillPaysTheSchedule() public {
        uint16[4] memory bps = [uint16(9900), 4950, 2475, 0];
        for (uint64 e = 0; e <= 3; e++) {
            address t = _launch(curve, 0);
            vm.warp(vm.getBlockTimestamp() + e);
            (uint256 qOut,, uint256 qTax,) = lensOf(curve).quoteBuy(t, BUY);
            (uint256 qOut2,, uint256 qTax2,) = lensOf(curve).quoteBuyFor(t, BUY, SNIPER);
            assertEq(qTax, (BUY * bps[e] + 9999) / 10000, "tier");
            assertEq(qTax2, qTax);
            assertEq(qOut2, qOut);
            assertEq(_buy(curve, SNIPER, t, BUY), qOut, "third-party quote != fill");
            vm.warp(vm.getBlockTimestamp() - e);
        }
    }

    function test_CreatorExemptOnDelayedOpen_PlainBuy() public {
        uint256 ref = _untaxedFill(BUY);
        address t = _launch(curve, 600);
        vm.warp(vm.getBlockTimestamp() + 600);
        assertEq(_buy(curve, CREATOR, t, BUY), ref, "delayed-open creator buy taxed");
        // a third party at the same second pays 99%
        (,, uint256 tax,) = lensOf(curve).quoteBuy(t, BUY);
        assertEq(tax, (BUY * 9900 + 9999) / 10000);
    }

    function test_BagworkCreatorExempt() public {
        vm.prank(CREATOR);
        address t = _reg(curve, curve.createBagworkLaunch("B", "B", 0, 0, 300, 0));
        (uint256 qOut,, uint256 qTax,) = lensOf(curve).quoteBuyFor(t, BUY, CREATOR);
        assertEq(qTax, 0);
        assertEq(_buy(curve, CREATOR, t, BUY), qOut, "bagwork creator: quote (net of token tax) != fill");
        (,, uint256 tTax,) = lensOf(curve).quoteBuy(t, BUY);
        assertGt(tTax, 0, "third party on the same bagwork market is still taxed");
    }

    function test_QuoteForCreatorEqualsActual_OnClamp() public {
        address t = _launch(curve, 0);
        (uint256 qOut, uint256 qFee, uint256 qTax, uint256 qRefund) = lensOf(curve).quoteBuyFor(t, 50 ether, CREATOR);
        assertEq(qOut, curve.CURVE_TOKENS(), "50 ETH should exhaust the curve");
        assertEq(qTax, 0);
        uint256 bal = CREATOR.balance;
        vm.prank(CREATOR);
        m(t).buy{value: 50 ether}(t, qOut, address(0), MAX);
        assertEq(IERC20(t).balanceOf(CREATOR), qOut);
        assertEq(bal - CREATOR.balance, 50 ether - qRefund, "refund differs from quote");
        assertGt(qFee, 0);
    }

    /* ── 2. zero floor ────────────────────────────────────────────────────── */

    function test_ZeroFloorRevertsOnBuy() public {
        address t = _launch(curve, 0);
        vm.prank(SNIPER);
        vm.expectRevert(SigmaMarket.MinTokensOutZero.selector);
        m(t).buy{value: BUY}(t, 0, address(0), MAX);
    }

    function test_ZeroFloorRevertsOnLaunchAndBuySplit_AndUndoesCreate() public {
        uint256 n = curve.marketCount();
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.MinTokensOutZero.selector);
        curve.launchAndBuySplit{value: BUY}("Z", "Z", 0, 255, address(0), 0, 70, 0, 0, 0, 0, MAX);
        assertEq(curve.marketCount(), n);
    }

    function test_ZeroFloorRevertsOnLaunchAndBuyBagwork_AndUndoesCreate() public {
        uint256 n = curve.marketCount();
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.MinTokensOutZero.selector);
        curve.launchAndBuyBagwork{value: BUY}("Z", "Z", 0, 0, 100, 0, 0, MAX);
        assertEq(curve.marketCount(), n);
    }

    /// Ordering matches Solana: nothing deliverable is InsufficientCurveTokens even with a zero floor.
    function test_ZeroFloorOrdering_InsufficientFirst() public {
        address t = _launch(curve, 0);
        vm.warp(vm.getBlockTimestamp() + 3);
        _buy(curve, SNIPER, t, 50 ether); // sells out
        vm.prank(SNIPER);
        vm.expectRevert(SigmaMarket.InsufficientCurveTokens.selector);
        m(t).buy{value: BUY}(t, 0, address(0), MAX);
    }

    function test_ClampedFill_FloorExactMinus1AndExactPass_PlusOneFails() public {
        vm.warp(vm.getBlockTimestamp() + 0);
        for (uint256 k = 0; k < 3; k++) {
            address t = _launch(curve, 0);
            vm.warp(vm.getBlockTimestamp() + 2); // 2475 tier, taxed clamp
            (uint256 out,,,) = lensOf(curve).quoteBuy(t, 50 ether);
            uint256 floor = k == 0 ? out - 1 : (k == 1 ? out : out + 1);
            vm.prank(SNIPER);
            if (k == 2) vm.expectRevert(SigmaMarket.SlippageExceeded.selector);
            m(t).buy{value: 50 ether}(t, floor, address(0), MAX);
            vm.warp(vm.getBlockTimestamp() - 2);
        }
    }

    /* ── 3. per-chain snipe step ──────────────────────────────────────────── */

    function _chainCurve(uint256 id) internal returns (SigmaLaunchFactory c) {
        vm.chainId(id);
        c = _deploy();
    }

    function _assertTiers(SigmaLaunchFactory c, uint64 step) internal {
        address t = _launch(c, 0);
        uint16[4] memory bps = [uint16(9900), 4950, 2475, 0];
        for (uint64 k = 0; k < 4; k++) {
            vm.warp(vm.getBlockTimestamp() + (k == 0 ? 0 : step));
            vm.roll(vm.getBlockNumber() + 1);
            (,, uint256 tax,) = lensOf(c).quoteBuy(t, BUY);
            assertEq(tax, (BUY * bps[k] + 9999) / 10000, "tier on this chain");
        }
    }

    function test_Ethereum_OneTierPerSlot() public {
        SigmaLaunchFactory c = _chainCurve(1);
        // The step is a per-market immutable, fixed by the chain id at create.
        assertEq(uint256(m(_launch(c, 0)).snipeTaxStep()), 12);
        _assertTiers(c, 12);
    }

    /// The defect: delay 30 on 12 s slots used to put the first block at +36, elapsed 6, NO tax.
    function test_Ethereum_UnalignedDelayIsRoundedToTheSlot() public {
        SigmaLaunchFactory c = _chainCurve(1);
        vm.warp(1_800_000_000 - (1_800_000_000 % 12)); // slot-aligned creation block
        address t = _launch(c, 30);
        // tradingStartsAt is the LAST word of the markets() tuple (verify-indexer pins it last).
        (bool ok, bytes memory ret) = address(m(t)).staticcall(abi.encodeWithSignature("markets(address)", t));
        require(ok);
        uint64 opens = uint64(uint256(_lastWord(ret)));
        assertEq(opens, uint64(vm.getBlockTimestamp()) + 36, "open not rounded up to a slot");
        vm.warp(opens);
        (,, uint256 tax,) = lensOf(c).quoteBuy(t, 1 ether);
        assertGt(tax, 0.98 ether, "first post-open block must pay the 99% tier");
        vm.prank(SNIPER);
        m(t).buy{value: 1 ether}(t, 1, address(0), MAX);
        vm.warp(opens + 12);
        (,, tax,) = lensOf(c).quoteBuy(t, 1 ether);
        assertEq(tax, (uint256(1 ether) * 4950 + 9999) / 10000, "second block 49.5%");
    }

    function test_Base_OneTierPerBlock() public {
        SigmaLaunchFactory c = _chainCurve(8453);
        // The step is a per-market immutable, fixed by the chain id at create.
        assertEq(uint256(m(_launch(c, 0)).snipeTaxStep()), 2);
        _assertTiers(c, 2);
        vm.warp(1_800_000_000);
        address t = _launch(c, 3); // odd delay -> rounded to 4
        vm.warp(vm.getBlockTimestamp() + 4);
        (,, uint256 tax,) = lensOf(c).quoteBuy(t, BUY);
        assertEq(tax, (BUY * 9900 + 9999) / 10000);
    }

    function test_FastChains_SolanaSchedule() public {
        uint256[4] memory ids = [uint256(56), 97, 4663, 31337];
        for (uint256 i = 0; i < ids.length; i++) {
            SigmaLaunchFactory c = _chainCurve(ids[i]);
            // The step is a per-market immutable, fixed by the chain id at create.
            assertEq(uint256(m(_launch(c, 0)).snipeTaxStep()), 1);
            _assertTiers(c, 1);
            address t = _launch(c, 7);
            assertEq(_opensAtOf(c, t), uint64(vm.getBlockTimestamp()) + 7, "fast chain open must not be rounded");
        }
    }

    function _opensAtOf(SigmaLaunchFactory, address t) internal view returns (uint64) {
        (bool ok, bytes memory ret) = address(m(t)).staticcall(abi.encodeWithSignature("markets(address)", t));
        require(ok);
        return uint64(uint256(_lastWord(ret)));
    }

    /// Ethereum creator still exempt across the 36 s window.
    function test_Ethereum_CreatorExempt() public {
        SigmaLaunchFactory c = _chainCurve(1);
        address t = _launch(c, 0);
        vm.warp(vm.getBlockTimestamp() + 12);
        (,, uint256 tax,) = lensOf(c).quoteBuyFor(t, BUY, CREATOR);
        assertEq(tax, 0);
    }

    /* ── 4. atomic launch-and-buy ─────────────────────────────────────────── */

    function test_LaunchAndBuy_SameCall_ThirdPartySameBlockPays99() public {
        vm.prank(CREATOR);
        address t = curve.launchAndBuySplit{value: BUY}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, 1, MAX);
        // The creator's position exists in the SAME call that created the
        // token: there is no state in which the market exists and the creator
        // has not bought, so no transaction can be ordered in between.
        assertGt(IERC20(t).balanceOf(CREATOR), 0);
        (,, uint256 tax,) = lensOf(curve).quoteBuy(t, BUY);
        assertEq(tax, (BUY * 9900 + 9999) / 10000, "same-block sniper is not taxed at the opening tier");
    }

    function test_LaunchAndBuyBagwork_Delayed_MintsAtCreate_Exempt_GateHoldsForOthers() public {
        uint256 n = curve.marketCount();
        vm.prank(CREATOR);
        address t = _reg(curve, curve.launchAndBuyBagwork{value: BUY}("B", "B", 0, 0, 100, 900, 1, MAX));
        assertEq(curve.marketCount(), n + 1);
        uint256 held = IERC20(t).balanceOf(CREATOR);
        assertGt(held, 0);
        vm.prank(CREATOR);
        address ref = curve.launchAndBuyBagwork{value: BUY}("R", "R", 0, 0, 100, 0, 1, MAX);
        assertEq(held, IERC20(ref).balanceOf(CREATOR), "delayed creator buy taxed or priced off-open");
        vm.prank(SNIPER);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m(t).buy{value: BUY}(t, 1, address(0), MAX);
    }

    function test_LaunchAndBuyBagwork_FloorIsNetOfTokenTax() public {
        // quote for the creator on a twin market, then demand exactly that + 1
        vm.prank(CREATOR);
        address twin = _reg(curve, curve.createBagworkLaunch("T", "T", 0, 0, 300, 0));
        (uint256 net,,,) = lensOf(curve).quoteBuyFor(twin, BUY, CREATOR);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.SlippageExceeded.selector);
        curve.launchAndBuyBagwork{value: BUY}("X", "X", 0, 0, 300, 0, net + 1, MAX);
        vm.prank(CREATOR);
        address t = curve.launchAndBuyBagwork{value: BUY}("X", "X", 0, 0, 300, 0, net, MAX);
        assertEq(IERC20(t).balanceOf(CREATOR), net);
    }

    function test_LaunchAndBuy_WholeCurve_RefundsExcess() public {
        uint256 bal = CREATOR.balance;
        vm.prank(CREATOR);
        address t = curve.launchAndBuySplit{value: 100 ether}("W", "W", 600, 255, address(0), 0, 70, 0, 0, 0, 1, MAX);
        assertEq(IERC20(t).balanceOf(CREATOR), curve.CURVE_TOKENS());
        uint256 spent = bal - CREATOR.balance;
        assertLt(spent, 10 ether, "excess not refunded");
    }

    function test_LaunchAndBuy_DeadlineAndPauseStillApply() public {
        vm.prank(AUTH);
        curve.setPaused(true);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.Paused.selector);
        curve.launchAndBuyBagwork{value: BUY}("B", "B", 0, 0, 0, 0, 1, MAX);
        vm.prank(AUTH);
        curve.setPaused(false);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.Expired.selector);
        curve.launchAndBuyBagwork{value: BUY}("B", "B", 0, 0, 0, 0, 1, vm.getBlockTimestamp() - 1);
    }
}
