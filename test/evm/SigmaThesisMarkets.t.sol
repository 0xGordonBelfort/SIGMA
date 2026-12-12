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
/// the spec's independent integer model, to the unit.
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
            sells: sells
        });
    }

    function _deploy(uint16 sideCap, uint8 fillCap, bool sells)
        internal
        returns (SigmaThesisMarkets e, SigmaThesisBook b)
    {
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
        e = new SigmaThesisMarkets(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), _limits(sideCap, fillCap, sells), fs
        );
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

    function test_r3_errorsInOrder() public {
        uint256 id = _open(A, A, 100e6, 50);
        // 2 before 3: a bad price and a bad quantity report the price.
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
        // 5: $0.99 of value.
        vm.expectRevert(SigmaThesisBook.BelowMinimum.selector);
        _place(T1, id, BUY_YES, 99, 1e6);
        // 6: a sell of shares not held.
        vm.expectRevert(SigmaThesisBook.NotEnoughShares.selector);
        _place(T1, id, SELL_YES, 50, 10e6);
        vm.expectRevert(SigmaThesisBook.BadKind.selector);
        _place(T1, id, 4, 50, 10e6);
        // 1: after the close every order is refused, whatever else is wrong.
        _warpTo(CLOSE);
        vm.expectRevert(abi.encodeWithSelector(SigmaThesisEscrow.TradingClosed.selector, id));
        _place(T1, id, BUY_YES, 0, 0);
    }

    /// R3 checks 4, 5 and 6 on a sell: SellsClosed before BelowMinimum, and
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

    // ── Property: R11 after every instruction, then settlement to zero ──────

    uint256 private _rng;

    function _r(uint256 n) private returns (uint256) {
        _rng ^= _rng << 13;
        _rng ^= _rng >> 7;
        _rng ^= _rng << 17;
        return _rng % n;
    }

    /// Random markets: tiny books, small caps, sells on or off, a creator
    /// other than the author half the time. Every accepted instruction is
    /// followed by R11's checks; every refusal must be one of the rule errors.
    function testFuzz_r11Invariants(uint256 seed, uint8 sideCap, uint8 fillCap, bool sells, uint8 how)
        public
    {
        _randomMarket(seed, sideCap, fillCap, sells, how);
    }

    /// What the property test reaches, over 12 fixed seeds: every outcome
    /// and every way an order ends must occur, sales must happen, and the
    /// seed must pay its rake, be cancelled by its owner and be evicted.
    function test_r11_coverage() public {
        uint256[9] memory outcomes;
        uint256[9] memory ended;
        uint256 fills;
        uint256 transfers;
        uint256[3] memory seedSeen; // the seed: raked fills, cancels, evictions
        for (uint256 seed = 1; seed <= 12; ++seed) {
            uint256 snap = vm.snapshotState();
            vm.recordLogs();
            uint256 id = _randomMarket(seed, uint8(1 + seed % 3), uint8(1 + seed % 2), seed % 3 != 0, uint8(seed));
            if (esc.poolOf(id).anyTransfer) ++transfers;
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
    }

    function _randomMarket(uint256 seed, uint8 sideCap, uint8 fillCap, bool sells, uint8 how)
        private
        returns (uint256 id)
    {
        _rng = uint256(keccak256(abi.encode(seed))) | 1;
        (esc, book) = _deploy(uint16(bound(sideCap, 1, 5)), uint8(bound(fillCap, 1, 4)), sells);
        address creator = _r(2) == 0 ? A : C;
        id = _open(creator, A, 100e6 + _r(900) * 1e6, uint8(1 + _r(99)));
        address[6] memory who = [A, C, T1, T2, T3, T4];
        for (uint256 step; step < 60; ++step) {
            address u = who[_r(6)];
            uint256 act = _r(40);
            if (act == 0) {
                // The creator ends an untraded market at a random moment.
                vm.prank(creator);
                try esc.cancelMarket(id) {} catch {}
            } else if (act == 1) {
                // The seed is an ordinary order: its owner may cancel it.
                vm.prank(creator);
                try esc.cancelOrder(id, 1) {} catch {}
            } else if (act <= 3) {
                // Credit can be taken out while the market is open.
                try esc.withdrawCredit(id, u) {} catch {}
            } else if (act <= 8) {
                uint64 o = uint64(1 + _r(book.bookOf(id).nextId));
                vm.prank(u);
                try esc.cancelOrder(id, o) {}
                catch (bytes memory err) {
                    bytes4 sel = bytes4(err);
                    assertTrue(
                        sel == SigmaThesisBook.NotResting.selector || sel == SigmaThesisBook.NotOrderOwner.selector
                            || sel == SigmaThesisEscrow.TradingClosed.selector,
                        "only R8 refusals on a cancel"
                    );
                }
            } else {
                uint8 kind = uint8(_r(sells ? 4 : 2));
                uint64 qty = uint64((1 + _r(400)) * 10_000 * (1 + _r(30)));
                (SigmaThesisMarkets.Position memory p,) = esc.positionOf(id, u);
                if (kind == SELL_YES && p.yes != 0 && _r(2) == 0) qty = p.yes;
                if (kind == SELL_NO && p.no != 0 && _r(2) == 0) qty = p.no;
                vm.prank(u);
                try esc.placeOrder(id, kind, uint8(1 + _r(99)), qty, _r(5) == 0) {}
                catch (bytes memory err) {
                    bytes4 sel = bytes4(err);
                    assertTrue(
                        sel == SigmaThesisBook.NotEnoughShares.selector
                            || sel == SigmaThesisBook.SelfTrade.selector
                            || sel == SigmaThesisBook.BelowMinimum.selector
                            || sel == SigmaThesisEscrow.MarketNotOpen.selector,
                        "only rule refusals"
                    );
                }
            }
            _checkR11(id, who);
        }
        _warpTo(CLOSE);
        // A partial crank first: settlement does not wait for the rest (R9).
        esc.closeOrders(id, _r(3));
        _checkR11(id, who);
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
        _payAll(id, who, h == 2);
        for (uint256 i; i < who.length; ++i) {
            try esc.withdrawCredit(id, who[i]) {} catch {}
        }
        assertEq(_held(id), 0, "settlement pays out the vault to the unit");
        assertEq(usdc.balanceOf(address(esc)), esc.totalHeld(), "custody");
    }

    function _payAll(uint256 id, address[6] memory who, bool refund) private {
        for (uint256 i; i < who.length; ++i) {
            if (refund) {
                try esc.refundFor(id, who[i]) {} catch {}
            } else {
                try esc.claimFor(id, who[i]) {} catch {}
            }
        }
    }

    function _checkR11(uint256 id, address[6] memory who) private view {
        SigmaThesisMarkets.Pool memory pl = esc.poolOf(id);
        uint256 yes;
        uint256 no;
        uint256 credits;
        for (uint256 i; i < who.length; ++i) {
            if (i == 1 && who[0] == who[1]) continue;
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
    }

    function _rkT(uint256 v) private pure returns (uint256) {
        return (v * 500 + 9_999) / 10_000;
    }
}
