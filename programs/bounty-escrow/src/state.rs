use anchor_lang::prelude::*;

/// Escrow lifecycle. Mirrors the app's BountyEscrowStatus: the DB's UNFUNDED
/// stage has no on-chain counterpart — a Bounty account existing IS the proof
/// of funding (the deposit happens inside `create_bounty`, atomically).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum BountyState {
    /// Reward is in custody; shares may be approved + redeemed.
    Funded,
    /// Every winner slot has been paid (`paid == winners`). Only dust +
    /// rent remain, reclaimable via `close_bounty`.
    Released,
    /// Remaining funds returned to the poster.
    Refunded,
}

/// Global singleton — PDA ["config"]. ⚠️ The authority is NOT a multisig — that
/// is deferred future work, not a current control (docs/custom-pairs.md §5.7e-f).
/// It can
/// pause NEW bounties and act as an approval backstop; it has NO path that
/// moves funds anywhere except a ticketed claimer or the bounty's own poster.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub paused: bool,
    pub bump: u8,
}

/// One bounty's escrow — PDA ["bounty", bounty_id]. For native-SOL rewards
/// the pool lives as lamports ON this account (above `rent_reserve`); for SPL
/// rewards it lives in the ["vault", bounty] token account this PDA controls.
#[account]
#[derive(InitSpace)]
pub struct Bounty {
    /// Funder — the only account refunds can ever pay.
    pub poster: Pubkey,
    /// None = native SOL; Some = the SPL reward mint (USDC or a meme coin).
    pub mint: Option<Pubkey>,
    /// Full pool in base units, moved in at creation.
    pub amount: u64,
    /// Per-winner share, floor(amount / winners), snapshotted at creation —
    /// matches the app's claim-row snapshot. Dust (amount % winners) stays
    /// in custody and returns to the poster via refund/close.
    pub share: u64,
    /// Winner slots (1..=50), fixed at creation.
    pub winners: u16,
    /// Slots consumed by `approve_claim` (each mints one ClaimTicket).
    pub approved: u16,
    /// Shares paid out by `redeem`. `paid == winners` → Released.
    pub paid: u16,
    pub state: BountyState,
    /// The bounty's on-chain trust boundary (unix time, REQUIRED — at most a
    /// year out). Before it: only the poster controls approvals/refund.
    /// After it: `refund` turns permissionless (funds still go only to the
    /// poster) and the config authority may arbitrate approvals for workers
    /// whose poster vanished.
    pub refund_after: i64,
    /// SOL floor this account can never be debited below (its own rent).
    pub rent_reserve: u64,
    pub bump: u8,
    /// The app's bounty id (cuid) — also the PDA seed; stored for indexers.
    #[max_len(32)]
    pub bounty_id: String,
}

/// An approved winner slot — PDA ["claim", bounty, claimer]. Created only by
/// the poster (or config authority) via `approve_claim`; its existence IS the
/// on-chain approval, and `redeem` can pay ONLY its recorded claimer. Closed
/// on redeem (rent back to the poster), so a ticket can never pay twice.
#[account]
#[derive(InitSpace)]
pub struct ClaimTicket {
    pub bounty: Pubkey,
    pub claimer: Pubkey,
    /// Share pinned at approval time (== bounty.share).
    pub share: u64,
    /// When the approval happened — `revoke_claim` is locked until
    /// `approved_at + REVOKE_GRACE_SECS`, so a real winner always has a full
    /// week to redeem before anyone can un-approve them.
    pub approved_at: i64,
    pub bump: u8,
}
