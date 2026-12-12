// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title SigmaThesisBook
/// @notice The thesis markets' central limit order book: one book per market,
///         YES and NO on one price axis, best price first and oldest first at
///         a price (THESIS-BOOK-SPEC.md, R4–R9). The rules are shared with the
///         Solana escrow and pinned by test/vectors/thesis-book.json.
///
/// ── WHAT IT IS ──
/// Bookkeeping only. It holds resting orders and, per market and key, R12's
/// window and R3.6's count of resting sells, matches an arriving order
/// against the book, and returns every fill with each side's value and rake.
/// It holds no money and no positions, and moves nothing: its escrow (the
/// contract that deployed it, SigmaThesisMarkets) pulls, credits, rakes and
/// pays from what it returns. Only that escrow can change it.
///
/// ── WHY A SEPARATE CONTRACT ──
/// The escrow and the matching engine together pass the 24 KB code limit. The
/// repo forbids DELEGATECALL in these contracts (no linked library, no
/// proxy), so the engine is its own contract, created by the escrow's
/// constructor and called with a plain CALL. Its escrow address is immutable.
///
/// ── THE PACKED INTERFACE ──
/// The escrow sits close to the 24 KB limit, and decoding nested structs costs
/// it code, so the escrow-facing functions return words (bit offsets, low
/// first):
///   summary  id 0-63 | outcome 64-71 | rested 72-135 | restLock 136-199
///   order    word A: owner 0-159 | id 160-223 | kind 224-231
///            word B: usdc 0-63 | shares 64-127          (a released order)
///   fill     word A: maker 0-159 | makerId 160-223 | makerKind 224-231 |
///                    x 232-239 | makerDone 240
///            word B: qty 0-63 | makerValue 64-127 | makerRake 128-191 |
///                    takerValue 192-255
/// A taker's rake is not in the fill: it is the cumulative increment on the
/// taker's own values, in fill order from zero (R5), and the escrow computes
/// it. The views below return plain structs for everyone else.
///
/// ── THE AXIS ──
/// A price is whole cents of the order's own outcome, 1–99. On the YES axis:
///   BUY_YES at p and SELL_NO at p are bids at p and 100 - p;
///   SELL_YES at p and BUY_NO at p are asks at p and 100 - p.
/// A bid crosses an ask when bid x >= ask x. A fill trades at the maker's x;
/// the taker keeps any improvement.
///
/// ── THE THIRD DECISION (founder, 2026-12-11) ──
/// Three of its rules live here, where the escrow's spare bytes are not
/// needed: the feed halt (R3.2: a buy is refused while the escrow says the
/// market's feed is halted), full exits (R3.6: a sell of exactly the owner's
/// free shares of that side, while none of its sells of that side rests, has
/// no minimum) and the rate limit (R12: a fixed window per market and key,
/// read from block.timestamp).
///
/// ── THE SECOND BUILD ROUND (2026-12-12) ──
/// R3.6 is tightened: a full exit is the whole balance of that side, so a
/// key holds at most one sell under the minimum per side. Scanning a side
/// for the owner's sells would cost a loop per order, so the book counts
/// each key's resting SELL_YES and SELL_NO orders in the slot of its R12
/// window: up when a sell rests, down when it leaves (filled to zero as a
/// maker, cancelled, evicted, or returned by the crank).
contract SigmaThesisBook {
    // ── Kinds, sides, outcomes (shared names with the Solana engine) ────────

    uint8 internal constant BUY_YES = 0;
    uint8 internal constant BUY_NO = 1;
    uint8 internal constant SELL_YES = 2;
    uint8 internal constant SELL_NO = 3;

    uint8 internal constant BID = 0;
    uint8 internal constant ASK = 1;

    /// How an order's instruction ended (R6), and how a resting order left
    /// the book later (R8, R9).
    uint8 internal constant FILLED = 1;
    uint8 internal constant REST = 2;
    uint8 internal constant IOC = 3;
    uint8 internal constant FILL_CAP = 4;
    uint8 internal constant BOOK_FULL = 5;
    uint8 internal constant CANCELLED = 6;
    uint8 internal constant CLOSED = 7;
    uint8 internal constant EVICTED = 8;

    /// R1: 0.01 share; the largest order. The rake total is each market's
    /// own (Book.rakeBps), copied from its rates at creation.
    uint64 internal constant LOT = 10_000;
    uint64 internal constant MAX_QTY = 1e15;
    uint256 internal constant BPS = 10_000;

    // ── Errors ──────────────────────────────────────────────────────────────

    error NotEscrow();
    error BookExists(uint256 id);
    // R3's order checks 2–8, run here for the escrow (the escrow runs check
    // 1, the trading gate, before it calls). BadKind is OP's own: a kind
    // outside the four, refused before R3.
    error BadKind();
    error FeedHalted();
    error PriceOutOfRange();
    error BadQuantity();
    error SellsClosed();
    error BelowMinimum();
    error NotEnoughShares();
    error RateLimited();
    error SelfTrade();
    error NotResting();
    error NotOrderOwner();

    // ── Storage ─────────────────────────────────────────────────────────────

    /// One order: two slots. `price` is cents of its own outcome. For a buy,
    /// `lock` is the USDC still held for its remainder (R7) and
    /// `valueFilled` the value its fills have bought (the cumulative rake's
    /// base). A sell's shares are its `rem`. `rem` == 0: not resting. The
    /// seed (order #1) is an order like any other (founder, 2026-12-11).
    struct Order {
        address owner;
        uint8 kind;
        uint8 price;
        uint64 prev;
        uint64 next;
        uint64 rem;
        uint64 valueFilled;
        uint64 lock;
    }

    struct Level {
        uint64 head;
        uint64 tail;
    }

    /// Per market. `bidMap` / `askMap`: bit x is set while level x (1–99) of
    /// that side holds an order, so the best and the worst level are a bit
    /// scan, not a loop over prices.
    struct Book {
        bool exists;
        uint16 sideCap;
        uint8 fillCap;
        /// The market's total rake in bps (R1's `rake`), from its rates.
        uint16 rakeBps;
        uint16 bids;
        uint16 asks;
        uint64 nextId;
        /// R12, copied from the escrow's Limits at creation: at most
        /// `rateMax` counted actions per key in a `rateWindow`-second window.
        uint16 rateMax;
        uint32 rateWindow;
        uint128 bidMap;
        uint128 askMap;
    }

    /// One key in one market, in one slot. R12's fixed window: `count` is
    /// the actions counted in the window that began at `start`; 0 means the
    /// key has no counted action yet. R3.6 (second round, 2026-12-12):
    /// `sellYes` and `sellNo` are the key's resting SELL_YES and SELL_NO
    /// orders, so a full exit is decided without scanning the book. A side
    /// holds at most `sideCap` (≤ uint16) orders, so neither can overflow.
    struct Rate {
        uint64 start;
        uint32 count;
        uint16 sellYes;
        uint16 sellNo;
    }

    /// What an order still held when it left the book: a buy's lock in USDC,
    /// or a sell's shares.
    struct Released {
        uint64 id;
        address owner;
        uint8 kind;
        uint64 usdc;
        uint64 shares;
    }

    address public immutable escrow;

    mapping(uint256 => Book) private _books;
    mapping(uint256 => mapping(uint64 => Order)) private _orders;
    /// key: side * 128 + x
    mapping(uint256 => mapping(uint256 => Level)) private _levels;
    /// R12: per market, per key.
    mapping(uint256 => mapping(address => Rate)) private _rates;

    modifier onlyEscrow() {
        if (msg.sender != escrow) revert NotEscrow();
        _;
    }

    constructor() {
        escrow = msg.sender;
    }

    // ── Escrow entry points ─────────────────────────────────────────────────

    /// Open market `id`'s book with the seed: order #1, a BUY_YES at `price`
    /// owned by the creator who pays it, and from then on an order like any
    /// other: raked, cancellable, evictable ("just the first YES position on
    /// the book", 2026-12-11). The amount includes the fee: the seed is the
    /// largest number of whole lots whose lock, value + Rk(value), fits
    /// `seed`. Returns its size and its lock, the USDC the escrow pulls (the
    /// rest, under one lot's lock, is never taken). The seed is not a
    /// counted action (R12): its owner's window starts at its first order
    /// or cancel. `rateMax` and `rateWindow` are the market's R12 limit.
    function open(
        uint256 id,
        address owner,
        uint8 price,
        uint256 seed,
        uint16 sideCap,
        uint8 fillCap,
        uint16 rakeBps,
        uint16 rateMax,
        uint32 rateWindow
    ) external onlyEscrow returns (uint64 qty, uint64 lock) {
        if (price < 1 || price > 99) revert PriceOutOfRange();
        uint256 lots = (seed * BPS) / ((BPS + rakeBps) * 100 * price);
        while (lots != 0 && _lockOf(lots, price, rakeBps) > seed) --lots;
        if (lots == 0 || lots > MAX_QTY / LOT) revert BadQuantity();
        qty = uint64(lots) * LOT;
        lock = uint64(_lockOf(lots, price, rakeBps));
        Book storage b = _books[id];
        if (b.exists) revert BookExists(id);
        b.exists = true;
        b.sideCap = sideCap;
        b.fillCap = fillCap;
        b.rakeBps = rakeBps;
        b.rateMax = rateMax;
        b.rateWindow = rateWindow;
        b.nextId = 2;
        Order storage o = _orders[id][1];
        o.owner = owner;
        o.kind = BUY_YES;
        o.price = price;
        o.rem = qty;
        o.lock = lock;
        _push(b, id, BID, price, 1);
    }

    /// The arriving order while it matches.
    struct Taker {
        address owner;
        uint64 id;
        uint8 kind;
        uint8 side;
        uint8 x;
        uint64 rem;
        /// The value its fills have bought or sold so far (R5's V).
        uint64 vf;
        uint256 n;
    }

    /// What R3 needs from the escrow: the market's `sells` limit, whether its
    /// settlement feed is halted ("The feed halt": the escrow's disableFeed),
    /// its `minTrade`, and the owner's free shares of the side a sell would
    /// give (a resting sell's shares are not free). Whether a sell of that
    /// side rests, R3.6's other half, is the book's own count. No key is
    /// treated differently: the author's and creator's keys pass the same
    /// checks (no carve-out, founder 2026-12-11).
    struct Terms {
        bool sells;
        bool halted;
        uint128 minTrade;
        uint64 free;
    }

    /// Run R3's checks 2–8 in order, then match an arriving order (R4–R6).
    /// Reverts SelfTrade if the match reaches one of `owner`'s own orders.
    /// Returns the summary word, the evicted order's two words (zero: none)
    /// and two words per fill (see "THE PACKED INTERFACE").
    function place(
        uint256 id,
        address owner,
        uint8 kind,
        uint8 price,
        uint64 qty,
        bool ioc,
        Terms calldata terms
    )
        external
        onlyEscrow
        returns (uint256 summary, uint256 evictedA, uint256 evictedB, uint256[] memory fills)
    {
        if (kind > SELL_NO) revert BadKind();
        bool sell = kind >= SELL_YES;
        // R3.2: a halted feed's market takes no new buys; sells, full exits
        // included, go on.
        if (!sell && terms.halted) revert FeedHalted();
        if (price < 1 || price > 99) revert PriceOutOfRange();
        if (qty == 0 || qty % LOT != 0 || qty > MAX_QTY) revert BadQuantity();
        if (sell && !terms.sells) revert SellsClosed();
        // R3.6: a full exit has no minimum, GTC or IOC. It is a sell of
        // exactly the owner's free shares of that side while none of its
        // sells of that side rests (tightened 2026-12-12), so a key holds at
        // most one sell under the minimum per side.
        if (
            _value(qty, price) < terms.minTrade
                && !(sell && qty == terms.free && _restingSells(id, owner, kind) == 0)
        ) {
            revert BelowMinimum();
        }
        if (sell && terms.free < qty) revert NotEnoughShares();
        Book storage b = _books[id];
        _count(b, id, owner);
        Taker memory t = Taker({
            owner: owner,
            id: b.nextId++,
            kind: kind,
            side: _sideOf(kind),
            x: _axis(kind, price),
            rem: qty,
            vf: 0,
            n: 0
        });
        fills = new uint256[](uint256(b.fillCap) * 2);
        uint8 outcome;

        while (true) {
            if (t.rem == 0) {
                outcome = FILLED;
                break;
            }
            (bool found, uint8 mx) = _bestLevel(b, t.side ^ 1);
            if (!found || (t.side == BID ? t.x < mx : t.x > mx)) break;
            if (t.n == b.fillCap) {
                outcome = FILL_CAP;
                break;
            }
            _fill(b, id, t, mx, fills);
        }

        if (outcome == 0) {
            if (ioc) {
                outcome = IOC;
            } else if ((t.side == BID ? b.bids : b.asks) < b.sideCap) {
                outcome = REST;
            } else {
                (bool has, uint64 vid, uint8 vx) = _victim(b, id, t.side);
                if (has && (t.side == BID ? t.x > vx : t.x < vx)) {
                    (evictedA, evictedB) = _pack(_release(b, id, vid));
                    outcome = REST;
                } else {
                    outcome = BOOK_FULL;
                }
            }
        }

        uint64 restLock;
        uint64 rested;
        if (outcome == REST) {
            restLock = _rest(b, id, t, price);
            rested = t.rem;
        }
        summary = uint256(t.id) | (uint256(outcome) << 64) | (uint256(rested) << 72)
            | (uint256(restLock) << 136);
        uint256 len = t.n * 2;
        assembly ("memory-safe") {
            mstore(fills, len)
        }
    }

    /// One fill against the oldest order at the best opposite level `mx`.
    function _fill(Book storage b, uint256 id, Taker memory t, uint8 mx, uint256[] memory fills)
        private
    {
        uint8 opp = t.side ^ 1;
        uint64 mid = _levels[id][_key(opp, mx)].head;
        Order storage m = _orders[id][mid];
        if (m.owner == t.owner) revert SelfTrade();
        uint64 f = t.rem < m.rem ? t.rem : m.rem;
        uint64 mv = _value(f, _own(m.kind, mx));
        uint64 tv = _value(f, _own(t.kind, mx));
        uint64 mr;
        if (m.kind <= BUY_NO) {
            mr = _rk(m.valueFilled + mv, b.rakeBps) - _rk(m.valueFilled, b.rakeBps);
            m.lock -= mv + mr;
        }
        m.valueFilled += mv;
        t.vf += tv;
        m.rem -= f;
        t.rem -= f;
        uint256 a = uint256(uint160(m.owner)) | (uint256(mid) << 160) | (uint256(m.kind) << 224)
            | (uint256(mx) << 232);
        if (m.rem == 0) {
            a |= uint256(1) << 240;
            _unlink(b, id, opp, mx, mid);
            if (m.kind >= SELL_YES) _sellsMove(id, m.owner, m.kind, false);
        }
        fills[2 * t.n] = a;
        fills[2 * t.n + 1] =
            uint256(f) | (uint256(mv) << 64) | (uint256(mr) << 128) | (uint256(tv) << 192);
        ++t.n;
    }

    /// Rest the taker's remainder at the back of its level; returns its lock
    /// (R7: a buy's lock covers its remainder at its limit, rake included).
    function _rest(Book storage b, uint256 id, Taker memory t, uint8 price) private returns (uint64 lock) {
        Order storage o = _orders[id][t.id];
        o.owner = t.owner;
        o.kind = t.kind;
        o.price = price;
        o.rem = t.rem;
        o.valueFilled = t.vf;
        if (t.kind <= BUY_NO) {
            lock = _restLock(t.rem, price, t.vf, b.rakeBps);
            o.lock = lock;
        } else {
            _sellsMove(id, t.owner, t.kind, true);
        }
        _push(b, id, t.side, t.x, t.id);
    }

    /// R8: the owner takes a resting order back, the seed included. The
    /// escrow has checked that trading is open. Errors in R8's order:
    /// NotResting (an id that never existed included), NotOrderOwner,
    /// RateLimited (R12: an accepted cancel counts like a placement).
    function cancel(uint256 id, address owner, uint64 orderId)
        external
        onlyEscrow
        returns (uint256, uint256)
    {
        Order storage o = _orders[id][orderId];
        if (o.rem == 0) revert NotResting();
        if (o.owner != owner) revert NotOrderOwner();
        Book storage b = _books[id];
        _count(b, id, owner);
        return _pack(_release(b, id, orderId));
    }

    /// R9 (and the cancelled market's close): take up to `max` resting orders
    /// off the book, the seed included, best bid level first, then the best
    /// ask level, oldest first. Returns two words per order released.
    function closeOrders(uint256 id, uint256 max)
        external
        onlyEscrow
        returns (uint256[] memory out)
    {
        Book storage b = _books[id];
        uint256 total = uint256(b.bids) + b.asks;
        if (max > total) max = total;
        out = new uint256[](max * 2);
        for (uint256 i; i < max; ++i) {
            (bool found, uint8 x) = _bestLevel(b, BID);
            uint8 side = BID;
            if (!found) {
                (, x) = _bestLevel(b, ASK);
                side = ASK;
            }
            (out[2 * i], out[2 * i + 1]) = _pack(_release(b, id, _levels[id][_key(side, x)].head));
        }
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function orderOf(uint256 id, uint64 orderId) external view returns (Order memory) {
        return _orders[id][orderId];
    }

    function bookOf(uint256 id) external view returns (Book memory) {
        return _books[id];
    }

    /// The best level on `side` (0 bid, 1 ask), or found = false.
    function bestLevel(uint256 id, uint8 side) external view returns (bool found, uint8 x) {
        return _bestLevel(_books[id], side);
    }

    /// The order ids resting at level `x` of `side`, oldest first.
    function levelOrders(uint256 id, uint8 side, uint8 x) external view returns (uint64[] memory ids) {
        uint256 n;
        for (uint64 o = _levels[id][_key(side, x)].head; o != 0; o = _orders[id][o].next) ++n;
        ids = new uint64[](n);
        n = 0;
        for (uint64 o = _levels[id][_key(side, x)].head; o != 0; o = _orders[id][o].next) ids[n++] = o;
    }

    /// R12: `owner`'s window in market `id` as stored: where it began and
    /// the actions counted in it (count 0: no counted action yet). A window
    /// that has run out restarts at the key's next counted action.
    function rateOf(uint256 id, address owner) external view returns (uint64 start, uint32 count) {
        Rate memory r = _rates[id][owner];
        return (r.start, r.count);
    }

    /// R3.6: how many of `owner`'s SELL_YES and SELL_NO orders rest in market
    /// `id`. A sell under the minimum is a full exit only while the count of
    /// its side is 0.
    function restingSellsOf(uint256 id, address owner) external view returns (uint16 sellYes, uint16 sellNo) {
        Rate memory r = _rates[id][owner];
        return (r.sellYes, r.sellNo);
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /// R12: count an accepted placement or cancel by `owner`, or refuse it.
    /// The window is fixed: (now, 0) for a key with no counted action yet,
    /// or once now >= start + rateWindow; otherwise the stored one. Its count
    /// must be under rateMax; the action then stores (start, count + 1). A
    /// refused instruction reverts, and its count with it.
    function _count(Book storage b, uint256 id, address owner) private {
        Rate storage r = _rates[id][owner];
        uint64 start = r.start;
        uint32 count = r.count;
        if (count == 0 || block.timestamp >= uint256(start) + b.rateWindow) {
            start = uint64(block.timestamp);
            count = 0;
        }
        if (count >= b.rateMax) revert RateLimited();
        r.start = start;
        r.count = count + 1;
    }

    // The arithmetic below is internal, not private, only so a test harness
    // can replay the shared file's value, rake, lock and seed sections
    // through this exact code; nothing outside the contract can call it.

    /// R1: value(q, p) = q * p / 100, exact because q is a multiple of LOT.
    function _value(uint64 q, uint8 c) internal pure returns (uint64) {
        return uint64((uint256(q) * c) / 100);
    }

    /// R1: Rk(V) = ceil(V * rake / 10,000), at the market's own rake.
    function _rk(uint64 v, uint16 rakeBps) internal pure returns (uint64) {
        return uint64((uint256(v) * rakeBps + BPS - 1) / BPS);
    }

    /// R7 and R11.4: the lock of a buy's remainder `left` at `price`, its
    /// fills having bought `vf` so far: value(left, p) + Rk(vf + value) -
    /// Rk(vf), the seed's included.
    function _restLock(uint64 left, uint8 price, uint64 vf, uint16 rakeBps) internal pure returns (uint64) {
        uint64 v = _value(left, price);
        return v + _rk(vf + v, rakeBps) - _rk(vf, rakeBps);
    }

    /// The lock of `lots` whole lots bought at `price` from nothing:
    /// value + Rk(value), in 256 bits (the seed's sizing tests candidates).
    function _lockOf(uint256 lots, uint8 price, uint16 rakeBps) internal pure returns (uint256) {
        uint256 v = (lots * LOT * price) / 100;
        return v + (v * rakeBps + BPS - 1) / BPS;
    }

    function _sideOf(uint8 kind) private pure returns (uint8) {
        return (kind == BUY_YES || kind == SELL_NO) ? BID : ASK;
    }

    function _axis(uint8 kind, uint8 price) private pure returns (uint8) {
        return (kind == BUY_YES || kind == SELL_YES) ? price : 100 - price;
    }

    /// The order's own-outcome price at axis x.
    function _own(uint8 kind, uint8 x) private pure returns (uint8) {
        return (kind == BUY_YES || kind == SELL_YES) ? x : 100 - x;
    }

    function _key(uint8 side, uint8 x) private pure returns (uint256) {
        return uint256(side) * 128 + x;
    }

    /// Best level: the highest bid, the lowest ask.
    function _bestLevel(Book storage b, uint8 side) private view returns (bool, uint8) {
        uint256 map = side == BID ? b.bidMap : b.askMap;
        if (map == 0) return (false, 0);
        return (true, uint8(side == BID ? Math.log2(map) : Math.log2(map & (~map + 1))));
    }

    /// R6's victim on `side`: the newest order at the worst level (the
    /// lowest bid, the highest ask). The seed is an order like any other.
    function _victim(Book storage b, uint256 id, uint8 side)
        private
        view
        returns (bool, uint64, uint8)
    {
        uint256 map = side == BID ? b.bidMap : b.askMap;
        if (map == 0) return (false, 0, 0);
        uint8 x = uint8(side == BID ? Math.log2(map & (~map + 1)) : Math.log2(map));
        return (true, _levels[id][_key(side, x)].tail, x);
    }

    function _push(Book storage b, uint256 id, uint8 side, uint8 x, uint64 oid) private {
        Level storage l = _levels[id][_key(side, x)];
        if (l.tail == 0) {
            l.head = oid;
            if (side == BID) b.bidMap |= uint128(1) << x;
            else b.askMap |= uint128(1) << x;
        } else {
            _orders[id][l.tail].next = oid;
            _orders[id][oid].prev = l.tail;
        }
        l.tail = oid;
        if (side == BID) ++b.bids;
        else ++b.asks;
    }

    function _unlink(Book storage b, uint256 id, uint8 side, uint8 x, uint64 oid) private {
        Order storage o = _orders[id][oid];
        Level storage l = _levels[id][_key(side, x)];
        if (o.prev == 0) l.head = o.next;
        else _orders[id][o.prev].next = o.next;
        if (o.next == 0) l.tail = o.prev;
        else _orders[id][o.next].prev = o.prev;
        o.prev = 0;
        o.next = 0;
        if (l.head == 0) {
            if (side == BID) b.bidMap &= ~(uint128(1) << x);
            else b.askMap &= ~(uint128(1) << x);
        }
        if (side == BID) --b.bids;
        else --b.asks;
    }

    function _pack(Released memory rel) private pure returns (uint256, uint256) {
        return (
            uint256(uint160(rel.owner)) | (uint256(rel.id) << 160) | (uint256(rel.kind) << 224),
            uint256(rel.usdc) | (uint256(rel.shares) << 64)
        );
    }

    /// Take a resting order off the book and report what it still held. The
    /// one path for a cancel, an eviction and the crank: a sell that leaves
    /// here leaves its owner's R3.6 count.
    function _release(Book storage b, uint256 id, uint64 oid) private returns (Released memory rel) {
        Order storage o = _orders[id][oid];
        uint8 side = _sideOf(o.kind);
        _unlink(b, id, side, _axis(o.kind, o.price), oid);
        rel.id = oid;
        rel.owner = o.owner;
        rel.kind = o.kind;
        if (o.kind <= BUY_NO) {
            rel.usdc = o.lock;
        } else {
            rel.shares = o.rem;
            _sellsMove(id, o.owner, o.kind, false);
        }
        o.rem = 0;
        o.lock = 0;
    }

    // ── R3.6's resting sells (second round, 2026-12-12) ─────────────────────

    /// How many of `owner`'s `kind` sells (SELL_YES or SELL_NO) rest in
    /// market `id`.
    function _restingSells(uint256 id, address owner, uint8 kind) private view returns (uint16) {
        Rate storage r = _rates[id][owner];
        return kind == SELL_YES ? r.sellYes : r.sellNo;
    }

    /// One of `owner`'s `kind` sells rested (`up`) or left the book: filled
    /// to zero as a maker, cancelled, evicted or returned by the crank. Every
    /// sell that leaves rested once through _rest, so a count is never
    /// lowered below zero; the arithmetic is checked all the same, so a
    /// broken count reverts instead of wrapping.
    function _sellsMove(uint256 id, address owner, uint8 kind, bool up) private {
        Rate storage r = _rates[id][owner];
        if (kind == SELL_YES) r.sellYes = up ? r.sellYes + 1 : r.sellYes - 1;
        else r.sellNo = up ? r.sellNo + 1 : r.sellNo - 1;
    }
}
