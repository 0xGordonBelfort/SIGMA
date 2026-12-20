// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {CommonBase} from "forge-std/Base.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaChainlinkRound} from "../../contracts/evm/SigmaChainlinkRound.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {MockThesisFeed, MockThesisUSDC, ThesisEscrowHarness} from "./SigmaThesisEscrowMocks.sol";

/// Drives the escrow (through the stand-in pool) the way the world will, in
/// random order: markets created on weekdays (Fridays with their weekend
/// closure), traded with per-trade rake, given settlement rake bases (huge ones
/// included), resolved on the first usable round, voided by the override,
/// claimed, refunded, fees withdrawn, paused and unpaused, stray USDC sent and
/// swept, while time moves and the feed writes rounds, bad prints included.
///
/// It also records every time one of the founder's liveness rules is broken:
/// a provable round that fails to settle, an override that runs early or
/// while a valid round is still undeliverable, an open override, refund or
/// claim that fails.
contract ThesisEscrowHandler is CommonBase, StdUtils {
    uint256 internal constant MAX_MARKETS = 10;

    ThesisEscrowHarness public immutable esc;
    MockThesisFeed public immutable feed;
    MockThesisUSDC public immutable usdc;
    address public immutable authority;
    address public immutable overrideKey;
    address public immutable treasury;
    uint80 public immutable upRound;

    address[4] internal _actors;
    uint256[] internal _ids;
    mapping(uint256 => uint8) internal _lastStatus;

    // Ghosts.
    uint256 public strayUnswept;
    bool public statusRegressed;
    bool public provableResolveFailed;
    bool public overrideBeforeOpen;
    bool public overrideBeatUndeliverableRound;
    bool public openOverrideFailed;
    bool public refundFailed;
    bool public claimFailed;
    uint256 public created;
    uint256 public resolved;
    uint256 public voided;

    constructor(
        ThesisEscrowHarness esc_,
        MockThesisFeed feed_,
        MockThesisUSDC usdc_,
        address authority_,
        address overrideKey_,
        address treasury_,
        uint80 upRound_,
        address[4] memory actors_
    ) {
        esc = esc_;
        feed = feed_;
        usdc = usdc_;
        authority = authority_;
        overrideKey = overrideKey_;
        treasury = treasury_;
        upRound = upRound_;
        _actors = actors_;
    }

    // ── Views for the invariant ──

    function ids() external view returns (uint256[] memory) {
        return _ids;
    }

    function actor(uint256 i) external view returns (address) {
        return _actors[i];
    }

    // ── Actions ──

    function warp(uint256 secs) external {
        vm.warp(_now() + bound(secs, 1 minutes, 2 days));
        _sync();
    }

    /// The feed writes a round now: a move of up to 1.5% either way, or a bad
    /// print (zero).
    function pushRound(uint256 moveBps, uint256 kind) external {
        int256 last = _latestPositive();
        int256 move = int256(bound(moveBps, 0, 300)) - 150;
        int256 answer = kind % 7 == 0 ? int256(0) : last + (last * move) / 10_000;
        feed.push(answer, _now());
    }

    function create(
        uint256 creatorSeed,
        uint256 authorSeed,
        bool above,
        uint256 dayOffset,
        uint256 seedAmount
    ) external {
        if (_ids.length >= MAX_MARKETS || esc.paused()) return;
        (, int256 last,, uint256 at,) = feed.latestRoundData();
        if (last <= 0 || at + 1 days < _now()) {
            last = _latestPositive();
            feed.push(last, _now());
        }
        // T: a weekday at 16:00 UTC, at least 25 hours ahead.
        uint256 start = _now() + 25 hours;
        uint256 t = (start / 1 days) * 1 days + 16 hours;
        if (t < start) t += 1 days;
        t += bound(dayOffset, 0, 9) * 1 days;
        while (SigmaTradingHours.weekdayUtc(t) > SigmaTradingHours.FRIDAY) t += 1 days;
        uint256 closure = SigmaTradingHours.weekdayUtc(t) == SigmaTradingHours.FRIDAY ? 48 hours : 0;
        uint256 threshold = above ? (uint256(last) * 102) / 100 : (uint256(last) * 98) / 100;
        address creator = _actors[creatorSeed % 4];
        vm.prank(creator);
        uint256 id = esc.createMarket(
            address(feed),
            above,
            threshold,
            uint64(t - 1 hours),
            uint64(t),
            closure,
            _actors[authorSeed % 4],
            bound(seedAmount, 100e6, 1_000e6), 50
        );
        _ids.push(id);
        _lastStatus[id] = uint8(SigmaThesisEscrow.Status.Open);
        ++created;
    }

    function trade(uint256 marketSeed, uint256 actorSeed, uint256 amount, uint256 rakeBase)
        external
    {
        (uint256 id, SigmaThesisEscrow.Market memory m) = _pick(marketSeed);
        if (id == 0 || m.status != SigmaThesisEscrow.Status.Open) return;
        if (_now() >= m.closeAt || esc.paused()) return;
        amount = bound(amount, 1e6, 5_000e6);
        vm.prank(_actors[actorSeed % 4]);
        esc.trade(id, amount, bound(rakeBase, 0, amount));
    }

    /// Any base and cap a pool might return, an underflowed one included.
    function setSettlementRake(uint256 marketSeed, uint256 base, uint256 cap) external {
        (uint256 id,) = _pick(marketSeed);
        if (id == 0) return;
        base = base % 11 == 0 ? type(uint256).max : bound(base, 0, 20_000e6);
        cap = cap % 11 == 0 ? type(uint256).max : bound(cap, 0, 20_000e6);
        esc.setSettlementRake(id, base, cap);
    }

    function resolve(uint256 marketSeed) external {
        (uint256 id, SigmaThesisEscrow.Market memory m) = _pick(marketSeed);
        if (id == 0 || m.status != SigmaThesisEscrow.Status.Open || _now() < m.resolvesAt) return;
        (bool found, uint80 rid, uint256 at) = _firstUsable(m);
        if (!found || _now() < at + 1 hours) return;
        try esc.resolve(id, rid, upRound) {
            ++resolved;
        } catch {
            provableResolveFailed = true;
        }
        _sync();
    }

    function overrideVoid(uint256 marketSeed) external {
        (uint256 id, SigmaThesisEscrow.Market memory m) = _pick(marketSeed);
        if (id == 0 || m.status != SigmaThesisEscrow.Status.Open) return;
        uint256 opensAt = esc.overrideOpensAt(id);
        (bool found,, uint256 at) = _firstUsable(m);
        vm.prank(overrideKey);
        try esc.overrideVoid(id) {
            ++voided;
            if (_now() < opensAt) overrideBeforeOpen = true;
            if (found && _now() < at + 1 hours) overrideBeatUndeliverableRound = true;
        } catch {
            if (_now() >= opensAt) openOverrideFailed = true;
        }
        _sync();
    }

    function claim(uint256 marketSeed, uint256 actorSeed, uint256 amount) external {
        (uint256 id, SigmaThesisEscrow.Market memory m) = _pick(marketSeed);
        if (id == 0 || m.status != SigmaThesisEscrow.Status.Resolved) return;
        uint256 free = uint256(m.held) - m.heldSigma - m.heldAuthor - m.heldCreator;
        if (free == 0) return;
        address who = _actors[actorSeed % 4];
        esc.setWinnings(id, who, bound(amount, 1, free));
        try esc.claimFor(id, who) {}
        catch {
            claimFailed = true;
        }
    }

    function refund(uint256 marketSeed, uint256 actorSeed) external {
        (uint256 id, SigmaThesisEscrow.Market memory m) = _pick(marketSeed);
        if (id == 0 || m.status != SigmaThesisEscrow.Status.Voided) return;
        address who = _actors[actorSeed % 4];
        if (esc.stakeOf(id, who) == 0) return;
        try esc.refundFor(id, who) {}
        catch {
            refundFailed = true;
        }
    }

    function withdraw(uint256 payeeSeed) external {
        address who = payeeSeed % 5 == 4 ? treasury : _actors[payeeSeed % 5];
        if (esc.feesOwed(who) == 0) return;
        vm.prank(who);
        esc.withdrawFees(who);
    }

    function setPaused(bool p) external {
        vm.prank(authority);
        esc.setPaused(p);
    }

    function stray(uint256 amount) external {
        amount = bound(amount, 1, 1_000e6);
        vm.prank(_actors[0]);
        usdc.transfer(address(esc), amount);
        strayUnswept += amount;
    }

    function sweep() external {
        if (strayUnswept == 0) return;
        esc.sweepExcess();
        strayUnswept = 0;
    }

    // ── Internals ──

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _pick(uint256 seed)
        internal
        view
        returns (uint256 id, SigmaThesisEscrow.Market memory m)
    {
        if (_ids.length == 0) return (0, m);
        id = _ids[seed % _ids.length];
        m = esc.getMarket(id);
    }

    function _latestPositive() internal view returns (int256) {
        for (uint256 a = feed.roundCount(1); a > 0; --a) {
            (, int256 answer,,,) = feed.getRoundData(SigmaChainlinkRound.roundIdOf(1, uint64(a)));
            if (answer > 0) return answer;
        }
        return 100e8;
    }

    /// The rule, written plainly for this history (one phase, no gaps, the
    /// sequencer always up): the first positive round at or after T, if it
    /// was written before the evidence end.
    function _firstUsable(SigmaThesisEscrow.Market memory m)
        internal
        view
        returns (bool found, uint80 rid, uint256 at)
    {
        uint256 n = feed.roundCount(1);
        for (uint64 a = 1; a <= n; ++a) {
            uint80 id = SigmaChainlinkRound.roundIdOf(1, a);
            (, int256 answer,, uint256 updatedAt,) = feed.getRoundData(id);
            if (updatedAt < m.resolvesAt) continue;
            if (updatedAt >= m.evidenceEnd) return (false, 0, 0);
            if (answer > 0) return (true, id, updatedAt);
        }
    }

    /// Status only moves forward: Open -> Resolved or Open -> Voided, never back.
    function _sync() internal {
        for (uint256 i; i < _ids.length; ++i) {
            uint256 id = _ids[i];
            uint8 s = uint8(esc.getMarket(id).status);
            uint8 last = _lastStatus[id];
            if (s < last || (last >= uint8(SigmaThesisEscrow.Status.Resolved) && s != last)) {
                statusRegressed = true;
            }
            _lastStatus[id] = s;
        }
    }
}

/// The spec's invariant handler: custody and lifecycle under random
/// interleavings, the review's finding C7.
contract SigmaThesisEscrowInvariantTest is Test {
    uint256 internal constant NOW0 = 1_797_206_400 + 15 hours; // Mon 2026-12-14 15:00 UTC

    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant OVERRIDE = address(0x0FE4);
    address internal constant TREASURY = address(0x7EEA);

    MockThesisFeed internal feed;
    MockThesisFeed internal uptime;
    MockThesisUSDC internal usdc;
    ThesisEscrowHarness internal esc;
    ThesisEscrowHandler internal handler;

    function setUp() public {
        vm.warp(NOW0);
        feed = new MockThesisFeed(8, "NVDA-USD (24/5)");
        feed.push(100e8, NOW0 - 10 minutes);
        uptime = new MockThesisFeed(0, "L2 Sequencer Uptime Status Feed");
        uptime.setMissingReverts(true);
        uint80 upRound = uptime.pushTo(1, 0, NOW0 - 30 days, NOW0 - 30 days);
        usdc = new MockThesisUSDC();
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
        esc = new ThesisEscrowHarness(
            AUTHORITY,
            OVERRIDE,
            TREASURY,
            address(usdc),
            address(uptime),
            SigmaThesisEscrow.Limits({
                minWindow: 24 hours,
                maxWindow: 30 days,
                closeBuffer: 1 hours,
                createExtraAge: 3 days,
                sessionOpen: 14 hours + 30 minutes,
                sessionClose: 20 hours,
                sessionDays: SigmaTradingHours.MONDAY_TO_FRIDAY,
                minDistanceBps: 50,
                minSeed: 100e6,
                maxSeed: 0,
                minTrade: 1e6,
                sideCap: 64,
                fillCap: 8,
                sells: true,
                rateMax: 30,
                rateWindow: 60
            }),
            fs
        );
        esc.setPullSeed(true);
        address[4] memory actors =
            [address(0xC0FFEE), address(0xA07), address(0xB0B), address(0xCA401)];
        for (uint256 i; i < 4; ++i) {
            usdc.mint(actors[i], 1e15);
            vm.prank(actors[i]);
            usdc.approve(address(esc), type(uint256).max);
        }
        handler = new ThesisEscrowHandler(
            esc, feed, usdc, AUTHORITY, OVERRIDE, TREASURY, upRound, actors
        );

        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](13);
        selectors[0] = ThesisEscrowHandler.warp.selector;
        selectors[1] = ThesisEscrowHandler.pushRound.selector;
        selectors[2] = ThesisEscrowHandler.create.selector;
        selectors[3] = ThesisEscrowHandler.trade.selector;
        selectors[4] = ThesisEscrowHandler.setSettlementRake.selector;
        selectors[5] = ThesisEscrowHandler.resolve.selector;
        selectors[6] = ThesisEscrowHandler.overrideVoid.selector;
        selectors[7] = ThesisEscrowHandler.claim.selector;
        selectors[8] = ThesisEscrowHandler.refund.selector;
        selectors[9] = ThesisEscrowHandler.withdraw.selector;
        selectors[10] = ThesisEscrowHandler.setPaused.selector;
        selectors[11] = ThesisEscrowHandler.stray.selector;
        selectors[12] = ThesisEscrowHandler.sweep.selector;
        targetSelector(StdInvariant.FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 96
    function invariant_custodyAndLifecycle() public view {
        // Solvency, exactly: the balance is what the escrow owes plus stray
        // USDC not yet swept.
        uint256 held = esc.totalHeld();
        assertEq(usdc.balanceOf(address(esc)), held + handler.strayUnswept(), "balance");
        assertGe(usdc.balanceOf(address(esc)), held, "balance >= totalHeld");

        // totalHeld is the markets' held plus every fee credit.
        uint256 sum = esc.feesOwed(TREASURY);
        for (uint256 i; i < 4; ++i) {
            sum += esc.feesOwed(handler.actor(i));
        }
        uint256[] memory ids = handler.ids();
        for (uint256 i; i < ids.length; ++i) {
            SigmaThesisEscrow.Market memory m = esc.getMarket(ids[i]);
            sum += m.held;
            assertLe(
                uint256(m.heldSigma) + m.heldAuthor + m.heldCreator, m.held, "legs within held"
            );
            if (m.status != SigmaThesisEscrow.Status.Open) {
                assertEq(
                    uint256(m.heldSigma) + m.heldAuthor + m.heldCreator,
                    0,
                    "no legs held after settlement"
                );
            }
            // The stand-in's stakes are net of the rake it charged, which is
            // collected on every ending, a void's included (R10): while Open,
            // stakes + legs = held; once Voided, the stakes still owed are
            // exactly what the market holds.
            if (m.status != SigmaThesisEscrow.Status.Resolved) {
                uint256 stakes;
                for (uint256 k; k < 4; ++k) {
                    stakes += esc.stakeOf(ids[i], handler.actor(k));
                }
                assertEq(
                    stakes + m.heldSigma + m.heldAuthor + m.heldCreator,
                    m.held,
                    "stakes net of the rake, plus the legs, are the market's money"
                );
            }
        }
        assertEq(sum, held, "totalHeld == sum of held + fee credits");

        // Lifecycle and the founder's rules.
        assertFalse(handler.statusRegressed(), "status only moves forward");
        assertFalse(handler.provableResolveFailed(), "a provable round always settles");
        assertFalse(handler.overrideBeforeOpen(), "the override never runs early");
        assertFalse(
            handler.overrideBeatUndeliverableRound(),
            "the override never beats a valid round still in its finality hour"
        );
        assertFalse(handler.openOverrideFailed(), "an open override always runs");
        assertFalse(handler.refundFailed(), "a void refunds every stake");
        assertFalse(handler.claimFailed(), "a claim within held always pays");
    }
}
