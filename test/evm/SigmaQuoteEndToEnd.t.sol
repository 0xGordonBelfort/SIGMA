// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {MockQuote, FeeOnTransferQuote, ReentrantQuote, NoReturnQuote} from "./SigmaMarketQuote.t.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaBigRed} from "../../contracts/evm/SigmaBigRed.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";

/// Stage 4: the quote-generic SigmaPool and SigmaBigRed (docs: per-token
/// design §7 row 4). An ERC-20 market runs end to end — bonding, sellout,
/// graduation, migration into a pool quoted in the SAME ERC-20, pool swaps
/// both ways with the three-cut routing exact to the unit, liquidity in and
/// out, and Big Red pulling its fee stream from both venues, firing (manual
/// and the one-shot AUTO), and paying the creator out — at every decimals
/// value 6..18. Plus the pool's own guarantees on an ERC-20 quote:
/// fee-on-transfer refused at every pull, donations skimmed not priced,
/// ERC-777 re-entry refused, no ETH accepted, and the scale the TWAP and the
/// Big Red market-cap trigger share.
contract SigmaQuoteEndToEndTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaPoolFactory internal poolFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TEAM = address(0x7EA4);
    address internal constant WHALE = address(0x3A1E);
    address internal constant TRADER = address(0x7AD3);
    address internal constant LP = address(0x11B);
    uint256 internal constant MAXD = type(uint256).max;
    uint16 internal constant TEAM_BPS = 20;
    uint16 internal constant DEV_BPS = 50;

    function setUp() public {
        poolFactory = new SigmaPoolFactory();
        factory = _newFactory(
            AUTHORITY, TREASURY, 1.5 ether, 1 wei, 100, false, address(new SigmaBigRedFactory()), address(poolFactory)
        );
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    function _u(uint8 d) internal pure returns (uint256) {
        return 10 ** uint256(d);
    }

    function _approveQuote(address q, uint8 d) internal {
        bytes memory call = abi.encodeCall(
            SigmaLaunchFactory.setQuote,
            (q, uint128(2_700 * _u(d)), uint128(7_650 * _u(d)), uint128(_u(d) / 100), d)
        );
        vm.prank(AUTHORITY);
        factory.scheduleAdmin(call);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        vm.prank(AUTHORITY);
        factory.executeAdmin(call);
    }

    function _fund(address q, address who, uint256 amount, address spender) internal {
        MockQuote(q).mint(who, amount);
        vm.prank(who);
        IERC20(q).approve(spender, type(uint256).max);
    }

    /// The pool's fee legs for a fee of `fee` under this suite's 20/50/0 split.
    function _legs(uint256 fee) internal pure returns (uint256 team, uint256 dev, uint256 house, uint256 lp) {
        uint256 leg = (fee * 70) / 130;
        lp = (fee * 20) / 130;
        house = fee - leg - lp;
        team = (leg * TEAM_BPS) / 70;
        dev = leg - team;
    }

    function _feeUp(uint256 amount) internal pure returns (uint256) {
        return (amount * 130 + 9_999) / 10_000;
    }

    /// Launch a Big Red market on `q`, sell it out, graduate, migrate.
    function _toPool(MockQuote q, uint8 d, uint256 autoTrigger)
        internal
        returns (address t, SigmaMarket m, SigmaPool pool, SigmaBigRed vault)
    {
        return _toPool(q, d, autoTrigger, 5_000);
    }

    function _toPool(MockQuote q, uint8 d, uint256 autoTrigger, uint16 buyback)
        internal
        returns (address t, SigmaMarket m, SigmaPool pool, SigmaBigRed vault)
    {
        _approveQuote(address(q), d);
        _fund(address(q), CREATOR, 100 * _u(d), address(factory));
        vm.prank(CREATOR);
        t = factory.launchAndBuySplitWithQuote(
            address(q), 100 * _u(d), "Stock Meme", "SMEME", 0, TEAM, TEAM_BPS, DEV_BPS, buyback, autoTrigger, 1, MAXD
        );
        m = _mkt(factory, t);
        vault = SigmaBigRed(payable(m.bigRed()));
        assertEq(vault.quote(), address(q), "vault quote");

        vm.warp(block.timestamp + 60);
        _fund(address(q), WHALE, 20_000 * _u(d), address(m));
        vm.prank(WHALE);
        m.buyWithQuote(t, 12_000 * _u(d), 1, MAXD); // past sellout: clamped, refunded
        assertEq(_view(m).realTokenReserves, 0, "not sold out");
        m.graduate(t);
        vm.prank(AUTHORITY);
        pool = SigmaPool(payable(m.migrate(t)));
    }

    /// What the pool OWES in its quote: reserve + every open claim.
    function _poolSolvent(MockQuote q, SigmaPool pool) internal view {
        assertEq(q.balanceOf(address(pool)), pool.reserveQuote() + pool.totalClaimable(), "pool quote != owed");
    }

    // ── The whole life of an ERC-20 market, every decimals value ────────────

    function testFuzz_Erc20MarketEndToEnd(uint8 dRaw) public {
        uint8 d = uint8(bound(dRaw, 6, 18));
        MockQuote q = new MockQuote(d);
        (address t, SigmaMarket m, SigmaPool pool, SigmaBigRed vault) = _toPool(q, d, 0);

        // ── migration: the seed is the market's LP reserve, in the quote ──
        assertEq(pool.quote(), address(q));
        assertEq(pool.priceScale(), 1e18 * 10 ** (18 - uint256(d)));
        assertEq(pool.creatorLegRecipient(), address(vault), "dev share not redirected to Big Red");
        assertEq(m.claimable(address(vault)) > 0, true, "bonding dev share not owed to the vault");
        assertEq(q.balanceOf(address(m)), m.claimable(TEAM) + m.claimable(address(vault)) + m.claimable(TREASURY));
        _poolSolvent(q, pool);
        {
            (address w, uint16 tb, uint16 hb) = pool.launchSplit();
            assertEq(w, TEAM);
            assertEq(tb, TEAM_BPS);
            assertEq(hb, 0);
        }

        // ── pool buy: the three cuts, exact to the unit ──
        uint256 buyIn = 500 * _u(d);
        _fund(address(q), TRADER, buyIn, address(pool));
        (uint256 quotedOut,) = pool.quoteSwapQuoteForToken(buyIn);
        uint256 fee = _feeUp(buyIn);
        (uint256 team, uint256 dev, uint256 house, uint256 lp) = _legs(fee);
        uint256 rq = pool.reserveQuote();
        vm.prank(TRADER);
        uint256 got = pool.swapExactQuoteForToken(buyIn, 1, MAXD);
        assertEq(got, quotedOut, "quote view disagrees with the swap");
        assertEq(IERC20(t).balanceOf(TRADER), got);
        assertEq(pool.claimable(TEAM), team, "team cut");
        assertEq(pool.claimable(address(vault)), dev, "dev cut (to Big Red)");
        assertEq(pool.claimable(TREASURY), house, "house cut");
        assertEq(pool.reserveQuote(), rq + buyIn - fee + lp, "LP leg not folded into the reserve");
        _poolSolvent(q, pool);

        // ── pool sell: paid in the quote ──
        uint256 sellIn = got / 2;
        vm.startPrank(TRADER);
        IERC20(t).approve(address(pool), sellIn);
        uint256 qOut = pool.swapTokenForQuote(sellIn, 1, address(0), MAXD);
        vm.stopPrank();
        assertGt(qOut, 0);
        assertEq(q.balanceOf(TRADER), qOut, "sell not paid in the quote");
        _poolSolvent(q, pool);

        // ── liquidity in and out, pulling only the matching quote ──
        uint256 lpTokens = IERC20(t).balanceOf(WHALE) / 10;
        vm.prank(WHALE);
        IERC20(t).transfer(LP, lpTokens);
        _fund(address(q), LP, 10_000 * _u(d), address(pool));
        vm.startPrank(LP);
        IERC20(t).approve(address(pool), lpTokens);
        uint256 before = q.balanceOf(LP);
        uint256 minted = pool.addLiquidityWithQuote(10_000 * _u(d), lpTokens, 1, MAXD);
        uint256 pulled = before - q.balanceOf(LP);
        assertGt(minted, 0);
        assertLt(pulled, 10_000 * _u(d), "pulled the whole offer, not the matching side");
        (uint256 outQ, uint256 outT) = pool.removeLiquidity(minted, 0, 0, MAXD);
        vm.stopPrank();
        assertApproxEqRel(outQ, pulled, 1e15, "liquidity round trip lost quote");
        assertGt(outT, 0);
        _poolSolvent(q, pool);

        // ── Big Red: pull from both venues, fire, exit — all in the quote ──
        // A firing is sized against the depth at the END OF THE PREVIOUS
        // block (SigmaPool.reserveQuoteForSizeBound), which is 0 in the block
        // the pool was seeded and the one liquidity was just added in — on ETH
        // exactly as here. A later block, past the add's maturity.
        vm.roll(block.number + 601);
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull(); // the market's dev share
        vault.claimFromPool(); // the pool's dev share
        uint256 budget = q.balanceOf(address(vault));
        assertGt(budget, 0, "no fee stream reached the vault");
        vm.prank(CREATOR);
        vault.fire(false, 1);
        assertGt(vault.totalFired(), 0, "the firing spent nothing");
        assertEq(q.balanceOf(address(vault)), budget - vault.totalFired(), "spent != measured");
        assertGt(vault.totalTokensBought(), 0);
        assertGt(vault.poolShares(), 0, "LEG B added no liquidity");
        assertEq(q.allowance(address(vault), address(pool)), 0, "an approval was left behind");
        _poolSolvent(q, pool);

        uint256 tokensHeld = IERC20(t).balanceOf(address(vault));
        uint256 shares = vault.poolShares();
        vm.startPrank(CREATOR);
        vault.withdrawTokens(tokensHeld);
        vault.removeLiquidityToCreator(shares, 0, 0, MAXD);
        uint256 left = q.balanceOf(address(vault));
        if (left > 0) vault.withdrawQuote(left);
        vm.stopPrank();
        assertEq(q.balanceOf(address(vault)), 0, "quote stranded in the vault");
        assertEq(vault.poolShares(), 0);
        assertGt(q.balanceOf(CREATOR), 0, "the creator was not paid in the quote");

        // ── every claim pays in the quote and the pool stays exactly solvent ──
        vm.prank(TEAM);
        pool.claim();
        vm.prank(TREASURY);
        pool.claim();
        _poolSolvent(q, pool);
        assertEq(q.balanceOf(address(pool)), pool.reserveQuote() + pool.claimable(address(vault)));
    }

    // ── Big Red's AUTO trigger is in quote units (the scale fix) ────────────

    /// At 6 decimals a 1e18 divisor would report the market cap 1e12× too
    /// high and arm any trigger. The vault divides by the pool's own scale:
    /// the TWAP market cap equals the spot one when the price is still, a
    /// trigger just above it does not arm, and one just below fires once.
    function test_BigRedAutoTriggerIsInQuoteUnits() public {
        MockQuote q = new MockQuote(6);
        // Trigger chosen from the real graduation cap (~36.9K USDG-units).
        (address t, SigmaMarket m, SigmaPool pool, SigmaBigRed vault) = _toPool(q, 6, 30_000e6);
        t;
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull();
        vm.warp(block.timestamp + 31 minutes);
        vm.roll(block.number + 1); // past the seed block (see the end-to-end test)

        uint256 twapCap = vault.marketCapQuote();
        uint256 spotCap = vault.spotMarketCapQuote();
        assertApproxEqRel(twapCap, spotCap, 1e15, "TWAP cap is not in quote units");
        assertGt(twapCap, 30_000e6);
        assertLt(twapCap, 45_000e6, "market cap off by a scale factor");
        assertTrue(vault.canAutoFire(), "a trigger below the cap did not arm");

        vm.prank(address(0xA0B0));
        vault.fire(true, 0);
        assertTrue(vault.autoFired());
        assertGt(vault.totalFired(), 0);
        vm.expectRevert(SigmaBigRed.AutoAlreadyFired.selector);
        vault.fire(true, 0);
        m;
    }

    /// A 100% buyback has no LEG B to clear an approval behind LEG A, so this
    /// is the case that shows LEG A clears its own.
    function test_BigRedFullBuybackLeavesNoApproval() public {
        MockQuote q = new MockQuote(6);
        (,, SigmaPool pool, SigmaBigRed vault) = _toPool(q, 6, 0, 10_000);
        vm.roll(block.number + 1);
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull();
        vm.prank(CREATOR);
        vault.fire(false, 1);
        assertGt(vault.totalTokensBought(), 0);
        assertEq(vault.poolShares(), 0, "a 100% buyback added liquidity");
        assertEq(q.allowance(address(vault), address(pool)), 0, "LEG A left its approval behind");
    }

    function test_BigRedTriggerAboveTheCapDoesNotArm() public {
        MockQuote q = new MockQuote(6);
        (,, SigmaPool pool, SigmaBigRed vault) = _toPool(q, 6, 45_000e6);
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull();
        vm.warp(block.timestamp + 31 minutes);
        vm.roll(block.number + 1); // past the seed block (see the end-to-end test)
        assertFalse(vault.canAutoFire(), "a trigger above the real cap armed");
        vm.expectRevert(SigmaBigRed.TargetNotReached.selector);
        vault.fire(true, 0);
    }

    /// EVM-9 on an ERC-20 quote: an anonymous AUTO firing right after a pump
    /// that puts spot more than 2% above the 30-minute TWAP is refused, and
    /// the latch stays armed. At 6 decimals this only holds if the vault
    /// prices spot at the pool's own scale (1e30), not at 1e18 — at 1e18
    /// spot reads 1e12× too low and the guard can never trip.
    function test_BigRedAutoFireRefusesASpotPumpedAboveTheTwapOnAQuote() public {
        MockQuote q = new MockQuote(6);
        (,, SigmaPool pool, SigmaBigRed vault) = _toPool(q, 6, 1);
        vm.roll(block.number + 1);
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull();
        vm.warp(vm.getBlockTimestamp() + 31 minutes); // not block.timestamp: via-IR may reuse a stale read after a warp
        uint256 capBefore = vault.marketCapQuote();

        _fund(address(q), TRADER, 2_000e6, address(pool));
        vm.prank(TRADER);
        pool.swapExactQuoteForToken(2_000e6, 0, MAXD);
        assertEq(vault.marketCapQuote(), capBefore, "the trigger ignores the same-second pump");
        assertGt(vault.spotMarketCapQuote(), (capBefore * 102) / 100, "fixture: spot is >2% above the TWAP");

        vm.prank(address(0xA0B0));
        vm.expectRevert(SigmaBigRed.PriceOffTwap.selector);
        vault.fire(true, 0);
        assertFalse(vault.autoFired(), "the latch stays armed");

        // Held for a window, the new price IS the market: the firing proceeds.
        vm.warp(vm.getBlockTimestamp() + 31 minutes); // not block.timestamp: via-IR may reuse a stale read after a warp
        vm.roll(block.number + 1);
        vm.prank(address(0xA0B0));
        vault.fire(true, 0);
        assertTrue(vault.autoFired());
    }

    /// A USDT-style quote (transfer / transferFrom / approve return NOTHING)
    /// through the whole post-graduation life: migration's push-then-seed,
    /// both pool swaps, liquidity in and out, every claim, and Big Red's
    /// approvals, firing and exits. `_erc20Call` / SafeERC20 must accept the
    /// empty return everywhere, or every one of these reverts.
    function test_NoReturnQuoteRunsThePoolAndBigRed() public {
        NoReturnQuote q = new NoReturnQuote();
        bytes memory call = abi.encodeCall(SigmaLaunchFactory.setQuote, (address(q), 2_700e6, 7_650e6, 1e4, 6));
        vm.prank(AUTHORITY);
        factory.scheduleAdmin(call);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        vm.prank(AUTHORITY);
        factory.executeAdmin(call);

        q.mint(CREATOR, 100e6);
        vm.prank(CREATOR);
        q.approve(address(factory), type(uint256).max);
        vm.prank(CREATOR);
        address t = factory.launchAndBuySplitWithQuote(
            address(q), 100e6, "NR", "NR", 0, TEAM, TEAM_BPS, DEV_BPS, 5_000, 0, 1, MAXD
        );
        SigmaMarket m = _mkt(factory, t);
        SigmaBigRed vault = SigmaBigRed(payable(m.bigRed()));
        vm.warp(block.timestamp + 60);
        q.mint(WHALE, 20_000e6);
        vm.prank(WHALE);
        q.approve(address(m), type(uint256).max);
        vm.prank(WHALE);
        m.buyWithQuote(t, 12_000e6, 1, MAXD);
        m.graduate(t);
        vm.prank(AUTHORITY);
        SigmaPool pool = SigmaPool(payable(m.migrate(t)));
        assertEq(q.balanceOf(address(pool)), pool.reserveQuote(), "the no-return push did not seed");

        q.mint(TRADER, 1_000e6);
        vm.startPrank(TRADER);
        q.approve(address(pool), type(uint256).max);
        uint256 got = pool.swapExactQuoteForToken(500e6, 1, MAXD);
        IERC20(t).approve(address(pool), got);
        uint256 out = pool.swapTokenForQuote(got, 1, address(0), MAXD);
        vm.stopPrank();
        assertEq(q.balanceOf(TRADER), 500e6 + out, "the no-return payout did not arrive");

        uint256 lpTokens = IERC20(t).balanceOf(WHALE) / 10;
        q.mint(WHALE, 5_000e6);
        vm.startPrank(WHALE);
        q.approve(address(pool), type(uint256).max);
        IERC20(t).approve(address(pool), lpTokens);
        uint256 minted = pool.addLiquidityWithQuote(5_000e6, lpTokens, 1, MAXD);
        pool.removeLiquidity(minted, 0, 0, MAXD);
        vm.stopPrank();

        vm.roll(block.number + 601);
        vm.prank(CREATOR);
        vault.setPool(address(pool));
        vault.pull();
        vault.claimFromPool();
        vm.prank(CREATOR);
        vault.fire(false, 1);
        assertGt(vault.totalFired(), 0, "the no-return firing spent nothing");
        assertEq(q.allowance(address(vault), address(pool)), 0);
        uint256 shares = vault.poolShares();
        vm.startPrank(CREATOR);
        vault.removeLiquidityToCreator(shares, 0, 0, MAXD);
        vault.withdrawQuote(q.balanceOf(address(vault)));
        vm.stopPrank();
        assertEq(q.balanceOf(address(vault)), 0);

        vm.prank(TEAM);
        pool.claim();
        vm.prank(TREASURY);
        pool.claim();
        assertEq(q.balanceOf(address(pool)), pool.reserveQuote() + pool.totalClaimable(), "no-return pool insolvent");
    }

    // ── The pool on an ERC-20 quote, directly (this contract = launchpad) ──

    function _directPool(address q, uint256 seedQuote) internal returns (SigmaPool pool, MockQuote tok) {
        tok = new MockQuote(18);
        pool = new SigmaPool(address(this), address(tok), CREATOR, TREASURY, q);
        tok.mint(address(pool), 1_000_000e18);
        uint256 held = IERC20(q).balanceOf(address(pool));
        MockQuote(q).mint(address(this), seedQuote);
        IERC20(q).transfer(address(pool), seedQuote);
        // what ARRIVED is the seed (a fee-on-transfer quote delivers less)
        pool.seed(IERC20(q).balanceOf(address(pool)) - held, 1_000_000e18, CREATOR);
    }

    function test_PoolRefusesFeeOnTransferAtEveryPull() public {
        FeeOnTransferQuote q = new FeeOnTransferQuote();
        (SigmaPool pool, MockQuote tok) = _directPool(address(q), 1_000e6);
        _fund(address(q), TRADER, 1_000e6, address(pool));
        vm.prank(TRADER);
        vm.expectRevert(SigmaPool.QuoteDeliveryMismatch.selector);
        pool.swapExactQuoteForToken(100e6, 1, MAXD);

        tok.mint(LP, 1_000e18);
        vm.prank(LP);
        tok.approve(address(pool), type(uint256).max);
        _fund(address(q), LP, 1_000e6, address(pool));
        vm.prank(LP);
        vm.expectRevert(SigmaPool.QuoteDeliveryMismatch.selector);
        pool.addLiquidityWithQuote(100e6, 1_000e18, 1, MAXD);
    }

    function test_PoolDonationIsSkimmedNotPriced() public {
        MockQuote q = new MockQuote(6);
        (SigmaPool pool,) = _directPool(address(q), 1_000e6);
        (uint256 outBefore,) = pool.quoteSwapQuoteForToken(10e6);
        uint256 rq = pool.reserveQuote();
        q.mint(address(pool), 777e6);
        (uint256 outAfter,) = pool.quoteSwapQuoteForToken(10e6);
        assertEq(outAfter, outBefore, "a donation moved the price");
        pool.skim();
        assertEq(pool.claimable(TREASURY), 777e6, "the surplus did not reach the treasury's claim");
        assertEq(pool.reserveQuote(), rq);
        _poolSolvent(q, pool);
        vm.prank(TREASURY);
        pool.claim();
        assertEq(q.balanceOf(TREASURY), 777e6, "skimmed surplus not paid in the quote");
    }

    function test_PoolRefusesReentryFromAQuoteHook() public {
        ReentrantQuote q = new ReentrantQuote();
        (SigmaPool pool, MockQuote tok) = _directPool(address(q), 1_000e18);
        _fund(address(q), TRADER, 100e18, address(pool));
        _fund(address(q), address(q), 100e18, address(pool));
        bytes[3] memory calls = [
            abi.encodeCall(SigmaPool.swapExactQuoteForToken, (1e18, 1, MAXD)),
            abi.encodeCall(SigmaPool.claim, ()),
            abi.encodeCall(SigmaPool.skim, ())
        ];
        for (uint256 i = 0; i < 3; i++) {
            // the hook reads pool.twapPrice via SigmaMarket's signature; point
            // it at a harmless target that answers twapPrice(address)
            q.arm(address(pool), calls[i], address(this), address(tok));
            vm.prank(TRADER);
            pool.swapExactQuoteForToken(5e18, 1, MAXD);
            assertFalse(q.lastOk(), "re-entry succeeded");
            assertEq(bytes4(q.lastRet()), SigmaPool.Reentrancy.selector, "re-entry not refused by the lock");
        }
        _poolSolvent(MockQuote(address(q)), pool);
    }

    /// The ReentrantQuote hook reads `twapPrice(address)` from the address it
    /// is armed with; this suite arms it with itself.
    function twapPrice(address) external pure returns (uint256) {
        return 0;
    }

    function test_PoolQuoteEntryPointsAndEth() public {
        MockQuote q = new MockQuote(6);
        (SigmaPool pool,) = _directPool(address(q), 1_000e6);
        vm.deal(TRADER, 1 ether);
        vm.prank(TRADER);
        vm.expectRevert(SigmaPool.QuoteMismatch.selector);
        pool.swapQuoteForToken{value: 0.1 ether}(1, address(0), MAXD);
        vm.prank(TRADER);
        vm.expectRevert(SigmaPool.QuoteMismatch.selector);
        pool.addLiquidity{value: 0.1 ether}(1, 1, MAXD);
        vm.prank(TRADER);
        (bool ok, bytes memory ret) = address(pool).call{value: 1}("");
        assertFalse(ok, "an ERC-20 pool accepted ETH");
        assertEq(bytes4(ret), SigmaPool.QuoteMismatch.selector);

        // and the native pool refuses the ERC-20 twins
        SigmaPool native = new SigmaPool(address(this), address(new MockQuote(18)), CREATOR, TREASURY, address(0));
        vm.expectRevert(SigmaPool.QuoteMismatch.selector);
        native.swapExactQuoteForToken(1, 1, MAXD);
        vm.expectRevert(SigmaPool.QuoteMismatch.selector);
        native.addLiquidityWithQuote(1, 1, 1, MAXD);
        assertEq(native.priceScale(), 1e18, "native scale moved");
    }

    function deployPool(address q) external returns (SigmaPool) {
        return new SigmaPool(address(this), address(0xBEEF), CREATOR, TREASURY, q);
    }

    function test_PoolRefusesAQuoteWithoutSaneDecimals() public {
        MockQuote q19 = new MockQuote(19);
        vm.expectRevert(SigmaPool.QuoteInvalid.selector);
        this.deployPool(address(q19));
        vm.expectRevert(SigmaPool.QuoteInvalid.selector);
        this.deployPool(address(0xDEAD)); // no code: no decimals()
        assertEq(this.deployPool(address(new MockQuote(6))).priceScale(), 1e30);
    }

    /// A vault holds one quote; a pool trading another is refused at setPool.
    function test_BigRedRefusesAPoolInAnotherQuote() public {
        MockQuote q = new MockQuote(6);
        (SigmaPool pool, MockQuote tok) = _directPool(address(q), 1_000e6);
        SigmaBigRed nativeVault = new SigmaBigRed(CREATOR, address(tok), address(this), 5_000, 0, address(0));
        vm.prank(CREATOR);
        vm.expectRevert(SigmaBigRed.WrongPoolQuote.selector);
        nativeVault.setPool(address(pool));
        SigmaBigRed quoteVault = new SigmaBigRed(CREATOR, address(tok), address(this), 5_000, 0, address(q));
        vm.prank(CREATOR);
        quoteVault.setPool(address(pool));
        assertEq(quoteVault.pool(), address(pool));
        // and an ERC-20 vault takes no ETH
        vm.deal(TRADER, 1);
        vm.prank(TRADER);
        (bool ok,) = address(quoteVault).call{value: 1}("");
        assertFalse(ok, "an ERC-20 vault accepted ETH");
    }
}
