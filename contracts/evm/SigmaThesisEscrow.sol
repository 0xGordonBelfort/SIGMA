// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {SigmaQuoteTransfer} from "./SigmaQuoteTransfer.sol";
import {SigmaChainlinkRound, ISigmaChainlinkFeed} from "./SigmaChainlinkRound.sol";
import {SigmaTradingHours} from "./SigmaTradingHours.sol";

/// @title SigmaThesisEscrow
/// @notice The EVM stock thesis escrow, foundation only: everything that does
///         not depend on the pool model. A market is a structured exit
///         condition on a Chainlink stock feed (feed, above or below, threshold,
///         closeAt, resolvesAt), settled from the feed alone, with the D3 thesis
///         rake credited to Sigma, the author and the market creator.
///         EVM-STOCK-ESCROW-SPEC.md is the spec; THESIS-RESOLUTION-SPEC.md's
///         accepted defaults (2026-12-11) override it where they differ.
///
/// ── ABSTRACT ON PURPOSE: THE POOL IS NOT BUILT ──
/// The founder chose a 50/50 AMM (the author's seed is the opening YES
/// liquidity, NO is bought through the AMM); THESIS-AMM-SPEC.md is still being
/// written. This contract has no pool and no pot. The pool is a module that
/// inherits this contract and implements the four hooks in "THE POOL SEAM"
/// below; the deployable escrow is that concrete contract. Nothing here can be
/// deployed alone.
///
/// ── WHAT THIS CONTRACT OWNS ──
///   · the market terms, frozen at creation, rates and minimum trade included;
///   · the lifecycle: Open -> Resolved, or Open -> Voided, never back;
///   · settlement: SigmaChainlinkRound.firstUsableRound picks the round, and
///     no one, admin included, ever names an outcome or a price;
///   · the override: void-and-refund only, only an Open market, only from
///     resolvesAt + 24 h, only by the override key; a valid round still
///     settles until it executes;
///   · USDC custody: every stake in and every payout, refund and fee out moves
///     through here, per market (`held`), so one market's money can never pay
///     another market's claims;
///   · the rake: rates snapshotted per market, legs held per market until
///     settlement, then credited for pull withdrawal (never pushed, so no
///     payee can block a resolve);
///   · admin: pause (new markets and new trades only), the feed allowlist and
///     the limits (new markets only), the 48-hour house timelock, the
///     two-step authority and override-key transfers.
///
/// ── WHAT THE AUTHORITY CAN NEVER DO ──
/// Move stakes, pick an outcome or a price, change a live market's terms or
/// rates, change the rake, block resolve, claims, refunds or withdrawals, or
/// upgrade the code: there is no proxy, no delegatecall and no selfdestruct.
///
/// Gas policy is not in this contract and must never be: who pays a user's or
/// the keeper's gas is an off-chain, margin-driven decision (CLAUDE.md).
abstract contract SigmaThesisEscrow {
    using SafeCast for uint256;

    // ── Errors ──────────────────────────────────────────────────────────────

    error Paused();
    error Reentrancy();
    error NotAuthority();
    error NotOverrideKey();
    error NotTimelock();
    error NotPendingAuthority();
    error NotPendingOverrideKey();
    error ZeroAddress();
    error TimelockOpNotAllowed();
    error TimelockAlreadyQueued();
    error TimelockNotQueued();
    error TimelockNotReady();
    error TimelockExpired();
    error InvalidLimits();
    error UsdcInvalid();
    error SequencerFeedInvalid();
    error FeedInvalid(address feed);
    error FeedNotEnabled(address feed);
    error FeedDecimalsMismatch(address feed, uint8 expected, uint8 actual);
    error FeedUnreadable(address feed);
    error FeedStale(address feed, uint256 updatedAt);
    error ThresholdInvalid();
    error ThresholdTooClose(uint256 threshold, uint256 refPrice);
    error WindowTooShort(uint256 window, uint256 minWindow);
    error WindowTooLong(uint256 window, uint256 maxWindow);
    error CloseInvalid(uint256 closeAt);
    error DeadlineOutsideSession(uint256 resolvesAt);
    error SeedOutOfRange(uint256 seed);
    error MarketNotFound(uint256 id);
    error MarketNotOpen(uint256 id);
    error MarketNotResolved(uint256 id);
    error MarketNotVoided(uint256 id);
    error TradingClosed(uint256 id);
    error TooEarlyToResolve(uint256 resolvesAt);
    error OverrideTooEarly(uint256 opensAt);
    error RakeExceedsHeld(uint256 id);
    error MarketUnderfunded(uint256 id);
    error NothingToClaim();
    error NothingToWithdraw();
    error NothingToSweep();

    // ── Constants (fixed forever) ───────────────────────────────────────────

    uint16 public constant BPS = 10_000;
    /// The D3 thesis rake, 5% in total (register, "Thesis rake, final"). Its
    /// own names: the launchpad fee split's constants are a different rate.
    uint16 public constant SIGMA_RAKE_BPS = 300;
    uint16 public constant AUTHOR_RAKE_BPS = 100;
    uint16 public constant CREATOR_RAKE_BPS = 100;
    /// The override opens this long after resolvesAt (the stale-price rule).
    uint256 public constant OVERRIDE_DELAY = 24 hours;
    uint256 public constant TIMELOCK_DELAY = 48 hours;
    uint256 public constant TIMELOCK_GRACE_PERIOD = 14 days;
    /// Compiled bounds on the limits. The limits themselves are config.
    uint256 public constant MIN_WINDOW_FLOOR = 1 hours;
    /// D1: windows up to 30 days.
    uint256 public constant MAX_WINDOW = 30 days;
    uint256 public constant MIN_CLOSE_BUFFER = 5 minutes;
    uint256 public constant MAX_CREATE_EXTRA_AGE = 7 days;
    uint16 public constant MAX_DISTANCE_BPS = 5_000;
    uint32 public constant MAX_HEARTBEAT = 7 days;
    uint8 public constant MAX_FEED_DECIMALS = 18;
    uint8 public constant USDC_DECIMALS = 6;
    /// MarketVoided reasons.
    uint8 public constant VOID_BY_OVERRIDE = 1;
    /// The settlement rule's constants, re-exported from the library (one source).
    uint256 public constant EVIDENCE_WINDOW = SigmaChainlinkRound.EVIDENCE_WINDOW;
    uint256 public constant SEQUENCER_GRACE = SigmaChainlinkRound.SEQUENCER_GRACE;
    uint256 public constant SEQUENCER_FINALITY = SigmaChainlinkRound.SEQUENCER_FINALITY;
    uint256 public constant MAX_SKIPPED_ROUNDS = SigmaChainlinkRound.MAX_SKIPPED_ROUNDS;

    // ── Types ───────────────────────────────────────────────────────────────

    enum Status {
        None,
        Open,
        Resolved,
        Voided
    }

    /// YES is the author's thesis: the condition holds at settlement.
    enum Outcome {
        None,
        Yes,
        No
    }

    /// THE ONE CONFIG SURFACE for market limits. Changed only through the
    /// timelock, and read only by createMarket: a live market keeps the terms
    /// it was created with (its close and deadline, and `minTrade`, are stored
    /// on it), so a change applies to new markets only.
    struct Limits {
        /// resolvesAt - now, at creation: [minWindow, maxWindow].
        uint32 minWindow;
        uint32 maxWindow;
        /// Betting closes at least this long before resolvesAt.
        uint32 closeBuffer;
        /// The feed's latest round may be at most heartbeat + this old at
        /// creation (markets can still open over weekends and holidays).
        uint32 createExtraAge;
        /// resolvesAt must fall on a `sessionDays` weekday (bit 0 = Monday),
        /// at or after `sessionOpen` and before `sessionClose`, seconds UTC.
        uint32 sessionOpen;
        uint32 sessionClose;
        uint8 sessionDays;
        /// |threshold - latest answer| must be at least this share of the
        /// latest answer.
        uint16 minDistanceBps;
        /// The author's seed, USDC base units: at least minSeed, at most
        /// maxSeed (0 = no cap). Stored at creation; the pool moves it.
        uint128 minSeed;
        uint128 maxSeed;
        /// The smallest trade, snapshotted per market for the pool to enforce.
        uint128 minTrade;
    }

    /// An allowlisted feed proxy. Read by createMarket only.
    struct FeedConfig {
        bool enabled;
        uint8 decimals;
        uint32 heartbeat;
    }

    /// One constructor feed.
    struct FeedInit {
        address feed;
        uint8 decimals;
        uint32 heartbeat;
    }

    struct Market {
        // ── The terms: written once, at creation ──
        address feed;
        /// The proxy phase current at creation; only its rounds can settle.
        uint16 phaseId;
        uint8 decimals;
        /// true: YES if price >= threshold. false: YES if price <= threshold.
        /// A tie is YES both ways.
        bool above;
        Status status;
        Outcome outcome;
        uint8 voidReason;
        /// Always msg.sender of createMarket.
        address creator;
        uint16 sigmaBps;
        uint16 authorBps;
        uint16 creatorBps;
        address author;
        uint64 createdAt;
        uint64 closeAt;
        uint64 resolvesAt;
        /// When the market became Resolved or Voided.
        uint64 settledAt;
        /// `updatedAt` of the settling round.
        uint64 settleRoundUpdatedAt;
        /// Feed units (the USD exit price x 10^decimals).
        uint128 threshold;
        /// The author-chosen seed, stored at creation; moving it is the pool's.
        uint128 seed;
        uint128 minTrade;
        uint128 settlePrice;
        // ── Custody: USDC attributable to this market, held rake legs included ──
        uint128 held;
        uint128 heldSigma;
        uint128 heldAuthor;
        uint128 heldCreator;
        uint80 settleRoundId;
    }

    // ── State ───────────────────────────────────────────────────────────────

    IERC20 public immutable usdc;
    /// The L2 sequencer-uptime feed; zero on an L1.
    address public immutable sequencerUptimeFeed;

    address public authority;
    address public pendingAuthority;
    /// The only key that can void, and only through overrideVoid.
    address public overrideKey;
    address public pendingOverrideKey;
    address public treasury;
    bool public paused;
    uint256 public marketCount;
    /// Every USDC unit this contract owes: the markets' `held` plus every
    /// unwithdrawn `feesOwed`. The USDC balance never falls below it.
    uint256 public totalHeld;
    mapping(bytes32 => uint256) public timelockEta;
    mapping(address => uint256) public feesOwed;
    mapping(address => FeedConfig) public feeds;
    Limits internal _limits;
    mapping(uint256 => Market) internal _markets;
    uint256 private _lock = 1;

    // ── Events ──────────────────────────────────────────────────────────────

    event MarketCreated(
        uint256 indexed id,
        address indexed creator,
        address indexed author,
        address feed,
        uint16 phaseId,
        bool above,
        uint256 threshold,
        uint80 refRoundId,
        uint256 refPrice,
        uint64 closeAt,
        uint64 resolvesAt,
        uint16 sigmaBps,
        uint16 authorBps,
        uint16 creatorBps,
        uint256 minTrade,
        uint256 seed
    );
    event MarketResolved(
        uint256 indexed id,
        Outcome outcome,
        uint80 roundId,
        uint256 price,
        uint256 roundUpdatedAt,
        uint80 prevRoundId,
        uint256 skippedRounds
    );
    event MarketVoided(uint256 indexed id, uint8 reason, uint256 at);
    event StakeReceived(uint256 indexed id, address indexed from, uint256 amount);
    event RakeAccrued(
        uint256 indexed id, uint256 base, uint256 sigmaRake, uint256 authorRake, uint256 creatorRake
    );
    event RakeReleased(
        uint256 indexed id,
        address treasury,
        uint256 sigmaRake,
        uint256 authorRake,
        uint256 creatorRake
    );
    event RakeDropped(
        uint256 indexed id, uint256 sigmaRake, uint256 authorRake, uint256 creatorRake
    );
    event PayoutClaimed(uint256 indexed id, address indexed owner, address caller, uint256 amount);
    event RefundClaimed(uint256 indexed id, address indexed owner, address caller, uint256 amount);
    event FeesWithdrawn(address indexed account, address indexed to, uint256 amount);
    event ExcessSwept(address indexed treasury, uint256 amount);
    event PausedSet(bool paused);
    event FeedSet(address indexed feed, uint8 decimals, uint32 heartbeat);
    event FeedDisabled(address indexed feed);
    event TreasurySet(address indexed treasury);
    event LimitsSet(Limits limits);
    event AdminScheduled(bytes32 indexed opId, bytes data, uint256 eta);
    event AdminExecuted(bytes32 indexed opId, bytes data);
    event AdminCancelled(bytes32 indexed opId);
    event AuthorityProposed(address indexed pending);
    event AuthorityTransferred(address indexed previous, address indexed next);
    event OverrideKeyProposed(address indexed pending);
    event OverrideKeyTransferred(address indexed previous, address indexed next);

    // ── Modifiers ───────────────────────────────────────────────────────────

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

    /// @param authority_ An argument, never msg.sender (a CREATE2 deploy's
    ///        sender is the factory).
    /// @param sequencerUptimeFeed_ Chainlink's L2 sequencer-uptime feed proxy;
    ///        zero on an L1, where every sequencer check is skipped.
    /// @param feeds_ The initial allowlist, each checked as setFeed checks it.
    constructor(
        address authority_,
        address overrideKey_,
        address treasury_,
        address usdc_,
        address sequencerUptimeFeed_,
        Limits memory limits_,
        FeedInit[] memory feeds_
    ) {
        if (authority_ == address(0) || overrideKey_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (usdc_.code.length == 0 || IERC20Metadata(usdc_).decimals() != USDC_DECIMALS) {
            revert UsdcInvalid();
        }
        if (sequencerUptimeFeed_ != address(0)) {
            (bool ok,,) = SigmaChainlinkRound.readLatest(sequencerUptimeFeed_);
            if (!ok) revert SequencerFeedInvalid();
        }
        _checkLimits(limits_);
        usdc = IERC20(usdc_);
        sequencerUptimeFeed = sequencerUptimeFeed_;
        authority = authority_;
        overrideKey = overrideKey_;
        treasury = treasury_;
        _limits = limits_;
        emit AuthorityTransferred(address(0), authority_);
        emit OverrideKeyTransferred(address(0), overrideKey_);
        emit TreasurySet(treasury_);
        emit LimitsSet(limits_);
        for (uint256 i; i < feeds_.length; ++i) {
            _setFeed(feeds_[i].feed, feeds_[i].decimals, feeds_[i].heartbeat);
        }
    }

    // ── Create ──────────────────────────────────────────────────────────────

    /// @notice Open a thesis market. The creator is msg.sender, always.
    /// @param feed       An enabled Chainlink stock feed proxy.
    /// @param above      true: YES if the settling price >= threshold
    ///                   (bullish, long); false: YES if it is <= threshold
    ///                   (bearish, short).
    /// @param threshold  The exit price, in the feed's units.
    /// @param closeAt    Trading stops at this second.
    /// @param resolvesAt The deadline T. The first usable round written at or
    ///                   after it settles the market.
    /// @param author     The thesis author, credited the author leg. Equal to
    ///                   msg.sender in the toast flow; that one address then
    ///                   takes both 1% legs.
    /// @param seed       The author-chosen seed (at least the limit's minimum).
    ///                   Recorded here and handed to the pool module, which
    ///                   moves it.
    function createMarket(
        address feed,
        bool above,
        uint256 threshold,
        uint64 closeAt,
        uint64 resolvesAt,
        address author,
        uint256 seed
    ) external nonReentrant returns (uint256 id) {
        if (paused) revert Paused();
        if (author == address(0)) revert ZeroAddress();
        FeedConfig memory fc = feeds[feed];
        if (!fc.enabled) revert FeedNotEnabled(feed);
        Limits memory l = _limits;
        _checkTerms(l, threshold, closeAt, resolvesAt, seed);
        if (sequencerUptimeFeed != address(0)) {
            SigmaChainlinkRound.requireSequencerUp(sequencerUptimeFeed);
        }
        (uint80 refRoundId, uint256 refPrice) = _referenceRound(feed, fc, l);
        uint256 gap = threshold > refPrice ? threshold - refPrice : refPrice - threshold;
        if (gap * BPS < uint256(l.minDistanceBps) * refPrice) {
            revert ThresholdTooClose(threshold, refPrice);
        }

        id = ++marketCount;
        Market storage m = _markets[id];
        m.feed = feed;
        m.phaseId = SigmaChainlinkRound.phaseOf(refRoundId);
        m.decimals = fc.decimals;
        m.above = above;
        m.status = Status.Open;
        m.creator = msg.sender;
        (m.sigmaBps, m.authorBps, m.creatorBps) = rakeRatesFor(author, msg.sender);
        m.author = author;
        m.createdAt = uint64(block.timestamp);
        m.closeAt = closeAt;
        m.resolvesAt = resolvesAt;
        m.threshold = uint128(threshold);
        m.seed = uint128(seed);
        m.minTrade = l.minTrade;
        _emitCreated(id, m, refRoundId, refPrice);

        _poolOpen(id, msg.sender, seed);
    }

    // ── Resolve ─────────────────────────────────────────────────────────────

    /// @notice Settle an Open market on the first usable round written at or
    ///         after its deadline. Permissionless, never paused, no upper time
    ///         bound: a valid round settles until the override executes.
    ///         Every failure reverts and changes nothing ("retry later").
    /// @param roundId       The settling round, in the market's pinned phase.
    /// @param uptimeRoundId The uptime-feed round in effect when `roundId`
    ///                      landed (ignored on an L1).
    function resolve(uint256 id, uint80 roundId, uint80 uptimeRoundId) external nonReentrant {
        Market storage m = _openMarket(id);
        SigmaChainlinkRound.Evidence memory ev = _settlementEvidence(m, roundId, uptimeRoundId);
        Outcome outcome = _outcomeOf(m, ev.answer);

        // The pool's settlement-time rake base. A pool that rakes per trade
        // returns zero. The cap never exceeds what the market holds, so a pool
        // bug cannot make a provable market unresolvable.
        (uint256 base, uint256 cap) = _poolSettlementRake(id, outcome);
        if (base != 0) {
            uint256 room = uint256(m.held) - m.heldSigma - m.heldAuthor - m.heldCreator;
            _accrueRake(id, base, cap < room ? cap : room);
        }

        m.status = Status.Resolved;
        m.outcome = outcome;
        m.settledAt = uint64(block.timestamp);
        m.settleRoundId = ev.roundId;
        m.settleRoundUpdatedAt = ev.updatedAt.toUint64();
        m.settlePrice = uint256(ev.answer).toUint128();
        emit MarketResolved(
            id, outcome, ev.roundId, uint256(ev.answer), ev.updatedAt, ev.prevRoundId, ev.skipped
        );
        _releaseRake(id, m);
    }

    /// @notice What `resolve` would do now, or the revert it would hit. For
    ///         keepers: the same code path, without the state change.
    function previewResolve(uint256 id, uint80 roundId, uint80 uptimeRoundId)
        external
        view
        returns (
            Outcome outcome,
            uint256 price,
            uint256 roundUpdatedAt,
            uint80 prevRoundId,
            uint256 skippedRounds
        )
    {
        Market storage m = _openMarket(id);
        SigmaChainlinkRound.Evidence memory ev = _settlementEvidence(m, roundId, uptimeRoundId);
        return
            (_outcomeOf(m, ev.answer), uint256(ev.answer), ev.updatedAt, ev.prevRoundId, ev.skipped);
    }

    // ── The override ────────────────────────────────────────────────────────

    /// @notice Void an Open market and open its refunds. The override key
    ///         only, from resolvesAt + 24 hours (exactly then included). It
    ///         names no outcome and no price, moves no funds, and cannot touch
    ///         a Resolved market. Never paused.
    function overrideVoid(uint256 id) external nonReentrant {
        if (msg.sender != overrideKey) revert NotOverrideKey();
        Market storage m = _openMarket(id);
        uint256 opensAt = uint256(m.resolvesAt) + OVERRIDE_DELAY;
        if (block.timestamp < opensAt) revert OverrideTooEarly(opensAt);
        m.status = Status.Voided;
        m.voidReason = VOID_BY_OVERRIDE;
        m.settledAt = uint64(block.timestamp);
        emit MarketVoided(id, VOID_BY_OVERRIDE, block.timestamp);
        _dropRake(id, m);
    }

    // ── Claims, refunds, fees (pull, never paused) ──────────────────────────

    function claim(uint256 id) external returns (uint256) {
        return claimFor(id, msg.sender);
    }

    /// @notice Pay `owner` what the pool says its position won. Anyone may
    ///         call it (a keeper can return winnings); only `owner` is paid.
    function claimFor(uint256 id, address owner) public nonReentrant returns (uint256 amount) {
        if (owner == address(0)) revert ZeroAddress();
        Market storage m = _markets[id];
        if (m.status != Status.Resolved) revert MarketNotResolved(id);
        amount = _poolPayout(id, owner, m.outcome);
        if (amount == 0) revert NothingToClaim();
        _payFromMarket(id, m, owner, amount);
        emit PayoutClaimed(id, owner, msg.sender, amount);
    }

    function refund(uint256 id) external returns (uint256) {
        return refundFor(id, msg.sender);
    }

    /// @notice Pay `owner` its refund from a Voided market. Anyone may call
    ///         it; only `owner` is paid.
    function refundFor(uint256 id, address owner) public nonReentrant returns (uint256 amount) {
        if (owner == address(0)) revert ZeroAddress();
        Market storage m = _markets[id];
        if (m.status != Status.Voided) revert MarketNotVoided(id);
        amount = _poolRefund(id, owner);
        if (amount == 0) revert NothingToClaim();
        _payFromMarket(id, m, owner, amount);
        emit RefundClaimed(id, owner, msg.sender, amount);
    }

    /// @notice Withdraw the caller's credited rake to `to`. The treasury,
    ///         authors and creators all use this.
    function withdrawFees(address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = feesOwed[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        feesOwed[msg.sender] = 0;
        totalHeld -= amount;
        SigmaQuoteTransfer.push(address(usdc), to, amount);
        emit FeesWithdrawn(msg.sender, to, amount);
    }

    /// @notice Credit USDC sent here outside any market (balance above
    ///         totalHeld) to the treasury's fee balance. Anyone may call it.
    function sweepExcess() external nonReentrant returns (uint256 excess) {
        uint256 balance = usdc.balanceOf(address(this));
        if (balance <= totalHeld) revert NothingToSweep();
        excess = balance - totalHeld;
        totalHeld = balance;
        address t = treasury;
        feesOwed[t] += excess;
        emit ExcessSwept(t, excess);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function getMarket(uint256 id) external view returns (Market memory) {
        return _markets[id];
    }

    function getLimits() external view returns (Limits memory) {
        return _limits;
    }

    /// @notice The rates a market snapshots. An author who creates their own
    ///         market takes both 1% legs as one 2% leg; the creator leg is then
    ///         zero. Sigma's 3% never changes.
    function rakeRatesFor(address author, address creator)
        public
        pure
        returns (uint16 sigmaBps, uint16 authorBps, uint16 creatorBps)
    {
        if (author == creator) return (SIGMA_RAKE_BPS, AUTHOR_RAKE_BPS + CREATOR_RAKE_BPS, 0);
        return (SIGMA_RAKE_BPS, AUTHOR_RAKE_BPS, CREATOR_RAKE_BPS);
    }

    // ── Admin: immediate ────────────────────────────────────────────────────

    /// @notice Stop new markets and new trades. Never stops resolve, claims,
    ///         refunds, fee withdrawals or the override.
    function setPaused(bool paused_) external onlyAuthority {
        paused = paused_;
        emit PausedSet(paused_);
    }

    /// @notice Stop new markets on `feed` (a Chainlink deprecation notice, say).
    ///         Live markets on it are untouched. Re-enabling is setFeed.
    function disableFeed(address feed) external onlyAuthority {
        if (!feeds[feed].enabled) revert FeedNotEnabled(feed);
        feeds[feed].enabled = false;
        emit FeedDisabled(feed);
    }

    // ── Admin: the house timelock (48 hours, 14-day grace) ──────────────────

    function scheduleAdmin(bytes calldata data) external onlyAuthority returns (bytes32 opId) {
        if (data.length < 4) revert TimelockOpNotAllowed();
        bytes4 sel = bytes4(data[:4]);
        if (
            sel != this.setLimits.selector && sel != this.setFeed.selector
                && sel != this.setTreasury.selector && sel != this.transferAuthority.selector
                && sel != this.proposeOverrideKey.selector
        ) revert TimelockOpNotAllowed();
        opId = keccak256(data);
        uint256 queued = timelockEta[opId];
        if (queued != 0 && block.timestamp <= queued + TIMELOCK_GRACE_PERIOD) {
            revert TimelockAlreadyQueued();
        }
        uint256 eta = block.timestamp + TIMELOCK_DELAY;
        timelockEta[opId] = eta;
        emit AdminScheduled(opId, data, eta);
    }

    function executeAdmin(bytes calldata data) external onlyAuthority {
        bytes32 opId = keccak256(data);
        uint256 eta = timelockEta[opId];
        if (eta == 0) revert TimelockNotQueued();
        if (block.timestamp < eta) revert TimelockNotReady();
        if (block.timestamp > eta + TIMELOCK_GRACE_PERIOD) revert TimelockExpired();
        delete timelockEta[opId];
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        emit AdminExecuted(opId, data);
    }

    function cancelAdmin(bytes32 opId) external onlyAuthority {
        if (timelockEta[opId] == 0) revert TimelockNotQueued();
        delete timelockEta[opId];
        emit AdminCancelled(opId);
    }

    /// @notice Replace the limits for NEW markets. TIMELOCKED.
    function setLimits(Limits calldata limits_) external onlyTimelock {
        _checkLimits(limits_);
        _limits = limits_;
        emit LimitsSet(limits_);
    }

    /// @notice Allowlist (or re-enable, or re-describe) a feed for NEW markets.
    ///         TIMELOCKED. The proxy must answer `decimals() == decimals_` and
    ///         a positive latest answer.
    function setFeed(address feed, uint8 decimals_, uint32 heartbeat) external onlyTimelock {
        _setFeed(feed, decimals_, heartbeat);
    }

    /// @notice Where Sigma's leg is credited from now on. TIMELOCKED. Legs
    ///         already credited stay with the address they were credited to.
    function setTreasury(address treasury_) external onlyTimelock {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    /// @notice Step one of two: propose the next authority. TIMELOCKED.
    function transferAuthority(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        pendingAuthority = next;
        emit AuthorityProposed(next);
    }

    /// @notice Step two: the proposed authority accepts.
    function acceptAuthority() external {
        if (msg.sender != pendingAuthority || msg.sender == address(0)) {
            revert NotPendingAuthority();
        }
        emit AuthorityTransferred(authority, msg.sender);
        authority = msg.sender;
        pendingAuthority = address(0);
    }

    /// @notice Step one of two: propose the next override key. TIMELOCKED.
    function proposeOverrideKey(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        pendingOverrideKey = next;
        emit OverrideKeyProposed(next);
    }

    /// @notice Step two: the proposed override key accepts.
    function acceptOverrideKey() external {
        if (msg.sender != pendingOverrideKey || msg.sender == address(0)) {
            revert NotPendingOverrideKey();
        }
        emit OverrideKeyTransferred(overrideKey, msg.sender);
        overrideKey = msg.sender;
        pendingOverrideKey = address(0);
    }

    // ── THE POOL SEAM ───────────────────────────────────────────────────────
    //
    // The pool module (the 50/50 AMM, THESIS-AMM-SPEC.md) is a contract that
    // inherits this one and implements the four hooks below. It owns positions,
    // prices and the payout and refund math; this contract owns the lifecycle,
    // the custody and the rake. The rules a pool must keep:
    //   · Every trade calls `_tradableMarket(id)` first (not paused, Open,
    //     before closeAt), pulls money only through `_pullStake`, and charges
    //     any per-trade rake only through `_accrueRake`.
    //   · It moves no USDC out itself: claims, refunds and fee withdrawals are
    //     this contract's, and they are never paused.
    //   · `_poolPayout` and `_poolRefund` return an owner's amount once and
    //     mark it paid. This contract pays it from the market's own `held`,
    //     so a pool that over-promises reverts on its own market only.
    //   · On Voided, the held rake legs are dropped back into the market:
    //     refunds return stakes gross, rake included. On Resolved, they are
    //     credited to the payees and leave `held`.
    // The seed is stored at creation (Market.seed) and not moved here: the
    // pool's `_poolOpen` pulls it, with `_pullStake`, as the opening liquidity.

    /// Called at the end of createMarket, with the market stored and Open.
    function _poolOpen(uint256 id, address creator, uint256 seed) internal virtual;

    /// Called by resolve once the outcome is known, before the rake is
    /// credited. Returns the base the 5% is charged on at settlement and a cap
    /// on the rake (the accepted default: the losing side, legs scaled pro
    /// rata). A pool that rakes per trade returns (0, 0).
    function _poolSettlementRake(uint256 id, Outcome outcome)
        internal
        view
        virtual
        returns (uint256 base, uint256 cap);

    /// Called by claimFor on a Resolved market. Returns what `owner` is owed
    /// and marks it paid; zero when nothing is owed.
    function _poolPayout(uint256 id, address owner, Outcome outcome)
        internal
        virtual
        returns (uint256 amount);

    /// Called by refundFor on a Voided market. Returns `owner`'s refund and
    /// marks it paid; zero when nothing is owed.
    function _poolRefund(uint256 id, address owner) internal virtual returns (uint256 amount);

    /// @dev For the pool's trade paths: the market, or a revert if it is not
    ///      tradable now.
    function _tradableMarket(uint256 id) internal view returns (Market storage m) {
        if (paused) revert Paused();
        m = _openMarket(id);
        if (block.timestamp >= m.closeAt) revert TradingClosed(id);
    }

    /// @dev Pull exactly `amount` USDC from `from` into market `id`. Fee-on-
    ///      transfer and short deliveries revert (SigmaQuoteTransfer.pullExact).
    function _pullStake(uint256 id, address from, uint256 amount) internal {
        Market storage m = _markets[id];
        if (m.status != Status.Open) revert MarketNotOpen(id);
        SigmaQuoteTransfer.pullExact(address(usdc), from, amount);
        m.held = (uint256(m.held) + amount).toUint128();
        totalHeld += amount;
        emit StakeReceived(id, from, amount);
    }

    /// @dev Charge the market's snapshotted rake on `base`, capped at `cap`, and
    ///      hold the legs on the market until it settles. The total rounds up
    ///      (house rule: no charge is fee-free); the author and creator legs
    ///      round down and Sigma's takes the dust. Open markets only, and the
    ///      legs can never exceed what the market holds.
    function _accrueRake(uint256 id, uint256 base, uint256 cap) internal returns (uint256 rake) {
        Market storage m = _markets[id];
        if (m.status != Status.Open) revert MarketNotOpen(id);
        uint256 totalBps = uint256(m.sigmaBps) + m.authorBps + m.creatorBps;
        rake = (base * totalBps + BPS - 1) / BPS;
        if (rake > cap) rake = cap;
        if (rake == 0) return 0;
        uint256 authorLeg = (rake * m.authorBps) / totalBps;
        uint256 creatorLeg = (rake * m.creatorBps) / totalBps;
        uint256 sigmaLeg = rake - authorLeg - creatorLeg;
        uint256 heldSigma = m.heldSigma + sigmaLeg;
        uint256 heldAuthor = m.heldAuthor + authorLeg;
        uint256 heldCreator = m.heldCreator + creatorLeg;
        if (heldSigma + heldAuthor + heldCreator > m.held) revert RakeExceedsHeld(id);
        m.heldSigma = uint128(heldSigma);
        m.heldAuthor = uint128(heldAuthor);
        m.heldCreator = uint128(heldCreator);
        emit RakeAccrued(id, base, sigmaLeg, authorLeg, creatorLeg);
    }

    function _market(uint256 id) internal view returns (Market storage) {
        return _markets[id];
    }

    // ── Internals ───────────────────────────────────────────────────────────

    function _openMarket(uint256 id) private view returns (Market storage m) {
        m = _markets[id];
        if (m.status != Status.Open) {
            if (m.status == Status.None) revert MarketNotFound(id);
            revert MarketNotOpen(id);
        }
    }

    /// The one place resolve and previewResolve get their round: not before
    /// the deadline; on an L2 the sequencer up now; then the rule itself.
    function _settlementEvidence(Market storage m, uint80 roundId, uint80 uptimeRoundId)
        private
        view
        returns (SigmaChainlinkRound.Evidence memory)
    {
        if (block.timestamp < m.resolvesAt) revert TooEarlyToResolve(m.resolvesAt);
        address uptime = sequencerUptimeFeed;
        if (uptime != address(0)) SigmaChainlinkRound.requireSequencerUp(uptime);
        return SigmaChainlinkRound.firstUsableRound(
            m.feed, m.phaseId, m.resolvesAt, uptime, roundId, uptimeRoundId
        );
    }

    function _outcomeOf(Market storage m, int256 answer) private view returns (Outcome) {
        uint256 price = uint256(answer);
        bool yes = m.above ? price >= m.threshold : price <= m.threshold;
        return yes ? Outcome.Yes : Outcome.No;
    }

    function _checkTerms(
        Limits memory l,
        uint256 threshold,
        uint64 closeAt,
        uint64 resolvesAt,
        uint256 seed
    ) private view {
        if (threshold == 0 || threshold > type(uint128).max) {
            revert ThresholdInvalid();
        }
        if (seed < l.minSeed || (l.maxSeed != 0 && seed > l.maxSeed) || seed > type(uint128).max) {
            revert SeedOutOfRange(seed);
        }
        uint256 window = resolvesAt > block.timestamp ? resolvesAt - block.timestamp : 0;
        if (window < l.minWindow) revert WindowTooShort(window, l.minWindow);
        if (window > l.maxWindow) revert WindowTooLong(window, l.maxWindow);
        if (closeAt <= block.timestamp || uint256(closeAt) + l.closeBuffer > resolvesAt) {
            revert CloseInvalid(closeAt);
        }
        if (!SigmaTradingHours.inSession(resolvesAt, l.sessionDays, l.sessionOpen, l.sessionClose))
        {
            revert DeadlineOutsideSession(resolvesAt);
        }
    }

    /// The feed's latest round at creation: the reference answer A0, and the
    /// phase the market pins. Decimals re-read and matched, A0 positive and
    /// fresh enough.
    function _referenceRound(address feed, FeedConfig memory fc, Limits memory l)
        private
        view
        returns (uint80 roundId, uint256 price)
    {
        uint8 dec = _readDecimals(feed);
        if (dec != fc.decimals) revert FeedDecimalsMismatch(feed, fc.decimals, dec);
        (bool ok, uint80 rid, SigmaChainlinkRound.Round memory r) =
            SigmaChainlinkRound.readLatest(feed);
        if (!ok || r.answer <= 0 || SigmaChainlinkRound.aggregatorRoundOf(rid) == 0) {
            revert FeedUnreadable(feed);
        }
        if (
            r.updatedAt > block.timestamp
                || block.timestamp - r.updatedAt > uint256(fc.heartbeat) + l.createExtraAge
        ) {
            revert FeedStale(feed, r.updatedAt);
        }
        return (rid, uint256(r.answer));
    }

    function _readDecimals(address feed) private view returns (uint8) {
        (bool ok, bytes memory ret) =
            feed.staticcall(abi.encodeCall(ISigmaChainlinkFeed.decimals, ()));
        if (!ok || ret.length < 32) revert FeedUnreadable(feed);
        uint256 d = abi.decode(ret, (uint256));
        if (d > type(uint8).max) revert FeedUnreadable(feed);
        return uint8(d);
    }

    function _setFeed(address feed, uint8 decimals_, uint32 heartbeat) private {
        if (feed == address(0) || feed.code.length == 0) revert FeedInvalid(feed);
        if (heartbeat == 0 || heartbeat > MAX_HEARTBEAT || decimals_ > MAX_FEED_DECIMALS) {
            revert FeedInvalid(feed);
        }
        uint8 dec = _readDecimals(feed);
        if (dec != decimals_) revert FeedDecimalsMismatch(feed, decimals_, dec);
        (bool ok,, SigmaChainlinkRound.Round memory r) = SigmaChainlinkRound.readLatest(feed);
        if (!ok || r.answer <= 0) revert FeedUnreadable(feed);
        feeds[feed] = FeedConfig({enabled: true, decimals: decimals_, heartbeat: heartbeat});
        emit FeedSet(feed, decimals_, heartbeat);
    }

    function _checkLimits(Limits memory l) private pure {
        if (l.minWindow < MIN_WINDOW_FLOOR || l.minWindow > l.maxWindow || l.maxWindow > MAX_WINDOW)
        {
            revert InvalidLimits();
        }
        if (l.closeBuffer < MIN_CLOSE_BUFFER || l.closeBuffer >= l.minWindow) {
            revert InvalidLimits();
        }
        if (l.createExtraAge > MAX_CREATE_EXTRA_AGE) revert InvalidLimits();
        if (l.sessionOpen >= l.sessionClose || l.sessionClose > SigmaTradingHours.DAY) {
            revert InvalidLimits();
        }
        if (l.sessionDays == 0 || l.sessionDays > SigmaTradingHours.ALL_WEEK) {
            revert InvalidLimits();
        }
        if (l.minDistanceBps > MAX_DISTANCE_BPS) revert InvalidLimits();
        if (l.minSeed == 0 || (l.maxSeed != 0 && l.maxSeed < l.minSeed)) revert InvalidLimits();
        if (l.minTrade == 0) revert InvalidLimits();
    }

    function _payFromMarket(uint256 id, Market storage m, address to, uint256 amount) private {
        uint256 free = uint256(m.held) - m.heldSigma - m.heldAuthor - m.heldCreator;
        if (amount > free) revert MarketUnderfunded(id);
        m.held = uint128(uint256(m.held) - amount);
        totalHeld -= amount;
        SigmaQuoteTransfer.push(address(usdc), to, amount);
    }

    /// Credit the held legs: Sigma's to the treasury of the moment, the author
    /// and creator legs to the market's own author and creator. They leave the
    /// market's `held` and stay in `totalHeld` until withdrawn.
    function _releaseRake(uint256 id, Market storage m) private {
        uint256 s = m.heldSigma;
        uint256 a = m.heldAuthor;
        uint256 c = m.heldCreator;
        if (s + a + c == 0) return;
        address t = treasury;
        m.held = uint128(uint256(m.held) - s - a - c);
        m.heldSigma = 0;
        m.heldAuthor = 0;
        m.heldCreator = 0;
        if (s != 0) feesOwed[t] += s;
        if (a != 0) feesOwed[m.author] += a;
        if (c != 0) feesOwed[m.creator] += c;
        emit RakeReleased(id, t, s, a, c);
    }

    /// A voided market charges no rake: the legs fall back into its `held`,
    /// and the refunds return them.
    function _dropRake(uint256 id, Market storage m) private {
        uint256 s = m.heldSigma;
        uint256 a = m.heldAuthor;
        uint256 c = m.heldCreator;
        if (s + a + c == 0) return;
        m.heldSigma = 0;
        m.heldAuthor = 0;
        m.heldCreator = 0;
        emit RakeDropped(id, s, a, c);
    }

    function _emitCreated(uint256 id, Market storage m, uint80 refRoundId, uint256 refPrice)
        private
    {
        emit MarketCreated(
            id,
            m.creator,
            m.author,
            m.feed,
            m.phaseId,
            m.above,
            m.threshold,
            refRoundId,
            refPrice,
            m.closeAt,
            m.resolvesAt,
            m.sigmaBps,
            m.authorBps,
            m.creatorBps,
            m.minTrade,
            m.seed
        );
    }
}
