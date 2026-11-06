// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// THE SPLIT SURVIVES GRADUATION — the founder's required spec for D8, on the
/// Robinhood chain, under the fee-split pivot. (Named for the mechanic it
/// replaced: the team wallet IS the referral system now.)
///
/// ── THE PROPERTY, IN ONE SENTENCE ───────────────────────────────────────────
/// A split fixed ONCE at launch — team / dev / holders — is paid on every curve
/// trade, and is STILL paid, share for share, on every AMM swap after the
/// market migrates — including when the swapper supplies a different referrer,
/// including a swapper who names themselves, including inside the Golden Hour,
/// and including when the dev share is a Big Red vault's.
///
/// ── THE RESIDUAL THIS FILE EXISTS TO CATCH ──────────────────────────────────
/// The pool used to honour whatever address the SENDER of the swap put in its
/// `referrer` argument, so a delegation died at exactly the moment it mattered
/// most — the market graduates, volume moves to the AMM, and the next trader's
/// word wins. Every gate stayed green through it: the constants still summed,
/// house still realised its own 40 — what was wrong was WHOSE share it was,
/// and only a test that spans BOTH VENUES on ONE MARKET can state that.
///
/// ── WHY THIS SPANS A REAL GRADUATION ────────────────────────────────────────
/// test/evm/PoolUnreferredSplit.t.sol pins the splitter against a stub
/// launchpad, which is the right tool for arithmetic and the wrong one for
/// this: the claim here is about a record SURVIVING a handover, so the
/// handover has to happen. Every market below is created with its split,
/// traded on the curve, graduated, migrated into a live pool, and traded again.
///
/// ⚠️ LIVES OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs walks
/// that tree exhaustively and cannot resolve forge-std. See FeeSplit.t.sol.
///
/// ── THE PER-TOKEN VENUE ──
/// Ported from the shared SigmaBondingCurve: creates go through
/// SigmaLaunchFactory (`launchpad`), the curve half of every market is that
/// token's own SigmaMarket (`_m(token)`), and the pool reads `splits(token)`
/// from THAT market by staticcall after migrate — the market is the pool's
/// launchpad. Curve-side balances are per market.
contract ReferralSurvivesGraduationTest is MarketTestBase {
    SigmaLaunchFactory internal launchpad;
    SigmaMarketLens internal lens;
    SigmaBigRedFactory internal bigRedFactory;
    SigmaGoldFactory internal goldFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    /// The creator's team wallet — the party whose income this file is about.
    address internal constant TEAM = address(0x7EA11);
    address internal constant TRADER = address(0x7AADE);
    /// The address a swapper tries to substitute. A THIRD party, not the
    /// trader: a self-referral was the one case the old splitter already
    /// folded away, so testing with it would pass against the defect.
    address internal constant ATTACKER = address(0xBAD);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;
    uint8 internal constant NO_HOUR = 255;

    uint256 internal constant T0 = 1_000_000;
    uint8 internal nowHour;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        nowHour = uint8((T0 / 1 hours) % 24);
        farHour = uint8((uint256(nowHour) + 12) % 24);
        bigRedFactory = new SigmaBigRedFactory();
        goldFactory = new SigmaGoldFactory();
        launchpad = _newFactory(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: zero, so the seed is the raise plus the LP leg and nothing else
            false, // snipeTaxToLp_
            address(bigRedFactory),
            address(new SigmaPoolFactory()) // poolFactory_: the pool is deployed by hand and migrated by the authority
        );
        vm.prank(AUTHORITY);
        launchpad.setGoldFactory(address(goldFactory));
        lens = _lens(launchpad);
        vm.deal(CREATOR, 100 ether);
        vm.deal(TRADER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    function _launch(address team, uint16 t, uint16 d, uint16 h, uint8 hour, uint16 buyback)
        internal
        returns (address token)
    {
        vm.prank(CREATOR);
        token = launchpad.createLaunchSplit("Survives", "SURV", 0, hour, team, t, d, h, buyback, 0);
        marketFor[token] = _mkt(launchpad, token);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// Drive the market to graduation and into a live pool, exactly as a real
    /// launch does: one large buy clamps to the remaining curve supply and
    /// refunds the rest, then the authority migrates.
    function _graduate(address token) internal returns (SigmaPool pool) {
        vm.prank(TRADER);
        _m(token).buy{value: 10 ether}(token, 1, address(0), type(uint256).max);
        _m(token).graduate(token);
        vm.prank(AUTHORITY);
        pool = SigmaPool(payable(_m(token).migrate(token)));
        vm.roll(block.number + 1);
    }

    /// Each launch's market, recorded at create so `_m` makes no external
    /// call: a `vm.prank` placed before `_m(token).buy(...)` must reach the
    /// trade, not a `marketOf` lookup.
    mapping(address => SigmaMarket) internal marketFor;

    /// The token's own market (registered by the factory at create).
    function _m(address token) internal view returns (SigmaMarket m) {
        m = marketFor[token];
        if (address(m) == address(0)) m = _mkt(launchpad, token);
    }

    function _vaultOf(address token) internal view returns (address vault) {
        vault = _view(_m(token)).bigRed;
    }

    /// The pool's legs from the POOL's own constants, cut as the pool cuts them:
    /// the leg floored from the fee once, the shares floored from the leg.
    function _poolFee(SigmaPool pool, uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the pool does since review fix EVM-10.
        return (amount * pool.SWAP_FEE_BPS() + pool.BPS_DENOMINATOR() - 1) / pool.BPS_DENOMINATOR();
    }

    function _poolLeg(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _poolShare(SigmaPool pool, uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_poolLeg(pool, fee) * bps) / pool.CREATOR_FEE_BPS();
    }

    function _poolDev(SigmaPool pool, uint256 fee, uint16 t, uint16 h) internal view returns (uint256) {
        return _poolLeg(pool, fee) - _poolShare(pool, fee, t) - _poolShare(pool, fee, h);
    }

    function _poolHouse(SigmaPool pool, uint256 fee) internal view returns (uint256) {
        return fee - _poolLeg(pool, fee) - (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _curveShare(uint256 fee, uint16 bps) internal view returns (uint256) {
        return (((fee * launchpad.CREATOR_FEE_BPS()) / launchpad.TRADE_FEE_BPS()) * bps) / launchpad.CREATOR_FEE_BPS();
    }

    /* ── 1. THE FOUNDER'S SPEC ───────────────────────────────────────────── */

    /// SET AT LAUNCH, PAID ON THE CURVE, STILL PAID ON THE POOL — one market,
    /// one split (10 / 20 / 40), both venues, and a swapper naming someone
    /// else on the far side of the handover.
    function test_Split_SurvivesGraduation() public {
        address token = _launch(TEAM, 10, 20, 40, farHour, 0);

        // ── ON THE CURVE ──
        (, uint256 curveFee,,) = lens.quoteBuy(token, SPEND);
        assertGt(curveFee, 0, "fixture: the curve charges a fee");
        vm.prank(TRADER);
        // The third argument is the curve's retired per-trade referrer. An
        // ATTACKER here proves the curve half of the rule in the same breath.
        _m(token).buy{value: SPEND}(token, 1, ATTACKER, type(uint256).max);
        assertEq(_m(token).claimable(TEAM), _curveShare(curveFee, 10), "curve: the team wallet took its 10");
        assertEq(_m(token).claimable(token), _curveShare(curveFee, 40), "curve: the holders took their 40");
        assertEq(_m(token).claimable(ATTACKER), 0, "curve: and the trader's pick took nothing");

        // ── ACROSS THE HANDOVER ──
        SigmaPool pool = _graduate(token);
        (address pTeam, uint16 pTeamBps, uint16 pHoldersBps) = pool.launchSplit();
        assertEq(pTeam, TEAM, "the pool learned the market's team wallet without being handed it");
        assertEq(uint256(pTeamBps), 10, "and its share");
        assertEq(uint256(pHoldersBps), 40, "and the holders' share");
        assertEq(pool.launchTeamWallet(), TEAM);
        (address cTeam, , , , ) = _m(token).splits(token);
        assertEq(pTeam, cTeam, "the SAME record the curve pays from: one slot, two venues");
        assertEq(pool.goldToken(), token, "the pool knows the holders' recipient");
        assertEq(pool.creatorLegRecipient(), CREATOR, "and the dev recipient is the creator, not the token");
        assertEq(pool.launchpad(), address(_m(token)), "the pool's launchpad is the token's own market");

        // Snapshot AFTER the handover, so the pool assertions below measure
        // only what the pool did. (The graduating buy was a curve trade too.)
        uint256 curveTeamAtHandover = _m(token).claimable(TEAM);

        // ── ON THE POOL ──
        uint256 poolFee = _poolFee(pool, SPEND);
        uint256 teamBefore = pool.claimable(TEAM);
        uint256 tokenBefore = pool.claimable(token);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, ATTACKER, type(uint256).max);

        assertEq(
            pool.claimable(TEAM) - teamBefore,
            _poolShare(pool, poolFee, 10),
            "POOL: the team wallet set at launch is STILL paid its share after graduation"
        );
        assertEq(
            pool.claimable(token) - tokenBefore,
            _poolShare(pool, poolFee, 40),
            "POOL: and the holders theirs, to the token"
        );
        assertEq(
            pool.claimable(CREATOR),
            _poolDev(pool, poolFee, 10, 40),
            "POOL: the creator takes the dev remainder"
        );
        assertEq(pool.claimable(ATTACKER), 0, "POOL: the referrer the swapper supplied is paid nothing");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, poolFee), "POOL: Sigma takes its own 40");
        assertEq(_m(token).claimable(TEAM), curveTeamAtHandover, "the curve's accrual is untouched by the pool's");
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /// THE SELL SIDE SURVIVES IT TOO. Retiring the argument on the buy path
    /// alone leaves half of production volume redirectable while every
    /// assertion about the other half passes.
    function test_Split_SurvivesGraduation_SellSide() public {
        address token = _launch(TEAM, 10, 20, 40, farHour, 0);
        SigmaPool pool = _graduate(token);

        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        uint256 balance = IERC20(token).balanceOf(TRADER);
        assertGt(balance, 0, "fixture: the buy delivered tokens");

        uint256 teamBefore = pool.claimable(TEAM);
        uint256 tokenBefore = pool.claimable(token);
        uint256 creatorBefore = pool.claimable(CREATOR);
        (, uint256 sellFee) = pool.quoteSwapTokenForQuote(balance);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");

        vm.prank(TRADER);
        IERC20(token).approve(address(pool), balance);
        vm.prank(TRADER);
        pool.swapTokenForQuote(balance, 0, ATTACKER, type(uint256).max);

        assertEq(pool.claimable(TEAM) - teamBefore, _poolShare(pool, sellFee, 10), "sell: team");
        assertEq(pool.claimable(token) - tokenBefore, _poolShare(pool, sellFee, 40), "sell: holders");
        assertEq(pool.claimable(CREATOR) - creatorBefore, _poolDev(pool, sellFee, 10, 40), "sell: dev");
        assertEq(pool.claimable(ATTACKER), 0, "sell: the swapper's pick took nothing");
    }

    /// AN ALL-DEV MARKET — the default of every launch whose creator keeps
    /// everything. The caller's word cannot CREATE a share out of nothing: the
    /// creator keeps the whole 70 on both venues.
    function test_AllDev_CallerCannotInventAShare() public {
        address token = _launch(address(0), 0, 70, 0, NO_HOUR, 0);
        SigmaPool pool = _graduate(token);
        (address pTeam, uint16 pTeamBps, uint16 pHoldersBps) = pool.launchSplit();
        assertEq(pTeam, address(0), "fixture: no team wallet");
        assertEq(uint256(pTeamBps) + pHoldersBps, 0, "fixture: nothing but dev");
        assertEq(pool.goldToken(), address(0), "a plain token, no Gold introduction");

        uint256 poolFee = _poolFee(pool, SPEND);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, ATTACKER, type(uint256).max);

        assertEq(pool.claimable(ATTACKER), 0, "the named address is paid nothing");
        assertEq(pool.claimable(CREATOR), _poolLeg(pool, poolFee), "and the creator keeps the WHOLE 70 bps leg");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, poolFee), "Sigma's own 40");
    }

    /* ── 2. Big Red across the handover ──────────────────────────────────── */

    /// A 35 / 35 / 0 market with a vault: the dev share's redirect survives
    /// graduation — the pool's dev recipient IS the vault — and the team wallet
    /// is still paid its 35 beside it. The vault takes exactly the dev share
    /// and never the partner's.
    function test_BigRed_DevShareToTheVault_AfterGraduation() public {
        address token = _launch(TEAM, 35, 35, 0, NO_HOUR, 5000);
        address vault = _vaultOf(token);
        assertTrue(vault != address(0), "fixture: a vault was attached");
        SigmaPool pool = _graduate(token);
        assertEq(pool.creatorLegRecipient(), vault, "migrate handed the pool the vault as the dev recipient");

        uint256 poolFee = _poolFee(pool, SPEND);
        uint256 teamBefore = pool.claimable(TEAM);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);

        assertEq(pool.claimable(vault), _poolDev(pool, poolFee, 35, 0), "the vault takes the dev 35");
        assertEq(pool.claimable(TEAM) - teamBefore, _poolShare(pool, poolFee, 35), "the team takes its 35");
        assertEq(pool.claimable(CREATOR), 0, "the creator is paid directly on neither venue");
        assertEq(
            pool.claimable(vault) + pool.claimable(TEAM) - teamBefore,
            _poolLeg(pool, poolFee),
            "vault + team == the leg"
        );
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, poolFee), "Sigma's own 40");
    }

    /// Gold AND Big Red on one market, through the handover: 0 / 35 / 35 with
    /// a vault. The pool credits the vault the dev 35 and the token the
    /// holders' 35; the vault is a venue on the token, so what it buys never
    /// enters eligibility.
    function test_GoldPlusBigRed_ThreeRecipientsOnThePool_VaultIsAVenue() public {
        address token = _launch(address(0), 0, 35, 35, farHour, 5000);
        address vault = _vaultOf(token);
        SigmaGoldToken gold = SigmaGoldToken(payable(token));
        assertEq(gold.bigRed(), vault, "the token was told its vault at creation");
        assertTrue(gold.isVenue(vault));

        SigmaPool pool = _graduate(token);
        assertEq(pool.creatorLegRecipient(), vault);
        assertEq(pool.goldToken(), token);

        uint256 poolFee = _poolFee(pool, SPEND);
        uint256 tokenBefore = pool.claimable(token);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        assertEq(pool.claimable(vault), _poolDev(pool, poolFee, 0, 35), "the vault takes the dev 35");
        assertEq(pool.claimable(token) - tokenBefore, _poolShare(pool, poolFee, 35), "the token takes the holders' 35");
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, poolFee), "Sigma's own 40");

        // The vault is inventory, not a holding: tokens moved into it leave
        // eligibility, exactly as tokens moved into the pool do.
        uint256 eligibleBefore = gold.eligibleSupply();
        uint256 moved = IERC20(token).balanceOf(TRADER) / 4;
        vm.prank(TRADER);
        IERC20(token).transfer(vault, moved);
        assertEq(gold.eligibleSupply(), eligibleBefore - moved, "the vault's balance is not eligible");
        assertEq(gold.claimable(vault), 0, "and it is owed nothing");
    }

    /* ── 3. the hour, on the pool ────────────────────────────────────────── */

    /// INSIDE THE HOUR, AFTER GRADUATION: the pool refunds the holders share
    /// and ONLY the holders share — the team wallet and the creator are paid
    /// their shares on the in-hour swap exactly as on any other, and the token
    /// is credited nothing. This is the arm that used to debit the partner's
    /// slice as "waived" and hand it to the trader.
    function test_Hour_OnThePool_WaivesTheHoldersShareOnly() public {
        address token = _launch(TEAM, 10, 20, 40, nowHour, 0);
        SigmaPool pool = _graduate(token);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour(), "fixture: inside the hour");
        // The whole bonding phase ran inside the hour: the holders accrued
        // NOTHING on the curve, the team wallet and the creator accrued their
        // shares of every curve trade, the graduating buy included.
        assertEq(_m(token).claimable(token), 0, "curve: no holders accrual inside the hour");
        assertGt(_m(token).claimable(TEAM), 0, "curve: the team wallet was paid inside the hour");
        assertGt(_m(token).claimable(CREATOR), 0, "curve: and so was the dev");

        uint256 poolFee = _poolFee(pool, SPEND);
        uint256 waived = _poolShare(pool, poolFee, 40);
        (uint256 qOut, uint256 qFee) = pool.quoteSwapQuoteForToken(SPEND);
        assertEq(qFee, poolFee - waived, "quote: the fee the buyer keeps paying");

        uint256 before = TRADER.balance;
        vm.prank(TRADER);
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, ATTACKER, type(uint256).max);
        assertEq(out, qOut, "the fill is the quoted fill, priced on the full fee");
        assertEq(before - TRADER.balance, SPEND - waived, "the buyer got the holders' 40 of 70 back");
        assertEq(pool.claimable(token), 0, "nothing for the holders in the hour");
        assertEq(pool.claimable(TEAM), _poolShare(pool, poolFee, 10), "the team wallet IS paid in the hour");
        assertEq(pool.claimable(CREATOR), _poolDev(pool, poolFee, 10, 40), "and so is the dev");
        assertEq(pool.claimable(ATTACKER), 0);
        assertEq(pool.claimable(TREASURY), _poolHouse(pool, poolFee), "house: its own 40, to the wei");
        assertEq(
            pool.totalClaimable(),
            pool.claimable(TEAM) + pool.claimable(CREATOR) + pool.claimable(TREASURY),
            "the ledger is exactly the three open claims"
        );
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent after the refund");
    }

    /* ── 4. the record is the curve's and the creator's, not the pool's ──── */

    /// There is no setter on the pool and none on the curve: the split a pool
    /// reads is the one written in the create, and a second market's record
    /// cannot leak into the first's.
    function test_ThePoolReadsItsOwnMarketsRecord_AndNothingCanRewriteIt() public {
        address a = _launch(TEAM, 10, 20, 40, farHour, 0);
        address b = _launch(address(0), 0, 70, 0, NO_HOUR, 0);
        SigmaPool poolA = _graduate(a);
        SigmaPool poolB = _graduate(b);
        (address teamA, uint16 teamBpsA, uint16 holdersA) = poolA.launchSplit();
        (address teamB, uint16 teamBpsB, uint16 holdersB) = poolB.launchSplit();
        assertEq(teamA, TEAM);
        assertEq(uint256(teamBpsA), 10);
        assertEq(uint256(holdersA), 40);
        assertEq(teamB, address(0));
        assertEq(uint256(teamBpsB) + holdersB, 0);
        // The curve's record is the pool's record, field for field.
        (address cTeam, uint16 cTeamBps, , uint16 cHolders, ) = _m(a).splits(a);
        assertEq(teamA, cTeam);
        assertEq(uint256(teamBpsA), uint256(cTeamBps));
        assertEq(uint256(holdersA), uint256(cHolders));
        // And each market answers for its own token only: B's market cannot
        // be asked for A's record.
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        _m(b).splits(a);
    }
}
