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
