// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";

/// Layer 2 of the fee migration: the EVM Tier 1 split moves from a three-leg
/// 70 / 20 / 40 to a four-leg 70 / 20 / 10 / 30, with the referral CARVED OUT
/// of the house leg rather than added on top. The trader's total stays at
/// 130 bps on both surfaces and on both chains.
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
    address internal constant REFERRER = address(0xBEEF);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;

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

    /// `markets` is public, so this reads its 17-element getter tuple.
    /// lpFeeReserve is index 7 and protocolFeeReserve index 8 — BOTH uint256,
    /// so transposing them would not raise a type error. test_referrer_payout
    /// re-derives `realQuote` (index 4) from its own inputs as the alignment
    /// guard that a silent transposition would trip.
    function _reserves(address token)
        internal
        view
        returns (uint256 lpRes, uint256 protoRes, uint256 realQuote)
    {
        // ⚠️ ONE MORE SLOT: Market gained `tradingStartsAt`, APPENDED. Appending leaves
        // every index above where it was — index-based readers
        // (src/lib/treasury/report.ts m[8], harness-fee-split.mjs readMarketField)
        // are untouched — but an exact-arity destructure like this one has to grow.
        // It failed to compile rather than silently re-binding, which is the reason
        // the struct's own comment insists new fields go at the end.
        ( , , , , realQuote, , , lpRes, protoRes, , , , , , , , , ) = curve.markets(token);
    }

    /// Four legs, pinned to absolute values on both Tier 1 surfaces. A
    /// sum-only check is not enough: 70 / 20 / 10 / 30 also sums to 130 — and
    /// that is the split this migration REPLACED, so these absolute pins are
    /// the one thing standing between a half-reverted creator-pays change and
    /// a green suite.
    function test_assert_four_term() public {
        assertEq(uint256(curve.CREATOR_FEE_BPS()), 60, "curve creator");
        assertEq(uint256(curve.LP_FEE_BPS()), 20, "curve lp");
        assertEq(uint256(curve.REFERRAL_FEE_BPS()), 10, "curve referral");
        assertEq(uint256(curve.TREASURY_FEE_BPS()), 40, "curve treasury");
        assertEq(uint256(curve.TRADE_FEE_BPS()), 130, "curve total");
        assertEq(
            uint256(curve.CREATOR_FEE_BPS()) + curve.LP_FEE_BPS() + curve.REFERRAL_FEE_BPS()
                + curve.TREASURY_FEE_BPS(),
            uint256(curve.TRADE_FEE_BPS()),
            "curve legs must sum to the total"
        );

        // The pool is the other Tier 1 surface and carries the same four-term
        // guard in its constructor, so a successful deploy is itself the
        // assertion — at three terms it reverts with FeeSplitMismatch.
        SigmaPool pool = new SigmaPool(address(curve), address(0xDEAD), CREATOR, TREASURY);
        assertEq(uint256(pool.CREATOR_FEE_BPS()), 60, "pool creator");
        assertEq(uint256(pool.LP_FEE_BPS()), 20, "pool lp");
        assertEq(uint256(pool.REFERRAL_FEE_BPS()), 10, "pool referral");
        assertEq(uint256(pool.HOUSE_FEE_BPS()), 40, "pool house");
        assertEq(uint256(pool.SWAP_FEE_BPS()), 130, "pool total");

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
            "both surfaces carry the same referral leg"
        );
    }

    /// A named referrer is paid the 10 bps leg, live, and the treasury accrual
    /// is smaller by exactly that much — the carve-out, not an addition.
    function test_referrer_payout() public {
        address token = _market();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, REFERRER);

        // Every expectation derived from the contract's own inputs. Snipe tax
        // is zero after the warp, so the fee is taken on the full send.
        uint256 fee = (SPEND * 130) / 10_000;
        uint256 expCreator = (fee * 60) / 130;
        uint256 expLp = (fee * 20) / 130;
        uint256 expReferral = (fee * 10) / 130;
        uint256 expTreasury = fee - expCreator - expLp - expReferral;

        assertEq(curve.claimable(REFERRER), expReferral, "referrer paid the 10 bps leg");
        assertEq(curve.claimable(CREATOR), expCreator, "creator paid the 60 bps leg");

        (uint256 lpRes, uint256 protoRes, uint256 realQuote) = _reserves(token);
        assertEq(lpRes, expLp, "lp leg held for graduation");
        assertEq(protoRes, expTreasury, "treasury takes the remainder, net of the referral");

        // Tuple-alignment guard — see _reserves. Derived independently of the
        // two reserve fields, so a mis-indexed getter fails here rather than
        // silently validating the wrong slot.
        assertEq(realQuote, SPEND - fee, "curve received the post-fee amount");

        // Conservation: the four legs are the whole fee, no wei stranded.
        assertEq(
            expCreator + expLp + expReferral + expTreasury, fee, "legs must reconstitute the fee"
        );
        // The treasury leg is HELD to graduation, unlike the creator's and the
        // referrer's. Nothing is credited to it during bonding.
        assertEq(curve.claimable(TREASURY), 0, "treasury leg is held, not credited");
    }

    /// NO REFERRER: nobody to attribute the leg to, so house takes it through
    /// the remainder — 40 of its own plus the unclaimed 10. The creator is
    /// untouched at 60. This is the branch Big Red's buyback takes by passing
    /// address(0), and the branch most trades take.
    ///
    /// This test used to also cover self-referral and assert the two folds
    /// "land in the same place". Under creator-pays they deliberately do not,
    /// so that case is now its own test directly below — and the two are
    /// derived separately rather than one referencing the other.
    function test_fold_to_house() public {
        address token = _market();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, address(0));

        uint256 fee = (SPEND * 130) / 10_000;
        ( , uint256 protoRes, ) = _reserves(token);

        assertEq(curve.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(curve.claimable(CREATOR), (fee * 60) / 130, "creator keeps its own 60 bps");
        assertEq(protoRes, (fee * 50) / 130, "house takes its 40 plus the folded 10");
    }

    /// SELF-REFERRAL: the trader passes their OWN address to dodge their own
    /// fee. The 10 bps was carved out of the CREATOR's leg, so it returns
    /// there — not to house, and not to the trader.
    ///
    /// `claimable(TRADER) == 0` is the load-bearing assertion: the dodge pays
    /// the trader nothing, which is what removes the incentive. A guard that
    /// merely rejected the address could be evaded with a second wallet; making
    /// the attack worthless cannot be. Note the contrast with the test above —
    /// the same unpayable leg lands on house at 50 there and on the creator
    /// here, and house is whole at 40 either way it is claimed.
    function test_self_referral_folds_to_creator() public {
        address token = _market();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, TRADER);

        uint256 fee = (SPEND * 130) / 10_000;
        ( , uint256 protoRes, ) = _reserves(token);

        assertEq(curve.claimable(TRADER), 0, "a trader cannot referral-rebate themselves");
        assertEq(curve.claimable(CREATOR), (fee * 70) / 130, "creator keeps 60 plus the returned 10");
        assertEq(protoRes, (fee * 40) / 130, "Sigma is whole at 40, no windfall either way");
    }

    /// The sell path routes through the same splitter, so the referral leg must
    /// behave identically there. Guards against threading the referrer into buy
    /// alone — which would compile, pass the buy tests, and silently drop the
    /// leg on every sell.
    function test_referral_on_sell_path() public {
        address token = _market();
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        curve.buy{value: SPEND}(token, 0, address(0));

        uint256 referralBefore = curve.claimable(REFERRER);
        uint256 tokenBal = IERC20Min(token).balanceOf(TRADER);
        assertGt(tokenBal, 0, "buy must have delivered tokens to sell");

        vm.prank(TRADER);
        IERC20Min(token).approve(address(curve), tokenBal);
        vm.prank(TRADER);
        curve.sell(token, tokenBal, 0, REFERRER);

        assertGt(
            curve.claimable(REFERRER) - referralBefore, 0, "sell must pay the referral leg too"
        );
    }
}

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}
