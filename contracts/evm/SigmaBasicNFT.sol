// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC2981} from "@openzeppelin/contracts/token/common/ERC2981.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title SigmaBasicNFT — a basic mintable ERC-721 for Sigma creators
///
/// ADAPTED, NOT WRITTEN FROM SCRATCH. Two sources, both already in this repo:
///
///  1. `contracts/evm/SigmaNFTCollection.sol` (202 lines, in-tree) supplies the
///     whole mint shape: exact payment rather than "at least", pull-not-push
///     `claim()` so one reverting recipient cannot brick a drop, immutable
///     per-collection config, a per-wallet cap, a one-way `freezeMetadata()`,
///     and the reentrancy guard. All of that is kept verbatim in behaviour.
///  2. OpenZeppelin Contracts 5.0.2 (already a dependency of this repo)
///     supplies `ERC721` and `ERC2981`. Neither was reimplemented.
///
/// WHAT IS NEW HERE is the fee model, and only the fee model: the declared
/// trade royalty, its split, and the `supportsInterface` wiring ERC-2981 needs.
///
/// ─────────────────────────────────────────────────────────────────────────────
/// ⚠️ WHAT THIS CONTRACT CAN AND CANNOT DO ABOUT THE 1%
/// ─────────────────────────────────────────────────────────────────────────────
/// `SIGMA_TRADE_FEE_BPS` is hardcoded, as instructed. But an ERC-721 does not
/// mediate a secondary sale — a trade is `transferFrom` between two parties and
/// the payment happens somewhere this contract never sees. So the fee is
/// DECLARED here, not enforced here. OpenZeppelin says so in ERC2981's own
/// docblock:
///
///   "ERC-2981 only specifies a way to signal royalty information and does not
///    enforce its payment. Marketplaces are expected to voluntarily pay
///    royalties together with sales, but note that this standard is not yet
///    widely supported."
///
/// Enforcement needs a venue that holds the money for the length of the trade.
/// Sigma has none on EVM today: there is no marketplace contract in
/// `contracts/evm/`, and `GAP_NFT_SETTLEMENT` records that there is no path
/// moving an NFT from a seller to a buyer for money. Until that venue exists,
/// a sale routed anywhere else pays Sigma and the creator whatever the other
/// venue chooses to honour. This is the same limit `SELL_RATE_LIMITER_SPEC.md`
/// §20.4 records for the 404, and D18's close states it as a cost rather than
/// a defect: enforceable on the legs Sigma owns, marketplace policy elsewhere.
///
/// ─────────────────────────────────────────────────────────────────────────────
/// §10.5 — THE INVARIANT THIS CONTRACT MUST NOT BREAK
/// ─────────────────────────────────────────────────────────────────────────────
/// "Any fee-waiver or fee-derivation logic that divides by a COMPILED creator
///  leg will miscalculate. It must read the RESOLVED leg for the launch it is
///  pricing."
///
/// `splitRoyalty` therefore divides by `SIGMA_TRADE_FEE_BPS + royaltyBps` —
/// read from storage at the moment of the split — and never by a constant
/// total. A collection with `royaltyBps = 0` and one with `royaltyBps = 500`
/// have totals of 100 and 600 bps, so any hardcoded denominator is wrong for
/// every collection but one. Sigma's leg is computed and the creator takes the
/// REMAINDER, so integer division strands nothing.
contract SigmaBasicNFT is ERC721, ERC2981 {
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
    error RoyaltyTooHigh(uint16 royaltyBps);
    error NothingToSplit();

    // ── Fees ────────────────────────────────────────────────────────────────

    /// @notice Sigma's transactional layer, in bps, hardcoded and not a
    ///         parameter. The whole 1% is Sigma's on these basic contracts:
    ///         there is no liquidity to provide and so no LP leg, and the
    ///         creator is paid through `royaltyBps` rather than out of this.
    ///         Same figure on both chains this is deployed to.
    ///
    ///         ⚠️ 100, NOT the 404's 130. This is a deliberate NFT-side
    ///         exception, decided 2026-10-10: a basic collection's creator has
    ///         their own flywheel, so there is nothing to share. **The 404 is
    ///         unchanged** — it keeps 1.3% on every leg, both sides, as D41
    ///         closed it. Anything reading a fee across both products must read
    ///         it per product and never assume one figure.
    uint16 public constant SIGMA_TRADE_FEE_BPS = 100; // 1.00%

    /// @notice The ceiling on a creator's choice, in bps. The creator picks
    ///         0–500 in the creation flow; it stacks ON TOP of the 1%.
    uint16 public constant MAX_ROYALTY_BPS = 500; // 5.00%

    /// @notice Platform share of MINT proceeds, in bps — the same figure as
    ///         `SigmaNFTCollection.PLATFORM_MINT_FEE_BPS`.
    ///         1% flat on both chains (founder, 2026-11-10), matching the
    ///         Solana mint leg's SIGMA_NFT_MINT_FEE_BPS. It was 500 (5%) until
    ///         then, preserved from the in-tree value because the 2026-10-10
    ///         decision spoke only to the trade layer. The 0–5% MAX_ROYALTY_BPS
    ///         above is the creator's resale royalty, not Sigma's fee.
    uint16 public constant PLATFORM_MINT_FEE_BPS = 100; // 1.00%

    uint16 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Most items one `mint` call may issue. Each item is a
    ///         `_safeMint` (a storage write and, to a contract, an external
    ///         callback), so an unbounded `quantity` is a loop whose gas grows
    ///         with caller input. 20 bounds the worst case well inside a
    ///         block; buyers wanting more send several transactions.
    uint256 public constant MAX_PER_TX = 20;

    /// @notice The creator's chosen royalty, fixed at creation. Immutable so a
    ///         creator cannot be re-priced after launch and a buyer cannot be
    ///         surprised after purchase.
    uint16 public immutable royaltyBps;

    // ── Collection ──────────────────────────────────────────────────────────

    address public immutable creator;
    address public immutable treasury;
    uint256 public immutable maxSupply;
    uint256 public immutable mintPriceWei;
    /// @notice 0 means no limit.
    uint256 public immutable maxPerWallet;

    uint256 public totalMinted;
    string private _baseTokenURI;
    bool public metadataFrozen;
    bool public mintingOpen;

    mapping(address => uint256) public mintedBy;
    mapping(address => uint256) public claimable;

    /// @notice Royalty received but not yet attributed to the two legs. Held
    ///         rather than split on receipt, because `receive()` must stay
    ///         cheap enough that a marketplace paying royalties cannot be
    ///         griefed by this contract's gas.
    uint256 public unsplitRoyalty;

    uint256 private _lock = 1;

    event Minted(address indexed to, uint256 indexed tokenId, uint256 pricePaid);
    event MintingToggled(bool open);
    event MetadataUpdated(string baseURI);
    event MetadataFrozenForever();
    event Claimed(address indexed who, uint256 amount);
    event RoyaltyReceived(address indexed from, uint256 amount);
    event RoyaltySplit(uint256 toSigma, uint256 toCreator, uint16 royaltyBpsAtSplit);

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
        uint256 maxPerWallet_,
        uint16 royaltyBps_
    ) ERC721(name_, symbol_) {
        if (creator_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (maxSupply_ == 0) revert SoldOut();
        if (royaltyBps_ > MAX_ROYALTY_BPS) revert RoyaltyTooHigh(royaltyBps_);

        creator = creator_;
        treasury = treasury_;
        maxSupply = maxSupply_;
        mintPriceWei = mintPriceWei_;
        maxPerWallet = maxPerWallet_;
        royaltyBps = royaltyBps_;
        _baseTokenURI = baseURI_;
        mintingOpen = true;

        // One receiver, because ERC-2981 has exactly one. This contract is it,
        // and it splits on claim — which reuses the pull-payment machinery
        // already here rather than adding a splitter contract to trust.
        _setDefaultRoyalty(address(this), uint96(SIGMA_TRADE_FEE_BPS) + uint96(royaltyBps_));
    }

    // ── Mint ────────────────────────────────────────────────────────────────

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
        // Exact payment, not "at least" — accepting an overpayment and keeping
        // it is a silent overcharge, and refunding costs a second transfer on
        // every mint. Carried over from SigmaNFTCollection unchanged.
        uint256 due = mintPriceWei * quantity;
        if (msg.value != due) revert WrongPayment();

        mintedBy[msg.sender] += quantity;

        uint256 platformCut = (due * PLATFORM_MINT_FEE_BPS) / BPS_DENOMINATOR;
        claimable[treasury] += platformCut;
        claimable[creator] += due - platformCut; // remainder, strands nothing

        for (uint256 i = 0; i < quantity; i++) {
            uint256 tokenId = ++totalMinted;
            _safeMint(msg.sender, tokenId);
            emit Minted(msg.sender, tokenId, mintPriceWei);
        }
    }

    // ── Royalties ───────────────────────────────────────────────────────────

    /// @notice Royalty payments land here. Deliberately does no arithmetic: a
    ///         marketplace paying out must not be able to fail on this
    ///         contract's gas, so attribution is deferred to `splitRoyalty`.
    receive() external payable {
        unsplitRoyalty += msg.value;
        emit RoyaltyReceived(msg.sender, msg.value);
    }

    /// @notice Attribute received royalty to the two legs. Permissionless —
    ///         anyone may call it, nobody can steer it, and it moves no money
    ///         out of the contract. Payout is still `claim()`.
    ///
    /// §10.5: the denominator is read from storage, never compiled. See the
    /// contract docblock for why a constant total is wrong for every collection
    /// but one.
    function splitRoyalty() external nonReentrant {
        uint256 amount = unsplitRoyalty;
        if (amount == 0) revert NothingToSplit();
        unsplitRoyalty = 0;

        uint256 total = uint256(SIGMA_TRADE_FEE_BPS) + uint256(royaltyBps);
        uint256 toSigma = (amount * SIGMA_TRADE_FEE_BPS) / total;
        uint256 toCreator = amount - toSigma; // remainder, strands nothing

        claimable[treasury] += toSigma;
        if (toCreator != 0) claimable[creator] += toCreator;

        emit RoyaltySplit(toSigma, toCreator, royaltyBps);
    }

    /// @notice The total declared on a sale, in bps — Sigma's 1% plus the
    ///         creator's choice. Exposed so a consumer never has to assume a
    ///         split, which is the §10.5 failure.
    function totalRoyaltyBps() external view returns (uint16) {
        return SIGMA_TRADE_FEE_BPS + royaltyBps;
    }

    // ── Proceeds ────────────────────────────────────────────────────────────

    /// @notice Withdraw proceeds. Pull, not push — a push on every mint lets
    ///         one reverting recipient brick the drop. Carried over unchanged.
    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Claimed(msg.sender, amount);
    }

    // ── Creator controls ────────────────────────────────────────────────────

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

    // ── Views ───────────────────────────────────────────────────────────────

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

    /// @dev Both parents declare it; ERC-2981's id is what a marketplace reads
    ///      to discover the royalty at all.
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC2981)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
