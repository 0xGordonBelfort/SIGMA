// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaNFTCollection} from "../../contracts/evm/SigmaNFTCollection.sol";

/// SigmaNFTCollection had no test file. This one pins the mint fee the founder
/// set on 2026-11-10 — 1% flat on both chains — and proves a real mint splits
/// the proceeds that way, end to end through claim().
contract SigmaNFTCollectionTest is Test {
    address constant CREATOR = address(0xC0FFEE);
    address constant TREASURY = address(0x7EA5);
    address constant MINTER = address(0xB0B);
    uint256 constant PRICE = 0.1 ether;
    uint256 constant BPS = 10_000;

    SigmaNFTCollection internal nft;

    function setUp() public {
        nft = new SigmaNFTCollection("Sigma Test", "STST", "https://example.invalid/", CREATOR, TREASURY, 100, PRICE, 0);
        vm.deal(MINTER, 10 ether);
    }

    function test_MintFee_IsOnePercent() public view {
        assertEq(uint256(nft.PLATFORM_MINT_FEE_BPS()), 100, "mint fee is 1% flat on both chains (founder 2026-11-10)");
        assertEq(uint256(nft.BPS_DENOMINATOR()), BPS);
    }

    function test_Mint_SplitsOnePercentToTreasury() public {
        vm.prank(MINTER);
        nft.mint{value: PRICE * 3}(3);

        uint256 due = PRICE * 3;
        uint256 platform = (due * 100) / BPS;
        assertEq(platform, 0.003 ether, "1% of 0.3 ETH");
        assertEq(nft.claimable(TREASURY), platform, "treasury takes 1% of mint proceeds");
        assertEq(nft.claimable(CREATOR), due - platform, "creator takes the remaining 99%");
        assertEq(nft.claimable(TREASURY) + nft.claimable(CREATOR), due, "proceeds fully attributed");
        assertEq(address(nft).balance, due, "contract holds exactly what was paid");
    }

    function test_Claim_PaysOutTheSplit() public {
        vm.prank(MINTER);
        nft.mint{value: PRICE}(1);
        uint256 platform = (PRICE * 100) / BPS;

        uint256 t0 = TREASURY.balance;
        vm.prank(TREASURY);
        nft.claim();
        assertEq(TREASURY.balance - t0, platform, "treasury received 1%");

        uint256 c0 = CREATOR.balance;
        vm.prank(CREATOR);
        nft.claim();
        assertEq(CREATOR.balance - c0, PRICE - platform, "creator received 99%");
        assertEq(address(nft).balance, 0, "nothing stranded");
    }

    // ── Audit #38: one call mints at most MAX_PER_TX ────────────────────────

    function test_MaxPerTx_IsTwenty() public view {
        assertEq(nft.MAX_PER_TX(), 20);
    }

    function test_Mint_AllowsExactlyMaxPerTx() public {
        vm.prank(MINTER);
        nft.mint{value: PRICE * 20}(20);
        assertEq(nft.totalMinted(), 20);
        assertEq(nft.balanceOf(MINTER), 20);
        assertEq(nft.ownerOf(20), MINTER, "ids run 1..20");
        assertEq(nft.claimable(TREASURY) + nft.claimable(CREATOR), PRICE * 20, "proceeds fully attributed");
    }

    function test_Mint_RefusesAboveMaxPerTx_StateUntouched() public {
        vm.prank(MINTER);
        vm.expectRevert(SigmaNFTCollection.ExceedsMaxPerTx.selector);
        nft.mint{value: PRICE * 21}(21);
        assertEq(nft.totalMinted(), 0);
        assertEq(nft.mintedBy(MINTER), 0);
        assertEq(address(nft).balance, 0);
    }

    function test_Mint_HugeQuantityRevertsOnTheCap_NotAnOverflow() public {
        vm.prank(MINTER);
        vm.expectRevert(SigmaNFTCollection.ExceedsMaxPerTx.selector);
        nft.mint{value: 0}(type(uint256).max);
    }

    function test_Mint_MaxPerTxIsPerCall_NotPerWallet() public {
        vm.startPrank(MINTER);
        nft.mint{value: PRICE * 20}(20);
        nft.mint{value: PRICE * 20}(20);
        vm.stopPrank();
        assertEq(nft.balanceOf(MINTER), 40);
    }

    function testFuzz_Mint_QuantityAboveCapAlwaysRefused(uint256 quantity) public {
        quantity = bound(quantity, 21, type(uint256).max);
        vm.prank(MINTER);
        vm.expectRevert(SigmaNFTCollection.ExceedsMaxPerTx.selector);
        nft.mint{value: 0}(quantity);
    }
}
