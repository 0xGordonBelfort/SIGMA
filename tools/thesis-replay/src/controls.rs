//! The mutation check: the harness's positive control for its comparisons.
//! One figure of the file is corrupted at a time (a state field, a fill, a
//! refusal, a step's time, R12's window, a settlement's payout or leg, a seed
//! vector; and the second round's whole-balance full exits, the halt's switch,
//! R12's window on the clock, three check orders, and the position owed
//! nothing that closes before its claim), its scenario is replayed on a fresh
//! chain, and the corruption must be reported at its own step by the field it
//! touched. Each scenario is first replayed unmutated and must be clean, so a
//! catch is the mutation's.

use crate::chain::*;
use crate::replay;
use serde_json::{Value, json};
use std::collections::BTreeMap;

type Mutate = Box<dyn Fn(&mut Value)>;

struct Mutation {
    /// A scenario's name, or "seed[j]" for the file's j-th seed vector.
    target: &'static str,
    /// Where it must be caught: a step index, "settlement:<ENDING>",
    /// "harness-only:<ENDING>", or "create" for a seed vector.
    at: &'static str,
    /// A substring of the mismatch's field.
    field: &'static str,
    what: &'static str,
    apply: Mutate,
}

fn bump(v: &mut Value, by: i128) {
    let x: i128 = s(v).parse().unwrap_or_else(|_| panic!("not an integer: {v}"));
    *v = Value::String((x + by).to_string());
}

fn step(sc: &mut Value, j: usize) -> &mut Value {
    &mut sc["steps"][j]
}

/// A key's position tuple in a step's state:
/// [key, yes, no, paid_value, rake_paid, credit, in, out, window_start, window_count].
fn pos<'v>(sc: &'v mut Value, j: usize, key: &str) -> &'v mut Vec<Value> {
    sc["steps"][j]["state"]["positions"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|p| p[0] == key)
        .unwrap_or_else(|| panic!("no position for {key}"))
        .as_array_mut()
        .unwrap()
}

fn settlement<'v>(sc: &'v mut Value, ending: &str) -> &'v mut Value {
    sc["settlements"].as_array_mut().unwrap().iter_mut().find(|x| x["ending"] == ending).unwrap_or_else(|| panic!("no {ending} settlement"))
}

fn payout<'v>(sc: &'v mut Value, ending: &str, key: &str) -> &'v mut Value {
    settlement(sc, ending)["payouts"].as_array_mut().unwrap().iter_mut().find(|p| p["key"] == key).map(|p| &mut p["amount"]).unwrap()
}

fn m(target: &'static str, at: &'static str, field: &'static str, what: &'static str, apply: impl Fn(&mut Value) + 'static) -> Mutation {
    Mutation { target, at, field, what, apply: Box::new(apply) }
}

fn mutations() -> Vec<Mutation> {
    const W: &str = "worked_example";
    const F: &str = "four_fill_types";
    const R: &str = "rate_limit_window";
    const E: &str = "rate_limit_eviction_seed_withdraw";
    vec![
        // The state after a step.
        m(W, "2", "state.positions[t2].no", "a position's NO", |v| bump(&mut pos(v, 2, "t2")[2], 10_000)),
        m(W, "2", "state.positions[author].paid_value", "a position's paid_value", |v| bump(&mut pos(v, 2, "author")[3], 1)),
        m(W, "2", "state.positions[t2].rake_paid", "a position's rake_paid", |v| bump(&mut pos(v, 2, "t2")[4], 1)),
        m(F, "8", "state.positions[t1].credit", "a position's credit", |v| bump(&mut pos(v, 8, "t1")[5], 1)),
        m(W, "1", "state.positions[t1].in", "a key's money in", |v| bump(&mut pos(v, 1, "t1")[6], 1)),
        m(W, "6", "state.positions[t1].out", "a key's money out", |v| bump(&mut pos(v, 6, "t1")[7], 1)),
        m(W, "4", "state.bids[0].lock", "a resting buy's lock", |v| bump(&mut step(v, 4)["state"]["bids"][0][6], 1)),
        m(W, "4", "state.asks[0].left", "a resting order's left", |v| bump(&mut step(v, 4)["state"]["asks"][0][5], 10_000)),
        m(W, "5", "state.bids[0].x", "a resting order's x", |v| step(v, 5)["state"]["bids"][0][0] = json!("51")),
        m(W, "3", "state.bids[0]", "the bids' priority order", |v| {
            let b = step(v, 3)["state"]["bids"].as_array_mut().unwrap();
            b.reverse();
        }),
        m(W, "3", "state.vault", "the vault", |v| bump(&mut step(v, 3)["state"]["vault"], 100)),
        m(W, "5", "state.leg_sigma", "Sigma's leg", |v| bump(&mut step(v, 5)["state"]["leg_sigma"], 1)),
        m(W, "2", "state.sets", "sets", |v| bump(&mut step(v, 2)["state"]["sets"], 10_000)),
        m(W, "3", "state.next_id", "next_id", |v| bump(&mut step(v, 3)["state"]["next_id"], 1)),
        m(F, "4", "state.any_transfer", "any_transfer", |v| step(v, 4)["state"]["any_transfer"] = json!(false)),
        m("cancel_market", "4", "state.status", "the status", |v| step(v, 4)["state"]["status"] = json!("open")),
        // A step's own record.
        m(W, "0", "created.seed_qty", "the seed's qty", |v| bump(&mut step(v, 0)["qty"], 10_000)),
        m(W, "1", "placed.lock", "a placement's lock", |v| bump(&mut step(v, 1)["lock"], 1)),
        m(W, "1", "money.pulled", "a placement's pulled", |v| bump(&mut step(v, 1)["pulled"], 1)),
        m(W, "2", "fills[1].maker_rake", "a fill's maker rake", |v| bump(&mut step(v, 2)["fills"][1]["maker_rake"], 1)),
        m(W, "2", "fills[0].taker_value", "a fill's taker value", |v| bump(&mut step(v, 2)["fills"][0]["taker_value"], 1)),
        m(W, "2", "fills[1].maker_left", "a maker's remainder", |v| bump(&mut step(v, 2)["fills"][1]["maker_left"], 10_000)),
        m(F, "8", "fills[0].fill_type", "a fill's type", |v| step(v, 8)["fills"][0]["type"] = json!("NORMAL_YES")),
        m(F, "8", "placed.proceeds", "a sell taker's proceeds", |v| bump(&mut step(v, 8)["paid"], 1)),
        m(F, "9", "withdrawn.amount", "a withdrawal's amount", |v| bump(&mut step(v, 9)["paid"], 1)),
        m("time_priority_equal_price", "2", "result", "a fill's maker key (its account goes missing)", |v| step(v, 2)["fills"][0]["maker"] = json!("t1")),
        m("ioc", "8", "placed.outcome", "an outcome", |v| step(v, 8)["outcome"] = json!("filled")),
        m("full_side_bids", "3", "ended[0].lock", "an evicted order's lock", |v| bump(&mut step(v, 3)["ended"][0]["lock"], 1)),
        m("cancels", "8", "money.paid", "a cancel's pay", |v| bump(&mut step(v, 8)["paid"], 1)),
        m("full_side_bids", "7", "result", "the crank's order, two owners (their accounts go wrong)", |v| {
            step(v, 7)["ended"].as_array_mut().unwrap().reverse();
        }),
        m("refusals_sells_off", "10", "ended[0].id", "the crank's order, one owner", |v| {
            step(v, 10)["ended"].as_array_mut().unwrap().reverse();
        }),
        // Refusals.
        m("author_trades_no", "1", "result", "a refusal's name", |v| step(v, 1)["result"] = json!("BadQuantity")),
        m("refusals_sells_off", "1", "result", "a refusal read as ok", |v| step(v, 1)["result"] = json!("ok")),
        // The third decision: R12, the halt, full exits, the time.
        m(R, "5", "result", "a RateLimited placement read as ok", |v| step(v, 5)["result"] = json!("ok")),
        m(R, "6", "result", "a RateLimited cancel read as ok", |v| step(v, 6)["result"] = json!("ok")),
        m(R, "12", "result", "the window reset one second early (t)", |v| step(v, 12)["t"] = json!("11")),
        m(R, "4", "state.positions[t1].window_count", "a counted cancel's window count", |v| bump(&mut pos(v, 4, "t1")[9], 1)),
        m(R, "12", "state.positions[t1].window_start", "a reset window's start", |v| bump(&mut pos(v, 12, "t1")[8], -1)),
        m(R, "5", "result", "the scenario's rate_max", |v| bump(&mut v["rate_max"], 1)),
        m(R, "12", "result", "the scenario's rate_window", |v| bump(&mut v["rate_window"], 1)),
        m(E, "2", "state.positions[t1].window_count", "an eviction counted for its victim", |v| bump(&mut pos(v, 2, "t1")[9], 1)),
        m(E, "3", "state.positions[t1].window_count", "a withdrawal counted", |v| bump(&mut pos(v, 3, "t1")[9], 1)),
        m(E, "14", "state.positions[t2].window_count", "the crank counted", |v| bump(&mut pos(v, 14, "t2")[9], 1)),
        m("feed_halt", "6", "result", "a FeedHalted buy read as ok", |v| step(v, 6)["result"] = json!("ok")),
        m("feed_halt", "5", "result", "the halt step taken out", |v| {
            v["steps"].as_array_mut().unwrap().remove(5);
        }),
        m("full_exits_under_the_minimum", "9", "result", "a full exit made one lot short of the balance", |v| bump(&mut step(v, 9)["qty"], -10_000)),
        m(W, "6", "result", "the close one second before closes_at (t)", |v| step(v, 6)["t"] = json!("86399")),
        // The Solana convention for a key with no position.
        m("random_002", "9", "withdraw.no_position.file", "a withdraw by a key with no position paying 1", |v| bump(&mut step(v, 9)["paid"], 1)),
        m(W, "settlement:YES", "payout[t6].no_position", "a claim by a key with no position paying 1", |v| bump(payout(v, "YES", "t6"), 1)),
        // Settlements, the void's legs included.
        m(W, "settlement:YES", "settlement.YES.payout[author]", "a YES payout", |v| bump(payout(v, "YES", "author"), 1)),
        m(W, "settlement:VOID", "settlement.VOID.payout[t1]", "a refund", |v| bump(payout(v, "VOID", "t1"), 1)),
        m(W, "settlement:NO", "settlement.NO.total_is_vault", "a settlement's total", |v| bump(&mut settlement(v, "NO")["total"], 1)),
        m(F, "settlement:NO", "settlement.NO.leg_creator", "the creator's leg on NO", |v| bump(&mut settlement(v, "NO")["leg_creator"], 1)),
        m("worked_example_sells", "settlement:VOID", "settlement.VOID.rule", "the void's rule", |v| settlement(v, "VOID")["rule"] = json!("refund")),
        m("void_refund_same_key_wash", "settlement:VOID", "settlement.VOID.leg_author", "a void's leg", |v| bump(&mut settlement(v, "VOID")["leg_author"], 1)),
        m("void_half_after_a_merge", "settlement:VOID", "settlement.VOID.payout[t1]", "a 50/50 payout", |v| bump(payout(v, "VOID", "t1"), 1)),
        // The harness-only settlements read the file's state before the close,
        // its close step and its payouts.
        m(W, "harness-only:NO", "claim_before_crank[t4]", "a credit before the close, claimed before the crank", |v| bump(&mut pos(v, 5, "t4")[5], 1)),
        m(W, "harness-only:YES", "claim_after_crank[t4]", "a lock the crank returns, claimed after it", |v| bump(&mut step(v, 6)["ended"][1]["lock"], 1)),
        m(W, "harness-only:VOID", "claims_are_the_payout[t4]", "a refund, split across the crank", |v| bump(payout(v, "VOID", "t4"), 1)),
        m("void_half_after_a_merge", "harness-only:VOID", "claim_before_crank[t2]", "a 50/50 claim before the crank", |v| bump(&mut pos(v, 4, "t2")[2], 10_000)),
        // The second round (2026-12-12): R3.6's whole balance, the halt's
        // switch, R12's window on the clock, three more check orders, and the
        // close of a position R10 owes nothing.
        m("full_exit_while_a_sell_rests", "4", "result", "the free part under $1 beside a resting SELL_YES read as a full exit", |v| step(v, 4)["result"] = json!("ok")),
        m("full_exit_while_a_sell_rests", "6", "result", "the whole balance, once the resting sell is cancelled, read as refused", |v| step(v, 6)["result"] = json!("BelowMinimum")),
        m("full_exit_beside_other_orders", "5", "result", "a YES full exit beside the key's own SELL_NO read as refused", |v| step(v, 5)["result"] = json!("BelowMinimum")),
        m("full_exit_dust_cycle", "7", "result", "a second sell under $1 on one side read as accepted", |v| step(v, 7)["result"] = json!("ok")),
        m("full_exit_resting_then_more_shares", "7", "result", "a sell under $1 beside a resting full exit read as accepted", |v| step(v, 7)["result"] = json!("ok")),
        m("halt_switch_worked_example", "8", "state.any_transfer", "the exit after the halt read as leaving the void a refund", |v| step(v, 8)["state"]["any_transfer"] = json!(false)),
        m("halt_switch_worked_example", "settlement:VOID", "settlement.VOID.rule", "the halt's switch read as a refund at the void", |v| settlement(v, "VOID")["rule"] = json!("refund")),
        m("halt_switch_by_a_rested_no_bid", "6", "result", "the sale after the halt read as FeedHalted", |v| step(v, 6)["result"] = json!("FeedHalted")),
        m("halt_switch_by_a_merge", "7", "fills[0].fill_type", "the MERGE after the halt read as a NORMAL_NO", |v| step(v, 7)["fills"][0]["type"] = json!("NORMAL_NO")),
        m("rate_window_restarts_at_the_next_action", "7", "result", "the window restarted a second early (t 24)", |v| step(v, 7)["t"] = json!("24")),
        m("rate_window_starts_at_the_first_action", "3", "result", "the window started at t 0, not at the first action", |v| step(v, 3)["result"] = json!("ok")),
        m("rate_window_refusals_at_its_end", "6", "state.positions[t1].window_start", "a refusal at w + rate_window moving the window", |v| bump(&mut pos(v, 6, "t1")[8], -1)),
        m("rate_limited_before_self_trade", "2", "result", "SelfTrade read before RateLimited", |v| step(v, 2)["result"] = json!("SelfTrade")),
        m("sells_closed_before_the_full_exit", "3", "result", "the full-exit exemption read before SellsClosed", |v| step(v, 3)["result"] = json!("ok")),
        m("feed_halted_before_below_minimum", "5", "result", "BelowMinimum read before FeedHalted", |v| step(v, 5)["result"] = json!("BelowMinimum")),
        m(W, "harness-only:YES", "close_position[t2].before_claim", "a NO holder given a YES lot before the close: owed, so refused until claimed", |v| bump(&mut pos(v, 5, "t2")[1], 10_000)),
        m(W, "harness-only:YES", "close_position[t3].before_claim", "a YES winner's shares taken out before the close: owed nothing, so closed unclaimed", |v| pos(v, 5, "t3")[1] = json!("0")),
        // The seed vectors.
        m("seed[1]", "create", "seed.pulled", "a seed's pulled", |v| bump(&mut v["pulled"], 1)),
        m("seed[1]", "create", "seed.qty", "a seed's lots", |v| bump(&mut v["qty"], 10_000)),
        m("seed[1]", "create", "seed.result", "a seed refused", |v| v["result"] = json!("SeedOutOfRange")),
    ]
}

/// Replays one scenario (or one seed vector) and returns its mismatches as
/// (step, field) pairs.
fn replay_one(env: &Env, doc: &Value, target: &str, v: &Value) -> Vec<(String, String)> {
    let mut rep = Report::default();
    if target.starts_with("seed[") {
        replay::run_seed_vectors(env, &doc["constants"], &json!([v]), &mut rep, false);
    } else {
        replay::run_scenario(env, v, &mut rep, false);
    }
    rep.mismatches.into_iter().map(|x| (x.step, x.mm.field)).collect()
}

fn original<'d>(doc: &'d Value, target: &str) -> &'d Value {
    if let Some(j) = target.strip_prefix("seed[").and_then(|r| r.strip_suffix(']')) {
        &doc["seed"][j.parse::<usize>().unwrap()]
    } else {
        arr(&doc["scenarios"]).iter().find(|sc| sc["name"] == target).unwrap_or_else(|| panic!("no scenario {target}"))
    }
}

/// (caught, planted, one line each).
pub fn mutation_check(env: &Env, doc: &Value) -> (u64, u64, Vec<String>) {
    let ms = mutations();
    let mut clean: BTreeMap<&str, bool> = BTreeMap::new();
    let mut lines = Vec::new();
    let mut caught = 0u64;
    for mu in &ms {
        let base = original(doc, mu.target);
        let ok_base = *clean.entry(mu.target).or_insert_with(|| replay_one(env, doc, mu.target, base).is_empty());
        let mut v = base.clone();
        (mu.apply)(&mut v);
        let found = replay_one(env, doc, mu.target, &v);
        let at = if mu.target.starts_with("seed[") { "create" } else { mu.at };
        let hit = found.iter().find(|(st, f)| st == at && f.contains(mu.field));
        let ok = ok_base && hit.is_some();
        caught += u64::from(ok);
        lines.push(format!(
            "{} {}#{} {}: {}",
            if ok { "CAUGHT" } else { "MISSED" },
            mu.target,
            mu.at,
            mu.what,
            match (ok_base, hit) {
                (false, _) => "its scenario does not replay clean unmutated".to_string(),
                (true, Some((_, f))) => format!("{f} ({} mismatches in all)", found.len()),
                (true, None) => format!("nothing at {at} with {}; {} mismatches elsewhere", mu.field, found.len()),
            }
        ));
    }
    (caught, ms.len() as u64, lines)
}
