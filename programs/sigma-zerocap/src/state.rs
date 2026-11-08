use anchor_lang::prelude::*;

/// PDA ["zerocap_config"]. The unlock threshold, in lamports of FDV, kept at
/// about $30K (founder 2026-11-08; was $10K) by Sigma's authority as SOL
/// moves (F3), and the sustained-FDV
/// rule beside it (F2c). There is no SOL/USD rate on chain, and a
/// creator-supplied threshold would let a hand-built create stamp a
/// 1-lamport unlock — so the numbers are program facts tuned by the same
/// authority-shaped key the launchpad's `Config` has. `record_grant` COPIES
/// all three into the grant, so retuning never moves an existing launch.
/// New fields are APPENDED after `bump` so every client offset stays true.
#[account]
#[derive(InitSpace)]
pub struct ZeroCapConfig {
    pub authority: Pubkey,
    /// FDV = mint.supply × virtual_sol / virtual_token, in lamports. > 0.
    pub unlock_fdv_lamports: u64,
    pub bump: u8,
    /// How long an armed hold must survive before `claim` opens. Within
    /// [MIN_UNLOCK_WINDOW_SECONDS, MAX_UNLOCK_WINDOW_SECONDS].
    pub unlock_window_seconds: i64,
    /// How far below the unlock the FDV may dip inside the window before a
    /// `challenge` resets the hold. ≤ MAX_CHALLENGE_BAND_BPS; 0 = strict.
    pub challenge_band_bps: u16,
}

/// PDA ["zerocap", mint]. One per Zero Capital launch, written by the
/// launchpad's CPI at creation. Field order is wire: the indexer and the app
/// read this account and the launchpad's IDL names it, so fields are APPENDED
/// only — the rule fields sit after the bumps for that reason.
#[account]
#[derive(InitSpace)]
pub struct ZeroCapGrant {
    pub mint: Pubkey,
    /// The wallet the grant is for (= Market.creator) — the only signer of
    /// `claim`, and the only authority the claim's destination ATA may have.
    pub creator: Pubkey,
    /// Base units minted into the vault — 3% of the final supply,
    /// 30_927_835_051_546 for the launchpad's 1e15 curve supply.
    pub amount: u64,
    /// The threshold stamped from `ZeroCapConfig` at creation.
    pub unlock_fdv_lamports: u64,
    pub granted_at: i64,
    /// 0 = unclaimed. Set once by `claim`; a second claim is `AlreadyClaimed`.
    pub claimed_at: i64,
    pub bump: u8,
    pub vault_bump: u8,
    /// Stamped from the config at `record_grant`, like the unlock: a retune
    /// never moves a running hold.
    pub unlock_window_seconds: i64,
    /// Stamped from the config at `record_grant`.
    pub challenge_band_bps: u16,
    /// 0 = not armed. Set by `arm`, zeroed by `challenge`, never touched by
    /// `claim` — a claimed grant keeps its last arm for the record.
    pub armed_at: i64,
    /// The FDV the arm that set `armed_at` read; 0 when unarmed. The card and
    /// the event show the figure that satisfied the level.
    pub armed_fdv_lamports: u64,
}
