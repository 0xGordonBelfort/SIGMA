//! The thesis AMM's shared vectors: `test/vectors/thesis-amm.json` at the repo
//! root, read by both escrows' tests (this crate, and the OP stock escrow's
//! Foundry suite). The file is this module's output over `amm`'s own functions.
//! The test below regenerates it and byte-compares, so it cannot drift from
//! amm.rs. After a deliberate change to the math, regenerate it with
//!   THESIS_AMM_VECTORS=write cargo test -p prediction-escrow --lib amm_vectors
//! and review the diff. Every integer is a decimal string: JSON numbers lose
//! precision past 2^53, and Foundry's parseJsonUint reads strings.

use crate::amm::testkit::{Book, Mix, Piece};
use crate::amm::*;

const USD: u64 = 1_000_000;
const SEED: u64 = 1_000 * USD;
const SELF: Rates = Rates { author_is_creator: true, ..Rates::THESIS };
const RATE_CASES: [(&str, Rates); 2] = [("creator_is_author", SELF), ("three_one_one", Rates::THESIS)];
const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test/vectors/thesis-amm.json");

/// Just enough JSON to write the file, without a serde dependency.
enum J {
    S(String),
    B(bool),
    Null,
    A(Vec<J>),
    O(Vec<(&'static str, J)>),
}

fn s<T: ToString>(x: T) -> J {
    J::S(x.to_string())
}

fn obj(fields: Vec<(&'static str, J)>) -> J {
    J::O(fields)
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
        J::Null => out.push_str("null"),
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
    }
}

/// Objects open out to depth 1 and arrays to depth 2; anything deeper sits on
/// one line. So every vector, and every step of the worked example, is one line.
fn pretty(j: &J, depth: usize, out: &mut String) {
    let pad = |d: usize| "  ".repeat(d);
    match j {
        J::O(fields) if depth <= 1 => {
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
        J::A(items) if depth <= 2 && !items.is_empty() => {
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
    if r.author_is_creator {
        "creator_is_author"
    } else {
        "three_one_one"
    }
}

fn rates_j(r: Rates) -> J {
    obj(vec![
        ("rake_bps", s(r.rake_bps)),
        ("author_bps", s(r.author_bps)),
        ("creator_bps", s(r.creator_bps)),
        ("author_is_creator", J::B(r.author_is_creator)),
    ])
}

fn rake_j(rk: &Rake) -> J {
    obj(vec![("total", s(rk.total)), ("sigma", s(rk.sigma)), ("author", s(rk.author)), ("creator", s(rk.creator)), ("net", s(rk.net))])
}

fn legs_j(h: &HeldRake) -> J {
    obj(vec![("sigma", s(h.sigma)), ("author", s(h.author)), ("creator", s(h.creator))])
}

fn err_j(e: AmmError) -> J {
    s(format!("{e:?}"))
}

/// The state after a step: the pool, the held legs, the resting dollars, the
/// whole vault (sets + legs + resting), the room and the YES price.
fn state_j(p: &Pool, h: &HeldRake, resting: u64) -> J {
    obj(vec![
        ("y", s(p.y)),
        ("n", s(p.n)),
        ("sets", s(p.sets)),
        ("legs", legs_j(h)),
        ("resting", s(resting)),
        ("vault", s(vault(p, h).unwrap() + resting)),
        ("yes_room", s(yes_room(p))),
        ("price_yes_bps", s(price_yes_bps(p))),
    ])
}

fn pieces_j(pieces: &[Piece], names: &[&str]) -> J {
    J::A(
        pieces
            .iter()
            .map(|pc| {
                obj(vec![
                    ("order", s(names[pc.order])),
                    ("filled_before", s(pc.filled_before)),
                    ("gross", s(pc.gross)),
                    ("rake", rake_j(&pc.buy.rake)),
                    ("yes_shares", s(pc.buy.out)),
                    ("y_after", s(pc.buy.pool.y)),
                    ("n_after", s(pc.buy.pool.n)),
                ])
            })
            .collect(),
    )
}

/// 1. The amendment's worked example, T1–T5 and the close, author = creator.
fn worked_example() -> J {
    let rates = SELF;
    let names = ["T1", "T3", "T5"]; // the YES orders, in queue order
    let mut p = create(SEED, 100 * USD, 10_000 * USD).unwrap();
    let mut h = HeldRake::default();
    let mut book = Book::default();
    let mut steps = vec![obj(vec![("step", s("open")), ("after", state_j(&p, &h, book.resting))])];
    let mut no_buys = vec![];
    for (who, side, gross) in [("T1", "yes", 200 * USD), ("T2", "no", 100 * USD), ("T3", "yes", 300 * USD), ("T4", "no", 500 * USD), ("T5", "yes", 200 * USD)] {
        let mut fields = vec![
            ("step", s(format!("{who} buys {}", side.to_uppercase()))),
            ("trader", s(who)),
            ("side", s(side)),
            ("gross", s(gross)),
        ];
        if side == "no" {
            let b = buy_no(p, h, gross, rates, 0).unwrap();
            (p, h) = (b.pool, b.held);
            fields.push(("buy", obj(vec![("min_out", s(0)), ("rake", rake_j(&b.rake)), ("no_shares", s(b.out)), ("y_after", s(p.y)), ("n_after", s(p.n))])));
            no_buys.push(obj(vec![("trader", s(who)), ("gross", s(gross)), ("no_shares", s(b.out))]));
        } else {
            book.place(gross);
        }
        fields.push(("room_before_queue", s(yes_room(&p))));
        let pieces = book.process(&mut p, &mut h, rates, 8);
        fields.push(("pieces", pieces_j(&pieces, &names)));
        fields.push(("after", state_j(&p, &h, book.resting)));
        steps.push(obj(fields));
    }
    let paid_back: Vec<J> = book
        .orders
        .iter()
        .enumerate()
        .filter(|(_, o)| o.left > 0)
        .map(|(i, o)| obj(vec![("order", s(names[i])), ("amount", s(o.left))]))
        .collect();
    steps.push(obj(vec![("step", s("close")), ("paid_back", J::A(paid_back)), ("after", state_j(&p, &h, 0))]));
    let orders: Vec<J> = book
        .orders
        .iter()
        .enumerate()
        .map(|(i, o)| {
            obj(vec![
                ("order", s(names[i])),
                ("filled", s(o.filled)),
                ("yes_shares", s(o.yes)),
                ("rake", s(if o.filled > 0 { rake(o.filled, rates).unwrap().total } else { 0 })),
                ("paid_back_at_close", s(o.left)),
            ])
        })
        .collect();
    let pay = |w: Outcome| {
        let x = settle(&p, &h, w).unwrap();
        obj(vec![
            ("pool_owner", s(x.pool_owner)),
            ("traders", s(x.traders)),
            ("sigma", s(x.sigma)),
            ("author", s(x.author)),
            ("creator", s(x.creator)),
            ("total", s(x.total().unwrap())),
        ])
    };
    obj(vec![
        ("rates", s(rates_name(rates))),
        ("seed", s(SEED)),
        ("min_piece", s(USD)),
        ("fill_cap", s(8)),
        ("steps", J::A(steps)),
        ("orders", J::A(orders)),
        ("no_buys", J::A(no_buys)),
        ("settlement", obj(vec![("yes", pay(Outcome::Yes)), ("no", pay(Outcome::No))])),
    ])
}

/// 2. The YES room: at `at_room` the owner is long or flat (y_after >= n_after);
/// at `past_room`, one net unit more, the owner is short (y_after < n_after),
/// which is the refusal. Computed in u128, so the extremes need no u64 headroom.
fn yes_room_vectors() -> J {
    let mut pools: Vec<(u64, u64)> = vec![
        (1, 1),
        (2, 1),
        (3, 1),
        (10, 7),
        (5, 9),
        (SEED, SEED),
        (SEED + 1, SEED),
        (SEED + 1, SEED + 1),
        (SEED, SEED + 5),
        (1_095_000_000, 913_242_010),
        (1_475_000_001, 677_966_102),
        (1_280_068_635, 781_208_112),
        (1 << 63, 1 << 62),
        (u64::MAX, 1),
        (u64::MAX, 2),
        (u64::MAX - 1, 2),
        (u64::MAX, u64::MAX - 1),
        (u64::MAX, u64::MAX),
    ];
    let mut g = Mix(0x7E57_0001);
    for _ in 0..96 {
        let (a, b) = (g.next().max(1), g.next().max(1));
        pools.push((a.max(b), a.min(b)));
    }
    for _ in 0..96 {
        let n = (g.next() >> g.below(48)).max(1);
        pools.push((n.saturating_add(g.below(n / 3 + 1)), n)); // near 50/50, at every scale
    }
    J::A(
        pools
            .into_iter()
            .map(|(y, n)| {
                let k = y as u128 * n as u128;
                let room = yes_room(&Pool { seed: 1, y, n, sets: y.max(n) });
                let side = |net: u128| {
                    let n2 = n as u128 + net;
                    obj(vec![("net", s(net)), ("y_after", s(ceil_div(k, n2).unwrap())), ("n_after", s(n2))])
                };
                obj(vec![
                    ("y", s(y)),
                    ("n", s(n)),
                    ("k", s(k)),
                    ("isqrt_k", s(k.isqrt())),
                    ("room", s(room)),
                    ("at_room", if room > 0 { side(room as u128) } else { J::Null }),
                    ("past_room", side(room as u128 + 1)),
                ])
            })
            .collect(),
    )
}

/// 3. The gross room in both rake cases: a piece of `gross_room` nets at most
/// `room`; one unit more nets past it.
fn gross_room_vectors() -> J {
    let mut out = vec![];
    for (i, (name, rates)) in RATE_CASES.iter().enumerate() {
        let mut cases: Vec<(u64, u64)> = vec![(0, 86_757_990), (91_324_201, 322_033_899), (0, 218_791_889), (0, 0), (0, 1), (1, 0), (19, 1), (USD, USD)];
        let mut g = Mix(0x7E57_0002 + i as u64);
        for _ in 0..48 {
            cases.push((g.below(10_000 * USD), g.below(5_000 * USD)));
        }
        for (filled, room) in cases {
            let gr = gross_room(filled, room, *rates).unwrap();
            out.push(obj(vec![
                ("rates", s(*name)),
                ("filled", s(filled)),
                ("room", s(room)),
                ("gross_room", s(gr)),
                ("net_at_gross_room", if gr > 0 { s(piece_rake(filled, gr, *rates).unwrap().net) } else { J::Null }),
                ("net_one_more", s(piece_rake(filled, gr + 1, *rates).unwrap().net)),
            ]));
        }
    }
    J::A(out)
}

/// 4. Splits of an order: the pieces' rakes sum to Rk(total), and their nets to
/// the net of one buy of the total. Legs are floored per piece.
fn piece_rake_vectors() -> J {
    let mut out = vec![];
    for (i, (name, rates)) in RATE_CASES.iter().enumerate() {
        let mut splits: Vec<Vec<u64>> = vec![vec![91_324_201, 108_675_799], vec![USD], vec![1, 1, 1], vec![1_000_001, 999_999]];
        let mut g = Mix(0x7E57_0003 + i as u64);
        for _ in 0..24 {
            let total = 1 + g.below(5_000 * USD);
            let count = 1 + g.below(5);
            let (mut parts, mut left) = (vec![], total);
            for j in 0..count {
                if left == 0 {
                    break;
                }
                let piece = if j + 1 == count { left } else { 1 + g.below(left) };
                parts.push(piece);
                left -= piece;
            }
            splits.push(parts);
        }
        for parts in splits {
            let mut filled = 0u64;
            let pieces: Vec<J> = parts
                .iter()
                .map(|&gross| {
                    let j = obj(vec![("filled_before", s(filled)), ("gross", s(gross)), ("rake", rake_j(&piece_rake(filled, gross, *rates).unwrap()))]);
                    filled += gross;
                    j
                })
                .collect();
            out.push(obj(vec![("rates", s(*name)), ("total", s(filled)), ("pieces", J::A(pieces)), ("rake_of_total", rake_j(&rake(filled, *rates).unwrap()))]));
        }
    }
    J::A(out)
}

/// 5a. NO buys: the spec's, its refusals (slippage, the 95¢ cap, a buy whose net
/// is zero), the worked example's, and random pools in both rake cases.
fn buy_no_vectors() -> J {
    let open = create(SEED, 100 * USD, 10_000 * USD).unwrap();
    let after_b1 = buy_no(open, HeldRake::default(), 100 * USD, Rates::THESIS, 0).unwrap().pool;
    let deep = buy_no(open, HeldRake::default(), 3_535 * USD, Rates::THESIS, 0).unwrap().pool;
    let mut cases: Vec<(Rates, Pool, u64, u64)> = vec![
        (Rates::THESIS, open, 100 * USD, 0),
        (Rates::THESIS, open, 100 * USD, 181_757_990),
        (Rates::THESIS, open, 100 * USD, 181_757_991),
        (Rates::THESIS, open, 10_000 * USD, 0),
        (Rates::THESIS, open, 3_535 * USD, 0),
        (Rates::THESIS, deep, 2 * USD, 0),
        (Rates::THESIS, after_b1, 500 * USD, 0),
        (Rates::THESIS, open, 1, 0),
        (SELF, open, 100 * USD, 0),
        (SELF, Pool { seed: SEED, y: 1_000_000_001, n: 1_000_000_000, sets: 1_181_757_990 }, 500 * USD, 0),
    ];
    let mut g = Mix(0x7E57_0005);
    for i in 0..64 {
        let rates = if i % 2 == 0 { Rates::THESIS } else { SELF };
        let seed = 100 * USD + g.below(9_900 * USD + 1);
        let y = seed + g.below(3 * seed);
        let n = ((seed as u128 * seed as u128).div_ceil(y as u128)) as u64 + g.below(seed / 10 + 1);
        cases.push((rates, Pool { seed, y, n, sets: y.max(n) + g.below(seed) }, 1 + g.below(2_000 * USD), 0));
    }
    J::A(
        cases
            .into_iter()
            .map(|(rates, pool, gross, min_out)| {
                let mut f = vec![
                    ("rates", s(rates_name(rates))),
                    ("y", s(pool.y)),
                    ("n", s(pool.n)),
                    ("sets", s(pool.sets)),
                    ("gross", s(gross)),
                    ("min_out", s(min_out)),
                ];
                match buy_no(pool, HeldRake::default(), gross, rates, min_out) {
                    Ok(b) => {
                        f.push(("result", s("ok")));
                        f.push(("no_shares", s(b.out)));
                        f.push(("y_after", s(b.pool.y)));
                        f.push(("n_after", s(b.pool.n)));
                        f.push(("sets_after", s(b.pool.sets)));
                        f.push(("rake", rake_j(&b.rake)));
                    }
                    Err(e) => f.push(("result", err_j(e))),
                }
                obj(f)
            })
            .collect(),
    )
}

/// 5b. YES pieces: the refusals (at the open, even $1; past the room), the room
/// itself, the decision-5 check, the worked example's pieces, and random pools
/// with the most that fits, one unit more, and something inside.
fn yes_piece_vectors() -> J {
    let open = create(SEED, 100 * USD, 10_000 * USD).unwrap();
    let after_no = buy_no(open, HeldRake::default(), 100 * USD, Rates::THESIS, 0).unwrap().pool;
    let mut cases: Vec<(Rates, Pool, u64, u64)> = vec![
        (Rates::THESIS, open, 0, 200 * USD),
        (Rates::THESIS, open, 0, USD),
        (Rates::THESIS, after_no, 0, 100 * USD),
        (Rates::THESIS, after_no, 0, 91_324_201),
        (Rates::THESIS, after_no, 0, 91_324_202),
        (Rates::THESIS, after_no, 0, 50 * USD),
        (SELF, Pool { seed: SEED, y: 1_095_000_000, n: 913_242_010, sets: 1_095_000_000 }, 0, 91_324_201),
        (SELF, Pool { seed: SEED, y: 1_475_000_001, n: 677_966_102, sets: 1_656_757_990 }, 91_324_201, 108_675_799),
        (SELF, Pool { seed: SEED, y: 1_280_068_635, n: 781_208_112, sets: 1_760_000_000 }, 0, 230_307_252),
    ];
    let mut g = Mix(0x7E57_0006);
    for i in 0..48 {
        let rates = if i % 2 == 0 { Rates::THESIS } else { SELF };
        let seed = 100 * USD + g.below(9_900 * USD + 1);
        let y = seed + 1 + g.below(3 * seed);
        let n = ((seed as u128 * seed as u128).div_ceil(y as u128)) as u64;
        let pool = Pool { seed, y, n, sets: y + g.below(seed) };
        let filled = g.below(2_000 * USD);
        let gr = gross_room(filled, yes_room(&pool), rates).unwrap();
        if gr > 0 {
            cases.push((rates, pool, filled, gr));
        }
        cases.push((rates, pool, filled, gr + 1));
        if gr > 2 {
            cases.push((rates, pool, filled, 1 + g.below(gr)));
        }
    }
    J::A(
        cases
            .into_iter()
            .map(|(rates, pool, filled, gross)| {
                let mut f = vec![
                    ("rates", s(rates_name(rates))),
                    ("y", s(pool.y)),
                    ("n", s(pool.n)),
                    ("sets", s(pool.sets)),
                    ("filled_before", s(filled)),
                    ("gross", s(gross)),
                ];
                match yes_piece(pool, HeldRake::default(), filled, gross, rates) {
                    Ok(b) => {
                        f.push(("result", s("ok")));
                        f.push(("yes_shares", s(b.out)));
                        f.push(("y_after", s(b.pool.y)));
                        f.push(("n_after", s(b.pool.n)));
                        f.push(("sets_after", s(b.pool.sets)));
                        f.push(("rake", rake_j(&b.rake)));
                    }
                    Err(e) => f.push(("result", err_j(e))),
                }
                obj(f)
            })
            .collect(),
    )
}

fn generate() -> String {
    let doc = obj(vec![
        (
            "about",
            obj(vec![
                ("generated_by", s("programs/prediction-escrow/src/amm_vectors.rs, from amm.rs; regenerate with THESIS_AMM_VECTORS=write cargo test -p prediction-escrow --lib amm_vectors")),
                ("spec", s("THESIS-AMM-SPEC.md, Amendment 2026-12-11: both sides buyable (v1)")),
                ("units", s("USDC base units, 1 USD = 1000000; every integer is a decimal string")),
                ("rounding", s("against the trader: the rake and the pool's reserves round up; the room and the gross room round down; the author and creator legs round down and Sigma takes the dust")),
                ("results", s("\"ok\", or the refusal by name: OwnerWouldBeShort, PriceCapExceeded, SlippageExceeded, ZeroAmount")),
            ]),
        ),
        ("rates", obj(RATE_CASES.iter().map(|(name, r)| (*name, rates_j(*r))).collect())),
        ("worked_example", worked_example()),
        ("yes_room", yes_room_vectors()),
        ("gross_room", gross_room_vectors()),
        ("piece_rake", piece_rake_vectors()),
        ("buy_no", buy_no_vectors()),
        ("yes_piece", yes_piece_vectors()),
    ]);
    let mut out = String::new();
    pretty(&doc, 0, &mut out);
    out.push('\n');
    out
}

#[test]
fn the_vectors_file_is_amm_rs_output() {
    let generated = generate();
    if std::env::var("THESIS_AMM_VECTORS").as_deref() == Ok("write") {
        let path = std::path::Path::new(PATH);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, &generated).unwrap();
    }
    let on_disk = std::fs::read_to_string(PATH).unwrap_or_default();
    assert!(
        on_disk == generated,
        "test/vectors/thesis-amm.json does not match amm.rs. Regenerate it with \
         THESIS_AMM_VECTORS=write cargo test -p prediction-escrow --lib amm_vectors, then review the diff."
    );
}
