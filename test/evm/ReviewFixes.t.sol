// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {SigmaBagworkToken} from "../../contracts/evm/SigmaBagworkToken.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";

/// Regression tests for the EVM security review of 2026-11-01 (EVM-1..EVM-14).
/// The first eight are the review's proof-of-concept tests, inverted: each one
/// demonstrated the defect at ea096293 and now pins the fix. The rest cover the
/// new surfaces (timelock, two-step authority, deadlines, claimTo, TWAP).
contract ReviewFixesTest is Test {
    SigmaBondingCurve internal curve;
    SigmaPoolFactory internal poolFactory;

    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant CAROL = address(0xCA201);
    address internal constant NEW_AUTH = address(0x5AFE);
    address internal constant STRANGER = address(0x57);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 0.001 ether;
    uint256 internal constant MAX = type(uint256).max;

    function setUp() public {
        vm.warp(1_800_000_000);
        poolFactory = new SigmaPoolFactory();
        curve = new SigmaBondingCurve(
            address(this), TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(poolFactory)
        );
        curve.setBagworkConfig(address(new SigmaBagworkFactory()));
        curve.setGoldFactory(address(new SigmaGoldFactory()));
        vm.deal(ALICE, 1000 ether);
        vm.deal(BOB, 1000 ether);
        vm.deal(CAROL, 1000 ether);
        vm.deal(CREATOR, 1000 ether);
        vm.deal(STRANGER, 1000 ether);
    }

    receive() external payable {}

    /* ── fixtures ────────────────────────────────────────────────────────── */

    function _plain() internal returns (address t) {
        vm.prank(CREATOR);
        t = curve.createLaunchSplit("P", "P", 0, 255, address(0), 0, 70, 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _bagwork(uint16 taxBps) internal returns (address t) {
        vm.prank(CREATOR);
        t = curve.createBagworkLaunch("B", "B", 0, 0, taxBps, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _mkt(address t)
        internal
        view
        returns (uint256 vq, uint256 vt, uint256 rq, uint256 rt, uint256 protoRes, uint64 last)
    {
        (,, vq, vt, rq, rt,,, protoRes,,,,,,, last,,) = curve.markets(t);
    }

    function _buy(address who, address t, uint256 amount) internal {
        vm.prank(who);
        curve.buy{value: amount}(t, 1, address(0), MAX);
    }

    function _sell(address who, address t, uint256 amount) internal {
        vm.startPrank(who);
        IERC20(t).approve(address(curve), amount);
        curve.sell(t, amount, 0, address(0), MAX);
        vm.stopPrank();
    }

    /// Sell out the curve (a buy clamps to the remaining supply and refunds).
    function _sellOut(address t) internal {
        _buy(BOB, t, 50 ether);
        (,,, uint256 rt,,) = _mkt(t);
        assertEq(rt, 0, "fixture: sold out");
    }

    function _graduateAndMigrate(address t) internal returns (SigmaPool pool) {
        _sellOut(t);
        curve.graduate(t);
        pool = SigmaPool(payable(curve.migrate(t)));
    }

    function _schedule(bytes memory data) internal returns (bytes32 id) {
        id = curve.scheduleAdmin(data);
    }

    /* ══ PoC #13 → EVM-14: post-tax slippage, net quotes ═══════════════════ */

    function test_PoC13_BagworkBuy_SlippageIsPostTax_QuoteIsNet() public {
        address t = _bagwork(300);
        (uint256 quoted,,,) = curve.quoteBuy(t, 1 ether);
        uint256 snap = vm.snapshotState();

        vm.prank(ALICE);
        vm.expectRevert(SigmaBondingCurve.SlippageExceeded.selector);
        curve.buy{value: 1 ether}(t, quoted + 1, address(0), MAX);

        vm.revertToState(snap);
        vm.prank(ALICE);
        curve.buy{value: 1 ether}(t, quoted, address(0), MAX);
        assertEq(IERC20(t).balanceOf(ALICE), quoted, "quoteBuy is what lands in the wallet, net of the 3% tax");
    }

    function test_PoolBagworkBuy_SlippageIsPostTax_QuoteIsNet() public {
        address t = _bagwork(300);
        SigmaPool pool = _graduateAndMigrate(t);
        (uint256 quoted,) = pool.quoteSwapQuoteForToken(1 ether);
        uint256 snap = vm.snapshotState();

        vm.prank(ALICE);
        vm.expectRevert(SigmaPool.SlippageExceeded.selector);
        pool.swapQuoteForToken{value: 1 ether}(quoted + 1, address(0), MAX);

        vm.revertToState(snap);
        vm.prank(ALICE);
        uint256 out = pool.swapQuoteForToken{value: 1 ether}(quoted, address(0), MAX);
        assertEq(out, quoted, "the swap returns what was delivered");
        assertEq(IERC20(t).balanceOf(ALICE), quoted, "and the quote is net of the tax");
    }

    /* ══ PoC #06 → EVM-10: fees round up; no free dust trades ══════════════ */

    function test_PoC06_TinySell_PaysAFeeOrIsRefused() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        (uint256 vq, uint256 vt,,,,) = _mkt(t);
        uint256 tokensIn = (70 * vt) / vq; // ~70 wei gross
        (uint256 out, uint256 fee) = curve.quoteSell(t, tokensIn);
        assertGt(fee, 0, "a fee rounds UP: a 70-wei sell pays at least 1 wei");
        assertLt(out, 70);
        assertEq(curve.feeCut(1, 130), 1, "feeCut ceils");
        assertEq(curve.feeCut(10_000, 130), 130, "and is exact on round amounts");
    }

    /* ══ PoC #07 → EVM-11: dust sells do not reset the stall clock ═════════ */

    function test_PoC07_DustSell_DoesNotBlockTheSweep() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        (,,,,, uint64 lastBuy) = _mkt(t);
        vm.warp(vm.getBlockTimestamp() + 89 days);

        // A sell worth less than minBuyQuote: allowed, but not "activity".
        (uint256 vq, uint256 vt,,,,) = _mkt(t);
        uint256 dust = ((MIN_BUY / 2) * vt) / vq;
        _sell(ALICE, t, dust);
        (,,,,, uint64 last) = _mkt(t);
        assertEq(last, lastBuy, "a dust sell left the clock alone");

        // A 1-base-unit sell grosses zero quote: refused outright.
        vm.startPrank(ALICE);
        IERC20(t).approve(address(curve), 1);
        vm.expectRevert(SigmaBondingCurve.TradeTooSmall.selector);
        curve.sell(t, 1, 0, address(0), MAX);
        vm.stopPrank();

        vm.warp(vm.getBlockTimestamp() + 2 days);
        curve.sweepStalledReserve(t); // would revert NotStalled at ea096293
    }

    function test_RealSell_StillResetsTheStallClock() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        vm.warp(vm.getBlockTimestamp() + 89 days);
        _sell(ALICE, t, IERC20(t).balanceOf(ALICE) / 2);
        (,,,,, uint64 last) = _mkt(t);
        assertEq(last, vm.getBlockTimestamp(), "a sell of at least minBuyQuote is activity");
        vm.warp(vm.getBlockTimestamp() + 2 days);
        vm.expectRevert(SigmaBondingCurve.NotStalled.selector);
        curve.sweepStalledReserve(t);
    }

    /* ══ PoC #05 → EVM-10: curve rounding never shrinks k ══════════════════ */

    function test_PoC05_RoundingNeverFavoursTheTrader() public {
        address t = _plain();
        vm.startPrank(ALICE);
        IERC20(t).approve(address(curve), MAX);
        for (uint256 i = 1; i <= 50; i++) {
            (uint256 vq0, uint256 vt0,,,,) = _mkt(t);
            curve.buy{value: 0.0137 ether + i * 7919}(t, 1, address(0), MAX);
            (uint256 vq1, uint256 vt1,,,,) = _mkt(t);
            assertGe(vq1 * vt1, vq0 * vt0, "a buy never shrinks k");
            curve.sell(t, 1e18 + i * 104729, 0, address(0), MAX);
            (uint256 vq2, uint256 vt2,,,,) = _mkt(t);
            assertGe(vq2 * vt2, vq1 * vt1, "a sell never shrinks k");
        }
        vm.stopPrank();
    }

    /* ══ PoC #08 → EVM-12: graduation at sellout, nothing stranded ═════════ */

    function test_PoC08_GraduationRequiresSellout_NothingStranded() public {
        address t = _plain();
        // Past the old quote threshold but not sold out.
        _buy(ALICE, t, (curve.graduationQuote() * 99) / 100);
        (,,, uint256 rt,,) = _mkt(t);
        assertGt(rt, 0, "fixture: tokens left on the curve");
        vm.expectRevert(SigmaBondingCurve.NotGraduatable.selector);
        curve.graduate(t);

        _sellOut(t);
        curve.graduate(t);
        SigmaPool pool = SigmaPool(payable(curve.migrate(t)));
        assertEq(IERC20(t).balanceOf(address(curve)), 0, "no curve tokens stranded after migrate");
        assertTrue(pool.seeded());
    }

    function test_SelloutLocksSells_UntilGraduation() public {
        address t = _plain();
        _sellOut(t);
        vm.startPrank(BOB);
        IERC20(t).approve(address(curve), 1e18);
        vm.expectRevert(SigmaBondingCurve.NotActive.selector);
        curve.sell(t, 1e18, 0, address(0), MAX);
        vm.stopPrank();
    }

    /* ══ PoC Gold JIT → EVM-7: a late buyer cannot capture earlier fees ════ */

    function test_PoCGold_LateBuyerCannotCaptureThePot() public {
        uint8 farHour = uint8(((vm.getBlockTimestamp() / 1 hours) + 12) % 24);
        vm.prank(CREATOR);
        address t = curve.createLaunchSplit("G", "G", 0, farHour, address(0), 0, 0, 70, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
        SigmaGoldToken g = SigmaGoldToken(payable(t));

        _buy(ALICE, t, 0.2 ether);
        vm.startPrank(ALICE);
        IERC20(t).approve(address(curve), MAX);
        for (uint256 i; i < 10; i++) {
            curve.buy{value: 0.1 ether}(t, 1, address(0), MAX);
            curve.sell(t, IERC20(t).balanceOf(ALICE) / 3, 0, address(0), MAX);
        }
        vm.stopPrank();
        uint256 unpulled = curve.claimable(t);
        assertGt(unpulled, 0, "fixture: a pot sits unpulled at the venue");

        vm.prank(BOB);
        curve.buy{value: 0.5 ether}(t, 1, address(0), MAX);
        g.pull();
        assertEq(g.claimable(BOB), 0, "Bob captured none of the pot earned before he held");
        vm.prank(BOB);
        vm.expectRevert(SigmaGoldToken.NothingToClaim.selector);
        g.claim();
        assertGe(g.claimable(ALICE) + 2, unpulled, "Alice keeps all of it (to rounding)");
    }

    /* ══ EVM-1 / EVM-6: migrate deploys through the factory ════════════════ */

    function test_Migrate_DeploysThroughTheFactory() public {
        address t = _plain();
        _sellOut(t);
        curve.graduate(t);
        address expected = vm.computeCreateAddress(address(poolFactory), vm.getNonce(address(poolFactory)));
        address p = curve.migrate(t);
        assertEq(p, expected, "the pool is the factory's fresh deployment");
        assertEq(SigmaPool(payable(p)).launchpad(), address(curve));
        assertEq(SigmaPool(payable(p)).token(), t);
        assertTrue(SigmaPool(payable(p)).seeded());
        (,,,,,,,,,,,,,,,, address recorded,) = curve.markets(t);
        assertEq(recorded, p, "the market records the factory pool");
    }

    function test_Migrate_OnlyAuthority_AndOnlyOnce() public {
        address t = _plain();
        _sellOut(t);
        curve.graduate(t);
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotAuthority.selector);
        curve.migrate(t);
        curve.migrate(t);
        vm.expectRevert();
        curve.migrate(t);
    }

    function test_Constructor_RequiresAPoolFactory() public {
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        new SigmaBondingCurve(address(this), TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(0));
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        new SigmaBondingCurve(address(this), TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(0xDEAD));
    }

    /* ══ EVM-1: timelock and two-step authority ════════════════════════════ */

    function test_Timelock_SetConfig_QueueDelayExecute() public {
        vm.expectRevert(SigmaBondingCurve.NotTimelock.selector);
        curve.setConfig(TREASURY, 100);

        bytes memory data = abi.encodeCall(SigmaBondingCurve.setConfig, (address(0x7EEB), 100));
        bytes32 id = _schedule(data);
        assertEq(curve.timelockEta(id), vm.getBlockTimestamp() + curve.TIMELOCK_DELAY());

        vm.expectRevert(SigmaBondingCurve.TimelockNotReady.selector);
        curve.executeAdmin(data);

        vm.warp(vm.getBlockTimestamp() + 48 hours);
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotAuthority.selector);
        curve.executeAdmin(data);

        curve.executeAdmin(data);
        assertEq(curve.treasury(), address(0x7EEB));
        assertEq(curve.graduationFeeBps(), 100);
        assertEq(curve.timelockEta(id), 0, "one execution per queue");
        vm.expectRevert(SigmaBondingCurve.TimelockNotQueued.selector);
        curve.executeAdmin(data);
    }

    function test_Timelock_GracePeriodAndCancel() public {
        bytes memory data = abi.encodeCall(SigmaBondingCurve.setConfig, (TREASURY, 50));
        bytes32 id = _schedule(data);
        vm.warp(vm.getBlockTimestamp() + 48 hours + 14 days + 1);
        vm.expectRevert(SigmaBondingCurve.TimelockExpired.selector);
        curve.executeAdmin(data);

        id = _schedule(data);
        curve.cancelAdmin(id);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        vm.expectRevert(SigmaBondingCurve.TimelockNotQueued.selector);
        curve.executeAdmin(data);
    }

    function test_Timelock_OnlyAllowlistedSelectors_AndBubblesReverts() public {
        vm.expectRevert(SigmaBondingCurve.TimelockOpNotAllowed.selector);
        _schedule(abi.encodeCall(SigmaBondingCurve.setPaused, (true)));
        vm.expectRevert(SigmaBondingCurve.TimelockOpNotAllowed.selector);
        _schedule(abi.encodeCall(SigmaBondingCurve.claim, ()));
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotAuthority.selector);
        curve.scheduleAdmin(abi.encodeCall(SigmaBondingCurve.setConfig, (TREASURY, 0)));

        // EVM-2: the cap is enforced at execution, and the inner revert surfaces.
        bytes memory data = abi.encodeCall(SigmaBondingCurve.setConfig, (TREASURY, 101));
        _schedule(data);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        vm.expectRevert(SigmaBondingCurve.FeeTooHigh.selector);
        curve.executeAdmin(data);
    }

    function test_TwoStepAuthority() public {
        vm.expectRevert(SigmaBondingCurve.NotTimelock.selector);
        curve.transferAuthority(NEW_AUTH);

        bytes memory data = abi.encodeCall(SigmaBondingCurve.transferAuthority, (NEW_AUTH));
        _schedule(data);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        curve.executeAdmin(data);
        assertEq(curve.pendingAuthority(), NEW_AUTH);
        assertEq(curve.authority(), address(this), "nothing moves until the new key accepts");

        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotPendingAuthority.selector);
        curve.acceptAuthority();

        vm.prank(NEW_AUTH);
        curve.acceptAuthority();
        assertEq(curve.authority(), NEW_AUTH);
        assertEq(curve.pendingAuthority(), address(0));
        vm.expectRevert(SigmaBondingCurve.NotAuthority.selector);
        curve.setPaused(true);
    }

    function test_BagworkConfig_RepointNeedsTheTimelock() public {
        address next = address(new SigmaBagworkFactory());
        vm.expectRevert(SigmaBondingCurve.NotTimelock.selector);
        curve.setBagworkConfig(next);
        bytes memory data = abi.encodeCall(SigmaBondingCurve.setBagworkConfig, (next));
        _schedule(data);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        curve.executeAdmin(data);
        assertEq(curve.bagworkFactory(), next);
    }

    /* ══ EVM-2: graduation fee capped and snapshotted per market ═══════════ */

    function test_GraduationFee_CappedInConstructor() public {
        assertEq(curve.MAX_GRADUATION_FEE_BPS(), 100);
        vm.expectRevert(SigmaBondingCurve.FeeTooHigh.selector);
        new SigmaBondingCurve(address(this), TREASURY, INIT_VQ, MIN_BUY, 101, false, address(0), address(poolFactory));
    }

    function test_GraduationFee_SnapshottedAtLaunch() public {
        address early = _plain(); // opened at 0 bps
        bytes memory data = abi.encodeCall(SigmaBondingCurve.setConfig, (TREASURY, 100));
        _schedule(data);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        curve.executeAdmin(data);
        address late = _plain(); // opened at 100 bps
        assertEq(curve.marketGraduationFeeBps(early), 0);
        assertEq(curve.marketGraduationFeeBps(late), 100);

        _sellOut(early);
        (,, , , uint256 proto,) = _mkt(early);
        uint256 before = curve.claimable(TREASURY);
        curve.graduate(early);
        assertEq(curve.claimable(TREASURY) - before, proto, "the early market pays the fee it launched under: none");

        _sellOut(late);
        (,, uint256 rq,, uint256 proto2,) = _mkt(late);
        before = curve.claimable(TREASURY);
        curve.graduate(late);
        assertEq(curve.claimable(TREASURY) - before, proto2 + curve.feeCut(rq, 100));
    }

    /* ══ EVM-3: pause stops creates and buys, never exits ══════════════════ */

    function test_Pause_BlocksBuys_NotSellsOrClaims() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        curve.setPaused(true);

        vm.prank(ALICE);
        vm.expectRevert(SigmaBondingCurve.Paused.selector);
        curve.buy{value: 1 ether}(t, 1, address(0), MAX);

        uint256 before = ALICE.balance;
        _sell(ALICE, t, IERC20(t).balanceOf(ALICE));
        assertGt(ALICE.balance, before, "a sell goes through while paused");

        vm.prank(CREATOR);
        curve.claim();
    }

    /* ══ EVM-5: deadlines ══════════════════════════════════════════════════ */

    function test_Deadline_CurveBuySellLaunch() public {
        address t = _plain();
        uint256 past = vm.getBlockTimestamp() - 1;
        vm.prank(ALICE);
        vm.expectRevert(SigmaBondingCurve.Expired.selector);
        curve.buy{value: 1 ether}(t, 1, address(0), past);

        _buy(ALICE, t, 1 ether);
        vm.startPrank(ALICE);
        IERC20(t).approve(address(curve), 1e18);
        vm.expectRevert(SigmaBondingCurve.Expired.selector);
        curve.sell(t, 1e18, 0, address(0), past);
        vm.stopPrank();

        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.Expired.selector);
        curve.launchAndBuySplit{value: 0.1 ether}("L", "L", 0, 255, address(0), 0, 70, 0, 0, 0, 1, past);

        // At the deadline second itself, still valid.
        vm.prank(ALICE);
        curve.buy{value: 0.1 ether}(t, 1, address(0), vm.getBlockTimestamp());
    }

    function test_Deadline_PoolSwapsAndLiquidity() public {
        address t = _plain();
        SigmaPool pool = _graduateAndMigrate(t);
        uint256 past = vm.getBlockTimestamp() - 1;

        vm.prank(ALICE);
        vm.expectRevert(SigmaPool.Expired.selector);
        pool.swapQuoteForToken{value: 1 ether}(0, address(0), past);

        vm.startPrank(BOB);
        IERC20(t).approve(address(pool), MAX);
        vm.expectRevert(SigmaPool.Expired.selector);
        pool.swapTokenForQuote(1e18, 0, address(0), past);
        vm.expectRevert(SigmaPool.Expired.selector);
        pool.addLiquidity{value: 1 ether}(1e24, 0, past);
        uint256 minted = pool.addLiquidity{value: 1 ether}(1e24, 0, MAX);
        vm.roll(block.number + 1000);
        vm.expectRevert(SigmaPool.Expired.selector);
        pool.removeLiquidity(minted, 0, 0, past);
        pool.removeLiquidity(minted, 0, 0, MAX);
        vm.stopPrank();
    }

    /* ══ EVM-8: addLiquidity rounds in the pool's favour ═══════════════════ */

    function test_AddLiquidity_NeverDilutesExistingShares() public {
        address t = _plain();
        SigmaPool pool = _graduateAndMigrate(t);
        vm.startPrank(BOB);
        IERC20(t).approve(address(pool), MAX);
        for (uint256 i = 1; i <= 20; i++) {
            uint256 rq0 = pool.reserveQuote();
            uint256 rt0 = pool.reserveToken();
            uint256 s0 = pool.totalShares();
            pool.addLiquidity{value: 0.0101 ether + i * 7919}(1e21 + i * 104729, 0, MAX);
            uint256 s1 = pool.totalShares();
            // Per-share backing never falls: r1/s1 >= r0/s0 on both sides.
            assertGe(pool.reserveQuote() * s0, rq0 * s1, "quote per share held");
            assertGe(pool.reserveToken() * s0, rt0 * s1, "tokens per share held");
        }
        vm.stopPrank();
    }

    /* ══ EVM-13: claimTo ═══════════════════════════════════════════════════ */

    function test_ClaimTo_Curve() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        uint256 owed = curve.claimable(CREATOR);
        assertGt(owed, 0);
        uint256 before = CAROL.balance;
        vm.prank(CREATOR);
        curve.claimTo(payable(CAROL));
        assertEq(CAROL.balance - before, owed);
        assertEq(curve.claimable(CREATOR), 0);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        curve.claimTo(payable(address(0)));
    }

    function test_ClaimTo_Pool() public {
        address t = _plain();
        SigmaPool pool = _graduateAndMigrate(t);
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: 1 ether}(0, address(0), MAX);
        uint256 owed = pool.claimable(CREATOR);
        assertGt(owed, 0);
        uint256 before = CAROL.balance;
        vm.prank(CREATOR);
        pool.claimTo(payable(CAROL));
        assertEq(CAROL.balance - before, owed);
        assertEq(pool.claimable(CREATOR), 0);
    }

    /* ══ EVM-4: the Bagwork wall values bags at the TWAP ═══════════════════ */

    function test_Twap_CurveIgnoresTheCurrentSecond() public {
        address t = _plain();
        _buy(ALICE, t, 1 ether);
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 twap0 = curve.twapPrice(t);
        _buy(BOB, t, 3 ether); // a pump in this second
        assertEq(curve.twapPrice(t), twap0, "a price moved this second has zero weight");
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        assertGt(curve.twapPrice(t), twap0, "and counts once it has held");
    }

    function test_BagworkWall_SameBlockDumpDoesNotLiftIt() public {
        address t = _bagwork(0);
        SigmaBagworkToken b = SigmaBagworkToken(t);
        // Bob is the dumper, Alice the walled whale just above the floor.
        _buy(BOB, t, 3 ether);
        uint256 lo = 0;
        uint256 hi = 2 ether;
        for (uint256 i; i < 40; i++) {
            uint256 mid = (lo + hi) / 2;
            uint256 snap = vm.snapshotState();
            _buy(ALICE, t, mid);
            vm.warp(vm.getBlockTimestamp() + 31 minutes);
            uint256 w = b.holdingsWei(ALICE);
            vm.revertToState(snap);
            if (w < 0.6 ether) lo = mid;
            else hi = mid;
        }
        _buy(ALICE, t, hi);
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 worth = b.holdingsWei(ALICE);
        assertGe(worth, b.FLOOR_ETH(), "fixture: Alice is walled");

        // Bob dumps his window's 20% in Alice's block.
        _sell(BOB, t, (IERC20(t).balanceOf(BOB) * 2_000) / 10_000);
        (uint256 vq, uint256 vt,,,,) = _mkt(t);
        uint256 bag = IERC20(t).balanceOf(ALICE);
        assertLt((bag * vq) / vt, b.FLOOR_ETH(), "fixture: at SPOT Alice would read under the floor");
        assertEq(b.holdingsWei(ALICE), worth, "the valuation ignores the same-block dump");

        uint256 out = (bag * 2_500) / 10_000;
        vm.startPrank(ALICE);
        IERC20(t).approve(address(curve), out);
        vm.expectPartialRevert(SigmaBagworkToken.HardWall.selector);
        curve.sell(t, out, 0, address(0), MAX);
        vm.stopPrank();

        // Held for a window, the lower price is real and the wall lifts.
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        assertLt(b.holdingsWei(ALICE), b.FLOOR_ETH());
        _sell(ALICE, t, out);
    }

    /* ══ EVM-4/9/10 on the pool: TWAP and fee rounding ═════════════════════ */

    function test_Twap_PoolIgnoresTheCurrentSecond() public {
        address t = _plain();
        SigmaPool pool = _graduateAndMigrate(t);
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 twap0 = pool.twapPrice();
        assertGt(twap0, 0);
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: 2 ether}(0, address(0), MAX);
        assertEq(pool.twapPrice(), twap0, "a price moved this second has zero weight");
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        assertGt(pool.twapPrice(), twap0, "and counts once it has held");
    }

    function test_PoolFee_RoundsUp() public {
        address t = _plain();
        SigmaPool pool = _graduateAndMigrate(t);
        (, uint256 fee) = pool.quoteSwapQuoteForToken(76);
        assertEq(fee, 1, "76 wei at 1.3% (0.988 wei) pays 1 wei, not 0");
        (, fee) = pool.quoteSwapQuoteForToken(10_000);
        assertEq(fee, 130, "exact on round amounts: the rate is unchanged");
    }
}
