//! The mutation check: the harness's positive control for its comparisons.
//! One figure of the file is corrupted at a time (a state field, a fill, a
//! refusal, a step's time, R12's window, a settlement's payout or leg, a seed
//! vector; the second round's whole-balance full exits, the halt's switch,
//! R12's window on the clock, three check orders, and the position owed
//! nothing that closes before its claim; the third round's BelowMinimum
//! before NotEnoughShares, two remainders under $1 on one side, full exits
//! after and by an eviction, and FeedHalted before RateLimited; and the fourth
//! round's R3.6 read from the book: two remainders with the older cancelled
//! first, a sell resting after a partial fill, one of two sells evicted, and a
//! whole-YES exit crossing its own SELL_NO), its scenario is replayed on a
//! fresh chain, and the corruption must be reported at its own step by the
//! field it touched. Each scenario is first replayed unmutated and must be
//! clean, so a catch is the mutation's.
//!
//! Every lookup here is total: a corruption whose scenario, step or figure the
//! file does not have is reported MISSED (it cannot be applied), never a
//! panic, so the run always reaches its verdict.

use crate::chain::*;
use crate::replay;
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// Applies one corruption; None when the file has no such figure.
type Mutate = Box<dyn Fn(&mut Value) -> Option<()>>;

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

/// The figure at a JSON pointer into the scenario (or the seed vector), e.g.
/// "/steps/4/state/bids/0/6".
fn at<'v>(v: &'v mut Value, pointer: &str) -> Option<&'v mut Value> {
    v.pointer_mut(pointer)
}

/// An integer figure (a decimal string) moved by `by`.
fn bump(v: Option<&mut Value>, by: i128) -> Option<()> {
    let v = v?;
    let x: i128 = s(v).parse().ok()?;
    *v = Value::String(x.checked_add(by)?.to_string());
    Some(())
}

fn set(v: Option<&mut Value>, to: Value) -> Option<()> {
    *v? = to;
    Some(())
}

/// A list put in the opposite order.
fn reverse(v: Option<&mut Value>) -> Option<()> {
    v?.as_array_mut()?.reverse();
    Some(())
}

/// Field `f` of a key's position tuple in step j's state:
/// [key, yes, no, paid_value, rake_paid, credit, in, out, window_start, window_count].
fn pos<'v>(sc: &'v mut Value, j: usize, key: &str, f: usize) -> Option<&'v mut Value> {
    at(sc, &format!("/steps/{j}/state/positions"))?.as_array_mut()?.iter_mut().find(|p| p[0] == key)?.as_array_mut()?.get_mut(f)
}

fn settlement<'v>(sc: &'v mut Value, ending: &str) -> Option<&'v mut Value> {
    sc.get_mut("settlements")?.as_array_mut()?.iter_mut().find(|x| x["ending"] == ending)
}

fn payout<'v>(sc: &'v mut Value, ending: &str, key: &str) -> Option<&'v mut Value> {
    settlement(sc, ending)?.get_mut("payouts")?.as_array_mut()?.iter_mut().find(|p| p["key"] == key)?.get_mut("amount")
}

fn m(target: &'static str, at: &'static str, field: &'static str, what: &'static str, apply: impl Fn(&mut Value) -> Option<()> + 'static) -> Mutation {
    Mutation { target, at, field, what, apply: Box::new(apply) }
}

fn mutations() -> Vec<Mutation> {
    const W: &str = "worked_example";
    const F: &str = "four_fill_types";
    const R: &str = "rate_limit_window";
    const E: &str = "rate_limit_eviction_seed_withdraw";
    const B3: &str = "below_minimum_before_not_enough_shares";
    const T3: &str = "two_remainders_under_min_trade_on_one_side";
    const V3: &str = "full_exit_after_its_sell_was_evicted";
    const O3: &str = "full_exit_evicting_its_own_order";
    const H3: &str = "feed_halted_before_rate_limited";
    const A4: &str = "two_remainders_older_cancelled_first";
    const P4: &str = "full_exit_beside_a_sell_rested_after_a_partial_fill";
    const E4: &str = "full_exit_after_one_of_two_sells_was_evicted";
    const S4: &str = "full_exit_crossing_its_own_sell_no";
    vec![
        // The state after a step.
        m(W, "2", "state.positions[t2].no", "a position's NO", |v| bump(pos(v, 2, "t2", 2), 10_000)),
        m(W, "2", "state.positions[author].paid_value", "a position's paid_value", |v| bump(pos(v, 2, "author", 3), 1)),
        m(W, "2", "state.positions[t2].rake_paid", "a position's rake_paid", |v| bump(pos(v, 2, "t2", 4), 1)),
        m(F, "8", "state.positions[t1].credit", "a position's credit", |v| bump(pos(v, 8, "t1", 5), 1)),
        m(W, "1", "state.positions[t1].in", "a key's money in", |v| bump(pos(v, 1, "t1", 6), 1)),
        m(W, "6", "state.positions[t1].out", "a key's money out", |v| bump(pos(v, 6, "t1", 7), 1)),
        m(W, "4", "state.bids[0].lock", "a resting buy's lock", |v| bump(at(v, "/steps/4/state/bids/0/6"), 1)),
        m(W, "4", "state.asks[0].left", "a resting order's left", |v| bump(at(v, "/steps/4/state/asks/0/5"), 10_000)),
        m(W, "5", "state.bids[0].x", "a resting order's x", |v| set(at(v, "/steps/5/state/bids/0/0"), json!("51"))),
        m(W, "3", "state.bids[0]", "the bids' priority order", |v| reverse(at(v, "/steps/3/state/bids"))),
        m(W, "3", "state.vault", "the vault", |v| bump(at(v, "/steps/3/state/vault"), 100)),
        m(W, "5", "state.leg_sigma", "Sigma's leg", |v| bump(at(v, "/steps/5/state/leg_sigma"), 1)),
        m(W, "2", "state.sets", "sets", |v| bump(at(v, "/steps/2/state/sets"), 10_000)),
        m(W, "3", "state.next_id", "next_id", |v| bump(at(v, "/steps/3/state/next_id"), 1)),
        m(F, "4", "state.any_transfer", "any_transfer", |v| set(at(v, "/steps/4/state/any_transfer"), json!(false))),
        m("cancel_market", "4", "state.status", "the status", |v| set(at(v, "/steps/4/state/status"), json!("open"))),
        // A step's own record.
        m(W, "0", "created.seed_qty", "the seed's qty", |v| bump(at(v, "/steps/0/qty"), 10_000)),
        m(W, "1", "placed.lock", "a placement's lock", |v| bump(at(v, "/steps/1/lock"), 1)),
        m(W, "1", "money.pulled", "a placement's pulled", |v| bump(at(v, "/steps/1/pulled"), 1)),
        m(W, "2", "fills[1].maker_rake", "a fill's maker rake", |v| bump(at(v, "/steps/2/fills/1/maker_rake"), 1)),
        m(W, "2", "fills[0].taker_value", "a fill's taker value", |v| bump(at(v, "/steps/2/fills/0/taker_value"), 1)),
        m(W, "2", "fills[1].maker_left", "a maker's remainder", |v| bump(at(v, "/steps/2/fills/1/maker_left"), 10_000)),
        m(F, "8", "fills[0].fill_type", "a fill's type", |v| set(at(v, "/steps/8/fills/0/type"), json!("NORMAL_YES"))),
        m(F, "8", "placed.proceeds", "a sell taker's proceeds", |v| bump(at(v, "/steps/8/paid"), 1)),
        m(F, "9", "withdrawn.amount", "a withdrawal's amount", |v| bump(at(v, "/steps/9/paid"), 1)),
        m("time_priority_equal_price", "2", "result", "a fill's maker key (its account goes missing)", |v| set(at(v, "/steps/2/fills/0/maker"), json!("t1"))),
        m("ioc", "8", "placed.outcome", "an outcome", |v| set(at(v, "/steps/8/outcome"), json!("filled"))),
        m("full_side_bids", "3", "ended[0].lock", "an evicted order's lock", |v| bump(at(v, "/steps/3/ended/0/lock"), 1)),
        m("cancels", "8", "money.paid", "a cancel's pay", |v| bump(at(v, "/steps/8/paid"), 1)),
        m("full_side_bids", "7", "result", "the crank's order, two owners (their accounts go wrong)", |v| reverse(at(v, "/steps/7/ended"))),
        m("refusals_sells_off", "10", "ended[0].id", "the crank's order, one owner", |v| reverse(at(v, "/steps/10/ended"))),
        // Refusals.
        m("author_trades_no", "1", "result", "a refusal's name", |v| set(at(v, "/steps/1/result"), json!("BadQuantity"))),
        m("refusals_sells_off", "1", "result", "a refusal read as ok", |v| set(at(v, "/steps/1/result"), json!("ok"))),
        // The third decision: R12, the halt, full exits, the time.
        m(R, "5", "result", "a RateLimited placement read as ok", |v| set(at(v, "/steps/5/result"), json!("ok"))),
        m(R, "6", "result", "a RateLimited cancel read as ok", |v| set(at(v, "/steps/6/result"), json!("ok"))),
        m(R, "12", "result", "the window reset one second early (t)", |v| set(at(v, "/steps/12/t"), json!("11"))),
        m(R, "4", "state.positions[t1].window_count", "a counted cancel's window count", |v| bump(pos(v, 4, "t1", 9), 1)),
        m(R, "12", "state.positions[t1].window_start", "a reset window's start", |v| bump(pos(v, 12, "t1", 8), -1)),
        m(R, "5", "result", "the scenario's rate_max", |v| bump(at(v, "/rate_max"), 1)),
        m(R, "12", "result", "the scenario's rate_window", |v| bump(at(v, "/rate_window"), 1)),
        m(E, "2", "state.positions[t1].window_count", "an eviction counted for its victim", |v| bump(pos(v, 2, "t1", 9), 1)),
        m(E, "3", "state.positions[t1].window_count", "a withdrawal counted", |v| bump(pos(v, 3, "t1", 9), 1)),
        m(E, "14", "state.positions[t2].window_count", "the crank counted", |v| bump(pos(v, 14, "t2", 9), 1)),
        m("feed_halt", "6", "result", "a FeedHalted buy read as ok", |v| set(at(v, "/steps/6/result"), json!("ok"))),
        m("feed_halt", "5", "result", "the halt step taken out", |v| {
            let steps = v.get_mut("steps")?.as_array_mut()?;
            (steps.len() > 5).then(|| {
                steps.remove(5);
            })
        }),
        m("full_exits_under_the_minimum", "9", "result", "a full exit made one lot short of the balance", |v| bump(at(v, "/steps/9/qty"), -10_000)),
        m(W, "6", "result", "the close one second before closes_at (t)", |v| set(at(v, "/steps/6/t"), json!("86399"))),
        // The Solana convention for a key with no position.
        m("random_002", "9", "withdraw.no_position.file", "a withdraw by a key with no position paying 1", |v| bump(at(v, "/steps/9/paid"), 1)),
        m(W, "settlement:YES", "payout[t6].no_position", "a claim by a key with no position paying 1", |v| bump(payout(v, "YES", "t6"), 1)),
        // Settlements, the void's legs included.
        m(W, "settlement:YES", "settlement.YES.payout[author]", "a YES payout", |v| bump(payout(v, "YES", "author"), 1)),
        m(W, "settlement:VOID", "settlement.VOID.payout[t1]", "a refund", |v| bump(payout(v, "VOID", "t1"), 1)),
        m(W, "settlement:NO", "settlement.NO.total_is_vault", "a settlement's total", |v| bump(settlement(v, "NO")?.get_mut("total"), 1)),
        m(F, "settlement:NO", "settlement.NO.leg_creator", "the creator's leg on NO", |v| bump(settlement(v, "NO")?.get_mut("leg_creator"), 1)),
        m("worked_example_sells", "settlement:VOID", "settlement.VOID.rule", "the void's rule", |v| set(settlement(v, "VOID")?.get_mut("rule"), json!("refund"))),
        m("void_refund_same_key_wash", "settlement:VOID", "settlement.VOID.leg_author", "a void's leg", |v| bump(settlement(v, "VOID")?.get_mut("leg_author"), 1)),
        m("void_half_after_a_merge", "settlement:VOID", "settlement.VOID.payout[t1]", "a 50/50 payout", |v| bump(payout(v, "VOID", "t1"), 1)),
        // The harness-only settlements read the file's state before the close,
        // its close step and its payouts.
        m(W, "harness-only:NO", "claim_before_crank[t4]", "a credit before the close, claimed before the crank", |v| bump(pos(v, 5, "t4", 5), 1)),
        m(W, "harness-only:YES", "claim_after_crank[t4]", "a lock the crank returns, claimed after it", |v| bump(at(v, "/steps/6/ended/1/lock"), 1)),
        m(W, "harness-only:VOID", "claims_are_the_payout[t4]", "a refund, split across the crank", |v| bump(payout(v, "VOID", "t4"), 1)),
        m("void_half_after_a_merge", "harness-only:VOID", "claim_before_crank[t2]", "a 50/50 claim before the crank", |v| bump(pos(v, 4, "t2", 2), 10_000)),
        // The second round (2026-12-12): R3.6's whole balance, the halt's
        // switch, R12's window on the clock, three more check orders, and the
        // close of a position R10 owes nothing.
        m("full_exit_while_a_sell_rests", "4", "result", "the free part under $1 beside a resting SELL_YES read as a full exit", |v| set(at(v, "/steps/4/result"), json!("ok"))),
        m("full_exit_while_a_sell_rests", "6", "result", "the whole balance, once the resting sell is cancelled, read as refused", |v| set(at(v, "/steps/6/result"), json!("BelowMinimum"))),
        m("full_exit_beside_other_orders", "5", "result", "a YES full exit beside the key's own SELL_NO read as refused", |v| set(at(v, "/steps/5/result"), json!("BelowMinimum"))),
        m("full_exit_dust_cycle", "7", "result", "a second sell under $1 on one side read as accepted", |v| set(at(v, "/steps/7/result"), json!("ok"))),
        m("full_exit_resting_then_more_shares", "7", "result", "a sell under $1 beside a resting full exit read as accepted", |v| set(at(v, "/steps/7/result"), json!("ok"))),
        m("halt_switch_worked_example", "8", "state.any_transfer", "the exit after the halt read as leaving the void a refund", |v| set(at(v, "/steps/8/state/any_transfer"), json!(false))),
        m("halt_switch_worked_example", "settlement:VOID", "settlement.VOID.rule", "the halt's switch read as a refund at the void", |v| set(settlement(v, "VOID")?.get_mut("rule"), json!("refund"))),
        m("halt_switch_by_a_rested_no_bid", "6", "result", "the sale after the halt read as FeedHalted", |v| set(at(v, "/steps/6/result"), json!("FeedHalted"))),
        m("halt_switch_by_a_merge", "7", "fills[0].fill_type", "the MERGE after the halt read as a NORMAL_NO", |v| set(at(v, "/steps/7/fills/0/type"), json!("NORMAL_NO"))),
        m("rate_window_restarts_at_the_next_action", "7", "result", "the window restarted a second early (t 24)", |v| set(at(v, "/steps/7/t"), json!("24"))),
        m("rate_window_starts_at_the_first_action", "3", "result", "the window started at t 0, not at the first action", |v| set(at(v, "/steps/3/result"), json!("ok"))),
        m("rate_window_refusals_at_its_end", "6", "state.positions[t1].window_start", "a refusal at w + rate_window moving the window", |v| bump(pos(v, 6, "t1", 8), -1)),
        m("rate_limited_before_self_trade", "2", "result", "SelfTrade read before RateLimited", |v| set(at(v, "/steps/2/result"), json!("SelfTrade"))),
        m("sells_closed_before_the_full_exit", "3", "result", "the full-exit exemption read before SellsClosed", |v| set(at(v, "/steps/3/result"), json!("ok"))),
        m("feed_halted_before_below_minimum", "5", "result", "BelowMinimum read before FeedHalted", |v| set(at(v, "/steps/5/result"), json!("BelowMinimum"))),
        m(W, "harness-only:YES", "close_position[t2].before_claim", "a NO holder given a YES lot before the close: owed, so refused until claimed", |v| bump(pos(v, 5, "t2", 1), 10_000)),
        m(W, "harness-only:YES", "close_position[t3].before_claim", "a YES winner's shares taken out before the close: owed nothing, so closed unclaimed", |v| set(pos(v, 5, "t3", 1), json!("0"))),
        // The third round (2026-12-12, coverage only): R3.6 before R3.7 for
        // the free balance plus the resting shares, two remainders under $1
        // on one side, a full exit after the key's sell was evicted, a full
        // exit evicting the key's own order, and FeedHalted before RateLimited.
        m(B3, "5", "result", "free plus resting under $1 read as NotEnoughShares (R3.7 before R3.6)", |v| set(at(v, "/steps/5/result"), json!("NotEnoughShares"))),
        m(B3, "7", "result", "the same sell at $1.20 read as BelowMinimum", |v| set(at(v, "/steps/7/result"), json!("BelowMinimum"))),
        m(B3, "9", "result", "the identical sell, once the listing is cancelled, read as refused", |v| set(at(v, "/steps/9/result"), json!("BelowMinimum"))),
        m(T3, "6", "state.asks[0].left", "a remainder under $1 one lot larger", |v| bump(at(v, "/steps/6/state/asks/0/5"), 10_000)),
        m(T3, "7", "result", "the whole free balance beside two remainders read as a full exit", |v| set(at(v, "/steps/7/result"), json!("ok"))),
        m(T3, "9", "result", "the whole free balance beside one remainder read as a full exit", |v| set(at(v, "/steps/9/result"), json!("ok"))),
        m(V3, "6", "ended[0].left", "the evicted listing's shares", |v| bump(at(v, "/steps/6/ended/0/left"), 10_000)),
        m(V3, "6", "state.positions[t1].yes", "the evicted listing's shares not given back", |v| bump(pos(v, 6, "t1", 1), -10_000)),
        m(V3, "7", "result", "the full exit after the eviction read as refused (the evicted listing still counted)", |v| set(at(v, "/steps/7/result"), json!("BelowMinimum"))),
        m(O3, "4", "result", "the full exit evicting the key's own order read as refused", |v| set(at(v, "/steps/4/result"), json!("BelowMinimum"))),
        m(O3, "4", "ended[0].lock", "the key's own evicted bid's lock", |v| bump(at(v, "/steps/4/ended/0/lock"), 1)),
        m(O3, "4", "state.positions[t1].credit", "that lock not credited to the key itself", |v| bump(pos(v, 4, "t1", 5), -1)),
        m(O3, "6", "result", "a whole free balance that would evict the key's own SELL_NO read as a full exit", |v| set(at(v, "/steps/6/result"), json!("ok"))),
        m(H3, "4", "result", "RateLimited read before FeedHalted", |v| set(at(v, "/steps/4/result"), json!("RateLimited"))),
        m(H3, "6", "result", "the rate-limited key's sell on the halted feed read as accepted", |v| set(at(v, "/steps/6/result"), json!("ok"))),
        // The fourth round (2026-12-12, coverage only): R3.6 read from the
        // book, not from a record kept beside it. Two remainders under $1, the
        // older cancelled first; a sell that rests after partly filling as a
        // taker; one of two sells evicted; and a whole-YES exit priced to
        // cross its own SELL_NO (R4's SelfTrade, the MERGE region).
        m(A4, "7", "state.asks[0]", "the newer remainder cancelled first (the original order, not the mirror)", |v| set(at(v, "/steps/7/target"), json!("6"))),
        m(A4, "8", "result", "the whole free balance beside only the newer remainder read as a full exit", |v| set(at(v, "/steps/8/result"), json!("ok"))),
        m(A4, "10", "result", "the full exit once neither remainder rests read as refused", |v| set(at(v, "/steps/10/result"), json!("BelowMinimum"))),
        m(P4, "3", "placed.rested_in_book", "the remainder resting after the partial fill one lot smaller", |v| bump(at(v, "/steps/3/rested"), -10_000)),
        m(P4, "4", "result", "the whole free balance beside a sell rested after a partial fill read as a full exit", |v| set(at(v, "/steps/4/result"), json!("ok"))),
        m(P4, "6", "result", "the identical sell, once that remainder has filled, read as refused", |v| set(at(v, "/steps/6/result"), json!("BelowMinimum"))),
        m(E4, "5", "ended[0].id", "the eviction's victim read as the newer listing", |v| set(at(v, "/steps/5/ended/0/id"), json!("5"))),
        m(E4, "6", "result", "the whole free balance beside the listing the eviction left read as a full exit", |v| set(at(v, "/steps/6/result"), json!("ok"))),
        m(E4, "8", "result", "the identical sell, once that listing has filled, read as refused", |v| set(at(v, "/steps/8/result"), json!("BelowMinimum"))),
        m(S4, "5", "result", "a whole-YES exit crossing its own SELL_NO read as accepted", |v| set(at(v, "/steps/5/result"), json!("ok"))),
        m(S4, "5", "result", "that exit read as BelowMinimum (R3.6 refusing it, not matching)", |v| set(at(v, "/steps/5/result"), json!("BelowMinimum"))),
        m(S4, "6", "placed.outcome", "the exit priced not to cross read as filled", |v| set(at(v, "/steps/6/outcome"), json!("filled"))),
        // The seed vectors.
        m("seed[1]", "create", "seed.pulled", "a seed's pulled", |v| bump(at(v, "/pulled"), 1)),
        m("seed[1]", "create", "seed.qty", "a seed's lots", |v| bump(at(v, "/qty"), 10_000)),
        m("seed[1]", "create", "seed.result", "a seed refused", |v| set(at(v, "/result"), json!("SeedOutOfRange"))),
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

/// The scenario, or the seed vector, a corruption targets; None if the file
/// has none of that name.
fn original<'d>(doc: &'d Value, target: &str) -> Option<&'d Value> {
    match target.strip_prefix("seed[").and_then(|r| r.strip_suffix(']')) {
        Some(j) => doc["seed"].as_array()?.get(j.parse::<usize>().ok()?),
        None => doc["scenarios"].as_array()?.iter().find(|sc| sc["name"] == target),
    }
}

/// (caught, planted, one line each).
pub fn mutation_check(env: &Env, doc: &Value) -> (u64, u64, Vec<String>) {
    let ms = mutations();
    let mut clean: BTreeMap<&str, bool> = BTreeMap::new();
    let mut lines = Vec::new();
    let mut caught = 0u64;
    for mu in &ms {
        let Some(base) = original(doc, mu.target) else {
            lines.push(format!("MISSED {}#{} {}: the file has no {}", mu.target, mu.at, mu.what, mu.target));
            continue;
        };
        let mut v = base.clone();
        if (mu.apply)(&mut v).is_none() {
            lines.push(format!("MISSED {}#{} {}: it cannot be applied (the file has no such figure)", mu.target, mu.at, mu.what));
            continue;
        }
        let ok_base = *clean.entry(mu.target).or_insert_with(|| replay_one(env, doc, mu.target, base).is_empty());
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
