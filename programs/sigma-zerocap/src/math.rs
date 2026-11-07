//! The grant arithmetic and the unlock rule, pure so the host tests pin them.
//! Every function here is checked, never saturating: a grant that cannot be
//! computed exactly must not be minted at a rounded size, and an FDV that
//! overflows u64 is not a reason to call the grant liquid. `now` is always an
//! argument — there is no clock warp on localnet, so the elapsed rule is
//! pinned by `cargo test`, never by sleeping through a production window.

use crate::constants::{
    BPS, GRANT_BPS, MARKET_MIN_LEN, MARKET_STATUS_ACTIVE, MARKET_STATUS_OFFSET,
    MARKET_VIRTUAL_SOL_OFFSET, MARKET_VIRTUAL_TOKEN_OFFSET, MAX_CHALLENGE_BAND_BPS,
    MAX_UNLOCK_WINDOW_SECONDS, MIN_UNLOCK_WINDOW_SECONDS,
};

/// `total_supply × GRANT_BPS / (BPS − GRANT_BPS)`, floored: three percent of
/// curve + grant, not of the curve supply the launchpad hands in (founder
/// change 3). The grant g on top of a curve supply t satisfies
/// g / (t + g) = 3% ⇔ g = t × 300 / 9_700. For TOTAL_SUPPLY (1e15) that is
/// 30_927_835_051_546 — 30,927,835.05… tokens; the division is not exact, so
/// the grant is 2.999999999…% of the final 1_030_927_835_051_546 and the
/// curve's 1e15 is 97.000000000…% of it. A marketing bucket is minted on top
/// of both and is not in this input: the grant is one constant and the share
/// of a marketing-on mint is smaller (the launchpad pins it per slider end).
pub fn grant_amount(total_supply: u64) -> Option<u64> {
    let v = (total_supply as u128)
        .checked_mul(GRANT_BPS as u128)?
        .checked_div((BPS - GRANT_BPS as u64) as u128)?;
    u64::try_from(v).ok()
}

/// The curve's fully-diluted value in lamports: `supply × virtual_sol /
/// virtual_token`, floored. The spot price on a constant-product curve is
/// virtual_sol / virtual_token, and `supply` is the MINT's supply (≈1.031e9
/// tokens on a Zero Capital launch, grant included), so this is the FDV the
/// app shows — the same price × 3.09% more tokens than a standard launch. At
/// launch: 1_030_927_835_051_546 × 30e9 / 1.073e15 = 28_823_704_614.
/// `None` on a zero `virtual_token` (never written by the launchpad) or a
/// result past u64 (not reachable with a 1e15 supply and SOL's supply).
pub fn fdv_lamports(supply: u64, virtual_sol: u64, virtual_token: u64) -> Option<u64> {
    if virtual_token == 0 {
        return None;
    }
    let v = (supply as u128)
        .checked_mul(virtual_sol as u128)?
        .checked_div(virtual_token as u128)?;
    u64::try_from(v).ok()
}

/// The FDV below which an armed hold can be challenged: the unlock less the
/// band. Band 0 is the unlock itself — the strict rule, resettable by any
/// one-lamport dip; a band lets an honestly hovering launch survive ordinary
/// sells inside the window at the cost of enforcing less than the unlock
/// between arm and claim (the doc's tradeoff table). Floored.
pub fn challenge_level(unlock_fdv_lamports: u64, challenge_band_bps: u16) -> Option<u64> {
    let v = (unlock_fdv_lamports as u128)
        .checked_mul((BPS - challenge_band_bps as u64) as u128)?
        .checked_div(BPS as u128)?;
    u64::try_from(v).ok()
}

/// `armed_at` of 0 means never armed. Saturating so a corrupt stamp past
/// `now` cannot wrap into an elapsed window.
pub fn window_elapsed(armed_at: i64, now: i64, unlock_window_seconds: i64) -> bool {
    armed_at != 0 && now.saturating_sub(armed_at) >= unlock_window_seconds
}

/// The rule the config may carry and a grant may be stamped with. Checked at
/// `initialize_config`, `set_unlock` AND `record_grant`, so a config written
/// by an older binary is refused rather than stamped.
pub fn rule_in_range(unlock_window_seconds: i64, challenge_band_bps: u16) -> bool {
    (MIN_UNLOCK_WINDOW_SECONDS..=MAX_UNLOCK_WINDOW_SECONDS).contains(&unlock_window_seconds)
        && challenge_band_bps <= MAX_CHALLENGE_BAND_BPS
}

/// Why `claim` is refused, or that it is not. Each variant maps to its own
/// error so the creator (and the card) learn what to do next, not just "no".
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum UnlockState {
    Unlocked,
    /// FDV below the unlock.
    Locked,
    /// FDV at or above the unlock, but nobody has called `arm`.
    NotArmed,
    /// Armed, but the window has not run out since.
    WindowNotElapsed,
}

/// The sustained-FDV rule (founder change 2), in this order: a market that is
/// no longer Active is liquid regardless (a graduated curve has left the
/// bonding phase at 85 SOL, far above any sane unlock, and its `virtual_*`
/// stop meaning a live price); then the FDV must be at or above the unlock
/// NOW — a one-transaction buy → claim → sell still has to have armed a
/// window ago and survived every `challenge` since; then the window must
/// have elapsed since `armed_at`. "Sustained" here means "nobody could show
/// it fell": the chain samples the price at arm, at each challenge and at
/// claim, never continuously — an optimistic oracle, not a TWAP.
pub fn unlock_state(
    fdv_lamports: u64,
    unlock_fdv_lamports: u64,
    market_status: u8,
    armed_at: i64,
    now: i64,
    unlock_window_seconds: i64,
) -> UnlockState {
    if market_status != MARKET_STATUS_ACTIVE {
        return UnlockState::Unlocked;
    }
    if fdv_lamports < unlock_fdv_lamports {
        return UnlockState::Locked;
    }
    if armed_at == 0 {
        return UnlockState::NotArmed;
    }
    if !window_elapsed(armed_at, now, unlock_window_seconds) {
        return UnlockState::WindowNotElapsed;
    }
    UnlockState::Unlocked
}

/// `(virtual_sol, virtual_token, status)` out of a raw `Market` account's
/// bytes. `None` if the account is too short to hold the status byte — a
/// posing account of the right owner and address but the wrong shape must be
/// refused, not read past.
pub fn read_market_curve(data: &[u8]) -> Option<(u64, u64, u8)> {
    if data.len() < MARKET_MIN_LEN {
        return None;
    }
    let u64_at = |at: usize| -> Option<u64> { Some(u64::from_le_bytes(data[at..at + 8].try_into().ok()?)) };
    let virtual_sol = u64_at(MARKET_VIRTUAL_SOL_OFFSET)?;
    let virtual_token = u64_at(MARKET_VIRTUAL_TOKEN_OFFSET)?;
    Some((virtual_sol, virtual_token, data[MARKET_STATUS_OFFSET]))
}
