// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {
    SigmaChainlinkRound,
    ISigmaChainlinkFeed
} from "../../contracts/evm/SigmaChainlinkRound.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {ThesisEscrowHarness, ThesisRoundHarness} from "./SigmaThesisEscrowMocks.sol";

interface IThesisForkProxy {
    function description() external view returns (string memory);
    function phaseId() external view returns (uint16);
    function aggregator() external view returns (address);
    function phaseAggregators(uint16 phaseId) external view returns (address);
    function accessController() external view returns (address);
}

interface IThesisForkTypeAndVersion {
    function typeAndVersion() external view returns (string memory);
}

/// The fork proof, against OP Mainnet's real Chainlink proxies (the ten in
/// EVM-STOCK-ESCROW-SPEC "Feeds") and its real sequencer-uptime feed.
///
/// GATED: these run only when SIGMA_OP_FORK_RPC names an OP Mainnet RPC
/// (read-only JSON-RPC; https://mainnet.optimism.io serves the archive state
/// they need). Without it every test here is skipped, so plain `forge test`
/// stays offline. The public endpoint answers HTTP 429 when the ten tests
/// fork in parallel, so run them on one thread with forge's rate limit:
///   SIGMA_OP_FORK_RPC=https://mainnet.optimism.io forge test \
///     --match-contract SigmaThesisEscrowForkTest -vv -j 1 \
///     --rpc-url https://mainnet.optimism.io --fork-block-number 160690000 \
///     --compute-units-per-second 60 --fork-retries 12 --fork-retry-backoff 3000
///
/// The blocks are pinned, so Foundry caches every read after the first run and
/// the historical rounds named below never change.
contract SigmaThesisEscrowForkTest is Test {
    string internal constant RPC_ENV = "SIGMA_OP_FORK_RPC";
    /// 2026-12-11 08:46:17 UTC.
    uint256 internal constant FORK_BLOCK = 160_690_000;
    /// 2026-12-01 15:00:01 UTC, a Tuesday.
    uint256 internal constant CREATE_BLOCK = 160_269_212;

    address internal constant SEQUENCER = 0x371EAD81c9102C9BF4874A9075FFFf170F2Ee389;
    address internal constant USDC = 0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85;
    address internal constant AAPL = 0x5241f3beaDaD396ef67035A9187c2F71D9cC58f2;
    address internal constant AMZN = 0x55d54A8550fC9Ce4bAD8432155Ef7D1da190c411;
    address internal constant GOOGL = 0x367d706bf106136dc51a74209f619d4EF833BCc4;
    address internal constant META = 0x7125F14F85503da9A51267FC3BcB00B5d16bbB8d;
    address internal constant MSFT = 0xab97582664f2A24ecA411AA2B02D4C1Ae82E52a6;
    address internal constant NVDA = 0xe04E47A971770C55Ad7A73F294AA28e625c5B911;
    address internal constant QQQ = 0xE59148F773705A7231e9E04c8431CDD6EDF197D1;
    address internal constant SPY = 0x5F77134CfAA7DB2906649Ca21C50dA54daE9291d;
    address internal constant TSLA = 0x5Ce9c0a0Bc15236a110fbC19df547d2b23d3ce3B;
    address internal constant MSTR = 0xE91Ac697637acd6f038055Bccdad4Fb0E7F01700;

    address internal constant TREASURY = address(0x7EEA);
    address internal constant AUTHOR = address(0xA07);

    ThesisRoundHarness internal rounds;

    function _forkOrSkip(uint256 blockNumber) internal returns (bool) {
        string memory rpc = vm.envOr(RPC_ENV, string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true, "set SIGMA_OP_FORK_RPC to an OP Mainnet RPC to run the fork proof");
            return false;
        }
        vm.createSelectFork(rpc, blockNumber);
        rounds = new ThesisRoundHarness();
        vm.makePersistent(address(rounds));
        return true;
    }

    function _id(uint16 phase, uint64 agg) internal pure returns (uint80) {
        return SigmaChainlinkRound.roundIdOf(phase, agg);
    }

    function _read(address feed, uint80 id)
        internal
        view
        returns (SigmaChainlinkRound.Round memory)
    {
        return rounds.readRound(feed, id);
    }

    /// The uptime-feed round in effect at `t`, found by walking back from the
    /// latest (the escrow takes it as a hint and checks it).
    function _uptimeAt(uint256 t) internal view returns (uint80 id) {
        (id,,,,) = ISigmaChainlinkFeed(SEQUENCER).latestRoundData();
        for (uint256 i; i < 16; ++i) {
            if (_read(SEQUENCER, id).startedAt <= t) return id;
            id = _id(SigmaChainlinkRound.phaseOf(id), SigmaChainlinkRound.aggregatorRoundOf(id) - 1);
        }
        revert("no uptime round in effect");
    }

    /// The smallest aggregator round id in `phase` written at or after `t`
    /// (binary search; rounds are append-only, as test_fork_tenFeeds checks).
    function _firstAtOrAfter(address feed, uint16 phase, uint64 hi, uint256 t)
        internal
        view
        returns (uint64 lo)
    {
        lo = 1;
        while (lo < hi) {
            uint64 mid = lo + (hi - lo) / 2;
            if (_read(feed, _id(phase, mid)).updatedAt >= t) hi = mid;
            else lo = mid + 1;
        }
    }

    // ── 1. The ten feeds and the sequencer feed, as the spec lists them ─────

    function test_fork_tenFeedsMatchTheSpec() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        address[10] memory proxies = [AAPL, AMZN, GOOGL, META, MSFT, NVDA, QQQ, SPY, TSLA, MSTR];
        string[10] memory names = [
            "AAPL-USD (24/5)",
            "AMZN-USD (24/5)",
            "GOOGL-USD (24/5)",
            "META-USD (24/5)",
            "MSFT-USD (24/5)",
            "NVDA-USD (24/5)",
            "QQQ-USD (24/5)",
            "SPY-USD (24/5)",
            "TSLA-USD (24/5)",
            "MSTR-USD (24/5)"
        ];
        for (uint256 i; i < proxies.length; ++i) {
            IThesisForkProxy p = IThesisForkProxy(proxies[i]);
            assertEq(p.description(), names[i]);
            assertEq(ISigmaChainlinkFeed(proxies[i]).decimals(), 8, "8 decimals");
            assertEq(p.accessController(), address(0), "public proxy: a contract can read it");
            (uint80 latest, int256 answer,, uint256 updatedAt,) =
                ISigmaChainlinkFeed(proxies[i]).latestRoundData();
            uint16 phase = SigmaChainlinkRound.phaseOf(latest);
            assertEq(phase, p.phaseId(), "the round id carries the phase");
            assertGt(answer, 0);
            string memory tv = IThesisForkTypeAndVersion(p.aggregator()).typeAndVersion();
            // Append-only history read through the proxy: consecutive ids all
            // exist, positive, with updatedAt never falling as the id rises
            // (spec caveat 2).
            uint64 agg = SigmaChainlinkRound.aggregatorRoundOf(latest);
            uint256 later = updatedAt;
            for (uint64 k = agg; k + 8 > agg && k > 1; --k) {
                SigmaChainlinkRound.Round memory r = _read(proxies[i], _id(phase, k));
                assertTrue(r.exists, "every id below the latest exists");
                assertGt(r.answer, 0);
                assertLe(r.updatedAt, later, "updatedAt never falls as the id rises");
                later = r.updatedAt;
            }
            assertFalse(
                _read(proxies[i], _id(phase, agg + 1)).exists, "the next id is not written yet"
            );
            assertFalse(_read(proxies[i], _id(phase, 0)).exists, "aggregator round 0 never exists");
            console2.log(names[i], phase, agg);
            console2.log("  aggregator", tv);
        }
        // The sequencer-uptime feed.
        assertEq(IThesisForkProxy(SEQUENCER).description(), "L2 Sequencer Uptime Status Feed");
        (, int256 status,,,) = ISigmaChainlinkFeed(SEQUENCER).latestRoundData();
        assertEq(status, 0, "the sequencer is up at the fork block");
        assertEq(
            IThesisForkTypeAndVersion(IThesisForkProxy(SEQUENCER).aggregator()).typeAndVersion(),
            "OptimismSequencerUptimeFeed 1.0.0"
        );
        rounds.requireSequencerUp(SEQUENCER);
    }

    // ── 2. A historical "first round at or after T", on three feeds ─────────

    function test_fork_firstRoundAtOrAfterT_SPY() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        _proveFirstRound(SPY, "SPY");
    }

    function test_fork_firstRoundAtOrAfterT_NVDA() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        _proveFirstRound(NVDA, "NVDA");
    }

    function test_fork_firstRoundAtOrAfterT_TSLA() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        _proveFirstRound(TSLA, "TSLA");
    }

    function test_fork_firstRoundAtOrAfterT_AAPL() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        _proveFirstRound(AAPL, "AAPL");
    }

    /// Take a settled historical round k (it and k + 1 at least two hours old,
    /// k written later than k - 1, k + 1 inside k's evidence window), set T one
    /// second after k - 1 landed, and prove with the escrow's own rule that k,
    /// and only k, settles a market due at T.
    function _proveFirstRound(address feed, string memory name) internal {
        (uint80 latest,,,,) = ISigmaChainlinkFeed(feed).latestRoundData();
        uint16 phase = SigmaChainlinkRound.phaseOf(latest);
        uint64 k = SigmaChainlinkRound.aggregatorRoundOf(latest) - 1;
        SigmaChainlinkRound.Round memory next = _read(feed, _id(phase, k + 1));
        SigmaChainlinkRound.Round memory cur = _read(feed, _id(phase, k));
        SigmaChainlinkRound.Round memory prev = _read(feed, _id(phase, k - 1));
        while (
            next.updatedAt + 2 hours > block.timestamp || prev.updatedAt >= cur.updatedAt
                || next.updatedAt >= prev.updatedAt + 1 + 24 hours
        ) {
            --k;
            next = cur;
            cur = prev;
            prev = _read(feed, _id(phase, k - 1));
        }
        uint256 deadline = prev.updatedAt + 1;
        uint80 up = _uptimeAt(cur.updatedAt);

        SigmaChainlinkRound.Evidence memory ev =
            rounds.firstUsableRound(feed, phase, deadline, SEQUENCER, _id(phase, k), up);
        assertEq(ev.roundId, _id(phase, k));
        assertEq(ev.prevRoundId, _id(phase, k - 1));
        assertEq(ev.skipped, 0);
        assertEq(ev.answer, cur.answer);
        // T exactly at the round's own updatedAt: still that round.
        ev = rounds.firstUsableRound(feed, phase, cur.updatedAt, SEQUENCER, _id(phase, k), up);
        assertEq(ev.roundId, _id(phase, k));
        // The next round cannot settle it: k comes first.
        uint80 upNext = _uptimeAt(next.updatedAt);
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, _id(phase, k))
        );
        rounds.firstUsableRound(feed, phase, deadline, SEQUENCER, _id(phase, k + 1), upNext);
        // Nor can the round written before T.
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundBeforeDeadline.selector, _id(phase, k - 1), prev.updatedAt
            )
        );
        rounds.firstUsableRound(feed, phase, deadline, SEQUENCER, _id(phase, k - 1), up);
        console2.log(name, "settles on aggregator round", k);
        console2.log("  T, round updatedAt, answer", deadline, cur.updatedAt, uint256(cur.answer));
    }

    // ── 3. The real 2026-11-05 OP sequencer outage ─────────────────────────

    /// The uptime feed: down from 16:58:11 (round 49) to 17:03:11 UTC (round
    /// 50). NVDA round 1218 was observed at 16:56:13 and landed at 17:01:19,
    /// inside the outage; 1219-1222 landed in the grace hour. For a 17:00:00
    /// deadline the escrow skips all five and settles on 1223 (18:14:59).
    function test_fork_nov5OutageSkipsToTheFirstFreshRound_NVDA() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        uint256 deadline = 1_793_898_000; // 2026-11-05 17:00:00 UTC
        uint80 down = _id(1, 49);
        uint80 up = _id(1, 50);
        assertEq(_read(SEQUENCER, down).answer, 1);
        assertEq(_read(SEQUENCER, down).startedAt, 1_793_897_891);
        assertEq(_read(SEQUENCER, up).answer, 0);
        assertEq(_read(SEQUENCER, up).startedAt, 1_793_898_191);

        SigmaChainlinkRound.Round memory r1218 = _read(NVDA, _id(2, 1218));
        assertEq(r1218.startedAt, 1_793_897_773, "observed at 16:56:13, before T");
        assertEq(r1218.updatedAt, 1_793_898_079, "landed at 17:01:19, inside the outage");

        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.SequencerUnusableAt.selector, _id(2, 1218))
        );
        rounds.firstUsableRound(NVDA, 2, deadline, SEQUENCER, _id(2, 1218), down);
        for (uint64 k = 1219; k <= 1222; ++k) {
            vm.expectRevert(
                abi.encodeWithSelector(SigmaChainlinkRound.SequencerUnusableAt.selector, _id(2, k))
            );
            rounds.firstUsableRound(NVDA, 2, deadline, SEQUENCER, _id(2, k), up);
        }
        // A hint that is not the status in effect when 1223 landed is refused.
        uint256 at1223 = _read(NVDA, _id(2, 1223)).updatedAt;
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.UptimeRoundNotInEffect.selector, down, at1223
            )
        );
        rounds.firstUsableRound(NVDA, 2, deadline, SEQUENCER, _id(2, 1223), down);

        SigmaChainlinkRound.Evidence memory ev =
            rounds.firstUsableRound(NVDA, 2, deadline, SEQUENCER, _id(2, 1223), up);
        assertEq(ev.roundId, _id(2, 1223));
        assertEq(ev.prevRoundId, _id(2, 1217));
        assertEq(ev.skipped, 5);
        assertEq(ev.updatedAt, 1_793_902_499, "18:14:59");
        assertEq(ev.answer, 18_307_500_000, "$183.075");
        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, _id(2, 1223))
        );
        rounds.firstUsableRound(NVDA, 2, deadline, SEQUENCER, _id(2, 1224), up);
    }

    // ── 4. SPY's two aggregators overlapped: why the phase is pinned ────────

    /// SPY phase 1 (OCR1) wrote until 2026-08-05; phase 2 (OCR2) started on
    /// 2026-07-14. For T = 2026-07-20 15:00 UTC each phase has its own first
    /// round at or after T, at a different time and a different price. A
    /// market pinned to one phase accepts that phase's round only.
    function test_fork_phaseOverlapPinsThePhase_SPY() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        uint256 deadline = 1_784_559_600; // 2026-07-20 15:00:00 UTC
        IThesisForkProxy p = IThesisForkProxy(SPY);
        assertEq(
            IThesisForkTypeAndVersion(p.phaseAggregators(1)).typeAndVersion(),
            "AccessControlledOffchainAggregator 4.0.0"
        );
        assertEq(
            IThesisForkTypeAndVersion(p.phaseAggregators(2)).typeAndVersion(),
            "AccessControlledOCR2Aggregator 1.0.0"
        );
        assertTrue(
            _read(SPY, _id(2, 1)).updatedAt < _read(SPY, _id(1, 120)).updatedAt,
            "the two phases overlapped"
        );
        assertFalse(_read(SPY, _id(1, 121)).exists, "phase 1 stopped at round 120");
        uint80 up = _uptimeAt(deadline);
        assertEq(up, _id(1, 48));

        SigmaChainlinkRound.Evidence memory one =
            rounds.firstUsableRound(SPY, 1, deadline, SEQUENCER, _id(1, 84), up);
        SigmaChainlinkRound.Evidence memory two =
            rounds.firstUsableRound(SPY, 2, deadline, SEQUENCER, _id(2, 10), up);
        assertEq(one.prevRoundId, _id(1, 83));
        assertEq(two.prevRoundId, _id(2, 9));
        assertEq(one.answer, 74_374_060_000);
        assertEq(two.answer, 74_348_175_000);
        assertTrue(
            one.answer != two.answer && one.updatedAt != two.updatedAt,
            "two prices for one deadline"
        );
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundWrongPhase.selector, _id(2, 10), uint16(1)
            )
        );
        rounds.firstUsableRound(SPY, 1, deadline, SEQUENCER, _id(2, 10), up);
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundWrongPhase.selector, _id(1, 84), uint16(2)
            )
        );
        rounds.firstUsableRound(SPY, 2, deadline, SEQUENCER, _id(1, 84), up);
    }

    // ── 5. The evidence end and the override, on real history ──────────────

    /// Friday 2026-11-13 19:00 UTC (14:00 EST). SPY wrote its last round
    /// before it at 17:38:21 UTC and nothing more until the Sunday-evening
    /// reopen, Monday 01:00:31 UTC, 54 hours later. Under a flat 24-hour
    /// evidence window a market due then could only have been voided after its
    /// trades; with the Friday evidence end (24 h plus the 48 h weekend) that
    /// reopen round settles it (review findings ORACLE-2, R1, C1).
    /// The market itself cannot be opened on a fork of 2026-11-11: forge 1.8.3
    /// panics on OP blocks that old ("Missing operator fee scalar for isthmus
    /// L1 Block"), so this proves the rule at the pinned block, and the unit
    /// suite proves createMarket's Friday evidence end.
    function test_fork_fridayDeadlineSettlesAtTheSundayReopen_SPY() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        uint256 deadline = 1_794_596_400; // Fri 2026-11-13 19:00:00 UTC
        assertEq(SigmaTradingHours.weekdayUtc(deadline), SigmaTradingHours.FRIDAY);
        assertTrue(SigmaTradingHours.inSession(deadline, 0x1F, 52_200, 72_000));
        (uint80 latest,,,,) = ISigmaChainlinkFeed(SPY).latestRoundData();
        uint16 phase = SigmaChainlinkRound.phaseOf(latest);
        uint64 k =
            _firstAtOrAfter(SPY, phase, SigmaChainlinkRound.aggregatorRoundOf(latest), deadline);
        SigmaChainlinkRound.Round memory r = _read(SPY, _id(phase, k));
        assertEq(_read(SPY, _id(phase, k - 1)).updatedAt, 1_794_591_501, "Fri 17:38:21 UTC");
        assertEq(r.updatedAt, 1_794_790_831, "Mon 01:00:31 UTC = Sun 20:00:31 EST, the reopen");
        uint80 up = _uptimeAt(r.updatedAt);

        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaChainlinkRound.RoundAfterEvidenceWindow.selector, _id(phase, k), r.updatedAt
            )
        );
        rounds.firstUsableRound(SPY, phase, deadline, SEQUENCER, _id(phase, k), up);
        SigmaChainlinkRound.Evidence memory ev = rounds.firstUsableRoundUntil(
            SPY, phase, deadline, deadline + 72 hours, SEQUENCER, _id(phase, k), up
        );
        assertEq(ev.roundId, _id(phase, k));
        assertEq(ev.prevRoundId, _id(phase, k - 1));
        assertEq(ev.skipped, 0);
        console2.log("SPY Friday settles on aggregator round", k);
        console2.log("  hours after T", (r.updatedAt - deadline) / 3600);
    }

    /// Thursday 2026-09-03 15:15 UTC. SPY's first round at or after it is its
    /// 24-hour heartbeat, Friday 15:11:55 UTC: inside the 24-hour window by
    /// 185 s, but on OP provable only SEQUENCER_FINALITY after it landed, at
    /// 16:11:55. The override used to open at 15:15, before that round could be
    /// delivered; it now opens at 16:15 (review findings ORACLE-1, R2, C2).
    function test_fork_lastHourRoundIsProvableBeforeTheOverrideOpens_SPY() public {
        if (!_forkOrSkip(FORK_BLOCK)) return;
        uint256 deadline = 1_788_448_500; // Thu 2026-09-03 15:15:00 UTC
        uint80 id = _id(2, 80);
        SigmaChainlinkRound.Round memory r = _read(SPY, id);
        assertEq(_read(SPY, _id(2, 79)).updatedAt, 1_788_448_311, "Thu 15:11:51 UTC, before T");
        assertEq(r.updatedAt, 1_788_534_715, "Fri 15:11:55 UTC, the heartbeat");
        SigmaChainlinkRound.Evidence memory ev =
            rounds.firstUsableRound(SPY, 2, deadline, SEQUENCER, id, _uptimeAt(r.updatedAt));
        assertEq(ev.roundId, id, "inside the 24-hour window: this round settles the market");
        assertGt(
            r.updatedAt + SigmaChainlinkRound.SEQUENCER_FINALITY,
            deadline + 24 hours,
            "not yet provable when the override opened at T + 24 h"
        );
        assertLe(
            r.updatedAt + SigmaChainlinkRound.SEQUENCER_FINALITY,
            deadline + 24 hours + SigmaChainlinkRound.SEQUENCER_FINALITY,
            "provable before the override opens at T + 25 h"
        );
    }

    // ── 6. The escrow end to end on real history ────────────────────────────

    /// Open a real market on NVDA on Tuesday 2026-12-01 at 15:00 UTC, due
    /// Wednesday 16:00 UTC, then move the fork to 2026-12-11 and settle it on
    /// the first round NVDA actually wrote at or after the deadline.
    function test_fork_escrowEndToEnd_NVDA() public {
        if (!_forkOrSkip(CREATE_BLOCK)) return;
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](3);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: NVDA, decimals: 8, heartbeat: 86_400});
        fs[1] = SigmaThesisEscrow.FeedInit({feed: SPY, decimals: 8, heartbeat: 86_400});
        fs[2] = SigmaThesisEscrow.FeedInit({feed: TSLA, decimals: 8, heartbeat: 86_400});
        ThesisEscrowHarness esc = new ThesisEscrowHarness(
            address(this), address(this), TREASURY, USDC, SEQUENCER, _stockLimits(), fs
        );
        vm.makePersistent(address(esc));

        uint64 deadline = 1_796_227_200; // Wednesday 2026-12-02 16:00:00 UTC
        assertTrue(SigmaTradingHours.inSession(deadline, 0x1F, 52_200, 72_000));
        (uint80 a0Id, int256 a0,,,) = ISigmaChainlinkFeed(NVDA).latestRoundData();
        uint256 threshold = (uint256(a0) * 101) / 100;
        vm.expectRevert(
            abi.encodeWithSelector(
                SigmaThesisEscrow.ThresholdTooClose.selector, uint256(a0) + 1, uint256(a0)
            )
        );
        esc.createMarket(
            NVDA, true, uint256(a0) + 1, deadline - 1 hours, deadline, 0, AUTHOR, 100e6, 50
        );
        uint256 g = gasleft();
        uint256 id =
            esc.createMarket(NVDA, true, threshold, deadline - 1 hours, deadline, 0, AUTHOR, 100e6, 50);
        g -= gasleft();
        console2.log("createMarket on the real NVDA feed, gas", g);
        assertEq(esc.getMarket(id).phaseId, SigmaChainlinkRound.phaseOf(a0Id));
        // A Wednesday deadline spans no closure; on OP the override waits out
        // the last evidence round's sequencer finality too.
        assertEq(esc.getMarket(id).evidenceEnd, uint256(deadline) + 24 hours);
        assertEq(esc.overrideOpensAt(id), uint256(deadline) + 25 hours);

        vm.rollFork(FORK_BLOCK);
        (uint80 latest,,,,) = ISigmaChainlinkFeed(NVDA).latestRoundData();
        uint16 phase = SigmaChainlinkRound.phaseOf(latest);
        uint64 k =
            _firstAtOrAfter(NVDA, phase, SigmaChainlinkRound.aggregatorRoundOf(latest), deadline);
        SigmaChainlinkRound.Round memory r = _read(NVDA, _id(phase, k));
        assertTrue(_read(NVDA, _id(phase, k - 1)).updatedAt < deadline && r.updatedAt >= deadline);
        assertGt(r.answer, 0);
        uint80 up = _uptimeAt(r.updatedAt);

        vm.expectRevert(
            abi.encodeWithSelector(SigmaChainlinkRound.NotFirstRound.selector, _id(phase, k))
        );
        esc.resolve(id, _id(phase, k + 1), up);
        (SigmaThesisEscrow.Outcome preview,,,,) = esc.previewResolve(id, _id(phase, k), up);
        g = gasleft();
        esc.resolve(id, _id(phase, k), up);
        g -= gasleft();
        console2.log("resolve on the real NVDA + uptime feeds, gas", g);

        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(uint8(m.status), uint8(SigmaThesisEscrow.Status.Resolved));
        assertEq(m.settleRoundId, _id(phase, k));
        assertEq(m.settlePrice, uint256(r.answer));
        SigmaThesisEscrow.Outcome expected = uint256(r.answer) >= threshold
            ? SigmaThesisEscrow.Outcome.Yes
            : SigmaThesisEscrow.Outcome.No;
        assertEq(uint8(m.outcome), uint8(expected));
        assertEq(uint8(preview), uint8(expected));
        console2.log("settled on aggregator round", k);
        console2.log("  deadline, round updatedAt", uint256(deadline), r.updatedAt);
        console2.log(
            "  threshold, price, YES",
            threshold,
            uint256(r.answer),
            expected == SigmaThesisEscrow.Outcome.Yes
        );
    }

    function _stockLimits() internal pure returns (SigmaThesisEscrow.Limits memory) {
        return SigmaThesisEscrow.Limits({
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
        });
    }
}
