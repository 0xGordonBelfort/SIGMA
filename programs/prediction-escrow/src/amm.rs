//! The thesis market's author-backed constant-product pool
//! (docs/platform-audit-2026-12-08/THESIS-AMM-SPEC.md, "Formulas").
//!
//! Pure integer math: no accounts, no Anchor, no clock. The program wires it in
//! once the founder answers the spec's decisions and the Market layout is
//! fixed; the EVM stock escrow runs the same formulas, so both agree to the unit.
//!
//! - Money and shares are USDC base units ($1 = 1,000,000). One share unit pays
//!   one USDC unit if its side wins. Products such as y × n use u128.
//! - Every rounding that touches a trader goes against the trader, never the
//!   vault: the rake and the pool's balance after a trade round up. Inside the
//!   rake the author and creator legs round down, so Sigma's leg takes the dust.
//! - v1, as the spec recommends: the seed is the only liquidity, other traders
//!   buy NO only, and nobody sells (decisions 5 and 7 are the founder's).
//! - The rake is held in the market, paid at settlement and refunded on a void;
//!   the seed is not raked.

/// Basis-point denominator.
pub const BPS: u128 = 10_000;
/// NO at most 95¢ after a trade: y' ≤ 19 × n'. Above it a NO share costs more,
/// with the rake, than the $1 it can pay.
pub const NO_PRICE_CAP_RATIO: u128 = 19;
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

/// The pool: the seed S, the YES and NO reserves, and the $1 sets in the vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pool {
    pub seed: u64,
    pub y: u64,
    pub n: u64,
    pub sets: u64,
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
pub struct BuyNo {
    pub pool: Pool,
    pub held: HeldRake,
    pub out: u64,
    pub rake: Rake,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Winner {
    Yes,
    No,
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

/// Per position: the NO shares held and `paid`, the gross USDC put in — what a
/// void refunds, rake included.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Position {
    pub no_shares: u64,
    pub paid: u64,
}

impl Position {
    pub fn after_buy(&self, out: u64, gross: u64) -> Option<Position> {
        Some(Position { no_shares: self.no_shares.checked_add(out)?, paid: self.paid.checked_add(gross)? })
    }

    /// What settlement pays this position: one unit per winning share.
    pub fn payout(&self, w: Winner) -> u64 {
        match w {
            Winner::No => self.no_shares,
            Winner::Yes => 0,
        }
    }
}

/// Buy NO with gross G (the Gnosis FPMM's calcBuyAmount for two outcomes):
/// y' = y + N, n' = ceil(y × n ÷ y'), out = n + N − n'. The pool keeps the
/// rounding, so y × n never falls; NO may not pass 95¢. The program checks the
/// rest of the spec's list: now < closes_at, now <= expiry, G >= min_trade, and
/// the buyer is not the pool's owner.
pub fn buy_no(pool: Pool, held: HeldRake, gross: u64, r: Rates, min_out: u64) -> Result<BuyNo, AmmError> {
    let rk = rake(gross, r)?;
    if rk.net == 0 {
        return Err(AmmError::ZeroAmount);
    }
    let (y, n, net) = (pool.y as u128, pool.n as u128, rk.net as u128);
    let y2 = y.checked_add(net).ok_or(AmmError::Overflow)?;
    let n2 = ceil_div(y.checked_mul(n).ok_or(AmmError::Overflow)?, y2).ok_or(AmmError::Overflow)?;
    let out = n.checked_add(net).ok_or(AmmError::Overflow)?.checked_sub(n2).ok_or(AmmError::Overflow)?;
    if out < min_out as u128 {
        return Err(AmmError::SlippageExceeded);
    }
    if y2 > NO_PRICE_CAP_RATIO.checked_mul(n2).ok_or(AmmError::Overflow)? {
        return Err(AmmError::PriceCapExceeded);
    }
    Ok(BuyNo {
        pool: Pool { seed: pool.seed, y: to_u64(y2)?, n: to_u64(n2)?, sets: pool.sets.checked_add(rk.net).ok_or(AmmError::Overflow)? },
        held: held.with_rake(&rk).ok_or(AmmError::Overflow)?,
        out: to_u64(out)?,
        rake: rk,
    })
}

/// Settle with winner W: each winning share pays one unit, the pool's owner
/// gets the pool's W reserve, the legs are paid. Payouts equal the vault.
pub fn settle(pool: &Pool, held: &HeldRake, w: Winner) -> Result<Payouts, AmmError> {
    let (owner, traders) = match w {
        Winner::Yes => (pool.y, pool.sets.checked_sub(pool.y).ok_or(AmmError::AccountingMismatch)?),
        Winner::No => (pool.n, pool.sets.checked_sub(pool.n).ok_or(AmmError::AccountingMismatch)?),
    };
    let p = Payouts { pool_owner: owner, traders, sigma: held.sigma, author: held.author, creator: held.creator };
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

    fn open() -> (Pool, HeldRake) {
        (create(SEED, MIN_SEED, MAX_SEED).unwrap(), HeldRake::default())
    }

    #[test]
    fn create_opens_at_fifty_fifty() {
        let (p, _) = open();
        assert_eq!((p.y, p.n, p.sets), (SEED, SEED, SEED));
        assert_eq!((price_yes_bps(&p), price_no_bps(&p)), (5_000, 5_000));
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
        let b1 = buy_no(p0, h0, 100 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!((b1.pool.y, b1.pool.n, b1.pool.sets), (1_095_000_000, 913_242_010, 1_095_000_000));
        assert_eq!(b1.out, 181_757_990);
        assert_eq!(round_bps(100 * USD as u128, b1.out as u128), 5_502); // 55.02¢ a share on average
        assert_eq!(vault(&b1.pool, &b1.held), Some(1_100_000_000));
        assert_eq!((price_yes_bps(&b1.pool), price_no_bps(&b1.pool)), (4_547, 5_453));
        // B2 buys NO for $500.
        let b2 = buy_no(b1.pool, b1.held, 500 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!(b2.rake, Rake { total: 25_000_000, sigma: 15_000_000, author: 5_000_000, creator: 5_000_000, net: 475_000_000 });
        assert_eq!((b2.pool.y, b2.pool.n, b2.pool.sets), (1_570_000_000, 636_942_676, 1_570_000_000));
        assert_eq!(b2.out, 751_299_334);
        assert_eq!(round_bps(500 * USD as u128, b2.out as u128), 6_655); // 66.55¢
        assert_eq!(vault(&b2.pool, &b2.held), Some(1_600_000_000));
        assert_eq!((price_yes_bps(&b2.pool), price_no_bps(&b2.pool)), (2_886, 7_114));
        // Traders hold 181.757990 + 751.299334 = 933.057324 NO = sets − n.
        assert_eq!(b1.out + b2.out, b2.pool.sets - b2.pool.n);
        assert_eq!(b2.held, HeldRake { sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });

        // Case 2 (3/1/1): YES — the creator's pool 1,570 + 6; NO — 636.942676 + 6, traders 933.057324.
        let yes = settle(&b2.pool, &b2.held, Winner::Yes).unwrap();
        assert_eq!(yes, Payouts { pool_owner: 1_570_000_000, traders: 0, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        let no = settle(&b2.pool, &b2.held, Winner::No).unwrap();
        assert_eq!(no, Payouts { pool_owner: 636_942_676, traders: 933_057_324, sigma: 18_000_000, author: 6_000_000, creator: 6_000_000 });
        assert_eq!((yes.total(), no.total()), (Some(1_600_000_000), Some(1_600_000_000)));

        // Case 1 (the author creates): one key takes both legs, $12.
        let c1 = buy_no(p0, h0, 100 * USD, SELF, 0).unwrap();
        let c2 = buy_no(c1.pool, c1.held, 500 * USD, SELF, 0).unwrap();
        assert_eq!(c2.held, HeldRake { sigma: 18_000_000, author: 12_000_000, creator: 0 });
        let no1 = settle(&c2.pool, &c2.held, Winner::No).unwrap();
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
            let b1 = buy_no(p0, h0, 100 * USD, rates, 0).unwrap();
            let b2 = buy_no(b1.pool, b1.held, 500 * USD, rates, 0).unwrap();
            let pos1 = Position::default().after_buy(b1.out, 100 * USD).unwrap();
            let pos2 = Position::default().after_buy(b2.out, 500 * USD).unwrap();
            for (w, owner_net, b1_net, b2_net) in [
                (Winner::Yes, owner_if_yes, -100_000_000i128, -500_000_000i128),
                (Winner::No, owner_if_no, 81_757_990, 251_299_334),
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
    fn cancel_only_before_the_first_trade() {
        let (p0, h0) = open();
        assert_eq!(cancel_refund(&p0, &h0), Ok(SEED));
        let b = buy_no(p0, h0, USD, Rates::THESIS, 0).unwrap();
        assert_eq!(cancel_refund(&b.pool, &b.held), Err(AmmError::AlreadyTraded));
    }

    #[test]
    fn slippage_and_the_95_cent_cap() {
        let (p0, h0) = open();
        assert_eq!(buy_no(p0, h0, 100 * USD, Rates::THESIS, 181_757_991), Err(AmmError::SlippageExceeded));
        assert!(buy_no(p0, h0, 100 * USD, Rates::THESIS, 181_757_990).is_ok());
        // $10,000 at once would push NO far past 95¢.
        assert_eq!(buy_no(p0, h0, 10_000 * USD, Rates::THESIS, 0), Err(AmmError::PriceCapExceeded));
        // The worst case stops at 95¢: y = 19n and y × n = S², so y ≈ S·√19 ($4,358.90).
        let gross = 3_535 * USD; // ≈ (y − S) ÷ 0.95 = $3,535.68
        let b = buy_no(p0, h0, gross, Rates::THESIS, 0).unwrap();
        assert!(b.pool.y <= NO_PRICE_CAP_RATIO as u64 * b.pool.n);
        assert!(buy_no(b.pool, b.held, 2 * USD, Rates::THESIS, 0) == Err(AmmError::PriceCapExceeded));
    }

    #[test]
    fn invariants_hold_over_many_buys() {
        let (mut p, mut h) = open();
        let mut paid: u64 = 0;
        let mut traders_no: u64 = 0;
        let mut k = (p.y as u128) * (p.n as u128);
        for g in [1, 7, 999_999, 1_000_001, 3 * USD, 17 * USD + 3, 250 * USD, 33_333_333, 120 * USD] {
            let b = match buy_no(p, h, g, Rates::THESIS, 0) {
                Ok(b) => b,
                Err(AmmError::PriceCapExceeded) | Err(AmmError::ZeroAmount) => continue,
                Err(e) => panic!("{e:?}"),
            };
            let k2 = (b.pool.y as u128) * (b.pool.n as u128);
            assert!(k2 >= k, "y × n never falls");
            k = k2;
            assert!(b.pool.y >= SEED && SEED >= b.pool.n, "NO-only buying keeps the author long");
            p = b.pool;
            h = b.held;
            paid += g;
            traders_no += b.out;
            assert_eq!(traders_no, p.sets - p.n, "traders' NO = sets − n");
            assert_eq!(vault(&p, &h), Some(SEED + paid), "vault = seed + every gross paid");
        }
        for w in [Winner::Yes, Winner::No] {
            assert_eq!(settle(&p, &h, w).unwrap().total(), vault(&p, &h), "payouts = vault, to the unit");
        }
        assert!(void_refunds(&p, &h, paid).is_ok());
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
        let b = buy_no(p, HeldRake::default(), 1_000 * USD, Rates::THESIS, 0).unwrap();
        assert_eq!(settle(&b.pool, &b.held, Winner::No).unwrap().total(), vault(&b.pool, &b.held));
    }
}
