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
}
