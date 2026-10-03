use anchor_lang::prelude::*;

#[error_code]
pub enum GoldError {
    #[msg("only the launch creator may change the Gold hour")]
    Unauthorized,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("hour_utc must be 0..=23")]
    BadHour,
    #[msg("the mint does not carry the sigma-gold transfer hook with its authority burned")]
    MintNotHooked,
    #[msg("this wallet is already enrolled")]
    AlreadyEnrolled,
    #[msg("nothing to claim")]
    NothingToClaim,
    #[msg("math overflow")]
    MathOverflow,
}
