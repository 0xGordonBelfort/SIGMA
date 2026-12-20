use anchor_lang::prelude::*;

#[error_code]
pub enum BountyError {
    #[msg("Program is paused for new bounties")]
    Paused,
    #[msg("Bounty id must be 1..=32 bytes")]
    InvalidBountyId,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Winners must be between 1 and 50")]
    InvalidWinners,
    #[msg("Each winner's share rounds to zero base units")]
    ShareTooSmall,
    #[msg("Refund deadline must be in the future and at most one year out")]
    InvalidDeadline,
    #[msg("The authority can only arbitrate after the refund deadline")]
    AuthorityTooEarly,
    #[msg("A ticket can only be revoked after the 7-day redeem grace period")]
    RevokeTooSoon,
    #[msg("Bounty is not in the required state")]
    WrongState,
    #[msg("All winner slots are already approved")]
    SlotsFull,
    #[msg("Only the poster (or the config authority) may do this")]
    Unauthorized,
    #[msg("The poster cannot be approved as a claimer of their own bounty")]
    SelfAward,
    #[msg("Approved-but-unpaid claims are outstanding — settle or wait")]
    UnpaidApprovals,
    #[msg("Refund is poster-only until the on-chain deadline passes")]
    RefundLocked,
    #[msg("Token accounts do not match this bounty's reward mint")]
    WrongTokenAccounts,
    #[msg("The SOL and SPL account sets were mixed for this bounty")]
    WrongCurrencyAccounts,
    #[msg("Math overflow")]
    MathOverflow,
    // ── APPENDED (audit #23). Ordinals above are pinned by deployed clients:
    //    only ever add new variants at the END.
    #[msg("A native-SOL winner share must be at least the rent-exempt minimum for an empty account")]
    ShareBelowRentFloor,
}
