// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice The read surface of a Chainlink data-feed proxy (Chainlink's
///         AggregatorV3Interface), under a name of our own: compile.mjs refuses
///         two contracts or interfaces with one name anywhere under contracts/evm.
interface ISigmaChainlinkFeed {
    function decimals() external view returns (uint8);

    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );

    function getRoundData(uint80 roundId)
        external
        view
        returns (
            uint80 roundId_,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

/// @title SigmaChainlinkRound
/// @notice Which Chainlink round settles a thesis market. Internal functions
///         only, so it is inlined into the escrow and there is nothing to link.
///
/// ── THE RULE (founder, 2026-12-11; THESIS-RESOLUTION-SPEC decision 5) ──
/// A market settles on the FIRST USABLE round written AT OR AFTER its deadline
/// T, in the phase it pinned at creation, and written before the market's
/// evidence end. It never settles on a round written before T, so never on one
/// published while betting was open (betting closes before T).
/// `firstUsableRound` is that rule, in one function, and nothing else in the
/// escrow picks a round.
///
/// ── THE EVIDENCE END ──
/// T + EVIDENCE_WINDOW (24 hours), plus the exchange closure that window spans
/// (a Friday deadline's weekend, a holiday), fixed per market at creation:
/// decision 5 counts the 24 hours from the feed's next session. The 24/5 feeds
/// write nothing from Friday 20:00 ET to Sunday 20:00 ET or on exchange
/// holidays, so a flat 24 hours after a Friday deadline usually holds no round
/// at all. The end never changes WHICH round settles (history fixes the first
/// usable round at or after T); it only bounds how late that round may have
/// been written before the market escalates to the override.
///
/// ── WHEN THE SETTLING ROUND LANDS ──
/// Creation gates T to US regular hours (SigmaTradingHours), not the settling
/// round. That round is whatever the feed writes next: on these sparse feeds (a
/// write on a 0.5% move, or the 24-hour heartbeat) it can land hours after T,
/// after the close, in the overnight session (an EMA that can print transients
/// that revert), or at Sunday evening's reopen. That is the founder's rule, so
/// the market terms must say "settles on the first Chainlink <SYM>-USD (24/5)
/// value published at or after <deadline>", never "the value in effect at it".
///
/// ── ROUND IDS ARE PHASE-ENCODED ──
/// A proxy numbers rounds `(phaseId << 64) | aggregatorRoundId`. Every phase is
/// a different aggregator contract, and its aggregator round ids restart at 1.
/// So `roundId - 1` is only "the previous round" while the aggregator round id
/// is above 1: this library never computes an id across a phase boundary.
///
/// ── WHY THE PHASE IS PINNED AT CREATION ──
/// Two aggregators of one proxy run side by side around an upgrade, and they
/// write different answers at different times. Read on OP Mainnet: SPY's
/// phase 1 (OCR1) wrote rounds 1..120 from 2026-06-09 to 2026-08-05, and its
/// phase 2 (OCR2) started on 2026-07-14. For T = 2026-07-20 15:00 UTC, phase 1's
/// first round at or after T is round 84 ($743.7406, 17:15:35) and phase 2's is
/// round 10 ($743.48175, 18:40:59). Accepting either would let the caller pick
/// the price, so only the pinned phase counts. A pinned aggregator that stops
/// writing before a usable round lands sends the market to the override.
///
/// ── "EXISTS", "USABLE" ──
/// A round EXISTS if `getRoundData(id)` succeeds, echoes `id`, and has a
/// non-zero `updatedAt`. OCR aggregators answer zeros for ids they have not
/// written, and the proxy reverts for a phase it has no aggregator for; both
/// read as "does not exist". A round is USABLE if its answer is above zero and,
/// on an L2, the sequencer had been up for at least SEQUENCER_GRACE when the
/// round landed (its `updatedAt`).
///
/// ── WHY THE SEQUENCER IS READ WHERE THE ROUND LANDED ──
/// Read on OP Mainnet: the sequencer was down from 16:58:11 to 17:03:11 UTC on
/// 2026-11-05. NVDA's round 1218 was observed at 16:56:13, before the outage,
/// and landed at 17:01:19, inside it. For a 17:00:00 deadline it is the first
/// round at or after T, yet it carries a price from before T. Rounds 1219-1222
/// landed inside the grace hour after the restart. Under this rule round 1223
/// (18:14:59) settles that market, and five rounds are skipped. Checking the
/// sequencer at T instead would leave no usable round at all after an outage
/// that spans T, which kills the market on one bad moment: the founder's rule
/// says to settle on the first fresh price instead.
///
/// This is the only sequencer read at resolve. The CURRENT status is never
/// read there: once a round is SEQUENCER_FINALITY old the history around it is
/// final whatever the sequencer does now, and a restart after the round must
/// not hold a valid round back while the override can act (the founder's "a
/// valid round still settles until the override executes"). The current status
/// is read at creation only (`requireSequencerUp`), where the latest answer is
/// the reference price.
///
/// ── WHY A ROUND WAITS SEQUENCER_FINALITY BEFORE IT IS EVIDENCE (L2 ONLY) ──
/// The uptime feed is written by L1 -> L2 messages stamped with the L1 time of
/// the change, and such a message can land on L2 up to the sequencer drift
/// (1,800 s on OP) after that time. Until it lands, the feed still shows the
/// old status. Accepting a round only once it is SEQUENCER_FINALITY old means
/// the status history around it is final when it is read, so a keeper's
/// timing cannot choose between a round and its successor.
///
/// ── EXACTLY ONE ROUND CAN SETTLE ──
/// Within one phase rounds are append-only and their `updatedAt` never falls
/// (enforced here: RoundsOutOfOrder). R passes only if every round between the
/// last round before T and R is unusable, so the first usable round at or
/// after T is the only one that can pass, and history alone fixes it.
///
/// ── AN UPTIME-FEED MIGRATION ──
/// The uptime feed is a phase-encoded proxy too. When Chainlink points it at a
/// new aggregator, the old phase's final status stays provable for any time
/// before the new phase's first status (`_statusInEffect`). The proof never
/// walks a status back ACROSS that boundary: a skipped round that landed before
/// it, behind a settling round that landed after it, reverts
/// UptimeHistoryIncomplete and the market waits for the override.
library SigmaChainlinkRound {
    /// The evidence window: the 24 hours of the stale-price rule. A market's
    /// evidence end is T + this, plus the exchange closure the window spans,
    /// fixed at creation (THESIS-RESOLUTION-SPEC check 5 and decision 5). The
    /// override opens only once every round before that end is provable.
    /// Delivery may come later, until the market is Voided.
    uint256 internal constant EVIDENCE_WINDOW = 24 hours;
    /// Chainlink's example grace period after a sequencer restart.
    uint256 internal constant SEQUENCER_GRACE = 1 hours;
    /// How old a round must be before its sequencer status is read (L2 only).
    uint256 internal constant SEQUENCER_FINALITY = 1 hours;
    /// Rounds between the last round before T and the settling round that the
    /// proof walks past: missing ids, answers of zero or less, and rounds that
    /// landed while the sequencer was down or in its grace hour. A busier run
    /// goes to the override. NVDA wrote a round every 2-6 minutes in regular
    /// hours on 2026-11-05, so a grace hour can hold about 30 of them.
    uint256 internal constant MAX_SKIPPED_ROUNDS = 64;
    /// Uptime-feed status changes the proof may step back through between two
    /// rounds it skips (or between the settling round and the last one it
    /// skips). Each outage is two of them, so this covers 32 outages in one
    /// gap; OP's uptime feed recorded six outages within two hours on
    /// 2024-02-15. Each step is one staticcall to the uptime proxy, and a
    /// longer run still fails closed (UptimeHistoryIncomplete).
    uint256 internal constant MAX_UPTIME_STEPS = 64;
    /// The uptime feed answers 0 while the sequencer is up and 1 while down.
    int256 internal constant SEQUENCER_UP = 0;

    /// A round as read through the proxy. `exists` is false for any id the
    /// proxy cannot serve (see the library docs).
    struct Round {
        bool exists;
        int256 answer;
        uint256 startedAt;
        uint256 updatedAt;
    }

    /// What a successful proof returns.
    struct Evidence {
        uint80 roundId;
        int256 answer;
        uint256 updatedAt;
        /// The last round written before T: the boundary the proof found.
        uint80 prevRoundId;
        /// Ids between `prevRoundId` and `roundId` that were walked past.
        uint256 skipped;
    }

    /// An uptime-feed status: a round of that feed, ordered by `startedAt`,
    /// the (L1) time the status changed.
    struct SequencerStatus {
        uint80 roundId;
        int256 answer;
        uint256 startedAt;
    }

    error RoundWrongPhase(uint80 roundId, uint16 phaseId);
    error RoundMissing(uint80 roundId);
    error RoundBeforeDeadline(uint80 roundId, uint256 updatedAt);
    error RoundAfterEvidenceWindow(uint80 roundId, uint256 updatedAt);
    /// The round's answer is zero or less: retry with a later round.
    error RoundInvalid(uint80 roundId, int256 answer);
    /// An earlier usable round at or after T exists; it settles instead.
    error NotFirstRound(uint80 earlierRoundId);
    /// The walk reached aggregator round 1 of the pinned phase without finding
    /// a round written before T. It never steps into another phase.
    error NoRoundBeforeDeadline(uint80 roundId);
    error TooManyRoundsSkipped(uint80 roundId);
    /// A lower round id carries a later `updatedAt` than a higher one.
    error RoundsOutOfOrder(uint80 roundId);
    /// L2: the round is too recent for its sequencer status to be final.
    error SequencerHistoryNotFinal(uint256 provableAt);
    error SequencerFeedUnreadable();
    error SequencerDown();
    error SequencerGracePeriod(uint256 upSince);
    /// L2: the sequencer was down, or inside its grace hour, when the round
    /// landed. Retry with a later round.
    error SequencerUnusableAt(uint80 roundId);
    /// The uptime round given is not the status in effect at that time. A
    /// wrong hint is the caller's mistake and is never read as "down".
    error UptimeRoundNotInEffect(uint80 uptimeRoundId, uint256 at);
    error UptimeHistoryIncomplete(uint80 uptimeRoundId, uint256 at);

    // ── Phase-aware round ids ───────────────────────────────────────────────

    function phaseOf(uint80 roundId) internal pure returns (uint16) {
        return uint16(roundId >> 64);
    }

    function aggregatorRoundOf(uint80 roundId) internal pure returns (uint64) {
        return uint64(roundId);
    }

    function roundIdOf(uint16 phaseId, uint64 aggregatorRoundId) internal pure returns (uint80) {
        return (uint80(phaseId) << 64) | uint80(aggregatorRoundId);
    }

    // ── Reads ───────────────────────────────────────────────────────────────

    /// @notice Read round `roundId` through the proxy. Never reverts: a revert,
    ///         a short answer, an id that is not echoed or a zero `updatedAt`
    ///         all come back as `exists == false`. The words are decoded as
    ///         uint256 so a malformed id cannot make the decoder revert.
    function readRound(address feed, uint80 roundId) internal view returns (Round memory r) {
        (bool ok, bytes memory ret) =
            feed.staticcall(abi.encodeCall(ISigmaChainlinkFeed.getRoundData, (roundId)));
        if (!ok || ret.length < 160) return r;
        (uint256 id, int256 answer, uint256 startedAt, uint256 updatedAt,) =
            abi.decode(ret, (uint256, int256, uint256, uint256, uint256));
        if (id != uint256(roundId) || updatedAt == 0) return r;
        r = Round({exists: true, answer: answer, startedAt: startedAt, updatedAt: updatedAt});
    }

    /// @notice `latestRoundData()` through the proxy. `ok` is false on a revert
    ///         (a feed Chainlink has shut down), a short answer, an id that does
    ///         not fit 80 bits, or a zero `updatedAt`.
    function readLatest(address feed)
        internal
        view
        returns (bool ok, uint80 roundId, Round memory r)
    {
        (bool success, bytes memory ret) =
            feed.staticcall(abi.encodeCall(ISigmaChainlinkFeed.latestRoundData, ()));
        if (!success || ret.length < 160) return (ok, roundId, r);
        (uint256 id, int256 answer, uint256 startedAt, uint256 updatedAt,) =
            abi.decode(ret, (uint256, int256, uint256, uint256, uint256));
        if (id > type(uint80).max || updatedAt == 0) return (ok, roundId, r);
        ok = true;
        roundId = uint80(id);
        r = Round({exists: true, answer: answer, startedAt: startedAt, updatedAt: updatedAt});
    }

    // ── The sequencer, now ──────────────────────────────────────────────────

    /// @notice The sequencer is up now and has been for at least
    ///         SEQUENCER_GRACE (3,599 s refused, 3,600 s accepted). Used at
    ///         create, where the latest answer is the reference price. Resolve
    ///         reads the sequencer where the round landed instead (see the
    ///         library docs). Reverts are "retry later".
    function requireSequencerUp(address uptimeFeed) internal view {
        (bool ok,, Round memory s) = readLatest(uptimeFeed);
        if (!ok) revert SequencerFeedUnreadable();
        if (s.answer != SEQUENCER_UP) revert SequencerDown();
        if (
            s.startedAt == 0 || s.startedAt > block.timestamp
                || block.timestamp - s.startedAt < SEQUENCER_GRACE
        ) {
            revert SequencerGracePeriod(s.startedAt);
        }
    }

    // ── THE RULE ────────────────────────────────────────────────────────────

    /// @notice Prove that `roundId` is the first usable round written at or
    ///         after `deadline` in phase `phaseId`, and before `evidenceEnd`,
    ///         or revert with the reason. A revert never changes anything: an
    ///         unusable round means "retry with a later round", a wrong id or
    ///         hint is the caller's mistake.
    /// @param evidenceEnd  The market's evidence end: deadline +
    ///         EVIDENCE_WINDOW, plus the exchange closure that window spans,
    ///         fixed at creation (see the library docs).
    /// @param uptimeFeed   The L2 sequencer-uptime feed; zero on an L1.
    /// @param uptimeRoundId The uptime round in effect when `roundId` landed
    ///         (ignored when `uptimeFeed` is zero).
    function firstUsableRound(
        address feed,
        uint16 phaseId,
        uint256 deadline,
        uint256 evidenceEnd,
        address uptimeFeed,
        uint80 roundId,
        uint80 uptimeRoundId
    ) internal view returns (Evidence memory ev) {
        // 1. The round itself: pinned phase, at or after T, before the
        //    evidence end, a positive answer.
        if (phaseOf(roundId) != phaseId) revert RoundWrongPhase(roundId, phaseId);
        Round memory r = readRound(feed, roundId);
        if (!r.exists) revert RoundMissing(roundId);
        if (r.updatedAt < deadline) revert RoundBeforeDeadline(roundId, r.updatedAt);
        if (r.updatedAt >= evidenceEnd) revert RoundAfterEvidenceWindow(roundId, r.updatedAt);
        if (r.answer <= 0) revert RoundInvalid(roundId, r.answer);

        // 2. L2: the sequencer had been up for the grace period when it landed,
        //    read only once that history is final.
        SequencerStatus memory status;
        if (uptimeFeed != address(0)) {
            if (block.timestamp < r.updatedAt + SEQUENCER_FINALITY) {
                revert SequencerHistoryNotFinal(r.updatedAt + SEQUENCER_FINALITY);
            }
            status = _statusInEffect(uptimeFeed, uptimeRoundId, r.updatedAt);
            if (!_usable(status, r.updatedAt)) revert SequencerUnusableAt(roundId);
        }

        // 3. Walk back, inside the phase, to the last round written before T.
        //    Every round passed on the way must be unusable.
        uint64 agg = aggregatorRoundOf(roundId);
        uint256 lastUpdatedAt = r.updatedAt;
        for (uint64 back = 1;; ++back) {
            if (back >= agg) revert NoRoundBeforeDeadline(roundId);
            if (back > MAX_SKIPPED_ROUNDS + 1) revert TooManyRoundsSkipped(roundId);
            uint80 id = roundIdOf(phaseId, agg - back);
            Round memory p = readRound(feed, id);
            if (p.exists) {
                if (p.updatedAt > lastUpdatedAt) revert RoundsOutOfOrder(id);
                if (p.updatedAt < deadline) {
                    ev.prevRoundId = id;
                    ev.skipped = back - 1;
                    break;
                }
                lastUpdatedAt = p.updatedAt;
                if (p.answer > 0) {
                    // A valid answer at or after T, before R: it must have
                    // landed while the sequencer was unusable.
                    if (uptimeFeed == address(0)) revert NotFirstRound(id);
                    status = _statusAt(uptimeFeed, status, p.updatedAt);
                    if (_usable(status, p.updatedAt)) revert NotFirstRound(id);
                }
            }
        }

        ev.roundId = roundId;
        ev.answer = r.answer;
        ev.updatedAt = r.updatedAt;
    }

    // ── Sequencer history ───────────────────────────────────────────────────

    /// The caller's hint must be the status in effect at `t`: it started at or
    /// before `t`, and the next status either started after `t`, or does not
    /// exist and either
    ///   · the hint is the feed's latest round, or
    ///   · the hint is its phase's final status, the proxy has since moved to
    ///     a later phase, and the next phase's first status started after `t`
    ///     (an uptime-feed migration: the old aggregator was the feed at `t`).
    function _statusInEffect(address uptimeFeed, uint80 hint, uint256 t)
        private
        view
        returns (SequencerStatus memory)
    {
        Round memory u = readRound(uptimeFeed, hint);
        if (!u.exists || u.startedAt == 0 || u.startedAt > t) {
            revert UptimeRoundNotInEffect(hint, t);
        }
        uint16 phase = phaseOf(hint);
        Round memory next = readRound(uptimeFeed, roundIdOf(phase, aggregatorRoundOf(hint) + 1));
        if (next.exists) {
            if (next.startedAt <= t) revert UptimeRoundNotInEffect(hint, t);
        } else {
            (bool ok, uint80 latestId,) = readLatest(uptimeFeed);
            if (!ok) revert UptimeRoundNotInEffect(hint, t);
            if (latestId != hint) {
                // phaseOf(latestId) > phase also keeps phase + 1 from overflowing.
                if (phaseOf(latestId) <= phase) revert UptimeRoundNotInEffect(hint, t);
                Round memory first = readRound(uptimeFeed, roundIdOf(phase + 1, 1));
                if (!first.exists || first.startedAt <= t) revert UptimeRoundNotInEffect(hint, t);
            }
        }
        return SequencerStatus({roundId: hint, answer: u.answer, startedAt: u.startedAt});
    }

    /// Step `s` back through the uptime feed, inside its phase, until it is the
    /// status in effect at `t` (t is never later than the time `s` was proven
    /// for, so the cursor only ever moves back). At most MAX_UPTIME_STEPS steps;
    /// it never steps across a phase boundary (see the library docs).
    function _statusAt(address uptimeFeed, SequencerStatus memory s, uint256 t)
        private
        view
        returns (SequencerStatus memory)
    {
        for (uint256 steps = 0;; ++steps) {
            if (s.startedAt <= t) return s;
            uint64 agg = aggregatorRoundOf(s.roundId);
            if (steps == MAX_UPTIME_STEPS || agg <= 1) break;
            uint80 prevId = roundIdOf(phaseOf(s.roundId), agg - 1);
            Round memory u = readRound(uptimeFeed, prevId);
            if (!u.exists || u.startedAt == 0 || u.startedAt > s.startedAt) break;
            s = SequencerStatus({roundId: prevId, answer: u.answer, startedAt: u.startedAt});
        }
        revert UptimeHistoryIncomplete(s.roundId, t);
    }

    /// Up, and up for at least the grace period, at `t` (`s` is in effect at t).
    function _usable(SequencerStatus memory s, uint256 t) private pure returns (bool) {
        return s.answer == SEQUENCER_UP && t - s.startedAt >= SEQUENCER_GRACE;
    }
}
