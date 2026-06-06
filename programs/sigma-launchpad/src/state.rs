use anchor_lang::prelude::*;

/// Which of the three launch modes a market runs.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum LaunchMode {
    /// Open pump.fun bonding curve — anyone buys/sells.
    FairLaunch,
    /// Flat 1,000 SOL raise; pro-rata token claim at graduation (no curve trading).
    PresaleFixed,
    /// Bonding curve gated to a merkle whitelist of wallets.
    PresaleWhitelist,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketStatus {
    Active,
    Graduated,
}

/// Global singleton — PDA ["config"]. Authority is a Squads multisig and can
/// only tune params; it can NEVER move user/curve funds.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub platform_treasury: Pubkey,
    pub trade_fee_bps: u16,
    pub graduation_fee_bps: u16,
    pub init_virtual_sol: u64,
    pub init_virtual_token: u64,
    pub curve_tokens: u64,
    pub lp_reserved_tokens: u64,
    pub graduation_sol_threshold: u64,
    pub presale_fixed_target: u64,
    pub paused: bool,
    pub launch_count: u64,
    pub bump: u8,
}

/// A launch — PDA ["market", mint]. Also the curve's accounting record. The
/// SOL + token reserves live in the Vault PDA / vault token account.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: LaunchMode,

    // ── Bonding curve (constant product on virtual reserves) ──
    pub virtual_sol: u64,
    pub virtual_token: u64,
    /// Real SOL collected on the curve (the graduation trigger).
    pub real_sol_reserves: u64,
    /// Curve tokens still available to sell.
    pub real_token_reserves: u64,
    /// Tokens held back for the LP, seeded into the DEX at graduation.
    pub lp_reserved_tokens: u64,

    // ── Presale-specific ──
    /// PRESALE_FIXED hard cap (lamports). 0 for other modes.
    pub fixed_raise_target: u64,
    /// PRESALE_FIXED running total contributed (lamports).
    pub total_contributed: u64,
    /// PRESALE_WHITELIST merkle root over allowed buyer wallets. Zero otherwise.
    pub whitelist_root: [u8; 32],

    pub status: MarketStatus,
    /// True once the curve is locked (post-graduation). No more buy/sell.
    pub finalized: bool,
    /// True once `migrate` has seeded the Sigma DEX pool (one-shot).
    pub migrated: bool,
    /// SOL reserved for the LP at graduation (set in `graduate`, moved into the
    /// DEX pool by `migrate`).
    pub lp_reserved_sol: u64,
    pub vault_bump: u8,
    pub bump: u8,
}

/// PRESALE_FIXED per-contributor record — PDA
/// ["contribution", market, user]. Drives the pro-rata token claim.
#[account]
#[derive(InitSpace)]
pub struct Contribution {
    pub market: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}
