// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaFeeSplit} from "../../contracts/evm/SigmaFeeSplit.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// Gold on the EVM (spec §4, under the fee-split pivot): the HOLDERS SHARE of
/// the creator leg reflects to holders, and inside the creator's UTC hour that
/// share is not charged at all. A launch is Gold when its split has
/// `holdersBps > 0`; this suite's Gold fixture is the 0 / 0 / 70 split — the
/// whole leg reflects, the pre-pivot Gold launch expressed as a split — and the
/// team-wallet cases are 10 / 0 / 60.
///
/// ⚠️ EVERY FIGURE HERE IS DERIVED FROM THE SAME INTEGER ARITHMETIC THE CONTRACTS
/// RUN, AND ASSERTED TO THE WEI. "Roughly 70 bps came back" would pass a contract
/// that waived the wrong share by a rounding term; `leg × holdersBps / 70`
/// either matches the balance delta exactly or the routing is wrong somewhere.
///
/// ⚠️ THE HOUR WAIVES THE HOLDERS SHARE ONLY (O4, 2026-10-11). This suite used
/// to pin the whole 70 waived — "nobody is paid" — and a named partner NOT paid
/// inside the hour. Under the split that would take the partner's LOCKED share
/// away one hour a day, so the rule is "Gold waives what Gold receives": the
/// team wallet and the dev are paid inside the hour exactly as outside, and the
/// trader's discount is `holdersBps` of the leg. On the 0/0/70 fixture that is
/// still the whole 70 — `_hourLeg` — so every in-hour figure on that fixture is
/// unchanged; the team-wallet cases are where the rule shows, and they assert
/// the partner PAID in the hour.
///
/// ⚠️ NO FEE FIGURE HERE IS HAND-TYPED. `_creatorLegGross` is `fee × 70 / 130`
/// from the contract's own constant (ONE floor now — the leg is one constant,
/// not 60 + 10), and a share is `leg × bps / 70` as `_routeFee` cuts it.
///
/// ⚠️ THE VENUE IS THE TOKEN'S OWN MARKET (per-token split, 2026-11-06). Runs
/// against SigmaLaunchFactory + one SigmaMarket per token + SigmaMarketLens.
/// The market is the Gold token's `launchpad`: the supply sits there, the
/// bonding-phase holders share accrues in the MARKET's `claimable[token]`, and
/// the market alone introduces the pool. "The curve" below means that market.
///
/// ⚠️ USE vm.getBlockTimestamp(), NEVER block.timestamp, IN A TEST THAT WARPS.
/// This repo builds with via_ir and the IR pipeline hoists `block.timestamp` out of
/// a sequence of reads, so every warp after the first appears to land on the same
/// second. See TradingStartsAt.t.sol for the full note.
///
/// ⚠️ THE HOUR IS CHOSEN FROM THE CLOCK, NOT HARD-CODED. setUp warps to a known
/// second and derives "the hour we are in" and "an hour we are not in" from it, so
/// the inside/outside branches are pinned by construction and cannot drift if the
/// warp target changes.
contract SigmaGoldTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaMarketLens internal lens;
    SigmaGoldFactory internal goldFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant ALICE = address(0xA11);
    address internal constant BOB = address(0xB0B);
    address internal constant STRANGER = address(0x57);
    address internal constant REFERRER = address(0xBEEF);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;
    uint256 internal constant ACC_SCALE = 2 ** 64;

    /// A second well clear of the epoch, chosen so the hour arithmetic is never
    /// near zero where an off-by-one would be invisible.
    uint256 internal constant T0 = 1_000_000;
    /// The UTC hour T0 falls in, and one it does not. Derived in setUp.
    uint8 internal nowHour;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        nowHour = uint8((T0 / 1 hours) % 24);
        farHour = uint8((uint256(nowHour) + 12) % 24);

        goldFactory = new SigmaGoldFactory();
        factory = _newFactory(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: zero so the pool seed below is the raise plus the LP leg, nothing else
            false, // snipeTaxToLp_
            address(0), // bigRedFactory_: Gold and Big Red are one-of, and this suite never asks for a vault
            address(new SigmaPoolFactory()) // poolFactory_: migrate() now always deploys through the factory
        );
        lens = _lens(factory);
        vm.prank(AUTHORITY);
        factory.setGoldFactory(address(goldFactory));

        vm.deal(CREATOR, 100 ether);
        vm.deal(ALICE, 100 ether);
        vm.deal(BOB, 100 ether);
        vm.deal(STRANGER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A Gold market — the 0 / 0 / 70 split — with the snipe tax warped out of
    /// the way. The warp is 10 seconds, far inside the hour T0 sits in, so
    /// `nowHour` stays "now".
    function _gold(uint8 hour) internal returns (address token) {
        vm.prank(CREATOR);
        token = factory.createLaunchSplit("Gold", "GLD", 0, hour, address(0), 0, 0, 70, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// A Gold market WITH a team wallet: 10 / 0 / 60 — REFERRER takes 10 bps of
    /// the leg and the holders 60.
    function _goldWithTeam(uint8 hour) internal returns (address token) {
        vm.prank(CREATOR);
        token = factory.createLaunchSplit("Gold", "GLD", 0, hour, REFERRER, 10, 0, 60, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// The all-dev plain market: 0 / 70 / 0, no hour.
    function _plain() internal returns (address token) {
        vm.prank(CREATOR);
        token = factory.createLaunchSplit("Plain", "PLN", 0, 255, address(0), 0, 70, 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// `holdersBps` of a market's split — the Gold bit, as a number.
    function _holdersBps(address token) internal view returns (uint16 h) {
        ( , , , h, ) = _m(token).splits(token);
    }

    /// The token's own market — its launchpad, its curve, the venue whose
    /// `claimable[token]` the Gold token pulls its bonding-phase share from.
    function _m(address token) internal view returns (SigmaMarket) {
        return _mkt(factory, token);
    }

    function _buy(address who, address token, uint256 amount, address referrer) internal {
        SigmaMarket m = _m(token); // read BEFORE the prank: a call in between would consume it
        vm.prank(who);
        m.buy{value: amount}(token, 1, referrer, type(uint256).max);
    }

    function _sellAll(address who, address token, address referrer) internal returns (uint256 sold) {
        sold = IERC20(token).balanceOf(who);
        _sell(who, token, sold, referrer);
    }

    /// A PARTIAL sell where the figure is compared against quoteSell. The view
    /// does not mirror sell()'s clamp to realQuoteReserves, and buyTokensOut
    /// floors in the buyer's favour so a sole holder's 100% sell is owed one
    /// wei more than the curve holds — a pre-existing quote/sell divergence
    /// on the last wei, not a Gold one. Selling half keeps the clamp out of
    /// the comparison so what is measured is the routing.
    function _sell(address who, address token, uint256 amount, address referrer) internal {
        SigmaMarket m = _m(token);
        vm.prank(who);
        IERC20(token).approve(address(m), amount);
        vm.prank(who);
        m.sell(token, amount, 0, referrer, type(uint256).max);
    }

    /// The legs exactly as SigmaMarket cuts them (SigmaFeeSplit), from the contract's own
    /// constants so a constant change fails here rather than being re-derived.
    function _fee(uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the curve's feeCut does since review fix EVM-10.
        return _feeCut(amount, factory.TRADE_FEE_BPS());
    }

    /// The WHOLE creator leg — 70 bps of the fee, the 0.7 of spec §0.1. ONE
    /// floor: the leg is a single constant now, not 60 + a 10 bps slice.
    function _creatorLegGross(uint256 fee) internal view returns (uint256) {
        return (fee * factory.CREATOR_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    /// `bps` of the leg — a team or holders share, as `_routeFee` cuts it.
    function _share(uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_creatorLegGross(fee) * bps) / factory.CREATOR_FEE_BPS();
    }

    /// What the hour waives on the 0 / 0 / 70 fixture: the holders share, which
    /// there IS the whole leg. The same figure as `_creatorLegGross` by
    /// construction (`leg × 70 / 70`); on a 10 / 0 / 60 market the waived
    /// figure is `_share(fee, 60)` and the team's 10 is still paid.
    function _hourLeg(uint256 fee) internal view returns (uint256) {
        return _share(fee, 70);
    }

    /// The pool's twin of _creatorLegGross, from the POOL's own constants.
    function _poolCreatorLegGross(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    /// `bps` of the pool's leg, as SigmaPool._routeFee cuts it.
    function _poolShare(SigmaPool pool, uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_poolCreatorLegGross(pool, fee) * bps) / pool.CREATOR_FEE_BPS();
    }

    /// The pool's twin of _hourLeg: the holders share on the 0/0/70 fixture,
    /// which is the whole leg.
    function _poolHourLeg(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return _poolShare(pool, fee, 70);
    }

    function _lpLeg(uint256 fee) internal view returns (uint256) {
        return (fee * factory.LP_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    /// `markets` is public, so this reads its 18-element getter tuple. Exact
    /// arity on purpose: an appended field fails to compile here rather than
    /// silently re-binding a slot (see FeeSplit.t.sol).
    function _market(address token)
        internal
        view
        returns (
            uint256 virtualQuote,
            uint256 virtualToken,
            uint256 realQuote,
            uint256 realTokens,
            uint256 lpRes,
            uint256 protoRes,
            address bigRed
        )
    {
        ( , , virtualQuote, virtualToken, realQuote, realTokens, , lpRes, protoRes, , , bigRed, , , , , , ) =
            _m(token).markets(token);
    }

    /// Drive a Gold market to graduation and migrate it into a hand-deployed
    /// pool, the authority flow. Returns the pool. Rolls one block so the
    /// pool's pre-block depth snapshot is populated for anything reading it.
    function _graduate(address token) internal returns (SigmaPool pool) {
        // One large buy clamps to the remaining curve supply and refunds the
        // rest, exactly as the graduating buy of every launch does.
        _buy(BOB, token, 10 ether, address(0));
        SigmaMarket m = _m(token);
        m.graduate(token);
        vm.prank(AUTHORITY);
        pool = SigmaPool(payable(m.migrate(token)));
        vm.roll(block.number + 1);
    }

    /* ── 1. configuration ─────────────────────────────────────────────────── */

    function test_SetGoldFactory_AuthorityOnlyAndOneShot() public {
        SigmaLaunchFactory fresh =
            _newFactory(AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(new SigmaPoolFactory()));
        vm.prank(STRANGER);
        vm.expectRevert(SigmaLaunchFactory.NotAuthority.selector);
        fresh.setGoldFactory(address(goldFactory));

        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaLaunchFactory.ZeroAddress.selector);
        fresh.setGoldFactory(address(0));

        // An EOA passes every shape check and would make every Gold launch
        // revert, permanently — refused on the code probe.
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaLaunchFactory.ZeroAddress.selector);
        fresh.setGoldFactory(STRANGER);

        vm.prank(AUTHORITY);
        fresh.setGoldFactory(address(goldFactory));
        assertEq(fresh.goldFactory(), address(goldFactory));

        // One shot: the immutable-style property the field's comment promises.
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaLaunchFactory.AlreadySet.selector);
        fresh.setGoldFactory(address(goldFactory));
    }

    function test_CreateGoldLaunch_RefusedWithoutFactory() public {
        SigmaLaunchFactory fresh =
            _newFactory(AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(new SigmaPoolFactory()));
        // The market's constructor refuses a Gold kind with no Gold factory
        // snapshotted; the revert bubbles through the deployer and the factory.
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.ZeroAddress.selector);
        fresh.createLaunchSplit("G", "G", 0, 1, address(0), 0, 0, 70, 0, 0);
        assertEq(fresh.launchCount(), 0, "a refused Gold launch must not leave a plain market behind");
    }

    /// A holders share needs an hour 0–23; the sentinel and anything above 23
    /// are refused by the split's hour rule (the curve's own `BadHour` retired
    /// with `createGoldLaunch`; the token still has its own for setGoldHour).
    function test_CreateGoldLaunch_RefusesBadHour() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("G", "G", 0, 24, address(0), 0, 0, 70, 0, 0);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("G", "G", 0, 255, address(0), 0, 0, 70, 0, 0);
    }

    /// The Gold market is the SAME market as a plain one — curve shape, supply
    /// on the curve, open time — with a holders share in its split and (here)
    /// no Big Red vault.
    function test_CreateGoldLaunch_SameMarketShapeAsPlain() public {
        vm.prank(CREATOR);
        address plain = factory.createLaunchSplit("P", "P", 0, 255, address(0), 0, 70, 0, 0, 0);
        vm.prank(CREATOR);
        address gold = factory.createLaunchSplit("G", "G", 0, farHour, address(0), 0, 0, 70, 0, 0);

        (uint256 vq1, uint256 vt1, uint256 rq1, uint256 rt1, , , address br1) = _market(plain);
        (uint256 vq2, uint256 vt2, uint256 rq2, uint256 rt2, , , address br2) = _market(gold);
        assertEq(vq1, vq2, "virtual quote");
        assertEq(vt1, vt2, "virtual token");
        assertEq(rq1, rq2, "real quote");
        assertEq(rt1, rt2, "real tokens on the curve");
        assertEq(br1, address(0));
        assertEq(br2, address(0), "no vault was asked for");

        assertEq(uint256(_holdersBps(gold)), 70, "the Gold bit is the holders share");
        assertEq(uint256(_holdersBps(plain)), 0);
        address goldMarket = address(_m(gold));
        assertEq(IERC20(gold).balanceOf(goldMarket), factory.TOTAL_SUPPLY(), "whole supply on the curve");

        SigmaGoldToken t = SigmaGoldToken(payable(gold));
        assertEq(t.launchpad(), goldMarket, "the venue is the factory's caller - the token's own market");
        assertEq(t.creator(), CREATOR);
        assertEq(uint256(t.goldHourUtc()), uint256(farHour));
        assertEq(t.eligibleSupply(), 0, "the curve's inventory is not a holding");
        assertTrue(t.isVenue(goldMarket));
    }

    function test_LaunchAndBuyGold_CreatesBuysAndIsUntaxed() public {
        vm.prank(CREATOR);
        address atomic = factory.launchAndBuySplit{value: 0.1 ether}(
            "A", "A", 0, farHour, address(0), 0, 0, 70, 0, 0, 1, type(uint256).max
        );
        assertEq(uint256(_holdersBps(atomic)), 70);
        uint256 atomicTokens = IERC20(atomic).balanceOf(CREATOR);
        assertGt(atomicTokens, 0, "the creator holds nothing, so no buy happened inside the call");

        // Same spend on a Gold market past the snipe window buys the same fill:
        // the creator's atomic buy is exempt from the TAX, as in launchAndBuy.
        address separate = _gold(farHour);
        _buy(CREATOR, separate, 0.1 ether, address(0));
        assertEq(atomicTokens, IERC20(separate).balanceOf(CREATOR), "the atomic creator buy was taxed");
    }

    /* ── 2. routing on the curve, outside and inside the hour ─────────────── */

    /// OUTSIDE the hour the creator leg goes to the TOKEN, to the wei; the
    /// creator gets nothing; lp and treasury are exactly what any market
    /// accrues; the buyer paid the full 1.30%.
    ///
    /// Unreferred, so the leg is the whole 70 and treasury is its own 40 — the
    /// same 40 it takes on the referred market two tests below, which is the
    /// property §1.6 asks for: the referral never reaches Sigma's share.
    function test_OutsideHour_CreatorLegToToken_ToTheWei() public {
        address token = _gold(farHour);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));

        uint256 fee = _fee(SPEND);
        assertEq(_m(token).claimable(token), _creatorLegGross(fee), "the token holds the whole creator leg");
        assertEq(_m(token).claimable(CREATOR), 0, "the creator is not paid on a Gold market");
        (, , uint256 realQuote, , uint256 lpRes, uint256 protoRes,) = _market(token);
        assertEq(lpRes, _lpLeg(fee), "lp leg unchanged");
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury takes its own 40, nothing folded");
        assertEq(realQuote, SPEND - fee, "the curve received the post-fee amount");
        assertEq(before - ALICE.balance, SPEND, "no refund outside the hour");
    }

    /// INSIDE the hour the creator leg comes back to the buyer in the same call,
    /// to the wei. The curve receives exactly what it receives outside the
    /// hour, so the FILL is identical; lp and treasury are cut from the full
    /// fee exactly as always. Nobody gets the leg.
    function test_InsideHour_CreatorLegRefundedToBuyer_ToTheWei() public {
        address token = _gold(nowHour);
        address control = _gold(farHour);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour(), "fixture: we must be inside the hour");

        uint256 fee = _fee(SPEND);
        uint256 waived = _hourLeg(fee);

        // The quote says what the trade will do, before it does it.
        (uint256 qTokens, uint256 qFee, uint256 qTax, uint256 qRefund) = lens.quoteBuy(token, SPEND);
        assertEq(qFee, fee - waived, "quoteBuy: the fee the buyer keeps paying");
        assertEq(qRefund, waived, "quoteBuy: the waived leg comes back");
        assertEq(qTax, 0);

        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        _buy(BOB, control, SPEND, address(0));

        assertEq(before - ALICE.balance, SPEND - waived, "the buyer paid 1.30% less the creator leg");
        assertEq(IERC20(token).balanceOf(ALICE), qTokens, "the fill is the quoted fill");
        assertEq(
            IERC20(token).balanceOf(ALICE),
            IERC20(control).balanceOf(BOB),
            "the fill inside the hour equals the fill outside it - the curve saw the same money"
        );
        assertEq(_m(token).claimable(token), 0, "holders receive nothing in the hour");
        assertEq(_m(token).claimable(CREATOR), 0, "and neither does the creator");
        (, , uint256 realQuote, , uint256 lpRes, uint256 protoRes,) = _market(token);
        assertEq(lpRes, _lpLeg(fee), "lp leg cut from the FULL fee");
        assertEq(protoRes, fee - waived - _lpLeg(fee), "treasury cut from the FULL fee");
        assertEq(
            protoRes,
            fee - _creatorLegGross(fee) - _lpLeg(fee),
            "treasury is its own 40 - what it takes outside the hour, partner or no partner, to the wei"
        );
        assertEq(realQuote, SPEND - fee, "the curve kept exactly what it keeps outside the hour");
        // 1.30% less the 0.70% creator leg is 0.60% of the spend, exactly, at
        // this amount - the figure badges.ts goldHourFeeLabelFor("robinhood")
        // prints (spec §1.2: 1.3% − creator leg = 0.6% on Robinhood).
        assertEq(fee - waived, (SPEND * 60) / 10_000, "the buyer's effective fee is 60 bps");
    }

    function test_InsideHour_SellPaysTheSellerTheLeg() public {
        address token = _gold(nowHour);
        _buy(ALICE, token, SPEND, address(0));
        uint256 half = IERC20(token).balanceOf(ALICE) / 2;

        (uint256 qOut, uint256 qFee) = lens.quoteSell(token, half);
        uint256 before = ALICE.balance;
        _sell(ALICE, token, half, address(0));

        assertEq(ALICE.balance - before, qOut, "the seller receives exactly what quoteSell promised");
        // Re-derive from the gross: quoteSell's out is gross - fee + waived.
        uint256 gross = qOut + qFee;
        uint256 fullFee = _fee(gross);
        assertEq(qFee, fullFee - _hourLeg(fullFee), "the fee kept is the full fee less the waived leg");
        assertGt(_hourLeg(fullFee), 0, "fixture: there was a leg to waive");
        assertEq(_m(token).claimable(token), 0, "nothing accrued to holders inside the hour");
    }

    function test_OutsideHour_SellRoutesTheLegToToken() public {
        address token = _gold(farHour);
        _buy(ALICE, token, SPEND, address(0));
        uint256 accruedOnBuy = _m(token).claimable(token);
        uint256 half = IERC20(token).balanceOf(ALICE) / 2;
        (uint256 qOut, uint256 qFee) = lens.quoteSell(token, half);

        uint256 before = ALICE.balance;
        _sell(ALICE, token, half, address(0));
        assertEq(ALICE.balance - before, qOut, "seller paid the quoted net");
        assertEq(
            _m(token).claimable(token) - accruedOnBuy,
            _creatorLegGross(qFee),
            "the sell's whole creator leg joined the pot"
        );
    }

    /// A TEAM WALLET IS PAID INSIDE THE HOUR (O4). On a 10 / 0 / 60 market the
    /// hour waives the HOLDERS' 60 of 70 back to the buyer; the team wallet is
    /// paid its 10 exactly as outside the hour, and treasury takes exactly what
    /// it takes on any market: its own 40, to the wei.
    ///
    /// ⚠️ THIS USED TO ASSERT THE PARTNER NOT PAID. Under the pre-pivot rule
    /// the hour waived the whole leg "including the referral slice — nobody is
    /// paid"; under a split that would take a locked share away one hour a
    /// day, so the hour is Gold's promise about what GOLD receives.
    function test_TeamWallet_PaidInsideTheHour_HoldersShareWaived() public {
        address token = _goldWithTeam(nowHour);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        uint256 fee = _fee(SPEND);
        assertEq(_m(token).claimable(REFERRER), _share(fee, 10), "the team wallet IS paid in the hour");
        assertEq(before - ALICE.balance, SPEND - _share(fee, 60), "the buyer got the holders' 60 back");
        assertEq(_m(token).claimable(token), 0, "the holders get nothing in the hour");
        assertEq(_m(token).claimable(CREATOR), 0, "no dev share on this split");
        (, , , , uint256 lpRes, uint256 protoRes,) = _market(token);
        assertEq(lpRes, _lpLeg(fee));
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury: its own 40");
    }

    /// OUTSIDE the hour a team wallet on a Gold market is paid its 10 bps of
    /// the leg, and the token gets the holders' 60 — the two together are the
    /// same 70 the 0/0/70 market reflects whole, and treasury's 40 is the same
    /// to the wei in both.
    function test_TeamWallet_PaidOutsideTheHour() public {
        address token = _goldWithTeam(farHour);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        uint256 fee = _fee(SPEND);
        assertEq(_m(token).claimable(REFERRER), _share(fee, 10), "team wallet paid its 10 of 70");
        assertEq(_m(token).claimable(token), _share(fee, 60), "the holders get their 60 of 70");
        assertEq(
            _m(token).claimable(token) + _m(token).claimable(REFERRER),
            _creatorLegGross(fee),
            "the two together are the same 70 a 0/0/70 market reflects whole"
        );
        assertEq(before - ALICE.balance, SPEND, "the buyer paid the full 1.30%");
        (, , , , , uint256 protoRes,) = _market(token);
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury: its own 40, with a team wallet");
    }

    /// A CREATOR CANNOT NAME THEMSELVES as the team wallet: `SelfReferral`
    /// refuses the create outright. And a trader passing their own address to
    /// buy() inside the hour gets exactly the holders share back like anyone
    /// else — not a rebate, and nothing kept by anyone on a 0/0/70 market.
    function test_SelfReferralInsideHour_SameSeventyAsAnyone_NothingKept() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SelfReferral.selector);
        factory.createLaunchSplit("G", "G", 0, nowHour, CREATOR, 10, 0, 60, 0, 0);
        assertEq(factory.launchCount(), 0, "the refusal left no market behind");

        address token = _gold(nowHour);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, ALICE);
        uint256 fee = _fee(SPEND);
        assertEq(before - ALICE.balance, SPEND - _hourLeg(fee), "the dodge pays the trader nothing extra");
        assertEq(_m(token).claimable(ALICE), 0, "a trader cannot referral-rebate themselves");
        assertEq(_m(token).claimable(token), 0, "nothing for the holders in the hour");
        assertEq(_m(token).claimable(CREATOR), 0);
    }

    /// And outside the hour the whole leg reflects to the holders on a 0/0/70
    /// market — never to the trader who passed their own address to buy(), and
    /// never to the treasury.
    function test_SelfReferralOutsideHour_WholeLegToHolders() public {
        address token = _gold(farHour);
        _buy(ALICE, token, SPEND, ALICE);
        uint256 fee = _fee(SPEND);
        assertEq(_m(token).claimable(token), _creatorLegGross(fee), "the whole 70");
        assertEq(_m(token).claimable(ALICE), 0);
        (, , , , , uint256 protoRes,) = _market(token);
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury took none of it");
    }

    /// A plain market is untouched by any of this: same fee, same legs, same
    /// quote, no refund — whatever hour it is.
    function test_PlainMarket_UnaffectedByTheHour() public {
        address token = _plain();
        (, uint256 qFee, , uint256 qRefund) = lens.quoteBuy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(qFee, fee);
        assertEq(qRefund, 0);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        assertEq(before - ALICE.balance, SPEND);
        // All-dev, so the creator takes the whole 70 — the control for the
        // Gold cases above, and the same figure FeeSplit.t.sol pins.
        assertEq(_m(token).claimable(CREATOR), _creatorLegGross(fee), "the creator is paid on a plain market");
    }

    /* ── 3. the hour itself ───────────────────────────────────────────────── */

    /// `[hour:00:00, hour+1:00:00)`, inclusive at the open and exclusive at the
    /// close, wrapping at 23 → 0, every day.
    function test_HourBoundaries_Pure() public {
        SigmaGoldToken t = SigmaGoldToken(payable(_gold(farHour)));
        uint256 day = 3 days; // any day; the rule is modulo 24 hours
        for (uint8 h = 0; h < 24; h++) {
            uint256 open = day + uint256(h) * 1 hours;
            assertTrue(t.isGoldHourAt(open, h), "hour:00:00 is inside");
            assertTrue(t.isGoldHourAt(open + 3599, h), "hour:59:59 is inside");
            assertFalse(t.isGoldHourAt(open + 3600, h), "hour+1:00:00 is outside");
            assertFalse(t.isGoldHourAt(open - 1, h), "hour-0:00:01 is outside");
            assertTrue(t.isGoldHourAt(open + 1 days, h), "the same hour tomorrow is inside");
        }
        // The wrap: the second after 23:59:59 belongs to hour 0, not hour 24.
        assertFalse(t.isGoldHourAt(day + 24 hours, 23));
        assertTrue(t.isGoldHourAt(day + 24 hours, 0));
    }

    function test_SetGoldHour_CreatorOnlyInRange_AndMovesTheRule() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));

        vm.prank(STRANGER);
        vm.expectRevert(SigmaGoldToken.NotCreator.selector);
        t.setGoldHour(nowHour);

        vm.prank(CREATOR);
        vm.expectRevert(SigmaGoldToken.BadHour.selector);
        t.setGoldHour(24);

        // Outside the hour: the leg accrues.
        _buy(ALICE, token, SPEND, address(0));
        uint256 accrued = _m(token).claimable(token);
        assertEq(accrued, _creatorLegGross(_fee(SPEND)), "the whole leg accrues outside the hour");

        // Move the hour onto now: the very next buy is waived.
        vm.prank(CREATOR);
        t.setGoldHour(nowHour);
        assertEq(uint256(t.goldHourUtc()), uint256(nowHour));
        assertTrue(t.isGoldHour());
        uint256 before = BOB.balance;
        _buy(BOB, token, SPEND, address(0));
        assertEq(before - BOB.balance, SPEND - _hourLeg(_fee(SPEND)));
        assertEq(_m(token).claimable(token), accrued, "nothing new accrued inside the hour");
    }

    /* ── 4. the accumulator ───────────────────────────────────────────────── */

    /// Two holders of different sizes, one distribution: each is owed its
    /// balance × index / 2^64 exactly, the sum is at most what came in, and the
    /// remainder is accounted for rather than lost.
    function test_TwoHolders_ProRata_ToTheWei() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        _buy(BOB, token, 3 ether, address(0));
        uint256 balA = IERC20(token).balanceOf(ALICE);
        uint256 balB = IERC20(token).balanceOf(BOB);
        assertEq(t.eligibleSupply(), balA + balB, "eligible supply is exactly the two holders");

        // EVM-7: both legs were recognised at the transfers that carried them —
        // as IOUs at the venue — so pulling converts them to ETH and changes
        // nothing about who earned what.
        uint256 legs = _m(token).claimable(token);
        assertEq(t.unpulled(), legs, "unpulled() reports what the venue holds");
        assertEq(t.accounted(), legs, "the legs are already known to the ledger");
        uint256 acc1 = t.accPerShare();
        t.pull();
        assertEq(_m(token).claimable(token), 0);
        assertEq(address(token).balance, legs, "the pot received the whole leg");
        assertEq(t.unpulled(), 0);
        assertEq(t.accPerShare(), acc1, "pulling an IOU distributes nothing new");
        assertEq(t.claimable(BOB), 0, "Bob joined after both legs were earned");

        // Pro rata, to the wei, on income that arrives with both holding.
        uint256 und1 = t.undistributed();
        uint256 owed = 1 ether;
        vm.prank(STRANGER);
        (bool ok,) = payable(token).call{value: owed}("");
        assertTrue(ok);
        uint256 acc = t.accPerShare();
        assertEq(acc - acc1, Math.mulDiv(owed + und1, ACC_SCALE, balA + balB), "the index grew by owed / supply");
        uint256 expA = Math.mulDiv(balA, acc, ACC_SCALE);
        uint256 expB = Math.mulDiv(balB, acc - acc1, ACC_SCALE);
        assertEq(t.claimable(ALICE), expA, "Alice's share, to the wei");
        assertEq(t.claimable(BOB), expB, "Bob's share, to the wei");
        assertLe(expA + expB, legs + owed, "the index never hands out more than it was given");
        assertEq(t.totalReflected() + t.undistributed(), legs + owed, "distributed plus waiting is everything that came in");
        assertEq(t.accounted(), legs + owed);

        uint256 beforeA = ALICE.balance;
        vm.prank(ALICE);
        uint256 paidA = t.claim();
        assertEq(paidA, expA);
        assertEq(ALICE.balance - beforeA, expA, "Alice was paid exactly her claimable");
        assertEq(t.claimable(ALICE), 0);
        assertEq(t.accounted(), legs + owed - expA, "the ledger debited exactly what left");

        uint256 beforeB = BOB.balance;
        vm.prank(BOB);
        t.claim();
        assertEq(BOB.balance - beforeB, expB);
        // What remains is the rounding remainder plus per-holder floor dust,
        // all of it still held and still known to the ledger.
        assertEq(address(token).balance, t.accounted());
        assertGe(address(token).balance, t.undistributed());

        vm.prank(ALICE);
        vm.expectRevert(SigmaGoldToken.NothingToClaim.selector);
        t.claim();
    }

    /// A buyer who arrives AFTER a distribution does not share in it; the
    /// checkpoint on transfer-in stamps them at the current index. The next
    /// distribution is then shared by the new balances.
    ///
    /// ⚠️ ALICE IS NEVER RE-STAMPED HERE, so her figure is ONE floor over the
    /// whole index, not the sum of two. `pull()` moves the index; it
    /// checkpoints nobody (only a transfer, a mint or a claim does), so Alice's
    /// `accPaid` is still the zero it was minted at and `claimable` cuts
    /// `mulDiv(balA, acc1 + inc, 2^64)` in one division. This asserted
    /// `aliceAfterFirst + mulDiv(balA, inc, 2^64)` — two floors — which is the
    /// same figure or one wei LOWER, and which of the two it was depended on
    /// the size of the pots: it held while the leg was 60 bps and broke by a
    /// single wei when §1.6 moved the unreferred leg to 70. The composed form
    /// below is what the contract computes at any pot size.
    function test_LateBuyer_DoesNotShareEarlierDistribution() public {
        // EVM-7 (review 2026-11-01): income is recognised when it is EARNED —
        // as the venue's IOU, at the transfer that carries the trade — not when
        // somebody pulls. A late buyer used to enter, call the permissionless
        // pull(), and take a pro-rata cut of every leg earned before they held.
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 first = _m(token).claimable(token);
        t.pull();
        uint256 aliceAfterFirst = t.claimable(ALICE);
        assertEq(aliceAfterFirst, t.totalReflected(), "the sole holder gets the whole distribution");

        // Bob's own entry leg is earned while Alice is the only holder.
        _buy(BOB, token, 1 ether, address(0));
        uint256 second = _m(token).claimable(token);
        assertGt(second, 0);
        uint256 acc2 = t.accPerShare();
        uint256 balA = IERC20(token).balanceOf(ALICE);
        uint256 balB = IERC20(token).balanceOf(BOB);
        assertEq(t.claimable(BOB), 0, "Bob earns nothing from before he held");
        assertEq(t.claimable(ALICE), Math.mulDiv(balA, acc2, ACC_SCALE), "Alice took the leg earned while she alone held");
        assertGt(t.claimable(ALICE), aliceAfterFirst);

        // The attack: pull after entering. It no longer moves anything to Bob.
        uint256 aliceBeforePull = t.claimable(ALICE);
        t.pull();
        assertEq(t.claimable(BOB), 0, "a pull after entering captures nothing earned before it");
        assertEq(t.claimable(ALICE), aliceBeforePull, "and takes nothing from Alice");

        // A leg earned with both holding is shared by balance.
        (uint256 accPaidB,) = t.holderOf(BOB);
        assertEq(accPaidB, acc2, "the late buyer was stamped at the index his entry left behind");
        _buy(STRANGER, token, 0.5 ether, address(0));
        uint256 third = _m(token).claimable(token);
        uint256 inc = t.accPerShare() - acc2;
        assertGt(inc, 0);
        assertEq(t.claimable(BOB), Math.mulDiv(balB, inc, ACC_SCALE), "Bob shares the later leg by balance");
        (uint256 accPaidA, uint256 pendingA) = t.holderOf(ALICE);
        assertEq(accPaidA, 0, "Alice was never re-stamped, so one floor covers every pot");
        assertEq(pendingA, 0);
        assertEq(t.claimable(ALICE), Math.mulDiv(balA, acc2 + inc, ACC_SCALE));
        assertEq(first + second + third, t.totalReflected() + t.undistributed());
    }

    /// A wallet-to-wallet transfer moves eligibility with the tokens: the
    /// sender's accrual is folded and kept, the receiver starts at the current
    /// index, and the next pot is split by the NEW balances.
    function test_TransferMovesEligibility() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 2 ether, address(0));
        t.pull();
        uint256 aliceOwed = t.claimable(ALICE);
        assertGt(aliceOwed, 0, "the sole holder took the leg that waited for her");
        uint256 half = IERC20(token).balanceOf(ALICE) / 2;

        vm.prank(ALICE);
        IERC20(token).transfer(BOB, half);
        assertEq(t.claimable(ALICE), aliceOwed, "folded at transfer - nothing lost, nothing gained");
        assertEq(t.claimable(BOB), 0, "the receiver starts at the current index");
        assertEq(t.eligibleSupply(), IERC20(token).balanceOf(ALICE) + IERC20(token).balanceOf(BOB));

        // Stranger's buy leg is recognised BEFORE Stranger holds (EVM-7), so it
        // is shared by Alice and Bob only.
        uint256 eligible = t.eligibleSupply();
        uint256 und = t.undistributed();
        uint256 accBefore = t.accPerShare();
        _buy(STRANGER, token, 1 ether, address(0));
        uint256 pot = _m(token).claimable(token);
        t.pull();
        uint256 inc = t.accPerShare() - accBefore;
        assertEq(inc, Math.mulDiv(pot + und, ACC_SCALE, eligible), "the leg spread over the holders of the moment");
        assertEq(t.claimable(BOB), Math.mulDiv(half, inc, ACC_SCALE), "Bob earns on the half he now holds");
        assertEq(
            t.claimable(ALICE),
            aliceOwed + Math.mulDiv(IERC20(token).balanceOf(ALICE), inc, ACC_SCALE),
            "Alice earns on the half she kept"
        );
        assertEq(t.claimable(STRANGER), 0, "the buyer does not share the leg of their own entry");

        // A self-transfer is not a movement between parties.
        uint256 eligibleBefore = t.eligibleSupply();
        vm.prank(ALICE);
        IERC20(token).transfer(ALICE, 1);
        assertEq(t.eligibleSupply(), eligibleBefore);
    }

    /// Income that arrives while nobody holds waits, and the first holder to
    /// arrive takes it with the next distribution — never lost.
    function test_UndistributedWaitsForAHolder() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        _sellAll(ALICE, token, address(0));
        assertEq(t.eligibleSupply(), 0, "nobody holds");
        assertGt(_m(token).claimable(token), 0, "fixture: the buy and the sell both routed a leg");

        // The sell's leg was earned after Alice left: nobody to give it to.
        uint256 acc0 = t.accPerShare();
        uint256 reflected0 = t.totalReflected();
        t.pull();
        assertEq(t.accPerShare(), acc0, "no index movement with nobody eligible");
        uint256 waiting = t.undistributed();
        assertGt(waiting, 0, "the pot waits");
        assertEq(t.totalReflected(), reflected0);

        _buy(BOB, token, 1 ether, address(0));
        assertEq(t.claimable(BOB), 0, "nothing distributed yet - the wait ends at the next sync");
        uint256 second = _m(token).claimable(token);
        t.pull();
        assertEq(
            t.totalReflected() + t.undistributed(),
            reflected0 + waiting + second,
            "the waiting pot rode the next distribution"
        );
        assertEq(t.claimable(BOB), t.totalReflected() - reflected0, "the sole holder takes both");
    }

    /// ETH that bypasses receive() — a forced send — is folded in by sync(),
    /// which anyone may call. Nothing can be stranded in this contract.
    function test_Sync_FoldsForcedEth() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 leg = t.accounted();
        assertEq(leg, _m(token).claimable(token), "the buy's leg is known as an IOU (EVM-7)");
        vm.deal(token, address(token).balance + 1 ether); // the balance moves, receive() never ran
        assertEq(t.accounted(), leg, "the ledger does not yet know");
        vm.prank(STRANGER);
        t.sync();
        assertEq(t.accounted(), leg + 1 ether);
        assertEq(t.totalReflected() + t.undistributed(), leg + 1 ether);
        assertEq(t.claimable(ALICE), t.totalReflected(), "the sole holder is owed all of it");
    }

    /// A plain donation to the holders lands in receive() and is distributed on
    /// arrival.
    function test_Receive_DistributesOnArrival() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 leg = t.accounted();
        vm.prank(STRANGER);
        (bool ok,) = payable(token).call{value: 0.5 ether}("");
        assertTrue(ok);
        assertEq(t.accounted(), leg + 0.5 ether);
        assertGt(t.claimable(ALICE), 0);
    }

    function test_Pull_RevertsWhenNothingToPull() public {
        address token = _gold(farHour);
        vm.expectRevert(SigmaGoldToken.NothingToClaim.selector);
        SigmaGoldToken(payable(token)).pull();
    }

    function test_Claim_RevertsForANonHolder() public {
        address token = _gold(farHour);
        _buy(ALICE, token, 1 ether, address(0));
        vm.prank(STRANGER);
        vm.expectRevert(SigmaGoldToken.NothingToClaim.selector);
        SigmaGoldToken(payable(token)).claim();
    }

    /// claim() pulls first, so a holder is paid the leg from the trade a
    /// moment ago without anyone having called pull().
    function test_Claim_PullsBeforePaying() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 pot = _m(token).claimable(token);
        assertEq(t.claimable(ALICE), 0, "nothing distributed yet");
        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        uint256 paid = t.claim();
        assertEq(_m(token).claimable(token), 0, "claim() pulled the venue");
        assertEq(paid, t.totalReflected());
        assertEq(ALICE.balance - before, paid);
        assertLe(paid, pot);
    }

    /* ── 5. venues ────────────────────────────────────────────────────────── */

    function test_SetPool_LaunchpadOnlyAndOneShot() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        address market = address(_m(token));

        vm.prank(STRANGER);
        vm.expectRevert(SigmaGoldToken.NotLaunchpad.selector);
        t.setPool(STRANGER);

        vm.prank(market);
        vm.expectRevert(SigmaGoldToken.ZeroAddress.selector);
        t.setPool(address(0));

        SigmaPool pool = _graduate(token);
        assertEq(t.pool(), address(pool), "the curve introduced the pool at migrate");
        assertTrue(t.isVenue(address(pool)));

        vm.prank(market);
        vm.expectRevert(SigmaGoldToken.AlreadySet.selector);
        t.setPool(address(pool));
    }

    /// Neither venue is ever eligible: the LP allocation moving to the pool at
    /// graduation leaves eligibility exactly where it was, and the venues can
    /// claim nothing.
    function test_VenueExclusion_AcrossGraduation() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 eligibleBefore = t.eligibleSupply();
        assertEq(eligibleBefore, IERC20(token).balanceOf(ALICE));

        SigmaPool pool = _graduate(token);
        assertGt(IERC20(token).balanceOf(address(pool)), 0, "fixture: the LP allocation reached the pool");
        assertEq(
            t.eligibleSupply(),
            IERC20(token).balanceOf(ALICE) + IERC20(token).balanceOf(BOB),
            "only the two holders are eligible - not the curve, not the pool"
        );
        assertEq(t.claimable(address(_m(token))), 0);
        assertEq(t.claimable(address(pool)), 0);
        assertEq(IERC20(token).balanceOf(address(_m(token))), 0, "the curve emptied at graduation");
    }

    /// Tokens sent to the pool's address BEFORE migration (it is deployed first
    /// in the authority flow) leave eligibility when the pool is introduced,
    /// and anything they had accrued returns to the pot.
    function test_SetPool_RetiresAPreFundedPool() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        t.pull();
        // migrate() deploys through the factory now; pre-fund the address it
        // will deploy to (plain CREATE from the factory).
        address poolFactory = factory.poolFactory();
        SigmaPool pool = SigmaPool(payable(vm.computeCreateAddress(poolFactory, vm.getNonce(poolFactory))));
        uint256 parked = IERC20(token).balanceOf(ALICE) / 4;
        vm.prank(ALICE);
        IERC20(token).transfer(address(pool), parked);
        assertEq(t.eligibleSupply(), IERC20(token).balanceOf(ALICE) + parked, "an ordinary address until introduced");

        // Give the parked tokens something to have accrued.
        _buy(BOB, token, 1 ether, address(0));
        t.pull();
        assertGt(t.claimable(address(pool)), 0, "fixture: the parked balance accrued before introduction");

        _buy(BOB, token, 10 ether, address(0));
        SigmaMarket m = _m(token);
        m.graduate(token);
        // Read after the graduating buy: its leg was spread at its own transfer
        // (EVM-7), parked balance included.
        uint256 poolAccrued = t.claimable(address(pool));
        uint256 undistributedBefore = t.undistributed();
        uint256 totalBefore = t.totalReflected();
        vm.prank(AUTHORITY);
        assertEq(m.migrate(token), address(pool), "fixture: predicted factory address");

        assertTrue(t.isVenue(address(pool)));
        assertEq(t.claimable(address(pool)), 0, "a venue is owed nothing");
        assertEq(
            t.eligibleSupply(),
            IERC20(token).balanceOf(ALICE) + IERC20(token).balanceOf(BOB),
            "the parked tokens left eligibility with the introduction"
        );
        // Its accrual went back to the holders: re-spread at once since they
        // are eligible, so what was distributed plus what is still waiting grew
        // by exactly the reclaimed amount.
        //
        // ⚠️ THE SUM, NOT TWO SEPARATE DELTAS. This read
        // `(totalReflected - before) + (undistributed - before)`, which assumes
        // `undistributed` can only grow. It cannot: _retire adds the reclaimed
        // amount to `undistributed` and then _distribute(0) spreads the WHOLE
        // waiting balance — the reclaimed amount plus whatever remainder was
        // already waiting — so `undistributed` falls whenever the re-spread
        // reaches further than what came in. It did once the unreferred leg
        // moved to 70 bps (§1.6) and the pots got bigger, and the second
        // subtraction underflowed. The sum is the invariant either way:
        // distributed + waiting is conserved, and it grows by exactly what the
        // retired address gave back.
        assertEq(
            t.totalReflected() + t.undistributed(),
            totalBefore + undistributedBefore + poolAccrued,
            "the retired accrual returned to the pot in full"
        );
    }

    /* ── 6. after graduation: the pool ────────────────────────────────────── */

    /// ⚠️ THE DEV RECIPIENT IS THE CREATOR, NOT THE TOKEN. seed() used to
    /// rewrite `creatorLegRecipient` to the Gold token so the one-recipient
    /// splitter could credit "the leg" there. Under the split the holders'
    /// recipient is `goldToken`'s own field and `creatorLegRecipient` is the
    /// DEV share's — the creator here (0/0/70 has no dev share, so it is never
    /// credited, but a 0/35/35 launch's would be).
    function test_Migrate_IntroducesBothSides() public {
        address token = _gold(farHour);
        SigmaPool pool = _graduate(token);
        assertEq(pool.goldToken(), token, "the pool knows it is a Gold pool");
        assertEq(pool.creatorLegRecipient(), CREATOR, "and the DEV recipient is the creator, as handed");
        assertEq(SigmaGoldToken(payable(token)).pool(), address(pool));
        assertTrue(pool.seeded());
    }

    /// A plain market's migration is untouched: no Gold introduction, the
    /// creator stays the recipient.
    function test_Migrate_PlainMarketUnchanged() public {
        address token = _plain();
        SigmaPool pool = _graduate(token);
        assertEq(pool.goldToken(), address(0));
        assertEq(pool.creatorLegRecipient(), CREATOR);
    }

    function test_Pool_SetGoldToken_Guards() public {
        address token = _gold(farHour);
        address market = address(_m(token));
        SigmaPool pool = new SigmaPool(market, token, CREATOR, TREASURY, address(0));
        vm.prank(STRANGER);
        vm.expectRevert(SigmaPool.NotLaunchpad.selector);
        pool.setGoldToken(token);

        vm.prank(market);
        vm.expectRevert(SigmaPool.WrongToken.selector);
        pool.setGoldToken(STRANGER);

        vm.prank(market);
        pool.setGoldToken(token);
        vm.prank(market);
        vm.expectRevert(SigmaPool.AlreadySet.selector);
        pool.setGoldToken(token);

        // Pre-seed only: a seeded pool has already fixed its recipient. The
        // token is read BEFORE the prank and the expectRevert — an external
        // call inside the argument list would consume both.
        SigmaPool seededPool = _graduate(_plain());
        address seededToken = seededPool.token();
        address seededLaunchpad = address(_m(seededToken)); // the plain market that seeded it
        assertEq(seededPool.launchpad(), seededLaunchpad, "fixture: the pool's launchpad is its market");
        vm.prank(seededLaunchpad);
        vm.expectRevert(SigmaPool.AlreadySeeded.selector);
        seededPool.setGoldToken(seededToken);
    }

    /// OUTSIDE the hour the pool credits the holders share — the whole leg on
    /// this 0/0/70 fixture — to the token, which pulls it; the swap fee is the
    /// full 1.30%. Derived from the pool's own constants so a constant change
    /// fails here rather than being re-stated.
    function test_Pool_OutsideHour_RoutesLegToToken() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        SigmaPool pool = _graduate(token);
        t.pull(); // clear what bonding accrued, so the pool's leg is measured alone
        uint256 unpulledBefore = t.unpulled();
        assertEq(unpulledBefore, 0);

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS() + pool.BPS_DENOMINATOR() - 1) / pool.BPS_DENOMINATOR();
        uint256 leg = _poolCreatorLegGross(pool, fee);
        (uint256 qOut, uint256 qFee) = pool.quoteSwapQuoteForToken(SPEND);
        assertEq(qFee, fee, "full fee quoted outside the hour");

        uint256 reflectedBefore = t.totalReflected() + t.undistributed();
        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        assertEq(out, qOut);
        assertEq(before - ALICE.balance, SPEND, "no refund outside the hour");
        assertEq(pool.claimable(token), leg, "the pool holds the creator leg for the token");
        assertEq(pool.claimable(CREATOR), 0);
        assertEq(t.unpulled(), leg, "unpulled() sees the pool's leg");
        // EVM-7: recognised at the swap's transfer, before the buyer held.
        assertEq(t.totalReflected() + t.undistributed() - reflectedBefore, leg, "the pool's leg was recognised in full");

        uint256 reflectedAtSwap = t.totalReflected() + t.undistributed();
        t.pull();
        assertEq(pool.claimable(token), 0);
        assertEq(t.totalReflected() + t.undistributed(), reflectedAtSwap, "pulling converts the IOU, counts nothing twice");
        assertGe(address(token).balance, t.accounted() - t.unpulled(), "the pulled leg is held in ETH");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /// INSIDE the hour the pool refunds the holders share — the whole leg on
    /// this 0/0/70 fixture — to the buyer in the same call and pays the seller
    /// the share with the net, to the wei; house and LP are what they always
    /// are; the token is credited nothing.
    function test_Pool_InsideHour_WaivesTheLeg_BothDirections() public {
        address token = _gold(nowHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        SigmaPool pool = _graduate(token);
        assertTrue(t.isGoldHour());
        // The whole bonding phase ran inside the hour, so NOTHING accrued — the
        // graduating buy included. There is nothing to pull, and that is the
        // point.
        assertEq(_m(token).claimable(token), 0, "a Gold market traded only inside its hour owes its holders nothing");
        assertEq(t.unpulled(), 0);

        // ── buy ──
        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 waived = _poolHourLeg(pool, fee);
        (uint256 qOut, uint256 qFee) = pool.quoteSwapQuoteForToken(SPEND);
        assertEq(qFee, fee - waived, "quote: the fee the buyer keeps paying");
        uint256 claimableBefore = pool.totalClaimable();
        uint256 houseBefore = pool.claimable(TREASURY);
        uint256 reserveBefore = pool.reserveQuote();

        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        assertEq(out, qOut, "the fill is the quoted fill - priced on the full fee");
        assertEq(before - ALICE.balance, SPEND - waived, "the buyer paid 1.30% less the creator leg");
        assertEq(pool.claimable(token), 0, "nothing for the holders in the hour");
        uint256 lpCut = (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
        assertEq(pool.reserveQuote() - reserveBefore, (SPEND - fee) + lpCut, "the reserve grew as on any swap");
        assertEq(
            pool.totalClaimable() - claimableBefore,
            fee - waived - lpCut,
            "house is the only new claim"
        );
        // House takes exactly its own 40 inside the hour, as on any swap.
        assertEq(pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "house: its own 40, to the wei");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent after the refund");

        // ── sell ──
        uint256 tokensIn = out / 2;
        (uint256 sOut, uint256 sFee) = pool.quoteSwapTokenForQuote(tokensIn);
        uint256 gross = sOut + sFee;
        uint256 sFull = (gross * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        assertEq(sFee, sFull - _poolHourLeg(pool, sFull), "sell quote waives the leg");

        vm.prank(ALICE);
        IERC20(token).approve(address(pool), tokensIn);
        before = ALICE.balance;
        vm.prank(ALICE);
        uint256 got = pool.swapTokenForQuote(tokensIn, 0, address(0), type(uint256).max);
        assertEq(got, sOut, "the seller received exactly the quoted net plus the waived leg");
        assertEq(ALICE.balance - before, sOut);
        assertEq(pool.claimable(token), 0);
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent after the sell");
    }

    /// The hour follows the token, so moving it moves the pool's rule too.
    function test_Pool_FollowsSetGoldHour() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        SigmaPool pool = _graduate(token);
        t.pull();
        vm.prank(CREATOR);
        t.setGoldHour(nowHour);
        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        assertEq(before - ALICE.balance, SPEND - _poolHourLeg(pool, fee));
    }

    /// Inside the hour the word a swapper passes pays nobody: a named address,
    /// their own, or nothing (the address(0) arm is the test above). In all
    /// three the buyer gets the same 70 back on this 0/0/70 market, and the
    /// word is paid nothing. The team-wallet arm — a wallet that IS paid inside
    /// the hour — is test_Pool_InsideHour_TeamWalletIsPaid_HoldersWaived below.
    function test_Pool_InsideHour_ReferrerNotPaid_SelfReferralKeepsNothing() public {
        address token = _gold(nowHour);
        SigmaPool pool = _graduate(token);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour());
        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 waived = _poolHourLeg(pool, fee);
        uint256 lpCut = (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();

        // named
        uint256 houseBefore = pool.claimable(TREASURY);
        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, REFERRER, type(uint256).max);
        assertEq(before - ALICE.balance, SPEND - waived, "named: the buyer got the whole 70 back");
        assertEq(pool.claimable(REFERRER), 0, "named: a word the swapper passed is paid nothing");
        assertEq(pool.claimable(token), 0, "named: nothing for the holders");
        assertEq(pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "named: house takes its own 40");

        // self
        houseBefore = pool.claimable(TREASURY);
        before = BOB.balance;
        vm.prank(BOB);
        pool.swapQuoteForToken{value: SPEND}(0, BOB, type(uint256).max);
        assertEq(before - BOB.balance, SPEND - waived, "self: the same 70 as anyone else");
        assertEq(pool.claimable(BOB), 0, "self: no rebate");
        assertEq(pool.claimable(token), 0, "self: nothing for the holders in the hour");
        assertEq(pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "self: house takes its own 40");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /// A GOLD MARKET WITH A TEAM WALLET, INSIDE THE HOUR, ON THE POOL (O4): the
    /// hour waives the HOLDERS' 60 of 70 back to the buyer; the team wallet is
    /// paid its 10 on the in-hour swap exactly as outside; the token is
    /// credited nothing; house keeps its own 40.
    ///
    /// ⚠️ THIS USED TO ASSERT THE TEAM WALLET NOT PAID, and existed to catch a
    /// debit of the "waived" slice from the wrong party. Under the split there
    /// is ONE debit, from the ONE party credited the holders share (the token),
    /// so that mismatch cannot be expressed; what this now pins is that the
    /// partner's locked share is not taken away by a timer.
    ///
    /// Driven with a THIRD address in the swap argument, so neither the team
    /// wallet nor the trader is accidentally the value under test.
    function test_Pool_InsideHour_TeamWalletIsPaid_HoldersWaived() public {
        address token = _goldWithTeam(nowHour);
        SigmaPool pool = _graduate(token);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour());
        assertEq(pool.launchTeamWallet(), REFERRER, "fixture: the pool sees the team wallet");

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 waived = _poolShare(pool, fee, 60);
        uint256 lpCut = (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
        uint256 houseBefore = pool.claimable(TREASURY);
        uint256 teamBefore = pool.claimable(REFERRER);
        uint256 before = ALICE.balance;

        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, STRANGER, type(uint256).max);

        assertEq(before - ALICE.balance, SPEND - waived, "the buyer got the holders' 60 of 70 back");
        assertEq(pool.claimable(REFERRER) - teamBefore, _poolShare(pool, fee, 10), "the team wallet IS paid inside the hour");
        assertEq(pool.claimable(STRANGER), 0, "the address the swapper named is paid nothing");
        assertEq(pool.claimable(token), 0, "and nothing stayed with the holders");
        // House is the remainder of the FULL fee: the waived holders share
        // and the paid team share both came out of the creator leg.
        assertEq(
            pool.claimable(TREASURY) - houseBefore,
            fee - _poolCreatorLegGross(pool, fee) - lpCut,
            "house takes its own 40"
        );
        assertGe(
            address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent"
        );
    }

    /// OUTSIDE the hour the pool pays the market's team wallet its 10 bps of
    /// the leg and the token the holders' 60, so the team share comes out of
    /// the holders' reflection and not out of Sigma.
    ///
    /// ⚠️ THE TEAM WALLET IS IN THE SPLIT, NOT HANDED TO THE SWAP. This test
    /// used to pass REFERRER as the swap's third argument, which is what made
    /// it green while the pool honoured any caller's word. The second swap
    /// below is that attempt, and it changes nothing.
    function test_Pool_OutsideHour_ReferrerPaid() public {
        address token = _goldWithTeam(farHour);
        SigmaPool pool = _graduate(token);
        assertEq(pool.launchTeamWallet(), REFERRER, "the pool reads the market's team wallet");

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 slice = _poolShare(pool, fee, 10);
        uint256 net = _poolShare(pool, fee, 60);
        uint256 tokenBefore = pool.claimable(token);
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, REFERRER, type(uint256).max);
        assertEq(pool.claimable(REFERRER), slice);
        assertEq(pool.claimable(token) - tokenBefore, net);

        // And the word a swapper passes is not read, in either direction: BOB
        // naming himself takes nothing from the partner the creator chose.
        uint256 partnerBefore = pool.claimable(REFERRER);
        tokenBefore = pool.claimable(token);
        vm.prank(BOB);
        pool.swapQuoteForToken{value: SPEND}(0, BOB, type(uint256).max);
        assertEq(pool.claimable(BOB), 0, "the swapper's own address is paid nothing");
        assertGt(pool.claimable(REFERRER) - partnerBefore, 0, "the partner was still paid");
        assertGt(pool.claimable(token) - tokenBefore, 0, "and the holders still got the 60");
    }

    /// After graduation the leg accrued during bonding is still on the curve
    /// and the leg from AMM swaps is on the pool. One claim() sweeps both.
    function test_Claim_SweepsBothVenues() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        SigmaPool pool = _graduate(token);
        vm.prank(STRANGER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);

        uint256 onCurve = _m(token).claimable(token);
        uint256 onPool = pool.claimable(token);
        assertGt(onCurve, 0, "fixture: bonding accrued");
        assertGt(onPool, 0, "fixture: the AMM accrued");
        assertEq(t.unpulled(), onCurve + onPool);

        vm.prank(ALICE);
        t.claim();
        assertEq(_m(token).claimable(token), 0, "the curve was swept");
        assertEq(pool.claimable(token), 0, "and so was the pool");
        assertEq(t.unpulled(), 0);
        assertEq(t.totalReflected() + t.undistributed(), onCurve + onPool);
    }

    /* ── 7. the constants did not move ────────────────────────────────────── */

    /// 130 / 70 / 20 / 40 — THREE legs. The 70 is the gross creator leg the
    /// split divides; the retired REFERRAL_FEE_BPS is not a constant on either
    /// contract, and the compile fails if it comes back here by name.
    function test_FeeConstantsUntouched() public view {
        assertEq(uint256(factory.TRADE_FEE_BPS()), 130);
        assertEq(uint256(factory.CREATOR_FEE_BPS()), 70);
        assertEq(uint256(factory.LP_FEE_BPS()), 20);
        assertEq(uint256(factory.TREASURY_FEE_BPS()), 40);
        assertEq(uint256(factory.NO_GOLD_HOUR()), 255);
    }

    /* ── 8. gas ───────────────────────────────────────────────────────────── */

    /// Not an assertion of a number — gas moves with the compiler — but the two
    /// figures are logged side by side so the cost of the Gold path is a fact
    /// in the test output rather than a guess. Run with -vv to see them.
    function test_Gas_CreateGoldVsPlain() public {
        vm.prank(CREATOR);
        uint256 g0 = gasleft();
        factory.createLaunchSplit("P", "P", 0, 255, address(0), 0, 70, 0, 0, 0);
        uint256 plain = g0 - gasleft();

        vm.prank(CREATOR);
        g0 = gasleft();
        factory.createLaunchSplit("G", "G", 0, farHour, address(0), 0, 0, 70, 0, 0);
        uint256 gold = g0 - gasleft();

        emit log_named_uint("createLaunchSplit (plain, 0/70/0) gas", plain);
        emit log_named_uint("createLaunchSplit (Gold, 0/0/70) gas", gold);
        assertGt(gold, 0);
        assertGt(plain, 0);
    }
}
