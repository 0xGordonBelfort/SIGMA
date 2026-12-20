//! The holders-share arithmetic (the hour and the accumulator), pure so the
//! host tests can pin it. `now` is an argument everywhere because the
//! integration suite has no clock control: the hour window is proven here on
//! the boundaries and the handlers only feed it. The paper-hands rule's
//! arithmetic is its own module, `paperhands.rs`.
//!
//! Every function in THIS module that the HOOK reaches is saturating, never
//! erroring: the holder tracking must not refuse a transfer (spec §3), and an
//! arithmetic edge that cannot be reached with a 1e15 supply and a
//! 5e17-lamport SOL supply is still not a reason to brick someone's send. The
//! handlers a wallet signs (`enroll`, `claim`, `sync`) use the same functions.
//! (The hook's paper-hands half DOES refuse, by design — `PaperHandsTaxDue` —
//! and that is the one error `execute` can return past `NotTransferring`.)

use crate::constants::{ACC_PRECISION, MAX_HOUR_UTC, NO_HOUR_UTC, SECONDS_PER_DAY, SECONDS_PER_HOUR};
use crate::state::{GoldConfig, HolderState};
use anchor_lang::prelude::Pubkey;

/// `[hour:00:00, hour+1:00:00)` UTC, by wall clock. `rem_euclid` keeps a
/// pre-1970 clock (never on a validator, but the type allows it) in range.
/// `NO_HOUR_UTC` (255) — and any other value above 23 — never fires.
pub fn is_gold_hour(now: i64, hour_utc: u8) -> bool {
    if hour_utc > MAX_HOUR_UTC {
        return false;
    }
    let secs_today = now.rem_euclid(SECONDS_PER_DAY);
    (secs_today / SECONDS_PER_HOUR) as u8 == hour_utc
}

/// What `initialize` accepts: a real hour, or `NO_HOUR_UTC` for a launch whose
/// split gives holders nothing (pivot O4). `set_gold_hour` is stricter (a
/// real hour only) and does not use this.
pub fn is_valid_initial_hour(hour_utc: u8) -> bool {
    hour_utc <= MAX_HOUR_UTC || hour_utc == NO_HOUR_UTC
}

/// Whether the launchpad's ["creator_handoff", mint] address — already pinned
/// by seeds in `SetGoldHour` — holds a handover record: OWNED BY THE
/// LAUNCHPAD and carrying data. Both halves matter. Anyone can send lamports
/// to that address before a handover; that leaves it system-owned and
/// dataless, and must not freeze a creator's hour. Only the launchpad can make
/// an account at its own PDA launchpad-owned, and the only instruction that
/// does is `hand_over_creator_fees` (`init`; nothing closes the record), so
/// once this is true for a mint it is true for good.
pub fn is_handed_over(handoff_owner: &Pubkey, launchpad: &Pubkey, handoff_data_is_empty: bool) -> bool {
    handoff_owner == launchpad && !handoff_data_is_empty
}

/// The vault's spendable lamports: everything above the rent floor that
/// keeps the dataless system PDA alive.
pub fn available(vault_lamports: u64, rent_floor: u64) -> u64 {
    vault_lamports.saturating_sub(rent_floor)
}

/// Fold `available − accounted` into the index. With nobody eligible the
/// delta WAITS (stays unaccounted) for the first enrollee — never lost, never
/// credited to no one. Returns what was folded.
pub fn sync(c: &mut GoldConfig, available: u64) -> u64 {
    let delta = available.saturating_sub(c.accounted);
    if delta == 0 || c.eligible_supply == 0 {
        return 0;
    }
    // delta ≤ u64::MAX, so delta × 2^64 < 2^128: the product cannot overflow.
    let grow = (delta as u128) * ACC_PRECISION / (c.eligible_supply as u128);
    c.acc_per_share = c.acc_per_share.saturating_add(grow);
    c.accounted = c.accounted.saturating_add(delta);
    c.total_reflected = c.total_reflected.saturating_add(delta);
    delta
}

/// Fold `tracked × (acc − acc_paid)` into pending and stamp the index.
///
/// The product is bounded: a holder's `tracked_balance` is part of
/// `eligible_supply` for every delta it accrues on (checkpoint runs before
/// every balance change), so `tracked × Σ(delta_i × 2^64 / eligible_i)` ≤
/// `Σ delta_i × 2^64` ≤ u64::MAX × 2^64 < 2^128. Saturating anyway — see
/// the module header.
pub fn checkpoint(c: &GoldConfig, h: &mut HolderState) {
    let acc = c.acc_per_share;
    if acc == h.acc_paid {
        return;
    }
    if h.tracked_balance > 0 {
        let earned = (h.tracked_balance as u128)
            .saturating_mul(acc.saturating_sub(h.acc_paid))
            / ACC_PRECISION;
        h.pending = h.pending.saturating_add(u64::try_from(earned).unwrap_or(u64::MAX));
    }
    h.acc_paid = acc;
}

/// A hooked transfer of `amount` between two owners. Either side may be
/// untracked (None). The source side releases only what it actually tracked:
/// a wallet that enrolled with tokens in its ATA and later moves tokens out
/// of a SECOND account it also owns is clamped, so `eligible_supply` stays
/// exactly Σ tracked and never underflows.
pub fn apply_transfer(
    c: &mut GoldConfig,
    src: Option<&mut HolderState>,
    dst: Option<&mut HolderState>,
    amount: u64,
) {
    if let Some(h) = src {
        checkpoint(c, h);
        let dec = amount.min(h.tracked_balance);
        h.tracked_balance -= dec;
        c.eligible_supply = c.eligible_supply.saturating_sub(dec);
    }
    if let Some(h) = dst {
        checkpoint(c, h);
        h.tracked_balance = h.tracked_balance.saturating_add(amount);
        c.eligible_supply = c.eligible_supply.saturating_add(amount);
    }
}

/// Which sides of a hooked transfer move TRACKED balance (audit #6).
///
/// Holder rows are keyed by OWNER, but a Token-2022 account that is not the
/// owner's canonical ATA can be re-owned with `SetAuthority(AccountOwner)`
/// without the hook ever running. Counting such accounts let a wallet move
/// tokens into a side account (a self-move, tracked unchanged), hand the
/// account to a second wallet, and have the hook credit the second wallet
/// when it moved them on — the same tokens tracked twice, reflections
/// inflated. So a side is tracked only when its token account IS the owner's
/// canonical ATA (which Token-2022 creates `ImmutableOwner`): tracked balance
/// is always exactly the enrolled wallet's ATA balance, the figure `enroll`
/// starts from.
///
///   ATA     → ATA     (different owners)  debit source, credit destination
///   ATA     → non-ATA                     debit source only (any owner)
///   non-ATA → ATA                         credit destination only (any owner)
///   non-ATA → non-ATA                     checkpoint only
///   ATA     → ATA     (same owner)        checkpoint only (cannot happen:
///                                         one ATA per owner and mint)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TrackedSides {
    pub debit_source: bool,
    pub credit_destination: bool,
}

pub fn tracked_sides(src_is_ata: bool, dst_is_ata: bool, same_owner: bool) -> TrackedSides {
    if same_owner && src_is_ata && dst_is_ata {
        return TrackedSides { debit_source: false, credit_destination: false };
    }
    TrackedSides { debit_source: src_is_ata, credit_destination: dst_is_ata }
}

/// The hook's holder half for two DIFFERENT owners (two distinct rows).
/// A side that is not tracked is still checkpointed, so the index stamp
/// moves exactly as it would have.
pub fn apply_hooked_transfer(
    c: &mut GoldConfig,
    sides: TrackedSides,
    src: Option<&mut HolderState>,
    dst: Option<&mut HolderState>,
    amount: u64,
) {
    let src = match src {
        Some(h) if !sides.debit_source => {
            checkpoint(c, h);
            None
        }
        other => other,
    };
    let dst = match dst {
        Some(h) if !sides.credit_destination => {
            checkpoint(c, h);
            None
        }
        other => other,
    };
    apply_transfer(c, src, dst, amount);
}

/// The hook's holder half when source and destination share an owner (one
/// row): ATA → side account releases, side account → ATA tracks, anything
/// else only checkpoints.
pub fn apply_own_move(c: &mut GoldConfig, sides: TrackedSides, h: &mut HolderState, amount: u64) {
    match (sides.debit_source, sides.credit_destination) {
        (true, false) => apply_transfer(c, Some(h), None, amount),
        (false, true) => apply_transfer(c, None, Some(h), amount),
        _ => checkpoint(c, h),
    }
}

/// What a claim pays and how the books move: `pending` capped at what the
/// vault can spare (the floors in `sync` guarantee Σ pending ≤ available, so
/// the cap only ever binds on a vault someone drained by other means), and
/// `accounted` falls with the vault so the next `sync` sees no phantom income.
pub fn settle_claim(c: &mut GoldConfig, h: &mut HolderState, available: u64) -> u64 {
    checkpoint(c, h);
    let pay = h.pending.min(available);
    h.pending -= pay;
    c.accounted = c.accounted.saturating_sub(pay);
    pay
}

/* ── Unit tests: the product's numbers, not the formulas re-evaluated ──────
 *
 * Expected figures are lamports and seconds the spec promises (a 1,000-
 * lamport reflection over two equal holders is 500 each; 09:59:59 is in the
 * 9 o'clock hour and 10:00:00 is not), never `delta * tracked / eligible`
 * computed on both sides.
 *
 * THE ONE-LAMPORT FLOOR. `sync` floors the index and `checkpoint` floors the
 * share, so a holder's figure can land ONE lamport under the exact fraction
 * whenever 2^64 × delta is not a multiple of the eligible supply — the
 * MasterChef shape every accumulator has. The dust never leaves the vault and
 * never exceeds one lamport per holder per sync, which `within_dust` and the
 * conservation test below pin: Σ pending ≤ delta always, ≥ delta − holders.
 * The TS mirror (src/lib/gold/encode.ts claimableLamports) floors identically,
 * so what the UI quotes is what `claim` pays, to the lamport.
 */
#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::prelude::Pubkey;

    /// D4 (2026-11-16): the freeze is the launchpad's record, nothing less.
    #[test]
    fn handed_over_is_launchpad_owned_with_data_and_nothing_else() {
        let launchpad = crate::constants::LAUNCHPAD_PROGRAM_ID;
        let system = anchor_lang::system_program::ID;
        // The record `hand_over_creator_fees` writes.
        assert!(is_handed_over(&launchpad, &launchpad, false));
        // Never created: system-owned, no data.
        assert!(!is_handed_over(&system, &launchpad, true));
        // A lamport donation to the address: still system-owned, still dataless.
        assert!(!is_handed_over(&system, &launchpad, true));
        // Data under any other owner is not the launchpad's word.
        assert!(!is_handed_over(&system, &launchpad, false));
        assert!(!is_handed_over(&crate::ID, &launchpad, false));
        assert!(!is_handed_over(&Pubkey::new_unique(), &launchpad, false));
        // Launchpad-owned but empty is not a record either (fail open here is
        // right: a record always carries its 8-byte discriminator).
        assert!(!is_handed_over(&launchpad, &launchpad, true));
        // The seed is the launchpad's, byte for byte.
        assert_eq!(crate::constants::LAUNCHPAD_HANDOFF_SEED, b"creator_handoff");
    }

    const H: i64 = 3_600;
    /// 2023-11-14 22:13:20 UTC — a real-looking clock whose day starts at T0 - 80_000.
    const T0: i64 = 1_700_000_000;
    const DAY_START: i64 = T0 - (T0 % 86_400); // 00:00:00 UTC of that day

    fn config() -> GoldConfig {
        GoldConfig {
            mint: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            hour_utc: 9,
            quote_mint: Pubkey::default(),
            acc_per_share: 0,
            eligible_supply: 0,
            total_reflected: 0,
            accounted: 0,
            holders: 0,
            bump: 255,
            vault_bump: 254,
        }
    }

    fn enroll(c: &mut GoldConfig, balance: u64) -> HolderState {
        c.eligible_supply += balance;
        c.holders += 1;
        HolderState {
            wallet: Pubkey::new_unique(),
            tracked_balance: balance,
            acc_paid: c.acc_per_share,
            pending: 0,
            bump: 255,
        }
    }

    /// `got` is the exact product figure or one lamport of floor under it.
    #[track_caller]
    fn within_dust(got: u64, exact: u64, what: &str) {
        assert!(
            got == exact || got + 1 == exact,
            "{what}: got {got}, want {exact} (or {exact} − 1 of floor dust)"
        );
    }

    #[test]
    fn hour_window_is_half_open_on_the_wall_clock() {
        let nine = DAY_START + 9 * H;
        assert!(is_gold_hour(nine, 9), "09:00:00 is in");
        assert!(is_gold_hour(nine + 59 * 60 + 59, 9), "09:59:59 is in");
        assert!(!is_gold_hour(nine + H, 9), "10:00:00 is out");
        assert!(!is_gold_hour(nine - 1, 9), "08:59:59 is out");
        assert!(is_gold_hour(nine + H, 10), "and in the next hour's window");
    }

    #[test]
    fn hour_window_wraps_at_midnight() {
        let eleven_pm = DAY_START + 23 * H;
        assert!(is_gold_hour(eleven_pm, 23));
        assert!(is_gold_hour(eleven_pm + H - 1, 23), "23:59:59 is in");
        assert!(!is_gold_hour(eleven_pm + H, 23), "00:00:00 next day is out of 23");
        assert!(is_gold_hour(eleven_pm + H, 0), "and in hour 0");
        assert!(is_gold_hour(DAY_START, 0), "midnight exactly is hour 0");
        assert!(!is_gold_hour(DAY_START - 1, 0), "one second before midnight is hour 23");
        assert!(is_gold_hour(DAY_START - 1, 23));
    }

    #[test]
    fn hour_window_tolerates_a_bad_hour_and_a_negative_clock() {
        assert!(!is_gold_hour(T0, 24), "an out-of-range hour never fires");
        assert!(!is_gold_hour(T0, 255));
        // -1 is 23:59:59 on 1969-12-31 by rem_euclid, not a panic.
        assert!(is_gold_hour(-1, 23));
        assert!(is_gold_hour(i64::MIN, ((i64::MIN.rem_euclid(86_400)) / 3_600) as u8));
    }

    /// Pivot O4: a launch with `holders_bps == 0` records 255 and has no hour.
    /// Checked at every hour boundary of a day, not one sample, because the
    /// venues read `is_gold_hour` live on every trade.
    #[test]
    fn no_hour_255_never_fires_at_any_hour_of_the_day() {
        assert_eq!(NO_HOUR_UTC, 255);
        for h in 0..24i64 {
            let t = DAY_START + h * H;
            assert!(!is_gold_hour(t, NO_HOUR_UTC), "{h}:00:00 with no hour set");
            assert!(!is_gold_hour(t + H - 1, NO_HOUR_UTC), "{h}:59:59 with no hour set");
            assert!(is_gold_hour(t, h as u8), "…while the real hour {h} still fires");
        }
    }

    /// What `initialize(hour_utc)` admits: 0..=23 and exactly 255; `BadHour`
    /// for 24..=254.
    #[test]
    fn initialize_accepts_a_real_hour_or_255_only() {
        for h in 0..=23u8 {
            assert!(is_valid_initial_hour(h), "hour {h} is valid");
        }
        assert!(is_valid_initial_hour(255), "255 = no hour is valid at initialize");
        for h in 24..=254u8 {
            assert!(!is_valid_initial_hour(h), "hour {h} is BadHour");
        }
    }

    #[test]
    fn available_is_above_the_rent_floor_only() {
        assert_eq!(available(1_000_000, 890_880), 109_120);
        assert_eq!(available(890_880, 890_880), 0);
        assert_eq!(available(10, 890_880), 0, "below the floor is nothing, not negative");
    }

    #[test]
    fn income_with_nobody_eligible_waits_for_the_first_enrollee() {
        let mut c = config();
        assert_eq!(sync(&mut c, 1_000), 0, "nothing folded");
        assert_eq!(c.accounted, 0, "and nothing accounted: the lamports are still income");
        assert_eq!(c.total_reflected, 0);
        let mut a = enroll(&mut c, 1_000_000);
        assert_eq!(sync(&mut c, 1_000), 1_000, "the waiting 1,000 reaches the first holder");
        checkpoint(&c, &mut a);
        within_dust(a.pending, 1_000, "the sole holder's share of 1,000");
        assert_eq!(c.total_reflected, 1_000, "total_reflected counts the lamports folded, dust included");
    }

    #[test]
    fn two_equal_holders_split_a_reflection_in_half_to_the_lamport() {
        let mut c = config();
        let mut a = enroll(&mut c, 1_000_000);
        let mut b = enroll(&mut c, 1_000_000);
        assert_eq!(sync(&mut c, 1_000), 1_000);
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        within_dust(a.pending, 500, "a's half of 1,000");
        within_dust(b.pending, 500, "b's half of 1,000");
        assert_eq!(a.pending, b.pending, "equal balances, equal shares");
        // A second reflection of 999 on the same balances: 499 each.
        assert_eq!(sync(&mut c, 1_999), 999);
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        within_dust(a.pending, 999, "a after both reflections");
        within_dust(b.pending, 999, "b after both reflections");
        assert!(a.pending + b.pending <= c.accounted, "Σ pending never exceeds the vault");
    }

    #[test]
    fn a_power_of_two_supply_splits_exactly() {
        // 2^64 × delta IS a multiple of a power-of-two eligible supply, so the
        // floors are exact and the product figure is hit on the nose: the
        // dust is a divisibility fact, not a leak.
        let mut c = config();
        let mut a = enroll(&mut c, 1 << 20);
        let mut b = enroll(&mut c, 1 << 20);
        assert_eq!(sync(&mut c, 1_000), 1_000);
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, 500);
        assert_eq!(b.pending, 500);
    }

    #[test]
    fn floor_dust_is_bounded_by_one_lamport_per_holder_and_never_leaves_the_vault() {
        let mut c = config();
        let mut hs: Vec<HolderState> = (1..=7u64).map(|i| enroll(&mut c, i * 333_333)).collect();
        let mut folded = 0u64;
        for delta in [1u64, 999, 1_000_000, 123_456_789] {
            let target = c.accounted + delta;
            folded += sync(&mut c, target);
            for h in hs.iter_mut() {
                checkpoint(&c, h);
            }
            let total: u64 = hs.iter().map(|h| h.pending).sum();
            assert!(total <= folded, "Σ pending {total} > folded {folded}");
            assert!(total + 4 * hs.len() as u64 >= folded, "dust {} exceeds one lamport per holder per sync", folded - total);
        }
    }

    #[test]
    fn a_late_enrollee_earns_only_what_lands_after_it() {
        let mut c = config();
        let mut a = enroll(&mut c, 3 << 20);
        sync(&mut c, 3_000);
        let mut b = enroll(&mut c, 1 << 20); // acc_paid = current index
        sync(&mut c, 7_000); // +4,000 over 4 × 2^20 units
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, 3_000 + 3_000, "a: all of the first 3,000, three quarters of the next 4,000");
        assert_eq!(b.pending, 1_000, "b: a quarter of the 4,000 that landed after it enrolled");
    }

    #[test]
    fn a_transfer_between_enrolled_wallets_moves_tracked_balance_and_future_share() {
        let mut c = config();
        let mut a = enroll(&mut c, 1 << 20);
        let mut b = enroll(&mut c, 1 << 20);
        sync(&mut c, 1_000);
        apply_transfer(&mut c, Some(&mut a), Some(&mut b), 1 << 19);
        assert_eq!(a.tracked_balance, 1 << 19);
        assert_eq!(b.tracked_balance, 3 << 19);
        assert_eq!(c.eligible_supply, 2 << 20, "the transfer moves supply, it does not create or destroy it");
        assert_eq!(a.pending, 500, "the first 1,000 was checkpointed at the OLD balances");
        assert_eq!(b.pending, 500);
        sync(&mut c, 2_000); // +1,000 at the new balances
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, 500 + 250);
        assert_eq!(b.pending, 500 + 750);
    }

    #[test]
    fn an_unenrolled_recipient_earns_nothing_and_the_sender_share_shrinks() {
        let mut c = config();
        let mut a = enroll(&mut c, 1 << 20);
        let mut b = enroll(&mut c, 1 << 20);
        apply_transfer(&mut c, Some(&mut a), None, 1 << 19);
        assert_eq!(a.tracked_balance, 1 << 19);
        assert_eq!(c.eligible_supply, 3 << 19, "the untracked recipient leaves the eligible supply");
        sync(&mut c, 1_500);
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, 500, "a third of the supply, a third of the income");
        assert_eq!(b.pending, 1_000, "b's share grew because a's shrank");
    }

    #[test]
    fn an_unenrolled_sender_to_an_enrolled_recipient_grows_eligible_supply() {
        let mut c = config();
        let mut b = enroll(&mut c, 0);
        apply_transfer(&mut c, None, Some(&mut b), 250_000);
        assert_eq!(b.tracked_balance, 250_000);
        assert_eq!(c.eligible_supply, 250_000);
    }

    #[test]
    fn the_source_releases_only_what_it_tracked() {
        // Enrolled with 100 in the ATA, moving 300 out of a second account it
        // also owns: tracked clips to 0 and eligible drops by 100, not 300.
        let mut c = config();
        let mut a = enroll(&mut c, 100);
        let mut b = enroll(&mut c, 900);
        apply_transfer(&mut c, Some(&mut a), None, 300);
        assert_eq!(a.tracked_balance, 0);
        assert_eq!(c.eligible_supply, 900, "exactly b's balance remains");
        let _ = &mut b;
    }

    #[test]
    fn a_claim_pays_pending_and_the_books_fall_with_the_vault() {
        let mut c = config();
        let mut a = enroll(&mut c, 1 << 20);
        let mut b = enroll(&mut c, 1 << 20);
        sync(&mut c, 1_000);
        let paid = settle_claim(&mut c, &mut a, 1_000);
        assert_eq!(paid, 500);
        assert_eq!(a.pending, 0);
        assert_eq!(c.accounted, 500, "the vault is about to hold 500 and all of it is b's");
        // The vault now holds 500; a re-sync sees no phantom income.
        assert_eq!(sync(&mut c, 500), 0);
        checkpoint(&c, &mut b);
        assert_eq!(b.pending, 500, "b's half is intact");
        assert_eq!(settle_claim(&mut c, &mut a, 500), 0, "nothing more for a");
    }

    #[test]
    fn a_claim_is_capped_at_what_the_vault_can_spare() {
        let mut c = config();
        let mut a = enroll(&mut c, 1);
        sync(&mut c, 1_000);
        // A vault drained by other means: pay what is there, keep the rest pending.
        assert_eq!(settle_claim(&mut c, &mut a, 400), 400);
        assert_eq!(a.pending, 600);
        assert_eq!(c.accounted, 600);
    }

    #[test]
    fn checkpoint_on_the_real_supply_scale() {
        // 1e15 base units (the whole launch supply) enrolled by one wallet:
        // one lamport of income is pure floor dust (2^64 / 1e15 is not whole),
        // 85 SOL of creator legs (~0.425 SOL) comes back within one lamport.
        let mut c = config();
        let mut a = enroll(&mut c, 1_000_000_000_000_000);
        sync(&mut c, 1);
        checkpoint(&c, &mut a);
        within_dust(a.pending, 1, "one lamport over the whole supply");
        sync(&mut c, 1 + 425_000_000);
        checkpoint(&c, &mut a);
        // Two syncs, so up to two lamports of floor dust: the first lamport
        // was dust on its own, the 0.425 SOL comes back whole or one short.
        assert!(
            (425_000_000 - 1..=425_000_001).contains(&a.pending),
            "0.425 SOL over the whole supply, within two syncs' dust: {}",
            a.pending
        );
        assert!(a.pending <= c.accounted);
    }

    #[test]
    fn checkpoint_without_balance_moves_the_index_only() {
        let mut c = config();
        let mut a = enroll(&mut c, 0);
        let mut b = enroll(&mut c, 10);
        sync(&mut c, 100);
        checkpoint(&c, &mut a);
        assert_eq!(a.pending, 0);
        assert_eq!(a.acc_paid, c.acc_per_share, "stamped, so a later balance earns from here");
        checkpoint(&c, &mut b);
        within_dust(b.pending, 100, "the sole balance-holder's 100");
    }

    /* ── Audit #6: tracked balance follows the canonical ATA only ── */

    /// A tiny ledger of Token-2022 accounts: (owner, is_canonical_ata, amount).
    /// `hook` runs the same branch `execute` runs for a transfer between two
    /// of them; `set_authority` re-owns a NON-ATA account with no hook (what
    /// Token-2022 allows on an account without ImmutableOwner).
    struct Acct {
        owner: usize,
        ata: bool,
        amount: u64,
    }

    fn hook(
        c: &mut GoldConfig,
        rows: &mut [HolderState],
        accts: &mut [Acct],
        from: usize,
        to: usize,
        amount: u64,
    ) {
        accts[from].amount -= amount;
        accts[to].amount += amount;
        let (so, dso) = (accts[from].owner, accts[to].owner);
        let sides = tracked_sides(accts[from].ata, accts[to].ata, so == dso);
        if so == dso {
            apply_own_move(c, sides, &mut rows[so], amount);
        } else {
            let (a, b) = if so < dso {
                let (l, r) = rows.split_at_mut(dso);
                (&mut l[so], &mut r[0])
            } else {
                let (l, r) = rows.split_at_mut(so);
                (&mut r[0], &mut l[dso])
            };
            apply_hooked_transfer(c, sides, Some(a), Some(b), amount);
        }
    }

    #[track_caller]
    fn tracked_equals_ata(c: &GoldConfig, rows: &[HolderState], accts: &[Acct]) {
        let mut sum = 0;
        for (i, r) in rows.iter().enumerate() {
            let ata: u64 = accts.iter().filter(|a| a.owner == i && a.ata).map(|a| a.amount).sum();
            assert_eq!(r.tracked_balance, ata, "wallet {i}: tracked must equal its real ATA balance");
            sum += ata;
        }
        assert_eq!(c.eligible_supply, sum, "eligible supply is exactly the enrolled ATAs");
    }

    #[test]
    fn tracked_sides_table() {
        let t = |d, cr| TrackedSides { debit_source: d, credit_destination: cr };
        assert_eq!(tracked_sides(true, true, false), t(true, true), "ATA → ATA moves both");
        assert_eq!(tracked_sides(true, false, false), t(true, false), "ATA → side account debits");
        assert_eq!(tracked_sides(true, false, true), t(true, false), "own ATA → own side account debits");
        assert_eq!(tracked_sides(false, true, false), t(false, true), "side account → ATA credits");
        assert_eq!(tracked_sides(false, true, true), t(false, true), "own side account → own ATA credits");
        assert_eq!(tracked_sides(false, false, false), t(false, false));
        assert_eq!(tracked_sides(false, false, true), t(false, false));
        assert_eq!(tracked_sides(true, true, true), t(false, false), "same owner, both canonical: checkpoint");
    }

    #[test]
    fn set_authority_loop_cannot_inflate_tracked_balance() {
        // Wallet 0 holds 1,000 in its ATA; wallet 1 is enrolled at zero.
        let mut c = config();
        let mut rows = vec![enroll(&mut c, 1_000), enroll(&mut c, 0)];
        let mut accts = vec![
            Acct { owner: 0, ata: true, amount: 1_000 }, // 0: wallet 0's ATA
            Acct { owner: 1, ata: true, amount: 0 },     // 1: wallet 1's ATA
            Acct { owner: 0, ata: false, amount: 0 },    // 2: T, a side account
        ];
        tracked_equals_ata(&c, &rows, &accts);
        for round in 0..5 {
            // Whoever holds the tokens parks them in T, re-owns T to the
            // other wallet, and that wallet pulls them into its ATA.
            let (holder, other) = if round % 2 == 0 { (0, 1) } else { (1, 0) };
            accts[2].owner = holder;
            hook(&mut c, &mut rows, &mut accts, holder, 2, 1_000);
            tracked_equals_ata(&c, &rows, &accts);
            accts[2].owner = other; // SetAuthority(AccountOwner): no hook
            hook(&mut c, &mut rows, &mut accts, 2, other, 1_000);
            tracked_equals_ata(&c, &rows, &accts);
        }
        // Cross-owner via the side account: T owned by wallet 1, sent into
        // wallet 0's ATA — the destination is credited, nothing is doubled.
        accts[2].owner = 0;
        hook(&mut c, &mut rows, &mut accts, 1, 2, 400); // ATA(1) → T (wallet 0's): debit only
        tracked_equals_ata(&c, &rows, &accts);
        accts[2].owner = 1; // SetAuthority back to wallet 1
        hook(&mut c, &mut rows, &mut accts, 2, 0, 400); // T (wallet 1) → ATA(0)
        tracked_equals_ata(&c, &rows, &accts);
        assert_eq!(c.eligible_supply, 1_000, "never more than the real supply");
    }

    #[test]
    fn untracked_sides_are_still_checkpointed() {
        let mut c = config();
        let mut a = enroll(&mut c, 10);
        let mut b = enroll(&mut c, 0);
        sync(&mut c, 100);
        // Side account (a) → side account (b): nothing tracked, both stamped.
        apply_hooked_transfer(&mut c, tracked_sides(false, false, false), Some(&mut a), Some(&mut b), 5);
        within_dust(a.pending, 100, "a earned its income before the move");
        assert_eq!(a.tracked_balance, 10);
        assert_eq!(a.acc_paid, c.acc_per_share);
        assert_eq!(b.acc_paid, c.acc_per_share);
        assert_eq!(c.eligible_supply, 10);
    }

    #[test]
    fn saturation_never_panics_at_the_edges() {
        let mut c = config();
        c.acc_per_share = u128::MAX;
        let mut a = enroll(&mut c, u64::MAX);
        a.acc_paid = 0;
        checkpoint(&c, &mut a);
        assert_eq!(a.pending, u64::MAX, "saturated, not wrapped");
        c.eligible_supply = 1;
        c.accounted = 0;
        sync(&mut c, u64::MAX);
        assert_eq!(c.acc_per_share, u128::MAX);
    }
}

/* ── t35u: the creator's atomic first buy, as holder tracking sees it ──────
 *
 * In the one-transaction launch the first buy moves tokens curve vault →
 * creator's fresh ATA in the same transaction as the create. Its source owner
 * is the vault-authority PDA (never enrolled, never claimed → no Gold row, no
 * paper-hands row) and its destination owner the creator, who cannot be
 * enrolled yet (the mint did not exist before this transaction). The hook
 * therefore passes it with the books untouched, and the creator's later
 * `enroll` snapshots the ATA balance as their tracked balance — the fair
 * share starts there, exactly as for any buyer who enrols after buying.
 */
#[cfg(test)]
mod atomic_first_buy {
    use super::*;
    use anchor_lang::prelude::Pubkey;

    fn config() -> GoldConfig {
        GoldConfig {
            mint: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            hour_utc: 9,
            quote_mint: Pubkey::default(),
            acc_per_share: 0,
            eligible_supply: 0,
            total_reflected: 0,
            accounted: 0,
            holders: 0,
            bump: 255,
            vault_bump: 254,
        }
    }

    #[test]
    fn untracked_vault_to_not_yet_enrolled_creator_moves_no_books() {
        let mut c = config();
        apply_transfer(&mut c, None, None, 34_000_000_000_000);
        assert_eq!((c.acc_per_share, c.eligible_supply, c.accounted, c.holders), (0, 0, 0, 0));
    }

    #[test]
    fn the_creator_enrolled_after_the_buy_earns_only_income_after_enrolment() {
        let mut c = config();
        apply_transfer(&mut c, None, None, 34_000_000_000_000);
        // Income before anyone is eligible waits (sync with nobody eligible).
        sync(&mut c, 1_000_000);
        // `enroll` (lib.rs): tracked = ATA balance, eligible supply grows.
        c.eligible_supply += 34_000_000_000_000;
        c.holders += 1;
        let mut h = HolderState { wallet: Pubkey::new_unique(), tracked_balance: 34_000_000_000_000, acc_paid: c.acc_per_share, pending: 0, bump: 255 };
        checkpoint(&c, &mut h);
        assert_eq!(h.pending, 0, "nothing accrues for the time before enrolment");
        // A later buyer's trade fee lands: the creator, sole holder, earns it.
        sync(&mut c, 1_000_000 + 500_000);
        checkpoint(&c, &mut h);
        assert!(h.pending > 0);
    }
}
