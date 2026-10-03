use anchor_lang::prelude::*;

/// Nothing here is deployed, but the order is already frozen: the app's
/// error mapping (`describeTxError.ts`) and the spec list 6000–6018 in this
/// order, so a new variant is appended last — the codes are the wire
/// contract the app reads.
#[error_code]
pub enum MarketingError {
    #[msg("Program is paused for new allocations")]
    Paused,
    #[msg("Only the config authority may do this")]
    Unauthorized,
    #[msg("Allocation exceeds 20% of the curve supply")]
    AllocationTooLarge,
    #[msg("Allocation rounds to zero base units")]
    ZeroAllocation,
    #[msg("The mint must be Token-2022 carrying exactly one extension: the sigma-paperhands transfer hook with no authority")]
    MintNotHooked,
    #[msg("Snapshots cannot be published after the claim window closes")]
    SnapshotClosed,
    #[msg("Snapshot root, total points and participant count must all be non-zero")]
    InvalidSnapshot,
    #[msg("No snapshot has been published yet")]
    NoSnapshot,
    #[msg("The participant threshold has not been met")]
    ThresholdNotMet,
    #[msg("The claim window has closed")]
    ClaimWindowClosed,
    #[msg("Merkle proof does not match the published snapshot")]
    InvalidProof,
    #[msg("Points must be non-zero and at most the snapshot total")]
    InvalidPoints,
    #[msg("Nothing to claim beyond what was already claimed")]
    NothingToClaim,
    #[msg("Payout would exceed the allocation or what the vault holds")]
    Insolvent,
    #[msg("The allocation has already been swept")]
    AlreadySwept,
    #[msg("The sweep conditions are not met yet")]
    SweepNotYetAllowed,
    #[msg("Only a wallet that has claimed from this allocation can owe the paper-hands tax")]
    NotAClaimant,
    #[msg("No paper-hands tax is due: the tax period has ended or the excess is zero")]
    NothingDue,
    #[msg("Math overflow")]
    MathOverflow,
    /// 6019, appended 2026-10-02 (§11.3). The founder may sit on its own
    /// board — its posts are real marketing and count toward the threshold —
    /// but never claims from its own vault; its share returns at `sweep`.
    #[msg("The founder cannot claim from its own campaign vault; the unclaimed share returns to it at sweep")]
    FounderCannotClaim,
}
