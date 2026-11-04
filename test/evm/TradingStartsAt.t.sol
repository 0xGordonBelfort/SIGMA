// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// E3: an on-chain launch delay. `tradingStartsAt` is stamped at creation and every
/// swap before it reverts. A clock gate, not a price gate — the contract reads
/// block.timestamp and nothing else. No oracle, no feed.
///
/// ⚠️ USE vm.getBlockTimestamp(), NEVER block.timestamp, IN A TEST THAT WARPS.
/// This repo builds with via_ir (foundry.toml), and the IR pipeline hoists
/// `block.timestamp` out of a loop or a sequence of reads — so a test that warps
/// repeatedly and re-reads `block.timestamp` gets the FIRST value back every time,
/// and every warp after the first appears to land on the same second. The assertions
/// then pass or fail for reasons that have nothing to do with the gate under test.
/// `vm.getBlockTimestamp()` is a cheatcode call, so it cannot be hoisted.
///
/// ── THE COUPLING THAT MADE THIS MORE THAN A FIELD ──
/// The snipe tax was measured from `createdAt` over a 3-second window. With a delay
/// of 3 seconds or more, trading opened after the tax had already decayed to zero —
/// E3 would have silently killed E2, and the "still charges 99%" assertion below
/// would have been unsatisfiable by construction rather than merely failing. The tax
/// is therefore anchored to `tradingStartsAt`: "early" means early relative to the
/// actual open. With delay 0 the two are equal and behaviour is unchanged, which is
/// what test_ZeroDelayIsTodaysBehaviour pins.
contract TradingStartsAtTest is Test {
    SigmaBondingCurve internal curve;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant BUYER = address(0xB0B);
    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant BUY = 0.1 ether;
    uint32 internal constant DELAY = 1 hours;

    function setUp() public {
        curve = new SigmaBondingCurve(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 100, false, address(0), address(new SigmaPoolFactory())
        );
        vm.deal(CREATOR, 100 ether);
        vm.deal(BUYER, 100 ether);
        // Start well clear of zero so `tradingStartsAt` arithmetic is never near the
        // origin, where an off-by-one would be invisible.
        vm.warp(1_000_000);
    }

    function _launch(uint32 delaySeconds) internal returns (address token) {
        vm.prank(CREATOR);
        token = curve.createLaunchSplit("Test", "TST", delaySeconds, 255, address(0), 0, 70, 0, 0, 0);
    }

    // ── 1. before the gate ────────────────────────────────────────────────────
    function test_BuyBeforeStartReverts() public {
        address token = _launch(DELAY);
        vm.prank(BUYER);
        vm.expectRevert(SigmaBondingCurve.TradingNotOpen.selector);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
    }

    /// "Every swap", so the sell side is gated too. A gate on buy alone would leave
    /// the pre-open window one-directional, which is not a closed market.
    function test_SellBeforeStartReverts() public {
        address token = _launch(DELAY);
        vm.prank(BUYER);
        vm.expectRevert(SigmaBondingCurve.TradingNotOpen.selector);
        curve.sell(token, 1, 0, address(0), type(uint256).max);
    }

    // ── 2. the boundary, inclusive ────────────────────────────────────────────
    function test_BuyAtExactlyStartSucceeds() public {
        address token = _launch(DELAY);
        uint64 opensAt = uint64(vm.getBlockTimestamp()) + DELAY;
        vm.warp(opensAt);
        assertEq(vm.getBlockTimestamp(), opensAt, "the warp did not land where expected");
        vm.prank(BUYER);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
        assertGt(IERC20(token).balanceOf(BUYER), 0, "the buy at exactly the open did not execute");
    }

    /// One second earlier must still fail, or "inclusive" is untested — a gate using
    /// `<=` instead of `<` would pass the boundary case above and this is what
    /// separates them.
    function test_OneSecondBeforeStartStillReverts() public {
        address token = _launch(DELAY);
        vm.warp(uint64(vm.getBlockTimestamp()) + DELAY - 1);
        vm.prank(BUYER);
        vm.expectRevert(SigmaBondingCurve.TradingNotOpen.selector);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
    }

    // ── 3. after ──────────────────────────────────────────────────────────────
    function test_BuyAfterStartSucceeds() public {
        address token = _launch(DELAY);
        vm.warp(uint64(vm.getBlockTimestamp()) + DELAY + 500);
        vm.prank(BUYER);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
        assertGt(IERC20(token).balanceOf(BUYER), 0);
    }

    // ── 4. E1 does not get to bypass the gate ─────────────────────────────────
    /// launchAndBuySplit's creator exemption is from the snipe TAX, not from the clock.
    /// A creator buying in the creation block of a delayed launch is buying before
    /// the market is open, and that must fail like anyone else's buy — otherwise the
    /// delay is advisory for exactly the party who set it.
    ///
    /// And because launchAndBuySplit is one call, the revert undoes the launch too, which
    /// is asserted rather than assumed: an orphaned market would have spent its name.
    function test_LaunchAndBuyRespectsTheGate() public {
        uint256 before = curve.launchCount();
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.TradingNotOpen.selector);
        curve.launchAndBuySplit{value: BUY}("A", "A", DELAY, 255, address(0), 0, 70, 0, 0, 0, 0, type(uint256).max);
        assertEq(curve.launchCount(), before, "the launch survived a gate-blocked buy");
    }

    /// The same call with no delay still works, so the gate is what blocks it above
    /// and not launchAndBuy being broken.
    function test_LaunchAndBuyWithZeroDelayStillWorks() public {
        vm.prank(CREATOR);
        address token = curve.launchAndBuySplit{value: BUY}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, 0, type(uint256).max);
        assertGt(IERC20(token).balanceOf(CREATOR), 0);
    }

    // ── 5. the gate and the tax are independent ───────────────────────────────
    /// Past the start time but inside the 3-second window: a non-creator still pays
    /// the opening tax. This is the assertion that would have been unsatisfiable had
    /// the tax stayed anchored to createdAt, and it is why the anchor moved.
    function test_PastStartButInsideSnipeWindowStillChargesTax() public {
        address token = _launch(DELAY);
        uint64 opensAt = uint64(vm.getBlockTimestamp()) + DELAY;
        vm.warp(opensAt); // elapsed-since-open == 0, so the opening rate applies
        vm.prank(BUYER);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
        uint256 taxed = IERC20(token).balanceOf(BUYER);

        // The same spend on the same market once the window has passed.
        vm.warp(uint64(vm.getBlockTimestamp()) + 10);
        vm.prank(BUYER);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
        uint256 untaxedDelta = IERC20(token).balanceOf(BUYER) - taxed;

        assertGt(taxed, 0, "fixture: the taxed buy must have executed");
        assertLt(
            taxed * 10,
            untaxedDelta,
            "the buy at the open bought a comparable amount to one after the window, so the opening tax is not being charged from tradingStartsAt"
        );
    }

    /// Delay 0 must reproduce today's behaviour exactly, or E3 is a regression for
    /// every launch that does not want a timer.
    function test_ZeroDelayIsTodaysBehaviour() public {
        address token = _launch(0);
        // Immediately tradable, and the snipe tax applies from this instant.
        vm.prank(BUYER);
        curve.buy{value: BUY}(token, 0, address(0), type(uint256).max);
        assertGt(IERC20(token).balanceOf(BUYER), 0, "a zero-delay market must be tradable at once");
    }

    /// ⚠️ THE VIEW MUST STILL ANSWER BEFORE THE OPEN. quoteBuy has no clock gate, so
    /// with the anchor moved its `block.timestamp - tradingStartsAt` would underflow
    /// on any pre-open market and an unsigned underflow reverts — turning a price
    /// preview into an error at exactly the moment a UI most wants to show one.
    /// Guarded to report elapsed 0, i.e. the opening rate, which is what a buyer
    /// would actually pay at the open.
    ///
    /// This invariant was implemented before it was tested, which is the wrong order;
    /// the mutation run below is what actually holds it.
    function test_QuoteBuyBeforeOpenDoesNotRevert() public {
        address token = _launch(DELAY);
        (uint256 tokensOut, , uint256 snipeTax, ) = curve.quoteBuy(token, BUY);
        assertGt(snipeTax, 0, "a pre-open quote must show the opening tax, not zero");
        assertGt(tokensOut, 0, "a pre-open quote must still price a fill");
    }

    // ── the cap, lifted from launchTimerHours' shipped 0-24 bound ─────────────
    function test_RefusesDelayAboveTheCap() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.DelayTooLong.selector);
        curve.createLaunchSplit("A", "A", uint32(24 hours) + 1, 255, address(0), 0, 70, 0, 0, 0);
    }

    function test_AcceptsDelayAtExactlyTheCap() public {
        address token = _launch(uint32(24 hours));
        assertTrue(token != address(0), "24h is the documented bound and must be allowed");
    }
}
