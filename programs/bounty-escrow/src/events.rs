use anchor_lang::prelude::*;

#[event]
pub struct BountyCreated {
    pub bounty: Pubkey,
    pub poster: Pubkey,
    pub mint: Option<Pubkey>,
    pub amount: u64,
    pub share: u64,
    pub winners: u16,
    pub refund_after: i64,
}

#[event]
pub struct ClaimApproved {
    pub bounty: Pubkey,
    pub claimer: Pubkey,
    pub share: u64,
    pub approved: u16,
    pub winners: u16,
}

#[event]
pub struct ShareRedeemed {
    pub bounty: Pubkey,
    pub claimer: Pubkey,
    pub share: u64,
    pub paid: u16,
    pub winners: u16,
    pub released: bool,
}

#[event]
pub struct ClaimRevoked {
    pub bounty: Pubkey,
    pub claimer: Pubkey,
    pub approved: u16,
}

#[event]
pub struct BountyRefunded {
    pub bounty: Pubkey,
    pub poster: Pubkey,
    pub returned: u64,
}

#[event]
pub struct BountyClosed {
    pub bounty: Pubkey,
    pub poster: Pubkey,
}
