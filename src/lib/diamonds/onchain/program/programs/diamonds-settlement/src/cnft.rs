//! Bubblegum v2 compressed-NFT transfer CPI — the asset-move half of `buy`.
//!
//! ## Why this is its own module
//! A diamond is a compressed NFT: a 32-byte leaf in a concurrent merkle tree,
//! NOT an SPL token in an account. So unlike Fable 5's launchpad (which moves
//! SPL tokens out of a vault with `token::transfer`), we cannot `token::transfer`
//! anything. The transfer is a CPI into the Bubblegum program that proves the
//! current leaf, hashes a new leaf with `new_leaf_owner = buyer`, and replaces
//! it in the tree.
//!
//! ## The delegate model
//! The Listing PDA is set as the leaf **delegate** when the seller lists (a
//! client-side Bubblegum `delegateV2` the seller signs as owner — see README).
//! At settle we sign the transfer AS that delegate via `invoke_signed` with the
//! Listing PDA seeds; Bubblegum checks the delegate signature instead of the
//! owner's. A Bubblegum transfer auto-resets the delegate, so the sale
//! self-clears the delegation.
//!
//! ## v2 program stack (we minted into a v2 tree — MPL-Core collection)
//! - Bubblegum:            BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY
//! - MPL account-compression (mcmt): mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW
//! - MPL noop (v2 log wrapper):      mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3 (VERIFY)
//!
//! ## ⚠️ INTEGRATION BOUNDARY — verify before enabling
//! The exact v2 `transferV2` Anchor discriminator, the precise account ORDER,
//! and which accounts are optional/signer are version-sensitive and cannot be
//! compile-checked in this scaffold. They MUST be confirmed against the pinned
//! `mpl-bubblegum` crate (its generated IDL / `TransferV2` builder) during the
//! devnet build. Until then the live CPI is gated behind the
//! `cnft-cpi-verified` cargo feature (OFF by default) and `transfer_to_buyer`
//! returns `CnftTransferNotWired` — the program is safe and never issues a
//! wrong transfer. Recommended once pinned: replace the manual instruction
//! build below with `mpl_bubblegum::instructions::TransferV2CpiBuilder`.

use crate::errors::DiamondSettlementError;
use anchor_lang::prelude::*;

/// Bubblegum program (same id for v1 + v2; v2 = different instructions).
pub const BUBBLEGUM_PROGRAM_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
/// MPL account-compression (the v2 fork — NOT the SPL `cmtDvX…`).
pub const MPL_ACCOUNT_COMPRESSION_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
/// MPL noop / log-wrapper (v2). VERIFY against the crate before enabling.
pub const MPL_NOOP_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");

/// Anchor instruction discriminator for Bubblegum `transfer_v2`
/// = first 8 bytes of sha256("global:transfer_v2").
/// ⚠️ PLACEHOLDER — replace with the real value from the pinned crate's IDL.
pub const TRANSFER_V2_DISCRIMINATOR: [u8; 8] = [0; 8];

/// The proof-independent leaf args, fetched fresh per purchase from DAS
/// `getAssetWithProof` (never cached — hashes change on metadata updates).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct TransferV2Args {
    /// Current merkle root.
    pub root: [u8; 32],
    /// Hash of the leaf's metadata.
    pub data_hash: [u8; 32],
    /// Hash of the leaf's creators.
    pub creator_hash: [u8; 32],
    /// Leaf nonce (== leaf index for an append-only tree).
    pub nonce: u64,
    /// Leaf index in the tree.
    pub index: u32,
}

/// Accounts the settle ix forwards into the Bubblegum transfer. Ordering here is
/// the *documented intent*; the canonical order is pinned during devnet
/// integration (see module header).
pub struct TransferV2Accounts<'info> {
    /// Tree config / tree authority PDA (owned by Bubblegum).
    pub tree_config: AccountInfo<'info>,
    /// Current leaf owner (the seller).
    pub leaf_owner: AccountInfo<'info>,
    /// Leaf delegate — the Listing PDA, our `invoke_signed` signer.
    pub leaf_delegate: AccountInfo<'info>,
    /// New owner = the buyer.
    pub new_leaf_owner: AccountInfo<'info>,
    /// The concurrent merkle tree account (mut).
    pub merkle_tree: AccountInfo<'info>,
    /// The MPL-Core collection the cNFT belongs to.
    pub core_collection: AccountInfo<'info>,
    /// MPL noop / log wrapper.
    pub log_wrapper: AccountInfo<'info>,
    /// MPL account-compression program.
    pub compression_program: AccountInfo<'info>,
    /// System program.
    pub system_program: AccountInfo<'info>,
    /// Bubblegum program (the CPI target).
    pub bubblegum_program: AccountInfo<'info>,
}

/// Transfer the diamond cNFT to the buyer, signing as the Listing PDA delegate.
///
/// `proof` = the merkle proof nodes (canopy-truncated) passed as
/// `ctx.remaining_accounts`; appended as read-only metas in order.
/// `signer_seeds` = the Listing PDA seeds incl. bump, e.g.
/// `&[LISTING_SEED, asset_id.as_ref(), &[bump]]`.
#[allow(unused_variables)]
pub fn transfer_to_buyer<'a>(
    accounts: &TransferV2Accounts<'a>,
    args: &TransferV2Args,
    proof: &[AccountInfo<'a>],
    signer_seeds: &[&[u8]],
) -> Result<()> {
    #[cfg(not(feature = "cnft-cpi-verified"))]
    {
        // Scaffold guard: the live CPI is not yet ABI-verified against the
        // pinned mpl-bubblegum crate. Fail closed so `buy` can never half-settle
        // (SOL moved, NFT not) before the integration is confirmed on devnet.
        return Err(error!(DiamondSettlementError::CnftTransferNotWired));
    }

    #[cfg(feature = "cnft-cpi-verified")]
    {
        use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
        use anchor_lang::solana_program::program::invoke_signed;

        if proof.is_empty() {
            return Err(error!(DiamondSettlementError::InvalidProof));
        }

        // Instruction data = discriminator || borsh(args).
        let mut data = Vec::with_capacity(8 + 32 * 3 + 8 + 4);
        data.extend_from_slice(&TRANSFER_V2_DISCRIMINATOR);
        args.serialize(&mut data)?;

        // Fixed account metas (order pinned during integration).
        let mut metas = vec![
            AccountMeta::new_readonly(*accounts.tree_config.key, false),
            AccountMeta::new_readonly(*accounts.leaf_owner.key, false),
            // The delegate (Listing PDA) signs via invoke_signed.
            AccountMeta::new_readonly(*accounts.leaf_delegate.key, true),
            AccountMeta::new_readonly(*accounts.new_leaf_owner.key, false),
            AccountMeta::new(*accounts.merkle_tree.key, false),
            AccountMeta::new_readonly(*accounts.core_collection.key, false),
            AccountMeta::new_readonly(*accounts.log_wrapper.key, false),
            AccountMeta::new_readonly(*accounts.compression_program.key, false),
            AccountMeta::new_readonly(*accounts.system_program.key, false),
        ];
        // Proof nodes ride as ordered read-only metas (canopy truncates this to
        // ~4 nodes for our depth-15/canopy-11 tree).
        for node in proof.iter() {
            metas.push(AccountMeta::new_readonly(*node.key, false));
        }

        let ix = Instruction {
            program_id: *accounts.bubblegum_program.key,
            accounts: metas,
            data,
        };

        // AccountInfos in the same order as the metas, then the proof nodes.
        let mut infos = vec![
            accounts.tree_config.clone(),
            accounts.leaf_owner.clone(),
            accounts.leaf_delegate.clone(),
            accounts.new_leaf_owner.clone(),
            accounts.merkle_tree.clone(),
            accounts.core_collection.clone(),
            accounts.log_wrapper.clone(),
            accounts.compression_program.clone(),
            accounts.system_program.clone(),
            accounts.bubblegum_program.clone(),
        ];
        infos.extend(proof.iter().cloned());

        invoke_signed(&ix, &infos, &[signer_seeds])?;
        return Ok(());
    }
}
