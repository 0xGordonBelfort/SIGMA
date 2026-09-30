use anchor_lang::prelude::*;

#[error_code]
pub enum BagworkError {
    #[msg("the reflection tax is bounded at 300 bps")]
    TaxTooHigh,
    #[msg("the mint does not carry Sigma's transfer hook, or its hook authority is not burned")]
    MintHookMismatch,
    #[msg("the mint's transfer-fee config does not match: rate must equal the tax, maximum fee unbounded, config authority burned, withdraw authority the Bagwork PDA")]
    MintFeeConfigMismatch,
    #[msg("the accumulator vault is not owned by the launchpad's bagwork vault authority for this mint")]
    WrongAccumulatorVault,
    #[msg("the dollar-stable pool is not a Sigma DEX pool")]
    WrongQuoteUsdPool,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("the wallet is not enrolled: enroll it before its first movement out")]
    NotEnrolled,
    #[msg("holder row does not belong to this wallet and mint")]
    WrongHolder,
    #[msg("a counterparty (the venue's own account) cannot be enrolled")]
    CounterpartyCannotEnroll,
    #[msg("hard wall: cumulative outflows in this window would exceed 20% of the window base while the bag is worth $1,000 or more")]
    HardWall,
    #[msg("the token account's owner is not one of the venue's own accounts")]
    NotAVenueAccount,
    #[msg("math overflow")]
    MathOverflow,
}
