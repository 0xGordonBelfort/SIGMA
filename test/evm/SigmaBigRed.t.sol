// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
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
///
/// ── THE PER-TOKEN VENUE ──
/// Ported from the shared SigmaBondingCurve: creates go through
/// SigmaLaunchFactory (`launchpad`), every trade / claim / graduation through
/// the token's own SigmaMarket (`_m(token)`), quotes through SigmaMarketLens.
/// The vault is created by the MARKET's constructor, so its `curve` is the
/// market and `pull()` sweeps that market's `claimable`. Balances are per
/// market: a payee's accrual on one market is not visible on another.
contract SigmaBigRedTest is MarketTestBase {
    SigmaLaunchFactory internal launchpad;
    SigmaMarketLens internal lens;
    SigmaBigRedFactory internal factory;
    SigmaPoolFactory internal poolFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant BUYER = address(0xB0B);
    address internal constant STRANGER = address(0x57);
    /// The team wallet, for the Big-Red-plus-team-share section.
    address internal constant PARTNER = address(0xBEEF);
    /// A second creator, so a split vault market and an all-dev control can be
    /// compared through `claimable` without their legs summing into one
    /// balance.
    address internal constant CONTROL_CREATOR = address(0xDECAF);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant BPS = 10_000;

    event Fired(bool auto_, uint256 quoteSpent, uint256 tokensBought, uint256 quoteToLiquidity);

    function setUp() public {
        factory = new SigmaBigRedFactory();
        poolFactory = new SigmaPoolFactory();
        launchpad = _newFactory(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(factory), address(poolFactory)
        );
        lens = _lens(launchpad);
        vm.deal(CREATOR, 100 ether);
        vm.deal(BUYER, 100 ether);
        vm.deal(STRANGER, 100 ether);
        vm.warp(1_000_000);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// Each launch's market, recorded at create so `_m` makes no external
    /// call: a `vm.prank` placed before `_m(token).buy(...)` must reach the
    /// trade, not a `marketOf` lookup.
    mapping(address => SigmaMarket) internal marketFor;

    /// The token's own market (registered by the factory at create).
    function _m(address token) internal view returns (SigmaMarket m) {
        m = marketFor[token];
        if (address(m) == address(0)) m = _mkt(launchpad, token);
    }

    /// `markets(token)`'s slot 11 is `bigRed` (read by name through
    /// MarketTestBase._view, which keeps the exact 18-element arity).
    function _vaultOf(address token) internal view returns (SigmaBigRed vault) {
        vault = SigmaBigRed(payable(_view(_m(token)).bigRed));
    }

    function _launch(uint16 buybackBps, uint256 trigger) internal returns (address token, SigmaBigRed vault) {
        return _launchAs(CREATOR, buybackBps, trigger);
    }

    /// The same, under a named creator — the split/all-dev comparison in
    /// section 2b needs two markets whose creator legs stay separable. The
    /// all-dev split: the vault takes the whole leg, as before the pivot.
    function _launchAs(address creator, uint16 buybackBps, uint256 trigger)
        internal
        returns (address token, SigmaBigRed vault)
    {
        vm.prank(creator);
        token = launchpad.createLaunchSplit(
            "BigRed", "BRED", 0, 255, address(0), 0, 70, 0, buybackBps, trigger
        );
        marketFor[token] = _mkt(launchpad, token);
        vault = _vaultOf(token);
        vm.warp(vm.getBlockTimestamp() + 10); // past the snipe window
    }

    /// A vault market with a TEAM WALLET: 10 / 60 / 0, so the vault takes the
    /// dev 60 and PARTNER the team 10 (O3: the vault redirects the dev share
    /// only).
    function _launchWithTeam(address creator, uint16 buybackBps)
        internal
        returns (address token, SigmaBigRed vault)
    {
        vm.prank(creator);
        token = launchpad.createLaunchSplit("BigRed", "BRED", 0, 255, PARTNER, 10, 60, 0, buybackBps, 0);
        marketFor[token] = _mkt(launchpad, token);
        vault = _vaultOf(token);
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// Slot 8 of the same 18-element tuple: `protocolFeeReserve`, Sigma's leg,
    /// held rather than credited during bonding. Exact arity, as above.
    function _protoReserve(address token) internal view returns (uint256 protoRes) {
        protoRes = _view(_m(token)).protocolFeeReserve;
    }

    /* ── the legs, derived from the curve's own constants ────────────────── */
    //
    // ⚠️ NO FEE FIGURE IS SPELLED OUT AS A LITERAL HERE. The absolute pins live
    // in FeeSplit.t.sol's test_assert_three_term, which is the one anchor for
    // the whole EVM suite; a second set of literals in this file would be a
    // second thing to re-type when a constant moves, and the two would
    // eventually disagree. THE SHARES ARE CUT FROM THE LEG, NOT THE FEE —
    // `_routeFee` floors the leg from the fee once and then floors team and
    // holders from the leg, the dev taking the remainder.

    function _fee(uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the curve's feeCut does since review fix EVM-10.
        return _feeCut(amount, launchpad.TRADE_FEE_BPS());
    }

    /// The whole creator leg, 70 bps of the fee — what the vault takes on an
    /// all-dev market.
    function _wholeLeg(uint256 fee) internal view returns (uint256) {
        return (fee * launchpad.CREATOR_FEE_BPS()) / launchpad.TRADE_FEE_BPS();
    }

    /// `bps` of the leg — a team or holders share.
    function _share(uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_wholeLeg(fee) * bps) / launchpad.CREATOR_FEE_BPS();
    }

    /// The dev share of a 10 / 60 / 0 market: the leg less the team's 10.
    function _devOf10_60(uint256 fee) internal view returns (uint256) {
        return _wholeLeg(fee) - _share(fee, 10);
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * launchpad.LP_FEE_BPS()) / launchpad.TRADE_FEE_BPS();
    }

    /// Sigma's leg as the REMAINDER `_routeFee` actually books.
    function _sigmaLeg(uint256 fee) internal view returns (uint256) {
        return fee - _wholeLeg(fee) - _lp(fee);
    }

    /// Graduate, deploy a pool, migrate (authority flow), point the vault at it,
    /// and roll a block so the pre-block depth is populated.
    function _seed(address token, SigmaBigRed vault) internal returns (SigmaPool pool) {
        vm.prank(BUYER);
        _m(token).buy{value: 10 ether}(token, 1, address(0), type(uint256).max); // clamps to the curve's remaining supply
        _m(token).graduate(token);
        vm.prank(AUTHORITY);
        pool = SigmaPool(payable(_m(token).migrate(token)));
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
        assertTrue(address(vault) != address(0), "createLaunchSplit with a buyback split must attach a vault");
        assertEq(vault.creator(), CREATOR);
        assertEq(vault.token(), token);
        assertEq(vault.curve(), address(_m(token)), "the vault reports to the token's own market");
        assertEq(uint256(vault.buybackBps()), 5000);
        assertEq(vault.autoTriggerMarketCap(), 1 ether);
        assertEq(vault.pool(), address(0), "no pool before graduation");
        assertFalse(vault.autoFired());
        assertFalse(vault.canAutoFire(), "fail closed with no pool");
    }

    function test_CreateWithoutSplit_AttachesNoVault() public {
        vm.prank(CREATOR);
        address token = launchpad.createLaunchSplit("Plain", "PLN", 0, 255, address(0), 0, 70, 0, 0, 0);
        marketFor[token] = _mkt(launchpad, token);
        assertEq(address(_vaultOf(token)), address(0), "0 bps is the request for no Big Red");
    }

    function test_CreateRefusesSplitAboveDenominator() public {
        vm.prank(CREATOR);
        // Raised by the market's constructor, bubbled through the deployer.
        vm.expectRevert(SigmaMarket.FeeTooHigh.selector);
        launchpad.createLaunchSplit("X", "X", 0, 255, address(0), 0, 70, 0, 10_001, 0);
    }

    function test_CreateRefusesWhenFactoryUnset() public {
        SigmaLaunchFactory bare = _newFactory(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, false, address(0), address(new SigmaPoolFactory())
        );
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.ZeroAddress.selector);
        bare.createLaunchSplit("X", "X", 0, 255, address(0), 0, 70, 0, 5000, 0);
    }

    /* ── 2. the fee stream and pull() ────────────────────────────────────── */

    /// The creator leg is credited to the VAULT, not the creator — a redirect
    /// of the creator's own share — and pull() sweeps it in. Permissionless.
    ///
    /// ⚠️ THE LEG IS THE WHOLE 70. This market's split is all-dev (0 / 70 / 0),
    /// so the vault — the dev share's recipient — takes the entire creator leg
    /// (fee-split pivot O3: the vault redirects the DEV share, which here is
    /// everything). Derived from the constants, so a leg that moves again
    /// fails here rather than being re-typed.
    function test_CreatorLegAccruesToVault_AndPull() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        // Typed, not a bare literal: `1 ether * uint16` takes the literal's
        // mobile type (uint64) and 1.3e20 overflows it before the division.
        uint256 spend = 1 ether;
        vm.prank(BUYER);
        _m(token).buy{value: spend}(token, 1, address(0), type(uint256).max);
        uint256 fee = _fee(spend);
        uint256 leg = _wholeLeg(fee);
        assertEq(_m(token).claimable(address(vault)), leg, "the vault holds the creator leg");
        assertEq(_m(token).claimable(CREATOR), 0, "the creator is not paid directly");

        vm.prank(STRANGER);
        vault.pull();
        assertEq(address(vault).balance, leg, "pull() moved the leg in, to the wei");
        assertEq(_m(token).claimable(address(vault)), 0);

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
        pool.swapQuoteForToken{value: 1 ether}(0, address(0), type(uint256).max);
        uint256 owed = pool.claimable(address(vault));
        assertGt(owed, 0);
        uint256 before = address(vault).balance;
        vault.claimFromPool();
        assertEq(address(vault).balance - before, owed);
    }

    /* ── 2b. Big Red AND a team wallet on the same market ────────────────── */
    //
    // The pivot's rule, in one sentence (O3): THE VAULT REDIRECTS THE DEV SHARE
    // ONLY. So on a 10 / 60 / 0 market with a vault, the team wallet takes its
    // 10 bps of the leg and the VAULT takes the creator's 60 — the team share is
    // the partner's by contract, and the vault is a redirect of the creator's
    // own share, not a claim on the partner's.
    //
    // ⚠️ WHY THIS LIVES HERE AND NOT IN LaunchReferral.t.sol. That suite already
    // pins the ACCRUAL split on a vault market and is the right home for it.
    // What it cannot reach is whether the two payees can actually TAKE the
    // money: it builds its curve with `poolFactory_ = address(0)` and imports
    // no SigmaBigRed, so it has no vault handle to call `pull()` on. These
    // three add the half that needs the vault — the sweep off the curve, the
    // wei-identical treasury control, and the sell path — directly beside the
    // all-dev twin above, so the pair reads as one statement about the same 70.
    //
    // ⚠️ CREATION-TIME ONLY, BECAUSE THE EVM HAS NO OTHER DOOR. Solana can turn
    // a vault on after the fact with `configure_big_red`; on this curve the
    // vault is attached by `createLaunchSplit` alone and there is no setter, and
    // the split is written in the same call, so "a market with both" is one
    // launched with both. If a post-hoc attach is ever added, it needs its own
    // case here.

    /// The split, and then the sweep: both payees get their share OFF the curve.
    function test_BigRedWithPartner_VaultTakesRemainder_PartnerTakesSlice() public {
        (address token, SigmaBigRed vault) = _launchWithTeam(CREATOR, 5000);

        uint256 spend = 1 ether; // typed, not a bare literal — see the twin above
        vm.prank(BUYER);
        _m(token).buy{value: spend}(token, 1, address(0), type(uint256).max);
        uint256 fee = _fee(spend);

        assertEq(
            _m(token).claimable(address(vault)),
            _devOf10_60(fee),
            "the vault takes the DEV share of the leg"
        );
        assertEq(_m(token).claimable(PARTNER), _share(fee, 10), "the team wallet takes its own share");
        assertEq(_m(token).claimable(CREATOR), 0, "the creator is paid directly on neither leg");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "and Sigma's leg is not involved");

        // CONSERVATION: the two payees together are the same gross creator leg
        // the unreferred vault above took alone. This is the assertion that
        // would fail if the slice were ever charged "on top" of the leg.
        assertEq(
            _m(token).claimable(address(vault)) + _m(token).claimable(PARTNER),
            _wholeLeg(fee),
            "vault + partner == the gross creator leg, to the wei"
        );

        // THE SWEEP. Accrual is not payment: `claimable` is a promise, and the
        // vault's leg and the partner's slice leave the curve by two different
        // doors — pull() (permissionless, into the vault) and claim() (the
        // partner's own). Neither had been exercised on a market carrying both.
        vm.prank(STRANGER);
        vault.pull();
        assertEq(address(vault).balance, _devOf10_60(fee), "pull() moved the vault's 60 in");
        assertEq(_m(token).claimable(address(vault)), 0, "and cleared the vault's balance");

        vm.prank(PARTNER);
        _m(token).claim();
        assertEq(PARTNER.balance, _share(fee, 10), "the partner claimed its 10, to the wei");
        assertEq(_m(token).claimable(PARTNER), 0, "and its balance is cleared");
    }

    /// PROPERTY 1 ON A VAULT MARKET: Sigma's leg is a function of the fee alone.
    /// Two identical vault markets, two identical buys, one referred — the
    /// treasury and LP accruals must match TO THE WEI. Derived from two live
    /// markets rather than from arithmetic, because the arithmetic is what is
    /// under test: the fold moves money only WITHIN the creator leg, and a fold
    /// that leaked a wei into the remainder would pass every single-market
    /// assertion above.
    function test_BigRedWithPartner_SigmaAndLpIdenticalToUnreferredVault() public {
        (address referred, SigmaBigRed referredVault) = _launchWithTeam(CREATOR, 5000);
        (address control, SigmaBigRed controlVault) = _launchAs(CONTROL_CREATOR, 5000, 0);

        uint256 spend = 1 ether;
        vm.prank(BUYER);
        _m(referred).buy{value: spend}(referred, 1, address(0), type(uint256).max);
        vm.prank(BUYER);
        _m(control).buy{value: spend}(control, 1, address(0), type(uint256).max);

        assertGt(_protoReserve(referred), 0, "fixture: the buys actually accrued");
        assertEq(
            _protoReserve(referred), _protoReserve(control), "Sigma must not notice the referral"
        );

        // The LP leg too, read off the same tuple's slot 7.
        uint256 lpReferred = _view(_m(referred)).lpFeeReserve;
        uint256 lpControl = _view(_m(control)).lpFeeReserve;
        assertEq(lpReferred, lpControl, "nor must the LP's");

        // And the leg is conserved across the two vaults: the referred market's
        // vault plus its partner equals what the control's vault took alone.
        // (Per market: each vault's and the partner's balance is on its own
        // market's contract.)
        assertEq(
            _m(referred).claimable(address(referredVault)) + _m(referred).claimable(PARTNER),
            _m(control).claimable(address(controlVault)),
            "referred vault + partner == the unreferred vault's whole leg"
        );
        assertGt(_m(referred).claimable(PARTNER), 0, "fixture: the partner was actually paid");
    }

    /// The sell path routes through the same `_routeFee`, so the rule must
    /// hold there too. Guards against a read of the split or of `m.bigRed` in
    /// buy alone — which would compile, pass both tests above, and silently
    /// hand the vault the partner's share on every sell.
    function test_BigRedWithPartner_HoldsOnTheSellPath() public {
        (address token, SigmaBigRed vault) = _launchWithTeam(CREATOR, 5000);

        vm.prank(BUYER);
        _m(token).buy{value: 1 ether}(token, 1, address(0), type(uint256).max);
        uint256 vaultBefore = _m(token).claimable(address(vault));
        uint256 partnerBefore = _m(token).claimable(PARTNER);

        // Half, so sell()'s clamp to realQuoteReserves stays out of the
        // comparison — a sole holder's 100% sell is owed one wei more than the
        // curve holds, a pre-existing quote/sell divergence unrelated to this.
        uint256 half = IERC20(token).balanceOf(BUYER) / 2;
        // From the contract's own view: sellQuoteOut inverts the curve, and an
        // expectation written here would be a second implementation of it.
        ( , uint256 sellFee) = lens.quoteSell(token, half);
        assertGt(sellFee, 0, "fixture: the sell charges a fee");
        vm.prank(BUYER);
        IERC20(token).approve(address(_m(token)), half);
        vm.prank(BUYER);
        _m(token).sell(token, half, 0, address(0), type(uint256).max);

        assertEq(
            _m(token).claimable(address(vault)) - vaultBefore,
            _devOf10_60(sellFee),
            "the sell's dev share went to the vault"
        );
        assertEq(
            _m(token).claimable(PARTNER) - partnerBefore,
            _share(sellFee, 10),
            "and the sell's team share to the partner"
        );
        assertEq(_m(token).claimable(CREATOR), 0, "the creator still takes nothing directly");
    }

    /* ── 3. setPool ──────────────────────────────────────────────────────── */

    function test_SetPool_Guards() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        SigmaPool unseeded = new SigmaPool(address(_m(token)), token, CREATOR, TREASURY, address(0));

        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.NotCreator.selector);
        vault.setPool(address(unseeded));

        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.PoolNotSeeded.selector);
        vault.setPool(address(unseeded));

        SigmaPool wrongToken = new SigmaPool(address(_m(token)), address(0xDEAD), CREATOR, TREASURY, address(0));
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.WrongPoolToken.selector);
        vault.setPool(address(wrongToken));

        SigmaPool wrongPad = new SigmaPool(address(0xDEAD), token, CREATOR, TREASURY, address(0));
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
        pool.swapQuoteForToken{value: 2 ether}(0, address(0), type(uint256).max);
        uint256 tokens = IERC20(token).balanceOf(BUYER);
        vm.prank(BUYER);
        IERC20(token).approve(address(pool), tokens);
        vm.prank(BUYER);
        pool.addLiquidity{value: 50 ether}(tokens, 0, type(uint256).max);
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
        vault.removeLiquidityToCreator(shares, 0, 0, type(uint256).max);
        vm.stopPrank();

        // Creator: all three, ungated on any threshold.
        uint256 tokBefore = IERC20(token).balanceOf(CREATOR);
        uint256 ethBefore = CREATOR.balance;
        vm.startPrank(CREATOR);
        vault.withdrawTokens(tokens);
        vault.withdrawQuote(quote);
        vault.removeLiquidityToCreator(shares, 0, 0, type(uint256).max);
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
        vault.removeLiquidityToCreator(0, 0, 0, type(uint256).max);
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

    /// EVM-9 (review 2026-11-01): the auto trigger reads the pool's TWAP and
    /// an anonymous auto-firing refuses a spot pumped above it in the same
    /// block. At ea096293 both read spot, so a sandwich could trip the trigger
    /// and set the floor at its own price.
    function test_AutoFire_RefusesASpotPumpedAboveTheTwap() public {
        (address token, SigmaBigRed vault) = _launch(5000, 1);
        SigmaPool pool = _seed(token, vault);
        vault.pull();
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 capBefore = vault.marketCapQuote();

        vm.prank(STRANGER);
        pool.swapQuoteForToken{value: 1 ether}(0, address(0), type(uint256).max);
        assertEq(vault.marketCapQuote(), capBefore, "the trigger ignores the same-second pump");
        assertGt(vault.spotMarketCapQuote(), (capBefore * 102) / 100, "fixture: spot is >2% above the TWAP");

        vm.prank(STRANGER);
        vm.expectRevert(SigmaBigRed.PriceOffTwap.selector);
        vault.fire(true, 0);
        assertFalse(vault.autoFired(), "the latch stays armed");

        // Held for a window, the new price IS the market: the firing proceeds.
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        vm.roll(block.number + 1);
        vm.prank(STRANGER);
        vault.fire(true, 0);
        assertTrue(vault.autoFired());
    }

    /// EVM-5: the creator's LP exit carries a deadline.
    function test_RemoveLiquidityToCreator_Deadline() public {
        (, SigmaBigRed vault) = _launch(5000, 0);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.Expired.selector);
        vault.removeLiquidityToCreator(1, 0, 0, vm.getBlockTimestamp() - 1);
    }

    function test_MarketCapQuote() public {
        (address token, SigmaBigRed vault) = _launch(5000, 0);
        assertEq(vault.marketCapQuote(), 0, "no pool, no price");
        SigmaPool pool = _seed(token, vault);
        uint256 spot = (pool.reserveQuote() * IERC20(token).totalSupply()) / pool.reserveToken();
        assertEq(vault.spotMarketCapQuote(), spot, "spot cap, for display");
        // EVM-9: the trigger reads the TWAP; at the seed second it is the seed price.
        assertEq(vault.marketCapQuote(), (pool.twapPrice() * IERC20(token).totalSupply()) / 1e18);
        assertApproxEqRel(vault.marketCapQuote(), spot, 1e9, "TWAP and spot agree at the seed, to price-scale rounding");
    }
}
