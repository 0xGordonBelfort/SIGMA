// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaFeeSplit} from "../../contracts/evm/SigmaFeeSplit.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// The EVM Tier 1 split, pinned on both surfaces: 70 creator / 20 lp / 40
/// Sigma, totalling 130 bps — and the creator's 70 DIVIDED three ways by the
/// launch's own split (docs/fee-split-pivot-2026-10-11.md §6.6): `teamBps` to
/// a team wallet, `devBps` to the creator (or their Big Red vault),
/// `holdersBps` reflected to the token's holders, summing to 70, each cut as a
/// RATIO of the leg (`leg × share / 70`, team and holders floored, dev the
/// remainder).
///
/// ⚠️ WHAT MOVED IN THE PIVOT, AND WHAT DID NOT. The trader still pays 1.30%
/// and Sigma still takes its own 40 of it — those are the two numbers every
/// test here holds still across every split. What moved is the creator leg:
/// it is 70 as ONE constant now (it was 60 + a 10 bps REFERRAL_FEE_BPS, the
/// §1.6 "slice" named after the launch through `setLaunchReferral`), and it is
/// divided per launch rather than by a fixed fold. Cashback — the binary
/// "redirect the leg to the trader" kind — is gone with it; nothing was
/// deployed on either.
///
/// The per-trade argument survives on buy/sell for selector compatibility and
/// is ignored; test_retired_referrer_argument_is_inert proves it cannot move a
/// wei. SigmaPool reads the same split by staticcall; its own regression suite
/// is test/evm/PoolUnreferredSplit.t.sol, and the handover is
/// test/evm/ReferralSurvivesGraduation.t.sol.
///
/// ⚠️ THESE LIVE OUTSIDE contracts/evm ON PURPOSE. scripts/evm/compile.mjs
/// compiles EVERY .sol under contracts/evm recursively, and its import
/// resolver knows only node_modules — it cannot resolve forge-std, so a test
/// file under contracts/evm breaks the production compile and every harness
/// and attestation downstream of it. The exhaustive walk is deliberate
/// anti-shadowing (compile.mjs:154); do not add an exclusion to it.
///
/// ⚠️ USE vm.getBlockTimestamp(), NEVER block.timestamp, IN A TEST THAT WARPS.
/// This repo builds with via_ir and the IR pipeline hoists `block.timestamp`
/// out of a sequence of reads, so every warp after the first appears to land on
/// the same second. See TradingStartsAt.t.sol for the full note.
///
/// ── PORTED TO THE PER-TOKEN VENUE ──
/// Runs against SigmaLaunchFactory (creates, constants, the split refusals) +
/// one SigmaMarket per token (trading, `claimable`, `markets`, `splits`) +
/// SigmaMarketLens (the sell quote). `claimable` is PER MARKET now: a
/// single-market assertion reads that market's book (`_claimable`), and the
/// two tests whose arithmetic accumulates a recipient across several markets
/// read the sum over every market the factory registered (`_claimableAll`),
/// so their expectations are unchanged.
contract FeeSplitTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaMarketLens internal lens;
    SigmaGoldFactory internal goldFactory;
    SigmaBigRedFactory internal bigRedFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TRADER = address(0x7AADE);
    /// The team wallet — the launch partner, named in the create.
    address internal constant TEAM = address(0xBEEF);
    address internal constant OTHER_CREATOR = address(0xDECAF);
    address internal constant STRANGER = address(0x57);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;
    /// "No Golden Hour" — required when holdersBps == 0.
    uint8 internal constant NO_HOUR = 255;

    /// The swap the pool's realised-split assertion measures. 1e18 * 130 /
    /// 10_000 = 130 * 1e14, so the fee divides by SWAP_FEE_BPS with no
    /// remainder and every leg is a whole multiple of one bps — no dust in
    /// which a mis-routed wei could hide. Asserted, not assumed, at the
    /// measurement.
    uint256 internal constant POOL_SPEND = 1 ether;
    uint256 internal constant POOL_SEED_QUOTE = 10 ether;
    uint256 internal constant POOL_SEED_TOKENS = 1_000_000 ether;

    /// A second well clear of the epoch; the hour is derived from it so an
    /// hour "we are not in" is a fact and not a guess.
    uint256 internal constant T0 = 1_000_000;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        farHour = uint8(((T0 / 1 hours) + 12) % 24);
        goldFactory = new SigmaGoldFactory();
        bigRedFactory = new SigmaBigRedFactory();
        factory = _newFactory(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            100, // graduationFeeBps_, within MAX_FEE_BPS (500)
            false, // snipeTaxToLp_: snipe tax accrues to treasury claimable
            address(bigRedFactory),
            address(new SigmaPoolFactory()) // poolFactory_: required non-zero; nothing here graduates
        );
        vm.prank(AUTHORITY);
        factory.setGoldFactory(address(goldFactory));
        lens = _lens(factory);
        vm.deal(TRADER, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A market with the given split and the snipe tax warped out of the way.
    /// The team wallet is TEAM whenever there is a team share; the hour is
    /// `farHour` whenever there is a holders share (so nothing here is waived)
    /// and NO_HOUR otherwise, as the create requires.
    function _launch(address creator, uint16 team, uint16 dev, uint16 holders)
        internal
        returns (address token)
    {
        vm.prank(creator);
        token = factory.createLaunchSplit(
            "Test",
            "TST",
            0, // delay 0: this suite measures the fee split, not the clock gate
            holders > 0 ? farHour : NO_HOUR,
            team > 0 ? TEAM : address(0),
            team,
            dev,
            holders,
            0,
            0
        );
        // snipeTaxBps() returns 0 once elapsed >= SNIPE_TAX_WINDOW (3s). Without
        // this warp the 99% opening tax dwarfs the split under test and every
        // expectation below would be measuring the tax, not the fee.
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    function _buy(address token, uint256 amount, address word) internal {
        // Resolved BEFORE the prank: `_mkt` is itself a call (marketOf), and a
        // prank is spent on the next call made.
        SigmaMarket m = _mkt(factory, token);
        vm.prank(TRADER);
        m.buy{value: amount}(token, 1, word, type(uint256).max);
    }

    /// `who`'s balance on `token`'s market — the book a single-market
    /// assertion reads (claimable is per market on this venue).
    function _claimable(address token, address who) internal view returns (uint256) {
        return _mkt(factory, token).claimable(who);
    }

    /// `who`'s balance summed over EVERY market the factory registered — what
    /// the shared curve's single `claimable(who)` was, for the assertions that
    /// accumulate one recipient across several markets.
    function _claimableAll(address who) internal view returns (uint256 total) {
        uint256 n = factory.marketCount();
        for (uint256 i = 0; i < n; i++) {
            total += SigmaMarket(factory.allMarkets(i)).claimable(who);
        }
    }

    /// Sell HALF, so sell()'s clamp to realQuoteReserves stays out of the
    /// comparison — a sole holder's 100% sell is owed one wei more than the
    /// curve holds, a pre-existing quote/sell divergence unrelated to the split.
    /// The fee is the contract's own quote, never re-derived here.
    function _sellHalf(address token) internal returns (uint256 feeCharged) {
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        (, feeCharged) = lens.quoteSell(token, half);
        SigmaMarket m = _mkt(factory, token);
        vm.prank(TRADER);
        IERC20(token).approve(address(m), half);
        vm.prank(TRADER);
        m.sell(token, half, 0, address(0), type(uint256).max);
    }

    /// A LIVE, SEEDED POOL whose token has NO record on its launchpad, so the
    /// pool's split read fails closed to all-dev: CREATOR is the dev recipient
    /// and TREASURY is house. Seeded directly as the launchpad rather than by
    /// driving a market to graduation: the subject is the splitter, not the
    /// handoff (that is ReferralSurvivesGraduation.t.sol).
    ///
    /// The launchpad is a REAL SigmaMarket (a pool's launchpad is its market
    /// on this venue) whose own token is not the pool's: the market refuses
    /// the foreign key (UnknownMarket), the pool's staticcall fails, and the
    /// read is the zero record — the shared curve's "no record" case.
    function _seededPool() internal returns (SigmaPool pool) {
        SigmaLaunchToken poolToken =
            new SigmaLaunchToken("Pool Split", "PSPLT", POOL_SEED_TOKENS, CREATOR, address(this));
        vm.prank(OTHER_CREATOR);
        address hostToken = factory.createLaunchSplit("Host", "HOST", 0, NO_HOUR, address(0), 0, 70, 0, 0, 0);
        address host = address(_mkt(factory, hostToken));
        pool = new SigmaPool(host, address(poolToken), CREATOR, TREASURY, address(0));
        poolToken.transfer(address(pool), POOL_SEED_TOKENS);
        vm.deal(address(pool), POOL_SEED_QUOTE);
        vm.prank(host);
        pool.seed(POOL_SEED_QUOTE, POOL_SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
    }

    /// `markets` is public, so this reads its 18-element getter tuple.
    /// lpFeeReserve is index 7 and protocolFeeReserve index 8 — BOTH uint256,
    /// so transposing them would not raise a type error; test_split_10_20_40
    /// re-derives `realQuote` (index 4) as the alignment guard that a silent
    /// transposition would trip.
    ///
    /// ⚠️ STILL 18, AND THE SPLIT DID NOT MAKE IT 19. The split lives in the
    /// `splits` mapping rather than in `Market`, for the reason the field's own
    /// comment gives: this destructure and its twins in SigmaGold.t.sol and
    /// SigmaBigRed.t.sol bind at EXACT ARITY, so a nineteenth component stops
    /// them compiling.
    function _reserves(address token)
        internal
        view
        returns (uint256 lpRes, uint256 protoRes, uint256 realQuote)
    {
        ( , , , , realQuote, , , lpRes, protoRes, , , , , , , , , ) = _mkt(factory, token).markets(token);
    }

    /* ── the legs, as the contract itself cuts them ──────────────────────── */
    //
    // ⚠️ ONE PLACE IN THIS FILE MAY NAME A FEE FIGURE AS A LITERAL, AND IT IS
    // test_assert_three_term BELOW — THE ANCHOR. Everywhere else the
    // expectation is derived through these helpers, so a constant that moves
    // fails in the anchor, once, by name, instead of failing a dozen tests
    // whose arithmetic has quietly become a second implementation of
    // `_routeFee`.
    //
    // ⚠️ THE SHARES ARE CUT FROM THE LEG, NOT FROM THE FEE. `_routeFee` floors
    // the leg from the fee ONCE (`fee × 70 / 130`), then floors team and
    // holders as shares OF THAT LEG (`leg × share / 70`) and gives the dev the
    // remainder. `fee × share / 130` is a different floor at some amounts, and
    // "to the wei" is the whole claim of this suite.

    function _fee(uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the shared feeCut does since review fix EVM-10.
        return _feeCut(amount, factory.TRADE_FEE_BPS());
    }

    /// The whole creator leg, 70 bps of the fee.
    function _leg(uint256 fee) internal view returns (uint256) {
        return (fee * factory.CREATOR_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    /// `share` bps of the leg — the team and holders cuts.
    function _share(uint256 fee, uint16 share) internal view returns (uint256) {
        return (_leg(fee) * share) / factory.CREATOR_FEE_BPS();
    }

    /// The dev cut: the leg less the two floored shares (the dust lands here).
    function _dev(uint256 fee, uint16 team, uint16 holders) internal view returns (uint256) {
        return _leg(fee) - _share(fee, team) - _share(fee, holders);
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * factory.LP_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    /// Sigma's leg, as the REMAINDER the contract actually accrues rather than
    /// as its own floored division — that is what `_routeFee` books, and the
    /// difference is where stranded dust would hide. Independent of the split
    /// by construction, which is precisely why Sigma cannot notice one.
    function _treasuryRemainder(uint256 fee) internal view returns (uint256) {
        return fee - _leg(fee) - _lp(fee);
    }

    function _splitOf(address token)
        internal
        view
        returns (address wallet, uint16 team, uint16 dev, uint16 holders, uint8 hour)
    {
        (wallet, team, dev, holders, hour) = _mkt(factory, token).splits(token);
    }

    /* ── 1. THE ANCHOR ───────────────────────────────────────────────────── */

    /// The constants, pinned to absolute values on both Tier 1 surfaces. A
    /// sum-only check is not enough: 70 / 20 / 40 and 50 / 20 / 60 both sum to
    /// 130 — and the second is Solana's split, so these absolute pins are the
    /// one thing standing between a "harmonised" constant and a green suite.
    ///
    /// ⚠️ DO NOT "RE-DERIVE" THIS TEST FROM THE CONSTANTS. Every other test in
    /// this file reads its figures from the contract, which means none of them
    /// can tell 70/20/40 from 60/20/50 — both are internally consistent and
    /// both sum to 130. This test is the only thing in the suite that knows
    /// what the numbers are SUPPOSED to be.
    ///
    /// ⚠️ THREE TERMS NOW. The anchor used to pin 60/20/10/40 and a creator
    /// LEG of 60 + 10; the pivot made the leg the single 70 and the partner's
    /// share a per-launch ratio of it, so there is no fourth constant to pin —
    /// and a REFERRAL_FEE_BPS reappearing on either contract would be the
    /// retired model returning.
    function test_assert_three_term() public {
        assertEq(uint256(factory.CREATOR_FEE_BPS()), 70, "curve creator leg, gross");
        assertEq(uint256(factory.LP_FEE_BPS()), 20, "curve lp");
        assertEq(uint256(factory.TREASURY_FEE_BPS()), 40, "curve treasury");
        assertEq(uint256(factory.TRADE_FEE_BPS()), 130, "curve total");
        assertEq(
            uint256(factory.CREATOR_FEE_BPS()) + factory.LP_FEE_BPS() + factory.TREASURY_FEE_BPS(),
            uint256(factory.TRADE_FEE_BPS()),
            "curve legs must sum to the total"
        );
        assertEq(uint256(factory.NO_GOLD_HOUR()), 255, "the no-hour sentinel");

        // THE SECOND HALF OF THE ANCHOR: the helpers every other test derives
        // through must reproduce these same absolute figures. A fee of exactly
        // TRADE_FEE_BPS wei divides by TRADE_FEE_BPS with no remainder, so each
        // leg comes out as its own bps number, and a leg of exactly 70 makes
        // each share its own bps number too — the split is readable as the
        // model itself: 70 leg = 10 team + 20 dev + 40 holders, 20 LP, 40 Sigma.
        uint256 unitFee = 130;
        assertEq(_leg(unitFee), 70, "helper: the creator leg");
        assertEq(_lp(unitFee), 20, "helper: the LP leg");
        assertEq(_treasuryRemainder(unitFee), 40, "helper: Sigma's remainder");
        assertEq(_share(unitFee, 10), 10, "helper: a 10 bps team share of the leg");
        assertEq(_share(unitFee, 40), 40, "helper: a 40 bps holders share of the leg");
        assertEq(_dev(unitFee, 10, 40), 20, "helper: the dev remainder of a 10/20/40 split");
        assertEq(_share(unitFee, 70), 70, "helper: a 70 bps share is the whole leg");
        assertEq(_dev(unitFee, 0, 0), 70, "helper: the all-dev split keeps the whole leg");
        assertEq(_fee(10_000), 130, "helper: the rate on a round 1.0 of quote");

        // The pool is the other Tier 1 surface and carries the same three-term
        // guard in its constructor, so a successful deploy is itself the
        // assertion — at the old four terms it reverts with FeeSplitMismatch.
        SigmaPool pool = new SigmaPool(address(factory), address(0xDEAD), CREATOR, TREASURY, address(0));
        assertEq(uint256(pool.CREATOR_FEE_BPS()), 70, "pool creator leg");
        assertEq(uint256(pool.LP_FEE_BPS()), 20, "pool lp");
        assertEq(uint256(pool.HOUSE_FEE_BPS()), 40, "pool house");
        assertEq(uint256(pool.SWAP_FEE_BPS()), 130, "pool total");

        // ⚠️ AND WHAT THE POOL ACTUALLY PAYS — THE FOUR LINES ABOVE ARE
        // DECLARATIONS. A constant pin cannot see a payout; only a measured
        // one can. This pool's token has no record on the curve, so the split
        // read fails closed to all-dev and the realised split must be the
        // model's defaults exactly: creator 70, Sigma 40, LP 20 of a 130.
        // Derived, never literal: `unit` is one bps of the fee.
        SigmaPool live = _seededPool();
        uint256 poolFee = (POOL_SPEND * live.SWAP_FEE_BPS()) / live.BPS_DENOMINATOR();
        assertEq(poolFee % live.SWAP_FEE_BPS(), 0, "fixture: the pool fee divides by 130 exactly");
        uint256 unit = poolFee / live.SWAP_FEE_BPS();
        uint256 reserveBefore = live.reserveQuote();
        vm.prank(TRADER);
        live.swapQuoteForToken{value: POOL_SPEND}(0, address(0), type(uint256).max);
        assertEq(
            live.claimable(CREATOR),
            unit * live.CREATOR_FEE_BPS(),
            "pool, no record: the creator REALISES the whole 70 bps leg"
        );
        assertEq(
            live.claimable(TREASURY),
            unit * live.HOUSE_FEE_BPS(),
            "pool: Sigma REALISES exactly HOUSE_FEE_BPS"
        );
        assertEq(
            live.reserveQuote() - reserveBefore - (POOL_SPEND - poolFee),
            unit * live.LP_FEE_BPS(),
            "pool: the LP leg went to the reserve"
        );

        // Curve and pool are the same token's fee schedule before and after
        // graduation. A trader must not see the rate change underneath them.
        assertEq(
            uint256(pool.SWAP_FEE_BPS()),
            uint256(factory.TRADE_FEE_BPS()),
            "curve and pool totals must match"
        );
        assertEq(
            uint256(pool.CREATOR_FEE_BPS()),
            uint256(factory.CREATOR_FEE_BPS()),
            "both surfaces divide the same 70 bps leg"
        );
    }

    /* ── 2. the four canonical splits, to the wei ────────────────────────── */

    /// 10 / 20 / 40 (team / dev / holders): every one of the three shares
    /// non-zero, so every destination is exercised on one trade. The team
    /// wallet takes 10 bps of the leg, the token (a SigmaGoldToken, since
    /// holders > 0) 40, the creator the 20 remainder; LP and Sigma are exactly
    /// what any market accrues.
    function test_split_10_20_40_buy_to_the_wei() public {
        address token = _launch(CREATOR, 10, 20, 40);
        _buy(token, SPEND, address(0));

        uint256 fee = _fee(SPEND);
        assertEq(_claimable(token, TEAM), _share(fee, 10), "team: 10 bps of the leg");
        assertEq(_claimable(token, token), _share(fee, 40), "holders: 40 bps of the leg, to the token");
        assertEq(_claimable(token, CREATOR), _dev(fee, 10, 40), "dev: the 20 remainder of the leg");
        assertEq(
            _claimable(token, TEAM) + _claimable(token, token) + _claimable(token, CREATOR),
            _leg(fee),
            "the three shares reconstitute the leg, to the wei"
        );

        (uint256 lpRes, uint256 protoRes, uint256 realQuote) = _reserves(token);
        assertEq(lpRes, _lp(fee), "lp leg held for graduation");
        assertEq(protoRes, _treasuryRemainder(fee), "treasury takes its own 40, net of nothing");
        // The remainder equals TREASURY_FEE_BPS as its own floored division —
        // stated as a second, independent expression of Sigma's leg, because a
        // remainder absorbs any wei a sibling leg mis-cut.
        assertEq(
            protoRes,
            (fee * factory.TREASURY_FEE_BPS()) / factory.TRADE_FEE_BPS(),
            "and TREASURY_FEE_BPS is what that remainder equals"
        );
        // Tuple-alignment guard — see _reserves.
        assertEq(realQuote, SPEND - fee, "curve received the post-fee amount");
        assertEq(_leg(fee) + lpRes + protoRes, fee, "legs must reconstitute the fee");
        // The treasury leg is HELD to graduation, unlike the three shares of
        // the creator leg, which are paid live.
        assertEq(_claimable(token, TREASURY), 0, "treasury leg is held, not credited");
        // The token behind a holders share is Gold, with the hour as chosen.
        assertEq(uint256(SigmaGoldToken(payable(token)).goldHourUtc()), uint256(farHour));
    }

    /// 0 / 70 / 0: the creator keeps everything. The token is PLAIN (no
    /// holders share, no Gold factory call), nothing is credited to anyone
    /// else, and the record says so.
    function test_split_0_70_0_all_to_the_creator() public {
        address token = _launch(CREATOR, 0, 70, 0);
        _buy(token, SPEND, address(0));

        uint256 fee = _fee(SPEND);
        assertEq(_claimable(token, CREATOR), _leg(fee), "the creator takes the whole leg");
        assertEq(_claimable(token, TEAM), 0, "no team share");
        assertEq(_claimable(token, token), 0, "no holders share");
        assertEq(_claimable(token, address(0)), 0, "nothing credited to the zero address");
        ( , uint256 protoRes, ) = _reserves(token);
        assertEq(protoRes, _treasuryRemainder(fee), "Sigma is whole at 40");
        (address wallet, uint16 t, uint16 d, uint16 h, uint8 hour) = _splitOf(token);
        assertEq(wallet, address(0));
        assertEq(uint256(t), 0);
        assertEq(uint256(d), 70);
        assertEq(uint256(h), 0);
        assertEq(uint256(hour), uint256(NO_HOUR), "no holders share, no hour");
    }

    /// 35 / 35 / 0: two shares, no holders. The team wallet and the creator
    /// take the same floored half of the leg, and whatever wei the floor
    /// drops lands with the creator, never anywhere else.
    function test_split_35_35_0_team_and_creator_halve_the_leg() public {
        address token = _launch(CREATOR, 35, 35, 0);
        _buy(token, SPEND, address(0));

        uint256 fee = _fee(SPEND);
        assertEq(_claimable(token, TEAM), _share(fee, 35), "team: 35 bps of the leg");
        assertEq(_claimable(token, CREATOR), _dev(fee, 35, 0), "creator: the remainder");
        assertGe(_claimable(token, CREATOR), _claimable(token, TEAM), "dust lands with the creator");
        assertEq(_claimable(token, token), 0, "no holders share");
        assertEq(_claimable(token, TEAM) + _claimable(token, CREATOR), _leg(fee), "the leg, conserved");
        ( , uint256 protoRes, ) = _reserves(token);
        assertEq(protoRes, _treasuryRemainder(fee), "Sigma is whole at 40");
    }

    /// 0 / 0 / 70: the whole leg reflects. The token holds it all, the creator
    /// is paid nothing as creator, and `_share(70)` IS the leg — the
    /// pre-pivot Gold launch, expressed as a split.
    function test_split_0_0_70_whole_leg_to_the_holders() public {
        address token = _launch(CREATOR, 0, 0, 70);
        _buy(token, SPEND, address(0));

        uint256 fee = _fee(SPEND);
        assertEq(_claimable(token, token), _leg(fee), "the token holds the whole leg");
        assertEq(_claimable(token, token), _share(fee, 70), "a 70 bps share is the leg");
        assertEq(_claimable(token, CREATOR), 0, "the creator is paid nothing as creator");
        assertEq(_claimable(token, TEAM), 0, "no team share");
        ( , uint256 protoRes, ) = _reserves(token);
        assertEq(protoRes, _treasuryRemainder(fee), "Sigma is whole at 40");
    }

    /// The sell path routes through the same splitter, so every share must
    /// behave identically there. Guards against reading the split in buy
    /// alone — which would compile, pass every test above, and silently hand
    /// the creator the partner's share on every sell.
    function test_sell_path_routes_every_split() public {
        uint16[3][4] memory splits = [[uint16(10), 20, 40], [uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        for (uint256 i = 0; i < splits.length; i++) {
            (uint16 t, uint16 d, uint16 h) = (splits[i][0], splits[i][1], splits[i][2]);
            address token = _launch(CREATOR, t, d, h);
            _buy(token, SPEND, address(0));
            uint256 teamBefore = _claimable(token, TEAM);
            uint256 tokenBefore = _claimable(token, token);
            uint256 creatorBefore = _claimable(token, CREATOR);
            ( , uint256 protoBefore, ) = _reserves(token);

            uint256 sellFee = _sellHalf(token);
            assertGt(sellFee, 0, "fixture: the sell charges a fee");

            assertEq(_claimable(token, TEAM) - teamBefore, _share(sellFee, t), "sell: team share");
            assertEq(_claimable(token, token) - tokenBefore, _share(sellFee, h), "sell: holders share");
            assertEq(_claimable(token, CREATOR) - creatorBefore, _dev(sellFee, t, h), "sell: dev share");
            ( , uint256 protoAfter, ) = _reserves(token);
            assertEq(protoAfter - protoBefore, _treasuryRemainder(sellFee), "sell: Sigma's own 40");
        }
    }

    /// THE PROPERTY THE PIVOT IS ABOUT: Sigma's leg and the LP's are functions
    /// of the fee alone. Four identical trades on four markets that differ
    /// ONLY in their split must hold the same protocol and LP reserves TO THE
    /// WEI — and the three shares must come to the same 70 bps leg every time.
    ///
    /// Derived from four live markets rather than from arithmetic, because the
    /// arithmetic is what is under test: `treasuryCut = fee - creatorLeg -
    /// lpCut` is identical across splits only while the split divides the leg
    /// and nothing else, and a cut that leaked a wei into or out of the
    /// remainder would pass every single-market assertion above.
    function test_sigma_and_lp_identical_across_splits() public {
        uint16[3][4] memory splits = [[uint16(10), 20, 40], [uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        uint256 protoRef;
        uint256 lpRef;
        uint256 legRef;
        for (uint256 i = 0; i < splits.length; i++) {
            // A fresh creator per market, so the leg's shares stay separable.
            address creator = address(uint160(0xC0DE0 + i));
            address token = _launch(creator, splits[i][0], splits[i][1], splits[i][2]);
            _buy(token, SPEND, address(0));
            (uint256 lpRes, uint256 protoRes, ) = _reserves(token);
            uint256 leg = _claimable(token, creator) + _claimable(token, token) + _claimable(token, TEAM);
            // Per-market books on this venue: TEAM's balance here is this
            // market's share alone (legRef is taken from market 0 only).
            if (i == 0) {
                protoRef = protoRes;
                lpRef = lpRes;
                legRef = leg;
                assertGt(protoRes, 0, "fixture: the trades actually accrued");
            } else {
                assertEq(protoRes, protoRef, "Sigma's leg must not notice the split");
                assertEq(lpRes, lpRef, "nor must the LP's");
            }
        }
        // The leg: team + holders + dev across ALL four markets is 4 legs. TEAM
        // was paid on markets 0 and 2 (10 + 35 of 70); the tokens and creators
        // the rest — so the grand total is exactly four whole legs. Each
        // recipient is summed over every market's book (claimable is per
        // market), which is what the shared curve's one ledger held.
        uint256 fee = _fee(SPEND);
        uint256 grand = _claimableAll(TEAM);
        for (uint256 i = 0; i < 4; i++) {
            grand += _claimableAll(address(uint160(0xC0DE0 + i)));
        }
        // the two Gold tokens' holders shares are read from the markets
        // (allMarkets lists MARKET addresses now; the key is each one's token)
        grand += _claimableAll(SigmaMarket(factory.allMarkets(0)).token()) + _claimableAll(SigmaMarket(factory.allMarkets(3)).token());
        assertEq(grand, 4 * _leg(fee), "four markets, four whole legs, however divided");
        assertEq(legRef, _leg(fee), "and each market's shares sum to one leg");
    }

    /// The trader pays 1.30% whatever the split. Stated from the trader's own
    /// balance rather than from the legs, because "never on top" is a claim
    /// about what the trader is charged, not about how the charge is divided.
    function test_trader_pays_the_same_whatever_the_split() public {
        uint16[3][4] memory splits = [[uint16(10), 20, 40], [uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        for (uint256 i = 0; i < splits.length; i++) {
            address token = _launch(CREATOR, splits[i][0], splits[i][1], splits[i][2]);
            uint256 before = TRADER.balance;
            _buy(token, SPEND, address(0));
            assertEq(before - TRADER.balance, SPEND, "the split is not a charge on the trader");
        }
    }

    /* ── 3. the record ───────────────────────────────────────────────────── */

    /// `splits(token)` returns the record as written — the shape the client
    /// ABI literal and SigmaPool's staticcall both decode.
    function test_splits_getter_is_the_record() public {
        address token = _launch(CREATOR, 10, 20, 40);
        (address wallet, uint16 t, uint16 d, uint16 h, uint8 hour) = _splitOf(token);
        assertEq(wallet, TEAM);
        assertEq(uint256(t), 10);
        assertEq(uint256(d), 20);
        assertEq(uint256(h), 40);
        assertEq(uint256(hour), uint256(farHour));
        // A market that does not exist has NO record: the factory registers
        // nothing for it, and a market asked for any key but its own token
        // refuses (UnknownMarket) — so a pool's staticcall fails and reads the
        // zero record, which every reader treats as all-dev — the pool's
        // fail-closed default. (On the shared curve this was a zero tuple
        // returned for the unknown key; one contract per token makes it a
        // refusal, which the pool decodes identically.)
        assertEq(factory.marketOf(address(0xDEAD)), address(0), "no market for an unknown token");
        SigmaMarket m = _mkt(factory, token);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.splits(address(0xDEAD));
        (bool ok,) = address(m).staticcall(abi.encodeWithSignature("splits(address)", address(0xDEAD)));
        assertFalse(ok, "the foreign-key read fails, so the pool falls back to the zero record");
    }

    /// The event carries the split, beside the plain MarketCreated every
    /// indexer already reads.
    function test_event_carries_the_split() public {
        vm.recordLogs();
        address token = _launch(CREATOR, 10, 20, 40);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("LaunchSplitSet(address,address,address,uint16,uint16,uint16,uint8)");
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] != sig) continue;
            found = true;
            assertEq(logs[i].emitter, address(factory), "event: emitted by the factory");
            assertEq(address(uint160(uint256(logs[i].topics[1]))), token, "event: token");
            assertEq(address(uint160(uint256(logs[i].topics[2]))), CREATOR, "event: creator");
            assertEq(address(uint160(uint256(logs[i].topics[3]))), TEAM, "event: team wallet");
            (uint16 t, uint16 d, uint16 h, uint8 hour) =
                abi.decode(logs[i].data, (uint16, uint16, uint16, uint8));
            assertEq(uint256(t), 10);
            assertEq(uint256(d), 20);
            assertEq(uint256(h), 40);
            assertEq(uint256(hour), uint256(farHour));
        }
        assertTrue(found, "LaunchSplitSet was emitted");
    }

    /* ── 4. the refusals ─────────────────────────────────────────────────── */

    function test_refuses_a_sum_that_is_not_the_leg() public {
        vm.startPrank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.createLaunchSplit("X", "X", 0, farHour, TEAM, 10, 20, 30, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.createLaunchSplit("X", "X", 0, farHour, TEAM, 10, 20, 50, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, address(0), 0, 0, 0, 0, 0);
        // uint16 overflow cannot sneak past the sum: 65535 + 65535 + 70 ≠ 70.
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, TEAM, 65535, 65535, 70, 0, 0);
        vm.stopPrank();
        assertEq(factory.launchCount(), 0, "a refused launch leaves no market behind");
    }

    /// The wallet and the share come together or not at all; and the creator
    /// cannot be their own team wallet.
    function test_refuses_the_wallet_rule() public {
        vm.startPrank(CREATOR);
        // a team share with no wallet
        vm.expectRevert(SigmaFeeSplit.SplitTeamWalletRequired.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, address(0), 10, 60, 0, 0, 0);
        // a wallet with no team share
        vm.expectRevert(SigmaFeeSplit.SplitTeamWalletRequired.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, TEAM, 0, 70, 0, 0, 0);
        // the creator naming themselves
        vm.expectRevert(SigmaFeeSplit.SelfReferral.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, CREATOR, 10, 60, 0, 0, 0);
        vm.stopPrank();
        assertEq(factory.launchCount(), 0);
    }

    /// `holdersBps > 0` needs a real hour; `holdersBps == 0` needs the sentinel.
    function test_refuses_the_hour_rule() public {
        vm.startPrank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, 24, address(0), 0, 30, 40, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, NO_HOUR, address(0), 0, 30, 40, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, 5, address(0), 0, 70, 0, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, 0, address(0), 0, 70, 0, 0, 0);
        // the boundaries that are allowed
        address a = factory.createLaunchSplit("A", "A", 0, 0, address(0), 0, 30, 40, 0, 0);
        address b = factory.createLaunchSplit("B", "B", 0, 23, address(0), 0, 30, 40, 0, 0);
        vm.stopPrank();
        assertEq(uint256(SigmaGoldToken(payable(a)).goldHourUtc()), 0);
        assertEq(uint256(SigmaGoldToken(payable(b)).goldHourUtc()), 23);
    }

    /// Big Red redirects the dev share only, so a launch with no dev share
    /// cannot have a vault — and one with a dev share can, beside any split.
    function test_refuses_big_red_without_a_dev_share() public {
        vm.startPrank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.BigRedNothingToRedirect.selector);
        factory.createLaunchSplit("X", "X", 0, farHour, address(0), 0, 0, 70, 5000, 0);
        vm.expectRevert(SigmaFeeSplit.BigRedNothingToRedirect.selector);
        factory.createLaunchSplit("X", "X", 0, farHour, TEAM, 30, 0, 40, 5000, 0);
        address ok = factory.createLaunchSplit("OK", "OK", 0, NO_HOUR, TEAM, 35, 35, 0, 5000, 0);
        vm.stopPrank();
        ( , , , , , , , , , , , address vault, , , , , , ) = _mkt(factory, ok).markets(ok);
        assertTrue(vault != address(0), "a vault beside a team share");
    }

    /// A holders share needs the Gold factory; nothing else does.
    function test_gold_factory_required_only_for_a_holders_share() public {
        SigmaLaunchFactory bare = _newFactory(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(new SigmaPoolFactory())
        );
        vm.startPrank(CREATOR);
        bare.createLaunchSplit("P", "P", 0, NO_HOUR, TEAM, 35, 35, 0, 0, 0);
        vm.expectRevert(SigmaMarket.ZeroAddress.selector);
        bare.createLaunchSplit("G", "G", 0, farHour, address(0), 0, 0, 70, 0, 0);
        vm.stopPrank();
        assertEq(bare.launchCount(), 1, "a refused Gold launch leaves no plain market behind");
    }

    /* ── 5. the retired per-trade argument ───────────────────────────────── */

    /// THE RETIRED ARGUMENT CANNOT MOVE A WEI. Three trades differing only in
    /// what is passed as `referrer` — the zero address, the trader's own
    /// address (the old self-referral dodge), and a stranger — must produce
    /// identical books on a market WITH a team wallet: the wallet is paid, the
    /// word is not.
    function test_retired_referrer_argument_is_inert() public {
        uint256 fee = _fee(SPEND);
        address[3] memory passed = [address(0), TRADER, STRANGER];
        for (uint256 i = 0; i < passed.length; i++) {
            address token = _launch(CREATOR, 10, 20, 40);
            _buy(token, SPEND, passed[i]);

            ( , uint256 protoRes, ) = _reserves(token);
            assertEq(protoRes, _treasuryRemainder(fee), "Sigma whole whatever was passed");
            assertEq(_claimableAll(TRADER), 0, "the trader is paid nothing");
            assertEq(_claimableAll(STRANGER), 0, "the stranger is paid nothing");
            assertEq(_claimableAll(TEAM), _share(fee, 10) * (i + 1), "the team wallet is paid every time");
            assertEq(_claimableAll(CREATOR), _dev(fee, 10, 40) * (i + 1), "and so is the creator");
        }
    }
}
