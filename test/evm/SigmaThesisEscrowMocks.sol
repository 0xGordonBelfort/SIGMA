// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaChainlinkRound} from "../../contracts/evm/SigmaChainlinkRound.sol";

/// A Chainlink data-feed PROXY, modelled the way OP Mainnet's equity proxies
/// behave (read on chain 2026-12-11, see SigmaThesisEscrowFork.t.sol):
///   · round ids are `(phaseId << 64) | aggregatorRoundId`, and every phase is
///     its own aggregator whose round ids start at 1;
///   · an id the phase's aggregator has not written answers zeros (OCR), or
///     reverts when `missingReverts` is set (the uptime feed's NoDataPresent);
///   · a phase with no aggregator reverts;
///   · `latestRoundData` serves the CURRENT phase only, and reverts once the
///     feed is shut down (`latestReverts`).
/// It doubles as the sequencer-uptime feed: answer 0 = up, 1 = down,
/// `startedAt` = when the status changed.
contract MockThesisFeed {
    struct StoredRound {
        int256 answer;
        uint256 startedAt;
        uint256 updatedAt;
        bool missing;
    }

    uint8 public decimals;
    string public description;
    uint16 public phaseId = 1;
    bool public latestReverts;
    bool public missingReverts;
    mapping(uint16 => bool) public phaseExists;
    mapping(uint16 => StoredRound[]) internal _rounds;

    constructor(uint8 decimals_, string memory description_) {
        decimals = decimals_;
        description = description_;
        phaseExists[1] = true;
    }

    function setDecimals(uint8 d) external {
        decimals = d;
    }

    function setLatestReverts(bool v) external {
        latestReverts = v;
    }

    function setMissingReverts(bool v) external {
        missingReverts = v;
    }

    /// The proxy is pointed at phase `p` (an aggregator upgrade).
    function setPhase(uint16 p) external {
        phaseExists[p] = true;
        phaseId = p;
    }

    /// An aggregator exists for phase `p` without the proxy pointing at it.
    function addPhase(uint16 p) external {
        phaseExists[p] = true;
    }

    function roundCount(uint16 p) external view returns (uint256) {
        return _rounds[p].length;
    }

    /// Append a round to phase `p`'s aggregator. Returns its proxy round id.
    function pushTo(uint16 p, int256 answer, uint256 startedAt, uint256 updatedAt)
        public
        returns (uint80 id)
    {
        require(phaseExists[p], "MockThesisFeed: no such phase");
        _rounds[p].push(
            StoredRound({
                answer: answer, startedAt: startedAt, updatedAt: updatedAt, missing: false
            })
        );
        id = SigmaChainlinkRound.roundIdOf(p, uint64(_rounds[p].length));
    }

    /// Append to the current phase, observed and landed at `updatedAt`.
    function push(int256 answer, uint256 updatedAt) external returns (uint80) {
        return pushTo(phaseId, answer, updatedAt, updatedAt);
    }

    /// Make a written id unreadable (a gap in the aggregator's ids).
    function setMissing(uint80 id, bool m) external {
        _rounds[uint16(id >> 64)][uint64(id) - 1].missing = m;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!latestReverts, "MockThesisFeed: shut down");
        StoredRound[] storage rs = _rounds[phaseId];
        uint80 id = SigmaChainlinkRound.roundIdOf(phaseId, uint64(rs.length));
        if (rs.length == 0) return (id, 0, 0, 0, id);
        StoredRound storage r = rs[rs.length - 1];
        return (id, r.answer, r.startedAt, r.updatedAt, id);
    }

    function getRoundData(uint80 id)
        external
        view
        returns (uint80, int256, uint256, uint256, uint80)
    {
        uint16 p = uint16(id >> 64);
        require(phaseExists[p], "MockThesisFeed: no aggregator for phase");
        uint64 agg = uint64(id);
        StoredRound[] storage rs = _rounds[p];
        if (agg == 0 || agg > rs.length || rs[agg - 1].missing) {
            require(!missingReverts, "MockThesisFeed: no data present");
            return (id, 0, 0, 0, id);
        }
        StoredRound storage r = rs[agg - 1];
        return (id, r.answer, r.startedAt, r.updatedAt, id);
    }
}

/// Six-decimal USDC with the three behaviours the custody tests need: a fee on
/// transfer (pullExact must refuse it), a blacklist (a frozen payee must block
/// no one else), and a re-entry hook fired on transfer (the lock must hold).
contract MockThesisUSDC is ERC20 {
    uint256 public transferFeeBps;
    mapping(address => bool) public blacklisted;
    address public reenterTarget;
    bytes public reenterData;

    constructor() ERC20("Mock USD Coin", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setTransferFeeBps(uint256 bps) external {
        transferFeeBps = bps;
    }

    function setBlacklisted(address who, bool v) external {
        blacklisted[who] = v;
    }

    function setReenter(address target, bytes calldata data) external {
        reenterTarget = target;
        reenterData = data;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blacklisted[from] && !blacklisted[to], "MockThesisUSDC: blacklisted");
        if (transferFeeBps != 0 && from != address(0) && to != address(0)) {
            uint256 fee = (value * transferFeeBps) / 10_000;
            super._update(from, address(0xFEE), fee);
            value -= fee;
        }
        super._update(from, to, value);
        if (reenterTarget != address(0) && from != address(0)) {
            address target = reenterTarget;
            reenterTarget = address(0);
            (bool ok, bytes memory ret) = target.call(reenterData);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
    }
}

/// The escrow with a stand-in pool. NOT a pool design: no pot, no prices. It
/// records what the seam hands it and lets a test drive the seam the way a
/// module does (the order book, SigmaThesisMarkets, is the real one): trades
/// through `_tradableMarket` + `_feedHalted` + `_pullStake` + `_accrueRake`,
/// a settlement rake base and cap, and owed amounts that the escrow's own
/// claim and refund paths pay out.
contract ThesisEscrowHarness is SigmaThesisEscrow {
    mapping(uint256 => uint256) public openedSeed;
    mapping(uint256 => address) public openedBy;
    mapping(uint256 => uint256) public settleBase;
    mapping(uint256 => uint256) public settleCap;
    mapping(uint256 => mapping(address => uint256)) public stakeOf;
    mapping(uint256 => mapping(address => uint256)) public winningsOf;
    bool public pullSeed;
    mapping(uint256 => bool) public traded;

    constructor(
        address authority_,
        address overrideKey_,
        address treasury_,
        address usdc_,
        address sequencerUptimeFeed_,
        Limits memory limits_,
        FeedInit[] memory feeds_
    )
        SigmaThesisEscrow(
            authority_, overrideKey_, treasury_, usdc_, sequencerUptimeFeed_, limits_, feeds_
        )
    {}

    // ── The four hooks ──

    function _poolOpen(uint256 id, address creator, uint256 seed, uint8, Limits memory)
        internal
        override
    {
        openedSeed[id] = seed;
        openedBy[id] = creator;
        if (pullSeed) {
            _pullStake(id, creator, seed);
            stakeOf[id][creator] += seed;
        }
    }

    function _poolCancellable(uint256 id) internal view override returns (bool) {
        return !traded[id];
    }

    function _poolSettlementRake(uint256 id, Outcome)
        internal
        view
        override
        returns (uint256, uint256)
    {
        return (settleBase[id], settleCap[id]);
    }

    function _poolPayout(uint256 id, address owner, Outcome)
        internal
        override
        returns (uint256 amount)
    {
        amount = winningsOf[id][owner];
        winningsOf[id][owner] = 0;
    }

    function _poolRefund(uint256 id, address owner) internal override returns (uint256 amount) {
        amount = stakeOf[id][owner];
        stakeOf[id][owner] = 0;
    }

    // ── Test drivers ──

    /// A module paying out of an Open market (a cancel, a seller, a credit).
    function payOut(uint256 id, address to, uint256 amount) external nonReentrant {
        _payOut(id, to, amount);
    }

    function payOutUnlocked(uint256 id, address to, uint256 amount) external {
        _payOut(id, to, amount);
    }

    function setTraded(uint256 id, bool v) external {
        traded[id] = v;
    }

    function setPullSeed(bool v) external {
        pullSeed = v;
    }

    /// A buy as a module makes one: under the lock, gated, refused while the
    /// market's feed is halted (the seam's rule, THESIS-BOOK-SPEC.md "The
    /// feed halt"), pulled exactly, raked per trade. The rake is collected
    /// whatever happens, a void included (R10), so the stake a void refunds
    /// is what was pulled net of it.
    function trade(uint256 id, uint256 amount, uint256 rakeBase)
        external
        nonReentrant
        returns (uint256 rake)
    {
        Market memory m = _tradableMarket(id);
        require(amount >= m.minTrade, "harness: below minTrade");
        require(!_feedHalted(m.feed), "harness: feed halted");
        _pullStake(id, msg.sender, amount);
        rake = _accrueRake(id, rakeBase, type(uint256).max);
        // A stand-in may rake more than this trade pulled (another key's
        // money covers it); its stake then refunds nothing.
        stakeOf[id][msg.sender] += amount > rake ? amount - rake : 0;
    }

    /// The core's per-fill rake hook on its own, under the lock: what the
    /// book's escrow calls with a fill's value and its cumulative increment.
    function accrue(uint256 id, uint256 base, uint256 cap) external nonReentrant returns (uint256) {
        return _accrueRake(id, base, cap);
    }

    /// What a module reads for a market's buys: its feed's halt.
    function feedHalted(uint256 id) external view returns (bool) {
        return _feedHalted(_market(id).feed);
    }

    /// A pool path that forgets `_tradableMarket`: the core's own gate in
    /// `_pullStake` must still refuse it while paused, after closeAt, or once
    /// the market is no longer Open.
    function pullUngated(uint256 id, uint256 amount) external nonReentrant {
        _pullStake(id, msg.sender, amount);
        stakeOf[id][msg.sender] += amount;
    }

    /// A pool entry point that forgets `nonReentrant`: both money paths of the
    /// seam must refuse to run.
    function pullUnlocked(uint256 id, uint256 amount) external {
        _pullStake(id, msg.sender, amount);
    }

    function accrueUnlocked(uint256 id, uint256 base) external returns (uint256) {
        return _accrueRake(id, base, type(uint256).max);
    }

    /// What the pool sees of a market: a copy, never a storage handle.
    function marketCopy(uint256 id) external view returns (Market memory) {
        return _market(id);
    }

    function setSettlementRake(uint256 id, uint256 base, uint256 cap) external {
        settleBase[id] = base;
        settleCap[id] = cap;
    }

    function setWinnings(uint256 id, address owner, uint256 amount) external {
        winningsOf[id][owner] = amount;
    }
}

/// The settlement rule on its own, for the property test and the fork proof:
/// the same internal library function the escrow's resolve calls.
contract ThesisRoundHarness {
    /// The rule with a plain 24-hour evidence window (no exchange closure).
    function firstUsableRound(
        address feed,
        uint16 phaseId,
        uint256 deadline,
        address uptimeFeed,
        uint80 roundId,
        uint80 uptimeRoundId
    ) external view returns (SigmaChainlinkRound.Evidence memory) {
        return SigmaChainlinkRound.firstUsableRound(
            feed,
            phaseId,
            deadline,
            deadline + SigmaChainlinkRound.EVIDENCE_WINDOW,
            uptimeFeed,
            roundId,
            uptimeRoundId
        );
    }

    /// The rule with an explicit evidence end (a closure-extended window).
    function firstUsableRoundUntil(
        address feed,
        uint16 phaseId,
        uint256 deadline,
        uint256 evidenceEnd,
        address uptimeFeed,
        uint80 roundId,
        uint80 uptimeRoundId
    ) external view returns (SigmaChainlinkRound.Evidence memory) {
        return SigmaChainlinkRound.firstUsableRound(
            feed, phaseId, deadline, evidenceEnd, uptimeFeed, roundId, uptimeRoundId
        );
    }

    function readRound(address feed, uint80 roundId)
        external
        view
        returns (SigmaChainlinkRound.Round memory)
    {
        return SigmaChainlinkRound.readRound(feed, roundId);
    }

    function requireSequencerUp(address uptimeFeed) external view {
        SigmaChainlinkRound.requireSequencerUp(uptimeFeed);
    }
}
