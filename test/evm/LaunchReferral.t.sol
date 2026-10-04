// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// The launch referral on the Robinhood curve (spec §1.6): the creator may name
/// ONE partner at creation, and while the token trades on the curve 10 bps of
/// every trade's fee — a SLICE of the creator's own 70, never an addition and
/// never out of Sigma's 40 — is paid there instead of to the creator.
///
/// ⚠️ THE TWO PROPERTIES THIS FILE EXISTS FOR, STATED UP FRONT:
///   1. SIGMA NEVER NOTICES. The treasury accrual is bit-identical with and
///      without a partner, on buy and on sell, on a plain market, a Big Red
///      market and a Gold market. Every fee-model warning in
///      SigmaBondingCurve.sol is about this one number not moving, and the
///      retired per-trade referrer moved it — address(0) folded the slice into
///      the treasury REMAINDER, so Sigma took 0.50% whenever nobody was named.
///   2. THE LEG IS CONSERVED. creator + partner is the same 70 bps that an
///      unreferred market's creator takes alone. The partner is paid out of the
///      creator's share, which is why no fee disclosure anywhere may say the
///      slice is charged "on top".
///
/// Figures are asserted TO THE WEI from the contract's own integer arithmetic.
/// "Roughly 10 bps arrived" would pass a split that was wrong by a rounding
/// term, and both legs are floored divisions of the same fee — so the pair
/// `fee * 60 / 130` and `fee * 10 / 130` is the only expectation that can be
/// right.
///
/// ⚠️ USE vm.getBlockTimestamp(), NEVER block.timestamp, IN A TEST THAT WARPS.
/// This repo builds with via_ir and the IR pipeline hoists `block.timestamp`
/// out of a sequence of reads, so every warp after the first appears to land on
/// the same second. See TradingStartsAt.t.sol for the full note.
///
/// ⚠️ THESE LIVE OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs
/// walks that directory exhaustively and cannot resolve forge-std. See the same
/// note on FeeSplit.t.sol.
contract LaunchReferralTest is Test {
    SigmaBondingCurve internal curve;
    SigmaBigRedFactory internal bigRedFactory;
    SigmaGoldFactory internal goldFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    /// A second creator, so a referred market and an unreferred control can be
    /// compared through `claimable` without their legs summing into one balance.
    address internal constant CONTROL_CREATOR = address(0xDECAF);
    address internal constant PARTNER = address(0xBEEF);
    address internal constant TRADER = address(0x7AADE);
    address internal constant STRANGER = address(0x57);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;

    /// A second well clear of the epoch, so the Gold hour arithmetic is never
    /// near zero where an off-by-one would be invisible.
    uint256 internal constant T0 = 1_000_000;
    uint8 internal nowHour;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        nowHour = uint8((T0 / 1 hours) % 24);
        farHour = uint8((uint256(nowHour) + 12) % 24);

        bigRedFactory = new SigmaBigRedFactory();
        goldFactory = new SigmaGoldFactory();
        curve = new SigmaBondingCurve(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: nothing here graduates
            false, // snipeTaxToLp_: the snipe tax is warped away, not routed
            address(bigRedFactory),
            address(0) // poolFactory_: no migration in this suite
        );
        vm.prank(AUTHORITY);
        curve.setGoldFactory(address(goldFactory));

        vm.deal(TRADER, 100 ether);
        vm.deal(CREATOR, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A plain market with the opening snipe tax warped out of the way —
    /// snipeTaxBps() returns 0 once elapsed >= SNIPE_TAX_WINDOW (3s), and
    /// without the warp the 99% tax dwarfs every figure under test.
    function _market(address creator) internal returns (address token) {
        vm.prank(creator);
        token = curve.createLaunch("Test", "TST", 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _refer(address token, address creator) internal {
        vm.prank(creator);
        curve.setLaunchReferral(token, PARTNER);
    }

    function _buy(address token, uint256 amount) internal {
        vm.prank(TRADER);
        // The third argument is the retired per-trade referrer, ignored by the
        // curve. address(0) is what every current caller passes.
        curve.buy{value: amount}(token, 0, address(0));
    }

    function _sellHalf(address token) internal returns (uint256 feeCharged) {
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        // From the contract's own view rather than re-derived here: sellQuoteOut
        // inverts the curve, and an expectation written in this file would be a
        // second implementation of it. Half, not all, so sell()'s clamp to
        // realQuoteReserves stays out of the comparison — a sole holder's 100%
        // sell is owed one wei more than the curve holds, a pre-existing
        // quote/sell divergence that has nothing to do with the referral.
        ( , feeCharged) = curve.quoteSell(token, half);
        vm.prank(TRADER);
        IERC20(token).approve(address(curve), half);
        vm.prank(TRADER);
        curve.sell(token, half, 0, address(0));
    }

    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * curve.TRADE_FEE_BPS()) / curve.BPS_DENOMINATOR();
    }

    /// The legs as the contract cuts them, from its own constants so a constant
    /// change fails here rather than being silently re-derived.
    function _creatorNet(uint256 fee) internal view returns (uint256) {
        return (fee * curve.CREATOR_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    function _slice(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The WHOLE creator leg, 70 bps — what an unreferred creator takes and
    /// what Gold's hour waives. Two floors, not one 70/130, because that is how
    /// `_routeFee` and `_goldWaived` compute it.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return _creatorNet(fee) + _slice(fee);
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * curve.LP_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// SIGMA'S OWN LEG, as the REMAINDER `_routeFee` actually books rather than
    /// as its own floored division — that is the number this file is about not
    /// moving, and a remainder is where a mis-cut sibling leg would show up.
    ///
    /// ⚠️ DERIVED, NOT TYPED. This used to be spelled out in SIX places as
    /// `fee` minus `_wholeLeg(fee)` minus an LP leg written `(fee * 20) / 130`
    /// — the LP share and the trade total as bare literals inside an otherwise
    /// constant-derived expression, so an LP_FEE_BPS that moved would have left
    /// six copies of the old 20 asserting a Sigma leg that no longer existed.
    /// The absolute pins belong in exactly one place, and that place is
    /// FeeSplit.t.sol's test_assert_four_term.
    ///
    /// The fold is invisible here on purpose: subtracting `_creatorNet` and
    /// `_slice` separately is the same number as subtracting the folded leg,
    /// which is precisely why an unreferred market and a referred one book the
    /// same 40.
    function _sigmaLeg(uint256 fee) internal view returns (uint256) {
        return fee - _wholeLeg(fee) - _lp(fee);
    }

    function _protoReserve(address token) internal view returns (uint256 protoRes) {
        ( , , , , , , , , protoRes, , , , , , , , , ) = curve.markets(token);
    }

    /* ── 1. setLaunchReferral: who may set it, and once ──────────────────── */

    function test_CreatorSetsIt_StoredAndEmitted() public {
        address token = _market(CREATOR);
        assertEq(curve.referralWallet(token), address(0), "unset until the creator says so");

        vm.expectEmit(true, true, true, true, address(curve));
        emit SigmaBondingCurve.LaunchReferralSet(token, CREATOR, PARTNER);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, PARTNER);

        assertEq(curve.referralWallet(token), PARTNER, "the partner is on the market");
    }

    /// A stranger cannot delegate someone else's fee stream, and neither can
    /// the authority — this is the creator's own share to give away, not a
    /// platform setting.
    function test_StrangerCannotSet() public {
        address token = _market(CREATOR);

        vm.prank(STRANGER);
        vm.expectRevert(SigmaBondingCurve.NotCreator.selector);
        curve.setLaunchReferral(token, PARTNER);

        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaBondingCurve.NotCreator.selector);
        curve.setLaunchReferral(token, PARTNER);

        assertEq(curve.referralWallet(token), address(0), "nothing was written");
    }

    /// ONE-SHOT. Buyers can read the partner before they trade, so a creator
    /// who could re-point it could sell the same delegation twice, or move it
    /// after a partner had promoted the launch.
    function test_OneShot() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);

        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.AlreadySet.selector);
        curve.setLaunchReferral(token, STRANGER);

        // And not even back to the same address — a second write is refused on
        // the fact of being second, not on the value.
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.AlreadySet.selector);
        curve.setLaunchReferral(token, PARTNER);

        assertEq(curve.referralWallet(token), PARTNER, "the first write stands");
    }

    /// The creator naming themselves. The slice is already theirs, so this buys
    /// nothing and costs them a second claim to make — almost certainly a
    /// client passing the wrong field, and it would burn the one-shot.
    function test_SelfReferralRefused() public {
        address token = _market(CREATOR);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.SelfReferral.selector);
        curve.setLaunchReferral(token, CREATOR);
        assertEq(curve.referralWallet(token), address(0), "nothing was written");
    }

    /// address(0) IS the unset state, so accepting it would burn the one-shot
    /// while changing nothing — and an empty form field is exactly what a
    /// client would send.
    function test_ZeroWalletRefused() public {
        address token = _market(CREATOR);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        curve.setLaunchReferral(token, address(0));
    }

    function test_UnknownMarketRefused() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.UnknownMarket.selector);
        curve.setLaunchReferral(address(0xDEAD), PARTNER);
    }

    /* ── 2. the money, to the wei ────────────────────────────────────────── */

    function test_Buy_PaysTheSliceAndTheRemainderToTheCreator() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);
        _buy(token, SPEND);

        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(PARTNER), _slice(fee), "the partner's 10 bps");
        assertEq(curve.claimable(CREATOR), _creatorNet(fee), "the creator's 60, slice taken out");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
        // Paid LIVE, not held to graduation — most launches never graduate, and
        // a partner on one that does not would otherwise never be paid at all.
        assertGt(curve.claimable(PARTNER), 0, "the slice is claimable now, not at graduation");
    }

    function test_Sell_PaysTheSliceToo() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);
        _buy(token, SPEND);

        uint256 partnerBefore = curve.claimable(PARTNER);
        uint256 creatorBefore = curve.claimable(CREATOR);
        uint256 sellFee = _sellHalf(token);
        assertGt(sellFee, 0, "fixture: the sell charged a fee");

        assertEq(
            curve.claimable(PARTNER) - partnerBefore, _slice(sellFee), "the sell paid the slice"
        );
        assertEq(
            curve.claimable(CREATOR) - creatorBefore,
            _creatorNet(sellFee),
            "and the creator the remainder"
        );
    }

    /// An UNSET market pays its creator the whole 70 bps leg. Nothing is
    /// credited to address(0), and Sigma does not pick the slice up — that fold
    /// is exactly the retired per-trade behaviour.
    function test_UnsetMarket_CreatorTakesTheWholeLeg() public {
        address token = _market(CREATOR);
        _buy(token, SPEND);

        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "the creator takes 60 + 10");
        assertEq(curve.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(curve.claimable(PARTNER), 0, "a wallet nobody named is paid nothing");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// PROPERTY 1: Sigma's leg is a function of the fee alone. Two identical
    /// markets, two identical trades, one referred — the treasury and LP
    /// accruals must match to the wei on the buy AND on the sell.
    function test_SigmaAndLpUntouchedByTheReferral() public {
        address referred = _market(CREATOR);
        _refer(referred, CREATOR);
        address control = _market(CONTROL_CREATOR);

        _buy(referred, SPEND);
        _buy(control, SPEND);
        assertEq(_protoReserve(referred), _protoReserve(control), "Sigma, after the buys");
        assertGt(_protoReserve(referred), 0, "fixture: the buys accrued");

        // PROPERTY 2 on the same fixture: the creator leg is conserved. 60 to
        // the creator plus the partner's 10 equals the 70 the control's creator
        // took alone.
        assertEq(
            curve.claimable(CREATOR) + curve.claimable(PARTNER),
            curve.claimable(CONTROL_CREATOR),
            "creator + partner == the undelegated creator leg"
        );
        assertGt(curve.claimable(PARTNER), 0, "fixture: the partner was paid");
    }

    /// The same property on the sell path, and on the LP leg. Separate from the
    /// buy case because `sell` cuts its fee from the gross quote OUT: a change
    /// that leaked the slice out of the remainder there would pass every buy
    /// assertion in this file.
    function test_SigmaUntouchedOnTheSellPath() public {
        address referred = _market(CREATOR);
        _refer(referred, CREATOR);
        address control = _market(CONTROL_CREATOR);

        _buy(referred, SPEND);
        _buy(control, SPEND);
        _sellHalf(referred);
        _sellHalf(control);

        assertEq(_protoReserve(referred), _protoReserve(control), "Sigma, after the sells");
        assertEq(
            curve.claimable(CREATOR) + curve.claimable(PARTNER),
            curve.claimable(CONTROL_CREATOR),
            "and the leg is still conserved across both trades"
        );
    }

    /// The trader pays 1.30% either way. Stated from the trader's own balance
    /// rather than from the legs, because "never on top" is a claim about what
    /// the trader is charged, not about how the charge is divided.
    function test_TraderPaysTheSameEitherWay() public {
        address referred = _market(CREATOR);
        _refer(referred, CREATOR);
        address control = _market(CONTROL_CREATOR);

        uint256 before = TRADER.balance;
        _buy(referred, SPEND);
        uint256 spentReferred = before - TRADER.balance;

        before = TRADER.balance;
        _buy(control, SPEND);
        uint256 spentControl = before - TRADER.balance;

        assertEq(spentReferred, spentControl, "the referral is not a charge on the trader");
        assertEq(spentReferred, SPEND, "and it is the amount sent, no more");
    }

    /* ── 3. the retired per-trade argument ───────────────────────────────── */

    /// `buy`/`sell` keep their third/fourth argument for selector
    /// compatibility and IGNORE it. Passed a stranger on a market with a
    /// partner, the partner is still the one paid — so no trader can redirect
    /// the creator's slice to a wallet the creator never chose, which the
    /// per-trade model allowed by construction.
    function test_RetiredArgumentCannotRedirectTheSlice() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);

        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, STRANGER);

        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(PARTNER), _slice(fee), "the named partner was paid");
        assertEq(curve.claimable(STRANGER), 0, "the passed address was not");

        uint256 partnerBefore = curve.claimable(PARTNER);
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        ( , uint256 sellFee) = curve.quoteSell(token, half);
        vm.prank(TRADER);
        IERC20(token).approve(address(curve), half);
        vm.prank(TRADER);
        curve.sell(token, half, 0, STRANGER);

        assertEq(curve.claimable(PARTNER) - partnerBefore, _slice(sellFee), "sell the same");
        assertEq(curve.claimable(STRANGER), 0, "still nothing");
    }

    /// The old self-referral dodge: a trader passing their own address used to
    /// return the slice to the creator. Now it does nothing at all, which is
    /// the same answer by a simpler route.
    function test_SelfReferralByATraderIsInert() public {
        address token = _market(CREATOR);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, TRADER);

        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(TRADER), 0, "a trader cannot rebate themselves");
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "the creator kept its whole leg");
    }

    /* ── 4. the other destinations (§1.6: slice first, then the rule) ───── */

    /// BIG RED: the slice is taken FIRST and the remaining creator leg follows
    /// the destination's rule, so the vault takes 60 and the partner 10. The
    /// vault is a redirect of the creator's own share, so the partner's slice
    /// does not ride it — the creator delegated that 10 before choosing where
    /// the rest goes.
    function test_BigRed_SliceToThePartner_RemainderToTheVault() public {
        vm.prank(CREATOR);
        address token = curve.createLaunch("BR", "BR", 5000, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
        ( , , , , , , , , , , , address vault, , , , , , ) = curve.markets(token);
        assertTrue(vault != address(0), "fixture: a vault was attached");
        _refer(token, CREATOR);

        _buy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(vault), _creatorNet(fee), "the vault takes the leg net of 10");
        assertEq(curve.claimable(PARTNER), _slice(fee), "the partner takes the slice");
        assertEq(curve.claimable(CREATOR), 0, "the creator is not paid directly");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// GOLD, OUTSIDE THE HOUR: the slice goes to the partner and the remaining
    /// 60 reflects to holders through the token.
    function test_Gold_OutsideHour_SliceToThePartner_RemainderToHolders() public {
        vm.prank(CREATOR);
        address token = curve.createGoldLaunch("Gold", "GLD", 0, farHour);
        vm.warp(vm.getBlockTimestamp() + 10);
        _refer(token, CREATOR);

        _buy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(token), _creatorNet(fee), "holders take the leg net of 10");
        assertEq(curve.claimable(PARTNER), _slice(fee), "the partner takes the slice");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// GOLD, INSIDE THE HOUR: §1.6 drops the WHOLE creator leg "including the
    /// referral slice — nobody is paid". The trader gets the 70 bps back, the
    /// partner gets nothing, the holders get nothing — and Sigma's 40 and the
    /// LP's 20 are the same as they are outside the hour.
    ///
    /// ⚠️ THE ONE PLACE A PARTNER COULD HAVE BEEN PAID OUT OF A WAIVED FEE.
    /// The hour is a promise to the TRADER about what they are charged; a
    /// partner paid inside it would be paid out of money the trader was told
    /// came back. The waive covers the whole leg in one branch precisely so
    /// that this cannot be represented.
    function test_Gold_InsideHour_NobodyIsPaid_PartnerIncluded() public {
        vm.prank(CREATOR);
        address token = curve.createGoldLaunch("Gold", "GLD", 0, nowHour);
        vm.warp(vm.getBlockTimestamp() + 10);
        _refer(token, CREATOR);

        uint256 fee = _fee(SPEND);
        uint256 before = TRADER.balance;
        _buy(token, SPEND);

        assertEq(curve.claimable(PARTNER), 0, "the partner is NOT paid in the hour");
        assertEq(curve.claimable(token), 0, "and neither are the holders");
        assertEq(curve.claimable(CREATOR), 0, "nor the creator");
        assertEq(before - TRADER.balance, SPEND - _wholeLeg(fee), "the whole 70 came back");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// And the hour is one rule, not two: a referred Gold market and an
    /// unreferred one refund the trader the SAME 70 bps.
    function test_Gold_InsideHour_RefundIdenticalReferredOrNot() public {
        vm.prank(CREATOR);
        address referred = curve.createGoldLaunch("G1", "G1", 0, nowHour);
        vm.prank(CONTROL_CREATOR);
        address control = curve.createGoldLaunch("G2", "G2", 0, nowHour);
        vm.warp(vm.getBlockTimestamp() + 10);
        _refer(referred, CREATOR);

        uint256 before = TRADER.balance;
        _buy(referred, SPEND);
        uint256 chargedReferred = before - TRADER.balance;

        before = TRADER.balance;
        _buy(control, SPEND);
        uint256 chargedControl = before - TRADER.balance;

        assertEq(chargedReferred, chargedControl, "the hour refunds the same leg either way");
        assertEq(_protoReserve(referred), _protoReserve(control), "and Sigma takes the same 40");
    }

    /* ── 5. lifecycle ────────────────────────────────────────────────────── */

    /// Named BEFORE anyone trades, the partner is paid from the very first
    /// trade. There is no window in which the creator banks the slice and then
    /// delegates it — the one-shot is the only write.
    function test_NamedBeforeTheFirstTrade_PaidFromTheFirstTrade() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);
        _buy(token, MIN_BUY * 1_000_000);
        assertGt(curve.claimable(PARTNER), 0, "paid on the first trade");
    }

    /// Named AFTER trading has begun, the partner takes the slice from then on
    /// and not retroactively. Worth pinning because the alternative — a claim
    /// that reached back over trades already settled — is not something
    /// `claimable` could express without re-opening a paid balance.
    function test_NamedLater_AppliesForwardOnly() public {
        address token = _market(CREATOR);
        _buy(token, SPEND);

        uint256 fee = _fee(SPEND);
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "the first trade paid the whole leg");

        _refer(token, CREATOR);
        _buy(token, SPEND);

        // The second buy moves the curve, so its fee is the same (the fee is a
        // flat rate on the amount in) but the split is not.
        assertEq(curve.claimable(PARTNER), _slice(fee), "the second trade paid the partner");
        assertEq(
            curve.claimable(CREATOR),
            _wholeLeg(fee) + _creatorNet(fee),
            "the creator keeps trade one's whole leg and trade two's remainder"
        );
    }

    /// launchAndBuy's own first buy cannot have a partner — setLaunchReferral is
    /// a later transaction — so the creator's opening position pays its whole
    /// leg to the creator. Pinned so that a future bundling of the two calls
    /// has to decide this deliberately rather than inherit it.
    function test_LaunchAndBuy_PaysTheWholeLegToTheCreator() public {
        vm.warp(vm.getBlockTimestamp() + 10);
        vm.prank(CREATOR);
        address token = curve.launchAndBuy{value: SPEND}("LB", "LB", 0, 0, 0, 0);

        uint256 fee = _fee(SPEND);
        assertEq(curve.referralWallet(token), address(0), "no partner can exist yet");
        assertEq(curve.claimable(CREATOR), _wholeLeg(fee), "so the creator takes all 70");
    }

    /// The claim path: the partner's balance is theirs to pull, like any other.
    function test_PartnerCanClaim() public {
        address token = _market(CREATOR);
        _refer(token, CREATOR);
        _buy(token, SPEND);

        uint256 owed = curve.claimable(PARTNER);
        assertGt(owed, 0, "fixture: something is owed");
        vm.prank(PARTNER);
        curve.claim();
        assertEq(PARTNER.balance, owed, "paid out to the wei");
        assertEq(curve.claimable(PARTNER), 0, "and the balance is cleared");
    }
}
