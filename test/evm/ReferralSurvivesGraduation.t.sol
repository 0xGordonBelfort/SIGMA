// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// THE TEAM WALLET SURVIVES GRADUATION — the founder's required spec for D8,
/// on the Robinhood chain.
///
/// ── THE PROPERTY, IN ONE SENTENCE ───────────────────────────────────────────
/// A team wallet named ONCE at launch is paid the 10 bps slice on every curve
/// trade, and is STILL paid it on every AMM swap after the market migrates —
/// including when the swapper supplies a different referrer, and including a
/// swapper who names themselves.
///
/// ── THE RESIDUAL THIS FILE EXISTS TO CATCH ──────────────────────────────────
/// The curve retired its per-trade referrer in §1.6: the creator names one
/// partner through `setLaunchReferral` and no trade can redirect the slice.
/// SigmaPool did not follow. It honoured whatever address the SENDER of the
/// swap put in its `referrer` argument, so the delegation died at exactly the
/// moment it mattered most — the market graduates, volume moves to the AMM, and
/// the next trader's word wins. 10 bps of the CREATOR's leg, on a market the
/// creator had already delegated in public to a partner who had already
/// promoted the launch, could be pointed at any address by anybody, on every
/// swap, with no badge check anywhere in the path.
///
/// Every gate stayed green through it. The four constants still summed to 130,
/// house still realised its own 40 on every arm, and the slice still came out
/// of the creator's leg and never Sigma's — so no fee-model assertion could
/// see it. What was wrong was WHOSE 10 bps it was, and only a test that spans
/// BOTH VENUES on ONE MARKET can state that.
///
/// ── WHY THIS SPANS A REAL GRADUATION ────────────────────────────────────────
/// test/evm/PoolUnreferredSplit.t.sol pins the splitter against a stub
/// launchpad, which is the right tool for arithmetic and the wrong one for
/// this: the claim here is about a value SURVIVING a handover, so the handover
/// has to happen. The market below is created, delegated, traded on the curve,
/// graduated, migrated into a live pool, and traded again.
///
/// ⚠️ THE SOLANA HALF OF THIS SPEC IS ITS OWN FILE. sigma-dex's equivalent
/// property lives with the Rust, and it has a case this chain does not: Tier 2
/// pools are permissionless, created with `creator = Pubkey::default()`, are
/// NOT Sigma-launched, and keep their per-trade referrer. There is no
/// creatorless pool here — SigmaPool's constructor rejects a zero `creator_` —
/// so on EVM "Sigma-launched" is every pool, and the rule has no exception to
/// carve out.
///
/// ⚠️ LIVES OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs walks
/// that tree exhaustively and cannot resolve forge-std. See FeeSplit.t.sol.
contract ReferralSurvivesGraduationTest is Test {
    SigmaBondingCurve internal curve;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    /// The creator's team wallet — the party whose income this file is about.
    address internal constant TEAM = address(0x7EA11);
    address internal constant TRADER = address(0x7AADE);
    /// The address a swapper tries to substitute for the team wallet. A THIRD
    /// party, not the trader: a self-referral was the one case the old
    /// splitter already folded away, so testing with it would pass against the
    /// defect this file exists for.
    address internal constant ATTACKER = address(0xBAD);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;

    function setUp() public {
        curve = new SigmaBondingCurve(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: zero, so the seed is the raise plus the LP leg and nothing else
            false, // snipeTaxToLp_
            address(0), // bigRedFactory_: the creator leg's redirect is not what is under test
            address(0) // poolFactory_: the pool is deployed by hand and migrated by the authority
        );
        vm.deal(CREATOR, 100 ether);
        vm.deal(TRADER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A market with the opening snipe tax warped out of the way — at 99% it
    /// dwarfs every fee figure below.
    function _market() internal returns (address token) {
        vm.prank(CREATOR);
        token = curve.createLaunch("Survives", "SURV", 0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// Drive the market to graduation and into a live pool, exactly as a real
    /// launch does: one large buy clamps to the remaining curve supply and
    /// refunds the rest, then the authority migrates.
    function _graduate(address token) internal returns (SigmaPool pool) {
        vm.prank(TRADER);
        curve.buy{value: 10 ether}(token, 0, address(0));
        curve.graduate(token);
        pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        vm.prank(AUTHORITY);
        curve.migrate(token, address(pool));
        vm.roll(block.number + 1);
    }

    /// The slice, from the POOL's own constants. Floored separately from the
    /// creator's cut because that is how `_routeFee` cuts them.
    function _poolSlice(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.REFERRAL_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _poolCreatorNet(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _poolFee(SigmaPool pool, uint256 amount) internal view returns (uint256) {
        return (amount * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
    }

    function _curveSlice(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /* ── 1. THE FOUNDER'S SPEC ───────────────────────────────────────────── */

    /// SET AT LAUNCH, PAID ON THE CURVE, STILL PAID ON THE POOL — one market,
    /// one delegation, both venues, and a swapper naming someone else on the
    /// far side of the handover.
    function test_TeamWallet_SurvivesGraduation() public {
        address token = _market();
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, TEAM);

        // ── ON THE CURVE ──
        // From the contract's own view rather than re-derived here: a fee
        // expectation written in this file would be a second implementation of
        // the curve's. The snipe tax is warped away by `_market`, so the
        // remaining components are not what is under test.
        (, uint256 curveFee,,) = curve.quoteBuy(token, SPEND);
        assertGt(curveFee, 0, "fixture: the curve charges a fee");
        vm.prank(TRADER);
        // The third argument is the curve's retired per-trade referrer. An
        // ATTACKER here proves the curve half of the rule in the same breath.
        curve.buy{value: SPEND}(token, 0, ATTACKER);
        uint256 onCurve = curve.claimable(TEAM);
        assertEq(onCurve, _curveSlice(curveFee), "curve: the team wallet took the 10 bps slice");
        assertEq(curve.claimable(ATTACKER), 0, "curve: and the trader's pick took nothing");

        // ── ACROSS THE HANDOVER ──
        SigmaPool pool = _graduate(token);
        assertEq(
            pool.launchTeamWallet(),
            TEAM,
            "the pool learned the market's team wallet without being handed it"
        );
        assertEq(
            pool.launchTeamWallet(),
            curve.referralWallet(token),
            "and it is the SAME record the curve pays from: one slot, two venues"
        );

        // The graduating buy is a curve trade too, so the partner was paid on
        // it as well. Snapshot AFTER the handover, so the pool assertions below
        // measure only what the pool did.
        uint256 curveAtHandover = curve.claimable(TEAM);
        assertGt(curveAtHandover, onCurve, "the graduating buy paid the partner too");

        // ── ON THE POOL ──
        uint256 poolFee = _poolFee(pool, SPEND);
        uint256 teamBefore = pool.claimable(TEAM);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, ATTACKER);

        assertEq(
            pool.claimable(TEAM) - teamBefore,
            _poolSlice(pool, poolFee),
            "POOL: the team wallet set at launch is STILL paid the slice after graduation"
        );
        assertEq(
            pool.claimable(ATTACKER),
            0,
            "POOL: and the referrer the swapper supplied is paid nothing"
        );
        assertEq(
            pool.claimable(CREATOR),
            _poolCreatorNet(pool, poolFee),
            "POOL: the creator nets 60: the slice came out of their leg, as delegated"
        );
        // Sigma is a function of the fee alone, on this arm as on every other.
        assertEq(
            pool.claimable(TREASURY),
            poolFee - _poolCreatorNet(pool, poolFee) - _poolSlice(pool, poolFee)
                - (poolFee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS(),
            "POOL: Sigma takes its own 40 and never the slice"
        );

        // The delegation is paid on BOTH sides of the handover, which is the
        // whole claim: the balance on the curve did not move and the balance on
        // the pool grew.
        assertEq(
            curve.claimable(TEAM),
            curveAtHandover,
            "the curve's accrual is untouched by the pool's"
        );
        assertGt(pool.claimable(TEAM), 0, "and the pool accrued on its own");
    }

    /// THE SELL SIDE SURVIVES IT TOO. Retiring the argument on the buy path
    /// alone leaves half of production volume redirectable while every
    /// assertion about the other half passes.
    function test_TeamWallet_SurvivesGraduation_SellSide() public {
        address token = _market();
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, TEAM);
        SigmaPool pool = _graduate(token);

        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0));
        uint256 balance = IERC20(token).balanceOf(TRADER);
        assertGt(balance, 0, "fixture: the buy delivered tokens");

        uint256 teamBefore = pool.claimable(TEAM);
        uint256 creatorBefore = pool.claimable(CREATOR);
        (, uint256 sellFee) = pool.quoteSwapTokenForQuote(balance);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");

        vm.prank(TRADER);
        IERC20(token).approve(address(pool), balance);
        vm.prank(TRADER);
        pool.swapTokenForQuote(balance, 0, ATTACKER);

        assertEq(
            pool.claimable(TEAM) - teamBefore,
            _poolSlice(pool, sellFee),
            "sell: the team wallet took the slice"
        );
        assertEq(pool.claimable(ATTACKER), 0, "sell: the swapper's pick took nothing");
        assertEq(
            pool.claimable(CREATOR) - creatorBefore,
            _poolCreatorNet(pool, sellFee),
            "sell: the creator nets 60"
        );
    }

    /// NO DELEGATION, NO PAYEE — the default state of every market whose
    /// creator has not delegated, and the path every current client takes. The
    /// caller's word cannot CREATE a referral out of nothing either: the
    /// creator keeps their whole 70 on both venues.
    function test_UndelegatedMarket_CallerCannotInventAReferral() public {
        address token = _market();
        SigmaPool pool = _graduate(token);
        assertEq(pool.launchTeamWallet(), address(0), "fixture: nothing was delegated");

        uint256 poolFee = _poolFee(pool, SPEND);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, ATTACKER);

        assertEq(pool.claimable(ATTACKER), 0, "the named address is paid nothing");
        assertEq(
            pool.claimable(CREATOR),
            _poolCreatorNet(pool, poolFee) + _poolSlice(pool, poolFee),
            "and the creator keeps the WHOLE 70 bps leg"
        );
    }

    /* ── 2. WHY THE POOL READS THE CURVE RATHER THAN BEING HANDED THE VALUE ── */

    /// A DELEGATION NAMED AFTER MIGRATION IS HONOURED, AND THIS IS THE REASON
    /// THE POOL READS THE SLOT INSTEAD OF BEING PUSHED IT AT seed().
    ///
    /// `setLaunchReferral` deliberately has NO LIFECYCLE GATE — it is callable
    /// on a graduated, finalized, migrated market, because the post-launch
    /// transaction can fail on its own (a dropped tx, a rejected signature) and
    /// a creator must be able to retry it. `seed()` is ONE-SHOT. So a team
    /// wallet pushed to the pool at migration would be permanently blind to
    /// exactly that retry: the curve would honour the partner, the pool would
    /// pay the creator instead, and nothing on chain could ever correct it.
    ///
    /// This test fails against the pushed design and passes against the read.
    function test_DelegationAfterMigration_IsHonouredByThePool() public {
        address token = _market();
        SigmaPool pool = _graduate(token);
        assertEq(pool.launchTeamWallet(), address(0), "nothing was delegated before migration");

        // The retry, landing after the market has already moved to the AMM.
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, TEAM);
        assertEq(pool.launchTeamWallet(), TEAM, "the pool sees a delegation made after migration");

        uint256 poolFee = _poolFee(pool, SPEND);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0));
        assertEq(
            pool.claimable(TEAM),
            _poolSlice(pool, poolFee),
            "and pays it: a value frozen at seed() could never have arrived"
        );
    }

    /// THE SLOT IS THE CURVE'S AND THE CREATOR'S, NOT THE POOL'S. There is no
    /// setter on the pool and no way for a trader, an LP or the authority to
    /// write one — the only writer is the creator, once, through the curve.
    function test_ThePoolHasNoWayToBeToldADifferentTeamWallet() public {
        address token = _market();
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, TEAM);
        SigmaPool pool = _graduate(token);

        // One-shot on the curve: not even the creator can re-point it, so there
        // is no "latest value" for the pool to read differently from the curve.
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.AlreadySet.selector);
        curve.setLaunchReferral(token, ATTACKER);
        assertEq(pool.launchTeamWallet(), TEAM, "still the wallet named at launch");

        // And a stranger cannot name one on a market that has none.
        address second = _market();
        vm.prank(ATTACKER);
        vm.expectRevert(SigmaBondingCurve.NotCreator.selector);
        curve.setLaunchReferral(second, ATTACKER);
    }
}
