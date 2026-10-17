use anchor_lang::prelude::*;

#[event]
pub struct AllocationCreated {
    pub mint: Pubkey,
    pub founder: Pubkey,
    pub allocation_bps: u16,
    pub reserved: u64,
    pub launch_at: i64,
    pub claim_end: i64,
    pub tax_end: i64,
}

#[event]
pub struct SnapshotPublished {
    pub mint: Pubkey,
    pub version: u32,
    pub root: [u8; 32],
    pub total_points: u64,
    pub participant_count: u32,
    pub threshold_met: bool,
}

#[event]
pub struct Claimed {
    pub mint: Pubkey,
    pub claimant: Pubkey,
    pub points: u64,
    pub payout: u64,
    pub total_claimed: u64,
}

#[event]
pub struct Swept {
    pub mint: Pubkey,
    pub founder: Pubkey,
    pub amount: u64,
    pub threshold_met: bool,
}

#[event]
pub struct PaperHandsTaxPaid {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    pub excess: u64,
    pub tax: u64,
}
