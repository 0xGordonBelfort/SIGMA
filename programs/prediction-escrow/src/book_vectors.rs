//! The thesis order book's shared vectors: test/vectors/thesis-book.json at the
//! repo root, replayed by the OP stock escrow's Foundry suite and by the spec's
//! reference models (THESIS-BOOK-SPEC.md, "The shared file"). The file is this
//! module's output over `book`'s own functions. The test below regenerates it
//! and byte-compares, so it cannot drift from book.rs. After a deliberate change
//! to the rules, regenerate it with
//!   THESIS_BOOK_VECTORS=write cargo test -p prediction-escrow --lib book_vectors
//! and review the diff.
//!
//! Every integer is a decimal string (JSON numbers lose precision past 2^53,
//! and Foundry's parseJsonUint reads strings). Every object in one array has the
//! same keys, with "0", "" or [] where a field does not apply, so a replayer can
//! decode each array into one struct type.

use crate::book::testkit::*;
use crate::book::*;

const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test/vectors/thesis-book.json");

/// Just enough JSON to write the file, without a serde dependency. `L` prints
/// its value on one line; everything else opens out.
enum J {
    S(String),
    B(bool),
    A(Vec<J>),
    O(Vec<(&'static str, J)>),
    L(Box<J>),
}

fn s<T: ToString>(x: T) -> J {
    J::S(x.to_string())
}

fn line(fields: Vec<(&'static str, J)>) -> J {
    J::L(Box::new(J::O(fields)))
}

fn strs<T: ToString>(xs: impl IntoIterator<Item = T>) -> J {
    J::A(xs.into_iter().map(s).collect())
}

fn compact(j: &J, out: &mut String) {
    match j {
        J::S(v) => {
            out.push('"');
            for c in v.chars() {
                if c == '"' || c == '\\' {
                    out.push('\\');
                }
                out.push(c);
            }
            out.push('"');
        }
        J::B(b) => out.push_str(if *b { "true" } else { "false" }),
        J::A(items) => {
            out.push('[');
            for (i, it) in items.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                compact(it, out);
            }
            out.push(']');
        }
        J::O(fields) => {
            out.push('{');
            for (i, (k, v)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                out.push('"');
                out.push_str(k);
                out.push_str("\": ");
                compact(v, out);
            }
            out.push('}');
        }
        J::L(inner) => compact(inner, out),
    }
}

fn pretty(j: &J, depth: usize, out: &mut String) {
    let pad = |d: usize| "  ".repeat(d);
    match j {
        J::O(fields) if !fields.is_empty() => {
            out.push_str("{\n");
            for (i, (k, v)) in fields.iter().enumerate() {
                out.push_str(&pad(depth + 1));
                out.push('"');
                out.push_str(k);
                out.push_str("\": ");
                pretty(v, depth + 1, out);
                out.push_str(if i + 1 < fields.len() { ",\n" } else { "\n" });
            }
            out.push_str(&pad(depth));
            out.push('}');
        }
        J::A(items) if !items.is_empty() && items.iter().any(|i| !matches!(i, J::S(_))) => {
            out.push_str("[\n");
            for (i, it) in items.iter().enumerate() {
                out.push_str(&pad(depth + 1));
                pretty(it, depth + 1, out);
                out.push_str(if i + 1 < items.len() { ",\n" } else { "\n" });
            }
            out.push_str(&pad(depth));
            out.push(']');
        }
        _ => compact(j, out),
    }
}

fn rates_name(r: Rates) -> &'static str {
    if r == Rates::CREATOR_IS_AUTHOR {
        "creator_is_author"
    } else if r == Rates::THREE_ONE_ONE {
        "three_one_one"
    } else {
        "other"
    }
}

fn rates_j(r: Rates) -> J {
    J::O(vec![
        ("rake_bps", s(r.rake_bps)),
        ("sigma_bps", s(r.sigma_bps())),
        ("author_bps", s(r.author_bps)),
        ("creator_bps", s(r.creator_bps)),
    ])
}

const RATE_CASES: [Rates; 2] = [Rates::CREATOR_IS_AUTHOR, Rates::THREE_ONE_ONE];

fn err_name(e: BookError) -> String {
    format!("{e:?}")
}

/* ── value, rake, lock, seed ──────────────────────────────────────────── */

fn value_vectors() -> J {
    let mut cases: Vec<(u64, u8)> = vec![(LOT, 1), (LOT, 50), (LOT, 99), (MAX_QTY, 1), (MAX_QTY, 50), (MAX_QTY, 99)];
    let mut g = Mix(0x7A1E);
    for _ in 0..24 {
        cases.push(((1 + g.below(MAX_QTY / LOT)) * LOT, 1 + g.below(99) as u8));
    }
    for _ in 0..12 {
        cases.push(((1 + g.below(100_000)) * LOT, 1 + g.below(99) as u8));
    }
    J::A(cases.into_iter().map(|(q, p)| line(vec![("q", s(q)), ("p", s(p)), ("value", s(value(q, p).unwrap()))])).collect())
}

fn piece_j(rates: Rates, v_before: u64, v: u64) -> J {
    let (r, legs) = fill_rake(v_before, v, rates).unwrap();
    line(vec![
        ("rates", s(rates_name(rates))),
        ("V", s(v_before)),
        ("v", s(v)),
        ("r", s(r)),
        ("sigma", s(legs.sigma)),
        ("author", s(legs.author)),
        ("creator", s(legs.creator)),
    ])
}

/// R5's r for one fill and its legs; and orders split into fills, whose rakes
/// sum to Rk(the total). Raw values off the lot grid pin the rounding, which
/// real fills never reach at 500 bps.
fn rake_vectors() -> J {
    let mut g = Mix(0x2A4E);
    let mut pieces = Vec::new();
    let mut splits = Vec::new();
    let biggest = value(MAX_QTY, 99).unwrap();
    for rates in RATE_CASES {
        for (vb, v) in [(0, 1), (1, 1), (0, 19), (0, 20), (0, 21), (19, 1), (20, 1), (0, 39), (0, 41), (39, 2), (0, 5_000), (0, 1_000_000)] {
            pieces.push(piece_j(rates, vb, v));
        }
        for _ in 0..12 {
            pieces.push(piece_j(rates, g.below(1_000), 1 + g.below(1_000)));
        }
        for _ in 0..12 {
            let vb = value((g.below(100_000)) * LOT, 1 + g.below(99) as u8).unwrap();
            pieces.push(piece_j(rates, vb, value((1 + g.below(100_000)) * LOT, 1 + g.below(99) as u8).unwrap()));
        }
        pieces.push(piece_j(rates, 0, biggest));
        pieces.push(piece_j(rates, biggest - 1, 1));

        for raw in [true, false] {
            for _ in 0..6 {
                let n = 2 + g.below(7);
                let values: Vec<u64> = (0..n)
                    .map(|_| if raw { 1 + g.below(2_000) } else { value((1 + g.below(50_000)) * LOT, 1 + g.below(99) as u8).unwrap() })
                    .collect();
                let mut v_before = 0u64;
                let mut rakes = Vec::new();
                let (mut sigma, mut author, mut creator) = (0u64, 0u64, 0u64);
                for &v in &values {
                    let (r, legs) = fill_rake(v_before, v, rates).unwrap();
                    rakes.push(r);
                    sigma += legs.sigma;
                    author += legs.author;
                    creator += legs.creator;
                    v_before += v;
                }
                let total_rake: u64 = rakes.iter().sum();
                assert_eq!(total_rake, rk(v_before, rates.rake_bps));
                splits.push(line(vec![
                    ("rates", s(rates_name(rates))),
                    ("values", strs(values.iter())),
                    ("rakes", strs(rakes.iter())),
                    ("total_value", s(v_before)),
                    ("total_rake", s(total_rake)),
                    ("rk_total", s(rk(v_before, rates.rake_bps))),
                    ("sigma", s(sigma)),
                    ("author", s(author)),
                    ("creator", s(creator)),
                ]));
            }
        }
    }
    J::O(vec![("fills", J::A(pieces)), ("splits", J::A(splits))])
}

/// R7 and R11.4: a resting buy's lock for its remainder, the seed's included.
fn lock_vectors() -> J {
    let mut g = Mix(0x10C4);
    let mut out = Vec::new();
    for rates in RATE_CASES {
        let mut cases: Vec<(u64, u8, u64)> = vec![(LOT, 1, 0), (LOT, 99, 0), (MAX_QTY, 99, 0), (LOT, 50, 0)];
        cases.push((2_000 * 1_000_000, 50, 0)); // the worked example's seed: $1,000 + $50
        cases.push((1_800 * 1_000_000, 50, 100_000_000)); // its unfilled 1,800: $900 + $45
        cases.push((500 * 1_000_000, 45, 200_000_000)); // T4
        cases.push((200 * 1_000_000, 45, 335_000_000));
        for _ in 0..14 {
            let vb = if g.pct(40) { g.below(10_000) } else { value(g.below(200_000) * LOT, 1 + g.below(99) as u8).unwrap() };
            cases.push(((1 + g.below(200_000)) * LOT, 1 + g.below(99) as u8, vb));
        }
        for (left, p, vb) in cases {
            out.push(line(vec![
                ("rates", s(rates_name(rates))),
                ("left", s(left)),
                ("p", s(p)),
                ("V", s(vb)),
                ("lock", s(lock_for(left, p, vb, rates).unwrap())),
            ]));
        }
    }
    J::A(out)
}

/// The seed: its checks in order, and the most whole lots whose lock (value +
/// Rk(value)) fits the amount, including odd prices and amounts one unit
/// either side of a lot boundary.
fn seed_vectors() -> J {
    const D: u64 = 1_000_000;
    let rates = Rates::CREATOR_IS_AUTHOR;
    let mut cases: Vec<(u64, u8, u64, u64)> = vec![
        (1_050 * D, 50, 100 * D, 10_000 * D),
        (1_000 * D, 50, 100 * D, 10_000 * D),
        (100 * D, 50, 100 * D, 10_000 * D),
        (100 * D, 33, 100 * D, 10_000 * D),
        (10_000 * D, 50, 100 * D, 10_000 * D),
        (99_999_999, 50, 100 * D, 10_000 * D),
        (10_000 * D + 1, 50, 100 * D, 10_000 * D),
        (10_000 * D + 1, 50, 100 * D, 0),
        (123_456_789, 37, 100 * D, 10_000 * D),
        (100 * D, 0, 100 * D, 10_000 * D),
        (100 * D, 100, 100 * D, 10_000 * D),
        (99 * D, 0, 100 * D, 10_000 * D),
        (10_394, 99, 1, 0),
        (10_395, 99, 1, 0),
        (104, 1, 1, 0),
        (105, 1, 1, 0),
        (MAX_QTY / 100 * 105 / 100, 1, 1, 0),
        (MAX_QTY / 100 * 105 / 100 + 105, 1, 1, 0),
        (u64::MAX, 1, 1, 0),
    ];
    // One unit either side of L lots' lock, at odd prices.
    let mut g = Mix(0x5EED);
    for p in [1u8, 3, 7, 13, 33, 37, 49, 51, 67, 99] {
        let lots = 1 + g.below(2_000_000);
        let lock = lock_for(lots * LOT, p, 0, rates).unwrap();
        for amount in [lock - 1, lock, lock + 1] {
            cases.push((amount, p, 1, 0));
        }
    }
    J::A(
        cases
            .into_iter()
            .map(|(amount, price, min_seed, max_seed)| {
                let (result, qty, pulled) = match seed_size(amount, price, min_seed, max_seed, rates) {
                    Ok(sd) => ("ok".to_string(), sd.qty, sd.pulled),
                    Err(e) => (err_name(e), 0, 0),
                };
                line(vec![
                    ("rake_bps", s(rates.rake_bps)),
                    ("amount", s(amount)),
                    ("price", s(price)),
                    ("min_seed", s(min_seed)),
                    ("max_seed", s(max_seed)),
                    ("result", s(result)),
                    ("qty", s(qty)),
                    ("pulled", s(pulled)),
                    ("kept", s(if pulled > 0 { amount - pulled } else { 0 })),
                ])
            })
            .collect(),
    )
}

/* ── scenarios ────────────────────────────────────────────────────────── */

/// Coverage across the scenarios, reported in `about`.
#[derive(Default)]
struct Tally {
    steps: u64,
    fills: [u64; 4],
    outcomes: [u64; 5],
    evictions: u64,
    refusals: std::collections::BTreeMap<String, u64>,
    voids: [u64; 2],
    seed_cancels: u64,
    seed_evictions: u64,
    party_no_orders: u64,
    creators_not_author: u64,
    full_exits: u64,
    full_exits_under_min: u64,
    halts: u64,
    // The second build round (2026-12-12).
    /// A sell of exactly the key's free balance of a side, under min_trade,
    /// refused BelowMinimum because a sell of that side of the key's rests
    /// (R3.6, tightened).
    exits_refused_resting: u64,
    /// A sell under min_trade of less than the key's free balance of that
    /// side: BelowMinimum.
    partials_refused: u64,
    /// A step after the halt that set any_transfer on a market still in
    /// refund mode: its void switches to 50/50 ("No, keep exits").
    halt_switches: u64,
    /// An accepted placement or cancel that opened a new R12 window over an
    /// earlier one: at the action's own t, never on a grid.
    window_restarts: u64,
    /// Steps other than the create and the close at t > 0.
    clocked_steps: u64,
    // The third build round (2026-12-12, coverage only). Each is defined in
    // the file's about.schema.
    /// A sell under min_trade of more than the key's free balance of that
    /// side (the free balance plus the shares resting in its sells of that
    /// side included): BelowMinimum (R3.6), before NotEnoughShares (R3.7).
    over_free_refused: u64,
    /// Steps after which a key rests two or more sells of one kind, each
    /// worth under min_trade (Risk 13: remainders).
    two_small_sells_states: u64,
    /// Full exits of a side by a key one of whose sells of that side was
    /// evicted earlier in the scenario.
    exits_after_eviction: u64,
    /// Full exits that rested by evicting an order of the same key (R6).
    exits_evicting_own: u64,
    /// Buys refused FeedHalted that R12 would truly have refused with the
    /// feed live: they pass R3.3-R3.7, and the key's window is full (the
    /// fourth round's wording, 2026-12-12).
    halted_while_limited: u64,
}

struct Scenario<'t> {
    name: &'static str,
    about: &'static str,
    sim: Sim,
    names: Vec<&'static str>,
    steps: Vec<J>,
    tally: &'t mut Tally,
    /// (key, kind code) of every sell evicted so far in this scenario.
    evicted_sells: Vec<(usize, u8)>,
}

const SH: u64 = 1_000_000;
const D: u64 = 1_000_000;

/// The config of every scenario that does not test R12: the defaults, with
/// rate_max 1,000 so it never binds.
const ON: Cfg = Cfg { rate_max: RATE_MAX_MAX, ..Cfg::DEFAULT };

fn order(kind: Kind, price: u8, shares: u64, tif: Tif) -> NewOrder {
    NewOrder { kind, price, qty: shares * SH, tif }
}

impl<'t> Scenario<'t> {
    #[allow(clippy::too_many_arguments)]
    fn new(
        tally: &'t mut Tally,
        name: &'static str,
        about: &'static str,
        cfg: Cfg,
        names: &[&'static str],
        creator: usize,
        amount: u64,
        price: u8,
    ) -> Scenario<'t> {
        let (sim, seeded) = Sim::create(cfg, names.len(), 0, creator, amount, price).unwrap();
        let mut sc = Scenario { name, about, sim, names: names.to_vec(), steps: Vec::new(), tally, evicted_sells: Vec::new() };
        let create = vec![
            ("op", s("create")),
            ("t", s(0)),
            ("key", s(sc.names[creator])),
            ("kind", s(Kind::BuyYes.name())),
            ("price", s(price)),
            ("qty", s(seeded.qty)),
            ("tif", s(Tif::Gtc.name())),
            ("amount", s(amount)),
            ("target", s(0)),
            ("result", s("ok")),
            ("id", s(SEED_ID)),
            ("fills", J::A(vec![])),
            ("pulled", s(seeded.pulled)),
            ("paid", s(0)),
            ("rested", s(seeded.qty)),
            ("lock", s(seeded.pulled)),
            ("outcome", s(Outcome::Rest.name())),
            ("ended", J::A(vec![])),
        ];
        sc.push(create);
        sc
    }

    /// The clock for the next steps: `t` seconds after the market's creation.
    fn at(&mut self, t: i64) {
        self.sim.at(t);
    }

    fn push(&mut self, mut fields: Vec<(&'static str, J)>) {
        fields.push(("state", self.state()));
        self.steps.push(line(fields));
        self.tally.steps += 1;
        self.tally.two_small_sells_states += u64::from(self.two_small_sells_on_one_side());
        self.sim.check().unwrap_or_else(|e| panic!("{}: step {}: {e}", self.name, self.steps.len()));
    }

    /// Risk 13: does a key rest two or more sells of one kind, each worth
    /// under min_trade at its own price and left?
    fn two_small_sells_on_one_side(&self) -> bool {
        let mut n = std::collections::BTreeMap::<(usize, u8), u32>::new();
        for sl in self.sim.book.slots.iter().filter(|sl| sl.kind == SellYes.code() || sl.kind == SellNo.code()) {
            if value(sl.left, sl.price).unwrap() < self.sim.m.min_trade {
                *n.entry((ix(&sl.owner), sl.kind)).or_default() += 1;
            }
        }
        n.values().any(|c| *c >= 2)
    }

    fn key(&self, k: &anchor_lang::prelude::Pubkey) -> &'static str {
        self.names[ix(k)]
    }

    fn ended_j(&self, r: &Returned, reason: EndReason) -> J {
        J::O(vec![
            ("id", s(r.id)),
            ("key", s(self.key(&r.owner))),
            ("kind", s(r.kind.name())),
            ("price", s(r.price)),
            ("left", s(r.left)),
            ("lock", s(r.lock)),
            ("reason", s(reason.name())),
        ])
    }

    /// A resting order as [x, id, key, kind, price, left, lock].
    fn order_j(&self, sl: &Slot) -> J {
        let kind = Kind::from_code(sl.kind).unwrap();
        strs([
            kind.axis(sl.price).to_string(),
            sl.id.to_string(),
            self.key(&sl.owner).to_string(),
            kind.name().to_string(),
            sl.price.to_string(),
            sl.left.to_string(),
            sl.lock.to_string(),
        ])
    }

    fn state(&self) -> J {
        let m = &self.sim.m;
        let mut copy = self.sim.book.clone();
        let b = copy.view();
        let side = |sd| J::A(b.orders(sd).unwrap().into_iter().map(|i| self.order_j(b.slot(i).unwrap())).collect());
        let positions = (0..self.names.len())
            .map(|k| {
                let p = self.sim.pos[k];
                strs([
                    self.names[k].to_string(),
                    p.yes.to_string(),
                    p.no.to_string(),
                    p.paid_value.to_string(),
                    p.rake_paid.to_string(),
                    p.credit.to_string(),
                    self.sim.money_in[k].to_string(),
                    self.sim.money_out[k].to_string(),
                    p.window.start.to_string(),
                    p.window.count.to_string(),
                ])
            })
            .collect();
        J::O(vec![
            ("status", s(if m.status == Status::Open { "open" } else { "voided" })),
            ("sets", s(m.sets)),
            ("leg_sigma", s(m.legs.sigma)),
            ("leg_author", s(m.legs.author)),
            ("leg_creator", s(m.legs.creator)),
            ("any_fill", J::B(m.any_fill)),
            ("any_transfer", J::B(m.any_transfer)),
            ("vault", s(self.sim.vault)),
            ("next_id", s(m.next_id)),
            ("bids", side(Side::Bid)),
            ("asks", side(Side::Ask)),
            ("positions", J::A(positions)),
        ])
    }

    /// Run one op and record it, refusals included.
    fn op(&mut self, op: Op) -> Result<Done, BookError> {
        let (opname, k, o, target) = match op {
            Op::Place(k, o) => ("place", Some(k), Some(o), 0),
            Op::Cancel(k, id) => ("cancel", Some(k), None, id),
            Op::CancelMarket(k) => ("cancel_market", Some(k), None, 0),
            Op::Withdraw(k) => ("withdraw", Some(k), None, 0),
            Op::Close => ("close", None, None, 0),
            Op::Halt => ("halt", None, None, 0),
        };
        let before = self.sim.clone();
        let res = self.sim.run(op);
        let mut fields = vec![
            ("op", s(opname)),
            ("t", s(self.sim.now)),
            ("key", s(k.map(|k| self.names[k]).unwrap_or(""))),
            ("kind", s(o.map(|o| o.kind.name()).unwrap_or(""))),
            ("price", s(o.map(|o| o.price).unwrap_or(0))),
            ("qty", s(o.map(|o| o.qty).unwrap_or(0))),
            ("tif", s(o.map(|o| o.tif.name()).unwrap_or(""))),
            ("amount", s(0)),
            ("target", s(target)),
        ];
        let (mut id, mut fills, mut pulled, mut paid, mut rested, mut lock, mut outcome, mut ended) = (0, vec![], 0, 0, 0, 0, "", vec![]);
        if opname != "close" && self.sim.now > 0 {
            self.tally.clocked_steps += 1;
        }
        let result = match &res {
            Err(e) => {
                assert!(self.sim == before, "{}: {e:?} changed the market", self.name);
                *self.tally.refusals.entry(err_name(*e)).or_default() += 1;
                if let (Some(o), Some(k), BookError::BelowMinimum) = (o, k, e) {
                    let free = before.pos[k].shares(o.kind.is_yes());
                    if !o.kind.is_buy() && o.qty == free {
                        // R3.6, tightened: the whole free balance is a part
                        // of the side while a sell of that side rests.
                        assert!(before.rests(k, o.kind), "{}: a whole free balance refused with no sell of its side resting", self.name);
                        self.tally.exits_refused_resting += 1;
                    } else if !o.kind.is_buy() && o.qty < free {
                        self.tally.partials_refused += 1;
                    } else if !o.kind.is_buy() {
                        // More than the free balance, the shares resting in
                        // the key's sells of that side included: R3.6's
                        // BelowMinimum comes before R3.7's NotEnoughShares.
                        self.tally.over_free_refused += 1;
                    }
                }
                if let (Some(k), Some(o), BookError::FeedHalted) = (k, o, e) {
                    // R3.2 before R3.8: with the feed live, would R12 truly
                    // have refused this buy? Only if it passes R3.3-R3.7 and
                    // the key's window is full: R3 on the same market with
                    // the halt lifted then stops at R3.8.
                    let mut live = before.clone();
                    live.m.halted = false;
                    let r12 = plan(&live.m, &live.book.view(), key(k), &live.pos[k], o, live.before_close, live.now);
                    self.tally.halted_while_limited += u64::from(matches!(r12, Err(BookError::RateLimited)));
                }
                err_name(*e)
            }
            Ok(done) => {
                if before.m.halted && !before.m.any_transfer && self.sim.m.any_transfer {
                    self.tally.halt_switches += 1;
                }
                if let (Some(k), Done::Placed(_) | Done::Cancelled(..)) = (k, done) {
                    let (was, now) = (before.pos[k].window, self.sim.pos[k].window);
                    self.tally.window_restarts += u64::from(was.count > 0 && now.start != was.start);
                }
                match done {
                    Done::Placed(p) => {
                        id = p.id;
                        for f in &p.fills {
                            self.tally.fills[f.fill_type as usize] += 1;
                            fills.push(J::O(vec![
                                ("maker_id", s(f.maker_id)),
                                ("maker", s(self.key(&f.maker))),
                                ("maker_kind", s(f.maker_kind.name())),
                                ("type", s(f.fill_type.name())),
                                ("x", s(f.x)),
                                ("qty", s(f.qty)),
                                ("maker_value", s(f.maker_value)),
                                ("maker_rake", s(f.maker_rake)),
                                ("taker_value", s(f.taker_value)),
                                ("taker_rake", s(f.taker_rake)),
                                ("maker_left", s(f.maker_left)),
                            ]));
                        }
                        pulled = p.pulled;
                        paid = p.proceeds;
                        rested = p.rested;
                        lock = p.lock;
                        outcome = p.outcome.name();
                        self.tally.outcomes[p.outcome as usize] += 1;
                        if let Some(o) = o.filter(|o| !o.kind.is_yes()) {
                            let me = key(k.unwrap_or(0));
                            if o.qty > 0 && (me == self.sim.m.author || me == self.sim.m.creator) {
                                self.tally.party_no_orders += 1;
                            }
                        }
                        if let (Some(o), Some(k)) = (o, k) {
                            if before.full_exit(k, o) {
                                self.tally.full_exits += 1;
                                self.tally.full_exits_under_min += u64::from(value(o.qty, o.price).unwrap() < self.sim.m.min_trade);
                                self.tally.exits_evicting_own += u64::from(p.evicted.as_ref().is_some_and(|e| e.owner == key(k)));
                                self.tally.exits_after_eviction += u64::from(self.evicted_sells.contains(&(k, o.kind.code())));
                            }
                        }
                        if let Some(e) = &p.evicted {
                            self.tally.evictions += 1;
                            self.tally.seed_evictions += u64::from(e.id == SEED_ID);
                            if !e.kind.is_buy() {
                                self.evicted_sells.push((ix(&e.owner), e.kind.code()));
                            }
                            ended.push(self.ended_j(e, EndReason::Evicted));
                        }
                    }
                    Done::Cancelled(r, amount) => {
                        paid = *amount;
                        self.tally.seed_cancels += u64::from(r.id == SEED_ID);
                        ended.push(self.ended_j(r, EndReason::Cancelled));
                    }
                    Done::Withdrew(amount) => paid = *amount,
                    Done::MarketCancelled => {}
                    Done::Halted => self.tally.halts += 1,
                    Done::Closed(back) => {
                        for r in back {
                            ended.push(self.ended_j(r, EndReason::Closed));
                        }
                    }
                }
                "ok".to_string()
            }
        };
        fields.extend([
            ("result", s(result)),
            ("id", s(id)),
            ("fills", J::A(fills)),
            ("pulled", s(pulled)),
            ("paid", s(paid)),
            ("rested", s(rested)),
            ("lock", s(lock)),
            ("outcome", s(outcome)),
            ("ended", J::A(ended)),
        ]);
        self.push(fields);
        res
    }

    fn place(&mut self, k: usize, o: NewOrder) -> Result<Placed, BookError> {
        match self.op(Op::Place(k, o)) {
            Ok(Done::Placed(p)) => Ok(p),
            Ok(_) => unreachable!(),
            Err(e) => Err(e),
        }
    }

    fn ok(&mut self, k: usize, o: NewOrder) -> Placed {
        self.place(k, o).unwrap_or_else(|e| panic!("{}: {e:?}", self.name))
    }

    fn refused(&mut self, op: Op, want: BookError) {
        assert_eq!(self.op(op).err(), Some(want), "{}", self.name);
    }

    /// The close (if not yet run), then every settlement the market allows.
    fn finish(mut self) -> J {
        if self.sim.before_close || self.sim.book.slots.iter().any(|s| s.kind != 0) {
            self.op(Op::Close).unwrap();
        }
        let mut settlements = Vec::new();
        for ending in [Ending::Yes, Ending::No, Ending::Void] {
            let Ok(st) = self.sim.settle(ending) else {
                assert!(self.sim.m.status == Status::Voided);
                continue;
            };
            assert_eq!(st.total, self.sim.vault, "{}: R11.6", self.name);
            if ending == Ending::Void {
                self.tally.voids[(st.rule == "half") as usize] += 1;
            }
            let payouts = (0..self.names.len()).map(|k| J::O(vec![("key", s(self.names[k])), ("amount", s(st.payouts[k]))])).collect();
            settlements.push(line(vec![
                ("ending", s(ending.name())),
                ("rule", s(st.rule)),
                ("payouts", J::A(payouts)),
                ("leg_sigma", s(st.legs.sigma)),
                ("leg_author", s(st.legs.author)),
                ("leg_creator", s(st.legs.creator)),
                ("total", s(st.total)),
            ]));
        }
        let m = &self.sim.m;
        let c = &self.sim.cfg;
        J::O(vec![
            ("name", s(self.name)),
            ("about", s(self.about)),
            ("rates", s(rates_name(m.rates))),
            ("rake_bps", s(m.rates.rake_bps)),
            ("author_bps", s(m.rates.author_bps)),
            ("creator_bps", s(m.rates.creator_bps)),
            ("author", s(self.key(&m.author))),
            ("creator", s(self.key(&m.creator))),
            ("keys", strs(self.names.iter())),
            ("sells", J::B(m.sells)),
            ("side_cap", s(m.side_cap)),
            ("fill_cap", s(m.fill_cap)),
            ("min_trade", s(m.min_trade)),
            ("min_seed", s(c.min_seed)),
            ("max_seed", s(c.max_seed)),
            ("rate_max", s(m.rate_max)),
            ("rate_window", s(m.rate_window)),
            ("closes_at", s(CLOSES_AT)),
            ("steps", J::A(self.steps)),
            ("settlements", J::A(settlements)),
        ])
    }
}

use Kind::{BuyNo, BuyYes, SellNo, SellYes};
use Tif::{Gtc, Ioc};

const WORKED: [&str; 7] = ["author", "t1", "t2", "t3", "t4", "t5", "t6"];

/// Each key's net over the market for one ending, as the spec's tables count
/// it: what the ending pays the key, plus everything paid to it before, less
/// everything pulled from it; the author's and the creator's legs are theirs.
/// Sigma's leg comes last, so the whole list sums to zero.
fn nets(sim: &Sim, ending: Ending) -> Vec<i64> {
    let st = sim.settle(ending).unwrap();
    let mut out: Vec<i64> = (0..sim.pos.len()).map(|k| (st.payouts[k] + sim.money_out[k]) as i64 - sim.money_in[k] as i64).collect();
    out[ix(&sim.m.author)] += st.legs.author as i64;
    out[ix(&sim.m.creator)] += st.legs.creator as i64;
    out.push(st.legs.sigma as i64);
    assert_eq!(out.iter().sum::<i64>(), 0, "the nets of {:?} sum to zero", ending);
    out
}

/// Cents to USDC units.
fn cents<const N: usize>(c: [i64; N]) -> [i64; N] {
    c.map(|c| c * 10_000)
}

fn worked_example(t: &mut Tally, sells: bool) -> J {
    let (name, about) = if sells {
        ("worked_example_sells", "The spec's worked example, continued with sells: after T5, T1 lists 100 YES at 54¢ and T6 takes them (NORMAL_YES). A share changed hands, so a void pays 50¢ a share; the rake stays collected and the legs are paid, as on a resolution.")
    } else {
        ("worked_example", "The spec's worked example: the author creates and seeds $1,050 at 50¢, 2,000 shares ($1,000 of value and its $50 fee); T1–T5 as in the table. The seed pays its rake on its fill. No share changes hands, so a void refunds what each key's fills cost, without the rake: the rake stays collected and the legs are paid, as on a resolution.")
    };
    let mut sc = Scenario::new(t, name, about, ON, &WORKED, 0, 1_050 * D, 50);
    sc.ok(1, order(BuyYes, 55, 400, Gtc));
    sc.ok(2, order(BuyNo, 50, 600, Gtc));
    sc.ok(3, order(BuyYes, 60, 500, Gtc));
    sc.ok(4, order(BuyNo, 45, 1_000, Gtc));
    sc.ok(5, order(BuyYes, 56, 300, Gtc));
    assert_eq!(sc.sim.book.slots[0].left, 1_800 * SH, "the seed was 2,000 shares");
    if sells {
        sc.ok(1, order(SellYes, 54, 100, Gtc));
        sc.ok(6, order(BuyYes, 54, 100, Gtc));
        assert_eq!(sc.sim.vault, 2_566_200_000, "the sells continuation's vault before the close");
    } else {
        assert_eq!(sc.sim.vault, 2_509_500_000, "the worked example's vault before the close");
    }
    sc.op(Op::Close).unwrap();
    // The spec's printed nets: the author, T1–T5 (and T6), then Sigma.
    let (yes, no, void) = (nets(&sc.sim, Ending::Yes), nets(&sc.sim, Ending::No), nets(&sc.sim, Ending::Void));
    if sells {
        assert_eq!([yes[6], yes[1], yes[0]], cents([4_330, 12_300, 12_408]), "the sells continuation if YES");
        assert_eq!([no[6], no[1], no[0]], cents([-5_670, -17_700, -7_592]), "the sells continuation if NO");
        assert_eq!(void[..], cents([2_408, -2_700, 600, -6_500, 4_825, -2_325, -670, 4_362]), "the sells continuation's void");
    } else {
        assert_eq!(yes[..], cents([12_300, 16_900, -29_400, 18_500, -35_175, 12_675, 0, 4_200]), "the worked example if YES");
        assert_eq!(no[..], cents([-7_700, -23_100, 30_600, -31_500, 44_825, -17_325, 0, 4_200]), "the worked example if NO");
        assert_eq!(void[..], cents([2_300, -1_100, -1_400, -1_500, -1_675, -825, 0, 4_200]), "the worked example's void");
    }
    sc.finish()
}

fn named(t: &mut Tally) -> Vec<J> {
    let mut out = vec![worked_example(t, false), worked_example(t, true)];
    let keys4 = ["author", "t1", "t2", "t3"];
    let keys5 = ["author", "creator", "t1", "t2", "t3"];
    let on = ON;

    let sc = Scenario::new(t, "open_seed_only", "Nothing trades. A $250 seed at 50¢ is 476.19 shares: their lock is $249.99975 and the 250 units over are never taken. The close gives the lock back as credit, and every ending pays it out.", on, &keys4, 0, 250 * D, 50);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "yes_bid_at_open_then_no", "A YES bid above the seed rests at the open (nothing is offered), and a later NO buy fills it (MINT at the bid's 60).", on, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 100, Gtc));
    sc.ok(2, order(BuyNo, 40, 100, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "time_priority_equal_price", "T1 bids 50¢ behind the seed: a NO buy of 300 fills the older seed's 200 first, then T1.", on, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 50, 100, Gtc));
    sc.ok(2, order(BuyNo, 50, 300, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "price_improvement", "Makers trade at their own limit and takers keep the difference, on both sides: a NO taker at 45¢ pays 40¢ against a 60¢ bid, and a YES taker at 58¢ pays 55¢ against a 45¢ NO.", on, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 100, Gtc));
    sc.ok(2, order(BuyNo, 45, 100, Gtc));
    sc.ok(3, order(BuyNo, 45, 100, Gtc));
    sc.ok(1, order(BuyYes, 58, 100, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "partial_fill_then_rest", "A YES taker fills 100 of 300 against a resting NO, then rests 200 at its own 56¢ with the lock on V = $55; a later NO fills it to a zero lock.", on, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 45, 100, Gtc));
    sc.ok(2, order(BuyYes, 56, 300, Gtc));
    sc.ok(3, order(BuyNo, 44, 200, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ioc", "IOC: one that crosses nothing (ioc, an id and no money), one filled in part (ioc, the rest never taken), one filled whole (filled), and one stopped at the cap (fill_cap).", Cfg { fill_cap: 2, ..on }, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 45, 100, Ioc));
    sc.ok(2, order(BuyNo, 45, 100, Gtc));
    sc.ok(1, order(BuyYes, 56, 150, Ioc));
    sc.ok(2, order(BuyNo, 45, 100, Gtc));
    sc.ok(1, order(BuyYes, 55, 60, Ioc));
    sc.ok(2, order(BuyNo, 44, 50, Gtc));
    sc.ok(3, order(BuyNo, 43, 50, Gtc));
    sc.ok(1, order(BuyYes, 60, 200, Ioc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "fill_cap_reached_with_nothing_crossing", "fill_cap 1: one BUY_NO 45¢ for 100 rests; a BUY_YES 55¢ GTC for 200 fills 100, finds nothing else crossing, and rests 100: $115.50 pulled. Then, with two asks resting, the same order stops at the cap and the rest is never taken.", Cfg { fill_cap: 1, ..on }, &keys4, 0, 1_050 * D, 50);
    sc.ok(1, order(BuyNo, 45, 100, Gtc));
    let p = sc.ok(2, order(BuyYes, 55, 200, Gtc));
    assert_eq!((p.fills.len(), p.rested, p.pulled), (1, 100 * SH, 115_500_000));
    sc.ok(1, order(BuyNo, 45, 100, Gtc));
    sc.ok(1, order(BuyNo, 45, 100, Gtc));
    sc.ok(3, order(BuyNo, 44, 100, Gtc));
    let p = sc.ok(2, order(BuyYes, 57, 200, Gtc));
    assert_eq!(p.outcome, Outcome::FillCap);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_side_bids", "side_cap 2 on the bids, the seed an order like any other. The victim is the newest order at the worst level: a bid at the seed's own 50¢ is not better (book_full); 51¢ evicts the seed, whose lock is credited to the author; a key evicts its own older order; then T1's 52¢ goes. The author withdraws the seed's credit.", Cfg { side_cap: 2, ..on }, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 52, 10, Gtc));
    assert_eq!(sc.ok(2, order(BuyYes, 50, 10, Gtc)).outcome, Outcome::BookFull);
    assert_eq!(sc.ok(2, order(BuyYes, 51, 10, Gtc)).evicted.map(|e| e.id), Some(SEED_ID));
    assert_eq!(sc.ok(2, order(BuyYes, 53, 10, Gtc)).evicted.map(|e| e.id), Some(4));
    assert_eq!(sc.ok(3, order(BuyYes, 54, 10, Gtc)).evicted.map(|e| e.id), Some(2));
    sc.op(Op::Withdraw(0)).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_side_asks", "side_cap 2 on the asks, where lower is better. A NO buy at 46¢ (x 54) evicts the order at the highest x (60); then a NO buy at x 55 equals the victim's price, which is not better (book_full), and one at x 56 is worse.", Cfg { side_cap: 2, ..on }, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 40, 10, Gtc));
    sc.ok(2, order(BuyNo, 45, 10, Gtc));
    let p = sc.ok(3, order(BuyNo, 46, 10, Gtc));
    assert_eq!(p.evicted.map(|e| e.id), Some(2));
    assert_eq!(sc.ok(3, order(BuyNo, 45, 10, Gtc)).outcome, Outcome::BookFull);
    assert_eq!(sc.ok(1, order(BuyNo, 44, 10, Gtc)).outcome, Outcome::BookFull);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "seed_evicted_from_a_full_side", "side_cap 1: the bid side holds only the seed, and a better bid pushes it out; an equal one is then book_full.", Cfg { side_cap: 1, ..on }, &keys4, 0, 105 * D, 50);
    assert_eq!(sc.ok(1, order(BuyYes, 60, 10, Gtc)).evicted.map(|e| e.id), Some(SEED_ID));
    assert_eq!(sc.ok(2, order(BuyYes, 60, 10, Gtc)).outcome, Outcome::BookFull);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "author_trades_no", "No key is carved out. The author (also the creator) buys NO, after its first NO bid at 50¢ fails SelfTrade against its own seed; T1's YES fills it (MINT); the author then sells NO to T2 (NORMAL_NO).", on, &keys4, 0, 105 * D, 50);
    sc.refused(Op::Place(0, order(BuyNo, 50, 10, Gtc)), BookError::SelfTrade);
    sc.ok(0, order(BuyNo, 45, 20, Gtc));
    sc.ok(1, order(BuyYes, 60, 20, Gtc));
    sc.ok(2, order(BuyNo, 44, 10, Gtc));
    let p = sc.ok(0, order(SellNo, 44, 10, Gtc));
    assert_eq!(p.fills[0].fill_type, FillType::NormalNo);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "seed_rake_and_cancel", "The creator is not the author (legs 3/1/1). The seed pays its rake on its fill like any buy, and the creator cancels it like any order: the rest of its lock, $84, comes back at once.", on, &keys5, 1, 105 * D, 50);
    let f = sc.ok(2, order(BuyNo, 50, 40, Gtc)).fills[0];
    assert_eq!((f.maker_id, f.maker_rake), (SEED_ID, D));
    sc.refused(Op::Cancel(0, SEED_ID), BookError::NotOrderOwner);
    sc.op(Op::Cancel(1, SEED_ID)).unwrap();
    sc.ok(3, order(BuyYes, 55, 10, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "self_trade", "fill_cap 1. T2 takes T1's ask and is stopped at the cap before reaching its own order (no SelfTrade). Then its own ask is the best: the whole instruction fails, changing nothing and using no id.", Cfg { fill_cap: 1, ..on }, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 45, 10, Gtc));
    sc.ok(2, order(BuyNo, 44, 10, Gtc));
    sc.ok(2, order(BuyYes, 60, 20, Gtc));
    sc.refused(Op::Place(2, order(BuyYes, 60, 5, Gtc)), BookError::SelfTrade);
    sc.ok(3, order(BuyYes, 60, 5, Gtc));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "refusals_sells_off", "A market created with sells off. Every R3 refusal it can give, in the rules' order; the author and the creator pass the same checks as anyone (both buy NO). Then TradingClosed after the close.", Cfg { sells: false, ..ON }, &keys5, 1, 105 * D, 50);
    sc.refused(Op::Place(2, NewOrder { kind: SellNo, price: 0, qty: 0, tif: Gtc }), BookError::PriceOutOfRange);
    sc.refused(Op::Place(2, order(BuyYes, 100, 10, Gtc)), BookError::PriceOutOfRange);
    sc.refused(Op::Place(2, NewOrder { kind: SellNo, price: 50, qty: 0, tif: Gtc }), BookError::BadQuantity);
    sc.refused(Op::Place(2, NewOrder { kind: BuyYes, price: 50, qty: 10 * SH + 1, tif: Gtc }), BookError::BadQuantity);
    sc.refused(Op::Place(2, NewOrder { kind: BuyYes, price: 50, qty: MAX_QTY + LOT, tif: Gtc }), BookError::BadQuantity);
    sc.refused(Op::Place(2, NewOrder { kind: SellYes, price: 50, qty: LOT, tif: Gtc }), BookError::SellsClosed);
    sc.refused(Op::Place(2, NewOrder { kind: BuyNo, price: 50, qty: 199 * LOT, tif: Gtc }), BookError::BelowMinimum);
    sc.ok(0, NewOrder { kind: BuyNo, price: 50, qty: 200 * LOT, tif: Gtc });
    sc.ok(1, order(BuyNo, 40, 10, Gtc));
    sc.op(Op::Close).unwrap();
    sc.refused(Op::Place(3, order(BuyYes, 50, 10, Gtc)), BookError::TradingClosed);
    sc.refused(Op::Cancel(1, 3), BookError::TradingClosed);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "refusals_sells_on", "With sells on: NotEnoughShares counts free shares only (shares in a resting sell are not free), for the author and the creator as for anyone.", on, &keys5, 1, 105 * D, 50);
    sc.refused(Op::Place(2, order(SellYes, 50, 10, Gtc)), BookError::NotEnoughShares);
    sc.ok(2, order(BuyYes, 55, 20, Gtc));
    sc.ok(3, order(BuyNo, 45, 20, Gtc));
    sc.ok(2, order(SellYes, 60, 15, Gtc));
    sc.refused(Op::Place(2, order(SellYes, 60, 10, Gtc)), BookError::NotEnoughShares);
    sc.ok(2, order(SellYes, 60, 5, Gtc));
    sc.refused(Op::Place(0, order(SellNo, 50, 10, Gtc)), BookError::NotEnoughShares);
    sc.refused(Op::Place(1, order(SellNo, 50, 10, Gtc)), BookError::NotEnoughShares);
    sc.refused(Op::Place(3, order(SellNo, 50, 21, Gtc)), BookError::NotEnoughShares);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "cancels", "cancel pays a buy's lock back at once and returns a sell's shares; fills already made stand. Refusals in order: NotResting (never existed, filled, already cancelled), NotOrderOwner (the seed included), then TradingClosed after the close.", on, &keys5, 1, 105 * D, 50);
    let a = sc.ok(2, order(BuyYes, 55, 30, Gtc));
    sc.ok(3, order(BuyNo, 45, 10, Gtc));
    let b = sc.ok(2, order(SellYes, 70, 10, Gtc));
    sc.refused(Op::Cancel(2, 99), BookError::NotResting);
    sc.refused(Op::Cancel(3, 3), BookError::NotResting);
    sc.refused(Op::Cancel(3, a.id), BookError::NotOrderOwner);
    sc.refused(Op::Cancel(2, SEED_ID), BookError::NotOrderOwner);
    sc.op(Op::Cancel(2, a.id)).unwrap();
    sc.op(Op::Cancel(2, b.id)).unwrap();
    sc.refused(Op::Cancel(2, a.id), BookError::NotResting);
    sc.ok(4, order(BuyYes, 52, 10, Gtc));
    sc.op(Op::Close).unwrap();
    sc.refused(Op::Cancel(4, 7), BookError::TradingClosed);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "cancel_market", "The creator cancels before any fill: the market ends voided (reason 3). Orders after it are TradingClosed; the close crank gives back the seed and the resting orders, and the void pays them. NotCreator first; MarketNotOpen once cancelled.", on, &keys5, 1, 105 * D, 50);
    sc.ok(2, order(BuyYes, 45, 10, Gtc));
    sc.ok(3, order(BuyNo, 40, 10, Gtc));
    sc.refused(Op::CancelMarket(0), BookError::NotCreator);
    sc.op(Op::CancelMarket(1)).unwrap();
    sc.refused(Op::CancelMarket(1), BookError::MarketNotOpen);
    sc.refused(Op::CancelMarket(0), BookError::MarketNotOpen);
    sc.refused(Op::Place(2, order(BuyYes, 50, 10, Gtc)), BookError::TradingClosed);
    sc.refused(Op::Cancel(2, 2), BookError::TradingClosed);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "cancel_market_after_a_fill", "Once anything has filled, cancel_market is MarketTraded for the creator; a key other than the creator gets NotCreator first.", on, &keys5, 1, 105 * D, 50);
    sc.ok(2, order(BuyNo, 50, 10, Gtc));
    sc.refused(Op::CancelMarket(0), BookError::NotCreator);
    sc.refused(Op::CancelMarket(1), BookError::MarketTraded);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "cancel_market_after_the_close", "An untraded market: the close returns every resting order as credit, the creator then cancels the market (the trading close does not end cancel_market), and the void refunds the credit.", on, &keys5, 1, 105 * D, 50);
    sc.ok(2, order(BuyYes, 45, 10, Gtc));
    sc.ok(3, order(BuyNo, 40, 10, Gtc));
    sc.op(Op::Close).unwrap();
    sc.op(Op::CancelMarket(1)).unwrap();
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "creator_buys_no_author_sells_no", "A market someone else opened (legs 3/1/1): the creator's key buys NO, the author's key buys NO and then sells it (NORMAL_NO).", on, &keys5, 1, 105 * D, 50);
    sc.ok(1, order(BuyNo, 45, 20, Gtc));
    let f = sc.ok(2, order(BuyYes, 55, 20, Gtc)).fills[0];
    assert_eq!((f.maker, f.fill_type), (key(1), FillType::Mint));
    sc.ok(0, order(BuyNo, 40, 10, Gtc));
    sc.ok(3, order(BuyYes, 60, 10, Gtc));
    sc.ok(4, order(BuyNo, 42, 10, Gtc));
    let p = sc.ok(0, order(SellNo, 42, 10, Gtc));
    assert_eq!(p.fills[0].fill_type, FillType::NormalNo);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "seed_and_a_newer_order_at_the_worst_level", "side_cap 2: the seed and a newer bid share the worst level, 50¢. A better bid evicts the newer one; the seed goes only when it is alone at its level.", Cfg { side_cap: 2, ..on }, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 50, 10, Gtc));
    assert_eq!(sc.ok(2, order(BuyYes, 51, 10, Gtc)).evicted.map(|e| e.id), Some(2));
    assert_eq!(sc.ok(3, order(BuyYes, 52, 10, Gtc)).evicted.map(|e| e.id), Some(SEED_ID));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "self_trade_behind_another_key", "T2's own ask rests behind T1's at the crossing level, 55. A YES buy that T1's order fills whole never reaches T2's own; one that would reach it fails SelfTrade, changing nothing; a third key fills both.", on, &keys4, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 45, 10, Gtc));
    sc.ok(2, order(BuyNo, 45, 10, Gtc));
    assert_eq!(sc.ok(2, order(BuyYes, 55, 5, Gtc)).outcome, Outcome::Filled);
    sc.refused(Op::Place(2, order(BuyYes, 55, 10, Gtc)), BookError::SelfTrade);
    assert_eq!(sc.ok(3, order(BuyYes, 55, 10, Gtc)).fills.len(), 2);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "cancel_ended_order", "An order that has ended (filled by a taker) is NotResting for any key: its owner, and another key, which does not get NotOrderOwner.", on, &keys4, 0, 105 * D, 50);
    let m = sc.ok(1, order(BuyNo, 45, 10, Gtc));
    sc.ok(2, order(BuyYes, 55, 10, Gtc));
    sc.refused(Op::Cancel(3, m.id), BookError::NotResting);
    sc.refused(Op::Cancel(1, m.id), BookError::NotResting);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "four_fill_types", "Sells on, creator not the author (legs 3/1/1): MINT, then NORMAL_YES, NORMAL_NO and MERGE, with each seller paid or credited.", on, &keys5, 1, 105 * D, 50);
    sc.ok(2, order(BuyYes, 60, 100, Gtc));
    sc.ok(3, order(BuyNo, 40, 100, Gtc));
    sc.ok(2, order(SellYes, 65, 40, Gtc));
    sc.ok(4, order(BuyYes, 66, 40, Gtc));
    sc.ok(3, order(SellNo, 38, 30, Gtc));
    sc.ok(4, order(BuyNo, 39, 30, Gtc));
    sc.ok(2, order(SellYes, 62, 20, Gtc));
    sc.ok(4, order(SellNo, 30, 20, Gtc));
    sc.op(Op::Withdraw(2)).unwrap();
    sc.op(Op::Withdraw(3)).unwrap();
    out.push(sc.finish());

    out
}

/// Random markets: small caps so the edges come often, sells on and off, half
/// of them opened by a creator who is not the author.
fn random_scenarios(t: &mut Tally) -> Vec<J> {
    const NAMES: [&str; 6] = ["author", "creator", "t1", "t2", "t3", "t4"];
    const SOLO: [&str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    let mut g = Mix(0xB00C_5EED);
    let mut out = Vec::new();
    for i in 0..200 {
        let cfg = Cfg {
            sells: i % 2 == 0,
            side_cap: 1 + g.below(4) as u16,
            fill_cap: 1 + g.below(3) as u8,
            ..ON
        };
        let creator = if (i / 2) % 2 == 0 { 0 } else { 1 };
        let keys = 4 + g.below(2) as usize;
        let names: &[&'static str] = if creator == 1 { &NAMES[..keys] } else { &SOLO[..keys] };
        let amount = 100 * D + g.below(900 * D);
        let price = 40 + g.below(21) as u8;
        let name: &'static str = Box::leak(format!("random_{i:03}").into_boxed_str());
        t.creators_not_author += u64::from(creator != 0);
        let mut sc = Scenario::new(t, name, "Random: about 40 steps from a seeded generator, then the close.", cfg, names, creator, amount, price);
        for _ in 0..40 {
            let op = random_op(&mut g, &sc.sim);
            let _ = sc.op(op);
        }
        out.push(sc.finish());
    }
    out
}

fn generate() -> String {
    let mut t = Tally::default();
    let mut scenarios: Vec<J> = named(&mut t).into_iter().chain(edges(&mut t)).chain(third(&mut t)).collect();
    let before = (t.seed_cancels, t.seed_evictions, t.party_no_orders);
    scenarios.extend(random_scenarios(&mut t));
    // The random scenarios themselves include creators other than the author,
    // NO orders from the author's and creator's keys, and the seed being
    // cancelled and evicted.
    assert!(
        t.creators_not_author > 0 && t.seed_cancels > before.0 && t.seed_evictions > before.1 && t.party_no_orders > before.2,
        "random coverage: creators {}, seed cancels {}→{}, seed evictions {}→{}, author/creator NO orders {}→{}",
        t.creators_not_author, before.0, t.seed_cancels, before.1, t.seed_evictions, before.2, t.party_no_orders
    );
    // The second build round (2026-12-12): its hand-written cases, then the
    // random second set, after the first 200 so that none of them moves.
    scenarios.extend(second_round(&mut t));
    let counted = |t: &Tally| {
        let r = |e: &str| t.refusals.get(e).copied().unwrap_or(0);
        [t.halts, t.halt_switches, t.full_exits_under_min, t.exits_refused_resting, t.partials_refused, t.window_restarts, t.clocked_steps, r("RateLimited"), r("FeedHalted"), r("SellsClosed")]
    };
    let first = counted(&t);
    scenarios.extend(random_second_set(&mut t));
    // The random second set itself halts, switches voids, runs the clock and
    // R12, and sells under $1: full exits, whole free balances refused beside
    // a resting sell of their side, and refused parts.
    let floors: [(&str, u64); 10] = [
        ("halts", 20),
        ("halt switches", 2),
        ("full exits under $1", 10),
        ("whole free balances refused beside a resting sell", 10),
        ("parts under $1 refused", 30),
        ("window restarts", 200),
        ("steps after t 0", 1_000),
        ("RateLimited", 30),
        ("FeedHalted", 50),
        ("SellsClosed", 20),
    ];
    for ((after, before), (what, floor)) in counted(&t).into_iter().zip(first).zip(floors) {
        assert!(after - before >= floor, "the random second set: {} {what}, under its floor {floor}", after - before);
    }
    // The third build round (2026-12-12, coverage only): its hand-written
    // cases, after the random second set, so that none of the 304 before them
    // moves. Each new counter has a floor for what these cases add, and the
    // BelowMinimum sells of more than the free balance one for the whole file.
    let third_counted = |t: &Tally| [t.over_free_refused, t.two_small_sells_states, t.exits_after_eviction, t.exits_evicting_own, t.halted_while_limited];
    let before_third = third_counted(&t);
    scenarios.extend(third_round(&mut t));
    let third_floors: [(&str, u64); 5] = [
        ("BelowMinimum sells of more than the free balance", 3),
        ("states with two sells under $1 on one side", 2),
        ("full exits after the key's sell was evicted", 1),
        ("full exits evicting the key's own order", 1),
        ("FeedHalted buys passing R3.3-R3.7 by rate-limited keys", 2),
    ];
    for ((after, before), (what, floor)) in third_counted(&t).into_iter().zip(before_third).zip(third_floors) {
        assert!(after - before >= floor, "the third round: {} {what}, under its floor {floor}", after - before);
    }
    assert!(t.over_free_refused >= 20, "BelowMinimum sells of more than the free balance: {} in the file, under its floor 20", t.over_free_refused);
    // The fourth build round (2026-12-12, coverage only): R3.6 read from the
    // book, not from a record kept beside it. Appended after the third round,
    // so that none of the 309 before them moves. Each case asserts its own
    // steps; these floors are what the four add to the existing counters.
    let fourth_counted = |t: &Tally| [t.exits_refused_resting, t.refusals.get("SelfTrade").copied().unwrap_or(0), t.full_exits];
    let before_fourth = fourth_counted(&t);
    scenarios.extend(fourth_round(&mut t));
    let fourth_floors: [(&str, u64); 3] = [
        ("whole free balances under $1 refused beside a resting sell of their side", 3),
        ("SelfTrade refusals", 1),
        ("full exits", 4),
    ];
    for ((after, before), (what, floor)) in fourth_counted(&t).into_iter().zip(before_fourth).zip(fourth_floors) {
        assert!(after - before >= floor, "the fourth round: {} {what}, under its floor {floor}", after - before);
    }
    let defaults = Cfg::DEFAULT;
    let count = |xs: &[u64], names: &[&str]| J::O(names.iter().zip(xs).map(|(n, x)| (leak(n), s(x))).collect());
    let doc = J::O(vec![
        (
            "about",
            J::O(vec![
                ("generated_by", s("programs/prediction-escrow/src/book_vectors.rs, from book.rs (the Solana escrow's engine)")),
                ("regenerate", s("THESIS_BOOK_VECTORS=write cargo test -p prediction-escrow --lib book_vectors")),
                ("spec", s("THESIS-BOOK-SPEC.md (2026-12-11, revised for the founder's second decision: sells on, the seed an ordinary order, no key carved out; his third: rate limits, full exits, the feed halt, the void's rake; the second build round of 2026-12-12, after his fourth, \"No, keep exits\": a full exit is the whole balance of its side, and the file pins the halt's switch; and the third and fourth rounds, the same day: coverage only, no rule changes): rules R1-R12, \"The feed halt\" and \"The shared file\"")),
                ("units", s("USDC base units, $1 = 1000000; share units, one share = 1000000, LOT = 10000. Every integer is a decimal string.")),
                ("keys", s("Keys are names. \"author\" always; \"creator\" when someone else opens the market, otherwise the author is the creator.")),
                ("errors", s("Refusals by name: TradingClosed, FeedHalted, PriceOutOfRange, BadQuantity, SellsClosed, BelowMinimum, NotEnoughShares, RateLimited (R3's order), SelfTrade, NotResting, NotOrderOwner (and RateLimited: R8's order), MarketNotOpen, NotCreator, MarketTraded, SeedOutOfRange. A refusal changes nothing, uses no order id and is not counted by R12. No key is treated differently: the author and the creator trade both sides, and the seed is an ordinary order.")),
                ("time", s("Every step carries t, whole seconds since the market's creation; the replays set the chain's clock to creation + t before the step, and t never decreases. Every market closes at closes_at (a scenario term, 86400 in all of them): the replays create theirs so (OP: a deadline 25 hours after creation with the close an hour before it; Solana: window_secs 90000, whose close lead is one hour). Trading steps are before closes_at; the close step of a market still open runs at closes_at itself (its t), and the steps after it keep that t. A market cancelled by cancel_market closes at once, at its own t. R12's windows run on t. The scenarios that do not test R12 run with rate_max 1000, so it never binds, and all of them but those that halt the feed run every trading step at t 0. The random second set (random2_*) runs the clock with small R12 limits.")),
                ("close", s("The close step runs the R9 crank to the end: every bid first (best level first, oldest first at a level), then every ask the same way. A buy's lock becomes credit; a sell's shares go back to its owner.")),
                ("halt", s("The halt step halts the scenario market's settlement feed from that step on (OP: disableFeed; Solana: the feed registry's flag). It is one-way. From it on every buy is FeedHalted; sells, full exits, cancels, resting orders, withdrawals, the close and every settlement go on. On a market still in refund mode, the first sale or MERGE after it sets any_transfer, so the void pays 50¢ a share (the founder, 2026-12-12: \"No, keep exits\").")),
                (
                    "schema",
                    J::O(vec![
                        ("value", s("q, p -> value = q * p / 100")),
                        ("rake.fills", s("rates, V (the order's value filled so far), v (this fill's value) -> r = Rk(V + v) - Rk(V), and its legs sigma, author, creator")),
                        ("rake.splits", s("rates, values (an order's fills in turn) -> rakes; total_rake == rk_total == Rk(total_value); the legs summed")),
                        ("lock", s("rates, left, p, V -> lock = value(left, p) + Rk(V + value(left, p)) - Rk(V), the seed's included")),
                        ("seed", s("rake_bps, amount, price, min_seed, max_seed (0 = no cap) -> result, qty (the most whole lots whose lock value + Rk(value) fits the amount; at 500 bps floor(amount / 105p) lots), pulled = that lock, kept = amount - pulled (never taken)")),
                        ("scenario", s("name, about, rates, rake_bps, author_bps, creator_bps, author, creator, keys, sells, side_cap, fill_cap, min_trade (at least the $1 floor; R3.6's full exits are exempt: a sell of exactly the key's free balance of a side while no sell of that side of the key's rests), min_seed, max_seed, rate_max and rate_window (R12), closes_at (seconds after creation), steps, settlements")),
                        ("step", s("op (create | place | cancel | cancel_market | withdraw | close | halt), t (seconds since creation), key (\"\" for the close and the halt), kind, price, qty, tif, amount (create), target (cancel's id); result (ok or the refusal); id (the order's id, 0 if none); fills; pulled (USDC from the key); paid (USDC to the key: a sell taker's proceeds, a cancelled buy's lock, a withdrawal); rested (quantity); lock (the rested buy's); outcome (filled | fill_cap | ioc | rest | book_full, or \"\"); ended (orders that left the book other than by a fill: reason evicted | cancelled | closed, with what they still held); state (after the step)")),
                        ("fill", s("maker_id, maker (key), maker_kind, type (MINT | NORMAL_YES | NORMAL_NO | MERGE), x (the maker's axis price), qty, maker_value, maker_rake, taker_value, taker_rake, maker_left (0: the maker left the book, filled)")),
                        ("state", s("status (open | voided), sets, leg_sigma, leg_author, leg_creator, any_fill, any_transfer, vault, next_id; bids and asks in priority order (best level first, oldest first at a level), each the tuple [x, id, key, kind, price, left, lock]; positions, one tuple per key in `keys` order: [key, yes, no, paid_value, rake_paid, credit, in, out, window_start, window_count], where yes and no are free shares (a resting sell's are in the book), in is USDC pulled from the key ever and out is USDC paid to it ever (proceeds, cancels, withdrawals), and window_start (in t's seconds) and window_count are R12's stored window: 0 and 0 until the key's first counted action (an accepted placement or cancel), and only such an action changes them")),
                        ("settlement", s("after the close: ending (YES | NO | VOID), rule (VOID: refund if no share ever changed hands, else half), payouts per key (credit included; on a void, paid_value under refund or (yes + no) / 2 under half, never any rake), the legs paid to their payees (on every ending: the rake is always collected), total == the vault. A market voided by cancel_market has the VOID ending only (no fill, so its legs are 0).")),
                        ("coverage", s("counts over every scenario, for information; the Solana replay checks steps, refusals and fills against what it runs. Each counter is defined as coverage.<name> here. Accepted means result ok. A key's free balance of a side is its YES or NO in the state before the step: shares resting in its own sells are not free.")),
                        ("coverage.steps", s("every step of every scenario, the create and the close steps included: the steps arrays' total length")),
                        ("coverage.fills", s("the fills of accepted placements, by type")),
                        ("coverage.outcomes", s("accepted placements, by outcome (the seed is posted by create and is not counted)")),
                        ("coverage.evictions", s("accepted placements that evicted an order (R6)")),
                        ("coverage.refusals", s("refused steps, by refusal name, every op included")),
                        ("coverage.voids", s("VOID settlements, by rule")),
                        ("coverage.seed_cancels", s("accepted cancels of the seed (order 1)")),
                        ("coverage.seed_evictions", s("evictions whose victim is the seed")),
                        ("coverage.author_or_creator_no_orders", s("accepted placements of BUY_NO or SELL_NO by the author's or the creator's key")),
                        ("coverage.random_creators_not_author", s("random scenarios (random_* and random2_*) opened by a creator other than the author")),
                        ("coverage.full_exits", s("accepted placements that are full exits (R3.6) on the book before them: a SELL_YES or SELL_NO of exactly the key's free balance of that side while no sell of that side of the key's rests, whatever its value")),
                        ("coverage.full_exits_under_min_trade", s("the full_exits worth under min_trade: value(qty, price) < min_trade")),
                        ("coverage.halts", s("halt steps")),
                        ("coverage.full_exits_refused_while_a_sell_rests", s("sells refused BelowMinimum for exactly the key's free balance of that side: a sell of that side of the key's rests, so they are not full exits")),
                        ("coverage.partial_sells_under_min_trade_refused", s("sells refused BelowMinimum for less than the key's free balance of that side")),
                        ("coverage.halt_switches", s("accepted steps on a market whose feed was halted before them, after which any_transfer is true where it was false before: the void switches to 50/50")),
                        ("coverage.window_restarts", s("accepted placements and cancels by a key whose stored R12 window had counted an action, after which the window's start differs: a new window opened at the action's own t")),
                        ("coverage.steps_after_t0", s("steps at t > 0, the close steps left out: placements, cancels, cancel_markets, withdrawals and halts, those after the close included (they keep its t); the create is at t 0")),
                        ("coverage.sells_over_the_free_balance_under_min_trade_refused", s("sells refused BelowMinimum for more than the key's free balance of that side, such as its free balance plus the shares resting in its sells of that side: R3.6 refuses them before R3.7's NotEnoughShares. With full_exits_refused_while_a_sell_rests and partial_sells_under_min_trade_refused, every sell refused BelowMinimum is counted exactly once")),
                        ("coverage.states_with_two_sells_under_min_trade_on_one_side", s("steps whose state has a key resting two or more sells of one kind (SELL_YES, or SELL_NO), each worth under min_trade at its own price and left: remainders of sells placed at min_trade or more (Risk 13)")),
                        ("coverage.full_exits_after_the_keys_sell_was_evicted", s("full_exits of a side by a key one of whose sells of that side was evicted earlier in the same scenario")),
                        ("coverage.full_exits_evicting_the_keys_own_order", s("full_exits that rested by evicting an order of the same key (R6)")),
                        ("coverage.feed_halted_buys_by_rate_limited_keys", s("buys refused FeedHalted that pass R3's checks 3-7 (the price, the quantity and min_trade; a buy always passes 5 and 7) by a key that R12 would also have refused at that t (its stored window not yet over, with its count at rate_max), so that with the feed live R3.8 would truly have refused them: R3.2 comes before R3.8")),
                    ]),
                ),
                (
                    "coverage",
                    J::O(vec![
                        ("steps", s(t.steps)),
                        ("fills", count(&t.fills, &["MINT", "NORMAL_YES", "NORMAL_NO", "MERGE"])),
                        ("outcomes", count(&t.outcomes, &["filled", "fill_cap", "ioc", "rest", "book_full"])),
                        ("evictions", s(t.evictions)),
                        ("refusals", J::O(t.refusals.iter().map(|(k, v)| (leak(k), s(v))).collect())),
                        ("voids", count(&t.voids, &["refund", "half"])),
                        ("seed_cancels", s(t.seed_cancels)),
                        ("seed_evictions", s(t.seed_evictions)),
                        ("author_or_creator_no_orders", s(t.party_no_orders)),
                        ("random_creators_not_author", s(t.creators_not_author)),
                        ("full_exits", s(t.full_exits)),
                        ("full_exits_under_min_trade", s(t.full_exits_under_min)),
                        ("halts", s(t.halts)),
                        ("full_exits_refused_while_a_sell_rests", s(t.exits_refused_resting)),
                        ("partial_sells_under_min_trade_refused", s(t.partials_refused)),
                        ("halt_switches", s(t.halt_switches)),
                        ("window_restarts", s(t.window_restarts)),
                        ("steps_after_t0", s(t.clocked_steps)),
                        ("sells_over_the_free_balance_under_min_trade_refused", s(t.over_free_refused)),
                        ("states_with_two_sells_under_min_trade_on_one_side", s(t.two_small_sells_states)),
                        ("full_exits_after_the_keys_sell_was_evicted", s(t.exits_after_eviction)),
                        ("full_exits_evicting_the_keys_own_order", s(t.exits_evicting_own)),
                        ("feed_halted_buys_by_rate_limited_keys", s(t.halted_while_limited)),
                    ]),
                ),
            ]),
        ),
        (
            "constants",
            J::O(vec![
                ("LOT", s(LOT)),
                ("MAX_QTY", s(MAX_QTY)),
                ("PRICE_MIN", s(PRICE_MIN)),
                ("PRICE_MAX", s(PRICE_MAX)),
                ("BPS", s(BPS)),
                ("SEED_ID", s(SEED_ID)),
                ("SIDE_CAP_MIN", s(SIDE_CAP_MIN)),
                ("SIDE_CAP_MAX", s(SIDE_CAP_MAX)),
                ("FILL_CAP_MIN", s(FILL_CAP_MIN)),
                ("FILL_CAP_MAX", s(FILL_CAP_MAX)),
                ("MIN_TRADE_FLOOR", s(MIN_TRADE_FLOOR)),
                ("RATE_MAX_MIN", s(RATE_MAX_MIN)),
                ("RATE_MAX_MAX", s(RATE_MAX_MAX)),
                ("RATE_WINDOW_MIN", s(RATE_WINDOW_MIN)),
                ("RATE_WINDOW_MAX", s(RATE_WINDOW_MAX)),
                ("rates", J::O(RATE_CASES.iter().map(|r| (rates_name(*r), rates_j(*r))).collect())),
                (
                    "defaults",
                    J::O(vec![
                        ("min_trade", s(defaults.min_trade)),
                        ("side_cap", s(defaults.side_cap)),
                        ("fill_cap", s(defaults.fill_cap)),
                        ("min_seed", s(defaults.min_seed)),
                        ("max_seed", s(defaults.max_seed)),
                        ("sells", J::B(defaults.sells)),
                        ("rate_max", s(defaults.rate_max)),
                        ("rate_window", s(defaults.rate_window)),
                    ]),
                ),
            ]),
        ),
        ("value", value_vectors()),
        ("rake", rake_vectors()),
        ("lock", lock_vectors()),
        ("seed", seed_vectors()),
        ("scenarios", J::A(scenarios)),
    ]);
    // Every refusal R3 and R8 name, and the seed's, appears somewhere.
    for e in ["TradingClosed", "FeedHalted", "PriceOutOfRange", "BadQuantity", "SellsClosed", "BelowMinimum", "NotEnoughShares", "RateLimited", "SelfTrade", "NotResting", "NotOrderOwner", "MarketNotOpen", "NotCreator", "MarketTraded"] {
        assert!(t.refusals.contains_key(e), "no scenario refuses with {e}");
    }
    assert!(t.fills.iter().all(|f| *f > 0) && t.outcomes.iter().all(|o| *o > 0) && t.evictions > 0 && t.voids.iter().all(|v| *v > 0));
    assert!(t.full_exits_under_min > 0 && t.halts > 0, "full exits under $1 {}, halts {}", t.full_exits_under_min, t.halts);
    // Every coverage counter is defined in about.schema (the third round).
    let about = field(&doc, "about").expect("about");
    let (Some(J::O(counters)), Some(schema)) = (field(about, "coverage"), field(about, "schema")) else {
        panic!("about.coverage and about.schema");
    };
    for (name, _) in counters {
        assert!(field(schema, &format!("coverage.{name}")).is_some(), "about.schema does not define coverage.{name}");
    }
    let mut out = String::new();
    pretty(&doc, 0, &mut out);
    out.push('\n');
    out
}

fn leak(x: &str) -> &'static str {
    Box::leak(x.to_string().into_boxed_str())
}

/// An object's field by name, looking through `L`.
fn field<'j>(j: &'j J, name: &str) -> Option<&'j J> {
    match j {
        J::O(fields) => fields.iter().find(|(k, _)| *k == name).map(|(_, v)| v),
        J::L(inner) => field(inner, name),
        _ => None,
    }
}

#[test]
fn the_vectors_file_is_book_rs_output() {
    let generated = generate();
    if std::env::var("THESIS_BOOK_VECTORS").as_deref() == Ok("write") {
        let path = std::path::Path::new(PATH);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, &generated).unwrap();
    }
    let on_disk = std::fs::read_to_string(PATH).unwrap_or_default();
    assert!(
        on_disk == generated,
        "test/vectors/thesis-book.json does not match book.rs. Regenerate it with \
         THESIS_BOOK_VECTORS=write cargo test -p prediction-escrow --lib book_vectors, then review the diff."
    );
}

/* ── edge cases: the bounds and the default caps, driven to their limits ── */

/// Named cases at the edges the hand-written and random scenarios do not
/// reach: MAX_QTY and one-lot orders at 1¢ and 99¢ through every fill type,
/// seeds at 1¢ and 99¢ at exactly min_seed and max_seed, a half void at the
/// largest size, the default fill_cap and side_cap and the compiled
/// fill_cap driven to their limits, and a cancel after the close by a key with
/// no orders.
fn edges(t: &mut Tally) -> Vec<J> {
    const K6: [&str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    const K6C: [&str; 6] = ["author", "creator", "t1", "t2", "t3", "t4"];
    const K4C: [&str; 4] = ["author", "creator", "t1", "t2"];
    const K4: [&str; 4] = ["author", "t1", "t2", "t3"];
    let on = ON;
    let raw = |kind, price, qty, tif| NewOrder { kind, price, qty, tif };
    let mut out = Vec::new();

    let mut sc = Scenario::new(t, "ext_fill_cap_8", "fill_cap 8, the default, at its limit. T1's nine NO asks sit one per level from x 51 to x 59; T2's YES bid at 60¢ fills eight and stops at the cap with x 59 still crossing (fill_cap). T3's eight asks at x 52: T2's bid at 52¢ fills all eight, finds nothing else crossing and rests the rest (rest, not fill_cap). T5's IOC takes T1's last ask and seven of T4's nine at x 60 and stops at the cap.", on, &K6, 0, 105 * D, 50);
    for p in (41..=49).rev() {
        sc.ok(1, order(BuyNo, p, 10, Gtc));
    }
    let p = sc.ok(2, order(BuyYes, 60, 100, Gtc));
    assert_eq!((p.fills.len(), p.outcome), (8, Outcome::FillCap));
    for _ in 0..8 {
        sc.ok(3, order(BuyNo, 48, 10, Gtc));
    }
    let p = sc.ok(2, order(BuyYes, 52, 100, Gtc));
    assert_eq!((p.fills.len(), p.outcome, p.rested), (8, Outcome::Rest, 20 * SH));
    for _ in 0..9 {
        sc.ok(4, order(BuyNo, 40, 5, Gtc));
    }
    let p = sc.ok(5, order(BuyYes, 61, 100, Ioc));
    assert_eq!((p.fills.len(), p.outcome), (8, Outcome::FillCap));
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_fill_cap_32", "fill_cap 32, the compiled maximum, at its limit. T1 posts 33 NO asks, one per level from x 51 to x 83; T2's YES bid at 90¢ fills 32 and stops at the cap with x 83 still crossing (fill_cap). T3's IOC takes the last (ioc); its GTC bid at 90¢ then finds nothing offered and rests.", Cfg { fill_cap: 32, ..on }, &K6, 0, 105 * D, 50);
    for p in (17..=49).rev() {
        sc.ok(1, order(BuyNo, p, 10, Gtc));
    }
    let p = sc.ok(2, order(BuyYes, 90, 400, Gtc));
    assert_eq!((p.fills.len(), p.outcome), (32, Outcome::FillCap));
    assert_eq!(sc.ok(3, order(BuyYes, 90, 20, Ioc)).outcome, Outcome::Ioc);
    assert_eq!(sc.ok(3, order(BuyYes, 90, 20, Gtc)).outcome, Outcome::Rest);
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_side_cap_64_full", "side_cap 64, the default and the bound, full on both sides. The bids: the seed, one at each x from 1 to 49 and 14 more at x 10; the asks: one at each x from 51 to 99 and 15 more at x 60. On a full side a tie with the worst level is book_full, and a better price evicts the newest order there: T1's bid at x 1, then T5's own newer bid at x 2, then T4's NO ask at x 99. A YES bid then fills against the best ask.", on, &K6, 0, 105 * D, 50);
    let who = [1usize, 2, 3, 4];
    let mut n = 0usize;
    for p in 1..=49u8 {
        sc.ok(who[n % 4], order(BuyYes, p, 100, Gtc));
        n += 1;
    }
    for _ in 0..14 {
        sc.ok(who[n % 4], order(BuyYes, 10, 100, Gtc));
        n += 1;
    }
    assert_eq!(sc.sim.book.head.count, [64, 0]);
    assert_eq!(sc.ok(5, order(BuyYes, 1, 100, Gtc)).outcome, Outcome::BookFull);
    assert_eq!(sc.ok(5, order(BuyYes, 2, 100, Gtc)).evicted.map(|e| (e.id, e.owner)), Some((2, key(1))));
    let tie = sc.ok(5, order(BuyYes, 2, 100, Gtc));
    assert_eq!(tie.outcome, Outcome::BookFull);
    assert_eq!(sc.ok(5, order(BuyYes, 3, 100, Gtc)).evicted.map(|e| (e.id, e.owner)), Some((66, key(5))));
    for p in 1..=49u8 {
        sc.ok(who[n % 4], order(BuyNo, p, 100, Gtc));
        n += 1;
    }
    for _ in 0..15 {
        sc.ok(who[n % 4], order(BuyNo, 40, 100, Gtc));
        n += 1;
    }
    assert_eq!(sc.sim.book.head.count, [64, 64]);
    assert_eq!(sc.ok(5, order(BuyNo, 1, 100, Gtc)).outcome, Outcome::BookFull);
    assert_eq!(sc.ok(5, order(BuyNo, 2, 100, Gtc)).evicted.map(|e| (e.id, e.owner)), Some((69, key(4))));
    let p = sc.ok(5, order(BuyYes, 55, 30, Gtc));
    assert_eq!((p.fills.len(), p.fills[0].x, p.outcome), (1, 51, Outcome::Filled));
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_max_qty", "MAX_QTY, 10^15 units (a billion shares), at 1¢ and 99¢. T1's YES bid at 1¢ for MAX_QTY rests; T2's NO buy at 99¢ for MAX_QTY fills the seed at x 50 and then T1 at x 1 (MINT). T1 lists all its YES at 99¢ and T3's MAX_QTY bid at 99¢ takes them (NORMAL_YES) and rests the rest. A share changed hands, so the void pays half, at the largest size, and no rake back: T2's MAX_QTY NO is paid 5 x 10^14.", on, &K6, 0, 105 * D, 50);
    sc.ok(1, raw(BuyYes, 1, MAX_QTY, Gtc));
    let p = sc.ok(2, raw(BuyNo, 99, MAX_QTY, Gtc));
    assert_eq!(p.fills.iter().map(|f| (f.fill_type, f.x)).collect::<Vec<_>>(), vec![(FillType::Mint, 50), (FillType::Mint, 1)]);
    assert_eq!(p.outcome, Outcome::Filled);
    sc.ok(1, raw(SellYes, 99, MAX_QTY - 200 * SH, Gtc));
    let p = sc.ok(3, raw(BuyYes, 99, MAX_QTY, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].qty, p.outcome), (FillType::NormalYes, MAX_QTY - 200 * SH, Outcome::Rest));
    sc.op(Op::Close).unwrap();
    // R10: half of T2's 10^15 NO, its credit 0, and none of its rake.
    let void = sc.sim.settle(Ending::Void).unwrap();
    assert_eq!((void.rule, void.payouts[2]), ("half", MAX_QTY / 2));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_max_qty_all_types", "MAX_QTY at 1¢ and 99¢ through all four fill types. With no seed cap (max_seed 0), the seed is MAX_QTY at 99¢; T1's NO at 1¢ fills it (MINT at x 99). The author offers that YES at 1¢ and T2's 99¢ bid takes it (NORMAL_YES at x 1); T1 lists its NO at 99¢ and T2 offers the YES at 1¢ into it (MERGE at x 1). Then MINT, NORMAL_NO and NORMAL_YES at x 99, with credits withdrawn between, all at MAX_QTY.", Cfg { max_seed: 0, ..on }, &K6, 0, 1_039_500_000_000_000, 99);
    assert_eq!(sc.sim.book.slots[0].left, MAX_QTY, "the seed is MAX_QTY");
    sc.ok(1, raw(BuyNo, 1, MAX_QTY, Gtc));
    sc.ok(0, raw(SellYes, 1, MAX_QTY, Gtc));
    sc.ok(2, raw(BuyYes, 99, MAX_QTY, Gtc));
    sc.ok(1, raw(SellNo, 99, MAX_QTY, Gtc));
    sc.ok(2, raw(SellYes, 1, MAX_QTY, Gtc));
    sc.ok(3, raw(BuyYes, 99, MAX_QTY, Gtc));
    sc.ok(4, raw(BuyNo, 50, MAX_QTY, Gtc));
    sc.ok(4, raw(SellNo, 1, MAX_QTY, Gtc));
    sc.ok(5, raw(BuyNo, 99, MAX_QTY, Gtc));
    sc.op(Op::Withdraw(0)).unwrap();
    sc.op(Op::Withdraw(1)).unwrap();
    sc.ok(3, raw(SellYes, 99, MAX_QTY, Gtc));
    sc.ok(0, raw(BuyYes, 99, MAX_QTY, Gtc));
    out.push(sc.finish());

    // min_trade is at least $1 now (the compiled floor), so a one-lot order is
    // accepted only as a full exit (R3.6), and a one-lot buy fills only as a
    // remainder.
    let mut sc = Scenario::new(t, "ext_one_lot_full_exits", "One lot (0.01 share) at 1¢ and 99¢ through all four fill types, with min_trade $1 and legs 3/1/1 on rakes of a few units. T1's YES bid at 99¢ fills but for one lot, which T3's IOC NO buy at 1¢ takes (MINT at x 99). T1 sells all but one lot into the seed, then lists its last lot at 99¢ (a full exit: it rests), and T3's one lot of NO at 1¢ takes it (MERGE at x 99). T2 sells all but one lot of NO into T4's NO bid at 2¢, then its last lot at 99¢ (IOC, nothing crosses) and at 1¢ (NORMAL_NO against T4's last lot). The creator lists all but one lot of the seed's YES at 99¢, the author takes it, the creator cancels the seed and sells its last lot at 1¢ into the author's last lot (NORMAL_YES at x 99). A one-lot sell that is not a whole balance is BelowMinimum, before NotEnoughShares.", on, &K6C, 1, 100 * D, 50);
    sc.ok(2, raw(BuyYes, 99, 10_001 * LOT, Gtc));
    assert_eq!(sc.ok(3, order(BuyNo, 1, 100, Gtc)).outcome, Outcome::Filled);
    let p = sc.ok(4, order(BuyNo, 1, 100, Ioc));
    assert_eq!((p.fills.len(), p.fills[0].fill_type, p.fills[0].qty, p.outcome), (1, FillType::Mint, LOT, Outcome::Ioc));
    assert_eq!((p.fills[0].maker_rake, p.fills[0].taker_rake, p.pulled), (495, 5, 105));
    assert_eq!(sc.ok(2, order(SellYes, 50, 100, Gtc)).fills[0].fill_type, FillType::NormalYes);
    assert_eq!(sc.ok(2, raw(SellYes, 99, LOT, Gtc)).outcome, Outcome::Rest);
    let p = sc.ok(4, raw(SellNo, 1, LOT, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.fills[0].maker_value, p.proceeds), (FillType::Merge, 99, 9_900, 100));
    sc.ok(5, order(BuyNo, 2, 100, Gtc));
    let p = sc.ok(3, raw(SellNo, 2, 9_999 * LOT, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].maker_left), (FillType::NormalNo, LOT));
    assert_eq!(sc.ok(3, raw(SellNo, 99, LOT, Ioc)).outcome, Outcome::Ioc);
    let p = sc.ok(3, raw(SellNo, 1, LOT, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.proceeds, p.fills[0].maker_rake), (FillType::NormalNo, 98, 200, 10));
    sc.ok(1, raw(SellYes, 99, 9_999 * LOT, Gtc));
    assert_eq!(sc.ok(0, order(BuyYes, 99, 100, Gtc)).rested, LOT);
    sc.op(Op::Cancel(1, SEED_ID)).unwrap();
    let p = sc.ok(1, raw(SellYes, 1, LOT, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.proceeds, p.fills[0].maker_rake), (FillType::NormalYes, 99, 9_900, 495));
    sc.refused(Op::Place(0, raw(SellYes, 99, LOT, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(0, raw(SellNo, 50, LOT, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(0, order(SellNo, 99, 2, Gtc)), BookError::NotEnoughShares);
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_seed_at_1c", "The seed at 1¢ and exactly min_seed, $100: 952,380 lots (9,523.80 shares). T1's NO at 99¢ fills 100 of them at x 1 (MINT); T2, holding no NO, cannot list any; T1 lists half its NO at 2¢ (x 98), which rests.", on, &K6, 0, 100 * D, 1);
    assert_eq!(sc.sim.book.slots[0].left, 952_380 * LOT);
    assert_eq!(sc.ok(1, order(BuyNo, 99, 100, Gtc)).fills[0].x, 1);
    sc.refused(Op::Place(2, order(SellNo, 98, 50, Gtc)), BookError::NotEnoughShares);
    sc.ok(1, order(SellNo, 2, 50, Gtc));
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_seed_at_99c", "The seed at 99¢ and exactly max_seed, $10,000, opened by a creator who is not the author: 962,000 lots (9,620 shares). NO buys at 1¢ fill it at x 99 (MINT), the second an IOC filled whole.", on, &K4C, 1, 10_000 * D, 99);
    assert_eq!(sc.sim.book.slots[0].left, 962_000 * LOT);
    sc.ok(2, order(BuyNo, 1, 200, Gtc));
    assert_eq!(sc.ok(3, order(BuyNo, 1, 200, Ioc)).outcome, Outcome::Filled);
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_self_trade_at_cap_8", "fill_cap 8 and SelfTrade. T2's own NO ask is ninth in line behind eight of T1's at x 55: T2's YES bid fills the eight and stops at the cap (fill_cap, not SelfTrade). With T2's ask first and T3's seven behind it, T3's bid reaches its own after T2's and fails SelfTrade, and T2's own bid fails at once; neither fills anything. Once T4 takes T2's ask, T5's own is eighth in line: T5's bid reaches it after seven fills and fails whole, changing nothing. T4's IOC then fills all eight and finds nothing else crossing (ioc).", on, &K6, 0, 105 * D, 50);
    for _ in 0..8 {
        sc.ok(1, order(BuyNo, 45, 10, Gtc));
    }
    sc.ok(2, order(BuyNo, 45, 10, Gtc));
    let p = sc.ok(2, order(BuyYes, 56, 200, Gtc));
    assert_eq!((p.fills.len(), p.outcome), (8, Outcome::FillCap));
    for _ in 0..7 {
        sc.ok(3, order(BuyNo, 45, 10, Gtc));
    }
    sc.refused(Op::Place(3, order(BuyYes, 55, 200, Gtc)), BookError::SelfTrade);
    sc.refused(Op::Place(2, order(BuyYes, 56, 200, Gtc)), BookError::SelfTrade);
    sc.ok(4, order(BuyYes, 55, 10, Gtc));
    sc.ok(5, order(BuyNo, 45, 10, Gtc));
    sc.refused(Op::Place(5, order(BuyYes, 56, 200, Gtc)), BookError::SelfTrade);
    let p = sc.ok(4, order(BuyYes, 56, 200, Ioc));
    assert_eq!((p.fills.len(), p.outcome), (8, Outcome::Ioc));
    sc.op(Op::Close).unwrap();
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "ext_no_orders_cancel_after_close", "After the close, a key that never placed an order cancels another key's order and the seed: TradingClosed, which comes before NotResting and NotOrderOwner for every key, one with no orders included.", on, &K4, 0, 105 * D, 50);
    let p = sc.ok(1, order(BuyYes, 45, 10, Gtc));
    sc.op(Op::Close).unwrap();
    sc.refused(Op::Cancel(2, p.id), BookError::TradingClosed);
    sc.refused(Op::Cancel(2, SEED_ID), BookError::TradingClosed);
    out.push(sc.finish());

    out
}

/* ── the founder's third decision: full exits, the feed halt, R12, the void ── */

/// The cases the spec's "third decision" list asks for, beyond the one-lot
/// full exits in `edges`: full exits under $1 (both kinds, IOC filling and GTC
/// resting, the free part only); the feed halt; R12's window, its refusal
/// order, and what never counts; and both void rules paying the legs, a
/// one-wallet wash leaving the void in refund mode.
fn third(t: &mut Tally) -> Vec<J> {
    const K4: [&str; 4] = ["author", "t1", "t2", "t3"];
    const K6: [&str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    let raw = |kind, price, qty, tif| NewOrder { kind, price, qty, tif };
    let mut out = Vec::new();

    let mut sc = Scenario::new(t, "full_exits_under_the_minimum", "R3.6: a SELL_YES or SELL_NO of a key's whole balance of one side has no minimum. The seed bids 40¢. T1 and T2 hold 2 YES and 2 NO, T3 and T4 1.5 YES and 1.5 NO, each worth under $1 at the prices below. A part of a balance under $1 is BelowMinimum. T4's whole NO at 60¢ ($0.90) and T3's whole YES at 60¢ ($0.90) rest GTC; T1's whole YES at 30¢ ($0.60) fills IOC against the seed; T2's whole NO at 40¢ ($0.80) fills IOC against T3's YES (MERGE), and the rest is never taken. T5 holds 4 YES and lists 2.5, so 1.5 are free: selling 4 is NotEnoughShares and 1 is BelowMinimum, and so is selling the free 1.5 ($0.45 at 30¢), because a full exit is the whole balance of the side with no other sell of it resting (R3.6 as tightened 2026-12-12).", ON, &K6, 0, 105 * D, 40);
    sc.ok(1, order(BuyYes, 60, 2, Gtc));
    sc.ok(2, order(BuyNo, 50, 2, Gtc));
    sc.ok(3, raw(BuyYes, 70, 150 * LOT, Gtc));
    sc.ok(4, raw(BuyNo, 70, 150 * LOT, Gtc));
    sc.refused(Op::Place(1, order(SellYes, 30, 1, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(2, order(SellNo, 30, 1, Gtc)), BookError::BelowMinimum);
    assert_eq!(sc.ok(4, raw(SellNo, 60, 150 * LOT, Gtc)).outcome, Outcome::Rest);
    assert_eq!(sc.ok(3, raw(SellYes, 60, 150 * LOT, Gtc)).outcome, Outcome::Rest);
    let p = sc.ok(1, order(SellYes, 30, 2, Ioc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type), (Outcome::Filled, SEED_ID, FillType::NormalYes));
    let p = sc.ok(2, order(SellNo, 40, 2, Ioc));
    assert_eq!((p.outcome, p.fills[0].fill_type, p.fills[0].qty), (Outcome::Ioc, FillType::Merge, 150 * LOT));
    sc.ok(5, order(BuyYes, 55, 4, Gtc));
    sc.ok(2, order(BuyNo, 45, 4, Gtc));
    assert_eq!(sc.ok(5, raw(SellYes, 70, 250 * LOT, Gtc)).outcome, Outcome::Rest);
    sc.refused(Op::Place(5, order(SellYes, 30, 4, Gtc)), BookError::NotEnoughShares);
    sc.refused(Op::Place(5, order(SellYes, 30, 1, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(5, raw(SellYes, 30, 150 * LOT, Gtc)), BookError::BelowMinimum);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "feed_halt", "The feed halt. Before it, T1 and T2 MINT 20 at YES 55¢ and T2's other 10 NO rest at x 55; T3 bids YES 52¢ for 10; T5 buys 2 YES from T2's resting NO (MINT). At t 30 the feed halts: from then every buy is FeedHalted, before its price is read (a buy at 0¢ or 100¢ is FeedHalted, a sell at 0¢ PriceOutOfRange). Holders exit on the book, and the resting bids fill: T1 sells 10 YES into T3's bid (NORMAL_YES at 52), T5's whole 2 YES ($0.80 at 40¢, a full exit) and T1's other 10 fill the seed. T2 cancels its resting NO buy and T3 withdraws. After the close a buy is TradingClosed, not FeedHalted. The crank returns the seed, and every settlement pays as usual, the legs included.", ON, &K6, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 55, 20, Gtc));
    let no = sc.ok(2, order(BuyNo, 45, 30, Gtc));
    assert_eq!(no.rested, 10 * SH);
    sc.ok(3, order(BuyYes, 52, 10, Gtc));
    assert_eq!(sc.ok(5, order(BuyYes, 56, 2, Gtc)).fills[0].maker_id, no.id);
    sc.at(30);
    sc.op(Op::Halt).unwrap();
    sc.refused(Op::Place(4, order(BuyYes, 60, 10, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(4, order(BuyNo, 60, 10, Ioc)), BookError::FeedHalted);
    sc.refused(Op::Place(4, order(BuyYes, 0, 10, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(4, order(BuyNo, 100, 10, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(1, order(SellYes, 0, 10, Gtc)), BookError::PriceOutOfRange);
    sc.at(31);
    let p = sc.ok(1, order(SellYes, 50, 10, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x), (FillType::NormalYes, 52));
    let p = sc.ok(5, order(SellYes, 40, 2, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].x, p.outcome), (SEED_ID, 50, Outcome::Filled));
    sc.at(32);
    sc.op(Op::Cancel(2, no.id)).unwrap();
    assert_eq!(sc.ok(1, order(SellYes, 45, 10, Gtc)).fills[0].maker_id, SEED_ID);
    sc.op(Op::Withdraw(3)).unwrap();
    sc.op(Op::Close).unwrap();
    sc.refused(Op::Place(4, order(BuyYes, 60, 10, Gtc)), BookError::TradingClosed);
    sc.refused(Op::Place(4, order(BuyYes, 0, 10, Gtc)), BookError::TradingClosed);
    out.push(sc.finish());

    let r3 = Cfg { rate_max: 3, rate_window: 10, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_limit_window", "R12 with rate_max 3 and rate_window 10. T1's first counted action, at t 2, opens its window; a refused placement (NotEnoughShares at t 3) is not counted; its third action, a cancel at t 5, fills the window. Then a placement and a cancel are RateLimited, while NotEnoughShares, BelowMinimum, NotOrderOwner and NotResting still come first. At t 11, one second before the window ends, still RateLimited; at t 12, exactly start + rate_window, a new window opens. T2's buy that would fill against its own bid fails SelfTrade and is not counted either: T2 still has its three.", r3, &K4, 0, 105 * D, 50);
    sc.at(2);
    let a = sc.ok(1, order(BuyYes, 40, 10, Gtc));
    sc.at(3);
    sc.refused(Op::Place(1, order(SellYes, 50, 10, Gtc)), BookError::NotEnoughShares);
    sc.at(4);
    let b = sc.ok(1, order(BuyYes, 41, 10, Gtc));
    sc.at(5);
    sc.op(Op::Cancel(1, a.id)).unwrap();
    sc.at(6);
    sc.refused(Op::Place(1, order(BuyYes, 42, 10, Gtc)), BookError::RateLimited);
    sc.refused(Op::Cancel(1, b.id), BookError::RateLimited);
    sc.refused(Op::Place(1, order(SellYes, 50, 10, Gtc)), BookError::NotEnoughShares);
    sc.refused(Op::Place(1, order(BuyNo, 50, 1, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Cancel(1, SEED_ID), BookError::NotOrderOwner);
    sc.refused(Op::Cancel(1, 99), BookError::NotResting);
    sc.at(11);
    sc.refused(Op::Place(1, order(BuyYes, 42, 10, Gtc)), BookError::RateLimited);
    sc.at(12);
    sc.ok(1, order(BuyYes, 42, 10, Gtc));
    sc.op(Op::Cancel(1, b.id)).unwrap();
    assert_eq!(sc.sim.pos[1].window, Window { start: 12, count: 2 });
    sc.at(13);
    sc.ok(2, order(BuyYes, 60, 10, Gtc));
    sc.refused(Op::Place(2, order(BuyNo, 45, 10, Gtc)), BookError::SelfTrade);
    sc.ok(2, order(BuyNo, 30, 10, Gtc));
    sc.ok(2, order(BuyYes, 61, 10, Gtc));
    sc.refused(Op::Place(2, order(BuyYes, 62, 10, Gtc)), BookError::RateLimited);
    out.push(sc.finish());

    let r2 = Cfg { rate_max: 2, rate_window: 60, side_cap: 2, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_limit_eviction_seed_withdraw", "R12 with rate_max 2, rate_window 60 and side_cap 2. T2's bid evicts T1's: the eviction counts for T2 and not for T1, which withdraws the credit it got back (a withdrawal is never counted) and still has one action, a book_full placement (counted like any outcome), before RateLimited. T2's second action evicts its own older bid. The author's seed was never counted: the author places once and cancels the seed, then is RateLimited. At t 61 T1's window has ended and it rests a bid; at t 61 T2's has not (it opened at t 2); at t 62 it has. The crank counts for no one: the windows in the state do not move at the close.", r2, &K4, 0, 105 * D, 50);
    sc.at(1);
    sc.ok(1, order(BuyYes, 45, 10, Gtc));
    sc.at(2);
    assert_eq!(sc.ok(2, order(BuyYes, 48, 10, Gtc)).evicted.map(|e| e.owner), Some(key(1)));
    assert_eq!((sc.sim.pos[1].window.count, sc.sim.pos[2].window.count), (1, 1));
    sc.at(3);
    assert!(sc.op(Op::Withdraw(1)).is_ok() && sc.sim.money_out[1] > 0);
    sc.at(4);
    assert_eq!(sc.ok(1, order(BuyYes, 30, 10, Gtc)).outcome, Outcome::BookFull);
    sc.at(5);
    sc.refused(Op::Place(1, order(BuyYes, 30, 10, Gtc)), BookError::RateLimited);
    sc.at(6);
    assert_eq!(sc.ok(2, order(BuyYes, 49, 10, Gtc)).evicted.map(|e| e.owner), Some(key(2)));
    sc.at(7);
    sc.refused(Op::Place(2, order(BuyYes, 49, 10, Gtc)), BookError::RateLimited);
    sc.at(8);
    sc.ok(0, order(BuyNo, 40, 10, Gtc));
    sc.at(9);
    sc.op(Op::Cancel(0, SEED_ID)).unwrap();
    sc.at(10);
    sc.refused(Op::Place(0, order(BuyNo, 41, 10, Gtc)), BookError::RateLimited);
    sc.at(61);
    assert_eq!(sc.ok(1, order(BuyYes, 30, 10, Gtc)).outcome, Outcome::Rest);
    sc.refused(Op::Place(2, order(BuyYes, 30, 10, Gtc)), BookError::RateLimited);
    sc.at(62);
    assert_eq!(sc.ok(2, order(BuyYes, 30, 10, Gtc)).outcome, Outcome::BookFull);
    let windows = sc.sim.pos.iter().map(|p| p.window).collect::<Vec<_>>();
    sc.op(Op::Close).unwrap();
    assert_eq!(sc.sim.pos.iter().map(|p| p.window).collect::<Vec<_>>(), windows, "the crank counts for no one");
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "rate_limit_defaults", "R12 at the spec's defaults: 30 placements and cancels per key per market per 60 seconds. T1 places 30 YES bids, one a second from t 0 to t 29, all accepted; its 31st, at t 30, and a cancel at t 59 are RateLimited, while T2, its own key, places at t 30. At t 60 T1's window resets and its cancel is accepted.", Cfg::DEFAULT, &K4, 0, 105 * D, 50);
    let mut ids = Vec::new();
    for i in 0..30 {
        sc.at(i);
        ids.push(sc.ok(1, order(BuyYes, 10 + i as u8, 10, Gtc)).id);
    }
    sc.at(30);
    sc.refused(Op::Place(1, order(BuyYes, 40, 10, Gtc)), BookError::RateLimited);
    sc.ok(2, order(BuyYes, 40, 10, Gtc));
    sc.at(59);
    sc.refused(Op::Cancel(1, ids[0]), BookError::RateLimited);
    sc.at(60);
    sc.op(Op::Cancel(1, ids[0])).unwrap();
    assert_eq!(sc.sim.pos[1].window, Window { start: 60, count: 1 });
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "void_refund_same_key_wash", "A key cannot wash with itself: T1's YES sell into its own YES bid, its NO buy against that bid, and T2's NO sell into its own NO buy all fail SelfTrade. No share ever changes hands (any_transfer stays false after the MINT), so the void refunds each key's paid value, without its rake, and the legs are paid as on a resolution.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 55, 10, Gtc));
    sc.ok(2, order(BuyNo, 45, 10, Gtc));
    sc.ok(1, order(BuyYes, 60, 5, Gtc));
    sc.refused(Op::Place(1, order(SellYes, 55, 5, Gtc)), BookError::SelfTrade);
    sc.refused(Op::Place(1, order(BuyNo, 45, 5, Gtc)), BookError::SelfTrade);
    sc.ok(2, order(BuyNo, 30, 5, Gtc));
    sc.refused(Op::Place(2, order(SellNo, 25, 5, Gtc)), BookError::SelfTrade);
    assert!(sc.sim.m.any_fill && !sc.sim.m.any_transfer);
    sc.op(Op::Close).unwrap();
    let void = sc.sim.settle(Ending::Void).unwrap();
    assert_eq!((void.rule, void.legs), ("refund", sc.sim.m.legs));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "void_half_after_a_merge", "A MERGE alone is a transfer: T1 and T2 MINT 10 at YES 55¢, T1 lists 5 YES at 60¢ and T2's NO sell at 40¢ takes them (MERGE at x 60). No NORMAL fill happens, yet any_transfer is set, so the void pays 50¢ a share, without the rake, and the legs are paid.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 55, 10, Gtc));
    sc.ok(2, order(BuyNo, 45, 10, Gtc));
    sc.ok(1, order(SellYes, 60, 5, Gtc));
    let p = sc.ok(2, order(SellNo, 40, 5, Gtc));
    assert_eq!((p.fills.len(), p.fills[0].fill_type), (1, FillType::Merge));
    assert!(sc.sim.m.any_transfer);
    sc.op(Op::Close).unwrap();
    assert_eq!(sc.sim.settle(Ending::Void).unwrap().rule, "half");
    out.push(sc.finish());

    out
}

/* ── the second build round (2026-12-12): the halt's switch, R3.6 tightened,
   R12's window, three more check orders, and the random second set ── */

/// A key's stored R12 window, as (start, count).
fn window(sc: &Scenario, k: usize) -> (i64, u16) {
    (sc.sim.pos[k].window.start, sc.sim.pos[k].window.count)
}

/// The cases the spec's "second round (2026-12-12)" list asks for: the halt's
/// switch (the founder: "No, keep exits"), the tightened full exit, R12's
/// window restarting from an action and not on a grid, and R3's order in
/// three more places.
fn second_round(t: &mut Tally) -> Vec<J> {
    const K4: [&str; 4] = ["author", "t1", "t2", "t3"];
    const K5: [&str; 5] = ["author", "t1", "t2", "t3", "t4"];
    const K6: [&str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    let raw = |kind, price, qty, tif| NewOrder { kind, price, qty, tif };
    let lots = |kind, price, n: u64, tif| NewOrder { kind, price, qty: n * LOT, tif };
    let mut out = Vec::new();

    // ── The halt's switch: on a market still in refund mode, an exit after
    // the halt is a two-party trade or a merge, and the void pays 50/50.

    let mut sc = Scenario::new(t, "halt_switch_worked_example", "The halt's switch on the spec's worked example (the founder, 2026-12-12: \"No, keep exits\"). After T1-T5 as in the table no share has changed hands, so a void would refund: T2 -$14.00, T3 -$15.00, T4 -$16.75, T5 -$8.25. At t 30 the feed halts, and a buy is FeedHalted. At t 31 T1 sells $1 of YES, 2 shares at 50¢, into the seed, a bid resting from before the halt (NORMAL_YES at 50). That sets any_transfer, and the void pays 50¢ a share, as the spec prints: T2 +$6.00, T3 -$65.00, T4 +$48.25, T5 -$23.25.", ON, &K6, 0, 1_050 * D, 50);
    sc.ok(1, order(BuyYes, 55, 400, Gtc));
    sc.ok(2, order(BuyNo, 50, 600, Gtc));
    sc.ok(3, order(BuyYes, 60, 500, Gtc));
    sc.ok(4, order(BuyNo, 45, 1_000, Gtc));
    sc.ok(5, order(BuyYes, 56, 300, Gtc));
    assert_eq!(sc.sim.vault, 2_509_500_000, "the worked example's vault before the close");
    let mut probe = sc.sim.clone();
    probe.run(Op::Close).unwrap();
    let refund = nets(&probe, Ending::Void);
    assert_eq!([refund[2], refund[3], refund[4], refund[5]], cents([-1_400, -1_500, -1_675, -825]), "the worked example's void before the halt");
    sc.at(30);
    sc.op(Op::Halt).unwrap();
    sc.refused(Op::Place(5, order(BuyYes, 60, 10, Gtc)), BookError::FeedHalted);
    sc.at(31);
    assert!(!sc.sim.m.any_transfer, "still in refund mode at the halt");
    let p = sc.ok(1, order(SellYes, 50, 2, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].x, p.proceeds), (SEED_ID, FillType::NormalYes, 50, D));
    assert!(sc.sim.m.any_transfer, "an exit after the halt switches the void");
    sc.op(Op::Close).unwrap();
    let half = nets(&sc.sim, Ending::Void);
    assert_eq!([half[2], half[3], half[4], half[5]], cents([600, -6_500, 4_825, -2_325]), "the spec's printed switch (\"An honest exit does it\")");
    assert_eq!(sc.sim.settle(Ending::Void).unwrap().rule, "half");
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "halt_switch_by_a_rested_no_bid", "The halt's switch, timed from two wallets (Risk 12). T1 buys 20 YES at 90¢ against T2's NO at 10¢ (MINT at x 90), and T3, which could be T2's second wallet, rests a $1 NO bid before the halt: 10 at 10¢, $1.05 with its fee. No share has changed hands, so a void would give T1 back the $18.00 its YES cost. At t 30 the feed halts, and a buy is FeedHalted. At t 31 T2 sells 10 NO into T3's bid (NORMAL_NO at x 90, $1.00). That sets any_transfer, and the void pays 50¢ a share: T1 gets $10.00 for its 20 YES.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 90, 20, Gtc));
    let mint = sc.ok(2, order(BuyNo, 10, 20, Gtc));
    assert_eq!((mint.fills[0].fill_type, mint.fills[0].x), (FillType::Mint, 90));
    let bid = sc.ok(3, order(BuyNo, 10, 10, Gtc));
    assert_eq!((bid.outcome, bid.pulled), (Outcome::Rest, 1_050_000));
    let refund = sc.sim.settle(Ending::Void).unwrap();
    assert_eq!((refund.rule, refund.payouts[1]), ("refund", 18 * D));
    sc.at(30);
    sc.op(Op::Halt).unwrap();
    sc.refused(Op::Place(3, order(BuyNo, 10, 10, Gtc)), BookError::FeedHalted);
    sc.at(31);
    let p = sc.ok(2, order(SellNo, 10, 10, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].x, p.proceeds), (bid.id, FillType::NormalNo, 90, D));
    assert!(sc.sim.m.any_transfer);
    sc.op(Op::Close).unwrap();
    let half = sc.sim.settle(Ending::Void).unwrap();
    assert_eq!((half.rule, half.payouts[1], half.payouts[2], half.payouts[3]), ("half", 10 * D, 5 * D, 5 * D));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "halt_switch_by_a_merge", "The halt's switch by a MERGE of two sells by two keys, which needs no buy and pays no new rake (Risk 12). T1 buys 20 YES at 90¢ against T2's NO at 10¢, and T3 buys 3 YES at 55¢ against T2's 45¢ NO bid (both MINTs): no share has changed hands. At t 30 the feed halts. At t 31 T3 rests its 3 YES at 55¢ and T2 sells 3 NO at 45¢ into them (MERGE at x 55): both accepted, no rake, any_transfer set, and the void pays 50¢ a share.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 90, 20, Gtc));
    sc.ok(2, order(BuyNo, 10, 20, Gtc));
    sc.ok(2, order(BuyNo, 45, 3, Gtc));
    let p = sc.ok(3, order(BuyYes, 55, 3, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x), (FillType::Mint, 55));
    assert!(!sc.sim.m.any_transfer);
    sc.at(30);
    sc.op(Op::Halt).unwrap();
    sc.at(31);
    assert_eq!(sc.ok(3, order(SellYes, 55, 3, Gtc)).outcome, Outcome::Rest);
    let legs = sc.sim.m.legs;
    let p = sc.ok(2, order(SellNo, 45, 3, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.fills[0].maker_rake, p.fills[0].taker_rake), (FillType::Merge, 55, 0, 0));
    assert!(sc.sim.m.any_transfer && sc.sim.m.legs == legs, "a merge switches the void and pays no rake");
    sc.op(Op::Close).unwrap();
    assert_eq!(sc.sim.settle(Ending::Void).unwrap().rule, "half");
    out.push(sc.finish());

    // ── R3.6, tightened: a full exit is the whole balance of that side, with
    // no other sell of it resting.

    let mut sc = Scenario::new(t, "full_exit_while_a_sell_rests", "R3.6 as tightened 2026-12-12: a sell under $1 of a key's whole free balance of a side is BelowMinimum while another sell of that side of its rests, and a full exit once that sell has ended. T1 and T2 MINT 4 at YES 60¢. T1 lists 2.5 YES at 70¢, and its free 1.5 at 30¢ ($0.45) are BelowMinimum. T1 cancels the listing: its whole 4 YES at 20¢ ($0.80) is then a full exit, which fills the seed at 50¢. T2 lists 2.5 NO at 40¢ ($1.00), and its free 1.5 at 40¢ ($0.60) are BelowMinimum, still after T3 fills 1.7 of the listing (NORMAL_NO); once T4 fills the rest, the same order is a full exit, and it rests.", ON, &K5, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 4, Gtc));
    sc.ok(2, order(BuyNo, 40, 4, Gtc));
    let listed = sc.ok(1, lots(SellYes, 70, 250, Gtc));
    assert_eq!(listed.outcome, Outcome::Rest);
    sc.refused(Op::Place(1, lots(SellYes, 30, 150, Gtc)), BookError::BelowMinimum);
    sc.op(Op::Cancel(1, listed.id)).unwrap();
    let p = sc.ok(1, order(SellYes, 20, 4, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.proceeds), (Outcome::Filled, SEED_ID, 2 * D));
    let listed = sc.ok(2, lots(SellNo, 40, 250, Gtc));
    assert_eq!(listed.outcome, Outcome::Rest);
    let exit = lots(SellNo, 40, 150, Gtc);
    sc.refused(Op::Place(2, exit), BookError::BelowMinimum);
    let p = sc.ok(3, lots(BuyNo, 60, 170, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].maker_left), (listed.id, FillType::NormalNo, 80 * LOT));
    sc.refused(Op::Place(2, exit), BookError::BelowMinimum);
    let p = sc.ok(4, order(BuyNo, 50, 2, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].maker_left), (listed.id, 0));
    assert_eq!(sc.ok(2, exit).outcome, Outcome::Rest);
    assert_eq!(sc.sim.pos[2].no, 0);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_beside_other_orders", "R3.6 asks only about a sell of the same side: a full exit of YES goes through while the key's SELL_NO rests, one of NO while its SELL_YES rests, and the key's own buys on either side of the book do not matter. T1 holds 2 NO (from the seed) and 2.5 YES (from T2's NO bid) and lists 1.5 NO at 80¢: its whole YES at 30¢ ($0.75) is a full exit that fills the seed, and its free 0.5 NO at 60¢ is BelowMinimum beside its own SELL_NO. T3 holds 2 NO and 2.5 YES and lists 2 YES at 70¢: its whole NO at 48¢ ($0.96) is a full exit that rests. T1 buys 2.5 YES again and rests a NO bid (an ask at x 80) and a YES bid (x 10): its whole YES at 30¢ is a full exit, which merges with T3's exit and fills the seed. T4 rests a YES bid, and its whole 2.5 NO at 35¢ ($0.875) is a full exit that rests.", ON, &K5, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 50, 2, Gtc));
    sc.ok(2, lots(BuyNo, 40, 250, Gtc));
    sc.ok(1, lots(BuyYes, 60, 250, Gtc));
    assert_eq!(sc.ok(1, lots(SellNo, 80, 150, Gtc)).outcome, Outcome::Rest);
    let p = sc.ok(1, lots(SellYes, 30, 250, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id), (Outcome::Filled, SEED_ID));
    sc.refused(Op::Place(1, lots(SellNo, 60, 50, Gtc)), BookError::BelowMinimum);
    sc.ok(3, order(BuyNo, 50, 2, Gtc));
    sc.ok(4, lots(BuyNo, 40, 250, Gtc));
    sc.ok(3, lots(BuyYes, 60, 250, Gtc));
    assert_eq!(sc.ok(3, order(SellYes, 70, 2, Gtc)).outcome, Outcome::Rest);
    let p = sc.ok(3, order(SellNo, 48, 2, Gtc));
    assert_eq!((p.outcome, sc.sim.pos[3].no), (Outcome::Rest, 0));
    sc.ok(2, lots(BuyNo, 40, 250, Gtc));
    sc.ok(1, lots(BuyYes, 60, 250, Gtc));
    assert_eq!(sc.ok(1, order(BuyNo, 20, 5, Gtc)).outcome, Outcome::Rest);
    assert_eq!(sc.ok(1, order(BuyYes, 10, 10, Gtc)).outcome, Outcome::Rest);
    assert!(sc.sim.rests(1, BuyNo) && sc.sim.rests(1, BuyYes) && sc.sim.rests(1, SellNo) && !sc.sim.rests(1, SellYes));
    let p = sc.ok(1, lots(SellYes, 30, 250, Gtc));
    assert_eq!((p.outcome, p.fills[0].fill_type, p.fills[1].maker_id), (Outcome::Filled, FillType::Merge, SEED_ID));
    assert_eq!(sc.ok(4, order(BuyYes, 10, 10, Gtc)).outcome, Outcome::Rest);
    assert_eq!(sc.ok(4, lots(SellNo, 35, 250, Gtc)).outcome, Outcome::Rest);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_dust_cycle", "The dust cycle, closed (R3.6 as tightened 2026-12-12). T1 holds 2 NO (from the seed) and T2 2 YES (from T3's NO bid). Each lists all but one lot at 99¢ ($1.9701), then sells its last lot, at 60¢ GTC and at 1¢ IOC: that is its whole free balance but not the whole balance of the side, so each is BelowMinimum, and no key can stack sells under $1 by listing the rest first. T1 cancels its listing; its whole 2 NO at 46¢ ($0.92) is then one full exit, which rests, and a lot more is BelowMinimum.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyNo, 50, 2, Gtc));
    sc.ok(3, order(BuyNo, 45, 3, Gtc));
    sc.ok(2, order(BuyYes, 55, 2, Gtc));
    let no = sc.ok(1, lots(SellNo, 99, 199, Gtc));
    let yes = sc.ok(2, lots(SellYes, 99, 199, Gtc));
    assert_eq!((no.outcome, yes.outcome, sc.sim.pos[1].no, sc.sim.pos[2].yes), (Outcome::Rest, Outcome::Rest, LOT, LOT));
    for (price, tif) in [(60, Gtc), (1, Ioc)] {
        sc.refused(Op::Place(1, raw(SellNo, price, LOT, tif)), BookError::BelowMinimum);
        sc.refused(Op::Place(2, raw(SellYes, price, LOT, tif)), BookError::BelowMinimum);
    }
    sc.op(Op::Cancel(1, no.id)).unwrap();
    let p = sc.ok(1, order(SellNo, 46, 2, Gtc));
    assert_eq!((p.outcome, p.fills.len(), sc.sim.pos[1].no), (Outcome::Rest, 0, 0));
    sc.refused(Op::Place(1, raw(SellNo, 46, LOT, Gtc)), BookError::BelowMinimum);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_resting_then_more_shares", "One sell under $1 per side (R3.6 as tightened 2026-12-12). T1 buys 1.5 YES at 70¢ from T2's NO bid and rests its whole YES at 60¢ ($0.90), a full exit. It buys 2 more YES at 55¢ from T3's NO bid: while the exit rests, a YES sell under $1 is BelowMinimum, all 2 at 45¢ ($0.90) or 1, and a sell of $1 or more (2 at 56¢) needs no exemption and rests. NO has its own: T1 buys 2 NO from the seed, and its whole NO at 48¢ ($0.96) rests as a full exit beside the YES one.", ON, &K4, 0, 105 * D, 50);
    sc.ok(2, order(BuyNo, 30, 4, Gtc));
    sc.ok(1, lots(BuyYes, 70, 150, Gtc));
    let exit = sc.ok(1, lots(SellYes, 60, 150, Gtc));
    assert_eq!((exit.outcome, sc.sim.pos[1].yes), (Outcome::Rest, 0));
    sc.ok(3, order(BuyNo, 45, 3, Gtc));
    sc.ok(1, order(BuyYes, 55, 2, Gtc));
    assert_eq!(sc.sim.pos[1].yes, 2 * SH);
    sc.refused(Op::Place(1, order(SellYes, 45, 2, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(1, order(SellYes, 45, 1, Gtc)), BookError::BelowMinimum);
    assert_eq!(sc.ok(1, order(SellYes, 56, 2, Gtc)).outcome, Outcome::Rest);
    sc.ok(1, order(BuyNo, 50, 2, Gtc));
    let p = sc.ok(1, order(SellNo, 48, 2, Gtc));
    assert_eq!((p.outcome, sc.sim.pos[1].no), (Outcome::Rest, 0));
    out.push(sc.finish());

    // ── R12's window: it starts at a key's counted action, never on a grid.

    let r = Cfg { rate_max: 3, rate_window: 10, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_window_restarts_at_the_next_action", "R12's window restarts at the key's next counted action, not on a clock grid: rate_max 3, rate_window 10. T1 acts at t 2, a window from 2 that runs out at 12, and next at t 15: the new window opens at 15, not at 12 and not at 10 or 20. Its actions at t 16 (a cancel) and 17 fill it, so at t 22 a placement and a cancel are RateLimited, where a window on a grid of 10 would have opened at 20. At t 25, exactly 15 + 10, a new window opens.", r, &K4, 0, 105 * D, 50);
    sc.at(2);
    let a = sc.ok(1, order(BuyYes, 40, 10, Gtc));
    assert_eq!(window(&sc, 1), (2, 1));
    sc.at(15);
    let b = sc.ok(1, order(BuyYes, 41, 10, Gtc));
    assert_eq!(window(&sc, 1), (15, 1));
    sc.at(16);
    sc.op(Op::Cancel(1, a.id)).unwrap();
    sc.at(17);
    sc.ok(1, order(BuyYes, 42, 10, Gtc));
    assert_eq!(window(&sc, 1), (15, 3));
    sc.at(22);
    sc.refused(Op::Place(1, order(BuyYes, 43, 10, Gtc)), BookError::RateLimited);
    sc.refused(Op::Cancel(1, b.id), BookError::RateLimited);
    sc.at(25);
    sc.ok(1, order(BuyYes, 43, 10, Gtc));
    assert_eq!(window(&sc, 1), (25, 1));
    out.push(sc.finish());

    let r = Cfg { rate_max: 2, rate_window: 60, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_window_starts_at_the_first_action", "R12's window starts at the key's first counted action, not at 0: rate_max 2, rate_window 60. T1 acts at t 5 and t 6, so its window runs from 5 until 65: a placement at t 60 and a cancel at t 64 are RateLimited, where a window on a grid of 60 would have opened at 60. At t 65 its cancel is accepted, in a new window.", r, &K4, 0, 105 * D, 50);
    sc.at(5);
    sc.ok(1, order(BuyYes, 40, 10, Gtc));
    sc.at(6);
    let b = sc.ok(1, order(BuyYes, 41, 10, Gtc));
    assert_eq!(window(&sc, 1), (5, 2));
    sc.at(60);
    sc.refused(Op::Place(1, order(BuyYes, 42, 10, Gtc)), BookError::RateLimited);
    sc.at(64);
    sc.refused(Op::Cancel(1, b.id), BookError::RateLimited);
    sc.at(65);
    sc.op(Op::Cancel(1, b.id)).unwrap();
    assert_eq!(window(&sc, 1), (65, 1));
    out.push(sc.finish());

    let r = Cfg { rate_max: 2, rate_window: 10, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_window_refusals_at_its_end", "A refusal at exactly w + rate_window moves no window, SelfTrade included: rate_max 2, rate_window 10. T1's actions at t 3 and t 4 fill its window from 3. At t 13, when it has run out, T1's YES bid that would fill its own NO bid passes R12 and fails SelfTrade, and a BelowMinimum buy and a NotResting cancel fail before R12: none is counted, and the stored window stays (3, 2). The next window opens at T1's next accepted action, t 14, not 13: at t 23 its second action is accepted and its third is RateLimited, and at t 24 a new window opens.", r, &K4, 0, 105 * D, 50);
    sc.at(3);
    sc.ok(1, order(BuyNo, 45, 10, Gtc));
    sc.at(4);
    sc.ok(1, order(BuyYes, 40, 10, Gtc));
    assert_eq!(window(&sc, 1), (3, 2));
    sc.at(13);
    sc.refused(Op::Place(1, order(BuyYes, 60, 10, Gtc)), BookError::SelfTrade);
    sc.refused(Op::Place(1, order(BuyYes, 50, 1, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Cancel(1, 99), BookError::NotResting);
    assert_eq!(window(&sc, 1), (3, 2), "refusals move no window");
    sc.at(14);
    sc.ok(1, order(BuyYes, 41, 10, Gtc));
    assert_eq!(window(&sc, 1), (14, 1));
    sc.at(23);
    sc.ok(1, order(BuyYes, 42, 10, Gtc));
    sc.refused(Op::Place(1, order(BuyYes, 43, 10, Gtc)), BookError::RateLimited);
    sc.at(24);
    sc.ok(1, order(BuyYes, 43, 10, Gtc));
    assert_eq!(window(&sc, 1), (24, 1));
    out.push(sc.finish());

    // ── R3's order, three more.

    let r = Cfg { rate_max: 1, rate_window: 10, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "rate_limited_before_self_trade", "R3's order: RateLimited (R3.8) comes before matching, so before SelfTrade. rate_max 1, rate_window 10. At t 1 T1 rests a NO bid at 45¢ (x 55), its one action. At t 2 its YES bid at 60¢, which would fill its own NO bid, is RateLimited. At t 11, in a new window, the same order passes R12 and fails SelfTrade, and T2's same order fills T1's bid (MINT).", r, &K4, 0, 105 * D, 50);
    sc.at(1);
    let own = sc.ok(1, order(BuyNo, 45, 10, Gtc));
    sc.at(2);
    sc.refused(Op::Place(1, order(BuyYes, 60, 10, Gtc)), BookError::RateLimited);
    sc.at(11);
    sc.refused(Op::Place(1, order(BuyYes, 60, 10, Gtc)), BookError::SelfTrade);
    let p = sc.ok(2, order(BuyYes, 60, 10, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type), (own.id, FillType::Mint));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "sells_closed_before_the_full_exit", "R3's order: SellsClosed (R3.5) comes before the full-exit exemption (R3.6). On a market created with sells off, T1 and T2 MINT 2.5 at YES 60¢. T1's whole YES at 30¢ ($0.75) and at 60¢ ($1.50, IOC), 1 YES of it at 30¢, and T2's whole NO at 30¢ ($0.75) are all SellsClosed: a sells-off market has no exit.", Cfg { sells: false, ..ON }, &K4, 0, 105 * D, 50);
    sc.ok(1, lots(BuyYes, 60, 250, Gtc));
    sc.ok(2, lots(BuyNo, 40, 250, Gtc));
    assert_eq!((sc.sim.pos[1].yes, sc.sim.pos[2].no), (250 * LOT, 250 * LOT));
    sc.refused(Op::Place(1, lots(SellYes, 30, 250, Gtc)), BookError::SellsClosed);
    sc.refused(Op::Place(1, lots(SellYes, 60, 250, Ioc)), BookError::SellsClosed);
    sc.refused(Op::Place(1, order(SellYes, 30, 1, Gtc)), BookError::SellsClosed);
    sc.refused(Op::Place(2, lots(SellNo, 30, 250, Gtc)), BookError::SellsClosed);
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "feed_halted_before_below_minimum", "R3's order: FeedHalted (R3.2) comes before BelowMinimum (R3.6) for a buy. Before the halt, T1's buy of 1 YES at 50¢ ($0.50) is BelowMinimum. T1 and T2 MINT 2.5 at YES 60¢. At t 30 the feed halts: the same small buy, and T3's one-lot NO buy, are FeedHalted. Sells pass the halt and meet R3.6: T1's 1 YES at 30¢ ($0.30) is BelowMinimum, and its whole 2.5 YES at 30¢ ($0.75) is a full exit that fills the seed at 50¢, which switches the void to 50/50.", ON, &K4, 0, 105 * D, 50);
    sc.refused(Op::Place(1, order(BuyYes, 50, 1, Gtc)), BookError::BelowMinimum);
    sc.ok(1, lots(BuyYes, 60, 250, Gtc));
    sc.ok(2, lots(BuyNo, 40, 250, Gtc));
    sc.at(30);
    sc.op(Op::Halt).unwrap();
    sc.refused(Op::Place(1, order(BuyYes, 50, 1, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(3, raw(BuyNo, 50, LOT, Ioc)), BookError::FeedHalted);
    sc.refused(Op::Place(1, order(SellYes, 30, 1, Gtc)), BookError::BelowMinimum);
    let p = sc.ok(1, lots(SellYes, 30, 250, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].x), (Outcome::Filled, SEED_ID, 50));
    assert_eq!(sc.sim.settle(Ending::Void).unwrap().rule, "half");
    out.push(sc.finish());

    out
}

/// A price at which q share units are worth under `min_trade` (value(q, p) =
/// q·p ÷ 100 < min_trade), if one exists; otherwise any price.
fn price_under(g: &mut Mix, q: u64, min_trade: u64) -> u8 {
    let most = ((100 * min_trade as u128 - 1) / q as u128).min(99) as u64;
    if most >= 1 {
        1 + g.below(most) as u8
    } else {
        1 + g.below(99) as u8
    }
}

/// One step of the second random set: the first set's mix, and, for a key
/// holding shares, sells of its whole free balance of a side under $1 where a
/// price allows (a full exit, or BelowMinimum while a sell of that side of
/// its rests), of a part of it under $1 (BelowMinimum), and listings of most
/// of it, which make the next whole-free-balance sell a part of the side.
fn random_op_second(g: &mut Mix, sim: &Sim) -> Op {
    let k = g.below(sim.pos.len() as u64) as usize;
    let p = sim.pos[k];
    let held: Vec<Kind> = [SellYes, SellNo].into_iter().filter(|kd| p.shares(kd.is_yes()) >= LOT).collect();
    if held.is_empty() || !g.pct(35) {
        return random_op(g, sim);
    }
    let kind = held[g.below(held.len() as u64) as usize];
    let free = p.shares(kind.is_yes());
    let tif = if g.pct(30) { Ioc } else { Gtc };
    let roll = g.below(100);
    let o = if roll < 45 {
        NewOrder { kind, price: price_under(g, free, sim.m.min_trade), qty: free, tif }
    } else if roll < 70 && free >= 2 * LOT {
        let qty = (1 + g.below(free / LOT - 1)) * LOT;
        NewOrder { kind, price: price_under(g, qty, sim.m.min_trade), qty, tif }
    } else {
        let qty = ((free / LOT) * (60 + g.below(40)) / 100).max(1) * LOT;
        NewOrder { kind, price: 50 + g.below(50) as u8, qty, tif: Gtc }
    };
    Op::Place(k, o)
}

/// Random, second set (2026-12-12): markets on the clock, from their own
/// seed and appended after the first 200, so no earlier scenario moves. The
/// clock advances by random steps; rate_max and rate_window are small enough
/// that RateLimited occurs; half of them halt the feed mid-scenario; sells are
/// on in three of four, and include sells under $1, full exits and refused
/// parts.
fn random_second_set(t: &mut Tally) -> Vec<J> {
    const NAMES: [&str; 6] = ["author", "creator", "t1", "t2", "t3", "t4"];
    const SOLO: [&str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    let mut g = Mix(0x2D_C10C_5EED);
    let mut out = Vec::new();
    for i in 0..48 {
        let cfg = Cfg {
            sells: i % 4 != 3,
            side_cap: 1 + g.below(6) as u16,
            fill_cap: 1 + g.below(4) as u8,
            rate_max: 1 + g.below(4) as u16,
            rate_window: 2 + g.below(19) as u32,
            ..ON
        };
        let creator = if (i / 2) % 2 == 0 { 0 } else { 1 };
        let keys = 4 + g.below(3) as usize;
        let names: &[&'static str] = if creator == 1 { &NAMES[..keys] } else { &SOLO[..keys] };
        let amount = 100 * D + g.below(900 * D);
        let price = 35 + g.below(31) as u8;
        let halt_at = if i % 2 == 0 { Some(10 + g.below(20)) } else { None };
        let name = leak(&format!("random2_{i:03}"));
        t.creators_not_author += u64::from(creator != 0);
        let mut sc = Scenario::new(t, name, "", cfg, names, creator, amount, price);
        let mut halted_at = None;
        for step in 0..40u64 {
            let dt = match g.below(10) {
                0..=2 => 0,
                3..=7 => 1 + g.below(3),
                8 => 3 + g.below(cfg.rate_window as u64),
                _ => cfg.rate_window as u64 + g.below(3),
            };
            let now = sc.sim.now + dt as i64;
            sc.at(now);
            if halt_at == Some(step) {
                sc.op(Op::Halt).unwrap();
                halted_at = Some(now);
                continue;
            }
            let op = random_op_second(&mut g, &sc.sim);
            let _ = sc.op(op);
        }
        sc.about = leak(&match halted_at {
            Some(h) => format!("Random, second set: 40 steps on the clock (rate_max {}, rate_window {}), with sells under $1 (whole free balances and parts of one); the feed halts at t {h}; then the close.", cfg.rate_max, cfg.rate_window),
            None => format!("Random, second set: 40 steps on the clock (rate_max {}, rate_window {}), with sells under $1 (whole free balances and parts of one); then the close.", cfg.rate_max, cfg.rate_window),
        });
        out.push(sc.finish());
    }
    out
}

/* ── the third build round (2026-12-12): coverage only, no rule changes ── */

/// The cases the spec's "third round" list asks for: rules both chains and
/// both models already follow, which the file pinned only in its random
/// scenarios or not at all (the second round's reviews). A sell under
/// min_trade of the free balance plus the shares resting in the key's sells
/// of that side is BelowMinimum, not NotEnoughShares; one key holds two
/// remainders under min_trade on one side (Risk 13), and its whole free
/// balance is BelowMinimum while either rests; a full exit after the key's
/// own sell of that side was evicted; a full exit that rests on a full side
/// by evicting the key's own older order; and FeedHalted before RateLimited.
/// Appended after the random second set, so no earlier scenario moves.
fn third_round(t: &mut Tally) -> Vec<J> {
    const K4: [&str; 4] = ["author", "t1", "t2", "t3"];
    const K5: [&str; 5] = ["author", "t1", "t2", "t3", "t4"];
    let lots = |kind, price, n: u64, tif| NewOrder { kind, price, qty: n * LOT, tif };
    let mut out = Vec::new();

    let mut sc = Scenario::new(t, "below_minimum_before_not_enough_shares", "R3's order for a sell under $1 of the free balance plus the shares resting in the key's own sells of that side: BelowMinimum (R3.6), not NotEnoughShares (R3.7). T1 and T2 MINT 4 at YES 60¢. T1 lists 2.5 YES at 70¢ and T2 2.5 NO at 70¢ ($1.75 each), so each has 1.5 free. A sell of all 4 at 20¢ ($0.80) is not a full exit, since a sell of that side rests, and is under $1: BelowMinimum, on each side. At 30¢ ($1.20) R3.6 does not apply, and the same 4 YES are NotEnoughShares. Once a key cancels its listing the identical order is its whole balance, a full exit: T1's fills the seed at 50¢ and T2's rests.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 4, Gtc));
    let p = sc.ok(2, order(BuyNo, 40, 4, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x), (FillType::Mint, 60));
    let yes = sc.ok(1, lots(SellYes, 70, 250, Gtc));
    let no = sc.ok(2, lots(SellNo, 70, 250, Gtc));
    assert_eq!((yes.outcome, no.outcome, sc.sim.pos[1].yes, sc.sim.pos[2].no), (Outcome::Rest, Outcome::Rest, 150 * LOT, 150 * LOT));
    sc.refused(Op::Place(1, order(SellYes, 20, 4, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(2, order(SellNo, 20, 4, Gtc)), BookError::BelowMinimum);
    sc.refused(Op::Place(1, order(SellYes, 30, 4, Gtc)), BookError::NotEnoughShares);
    sc.op(Op::Cancel(1, yes.id)).unwrap();
    let p = sc.ok(1, order(SellYes, 20, 4, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type, p.proceeds), (Outcome::Filled, SEED_ID, FillType::NormalYes, 2 * D));
    sc.op(Op::Cancel(2, no.id)).unwrap();
    let p = sc.ok(2, order(SellNo, 20, 4, Gtc));
    assert_eq!((p.outcome, sc.sim.pos[2].no), (Outcome::Rest, 0));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "two_remainders_under_min_trade_on_one_side", "Risk 13: one key holds two sells of one side worth under $1, as remainders of sells it placed at $1 or more and a second key partly filled (a key places at most one sell under $1 per side, R3.6, but may hold several). T1 holds 5 YES (a MINT with T3). It lists 2 YES at 55¢ ($1.10), and T2 buys 1.5 of them with a YES bid of $1.05 at 70¢; it lists 2 more at 52¢ ($1.04), and T2 buys 1.9 at 54¢ ($1.026), which does not reach 55¢. T1 now rests 0.1 YES at 52¢ ($0.052) and 0.5 at 55¢ ($0.275), with 1 YES free. Its whole free YES at 40¢ ($0.40) is BelowMinimum while both rest, and its whole free 1.1 after it cancels one, while the other rests. Once it cancels both, its whole 1.6 YES at 40¢ ($0.64) is a full exit, which fills the seed at 50¢.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 5, Gtc));
    sc.ok(3, order(BuyNo, 40, 5, Gtc));
    let b = sc.ok(1, order(SellYes, 55, 2, Gtc));
    let p = sc.ok(2, lots(BuyYes, 70, 150, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].maker_left), (b.id, FillType::NormalYes, 50 * LOT));
    let a = sc.ok(1, order(SellYes, 52, 2, Gtc));
    let p = sc.ok(2, lots(BuyYes, 54, 190, Gtc));
    assert_eq!((p.fills.len(), p.fills[0].maker_id, p.fills[0].maker_left, p.outcome), (1, a.id, 10 * LOT, Outcome::Filled));
    assert!(sc.two_small_sells_on_one_side() && sc.sim.pos[1].yes == SH, "two remainders under $1, and 1 YES free");
    sc.refused(Op::Place(1, order(SellYes, 40, 1, Gtc)), BookError::BelowMinimum);
    sc.op(Op::Cancel(1, a.id)).unwrap();
    sc.refused(Op::Place(1, lots(SellYes, 40, 110, Gtc)), BookError::BelowMinimum);
    sc.op(Op::Cancel(1, b.id)).unwrap();
    let p = sc.ok(1, lots(SellYes, 40, 160, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.proceeds), (Outcome::Filled, SEED_ID, 800_000));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_after_its_sell_was_evicted", "A full exit after the key's own sell of that side was evicted (R3.6, R6): the eviction gives the shares back, so the key's whole balance is free again and no sell of that side of its rests. side_cap 2. T1 and T2 MINT 2.5 at YES 60¢, and T1 lists all its YES at 90¢ ($2.25). While the listing rests, its 2.5 YES at 30¢ ($0.75) are BelowMinimum (none is free). T3's NO buy (an ask) at 30¢ (x 70) brings the asks to side_cap 2, and T4's at 20¢ (x 80) evicts T1's listing, the newest order at the worst level. The identical sell is then a full exit, which fills the seed at 50¢.", Cfg { side_cap: 2, ..ON }, &K5, 0, 105 * D, 50);
    sc.ok(1, lots(BuyYes, 60, 250, Gtc));
    sc.ok(2, lots(BuyNo, 40, 250, Gtc));
    let listed = sc.ok(1, lots(SellYes, 90, 250, Gtc));
    assert_eq!((listed.outcome, sc.sim.pos[1].yes), (Outcome::Rest, 0));
    sc.refused(Op::Place(1, lots(SellYes, 30, 250, Gtc)), BookError::BelowMinimum);
    sc.ok(3, order(BuyNo, 30, 4, Gtc));
    assert_eq!(sc.sim.book.head.count, [1, 2]);
    let p = sc.ok(4, order(BuyNo, 20, 5, Gtc));
    assert_eq!((p.outcome, p.evicted.map(|e| (e.id, e.owner, e.left))), (Outcome::Rest, Some((listed.id, key(1), 250 * LOT))));
    assert_eq!(sc.sim.pos[1].yes, 250 * LOT);
    let p = sc.ok(1, lots(SellYes, 30, 250, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type, p.proceeds), (Outcome::Filled, SEED_ID, FillType::NormalYes, 1_250_000));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_evicting_its_own_order", "A full exit that rests on a full side by evicting the key's own older order there (R6: a key may evict its own order; R3.6 asks only about sells of the exit's own side). side_cap 2. T2 rests a NO buy (an ask) at 30¢ (x 70) and T1 takes 1.5 of it with YES at 70¢ (MINT). T1 rests a NO buy at 10¢ ($1.00, x 90), which brings the asks to side_cap 2. T1's whole 1.5 YES at 60¢ ($0.90) is a full exit: nothing crosses it, and it rests by evicting T1's own NO buy, the newest order at the worst level, whose $1.05 lock comes back to T1 as credit. Then T2 lists 1.2 of its 1.5 NO at 84¢ ($1.008, x 16), which brings the bids to side_cap 2; its whole free 0.3 NO at 60¢ (x 40) would evict that same listing, but with a SELL_NO of its own resting it is not a full exit: BelowMinimum (R3.6 reads the book before R6 evicts).", Cfg { side_cap: 2, ..ON }, &K4, 0, 105 * D, 50);
    sc.ok(2, order(BuyNo, 30, 4, Gtc));
    let p = sc.ok(1, lots(BuyYes, 70, 150, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.outcome), (FillType::Mint, 70, Outcome::Filled));
    let own = sc.ok(1, order(BuyNo, 10, 10, Gtc));
    assert_eq!((own.outcome, sc.sim.book.head.count), (Outcome::Rest, [1, 2]));
    let p = sc.ok(1, lots(SellYes, 60, 150, Gtc));
    assert_eq!((p.outcome, p.fills.len(), p.evicted.map(|e| (e.id, e.owner, e.kind))), (Outcome::Rest, 0, Some((own.id, key(1), BuyNo))));
    assert_eq!((sc.sim.pos[1].yes, sc.sim.pos[1].credit), (0, own.lock));
    let listed = sc.ok(2, lots(SellNo, 84, 120, Gtc));
    assert_eq!((listed.outcome, sc.sim.book.head.count), (Outcome::Rest, [2, 2]));
    sc.refused(Op::Place(2, lots(SellNo, 60, 30, Gtc)), BookError::BelowMinimum);
    out.push(sc.finish());

    let r1 = Cfg { rate_max: 1, rate_window: 60, ..Cfg::DEFAULT };
    let mut sc = Scenario::new(t, "feed_halted_before_rate_limited", "R3's order: FeedHalted (R3.2) comes before RateLimited (R3.8). rate_max 1, rate_window 60. T1's one action, a YES bid at t 1, opens its window until t 61; T2 takes it with NO at t 2 (MINT). At t 3 the feed halts. At t 4 T1 is rate-limited, yet its YES and NO buys are FeedHalted, the earlier check, while its whole 2 YES at 30¢ ($0.60), a full exit, passes the halt and R3.6 and is RateLimited. At t 61 its window has ended: a buy is still FeedHalted, and the same sell fills the seed at 50¢, which switches the void to 50/50.", r1, &K4, 0, 105 * D, 50);
    sc.at(1);
    sc.ok(1, order(BuyYes, 60, 2, Gtc));
    sc.at(2);
    let p = sc.ok(2, order(BuyNo, 50, 2, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.outcome), (FillType::Mint, 60, Outcome::Filled));
    sc.at(3);
    sc.op(Op::Halt).unwrap();
    sc.at(4);
    assert_eq!(window(&sc, 1), (1, 1));
    sc.refused(Op::Place(1, order(BuyYes, 55, 2, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(1, order(BuyNo, 45, 3, Gtc)), BookError::FeedHalted);
    sc.refused(Op::Place(1, order(SellYes, 30, 2, Gtc)), BookError::RateLimited);
    sc.at(61);
    sc.refused(Op::Place(1, order(BuyYes, 55, 2, Gtc)), BookError::FeedHalted);
    let p = sc.ok(1, order(SellYes, 30, 2, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].x, p.outcome, sc.sim.m.any_transfer), (SEED_ID, 50, Outcome::Filled, true));
    assert_eq!(window(&sc, 1), (61, 1));
    out.push(sc.finish());

    out
}

/* ── the fourth build round (2026-12-12): coverage only, no rule changes ── */

/// The ids of key k's resting orders of one kind, oldest first.
fn resting_ids(sc: &Scenario, k: usize, kind: Kind) -> Vec<u64> {
    let mut ids: Vec<u64> = sc.sim.book.slots.iter().filter(|s| s.kind == kind.code() && s.owner == key(k)).map(|s| s.id).collect();
    ids.sort();
    ids
}

/// The cases the spec's "fourth round" list asks for. Each pins a shortcut an
/// implementation could take in tracking R3.6 instead of reading the book,
/// which the TypeScript port will need: one slot holding the key's first
/// resting sell (the mirror order of two remainders, the older cancelled
/// first); a count of resting sells that skips a sell resting after it partly
/// filled as a taker; a count that an eviction lowers twice; and a full exit
/// let through its key's own order (R4's SelfTrade, in the MERGE region).
/// Solana reads R3.6 from the book and OP's replay checks its count after
/// every step, so neither chain moves. Appended after the third round, so no
/// earlier scenario moves.
fn fourth_round(t: &mut Tally) -> Vec<J> {
    const K4: [&str; 4] = ["author", "t1", "t2", "t3"];
    const K5: [&str; 5] = ["author", "t1", "t2", "t3", "t4"];
    let lots = |kind, price, n: u64, tif| NewOrder { kind, price, qty: n * LOT, tif };
    let mut out = Vec::new();

    let mut sc = Scenario::new(t, "two_remainders_older_cancelled_first", "The mirror order of two_remainders_under_min_trade_on_one_side (R3.6, Risk 13): the older remainder is cancelled first. T1 holds 5 YES (a MINT with T3). It lists 2 YES at 55¢ ($1.10), and T2 buys 1.5 of them with a YES bid of $1.05 at 70¢; it lists 2 more at 52¢ ($1.04), and T2 buys 1.9 at 54¢ ($1.026). T1 now rests 0.5 YES at 55¢ ($0.275, the older) and 0.1 at 52¢ ($0.052, the newer), with 1 YES free. It cancels the older one: its whole free 1.5 YES at 40¢ ($0.60) is BelowMinimum while only the newer one rests. Once it cancels that one too, its whole 1.6 YES at 40¢ ($0.64) is a full exit, which fills the seed at 50¢. R3.6 reads the book: a record of only the key's first resting sell would have taken the 1.5 as a full exit.", ON, &K4, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 5, Gtc));
    sc.ok(3, order(BuyNo, 40, 5, Gtc));
    let older = sc.ok(1, order(SellYes, 55, 2, Gtc));
    let p = sc.ok(2, lots(BuyYes, 70, 150, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].maker_left), (older.id, FillType::NormalYes, 50 * LOT));
    let newer = sc.ok(1, order(SellYes, 52, 2, Gtc));
    let p = sc.ok(2, lots(BuyYes, 54, 190, Gtc));
    assert_eq!((p.fills.len(), p.fills[0].maker_id, p.fills[0].maker_left, p.outcome), (1, newer.id, 10 * LOT, Outcome::Filled));
    assert!(sc.two_small_sells_on_one_side() && sc.sim.pos[1].yes == SH, "two remainders under $1, and 1 YES free");
    assert_eq!(resting_ids(&sc, 1, SellYes), [older.id, newer.id]);
    sc.op(Op::Cancel(1, older.id)).unwrap();
    assert_eq!((resting_ids(&sc, 1, SellYes), sc.sim.pos[1].yes), (vec![newer.id], 150 * LOT), "only the newer remainder rests");
    sc.refused(Op::Place(1, lots(SellYes, 40, 150, Gtc)), BookError::BelowMinimum);
    sc.op(Op::Cancel(1, newer.id)).unwrap();
    let p = sc.ok(1, lots(SellYes, 40, 160, Gtc));
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type, p.proceeds), (Outcome::Filled, SEED_ID, FillType::NormalYes, 800_000));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_beside_a_sell_rested_after_a_partial_fill", "A sell that rests after partly filling as a taker rests like any sell, so it blocks its key's full exit of that side (R3.6). T1's NO buy of 5 at 50¢ meets the seed (MINT at x 50), and T2 rests a NO buy (an ask) of 3 at 45¢ (x 55). T1 sells 4 NO at 45¢ ($1.80, x 55): it takes T2's 3 (NORMAL_NO at x 55, $1.35 to T1), and its last 1 NO rests ($0.45). With 1 NO free and that remainder resting, T1's whole free 1 NO at 40¢ ($0.40) is BelowMinimum. T3's NO buy of 3 at 45¢ takes the remainder (NORMAL_NO at x 55) and rests its other 2; the identical sell is then a full exit, which fills against T3 at x 55 ($0.45). A count of resting sells that skipped one resting after a fill in its own instruction would have accepted the first.", ON, &K4, 0, 105 * D, 50);
    let p = sc.ok(1, order(BuyNo, 50, 5, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.outcome, sc.sim.pos[1].no), (SEED_ID, FillType::Mint, Outcome::Filled, 5 * SH));
    let ask = sc.ok(2, order(BuyNo, 45, 3, Gtc));
    assert_eq!(ask.outcome, Outcome::Rest);
    let part = sc.ok(1, order(SellNo, 45, 4, Gtc));
    assert_eq!(
        (part.fills.len(), part.fills[0].maker_id, part.fills[0].fill_type, part.fills[0].x, part.proceeds, part.outcome, part.rested),
        (1, ask.id, FillType::NormalNo, 55, 1_350_000, Outcome::Rest, SH),
        "a sell that rests after partly filling as a taker"
    );
    assert_eq!((resting_ids(&sc, 1, SellNo), sc.sim.pos[1].no), (vec![part.id], SH));
    let exit = order(SellNo, 40, 1, Gtc);
    sc.refused(Op::Place(1, exit), BookError::BelowMinimum);
    let t3 = sc.ok(3, order(BuyNo, 45, 3, Gtc));
    assert_eq!((t3.fills[0].maker_id, t3.fills[0].fill_type, t3.fills[0].maker_left, t3.outcome), (part.id, FillType::NormalNo, 0, Outcome::Rest));
    let p = sc.ok(1, exit);
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].x, p.proceeds, sc.sim.pos[1].no), (Outcome::Filled, t3.id, FillType::NormalNo, 55, 450_000, 0));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_after_one_of_two_sells_was_evicted", "A key with two resting sells of one side loses one to an eviction (R3.6, R6): its whole free balance under $1 is still BelowMinimum while the other rests, and a full exit once that one has ended. side_cap 2. T1 and T2 MINT 4 at YES 60¢. T1 lists 1.2 YES at 90¢ ($1.08) and then 1.5 at 80¢ ($1.20), which brings the asks to side_cap 2. T3's NO buy (an ask) of 7 at 15¢ ($1.05, x 85) evicts T1's older listing, the newest order at the worst level (x 90), and its 1.2 YES come back: 2.5 YES free. T1's whole free 2.5 YES at 30¢ ($0.75) is BelowMinimum while its 80¢ listing rests. T4 buys that listing (1.5 YES at 80¢, NORMAL_YES); the identical sell is then a full exit, which fills the seed at 50¢ ($1.25). A count of resting sells that an eviction lowered twice would have accepted the first.", Cfg { side_cap: 2, ..ON }, &K5, 0, 105 * D, 50);
    sc.ok(1, order(BuyYes, 60, 4, Gtc));
    let p = sc.ok(2, order(BuyNo, 40, 4, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, sc.sim.pos[1].yes), (FillType::Mint, 60, 4 * SH));
    let older = sc.ok(1, lots(SellYes, 90, 120, Gtc));
    let newer = sc.ok(1, lots(SellYes, 80, 150, Gtc));
    assert_eq!((older.outcome, newer.outcome, sc.sim.book.head.count), (Outcome::Rest, Outcome::Rest, [1, 2]));
    assert_eq!(resting_ids(&sc, 1, SellYes), [older.id, newer.id]);
    let p = sc.ok(3, order(BuyNo, 15, 7, Gtc));
    assert_eq!((p.outcome, p.fills.len(), p.evicted.map(|e| (e.id, e.owner, e.left))), (Outcome::Rest, 0, Some((older.id, key(1), 120 * LOT))));
    assert_eq!((resting_ids(&sc, 1, SellYes), sc.sim.pos[1].yes), (vec![newer.id], 250 * LOT), "one of the two evicted, and the other rests");
    let exit = lots(SellYes, 30, 250, Gtc);
    sc.refused(Op::Place(1, exit), BookError::BelowMinimum);
    let p = sc.ok(4, lots(BuyYes, 80, 150, Gtc));
    assert_eq!((p.fills.len(), p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].maker_left, p.outcome), (1, newer.id, FillType::NormalYes, 0, Outcome::Filled));
    let p = sc.ok(1, exit);
    assert_eq!((p.outcome, p.fills[0].maker_id, p.fills[0].fill_type, p.proceeds), (Outcome::Filled, SEED_ID, FillType::NormalYes, 1_250_000));
    out.push(sc.finish());

    let mut sc = Scenario::new(t, "full_exit_crossing_its_own_sell_no", "R3.6 says only that an exit is allowed; matching still applies (R4). T2 rests a NO buy (an ask) of 4 at 30¢ (x 70), and T1 takes 1.5 of it with YES at 70¢ ($1.05, MINT). T1's NO buy of 3 at 50¢ meets the seed (MINT at x 50), and T1 lists 2.5 of its NO at 40¢ ($1.00): a SELL_NO at x 60, the best bid. T1's whole 1.5 YES at 55¢ ($0.825) is a full exit priced to cross that SELL_NO (55¢ + 40¢ is $1 or less: the MERGE region), so it reaches its own order first: SelfTrade. At 65¢ ($0.975; 65¢ + 40¢ is over $1) it crosses nothing, and it is accepted and rests. No share has changed hands, so the void refunds: a MERGE with its own order would have set any_transfer, a wash inside one wallet (R10).", ON, &K4, 0, 105 * D, 50);
    sc.ok(2, order(BuyNo, 30, 4, Gtc));
    let p = sc.ok(1, lots(BuyYes, 70, 150, Gtc));
    assert_eq!((p.fills[0].fill_type, p.fills[0].x, p.outcome), (FillType::Mint, 70, Outcome::Filled));
    let p = sc.ok(1, order(BuyNo, 50, 3, Gtc));
    assert_eq!((p.fills[0].maker_id, p.fills[0].fill_type, p.fills[0].x, p.outcome), (SEED_ID, FillType::Mint, 50, Outcome::Filled));
    let own = sc.ok(1, lots(SellNo, 40, 250, Gtc));
    assert_eq!((own.outcome, own.fills.len(), sc.sim.pos[1].yes, sc.sim.pos[1].no), (Outcome::Rest, 0, 150 * LOT, 50 * LOT));
    let best_bid = {
        let mut copy = sc.sim.book.clone();
        let b = copy.view();
        b.best(Side::Bid).unwrap().map(|i| b.slot(i).unwrap().id)
    };
    assert_eq!(best_bid, Some(own.id), "T1's own SELL_NO is the best bid");
    let crossing = lots(SellYes, 55, 150, Gtc);
    assert!(sc.sim.full_exit(1, crossing) && value(crossing.qty, crossing.price).unwrap() < sc.sim.m.min_trade, "a full exit under $1");
    assert!(SellYes.axis(crossing.price) <= SellNo.axis(40), "the MERGE region: YES + NO at $1 or less");
    sc.refused(Op::Place(1, crossing), BookError::SelfTrade);
    let apart = lots(SellYes, 65, 150, Gtc);
    assert!(sc.sim.full_exit(1, apart) && SellYes.axis(apart.price) > SellNo.axis(40));
    let p = sc.ok(1, apart);
    assert_eq!((p.outcome, p.fills.len(), sc.sim.pos[1].yes), (Outcome::Rest, 0, 0));
    assert_eq!((sc.sim.m.any_transfer, sc.sim.settle(Ending::Void).unwrap().rule), (false, "refund"), "only MINTs filled: the void refunds");
    out.push(sc.finish());

    out
}
