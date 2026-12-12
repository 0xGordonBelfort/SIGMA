// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaThesisMarkets} from "../../contracts/evm/SigmaThesisMarkets.sol";
import {SigmaThesisBook} from "../../contracts/evm/SigmaThesisBook.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {MockThesisFeed, MockThesisUSDC} from "./SigmaThesisEscrowMocks.sol";

/// Replays the shared order-book vectors, test/vectors/thesis-book.json (the
/// Solana escrow's engine writes and byte-compares it; THESIS-BOOK-SPEC.md,
/// "The shared file"), through the deployable OP escrow. Every step's result,
/// id, fills, money moved, outcome and ended orders, the whole state after
/// it (book, positions, sets, legs, vault), and every settlement must match
/// to the unit.
///
/// The founder's third decision (2026-12-11) in the file:
///   · every step carries `t`, whole seconds since the market's creation: the
///     replay sets the clock to exactly creation + t before the step (t never
///     decreases, and each scenario's closes_at must be OP's trading close),
///     so R12's windows, which the book reads from block.timestamp, and the
///     close run on the file's time;
///   · each scenario's terms carry `rate_max` and `rate_window`, OP's Limits,
///     and every position row carries the key's stored R12 window, checked
///     against the book's rateOf after every step;
///   · the op `halt` halts the scenario's feed from that step on: OP's
///     disableFeed, by the authority;
///   · a void pays the legs, as a resolution does, and refunds no rake.
///
/// The second build round (2026-12-12) in the file:
///   · R3.6's tighter full exit: a sell under the minimum is a full exit only
///     while none of the key's sells of that side rests. OP's book decides
///     that from its own count per (market, key), never from a scan, so after
///     every step the replay checks the count (restingSellsOf) against the
///     key's resting sells in the file's book. A count that drifts from the
///     book would otherwise show only when the key next sells under the
///     minimum, which the file may never do;
///   · the halt's switch (the founder: "No, keep exits"): exits after a halt
///     fill and set any_transfer, and the void pays 50/50. The step state's
///     any_transfer and each void's rule already pin it.
///
/// Decoding is by key name (vm.parseJsonType with the type strings below,
/// whose struct names are this file's own), so the order of the file's keys,
/// and any key this replay does not read, change nothing; a key it reads that
/// is missing fails the decode.
///
/// One scenario at a time: the file is several MB, so each scenario is
/// decoded on its own and the memory it used is handed back before the next.
contract SigmaThesisMarketsVectorsTest is Test {
    string internal constant FILE = "test/vectors/thesis-book.json";

    uint256 internal constant MONDAY = 1_797_206_400;
    uint256 internal constant NOW0 = MONDAY + 15 hours;
    uint64 internal constant T = uint64(MONDAY + 1 days + 16 hours);
    uint64 internal constant CLOSE = T - 1 hours;
    uint256 internal constant ABOVE = 101e8;
    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant OVERRIDE = address(0x0FE4);
    address internal constant TREASURY = address(0x7EEA);

    // ── The file's shapes: each struct's fields in the order of its type
    //    string, which names the JSON keys. ──

    string internal constant SCENARIO_TYPE =
        "VxScenario(string about,string author,string author_bps,string closes_at,string creator,"
        "string creator_bps,string fill_cap,string[] keys,string max_seed,string min_seed,string min_trade,"
        "string name,string rake_bps,string rate_max,string rate_window,string rates,bool sells,"
        "VxSettlement[] settlements,string side_cap,VxStep[] steps)"
        "VxEnded(string id,string key,string kind,string left,string lock,string price,string reason)"
        "VxFill(string maker,string maker_id,string maker_kind,string maker_left,string maker_rake,"
        "string maker_value,string qty,string taker_rake,string taker_value,string type,string x)"
        "VxPayout(string amount,string key)"
        "VxSettlement(string ending,string leg_author,string leg_creator,string leg_sigma,"
        "VxPayout[] payouts,string rule,string total)"
        "VxState(bool any_fill,bool any_transfer,string[][] asks,string[][] bids,string leg_author,"
        "string leg_creator,string leg_sigma,string next_id,string[][] positions,string sets,"
        "string status,string vault)"
        "VxStep(string amount,VxEnded[] ended,VxFill[] fills,string id,string key,string kind,"
        "string lock,string op,string outcome,string paid,string price,string pulled,string qty,"
        "string rested,string result,VxState state,string t,string target,string tif)";

    struct JFill {
        string maker;
        string makerId;
        string makerKind;
        string makerLeft;
        string makerRake;
        string makerValue;
        string qty;
        string takerRake;
        string takerValue;
        string fillType;
        string x;
    }

    struct JEnded {
        string id;
        string key;
        string kind;
        string left;
        string lock;
        string price;
        string reason;
    }

    struct JState {
        bool anyFill;
        bool anyTransfer;
        string[][] asks;
        string[][] bids;
        string legAuthor;
        string legCreator;
        string legSigma;
        string nextId;
        string[][] positions;
        string sets;
        string status;
        string vault;
    }

    struct JStep {
        string amount;
        JEnded[] ended;
        JFill[] fills;
        string id;
        string key;
        string kind;
        string lock;
        string op;
        string outcome;
        string paid;
        string price;
        string pulled;
        string qty;
        string rested;
        string result;
        JState state;
        /// Seconds since the market's creation.
        string t;
        string target;
        string tif;
    }

    struct JPayout {
        string amount;
        string key;
    }

    struct JSettlement {
        string ending;
        string legAuthor;
        string legCreator;
        string legSigma;
        JPayout[] payouts;
        string rule;
        string total;
    }

    struct JScenario {
        string about;
        string author;
        string authorBps;
        /// The trading close, in seconds after creation.
        string closesAt;
        string creator;
        string creatorBps;
        string fillCap;
        string[] keys;
        string maxSeed;
        string minSeed;
        string minTrade;
        string name;
        string rakeBps;
        /// R12, the scenario's terms.
        string rateMax;
        string rateWindow;
        string rates;
        bool sells;
        JSettlement[] settlements;
        string sideCap;
        JStep[] steps;
    }

    MockThesisFeed internal feed;
    MockThesisFeed internal uptime;
    MockThesisUSDC internal usdc;
    uint80 internal upRound;

    // Per scenario.
    SigmaThesisMarkets internal esc;
    SigmaThesisBook internal book;
    uint256 internal id;
    string[] internal keys;
    mapping(bytes32 => uint256) internal inOf;
    mapping(bytes32 => uint256) internal outOf;
    mapping(uint64 => uint64) internal leftBefore;
    string internal ctx;

    function setUp() public {
        vm.warp(NOW0);
        feed = new MockThesisFeed(8, "NVDA-USD (24/5)");
        feed.push(100e8, NOW0 - 10 minutes);
        uptime = new MockThesisFeed(0, "L2 Sequencer Uptime Status Feed");
        uptime.setMissingReverts(true);
        upRound = uptime.pushTo(1, 0, NOW0 - 30 days, NOW0 - 30 days);
        usdc = new MockThesisUSDC();
    }

    function test_sharedVectors() public {
        string memory json = vm.readFile(FILE);
        uint256 snap = vm.snapshotState();
        uint256 n;
        uint256 steps;
        for (;; ++n) {
            // Every call below copies the whole file into memory: hand the
            // scenario's memory back after it, or it grows without bound.
            uint256 fmp;
            assembly ("memory-safe") {
                fmp := mload(0x40)
            }
            string memory path = string.concat(".scenarios[", vm.toString(n), "]");
            if (!vm.keyExistsJson(json, path)) break;
            JScenario memory sc = abi.decode(vm.parseJsonType(json, path, SCENARIO_TYPE), (JScenario));
            _scenario(sc);
            steps += sc.steps.length;
            vm.revertToState(snap);
            snap = vm.snapshotState();
            assembly ("memory-safe") {
                mstore(0x40, fmp)
            }
        }
        assertGt(n, 0, "no scenarios in the shared file");
        emit log_named_uint("scenarios replayed", n);
        emit log_named_uint("steps replayed", steps);
    }

    // ── One scenario ────────────────────────────────────────────────────────

    function _u(string memory s) internal pure returns (uint256) {
        return vm.parseUint(s);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _addr(string memory key) internal pure returns (address) {
        return address(uint160(uint256(keccak256(bytes(string.concat("thesis-book:", key))))));
    }

    function _scenario(JScenario memory sc) internal {
        SigmaThesisEscrow.FeedInit[] memory fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
        SigmaThesisEscrow.Limits memory l = SigmaThesisEscrow.Limits({
            minWindow: 24 hours,
            maxWindow: 30 days,
            closeBuffer: 1 hours,
            createExtraAge: 3 days,
            sessionOpen: 14 hours + 30 minutes,
            sessionClose: 20 hours,
            sessionDays: SigmaTradingHours.MONDAY_TO_FRIDAY,
            minDistanceBps: 50,
            minSeed: uint128(_u(sc.minSeed)),
            maxSeed: uint128(_u(sc.maxSeed)),
            minTrade: uint128(_u(sc.minTrade)),
            sideCap: uint16(_u(sc.sideCap)),
            fillCap: uint8(_u(sc.fillCap)),
            sells: sc.sells,
            rateMax: uint16(_u(sc.rateMax)),
            rateWindow: uint32(_u(sc.rateWindow))
        });
        // The file's terms are within OP's compiled bounds, or the deploy
        // below refuses them (InvalidLimits): the $1 floor, R12's bounds.
        esc = new SigmaThesisMarkets(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), l, fs);
        book = esc.book();
        delete keys;
        for (uint256 i; i < sc.keys.length; ++i) {
            keys.push(sc.keys[i]);
            address a = _addr(sc.keys[i]);
            usdc.mint(a, 10_000_000_000e6);
            vm.prank(a);
            usdc.approve(address(esc), type(uint256).max);
            inOf[keccak256(bytes(sc.keys[i]))] = 0;
            outOf[keccak256(bytes(sc.keys[i]))] = 0;
        }
        // The rates follow from the keys (the core snapshots 3/1/1, or 3/2
        // when one key both authors and creates): check the file agrees.
        bool same = _eq(sc.author, sc.creator);
        assertEq(_u(sc.rakeBps), 500, string.concat(sc.name, ": rake"));
        assertEq(_u(sc.authorBps), same ? 200 : 100, string.concat(sc.name, ": author rate"));
        assertEq(_u(sc.creatorBps), same ? 0 : 100, string.concat(sc.name, ": creator rate"));
        assertEq(sc.rates, same ? "creator_is_author" : "three_one_one", string.concat(sc.name, ": rate case"));
        // The file's trading close is OP's: the market below is created at
        // NOW0 (t = 0) and closes at CLOSE, so t runs on the same clock.
        assertEq(_u(sc.closesAt), CLOSE - NOW0, string.concat(sc.name, ": closes_at"));

        for (uint256 i; i < sc.steps.length; ++i) {
            ctx = string.concat(sc.name, "#", vm.toString(i), " ", sc.steps[i].op, " t=", sc.steps[i].t);
            _clock(sc.steps[i]);
            _step(sc, sc.steps[i]);
        }
        for (uint256 i; i < sc.settlements.length; ++i) {
            uint256 s = vm.snapshotState();
            _settle(sc, sc.settlements[i]);
            vm.revertToState(s);
        }
    }

    // ── One step ────────────────────────────────────────────────────────────

    /// The chain's clock for a step: the market's creation (NOW0, the create
    /// step's t = 0) plus the step's t, exactly ("The replays set the chain's
    /// clock to creation + t before the step"), so R12's windows and the
    /// trading close run on the file's time. The file keeps t non-decreasing;
    /// its trading steps come before closes_at, the close of a market still
    /// open runs at closes_at itself, and a market cancelled by cancel_market
    /// closes at once, at its own t.
    function _clock(JStep memory st) internal {
        uint256 at = NOW0 + _u(st.t);
        assertGe(at, vm.getBlockTimestamp(), string.concat(ctx, ": t went backwards"));
        vm.warp(at);
    }

    function _step(JScenario memory sc, JStep memory st) internal {
        _snapLeft();
        address who = bytes(st.key).length == 0 ? address(this) : _addr(st.key);
        uint256 before = usdc.balanceOf(who);
        vm.recordLogs();
        (bool ok, bytes memory ret) = _call(sc, st, who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        string memory result = ok ? "ok" : _errorName(st.op, ret);
        if (!ok && _eq(st.op, "withdraw") && _eq(result, "NothingToWithdraw")) {
            // A withdraw with no credit pays nothing; OP reverts it instead.
            result = "ok";
        }
        assertEq(result, st.result, string.concat(ctx, ": result"));
        uint256 afterBal = usdc.balanceOf(who);
        uint256 pulled = before > afterBal ? before - afterBal : 0;
        uint256 paid = afterBal > before ? afterBal - before : 0;
        if (bytes(st.key).length != 0) {
            inOf[keccak256(bytes(st.key))] += pulled;
            outOf[keccak256(bytes(st.key))] += paid;
        }
        if (ok) _checkStep(st, ret, logs, pulled, paid);
        _checkState(st.state);
    }

    function _call(JScenario memory sc, JStep memory st, address who) internal returns (bool, bytes memory) {
        bytes32 op = keccak256(bytes(st.op));
        if (op == keccak256("create")) {
            vm.prank(who);
            return address(esc).call(
                abi.encodeCall(
                    SigmaThesisEscrow.createMarket,
                    (address(feed), true, ABOVE, CLOSE, T, 0, _addr(sc.author), _u(st.amount), uint8(_u(st.price)))
                )
            );
        }
        if (op == keccak256("place")) {
            vm.prank(who);
            return address(esc).call(
                abi.encodeCall(
                    SigmaThesisMarkets.placeOrder,
                    (id, _kind(st.kind), uint8(_u(st.price)), uint64(_u(st.qty)), _eq(st.tif, "IOC"))
                )
            );
        }
        if (op == keccak256("cancel")) {
            vm.prank(who);
            return address(esc).call(abi.encodeCall(SigmaThesisMarkets.cancelOrder, (id, uint64(_u(st.target)))));
        }
        if (op == keccak256("cancel_market")) {
            vm.prank(who);
            return address(esc).call(abi.encodeCall(SigmaThesisEscrow.cancelMarket, (id)));
        }
        if (op == keccak256("withdraw")) {
            vm.prank(who);
            return address(esc).call(abi.encodeCall(SigmaThesisMarkets.withdrawCredit, (id, who)));
        }
        if (op == keccak256("close")) {
            // The R9 crank: at closes_at (CLOSE) on a market still open, at
            // once on a cancelled one. Earlier, OP refuses it (TradingOpen).
            return address(esc).call(abi.encodeCall(SigmaThesisMarkets.closeOrders, (id, 1_000)));
        }
        if (op == keccak256("halt")) {
            // "The feed halt": the authority's disableFeed, at once. One-way
            // in the file; a halt of a halted feed changes nothing.
            (bool enabled,,) = esc.feeds(address(feed));
            if (!enabled) return (true, "");
            vm.prank(AUTHORITY);
            return address(esc).call(abi.encodeCall(SigmaThesisEscrow.disableFeed, (address(feed))));
        }
        revert(string.concat(ctx, ": unknown op"));
    }

    function _checkStep(JStep memory st, bytes memory ret, Vm.Log[] memory logs, uint256 pulled, uint256 paid)
        internal
    {
        bytes32 op = keccak256(bytes(st.op));
        assertEq(pulled, _u(st.pulled), string.concat(ctx, ": pulled"));
        assertEq(paid, _u(st.paid), string.concat(ctx, ": paid"));
        if (op == keccak256("create")) {
            id = abi.decode(ret, (uint256));
            SigmaThesisBook.Order memory seed = book.orderOf(id, 1);
            assertEq(uint256(1), _u(st.id), string.concat(ctx, ": seed id"));
            assertEq(seed.rem, _u(st.rested), string.concat(ctx, ": seed size"));
            assertEq(seed.rem, _u(st.qty), string.concat(ctx, ": seed qty"));
            assertEq(seed.lock, _u(st.lock), string.concat(ctx, ": seed lock"));
            return;
        }
        if (op == keccak256("place")) {
            uint64 oid = abi.decode(ret, (uint64));
            assertEq(oid, _u(st.id), string.concat(ctx, ": id"));
            (uint8 outcome, uint64 rested) = _placed(logs);
            assertEq(_outcomeName(outcome), st.outcome, string.concat(ctx, ": outcome"));
            assertEq(rested, _u(st.rested), string.concat(ctx, ": rested"));
            uint64 lock = outcome == 2 && _kind(st.kind) <= 1 ? book.orderOf(id, oid).lock : 0;
            assertEq(lock, _u(st.lock), string.concat(ctx, ": lock"));
            _checkFills(st.fills, logs, _kind(st.kind));
        }
        _checkEnded(st.ended, logs);
    }

    function _placed(Vm.Log[] memory logs) internal view returns (uint8 outcome, uint64 rested) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(esc) && logs[i].topics[0] == SigmaThesisMarkets.OrderPlaced.selector) {
                (,,,, outcome, rested) = abi.decode(logs[i].data, (uint8, uint8, uint64, bool, uint8, uint64));
            }
        }
    }

    function _checkFills(JFill[] memory want, Vm.Log[] memory logs, uint8 takerKind) internal view {
        uint256 k;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(esc) || logs[i].topics[0] != SigmaThesisMarkets.Filled.selector) continue;
            assertLt(k, want.length, string.concat(ctx, ": more fills than the file"));
            JFill memory f = want[k++];
            uint64 makerId = uint64(uint256(logs[i].topics[2]));
            (uint8 x, uint64 qty, uint64 mv, uint64 mr, uint64 tv, uint64 tr) =
                abi.decode(logs[i].data, (uint8, uint64, uint64, uint64, uint64, uint64));
            SigmaThesisBook.Order memory mo = book.orderOf(id, makerId);
            assertEq(makerId, _u(f.makerId), string.concat(ctx, ": fill maker id"));
            assertEq(mo.owner, _addr(f.maker), string.concat(ctx, ": fill maker key"));
            assertEq(_kindName(mo.kind), f.makerKind, string.concat(ctx, ": fill maker kind"));
            assertEq(_fillType(takerKind, mo.kind), f.fillType, string.concat(ctx, ": fill type"));
            assertEq(x, _u(f.x), string.concat(ctx, ": fill x"));
            assertEq(qty, _u(f.qty), string.concat(ctx, ": fill qty"));
            assertEq(mv, _u(f.makerValue), string.concat(ctx, ": fill maker value"));
            assertEq(mr, _u(f.makerRake), string.concat(ctx, ": fill maker rake"));
            assertEq(tv, _u(f.takerValue), string.concat(ctx, ": fill taker value"));
            assertEq(tr, _u(f.takerRake), string.concat(ctx, ": fill taker rake"));
            assertEq(mo.rem, _u(f.makerLeft), string.concat(ctx, ": fill maker left"));
        }
        assertEq(k, want.length, string.concat(ctx, ": fewer fills than the file"));
    }

    function _checkEnded(JEnded[] memory want, Vm.Log[] memory logs) internal view {
        uint256 k;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(esc) || logs[i].topics[0] != SigmaThesisMarkets.OrderEnded.selector) continue;
            (uint8 reason, uint64 usdcBack, uint64 sharesBack) = abi.decode(logs[i].data, (uint8, uint64, uint64));
            if (reason == 1) continue; // a fill ends a maker; the file lists those in the fills
            assertLt(k, want.length, string.concat(ctx, ": more ended orders than the file"));
            JEnded memory e = want[k++];
            uint64 oid = uint64(uint256(logs[i].topics[2]));
            SigmaThesisBook.Order memory o = book.orderOf(id, oid);
            assertEq(oid, _u(e.id), string.concat(ctx, ": ended id"));
            assertEq(address(uint160(uint256(logs[i].topics[3]))), _addr(e.key), string.concat(ctx, ": ended key"));
            assertEq(_kindName(o.kind), e.kind, string.concat(ctx, ": ended kind"));
            assertEq(o.price, _u(e.price), string.concat(ctx, ": ended price"));
            assertEq(o.kind <= 1 ? leftBefore[oid] : sharesBack, _u(e.left), string.concat(ctx, ": ended left"));
            assertEq(usdcBack, _u(e.lock), string.concat(ctx, ": ended lock"));
            assertEq(_reasonName(reason), e.reason, string.concat(ctx, ": ended reason"));
        }
        assertEq(k, want.length, string.concat(ctx, ": fewer ended orders than the file"));
    }

    /// What every resting order holds before a step: an evicted, cancelled
    /// or closed buy reports its remaining size, which its event does not
    /// carry.
    function _snapLeft() internal {
        if (address(book) == address(0)) return;
        SigmaThesisBook.Book memory b = book.bookOf(id);
        if (!b.exists) return;
        for (uint64 o = 1; o < b.nextId; ++o) leftBefore[o] = book.orderOf(id, o).rem;
    }

    function _checkState(JState memory s) internal view {
        if (address(book) == address(0) || !book.bookOf(id).exists) {
            // A refused create: nothing exists yet.
            assertEq(_u(s.sets) + _u(s.vault), 0, string.concat(ctx, ": no market, no state"));
            return;
        }
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        SigmaThesisMarkets.Pool memory pl = esc.poolOf(id);
        assertEq(
            m.status == SigmaThesisEscrow.Status.Voided ? "voided" : "open", s.status, string.concat(ctx, ": status")
        );
        assertEq(pl.sets, _u(s.sets), string.concat(ctx, ": sets"));
        assertEq(m.heldSigma, _u(s.legSigma), string.concat(ctx, ": leg sigma"));
        assertEq(m.heldAuthor, _u(s.legAuthor), string.concat(ctx, ": leg author"));
        assertEq(m.heldCreator, _u(s.legCreator), string.concat(ctx, ": leg creator"));
        assertEq(pl.anyFill, s.anyFill, string.concat(ctx, ": any fill"));
        assertEq(pl.anyTransfer, s.anyTransfer, string.concat(ctx, ": any transfer"));
        assertEq(m.held, _u(s.vault), string.concat(ctx, ": vault"));
        assertEq(book.bookOf(id).nextId, _u(s.nextId), string.concat(ctx, ": next id"));
        _checkSide(0, s.bids);
        _checkSide(1, s.asks);
        assertEq(s.positions.length, keys.length, string.concat(ctx, ": position rows"));
        for (uint256 i; i < keys.length; ++i) {
            string[] memory row = s.positions[i];
            // [key, yes, no, paid_value, rake_paid, credit, in, out,
            //  window_start, window_count]
            assertEq(row.length, 10, string.concat(ctx, ": position row shape"));
            assertEq(row[0], keys[i], string.concat(ctx, ": position key order"));
            (SigmaThesisMarkets.Position memory p, uint256 credit) = esc.positionOf(id, _addr(keys[i]));
            assertEq(p.yes, _u(row[1]), string.concat(ctx, ": YES of ", keys[i]));
            assertEq(p.no, _u(row[2]), string.concat(ctx, ": NO of ", keys[i]));
            assertEq(p.paidValue, _u(row[3]), string.concat(ctx, ": paid value of ", keys[i]));
            assertEq(p.rakePaid, _u(row[4]), string.concat(ctx, ": rake paid of ", keys[i]));
            assertEq(credit, _u(row[5]), string.concat(ctx, ": credit of ", keys[i]));
            assertEq(inOf[keccak256(bytes(keys[i]))], _u(row[6]), string.concat(ctx, ": in of ", keys[i]));
            assertEq(outOf[keccak256(bytes(keys[i]))], _u(row[7]), string.concat(ctx, ": out of ", keys[i]));
            // R12's stored window, as the book keeps it: where it began (a
            // block time; the file's is in t's seconds) and its count. (0, 0)
            // until the key's first counted action.
            (uint64 ws, uint32 wc) = book.rateOf(id, _addr(keys[i]));
            assertEq(ws == 0 ? 0 : uint256(ws) - NOW0, _u(row[8]), string.concat(ctx, ": window start of ", keys[i]));
            assertEq(wc, _u(row[9]), string.concat(ctx, ": window count of ", keys[i]));
            // R3.6's other half (second round, 2026-12-12): the book's count
            // of the key's resting SELL_YES and SELL_NO orders, which decides
            // whether a sell under the minimum is a full exit, is the key's
            // sells in the file's book: SELL_YES rest among the asks, SELL_NO
            // among the bids.
            (uint16 sy, uint16 sn) = book.restingSellsOf(id, _addr(keys[i]));
            assertEq(sy, _resting(s.asks, keys[i], "SELL_YES"), string.concat(ctx, ": resting SELL_YES of ", keys[i]));
            assertEq(sn, _resting(s.bids, keys[i], "SELL_NO"), string.concat(ctx, ": resting SELL_NO of ", keys[i]));
        }
    }

    /// How many of `key`'s orders of `kind` rest on one side of the file's
    /// book (rows [x, id, key, kind, price, left, lock]).
    function _resting(string[][] memory side, string memory key, string memory kind)
        internal
        pure
        returns (uint256 n)
    {
        for (uint256 j; j < side.length; ++j) {
            if (_eq(side[j][2], key) && _eq(side[j][3], kind)) ++n;
        }
    }

    /// The book side in priority order: best level first, oldest first.
    function _checkSide(uint8 side, string[][] memory want) internal view {
        SigmaThesisBook.Book memory b = book.bookOf(id);
        uint256 map = side == 0 ? b.bidMap : b.askMap;
        uint256 k;
        for (uint256 j; j < 99; ++j) {
            uint8 x = side == 0 ? uint8(99 - j) : uint8(1 + j);
            if ((map >> x) & 1 == 0) continue;
            uint64[] memory ids = book.levelOrders(id, side, x);
            for (uint256 q; q < ids.length; ++q) {
                assertLt(k, want.length, string.concat(ctx, ": more resting orders than the file"));
                string[] memory row = want[k++];
                SigmaThesisBook.Order memory o = book.orderOf(id, ids[q]);
                assertEq(x, _u(row[0]), string.concat(ctx, ": book x"));
                assertEq(ids[q], _u(row[1]), string.concat(ctx, ": book id"));
                assertEq(o.owner, _addr(row[2]), string.concat(ctx, ": book key"));
                assertEq(_kindName(o.kind), row[3], string.concat(ctx, ": book kind"));
                assertEq(o.price, _u(row[4]), string.concat(ctx, ": book price"));
                assertEq(o.rem, _u(row[5]), string.concat(ctx, ": book left"));
                assertEq(o.kind <= 1 ? o.lock : 0, _u(row[6]), string.concat(ctx, ": book lock"));
            }
        }
        assertEq(k, want.length, string.concat(ctx, ": fewer resting orders than the file"));
    }

    // ── Settlement ──────────────────────────────────────────────────────────

    /// A resolution or a void, then every key's claim or refund. The legs
    /// are paid on every ending, a void's included (R10: the rake is always
    /// collected), and with the payouts they are the whole vault.
    function _settle(JScenario memory sc, JSettlement memory se) internal {
        ctx = string.concat(sc.name, " settle ", se.ending);
        bool voided = esc.getMarket(id).status == SigmaThesisEscrow.Status.Voided;
        bool isVoid = _eq(se.ending, "VOID");
        if (isVoid) {
            if (!voided) {
                vm.warp(esc.overrideOpensAt(id));
                vm.prank(OVERRIDE);
                esc.overrideVoid(id);
            }
            // R10's two rules: refund until a share changed hands, then half.
            assertEq(se.rule, esc.poolOf(id).anyTransfer ? "half" : "refund", string.concat(ctx, ": rule"));
        } else {
            uint80 r = feed.push(_eq(se.ending, "YES") ? int256(102e8) : int256(100e8), uint256(T) + 60);
            if (vm.getBlockTimestamp() < uint256(T) + 2 hours) vm.warp(uint256(T) + 2 hours);
            esc.resolve(id, r, upRound);
        }
        uint256 total;
        for (uint256 i; i < se.payouts.length; ++i) {
            address payee = _addr(se.payouts[i].key);
            // The file records nothing owed as 0; OP refuses it with
            // NothingToClaim, and with nothing else.
            (bool ok, bytes memory ret) = address(esc).call(
                isVoid
                    ? abi.encodeCall(SigmaThesisEscrow.refundFor, (id, payee))
                    : abi.encodeCall(SigmaThesisEscrow.claimFor, (id, payee))
            );
            uint256 got;
            if (ok) {
                got = abi.decode(ret, (uint256));
            } else {
                assertEq(
                    bytes4(ret),
                    SigmaThesisEscrow.NothingToClaim.selector,
                    string.concat(ctx, ": refusal of ", se.payouts[i].key)
                );
            }
            assertEq(got, _u(se.payouts[i].amount), string.concat(ctx, ": payout of ", se.payouts[i].key));
            total += got;
        }
        address author = _addr(sc.author);
        address creator = _addr(sc.creator);
        uint256 a = esc.feesOwed(author);
        uint256 c = author == creator ? 0 : esc.feesOwed(creator);
        assertEq(esc.feesOwed(TREASURY), _u(se.legSigma), string.concat(ctx, ": leg sigma"));
        assertEq(a, _u(se.legAuthor), string.concat(ctx, ": leg author"));
        assertEq(c, _u(se.legCreator), string.concat(ctx, ": leg creator"));
        assertEq(total + esc.feesOwed(TREASURY) + a + c, _u(se.total), string.concat(ctx, ": total"));
        assertEq(esc.getMarket(id).held, 0, string.concat(ctx, ": the vault is paid out"));
    }

    // ── Names ───────────────────────────────────────────────────────────────

    function _kind(string memory k) internal pure returns (uint8) {
        bytes32 h = keccak256(bytes(k));
        if (h == keccak256("BUY_YES")) return 0;
        if (h == keccak256("BUY_NO")) return 1;
        if (h == keccak256("SELL_YES")) return 2;
        if (h == keccak256("SELL_NO")) return 3;
        return 255;
    }

    function _kindName(uint8 k) internal pure returns (string memory) {
        if (k == 0) return "BUY_YES";
        if (k == 1) return "BUY_NO";
        if (k == 2) return "SELL_YES";
        return "SELL_NO";
    }

    /// R5's fill type for a taker and a maker of these kinds (one a bid, the
    /// other an ask): two buys mint a set, two sells merge one, and a buy and
    /// a sell of one outcome move shares between keys.
    function _fillType(uint8 taker, uint8 maker) internal pure returns (string memory) {
        bool takerBuys = taker <= 1;
        bool makerBuys = maker <= 1;
        if (takerBuys && makerBuys) return "MINT";
        if (!takerBuys && !makerBuys) return "MERGE";
        return taker == 0 || taker == 2 ? "NORMAL_YES" : "NORMAL_NO";
    }

    function _outcomeName(uint8 o) internal pure returns (string memory) {
        if (o == 1) return "filled";
        if (o == 2) return "rest";
        if (o == 3) return "ioc";
        if (o == 4) return "fill_cap";
        if (o == 5) return "book_full";
        return "";
    }

    function _reasonName(uint8 r) internal pure returns (string memory) {
        if (r == 6) return "cancelled";
        if (r == 7) return "closed";
        if (r == 8) return "evicted";
        return "filled";
    }

    /// OP's revert, named as the file names it. On OP a market that is not
    /// open refuses orders and cancels with the core's status errors; R3 and
    /// R8 call that TradingClosed.
    function _errorName(string memory op, bytes memory err) internal pure returns (string memory) {
        bytes4 s = bytes4(err);
        bool trade = keccak256(bytes(op)) == keccak256("place") || keccak256(bytes(op)) == keccak256("cancel");
        if (s == SigmaThesisEscrow.TradingClosed.selector) return "TradingClosed";
        if (s == SigmaThesisEscrow.MarketNotOpen.selector) return trade ? "TradingClosed" : "MarketNotOpen";
        if (s == SigmaThesisEscrow.NotCreator.selector) return "NotCreator";
        if (s == SigmaThesisEscrow.MarketTraded.selector) return "MarketTraded";
        if (s == SigmaThesisEscrow.SeedOutOfRange.selector) return "SeedOutOfRange";
        if (s == SigmaThesisEscrow.NothingToWithdraw.selector) return "NothingToWithdraw";
        if (s == SigmaThesisBook.FeedHalted.selector) return "FeedHalted";
        if (s == SigmaThesisBook.PriceOutOfRange.selector) return "PriceOutOfRange";
        if (s == SigmaThesisBook.BadQuantity.selector) return "BadQuantity";
        if (s == SigmaThesisBook.SellsClosed.selector) return "SellsClosed";
        if (s == SigmaThesisBook.BelowMinimum.selector) return "BelowMinimum";
        if (s == SigmaThesisBook.NotEnoughShares.selector) return "NotEnoughShares";
        if (s == SigmaThesisBook.RateLimited.selector) return "RateLimited";
        if (s == SigmaThesisBook.SelfTrade.selector) return "SelfTrade";
        if (s == SigmaThesisBook.NotResting.selector) return "NotResting";
        if (s == SigmaThesisBook.NotOrderOwner.selector) return "NotOrderOwner";
        return string.concat("unmapped revert ", vm.toString(abi.encodePacked(s)));
    }
}
