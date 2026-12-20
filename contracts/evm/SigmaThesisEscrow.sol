// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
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
/// ── ABSTRACT ON PURPOSE: THE MARKET MODEL IS A MODULE ──
/// The founder replaced the planned 50/50 AMM with a central limit order book
/// (2026-12-11; THESIS-BOOK-SPEC.md). This contract has no book, no pool and
/// no pot. The model is a module that inherits this contract and implements
/// the hooks in "THE POOL SEAM" below (SigmaThesisMarkets, with its matching
/// engine in the separate SigmaThesisBook); the deployable escrow is that
/// concrete contract. Nothing here can be deployed alone.
///
/// ── WHAT THIS CONTRACT OWNS ──
///   · the market terms, frozen at creation, rates, minimum trade and
///     evidence end included;
///   · the lifecycle: Open -> Resolved, or Open -> Voided, never back;
///   · settlement: SigmaChainlinkRound.firstUsableRound picks the round, and
///     no one, admin included, ever names an outcome or a price;
///   · the override: void-and-refund only, only an Open market, only by the
///     override key, and only once every round the market's evidence window
///     admits is provable (resolvesAt + 24 h at the earliest); a valid round
///     still settles until it executes;
///   · the creator's cancel: an Open market with no fill can be voided by its
///     creator (cancelMarket, reason 3), with no oracle read;
///   · USDC custody: every stake in and every payout, refund and fee out moves
///     through here, per market (`held`), so one market's money can never pay
///     another market's claims;
///   · the rake: rates snapshotted per market, legs held per market until
///     settlement, then credited for pull withdrawal (never pushed, so no
///     payee can block a resolve or a void). A void collects it too: "no
///     matter which void path fires, Sigma's five percent rake is always
///     collected first" (founder, 2026-12-11, THESIS-BOOK-SPEC.md R10);
///   · admin: pause (new markets and new trades only), the feed allowlist
///     (disableFeed also halts the feed's live markets' buys at once,
///     THESIS-BOOK-SPEC.md "The feed halt") and the limits (new markets
///     only), the 48-hour house timelock, the two-step authority and
///     override-key transfers;
///   · all of its state: every variable is private, so the pool module, which
///     inherits this contract, reads a market only as a memory copy and can
///     write no term, status, custody figure, fee credit or key.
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
    /// A money path of the pool seam ran outside a nonReentrant entry point.
    error LockNotHeld();
    error NotAuthority();
    error NotOverrideKey();
    error NotTimelock();
    error NotPendingAuthority();
    error NotPendingOverrideKey();
    error ZeroAddress();
    /// The escrow itself can never own a position.
    error OwnerIsEscrow();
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
    error ClosureTooShort(uint256 closureSeconds, uint256 minClosure);
    error ClosureTooLong(uint256 closureSeconds, uint256 maxClosure);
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
    error NotCreator();
    error MarketTraded(uint256 id);

    // ── Constants (fixed forever) ───────────────────────────────────────────

    uint16 public constant BPS = 10_000;
    /// The D3 thesis rake, 5% in total (register, "Thesis rake, final"). Its
    /// own names: the launchpad fee split's constants are a different rate.
    uint16 public constant SIGMA_RAKE_BPS = 300;
    uint16 public constant AUTHOR_RAKE_BPS = 100;
    uint16 public constant CREATOR_RAKE_BPS = 100;
    /// The founder's floor: the override never opens before resolvesAt + this
    /// (the stale-price rule's 24 hours). It opens at `overrideOpensAt`, which
    /// also waits out the market's exchange closure and, on an L2, the last
    /// evidence round's sequencer finality.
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
    /// The 24/5 feeds' weekly closure, Friday 20:00 ET to Sunday 20:00 ET. A
    /// Friday deadline's evidence window must span at least this much closure.
    uint256 public constant WEEKEND_CLOSURE = 48 hours;
    /// The most exchange closure one market's evidence window may span. A
    /// holiday Monday after a Friday deadline, or Good Friday after a Thursday
    /// one, is 72 hours; this leaves a day of room.
    uint256 public constant MAX_CLOSURE = 96 hours;
    /// MarketVoided reasons. 1 is the parimutuel spec's one-sided refund, which
    /// is not built (on the order book nothing is one-sided: an unfilled order
    /// comes back at the close); 2 is the override.
    uint8 public constant VOID_BY_OVERRIDE = 2;
    /// 3: the creator cancelled before any fill (cancelMarket).
    uint8 public constant VOID_BY_CANCEL = 3;
    /// Compiled bounds on the order book's limits (the limits are config).
    /// 64 a side matches the Solana escrow, whose book account is created in
    /// one allocation of at most 10,240 bytes (10,064 at 64), so both chains
    /// accept the same configs (THESIS-BOOK-SPEC.md, "Config").
    uint16 internal constant MAX_SIDE_CAP = 64;
    uint8 internal constant MAX_FILL_CAP = 32;
    /// The $1 floor under minTrade, on both chains, so no market runs with a
    /// dust minimum ("enforce a sane minimum order size", 2026-12-11).
    uint128 internal constant MIN_TRADE_FLOOR = 1_000_000;
    /// R12's bounds: rateMax 1–1,000 counted actions, rateWindow 1–3,600 s.
    uint16 internal constant MAX_RATE_MAX = 1_000;
    uint32 internal constant MAX_RATE_WINDOW = 3_600;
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
    /// it was created with (its close, deadline, evidence end and `minTrade`
    /// are stored on it), so a change applies to new markets only.
    struct Limits {
        /// resolvesAt - now, at creation: [minWindow, maxWindow].
        uint32 minWindow;
        uint32 maxWindow;
        /// Betting closes at least this long before resolvesAt.
        uint32 closeBuffer;
        /// The feed's latest round may be at most heartbeat + this old at
        /// creation (markets can still open over weekends and holidays).
        uint32 createExtraAge;
        /// resolvesAt must fall on a `sessionDays` weekday (bit 0 = Monday ...
        /// bit 4 = Friday; weekends are refused, the 24/5 feeds are closed),
        /// at or after `sessionOpen` and before `sessionClose`, seconds UTC.
        uint32 sessionOpen;
        uint32 sessionClose;
        uint8 sessionDays;
        /// |threshold - latest answer| must be at least this share of the
        /// latest answer.
        uint16 minDistanceBps;
        /// The seed amount the creator asks for, USDC base units, fee
        /// included: at least minSeed, at most maxSeed (0 = no cap). Stored
        /// as asked; the module pulls only the lock of the opening bid it
        /// buys.
        uint128 minSeed;
        uint128 maxSeed;
        /// The smallest trade, snapshotted per market for the pool to enforce:
        /// at least MIN_TRADE_FLOOR ($1). A full exit is exempt (R3.6).
        uint128 minTrade;
        /// The order book's limits (THESIS-BOOK-SPEC.md "Config"), copied onto
        /// each market by the module at creation: resting orders per book side,
        /// fills per instruction, and whether holders may sell before the
        /// deadline (decision B1; a void after any sale pays 50/50).
        uint16 sideCap;
        uint8 fillCap;
        bool sells;
        /// R12, also copied at creation: each key may make at most `rateMax`
        /// placements and cancels per market in a fixed window of
        /// `rateWindow` seconds (30 per 60 s by default).
        uint16 rateMax;
        uint32 rateWindow;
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
        /// Evidence must be written before this: resolvesAt + EVIDENCE_WINDOW
        /// plus the exchange closure that window spans.
        uint64 evidenceEnd;
        /// When the market became Resolved or Voided.
        uint64 settledAt;
        /// Feed units (the USD exit price x 10^decimals).
        uint128 threshold;
        /// The seed amount the creator asked for, stored at creation: the
        /// limits apply to it. The module sizes the seed order from it (whole
        /// lots, fee included) and pulls only that order's lock; the size and
        /// the USDC pulled are in the module's OrderPlaced and the core's
        /// StakeReceived.
        uint128 seed;
        uint128 minTrade;
        uint128 settlePrice;
        // ── Custody: USDC attributable to this market, held rake legs included ──
        uint128 held;
        uint128 heldSigma;
        uint128 heldAuthor;
        uint128 heldCreator;
        uint80 settleRoundId;
        /// `updatedAt` of the settling round.
        uint64 settleRoundUpdatedAt;
    }

    // ── State ───────────────────────────────────────────────────────────────
    // Private, every variable: the pool module inherits this contract, and a
    // public or internal variable is one it could assign. Each keeps its old
    // name as an external getter below, so the ABI is unchanged.

    IERC20 public immutable usdc;
    /// The L2 sequencer-uptime feed; zero on an L1.
    address public immutable sequencerUptimeFeed;

    address private _authority;
    address private _pendingAuthority;
    /// The only key that can void a market that has traded, and only
    /// through overrideVoid (the creator's cancelMarket voids only a market
    /// with no fill).
    address private _overrideKey;
    address private _pendingOverrideKey;
    address private _treasury;
    bool private _paused;
    uint256 private _marketCount;
    /// Every USDC unit this contract owes: the markets' `held` plus every
    /// unwithdrawn fee credit. The USDC balance never falls below it.
    uint256 private _totalHeld;
    mapping(bytes32 => uint256) private _timelockEta;
    mapping(address => uint256) private _feesOwed;
    mapping(address => FeedConfig) private _feeds;
    Limits private _limits;
    mapping(uint256 => Market) private _markets;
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
        uint64 evidenceEnd,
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
    /// The held legs credited to their payees: at resolution, and at a void
    /// (the rake is always collected, THESIS-BOOK-SPEC.md R10).
    event RakeReleased(
        uint256 indexed id,
        address treasury,
        uint256 sigmaRake,
        uint256 authorRake,
        uint256 creatorRake
    );
    event PayoutClaimed(uint256 indexed id, address indexed owner, address caller, uint256 amount);
    event RefundClaimed(uint256 indexed id, address indexed owner, address caller, uint256 amount);
    /// Money a module pays out of a market outside claim and refund: a
    /// cancelled order's lock, a seller's proceeds, a withdrawn credit.
    event PaidOut(uint256 indexed id, address indexed to, uint256 amount);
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

    /// Every entry point that moves money, the pool module's included, runs
    /// under this lock: the seam's `_pullStake` and `_accrueRake` refuse to
    /// run outside it.
    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyAuthority() {
        if (msg.sender != _authority) revert NotAuthority();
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
        _authority = authority_;
        _overrideKey = overrideKey_;
        _treasury = treasury_;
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
    /// @param closureSeconds The exchange closure inside the 24-hour evidence
    ///                   window, from the create route's NYSE calendar: the
    ///                   evidence end is resolvesAt + 24 h + this, so the
    ///                   window holds 24 hours of the feed's session
    ///                   (THESIS-RESOLUTION-SPEC decision 5). 0 on a plain
    ///                   Monday to Thursday; at least WEEKEND_CLOSURE on a
    ///                   Friday; plus any holiday; at most MAX_CLOSURE. It never
    ///                   changes which round settles, only how long the
    ///                   override waits.
    /// @param author     The thesis author, credited the author leg. Equal to
    ///                   msg.sender in the toast flow; that one address then
    ///                   takes both 1% legs.
    /// @param seed       The seed amount the creator asks for, in USDC: the
    ///                   limits apply to it, and it is recorded as asked. The
    ///                   module sizes the opening YES bid from it (whole lots,
    ///                   fee included) and pulls only that order's lock from
    ///                   msg.sender; StakeReceived and the module's OrderPlaced
    ///                   carry what was taken.
    /// @param seedPrice  The seed's price in whole cents (1-99); the app sends
    ///                   50 ("the market opens at fifty-fifty"). The module
    ///                   checks the range.
    function createMarket(
        address feed,
        bool above,
        uint256 threshold,
        uint64 closeAt,
        uint64 resolvesAt,
        uint256 closureSeconds,
        address author,
        uint256 seed,
        uint8 seedPrice
    ) external nonReentrant returns (uint256 id) {
        if (_paused) revert Paused();
        if (author == address(0)) revert ZeroAddress();
        FeedConfig memory fc = _feeds[feed];
        if (!fc.enabled) revert FeedNotEnabled(feed);
        Limits memory l = _limits;
        _checkTerms(l, threshold, closeAt, resolvesAt, closureSeconds, seed);
        if (sequencerUptimeFeed != address(0)) {
            SigmaChainlinkRound.requireSequencerUp(sequencerUptimeFeed);
        }
        (uint80 refRoundId, uint256 refPrice) = _referenceRound(feed, fc, l);
        uint256 gap = threshold > refPrice ? threshold - refPrice : refPrice - threshold;
        if (gap * BPS < uint256(l.minDistanceBps) * refPrice) {
            revert ThresholdTooClose(threshold, refPrice);
        }

        id = ++_marketCount;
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
        // closureSeconds <= MAX_CLOSURE, so this fits easily.
        m.evidenceEnd = uint64(uint256(resolvesAt) + EVIDENCE_WINDOW + closureSeconds);
        m.threshold = uint128(threshold);
        m.seed = uint128(seed);
        m.minTrade = l.minTrade;
        _emitCreated(id, m, refRoundId, refPrice);

        _poolOpen(id, msg.sender, seed, seedPrice, l);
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
        // returns zero. The cap is clamped to what the market holds and the
        // rake is computed without intermediate overflow, so no base the pool
        // returns can make a provable market unresolvable. The hook itself
        // must never revert (a seam rule).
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
    ///         only, from `overrideOpensAt(id)` (exactly then included). It
    ///         names no outcome and no price, moves no stake, and cannot touch
    ///         a Resolved market. Never paused. The held legs are credited to
    ///         their payees exactly as on resolution: the rake is always
    ///         collected, and the refunds never include it (R10).
    function overrideVoid(uint256 id) external nonReentrant {
        if (msg.sender != _overrideKey) revert NotOverrideKey();
        Market storage m = _openMarket(id);
        uint256 opensAt = _overrideOpensAt(m);
        if (block.timestamp < opensAt) revert OverrideTooEarly(opensAt);
        m.status = Status.Voided;
        m.voidReason = VOID_BY_OVERRIDE;
        m.settledAt = uint64(block.timestamp);
        emit MarketVoided(id, VOID_BY_OVERRIDE, block.timestamp);
        _releaseRake(id, m);
    }

    /// @notice When the override opens for market `id`: its evidence end, plus
    ///         SEQUENCER_FINALITY on an L2, so every round the evidence window
    ///         admits is provable before the void can run. Never before
    ///         resolvesAt + OVERRIDE_DELAY. The keeper escalates from here.
    function overrideOpensAt(uint256 id) external view returns (uint256) {
        Market storage m = _markets[id];
        if (m.status == Status.None) revert MarketNotFound(id);
        return _overrideOpensAt(m);
    }

    /// @notice The creator ends an Open market that has had no fill
    ///         (THESIS-BOOK-SPEC.md R8): it becomes Voided (reason 3), no
    ///         oracle is read, and the module's close and refund paths return
    ///         every resting order, the seed included. Never paused. Like
    ///         every void it collects the held legs (R10); with no fill there
    ///         are none on the order book.
    function cancelMarket(uint256 id) external nonReentrant {
        Market storage m = _openMarket(id);
        if (msg.sender != m.creator) revert NotCreator();
        if (!_poolCancellable(id)) revert MarketTraded(id);
        m.status = Status.Voided;
        m.voidReason = VOID_BY_CANCEL;
        m.settledAt = uint64(block.timestamp);
        emit MarketVoided(id, VOID_BY_CANCEL, block.timestamp);
        _releaseRake(id, m);
    }

    // ── Claims, refunds, fees (pull, never paused) ──────────────────────────

    function claim(uint256 id) external returns (uint256) {
        return claimFor(id, msg.sender);
    }

    /// @notice Pay `owner` what the pool says its position won. Anyone may
    ///         call it (a keeper can return winnings); only `owner` is paid.
    function claimFor(uint256 id, address owner) public nonReentrant returns (uint256 amount) {
        _checkOwner(owner);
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
        _checkOwner(owner);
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
        amount = _feesOwed[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        _feesOwed[msg.sender] = 0;
        _totalHeld -= amount;
        SigmaQuoteTransfer.push(address(usdc), to, amount);
        emit FeesWithdrawn(msg.sender, to, amount);
    }

    /// @notice Credit USDC sent here outside any market (balance above
    ///         totalHeld) to the treasury's fee balance. Anyone may call it.
    function sweepExcess() external nonReentrant returns (uint256 excess) {
        uint256 balance = usdc.balanceOf(address(this));
        if (balance <= _totalHeld) revert NothingToSweep();
        excess = balance - _totalHeld;
        _totalHeld = balance;
        address t = _treasury;
        _feesOwed[t] += excess;
        emit ExcessSwept(t, excess);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function getMarket(uint256 id) external view returns (Market memory) {
        return _markets[id];
    }

    function getLimits() external view returns (Limits memory) {
        return _limits;
    }

    function authority() external view returns (address) {
        return _authority;
    }

    function pendingAuthority() external view returns (address) {
        return _pendingAuthority;
    }

    function overrideKey() external view returns (address) {
        return _overrideKey;
    }

    function pendingOverrideKey() external view returns (address) {
        return _pendingOverrideKey;
    }

    function treasury() external view returns (address) {
        return _treasury;
    }

    function paused() external view returns (bool) {
        return _paused;
    }

    function marketCount() external view returns (uint256) {
        return _marketCount;
    }

    /// @notice Every USDC unit this contract owes: the markets' `held` plus
    ///         every unwithdrawn fee credit.
    function totalHeld() external view returns (uint256) {
        return _totalHeld;
    }

    function timelockEta(bytes32 opId) external view returns (uint256) {
        return _timelockEta[opId];
    }

    function feesOwed(address account) external view returns (uint256) {
        return _feesOwed[account];
    }

    function feeds(address feed)
        external
        view
        returns (bool enabled, uint8 decimals, uint32 heartbeat)
    {
        FeedConfig memory f = _feeds[feed];
        return (f.enabled, f.decimals, f.heartbeat);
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
        _paused = paused_;
        emit PausedSet(paused_);
    }

    /// @notice Halt `feed` at once (a Chainlink retirement notice, say;
    ///         THESIS-BOOK-SPEC.md "The feed halt"): no new markets on it, and
    ///         no new buys on its live markets (the module refuses them with
    ///         FeedHalted). Sells, cancels, resting orders, the crank,
    ///         resolution, claims and refunds go on, so holders can exit on the
    ///         book before the close. Re-enabling is setFeed, timelocked.
    function disableFeed(address feed) external onlyAuthority {
        if (!_feeds[feed].enabled) revert FeedNotEnabled(feed);
        _feeds[feed].enabled = false;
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
        uint256 queued = _timelockEta[opId];
        if (queued != 0 && block.timestamp <= queued + TIMELOCK_GRACE_PERIOD) {
            revert TimelockAlreadyQueued();
        }
        uint256 eta = block.timestamp + TIMELOCK_DELAY;
        _timelockEta[opId] = eta;
        emit AdminScheduled(opId, data, eta);
    }

    function executeAdmin(bytes calldata data) external onlyAuthority {
        bytes32 opId = keccak256(data);
        uint256 eta = _timelockEta[opId];
        if (eta == 0) revert TimelockNotQueued();
        if (block.timestamp < eta) revert TimelockNotReady();
        if (block.timestamp > eta + TIMELOCK_GRACE_PERIOD) revert TimelockExpired();
        delete _timelockEta[opId];
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        emit AdminExecuted(opId, data);
    }

    function cancelAdmin(bytes32 opId) external onlyAuthority {
        if (_timelockEta[opId] == 0) revert TimelockNotQueued();
        delete _timelockEta[opId];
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
        _treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    /// @notice Step one of two: propose the next authority. TIMELOCKED.
    function transferAuthority(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        _pendingAuthority = next;
        emit AuthorityProposed(next);
    }

    /// @notice Step two: the proposed authority accepts.
    function acceptAuthority() external {
        if (msg.sender != _pendingAuthority || msg.sender == address(0)) {
            revert NotPendingAuthority();
        }
        emit AuthorityTransferred(_authority, msg.sender);
        _authority = msg.sender;
        _pendingAuthority = address(0);
    }

    /// @notice Step one of two: propose the next override key. TIMELOCKED.
    function proposeOverrideKey(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        _pendingOverrideKey = next;
        emit OverrideKeyProposed(next);
    }

    /// @notice Step two: the proposed override key accepts.
    function acceptOverrideKey() external {
        if (msg.sender != _pendingOverrideKey || msg.sender == address(0)) {
            revert NotPendingOverrideKey();
        }
        emit OverrideKeyTransferred(_overrideKey, msg.sender);
        _overrideKey = msg.sender;
        _pendingOverrideKey = address(0);
    }

    // ── THE POOL SEAM ───────────────────────────────────────────────────────
    //
    // The module (the order book, THESIS-BOOK-SPEC.md) is a contract that
    // inherits this one and implements the hooks below. It owns positions,
    // prices and the payout and refund math; this contract owns the lifecycle,
    // the custody and the rake. What the core enforces, whatever the pool does:
    //   · The pool cannot write core state: every variable above is private,
    //     and it reads a market only as a memory copy (`_market`,
    //     `_tradableMarket`). Every Market write is the core's.
    //   · `_pullStake`, the only way money comes in, applies the trading gate
    //     itself (not paused, Open, before closeAt), and `_pullStake` and
    //     `_accrueRake` refuse to run outside a `nonReentrant` entry point.
    //   · Every payout comes from the market's own `held`, so a pool that
    //     over-promises reverts on its own market only.
    // The rules the pool must keep (its review gate, verify:thesis-escrow when
    // it is written, pins them):
    //   · Every entry point that moves money is `nonReentrant`. A trade calls
    //     `_tradableMarket(id)` for its terms (`minTrade`, which the pool
    //     enforces), pulls only through `_pullStake`, and charges any
    //     per-trade rake only through `_accrueRake`.
    //   · A buy on a market whose feed is halted (`_feedHalted(feed)`, set at
    //     once by disableFeed) is refused; sells, cancels and the rest go on
    //     (THESIS-BOOK-SPEC.md "The feed halt").
    //   · It moves no USDC out itself (no transfer, safeTransfer or
    //     SigmaQuoteTransfer.push): claims, refunds and fee withdrawals are
    //     this contract's, and they are never paused. Money it owes outside
    //     claim and refund (a cancelled order's lock, a seller's proceeds, a
    //     withdrawn credit) leaves only through `_payOut`, from that market's
    //     own `held`, never its held rake.
    //   · `_poolPayout` and `_poolRefund` return an owner's amount once and
    //     mark it paid.
    //   · `_poolSettlementRake` never reverts: resolve calls it, and a revert
    //     there would hold a provable market until the override.
    //   · On Resolved and on Voided alike, the held legs are credited to the
    //     payees and leave `held` (the rake is always collected, R10), so a
    //     void's refunds never include the rake.
    // The seed is stored at creation (Market.seed) and not moved here: the
    // module's `_poolOpen` sizes the opening YES bid from it and pulls that
    // order's lock (never more than the amount asked), with `_pullStake`.

    /// Called at the end of createMarket, with the market stored and Open,
    /// under the lock. `l` is the limits createMarket checked the terms
    /// against, for the module to copy what it needs onto the market.
    function _poolOpen(uint256 id, address creator, uint256 seed, uint8 seedPrice, Limits memory l)
        internal
        virtual;

    /// Called by cancelMarket: true while the market has had no fill, so the
    /// creator may still end it. Must never revert.
    function _poolCancellable(uint256 id) internal view virtual returns (bool);

    /// Called by resolve once the outcome is known, before the rake is
    /// credited. Returns the base the 5% is charged on at settlement and a cap
    /// on the rake (the accepted default: the losing side, legs scaled pro
    /// rata). A pool that rakes per trade returns (0, 0). Must never revert.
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

    /// @dev For the pool's trade paths: a copy of the market, or a revert if
    ///      it is not tradable now (paused, not Open, or at or after closeAt).
    function _tradableMarket(uint256 id) internal view returns (Market memory) {
        return _tradable(id);
    }

    /// @dev A copy of market `id` (all zeros, status None, if it does not
    ///      exist). Read-only by construction.
    function _market(uint256 id) internal view returns (Market memory) {
        return _markets[id];
    }

    /// @dev True while `feed` is disabled: its live markets take no new buys
    ///      ("The feed halt"). It takes effect at once with disableFeed and
    ///      ends only when setFeed, through the timelock, enables it again.
    function _feedHalted(address feed) internal view returns (bool) {
        return !_feeds[feed].enabled;
    }

    /// @dev Pull exactly `amount` USDC from `from` into market `id`, inside
    ///      the trading gate and the lock. Fee-on-transfer and short
    ///      deliveries revert (SigmaQuoteTransfer.pullExact).
    function _pullStake(uint256 id, address from, uint256 amount) internal {
        _requireLock();
        Market storage m = _tradable(id);
        SigmaQuoteTransfer.pullExact(address(usdc), from, amount);
        m.held = (uint256(m.held) + amount).toUint128();
        _totalHeld += amount;
        emit StakeReceived(id, from, amount);
    }

    /// @dev Pay `amount` of market `id`'s own money to `to`, in any status,
    ///      inside the lock and never paused: a module's way to return a
    ///      cancelled order's lock, pay a seller, or pay out a credit. It can
    ///      never touch the held rake legs, so it can never pay one market's
    ///      fees or another market's money.
    function _payOut(uint256 id, address to, uint256 amount) internal {
        _requireLock();
        _checkOwner(to);
        Market storage m = _markets[id];
        if (m.status == Status.None) revert MarketNotFound(id);
        _payFromMarket(id, m, to, amount);
        emit PaidOut(id, to, amount);
    }

    /// @dev Charge the market's snapshotted rake on `base`, capped at `cap`, and
    ///      hold the legs on the market until it settles. The total rounds up
    ///      (house rule: no charge is fee-free) with no intermediate overflow;
    ///      the author and creator legs round down and Sigma's takes the dust.
    ///      Open markets only, inside the lock, and the legs can never exceed
    ///      what the market holds.
    function _accrueRake(uint256 id, uint256 base, uint256 cap) internal returns (uint256 rake) {
        _requireLock();
        Market storage m = _openMarket(id);
        uint256 totalBps = uint256(m.sigmaBps) + m.authorBps + m.creatorBps;
        rake = Math.mulDiv(base, totalBps, BPS, Math.Rounding.Ceil);
        if (rake > cap) rake = cap;
        if (rake == 0) return 0;
        uint256 room = uint256(m.held) - m.heldSigma - m.heldAuthor - m.heldCreator;
        if (rake > room) revert RakeExceedsHeld(id);
        // rake <= room <= held < 2^128 from here, so nothing below overflows.
        uint256 authorLeg = (rake * m.authorBps) / totalBps;
        uint256 creatorLeg = (rake * m.creatorBps) / totalBps;
        uint256 sigmaLeg = rake - authorLeg - creatorLeg;
        m.heldSigma = uint128(m.heldSigma + sigmaLeg);
        m.heldAuthor = uint128(m.heldAuthor + authorLeg);
        m.heldCreator = uint128(m.heldCreator + creatorLeg);
        emit RakeAccrued(id, base, sigmaLeg, authorLeg, creatorLeg);
    }

    // ── Internals ───────────────────────────────────────────────────────────

    function _requireLock() private view {
        if (_lock != 2) revert LockNotHeld();
    }

    function _checkOwner(address owner) private view {
        if (owner == address(0)) revert ZeroAddress();
        if (owner == address(this)) revert OwnerIsEscrow();
    }

    function _openMarket(uint256 id) private view returns (Market storage m) {
        m = _markets[id];
        if (m.status != Status.Open) {
            if (m.status == Status.None) revert MarketNotFound(id);
            revert MarketNotOpen(id);
        }
    }

    function _tradable(uint256 id) private view returns (Market storage m) {
        if (_paused) revert Paused();
        m = _openMarket(id);
        if (block.timestamp >= m.closeAt) revert TradingClosed(id);
    }

    /// The evidence end, plus SEQUENCER_FINALITY on an L2: a round written in
    /// the last second of the window is provable only that long after it
    /// landed, and the override must not beat it. evidenceEnd is at least
    /// resolvesAt + EVIDENCE_WINDOW by construction; the floor below states the
    /// founder's rule in code all the same.
    function _overrideOpensAt(Market storage m) private view returns (uint256 opensAt) {
        opensAt = m.evidenceEnd;
        if (sequencerUptimeFeed != address(0)) opensAt += SEQUENCER_FINALITY;
        uint256 floor = uint256(m.resolvesAt) + OVERRIDE_DELAY;
        if (opensAt < floor) opensAt = floor;
    }

    /// The one place resolve and previewResolve get their round: not before
    /// the deadline, then the rule itself. On an L2 the rule reads the
    /// sequencer where the round landed; the current status is never read
    /// here (SigmaChainlinkRound's docs say why).
    function _settlementEvidence(Market storage m, uint80 roundId, uint80 uptimeRoundId)
        private
        view
        returns (SigmaChainlinkRound.Evidence memory)
    {
        if (block.timestamp < m.resolvesAt) revert TooEarlyToResolve(m.resolvesAt);
        return SigmaChainlinkRound.firstUsableRound(
            m.feed,
            m.phaseId,
            m.resolvesAt,
            m.evidenceEnd,
            sequencerUptimeFeed,
            roundId,
            uptimeRoundId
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
        uint256 closureSeconds,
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
        // A Friday deadline's 24 hours run into the weekly closure; the create
        // route adds any holiday on top, from the exchange calendar.
        uint256 minClosure = SigmaTradingHours.weekdayUtc(resolvesAt) == SigmaTradingHours.FRIDAY
            ? WEEKEND_CLOSURE
            : 0;
        if (closureSeconds < minClosure) revert ClosureTooShort(closureSeconds, minClosure);
        if (closureSeconds > MAX_CLOSURE) revert ClosureTooLong(closureSeconds, MAX_CLOSURE);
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
        _feeds[feed] = FeedConfig({enabled: true, decimals: decimals_, heartbeat: heartbeat});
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
        // Monday to Friday only: the 24/5 feeds publish nothing at weekends,
        // and the evidence window's closure rule assumes their week.
        if (l.sessionDays == 0 || (l.sessionDays & ~SigmaTradingHours.MONDAY_TO_FRIDAY) != 0) {
            revert InvalidLimits();
        }
        if (l.minDistanceBps > MAX_DISTANCE_BPS) revert InvalidLimits();
        if (l.minSeed == 0 || (l.maxSeed != 0 && l.maxSeed < l.minSeed)) revert InvalidLimits();
        if (l.minTrade < MIN_TRADE_FLOOR) revert InvalidLimits();
        if (l.sideCap == 0 || l.sideCap > MAX_SIDE_CAP) revert InvalidLimits();
        if (l.fillCap == 0 || l.fillCap > MAX_FILL_CAP) revert InvalidLimits();
        if (l.rateMax == 0 || l.rateMax > MAX_RATE_MAX) revert InvalidLimits();
        if (l.rateWindow == 0 || l.rateWindow > MAX_RATE_WINDOW) revert InvalidLimits();
    }

    function _payFromMarket(uint256 id, Market storage m, address to, uint256 amount) private {
        uint256 free = uint256(m.held) - m.heldSigma - m.heldAuthor - m.heldCreator;
        if (amount > free) revert MarketUnderfunded(id);
        m.held = uint128(uint256(m.held) - amount);
        _totalHeld -= amount;
        SigmaQuoteTransfer.push(address(usdc), to, amount);
    }

    /// Credit the held legs, at resolution and at every void alike (R10: the
    /// rake is always collected): Sigma's to the treasury of the moment, the
    /// author and creator legs to the market's own author and creator. They
    /// leave the market's `held` and stay in `totalHeld` until withdrawn.
    function _releaseRake(uint256 id, Market storage m) private {
        uint256 s = m.heldSigma;
        uint256 a = m.heldAuthor;
        uint256 c = m.heldCreator;
        if (s + a + c == 0) return;
        address t = _treasury;
        m.held = uint128(uint256(m.held) - s - a - c);
        m.heldSigma = 0;
        m.heldAuthor = 0;
        m.heldCreator = 0;
        if (s != 0) _feesOwed[t] += s;
        if (a != 0) _feesOwed[m.author] += a;
        if (c != 0) _feesOwed[m.creator] += c;
        emit RakeReleased(id, t, s, a, c);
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
            m.evidenceEnd,
            m.sigmaBps,
            m.authorBps,
            m.creatorBps,
            m.minTrade,
            m.seed
        );
    }
}
