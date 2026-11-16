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
    /// INERT DISPLAY LEFTOVER — kept so the account keeps its 126 bytes.
    /// Written once by `init_pool` (`Config.default_fee_bps`, 130) and by
    /// nothing else since `set_pool_tier` was retired (2026-11-15). No fee
    /// math reads it, and it does NOT say what a swap is charged: that is
    /// computed per swap from the reserves (`constants::swap_tier_is_large`).
    pub fee_bps: u16,
    /// True once seeded by the launchpad graduation (liquidity locked).
    pub graduated: bool,
    /// Token creator — SOL recipient of the creator share of swap fees. Recorded
    /// during the launchpad `migrate → seed_pool` CPI from `market.creator`.
    /// `Pubkey::default()` for permissionless (externally `init_pool`'d) pools
    /// that never graduated through the launchpad; their creator share folds to
    /// the House (implements "creator share on our tokens only").
    pub creator: Pubkey,
    /// INERT DISPLAY LEFTOVER — NOTHING ON CHAIN READS THIS TO PRICE
    /// ANYTHING. It was the fee-tier flag an authority/keeper was to flip off
    /// a USD market cap; the tier is now computed on every swap from the
    /// pool's own pre-trade reserves and the mint's live supply
    /// (`constants::swap_tier_is_large`, founder 2026-11-15), and
    /// `set_pool_tier` refuses, so this byte stays whatever it was — `false`
    /// on every pool `init_pool` creates. It is kept only because removing it
    /// would move `auth_bump` and `bump` under every existing pool.
    pub large_cap: bool,
    pub auth_bump: u8,
    pub bump: u8,
}

/// A pool's quote asset — PDA ["pool_quote", token_mint]. ABSENT MEANS SOL.
///
/// On a pool that has one, `Pool.sol_reserves` counts QUOTE BASE UNITS rather
/// than lamports, and the quote itself sits in the vault below instead of as
/// lamports on the Pool PDA. A u64 is a u64; only the unit changes, and this
/// account names it. `Pool` keeps all 126 of its bytes and every existing pool
/// keeps decoding.
#[account]
#[derive(InitSpace)]
pub struct PoolQuote {
    /// The pool this belongs to. Redundant with the seed, kept so a decoded
    /// account is self-describing — same rule as BigRedState and QuoteConfig.
    pub token_mint: Pubkey,
    pub quote_mint: Pubkey,
    /// Read from the mint at init and STORED. A decimals value re-read per
    /// trade from a passed account is a decimals value the caller chooses.
    pub quote_decimals: u8,
    /// spl-token or token-2022, pinned by the pool rather than by whoever
    /// builds the transaction.
    pub quote_token_program: Pubkey,
    pub vault_bump: u8,
    pub bump: u8,
}
