use anchor_lang::prelude::*;

/// One entry of the share list.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Shareholder {
    pub address: Pubkey,
    pub share_bps: u16,
}

/// Per-mint — PDA ["sharing-config", mint]. THE CONFIG IS THE VAULT: both
/// venues credit their own ["fee_vault", config], this program claims those as
/// the config (the PDA signs as the vaults' `recipient`), and the lamports sit
/// here above the rent-exempt floor until a distribution pays them out. A
/// separate System-owned vault was rejected: moving lamports config → vault by
/// hand and then paying out of the vault by a System CPI unbalances the
/// instruction.
///
/// Allocated at exactly `CONFIG_SPACE` bytes. The fixed fields come first so
/// `mint` is at byte 8 + 3 for every list length.
///
/// No instruction closes, reassigns or resizes this account, and none may be
/// added: the DEX takes "pool.creator is this program's config for the mint"
/// as proof of a handed-over pool.
#[account]
pub struct SharingConfig {
    pub bump: u8,
    /// `CONFIG_VERSION`.
    pub version: u8,
    /// `STATUS_ACTIVE`. Nothing writes another value.
    pub status: u8,
    pub mint: Pubkey,
    /// The market's creator at creation. May write the list once, then holds
    /// no power: there is no transfer, no reset key and no second writer.
    pub admin: Pubkey,
    /// False until the one `update_fee_shares_v2`; true forever after. The
    /// write of the list and this flag are the same instruction, so "locked"
    /// and "the list is final" cannot come apart.
    pub admin_revoked: bool,
    /// 1..=MAX_SHAREHOLDERS entries summing to `BPS`. [(admin, 10_000)] from
    /// creation until the lock.
    pub shareholders: Vec<Shareholder>,
    /// Same length and order as `shareholders`: lamports already split to a
    /// shareholder who could not be credited at the time (an empty or
    /// program-owned wallet). They stay in this account, are excluded from
    /// every later split, and go to that shareholder alone the first time it
    /// can be paid.
    pub owed: Vec<u64>,
}
