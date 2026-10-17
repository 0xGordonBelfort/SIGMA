use anchor_lang::prelude::*;

/// PDA ["ph", mint, wallet]. Created by `enroll` (the claimant pays) on the
/// wallet's first claim. Absent ⇒ the wallet never claimed ⇒ never measured:
/// the hook passes every outflow from a wallet with no row, which is how
/// regular curve and AMM buyers stay untouched without a venue check.
#[account]
#[derive(InitSpace)]
pub struct PaperHandsRow {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    /// Cumulative allocation claimed — the base the free 20% is taken of.
    /// Only ever grows (`enroll` on a re-claim raises it).
    pub claimed: u64,
    /// The rolling clock: 0 = no window yet. Re-anchored by every outflow and
    /// by every grant, so a 24 h quiet spell resets the window.
    pub last_outflow_at: i64,
    /// Outflow inside the live window, tax payments included — the tax leaves
    /// the wallet through the same hook, so it is counted and prepaid for.
    pub window_outflow: u64,
    /// Allowance bought in the live window: Σ(excess + tax) over its grants.
    pub prepaid_excess: u64,
    pub bump: u8,
}
