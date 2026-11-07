use anchor_lang::prelude::*;

/// Codes are wire from the first deploy: NEVER reorder or insert — append only.
#[error_code]
pub enum ZeroCapError {
    #[msg("only the config authority may change the unlock threshold")]
    Unauthorized,
    #[msg("unlock_fdv_lamports must be greater than zero")]
    BadUnlock,
    #[msg("the grant amount must be greater than zero")]
    BadAmount,
    #[msg("the mint authority must be the launchpad's market PDA — the grant is minted by the create that records it")]
    MintAuthorityNotMarket,
    #[msg("only the grant's creator may claim it")]
    NotCreator,
    #[msg("the grant is locked: the curve's FDV is below the unlock stamped at creation and the market has not graduated")]
    Locked,
    #[msg("this grant was already claimed")]
    AlreadyClaimed,
    #[msg("the market account is not the launchpad's Market for this mint, or is too short to read")]
    BadMarket,
    #[msg("the vault holds nothing to claim")]
    NothingToClaim,
    #[msg("math overflow")]
    MathOverflow,
    // ── Sustained-FDV rule (founder change 2), appended ──
    #[msg("unlock_window_seconds must be within [MIN_UNLOCK_WINDOW_SECONDS, MAX_UNLOCK_WINDOW_SECONDS]")]
    BadWindow,
    #[msg("challenge_band_bps must not exceed MAX_CHALLENGE_BAND_BPS")]
    BadBand,
    #[msg("the market is no longer Active: nothing to arm or challenge — the grant is liquid, claim it")]
    MarketNotActive,
    #[msg("the grant is already armed; the window is running")]
    AlreadyArmed,
    #[msg("the grant is not armed: arm it while the curve's FDV is at or above the unlock, then hold the level for the window")]
    NotArmed,
    #[msg("the unlock window has not elapsed since the grant was armed")]
    WindowNotElapsed,
    #[msg("the curve's FDV is not below the challenge level, so the hold stands")]
    NotBelowUnlock,
}
