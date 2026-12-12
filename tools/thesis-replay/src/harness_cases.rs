//! Harness-only cases: markets the harness builds itself, outside the shared
//! file, for what the file's scenarios do not show on chain (THESIS-BOOK-SPEC.md,
//! "Solana prediction-escrow" items 5 and 9, second round, 2026-12-12). Every
//! figure here is worked out from the rules (R1, R5–R7, R9, R10), not read back
//! from the program.
//!
//! - owed_nothing_after_a_sale (YES, NO, the 50/50 void) and
//!   owed_nothing_no_sale (YES, NO, the refund void): once the market settles,
//!   with orders still resting, every position R10 owes nothing (losing shares,
//!   shares sold away, or none at all, and no credit) closes with no claim and
//!   no transfer after its owner has closed its own USDC account, so a claim
//!   could not even name one; a position owed anything is refused
//!   (PositionNotEmpty) until it is claimed; one owed nothing whose owner still
//!   rests an order is refused (BookNotEmpty) until the crank gives it back.
//!   Then the rest are claimed, and the book, the positions, the legs and the
//!   market close, the market sweeping only a stray transfer.
//! - worst_logs: place_order at fill_cap 32 (FILL_CAP_MAX) with an eviction
//!   logs OrderPlaced, 32 Filled and the victim's OrderEnded; close_orders asked
//!   for 255 gives back 32 orders, the most a call returns, and asked for 33 the
//!   same 32. Both worst cases must log under Solana's 10,000 bytes; their bytes
//!   are reported. Then the crank gives back the rest, the market settles and
//!   every key is paid exactly once, the maker's losing position closing with
//!   no claim.

use crate::chain::*;
use crate::harness_only::r10;
use crate::replay::base_terms;
use serde_json::{Value, json};
use solana_instruction::AccountMeta;
use std::collections::{BTreeMap, HashMap};

/// The cases, in the order they run.
pub const NAMES: [&str; 3] = ["owed_nothing_after_a_sale", "owed_nothing_no_sale", "worst_logs"];

const SHARE: u64 = 1_000_000;
/// Every market here closes as the file's do, a day after creation.
const CLOSES_AT: i64 = 86_400;
/// thesis.rs CLOSE_ORDERS_MAX: close_orders gives back at most 32 orders a
/// call, whatever `max` asks (spec item 5).
const CLOSE_ORDERS_MAX: usize = 32;
/// The order events' log lines ("Program data: " and the base64 of the
/// discriminator and Borsh fields), fixed in size: OrderPlaced, Filled and
/// OrderEnded (thesis.rs pins the same three in
/// the_order_events_fit_the_log_limit).
const PLACED_LINE: usize = 182;
const FILLED_LINE: usize = 190;
const ENDED_LINE: usize = 146;

/// What a key holds: free YES, free NO, paid_value, rake_paid, credit.
#[derive(Clone, Copy, Default, Debug)]
struct P {
    yes: u64,
    no: u64,
    paid: u64,
    rake: u64,
    credit: u64,
}

impl P {
    /// Every ending here is one R10 names, so this is never the 0 fallback.
    fn owed(&self, ending: &str, rule: &str) -> u64 {
        r10(ending, rule, self.yes, self.no, self.paid, self.credit).unwrap_or(0)
    }
}

/// One fill as its Filled event reports it.
struct F {
    maker_id: u64,
    maker: &'static str,
    ty: &'static str,
    x: u64,
    qty: u64,
    maker_left: u64,
    maker_value: u64,
    maker_rake: u64,
    taker_value: u64,
    taker_rake: u64,
}

/// One placement as its OrderPlaced reports it, its fills, and the order it
/// evicted: (id, owner, left, lock).
struct Pl {
    id: u64,
    outcome: &'static str,
    pulled: u64,
    proceeds: u64,
    rested: u64,
    lock: u64,
    fills: Vec<F>,
    evicted: Option<(u64, &'static str, u64, u64)>,
}

impl Pl {
    /// An order that rests whole: nothing crossed it.
    fn rests(id: u64, qty: u64, lock: u64) -> Pl {
        Pl { id, outcome: "rest", pulled: lock, proceeds: 0, rested: qty, lock, fills: vec![], evicted: None }
    }
}

/// A resting order as the crank gives it back: (id, owner, left, lock).
type Back = (u64, &'static str, u64, u64);

/// A buy's lock for `left` at `p` after `vf` of fills (R7, R11.4).
fn lock(left: u64, p: u64, vf: u64, rake: u64) -> u64 {
    value(left, p) + rk(vf + value(left, p), rake) - rk(vf, rake)
}

/// R5's split of one buyer's rake r: (Sigma, author, creator).
fn legs_of(r: u64, rake: u64, author_bps: u64, creator_bps: u64) -> [u64; 3] {
    let a = r * author_bps / rake;
    let cr = r * creator_bps / rake;
    [r - a - cr, a, cr]
}

/// Runs one labelled step of a case with its own comparison record, and
/// records its mismatches under the case's name. True when it had none.
fn step<R>(rep: &mut Report, case: &str, label: &str, op: &str, f: impl FnOnce(&mut Report, &mut Cmp) -> R) -> (R, bool) {
    let mut fields = std::mem::take(&mut rep.fields);
    let mut checks = rep.checks;
    let (r, mm) = {
        let mut c = Cmp::new(&mut fields, &mut checks);
        let r = f(rep, &mut c);
        let mm = std::mem::take(&mut c.mm);
        (r, mm)
    };
    rep.fields = fields;
    rep.checks = checks;
    let ok = mm.is_empty();
    record(rep, &format!("case:{case}"), label, op, mm);
    (r, ok)
}

impl<'e, 'a> Scen<'e, 'a> {
    /// A placement that must be accepted exactly as `want` says: its events in
    /// order (OrderPlaced, a Filled per fill, the victim's OrderEnded) and its
    /// money. The new order's position is the key's from then on.
    fn place_as(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, k: &str, (kind, price, qty, ioc): (&str, u64, u64, bool), makers: &[&str], want: &Pl) -> Option<Sent> {
        let rem = makers.iter().filter_map(|m| self.pos.get(*m)).map(|p| AccountMeta::new(*p, false)).collect();
        let Some(ix) = self.ix_place(k, kind, price, qty, ioc, rem) else {
            c.fail("place", "a known kind by a key of the case", format!("{kind} by {k}"), "case design");
            return None;
        };
        let sn = self.accepted(ch, stats, c, "result", "place_order", vec![self.cu_ix(), ix], &[&self.kp[k]])?;
        let kind_code = c.code("placed.kind_name", "order kind", kind, kind_code(kind).map(|x| x - 1));
        let outcome = c.code("placed.outcome_name", "outcome", want.outcome, outcome_code(want.outcome));
        ch.has_pos.insert(k.to_string());
        let mut evs = vec![Ev::Want(
            "OrderPlaced",
            "placed".into(),
            vec![
                ("market", "market".into()),
                ("id", want.id.to_string()),
                ("owner", k.to_string()),
                ("kind", kind_code),
                ("price", price.to_string()),
                ("qty", qty.to_string()),
                ("ioc", ioc.to_string()),
                ("pulled", want.pulled.to_string()),
                ("proceeds", want.proceeds.to_string()),
                ("rested", want.rested.to_string()),
                ("lock", want.lock.to_string()),
                ("outcome", outcome),
                ("fills", want.fills.len().to_string()),
            ],
        )];
        for (j, f) in want.fills.iter().enumerate() {
            let fill_type = c.code(&format!("fills[{j}].type_name"), "fill type", f.ty, fill_type_code(f.ty));
            evs.push(Ev::Want(
                "Filled",
                format!("fills[{j}]"),
                vec![
                    ("market", "market".into()),
                    ("maker_id", f.maker_id.to_string()),
                    ("maker", f.maker.to_string()),
                    ("fill_type", fill_type),
                    ("x", f.x.to_string()),
                    ("qty", f.qty.to_string()),
                    ("maker_left", f.maker_left.to_string()),
                    ("maker_value", f.maker_value.to_string()),
                    ("maker_rake", f.maker_rake.to_string()),
                    ("taker_value", f.taker_value.to_string()),
                    ("taker_rake", f.taker_rake.to_string()),
                ],
            ));
        }
        if let Some((id, owner, left, lk)) = want.evicted {
            evs.push(self.back_event("evicted".into(), (id, owner, left, lk), "3"));
        }
        self.cmp_events(c, &self.sent_events(&[&sn]), &evs);
        self.check_money(ch, c, std::slice::from_ref(&sn), k, want.pulled, want.proceeds);
        Some(sn)
    }

    /// An OrderEnded for an order given back: evicted (3) or closed (2).
    fn back_event(&self, label: String, (id, owner, left, lk): Back, reason: &str) -> Ev {
        Ev::Want(
            "OrderEnded",
            label,
            vec![
                ("market", "market".into()),
                ("id", id.to_string()),
                ("owner", owner.to_string()),
                ("reason", reason.to_string()),
                ("left", left.to_string()),
                ("lock", lk.to_string()),
            ],
        )
    }

    /// Each position, field by field, against what the case worked out.
    fn positions_are(&self, ch: &Chain, c: &mut Cmp, want: &BTreeMap<&'static str, P>) {
        for (k, p) in want {
            match self.position_v(ch, k) {
                Some(v) => {
                    for (f, w) in [("yes", p.yes), ("no", p.no), ("paid_value", p.paid), ("rake_paid", p.rake), ("credit", p.credit)] {
                        c.eq(&format!("positions[{k}].{f}"), w, s(&v[f]));
                    }
                }
                None => c.fail(&format!("positions[{k}]"), "exists", "missing", ""),
            }
        }
    }

    /// The book's order ids, bids then asks, each in priority order.
    fn book_ids(&self, ch: &Chain, c: &mut Cmp, field: &str, bids: &[u64], asks: &[u64]) {
        match self.read_book(ch) {
            Some(b) => {
                c.eq(&format!("{field}.integrity"), "ok", if b.problems.is_empty() { "ok".to_string() } else { b.problems.join("; ") });
                let ids = |sd: usize| b.sides[sd].iter().map(|o| o.id.to_string()).collect::<Vec<_>>().join(",");
                let want = |v: &[u64]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",");
                c.eq(&format!("{field}.bids"), want(bids), ids(0));
                c.eq(&format!("{field}.asks"), want(asks), ids(1));
            }
            None => c.fail(field, "a book", "missing", ""),
        }
    }

    /// close_orders(max) naming `owners`' positions in crank order: it must
    /// give back exactly `want`, in order, each with its OrderEnded (reason 2),
    /// and move no USDC.
    fn crank_gives(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, op: &str, owners: &[&str], max: u64, want: &[Back]) -> Option<Sent> {
        let owners: Vec<String> = owners.iter().map(|o| o.to_string()).collect();
        let ix = self.ix_close_orders(&owners, max as usize);
        let sn = self.accepted(ch, stats, c, "result", op, vec![self.cu_ix(), ix], &[])?;
        let evs: Vec<Ev> = want.iter().enumerate().map(|(j, b)| self.back_event(format!("ended[{j}]"), *b, "2")).collect();
        self.cmp_events(c, &self.sent_events(&[&sn]), &evs);
        c.eq("transfers", 0, self.transfers(&sn).len());
        Some(sn)
    }
}

/// owed_nothing_after_a_sale (`sale`) and owed_nothing_no_sale: see the module.
///
/// The author seeds $105 at 50¢ (order 1, 200 shares); t1 buys 10 NO at 50¢
/// from the seed (MINT); t2 rests a NO bid at 45¢ and t3 takes it with YES at
/// 55¢ (MINT); t4 rests a NO bid at 40¢; with a sale, t1 sells its 10 NO into
/// it (NORMAL_NO, so a share changes hands); t5's IOC YES bid at 10¢ crosses
/// nothing, leaving it an empty position.
fn owed_nothing(env: &Env, constants: &Value, rep: &mut Report, sale: bool) -> (bool, String) {
    let name = if sale { NAMES[0] } else { NAMES[1] };
    let keys: [&'static str; 6] = ["author", "t1", "t2", "t3", "t4", "t5"];
    let mut sc = base_terms(constants, name);
    sc["keys"] = json!(keys);
    let (rake, ab, cb) = (u(&sc["rake_bps"]), u(&sc["author_bps"]), u(&sc["creator_bps"]));
    let (scn, mut ch) = Scen::new(env, &sc, &HashMap::new());
    let mut ok = true;
    let (set_up, k) = step(rep, name, "setup", "setup", |rep, c| scn.setup(&mut ch, &mut rep.stats, c));
    ok &= k;
    if !set_up {
        return (false, format!("{name}: setup failed"));
    }

    // The figures (R1, R5, R7). Every value is a multiple of 100 units, so at
    // 500 bps no rake rounds.
    let q = 10 * SHARE;
    let seed = 200 * SHARE; // $105 at 50¢: floor(105,000,000 ÷ (105 × 50)) lots
    let seed_amount = lock(seed, 50, 0, rake);
    let (v1, r1) = (value(q, 50), rk(value(q, 50), rake)); // t1's NO at 50, and the seed's YES at x 50
    let (v2, r2) = (value(q, 45), rk(value(q, 45), rake)); // t2's NO at 45
    let (v3, r3) = (value(q, 55), rk(value(q, 55), rake)); // t3's YES at x 55
    let (v4, r4) = (value(q, 40), rk(value(q, 40), rake)); // t4's NO at 40; the price t1 sells at
    let seed_left = seed - q;
    let seed_lock = lock(seed_left, 50, v1, rake);
    let t4_lock = lock(q, 40, 0, rake);
    let t5_id = if sale { 7 } else { 6 };
    let mut rakes = vec![r1, r1, r3, r2];
    if sale {
        rakes.push(r4);
    }
    let legs = rakes.iter().fold([0u64; 3], |acc, r| {
        let l = legs_of(*r, rake, ab, cb);
        [acc[0] + l[0], acc[1] + l[1], acc[2] + l[2]]
    });
    let vault = seed_amount + (v1 + r1) + lock(q, 45, 0, rake) + (v3 + r3) + t4_lock - if sale { v4 } else { 0 };

    // The trading steps, all at the open.
    let (created, k) = step(rep, name, "create", "create_thesis_market", |rep, c| {
        let ix = scn.create_ix("author", &seed_amount.to_string(), 50);
        let Some(sn) = scn.accepted(&mut ch, &mut rep.stats, c, "result", "create_thesis_market", vec![ix], &[&scn.kp["author"]]) else {
            return false;
        };
        ch.has_pos.insert("author".into());
        scn.check_money(&mut ch, c, std::slice::from_ref(&sn), "author", seed_amount, 0);
        scn.book_ids(&ch, c, "book", &[1], &[]);
        true
    });
    ok &= k;
    if !created {
        return (false, format!("{name}: the create was refused"));
    }
    // (label, key, (kind, price, qty, IOC), makers, what it does)
    let mut orders: Vec<(&str, &str, (&str, u64, u64, bool), &[&str], Pl)> = vec![
        (
            "t1 buys NO from the seed",
            "t1",
            ("BUY_NO", 50, q, false),
            &["author"],
            Pl {
                id: 2,
                outcome: "filled",
                pulled: v1 + r1,
                proceeds: 0,
                rested: 0,
                lock: 0,
                fills: vec![F { maker_id: 1, maker: "author", ty: "MINT", x: 50, qty: q, maker_left: seed_left, maker_value: v1, maker_rake: r1, taker_value: v1, taker_rake: r1 }],
                evicted: None,
            },
        ),
        ("t2 rests a NO bid", "t2", ("BUY_NO", 45, q, false), &[], Pl::rests(3, q, lock(q, 45, 0, rake))),
        (
            "t3 takes it with YES",
            "t3",
            ("BUY_YES", 55, q, false),
            &["t2"],
            Pl {
                id: 4,
                outcome: "filled",
                pulled: v3 + r3,
                proceeds: 0,
                rested: 0,
                lock: 0,
                fills: vec![F { maker_id: 3, maker: "t2", ty: "MINT", x: 55, qty: q, maker_left: 0, maker_value: v2, maker_rake: r2, taker_value: v3, taker_rake: r3 }],
                evicted: None,
            },
        ),
        ("t4 rests a NO bid", "t4", ("BUY_NO", 40, q, false), &[], Pl::rests(5, q, t4_lock)),
    ];
    if sale {
        orders.push((
            "t1 sells its NO into t4's bid",
            "t1",
            ("SELL_NO", 40, q, false),
            &["t4"],
            Pl {
                id: 6,
                outcome: "filled",
                pulled: 0,
                proceeds: v4,
                rested: 0,
                lock: 0,
                fills: vec![F { maker_id: 5, maker: "t4", ty: "NORMAL_NO", x: 60, qty: q, maker_left: 0, maker_value: v4, maker_rake: r4, taker_value: v4, taker_rake: 0 }],
                evicted: None,
            },
        ));
    }
    orders.push((
        "t5's IOC crosses nothing",
        "t5",
        ("BUY_YES", 10, q, true),
        &[],
        Pl { id: t5_id, outcome: "ioc", pulled: 0, proceeds: 0, rested: 0, lock: 0, fills: vec![], evicted: None },
    ));
    for (label, key, order, makers, want) in &orders {
        let (accepted, k) = step(rep, name, label, "place_order", |rep, c| scn.place_as(&mut ch, &mut rep.stats, c, key, *order, makers, want).is_some());
        ok &= k;
        if !accepted {
            return (false, format!("{name}: {label} was refused"));
        }
    }

    // What each key holds, and what rests, before the close.
    let mut held: BTreeMap<&'static str, P> = BTreeMap::new();
    held.insert("author", P { yes: q, paid: v1, rake: r1, ..P::default() });
    held.insert("t1", if sale { P { paid: v1, rake: r1, ..P::default() } } else { P { no: q, paid: v1, rake: r1, ..P::default() } });
    held.insert("t2", P { no: q, paid: v2, rake: r2, ..P::default() });
    held.insert("t3", P { yes: q, paid: v3, rake: r3, ..P::default() });
    held.insert("t4", if sale { P { no: q, paid: v4, rake: r4, ..P::default() } } else { P::default() });
    held.insert("t5", P::default());
    let mut resting: Vec<Back> = vec![(1, "author", seed_left, seed_lock)];
    if !sale {
        resting.push((5, "t4", q, t4_lock));
    }
    ok &= step(rep, name, "before the close", "state", |_, c| {
        scn.positions_are(&ch, c, &held);
        scn.book_ids(&ch, c, "book", &[1], if sale { &[] } else { &[5] });
        match scn.market_v(&ch) {
            Some(m) => {
                c.eq("market.sets", 2 * q, s(&m["sets"]));
                c.eq("market.any_transfer", sale, s(&m["any_transfer"]));
                c.eq("market.legs", format!("{:?}", legs), format!("[{}, {}, {}]", s(&m["leg_sigma"]), s(&m["leg_author"]), s(&m["leg_creator"])));
                c.eq("market.open_positions", keys.len(), s(&m["open_positions"]));
            }
            None => c.fail("market", "exists", "missing", ""),
        }
        c.eq("vault", vault, scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
    })
    .1;

    // After the crank, each owner holds its returned lock as credit.
    let mut after: BTreeMap<&'static str, P> = held.clone();
    for (_, owner, _, lk) in &resting {
        after.get_mut(owner).unwrap().credit += lk;
    }
    let endings: [(&str, &str); 3] = if sale { [("YES", ""), ("NO", ""), ("VOID", "half")] } else { [("YES", ""), ("NO", ""), ("VOID", "refund")] };
    let mut closed_total = 0u64;
    for (ending, rule) in endings {
        let label = if ending == "VOID" { format!("VOID {rule}") } else { ending.to_string() };
        let total: u64 = after.values().map(|p| p.owed(ending, rule)).sum::<u64>() + legs.iter().sum::<u64>();
        let mut ch = ch.clone();
        let (settled, k) = step(rep, name, &format!("{label}: settle"), "settle", |rep, c| {
            c.eq_note("payouts_plus_legs", vault, total, "the case's own figures: R10 pays out the vault");
            scn.settle_market(&mut ch, ending, rule, &mut rep.stats, c, "settle")
        });
        ok &= k;
        if !settled {
            continue;
        }
        // With the orders still resting: owed anything, PositionNotEmpty; owed
        // nothing with an order resting, BookNotEmpty; owed nothing and
        // resting nothing, it closes now, with no claim and no USDC account.
        let mut closed = 0u64;
        for k in keys {
            let p = held[k];
            let rests = resting.iter().any(|b| b.1 == k);
            let (_, good) = step(rep, name, &format!("{label}: close {k} before the crank"), "close_thesis_position", |rep, c| {
                let stats = &mut rep.stats;
                let ix = || vec![scn.ix_close_position(k)];
                if p.owed(ending, rule) > 0 {
                    scn.refused(&mut ch, stats, c, "close_position", "close_thesis_position(refused)", ix(), &[], "PositionNotEmpty");
                    return;
                }
                if rests {
                    scn.refused(&mut ch, stats, c, "close_position", "close_thesis_position(refused)", ix(), &[], "BookNotEmpty");
                    return;
                }
                // Its owner closes its own USDC account: burn, then close.
                let bal = scn.token_amount(&ch, &scn.token[k]).unwrap_or(0);
                if scn.accepted(&mut ch, stats, c, "close_token_account", "close_token_account", scn.ix_close_token_account(k, bal), &[&scn.kp[k]]).is_none() {
                    return;
                }
                c.eq("token_account", "gone", Scen::gone(&ch, &scn.token[k]));
                // A claim cannot name an account to pay; the close needs none.
                scn.refused(&mut ch, stats, c, "claim_with_no_token_account", "claim_thesis(no token account)", vec![scn.ix_claim(k)], &[], "AccountNotInitialized");
                let vault0 = scn.token_amount(&ch, &scn.vault);
                scn.close_position(&mut ch, stats, c, "close_position.owed_nothing", k);
                c.eq("vault_unchanged", vault0.unwrap_or(u64::MAX), scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
                if !ch.has_pos.contains(k) {
                    closed += 1;
                }
                // Closed once: a second close finds no position.
                scn.refused(&mut ch, stats, c, "close_position.again", "close_thesis_position(refused)", ix(), &[], "AccountNotInitialized");
            });
            ok &= good;
        }
        closed_total += closed;
        *rep.cases.closed_owed_nothing.entry(label.clone()).or_default() += closed;
        // The crank gives the resting orders back; then the book closes.
        let owners: Vec<&str> = resting.iter().map(|b| b.1).collect();
        ok &= step(rep, name, &format!("{label}: the crank"), "close_orders", |rep, c| {
            scn.crank_gives(&mut ch, &mut rep.stats, c, "close_orders", &owners, 16, &resting);
        })
        .1;
        ok &= step(rep, name, &format!("{label}: the book closes"), "close_thesis_book", |rep, c| {
            let stats = &mut rep.stats;
            scn.refused(&mut ch, stats, c, "close_market.before_book", "close_thesis_market(refused)", vec![scn.ix_close_market()], &[], "BookOpen");
            scn.close_book(&mut ch, stats, c, "close_book");
            scn.refused(&mut ch, stats, c, "close_market.before_positions", "close_thesis_market(refused)", vec![scn.ix_close_market()], &[], "PositionsOpen");
        })
        .1;
        // The rest: each owed something, refused until claimed, then closed.
        let pay_kind = if ending == "VOID" { "2" } else { "1" };
        for k in keys {
            if !ch.has_pos.contains(k) {
                continue;
            }
            let owed = after[k].owed(ending, rule);
            ok &= step(rep, name, &format!("{label}: {k} claims, then closes"), "claim_thesis", |rep, c| {
                if owed > 0 {
                    scn.refused(&mut ch, &mut rep.stats, c, "close_position.before_claim", "close_thesis_position(refused)", vec![scn.ix_close_position(k)], &[], "PositionNotEmpty");
                    scn.claim(&mut ch, rep, c, "claim", k, pay_kind, owed);
                }
                scn.close_position(&mut ch, &mut rep.stats, c, "close_position", k);
            })
            .1;
        }
        // The legs, then the market close sweeps only a stray transfer.
        ok &= step(rep, name, &format!("{label}: the market closes"), "close_thesis_market", |rep, c| {
            let stats = &mut rep.stats;
            match scn.market_v(&ch) {
                Some(m) => {
                    c.eq("open_positions", "0", s(&m["open_positions"]));
                }
                None => c.fail("market", "exists", "missing", ""),
            }
            scn.refused(&mut ch, stats, c, "close_market.before_legs", "close_thesis_market(refused)", vec![scn.ix_close_market()], &[], "LegUnpaid");
            let se = json!({ "leg_sigma": legs[0].to_string(), "leg_author": legs[1].to_string(), "leg_creator": legs[2].to_string() });
            scn.pay_legs(&mut ch, stats, c, "legs", &se);
            c.eq("vault_after", 0, scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
            if scn.accepted(&mut ch, stats, c, "stray_transfer", "stray_transfer", vec![scn.stray_ix("author", STRAY)], &[&scn.kp["author"]]).is_some() {
                scn.close_market_sweeping(&mut ch, stats, c, "close", STRAY);
            }
        })
        .1;
        if closed == 0 {
            ok = false;
            let (_, _) = step(rep, name, &format!("{label}: coverage"), "coverage", |_, c| c.fail("closed_owed_nothing", "at least one", 0, "case design"));
        }
    }
    (ok, format!("{name}: {closed_total} positions closed with no claim and no USDC account across {} endings", endings.len()))
}

/// worst_logs: see the module. fill_cap and side_cap at FILL_CAP_MAX (32).
///
/// The author seeds $105 at 50¢ (order 1); the bidder fills the bid side with
/// 31 YES bids of 10 shares at 10¢–40¢ (orders 2–32); the maker rests 32 NO
/// bids of 3 shares at 49¢ down to 45¢, x 51–55 (orders 33–64). The taker, a
/// new key, bids YES at 55¢ for 100 shares: it fills all 32 asks, nothing else
/// crosses, so its last 4 shares rest, evicting the worst bid (order 2, the
/// bidder's 10¢). The asker rests 8 NO bids of 3 shares at 44¢ down to 37¢
/// (orders 66–73), so 40 orders rest at the close.
fn worst_logs(env: &Env, constants: &Value, rep: &mut Report) -> (bool, String) {
    let name = NAMES[2];
    let cap = u(&constants["FILL_CAP_MAX"]);
    let keys: [&'static str; 5] = ["author", "bidder", "maker", "taker", "asker"];
    let mut sc = base_terms(constants, name);
    sc["keys"] = json!(keys);
    sc["fill_cap"] = json!(cap.to_string());
    sc["side_cap"] = json!(cap.to_string());
    sc["rate_max"] = json!("1000");
    let (rake, ab, cb) = (u(&sc["rake_bps"]), u(&sc["author_bps"]), u(&sc["creator_bps"]));
    let (scn, mut ch) = Scen::new(env, &sc, &HashMap::new());
    let mut ok = true;
    let (set_up, k) = step(rep, name, "setup", "setup", |rep, c| scn.setup(&mut ch, &mut rep.stats, c));
    ok &= k;
    if !set_up {
        return (false, format!("{name}: setup failed"));
    }
    let seed_amount = lock(200 * SHARE, 50, 0, rake);
    let bid_q = 10 * SHARE;
    let ask_q = 3 * SHARE;
    let n_asks = cap; // one fill each
    let maker_price = |i: u64| 49 - (i % 5);
    let asker_price = |j: u64| 44 - j;

    // The book: the seed, the bidder's 31 bids, the maker's 32 asks.
    ok &= step(rep, name, "create", "create_thesis_market", |rep, c| {
        if let Some(sn) = scn.accepted(&mut ch, &mut rep.stats, c, "result", "create_thesis_market", vec![scn.create_ix("author", &seed_amount.to_string(), 50)], &[&scn.kp["author"]]) {
            ch.has_pos.insert("author".into());
            scn.check_money(&mut ch, c, std::slice::from_ref(&sn), "author", seed_amount, 0);
        }
    })
    .1;
    for p in 10..=40u64 {
        let id = 2 + (p - 10);
        ok &= step(rep, name, &format!("bidder bids YES at {p}"), "place_order", |rep, c| {
            scn.place_as(&mut ch, &mut rep.stats, c, "bidder", ("BUY_YES", p, bid_q, false), &[], &Pl::rests(id, bid_q, lock(bid_q, p, 0, rake)));
        })
        .1;
    }
    for i in 0..n_asks {
        let p = maker_price(i);
        ok &= step(rep, name, &format!("maker bids NO at {p} (#{i})"), "place_order", |rep, c| {
            scn.place_as(&mut ch, &mut rep.stats, c, "maker", ("BUY_NO", p, ask_q, false), &[], &Pl::rests(33 + i, ask_q, lock(ask_q, p, 0, rake)));
        })
        .1;
    }
    let bidder_ids: Vec<u64> = (2..=32u64).rev().collect(); // x 40 down to 10
    ok &= step(rep, name, "both sides full", "state", |_, c| {
        let mut bids = vec![1];
        bids.extend(&bidder_ids);
        let mut asks: Vec<(u64, u64)> = (0..n_asks).map(|i| (100 - maker_price(i), 33 + i)).collect();
        asks.sort();
        scn.book_ids(&ch, c, "book", &bids, &asks.iter().map(|a| a.1).collect::<Vec<_>>());
    })
    .1;

    // The worst place_order: 32 fills (MINTs at each maker's x, best first,
    // oldest first), then the eviction of order 2 and the rest of 4 shares.
    let mut asks: Vec<(u64, u64)> = (0..n_asks).map(|i| (100 - maker_price(i), 33 + i)).collect();
    asks.sort();
    let (mut vt, mut fills) = (0u64, Vec::new());
    let mut legs = [0u64; 3];
    let mut add_legs = |r: u64| {
        let l = legs_of(r, rake, ab, cb);
        for j in 0..3 {
            legs[j] += l[j];
        }
    };
    let (mut maker_paid, mut maker_rake) = (0u64, 0u64);
    for (x, id) in &asks {
        let tv = value(ask_q, *x);
        let tr = rk(vt + tv, rake) - rk(vt, rake);
        vt += tv;
        let mv = value(ask_q, 100 - x);
        let mr = rk(mv, rake);
        maker_paid += mv;
        maker_rake += mr;
        add_legs(tr);
        add_legs(mr);
        fills.push(F { maker_id: *id, maker: "maker", ty: "MINT", x: *x, qty: ask_q, maker_left: 0, maker_value: mv, maker_rake: mr, taker_value: tv, taker_rake: tr });
    }
    let taker_q = 100 * SHARE;
    let taker_left = taker_q - ask_q * n_asks;
    let taker_lock = lock(taker_left, 55, vt, rake);
    let evicted: Back = (2, "bidder", bid_q, lock(bid_q, 10, 0, rake));
    let worst = Pl { id: 65, outcome: "rest", pulled: vt + rk(vt, rake) + taker_lock, proceeds: 0, rested: taker_left, lock: taker_lock, fills, evicted: Some(evicted) };
    let (sent, k) = step(rep, name, "place_order at fill_cap 32 with an eviction", "place_order", |rep, c| {
        let sn = scn.place_as(&mut ch, &mut rep.stats, c, "taker", ("BUY_YES", 55, taker_q, false), &["maker", "bidder"], &worst)?;
        let (all, events, _) = sn.log_bytes();
        c.eq("log.event_bytes", PLACED_LINE + cap as usize * FILLED_LINE + ENDED_LINE, events);
        c.eq("log.under_the_limit", "under 10000", if all < LOG_LIMIT { "under 10000".to_string() } else { format!("{all} bytes") });
        c.eq("tx_bytes.within_a_packet", "yes", if sn.size <= PACKET { "yes".to_string() } else { format!("{} bytes", sn.size) });
        Some(sn)
    });
    ok &= k;
    if let Some(sn) = &sent {
        let (all, events, cu) = sn.log_bytes();
        rep.cases.worst.push(("place_order at fill_cap 32 with an eviction".into(), all, events, cu, sn.size));
    }
    for j in 0..8u64 {
        let p = asker_price(j);
        ok &= step(rep, name, &format!("asker bids NO at {p}"), "place_order", |rep, c| {
            scn.place_as(&mut ch, &mut rep.stats, c, "asker", ("BUY_NO", p, ask_q, false), &[], &Pl::rests(66 + j, ask_q, lock(ask_q, p, 0, rake)));
        })
        .1;
    }

    // The close: the crank's order is the bids, best first (the taker's 55,
    // the seed's 50, the bidder's 40 down to 11), then the asks (x 56–63).
    let mut order: Vec<Back> = vec![(65, "taker", taker_left, taker_lock), (1, "author", 200 * SHARE, seed_amount)];
    for id in &bidder_ids[..bidder_ids.len() - 1] {
        let p = 10 + (id - 2);
        order.push((*id, "bidder", bid_q, lock(bid_q, p, 0, rake)));
    }
    for j in 0..8u64 {
        order.push((66 + j, "asker", ask_q, lock(ask_q, asker_price(j), 0, rake)));
    }
    let owners: Vec<&str> = order.iter().map(|b| b.1).collect();
    Scen::set_time(&mut ch, T0 + CLOSES_AT);
    ok &= step(rep, name, "the book at the close", "state", |_, c| {
        let ids = |r: std::ops::Range<usize>| order[r].iter().map(|b| b.0).collect::<Vec<_>>();
        scn.book_ids(&ch, c, "book", &ids(0..32), &ids(32..40));
    })
    .1;
    // Asked for 33 (one over): 32 come back.
    {
        let mut ch = ch.clone();
        ok &= step(rep, name, "close_orders asked for 33", "close_orders", |rep, c| {
            scn.crank_gives(&mut ch, &mut rep.stats, c, "close_orders(33)", &owners, 33, &order[..CLOSE_ORDERS_MAX]);
            let ids = order[CLOSE_ORDERS_MAX..].iter().map(|b| b.0).collect::<Vec<_>>();
            scn.book_ids(&ch, c, "book_after", &[], &ids);
        })
        .1;
    }
    // Asked for 255: 32 come back, the worst close_orders log; then the rest.
    let (sent, k) = step(rep, name, "close_orders asked for 255", "close_orders", |rep, c| {
        let sn = scn.crank_gives(&mut ch, &mut rep.stats, c, "close_orders(255)", &owners, 255, &order[..CLOSE_ORDERS_MAX])?;
        let (all, events, _) = sn.log_bytes();
        c.eq("log.event_bytes", CLOSE_ORDERS_MAX * ENDED_LINE, events);
        c.eq("log.under_the_limit", "under 10000", if all < LOG_LIMIT { "under 10000".to_string() } else { format!("{all} bytes") });
        let ids = order[CLOSE_ORDERS_MAX..].iter().map(|b| b.0).collect::<Vec<_>>();
        scn.book_ids(&ch, c, "book_after", &[], &ids);
        Some(sn)
    });
    ok &= k;
    if let Some(sn) = &sent {
        let (all, events, cu) = sn.log_bytes();
        rep.cases.worst.push(("close_orders at 32 (asked for 255)".into(), all, events, cu, sn.size));
    }
    ok &= step(rep, name, "close_orders again: the rest, then nothing", "close_orders", |rep, c| {
        scn.crank_gives(&mut ch, &mut rep.stats, c, "close_orders(255)", &owners[CLOSE_ORDERS_MAX..], 255, &order[CLOSE_ORDERS_MAX..]);
        scn.book_ids(&ch, c, "book_after", &[], &[]);
        scn.crank_gives(&mut ch, &mut rep.stats, c, "close_orders(255)", &[], 255, &[]);
    })
    .1;

    // Every lock came back once, as credit; the vault is exactly what R10 and
    // the legs pay out.
    let credit = |who: &str| order.iter().filter(|b| b.1 == who).map(|b| b.3).sum::<u64>();
    let mut after: BTreeMap<&'static str, P> = BTreeMap::new();
    after.insert("author", P { credit: credit("author"), ..P::default() });
    after.insert("bidder", P { credit: credit("bidder") + evicted.3, ..P::default() });
    after.insert("maker", P { no: ask_q * n_asks, paid: maker_paid, rake: maker_rake, ..P::default() });
    after.insert("taker", P { yes: ask_q * n_asks, paid: vt, rake: rk(vt, rake), credit: credit("taker"), ..P::default() });
    after.insert("asker", P { credit: credit("asker"), ..P::default() });
    let pulled: u64 = seed_amount
        + (10..=40u64).map(|p| lock(bid_q, p, 0, rake)).sum::<u64>()
        + (0..n_asks).map(|i| lock(ask_q, maker_price(i), 0, rake)).sum::<u64>()
        + worst.pulled
        + (0..8u64).map(|j| lock(ask_q, asker_price(j), 0, rake)).sum::<u64>();
    let owed_yes: u64 = after.values().map(|p| p.owed("YES", "")).sum();
    ok &= step(rep, name, "after the crank", "state", |_, c| {
        scn.positions_are(&ch, c, &after);
        c.eq("vault", pulled, scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
        c.eq_note("payouts_plus_legs", pulled, owed_yes + legs.iter().sum::<u64>(), "the case's own figures");
        match scn.market_v(&ch) {
            Some(m) => {
                c.eq("market.sets", ask_q * n_asks, s(&m["sets"]));
                c.eq("market.legs", format!("{:?}", legs), format!("[{}, {}, {}]", s(&m["leg_sigma"]), s(&m["leg_author"]), s(&m["leg_creator"])));
            }
            None => c.fail("market", "exists", "missing", ""),
        }
    })
    .1;

    // YES: the maker's 96 NO lose, so it closes with no claim; everyone else
    // is refused until claimed; then the market closes.
    let (settled, k) = step(rep, name, "YES: settle", "settle", |rep, c| scn.settle_market(&mut ch, "YES", "", &mut rep.stats, c, "settle"));
    ok &= k;
    if settled {
        ok &= step(rep, name, "YES: the maker's losing position closes with no claim", "close_thesis_position", |rep, c| {
            let vault0 = scn.token_amount(&ch, &scn.vault);
            scn.close_position(&mut ch, &mut rep.stats, c, "close_position.owed_nothing", "maker");
            c.eq("vault_unchanged", vault0.unwrap_or(u64::MAX), scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
        })
        .1;
        if !ch.has_pos.contains("maker") {
            *rep.cases.closed_owed_nothing.entry("YES".into()).or_default() += 1;
        }
        ok &= step(rep, name, "YES: the book closes", "close_thesis_book", |rep, c| {
            scn.close_book(&mut ch, &mut rep.stats, c, "close_book");
        })
        .1;
        for k in ["author", "bidder", "taker", "asker"] {
            let owed = after[k].owed("YES", "");
            ok &= step(rep, name, &format!("YES: {k} claims, then closes"), "claim_thesis", |rep, c| {
                scn.refused(&mut ch, &mut rep.stats, c, "close_position.before_claim", "close_thesis_position(refused)", vec![scn.ix_close_position(k)], &[], "PositionNotEmpty");
                scn.claim(&mut ch, rep, c, "claim", k, "1", owed);
                scn.close_position(&mut ch, &mut rep.stats, c, "close_position", k);
            })
            .1;
        }
        ok &= step(rep, name, "YES: the market closes", "close_thesis_market", |rep, c| {
            let stats = &mut rep.stats;
            let se = json!({ "leg_sigma": legs[0].to_string(), "leg_author": legs[1].to_string(), "leg_creator": legs[2].to_string() });
            scn.pay_legs(&mut ch, stats, c, "legs", &se);
            c.eq("vault_after", 0, scn.token_amount(&ch, &scn.vault).unwrap_or(u64::MAX));
            if scn.accepted(&mut ch, stats, c, "stray_transfer", "stray_transfer", vec![scn.stray_ix("author", STRAY)], &[&scn.kp["author"]]).is_some() {
                scn.close_market_sweeping(&mut ch, stats, c, "close", STRAY);
            }
        })
        .1;
    }
    let bytes = rep.cases.worst.iter().map(|w| format!("{} {} log bytes", w.0, w.1)).collect::<Vec<_>>().join(", ");
    (ok, format!("{name}: {bytes}"))
}

/// Runs every case (or those whose name contains `only`).
pub fn run(env: &Env, constants: &Value, rep: &mut Report, verbose: bool, only: Option<&str>) {
    for name in NAMES {
        if only.is_some_and(|o| !name.contains(o)) {
            continue;
        }
        let mismatches0 = rep.mismatches.len();
        let (ok, note) = match name {
            "owed_nothing_after_a_sale" => owed_nothing(env, constants, rep, true),
            "owed_nothing_no_sale" => owed_nothing(env, constants, rep, false),
            _ => worst_logs(env, constants, rep),
        };
        let ok = ok && rep.mismatches.len() == mismatches0;
        rep.cases.run += 1;
        rep.cases.passed += u64::from(ok);
        let line = format!("{} case {note}", if ok { "PASS" } else { "FAIL" });
        if verbose {
            println!("{line}");
        }
        rep.cases.lines.push(line);
    }
}
