use anchor_lang::prelude::*;

use crate::state::Shareholder;

/// `create_fee_sharing_config`: the config exists and the launchpad has
/// recorded it as the receiver of this mint's whole creator leg. The list is
/// [(admin, 10_000)] and still unlocked.
#[event]
pub struct FeeSharingConfigCreated {
    pub mint: Pubkey,
    pub config: Pubkey,
    pub admin: Pubkey,
}

/// `update_fee_shares_v2`: the list is written and final. `paid_to_admin` is
/// everything that accrued under the old list, paid before the new one applies.
#[event]
pub struct FeeSharesLocked {
    pub mint: Pubkey,
    pub config: Pubkey,
    pub admin: Pubkey,
    pub paid_to_admin: u64,
    pub shareholders: Vec<Shareholder>,
}

/// Lamports claimed from each venue's ["fee_vault", config] into the config.
/// Emitted by the lock and by every distribution that moved anything; a venue
/// whose vault held nothing above its rent floor reports 0.
#[event]
pub struct CreatorFeesSwept {
    pub mint: Pubkey,
    pub config: Pubkey,
    pub launchpad_amount: u64,
    pub dex_amount: u64,
}

/// `distribute_creator_fees_v2`, once per call. `distributable` is what was
/// split this round; `paid` left the config (it includes earlier deferrals
/// settled now); `owed` is the total still earmarked afterwards; `dust` is
/// the rounding remainder, left unearmarked for the next round.
#[event]
pub struct CreatorFeesDistributed {
    pub mint: Pubkey,
    pub config: Pubkey,
    pub distributable: u64,
    pub paid: u64,
    pub owed: u64,
    pub dust: u64,
}

/// One shareholder could not be credited this round. `owed` is their whole
/// earmarked balance, held in the config for them alone.
#[event]
pub struct ShareDeferred {
    pub mint: Pubkey,
    pub shareholder: Pubkey,
    pub owed: u64,
}
