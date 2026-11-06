// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {console2} from "forge-std/Test.sol";
import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {SigmaBagworkToken} from "../../contracts/evm/SigmaBagworkToken.sol";
import {SigmaLaunchToken} from "../../contracts/evm/SigmaLaunchToken.sol";

/// The gas report's source: the same operation on a plain SigmaLaunchToken and
/// on a SigmaBagworkToken (each on its own SigmaMarket from one
/// SigmaLaunchFactory), measured as the gas the CALLER pays for the whole
/// venue call. Run with `forge test --match-contract SigmaBagworkGasTest -vv`.
/// Every Bagwork path is O(1): nothing here loops over holders, and the only
/// external reads are the pool's reserves on an outflow that reaches the wall.
///
/// ── THE FLOOR BEING A CONSTANT IS VISIBLE IN THIS REPORT ──
/// The walled-outflow line below used to pay for THREE extra external calls on
/// top of the launch's own pool read: the venue's `quoteUsdPool()`, that pool's
/// two reserves, and a live `decimals()` on its token. Reading
/// `SigmaBagworkToken.FLOOR_ETH` — a compiled constant — costs none of them.
/// Measured on this fixture, 2026-10-05: 229,385 gas before, 211,840 after, so
/// every walled outflow on every EVM Bagwork launch is 17,545 gas (7.7%)
/// cheaper. The non-walled lines moved by about 38 gas, which is the smaller
/// contract paying off, not a behaviour change.
contract SigmaBagworkGasTest is MarketTestBase {
    uint256 internal constant BPS = 10_000;
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant A = address(0xA1);
    address internal constant B = address(0xB2);
    address internal constant C = address(0xC3);

    SigmaLaunchFactory internal launchpad;
    SigmaMarketLens internal lens;
    SigmaBagworkToken internal bag;
    SigmaLaunchToken internal plain;
    SigmaPool internal bagPool;
    SigmaPool internal plainPool;

    function setUp() public {
        launchpad = _newFactory(address(this), TREASURY, 30 ether, 1 wei, 0, false, address(0), address(new SigmaPoolFactory()));
        lens = _lens(launchpad);
        SigmaBagworkFactory factory = new SigmaBagworkFactory();
        launchpad.setBagworkConfig(address(factory));
        vm.prank(CREATOR);
        bag = SigmaBagworkToken(launchpad.createBagworkLaunch("Bagwork", "BAG", 0, 0, 300, 0));
        vm.prank(CREATOR);
        plain = SigmaLaunchToken(launchpad.createLaunchSplit("Plain", "PLN", 0, 255, address(0), 0, 70, 0, 0, 0));
        vm.warp(vm.getBlockTimestamp() + 3);
    }

    function _buy(address t, address w, uint256 q) internal returns (uint256 gas) {
        SigmaMarket m = _mkt(launchpad, t);
        vm.deal(w, w.balance + q);
        vm.prank(w);
        gas = gasleft();
        m.buy{value: q}(t, 1, address(0), type(uint256).max);
        gas -= gasleft();
    }

    function _sell(address t, address w, uint256 amt) internal returns (uint256 gas) {
        SigmaMarket m = _mkt(launchpad, t);
        vm.prank(w);
        SigmaLaunchToken(t).approve(address(m), amt);
        vm.prank(w);
        gas = gasleft();
        m.sell(t, amt, 0, address(0), type(uint256).max);
        gas -= gasleft();
    }

    function _transfer(address t, address from, address to, uint256 amt) internal returns (uint256 gas) {
        vm.prank(from);
        gas = gasleft();
        SigmaLaunchToken(t).transfer(to, amt);
        gas -= gasleft();
    }

    function _graduateInto(address t) internal returns (SigmaPool p) {
        SigmaMarket market = _mkt(launchpad, t); // this token's venue
        (,,, uint256 refund) = lens.quoteBuy(t, 1_000 ether);
        uint256 crossing = 1_000 ether - refund;
        vm.deal(address(market), address(market).balance + crossing);
        // ⚠️ THE VENUE BUYING FROM ITSELF CAN NAME NO FLOOR (review 2026-11-04).
        // The market's tokens move market -> market, so the buyer's balance delta
        // the floor is measured on is 0, and a zero floor now reverts
        // MinTokensOutZero (Solana 6114 parity). This device is test-only — no
        // production path has the market call its own buy() — so the floor read
        // is satisfied by mocking ONLY the two balanceOf(market) reads _buy makes
        // (before/after), then cleared. Nothing the specs measure reads them.
        {
            bytes[] memory reads = new bytes[](2);
            reads[0] = abi.encode(uint256(0));
            reads[1] = abi.encode(uint256(1));
            vm.mockCalls(t, abi.encodeWithSignature("balanceOf(address)", address(market)), reads);
        }
        vm.prank(address(market));
        market.buy{value: crossing}(t, 1, address(0), type(uint256).max);
        vm.clearMockedCalls();
        market.graduate(t);
        p = SigmaPool(payable(market.migrate(t)));
    }

    function test_gasReport() public {
        console2.log("--- gas: caller's cost for the whole venue call, plain vs Bagwork (300 bps) ---");

        // Curve buys: first touch of each wallet (cold holder slots).
        uint256 gPlainBuy = _buy(address(plain), A, 1 ether);
        uint256 gBagBuy = _buy(address(bag), A, 1 ether);
        console2.log("curve buy, first touch      plain %d  bagwork %d  delta %d", gPlainBuy, gBagBuy, gBagBuy - gPlainBuy);

        uint256 gPlainBuy2 = _buy(address(plain), A, 1 ether);
        uint256 gBagBuy2 = _buy(address(bag), A, 1 ether);
        console2.log("curve buy, warm wallet      plain %d  bagwork %d  delta %d", gPlainBuy2, gBagBuy2, gBagBuy2 - gPlainBuy2);

        // Transfers wallet -> wallet: B is a fresh wallet (cold), C too.
        uint256 amt = bag.balanceOf(A) / 100; // 1%: inside every gate
        uint256 gPlainXfer = _transfer(address(plain), A, B, amt);
        uint256 gBagXfer = _transfer(address(bag), A, B, amt);
        console2.log("transfer, fresh receiver    plain %d  bagwork %d  delta %d", gPlainXfer, gBagXfer, gBagXfer - gPlainXfer);

        uint256 gPlainXfer2 = _transfer(address(plain), A, B, amt);
        uint256 gBagXfer2 = _transfer(address(bag), A, B, amt);
        console2.log("transfer, warm receiver     plain %d  bagwork %d  delta %d", gPlainXfer2, gBagXfer2, gBagXfer2 - gPlainXfer2);

        // Curve sells inside the wall (no price read).
        uint256 gPlainSell = _sell(address(plain), A, amt);
        uint256 gBagSell = _sell(address(bag), A, amt);
        console2.log("curve sell, inside wall     plain %d  bagwork %d  delta %d", gPlainSell, gBagSell, gBagSell - gPlainSell);

        // An outflow that reaches the wall pays for the live valuation: the
        // launch's OWN pool reserves, and nothing else — the floor itself is a
        // constant. A is worth multiples of the floor, so a 100% exit by A
        // would revert at the wall and measure nothing; wallet C is funded
        // sub-floor so the read happens and the wall then lifts.
        _buy(address(bag), C, 0.05 ether); // ~0.048 ETH of holdings: well under FLOOR_ETH
        uint256 all = bag.balanceOf(C);
        uint256 gBagClip = _sell(address(bag), C, all);
        console2.log("curve sell, 100%% under floor (wall read)  bagwork %d", gBagClip);

        // Claim.
        vm.prank(B);
        uint256 g = gasleft();
        bag.claim();
        g -= gasleft();
        console2.log("claim                       bagwork %d", g);

        // AMM after graduation.
        plainPool = _graduateInto(address(plain));
        bagPool = _graduateInto(address(bag));
        vm.deal(A, 10 ether);
        vm.prank(A);
        g = gasleft();
        plainPool.swapQuoteForToken{value: 1 ether}(0, address(0), type(uint256).max);
        uint256 gPlainPoolBuy = g - gasleft();
        vm.prank(A);
        g = gasleft();
        bagPool.swapQuoteForToken{value: 1 ether}(0, address(0), type(uint256).max);
        uint256 gBagPoolBuy = g - gasleft();
        console2.log("pool buy                    plain %d  bagwork %d  delta %d", gPlainPoolBuy, gBagPoolBuy, gBagPoolBuy - gPlainPoolBuy);

        uint256 sellAmt = bag.balanceOf(A) / 100;
        vm.prank(A);
        plain.approve(address(plainPool), sellAmt);
        vm.prank(A);
        g = gasleft();
        plainPool.swapTokenForQuote(sellAmt, 0, address(0), type(uint256).max);
        uint256 gPlainPoolSell = g - gasleft();
        vm.prank(A);
        bag.approve(address(bagPool), sellAmt);
        vm.prank(A);
        g = gasleft();
        bagPool.swapTokenForQuote(sellAmt, 0, address(0), type(uint256).max);
        uint256 gBagPoolSell = g - gasleft();
        console2.log("pool sell, inside wall      plain %d  bagwork %d  delta %d", gPlainPoolSell, gBagPoolSell, gBagPoolSell - gPlainPoolSell);
    }
}
