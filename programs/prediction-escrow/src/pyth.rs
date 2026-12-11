//! Pyth (pull oracle) price read for PRICE_PYTH markets.
//!
//! We deserialize the Pyth receiver's `PriceUpdateV2` account DIRECTLY (borsh)
//! instead of depending on `pyth-solana-receiver-sdk` (its 0.3.x line pulls
//! solana-program 2.x). The layout below is pinned against the SDK definition
//! AND a real mainnet account by the `#[cfg(test)]` fixtures at the bottom of
//! this file.
//!
//! ── WHAT CHANGED (audit #4 / #35) ───────────────────────────────────────────
//! 1. Every read error used to be swallowed by `resolve` into a VOID. Every one
//!    of those errors is caller-controllable — the caller picks the account:
//!    wrong owner, wrong feed, a stale print, a Partial update. So anyone could
//!    force-void any Pyth market by passing garbage. Errors now PROPAGATE and
//!    the transaction reverts; a bad account proves nothing about the market.
//! 2. `VerificationLevel::Partial` was parsed and never rejected. Only `Full`
//!    is accepted now.
//! 3. The two-sided ±MAX_PRICE_AGE_SECS window let the caller CHOOSE among
//!    every print in a 180-second span — including prints up to 85 s BEFORE
//!    betting closed, which bettors could see. It is replaced by the unique
//!    "first update at/after resolves_at" pin (the Solana twin of Pyth's EVM
//!    `parsePriceFeedUpdatesUnique`):
//!        prev_publish_time < resolves_at <= publish_time
//!                                   <= resolves_at + MAX_PRICE_AGE_SECS
//!    Exactly one Pyth message per feed satisfies the first two inequalities,
//!    so the caller has no choice of print left.
//! 4. The discriminator was never checked, and `try_from_slice` demanded the
//!    whole buffer be consumed. A real `Full` account is 134 bytes but borsh
//!    writes `Full` in ONE byte, leaving a trailing zero — so the old reader
//!    could only ever parse PARTIAL updates and failed (→ voided) on every
//!    fully-verified real account. Pinned by `real_mainnet_account_parses`.

use anchor_lang::prelude::*;

use crate::constants::{BPS_DENOMINATOR, MAX_CONF_BPS, MAX_PRICE_AGE_SECS, USD_SCALE_EXPO};
use crate::errors::EscrowError;

/// Pyth receiver program (same id on devnet + mainnet). The price-update
/// account MUST be owned by this program or we refuse to read it.
pub const PYTH_RECEIVER_PROGRAM_ID: Pubkey =
    pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// Anchor account discriminator of `PriceUpdateV2`:
/// sha256("account:PriceUpdateV2")[..8]. Asserted in tests.
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// 32-byte Pyth feed id.
pub type FeedId = [u8; 32];

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub enum VerificationLevel {
    /// Only some of the guardian signatures were verified.
    Partial { num_signatures: u8 },
    /// All guardian signatures verified.
    Full,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct PriceFeedMessage {
    pub feed_id: FeedId,
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prev_publish_time: i64,
    pub ema_price: i64,
    pub ema_conf: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct PriceUpdateV2 {
    pub write_authority: Pubkey,
    pub verification_level: VerificationLevel,
    pub price_message: PriceFeedMessage,
    pub posted_slot: u64,
}

/// What the uniquely-pinned, fully-verified print says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PriceVerdict {
    /// Usable price, scaled to micro-USD (1e6).
    Price(i64),
    /// The ONE print that settles this market is itself unusable (non-positive
    /// price or confidence wider than MAX_CONF_BPS). Because the print is
    /// unique and Full-verified, no caller chose this — it is a property of the
    /// market's own settlement print, so it is a deterministic VOID (the locked
    /// "hard-void on low confidence" decision), not a revert.
    Unreliable,
}

/// Owner + discriminator + borsh layout. Any failure is the CALLER's account
/// being wrong → Err (the transaction reverts; nothing about the market moves).
pub fn parse_price_update(owner: &Pubkey, data: &[u8]) -> Result<PriceUpdateV2> {
    require_keys_eq!(*owner, PYTH_RECEIVER_PROGRAM_ID, EscrowError::NotPythPriceUpdate);
    require!(data.len() >= 8, EscrowError::NotPythPriceUpdate);
    require!(
        data[..8] == PRICE_UPDATE_V2_DISCRIMINATOR,
        EscrowError::NotPythPriceUpdate
    );
    // `deserialize`, NOT `try_from_slice`: the receiver allocates the account
    // at its Partial size (134 bytes) so a `Full` account carries one trailing
    // byte. Requiring full consumption rejected every Full account.
    let mut rest: &[u8] = &data[8..];
    PriceUpdateV2::deserialize(&mut rest).map_err(|_| error!(EscrowError::NotPythPriceUpdate))
}

/// Verification + feed + unique pin + (deterministic) reliability, given the
/// clock. Pure so it is unit-testable off-chain.
pub fn evaluate_price_update(
    update: &PriceUpdateV2,
    feed_id: &FeedId,
    resolves_at: i64,
    now: i64,
) -> Result<PriceVerdict> {
    // Full verification only.
    require!(
        update.verification_level == VerificationLevel::Full,
        EscrowError::PartialVerification
    );
    let msg = &update.price_message;

    // Right feed.
    require!(msg.feed_id == *feed_id, EscrowError::WrongPythFeed);

    // THE UNIQUE PIN: the first print at/after resolves_at, and not too late.
    let latest = resolves_at
        .checked_add(MAX_PRICE_AGE_SECS as i64)
        .ok_or(EscrowError::MathOverflow)?;
    require!(
        msg.prev_publish_time < resolves_at
            && resolves_at <= msg.publish_time
            && msg.publish_time <= latest,
        EscrowError::PriceNotPinned
    );
    // A print dated after the chain clock is not evidence yet — retry later.
    require!(msg.publish_time <= now, EscrowError::StalePrice);

    // Deterministic reliability of the (unique) settlement print.
    if msg.price <= 0 {
        return Ok(PriceVerdict::Unreliable);
    }
    let conf_bps = (msg.conf as u128)
        .checked_mul(BPS_DENOMINATOR)
        .ok_or(EscrowError::MathOverflow)?
        .checked_div(msg.price as u128)
        .ok_or(EscrowError::MathOverflow)?;
    if conf_bps > MAX_CONF_BPS {
        return Ok(PriceVerdict::Unreliable);
    }

    Ok(PriceVerdict::Price(scale_to_e6(msg.price, msg.exponent)?))
}

/// Pyth value = price * 10^exponent. Re-scale to 1e6: shift = expo + 6.
pub fn scale_to_e6(price: i64, exponent: i32) -> Result<i64> {
    let shift = exponent
        .checked_add(USD_SCALE_EXPO)
        .ok_or(EscrowError::MathOverflow)?;
    let pow = shift.unsigned_abs();
    let factor = 10i64.checked_pow(pow).ok_or(EscrowError::MathOverflow)?;
    if shift >= 0 {
        Ok(price.checked_mul(factor).ok_or(EscrowError::MathOverflow)?)
    } else {
        Ok(price.checked_div(factor).ok_or(EscrowError::MathOverflow)?)
    }
}

/// On-chain entry: parse the caller's account and evaluate it against the
/// market's own resolution time and the current clock.
pub fn read_price_e6(
    price_update: &AccountInfo,
    feed_id: &FeedId,
    resolves_at: i64,
) -> Result<PriceVerdict> {
    let update = {
        let data = price_update.try_borrow_data()?;
        parse_price_update(price_update.owner, &data)?
    };
    let now = Clock::get()?.unix_timestamp;
    evaluate_price_update(&update, feed_id, resolves_at, now)
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::hash::hash;

    /// Bytes written EXACTLY per pyth-solana-receiver-sdk's PriceUpdateV2,
    /// field by field with explicit little-endian encoding — independent of
    /// this module's derive, so a reordered/retyped field here fails the test.
    fn sdk_bytes(
        vl: &VerificationLevel,
        msg: &PriceFeedMessage,
        posted_slot: u64,
        pad_to_134: bool,
    ) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend_from_slice(&hash(b"account:PriceUpdateV2").to_bytes()[..8]);
        v.extend_from_slice(&[7u8; 32]); // write_authority
        match vl {
            VerificationLevel::Partial { num_signatures } => {
                v.push(0);
                v.push(*num_signatures);
            }
            VerificationLevel::Full => v.push(1),
        }
        v.extend_from_slice(&msg.feed_id);
        v.extend_from_slice(&msg.price.to_le_bytes());
        v.extend_from_slice(&msg.conf.to_le_bytes());
        v.extend_from_slice(&msg.exponent.to_le_bytes());
        v.extend_from_slice(&msg.publish_time.to_le_bytes());
        v.extend_from_slice(&msg.prev_publish_time.to_le_bytes());
        v.extend_from_slice(&msg.ema_price.to_le_bytes());
        v.extend_from_slice(&msg.ema_conf.to_le_bytes());
        v.extend_from_slice(&posted_slot.to_le_bytes());
        if pad_to_134 {
            v.resize(134, 0); // receiver's PriceUpdateV2::LEN
        }
        v
    }

    const FEED: FeedId = [0xab; 32];
    const T: i64 = 1_800_000_000;

    fn msg(prev: i64, publish: i64, price: i64, conf: u64) -> PriceFeedMessage {
        PriceFeedMessage {
            feed_id: FEED,
            price,
            conf,
            exponent: -8,
            publish_time: publish,
            prev_publish_time: prev,
            ema_price: price,
            ema_conf: conf,
        }
    }

    fn full(m: PriceFeedMessage) -> PriceUpdateV2 {
        PriceUpdateV2 {
            write_authority: Pubkey::new_from_array([7; 32]),
            verification_level: VerificationLevel::Full,
            price_message: m,
            posted_slot: 1,
        }
    }

    fn code(e: anchor_lang::error::Error) -> u32 {
        match e {
            anchor_lang::error::Error::AnchorError(a) => a.error_code_number,
            other => panic!("unexpected error {other:?}"),
        }
    }
    fn ec(e: EscrowError) -> u32 {
        6000 + e as u32
    }

    #[test]
    fn discriminator_constant_matches_sha256() {
        assert_eq!(
            &hash(b"account:PriceUpdateV2").to_bytes()[..8],
            &PRICE_UPDATE_V2_DISCRIMINATOR
        );
    }

    #[test]
    fn sdk_layout_parses_full_and_partial() {
        let m = msg(T - 1, T, 20_000_000_000, 1_000_000);
        for (vl, pad) in [
            (VerificationLevel::Full, true),
            (VerificationLevel::Full, false),
            (VerificationLevel::Partial { num_signatures: 5 }, true),
        ] {
            let bytes = sdk_bytes(&vl, &m, 42, pad);
            let u = parse_price_update(&PYTH_RECEIVER_PROGRAM_ID, &bytes).unwrap();
            assert_eq!(u.verification_level, vl);
            assert_eq!(u.price_message, m);
            assert_eq!(u.posted_slot, 42);
            assert_eq!(u.write_authority, Pubkey::new_from_array([7; 32]));
        }
        // Partial at 134 is exact; Full at 134 has one trailing byte — the
        // case try_from_slice used to reject.
        assert_eq!(
            sdk_bytes(&VerificationLevel::Partial { num_signatures: 5 }, &m, 42, false).len(),
            134
        );
    }

    /// Real mainnet account 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE
    /// (SOL/USD sponsored feed), fetched 2026-11-12 with `solana account`.
    #[test]
    fn real_mainnet_account_parses() {
        let b64 = "IvEjY51+9M1gMUcENA3t3zcf1CRyFI8kjp0abRpesqw6zYt/1dayQwHvDYtv2izrpB2hXUCV0do5Kg0vjtDGx7wPTPrIwoC1bWzJkdcBAAAAZJErAAAAAAD4////F4P2agAAAAAWg/ZqAAAAALaPTN8BAAAAfscpAAAAAACU8PAbAAAAAAA=";
        let bytes = b64_decode(b64);
        assert_eq!(bytes.len(), 134);
        let u = parse_price_update(&PYTH_RECEIVER_PROGRAM_ID, &bytes).unwrap();
        assert_eq!(u.verification_level, VerificationLevel::Full);
        let m = &u.price_message;
        // SOL/USD feed id.
        let mut sol_usd = [0u8; 32];
        for i in 0..32 {
            sol_usd[i] = u8::from_str_radix(
                &"ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d"[2 * i..2 * i + 2],
                16,
            )
            .unwrap();
        }
        assert_eq!(m.feed_id, sol_usd);
        assert_eq!(m.price, 7_911_623_020);
        assert_eq!(m.conf, 2_855_268);
        assert_eq!(m.exponent, -8);
        assert_eq!(m.publish_time, 1_794_540_311);
        assert_eq!(m.prev_publish_time, 1_794_540_310);
        assert_eq!(u.posted_slot, 468_775_060);
        // And it evaluates: pinned to its own publish second.
        let v = evaluate_price_update(&u, &sol_usd, 1_794_540_311, 1_794_540_400).unwrap();
        assert_eq!(v, PriceVerdict::Price(79_116_230)); // $79.116230
    }

    fn b64_decode(s: &str) -> Vec<u8> {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let (mut buf, mut bits) = (0u32, 0u32);
        for c in s.bytes().filter(|&c| c != b'=') {
            let v = A.iter().position(|&a| a == c).unwrap() as u32;
            buf = (buf << 6) | v;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((buf >> bits) as u8);
                buf &= (1 << bits) - 1;
            }
        }
        out
    }

    #[test]
    fn bad_accounts_revert_not_void() {
        let m = msg(T - 1, T, 1, 0);
        let good = sdk_bytes(&VerificationLevel::Full, &m, 1, true);
        // wrong owner
        let e = parse_price_update(&Pubkey::new_unique(), &good).unwrap_err();
        assert_eq!(code(e), ec(EscrowError::NotPythPriceUpdate));
        // wrong discriminator (another receiver account type)
        let mut bad = good.clone();
        bad[0] ^= 1;
        assert_eq!(
            code(parse_price_update(&PYTH_RECEIVER_PROGRAM_ID, &bad).unwrap_err()),
            ec(EscrowError::NotPythPriceUpdate)
        );
        // truncated
        assert_eq!(
            code(parse_price_update(&PYTH_RECEIVER_PROGRAM_ID, &good[..60]).unwrap_err()),
            ec(EscrowError::NotPythPriceUpdate)
        );
        assert_eq!(
            code(parse_price_update(&PYTH_RECEIVER_PROGRAM_ID, &good[..4]).unwrap_err()),
            ec(EscrowError::NotPythPriceUpdate)
        );
    }

    #[test]
    fn partial_verification_rejected() {
        let mut u = full(msg(T - 1, T, 100, 0));
        u.verification_level = VerificationLevel::Partial { num_signatures: 13 };
        assert_eq!(
            code(evaluate_price_update(&u, &FEED, T, T).unwrap_err()),
            ec(EscrowError::PartialVerification)
        );
    }

    #[test]
    fn wrong_feed_rejected() {
        let u = full(msg(T - 1, T, 100, 0));
        assert_eq!(
            code(evaluate_price_update(&u, &[1; 32], T, T).unwrap_err()),
            ec(EscrowError::WrongPythFeed)
        );
    }

    #[test]
    fn unique_pin_window() {
        let age = MAX_PRICE_AGE_SECS as i64;
        let now = T + 10_000;
        let ok = |prev, publish| {
            evaluate_price_update(&full(msg(prev, publish, 100_000_000, 0)), &FEED, T, now)
        };
        // Accepted: exactly at, and the first print after a gap.
        assert!(ok(T - 1, T).is_ok());
        assert!(ok(T - 30, T + 20).is_ok());
        assert!(ok(T - 1, T + age).is_ok());
        // Rejected: a print BEFORE resolves_at (the old window admitted these,
        // including prints bettors could see before betting closed).
        for (prev, publish) in [(T - 2, T - 1), (T - 60, T - 5), (T - age - 1, T - age)] {
            assert_eq!(code(ok(prev, publish).unwrap_err()), ec(EscrowError::PriceNotPinned));
        }
        // Rejected: a LATER print (not the first at/after) — prev >= resolves_at.
        for (prev, publish) in [(T, T + 1), (T + 1, T + 2), (T + 30, T + 60)] {
            assert_eq!(code(ok(prev, publish).unwrap_err()), ec(EscrowError::PriceNotPinned));
        }
        // Rejected: first print exists but too late (feed outage).
        assert_eq!(code(ok(T - 1, T + age + 1).unwrap_err()), ec(EscrowError::PriceNotPinned));
        // Future-dated relative to the chain clock → revert (retry later).
        let e = evaluate_price_update(&full(msg(T - 1, T + 5, 100, 0)), &FEED, T, T + 4)
            .unwrap_err();
        assert_eq!(code(e), ec(EscrowError::StalePrice));
    }

    /// Property: for any strictly increasing sequence of publish times, at
    /// most ONE consecutive (prev, publish) pair passes the pin.
    #[test]
    fn pin_admits_at_most_one_print_per_sequence() {
        let mut seed: u64 = 0x9e3779b97f4a7c15;
        let mut rnd = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        for _ in 0..2_000 {
            let mut t = T - 200 + (rnd() % 100) as i64;
            let mut times = vec![t];
            for _ in 0..80 {
                t += 1 + (rnd() % 7) as i64;
                times.push(t);
            }
            let resolves_at = T + (rnd() % 50) as i64 - 25;
            let passing = times
                .windows(2)
                .filter(|w| {
                    evaluate_price_update(
                        &full(msg(w[0], w[1], 100_000_000, 0)),
                        &FEED,
                        resolves_at,
                        i64::MAX / 2,
                    )
                    .is_ok()
                })
                .count();
            assert!(passing <= 1, "{passing} prints passed the pin");
            // and when the sequence straddles resolves_at with small gaps, exactly one.
            if times[0] < resolves_at && *times.last().unwrap() > resolves_at + 90 {
                assert_eq!(passing, 1);
            }
        }
    }

    #[test]
    fn unreliable_print_is_deterministic_void() {
        let now = T + 100;
        // conf exactly at the cap (50 bps) is fine; one above is unreliable.
        let price = 1_000_000_000i64;
        let at_cap = (price as u64) * 50 / 10_000;
        assert!(matches!(
            evaluate_price_update(&full(msg(T - 1, T, price, at_cap)), &FEED, T, now).unwrap(),
            PriceVerdict::Price(_)
        ));
        assert_eq!(
            evaluate_price_update(&full(msg(T - 1, T, price, at_cap + 200_000)), &FEED, T, now)
                .unwrap(),
            PriceVerdict::Unreliable
        );
        assert_eq!(
            evaluate_price_update(&full(msg(T - 1, T, 0, 0)), &FEED, T, now).unwrap(),
            PriceVerdict::Unreliable
        );
        assert_eq!(
            evaluate_price_update(&full(msg(T - 1, T, -5, 0)), &FEED, T, now).unwrap(),
            PriceVerdict::Unreliable
        );
        // conf near u64::MAX does not overflow the u128 math.
        assert_eq!(
            evaluate_price_update(&full(msg(T - 1, T, 1, u64::MAX)), &FEED, T, now).unwrap(),
            PriceVerdict::Unreliable
        );
    }

    #[test]
    fn scaling() {
        assert_eq!(scale_to_e6(20_012_345_678, -8).unwrap(), 200_123_456);
        assert_eq!(scale_to_e6(5, -6).unwrap(), 5);
        assert_eq!(scale_to_e6(5, -4).unwrap(), 500);
        assert_eq!(scale_to_e6(5, 0).unwrap(), 5_000_000);
        assert!(scale_to_e6(i64::MAX, 0).is_err());
        assert!(scale_to_e6(1, 20).is_err());
        assert!(scale_to_e6(1, i32::MIN).is_err());
        assert_eq!(scale_to_e6(1, -30).is_err(), true); // 10^24 overflows i64
    }
}
