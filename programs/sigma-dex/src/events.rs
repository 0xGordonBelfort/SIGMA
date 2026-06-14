use anchor_lang::prelude::*;

#[event]
pub struct PoolCreated {
    pub token_mint: Pubkey,
    pub pool: Pubkey,
    pub lp_mint: Pubkey,
}

#[event]
pub struct SwapEvent {
    pub pool: Pubkey,
    pub trader: Pubkey,
    /// true = SOL→token, false = token→SOL.
    pub sol_to_token: bool,
    pub amount_in: u64,
    pub amount_out: u64,
    pub sol_reserves: u64,
    pub token_reserves: u64,
    // ── Fee breakdown (lamports, SOL-denominated) — APPENDED so existing
    //    decoders that read up to `token_reserves` are unaffected. ──
    pub creator_fee: u64,
    pub referral_fee: u64,
    pub house_fee: u64,
    pub lp_fee: u64,
}

/// Emitted when the authority/keeper flips a pool's fee tier.
#[event]
pub struct PoolTierChanged {
    pub pool: Pubkey,
    pub large_cap: bool,
    pub fee_bps: u16,
}

#[event]
pub struct LiquidityChanged {
    pub pool: Pubkey,
    pub provider: Pubkey,
    /// true = add, false = remove.
    pub is_add: bool,
    pub sol_amount: u64,
    pub token_amount: u64,
    pub lp_amount: u64,
    pub lp_supply: u64,
}
