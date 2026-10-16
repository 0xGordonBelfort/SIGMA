use anchor_lang::prelude::*;

#[event]
pub struct GoldHourSet {
    pub mint: Pubkey,
    pub hour_utc: u8,
}

#[event]
pub struct GoldEnrolled {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub tracked_balance: u64,
    pub eligible_supply: u64,
}

#[event]
pub struct GoldClaimed {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub amount: u64,
}

/// Emitted by `sync` when it folds income — the on-chain record of each
/// reflection, in the market's fee currency.
#[event]
pub struct GoldSynced {
    pub mint: Pubkey,
    pub delta: u64,
    pub eligible_supply: u64,
    pub total_reflected: u64,
}

// ── Appended by the fee-split pivot (§6.3): the paper-hands rule ───────────

/// `enroll_allocation`: a marketing-allocation claimant's row was created or
/// its cumulative `claimed` raised.
#[event]
pub struct RowEnrolled {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub claimed: u64,
}

/// `grant_excess`: allowance for `excess` (plus the `tax` that follows it out
/// through the hook) was bought into the wallet's live window.
#[event]
pub struct ExcessGranted {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub excess: u64,
    pub tax: u64,
}
