// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// CASHBACK IS A BINARY FORK, LOCKED AT CREATION (founder, 2026-10-11): the
/// creator either keeps their leg or redirects it to traders. On a Cashback
/// market the creator's leg — the 70 (60 + the 10 bps referral slice), or the
/// 60 beside a named partner's 10 (§1.6: the slice is taken first, the rest
/// follows the kind's rule) — is credited to the trader who paid it,
/// pull-claimable. Sigma's 40 and the LP's 20 are a plain market's to the wei,
/// the 130 total never moves, and the creator is paid nothing as creator.
/// This file's job is to prove exactly that, on the curve and on the pool,
/// with and without a partner, and that the pool's staging slot
/// (`creatorLegRecipient == address(pool)`) can never be claimed by anyone.
///
/// EVERY leg is derived from the contracts' own constants, three separate
/// floors, Sigma as the remainder — never a typed 70 or a fee*70/130. The one
/// exception is test_FeeConstantsUntouched_SecondAnchor, a second anchor
/// beside FeeSplit.t.sol:test_assert_four_term, and it says so. There is NO
/// Cashback rate constant: the rebate is the resolved creator leg itself.
///
/// ⚠️ vm.getBlockTimestamp(), NEVER block.timestamp, in a test that warps —
///    via_ir hoists block.timestamp (TradingStartsAt.t.sol).
/// ⚠️ LIVES OUTSIDE contracts/evm ON PURPOSE — see FeeSplit.t.sol.
/// ⚠️ SigmaPool._routeFee's body is pinned statement by statement by
///    scripts/evm/harness-fee-split.mjs. The redirect runs AFTER it, as a move
///    between two keys of one total; test_Pool_TotalClaimableUnchangedByTheRebate
///    is the live form of that pin.
contract SigmaCashbackTest is Test {
    SigmaBondingCurve internal curve;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant OTHER_CREATOR = address(0xDECAF);
    address internal constant PARTNER = address(0xBEEF);
    address internal constant TRADER = address(0x7AADE);
    address internal constant STRANGER = address(0x57);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    /// 1e18 * 130 / 10_000 = 130e14: the fee divides by 130 exactly, no dust.
    uint256 internal constant SPEND = 1 ether;
    /// (1e18 + 100) * 130 / 10_000 = 130e14 + 1: a fee that is 1 mod 13, so
    /// EVERY leg's floor leaves dust. (+1000 wei gives a fee that is 13 mod 130
    /// — not divisible by the rate, yet every leg constant shares the factor 10
    /// with 130, so each floor was exact and the "dust" test proved nothing.)
    uint256 internal constant DUSTY_SPEND = 1 ether + 100 wei;
    uint256 internal constant SEED_QUOTE = 10 ether;
    uint256 internal constant SEED_TOKENS = 1_000_000 ether;

    // Declared locally for vm.expectEmit — overloads resolve by arity.
    event CashbackAccrued(address indexed token, address indexed trader, uint256 amount);
    event CashbackAccrued(address indexed trader, uint256 amount);
    event CashbackLaunched(address indexed token, address indexed creator);
    event MarketCreated(
        address indexed token,
        address indexed creator,
        uint256 virtualQuote,
        uint256 virtualToken,
        address bigRed
    );

    function setUp() public {
        curve = new SigmaBondingCurve(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: the seed is the raise plus the LP leg, nothing else
            false, // snipeTaxToLp_
            address(0), // bigRedFactory_: Cashback has no vault path
            address(0) // poolFactory_: pools are deployed by hand, migrated by the authority
        );
        vm.deal(CREATOR, 100 ether);
        vm.deal(OTHER_CREATOR, 100 ether);
        vm.deal(TRADER, 100 ether);
        vm.deal(STRANGER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    function _plain(address creator) internal returns (address token) {
        vm.prank(creator);
        token = curve.createLaunch("Plain", "PLN", 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10); // past SNIPE_TAX_WINDOW
    }

    function _cashback(address creator) internal returns (address token) {
        vm.prank(creator);
        token = curve.createCashbackLaunch("Cash", "CASH", 0);
        vm.warp(vm.getBlockTimestamp() + 10);
        assertTrue(curve.isCashback(token), "fixture: the market is Cashback");
    }

    function _refer(address token, address creator) internal {
        vm.prank(creator);
        curve.setLaunchReferral(token, PARTNER);
    }

    function _buy(address who, address token, uint256 amount) internal {
        vm.prank(who);
        curve.buy{value: amount}(token, 0, address(0)); // third arg retired, ignored
    }

    /// Half, not all: sell() clamps a sole holder's 100% to realQuoteReserves
    /// and quoteSell does not, so the comparison would be off by a wei.
    function _sellHalf(address who, address token) internal returns (uint256 feeCharged) {
        uint256 half = IERC20(token).balanceOf(who) / 2;
        (, feeCharged) = curve.quoteSell(token, half);
        vm.prank(who);
        IERC20(token).approve(address(curve), half);
        vm.prank(who);
        curve.sell(token, half, 0, address(0));
    }

    /// graduate() ZEROES protocolFeeReserve as it releases it, so a test that
    /// wants the held figure reads it between the raise and this call. The
    /// authority flow, so _migrateInto's `setCashback()` is exercised, not stubbed.
    function _migrateRaised(address token) internal returns (SigmaPool pool) {
        curve.graduate(token);
        pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        vm.prank(AUTHORITY);
        curve.migrate(token, address(pool));
        vm.roll(block.number + 1);
    }

    /// A stub-seeded pool, no graduation: the splitter is the subject.
    function _seededPool(bool cashback) internal returns (SigmaPool pool, SigmaLaunchToken t) {
        t = new SigmaLaunchToken("Pool", "POOL", SEED_TOKENS, CREATOR);
        pool = new SigmaPool(address(curve), address(t), CREATOR, TREASURY);
        t.transfer(address(pool), SEED_TOKENS);
        vm.deal(address(pool), SEED_QUOTE);
        if (cashback) {
            vm.prank(address(curve));
            pool.setCashback();
        }
        vm.prank(address(curve));
        pool.seed(SEED_QUOTE, SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
    }

    function _poolBuy(SigmaPool pool, address who, uint256 amount) internal returns (uint256 fee) {
        fee = (amount * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        vm.deal(who, amount);
        vm.prank(who);
        pool.swapQuoteForToken{value: amount}(0, address(0));
    }

    function _poolSellAll(SigmaPool pool, address token, address who)
        internal
        returns (uint256 fee, uint256 out)
    {
        uint256 bal = IERC20(token).balanceOf(who);
        (, fee) = pool.quoteSwapTokenForQuote(bal);
        vm.prank(who);
        IERC20(token).approve(address(pool), bal);
        vm.prank(who);
        out = pool.swapTokenForQuote(bal, 0, address(0));
    }

    /* ── the legs, from the contracts' own constants, three separate floors ── */

    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * curve.TRADE_FEE_BPS()) / curve.BPS_DENOMINATOR();
    }
    function _creatorNet(uint256 fee) internal view returns (uint256) {
        return (fee * curve.CREATOR_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }
    function _slice(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }
    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * curve.LP_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }
    /// The creator LEG as an unreferred market pays it: the 60 plus the folded 10.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return _creatorNet(fee) + _slice(fee);
    }
    /// Sigma's leg as the REMAINDER _routeFee books — the same on every kind.
    function _sigmaRemainder(uint256 fee) internal view returns (uint256) {
        return fee - _creatorNet(fee) - _lp(fee) - _slice(fee);
    }
    function _poolCreatorNet(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }
    function _poolSlice(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.REFERRAL_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }
    function _poolWholeLeg(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return _poolCreatorNet(pool, fee) + _poolSlice(pool, fee);
    }
    function _poolHouse(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return fee - _poolCreatorNet(pool, fee) - (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS()
            - _poolSlice(pool, fee);
    }
    /// Slots 7 / 8 / 4 of the 18-element markets() tuple — exact arity on purpose.
    function _reserves(address token)
        internal
        view
        returns (uint256 lpRes, uint256 protoRes, uint256 realQuote)
    {
        (,,,, realQuote,,, lpRes, protoRes,,,,,,,,,) = curve.markets(token);
    }

    /* ── 1. the curve ─────────────────────────────────────────────────────── */

    function test_Buy_TraderIsCreditedTheWholeCreatorLeg_CreatorNothing_SigmaAndLpUntouched() public {
        address token = _cashback(CREATOR);
        _buy(TRADER, token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(TRADER), _wholeLeg(fee), "trader: the creator's WHOLE 70, pull-claimable");
        assertEq(curve.claimable(CREATOR), 0, "creator: nothing - the fork redirected the leg");
        assertEq(curve.claimable(PARTNER), 0, "no partner, no slice");
        (uint256 lpRes, uint256 protoRes, uint256 realQuote) = _reserves(token);
        assertEq(lpRes, _lp(fee), "lp: 20, untouched");
        assertEq(protoRes, _sigmaRemainder(fee), "Sigma: its whole 40, untouched");
        assertEq(realQuote, SPEND - fee, "tuple alignment: the curve received the post-fee amount");
        assertEq(curve.claimable(TRADER) + lpRes + protoRes, fee, "the legs reconstitute the fee - nothing on top, nothing lost");
        assertEq(curve.claimable(TREASURY), 0, "treasury still held to graduation");
    }

    function test_Buy_WithPartner_PartnerTenLive_TraderSixty_CreatorNothing() public {
        address token = _cashback(CREATOR);
        _refer(token, CREATOR);
        _buy(TRADER, token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(PARTNER), _slice(fee), "partner: the 10 bps slice, taken first (section 1.6)");
        assertEq(curve.claimable(TRADER), _creatorNet(fee), "trader: the remaining 60");
        assertEq(curve.claimable(CREATOR), 0, "creator: nothing");
        (uint256 lpRes, uint256 protoRes,) = _reserves(token);
        assertEq(protoRes, _sigmaRemainder(fee), "Sigma: unchanged by the partner and by the kind");
        assertEq(curve.claimable(PARTNER) + curve.claimable(TRADER) + lpRes + protoRes, fee, "conserved");
    }

    function test_Sell_SameRule() public {
        address token = _cashback(CREATOR);
        _buy(TRADER, token, SPEND);
        uint256 traderBefore = curve.claimable(TRADER);
        (, uint256 protoBefore,) = _reserves(token);
        uint256 sellFee = _sellHalf(TRADER, token);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");
        assertEq(curve.claimable(TRADER) - traderBefore, _wholeLeg(sellFee), "sell: the creator leg of the sell, to the seller");
        assertEq(curve.claimable(CREATOR), 0, "sell: creator still nothing");
        (, uint256 protoAfter,) = _reserves(token);
        assertEq(protoAfter - protoBefore, _sigmaRemainder(sellFee), "sell: Sigma's 40 untouched");
    }

    function test_Curve_EmitsCashbackAccrued_ForTheTraderOnly() public {
        address token = _cashback(CREATOR);
        uint256 fee = _fee(SPEND);
        vm.expectEmit(true, true, false, true, address(curve));
        emit CashbackAccrued(token, TRADER, _wholeLeg(fee));
        _buy(TRADER, token, SPEND);
    }

    function test_Curve_Sell_EmitsCashbackAccrued_ForTheSeller() public {
        address token = _cashback(CREATOR);
        _buy(TRADER, token, SPEND);
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        (, uint256 sellFee) = curve.quoteSell(token, half);
        vm.prank(TRADER);
        IERC20(token).approve(address(curve), half);
        vm.expectEmit(true, true, false, true, address(curve));
        emit CashbackAccrued(token, TRADER, _wholeLeg(sellFee));
        vm.prank(TRADER);
        curve.sell(token, half, 0, address(0));
    }

    function test_CreateCashbackLaunch_EmitsKind_AndHasNoVault() public {
        vm.prank(CREATOR);
        // The indexer's one source of truth for a new market, then the kind.
        vm.expectEmit(false, true, false, false, address(curve));
        emit MarketCreated(address(0), CREATOR, 0, 0, address(0));
        vm.expectEmit(false, true, false, false, address(curve));
        emit CashbackLaunched(address(0), CREATOR);
        address token = curve.createCashbackLaunch("Cash", "CASH", 0);
        assertTrue(curve.isCashback(token), "kind recorded");
        assertFalse(curve.isGold(token), "not Gold");
        (,,,,,,,,,,, address bigRed,,,,,,) = curve.markets(token);
        assertEq(bigRed, address(0), "no vault - the creator leg has exactly one destination, the trader");
    }

    /// Four live markets, {plain, cashback} x {no partner, partner}, two
    /// creators so the legs are separable. Compared as live balances, never
    /// arithmetic: whatever the plain creator receives, the Cashback trader
    /// receives to the wei; the partner, the LP and Sigma are identical.
    function test_CreatorLegMovesWholesale_PartnerLpAndSigmaIdentical_PlainVsCashback() public {
        for (uint256 arm = 0; arm < 2; arm++) {
            setUp(); // a fresh curve per arm, so the ledgers do not collide
            bool partnered = arm == 1;
            address plain = _plain(CREATOR);
            address cash = _cashback(OTHER_CREATOR);
            if (partnered) {
                _refer(plain, CREATOR);
                _refer(cash, OTHER_CREATOR);
            }
            uint256 fee = _fee(SPEND);

            _buy(TRADER, plain, SPEND);
            uint256 partnerPlain = curve.claimable(PARTNER);
            _buy(TRADER, cash, SPEND);
            uint256 partnerCash = curve.claimable(PARTNER) - partnerPlain;

            assertEq(curve.claimable(TRADER), curve.claimable(CREATOR), partnered ? "partnered: the plain creator's leg is the Cashback trader's" : "bare: the plain creator's leg is the Cashback trader's");
            assertEq(curve.claimable(OTHER_CREATOR), 0, "the Cashback creator is paid nothing");
            assertEq(partnerCash, partnerPlain, "partner slice identical");
            if (partnered) {
                assertEq(curve.claimable(CREATOR), _creatorNet(fee), "partnered: 60 to the plain creator / Cashback trader");
                assertEq(partnerPlain, _slice(fee), "partnered: the 10 to the partner");
            } else {
                assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "bare: all 70");
                assertEq(partnerPlain, 0, "bare: nobody is paid a slice");
            }
            (uint256 lpP, uint256 protoP,) = _reserves(plain);
            (uint256 lpC, uint256 protoC,) = _reserves(cash);
            assertEq(lpC, lpP, "LP leg identical");
            assertEq(protoC, protoP, "Sigma's leg identical - the kind never touches it");
        }
    }

    function test_Dust_TraderGetsTheCreatorFloors_SigmaKeepsTheDust() public {
        address token = _cashback(CREATOR);
        uint256 fee = _fee(DUSTY_SPEND);
        assertTrue(fee % curve.TRADE_FEE_BPS() != 0, "fixture: the fee must NOT divide by the rate");
        assertGt(_sigmaRemainder(fee) * curve.TRADE_FEE_BPS(), fee * curve.TREASURY_FEE_BPS(), "fixture: the floors actually left dust in Sigma's remainder");
        _buy(TRADER, token, DUSTY_SPEND);
        (uint256 lpRes, uint256 protoRes,) = _reserves(token);
        // The trader receives exactly the creator leg's two floors, as the
        // creator would have; the floors' dust is Sigma's remainder, as always.
        assertEq(curve.claimable(TRADER), _wholeLeg(fee), "trader: 60-floor + 10-floor");
        assertEq(lpRes, _lp(fee), "lp floored on its own");
        assertEq(protoRes, _sigmaRemainder(fee), "Sigma takes the remainder, dust included");
        assertEq(curve.claimable(TRADER) + lpRes + protoRes, fee, "conserved");
    }

    function testFuzz_RebateIsExactlyTheCreatorLeg_SigmaAndLpUntouched(uint256 amount) public {
        amount = bound(amount, 1e15, 4 ether); // non-zero legs; below graduationQuote (INIT_VQ*85/30)
        address token = _cashback(CREATOR);
        _buy(TRADER, token, amount);
        uint256 fee = _fee(amount);
        (uint256 lpRes, uint256 protoRes,) = _reserves(token);
        assertEq(curve.claimable(TRADER), _wholeLeg(fee), "trader == the creator leg on every amount");
        assertEq(curve.claimable(CREATOR), 0, "creator == 0 on every amount");
        assertEq(protoRes, _sigmaRemainder(fee), "Sigma untouched on every amount");
        assertEq(lpRes, _lp(fee), "LP untouched on every amount");
        assertEq(curve.claimable(TRADER) + lpRes + protoRes, fee, "conserved");
    }

    function test_FeeConstantsUntouched_SecondAnchor() public {
        // A second absolute anchor beside FeeSplit.t.sol:test_assert_four_term,
        // on purpose: Cashback must not have moved the schedule by a basis point,
        // and it adds no rate of its own - the rebate IS the creator leg.
        assertEq(uint256(curve.CREATOR_FEE_BPS()), 60, "curve creator");
        assertEq(uint256(curve.LP_FEE_BPS()), 20, "curve lp");
        assertEq(uint256(curve.REFERRAL_FEE_BPS()), 10, "curve referral slice");
        assertEq(uint256(curve.TREASURY_FEE_BPS()), 40, "curve treasury");
        assertEq(uint256(curve.TRADE_FEE_BPS()), 130, "curve total - no tax on top");
        SigmaPool pool = new SigmaPool(address(curve), address(0xDEAD), CREATOR, TREASURY);
        assertEq(uint256(pool.CREATOR_FEE_BPS()), 60, "pool creator");
        assertEq(uint256(pool.LP_FEE_BPS()), 20, "pool lp");
        assertEq(uint256(pool.REFERRAL_FEE_BPS()), 10, "pool referral slice");
        assertEq(uint256(pool.HOUSE_FEE_BPS()), 40, "pool house");
        assertEq(uint256(pool.SWAP_FEE_BPS()), 130, "pool total");
    }

    function test_PlainMarket_NoRebate_CreatorPaid() public {
        address token = _plain(CREATOR);
        _buy(TRADER, token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(TRADER), 0, "a plain market rebates nothing");
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "and pays its creator the leg");
        (, uint256 protoRes,) = _reserves(token);
        assertEq(protoRes, _sigmaRemainder(fee), "and Sigma keeps its 40");
    }

    function test_LaunchAndBuyCashback_CreatorIsCreditedAsTheTrader_NotAsCreator() public {
        uint256 fee = _fee(SPEND); // the creator's own buy is snipe-tax exempt: the fee is on the full send
        vm.expectEmit(false, true, false, true, address(curve));
        emit CashbackAccrued(address(0), CREATOR, _wholeLeg(fee));
        vm.prank(CREATOR);
        address token = curve.launchAndBuyCashback{value: SPEND}("Cash", "CASH", 0, 0);
        assertTrue(curve.isCashback(token), "kind recorded");
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "creator: the leg, earned as the trader of the first buy");
        (uint256 lpRes, uint256 protoRes,) = _reserves(token);
        assertEq(lpRes, _lp(fee), "lp: 20");
        assertEq(protoRes, _sigmaRemainder(fee), "Sigma: 40");
    }

    function test_Claim_PullNotPush_AndTheCreatorHasNothingToPull() public {
        RevertingReceiver bad = new RevertingReceiver();
        vm.deal(address(bad), SPEND);
        address token = _cashback(CREATOR);
        bad.buy(curve, token, SPEND); // the trade never pushes the rebate - it succeeds
        assertEq(curve.claimable(address(bad)), _wholeLeg(_fee(SPEND)), "the leg is staged for the trader, not sent");
        vm.expectRevert(SigmaBondingCurve.TransferFailed.selector);
        bad.pull(curve); // only its OWN claim bricks
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.NothingToClaim.selector);
        curve.claim(); // the creator of a Cashback market is paid nothing as creator
    }

    /* ── 2. graduation carries the kind ───────────────────────────────────── */

    function test_Migrate_PoolIsCashback_RecipientIsTheStagingSlot_SwapsRedirect() public {
        address token = _cashback(CREATOR);
        _buy(STRANGER, token, SPEND);
        _buy(TRADER, token, 10 ether); // the graduating buy, clamped to the remaining supply
        (, uint256 protoHeld,) = _reserves(token);
        uint256 treasuryBefore = curve.claimable(TREASURY);
        SigmaPool pool = _migrateRaised(token);
        (, uint256 protoAfter,) = _reserves(token);
        assertEq(protoAfter, 0, "graduate() moved the held leg rather than duplicating it");
        assertEq(curve.claimable(TREASURY) - treasuryBefore, protoHeld, "graduate() released Sigma's whole held leg - untouched by the kind");
        assertEq(curve.claimable(CREATOR), 0, "the creator was never credited on the curve");

        assertTrue(pool.cashback(), "_migrateInto told the pool its kind before seed()");
        assertTrue(pool.seeded(), "and seeded it");
        assertEq(pool.creatorLegRecipient(), address(pool), "the creator leg is staged under the pool itself - a slot nobody can claim");
        assertEq(pool.goldToken(), address(0), "and it is not Gold");

        uint256 fee = _poolBuy(pool, STRANGER, SPEND);
        assertEq(fee % pool.SWAP_FEE_BPS(), 0, "fixture: the fee divides by the rate exactly");
        uint256 unit = fee / pool.SWAP_FEE_BPS();
        assertEq(pool.claimable(STRANGER), unit * (uint256(pool.CREATOR_FEE_BPS()) + pool.REFERRAL_FEE_BPS()), "post-graduation buy: the whole 70 to the trader");
        assertEq(pool.claimable(CREATOR), 0, "post-graduation buy: creator nothing");
        assertEq(pool.claimable(address(pool)), 0, "the staging slot is emptied inside the same swap");
        assertEq(pool.claimable(TREASURY), unit * pool.HOUSE_FEE_BPS(), "post-graduation buy: Sigma's 40, untouched");
    }

    function test_Migrate_WithPartner_PartnerTenLive_TraderSixty_OnThePool() public {
        address token = _cashback(CREATOR);
        _refer(token, CREATOR);
        _buy(TRADER, token, 10 ether);
        SigmaPool pool = _migrateRaised(token);
        assertEq(pool.launchTeamWallet(), PARTNER, "the partner survived graduation");
        uint256 partnerBefore = pool.claimable(PARTNER);
        uint256 fee = _poolBuy(pool, STRANGER, SPEND);
        uint256 unit = fee / pool.SWAP_FEE_BPS();
        assertEq(pool.claimable(PARTNER) - partnerBefore, unit * pool.REFERRAL_FEE_BPS(), "partner: the 10, live");
        assertEq(pool.claimable(STRANGER), unit * pool.CREATOR_FEE_BPS(), "trader: the remaining 60");
        assertEq(pool.claimable(CREATOR), 0, "creator: nothing");
        assertEq(pool.claimable(TREASURY), unit * pool.HOUSE_FEE_BPS(), "Sigma: 40");
    }

    /* ── 3. the pool ──────────────────────────────────────────────────────── */

    function test_Pool_Swap_RedirectsTheCreatorLegToTheTrader_BothDirections_SplitterBodyUntouched() public {
        (SigmaPool pool, SigmaLaunchToken t) = _seededPool(true);
        assertEq(pool.creatorLegRecipient(), address(pool), "fixture: staging slot installed by seed()");
        uint256 fee = _poolBuy(pool, TRADER, SPEND);
        assertEq(fee % pool.SWAP_FEE_BPS(), 0, "fixture: the fee divides by the rate exactly");
        uint256 unit = fee / pool.SWAP_FEE_BPS();
        assertEq(pool.claimable(TRADER), unit * (uint256(pool.CREATOR_FEE_BPS()) + pool.REFERRAL_FEE_BPS()), "buy: trader gets the whole 70");
        assertEq(pool.claimable(CREATOR), 0, "buy: creator nothing");
        assertEq(pool.claimable(address(pool)), 0, "buy: the staging slot is empty after the swap");
        assertEq(pool.claimable(TREASURY), unit * pool.HOUSE_FEE_BPS(), "buy: Sigma's 40, untouched");
        assertEq(pool.claimable(TRADER) + pool.claimable(TREASURY), pool.totalClaimable(), "buy: the keys sum to the one total");

        uint256 traderBefore = pool.claimable(TRADER);
        uint256 houseBefore = pool.claimable(TREASURY);
        (uint256 sellFee,) = _poolSellAll(pool, address(t), TRADER);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");
        assertEq(pool.claimable(TRADER) - traderBefore, _poolWholeLeg(pool, sellFee), "sell: same rule, two floors");
        assertEq(pool.claimable(CREATOR), 0, "sell: creator still nothing");
        assertEq(pool.claimable(address(pool)), 0, "sell: staging slot empty");
        assertEq(pool.claimable(TREASURY) - houseBefore, _poolHouse(pool, sellFee), "sell: Sigma's remainder, untouched");
    }

    function test_Pool_EmitsCashbackAccrued_ForTheTrader() public {
        (SigmaPool pool,) = _seededPool(true);
        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        uint256 expected = _poolWholeLeg(pool, fee); // resolved BEFORE the prank: a view call would consume it
        vm.deal(TRADER, SPEND);
        vm.expectEmit(true, false, false, true, address(pool));
        emit CashbackAccrued(TRADER, expected);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0));
    }

    function test_Pool_TotalClaimableUnchangedByTheRebate() public {
        (SigmaPool plain, SigmaLaunchToken tp) = _seededPool(false);
        (SigmaPool cash, SigmaLaunchToken tc) = _seededPool(true);
        _poolBuy(plain, TRADER, SPEND);
        _poolBuy(cash, TRADER, SPEND);
        assertEq(cash.totalClaimable(), plain.totalClaimable(), "buy: a move between two keys of ONE total");
        assertEq(cash.reserveQuote(), plain.reserveQuote(), "buy: the LP leg and the reserve are untouched");
        assertEq(cash.claimable(TREASURY), plain.claimable(TREASURY), "buy: Sigma is untouched");
        assertEq(cash.claimable(TRADER), plain.claimable(CREATOR), "buy: the plain creator's leg is the Cashback trader's");
        assertEq(cash.claimable(CREATOR), 0, "buy: the Cashback creator has nothing");
        _poolSellAll(plain, address(tp), TRADER);
        _poolSellAll(cash, address(tc), TRADER);
        assertEq(cash.totalClaimable(), plain.totalClaimable(), "sell: still one total");
        assertEq(cash.claimable(TREASURY), plain.claimable(TREASURY), "sell: Sigma still untouched");
        assertEq(cash.claimable(TRADER), plain.claimable(CREATOR), "sell: still the creator's leg, moved wholesale");
        assertEq(cash.claimable(TRADER) + cash.claimable(TREASURY), cash.totalClaimable(), "and the keys sum to it");
    }

    function test_Pool_SkimSolvencyHolds() public {
        (SigmaPool pool, SigmaLaunchToken t) = _seededPool(true);
        _poolBuy(pool, TRADER, SPEND);
        _poolSellAll(pool, address(t), TRADER);
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "solvent");
        vm.expectRevert(SigmaPool.NothingToClaim.selector);
        pool.skim(); // the redirect created no phantom surplus
        vm.prank(TRADER);
        pool.claim();
        vm.prank(TREASURY);
        pool.claim();
        assertEq(pool.totalClaimable(), 0, "every ledger pulled - nothing is stranded under the staging slot");
        assertGe(address(pool).balance, pool.reserveQuote(), "still solvent after every pull");
    }

    function testFuzz_Pool_TraderGetsTheCreatorLeg_SigmaUntouched_OneTotal(uint256 amount) public {
        amount = bound(amount, 1e15, 5 ether);
        (SigmaPool pool,) = _seededPool(true);
        uint256 fee = _poolBuy(pool, TRADER, amount);
        assertEq(pool.claimable(TRADER), _poolWholeLeg(pool, fee), "trader == the creator leg, two floors");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, fee), "Sigma == its remainder");
        assertEq(pool.claimable(CREATOR), 0, "creator == 0");
        assertEq(pool.claimable(address(pool)), 0, "staging slot == 0");
        assertEq(pool.claimable(TRADER) + pool.claimable(TREASURY), pool.totalClaimable(), "one total");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "solvent");
    }

    /// A wash can never be free. On a Cashback pool the creator leg comes back
    /// to the trader, so what LEAVES the pool on a round trip is Sigma's 40 on
    /// both legs; the LP's 20 stays in reserveQuote and a sole trader selling
    /// straight back recovers x/(Q+x) of the buy's LP leg through the better
    /// price. So the floor is Sigma's two legs, read off the ledger.
    function test_WashCycle_NetCostAtLeastSigmasTwoLegs() public {
        (SigmaPool pool, SigmaLaunchToken t) = _seededPool(true);
        uint256 buyFee = _poolBuy(pool, TRADER, SPEND);
        (uint256 sellFee, uint256 out) = _poolSellAll(pool, address(t), TRADER);
        uint256 rebates = pool.claimable(TRADER);
        assertLt(out + rebates, SPEND, "the trader got back less than they put in");
        uint256 netCost = SPEND - out - rebates;
        assertGe(netCost, pool.claimable(TREASURY), "net cost >= Sigma's two legs, which left the pool");
        assertGe(netCost, ((buyFee + sellFee) * pool.HOUSE_FEE_BPS()) / pool.SWAP_FEE_BPS(), "and >= 40 bps of both fees");
        assertEq(rebates, _poolWholeLeg(pool, buyFee) + _poolWholeLeg(pool, sellFee), "the rebate is exactly the two creator legs, not a round-trip bonus");
    }

    function test_Pool_KindConflict_BothDirections() public {
        SigmaLaunchToken t = new SigmaLaunchToken("K", "K", SEED_TOKENS, CREATOR);
        SigmaPool a = new SigmaPool(address(curve), address(t), CREATOR, TREASURY);
        vm.prank(address(curve));
        a.setCashback();
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.KindConflict.selector);
        a.setGoldToken(address(t));
        SigmaPool b = new SigmaPool(address(curve), address(t), CREATOR, TREASURY);
        vm.prank(address(curve));
        b.setGoldToken(address(t));
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.KindConflict.selector);
        b.setCashback();
    }

    function test_Pool_SetCashback_Guards_AndTheSentinel() public {
        SigmaLaunchToken t = new SigmaLaunchToken("G", "G", SEED_TOKENS, CREATOR);
        SigmaPool pool = new SigmaPool(address(curve), address(t), CREATOR, TREASURY);
        vm.expectRevert(SigmaPool.NotLaunchpad.selector);
        pool.setCashback();
        assertFalse(pool.cashback(), "a stranger set nothing");
        vm.prank(address(curve));
        pool.setCashback();
        assertTrue(pool.cashback(), "the launchpad did");
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.AlreadySet.selector);
        pool.setCashback();
        (SigmaPool seeded,) = _seededPool(false);
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.AlreadySeeded.selector);
        seeded.setCashback();
        assertFalse(seeded.cashback(), "a seeded pool cannot change kind");
        assertEq(seeded.creatorLegRecipient(), CREATOR, "a plain pool's recipient is the creator");
        (SigmaPool cash,) = _seededPool(true);
        assertEq(cash.creatorLegRecipient(), address(cash), "a Cashback pool's recipient is the staging slot");
    }

    function test_Pool_SetTreasury_RefusesTheStagingSlot() public {
        (SigmaPool pool,) = _seededPool(true);
        vm.prank(address(curve));
        vm.expectRevert(SigmaPool.ZeroAmount.selector);
        pool.setTreasury(address(pool)); // Sigma's leg would be handed to traders through the slot
        vm.prank(address(curve));
        pool.setTreasury(STRANGER); // an ordinary rotation still works
        assertEq(pool.treasury(), STRANGER, "rotated");
    }

    function test_Pool_SetTreasury_MidLife_RedirectUnaffected_NewTreasuryGetsHouse() public {
        (SigmaPool pool,) = _seededPool(true);
        uint256 fee1 = _poolBuy(pool, TRADER, SPEND);
        vm.prank(address(curve));
        pool.setTreasury(STRANGER);
        uint256 fee2 = _poolBuy(pool, TRADER, SPEND);
        assertEq(pool.claimable(TRADER), _poolWholeLeg(pool, fee1) + _poolWholeLeg(pool, fee2), "the redirect is the creator leg both times, whoever Sigma is");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, fee1), "the old treasury keeps what it was credited before the rotation");
        assertEq(pool.claimable(STRANGER), _poolHouse(pool, fee2), "the new treasury is credited the house leg after it");
        assertEq(pool.claimable(CREATOR), 0, "creator still nothing");
        assertEq(pool.claimable(address(pool)), 0, "staging slot still empty");
    }

    function test_Pool_Skim_RealSurplusGoesToSigma_NeverThroughTheSlot() public {
        (SigmaPool pool,) = _seededPool(true);
        _poolBuy(pool, TRADER, SPEND);
        uint256 houseBefore = pool.claimable(TREASURY);
        uint256 totalBefore = pool.totalClaimable();
        vm.deal(address(pool), address(pool).balance + 1 wei); // a donation nobody is owed
        pool.skim();
        assertEq(pool.claimable(TREASURY) - houseBefore, 1 wei, "the surplus is Sigma's, exactly");
        assertEq(pool.totalClaimable() - totalBefore, 1 wei, "and counted once");
        assertEq(pool.claimable(address(pool)), 0, "the staging slot never holds a wei between swaps");
    }

    function test_Pool_PlainPool_NoRebate_CreatorPaid() public {
        (SigmaPool pool,) = _seededPool(false);
        uint256 fee = _poolBuy(pool, TRADER, SPEND);
        assertEq(pool.claimable(TRADER), 0, "a plain pool rebates nothing");
        assertEq(pool.claimable(CREATOR), _poolWholeLeg(pool, fee), "and pays its creator the leg");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, fee), "and Sigma its 40");
    }

    function test_Pool_Claim_PullNotPush() public {
        (SigmaPool pool,) = _seededPool(true);
        RevertingReceiver bad = new RevertingReceiver();
        vm.deal(address(bad), SPEND);
        bad.swap(pool, SPEND); // the swap never pushes the rebate - it succeeds
        uint256 fee = (SPEND * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
        assertEq(pool.claimable(address(bad)), _poolWholeLeg(pool, fee), "the leg is staged for the trader, not sent");
        vm.expectRevert(SigmaPool.TransferFailed.selector);
        bad.pullPool(pool); // only its OWN claim bricks
        uint256 treasuryBefore = TREASURY.balance;
        vm.prank(TREASURY);
        pool.claim(); // Sigma's leg is unaffected by the bricked trader
        assertEq(TREASURY.balance - treasuryBefore, _poolHouse(pool, fee), "Sigma pulled its whole 40");
    }
}

/// A payee that cannot receive ETH: bricks only its OWN claim, never the trade.
contract RevertingReceiver {
    receive() external payable {
        revert("no");
    }
    function buy(SigmaBondingCurve curve, address token, uint256 amount) external {
        curve.buy{value: amount}(token, 0, address(0));
    }
    function pull(SigmaBondingCurve curve) external {
        curve.claim();
    }
    function swap(SigmaPool pool, uint256 amount) external {
        pool.swapQuoteForToken{value: amount}(0, address(0));
    }
    function pullPool(SigmaPool pool) external {
        pool.claim();
    }
}
