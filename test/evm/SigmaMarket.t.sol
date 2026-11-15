// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketDeployer} from "../../contracts/evm/SigmaMarketDeployer.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaBondingCurve} from "../../contracts/evm/SigmaBondingCurve.sol";
import {SigmaFeeSplit} from "../../contracts/evm/SigmaFeeSplit.sol";
import {SigmaCurveMath} from "../../contracts/evm/SigmaCurveMath.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaBigRed} from "../../contracts/evm/SigmaBigRed.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {SigmaBagworkToken} from "../../contracts/evm/SigmaBagworkToken.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";

/// The per-token venue's OWN guarantees — the things the shared curve had no
/// analogue for, or that the split could have broken. Stage 2 exit criteria
/// (docs: per-token design §7):
///   · same mechanics as the shared curve: a differential run, wei for wei;
///   · decision item 6: the bundled creator buy passes during the delay, any
///     separate buy (creator included) and any sell before the open reverts;
///   · snipe tiers 9900 / 4950 / 2475 / 0 at step 1, creator exempt;
///   · the opening buy's tokens AND refund go to the creator, never the factory;
///   · openingBuy is factory-only, one-shot, creation-block-only;
///   · every keyed getter / entry point refuses another token;
///   · the token, Gold, Big Red and Bagwork bindings land on the MARKET;
///   · SigmaPool reads `splits(token)` from the market after migrate;
///   · the registry, the pause, and the immutability of a live market.
contract SigmaMarketTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaMarketLens internal lens;
    SigmaBigRedFactory internal bigRedFactory;
    SigmaPoolFactory internal poolFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TEAM = address(0x7EA4);
    address internal constant BUYER = address(0xB0B);
    address internal constant WHALE = address(0x3A1E);
    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant MAXD = type(uint256).max;

    function setUp() public {
        bigRedFactory = new SigmaBigRedFactory();
        poolFactory = new SigmaPoolFactory();
        factory = _newFactory(AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, true, address(bigRedFactory), address(poolFactory));
        lens = _lens(factory);
        vm.startPrank(AUTHORITY);
        factory.setGoldFactory(address(new SigmaGoldFactory()));
        factory.setBagworkConfig(address(new SigmaBagworkFactory()));
        vm.stopPrank();
        vm.deal(CREATOR, 1_000 ether);
        vm.deal(BUYER, 1_000 ether);
        vm.deal(WHALE, 1_000 ether);
    }

    function _plain(uint32 delay) internal returns (address token, SigmaMarket m) {
        vm.prank(CREATOR);
        token = factory.createLaunchSplit("Plain", "PLN", delay, 255, TEAM, 10, 60, 0, 0, 0);
        m = _mkt(factory, token);
    }

    // ── Same mechanics as the shared curve, wei for wei ─────────────────────

    /// The same split, the same trades at the same timestamps, on the shared
    /// curve and on a per-token market: every reserve, every fee bucket and
    /// every claimable must agree exactly. This is the property "same
    /// mechanics" means, checked by execution rather than by reading.
    function test_DifferentialAgainstSharedCurve() public {
        SigmaBondingCurve curve =
            new SigmaBondingCurve(AUTHORITY, TREASURY, INIT_VQ, MIN_BUY, 0, true, address(0), address(poolFactory));

        vm.prank(CREATOR);
        address ct = curve.launchAndBuySplit{value: 0.3 ether}("C", "C", 0, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        vm.prank(CREATOR);
        address mt = factory.launchAndBuySplit{value: 0.3 ether}("M", "M", 0, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, mt);

        // A sniper inside the window, then ordinary trades after it.
        vm.prank(BUYER);
        curve.buy{value: 0.2 ether}(ct, 1, address(0), MAXD);
        vm.prank(BUYER);
        m.buy{value: 0.2 ether}(mt, 1, address(0), MAXD);
        vm.warp(block.timestamp + 1);
        vm.prank(WHALE);
        curve.buy{value: 0.7 ether}(ct, 1, address(0), MAXD);
        vm.prank(WHALE);
        m.buy{value: 0.7 ether}(mt, 1, address(0), MAXD);
        vm.warp(block.timestamp + 10);
        uint256 half = IERC20(ct).balanceOf(WHALE) / 2;
        assertEq(half, IERC20(mt).balanceOf(WHALE) / 2, "fills diverged before the sell");
        vm.startPrank(WHALE);
        IERC20(ct).approve(address(curve), half);
        curve.sell(ct, half, 1, address(0), MAXD);
        IERC20(mt).approve(address(m), half);
        m.sell(mt, half, 1, address(0), MAXD);
        vm.stopPrank();

        _assertSameState(curve, ct, m, mt);
        for (uint256 i = 0; i < 4; i++) {
            address who = [CREATOR, TEAM, TREASURY, BUYER][i];
            assertEq(curve.claimable(who), m.claimable(who), "a claimable diverged");
            assertEq(IERC20(ct).balanceOf(who), IERC20(mt).balanceOf(who), "a token balance diverged");
        }
        assertEq(address(curve).balance, address(m).balance, "the venues hold different ETH");
    }

    function _assertSameState(SigmaBondingCurve curve, address ct, SigmaMarket m, address mt) internal view {
        MarketView memory v = _view(m);
        (bool ok, bytes memory ret) = address(curve).staticcall(abi.encodeWithSignature("markets(address)", ct));
        require(ok, "curve.markets reverted");
        MarketView memory c = abi.decode(ret, (MarketView));
        assertEq(v.virtualQuote, c.virtualQuote, "virtualQuote");
        assertEq(v.virtualToken, c.virtualToken, "virtualToken");
        assertEq(v.realQuoteReserves, c.realQuoteReserves, "realQuoteReserves");
        assertEq(v.realTokenReserves, c.realTokenReserves, "realTokenReserves");
        assertEq(v.lpFeeReserve, c.lpFeeReserve, "lpFeeReserve");
        assertEq(v.protocolFeeReserve, c.protocolFeeReserve, "protocolFeeReserve");
        assertEq(v.lastActivityAt, c.lastActivityAt, "lastActivityAt");
        assertEq(v.tradingStartsAt, c.tradingStartsAt, "tradingStartsAt");
        assertEq(v.token, mt, "markets(token).token is the market's own token");
    }

    // ── Decision item 6: the delay ──────────────────────────────────────────

    function test_Item6_BundledCreatorBuyPassesDuringDelay() public {
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: 0.1 ether}("D", "D", 3_600, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, token);
        assertGt(IERC20(token).balanceOf(CREATOR), 0, "the bundled buy did not deliver during the delay");
        assertEq(m.tradingStartsAt(), block.timestamp + 3_600, "open time");
        assertTrue(m.openingBuyDone(), "the one-shot was not consumed");
    }

    function test_Item6_SeparateBuysAndSellsRevertBeforeOpen() public {
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: 0.1 ether}("D", "D", 3_600, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, token);

        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m.buy{value: 0.01 ether}(token, 1, address(0), MAXD);

        vm.prank(BUYER);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m.buy{value: 0.01 ether}(token, 1, address(0), MAXD);

        uint256 bal = IERC20(token).balanceOf(CREATOR);
        vm.startPrank(CREATOR);
        IERC20(token).approve(address(m), bal);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m.sell(token, bal, 1, address(0), MAXD);
        vm.stopPrank();

        // At the open both directions work.
        vm.warp(m.tradingStartsAt());
        vm.prank(BUYER);
        m.buy{value: 0.01 ether}(token, 1, address(0), MAXD);
        vm.prank(CREATOR);
        m.sell(token, bal / 2, 1, address(0), MAXD);
    }

    function test_Item6_CreateWithoutBuyThenCreatorBuyIsGated() public {
        (address token, SigmaMarket m) = _plain(600);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m.buy{value: 0.01 ether}(token, 1, address(0), MAXD);
    }

    // ── openingBuy: factory-only, one-shot, creation block only ─────────────

    function test_OpeningBuyIsFactoryOnly() public {
        (, SigmaMarket m) = _plain(0);
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.NotOpeningBuy.selector);
        m.openingBuy{value: 0.01 ether}(0.01 ether, 1);
    }

    function test_OpeningBuyIsOneShot() public {
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: 0.01 ether}("O", "O", 0, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, token);
        vm.deal(address(factory), 1 ether);
        vm.prank(address(factory));
        vm.expectRevert(SigmaMarket.NotOpeningBuy.selector);
        m.openingBuy{value: 0.01 ether}(0.01 ether, 1);
    }

    function test_OpeningBuyOnlyInCreationBlock() public {
        (, SigmaMarket m) = _plain(0);
        vm.warp(block.timestamp + 1);
        vm.deal(address(factory), 1 ether);
        vm.prank(address(factory));
        vm.expectRevert(SigmaMarket.NotOpeningBuy.selector);
        m.openingBuy{value: 0.01 ether}(0.01 ether, 1);
    }

    /// A graduating opening buy is clamped: the refund — and the tokens —
    /// go to the CREATOR. The shared curve's `_send(msg.sender, …)` would have
    /// stranded both in the factory.
    function test_OpeningBuyRefundAndTokensGoToCreator() public {
        uint256 before = CREATOR.balance;
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: 20 ether}("R", "R", 0, 255, TEAM, 10, 60, 0, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, token);
        MarketView memory v = _view(m);
        assertEq(v.realTokenReserves, 0, "fixture: 20 ETH must sell the curve out");
        assertEq(IERC20(token).balanceOf(CREATOR), SigmaCurveMath.CURVE_TOKENS, "the creator holds the whole curve");
        assertEq(address(factory).balance, 0, "ETH stranded in the factory");
        assertEq(IERC20(token).balanceOf(address(factory)), 0, "tokens stranded in the factory");
        uint256 spent = before - CREATOR.balance;
        assertLt(spent, 20 ether, "no refund reached the creator");
        // The creator paid no snipe tax, so what they spent is the curve's
        // raise plus the fee — nothing went to the LP as tax.
        assertEq(spent, v.realQuoteReserves + _feeCut(spent, 130), "the creator was taxed or the refund is wrong");
    }

    // ── Snipe tiers at step 1, creator exempt ───────────────────────────────

    function test_SnipeTiersAtStepOne() public {
        (address token, SigmaMarket m) = _plain(0);
        assertEq(m.snipeTaxStep(), 1, "fixture: forge's chain id is a step-1 chain");
        // Anchored on the market's own open, not block.timestamp: via-IR may
        // re-read the timestamp after vm.warp (forge lint
        // environment-read-across-mutation).
        uint256 t0 = m.tradingStartsAt();
        assertEq(m.snipeTaxBpsFor(BUYER), 9_900);
        vm.warp(t0 + 1);
        assertEq(m.snipeTaxBpsFor(BUYER), 4_950);
        vm.warp(t0 + 2);
        assertEq(m.snipeTaxBpsFor(BUYER), 2_475);
        vm.warp(t0 + 3);
        assertEq(m.snipeTaxBpsFor(BUYER), 0);
        vm.warp(t0);
        assertEq(m.snipeTaxBpsFor(CREATOR), 0, "the creator is exempt at every point");
        // And the trade charges what the view says.
        (,, uint256 snipeTax,) = lens.quoteBuy(token, 1 ether);
        assertEq(snipeTax, _feeCut(1 ether, 9_900), "the lens quotes the opening tier");
    }

    // ── Keyed entry points refuse any other token ───────────────────────────

    function test_WrongKeyReverts() public {
        (address token, SigmaMarket m) = _plain(0);
        (address other,) = _plain(0);
        assertTrue(other != token);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.markets(other);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.splits(other);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.twapPrice(other);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.curveSpot(other);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.isBagwork(other);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.graduate(other);
        vm.prank(BUYER);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.buy{value: 0.01 ether}(other, 1, address(0), MAXD);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        m.sell(other, 1, 0, address(0), MAXD);
        vm.expectRevert(SigmaMarket.UnknownMarket.selector);
        lens.quoteBuy(address(0xDEAD), 1 ether);
    }

    // ── Split validation (the market's constructor, the shared rules) ───────

    function test_SplitRulesRefused() public {
        vm.startPrank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.createLaunchSplit("X", "X", 0, 255, TEAM, 10, 59, 0, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitTeamWalletRequired.selector);
        factory.createLaunchSplit("X", "X", 0, 255, address(0), 10, 60, 0, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SelfReferral.selector);
        factory.createLaunchSplit("X", "X", 0, 255, CREATOR, 10, 60, 0, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, 255, TEAM, 10, 40, 20, 0, 0);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("X", "X", 0, 3, TEAM, 10, 60, 0, 0, 0);
        vm.expectRevert(SigmaFeeSplit.BigRedNothingToRedirect.selector);
        factory.createLaunchSplit("X", "X", 0, 255, TEAM, 70, 0, 0, 5_000, 0);
        vm.expectRevert(SigmaMarket.DelayTooLong.selector);
        factory.createLaunchSplit("X", "X", 24 hours + 1, 255, TEAM, 10, 60, 0, 0, 0);
        vm.stopPrank();
        assertEq(factory.launchCount(), 0, "a refused launch was registered");
    }

    function test_SplitIsReadBackFromImmutables() public {
        (address token, SigmaMarket m) = _plain(0);
        (address tw, uint16 t, uint16 d, uint16 h, uint8 hr) = m.splits(token);
        assertEq(tw, TEAM);
        assertEq(t, 10);
        assertEq(d, 60);
        assertEq(h, 0);
        assertEq(hr, 255);
    }

    // ── Bindings land on the market ─────────────────────────────────────────

    function test_PlainTokenBindsToMarket() public {
        (address token, SigmaMarket m) = _plain(0);
        assertEq(SigmaLaunchToken(token).launchpad(), address(m), "token's launchpad");
        assertEq(SigmaLaunchToken(token).creator(), CREATOR);
        assertEq(IERC20(token).totalSupply(), SigmaCurveMath.TOTAL_SUPPLY);
        assertEq(IERC20(token).balanceOf(address(m)), SigmaCurveMath.TOTAL_SUPPLY, "the whole supply sits on the market");
        assertEq(IERC20(token).balanceOf(address(factory.tokenFactory())), 0);
    }

    function test_GoldAndBigRedBindToMarket() public {
        vm.prank(CREATOR);
        address token = factory.createLaunchSplit("G", "G", 0, 12, TEAM, 10, 40, 20, 5_000, 0);
        SigmaMarket m = _mkt(factory, token);
        assertEq(m.kind(), 1, "a holders share makes a Gold market");
        assertEq(SigmaGoldToken(payable(token)).launchpad(), address(m), "Gold token's launchpad");
        assertEq(IERC20(token).balanceOf(address(m)), SigmaCurveMath.TOTAL_SUPPLY);
        address vault = m.bigRed();
        assertTrue(vault != address(0), "no vault");
        assertEq(SigmaBigRed(payable(vault)).curve(), address(m), "vault's curve");
        assertEq(SigmaBigRed(payable(vault)).token(), token);
        assertEq(SigmaBigRed(payable(vault)).creator(), CREATOR);
    }

    function test_BagworkBindsToMarket() public {
        vm.prank(CREATOR);
        address token = factory.createBagworkLaunch("B", "B", 0, 0, 100, 0);
        SigmaMarket m = _mkt(factory, token);
        assertEq(m.kind(), 2);
        assertTrue(m.isBagwork(token));
        assertEq(SigmaBagworkToken(token).launchpad(), address(m), "Bagwork token's venue");
        (address tw, uint16 t, uint16 d, uint16 h, uint8 hr) = m.splits(token);
        assertEq(tw, address(0));
        assertEq(t, 0);
        assertEq(d, 70, "Bagwork records the all-dev split");
        assertEq(h, 0);
        assertEq(hr, 255);
    }

    // ── Graduation → migrate → the pool reads the market's split ────────────

    function test_PoolReadsSplitFromMarketAfterMigrate() public {
        (address token, SigmaMarket m) = _plain(0);
        vm.warp(block.timestamp + 10);
        vm.prank(WHALE);
        m.buy{value: 20 ether}(token, 1, address(0), MAXD);
        m.graduate(token);

        // Permissionless (pump.fun parity): a plain buyer migrates.
        vm.prank(BUYER);
        address pool = m.migrate(token);
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaMarket.AlreadyGraduated.selector);
        m.migrate(token);
        assertEq(SigmaPool(payable(pool)).launchpad(), address(m), "the pool's launchpad is the market");
        assertTrue(SigmaPool(payable(pool)).seeded());
        (address tw, uint16 t,) = SigmaPool(payable(pool)).launchSplit();
        assertEq(tw, TEAM, "the pool read the market's team wallet");
        assertEq(t, 10, "and its team share");

        uint256 teamBefore = SigmaPool(payable(pool)).claimable(TEAM);
        vm.prank(BUYER);
        SigmaPool(payable(pool)).swapQuoteForToken{value: 1 ether}(1, address(0), MAXD);
        assertGt(SigmaPool(payable(pool)).claimable(TEAM), teamBefore, "the pool did not pay the market's team wallet");
        assertEq(_view(m).pool, pool, "markets(token).pool");
    }

    // ── Registry ────────────────────────────────────────────────────────────

    function test_RegistryAndDistinctMarkets() public {
        vm.recordLogs();
        (address a, SigmaMarket ma) = _plain(0);
        (address b, SigmaMarket mb) = _plain(0);
        assertTrue(address(ma) != address(mb), "the same creator got the same market twice");
        assertEq(factory.marketOf(a), address(ma));
        assertEq(factory.marketOf(b), address(mb));
        assertTrue(factory.isMarket(address(ma)) && factory.isMarket(address(mb)));
        assertEq(factory.allMarkets(0), address(ma));
        assertEq(factory.marketCount(), 2);
        assertEq(factory.creatorNonce(CREATOR), 2);
        assertEq(ma.factory(), address(factory));
        assertEq(SigmaMarketDeployer(factory.deployer()).factory(), address(factory));
    }

    function test_DeployerIsFactoryOnly() public {
        SigmaMarket.Init memory p;
        SigmaMarketDeployer d = factory.deployer();
        vm.expectRevert(SigmaMarketDeployer.NotFactory.selector);
        d.deploy(bytes32(0), p);
    }

    // ── Pause: creates and buys only ────────────────────────────────────────

    function test_PauseStopsCreateAndBuyNotSellOrClaim() public {
        (address token, SigmaMarket m) = _plain(0);
        vm.warp(block.timestamp + 10);
        vm.prank(BUYER);
        m.buy{value: 1 ether}(token, 1, address(0), MAXD);

        vm.prank(AUTHORITY);
        factory.setPaused(true);

        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.Paused.selector);
        factory.createLaunchSplit("P", "P", 0, 255, TEAM, 10, 60, 0, 0, 0);
        vm.prank(BUYER);
        vm.expectRevert(SigmaMarket.Paused.selector);
        m.buy{value: 0.1 ether}(token, 1, address(0), MAXD);

        uint256 bal = IERC20(token).balanceOf(BUYER);
        vm.startPrank(BUYER);
        IERC20(token).approve(address(m), bal);
        m.sell(token, bal, 1, address(0), MAXD);
        vm.stopPrank();
        vm.prank(TEAM);
        m.claim();
    }

    // ── A live market cannot be re-priced ───────────────────────────────────

    function test_GraduationFeeIsSnapshottedTreasuryIsLive() public {
        (address token, SigmaMarket m) = _plain(0);
        assertEq(m.graduationFeeBps(), 0);
        address newTreasury = address(0x7EEB);
        bytes memory call_ = abi.encodeCall(SigmaLaunchFactory.setConfig, (newTreasury, 100));
        vm.startPrank(AUTHORITY);
        factory.scheduleAdmin(call_);
        vm.warp(block.timestamp + 48 hours);
        factory.executeAdmin(call_);
        vm.stopPrank();
        assertEq(m.graduationFeeBps(), 0, "a live market's graduation fee moved");

        vm.prank(WHALE);
        m.buy{value: 20 ether}(token, 1, address(0), MAXD);
        MarketView memory v = _view(m);
        m.graduate(token);
        assertEq(m.claimable(newTreasury), v.protocolFeeReserve, "Sigma's held leg went to the live treasury, with no graduation fee");
        assertEq(m.claimable(TREASURY), 0);
        (address t2, SigmaMarket m2) = _plain(0);
        t2;
        assertEq(m2.graduationFeeBps(), 100, "a new launch takes the new fee");
    }
}
