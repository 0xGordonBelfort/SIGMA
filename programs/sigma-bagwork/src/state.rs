use anchor_lang::prelude::*;

/// Per-launch config and the reflection accumulator's index — PDA ["bagwork", mint].
///
/// One row for the whole launch. The index is the Synthetix/MasterChef shape:
/// `acc_per_share` grows by tax × 2^64 / eligible_supply on every taxed
/// movement, and a holder's claimable is pending + tracked_balance ×
/// (acc_per_share − acc_paid) / 2^64. Nothing loops over holders.
#[account]
#[derive(InitSpace)]
pub struct BagworkConfig {
    pub mint: Pubkey,
    /// The creator's reflection tax, 0..=300 bps. Immutable: the mint's
    /// transfer-fee config carries the same rate with its authority burned.
    pub tax_bps: u16,
    // ── The venue's own accounts (A9): counterparties, never holders ──
    pub curve_vault_authority: Pubkey,
    pub pool: Pubkey,
    pub big_red: Pubkey,
    pub accumulator_authority: Pubkey,
    pub accumulator_vault: Pubkey,
    /// The DEX pool of the venue's dollar stable (["pool", stable_mint]):
    /// SOL's dollar price, read live for the floor (spec §4.6).
    pub quote_usd_pool: Pubkey,
    pub stable_decimals: u8,
    // ── The accumulator ──
    pub acc_per_share: u128,
    pub eligible_supply: u64,
    /// Cumulative tax ever counted as the accumulator's income, in base units.
    /// Monotone; unchanged by claims.
    pub total_tax_collected: u64,
    /// Tax counted while no wallet was eligible; folded in at the next
    /// distribution with a recipient rather than stranded.
    pub undistributed_tax: u64,
    pub bump: u8,
}

/// One wallet's row — PDA ["holder", mint, wallet]. Constant size, created by
/// `enroll` (anyone may pay the rent for any wallet; it grants nothing).
///
/// `tracked_balance` is the sum of the wallet's token accounts for this mint as
/// seen through the hook since enrollment: every movement of the mint passes
/// the hook, so it stays exact for any account enrolled with its balance.
#[account]
#[derive(InitSpace)]
pub struct HolderState {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub acc_paid: u128,
    pub pending: u64,
    pub tracked_balance: u64,
    pub disqualified: bool,
    /// The wallet's last outflow; the window stays live 24 h from it (A8).
    pub last_outflow_at: i64,
    pub window_base: u64,
    pub window_outflow: u64,
    pub bump: u8,
}

/// The prefix of sigma-launchpad's `Market` (state.rs), read by field order
/// after the 8-byte discriminator. ⚠️ MUST track that struct's leading fields:
/// mint, creator, launch_mode, virtual_sol, virtual_token, real_sol_reserves,
/// real_token_reserves, lp_reserved_tokens, fixed_raise_target,
/// total_contributed, whitelist_root, status, finalized, migrated. No crate
/// dependency, deliberately: the launchpad depends on this crate for its CPIs,
/// and a cycle is not expressible.
#[derive(AnchorDeserialize)]
pub struct MarketPrefix {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: u8,
    pub virtual_sol: u64,
    pub virtual_token: u64,
    pub real_sol_reserves: u64,
    pub real_token_reserves: u64,
    pub lp_reserved_tokens: u64,
    pub fixed_raise_target: u64,
    pub total_contributed: u64,
    pub whitelist_root: [u8; 32],
    pub status: u8,
    pub finalized: bool,
    pub migrated: bool,
}

/// The prefix of sigma-dex's `Pool` (state.rs): token_mint, lp_mint,
/// sol_reserves, token_reserves, lp_supply, fee_bps, graduated. Same rule.
#[derive(AnchorDeserialize)]
pub struct PoolPrefix {
    pub token_mint: Pubkey,
    pub lp_mint: Pubkey,
    pub sol_reserves: u64,
    pub token_reserves: u64,
    pub lp_supply: u64,
    pub fee_bps: u16,
    pub graduated: bool,
}
