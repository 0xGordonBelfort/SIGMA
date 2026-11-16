use anchor_lang::prelude::*;

#[error_code]
pub enum GoldError {
    #[msg("only the launch creator may change the Gold hour")]
    Unauthorized,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("hour_utc must be 0..=23 (initialize also accepts 255 = no hour)")]
    BadHour,
    #[msg("the mint does not carry the sigma-gold transfer hook with its authority burned")]
    MintNotHooked,
    #[msg("this wallet is already enrolled")]
    AlreadyEnrolled,
    #[msg("nothing to claim")]
    NothingToClaim,
    #[msg("math overflow")]
    MathOverflow,
    // ── Appended by the fee-split pivot (§6.3). Codes are wire: NEVER reorder
    //    or insert above this line — append below it only. ──
    #[msg("paper-hands tax due: this outflow exceeds the free 20% of your claim in the last 24 h; pay the tax through Sigma first")]
    PaperHandsTaxDue,
    #[msg("the paper-hands row is missing, or is not this wallet's row for this mint")]
    BadRow,
    #[msg("amount must be greater than zero, and a claim total may not shrink")]
    BadAmount,
    // ── Appended 2026-11-16 (fee sharing, founder decision D4). ──
    #[msg("the Gold hour was locked when this coin's creator fees were handed over; it can no longer be moved")]
    HourFrozenAtHandover,
}
