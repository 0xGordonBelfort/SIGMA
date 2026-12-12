//! The shared file's scenarios on chain: each step sent as the program's own
//! instruction at the file's time, then the step's result, events and money,
//! and the whole state after it, compared with the file. Also the file's seed
//! vectors through create, and its compiled bounds through init.

use crate::chain::*;
use serde_json::{Value, json};
use solana_account::Account;
use solana_instruction::AccountMeta;
use solana_signer::Signer;
use std::collections::{BTreeSet, HashMap};

/// The window whose close lands `closes_at` seconds after creation
/// (book::closes_at: the deadline less a tenth of the window, 1 min to 1 h).
pub fn window_for(closes_at: i64) -> Option<i64> {
    (closes_at..=closes_at + CLOSE_LEAD).find(|w| (300..=2_592_000).contains(w) && w - (w / 10).clamp(60, CLOSE_LEAD) == closes_at)
}

impl<'e, 'a> Scen<'e, 'a> {
    pub fn new(env: &'e Env<'a>, sc: &Value, budgets: &HashMap<String, u64>) -> (Scen<'e, 'a>, Chain) {
        let mut svm = env.base.clone();
        let keys: Vec<String> = arr(&sc["keys"]).iter().map(s).collect();
        let pid = env.program_id;
        let config = pda(&[b"thesis_config"], &pid);
        let market = pda(&[b"thesis_market", &0u64.to_le_bytes()], &pid);
        let book = pda(&[b"thesis_book", market.as_ref()], &pid);
        let vault = pda(&[b"thesis_vault", market.as_ref()], &pid);
        let mut me = Scen {
            env,
            name: s(&sc["name"]),
            keys: keys.clone(),
            kp: HashMap::new(),
            pubk: HashMap::new(),
            token: HashMap::new(),
            pos: HashMap::new(),
            labels: HashMap::new(),
            config,
            market,
            book,
            vault,
            author: s(&sc["author"]),
            creator: s(&sc["creator"]),
            side_cap: u(&sc["side_cap"]),
            rake_bps: u(&sc["rake_bps"]),
            window_secs: window_for(i(&sc["closes_at"])).unwrap_or(0),
            b0: HashMap::new(),
            sc: sc.clone(),
        };
        let mut supply = 0u64;
        for k in &keys {
            let kpair = kp(&format!("key/{k}"));
            let pk = kpair.pubkey();
            let tok = ata(&pk, &env.mint);
            let bal = *budgets.get(k).unwrap_or(&B0);
            supply = supply.saturating_add(bal);
            svm.set_account(
                tok,
                Account {
                    lamports: svm.minimum_balance_for_rent_exemption(165),
                    data: token_data(&env.mint, &pk, bal),
                    owner: env.token_program,
                    executable: false,
                    rent_epoch: u64::MAX,
                },
            )
            .unwrap();
            let p = pda(&[b"thesis_position", market.as_ref(), pk.as_ref()], &pid);
            me.labels.insert(pk.to_string(), k.clone());
            me.labels.insert(tok.to_string(), format!("token:{k}"));
            me.labels.insert(p.to_string(), format!("position:{k}"));
            me.kp.insert(k.clone(), kpair);
            me.pubk.insert(k.clone(), pk);
            me.token.insert(k.clone(), tok);
            me.pos.insert(k.clone(), p);
            me.b0.insert(k.clone(), bal);
        }
        svm.set_account(
            env.mint,
            Account {
                lamports: svm.minimum_balance_for_rent_exemption(82),
                data: mint_data(&env.admin.pubkey(), supply),
                owner: env.token_program,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        for (l, a) in [
            ("market", market),
            ("book", book),
            ("vault", vault),
            ("config", config),
            ("feed", env.feed()),
            ("treasury_token", env.treasury_token),
            ("backend", env.backend.pubkey()),
            ("override", env.override_kp.pubkey()),
            ("admin", env.admin.pubkey()),
        ] {
            me.labels.insert(a.to_string(), l.to_string());
        }
        let ch = Chain {
            svm,
            cin: keys.iter().map(|k| (k.clone(), 0)).collect(),
            cout: keys.iter().map(|k| (k.clone(), 0)).collect(),
            vf: HashMap::new(),
            has_pos: BTreeSet::new(),
        };
        (me, ch)
    }

    /// The config's terms for this scenario: its rates (as the config's three
    /// legs that give this market's, book::Rates::for_market), its limits and
    /// R12's rate_max and rate_window.
    fn config_args(&self) -> (Value, Vec<(&'static str, String)>) {
        let sc = &self.sc;
        let (rake, a, cr) = (u(&sc["rake_bps"]), u(&sc["author_bps"]), u(&sc["creator_bps"]));
        let (cfg_a, cfg_c) = if self.author == self.creator { (a / 2, a - a / 2) } else { (a, cr) };
        let sigma = rake - a - cr;
        let args = json!({
            "authority": self.env.admin.pubkey().to_string(),
            "override_authority": self.env.override_kp.pubkey().to_string(),
            "treasury": self.env.treasury_token.to_string(),
            "usdc_mint": self.env.mint.to_string(),
            "sigma_bps": sigma, "author_bps": cfg_a, "creator_bps": cfg_c,
            "min_seed": s(&sc["min_seed"]), "max_seed": s(&sc["max_seed"]), "min_trade": s(&sc["min_trade"]),
            "side_cap": u(&sc["side_cap"]), "fill_cap": u(&sc["fill_cap"]), "sells": sc["sells"].as_bool().expect("sells"),
            "rate_max": u(&sc["rate_max"]), "rate_window": u(&sc["rate_window"]),
        });
        let want = vec![
            ("authority", "admin".to_string()),
            ("override_authority", "override".to_string()),
            ("treasury", "treasury_token".to_string()),
            ("sigma_bps", sigma.to_string()),
            ("author_bps", cfg_a.to_string()),
            ("creator_bps", cfg_c.to_string()),
            ("min_seed", s(&sc["min_seed"])),
            ("max_seed", s(&sc["max_seed"])),
            ("min_trade", s(&sc["min_trade"])),
            ("side_cap", s(&sc["side_cap"])),
            ("fill_cap", s(&sc["fill_cap"])),
            ("sells", s(&sc["sells"])),
            ("paused", "false".into()),
            ("market_count", "0".into()),
            ("rate_max", s(&sc["rate_max"])),
            ("rate_window", s(&sc["rate_window"])),
        ];
        (args, want)
    }

    /// init_thesis_config by the upgrade authority, with the scenario's terms.
    pub fn init_config(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp) -> bool {
        let (args, want) = self.config_args();
        let admin = &self.env.admin;
        let ix = self.env.idl.ix(
            "init_thesis_config",
            &[("config", self.config), ("payer", admin.pubkey()), ("program_data", self.env.programdata)],
            &[args],
            vec![],
        );
        let sent = self.send(ch, stats, "init_thesis_config", vec![ix], admin, &[]);
        if let Err(f) = &sent.res {
            c.fail("setup.init_thesis_config", "ok", self.err_name(f), &Self::log_tail(&f.meta));
            return false;
        }
        match self.decode(ch, &self.config, "ThesisConfig") {
            Ok(Some(v)) => {
                for (f, w) in want {
                    c.eq(&format!("setup.config.{f}"), w, self.show(&v[f]));
                }
                true
            }
            other => {
                c.fail("setup.config", "decodes", format!("{other:?}"), "");
                false
            }
        }
    }

    /// set_thesis_feed by the config authority: the registry entry for the
    /// scenario's feed, `enabled` or halted.
    pub fn ix_set_feed(&self, enabled: bool) -> solana_instruction::Instruction {
        self.env.idl.ix(
            "set_thesis_feed",
            &[
                ("config", self.config),
                ("authority", self.env.admin.pubkey()),
                ("feed", self.env.feed()),
                ("payer", self.env.backend.pubkey()),
                ("system_program", addr(SYSTEM_PROGRAM)),
            ],
            &[json!(FEED.to_vec()), json!(enabled), json!(false)],
            vec![],
        )
    }

    fn feed_event(&self, label: &str, enabled: bool) -> Vec<Ev> {
        vec![Ev::Want(
            "ThesisFeedSet",
            label.to_string(),
            vec![
                ("feed_id", json!(FEED.iter().map(|b| b.to_string()).collect::<Vec<_>>()).to_string()),
                ("enabled", enabled.to_string()),
                ("session", "false".into()),
            ],
        )]
    }

    /// The config, then the feed allowlisted through the registry, before any create.
    pub fn setup(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp) -> bool {
        // The author and the creator are among the keys, so every lookup of
        // their accounts below finds one.
        for (who, k) in [("author", &self.author), ("creator", &self.creator)] {
            if !self.pos.contains_key(k) {
                c.fail(&format!("setup.{who}"), "a key of the scenario", k, "the file's terms");
                return false;
            }
        }
        if self.window_secs == 0 {
            c.fail("setup.closes_at", "a closes_at the program's window can give", s(&self.sc["closes_at"]), "");
            return false;
        }
        if !self.init_config(ch, stats, c) {
            return false;
        }
        let ix = self.ix_set_feed(true);
        let Some(sn) = self.accepted(ch, stats, c, "setup.set_thesis_feed", "set_thesis_feed(allow)", vec![ix], &[&self.env.admin]) else {
            return false;
        };
        self.cmp_events(c, &self.sent_events(&[&sn]), &self.feed_event("setup.feed_set", true));
        match self.decode(ch, &self.env.feed(), "ThesisFeed") {
            Ok(Some(v)) => {
                c.eq("setup.feed.enabled", "true", s(&v["enabled"]));
                c.eq("setup.feed.feed_id", json!(FEED.iter().map(|b| b.to_string()).collect::<Vec<_>>()).to_string(), v["feed_id"].to_string());
                true
            }
            other => {
                c.fail("setup.feed", "decodes", format!("{other:?}"), "");
                false
            }
        }
    }

    pub fn create_ix(&self, key: &str, amount: &str, price: u64) -> solana_instruction::Instruction {
        let args = json!({
            "author": self.pubk[&self.author].to_string(),
            "feed_id": FEED.to_vec(),
            "comparator": "Gte",
            "threshold_e18": THRESHOLD_E18,
            "entry_e18": ENTRY_E18,
            "window_secs": self.window_secs,
            "seed_amount": amount,
            "seed_price": price,
        });
        self.env.idl.ix(
            "create_thesis_market",
            &[
                ("config", self.config),
                ("market", self.market),
                ("book", self.book),
                ("vault", self.vault),
                ("creator_position", self.pos[key]),
                ("creator", self.pubk[key]),
                ("payer", self.env.backend.pubkey()),
                ("creator_token", self.token[key]),
                ("usdc_mint", self.env.mint),
                ("token_program", self.env.token_program),
                ("system_program", addr(SYSTEM_PROGRAM)),
                ("feed", self.env.feed()),
            ],
            &[args],
            vec![],
        )
    }

    /* ── the comparisons after a step ── */

    pub fn compare_state(&self, ch: &Chain, exp: &Value, c: &mut Cmp) {
        let mk = match self.decode(ch, &self.market, "ThesisMarket") {
            Ok(Some(m)) => m,
            Ok(None) => {
                c.fail("state.market", "exists", "missing", "");
                return;
            }
            Err(e) => {
                c.fail("state.market", "decodes", e, "");
                return;
            }
        };
        let status = match s(&mk["status"]).as_str() {
            "Open" => "open".to_string(),
            "Voided" => "voided".to_string(),
            o => o.to_lowercase(),
        };
        c.eq("state.status", s(&exp["status"]), &status);
        if status == "voided" {
            c.eq("state.void_reason", "3", s(&mk["void_reason"]));
        }
        for f in ["sets", "leg_sigma", "leg_author", "leg_creator", "next_id", "any_fill", "any_transfer"] {
            c.eq(&format!("state.{f}"), s(&exp[f]), s(&mk[f]));
        }
        c.eq("state.vault", s(&exp["vault"]), self.token_amount(ch, &self.vault).map(|x| x.to_string()).unwrap_or("missing".into()));
        c.eq("state.open_positions", ch.has_pos.len(), s(&mk["open_positions"]));
        c.eq("state.treasury_token", "0", self.token_amount(ch, &self.env.treasury_token).unwrap_or(u64::MAX));

        // The book.
        match self.read_book(ch) {
            None => c.fail("state.book", "exists", "missing", ""),
            Some(b) => {
                c.eq("book.integrity", "ok", if b.problems.is_empty() { "ok".to_string() } else { b.problems.join("; ") });
                for (sd, side) in ["bids", "asks"].iter().enumerate() {
                    let want = arr(&exp[*side]);
                    let got = &b.sides[sd];
                    c.eq(&format!("state.{side}.len"), want.len(), got.len());
                    for (j, (w, g)) in want.iter().zip(got.iter()).enumerate() {
                        let w = arr(w);
                        let gt = [
                            axis(g.kind, g.price).to_string(),
                            g.id.to_string(),
                            self.label(&g.owner),
                            kind_name(g.kind),
                            g.price.to_string(),
                            g.left.to_string(),
                            g.lock.to_string(),
                        ];
                        for (f, (wv, gv)) in ["x", "id", "key", "kind", "price", "left", "lock"].iter().zip(w.iter().zip(gt.iter())) {
                            c.eq(&format!("state.{side}[{j}].{f}"), s(wv), gv);
                        }
                        let id = u(&w[1]);
                        match ch.vf.get(&id) {
                            Some(v) => {
                                c.eq(&format!("state.{side}[{j}].value_filled"), v, g.vf);
                            }
                            None => c.fail(&format!("state.{side}[{j}].value_filled"), "derivable from the file", "no record", "harness"),
                        }
                        // File-internal: R11.4 on the file's own lock with the V derived from its fills.
                        let (left, price, lock) = (u(&w[5]), u(&w[4]), u(&w[6]));
                        let vf = ch.vf.get(&id).copied().unwrap_or(0);
                        let want_lock = if is_buy(&s(&w[3])) { value(left, price) + rk(vf + value(left, price), self.rake_bps) - rk(vf, self.rake_bps) } else { 0 };
                        c.eq_note(&format!("file.{side}[{j}].lock_formula"), want_lock, lock, "file-internal R11.4 with V derived from the file's fills");
                    }
                }
            }
        }

        // Positions, and each key's money in and out.
        let rows = arr(&exp["positions"]);
        c.eq("state.positions.keys", self.keys.join(","), rows.iter().map(|p| s(&arr(p)[0])).collect::<Vec<_>>().join(","));
        for p in rows {
            let p = arr(p);
            let k = s(&p[0]);
            let Some(pa) = self.pos.get(&k) else {
                c.fail(&format!("state.positions[{k}]"), "a key of the scenario", "unknown key", "");
                continue;
            };
            let held = ch.has_pos.contains(&k);
            c.eq(&format!("state.positions[{k}].account"), if held { "exists" } else { "absent" }, if self.has_account(ch, &k) { "exists" } else { "absent" });
            let got: [String; 7] = match self.decode(ch, pa, "ThesisPosition") {
                Ok(Some(v)) => {
                    c.eq(&format!("state.positions[{k}].market"), "market", self.show(&v["market"]));
                    c.eq(&format!("state.positions[{k}].owner"), &k, self.show(&v["owner"]));
                    c.eq(&format!("state.positions[{k}].rent_payer"), "backend", self.show(&v["rent_payer"]));
                    let wc = u(&v["window_count"]);
                    // R12's window in the file's seconds; a key with no counted action is 0/0.
                    // In i128: whatever a program stores, the shift cannot overflow.
                    let ws = i(&v["window_start"]) as i128 - if wc == 0 { 0 } else { T0 as i128 };
                    [
                        s(&v["yes"]),
                        s(&v["no"]),
                        s(&v["paid_value"]),
                        s(&v["rake_paid"]),
                        s(&v["credit"]),
                        ws.to_string(),
                        wc.to_string(),
                    ]
                }
                // No ThesisPosition: the key holds nothing and has counted nothing.
                Ok(None) => ["0", "0", "0", "0", "0", "0", "0"].map(String::from),
                Err(e) => {
                    c.fail(&format!("state.positions[{k}]"), "decodes", e, "");
                    continue;
                }
            };
            for (j, f) in ["yes", "no", "paid_value", "rake_paid", "credit"].iter().enumerate() {
                c.eq(&format!("state.positions[{k}].{f}"), s(&p[1 + j]), &got[j]);
            }
            c.eq(&format!("state.positions[{k}].window_start"), s(&p[8]), &got[5]);
            c.eq(&format!("state.positions[{k}].window_count"), s(&p[9]), &got[6]);
            let (win, wout) = (u(&p[6]), u(&p[7]));
            c.eq(&format!("state.positions[{k}].in"), win, ch.cin[&k]);
            c.eq(&format!("state.positions[{k}].out"), wout, ch.cout[&k]);
            let bal = self.token_amount(ch, &self.token[&k]).unwrap_or(u64::MAX);
            c.eq(&format!("state.positions[{k}].token_balance"), self.b0[&k] as i128 - win as i128 + wout as i128, bal);
        }
    }

    /// V of each order, and who has a position, from the file (an accepted step only).
    fn after_step(ch: &mut Chain, st: &Value) {
        if s(&st["result"]) != "ok" {
            return;
        }
        match s(&st["op"]).as_str() {
            "create" => {
                ch.vf.insert(u(&st["id"]), 0);
                ch.has_pos.insert(s(&st["key"]));
            }
            "place" => {
                let mut vt = 0u64;
                for f in arr(&st["fills"]) {
                    if is_buy(&s(&f["maker_kind"])) {
                        *ch.vf.entry(u(&f["maker_id"])).or_default() += u(&f["maker_value"]);
                    }
                    vt += u(&f["taker_value"]);
                }
                if s(&st["outcome"]) == "rest" {
                    ch.vf.insert(u(&st["id"]), if is_buy(&s(&st["kind"])) { vt } else { 0 });
                }
                ch.has_pos.insert(s(&st["key"]));
            }
            _ => {}
        }
    }

    /* ── the steps ── */

    pub fn run_step(&self, ch: &mut Chain, st: &Value, rep: &mut Report, c: &mut Cmp) {
        // The file's time: the chain's clock is creation + t before the step.
        let at = T0 + i(&st["t"]);
        c.eq("time.never_back", "ok", if at >= self.now(ch) { "ok" } else { "back" });
        Self::set_time(ch, at);
        let op = s(&st["op"]);
        let key = s(&st["key"]);
        let exp_ok = s(&st["result"]) == "ok";
        // A step a key takes names one of the scenario's keys, so every lookup
        // of its accounts below finds one; otherwise nothing is sent.
        if matches!(op.as_str(), "create" | "place" | "cancel" | "cancel_market" | "withdraw") && !self.pos.contains_key(&key) {
            c.fail("key", "a key of the scenario", &key, "the file's key; nothing sent");
            rep.steps_skipped += 1;
            rep.skipped.push(format!("{}: {op} by an unknown key {key:?}", self.name));
            return;
        }
        let pre = self.read_book(ch);
        let snap = self.snapshot(ch);
        let backend = &self.env.backend;
        let idl = self.env.idl;
        let tp = self.env.token_program;
        let stats = &mut rep.stats;
        let sents: Vec<Sent> = match op.as_str() {
            "create" => {
                let ix = self.create_ix(&key, &s(&st["amount"]), u(&st["price"]));
                vec![self.send(ch, stats, "create_thesis_market", vec![ix], backend, &[&self.kp[&key]])]
            }
            "place" => {
                // The makers' and any victim's positions; a key the scenario
                // does not have is a mismatch, and names no account.
                let mut parties: Vec<(String, String)> = arr(&st["fills"]).iter().enumerate().map(|(j, f)| (format!("fills[{j}].maker"), s(&f["maker"]))).collect();
                for (j, e) in arr(&st["ended"]).iter().enumerate() {
                    if s(&e["reason"]) == "evicted" {
                        parties.push((format!("ended[{j}].key"), s(&e["key"])));
                    }
                }
                let mut rem: Vec<AccountMeta> = Vec::new();
                for (field, k) in parties {
                    match self.pos.get(&k) {
                        Some(p) => rem.push(AccountMeta::new(*p, false)),
                        None => c.fail(&field, "a key of the scenario", &k, "the file's key"),
                    }
                }
                let kind = s(&st["kind"]);
                let Some(ix) = self.ix_place(&key, &kind, u(&st["price"]), u(&st["qty"]), s(&st["tif"]) == "IOC", rem) else {
                    c.fail("place.kind", "BUY_YES | BUY_NO | SELL_YES | SELL_NO", format!("{kind:?}"), "the file's kind; nothing sent");
                    rep.steps_skipped += 1;
                    rep.skipped.push(format!("{}: a place of kind {kind:?}", self.name));
                    return;
                };
                vec![self.send(ch, stats, "place_order", vec![self.cu_ix(), ix], backend, &[&self.kp[&key]])]
            }
            "cancel" => {
                let ix = idl.ix(
                    "cancel_order",
                    &[
                        ("market", self.market),
                        ("book", self.book),
                        ("vault", self.vault),
                        ("position", self.pos[&key]),
                        ("owner", self.pubk[&key]),
                        ("owner_token", self.token[&key]),
                        ("token_program", tp),
                    ],
                    &[json!(s(&st["target"]))],
                    vec![],
                );
                vec![self.send(ch, stats, "cancel_order", vec![ix], backend, &[&self.kp[&key]])]
            }
            "cancel_market" => {
                let ix = idl.ix("cancel_thesis_market", &[("market", self.market), ("creator", self.pubk[&key])], &[], vec![]);
                vec![self.send(ch, stats, "cancel_thesis_market", vec![ix], backend, &[&self.kp[&key]])]
            }
            "withdraw" => vec![self.send(ch, stats, "withdraw_credit", vec![self.ix_withdraw(&key)], backend, &[])],
            "close" => {
                // R9's crank, in batches, at the step's own time: closes_at on an
                // open market, at once on a cancelled one.
                let ended = arr(&st["ended"]);
                for (j, e) in ended.iter().enumerate() {
                    if !self.pos.contains_key(&s(&e["key"])) {
                        c.fail(&format!("ended[{j}].key"), "a key of the scenario", s(&e["key"]), "the file's key");
                    }
                }
                let mut out = Vec::new();
                let batches: Vec<&[Value]> = if ended.is_empty() { vec![&[]] } else { ended.chunks(CRANK_BATCH).collect() };
                for batch in batches {
                    let owners: Vec<String> = batch.iter().map(|e| s(&e["key"])).collect();
                    let ix = self.ix_close_orders(&owners, batch.len().max(1));
                    let sn = self.send(ch, stats, "close_orders", vec![self.cu_ix(), ix], backend, &[]);
                    let failed = sn.res.is_err();
                    out.push(sn);
                    if failed {
                        break;
                    }
                }
                out
            }
            "halt" => vec![self.send(ch, stats, "set_thesis_feed(halt)", vec![self.ix_set_feed(false)], backend, &[&self.env.admin])],
            other => {
                c.fail("op", "a known op", other, "skipped");
                rep.steps_skipped += 1;
                rep.skipped.push(format!("{}: op {other}", self.name));
                return;
            }
        };

        // The Solana convention (the shared file's conventions): a key with no
        // ThesisPosition cannot name one for withdraw_credit. The program
        // refuses with AccountNotInitialized and moves nothing; the file says
        // ok and pays 0.
        let no_position = op == "withdraw" && !ch.has_pos.contains(&key);
        let failed = sents.iter().find_map(|x| x.res.as_ref().err());
        if let (Some(f), false) = (failed, exp_ok) {
            *rep.refusals.entry(self.err_name(f)).or_default() += 1;
        }
        if no_position {
            rep.no_position_withdraws += 1;
            c.eq("withdraw.no_position.file", "ok, paid 0", format!("{}, paid {}", s(&st["result"]), s(&st["paid"])));
            c.eq("withdraw.no_position.account", "absent", if self.has_account(ch, &key) { "exists" } else { "absent" });
            match failed {
                Some(f) => {
                    c.eq_note("withdraw.no_position.result", "AccountNotInitialized", self.err_name(f), &Self::log_tail(&f.meta));
                    self.check_unchanged(ch, &snap, f.meta.fee, c, "no_position");
                }
                None => c.fail("withdraw.no_position.result", "AccountNotInitialized", "ok", "a key with no position withdrew"),
            }
        } else {
            match (failed, exp_ok) {
                (None, true) => self.check_ok(ch, st, &sents, pre.as_ref(), rep, c),
                (Some(f), true) => {
                    c.fail("result", "ok", self.err_name(f), &Self::log_tail(&f.meta));
                    // Whatever the file expected, a failed transaction must change nothing.
                    if sents.len() == 1 {
                        self.check_unchanged(ch, &snap, f.meta.fee, c, "failed");
                    }
                }
                (None, false) => {
                    c.fail("result", s(&st["result"]), "ok", "the program accepted what the file refuses");
                    // Still book whatever money moved, so the state comparison shows it.
                    let mut scratch_fields = BTreeSet::new();
                    let mut scratch_checks = 0;
                    let mut scratch = Cmp::new(&mut scratch_fields, &mut scratch_checks);
                    self.check_money(ch, &mut scratch, &sents, &key, 0, 0);
                }
                (Some(f), false) => {
                    c.eq_note("result", s(&st["result"]), self.err_name(f), &Self::log_tail(&f.meta));
                    self.check_unchanged(ch, &snap, f.meta.fee, c, "refusal");
                }
            }
        }
        Self::after_step(ch, st);
        self.compare_state(ch, &st["state"], c);
    }

    fn check_ok(&self, ch: &mut Chain, st: &Value, sents: &[Sent], pre: Option<&BookV>, rep: &mut Report, c: &mut Cmp) {
        let op = s(&st["op"]);
        let key = s(&st["key"]);
        let evs = self.sent_events(&sents.iter().collect::<Vec<_>>());
        let (pulled, paid) = (u(&st["pulled"]), u(&st["paid"]));
        let post = self.read_book(ch);
        let pre_slot = |id: u64| pre.and_then(|b| b.by_id.get(&id).cloned());
        let ended_kind_price = |c: &mut Cmp, label: &str, e: &Value| match pre_slot(u(&e["id"])) {
            Some(sl) => {
                c.eq(&format!("{label}.kind"), s(&e["kind"]), kind_name(sl.kind));
                c.eq(&format!("{label}.price"), s(&e["price"]), sl.price);
            }
            None => c.fail(&format!("{label}.kind"), s(&e["kind"]), "not resting before the step", ""),
        };
        match op.as_str() {
            "create" => {
                let mk = self.market_v(ch).unwrap_or(Value::Null);
                let resolves = T0 + self.window_secs;
                let closes = T0 + i(&self.sc["closes_at"]);
                let want = vec![Ev::Want(
                    "ThesisMarketCreated",
                    "created".into(),
                    vec![
                        ("market", "market".into()),
                        ("id", "0".into()),
                        ("author", self.author.clone()),
                        ("creator", key.clone()),
                        ("feed_id", json!(FEED.iter().map(|b| b.to_string()).collect::<Vec<_>>()).to_string()),
                        ("comparator", "Gte".into()),
                        ("threshold_e18", THRESHOLD_E18.into()),
                        ("entry_e18", ENTRY_E18.into()),
                        ("created_at", T0.to_string()),
                        ("closes_at", closes.to_string()),
                        ("resolves_at", resolves.to_string()),
                        ("seed_qty", s(&st["qty"])),
                        ("seed_price", s(&st["price"])),
                        ("seed_pulled", s(&st["pulled"])),
                    ],
                )];
                self.cmp_events(c, &evs, &want);
                c.eq("created.rested", s(&st["rested"]), s(&st["qty"]));
                c.eq("created.lock", s(&st["lock"]), s(&st["pulled"]));
                c.eq("created.outcome", s(&st["outcome"]), "rest");
                c.eq("created.t", "0", s(&st["t"]));
                // The seed is order #1, the creator's, resting.
                match post.as_ref().and_then(|b| b.by_id.get(&u(&st["id"])).cloned()) {
                    Some(sl) => {
                        c.eq("created.id.owner", &key, self.label(&sl.owner));
                        c.eq("created.id.kind", s(&st["kind"]), kind_name(sl.kind));
                    }
                    None => c.fail("created.id", s(&st["id"]), "no such resting order", ""),
                }
                // The market's terms, copied from config and the scenario.
                let sc = &self.sc;
                for (f, w) in [
                    ("id", "0".to_string()),
                    ("author", self.author.clone()),
                    ("creator", self.creator.clone()),
                    ("rent_payer", "backend".into()),
                    ("comparator", "Gte".into()),
                    ("threshold_e18", THRESHOLD_E18.into()),
                    ("entry_e18", ENTRY_E18.into()),
                    ("created_at", T0.to_string()),
                    ("closes_at", closes.to_string()),
                    ("resolves_at", resolves.to_string()),
                    ("resolved_at", "0".into()),
                    ("status", "Open".into()),
                    ("winning_side", "None".into()),
                    ("void_reason", "0".into()),
                    ("anchor_index", "0".into()),
                    ("rake_bps", s(&sc["rake_bps"])),
                    ("author_bps", s(&sc["author_bps"])),
                    ("creator_bps", s(&sc["creator_bps"])),
                    ("min_trade", s(&sc["min_trade"])),
                    ("side_cap", s(&sc["side_cap"])),
                    ("fill_cap", s(&sc["fill_cap"])),
                    ("sells", s(&sc["sells"])),
                    ("paid_sigma", "false".into()),
                    ("paid_author", "false".into()),
                    ("paid_creator", "false".into()),
                    ("rate_max", s(&sc["rate_max"])),
                    ("rate_window", s(&sc["rate_window"])),
                    ("open_positions", "1".into()),
                ] {
                    c.eq(&format!("market.terms.{f}"), w, self.show(&mk[f]));
                }
                c.eq("market.terms.feed_id", json!(FEED.iter().map(|b| b.to_string()).collect::<Vec<_>>()).to_string(), mk["feed_id"].to_string());
                if let Ok(Some(cfg)) = self.decode(ch, &self.config, "ThesisConfig") {
                    c.eq("setup.config.market_count_after_create", "1", s(&cfg["market_count"]));
                }
                self.check_money(ch, c, sents, &key, pulled, paid);
            }
            "place" => {
                // The order events within Solana's log limit (Solana item 5,
                // second round): OrderPlaced first; then one Filled per fill,
                // naming only the maker, with its left after the fill (no
                // taker: the OrderPlaced before it); no OrderEnded for a maker
                // a fill empties (its Filled shows left 0); last, the evicted
                // order's OrderEnded.
                let id = s(&st["id"]);
                let ioc = s(&st["tif"]) == "IOC";
                // The file's names as the event's codes. A name with no code is
                // a mismatch, not a panic: a refused step carries outcome "",
                // and a program that accepts it must still reach the verdict.
                let kind = s(&st["kind"]);
                let kind = c.code("placed.kind_name", "order kind", &kind, kind_code(&kind).map(|k| k - 1));
                let outcome = s(&st["outcome"]);
                let outcome = c.code("placed.outcome_name", "outcome", &outcome, outcome_code(&outcome));
                let mut want = vec![Ev::Want(
                    "OrderPlaced",
                    "placed".into(),
                    vec![
                        ("market", "market".into()),
                        ("id", id.clone()),
                        ("owner", key.clone()),
                        ("kind", kind),
                        ("price", s(&st["price"])),
                        ("qty", s(&st["qty"])),
                        ("ioc", ioc.to_string()),
                        ("pulled", s(&st["pulled"])),
                        ("proceeds", s(&st["paid"])),
                        ("rested", s(&st["rested"])),
                        ("lock", s(&st["lock"])),
                        ("outcome", outcome),
                        ("fills", arr(&st["fills"]).len().to_string()),
                    ],
                )];
                for (j, f) in arr(&st["fills"]).iter().enumerate() {
                    *rep.fills.entry(s(&f["type"])).or_default() += 1;
                    let fill_type = s(&f["type"]);
                    let fill_type = c.code(&format!("fills[{j}].type_name"), "fill type", &fill_type, fill_type_code(&fill_type));
                    want.push(Ev::Want(
                        "Filled",
                        format!("fills[{j}]"),
                        vec![
                            ("market", "market".into()),
                            ("maker_id", s(&f["maker_id"])),
                            ("maker", s(&f["maker"])),
                            ("fill_type", fill_type),
                            ("x", s(&f["x"])),
                            ("qty", s(&f["qty"])),
                            ("maker_left", s(&f["maker_left"])),
                            ("maker_value", s(&f["maker_value"])),
                            ("maker_rake", s(&f["maker_rake"])),
                            ("taker_value", s(&f["taker_value"])),
                            ("taker_rake", s(&f["taker_rake"])),
                        ],
                    ));
                    // The book agrees with the event: a maker left 0 has left it.
                    let got = post.as_ref().and_then(|b| b.by_id.get(&u(&f["maker_id"]))).map(|sl| sl.left.to_string()).unwrap_or("0".into());
                    c.eq(&format!("fills[{j}].maker_left_in_book"), s(&f["maker_left"]), got);
                    match pre_slot(u(&f["maker_id"])) {
                        Some(sl) => {
                            c.eq(&format!("fills[{j}].maker_kind"), s(&f["maker_kind"]), kind_name(sl.kind));
                        }
                        None => c.fail(&format!("fills[{j}].maker_kind"), s(&f["maker_kind"]), "not resting before the step", ""),
                    }
                }
                for (j, e) in arr(&st["ended"]).iter().enumerate() {
                    c.eq(&format!("ended[{j}].reason"), "evicted", s(&e["reason"]));
                    want.push(self.ended_event(c, format!("ended[{j}]"), e));
                    ended_kind_price(c, &format!("ended[{j}]"), e);
                }
                self.cmp_events(c, &evs, &want);
                if s(&st["outcome"]) == "rest" {
                    match post.as_ref().and_then(|b| b.by_id.get(&u(&st["id"])).cloned()) {
                        Some(sl) => {
                            c.eq("placed.rested_in_book", s(&st["rested"]), sl.left);
                            c.eq("placed.lock_in_book", s(&st["lock"]), sl.lock);
                        }
                        None => c.fail("placed.rested_in_book", s(&st["rested"]), "not resting", ""),
                    }
                } else {
                    c.eq("placed.not_in_book", "absent", if post.as_ref().is_some_and(|b| b.by_id.contains_key(&u(&st["id"]))) { "resting" } else { "absent" });
                }
                self.check_money(ch, c, sents, &key, pulled, paid);
            }
            "cancel" => {
                let ended = arr(&st["ended"]);
                let mut want = Vec::new();
                for (j, e) in ended.iter().enumerate() {
                    c.eq(&format!("ended[{j}].id_is_target"), s(&st["target"]), s(&e["id"]));
                    want.push(self.ended_event(c, format!("ended[{j}]"), e));
                    ended_kind_price(c, &format!("ended[{j}]"), e);
                }
                self.cmp_events(c, &evs, &want);
                self.check_money(ch, c, sents, &key, pulled, paid);
            }
            "cancel_market" => {
                let now = self.now(ch);
                let want = vec![Ev::Want(
                    "ThesisVoided",
                    "voided".into(),
                    vec![("market", "market".into()), ("reason", "3".into()), ("voided_at", now.to_string())],
                )];
                self.cmp_events(c, &evs, &want);
                self.check_money(ch, c, sents, &key, pulled, paid);
            }
            "withdraw" => {
                let want = vec![self.paid_event("withdrawn".into(), &key, "0", paid)];
                self.cmp_events(c, &evs, &want);
                self.check_money(ch, c, sents, &key, pulled, paid);
            }
            "close" => {
                let mut want = Vec::new();
                for (j, e) in arr(&st["ended"]).iter().enumerate() {
                    want.push(self.ended_event(c, format!("ended[{j}]"), e));
                    ended_kind_price(c, &format!("ended[{j}]"), e);
                }
                self.cmp_events(c, &evs, &want);
                self.check_money(ch, c, sents, "", 0, 0);
                c.eq("close.book_empty", "empty", if post.as_ref().is_some_and(|b| b.by_id.is_empty()) { "empty" } else { "orders left" });
            }
            "halt" => {
                self.cmp_events(c, &evs, &self.feed_event("halted", false));
                self.check_money(ch, c, sents, "", 0, 0);
                match self.decode(ch, &self.env.feed(), "ThesisFeed") {
                    Ok(Some(v)) => {
                        c.eq("halt.enabled", "false", s(&v["enabled"]));
                    }
                    other => c.fail("halt.feed", "decodes", format!("{other:?}"), ""),
                }
            }
            _ => {}
        }
    }
}

/* ── driving it ─────────────────────────────────────────────────────────── */

/// One scenario: its steps, then each of its settlements, then the
/// harness-only settlements from the chain as it stood before its close.
pub fn run_scenario(env: &Env, sc: &Value, rep: &mut Report, verbose: bool) {
    let name = s(&sc["name"]);
    rep.scenarios += 1;
    let (scn, mut ch) = Scen::new(env, sc, &HashMap::new());
    let mut fields = std::mem::take(&mut rep.fields);
    let mut checks = rep.checks;
    let steps = arr(&sc["steps"]);
    let settlements = arr(&sc["settlements"]);
    let mut step_fail = 0usize;
    let mut first_bad: Option<String> = None;
    {
        let mut c = Cmp::new(&mut fields, &mut checks);
        let ok = scn.setup(&mut ch, &mut rep.stats, &mut c);
        let mm = std::mem::take(&mut c.mm);
        if !mm.is_empty() {
            first_bad.get_or_insert("setup".into());
        }
        record(rep, &name, "setup", "setup", mm);
        if !ok {
            rep.blockers.push(format!("{name}: setup failed; its {} steps and {} settlements were not run", steps.len(), settlements.len()));
            rep.steps_skipped += steps.len() as u64;
            rep.skipped.push(format!("{name}: all {} steps and {} settlements (setup failed)", steps.len(), settlements.len()));
            rep.fields = fields;
            rep.checks = checks;
            return;
        }
    }
    let close_at = steps.iter().position(|st| s(&st["op"]) == "close");
    let mut pre_close: Option<Chain> = None;
    for (j, st) in steps.iter().enumerate() {
        if Some(j) == close_at {
            pre_close = Some(ch.clone());
        }
        let mut c = Cmp::new(&mut fields, &mut checks);
        scn.run_step(&mut ch, st, rep, &mut c);
        let mm = std::mem::take(&mut c.mm);
        rep.steps_run += 1;
        if mm.is_empty() {
            rep.steps_passed += 1;
        } else {
            step_fail += 1;
            first_bad.get_or_insert(format!("step {j}"));
        }
        record(rep, &name, &j.to_string(), &s(&st["op"]), mm);
    }
    let mut set_fail = 0usize;
    for se in settlements {
        let mut ch2 = ch.clone();
        let mut c = Cmp::new(&mut fields, &mut checks);
        scn.settle(&mut ch2, se, rep, &mut c);
        let mm = std::mem::take(&mut c.mm);
        rep.settlements_run += 1;
        if mm.is_empty() {
            rep.settlements_passed += 1;
        } else {
            set_fail += 1;
            first_bad.get_or_insert(format!("settlement {}", s(&se["ending"])));
        }
        record(rep, &name, &format!("settlement:{}", s(&se["ending"])), "settle", mm);
    }
    // The harness-only settlements: claim, close_orders(2), claim.
    let mut ho = 0usize;
    let mut ho_fail = 0usize;
    match (close_at, pre_close) {
        (Some(ci), Some(pc)) => match crate::harness_only::eligible(sc, ci) {
            Ok(()) => {
                for se in settlements {
                    let mut ch2 = pc.clone();
                    let mut c = Cmp::new(&mut fields, &mut checks);
                    let kind = scn.claim_before_crank(&mut ch2, se, ci, rep, &mut c);
                    let mm = std::mem::take(&mut c.mm);
                    let h = &mut rep.harness_only;
                    h.run += 1;
                    ho += 1;
                    let e = h.by_kind.entry(kind).or_default();
                    e.0 += 1;
                    if mm.is_empty() {
                        h.passed += 1;
                        e.1 += 1;
                    } else {
                        ho_fail += 1;
                        first_bad.get_or_insert(format!("harness-only {}", s(&se["ending"])));
                    }
                    record(rep, &name, &format!("harness-only:{}", s(&se["ending"])), "claim_before_crank", mm);
                }
            }
            Err(why) => rep.harness_only.not_eligible.entry(why.to_string()).or_default().push(name.clone()),
        },
        _ => rep.harness_only.not_eligible.entry("no close step".into()).or_default().push(name.clone()),
    }
    rep.fields = fields;
    rep.checks = checks;
    let line = format!(
        "{} {name}: {} steps ({} with mismatches), {} settlements ({} with mismatches), {} harness-only ({} with mismatches){}",
        if step_fail + set_fail + ho_fail == 0 { "PASS" } else { "FAIL" },
        steps.len(),
        step_fail,
        settlements.len(),
        set_fail,
        ho,
        ho_fail,
        first_bad.map(|b| format!("; first at {b}")).unwrap_or_default()
    );
    if verbose {
        println!("{line}");
    }
    rep.lines.push(line);
}

/// The base terms the seed vectors, the bounds probe and the harness-only cases
/// run with: the file's defaults, the toast case's rates.
pub fn base_terms(constants: &Value, name: &str) -> Value {
    let d = &constants["defaults"];
    let r = &constants["rates"]["creator_is_author"];
    json!({
        "name": name, "keys": ["author"], "author": "author", "creator": "author",
        "rake_bps": s(&r["rake_bps"]), "author_bps": s(&r["author_bps"]), "creator_bps": s(&r["creator_bps"]),
        "side_cap": s(&d["side_cap"]), "fill_cap": s(&d["fill_cap"]), "sells": d["sells"].as_bool().expect("sells"),
        "min_trade": s(&d["min_trade"]), "min_seed": s(&d["min_seed"]), "max_seed": s(&d["max_seed"]),
        "rate_max": s(&d["rate_max"]), "rate_window": s(&d["rate_window"]), "closes_at": "86400",
    })
}

/// The file's "seed" section through create_thesis_market: each amount and price
/// with its min_seed and max_seed, at the creator_is_author rates.
pub fn run_seed_vectors(env: &Env, constants: &Value, seeds: &Value, rep: &mut Report, verbose: bool) {
    let mut fields = std::mem::take(&mut rep.fields);
    let mut checks = rep.checks;
    for (j, v) in arr(seeds).iter().enumerate() {
        let label = format!("seed[{j}]");
        let amount = u(&v["amount"]);
        let mut sc = base_terms(constants, &label);
        sc["rake_bps"] = json!(s(&v["rake_bps"]));
        sc["min_seed"] = json!(s(&v["min_seed"]));
        sc["max_seed"] = json!(s(&v["max_seed"]));
        let budgets: HashMap<String, u64> = [("author".to_string(), amount.max(B0))].into();
        let (scn, mut ch) = Scen::new(env, &sc, &budgets);
        let mut c = Cmp::new(&mut fields, &mut checks);
        rep.seed_run += 1;
        if !scn.setup(&mut ch, &mut rep.stats, &mut c) {
            let mm = std::mem::take(&mut c.mm);
            record(rep, &label, "setup", "setup", mm);
            continue;
        }
        let snap = scn.snapshot(&ch);
        let ix = scn.create_ix("author", &amount.to_string(), u(&v["price"]));
        let sn = scn.send(&mut ch, &mut rep.stats, "create_thesis_market(seed)", vec![ix], &env.backend, &[&scn.kp["author"]]);
        let want = s(&v["result"]);
        match (&sn.res, want == "ok") {
            (Ok(_), true) => {
                let moved: u64 = scn.transfers(&sn).iter().filter(|t| t.0 == scn.token["author"] && t.1 == scn.vault).map(|t| t.3).sum();
                c.eq("seed.pulled", s(&v["pulled"]), moved);
                c.eq("seed.kept", s(&v["kept"]), amount - moved);
                c.eq("seed.vault", s(&v["pulled"]), scn.token_amount(&ch, &scn.vault).unwrap_or(0));
                match scn.read_book(&ch) {
                    Some(b) => {
                        c.eq("seed.book.integrity", "ok", if b.problems.is_empty() { "ok".into() } else { b.problems.join("; ") });
                        match b.by_id.get(&1) {
                            Some(sl) => {
                                c.eq("seed.qty", s(&v["qty"]), sl.left);
                                c.eq("seed.lock", s(&v["pulled"]), sl.lock);
                                c.eq("seed.price", s(&v["price"]), sl.price);
                                c.eq("seed.kind", "BUY_YES", kind_name(sl.kind));
                            }
                            None => c.fail("seed.qty", s(&v["qty"]), "no order #1", ""),
                        }
                    }
                    None => c.fail("seed.book", "exists", "missing", ""),
                }
            }
            (Err(f), true) => c.fail("seed.result", "ok", scn.err_name(f), &Scen::log_tail(&f.meta)),
            (Ok(_), false) => c.fail("seed.result", &want, "ok", ""),
            (Err(f), false) => {
                c.eq("seed.result", &want, scn.err_name(f));
                scn.check_unchanged(&mut ch, &snap, f.meta.fee, &mut c, "seed.refusal");
            }
        }
        let mm = std::mem::take(&mut c.mm);
        if mm.is_empty() {
            rep.seed_passed += 1;
        } else if verbose {
            println!("FAIL {label} amount {amount} price {}: {} mismatches", s(&v["price"]), mm.len());
        }
        record(rep, &label, "create", "create_thesis_market", mm);
    }
    rep.fields = fields;
    rep.checks = checks;
}

/// The file's compiled bounds through init_thesis_config (each on a fresh
/// chain, the config being a singleton), and the upgrade-authority gate. A
/// program that accepts outside the bounds or refuses inside them is a
/// mismatch. Returns (case, the file says, the program did) rows.
pub fn probe_config(env: &Env, constants: &Value, rep: &mut Report) -> Vec<(String, String, String)> {
    let mut rows = Vec::new();
    let base = base_terms(constants, "probe");
    let mut cases: Vec<(String, &str, u64, bool)> = Vec::new();
    let bound = |n: &str| u(&constants[n]);
    let (smin, smax) = (bound("SIDE_CAP_MIN"), bound("SIDE_CAP_MAX"));
    for v in [smin - 1, smin, smax, smax + 1] {
        cases.push((format!("side_cap {v}"), "side_cap", v, v >= smin && v <= smax));
    }
    let (fmin, fmax) = (bound("FILL_CAP_MIN"), bound("FILL_CAP_MAX"));
    for v in [fmin - 1, fmin, fmax, fmax + 1] {
        cases.push((format!("fill_cap {v}"), "fill_cap", v, v >= fmin && v <= fmax));
    }
    let floor = bound("MIN_TRADE_FLOOR");
    for v in [floor - 1, floor] {
        cases.push((format!("min_trade {v}"), "min_trade", v, v >= floor));
    }
    let (rmin, rmax) = (bound("RATE_MAX_MIN"), bound("RATE_MAX_MAX"));
    for v in [rmin - 1, rmin, rmax, rmax + 1] {
        cases.push((format!("rate_max {v}"), "rate_max", v, v >= rmin && v <= rmax));
    }
    let (wmin, wmax) = (bound("RATE_WINDOW_MIN"), bound("RATE_WINDOW_MAX"));
    for v in [wmin - 1, wmin, wmax, wmax + 1] {
        cases.push((format!("rate_window {v}"), "rate_window", v, v >= wmin && v <= wmax));
    }
    let mut fields = std::mem::take(&mut rep.fields);
    let mut checks = rep.checks;
    let mut mm_all = Vec::new();
    for (label, field, v, file_ok) in cases {
        let mut sc = base.clone();
        sc[field] = json!(v.to_string());
        let (scn, mut ch) = Scen::new(env, &sc, &HashMap::new());
        let mut c = Cmp::new(&mut fields, &mut checks);
        let ok = scn.init_config(&mut ch, &mut rep.stats, &mut c);
        let got = if ok {
            "accepted".to_string()
        } else {
            c.mm.iter().find(|m| m.field == "setup.init_thesis_config").map(|m| m.got.clone()).unwrap_or("refused".into())
        };
        let want = if file_ok { "accepted" } else { "BadThesisConfig" };
        let mut c2 = Cmp::new(&mut fields, &mut checks);
        c2.eq(&format!("probe.{label}"), want, &got);
        mm_all.extend(c2.mm);
        rows.push((label, if file_ok { "within the file's bounds".into() } else { "outside the file's bounds".into() }, got));
    }
    // Only the upgrade authority may create the config.
    {
        let (scn, mut ch) = Scen::new(env, &base, &HashMap::new());
        let intruder = kp("intruder");
        ch.svm
            .set_account(intruder.pubkey(), Account { lamports: 1_000_000_000_000, data: vec![], owner: addr(SYSTEM_PROGRAM), executable: false, rent_epoch: u64::MAX })
            .unwrap();
        let (mut args, _) = scn.config_args();
        args["authority"] = json!(intruder.pubkey().to_string());
        args["override_authority"] = json!(intruder.pubkey().to_string());
        let ix = env.idl.ix(
            "init_thesis_config",
            &[("config", scn.config), ("payer", intruder.pubkey()), ("program_data", env.programdata)],
            &[args],
            vec![],
        );
        let sn = scn.send(&mut ch, &mut rep.stats, "init_thesis_config(intruder)", vec![ix], &intruder, &[]);
        let got = match &sn.res {
            Ok(_) => "accepted".to_string(),
            Err(f) => scn.err_name(f),
        };
        let mut c = Cmp::new(&mut fields, &mut checks);
        c.eq("probe.init_by_a_key_not_the_upgrade_authority", "Unauthorized", &got);
        mm_all.extend(c.mm);
        rows.push(("init by a key that is not the upgrade authority".into(), "Unauthorized".into(), got));
    }
    // The feed registry gates create: a feed never set, then one disabled, is
    // FeedNotAllowed; enabled, the create goes through.
    {
        let (scn, mut ch) = Scen::new(env, &base, &HashMap::new());
        let mut c = Cmp::new(&mut fields, &mut checks);
        if scn.init_config(&mut ch, &mut rep.stats, &mut c) {
            let create = |scn: &Scen| scn.create_ix("author", "1050000000", 50);
            scn.refused(&mut ch, &mut rep.stats, &mut c, "probe.create_feed_never_set", "create_thesis_market(probe)", vec![create(&scn)], &[&scn.kp["author"]], "FeedNotAllowed");
            scn.accepted(&mut ch, &mut rep.stats, &mut c, "probe.set_feed_disabled", "set_thesis_feed(probe)", vec![scn.ix_set_feed(false)], &[&env.admin]);
            scn.refused(&mut ch, &mut rep.stats, &mut c, "probe.create_feed_disabled", "create_thesis_market(probe)", vec![create(&scn)], &[&scn.kp["author"]], "FeedNotAllowed");
            scn.accepted(&mut ch, &mut rep.stats, &mut c, "probe.set_feed_enabled", "set_thesis_feed(probe)", vec![scn.ix_set_feed(true)], &[&env.admin]);
            scn.accepted(&mut ch, &mut rep.stats, &mut c, "probe.create_feed_enabled", "create_thesis_market(probe)", vec![create(&scn)], &[&scn.kp["author"]]);
            // A key that is not the config authority cannot set a feed.
            let stranger = kp("intruder");
            ch.svm
                .set_account(stranger.pubkey(), Account { lamports: 1_000_000_000_000, data: vec![], owner: addr(SYSTEM_PROGRAM), executable: false, rent_epoch: u64::MAX })
                .unwrap();
            let ix = env.idl.ix(
                "set_thesis_feed",
                &[
                    ("config", scn.config),
                    ("authority", stranger.pubkey()),
                    ("feed", env.feed()),
                    ("payer", env.backend.pubkey()),
                    ("system_program", addr(SYSTEM_PROGRAM)),
                ],
                &[json!(FEED.to_vec()), json!(false), json!(false)],
                vec![],
            );
            scn.refused(&mut ch, &mut rep.stats, &mut c, "probe.set_feed_by_a_stranger", "set_thesis_feed(probe)", vec![ix], &[&stranger], "Unauthorized");
        }
        let failures = c.mm.len();
        mm_all.extend(c.mm);
        rows.push((
            "the feed registry gates create (never set, disabled, enabled; a stranger)".into(),
            "FeedNotAllowed, FeedNotAllowed, ok; Unauthorized".into(),
            if failures == 0 { "as the file's rules say".into() } else { format!("{failures} mismatches") },
        ));
    }
    rep.fields = fields;
    rep.checks = checks;
    record(rep, "probe", "constants", "init_thesis_config", mm_all);
    rows
}
