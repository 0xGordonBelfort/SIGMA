//! The marketing bolt-on's three accounts, all launchpad-owned
//! (docs/fee-split-pivot-2026-10-11.md §6.2). Ported from `sigma-marketing`'s
//! `Allocation` / `Claim` / `Config` with the pivot's renames: the window is
//! per-launch (`window_seconds`), `tax_end` is gone (the tax period anchors
//! on the wallet's FIRST CLAIM and lives in the hook's `PaperHandsRow` —
//! O11), and `swept` became `settled` because both paths now BURN.
//!
//! FIELD ORDER IS THE WIRE. The app client decodes `MarketingAllocation` by
//! byte offset, never through this crate; the `*_OFFSET` constants below are
//! that contract and the tests at the bottom pin every one of them against a
//! real serialization. Append only; never reorder.

use anchor_lang::prelude::*;

/// One coin's airdrop allocation — PDA ["allocation", mint]
/// (`MARKETING_ALLOCATION_SEED`). Written by `create_launch_split` through
/// `marketing::init_allocation` in the same transaction as the market; the
/// create then mints `reserved` into the ["marketing_vault", mint] token
/// account, whose authority is the MARKET PDA (not this one — one signer
/// covers the sigma_gold CPIs and the vault moves). Immutable after creation
/// except the snapshot fields (written by the marketing authority) and the
/// claim / settle counters (written by the program).
#[account]
#[derive(InitSpace)]
pub struct MarketingAllocation {
    pub mint: Pubkey,
    /// The launch creator. Never claims (`MarketingFounderCannotClaim`); the
    /// dev leg of the paper-hands tax is paid to its ATA.
    pub founder: Pubkey,
    /// Whole percents of supply as bps: 100..=2000, a multiple of 100.
    pub allocation_bps: u16,
    /// TOTAL_SUPPLY × bps / 10_000, base units — minted into the vault by the
    /// create right after `init_allocation` fills this. Every share and cap is
    /// a fraction of this.
    pub reserved: u64,
    /// Creation clock.
    pub launch_at: i64,
    /// launch_at + window_seconds: the threshold must be met by then; no
    /// snapshot can be published after it.
    pub claim_end: i64,
    /// The creator-chosen airdrop window, 86_400..=1_814_400 (24 h to 21 d).
    pub window_seconds: u32,
    /// Per-wallet cap as a share of `reserved` (500 = 5%).
    pub wallet_cap_bps: u16,
    /// (allocation_bps / 100) × 5 — "five wallets per percent".
    pub threshold_wallets: u16,
    /// Latched true by a qualifying snapshot, never cleared — a later, thinner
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
    /// True once `settle_marketing` burned the remainder. Terminal.
    pub settled: bool,
    pub vault_bump: u8,
    pub bump: u8,
}

/// One wallet's running claim tally — PDA ["mclaim", allocation, claimant]
/// (`MARKETING_CLAIM_SEED`; not "claim", which the launchpad's own namespace
/// could confuse with a presale claim). `claim_marketing` pays only the delta
/// between the wallet's current entitlement and this, so a re-snapshot that
/// raised a share settles itself on the next claim and one that lowered it
/// pays nothing more. Its existence is what lets a wallet owe the paper-hands
/// tax (`pay_paper_hands_tax` refuses a wallet without one).
#[account]
#[derive(InitSpace)]
pub struct MarketingClaim {
    pub allocation: Pubkey,
    pub claimant: Pubkey,
    pub claimed: u64,
    pub bump: u8,
}

/// The snapshot publisher — PDA ["marketing_authority"]
/// (`MARKETING_AUTHORITY_SEED`), a singleton set by the launchpad's
/// `Config.authority` through `set_marketing_authority`. It publishes merkle
/// roots and nothing else: no path here lets it move a token.
#[account]
#[derive(InitSpace)]
pub struct MarketingAuthority {
    pub authority: Pubkey,
    pub bump: u8,
}

/* ── Byte layout, for the offset reader (the app client) ──────────────────── */

/// 8 + 170.
pub const MARKETING_ALLOCATION_LEN: usize = 8 + MarketingAllocation::INIT_SPACE;
pub const MA_MINT_OFFSET: usize = 8;
pub const MA_FOUNDER_OFFSET: usize = 40;
pub const MA_ALLOCATION_BPS_OFFSET: usize = 72;
pub const MA_RESERVED_OFFSET: usize = 74;
pub const MA_LAUNCH_AT_OFFSET: usize = 82;
pub const MA_CLAIM_END_OFFSET: usize = 90;
pub const MA_WINDOW_SECONDS_OFFSET: usize = 98;
pub const MA_WALLET_CAP_BPS_OFFSET: usize = 102;
pub const MA_THRESHOLD_WALLETS_OFFSET: usize = 104;
pub const MA_THRESHOLD_MET_OFFSET: usize = 106;
pub const MA_SNAPSHOT_ROOT_OFFSET: usize = 107;
pub const MA_TOTAL_POINTS_OFFSET: usize = 139;
pub const MA_PARTICIPANT_COUNT_OFFSET: usize = 147;
pub const MA_SNAPSHOT_VERSION_OFFSET: usize = 151;
pub const MA_SNAPSHOT_AT_OFFSET: usize = 155;
pub const MA_TOTAL_CLAIMED_OFFSET: usize = 163;
pub const MA_CLAIMANT_COUNT_OFFSET: usize = 171;
pub const MA_SETTLED_OFFSET: usize = 175;
pub const MA_VAULT_BUMP_OFFSET: usize = 176;
pub const MA_BUMP_OFFSET: usize = 177;

/// 8 + 73.
pub const MARKETING_CLAIM_LEN: usize = 8 + MarketingClaim::INIT_SPACE;
pub const MC_ALLOCATION_OFFSET: usize = 8;
pub const MC_CLAIMANT_OFFSET: usize = 40;
pub const MC_CLAIMED_OFFSET: usize = 72;
pub const MC_BUMP_OFFSET: usize = 80;

/// 8 + 33.
pub const MARKETING_AUTHORITY_LEN: usize = 8 + MarketingAuthority::INIT_SPACE;

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::Discriminator;

    #[test]
    fn marketing_allocation_is_178_bytes() {
        assert_eq!(MARKETING_ALLOCATION_LEN, 178);
        assert_eq!(MA_BUMP_OFFSET + 1, MARKETING_ALLOCATION_LEN, "bump is the last byte");
    }

    #[test]
    fn marketing_claim_is_81_bytes() {
        assert_eq!(MARKETING_CLAIM_LEN, 81);
        assert_eq!(MC_BUMP_OFFSET + 1, MARKETING_CLAIM_LEN);
    }

    #[test]
    fn marketing_authority_is_41_bytes() {
        assert_eq!(MARKETING_AUTHORITY_LEN, 41);
    }

    /// The contract's bytes (§6.2): sha256("account:MarketingAllocation")[..8]
    /// and sha256("account:MarketingClaim")[..8].
    #[test]
    fn discriminators_are_the_contracts() {
        assert_eq!(MarketingAllocation::DISCRIMINATOR, &[66, 95, 177, 36, 105, 45, 65, 157]);
        assert_eq!(MarketingClaim::DISCRIMINATOR, &[35, 129, 154, 98, 226, 23, 90, 19]);
        // Not in the contract; pinned so the client can key on it too.
        assert_eq!(MarketingAuthority::DISCRIMINATOR, &[164, 58, 212, 178, 197, 232, 9, 143]);
    }

    /// Every offset constant checked against a REAL serialization with a
    /// distinct value in every field — not against a sum written in prose.
    #[test]
    fn allocation_offsets_match_a_real_serialization() {
        let a = MarketingAllocation {
            mint: Pubkey::new_from_array([1u8; 32]),
            founder: Pubkey::new_from_array([2u8; 32]),
            allocation_bps: 0x0304,
            reserved: 0x0505_0505_0505_0505,
            launch_at: 0x0606_0606_0606_0606,
            claim_end: 0x0707_0707_0707_0707,
            window_seconds: 0x0808_0808,
            wallet_cap_bps: 0x0909,
            threshold_wallets: 0x0a0a,
            threshold_met: true,
            snapshot_root: [0x0b; 32],
            total_points: 0x0c0c_0c0c_0c0c_0c0c,
            participant_count: 0x0d0d_0d0d,
            snapshot_version: 0x0e0e_0e0e,
            snapshot_at: 0x0f0f_0f0f_0f0f_0f0f,
            total_claimed: 0x1010_1010_1010_1010,
            claimant_count: 0x1111_1111,
            settled: true,
            vault_bump: 0x12,
            bump: 0x13,
        };
        let mut buf = Vec::new();
        a.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), MARKETING_ALLOCATION_LEN);
        assert_eq!(&buf[..8], MarketingAllocation::DISCRIMINATOR);
        assert_eq!(&buf[MA_MINT_OFFSET..MA_MINT_OFFSET + 32], &[1u8; 32]);
        assert_eq!(&buf[MA_FOUNDER_OFFSET..MA_FOUNDER_OFFSET + 32], &[2u8; 32]);
        let u16_at = |o: usize| u16::from_le_bytes([buf[o], buf[o + 1]]);
        let u32_at = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());
        let u64_at = |o: usize| u64::from_le_bytes(buf[o..o + 8].try_into().unwrap());
        assert_eq!(u16_at(MA_ALLOCATION_BPS_OFFSET), 0x0304);
        assert_eq!(u64_at(MA_RESERVED_OFFSET), 0x0505_0505_0505_0505);
        assert_eq!(u64_at(MA_LAUNCH_AT_OFFSET), 0x0606_0606_0606_0606);
        assert_eq!(u64_at(MA_CLAIM_END_OFFSET), 0x0707_0707_0707_0707);
        assert_eq!(u32_at(MA_WINDOW_SECONDS_OFFSET), 0x0808_0808);
        assert_eq!(u16_at(MA_WALLET_CAP_BPS_OFFSET), 0x0909);
        assert_eq!(u16_at(MA_THRESHOLD_WALLETS_OFFSET), 0x0a0a);
        assert_eq!(buf[MA_THRESHOLD_MET_OFFSET], 1);
        assert_eq!(&buf[MA_SNAPSHOT_ROOT_OFFSET..MA_SNAPSHOT_ROOT_OFFSET + 32], &[0x0b; 32]);
        assert_eq!(u64_at(MA_TOTAL_POINTS_OFFSET), 0x0c0c_0c0c_0c0c_0c0c);
        assert_eq!(u32_at(MA_PARTICIPANT_COUNT_OFFSET), 0x0d0d_0d0d);
        assert_eq!(u32_at(MA_SNAPSHOT_VERSION_OFFSET), 0x0e0e_0e0e);
        assert_eq!(u64_at(MA_SNAPSHOT_AT_OFFSET), 0x0f0f_0f0f_0f0f_0f0f);
        assert_eq!(u64_at(MA_TOTAL_CLAIMED_OFFSET), 0x1010_1010_1010_1010);
        assert_eq!(u32_at(MA_CLAIMANT_COUNT_OFFSET), 0x1111_1111);
        assert_eq!(buf[MA_SETTLED_OFFSET], 1);
        assert_eq!(buf[MA_VAULT_BUMP_OFFSET], 0x12);
        assert_eq!(buf[MA_BUMP_OFFSET], 0x13);
    }

    #[test]
    fn claim_offsets_match_a_real_serialization() {
        let c = MarketingClaim {
            allocation: Pubkey::new_from_array([1u8; 32]),
            claimant: Pubkey::new_from_array([2u8; 32]),
            claimed: 0x0303_0303_0303_0303,
            bump: 0x04,
        };
        let mut buf = Vec::new();
        c.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), MARKETING_CLAIM_LEN);
        assert_eq!(&buf[..8], MarketingClaim::DISCRIMINATOR);
        assert_eq!(&buf[MC_ALLOCATION_OFFSET..MC_ALLOCATION_OFFSET + 32], &[1u8; 32]);
        assert_eq!(&buf[MC_CLAIMANT_OFFSET..MC_CLAIMANT_OFFSET + 32], &[2u8; 32]);
        assert_eq!(
            u64::from_le_bytes(buf[MC_CLAIMED_OFFSET..MC_CLAIMED_OFFSET + 8].try_into().unwrap()),
            0x0303_0303_0303_0303
        );
        assert_eq!(buf[MC_BUMP_OFFSET], 0x04);
    }
}
