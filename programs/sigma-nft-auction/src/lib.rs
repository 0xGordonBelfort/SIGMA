//! Sigma NFT auctions — escrowed English auctions for Sigma's mpl-core NFTs.
//!
//! Scope: docs/auction-settlement-scope-2026-11-14.md (founder decisions §8,
//! §8a, §8b, all recorded 2026-11-14). The doc lands with PR #77. v1 is Solana, SOL, mpl-core only.
//!
//! ## What "settled" means here
//!
//! 1. The winner receives the asset. If delivery is blocked, the winning bid
//!    stays escrowed and nobody is paid until delivery lands, for at most the
//!    listing's unwind delay (24 h by default). After that the sale is OFF:
//!    `unwind` returns the bid to the bidder and `settle` returns the asset to
//!    the seller (founder D6, 2026-11-15).
//! 2. The seller receives the price minus Sigma's 1% minus the creator
//!    royalty. That cut is paid to the collection's `sigma-nft-royalty`
//!    config PDA, whose own permissionless `split` divides it exactly.
//! 3. Every outbid bidder can always recover their SOL. It is credited to a
//!    pull ledger (`Credit`) and never pushed, so an empty, closed or odd
//!    wallet cannot block anyone else.
//! 4. Neither the config authority nor the seller can redirect escrowed SOL,
//!    take the escrowed asset, or pick the outcome of a live auction. The config authority can
//!    pause NEW listings, rotate itself, name the treasury that new listings
//!    must match, and tune three NEW-listing parameters (duration floor,
//!    anti-snipe window, unwind delay; the last two are snapshotted per
//!    listing). Nothing else. No
//!    instruction lets it touch an escrowed asset or escrowed SOL.
//!    What this program CANNOT stop (§8a B, accepted): the collection's update
//!    authority, or an UpdateDelegate on the collection, can add an
//!    authority-managed plugin that vetoes transfers. Sigma's own NFT mint key
//!    is such a delegate on collections that enabled public mint
//!    (src/lib/solana/nftCore.ts). Such a veto can DELAY delivery and keep a
//!    winning bid escrowed until it is removed, and since D6 for no longer than
//!    the unwind delay: `unwind` then returns the bid with no asset transfer.
//!    It cannot move any lamport or the asset elsewhere. A bidder who lost on
//!    the reserve is not held behind it either: `refund_unsold` returns their
//!    bid with no asset transfer. The veto still holds the ASSET (it blocks
//!    the return to the seller too) until it is removed; the money never
//!    waits on it.
//!    Also accepted (scope §6, decision 5): whoever holds the UPGRADE
//!    authority can replace this program and so reach the escrow. That is a
//!    property of every upgradeable program, not something this code can
//!    prevent.
//!
//! ## Founder decisions this file encodes
//!
//! - §8.1 Settlement follows the chain's native token: SOL here. The app shows
//!   USD and converts at display and entry time. The chain only ever sees
//!   lamports.
//! - §8.2 The fee is 100 bps plus the creator royalty, stacked and taken out of
//!   the price. There is no extra marketplace fee.
//! - §8.4 Gas and crank costs are margin-driven, so there is no fee-payer, tip
//!   or gas field anywhere in this program. Whoever sends a transaction pays
//!   for it.
//! - §8.5 The config authority is a dedicated key, separate from the upgrade
//!   authority. Only the upgrade authority can claim it, once.
//! - §8.6 / §8a A: `ImmutableMetadata` with authority `None`, so nobody can
//!   ever remove it, is a hard listing gate. The listing
//!   records a SHA-256 of the final metadata JSON (`metadata_hash`). The app's
//!   reveal route WILL serve only JSON that matches it, only after settlement
//!   (P0 app work, not built yet: today nothing off-chain checks the hash).
//! - §8.7 / §8a B, as REVISED by D6 (2026-11-15; docs/auction-p0-app-work-
//!   2026-11-14.md §11.2): a blocked delivery makes `settle` revert as a
//!   whole, so the bid stays escrowed and the seller is unpaid. Settle is
//!   permissionless and is retried, but only until `end_ts +
//!   unwind_delay_secs` (24 h by default, snapshotted at listing). From that
//!   second on, the SALE path of `settle` is refused (`SettleWindowClosed`)
//!   and the permissionless `unwind` opens: the top bid goes to its bidder's
//!   ledger and the auction is marked unwound, so `settle` then runs the
//!   no-sale path and returns the asset to the seller. Each side keeps its
//!   own; nothing is partial. The two windows meet at one second and never
//!   overlap, so a sale and an unwind can never both land.
//!   Accepted cost: a seller who is also the collection authority can add a
//!   transfer veto, sit out the delay and so back out of a sale. The bidder
//!   is made whole; the sale is lost.
//! - §8.8 The hard end is the original end plus 24 hours. Anti-snipe never
//!   extends past it.
//! - §8.11 Big Red has nothing to do with NFTs. This program has no Big Red
//!   path.
//!
//! ## Why CPIs come before lamport moves
//!
//! The runtime checks lamport conservation around every CPI. Moving lamports
//! directly on accounts that the CPI does not see, and then invoking, is the
//! classic "sum of account balances do not match" failure. So every
//! instruction does its CPI (the system transfer in, or the mpl-core transfer)
//! first, and only then moves escrowed lamports between this program's own
//! PDAs.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use mpl_core::{
    accounts::{BaseAssetV1, BaseCollectionV1, PluginHeaderV1},
    instructions::TransferV1CpiBuilder,
    types::{Key as CoreKey, PluginAuthority, PluginType, Royalties, RuleSet, UpdateAuthority},
    DataBlob, PluginRegistryV1Safe,
};
use sigma_nft_royalty::{RoyaltyConfig, ROYALTY_SEED, SIGMA_TRADE_FEE_BPS};

// Placeholder. Replaced by the generated program keypair's pubkey at build
// time. That keypair stays in ~/.sigma-keys, never in git.
declare_id!("Cjne8t7nYrCqqLKsKqRy7MtQsDvZetvUHWsvjLDVCy6f");

pub const CONFIG_SEED: &[u8] = b"config";
pub const AUCTION_SEED: &[u8] = b"auction";
pub const CREDIT_SEED: &[u8] = b"credit";

/// Listing length. The FLOOR is set in config (default one hour, matching the
/// app's create route `src/app/api/auctions/route.ts`). The compiled bounds
/// keep it sane. The low compiled floor exists so localnet can sleep through
/// an auction: there is no clock warp there. Same pattern as zerocap's
/// MIN_UNLOCK_WINDOW_SECONDS. The floor only gates `create_auction`.
pub const DEFAULT_MIN_DURATION_SECS: i64 = 3_600;
pub const MIN_DURATION_FLOOR_SECS: i64 = 2;
pub const MAX_DURATION_SECS: i64 = 30 * 86_400;
/// Anti-snipe window: a bid inside the last N seconds pushes the end to
/// now + N. Default 120 s. Set in config within [0, MAX_ANTI_SNIPE_SECS] and
/// SNAPSHOTTED into each auction at listing, so a config change never alters a
/// live auction.
pub const DEFAULT_ANTI_SNIPE_SECS: i64 = 120;
pub const MAX_ANTI_SNIPE_SECS: i64 = 600;
/// §8.8: the end can never move past the original end plus 24 hours.
pub const HARD_END_EXTENSION_SECS: i64 = 86_400;
/// D6: how long a SALE may keep retrying delivery after the end before
/// `unwind` reverts it. Default 24 h. Set in config within
/// [UNWIND_DELAY_FLOOR_SECS, MAX_UNWIND_DELAY_SECS] and SNAPSHOTTED into each
/// auction at listing, so a config change never alters a live auction. The
/// low compiled floor exists for localnet, which cannot warp its clock (same
/// pattern as MIN_DURATION_FLOOR_SECS).
pub const DEFAULT_UNWIND_DELAY_SECS: i64 = 86_400;
pub const UNWIND_DELAY_FLOOR_SECS: i64 = 2;
pub const MAX_UNWIND_DELAY_SECS: i64 = 7 * 86_400;
/// Floor on the opening price: 0.001 SOL. It keeps zero-value listings and
/// dust-sized fee legs out. Not a gas policy: it is a size bound on the
/// auction itself.
pub const MIN_START_LAMPORTS: u64 = 1_000_000;
pub const BPS_DENOMINATOR: u64 = 10_000;

#[program]
pub mod sigma_nft_auction {
    use super::*;

    /// Claim the config singleton. Only the program's upgrade authority can
    /// call this, once, so a fresh deploy cannot be front-run. It names a
    /// SEPARATE config authority (§8.5) and the treasury.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        config_authority: Pubkey,
        treasury: Pubkey,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.config_authority = config_authority;
        c.treasury = treasury;
        c.paused_new = false;
        c.min_duration_secs = DEFAULT_MIN_DURATION_SECS;
        c.anti_snipe_secs = DEFAULT_ANTI_SNIPE_SECS;
        c.unwind_delay_secs = DEFAULT_UNWIND_DELAY_SECS;
        c.bump = ctx.bumps.config;
        emit!(ConfigUpdated { config_authority, treasury, paused_new: false });
        Ok(())
    }

    /// Rotate the config authority, set the treasury that new listings must
    /// match, pause new listings, or tune the listing floor, the anti-snipe
    /// window and the unwind delay for NEW listings. Never reaches a live
    /// auction: bidding, settling, unwinding, cancelling and withdrawing read
    /// none of these, and the anti-snipe window and unwind delay are
    /// snapshotted per auction.
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        new_config_authority: Option<Pubkey>,
        new_treasury: Option<Pubkey>,
        paused_new: Option<bool>,
        min_duration_secs: Option<i64>,
        anti_snipe_secs: Option<i64>,
        unwind_delay_secs: Option<i64>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(u) = unwind_delay_secs {
            require!(
                (UNWIND_DELAY_FLOOR_SECS..=MAX_UNWIND_DELAY_SECS).contains(&u),
                AuctionError::BadUnwindDelay
            );
            c.unwind_delay_secs = u;
        }
        if let Some(d) = min_duration_secs {
            require!(
                (MIN_DURATION_FLOOR_SECS..=MAX_DURATION_SECS).contains(&d),
                AuctionError::BadDuration
            );
            c.min_duration_secs = d;
        }
        if let Some(w) = anti_snipe_secs {
            require!((0..=MAX_ANTI_SNIPE_SECS).contains(&w), AuctionError::BadAntiSnipe);
            c.anti_snipe_secs = w;
        }
        if let Some(a) = new_config_authority {
            c.config_authority = a;
        }
        // ⚠️ One-way for existing collections: a royalty config's treasury is
        // fixed at its `initialize` (no setter), so after a rotation, only
        // collections initialised with the NEW treasury can list. Live
        // auctions are unaffected (they snapshotted their royalty config).
        if let Some(t) = new_treasury {
            c.treasury = t;
        }
        if let Some(p) = paused_new {
            c.paused_new = p;
        }
        emit!(ConfigUpdated {
            config_authority: c.config_authority,
            treasury: c.treasury,
            paused_new: c.paused_new,
        });
        Ok(())
    }

    /// List an mpl-core asset. The asset moves into the auction PDA's custody
    /// in the same transaction, so the seller cannot move, burn or sell it
    /// while the auction runs.
    #[allow(clippy::too_many_arguments)]
    pub fn create_auction(
        ctx: Context<CreateAuction>,
        nonce: u64,
        start_price: u64,
        min_increment: u64,
        reserve_price: u64,
        duration_secs: i64,
        metadata_hash: [u8; 32],
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused_new, AuctionError::ListingsPaused);
        require!(start_price >= MIN_START_LAMPORTS, AuctionError::StartTooLow);
        require!(min_increment > 0, AuctionError::ZeroIncrement);
        require!(
            reserve_price == 0 || reserve_price >= start_price,
            AuctionError::ReserveBelowStart
        );
        require!(
            (ctx.accounts.config.min_duration_secs..=MAX_DURATION_SECS).contains(&duration_secs),
            AuctionError::BadDuration
        );
        require!(metadata_hash != [0u8; 32], AuctionError::MissingMetadataHash);

        let asset_info = ctx.accounts.asset.to_account_info();
        let collection_info = ctx.accounts.collection.to_account_info();
        let seller = ctx.accounts.seller.key();
        let collection = collection_info.key();

        // ── 1. THE ASSET: a Sigma collection's, owned by the seller, clean ──
        require_keys_eq!(*asset_info.owner, mpl_core::ID, AuctionError::NotMplCore);
        require_keys_eq!(*collection_info.owner, mpl_core::ID, AuctionError::NotMplCore);
        let (asset_types, asset_external) = {
            let data = asset_info.try_borrow_data()?;
            require!(
                CoreKey::from_slice(&data, 0).ok() == Some(CoreKey::AssetV1),
                AuctionError::NotMplCore
            );
            let base = BaseAssetV1::from_bytes(&data).map_err(|_| AuctionError::NotMplCore)?;
            require_keys_eq!(base.owner, seller, AuctionError::NotAssetOwner);
            require!(
                base.update_authority == UpdateAuthority::Collection(collection),
                AuctionError::WrongCollection
            );
            registry_types(&data, base.len())?
        };
        check_asset_plugins(&asset_types, asset_external)?;

        // ── 2. THE COLLECTION: Sigma's royalty wiring, nothing that can seize ─
        let (collection_types, collection_external, royalties) = {
            let data = collection_info.try_borrow_data()?;
            require!(
                CoreKey::from_slice(&data, 0).ok() == Some(CoreKey::CollectionV1),
                AuctionError::NotMplCore
            );
            let base =
                BaseCollectionV1::from_bytes(&data).map_err(|_| AuctionError::NotMplCore)?;
            let (types, external) = registry_types(&data, base.len())?;
            let royalties = mpl_core::fetch_collection_plugin::<Royalties>(
                &collection_info,
                PluginType::Royalties,
            )
            .map(|(_, r, _)| r)
            .map_err(|_| AuctionError::RoyaltiesNotSigma)?;
            (types, external, royalties)
        };
        check_collection_plugins(&collection_types, collection_external)?;
        // §8.6: ImmutableMetadata on the asset OR its collection — hard gate —
        // and with authority None. A plugin under any other authority can be
        // REMOVED by that authority mid-auction, which would make the gate a
        // formality (adversarial review 2026-11-14).
        require!(
            locked_immutable(&asset_types) || locked_immutable(&collection_types),
            AuctionError::MetadataNotImmutable
        );

        // ── 3. THE ROYALTY CONFIG: Sigma's treasury, matching the plugin ─────
        // initialize on sigma-nft-royalty is PERMISSIONLESS and takes any
        // treasury, so the config's existence alone proves nothing. A config
        // that names a different treasury would route Sigma's 1% elsewhere.
        let rc = &ctx.accounts.royalty_config;
        require_keys_eq!(rc.collection, collection, AuctionError::RoyaltiesNotSigma);
        require_keys_eq!(rc.treasury, ctx.accounts.config.treasury, AuctionError::WrongTreasury);
        let total_bps = SIGMA_TRADE_FEE_BPS
            .checked_add(rc.royalty_bps)
            .ok_or(AuctionError::MathOverflow)?;
        require!(royalties.basis_points == total_bps, AuctionError::RoyaltiesNotSigma);
        require!(royalties.creators.len() == 1, AuctionError::RoyaltiesNotSigma);
        require_keys_eq!(
            royalties.creators[0].address,
            rc.key(),
            AuctionError::RoyaltiesNotSigma
        );
        require!(royalties.creators[0].percentage == 100, AuctionError::RoyaltiesNotSigma);
        require!(royalties.rule_set == RuleSet::None, AuctionError::RoyaltiesNotSigma);

        // ── 4. CUSTODY: the asset moves into the auction PDA ─────────────────
        TransferV1CpiBuilder::new(&ctx.accounts.mpl_core_program.to_account_info())
            .asset(&asset_info)
            .collection(Some(&collection_info))
            .payer(&ctx.accounts.seller.to_account_info())
            .authority(Some(&ctx.accounts.seller.to_account_info()))
            .new_owner(&ctx.accounts.auction.to_account_info())
            .system_program(Some(&ctx.accounts.system_program.to_account_info()))
            .invoke()?;

        // ── 5. RECORD ────────────────────────────────────────────────────────
        let now = Clock::get()?.unix_timestamp;
        let end_ts = now.checked_add(duration_secs).ok_or(AuctionError::MathOverflow)?;
        let hard_end_ts =
            end_ts.checked_add(HARD_END_EXTENSION_SECS).ok_or(AuctionError::MathOverflow)?;

        let credit = &mut ctx.accounts.seller_credit;
        if credit.owner == Pubkey::default() {
            credit.owner = seller;
            credit.bump = ctx.bumps.seller_credit;
        }

        let a = &mut ctx.accounts.auction;
        a.seller = seller;
        a.asset = asset_info.key();
        a.collection = collection;
        a.royalty_config = rc.key();
        a.nonce = nonce;
        a.start_price = start_price;
        a.min_increment = min_increment;
        a.reserve_price = reserve_price;
        a.start_ts = now;
        a.end_ts = end_ts;
        a.hard_end_ts = hard_end_ts;
        a.top_bidder = Pubkey::default();
        a.top_bid = 0;
        a.bid_count = 0;
        a.royalty_bps = rc.royalty_bps;
        a.anti_snipe_secs = ctx.accounts.config.anti_snipe_secs;
        a.unwind_delay_secs = ctx.accounts.config.unwind_delay_secs;
        a.unwound = false;
        a.metadata_hash = metadata_hash;
        a.bump = ctx.bumps.auction;

        emit!(AuctionCreated {
            auction: a.key(),
            seller,
            asset: a.asset,
            collection,
            nonce,
            start_price,
            min_increment,
            reserve_price,
            end_ts,
            hard_end_ts,
            royalty_bps: a.royalty_bps,
            unwind_delay_secs: a.unwind_delay_secs,
            metadata_hash,
        });
        Ok(())
    }

    /// Bid `amount` lamports. The whole amount is escrowed in the auction PDA.
    /// The bid it beats is credited to that bidder's pull ledger in the same
    /// instruction.
    pub fn bid(ctx: Context<Bid>, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let bidder = ctx.accounts.bidder.key();
        {
            let a = &ctx.accounts.auction;
            require!(now < a.end_ts, AuctionError::AuctionEnded);
            require_keys_neq!(bidder, a.seller, AuctionError::SellerCannotBid);
            let floor = next_min_bid(a.bid_count, a.top_bid, a.start_price, a.min_increment)?;
            require!(amount >= floor, AuctionError::BidTooLow);
            if a.bid_count > 0 {
                // Already winning: raising your own bid buys nothing, and it
                // would pass one ledger twice as mutable.
                require_keys_neq!(bidder, a.top_bidder, AuctionError::AlreadyTopBidder);
                let prev = ctx
                    .accounts
                    .previous_bidder_credit
                    .as_ref()
                    .ok_or(AuctionError::WrongCreditAccount)?;
                require_keys_eq!(prev.owner, a.top_bidder, AuctionError::WrongCreditAccount);
            }
        }

        // CPI FIRST (see the file header): the new bid comes in.
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.bidder.to_account_info(),
                    to: ctx.accounts.auction.to_account_info(),
                },
            ),
            amount,
        )?;

        // Initialise the bidder's own ledger on first use. It is never closed,
        // so it is always there for the instruction that outbids them.
        {
            let c = &mut ctx.accounts.bidder_credit;
            if c.owner == Pubkey::default() {
                c.owner = bidder;
                c.bump = ctx.bumps.bidder_credit;
            }
        }

        // Then the beaten bid moves to its owner's pull ledger.
        let (prev_amount, had_prev) = {
            let a = &ctx.accounts.auction;
            (a.top_bid, a.bid_count > 0)
        };
        if had_prev {
            let auction_info = ctx.accounts.auction.to_account_info();
            let pc = ctx
                .accounts
                .previous_bidder_credit
                .as_mut()
                .ok_or(AuctionError::WrongCreditAccount)?;
            move_lamports(&auction_info, &pc.to_account_info(), prev_amount)?;
            pc.amount = pc.amount.checked_add(prev_amount).ok_or(AuctionError::MathOverflow)?;
        }

        let a = &mut ctx.accounts.auction;
        a.top_bidder = bidder;
        a.top_bid = amount;
        a.bid_count = a.bid_count.checked_add(1).ok_or(AuctionError::MathOverflow)?;
        a.end_ts = anti_snipe_end(now, a.end_ts, a.hard_end_ts, a.anti_snipe_secs);

        emit!(BidPlaced {
            auction: a.key(),
            bidder,
            amount,
            bid_count: a.bid_count,
            end_ts: a.end_ts,
        });
        Ok(())
    }

    /// PERMISSIONLESS once the auction has ended. If the reserve was met, the
    /// asset goes to the winner, the fee and royalty go to the royalty PDA, and
    /// the rest is credited to the seller. Otherwise the asset goes back to the
    /// seller and the top bid (if any) to its bidder's ledger.
    ///
    /// If the asset transfer is vetoed, this whole instruction reverts and
    /// nothing moves; callers retry. D6: a SALE may only land before
    /// `end_ts + unwind_delay_secs`. From then on the sale path is refused and
    /// `unwind` takes over; once it has run, this returns the asset to the
    /// seller as a no-sale. The no-sale path has no deadline.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (sold, top_bid, royalty_bps, asset_key, nonce, bump) = {
            let a = &ctx.accounts.auction;
            require!(now >= a.end_ts, AuctionError::AuctionNotEnded);
            let sold = is_sale(a.unwound, a.bid_count, a.top_bid, a.reserve_price);
            if sold {
                require!(
                    !unwind_open(now, a.end_ts, a.unwind_delay_secs)?,
                    AuctionError::SettleWindowClosed
                );
                require_keys_eq!(
                    ctx.accounts.recipient.key(),
                    a.top_bidder,
                    AuctionError::WrongRecipient
                );
            } else {
                require_keys_eq!(
                    ctx.accounts.recipient.key(),
                    a.seller,
                    AuctionError::WrongRecipient
                );
            }
            let needs_refund = !sold && a.top_bid > 0;
            match ctx.accounts.top_bidder_credit.as_ref() {
                Some(tc) => {
                    require!(needs_refund, AuctionError::WrongCreditAccount);
                    require_keys_eq!(tc.owner, a.top_bidder, AuctionError::WrongCreditAccount);
                    require_keys_neq!(
                        tc.key(),
                        ctx.accounts.seller_credit.key(),
                        AuctionError::WrongCreditAccount
                    );
                }
                None => require!(!needs_refund, AuctionError::WrongCreditAccount),
            }
            (sold, a.top_bid, a.royalty_bps, a.asset, a.nonce, a.bump)
        };

        // CPI FIRST: deliver the asset (to the winner, or back to the seller).
        let nonce_bytes = nonce.to_le_bytes();
        let signer_seeds: &[&[u8]] = &[AUCTION_SEED, asset_key.as_ref(), &nonce_bytes, &[bump]];
        TransferV1CpiBuilder::new(&ctx.accounts.mpl_core_program.to_account_info())
            .asset(&ctx.accounts.asset.to_account_info())
            .collection(Some(&ctx.accounts.collection.to_account_info()))
            .payer(&ctx.accounts.cranker.to_account_info())
            .authority(Some(&ctx.accounts.auction.to_account_info()))
            .new_owner(&ctx.accounts.recipient.to_account_info())
            .system_program(Some(&ctx.accounts.system_program.to_account_info()))
            .invoke_signed(&[signer_seeds])?;

        let auction_info = ctx.accounts.auction.to_account_info();
        if sold {
            let (fee_royalty, seller_proceeds) = sale_split(top_bid, royalty_bps)?;
            move_lamports(&auction_info, &ctx.accounts.royalty_config.to_account_info(), fee_royalty)?;
            move_lamports(&auction_info, &ctx.accounts.seller_credit.to_account_info(), seller_proceeds)?;
            let sc = &mut ctx.accounts.seller_credit;
            sc.amount = sc.amount.checked_add(seller_proceeds).ok_or(AuctionError::MathOverflow)?;
            emit!(AuctionSettled {
                auction: auction_info.key(),
                asset: asset_key,
                sold: true,
                recipient: ctx.accounts.recipient.key(),
                price: top_bid,
                fee_royalty,
                seller_proceeds,
            });
        } else {
            if top_bid > 0 {
                let tc = ctx
                    .accounts
                    .top_bidder_credit
                    .as_mut()
                    .ok_or(AuctionError::WrongCreditAccount)?;
                move_lamports(&auction_info, &tc.to_account_info(), top_bid)?;
                tc.amount = tc.amount.checked_add(top_bid).ok_or(AuctionError::MathOverflow)?;
            }
            emit!(AuctionSettled {
                auction: auction_info.key(),
                asset: asset_key,
                sold: false,
                recipient: ctx.accounts.recipient.key(),
                price: top_bid,
                fee_royalty: 0,
                seller_proceeds: 0,
            });
        }
        // The auction account closes to the seller (`close = seller`), who paid
        // its rent. Every escrowed lamport has already left it above.
        Ok(())
    }

    /// PERMISSIONLESS once ended: the top bid on an auction that did NOT meet
    /// its reserve goes back to its bidder's ledger, with NO asset transfer.
    /// That bidder lost, so their refund must not wait on the asset's return
    /// to the seller, which an authority-managed veto could block (§8a B).
    /// This is not an abort: nothing is undone for a winner, and a sale
    /// cannot be refunded. `settle` still returns the asset afterwards.
    pub fn refund_unsold(ctx: Context<RefundUnsold>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (amount, bidder) = {
            let a = &ctx.accounts.auction;
            require!(now >= a.end_ts, AuctionError::AuctionNotEnded);
            require!(a.bid_count > 0 && a.top_bid > 0, AuctionError::NothingToWithdraw);
            require!(a.top_bid < a.reserve_price, AuctionError::ReserveMet);
            (a.top_bid, a.top_bidder)
        };
        move_lamports(
            &ctx.accounts.auction.to_account_info(),
            &ctx.accounts.top_bidder_credit.to_account_info(),
            amount,
        )?;
        let tc = &mut ctx.accounts.top_bidder_credit;
        tc.amount = tc.amount.checked_add(amount).ok_or(AuctionError::MathOverflow)?;
        // top_bid = 0 marks it refunded. bid_count stays, so `cancel` stays
        // closed. With reserve > 0 (implied: a bid below it existed), `settle`
        // then reads this as a no-sale with nothing left to refund.
        ctx.accounts.auction.top_bid = 0;
        emit!(UnsoldBidRefunded { auction: ctx.accounts.auction.key(), bidder, amount });
        Ok(())
    }

    /// D6 (founder, 2026-11-15): PERMISSIONLESS once `end_ts +
    /// unwind_delay_secs` has passed on a SALE that never settled. The top bid
    /// goes back to its bidder's ledger, with NO asset transfer, and the
    /// auction is marked unwound. `settle` then runs the no-sale path and
    /// returns the asset to the seller.
    ///
    /// Why the money leg is separate from the asset leg: whatever stopped the
    /// delivery (an authority-managed transfer veto, §8a B) stops the return
    /// to the seller too, and a CPI failure cannot be caught. Folding both
    /// into one instruction would hold the bidder's refund behind the same
    /// veto that caused the unwind. This mirrors `refund_unsold`.
    pub fn unwind(ctx: Context<Unwind>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (amount, bidder, asset) = {
            let a = &ctx.accounts.auction;
            require!(!a.unwound, AuctionError::AlreadyUnwound);
            require!(a.bid_count > 0 && a.top_bid > 0, AuctionError::NothingToWithdraw);
            // Below the reserve the bidder lost: that is refund_unsold's job,
            // which needs no wait.
            require!(a.top_bid >= a.reserve_price, AuctionError::ReserveNotMet);
            require!(
                unwind_open(now, a.end_ts, a.unwind_delay_secs)?,
                AuctionError::UnwindNotOpen
            );
            (a.top_bid, a.top_bidder, a.asset)
        };
        move_lamports(
            &ctx.accounts.auction.to_account_info(),
            &ctx.accounts.top_bidder_credit.to_account_info(),
            amount,
        )?;
        let tc = &mut ctx.accounts.top_bidder_credit;
        tc.amount = tc.amount.checked_add(amount).ok_or(AuctionError::MathOverflow)?;
        let a = &mut ctx.accounts.auction;
        // unwound = true is what turns the sale off for `settle`; top_bid = 0
        // records that nothing is left to refund. bid_count stays, so
        // `cancel` stays closed and `bid` stays ended.
        a.unwound = true;
        a.top_bid = 0;
        emit!(AuctionUnwound { auction: a.key(), asset, bidder, amount });
        Ok(())
    }

    /// The seller withdraws a listing that has no bids. The asset comes back
    /// and the account closes.
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        let (asset_key, nonce, bump) = {
            let a = &ctx.accounts.auction;
            require!(a.bid_count == 0, AuctionError::HasBids);
            (a.asset, a.nonce, a.bump)
        };
        let nonce_bytes = nonce.to_le_bytes();
        let signer_seeds: &[&[u8]] = &[AUCTION_SEED, asset_key.as_ref(), &nonce_bytes, &[bump]];
        TransferV1CpiBuilder::new(&ctx.accounts.mpl_core_program.to_account_info())
            .asset(&ctx.accounts.asset.to_account_info())
            .collection(Some(&ctx.accounts.collection.to_account_info()))
            .payer(&ctx.accounts.seller.to_account_info())
            .authority(Some(&ctx.accounts.auction.to_account_info()))
            .new_owner(&ctx.accounts.seller.to_account_info())
            .system_program(Some(&ctx.accounts.system_program.to_account_info()))
            .invoke_signed(&[signer_seeds])?;
        emit!(AuctionCancelled { auction: ctx.accounts.auction.key(), asset: asset_key });
        Ok(())
    }

    /// Pay the signer their whole ledger. Only the owner can withdraw, and only
    /// to themselves.
    pub fn withdraw(ctx: Context<Withdraw>) -> Result<()> {
        let amount = ctx.accounts.credit.amount;
        require!(amount > 0, AuctionError::NothingToWithdraw);
        ctx.accounts.credit.amount = 0;
        move_lamports(
            &ctx.accounts.credit.to_account_info(),
            &ctx.accounts.owner.to_account_info(),
            amount,
        )?;
        emit!(CreditWithdrawn { owner: ctx.accounts.owner.key(), amount });
        Ok(())
    }
}

// ─── pure helpers (unit-tested below) ────────────────────────────────────────

/// The smallest acceptable next bid.
pub fn next_min_bid(bid_count: u32, top_bid: u64, start_price: u64, min_increment: u64) -> Result<u64> {
    if bid_count == 0 {
        Ok(start_price)
    } else {
        Ok(top_bid.checked_add(min_increment).ok_or(AuctionError::MathOverflow)?)
    }
}

/// Whether `settle` would run the SALE path: a bid at or above the reserve,
/// not refunded by `refund_unsold` (top_bid = 0 below a reserve) and not
/// reverted by `unwind`.
pub fn is_sale(unwound: bool, bid_count: u32, top_bid: u64, reserve_price: u64) -> bool {
    !unwound && bid_count > 0 && top_bid >= reserve_price
}

/// D6: the first second at which a sale can no longer settle and `unwind`
/// may run.
pub fn unwind_opens_at(end_ts: i64, unwind_delay_secs: i64) -> Result<i64> {
    Ok(end_ts.checked_add(unwind_delay_secs).ok_or(AuctionError::MathOverflow)?)
}

/// D6: the ONE predicate both sides read. `settle`'s sale path requires it
/// false and `unwind` requires it true, so at any second exactly one of them
/// is open and they can never both land.
pub fn unwind_open(now: i64, end_ts: i64, unwind_delay_secs: i64) -> Result<bool> {
    Ok(now >= unwind_opens_at(end_ts, unwind_delay_secs)?)
}

/// Anti-snipe: a bid inside the last `window` seconds moves the end to
/// now + window, never past the hard end (§8.8) and never backwards.
pub fn anti_snipe_end(now: i64, end_ts: i64, hard_end_ts: i64, window: i64) -> i64 {
    let pushed = now.saturating_add(window);
    if pushed > end_ts {
        pushed.min(hard_end_ts).max(end_ts)
    } else {
        end_ts
    }
}

/// §8.2: (fee + royalty, seller proceeds). The 1% and the creator's bps are
/// stacked and taken OUT of the price. Floor on the cut, so rounding favours
/// the seller by under one lamport. The royalty program's `split` then divides
/// the cut by the same total_bps.
pub fn sale_split(price: u64, royalty_bps: u16) -> Result<(u64, u64)> {
    let total_bps = (SIGMA_TRADE_FEE_BPS as u128)
        .checked_add(royalty_bps as u128)
        .ok_or(AuctionError::MathOverflow)?;
    let cut = (price as u128)
        .checked_mul(total_bps)
        .ok_or(AuctionError::MathOverflow)?
        / BPS_DENOMINATOR as u128;
    let cut = cut as u64; // <= price, since total_bps <= 600 < 10_000
    Ok((cut, price - cut))
}

fn move_lamports(from: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let from_after = from.lamports().checked_sub(amount).ok_or(AuctionError::MathOverflow)?;
    let to_after = to.lamports().checked_add(amount).ok_or(AuctionError::MathOverflow)?;
    **from.try_borrow_mut_lamports()? = from_after;
    **to.try_borrow_mut_lamports()? = to_after;
    Ok(())
}

/// Plugin types in an mpl-core account's registry, as raw bytes (so a type
/// too new for this crate is still SEEN and refused, not skipped), and
/// whether any external plugin adapter is registered.
fn registry_types(data: &[u8], base_len: usize) -> Result<(Vec<(u8, PluginAuthority)>, bool)> {
    if data.len() <= base_len {
        return Ok((Vec::new(), false));
    }
    let header =
        PluginHeaderV1::from_bytes(&data[base_len..]).map_err(|_| AuctionError::NotMplCore)?;
    let off = header.plugin_registry_offset as usize;
    require!(off < data.len(), AuctionError::NotMplCore);
    let reg = PluginRegistryV1Safe::from_bytes(&data[off..]).map_err(|_| AuctionError::NotMplCore)?;
    Ok((
        reg.registry.iter().map(|r| (r.plugin_type, r.authority.clone())).collect(),
        !reg.external_registry.is_empty(),
    ))
}

/// ALLOWLIST, not a denylist: anything not named here (owner-managed delegates
/// that could freeze or pull the asset out of custody, permanent delegates,
/// an asset-level Royalties override, and any type newer than this crate) is
/// refused.
const ASSET_ALLOWED: [PluginType; 5] = [
    PluginType::ImmutableMetadata,
    PluginType::Attributes,
    PluginType::Edition,
    PluginType::VerifiedCreators,
    PluginType::Autograph,
];
const COLLECTION_ALLOWED: [PluginType; 8] = [
    PluginType::Royalties,
    PluginType::UpdateDelegate,
    PluginType::ImmutableMetadata,
    PluginType::Attributes,
    PluginType::MasterEdition,
    PluginType::VerifiedCreators,
    PluginType::Autograph,
    PluginType::AddBlocker,
];

fn locked_immutable(types: &[(u8, PluginAuthority)]) -> bool {
    types.iter().any(|(t, a)| {
        *t == PluginType::ImmutableMetadata as u8 && *a == PluginAuthority::None
    })
}

fn check_asset_plugins(types: &[(u8, PluginAuthority)], external: bool) -> Result<()> {
    require!(!external, AuctionError::ForbiddenPlugin);
    for (t, _) in types {
        require!(
            ASSET_ALLOWED.iter().any(|a| a.clone() as u8 == *t),
            AuctionError::ForbiddenPlugin
        );
    }
    Ok(())
}

fn check_collection_plugins(types: &[(u8, PluginAuthority)], external: bool) -> Result<()> {
    require!(!external, AuctionError::ForbiddenPlugin);
    for (t, _) in types {
        require!(
            COLLECTION_ALLOWED.iter().any(|a| a.clone() as u8 == *t),
            AuctionError::ForbiddenPlugin
        );
    }
    Ok(())
}

// ─── accounts ────────────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct AuctionConfig {
    /// §8.5: a dedicated key, NOT the upgrade authority.
    pub config_authority: Pubkey,
    /// New listings require the collection's royalty config to name this.
    pub treasury: Pubkey,
    /// Gates `create_auction` only. Never blocks bid, settle, cancel, withdraw.
    pub paused_new: bool,
    /// Floor on a NEW listing's duration (default 3_600).
    pub min_duration_secs: i64,
    /// Anti-snipe window copied into each NEW listing (default 120).
    pub anti_snipe_secs: i64,
    /// D6 unwind delay copied into each NEW listing (default 86_400).
    pub unwind_delay_secs: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Auction {
    pub seller: Pubkey,
    pub asset: Pubkey,
    pub collection: Pubkey,
    pub royalty_config: Pubkey,
    pub nonce: u64,
    pub start_price: u64,
    pub min_increment: u64,
    /// 0 = no reserve.
    pub reserve_price: u64,
    pub start_ts: i64,
    pub end_ts: i64,
    /// §8.8: original end + 24 h. Anti-snipe never passes it.
    pub hard_end_ts: i64,
    /// Pubkey::default() until the first bid.
    pub top_bidder: Pubkey,
    pub top_bid: u64,
    pub bid_count: u32,
    /// Snapshot of the royalty config's bps at listing (fixed there anyway).
    pub royalty_bps: u16,
    /// Snapshot of the config's anti-snipe window at listing.
    pub anti_snipe_secs: i64,
    /// D6: snapshot of the config's unwind delay at listing. A sale must
    /// settle before end_ts + this, or `unwind` reverts it.
    pub unwind_delay_secs: i64,
    /// D6: set by `unwind`. The sale is off; `settle` returns the asset.
    pub unwound: bool,
    /// §8a A: SHA-256 of the final metadata JSON, committed at listing.
    pub metadata_hash: [u8; 32],
    pub bump: u8,
}

/// One pull ledger per wallet, across all auctions. It is never closed, so
/// an outbid refund or a seller's proceeds always have somewhere to land, and
/// nobody can make another party's instruction fail by closing it.
#[account]
#[derive(InitSpace)]
pub struct Credit {
    pub owner: Pubkey,
    pub amount: u64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + AuctionConfig::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, AuctionConfig>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ AuctionError::Unauthorized)]
    pub program: Program<'info, crate::program::SigmaNftAuction>,
    #[account(constraint = program_data.upgrade_authority_address == Some(payer.key()) @ AuctionError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub config_authority: Signer<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = config_authority @ AuctionError::Unauthorized
    )]
    pub config: Account<'info, AuctionConfig>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct CreateAuction<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, AuctionConfig>,
    /// CHECK: an mpl-core AssetV1; owner, key byte, owner field, update
    /// authority and plugins are all checked in the handler, and mpl-core
    /// itself validates it again in the custody transfer.
    #[account(mut)]
    pub asset: UncheckedAccount<'info>,
    /// CHECK: the asset's mpl-core CollectionV1; checked in the handler.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    #[account(
        seeds = [ROYALTY_SEED, collection.key().as_ref()],
        bump = royalty_config.bump,
        seeds::program = sigma_nft_royalty::ID
    )]
    pub royalty_config: Account<'info, RoyaltyConfig>,
    #[account(
        init,
        payer = seller,
        space = 8 + Auction::INIT_SPACE,
        seeds = [AUCTION_SEED, asset.key().as_ref(), &nonce.to_le_bytes()],
        bump
    )]
    pub auction: Account<'info, Auction>,
    /// The seller's pull ledger, created now if needed (seller pays its rent),
    /// so settle never has to create it.
    #[account(
        init_if_needed,
        payer = seller,
        space = 8 + Credit::INIT_SPACE,
        seeds = [CREDIT_SEED, seller.key().as_ref()],
        bump
    )]
    pub seller_credit: Account<'info, Credit>,
    /// CHECK: address-checked against mpl-core's program id.
    #[account(address = mpl_core::ID)]
    pub mpl_core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Bid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(
        mut,
        seeds = [AUCTION_SEED, auction.asset.as_ref(), &auction.nonce.to_le_bytes()],
        bump = auction.bump
    )]
    pub auction: Account<'info, Auction>,
    #[account(
        init_if_needed,
        payer = bidder,
        space = 8 + Credit::INIT_SPACE,
        seeds = [CREDIT_SEED, bidder.key().as_ref()],
        bump
    )]
    pub bidder_credit: Account<'info, Credit>,
    /// The ledger of the bid being beaten: required once there is a bid,
    /// omitted before the first one. It always exists, because every bidder
    /// creates their own ledger when they bid, and ledgers are never closed.
    ///
    /// Seeds are pinned to the AUCTION's top bidder, not to the account's own
    /// owner field, so no other ledger can be substituted or aliased here.
    #[account(mut, seeds = [CREDIT_SEED, auction.top_bidder.as_ref()], bump = previous_bidder_credit.bump)]
    pub previous_bidder_credit: Option<Account<'info, Credit>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    /// Anyone. Pays the transaction fee (margin-driven, §8.4).
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(
        mut,
        close = seller,
        seeds = [AUCTION_SEED, auction.asset.as_ref(), &auction.nonce.to_le_bytes()],
        bump = auction.bump,
        has_one = seller @ AuctionError::WrongRecipient,
        has_one = asset @ AuctionError::WrongAsset,
        has_one = collection @ AuctionError::WrongAsset,
        has_one = royalty_config @ AuctionError::RoyaltiesNotSigma
    )]
    pub auction: Account<'info, Auction>,
    /// CHECK: receives the auction account's rent; has_one-checked.
    #[account(mut)]
    pub seller: UncheckedAccount<'info>,
    /// CHECK: the escrowed asset; has_one-checked, and mpl-core validates it.
    #[account(mut)]
    pub asset: UncheckedAccount<'info>,
    /// CHECK: its collection; has_one-checked, and mpl-core validates it.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: the winner when sold, the seller otherwise; checked in the handler.
    pub recipient: UncheckedAccount<'info>,
    /// Receives fee + royalty as lamports; its own permissionless `split`
    /// divides them. has_one-checked against the listing's snapshot.
    #[account(mut)]
    pub royalty_config: Account<'info, RoyaltyConfig>,
    #[account(mut, seeds = [CREDIT_SEED, auction.seller.as_ref()], bump = seller_credit.bump)]
    pub seller_credit: Account<'info, Credit>,
    /// The top bidder's ledger: REQUIRED for a no-sale with an unrefunded bid
    /// (the refund), and REFUSED otherwise.
    ///
    /// ⚠️ This used to take its seeds from its own `owner` field and was
    /// checked only on the no-sale path. Anchor 0.31 does not refuse a
    /// mutable account passed twice, so a caller could pass the seller's
    /// ledger here too on a SALE. Its stale copy was written back after
    /// `seller_credit`, erasing the proceeds from the ledger while the
    /// lamports stayed stranded in it (adversarial review 2026-11-14,
    /// critical). Now its seeds are pinned to the auction's top bidder (who
    /// is never the seller) and its presence is checked on every path.
    #[account(mut, seeds = [CREDIT_SEED, auction.top_bidder.as_ref()], bump = top_bidder_credit.bump)]
    pub top_bidder_credit: Option<Account<'info, Credit>>,
    /// CHECK: address-checked against mpl-core's program id.
    #[account(address = mpl_core::ID)]
    pub mpl_core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RefundUnsold<'info> {
    #[account(
        mut,
        seeds = [AUCTION_SEED, auction.asset.as_ref(), &auction.nonce.to_le_bytes()],
        bump = auction.bump
    )]
    pub auction: Account<'info, Auction>,
    #[account(mut, seeds = [CREDIT_SEED, auction.top_bidder.as_ref()], bump = top_bidder_credit.bump)]
    pub top_bidder_credit: Account<'info, Credit>,
}

/// Same shape as RefundUnsold: no signer (whoever pays the fee is enough),
/// and the ledger's seeds are pinned to the AUCTION's top bidder, so no other
/// ledger can be substituted.
#[derive(Accounts)]
pub struct Unwind<'info> {
    #[account(
        mut,
        seeds = [AUCTION_SEED, auction.asset.as_ref(), &auction.nonce.to_le_bytes()],
        bump = auction.bump
    )]
    pub auction: Account<'info, Auction>,
    #[account(mut, seeds = [CREDIT_SEED, auction.top_bidder.as_ref()], bump = top_bidder_credit.bump)]
    pub top_bidder_credit: Account<'info, Credit>,
}

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(
        mut,
        close = seller,
        seeds = [AUCTION_SEED, auction.asset.as_ref(), &auction.nonce.to_le_bytes()],
        bump = auction.bump,
        has_one = seller @ AuctionError::Unauthorized,
        has_one = asset @ AuctionError::WrongAsset,
        has_one = collection @ AuctionError::WrongAsset
    )]
    pub auction: Account<'info, Auction>,
    /// CHECK: has_one-checked; mpl-core validates it.
    #[account(mut)]
    pub asset: UncheckedAccount<'info>,
    /// CHECK: has_one-checked; mpl-core validates it.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: address-checked against mpl-core's program id.
    #[account(address = mpl_core::ID)]
    pub mpl_core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [CREDIT_SEED, owner.key().as_ref()],
        bump = credit.bump,
        constraint = credit.owner == owner.key() @ AuctionError::Unauthorized
    )]
    pub credit: Account<'info, Credit>,
}

// ─── events ──────────────────────────────────────────────────────────────────

#[event]
pub struct ConfigUpdated {
    pub config_authority: Pubkey,
    pub treasury: Pubkey,
    pub paused_new: bool,
}

#[event]
pub struct AuctionCreated {
    pub auction: Pubkey,
    pub seller: Pubkey,
    pub asset: Pubkey,
    pub collection: Pubkey,
    pub nonce: u64,
    pub start_price: u64,
    pub min_increment: u64,
    pub reserve_price: u64,
    pub end_ts: i64,
    pub hard_end_ts: i64,
    pub royalty_bps: u16,
    pub unwind_delay_secs: i64,
    pub metadata_hash: [u8; 32],
}

#[event]
pub struct BidPlaced {
    pub auction: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
    pub bid_count: u32,
    pub end_ts: i64,
}

#[event]
pub struct AuctionSettled {
    pub auction: Pubkey,
    pub asset: Pubkey,
    pub sold: bool,
    pub recipient: Pubkey,
    pub price: u64,
    pub fee_royalty: u64,
    pub seller_proceeds: u64,
}

#[event]
pub struct UnsoldBidRefunded {
    pub auction: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
}

#[event]
pub struct AuctionUnwound {
    pub auction: Pubkey,
    pub asset: Pubkey,
    pub bidder: Pubkey,
    pub amount: u64,
}

#[event]
pub struct AuctionCancelled {
    pub auction: Pubkey,
    pub asset: Pubkey,
}

#[event]
pub struct CreditWithdrawn {
    pub owner: Pubkey,
    pub amount: u64,
}

// ─── errors (this crate's own roster; launchpad 6062-6102 and DEX 6026-6028
//     are untouched) ─────────────────────────────────────────────────────────

#[error_code]
pub enum AuctionError {
    #[msg("signer is not authorised for this action")]
    Unauthorized,
    #[msg("new listings are paused")]
    ListingsPaused,
    #[msg("start price is below the 0.001 SOL floor")]
    StartTooLow,
    #[msg("min increment must be greater than zero")]
    ZeroIncrement,
    #[msg("reserve must be zero or at least the start price")]
    ReserveBelowStart,
    #[msg("duration is outside the allowed range")]
    BadDuration,
    #[msg("anti-snipe window is outside the allowed range")]
    BadAntiSnipe,
    #[msg("a SHA-256 of the final metadata is required")]
    MissingMetadataHash,
    #[msg("account is not an mpl-core asset or collection")]
    NotMplCore,
    #[msg("seller does not own the asset")]
    NotAssetOwner,
    #[msg("asset is not in this collection")]
    WrongCollection,
    #[msg("asset or collection carries a plugin auctions do not accept")]
    ForbiddenPlugin,
    #[msg("ImmutableMetadata is required on the asset or its collection")]
    MetadataNotImmutable,
    #[msg("collection royalties are not wired to Sigma's royalty config")]
    RoyaltiesNotSigma,
    #[msg("royalty config names a different treasury")]
    WrongTreasury,
    #[msg("auction has ended")]
    AuctionEnded,
    #[msg("auction has not ended yet")]
    AuctionNotEnded,
    #[msg("seller cannot bid on their own auction")]
    SellerCannotBid,
    #[msg("bid is below the minimum")]
    BidTooLow,
    #[msg("you are already the top bidder")]
    AlreadyTopBidder,
    #[msg("credit account does not belong to the expected wallet")]
    WrongCreditAccount,
    #[msg("recipient does not match the auction outcome")]
    WrongRecipient,
    #[msg("asset or collection does not match the auction")]
    WrongAsset,
    #[msg("auction has bids and cannot be cancelled")]
    HasBids,
    #[msg("nothing to withdraw")]
    NothingToWithdraw,
    #[msg("the reserve was met: this auction sold")]
    ReserveMet,
    #[msg("math overflow")]
    MathOverflow,
    #[msg("unwind delay is outside the allowed range")]
    BadUnwindDelay,
    #[msg("the sale window has closed: unwind this auction, then settle returns the asset")]
    SettleWindowClosed,
    #[msg("the unwind window has not opened yet")]
    UnwindNotOpen,
    #[msg("this auction has already been unwound")]
    AlreadyUnwound,
    #[msg("the reserve was not met: use refund_unsold")]
    ReserveNotMet,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fee_is_one_percent_plus_royalty_out_of_the_price() {
        // 1 SOL at 0 bps royalty: exactly 1% out.
        assert_eq!(sale_split(1_000_000_000, 0).unwrap(), (10_000_000, 990_000_000));
        // 1 SOL at 500 bps: 6% out.
        assert_eq!(sale_split(1_000_000_000, 500).unwrap(), (60_000_000, 940_000_000));
        // Never more than the price, never negative, over every allowed bps.
        for r in 0..=500u16 {
            for p in [MIN_START_LAMPORTS, 1_234_567, 999_999_999_999, u64::MAX / 2] {
                let (cut, rest) = sale_split(p, r).unwrap();
                assert_eq!(cut + rest, p);
                assert_eq!(cut as u128, p as u128 * (100 + r as u128) / 10_000);
            }
        }
        assert_eq!(SIGMA_TRADE_FEE_BPS, 100, "NFT-side fee is 1% (§8.2)");
    }

    #[test]
    fn bid_floor() {
        assert_eq!(next_min_bid(0, 0, 5, 1).unwrap(), 5);
        assert_eq!(next_min_bid(3, 100, 5, 7).unwrap(), 107);
        assert!(next_min_bid(1, u64::MAX, 5, 1).is_err());
    }

    #[test]
    fn unwind_window_meets_the_sale_window_at_one_second() {
        let end = 1_000;
        let d = DEFAULT_UNWIND_DELAY_SECS;
        assert_eq!(d, 86_400, "D6: 24 h by default");
        let opens = unwind_opens_at(end, d).unwrap();
        assert_eq!(opens, end + 86_400);
        // The handlers read unwind_open: settle's sale path needs false,
        // unwind needs true. The last second of the sale window and the
        // first of the unwind window are adjacent.
        assert!(!unwind_open(end, end, d).unwrap(), "not open at the end itself");
        assert!(!unwind_open(opens - 1, end, d).unwrap(), "sale still settles at end + delay - 1");
        assert!(unwind_open(opens, end, d).unwrap(), "unwind opens at exactly end + delay");
        assert!(unwind_open(opens + 1, end, d).unwrap());
        assert!(unwind_opens_at(i64::MAX, 1).is_err());
        assert!(unwind_open(0, i64::MAX, 1).is_err(), "overflow refuses, never wraps open");
        assert!(UNWIND_DELAY_FLOOR_SECS >= 1 && UNWIND_DELAY_FLOOR_SECS <= DEFAULT_UNWIND_DELAY_SECS);
        assert!(DEFAULT_UNWIND_DELAY_SECS <= MAX_UNWIND_DELAY_SECS);
    }

    #[test]
    fn sale_state() {
        // A bid at or over the reserve is a sale...
        assert!(is_sale(false, 1, 10, 0));
        assert!(is_sale(false, 1, 10, 10));
        // ...unless it was unwound, below the reserve, or there were no bids.
        assert!(!is_sale(true, 1, 10, 0));
        assert!(!is_sale(false, 1, 9, 10));
        assert!(!is_sale(false, 0, 0, 0));
        // After refund_unsold (top_bid = 0, reserve > 0): no sale.
        assert!(!is_sale(false, 2, 0, 10));
        // After unwind with reserve 0 (top_bid = 0 >= 0): the flag, not the
        // amount, is what turns the sale off.
        assert!(!is_sale(true, 2, 0, 0));
        assert!(is_sale(false, 2, 0, 0), "why the unwound flag is needed at all");
    }

    #[test]
    fn anti_snipe_respects_the_hard_end() {
        let end = 1_000;
        let hard = end + HARD_END_EXTENSION_SECS;
        let w = DEFAULT_ANTI_SNIPE_SECS;
        // Far from the end: unchanged.
        assert_eq!(anti_snipe_end(100, end, hard, w), end);
        // Inside the last two minutes: pushed to now + 120.
        assert_eq!(anti_snipe_end(950, end, hard, w), 1_070);
        // Near the hard end: capped there.
        assert_eq!(anti_snipe_end(hard - 10, hard - 5, hard, w), hard);
        // Never moves the end backwards.
        assert!(anti_snipe_end(999, end, hard, w) >= end);
        // A zero window never extends.
        assert_eq!(anti_snipe_end(999, end, hard, 0), end);
    }
}
