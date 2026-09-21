use anchor_lang::prelude::*;

/// Global singleton — PDA ["config"].
///
/// ⚠️ NOT A MULTISIG TODAY — FUTURE WORK, NOT A CURRENT CONTROL. This said
/// "Authority is a Squads multisig". It is not: the recorded authority is a
/// plain System-Program-owned keypair that is also the BPF upgrade authority.
/// Multisig is deferred by founder decision; see docs/custom-pairs.md §5.7e-f.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    /// SOL recipient of the House (Sigma platform) share of every swap fee.
    /// MUST be set (non-default) at `initialize_config` — otherwise house
    /// fees would be sent to the all-zeros System Program and lost.
    pub treasury: Pubkey,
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
    /// Lamports tracked as the SOL side (mirrors the Pool PDA lamports above
    /// rent). The trading + LP math reads/writes these STORED reserves, never the
    /// raw account balances — so SOL sent directly to the Pool PDA, or tokens
    /// sent directly to the vault, OUTSIDE the program's instructions are surplus
    /// that is intentionally IGNORED. This is exactly what neutralizes the
    /// first-deposit donation / LP-share-inflation attack. Such post-graduation
    /// donations are not withdrawable (no sweep instruction, by design);
    /// pre-graduation balances are folded into the reserves by `seed_pool`.
    pub sol_reserves: u64,
    pub token_reserves: u64,
    pub lp_supply: u64,
    /// Display/mirror of the tier total (125 standard / 30 large). The swap fee
    /// math derives ALL bps from `large_cap` + constants, not from this field —
    /// it is kept only so off-chain readers see the current total. Set by
    /// `init_pool` (default) and `set_pool_tier`.
    pub fee_bps: u16,
    /// True once seeded by the launchpad graduation (liquidity locked).
    pub graduated: bool,
    /// Token creator — SOL recipient of the creator share of swap fees. Recorded
    /// during the launchpad `migrate → seed_pool` CPI from `market.creator`.
    /// `Pubkey::default()` for permissionless (externally `init_pool`'d) pools
    /// that never graduated through the launchpad; their creator share folds to
    /// the House (implements "creator share on our tokens only").
    pub creator: Pubkey,
    /// Fee tier. false = STANDARD ($69K–$15M, 125 bps); true = LARGE ($15M+,
    /// 30 bps). Flipped by `set_pool_tier` (authority/keeper) off the indexer's
    /// USD market cap — the chain can't read USD directly.
    pub large_cap: bool,
    pub auth_bump: u8,
    pub bump: u8,
}
