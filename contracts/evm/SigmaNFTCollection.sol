// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title SigmaNFTCollection
/// @notice A creator drop on an EVM chain (Robinhood Chain, id 4663). The EVM
///         counterpart of the Solana cNFT path — with the deliberate difference
///         that compression does NOT exist here.
///
/// ============================================================================
/// WHY THERE IS NO "COMPRESSED" FLAG
/// ============================================================================
/// A compressed NFT is state compression plus a Bubblegum merkle tree — a
/// Solana primitive. On an EVM chain the standard is ERC-721 and there is
/// nothing to compress. The app already enforces this at three layers (the
/// create modal hides the control off-Solana, POST /api/collections 400s
/// COMPRESSION_UNSUPPORTED, and a CHECK constraint backs it in Postgres), so
/// this contract deliberately exposes no compression surface at all: a fourth
/// place to get it wrong would be a liability, not a safeguard.
///
/// ============================================================================
/// METADATA
/// ============================================================================
/// `tokenURI` is `baseURI + tokenId`, the ERC-721 convention, and it must resolve
/// to METADATA JSON — not to an image.
///
/// ⚠️ TWO MAPPINGS THE DEPLOYER MUST GET RIGHT, because neither fails loudly:
///   1. TOKEN IDS ARE 1-BASED; the generated set is 0-BASED. `mint` issues ids
///      from 1 (`++totalMinted`), while the trait engine indexes items from 0
///      (a unique (collectionId, index) pair, rendered to
///      `collections/<id>/items/<index>.png`). The metadata endpoint therefore
///      serves token id N from generated item N-1. Off by one here silently
///      shifts every item's art by one.
///   2. THE BASE URI MUST POINT AT JSON, NOT AT THE PNG DIRECTORY. The image
///      path is what the render worker writes; the metadata document that
///      REFERENCES it is what tokenURI must return, and it is what
///      src/lib/mint/adapter.ts getMetadata parses for name/image/attributes.
///
/// With those two right, the Robinhood path consumes the SAME generation,
/// weighting, preview and pagination pipeline as Solana — the only
/// chain-specific part is which contract the ordinals are minted against.
///
/// `baseURI` is mutable ONLY while the collection is unrevealed, and the
/// transition is one-way. A permanently mutable baseURI means a creator can
/// repoint art after the sale, which is the standard rug in this asset class;
/// an immutable one makes a blind-mint reveal impossible. `freezeMetadata()`
/// resolves both: mutable until the creator says otherwise, provably frozen
/// after.
contract SigmaNFTCollection is ERC721 {
    using Strings for uint256;

    error NotCreator();
    error SoldOut();
    error WrongPayment();
    error MintingClosed();
    error MetadataFrozen();
    error ZeroAddress();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();
    error ExceedsWalletLimit();
    error ExceedsMaxPerTx();

    /// @notice Platform share of mint proceeds, in bps. The remainder is the
    ///         creator's. Immutable per collection so a creator cannot be
    ///         re-priced after launch, and visible on chain rather than implied
    ///         by an off-chain agreement.
    ///         1% flat on both chains (founder, 2026-11-10); it was 500 (5%)
    ///         until then. The 0–5% figure elsewhere is the CREATOR's resale
    ///         royalty, which is separate and not Sigma's fee. Collections
    ///         already deployed keep the constant they were compiled with.
    uint16 public constant PLATFORM_MINT_FEE_BPS = 100; // 1.00%
    uint16 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Most items one `mint` call may issue. Each item is a
    ///         `_safeMint` (a storage write and, to a contract, an external
    ///         callback), so an unbounded `quantity` is a loop whose gas grows
    ///         with caller input. 20 bounds the worst case well inside a
    ///         block; buyers wanting more send several transactions.
    uint256 public constant MAX_PER_TX = 20;

    address public immutable creator;
    address public immutable treasury;
    uint256 public immutable maxSupply;
    /// @notice Price per item, in wei. The UI NEVER shows this — it is set from
    ///         a USD figure at deploy time and every surface renders the USD.
    ///         See scripts/evm/deploy-nft-collection.ts.
    uint256 public immutable mintPriceWei;
    /// @notice 0 means no limit. A per-wallet cap is the cheapest real defence a
    ///         drop has against one address taking the whole supply.
    uint256 public immutable maxPerWallet;

    uint256 public totalMinted;
    string private _baseTokenURI;
    bool public metadataFrozen;
    bool public mintingOpen;

    mapping(address => uint256) public mintedBy;
    mapping(address => uint256) public claimable;

    uint256 private _lock = 1;

    event Minted(address indexed to, uint256 indexed tokenId, uint256 pricePaid);
    event MintingToggled(bool open);
    event MetadataUpdated(string baseURI);
    event MetadataFrozenForever();
    event Claimed(address indexed who, uint256 amount);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyCreator() {
        if (msg.sender != creator) revert NotCreator();
        _;
    }

    constructor(
        string memory name_,
        string memory symbol_,
        string memory baseURI_,
        address creator_,
        address treasury_,
        uint256 maxSupply_,
        uint256 mintPriceWei_,
        uint256 maxPerWallet_
    ) ERC721(name_, symbol_) {
        if (creator_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (maxSupply_ == 0) revert SoldOut();
        creator = creator_;
        treasury = treasury_;
        maxSupply = maxSupply_;
        mintPriceWei = mintPriceWei_;
        maxPerWallet = maxPerWallet_;
        _baseTokenURI = baseURI_;
        mintingOpen = true;
    }

    /// @notice Mint `quantity` items to the caller. Token ids are sequential
    ///         from 1 and match the generated set's ordinals.
    function mint(uint256 quantity) external payable nonReentrant {
        if (!mintingOpen) revert MintingClosed();
        if (quantity == 0) revert WrongPayment();
        if (quantity > MAX_PER_TX) revert ExceedsMaxPerTx();
        if (totalMinted + quantity > maxSupply) revert SoldOut();
        if (maxPerWallet != 0 && mintedBy[msg.sender] + quantity > maxPerWallet) {
            revert ExceedsWalletLimit();
        }
        // Exact payment, not "at least". Accepting an overpayment and keeping it
        // is a silent overcharge; refunding it costs a second transfer on every
        // mint. The quote the UI shows comes from `mintPriceWei` on this
        // contract, so an exact match is always achievable.
        uint256 due = mintPriceWei * quantity;
        if (msg.value != due) revert WrongPayment();

        mintedBy[msg.sender] += quantity;

        uint256 platformCut = (due * PLATFORM_MINT_FEE_BPS) / BPS_DENOMINATOR;
        // Creator takes the remainder so integer division strands nothing.
        claimable[treasury] += platformCut;
        claimable[creator] += due - platformCut;

        for (uint256 i = 0; i < quantity; i++) {
            uint256 tokenId = ++totalMinted;
            _safeMint(msg.sender, tokenId);
            emit Minted(msg.sender, tokenId, mintPriceWei);
        }
    }

    /// @notice Withdraw proceeds. Pull, not push — a push on every mint lets one
    ///         reverting recipient brick the drop.
    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Claimed(msg.sender, amount);
    }

    function setMintingOpen(bool open) external onlyCreator {
        mintingOpen = open;
        emit MintingToggled(open);
    }

    function setBaseURI(string calldata baseURI_) external onlyCreator {
        if (metadataFrozen) revert MetadataFrozen();
        _baseTokenURI = baseURI_;
        emit MetadataUpdated(baseURI_);
    }

    /// @notice One-way. After this the art cannot be repointed by anyone.
    function freezeMetadata() external onlyCreator {
        metadataFrozen = true;
        emit MetadataFrozenForever();
    }

    function baseURI() external view returns (string memory) {
        return _baseTokenURI;
    }

    function _baseURI() internal view override returns (string memory) {
        return _baseTokenURI;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(_baseTokenURI, tokenId.toString());
    }
}
