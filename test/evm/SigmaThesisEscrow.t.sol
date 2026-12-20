// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaChainlinkRound} from "../../contracts/evm/SigmaChainlinkRound.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {SigmaQuoteTransfer} from "../../contracts/evm/SigmaQuoteTransfer.sol";
import {
    MockThesisFeed,
    MockThesisUSDC,
    ThesisEscrowHarness,
    ThesisRoundHarness
} from "./SigmaThesisEscrowMocks.sol";

/// The EVM stock thesis escrow's foundation, against a phase-aware mock proxy,
/// a mock sequencer-uptime feed and a stand-in pool (ThesisEscrowHarness).
///
/// Clock: every test starts on Monday 2026-12-14 at 15:00 UTC with a $100.00
/// answer written ten minutes earlier; the default deadline T is Tuesday
/// 16:00 UTC (a 25-hour window), betting closing an hour before. Use
/// `vm.getBlockTimestamp()`, never `block.timestamp`, after a warp: under
/// via_ir the latter is read once per test (foundry-via-ir-warp-gotcha).
contract SigmaThesisEscrowTest is Test {
    uint256 internal constant MONDAY = 1_797_206_400; // 2026-12-14 00:00:00 UTC
    uint256 internal constant NOW0 = MONDAY + 15 hours;
    uint64 internal constant T = uint64(MONDAY + 1 days + 16 hours);
    uint64 internal constant CLOSE = T - 1 hours;
    int256 internal constant A0 = 100e8;
    uint256 internal constant ABOVE = 101e8;
    uint256 internal constant SEED = 100e6;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant OVERRIDE = address(0x0FE4);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant AUTHOR = address(0xA07);
    address internal constant BOB = address(0xB0B);
    address internal constant CAROL = address(0xCA401);

    MockThesisFeed internal feed;
    MockThesisFeed internal uptime;
    MockThesisUSDC internal usdc;
    ThesisEscrowHarness internal esc;
    ThesisRoundHarness internal rounds;
    uint80 internal a0Round;
    uint80 internal upRound;

    function setUp() public {
        vm.warp(NOW0);
        feed = new MockThesisFeed(8, "NVDA-USD (24/5)");
        a0Round = feed.push(A0, NOW0 - 10 minutes);
        uptime = new MockThesisFeed(0, "L2 Sequencer Uptime Status Feed");
        uptime.setMissingReverts(true);
        upRound = uptime.pushTo(1, 0, NOW0 - 30 days, NOW0 - 30 days);
        usdc = new MockThesisUSDC();
        rounds = new ThesisRoundHarness();
        esc = _deploy(address(uptime));
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    function _limits() internal pure returns (SigmaThesisEscrow.Limits memory) {
        return SigmaThesisEscrow.Limits({
            minWindow: 24 hours,
            maxWindow: 30 days,
            closeBuffer: 1 hours,
            createExtraAge: 3 days,
            sessionOpen: 14 hours + 30 minutes,
            sessionClose: 20 hours,
            sessionDays: SigmaTradingHours.MONDAY_TO_FRIDAY,
            minDistanceBps: 50,
            minSeed: 100e6,
            maxSeed: 0,
            minTrade: 1e6,
            sideCap: 64,
            fillCap: 8,
            sells: true,
            rateMax: 30,
            rateWindow: 60
        });
    }

    function _deploy(address uptimeFeed) internal returns (ThesisEscrowHarness e) {
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
        e = new ThesisEscrowHarness(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), uptimeFeed, _limits(), fs
        );
        address[4] memory who = [CREATOR, AUTHOR, BOB, CAROL];
        for (uint256 i; i < who.length; ++i) {
            usdc.mint(who[i], 1_000_000e6);
            vm.prank(who[i]);
            usdc.approve(address(e), type(uint256).max);
        }
    }

    /// The exchange closure the create route passes for a plain week (no
    /// holiday): the weekend after a Friday deadline, nothing otherwise.
    function _closureFor(uint64 resolvesAt) internal pure returns (uint256) {
        return SigmaTradingHours.weekdayUtc(resolvesAt) == SigmaTradingHours.FRIDAY ? 48 hours : 0;
    }

    function _createFull(
        address author,
        bool above,
        uint256 threshold,
        uint64 closeAt,
        uint64 resolvesAt,
        uint256 seed
    ) internal returns (uint256) {
        vm.prank(CREATOR);
        return esc.createMarket(
            address(feed),
            above,
            threshold,
            closeAt,
            resolvesAt,
            _closureFor(resolvesAt),
            author,
            seed, 50
        );
    }

    /// Warp to the moment the override opens for `id`, then void it.
    function _overrideAtOpening(uint256 id) internal {
        _warpTo(esc.overrideOpensAt(id));
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
    }

    function _create(address author, bool above, uint256 threshold) internal returns (uint256) {
        return _createFull(author, above, threshold, CLOSE, T, SEED);
    }

    function _create() internal returns (uint256) {
        return _create(AUTHOR, true, ABOVE);
    }

    function _expectCreateRevert(
        bytes memory err,
        uint256 threshold,
        uint64 closeAt,
        uint64 resolvesAt,
        uint256 seed
    ) internal {
        vm.expectRevert(err);
        vm.prank(CREATOR);
        esc.createMarket(
            address(feed),
            true,
            threshold,
            closeAt,
            resolvesAt,
            _closureFor(resolvesAt),
            AUTHOR,
            seed, 50
        );
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _warpTo(uint256 t) internal {
        if (_now() < t) vm.warp(t);
    }

    /// Resolve once the round is a sequencer-finality old, with the uptime
    /// round in effect since setUp.
    function _settle(uint256 id, uint80 r) internal {
        _warpTo(rounds.readRound(address(feed), r).updatedAt + 1 hours);
        esc.resolve(id, r, upRound);
    }

    function _schedule(bytes memory data) internal {
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(data);
        _warpTo(_now() + 48 hours);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);
    }

    function _assertSolvent() internal view {
        assertGe(usdc.balanceOf(address(esc)), esc.totalHeld(), "balance >= totalHeld");
    }

    function _status(uint256 id) internal view returns (SigmaThesisEscrow.Status) {
        return esc.getMarket(id).status;
    }

    // ── Constructor ─────────────────────────────────────────────────────────

    function test_constructor_refusesBadArguments() public {
        SigmaThesisEscrow.FeedInit[] memory none = new SigmaThesisEscrow.FeedInit[](0);
        vm.expectRevert(SigmaThesisEscrow.ZeroAddress.selector);
        new ThesisEscrowHarness(
            address(0), OVERRIDE, TREASURY, address(usdc), address(0), _limits(), none
        );
        vm.expectRevert(SigmaThesisEscrow.ZeroAddress.selector);
        new ThesisEscrowHarness(
            AUTHORITY, address(0), TREASURY, address(usdc), address(0), _limits(), none
        );
        vm.expectRevert(SigmaThesisEscrow.UsdcInvalid.selector);
        new ThesisEscrowHarness(
            AUTHORITY, OVERRIDE, TREASURY, address(0xDEAD), address(0), _limits(), none
        );
        address emptyFeed = address(new MockThesisFeed(0, "empty"));
        vm.expectRevert(SigmaThesisEscrow.SequencerFeedInvalid.selector);
        new ThesisEscrowHarness(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), emptyFeed, _limits(), none
        );
        SigmaThesisEscrow.Limits memory bad = _limits();
        bad.minWindow = 30 minutes;
        vm.expectRevert(SigmaThesisEscrow.InvalidLimits.selector);
        new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), bad, none);
        SigmaThesisEscrow.FeedInit[] memory wrong = new SigmaThesisEscrow.FeedInit[](1);
        wrong[0] =
            SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 18, heartbeat: 86_400});
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.FeedDecimalsMismatch.selector, address(feed), 18, 8
            )
        );
        new ThesisEscrowHarness(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), _limits(), wrong
        );
    }

    // ── The order book's additions to the foundation ────────────────────────

    function test_limits_bookBounds() public {
        SigmaThesisEscrow.FeedInit[] memory none = new SigmaThesisEscrow.FeedInit[](0);
        uint16[2] memory badSide = [uint16(0), uint16(65)];
        for (uint256 i; i < 2; ++i) {
            SigmaThesisEscrow.Limits memory l = _limits();
            l.sideCap = badSide[i];
            vm.expectRevert(SigmaThesisEscrow.InvalidLimits.selector);
            new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), l, none);
        }
        uint8[2] memory badFill = [uint8(0), uint8(33)];
        for (uint256 i; i < 2; ++i) {
            SigmaThesisEscrow.Limits memory l = _limits();
            l.fillCap = badFill[i];
            vm.expectRevert(SigmaThesisEscrow.InvalidLimits.selector);
            new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), l, none);
        }
        SigmaThesisEscrow.Limits memory edge = _limits();
        edge.sideCap = 64;
        edge.fillCap = 32;
        new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), edge, none);
    }

    /// The third decision's compiled bounds (THESIS-BOOK-SPEC.md "Config"): a
    /// $1 floor under minTrade, rateMax 1–1,000 and rateWindow 1–3,600 s,
    /// each refused one past its bound and accepted at it.
    function test_limits_thirdDecisionBounds() public {
        SigmaThesisEscrow.FeedInit[] memory none = new SigmaThesisEscrow.FeedInit[](0);
        SigmaThesisEscrow.Limits[6] memory bad;
        for (uint256 i; i < bad.length; ++i) {
            bad[i] = _limits();
        }
        bad[0].minTrade = 1e6 - 1;
        bad[1].minTrade = 0;
        bad[2].rateMax = 0;
        bad[3].rateMax = 1_001;
        bad[4].rateWindow = 0;
        bad[5].rateWindow = 3_601;
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(SigmaThesisEscrow.InvalidLimits.selector);
            new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), bad[i], none);
        }
        SigmaThesisEscrow.Limits memory low = _limits();
        low.minTrade = 1e6;
        low.rateMax = 1;
        low.rateWindow = 1;
        new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), low, none);
        SigmaThesisEscrow.Limits memory high = _limits();
        high.rateMax = 1_000;
        high.rateWindow = 3_600;
        ThesisEscrowHarness e =
            new ThesisEscrowHarness(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(0), high, none);
        SigmaThesisEscrow.Limits memory got = e.getLimits();
        assertEq(got.rateMax, 1_000);
        assertEq(got.rateWindow, 3_600);
    }

    function test_cancelMarket_rules() public {
        uint256 id = _create();
        vm.expectRevert(SigmaThesisEscrow.NotCreator.selector);
        vm.prank(AUTHOR);
        esc.cancelMarket(id);
        esc.setTraded(id, true);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketTraded.selector, id));
        vm.prank(CREATOR);
        esc.cancelMarket(id);
        esc.setTraded(id, false);
        // Never paused: it only ends a market and returns money.
        vm.prank(AUTHORITY);
        esc.setPaused(true);
        vm.prank(CREATOR);
        esc.cancelMarket(id);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Voided));
        assertEq(m.voidReason, esc.VOID_BY_CANCEL());
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        vm.prank(CREATOR);
        esc.cancelMarket(id);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotFound.selector, 99));
        esc.cancelMarket(99);
    }

    function test_payOut_onlyTheMarketsOwnMoney() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        uint256 other = _create();
        vm.prank(BOB);
        esc.trade(id, 100e6, 100e6); // held 200, legs 5
        assertEq(esc.getMarket(id).held, 200e6);
        // Never the held legs: 195 is free, 196 is not.
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketUnderfunded.selector, id));
        esc.payOut(id, BOB, 195e6 + 1);
        uint256 before = usdc.balanceOf(BOB);
        esc.payOut(id, BOB, 195e6);
        assertEq(usdc.balanceOf(BOB) - before, 195e6);
        assertEq(esc.getMarket(other).held, 100e6, "another market's money is untouched");
        vm.expectRevert(SigmaThesisEscrow.LockNotHeld.selector);
        esc.payOutUnlocked(other, BOB, 1);
        vm.expectRevert(SigmaThesisEscrow.ZeroAddress.selector);
        esc.payOut(other, address(0), 1);
        vm.expectRevert(SigmaThesisEscrow.OwnerIsEscrow.selector);
        esc.payOut(other, address(esc), 1);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotFound.selector, 99));
        esc.payOut(99, BOB, 1);
    }

    // ── Create: the structured condition, the limits, the snapshot ──────────

    function test_create_storesTermsAndSnapshotsRates() public {
        uint256 id = _create();
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(id, 1);
        assertEq(m.feed, address(feed));
        assertEq(m.phaseId, 1);
        assertEq(m.decimals, 8);
        assertTrue(m.above);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Open));
        assertEq(m.creator, CREATOR);
        assertEq(m.author, AUTHOR);
        assertEq(m.sigmaBps, 300);
        assertEq(m.authorBps, 100);
        assertEq(m.creatorBps, 100);
        assertEq(m.createdAt, NOW0);
        assertEq(m.closeAt, CLOSE);
        assertEq(m.resolvesAt, T);
        assertEq(m.evidenceEnd, T + 24 hours, "a Tuesday deadline spans no closure");
        assertEq(m.threshold, ABOVE);
        assertEq(m.seed, SEED);
        assertEq(m.minTrade, 1e6);
        // The seed is stored and handed to the pool, but not moved.
        assertEq(esc.openedSeed(id), SEED);
        assertEq(esc.openedBy(id), CREATOR);
        assertEq(usdc.balanceOf(address(esc)), 0);
        assertEq(esc.totalHeld(), 0);
    }

    function test_create_emitsTheTerms() public {
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.MarketCreated(
            1,
            CREATOR,
            AUTHOR,
            address(feed),
            1,
            true,
            ABOVE,
            a0Round,
            uint256(A0),
            CLOSE,
            T,
            T + 24 hours,
            300,
            100,
            100,
            1e6,
            SEED
        );
        _create();
    }

    function test_create_sameAuthorAndCreator_snapshotsTwoPercentToOneAddress() public {
        uint256 id = _create(CREATOR, false, 99e8);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.sigmaBps, 300);
        assertEq(m.authorBps, 200);
        assertEq(m.creatorBps, 0);
        assertEq(uint256(m.sigmaBps) + m.authorBps + m.creatorBps, 500, "still 5% in total");
    }

    function test_create_windowTooShortAndTooLong() public {
        // Exactly 24 h is accepted (Tue 15:00 UTC, inside the session).
        _createFull(AUTHOR, true, ABOVE, uint64(NOW0 + 23 hours), uint64(NOW0 + 24 hours), SEED);
        _expectCreateRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.WindowTooShort.selector, 24 hours - 1, 24 hours
            ),
            ABOVE,
            uint64(NOW0 + 23 hours - 1),
            uint64(NOW0 + 24 hours - 1),
            SEED
        );
        // 30 days lands on a Wednesday 15:00 UTC: accepted; a second more is not.
        _createFull(AUTHOR, true, ABOVE, uint64(NOW0 + 29 days), uint64(NOW0 + 30 days), SEED);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.WindowTooLong.selector, 30 days + 1, 30 days),
            ABOVE,
            uint64(NOW0 + 29 days),
            uint64(NOW0 + 30 days + 1),
            SEED
        );
    }

    function test_create_deadlineOutsideTradingHours() public {
        uint256 wed = MONDAY + 2 days;
        uint64[2] memory inside = [uint64(wed + 14 hours + 30 minutes), uint64(wed + 20 hours - 1)];
        for (uint256 i; i < inside.length; ++i) {
            _createFull(AUTHOR, true, ABOVE, inside[i] - 1 hours, inside[i], SEED);
        }
        uint64[4] memory outside = [
            uint64(wed + 14 hours + 30 minutes - 1), // 14:29:59
            uint64(wed + 20 hours), // 20:00:00
            uint64(MONDAY + 5 days + 15 hours), // Saturday
            uint64(MONDAY + 6 days + 15 hours) // Sunday
        ];
        for (uint256 i; i < outside.length; ++i) {
            _expectCreateRevert(
                abi.encodeWithSelector(
                    SigmaThesisEscrow.DeadlineOutsideSession.selector, outside[i]
                ),
                ABOVE,
                outside[i] - 1 hours,
                outside[i],
                SEED
            );
        }
    }

    function test_create_thresholdTooClose() public {
        // 50 bps of $100.00 is $0.50: exactly that far is accepted, on both sides.
        _create(AUTHOR, true, 100.5e8);
        _create(AUTHOR, false, 99.5e8);
        uint256 nearAbove = 100.5e8 - 1;
        _expectCreateRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.ThresholdTooClose.selector, nearAbove, uint256(A0)
            ),
            nearAbove,
            CLOSE,
            T,
            SEED
        );
        uint256 nearBelow = 99.5e8 + 1;
        _expectCreateRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.ThresholdTooClose.selector, nearBelow, uint256(A0)
            ),
            nearBelow,
            CLOSE,
            T,
            SEED
        );
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.ThresholdInvalid.selector), 0, CLOSE, T, SEED
        );
    }

    function test_create_bettingClosesAtLeastTheBufferBeforeTheDeadline() public {
        _createFull(AUTHOR, true, ABOVE, T - 1 hours, T, SEED);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.CloseInvalid.selector, T - 1 hours + 1),
            ABOVE,
            T - 1 hours + 1,
            T,
            SEED
        );
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.CloseInvalid.selector, uint64(NOW0)),
            ABOVE,
            uint64(NOW0),
            T,
            SEED
        );
    }

    function test_create_seedLimits() public {
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.SeedOutOfRange.selector, SEED - 1),
            ABOVE,
            CLOSE,
            T,
            SEED - 1
        );
        uint256 id = _createFull(AUTHOR, true, ABOVE, CLOSE, T, 1_000e6);
        assertEq(esc.getMarket(id).seed, 1_000e6, "author-chosen seed above the minimum");
        // A seed cap (the guarded launch) is part of the same config surface.
        SigmaThesisEscrow.Limits memory l = _limits();
        l.maxSeed = 500e6;
        _schedule(abi.encodeCall(esc.setLimits, (l)));
        uint64 t2 = uint64(MONDAY + 3 days + 16 hours);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.SeedOutOfRange.selector, 501e6),
            ABOVE,
            t2 - 1 hours,
            t2,
            501e6
        );
    }

    function test_create_feedChecks() public {
        vm.expectRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.FeedNotEnabled.selector, address(0xBEEF))
        );
        vm.prank(CREATOR);
        esc.createMarket(address(0xBEEF), true, ABOVE, CLOSE, T, 0, AUTHOR, SEED, 50);

        vm.expectRevert(SigmaThesisEscrow.ZeroAddress.selector);
        vm.prank(CREATOR);
        esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, address(0), SEED, 50);

        feed.setDecimals(18);
        _expectCreateRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.FeedDecimalsMismatch.selector, address(feed), 8, 18
            ),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
        feed.setDecimals(8);

        feed.setLatestReverts(true);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.FeedUnreadable.selector, address(feed)),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
        feed.setLatestReverts(false);

        feed.push(0, NOW0 - 1 minutes);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.FeedUnreadable.selector, address(feed)),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
    }

    function test_create_staleFeedRefused() public {
        // The latest answer may be heartbeat + 3 days old (a long weekend), no more.
        uint256 a0At = NOW0 - 10 minutes;
        vm.warp(a0At + 1 days + 3 days); // Friday 14:50: exactly at the limit
        uint64 t = uint64(MONDAY + 7 days + 16 hours); // next Monday 16:00
        _createFull(AUTHOR, true, ABOVE, t - 1 hours, t, SEED);
        vm.warp(a0At + 1 days + 3 days + 1);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.FeedStale.selector, address(feed), a0At),
            ABOVE,
            t - 1 hours,
            t,
            SEED
        );
    }

    function test_create_sequencerDownOrInGrace() public {
        uptime.pushTo(1, 1, NOW0 - 5 minutes, NOW0 - 5 minutes);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerDown.selector),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
        uptime.pushTo(1, 0, NOW0 - 3599, NOW0 - 3599);
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerGracePeriod.selector, NOW0 - 3599),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
        vm.warp(NOW0 + 1); // 3,600 s since the restart
        _create();
    }

    // ── Resolve: the first usable round at or after T ───────────────────────

    function test_resolve_roundExactlyAtT() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T);
        _warpTo(T + 1 hours);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.MarketResolved(
            id, SigmaThesisEscrow.Outcome.Yes, r, 102e8, T, a0Round, 0
        );
        esc.resolve(id, r, upRound);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Resolved));
        assertEq(uint8(m.outcome), uint8(SigmaThesisEscrow.Outcome.Yes));
        assertEq(m.settleRoundId, r);
        assertEq(m.settlePrice, 102e8);
        assertEq(m.settleRoundUpdatedAt, T);
        assertEq(m.settledAt, T + 1 hours);
    }

    function test_resolve_roundBeforeTRejected() public {
        uint256 id = _create();
        uint80 early = feed.push(102e8, T - 1);
        _warpTo(T + 2 hours);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.RoundBeforeDeadline.selector, early, T - 1)
        );
        esc.resolve(id, early, upRound);
        // The round in effect at T is never the price; the next one is.
        uint80 r = feed.push(99e8, T + 10);
        _settle(id, r);
        assertEq(esc.getMarket(id).settleRoundId, r);
        assertEq(uint8(esc.getMarket(id).outcome), uint8(SigmaThesisEscrow.Outcome.No));
    }

    function test_resolve_tooEarly() public {
        uint256 id = _create();
        _warpTo(T - 1);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TooEarlyToResolve.selector, T));
        esc.resolve(id, a0Round, upRound);
    }

    function test_resolve_onlyTheFirstRoundSettles() public {
        uint256 id = _create();
        uint80 first = feed.push(102e8, T + 60);
        uint80 second = feed.push(98e8, T + 120);
        _warpTo(T + 2 hours);
        vm.expectRevert(abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, first));
        esc.resolve(id, second, upRound);
        esc.resolve(id, first, upRound);
        assertEq(esc.getMarket(id).settleRoundId, first);
    }

    function test_resolve_invalidAnswerMeansRetry() public {
        uint256 id = _create();
        uint80 zero = feed.push(0, T + 60);
        uint80 negative = feed.push(-1, T + 120);
        _warpTo(T + 2 hours);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.RoundInvalid.selector, zero, int256(0))
        );
        esc.resolve(id, zero, upRound);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.RoundInvalid.selector, negative, int256(-1))
        );
        esc.resolve(id, negative, upRound);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Open), "a bad read never voids");
        // Retry later: the next valid round settles, the bad ones skipped.
        uint80 good = feed.push(103e8, T + 3 hours);
        _warpTo(T + 4 hours);
        (,,, uint80 prev, uint256 skipped) = esc.previewResolve(id, good, upRound);
        assertEq(prev, a0Round);
        assertEq(skipped, 2);
        esc.resolve(id, good, upRound);
        assertEq(esc.getMarket(id).settleRoundId, good);
    }

    function test_resolve_missingIdsAreSkipped() public {
        uint256 id = _create();
        uint80 gap = feed.push(102e8, T + 60);
        uint80 r = feed.push(102e8, T + 120);
        feed.setMissing(gap, true);
        _warpTo(T + 2 hours);
        (,,, uint80 prev, uint256 skipped) = esc.previewResolve(id, r, upRound);
        assertEq(prev, a0Round);
        assertEq(skipped, 1);
        esc.resolve(id, r, upRound);
        // Flux-style feeds revert for a missing id instead of answering zeros.
        uint256 thursday = MONDAY + 3 days + 16 hours;
        uint256 id2 =
            _createFull(AUTHOR, true, ABOVE, uint64(thursday - 1 hours), uint64(thursday), SEED);
        uint80 g2 = feed.push(102e8, thursday + 60);
        uint80 r2 = feed.push(102e8, thursday + 120);
        feed.setMissing(g2, true);
        feed.setMissingReverts(true);
        _settle(id2, r2);
        assertEq(esc.getMarket(id2).settleRoundId, r2);
    }

    function test_resolve_tooManySkippedRoundsGoToTheOverride() public {
        uint256 id = _create();
        for (uint256 i; i < 65; ++i) {
            feed.push(0, T + 60 + i);
        }
        uint80 r = feed.push(102e8, T + 2 hours);
        _warpTo(T + 3 hours);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.TooManyRoundsSkipped.selector, r)
        );
        esc.resolve(id, r, upRound);
        _overrideAtOpening(id);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Voided));
    }

    function test_resolve_sixtyFourSkippedRoundsStillSettle() public {
        uint256 id = _create();
        for (uint256 i; i < 64; ++i) {
            feed.push(-5, T + 60 + i);
        }
        uint80 r = feed.push(102e8, T + 2 hours);
        _warpTo(T + 3 hours);
        (,,,, uint256 skipped) = esc.previewResolve(id, r, upRound);
        assertEq(skipped, 64);
        esc.resolve(id, r, upRound);
    }

    function test_resolve_evidenceWindowClosesAt24h() public {
        uint256 id = _create();
        uint80 late = feed.push(102e8, T + 24 hours);
        _warpTo(T + 26 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundAfterEvidenceWindow.selector, late, T + 24 hours
            )
        );
        esc.resolve(id, late, upRound);
    }

    function test_resolve_lastSecondOfTheEvidenceWindowSettles() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 24 hours - 1);
        _settle(id, r);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Resolved));
    }

    function test_resolve_comparatorsAndTies() public {
        uint256 up = _create(AUTHOR, true, ABOVE);
        uint256 down = _create(AUTHOR, false, ABOVE);
        uint80 tie = feed.push(int256(ABOVE), T + 60);
        _settle(up, tie);
        _settle(down, tie);
        assertEq(
            uint8(esc.getMarket(up).outcome),
            uint8(SigmaThesisEscrow.Outcome.Yes),
            "price == threshold: YES above"
        );
        assertEq(
            uint8(esc.getMarket(down).outcome),
            uint8(SigmaThesisEscrow.Outcome.Yes),
            "and YES below"
        );
        // The tie is now the latest answer, so the next exit sits 2% above it.
        uint256 thursday = MONDAY + 3 days + 16 hours;
        uint256 up2 =
            _createFull(AUTHOR, true, 103e8, uint64(thursday - 1 hours), uint64(thursday), SEED);
        uint80 below = feed.push(103e8 - 1, thursday);
        _settle(up2, below);
        assertEq(uint8(esc.getMarket(up2).outcome), uint8(SigmaThesisEscrow.Outcome.No));
    }

    function test_resolve_onceOnly() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        esc.resolve(id, r, upRound);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotFound.selector, 99));
        esc.resolve(99, r, upRound);
    }

    /// The deadline is gated to regular hours; the settling round is not. On
    /// a quiet feed the first round after T can be an overnight print, a
    /// transient that reverts minutes later, and it settles all the same: the
    /// founder's first-round-at-or-after rule (review finding ORACLE-3, a
    /// disclosure for the market terms, not a contract change). The market
    /// records when that round landed, for the keeper's cross-check.
    function test_resolve_firstRoundMayLandOvernight() public {
        uint256 id = _create(); // YES if >= $101 at the first round from Tue 16:00
        uint256 overnight = T + 14 hours + 33 minutes; // Wed 06:33 UTC, 01:33 ET
        uint80 dip = feed.push(95.6e8, overnight); // 4.4% low
        uint80 recovered = feed.push(102e8, overnight + 7 minutes);
        _warpTo(overnight + 2 hours);
        vm.expectRevert(abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, dip));
        esc.resolve(id, recovered, upRound);
        esc.resolve(id, dip, upRound);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(uint8(m.outcome), uint8(SigmaThesisEscrow.Outcome.No));
        assertEq(m.settleRoundUpdatedAt, overnight);
        assertFalse(
            SigmaTradingHours.inSession(m.settleRoundUpdatedAt, 0x1F, 52_200, 72_000),
            "settled outside the deadline session"
        );
    }

    // ── The evidence end: weekends and holidays ─────────────────────────────

    /// A Friday deadline's 24 hours run into the weekend, when the 24/5 feeds
    /// write nothing. With a flat 24-hour window such a market could only be
    /// voided; its evidence end now carries the 48-hour closure, and it
    /// settles on the round written at Sunday evening's reopen (review
    /// findings ORACLE-2, R1, C1; THESIS-RESOLUTION-SPEC decision 5).
    function test_evidence_fridayDeadlineSettlesOnTheSundayEveningReopen() public {
        uint64 friday = uint64(MONDAY + 4 days + 19 hours); // Fri 19:00 UTC, 14:00 ET
        uint256 id = _createFull(AUTHOR, true, ABOVE, friday - 1 hours, friday, SEED);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.evidenceEnd, uint256(friday) + 72 hours, "24 h + the 48 h weekend");
        assertEq(esc.overrideOpensAt(id), uint256(friday) + 73 hours);
        feed.push(100.2e8, friday - 5 minutes); // the last write before T
        // Nothing until the reopen, Sun 20:05 ET = Mon 01:05 UTC.
        uint256 reopen = uint256(friday) + 54 hours + 5 minutes;
        uint80 r = feed.push(101.4e8, reopen);
        _warpTo(uint256(friday) + 25 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.OverrideTooEarly.selector, uint256(friday) + 73 hours
            )
        );
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        // With a flat 24-hour window the same round is out of reach.
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.RoundAfterEvidenceWindow.selector, r, reopen)
        );
        rounds.firstUsableRound(address(feed), 1, friday, address(uptime), r, upRound);
        _settle(id, r);
        m = esc.getMarket(id);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Resolved));
        assertEq(m.settleRoundId, r);
        assertEq(uint8(m.outcome), uint8(SigmaThesisEscrow.Outcome.Yes));
    }

    /// A holiday inside the window (a Thursday deadline before Good Friday:
    /// closed from Thursday 20:00 ET to Sunday 20:00 ET, 72 hours). The create
    /// route passes that closure from the exchange calendar.
    function test_evidence_holidayEveClosureCarriesTheWindowPastTheHoliday() public {
        uint64 thursday = uint64(MONDAY + 3 days + 19 hours);
        vm.prank(CREATOR);
        uint256 id = esc.createMarket(
            address(feed), true, ABOVE, thursday - 1 hours, thursday, 72 hours, AUTHOR, SEED, 50
        );
        assertEq(esc.getMarket(id).evidenceEnd, uint256(thursday) + 96 hours);
        uint80 r = feed.push(101.4e8, uint256(thursday) + 78 hours + 5 minutes); // Mon 01:05 UTC
        _settle(id, r);
        assertEq(esc.getMarket(id).settleRoundId, r);
        // The rule's end is exclusive: a round written exactly at it is out.
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundAfterEvidenceWindow.selector,
                r,
                uint256(thursday) + 78 hours + 5 minutes
            )
        );
        rounds.firstUsableRoundUntil(
            address(feed),
            1,
            thursday,
            uint256(thursday) + 78 hours + 5 minutes,
            address(uptime),
            r,
            upRound
        );
    }

    /// The closure is bounded: a Friday deadline must span the weekend, and no
    /// market may push its evidence end more than MAX_CLOSURE past 24 hours.
    function test_create_closureBounds() public {
        uint64 friday = uint64(MONDAY + 4 days + 16 hours);
        uint64 tuesday = T;
        bytes4 tooShort = SigmaThesisEscrow.ClosureTooShort.selector;
        bytes4 tooLong = SigmaThesisEscrow.ClosureTooLong.selector;
        uint256[3] memory fridayBad = [uint256(0), 48 hours - 1, 96 hours + 1];
        bytes[3] memory fridayErr = [
            abi.encodeWithSelector(tooShort, 0, 48 hours),
            abi.encodeWithSelector(tooShort, 48 hours - 1, 48 hours),
            abi.encodeWithSelector(tooLong, 96 hours + 1, 96 hours)
        ];
        for (uint256 i; i < 3; ++i) {
            vm.expectRevert(fridayErr[i]);
            vm.prank(CREATOR);
            esc.createMarket(
                address(feed), true, ABOVE, friday - 1 hours, friday, fridayBad[i], AUTHOR, SEED, 50
            );
        }
        vm.expectRevert(abi.encodeWithSelector(tooLong, 96 hours + 1, 96 hours));
        vm.prank(CREATOR);
        esc.createMarket(address(feed), true, ABOVE, CLOSE, tuesday, 96 hours + 1, AUTHOR, SEED, 50);
        uint256[2] memory fridayOk = [uint256(48 hours), 96 hours];
        for (uint256 i; i < 2; ++i) {
            vm.prank(CREATOR);
            uint256 id = esc.createMarket(
                address(feed), true, ABOVE, friday - 1 hours, friday, fridayOk[i], AUTHOR, SEED, 50
            );
            assertEq(esc.getMarket(id).evidenceEnd, uint256(friday) + 24 hours + fridayOk[i]);
        }
        // A weekday holiday eve: any closure up to the cap, none required.
        vm.prank(CREATOR);
        uint256 eve =
            esc.createMarket(address(feed), true, ABOVE, CLOSE, tuesday, 24 hours, AUTHOR, SEED, 50);
        assertEq(esc.getMarket(eve).evidenceEnd, uint256(tuesday) + 48 hours);
    }

    // ── Phases ──────────────────────────────────────────────────────────────

    /// The proxy moves to a new aggregator after the market opens. The market
    /// stays on the phase it pinned while the old aggregator keeps writing;
    /// a round from the new phase is refused, however it is numbered.
    function test_phase_pinnedPhaseSettlesAfterTheProxyUpgrades() public {
        uint256 id = _create();
        feed.setPhase(2);
        feed.pushTo(2, 101.7e8, NOW0 + 1 hours, NOW0 + 1 hours);
        uint80 newPhase = feed.pushTo(2, 98e8, T + 30 minutes, T + 30 minutes);
        uint80 oldPhase = feed.pushTo(1, 102e8, T + 45 minutes, T + 45 minutes);
        _warpTo(T + 2 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundWrongPhase.selector, newPhase, uint16(1)
            )
        );
        esc.resolve(id, newPhase, upRound);
        esc.resolve(id, oldPhase, upRound);
        assertEq(esc.getMarket(id).settleRoundId, oldPhase);
        assertEq(uint8(esc.getMarket(id).outcome), uint8(SigmaThesisEscrow.Outcome.Yes));
    }

    /// The previous round across a phase boundary: (2, 1)'s predecessor in
    /// the proxy's history is (1, 1), in another aggregator. The proof never
    /// computes (2, 0) and never steps into phase 1.
    function test_phase_previousRoundAcrossTheBoundaryIsNeverStepped() public {
        MockThesisFeed f = new MockThesisFeed(8, "X-USD");
        f.push(100e8, T - 1 hours); // (1, 1), before T
        f.setPhase(2);
        uint80 firstOfPhase2 = f.pushTo(2, 102e8, T + 10 minutes, T + 10 minutes);
        _warpTo(T + 2 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.NoRoundBeforeDeadline.selector, firstOfPhase2
            )
        );
        rounds.firstUsableRound(address(f), 2, T, address(0), firstOfPhase2, 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundWrongPhase.selector, firstOfPhase2, uint16(1)
            )
        );
        rounds.firstUsableRound(address(f), 1, T, address(0), firstOfPhase2, 0);
        // Ids in a phase with no aggregator read as missing, not as a revert.
        assertFalse(rounds.readRound(address(f), SigmaChainlinkRound.roundIdOf(3, 1)).exists);
    }

    /// The old aggregator stops before a round after T lands: nothing in the
    /// pinned phase can be proved, nothing else is accepted, and the market
    /// waits for the override, which refunds.
    function test_phase_deadOldAggregatorGoesToTheOverride() public {
        uint256 id = _create();
        feed.setPhase(2);
        uint80 newPhase = feed.pushTo(2, 102e8, T + 5 minutes, T + 5 minutes);
        _warpTo(T + 3 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundWrongPhase.selector, newPhase, uint16(1)
            )
        );
        esc.resolve(id, newPhase, upRound);
        uint80 never = SigmaChainlinkRound.roundIdOf(1, 2);
        vm.expectRevert(abi.encodeWithSelector(SigmaChainlinkRound.RoundMissing.selector, never));
        esc.resolve(id, never, upRound);
        _overrideAtOpening(id);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Voided));
    }

    // ── The sequencer at resolve ────────────────────────────────────────────

    /// The 2026-11-05 OP outage, in miniature: a round that landed while the
    /// sequencer was down, and rounds inside the grace hour, are skipped; the
    /// first round after the grace hour settles.
    function test_seq_roundsLandingInAnOutageOrItsGraceHourAreSkipped() public {
        uint256 id = _create();
        uint80 down = uptime.pushTo(1, 1, T - 2 minutes, T - 2 minutes);
        uint80 back = uptime.pushTo(1, 0, T + 3 minutes, T + 3 minutes);
        uint80 inOutage = feed.push(101.9e8, T + 1 minutes);
        uint80 inGrace = feed.push(101.8e8, T + 3 minutes + 16);
        uint80 graceEdge = feed.push(101.7e8, T + 3 minutes + 3599);
        uint80 usable = feed.push(99e8, T + 3 minutes + 3600);
        _warpTo(T + 3 hours);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerUnusableAt.selector, inOutage)
        );
        esc.resolve(id, inOutage, down);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerUnusableAt.selector, inGrace)
        );
        esc.resolve(id, inGrace, back);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerUnusableAt.selector, graceEdge)
        );
        esc.resolve(id, graceEdge, back);
        // A hint that is not the status in effect then is the caller's mistake.
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeRoundNotInEffect.selector, upRound, T + 63 minutes
            )
        );
        esc.resolve(id, usable, upRound);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeRoundNotInEffect.selector, down, T + 63 minutes
            )
        );
        esc.resolve(id, usable, down);
        (,,, uint80 prev, uint256 skipped) = esc.previewResolve(id, usable, back);
        assertEq(prev, a0Round);
        assertEq(skipped, 3);
        esc.resolve(id, usable, back);
        assertEq(esc.getMarket(id).settleRoundId, usable);
        assertEq(uint8(esc.getMarket(id).outcome), uint8(SigmaThesisEscrow.Outcome.No));
    }

    function test_seq_roundTooRecentForItsHistoryToBeFinal() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 60);
        _warpTo(T + 60 + 3599);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.SequencerHistoryNotFinal.selector, T + 60 + 3600
            )
        );
        esc.resolve(id, r, upRound);
        _warpTo(T + 60 + 3600);
        esc.resolve(id, r, upRound);
    }

    /// Resolve reads the sequencer where the round landed, never now. A round
    /// final since T + 1 h still settles while the sequencer is down, and
    /// inside a later restart's grace hour, so no restart can hold it back
    /// while the override is open (review finding C2 / R2 / ORACLE-1).
    function test_seq_theCurrentStatusNeverBlocksResolve() public {
        uint256 down = _create();
        uint256 grace = _create();
        uint80 r = feed.push(102e8, T + 60);
        // Down from T + 2 h: r landed before, so the status in effect then is
        // the old one, and it settles while the sequencer is still down.
        uptime.pushTo(1, 1, T + 2 hours, T + 2 hours);
        _warpTo(T + 2 hours + 1);
        vm.expectRevert(SigmaChainlinkRound.SequencerDown.selector);
        rounds.requireSequencerUp(address(uptime)); // the create-time check would refuse
        esc.resolve(down, r, upRound);
        assertEq(esc.getMarket(down).settleRoundId, r);
        // A restart at T + 23 h 45 m, in the hour before the override opens:
        // resolving inside its grace hour still works.
        uptime.pushTo(1, 0, T + 23 hours + 45 minutes, T + 23 hours + 45 minutes);
        _warpTo(T + 24 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.SequencerGracePeriod.selector, T + 23 hours + 45 minutes
            )
        );
        rounds.requireSequencerUp(address(uptime));
        esc.resolve(grace, r, upRound);
        assertEq(uint8(_status(grace)), uint8(SigmaThesisEscrow.Status.Resolved));
    }

    /// On an L1 there is no uptime feed: no sequencer checks, no finality
    /// wait, and an earlier valid round can never be skipped.
    function test_seq_l1HasNoSequencerChecks() public {
        esc = _deploy(address(0));
        uint256 id = _create();
        uint80 first = feed.push(102e8, T + 60);
        uint80 second = feed.push(98e8, T + 120);
        _warpTo(T + 121);
        vm.expectRevert(abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, first));
        esc.resolve(id, second, 0);
        esc.resolve(id, first, 0);
        assertEq(esc.getMarket(id).settleRoundId, first);
    }

    /// A round skipped for landing in an outage, then a cluster of outages
    /// before the next positive round (OP recorded six within two hours on
    /// 2024-02-15). The proof steps the uptime cursor back through every
    /// status change between them: eleven here, past the old bound of eight,
    /// which stranded the market (review finding ORACLE-4). Beyond the new
    /// bound of 64 it still fails closed.
    function test_seq_outageClusterBehindASkippedRoundStillSettles() public {
        uint256 id = _create();
        uint64 thursday = uint64(MONDAY + 3 days + 16 hours);
        uint256 id2 = _createFull(AUTHOR, true, ABOVE, thursday - 1 hours, thursday, SEED);

        // Tuesday: P lands in outage 1, then five more outages, then R.
        uptime.pushTo(1, 1, T + 5 minutes, T + 5 minutes); // (1, 2)
        uptime.pushTo(1, 0, T + 15 minutes, T + 15 minutes); // (1, 3)
        feed.push(101e8, T + 10 minutes); // P, skipped
        for (uint256 k = 1; k <= 5; ++k) {
            uptime.pushTo(1, 1, T + k * 1 hours, T + k * 1 hours);
            uptime.pushTo(1, 0, T + k * 1 hours + 10 minutes, T + k * 1 hours + 10 minutes);
        }
        uint80 lastUp = SigmaChainlinkRound.roundIdOf(1, 13);
        uint80 r = feed.push(99e8, T + 6 hours + 15 minutes);
        _warpTo(T + 7 hours + 30 minutes);
        (,,, uint80 prev, uint256 skipped) = esc.previewResolve(id, r, lastUp);
        assertEq(prev, a0Round);
        assertEq(skipped, 1);
        esc.resolve(id, r, lastUp);
        assertEq(esc.getMarket(id).settleRoundId, r);

        // Thursday: 65 status changes between the skipped round and R2.
        uptime.pushTo(1, 1, thursday + 5 minutes, thursday + 5 minutes); // (1, 14)
        uptime.pushTo(1, 0, thursday + 15 minutes, thursday + 15 minutes); // (1, 15)
        feed.push(101e8, thursday + 10 minutes); // skipped
        for (uint256 k = 1; k <= 32; ++k) {
            uint256 down = thursday + 15 minutes + k * 20 minutes;
            uptime.pushTo(1, 1, down, down);
            uptime.pushTo(1, 0, down + 5 minutes, down + 5 minutes);
        }
        uint80 lastUp2 = SigmaChainlinkRound.roundIdOf(1, 79);
        uint80 r2 = feed.push(99e8, thursday + 12 hours + 1 minutes);
        _warpTo(thursday + 13 hours + 30 minutes);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeHistoryIncomplete.selector,
                SigmaChainlinkRound.roundIdOf(1, 15),
                thursday + 10 minutes
            )
        );
        esc.resolve(id2, r2, lastUp2);
    }

    /// Chainlink points the uptime proxy at a new aggregator after the round
    /// landed. The old phase's final status stays provable for times before
    /// the new phase's first status, so the market still settles (review
    /// finding R5); for later times only the new phase's status is accepted.
    function test_seq_uptimeFeedMigrationKeepsTheOldPhasesFinalStatus() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 60);
        uptime.setPhase(2);
        uint80 newFirst = uptime.pushTo(2, 0, T + 2 hours, T + 2 hours);
        _warpTo(T + 3 hours);
        esc.resolve(id, r, upRound);
        assertEq(esc.getMarket(id).settleRoundId, r);

        // A round that landed after the new phase began: the old final status
        // is no longer the one in effect, the new phase's is.
        uint80 later = feed.push(103e8, T + 3 hours + 30 minutes);
        _warpTo(T + 5 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeRoundNotInEffect.selector,
                upRound,
                T + 3 hours + 30 minutes
            )
        );
        rounds.firstUsableRound(address(feed), 1, T + 3 hours, address(uptime), later, upRound);
        SigmaChainlinkRound.Evidence memory ev = rounds.firstUsableRound(
            address(feed), 1, T + 3 hours, address(uptime), later, newFirst
        );
        assertEq(ev.roundId, later);

        // The proof never walks a status back across the migration: a round
        // skipped before it, behind a round after it, goes to the override.
        uptime.pushTo(2, 1, T + 6 hours, T + 6 hours);
        uptime.pushTo(2, 0, T + 6 hours + 10 minutes, T + 6 hours + 10 minutes);
        uint80 grace = SigmaChainlinkRound.roundIdOf(2, 3);
        feed.push(104e8, T + 6 hours + 20 minutes); // in the grace hour: skipped
        uint80 settles = feed.push(105e8, T + 7 hours + 30 minutes);
        _warpTo(T + 9 hours);
        ev = rounds.firstUsableRound(address(feed), 1, T + 6 hours, address(uptime), settles, grace);
        assertEq(ev.skipped, 1, "a skip inside the new phase still proves");
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeHistoryIncomplete.selector, newFirst, T + 60
            )
        );
        rounds.firstUsableRound(address(feed), 1, T, address(uptime), later, newFirst);
    }

    // ── The override ────────────────────────────────────────────────────────

    /// On OP the override opens at the evidence end plus SEQUENCER_FINALITY:
    /// T + 25 h for a plain weekday market. Reason 2, as the spec's event
    /// contract defines it (review findings ORACLE-1 / R2 / C2, C5).
    function test_override_opensOnceTheLastEvidenceIsProvable() public {
        uint256 id = _create();
        assertEq(esc.overrideOpensAt(id), T + 25 hours);
        _warpTo(T + 25 hours - 1);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.OverrideTooEarly.selector, T + 25 hours)
        );
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        _warpTo(T + 25 hours);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.MarketVoided(id, 2, T + 25 hours);
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Voided));
        assertEq(m.voidReason, esc.VOID_BY_OVERRIDE());
        assertEq(m.voidReason, 2, "reason 1 is the spec's one-sided refund");
        assertEq(
            uint8(m.outcome), uint8(SigmaThesisEscrow.Outcome.None), "no outcome is ever named"
        );
        // Final: nothing settles it afterwards.
        uint80 r = feed.push(102e8, T + 60);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        esc.resolve(id, r, upRound);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotFound.selector, 99));
        esc.overrideOpensAt(99);
    }

    /// On an L1 there is no finality wait: the override opens at the evidence
    /// end itself, exactly resolvesAt + 24 h for a weekday market.
    function test_override_l1OpensAtTheEvidenceEnd() public {
        esc = _deploy(address(0));
        uint256 id = _create();
        assertEq(esc.overrideOpensAt(id), T + 24 hours);
        _warpTo(T + 24 hours - 1);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.OverrideTooEarly.selector, T + 24 hours)
        );
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        _warpTo(T + 24 hours);
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Voided));
    }

    /// The race the review found: the first usable round lands in the last
    /// hour of the window (a quiet feed's heartbeat), so it is provable only
    /// after T + 24 h. The override must not open before it is.
    function test_override_cannotBeatARoundStillInItsFinalityHour() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 24 hours - 1);
        _warpTo(T + 24 hours + 30 minutes);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.SequencerHistoryNotFinal.selector, T + 25 hours - 1
            )
        );
        esc.resolve(id, r, upRound);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.OverrideTooEarly.selector, T + 25 hours)
        );
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        _warpTo(T + 25 hours - 1);
        esc.resolve(id, r, upRound);
        assertEq(esc.getMarket(id).settleRoundId, r, "the valid round settled first");
        _warpTo(T + 25 hours);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
    }

    function test_override_onlyTheOverrideKey() public {
        uint256 id = _create();
        _warpTo(T + 25 hours);
        vm.expectRevert(SigmaThesisEscrow.NotOverrideKey.selector);
        vm.prank(AUTHORITY);
        esc.overrideVoid(id);
        vm.expectRevert(SigmaThesisEscrow.NotOverrideKey.selector);
        vm.prank(BOB);
        esc.overrideVoid(id);
    }

    function test_override_cannotTouchAResolvedMarket() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        _warpTo(T + 30 hours);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Resolved));
    }

    /// A valid round written inside the evidence window still settles after
    /// the override has opened, as long as it has not executed.
    function test_override_validRoundStillSettlesUntilTheOverrideExecutes() public {
        uint256 id = _create();
        uint80 r = feed.push(102e8, T + 24 hours - 60);
        _warpTo(T + 25 hours);
        esc.resolve(id, r, upRound);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
    }

    /// The third decision (THESIS-BOOK-SPEC.md R10): "no matter which void
    /// path fires, Sigma's five percent rake is always collected first". The
    /// override credits the held legs exactly as a resolution does, and the
    /// refunds return the stakes net of the rake, never the rake.
    function test_override_collectsTheRakeAndRefundsStakesNetOfIt() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 50e6, 50e6);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.held, 150e6);
        assertEq(uint256(m.heldSigma) + m.heldAuthor + m.heldCreator, 2.5e6, "5% of the trade held");
        _warpTo(T + 25 hours);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.MarketVoided(id, 2, T + 25 hours);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.RakeReleased(id, TREASURY, 1.5e6, 0.5e6, 0.5e6);
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        assertEq(esc.feesOwed(TREASURY), 1.5e6, "Sigma's 3% collected on the void");
        assertEq(esc.feesOwed(AUTHOR), 0.5e6);
        assertEq(esc.feesOwed(CREATOR), 0.5e6);
        SigmaThesisEscrow.Market memory v = esc.getMarket(id);
        assertEq(v.held, 147.5e6, "the legs left the market");
        assertEq(uint256(v.heldSigma) + v.heldAuthor + v.heldCreator, 0);
        uint256 bobBefore = usdc.balanceOf(BOB);
        uint256 creatorBefore = usdc.balanceOf(CREATOR);
        vm.prank(CAROL); // anyone may return a refund; only the owner is paid
        esc.refundFor(id, BOB);
        esc.refundFor(id, CREATOR);
        assertEq(usdc.balanceOf(BOB) - bobBefore, 47.5e6, "the stake net of its rake");
        assertEq(usdc.balanceOf(CREATOR) - creatorBefore, SEED);
        assertEq(esc.getMarket(id).held, 0, "refunds plus legs pay out the market to the unit");
        assertEq(esc.totalHeld(), 2.5e6, "the legs stay owed until their payees withdraw");
        vm.expectRevert(SigmaThesisEscrow.NothingToClaim.selector);
        esc.refundFor(id, BOB);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotResolved.selector, id));
        esc.claimFor(id, BOB);
        vm.prank(TREASURY);
        esc.withdrawFees(TREASURY);
        assertEq(usdc.balanceOf(TREASURY), 1.5e6);
        _assertSolvent();
    }

    /// The creator's cancel is a void too: whatever legs a module held are
    /// collected, never stranded in the market (on the order book there are
    /// none, since cancelMarket needs a market with no fill).
    function test_cancelMarket_collectsAnyHeldLegs() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 20e6, 20e6);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.RakeReleased(id, TREASURY, 0.6e6, 0.2e6, 0.2e6);
        vm.prank(CREATOR);
        esc.cancelMarket(id);
        assertEq(esc.getMarket(id).held, 119e6);
        esc.refundFor(id, BOB);
        esc.refundFor(id, CREATOR);
        assertEq(esc.getMarket(id).held, 0);
        assertEq(esc.feesOwed(TREASURY) + esc.feesOwed(AUTHOR) + esc.feesOwed(CREATOR), 1e6);
        _assertSolvent();
    }

    // ── The rake: 3/1/1, snapshotted, credited, pulled ──────────────────────

    function test_rake_creditsThreeLegsAtSettlement() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 100e6, 0);
        // The accepted default base: 5% of the pot, capped at the losing side.
        esc.setSettlementRake(id, 200e6, 100e6);
        uint80 r = feed.push(102e8, T + 60);
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.RakeReleased(id, TREASURY, 6e6, 2e6, 2e6);
        _settle(id, r);
        assertEq(esc.feesOwed(TREASURY), 6e6, "Sigma 3%");
        assertEq(esc.feesOwed(AUTHOR), 2e6, "author 1%");
        assertEq(esc.feesOwed(CREATOR), 2e6, "creator 1%");
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.held, 190e6, "the legs left the market");
        assertEq(uint256(m.heldSigma) + m.heldAuthor + m.heldCreator, 0);
        assertEq(esc.totalHeld(), 200e6, "and stay held until withdrawn");
        _assertSolvent();
    }

    function test_rake_samePersonTakesBothOnePercentLegs() public {
        esc.setPullSeed(true);
        uint256 id = _create(CREATOR, true, ABOVE);
        vm.prank(BOB);
        esc.trade(id, 100e6, 0);
        esc.setSettlementRake(id, 200e6, 100e6);
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        assertEq(esc.feesOwed(TREASURY), 6e6);
        assertEq(esc.feesOwed(CREATOR), 4e6, "author == creator: one 2% leg");
        assertEq(esc.feesOwed(AUTHOR), 0);
    }

    function test_rake_cappedAtTheLosingSideLegsProRata() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 900e6, 0);
        // 5% of a 1,000 pot is 50; the losing side holds only 20.
        esc.setSettlementRake(id, 1_000e6, 20e6);
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        assertEq(esc.feesOwed(TREASURY), 12e6);
        assertEq(esc.feesOwed(AUTHOR), 4e6);
        assertEq(esc.feesOwed(CREATOR), 4e6);
    }

    function test_rake_perTradeLegsAreHeldUntilSettlement() public {
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 100e6, 100e6);
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.heldSigma, 3e6);
        assertEq(m.heldAuthor, 1e6);
        assertEq(m.heldCreator, 1e6);
        assertEq(
            esc.feesOwed(TREASURY) + esc.feesOwed(AUTHOR) + esc.feesOwed(CREATOR),
            0,
            "not credited while Open"
        );
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        assertEq(esc.feesOwed(TREASURY), 3e6);
        assertEq(esc.feesOwed(AUTHOR), 1e6);
        assertEq(esc.feesOwed(CREATOR), 1e6);
    }

    function test_rake_neverExceedsWhatTheMarketHolds() public {
        uint256 id = _create();
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.RakeExceedsHeld.selector, id));
        vm.prank(BOB);
        esc.trade(id, 1e6, 1_000e6);
        // At settlement a pool's base is capped by the market's room instead,
        // so an over-promising pool cannot make a provable market stick.
        vm.prank(BOB);
        esc.trade(id, 10e6, 0);
        esc.setSettlementRake(id, 1_000_000e6, type(uint256).max);
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        assertEq(esc.feesOwed(TREASURY) + esc.feesOwed(AUTHOR) + esc.feesOwed(CREATOR), 10e6);
        assertEq(esc.getMarket(id).held, 0);
    }

    /// No base the pool returns can make a provable market unresolvable: an
    /// underflowed amount from unchecked pool math used to overflow
    /// `base * 500` and panic on every resolve (review finding R4). A huge
    /// per-trade base is refused cleanly, never with a panic.
    function test_rake_anyBaseFromThePoolStillResolves() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.RakeExceedsHeld.selector, id));
        vm.prank(BOB);
        esc.trade(id, 10e6, type(uint256).max);
        vm.prank(BOB);
        esc.trade(id, 10e6, 0);
        esc.setSettlementRake(id, type(uint256).max, type(uint256).max);
        _settle(id, feed.push(102e8, T + 60));
        assertEq(uint8(_status(id)), uint8(SigmaThesisEscrow.Status.Resolved));
        assertEq(esc.feesOwed(TREASURY), 66e6, "the rake is the market's whole room");
        assertEq(esc.feesOwed(AUTHOR), 22e6);
        assertEq(esc.feesOwed(CREATOR), 22e6);
        assertEq(esc.getMarket(id).held, 0);
        _assertSolvent();
    }

    function test_rake_snapshotIgnoresLaterLimits() public {
        uint64 nextMonday = uint64(MONDAY + 7 days + 16 hours);
        uint256 id = _createFull(AUTHOR, true, ABOVE, nextMonday - 1 hours, nextMonday, SEED);
        SigmaThesisEscrow.Limits memory l = _limits();
        l.minTrade = 5e6;
        l.minWindow = 48 hours;
        _schedule(abi.encodeCall(esc.setLimits, (l)));
        // The live market keeps its own terms: its minimum trade, its window.
        assertEq(esc.getMarket(id).minTrade, 1e6);
        assertEq(esc.getMarket(id).sigmaBps, 300);
        vm.prank(BOB);
        esc.trade(id, 1e6, 0);
        // A new market takes the new limits.
        uint64 t2 = uint64(MONDAY + 4 days + 16 hours);
        uint256 id2 = _createFull(AUTHOR, true, ABOVE, t2 - 1 hours, t2, SEED);
        assertEq(esc.getMarket(id2).minTrade, 5e6);
        uint64 t3 = uint64(MONDAY + 3 days + 15 hours); // 24 h after now: now too short
        uint256 nowTs = _now();
        _expectCreateRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.WindowTooShort.selector, uint256(t3) - nowTs, 48 hours
            ),
            ABOVE,
            t3 - 1 hours,
            t3,
            SEED
        );
    }

    /// forge-config: default.fuzz.runs = 512
    function testFuzz_rakeLegsSumToTheRake(uint96 base, uint96 cap, bool samePerson) public {
        address author = samePerson ? CREATOR : AUTHOR;
        uint256 id = _create(author, true, ABOVE);
        vm.prank(BOB);
        esc.trade(id, 1e6, 0);
        // Fund the market so the cap, not the custody check, binds.
        usdc.mint(BOB, uint256(cap) + 1);
        if (cap > 0) {
            uint256 amount = uint256(cap) > 1e6 ? uint256(cap) : 1e6;
            vm.prank(BOB);
            esc.trade(id, amount, 0);
        }
        uint256 room = esc.getMarket(id).held;
        uint256 expected = (uint256(base) * 500 + 9_999) / 10_000;
        if (expected > cap) expected = cap;
        if (expected > room) expected = room;
        esc.setSettlementRake(id, base, cap);
        uint80 r = feed.push(102e8, T + 60);
        _settle(id, r);
        uint256 s = esc.feesOwed(TREASURY);
        uint256 a = esc.feesOwed(author);
        uint256 c = samePerson ? 0 : esc.feesOwed(CREATOR);
        assertEq(s + a + c, base == 0 ? 0 : expected, "legs sum to the rake");
        if (base != 0) {
            assertEq(
                a,
                samePerson ? (expected * 200) / 500 : (expected * 100) / 500,
                "author leg floored"
            );
            assertEq(c, samePerson ? 0 : (expected * 100) / 500, "creator leg floored");
            assertLe(s - (expected * 300) / 500, 2, "Sigma takes at most the dust");
        }
        _assertSolvent();
    }

    // ── Withdrawals ─────────────────────────────────────────────────────────

    function test_withdraw_eachPayeePullsItsOwnCredit() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 100e6, 0);
        esc.setSettlementRake(id, 200e6, 100e6);
        _settle(id, feed.push(102e8, T + 60));
        address[3] memory payees = [TREASURY, AUTHOR, CREATOR];
        uint256[3] memory owed = [uint256(6e6), 2e6, 2e6];
        for (uint256 i; i < 3; ++i) {
            uint256 before = usdc.balanceOf(CAROL);
            vm.expectEmit(address(esc));
            emit SigmaThesisEscrow.FeesWithdrawn(payees[i], CAROL, owed[i]);
            vm.prank(payees[i]);
            esc.withdrawFees(CAROL);
            assertEq(usdc.balanceOf(CAROL) - before, owed[i]);
            vm.expectRevert(SigmaThesisEscrow.NothingToWithdraw.selector);
            vm.prank(payees[i]);
            esc.withdrawFees(CAROL);
        }
        vm.expectRevert(SigmaThesisEscrow.ZeroAddress.selector);
        vm.prank(TREASURY);
        esc.withdrawFees(address(0));
        assertEq(esc.totalHeld(), 190e6);
        _assertSolvent();
    }

    /// A payee USDC has frozen blocks no one: resolve credits it, everyone
    /// else withdraws, and it can still withdraw to another address.
    function test_withdraw_aFrozenPayeeBlocksNoOne() public {
        usdc.setBlacklisted(AUTHOR, true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 100e6, 100e6);
        _settle(id, feed.push(102e8, T + 60));
        vm.prank(TREASURY);
        esc.withdrawFees(TREASURY);
        vm.prank(CREATOR);
        esc.withdrawFees(CREATOR);
        vm.expectRevert(bytes("MockThesisUSDC: blacklisted"));
        vm.prank(AUTHOR);
        esc.withdrawFees(AUTHOR);
        vm.prank(AUTHOR);
        esc.withdrawFees(CAROL);
        assertEq(esc.feesOwed(AUTHOR), 0);
    }

    function test_claim_paysTheOwnerFromItsMarketOnly() public {
        esc.setPullSeed(true);
        uint256 a = _create();
        uint256 b = _create();
        vm.prank(BOB);
        esc.trade(b, 400e6, 0);
        _settle(a, feed.push(102e8, T + 60));
        _settle(b, SigmaChainlinkRound.roundIdOf(1, 2));
        // The pool says BOB won 150 on market a, which holds only 100.
        esc.setWinnings(a, BOB, 150e6);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketUnderfunded.selector, a));
        esc.claimFor(a, BOB);
        esc.setWinnings(a, BOB, 100e6);
        uint256 before = usdc.balanceOf(BOB);
        vm.prank(CAROL);
        esc.claimFor(a, BOB);
        assertEq(usdc.balanceOf(BOB) - before, 100e6, "paid to the owner, not the caller");
        assertEq(esc.getMarket(b).held, 500e6, "market b untouched");
        vm.expectRevert(SigmaThesisEscrow.NothingToClaim.selector);
        esc.claimFor(a, BOB);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotVoided.selector, a));
        esc.refundFor(a, CREATOR);
        _assertSolvent();
    }

    // ── Pause ───────────────────────────────────────────────────────────────

    function test_pause_stopsNewMarketsAndTradesOnly() public {
        esc.setPullSeed(true);
        uint256 settles = _create();
        uint256 voids = _create();
        vm.prank(BOB);
        esc.trade(settles, 100e6, 100e6);
        vm.prank(BOB);
        usdc.transfer(address(esc), 1e6); // a stray transfer for sweepExcess

        vm.expectRevert(SigmaThesisEscrow.NotAuthority.selector);
        esc.setPaused(true);
        vm.prank(AUTHORITY);
        esc.setPaused(true);

        vm.expectRevert(SigmaThesisEscrow.Paused.selector);
        vm.prank(CREATOR);
        esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, AUTHOR, SEED, 50);
        vm.expectRevert(SigmaThesisEscrow.Paused.selector);
        vm.prank(BOB);
        esc.trade(settles, 10e6, 0);

        // Everything else still works while paused.
        _settle(settles, feed.push(102e8, T + 60));
        esc.setWinnings(settles, BOB, 50e6);
        esc.claimFor(settles, BOB);
        vm.prank(TREASURY);
        esc.withdrawFees(TREASURY);
        esc.sweepExcess();
        _overrideAtOpening(voids);
        esc.refundFor(voids, CREATOR);
        assertTrue(esc.paused());

        vm.prank(AUTHORITY);
        esc.setPaused(false);
        uint64 t2 = uint64(MONDAY + 4 days + 16 hours);
        _createFull(AUTHOR, true, ABOVE, t2 - 1 hours, t2, SEED);
        _assertSolvent();
    }

    function test_trade_gates() public {
        uint256 id = _create();
        vm.expectRevert(bytes("harness: below minTrade"));
        vm.prank(BOB);
        esc.trade(id, 1e6 - 1, 0);
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        vm.prank(BOB);
        esc.trade(id, 1e6, 0);
    }

    // ── Custody ─────────────────────────────────────────────────────────────

    function test_custody_feeOnTransferIsRefused() public {
        uint256 id = _create();
        usdc.setTransferFeeBps(100);
        vm.expectRevert(SigmaQuoteTransfer.QuoteDeliveryMismatch.selector);
        vm.prank(BOB);
        esc.trade(id, 10e6, 0);
    }

    function test_custody_theSeedIsPulledOnlyWhenThePoolMovesIt() public {
        uint256 stored = _create();
        assertEq(usdc.balanceOf(address(esc)), 0, "stored, not moved");
        esc.setPullSeed(true);
        uint256 pulled = _create();
        assertEq(esc.getMarket(pulled).held, SEED);
        assertEq(esc.getMarket(stored).held, 0);
        assertEq(esc.totalHeld(), SEED);
        _assertSolvent();
    }

    function test_custody_sweepExcessCreditsTheTreasury() public {
        vm.expectRevert(SigmaThesisEscrow.NothingToSweep.selector);
        esc.sweepExcess();
        vm.prank(BOB);
        usdc.transfer(address(esc), 7e6);
        vm.prank(CAROL);
        assertEq(esc.sweepExcess(), 7e6);
        assertEq(esc.feesOwed(TREASURY), 7e6);
        assertEq(esc.totalHeld(), 7e6);
        _assertSolvent();
    }

    function test_reentrancy_theLockHolds() public {
        vm.prank(BOB);
        usdc.transfer(address(esc), 7e6);
        esc.sweepExcess();
        usdc.setReenter(address(esc), abi.encodeCall(esc.withdrawFees, (CAROL)));
        vm.expectRevert(SigmaThesisEscrow.Reentrancy.selector);
        vm.prank(TREASURY);
        esc.withdrawFees(TREASURY);
        assertEq(esc.feesOwed(TREASURY), 7e6);
    }

    // ── The pool seam: what the core enforces whatever the pool does ────────

    /// `_pullStake`, the only USDC intake, applies the trading gate itself: a
    /// pool path that skips `_tradableMarket` still takes nothing while
    /// paused, at or after closeAt (even with the settling round public), or
    /// once the market is no longer Open (review findings C3, R3).
    function test_seam_pullStakeAppliesTheTradingGateItself() public {
        uint256 id = _create();
        vm.prank(BOB);
        esc.pullUngated(id, 5e6);
        assertEq(esc.getMarket(id).held, 5e6, "inside the gate it works like a trade");
        vm.prank(AUTHORITY);
        esc.setPaused(true);
        vm.expectRevert(SigmaThesisEscrow.Paused.selector);
        vm.prank(BOB);
        esc.pullUngated(id, 5e6);
        vm.prank(AUTHORITY);
        esc.setPaused(false);
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        vm.prank(BOB);
        esc.pullUngated(id, 5e6);
        uint80 r = feed.push(102e8, T + 60);
        _warpTo(T + 30 minutes);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        vm.prank(BOB);
        esc.pullUngated(id, 500e6);
        _settle(id, r);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketNotOpen.selector, id));
        vm.prank(BOB);
        esc.pullUngated(id, 5e6);
        assertEq(esc.getMarket(id).held, 5e6);
        _assertSolvent();
    }

    /// A pool entry point that forgets `nonReentrant` cannot move money:
    /// both money paths of the seam refuse outside the lock (review R3).
    function test_seam_moneyPathsRunOnlyUnderTheLock() public {
        uint256 id = _create();
        vm.expectRevert(SigmaThesisEscrow.LockNotHeld.selector);
        vm.prank(BOB);
        esc.pullUnlocked(id, 5e6);
        vm.expectRevert(SigmaThesisEscrow.LockNotHeld.selector);
        esc.accrueUnlocked(id, 5e6);
        vm.prank(BOB);
        esc.trade(id, 5e6, 5e6); // the same moves under the lock
        assertEq(esc.getMarket(id).held, 5e6);
    }

    /// The escrow is never a position owner, so nothing a pool books for the
    /// contract itself can be paid back into it and swept to the treasury
    /// (review R3).
    function test_seam_theEscrowCannotOwnAPosition() public {
        uint256 id = _create();
        _settle(id, feed.push(102e8, T + 60));
        esc.setWinnings(id, address(esc), 1);
        vm.expectRevert(SigmaThesisEscrow.OwnerIsEscrow.selector);
        esc.claimFor(id, address(esc));
        uint256 voids = _createFull(
            AUTHOR,
            true,
            ABOVE,
            uint64(MONDAY + 7 days + 15 hours),
            uint64(MONDAY + 7 days + 16 hours),
            SEED
        );
        _overrideAtOpening(voids);
        vm.expectRevert(SigmaThesisEscrow.OwnerIsEscrow.selector);
        esc.refundFor(voids, address(esc));
    }

    /// The pool sees a market as a memory copy: equal to the stored market,
    /// and with no storage handle to write through (the state itself is
    /// private, so a pool assigning to it does not compile; review findings
    /// ORACLE-5, R3, C4).
    function test_seam_thePoolReadsACopy() public {
        esc.setPullSeed(true);
        uint256 id = _create();
        vm.prank(BOB);
        esc.trade(id, 40e6, 40e6);
        assertEq(abi.encode(esc.marketCopy(id)), abi.encode(esc.getMarket(id)));
        assertEq(uint8(esc.marketCopy(99).status), uint8(SigmaThesisEscrow.Status.None));
    }

    // ── Admin ───────────────────────────────────────────────────────────────

    function test_timelock_edges() public {
        SigmaThesisEscrow.Limits memory l = _limits();
        l.minDistanceBps = 100;
        bytes memory data = abi.encodeCall(esc.setLimits, (l));
        vm.expectRevert(SigmaThesisEscrow.NotTimelock.selector);
        vm.prank(AUTHORITY);
        esc.setLimits(l);
        vm.expectRevert(SigmaThesisEscrow.NotAuthority.selector);
        esc.scheduleAdmin(data);
        vm.expectRevert(SigmaThesisEscrow.TimelockOpNotAllowed.selector);
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(abi.encodeCall(esc.setPaused, (true)));

        vm.prank(AUTHORITY);
        bytes32 opId = esc.scheduleAdmin(data);
        vm.expectRevert(SigmaThesisEscrow.TimelockAlreadyQueued.selector);
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(data);
        _warpTo(NOW0 + 48 hours - 1);
        vm.expectRevert(SigmaThesisEscrow.TimelockNotReady.selector);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);
        _warpTo(NOW0 + 48 hours + 14 days + 1);
        vm.expectRevert(SigmaThesisEscrow.TimelockExpired.selector);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);

        // Re-queue after expiry, execute inside the grace, cancel another.
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(data);
        _warpTo(_now() + 48 hours + 14 days);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);
        assertEq(esc.getLimits().minDistanceBps, 100);
        vm.prank(AUTHORITY);
        bytes32 other = esc.scheduleAdmin(abi.encodeCall(esc.setTreasury, (CAROL)));
        vm.prank(AUTHORITY);
        esc.cancelAdmin(other);
        vm.expectRevert(SigmaThesisEscrow.TimelockNotQueued.selector);
        vm.prank(AUTHORITY);
        esc.cancelAdmin(other);
        assertTrue(opId != other);
    }

    function test_limits_boundsAreCompiled() public {
        SigmaThesisEscrow.Limits[14] memory bad;
        for (uint256 i; i < bad.length; ++i) {
            bad[i] = _limits();
        }
        bad[0].minWindow = 59 minutes;
        bad[1].maxWindow = 30 days + 1;
        bad[2].closeBuffer = 4 minutes;
        bad[3].closeBuffer = 24 hours;
        bad[4].sessionClose = 1 days + 1;
        bad[5].sessionDays = 0;
        bad[6].minSeed = 0;
        bad[7].minDistanceBps = 5_001;
        // Weekend deadlines: the 24/5 feeds write nothing then (review C1, R1).
        bad[8].sessionDays = SigmaTradingHours.MONDAY_TO_FRIDAY | 0x20; // + Saturday
        bad[9].sessionDays = 0x40; // Sunday alone
        bad[10].sessionDays = 0x80; // no such weekday
        // The third decision: the $1 floor and R12's bounds hold through the
        // timelock too.
        bad[11].minTrade = 999_999;
        bad[12].rateMax = 1_001;
        bad[13].rateWindow = 3_601;
        for (uint256 i; i < bad.length; ++i) {
            bytes memory data = abi.encodeCall(esc.setLimits, (bad[i]));
            vm.prank(AUTHORITY);
            esc.scheduleAdmin(data);
            _warpTo(_now() + 48 hours);
            vm.expectRevert(SigmaThesisEscrow.InvalidLimits.selector);
            vm.prank(AUTHORITY);
            esc.executeAdmin(data);
        }
    }

    function test_authority_twoStepTransfer() public {
        address next = address(0x2A11CE);
        _schedule(abi.encodeCall(esc.transferAuthority, (next)));
        assertEq(esc.pendingAuthority(), next);
        assertEq(esc.authority(), AUTHORITY, "nothing moves until the new key accepts");
        vm.expectRevert(SigmaThesisEscrow.NotPendingAuthority.selector);
        vm.prank(BOB);
        esc.acceptAuthority();
        vm.expectEmit(address(esc));
        emit SigmaThesisEscrow.AuthorityTransferred(AUTHORITY, next);
        vm.prank(next);
        esc.acceptAuthority();
        assertEq(esc.authority(), next);
        assertEq(esc.pendingAuthority(), address(0));
        vm.expectRevert(SigmaThesisEscrow.NotAuthority.selector);
        vm.prank(AUTHORITY);
        esc.setPaused(true);
        vm.prank(next);
        esc.setPaused(true);
        assertTrue(esc.paused());
    }

    function test_overrideKey_twoStepRotation() public {
        uint256 id = _create();
        address next = address(0x20FE4);
        vm.expectRevert(SigmaThesisEscrow.NotTimelock.selector);
        vm.prank(AUTHORITY);
        esc.proposeOverrideKey(next);
        _schedule(abi.encodeCall(esc.proposeOverrideKey, (next)));
        assertEq(esc.overrideKey(), OVERRIDE);
        vm.expectRevert(SigmaThesisEscrow.NotPendingOverrideKey.selector);
        vm.prank(AUTHORITY);
        esc.acceptOverrideKey();
        vm.prank(next);
        esc.acceptOverrideKey();
        assertEq(esc.overrideKey(), next);
        _warpTo(esc.overrideOpensAt(id));
        vm.expectRevert(SigmaThesisEscrow.NotOverrideKey.selector);
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
        vm.prank(next);
        esc.overrideVoid(id);
    }

    /// "The feed halt" (THESIS-BOOK-SPEC.md, third decision): disableFeed
    /// stops new markets on the feed and halts its live markets at once, so a
    /// module refuses their buys; they still settle. Only re-enabling waits
    /// on the timelock, and it lifts the halt.
    function test_feeds_disableStopsNewMarketsAndHaltsLiveOnes() public {
        uint256 live = _create();
        uint64 nextMonday = uint64(MONDAY + 7 days + 16 hours);
        uint256 later = _createFull(AUTHOR, true, ABOVE, nextMonday - 1 hours, nextMonday, SEED);
        vm.prank(BOB);
        esc.trade(live, 1e6, 0);
        assertFalse(esc.feedHalted(live));
        vm.expectRevert(SigmaThesisEscrow.NotAuthority.selector);
        esc.disableFeed(address(feed));
        vm.prank(AUTHORITY);
        esc.disableFeed(address(feed));
        _expectCreateRevert(
            abi.encodeWithSelector(SigmaThesisEscrow.FeedNotEnabled.selector, address(feed)),
            ABOVE,
            CLOSE,
            T,
            SEED
        );
        // The live markets on it are halted at once: no new buys...
        assertTrue(esc.feedHalted(live));
        assertTrue(esc.feedHalted(later));
        vm.expectRevert(bytes("harness: feed halted"));
        vm.prank(BOB);
        esc.trade(live, 1e6, 0);
        // ...and they still settle.
        _settle(live, feed.push(102e8, T + 60));
        assertEq(uint8(_status(live)), uint8(SigmaThesisEscrow.Status.Resolved));
        // Re-enabling goes through the timelock, and is checked again.
        bytes memory wrong = abi.encodeCall(esc.setFeed, (address(feed), 6, 86_400));
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(wrong);
        _warpTo(_now() + 48 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.FeedDecimalsMismatch.selector, address(feed), 6, 8
            )
        );
        vm.prank(AUTHORITY);
        esc.executeAdmin(wrong);
        assertTrue(esc.feedHalted(later), "still halted until the re-enable executes");
        _schedule(abi.encodeCall(esc.setFeed, (address(feed), 8, 86_400)));
        (bool enabled,,) = esc.feeds(address(feed));
        assertTrue(enabled);
        assertFalse(esc.feedHalted(later), "re-enabled: its live markets take buys again");
        vm.prank(BOB);
        esc.trade(later, 1e6, 0);
    }

    function test_treasury_changeAffectsLaterResolutionsOnly() public {
        uint256 first = _create();
        uint256 second = _create();
        vm.prank(BOB);
        esc.trade(first, 100e6, 100e6);
        vm.prank(BOB);
        esc.trade(second, 100e6, 100e6);
        _settle(first, feed.push(102e8, T + 60));
        address next = address(0x2EEA);
        _schedule(abi.encodeCall(esc.setTreasury, (next)));
        esc.resolve(second, SigmaChainlinkRound.roundIdOf(1, 2), upRound);
        assertEq(esc.feesOwed(TREASURY), 3e6, "credited before the change, stays");
        assertEq(esc.feesOwed(next), 3e6);
    }

    // ── The uniqueness property ─────────────────────────────────────────────

    /// Across random histories (gaps, zero and negative answers, an optional
    /// sequencer outage), at most one round id passes the proof, and when the
    /// rule names a round, it is exactly that one.
    /// forge-config: default.fuzz.runs = 128
    function testFuzz_atMostOneRoundSettles(uint256 seed) public {
        MockThesisFeed f = new MockThesisFeed(8, "FUZZ-USD");
        MockThesisFeed up = new MockThesisFeed(0, "uptime");
        up.setMissingReverts(true);
        uint256 base = NOW0;
        up.pushTo(1, 0, base - 30 days, base - 30 days);
        bool outage = seed % 2 == 0;
        uint256 downAt = base + 2 hours + (seed >> 8) % 6 hours;
        uint256 upAt = downAt + 1 minutes + (seed >> 16) % 30 minutes;
        if (outage) {
            up.pushTo(1, 1, downAt, downAt);
            up.pushTo(1, 0, upAt, upAt);
        }
        uint256 n = 3 + (seed >> 24) % 28;
        uint256 t = base;
        for (uint256 i; i < n; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            t += 1 + r % 50 minutes;
            int256 answer = r % 7 == 0
                ? int256(0)
                : (r % 11 == 0 ? -int256(1) : int256(100e8 + int256(r % 1e8)));
            uint80 id = f.push(answer, t);
            if (r % 13 == 0 && i > 0) f.setMissing(id, true);
        }
        uint256 deadline = base + (seed >> 32) % (t - base + 1);
        vm.warp(t + 2 hours);

        // The reference rule, written plainly.
        uint80 expected;
        bool sawBefore;
        for (uint64 a = 1; a <= n; ++a) {
            uint80 id = SigmaChainlinkRound.roundIdOf(1, a);
            SigmaChainlinkRound.Round memory r = rounds.readRound(address(f), id);
            if (!r.exists) continue;
            if (r.updatedAt < deadline) {
                sawBefore = true;
                continue;
            }
            if (r.updatedAt >= deadline + 24 hours || r.answer <= 0) continue;
            bool seqOk = !outage || r.updatedAt < downAt || r.updatedAt >= upAt + 1 hours;
            if (seqOk) {
                if (sawBefore) expected = id;
                break;
            }
        }

        uint256 passed;
        uint80 winner;
        for (uint64 a = 1; a <= n; ++a) {
            uint80 id = SigmaChainlinkRound.roundIdOf(1, a);
            SigmaChainlinkRound.Round memory r = rounds.readRound(address(f), id);
            uint80 hint = SigmaChainlinkRound.roundIdOf(1, 1);
            if (outage && r.exists && r.updatedAt >= downAt) {
                hint = SigmaChainlinkRound.roundIdOf(1, r.updatedAt >= upAt ? 3 : 2);
            }
            try rounds.firstUsableRound(address(f), 1, deadline, address(up), id, hint) returns (
                SigmaChainlinkRound.Evidence memory ev
            ) {
                ++passed;
                winner = ev.roundId;
            } catch {}
        }
        assertLe(passed, 1, "at most one round settles");
        assertEq(winner, expected, "and it is the rule's round");
    }

    // ── Gas ─────────────────────────────────────────────────────────────────

    /// The caller's gas for each entry point, on the stand-in pool (its hooks
    /// cost almost nothing, so these are the foundation's own costs). Run with
    /// `forge test --match-test test_gas -vv`.
    function test_gas_createAndResolve() public {
        vm.prank(CREATOR);
        uint256 g = gasleft();
        uint256 id = esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, AUTHOR, SEED, 50);
        g -= gasleft();
        console2.log("createMarket (seed stored, not moved)       %d", g);

        vm.prank(BOB);
        esc.trade(id, 100e6, 100e6);
        uint80 r = feed.push(102e8, T + 60);
        _warpTo(T + 2 hours);
        g = gasleft();
        esc.resolve(id, r, upRound);
        g -= gasleft();
        console2.log("resolve, OP, first round after T, rake held %d", g);

        // An outage around a Thursday deadline: five rounds land in the grace
        // hour and are skipped, as NVDA's did on 2026-11-05.
        uint64 t2 = uint64(MONDAY + 3 days + 16 hours);
        uint256 id2 = _createFull(AUTHOR, true, ABOVE, t2 - 1 hours, t2, SEED);
        uptime.pushTo(1, 1, t2 - 2 minutes, t2 - 2 minutes);
        uint80 back = uptime.pushTo(1, 0, t2 + 3 minutes, t2 + 3 minutes);
        for (uint256 i; i < 5; ++i) {
            feed.push(101e8, t2 + 5 minutes + i * 10 minutes);
        }
        uint80 r2 = feed.push(102e8, t2 + 2 hours);
        _warpTo(t2 + 3 hours + 1);
        g = gasleft();
        esc.resolve(id2, r2, back);
        g -= gasleft();
        console2.log("resolve, OP, 5 rounds skipped after outage  %d", g);
        assertEq(esc.getMarket(id2).settleRoundId, r2);

        uint64 t3 = uint64(MONDAY + 7 days + 16 hours);
        uint256 id3 = _createFull(AUTHOR, true, ABOVE, t3 - 1 hours, t3, SEED);
        _warpTo(esc.overrideOpensAt(id3));
        vm.prank(OVERRIDE);
        g = gasleft();
        esc.overrideVoid(id3);
        g -= gasleft();
        console2.log("overrideVoid                                %d", g);

        vm.prank(TREASURY);
        g = gasleft();
        esc.withdrawFees(TREASURY);
        g -= gasleft();
        console2.log("withdrawFees                                %d", g);
    }
}
