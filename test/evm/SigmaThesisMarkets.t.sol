// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaThesisMarkets} from "../../contracts/evm/SigmaThesisMarkets.sol";
import {SigmaThesisBook} from "../../contracts/evm/SigmaThesisBook.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {MockThesisFeed, MockThesisUSDC, ThesisRoundHarness} from "./SigmaThesisEscrowMocks.sol";

/// The order-book thesis escrow (THESIS-BOOK-SPEC.md) against the foundation's
/// mocks. Every figure in the worked-example tests is the spec's, computed by
/// the spec's independent integer model, to the unit. The founder's third
/// decision (2026-12-11) is covered by its own sections: the void that always
/// collects the rake (R10), full exits (R3.6), the feed halt (R3.2) and the
/// rate limit (R12, R11.7).
///
/// Clock as in SigmaThesisEscrow.t.sol: Monday 2026-12-14 15:00 UTC, deadline
/// T Tuesday 16:00 UTC, trading closes an hour before. Use `_now()` after a
/// warp (foundry-via-ir-warp-gotcha).
contract SigmaThesisMarketsTest is Test {
    uint256 internal constant MONDAY = 1_797_206_400;
    uint256 internal constant NOW0 = MONDAY + 15 hours;
    uint64 internal constant T = uint64(MONDAY + 1 days + 16 hours);
    uint64 internal constant CLOSE = T - 1 hours;
    int256 internal constant A0 = 100e8;
    uint256 internal constant ABOVE = 101e8;

    uint8 internal constant BUY_YES = 0;
    uint8 internal constant BUY_NO = 1;
    uint8 internal constant SELL_YES = 2;
    uint8 internal constant SELL_NO = 3;
    uint8 internal constant FILLED = 1;
    uint8 internal constant REST = 2;
    uint8 internal constant IOC = 3;
    uint8 internal constant FILL_CAP = 4;
    uint8 internal constant BOOK_FULL = 5;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant OVERRIDE = address(0x0FE4);
    address internal constant TREASURY = address(0x7EEA);
    /// The worked example's author, who also creates (the toast flow).
    address internal constant A = address(0xA07);
    address internal constant C = address(0xC0FFEE);
    address internal constant T1 = address(0x7001);
    address internal constant T2 = address(0x7002);
    address internal constant T3 = address(0x7003);
    address internal constant T4 = address(0x7004);
    address internal constant T5 = address(0x7005);
    address internal constant T6 = address(0x7006);

    MockThesisFeed internal feed;
    MockThesisFeed internal uptime;
    MockThesisUSDC internal usdc;
    ThesisRoundHarness internal rounds;
    SigmaThesisMarkets internal esc;
    SigmaThesisBook internal book;
    uint80 internal upRound;

    function setUp() public {
        vm.warp(NOW0);
        feed = new MockThesisFeed(8, "NVDA-USD (24/5)");
        feed.push(A0, NOW0 - 10 minutes);
        uptime = new MockThesisFeed(0, "L2 Sequencer Uptime Status Feed");
        uptime.setMissingReverts(true);
        upRound = uptime.pushTo(1, 0, NOW0 - 30 days, NOW0 - 30 days);
        usdc = new MockThesisUSDC();
        rounds = new ThesisRoundHarness();
        (esc, book) = _deploy(64, 8, true);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    /// The deploy defaults: $1 minimum, 64 a side, 8 fills, sells on, and
    /// R12's 30 actions per key per 60 seconds.
    function _limits(uint16 sideCap, uint8 fillCap, bool sells)
        internal
        pure
        returns (SigmaThesisEscrow.Limits memory)
    {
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
            maxSeed: 10_000e6,
            minTrade: 1e6,
            sideCap: sideCap,
            fillCap: fillCap,
            sells: sells,
            rateMax: 30,
            rateWindow: 60
        });
    }

    function _deploy(uint16 sideCap, uint8 fillCap, bool sells)
        internal
        returns (SigmaThesisMarkets e, SigmaThesisBook b)
    {
        return _deployL(_limits(sideCap, fillCap, sells));
    }

    /// A fresh escrow with R12's limit set to `rateMax` per `rateWindow`.
    function _deployRate(uint16 rateMax, uint32 rateWindow) internal returns (SigmaThesisMarkets, SigmaThesisBook) {
        SigmaThesisEscrow.Limits memory l = _limits(64, 8, true);
        l.rateMax = rateMax;
        l.rateWindow = rateWindow;
        return _deployL(l);
    }

    function _deployL(SigmaThesisEscrow.Limits memory l) internal returns (SigmaThesisMarkets e, SigmaThesisBook b) {
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
        e = new SigmaThesisMarkets(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), l, fs);
        b = e.book();
        address[8] memory who = [A, C, T1, T2, T3, T4, T5, T6];
        for (uint256 i; i < who.length; ++i) {
            usdc.mint(who[i], 1_000_000e6);
            vm.prank(who[i]);
            usdc.approve(address(e), type(uint256).max);
        }
    }

    function _fund(address who) internal {
        usdc.mint(who, 1_000e6);
        vm.prank(who);
        usdc.approve(address(esc), type(uint256).max);
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _warpTo(uint256 t) internal {
        if (_now() < t) vm.warp(t);
    }

    /// A market whose author is `author`, created (and seeded) by `creator`.
    function _open(address creator, address author, uint256 seed, uint8 seedPrice) internal returns (uint256) {
        vm.prank(creator);
        return esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, author, seed, seedPrice);
    }

    function _place(address who, uint256 id, uint8 kind, uint8 price, uint64 qty) internal returns (uint64) {
        vm.prank(who);
        return esc.placeOrder(id, kind, price, qty, false);
    }

    function _ioc(address who, uint256 id, uint8 kind, uint8 price, uint64 qty) internal returns (uint64) {
        vm.prank(who);
        return esc.placeOrder(id, kind, price, qty, true);
    }

    function _bal(address who) internal view returns (uint256) {
        return usdc.balanceOf(who);
    }

    function _pos(uint256 id, address who) internal view returns (SigmaThesisMarkets.Position memory p, uint256 credit) {
        return esc.positionOf(id, who);
    }

    function _held(uint256 id) internal view returns (uint256) {
        return esc.getMarket(id).held;
    }

    function _legs(uint256 id) internal view returns (uint256 s, uint256 a, uint256 c) {
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        return (m.heldSigma, m.heldAuthor, m.heldCreator);
    }

    function _settleYes(uint256 id) internal {
        uint80 r = feed.push(102e8, uint256(T) + 60);
        _warpTo(uint256(T) + 2 hours);
        esc.resolve(id, r, upRound);
    }

    function _settleNo(uint256 id) internal {
        uint80 r = feed.push(100e8, uint256(T) + 60);
        _warpTo(uint256(T) + 2 hours);
        esc.resolve(id, r, upRound);
    }

    function _void(uint256 id) internal {
        _warpTo(esc.overrideOpensAt(id));
        vm.prank(OVERRIDE);
        esc.overrideVoid(id);
    }

    function _close(uint256 id) internal {
        _warpTo(CLOSE);
        esc.closeOrders(id, 1_000);
    }

    /// "The feed halt": the authority's disableFeed, at once.
    function _halt() internal {
        vm.prank(AUTHORITY);
        esc.disableFeed(address(feed));
    }

    function _cancel(address who, uint256 id, uint64 orderId) internal {
        vm.prank(who);
        esc.cancelOrder(id, orderId);
    }

    /// R12: `who`'s stored window in market `id`.
    function _rate(uint256 id, address who) internal view returns (uint64 start, uint32 count) {
        return book.rateOf(id, who);
    }

    function _expectPlaceRevert(bytes4 err, address who, uint256 id, uint8 kind, uint8 price, uint64 qty) internal {
        vm.expectRevert(err);
        vm.prank(who);
        esc.placeOrder(id, kind, price, qty, false);
    }

    /// The spec's worked example, up to the close (toast case: A authors and
    /// creates, so the rake is Sigma 3% and A 2%). A $1,050 seed at 50c is
    /// 2,000 shares exactly: $1,000 of value plus its $50 fee.
    function _workedExample() internal returns (uint256 id) {
        id = _open(A, A, 1_050e6, 50);
        assertEq(_bal(A), 1_000_000e6 - 1_050e6, "seed pulled, fee included");
        _place(T1, id, BUY_YES, 55, 400e6);
        _place(T2, id, BUY_NO, 50, 600e6);
        _place(T3, id, BUY_YES, 60, 500e6);
        _place(T4, id, BUY_NO, 45, 1_000e6);
        _place(T5, id, BUY_YES, 56, 300e6);
    }

    // ── The worked example (THESIS-BOOK-SPEC.md) ────────────────────────────

    function test_workedExample_fillsAndPulls() public {
        uint256 id = _open(A, A, 1_050e6, 50);
        SigmaThesisBook.Order memory seed = book.orderOf(id, 1);
        assertEq(seed.owner, A);
        assertEq(seed.rem, 2_000e6);
        assertEq(seed.lock, 1_050e6, "an ordinary buy's lock: value + rake");

        // T1 rests: nothing offers NO at the open.
        assertEq(_place(T1, id, BUY_YES, 55, 400e6), 2);
        assertEq(1_000_000e6 - _bal(T1), 231e6, "T1 lock 220 + 11");

        // T2's NO takes T1 first (the better price), then the seed.
        vm.expectEmit(true, true, true, true, address(esc));
        emit SigmaThesisMarkets.Filled(id, 2, 3, 55, 400e6, 220e6, 11e6, 180e6, 9e6);
        vm.expectEmit(true, true, true, true, address(esc));
        emit SigmaThesisMarkets.Filled(id, 1, 3, 50, 200e6, 100e6, 5e6, 100e6, 5e6);
        _place(T2, id, BUY_NO, 50, 600e6);
        assertEq(1_000_000e6 - _bal(T2), 294e6, "T2 pays 280 + 14");

        _place(T3, id, BUY_YES, 60, 500e6);
        assertEq(1_000_000e6 - _bal(T3), 315e6);

        // T4: 500 fill at YES 60 (NO 40), 500 rest at YES 55 (NO 45).
        vm.expectEmit(true, true, true, true, address(esc));
        emit SigmaThesisMarkets.Filled(id, 4, 5, 60, 500e6, 300e6, 15e6, 200e6, 10e6);
        _place(T4, id, BUY_NO, 45, 1_000e6);
        assertEq(1_000_000e6 - _bal(T4), 446_250_000, "210 + lock 225 + 11.25");
        assertEq(book.orderOf(id, 5).lock, 236_250_000);

        // T5 takes T4's rest at T4's price: 1¢ a share of improvement.
        vm.expectEmit(true, true, true, true, address(esc));
        emit SigmaThesisMarkets.Filled(id, 5, 6, 55, 300e6, 135e6, 6_750_000, 165e6, 8_250_000);
        _place(T5, id, BUY_YES, 56, 300e6);
        assertEq(1_000_000e6 - _bal(T5), 173_250_000);
        assertEq(book.orderOf(id, 5).lock, 94_500_000, "200 left at 45c + 4.50");

        SigmaThesisMarkets.Pool memory pl = esc.poolOf(id);
        assertEq(pl.sets, 1_400e6);
        assertTrue(pl.anyFill);
        assertFalse(pl.anyTransfer);
        (uint256 s, uint256 a, uint256 c) = _legs(id);
        assertEq(s, 42e6);
        assertEq(a, 28e6);
        assertEq(c, 0);
        assertEq(_held(id), 2_509_500_000, "sets 1,400 + legs 70 + locks 1,039.50");
        (bool bidFound, uint8 bid) = book.bestLevel(id, 0);
        (bool askFound, uint8 ask) = book.bestLevel(id, 1);
        assertTrue(bidFound && askFound);
        assertEq(bid, 50);
        assertEq(ask, 55);
    }

    function test_workedExample_settleYes() public {
        uint256 id = _workedExample();
        _close(id);
        (, uint256 credA) = _pos(id, A);
        (, uint256 credT4) = _pos(id, T4);
        assertEq(credA, 945e6, "the seed's unfilled 1,800 shares and their unused fee");
        assertEq(credT4, 94_500_000);
        _settleYes(id);
        assertEq(esc.claimFor(id, A), 1_145e6);
        assertEq(esc.claimFor(id, T1), 400e6);
        assertEq(esc.claimFor(id, T3), 500e6);
        assertEq(esc.claimFor(id, T5), 300e6);
        assertEq(esc.claimFor(id, T4), 94_500_000);
        vm.expectRevert(SigmaThesisEscrow.NothingToClaim.selector);
        esc.claimFor(id, T2);
        assertEq(esc.feesOwed(TREASURY), 42e6);
        assertEq(esc.feesOwed(A), 28e6);
        assertEq(_held(id), 0, "paid out to the unit");
        // A: +$95 on the seed's 200 filled shares (after its $5 fee), +$28 of
        // legs.
        vm.prank(A);
        esc.withdrawFees(A);
        assertEq(_bal(A), 1_000_000e6 + 123e6);
    }

    function test_workedExample_settleNo() public {
        uint256 id = _workedExample();
        _close(id);
        _settleNo(id);
        assertEq(esc.claimFor(id, A), 945e6);
        assertEq(esc.claimFor(id, T2), 600e6);
        assertEq(esc.claimFor(id, T4), 894_500_000);
        assertEq(_held(id), 0);
        assertEq(_bal(T2), 1_000_000e6 + 306e6);
        assertEq(_bal(T4), 1_000_000e6 + 448_250_000);
    }

    /// The spec's void column (third decision: "Sigma's five percent rake is
    /// always collected first"). No share changed hands, so each key gets
    /// back what its fills cost without the rake, plus its credit, and the
    /// legs are paid as on resolution: the author +$23.00 (its $28 of legs,
    /// less its $5 of rake), T1 -$11.00, T2 -$14.00, T3 -$15.00, T4 -$16.75,
    /// T5 -$8.25, and Sigma's $42.00 makes the column sum to zero.
    function test_workedExample_voidRefundsWhatEachPaidWithoutTheRake() public {
        uint256 id = _workedExample();
        _close(id);
        _void(id);
        assertFalse(esc.poolOf(id).anyTransfer, "MINT fills only: refund mode");
        assertEq(esc.feesOwed(TREASURY), 42e6, "Sigma's legs, collected on the void");
        assertEq(esc.feesOwed(A), 28e6, "the author's legs, collected on the void");
        assertEq(esc.refundFor(id, A), 1_045e6, "100 of filled seed value + 945 of credit");
        assertEq(esc.refundFor(id, T1), 220e6);
        assertEq(esc.refundFor(id, T2), 280e6);
        assertEq(esc.refundFor(id, T3), 300e6);
        assertEq(esc.refundFor(id, T4), 429_500_000, "335 of fills + 94.50 of credit");
        assertEq(esc.refundFor(id, T5), 165e6);
        assertEq(_held(id), 0, "refunds plus legs pay out the vault to the unit");
        vm.prank(A);
        esc.withdrawFees(A);
        assertEq(_bal(A), 1_000_000e6 + 23e6);
        assertEq(_bal(T1), 1_000_000e6 - 11e6);
        assertEq(_bal(T2), 1_000_000e6 - 14e6);
        assertEq(_bal(T3), 1_000_000e6 - 15e6);
        assertEq(_bal(T4), 1_000_000e6 - 16_750_000);
        assertEq(_bal(T5), 1_000_000e6 - 8_250_000);
        assertEq(esc.feesOwed(TREASURY), 42e6);
    }

    /// The worked example's sells continuation: T1 lists 100 YES at 54c and
    /// T6 takes them (NORMAL_YES). Returns the market before the close.
    function _sellsContinuation() internal returns (uint256 id) {
        id = _workedExample();
        // T1 lists 100 YES at 54c; it rests (the best bid is the seed's 50).
        assertEq(_place(T1, id, SELL_YES, 54, 100e6), 7);
        // T6 buys them: NORMAL_YES at 54, T6 pays 54 + 2.70, T1 is owed 54.
        vm.expectEmit(true, true, true, true, address(esc));
        emit SigmaThesisMarkets.Filled(id, 7, 8, 54, 100e6, 54e6, 0, 54e6, 2_700_000);
        _place(T6, id, BUY_YES, 54, 100e6);
        assertTrue(esc.poolOf(id).anyTransfer);
        (, uint256 cred) = _pos(id, T1);
        assertEq(cred, 54e6);
        (uint256 s, uint256 a,) = _legs(id);
        assertEq(s, 43_620_000);
        assertEq(a, 29_080_000);
        assertEq(_held(id), 2_566_200_000, "the spec's vault before the close");
    }

    /// A void after a sale pays 50c a share, and the rake stays collected:
    /// the author +$24.08, T1 -$27.00 (counting its $54 from the sale), T3
    /// -$65.00, T5 -$23.25, T6 -$6.70, T2 +$6.00, T4 +$48.25, and Sigma
    /// collects $43.62. The nets sum to zero.
    function test_sells_voidPaysFiftyFiftyAndKeepsTheRake() public {
        uint256 id = _sellsContinuation();
        _close(id);
        _void(id);
        assertEq(esc.feesOwed(TREASURY), 43_620_000);
        assertEq(esc.feesOwed(A), 29_080_000);
        // 50c a share, plus credit, never the rake.
        assertEq(esc.refundFor(id, A), 1_045e6, "200 YES at 50c + 945 of credit");
        assertEq(esc.refundFor(id, T1), 204e6, "300 YES at 50c + its 54 of sale credit");
        assertEq(esc.refundFor(id, T2), 300e6);
        assertEq(esc.refundFor(id, T3), 250e6);
        assertEq(esc.refundFor(id, T4), 494_500_000, "800 NO at 50c + 94.50 of credit");
        assertEq(esc.refundFor(id, T5), 150e6);
        assertEq(esc.refundFor(id, T6), 50e6);
        assertEq(_held(id), 0);
        vm.prank(A);
        esc.withdrawFees(A);
        assertEq(_bal(A), 1_000_000e6 + 24_080_000);
        assertEq(_bal(T1), 1_000_000e6 - 27e6);
        assertEq(_bal(T2), 1_000_000e6 + 6e6);
        assertEq(_bal(T3), 1_000_000e6 - 65e6);
        assertEq(_bal(T4), 1_000_000e6 + 48_250_000);
        assertEq(_bal(T5), 1_000_000e6 - 23_250_000);
        assertEq(_bal(T6), 1_000_000e6 - 6_700_000);
    }

    /// The sells continuation's resolutions, the spec's figures: if YES wins,
    /// T6 +$43.30, T1 +$123.00, the author +$124.08; if NO wins, T6 -$56.70,
    /// T1 -$177.00, the author -$75.92.
    function test_sells_settleYesAndNo() public {
        uint256 id = _sellsContinuation();
        _close(id);
        uint256 snap = vm.snapshotState();
        _settleYes(id);
        esc.claimFor(id, T6);
        esc.claimFor(id, T1);
        esc.claimFor(id, A);
        vm.prank(A);
        esc.withdrawFees(A);
        assertEq(_bal(T6), 1_000_000e6 + 43_300_000);
        assertEq(_bal(T1), 1_000_000e6 + 123e6);
        assertEq(_bal(A), 1_000_000e6 + 124_080_000);
        vm.revertToState(snap);
        _settleNo(id);
        vm.expectRevert(SigmaThesisEscrow.NothingToClaim.selector);
        esc.claimFor(id, T6);
        esc.claimFor(id, T1);
        esc.claimFor(id, A);
        vm.prank(A);
        esc.withdrawFees(A);
        assertEq(_bal(T6), 1_000_000e6 - 56_700_000);
        assertEq(_bal(T1), 1_000_000e6 - 177e6);
        assertEq(_bal(A), 1_000_000e6 - 75_920_000);
    }

    // ── R3: the checks, in order ────────────────────────────────────────────
    // 1 TradingClosed, 2 FeedHalted (buys only), 3 PriceOutOfRange,
    // 4 BadQuantity, 5 SellsClosed, 6 BelowMinimum (full exits exempt),
    // 7 NotEnoughShares, 8 RateLimited; then matching (SelfTrade).

    function test_r3_errorsInOrder() public {
        uint256 id = _open(A, A, 100e6, 50);
        // 3 before 4: a bad price and a bad quantity report the price.
        vm.expectRevert(SigmaThesisBook.PriceOutOfRange.selector);
        _place(T1, id, BUY_YES, 0, 0);
        vm.expectRevert(SigmaThesisBook.PriceOutOfRange.selector);
        _place(T1, id, BUY_YES, 100, 10e6);
        vm.expectRevert(SigmaThesisBook.BadQuantity.selector);
        _place(T1, id, BUY_YES, 50, 0);
        vm.expectRevert(SigmaThesisBook.BadQuantity.selector);
        _place(T1, id, BUY_YES, 50, 10e6 + 1);
        vm.expectRevert(SigmaThesisBook.BadQuantity.selector);
        _place(T1, id, BUY_YES, 50, 1e15 + 10_000);
        // No carve-out: the author's tiny NO fails like anyone's, on size.
        vm.expectRevert(SigmaThesisBook.BelowMinimum.selector);
        _place(A, id, BUY_NO, 50, 10_000);
        // 6: $0.99 of value.
        vm.expectRevert(SigmaThesisBook.BelowMinimum.selector);
        _place(T1, id, BUY_YES, 99, 1e6);
        // 7: a sell of shares not held.
        vm.expectRevert(SigmaThesisBook.NotEnoughShares.selector);
        _place(T1, id, SELL_YES, 50, 10e6);
        vm.expectRevert(SigmaThesisBook.BadKind.selector);
        _place(T1, id, 4, 50, 10e6);
        // None of those refusals was counted (R12): T1 has no window yet.
        (uint64 w, uint32 c) = _rate(id, T1);
        assertEq(c, 0, "a refused instruction is never counted");
        assertEq(w, 0);
        // 2 before 3: on a halted feed a buy reports the halt, whatever else
        // is wrong with it; a sell skips check 2.
        _halt();
        vm.expectRevert(SigmaThesisBook.FeedHalted.selector);
        _place(T1, id, BUY_YES, 0, 0);
        vm.expectRevert(SigmaThesisBook.FeedHalted.selector);
        _place(T1, id, BUY_NO, 100, 10e6 + 1);
        vm.expectRevert(SigmaThesisBook.PriceOutOfRange.selector);
        _place(T1, id, SELL_YES, 0, 0);
        vm.expectRevert(SigmaThesisBook.PriceOutOfRange.selector);
        _place(T1, id, SELL_NO, 100, 10e6);
        // 1 before 2: after the close every order is refused, whatever else
        // is wrong, the halt included.
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _place(T1, id, BUY_YES, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _place(T1, id, SELL_NO, 50, 10e6);
    }

    /// On OP, check 1 is the core's gate: the pause comes before the halt.
    function test_r3_pauseBeforeTheHalt() public {
        uint256 id = _open(A, A, 100e6, 50);
        _halt();
        vm.prank(AUTHORITY);
        esc.setPaused(true);
        vm.expectRevert(SigmaThesisEscrow.Paused.selector);
        _place(T1, id, BUY_YES, 0, 0);
        vm.prank(AUTHORITY);
        esc.setPaused(false);
        vm.expectRevert(SigmaThesisBook.FeedHalted.selector);
        _place(T1, id, BUY_YES, 0, 0);
    }

    /// R3.8 comes after every other placement check and before matching: a
    /// key out of actions gets the earlier errors first, RateLimited for an
    /// order that would otherwise be accepted, and RateLimited, not
    /// SelfTrade, for an order that would cross its own.
    function test_r3_rateLimitedIsTheLastPlacementCheck() public {
        (esc, book) = _deployRate(2, 60);
        uint256 id = _open(A, A, 105e6, 50);
        _place(T1, id, BUY_NO, 50, 10e6); // takes 10 from the seed: T1 holds 10 NO
        _place(T1, id, BUY_NO, 40, 10e6); // rests: a YES ask at 60
        (, uint32 c) = _rate(id, T1);
        assertEq(c, 2);
        // 7 before 8: more NO than T1 holds.
        _expectPlaceRevert(SigmaThesisBook.NotEnoughShares.selector, T1, id, SELL_NO, 50, 20e6);
        // 6 before 8: too small, and not a full exit.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 50, 1e6);
        // 3 and 4 before 8.
        _expectPlaceRevert(SigmaThesisBook.PriceOutOfRange.selector, T1, id, BUY_YES, 0, 10e6);
        _expectPlaceRevert(SigmaThesisBook.BadQuantity.selector, T1, id, BUY_YES, 50, 0);
        // 8: an order that passes every other check.
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 45, 10e6);
        // 8 before matching: this one would cross T1's own ask at 60.
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 60, 10e6);
        // A full exit is limited like any order.
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, SELL_NO, 1, 10e6);
        // 2 before 8 on a halted feed.
        _halt();
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T1, id, BUY_YES, 45, 10e6);
        (, c) = _rate(id, T1);
        assertEq(c, 2, "no refusal was counted");
    }

    /// R8's errors in order: TradingClosed, NotResting, NotOrderOwner,
    /// RateLimited (an accepted cancel counts like a placement).
    function test_r8_cancelErrorsInOrder() public {
        (esc, book) = _deployRate(2, 60);
        uint256 id = _open(A, A, 105e6, 50);
        uint64 o1 = _place(T1, id, BUY_YES, 40, 10e6);
        uint64 o2 = _place(T1, id, BUY_YES, 41, 10e6);
        uint64 other = _place(T2, id, BUY_YES, 42, 10e6);
        // T1 is out of actions: the earlier errors still come first.
        vm.expectRevert(SigmaThesisBook.NotResting.selector);
        _cancel(T1, id, 99);
        vm.expectRevert(SigmaThesisBook.NotOrderOwner.selector);
        _cancel(T1, id, other);
        vm.expectRevert(SigmaThesisBook.RateLimited.selector);
        _cancel(T1, id, o1);
        assertEq(book.orderOf(id, o1).rem, 10e6, "the refused cancel changed nothing");
        // A cancel on a halted feed is accepted, and counted.
        _halt();
        _cancel(T2, id, other);
        (, uint32 c2) = _rate(id, T2);
        assertEq(c2, 2, "T2's placement and its cancel");
        // 1 before everything: after the close, even a key with no orders
        // cancelling another key's order gets TradingClosed.
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _cancel(T5, id, o2);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _cancel(T1, id, 99);
    }

    /// R3 checks 5, 6 and 7 on a sell: SellsClosed before BelowMinimum, and
    /// BelowMinimum before NotEnoughShares.
    function test_r3_sellChecksInOrder() public {
        uint256 id = _open(A, A, 105e6, 50);
        // Sells on, nothing held, $0.005 of value: size first (5 before 6).
        vm.expectRevert(SigmaThesisBook.BelowMinimum.selector);
        _place(T1, id, SELL_YES, 50, 10_000);
        (esc, book) = _deploy(64, 8, false);
        uint256 off = _open(A, A, 105e6, 50);
        // Sells off: the same order reports SellsClosed (4 before 5).
        vm.expectRevert(SigmaThesisBook.SellsClosed.selector);
        _place(T1, off, SELL_YES, 50, 10_000);
    }

    function test_r3_sellsClosedBeforeShares() public {
        (esc, book) = _deploy(64, 8, false);
        uint256 id = _open(A, A, 100e6, 50);
        vm.expectRevert(SigmaThesisBook.SellsClosed.selector);
        _place(T1, id, SELL_YES, 50, 10e6);
    }

    /// "No never-short carve-out ... both sides open to everyone": the
    /// author's and creator's keys buy and sell NO like anyone's.
    function test_noCarveOut_authorAndCreatorTradeNo() public {
        uint256 id = _open(C, A, 105e6, 50);
        assertEq(book.orderOf(id, 1).owner, C, "the seed is the creator's");
        // The author takes NO from the creator's seed.
        _place(A, id, BUY_NO, 50, 10e6);
        (SigmaThesisMarkets.Position memory pa,) = _pos(id, A);
        assertEq(pa.no, 10e6);
        // The author sells it back out as a resting NO ask.
        _place(A, id, SELL_NO, 60, 10e6);
        // The creator bids NO below its own seed's price: it rests.
        _place(C, id, BUY_NO, 45, 10e6);
        // A NO bid at 55 is a YES ask at 45: it would cross the creator's own
        // 50c seed, so it is refused as a self-trade, like anyone's.
        vm.expectRevert(SigmaThesisBook.SelfTrade.selector);
        _place(C, id, BUY_NO, 55, 10e6);
    }

    function test_selfTrade_revertsWholeOrder() public {
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_NO, 40, 10e6); // ask at YES 60
        uint256 before = _bal(T1);
        vm.expectRevert(SigmaThesisBook.SelfTrade.selector);
        _place(T1, id, BUY_YES, 60, 10e6);
        assertEq(_bal(T1), before);
        assertEq(book.bookOf(id).nextId, 3, "a failed order uses no id");
    }

    // ── R3.6: full exits (third decision: "Exempt full exits") ──────────────

    /// A holder can always sell a whole free YES or NO balance, whatever it
    /// is worth: a SELL_NO and a SELL_YES under $1, each IOC (filling) and
    /// GTC (resting). A partial sell of the same balance is BelowMinimum.
    function test_fullExit_belowTheMinimum_iocAndGtc() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: 200 YES bid at 50
        _place(T1, id, BUY_NO, 50, 2e6); // $1.00 of NO from the seed
        _place(T2, id, BUY_NO, 50, 2e6);
        _place(T3, id, BUY_NO, 45, 10e6); // rests: a YES ask at 55
        _place(T4, id, BUY_YES, 55, 4e6); // takes 4 from T3
        _place(T5, id, BUY_YES, 55, 2e6); // takes 2 more
        // A partial sell of T1's 2 NO: $0.40, and not a full exit.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 40, 1e6);
        // T1's whole 2 NO at 40c ($0.80), IOC: it fills against T3's resting
        // NO bid at T3's 45c (NORMAL_NO).
        uint256 b1 = _bal(T1);
        uint64 o = _ioc(T1, id, SELL_NO, 40, 2e6);
        assertEq(_bal(T1) - b1, 900_000);
        assertEq(book.orderOf(id, o).rem, 0, "nothing of it rests");
        // T2's whole 2 NO at 48c ($0.96), GTC: nothing crosses, so it rests.
        o = _place(T2, id, SELL_NO, 48, 2e6);
        assertEq(book.orderOf(id, o).rem, 2e6, "a full exit rests like any order");
        (SigmaThesisMarkets.Position memory p2,) = _pos(id, T2);
        assertEq(p2.no, 0, "its shares are in the book, not free");
        // T4's whole 4 YES at 20c ($0.80), IOC: it fills T2's resting sell
        // (MERGE at 52) and then the seed (NORMAL_YES at 50).
        uint256 b4 = _bal(T4);
        _ioc(T4, id, SELL_YES, 20, 4e6);
        assertEq(_bal(T4) - b4, 1_040_000 + 1e6);
        (, uint256 cred2) = _pos(id, T2);
        assertEq(cred2, 960_000, "T2's resting exit filled at its own 48c");
        // T5's whole 2 YES at 45c ($0.90), GTC, once nothing bids: it rests.
        _cancel(A, id, 1);
        o = _place(T5, id, SELL_YES, 45, 2e6);
        assertEq(book.orderOf(id, o).rem, 2e6);
        address[] memory who = new address[](6);
        (who[0], who[1], who[2], who[3], who[4], who[5]) = (A, T1, T2, T3, T4, T5);
        _checkR11(id, who);
    }

    /// "Free" excludes shares already resting in the owner's sells, and a
    /// full exit is the whole balance of that side (tightened 2026-12-12):
    /// the whole balance with its resting part is NotEnoughShares, and the
    /// free part while a sell of that side rests is BelowMinimum. A single
    /// lot (0.01 share) is accepted as a full exit at 99c and at 1c once
    /// nothing else of that side rests.
    function test_fullExit_wholeFreeBalance_andOneLot() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        // One lot of YES at 99c ($0.0099).
        _place(T4, id, BUY_NO, 45, 10e6); // rests: a YES ask at 55
        _place(T3, id, BUY_YES, 55, 2_010_000); // 2.01 YES from T4 ($1.1055)
        _ioc(T3, id, SELL_YES, 50, 2e6); // 2 sold to the seed ($1.00): 0.01 free, none rests
        uint64 lotYes = _place(T3, id, SELL_YES, 99, 10_000);
        assertEq(book.orderOf(id, lotYes).rem, 10_000, "one lot rests at 99c");
        // The free part of a NO balance while a NO sell of T1's rests.
        _place(T1, id, BUY_NO, 50, 4e6); // 4 NO from the seed
        _place(T1, id, SELL_NO, 60, 2_500_000); // 2.5 of them rest: 1.5 free
        _expectPlaceRevert(SigmaThesisBook.NotEnoughShares.selector, T1, id, SELL_NO, 40, 4e6);
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 40, 1e6);
        // $0.60, the whole free part: not a full exit while the 2.5 rest.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 40, 1_500_000);
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(p1.no, 1_500_000, "the refusal moved nothing");
        // One lot of NO at 1c ($0.0001): it fills T4's NO bid at 45c.
        _place(T2, id, BUY_NO, 50, 3_010_000); // 3.01 NO from the seed
        _ioc(T2, id, SELL_NO, 45, 3e6); // 3 sold to T4 ($1.35): 0.01 free, none rests
        uint256 b2 = _bal(T2);
        _place(T2, id, SELL_NO, 1, 10_000);
        assertEq(_bal(T2) - b2, 4_500, "one lot at T4's 45c");
        address[] memory who = new address[](5);
        (who[0], who[1], who[2], who[3], who[4]) = (A, T1, T2, T3, T4);
        _checkR11(id, who);
    }

    // ── R3.6 tightened (second round, 2026-12-12) ───────────────────────────
    // A full exit is a sell of exactly the owner's free balance of a side
    // while none of its sells of that side rests, so a key holds at most one
    // sell under $1 per side. The book counts each key's resting SELL_YES
    // and SELL_NO orders; _checkR11 compares the counts with a scan of the
    // book after each of these tests.

    /// The whole free YES under $1 while a YES sell of the same key rests is
    /// BelowMinimum; the same sell once that resting sell has been filled
    /// is a full exit; and once a resting sell is cancelled its shares come
    /// back, so the whole free balance, now with them, is the full exit.
    function test_fullExit_notWhileASellOfThatSideRests() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T4, id, BUY_NO, 45, 5_010_000); // a YES ask at 55, used up below
        _place(T1, id, BUY_YES, 55, 3e6); // 3 YES from T4
        _place(T2, id, BUY_YES, 55, 2_010_000); // 2.01 YES from T4: T4's bid is gone
        _place(T1, id, SELL_YES, 60, 2e6); // $1.20 rests: 1 YES stays free
        (uint16 sy, uint16 sn) = book.restingSellsOf(id, T1);
        assertEq(sy, 1, "a resting SELL_YES counts");
        assertEq(sn, 0);
        // The whole free YES, $0.40, GTC or IOC: not while the 2 rest.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_YES, 40, 1e6);
        vm.expectRevert(SigmaThesisBook.BelowMinimum.selector);
        _ioc(T1, id, SELL_YES, 40, 1e6);
        // T5 takes T1's resting sell whole (NORMAL_YES at 60): it ended.
        _place(T5, id, BUY_YES, 60, 2e6);
        (sy,) = book.restingSellsOf(id, T1);
        assertEq(sy, 0, "a sell filled to zero leaves the count");
        // The same sell is now a full exit: it fills the seed at 50.
        uint256 b1 = _bal(T1);
        _place(T1, id, SELL_YES, 40, 1e6);
        assertEq(_bal(T1) - b1, 500_000, "1 YES to the seed at its 50c");
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(p1.yes, 0);
        // T2 rests most of its 2.01 YES; the one lot left free cannot go.
        uint64 t2Sell = _place(T2, id, SELL_YES, 70, 2e6);
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T2, id, SELL_YES, 99, 10_000);
        // Cancelled: its 2 YES come back, so the one lot is a part now.
        _cancel(T2, id, t2Sell);
        (sy,) = book.restingSellsOf(id, T2);
        assertEq(sy, 0, "a cancelled sell leaves the count");
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T2, id, SELL_YES, 99, 10_000);
        // The whole 2.01 YES under $1 ($0.9849 at 49c) is the full exit; it
        // fills the seed at 50.
        uint256 b2 = _bal(T2);
        _place(T2, id, SELL_YES, 49, 2_010_000);
        assertEq(_bal(T2) - b2, 1_005_000, "2.01 YES to the seed at its 50c");
        address[] memory who = new address[](5);
        (who[0], who[1], who[2], who[3], who[4]) = (A, T1, T2, T4, T5);
        _checkR11(id, who);
    }

    /// The dust cycle (Risk 15): rest most of a balance, then sell the one
    /// lot left: BelowMinimum, so one key never holds two sells under $1 on
    /// one side. And a full exit already resting, then more shares bought,
    /// then another sell under $1 of that side: BelowMinimum. At $1 or more
    /// the rule does not apply.
    function test_fullExit_dustCycleRefused() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T4, id, BUY_NO, 45, 10e6); // a YES ask at 55
        _place(T1, id, BUY_YES, 55, 2_010_000); // 2.01 YES from T4
        _place(T1, id, SELL_YES, 60, 2e6); // most of it rests ($1.20): 0.01 free
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_YES, 99, 10_000);
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_YES, 1, 10_000);
        // T2: 4 YES from T4, 2.5 of them sold to the seed, then its whole
        // 1.5 YES rests as a full exit under $1 ($0.90 at 60c).
        _place(T2, id, BUY_YES, 55, 4e6);
        _ioc(T2, id, SELL_YES, 50, 2_500_000);
        uint64 exit = _place(T2, id, SELL_YES, 60, 1_500_000);
        assertEq(book.orderOf(id, exit).rem, 1_500_000, "the full exit rests");
        // More YES bought: the whole new free balance under $1 is refused
        // while the first exit rests ($0.90 at 45c).
        _place(T2, id, BUY_YES, 55, 2e6);
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T2, id, SELL_YES, 45, 2e6);
        (uint16 sy,) = book.restingSellsOf(id, T2);
        assertEq(sy, 1, "one sell under $1 on the YES side");
        // At $1 it is an ordinary sell: it fills the seed at 50.
        uint256 b2 = _bal(T2);
        _place(T2, id, SELL_YES, 50, 2e6);
        assertEq(_bal(T2) - b2, 1e6);
        address[] memory who = new address[](4);
        (who[0], who[1], who[2], who[3]) = (A, T1, T2, T4);
        _checkR11(id, who);
    }

    /// A resting sell of the other side does not matter: a key exits its
    /// whole YES while a SELL_NO of its rests, and its whole NO while a
    /// SELL_YES of its rests. Its NO side stays bound by its own sell.
    function test_fullExit_otherSideSellDoesNotMatter() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T4, id, BUY_NO, 45, 10e6); // a YES ask at 55
        _place(T3, id, BUY_NO, 50, 3e6); // 3 NO from the seed
        _place(T3, id, BUY_YES, 55, 2e6); // 2 YES from T4
        _cancel(A, id, 1); // the seed goes: nothing bids at 50
        _place(T3, id, SELL_NO, 60, 2e6); // $1.20 rests, a YES bid at 40: 1 NO free
        // The whole 2 YES under $1 ($0.90 at 45c) beside the NO sell: a full
        // exit. It rests: T3's own bid at 40 does not cross it.
        uint64 yesExit = _place(T3, id, SELL_YES, 45, 2e6);
        assertEq(book.orderOf(id, yesExit).rem, 2e6);
        (uint16 sy, uint16 sn) = book.restingSellsOf(id, T3);
        assertEq(sy, 1);
        assertEq(sn, 1);
        // The whole free NO ($0.60) while T3's NO sell rests: refused.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T3, id, SELL_NO, 60, 1e6);
        // T5 buys T3's resting NO whole (NORMAL_NO at NO 60): it ended.
        _place(T5, id, BUY_NO, 60, 2e6);
        (sy, sn) = book.restingSellsOf(id, T3);
        assertEq(sy, 1, "the YES exit still rests");
        assertEq(sn, 0);
        // Now the whole 1 NO is a full exit beside the resting YES exit.
        uint64 noExit = _place(T3, id, SELL_NO, 60, 1e6);
        assertEq(book.orderOf(id, noExit).rem, 1e6, "it rests: T3's YES ask at 45 does not cross 40");
        (sy, sn) = book.restingSellsOf(id, T3);
        assertEq(sy, 1);
        assertEq(sn, 1);
        address[] memory who = new address[](4);
        (who[0], who[1], who[2], who[3]) = (A, T3, T4, T5);
        _checkR11(id, who);
    }

    /// OP's counts move wherever a sell leaves the book, not only on a fill
    /// or a cancel: an evicted sell leaves its owner's count (and its shares
    /// come back, so the whole free balance is a full exit again), and the
    /// crank returns every resting sell, partial batches included, leaving
    /// every count at 0.
    function test_fullExit_countsFollowEvictionAndTheCrank() public {
        (esc, book) = _deploy(2, 8, true);
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T4, id, BUY_NO, 45, 10e6); // a YES ask at 55
        _place(T1, id, BUY_YES, 55, 3e6); // 3 YES from T4
        uint64 t1Sell = _place(T1, id, SELL_YES, 70, 2e6); // the ask side is full (2)
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_YES, 40, 1e6);
        // T5's NO bid at 35c is a YES ask at 65, better than the worst ask
        // (T1's 70, the newest there): T1's sell is evicted.
        _place(T5, id, BUY_NO, 35, 10e6);
        assertEq(book.orderOf(id, t1Sell).rem, 0, "evicted");
        (uint16 sy,) = book.restingSellsOf(id, T1);
        assertEq(sy, 0, "an evicted sell leaves the count");
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(p1.yes, 3e6, "its shares came back");
        // The whole 3 YES under $1 ($0.99 at 33c) is a full exit again; it
        // fills the seed at 50.
        uint256 b1 = _bal(T1);
        _place(T1, id, SELL_YES, 33, 3e6);
        assertEq(_bal(T1) - b1, 1_500_000);
        // T2 rests a NO sell beside the seed: the bid side is full (2).
        _place(T2, id, BUY_NO, 50, 4e6); // 4 NO from the seed
        uint64 t2Sell = _place(T2, id, SELL_NO, 70, 2e6); // a YES bid at 30
        address[] memory who = new address[](5);
        (who[0], who[1], who[2], who[3], who[4]) = (A, T1, T2, T4, T5);
        _checkR11(id, who);
        // The crank, one order a call: the seed (the best bid) first, then
        // T2's sell.
        _warpTo(CLOSE);
        esc.closeOrders(id, 1);
        (, uint16 sn) = book.restingSellsOf(id, T2);
        assertEq(sn, 1, "still resting");
        _checkSells(id, who);
        esc.closeOrders(id, 1);
        assertEq(book.orderOf(id, t2Sell).rem, 0, "returned by the crank");
        (, sn) = book.restingSellsOf(id, T2);
        assertEq(sn, 0, "a sell the crank returns leaves the count");
        esc.closeOrders(id, 1_000);
        _checkSells(id, who);
        (SigmaThesisMarkets.Position memory p2,) = _pos(id, T2);
        assertEq(p2.no, 4e6, "its shares came back");
    }

    /// A refused instruction changes no count: an order that empties
    /// another key's resting sell and then reaches its own order fails as a
    /// SelfTrade, and the sell, its count and the rule it imposes stand.
    function test_fullExit_refusedOrderMovesNoCount() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T4, id, BUY_NO, 45, 3e6); // a YES ask at 55
        _place(T1, id, BUY_YES, 55, 3e6); // 3 YES from T4
        uint64 t1Sell = _place(T1, id, SELL_YES, 60, 2e6); // rests: 1 YES free
        _place(T2, id, BUY_NO, 35, 10e6); // a YES ask at 65
        // T2's YES bid at 70 takes T1's sell whole, then reaches its own
        // ask at 65: SelfTrade, and the whole order is undone.
        _expectPlaceRevert(SigmaThesisBook.SelfTrade.selector, T2, id, BUY_YES, 70, 4e6);
        assertEq(book.orderOf(id, t1Sell).rem, 2e6, "T1's sell still rests");
        (uint16 sy,) = book.restingSellsOf(id, T1);
        assertEq(sy, 1, "and still counts");
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_YES, 40, 1e6);
        address[] memory who = new address[](4);
        (who[0], who[1], who[2], who[3]) = (A, T1, T2, T4);
        _checkR11(id, who);
    }

    /// R3's order around the tightened full exit: SellsClosed (5) comes
    /// before the exemption, so a whole balance under $1 and over $1 are
    /// both SellsClosed on a sells-off market; FeedHalted (2) comes before
    /// BelowMinimum (6) for a small buy; and the tightened refusal is check
    /// 6, before NotEnoughShares (7) and RateLimited (8).
    function test_r3_orderAroundTheTightenedFullExit() public {
        (esc, book) = _deploy(64, 8, false);
        uint256 off = _open(A, A, 105e6, 50);
        _place(T1, off, BUY_NO, 50, 2e6); // 2 NO from the seed ($1.00)
        _expectPlaceRevert(SigmaThesisBook.SellsClosed.selector, T1, off, SELL_NO, 40, 2e6);
        _expectPlaceRevert(SigmaThesisBook.SellsClosed.selector, T1, off, SELL_NO, 60, 2e6);
        _halt();
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T1, off, BUY_YES, 50, 1e6);
        (esc, book) = _deployRate(2, 60);
        uint256 id = _open(A, A, 105e6, 50);
        _place(T1, id, BUY_NO, 50, 3e6); // 3 NO from the seed
        _place(T1, id, SELL_NO, 60, 2e6); // 2 rest: 1 free; T1's two actions are used
        // The whole free NO under $1 while a NO sell rests: 6, not 8.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 40, 1e6);
        // More than the free NO, under $1: 6 before 7.
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, SELL_NO, 40, 2e6);
        // $1.20 of NO, more than the free: 7 before 8.
        _expectPlaceRevert(SigmaThesisBook.NotEnoughShares.selector, T1, id, SELL_NO, 40, 3e6);
        // An order that passes 1–7 is RateLimited.
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 45, 10e6);
        (, uint32 c) = _rate(id, T1);
        assertEq(c, 2, "no refusal was counted");
    }

    // ── The feed halt (third decision: "Per-feed trading halt") ──────────────

    /// From disableFeed on, every buy on the feed's live market is refused at
    /// once, whatever it would have done, the author's included. Sells, full
    /// exits included, still fill against resting bids, cancels work, and the
    /// crank and every settlement are unchanged.
    function test_feedHalt_buysStopExitsGoOn() public {
        uint256 id = _open(A, A, 105e6, 50); // the seed: a YES bid at 50
        _place(T1, id, BUY_NO, 50, 10e6); // 10 NO from the seed
        _place(T2, id, BUY_YES, 40, 10e6); // rests at 40
        _place(T3, id, BUY_NO, 45, 10e6); // rests: a YES ask at 55
        uint64 t4Bid = _place(T4, id, BUY_YES, 30, 10e6); // rests at 30
        _halt();
        // Buys of both kinds, GTC or IOC, even ones that would fill.
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T5, id, BUY_YES, 60, 10e6);
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T5, id, BUY_NO, 50, 10e6);
        vm.expectRevert(SigmaThesisBook.FeedHalted.selector);
        _ioc(T5, id, BUY_YES, 60, 10e6);
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, A, id, BUY_NO, 40, 10e6);
        // A sell fills against a resting bid: T1 sells 4 NO to T3 at 45c.
        uint256 b1 = _bal(T1);
        _place(T1, id, SELL_NO, 45, 4e6);
        assertEq(_bal(T1) - b1, 1_800_000);
        // A full exit under $1: T1's last 6 NO at 10c ($0.60) fills T3 at 45c.
        _place(T1, id, SELL_NO, 10, 6e6);
        assertEq(_bal(T1) - b1, 1_800_000 + 2_700_000);
        // Cancels work: the seed's owner takes it back, then sells its 10 YES
        // to T2's resting bid; T4 takes its bid back.
        _cancel(A, id, 1);
        uint256 bA = _bal(A);
        _place(A, id, SELL_YES, 40, 10e6);
        assertEq(_bal(A) - bA, 4e6);
        uint256 b4 = _bal(T4);
        _cancel(T4, id, t4Bid);
        assertEq(_bal(T4) - b4, 3_150_000);
        (SigmaThesisMarkets.Position memory p2,) = _pos(id, T2);
        (SigmaThesisMarkets.Position memory p3,) = _pos(id, T3);
        assertEq(p2.yes, 10e6, "the resting YES bid filled during the halt");
        assertEq(p3.no, 10e6, "the resting NO bid filled during the halt");
        // After the close, check 1 comes first; the crank runs as ever.
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _place(T5, id, BUY_YES, 50, 10e6);
        esc.closeOrders(id, 1_000);
        // Every settlement is unchanged.
        uint256 snap = vm.snapshotState();
        _settleYes(id);
        assertEq(esc.claimFor(id, T2), 10e6);
        assertEq(_held(id), 0);
        vm.revertToState(snap);
        _settleNo(id);
        assertEq(esc.claimFor(id, T3), 10e6);
        assertEq(_held(id), 0);
        vm.revertToState(snap);
        _void(id);
        assertTrue(esc.poolOf(id).anyTransfer, "sales happened: 50/50");
        assertEq(esc.refundFor(id, T2), 5e6);
        assertEq(esc.refundFor(id, T3), 5e6);
        assertEq(_held(id), 0);
    }

    /// The halt takes effect at once and lasts until setFeed, through the
    /// timelock, enables the feed again; meanwhile no new market opens on it.
    function test_feedHalt_liftedOnlyBySetFeed() public {
        uint64 t2 = uint64(MONDAY + 7 days + 16 hours);
        vm.prank(A);
        uint256 id = esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        _halt();
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T1, id, BUY_NO, 50, 10e6);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.FeedNotEnabled.selector, address(feed)));
        vm.prank(A);
        esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        bytes memory data = abi.encodeCall(esc.setFeed, (address(feed), 8, 86_400));
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(data);
        _warpTo(_now() + 48 hours - 1);
        _expectPlaceRevert(SigmaThesisBook.FeedHalted.selector, T1, id, BUY_NO, 50, 10e6);
        _warpTo(_now() + 1);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);
        _place(T1, id, BUY_NO, 50, 10e6);
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(p1.no, 10e6, "buys resume once the feed is enabled again");
    }

    // ── R12: the rate limit (third decision) ────────────────────────────────

    /// A fixed window per key and market: rate_max counted actions, then
    /// RateLimited for a placement and for a cancel, until exactly w +
    /// rate_window (not a second before). Every accepted outcome counts, an
    /// IOC that fills nothing included, and a cancel counts.
    function test_r12_fixedWindow() public {
        (esc, book) = _deployRate(3, 60);
        uint256 id = _open(A, A, 105e6, 50);
        assertEq(book.bookOf(id).rateMax, 3, "copied onto the market at creation");
        assertEq(book.bookOf(id).rateWindow, 60);
        uint256 w = _now();
        uint64 o1 = _place(T1, id, BUY_YES, 40, 10e6);
        _place(T1, id, BUY_YES, 41, 10e6);
        _ioc(T1, id, BUY_YES, 45, 10e6); // crosses nothing: accepted, counted
        (uint64 start, uint32 c) = _rate(id, T1);
        assertEq(start, w);
        assertEq(c, 3);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 42, 10e6);
        vm.expectRevert(SigmaThesisBook.RateLimited.selector);
        _cancel(T1, id, o1);
        vm.warp(w + 59);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 42, 10e6);
        vm.expectRevert(SigmaThesisBook.RateLimited.selector);
        _cancel(T1, id, o1);
        // Exactly w + rate_window: a new window starts at this action.
        vm.warp(w + 60);
        _cancel(T1, id, o1);
        (start, c) = _rate(id, T1);
        assertEq(start, w + 60);
        assertEq(c, 1);
        // Another key's window is its own.
        _place(T2, id, BUY_YES, 39, 10e6);
        (start, c) = _rate(id, T2);
        assertEq(start, w + 60);
        assertEq(c, 1);
        // Fixed, not sliding: two more by w + 119, then a fresh window at
        // w + 120, so up to 2 x rate_max across the window's end.
        _place(T1, id, BUY_YES, 42, 10e6);
        vm.warp(w + 119);
        _place(T1, id, BUY_YES, 43, 10e6);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 44, 10e6);
        vm.warp(w + 120);
        _place(T1, id, BUY_YES, 44, 10e6);
        _place(T1, id, BUY_YES, 45, 10e6);
        _place(T1, id, BUY_YES, 46, 10e6);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, id, BUY_YES, 47, 10e6);
        (start, c) = _rate(id, T1);
        assertEq(start, w + 120);
        assertEq(c, 3);
    }

    /// Never counted: a refused instruction (SelfTrade included), the seed,
    /// the crank, a withdrawal, cancelMarket, a refund. Every key is limited
    /// alike, the author's and the creator's included.
    function test_r12_whatIsNeverCounted() public {
        (esc, book) = _deployRate(2, 60);
        uint256 id = _open(A, A, 105e6, 50);
        (, uint32 c) = _rate(id, A);
        assertEq(c, 0, "the seed is not an action");
        _expectPlaceRevert(SigmaThesisBook.BelowMinimum.selector, T1, id, BUY_YES, 1, 10e6);
        _expectPlaceRevert(SigmaThesisBook.NotEnoughShares.selector, T1, id, SELL_YES, 50, 10e6);
        vm.expectRevert(SigmaThesisBook.NotResting.selector);
        _cancel(T1, id, 99);
        vm.expectRevert(SigmaThesisBook.NotOrderOwner.selector);
        _cancel(T1, id, 1);
        _place(T1, id, BUY_NO, 40, 10e6); // rests: a YES ask at 60
        _expectPlaceRevert(SigmaThesisBook.SelfTrade.selector, T1, id, BUY_YES, 60, 10e6);
        (, c) = _rate(id, T1);
        assertEq(c, 1, "only the accepted placement");
        // The author, who created, is limited like anyone.
        _place(A, id, BUY_NO, 45, 10e6);
        _cancel(A, id, 1);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, A, id, BUY_NO, 44, 10e6);
        // The crank and withdrawals are not actions.
        _warpTo(CLOSE);
        esc.closeOrders(id, 1_000);
        esc.withdrawCredit(id, T1);
        esc.withdrawCredit(id, A);
        (, c) = _rate(id, T1);
        assertEq(c, 1);
        (, c) = _rate(id, A);
        assertEq(c, 2);
        // Nor are cancelMarket and its refunds.
        uint64 t2 = uint64(MONDAY + 7 days + 16 hours);
        vm.prank(C);
        uint256 other = esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        vm.prank(C);
        esc.cancelMarket(other);
        esc.closeOrders(other, 10);
        esc.refundFor(other, C);
        (, c) = _rate(other, C);
        assertEq(c, 0);
    }

    /// An eviction counts for the evicting order's owner, never for its
    /// victim (it is not the victim's action), the seed's owner included.
    function test_r12_evictionCountsForItsOwnerOnly() public {
        SigmaThesisEscrow.Limits memory l = _limits(2, 8, true);
        l.rateMax = 5;
        (esc, book) = _deployL(l);
        uint256 id = _open(A, A, 105e6, 20); // the seed bids 20
        _place(T1, id, BUY_YES, 30, 10e6); // the bid side is full
        _place(T2, id, BUY_YES, 25, 10e6); // evicts the seed
        assertEq(book.orderOf(id, 1).rem, 0, "the seed was evicted");
        (, uint32 c) = _rate(id, T2);
        assertEq(c, 1, "the evicting order counts for its owner");
        (uint64 s, uint32 cA) = _rate(id, A);
        assertEq(cA, 0, "the eviction is not its victim's action");
        assertEq(s, 0);
        _place(T2, id, BUY_YES, 26, 10e6); // evicts T2's own order at 25
        (, c) = _rate(id, T2);
        assertEq(c, 2, "evicting its own order is one action");
        (, c) = _rate(id, T1);
        assertEq(c, 1);
    }

    /// The limit is per market, and each market keeps the one it was created
    /// with: a new limit applies to new markets only.
    function test_r12_perMarket_andCopiedAtCreation() public {
        (esc, book) = _deployRate(1, 60);
        uint64 t2 = uint64(MONDAY + 7 days + 16 hours);
        vm.prank(A);
        uint256 a = esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        vm.prank(A);
        uint256 b = esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        _place(T1, a, BUY_YES, 40, 10e6);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, a, BUY_YES, 41, 10e6);
        _place(T1, b, BUY_YES, 40, 10e6); // another market, its own window
        SigmaThesisEscrow.Limits memory l = _limits(64, 8, true);
        l.rateMax = 5;
        l.rateWindow = 3_600;
        bytes memory data = abi.encodeCall(esc.setLimits, (l));
        vm.prank(AUTHORITY);
        esc.scheduleAdmin(data);
        _warpTo(_now() + 48 hours);
        vm.prank(AUTHORITY);
        esc.executeAdmin(data);
        vm.prank(A);
        uint256 c = esc.createMarket(address(feed), true, ABOVE, t2 - 1 hours, t2, 0, A, 105e6, 50);
        assertEq(book.bookOf(a).rateMax, 1, "the live market keeps its limit");
        assertEq(book.bookOf(c).rateMax, 5);
        assertEq(book.bookOf(c).rateWindow, 3_600);
        _place(T1, a, BUY_YES, 41, 10e6);
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, a, BUY_YES, 42, 10e6);
        for (uint8 i; i < 5; ++i) {
            _place(T1, c, BUY_YES, 30 + i, 10e6);
        }
        _expectPlaceRevert(SigmaThesisBook.RateLimited.selector, T1, c, BUY_YES, 36, 10e6);
    }

    // ── R4–R6: priority, improvement, caps ──────────────────────────────────

    function test_timePriority_seedFirstAtItsPrice() public {
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_YES, 50, 100e6); // behind the seed
        _place(T2, id, BUY_NO, 50, 150e6);
        (SigmaThesisMarkets.Position memory pa,) = _pos(id, A);
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(pa.yes, 150e6, "the older order fills first");
        assertEq(p1.yes, 0);
    }

    function test_believerAboveFifty_fillsFirst() public {
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_YES, 70, 50e6);
        _place(T2, id, BUY_NO, 50, 50e6);
        (SigmaThesisMarkets.Position memory p1,) = _pos(id, T1);
        assertEq(p1.yes, 50e6);
        // T2 got NO at 30c: 15 + 0.75.
        assertEq(1_000_000e6 - _bal(T2), 15_750_000);
    }

    function test_ioc_neverRests() public {
        uint256 id = _open(A, A, 105e6, 50); // 200 shares, fee included
        uint256 before = _bal(T1);
        _ioc(T1, id, BUY_YES, 60, 10e6);
        assertEq(_bal(T1), before, "nothing filled, nothing taken");
        _ioc(T2, id, BUY_NO, 50, 300e6); // 200 fill from the seed, 100 dropped
        assertEq(1_000_000e6 - _bal(T2), 105e6);
        (bool found,) = book.bestLevel(id, 1);
        assertFalse(found);
    }

    function test_fillCap_dropsTheRest() public {
        (esc, book) = _deploy(64, 2, true);
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_YES, 55, 10e6);
        _place(T2, id, BUY_YES, 54, 10e6);
        _place(T3, id, BUY_YES, 53, 10e6);
        uint256 before = _bal(T4);
        // NO up to 60c is a YES ask at 40: it crosses all four bids.
        _place(T4, id, BUY_NO, 60, 100e6);
        (SigmaThesisMarkets.Position memory p4,) = _pos(id, T4);
        assertEq(p4.no, 20e6, "two fills, then the cap");
        (bool askFound,) = book.bestLevel(id, 1);
        assertFalse(askFound, "the rest would cross, so it never rests");
        // T4 paid only for its two fills: NO at 45 and 46, rake cumulative.
        assertEq(before - _bal(T4), 4_500_000 + 225_000 + 4_600_000 + 230_000);
        assertEq(book.orderOf(id, 4).rem, 10e6, "T3 still rests");
    }

    function test_fillCap_reachedWithNothingElseCrossing_rests() public {
        (esc, book) = _deploy(64, 1, true);
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_NO, 45, 100e6); // a YES ask at 55
        uint256 before = _bal(T2);
        _place(T2, id, BUY_YES, 55, 200e6);
        // One fill, the cap reached, nothing else crosses: 100 rest (R4).
        assertEq(book.orderOf(id, 3).rem, 100e6);
        assertEq(before - _bal(T2), 115_500_000, "55 + 2.75 filled, 55 + 2.75 locked");
    }

    function test_eviction_newestWorst_seedIncluded() public {
        (esc, book) = _deploy(3, 8, true);
        uint256 beforeOpen = _bal(A);
        uint256 id = _open(A, A, 105e6, 20); // the seed bids 20c
        uint256 seedLock = beforeOpen - _bal(A);
        uint256 start2 = _bal(T2);
        _place(T1, id, BUY_YES, 30, 10e6);
        _place(T2, id, BUY_YES, 30, 10e6);
        // The bid side is full (seed, T1, T2). A 19c bid is not better than
        // the worst order (the seed's 20c): book full, nothing taken.
        uint256 before = _bal(T3);
        _place(T3, id, BUY_YES, 19, 10e6);
        assertEq(_bal(T3), before);
        // A 25c bid is better than the seed's 20c: the seed, the newest order
        // at the worst level, is evicted like any other.
        _place(T3, id, BUY_YES, 25, 10e6);
        (, uint256 credA) = _pos(id, A);
        assertEq(credA, seedLock, "the seed's whole lock comes back as a credit");
        assertEq(book.orderOf(id, 1).rem, 0);
        // Now T3's 25c is the worst; at 30c, T2 is newer than T1 but 25c is
        // worse, so a 26c bid evicts T3, not T2.
        _place(T4, id, BUY_YES, 26, 10e6);
        assertEq(book.orderOf(id, 5).rem, 0, "T3's order is gone");
        assertEq(book.orderOf(id, 3).rem, 10e6, "T2 stays");
        esc.withdrawCredit(id, A);
        assertEq(_bal(A), beforeOpen);
        assertEq(_bal(T2), start2 - 3_150_000, "T2 still rests, 3 + 0.15 locked");
    }

    function test_seed_isAnOrdinaryOrder() public {
        uint256 id = _open(A, A, 1_000e6, 50);
        // Fee included: $1,000 at 50c is 1,904.76 shares, $999.999 pulled.
        assertEq(book.orderOf(id, 1).rem, 1_904_760_000);
        assertEq(1_000_000e6 - _bal(A), 999_999_000);
        // It pays its rake: 100 shares at 50c from T1's NO.
        _place(T1, id, BUY_NO, 50, 100e6);
        (SigmaThesisMarkets.Position memory pa,) = _pos(id, A);
        assertEq(pa.rakePaid, 2_500_000);
        // Its owner can cancel it; anyone else cannot.
        vm.expectRevert(SigmaThesisBook.NotOrderOwner.selector);
        vm.prank(T1);
        esc.cancelOrder(id, 1);
        uint256 before = _bal(A);
        vm.prank(A);
        esc.cancelOrder(id, 1);
        // 1,804.76 shares left: value 902.38 + fee 45.119 back.
        assertEq(_bal(A) - before, 902_380_000 + 45_119_000);
        // At an odd price: $100 at 33c is 288.60 shares, $99.9999 pulled.
        uint256 odd = _open(C, A, 100e6, 33);
        assertEq(book.orderOf(odd, 1).rem, 288_600_000);
        assertEq(book.orderOf(odd, 1).lock, 99_999_900);
    }

    // ── Fill types ──────────────────────────────────────────────────────────

    function test_mergeAndNormalNo() public {
        uint256 id = _open(A, A, 100e6, 50);
        _place(T1, id, BUY_NO, 50, 100e6); // NO from the seed
        _place(T2, id, BUY_YES, 60, 100e6); // rests at 60
        _place(T3, id, BUY_NO, 40, 100e6); // MINT at YES 60: T2 YES, T3 NO at 40
        // NORMAL_NO: T1 sells 50 NO at 45 to a NO buyer.
        _place(T1, id, SELL_NO, 45, 50e6); // bid at YES 55
        uint256 b4 = _bal(T4);
        _place(T4, id, BUY_NO, 45, 50e6); // ask at YES 55: crosses T1
        assertEq(b4 - _bal(T4), 22_500_000 + 1_125_000);
        (, uint256 cred1) = _pos(id, T1);
        assertEq(cred1, 22_500_000);
        // MERGE: T2 sells 100 YES at 58; T3 sells 100 NO at 40 (bid YES 60).
        uint256 setsBefore = esc.poolOf(id).sets;
        _place(T2, id, SELL_YES, 58, 100e6);
        uint256 b3 = _bal(T3);
        _place(T3, id, SELL_NO, 40, 100e6);
        assertEq(esc.poolOf(id).sets, setsBefore - 100e6, "a merge destroys sets");
        assertEq(_bal(T3) - b3, 42e6, "the taker NO seller gets 100 - 58");
        (, uint256 cred2) = _pos(id, T2);
        assertEq(cred2, 58e6);
    }

    // ── R8, R9: cancel, the close, cancelMarket ─────────────────────────────

    function test_cancel_rules() public {
        uint256 id = _open(A, A, 100e6, 50);
        uint64 o = _place(T1, id, BUY_YES, 45, 100e6);
        vm.expectRevert(SigmaThesisBook.NotOrderOwner.selector);
        vm.prank(T2);
        esc.cancelOrder(id, o);
        vm.expectRevert(SigmaThesisBook.NotResting.selector);
        vm.prank(T1);
        esc.cancelOrder(id, 99);
        // Cancel works while paused: it only returns money.
        vm.prank(AUTHORITY);
        esc.setPaused(true);
        vm.prank(T1);
        esc.cancelOrder(id, o);
        assertEq(_bal(T1), 1_000_000e6);
        vm.expectRevert(SigmaThesisBook.NotResting.selector);
        vm.prank(T1);
        esc.cancelOrder(id, o);
    }

    function test_close_onlyAfterCloseAt() public {
        uint256 id = _open(A, A, 100e6, 50);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisMarkets.TradingOpen.selector, id));
        esc.closeOrders(id, 10);
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        vm.prank(T1);
        esc.cancelOrder(id, 1);
        assertEq(esc.closeOrders(id, 10), 1);
        (, uint256 cred) = _pos(id, A);
        assertEq(cred, 99_996_750, "$100 at 50c: 190.47 shares, fee included");
        esc.withdrawCredit(id, A); // anyone may return it
        assertEq(_bal(A), 1_000_000e6);
    }

    function test_cancelMarket() public {
        uint256 id = _open(A, A, 100e6, 50);
        vm.expectRevert(SigmaThesisEscrow.NotCreator.selector);
        vm.prank(T1);
        esc.cancelMarket(id);
        vm.prank(A);
        esc.cancelMarket(id);
        assertEq(uint8(esc.getMarket(id).status), uint8(SigmaThesisEscrow.Status.Voided));
        assertEq(esc.getMarket(id).voidReason, 3);
        esc.closeOrders(id, 10);
        assertEq(esc.refundFor(id, A), 99_996_750);
        assertEq(_bal(A), 1_000_000e6);

        uint256 traded = _open(A, A, 100e6, 50);
        _place(T1, traded, BUY_NO, 50, 10e6);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.MarketTraded.selector, traded));
        vm.prank(A);
        esc.cancelMarket(traded);
    }

    function test_claimAgainAfterLateClose() public {
        uint256 id = _workedExample();
        _settleYes(id); // resting orders not yet closed
        assertEq(esc.claimFor(id, A), 200e6);
        esc.closeOrders(id, 10);
        assertEq(esc.claimFor(id, A), 945e6, "the closed seed's credit is claimable after");
    }

    // ── Gas ─────────────────────────────────────────────────────────────────

    function test_gas_placeOrder() public {
        uint256 id = _open(A, A, 1_000e6, 50);
        uint256 g = gasleft();
        _place(T1, id, BUY_YES, 49, 10e6);
        console2.log("placeOrder, rests, 0 fills  %d", g - gasleft());
        g = gasleft();
        _place(T2, id, BUY_NO, 50, 10e6);
        console2.log("placeOrder, 1 fill          %d", g - gasleft());
        for (uint256 i; i < 4; ++i) {
            address mk = address(uint160(0x9000 + i));
            _fund(mk);
            _place(mk, id, BUY_YES, uint8(60 + i), 2e6);
        }
        g = gasleft();
        _place(T3, id, BUY_NO, 40, 8e6);
        console2.log("placeOrder, 4 fills         %d", g - gasleft());
        for (uint256 i; i < 8; ++i) {
            address mk = address(uint160(0x9100 + i));
            _fund(mk);
            _place(mk, id, BUY_YES, uint8(60 + i), 2e6);
        }
        g = gasleft();
        _place(T4, id, BUY_NO, 40, 16e6);
        console2.log("placeOrder, 8 fills         %d", g - gasleft());
        (SigmaThesisMarkets.Position memory p4,) = _pos(id, T4);
        assertEq(p4.no, 16e6);
    }

    /// The same four measurements where R3.6's per-key sell counts move
    /// (second round, 2026-12-12): a sell that rests (its owner's count goes
    /// up), and buys whose fills empty sell makers (each maker's count comes
    /// down). The fills are NORMAL_YES: a YES buyer takes resting YES sells.
    function test_gas_placeOrder_sellMakers() public {
        uint256 id = _open(A, A, 1_000e6, 50);
        _sellMakers(id, 0x9200, 0); // T1 buys 3 YES
        uint256 g = gasleft();
        _place(T1, id, SELL_YES, 80, 3e6);
        console2.log("placeOrder, a sell rests, 0 fills  %d", g - gasleft());
        _sellMakers(id, 0x9300, 1);
        g = gasleft();
        _place(T2, id, BUY_YES, 79, 3e6);
        console2.log("placeOrder, 1 sell maker emptied   %d", g - gasleft());
        _sellMakers(id, 0x9400, 4);
        g = gasleft();
        _place(T3, id, BUY_YES, 79, 12e6);
        console2.log("placeOrder, 4 sell makers emptied  %d", g - gasleft());
        _sellMakers(id, 0x9500, 8);
        g = gasleft();
        _place(T4, id, BUY_YES, 79, 24e6);
        console2.log("placeOrder, 8 sell makers emptied  %d", g - gasleft());
        (SigmaThesisMarkets.Position memory p4,) = _pos(id, T4);
        assertEq(p4.yes, 24e6);
        assertEq(book.orderOf(id, book.bookOf(id).nextId - 2).rem, 0, "the last maker was emptied");
    }

    /// `n` fresh makers each buy 3 YES from T6's NO bid (sized to be used up
    /// exactly, so nothing of it is left to fill), then rest a sell of them
    /// at 61c, 62c, ... (the seed's 50c bid crosses none). With n = 0, T1
    /// buys its 3 YES instead and nothing rests.
    function _sellMakers(uint256 id, uint160 base, uint256 n) private {
        _place(T6, id, BUY_NO, 40, uint64(n == 0 ? 1 : n) * 3e6); // a YES ask at 60
        if (n == 0) {
            _place(T1, id, BUY_YES, 60, 3e6);
            return;
        }
        for (uint256 i; i < n; ++i) {
            address mk = address(base + uint160(i));
            _fund(mk);
            _place(mk, id, BUY_YES, 60, 3e6);
            _place(mk, id, SELL_YES, uint8(61 + i), 3e6);
        }
    }

    // ── Property: R11 after every instruction, then settlement to zero ──────

    uint256 private _rng;

    // R12's ghost: every key's window as the spec computes it, kept beside
    // the book's own and compared after every instruction (R11.7).
    mapping(address => uint64) private _gStart;
    mapping(address => uint32) private _gCount;
    uint16 private _rateMax;
    uint32 private _rateWindow;
    bool private _halted;
    // What the third decision's rules did in the last random market.
    uint256 private _seenRateLimited;
    uint256 private _seenFeedHalted;
    uint256 private _seenDustExits;
    uint256 private _seenHaltedSells;
    // R3.6 tightened (second round): a whole free balance under $1 refused
    // while a sell of that side rests, and a full exit under $1 accepted
    // while a sell of the other side rests.
    uint256 private _seenDustStackRefused;
    uint256 private _seenExitBesideOther;

    function _r(uint256 n) private returns (uint256) {
        _rng ^= _rng << 13;
        _rng ^= _rng >> 7;
        _rng ^= _rng << 17;
        return _rng % n;
    }

    /// Random markets: tiny books, small caps, sells on or off, a creator
    /// other than the author half the time, a small R12 limit while the clock
    /// moves, and now and then the feed halted for good. Every accepted
    /// instruction is followed by R11's checks, R11.7 and the ghost's window
    /// included; every refusal must be one of the rule errors, RateLimited
    /// exactly when the ghost says the key's count is used up, and every buy
    /// on a halted feed must be FeedHalted.
    function testFuzz_r11Invariants(uint256 seed, uint8 sideCap, uint8 fillCap, bool sells, uint8 how)
        public
    {
        _randomMarket(seed, sideCap, fillCap, sells, how);
    }

    /// What the property test reaches, over 12 fixed seeds: every outcome
    /// and every way an order ends must occur, sales must happen, and the
    /// seed must pay its rake, be cancelled by its owner and be evicted. The
    /// third decision's paths must occur too: RateLimited, FeedHalted, sells
    /// on a halted feed, and full exits under the minimum.
    function test_r11_coverage() public {
        uint256[9] memory outcomes;
        uint256[9] memory ended;
        uint256 fills;
        uint256 transfers;
        uint256[3] memory seedSeen; // the seed: raked fills, cancels, evictions
        uint256[4] memory third; // RateLimited, FeedHalted, halted sells, dust exits
        for (uint256 seed = 1; seed <= 12; ++seed) {
            uint256 snap = vm.snapshotState();
            vm.recordLogs();
            uint256 id = _randomMarket(seed, uint8(1 + seed % 3), uint8(1 + seed % 2), seed % 3 != 0, uint8(seed));
            if (esc.poolOf(id).anyTransfer) ++transfers;
            third[0] += _seenRateLimited;
            third[1] += _seenFeedHalted;
            third[2] += _seenHaltedSells;
            third[3] += _seenDustExits;
            address e = address(esc);
            Vm.Log[] memory logs = vm.getRecordedLogs();
            vm.revertToState(snap);
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter != e) continue;
                bytes32 t0 = logs[i].topics[0];
                if (t0 == SigmaThesisMarkets.Filled.selector) {
                    ++fills;
                    (,,, uint64 mr,,) = abi.decode(logs[i].data, (uint8, uint64, uint64, uint64, uint64, uint64));
                    if (uint256(logs[i].topics[2]) == 1 && mr != 0) ++seedSeen[0];
                } else if (t0 == SigmaThesisMarkets.OrderPlaced.selector) {
                    (,,,, uint8 outcome,) = abi.decode(logs[i].data, (uint8, uint8, uint64, bool, uint8, uint64));
                    ++outcomes[outcome];
                } else if (t0 == SigmaThesisMarkets.OrderEnded.selector) {
                    (uint8 reason,,) = abi.decode(logs[i].data, (uint8, uint64, uint64));
                    ++ended[reason];
                    if (uint256(logs[i].topics[2]) == 1 && reason == 6) ++seedSeen[1];
                    if (uint256(logs[i].topics[2]) == 1 && reason == 8) ++seedSeen[2];
                }
            }
        }
        console2.log("fills %d, markets with a transfer %d / 12", fills, transfers);
        console2.log("outcomes: filled %d, rest %d, ioc %d", outcomes[1], outcomes[2], outcomes[3]);
        console2.log("outcomes: fill_cap %d, book_full %d", outcomes[4], outcomes[5]);
        console2.log("ended: filled %d, cancelled %d", ended[1], ended[6]);
        console2.log("ended: closed %d, evicted %d", ended[7], ended[8]);
        for (uint256 k = 1; k <= 5; ++k) assertGt(outcomes[k], 0, "every outcome occurs");
        assertGt(ended[1] * ended[6] * ended[7] * ended[8], 0, "every end occurs");
        assertGt(transfers, 0, "sales happen");
        console2.log("seed: raked fills %d, cancels %d, evictions %d", seedSeen[0], seedSeen[1], seedSeen[2]);
        assertGt(seedSeen[0], 0, "the seed pays its rake");
        assertGt(seedSeen[1], 0, "the seed's owner cancels it");
        assertGt(seedSeen[2], 0, "the seed is evicted");
        console2.log("RateLimited %d, FeedHalted %d", third[0], third[1]);
        console2.log("sells on a halted feed %d, full exits under $1 %d", third[2], third[3]);
        assertGt(third[0], 0, "R12 refuses");
        assertGt(third[1], 0, "the halt refuses buys");
        assertGt(third[2], 0, "sells go on during the halt");
        assertGt(third[3], 0, "full exits under the minimum are accepted");
    }

    function _randomMarket(uint256 seed, uint8 sideCap, uint8 fillCap, bool sells, uint8 how)
        private
        returns (uint256 id)
    {
        _rng = uint256(keccak256(abi.encode(seed))) | 1;
        SigmaThesisEscrow.Limits memory l = _limits(uint16(bound(sideCap, 1, 5)), uint8(bound(fillCap, 1, 4)), sells);
        // R12 small enough to bind now and then: 2–5 actions per 1–40 s,
        // while the clock moves 0–3 s a step (60 steps stay far inside the
        // trading window).
        l.rateMax = uint16(2 + _r(4));
        l.rateWindow = uint32(1 + _r(40));
        (esc, book) = _deployL(l);
        _rateMax = l.rateMax;
        _rateWindow = l.rateWindow;
        _resetSeen();
        address creator = _r(2) == 0 ? A : C;
        id = _open(creator, A, 100e6 + _r(900) * 1e6, uint8(1 + _r(99)));
        address[] memory who = new address[](6);
        (who[0], who[1], who[2], who[3], who[4], who[5]) = (A, C, T1, T2, T3, T4);
        for (uint256 i; i < who.length; ++i) {
            delete _gStart[who[i]];
            delete _gCount[who[i]];
        }
        for (uint256 step; step < 60; ++step) {
            vm.warp(_now() + _r(4));
            address u = who[_r(6)];
            uint256 act = _r(40);
            if (act == 0) {
                // The creator ends an untraded market at a random moment
                // (never an action under R12).
                vm.prank(creator);
                try esc.cancelMarket(id) {} catch {}
            } else if (act == 1) {
                // The seed is an ordinary order: its owner may cancel it.
                _tryCancel(id, creator, 1);
            } else if (act == 2) {
                // The feed's retirement is announced: halted from here on
                // (only in a market's second half, so its book has grown).
                if (!_halted && step >= 30 && _r(2) == 0) {
                    _halt();
                    _halted = true;
                }
            } else if (act <= 4) {
                // Credit can be taken out while the market is open (never an
                // action under R12).
                try esc.withdrawCredit(id, u) {} catch {}
            } else if (act <= 9) {
                _tryCancel(id, u, uint64(1 + _r(book.bookOf(id).nextId)));
            } else {
                _tryPlace(id, u, sells);
            }
            _checkR11(id, who);
            _checkGhost(id, who);
        }
        _warpTo(CLOSE);
        // A partial crank first: settlement does not wait for the rest (R9).
        esc.closeOrders(id, _r(3));
        _checkR11(id, who);
        _checkGhost(id, who);
        bool cancelled = esc.getMarket(id).status == SigmaThesisEscrow.Status.Voided;
        uint256 h = cancelled ? 2 : how % 3;
        if (!cancelled) {
            if (h == 0) _settleYes(id);
            else if (h == 1) _settleNo(id);
            else _void(id);
        }
        // Claims and refunds before the crank has finished, then after it:
        // whatever the crank returns late is claimable then.
        _payAll(id, who, h == 2);
        esc.closeOrders(id, 1_000);
        _checkSells(id, who);
        _payAll(id, who, h == 2);
        for (uint256 i; i < who.length; ++i) {
            try esc.withdrawCredit(id, who[i]) {} catch {}
        }
        _checkGhost(id, who);
        assertEq(_held(id), 0, "settlement pays out the vault to the unit");
        assertEq(usdc.balanceOf(address(esc)), esc.totalHeld(), "custody");
    }

    // ── Property: R3.6's counts against the book (second round) ─────────────

    /// The book's per-key counts of resting SELL_YES and SELL_NO orders
    /// always equal a scan of the book. A random market heavy in sells: keys
    /// buy, rest part of a side, sell the whole free rest (often under $1:
    /// a full exit, or refused while a sell of that side rests), cancel, are
    /// filled to zero, are evicted from tiny sides and are returned by the
    /// crank. After every instruction the counts are compared with the scan
    /// (inside _checkR11), and every placement meets R3.6's oracle.
    function testFuzz_sellCountsMatchTheBook(uint256 seed, uint8 sideCap, uint8 fillCap) public {
        _sellsMarket(seed, sideCap, fillCap);
    }

    /// What the sells market reaches, over 12 fixed seeds: every way a
    /// resting sell leaves the book (filled to zero, cancelled, evicted,
    /// returned by the crank), full exits under $1, one beside a resting sell
    /// of the other side, and the tightened refusal: a whole free balance
    /// under $1 while a sell of that side rests.
    function test_sellCounts_coverage() public {
        uint256[9] memory sellEnded;
        uint256[3] memory r36; // dust exits, exits beside the other side, refused stacks
        for (uint256 seed = 1; seed <= 12; ++seed) {
            uint256 snap = vm.snapshotState();
            vm.recordLogs();
            uint256 id = _sellsMarket(seed, uint8(seed % 4), uint8(seed % 3));
            r36[0] += _seenDustExits;
            r36[1] += _seenExitBesideOther;
            r36[2] += _seenDustStackRefused;
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter != address(esc) || logs[i].topics[0] != SigmaThesisMarkets.OrderEnded.selector) {
                    continue;
                }
                if (book.orderOf(id, uint64(uint256(logs[i].topics[2]))).kind < SELL_YES) continue;
                (uint8 reason,,) = abi.decode(logs[i].data, (uint8, uint64, uint64));
                ++sellEnded[reason];
            }
            vm.revertToState(snap);
        }
        console2.log("sells ended: filled %d, cancelled %d", sellEnded[1], sellEnded[6]);
        console2.log("sells ended: evicted %d, closed %d", sellEnded[8], sellEnded[7]);
        console2.log("full exits under $1 %d, beside the other side %d", r36[0], r36[1]);
        console2.log("whole free balances under $1 refused while that side rests %d", r36[2]);
        assertGt(sellEnded[1], 0, "a resting sell is filled to zero");
        assertGt(sellEnded[6], 0, "a resting sell is cancelled");
        assertGt(sellEnded[8], 0, "a resting sell is evicted");
        assertGt(sellEnded[7], 0, "the crank returns a resting sell");
        assertGt(r36[0], 0, "full exits under $1 are accepted");
        assertGt(r36[1], 0, "a full exit beside a resting sell of the other side");
        assertGt(r36[2], 0, "a whole free balance under $1 is refused while a sell of that side rests");
    }

    function _sellsMarket(uint256 seed, uint8 sideCap, uint8 fillCap) private returns (uint256 id) {
        _rng = uint256(keccak256(abi.encode("R3.6", seed))) | 1;
        SigmaThesisEscrow.Limits memory l = _limits(uint16(bound(sideCap, 1, 4)), uint8(bound(fillCap, 1, 4)), true);
        // R12 never binds here, so every step is the order or cancel drawn.
        l.rateMax = 1_000;
        (esc, book) = _deployL(l);
        _rateMax = l.rateMax;
        _rateWindow = l.rateWindow;
        _resetSeen();
        address creator = _r(2) == 0 ? A : C;
        id = _open(creator, A, 100e6 + _r(900) * 1e6, uint8(20 + _r(60)));
        address[] memory who = new address[](6);
        (who[0], who[1], who[2], who[3], who[4], who[5]) = (A, C, T1, T2, T3, T4);
        for (uint256 i; i < who.length; ++i) {
            delete _gStart[who[i]];
            delete _gCount[who[i]];
        }
        for (uint256 step; step < 120; ++step) {
            vm.warp(_now() + _r(3));
            address u = who[_r(6)];
            uint256 act = _r(20);
            (SigmaThesisMarkets.Position memory p,) = esc.positionOf(id, u);
            if (act < 6) {
                // A buy of 5–40 shares: something to sell.
                _tryOrder(id, u, uint8(_r(2)), uint8(1 + _r(99)), uint64(5 + _r(36)) * 1e6, _r(4) == 0);
            } else if (act < 10) {
                // Part of a side's free shares, GTC and priced high, so it
                // rests more often than it fills.
                uint8 kind = uint8(2 + _r(2));
                uint256 lots = (kind == SELL_YES ? p.yes : p.no) / 10_000;
                uint64 qty = lots > 1 ? uint64(1 + _r(lots - 1)) * 10_000 : 10_000;
                _tryOrder(id, u, kind, uint8(40 + _r(60)), qty, false);
            } else if (act < 16) {
                // The whole free balance of a side, mostly under $1: a full
                // exit, or refused while a sell of that side rests. From 13
                // on, the side is that of one of u's resting sells, or the
                // other one.
                uint8 kind = uint8(2 + _r(2));
                if (act >= 13) {
                    uint64 o = _ownSell(id, u, _r(64));
                    if (o != 0) kind = book.orderOf(id, o).kind ^ uint8(_r(2));
                }
                uint64 free = kind == SELL_YES ? p.yes : p.no;
                _tryOrder(id, u, kind, _dustPrice(free), free == 0 ? 10_000 : free, _r(4) == 0);
            } else if (act < 18) {
                if (_r(2) == 0) {
                    _tryCancel(id, u, uint64(1 + _r(book.bookOf(id).nextId)));
                } else {
                    // One of u's own resting sells taken back.
                    uint64 o = _ownSell(id, u, _r(64));
                    if (o != 0) _tryCancel(id, u, o);
                }
            } else {
                try esc.withdrawCredit(id, u) {} catch {}
            }
            _checkR11(id, who);
            _checkGhost(id, who);
        }
        _warpTo(CLOSE);
        esc.closeOrders(id, _r(4)); // part of the crank
        _checkR11(id, who);
        esc.closeOrders(id, 1_000);
        _checkSells(id, who);
        for (uint256 i; i < who.length; ++i) {
            (uint16 y, uint16 n) = book.restingSellsOf(id, who[i]);
            assertEq(uint256(y) + n, 0, "the crank returns every sell: no count is left");
        }
    }

    /// A price at which `free` shares are worth under $1, three times in four
    /// (any price the fourth time, or when no price is that low).
    function _dustPrice(uint64 free) private returns (uint8) {
        uint256 top = free == 0 ? 99 : (1e8 - 1) / free;
        if (top == 0 || top > 99 || _r(4) == 0) top = 99;
        return uint8(1 + _r(top));
    }

    /// `u`'s k-th resting sell (k modulo how many it has), or 0.
    function _ownSell(uint256 id, address u, uint256 k) private view returns (uint64) {
        uint64 next = book.bookOf(id).nextId;
        uint256 n;
        for (uint64 o = 1; o < next; ++o) {
            SigmaThesisBook.Order memory od = book.orderOf(id, o);
            if (od.rem != 0 && od.owner == u && od.kind >= SELL_YES) ++n;
        }
        if (n == 0) return 0;
        k %= n;
        for (uint64 o = 1; o < next; ++o) {
            SigmaThesisBook.Order memory od = book.orderOf(id, o);
            if (od.rem == 0 || od.owner != u || od.kind < SELL_YES) continue;
            if (k == 0) return o;
            --k;
        }
        return 0;
    }

    /// R12's window for `u` at the current second: (now, 0) for a key with
    /// no counted action yet or once its window has run out, else its own.
    function _ghost(address u) private view returns (uint64, uint32) {
        uint256 t = _now();
        if (_gCount[u] == 0 || t >= uint256(_gStart[u]) + _rateWindow) return (uint64(t), 0);
        return (_gStart[u], _gCount[u]);
    }

    function _tryPlace(uint256 id, address u, bool sells) private {
        uint8 kind = uint8(_r(sells ? 4 : 2));
        uint8 price = uint8(1 + _r(99));
        uint64 qty = uint64((1 + _r(400)) * 10_000 * (1 + _r(30)));
        (SigmaThesisMarkets.Position memory p,) = esc.positionOf(id, u);
        if (kind == SELL_YES && p.yes != 0 && _r(2) == 0) qty = p.yes;
        if (kind == SELL_NO && p.no != 0 && _r(2) == 0) qty = p.no;
        bool ioc = _r(5) == 0;
        _tryOrder(id, u, kind, price, qty, ioc);
    }

    /// One placement by `u`, checked against R3's order, R12's ghost and
    /// R3.6's oracle. The oracle reads "a sell of that side rests" from a
    /// scan of the book, never from the book's own count: under $1 only a
    /// full exit is accepted, and anything else that reaches check 6 is
    /// BelowMinimum, before NotEnoughShares and RateLimited.
    function _tryOrder(uint256 id, address u, uint8 kind, uint8 price, uint64 qty, bool ioc) private {
        (SigmaThesisMarkets.Position memory p,) = esc.positionOf(id, u);
        bool sell = kind >= SELL_YES;
        bool whole = sell && qty == (kind == SELL_NO ? p.no : p.yes);
        bool fullExit = whole && _scanSells(id, u, kind) == 0;
        bool beside = sell && _scanSells(id, u, kind ^ 1) != 0;
        bool dust = uint256(qty) * price / 100 < 1e6;
        bool open = esc.getMarket(id).status == SigmaThesisEscrow.Status.Open;
        (uint64 gs, uint32 gc) = _ghost(u);
        vm.prank(u);
        try esc.placeOrder(id, kind, price, qty, ioc) {
            assertFalse(_halted && kind <= BUY_NO, "no buy is accepted on a halted feed");
            assertLt(gc, _rateMax, "R12: an accepted placement had a count left");
            assertTrue(!dust || fullExit, "R3.6: under the minimum, only a full exit is accepted");
            _gStart[u] = gs;
            _gCount[u] = gc + 1;
            if (dust) {
                ++_seenDustExits;
                if (beside) ++_seenExitBesideOther;
            }
            if (_halted) ++_seenHaltedSells;
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            if (open && _halted && kind <= BUY_NO) {
                assertEq(sel, SigmaThesisBook.FeedHalted.selector, "every buy on a halted feed is FeedHalted");
            } else if (open && dust && !fullExit) {
                assertEq(sel, SigmaThesisBook.BelowMinimum.selector, "R3.6: check 6 refuses it, before 7 and 8");
            }
            if (sel == SigmaThesisBook.RateLimited.selector) {
                assertGe(gc, _rateMax, "R12: refused only once the count is used up");
                ++_seenRateLimited;
            } else if (sel == SigmaThesisBook.FeedHalted.selector) {
                assertTrue(_halted && kind <= BUY_NO, "FeedHalted only for a buy on a halted feed");
                ++_seenFeedHalted;
            } else if (sel == SigmaThesisBook.SelfTrade.selector) {
                assertLt(gc, _rateMax, "SelfTrade is matching's, after R12 passed");
            } else if (sel == SigmaThesisBook.BelowMinimum.selector) {
                assertTrue(dust && !fullExit, "R3.6: BelowMinimum only under the minimum, never for a full exit");
                if (whole) ++_seenDustStackRefused;
            } else {
                assertTrue(
                    sel == SigmaThesisBook.NotEnoughShares.selector || sel == SigmaThesisEscrow.MarketNotOpen.selector,
                    "only rule refusals"
                );
            }
        }
    }

    function _tryCancel(uint256 id, address u, uint64 o) private {
        (uint64 gs, uint32 gc) = _ghost(u);
        vm.prank(u);
        try esc.cancelOrder(id, o) {
            assertLt(gc, _rateMax, "R12: an accepted cancel had a count left");
            _gStart[u] = gs;
            _gCount[u] = gc + 1;
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            if (sel == SigmaThesisBook.RateLimited.selector) {
                assertGe(gc, _rateMax, "R12: a cancel refused only once the count is used up");
                ++_seenRateLimited;
            } else {
                assertTrue(
                    sel == SigmaThesisBook.NotResting.selector || sel == SigmaThesisBook.NotOrderOwner.selector
                        || sel == SigmaThesisEscrow.TradingClosed.selector,
                    "only R8 refusals on a cancel"
                );
            }
        }
    }

    /// The book's stored window for every key is the ghost's.
    function _checkGhost(uint256 id, address[] memory who) private view {
        for (uint256 i; i < who.length; ++i) {
            (uint64 s, uint32 c) = book.rateOf(id, who[i]);
            assertEq(s, _gStart[who[i]], "R12: the window's start");
            assertEq(c, _gCount[who[i]], "R12: the window's count");
        }
    }

    function _payAll(uint256 id, address[] memory who, bool refund) private {
        for (uint256 i; i < who.length; ++i) {
            if (refund) {
                try esc.refundFor(id, who[i]) {} catch {}
            } else {
                try esc.claimFor(id, who[i]) {} catch {}
            }
        }
    }

    /// R11 over the keys in `who` (every key that ever traded in `id`).
    function _checkR11(uint256 id, address[] memory who) private view {
        SigmaThesisMarkets.Pool memory pl = esc.poolOf(id);
        uint256 yes;
        uint256 no;
        uint256 credits;
        for (uint256 i; i < who.length; ++i) {
            (SigmaThesisMarkets.Position memory p, uint256 c) = esc.positionOf(id, who[i]);
            yes += p.yes;
            no += p.no;
            credits += c;
        }
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        uint256 locks;
        uint64 next = book.bookOf(id).nextId;
        for (uint64 o = 1; o < next; ++o) {
            SigmaThesisBook.Order memory od = book.orderOf(id, o);
            if (od.rem == 0) continue;
            if (od.kind == SELL_YES) yes += od.rem;
            else if (od.kind == SELL_NO) no += od.rem;
            else {
                uint256 v = uint256(od.rem) * od.price / 100;
                uint256 want = v + _rkT(od.valueFilled + v) - _rkT(od.valueFilled);
                assertEq(od.lock, want, "R11.4: a resting buy's lock");
                locks += od.lock;
            }
        }
        assertEq(yes, pl.sets, "R11.1: YES held = sets");
        assertEq(no, pl.sets, "R11.1: NO held = sets");
        assertEq(
            m.held, uint256(pl.sets) + m.heldSigma + m.heldAuthor + m.heldCreator + locks + credits, "R11.2: vault"
        );
        (bool hb, uint8 bb) = book.bestLevel(id, 0);
        (bool ha, uint8 ba) = book.bestLevel(id, 1);
        if (hb && ha) assertLt(bb, ba, "R11.3: the book never crosses");
        SigmaThesisBook.Book memory b = book.bookOf(id);
        assertLe(b.bids, b.sideCap, "R11.5");
        assertLe(b.asks, b.sideCap, "R11.5");
        for (uint256 i; i < who.length; ++i) {
            (, uint32 c) = book.rateOf(id, who[i]);
            assertLe(c, b.rateMax, "R11.7: no key's count in its window exceeds rate_max");
        }
        _checkSells(id, who);
    }

    /// R3.6's counts (second round, 2026-12-12): every key's resting
    /// SELL_YES and SELL_NO orders as the book counts them equal a scan of
    /// the book, level by level on both sides.
    function _checkSells(uint256 id, address[] memory who) private view {
        uint256[] memory yes = new uint256[](who.length);
        uint256[] memory no = new uint256[](who.length);
        SigmaThesisBook.Book memory b = book.bookOf(id);
        for (uint8 side; side < 2; ++side) {
            uint256 map = side == 0 ? b.bidMap : b.askMap;
            for (uint8 x = 1; x <= 99; ++x) {
                if ((map >> x) & 1 == 0) continue;
                uint64[] memory ids = book.levelOrders(id, side, x);
                for (uint256 q; q < ids.length; ++q) {
                    SigmaThesisBook.Order memory od = book.orderOf(id, ids[q]);
                    if (od.kind < SELL_YES) continue;
                    for (uint256 i; i < who.length; ++i) {
                        if (who[i] != od.owner) continue;
                        if (od.kind == SELL_YES) ++yes[i];
                        else ++no[i];
                    }
                }
            }
        }
        for (uint256 i; i < who.length; ++i) {
            (uint16 y, uint16 n) = book.restingSellsOf(id, who[i]);
            assertEq(y, yes[i], "R3.6: the book's count of resting SELL_YES = a scan of the book");
            assertEq(n, no[i], "R3.6: the book's count of resting SELL_NO = a scan of the book");
        }
    }

    /// `u`'s resting sells of `kind` in market `id`, by a scan of that
    /// kind's side of the book (SELL_YES asks, SELL_NO bids).
    function _scanSells(uint256 id, address u, uint8 kind) private view returns (uint256 n) {
        uint8 side = kind == SELL_NO ? 0 : 1;
        SigmaThesisBook.Book memory b = book.bookOf(id);
        uint256 map = side == 0 ? b.bidMap : b.askMap;
        for (uint8 x = 1; x <= 99; ++x) {
            if ((map >> x) & 1 == 0) continue;
            uint64[] memory ids = book.levelOrders(id, side, x);
            for (uint256 q; q < ids.length; ++q) {
                SigmaThesisBook.Order memory od = book.orderOf(id, ids[q]);
                if (od.owner == u && od.kind == kind) ++n;
            }
        }
    }

    function _resetSeen() private {
        _halted = false;
        _seenRateLimited = 0;
        _seenFeedHalted = 0;
        _seenDustExits = 0;
        _seenHaltedSells = 0;
        _seenDustStackRefused = 0;
        _seenExitBesideOther = 0;
    }

    function _rkT(uint256 v) private pure returns (uint256) {
        return (v * 500 + 9_999) / 10_000;
    }
}
