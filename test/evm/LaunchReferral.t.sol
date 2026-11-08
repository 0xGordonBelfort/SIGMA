// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaFeeSplit} from "../../contracts/evm/SigmaFeeSplit.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaGoldToken} from "../../contracts/evm/SigmaGoldToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// The launch split on the Robinhood curve (docs/fee-split-pivot-2026-10-11.md
/// §6.6): at creation the creator divides the 70 bps creator leg between a
/// TEAM WALLET (the referral system's successor — hence this file's name), their
/// own DEV share and the token's HOLDERS, in whole bps summing to 70, locked
/// for the life of the token. Every curve trade cuts each share as a ratio of
/// the leg and pays it live.
///
/// ⚠️ THE FOUR PROPERTIES THIS FILE EXISTS FOR, STATED UP FRONT:
///   1. SIGMA NEVER NOTICES. The treasury accrual is bit-identical whatever the
///      split, on buy and on sell, on a plain market, a Big Red market and a
///      Gold market. Every fee-model warning in SigmaBondingCurve.sol is about
///      this one number not moving.
///   2. THE LEG IS CONSERVED. team + holders + dev is the same 70 bps that an
///      all-dev market's creator takes alone. The partner and the holders are
///      paid out of the creator's share, which is why no fee disclosure
///      anywhere may say a share is charged "on top".
///   3. BIG RED REDIRECTS THE DEV SHARE ONLY (O3). The team wallet's share is
///      the partner's by contract and the holders' is the token's; the vault
///      takes what the creator would have, and a launch with no dev share
///      cannot have a vault.
///   4. THE HOUR WAIVES THE HOLDERS SHARE ONLY (O4). Team and dev are paid
///      inside the Golden Hour exactly as outside; the trader's discount is
///      `holdersBps` of the leg, zero when there is no holders share.
///
/// Figures are asserted TO THE WEI from the contract's own integer arithmetic.
/// The leg is floored from the fee ONCE and the shares are floored from the
/// leg, so `leg × share / 70` is the only expectation that can be right —
/// `fee × share / 130` differs by a wei at some amounts.
///
/// ⚠️ USE vm.getBlockTimestamp(), NEVER block.timestamp, IN A TEST THAT WARPS.
/// This repo builds with via_ir and the IR pipeline hoists `block.timestamp`
/// out of a sequence of reads, so every warp after the first appears to land on
/// the same second. See TradingStartsAt.t.sol for the full note.
///
/// ⚠️ THESE LIVE OUTSIDE contracts/evm ON PURPOSE — scripts/evm/compile.mjs
/// walks that directory exhaustively and cannot resolve forge-std. See the same
/// note on FeeSplit.t.sol.
///
/// ── THE PER-TOKEN VENUE ──
/// Ported from the shared SigmaBondingCurve to SigmaLaunchFactory + one
/// SigmaMarket per token + SigmaMarketLens. `claimable` is PER MARKET: every
/// balance below is read on the market of the token whose trade accrued it,
/// so a split market and its all-dev control are compared across two
/// contracts (which is also why CONTROL_CREATOR is still a separate address —
/// the comparison stays meaningful if the balances were ever pooled again).
contract LaunchSplitTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaMarketLens internal lens;
    SigmaBigRedFactory internal bigRedFactory;
    SigmaGoldFactory internal goldFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    /// A second creator, so a split market and an all-dev control can be
    /// compared through `claimable` without their legs summing into one balance.
    address internal constant CONTROL_CREATOR = address(0xDECAF);
    address internal constant TEAM = address(0xBEEF);
    address internal constant TRADER = address(0x7AADE);
    address internal constant STRANGER = address(0x57);

    uint256 internal constant INIT_VQ = 1.5 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant SPEND = 1 ether;
    uint8 internal constant NO_HOUR = 255;

    /// A second well clear of the epoch, so the Gold hour arithmetic is never
    /// near zero where an off-by-one would be invisible.
    uint256 internal constant T0 = 1_000_000;
    uint8 internal nowHour;
    uint8 internal farHour;

    function setUp() public {
        vm.warp(T0);
        nowHour = uint8((T0 / 1 hours) % 24);
        farHour = uint8((uint256(nowHour) + 12) % 24);

        bigRedFactory = new SigmaBigRedFactory();
        goldFactory = new SigmaGoldFactory();
        factory = _newFactory(
            AUTHORITY,
            TREASURY,
            INIT_VQ,
            MIN_BUY,
            0, // graduationFeeBps_: nothing here graduates
            false, // snipeTaxToLp_: the snipe tax is warped away, not routed
            address(bigRedFactory),
            address(new SigmaPoolFactory()) // poolFactory_: no migration in this suite
        );
        lens = _lens(factory);
        vm.prank(AUTHORITY);
        factory.setGoldFactory(address(goldFactory));

        vm.deal(TRADER, 100 ether);
        vm.deal(CREATOR, 100 ether);
    }

    /* ── fixtures ────────────────────────────────────────────────────────── */

    /// A market with the given split, hour and Big Red request, the opening
    /// snipe tax warped out of the way — snipeTaxBps() returns 0 once elapsed
    /// >= SNIPE_TAX_WINDOW (3s), and without the warp the 99% tax dwarfs every
    /// figure under test.
    function _launch(
        address creator,
        address team,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint8 hour,
        uint16 buybackBps
    ) internal returns (address token) {
        vm.prank(creator);
        token = factory.createLaunchSplit(
            "Test", "TST", 0, hour, team, teamBps, devBps, holdersBps, buybackBps, 0
        );
        vm.warp(vm.getBlockTimestamp() + 10);
    }

    /// The all-dev control: 0 / 70 / 0, no hour, no vault.
    function _allDev(address creator) internal returns (address token) {
        return _launch(creator, address(0), 0, 70, 0, NO_HOUR, 0);
    }

    function _buy(address token, uint256 amount) internal {
        // Resolved BEFORE the prank: `_m` makes an external call (marketOf),
        // which would otherwise consume it.
        SigmaMarket m = _m(token);
        vm.prank(TRADER);
        // The third argument is the retired per-trade referrer, ignored by the
        // market. address(0) is what every current caller passes.
        m.buy{value: amount}(token, 1, address(0), type(uint256).max);
    }

    function _sellHalf(address token) internal returns (uint256 feeCharged) {
        SigmaMarket m = _m(token); // before any prank: _m makes an external call
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        // From the contract's own view rather than re-derived here: sellQuoteOut
        // inverts the curve, and an expectation written in this file would be a
        // second implementation of it. Half, not all, so sell()'s clamp to
        // realQuoteReserves stays out of the comparison.
        ( , feeCharged) = lens.quoteSell(token, half);
        vm.prank(TRADER);
        IERC20(token).approve(address(m), half);
        vm.prank(TRADER);
        m.sell(token, half, 0, address(0), type(uint256).max);
    }

    function _fee(uint256 amount) internal view returns (uint256) {
        // Rounded UP, as the curve's feeCut does since review fix EVM-10.
        return _feeCut(amount, factory.TRADE_FEE_BPS());
    }

    /// The legs as the contract cuts them, from its own constants so a constant
    /// change fails here rather than being silently re-derived. The absolute
    /// pins live in FeeSplit.t.sol's anchor and nowhere else.
    function _leg(uint256 fee) internal view returns (uint256) {
        return (fee * factory.CREATOR_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    function _share(uint256 fee, uint16 bps) internal view returns (uint256) {
        return (_leg(fee) * bps) / factory.CREATOR_FEE_BPS();
    }

    function _dev(uint256 fee, uint16 teamBps, uint16 holdersBps) internal view returns (uint256) {
        return _leg(fee) - _share(fee, teamBps) - _share(fee, holdersBps);
    }

    function _lp(uint256 fee) internal view returns (uint256) {
        return (fee * factory.LP_FEE_BPS()) / factory.TRADE_FEE_BPS();
    }

    /// SIGMA'S OWN LEG, as the REMAINDER `_routeFee` actually books rather than
    /// as its own floored division — that is the number this file is about not
    /// moving, and a remainder is where a mis-cut sibling leg would show up.
    function _sigmaLeg(uint256 fee) internal view returns (uint256) {
        return fee - _leg(fee) - _lp(fee);
    }

    function _protoReserve(address token) internal view returns (uint256 protoRes) {
        ( , , , , , , , , protoRes, , , , , , , , , ) = _m(token).markets(token);
    }

    function _vaultOf(address token) internal view returns (address vault) {
        ( , , , , , , , , , , , vault, , , , , , ) = _m(token).markets(token);
    }

    /// The market a token trades on (fails the test if none is registered).
    function _m(address token) internal view returns (SigmaMarket) {
        return _mkt(factory, token);
    }

    /// `who`'s balance on `token`'s market — claimable is per market.
    function _cl(address token, address who) internal view returns (uint256) {
        return _m(token).claimable(who);
    }

    /* ── 1. the record: written once, in the create, with no setter ──────── */

    function test_SplitIsWrittenInTheCreate_AndEmitted() public {
        vm.recordLogs();
        address token = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 0);
        (address wallet, uint16 t, uint16 d, uint16 h, uint8 hour) = _m(token).splits(token);
        assertEq(wallet, TEAM, "the team wallet is on the market from the first block");
        assertEq(uint256(t), 10);
        assertEq(uint256(d), 20);
        assertEq(uint256(h), 40);
        assertEq(uint256(hour), uint256(farHour));

        // And announced beside MarketCreated, field for field.
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("LaunchSplitSet(address,address,address,uint16,uint16,uint16,uint8)");
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == sig) {
                found = true;
                assertEq(address(uint160(uint256(logs[i].topics[3]))), TEAM);
            }
        }
        assertTrue(found, "LaunchSplitSet emitted");
    }

    /// There is no window in which the creator banks the leg whole and then
    /// delegates it: the split is on the record before the first trade, and
    /// the first trade — of any size — pays by it.
    function test_TeamWallet_PaidFromTheVeryFirstTrade() public {
        address token = _launch(CREATOR, TEAM, 10, 60, 0, NO_HOUR, 0);
        _buy(token, MIN_BUY * 1_000_000);
        uint256 fee = _fee(MIN_BUY * 1_000_000);
        assertGt(_cl(token, TEAM), 0, "paid on the first trade");
        assertEq(_cl(token, TEAM), _share(fee, 10), "and exactly its share of it");
    }

    /* ── 2. the money, to the wei ────────────────────────────────────────── */

    function test_Buy_PaysEachShare_TeamDevHolders() public {
        address token = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 0);
        _buy(token, SPEND);

        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, TEAM), _share(fee, 10), "the team wallet's 10 of 70");
        assertEq(_cl(token, token), _share(fee, 40), "the holders' 40 of 70, to the token");
        assertEq(_cl(token, CREATOR), _dev(fee, 10, 40), "the dev's 20 of 70, the remainder");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
        // Paid LIVE, not held to graduation — most launches never graduate, and
        // a partner on one that does not would otherwise never be paid at all.
        assertGt(_cl(token, TEAM), 0, "the share is claimable now, not at graduation");
    }

    function test_Sell_PaysEachShareToo() public {
        address token = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 0);
        _buy(token, SPEND);

        uint256 teamBefore = _cl(token, TEAM);
        uint256 tokenBefore = _cl(token, token);
        uint256 creatorBefore = _cl(token, CREATOR);
        uint256 sellFee = _sellHalf(token);
        assertGt(sellFee, 0, "fixture: the sell charged a fee");

        assertEq(_cl(token, TEAM) - teamBefore, _share(sellFee, 10), "the sell paid the team");
        assertEq(_cl(token, token) - tokenBefore, _share(sellFee, 40), "and the holders");
        assertEq(_cl(token, CREATOR) - creatorBefore, _dev(sellFee, 10, 40), "and the dev");
    }

    /// An ALL-DEV market pays its creator the whole 70 bps leg. Nothing is
    /// credited to address(0), to a wallet nobody named, or to the token.
    function test_AllDev_CreatorTakesTheWholeLeg() public {
        address token = _allDev(CREATOR);
        _buy(token, SPEND);

        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, CREATOR), _leg(fee), "the creator takes all 70");
        assertEq(_cl(token, address(0)), 0, "nothing credited to the zero address");
        assertEq(_cl(token, TEAM), 0, "a wallet nobody named is paid nothing");
        assertEq(_cl(token, token), 0, "a token with no holders share is paid nothing");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// PROPERTY 1: Sigma's leg is a function of the fee alone. Two identical
    /// markets, two identical trades, one split three ways — the treasury and
    /// LP accruals must match to the wei on the buy AND on the sell.
    function test_SigmaAndLpUntouchedByTheSplit() public {
        address split = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 0);
        address control = _allDev(CONTROL_CREATOR);

        _buy(split, SPEND);
        _buy(control, SPEND);
        assertEq(_protoReserve(split), _protoReserve(control), "Sigma, after the buys");
        assertGt(_protoReserve(split), 0, "fixture: the buys accrued");

        // PROPERTY 2 on the same fixture: the leg is conserved. Team + holders
        // + dev on the split market equals the 70 the control's creator took.
        assertEq(
            _cl(split, CREATOR) + _cl(split, TEAM) + _cl(split, split),
            _cl(control, CONTROL_CREATOR),
            "team + holders + dev == the undivided creator leg"
        );
        assertGt(_cl(split, TEAM), 0, "fixture: the partner was paid");

        _sellHalf(split);
        _sellHalf(control);
        assertEq(_protoReserve(split), _protoReserve(control), "Sigma, after the sells");
        assertEq(
            _cl(split, CREATOR) + _cl(split, TEAM) + _cl(split, split),
            _cl(control, CONTROL_CREATOR),
            "and the leg is still conserved across both trades"
        );
    }

    /// The trader pays 1.30% either way. Stated from the trader's own balance
    /// rather than from the legs, because "never on top" is a claim about what
    /// the trader is charged, not about how the charge is divided.
    function test_TraderPaysTheSameEitherWay() public {
        address split = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 0);
        address control = _allDev(CONTROL_CREATOR);

        uint256 before = TRADER.balance;
        _buy(split, SPEND);
        uint256 spentSplit = before - TRADER.balance;

        before = TRADER.balance;
        _buy(control, SPEND);
        uint256 spentControl = before - TRADER.balance;

        assertEq(spentSplit, spentControl, "the split is not a charge on the trader");
        assertEq(spentSplit, SPEND, "and it is the amount sent, no more");
    }

    /* ── 3. the retired per-trade argument ───────────────────────────────── */

    /// `buy`/`sell` keep their third/fourth argument for selector compatibility
    /// and IGNORE it. Passed a stranger on a market with a team wallet, the
    /// wallet is still the one paid — so no trader can redirect any share to
    /// an address the creator never chose.
    function test_RetiredArgumentCannotRedirectAShare() public {
        address token = _launch(CREATOR, TEAM, 10, 60, 0, NO_HOUR, 0);
        SigmaMarket m = _m(token);

        vm.prank(TRADER);
        m.buy{value: SPEND}(token, 1, STRANGER, type(uint256).max);

        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, TEAM), _share(fee, 10), "the named team wallet was paid");
        assertEq(_cl(token, STRANGER), 0, "the passed address was not");

        uint256 teamBefore = _cl(token, TEAM);
        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        ( , uint256 sellFee) = lens.quoteSell(token, half);
        vm.prank(TRADER);
        IERC20(token).approve(address(m), half);
        vm.prank(TRADER);
        m.sell(token, half, 0, STRANGER, type(uint256).max);

        assertEq(_cl(token, TEAM) - teamBefore, _share(sellFee, 10), "sell the same");
        assertEq(_cl(token, STRANGER), 0, "still nothing");
    }

    /// The old self-referral dodge: a trader passing their own address does
    /// nothing at all.
    function test_SelfReferralByATraderIsInert() public {
        address token = _allDev(CREATOR);
        SigmaMarket m = _m(token);
        vm.prank(TRADER);
        m.buy{value: SPEND}(token, 1, TRADER, type(uint256).max);

        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, TRADER), 0, "a trader cannot rebate themselves");
        assertEq(_cl(token, CREATOR), _leg(fee), "the creator kept the whole leg");
    }

    /* ── 4. Big Red takes the DEV share only (O3) ────────────────────────── */

    /// A 10 / 60 / 0 launch with a vault: the team wallet takes its 10, the
    /// VAULT takes the creator's 60, and the creator is paid nothing directly.
    /// The vault is a redirect of the creator's own share, not a claim on the
    /// partner's.
    function test_BigRed_DevShareToTheVault_TeamShareToTheWallet() public {
        address token = _launch(CREATOR, TEAM, 10, 60, 0, NO_HOUR, 5000);
        address vault = _vaultOf(token);
        assertTrue(vault != address(0), "fixture: a vault was attached");

        _buy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, vault), _dev(fee, 10, 0), "the vault takes the dev share");
        assertEq(_cl(token, TEAM), _share(fee, 10), "the team wallet takes its share");
        assertEq(_cl(token, CREATOR), 0, "the creator is not paid directly");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
        assertEq(_cl(token, vault) + _cl(token, TEAM), _leg(fee), "vault + team == the leg");
    }

    /// And beside a holders share too: 10 / 20 / 40 with a vault — the vault
    /// takes the 20, the token the 40, the wallet the 10. Gold and Big Red on
    /// one market, which D1 used to forbid; the split makes it well-defined.
    function test_BigRed_BesideAHoldersShare_TakesOnlyTheDev() public {
        address token = _launch(CREATOR, TEAM, 10, 20, 40, farHour, 5000);
        address vault = _vaultOf(token);
        assertTrue(vault != address(0), "fixture: a vault was attached");
        // The token knows its vault is a venue, so the vault's buybacks never
        // enter eligibility (a contract that cannot claim must not be owed).
        assertEq(SigmaGoldToken(payable(token)).bigRed(), vault, "the token was told its vault");
        assertTrue(SigmaGoldToken(payable(token)).isVenue(vault), "and treats it as a venue");

        _buy(token, SPEND);
        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, vault), _dev(fee, 10, 40), "the vault takes only the dev 20");
        assertEq(_cl(token, token), _share(fee, 40), "the holders keep their 40");
        assertEq(_cl(token, TEAM), _share(fee, 10), "the team keeps its 10");
        assertEq(_cl(token, CREATOR), 0);
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40");
    }

    /// A launch with no dev share has nothing for a vault to redirect, so the
    /// create refuses it rather than attach an inert vault.
    function test_BigRed_RefusedWhenTheDevShareIsZero() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.BigRedNothingToRedirect.selector);
        factory.createLaunchSplit("X", "X", 0, farHour, TEAM, 30, 0, 40, 5000, 0);
        assertEq(factory.launchCount(), 0, "nothing was created");
    }

    /* ── 5. the Golden Hour waives the HOLDERS share only (O4) ───────────── */

    /// 10 / 20 / 40 inside the hour: the trader gets the holders' 40 back, the
    /// team wallet is paid its 10 and the creator its 20 exactly as outside
    /// the hour, the token gets nothing, and Sigma's 40 and the LP's 20 are
    /// the same as they are outside the hour.
    ///
    /// ⚠️ THE PRE-PIVOT RULE WAIVED THE WHOLE LEG — "nobody is paid" — which
    /// under a split would have taken the partner's LOCKED share away one hour
    /// a day. The hour is Gold's promise about what Gold receives.
    function test_Hour_WaivesTheHoldersShare_TeamAndDevStillPaid() public {
        address token = _launch(CREATOR, TEAM, 10, 20, 40, nowHour, 0);
        assertTrue(SigmaGoldToken(payable(token)).isGoldHour(), "fixture: inside the hour");

        uint256 fee = _fee(SPEND);
        uint256 waived = _share(fee, 40);
        // The quote says what the trade will do, before it does it.
        (, uint256 qFee, , uint256 qRefund) = lens.quoteBuy(token, SPEND);
        assertEq(qFee, fee - waived, "quoteBuy: the fee the buyer keeps paying");
        assertEq(qRefund, waived, "quoteBuy: the holders share comes back");

        uint256 before = TRADER.balance;
        _buy(token, SPEND);

        assertEq(before - TRADER.balance, SPEND - waived, "the holders' 40 of 70 came back");
        assertEq(_cl(token, token), 0, "the holders get nothing in the hour");
        assertEq(_cl(token, TEAM), _share(fee, 10), "the team wallet IS paid in the hour");
        assertEq(_cl(token, CREATOR), _dev(fee, 10, 40), "and so is the dev");
        assertEq(_protoReserve(token), _sigmaLeg(fee), "Sigma's own 40, as outside the hour");
    }

    /// The discount is launch-specific: the whole leg on a 0/0/70 launch, 40 of
    /// 70 on a 10/20/40 one, and nothing at all on a launch with no holders
    /// share — which cannot even have an hour.
    function test_Hour_RefundIsTheLaunchsOwnHoldersShare() public {
        address whole = _launch(CREATOR, address(0), 0, 0, 70, nowHour, 0);
        address part = _launch(CONTROL_CREATOR, TEAM, 10, 20, 40, nowHour, 0);
        uint256 fee = _fee(SPEND);

        uint256 before = TRADER.balance;
        _buy(whole, SPEND);
        assertEq(before - TRADER.balance, SPEND - _leg(fee), "0/0/70: the whole leg comes back");

        before = TRADER.balance;
        _buy(part, SPEND);
        assertEq(before - TRADER.balance, SPEND - _share(fee, 40), "10/20/40: forty of seventy");

        // No holders share, no hour: the create refuses one, and nothing is ever
        // waived on such a market.
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitHourInvalid.selector);
        factory.createLaunchSplit("N", "N", 0, nowHour, TEAM, 35, 35, 0, 0, 0);
        address none = _launch(CREATOR, TEAM, 35, 35, 0, NO_HOUR, 0);
        before = TRADER.balance;
        _buy(none, SPEND);
        assertEq(before - TRADER.balance, SPEND, "35/35/0: nothing to waive");

        assertEq(_protoReserve(whole), _protoReserve(part), "Sigma identical across the three");
        assertEq(_protoReserve(whole), _protoReserve(none));
    }

    /// The sell path inside the hour pays the seller the holders share with
    /// the net quote; the team wallet and the dev are still credited.
    function test_Hour_SellPaysTheSellerTheHoldersShareOnly() public {
        address token = _launch(CREATOR, TEAM, 10, 20, 40, nowHour, 0);
        SigmaMarket m = _m(token);
        _buy(token, SPEND);
        uint256 teamBefore = _cl(token, TEAM);
        uint256 creatorBefore = _cl(token, CREATOR);

        uint256 half = IERC20(token).balanceOf(TRADER) / 2;
        (uint256 qOut, uint256 qFee) = lens.quoteSell(token, half);
        uint256 before = TRADER.balance;
        vm.prank(TRADER);
        IERC20(token).approve(address(m), half);
        vm.prank(TRADER);
        m.sell(token, half, 0, address(0), type(uint256).max);

        assertEq(TRADER.balance - before, qOut, "the seller receives exactly what quoteSell promised");
        uint256 fullFee = _fee(qOut + qFee);
        assertEq(qFee, fullFee - _share(fullFee, 40), "the fee kept is the full fee less the holders share");
        assertEq(_cl(token, token), 0, "nothing accrued to the holders inside the hour");
        assertEq(_cl(token, TEAM) - teamBefore, _share(fullFee, 10), "the team was paid on the sell");
        assertEq(_cl(token, CREATOR) - creatorBefore, _dev(fullFee, 10, 40), "and the dev");
    }

    /* ── 6. launchAndBuySplit ────────────────────────────────────────────── */

    /// The creator's own opening buy pays BY THE SPLIT — the team wallet and
    /// the holders from the very first trade — because the record is written
    /// before the buy runs. The retired two-transaction referral let the
    /// creator bank the opening leg whole; this cannot.
    function test_LaunchAndBuySplit_PaysBySplitFromTheOpeningBuy() public {
        vm.warp(vm.getBlockTimestamp() + 10);
        vm.prank(CREATOR);
        address token = factory.launchAndBuySplit{value: SPEND}(
            "LB", "LB", 0, farHour, TEAM, 10, 20, 40, 0, 0, 1, type(uint256).max
        );

        uint256 fee = _fee(SPEND);
        assertEq(_cl(token, TEAM), _share(fee, 10), "the team wallet was paid on the opening buy");
        assertEq(_cl(token, token), _share(fee, 40), "and the holders");
        assertEq(_cl(token, CREATOR), _dev(fee, 10, 40), "the creator took only the dev share");
        assertGt(IERC20(token).balanceOf(CREATOR), 0, "and holds the position");
        (address wallet, , , , ) = _m(token).splits(token);
        assertEq(wallet, TEAM, "the record is the one the buy paid by");
    }

    /// And the same refusals apply to the atomic path — a bad split undoes the
    /// launch before any buy.
    function test_LaunchAndBuySplit_RefusesABadSplit() public {
        vm.prank(CREATOR);
        vm.expectRevert(SigmaFeeSplit.SplitSumMismatch.selector);
        factory.launchAndBuySplit{value: SPEND}("LB", "LB", 0, farHour, TEAM, 10, 20, 50, 0, 0, 1, type(uint256).max);
        assertEq(factory.launchCount(), 0);
    }

    /* ── 7. claims ───────────────────────────────────────────────────────── */

    /// The team wallet's balance is theirs to pull, like any other.
    function test_TeamWalletCanClaim() public {
        address token = _launch(CREATOR, TEAM, 10, 60, 0, NO_HOUR, 0);
        SigmaMarket m = _m(token);
        _buy(token, SPEND);

        uint256 owed = _cl(token, TEAM);
        assertGt(owed, 0, "fixture: something is owed");
        vm.prank(TEAM);
        m.claim();
        assertEq(TEAM.balance, owed, "paid out to the wei");
        assertEq(_cl(token, TEAM), 0, "and the balance is cleared");
    }
}
