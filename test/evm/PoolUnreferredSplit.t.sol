// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";

/// THE POOL DIVIDES THE CREATOR LEG BY THE MARKET'S SPLIT, AND SIGMA TAKES
/// EXACTLY ITS OWN CONSTANT — on the Robinhood AMM, measured, not declared.
/// (Named for the regression it was written for — the unreferred fold — and
/// kept as the pool's fee-split regression suite under the pivot.)
///
/// ── THE MODEL THIS FILE PINS ─────────────────────────────────────────────────
/// The 1.30% is the TOTAL fee, never a figure anything is charged "on top" of.
/// On EVM it divides creator 70 / LP 20 / Sigma 40. The 70 is the creator's,
/// and the launch's split — recorded on the curve at creation, read here by
/// staticcall on every swap — divides it three ways: `teamBps` to the team
/// wallet, `holdersBps` to the Gold token, `devBps` (the remainder) to
/// `creatorLegRecipient`. Each share is `leg × share / 70`, team and holders
/// floored, dev the remainder. Sigma's 40 is a function of the fee ALONE.
///
/// ── THE DEFECTS THIS FILE EXISTS TO CATCH ────────────────────────────────────
/// The old `address(0)` arm zeroed the partner's slice and let house take it
/// through the remainder — Sigma realised 50 on every undelegated swap. Under
/// the split the same shape would be any share leaking into or out of the
/// house remainder, or a share credited to an address nothing can claim. So
/// this suite measures BALANCES after live swaps, across the four canonical
/// splits, and asserts house identical and the leg conserved on every one.
///
/// ── WHY THE FIGURES ARE DERIVED, AND WHERE THEY ARE PINNED ───────────────────
/// Every expectation below is built from the pool's OWN constants — never a
/// bare 70/20/40 — so this file cannot drift into a second implementation of
/// the splitter. The constants themselves are pinned to their absolute values
/// in test/evm/FeeSplit.t.sol:test_assert_three_term (the anchor).
///
/// ⚠️ LIVES OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs walks
/// that tree exhaustively and cannot resolve forge-std. See FeeSplit.t.sol.
///
/// ⚠️ THE SPLIT IS SET ON THE LAUNCHPAD STUB, NEVER THROUGH THE SWAP. The pool
/// reads `splits(token)` from its launchpad; the swap's `referrer` argument is
/// retired and ignored, and is varied below only to prove it changes nothing.
contract PoolUnreferredSplitTest is Test {
    SigmaPool internal pool;
    SigmaLaunchToken internal token;

    /// The pool's `launchpad` — the only caller seed() accepts, and the only
    /// place it reads a split from. A STUB rather than a whole curve: this
    /// suite is about the splitter, so driving a launch to graduation would
    /// only add failure modes that are not the subject. The property that the
    /// split SURVIVES a real graduation is ReferralSurvivesGraduation.t.sol.
    ///
    /// ⚠️ IT MUST BE A CONTRACT WITH THE CURVE'S EXACT GETTER. The pool
    /// staticcalls `splits(address)` and fails CLOSED on empty returndata — so
    /// against an EOA every arm of this file would read all-dev and the split
    /// assertions would be unfalsifiable. See the stub.
    LaunchpadStub internal LAUNCHPAD;
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant TRADER = address(0x7AADE);
    address internal constant TEAM = address(0x7EA11);
    uint8 internal constant NO_HOUR = 255;

    uint256 internal constant SEED_QUOTE = 10 ether;
    uint256 internal constant SEED_TOKENS = 1_000_000 ether;

    /// ⚠️ CHOSEN SO THE FEE DIVIDES BY SWAP_FEE_BPS WITH NO REMAINDER.
    /// 1e18 * 130 / 10_000 = 130 * 1e14, so every leg is a whole multiple of
    /// 1e14 and the realised split is readable as the model itself, with no
    /// dust to hide a mis-routed wei. The divisibility is asserted as a fixture
    /// guard in `_unit`, not assumed.
    uint256 internal constant SPEND = 1 ether;

    uint256 internal constant T0 = 1_000_000;
    uint8 internal nowHour;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        nowHour = uint8((T0 / 1 hours) % 24);
        farHour = uint8((uint256(nowHour) + 12) % 24);
        LAUNCHPAD = new LaunchpadStub();
        // Supply is minted to msg.sender, i.e. this test, standing in for the
        // launchpad's vault.
        token = new SigmaLaunchToken("Pool Split", "PSPLT", SEED_TOKENS, CREATOR, address(this));
        pool = _seedPool(address(token));
    }

    /// A seeded pool for `tok` against the stub. The launchpad transfers both
    /// sides BEFORE seed() and then tells the pool how much it sent — the pool
    /// reads its arguments, not its balance (see seed()), so both halves are
    /// needed. One block on, so the pre-block depth snapshot is populated.
    function _seedPool(address tok) internal returns (SigmaPool p) {
        p = new SigmaPool(address(LAUNCHPAD), tok, CREATOR, TREASURY, address(0));
        SigmaLaunchToken(tok).transfer(address(p), SEED_TOKENS);
        vm.deal(address(p), SEED_QUOTE);
        vm.prank(address(LAUNCHPAD));
        p.seed(SEED_QUOTE, SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
    }

    /// Record a split on the stub, and — when it carries a holders share —
    /// introduce the Gold token to the pool as the curve's `_migrateInto` does.
    /// For arithmetic the plain token stands in as the holders' recipient; the
    /// hour test below uses a real SigmaGoldToken.
    function _split(uint16 t, uint16 d, uint16 h) internal {
        if (h > 0 && pool.goldToken() == address(0)) {
            // setGoldToken is pre-seed only, so the pool is re-made around a
            // fresh token (the first pool holds this test's whole supply of
            // the old one) with the introduction landing before seed().
            pool = _seedPoolWithGold();
        }
        LAUNCHPAD.setSplit(address(token), t > 0 ? TEAM : address(0), t, d, h, h > 0 ? farHour : NO_HOUR);
    }

    /// A fresh token and a pool that was told it is Gold BEFORE seed().
    function _seedPoolWithGold() internal returns (SigmaPool p) {
        token = new SigmaLaunchToken("Pool Split", "PSPLT", SEED_TOKENS, CREATOR, address(this));
        address tok = address(token);
        p = new SigmaPool(address(LAUNCHPAD), tok, CREATOR, TREASURY, address(0));
        vm.prank(address(LAUNCHPAD));
        p.setGoldToken(tok);
        SigmaLaunchToken(tok).transfer(address(p), SEED_TOKENS);
        vm.deal(address(p), SEED_QUOTE);
        vm.prank(address(LAUNCHPAD));
        p.seed(SEED_QUOTE, SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
    }

    /* ── the legs, exactly as the pool cuts them ─────────────────────────── */

    function _fee(uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the pool does since review fix EVM-10.
        return (amount * pool.SWAP_FEE_BPS() + pool.BPS_DENOMINATOR() - 1) / pool.BPS_DENOMINATOR();
    }

    function _leg(uint256 fee) internal view returns (uint256) {
        return (fee * pool.CREATOR_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    function _share(uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_leg(fee) * bps) / pool.CREATOR_FEE_BPS();
    }

    function _dev(uint256 fee, uint16 t, uint16 h) internal view returns (uint256) {
        return _leg(fee) - _share(fee, t) - _share(fee, h);
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * pool.LP_FEE_BPS()) / pool.SWAP_FEE_BPS();
    }

    /// House as the pool actually books it — the REMAINDER, which is where a
    /// mis-routed leg or stranded dust would surface.
    function _house(uint256 fee) internal view returns (uint256) {
        return fee - _leg(fee) - _lp(fee);
    }

    /// One bps of the fee, with the no-dust fixture guard that makes it
    /// meaningful. Lets an expectation be written as `_unit(fee) * <constant>`.
    function _unit(uint256 fee) internal view returns (uint256) {
        assertEq(fee % pool.SWAP_FEE_BPS(), 0, "fixture: the fee must divide by the rate exactly");
        return fee / pool.SWAP_FEE_BPS();
    }

    function _buy(address word) internal returns (uint256 fee) {
        fee = _fee(SPEND);
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        pool.swapQuoteForToken{value: SPEND}(0, word, type(uint256).max);
    }

    function _assertSolvent() internal view {
        assertGe(address(pool).balance, pool.reserveQuote() + pool.totalClaimable(), "pool solvent");
    }

    /* ── 1. NO RECORD: THE FAIL-CLOSED DEFAULT IS ALL-DEV ────────────────── */

    /// A token with NO split on the launchpad — the zero record — pays the
    /// creator the whole leg and Sigma exactly its constant. Each figure is
    /// `one bps of the fee` times a constant the pool declares.
    function test_NoRecord_RealisedSplitIsAllDev() public {
        (address w, uint16 t, uint16 h) = pool.launchSplit();
        assertEq(w, address(0));
        assertEq(uint256(t) + h, 0, "fixture: the zero record");
        uint256 fee = _buy(address(0));
        uint256 unit = _unit(fee);

        assertEq(pool.claimable(CREATOR), unit * pool.CREATOR_FEE_BPS(), "all-dev: the creator keeps the WHOLE 70");
        assertEq(pool.claimable(TREASURY), unit * pool.HOUSE_FEE_BPS(), "Sigma realises exactly HOUSE_FEE_BPS");
        assertEq(
            pool.reserveQuote() - (SEED_QUOTE + (SPEND - fee)),
            unit * pool.LP_FEE_BPS(),
            "the LP leg is folded into the reserve"
        );
        assertEq(pool.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(pool.claimable(CREATOR) + pool.claimable(TREASURY), pool.totalClaimable(), "the two claims are the whole total");
        assertEq(pool.claimable(CREATOR) + pool.claimable(TREASURY) + unit * pool.LP_FEE_BPS(), fee, "the legs reconstitute the fee");
        _assertSolvent();
        assertEq(pool.claimable(CREATOR), _leg(fee), "creator: the leg");
        assertEq(pool.claimable(TREASURY), _house(fee), "house: the remainder");
    }

    /* ── 2. THE FOUR CANONICAL SPLITS, TO THE WEI ────────────────────────── */

    /// 10 / 20 / 40: three recipients on one swap. Team to the wallet, holders
    /// to the (Gold) token, dev to `creatorLegRecipient`; house untouched.
    function test_Split_10_20_40_ThreeRecipients() public {
        _split(10, 20, 40);
        (address w, uint16 t, uint16 h) = pool.launchSplit();
        assertEq(w, TEAM, "fixture: the pool reads the record");
        assertEq(uint256(t), 10);
        assertEq(uint256(h), 40);
        uint256 fee = _buy(TRADER); // the trader's own address: the old dodge, now a word nobody reads
        uint256 unit = _unit(fee);

        assertEq(pool.claimable(TEAM), _share(fee, 10), "team: 10 of the 70");
        assertEq(pool.claimable(address(token)), _share(fee, 40), "holders: 40 of the 70, to the token");
        assertEq(pool.claimable(CREATOR), _dev(fee, 10, 40), "dev: the remainder, 20");
        assertEq(pool.claimable(TREASURY), unit * pool.HOUSE_FEE_BPS(), "Sigma: its own 40, untouched by the split");
        assertEq(
            pool.claimable(TEAM) + pool.claimable(address(token)) + pool.claimable(CREATOR),
            _leg(fee),
            "team + holders + dev == the whole 70 bps creator leg"
        );
        assertEq(
            pool.totalClaimable(),
            pool.claimable(TEAM) + pool.claimable(address(token)) + pool.claimable(CREATOR) + pool.claimable(TREASURY),
            "the ledger is exactly the four open claims"
        );
        _assertSolvent();
    }

    /// The other three canonical splits, each on a fresh pool.
    function test_Split_0_70_0_35_35_0_and_0_0_70() public {
        uint16[3][3] memory splits = [[uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        for (uint256 i = 0; i < splits.length; i++) {
            setUp();
            (uint16 t, uint16 d, uint16 h) = (splits[i][0], splits[i][1], splits[i][2]);
            _split(t, d, h);
            uint256 fee = _buy(address(0));
            assertEq(pool.claimable(TEAM), _share(fee, t), "team share");
            assertEq(pool.claimable(address(token)), _share(fee, h), "holders share");
            assertEq(pool.claimable(CREATOR), _dev(fee, t, h), "dev share");
            assertEq(pool.claimable(TREASURY), _house(fee), "house: the remainder");
            assertEq(
                pool.claimable(TEAM) + pool.claimable(address(token)) + pool.claimable(CREATOR),
                _leg(fee),
                "the leg, conserved"
            );
            _assertSolvent();
        }
    }

    /// THE PROPERTY: SIGMA'S LEG IS A FUNCTION OF THE FEE ALONE. Four identical
    /// swaps on four pools differing ONLY in their split must leave house
    /// identical to the wei, and the leg (summed over its recipients)
    /// identical too. Measured across live pools rather than asserted from
    /// arithmetic, because the arithmetic is what is under test.
    function test_HouseIsIndifferentToTheSplit() public {
        uint16[3][4] memory splits = [[uint16(10), 20, 40], [uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        uint256[4] memory house;
        uint256[4] memory leg;
        for (uint256 i = 0; i < splits.length; i++) {
            setUp(); // a fresh pool per arm, so the balances are separable
            _split(splits[i][0], splits[i][1], splits[i][2]);
            uint256 fee = _buy(address(0));
            house[i] = pool.claimable(TREASURY);
            leg[i] = pool.claimable(CREATOR) + pool.claimable(TEAM) + pool.claimable(address(token));
            assertEq(house[i], _house(fee), "house is the remainder on every arm");
            assertEq(leg[i], _leg(fee), "and the leg is 70 on every arm");
        }
        assertGt(house[0], 0, "fixture: the swaps actually accrued");
        for (uint256 i = 1; i < 4; i++) {
            assertEq(house[0], house[i], "Sigma must not notice the split");
            assertEq(leg[0], leg[i], "the leg is conserved across splits");
        }
    }

    /// NO CALLER-SUPPLIED REFERRER IS HONOURED. On a market with a team wallet,
    /// four swaps differing only in the word — none, the team wallet, the
    /// trader, a stranger — produce identical books: the wallet is paid, the
    /// word is not.
    function test_CallerSuppliedReferrer_IsIgnoredEntirely() public {
        address stranger = address(0x57);
        address[4] memory words = [address(0), TEAM, TRADER, stranger];
        uint256[4] memory teamPaid;
        uint256[4] memory creatorPaid;
        for (uint256 i = 0; i < words.length; i++) {
            setUp();
            _split(10, 60, 0);
            uint256 fee = _buy(words[i]);
            teamPaid[i] = pool.claimable(TEAM);
            creatorPaid[i] = pool.claimable(CREATOR);
            assertEq(pool.claimable(stranger), 0, "a stranger named by the caller is paid nothing");
            assertEq(pool.claimable(TRADER), 0, "nor is the trader, naming themselves or anyone");
            assertEq(teamPaid[i], _share(fee, 10), "the market's team wallet took its share");
            assertEq(creatorPaid[i], _dev(fee, 10, 0), "the creator the dev remainder");
            assertEq(pool.claimable(TREASURY), _house(fee), "Sigma whole at its own 40");
        }
        for (uint256 i = 1; i < 4; i++) {
            assertEq(teamPaid[0], teamPaid[i], "the book does not move on the word");
            assertEq(creatorPaid[0], creatorPaid[i]);
        }
    }

    /// THE SELL PATH ROUTES THROUGH THE SAME SPLITTER. A fix applied to the buy
    /// side alone leaves half of production volume paying the old split while
    /// every assertion above passes.
    function test_SellPath_RoutesEverySplit() public {
        uint16[3][4] memory splits = [[uint16(10), 20, 40], [uint16(0), 70, 0], [uint16(35), 35, 0], [uint16(0), 0, 70]];
        for (uint256 i = 0; i < splits.length; i++) {
            setUp();
            (uint16 t, uint16 d, uint16 h) = (splits[i][0], splits[i][1], splits[i][2]);
            _split(t, d, h);
            _buy(address(0)); // only to give the trader something to sell
            uint256 balance = token.balanceOf(TRADER);
            uint256 teamBefore = pool.claimable(TEAM);
            uint256 tokenBefore = pool.claimable(address(token));
            uint256 creatorBefore = pool.claimable(CREATOR);
            uint256 houseBefore = pool.claimable(TREASURY);

            // The sell's own fee comes from the pool's view, never re-derived
            // here: inverting the AMM in this file would be a second
            // implementation of it.
            (uint256 quotedOut, uint256 sellFee) = pool.quoteSwapTokenForQuote(balance);
            assertGt(sellFee, 0, "fixture: the sell charges a fee");
            vm.prank(TRADER);
            token.approve(address(pool), balance);
            vm.prank(TRADER);
            uint256 got = pool.swapTokenForQuote(balance, 0, address(0xBAD), type(uint256).max);
            assertEq(got, quotedOut, "the seller received the quoted net");

            assertEq(pool.claimable(TEAM) - teamBefore, _share(sellFee, t), "sell: team");
            assertEq(pool.claimable(address(token)) - tokenBefore, _share(sellFee, h), "sell: holders");
            assertEq(pool.claimable(CREATOR) - creatorBefore, _dev(sellFee, t, h), "sell: dev");
            assertEq(pool.claimable(TREASURY) - houseBefore, _house(sellFee), "sell: Sigma's own 40");
            assertEq(pool.claimable(address(0xBAD)), 0, "sell: the swapper's pick is paid nothing");
        }
    }

    /* ── 3. FAIL CLOSED, INTO THE DEV SHARE ──────────────────────────────── */

    /// A team share with NO wallet on the record — which the curve refuses to
    /// write — folds into the dev share rather than credit address(0).
    function test_FailClosed_TeamShareWithoutAWallet_FoldsToDev() public {
        LAUNCHPAD.setSplit(address(token), address(0), 10, 60, 0, NO_HOUR);
        (, uint16 t,) = pool.launchSplit();
        assertEq(uint256(t), 0, "the pool reads the team share as zero");
        uint256 fee = _buy(address(0));
        assertEq(pool.claimable(address(0)), 0, "nothing credited to the zero address");
        assertEq(pool.claimable(CREATOR), _leg(fee), "the creator keeps the whole leg");
        assertEq(pool.claimable(TREASURY), _house(fee), "Sigma's own 40");
    }

    /// A holders share on a pool that was never told its Gold token — which
    /// the curve never produces — folds into the dev share rather than credit
    /// address(0).
    function test_FailClosed_HoldersShareWithoutAGoldToken_FoldsToDev() public {
        LAUNCHPAD.setSplit(address(token), address(0), 0, 30, 40, farHour);
        assertEq(pool.goldToken(), address(0), "fixture: never introduced");
        (,, uint16 h) = pool.launchSplit();
        assertEq(uint256(h), 0, "the pool reads the holders share as zero");
        uint256 fee = _buy(address(0));
        assertEq(pool.claimable(address(0)), 0);
        assertEq(pool.claimable(address(token)), 0, "nothing credited to the token");
        assertEq(pool.claimable(CREATOR), _leg(fee), "the creator keeps the whole leg");
        assertEq(pool.claimable(TREASURY), _house(fee), "Sigma's own 40");
    }

    /// A launchpad that does not answer `splits(address)` at all — this test
    /// contract, which has no such function — reads as the zero record. No
    /// swap can revert on the read.
    function test_FailClosed_LaunchpadThatDoesNotAnswer_IsAllDev() public {
        SigmaLaunchToken tok2 = new SigmaLaunchToken("Deaf", "DEAF", SEED_TOKENS, CREATOR, address(this));
        SigmaPool deaf = new SigmaPool(address(this), address(tok2), CREATOR, TREASURY, address(0));
        tok2.transfer(address(deaf), SEED_TOKENS);
        vm.deal(address(deaf), SEED_QUOTE);
        deaf.seed(SEED_QUOTE, SEED_TOKENS, CREATOR); // we ARE the launchpad here
        vm.roll(block.number + 1);
        (address w, uint16 t, uint16 h) = deaf.launchSplit();
        assertEq(w, address(0));
        assertEq(uint256(t) + h, 0);
        vm.deal(TRADER, SPEND);
        vm.prank(TRADER);
        deaf.swapQuoteForToken{value: SPEND}(0, address(0), type(uint256).max);
        uint256 fee = (SPEND * deaf.SWAP_FEE_BPS()) / deaf.BPS_DENOMINATOR();
        assertEq(deaf.claimable(CREATOR), (fee * deaf.CREATOR_FEE_BPS()) / deaf.SWAP_FEE_BPS(), "all-dev");
    }

    /* ── 4. the hour waives the HOLDERS share only (O4) ──────────────────── */

    /// A real SigmaGoldToken whose hour is NOW, a 10 / 20 / 40 split: the buyer
    /// gets the holders' 40 of 70 back, the team wallet and the creator are
    /// paid their shares on the in-hour swap, the token is credited nothing,
    /// house keeps its own 40 — on the buy and on the sell.
    function test_Hour_WaivesTheHoldersShareOnly_BothDirections() public {
        // This test is the launchpad: the token mints its supply to us, and we
        // introduce the pool as a venue exactly as the curve would.
        SigmaGoldToken gold = new SigmaGoldToken("Gold", "GLD", SEED_TOKENS, CREATOR, nowHour, address(this));
        assertTrue(gold.isGoldHour(), "fixture: inside the hour");
        SigmaPool gp = new SigmaPool(address(LAUNCHPAD), address(gold), CREATOR, TREASURY, address(0));
        vm.prank(address(LAUNCHPAD));
        gp.setGoldToken(address(gold));
        gold.setPool(address(gp));
        gold.transfer(address(gp), SEED_TOKENS);
        vm.deal(address(gp), SEED_QUOTE);
        vm.prank(address(LAUNCHPAD));
        gp.seed(SEED_QUOTE, SEED_TOKENS, CREATOR);
        vm.roll(block.number + 1);
        LAUNCHPAD.setSplit(address(gold), TEAM, 10, 20, 40, nowHour);
        pool = gp;

        // ── buy ──
        uint256 fee = _fee(SPEND);
        uint256 waived = _share(fee, 40);
        (uint256 qOut, uint256 qFee) = pool.quoteSwapQuoteForToken(SPEND);
        assertEq(qFee, fee - waived, "quote: the fee the buyer keeps paying");
        vm.deal(TRADER, SPEND);
        uint256 before = TRADER.balance;
        vm.prank(TRADER);
        uint256 out = pool.swapQuoteForToken{value: SPEND}(0, address(0xBAD), type(uint256).max);
        assertEq(out, qOut, "the fill is the quoted fill, priced on the full fee");
        assertEq(before - TRADER.balance, SPEND - waived, "the buyer got the holders' share back");
        assertEq(pool.claimable(address(gold)), 0, "nothing for the holders in the hour");
        assertEq(pool.claimable(TEAM), _share(fee, 10), "the team wallet IS paid in the hour");
        assertEq(pool.claimable(CREATOR), _dev(fee, 10, 40), "and so is the dev");
        assertEq(pool.claimable(TREASURY), _house(fee), "house: its own 40, to the wei");
        assertEq(
            pool.totalClaimable(),
            pool.claimable(TEAM) + pool.claimable(CREATOR) + pool.claimable(TREASURY),
            "the ledger is exactly the three open claims - the waived share is not in it"
        );
        _assertSolvent();

        // ── sell ──
        uint256 tokensIn = out / 2;
        (uint256 sOut, uint256 sFee) = pool.quoteSwapTokenForQuote(tokensIn);
        uint256 sFull = _fee(sOut + sFee);
        assertEq(sFee, sFull - _share(sFull, 40), "sell quote waives the holders share");
        uint256 teamBefore = pool.claimable(TEAM);
        uint256 creatorBefore = pool.claimable(CREATOR);
        vm.prank(TRADER);
        gold.approve(address(pool), tokensIn);
        before = TRADER.balance;
        vm.prank(TRADER);
        uint256 got = pool.swapTokenForQuote(tokensIn, 0, address(0), type(uint256).max);
        assertEq(got, sOut, "the seller received the quoted net plus the waived share");
        assertEq(TRADER.balance - before, sOut);
        assertEq(pool.claimable(address(gold)), 0);
        assertEq(pool.claimable(TEAM) - teamBefore, _share(sFull, 10), "sell: the team was paid in the hour");
        assertEq(pool.claimable(CREATOR) - creatorBefore, _dev(sFull, 10, 40), "sell: and the dev");
        _assertSolvent();
    }

    /* ── 5. seed writes the dev recipient as handed ───────────────────────── */

    /// On a Gold pool `creatorLegRecipient` is the DEV recipient the curve
    /// handed in — NOT rewritten to the token. The rewrite would have sent a
    /// 0/35/35 launch's dev share to its holders.
    function test_Seed_WritesTheDevRecipientAsHanded_EvenOnAGoldPool() public {
        SigmaPool gp = _seedPoolWithGold();
        assertEq(gp.goldToken(), address(token), "fixture: a Gold pool");
        assertEq(gp.creatorLegRecipient(), CREATOR, "the dev recipient is the creator, as handed");
    }

    /// `launchSplit()` and `launchTeamWallet()` read the same record.
    function test_Views_ReadTheRecord() public {
        _split(10, 20, 40);
        (address w, uint16 t, uint16 h) = pool.launchSplit();
        assertEq(w, TEAM);
        assertEq(uint256(t), 10);
        assertEq(uint256(h), 40);
        assertEq(pool.launchTeamWallet(), TEAM);
        _split(0, 70, 0);
        assertEq(pool.launchTeamWallet(), address(0));
    }
}

/// The launchpad, as much of it as this suite needs: the ONE getter the pool
/// reads to learn the market's split.
///
/// ⚠️ THE SELECTOR AND RETURN SHAPE MUST BE THE CURVE'S, NOT MERELY SIMILAR.
/// SigmaPool resolves the split with an untyped staticcall of `splits(address)`
/// — untyped because the file may declare exactly one top-level contract (see
/// `_goldWaived`) — so a stub with a differently spelled getter would return
/// empty returndata, the pool would fail closed to all-dev, and every split
/// assertion above would pass for the wrong reason. A PUBLIC MAPPING OF THE
/// SAME STRUCT is the declaration the shared SigmaBondingCurve used, so solc
/// generates the identical selector and ABI encoding (five words). On the
/// per-token venue a pool's launchpad is its SigmaMarket, whose `splits(address)`
/// is an explicit view returning the same five words (address, uint16, uint16,
/// uint16, uint8) — same selector, same encoding — and which REVERTS for any
/// token but its own, which the pool reads as the zero record exactly as it
/// reads empty returndata.
contract LaunchpadStub {
    struct LaunchSplit {
        address teamWallet;
        uint16 teamBps;
        uint16 devBps;
        uint16 holdersBps;
        uint8 hourUtc;
    }

    mapping(address => LaunchSplit) public splits;

    /// Stands in for `createLaunchSplit`'s write. Deliberately NOT one-shot and
    /// NOT validated: those rules belong to the curve and are pinned by
    /// test/evm/FeeSplit.t.sol, and re-implementing them here would make this
    /// stub a second, drifting copy of them — and the fail-closed tests above
    /// need to write records the curve refuses. What it must reproduce is the
    /// SLOT the pool reads.
    function setSplit(address token, address wallet, uint16 t, uint16 d, uint16 h, uint8 hour) external {
        splits[token] = LaunchSplit(wallet, t, d, h, hour);
    }
}
