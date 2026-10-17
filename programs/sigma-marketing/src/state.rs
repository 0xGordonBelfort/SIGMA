use anchor_lang::prelude::*;

/// Global singleton — PDA ["config"]. The authority publishes snapshots and
/// can pause NEW allocations; it has no path that moves tokens anywhere but
/// a proven claimant or the allocation's own founder.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub paused: bool,
    pub bump: u8,
}

/// One coin's marketing allocation — PDA ["allocation", mint]. Opened by the
/// launchpad's `create_launch_marketing` through `init_allocation`, which
/// then mints `reserved` into the ["marketing_vault", mint] token account
/// this PDA controls. Immutable after creation except the snapshot fields
/// (written by the authority) and the claim/sweep counters (written by the
/// program).
///
/// FIELD ORDER IS THE WIRE. Two readers decode this by byte offset and never
/// through this crate: the app client (`src/lib/marketing/onchain/encode.ts`)
/// and the sigma-paperhands hook, which pins `mint` at 8 and `launch_at` at
/// 82 (its constants.rs). Append only; never reorder.
#[account]
#[derive(InitSpace)]
pub struct Allocation {
    pub mint: Pubkey,
    /// The launch creator — the only account `sweep` and the paper-hands tax
    /// can pay.
    pub founder: Pubkey,
    /// Locked at creation.
    pub allocation_bps: u16,
    /// TOTAL_SUPPLY × bps / 10_000, base units — minted into the vault by the
    /// launchpad right after `init_allocation` returns. Every share and cap
    /// is a fraction of this.
    pub reserved: u64,
    /// Creation clock; every window below is measured from here.
    pub launch_at: i64,
    /// launch_at + CLAIM_WINDOW_SECONDS: the threshold must be met by then.
    pub claim_end: i64,
    /// launch_at + TAX_PERIOD_SECONDS: the hook stops measuring after this.
    pub tax_end: i64,
    /// Per-wallet cap as a share of `reserved`.
    pub wallet_cap_bps: u16,
    pub threshold_wallets: u16,
    /// Latched true by a qualifying snapshot, never cleared — a later, smaller
    /// snapshot cannot retroactively turn claims off.
    pub threshold_met: bool,
    /// Zero until the first publish.
    pub snapshot_root: [u8; 32],
    pub total_points: u64,
    pub participant_count: u32,
    pub snapshot_version: u32,
    pub snapshot_at: i64,
    pub total_claimed: u64,
    /// Unique wallets that have claimed ≥ 1 base unit.
    pub claimant_count: u32,
    pub swept: bool,
    pub vault_bump: u8,
    pub bump: u8,
}

/// One wallet's running claim tally — PDA ["claim", allocation, claimant].
/// `claim` pays only the delta between the wallet's current entitlement and
/// this, so a re-snapshot that raised a share settles itself on the next
/// claim and one that lowered it pays nothing more. Its existence is also
/// what lets a wallet owe the paper-hands tax.
#[account]
#[derive(InitSpace)]
pub struct Claim {
    pub allocation: Pubkey,
    pub claimant: Pubkey,
    pub claimed: u64,
    pub bump: u8,
}
