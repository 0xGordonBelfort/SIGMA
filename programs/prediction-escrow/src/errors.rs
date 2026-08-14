use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("Duration must be between 5 minutes and 24 hours")]
    InvalidDuration,
    #[msg("closes_at must be before resolves_at (minus the resolve buffer)")]
    InvalidWindow,
    #[msg("Threshold/comparator required for a Pyth price market")]
    InvalidPriceConfig,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Betting has closed for this market")]
    MarketClosed,
    #[msg("Bet is below the minimum")]
    BetTooSmall,
    #[msg("Market is not resolvable yet")]
    NotResolvable,
    #[msg("Market already resolved or voided")]
    AlreadyResolved,
    #[msg("Not authorized")]
    Unauthorized,
    #[msg("Missing the host outcome for a host/community market")]
    MissingOutcome,
    #[msg("Pyth price update is for the wrong feed")]
    WrongPythFeed,
    #[msg("Pyth price is stale")]
    StalePrice,
    #[msg("Pyth price confidence is too low")]
    LowConfidence,
    #[msg("Market is not resolved")]
    NotResolved,
    #[msg("Market is not voided")]
    NotVoided,
    #[msg("Position is not on the winning side")]
    NotWinningSide,
    #[msg("Position already settled")]
    AlreadyClaimed,
    #[msg("Wrong or missing token accounts for this currency")]
    WrongTokenAccounts,
    #[msg("Token mint does not match the configured USDC mint")]
    InvalidMint,
    #[msg("Wrong fee recipient account")]
    WrongFeeRecipient,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Market not eligible to close yet")]
    NotCloseable,
    #[msg("Market is not abandoned yet — the resolver still has time")]
    NotAbandoned,
    #[msg("Market has no outcome proposed")]
    NotProposed,
    #[msg("An outcome has already been proposed for this market")]
    AlreadyProposed,
    #[msg("The challenge window has not elapsed yet")]
    ChallengeWindowOpen,
    #[msg("The challenge window has closed — this proposal can no longer be disputed")]
    ChallengeWindowClosed,
    #[msg("Market is not disputed")]
    NotDisputed,
    #[msg("Optimistic resolution does not apply to a Pyth price market")]
    WrongResolutionKind,
}
