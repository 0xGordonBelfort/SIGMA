//! The thesis market's author-backed constant-product pool
//! (docs/platform-audit-2026-12-08/THESIS-AMM-SPEC.md: "Formulas", and the
//! "Amendment, 2026-12-11: both sides buyable (v1)", which governs).
//!
//! Pure integer math: no accounts, no Anchor, no clock. The program wires it in
//! once the founder answers the amendment's decisions (A1–A7) and the Market
//! layout is fixed; the EVM stock escrow runs the same formulas, so both agree
//! to the unit.
//!
//! - Money and shares are USDC base units ($1 = 1,000,000). One share unit pays
//!   one USDC unit if its side wins. Products such as y × n use u128.
//! - Every rounding that touches a trader goes against the trader, never the
//!   vault: the rake and the pool's balance after a trade round up; the room and
//!   the gross room round down. Inside the rake the author and creator legs
//!   round down, so Sigma's leg takes the dust.
//! - One constant-product step (`curve`) prices both sides. A NO buy fills at
//!   once, with a slippage floor and NO at most 95¢. YES fills in pieces, only
//!   into the room that keeps the pool's owner long or flat (`yes_room`); a
//!   piece that would leave the owner short is refused (`OwnerWouldBeShort`).
//!   What does not fit rests as an order. The queue that holds orders, and the
//!   resting dollars in the vault, are the program's, and wait on the founder.
//! - The rake is taken on an order's cumulative fill, so an order's pieces pay
//!   exactly the rake one buy of its filled total pays. It is held in the
//!   market, paid at settlement and refunded on a void; the seed is not raked.

/// Basis-point denominator.
pub const BPS: u128 = 10_000;
/// A NO buy may not take NO past 95¢: y' ≤ 19 × n'. Above it a share costs
/// more, with the rake, than the $1 it can pay. A YES piece can never reach it:
/// it keeps y' ≥ n', so YES stays at or under 50¢.
pub const PRICE_CAP_RATIO: u128 = 19;
/// Trading stops clamp(window / 10, 60 s, 1 h) before the deadline (decision 3).
pub const CLOSE_LEAD_MIN_SECS: i64 = 60;
pub const CLOSE_LEAD_MAX_SECS: i64 = 3_600;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AmmError {
    SeedOutOfRange,
    ZeroAmount,
    BadRates,
    Overflow,
    SlippageExceeded,
    PriceCapExceeded,
    AccountingMismatch,
    AlreadyTraded,
    /// A YES piece past the room: it would leave the pool's owner short.
    OwnerWouldBeShort,
}

/// A side of the market: what a trader buys, and what settlement names as the
/// winner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
}

impl Outcome {
    pub fn other(self) -> Outcome {
        match self {
            Outcome::Yes => Outcome::No,
            Outcome::No => Outcome::Yes,
        }
    }
}

/// The pool: the seed S, the YES and NO reserves, and the $1 sets in the vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pool {
    pub seed: u64,
    pub y: u64,
    pub n: u64,
    pub sets: u64,
}

impl Pool {
    /// The pool's reserve of one side.
    pub fn reserve(&self, side: Outcome) -> u64 {
        match side {
            Outcome::Yes => self.y,
            Outcome::No => self.n,
        }
    }

    /// Shares of one side that traders hold: every set's share of that side
    /// that is not sitting in the pool.
    pub fn traders_hold(&self, side: Outcome) -> Option<u64> {
        self.sets.checked_sub(self.reserve(side))
    }
}

/// The rake held in the market until settlement (paid) or a void (zeroed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct HeldRake {
    pub sigma: u64,
    pub author: u64,
    pub creator: u64,
}

/// Rates copied onto each market at creation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rates {
    pub rake_bps: u16,
    pub author_bps: u16,
    pub creator_bps: u16,
    /// One key is both author and creator: it takes both legs (2%).
    pub author_is_creator: bool,
}

impl Rates {
    /// D3, 2026-12-11: 5% in total — Sigma 3%, author 1%, market creator 1%.
    pub const THESIS: Rates = Rates { rake_bps: 500, author_bps: 100, creator_bps: 100, author_is_creator: false };
}

/// One buy's or one piece's rake, and the net that goes into the pool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rake {
    pub total: u64,
    pub sigma: u64,
    pub author: u64,
    pub creator: u64,
    pub net: u64,
}

/// A filled NO buy or YES piece: the pool and the held rake after it, the
/// shares it bought and its rake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Buy {
    pub pool: Pool,
    pub held: HeldRake,
    pub side: Outcome,
    pub out: u64,
    pub rake: Rake,
}

/// What settlement pays, by role. The program maps roles to keys.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payouts {
    /// The pool's owner (the author in the toast flow): the winning reserve.
    pub pool_owner: u64,
    /// All winning shares held by traders, one unit each.
    pub traders: u64,
    pub sigma: u64,
    pub author: u64,
    pub creator: u64,
}

impl Payouts {
    pub fn total(&self) -> Option<u64> {
        self.pool_owner
            .checked_add(self.traders)?
            .checked_add(self.sigma)?
            .checked_add(self.author)?
            .checked_add(self.creator)
    }
}

/// ceil(a ÷ b), as (a + b − 1) ÷ b.
pub fn ceil_div(a: u128, b: u128) -> Option<u128> {
    if b == 0 {
        return None;
    }
    a.checked_add(b - 1).map(|x| x / b)
}

fn to_u64(v: u128) -> Result<u64, AmmError> {
    u64::try_from(v).map_err(|_| AmmError::Overflow)
}

/// Open a market: the seed puts S YES and S NO in the pool, at exactly 50/50.
pub fn create(seed: u64, min_seed: u64, max_seed: u64) -> Result<Pool, AmmError> {
    if seed == 0 || seed < min_seed || seed > max_seed {
        return Err(AmmError::SeedOutOfRange);
    }
    Ok(Pool { seed, y: seed, n: seed, sets: seed })
}

fn rate_parts(r: Rates) -> Result<(u128, u128, u128), AmmError> {
    let (rb, ab, cb) = (r.rake_bps as u128, r.author_bps as u128, r.creator_bps as u128);
    if rb > BPS || ab + cb > rb {
        return Err(AmmError::BadRates);
    }
    Ok((rb, ab, cb))
}

/// Rk(P) = ceil(P × rake ÷ 10,000): the rake one buy of P pays.
fn rake_of(gross: u128, rb: u128) -> Result<u128, AmmError> {
    ceil_div(gross.checked_mul(rb).ok_or(AmmError::Overflow)?, BPS).ok_or(AmmError::Overflow)
}

/// The rake on a piece of `gross` from an order that has already filled
/// `filled`: R = Rk(filled + gross) − Rk(filled), and the net N = gross − R.
/// An order's pieces together pay exactly Rk(its filled total), the rake one
/// buy of that size pays. With `filled` = 0 it is one buy's rake. The author
/// and creator legs round down as a ratio of R; Sigma takes the dust.
pub fn piece_rake(filled: u64, gross: u64, r: Rates) -> Result<Rake, AmmError> {
    if gross == 0 {
        return Err(AmmError::ZeroAmount);
    }
    let (rb, ab, cb) = rate_parts(r)?;
    let total = rake_of(filled as u128 + gross as u128, rb)? - rake_of(filled as u128, rb)?;
    let (author, creator) = if rb == 0 {
        (0, 0)
    } else if r.author_is_creator {
        (total * (ab + cb) / rb, 0)
    } else {
        (total * ab / rb, total * cb / rb)
    };
    Ok(Rake {
        total: to_u64(total)?,
        sigma: to_u64(total - author - creator)?,
        author: to_u64(author)?,
        creator: to_u64(creator)?,
        net: to_u64(gross as u128 - total)?,
    })
}

/// The rake on one buy of gross G: R = ceil(G × rake ÷ 10,000), N = G − R.
pub fn rake(gross: u64, r: Rates) -> Result<Rake, AmmError> {
    piece_rake(0, gross, r)
}

impl HeldRake {
    pub fn total(&self) -> Option<u64> {
        self.sigma.checked_add(self.author)?.checked_add(self.creator)
    }

    pub fn with_rake(&self, rk: &Rake) -> Option<HeldRake> {
        Some(HeldRake {
            sigma: self.sigma.checked_add(rk.sigma)?,
            author: self.author.checked_add(rk.author)?,
            creator: self.creator.checked_add(rk.creator)?,
        })
    }
}

/// What the vault holds for the pool: every $1 set plus the held rake. Resting
/// YES dollars sit beside it, counted by the program's queue.
pub fn vault(pool: &Pool, held: &HeldRake) -> Option<u64> {
    pool.sets.checked_add(held.total()?)
}

/// Per position: the shares of each side held, and `paid`, the gross USDC put
/// in — what a void refunds, rake included.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Position {
    pub yes_shares: u64,
    pub no_shares: u64,
    pub paid: u64,
}

impl Position {
    pub fn after_buy(&self, side: Outcome, out: u64, gross: u64) -> Option<Position> {
        let mut p = *self;
        match side {
            Outcome::Yes => p.yes_shares = p.yes_shares.checked_add(out)?,
            Outcome::No => p.no_shares = p.no_shares.checked_add(out)?,
        }
        p.paid = p.paid.checked_add(gross)?;
        Some(p)
    }

    /// What settlement pays this position: one unit per winning share.
    pub fn payout(&self, w: Outcome) -> u64 {
        match w {
            Outcome::Yes => self.yes_shares,
            Outcome::No => self.no_shares,
        }
    }
}

/// The constant-product step both sides share (the Gnosis FPMM's calcBuyAmount
/// for two outcomes). `net` mints that many complete sets; the side not bought
/// takes its `net` (o' = o + net), and the bought side keeps the product:
/// b' = ceil(b × o ÷ o'), out = b + net − b'. The pool keeps the rounding, so
/// y × n never falls. Returns (y', n', shares out).
pub fn curve(pool: &Pool, side: Outcome, net: u64) -> Result<(u64, u64, u64), AmmError> {
    if net == 0 {
        return Err(AmmError::ZeroAmount);
    }
    let net = net as u128;
    let (b, o) = (pool.reserve(side) as u128, pool.reserve(side.other()) as u128);
    let o2 = o.checked_add(net).ok_or(AmmError::Overflow)?;
    let b2 = ceil_div(b.checked_mul(o).ok_or(AmmError::Overflow)?, o2).ok_or(AmmError::Overflow)?;
    let out = b.checked_add(net).ok_or(AmmError::Overflow)?.checked_sub(b2).ok_or(AmmError::Overflow)?;
    let (y2, n2) = match side {
        Outcome::Yes => (b2, o2),
        Outcome::No => (o2, b2),
    };
    Ok((to_u64(y2)?, to_u64(n2)?, to_u64(out)?))
}

fn filled(pool: Pool, held: HeldRake, side: Outcome, rk: Rake, (y, n, out): (u64, u64, u64)) -> Result<Buy, AmmError> {
    Ok(Buy {
        pool: Pool { seed: pool.seed, y, n, sets: pool.sets.checked_add(rk.net).ok_or(AmmError::Overflow)? },
        held: held.with_rake(&rk).ok_or(AmmError::Overflow)?,
        side,
        out,
        rake: rk,
    })
}

/// Buy NO with gross G: y' = y + N, n' = ceil(y × n ÷ y'), out = n + N − n'.
/// It fills at once, with a slippage floor, and may not take NO past 95¢. Every
/// NO buy adds to the pool owner's long. The program checks the rest of the
/// spec's list (now < closes_at, now <= expiry, G >= min_trade, the buyer is not
/// the pool's owner), then processes the YES queue.
pub fn buy_no(pool: Pool, held: HeldRake, gross: u64, r: Rates, min_out: u64) -> Result<Buy, AmmError> {
    let rk = rake(gross, r)?;
    let step = curve(&pool, Outcome::No, rk.net)?;
    let (y2, n2, out) = step;
    if out < min_out {
        return Err(AmmError::SlippageExceeded);
    }
    if y2 as u128 > PRICE_CAP_RATIO * n2 as u128 {
        return Err(AmmError::PriceCapExceeded);
    }
    filled(pool, held, Outcome::No, rk, step)
}

/// The YES room: the most net a YES piece may add and leave the pool's owner
/// long or flat. k = y × n; r = isqrt(k), rounded down; m = r + 1 exactly when
/// k − r² > r, which makes m the largest value with ceil(k ÷ m) ≥ m; the room is
/// m − n when m > n, else 0. Zero at 50/50: room comes from NO buys alone.
pub fn yes_room(pool: &Pool) -> u64 {
    let k = pool.y as u128 * pool.n as u128;
    let r = k.isqrt();
    let m = if k - r * r > r { r + 1 } else { r };
    let n = pool.n as u128;
    // m ≤ isqrt(y × n) + 1 ≤ max(y, n), so m − n fits a u64.
    if m > n {
        (m - n) as u64
    } else {
        0
    }
}

/// The most gross a piece may take from an order that has already filled
/// `filled`, given `n_room` net of room: the largest total P with
/// F(P) ≤ F(filled) + n_room, less `filled`, where F(P) = P − Rk(P). As the
/// spec writes it for a 500 bps rake:
/// floor((10,000 × (F(p) + N_room) + 9,999) ÷ 9,500) − p. Saturates at u64::MAX.
pub fn gross_room(filled: u64, n_room: u64, r: Rates) -> Result<u64, AmmError> {
    let (rb, _, _) = rate_parts(r)?;
    if rb >= BPS {
        return Err(AmmError::BadRates);
    }
    let p = filled as u128;
    let f_p = p - rake_of(p, rb)?;
    let top = (BPS * (f_p + n_room as u128) + BPS - 1) / (BPS - rb);
    Ok(u64::try_from(top - p).unwrap_or(u64::MAX))
}

/// A YES piece of `gross` from an order that has already filled `filled`: the
/// rake on the cumulative fill, then the same curve as NO:
/// n' = n + N, y' = ceil(y × n ÷ n'), out = y + N − y'. Refused when it would
/// leave the pool's owner short (y' < n'); a piece of at most
/// `gross_room(filled, yes_room(pool))` never is. No slippage floor: every piece
/// fills at 50¢ or less on the pool. The queue (at most `fill_cap` pieces per
/// instruction, first come first served, pieces of at least min_trade) is the
/// program's.
pub fn yes_piece(pool: Pool, held: HeldRake, filled_before: u64, gross: u64, r: Rates) -> Result<Buy, AmmError> {
    let rk = piece_rake(filled_before, gross, r)?;
    let step = curve(&pool, Outcome::Yes, rk.net)?;
    if step.0 < step.1 {
        return Err(AmmError::OwnerWouldBeShort);
    }
    filled(pool, held, Outcome::Yes, rk, step)
}

/// Settle with winner W: each winning share pays one unit, the pool's owner
/// gets the pool's W reserve, the legs are paid. Payouts equal the pool's part
/// of the vault.
pub fn settle(pool: &Pool, held: &HeldRake, w: Outcome) -> Result<Payouts, AmmError> {
    let p = Payouts {
        pool_owner: pool.reserve(w),
        traders: pool.traders_hold(w).ok_or(AmmError::AccountingMismatch)?,
        sigma: held.sigma,
        author: held.author,
        creator: held.creator,
    };
    if p.total() != vault(pool, held) {
        return Err(AmmError::AccountingMismatch);
    }
    Ok(p)
}

/// An admin void: each position gets back what it paid (gross, rake included),
/// the pool's owner gets the seed, the legs go to zero. Refunds equal the pool's
/// part of the vault.
pub fn void_refunds(pool: &Pool, held: &HeldRake, traders_paid: u64) -> Result<(u64, u64), AmmError> {
    let refunds = traders_paid.checked_add(pool.seed).ok_or(AmmError::Overflow)?;
    if Some(refunds) != vault(pool, held) {
        return Err(AmmError::AccountingMismatch);
    }
    Ok((pool.seed, traders_paid))
}

/// Cancel before the first fill (sets = S): the creator, who put up the seed,
/// gets it back, and no oracle is read.
pub fn cancel_refund(pool: &Pool, held: &HeldRake) -> Result<u64, AmmError> {
    if pool.sets != pool.seed || pool.y != pool.seed || pool.n != pool.seed || held.total() != Some(0) {
        return Err(AmmError::AlreadyTraded);
    }
    Ok(pool.seed)
}

/// P(YES) = n ÷ (y + n), in basis points, rounded half up. Display only.
pub fn price_yes_bps(pool: &Pool) -> u64 {
    round_bps(pool.n as u128, pool.y as u128 + pool.n as u128)
}

/// P(NO) = y ÷ (y + n), in basis points, rounded half up. Display only.
pub fn price_no_bps(pool: &Pool) -> u64 {
    round_bps(pool.y as u128, pool.y as u128 + pool.n as u128)
}

fn round_bps(num: u128, den: u128) -> u64 {
    if den == 0 {
        return 0;
    }
    ((2 * num * BPS + den) / (2 * den)) as u64
}

/// closes_at = resolves_at − clamp(window ÷ 10, 60 s, 1 h).
pub fn closes_at(created_at: i64, resolves_at: i64) -> Option<i64> {
    let window = resolves_at.checked_sub(created_at)?;
    if window <= 0 {
        return None;
    }
    resolves_at.checked_sub((window / 10).clamp(CLOSE_LEAD_MIN_SECS, CLOSE_LEAD_MAX_SECS))
}

/// Test-only helpers shared by the unit tests here and the vectors file
/// (`amm_vectors`): a deterministic generator, and a stand-in for the program's
/// YES queue.
#[cfg(test)]
pub(crate) mod testkit {
    use super::*;

    /// $1: the spec's minimum piece.
    pub const MIN_PIECE: u64 = 1_000_000;

    /// splitmix64: a small deterministic generator, so the property tests and the
    /// vectors need no crates and always produce the same numbers.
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
    }

    /// One YES order in the stand-in queue.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct Order {
        pub left: u64,
        pub filled: u64,
        pub yes: u64,
    }

    /// One filled piece: its order, what that order had filled before, its gross, the fill.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct Piece {
        pub order: usize,
        pub filled_before: u64,
        pub gross: u64,
        pub buy: Buy,
    }

    /// A test-only stand-in for the program's queue, enough to drive the spec's
    /// "process the queue" over this module's functions: oldest order first,
    /// pieces of at least $1, at most `cap` pieces per call. Orders are never
    /// removed, only passed; `resting` counts every dollar not yet filled.
    #[derive(Default)]
    pub struct Book {
        pub orders: Vec<Order>,
        pub head: usize,
        pub resting: u64,
    }
    impl Book {
        pub fn place(&mut self, gross: u64) -> usize {
            self.orders.push(Order { left: gross, filled: 0, yes: 0 });
            self.resting += gross;
            self.orders.len() - 1
        }
        pub fn process(&mut self, p: &mut Pool, h: &mut HeldRake, rates: Rates, cap: usize) -> Vec<Piece> {
            let mut pieces = Vec::new();
            while self.head < self.orders.len() && pieces.len() < cap {
                let room = yes_room(p);
                if room == 0 {
                    break;
                }
                let o = self.orders[self.head];
                let g = o.left.min(gross_room(o.filled, room, rates).unwrap());
                if g < MIN_PIECE {
                    break; // a room under $1 waits for the next NO buy
                }
                let b = yes_piece(*p, *h, o.filled, g, rates).unwrap();
                *p = b.pool;
                *h = b.held;
                self.resting -= g;
                pieces.push(Piece { order: self.head, filled_before: o.filled, gross: g, buy: b });
                let o = &mut self.orders[self.head];
                o.left -= g;
                o.filled += g;
                o.yes += b.out;
                if o.left < MIN_PIECE {
                    self.head += 1; // filled, or a remainder under $1 that waits to be paid back
                }
            }
            pieces
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USD: u64 = 1_000_000;
    const SEED: u64 = 1_000 * USD;
    const MIN_SEED: u64 = 100 * USD;
    const MAX_SEED: u64 = 10_000 * USD;
    const SELF: Rates = Rates { author_is_creator: true, ..Rates::THESIS };
    const YES: Outcome = Outcome::Yes;
    const NO: Outcome = Outcome::No;

    fn open() -> (Pool, HeldRake) {
        (create(SEED, MIN_SEED, MAX_SEED).unwrap(), HeldRake::default())
    }

    use super::testkit::*;

    #[test]
    fn create_opens_at_fifty_fifty() {
        let (p, _) = open();
        assert_eq!((p.y, p.n, p.sets), (SEED, SEED, SEED));
        assert_eq!((price_yes_bps(&p), price_no_bps(&p)), (5_000, 5_000));
        assert_eq!(yes_room(&p), 0, "at 50/50 any YES fill would leave the owner short");
        assert_eq!(create(99 * USD, MIN_SEED, MAX_SEED), Err(AmmError::SeedOutOfRange));
        assert_eq!(create(10_001 * USD, MIN_SEED, MAX_SEED), Err(AmmError::SeedOutOfRange));
    }

    #[test]
    fn rake_checks_from_the_spec() {
        // G = $100: R 5,000,000; legs 3,000,000 / 1,000,000 / 1,000,000; N 95,000,000.
        assert_eq!(rake(100 * USD, Rates::THESIS).unwrap(), Rake { total: 5_000_000, sigma: 3_000_000, author: 1_000_000, creator: 1_000_000, net: 95_000_000 });
        // The author creates: 3 / 2.
        assert_eq!(rake(100 * USD, SELF).unwrap(), Rake { total: 5_000_000, sigma: 3_000_000, author: 2_000_000, creator: 0, net: 95_000_000 });
        // G = $1: 3¢ / 1¢ / 1¢ exactly.
        assert_eq!(rake(USD, Rates::THESIS).unwrap(), Rake { total: 50_000, sigma: 30_000, author: 10_000, creator: 10_000, net: 950_000 });
        // G = 1,000,001: R = ceil(50,000.05) = 50,001; Sigma takes the dust.
        assert_eq!(rake(1_000_001, Rates::THESIS).unwrap(), Rake { total: 50_001, sigma: 30_001, author: 10_000, creator: 10_000, net: 950_000 });
        assert_eq!(rake(0, Rates::THESIS), Err(AmmError::ZeroAmount));
        assert_eq!(rake(USD, Rates { rake_bps: 100, author_bps: 100, creator_bps: 100, author_is_creator: false }), Err(AmmError::BadRates));
    }

    #[test]
    fn an_orders_pieces_pay_one_buys_rake() {
        // T1's two pieces: 91,324,201 then 108,675,799 pay 4,566,211 + 5,433,789 = $10.
        let a = piece_rake(0, 91_324_201, SELF).unwrap();
        let b = piece_rake(91_324_201, 108_675_799, SELF).unwrap();
        assert_eq!((a.total, a.sigma, a.author, a.creator, a.net), (4_566_211, 2_739_727, 1_826_484, 0, 86_757_990));
        assert_eq!((b.total, b.sigma, b.author, b.creator, b.net), (5_433_789, 3_260_274, 2_173_515, 0, 103_242_010));
        assert_eq!(a.total + b.total, rake(200 * USD, SELF).unwrap().total);
        // Raked each on its own, the same two pieces would charge one unit more.
        assert_eq!(rake(91_324_201, SELF).unwrap().total + rake(108_675_799, SELF).unwrap().total, 10_000_001);
        // Any split of any order pays exactly Rk(its total), in both rake cases.
        let mut g = Mix(7);
        for _ in 0..2_000 {
            let total = 1 + g.below(5_000 * USD);
            for rates in [Rates::THESIS, SELF] {
                let (mut done, mut paid, mut net) = (0u64, 0u64, 0u64);
                while done < total {
                    let piece = 1 + g.below(total - done);
                    let rk = piece_rake(done, piece, rates).unwrap();
                    assert_eq!(rk.sigma + rk.author + rk.creator, rk.total);
                    paid += rk.total;
                    net += rk.net;
                    done += piece;
                }
                let whole = rake(total, rates).unwrap();
                assert_eq!((paid, net), (whole.total, whole.net));
            }
        }
    }

    #[test]
    fn room_checks_from_the_spec() {
        // After T2's NO buy: k − r² = 950,000,000 is not more than r, so m = r.
        let t2 = Pool { seed: SEED, y: 1_095_000_000, n: 913_242_010, sets: 1_095_000_000 };
        assert_eq!(yes_room(&t2), 86_757_990);
        assert_eq!(gross_room(0, 86_757_990, SELF), Ok(91_324_201));
        // After T4's NO buy: k − r² = 1,127,966,102 > r, so m = r + 1.
        let t4 = Pool { seed: SEED, y: 1_475_000_001, n: 677_966_102, sets: 1_475_000_001 };
        assert_eq!(yes_room(&t4), 322_033_899);
        // Back at (or a unit off) 50/50 the room is 0, k = r² or k − r² = r alike.
        for (y, n) in [(SEED, SEED), (SEED + 1, SEED), (SEED + 1, SEED + 1)] {
            assert_eq!(yes_room(&Pool { seed: SEED, y, n, sets: y }), 0, "({y}, {n})");
        }
    }

    /// Net N keeps the owner long or flat when ceil(y × n ÷ (n + N)) ≥ n + N.
    fn long_or_flat(y: u64, n: u64, net: u128) -> bool {
        let n2 = n as u128 + net;
        ceil_div(y as u128 * n as u128, n2).unwrap() >= n2
    }

    #[test]
    fn the_room_is_exact() {
        // Against a brute-force search on every small pool.
        for y in 1..=200u64 {
            for n in 1..=200u64 {
                let room = yes_room(&Pool { seed: 1, y, n, sets: y.max(n) });
                let mut best = 0u128;
                while long_or_flat(y, n, best + 1) {
                    best += 1;
                }
                assert_eq!(room as u128, best, "({y}, {n})");
            }
        }
        // Up to the u64 maximum: the room passes and one more unit fails.
        let mut g = Mix(42);
        let mut vectors: Vec<(u64, u64)> = vec![(u64::MAX, u64::MAX), (u64::MAX, 1), (u64::MAX, u64::MAX - 1), (u64::MAX - 1, 2)];
        for _ in 0..3_000 {
            let (a, b) = (g.next().max(1), g.next().max(1));
            vectors.push((a.max(b), a.min(b)));
            let n = (g.next() >> g.below(48)).max(1);
            vectors.push((n.saturating_add(g.below(n / 3 + 1)), n)); // near 50/50, at every scale
        }
        for (y, n) in vectors {
            let room = yes_room(&Pool { seed: 1, y, n, sets: y });
            if room > 0 {
                assert!(long_or_flat(y, n, room as u128), "({y}, {n}): the room {room} must pass");
            }
            assert!(!long_or_flat(y, n, room as u128 + 1), "({y}, {n}): one past the room must fail");
        }
    }

    #[test]
    fn the_gross_room_is_exact() {
        // A piece of the gross room nets at most the room; one unit more nets past it.
        let mut g = Mix(9);
        for _ in 0..5_000 {
            let done = g.below(10_000 * USD);
            let room = g.below(5_000 * USD);
            for rates in [Rates::THESIS, SELF] {
                let gr = gross_room(done, room, rates).unwrap();
                if gr > 0 {
                    assert!(piece_rake(done, gr, rates).unwrap().net <= room);
                }
                assert!(piece_rake(done, gr + 1, rates).unwrap().net > room);
            }
        }
        assert_eq!(gross_room(0, 0, Rates { rake_bps: 10_000, author_bps: 0, creator_bps: 0, author_is_creator: false }), Err(AmmError::BadRates));
    }

    #[test]
    fn amendment_worked_example_to_the_unit() {
        // The toast case: the author creates (Sigma 3%, author 2%).
        let (mut p, mut h) = open();
        let mut book = Book::default();
        // 1. T1 YES $200: at 50/50 the room is 0, so all of it rests.
        let t1 = book.place(200 * USD);
        assert!(book.process(&mut p, &mut h, SELF, 8).is_empty());
        assert_eq!(vault(&p, &h).unwrap() + book.resting, 1_200 * USD);
        // 2. T2 NO $100 opens 86,757,990 of room; T1's first piece takes all of it.
        let t2 = buy_no(p, h, 100 * USD, SELF, 0).unwrap();
        assert_eq!(t2.rake, Rake { total: 5_000_000, sigma: 3_000_000, author: 2_000_000, creator: 0, net: 95_000_000 });
        (p, h) = (t2.pool, t2.held);
        assert_eq!((p.y, p.n, t2.out, yes_room(&p)), (1_095_000_000, 913_242_010, 181_757_990, 86_757_990));
        let s2 = book.process(&mut p, &mut h, SELF, 8);
        assert_eq!(s2.len(), 1);
        let a = s2[0];
        assert_eq!((a.order, a.filled_before, a.gross), (t1, 0, 91_324_201));
        assert_eq!((a.buy.rake.total, a.buy.rake.sigma, a.buy.rake.author, a.buy.rake.net, a.buy.out), (4_566_211, 2_739_727, 1_826_484, 86_757_990, 181_757_989));
        assert_eq!((p.y, p.n, book.orders[t1].left), (1_000_000_001, 1_000_000_000, 108_675_799));
        assert_eq!(vault(&p, &h).unwrap() + book.resting, 1_300 * USD);
        // 3. T3 YES $300: k − r² = r, so the room is 0 and it rests behind T1.
        let t3 = book.place(300 * USD);
        assert!(book.process(&mut p, &mut h, SELF, 8).is_empty());
        // 4. T4 NO $500 opens 322,033,899: T1's second piece fills T1, then T3's first piece.
        let t4 = buy_no(p, h, 500 * USD, SELF, 0).unwrap();
        (p, h) = (t4.pool, t4.held);
        assert_eq!((p.y, p.n, t4.out, yes_room(&p)), (1_475_000_001, 677_966_102, 797_033_898, 322_033_899));
        let s4 = book.process(&mut p, &mut h, SELF, 8);
        assert_eq!(s4.len(), 2);
        let (b, c) = (s4[0], s4[1]);
        assert_eq!((b.order, b.filled_before, b.gross), (t1, 91_324_201, 108_675_799));
        assert_eq!((c.order, c.filled_before, c.gross), (t3, 0, 230_307_252));
        assert_eq!((b.buy.rake.total, b.buy.rake.sigma, b.buy.rake.author, b.buy.rake.net, b.buy.out), (5_433_789, 3_260_274, 2_173_515, 103_242_010, 298_173_376));
        assert_eq!((b.buy.pool.y, b.buy.pool.n), (1_280_068_635, 781_208_112));
        assert_eq!((c.buy.rake.total, c.buy.rake.sigma, c.buy.rake.author, c.buy.rake.net, c.buy.out), (11_515_363, 6_909_218, 4_606_145, 218_791_889, 498_860_523));
        assert_eq!((p.y, p.n), (1_000_000_001, 1_000_000_001));
        assert_eq!((book.orders[t1].left, book.orders[t1].yes, book.orders[t3].left, book.orders[t3].yes), (0, 479_931_365, 69_692_748, 498_860_523));
        assert_eq!(vault(&p, &h).unwrap() + book.resting, 2_100 * USD);
        // 5. T5 YES $200: the room is 0, so it rests behind T3.
        let t5 = book.place(200 * USD);
        assert!(book.process(&mut p, &mut h, SELF, 8).is_empty());
        assert_eq!(vault(&p, &h).unwrap() + book.resting, 2_300 * USD);
        // The close: T3's 69,692,748 and T5's 200,000,000 come back.
        assert_eq!((book.resting, book.orders[t5].left), (69_692_748 + 200 * USD, 200 * USD));
        assert_eq!(p.sets, 1_978_791_889);
        assert_eq!(h, HeldRake { sigma: 30_909_219, author: 20_606_144, creator: 0 });
        assert_eq!(vault(&p, &h), Some(2_030_307_252));
        // The rake is exactly Rk of each buy and each order: T2 5, T4 25, T1 10, T3 11.515363.
        assert_eq!(h.total(), Some(5 * USD + 25 * USD + 10 * USD + 11_515_363));
        // Traders hold 978,791,888 of each side, so the owner ends flat.
        assert_eq!((p.traders_hold(YES), p.traders_hold(NO)), (Some(978_791_888), Some(978_791_888)));
        // Settlement pays the vault to the unit either way.
        let yes = settle(&p, &h, YES).unwrap();
        let no = settle(&p, &h, NO).unwrap();
        assert_eq!((yes.pool_owner, yes.traders, yes.total()), (1_000_000_001, 479_931_365 + 498_860_523, Some(2_030_307_252)));
        assert_eq!((no.pool_owner, no.traders, no.total()), (1_000_000_001, 181_757_990 + 797_033_898, Some(2_030_307_252)));
        // The author: the pool's 1,000,000,001 plus the 2% legs, +20,606,145 on a 1,000,000,000 seed, either way.
        assert_eq!(yes.pool_owner + yes.author - SEED, 20_606_145);
        assert_eq!(no.pool_owner + no.author - SEED, 20_606_145);
    }

    #[test]
    fn yes_fills_only_into_the_room_and_never_shorts_the_owner() {
        let (p0, h0) = open();
        // At the open: $200 of YES (net $190) would get 349,663,865 YES and leave the
        // owner $840.336135 if YES against $1,190 if NO. Refused; even $1 is.
        assert_eq!(curve(&p0, YES, 190_000_000), Ok((840_336_135, 1_190_000_000, 349_663_865)));
        assert_eq!(yes_piece(p0, h0, 0, 200 * USD, SELF), Err(AmmError::OwnerWouldBeShort));
        assert_eq!(yes_piece(p0, h0, 0, USD, SELF), Err(AmmError::OwnerWouldBeShort));
        // After a $100 NO buy, $100 of YES would take YES to 50.41¢ and leave the owner
        // short 16,416,643. Refused.
        let n1 = buy_no(p0, h0, 100 * USD, Rates::THESIS, 0).unwrap();
        let (y2, n2, _) = curve(&n1.pool, YES, 95_000_000).unwrap();
        assert_eq!((n2 - y2, round_bps(n2 as u128, y2 as u128 + n2 as u128)), (16_416_643, 5_041));
        assert_eq!(yes_piece(n1.pool, n1.held, 0, 100 * USD, Rates::THESIS), Err(AmmError::OwnerWouldBeShort));
        // The room, $91.324201 gross, fits and leaves the owner one unit long; one more unit does not.
        let g = gross_room(0, yes_room(&n1.pool), Rates::THESIS).unwrap();
        assert_eq!(g, 91_324_201);
        let fit = yes_piece(n1.pool, n1.held, 0, g, Rates::THESIS).unwrap();
        assert_eq!((fit.pool.y - fit.pool.n, price_yes_bps(&fit.pool)), (1, 5_000));
        assert_eq!(yes_piece(n1.pool, n1.held, 0, g + 1, Rates::THESIS), Err(AmmError::OwnerWouldBeShort));
        // The decision-5 check: inside the room, $50 of YES after the $100 NO buy.
        let b3 = yes_piece(n1.pool, n1.held, 0, 50 * USD, Rates::THESIS).unwrap();
        assert_eq!((b3.rake.net, b3.pool.n, b3.pool.y, b3.out), (47_500_000, 960_742_010, 1_040_862_158, 101_637_842));
        assert_eq!(price_yes_bps(&b3.pool), 4_800);
    }

    #[test]
    fn one_curve_for_both_sides() {
        // From the open, the curve's YES step is the mirror image of its NO step.
        let (p0, _) = open();
        let (yy, yn, yout) = curve(&p0, YES, 95_000_000).unwrap();
        let (ny, nn, nout) = curve(&p0, NO, 95_000_000).unwrap();
        assert_eq!((yy, yn, yout), (nn, ny, nout));
        assert_eq!(nout, 181_757_990);
        // On any pool: stepping a side of (y, n) is stepping the other side of (n, y).
        let mut g = Mix(3);
        for _ in 0..2_000 {
            let (y, n) = (1 + g.below(1u64 << 40), 1 + g.below(1u64 << 40));
            let net = 1 + g.below(1u64 << 36);
            let a = curve(&Pool { seed: 1, y, n, sets: y.max(n) }, YES, net).unwrap();
            let b = curve(&Pool { seed: 1, y: n, n: y, sets: y.max(n) }, NO, net).unwrap();
            assert_eq!((a.0, a.1, a.2), (b.1, b.0, b.2));
        }
    }

    #[test]
    fn worked_example_to_the_unit() {
        // The spec's NO-only example: B1 buys NO for $100, then B2 for $500 (3/1/1).
        let (p0, h0) = open();
        let b1 = buy_no(p0, h0, 100 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!((b1.pool.y, b1.pool.n, b1.pool.sets, b1.out), (1_095_000_000, 913_242_010, 1_095_000_000, 181_757_990));
        assert_eq!(round_bps(100 * USD as u128, b1.out as u128), 5_502); // 55.02¢ a share on average
        assert_eq!((price_yes_bps(&b1.pool), price_no_bps(&b1.pool)), (4_547, 5_453));
        let b2 = buy_no(b1.pool, b1.held, 500 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!(b2.rake, Rake { total: 25_000_000, sigma: 15_000_000, author: 5_000_000, creator: 5_000_000, net: 475_000_000 });
        assert_eq!((b2.pool.y, b2.pool.n, b2.pool.sets, b2.out), (1_570_000_000, 636_942_676, 1_570_000_000, 751_299_334));
        assert_eq!(round_bps(500 * USD as u128, b2.out as u128), 6_655); // 66.55¢
        assert_eq!((price_yes_bps(&b2.pool), price_no_bps(&b2.pool)), (2_886, 7_114));
        assert_eq!((b2.pool.traders_hold(NO), b2.pool.traders_hold(YES)), (Some(b1.out + b2.out), Some(0)));
        assert_eq!(b2.held, HeldRake { sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        let yes = settle(&b2.pool, &b2.held, YES).unwrap();
        let no = settle(&b2.pool, &b2.held, NO).unwrap();
        assert_eq!(yes, Payouts { pool_owner: 1_570_000_000, traders: 0, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        assert_eq!(no, Payouts { pool_owner: 636_942_676, traders: 933_057_324, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        assert_eq!((yes.total(), no.total()), (Some(1_600_000_000), Some(1_600_000_000)));
        // An admin void: B1 $100 + B2 $500 + the seed $1,000 = the whole vault.
        assert_eq!(void_refunds(&b2.pool, &b2.held, 600 * USD), Ok((SEED, 600 * USD)));
        assert_eq!(void_refunds(&b2.pool, &b2.held, 599 * USD), Err(AmmError::AccountingMismatch));
    }

    #[test]
    fn worked_example_tables_net_to_zero() {
        // Case 1: the author creates. Case 2 (3/1/1): creator C owns the pool, author A a leg.
        let (p0, h0) = open();
        let cases = [(SELF, 582_000_000i128, -351_057_324i128, 0i128), (Rates::THESIS, 576_000_000, -357_057_324, 6_000_000)];
        for (rates, owner_if_yes, owner_if_no, author_leg_only) in cases {
            let b1 = buy_no(p0, h0, 100 * USD, rates, 0).unwrap();
            let b2 = buy_no(b1.pool, b1.held, 500 * USD, rates, 0).unwrap();
            let pos1 = Position::default().after_buy(NO, b1.out, 100 * USD).unwrap();
            let pos2 = Position::default().after_buy(NO, b2.out, 500 * USD).unwrap();
            for (w, owner_net, b1_net, b2_net) in [(YES, owner_if_yes, -100_000_000i128, -500_000_000i128), (NO, owner_if_no, 81_757_990, 251_299_334)] {
                let pay = settle(&b2.pool, &b2.held, w).unwrap();
                assert_eq!(pos1.payout(w) + pos2.payout(w), pay.traders);
                let author_leg_to_owner = if rates.author_is_creator { pay.author } else { 0 };
                let owner = (pay.pool_owner + pay.creator + author_leg_to_owner) as i128 - SEED as i128;
                let author = if rates.author_is_creator { 0 } else { pay.author as i128 };
                let b1n = pos1.payout(w) as i128 - pos1.paid as i128;
                let b2n = pos2.payout(w) as i128 - pos2.paid as i128;
                let sigma = pay.sigma as i128;
                assert_eq!((owner, author, b1n, b2n, sigma), (owner_net, author_leg_only, b1_net, b2_net, 18_000_000));
                assert_eq!(owner + author + b1n + b2n + sigma, 0, "every Net column sums to zero");
            }
        }
    }

    #[test]
    fn no_slippage_and_the_95_cent_cap() {
        let (p0, h0) = open();
        assert_eq!(buy_no(p0, h0, 100 * USD, Rates::THESIS, 181_757_991), Err(AmmError::SlippageExceeded));
        assert!(buy_no(p0, h0, 100 * USD, Rates::THESIS, 181_757_990).is_ok());
        assert_eq!(buy_no(p0, h0, 10_000 * USD, Rates::THESIS, 0), Err(AmmError::PriceCapExceeded));
        // The worst case stops at 95¢: y near S·√19.
        let b = buy_no(p0, h0, 3_535 * USD, Rates::THESIS, 0).unwrap();
        assert!(b.pool.y as u128 <= PRICE_CAP_RATIO * b.pool.n as u128);
        assert_eq!(buy_no(b.pool, b.held, 2 * USD, Rates::THESIS, 0), Err(AmmError::PriceCapExceeded));
        // A YES piece never reaches the cap: at the most room, YES is at most 50¢.
        let room = yes_room(&b.pool);
        let y = yes_piece(b.pool, b.held, 0, gross_room(0, room, Rates::THESIS).unwrap(), Rates::THESIS).unwrap();
        assert!(price_yes_bps(&y.pool) <= 5_000 && y.pool.y >= y.pool.n);
    }

    #[test]
    fn properties_over_random_sequences() {
        let mut g = Mix(2026);
        let (mut pieces, mut refused_by_cap) = (0usize, 0usize);
        for case in 0..300 {
            let seed = MIN_SEED + g.below(MAX_SEED - MIN_SEED + 1);
            let rates = if case % 2 == 0 { Rates::THESIS } else { SELF };
            let mut p = create(seed, MIN_SEED, MAX_SEED).unwrap();
            let mut h = HeldRake::default();
            let mut book = Book::default();
            let (mut no_paid, mut no_shares, mut no_rake) = (0u64, 0u64, 0u64);
            let mut k = p.y as u128 * p.n as u128;
            for _ in 0..40 {
                if g.below(2) == 0 {
                    // Mostly modest NO buys; about one in ten large enough to meet the 95¢ cap.
                    let gross = USD + if g.below(10) == 0 { g.below(4 * seed) } else { g.below(seed / 4) };
                    match buy_no(p, h, gross, rates, 0) {
                        Ok(b) => {
                            assert!(b.out >= gross, "a NO buy gets at least its gross in shares (seed ≤ $10,000)");
                            (p, h) = (b.pool, b.held);
                            no_paid += gross;
                            no_shares += b.out;
                            no_rake += b.rake.total;
                        }
                        Err(AmmError::PriceCapExceeded) => refused_by_cap += 1,
                        Err(e) => panic!("{e:?}"),
                    }
                } else {
                    book.place(USD + g.below(seed / 4));
                }
                pieces += book.process(&mut p, &mut h, rates, 8).len();
                let k2 = p.y as u128 * p.n as u128;
                assert!(k2 >= k, "y × n never falls");
                k = k2;
                assert!(p.y >= p.n, "the owner is long or flat");
                assert!(p.y >= seed, "y ≥ S");
                assert!(19 * p.n as u128 * p.n as u128 >= seed as u128 * seed as u128, "19·n² ≥ S²");
                let yes_held: u64 = book.orders.iter().map(|o| o.yes).sum();
                let filled: u64 = book.orders.iter().map(|o| o.filled).sum();
                assert_eq!((p.traders_hold(YES), p.traders_hold(NO)), (Some(yes_held), Some(no_shares)));
                assert!(yes_held <= no_shares, "traders' YES ≤ traders' NO");
                assert_eq!(vault(&p, &h), Some(seed + no_paid + filled), "vault = seed + every gross filled");
                let order_rake: u64 = book.orders.iter().filter(|o| o.filled > 0).map(|o| rake(o.filled, rates).unwrap().total).sum();
                assert_eq!(h.total(), Some(no_rake + order_rake), "each buy pays Rk(G); each order Rk(its filled total)");
            }
            for w in [YES, NO] {
                assert_eq!(settle(&p, &h, w).unwrap().total(), vault(&p, &h), "payouts = vault, to the unit");
            }
            let placed: u64 = book.orders.iter().map(|o| o.filled + o.left).sum();
            assert_eq!(book.resting, placed - book.orders.iter().map(|o| o.filled).sum::<u64>());
        }
        // Not vacuous: the sequences filled YES pieces and hit the NO cap.
        assert!(pieces > 1_000 && refused_by_cap > 0, "{pieces} pieces, {refused_by_cap} cap refusals");
    }

    #[test]
    fn cancel_only_before_the_first_fill() {
        let (p0, h0) = open();
        assert_eq!(cancel_refund(&p0, &h0), Ok(SEED));
        let b = buy_no(p0, h0, USD, Rates::THESIS, 0).unwrap();
        assert_eq!(cancel_refund(&b.pool, &b.held), Err(AmmError::AlreadyTraded));
    }

    #[test]
    fn trading_cutoff() {
        assert_eq!(closes_at(0, 300), Some(240)); // 5 minutes: 60 s early
        assert_eq!(closes_at(0, 3_600), Some(3_240)); // 1 hour: 6 minutes early
        assert_eq!(closes_at(0, 604_800), Some(601_200)); // 7 days: 1 hour early
        assert_eq!(closes_at(100, 100), None);
    }

    #[test]
    fn a_ten_thousand_dollar_seed_needs_u128() {
        // y × n passes u64 once the seed passes $4,294.97; the max seed is $10,000.
        let p = create(MAX_SEED, MIN_SEED, MAX_SEED).unwrap();
        assert!(p.y as u128 * p.n as u128 > u64::MAX as u128);
        let b = buy_no(p, HeldRake::default(), 1_000 * USD, Rates::THESIS, 0).unwrap();
        let room = yes_room(&b.pool);
        let y = yes_piece(b.pool, b.held, 0, gross_room(0, room, Rates::THESIS).unwrap(), Rates::THESIS).unwrap();
        for w in [YES, NO] {
            assert_eq!(settle(&y.pool, &y.held, w).unwrap().total(), vault(&y.pool, &y.held));
        }
    }
}
