use anchor_lang::prelude::*;

#[error_code]
pub enum PaperHandsError {
    #[msg("the row does not belong to this wallet, or the wallet is not the payer")]
    Unauthorized,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("the wallet has no paper-hands row: it has never claimed")]
    RowMissing,
    #[msg("the allocation account is not this mint's sigma-marketing Allocation")]
    BadAllocation,
    #[msg("paper-hands tax due: this outflow exceeds the free 20% of your claim in the last 24 h; pay the tax through Sigma first")]
    PaperHandsTaxDue,
    #[msg("amount must be greater than zero, and a claim total may not shrink")]
    InvalidAmount,
    #[msg("math overflow")]
    MathOverflow,
}
