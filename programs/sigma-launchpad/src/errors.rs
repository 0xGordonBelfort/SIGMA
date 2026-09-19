use anchor_lang::prelude::*;

#[error_code]
pub enum LaunchpadError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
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
    // Appended at the END on purpose: anchor derives each code as 6000 +
    // variant index, so inserting mid-enum would silently renumber every
    // variant below it.
    #[msg("Operation would drop a program account below rent-exemption")]
    BelowRentExempt,
    #[msg("Market is not stalled yet — the LP reserve can only be swept after the stall period.")]
    NotStalled,
}
