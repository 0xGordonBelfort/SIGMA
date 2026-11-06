// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaMarket} from "./SigmaMarket.sol";
import {SigmaMarketDeployer} from "./SigmaMarketDeployer.sol";
import {SigmaFeeSplit} from "./SigmaFeeSplit.sol";
import {SigmaCurveMath} from "./SigmaCurveMath.sol";
import {SigmaLaunchTokenFactory} from "./SigmaLaunchTokenFactory.sol";
import {SigmaQuoteTransfer} from "./SigmaQuoteTransfer.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title SigmaLaunchFactory
/// @notice The Robinhood launchpad's entry point since the per-token split:
///         creates a SigmaMarket per token (through SigmaMarketDeployer,
///         CREATE2), registers it, and — for the launch-and-buy entries —
///         makes the creator's opening buy in the same transaction.
///
/// ── THE SAME ENTRY POINTS AS THE SHARED CURVE ──
/// `createLaunchSplit`, `launchAndBuySplit`, `createBagworkLaunch` and
/// `launchAndBuyBagwork` take the shared SigmaBondingCurve's arguments in its
/// order, and the constructor its eight. The creator is ALWAYS msg.sender —
/// there is no creator argument, so nobody can launch as someone else.
/// Trading moves to the market: `marketOf(token)`, or the MarketDeployed event.
///
/// ── WHAT THE AUTHORITY CAN AND CANNOT DO ──
/// It configures FUTURE launches only: treasury and graduation fee
/// (timelocked), the Gold factory (once), the Bagwork factory (first write
/// immediate, re-points timelocked), and the global pause (immediate; it stops
/// creates and buys, never sells, claims, graduation or migration). Every
/// market snapshots its curve, fee and sibling factories at deploy; nothing
/// here can change a live market's split, fees, curve or token. The live
/// reads a market makes are `paused`, `treasury` and `authority` (the normal
/// migrate) — no more.
///
/// ── ERC-20 QUOTES (the approved-quote registry) ──
/// Native ETH is the default quote and is not a registry row. An ERC-20 quote
/// trades only once the authority has approved it through the TIMELOCK
/// (`setQuote`), which reads its decimals on chain (6..18) and pins its
/// economics: graduation always equals initVirtualQuote × 85/30 (founder
/// 2026-11-06), so a row whose threshold disagrees is refused. `disableQuote`
/// is immediate and blocks NEW launches only — every live market snapshotted
/// its quote, decimals, opening reserve and minimum buy into its bytecode and
/// keeps trading, graduating and claiming. The registry ships EMPTY: no row
/// may be added until the quote-generic SigmaPool and SigmaBigRed are deployed
/// beside this factory, since Big Red must work on stock-paired pools
/// (CLAUDE.md). An ERC-20 market is a plain token (Gold and Bagwork are
/// ETH-only: market QuoteUnsupported) and may attach Big Red.
///
/// Gas policy is not in this contract and must not be: who pays a launch's
/// deploy gas is an off-chain, margin-driven decision.
contract SigmaLaunchFactory {
    error Paused();
    error NotAuthority();
    error ZeroAddress();
    error FeeTooHigh();
    error MathError();
    error FeeSplitMismatch();
    error AlreadySet();
    error Expired();
    error Reentrancy();
    error NotTimelock();
    error TimelockOpNotAllowed();
    error TimelockNotQueued();
    error TimelockNotReady();
    error TimelockExpired();
    error NotPendingAuthority();
    /// @notice The quote is not (or no longer) approved for new launches.
    error QuoteNotApproved();
    /// @notice setQuote: no code, decimals out of 6..18 or not as expected,
    ///         a zero minimum buy, or an opening reserve under one whole unit.
    error QuoteInvalid();
    /// @notice setQuote: graduationQuote × 30 != initVirtualQuote × 85. The
    ///         sellout raise IS ivq × 85/30; any other threshold is a lie.
    error EconomicsMismatch();

    // ── The shared constants, from the libraries (one source) ──
    uint16 public constant BPS_DENOMINATOR = SigmaFeeSplit.BPS_DENOMINATOR;
    uint16 public constant TRADE_FEE_BPS = SigmaFeeSplit.TRADE_FEE_BPS;
    uint16 public constant CREATOR_FEE_BPS = SigmaFeeSplit.CREATOR_FEE_BPS;
    uint16 public constant LP_FEE_BPS = SigmaFeeSplit.LP_FEE_BPS;
    uint16 public constant TREASURY_FEE_BPS = SigmaFeeSplit.TREASURY_FEE_BPS;
    uint8 public constant NO_GOLD_HOUR = SigmaFeeSplit.NO_GOLD_HOUR;
    uint256 public constant TOTAL_SUPPLY = SigmaCurveMath.TOTAL_SUPPLY;
    uint256 public constant INIT_VIRTUAL_TOKEN = SigmaCurveMath.INIT_VIRTUAL_TOKEN;
    uint256 public constant CURVE_TOKENS = SigmaCurveMath.CURVE_TOKENS;
    uint256 public constant LP_RESERVED_TOKENS = SigmaCurveMath.LP_RESERVED_TOKENS;
    uint256 public constant GRADUATION_NUM = SigmaCurveMath.GRADUATION_NUM;
    uint256 public constant GRADUATION_DEN = SigmaCurveMath.GRADUATION_DEN;
    uint16 public constant MAX_GRADUATION_FEE_BPS = 100;
    uint256 public constant TIMELOCK_DELAY = 48 hours;
    uint256 public constant TIMELOCK_GRACE_PERIOD = 14 days;
    uint8 public constant MIN_QUOTE_DECIMALS = 6;
    uint8 public constant MAX_QUOTE_DECIMALS = 18;

    // ── Config ──
    address public authority;
    address public pendingAuthority;
    mapping(bytes32 => uint256) public timelockEta;
    address public treasury;
    uint16 public graduationFeeBps;
    bool public paused;
    uint64 public launchCount;

    uint256 public immutable initVirtualQuote;
    /// initVirtualQuote × 85/30: the sellout raise of every native market.
    uint256 public immutable graduationQuote;
    uint256 public immutable minBuyQuote;
    bool public immutable snipeTaxToLp;
    address public immutable bigRedFactory;
    address public immutable poolFactory;
    /// The one contract holding SigmaMarket's creation code.
    SigmaMarketDeployer public immutable deployer;
    /// Deploys the plain launch token for a market (the market is its
    /// launchpad). Created here, so it needs no binding and no argument.
    SigmaLaunchTokenFactory public immutable tokenFactory;

    /// Set once by the authority (bring-up), as on the shared curve.
    address public goldFactory;
    /// Re-pointable for FUTURE Bagwork launches; first write immediate, later
    /// writes timelocked.
    address public bagworkFactory;

    // ── The registry: the ONLY trust root for "is this a Sigma market" ──
    // Anyone can deploy a look-alike SigmaMarket outside this factory; a
    // market's own report proves nothing. `marketOf(token)` does.
    mapping(address => address) public marketOf;
    mapping(address => bool) public isMarket;
    address[] public allMarkets;
    mapping(address => uint256) public creatorNonce;

    /// One approved ERC-20 quote. `version` counts setQuote writes; a live
    /// market never re-reads any of this.
    struct QuoteConfig {
        bool enabled;
        uint8 decimals;
        uint32 version;
        uint128 initVirtualQuote;
        uint128 graduationQuote;
        uint128 minBuyQuote;
    }

    /// The approved-quote registry. Empty at deploy.
    mapping(address => QuoteConfig) public quoteConfig;

    uint256 private _lock = 1;

    /// The shared curve's creation events, emitted here so one indexer shape
    /// serves both venues; MarketDeployed adds the market's address.
    event MarketCreated(
        address indexed token, address indexed creator, uint256 virtualQuote, uint256 virtualToken, address bigRed
    );
    event LaunchSplitSet(
        address indexed token,
        address indexed creator,
        address indexed teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint8 hourUtc
    );
    event BagworkLaunch(address indexed token, uint16 taxBps);
    event MarketDeployed(
        address indexed token, address indexed market, address indexed creator, uint256 initVirtualQuote, uint64 tradingStartsAt
    );
    event ConfigUpdated(address treasury, uint16 graduationFeeBps, bool paused);
    event GoldFactorySet(address goldFactory);
    event BagworkConfigUpdated(address bagworkFactory);
    event PausedSet(bool paused);
    event AdminScheduled(bytes32 indexed id, bytes data, uint256 eta);
    event AdminExecuted(bytes32 indexed id, bytes data);
    event AdminCancelled(bytes32 indexed id);
    event AuthorityProposed(address indexed pending);
    event AuthorityTransferred(address indexed previous, address indexed next);
    event QuoteSet(
        address indexed quote, uint8 decimals, uint128 initVirtualQuote, uint128 graduationQuote, uint128 minBuyQuote, uint32 version
    );
    event QuoteDisabled(address indexed quote);
    event MarketQuote(address indexed token, address indexed quote);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyAuthority() {
        if (msg.sender != authority) revert NotAuthority();
        _;
    }

    modifier onlyTimelock() {
        if (msg.sender != address(this)) revert NotTimelock();
        _;
    }

    modifier beforeDeadline(uint256 deadline) {
        if (block.timestamp > deadline) revert Expired();
        _;
    }

    /// @param authority_ An argument, never msg.sender: deployed through
    ///        SigmaCreate2Factory, the constructor's sender is that factory.
    constructor(
        address authority_,
        address treasury_,
        uint256 initVirtualQuote_,
        uint256 minBuyQuote_,
        uint16 graduationFeeBps_,
        bool snipeTaxToLp_,
        address bigRedFactory_,
        address poolFactory_
    ) {
        if (authority_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (initVirtualQuote_ == 0) revert MathError();
        if (graduationFeeBps_ > MAX_GRADUATION_FEE_BPS) revert FeeTooHigh();
        if (poolFactory_ == address(0) || poolFactory_.code.length == 0) revert ZeroAddress();
        if (CREATOR_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS != TRADE_FEE_BPS) revert FeeSplitMismatch();
        authority = authority_;
        treasury = treasury_;
        initVirtualQuote = initVirtualQuote_;
        graduationQuote = (initVirtualQuote_ * GRADUATION_NUM) / GRADUATION_DEN;
        minBuyQuote = minBuyQuote_;
        graduationFeeBps = graduationFeeBps_;
        snipeTaxToLp = snipeTaxToLp_;
        bigRedFactory = bigRedFactory_;
        poolFactory = poolFactory_;
        // CREATE inside the constructor: the deployer's `factory` is this
        // contract, and its creation code rides in this INITCODE only.
        deployer = new SigmaMarketDeployer();
        tokenFactory = new SigmaLaunchTokenFactory();
    }

    // ── Launches ────────────────────────────────────────────────────────────

    /// @notice Create a split market. The shared curve's arguments, in order.
    function createLaunchSplit(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap
    ) external nonReentrant returns (address token) {
        (token,) = _launch(
            name_,
            symbol_,
            holdersBps > 0 ? 1 : 0,
            teamWallet,
            teamBps,
            devBps,
            holdersBps,
            hourUtc,
            bigRedBuybackBps,
            bigRedAutoTriggerMcap,
            0,
            delaySeconds,
            address(0)
        );
    }

    /// @notice Create a split market AND make the creator's opening buy in the
    ///         same transaction; the amount is msg.value. The buy executes at
    ///         the opening price even on a delayed launch (decision item 6) —
    ///         the market's `openingBuy`, the only path the open does not
    ///         gate. Any revert undoes the launch with it.
    function launchAndBuySplit(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (address token) {
        address market;
        (token, market) = _launch(
            name_,
            symbol_,
            holdersBps > 0 ? 1 : 0,
            teamWallet,
            teamBps,
            devBps,
            holdersBps,
            hourUtc,
            bigRedBuybackBps,
            bigRedAutoTriggerMcap,
            0,
            delaySeconds,
            address(0)
        );
        SigmaMarket(market).openingBuy{value: msg.value}(msg.value, minTokensOut);
    }

    /// @notice `createLaunchSplit` on an APPROVED ERC-20 quote. Plain token
    ///         (no holders share: Gold reflects in ETH); Big Red allowed.
    function createLaunchSplitWithQuote(
        address quote,
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap
    ) external nonReentrant returns (address token) {
        if (quote == address(0)) revert QuoteNotApproved();
        (token,) = _launch(
            name_,
            symbol_,
            0,
            teamWallet,
            teamBps,
            devBps,
            0,
            NO_GOLD_HOUR,
            bigRedBuybackBps,
            bigRedAutoTriggerMcap,
            0,
            delaySeconds,
            quote
        );
    }

    /// @notice `createLaunchSplitWithQuote` plus the creator's opening buy of
    ///         exactly `quoteIn` (approve THIS factory first). The factory
    ///         pulls and measures the creator's quote, approves the market for
    ///         exactly that, and the market pulls and measures it again inside
    ///         its own lock — a fee-on-transfer quote reverts the whole launch.
    function launchAndBuySplitWithQuote(
        address quote,
        uint256 quoteIn,
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint256 minTokensOut,
        uint256 deadline
    ) external nonReentrant beforeDeadline(deadline) returns (address token) {
        if (quote == address(0)) revert QuoteNotApproved();
        address market;
        (token, market) = _launch(
            name_,
            symbol_,
            0,
            teamWallet,
            teamBps,
            devBps,
            0,
            NO_GOLD_HOUR,
            bigRedBuybackBps,
            bigRedAutoTriggerMcap,
            0,
            delaySeconds,
            quote
        );
        SigmaQuoteTransfer.pullExact(quote, msg.sender, quoteIn);
        SafeERC20.forceApprove(IERC20(quote), market, quoteIn);
        SigmaMarket(market).openingBuy(quoteIn, minTokensOut);
    }

    /// @notice Create a Bagwork market (the all-dev split, native quote).
    function createBagworkLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds
    ) external nonReentrant returns (address token) {
        (token,) = _launchBagwork(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, taxBps, delaySeconds);
    }

    /// @notice `createBagworkLaunch` plus the creator's opening buy, atomically.
    function launchAndBuyBagwork(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds,
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (address token) {
        address market;
        (token, market) = _launchBagwork(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, taxBps, delaySeconds);
        SigmaMarket(market).openingBuy{value: msg.value}(msg.value, minTokensOut);
    }

    function _launchBagwork(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds
    ) private returns (address token, address market) {
        (token, market) = _launch(
            name_,
            symbol_,
            2,
            address(0),
            0,
            CREATOR_FEE_BPS,
            0,
            NO_GOLD_HOUR,
            bigRedBuybackBps,
            bigRedAutoTriggerMcap,
            taxBps,
            delaySeconds,
            address(0)
        );
        emit BagworkLaunch(token, taxBps);
    }

    function _launch(
        string calldata name_,
        string calldata symbol_,
        uint8 kind,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint8 hourUtc,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 bagworkTaxBps,
        uint32 delaySeconds,
        address quote
    ) private returns (address token, address market) {
        if (paused) revert Paused();
        uint256 ivq = initVirtualQuote;
        uint256 minBuy = minBuyQuote;
        uint8 dec = 18;
        if (quote != address(0)) {
            QuoteConfig memory q = quoteConfig[quote];
            if (!q.enabled) revert QuoteNotApproved();
            ivq = q.initVirtualQuote;
            minBuy = q.minBuyQuote;
            dec = q.decimals;
        }
        // The split and delay rules are enforced by the market's own
        // constructor (SigmaFeeSplit.checkSplit), so no market can exist with
        // a split the rules refuse — whoever deployed it.
        SigmaMarket.Init memory p = SigmaMarket.Init({
            factory: address(this),
            creator: msg.sender,
            name: name_,
            symbol: symbol_,
            kind: kind,
            teamWallet: teamWallet,
            teamBps: teamBps,
            devBps: devBps,
            holdersBps: holdersBps,
            hourUtc: hourUtc,
            bigRedBuybackBps: bigRedBuybackBps,
            bigRedAutoTriggerMcap: bigRedAutoTriggerMcap,
            bagworkTaxBps: bagworkTaxBps,
            delaySeconds: delaySeconds,
            initVirtualQuote: ivq,
            minBuyQuote: minBuy,
            graduationFeeBps: graduationFeeBps,
            snipeTaxToLp: snipeTaxToLp,
            quoteDecimals: dec,
            quote: quote,
            tokenFactory: address(tokenFactory),
            goldFactory: goldFactory,
            bagworkFactory: bagworkFactory,
            bigRedFactory: bigRedFactory,
            poolFactory: poolFactory
        });
        bytes32 salt = keccak256(abi.encode(msg.sender, creatorNonce[msg.sender]++));
        market = deployer.deploy(salt, p);
        token = SigmaMarket(market).token();

        marketOf[token] = market;
        isMarket[market] = true;
        allMarkets.push(market);
        unchecked {
            launchCount += 1;
        }
        emit MarketCreated(token, msg.sender, ivq, INIT_VIRTUAL_TOKEN, SigmaMarket(market).bigRed());
        if (kind != 2) emit LaunchSplitSet(token, msg.sender, teamWallet, teamBps, devBps, holdersBps, hourUtc);
        emit MarketDeployed(token, market, msg.sender, ivq, SigmaMarket(market).tradingStartsAt());
        if (quote != address(0)) emit MarketQuote(token, quote);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function marketCount() external view returns (uint256) {
        return allMarkets.length;
    }

    // ── Admin: timelock (the shared curve's, unchanged) ─────────────────────

    function scheduleAdmin(bytes calldata data) external onlyAuthority returns (bytes32 id) {
        if (data.length < 4) revert TimelockOpNotAllowed();
        bytes4 sel = bytes4(data[:4]);
        if (
            sel != this.setConfig.selector && sel != this.transferAuthority.selector
                && sel != this.setBagworkConfig.selector && sel != this.setQuote.selector
        ) revert TimelockOpNotAllowed();
        id = keccak256(data);
        uint256 queued = timelockEta[id];
        if (queued != 0 && block.timestamp <= queued + TIMELOCK_GRACE_PERIOD) revert AlreadySet();
        uint256 eta = block.timestamp + TIMELOCK_DELAY;
        timelockEta[id] = eta;
        emit AdminScheduled(id, data, eta);
    }

    function executeAdmin(bytes calldata data) external onlyAuthority {
        bytes32 id = keccak256(data);
        uint256 eta = timelockEta[id];
        if (eta == 0) revert TimelockNotQueued();
        if (block.timestamp < eta) revert TimelockNotReady();
        if (block.timestamp > eta + TIMELOCK_GRACE_PERIOD) revert TimelockExpired();
        delete timelockEta[id];
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        emit AdminExecuted(id, data);
    }

    function cancelAdmin(bytes32 id) external onlyAuthority {
        if (timelockEta[id] == 0) revert TimelockNotQueued();
        delete timelockEta[id];
        emit AdminCancelled(id);
    }

    /// @notice Treasury and graduation fee for FUTURE launches. TIMELOCKED.
    ///         A market reads the treasury live (where Sigma's legs land) and
    ///         its graduation fee from its own snapshot.
    function setConfig(address treasury_, uint16 graduationFeeBps_) external onlyTimelock {
        if (treasury_ == address(0)) revert ZeroAddress();
        if (graduationFeeBps_ > MAX_GRADUATION_FEE_BPS) revert FeeTooHigh();
        treasury = treasury_;
        graduationFeeBps = graduationFeeBps_;
        emit ConfigUpdated(treasury_, graduationFeeBps_, paused);
    }

    /// @notice Emergency stop for creates and buys. Immediate; traps nobody.
    function setPaused(bool paused_) external onlyAuthority {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function transferAuthority(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        pendingAuthority = next;
        emit AuthorityProposed(next);
    }

    function acceptAuthority() external {
        if (msg.sender != pendingAuthority || msg.sender == address(0)) revert NotPendingAuthority();
        emit AuthorityTransferred(authority, msg.sender);
        authority = msg.sender;
        pendingAuthority = address(0);
    }

    /// @notice Approve (or reprice) an ERC-20 quote for FUTURE launches.
    ///         TIMELOCKED. Reads `decimals()` on chain and requires it to equal
    ///         `expectedDecimals` and lie in 6..18, so a mis-scaled row is not
    ///         expressible. Fee-on-transfer is refused on chain at every pull;
    ///         rebasing, freezing and upgradeability are not detectable here
    ///         and are the authority's written vetting decision.
    function setQuote(
        address quote,
        uint128 initVirtualQuote_,
        uint128 graduationQuote_,
        uint128 minBuyQuote_,
        uint8 expectedDecimals
    ) external onlyTimelock {
        if (quote == address(0) || quote.code.length == 0) revert QuoteInvalid();
        uint8 dec = IERC20Metadata(quote).decimals();
        if (dec != expectedDecimals || dec < MIN_QUOTE_DECIMALS || dec > MAX_QUOTE_DECIMALS) revert QuoteInvalid();
        if (minBuyQuote_ == 0 || initVirtualQuote_ < 10 ** uint256(dec)) revert QuoteInvalid();
        if (uint256(graduationQuote_) * GRADUATION_DEN != uint256(initVirtualQuote_) * GRADUATION_NUM) {
            revert EconomicsMismatch();
        }
        QuoteConfig storage q = quoteConfig[quote];
        q.enabled = true;
        q.decimals = dec;
        q.version += 1;
        q.initVirtualQuote = initVirtualQuote_;
        q.graduationQuote = graduationQuote_;
        q.minBuyQuote = minBuyQuote_;
        emit QuoteSet(quote, dec, initVirtualQuote_, graduationQuote_, minBuyQuote_, q.version);
    }

    /// @notice Stop NEW launches on `quote`. Immediate. Live markets on it are
    ///         untouched: they keep trading, graduating and claiming.
    function disableQuote(address quote) external onlyAuthority {
        if (!quoteConfig[quote].enabled) revert QuoteNotApproved();
        quoteConfig[quote].enabled = false;
        emit QuoteDisabled(quote);
    }

    function setGoldFactory(address factory_) external onlyAuthority {
        if (factory_ == address(0) || factory_.code.length == 0) revert ZeroAddress();
        if (goldFactory != address(0)) revert AlreadySet();
        goldFactory = factory_;
        emit GoldFactorySet(factory_);
    }

    function setBagworkConfig(address bagworkFactory_) external {
        if (bagworkFactory == address(0) ? msg.sender != authority : msg.sender != address(this)) {
            revert NotTimelock();
        }
        if (bagworkFactory_ == address(0) || bagworkFactory_.code.length == 0) revert ZeroAddress();
        bagworkFactory = bagworkFactory_;
        emit BagworkConfigUpdated(bagworkFactory_);
    }
}
