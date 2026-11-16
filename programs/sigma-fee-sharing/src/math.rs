//! The share-list rules and the distribution ledger, pure so the host tests
//! pin them. Checked everywhere, u128 in the middle, never saturating: a split
//! that cannot be computed exactly must fail, not pay a rounded figure.

use anchor_lang::prelude::Pubkey;

use crate::constants::{BPS, MAX_SHAREHOLDERS};
use crate::errors::FeeSharingError;
use crate::state::Shareholder;

/// The whole list rule, run before any lamport moves so a bad list costs the
/// caller nothing: 1..=MAX_SHAREHOLDERS entries, no zero share, no address
/// twice, none of `forbidden` (the config, its two fee vaults, the programs on
/// the wire), and a sum of exactly `BPS`. The sum is taken in u32, so no list
/// of u16 shares can wrap into a passing total.
pub fn validate_shares(
    list: &[Shareholder],
    forbidden: &[Pubkey],
) -> core::result::Result<(), FeeSharingError> {
    if list.is_empty() || list.len() > MAX_SHAREHOLDERS {
        return Err(FeeSharingError::BadShareholderCount);
    }
    let mut sum: u32 = 0;
    for (i, s) in list.iter().enumerate() {
        if s.share_bps == 0 {
            return Err(FeeSharingError::ZeroShare);
        }
        if forbidden.contains(&s.address) {
            return Err(FeeSharingError::ForbiddenShareholder);
        }
        if list[..i].iter().any(|p| p.address == s.address) {
            return Err(FeeSharingError::DuplicateShareholder);
        }
        sum += s.share_bps as u32;
    }
    if sum != BPS as u32 {
        return Err(FeeSharingError::SharesNotWhole);
    }
    Ok(())
}

/// What a round may split: the config's lamports less its own rent-exempt
/// floor and less everything already earmarked. `None` if the account holds
/// less than floor + earmarks — unreachable while this program is the only
/// debitor, and a refusal rather than a short payment if it ever is not.
pub fn distributable(lamports: u64, rent_floor: u64, owed: &[u64]) -> Option<u64> {
    let mut left = lamports.checked_sub(rent_floor)?;
    for o in owed {
        left = left.checked_sub(*o)?;
    }
    Some(left)
}

/// `distributable × share_bps / 10_000`, floored.
pub fn share_of(distributable: u64, share_bps: u16) -> Option<u64> {
    let v = (distributable as u128)
        .checked_mul(share_bps as u128)?
        .checked_div(BPS as u128)?;
    u64::try_from(v).ok()
}

/// Each shareholder's due this round — their earmark plus their floored share
/// of `distributable` — and the rounding dust nobody is due. The dust is never
/// earmarked: it stays in the config and is part of the next round's
/// distributable. `None` when the two vectors disagree in length or a sum
/// leaves u64.
pub fn dues(
    distributable: u64,
    shareholders: &[Shareholder],
    owed: &[u64],
) -> Option<(Vec<u64>, u64)> {
    if shareholders.len() != owed.len() {
        return None;
    }
    let mut out = Vec::with_capacity(shareholders.len());
    let mut split: u64 = 0;
    for (s, o) in shareholders.iter().zip(owed) {
        let share = share_of(distributable, s.share_bps)?;
        split = split.checked_add(share)?;
        out.push(o.checked_add(share)?);
    }
    Some((out, distributable.checked_sub(split)?))
}

/// Can `due` be credited to this account without the transaction aborting?
/// A direct credit that leaves a System account between zero and its
/// rent-exempt minimum fails the WHOLE transaction, and a program-owned or
/// executable account is not a wallet the shareholder can spend from. Every
/// input is a fact about the recipient that the caller of the distribution
/// cannot choose — the writable flag, which the caller does choose, is a hard
/// error upstream and never reaches here.
pub fn is_payable(system_owned: bool, executable: bool, lamports: u64, due: u64, rent_min: u64) -> bool {
    system_owned
        && !executable
        && lamports.checked_add(due).map_or(false, |after| after >= rent_min)
}

/// One shareholder's ledger step: `(paid now, earmarked after)`. Payable →
/// the whole due leaves and the earmark clears. Not payable → nothing leaves
/// and the whole due is earmarked. Never a partial payment, and never a
/// lamport of one shareholder's due into anyone else's.
pub fn ledger_step(due: u64, payable: bool) -> (u64, u64) {
    if payable {
        (due, 0)
    } else {
        (0, due)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Rent::minimum_balance(0) on every cluster today.
    const RENT_MIN: u64 = 890_880;

    fn key(n: u8) -> Pubkey {
        Pubkey::new_from_array([n; 32])
    }

    fn list(shares: &[u16]) -> Vec<Shareholder> {
        shares
            .iter()
            .enumerate()
            .map(|(i, s)| Shareholder { address: key(i as u8 + 1), share_bps: *s })
            .collect()
    }

    /// One round as the instruction runs it: `payable[i]` stands in for the
    /// recipient's account facts. Returns (paid, owed after, dust).
    fn round(distributable: u64, l: &[Shareholder], owed: &[u64], payable: &[bool]) -> (Vec<u64>, Vec<u64>, u64) {
        let (d, dust) = dues(distributable, l, owed).unwrap();
        let (mut paid, mut after) = (vec![], vec![]);
        for (due, p) in d.iter().zip(payable) {
            let (pay, o) = ledger_step(*due, *p);
            paid.push(pay);
            after.push(o);
        }
        (paid, after, dust)
    }

    #[test]
    fn a_list_holds_one_to_ten_shareholders() {
        assert!(matches!(validate_shares(&[], &[]), Err(FeeSharingError::BadShareholderCount)));
        assert!(validate_shares(&list(&[10_000]), &[]).is_ok());
        assert!(validate_shares(&list(&[1_000; 10]), &[]).is_ok());
        // Eleven that would otherwise pass: the count is what refuses it.
        let mut eleven = list(&[1_000; 9]);
        eleven.extend(list(&[500, 500]).into_iter().enumerate().map(|(i, mut s)| {
            s.address = key(100 + i as u8);
            s
        }));
        assert_eq!(eleven.len(), 11);
        assert!(matches!(validate_shares(&eleven, &[]), Err(FeeSharingError::BadShareholderCount)));
    }

    #[test]
    fn a_zero_share_is_refused() {
        assert!(matches!(validate_shares(&list(&[10_000, 0]), &[]), Err(FeeSharingError::ZeroShare)));
        assert!(matches!(validate_shares(&list(&[0]), &[]), Err(FeeSharingError::ZeroShare)));
    }

    #[test]
    fn the_shares_sum_to_exactly_ten_thousand() {
        assert!(matches!(validate_shares(&list(&[9_999]), &[]), Err(FeeSharingError::SharesNotWhole)));
        assert!(matches!(validate_shares(&list(&[5_000, 5_001]), &[]), Err(FeeSharingError::SharesNotWhole)));
        assert!(validate_shares(&list(&[1, 9_999]), &[]).is_ok());
        assert!(validate_shares(&list(&[3_333, 3_333, 3_334]), &[]).is_ok());
        // 65_535 + 10_001 = 75_536 = 65_536 + 10_000: a u16 sum would wrap to
        // exactly 10_000 and pass. The u32 sum does not.
        assert!(matches!(validate_shares(&list(&[u16::MAX, 10_001]), &[]), Err(FeeSharingError::SharesNotWhole)));
        // Ten maximal shares cannot overflow the u32 either.
        assert!(matches!(validate_shares(&list(&[u16::MAX; 10]), &[]), Err(FeeSharingError::SharesNotWhole)));
    }

    #[test]
    fn an_address_appears_once() {
        let mut l = list(&[5_000, 2_500, 2_500]);
        l[2].address = l[0].address;
        assert!(matches!(validate_shares(&l, &[]), Err(FeeSharingError::DuplicateShareholder)));
    }

    #[test]
    fn the_config_its_vaults_and_programs_cannot_hold_a_share() {
        let l = list(&[6_000, 4_000]);
        for forbidden in [l[0].address, l[1].address] {
            assert!(matches!(
                validate_shares(&l, &[key(200), forbidden, key(201)]),
                Err(FeeSharingError::ForbiddenShareholder)
            ));
        }
        assert!(validate_shares(&l, &[key(200), key(201)]).is_ok());
    }

    #[test]
    fn distributable_excludes_the_rent_floor_and_every_earmark() {
        assert_eq!(distributable(10_000_000, 8_000_000, &[500_000, 0, 250_000]), Some(1_250_000));
        assert_eq!(distributable(8_000_000, 8_000_000, &[]), Some(0));
        // Below the floor, or below floor + earmarks: refused, never a short split.
        assert_eq!(distributable(7_999_999, 8_000_000, &[]), None);
        assert_eq!(distributable(8_000_010, 8_000_000, &[11]), None);
    }

    #[test]
    fn shares_floor_and_the_dust_is_nobodys() {
        // 100 lamports three ways: 33 + 33 + 33 and one lamport of dust
        // (3_334 bps of 100 is 33.34, floored).
        let l = list(&[3_333, 3_333, 3_334]);
        let (d, dust) = dues(100, &l, &[0, 0, 0]).unwrap();
        assert_eq!((d, dust), (vec![33, 33, 33], 1));
        // Exact when it divides.
        let (d, dust) = dues(1_000_000, &list(&[2_000, 3_000, 5_000]), &[0, 0, 0]).unwrap();
        assert_eq!((d, dust), (vec![200_000, 300_000, 500_000], 0));
        // Too little to split at all: everything is dust, nothing is due.
        let (d, dust) = dues(1, &list(&[5_000, 5_000]), &[0, 0]).unwrap();
        assert_eq!((d, dust), (vec![0, 0], 1));
        // The whole u64 range goes through the u128 middle.
        assert_eq!(share_of(u64::MAX, 10_000), Some(u64::MAX));
        assert_eq!(share_of(u64::MAX, 1), Some(u64::MAX / 10_000));
        // Mismatched vectors are a refusal, not a truncated zip.
        assert_eq!(dues(100, &l, &[0, 0]), None);
    }

    #[test]
    fn paid_plus_owed_plus_dust_is_the_distributable_plus_the_old_earmarks() {
        let l = list(&[1, 2_499, 2_500, 5_000]);
        for distributable in [0u64, 1, 9_999, 10_000, 890_879, 1_234_567_891, u64::MAX / 2] {
            for payable in [[true; 4], [false; 4], [true, false, true, false], [false, true, true, true]] {
                let before = [7u64, 0, 1_000_000, 3];
                let (paid, after, dust) = round(distributable, &l, &before, &payable);
                let total = paid.iter().chain(after.iter()).map(|v| *v as u128).sum::<u128>() + dust as u128;
                assert_eq!(total, distributable as u128 + before.iter().sum::<u64>() as u128);
                // Dust is strictly less than one lamport per shareholder.
                assert!(dust < l.len() as u64);
                // Nobody is both paid and earmarked in one round.
                assert!(paid.iter().zip(&after).all(|(p, o)| *p == 0 || *o == 0));
            }
        }
    }

    #[test]
    fn an_unpayable_shareholder_is_deferred_and_shrinks_nobody() {
        let l = list(&[100, 9_900]);
        // Everyone payable: the reference cuts.
        let (reference, _, _) = round(50_000_000, &l, &[0, 0], &[true, true]);
        assert_eq!(reference, vec![500_000, 49_500_000]);
        // Shareholder 0 is an empty wallet whose 0.0005 SOL cut is under the
        // rent minimum. The other is paid the same lamports as before.
        let (paid, owed, dust) = round(50_000_000, &l, &[0, 0], &[false, true]);
        assert_eq!((paid, owed.clone(), dust), (vec![0, 49_500_000], vec![500_000, 0], 0));
        // Next round the earmark is outside the split: the config still holds
        // it, and `distributable` is computed net of it.
        let held = RENT_MIN * 9 + owed[0] + 30_000_000;
        let d2 = distributable(held, RENT_MIN * 9, &owed).unwrap();
        assert_eq!(d2, 30_000_000);
        // Still unpayable: the earmark grows by exactly their own share.
        let (paid, owed2, _) = round(d2, &l, &owed, &[false, true]);
        assert_eq!((paid, owed2.clone()), (vec![0, 29_700_000], vec![800_000, 0]));
        // Now payable (0 + 800_000 + this round's share clears the minimum):
        // they receive every lamport deferred plus the new share, and the
        // earmark clears.
        let (paid, owed3, _) = round(20_000_000, &l, &owed2, &[true, true]);
        assert_eq!((paid, owed3), (vec![1_000_000, 19_800_000], vec![0, 0]));
        // An earmark is settled even in a round with nothing new to split.
        let (paid, owed4, dust) = round(0, &l, &owed2, &[true, true]);
        assert_eq!((paid, owed4, dust), (vec![800_000, 0], vec![0, 0], 0));
    }

    #[test]
    fn payable_is_a_funded_or_fundable_system_wallet() {
        // Empty wallet: payable exactly when the due alone reaches the minimum.
        assert!(!is_payable(true, false, 0, RENT_MIN - 1, RENT_MIN));
        assert!(is_payable(true, false, 0, RENT_MIN, RENT_MIN));
        // A funded wallet takes any amount.
        assert!(is_payable(true, false, RENT_MIN, 1, RENT_MIN));
        // Dust plus dust that together clear the minimum.
        assert!(is_payable(true, false, 400_000, 490_880, RENT_MIN));
        assert!(!is_payable(true, false, 400_000, 490_879, RENT_MIN));
        // Program-owned or executable: never, whatever it holds.
        assert!(!is_payable(false, false, 10 * RENT_MIN, RENT_MIN, RENT_MIN));
        assert!(!is_payable(true, true, 10 * RENT_MIN, RENT_MIN, RENT_MIN));
        // A credit that would leave u64 is not attempted.
        assert!(!is_payable(true, false, u64::MAX, 1, RENT_MIN));
    }
}
