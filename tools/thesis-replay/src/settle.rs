//! The file's settlements on chain, each from the chain as the steps left it:
//! the resolution (YES, NO) or the override's void, every key's claim, the
//! book's and the positions' closes, the three legs (a void's too), and the
//! market close sweeping a stray transfer to the treasury.

use crate::chain::*;
use serde_json::Value;
use solana_account::Account;
use solana_address::Address;
use solana_signer::Signer;

impl<'e, 'a> Scen<'e, 'a> {
    /// A Pyth receiver PriceUpdateV2 for the scenario's feed, fully verified,
    /// published at `publish` with the print before it one second earlier.
    fn price_update(&self, ch: &mut Chain, price: i64, publish: i64) -> Address {
        let mut d = Vec::with_capacity(134);
        d.extend_from_slice(&PRICE_UPDATE_V2_DISC);
        d.extend_from_slice(&[9u8; 32]); // write_authority
        d.push(1); // VerificationLevel::Full
        d.extend_from_slice(&FEED);
        d.extend_from_slice(&price.to_le_bytes());
        let conf: u64 = 1_000_000; // 0.0067% of $150: well within 50 bps
        d.extend_from_slice(&conf.to_le_bytes());
        d.extend_from_slice(&(-8i32).to_le_bytes());
        d.extend_from_slice(&publish.to_le_bytes());
        d.extend_from_slice(&publish.saturating_sub(1).to_le_bytes()); // prev_publish_time: the crossing print
        d.extend_from_slice(&price.to_le_bytes()); // ema_price
        d.extend_from_slice(&conf.to_le_bytes()); // ema_conf
        d.extend_from_slice(&1u64.to_le_bytes()); // posted_slot
        d.resize(134, 0); // the receiver allocates the Partial size
        let a = kp("pyth-price-update").pubkey();
        ch.svm
            .set_account(
                a,
                Account { lamports: ch.svm.minimum_balance_for_rent_exemption(134), data: d, owner: addr(PYTH_RECEIVER), executable: false, rent_epoch: u64::MAX },
            )
            .unwrap();
        a
    }

    /// Settles the market as `ending` says: resolve_thesis at the deadline on a
    /// print either side of the threshold, or admin_void_thesis from 24 hours
    /// after it. A market cancelled with cancel_market is voided already. Then
    /// the void's rule follows any_transfer. False if it could not settle.
    pub fn settle_market(&self, ch: &mut Chain, ending: &str, rule: &str, stats: &mut Stats, c: &mut Cmp, tag: &str) -> bool {
        let idl = self.env.idl;
        let backend = &self.env.backend;
        let Some(mk) = self.market_v(ch) else {
            c.fail(&format!("{tag}.market"), "exists", "missing", "");
            return false;
        };
        // Saturating: whatever deadline a program stores, the harness's clock
        // arithmetic never overflows.
        let resolves_at = i(&mk["resolves_at"]);
        let void_at = resolves_at.saturating_add(86_400);
        match ending {
            "YES" | "NO" => {
                Self::set_time(ch, resolves_at);
                let price: i64 = if ending == "YES" { 15_000_000_000 } else { 14_999_999_999 };
                let pu = self.price_update(ch, price, resolves_at);
                let ix = idl.ix("resolve_thesis", &[("market", self.market), ("price_update", pu)], &[], vec![]);
                let sn = self.send(ch, stats, "resolve_thesis", vec![ix], backend, &[]);
                match &sn.res {
                    Err(f) => {
                        c.fail(&format!("{tag}.resolve"), "ok", self.err_name(f), &Self::log_tail(&f.meta));
                        return false;
                    }
                    Ok(m) => {
                        let side = if ending == "YES" { "Yes" } else { "No" };
                        let want = vec![Ev::Want(
                            "ThesisResolved",
                            format!("{tag}.resolved"),
                            vec![
                                ("market", "market".into()),
                                ("winning_side", side.into()),
                                ("price", price.to_string()),
                                ("expo", "-8".into()),
                                ("publish_time", resolves_at.to_string()),
                                ("anchor_index", "0".into()),
                                ("resolved_at", resolves_at.to_string()),
                            ],
                        )];
                        self.cmp_events(c, &self.events(&m.logs), &want);
                        let mk2 = self.market_v(ch).unwrap_or(Value::Null);
                        c.eq(&format!("{tag}.status"), "Resolved", s(&mk2["status"]));
                        c.eq(&format!("{tag}.winning_side"), side, s(&mk2["winning_side"]));
                    }
                }
            }
            "VOID" => {
                if s(&mk["status"]) == "Voided" {
                    // Cancelled before any fill: refunds run at once.
                    c.eq(&format!("{tag}.void_reason"), "3", s(&mk["void_reason"]));
                } else {
                    Self::set_time(ch, void_at);
                    let ov = &self.env.override_kp;
                    let ix = idl.ix("admin_void_thesis", &[("config", self.config), ("market", self.market), ("override_authority", ov.pubkey())], &[], vec![]);
                    let sn = self.send(ch, stats, "admin_void_thesis", vec![ix], backend, &[ov]);
                    match &sn.res {
                        Err(f) => {
                            c.fail(&format!("{tag}.admin_void"), "ok", self.err_name(f), &Self::log_tail(&f.meta));
                            return false;
                        }
                        Ok(m) => {
                            let want = vec![Ev::Want(
                                "ThesisVoided",
                                format!("{tag}.voided"),
                                vec![("market", "market".into()), ("reason", "2".into()), ("voided_at", void_at.to_string())],
                            )];
                            self.cmp_events(c, &self.events(&m.logs), &want);
                        }
                    }
                }
                let mk2 = self.market_v(ch).unwrap_or(Value::Null);
                c.eq(&format!("{tag}.status"), "Voided", s(&mk2["status"]));
                c.eq(&format!("{tag}.rule"), rule, if mk2["any_transfer"].as_bool() == Some(true) { "half" } else { "refund" });
            }
            other => {
                c.fail(tag, "YES | NO | VOID", other, "");
                return false;
            }
        }
        true
    }

    /// One claim_thesis. A key with a position is paid `want` at its associated
    /// account, and its position empties. A key with no ThesisPosition is
    /// refused with AccountNotInitialized and nothing moves (the Solana
    /// convention), so `want` must be 0. Returns what was paid.
    pub fn claim(&self, ch: &mut Chain, rep: &mut Report, c: &mut Cmp, field: &str, k: &str, kind: &str, want: u64) -> u64 {
        if !ch.has_pos.contains(k) {
            if field.starts_with("harness_only") {
                rep.harness_only.no_position_claims += 1;
            } else {
                rep.no_position_claims += 1;
            }
            c.eq(&format!("{field}.no_position"), 0, want);
            c.eq(&format!("{field}.account"), "absent", if self.has_account(ch, k) { "exists" } else { "absent" });
            self.refused(ch, &mut rep.stats, c, &format!("{field}.no_position.result"), "claim_thesis(no position)", vec![self.ix_claim(k)], &[], "AccountNotInitialized");
            return 0;
        }
        let Some(sn) = self.accepted(ch, &mut rep.stats, c, field, "claim_thesis", vec![self.ix_claim(k)], &[]) else {
            return 0;
        };
        let (moved, others) = self.paid_to(&sn, &self.token[k]);
        c.eq(field, want, moved);
        c.eq(&format!("{field}.other_transfers"), 0, others);
        self.cmp_events(c, &self.sent_events(&[&sn]), &[self.paid_event(format!("{field}.event"), k, kind, want)]);
        match self.position_v(ch, k) {
            Some(v) => {
                let left: Vec<String> = ["yes", "no", "paid_value", "rake_paid", "credit"].iter().map(|f| s(&v[*f])).collect();
                c.eq(&format!("{field}.position_emptied"), "0,0,0,0,0", left.join(","));
            }
            None => c.fail(&format!("{field}.position"), "still open after the claim", "gone", ""),
        }
        moved
    }

    /// close_thesis_position, accepted: the position's rent back to its payer,
    /// no USDC moved (it pays nobody: a position owed anything is claimed
    /// first), and the market's open_positions down by exactly one.
    pub fn close_position(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, field: &str, k: &str) {
        let bk = self.env.backend.pubkey();
        let pa = self.pos[k];
        let rent = Self::lamports_of(ch, &pa);
        let b0 = Self::lamports_of(ch, &bk);
        let open = |ch: &Chain| self.market_v(ch).map(|m| u(&m["open_positions"]) as i128).unwrap_or(-1);
        let open0 = open(ch);
        if let Some(sn) = self.accepted(ch, stats, c, field, "close_thesis_position", vec![self.ix_close_position(k)], &[]) {
            let fee = sn.res.as_ref().map(|m| m.fee).unwrap_or(0);
            c.eq(&format!("{field}.rent_back"), rent as i128 - fee as i128, Self::lamports_of(ch, &bk) as i128 - b0 as i128);
            c.eq(&format!("{field}.gone"), "gone", Self::gone(ch, &pa));
            c.eq(&format!("{field}.transfers"), 0, self.transfers(&sn).len());
            c.eq(&format!("{field}.open_positions"), open0 - 1, open(ch));
            ch.has_pos.remove(k);
        }
    }

    /// close_thesis_book, accepted: the book's rent back to the market's payer.
    pub fn close_book(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, field: &str) {
        let bk = self.env.backend.pubkey();
        let rent = Self::lamports_of(ch, &self.book);
        let b0 = Self::lamports_of(ch, &bk);
        if let Some(sn) = self.accepted(ch, stats, c, field, "close_thesis_book", vec![self.ix_close_book()], &[]) {
            let fee = sn.res.as_ref().map(|m| m.fee).unwrap_or(0);
            c.eq(&format!("{field}.rent_back"), rent as i128 - fee as i128, Self::lamports_of(ch, &bk) as i128 - b0 as i128);
            c.eq(&format!("{field}.gone"), "gone", Self::gone(ch, &self.book));
        }
    }

    /// The three legs, each to its payee, once: on every ending, a void's
    /// included. Returns what they paid.
    pub fn pay_legs(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, tag: &str, se: &Value) -> u64 {
        let mut paid = 0u64;
        for (leg, code, to, f) in self.legs() {
            let want = u(&se[f]);
            let field = format!("{tag}.{f}");
            let Some(sn) = self.accepted(ch, stats, c, &field, "distribute_thesis_fee", vec![self.ix_distribute(leg, to)], &[]) else {
                continue;
            };
            let (moved, others) = self.paid_to(&sn, &to);
            c.eq(&field, want, moved);
            c.eq(&format!("{field}.other_transfers"), 0, others);
            paid = paid.saturating_add(moved);
            let w = vec![Ev::Want(
                "ThesisFeePaid",
                format!("{field}.event"),
                vec![("market", "market".into()), ("leg", code.into()), ("to", self.label(&to)), ("amount", want.to_string())],
            )];
            self.cmp_events(c, &self.sent_events(&[&sn]), &w);
        }
        paid
    }

    /// The market close, accepted, once nothing is owed: it sweeps exactly
    /// `stray` to the treasury and returns the vault's and the market's rent.
    pub fn close_market_sweeping(&self, ch: &mut Chain, stats: &mut Stats, c: &mut Cmp, tag: &str, stray: u64) {
        let bk = self.env.backend.pubkey();
        let t0 = self.token_amount(ch, &self.env.treasury_token).unwrap_or(0);
        let rents = Self::lamports_of(ch, &self.vault) + Self::lamports_of(ch, &self.market);
        let b0 = Self::lamports_of(ch, &bk);
        let field = format!("{tag}.close_market");
        let Some(sn) = self.accepted(ch, stats, c, &field, "close_thesis_market", vec![self.ix_close_market()], &[]) else {
            return;
        };
        let fee = sn.res.as_ref().map(|m| m.fee).unwrap_or(0);
        let t1 = self.token_amount(ch, &self.env.treasury_token).unwrap_or(0);
        c.eq(&format!("{field}.swept"), stray, t1 as i128 - t0 as i128);
        c.eq(&format!("{field}.rent_back"), rents as i128 - fee as i128, Self::lamports_of(ch, &bk) as i128 - b0 as i128);
        c.eq(&format!("{field}.vault_gone"), "gone", Self::gone(ch, &self.vault));
        c.eq(&format!("{field}.market_gone"), "gone", Self::gone(ch, &self.market));
        let want = vec![Ev::Want(
            "ThesisMarketClosed",
            format!("{tag}.closed"),
            vec![("market", "market".into()), ("treasury", "treasury_token".into()), ("swept", stray.to_string())],
        )];
        self.cmp_events(c, &self.sent_events(&[&sn]), &want);
    }

    /// One of the file's settlements, after its steps: settle, every key's
    /// claim (R10, credit included), the book's and the positions' closes with
    /// the market close refused until each is done (BookOpen, PositionsOpen,
    /// LegUnpaid), the legs, an empty vault, then a stray transfer swept by the
    /// market close.
    pub fn settle(&self, ch: &mut Chain, se: &Value, rep: &mut Report, c: &mut Cmp) {
        let ending = s(&se["ending"]);
        let rule = s(&se["rule"]);
        let tag = format!("settlement.{ending}");
        let vault0 = self.token_amount(ch, &self.vault).unwrap_or(0);
        c.eq(&format!("{tag}.total_is_vault"), s(&se["total"]), vault0);
        let legs_sum: u64 = ["leg_sigma", "leg_author", "leg_creator"].iter().map(|f| u(&se[*f])).sum();
        let pay_sum: u64 = arr(&se["payouts"]).iter().map(|p| u(&p["amount"])).sum();
        c.eq_note(&format!("file.{tag}.payouts_plus_legs"), s(&se["total"]), pay_sum + legs_sum, "file-internal");
        c.eq(
            &format!("{tag}.payouts.keys"),
            self.keys.join(","),
            arr(&se["payouts"]).iter().map(|p| s(&p["key"])).collect::<Vec<_>>().join(","),
        );
        if !self.settle_market(ch, &ending, &rule, &mut rep.stats, c, &tag) {
            return;
        }
        // Claims (R10), credit included.
        let kind = if ending == "VOID" { "2" } else { "1" };
        let mut paid_total = 0u64;
        for p in arr(&se["payouts"]) {
            let k = s(&p["key"]);
            if !self.pos.contains_key(&k) {
                // Already a mismatch in payouts.keys: no account to claim with.
                continue;
            }
            paid_total = paid_total.saturating_add(self.claim(ch, rep, c, &format!("{tag}.payout[{k}]"), &k, kind, u(&p["amount"])));
        }
        // The closes (Solana item 9): the market waits for its book, then for
        // every position; each position closes once claimed.
        let stats = &mut rep.stats;
        self.refused(ch, stats, c, &format!("{tag}.close_market.before_book"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "BookOpen");
        self.close_book(ch, stats, c, &format!("{tag}.close_book"));
        let held: Vec<String> = self.keys.iter().filter(|k| ch.has_pos.contains(*k)).cloned().collect();
        if !held.is_empty() {
            self.refused(ch, stats, c, &format!("{tag}.close_market.before_positions"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "PositionsOpen");
        }
        for k in &held {
            self.close_position(ch, stats, c, &format!("{tag}.close_position[{k}]"), k);
        }
        match self.market_v(ch) {
            Some(mk) => {
                c.eq(&format!("{tag}.open_positions_after"), "0", s(&mk["open_positions"]));
                if ["leg_sigma", "leg_author", "leg_creator"].iter().any(|f| u(&mk[*f]) > 0) {
                    self.refused(ch, stats, c, &format!("{tag}.close_market.before_legs"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "LegUnpaid");
                }
            }
            None => c.fail(&format!("{tag}.market_after_positions"), "exists", "missing", ""),
        }
        // The legs: paid to their payees on every ending, a void's included.
        paid_total = paid_total.saturating_add(self.pay_legs(ch, stats, c, &tag, se));
        c.eq(&format!("{tag}.paid_total"), s(&se["total"]), paid_total);
        c.eq(&format!("{tag}.vault_after"), 0, self.token_amount(ch, &self.vault).unwrap_or(u64::MAX));
        // A stray transfer, owed to nobody, then the market close sweeps exactly it.
        if self.accepted(ch, stats, c, &format!("{tag}.stray_transfer"), "stray_transfer", vec![self.stray_ix(&self.author, STRAY)], &[&self.kp[&self.author]]).is_some() {
            self.close_market_sweeping(ch, stats, c, &tag, STRAY);
        }
    }
}
