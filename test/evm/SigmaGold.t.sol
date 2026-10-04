// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// Gold on the EVM (spec §4): the creator leg reflects to holders, and inside the
/// creator's UTC hour it is not charged at all.
///
/// ⚠️ EVERY FIGURE HERE IS DERIVED FROM THE SAME INTEGER ARITHMETIC THE CONTRACTS
/// RUN, AND ASSERTED TO THE WEI. "Roughly 70 bps came back" would pass a contract
/// that waived the wrong leg by a rounding term; `fee * 60 / 130 + fee * 10 / 130`
/// either matches the balance delta exactly or the routing is wrong somewhere.
///
/// ⚠️ THE HOUR WAIVES THE WHOLE CREATOR LEG — 70 bps, NOT 60. This suite pinned
/// `fee - waived == SPEND * 70 / 10_000` ("the buyer's effective fee is 70 bps")
/// and a referrer PAID inside the hour, while badges.ts, the create form and the
/// dashboard all promised 0.60%: both gates green on opposite numbers. On
/// Robinhood the creator leg is 0.7 with the 10 bps referral carved out of it
/// (spec §0.1), and the hour drops "the whole creator leg including the referral
/// slice — nobody is paid" (§1.6), so the trader pays 0.60% (§1.2, D3). `_hourLeg`
/// below is that figure, and every in-hour assertion reads it.
///
/// ⚠️ OUTSIDE THE HOUR AND UNREFERRED, THE TOKEN HOLDS THE WHOLE 70 — the move
/// the block above predicted, now made. This suite used to pin the pre-§1.6 fold:
/// with `referrer == address(0)` the curve folded the undelegated 10 bps into the
/// TREASURY remainder, so the token held the creator's 60 and treasury booked 50
/// ("40 plus the folded 10"). §1.6 retires that: undelegated, the slice stays with
/// the leg it was carved from — the token holds CREATOR_FEE_BPS + REFERRAL_FEE_BPS
/// and treasury its own 40, identical with a partner or without one — and the
/// curve's per-trade `referrer` argument is IGNORED in favour of
/// `Market.referralWallet`, named once by the creator through `setLaunchReferral`.
/// So the outside-hour unreferred cases read `_creatorLegGross`
/// (test_OutsideHour_CreatorLegToToken_ToTheWei,
/// test_OutsideHour_SellRoutesTheLegToToken, test_SetGoldHour_…, the plain-market
/// control), and the three referral tests drive `setLaunchReferral` instead of a
/// trade argument that cannot route anything. The in-hour figures did not move:
/// `_hourLeg` was already the whole 70, which is exactly the creator leg §1.6
/// defines, so `_goldWaived` needed no second edit.
///
/// ⚠️ AND THE POOL NO LONGER KEEPS A PER-TRADE REFERRAL EITHER. This block used
/// to end "The pool keeps its per-trade referral (§1.6, D8), so every
/// `test_Pool_*` figure stands" — that was the D8 residual, now closed. On a
/// Sigma-launched market the AMM honours ONLY the team wallet recorded at
/// creation, so the two pool referral tests drive `setLaunchReferral` like the
/// curve's three, and the swap's third argument appears only as a word that
/// must change nothing. The in-hour figures again did not move: the hour waives
/// the whole creator leg however that leg is divided.
///
/// ⚠️ NO FEE FIGURE HERE IS HAND-TYPED, AND THE GROSS LEG IS TWO FLOORS. _routeFee
/// cuts creatorCut and referralCut from the fee separately and only then folds
/// them, so the leg is `fee*60/130 + fee*10/130`, which is one wei below
/// `fee*70/130` at some amounts. `_creatorLegGross` is that sum, from the
/// contract's own constants: a leg that moves again fails here instead of being
/// re-pinned to a fresh literal.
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
contract SigmaGoldTest is Test {
    SigmaBondingCurve internal curve;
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
        curve = new SigmaBondingCurve(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: zero so the pool seed below is the raise plus the LP leg, nothing else
            false, // snipeTaxToLp_
            address(0), // bigRedFactory_: Gold and Big Red are one-of, and this suite never asks for a vault
            address(0) // poolFactory_: pools here are deployed by hand and migrated by the authority
        );
        vm.prank(AUTHORITY);
        curve.setGoldFactory(address(goldFactory));

        vm.deal(CREATOR, 100 ether);
        vm.deal(ALICE, 100 ether);
        vm.deal(BOB, 100 ether);
        vm.deal(STRANGER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A Gold market with the snipe tax warped out of the way. The warp is 10
    /// seconds, far inside the hour T0 sits in, so `nowHour` stays "now".
    function _gold(uint8 hour) internal returns (address token) {
        vm.prank(CREATOR);
        token = curve.createGoldLaunch("Gold", "GLD", 0, hour);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _plain() internal returns (address token) {
        vm.prank(CREATOR);
        token = curve.createLaunch("Plain", "PLN", 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _buy(address who, address token, uint256 amount, address referrer) internal {
        vm.prank(who);
        curve.buy{value: amount}(token, 0, referrer);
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
        vm.prank(who);
        IERC20(token).approve(address(curve), amount);
        vm.prank(who);
        curve.sell(token, amount, 0, referrer);
    }

    /// The legs exactly as SigmaBondingCurve cuts them, from the contract's own
    /// constants so a constant change fails here rather than being re-derived.
    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * curve.TRADE_FEE_BPS()) / curve.BPS_DENOMINATOR();
    }

    function _creatorLeg(uint256 fee) internal view returns (uint256) {
        return (fee * curve.CREATOR_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    function _referralLeg(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The WHOLE creator leg: the creator's 60 and the 10 bps referral carved
    /// from it — the 0.7 of spec §0.1. Two floors, as _routeFee cuts them
    /// before folding, so it equals creatorCut + referralCut to the wei where
    /// `fee * 70 / 130` would be one wei high at some amounts.
    ///
    /// This is what an UNREFERRED market pays its creator (or the token, or the
    /// vault): with `referralWallet == address(0)` the slice folds back into
    /// the leg it was carved from (§1.6). With a partner named the same total
    /// is split — `_creatorLeg` to the creator, `_referralLeg` to the partner —
    /// and Sigma's 40 is untouched either way.
    function _creatorLegGross(uint256 fee) internal view returns (uint256) {
        return _creatorLeg(fee) + _referralLeg(fee);
    }

    /// What the hour waives: the whole creator leg, partner's slice included
    /// (§1.6, "nobody is paid"). The same figure as `_creatorLegGross` by
    /// construction — which is the point: the hour gives the trader back
    /// exactly the leg it refused to charge, referred or not.
    function _hourLeg(uint256 fee) internal view returns (uint256) {
        return _creatorLegGross(fee);
    }

    /// The pool's twin of _creatorLegGross, from the POOL's own constants: the
    /// creator's 60 and the 10 bps referral carved from it. Two floors, exactly
    /// as SigmaPool._routeFee cuts them before folding, so this equals
    /// `creatorCut + referralCut` to the wei where `fee * 70 / 130` would be one
    /// wei high at some amounts.
    ///
    /// This is what an UNREFERRED pool swap credits the creator leg's recipient
    /// — the creator, the Big Red vault, or on a Gold market the token. The
    /// splitter folds the slice back into the leg it was carved from when
    /// `referrer` is address(0) or the trader themselves; Sigma's 40 is
    /// untouched either way.
    function _poolCreatorLegGross(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS()
            + (fee * pool.REFERRAL_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    /// The pool's twin of _hourLeg: the whole creator leg, slice included. The
    /// same figure as _poolCreatorLegGross by construction, for the same reason
    /// it is on the curve — the hour hands back exactly the leg it refused to
    /// charge, referred or not.
    function _poolHourLeg(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return _poolCreatorLegGross(pool, fee);
    }

    function _lpLeg(uint256 fee) internal view returns (uint256) {
        return (fee * curve.LP_FEE_BPS()) / curve.TRADE_FEE_BPS();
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
            curve.markets(token);
    }

    /// Drive a Gold market to graduation and migrate it into a hand-deployed
    /// pool, the authority flow. Returns the pool. Rolls one block so the
    /// pool's pre-block depth snapshot is populated for anything reading it.
    function _graduate(address token) internal returns (SigmaPool pool) {
        // One large buy clamps to the remaining curve supply and refunds the
        // rest, exactly as the graduating buy of every launch does.
        _buy(BOB, token, 10 ether, address(0));
        curve.graduate(token);
        pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        vm.prank(AUTHORITY);
        curve.migrate(token, address(pool));
        vm.roll(block.number + 1);
    }

    /* ── 1. configuration ─────────────────────────────────────────────────── */

    function test_SetGoldFactory_AuthorityOnlyAndOneShot() public {
        SigmaBondingCurve fresh = new SigmaBondingCurve(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(0)
        );
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotAuthority.selector);
        fresh.setGoldFactory(address(goldFactory));

        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        fresh.setGoldFactory(address(0));

        // An EOA passes every shape check and would make every Gold launch
        // revert, permanently — refused on the code probe.
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        fresh.setGoldFactory(STRANGER);

        vm.prank(AUTHORITY);
        fresh.setGoldFactory(address(goldFactory));
        assertEq(fresh.goldFactory(), address(goldFactory));

        // One shot: the immutable-style property the field's comment promises.
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaBondingCurve.AlreadySet.selector);
        fresh.setGoldFactory(address(goldFactory));
    }

    function test_CreateGoldLaunch_RefusedWithoutFactory() public {
        SigmaBondingCurve fresh = new SigmaBondingCurve(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(0)
        );
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        fresh.createGoldLaunch("G", "G", 0, 1);
        assertEq(fresh.launchCount(), 0, "a refused Gold launch must not leave a plain market behind");
    }

    function test_CreateGoldLaunch_RefusesBadHour() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.BadHour.selector);
        curve.createGoldLaunch("G", "G", 0, 24);
    }

    /// The Gold market is the SAME market as a plain one — curve shape, supply
    /// on the curve, open time — with the Gold bit set and no Big Red vault.
    function test_CreateGoldLaunch_SameMarketShapeAsPlain() public {
        vm.prank(CREATOR);
        address plain = curve.createLaunch("P", "P", 0, 0, 0);
        vm.prank(CREATOR);
        address gold = curve.createGoldLaunch("G", "G", 0, farHour);

        (uint256 vq1, uint256 vt1, uint256 rq1, uint256 rt1, , , address br1) = _market(plain);
        (uint256 vq2, uint256 vt2, uint256 rq2, uint256 rt2, , , address br2) = _market(gold);
        assertEq(vq1, vq2, "virtual quote");
        assertEq(vt1, vt2, "virtual token");
        assertEq(rq1, rq2, "real quote");
        assertEq(rt1, rt2, "real tokens on the curve");
        assertEq(br1, address(0));
        assertEq(br2, address(0), "a Gold market never has a Big Red vault (D1)");

        assertTrue(curve.isGold(gold));
        assertFalse(curve.isGold(plain));
        assertEq(IERC20(gold).balanceOf(address(curve)), curve.TOTAL_SUPPLY(), "whole supply on the curve");

        SigmaGoldToken t = SigmaGoldToken(payable(gold));
        assertEq(t.launchpad(), address(curve), "the venue is the factory's caller");
        assertEq(t.creator(), CREATOR);
        assertEq(uint256(t.goldHourUtc()), uint256(farHour));
        assertEq(t.eligibleSupply(), 0, "the curve's inventory is not a holding");
        assertTrue(t.isVenue(address(curve)));
    }

    function test_LaunchAndBuyGold_CreatesBuysAndIsUntaxed() public {
        vm.prank(CREATOR);
        address atomic = curve.launchAndBuyGold{value: 0.1 ether}("A", "A", 0, 0, farHour);
        assertTrue(curve.isGold(atomic));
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
        assertEq(curve.claimable(token), _creatorLegGross(fee), "the token holds the whole creator leg");
        assertEq(curve.claimable(CREATOR), 0, "the creator is not paid on a Gold market");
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
        (uint256 qTokens, uint256 qFee, uint256 qTax, uint256 qRefund) = curve.quoteBuy(token, SPEND);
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
        assertEq(curve.claimable(token), 0, "holders receive nothing in the hour");
        assertEq(curve.claimable(CREATOR), 0, "and neither does the creator");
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

        (uint256 qOut, uint256 qFee) = curve.quoteSell(token, half);
        uint256 before = ALICE.balance;
        _sell(ALICE, token, half, address(0));

        assertEq(ALICE.balance - before, qOut, "the seller receives exactly what quoteSell promised");
        // Re-derive from the gross: quoteSell's out is gross - fee + waived.
        uint256 gross = qOut + qFee;
        uint256 fullFee = _fee(gross);
        assertEq(qFee, fullFee - _hourLeg(fullFee), "the fee kept is the full fee less the waived leg");
        assertGt(_hourLeg(fullFee), 0, "fixture: there was a leg to waive");
        assertEq(curve.claimable(token), 0, "nothing accrued to holders inside the hour");
    }

    function test_OutsideHour_SellRoutesTheLegToToken() public {
        address token = _gold(farHour);
        _buy(ALICE, token, SPEND, address(0));
        uint256 accruedOnBuy = curve.claimable(token);
        uint256 half = IERC20(token).balanceOf(ALICE) / 2;
        (uint256 qOut, uint256 qFee) = curve.quoteSell(token, half);

        uint256 before = ALICE.balance;
        _sell(ALICE, token, half, address(0));
        assertEq(ALICE.balance - before, qOut, "seller paid the quoted net");
        assertEq(
            curve.claimable(token) - accruedOnBuy,
            _creatorLegGross(qFee),
            "the sell's whole creator leg joined the pot"
        );
    }

    /// A named PARTNER is NOT paid inside the hour: the referral slice is
    /// carved from the creator leg, and the hour drops the whole leg including
    /// that slice — nobody is paid (spec §1.6). The buyer gets the whole 70
    /// back, and treasury takes exactly what it takes with no partner at all:
    /// its own 40, to the wei.
    ///
    /// The partner is named through `setLaunchReferral`, not handed to buy():
    /// the per-trade `referrer` argument is ignored (§1.6), so a test that only
    /// passed REFERRER to the trade would be green on an unreferred market and
    /// prove nothing about a partner.
    function test_NamedReferrer_NotPaidInsideTheHour() public {
        address token = _gold(nowHour);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, REFERRER);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(REFERRER), 0, "the partner is not paid in the hour");
        assertEq(before - ALICE.balance, SPEND - _hourLeg(fee), "the buyer got the whole 70 back");
        assertEq(curve.claimable(token), 0, "and neither were the holders");
        assertEq(curve.claimable(CREATOR), 0, "nor the creator");
        (, , , , uint256 lpRes, uint256 protoRes,) = _market(token);
        assertEq(lpRes, _lpLeg(fee));
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury: its own 40");
    }

    /// OUTSIDE the hour a named partner on a Gold market is paid its 10 bps,
    /// and the token gets the creator's 60 — the slice is carved OUT OF the
    /// leg, so the two together are the same 70 the unreferred market reflects
    /// whole, and treasury's 40 is the same to the wei in both.
    function test_NamedReferrer_PaidOutsideTheHour() public {
        address token = _gold(farHour);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, REFERRER);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(REFERRER), _referralLeg(fee), "partner paid the 10 bps slice");
        assertEq(curve.claimable(token), _creatorLeg(fee), "the holders get the creator's 60");
        assertEq(
            curve.claimable(token) + curve.claimable(REFERRER),
            _creatorLegGross(fee),
            "the two together are the same 70 an unreferred market reflects whole"
        );
        assertEq(before - ALICE.balance, SPEND, "the buyer paid the full 1.30%");
        (, , , , , uint256 protoRes,) = _market(token);
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury: its own 40, with a partner named");
    }

    /// A CREATOR CANNOT NAME THEMSELVES. The retired per-trade referral let a
    /// trader pass their own address and the curve returned the slice to the
    /// creator; §1.6 replaced it with a one-shot partner the creator names, and
    /// `SelfReferral` refuses the degenerate case outright rather than paying it
    /// back through a second code path. Inside the hour the whole 70 is waived
    /// either way, so nobody keeps anything — not the trader as a rebate, not
    /// the holders, not the creator.
    function test_SelfReferralInsideHour_SameSeventyAsAnyone_NothingKept() public {
        address token = _gold(nowHour);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.SelfReferral.selector);
        curve.setLaunchReferral(token, CREATOR);
        // Still unset, so the slice stays folded into the leg the hour waives.
        assertEq(curve.referralWallet(token), address(0), "the refusal left the partner unset");

        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, ALICE);
        uint256 fee = _fee(SPEND);
        assertEq(before - ALICE.balance, SPEND - _hourLeg(fee), "the dodge pays the trader nothing extra");
        assertEq(curve.claimable(ALICE), 0, "a trader cannot referral-rebate themselves");
        assertEq(curve.claimable(token), 0, "nothing for the holders in the hour");
        assertEq(curve.claimable(CREATOR), 0);
    }

    /// And outside the hour the unnamed slice reflects to the holders with the
    /// leg it was carved from — never to the trader who passed their own
    /// address to buy(), and never to the treasury (the fold §1.6 retired).
    function test_SelfReferralOutsideHour_WholeLegToHolders() public {
        address token = _gold(farHour);
        _buy(ALICE, token, SPEND, ALICE);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(token), _creatorLegGross(fee), "60 plus the unnamed 10");
        assertEq(curve.claimable(ALICE), 0);
        (, , , , , uint256 protoRes,) = _market(token);
        assertEq(protoRes, fee - _creatorLegGross(fee) - _lpLeg(fee), "treasury took none of it");
    }

    /// A plain market is untouched by any of this: same fee, same legs, same
    /// quote, no refund — whatever hour it is.
    function test_PlainMarket_UnaffectedByTheHour() public {
        address token = _plain();
        (, uint256 qFee, , uint256 qRefund) = curve.quoteBuy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(qFee, fee);
        assertEq(qRefund, 0);
        uint256 before = ALICE.balance;
        _buy(ALICE, token, SPEND, address(0));
        assertEq(before - ALICE.balance, SPEND);
        // Unreferred, so the creator takes the whole 70 — the control for the
        // Gold cases above, and the same figure FeeSplit.t.sol pins.
        assertEq(curve.claimable(CREATOR), _creatorLegGross(fee), "the creator is paid on a plain market");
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
        uint256 accrued = curve.claimable(token);
        assertEq(accrued, _creatorLegGross(_fee(SPEND)), "the whole leg accrues outside the hour");

        // Move the hour onto now: the very next buy is waived.
        vm.prank(CREATOR);
        t.setGoldHour(nowHour);
        assertEq(uint256(t.goldHourUtc()), uint256(nowHour));
        assertTrue(t.isGoldHour());
        uint256 before = BOB.balance;
        _buy(BOB, token, SPEND, address(0));
        assertEq(before - BOB.balance, SPEND - _hourLeg(_fee(SPEND)));
        assertEq(curve.claimable(token), accrued, "nothing new accrued inside the hour");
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

        uint256 owed = curve.claimable(token);
        assertEq(t.unpulled(), owed, "unpulled() reports what the venue holds");
        t.pull();
        assertEq(curve.claimable(token), 0);
        assertEq(address(token).balance, owed, "the pot received the whole leg");
        assertEq(t.unpulled(), 0);

        uint256 acc = t.accPerShare();
        assertEq(acc, Math.mulDiv(owed, ACC_SCALE, balA + balB), "the index grew by owed / supply");
        uint256 expA = Math.mulDiv(balA, acc, ACC_SCALE);
        uint256 expB = Math.mulDiv(balB, acc, ACC_SCALE);
        assertEq(t.claimable(ALICE), expA, "Alice's share, to the wei");
        assertEq(t.claimable(BOB), expB, "Bob's share, to the wei");
        assertLe(expA + expB, owed, "the index never hands out more than it was given");
        assertEq(t.totalReflected() + t.undistributed(), owed, "distributed plus waiting is everything that came in");
        assertEq(t.accounted(), owed);

        uint256 beforeA = ALICE.balance;
        vm.prank(ALICE);
        uint256 paidA = t.claim();
        assertEq(paidA, expA);
        assertEq(ALICE.balance - beforeA, expA, "Alice was paid exactly her claimable");
        assertEq(t.claimable(ALICE), 0);
        assertEq(t.accounted(), owed - expA, "the ledger debited exactly what left");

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
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        uint256 first = curve.claimable(token);
        t.pull();
        uint256 acc1 = t.accPerShare();
        uint256 aliceAfterFirst = t.claimable(ALICE);
        assertEq(aliceAfterFirst, t.totalReflected(), "the sole holder gets the whole distribution");

        _buy(BOB, token, 1 ether, address(0));
        assertEq(t.claimable(BOB), 0, "Bob earns nothing from before he held");
        assertEq(t.claimable(ALICE), aliceAfterFirst, "Alice's accrual is untouched by Bob's arrival");

        uint256 second = curve.claimable(token);
        assertGt(second, 0);
        t.pull();
        uint256 balA = IERC20(token).balanceOf(ALICE);
        uint256 balB = IERC20(token).balanceOf(BOB);
        (uint256 accPaidB,) = t.holderOf(BOB);
        assertEq(accPaidB, acc1, "the late buyer was stamped at the index the first pot left behind");
        uint256 inc = t.accPerShare() - accPaidB;
        assertEq(t.claimable(BOB), Math.mulDiv(balB, inc, ACC_SCALE), "Bob shares the second pot by balance");
        // Alice keeps the first pot and shares the second: her balance over the
        // index from her own stamp (zero) to now, which is acc1 + inc.
        (uint256 accPaidA, uint256 pendingA) = t.holderOf(ALICE);
        assertEq(accPaidA, 0, "Alice was never re-stamped, so one floor covers both pots");
        assertEq(pendingA, 0, "and nothing was folded into pending on her behalf");
        assertEq(
            t.claimable(ALICE),
            Math.mulDiv(balA, acc1 + inc, ACC_SCALE),
            "Alice keeps the first pot and shares the second"
        );
        // Still at least the two-floor sum, and never more than a wei above it:
        // the floor-composition gap, bounded rather than assumed away.
        assertGe(t.claimable(ALICE), aliceAfterFirst + Math.mulDiv(balA, inc, ACC_SCALE));
        assertLe(t.claimable(ALICE), aliceAfterFirst + Math.mulDiv(balA, inc, ACC_SCALE) + 1);
        assertEq(first + second, t.totalReflected() + t.undistributed());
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
        uint256 half = IERC20(token).balanceOf(ALICE) / 2;

        vm.prank(ALICE);
        IERC20(token).transfer(BOB, half);
        assertEq(t.claimable(ALICE), aliceOwed, "folded at transfer - nothing lost, nothing gained");
        assertEq(t.claimable(BOB), 0, "the receiver starts at the current index");
        assertEq(t.eligibleSupply(), IERC20(token).balanceOf(ALICE) + IERC20(token).balanceOf(BOB));

        _buy(STRANGER, token, 1 ether, address(0));
        uint256 strangerBal = IERC20(token).balanceOf(STRANGER);
        uint256 pot = curve.claimable(token);
        t.pull();
        uint256 inc = Math.mulDiv(pot, ACC_SCALE, t.eligibleSupply());
        assertEq(t.claimable(BOB), Math.mulDiv(half, inc, ACC_SCALE), "Bob earns on the half he now holds");
        assertEq(
            t.claimable(ALICE),
            aliceOwed + Math.mulDiv(IERC20(token).balanceOf(ALICE), inc, ACC_SCALE),
            "Alice earns on the half she kept"
        );
        assertEq(t.claimable(STRANGER), Math.mulDiv(strangerBal, inc, ACC_SCALE));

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
        uint256 pot = curve.claimable(token);
        assertGt(pot, 0, "fixture: the buy and the sell both routed a leg");

        t.pull();
        assertEq(t.accPerShare(), 0, "no index movement with nobody eligible");
        assertEq(t.undistributed(), pot, "the whole pot waits");
        assertEq(t.totalReflected(), 0);

        _buy(BOB, token, 1 ether, address(0));
        assertEq(t.claimable(BOB), 0, "nothing distributed yet - the wait ends on the next income");
        uint256 second = curve.claimable(token);
        t.pull();
        assertEq(t.totalReflected() + t.undistributed(), pot + second, "the waiting pot rode the next distribution");
        assertEq(t.claimable(BOB), t.totalReflected(), "the sole holder takes both");
    }

    /// ETH that bypasses receive() — a forced send — is folded in by sync(),
    /// which anyone may call. Nothing can be stranded in this contract.
    function test_Sync_FoldsForcedEth() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        vm.deal(token, address(token).balance + 1 ether); // the balance moves, receive() never ran
        assertEq(t.accounted(), 0, "the ledger does not yet know");
        vm.prank(STRANGER);
        t.sync();
        assertEq(t.accounted(), 1 ether);
        assertEq(t.totalReflected() + t.undistributed(), 1 ether);
        assertEq(t.claimable(ALICE), t.totalReflected(), "the sole holder is owed all of it");
    }

    /// A plain donation to the holders lands in receive() and is distributed on
    /// arrival.
    function test_Receive_DistributesOnArrival() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        vm.prank(STRANGER);
        (bool ok,) = payable(token).call{value: 0.5 ether}("");
        assertTrue(ok);
        assertEq(t.accounted(), 0.5 ether);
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
        uint256 pot = curve.claimable(token);
        assertEq(t.claimable(ALICE), 0, "nothing distributed yet");
        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        uint256 paid = t.claim();
        assertEq(curve.claimable(token), 0, "claim() pulled the venue");
        assertEq(paid, t.totalReflected());
        assertEq(ALICE.balance - before, paid);
        assertLe(paid, pot);
    }

    /* ── 5. venues ────────────────────────────────────────────────────────── */

    function test_SetPool_LaunchpadOnlyAndOneShot() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));

        vm.prank(STRANGER);
        vm.expectRevert(SigmaGoldToken.NotLaunchpad.selector);
        t.setPool(STRANGER);

        vm.prank(address(curve));
        vm.expectRevert(SigmaGoldToken.ZeroAddress.selector);
        t.setPool(address(0));

        SigmaPool pool = _graduate(token);
        assertEq(t.pool(), address(pool), "the curve introduced the pool at migrate");
        assertTrue(t.isVenue(address(pool)));

        vm.prank(address(curve));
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
        assertEq(t.claimable(address(curve)), 0);
        assertEq(t.claimable(address(pool)), 0);
        assertEq(IERC20(token).balanceOf(address(curve)), 0, "the curve emptied at graduation");
    }

    /// Tokens sent to the pool's address BEFORE migration (it is deployed first
    /// in the authority flow) leave eligibility when the pool is introduced,
    /// and anything they had accrued returns to the pot.
    function test_SetPool_RetiresAPreFundedPool() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        _buy(ALICE, token, 1 ether, address(0));
        t.pull();
        SigmaPool pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        uint256 parked = IERC20(token).balanceOf(ALICE) / 4;
        vm.prank(ALICE);
        IERC20(token).transfer(address(pool), parked);
        assertEq(t.eligibleSupply(), IERC20(token).balanceOf(ALICE) + parked, "an ordinary address until introduced");

        // Give the parked tokens something to have accrued.
        _buy(BOB, token, 1 ether, address(0));
        t.pull();
        uint256 poolAccrued = t.claimable(address(pool));
        assertGt(poolAccrued, 0, "fixture: the parked balance accrued before introduction");

        _buy(BOB, token, 10 ether, address(0));
        curve.graduate(token);
        uint256 undistributedBefore = t.undistributed();
        uint256 totalBefore = t.totalReflected();
        vm.prank(AUTHORITY);
        curve.migrate(token, address(pool));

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

    function test_Migrate_IntroducesBothSides() public {
        address token = _gold(farHour);
        SigmaPool pool = _graduate(token);
        assertEq(pool.goldToken(), token, "the pool knows it is a Gold pool");
        assertEq(pool.creatorLegRecipient(), token, "and the creator leg's recipient is the token");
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
        SigmaPool pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        vm.prank(STRANGER);
        vm.expectRevert(SigmaPool.NotLaunchpad.selector);
        pool.setGoldToken(token);

        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.WrongToken.selector);
        pool.setGoldToken(STRANGER);

        vm.prank(address(curve));
        pool.setGoldToken(token);
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.AlreadySet.selector);
        pool.setGoldToken(token);

        // Pre-seed only: a seeded pool has already fixed its recipient. The
        // token is read BEFORE the prank and the expectRevert — an external
        // call inside the argument list would consume both.
        SigmaPool seededPool = _graduate(_plain());
        address seededToken = seededPool.token();
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.AlreadySeeded.selector);
        seededPool.setGoldToken(seededToken);
    }

    /// OUTSIDE the hour the pool credits the creator leg to the token, which
    /// pulls it; the swap fee is the full 1.30%.
    ///
    /// The swap below passes address(0), so the leg the token receives is the
    /// GROSS 0.70% — the creator's 60 plus the 10 bps slice folded back into it
    /// by `_routeFee`, because there is no team wallet to pay it to. This used
    /// to assert the net 60 and leak the other 10 into house; that was the
    /// defect, not the pin. Derived from the pool's own constants so a constant
    /// change fails here rather than being re-stated.
    function test_Pool_OutsideHour_RoutesLegToToken() public {
        address token = _gold(farHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        SigmaPool pool = _graduate(token);
        t.pull(); // clear what bonding accrued, so the pool's leg is measured alone
        uint256 unpulledBefore = t.unpulled();
        assertEq(unpulledBefore, 0);

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 leg = _poolCreatorLegGross(pool, fee);
        (uint256 qOut, uint256 qFee) = pool.quoteSwapQuoteForToken(SPEND);
        assertEq(qFee, fee, "full fee quoted outside the hour");

        uint256 before = ALICE.balance;
        vm.prank(ALICE);
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, address(0));
        assertEq(out, qOut);
        assertEq(before - ALICE.balance, SPEND, "no refund outside the hour");
        assertEq(pool.claimable(token), leg, "the pool holds the creator leg for the token");
        assertEq(pool.claimable(CREATOR), 0);
        assertEq(t.unpulled(), leg, "unpulled() sees the pool's leg");

        uint256 reflectedBefore = t.totalReflected() + t.undistributed();
        t.pull();
        assertEq(pool.claimable(token), 0);
        assertEq(t.totalReflected() + t.undistributed() - reflectedBefore, leg, "the token pulled the pool's leg in full");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /// INSIDE the hour the pool refunds the creator leg - the creator's 60 and
    /// the referral 10 carved from it - to the buyer in the same call and pays
    /// the seller the leg with the net, to the wei; house and LP are what they
    /// always are; the token is credited nothing.
    function test_Pool_InsideHour_WaivesTheLeg_BothDirections() public {
        address token = _gold(nowHour);
        SigmaGoldToken t = SigmaGoldToken(payable(token));
        SigmaPool pool = _graduate(token);
        assertTrue(t.isGoldHour());
        // The whole bonding phase ran inside the hour, so NOTHING accrued — the
        // graduating buy included. There is nothing to pull, and that is the
        // point.
        assertEq(curve.claimable(token), 0, "a Gold market traded only inside its hour owes its holders nothing");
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
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, address(0));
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
        // The slice house pockets when nobody is named is the trader's in the
        // hour: house takes exactly its own 40, as it does with a named referrer.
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
        uint256 got = pool.swapTokenForQuote(tokensIn, 0, address(0));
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
        pool.swapQuoteForToken{value: SPEND}(0, address(0));
        assertEq(before - ALICE.balance, SPEND - _poolHourLeg(pool, fee));
    }

    /// Inside the hour NOBODY is paid the slice, whatever the swapper passes:
    /// a named address, their own, or nothing (the address(0) arm is the test
    /// above). In all three the buyer gets the same 70 back.
    ///
    /// ⚠️ SINCE D8 THESE ARMS ARE DRIVEN BY THE MARKET, NOT BY THE ARGUMENT,
    /// AND THIS MARKET IS UNDELEGATED — so all three resolve to address(0) and
    /// the three swaps are now three spellings of one path. They are kept
    /// because _takeBackGoldLeg must debit the party the pinned splitter
    /// credited, and a swap that passes a NON-ZERO word is the shape that
    /// underflows and reverts if the resolved referrer ever reaches one of
    /// those two and the raw argument reaches the other. The delegated in-hour
    /// arm — a team wallet that is NOT paid inside the hour either — is
    /// test_Pool_InsideHour_DelegatedPartnerIsNotPaidEither below.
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
        pool.swapQuoteForToken{value: SPEND}(0, REFERRER);
        assertEq(before - ALICE.balance, SPEND - waived, "named: the buyer got the whole 70 back");
        assertEq(pool.claimable(REFERRER), 0, "named: the referrer is not paid in the hour");
        assertEq(pool.claimable(token), 0, "named: nothing for the holders");
        assertEq(pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "named: house takes its own 40");

        // self
        houseBefore = pool.claimable(TREASURY);
        before = BOB.balance;
        vm.prank(BOB);
        pool.swapQuoteForToken{value: SPEND}(0, BOB);
        assertEq(before - BOB.balance, SPEND - waived, "self: the same 70 as anyone else");
        assertEq(pool.claimable(BOB), 0, "self: no rebate");
        assertEq(pool.claimable(token), 0, "self: the folded slice did not stay with the holders");
        assertEq(pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "self: house takes its own 40");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /// A DELEGATED GOLD MARKET, INSIDE THE HOUR — the arm that reverts if the
    /// resolved referrer and the raw argument are ever both in the path.
    ///
    /// The hour waives the WHOLE creator leg, the slice included, so the team
    /// wallet is not paid either and the buyer gets all 70 back. That requires
    /// `_takeBackGoldLeg` to debit the SAME party `_routeFee` credited: here
    /// the splitter credits the team wallet its 10 bps, so the reversal must
    /// debit the team wallet. Hand the raw argument to one and the resolved
    /// address to the other and this swap UNDERFLOWS — `claimable[REFERRER]`
    /// was never credited the slice, and a Solidity 0.8 subtraction reverts —
    /// so every in-hour swap on every delegated Gold market fails. A previous
    /// pass shipped exactly that shape with address(0) and `treasury`.
    ///
    /// Driven with a THIRD address in the swap argument, so neither the
    /// delegated wallet nor the trader is accidentally the value under test.
    function test_Pool_InsideHour_DelegatedPartnerIsNotPaidEither() public {
        address token = _gold(nowHour);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, REFERRER);
        SigmaPool pool = _graduate(token);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour());
        assertEq(pool.launchTeamWallet(), REFERRER, "fixture: the pool sees the delegation");

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 waived = _poolHourLeg(pool, fee);
        uint256 lpCut = (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
        uint256 houseBefore = pool.claimable(TREASURY);
        uint256 before = ALICE.balance;

        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, STRANGER);

        assertEq(before - ALICE.balance, SPEND - waived, "the buyer got the whole 70 back");
        assertEq(pool.claimable(REFERRER), 0, "the team wallet is not paid inside the hour");
        assertEq(pool.claimable(STRANGER), 0, "nor is the address the swapper named");
        assertEq(pool.claimable(token), 0, "and nothing stayed with the holders");
        assertEq(
            pool.claimable(TREASURY) - houseBefore, fee - waived - lpCut, "house takes its own 40"
        );
        assertGe(
            address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent"
        );
    }

    /// OUTSIDE the hour the pool's referral leg is untouched by Gold (D8): the
    /// market's team wallet is paid its 10 bps and the token gets the 60, so
    /// the slice comes out of the holders' reflection and not out of Sigma.
    ///
    /// ⚠️ THE PARTNER IS NAMED THROUGH setLaunchReferral, NOT HANDED TO THE
    /// SWAP — the same correction the curve's three referral tests above
    /// already carry, now true on the pool as well. This test used to pass
    /// REFERRER as the swap's third argument, which is what made it green while
    /// the pool honoured any caller's word: on an UNDELEGATED Gold market a
    /// stranger could point the slice at themselves and take it out of the
    /// holders' leg, every swap. The second swap below is that attempt, and it
    /// changes nothing.
    function test_Pool_OutsideHour_ReferrerPaid() public {
        address token = _gold(farHour);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, REFERRER);
        SigmaPool pool = _graduate(token);
        assertEq(pool.launchTeamWallet(), REFERRER, "the pool reads the market's partner");

        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 slice = (fee * pool.REFERRAL_FEE_BPS()) / pool.SWAP_FEE_BPS();
        uint256 net = (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
        uint256 tokenBefore = pool.claimable(token);
        vm.prank(ALICE);
        pool.swapQuoteForToken{value: SPEND}(0, REFERRER);
        assertEq(pool.claimable(REFERRER), slice);
        assertEq(pool.claimable(token) - tokenBefore, net);

        // And the word a swapper passes is not read, in either direction: BOB
        // naming himself takes nothing from the partner the creator chose.
        uint256 partnerBefore = pool.claimable(REFERRER);
        tokenBefore = pool.claimable(token);
        vm.prank(BOB);
        pool.swapQuoteForToken{value: SPEND}(0, BOB);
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
        pool.swapQuoteForToken{value: SPEND}(0, address(0));

        uint256 onCurve = curve.claimable(token);
        uint256 onPool = pool.claimable(token);
        assertGt(onCurve, 0, "fixture: bonding accrued");
        assertGt(onPool, 0, "fixture: the AMM accrued");
        assertEq(t.unpulled(), onCurve + onPool);

        vm.prank(ALICE);
        t.claim();
        assertEq(curve.claimable(token), 0, "the curve was swept");
        assertEq(pool.claimable(token), 0, "and so was the pool");
        assertEq(t.unpulled(), 0);
        assertEq(t.totalReflected() + t.undistributed(), onCurve + onPool);
    }

    /* ── 7. the constants did not move ────────────────────────────────────── */

    function test_FeeConstantsUntouched() public view {
        assertEq(uint256(curve.TRADE_FEE_BPS()), 130);
        assertEq(uint256(curve.CREATOR_FEE_BPS()), 60);
        assertEq(uint256(curve.LP_FEE_BPS()), 20);
        assertEq(uint256(curve.REFERRAL_FEE_BPS()), 10);
        assertEq(uint256(curve.TREASURY_FEE_BPS()), 40);
    }

    /* ── 8. gas ───────────────────────────────────────────────────────────── */

    /// Not an assertion of a number — gas moves with the compiler — but the two
    /// figures are logged side by side so the cost of the Gold path is a fact
    /// in the test output rather than a guess. Run with -vv to see them.
    function test_Gas_CreateGoldVsPlain() public {
        vm.prank(CREATOR);
        uint256 g0 = gasleft();
        curve.createLaunch("P", "P", 0, 0, 0);
        uint256 plain = g0 - gasleft();

        vm.prank(CREATOR);
        g0 = gasleft();
        curve.createGoldLaunch("G", "G", 0, farHour);
        uint256 gold = g0 - gasleft();

        emit log_named_uint("createLaunch gas", plain);
        emit log_named_uint("createGoldLaunch gas", gold);
        assertGt(gold, 0);
        assertGt(plain, 0);
    }
}
