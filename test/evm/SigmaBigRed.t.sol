// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaBigRed} from "../../contracts/evm/SigmaBigRed.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Big Red on the EVM (spec §1.3): the vault, created by the factory in the same
/// transaction as the market, fed by the creator leg, fired against the pool.
///
/// ── WHAT THIS ADDS TO THE EXISTING COVERAGE, AND WHAT IT DOES NOT REPEAT ──
/// scripts/evm/harness-bigred-latch.mjs already EXECUTES the latch defect against
/// the compiled bytecode (dust fire refused, latch unspent, funded fire works) and
/// scripts/verify-bigred.mjs pins the rails by source. This suite is the Foundry
/// coverage the spec names: creation through the factory, the two authorities
/// (manual = creator, auto = anyone once), the split's two legs at 20/80 and
/// 80/20, the depth clamp, and every creator exit. It is NOT a second latch
/// harness — one execution proof of that defect is enough, and two that could
/// drift would be worse than one.
///
/// ⚠️ THE FIRST FIRE NEEDS ONE BLOCK AFTER THE SEED. SigmaPool snapshots the
/// pre-block reserve on the first mutating call of a block, so in the block the
/// pool was seeded `reserveQuotePrevBlock()` is the reserve BEFORE the seed —
/// zero — and the vault's budget clamps to nothing. That is the clamp working, not
/// a bug; `_seed` rolls one block so the tests measure the clamp against a real
/// depth.
contract SigmaBigRedTest is Test {
    SigmaBondingCurve internal curve;
    SigmaBigRedFactory internal factory;
    SigmaPoolFactory internal poolFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant BUYER = address(0xB0B);
    address internal constant STRANGER = address(0x57);
    /// The launch referral partner, for the Big-Red-plus-referral section.
    address internal constant PARTNER = address(0xBEEF);
    /// A second creator, so a referred vault market and an unreferred control
    /// can be compared through `claimable` without their legs summing into one
    /// balance.
    address internal constant CONTROL_CREATOR = address(0xDECAF);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant BPS = 10_000;

    event Fired(bool auto_, uint256 quoteSpent, uint256 tokensBought, uint256 quoteToLiquidity);

    function setUp() public {
        factory = new SigmaBigRedFactory();
        poolFactory = new SigmaPoolFactory();
        curve = new SigmaBondingCurve(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(factory), address(poolFactory)
        );
        vm.deal(CREATOR, 100 ether);
        vm.deal(BUYER, 100 ether);
        vm.deal(STRANGER, 100 ether);
        vm.warp(1_000_000);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// `markets` is public; its 18-element tuple's slot 11 is `bigRed`. Exact
    /// arity on purpose — see FeeSplit.t.sol.
    function _vaultOf(address token) internal view returns (SigmaBigRed vault) {
        address bigRed;
        ( , , , , , , , , , , , bigRed, , , , , , ) = curve.markets(token);
        vault = SigmaBigRed(payable(bigRed));
    }

    function _launch(uint16 buybackBps, uint256 trigger) internal returns (address token, SigmaBigRed vault) {
        return _launchAs(CREATOR, buybackBps, trigger);
    }

    /// The same, under a named creator — the referred/unreferred comparison in
    /// section 2b needs two markets whose creator legs stay separable.
    function _launchAs(address creator, uint16 buybackBps, uint256 trigger)
        internal
        returns (address token, SigmaBigRed vault)
    {
        vm.prank(creator);
        token = curve.createLaunch("BigRed", "BRED", buybackBps, trigger, 0);
        vault = _vaultOf(token);
        vm.warp(vm.getBlockTimestamp() + 10); // past the snipe window
    }

    /// Slot 8 of the same 18-element tuple: `protocolFeeReserve`, Sigma's leg,
    /// held rather than credited during bonding. Exact arity, as above.
    function _protoReserve(address token) internal view returns (uint256 protoRes) {
        ( , , , , , , , , protoRes, , , , , , , , , ) = curve.markets(token);
    }

    /* ── the legs, derived from the curve's own constants ────────────────── */
    //
    // ⚠️ NO FEE FIGURE IS SPELLED OUT AS A LITERAL HERE. The absolute pins live
    // in FeeSplit.t.sol's test_assert_four_term, which is the one anchor for the
    // whole EVM suite; a second set of literals in this file would be a second
    // thing to re-type when a constant moves, and the two would eventually
    // disagree. FLOOR EACH LEG SEPARATELY — `_routeFee` cuts creator, lp and
    // referral as three independent floored divisions of the same fee, so the
    // gross creator leg is `_creatorNet + _slice` and never `fee * 70 / 130`.

    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * curve.TRADE_FEE_BPS()) / curve.BPS_DENOMINATOR();
    }

    /// The creator's own share, already NET of the referral slice.
    function _creatorNet(uint256 fee) internal view returns (uint256) {
        return (fee * curve.CREATOR_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The slice carved OUT OF the creator's leg — never out of Sigma's.
    function _slice(uint256 fee) internal view returns (uint256) {
        return (fee * curve.REFERRAL_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * curve.LP_FEE_BPS()) / curve.TRADE_FEE_BPS();
    }

    /// The GROSS creator leg — what the vault takes when nobody was named, and
    /// what a referred vault market splits with the partner.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return _creatorNet(fee) + _slice(fee);
    }

    /// Sigma's leg as the REMAINDER `_routeFee` actually books.
    function _sigmaLeg(uint256 fee) internal view returns (uint256) {
        return fee - _creatorNet(fee) - _lp(fee) - _slice(fee);
    }

    /// Graduate, deploy a pool, migrate (authority flow), point the vault at it,
    /// and roll a block so the pre-block depth is populated.
    function _seed(address token, SigmaBigRed vault) internal returns (SigmaPool pool) {
        vm.prank(BUYER);
        curve.buy{value: 10 ether}(token, 0, address(0)); // clamps to the curve's remaining supply
        curve.graduate(token);
        pool = new SigmaPool(address(curve), token, CREATOR, TREASURY);
        vm.prank(AUTHORITY);
        curve.migrate(token, address(pool));
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vm.roll(block.number + 1);
    }

    function _cap(SigmaPool pool) internal view returns (uint256) {
        return (pool.reserveQuoteForSizeBound() * 50) / BPS;
    }

    /// Decode the Fired event from recorded logs. One Fired per firing.
    function _lastFired(Vm.Log[] memory logs)
        internal
        pure
        returns (bool auto_, uint256 quoteSpent, uint256 tokensBought, uint256 quoteToLiquidity)
    {
        bytes32 sig = keccak256("Fired(bool,uint256,uint256,uint256)");
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == sig) {
                (auto_, quoteSpent, tokensBought, quoteToLiquidity) =
                    abi.decode(logs[i].data, (bool, uint256, uint256, uint256));
                found = true;
            }
        }
        require(found, "no Fired event in the recorded logs");
    }

    /* ── 1. creation ─────────────────────────────────────────────────────── */

    function test_CreateViaFactory_PinsImmutables() public {
        (address token, SigmaBigRed vault) = _launch(5000, 1 ether);
        assertTrue(address(vault) != address(0), "createLaunch with a split must attach a vault");
        assertEq(vault.creator(), CREATOR);
        assertEq(vault.token(), token);
        assertEq(vault.curve(), address(curve));
        assertEq(uint256(vault.buybackBps()), 5000);
        assertEq(vault.autoTriggerMarketCap(), 1 ether);
        assertEq(vault.pool(), address(0), "no pool before graduation");
        assertFalse(vault.autoFired());
        assertFalse(vault.canAutoFire(), "fail closed with no pool");
    }

    function test_CreateWithoutSplit_AttachesNoVault() public {
        vm.prank(CREATOR);
        address token = curve.createLaunch("Plain", "PLN", 0, 0, 0);
        assertEq(address(_vaultOf(token)), address(0), "0 bps is the request for no Big Red");
    }

    function test_CreateRefusesSplitAboveDenominator() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.FeeTooHigh.selector);
        curve.createLaunch("X", "X", 10_001, 0, 0);
    }

    function test_CreateRefusesWhenFactoryUnset() public {
        SigmaBondingCurve bare = new SigmaBondingCurve(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(0)
        );
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBondingCurve.ZeroAddress.selector);
        bare.createLaunch("X", "X", 5000, 0, 0);
    }

    /* ── 2. the fee stream and pull() ────────────────────────────────────── */

    /// The creator leg is credited to the VAULT, not the creator — a redirect
    /// of the creator's own share — and pull() sweeps it in. Permissionless.
    ///
    /// ⚠️ THE LEG IS THE WHOLE 70, NOT THE CREATOR'S 60. This market has no
    /// launch referral partner (`setLaunchReferral` is never called here), so
    /// the 10 bps slice folds back into the leg it was carved from and the
    /// vault takes CREATOR_FEE_BPS + REFERRAL_FEE_BPS (spec §1.6). It used to
    /// pin CREATOR_FEE_BPS alone, from the retired fold that handed the
    /// undelegated slice to the TREASURY remainder instead.
    ///
    /// TWO FLOORS, NOT ONE 70/130: _routeFee cuts creatorCut and referralCut
    /// from the fee separately and only then folds them, so the sum of the two
    /// floors is the figure to the wei — `fee * 70 / 130` would be one wei high
    /// at some amounts. Derived from the constants either way, so a leg that
    /// moves again fails here rather than being re-typed.
    function test_CreatorLegAccruesToVault_AndPull() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        // Typed, not a bare literal: `1 ether * uint16` takes the literal's
        // mobile type (uint64) and 1.3e20 overflows it before the division.
        uint256 spend = 1 ether;
        vm.prank(BUYER);
        curve.buy{value: spend}(token, 0, address(0));
        uint256 fee = _fee(spend);
        uint256 leg = _wholeLeg(fee);
        assertEq(curve.claimable(address(vault)), leg, "the vault holds the creator leg");
        assertEq(curve.claimable(CREATOR), 0, "the creator is not paid directly");

        vm.prank(STRANGER);
        vault.pull();
        assertEq(address(vault).balance, leg, "pull() moved the leg in, to the wei");
        assertEq(curve.claimable(address(vault)), 0);

        vm.expectRevert(SigmaBigRed.NothingToClaim.selector);
        vault.pull();
    }

    /// The redirect survives graduation: the pool's creator leg goes to the
    /// vault too, and claimFromPool() sweeps it.
    function test_PoolLegAccruesToVault_AndClaimFromPool() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        SigmaPool pool = _seed(token, vault);
        assertEq(pool.creatorLegRecipient(), address(vault), "migrate handed the pool the vault");

        vm.prank(STRANGER);
        pool.swapQuoteForToken{value: 1 ether}(0, address(0));
        uint256 owed = pool.claimable(address(vault));
        assertGt(owed, 0);
        uint256 before = address(vault).balance;
        vault.claimFromPool();
        assertEq(address(vault).balance - before, owed);
    }

    /* ── 2b. Big Red AND a launch referral on the same market ────────────── */
    //
    // §1.6 ordering, in one sentence: THE SLICE IS TAKEN FIRST, AND ONLY THE
    // REMAINING CREATOR LEG FOLLOWS THE LEG'S DESTINATION RULE. So on a market
    // that has both, the partner takes its 10 bps and the VAULT takes the
    // creator's 60 — the creator delegated that 10 before choosing where the
    // rest of the leg goes, and the vault is a redirect of the creator's own
    // share, not a claim on the partner's.
    //
    // ⚠️ WHY THIS LIVES HERE AND NOT IN LaunchReferral.t.sol. That suite already
    // pins the ACCRUAL split on a vault market (test_BigRed_SliceToThePartner_
    // RemainderToTheVault) and is the right home for it. What it cannot reach is
    // whether the two payees can actually TAKE the money: it builds its curve
    // with `poolFactory_ = address(0)` and imports no SigmaBigRed, so it has no
    // vault handle to call `pull()` on. These three add the half that needs the
    // vault — the sweep off the curve, the wei-identical treasury control, and
    // the sell path — directly beside the unreferred twin above, so the pair
    // reads as one statement about the same 70 bps.
    //
    // ⚠️ CREATION-TIME ONLY, BECAUSE THE EVM HAS NO OTHER DOOR. Solana can turn
    // a vault on after the fact with `configure_big_red`; on this curve the
    // vault is attached by `createLaunch` alone (the factory call at
    // SigmaBondingCurve.sol:730) and there is no setter, so "a market with both"
    // can only mean one launched with a split and referred afterwards. If a
    // post-hoc attach is ever added, it needs its own case here: the ordering
    // above is the thing that could silently invert.

    /// The split, and then the sweep: both payees get their share OFF the curve.
    function test_BigRedWithPartner_VaultTakesRemainder_PartnerTakesSlice() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, PARTNER);

        uint256 spend = 1 ether; // typed, not a bare literal — see the twin above
        vm.prank(BUYER);
        curve.buy{value: spend}(token, 0, address(0));
        uint256 fee = _fee(spend);

        assertEq(
            curve.claimable(address(vault)),
            _creatorNet(fee),
            "the vault takes the creator leg NET of the delegated slice"
        );
        assertEq(curve.claimable(PARTNER), _slice(fee), "the partner takes its own slice");
        assertEq(curve.claimable(CREATOR), 0, "the creator is paid directly on neither leg");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "and Sigma's leg is not involved");

        // CONSERVATION: the two payees together are the same gross creator leg
        // the unreferred vault above took alone. This is the assertion that
        // would fail if the slice were ever charged "on top" of the leg.
        assertEq(
            curve.claimable(address(vault)) + curve.claimable(PARTNER),
            _wholeLeg(fee),
            "vault + partner == the gross creator leg, to the wei"
        );

        // THE SWEEP. Accrual is not payment: `claimable` is a promise, and the
        // vault's leg and the partner's slice leave the curve by two different
        // doors — pull() (permissionless, into the vault) and claim() (the
        // partner's own). Neither had been exercised on a market carrying both.
        vm.prank(STRANGER);
        vault.pull();
        assertEq(address(vault).balance, _creatorNet(fee), "pull() moved the vault's 60 in");
        assertEq(curve.claimable(address(vault)), 0, "and cleared the vault's balance");

        vm.prank(PARTNER);
        curve.claim();
        assertEq(PARTNER.balance, _slice(fee), "the partner claimed its 10, to the wei");
        assertEq(curve.claimable(PARTNER), 0, "and its balance is cleared");
    }

    /// PROPERTY 1 ON A VAULT MARKET: Sigma's leg is a function of the fee alone.
    /// Two identical vault markets, two identical buys, one referred — the
    /// treasury and LP accruals must match TO THE WEI. Derived from two live
    /// markets rather than from arithmetic, because the arithmetic is what is
    /// under test: the fold moves money only WITHIN the creator leg, and a fold
    /// that leaked a wei into the remainder would pass every single-market
    /// assertion above.
    function test_BigRedWithPartner_SigmaAndLpIdenticalToUnreferredVault() public {
        (address referred, SigmaBigRed referredVault) = _launch(5000, 0);
        vm.prank(CREATOR);
        curve.setLaunchReferral(referred, PARTNER);
        (address control, SigmaBigRed controlVault) = _launchAs(CONTROL_CREATOR, 5000, 0);

        uint256 spend = 1 ether;
        vm.prank(BUYER);
        curve.buy{value: spend}(referred, 0, address(0));
        vm.prank(BUYER);
        curve.buy{value: spend}(control, 0, address(0));

        assertGt(_protoReserve(referred), 0, "fixture: the buys actually accrued");
        assertEq(
            _protoReserve(referred), _protoReserve(control), "Sigma must not notice the referral"
        );

        // The LP leg too, read off the same tuple's slot 7.
        ( , , , , , , , uint256 lpReferred, , , , , , , , , , ) = curve.markets(referred);
        ( , , , , , , , uint256 lpControl, , , , , , , , , , ) = curve.markets(control);
        assertEq(lpReferred, lpControl, "nor must the LP's");

        // And the leg is conserved across the two vaults: the referred market's
        // vault plus its partner equals what the control's vault took alone.
        assertEq(
            curve.claimable(address(referredVault)) + curve.claimable(PARTNER),
            curve.claimable(address(controlVault)),
            "referred vault + partner == the unreferred vault's whole leg"
        );
        assertGt(curve.claimable(PARTNER), 0, "fixture: the partner was actually paid");
    }

    /// The sell path routes through the same `_routeFee`, so the ordering must
    /// hold there too. Guards against a read of `referralWallet` or of
    /// `m.bigRed` in buy alone — which would compile, pass both tests above, and
    /// silently hand the vault the partner's slice on every sell.
    function test_BigRedWithPartner_HoldsOnTheSellPath() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        vm.prank(CREATOR);
        curve.setLaunchReferral(token, PARTNER);

        vm.prank(BUYER);
        curve.buy{value: 1 ether}(token, 0, address(0));
        uint256 vaultBefore = curve.claimable(address(vault));
        uint256 partnerBefore = curve.claimable(PARTNER);

        // Half, so sell()'s clamp to realQuoteReserves stays out of the
        // comparison — a sole holder's 100% sell is owed one wei more than the
        // curve holds, a pre-existing quote/sell divergence unrelated to this.
        uint256 half = IERC20(token).balanceOf(BUYER) / 2;
        // From the contract's own view: sellQuoteOut inverts the curve, and an
        // expectation written here would be a second implementation of it.
        ( , uint256 sellFee) = curve.quoteSell(token, half);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");
        vm.prank(BUYER);
        IERC20(token).approve(address(curve), half);
        vm.prank(BUYER);
        curve.sell(token, half, 0, address(0));

        assertEq(
            curve.claimable(address(vault)) - vaultBefore,
            _creatorNet(sellFee),
            "the sell's remainder went to the vault"
        );
        assertEq(
            curve.claimable(PARTNER) - partnerBefore,
            _slice(sellFee),
            "and the sell's slice to the partner"
        );
        assertEq(curve.claimable(CREATOR), 0, "the creator still takes nothing directly");
    }

    /* ── 3. setPool ──────────────────────────────────────────────────────── */

    function test_SetPool_Guards() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        SigmaPool unseeded = new SigmaPool(address(curve), token, CREATOR, TREASURY);

        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.setPool(address(unseeded));

        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.PoolNotSeeded.selector);
        vault.setPool(address(unseeded));

        SigmaPool wrongToken = new SigmaPool(address(curve), address(0xDEAD), CREATOR, TREASURY);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.WrongPoolToken.selector);
        vault.setPool(address(wrongToken));

        SigmaPool wrongPad = new SigmaPool(address(0xDEAD), token, CREATOR, TREASURY);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.WrongPoolLaunchpad.selector);
        vault.setPool(address(wrongPad));

        SigmaPool pool = _seed(token, vault);
        assertEq(vault.pool(), address(pool));
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.AlreadySet.selector);
        vault.setPool(address(pool));
    }

    function test_FireWithoutPool_Reverts() public {
        (, SigmaBigRed vault) = _launch(5000, 0);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.NoPool.selector);
        vault.fire(false, 0);
    }

    /* ── 4. who may fire ─────────────────────────────────────────────────── */

    function test_ManualFire_ByCreator_Repeatable() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        SigmaPool pool = _seed(token, vault);
        vault.pull();
        assertGt(address(vault).balance, 0, "fixture: the vault has the bonding leg to spend");

        vm.recordLogs();
        vm.prank(CREATOR);
        vault.fire(false, 0);
        (bool auto_, uint256 quoteSpent, uint256 bought, uint256 toLiq) = _lastFired(vm.getRecordedLogs());
        assertFalse(auto_);
        assertGt(bought, 0, "the buyback leg bought tokens");
        assertGt(toLiq, 0, "the liquidity leg deployed quote");
        assertEq(vault.firings(), 1);
        assertEq(vault.totalFired(), quoteSpent + toLiq, "totalFired is the measured delta: both legs");
        assertEq(vault.totalTokensBought(), bought);
        assertGe(IERC20(token).balanceOf(address(vault)), bought, "LEG A's tokens are the vault's holding");
        assertGt(pool.shares(address(vault)), 0, "LEG B minted LP shares to the vault");
        assertFalse(vault.autoFired(), "a manual firing never touches the auto latch");

        // Repeatable: fund again, fire again.
        vm.deal(address(vault), address(vault).balance + 0.01 ether);
        vm.prank(CREATOR);
        vault.fire(false, 0);
        assertEq(vault.firings(), 2);
    }

    function test_ManualFire_StrangerRefused() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        _seed(token, vault);
        vault.pull();
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.fire(false, 0);
        assertEq(vault.firings(), 0);
    }

    /// AUTO: permissionless once the trigger is met, and ONE-SHOT. A second
    /// auto firing is refused by name; the creator's manual path stays open.
    function test_AutoFire_LatchesOnce() public {
        (address token, SigmaBigRed vault) = _launch(5000, 1); // trigger of 1 wei: met by any seeded pool
        _seed(token, vault);
        vault.pull();
        assertTrue(vault.canAutoFire(), "trigger met, budget real, latch armed");

        vm.recordLogs();
        vm.prank(STRANGER);
        vault.fire(true, 0);
        (bool auto_, , uint256 bought,) = _lastFired(vm.getRecordedLogs());
        assertTrue(auto_);
        assertGt(bought, 0);
        assertTrue(vault.autoFired(), "the latch is spent");
        assertFalse(vault.canAutoFire(), "and the UI is told so");

        vm.deal(address(vault), address(vault).balance + 0.01 ether);
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.AutoAlreadyFired.selector);
        vault.fire(true, 0);

        // The creator still has the repeatable path.
        vm.prank(CREATOR);
        vault.fire(false, 0);
        assertEq(vault.firings(), 2);
    }

    function test_AutoFire_TargetNotReached() public {
        (address token, SigmaBigRed vault) = _launch(5000, type(uint256).max);
        _seed(token, vault);
        vault.pull();
        assertFalse(vault.canAutoFire());
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.TargetNotReached.selector);
        vault.fire(true, 0);
        assertFalse(vault.autoFired(), "a refused firing leaves the latch armed");
    }

    function test_AutoFire_DisabledWhenTriggerIsZero() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        _seed(token, vault);
        vault.pull();
        assertFalse(vault.canAutoFire(), "0 disables auto-firing");
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.TargetNotReached.selector);
        vault.fire(true, 0);
    }

    /// A dust-funded auto firing is refused BEFORE the latch is armed, and a
    /// properly funded one still works afterwards — the defect
    /// harness-bigred-latch proves against bytecode, pinned here in Foundry
    /// so the two cannot disagree.
    function test_AutoFire_DustRefusedAndLatchSurvives() public {
        (address token, SigmaBigRed vault) = _launch(5000, 1);
        SigmaPool pool = _seed(token, vault);
        // Below MIN_AUTO_FIRE_BPS_OF_DEPTH (5 bps of depth), well above zero.
        uint256 dust = (pool.reserveQuoteForSizeBound() * 5) / BPS / 2;
        vm.deal(address(vault), dust);
        assertFalse(vault.canAutoFire(), "the UI must not offer a dust firing");
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.FireTooSmall.selector);
        vault.fire(true, 0);
        assertFalse(vault.autoFired(), "the latch was NOT burned");

        vm.deal(address(vault), _cap(pool));
        vm.prank(STRANGER);
        vault.fire(true, 0);
        assertTrue(vault.autoFired());
    }

    /* ── 5. the split ────────────────────────────────────────────────────── */

    /// The buyback leg is EXACTLY budget × bps / 10_000 and the liquidity leg
    /// buys its own token side before pairing, so the vault ends the firing
    /// holding LEG A's tokens AND LEG B's shares.
    function _fireWithSplit(uint16 bps)
        internal
        returns (uint256 quoteSpent, uint256 bought, uint256 toLiq, uint256 shares, uint256 budget)
    {
        (address token, SigmaBigRed vault) = _launch(bps, 0);
        SigmaPool pool = _seed(token, vault);
        // A budget safely under the clamp so the split, not the cap, decides.
        budget = _cap(pool) / 2;
        vm.deal(address(vault), budget);

        vm.recordLogs();
        vm.prank(CREATOR);
        vault.fire(false, 0);
        (, quoteSpent, bought, toLiq) = _lastFired(vm.getRecordedLogs());
        shares = pool.shares(address(vault));

        assertEq(quoteSpent, (budget * bps) / BPS, "LEG A spent exactly the split's share of the budget");
        assertGt(bought, 0);
        assertGe(IERC20(token).balanceOf(address(vault)), bought, "LEG A's tokens stay with the vault");
        // LEG B: half its share buys tokens for sure; the pairing uses up to
        // the other half and refunds the unmatched remainder, so what it
        // consumed sits between its own buy and its whole share.
        uint256 liqShare = budget - quoteSpent;
        assertGe(toLiq, liqShare / 2, "LEG B's own buy was spent");
        assertLe(toLiq, liqShare, "LEG B cannot spend more than its share");
        assertEq(vault.totalFired(), quoteSpent + toLiq);
        assertLe(vault.totalFired(), budget, "nothing beyond the budget left the vault");
        assertEq(address(vault).balance, budget - vault.totalFired(), "the refunded remainder is still here");
    }

    function test_Split_20_80() public {
        (uint256 spent20, uint256 bought20, uint256 liq20, uint256 shares20, uint256 budget) = _fireWithSplit(2000);
        assertEq(spent20, budget / 5);
        assertGt(shares20, 0, "an 80% liquidity leg must mint shares");
        assertGt(liq20, spent20, "at 20/80 the liquidity leg is the larger one");
        assertGt(bought20, 0);
    }

    function test_Split_80_20() public {
        (uint256 spent80, uint256 bought80, uint256 liq80, uint256 shares80, uint256 budget) = _fireWithSplit(8000);
        assertEq(spent80, (budget * 4) / 5);
        assertGt(shares80, 0, "a 20% liquidity leg still mints shares");
        assertGt(spent80, liq80, "at 80/20 the buyback leg is the larger one");
        assertGt(bought80, 0);
    }

    /// The two ends of the slider, compared: more buyback buys more tokens and
    /// mints fewer shares, from the same budget against the same pool.
    function test_Split_EndsOfTheSliderDiffer() public {
        (, uint256 bought20, , uint256 shares20,) = _fireWithSplit(2000);
        (, uint256 bought80, , uint256 shares80,) = _fireWithSplit(8000);
        assertGt(bought80, bought20, "80/20 buys more");
        assertGt(shares20, shares80, "20/80 provides more liquidity");
    }

    /// 100% buyback: LEG B is skipped, so `spent == budget` exactly and the
    /// firing is a pure buy.
    function test_Split_AllBuyback_SkipsLiquidity() public {
        (address token, SigmaBigRed vault) = _launch(10_000, 0);
        SigmaPool pool = _seed(token, vault);
        uint256 budget = _cap(pool) / 2;
        vm.deal(address(vault), budget);
        vm.recordLogs();
        vm.prank(CREATOR);
        vault.fire(false, 0);
        (, uint256 quoteSpent, uint256 bought, uint256 toLiq) = _lastFired(vm.getRecordedLogs());
        assertEq(quoteSpent, budget);
        assertEq(toLiq, 0);
        assertEq(vault.totalFired(), budget);
        assertEq(IERC20(token).balanceOf(address(vault)), bought);
        assertEq(pool.shares(address(vault)), 0);
    }

    /* ── 6. the size cap ─────────────────────────────────────────────────── */

    /// A firing spends at most 0.5% of the pool's size-bound depth, however
    /// much the vault holds. With a 100% buyback the spend is the cap to the
    /// wei; the rest stays in the vault for the next firing.
    function test_SizeCap_ClampsTheBudget() public {
        (address token, SigmaBigRed vault) = _launch(10_000, 0);
        SigmaPool pool = _seed(token, vault);
        uint256 cap = _cap(pool);
        assertGt(cap, 0);
        vm.deal(address(vault), 10 ether); // far more than the cap
        vm.prank(CREATOR);
        vault.fire(false, 0);
        assertEq(vault.totalFired(), cap, "spent exactly MAX_FIRE_BPS_OF_DEPTH of depth");
        assertEq(address(vault).balance, 10 ether - cap, "the rest is still the creator's");
    }

    /// The cap is measured against depth that has MATURED. Liquidity added in
    /// the same block raises nobody's cap.
    function test_SizeCap_IgnoresSameBlockLiquidity() public {
        (address token, SigmaBigRed vault) = _launch(10_000, 0);
        SigmaPool pool = _seed(token, vault);
        uint256 capBefore = _cap(pool);

        // A JIT provider stacks the pool in the firing block.
        vm.prank(BUYER);
        pool.swapQuoteForToken{value: 2 ether}(0, address(0));
        uint256 tokens = IERC20(token).balanceOf(BUYER);
        vm.prank(BUYER);
        IERC20(token).approve(address(pool), tokens);
        vm.prank(BUYER);
        pool.addLiquidity{value: 50 ether}(tokens, 0);
        assertGt(pool.reserveQuote(), capBefore * 100, "fixture: spot depth was inflated");

        uint256 capAfter = _cap(pool);
        assertLe(capAfter, capBefore, "immature depth can only lower the cap, never raise it");

        vm.deal(address(vault), 10 ether);
        vm.prank(CREATOR);
        vault.fire(false, 0);
        assertLe(vault.totalFired(), capBefore, "the firing was bounded by the honest depth");
    }

    /* ── 7. every asset the vault holds has an exit ──────────────────────── */

    function test_Exits_TokensQuoteAndShares() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        SigmaPool pool = _seed(token, vault);
        vault.pull();
        vm.deal(address(vault), _cap(pool) / 2);
        vm.prank(CREATOR);
        vault.fire(false, 0);

        uint256 tokens = IERC20(token).balanceOf(address(vault));
        uint256 quote = address(vault).balance;
        uint256 shares = vault.poolShares();
        assertGt(tokens, 0);
        assertGt(quote, 0, "fixture: LEG B's unmatched remainder is still here");
        assertGt(shares, 0);
        assertEq(shares, pool.shares(address(vault)));

        // Stranger: none of the three.
        vm.startPrank(STRANGER);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.withdrawTokens(tokens);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.withdrawQuote(quote);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.removeLiquidityToCreator(shares, 0, 0);
        vm.stopPrank();

        // Creator: all three, ungated on any threshold.
        uint256 tokBefore = IERC20(token).balanceOf(CREATOR);
        uint256 ethBefore = CREATOR.balance;
        vm.startPrank(CREATOR);
        vault.withdrawTokens(tokens);
        vault.withdrawQuote(quote);
        vault.removeLiquidityToCreator(shares, 0, 0);
        vm.stopPrank();
        assertEq(IERC20(token).balanceOf(address(vault)), 0, "every token left");
        assertEq(address(vault).balance, 0, "every wei left");
        assertEq(vault.poolShares(), 0, "every share was redeemed");
        assertGt(IERC20(token).balanceOf(CREATOR) - tokBefore, tokens, "creator got the tokens plus the LP's token leg");
        assertGt(CREATOR.balance - ethBefore, quote, "creator got the quote plus the LP's quote leg");

        // Zero amounts are refused rather than silently succeeding.
        vm.startPrank(CREATOR);
        vm.expectRevert(SigmaBigRed.NothingToClaim.selector);
        vault.withdrawTokens(0);
        vm.expectRevert(SigmaBigRed.NothingToClaim.selector);
        vault.withdrawQuote(0);
        vm.expectRevert(SigmaBigRed.NothingToClaim.selector);
        vault.removeLiquidityToCreator(0, 0, 0);
        vm.stopPrank();
    }

    function test_WithdrawQuote_RefusesMoreThanHeld() public {
        (, SigmaBigRed vault) = _launch(5000, 0);
        vm.deal(address(vault), 1 ether);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.NothingToClaim.selector);
        vault.withdrawQuote(1 ether + 1);
    }

    /* ── 8. views ────────────────────────────────────────────────────────── */

    function test_MarketCapQuote() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        assertEq(vault.marketCapQuote(), 0, "no pool, no price");
        SigmaPool pool = _seed(token, vault);
        uint256 expected = (pool.reserveQuote() * IERC20(token).totalSupply()) / pool.reserveToken();
        assertEq(vault.marketCapQuote(), expected);
    }
}
