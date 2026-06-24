//! Bubblegum v2 compressed-NFT transfer CPI — the asset-move half of `buy`.
//!
//! ## Why this is its own module
//! A diamond is a compressed NFT: a 32-byte leaf in a concurrent merkle tree,
//! NOT an SPL token in an account. So we cannot `token::transfer` anything — the
//! transfer is a CPI into Bubblegum that proves the current leaf, hashes a new
//! leaf with `new_leaf_owner = buyer`, and replaces it in the tree.
//!
//! ## The delegate model (verified against the v2 docs)
//! The Listing PDA is set as the leaf **delegate** when the seller lists (a
//! client-side Bubblegum `delegateV2` the seller signs as owner). At settle we
//! sign the transfer AS that delegate: Bubblegum v2 lets you "provide the leaf
//! delegate account as a Signer instead of the leaf owner," so the Listing PDA
//! is passed as BOTH `authority` (the signer, via `invoke_signed`) and
//! `leaf_delegate`. A Bubblegum transfer auto-resets the delegate to the new
//! owner, so the sale self-clears the delegation.
//!
//! ## v2 program stack (confirmed from the mpl-bubblegum source)
//! - Bubblegum:               BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY
//! - MPL account-compression: mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW
//! - MPL noop (log wrapper):  mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3
//!
//! Built with `mpl_bubblegum::instructions::TransferV2CpiBuilder` so the
//! discriminator, account order, and arg encoding come straight from the pinned
//! client crate (no hand-rolled instruction bytes).

use anchor_lang::prelude::*;
use mpl_bubblegum::instructions::{DelegateV2CpiBuilder, TransferV2CpiBuilder};

/// Bubblegum program (same id for v1 + v2; v2 = different instructions).
pub const BUBBLEGUM_PROGRAM_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
/// MPL account-compression (the v2 fork — NOT the SPL `cmtDvX…`).
pub const MPL_ACCOUNT_COMPRESSION_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
/// MPL noop / log-wrapper (v2). Verified == the crate's transferV2 default.
pub const MPL_NOOP_ID: Pubkey =
    anchor_lang::solana_program::pubkey!("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");

/// The proof-independent leaf args, fetched fresh per purchase from DAS
/// `getAssetWithProof` (never cached; hashes change on metadata updates).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct TransferV2Args {
    /// Current merkle root.
    pub root: [u8; 32],
    /// Hash of the leaf's metadata data.
    pub data_hash: [u8; 32],
    /// Hash of the leaf's creators.
    pub creator_hash: [u8; 32],
    /// Hash of the leaf's extra asset data (v2 leaf component).
    pub asset_data_hash: [u8; 32],
    /// v2 leaf flags byte.
    pub flags: u8,
    /// Leaf nonce (== leaf index for an append-only tree).
    pub nonce: u64,
    /// Leaf index in the tree.
    pub index: u32,
}

/// Accounts the settle ix forwards into the Bubblegum transfer.
pub struct TransferV2Accounts<'info> {
    /// Tree config / tree authority PDA (owned by Bubblegum).
    pub tree_config: AccountInfo<'info>,
    /// Current leaf owner (the seller).
    pub leaf_owner: AccountInfo<'info>,
    /// Leaf delegate AND authority — the Listing PDA, our `invoke_signed` signer.
    pub leaf_delegate: AccountInfo<'info>,
    /// New owner = the buyer. Also the payer (writable signer).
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
/// `ctx.remaining_accounts`, forwarded as read-only metas in order.
/// `signer_seeds` = the Listing PDA seeds incl. bump, e.g.
/// `&[LISTING_SEED, asset_id.as_ref(), &[bump]]`.
pub fn transfer_to_buyer<'a>(
    accounts: &TransferV2Accounts<'a>,
    args: &TransferV2Args,
    proof: &[AccountInfo<'a>],
    signer_seeds: &[&[u8]],
) -> Result<()> {
    let mut cpi = TransferV2CpiBuilder::new(&accounts.bubblegum_program);
    cpi.tree_config(&accounts.tree_config)
        // buyer pays the rent/fees for the tree write
        .payer(&accounts.new_leaf_owner)
        // the Listing PDA authorizes the transfer (signs via invoke_signed)
        .authority(Some(&accounts.leaf_delegate))
        .leaf_owner(&accounts.leaf_owner)
        .leaf_delegate(Some(&accounts.leaf_delegate))
        .new_leaf_owner(&accounts.new_leaf_owner)
        .merkle_tree(&accounts.merkle_tree)
        .core_collection(Some(&accounts.core_collection))
        .log_wrapper(&accounts.log_wrapper)
        .compression_program(&accounts.compression_program)
        .system_program(&accounts.system_program)
        .root(args.root)
        .data_hash(args.data_hash)
        .creator_hash(args.creator_hash)
        .asset_data_hash(args.asset_data_hash)
        .flags(args.flags)
        .nonce(args.nonce)
        .index(args.index);

    // Merkle proof nodes ride as ordered read-only, non-signer remaining accounts
    // (canopy truncates this to ~4 nodes for a depth-15/canopy-11 tree).
    let proof_metas: Vec<(&AccountInfo<'a>, bool, bool)> =
        proof.iter().map(|node| (node, false, false)).collect();
    cpi.add_remaining_accounts(&proof_metas);

    cpi.invoke_signed(&[signer_seeds])?;
    Ok(())
}

// ─────────────────────────────────────────────────────────────────────────────
// DelegateV2 — the ownership-proof half of `list`.
// ─────────────────────────────────────────────────────────────────────────────

/// The proof-independent leaf args for a DELEGATE, fetched fresh per list from DAS
/// `getAssetWithProof`. Like `TransferV2Args` but carries `collection_hash`: delegateV2
/// takes the collection as a hashed arg (not a `core_collection` account like transferV2).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct DelegateV2Args {
    pub root: [u8; 32],
    pub data_hash: [u8; 32],
    pub creator_hash: [u8; 32],
    /// Hash of the leaf's collection (v2 leaf component).
    pub collection_hash: [u8; 32],
    pub asset_data_hash: [u8; 32],
    pub flags: u8,
    pub nonce: u64,
    pub index: u32,
}

/// Accounts the list ix forwards into the Bubblegum delegate.
pub struct DelegateV2Accounts<'info> {
    /// Tree config / tree authority PDA (owned by Bubblegum).
    pub tree_config: AccountInfo<'info>,
    /// Leaf owner = the seller (a signer on the outer tx).
    pub leaf_owner: AccountInfo<'info>,
    /// Current leaf delegate (== leaf owner for an un-delegated diamond).
    pub previous_leaf_delegate: AccountInfo<'info>,
    /// New delegate = the Listing PDA, so `buy` can later transfer as that delegate.
    pub new_leaf_delegate: AccountInfo<'info>,
    /// The concurrent merkle tree account (mut).
    pub merkle_tree: AccountInfo<'info>,
    /// MPL noop / log wrapper.
    pub log_wrapper: AccountInfo<'info>,
    /// MPL account-compression program.
    pub compression_program: AccountInfo<'info>,
    /// System program.
    pub system_program: AccountInfo<'info>,
    /// Bubblegum program (the CPI target).
    pub bubblegum_program: AccountInfo<'info>,
    /// Pays the tree write — the seller.
    pub payer: AccountInfo<'info>,
}

/// Delegate the diamond's leaf to its Listing PDA, which PROVES the seller owns it:
/// Bubblegum recomputes the leaf hash with `leaf_owner = seller` and verifies it against
/// the tree root + proof, and requires the leaf owner to sign — so a wallet that does not
/// own the leaf cannot create a (settleable) listing. A regular `invoke` (the seller signs
/// the outer tx, so the signature propagates to the CPI; no PDA signer needed). The
/// resulting delegation is exactly what `transfer_to_buyer` later signs against.
pub fn delegate_to_listing<'a>(
    accounts: &DelegateV2Accounts<'a>,
    args: &DelegateV2Args,
    proof: &[AccountInfo<'a>],
) -> Result<()> {
    let mut cpi = DelegateV2CpiBuilder::new(&accounts.bubblegum_program);
    cpi.tree_config(&accounts.tree_config)
        // the seller pays the tree write
        .payer(&accounts.payer)
        .leaf_owner(Some(&accounts.leaf_owner))
        .previous_leaf_delegate(Some(&accounts.previous_leaf_delegate))
        // hand the leaf's delegation to the Listing PDA
        .new_leaf_delegate(&accounts.new_leaf_delegate)
        .merkle_tree(&accounts.merkle_tree)
        .log_wrapper(&accounts.log_wrapper)
        .compression_program(&accounts.compression_program)
        .system_program(&accounts.system_program)
        .root(args.root)
        .data_hash(args.data_hash)
        .creator_hash(args.creator_hash)
        .collection_hash(args.collection_hash)
        .asset_data_hash(args.asset_data_hash)
        .flags(args.flags)
        .nonce(args.nonce)
        .index(args.index);

    // Same canopy-truncated proof nodes as transfer: ordered read-only, non-signer.
    let proof_metas: Vec<(&AccountInfo<'a>, bool, bool)> =
        proof.iter().map(|node| (node, false, false)).collect();
    cpi.add_remaining_accounts(&proof_metas);

    cpi.invoke()?;
    Ok(())
}
