// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaQuoteTransfer} from "../../contracts/evm/SigmaQuoteTransfer.sol";
import {SigmaCurveMath} from "../../contracts/evm/SigmaCurveMath.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaBigRedFactory} from "../../contracts/evm/SigmaBigRedFactory.sol";
import {SigmaGoldFactory} from "../../contracts/evm/SigmaGoldFactory.sol";
import {SigmaBigRed} from "../../contracts/evm/SigmaBigRed.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";

// ── Mock quotes ──────────────────────────────────────────────────────────────

/// A well-behaved ERC-20 with any decimals.
contract MockQuote is ERC20 {
    uint8 private immutable _dec;

    constructor(uint8 dec_) ERC20("Quote", "Q") {
        _dec = dec_;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Burns 1% of every transfer between two non-zero accounts: the recipient
/// receives less than was sent. Not detectable at approval.
contract FeeOnTransferQuote is MockQuote(6) {
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 burnt = value / 100;
            super._update(from, address(0), burnt);
            value -= burnt;
        }
        super._update(from, to, value);
    }
}

/// An ERC-777-style quote: after every balance move it calls an arbitrary
/// target (once, disarming itself), records how that call ended, and reads the
/// market's TWAP from inside the transfer.
contract ReentrantQuote is MockQuote(18) {
    address public target;
    bytes public data;
    bool public armed;
    bool public lastOk;
    bytes public lastRet;
    address public twapMarket;
    address public twapToken;
    uint256 public twapDuring;

    function arm(address target_, bytes calldata data_, address market_, address token_) external {
        target = target_;
        data = data_;
        twapMarket = market_;
        twapToken = token_;
        armed = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from != address(0) && to != address(0)) {
            armed = false;
            (lastOk, lastRet) = target.call(data);
            twapDuring = SigmaMarket(twapMarket).twapPrice(twapToken);
        }
    }
}

/// USDT-style: transfer / transferFrom / approve return NOTHING.
contract NoReturnQuote {
    string public constant name = "NoReturn";
    string public constant symbol = "NR";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external {
        allowance[msg.sender][spender] = amount;
    }
}

/// Stage 3: the ERC-20 quote path (docs: per-token design §3, §7 row 3).
///   · the approved-quote registry ships EMPTY, is timelocked, reads decimals
///     on chain (6..18) and pins graduation = ivq × 85/30 (EconomicsMismatch);
///   · decimals 6..18 fuzzed against spot and TWAP: a d-decimal market prices
///     like its 18-decimal twin (priceScale = 1e18 × 10^(18−d), no truncation);
///   · fee-on-transfer quotes revert at every pull, including the bundled buy;
///   · a donation to the predicted market address neither griefs the launch
///     nor is credited to anyone; a donation mid-life moves no price;
///   · an ERC-777-style quote cannot re-enter buy / sell / claim, and the
///     TWAP read from inside a transfer is the consistent pre-trade value;
///   · quote-held accounting: balance ≥ reserves + held fees + Σ claimable;
///   · ERC-20 markets are plain-token, no Big Red, and cannot migrate yet;
///   · disable / reprice touch FUTURE launches only.
contract SigmaMarketQuoteTest is MarketTestBase {
    SigmaLaunchFactory internal factory;
    SigmaMarketLens internal lens;
    SigmaPoolFactory internal poolFactory;

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant TEAM = address(0x7EA4);
    address internal constant BUYER = address(0xB0B);
    address internal constant WHALE = address(0x3A1E);
    uint256 internal constant MAXD = type(uint256).max;

    function setUp() public {
        poolFactory = new SigmaPoolFactory();
        // snipe tax to the treasury (claimable), so the invariant covers it.
        factory = _newFactory(
            AUTHORITY, TREASURY, 1.5 ether, 1 wei, 100, false, address(new SigmaBigRedFactory()), address(poolFactory)
        );
        lens = _lens(factory);
        address gold = address(new SigmaGoldFactory());
        vm.prank(AUTHORITY);
        factory.setGoldFactory(gold);
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    function _unit(uint8 d) internal pure returns (uint256) {
        return 10 ** uint256(d);
    }

    /// The usdg-shaped row at `d` decimals: 2,700 opening reserve, 7,650
    /// graduation (= × 85/30), 0.01 minimum buy.
    function _row(uint8 d) internal pure returns (uint128 ivq, uint128 grad, uint128 minBuy) {
        ivq = uint128(2_700 * 10 ** uint256(d));
        grad = uint128(7_650 * 10 ** uint256(d));
        minBuy = uint128(10 ** uint256(d) / 100);
    }

    function _schedule(bytes memory call) internal {
        vm.prank(AUTHORITY);
        factory.scheduleAdmin(call);
    }

    function _execute(bytes memory call) internal {
        vm.prank(AUTHORITY);
        factory.executeAdmin(call);
    }

    function _setQuoteCall(address q, uint128 ivq, uint128 grad, uint128 minBuy, uint8 d)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodeCall(SigmaLaunchFactory.setQuote, (q, ivq, grad, minBuy, d));
    }

    /// Approve `q` through the timelock with the usdg-shaped row.
    function _approve(address q, uint8 d) internal {
        (uint128 ivq, uint128 grad, uint128 minBuy) = _row(d);
        bytes memory call = _setQuoteCall(q, ivq, grad, minBuy, d);
        _schedule(call);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        _execute(call);
    }

    function _launch(address q) internal returns (address token, SigmaMarket m) {
        vm.prank(CREATOR);
        token = factory.createLaunchSplitWithQuote(q, "Stock Meme", "SMEME", 0, TEAM, 20, 50, 0, 0);
        m = _mkt(factory, token);
    }

    function _fund(address q, address who, uint256 amount, address spender) internal {
        MockQuote(q).mint(who, amount);
        vm.prank(who);
        IERC20(q).approve(spender, type(uint256).max);
    }

    function _buy(SigmaMarket m, address who, uint256 quoteIn) internal {
        address t = m.token(); // before the prank: an external call consumes it
        vm.prank(who);
        m.buyWithQuote(t, quoteIn, 1, MAXD);
    }

    function _sell(SigmaMarket m, address who, uint256 tokensIn) internal {
        address t = m.token();
        vm.startPrank(who);
        IERC20(t).approve(address(m), tokensIn);
        m.sell(t, tokensIn, 0, address(0), MAXD);
        vm.stopPrank();
    }

    /// What the market OWES in its quote: every reserve it tracks plus every
    /// claimable this suite can produce (team, creator-as-dev, treasury).
    function _tracked(SigmaMarket m) internal view returns (uint256) {
        MarketView memory v = _view(m);
        return v.realQuoteReserves + v.lpFeeReserve + v.protocolFeeReserve + v.lpReservedQuote
            + m.claimable(TEAM) + m.claimable(CREATOR) + m.claimable(TREASURY);
    }

    // ── The registry ────────────────────────────────────────────────────────

    function test_RegistryShipsEmpty() public {
        MockQuote q = new MockQuote(6);
        (bool enabled,,,,,) = factory.quoteConfig(address(q));
        assertFalse(enabled, "a quote is approved at deploy");
        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.QuoteNotApproved.selector);
        factory.createLaunchSplitWithQuote(address(q), "X", "X", 0, TEAM, 20, 50, 0, 0);
        // address(0) is native, never an ERC-20 row.
        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.QuoteNotApproved.selector);
        factory.createLaunchSplitWithQuote(address(0), "X", "X", 0, TEAM, 20, 50, 0, 0);
    }

    function test_SetQuoteIsTimelocked() public {
        MockQuote q = new MockQuote(6);
        (uint128 ivq, uint128 grad, uint128 minBuy) = _row(6);
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaLaunchFactory.NotTimelock.selector);
        factory.setQuote(address(q), ivq, grad, minBuy, 6);
        bytes memory call = _setQuoteCall(address(q), ivq, grad, minBuy, 6);
        _schedule(call);
        vm.prank(AUTHORITY);
        vm.expectRevert(SigmaLaunchFactory.TimelockNotReady.selector);
        factory.executeAdmin(call);
    }

    function _expectSetQuoteRevert(bytes memory call, bytes4 err) internal {
        _schedule(call);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        vm.prank(AUTHORITY);
        vm.expectRevert(err);
        factory.executeAdmin(call);
    }

    function test_SetQuoteRefusesBadRows() public {
        MockQuote q6 = new MockQuote(6);
        (uint128 ivq, uint128 grad, uint128 minBuy) = _row(6);
        // decimals read on chain must match the expectation
        _expectSetQuoteRevert(_setQuoteCall(address(q6), ivq, grad, minBuy, 18), SigmaLaunchFactory.QuoteInvalid.selector);
        // decimals outside 6..18
        MockQuote q5 = new MockQuote(5);
        _expectSetQuoteRevert(_setQuoteCall(address(q5), 2_700e5, 7_650e5, 1e3, 5), SigmaLaunchFactory.QuoteInvalid.selector);
        MockQuote q19 = new MockQuote(19);
        _expectSetQuoteRevert(
            _setQuoteCall(address(q19), 2_700e19, 7_650e19, 1e17, 19), SigmaLaunchFactory.QuoteInvalid.selector
        );
        // no code
        _expectSetQuoteRevert(_setQuoteCall(address(0xDEAD), ivq, grad, minBuy, 6), SigmaLaunchFactory.QuoteInvalid.selector);
        // zero minimum buy; opening reserve under one whole unit
        _expectSetQuoteRevert(_setQuoteCall(address(q6), ivq, grad, 0, 6), SigmaLaunchFactory.QuoteInvalid.selector);
        _expectSetQuoteRevert(_setQuoteCall(address(q6), 6e5, 17e5, minBuy, 6), SigmaLaunchFactory.QuoteInvalid.selector);
        // THE REPRICING PIN: graduation must be ivq × 85/30, exactly
        _expectSetQuoteRevert(
            _setQuoteCall(address(q6), ivq, grad + 1, minBuy, 6), SigmaLaunchFactory.EconomicsMismatch.selector
        );
        _expectSetQuoteRevert(
            _setQuoteCall(address(q6), ivq, uint128((uint256(ivq) * 5) / 2), minBuy, 6),
            SigmaLaunchFactory.EconomicsMismatch.selector
        );
    }

    function test_DisableAndRepriceTouchFutureLaunchesOnly() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        uint256 ivqLive = m.initVirtualQuote();

        vm.prank(AUTHORITY);
        factory.disableQuote(address(q));
        vm.prank(CREATOR);
        vm.expectRevert(SigmaLaunchFactory.QuoteNotApproved.selector);
        factory.createLaunchSplitWithQuote(address(q), "X", "X", 0, TEAM, 20, 50, 0, 0);

        // The live market trades, sells and claims as before.
        _fund(address(q), BUYER, 1_000e6, address(m));
        _buy(m, BUYER, 100e6);
        _sell(m, BUYER, IERC20(t).balanceOf(BUYER) / 2);
        vm.prank(TEAM);
        m.claim();
        assertGt(q.balanceOf(TEAM), 0, "team could not claim on a disabled quote");

        // Reprice: version 2, new launches take it, the live market does not.
        bytes memory call = _setQuoteCall(address(q), 5_400e6, 15_300e6, 1e4, 6);
        _schedule(call);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        _execute(call);
        (bool enabled,, uint32 version, uint128 ivqNew,,) = factory.quoteConfig(address(q));
        assertTrue(enabled);
        assertEq(version, 2);
        assertEq(ivqNew, 5_400e6);
        assertEq(m.initVirtualQuote(), ivqLive, "a reprice reached a live market");
        (, SigmaMarket m2) = _launch(address(q));
        assertEq(m2.initVirtualQuote(), 5_400e6);
    }

    // ── Decimals 6..18: spot and TWAP precision ─────────────────────────────

    /// A d-decimal market and an 18-decimal twin, the same NORMALIZED trades
    /// at the same timestamps: the open price is identical, and spot and TWAP
    /// agree to 1e-6 after trading. At d = 6 the old fixed 1e18 scale would
    /// have truncated the open to 2 (should be ~2.5e12 here): the scale fix.
    /// The buy range runs past sellout (~7,751 gross on this row), so the
    /// clamped fill and its refund are exercised at every decimals value, and
    /// the accounting is checked EXACTLY: what the buyer spent is what the
    /// market holds is what it owes.
    function testFuzz_DecimalsSpotAndTwap(uint8 dRaw, uint64 buyUnits, uint32 dt) public {
        uint8 d = uint8(bound(dRaw, 6, 18));
        uint256 buyWhole = bound(buyUnits, 1, 12_000); // sellout is ~7,751
        uint256 wait = bound(dt, 1, 2 hours);

        MockQuote qd = new MockQuote(d);
        MockQuote q18 = new MockQuote(18);
        (uint128 ivqD, uint128 gD, uint128 mD) = _row(d);
        (uint128 ivq18, uint128 g18, uint128 m18) = _row(18);
        bytes memory c1 = _setQuoteCall(address(qd), ivqD, gD, mD, d);
        bytes memory c2 = _setQuoteCall(address(q18), ivq18, g18, m18, 18);
        _schedule(c1);
        _schedule(c2);
        vm.warp(block.timestamp + factory.TIMELOCK_DELAY());
        _execute(c1);
        _execute(c2);

        (, SigmaMarket md) = _launch(address(qd));
        (, SigmaMarket mt) = _launch(address(q18));
        assertEq(md.priceScale(), 1e18 * 10 ** (18 - uint256(d)), "priceScale");
        assertEq(mt.priceScale(), 1e18);
        assertEq(md.quote(), address(qd));

        // The open: identical, and not truncated.
        uint256 openD = md.twapPrice(md.token());
        assertEq(openD, mt.twapPrice(mt.token()), "open price differs from the 18-decimal twin");
        assertEq(openD, (uint256(ivq18) * 1e18) / SigmaCurveMath.INIT_VIRTUAL_TOKEN);
        assertGt(openD, 1e12, "the open price was truncated");

        // Past the snipe window, buy the same normalized amount on both.
        vm.warp(block.timestamp + 60);
        _fund(address(qd), BUYER, buyWhole * _unit(d), address(md));
        _fund(address(q18), BUYER, buyWhole * 1e18, address(mt));
        _buy(md, BUYER, buyWhole * _unit(d));
        _buy(mt, BUYER, buyWhole * 1e18);
        assertApproxEqRel(
            IERC20(md.token()).balanceOf(BUYER), IERC20(mt.token()).balanceOf(BUYER), 1e12, "fills diverged"
        );

        vm.warp(block.timestamp + wait);
        (uint256 vqD, uint256 vtD) = md.curveSpot(md.token());
        (uint256 vqT, uint256 vtT) = mt.curveSpot(mt.token());
        uint256 spotD = (vqD * md.priceScale()) / vtD;
        uint256 spotT = (vqT * mt.priceScale()) / vtT;
        assertApproxEqRel(spotD, spotT, 1e12, "spot diverged");
        assertApproxEqRel(md.twapPrice(md.token()), mt.twapPrice(mt.token()), 1e12, "TWAP diverged");

        // Sellout is reached together, and the refund is paid, at every scale.
        bool soldD = _view(md).realTokenReserves == 0;
        assertEq(soldD, _view(mt).realTokenReserves == 0, "one market sold out and its twin did not");
        if (buyWhole >= 7_800) assertTrue(soldD, "the range did not reach sellout");
        if (soldD) assertGt(qd.balanceOf(BUYER), 0, "the clamp refund was not paid");

        // Exact accounting at every scale (sellout included): spent == held == owed.
        assertEq(buyWhole * _unit(d) - qd.balanceOf(BUYER), qd.balanceOf(address(md)), "d: spent != held");
        assertEq(qd.balanceOf(address(md)), _tracked(md), "d: held != owed");
        assertEq(buyWhole * 1e18 - q18.balanceOf(BUYER), q18.balanceOf(address(mt)), "twin: spent != held");
        assertEq(q18.balanceOf(address(mt)), _tracked(mt), "twin: held != owed");
    }

    // ── Fee-on-transfer: refused at every pull ──────────────────────────────

    function test_FeeOnTransferQuoteRefused() public {
        FeeOnTransferQuote q = new FeeOnTransferQuote();
        _approve(address(q), 6); // undetectable at approval — refused on chain
        (address t, SigmaMarket m) = _launch(address(q));

        _fund(address(q), BUYER, 1_000e6, address(m));
        vm.prank(BUYER);
        vm.expectRevert(SigmaQuoteTransfer.QuoteDeliveryMismatch.selector);
        m.buyWithQuote(t, 100e6, 1, MAXD);

        // The bundled buy reverts the WHOLE launch: no market is registered.
        _fund(address(q), CREATOR, 1_000e6, address(factory));
        uint256 before = factory.marketCount();
        vm.prank(CREATOR);
        vm.expectRevert(SigmaQuoteTransfer.QuoteDeliveryMismatch.selector);
        factory.launchAndBuySplitWithQuote(address(q), 100e6, "F", "F", 0, TEAM, 20, 50, 0, 0, 1, MAXD);
        assertEq(factory.marketCount(), before, "a fee-on-transfer launch survived");
    }

    /// The MARKET's own measured pull in openingBuy, not just the factory's:
    /// the factory pull reverts first on the bundled path, so the market-side
    /// check is driven directly (as the factory, in the creation block).
    function test_FeeOnTransferRefusedByTheMarketsOwnOpeningPull() public {
        FeeOnTransferQuote q = new FeeOnTransferQuote();
        _approve(address(q), 6);
        (, SigmaMarket m) = _launch(address(q)); // same block: openingBuy is open
        q.mint(address(factory), 100e6);
        vm.prank(address(factory));
        IERC20(address(q)).approve(address(m), 100e6);
        vm.prank(address(factory));
        vm.expectRevert(SigmaQuoteTransfer.QuoteDeliveryMismatch.selector);
        m.openingBuy(100e6, 1);
    }

    // ── TWAP ordering ───────────────────────────────────────────────────────

    /// The interval BEFORE a trade is weighted at the PRE-trade spot, and the
    /// interval after at the post-trade spot — exactly, on an ERC-20 market.
    /// (Accumulating after the reserve update would weight the elapsed time at
    /// the post-trade price: the manipulation Bagwork's read must not see.)
    function test_TwapWeightsEachIntervalAtItsOwnSpot() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        uint256 open = m.twapPrice(t);
        vm.warp(block.timestamp + 600); // past the snipe window, inside one TWAP period
        _fund(address(q), BUYER, 2_000e6, address(m));
        _buy(m, BUYER, 1_000e6);
        assertEq(m.twapPrice(t), open, "the elapsed interval was priced at the post-trade spot");

        (uint256 vq, uint256 vt) = m.curveSpot(t);
        uint256 post = (vq * m.priceScale()) / vt;
        assertGt(post, open);
        vm.warp(block.timestamp + 300);
        assertEq(m.twapPrice(t), (open * 600 + post * 300) / 900, "TWAP is not the time-weighted spot");
    }

    // ── Non-standard return values (USDT-style) ─────────────────────────────

    function test_NoReturnQuoteTradesAndClaims() public {
        NoReturnQuote q = new NoReturnQuote();
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        q.mint(BUYER, 20_000e6);
        vm.prank(BUYER);
        q.approve(address(m), type(uint256).max);
        vm.warp(block.timestamp + 60);
        // past sellout: the clamp refunds through the no-return transfer
        _buy(m, BUYER, 10_000e6);
        assertTrue(_view(m).graduated == false && _view(m).realTokenReserves == 0, "not sold out");
        assertGt(q.balanceOf(BUYER), 20_000e6 - 10_000e6, "no refund paid");
        assertEq(q.balanceOf(address(m)), _tracked(m), "no-return accounting");
        vm.prank(TEAM);
        m.claim();
        assertGt(q.balanceOf(TEAM), 0);
        assertGt(IERC20(t).balanceOf(BUYER), 0);
    }

    // ── Donations ────────────────────────────────────────────────────────────

    /// The market's address is predictable (CREATE2 from the deployer, salt =
    /// keccak(creator, nonce)). Quote sent there BEFORE the launch must not
    /// make the bundled buy revert, and must not be credited to the creator or
    /// any reserve: only the delta around the market's own pull counts.
    function test_DonationToPredictedAddressDoesNotGriefTheLaunch() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (uint128 ivq,, uint128 minBuy) = _row(6);

        SigmaMarket.Init memory p = SigmaMarket.Init({
            factory: address(factory),
            creator: CREATOR,
            name: "Donated",
            symbol: "DON",
            kind: 0,
            teamWallet: TEAM,
            teamBps: 20,
            devBps: 50,
            holdersBps: 0,
            hourUtc: 255,
            bigRedBuybackBps: 0,
            bigRedAutoTriggerMcap: 0,
            bagworkTaxBps: 0,
            delaySeconds: 300,
            initVirtualQuote: ivq,
            minBuyQuote: minBuy,
            graduationFeeBps: factory.graduationFeeBps(),
            snipeTaxToLp: false,
            quoteDecimals: 6,
            quote: address(q),
            tokenFactory: address(factory.tokenFactory()),
            goldFactory: factory.goldFactory(),
            bagworkFactory: factory.bagworkFactory(),
            bigRedFactory: factory.bigRedFactory(),
            poolFactory: address(poolFactory)
        });
        bytes32 salt = keccak256(abi.encode(CREATOR, factory.creatorNonce(CREATOR)));
        address predicted = vm.computeCreate2Address(
            salt, keccak256(abi.encodePacked(type(SigmaMarket).creationCode, abi.encode(p))), address(factory.deployer())
        );

        uint256 donation = 777e6;
        q.mint(predicted, donation);

        uint256 quoteIn = 50e6;
        _fund(address(q), CREATOR, quoteIn, address(factory));
        vm.prank(CREATOR);
        address t = factory.launchAndBuySplitWithQuote(address(q), quoteIn, "Donated", "DON", 300, TEAM, 20, 50, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, t);
        assertEq(address(m), predicted, "prediction missed: the donation did not land on the market");

        // The launch went through, the creator got tokens, the factory kept
        // nothing and left no allowance behind.
        assertGt(IERC20(t).balanceOf(CREATOR), 0);
        assertEq(q.balanceOf(address(factory)), 0);
        assertEq(q.allowance(address(factory), address(m)), 0);
        // Exactly the creator's quote is accounted; the donation is inert.
        assertEq(q.balanceOf(CREATOR) + _tracked(m), quoteIn, "the donation was credited");
        assertEq(q.balanceOf(address(m)), _tracked(m) + donation);
    }

    /// A donation mid-life moves no price and no balance anyone can claim.
    function test_DonationMidLifeMovesNothing() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        vm.warp(block.timestamp + 60);
        _fund(address(q), BUYER, 1_000e6, address(m));
        _buy(m, BUYER, 100e6);

        (uint256 quoted,,,) = lens.quoteBuy(t, 100e6);
        uint256 twapBefore = m.twapPrice(t);
        q.mint(address(m), 5_000e6); // donation
        assertEq(m.twapPrice(t), twapBefore, "a donation moved the TWAP");
        uint256 held = IERC20(t).balanceOf(BUYER);
        _buy(m, BUYER, 100e6);
        assertEq(IERC20(t).balanceOf(BUYER) - held, quoted, "a donation moved the fill");
        assertEq(q.balanceOf(address(m)), _tracked(m) + 5_000e6);
    }

    // ── Reentrancy (ERC-777-style hooks) ─────────────────────────────────────

    function _reentrantMarket() internal returns (ReentrantQuote q, address t, SigmaMarket m) {
        q = new ReentrantQuote();
        _approve(address(q), 18);
        (t, m) = _launch(address(q));
        vm.warp(block.timestamp + 60);
        _fund(address(q), BUYER, 10_000e18, address(m));
        _fund(address(q), address(q), 10_000e18, address(m)); // the hook can pay, if it got in
    }

    function _assertReentrancyRefused(ReentrantQuote q) internal view {
        assertFalse(q.lastOk(), "re-entry succeeded");
        assertEq(bytes4(q.lastRet()), SigmaMarket.Reentrancy.selector, "re-entry not refused by the lock");
    }

    /// Re-entry from inside the buy's PULL, into each state-changing entry.
    function test_ReentrancyDuringPullRefused() public {
        (ReentrantQuote q, address t, SigmaMarket m) = _reentrantMarket();
        bytes[4] memory calls = [
            abi.encodeCall(SigmaMarket.buyWithQuote, (t, 1e18, 1, MAXD)),
            abi.encodeCall(SigmaMarket.sell, (t, 1, 0, address(0), MAXD)),
            abi.encodeCall(SigmaMarket.claim, ()),
            abi.encodeCall(SigmaMarket.graduate, (t))
        ];
        for (uint256 i = 0; i < calls.length; i++) {
            uint256 twapBefore = m.twapPrice(t);
            q.arm(address(m), calls[i], address(m), t);
            _buy(m, BUYER, 10e18);
            _assertReentrancyRefused(q);
            // Read-only re-entry: the TWAP seen mid-pull is the pre-trade one.
            // (Same-second trades carry no TWAP weight, so this is a sanity
            // check; ordering is proved by test_TwapWeightsEachIntervalAtItsOwnSpot.)
            assertEq(q.twapDuring(), twapBefore, "inconsistent TWAP inside the pull");
            vm.warp(block.timestamp + 7 minutes);
        }
        assertGe(q.balanceOf(address(m)), _tracked(m));
    }

    /// Re-entry from inside a PUSH (the sell payout, a claim), after state is
    /// final: refused, and the TWAP seen mid-push is the post-trade one.
    function test_ReentrancyDuringPushRefused() public {
        (ReentrantQuote q, address t, SigmaMarket m) = _reentrantMarket();
        _buy(m, BUYER, 100e18);
        vm.warp(block.timestamp + 5 minutes);

        q.arm(address(m), abi.encodeCall(SigmaMarket.buyWithQuote, (t, 1e18, 1, MAXD)), address(m), t);
        _sell(m, BUYER, IERC20(t).balanceOf(BUYER) / 2);
        _assertReentrancyRefused(q);
        assertEq(q.twapDuring(), m.twapPrice(t), "inconsistent TWAP inside the payout");

        q.arm(address(m), abi.encodeCall(SigmaMarket.claim, ()), address(m), t);
        vm.prank(TEAM);
        m.claim();
        _assertReentrancyRefused(q);
        assertEq(m.claimable(TEAM), 0);
        assertGe(q.balanceOf(address(m)), _tracked(m));
    }

    // ── The quote-held accounting invariant ─────────────────────────────────

    /// Random buys and sells from three traders through and past sellout, then
    /// every claim: the market always holds at least what it owes, and after
    /// the claims exactly its reserves (no wei is created or lost).
    function testFuzz_QuoteHeldAccounting(uint256 seed) public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        address[3] memory who = [BUYER, WHALE, CREATOR];
        for (uint256 i = 0; i < 3; i++) {
            _fund(address(q), who[i], 20_000e6, address(m));
        }
        uint256 minted = 60_000e6;

        for (uint256 i = 0; i < 24; i++) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            address a = who[r % 3];
            vm.warp(block.timestamp + (r >> 8) % 90);
            if (_view(m).realTokenReserves == 0) break; // sold out: trading is over
            if ((r >> 16) % 3 != 0) {
                uint256 amt = 1e4 + (r >> 32) % 2_000e6;
                if (q.balanceOf(a) >= amt) _buy(m, a, amt);
            } else {
                uint256 bal = IERC20(t).balanceOf(a);
                if (bal >= 1e18) _sell(m, a, bal / 2 + (r >> 32) % (bal / 2));
            }
            assertGe(q.balanceOf(address(m)), _tracked(m), "under-collateralized mid-run");
        }

        if (_view(m).realTokenReserves == 0) m.graduate(t);
        address[3] memory payees = [TEAM, CREATOR, TREASURY];
        for (uint256 i = 0; i < 3; i++) {
            if (m.claimable(payees[i]) > 0) {
                vm.prank(payees[i]);
                m.claim();
            }
        }
        MarketView memory v = _view(m);
        assertEq(
            q.balanceOf(address(m)),
            v.realQuoteReserves + v.lpFeeReserve + v.protocolFeeReserve + v.lpReservedQuote,
            "the market holds more or less than its reserves"
        );
        // Conservation: nothing minted or burnt outside the actors and market.
        uint256 sum = q.balanceOf(address(m)) + q.balanceOf(TEAM) + q.balanceOf(TREASURY);
        for (uint256 i = 0; i < 3; i++) {
            sum += q.balanceOf(who[i]);
        }
        assertEq(sum, minted, "quote created or lost");
    }

    // ── The bundled buy on an ERC-20 market ─────────────────────────────────

    function test_OpeningBuyWithQuoteDuringDelay() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        uint256 quoteIn = 10_000e6; // past sellout: a refund is due
        _fund(address(q), CREATOR, quoteIn, address(factory));
        vm.prank(CREATOR);
        address t = factory.launchAndBuySplitWithQuote(address(q), quoteIn, "Open", "OPN", 3_600, TEAM, 20, 50, 0, 0, 1, MAXD);
        SigmaMarket m = _mkt(factory, t);
        assertTrue(m.openingBuyDone());
        assertEq(IERC20(t).balanceOf(CREATOR), SigmaCurveMath.CURVE_TOKENS, "creator did not get the fill");
        assertGt(q.balanceOf(CREATOR), 0, "the refund did not reach the creator");
        assertEq(q.balanceOf(address(factory)), 0, "the factory kept quote");
        assertEq(q.balanceOf(CREATOR) + _tracked(m), quoteIn);

        // A separate buy during the delay is refused, the creator's too.
        _fund(address(q), CREATOR, 1e6, address(m));
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.TradingNotOpen.selector);
        m.buyWithQuote(t, 1e6, 1, MAXD);
    }

    function test_OpeningBuyQuoteRules() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (, SigmaMarket m) = _launch(address(q));
        // not the factory
        vm.prank(CREATOR);
        vm.expectRevert(SigmaMarket.NotOpeningBuy.selector);
        m.openingBuy(1e6, 1);
        // ETH sent to an ERC-20 opening buy
        vm.deal(address(factory), 1 ether);
        vm.prank(address(factory));
        vm.expectRevert(SigmaMarket.QuoteMismatch.selector);
        m.openingBuy{value: 1}(1e6, 1);
    }

    // ── Entry points, refusals, migration ───────────────────────────────────

    function test_WrongQuoteEntryRefused() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        vm.deal(BUYER, 1 ether);
        vm.prank(BUYER);
        vm.expectRevert(SigmaMarket.QuoteMismatch.selector);
        m.buy{value: 0.1 ether}(t, 1, address(0), MAXD);

        vm.prank(CREATOR);
        address nt = factory.createLaunchSplit("Native", "NAT", 0, 255, TEAM, 20, 50, 0, 0, 0);
        SigmaMarket nm = _mkt(factory, nt);
        assertEq(nm.quote(), address(0));
        assertEq(nm.priceScale(), 1e18, "native scale moved");
        vm.prank(BUYER);
        vm.expectRevert(SigmaMarket.QuoteMismatch.selector);
        nm.buyWithQuote(nt, 1e6, 1, MAXD);
    }

    function _init(address q, uint8 kind, uint16 teamBps, uint16 devBps, uint16 holdersBps, uint8 hour, uint16 bigRed)
        internal
        view
        returns (SigmaMarket.Init memory p)
    {
        p.factory = address(factory);
        p.creator = CREATOR;
        p.name = "X";
        p.symbol = "X";
        p.kind = kind;
        p.teamWallet = teamBps > 0 ? TEAM : address(0);
        p.teamBps = teamBps;
        p.devBps = devBps;
        p.holdersBps = holdersBps;
        p.hourUtc = hour;
        p.bigRedBuybackBps = bigRed;
        p.initVirtualQuote = 2_700e6;
        p.minBuyQuote = 1e4;
        p.quoteDecimals = 6;
        p.quote = q;
        p.tokenFactory = address(factory.tokenFactory());
        p.goldFactory = factory.goldFactory();
        p.bigRedFactory = factory.bigRedFactory();
        p.poolFactory = address(poolFactory);
    }

    /// External, so `expectRevert` applies to a CALL: an expected revert on a
    /// bare `new` at the test's own depth ends the test frame and reads as a
    /// pass, so the cases after it never ran (found 2026-11-06 — this test's
    /// Stage 3 form only ever executed its first case).
    function deployMarket(SigmaMarket.Init memory p) external returns (SigmaMarket) {
        return new SigmaMarket(p);
    }

    /// Structural, in the market's own constructor, so no deployer can build
    /// one: an ERC-20 market with Gold (holders) or Bagwork. Big Red is
    /// quote-generic since Stage 4: the same row deploys, with an ERC-20 vault.
    function test_QuoteMarketRefusesGoldAndBagworkAllowsBigRed() public {
        MockQuote q = new MockQuote(6);
        // Built first: _init reads the factory, which would consume expectRevert.
        SigmaMarket.Init memory gold = _init(address(q), 1, 0, 50, 20, 14, 0);
        SigmaMarket.Init memory bagwork = _init(address(q), 2, 0, 70, 0, 255, 0);
        SigmaMarket.Init memory bigRed = _init(address(q), 0, 20, 50, 0, 255, 5_000);
        SigmaMarket.Init memory nativePlain = _init(address(0), 0, 20, 50, 0, 255, 0);
        vm.expectRevert(SigmaMarket.QuoteUnsupported.selector);
        this.deployMarket(gold);
        vm.expectRevert(SigmaMarket.QuoteUnsupported.selector);
        this.deployMarket(bagwork);
        SigmaMarket withVault = this.deployMarket(bigRed);
        assertTrue(withVault.bigRed() != address(0), "no vault on the ERC-20 market");
        assertEq(SigmaBigRed(payable(withVault.bigRed())).quote(), address(q), "the vault is not in the market's quote");
        assertEq(SigmaBigRed(payable(withVault.bigRed())).priceScale(), 1e30);
        // the same plain row on native deploys fine, with no vault
        assertEq(this.deployMarket(nativePlain).bigRed(), address(0));
    }

    /// Graduation works in the quote (fee to the treasury's claimable), and
    /// since Stage 4 the migration seeds a pool quoted in the SAME ERC-20.
    /// (The whole post-graduation life is SigmaQuoteEndToEnd.t.sol.)
    function test_QuoteMarketGraduatesAndMigratesIntoAQuotePool() public {
        MockQuote q = new MockQuote(6);
        _approve(address(q), 6);
        (address t, SigmaMarket m) = _launch(address(q));
        vm.warp(block.timestamp + 60);
        _fund(address(q), WHALE, 20_000e6, address(m));
        _buy(m, WHALE, 10_000e6);
        assertEq(_view(m).realTokenReserves, 0, "not sold out");
        uint256 raised = _view(m).realQuoteReserves;
        // The sellout raise is the curve's own: ivq × 793.1/279.9 (ceil), which
        // the 85/30 ratio rounds to within 0.0063% — on native markets too.
        assertEq(
            raised,
            SigmaCurveMath.quoteInForTokens(2_700e6, SigmaCurveMath.INIT_VIRTUAL_TOKEN, SigmaCurveMath.CURVE_TOKENS),
            "the raise is not the curve's sellout raise"
        );
        assertApproxEqRel(raised, 7_650e6, 1e14, "the raise is not ivq x 85/30 to 0.01%");
        m.graduate(t);
        uint256 owed = m.claimable(TREASURY);
        assertGt(owed, 0);
        vm.prank(TREASURY);
        m.claim();
        assertEq(q.balanceOf(TREASURY), owed);

        uint256 lpQuote = _view(m).lpReservedQuote;
        vm.prank(AUTHORITY);
        SigmaPool pool = SigmaPool(payable(m.migrate(t)));
        assertEq(pool.quote(), address(q), "the pool is not in the market's quote");
        assertEq(pool.priceScale(), 1e30);
        assertTrue(pool.seeded());
        assertEq(pool.reserveQuote(), lpQuote);
        assertEq(q.balanceOf(address(pool)), lpQuote, "the seed did not arrive in the quote");
        assertEq(q.balanceOf(address(m)), _tracked(m), "the market kept or lost quote");
        assertEq(_view(m).lpReservedQuote, 0);
    }
}
