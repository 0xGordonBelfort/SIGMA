//! Harness-only settlements, not in the shared file. R9: settlement does not
//! wait for the crank; a claim pays what the key holds at that moment, and a
//! resting order counts once the crank has given it back. From the chain as it
//! stood just before the file's close step, each of the scenario's endings is
//! run as:
//!
//! 1. before the market settles: the crank (TradingOpen), a claim, the book's,
//!    a position's and the market's closes (NotResolved) are all refused;
//! 2. settle (resolve, or the override's void; a cancelled market already is);
//! 3. a stray transfer into the vault, owed to nobody;
//! 4. every position that holds something (second round, Solana item 9): one
//!    R10 still owes anything cannot close (PositionNotEmpty); one owed
//!    nothing (losing shares, or shares sold away, and no credit) closes now,
//!    with no claim and no transfer, unless its owner still rests an order
//!    (BookNotEmpty: the crank will give it back);
//! 5. the first claim, by every key: R10 on what the file's state before the
//!    close says it holds free (a key with no position: AccountNotInitialized;
//!    a position closed at 4: AccountNotInitialized too, and it was owed 0);
//! 6. with orders still resting, the book, their owners' positions and the
//!    market cannot close (BookNotEmpty, BookNotEmpty, BookOpen); every other
//!    position closes now;
//! 7. the crank as close_orders(2), in the file's close order, then once more
//!    with nothing left;
//! 8. the second claim, by each owner the crank paid back: R10 on what the
//!    file's close step returned, then a third claim that pays 0. Each key's
//!    claims together are the file's payout;
//! 9. the closes: BookOpen, the book, PositionsOpen, the positions, LegUnpaid,
//!    the legs, and the market close sweeping exactly the stray.
//!
//! Every figure comes from the file: its state before the close, its close
//! step's returned orders, and the settlement's payouts and legs.

use crate::chain::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// The crank as close_orders(2).
const CRANK_PAIR: usize = 2;

/// R10's payout for what a position holds at the moment of the claim: a unit
/// per winning share, its fills' value (refund) or 50¢ a share (half) on a
/// void, and its credit on every ending. Never the rake. None for an ending
/// and rule R10 does not name: the caller reports it, never a panic.
pub fn r10(ending: &str, rule: &str, yes: u64, no: u64, paid_value: u64, credit: u64) -> Option<u64> {
    let base = match (ending, rule) {
        ("YES", _) => yes,
        ("NO", _) => no,
        ("VOID", "refund") => paid_value,
        ("VOID", "half") => yes.saturating_add(no) / 2,
        _ => return None,
    };
    Some(base.saturating_add(credit))
}

/// A scenario carries the harness-only settlements when something rests at its
/// close and nothing after the close changes the state.
pub fn eligible(sc: &Value, close_at: usize) -> Result<(), &'static str> {
    let steps = arr(&sc["steps"]);
    if close_at == 0 {
        return Err("no step before the close");
    }
    if s(&steps[close_at]["result"]) != "ok" {
        return Err("the close is refused");
    }
    if arr(&steps[close_at]["ended"]).is_empty() {
        return Err("nothing rests at the close");
    }
    if steps[close_at + 1..].iter().any(|st| s(&st["result"]) == "ok") {
        return Err("an accepted step after the close");
    }
    Ok(())
}

impl<'e, 'a> Scen<'e, 'a> {
    /// One harness-only settlement (see the module's notes). Returns its kind:
    /// YES, NO, VOID refund, VOID half, or VOID refund (cancel_market).
    pub fn claim_before_crank(&self, ch: &mut Chain, se: &Value, ci: usize, rep: &mut Report, c: &mut Cmp) -> String {
        let steps = arr(&self.sc["steps"]);
        let ending = s(&se["ending"]);
        let rule = s(&se["rule"]);
        let tag = format!("harness_only.{ending}");
        // An ending R10 does not name is reported, and nothing is run; below,
        // every r10 is then Some.
        if r10(&ending, &rule, 0, 0, 0, 0).is_none() {
            c.fail(&format!("{tag}.ending"), "YES, NO, or VOID by refund or half", format!("{ending} {rule}"), "the file's settlement");
            return format!("{ending} {rule}");
        }
        let r10 = |yes, no, paid_value, credit| r10(&ending, &rule, yes, no, paid_value, credit).unwrap_or(0);
        let pre = &steps[ci - 1]["state"];
        let ended = arr(&steps[ci]["ended"]);
        // What each key holds free before the close: yes, no, paid_value, rake_paid, credit.
        let rows: HashMap<String, [u64; 5]> = arr(&pre["positions"])
            .iter()
            .map(|p| {
                let p = arr(p);
                (s(&p[0]), [u(&p[1]), u(&p[2]), u(&p[3]), u(&p[4]), u(&p[5])])
            })
            .collect();
        // What the crank gives back to each owner: yes, no, credit.
        let mut back: BTreeMap<String, (u64, u64, u64)> = BTreeMap::new();
        for (j, e) in ended.iter().enumerate() {
            if !self.pos.contains_key(&s(&e["key"])) {
                c.fail(&format!("{tag}.ended[{j}].key"), "a key of the scenario", s(&e["key"]), "file");
            }
            let b = back.entry(s(&e["key"])).or_default();
            match s(&e["kind"]).as_str() {
                "BUY_YES" | "BUY_NO" => b.2 += u(&e["lock"]),
                "SELL_YES" => b.0 += u(&e["left"]),
                "SELL_NO" => b.1 += u(&e["left"]),
                other => c.fail(&format!("{tag}.ended.kind"), "an order kind", other, "file"),
            }
        }
        let resting: Vec<String> = self.keys.iter().filter(|k| back.contains_key(*k)).cloned().collect();
        let payouts: HashMap<String, u64> = arr(&se["payouts"]).iter().map(|p| (s(&p["key"]), u(&p["amount"]))).collect();
        let total = u(&se["total"]);
        let Some(mk) = self.market_v(ch) else {
            c.fail(&format!("{tag}.market"), "exists", "missing", "");
            return "none".into();
        };
        let open = s(&mk["status"]) == "Open";
        let kind = match (ending.as_str(), open) {
            ("VOID", false) => format!("VOID {rule} (cancel_market)"),
            ("VOID", true) => format!("VOID {rule}"),
            _ => ending.clone(),
        };
        let first = self.keys.iter().find(|k| ch.has_pos.contains(*k)).cloned().unwrap_or_default();

        // 1. Before the market settles, nothing settles.
        if open && !first.is_empty() {
            let stats = &mut rep.stats;
            let owners: Vec<String> = ended.iter().take(CRANK_PAIR).map(|e| s(&e["key"])).collect();
            let crank = self.ix_close_orders(&owners, CRANK_PAIR);
            self.refused(ch, stats, c, &format!("{tag}.open.close_orders"), "close_orders(refused)", vec![crank], &[], "TradingOpen");
            self.refused(ch, stats, c, &format!("{tag}.open.claim"), "claim_thesis(refused)", vec![self.ix_claim(&first)], &[], "NotResolved");
            self.refused(ch, stats, c, &format!("{tag}.open.close_position"), "close_thesis_position(refused)", vec![self.ix_close_position(&first)], &[], "NotResolved");
            self.refused(ch, stats, c, &format!("{tag}.open.close_book"), "close_thesis_book(refused)", vec![self.ix_close_book()], &[], "NotResolved");
            self.refused(ch, stats, c, &format!("{tag}.open.close_market"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "NotResolved");
        }

        // 2. Settle, with the orders still resting.
        if !self.settle_market(ch, &ending, &rule, &mut rep.stats, c, &tag) {
            return kind;
        }

        // 3. A stray transfer before any claim.
        if self.accepted(ch, &mut rep.stats, c, &format!("{tag}.stray_transfer"), "stray_transfer", vec![self.stray_ix(&self.author, STRAY)], &[&self.kp[&self.author]]).is_none() {
            return kind;
        }
        c.eq(&format!("{tag}.vault_at_settlement"), total as u128 + STRAY as u128, self.token_amount(ch, &self.vault).unwrap_or(0) as u128);

        // 4. A position R10 owes anything cannot close yet; one owed nothing
        // closes now, with no claim, unless its owner still rests an order.
        let mut closed_unclaimed: BTreeSet<String> = BTreeSet::new();
        for k in &self.keys {
            let row = rows.get(k).copied().unwrap_or_default();
            if !ch.has_pos.contains(k) || row.iter().all(|x| *x == 0) {
                continue;
            }
            let [yes, no, paid_value, _rake, credit] = row;
            let field = format!("{tag}.close_position[{k}].before_claim");
            if r10(yes, no, paid_value, credit) > 0 {
                self.refused(ch, &mut rep.stats, c, &field, "close_thesis_position(refused)", vec![self.ix_close_position(k)], &[], "PositionNotEmpty");
            } else if back.contains_key(k) {
                self.refused(ch, &mut rep.stats, c, &field, "close_thesis_position(refused)", vec![self.ix_close_position(k)], &[], "BookNotEmpty");
                rep.harness_only.owed_nothing_resting += 1;
            } else {
                let vault = self.token_amount(ch, &self.vault);
                self.close_position(ch, &mut rep.stats, c, &format!("{field}.owed_nothing"), k);
                c.eq(&format!("{field}.owed_nothing.vault"), vault.unwrap_or(u64::MAX), self.token_amount(ch, &self.vault).unwrap_or(u64::MAX));
                rep.harness_only.owed_nothing_closed += 1;
                closed_unclaimed.insert(k.clone());
            }
        }

        // 5. The first claim, before the crank: what each key holds free now.
        let pay_kind = if ending == "VOID" { "2" } else { "1" };
        let mut claimed: BTreeMap<String, u64> = BTreeMap::new();
        for k in &self.keys {
            let Some(&[yes, no, paid_value, _rake, credit]) = rows.get(k) else {
                c.fail(&format!("{tag}.claim_before_crank[{k}]"), "a position before the close", "none in the file", "file");
                continue;
            };
            let want = r10(yes, no, paid_value, credit);
            if closed_unclaimed.contains(k) {
                // Closed at 4, owed nothing: no claim can reach it now.
                let field = format!("{tag}.claim_before_crank[{k}].closed");
                self.refused(ch, &mut rep.stats, c, &field, "claim_thesis(closed)", vec![self.ix_claim(k)], &[], "AccountNotInitialized");
                rep.harness_only.owed_nothing_claims_refused += 1;
                claimed.insert(k.clone(), 0);
                continue;
            }
            let had = ch.has_pos.contains(k);
            let got = self.claim(ch, rep, c, &format!("{tag}.claim_before_crank[{k}]"), k, pay_kind, want);
            if had {
                rep.harness_only.claims_before_crank += 1;
                rep.harness_only.paid_before_crank += got as u128;
            }
            claimed.insert(k.clone(), got);
        }

        // 6. Orders still rest: the book, their owners' positions and the
        // market stay open; every other position, claimed, closes now.
        {
            let stats = &mut rep.stats;
            self.refused(ch, stats, c, &format!("{tag}.close_book.while_resting"), "close_thesis_book(refused)", vec![self.ix_close_book()], &[], "BookNotEmpty");
            for k in &resting {
                self.refused(ch, stats, c, &format!("{tag}.close_position[{k}].while_resting"), "close_thesis_position(refused)", vec![self.ix_close_position(k)], &[], "BookNotEmpty");
            }
            self.refused(ch, stats, c, &format!("{tag}.close_market.while_resting"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "BookOpen");
            let idle: Vec<String> = self.keys.iter().filter(|k| ch.has_pos.contains(*k) && !back.contains_key(*k)).cloned().collect();
            for k in &idle {
                self.close_position(ch, stats, c, &format!("{tag}.close_position[{k}].before_crank"), k);
            }
        }

        // 7. The crank, close_orders(2) at a time, in the file's close order.
        for (b, batch) in ended.chunks(CRANK_PAIR).enumerate() {
            let owners: Vec<String> = batch.iter().map(|e| s(&e["key"])).collect();
            let field = format!("{tag}.crank[{b}]");
            rep.harness_only.crank_calls += 1;
            let ixs = vec![self.cu_ix(), self.ix_close_orders(&owners, CRANK_PAIR)];
            let Some(sn) = self.accepted(ch, &mut rep.stats, c, &field, "close_orders(2)", ixs, &[]) else {
                return kind;
            };
            let mut want: Vec<Ev> = Vec::new();
            for (j, e) in batch.iter().enumerate() {
                want.push(self.ended_event(c, format!("{field}.ended[{j}]"), e));
            }
            self.cmp_events(c, &self.sent_events(&[&sn]), &want);
            c.eq(&format!("{field}.transfers"), 0, self.transfers(&sn).len());
        }
        {
            let field = format!("{tag}.crank.after_the_last");
            rep.harness_only.crank_calls += 1;
            if let Some(sn) = self.accepted(ch, &mut rep.stats, c, &field, "close_orders(2)", vec![self.ix_close_orders(&[], CRANK_PAIR)], &[]) {
                self.cmp_events(c, &self.sent_events(&[&sn]), &[]);
            }
            let left = self.read_book(ch).map(|b| b.by_id.len().to_string()).unwrap_or("no book".into());
            c.eq(&format!("{tag}.crank.book_left"), "0", left);
        }

        // 8. The second claim pays what the crank gave back; a third pays nothing.
        for k in &resting {
            let (yes, no, credit) = back[k];
            let want = r10(yes, no, 0, credit);
            let got = self.claim(ch, rep, c, &format!("{tag}.claim_after_crank[{k}]"), k, pay_kind, want);
            rep.harness_only.claims_after_crank += 1;
            rep.harness_only.paid_after_crank += got as u128;
            let x = claimed.entry(k.clone()).or_default();
            *x = x.saturating_add(got);
            self.claim(ch, rep, c, &format!("{tag}.claim_again[{k}]"), k, pay_kind, 0);
        }
        for k in &self.keys {
            c.eq(&format!("{tag}.claims_are_the_payout[{k}]"), payouts.get(k).copied().unwrap_or(u64::MAX), claimed.get(k).copied().unwrap_or(0));
        }

        // 9. The closes, then the legs, then the market sweeps only the stray.
        let stats = &mut rep.stats;
        self.refused(ch, stats, c, &format!("{tag}.close_market.before_book"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "BookOpen");
        self.close_book(ch, stats, c, &format!("{tag}.close_book"));
        self.refused(ch, stats, c, &format!("{tag}.close_market.before_positions"), "close_thesis_market(refused)", vec![self.ix_close_market()], &[], "PositionsOpen");
        for k in &resting {
            self.close_position(ch, stats, c, &format!("{tag}.close_position[{k}].after_crank"), k);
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
        let legs = self.pay_legs(ch, stats, c, &tag, se);
        c.eq(&format!("{tag}.vault_before_close"), STRAY, self.token_amount(ch, &self.vault).unwrap_or(u64::MAX));
        c.eq(&format!("{tag}.paid_total"), total as u128, claimed.values().map(|x| *x as u128).sum::<u128>() + legs as u128);
        self.close_market_sweeping(ch, stats, c, &tag, STRAY);
        kind
    }
}
