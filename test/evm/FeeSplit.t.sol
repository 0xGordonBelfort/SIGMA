// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";

/// The EVM Tier 1 split, pinned on both surfaces: 70 creator / 20 lp / 40
/// Sigma, totalling 130 bps, with the 10 bps referral a SLICE OF the creator's
/// 70 rather than a leg beside it.
///
/// ⚠️ WHAT MOVED IN §1.6, AND WHAT DID NOT. The arithmetic did not move: the
/// four constants are where they were and the trader pays 1.30%. WHO the slice
/// is paid to did. It used to name a referrer PER TRADE, with two unpayable
/// cases that landed in different places — address(0) folded the slice into
/// the treasury REMAINDER (Sigma taking 0.50% on that trade) and a
/// self-referral returned it to the creator. Both are gone. The creator names
/// ONE partner at creation through `setLaunchReferral`; every curve trade pays
/// the slice there, or leaves it with the creator if none was named, and
/// Sigma's 40 is a function of the fee ALONE. That last property is the one
/// this file exists to pin — see test_sigma_leg_identical_with_and_without.
///
/// The per-trade argument survives on buy/sell for selector compatibility and
/// is ignored; test_retired_referrer_argument_is_inert proves it cannot move a
/// wei. SigmaPool keeps the per-trade word — the right model on an AMM, where
/// the creator's team wallet is passed by the client rather than stored.
///
/// ⚠️ THE POOL'S address(0) ARM WAS THE SAME DEFECT, AND IT SURVIVED HERE
/// LONGER. The curve stopped folding the slice into Sigma's remainder in
/// §1.6; the pool went on doing it, so every unreferred swap — which is every
/// swap on an undelegated pool — realised Sigma 50 and the creator 60. This
/// file could not see it, because its pool coverage was five assertions about
/// CONSTANTS. test_assert_four_term now also MEASURES one unreferred swap, and
/// test/evm/PoolUnreferredSplit.t.sol is the pool's full regression suite.
///
/// ⚠️ THESE LIVE OUTSIDE contracts/evm ON PURPOSE. scripts/evm/compile.mjs
/// compiles EVERY .sol under contracts/evm recursively, and its import
/// resolver knows only node_modules — it cannot resolve forge-std, so a test
/// file under contracts/evm breaks the production compile and every harness
/// and attestation downstream of it. The exhaustive walk is deliberate
/// anti-shadowing (compile.mjs:154); do not add an exclusion to it.
contract FeeSplitTest is Test {
    SigmaBondingCurve internal curve;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TRADER = address(0x7AADE);
    address internal constant PARTNER = address(0xBEEF);
    address internal constant OTHER_CREATOR = address(0xDECAF);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;

    /// The swap the pool's realised-split assertion measures. 1e18 * 130 /
    /// 10_000 = 130 * 1e14, so the fee divides by SWAP_FEE_BPS with no
    /// remainder and every leg is a whole multiple of one bps — no dust in
    /// which a mis-routed wei could hide. Asserted, not assumed, at the
    /// measurement.
    uint256 internal constant POOL_SPEND = 1 ether;
    uint256 internal constant POOL_SEED_QUOTE = 10 ether;
    uint256 internal constant POOL_SEED_TOKENS = 1_000_000 ether;

    function setUp() public {
        curve = new SigmaBondingCurve(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            100, // graduationFeeBps_, within MAX_FEE_BPS (500)
            false, // snipeTaxToLp_: snipe tax accrues to treasury claimable
            address(0), // bigRedFactory_: never read, createLaunch gates on bps > 0
            address(0) // poolFactory_: never read, nothing here graduates
        );
    }

    /// A fresh market with the snipe tax warped out of the way.
    function _market() internal returns (address token) {
        vm.prank(CREATOR);
        // delay 0: this suite measures the fee split, not the clock gate.
        token = curve.createLaunch("Test", "TST", 0, 0, 0);
        // snipeTaxBps() returns 0 once elapsed >= SNIPE_TAX_WINDOW (3s). Without
        // this warp the 99% opening tax dwarfs the split under test and every
        // expectation below would be measuring the tax, not the fee.
        vm.warp(block.timestamp + 10);
    }

    /// A LIVE, SEEDED POOL — the AMM surface, tradeable, with CREATOR as the
    /// creator-leg recipient and TREASURY as house.
    ///
    /// Seeded directly as the launchpad rather than by driving a market to
    /// graduation: `curve` here is constructed with no poolFactory_ and
    /// nothing in this file graduates, and the subject is the splitter, not the
    /// handoff. The pool reads the amounts from seed()'s ARGUMENTS and its own
    /// balance only as a floor, so both sides are funded first.
    function _seededPool() internal returns (SigmaPool pool) {
        SigmaLaunchToken poolToken =
            new SigmaLaunchToken("Pool Split", "PSPLT", POOL_SEED_TOKENS, CREATOR);
        pool = new SigmaPool(address(curve), address(poolToken), CREATOR, TREASURY);
        poolToken.transfer(address(pool), POOL_SEED_TOKENS);
        vm.deal(address(pool), POOL_SEED_QUOTE);
        vm.prank(address(curve));
        pool.seed(POOL_SEED_QUOTE, POOL_SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
    }

    /// The same market with a launch referral partner named on it.
    function _referredMarket() internal returns (address token) {
        token = _market();
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, PARTNER);
    }

    /// `markets` is public, so this reads its 18-element getter tuple.
    /// lpFeeReserve is index 7 and protocolFeeReserve index 8 — BOTH uint256,
    /// so transposing them would not raise a type error. test_partner_payout
    /// re-derives `realQuote` (index 4) from its own inputs as the alignment
    /// guard that a silent transposition would trip.
    function _reserves(address token)
        internal
        view
        returns (uint256 lpRes, uint256 protoRes, uint256 realQuote)
    {
        // ⚠️ STILL 18, AND THE LAUNCH REFERRAL DID NOT MAKE IT 19. The partner
        // lives in the `referralWallet` mapping rather than in `Market`, for the
        // reason the field's own comment gives: this destructure and the twin in
        // SigmaBigRed.t.sol bind at EXACT ARITY, so a nineteenth component stops
        // them compiling. Appending to the struct remains possible — it leaves
        // every index above where it is for the positional readers
        // (src/lib/treasury/report.ts m[8], harness-fee-split.mjs
        // readMarketField) — but it costs a mechanical edit in every suite, and
        // this field had no off-chain reader asking for the tuple.
        ( , , , , realQuote, , , lpRes, protoRes, , , , , , , , , ) = curve.markets(token);
    }

    /* ── the legs, as the contract itself cuts them ──────────────────────── */
    //
    // ⚠️ ONE PLACE IN THIS FILE MAY NAME A FEE FIGURE AS A LITERAL, AND IT IS
    // test_assert_four_term BELOW — THE ANCHOR. Everywhere else the expectation
    // is derived through these helpers, so a constant that moves fails in the
    // anchor, once, by name, instead of failing six tests whose arithmetic has
    // quietly become a second (and now disagreeing) implementation of
    // `_routeFee`. The anchor is what keeps the derivation honest: helpers alone
    // would make every assertion in the file a tautology against whatever the
    // contract happens to say today.
    //
    // ⚠️ FLOOR EACH LEG SEPARATELY, NEVER ONE COMBINED NUMERATOR. `_routeFee`
    // computes creatorCut, lpCut and referralCut as three independent floored
    // divisions of the SAME fee and only then folds the slice back when no
    // partner was named, so `_wholeLeg` must be `_creatorNet + _slice` and not
    // `fee * 70 / 130` — the two differ by a wei at some amounts, and the whole
    // claim of this suite is that the figures match TO THE WEI.

    /// The trade fee on `amount`, at the rate the contract charges.
    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * curve.TRADE_FEE_BPS()) / curve.BPS_DENOMINATOR();
    }

    /// The creator's own share, already NET of the referral slice (§0.1).
    function _creatorNet(uint256 fee) internal view returns (uint256) {
        return (fee * curve.CREATOR_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The 10 bps slice carved OUT OF the creator's leg — never out of Sigma's.
    function _slice(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * curve.LP_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The GROSS creator leg, 70 bps: what an unreferred creator takes alone,
    /// and what a referred market splits into `_creatorNet` and `_slice`.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return _creatorNet(fee) + _slice(fee);
    }

    /// Sigma's leg, as the REMAINDER the contract actually accrues rather than
    /// as its own floored division — that is what `_routeFee` books, and the
    /// difference is where stranded dust would hide. The fold has no effect
    /// here: subtracting creator-net and slice separately is the same number as
    /// subtracting the folded leg, which is precisely why Sigma cannot notice a
    /// partner.
    function _treasuryRemainder(uint256 fee) internal view returns (uint256) {
        return fee - _creatorNet(fee) - _lp(fee) - _slice(fee);
    }

    /// THE ANCHOR. The constants, pinned to absolute values on both Tier 1
    /// surfaces. A sum-only check is not enough: 70 / 20 / 10 / 30 also sums to
    /// 130 — and that is the split this fee model REPLACED, so these absolute
    /// pins are the one thing standing between a half-reverted creator-pays
    /// change and a green suite.
    ///
    /// ⚠️ DO NOT "RE-DERIVE" THIS TEST FROM THE CONSTANTS. Every other test in
    /// this file reads its figures from the contract, which means none of them
    /// can tell 60/20/10/40 from 50/20/10/50 — both are internally consistent
    /// and both sum to 130. This test is the only thing in the suite that knows
    /// what the numbers are SUPPOSED to be, so expressing it as
    /// `assertEq(curve.CREATOR_FEE_BPS(), curve.CREATOR_FEE_BPS())` would leave
    /// the entire file unable to fail.
    function test_assert_four_term() public {
        assertEq(uint256(curve.CREATOR_FEE_BPS()), 60, "curve creator, net of the slice");
        assertEq(uint256(curve.LP_FEE_BPS()), 20, "curve lp");
        assertEq(uint256(curve.REFERRAL_FEE_BPS()), 10, "curve referral slice");
        assertEq(uint256(curve.TREASURY_FEE_BPS()), 40, "curve treasury");
        assertEq(uint256(curve.TRADE_FEE_BPS()), 130, "curve total");
        assertEq(
            uint256(curve.CREATOR_FEE_BPS()) + curve.LP_FEE_BPS() + curve.REFERRAL_FEE_BPS()
                + curve.TREASURY_FEE_BPS(),
            uint256(curve.TRADE_FEE_BPS()),
            "curve legs must sum to the total"
        );
        // THE CREATOR LEG IS 70, AND THAT IS WHAT §1.6 DELEGATES A SLICE OF.
        // Stated separately from the sum above because the sum is satisfied by
        // any four numbers adding to 130 — including a 50/20/10/50 that would
        // move 10 bps from the creator to Sigma without failing a single
        // existing assertion in this file.
        assertEq(
            uint256(curve.CREATOR_FEE_BPS()) + curve.REFERRAL_FEE_BPS(),
            70,
            "creator leg is 70 bps: 60 to the creator plus the 10 bps slice"
        );
        assertLt(
            uint256(curve.REFERRAL_FEE_BPS()),
            uint256(curve.CREATOR_FEE_BPS()),
            "the slice must be smaller than what is left of the leg"
        );

        // THE SECOND HALF OF THE ANCHOR: the helpers every other test derives
        // through must reproduce these same absolute figures. A fee of exactly
        // TRADE_FEE_BPS wei divides by TRADE_FEE_BPS with no remainder, so each
        // leg comes out as its own bps number and the split is readable as the
        // model itself: 60 creator, 10 partner, 20 LP, 40 Sigma, 70 gross
        // creator leg. Without this, a helper rewritten to `fee * 70 / 130` or
        // to a leg that took its share out of Sigma's 40 would move every
        // expectation in the file in lockstep and nothing would fail.
        uint256 unitFee = 130;
        assertEq(_creatorNet(unitFee), 60, "helper: creator net of the slice");
        assertEq(_slice(unitFee), 10, "helper: the referral slice");
        assertEq(_lp(unitFee), 20, "helper: the LP leg");
        assertEq(_treasuryRemainder(unitFee), 40, "helper: Sigma's remainder");
        assertEq(_wholeLeg(unitFee), 70, "helper: the gross creator leg");
        assertEq(_fee(10_000), 130, "helper: the rate on a round 1.0 of quote");

        // The pool is the other Tier 1 surface and carries the same four-term
        // guard in its constructor, so a successful deploy is itself the
        // assertion — at three terms it reverts with FeeSplitMismatch.
        SigmaPool pool = new SigmaPool(address(curve), address(0xDEAD), CREATOR, TREASURY);
        assertEq(uint256(pool.CREATOR_FEE_BPS()), 60, "pool creator");
        assertEq(uint256(pool.LP_FEE_BPS()), 20, "pool lp");
        assertEq(uint256(pool.REFERRAL_FEE_BPS()), 10, "pool referral");
        assertEq(uint256(pool.HOUSE_FEE_BPS()), 40, "pool house");
        assertEq(uint256(pool.SWAP_FEE_BPS()), 130, "pool total");

        // ⚠️ AND WHAT THE POOL ACTUALLY PAYS — THE FIVE LINES ABOVE ARE
        // DECLARATIONS, AND ONE OF THEM WAS NOT HONOURED.
        // `HOUSE_FEE_BPS == 40` passed for the whole life of the defect: the
        // splitter's `referrer == address(0)` arm zeroed the team-wallet slice
        // and house took it through the remainder, so an UNREFERRED swap —
        // every swap, on every pool whose creator has not delegated — realised
        // Sigma 50 and the creator 60 instead of the model's 40 and 70. A
        // constant pin cannot see a payout; only a measured one can. So this
        // file now pins BEHAVIOUR on the surface it names, not just the
        // surface's declarations.
        //
        // Derived, never literal: `unit` is one bps of the fee, so each
        // expectation is `unit * <the pool's own constant>`. The absolute
        // figures stay pinned by the five assertions above, which is what
        // keeps this from being a tautology.
        //
        // The pool's full fee-split regression suite — both arms, the sell
        // path, and house's indifference to the referrer word — is
        // test/evm/PoolUnreferredSplit.t.sol. This block is the minimum that
        // keeps THIS file honest.
        SigmaPool live = _seededPool();
        uint256 poolFee = (POOL_SPEND * live.SWAP_FEE_BPS()) / live.BPS_DENOMINATOR();
        assertEq(poolFee % live.SWAP_FEE_BPS(), 0, "fixture: the pool fee divides by 130 exactly");
        uint256 unit = poolFee / live.SWAP_FEE_BPS();
        uint256 reserveBefore = live.reserveQuote();
        vm.deal(TRADER, POOL_SPEND);
        vm.prank(TRADER);
        live.swapQuoteForToken{value: POOL_SPEND}(0, address(0));
        assertEq(
            live.claimable(CREATOR),
            unit * (uint256(live.CREATOR_FEE_BPS()) + live.REFERRAL_FEE_BPS()),
            "pool, unreferred: the creator REALISES their whole 70 bps leg"
        );
        assertEq(
            live.claimable(TREASURY),
            unit * live.HOUSE_FEE_BPS(),
            "pool, unreferred: Sigma REALISES exactly HOUSE_FEE_BPS, never 50"
        );
        assertEq(
            live.reserveQuote() - reserveBefore - (POOL_SPEND - poolFee),
            unit * live.LP_FEE_BPS(),
            "pool, unreferred: the LP leg went to the reserve"
        );

        // Curve and pool are the same token's fee schedule before and after
        // graduation. A trader must not see the rate change underneath them.
        assertEq(
            uint256(pool.SWAP_FEE_BPS()),
            uint256(curve.TRADE_FEE_BPS()),
            "curve and pool totals must match"
        );
        assertEq(
            uint256(pool.REFERRAL_FEE_BPS()),
            uint256(curve.REFERRAL_FEE_BPS()),
            "both surfaces carry the same referral slice"
        );
    }

    /// A named partner is paid the 10 bps slice, live, and the CREATOR is
    /// smaller by exactly that much — the slice, not an addition. Sigma takes
    /// its own 40 and nothing else.
    function test_partner_payout() public {
        address token = _referredMarket();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, address(0));

        // Every expectation derived from the contract's own constants. Snipe
        // tax is zero after the warp, so the fee is taken on the full send.
        uint256 fee = _fee(SPEND);
        uint256 expCreator = _creatorNet(fee);
        uint256 expLp = _lp(fee);
        uint256 expPartner = _slice(fee);
        uint256 expTreasury = fee - expCreator - expLp - expPartner;

        assertEq(curve.claimable(PARTNER), expPartner, "partner paid the 10 bps slice");
        assertEq(curve.claimable(CREATOR), expCreator, "creator paid its 60, the slice taken out");

        (uint256 lpRes, uint256 protoRes, uint256 realQuote) = _reserves(token);
        assertEq(lpRes, expLp, "lp leg held for graduation");
        assertEq(protoRes, expTreasury, "treasury takes its own 40, net of nothing");
        // The remainder equals TREASURY_FEE_BPS as its own floored division —
        // stated as a second, independent expression of Sigma's leg, because
        // `expTreasury` above is a remainder and a remainder absorbs any wei a
        // sibling leg mis-cut. Derived from the constant, so the two agree only
        // while the four legs genuinely sum to the total.
        assertEq(
            protoRes,
            (fee * curve.TREASURY_FEE_BPS()) / curve.TRADE_FEE_BPS(),
            "and TREASURY_FEE_BPS is what that remainder equals"
        );

        // Tuple-alignment guard — see _reserves. Derived independently of the
        // two reserve fields, so a mis-indexed getter fails here rather than
        // silently validating the wrong slot.
        assertEq(realQuote, SPEND - fee, "curve received the post-fee amount");

        // Conservation: the legs are the whole fee, no wei stranded.
        assertEq(
            expCreator + expLp + expPartner + expTreasury, fee, "legs must reconstitute the fee"
        );
        // The treasury leg is HELD to graduation, unlike the creator's and the
        // partner's. Nothing is credited to it during bonding.
        assertEq(curve.claimable(TREASURY), 0, "treasury leg is held, not credited");
    }

    /// NO PARTNER: the slice was never Sigma's and was never the trader's, so
    /// it simply stays where it was carved from — the creator takes the whole
    /// 70 bps leg and the treasury is STILL 40.
    ///
    /// ⚠️ THE TREASURY FIGURE HERE USED TO BE 50. Under the per-trade model
    /// address(0) folded the slice into the treasury remainder, so Sigma's take
    /// depended on whether a trader typed an address — the one thing the fee
    /// model says no contract does (spec §0.1). 50 appearing here again is that
    /// model coming back.
    function test_no_partner_creator_keeps_whole_leg() public {
        address token = _market();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, address(0));

        uint256 fee = _fee(SPEND);
        ( , uint256 protoRes, ) = _reserves(token);

        assertEq(curve.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(
            curve.claimable(CREATOR),
            _wholeLeg(fee),
            "creator keeps its 60 and the undelegated slice"
        );
        assertEq(protoRes, _treasuryRemainder(fee), "Sigma is whole at 40, never 50");
    }

    /// THE PROPERTY §1.6 IS ABOUT: Sigma's leg is a function of the fee alone.
    /// Two identical trades on two identical markets, one referred and one not,
    /// must hold the same protocol reserve TO THE WEI — and the creator leg
    /// plus the partner's slice must come to the same 70 bps either way.
    ///
    /// Derived from two live markets rather than from arithmetic, because the
    /// arithmetic is what is under test: `treasuryCut = fee - creatorCut -
    /// lpCut - referralCut` is identical in both worlds only while the fold
    /// moves money WITHIN the creator leg, and a fold that leaked a wei into or
    /// out of the remainder would pass every single-market assertion above.
    function test_sigma_leg_identical_with_and_without() public {
        address referred = _referredMarket();
        // A SECOND creator for the bare market, so the two creator legs are
        // separable in `claimable`. One creator for both would sum them into
        // one balance and the conservation check below would be comparing a
        // number with itself.
        vm.prank(OTHER_CREATOR);
        address bare = curve.createLaunch("Bare", "BARE", 0, 0, 0);
        // The second market needs its OWN warp past SNIPE_TAX_WINDOW. Without
        // it the control's buy pays the 99% opening tax and the two protocol
        // reserves differ by a factor of a hundred — which looks exactly like
        // the referral moving Sigma's leg, the thing this test is for.
        vm.warp(block.timestamp + 10);

        vm.deal(TRADER, SPEND * 2);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(referred, 0, address(0));
        vm.prank(TRADER);
        curve.buy{value: SPEND}(bare, 0, address(0));

        (uint256 lpReferred, uint256 protoReferred, ) = _reserves(referred);
        (uint256 lpBare, uint256 protoBare, ) = _reserves(bare);
        assertGt(protoReferred, 0, "fixture: the trades actually accrued");
        assertEq(protoReferred, protoBare, "Sigma's leg must not notice the referral");
        assertEq(lpReferred, lpBare, "nor must the LP's");

        // The creator leg is conserved across the split: 60 to the creator plus
        // the partner's 10 on the referred market equals the whole 70 the bare
        // market's creator took alone.
        assertEq(
            curve.claimable(CREATOR) + curve.claimable(PARTNER),
            curve.claimable(OTHER_CREATOR),
            "creator + partner == the undelegated creator leg, to the wei"
        );
        assertGt(curve.claimable(PARTNER), 0, "fixture: the partner was actually paid");
    }

    /// THE RETIRED ARGUMENT CANNOT MOVE A WEI. Three trades differing only in
    /// what is passed as `referrer` — the zero address, the trader's own
    /// address (the old self-referral dodge), and a stranger — must produce
    /// identical books. This is the whole content of "kept in the ABI, ignored
    /// on the curve": the selector still answers, and the value is inert.
    function test_retired_referrer_argument_is_inert() public {
        uint256 fee = _fee(SPEND);
        address[3] memory passed = [address(0), TRADER, PARTNER];
        for (uint256 i = 0; i < passed.length; i++) {
            address token = _market();
            vm.deal(TRADER, SPEND);
            vm.prank(TRADER);
            curve.buy{value: SPEND}(token, 0, passed[i]);

            ( , uint256 protoRes, ) = _reserves(token);
            assertEq(protoRes, _treasuryRemainder(fee), "Sigma whole whatever was passed");
            assertEq(curve.claimable(passed[i]), 0, "the address passed is paid nothing");
            // The creator took the whole leg on all three, because no partner
            // was ever named on these markets.
            assertEq(
                curve.claimable(CREATOR),
                _wholeLeg(fee) * (i + 1),
                "creator keeps the whole 70 bps leg regardless"
            );
        }
    }

    /// The sell path routes through the same splitter, so the slice must behave
    /// identically there. Guards against reading `referralWallet` in buy alone
    /// — which would compile, pass every test above, and silently hand the
    /// creator the partner's slice on every sell.
    function test_referral_on_sell_path() public {
        address token = _referredMarket();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, address(0));

        uint256 partnerBefore = curve.claimable(PARTNER);
        uint256 creatorBefore = curve.claimable(CREATOR);
        uint256 tokenBal = IERC20Min(token).balanceOf(TRADER);
        assertGt(tokenBal, 0, "buy must have delivered tokens to sell");

        // The sell's fee comes from the contract's own view rather than being
        // re-derived here: sellQuoteOut inverts the curve, so an expectation
        // written in this file would be a second implementation of it.
        ( , uint256 sellFeeTotal) = curve.quoteSell(token, tokenBal);
        assertGt(sellFeeTotal, 0, "fixture: the sell charges a fee");

        vm.prank(TRADER);
        IERC20Min(token).approve(address(curve), tokenBal);
        vm.prank(TRADER);
        curve.sell(token, tokenBal, 0, address(0));

        assertEq(
            curve.claimable(PARTNER) - partnerBefore,
            _slice(sellFeeTotal),
            "the partner's 10 bps, cut from the sell's own fee"
        );
        assertEq(
            curve.claimable(CREATOR) - creatorBefore,
            _creatorNet(sellFeeTotal),
            "and the creator's 60, the slice taken out"
        );
    }
}

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}
