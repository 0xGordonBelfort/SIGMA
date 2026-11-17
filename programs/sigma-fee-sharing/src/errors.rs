use anchor_lang::prelude::*;

/// Codes are wire from the first deploy: NEVER reorder or insert — append only.
#[error_code]
pub enum FeeSharingError {
    #[msg("only the config's admin may write the share list")]
    NotAdmin,
    #[msg("the share list was already written: it is locked forever")]
    AdminRevoked,
    #[msg("a share list holds between 1 and 10 shareholders")]
    BadShareholderCount,
    #[msg("every shareholder's share must be greater than zero")]
    ZeroShare,
    #[msg("the shares must sum to exactly 10,000 bps")]
    SharesNotWhole,
    #[msg("the same address appears twice in the share list")]
    DuplicateShareholder,
    #[msg("a shareholder cannot be the config, one of its fee vaults or a program")]
    ForbiddenShareholder,
    #[msg("the shareholder accounts must follow the instruction, one per entry, in the list's order")]
    ShareholderAccountsMismatch,
    #[msg("a shareholder account must be passed writable")]
    ShareholderNotWritable,
    #[msg("a new shareholder must be an existing funded account: System-owned, not executable, holding at least the rent-exempt minimum (whether anyone can sign for it is not checked)")]
    ShareholderNotFundedWallet,
    #[msg("math overflow")]
    MathOverflow,
    #[msg("the admin's wallet cannot receive the fees accrued before the lock: the credit would leave it below the rent-exempt minimum; fund the wallet and retry")]
    AdminNotPayable,
}
