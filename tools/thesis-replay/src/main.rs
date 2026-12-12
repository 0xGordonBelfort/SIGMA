//! thesis-replay: the shared file, test/vectors/thesis-book.json, replayed
//! through the committed program, target/deploy/prediction_escrow.so, in
//! LiteSVM (THESIS-BOOK-SPEC.md, "Solana prediction-escrow" item 10). It pins
//! thesis.rs, the instruction layer, and not only book.rs, the engine the file
//! is generated from: the OP suite does the same for its whole contract.
//!
//!   cargo run --release --locked --manifest-path tools/thesis-replay/Cargo.toml
//!
//! What it runs, each on a fresh chain with the program under the upgradeable
//! loader and its instructions built from the committed IDL:
//! - every scenario: the config with the scenario's terms (rates, caps,
//!   min_trade, R12's rate_max and rate_window), the feed allowlisted through
//!   set_thesis_feed, then each step at creation + t as the program's own
//!   instruction (`halt` is set_thesis_feed disabling the feed). After each
//!   step: the result or refusal by name, the events, every USDC transfer, and
//!   the whole state (the market, the book side by side and slot by slot,
//!   every position with R12's window, each key's money in and out). A
//!   refusal must leave every account byte-identical but the fee payer's;
//! - every settlement the file records (YES, NO, VOID: the legs paid on each),
//!   then the closes: the book, every position and the market, which sweeps a
//!   stray transfer to the treasury;
//! - the harness-only settlements (harness_only.rs): claims before and after
//!   the crank, run as close_orders(2), on every scenario with orders resting
//!   at its close, each ending (resolved, the no-transfer void, the 50/50
//!   void), with a stray transfer before the claims, and every position R10
//!   owes nothing closed before any claim (second round, Solana item 9);
//! - the harness-only cases (harness_cases.rs), markets the harness builds
//!   itself: positions owed nothing closing with no claim and no USDC account,
//!   positions owed anything refused until claimed, then the market closing;
//!   close_orders asked for 255 giving back 32; and the two worst logs,
//!   place_order at fill_cap 32 with an eviction and close_orders at 32;
//! - the file's seed vectors through create, and its compiled bounds through
//!   init (and the feed registry's gate on create).
//!
//! A key with no ThesisPosition cannot name one: its withdraw and its claims
//! are refused with AccountNotInitialized and move nothing, which the replay
//! reads as the file's ok and 0 (the shared file's Solana convention).
//!
//! Every transaction's log is measured against Solana's 10,000-byte limit
//! (chain::LOG_LIMIT): one whose lines total 10,000 bytes or more would lose
//! its last events on a validator, and fails the run, named in the output and
//! the report. The largest log of each instruction is printed.
//!
//! Then its two controls, which must catch everything they plant:
//! - the tamper control replays the whole file again, adding one lamport
//!   behind the program's back to a different account after every refusal:
//!   every one must be reported by the unchanged check;
//! - the mutation check (controls.rs) corrupts one figure of the file at a
//!   time and replays that scenario: each must be caught at its step.
//!
//! Exit 0 only when the replay has no mismatch and skips nothing, it ran every
//! scenario, step, settlement, harness-only case and seed vector, its counts
//! match the file's coverage block, no transaction reached the log limit, and
//! both controls caught every plant.
//!
//! Whatever the program under test does, the run reaches that verdict and
//! exits 1 on a failure, never 101: every lookup of a name the file gives (an
//! outcome, a fill type, an end reason, an order kind, an ending), of a key and
//! of an account the program may have closed is total, and the harness's sums
//! saturate. A program that accepts what the file refuses (a refused step
//! carries outcome "") is a mismatch like any other.
//!
//! Flags: --so PATH, --idl PATH, --vectors PATH (default: this repo's),
//! --only NAME (scenarios and harness-only cases whose name contains NAME; no
//! controls), --replay-only, --tamper-only, --mutations-only, --report PATH
//! (JSON), --quiet (no per-scenario lines).

// Every check takes the chain, the report and the comparison record it writes
// to explicitly, so some take more than clippy's seven arguments.
#![allow(clippy::too_many_arguments, clippy::type_complexity)]

mod chain;
mod controls;
mod harness_cases;
mod harness_only;
mod idl;
mod replay;
mod settle;

use chain::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Instant;

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

struct Opts {
    so: String,
    idl: String,
    vectors: String,
    only: Option<String>,
    report: Option<String>,
    verbose: bool,
    replay: bool,
    tamper: bool,
    mutations: bool,
}

fn opts() -> Opts {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let root = std::fs::canonicalize(&root).unwrap_or(root);
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let mut o = Opts {
        so: at("target/deploy/prediction_escrow.so"),
        idl: at("target/idl/prediction_escrow.json"),
        vectors: at("test/vectors/thesis-book.json"),
        only: None,
        report: None,
        verbose: true,
        replay: true,
        tamper: true,
        mutations: true,
    };
    let args: Vec<String> = std::env::args().collect();
    let mut k = 1;
    while k < args.len() {
        let next = |k: &mut usize| {
            *k += 1;
            args.get(*k).cloned().unwrap_or_else(|| panic!("{} needs a value", args[*k - 1]))
        };
        match args[k].as_str() {
            "--so" => o.so = next(&mut k),
            "--idl" => o.idl = next(&mut k),
            "--vectors" => o.vectors = next(&mut k),
            "--only" => o.only = Some(next(&mut k)),
            "--report" => o.report = Some(next(&mut k)),
            "--quiet" => o.verbose = false,
            "--replay-only" => (o.tamper, o.mutations) = (false, false),
            "--tamper-only" => (o.replay, o.mutations) = (false, false),
            "--mutations-only" => (o.replay, o.tamper) = (false, false),
            other => panic!("unknown argument {other}"),
        }
        k += 1;
    }
    if o.only.is_some() {
        (o.tamper, o.mutations) = (false, false);
    }
    o
}

/// Everything the file holds, through the program: its scenarios (with their
/// settlements and the harness-only settlements), the harness-only cases, its
/// seed vectors and its compiled bounds.
fn run_all(env: &Env, doc: &Value, only: Option<&str>, verbose: bool) -> (Report, Vec<(String, String, String)>) {
    let mut rep = Report::default();
    for sc in arr(&doc["scenarios"]) {
        let name = s(&sc["name"]);
        if only.is_some_and(|o| !name.contains(o)) {
            continue;
        }
        replay::run_scenario(env, sc, &mut rep, verbose);
    }
    harness_cases::run(env, &doc["constants"], &mut rep, verbose, only);
    let mut probe = vec![];
    if only.is_none() {
        replay::run_seed_vectors(env, &doc["constants"], &doc["seed"], &mut rep, verbose);
        probe = replay::probe_config(env, &doc["constants"], &mut rep);
    }
    (rep, probe)
}

/// What keeps the replay from passing, beyond its mismatches.
fn replay_problems(rep: &Report, doc: &Value, only: Option<&str>) -> Vec<String> {
    let mut p = Vec::new();
    if rep.steps_skipped > 0 || !rep.skipped.is_empty() {
        p.push(format!("{} steps skipped: {}", rep.steps_skipped, rep.skipped.join("; ")));
    }
    p.extend(rep.blockers.iter().cloned());
    if only.is_some() {
        return p;
    }
    let scenarios = arr(&doc["scenarios"]);
    let steps: u64 = scenarios.iter().map(|sc| arr(&sc["steps"]).len() as u64).sum();
    let settlements: u64 = scenarios.iter().map(|sc| arr(&sc["settlements"]).len() as u64).sum();
    let cov = &doc["about"]["coverage"];
    let mut want = |what: &str, file: u64, ran: u64| {
        if file != ran {
            p.push(format!("{what}: the file has {file}, the replay ran {ran}"));
        }
    };
    want("scenarios", scenarios.len() as u64, rep.scenarios);
    want("steps", steps, rep.steps_run);
    want("steps (the file's coverage count)", u(&cov["steps"]), rep.steps_run);
    want("settlements", settlements, rep.settlements_run);
    want("seed vectors", arr(&doc["seed"]).len() as u64, rep.seed_run);
    let as_map = |v: &Value| -> BTreeMap<String, u64> { v.as_object().map(|m| m.iter().map(|(k, x)| (k.clone(), u(x))).collect()).unwrap_or_default() };
    if as_map(&cov["refusals"]) != rep.refusals {
        p.push(format!("refusals by name: the file's coverage {:?}, seen on chain {:?}", as_map(&cov["refusals"]), rep.refusals));
    }
    if as_map(&cov["fills"]) != rep.fills {
        p.push(format!("fills by type: the file's coverage {:?}, seen on chain {:?}", as_map(&cov["fills"]), rep.fills));
    }
    let h = &rep.harness_only;
    for kind in ["YES", "NO", "VOID refund", "VOID half"] {
        if h.by_kind.get(kind).is_none_or(|(run, _)| *run == 0) {
            p.push(format!("no harness-only settlement of kind {kind}"));
        }
    }
    if h.run == 0 || h.passed != h.run {
        p.push(format!("harness-only settlements: {} of {} passed", h.passed, h.run));
    }
    // Solana item 9 (second round) must have been reached both ways: a
    // position owed nothing closed before any claim, and one refused while
    // its owner still rested an order.
    if h.owed_nothing_closed == 0 || h.owed_nothing_resting == 0 {
        p.push(format!(
            "harness-only settlements: {} positions owed nothing closed before a claim and {} refused while resting; each must be above 0",
            h.owed_nothing_closed, h.owed_nothing_resting
        ));
    }
    let cs = &rep.cases;
    if cs.run != harness_cases::NAMES.len() as u64 || cs.passed != cs.run {
        p.push(format!("harness-only cases: {} of {} passed, {} expected", cs.passed, cs.run, harness_cases::NAMES.len()));
    }
    for ending in ["YES", "NO", "VOID half", "VOID refund"] {
        if cs.closed_owed_nothing.get(ending).is_none_or(|n| *n == 0) {
            p.push(format!("harness-only cases: no position owed nothing closed with no claim on {ending}"));
        }
    }
    if cs.worst.len() != 2 {
        p.push(format!("harness-only cases: {} worst-case logs measured, 2 expected", cs.worst.len()));
    }
    p
}

/// Solana's log limit (item 5): every transaction that logged LOG_LIMIT bytes
/// or more, by name; a validator would have dropped its last lines.
fn log_problems(rep: &Report) -> Vec<String> {
    rep.stats.over_log.iter().map(|o| format!("at or over Solana's {LOG_LIMIT}-byte log limit: {o}")).collect()
}

fn print_summary(rep: &Report, probe: &[(String, String, String)], elapsed: f64) {
    let h = &rep.harness_only;
    println!();
    println!("================ SUMMARY ================");
    println!("scenarios run          {}", rep.scenarios);
    println!("steps run              {}", rep.steps_run);
    println!("steps passed           {}", rep.steps_passed);
    println!("steps skipped          {}", rep.steps_skipped);
    println!("settlements run        {}", rep.settlements_run);
    println!("settlements passed     {}", rep.settlements_passed);
    println!("harness-only run       {} (passed {})", h.run, h.passed);
    for (k, (run, passed)) in &h.by_kind {
        println!("  {k:<28} {run} (passed {passed})");
    }
    println!(
        "  claims before the crank {} (paid {}), after it {} (paid {}), close_orders(2) calls {}",
        h.claims_before_crank, h.paid_before_crank, h.claims_after_crank, h.paid_after_crank, h.crank_calls
    );
    println!(
        "  positions owed nothing: {} closed before any claim (each then refused a claim: {}), {} refused BookNotEmpty while their order rested",
        h.owed_nothing_closed, h.owed_nothing_claims_refused, h.owed_nothing_resting
    );
    for (why, names) in &h.not_eligible {
        println!("  not eligible ({why}): {} [{}]", names.len(), names.join(", "));
    }
    let cs = &rep.cases;
    println!("harness-only cases     {} (passed {})", cs.run, cs.passed);
    for l in &cs.lines {
        println!("  {l}");
    }
    println!("  positions closed with no claim and no USDC account, by ending: {:?}", cs.closed_owed_nothing);
    println!("worst cases against Solana's {LOG_LIMIT}-byte log limit:");
    for (what, all, events, cu, size) in &cs.worst {
        println!("  {what:<46} {all} log bytes ({events} of events), {cu} CU, {size}-byte transaction");
    }
    println!("seed vectors run       {} (passed {})", rep.seed_run, rep.seed_passed);
    println!("individual checks      {}", rep.checks);
    println!("mismatches             {}", rep.mismatches.len());
    println!(
        "keys with no ThesisPosition (AccountNotInitialized, read as ok and 0): {} withdraws, {} claims (and {} in the harness-only settlements)",
        rep.no_position_withdraws, rep.no_position_claims, h.no_position_claims
    );
    println!("refusals on chain      {:?}", rep.refusals);
    println!("fills on chain         {:?}", rep.fills);
    println!("transactions           {}", rep.stats.txs);
    println!("max CU by op           {:?}", rep.stats.cu_max);
    println!("max tx bytes by op     {:?}", rep.stats.size_max);
    println!("max log bytes by op    {:?}", rep.stats.log_max);
    println!("txs over 1232 B        {} {:?}", rep.stats.over_packet.len(), rep.stats.over_packet);
    println!("txs at or over {LOG_LIMIT} log bytes (a failure) {} {:?}", rep.stats.over_log.len(), rep.stats.over_log);
    if !probe.is_empty() {
        println!();
        println!("compiled bounds through init_thesis_config (a fresh chain each), and the feed gate:");
        for (l, f, g) in probe {
            println!("  {l:<72} file: {f:<28} program: {g}");
        }
    }
    let mut groups: BTreeMap<(String, String, String, String), (u64, Vec<String>)> = BTreeMap::new();
    for m in &rep.mismatches {
        let e = groups.entry((m.op.clone(), m.mm.field.clone(), m.mm.expected.clone(), m.mm.got.clone())).or_default();
        e.0 += 1;
        if e.1.len() < 4 {
            e.1.push(format!("{}#{}", m.scenario, m.step));
        }
    }
    if !groups.is_empty() {
        println!();
        println!("mismatches grouped (op | field | expected | got): count, first examples");
        for ((op, f, e, g), (n, ex)) in groups.iter().take(60) {
            println!("  {op} | {f} | {e} | {g}: {n}  e.g. {}", ex.join(", "));
        }
    }
    println!("elapsed {elapsed:.1}s");
}

fn report_json(rep: &Report, probe: &[(String, String, String)], so_sha: &str, vec_sha: &str, problems: &[String]) -> Value {
    let h = &rep.harness_only;
    let cs = &rep.cases;
    json!({
        "problems": problems,
        "log_limit": {
            "bytes": LOG_LIMIT,
            "rule": "a transaction whose log lines total this many bytes or more loses its last lines on a validator; each one fails the run",
            "at_or_over": rep.stats.over_log,
            "max_log_bytes_by_op": rep.stats.log_max,
        },
        "harness_only_owed_nothing": {
            "closed_before_any_claim": h.owed_nothing_closed,
            "claims_refused_once_closed": h.owed_nothing_claims_refused,
            "refused_while_resting": h.owed_nothing_resting,
        },
        "harness_cases": {
            "run": cs.run,
            "passed": cs.passed,
            "lines": cs.lines,
            "closed_with_no_claim_by_ending": cs.closed_owed_nothing,
            "worst_logs": cs.worst.iter().map(|(w, all, ev, cu, size)| json!({"case": w, "log_bytes": all, "event_bytes": ev, "cu": cu, "tx_bytes": size})).collect::<Vec<_>>(),
        },
        "program_sha256": so_sha,
        "vectors_sha256": vec_sha,
        "litesvm": "0.18.4",
        "scenarios_run": rep.scenarios,
        "steps_run": rep.steps_run,
        "steps_passed": rep.steps_passed,
        "steps_skipped": rep.steps_skipped,
        "settlements_run": rep.settlements_run,
        "settlements_passed": rep.settlements_passed,
        "harness_only_run": rep.harness_only.run,
        "harness_only_passed": rep.harness_only.passed,
        "harness_only_by_kind": rep.harness_only.by_kind.iter().map(|(k, (r, p))| (k.clone(), json!({"run": r, "passed": p}))).collect::<serde_json::Map<_, _>>(),
        "harness_only_not_eligible": rep.harness_only.not_eligible,
        "seed_vectors_run": rep.seed_run,
        "seed_vectors_passed": rep.seed_passed,
        "checks": rep.checks,
        "no_position_withdraws": rep.no_position_withdraws,
        "no_position_claims": rep.no_position_claims,
        "harness_only_no_position_claims": rep.harness_only.no_position_claims,
        "refusals": rep.refusals,
        "fills": rep.fills,
        "compared_fields": rep.fields.iter().collect::<Vec<_>>(),
        "skipped": rep.skipped,
        "blockers": rep.blockers,
        "stats": {
            "txs": rep.stats.txs,
            "cu_max": rep.stats.cu_max,
            "tx_bytes_max": rep.stats.size_max,
            "log_bytes_max": rep.stats.log_max,
            "over_1232": rep.stats.over_packet,
            "over_10k_logs": rep.stats.over_log,
        },
        "scenario_lines": rep.lines,
        "constants_probe": probe.iter().map(|(l, f, g)| json!({"case": l, "file": f, "program": g})).collect::<Vec<_>>(),
        "mismatches": rep.mismatches.iter().map(|m| json!({
            "scenario": m.scenario, "step": m.step, "op": m.op, "field": m.mm.field,
            "expected": m.mm.expected, "got": m.mm.got, "note": m.mm.note,
        })).collect::<Vec<_>>(),
    })
}

fn main() {
    let o = opts();
    let t = Instant::now();
    let so_bytes = std::fs::read(&o.so).unwrap_or_else(|e| panic!("read {}: {e}", o.so));
    let vec_text = std::fs::read_to_string(&o.vectors).unwrap_or_else(|e| panic!("read {}: {e}", o.vectors));
    let idl = idl::Idl::load(&o.idl);
    let (so_sha, vec_sha) = (hex(&Sha256::digest(&so_bytes)), hex(&Sha256::digest(vec_text.as_bytes())));
    println!("program  {}", o.so);
    println!("  sha256 {so_sha} ({} bytes), id {}", so_bytes.len(), idl.program_id());
    println!("idl      {}", o.idl);
    println!("vectors  {}", o.vectors);
    println!("  sha256 {vec_sha} ({} bytes)", vec_text.len());
    println!("litesvm  0.18.4 (Agave 4.3.2 runtime crates)");
    let bad = idl.self_check();
    for b in &bad {
        println!("IDL SELF-CHECK FAILED: {b}");
    }
    if !bad.is_empty() {
        println!("FAIL: the IDL's discriminators are not Anchor's defaults");
        std::process::exit(1);
    }
    let doc: Value = serde_json::from_str(&vec_text).expect("vectors JSON");
    let env = |tamper: bool| -> Env {
        match Env::new(&idl, &so_bytes) {
            Ok(mut e) => {
                e.tamper = tamper;
                e
            }
            Err(e) => {
                println!("FAIL: {e}");
                std::process::exit(2);
            }
        }
    };
    let mut verdicts: Vec<(String, bool)> = Vec::new();

    if o.replay {
        let env = env(false);
        println!("LiteSVM loaded the .so under the upgradeable loader (programdata authority set).");
        let (rep, probe) = run_all(&env, &doc, o.only.as_deref(), o.verbose);
        print_summary(&rep, &probe, t.elapsed().as_secs_f64());
        let problems = replay_problems(&rep, &doc, o.only.as_deref());
        let over_log = log_problems(&rep);
        for p in problems.iter().chain(&over_log) {
            println!("PROBLEM: {p}");
        }
        verdicts.push((
            format!("replay: {} mismatches, {} skipped, {} other problems", rep.mismatches.len(), rep.steps_skipped, problems.len()),
            rep.mismatches.is_empty() && problems.is_empty(),
        ));
        let largest = rep.stats.log_max.iter().max_by_key(|(_, b)| **b).map(|(op, b)| format!("{b} bytes, {op}")).unwrap_or("none".into());
        verdicts.push((
            format!("log limit: {} of {} transactions at or over {LOG_LIMIT} log bytes; the largest log {largest}", over_log.len(), rep.stats.txs),
            over_log.is_empty(),
        ));
        if let Some(path) = &o.report {
            let all: Vec<String> = problems.iter().chain(&over_log).cloned().collect();
            std::fs::write(path, serde_json::to_string_pretty(&report_json(&rep, &probe, &so_sha, &vec_sha, &all)).unwrap()).expect("write report");
            println!("report written to {path}");
        }
    }

    if o.tamper {
        let t1 = Instant::now();
        let env = env(true);
        let (rep, _) = run_all(&env, &doc, None, false);
        let (applied, detected) = (env.tamper_applied.get(), env.tamper_detected.get());
        let other = rep.mismatches.len() as u64 - detected.min(rep.mismatches.len() as u64);
        let by_account: BTreeMap<String, u64> = rep.mismatches.iter().fold(BTreeMap::new(), |mut m, x| {
            let f = &x.mm.field;
            let acct = f.rfind('[').map(|a| f[a..].to_string()).unwrap_or_else(|| f.clone());
            *m.entry(acct).or_default() += 1;
            m
        });
        println!();
        println!("TAMPER CONTROL: {applied} tampers planted (one lamport each, after every refusal), {detected} reported, {other} other mismatches ({:.1}s)", t1.elapsed().as_secs_f64());
        println!("  reported by account: {by_account:?}");
        verdicts.push((format!("tamper control: {detected} of {applied} reported, {other} other mismatches"), applied > 0 && detected == applied && other == 0));
    }

    if o.mutations {
        let t2 = Instant::now();
        let env = env(false);
        let (caught, total, lines) = controls::mutation_check(&env, &doc);
        println!();
        for l in &lines {
            println!("  {l}");
        }
        println!("MUTATION CHECK: {caught} of {total} one-figure corruptions of the file caught at their step ({:.1}s)", t2.elapsed().as_secs_f64());
        verdicts.push((format!("mutation check: {caught} of {total} caught"), total > 0 && caught == total));
    }

    println!();
    let ok = verdicts.iter().all(|(_, v)| *v);
    for (l, v) in &verdicts {
        println!("{} {l}", if *v { "OK  " } else { "FAIL" });
    }
    println!("{} ({:.1}s)", if ok { "thesis replay: PASS" } else { "thesis replay: FAIL" }, t.elapsed().as_secs_f64());
    std::process::exit(if ok { 0 } else { 1 });
}
