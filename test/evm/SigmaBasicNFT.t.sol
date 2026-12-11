// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC2981} from "@openzeppelin/contracts/interfaces/IERC2981.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {SigmaBasicNFT} from "../../contracts/evm/SigmaBasicNFT.sol";

/// A recipient whose receive path reverts. Used to prove `claim()` is pull, not
/// push: this address can brick only its OWN claim, never the drop or anyone
/// else's ledger.
contract RevertingReceiver {
    receive() external payable {
        revert("no");
    }

    function pull(SigmaBasicNFT nft) external {
        nft.claim();
    }
}

/// Pins every number in SigmaBasicNFT that was unpinned when it was written.
/// `SELL_RATE_LIMITER_SPEC.md` makes the point about the contract this one was
/// adapted from: SigmaNFTCollection "has no test file at all — so every number
/// in it is unpinned". This file is what stops SigmaBasicNFT inheriting that.
///
/// Three things it pins that nothing else does:
///   1. The §10.5 denominator. `splitRoyalty` must divide by the RESOLVED
///      `SIGMA_TRADE_FEE_BPS + royaltyBps`, so a 0-bps and a 500-bps
///      collection split the same payment differently. A compiled denominator
///      passes one of the two fixtures and fails the other.
///   2. Pull, not push. One reverting recipient cannot block anyone else's
///      claim, nor the drop.
///   3. The three fee constants, as literals, so a drift shows up as a diff
///      here and not in a deployment.
contract SigmaBasicNFTTest is Test {
    uint256 internal constant BPS = 10_000;
    address internal constant TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant MINTER = address(0xA1);
    address internal constant MARKET = address(0xB2);
    address internal constant STRANGER = address(0xC3);

    uint256 internal constant PRICE = 0.05 ether;
    uint256 internal constant SUPPLY = 100;
    uint256 internal constant PER_WALLET = 5;

    SigmaBasicNFT internal zero; // royaltyBps = 0   -> total 100
    SigmaBasicNFT internal cap; // royaltyBps = 500 -> total 600

    function setUp() public {
        zero = _deploy(0);
        cap = _deploy(500);
        vm.deal(MINTER, 100 ether);
        vm.deal(MARKET, 100 ether);
        vm.deal(STRANGER, 1 ether);
    }

    function _deploy(uint16 royaltyBps) internal returns (SigmaBasicNFT) {
        return new SigmaBasicNFT(
            "Sigma Basic",
            "SBNFT",
            "ipfs://base/",
            CREATOR,
            TREASURY,
            SUPPLY,
            PRICE,
            PER_WALLET,
            royaltyBps
        );
    }

    // ── The constants, as literals ──────────────────────────────────────────

    function test_Constants_ArePinned() public view {
        assertEq(uint256(zero.SIGMA_TRADE_FEE_BPS()), 100, "NFT-side trade fee is 1%, not the 404's 130");
        assertEq(uint256(zero.MAX_ROYALTY_BPS()), 500, "creator ceiling is 5%");
        assertEq(uint256(zero.PLATFORM_MINT_FEE_BPS()), 100, "mint fee is 1% flat on both chains (founder 2026-11-10)");
        assertEq(uint256(zero.BPS_DENOMINATOR()), 10_000);
    }

    function test_Constructor_PinsRoyaltyAndImmutables() public view {
        assertEq(uint256(zero.royaltyBps()), 0);
        assertEq(uint256(cap.royaltyBps()), 500);
        assertEq(cap.creator(), CREATOR);
        assertEq(cap.treasury(), TREASURY);
        assertEq(cap.maxSupply(), SUPPLY);
        assertEq(cap.mintPriceWei(), PRICE);
        assertEq(cap.maxPerWallet(), PER_WALLET);
        assertTrue(cap.mintingOpen(), "minting opens at deploy");
    }

    function test_Constructor_RefusesRoyaltyAboveCap() public {
        vm.expectRevert(abi.encodeWithSelector(SigmaBasicNFT.RoyaltyTooHigh.selector, uint16(501)));
        _deploy(501);
    }

    function test_Constructor_RefusesZeroAddresses() public {
        vm.expectRevert(SigmaBasicNFT.ZeroAddress.selector);
        new SigmaBasicNFT("x", "x", "", address(0), TREASURY, SUPPLY, PRICE, 0, 0);
        vm.expectRevert(SigmaBasicNFT.ZeroAddress.selector);
        new SigmaBasicNFT("x", "x", "", CREATOR, address(0), SUPPLY, PRICE, 0, 0);
    }

    function test_Constructor_RefusesZeroSupply() public {
        vm.expectRevert(SigmaBasicNFT.SoldOut.selector);
        new SigmaBasicNFT("x", "x", "", CREATOR, TREASURY, 0, PRICE, 0, 0);
    }

    // ── ERC-2981: declared, one receiver, the sum of the two legs ───────────

    function test_SupportsInterface_ERC2981AndERC721() public view {
        assertTrue(zero.supportsInterface(type(IERC2981).interfaceId), "a marketplace must be able to discover the royalty");
        assertTrue(zero.supportsInterface(type(IERC721).interfaceId));
    }

    function test_RoyaltyInfo_ReceiverIsTheContract_AmountIsSigmaPlusCreator() public view {
        uint256 sale = 1 ether;

        (address r0, uint256 a0) = zero.royaltyInfo(1, sale);
        assertEq(r0, address(zero), "ERC-2981 has one receiver; the contract is it");
        assertEq(a0, sale * 100 / BPS, "0 bps royalty -> 1.00% total");

        (address r5, uint256 a5) = cap.royaltyInfo(1, sale);
        assertEq(r5, address(cap));
        assertEq(a5, sale * 600 / BPS, "500 bps royalty -> 6.00% total");

        assertEq(uint256(zero.totalRoyaltyBps()), 100);
        assertEq(uint256(cap.totalRoyaltyBps()), 600);
    }

    // ── Mint: exact payment, caps, and the mint-fee split ───────────────────

    function test_Mint_ExactPaymentSplitsMintFee() public {
        vm.prank(MINTER);
        zero.mint{value: PRICE * 2}(2);

        assertEq(zero.totalMinted(), 2);
        assertEq(zero.ownerOf(1), MINTER);
        assertEq(zero.ownerOf(2), MINTER);
        assertEq(zero.mintedBy(MINTER), 2);

        uint256 due = PRICE * 2;
        uint256 platform = due * 100 / BPS;
        assertEq(zero.claimable(TREASURY), platform, "treasury takes PLATFORM_MINT_FEE_BPS of mint proceeds");
        assertEq(zero.claimable(CREATOR), due - platform, "creator takes the remainder, nothing stranded");
        assertEq(zero.claimable(TREASURY) + zero.claimable(CREATOR), due, "mint proceeds fully attributed");
    }

    function test_Mint_RefusesOverAndUnderPayment() public {
        vm.startPrank(MINTER);
        vm.expectRevert(SigmaBasicNFT.WrongPayment.selector);
        zero.mint{value: PRICE + 1}(1);
        vm.expectRevert(SigmaBasicNFT.WrongPayment.selector);
        zero.mint{value: PRICE - 1}(1);
        vm.expectRevert(SigmaBasicNFT.WrongPayment.selector);
        zero.mint{value: 0}(0);
        vm.stopPrank();
    }

    function test_Mint_RefusesPastWalletCap() public {
        vm.startPrank(MINTER);
        zero.mint{value: PRICE * PER_WALLET}(PER_WALLET);
        vm.expectRevert(SigmaBasicNFT.ExceedsWalletLimit.selector);
        zero.mint{value: PRICE}(1);
        vm.stopPrank();
    }

    function test_Mint_RefusesPastSupply() public {
        SigmaBasicNFT tiny = new SigmaBasicNFT("t", "t", "", CREATOR, TREASURY, 3, PRICE, 0, 0);
        vm.startPrank(MINTER);
        tiny.mint{value: PRICE * 3}(3);
        vm.expectRevert(SigmaBasicNFT.SoldOut.selector);
        tiny.mint{value: PRICE}(1);
        vm.stopPrank();
    }

    // ── Audit #38: one call mints at most MAX_PER_TX ────────────────────────

    function test_MaxPerTx_IsTwenty() public view {
        assertEq(zero.MAX_PER_TX(), 20);
    }

    function test_Mint_AllowsExactlyMaxPerTx() public {
        SigmaBasicNFT open = new SigmaBasicNFT("o", "o", "", CREATOR, TREASURY, SUPPLY, PRICE, 0, 0);
        vm.prank(MINTER);
        open.mint{value: PRICE * 20}(20);
        assertEq(open.totalMinted(), 20);
        assertEq(open.balanceOf(MINTER), 20);
        assertEq(open.claimable(TREASURY) + open.claimable(CREATOR), PRICE * 20, "proceeds fully attributed");
    }

    function test_Mint_RefusesAboveMaxPerTx_StateUntouched() public {
        SigmaBasicNFT open = new SigmaBasicNFT("o", "o", "", CREATOR, TREASURY, SUPPLY, PRICE, 0, 0);
        vm.prank(MINTER);
        vm.expectRevert(SigmaBasicNFT.ExceedsMaxPerTx.selector);
        open.mint{value: PRICE * 21}(21);
        assertEq(open.totalMinted(), 0);
        assertEq(address(open).balance, 0);
    }

    function test_Mint_HugeQuantityRevertsOnTheCap_NotAnOverflow() public {
        // Without the cap, totalMinted + quantity overflows (a Panic) before
        // any named error; the cap answers first, by name.
        vm.prank(MINTER);
        vm.expectRevert(SigmaBasicNFT.ExceedsMaxPerTx.selector);
        zero.mint{value: 0}(type(uint256).max);
    }

    function test_Mint_MaxPerTxIsPerCall_NotPerWallet() public {
        SigmaBasicNFT open = new SigmaBasicNFT("o", "o", "", CREATOR, TREASURY, SUPPLY, PRICE, 0, 0);
        vm.startPrank(MINTER);
        open.mint{value: PRICE * 20}(20);
        open.mint{value: PRICE * 20}(20);
        vm.stopPrank();
        assertEq(open.balanceOf(MINTER), 40, "a buyer wanting more sends more transactions");
    }

    function test_Mint_RefusesWhenClosed() public {
        vm.prank(CREATOR);
        zero.setMintingOpen(false);
        vm.prank(MINTER);
        vm.expectRevert(SigmaBasicNFT.MintingClosed.selector);
        zero.mint{value: PRICE}(1);
    }

    // ── §10.5: the denominator is RESOLVED, never compiled ──────────────────

    function test_SplitRoyalty_ZeroRoyalty_AllToSigma() public {
        uint256 paid = 1 ether;
        vm.prank(MARKET);
        (bool ok,) = address(zero).call{value: paid}("");
        assertTrue(ok);
        assertEq(zero.unsplitRoyalty(), paid, "receive() only accumulates");

        zero.splitRoyalty();

        assertEq(zero.unsplitRoyalty(), 0);
        assertEq(zero.claimable(TREASURY), paid, "royaltyBps 0: total is 100, Sigma's leg is 100/100");
        assertEq(zero.claimable(CREATOR), 0, "creator chose 0 and gets 0");
    }

    function test_SplitRoyalty_CapRoyalty_SigmaIsOneSixth() public {
        uint256 paid = 6 ether; // divisible so the exact figure is checkable
        vm.prank(MARKET);
        (bool ok,) = address(cap).call{value: paid}("");
        assertTrue(ok);

        cap.splitRoyalty();

        // total = 100 + 500 = 600. Sigma's leg = paid * 100 / 600 = paid / 6.
        assertEq(cap.claimable(TREASURY), 1 ether, "royaltyBps 500: Sigma's leg is 100/600 of the payment");
        assertEq(cap.claimable(CREATOR), 5 ether, "creator takes the remainder, 500/600");
        assertEq(cap.claimable(TREASURY) + cap.claimable(CREATOR), paid, "conserved");
    }

    /// The falsification row. A binding that divided by a COMPILED total would
    /// agree with one of the two fixtures above and disagree with the other —
    /// both cannot pass unless the denominator is read per collection.
    function test_SplitRoyalty_SameWeiSplitsDifferently_ByResolvedRoyalty() public {
        uint256 paid = 6 ether;
        vm.startPrank(MARKET);
        (bool a,) = address(zero).call{value: paid}("");
        (bool b,) = address(cap).call{value: paid}("");
        vm.stopPrank();
        assertTrue(a && b);

        zero.splitRoyalty();
        cap.splitRoyalty();

        assertEq(zero.claimable(TREASURY), 6 ether, "same wei: at 0 bps Sigma takes all of it");
        assertEq(cap.claimable(TREASURY), 1 ether, "same wei: at 500 bps Sigma takes a sixth");
        assertTrue(zero.claimable(TREASURY) != cap.claimable(TREASURY), "a compiled denominator cannot produce both");
    }

    function test_SplitRoyalty_RemainderGoesToCreator_NothingStranded() public {
        // 7 wei at total 600: Sigma = 7*100/600 = 1 (floor), creator = 6.
        vm.prank(MARKET);
        (bool ok,) = address(cap).call{value: 7}("");
        assertTrue(ok);
        cap.splitRoyalty();
        assertEq(cap.claimable(TREASURY), 1);
        assertEq(cap.claimable(CREATOR), 6);
        assertEq(cap.claimable(TREASURY) + cap.claimable(CREATOR), 7, "integer division strands nothing");
    }

    function test_SplitRoyalty_RefusesWhenNothingArrived() public {
        vm.expectRevert(SigmaBasicNFT.NothingToSplit.selector);
        zero.splitRoyalty();
    }

    function test_SplitRoyalty_IsPermissionless_AndIdempotentAfter() public {
        vm.prank(MARKET);
        (bool ok,) = address(cap).call{value: 6 ether}("");
        assertTrue(ok);

        vm.prank(STRANGER);
        cap.splitRoyalty(); // anyone may crank it

        vm.expectRevert(SigmaBasicNFT.NothingToSplit.selector);
        cap.splitRoyalty(); // and a second crank finds nothing
    }

    // ── Claim: pull, not push ───────────────────────────────────────────────

    function test_Claim_PaysExactlyTheLedger_AndZeroesIt() public {
        vm.prank(MINTER);
        zero.mint{value: PRICE}(1);
        uint256 owed = zero.claimable(CREATOR);
        assertGt(owed, 0);

        uint256 before = CREATOR.balance;
        vm.prank(CREATOR);
        zero.claim();
        assertEq(CREATOR.balance - before, owed);
        assertEq(zero.claimable(CREATOR), 0);

        vm.prank(CREATOR);
        vm.expectRevert(SigmaBasicNFT.NothingToClaim.selector);
        zero.claim();
    }

    function test_Claim_StrangerHasNothing() public {
        vm.prank(STRANGER);
        vm.expectRevert(SigmaBasicNFT.NothingToClaim.selector);
        zero.claim();
    }

    /// The reason the model is pull: a recipient whose receive reverts blocks
    /// only itself. The treasury's claim is unaffected.
    function test_Claim_RevertingRecipientBricksOnlyItself() public {
        RevertingReceiver bad = new RevertingReceiver();
        SigmaBasicNFT nft = new SigmaBasicNFT("r", "r", "", address(bad), TREASURY, SUPPLY, PRICE, 0, 0);

        vm.prank(MINTER);
        nft.mint{value: PRICE}(1);
        assertGt(nft.claimable(address(bad)), 0, "the reverting creator is owed");

        vm.expectRevert(SigmaBasicNFT.TransferFailed.selector);
        bad.pull(nft);
        assertGt(nft.claimable(address(bad)), 0, "its ledger survives the failed pull");

        uint256 owedTreasury = nft.claimable(TREASURY);
        uint256 before = TREASURY.balance;
        vm.prank(TREASURY);
        nft.claim();
        assertEq(TREASURY.balance - before, owedTreasury, "the other party is unaffected");
    }

    // ── Creator controls ────────────────────────────────────────────────────

    function test_OnlyCreator_GatesTheSetters() public {
        vm.startPrank(STRANGER);
        vm.expectRevert(SigmaBasicNFT.NotCreator.selector);
        zero.setMintingOpen(false);
        vm.expectRevert(SigmaBasicNFT.NotCreator.selector);
        zero.setBaseURI("x");
        vm.expectRevert(SigmaBasicNFT.NotCreator.selector);
        zero.freezeMetadata();
        vm.stopPrank();
    }

    function test_FreezeMetadata_IsOneWay() public {
        vm.startPrank(CREATOR);
        zero.setBaseURI("ipfs://v2/");
        assertEq(zero.baseURI(), "ipfs://v2/");
        zero.freezeMetadata();
        assertTrue(zero.metadataFrozen());
        vm.expectRevert(SigmaBasicNFT.MetadataFrozen.selector);
        zero.setBaseURI("ipfs://v3/");
        vm.stopPrank();
    }

    function test_TokenURI_IsBasePlusId() public {
        vm.prank(MINTER);
        zero.mint{value: PRICE}(1);
        assertEq(zero.tokenURI(1), "ipfs://base/1");
    }
}
