// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaThesisEscrow} from "./SigmaThesisEscrow.sol";
import {SigmaThesisBook} from "./SigmaThesisBook.sol";

/// @title SigmaThesisMarkets
/// @notice The deployable EVM stock thesis escrow: SigmaThesisEscrow (terms,
///         lifecycle, Chainlink settlement, custody, the 3/1/1 rake) with a
///         central limit order book for its markets (THESIS-BOOK-SPEC.md,
///         founder decision 2026-12-11: "Replace the constant-product AMM with a
///         central limit order book for binary YES/NO markets").
///
/// ── HOW A MARKET TRADES ──
///   · The creator's seed is order #1: a YES bid at the seed price (50¢ from
///     the app), sized from the amount asked with the fee included (the
///     largest whole lots whose lock fits), and only that lock is pulled.
///     After that it is an order like any other: raked, cancellable,
///     evictable ("just the first YES position on the book", 2026-12-11).
///   · Anyone posts BUY_YES or BUY_NO at 1–99¢, and, while the market's
///     `sells` flag is on (copied from Limits at creation; the deploy sets it
///     on, as decided 2026-12-11), SELL_YES or SELL_NO of shares they
///     hold. A NO bid at q is a YES ask at 100 - q, so believers and doubters
///     meet on one book. No key is carved out: the author's and creator's
///     keys trade both sides like anyone's.
///   · An arriving order matches in its own transaction (SigmaThesisBook), at
///     most `fillCap` fills; the rest rests (GTC) or is never taken (IOC).
///   · Every buy, the seed included, pays 5% of its value on top,
///     cumulatively per order, split 3/1/1 (or 3/2 when the author creates)
///     by the core's `_accrueRake` and held until settlement. Sells pay none.
///   · The third decision (2026-12-11), enforced by the book: each key's
///     placements and cancels are rate-limited per market (R12, Limits
///     `rateMax` per `rateWindow`, copied at creation); a sell of a whole
///     free balance has no minimum while none of the owner's sells of that
///     side rests (R3.6, tightened 2026-12-12; the book counts them); and
///     while the market's feed is disabled (disableFeed, at once) every buy
///     is refused with FeedHalted, while sells, cancels, resting orders and
///     the crank go on.
///   · Settlement: one unit per winning share. A void collects the rake (the
///     legs are paid as on resolution) and refunds what each key's fills
///     cost without it when no share ever changed hands, else 50¢ a share.
///
/// ── WHAT IT NEVER DOES ──
/// Sigma never trades, nobody is ever made short (every fill is between two
/// orders their owners placed), no one's loss is capped, and there is no
/// price cap beyond 1–99¢. Gas policy is not here and must never be
/// (CLAUDE.md).
contract SigmaThesisMarkets is SigmaThesisEscrow {
    // ── Constants (R1; shared with the Solana engine) ───────────────────────

    uint8 internal constant BUY_YES = 0;
    uint8 internal constant BUY_NO = 1;
    uint8 internal constant SELL_YES = 2;
    uint8 internal constant SELL_NO = 3;


    /// Order outcomes and OrderEnded reasons, SigmaThesisBook's codes: 1
    /// filled, 2 rest, 3 ioc, 4 fill cap, 5 book full, 6 cancelled, 7 closed,
    /// 8 evicted.
    uint8 internal constant ENDED_FILLED = 1;
    uint8 internal constant OUTCOME_REST = 2;
    uint8 internal constant ENDED_CANCELLED = 6;
    uint8 internal constant ENDED_CLOSED = 7;
    uint8 internal constant ENDED_EVICTED = 8;

    // ── Errors ──────────────────────────────────────────────────────────────
    // R3's order checks 2–8 and R8's order errors are SigmaThesisBook's
    // (BadKind, FeedHalted, PriceOutOfRange, BadQuantity, SellsClosed,
    // BelowMinimum, NotEnoughShares, RateLimited, SelfTrade, NotResting,
    // NotOrderOwner); they bubble up unchanged.

    error TradingOpen(uint256 id);

    // ── State ───────────────────────────────────────────────────────────────

    /// One key's holdings in one market: free shares (a resting sell's shares
    /// are in the book), and what its fills cost: `paidValue` is exactly what
    /// a void with no sale refunds; `rakePaid` is collected whatever happens.
    struct Position {
        uint64 yes;
        uint64 no;
        uint64 paidValue;
        uint64 rakePaid;
    }

    /// Per market. `sets` is the number of $1 sets in the vault (YES held =
    /// NO held = sets). `sells` is the Limits flag copied at creation.
    struct Pool {
        uint128 sets;
        bool sells;
        bool anyFill;
        bool anyTransfer;
        /// The market's total rake in bps, from its snapshotted rates (R1).
        uint16 rakeBps;
    }

    SigmaThesisBook public immutable book;

    mapping(uint256 => Pool) private _pools;
    mapping(uint256 => mapping(address => Position)) private _positions;
    /// USDC a key is owed outside its shares: a maker's sale proceeds, an
    /// evicted or closed order's lock. Withdrawable any time.
    mapping(uint256 => mapping(address => uint256)) private _credits;

    // ── Events ──────────────────────────────────────────────────────────────

    /// The money an order moved is in the core's StakeReceived (pulled) and
    /// PaidOut (a seller's proceeds) events of the same transaction.
    event OrderPlaced(
        uint256 indexed id,
        uint64 indexed orderId,
        address indexed owner,
        uint8 kind,
        uint8 price,
        uint64 qty,
        bool ioc,
        uint8 outcome,
        uint64 rested
    );
    /// One fill at the maker's axis price `x` (R5). `makerRake` is a buy
    /// maker's cumulative rake increment on this fill, the seed's included;
    /// `takerRake` is the same for a buy taker; both are zero on a sell side.
    /// A maker that this fill empties gets its OrderEnded(filled) right
    /// after; the taker's OrderPlaced comes first in the instruction.
    event Filled(
        uint256 indexed id,
        uint64 indexed makerId,
        uint64 indexed takerId,
        uint8 x,
        uint64 qty,
        uint64 makerValue,
        uint64 makerRake,
        uint64 takerValue,
        uint64 takerRake
    );
    event OrderEnded(
        uint256 indexed id,
        uint64 indexed orderId,
        address indexed owner,
        uint8 reason,
        uint64 usdc,
        uint64 shares
    );
    event CreditWithdrawn(uint256 indexed id, address indexed owner, address caller, uint256 amount);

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
    {
        book = new SigmaThesisBook();
    }

    // ── Trading ─────────────────────────────────────────────────────────────

    /// @notice Post an order (R3–R7). Buys pull exactly what their fills cost
    ///         plus the lock for what rests; sells pay their proceeds now.
    ///         While the market's feed is halted, buys are refused.
    /// @param kind  0 BUY_YES, 1 BUY_NO, 2 SELL_YES, 3 SELL_NO.
    /// @param price Whole cents of the order's own outcome, 1–99.
    /// @param qty   Share units ($1 a share pays 1e6), a multiple of LOT.
    /// @param ioc   true: whatever does not fill now is never taken.
    function placeOrder(uint256 id, uint8 kind, uint8 price, uint64 qty, bool ioc)
        external
        nonReentrant
        returns (uint64 orderId)
    {
        Market memory m = _tradableMarket(id);
        bool buy = kind <= BUY_NO;
        Pool storage pl = _pools[id];
        Position storage p = _positions[id][msg.sender];
        (uint256 summary, uint256 evA, uint256 evB, uint256[] memory fills) = book.place(
            id,
            msg.sender,
            kind,
            price,
            qty,
            ioc,
            SigmaThesisBook.Terms({
                sells: pl.sells,
                halted: _feedHalted(m.feed),
                minTrade: m.minTrade,
                free: kind == SELL_NO ? p.no : p.yes
            })
        );
        orderId = uint64(summary);
        uint64 rested = uint64(summary >> 72);
        uint256 nFills = fills.length / 2;
        emit OrderPlaced(id, orderId, msg.sender, kind, price, qty, ioc, uint8(summary >> 64), rested);

        // A buy pays first, so every rake below is charged on money the
        // market already holds: what its fills cost, plus the lock for what
        // rests. The taker's rake is the cumulative increment on its own
        // values, in fill order from zero (R5).
        if (buy) {
            uint256 pulled = uint64(summary >> 136);
            uint256 v;
            for (uint256 i; i < nFills; ++i) {
                uint256 tv = fills[2 * i + 1] >> 192;
                pulled += tv + _rk(v + tv, pl.rakeBps) - _rk(v, pl.rakeBps);
                v += tv;
            }
            if (pulled != 0) _pullStake(id, msg.sender, pulled);
        }

        uint256 shares;
        uint256 value;
        uint256 rake;
        for (uint256 i; i < nFills; ++i) {
            uint256 a = fills[2 * i];
            uint256 w = fills[2 * i + 1];
            uint64 f = uint64(w);
            uint64 tv = uint64(w >> 192);
            uint64 tr;
            if (buy) {
                tr = uint64(_rk(value + tv, pl.rakeBps) - _rk(value, pl.rakeBps));
                if (tr != 0) _accrueRake(id, tv, tr);
                rake += tr;
            }
            shares += f;
            value += tv;
            uint8 makerKind = uint8(a >> 224);
            _applyMaker(id, a, w, makerKind);
            // Two buys mint sets; two sells merge them; a buy and a sell move
            // shares between keys (R5).
            if (buy && makerKind <= BUY_NO) {
                pl.sets += f;
            } else {
                pl.anyTransfer = true;
                if (!buy && makerKind > BUY_NO) pl.sets -= f;
            }
            emit Filled(
                id, uint64(a >> 160), orderId, uint8(a >> 232), f, uint64(w >> 64), uint64(w >> 128), tv, tr
            );
            if ((a >> 240) & 1 == 1) _ended(id, a, ENDED_FILLED, 0);
        }
        if (nFills != 0) pl.anyFill = true;

        if (buy) {
            if (kind == BUY_YES) p.yes += uint64(shares);
            else p.no += uint64(shares);
            p.paidValue += uint64(value);
            p.rakePaid += uint64(rake);
        } else {
            uint64 taken = uint64(shares) + rested;
            if (kind == SELL_YES) p.yes -= taken;
            else p.no -= taken;
            if (value != 0) _payOut(id, msg.sender, value);
        }

        if (evA != 0) _returnToOwner(id, evA, evB, ENDED_EVICTED);
    }

    /// @notice Take a resting order back while trading is open (R8). A buy's
    ///         lock is paid back now; a sell's shares return to the owner.
    ///         Not blocked by the pause or a halted feed: it only returns
    ///         money. It counts toward the owner's R12 limit.
    function cancelOrder(uint256 id, uint64 orderId) external nonReentrant {
        Market memory m = _market(id);
        if (m.status != Status.Open || block.timestamp >= m.closeAt) revert TradingClosed(id);
        (uint256 a, uint256 w) = book.cancel(id, msg.sender, orderId);
        uint64 shares = uint64(w >> 64);
        if (shares != 0) _returnShares(id, msg.sender, uint8(a >> 224), shares);
        if (uint64(w) != 0) _payOut(id, msg.sender, uint64(w));
        _ended(id, a, ENDED_CANCELLED, w);
    }

    /// @notice After the trading close, or once the market is settled or
    ///         cancelled, take up to `max` resting orders off the book (R9).
    ///         Locks become credits, sells' shares return. Permissionless.
    function closeOrders(uint256 id, uint256 max) external nonReentrant returns (uint256 n) {
        Market memory m = _market(id);
        if (m.status == Status.None) revert MarketNotFound(id);
        if (m.status == Status.Open && block.timestamp < m.closeAt) revert TradingOpen(id);
        uint256[] memory rel = book.closeOrders(id, max);
        n = rel.length / 2;
        for (uint256 i; i < n; ++i) {
            _returnToOwner(id, rel[2 * i], rel[2 * i + 1], ENDED_CLOSED);
        }
    }

    /// @notice Pay `owner` its credit in market `id`, in any status. Anyone
    ///         may call it (a keeper can return money); only `owner` is paid.
    function withdrawCredit(uint256 id, address owner) external nonReentrant returns (uint256 amount) {
        amount = _credits[id][owner];
        if (amount == 0) revert NothingToWithdraw();
        _credits[id][owner] = 0;
        _payOut(id, owner, amount);
        emit CreditWithdrawn(id, owner, msg.sender, amount);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function positionOf(uint256 id, address owner)
        external
        view
        returns (Position memory position, uint256 credit)
    {
        return (_positions[id][owner], _credits[id][owner]);
    }

    function poolOf(uint256 id) external view returns (Pool memory) {
        return _pools[id];
    }

    // ── The seam ────────────────────────────────────────────────────────────

    /// The seed: the book sizes it (whole lots at `seedPrice`, checked 1–99¢,
    /// the fee included) and only its lock is pulled. The book copies the
    /// market's caps and its R12 limit from the limits of the moment.
    function _poolOpen(uint256 id, address creator, uint256 seed, uint8 seedPrice, Limits memory l)
        internal
        override
    {
        Market memory m = _market(id);
        uint16 rakeBps = m.sigmaBps + m.authorBps + m.creatorBps;
        _pools[id].sells = l.sells;
        _pools[id].rakeBps = rakeBps;
        (uint64 qty, uint64 lock) =
            book.open(id, creator, seedPrice, seed, l.sideCap, l.fillCap, rakeBps, l.rateMax, l.rateWindow);
        _pullStake(id, creator, lock);
        emit OrderPlaced(id, 1, creator, BUY_YES, seedPrice, qty, false, OUTCOME_REST, qty);
    }

    function _poolCancellable(uint256 id) internal view override returns (bool) {
        return !_pools[id].anyFill;
    }

    /// The rake is charged per fill, never at settlement.
    function _poolSettlementRake(uint256, Outcome) internal pure override returns (uint256, uint256) {
        return (0, 0);
    }

    /// One unit per winning share, plus any credit. Paid once: a credit that
    /// arrives later (an order closed after this claim) is claimable again.
    function _poolPayout(uint256 id, address owner, Outcome outcome)
        internal
        override
        returns (uint256 amount)
    {
        Position storage p = _positions[id][owner];
        amount = (outcome == Outcome.Yes ? p.yes : p.no) + _credits[id][owner];
        p.yes = 0;
        p.no = 0;
        _credits[id][owner] = 0;
    }

    /// R10's void. The rake is always collected: the core paid the legs at
    /// the void, as on resolution, so no refund includes it. No share ever
    /// changed hands (`anyTransfer`, set only by NORMAL_YES, NORMAL_NO and
    /// MERGE fills): exactly what the key's fills cost without the rake,
    /// `paidValue`. Otherwise: 50¢ a share. Both plus credit; with the legs,
    /// both pay out the vault to the unit.
    function _poolRefund(uint256 id, address owner) internal override returns (uint256 amount) {
        Position storage p = _positions[id][owner];
        amount = (_pools[id].anyTransfer ? (uint256(p.yes) + p.no) / 2 : p.paidValue) + _credits[id][owner];
        delete _positions[id][owner];
        _credits[id][owner] = 0;
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /// R1: Rk(V) = ceil(V * rake / 10,000), at the market's own rake total
    /// (its snapshotted rates; the core's _accrueRake splits each r by them).
    function _rk(uint256 v, uint256 rakeBps) private pure returns (uint256) {
        return (v * rakeBps + 9_999) / 10_000;
    }

    /// The maker's side of a fill (words A and B of the book's packed fill):
    /// a buyer gets its shares (its money is the lock the market already
    /// holds) and pays its rake from it; a seller is owed its proceeds.
    function _applyMaker(uint256 id, uint256 a, uint256 w, uint8 makerKind) private {
        address maker = address(uint160(a));
        uint64 f = uint64(w);
        uint64 mv = uint64(w >> 64);
        uint64 mr = uint64(w >> 128);
        if (makerKind <= BUY_NO) {
            Position storage mp = _positions[id][maker];
            if (makerKind == BUY_YES) mp.yes += f;
            else mp.no += f;
            mp.paidValue += mv;
            mp.rakePaid += mr;
            if (mr != 0) _accrueRake(id, mv, mr);
        } else {
            _credits[id][maker] += mv;
        }
    }

    /// An order left the book without its owner in the transaction (words A
    /// and B of a released order): its lock becomes a credit, its shares
    /// return.
    function _returnToOwner(uint256 id, uint256 a, uint256 w, uint8 reason) private {
        address owner = address(uint160(a));
        uint64 usdc = uint64(w);
        uint64 shares = uint64(w >> 64);
        if (usdc != 0) _credits[id][owner] += usdc;
        if (shares != 0) _returnShares(id, owner, uint8(a >> 224), shares);
        _ended(id, a, reason, w);
    }

    /// OrderEnded for a released or filled order (word A; word B is what it
    /// still held, zero for a fill).
    function _ended(uint256 id, uint256 a, uint8 reason, uint256 w) private {
        emit OrderEnded(id, uint64(a >> 160), address(uint160(a)), reason, uint64(w), uint64(w >> 64));
    }

    function _returnShares(uint256 id, address owner, uint8 kind, uint64 shares) private {
        Position storage p = _positions[id][owner];
        if (kind == SELL_YES) p.yes += shares;
        else p.no += shares;
    }
}
