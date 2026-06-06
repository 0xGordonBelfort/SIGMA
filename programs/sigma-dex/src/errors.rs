use anchor_lang::prelude::*;

#[error_code]
pub enum DexError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Pool already initialized")]
    PoolExists,
    #[msg("Empty pool / zero reserves")]
    EmptyPool,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Slippage: output below the minimum requested")]
    SlippageExceeded,
    #[msg("Slippage: token input above the max provided")]
    ExcessTokenInput,
    #[msg("Insufficient liquidity")]
    InsufficientLiquidity,
    #[msg("Insufficient LP balance")]
    InsufficientLp,
    #[msg("Wrong token accounts / mint")]
    WrongTokenAccounts,
    #[msg("Math overflow")]
    MathOverflow,
}
