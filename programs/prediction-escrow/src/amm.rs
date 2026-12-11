//! The thesis market's author-backed constant-product pool
//! (docs/platform-audit-2026-12-08/THESIS-AMM-SPEC.md, "Formulas").
//!
//! Pure integer math: no accounts, no Anchor, no clock. The program wires it in
//! once the spec's amendment lands and the Market layout is fixed; the EVM stock
//! escrow runs the same formulas, so both agree to the unit.
//!
//! - Money and shares are USDC base units ($1 = 1,000,000). One share unit pays
//!   one USDC unit if its side wins. Products such as y × n use u128.
//! - Every rounding that touches a trader goes against the trader, never the
//!   vault: the rake and the pool's balance after a trade round up. Inside the
//!   rake the author and creator legs round down, so Sigma's leg takes the dust.
//! - v1 (founder, 2026-12-11): anyone may buy YES or NO, with the same
//!   constant-product mechanics on both sides. The seed is the opening
//!   liquidity. Nobody sells (decision 7).
//! - The author-never-short rule stays. How a YES buy is kept from leaving the
//!   seed's owner short is the amendment's call, so nothing here refuses a side;
//!   `owner_is_short` only reports it.
//! - The rake is held in the market, paid at settlement and refunded on a void;
//!   the seed is not raked.

/// Basis-point denominator.
pub const BPS: u128 = 10_000;
/// The side just bought may not pass 95¢: the other side's reserve at most 19 ×
/// the bought side's. Above it a share costs more, with the rake, than the $1 it
/// can pay.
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

/// One buy's rake and the net that goes into the pool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rake {
    pub total: u64,
    pub sigma: u64,
    pub author: u64,
    pub creator: u64,
    pub net: u64,
}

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

/// The rake on a gross buy: R = ceil(G × rake ÷ 10,000); the author and
/// creator legs round down; Sigma takes the dust; N = G − R goes in the pool.
pub fn rake(gross: u64, r: Rates) -> Result<Rake, AmmError> {
    if gross == 0 {
        return Err(AmmError::ZeroAmount);
    }
    let rb = r.rake_bps as u128;
    let ab = r.author_bps as u128;
    let cb = r.creator_bps as u128;
    if rb > BPS || ab + cb > rb {
        return Err(AmmError::BadRates);
    }
    if rb == 0 {
        return Ok(Rake { total: 0, sigma: 0, author: 0, creator: 0, net: gross });
    }
    let total = ceil_div((gross as u128).checked_mul(rb).ok_or(AmmError::Overflow)?, BPS).ok_or(AmmError::Overflow)?;
    let (author, creator) = if r.author_is_creator {
        (total * (ab + cb) / rb, 0)
    } else {
        (total * ab / rb, total * cb / rb)
    };
    let sigma = total - author - creator;
    Ok(Rake {
        total: to_u64(total)?,
        sigma: to_u64(sigma)?,
        author: to_u64(author)?,
        creator: to_u64(creator)?,
        net: to_u64(gross as u128 - total)?,
    })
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

/// What the vault holds: every $1 set plus the held rake.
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

/// Buy `side` with gross G: the Gnosis FPMM's calcBuyAmount for two outcomes,
/// the same on both sides. The net N = G − rake mints N complete sets. The other
/// side's reserve takes its N (o' = o + N), and the bought side keeps the
/// product: b' = ceil(b × o ÷ o'), out = b + N − b'.
/// - NO: y' = y + N, n' = ceil(y × n ÷ y'), out = n + N − n'.
/// - YES: n' = n + N, y' = ceil(y × n ÷ n'), out = y + N − y'.
///
/// The pool keeps the rounding, so y × n never falls, and the side just bought
/// may not pass 95¢. The program checks the rest of the spec's list: now <
/// closes_at, now <= expiry, G >= min_trade, the buyer is not the pool's owner,
/// and whatever never-short guard the amendment settles on.
pub fn buy(pool: Pool, held: HeldRake, side: Outcome, gross: u64, r: Rates, min_out: u64) -> Result<Buy, AmmError> {
    let rk = rake(gross, r)?;
    if rk.net == 0 {
        return Err(AmmError::ZeroAmount);
    }
    let net = rk.net as u128;
    let (b, o) = (pool.reserve(side) as u128, pool.reserve(side.other()) as u128);
    let o2 = o.checked_add(net).ok_or(AmmError::Overflow)?;
    let b2 = ceil_div(b.checked_mul(o).ok_or(AmmError::Overflow)?, o2).ok_or(AmmError::Overflow)?;
    let out = b.checked_add(net).ok_or(AmmError::Overflow)?.checked_sub(b2).ok_or(AmmError::Overflow)?;
    if out < min_out as u128 {
        return Err(AmmError::SlippageExceeded);
    }
    if o2 > PRICE_CAP_RATIO.checked_mul(b2).ok_or(AmmError::Overflow)? {
        return Err(AmmError::PriceCapExceeded);
    }
    let (y2, n2) = match side {
        Outcome::Yes => (b2, o2),
        Outcome::No => (o2, b2),
    };
    Ok(Buy {
        pool: Pool { seed: pool.seed, y: to_u64(y2)?, n: to_u64(n2)?, sets: pool.sets.checked_add(rk.net).ok_or(AmmError::Overflow)? },
        held: held.with_rake(&rk).ok_or(AmmError::Overflow)?,
        side,
        out: to_u64(out)?,
        rake: rk,
    })
}

/// The pool's owner collects y if YES wins and n if NO wins. It is short
/// (better off if its own thesis fails) exactly when y < n, which is when YES
/// trades above 50¢. NO buys only ever lengthen it. A YES buy at 50¢ or above
/// shortens it. The author-never-short rule stays (founder, 2026-12-11); which
/// guard keeps it on YES buys is the amendment's call, so this only reports.
pub fn owner_is_short(pool: &Pool) -> bool {
    pool.y < pool.n
}

/// Settle with winner W: each winning share pays one unit, the pool's owner
/// gets the pool's W reserve, the legs are paid. Payouts equal the vault.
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
/// the pool's owner gets the seed, the legs go to zero. Refunds equal the vault.
pub fn void_refunds(pool: &Pool, held: &HeldRake, traders_paid: u64) -> Result<(u64, u64), AmmError> {
    let refunds = traders_paid.checked_add(pool.seed).ok_or(AmmError::Overflow)?;
    if Some(refunds) != vault(pool, held) {
        return Err(AmmError::AccountingMismatch);
    }
    Ok((pool.seed, traders_paid))
}

/// Cancel before the first trade (sets = S): the creator, who put up the seed,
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

    #[test]
    fn create_opens_at_fifty_fifty() {
        let (p, _) = open();
        assert_eq!((p.y, p.n, p.sets), (SEED, SEED, SEED));
        assert_eq!((price_yes_bps(&p), price_no_bps(&p)), (5_000, 5_000));
        assert!(!owner_is_short(&p), "flat at the open");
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
    fn worked_example_to_the_unit() {
        let (p0, h0) = open();
        // B1 buys NO for $100.
        let b1 = buy(p0, h0, NO, 100 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!((b1.pool.y, b1.pool.n, b1.pool.sets), (1_095_000_000, 913_242_010, 1_095_000_000));
        assert_eq!(b1.out, 181_757_990);
        assert_eq!(round_bps(100 * USD as u128, b1.out as u128), 5_502); // 55.02¢ a share on average
        assert_eq!(vault(&b1.pool, &b1.held), Some(1_100_000_000));
        assert_eq!((price_yes_bps(&b1.pool), price_no_bps(&b1.pool)), (4_547, 5_453));
        // B2 buys NO for $500.
        let b2 = buy(b1.pool, b1.held, NO, 500 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!(b2.rake, Rake { total: 25_000_000, sigma: 15_000_000, author: 5_000_000, creator: 5_000_000, net: 475_000_000 });
        assert_eq!((b2.pool.y, b2.pool.n, b2.pool.sets), (1_570_000_000, 636_942_676, 1_570_000_000));
        assert_eq!(b2.out, 751_299_334);
        assert_eq!(round_bps(500 * USD as u128, b2.out as u128), 6_655); // 66.55¢
        assert_eq!(vault(&b2.pool, &b2.held), Some(1_600_000_000));
        assert_eq!((price_yes_bps(&b2.pool), price_no_bps(&b2.pool)), (2_886, 7_114));
        // Traders hold 181.757990 + 751.299334 = 933.057324 NO = sets − n, and no YES.
        assert_eq!(b2.pool.traders_hold(NO), Some(b1.out + b2.out));
        assert_eq!(b2.pool.traders_hold(YES), Some(0));
        assert_eq!(b2.held, HeldRake { sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });

        // Case 2 (3/1/1): YES — the creator's pool 1,570 + 6; NO — 636.942676 + 6, traders 933.057324.
        let yes = settle(&b2.pool, &b2.held, YES).unwrap();
        assert_eq!(yes, Payouts { pool_owner: 1_570_000_000, traders: 0, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        let no = settle(&b2.pool, &b2.held, NO).unwrap();
        assert_eq!(no, Payouts { pool_owner: 636_942_676, traders: 933_057_324, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        assert_eq!((yes.total(), no.total()), (Some(1_600_000_000), Some(1_600_000_000)));

        // Case 1 (the author creates): one key takes both legs, $12.
        let c1 = buy(p0, h0, NO, 100 * USD, SELF, 0).unwrap();
        let c2 = buy(c1.pool, c1.held, NO, 500 * USD, SELF, 0).unwrap();
        assert_eq!(c2.held, HeldRake { sigma: 18_000_000, author: 12_000_000, creator: 0 });
        let no1 = settle(&c2.pool, &c2.held, NO).unwrap();
        assert_eq!(no1.pool_owner + no1.author, 648_942_676);
        assert_eq!(no1.total(), Some(1_600_000_000));

        // An admin void: B1 $100 + B2 $500 + the seed $1,000 = the whole vault.
        assert_eq!(void_refunds(&b2.pool, &b2.held, 600 * USD), Ok((SEED, 600 * USD)));
        assert_eq!(void_refunds(&b2.pool, &b2.held, 599 * USD), Err(AmmError::AccountingMismatch));
    }

    #[test]
    fn worked_example_tables_net_to_zero() {
        // The spec's two tables, party by party. Case 1: the author creates, so one
        // key owns the pool and takes both 1% legs. Case 2 (3/1/1): creator C seeds
        // and owns the pool; author A takes only the author leg.
        let (p0, h0) = open();
        let cases = [
            (SELF, 582_000_000i128, -351_057_324i128, 0i128),
            (Rates::THESIS, 576_000_000, -357_057_324, 6_000_000),
        ];
        for (rates, owner_if_yes, owner_if_no, author_leg_only) in cases {
            let b1 = buy(p0, h0, NO, 100 * USD, rates, 0).unwrap();
            let b2 = buy(b1.pool, b1.held, NO, 500 * USD, rates, 0).unwrap();
            let pos1 = Position::default().after_buy(NO, b1.out, 100 * USD).unwrap();
            let pos2 = Position::default().after_buy(NO, b2.out, 500 * USD).unwrap();
            for (w, owner_net, b1_net, b2_net) in [
                (YES, owner_if_yes, -100_000_000i128, -500_000_000i128),
                (NO, owner_if_no, 81_757_990, 251_299_334),
            ] {
                let pay = settle(&b2.pool, &b2.held, w).unwrap();
                assert_eq!(pos1.payout(w) + pos2.payout(w), pay.traders);
                let author_leg_to_owner = if rates.author_is_creator { pay.author } else { 0 };
                let owner = (pay.pool_owner + pay.creator + author_leg_to_owner) as i128 - SEED as i128;
                let author = if rates.author_is_creator { 0 } else { pay.author as i128 };
                let b1n = pos1.payout(w) as i128 - pos1.paid as i128;
                let b2n = pos2.payout(w) as i128 - pos2.paid as i128;
                let sigma = pay.sigma as i128;
                assert_eq!((owner, author, b1n, b2n, sigma), (owner_net, author_leg_only, b1_net, b2_net, 18_000_000));
                assert_eq!(owner + author + b1n + b2n + sigma, 0, "every Net column sums to zero, to the micro-dollar");
            }
        }
    }

    #[test]
    fn both_sides_use_the_same_mechanics() {
        // From the open, $100 of YES is the mirror image of $100 of NO.
        let (p0, h0) = open();
        let yes = buy(p0, h0, YES, 100 * USD, Rates::THESIS, 0).unwrap();
        let no = buy(p0, h0, NO, 100 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!((yes.pool.y, yes.pool.n), (no.pool.n, no.pool.y));
        assert_eq!((yes.out, yes.pool.sets, yes.held), (no.out, no.pool.sets, no.held));
        assert_eq!((yes.out, price_yes_bps(&yes.pool), price_no_bps(&yes.pool)), (181_757_990, 5_453, 4_547));
        assert_eq!(yes.pool.traders_hold(YES), Some(yes.out));
        // On lopsided pools too: buying a side of (y, n) is buying the other side
        // of (n, y), to the unit, refusals included.
        for (y, n) in [(1_095_000_000u64, 913_242_010u64), (1_570_000_000, 636_942_676), (3_000_000_007, 333_333_337)] {
            for g in [7, 1_000_001, 50 * USD, 333 * USD, 9_000 * USD] {
                let a = Pool { seed: SEED, y, n, sets: y.max(n) };
                let b = Pool { seed: SEED, y: n, n: y, sets: y.max(n) };
                match (buy(a, h0, YES, g, Rates::THESIS, 0), buy(b, h0, NO, g, Rates::THESIS, 0)) {
                    (Ok(ra), Ok(rb)) => assert_eq!((ra.out, ra.pool.y, ra.pool.n, ra.held), (rb.out, rb.pool.n, rb.pool.y, rb.held)),
                    (Err(ea), Err(eb)) => assert_eq!(ea, eb),
                    other => panic!("YES and NO disagree on ({y}, {n}) for {g}: {other:?}"),
                }
            }
        }
    }

    #[test]
    fn a_yes_buy_after_a_no_buy_matches_the_spec() {
        // The spec's check under decision 5: after B1's $100 NO, a $50 YES buy.
        let (p0, h0) = open();
        let b1 = buy(p0, h0, NO, 100 * USD, Rates::THESIS, 0).unwrap();
        let b3 = buy(b1.pool, b1.held, YES, 50 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!(b3.rake.net, 47_500_000);
        assert_eq!((b3.pool.n, b3.pool.y, b3.out), (960_742_010, 1_040_862_158, 101_637_842));
        assert_eq!(price_yes_bps(&b3.pool), 4_800); // 48.00¢
        assert!(!owner_is_short(&b3.pool), "YES at 48¢: the owner is still long");
        // Each side's traders hold exactly what they bought, and the vault pays
        // every party to the unit whichever side wins.
        assert_eq!((b3.pool.traders_hold(YES), b3.pool.traders_hold(NO)), (Some(b3.out), Some(b1.out)));
        let pos1 = Position::default().after_buy(NO, b1.out, 100 * USD).unwrap();
        let pos3 = Position::default().after_buy(YES, b3.out, 50 * USD).unwrap();
        assert_eq!(vault(&b3.pool, &b3.held), Some(1_150_000_000));
        for w in [YES, NO] {
            let pay = settle(&b3.pool, &b3.held, w).unwrap();
            assert_eq!(pos1.payout(w) + pos3.payout(w), pay.traders);
            assert_eq!(pay.total(), Some(1_150_000_000));
        }
        assert_eq!(void_refunds(&b3.pool, &b3.held, 150 * USD), Ok((SEED, 150 * USD)));
    }

    #[test]
    fn the_math_point_under_review() {
        // While the seed is the only liquidity, a YES buy before any NO buy leaves
        // the seed's owner short: $913.242010 if YES, $1,095 if NO (the spec's
        // check), with YES above 50¢. The math neither refuses nor hides it; which
        // guard answers it is the amendment's call.
        let (p0, h0) = open();
        let y1 = buy(p0, h0, YES, 100 * USD, Rates::THESIS, 0).unwrap();
        let owner = |w| settle(&y1.pool, &y1.held, w).unwrap().pool_owner;
        assert_eq!((owner(YES), owner(NO)), (913_242_010, 1_095_000_000));
        assert!(owner_is_short(&y1.pool) && price_yes_bps(&y1.pool) > 5_000);
        // NO buys only ever lengthen the owner: y ≥ S ≥ n throughout.
        let (mut p, mut h) = (p0, h0);
        for g in [7, 999_999, 3 * USD, 250 * USD, 33_333_333, 120 * USD] {
            let b = buy(p, h, NO, g, Rates::THESIS, 0).unwrap();
            assert!(b.pool.y >= SEED && SEED >= b.pool.n && !owner_is_short(&b.pool));
            p = b.pool;
            h = b.held;
        }
        // After NO buys, YES can be bought back up to 50¢ with the owner still long.
        let back = buy(p, h, YES, 100 * USD, Rates::THESIS, 0).unwrap();
        assert!(!owner_is_short(&back.pool) && price_yes_bps(&back.pool) <= 5_000);
    }

    #[test]
    fn slippage_and_the_95_cent_cap_on_both_sides() {
        let (p0, h0) = open();
        for side in [YES, NO] {
            assert_eq!(buy(p0, h0, side, 100 * USD, Rates::THESIS, 181_757_991), Err(AmmError::SlippageExceeded));
            assert!(buy(p0, h0, side, 100 * USD, Rates::THESIS, 181_757_990).is_ok());
            // $10,000 at once would push the side far past 95¢.
            assert_eq!(buy(p0, h0, side, 10_000 * USD, Rates::THESIS, 0), Err(AmmError::PriceCapExceeded));
            // The worst case stops at 95¢: the bought side's reserve near S ÷ √19.
            let b = buy(p0, h0, side, 3_535 * USD, Rates::THESIS, 0).unwrap(); // ≈ (S·√19 − S) ÷ 0.95
            assert!(b.pool.reserve(side.other()) <= PRICE_CAP_RATIO as u64 * b.pool.reserve(side));
            assert_eq!(buy(b.pool, b.held, side, 2 * USD, Rates::THESIS, 0), Err(AmmError::PriceCapExceeded));
        }
    }

    #[test]
    fn invariants_hold_over_mixed_buys() {
        let (mut p, mut h) = open();
        let mut paid: u64 = 0;
        let mut pos = Position::default();
        let mut k = (p.y as u128) * (p.n as u128);
        let trades = [
            (NO, 1), (YES, 7), (NO, 999_999), (YES, 1_000_001), (NO, 3 * USD), (YES, 17 * USD + 3),
            (NO, 250 * USD), (YES, 33_333_333), (YES, 120 * USD), (NO, 61 * USD), (YES, 400 * USD),
        ];
        for (side, g) in trades {
            let b = match buy(p, h, side, g, Rates::THESIS, 0) {
                Ok(b) => b,
                Err(AmmError::PriceCapExceeded) | Err(AmmError::ZeroAmount) => continue,
                Err(e) => panic!("{e:?}"),
            };
            let k2 = (b.pool.y as u128) * (b.pool.n as u128);
            assert!(k2 >= k, "y × n never falls");
            k = k2;
            p = b.pool;
            h = b.held;
            paid += g;
            pos = pos.after_buy(side, b.out, g).unwrap();
            assert_eq!(p.traders_hold(YES), Some(pos.yes_shares), "traders' YES = sets − y");
            assert_eq!(p.traders_hold(NO), Some(pos.no_shares), "traders' NO = sets − n");
            assert_eq!(vault(&p, &h), Some(SEED + paid), "vault = seed + every gross paid");
        }
        for w in [YES, NO] {
            let pay = settle(&p, &h, w).unwrap();
            assert_eq!(pay.traders, pos.payout(w));
            assert_eq!(pay.total(), vault(&p, &h), "payouts = vault, to the unit");
        }
        assert_eq!(void_refunds(&p, &h, paid), Ok((SEED, pos.paid)));
    }

    #[test]
    fn cancel_only_before_the_first_trade() {
        let (p0, h0) = open();
        assert_eq!(cancel_refund(&p0, &h0), Ok(SEED));
        for side in [YES, NO] {
            let b = buy(p0, h0, side, USD, Rates::THESIS, 0).unwrap();
            assert_eq!(cancel_refund(&b.pool, &b.held), Err(AmmError::AlreadyTraded));
        }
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
        assert!((p.y as u128) * (p.n as u128) > u64::MAX as u128);
        for side in [YES, NO] {
            let b = buy(p, HeldRake::default(), side, 1_000 * USD, Rates::THESIS, 0).unwrap();
            for w in [YES, NO] {
                assert_eq!(settle(&b.pool, &b.held, w).unwrap().total(), vault(&b.pool, &b.held));
            }
        }
    }
}
