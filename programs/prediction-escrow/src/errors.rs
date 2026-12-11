use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    // 7 days = MAX_DURATION_SECS (constants.rs), which is what create_market
    // actually validates against. The build currently DEPLOYED still enforces
    // the old 24h bound and carries the old text — see the constants.rs
    // docblock and DEPLOYED_MAX_DURATION_SEC in src/lib/predictions/duration.ts.
    #[msg("Duration must be between 5 minutes and 7 days")]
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
    #[msg("USDC markets cannot be closed until the vault is drained by a vault-aware close instruction")]
    UsdcVaultWouldStrand,
    // ── APPENDED (audit #4/#5). Ordinals above are deployed; append only. ──
    #[msg("Account is not a Pyth receiver PriceUpdateV2")]
    NotPythPriceUpdate,
    #[msg("Pyth price update is not fully verified")]
    PartialVerification,
    #[msg("Pyth update is not the first print at/after resolves_at (within the max age)")]
    PriceNotPinned,
    #[msg("Market cannot be voided yet: its resolve deadline has not passed")]
    VoidTooEarly,
    #[msg("Not a USDC market")]
    NotUsdcMarket,
}
