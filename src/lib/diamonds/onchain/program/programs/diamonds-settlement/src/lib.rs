//! Sigma Diamonds — settlement program.
//!
//! A custom cNFT marketplace settle program (NOT Tensor/ME — we need OUR 10% fee
//! enforced, which is only non-bypassable when the SOL split and the cNFT
//! transfer live in one instruction we control). Architecture and rationale:
//! `src/lib/diamonds/onchain/SETTLEMENT.md`.
//!
//! Flow (S1 secondary resale): seller `list`s (and client-side delegates the
//! leaf to the Listing PDA) → buyer `buy`s in one atomic tx that splits SOL
//! 90% seller / 10% treasury (S2/S3/S4) and CPIs the Bubblegum v2 transfer to
//! the buyer (the Listing PDA signs as leaf delegate) → listing closes. No
//! escrow / hold / refund machinery: the buyer pays the seller directly in the
//! same instruction that moves the NFT.
//!
//! Mimics Fable 5 (study-only, never imported): Config-PDA treasury,
//! `address = config.treasury` enforcement, u128 `fee_cut`, direct
//! `system_program::transfer` for buyer→recipient SOL, and the TS<->Rust fee
//! lockstep (constants.rs <-> onchain/fees.ts).

use anchor_lang::prelude::*;
use anchor_lang::system_program;

pub mod cnft;
pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::DiamondSettlementError;
use events::*;
use state::*;

declare_id!("7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J");

#[program]
pub mod diamonds_settlement {
    use super::*;

    /// One-time: create the global config. `treasury` is the single fee
    /// recipient (S4); `platform_fee_bps` MUST equal the canonical
    /// DIAMOND_PLATFORM_FEE_BPS (10%) — the program can't be initialized off-spec,
    /// so the on-chain fee always matches what fees.ts displays (F5). (MAX_FEE_BPS
    /// remains the absolute ceiling the value must also respect.)
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        treasury: Pubkey,
        platform_fee_bps: u16,
    ) -> Result<()> {
        require!(
            platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS && platform_fee_bps <= MAX_FEE_BPS,
            DiamondSettlementError::FeeNotCanonical
        );

        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.treasury = treasury;
        config.platform_fee_bps = platform_fee_bps;
        config.paused = false;
        config.lifetime_listings = 0;
        config.bump = ctx.bumps.config;

        emit!(ConfigInitialized {
            authority: config.authority,
            treasury,
            platform_fee_bps,
        });
        Ok(())
    }

    /// Update the fee-recipient treasury. AUTHORITY-ONLY (F7) — previously the
    /// treasury could also repoint itself, but that let a compromised treasury key
    /// divert fees; the authority is now the single admin (and is itself rotatable
    /// via `update_authority`, so "don't get locked in" still holds). Rejects the
    /// default/zero pubkey so the recipient can't be bricked.
    pub fn update_config(ctx: Context<UpdateConfig>, new_treasury: Pubkey) -> Result<()> {
        require!(
            new_treasury != Pubkey::default(),
            DiamondSettlementError::WrongTreasury
        );

        let config = &mut ctx.accounts.config;
        let old_treasury = config.treasury;
        config.treasury = new_treasury;

        emit!(TreasuryUpdated {
            old_treasury,
            new_treasury,
            updated_by: ctx.accounts.authority.key(),
        });
        Ok(())
    }

    /// Rotate the config authority (F6) — so a compromised/rotating admin key isn't
    /// permanent. Authority-only; rejects the default/zero pubkey (which would brick
    /// admin control). The new authority then controls update_config / set_paused /
    /// this instruction.
    pub fn update_authority(ctx: Context<UpdateAuthority>, new_authority: Pubkey) -> Result<()> {
        require!(
            new_authority != Pubkey::default(),
            DiamondSettlementError::Unauthorized
        );

        let config = &mut ctx.accounts.config;
        let old_authority = config.authority;
        config.authority = new_authority;

        emit!(AuthorityUpdated {
            old_authority,
            new_authority,
        });
        Ok(())
    }

    /// List a diamond cNFT for sale. Records the Listing PDA (keyed by asset id) AND, in
    /// the same instruction, delegates the leaf to that Listing PDA via a Bubblegum
    /// `delegateV2` CPI. The CPI is the on-chain proof of ownership: Bubblegum verifies the
    /// leaf hash (owner = the signing seller) against the tree root + proof and requires the
    /// owner's signature, so a wallet that does NOT own `asset_id` cannot create a listing —
    /// closing the listing-squatting DoS (F2). `asset_id` is also bound to the supplied leaf
    /// (`get_asset_id(merkle_tree, nonce)`) so a listing always names the real asset it
    /// delegates. `args` carries the fresh leaf hashes/nonce/index from DAS
    /// `getAssetWithProof`; the proof nodes ride in `remaining_accounts`. No escrow.
    pub fn list_diamond<'info>(
        ctx: Context<'_, '_, '_, 'info, ListDiamond<'info>>,
        asset_id: Pubkey,
        price_lamports: u64,
        args: cnft::DelegateV2Args,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DiamondSettlementError::Paused);
        require!(
            price_lamports >= MIN_PRICE_LAMPORTS,
            DiamondSettlementError::PriceBelowMinimum
        );
        require!(
            ctx.remaining_accounts.len() <= MAX_PROOF_NODES,
            DiamondSettlementError::ProofTooLong
        );
        // Bind the listing's asset_id to the actual leaf (tree + nonce). A Bubblegum leaf's
        // identity IS get_asset_id(tree, nonce), so this makes the listed asset_id name the
        // exact leaf we delegate (and the exact one `buy` later settles).
        require!(
            mpl_bubblegum::utils::get_asset_id(&ctx.accounts.merkle_tree.key(), args.nonce)
                == asset_id,
            DiamondSettlementError::WrongAsset
        );

        // Prove ownership + set up the transfer authority: delegate the leaf to the Listing
        // PDA. Bubblegum rejects this unless the signer is the leaf's true owner.
        let delegate_accounts = cnft::DelegateV2Accounts {
            tree_config: ctx.accounts.tree_config.to_account_info(),
            leaf_owner: ctx.accounts.seller.to_account_info(),
            previous_leaf_delegate: ctx.accounts.previous_leaf_delegate.to_account_info(),
            new_leaf_delegate: ctx.accounts.listing.to_account_info(),
            merkle_tree: ctx.accounts.merkle_tree.to_account_info(),
            log_wrapper: ctx.accounts.log_wrapper.to_account_info(),
            compression_program: ctx.accounts.compression_program.to_account_info(),
            system_program: ctx.accounts.system_program.to_account_info(),
            bubblegum_program: ctx.accounts.bubblegum_program.to_account_info(),
            payer: ctx.accounts.seller.to_account_info(),
        };
        cnft::delegate_to_listing(&delegate_accounts, &args, ctx.remaining_accounts)?;

        let listing = &mut ctx.accounts.listing;
        listing.asset_id = asset_id;
        listing.seller = ctx.accounts.seller.key();
        listing.price_lamports = price_lamports;
        listing.created_at = Clock::get()?.unix_timestamp;
        listing.bump = ctx.bumps.listing;

        let config = &mut ctx.accounts.config;
        config.lifetime_listings = config
            .lifetime_listings
            .checked_add(1)
            .ok_or(DiamondSettlementError::MathOverflow)?;

        emit!(DiamondListed {
            asset_id,
            seller: ctx.accounts.seller.key(),
            price_lamports,
        });
        Ok(())
    }

    /// Buy a listed diamond. Atomic: split the buyer's SOL 90/10, CPI the
    /// Bubblegum transfer to the buyer (Listing PDA signs as leaf delegate),
    /// then close the listing. `args` carries the fresh leaf root/hashes/nonce/
    /// index from DAS `getAssetWithProof`; the proof nodes ride in
    /// `remaining_accounts`.
    pub fn buy_diamond<'info>(
        ctx: Context<'_, '_, '_, 'info, BuyDiamond<'info>>,
        asset_id: Pubkey,
        max_price_lamports: u64,
        args: cnft::TransferV2Args,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DiamondSettlementError::Paused);
        require!(
            ctx.accounts.buyer.key() != ctx.accounts.seller.key(),
            DiamondSettlementError::SelfTrade
        );
        require!(
            ctx.remaining_accounts.len() <= MAX_PROOF_NODES,
            DiamondSettlementError::ProofTooLong
        );
        // Bind asset_id to the leaf actually transferred (a Bubblegum leaf's identity IS
        // get_asset_id(tree, nonce)). list_diamond already binds it on the sell side; this
        // makes the program — not just the honest client + the delegate check — guarantee
        // "the listed asset == the asset moved" (F3). Self-enforces the audit trail too.
        require!(
            mpl_bubblegum::utils::get_asset_id(&ctx.accounts.merkle_tree.key(), args.nonce)
                == asset_id,
            DiamondSettlementError::WrongAsset
        );

        let price = ctx.accounts.listing.price_lamports;
        // Slippage guard: the buyer pins the most they'll pay, so a seller can't
        // cancel + re-list higher between the buyer building this tx and it
        // landing (the "front-run de-list" risk in SETTLEMENT.md). The listing
        // PDA is keyed by asset_id, so a cancel→relist at a NEW price would have
        // to reuse the same asset_id and re-open the PDA; this bounds the price.
        require!(
            price <= max_price_lamports,
            DiamondSettlementError::PriceExceedsMax
        );
        let (platform_fee, seller_proceeds) =
            math::split_price(price, ctx.accounts.config.platform_fee_bps)?;

        // --- SOL split: buyer (signer) pays seller + treasury directly. ---
        if seller_proceeds > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.buyer.to_account_info(),
                        to: ctx.accounts.seller.to_account_info(),
                    },
                ),
                seller_proceeds,
            )?;
        }
        if platform_fee > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.buyer.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                ),
                platform_fee,
            )?;
        }

        // --- Asset move: Bubblegum v2 transfer, signed by the Listing PDA. ---
        let listing_bump = ctx.accounts.listing.bump;
        let signer_seeds: &[&[u8]] = &[LISTING_SEED, asset_id.as_ref(), &[listing_bump]];

        let transfer_accounts = cnft::TransferV2Accounts {
            tree_config: ctx.accounts.tree_config.to_account_info(),
            leaf_owner: ctx.accounts.seller.to_account_info(),
            leaf_delegate: ctx.accounts.listing.to_account_info(),
            new_leaf_owner: ctx.accounts.buyer.to_account_info(),
            merkle_tree: ctx.accounts.merkle_tree.to_account_info(),
            core_collection: ctx.accounts.core_collection.to_account_info(),
            log_wrapper: ctx.accounts.log_wrapper.to_account_info(),
            compression_program: ctx.accounts.compression_program.to_account_info(),
            system_program: ctx.accounts.system_program.to_account_info(),
            bubblegum_program: ctx.accounts.bubblegum_program.to_account_info(),
        };
        cnft::transfer_to_buyer(
            &transfer_accounts,
            &args,
            ctx.remaining_accounts,
            signer_seeds,
        )?;

        emit!(DiamondSold {
            asset_id,
            seller: ctx.accounts.seller.key(),
            buyer: ctx.accounts.buyer.key(),
            price_lamports: price,
            platform_fee,
            seller_proceeds,
        });

        // Listing PDA closes via the `close = seller` constraint after the
        // handler returns (rent reclaimed to the seller).
        Ok(())
    }

    /// Cancel a listing. Closes the Listing PDA (rent back to the seller). The
    /// seller should also revoke the leaf delegate client-side; a Bubblegum
    /// transfer would auto-reset it anyway, so a stale delegate is harmless once
    /// the Listing PDA no longer exists (buy can't be called).
    pub fn cancel_listing(ctx: Context<CancelListing>, _asset_id: Pubkey) -> Result<()> {
        emit!(ListingCancelled {
            asset_id: ctx.accounts.listing.asset_id,
            seller: ctx.accounts.seller.key(),
        });
        Ok(())
    }

    /// Admin kill-switch: pause/unpause `list_diamond` + `buy_diamond` (both check
    /// `config.paused`). Authority-only. Cancel stays available while paused so sellers
    /// can always exit (F4 — the `paused` flag previously had no setter and was inert).
    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        emit!(PausedSet {
            paused,
            authority: ctx.accounts.authority.key(),
        });
        Ok(())
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Account contexts
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// This program account — used to read its on-chain upgrade authority. Gating init to
    /// the BPF upgrade authority (below) closes the init front-run (F1): only the deployer
    /// can initialize, regardless of how non-atomic deploy and init are.
    #[account(
        constraint = program.programdata_address()? == Some(program_data.key())
            @ DiamondSettlementError::Unauthorized
    )]
    pub program: Program<'info, crate::program::DiamondsSettlement>,
    /// The program's ProgramData; its `upgrade_authority_address` MUST be the signer.
    #[account(
        constraint = program_data.upgrade_authority_address == Some(authority.key())
            @ DiamondSettlementError::Unauthorized
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ DiamondSettlementError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    /// The config authority (F7 — treasury can no longer repoint itself).
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateAuthority<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ DiamondSettlementError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(asset_id: Pubkey)]
pub struct ListDiamond<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = seller,
        space = 8 + Listing::INIT_SPACE,
        seeds = [LISTING_SEED, asset_id.as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,
    #[account(mut)]
    pub seller: Signer<'info>,

    // --- Bubblegum delegateV2 accounts: the CPI proves the seller owns the leaf for
    //     asset_id (else it reverts) and hands its delegation to the Listing PDA. ---
    /// CHECK: Bubblegum tree config PDA.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: the concurrent merkle tree holding the leaf.
    #[account(mut)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the leaf's CURRENT delegate (== seller for an un-delegated diamond);
    /// validated by Bubblegum against the proof.
    pub previous_leaf_delegate: UncheckedAccount<'info>,
    /// CHECK: MPL noop / log wrapper; pinned to the known program id.
    #[account(address = cnft::MPL_NOOP_ID)]
    pub log_wrapper: UncheckedAccount<'info>,
    /// CHECK: MPL account-compression program; pinned to the known program id.
    #[account(address = cnft::MPL_ACCOUNT_COMPRESSION_ID)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: Bubblegum program; pinned to the known program id.
    #[account(address = cnft::BUBBLEGUM_PROGRAM_ID)]
    pub bubblegum_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    // Merkle proof nodes are passed as `remaining_accounts`.
}

#[derive(Accounts)]
#[instruction(asset_id: Pubkey)]
pub struct BuyDiamond<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [LISTING_SEED, asset_id.as_ref()],
        bump = listing.bump,
        close = seller,
    )]
    pub listing: Account<'info, Listing>,

    #[account(mut)]
    pub buyer: Signer<'info>,
    /// Seller — receives SOL proceeds + the listing rent. Pinned to listing.seller.
    #[account(mut, address = listing.seller @ DiamondSettlementError::WrongSeller)]
    pub seller: SystemAccount<'info>,
    /// CHECK: fee recipient; pinned to config.treasury so fees can't be redirected.
    #[account(mut, address = config.treasury @ DiamondSettlementError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,

    // --- Bubblegum v2 transfer accounts (validated by Bubblegum during the CPI).
    /// CHECK: Bubblegum tree config PDA.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: the concurrent merkle tree holding the leaf.
    #[account(mut)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the MPL-Core collection the cNFT belongs to.
    pub core_collection: UncheckedAccount<'info>,
    /// CHECK: MPL noop / log wrapper; pinned to the known program id.
    #[account(address = cnft::MPL_NOOP_ID)]
    pub log_wrapper: UncheckedAccount<'info>,
    /// CHECK: MPL account-compression program; pinned to the known program id.
    #[account(address = cnft::MPL_ACCOUNT_COMPRESSION_ID)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: Bubblegum program; pinned to the known program id.
    #[account(address = cnft::BUBBLEGUM_PROGRAM_ID)]
    pub bubblegum_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    // Merkle proof nodes are passed as `remaining_accounts`.
}

#[derive(Accounts)]
#[instruction(asset_id: Pubkey)]
pub struct CancelListing<'info> {
    #[account(
        mut,
        seeds = [LISTING_SEED, asset_id.as_ref()],
        bump = listing.bump,
        has_one = seller @ DiamondSettlementError::WrongSeller,
        close = seller,
    )]
    pub listing: Account<'info, Listing>,
    #[account(mut)]
    pub seller: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetPaused<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ DiamondSettlementError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}
