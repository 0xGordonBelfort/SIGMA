use anchor_lang::prelude::*;

/// Global singleton — PDA ["config"]. Authority is a Squads multisig.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub default_fee_bps: u16,
    pub paused: bool,
    pub pool_count: u64,
    pub bump: u8,
}

/// A SOL/token constant-product pool — PDA ["pool", token_mint]. SOL reserves
/// are lamports on the Pool PDA; token reserves live in the pool token account.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub token_mint: Pubkey,
    pub lp_mint: Pubkey,
    /// Lamports tracked as the SOL side (mirrors the Pool PDA lamports above rent).
    pub sol_reserves: u64,
    pub token_reserves: u64,
    pub lp_supply: u64,
    pub fee_bps: u16,
    /// True once seeded by the launchpad graduation (liquidity locked).
    pub graduated: bool,
    pub auth_bump: u8,
    pub bump: u8,
}
