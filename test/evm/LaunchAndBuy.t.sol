// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// E1: create a market and take the creator's first position in ONE transaction.
///
/// Every call here passes delaySeconds = 0 and the all-dev split (0 / 70 / 0, no
/// hour). On the per-token venue the bundled buy is `factory.launchAndBuySplit`
/// -> `market.openingBuy` (factory-only, one-shot, creation block), which SKIPS
/// the open time (founder decision item 6) while any separate buy before it
/// reverts TradingNotOpen — asserted in test/evm/TradingStartsAt.t.sol, not here.
///
/// ── WHY THIS CANNOT BE DONE FROM OUTSIDE ──
/// `createLaunchSplit` is not payable and `buy` is a separate function, so an EOA needs
/// two transactions. Between them sits a public mempool and an opening snipe tax
/// that decays to nothing in three seconds — so the creator either pays 99% to be
/// first, or waits and lets someone else be first. There is no multicall, batch or
/// delegatecall anywhere in contracts/evm, so the bundle cannot be assembled
/// off-chain either. Solana gets this free: one transaction carries both
/// instructions (src/lib/solana/useSigma.ts).
///
/// ── THE ASYMMETRY IS THE WHOLE POINT, AND IT IS TESTED BOTH WAYS ──
/// The creator's first buy is exempt from the snipe tax. Everyone else buying in
/// that same block is NOT — `m.createdAt` is still the creation timestamp, so
/// snipeTaxBps(0) = 99% still applies to them. A version that merely backdated
/// createdAt would exempt the creator AND every sniper in the same block, which is
/// the anti-snipe deleted rather than satisfied. test_ThirdPartyInSameBlockStillPaysFullTax
/// is what separates the two implementations.
contract LaunchAndBuyTest is MarketTestBase {
    SigmaLaunchFactory internal factory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant SNIPER = address(0x5171E);
    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant BUY = 0.1 ether;

    function setUp() public {
        factory = _newFactory(
            AUTHORITY, TREASURY, INIT_VQ, MIN_BUY,
            100, false, address(0), address(new SigmaPoolFactory())
        );
        vm.deal(CREATOR, 100 ether);
        vm.deal(SNIPER, 100 ether);
    }

    function test_CreatesAndBuysInOneCall() public {
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: BUY}("Test", "TST", 0, 255, address(0), 0, 70, 0, 0, 0, 1, type(uint256).max);

        assertTrue(token != address(0), "no token was created");
        assertGt(
            IERC20(token).balanceOf(CREATOR),
            0,
            "the creator holds no tokens, so no buy happened inside the call"
        );
        // Asserted on the market's BALANCE rather than by destructuring the Market
        // tuple: that struct is long and its field order has moved before on this
        // branch, so a positional read here would be a second place for an ordinal
        // bug to hide. The ETH arriving is the observable fact that matters. (One
        // contract per token: the ETH is on THIS token's market.)
        assertGt(address(_mkt(factory, token)).balance, 0, "the market holds no ETH, so the buy did not reach it");
    }

    /// The creator's buy must be priced as though the window were already over.
    /// Compared against the same buy on a market warped past the window, which is
    /// the only way to state "untaxed" without restating the tax formula here.
    function test_CreatorPaysNoSnipeTax() public {
        vm.prank(CREATOR);
        address atomic = factory.launchAndBuySplit{value: BUY}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, 1, type(uint256).max);
        uint256 atomicTokens = IERC20(atomic).balanceOf(CREATOR);

        vm.prank(CREATOR);
        address separate = factory.createLaunchSplit("B", "B", 0, 255, address(0), 0, 70, 0, 0, 0);
        vm.warp(block.timestamp + 10); // past SNIPE_TAX_WINDOW, so tax is 0
        SigmaMarket sm = _mkt(factory, separate); // resolved before the prank
        vm.prank(CREATOR);
        sm.buy{value: BUY}(separate, 1, address(0), type(uint256).max);
        uint256 untaxedTokens = IERC20(separate).balanceOf(CREATOR);

        assertEq(
            atomicTokens,
            untaxedTokens,
            "the atomic creator buy was taxed: it bought fewer tokens than the same spend on an untaxed market"
        );
    }

    /// ⚠️ AND THE ANTI-SNIPE STILL BITES EVERYONE ELSE. If this fails while the test
    /// above passes, the exemption was implemented by moving createdAt and the snipe
    /// tax has been removed rather than bypassed for one party.
    function test_ThirdPartyInSameBlockStillPaysFullTax() public {
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: BUY}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, 1, type(uint256).max);
        uint256 creatorTokens = IERC20(token).balanceOf(CREATOR);

        // Same block, same spend, no warp: snipeTaxBps(0) is the opening rate.
        SigmaMarket m = _mkt(factory, token); // resolved before the prank
        vm.prank(SNIPER);
        m.buy{value: BUY}(token, 1, address(0), type(uint256).max);
        uint256 sniperTokens = IERC20(token).balanceOf(SNIPER);

        assertGt(creatorTokens, 0, "fixture: the creator must have bought something");
        assertGt(sniperTokens, 0, "fixture: the sniper's buy must have executed");
        // 99% opening tax means roughly a hundredth of the spend reaches the curve.
        // Asserted as an order of magnitude rather than an exact figure, so the test
        // does not restate the decay formula it is meant to be independent of.
        assertLt(
            sniperTokens * 10,
            creatorTokens,
            "the same spend one call later bought a comparable number of tokens, so the opening tax is not being charged to third parties"
        );
    }

    /// Atomic means atomic: if the buy half reverts, the launch half must not stand.
    /// Otherwise a failed slippage check leaves an orphaned market (and, on this
    /// venue, a registered market contract and a spent creator nonce) behind.
    function test_RevertingBuyUndoesTheLaunch() public {
        uint256 before = factory.launchCount();
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.SlippageExceeded.selector);
        factory.launchAndBuySplit{value: BUY}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, type(uint256).max, type(uint256).max);
        assertEq(factory.launchCount(), before, "the launch survived a reverted buy");
        assertEq(factory.marketCount(), 0, "no market contract was registered");
    }

    function test_RefusesBelowMinimumBuy() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.TradeTooSmall.selector);
        factory.launchAndBuySplit{value: 0}("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0, 1, type(uint256).max);
    }

    /// createLaunchSplit keeps working untouched — the additive path must not change
    /// the existing one, which is the only reason this is low risk.
    function test_PlainCreateLaunchStillWorks() public {
        vm.prank(CREATOR);
        address token = factory.createLaunchSplit("A", "A", 0, 255, address(0), 0, 70, 0, 0, 0);
        assertTrue(token != address(0));
        assertEq(IERC20(token).balanceOf(CREATOR), 0, "createLaunchSplit must not buy");
    }
}
