//! The thesis market's order book (docs/platform-audit-2026-12-08/THESIS-BOOK-SPEC.md,
//! rules R1–R12). It replaces the constant-product pool: on 2026-12-11 the
//! founder chose a central limit order book for binary YES/NO markets, as on
//! Polymarket, for both escrows. His second decision the same day made the
//! seed an ordinary order (raked, cancellable, evictable, its amount including
//! the fee), turned sells on, and carved out no key: the author's and the
//! creator's keys trade both sides like any other.
//!
//! Pure integer code over a fixed-layout book, with no accounts, clock or
//! transfers. The program runs it over its zero-copy `ThesisBook` account; the
//! vectors generator (`book_vectors`) runs the same functions over an owned copy
//! and writes test/vectors/thesis-book.json, which the OP escrow replays.
//!
//! - One book per market. YES and NO share one axis of whole cents: an order for
//!   YES at p sits at x = p, an order for NO at x = 100 − p. Bids are BUY_YES and
//!   SELL_NO, asks are SELL_YES and BUY_NO, and a bid and an ask cross when the
//!   bid's x is at least the ask's.
//! - Best price first, then oldest. A maker always trades at its own limit; the
//!   taker keeps any improvement. At most `fill_cap` fills per instruction.
//! - Matching runs in two phases. `plan` reads the book and decides every fill,
//!   the outcome and any eviction, or refuses; `apply` then changes the book and
//!   the market. A refusal changes nothing, and the program checks the makers'
//!   accounts between the two.
//! - Positions belong to the caller: `apply` returns what each party gets, and
//!   `Position`'s methods book it.

use anchor_lang::prelude::{zero_copy, Pubkey};
use bytemuck::Zeroable;

/// R1: every quantity is a whole number of lots of 10,000 share units (0.01 share).
pub const LOT: u64 = 10_000;
/// R1: the largest order, 10^15 share units (a billion shares).
pub const MAX_QTY: u64 = 1_000_000_000_000_000;
/// R1: prices are whole cents.
pub const PRICE_MIN: u8 = 1;
pub const PRICE_MAX: u8 = 99;
/// Basis-point denominator.
pub const BPS: u64 = 10_000;
/// The compiled bounds on the config's caps, the same on both chains (64 a side
/// fits Solana's book in one allocation). Each market copies its caps from config.
pub const SIDE_CAP_MIN: u16 = 1;
pub const SIDE_CAP_MAX: u16 = 64;
pub const FILL_CAP_MIN: u8 = 1;
pub const FILL_CAP_MAX: u8 = 32;
/// The seed is always order #1.
pub const SEED_ID: u64 = 1;
/// Price levels per side, indexed by x from 1 to 99 (0 is unused).
pub const LEVELS: usize = 100;
/// Trading stops clamp(window ÷ 10, 60 s, 1 h) before the deadline (unchanged).
pub const CLOSE_LEAD_MIN_SECS: i64 = 60;
pub const CLOSE_LEAD_MAX_SECS: i64 = 3_600;

/// Refusals, under the spec's names. The shared file records them by name,
/// because the two chains number their errors differently.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BookError {
    // R3, in the order checked. TradingClosed is also R8's first check, and
    // RateLimited (R12) its last.
    TradingClosed,
    FeedHalted,
    PriceOutOfRange,
    BadQuantity,
    SellsClosed,
    BelowMinimum,
    NotEnoughShares,
    RateLimited,
    // R4.
    SelfTrade,
    // R8, cancel(id), after TradingClosed.
    NotResting,
    NotOrderOwner,
    // R8, cancel_market.
    MarketNotOpen,
    NotCreator,
    MarketTraded,
    // The seed: SeedOutOfRange, then PriceOutOfRange, then BadQuantity.
    SeedOutOfRange,
    // Beyond the spec's list: config outside its compiled bounds; the close
    // crank while trading is open; settling an open market; arithmetic; and a
    // book that fails its own invariants (never expected).
    BadConfig,
    TradingOpen,
    NotSettled,
    Overflow,
    Corrupt,
}

use BookError::*;

/// R2: the four order kinds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    BuyYes,
    BuyNo,
    SellYes,
    SellNo,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::BuyYes, Kind::BuyNo, Kind::SellYes, Kind::SellNo];

    /// The byte a book slot stores; 0 marks an empty slot.
    pub fn code(self) -> u8 {
        match self {
            Kind::BuyYes => 1,
            Kind::BuyNo => 2,
            Kind::SellYes => 3,
            Kind::SellNo => 4,
        }
    }

    pub fn from_code(c: u8) -> Option<Kind> {
        match c {
            1 => Some(Kind::BuyYes),
            2 => Some(Kind::BuyNo),
            3 => Some(Kind::SellYes),
            4 => Some(Kind::SellNo),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Kind::BuyYes => "BUY_YES",
            Kind::BuyNo => "BUY_NO",
            Kind::SellYes => "SELL_YES",
            Kind::SellNo => "SELL_NO",
        }
    }

    pub fn is_buy(self) -> bool {
        matches!(self, Kind::BuyYes | Kind::BuyNo)
    }

    /// Does the order deal in YES shares (else NO)?
    pub fn is_yes(self) -> bool {
        matches!(self, Kind::BuyYes | Kind::SellYes)
    }

    pub fn side(self) -> Side {
        match self {
            Kind::BuyYes | Kind::SellNo => Side::Bid,
            Kind::SellYes | Kind::BuyNo => Side::Ask,
        }
    }

    /// R2: the order's place on the YES axis. It is its own inverse, so it also
    /// gives the order's own price at axis price x.
    pub fn axis(self, p: u8) -> u8 {
        if self.is_yes() {
            p
        } else {
            100 - p
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Bid,
    Ask,
}

impl Side {
    pub fn ix(self) -> usize {
        match self {
            Side::Bid => 0,
            Side::Ask => 1,
        }
    }

    pub fn other(self) -> Side {
        match self {
            Side::Bid => Side::Ask,
            Side::Ask => Side::Bid,
        }
    }

    /// Is x strictly better than y for an order on this side?
    pub fn better(self, x: u8, y: u8) -> bool {
        match self {
            Side::Bid => x > y,
            Side::Ask => x < y,
        }
    }

    /// The level `rank` steps from this side's best end (rank 0..99).
    fn level(self, rank: usize) -> usize {
        match self {
            Side::Bid => 99 - rank,
            Side::Ask => 1 + rank,
        }
    }
}

/// R2: time in force. GTC rests whatever does not fill; IOC never rests.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tif {
    Gtc,
    Ioc,
}

impl Tif {
    pub fn name(self) -> &'static str {
        match self {
            Tif::Gtc => "GTC",
            Tif::Ioc => "IOC",
        }
    }
}

/// R5: what a fill does, by the kinds of its bid and its ask.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FillType {
    /// BUY_YES × BUY_NO: f YES and f NO are created.
    Mint,
    /// BUY_YES × SELL_YES: f YES change hands.
    NormalYes,
    /// SELL_NO × BUY_NO: f NO change hands.
    NormalNo,
    /// SELL_NO × SELL_YES: f YES and f NO are destroyed.
    Merge,
}

impl FillType {
    pub fn of(bid: Kind, ask: Kind) -> Result<FillType, BookError> {
        match (bid, ask) {
            (Kind::BuyYes, Kind::BuyNo) => Ok(FillType::Mint),
            (Kind::BuyYes, Kind::SellYes) => Ok(FillType::NormalYes),
            (Kind::SellNo, Kind::BuyNo) => Ok(FillType::NormalNo),
            (Kind::SellNo, Kind::SellYes) => Ok(FillType::Merge),
            _ => Err(Corrupt),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            FillType::Mint => "MINT",
            FillType::NormalYes => "NORMAL_YES",
            FillType::NormalNo => "NORMAL_NO",
            FillType::Merge => "MERGE",
        }
    }
}

/// R6: how a placement ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Filled,
    FillCap,
    Ioc,
    Rest,
    BookFull,
}

impl Outcome {
    pub fn name(self) -> &'static str {
        match self {
            Outcome::Filled => "filled",
            Outcome::FillCap => "fill_cap",
            Outcome::Ioc => "ioc",
            Outcome::Rest => "rest",
            Outcome::BookFull => "book_full",
        }
    }
}

/// Why a resting order left the book.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndReason {
    Filled,
    Cancelled,
    Closed,
    Evicted,
}

impl EndReason {
    pub fn name(self) -> &'static str {
        match self {
            EndReason::Filled => "filled",
            EndReason::Cancelled => "cancelled",
            EndReason::Closed => "closed",
            EndReason::Evicted => "evicted",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Open,
    ResolvedYes,
    ResolvedNo,
    Voided,
}

/// The market's rake in basis points: its total and the author's and creator's
/// legs. Sigma takes the rest. When one key is both author and creator it takes
/// both legs as the author's (200 and 0), never two legs to one key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rates {
    pub rake_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
}

impl Rates {
    /// D3, 2026-12-11: 5% in total, Sigma 3%, author 1%, creator 1%.
    pub const THREE_ONE_ONE: Rates = Rates { rake_bps: 500, author_bps: 100, creator_bps: 100 };
    /// The author creates: Sigma 3%, author 2%.
    pub const CREATOR_IS_AUTHOR: Rates = Rates { rake_bps: 500, author_bps: 200, creator_bps: 0 };

    /// A market's rates from the config's three legs.
    pub fn for_market(sigma_bps: u16, author_bps: u16, creator_bps: u16, author_is_creator: bool) -> Result<Rates, BookError> {
        let total = sigma_bps as u64 + author_bps as u64 + creator_bps as u64;
        if total > BPS {
            return Err(BadConfig);
        }
        let rake_bps = total as u16;
        Ok(if author_is_creator {
            Rates { rake_bps, author_bps: author_bps + creator_bps, creator_bps: 0 }
        } else {
            Rates { rake_bps, author_bps, creator_bps }
        })
    }

    pub fn sigma_bps(self) -> u16 {
        self.rake_bps - self.author_bps - self.creator_bps
    }

    /// The total must be above 0: the leg split divides by it.
    fn valid(self) -> bool {
        self.rake_bps > 0
            && self.rake_bps as u64 <= BPS
            && self.author_bps as u32 + self.creator_bps as u32 <= self.rake_bps as u32
    }
}

/// The rake's three legs, held in the market until settlement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Legs {
    pub sigma: u64,
    pub author: u64,
    pub creator: u64,
}

impl Legs {
    pub fn total(&self) -> Option<u64> {
        self.sigma.checked_add(self.author)?.checked_add(self.creator)
    }

    pub fn add(&mut self, o: Legs) -> Result<(), BookError> {
        self.sigma = self.sigma.checked_add(o.sigma).ok_or(Overflow)?;
        self.author = self.author.checked_add(o.author).ok_or(Overflow)?;
        self.creator = self.creator.checked_add(o.creator).ok_or(Overflow)?;
        Ok(())
    }
}

/// R1: value(q, p) = q × p ÷ 100, exact for a whole number of lots.
pub fn value(q: u64, p: u8) -> Result<u64, BookError> {
    u64::try_from(q as u128 * p as u128 / 100).map_err(|_| Overflow)
}

/// R1: Rk(V) = ceil(V × rake ÷ 10,000), the rake on buys of total value V.
pub fn rk(v: u64, rake_bps: u16) -> u64 {
    // (V × rake + 9,999) ÷ 10,000; at most v when rake_bps ≤ 10,000, so it fits.
    (v as u128 * rake_bps as u128).div_ceil(BPS as u128) as u64
}

/// R5: a buy order whose fills so far are worth `v_before` fills `v` more. It
/// pays r = Rk(v_before + v) − Rk(v_before), so an order's fills together pay
/// exactly Rk(its total), as one buy of that size would. The legs split r.
pub fn fill_rake(v_before: u64, v: u64, rates: Rates) -> Result<(u64, Legs), BookError> {
    let after = v_before.checked_add(v).ok_or(Overflow)?;
    let r = rk(after, rates.rake_bps) - rk(v_before, rates.rake_bps);
    Ok((r, split(r, rates)))
}

/// R5: the legs of one buyer's r: author = floor(r × author ÷ rake), creator
/// likewise, and Sigma takes the rest.
pub fn split(r: u64, rates: Rates) -> Legs {
    if rates.rake_bps == 0 {
        return Legs { sigma: r, author: 0, creator: 0 };
    }
    let author = (r as u128 * rates.author_bps as u128 / rates.rake_bps as u128) as u64;
    let creator = (r as u128 * rates.creator_bps as u128 / rates.rake_bps as u128) as u64;
    Legs { sigma: r - author - creator, author, creator }
}

/// R7 and R11.4: what a resting buy holds for its remainder `left` at its limit
/// p, having filled `v_before` so far: value(left, p) and that value's rake.
/// The seed's is the same.
pub fn lock_for(left: u64, p: u8, v_before: u64, rates: Rates) -> Result<u64, BookError> {
    let v = value(left, p)?;
    let (r, _) = fill_rake(v_before, v, rates)?;
    v.checked_add(r).ok_or(Overflow)
}

/// closes_at = resolves_at − clamp(window ÷ 10, 60 s, 1 h).
pub fn closes_at(created_at: i64, resolves_at: i64) -> Option<i64> {
    let window = resolves_at.checked_sub(created_at)?;
    if window <= 0 {
        return None;
    }
    resolves_at.checked_sub((window / 10).clamp(CLOSE_LEAD_MIN_SECS, CLOSE_LEAD_MAX_SECS))
}

/// One order slot. Links are slot index + 1, so 0 is "none" and a zeroed
/// account is an empty book.
#[zero_copy]
#[derive(Debug, PartialEq, Eq)]
pub struct Slot {
    pub owner: Pubkey,
    pub id: u64,
    /// Share units not yet filled.
    pub left: u64,
    /// V: the value this order has filled so far (buys).
    pub value_filled: u64,
    /// What a resting buy holds for its remainder (R7); 0 for a sell.
    pub lock: u64,
    pub next: u16,
    pub prev: u16,
    /// `Kind::code`, or 0 for an empty slot.
    pub kind: u8,
    /// The order's own limit, in cents.
    pub price: u8,
    pub _pad: [u8; 2],
}

/// The book's fixed part: its cap, the resting count per side, and each price
/// level's first-in, first-out list (head and tail, as slot index + 1).
#[zero_copy]
#[derive(Debug, PartialEq, Eq)]
pub struct BookHead {
    pub side_cap: u16,
    pub count: [u16; 2],
    pub _pad: u16,
    pub head: [[u16; LEVELS]; 2],
    pub tail: [[u16; LEVELS]; 2],
}

/// The book: its fixed part and its 2 × side_cap slots. The program builds one
/// over its account's bytes; `OwnedBook` holds one in memory.
pub struct Book<'a> {
    pub head: &'a mut BookHead,
    pub slots: &'a mut [Slot],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnedBook {
    pub head: BookHead,
    pub slots: Vec<Slot>,
}

impl OwnedBook {
    pub fn new(side_cap: u16) -> OwnedBook {
        let mut head = BookHead::zeroed();
        head.side_cap = side_cap;
        OwnedBook { head, slots: vec![Slot::zeroed(); 2 * side_cap as usize] }
    }

    pub fn view(&mut self) -> Book<'_> {
        Book { head: &mut self.head, slots: &mut self.slots }
    }
}

/// An order that left the book other than by filling: what it still held.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Returned {
    pub id: u64,
    pub owner: Pubkey,
    pub kind: Kind,
    pub price: u8,
    pub left: u64,
    pub lock: u64,
}

impl<'a> Book<'a> {
    pub fn new(head: &'a mut BookHead, slots: &'a mut [Slot]) -> Result<Book<'a>, BookError> {
        if slots.len() != 2 * head.side_cap as usize {
            return Err(Corrupt);
        }
        Ok(Book { head, slots })
    }

    pub fn slot(&self, i: u16) -> Result<&Slot, BookError> {
        self.slots.get(i as usize).ok_or(Corrupt)
    }

    fn slot_mut(&mut self, i: u16) -> Result<&mut Slot, BookError> {
        self.slots.get_mut(i as usize).ok_or(Corrupt)
    }

    pub fn kind(&self, i: u16) -> Result<Kind, BookError> {
        Kind::from_code(self.slot(i)?.kind).ok_or(Corrupt)
    }

    /// The order's axis price x.
    pub fn x(&self, i: u16) -> Result<u8, BookError> {
        let s = self.slot(i)?;
        Ok(self.kind(i)?.axis(s.price))
    }

    pub fn count(&self, side: Side) -> u16 {
        self.head.count[side.ix()]
    }

    /// The oldest order at the side's best level.
    pub fn best(&self, side: Side) -> Result<Option<u16>, BookError> {
        for rank in 0..99 {
            let h = self.head.head[side.ix()][side.level(rank)];
            if h != 0 {
                return Ok(Some(h - 1));
            }
        }
        Ok(None)
    }

    /// The order after `i` in its side's priority order: the next at its level,
    /// else the oldest at the next worse level that has one.
    pub fn after(&self, i: u16) -> Result<Option<u16>, BookError> {
        let s = self.slot(i)?;
        if s.next != 0 {
            return Ok(Some(s.next - 1));
        }
        let side = self.kind(i)?.side();
        let x = self.x(i)? as usize;
        for rank in 0..99 {
            let level = side.level(rank);
            if side.better(level as u8, x as u8) || level == x {
                continue;
            }
            let h = self.head.head[side.ix()][level];
            if h != 0 {
                return Ok(Some(h - 1));
            }
        }
        Ok(None)
    }

    /// Every resting order on a side, in priority order.
    pub fn orders(&self, side: Side) -> Result<Vec<u16>, BookError> {
        let mut out = Vec::with_capacity(self.count(side) as usize);
        let mut cur = self.best(side)?;
        while let Some(i) = cur {
            out.push(i);
            if out.len() > self.slots.len() {
                return Err(Corrupt);
            }
            cur = self.after(i)?;
        }
        Ok(out)
    }

    /// R6: the newest order at the worst level, the seed like any other.
    pub fn victim(&self, side: Side) -> Result<Option<u16>, BookError> {
        for rank in (0..99).rev() {
            let t = self.head.tail[side.ix()][side.level(rank)];
            if t != 0 {
                return Ok(Some(t - 1));
            }
        }
        Ok(None)
    }

    /// The slot of the resting order with this id.
    pub fn find(&self, id: u64) -> Option<u16> {
        self.slots.iter().position(|s| s.kind != 0 && s.id == id).map(|i| i as u16)
    }

    /// Put an order at the back of its level.
    fn rest(&mut self, order: Slot) -> Result<u16, BookError> {
        let i = self.slots.iter().position(|s| s.kind == 0).ok_or(Corrupt)? as u16;
        let kind = Kind::from_code(order.kind).ok_or(Corrupt)?;
        let (side, x) = (kind.side().ix(), kind.axis(order.price) as usize);
        let tail = self.head.tail[side][x];
        *self.slot_mut(i)? = Slot { next: 0, prev: tail, ..order };
        if tail == 0 {
            self.head.head[side][x] = i + 1;
        } else {
            self.slot_mut(tail - 1)?.next = i + 1;
        }
        self.head.tail[side][x] = i + 1;
        self.head.count[side] = self.head.count[side].checked_add(1).ok_or(Corrupt)?;
        Ok(i)
    }

    /// Take an order off the book and empty its slot.
    pub fn unlink(&mut self, i: u16) -> Result<Returned, BookError> {
        let s = *self.slot(i)?;
        let kind = Kind::from_code(s.kind).ok_or(Corrupt)?;
        let (side, x) = (kind.side().ix(), kind.axis(s.price) as usize);
        if s.prev == 0 {
            self.head.head[side][x] = s.next;
        } else {
            self.slot_mut(s.prev - 1)?.next = s.next;
        }
        if s.next == 0 {
            self.head.tail[side][x] = s.prev;
        } else {
            self.slot_mut(s.next - 1)?.prev = s.prev;
        }
        self.head.count[side] = self.head.count[side].checked_sub(1).ok_or(Corrupt)?;
        *self.slot_mut(i)? = Slot::zeroed();
        Ok(Returned { id: s.id, owner: s.owner, kind, price: s.price, left: s.left, lock: s.lock })
    }
}

/// The market's side of the engine: its parties, its copied config, and the
/// state the rules keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Market {
    pub author: Pubkey,
    pub creator: Pubkey,
    pub rates: Rates,
    pub min_trade: u64,
    pub side_cap: u16,
    pub fill_cap: u8,
    pub sells: bool,
    pub status: Status,
    /// Complete sets outstanding: YES held = NO held = sets (R11.1).
    pub sets: u64,
    pub legs: Legs,
    pub any_fill: bool,
    pub any_transfer: bool,
    pub next_id: u64,
    /// The feed halt: the market's settlement feed is halted, so every buy is
    /// refused (R3.2). The program reads it from the feed's own switch for each
    /// order; it is not the market's to keep.
    pub halted: bool,
    /// R12, copied from config at creation: at most `rate_max` counted actions
    /// per key in a fixed window of `rate_window` seconds.
    pub rate_max: u16,
    pub rate_window: u32,
}

impl Market {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        author: Pubkey,
        creator: Pubkey,
        rates: Rates,
        min_trade: u64,
        side_cap: u16,
        fill_cap: u8,
        sells: bool,
        rate_max: u16,
        rate_window: u32,
    ) -> Result<Market, BookError> {
        if !(SIDE_CAP_MIN..=SIDE_CAP_MAX).contains(&side_cap)
            || !(FILL_CAP_MIN..=FILL_CAP_MAX).contains(&fill_cap)
            || !rates.valid()
            || min_trade < MIN_TRADE_FLOOR
            || !(RATE_MAX_MIN..=RATE_MAX_MAX).contains(&rate_max)
            || !(RATE_WINDOW_MIN..=RATE_WINDOW_MAX).contains(&rate_window)
        {
            return Err(BadConfig);
        }
        Ok(Market {
            author,
            creator,
            rates,
            min_trade,
            side_cap,
            fill_cap,
            sells,
            status: Status::Open,
            sets: 0,
            legs: Legs::default(),
            any_fill: false,
            any_transfer: false,
            next_id: SEED_ID,
            halted: false,
            rate_max,
            rate_window,
        })
    }

    /// Trading is open while the market is open and the close has not come.
    pub fn trading(&self, before_close: bool) -> bool {
        self.status == Status::Open && before_close
    }
}

/// A key's stake in one market. `yes` and `no` are free shares: a resting sell
/// holds its shares outside them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Position {
    pub yes: u64,
    pub no: u64,
    /// The value of this key's buy fills, and the rake on them.
    pub paid_value: u64,
    pub rake_paid: u64,
    /// Owed and not yet paid: a maker's proceeds, and what the close or an
    /// eviction gave back.
    pub credit: u64,
    /// R12: this key's rate window in this market.
    pub window: Window,
}

impl Position {
    pub fn shares(&self, yes: bool) -> u64 {
        if yes {
            self.yes
        } else {
            self.no
        }
    }

    fn shares_mut(&mut self, yes: bool) -> &mut u64 {
        if yes {
            &mut self.yes
        } else {
            &mut self.no
        }
    }

    fn add_shares(&mut self, yes: bool, q: u64) -> Result<(), BookError> {
        let s = self.shares_mut(yes);
        *s = s.checked_add(q).ok_or(Overflow)?;
        Ok(())
    }

    /// The taker's own placement: a buy's shares and what it paid for them, or
    /// the shares a sell gave (its fills, and its remainder if it rests); and
    /// R12's count of it.
    pub fn take(&mut self, kind: Kind, placed: &Placed) -> Result<(), BookError> {
        if kind.is_buy() {
            for f in &placed.fills {
                self.add_shares(kind.is_yes(), f.qty)?;
                self.paid_value = self.paid_value.checked_add(f.taker_value).ok_or(Overflow)?;
                self.rake_paid = self.rake_paid.checked_add(f.taker_rake).ok_or(Overflow)?;
            }
        } else {
            let s = self.shares_mut(kind.is_yes());
            *s = s.checked_sub(placed.shares_in).ok_or(NotEnoughShares)?;
        }
        self.window = placed.window;
        Ok(())
    }

    /// A fill of this key's resting order: a buy's shares and what it paid, or
    /// a sell's proceeds as credit.
    pub fn make(&mut self, fill: &Fill) -> Result<(), BookError> {
        if fill.maker_kind.is_buy() {
            self.add_shares(fill.maker_kind.is_yes(), fill.qty)?;
            self.paid_value = self.paid_value.checked_add(fill.maker_value).ok_or(Overflow)?;
            self.rake_paid = self.rake_paid.checked_add(fill.maker_rake).ok_or(Overflow)?;
        } else {
            self.credit = self.credit.checked_add(fill.maker_value).ok_or(Overflow)?;
        }
        Ok(())
    }

    /// An order given back by the close or by an eviction: a buy's lock becomes
    /// credit, a sell's shares come back.
    pub fn credit_back(&mut self, r: &Returned) -> Result<(), BookError> {
        if r.kind.is_buy() {
            self.credit = self.credit.checked_add(r.lock).ok_or(Overflow)?;
            Ok(())
        } else {
            self.add_shares(r.kind.is_yes(), r.left)
        }
    }

    /// A cancel: a sell's shares come back; a buy's lock is paid to the owner
    /// at once, and returned here for the caller to pay.
    pub fn cancelled(&mut self, r: &Returned) -> Result<u64, BookError> {
        if r.kind.is_buy() {
            Ok(r.lock)
        } else {
            self.add_shares(r.kind.is_yes(), r.left)?;
            Ok(0)
        }
    }
}

/// An order as placed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewOrder {
    pub kind: Kind,
    pub price: u8,
    pub qty: u64,
    pub tif: Tif,
}

/// R4 and R6 decided, before anything changes: the fills (slot, quantity) in
/// order, the remainder, the outcome and any eviction victim's slot; and the
/// owner's R12 window once this placement counts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub owner: Pubkey,
    pub order: NewOrder,
    pub fills: Vec<(u16, u64)>,
    pub left: u64,
    pub outcome: Outcome,
    pub victim: Option<u16>,
    pub window: Window,
}

/// One fill (R5), at the maker's axis price x.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fill {
    pub maker_id: u64,
    pub maker: Pubkey,
    pub maker_kind: Kind,
    pub fill_type: FillType,
    pub x: u8,
    pub qty: u64,
    pub maker_value: u64,
    pub maker_rake: u64,
    pub maker_legs: Legs,
    pub taker_value: u64,
    pub taker_rake: u64,
    pub taker_legs: Legs,
    /// The maker's remainder after the fill; 0 means it left the book, filled.
    pub maker_left: u64,
}

/// A placement's result. A buy taker pays `pulled`; a sell taker gives
/// `shares_in` and is paid `proceeds`. `window` is the taker's R12 window,
/// this placement counted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placed {
    pub id: u64,
    pub fills: Vec<Fill>,
    pub pulled: u64,
    pub proceeds: u64,
    pub shares_in: u64,
    pub rested: u64,
    pub lock: u64,
    pub outcome: Outcome,
    pub evicted: Option<Returned>,
    pub window: Window,
}

/// The seed's size: the most whole lots at `price` whose lock fits `amount`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Seeded {
    pub qty: u64,
    /// The lock, value + Rk(value): all that is taken. The rest of the amount,
    /// under one lot's lock (at most 10,394 units at 500 bps), is never taken.
    pub pulled: u64,
}

/// The seed's checks, in order: the amount within [min_seed, max_seed] (0 means
/// no cap), the price, then one whole lot up to MAX_QTY. The amount includes the
/// fee: L = floor(amount × 10,000 ÷ ((10,000 + rake) × 100 × p)), one less while
/// L lots' lock exceeds the amount; at 500 bps, exactly floor(amount ÷ 105p).
pub fn seed_size(amount: u64, price: u8, min_seed: u64, max_seed: u64, rates: Rates) -> Result<Seeded, BookError> {
    if amount < min_seed || (max_seed != 0 && amount > max_seed) {
        return Err(SeedOutOfRange);
    }
    if !(PRICE_MIN..=PRICE_MAX).contains(&price) {
        return Err(PriceOutOfRange);
    }
    let per_lot = (BPS as u128 + rates.rake_bps as u128) * 100 * price as u128;
    let mut lots = amount as u128 * BPS as u128 / per_lot;
    let lock = |lots: u128| -> Option<u128> {
        let q = u64::try_from(lots.checked_mul(LOT as u128)?).ok()?;
        lock_for(q, price, 0, rates).ok().map(u128::from)
    };
    while lots > 0 && lock(lots).is_some_and(|l| l > amount as u128) {
        lots -= 1;
    }
    let qty = lots.saturating_mul(LOT as u128);
    if qty < LOT as u128 || qty > MAX_QTY as u128 {
        return Err(BadQuantity);
    }
    let qty = qty as u64;
    Ok(Seeded { qty, pulled: lock_for(qty, price, 0, rates)? })
}

/// Post the seed: order #1, an ordinary YES bid owned by the creator.
pub fn open(m: &mut Market, book: &mut Book, seed: Seeded, price: u8) -> Result<(), BookError> {
    if m.next_id != SEED_ID || book.count(Side::Bid) != 0 || book.count(Side::Ask) != 0 {
        return Err(Corrupt);
    }
    book.rest(Slot {
        owner: m.creator,
        id: SEED_ID,
        left: seed.qty,
        value_filled: 0,
        lock: seed.pulled,
        next: 0,
        prev: 0,
        kind: Kind::BuyYes.code(),
        price,
        _pad: [0; 2],
    })?;
    m.next_id = SEED_ID + 1;
    Ok(())
}

/// R3, then R4 and R6, reading only. `free` is the owner's position (its free
/// shares and its R12 window), and `now` the clock in whole seconds. Nothing
/// changes, whatever the result.
pub fn plan(m: &Market, book: &Book, owner: Pubkey, free: &Position, o: NewOrder, before_close: bool, now: i64) -> Result<Plan, BookError> {
    if !m.trading(before_close) {
        return Err(TradingClosed);
    }
    if o.kind.is_buy() && m.halted {
        return Err(FeedHalted);
    }
    if !(PRICE_MIN..=PRICE_MAX).contains(&o.price) {
        return Err(PriceOutOfRange);
    }
    if o.qty == 0 || !o.qty.is_multiple_of(LOT) || o.qty > MAX_QTY {
        return Err(BadQuantity);
    }
    if !o.kind.is_buy() && !m.sells {
        return Err(SellsClosed);
    }
    if !full_exit(book, owner, free, o) && value(o.qty, o.price)? < m.min_trade {
        return Err(BelowMinimum);
    }
    if !o.kind.is_buy() && o.qty > free.shares(o.kind.is_yes()) {
        return Err(NotEnoughShares);
    }
    let window = rate_next(m, free, now)?;

    let side = o.kind.side();
    let x = o.kind.axis(o.price);
    let mut left = o.qty;
    let mut fills = Vec::new();
    let mut cur = book.best(side.other())?;
    let mut stopped = None;
    loop {
        if left == 0 {
            stopped = Some(Outcome::Filled);
            break;
        }
        let Some(i) = cur else { break };
        let mx = book.x(i)?;
        let crossing = match side {
            Side::Bid => x >= mx,
            Side::Ask => mx >= x,
        };
        if !crossing {
            break;
        }
        if fills.len() == m.fill_cap as usize {
            stopped = Some(Outcome::FillCap);
            break;
        }
        let s = book.slot(i)?;
        if s.owner == owner {
            return Err(SelfTrade);
        }
        let f = left.min(s.left);
        fills.push((i, f));
        left -= f;
        if f == s.left {
            cur = book.after(i)?;
        }
    }

    let mut victim = None;
    let outcome = match stopped {
        Some(stop) => stop,
        None if o.tif == Tif::Ioc => Outcome::Ioc,
        None if book.count(side) < m.side_cap => Outcome::Rest,
        None => match book.victim(side)? {
            Some(v) if side.better(x, book.x(v)?) => {
                victim = Some(v);
                Outcome::Rest
            }
            _ => Outcome::BookFull,
        },
    };
    Ok(Plan { owner, order: o, fills, left, outcome, victim, window })
}

/// Carry out a plan made on this same book: R5's fills, the order's id, and R6's
/// rest and eviction. Returns what each party gets; the market is updated.
pub fn apply(m: &mut Market, book: &mut Book, plan: &Plan) -> Result<Placed, BookError> {
    let o = plan.order;
    let id = m.next_id;
    m.next_id = id.checked_add(1).ok_or(Overflow)?;
    let mut placed = Placed {
        id,
        fills: Vec::with_capacity(plan.fills.len()),
        pulled: 0,
        proceeds: 0,
        shares_in: 0,
        rested: 0,
        lock: 0,
        outcome: plan.outcome,
        evicted: None,
        window: plan.window,
    };
    // V of the taker's own order.
    let mut v_taker = 0u64;
    for &(i, f) in &plan.fills {
        let s = *book.slot(i)?;
        let mk = book.kind(i)?;
        let x = mk.axis(s.price);
        let (bid, ask) = match o.kind.side() {
            Side::Bid => (o.kind, mk),
            Side::Ask => (mk, o.kind),
        };
        let fill_type = FillType::of(bid, ask)?;
        let maker_value = value(f, s.price)?;
        let taker_value = value(f, o.kind.axis(x))?;
        let (maker_rake, maker_legs) = if mk.is_buy() {
            fill_rake(s.value_filled, maker_value, m.rates)?
        } else {
            (0, Legs::default())
        };
        let (taker_rake, taker_legs) = if o.kind.is_buy() {
            fill_rake(v_taker, taker_value, m.rates)?
        } else {
            (0, Legs::default())
        };

        let maker_left = {
            let slot = book.slot_mut(i)?;
            slot.left = slot.left.checked_sub(f).ok_or(Corrupt)?;
            if mk.is_buy() {
                slot.value_filled = slot.value_filled.checked_add(maker_value).ok_or(Overflow)?;
                let used = maker_value.checked_add(maker_rake).ok_or(Overflow)?;
                slot.lock = slot.lock.checked_sub(used).ok_or(Corrupt)?;
            }
            if slot.left == 0 && slot.lock != 0 {
                return Err(Corrupt);
            }
            slot.left
        };
        if maker_left == 0 {
            book.unlink(i)?;
        }

        m.legs.add(maker_legs)?;
        m.legs.add(taker_legs)?;
        match fill_type {
            FillType::Mint => m.sets = m.sets.checked_add(f).ok_or(Overflow)?,
            FillType::Merge => m.sets = m.sets.checked_sub(f).ok_or(Corrupt)?,
            FillType::NormalYes | FillType::NormalNo => {}
        }
        m.any_fill = true;
        if fill_type != FillType::Mint {
            m.any_transfer = true;
        }

        if o.kind.is_buy() {
            v_taker = v_taker.checked_add(taker_value).ok_or(Overflow)?;
            placed.pulled = placed.pulled.checked_add(taker_value + taker_rake).ok_or(Overflow)?;
        } else {
            placed.proceeds = placed.proceeds.checked_add(taker_value).ok_or(Overflow)?;
            placed.shares_in = placed.shares_in.checked_add(f).ok_or(Overflow)?;
        }
        placed.fills.push(Fill {
            maker_id: s.id,
            maker: s.owner,
            maker_kind: mk,
            fill_type,
            x,
            qty: f,
            maker_value,
            maker_rake,
            maker_legs,
            taker_value,
            taker_rake,
            taker_legs,
            maker_left,
        });
    }

    if plan.outcome == Outcome::Rest {
        if let Some(v) = plan.victim {
            placed.evicted = Some(book.unlink(v)?);
        }
        let lock = if o.kind.is_buy() { lock_for(plan.left, o.price, v_taker, m.rates)? } else { 0 };
        book.rest(Slot {
            owner: plan.owner,
            id,
            left: plan.left,
            value_filled: v_taker,
            lock,
            next: 0,
            prev: 0,
            kind: o.kind.code(),
            price: o.price,
            _pad: [0; 2],
        })?;
        placed.rested = plan.left;
        placed.lock = lock;
        if o.kind.is_buy() {
            placed.pulled = placed.pulled.checked_add(lock).ok_or(Overflow)?;
        } else {
            placed.shares_in = placed.shares_in.checked_add(plan.left).ok_or(Overflow)?;
        }
    }
    Ok(placed)
}

/// `plan` then `apply`, for a caller with no accounts to check between them.
pub fn place(m: &mut Market, book: &mut Book, owner: Pubkey, free: &Position, o: NewOrder, before_close: bool, now: i64) -> Result<Placed, BookError> {
    let p = plan(m, book, owner, free, o, before_close, now)?;
    apply(m, book, &p)
}

/// R8: cancel(id) by its owner while trading is open, the seed's included,
/// halted feed or not. Fills already made stand. `p` is the owner's position:
/// R12 counts the cancel, and the window returned is the one to store.
pub fn cancel(m: &Market, book: &mut Book, owner: Pubkey, id: u64, before_close: bool, p: &Position, now: i64) -> Result<(Returned, Window), BookError> {
    let i = cancel_target(m, book, owner, id, before_close)?;
    let window = rate_next(m, p, now)?;
    Ok((book.unlink(i)?, window))
}

/// R8: cancel_market, by the creator, while the market is open (the close
/// included) and before any fill. The market ends voided (reason 3); its
/// resting orders come back through the close crank.
pub fn cancel_market(m: &mut Market, signer: Pubkey) -> Result<(), BookError> {
    if m.status != Status::Open {
        return Err(MarketNotOpen);
    }
    if signer != m.creator {
        return Err(NotCreator);
    }
    if m.any_fill {
        return Err(MarketTraded);
    }
    m.status = Status::Voided;
    Ok(())
}

/// R9: the next order the close gives back, once trading has stopped (the close
/// has come, or the market is no longer open): the bids first, best level
/// first, oldest first at a level; then the asks the same way.
pub fn close_next(m: &Market, book: &mut Book, before_close: bool) -> Result<Option<Returned>, BookError> {
    if m.trading(before_close) {
        return Err(TradingOpen);
    }
    let next = match book.best(Side::Bid)? {
        Some(i) => Some(i),
        None => book.best(Side::Ask)?,
    };
    next.map(|i| book.unlink(i)).transpose()
}

/// R10: resolve an open market for a winner.
pub fn resolve(m: &mut Market, yes_wins: bool) -> Result<(), BookError> {
    if m.status != Status::Open {
        return Err(MarketNotOpen);
    }
    m.status = if yes_wins { Status::ResolvedYes } else { Status::ResolvedNo };
    Ok(())
}

/// R10: void an open market (the override).
pub fn void(m: &mut Market) -> Result<(), BookError> {
    if m.status != Status::Open {
        return Err(MarketNotOpen);
    }
    m.status = Status::Voided;
    Ok(())
}

/// R10: what a settled market pays a key now. The caller empties the position
/// once paid; anything the crank gives back later is paid by a second call.
/// The legs go to their payees on every ending, a void's included: the rake is
/// always collected (third decision), so no payout returns any of it.
/// - Resolved: a unit per winning share, plus credit.
/// - Voided, no share ever changed hands: credit, plus its fills' value (paid_value).
/// - Voided after a transfer: credit, plus 50¢ a share.
pub fn payout(m: &Market, p: &Position) -> Result<u64, BookError> {
    let base = match m.status {
        Status::Open => return Err(NotSettled),
        Status::ResolvedYes => p.yes,
        Status::ResolvedNo => p.no,
        Status::Voided if !m.any_transfer => p.paid_value,
        Status::Voided => p.yes.checked_add(p.no).ok_or(Overflow)? / 2,
    };
    base.checked_add(p.credit).ok_or(Overflow)
}

/* ── the founder's third decision (2026-12-11): rate limits, full exits, the
   feed halt and the void's rake. R10's void is `payout` above; the rest is
   here, and `plan`, `cancel` and `Market::new` call it. ── */

/// "Enforce a sane minimum order size": no market runs with a `min_trade`
/// under $1, the same compiled floor on both chains. Full exits are exempt
/// (R3.6).
pub const MIN_TRADE_FLOOR: u64 = 1_000_000;
/// R12's compiled bounds on the config's `rate_max` (counted actions per key
/// per window) and `rate_window` (seconds), the same on both chains.
pub const RATE_MAX_MIN: u16 = 1;
pub const RATE_MAX_MAX: u16 = 1_000;
pub const RATE_WINDOW_MIN: u32 = 1;
pub const RATE_WINDOW_MAX: u32 = 3_600;
/// The spec's defaults: 30 placements and cancels per key per market per 60 s.
pub const RATE_MAX_DEFAULT: u16 = 30;
pub const RATE_WINDOW_DEFAULT: u32 = 60;

/// R12: a key's window in one market, fixed, not sliding: when it started (the
/// clock, in whole seconds) and how many actions it has counted. A count of 0
/// means the key has no counted action yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Window {
    pub start: i64,
    pub count: u16,
}

/// R3.6: a full exit is a sell of the owner's whole balance of one side: a
/// SELL_YES of exactly its free YES while it has no SELL_YES resting, or a
/// SELL_NO of exactly its free NO while it has no SELL_NO resting ("free"
/// leaves out shares resting in its own sells). It has no minimum, GTC or IOC,
/// and rests like any order. Tightened 2026-12-12 (`rests_a_sell`, below).
pub fn full_exit(book: &Book, owner: Pubkey, free: &Position, o: NewOrder) -> bool {
    !o.kind.is_buy() && o.qty == free.shares(o.kind.is_yes()) && !rests_a_sell(book, owner, o.kind)
}

/// R12 at time `now`: the key's window is (now, 0) if it has no counted action
/// yet or now ≥ start + rate_window, else what it holds. RateLimited when that
/// count has reached rate_max (R3.8, R8.4); otherwise the window an accepted
/// action stores, its count one more. Counted: accepted placements, whatever
/// their outcome, and accepted cancels; nothing else (not the seed, the crank,
/// cancel_market, withdrawals, claims, refunds, or an eviction of the key's
/// order, which is not its action).
pub fn rate_next(m: &Market, p: &Position, now: i64) -> Result<Window, BookError> {
    let w = p.window;
    let (start, count) = if w.count == 0 || now >= w.start.saturating_add(m.rate_window as i64) { (now, 0) } else { (w.start, w.count) };
    if count >= m.rate_max {
        return Err(RateLimited);
    }
    Ok(Window { start, count: count + 1 })
}

/// R8's first three checks, in order: trading open, the order resting, the
/// caller its owner. The slot to unlink once R12 has counted the cancel.
pub fn cancel_target(m: &Market, book: &Book, owner: Pubkey, id: u64, before_close: bool) -> Result<u16, BookError> {
    if !m.trading(before_close) {
        return Err(TradingClosed);
    }
    let i = book.find(id).ok_or(NotResting)?;
    if book.slot(i)?.owner != owner {
        return Err(NotOrderOwner);
    }
    Ok(i)
}

impl Position {
    /// R12: an accepted cancel's count (`cancel` returns the window).
    pub fn counted(&mut self, window: Window) {
        self.window = window;
    }
}

/* ── the second build round (2026-12-12): R3.6 tightened. A full exit is the
   whole balance of that side, so a key holds at most one sell under $1 per
   side. Before, "exactly the free balance" let one key rest most of a side
   and sell the rest as a "full exit", again and again ("not to selling an
   entire position"). `full_exit` above calls this. ── */

/// R3.6: does `owner` have a sell of this kind resting? A SELL_YES exit asks
/// about resting SELL_YES orders only, and a SELL_NO exit about SELL_NO
/// orders: a resting sell of the other side does not matter, and neither do
/// the owner's buys, on either side of the book.
pub fn rests_a_sell(book: &Book, owner: Pubkey, kind: Kind) -> bool {
    !kind.is_buy() && book.slots.iter().any(|s| s.kind == kind.code() && s.owner == owner)
}

/// Test-only helpers shared by the tests here and the vectors file
/// (`book_vectors`): a deterministic generator, and a market with its keys'
/// positions, the money in and out, and the vault.
#[cfg(test)]
pub(crate) mod testkit {
    use super::*;

    pub const USD: u64 = 1_000_000;
    /// One share, in share units.
    pub const SHARE: u64 = 1_000_000;

    /// splitmix64: a small deterministic generator, so the property tests and
    /// the vectors need no crates and always produce the same numbers.
    pub struct Mix(pub u64);
    impl Mix {
        pub fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }
        pub fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
        /// True with probability pct / 100.
        pub fn pct(&mut self, pct: u64) -> bool {
            self.below(100) < pct
        }
    }

    /// Key i of a scenario.
    pub fn key(i: usize) -> Pubkey {
        Pubkey::new_from_array([i as u8 + 1; 32])
    }

    pub fn ix(k: &Pubkey) -> usize {
        k.to_bytes()[0] as usize - 1
    }

    /// The config a market copies: the three rake legs, the limits and the caps.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct Cfg {
        pub sigma_bps: u16,
        pub author_bps: u16,
        pub creator_bps: u16,
        pub min_trade: u64,
        pub side_cap: u16,
        pub fill_cap: u8,
        pub sells: bool,
        pub min_seed: u64,
        pub max_seed: u64,
        pub rate_max: u16,
        pub rate_window: u32,
    }

    impl Cfg {
        pub const DEFAULT: Cfg = Cfg {
            sigma_bps: 300,
            author_bps: 100,
            creator_bps: 100,
            min_trade: USD,
            side_cap: 64,
            fill_cap: 8,
            sells: true,
            min_seed: 100 * USD,
            max_seed: 10_000 * USD,
            rate_max: RATE_MAX_DEFAULT,
            rate_window: RATE_WINDOW_DEFAULT,
        };
    }

    /// Every market here closes this many seconds after its creation: the
    /// replays create theirs so (OP: 24 hours before a 25-hour deadline;
    /// Solana: a 90,000-second window, whose close lead is one hour).
    pub const CLOSES_AT: i64 = 86_400;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum Op {
        Place(usize, NewOrder),
        Cancel(usize, u64),
        CancelMarket(usize),
        Withdraw(usize),
        Close,
        /// The feed halt, one-way: from here on the market's feed is halted.
        Halt,
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub enum Done {
        Placed(Placed),
        Cancelled(Returned, u64),
        MarketCancelled,
        Withdrew(u64),
        Closed(Vec<Returned>),
        Halted,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum Ending {
        Yes,
        No,
        Void,
    }

    impl Ending {
        pub fn name(self) -> &'static str {
            match self {
                Ending::Yes => "YES",
                Ending::No => "NO",
                Ending::Void => "VOID",
            }
        }
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct Settlement {
        pub ending: Ending,
        /// For a void: "refund" (no share changed hands) or "half".
        pub rule: &'static str,
        pub payouts: Vec<u64>,
        /// The legs paid to their payees, on every ending (R10).
        pub legs: Legs,
        pub total: u64,
    }

    /// A market as both chains see it: the engine's state, each key's
    /// position and money in and out, and the vault. `now` is the clock, in
    /// whole seconds since the market's creation.
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct Sim {
        pub cfg: Cfg,
        pub m: Market,
        pub book: OwnedBook,
        pub pos: Vec<Position>,
        pub money_in: Vec<u64>,
        pub money_out: Vec<u64>,
        pub vault: u64,
        pub before_close: bool,
        pub now: i64,
    }

    impl Sim {
        pub fn create(cfg: Cfg, keys: usize, author: usize, creator: usize, amount: u64, price: u8) -> Result<(Sim, Seeded), BookError> {
            let rates = Rates::for_market(cfg.sigma_bps, cfg.author_bps, cfg.creator_bps, author == creator)?;
            let mut m = Market::new(
                key(author),
                key(creator),
                rates,
                cfg.min_trade,
                cfg.side_cap,
                cfg.fill_cap,
                cfg.sells,
                cfg.rate_max,
                cfg.rate_window,
            )?;
            let seeded = seed_size(amount, price, cfg.min_seed, cfg.max_seed, rates)?;
            let mut book = OwnedBook::new(cfg.side_cap);
            open(&mut m, &mut book.view(), seeded, price)?;
            let mut money_in = vec![0; keys];
            money_in[creator] = seeded.pulled;
            let sim = Sim {
                cfg,
                m,
                book,
                pos: vec![Position::default(); keys],
                money_in,
                money_out: vec![0; keys],
                vault: seeded.pulled,
                before_close: true,
                now: 0,
            };
            Ok((sim, seeded))
        }

        /// Move the clock to `t` seconds after creation. It never goes back,
        /// and trading steps come before the close.
        pub fn at(&mut self, t: i64) {
            assert!(t >= self.now, "the clock goes back: {t} < {}", self.now);
            assert!(!self.before_close || t < CLOSES_AT, "a step at {t} is not before the close");
            self.now = t;
        }

        pub fn run(&mut self, op: Op) -> Result<Done, BookError> {
            match op {
                Op::Place(k, o) => self.place(k, o).map(Done::Placed),
                Op::Cancel(k, id) => {
                    let (r, window) = cancel(&self.m, &mut self.book.view(), key(k), id, self.before_close, &self.pos[k], self.now)?;
                    let paid = self.pos[k].cancelled(&r)?;
                    self.pos[k].counted(window);
                    self.pay(k, paid);
                    Ok(Done::Cancelled(r, paid))
                }
                Op::CancelMarket(k) => cancel_market(&mut self.m, key(k)).map(|_| Done::MarketCancelled),
                Op::Withdraw(k) => {
                    let paid = std::mem::take(&mut self.pos[k].credit);
                    self.pay(k, paid);
                    Ok(Done::Withdrew(paid))
                }
                Op::Close => {
                    // An open market's crank runs from closes_at; a cancelled
                    // one's at once.
                    if self.m.status == Status::Open {
                        self.now = self.now.max(CLOSES_AT);
                    }
                    self.before_close = false;
                    let mut out = Vec::new();
                    while let Some(r) = close_next(&self.m, &mut self.book.view(), self.before_close)? {
                        self.pos[ix(&r.owner)].credit_back(&r)?;
                        out.push(r);
                    }
                    Ok(Done::Closed(out))
                }
                Op::Halt => {
                    self.m.halted = true;
                    Ok(Done::Halted)
                }
            }
        }

        pub fn place(&mut self, k: usize, o: NewOrder) -> Result<Placed, BookError> {
            let placed = place(&mut self.m, &mut self.book.view(), key(k), &self.pos[k], o, self.before_close, self.now)?;
            self.pos[k].take(o.kind, &placed)?;
            for f in &placed.fills {
                self.pos[ix(&f.maker)].make(f)?;
            }
            if let Some(e) = &placed.evicted {
                self.pos[ix(&e.owner)].credit_back(e)?;
            }
            self.money_in[k] += placed.pulled;
            self.vault += placed.pulled;
            self.pay(k, placed.proceeds);
            Ok(placed)
        }

        fn pay(&mut self, k: usize, amount: u64) {
            self.money_out[k] += amount;
            self.vault -= amount;
        }

        /// R10 on a copy: what each key is paid, and the legs.
        pub fn settle(&self, ending: Ending) -> Result<Settlement, BookError> {
            let mut m = self.m;
            match ending {
                Ending::Yes => resolve(&mut m, true)?,
                Ending::No => resolve(&mut m, false)?,
                Ending::Void if m.status == Status::Voided => {}
                Ending::Void => void(&mut m)?,
            }
            let payouts = self.pos.iter().map(|p| payout(&m, p)).collect::<Result<Vec<u64>, BookError>>()?;
            let legs = m.legs;
            let total = payouts.iter().sum::<u64>() + legs.total().ok_or(Overflow)?;
            let rule = match ending {
                Ending::Void if m.any_transfer => "half",
                Ending::Void => "refund",
                _ => "",
            };
            Ok(Settlement { ending, rule, payouts, legs, total })
        }

        /// R11, after any step. Settlement (6) is checked by the callers.
        pub fn check(&self) -> Result<(), String> {
            let mut copy = self.book.clone();
            let b = copy.view();
            let m = &self.m;
            let mut yes = self.pos.iter().map(|p| p.yes).sum::<u64>();
            let mut no = self.pos.iter().map(|p| p.no).sum::<u64>();
            let mut locks = 0u64;
            let mut listed = 0usize;
            for side in [Side::Bid, Side::Ask] {
                let orders = b.orders(side).map_err(|e| format!("{e:?}"))?;
                if orders.len() != b.count(side) as usize || orders.len() > m.side_cap as usize {
                    return Err(format!("R11.5: {side:?} lists {} with count {}", orders.len(), b.count(side)));
                }
                listed += orders.len();
                let mut prev: Option<(u8, u64)> = None;
                for i in orders {
                    let s = b.slot(i).unwrap();
                    let kind = b.kind(i).unwrap();
                    let x = kind.axis(s.price);
                    if let Some((px, pid)) = prev {
                        if !(side.better(px, x) || (px == x && pid < s.id)) {
                            return Err(format!("priority broken at order {}", s.id));
                        }
                    }
                    prev = Some((x, s.id));
                    match kind {
                        Kind::SellYes => yes += s.left,
                        Kind::SellNo => no += s.left,
                        _ => {
                            let want = lock_for(s.left, s.price, s.value_filled, m.rates).unwrap();
                            if s.lock != want {
                                return Err(format!("R11.4: order {} locks {} not {want}", s.id, s.lock));
                            }
                            locks += s.lock;
                        }
                    }
                    if s.left == 0 || !s.left.is_multiple_of(LOT) {
                        return Err(format!("order {} rests with {}", s.id, s.left));
                    }
                }
            }
            if listed != b.slots.iter().filter(|s| s.kind != 0).count() {
                return Err("a used slot is on no list".into());
            }
            if yes != m.sets || no != m.sets {
                return Err(format!("R11.1: YES {yes}, NO {no}, sets {}", m.sets));
            }
            let credits = self.pos.iter().map(|p| p.credit).sum::<u64>();
            let want = m.sets + m.legs.total().unwrap() + locks + credits;
            if self.vault != want {
                return Err(format!("R11.2: vault {} not {want}", self.vault));
            }
            if self.money_in.iter().sum::<u64>() - self.money_out.iter().sum::<u64>() != self.vault {
                return Err("money in − money out ≠ vault".into());
            }
            if let (Some(bb), Some(ba)) = (b.best(Side::Bid).unwrap(), b.best(Side::Ask).unwrap()) {
                if b.x(bb).unwrap() >= b.x(ba).unwrap() {
                    return Err("R11.3: the book crosses".into());
                }
            }
            if let Some(k) = self.pos.iter().position(|p| p.window.count > m.rate_max) {
                return Err(format!("R11.7: key {k} counts {} in its window", self.pos[k].window.count));
            }
            Ok(())
        }

        /// Resting orders as (id, owner index).
        pub fn resting(&self) -> Vec<(u64, usize)> {
            let mut out: Vec<(u64, usize)> = self.book.slots.iter().filter(|s| s.kind != 0).map(|s| (s.id, ix(&s.owner))).collect();
            out.sort();
            out
        }
    }

    /// One random step for a scenario of `sim`'s keys. Mostly orders near the
    /// seed's price, with cancels, withdrawals, the odd cancel_market, and every
    /// refusal from time to time.
    pub fn random_op(g: &mut Mix, sim: &Sim) -> Op {
        let n = sim.pos.len();
        let k = g.below(n as u64) as usize;
        let roll = g.below(100);
        if roll < 9 {
            let resting = sim.resting();
            let own: Vec<u64> = resting.iter().filter(|r| r.1 == k).map(|r| r.0).collect();
            let id = if !own.is_empty() && g.pct(70) {
                own[g.below(own.len() as u64) as usize]
            } else if !resting.is_empty() && g.pct(60) {
                resting[g.below(resting.len() as u64) as usize].0
            } else if g.pct(50) {
                SEED_ID
            } else {
                g.below(sim.m.next_id + 3)
            };
            return Op::Cancel(k, id);
        }
        if roll < 14 {
            return Op::Withdraw(k);
        }
        // A cancel_market that lands ends the market's trading, so it is rare
        // before the first fill; after one it is refused (MarketTraded).
        if roll < 15 && (sim.m.any_fill || g.pct(20)) {
            let who = if g.pct(70) { ix(&sim.m.creator) } else { k };
            return Op::CancelMarket(who);
        }
        Op::Place(k, random_order(g, sim, k))
    }

    pub fn random_order(g: &mut Mix, sim: &Sim, k: usize) -> NewOrder {
        let pos = sim.pos[k];
        let holds = pos.yes >= LOT || pos.no >= LOT;
        // Holders sell what they hold, often, when sells are on; now and then
        // anyone tries to sell (NotEnoughShares, or SellsClosed when off).
        let kind = if sim.m.sells && holds && g.pct(45) {
            if pos.yes >= LOT && (pos.no < LOT || g.pct(50)) { Kind::SellYes } else { Kind::SellNo }
        } else if g.pct(if sim.m.sells { 6 } else { 3 }) {
            if g.pct(50) { Kind::SellYes } else { Kind::SellNo }
        } else if g.pct(50) {
            Kind::BuyYes
        } else {
            Kind::BuyNo
        };
        let price = match g.below(100) {
            0..=84 => 35 + g.below(31) as u8,
            85..=97 => 1 + g.below(99) as u8,
            _ => if g.pct(50) { 0 } else { 100 },
        };
        let free = pos.shares(kind.is_yes());
        let qty = if !kind.is_buy() && free >= LOT && g.pct(85) {
            (1 + g.below(free / LOT)) * LOT
        } else {
            match g.below(100) {
                0..=69 => (100 + g.below(19_901)) * LOT,
                70..=79 => (1 + g.below(99)) * LOT,
                80..=94 => (20_000 + g.below(180_001)) * LOT,
                95 => 0,
                96 | 97 => (1 + g.below(5_000)) * LOT + 1 + g.below(LOT - 1),
                _ => MAX_QTY + LOT,
            }
        };
        let tif = if g.pct(20) { Tif::Ioc } else { Tif::Gtc };
        NewOrder { kind, price, qty, tif }
    }

    impl Sim {
        /// R3.6 on this market as it stands: is key k's order o a full exit
        /// (the whole free balance of its side, with no sell of that side of
        /// k's resting)?
        pub fn full_exit(&self, k: usize, o: NewOrder) -> bool {
            let mut book = self.book.clone();
            full_exit(&book.view(), key(k), &self.pos[k], o)
        }

        /// Does key k have an order of this kind resting? Read from the
        /// book's price levels, in priority order, not from its slots.
        pub fn rests(&self, k: usize, kind: Kind) -> bool {
            let mut copy = self.book.clone();
            let b = copy.view();
            let orders = b.orders(kind.side()).expect("the book's lists");
            orders.into_iter().any(|i| b.slot(i).is_ok_and(|s| s.kind == kind.code() && s.owner == key(k)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testkit::*;
    use super::*;

    fn buy_yes(shares: u64, price: u8) -> NewOrder {
        NewOrder { kind: Kind::BuyYes, price, qty: shares * SHARE, tif: Tif::Gtc }
    }

    fn buy_no(shares: u64, price: u8) -> NewOrder {
        NewOrder { kind: Kind::BuyNo, price, qty: shares * SHARE, tif: Tif::Gtc }
    }

    fn sell_yes(shares: u64, price: u8) -> NewOrder {
        NewOrder { kind: Kind::SellYes, price, qty: shares * SHARE, tif: Tif::Gtc }
    }

    fn cents(c: u64) -> u64 {
        c * USD / 100
    }

    /// Keys: 0 the author (who creates), 1–5 T1–T5, 6 T6.
    fn worked_example(sells: bool) -> Sim {
        let cfg = Cfg { sells, ..Cfg::DEFAULT };
        let (mut s, seeded) = Sim::create(cfg, 7, 0, 0, 1_050 * USD, 50).unwrap();
        assert_eq!(seeded, Seeded { qty: 2_000 * SHARE, pulled: 1_050 * USD });
        assert_eq!(s.m.rates, Rates::CREATOR_IS_AUTHOR);
        let pulled = |p: &Placed| p.pulled;

        let t1 = s.place(1, buy_yes(400, 55)).unwrap();
        assert_eq!((t1.id, t1.outcome, pulled(&t1), t1.lock), (2, Outcome::Rest, 231 * USD, 231 * USD));

        let t2 = s.place(2, buy_no(600, 50)).unwrap();
        assert_eq!(t2.fills.len(), 2);
        let (a, b) = (t2.fills[0], t2.fills[1]);
        assert_eq!((a.maker_id, a.fill_type, a.x, a.qty), (2, FillType::Mint, 55, 400 * SHARE));
        assert_eq!((a.taker_value, a.taker_rake, a.maker_value, a.maker_rake), (180 * USD, 9 * USD, 220 * USD, 11 * USD));
        assert_eq!((b.maker_id, b.x, b.qty), (SEED_ID, 50, 200 * SHARE));
        // The seed pays its rake like any buy.
        assert_eq!((b.taker_value, b.taker_rake, b.maker_value, b.maker_rake), (100 * USD, 5 * USD, 100 * USD, 5 * USD));
        assert_eq!((t2.outcome, pulled(&t2)), (Outcome::Filled, 294 * USD));

        let t3 = s.place(3, buy_yes(500, 60)).unwrap();
        assert_eq!((t3.outcome, pulled(&t3)), (Outcome::Rest, 315 * USD));

        let t4 = s.place(4, NewOrder { qty: 1_000 * SHARE, ..buy_no(0, 45) }).unwrap();
        assert_eq!(t4.fills.len(), 1);
        assert_eq!((t4.fills[0].x, t4.fills[0].taker_value, t4.fills[0].taker_rake), (60, 200 * USD, 10 * USD));
        assert_eq!((t4.outcome, t4.rested, t4.lock), (Outcome::Rest, 500 * SHARE, cents(23_625)));
        assert_eq!(pulled(&t4), cents(44_625));

        let t5 = s.place(5, buy_yes(300, 56)).unwrap();
        let f = t5.fills[0];
        assert_eq!((f.maker_id, f.x, f.taker_value, f.taker_rake), (5, 55, 165 * USD, cents(825)));
        assert_eq!((f.maker_value, f.maker_rake, f.maker_left), (135 * USD, cents(675), 200 * SHARE));
        assert_eq!(pulled(&t5), cents(17_325));
        s.check().unwrap();
        s
    }

    #[test]
    fn the_worked_example_to_the_unit() {
        let mut s = worked_example(false);
        let Done::Closed(back) = s.run(Op::Close).unwrap() else { panic!() };
        // The seed's 1,800 come back with their unused fee: $900 + $45.
        assert_eq!(back.iter().map(|r| (r.id, r.lock)).collect::<Vec<_>>(), vec![(SEED_ID, 945 * USD), (5, cents(9_450))]);
        s.check().unwrap();
        assert_eq!(s.m.sets, 1_400 * SHARE);
        assert_eq!(s.m.legs, Legs { sigma: 42 * USD, author: 28 * USD, creator: 0 });
        assert_eq!(s.vault, cents(250_950));
        // Net for each key (YES, NO, void), as the spec's table has it.
        let nets = |e| {
            let st = s.settle(e).unwrap();
            assert_eq!(st.total, s.vault);
            let mut out: Vec<i64> = (0..6).map(|k| (st.payouts[k] + s.money_out[k]) as i64 - s.money_in[k] as i64).collect();
            out[0] += st.legs.author as i64;
            out
        };
        let usd = |v: &[i64]| v.iter().map(|x| *x as f64 / USD as f64).collect::<Vec<f64>>();
        assert_eq!(usd(&nets(Ending::Yes)), vec![123.0, 169.0, -294.0, 185.0, -351.75, 126.75]);
        assert_eq!(usd(&nets(Ending::No)), vec![-77.0, -231.0, 306.0, -315.0, 448.25, -173.25]);
        // The void refunds what each key's fills cost and keeps the rake: the
        // author's $28 of legs less its $5, and Sigma collects its $42.
        assert_eq!(usd(&nets(Ending::Void)), vec![23.0, -11.0, -14.0, -15.0, -16.75, -8.25]);
        let void = s.settle(Ending::Void).unwrap();
        assert_eq!((void.rule, void.legs), ("refund", Legs { sigma: 42 * USD, author: 28 * USD, creator: 0 }));
    }

    #[test]
    fn the_sells_continuation_to_the_unit() {
        let mut s = worked_example(true);
        let list = s.place(1, sell_yes(100, 54)).unwrap();
        assert_eq!((list.outcome, list.shares_in, s.pos[1].yes), (Outcome::Rest, 100 * SHARE, 300 * SHARE));
        let t6 = s.place(6, buy_yes(100, 54)).unwrap();
        let f = t6.fills[0];
        assert_eq!((f.fill_type, f.taker_value, f.taker_rake, f.maker_value), (FillType::NormalYes, 54 * USD, cents(270), 54 * USD));
        assert_eq!(s.m.legs, Legs { sigma: cents(4_362), author: cents(2_908), creator: 0 });
        assert_eq!(s.vault, cents(256_620));
        s.run(Op::Close).unwrap();
        s.check().unwrap();
        let nets = |e| {
            let st = s.settle(e).unwrap();
            assert_eq!(st.total, s.vault);
            let mut out: Vec<i64> = (0..7).map(|k| (st.payouts[k] + s.money_out[k]) as i64 - s.money_in[k] as i64).collect();
            out[0] += st.legs.author as i64;
            out.iter().map(|x| *x as f64 / USD as f64).collect::<Vec<f64>>()
        };
        let (yes, no, void) = (nets(Ending::Yes), nets(Ending::No), nets(Ending::Void));
        assert_eq!((yes[6], yes[1], yes[0]), (43.30, 123.0, 124.08));
        assert_eq!((no[6], no[1], no[0]), (-56.70, -177.0, -75.92));
        // 50¢ a share, and the rake stays collected.
        assert_eq!(void, vec![24.08, -27.0, 6.0, -65.0, 48.25, -23.25, -6.70]);
        let void = s.settle(Ending::Void).unwrap();
        assert_eq!((void.rule, void.legs), ("half", Legs { sigma: cents(4_362), author: cents(2_908), creator: 0 }));
    }

    #[test]
    fn the_cap_reached_with_nothing_else_crossing_rests() {
        let cfg = Cfg { fill_cap: 1, ..Cfg::DEFAULT };
        let (mut s, _) = Sim::create(cfg, 3, 0, 0, 1_000 * USD, 50).unwrap();
        s.place(1, buy_no(100, 45)).unwrap();
        let p = s.place(2, buy_yes(200, 55)).unwrap();
        assert_eq!((p.fills.len(), p.outcome, p.rested, p.pulled), (1, Outcome::Rest, 100 * SHARE, cents(11_550)));
        // Key 2's 100 now rest at 55; take them, then rest two asks at 55. With
        // a second crossing ask, the same order stops at the cap instead.
        assert_eq!(s.place(1, buy_no(100, 45)).unwrap().outcome, Outcome::Filled);
        s.place(1, buy_no(100, 45)).unwrap();
        s.place(1, buy_no(100, 45)).unwrap();
        let p = s.place(2, buy_yes(200, 56)).unwrap();
        assert_eq!((p.fills.len(), p.outcome, p.rested), (1, Outcome::FillCap, 0));
        s.check().unwrap();
    }

    #[test]
    fn the_rake_on_raw_inputs() {
        let r = Rates::CREATOR_IS_AUTHOR;
        assert_eq!(fill_rake(0, 1, r).unwrap(), (1, Legs { sigma: 1, author: 0, creator: 0 }));
        assert_eq!(fill_rake(1, 1, r).unwrap().0, 0);
        assert_eq!(split(10, Rates::THREE_ONE_ONE), Legs { sigma: 6, author: 2, creator: 2 });
        assert_eq!(split(7, Rates::THREE_ONE_ONE), Legs { sigma: 5, author: 1, creator: 1 });
        assert_eq!(rk(u64::MAX, 10_000), u64::MAX);
        // An order's pieces pay exactly the rake of one buy of their total.
        let mut g = Mix(7);
        for _ in 0..5_000 {
            let rates = if g.pct(50) { Rates::THREE_ONE_ONE } else { Rates { rake_bps: 1 + g.below(10_000) as u16, author_bps: 0, creator_bps: 0 } };
            let (mut v, mut paid) = (0u64, 0u64);
            for _ in 0..1 + g.below(12) {
                let piece = 1 + g.below(5_000_000);
                let (r, legs) = fill_rake(v, piece, rates).unwrap();
                assert_eq!(legs.total(), Some(r));
                v += piece;
                paid += r;
            }
            assert_eq!(paid, rk(v, rates.rake_bps));
        }
    }

    #[test]
    fn the_seed_amount_includes_the_fee() {
        let r = Rates::CREATOR_IS_AUTHOR;
        // The spec's examples: $1,050 at 50¢ is 2,000 shares exactly; $1,000 is
        // 1,904.76 shares for $999.999; $100 at 33¢ is 288.60 shares.
        assert_eq!(seed_size(1_050 * USD, 50, 100 * USD, 0, r), Ok(Seeded { qty: 2_000 * SHARE, pulled: 1_050 * USD }));
        assert_eq!(seed_size(1_000 * USD, 50, 100 * USD, 0, r), Ok(Seeded { qty: 190_476 * LOT, pulled: 999_999_000 }));
        assert_eq!(seed_size(100 * USD, 33, 100 * USD, 0, r), Ok(Seeded { qty: 28_860 * LOT, pulled: 99_999_900 }));
        // One lot at 99¢ locks 10,395; a unit less buys nothing (the most ever kept is 10,394).
        assert_eq!(seed_size(10_395, 99, 0, 0, r), Ok(Seeded { qty: LOT, pulled: 10_395 }));
        assert_eq!(seed_size(10_394, 99, 0, 0, r), Err(BookError::BadQuantity));
        assert_eq!(seed_size(99 * USD, 50, 100 * USD, 0, r), Err(BookError::SeedOutOfRange));
        assert_eq!(seed_size(10_001 * USD, 50, 100 * USD, 10_000 * USD, r), Err(BookError::SeedOutOfRange));
        assert_eq!(seed_size(99 * USD, 0, 100 * USD, 0, r), Err(BookError::SeedOutOfRange));
        assert_eq!(seed_size(100 * USD, 0, 100 * USD, 0, r), Err(BookError::PriceOutOfRange));
        assert_eq!(seed_size(u64::MAX, 1, 0, 0, r), Err(BookError::BadQuantity));
        // At any rate the lock fits the amount, and one more lot would not.
        let mut g = Mix(55);
        for _ in 0..20_000 {
            let rates = Rates { rake_bps: g.below(1_001) as u16, author_bps: 0, creator_bps: 0 };
            let (amount, p) = (10_000 + g.below(20_000 * USD), 1 + g.below(99) as u8);
            let sd = seed_size(amount, p, 0, 0, rates).unwrap();
            assert!(sd.pulled <= amount);
            assert!(lock_for(sd.qty + LOT, p, 0, rates).unwrap() > amount);
        }
    }

    #[test]
    fn refusals_come_in_the_rules_order() {
        let cfg = Cfg { sells: false, ..Cfg::DEFAULT };
        let (mut s, _) = Sim::create(cfg, 3, 0, 1, 1_000 * USD, 50).unwrap();
        let before = s.clone();
        let bad = NewOrder { kind: Kind::SellNo, price: 0, qty: 0, tif: Tif::Gtc };
        assert_eq!(s.place(1, bad), Err(BookError::PriceOutOfRange));
        assert_eq!(s.place(1, NewOrder { price: 50, ..bad }), Err(BookError::BadQuantity));
        assert_eq!(s.place(1, NewOrder { price: 50, qty: LOT, ..bad }), Err(BookError::SellsClosed));
        // No key is carved out: the author and the creator pass the same checks.
        let no = NewOrder { kind: Kind::BuyNo, price: 50, qty: LOT, tif: Tif::Gtc };
        assert_eq!(s.place(0, no), Err(BookError::BelowMinimum));
        assert_eq!(s.place(1, no), Err(BookError::BelowMinimum));
        assert_eq!(s.place(2, no), Err(BookError::BelowMinimum));
        s.m.sells = true;
        let sell = NewOrder { kind: Kind::SellYes, price: 50, qty: 2 * SHARE, tif: Tif::Gtc };
        assert_eq!(s.place(2, sell), Err(BookError::NotEnoughShares));
        s.m.sells = false;
        assert_eq!(s, before, "a refusal changes nothing and uses no id");
        s.run(Op::Close).unwrap();
        assert_eq!(s.place(2, bad), Err(BookError::TradingClosed));
    }

    #[test]
    fn self_trade_fails_whole_but_the_cap_comes_first() {
        let (mut s, _) = Sim::create(Cfg { fill_cap: 1, ..Cfg::DEFAULT }, 4, 0, 0, 100 * USD, 50).unwrap();
        s.place(1, buy_no(10, 45)).unwrap(); // x 55
        s.place(2, buy_no(10, 44)).unwrap(); // x 56
        // Key 2 takes key 1's ask, then the cap stops it before its own order.
        let p = s.place(2, buy_yes(20, 60)).unwrap();
        assert_eq!((p.fills.len(), p.outcome), (1, Outcome::FillCap));
        // Now key 2's own ask is the best: the whole instruction fails.
        let before = s.clone();
        assert_eq!(s.place(2, buy_yes(5, 60)), Err(BookError::SelfTrade));
        assert_eq!(s, before);
        s.check().unwrap();
    }

    #[test]
    fn eviction_takes_the_newest_at_the_worst_level_the_seed_included() {
        let cfg = Cfg { side_cap: 2, ..Cfg::DEFAULT };
        let (mut s, _) = Sim::create(cfg, 4, 0, 0, 105 * USD, 50).unwrap();
        let a = s.place(1, buy_yes(10, 52)).unwrap();
        // Full: the worst level is the seed's 50, and an equal price is not better.
        let p = s.place(2, buy_yes(10, 50)).unwrap();
        assert_eq!((p.outcome, p.pulled, p.id), (Outcome::BookFull, 0, 3));
        // 51 is better: the seed is evicted, its lock credited to its owner.
        let p = s.place(2, buy_yes(10, 51)).unwrap();
        assert_eq!(p.evicted.map(|e| (e.id, e.lock)), Some((SEED_ID, 105 * USD)));
        assert_eq!(s.pos[0].credit, 105 * USD);
        // A key may evict its own older order: the worst level is now its 51.
        let p = s.place(2, buy_yes(10, 53)).unwrap();
        assert_eq!(p.evicted.map(|e| e.owner), Some(key(2)));
        // Then key 1's 52 is the victim.
        let p = s.place(3, buy_yes(10, 54)).unwrap();
        assert_eq!(p.evicted.map(|e| (e.id, e.lock)), Some((a.id, a.lock)));
        s.check().unwrap();
    }

    #[test]
    fn cancels_refuse_in_order() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 3, 0, 1, 105 * USD, 50).unwrap();
        let p = s.place(2, buy_yes(10, 40)).unwrap();
        assert_eq!(s.run(Op::Cancel(2, 99)), Err(BookError::NotResting));
        assert_eq!(s.run(Op::Cancel(0, p.id)), Err(BookError::NotOrderOwner));
        assert_eq!(s.run(Op::Cancel(0, SEED_ID)), Err(BookError::NotOrderOwner));
        let back = Returned { id: p.id, owner: key(2), kind: Kind::BuyYes, price: 40, left: 10 * SHARE, lock: p.lock };
        assert_eq!(s.run(Op::Cancel(2, p.id)), Ok(Done::Cancelled(back, p.lock)));
        assert_eq!(s.money_out[2], p.lock);
        assert_eq!(s.run(Op::Cancel(2, p.id)), Err(BookError::NotResting));
        assert_eq!(s.run(Op::CancelMarket(0)), Err(BookError::NotCreator));
        let f = s.place(2, buy_no(10, 50)).unwrap().fills[0];
        assert_eq!((f.maker_id, f.maker_rake), (SEED_ID, cents(25)));
        assert_eq!(s.run(Op::CancelMarket(1)), Err(BookError::MarketTraded));
        // The seed's owner cancels it like any order: the rest of its lock comes back.
        let Done::Cancelled(seed, paid) = s.run(Op::Cancel(1, SEED_ID)).unwrap() else { panic!() };
        assert_eq!((seed.left, paid), (190 * SHARE, cents(9_975)));
        s.check().unwrap();

        let (mut c, _) = Sim::create(Cfg::DEFAULT, 3, 0, 1, 105 * USD, 50).unwrap();
        assert_eq!(c.run(Op::CancelMarket(1)), Ok(Done::MarketCancelled));
        assert_eq!(c.run(Op::CancelMarket(1)), Err(BookError::MarketNotOpen));
        assert_eq!(c.place(2, buy_yes(10, 50)), Err(BookError::TradingClosed));
        c.run(Op::Close).unwrap();
        assert_eq!(c.settle(Ending::Void).unwrap().payouts, vec![0, 105 * USD, 0]);
    }

    #[test]
    fn config_bounds() {
        let k = key(0);
        let ok = |rates, side_cap, fill_cap| {
            Market::new(k, k, rates, USD, side_cap, fill_cap, true, RATE_MAX_DEFAULT, RATE_WINDOW_DEFAULT).map(|_| ())
        };
        assert_eq!(ok(Rates::THREE_ONE_ONE, 64, 8), Ok(()));
        assert_eq!(ok(Rates { rake_bps: 0, author_bps: 0, creator_bps: 0 }, 64, 8), Err(BookError::BadConfig));
        assert_eq!(ok(Rates { rake_bps: 100, author_bps: 80, creator_bps: 30 }, 64, 8), Err(BookError::BadConfig));
        assert_eq!(ok(Rates::THREE_ONE_ONE, 0, 8), Err(BookError::BadConfig));
        assert_eq!([65, 257].map(|side_cap| ok(Rates::THREE_ONE_ONE, side_cap, 8)), [Err(BookError::BadConfig); 2]);
        assert_eq!(ok(Rates::THREE_ONE_ONE, 64, 0), Err(BookError::BadConfig));
        assert_eq!(ok(Rates::THREE_ONE_ONE, 64, 33), Err(BookError::BadConfig));
        // The third decision's bounds: min_trade at least $1, rate_max 1-1,000,
        // rate_window 1-3,600 s, each edge in and one past it out.
        let limits = |min_trade, rate_max, rate_window| {
            Market::new(k, k, Rates::THREE_ONE_ONE, min_trade, 64, 8, true, rate_max, rate_window).map(|_| ())
        };
        assert_eq!(limits(MIN_TRADE_FLOOR, 1, 1), Ok(()));
        assert_eq!(limits(u64::MAX, 1_000, 3_600), Ok(()));
        assert_eq!(limits(MIN_TRADE_FLOOR - 1, 30, 60), Err(BookError::BadConfig));
        assert_eq!(limits(0, 30, 60), Err(BookError::BadConfig));
        assert_eq!(limits(USD, 0, 60), Err(BookError::BadConfig));
        assert_eq!(limits(USD, 1_001, 60), Err(BookError::BadConfig));
        assert_eq!(limits(USD, 30, 0), Err(BookError::BadConfig));
        assert_eq!(limits(USD, 30, 3_601), Err(BookError::BadConfig));
        assert_eq!((MIN_TRADE_FLOOR, RATE_MAX_DEFAULT, RATE_WINDOW_DEFAULT), (USD, 30, 60));
    }

    #[test]
    fn trading_cutoff() {
        assert_eq!(closes_at(0, 300), Some(240));
        assert_eq!(closes_at(0, 3_600), Some(3_240));
        assert_eq!(closes_at(0, 604_800), Some(601_200));
        assert_eq!(closes_at(100, 100), None);
    }

    /// R11 after every step of thousands of random markets, and every
    /// settlement paying out the vault to the unit.
    #[test]
    fn invariants_hold_over_random_markets() {
        let mut g = Mix(0xB00C);
        let (mut fills, mut types, mut outcomes, mut evictions, mut refusals) = (0, [0; 4], [0; 5], 0, std::collections::BTreeSet::new());
        for market in 0..3_000 {
            let tiny = market % 3 == 0;
            // R12 never binds here (every step at t 0, far under 1,000 a
            // key): the random test with the clock is below.
            let cfg = Cfg {
                sells: market % 2 == 0,
                side_cap: if tiny { 1 + g.below(3) as u16 } else { 2 + g.below(10) as u16 },
                fill_cap: if tiny { 1 + g.below(2) as u8 } else { 1 + g.below(8) as u8 },
                rate_max: RATE_MAX_MAX,
                ..Cfg::DEFAULT
            };
            let keys = 3 + g.below(4) as usize;
            let creator = if g.pct(50) { 0 } else { 1 };
            let amount = 100 * USD + g.below(1_900 * USD);
            let (mut s, _) = Sim::create(cfg, keys, 0, creator, amount, 30 + g.below(41) as u8).unwrap();
            for _ in 0..30 + g.below(50) {
                let op = random_op(&mut g, &s);
                let before = s.clone();
                match s.run(op) {
                    Ok(Done::Placed(p)) => {
                        fills += p.fills.len();
                        for f in &p.fills {
                            types[f.fill_type as usize] += 1;
                        }
                        outcomes[p.outcome as usize] += 1;
                        evictions += p.evicted.is_some() as usize;
                    }
                    Ok(_) => {}
                    Err(e) => {
                        assert_eq!(s, before, "{e:?} changed the market");
                        refusals.insert(format!("{e:?}"));
                    }
                }
                s.check().unwrap_or_else(|e| panic!("market {market}: {e}"));
            }
            s.run(Op::Close).unwrap();
            s.check().unwrap();
            for e in [Ending::Yes, Ending::No, Ending::Void] {
                match s.settle(e) {
                    Ok(st) => assert_eq!(st.total, s.vault, "R11.6"),
                    Err(err) => assert!(s.m.status == Status::Voided && e != Ending::Void, "{err:?}"),
                }
            }
        }
        // Not vacuous: every fill type, every outcome, evictions and the refusals.
        assert!(fills > 10_000 && evictions > 100, "{fills} fills, {evictions} evictions");
        assert!(types.iter().all(|t| *t > 100), "{types:?}");
        assert!(outcomes.iter().all(|o| *o > 100), "{outcomes:?}");
        for e in ["TradingClosed", "PriceOutOfRange", "BadQuantity", "SellsClosed", "BelowMinimum", "NotEnoughShares", "SelfTrade", "NotResting", "NotOrderOwner", "NotCreator", "MarketTraded"] {
            assert!(refusals.contains(e), "never refused with {e}: {refusals:?}");
        }
    }

    /* ── the founder's third decision ─────────────────────────────────── */

    fn lots(kind: Kind, price: u8, lots: u64, tif: Tif) -> NewOrder {
        NewOrder { kind, price, qty: lots * LOT, tif }
    }

    /// R3 with the third decision: FeedHalted after TradingClosed and before
    /// PriceOutOfRange, for buys only; BelowMinimum before NotEnoughShares,
    /// full exits exempt; RateLimited last, after NotEnoughShares; and R8's
    /// RateLimited after NotOrderOwner. A refusal changes nothing and counts
    /// nothing.
    #[test]
    fn third_decision_refusals_come_in_the_rules_order() {
        let cfg = Cfg { rate_max: 2, rate_window: 10, ..Cfg::DEFAULT };
        let (mut s, _) = Sim::create(cfg, 4, 0, 0, 105 * USD, 50).unwrap();
        // Key 1 buys 3 YES from key 2's NO (MINT at 55): one action each.
        s.place(1, buy_yes(3, 55)).unwrap();
        s.place(2, buy_no(3, 45)).unwrap();
        assert_eq!((s.pos[1].yes, s.pos[2].no), (3 * SHARE, 3 * SHARE));
        let before = s.clone();
        // A sell under $1 that is not the whole free balance is BelowMinimum,
        // even when the key holds none; at $1 or more, NotEnoughShares.
        assert_eq!(s.place(3, sell_yes(1, 50)), Err(BookError::BelowMinimum));
        assert_eq!(s.place(1, sell_yes(1, 50)), Err(BookError::BelowMinimum));
        assert_eq!(s.place(3, sell_yes(2, 50)), Err(BookError::NotEnoughShares));
        assert_eq!(s, before, "refusals change nothing and count nothing");
        // Key 1's second action reaches its limit, 2 in the window from t 0.
        let own = s.place(1, buy_yes(3, 40)).unwrap().id;
        assert_eq!(s.pos[1].window, Window { start: 0, count: 2 });
        // At its limit, NotEnoughShares and BelowMinimum still come first ...
        assert_eq!(s.place(1, sell_yes(4, 50)), Err(BookError::NotEnoughShares));
        assert_eq!(s.place(1, sell_yes(1, 50)), Err(BookError::BelowMinimum));
        // ... then RateLimited, a full exit's too; for a cancel, after R8's three.
        assert_eq!(s.place(1, sell_yes(3, 30)), Err(BookError::RateLimited));
        assert_eq!(s.place(1, buy_no(10, 40)), Err(BookError::RateLimited));
        assert_eq!(s.run(Op::Cancel(1, SEED_ID)), Err(BookError::NotOrderOwner));
        assert_eq!(s.run(Op::Cancel(1, 99)), Err(BookError::NotResting));
        assert_eq!(s.run(Op::Cancel(1, own)), Err(BookError::RateLimited));
        // The halt refuses a buy before its price is read; a sell passes it.
        s.run(Op::Halt).unwrap();
        let bad = NewOrder { price: 0, ..buy_yes(10, 50) };
        assert_eq!(s.place(3, bad), Err(BookError::FeedHalted));
        assert_eq!(s.place(3, NewOrder { kind: Kind::BuyNo, ..bad }), Err(BookError::FeedHalted));
        assert_eq!(s.place(3, NewOrder { price: 0, ..sell_yes(1, 50) }), Err(BookError::PriceOutOfRange));
        // After the close, TradingClosed comes first, for buys and cancels.
        s.run(Op::Close).unwrap();
        assert_eq!(s.place(3, bad), Err(BookError::TradingClosed));
        assert_eq!(s.run(Op::Cancel(1, own)), Err(BookError::TradingClosed));
        s.check().unwrap();
    }

    /// R3.6: a SELL_YES or SELL_NO of a key's whole balance of one side has no
    /// minimum, IOC or GTC, and rests like any order. A part of it under $1 is
    /// BelowMinimum, and so is the free part while a sell of that side rests
    /// (tightened 2026-12-12): shares resting in the owner's own sells are not
    /// free, and a sell of the rest is not the whole balance.
    #[test]
    fn full_exits_have_no_minimum() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 5, 0, 0, 105 * USD, 50).unwrap();
        // Key 3 holds 4 YES (MINT with key 4) and lists 2.5 at 70¢. Its other
        // 1.5 are free, but selling them, $0.60 at 40¢, is not a full exit
        // while the listing rests: BelowMinimum, GTC or IOC. More than its free
        // YES is NotEnoughShares.
        s.place(3, buy_yes(4, 55)).unwrap();
        s.place(4, buy_no(4, 45)).unwrap();
        let listed = s.place(3, lots(Kind::SellYes, 70, 250, Tif::Gtc)).unwrap();
        assert_eq!(listed.outcome, Outcome::Rest);
        assert_eq!(s.place(3, sell_yes(4, 40)), Err(BookError::NotEnoughShares));
        assert_eq!(s.place(3, lots(Kind::SellYes, 40, 150, Tif::Gtc)), Err(BookError::BelowMinimum));
        assert_eq!(s.place(3, lots(Kind::SellYes, 40, 150, Tif::Ioc)), Err(BookError::BelowMinimum));
        // Once it cancels the listing, its whole 4 YES, $0.80 at 20¢, is a full
        // exit, which fills against the seed at 50¢.
        s.run(Op::Cancel(3, listed.id)).unwrap();
        let p = s.place(3, lots(Kind::SellYes, 20, 400, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, p.fills[0].x, s.pos[3].yes), (Outcome::Filled, 50, 0));
        assert_eq!(s.place(3, sell_yes(1, 70)), Err(BookError::BelowMinimum));
        // Keys 1 and 2: 2.5 YES and 2.5 NO (MINT at 60, $1.50 and $1.00).
        s.place(1, lots(Kind::BuyYes, 60, 250, Tif::Gtc)).unwrap();
        s.place(2, lots(Kind::BuyNo, 40, 250, Tif::Gtc)).unwrap();
        assert_eq!((s.pos[1].yes, s.pos[2].no), (250 * LOT, 250 * LOT));
        // Key 1: a part under $1 is refused; the whole, $0.75 at 30¢, is an
        // IOC full exit that fills against the seed at 50¢.
        assert_eq!(s.place(1, lots(Kind::SellYes, 30, 150, Tif::Ioc)), Err(BookError::BelowMinimum));
        let p = s.place(1, lots(Kind::SellYes, 30, 250, Tif::Ioc)).unwrap();
        assert_eq!((p.outcome, p.fills[0].fill_type, p.proceeds, s.pos[1].yes), (Outcome::Filled, FillType::NormalYes, cents(125), 0));
        // Key 2: the whole, $0.875 at 35¢, rests GTC; then its NO is not free.
        assert_eq!(s.place(2, lots(Kind::SellNo, 35, 100, Tif::Gtc)), Err(BookError::BelowMinimum));
        let p = s.place(2, lots(Kind::SellNo, 35, 250, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, p.rested, s.pos[2].no), (Outcome::Rest, 250 * LOT, 0));
        assert_eq!(s.place(2, lots(Kind::SellNo, 35, 250, Tif::Gtc)), Err(BookError::BelowMinimum));
        // Buys keep the minimum.
        assert_eq!(s.place(4, lots(Kind::BuyYes, 50, 199, Tif::Gtc)), Err(BookError::BelowMinimum));
        s.check().unwrap();
        s.run(Op::Close).unwrap();
        for e in [Ending::Yes, Ending::No, Ending::Void] {
            assert_eq!(s.settle(e).unwrap().total, s.vault);
        }
    }

    /// R12: a fixed window per key and market. rate_max counted actions, then
    /// RateLimited for a placement and a cancel until exactly start +
    /// rate_window, not a second before. Refusals, the seed, withdrawals, the
    /// crank and cancel_market never count; an eviction counts for the evicting
    /// order's owner and not for its victim.
    #[test]
    fn the_rate_window_is_fixed() {
        let cfg = Cfg { rate_max: 3, rate_window: 10, side_cap: 2, ..Cfg::DEFAULT };
        let (mut s, _) = Sim::create(cfg, 4, 0, 0, 105 * USD, 50).unwrap();
        let w = |s: &Sim, k: usize| (s.pos[k].window.start, s.pos[k].window.count);
        assert_eq!(w(&s, 0), (0, 0), "the seed is not counted");
        s.at(2);
        let a = s.place(1, buy_yes(10, 40)).unwrap();
        s.at(3);
        assert_eq!(s.place(1, sell_yes(10, 50)), Err(BookError::NotEnoughShares));
        assert_eq!(w(&s, 1), (2, 1), "a refusal is not counted");
        s.at(5);
        s.run(Op::Cancel(1, a.id)).unwrap();
        s.run(Op::Withdraw(1)).unwrap();
        let b = s.place(1, buy_yes(10, 41)).unwrap();
        assert_eq!(w(&s, 1), (2, 3), "a cancel counts; a withdrawal does not");
        assert_eq!(s.place(1, buy_yes(10, 42)), Err(BookError::RateLimited));
        assert_eq!(s.run(Op::Cancel(1, b.id)), Err(BookError::RateLimited));
        s.at(11);
        assert_eq!(s.place(1, buy_yes(10, 42)), Err(BookError::RateLimited), "one second before the reset");
        s.at(12);
        s.run(Op::Cancel(1, b.id)).unwrap();
        assert_eq!(w(&s, 1), (12, 1), "a new window from exactly start + rate_window");
        // The seed's owner has its full count at 12.
        for p in [44, 45, 46] {
            s.place(0, buy_no(10, p)).unwrap();
        }
        assert_eq!(s.place(0, buy_no(10, 47)), Err(BookError::RateLimited));
        // side_cap 2: key 3's better bid evicts key 2's. It counts for key 3,
        // and key 2 still has two actions (book_full counts like any outcome).
        s.place(2, buy_yes(10, 45)).unwrap();
        let p = s.place(3, buy_yes(10, 48)).unwrap();
        assert_eq!(p.evicted.map(|e| e.owner), Some(key(2)));
        assert_eq!((w(&s, 2), w(&s, 3)), ((12, 1), (12, 1)));
        assert_eq!(s.place(2, buy_yes(10, 30)).unwrap().outcome, Outcome::BookFull);
        assert_eq!(s.place(2, buy_yes(10, 30)).unwrap().outcome, Outcome::BookFull);
        assert_eq!(s.place(2, buy_yes(10, 30)), Err(BookError::RateLimited));
        // The crank counts for no one.
        let windows = |s: &Sim| s.pos.iter().map(|p| p.window).collect::<Vec<_>>();
        let before = windows(&s);
        s.run(Op::Close).unwrap();
        assert_eq!(windows(&s), before);
        s.check().unwrap();
        // Nor does cancel_market.
        let (mut c, _) = Sim::create(cfg, 2, 0, 0, 105 * USD, 50).unwrap();
        c.at(1);
        c.run(Op::CancelMarket(0)).unwrap();
        assert_eq!(w(&c, 0), (0, 0));
    }

    /// The feed halt: every buy is FeedHalted from the halt on; sells (a full
    /// exit included) fill against the bids that rest, cancels and withdrawals
    /// go on, the crank returns what rests, and every settlement pays out the
    /// vault.
    #[test]
    fn the_feed_halt_stops_buys_only() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 5, 0, 0, 105 * USD, 50).unwrap();
        s.place(1, buy_yes(20, 55)).unwrap();
        let resting_no = s.place(2, buy_no(30, 45)).unwrap();
        assert_eq!(resting_no.rested, 10 * SHARE);
        s.place(3, buy_yes(10, 52)).unwrap();
        assert_eq!(s.run(Op::Halt), Ok(Done::Halted));
        assert_eq!(s.place(4, buy_yes(10, 60)), Err(BookError::FeedHalted));
        assert_eq!(s.place(4, buy_no(10, 60)), Err(BookError::FeedHalted));
        let p = s.place(1, sell_yes(10, 50)).unwrap();
        assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.proceeds), (FillType::NormalYes, 52, 52 * USD / 10));
        let Done::Cancelled(_, paid) = s.run(Op::Cancel(2, resting_no.id)).unwrap() else { panic!() };
        assert_eq!(paid, resting_no.lock);
        let p = s.place(1, sell_yes(10, 45)).unwrap();
        assert_eq!((p.fills[0].x, s.pos[1].yes), (50, 0), "a full exit fills the seed");
        s.run(Op::Withdraw(3)).unwrap();
        s.check().unwrap();
        let Done::Closed(back) = s.run(Op::Close).unwrap() else { panic!() };
        assert_eq!(back.iter().map(|r| r.id).collect::<Vec<_>>(), vec![SEED_ID]);
        for e in [Ending::Yes, Ending::No, Ending::Void] {
            let st = s.settle(e).unwrap();
            assert_eq!((st.total, st.legs), (s.vault, s.m.legs));
        }
    }

    /// R11 (1–7) after every step of random markets run on the clock, with
    /// small rate limits, the feed halt and full exits; R12 against an
    /// independent count of each key's window; and every settlement paying
    /// out the vault, legs included.
    #[test]
    fn third_decision_invariants_over_random_markets() {
        let mut g = Mix(0x7D_3C15);
        let (mut limited, mut halted, mut exits_under_min, mut resets, mut steps) = (0u64, 0u64, 0u64, 0u64, 0u64);
        // R3.6's tighter rule: whole free balances refused while a sell of
        // that side rests, and full exits accepted while the key has some
        // other order resting.
        let (mut exits_refused_resting, mut exits_beside_other_orders) = (0u64, 0u64);
        for market in 0..1_500 {
            let cfg = Cfg {
                sells: market % 4 != 0,
                side_cap: 1 + g.below(6) as u16,
                fill_cap: 1 + g.below(4) as u8,
                rate_max: 1 + g.below(6) as u16,
                rate_window: 1 + g.below(20) as u32,
                ..Cfg::DEFAULT
            };
            let keys = 3 + g.below(4) as usize;
            let creator = if g.pct(50) { 0 } else { 1 };
            let (mut s, _) = Sim::create(cfg, keys, 0, creator, 100 * USD + g.below(900 * USD), 35 + g.below(31) as u8).unwrap();
            // The spec's R12, kept apart from the engine: (start, count) per key.
            let mut model = vec![(0i64, 0u16); keys];
            for _ in 0..30 + g.below(50) {
                let t = s.now + g.below(4) as i64;
                s.at(t);
                let k = g.below(keys as u64) as usize;
                let free = s.pos[k];
                let op = if !s.m.halted && g.pct(1) {
                    Op::Halt
                } else if s.m.sells && g.pct(12) && (free.yes > 0 || free.no > 0) {
                    let yes = free.yes > 0 && (free.no == 0 || g.pct(50));
                    let kind = if yes { Kind::SellYes } else { Kind::SellNo };
                    let price = if g.pct(50) { 1 + g.below(20) as u8 } else { 1 + g.below(99) as u8 };
                    Op::Place(k, NewOrder { kind, price, qty: free.shares(yes), tif: if g.pct(30) { Tif::Ioc } else { Tif::Gtc } })
                } else {
                    random_op(&mut g, &s)
                };
                let who = match op {
                    Op::Place(k, _) | Op::Cancel(k, _) => Some(k),
                    _ => None,
                };
                let window = who.map(|k| {
                    let (start, count) = model[k];
                    if count == 0 || t >= start + cfg.rate_window as i64 { (t, 0) } else { (start, count) }
                });
                let before = s.clone();
                let res = s.run(op);
                steps += 1;
                match (&res, who, window) {
                    (Err(e), _, _) => {
                        assert_eq!(s, before, "{e:?} changed the market");
                        if let (Some(_), Some((_, count))) = (who, window) {
                            assert!(*e != BookError::RateLimited || count >= cfg.rate_max, "RateLimited at {count}");
                            assert!(*e != BookError::SelfTrade || count < cfg.rate_max, "R3.8 comes before matching");
                        }
                        limited += u64::from(*e == BookError::RateLimited);
                        halted += u64::from(*e == BookError::FeedHalted);
                    }
                    (Ok(done), Some(k), Some((start, count))) => {
                        assert!(count < cfg.rate_max, "accepted at {count} of {}", cfg.rate_max);
                        resets += u64::from(model[k].1 > 0 && start == t && model[k].0 != t);
                        model[k] = (start, count + 1);
                        if let (Op::Place(_, o), Done::Placed(_)) = (op, done) {
                            exits_under_min += u64::from(before.full_exit(k, o) && value(o.qty, o.price).unwrap() < cfg.min_trade);
                        }
                    }
                    _ => {}
                }
                // R3.6, tightened, read from the market before the step: a
                // sell under min_trade is accepted only as the key's whole free
                // balance of that side while it rests no sell of that side;
                // anything else under min_trade is BelowMinimum, unless an
                // earlier check refuses it first. A sell at min_trade or more
                // is never BelowMinimum.
                if let Op::Place(k, o) = op {
                    let earlier = matches!(
                        res,
                        Err(BookError::TradingClosed | BookError::FeedHalted | BookError::PriceOutOfRange | BookError::BadQuantity | BookError::SellsClosed)
                    );
                    if !o.kind.is_buy() && !earlier {
                        let under = value(o.qty, o.price).unwrap() < cfg.min_trade;
                        let whole = o.qty == before.pos[k].shares(o.kind.is_yes()) && !before.rests(k, o.kind);
                        let refused = res == Err(BookError::BelowMinimum);
                        assert_eq!(refused, under && !whole, "market {market}: {o:?} by key {k} gave {res:?}");
                        exits_refused_resting += u64::from(refused && o.qty == before.pos[k].shares(o.kind.is_yes()));
                        exits_beside_other_orders += u64::from(
                            !refused && under && before.book.slots.iter().any(|s| s.kind != 0 && s.owner == key(k)),
                        );
                    }
                }
                for (k, &(start, count)) in model.iter().enumerate() {
                    assert_eq!(s.pos[k].window, Window { start: if count == 0 { 0 } else { start }, count }, "key {k}'s window");
                }
                s.check().unwrap_or_else(|e| panic!("market {market}: {e}"));
            }
            s.run(Op::Close).unwrap();
            s.check().unwrap();
            for e in [Ending::Yes, Ending::No, Ending::Void] {
                match s.settle(e) {
                    Ok(st) => assert_eq!((st.total, st.legs), (s.vault, s.m.legs), "R11.6, the legs paid on every ending"),
                    Err(err) => assert!(s.m.status == Status::Voided && e != Ending::Void, "{err:?}"),
                }
            }
        }
        // Not vacuous.
        assert!(limited > 1_000 && halted > 100 && exits_under_min > 100 && resets > 1_000, "{steps} steps: {limited} RateLimited, {halted} FeedHalted, {exits_under_min} full exits under $1, {resets} window resets");
        assert!(
            exits_refused_resting > 50 && exits_beside_other_orders > 30,
            "{exits_refused_resting} whole free balances refused while a sell of that side rests, {exits_beside_other_orders} full exits under $1 beside other orders"
        );
    }

    /* ── the second build round (2026-12-12): R3.6 tightened ─────────────── */

    /// The dust cycle: rest all but one lot of a balance, then sell that lot.
    /// It is the whole free balance, but not the whole balance of the side
    /// while the rest is listed, so it is BelowMinimum, GTC or IOC, at any
    /// price, for NO as for YES. Cancelled, the whole balance is one full exit.
    #[test]
    fn the_dust_cycle_is_below_minimum() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 5, 0, 0, 105 * USD, 50).unwrap();
        // Key 1: 2 NO from the seed (MINT at 50¢). Key 2: 2 YES from key 3's
        // NO ask at x 55 (MINT).
        s.place(1, buy_no(2, 50)).unwrap();
        s.place(3, buy_no(3, 45)).unwrap();
        s.place(2, buy_yes(2, 55)).unwrap();
        assert_eq!((s.pos[1].no, s.pos[2].yes), (2 * SHARE, 2 * SHARE));
        // Each lists all but one lot at 99¢, a sell over $1 ...
        let no = s.place(1, lots(Kind::SellNo, 99, 199, Tif::Gtc)).unwrap();
        let yes = s.place(2, lots(Kind::SellYes, 99, 199, Tif::Gtc)).unwrap();
        assert_eq!((no.outcome, yes.outcome, s.pos[1].no, s.pos[2].yes), (Outcome::Rest, Outcome::Rest, LOT, LOT));
        // ... and its last lot is not a full exit while that rests.
        let before = s.clone();
        for (price, tif) in [(1, Tif::Ioc), (60, Tif::Gtc), (99, Tif::Gtc)] {
            assert_eq!(s.place(1, lots(Kind::SellNo, price, 1, tif)), Err(BookError::BelowMinimum));
            assert_eq!(s.place(2, lots(Kind::SellYes, price, 1, tif)), Err(BookError::BelowMinimum));
        }
        assert_eq!(s, before, "refusals change nothing");
        // Cancelled, the whole 2 NO is one full exit, $0.92 at 46¢, which rests
        // (a bid at x 54); then no NO is free, and a lot more is BelowMinimum.
        s.run(Op::Cancel(1, no.id)).unwrap();
        let exit = s.place(1, lots(Kind::SellNo, 46, 200, Tif::Gtc)).unwrap();
        assert_eq!((exit.outcome, exit.fills.len(), s.pos[1].no), (Outcome::Rest, 0, 0));
        assert_eq!(s.place(1, lots(Kind::SellNo, 46, 1, Tif::Gtc)), Err(BookError::BelowMinimum));
        s.check().unwrap();
    }

    /// The whole free balance under $1 is BelowMinimum while a sell of that
    /// side rests, partly filled or not, and a full exit once that sell has
    /// ended: cancelled (its shares come back, and the whole balance is the
    /// exit), or filled (the same order is then accepted).
    #[test]
    fn a_full_exit_once_the_resting_sell_is_cancelled_or_filled() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 6, 0, 0, 105 * USD, 50).unwrap();
        // Keys 1 and 2: 4 YES and 4 NO (MINT at 60).
        s.place(1, buy_yes(4, 60)).unwrap();
        s.place(2, buy_no(4, 40)).unwrap();
        // Cancelled. Key 1 lists 2.5 YES at 70¢ ($1.75); its free 1.5 at 30¢
        // ($0.45) are BelowMinimum. Cancelled, its whole 4 YES at 20¢ ($0.80)
        // is a full exit, and fills the seed at 50¢.
        let listed = s.place(1, lots(Kind::SellYes, 70, 250, Tif::Gtc)).unwrap();
        assert_eq!(s.place(1, lots(Kind::SellYes, 30, 150, Tif::Gtc)), Err(BookError::BelowMinimum));
        s.run(Op::Cancel(1, listed.id)).unwrap();
        assert_eq!(s.pos[1].yes, 4 * SHARE);
        let p = s.place(1, lots(Kind::SellYes, 20, 400, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, p.fills[0].maker_id, p.proceeds, s.pos[1].yes), (Outcome::Filled, SEED_ID, 2 * USD, 0));
        // Filled. Key 2 lists 2.5 NO at 40¢ ($1.00, a bid at x 60); its free
        // 1.5 at 40¢ ($0.60) are BelowMinimum, still once key 3 has filled 1.7
        // of the listing; once key 4 fills the rest, the same order is a full
        // exit, and rests.
        let listed = s.place(2, lots(Kind::SellNo, 40, 250, Tif::Gtc)).unwrap();
        let exit = lots(Kind::SellNo, 40, 150, Tif::Gtc);
        assert_eq!(s.place(2, exit), Err(BookError::BelowMinimum));
        let p = s.place(3, lots(Kind::BuyNo, 60, 170, Tif::Gtc)).unwrap();
        assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].maker_left), (listed.id, FillType::NormalNo, 80 * LOT));
        assert_eq!(s.place(2, exit), Err(BookError::BelowMinimum));
        let p = s.place(4, buy_no(2, 50)).unwrap();
        assert_eq!((p.fills[0].maker_id, p.fills[0].maker_left), (listed.id, 0));
        let p = s.place(2, exit).unwrap();
        assert_eq!((p.outcome, s.pos[2].no), (Outcome::Rest, 0));
        s.check().unwrap();
    }

    /// Only a resting sell of the same side stops a full exit. A full exit of
    /// YES goes through while the key's SELL_NO rests, and one of NO while its
    /// SELL_YES rests; the key's own buys, on either side of the book, do not
    /// matter.
    #[test]
    fn a_full_exit_ignores_the_other_sides_sells_and_the_owners_buys() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 5, 0, 0, 105 * USD, 50).unwrap();
        // Key 1 holds 2 NO (MINT with the seed at 50¢) and 2.5 YES (MINT with
        // key 2's NO ask at x 60).
        s.place(1, buy_no(2, 50)).unwrap();
        s.place(2, lots(Kind::BuyNo, 40, 250, Tif::Gtc)).unwrap();
        s.place(1, lots(Kind::BuyYes, 60, 250, Tif::Gtc)).unwrap();
        assert_eq!((s.pos[1].yes, s.pos[1].no), (250 * LOT, 2 * SHARE));
        // It lists 1.5 NO at 80¢ ($1.20, a bid at x 20). Its whole YES, $0.75
        // at 30¢, is still a full exit, and fills the seed at 50¢; its free 0.5
        // NO is not, beside its own SELL_NO.
        s.place(1, lots(Kind::SellNo, 80, 150, Tif::Gtc)).unwrap();
        let p = s.place(1, lots(Kind::SellYes, 30, 250, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, p.fills[0].maker_id, s.pos[1].yes), (Outcome::Filled, SEED_ID, 0));
        assert_eq!(s.place(1, lots(Kind::SellNo, 60, 50, Tif::Gtc)), Err(BookError::BelowMinimum));
        // Key 3 the other way round: 2 NO from the seed and 2.5 YES from key
        // 4's NO ask at x 60; it lists 2 YES at 70¢ ($1.40), and its whole NO,
        // $0.96 at 48¢ (a bid at x 52), is a full exit that rests.
        s.place(3, buy_no(2, 50)).unwrap();
        s.place(4, lots(Kind::BuyNo, 40, 250, Tif::Gtc)).unwrap();
        s.place(3, lots(Kind::BuyYes, 60, 250, Tif::Gtc)).unwrap();
        s.place(3, sell_yes(2, 70)).unwrap();
        let p = s.place(3, lots(Kind::SellNo, 48, 200, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, s.pos[3].no), (Outcome::Rest, 0));
        // Key 1 buys 2.5 YES again (key 2's NO ask at x 60), and rests a NO
        // bid on the ask side (x 80) and a YES bid on the bid side (x 10). Its
        // whole YES at 30¢ is a full exit all the same.
        s.place(2, lots(Kind::BuyNo, 40, 250, Tif::Gtc)).unwrap();
        s.place(1, lots(Kind::BuyYes, 60, 250, Tif::Gtc)).unwrap();
        assert_eq!(s.place(1, buy_no(5, 20)).unwrap().outcome, Outcome::Rest);
        assert_eq!(s.place(1, buy_yes(10, 10)).unwrap().outcome, Outcome::Rest);
        assert!(s.rests(1, Kind::BuyNo) && s.rests(1, Kind::BuyYes) && s.rests(1, Kind::SellNo) && !s.rests(1, Kind::SellYes));
        let p = s.place(1, lots(Kind::SellYes, 30, 250, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, s.pos[1].yes), (Outcome::Filled, 0));
        // And key 4's whole 2.5 NO, $0.875 at 35¢ (a bid at x 65), beside its
        // own YES bid at x 10: a full exit that rests.
        assert_eq!(s.place(4, buy_yes(10, 10)).unwrap().outcome, Outcome::Rest);
        let p = s.place(4, lots(Kind::SellNo, 35, 250, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, s.pos[4].no), (Outcome::Rest, 0));
        s.check().unwrap();
    }

    /// Once a full exit under $1 rests, the owner's free balance of that side
    /// is 0, and any later sell under $1 of that side is BelowMinimum while it
    /// rests, however many shares the key buys: a key holds at most one sell
    /// under $1 per side. A sell of $1 or more needs no exemption, and the
    /// other side has its own.
    #[test]
    fn one_sell_under_the_minimum_per_side() {
        let (mut s, _) = Sim::create(Cfg::DEFAULT, 4, 0, 0, 105 * USD, 50).unwrap();
        // Key 1: 1.5 YES at 70¢ ($1.05), from key 2's NO ask at x 70.
        s.place(2, buy_no(4, 30)).unwrap();
        s.place(1, lots(Kind::BuyYes, 70, 150, Tif::Gtc)).unwrap();
        // Its whole YES, $0.90 at 60¢, rests as a full exit: no YES is free.
        let exit = s.place(1, lots(Kind::SellYes, 60, 150, Tif::Gtc)).unwrap();
        assert_eq!((exit.outcome, s.pos[1].yes), (Outcome::Rest, 0));
        // It buys 2 more YES at 55¢ ($1.10), from key 3's NO ask at x 55.
        s.place(3, buy_no(3, 45)).unwrap();
        s.place(1, buy_yes(2, 55)).unwrap();
        assert_eq!(s.pos[1].yes, 2 * SHARE);
        // A sell of YES under $1 is BelowMinimum while the exit rests: all 2
        // at 45¢ ($0.90), or 1.
        assert_eq!(s.place(1, sell_yes(2, 45)), Err(BookError::BelowMinimum));
        assert_eq!(s.place(1, sell_yes(1, 45)), Err(BookError::BelowMinimum));
        // A sell of $1 or more needs no exemption: 2 at 56¢ ($1.12) rests.
        assert_eq!(s.place(1, sell_yes(2, 56)).unwrap().outcome, Outcome::Rest);
        // NO has its own: 2 NO from the seed, all of it at 48¢ ($0.96, a bid
        // at x 52), rest as a full exit beside the YES one.
        s.place(1, buy_no(2, 50)).unwrap();
        let p = s.place(1, lots(Kind::SellNo, 48, 200, Tif::Gtc)).unwrap();
        assert_eq!((p.outcome, s.pos[1].no), (Outcome::Rest, 0));
        s.check().unwrap();
    }
}
