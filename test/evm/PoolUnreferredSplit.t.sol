// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";

/// THE UNREFERRED SWAP PAYS THE CREATOR THEIR WHOLE LEG, AND SIGMA EXACTLY ITS
/// OWN CONSTANT — on the Robinhood AMM, measured, not declared.
///
/// ── THE MODEL THIS FILE PINS ─────────────────────────────────────────────────
/// The 1.30% is the TOTAL fee, never a figure anything is charged "on top" of.
/// On EVM it divides creator 70 / LP 20 / Sigma 40. The 10 bps team-wallet
/// slice is carved OUT OF the creator's 70 — a creator's own internal
/// allocation, like a dev wallet, and optional. A creator who delegates nets
/// 60 and the team wallet takes 10; a creator who does not keeps all 70.
/// Sigma's 40 is a function of the fee ALONE and is never touched by this
/// feature, in any arm.
///
/// ── THE DEFECT THIS FILE EXISTS TO CATCH ─────────────────────────────────────
/// `_routeFee`'s address(0) arm used to zero the slice without folding it
/// anywhere, and house takes the remainder — so 10 bps of every UNREFERRED
/// swap landed in house. Sigma realised 50 and the creator 60, and the
/// unreferred path is the one every current client takes, so that was the
/// realised split of essentially all production volume. Every declaration gate
/// stayed green throughout: the four constants still summed to 130, and
/// `HOUSE_FEE_BPS == 40` is a statement about a constant, not about a payout.
///
/// That is why this suite measures BALANCES after a live swap. A fold that
/// returns to house fails test_Unreferred_RealisedSplitIsTheDefaultModel on
/// both the creator figure and Sigma's, by exactly the slice.
///
/// ── WHY THE FIGURES ARE DERIVED, AND WHERE THEY ARE PINNED ───────────────────
/// Every expectation below is built from the pool's OWN constants — never a
/// bare 70/20/40 — so this file cannot drift into a second implementation of
/// the splitter. The constants themselves are pinned to their absolute values
/// in test/evm/FeeSplit.t.sol:test_assert_four_term (the anchor), which also
/// carries a realised-split assertion of its own. Derivation here, absolute
/// pins there: neither alone is enough.
///
/// ⚠️ LIVES OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs walks
/// that tree exhaustively and cannot resolve forge-std. See FeeSplit.t.sol.
///
/// ⚠️ THE TEAM WALLET IS DELEGATED THROUGH THE LAUNCHPAD NOW, NOT THROUGH THE
/// SWAP (D8). This file used to name the team wallet in the swap's `referrer`
/// argument, which is how it passed while the pool honoured whatever a caller
/// typed — the residual that let a trader point 10 bps of the CREATOR's leg
/// anywhere after graduation. The argument is retired and ignored; the pool
/// reads `referralWallet(token)` from its launchpad. So the delegated arm is
/// set up on the LAUNCHPAD STUB below, and the swap argument is now varied
/// only to prove it changes nothing.
contract PoolUnreferredSplitTest is Test {
    SigmaPool internal pool;
    SigmaLaunchToken internal token;

    /// The pool's `launchpad` — the only caller seed() accepts, and since D8
    /// also the only place it will read a team wallet from. A five-line STUB
    /// rather than a whole curve: this suite is about the splitter, so driving
    /// a launch to graduation would only add failure modes that are not the
    /// subject. The property that the wallet SURVIVES a real graduation is
    /// test/evm/ReferralSurvivesGraduation.t.sol, which does drive one.
    ///
    /// ⚠️ IT MUST BE A CONTRACT, AND IT USED TO BE AN EOA. The pool staticcalls
    /// its launchpad for `referralWallet(token)` and fails CLOSED on empty
    /// returndata — so against an EOA every arm of this file would read "no
    /// team wallet" and the delegated assertions would be unfalsifiable.
    LaunchpadStub internal LAUNCHPAD;
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant TRADER = address(0x7AADE);
    /// The creator's team wallet — the optional 10 bps delegation.
    address internal constant TEAM = address(0x7EA11);

    uint256 internal constant SEED_QUOTE = 10 ether;
    uint256 internal constant SEED_TOKENS = 1_000_000 ether;

    /// ⚠️ CHOSEN SO THE FEE DIVIDES BY SWAP_FEE_BPS WITH NO REMAINDER.
    /// 1e18 * 130 / 10_000 = 130 * 1e14, so every leg is a whole multiple of
    /// 1e14 and the realised split is readable as the model itself — 70/20/40
    /// of a 130 — with no dust to hide a mis-routed wei. The divisibility is
    /// asserted as a fixture guard in `_unit`, not assumed.
    uint256 internal constant SPEND = 1 ether;

    function setUp() public {
        LAUNCHPAD = new LaunchpadStub();
        // Supply is minted to msg.sender, i.e. this test, standing in for the
        // launchpad's vault.
        token = new SigmaLaunchToken("Pool Split", "PSPLT", SEED_TOKENS, CREATOR);
        pool = new SigmaPool(address(LAUNCHPAD), address(token), CREATOR, TREASURY);
        // The launchpad transfers both sides BEFORE seed() and then tells the
        // pool how much it sent — the pool reads its arguments, not its
        // balance (see seed()), so both halves are needed.
        token.transfer(address(pool), SEED_TOKENS);
        vm.deal(address(pool), SEED_QUOTE);
        vm.prank(address(LAUNCHPAD));
        pool.seed(SEED_QUOTE, SEED_TOKENS, CREATOR);
        // One block on, so the pre-block depth snapshot is populated for
        // anything that reads it.
        vm.roll(block.number + 1);
    }

    /* ── the legs, exactly as the pool cuts them ─────────────────────────── */
    //
    // ⚠️ FLOOR EACH LEG SEPARATELY, NEVER ONE COMBINED NUMERATOR. `_routeFee`
    // computes creatorCut, lpCut and referralCut as three independent floored
    // divisions of the SAME fee and only then folds the slice, so the whole
    // leg is `_creatorNet + _slice` and NOT `fee * 70 / 130`. The two differ by
    // a wei at some amounts, and "to the wei" is the whole claim here.

    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * pool.SWAP_FEE_BPS()) / pool.BPS_DENOMINATOR();
    }

    /// The creator's share once a team wallet has taken its slice.
    function _creatorNet(uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    /// The 10 bps slice, carved out of the creator's leg — never Sigma's.
    function _slice(uint256 fee) internal view returns (uint256) {
        return (fee * pool.REFERRAL_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    /// The GROSS creator leg: what an undelegated creator takes alone.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return _creatorNet(fee) + _slice(fee);
    }

    /// House as the pool actually books it — the REMAINDER, which is where a
    /// mis-routed leg or stranded dust would surface.
    function _houseRemainder(uint256 fee) internal view returns (uint256) {
        return fee - _creatorNet(fee) - _lp(fee) - _slice(fee);
    }

    /// One bps of the fee, with the no-dust fixture guard that makes it
    /// meaningful. Lets an expectation be written as `_unit(fee) * <constant>`:
    /// derived from the contract, and still readable as the model.
    function _unit(uint256 fee) internal returns (uint256) {
        assertEq(fee % pool.SWAP_FEE_BPS(), 0, "fixture: the fee must divide by the rate exactly");
        return fee / pool.SWAP_FEE_BPS();
    }

    function _buy(address referrer) internal returns (uint256 fee) {
        fee = _fee(SPEND);
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, referrer);
    }

    /// Delegate the 10 bps on the MARKET, the way a creator does: one call to
    /// the launchpad at launch, which the pool then reads on every swap. The
    /// swap argument cannot do this and that is the point of D8.
    function _delegate(address wallet) internal {
        LAUNCHPAD.setReferralWallet(address(token), wallet);
        assertEq(pool.launchTeamWallet(), wallet, "fixture: the pool reads the delegation");
    }

    /* ── 1. THE FOUNDER'S REGRESSION SPEC ────────────────────────────────── */

    /// NO TEAM WALLET — THE DEFAULT, AND THE PATH EVERY CURRENT CLIENT TAKES.
    /// The realised split must be the default fee model exactly: creator 70,
    /// LP 20, Sigma 40, of a 130 bps fee. Each figure is `one bps of the fee`
    /// times a constant the pool declares, so nothing here is a literal and
    /// nothing is a tautology against the splitter's own arithmetic.
    ///
    /// ⚠️ THIS IS THE TEST THAT FAILS IF THE FOLD EVER RETURNS TO HOUSE.
    /// Restore `else if (referrer == address(0)) { referralCut = 0; }` and the
    /// creator comes up REFERRAL_FEE_BPS short while Sigma comes up the same
    /// amount over — two assertions, in opposite directions, by the same slice.
    function test_Unreferred_RealisedSplitIsTheDefaultModel() public {
        uint256 fee = _buy(address(0));
        uint256 unit = _unit(fee);

        // CREATOR 70 — the 60 plus the undelegated slice, as one leg.
        assertEq(
            pool.claimable(CREATOR),
            unit * (uint256(pool.CREATOR_FEE_BPS()) + pool.REFERRAL_FEE_BPS()),
            "unreferred: the creator keeps their WHOLE leg, 60 + the 10 bps slice"
        );
        // SIGMA 40 — its own constant, and not a wei more. This is the figure
        // the defect moved to 50.
        assertEq(
            pool.claimable(TREASURY),
            unit * pool.HOUSE_FEE_BPS(),
            "unreferred: Sigma realises exactly HOUSE_FEE_BPS, never the slice too"
        );
        // LP 20 — retained in the reserve, not claimable. The reserve also
        // took the post-fee input, so the LP leg is what it grew BEYOND that.
        assertEq(
            pool.reserveQuote() - (SEED_QUOTE + (SPEND - fee)),
            unit * pool.LP_FEE_BPS(),
            "unreferred: the LP leg is folded into the reserve"
        );

        // Nothing was paid to nobody, and nothing was stranded.
        assertEq(pool.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(
            pool.claimable(CREATOR) + pool.claimable(TREASURY),
            pool.totalClaimable(),
            "the two claims are the whole claimable total"
        );
        assertEq(
            pool.claimable(CREATOR) + pool.claimable(TREASURY) + unit * pool.LP_FEE_BPS(),
            fee,
            "the legs reconstitute the fee: no wei stranded, none invented"
        );
        // Solvency, since the fee was credited rather than sent.
        assertGe(
            address(pool).balance,
            pool.reserveQuote() + pool.totalClaimable(),
            "pool solvent"
        );
        // And the second, independent spelling of the same two legs: the
        // helpers, which floor each leg separately. `unit *` above and these
        // agree only while the fold moves money INSIDE the creator leg.
        assertEq(pool.claimable(CREATOR), _wholeLeg(fee), "creator: the gross leg");
        assertEq(pool.claimable(TREASURY), _houseRemainder(fee), "house: the remainder");
    }

    /* ── 2. the delegated arm, and the property that ties them together ──── */

    /// A TEAM WALLET IS PAID THE SLICE OUT OF THE CREATOR'S LEG. The creator
    /// drops to 60 by exactly the 10 the team wallet gains, and Sigma does not
    /// move — the slice is a carve-out, not an addition.
    ///
    /// ⚠️ DELEGATED ON THE MARKET, AND THE SWAP PASSES SOMEONE ELSE. The
    /// trader's argument here is `TRADER` — their own address, the one word
    /// that used to fold the slice away — and the team wallet is paid anyway,
    /// because the pool no longer reads that argument at all.
    function test_TeamWallet_PaidTheSliceOutOfTheCreatorLeg() public {
        _delegate(TEAM);
        uint256 fee = _buy(TRADER);
        uint256 unit = _unit(fee);

        assertEq(
            pool.claimable(TEAM), unit * pool.REFERRAL_FEE_BPS(), "team wallet: the 10 bps slice"
        );
        assertEq(
            pool.claimable(CREATOR),
            unit * pool.CREATOR_FEE_BPS(),
            "creator: 60, the slice taken OUT of their 70"
        );
        assertEq(
            pool.claimable(TREASURY),
            unit * pool.HOUSE_FEE_BPS(),
            "Sigma: its own 40, untouched by the delegation"
        );
        assertEq(
            pool.claimable(CREATOR) + pool.claimable(TEAM),
            unit * (uint256(pool.CREATOR_FEE_BPS()) + pool.REFERRAL_FEE_BPS()),
            "creator + team wallet == the whole 70 bps creator leg"
        );
    }

    /// THE PROPERTY: SIGMA'S LEG IS A FUNCTION OF THE FEE ALONE. Three
    /// identical swaps differing ONLY in the referrer word — none, a team
    /// wallet, and the trader's own address — must leave house identical to the
    /// wei, and the creator leg (plus whatever the team wallet took) identical
    /// too. Measured across three live pools rather than asserted from
    /// arithmetic, because the arithmetic is what is under test.
    ///
    /// This is the one assertion the old address(0) arm could not satisfy under
    /// ANY rewrite that kept the leak: it made house a function of what the
    /// CALLER passed.
    ///
    /// ⚠️ SINCE D8 THE WHOLE BOOK IS INDIFFERENT, NOT JUST SIGMA'S LEG — the
    /// argument is ignored, so with no delegation on the market all three arms
    /// must produce the SAME creator figure too, not merely the same 70 bps
    /// split two ways. That is asserted below as the stronger statement, and it
    /// is the one a restored caller-supplied referrer fails: pass TEAM and TEAM
    /// is paid again.
    function test_HouseIsIndifferentToTheReferrerWord() public {
        address[3] memory arms = [address(0), TEAM, TRADER];
        uint256[3] memory house;
        uint256[3] memory creatorLeg;
        uint256[3] memory creatorOnly;

        for (uint256 i = 0; i < arms.length; i++) {
            setUp(); // a fresh pool per arm, so the balances are separable
            uint256 fee = _buy(arms[i]);
            house[i] = pool.claimable(TREASURY);
            // The creator leg INCLUDING any slice the team wallet took: the
            // quantity the model fixes at 70 bps whoever is paid out of it.
            creatorLeg[i] = pool.claimable(CREATOR) + pool.claimable(TEAM);
            creatorOnly[i] = pool.claimable(CREATOR);
            assertEq(pool.claimable(TEAM), 0, "an undelegated market pays no team wallet, on any arm");
            assertEq(house[i], _houseRemainder(fee), "house is the remainder on every arm");
            assertEq(creatorLeg[i], _wholeLeg(fee), "and the creator leg is 70 on every arm");
        }
        assertGt(house[0], 0, "fixture: the swaps actually accrued");
        assertEq(house[0], house[1], "Sigma must not notice a team wallet");
        assertEq(house[0], house[2], "nor a self-referral");
        assertEq(creatorLeg[0], creatorLeg[1], "the creator leg is conserved across delegation");
        assertEq(creatorLeg[0], creatorLeg[2], "and across a self-referral");
        assertEq(creatorOnly[0], creatorOnly[1], "and the CREATOR's own balance does not move either");
        assertEq(creatorOnly[0], creatorOnly[2], "on any referrer word a caller can pass");
    }

    /// NO CALLER-SUPPLIED REFERRER IS HONOURED, AND THAT IS THE D8 RESIDUAL.
    /// Passing a stranger's address on an UNDELEGATED market pays the stranger
    /// nothing and leaves the creator whole — the old splitter paid them 10 bps
    /// of the creator's leg, every swap, with no badge check in the path.
    ///
    /// Formerly `test_SelfReferral_FoldsToTheCreatorLikeNoReferrerAtAll`: a
    /// self-referral is no longer a special case, it is just one more word the
    /// pool does not read, so the stronger claim is asserted on a THIRD PARTY
    /// the fold never covered.
    function test_CallerSuppliedReferrer_IsIgnoredEntirely() public {
        address stranger = address(0x57);
        uint256 fee = _buy(stranger);
        assertEq(pool.claimable(stranger), 0, "a referrer the caller named is paid nothing");
        assertEq(pool.claimable(TRADER), 0, "and nor is the trader, naming themselves or anyone");
        assertEq(pool.claimable(CREATOR), _wholeLeg(fee), "the slice stayed with the creator");
        assertEq(pool.claimable(TREASURY), _houseRemainder(fee), "Sigma whole at its own 40");
        assertEq(pool.launchTeamWallet(), address(0), "and the market records no team wallet");
    }

    /// THE DELEGATION CANNOT BE OVERRIDDEN EITHER — the other direction of the
    /// same rule. With a team wallet on the market, a swapper naming a
    /// different address pays the TEAM WALLET, not the address they named.
    function test_DelegatedMarket_CallerCannotRedirectTheSlice() public {
        address attacker = address(0xBAD);
        _delegate(TEAM);
        uint256 fee = _buy(attacker);
        assertEq(pool.claimable(attacker), 0, "the swapper's own pick is paid nothing");
        assertEq(pool.claimable(TEAM), _slice(fee), "the market's team wallet took the slice");
        assertEq(pool.claimable(CREATOR), _creatorNet(fee), "the creator nets 60, as delegated");
        assertEq(pool.claimable(TREASURY), _houseRemainder(fee), "Sigma whole at its own 40");
    }

    /// THE SELL PATH IGNORES IT TOO. A fix applied to the buy side alone leaves
    /// half of production volume redirectable while every assertion about the
    /// other half passes — the mistake the curve's own `sell` comment records.
    function test_DelegatedMarket_SellPathAlsoIgnoresTheCallersWord() public {
        _delegate(TEAM);
        _buy(address(0)); // only to give the trader something to sell
        uint256 balance = token.balanceOf(TRADER);
        uint256 teamBefore = pool.claimable(TEAM);
        uint256 creatorBefore = pool.claimable(CREATOR);
        uint256 houseBefore = pool.claimable(TREASURY);

        (, uint256 sellFee) = pool.quoteSwapTokenForQuote(balance);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");

        address attacker = address(0xBAD);
        vm.prank(TRADER);
        token.approve(address(pool), balance);
        vm.prank(TRADER);
        pool.swapTokenForQuote(balance, 0, attacker);

        assertEq(pool.claimable(attacker), 0, "sell: the swapper's pick is paid nothing");
        assertEq(pool.claimable(TEAM) - teamBefore, _slice(sellFee), "sell: the team wallet took the slice");
        assertEq(
            pool.claimable(CREATOR) - creatorBefore, _creatorNet(sellFee), "sell: the creator nets 60"
        );
        assertEq(
            pool.claimable(TREASURY) - houseBefore, _houseRemainder(sellFee), "sell: Sigma's own 40"
        );
    }

    /* ── 3. the sell path routes through the same splitter ────────────────── */

    /// The sell side must fold identically. A fix applied in one direction only
    /// would leave half of production volume paying the old split, and every
    /// assertion above would still pass.
    function test_Unreferred_SellPathAlsoPaysTheWholeCreatorLeg() public {
        _buy(address(0)); // only to give the trader something to sell
        uint256 balance = token.balanceOf(TRADER);
        assertGt(balance, 0, "fixture: the buy delivered tokens");

        uint256 creatorBefore = pool.claimable(CREATOR);
        uint256 houseBefore = pool.claimable(TREASURY);

        // The sell's own fee comes from the pool's view, never re-derived here:
        // inverting the AMM in this file would be a second implementation of it.
        (uint256 quotedOut, uint256 sellFee) = pool.quoteSwapTokenForQuote(balance);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");

        vm.prank(TRADER);
        token.approve(address(pool), balance);
        vm.prank(TRADER);
        uint256 got = pool.swapTokenForQuote(balance, 0, address(0));
        assertEq(got, quotedOut, "the seller received the quoted net");

        assertEq(
            pool.claimable(CREATOR) - creatorBefore,
            _wholeLeg(sellFee),
            "sell, unreferred: the creator takes the WHOLE 70 bps leg"
        );
        assertEq(
            pool.claimable(TREASURY) - houseBefore,
            _houseRemainder(sellFee),
            "sell, unreferred: Sigma takes exactly its own 40"
        );
    }
}

/// The launchpad, as much of it as this suite needs: the ONE getter the pool
/// reads to learn the market's team wallet.
///
/// ⚠️ THE SELECTOR AND RETURN SHAPE MUST BE THE CURVE'S, NOT MERELY SIMILAR.
/// SigmaPool resolves the payee with an untyped staticcall of
/// `referralWallet(address)` — untyped because the file may declare exactly one
/// top-level contract (see `_goldWaived`) — so a stub with a differently
/// spelled getter would return empty returndata, the pool would fail closed to
/// "no team wallet", and every delegated assertion above would pass for the
/// wrong reason. A PUBLIC MAPPING is the same declaration SigmaBondingCurve
/// uses, so solc generates the identical selector and ABI encoding.
contract LaunchpadStub {
    mapping(address => address) public referralWallet;

    /// Stands in for `setLaunchReferral`. Deliberately NOT one-shot and not
    /// creator-gated: those rules belong to the curve and are pinned by
    /// test/evm/LaunchReferral.t.sol, and re-implementing them here would make
    /// this stub a second, drifting copy of them. What it must reproduce is the
    /// SLOT the pool reads.
    function setReferralWallet(address token, address wallet) external {
        referralWallet[token] = wallet;
    }
}
