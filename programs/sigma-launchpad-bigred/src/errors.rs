use anchor_lang::prelude::*;

#[error_code]
pub enum LaunchpadError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("trade_fee_bps must be 0 or at least the creator slice (CREATOR_FEE_BPS)")]
    FeeBelowCreatorSlice,
    #[msg("Operation would drop a program account below rent-exemption")]
    BelowRentExempt,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Market is not active (graduated or finalized)")]
    NotActive,
    #[msg("Market has already graduated")]
    AlreadyGraduated,
    #[msg("Wrong launch mode for this instruction")]
    WrongMode,
    #[msg("Buyer is not on the whitelist")]
    NotWhitelisted,
    #[msg("Invalid merkle proof")]
    InvalidProof,
    #[msg("Trade below the minimum")]
    TradeTooSmall,
    #[msg("Slippage: output below the minimum requested")]
    SlippageExceeded,
    #[msg("Not enough curve tokens remaining")]
    InsufficientCurveTokens,
    #[msg("Fixed-raise cap reached")]
    RaiseCapReached,
    #[msg("Graduation threshold not yet met")]
    NotGraduatable,
    #[msg("Presale not graduated yet")]
    PresaleNotGraduated,
    #[msg("Contribution already claimed")]
    AlreadyClaimed,
    #[msg("No contribution to claim")]
    NothingToClaim,
    #[msg("Selling is disabled for fixed-raise presales")]
    SellDisabled,
    #[msg("Wrong token accounts / mint")]
    WrongTokenAccounts,
    #[msg("Math overflow")]
    MathOverflow,

    // ── Big Red V2 ──
    #[msg("Big Red is not enabled for this launch")]
    BigRedDisabled,
    #[msg("Big Red buyback bps out of range (max 10000)")]
    BigRedBadConfig,
    #[msg("Big Red auto trigger already fired (once per token)")]
    BigRedAutoAlreadyFired,
    #[msg("Big Red auto threshold not yet reached")]
    BigRedThresholdNotMet,
    #[msg("Big Red vault is underfunded for a fire")]
    BigRedUnderfunded,
    #[msg("Big Red requires a graduated DEX pool")]
    BigRedPoolNotReady,
    #[msg("Big Red vault account missing")]
    BigRedVaultMissing,
    #[msg("Big Red is not available for fixed-raise presales")]
    BigRedWrongMode,
    #[msg("Big Red vault is not reclaimable: it is enabled and has a live (migrated) DEX pool — fire execute_big_red, or call configure_big_red(enabled=false) first")]
    BigRedNotReclaimable,
    #[msg("Market is not stalled yet — the LP reserve can only be swept after the stall period.")]
    NotStalled,
}
