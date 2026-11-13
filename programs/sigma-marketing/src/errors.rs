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
    /// 6020, APPENDED 2026-10-06. A replacement snapshot may not shrink
    /// `total_points`.
    ///
    /// It is the DENOMINATOR of every entitlement, so a smaller one enlarges
    /// every surviving leaf's share and lets a settled pie be re-cut. It is not
    /// verified against the merkle tree — nothing on chain can count a tree's
    /// leaves — so monotonicity is the half of the exposure that on-chain code
    /// CAN close. It does not make a FIRST snapshot honest; only key custody,
    /// the per-wallet cap and publishing the leaf set do that.
    ///
    /// `participant_count` is NOT covered, by decision: it feeds only the
    /// latching threshold and is never read by claim, sweep or entitlement.
    ///
    /// ⚠️ APPENDED AFTER EVERY PRE-EXISTING VARIANT, AND THAT IS WIRE. Anchor
    /// numbers these POSITIONALLY from 6000, so inserting above would renumber
    /// every later code. sigma_marketing is DEPLOYED and is NOT in
    /// verify-deployed-idl-parity's PROGRAMS list, so no gate would catch that
    /// — the care has to be taken here.
    #[msg("A replacement snapshot cannot shrink total_points or participant_count")]
    SnapshotNotMonotonic,
    /// 6021, APPENDED 2026-11-12 (audit #20). `initialize_config` /
    /// `set_authority` refuse the default pubkey. Same wire caution as 6020.
    #[msg("The authority cannot be the default (all-zero) pubkey")]
    AuthorityIsDefault,
}

#[cfg(test)]
mod audit_2026_11_12_tests {
    use super::MarketingError;

    /// Audit #20: appended after SnapshotNotMonotonic (6020).
    #[test]
    fn authority_is_default_is_appended_at_6021() {
        assert_eq!(u32::from(MarketingError::SnapshotNotMonotonic), 6020);
        assert_eq!(u32::from(MarketingError::AuthorityIsDefault), 6021);
    }
}
