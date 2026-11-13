//! Sigma Marketing Allocation — a share of a coin's supply, minted into a
//! campaign vault at launch, that the wallets who posted about the coin on X
//! claim all at once against a merkle snapshot.
//!
//! The launchpad's `create_launch_marketing` opens the allocation here via
//! `init_allocation` (its market PDA signs, so only the venue can), then mints
//! `reserved` straight into the vault and revokes the mint authority. No
//! founder tokens move and no second mint authority exists: an Allocation
//! existing means the venue has committed the bucket, and the localnet suite
//! asserts the vault holds it one instruction later.
//!
//! Who gets paid is decided off-chain (the 7 PM Eastern X poll) and published
//! on-chain as a merkle root by the config authority. There is no vesting:
//! once a snapshot counts the participation threshold, every claimant takes
//! their whole entitlement, and a later snapshot that raised it pays the
//! delta. What replaces vesting is the paper-hands tax — for 7 days after
//! launch a claimant moving more than 20% of its claim out per rolling day
//! prepays 33% of the excess to the founder — enforced by the sigma-paperhands
//! transfer hook on the mint, not by this program. This program only tells
//! the hook who claimed (`enroll`) and who prepaid (`grant_excess`), and
//! moves the tax itself.
//!
//! Why this is not the hook program: Solana forbids A → Token-2022 → A
//! re-entry, so the program that transfers the hooked mint cannot be its
//! hook. Every transfer of the launch mint this program makes goes
//! marketing → Token-2022 → paperhands, with the hook's accounts passed as
//! the instruction's remaining accounts (the Bagwork launchpad's pattern).
//!
//! Invariants:
//!   • tokens in  == `reserved` == TOTAL_SUPPLY × bps / 10_000, minted by the
//!     launchpad in the same transaction that created the Allocation
//!   • tokens out == proven claims (each floored, capped) to their own
//!     claimant's ATA + the remainder to the founder's ATA — nothing else, ever
//!   • Σ claims ≤ reserved at every instant (`Insolvent` is the belt to the
//!     floors' braces)
//!   • no allocation can strand: at `claim_end` when the threshold was never
//!     met, or 7 days after it when it was, `sweep` is permissionless and pays
//!     only the founder
//!   • the founder never claims: `claim` refuses `allocation.founder`
//!     (`FounderCannotClaim`), so a founder on its own board leaves its share
//!     in the vault and takes it back with the rest at `sweep` — it therefore
//!     never holds a Claim or a row, and the tax has no self-paying case
//!   • the authority cannot move tokens: it publishes roots and pauses NEW
//!     allocations — claims, sweeps and tax payments never pause

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::spl_token_2022::{
    extension::{transfer_hook::TransferHook, BaseStateWithExtensions, ExtensionType, StateWithExtensions},
    state::Mint as Token2022Mint,
};
// `token_interface`, NOT `token`: the mint is Token-2022 and every transfer of
// it needs the hook's accounts, so the CPI helper below dispatches on the
// token program the caller passed and forwards the remaining accounts.
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};
use sigma_paperhands::constants::{EXTRA_ACCOUNT_METAS_SEED, ROW_SEED};
use sigma_paperhands::program::SigmaPaperhands;

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod merkle;
pub mod state;

use constants::*;
use errors::MarketingError;
use events::*;
use state::*;

declare_id!("Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ");

#[program]
pub mod sigma_marketing {
    use super::*;

    /// One-time: create the global Config. Callable only by the program's
    /// upgrade authority, so the config slot can't be front-run on a fresh
    /// deploy. `authority` is the snapshot publisher (the poll's keeper key).
    pub fn initialize_config(ctx: Context<InitializeConfig>, authority: Pubkey) -> Result<()> {
        // Audit #20: a zero authority could never sign a snapshot or a handover.
        require_keys_neq!(authority, Pubkey::default(), MarketingError::AuthorityIsDefault);
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.paused = false;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Authority-only handover (e.g. rotating the keeper key).
    pub fn set_authority(ctx: Context<AdminConfig>, new_authority: Pubkey) -> Result<()> {
        // Audit #20: handing the config to the default pubkey bricks it — no
        // key can sign as the System Program's address.
        require_keys_neq!(new_authority, Pubkey::default(), MarketingError::AuthorityIsDefault);
        ctx.accounts.config.authority = new_authority;
        Ok(())
    }

    /// Authority-only. Pausing blocks NEW allocations only — a paused program
    /// makes `create_launch_marketing` fail at its CPI, which the create form
    /// surfaces; claims, sweeps and tax payments stay live so tokens can never
    /// be trapped.
    pub fn set_paused(ctx: Context<AdminConfig>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        Ok(())
    }

    /// The venue opens a coin's allocation. CPI-ONLY: `market` is the
    /// launchpad's PDA for this mint and must sign, which only
    /// `create_launch_marketing` can arrange — so `founder` is exactly the
    /// creator the launchpad recorded, with no allowlist to drift. `reserved`
    /// is what the launchpad is about to mint into the vault (it computes the
    /// figure from TOTAL_SUPPLY; the vault is not checked here because it is
    /// still empty when this returns).
    ///
    /// The mint must already carry the sigma-paperhands hook and nothing
    /// else: the hook is what makes the paper-hands tax enforceable at all,
    /// and a mutable hook authority or a second extension would put unknown
    /// code or a transfer fee on the value path.
    pub fn init_allocation(ctx: Context<InitAllocation>, allocation_bps: u16, reserved: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, MarketingError::Paused);
        require!(allocation_bps >= 1, MarketingError::ZeroAllocation);
        require!(allocation_bps <= MAX_ALLOCATION_BPS, MarketingError::AllocationTooLarge);
        require!(reserved > 0, MarketingError::ZeroAllocation);
        require_keys_eq!(
            ctx.accounts.token_program.key(),
            anchor_spl::token_2022::ID,
            MarketingError::MintNotHooked
        );
        require_hooked_mint(&ctx.accounts.mint.to_account_info())?;

        let now = Clock::get()?.unix_timestamp;
        let claim_end = now
            .checked_add(CLAIM_WINDOW_SECONDS)
            .ok_or(MarketingError::MathOverflow)?;
        let tax_end = now
            .checked_add(TAX_PERIOD_SECONDS)
            .ok_or(MarketingError::MathOverflow)?;
        let mint_key = ctx.accounts.mint.key();
        let founder = ctx.accounts.creator.key();
        let bump = ctx.bumps.allocation;

        let a = &mut ctx.accounts.allocation;
        a.mint = mint_key;
        a.founder = founder;
        a.allocation_bps = allocation_bps;
        a.reserved = reserved;
        a.launch_at = now;
        a.claim_end = claim_end;
        a.tax_end = tax_end;
        a.wallet_cap_bps = DEFAULT_WALLET_CAP_BPS;
        a.threshold_wallets = DEFAULT_THRESHOLD_WALLETS;
        a.threshold_met = false;
        a.snapshot_root = [0u8; 32];
        a.total_points = 0;
        a.participant_count = 0;
        a.snapshot_version = 0;
        a.snapshot_at = 0;
        a.total_claimed = 0;
        a.claimant_count = 0;
        a.swept = false;
        a.vault_bump = ctx.bumps.vault;
        a.bump = bump;

        // The hook's validation account — what Token-2022 appends to every
        // transfer of this mint. The Allocation PDA signs: the hook program
        // accepts no other opener, so nobody can pre-write a list for a mint
        // before the venue launches it.
        let seeds: &[&[u8]] = &[ALLOCATION_SEED, mint_key.as_ref(), &[bump]];
        sigma_paperhands::cpi::initialize_extra_account_metas(CpiContext::new_with_signer(
            ctx.accounts.paperhands_program.to_account_info(),
            sigma_paperhands::cpi::accounts::InitializeExtraAccountMetas {
                allocation: ctx.accounts.allocation.to_account_info(),
                payer: ctx.accounts.creator.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
            &[seeds],
        ))?;

        emit!(AllocationCreated {
            mint: mint_key,
            founder,
            allocation_bps,
            reserved,
            launch_at: now,
            claim_end,
            tax_end,
        });
        Ok(())
    }

    /// Authority publishes (or replaces) the leaderboard snapshot. Allowed
    /// only while the claim window is open: after `claim_end` the threshold
    /// verdict is final and a new root would let the authority re-cut a
    /// settled pie. The threshold latches — once met, a later thinner
    /// snapshot cannot un-meet it and turn every claim off.
    pub fn publish_snapshot(
        ctx: Context<PublishSnapshot>,
        root: [u8; 32],
        total_points: u64,
        participant_count: u32,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &mut ctx.accounts.allocation;
        require!(!a.swept, MarketingError::AlreadySwept);
        require!(math::snapshot_open(now, a.claim_end), MarketingError::SnapshotClosed);
        require!(
            root != [0u8; 32] && total_points > 0 && participant_count > 0,
            MarketingError::InvalidSnapshot
        );
        // A REPLACEMENT SNAPSHOT MAY NOT SHRINK `total_points`.
        //
        // It is not verified against the tree — nothing on chain can count a
        // merkle tree's leaves — so it arrives as an assertion by the snapshot
        // authority, and it is the DENOMINATOR of every entitlement below. A
        // smaller one enlarges every surviving leaf's share and re-cuts a pie
        // wallets have already claimed against.
        //
        // `participant_count` is deliberately NOT gated: it feeds only the
        // latch on the next line and is never read by claim, sweep or
        // entitlement, so a thinner count cannot close claims or move a payout.
        // The reasoning, and why this is monotonic rather than frozen, is in
        // `math::snapshot_monotonic` beside `snapshot_open` and `sweep_allowed`.
        require!(
            math::snapshot_monotonic(a.snapshot_version, total_points, a.total_points),
            MarketingError::SnapshotNotMonotonic
        );

        a.snapshot_root = root;
        a.total_points = total_points;
        a.participant_count = participant_count;
        a.snapshot_version = a
            .snapshot_version
            .checked_add(1)
            .ok_or(MarketingError::MathOverflow)?;
        a.snapshot_at = now;
        a.threshold_met |= participant_count >= a.threshold_wallets as u32;

        emit!(SnapshotPublished {
            mint: a.mint,
            version: a.snapshot_version,
            root,
            total_points,
            participant_count,
            threshold_met: a.threshold_met,
        });
        Ok(())
    }

    /// Claimant proves (wallet, points) against the current root and takes
    /// their whole entitlement, less what they already took. Repeatable; a
    /// re-snapshot that grew a share pays the delta, one that shrank it pays
    /// nothing more. `Insolvent` is the belt to the math's braces: even if a
    /// re-snapshot moved everyone's share after they claimed at the old one,
    /// this claim can never pull the book past `reserved` or the vault below
    /// zero.
    ///
    /// The bookkeeping is written before the CPIs: the hook's `enroll` needs
    /// the wallet's NEW cumulative total (it is the base of the free 20%), and
    /// the payout must be committed before the transfer that realises it.
    /// Remaining accounts are the hook's, resolved by the client from the
    /// mint's validation account; the source owner here is the Allocation
    /// PDA, which has no row, so the hook passes the payout untouched.
    pub fn claim<'info>(
        ctx: Context<'_, '_, '_, 'info, ClaimAccounts<'info>>,
        points: u64,
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts.allocation;
        require!(!a.swept, MarketingError::AlreadySwept);
        require!(a.snapshot_version > 0, MarketingError::NoSnapshot);
        require!(a.threshold_met, MarketingError::ThresholdNotMet);
        require!(math::claims_open(now, a.claim_end), MarketingError::ClaimWindowClosed);
        require!(points > 0, MarketingError::InvalidPoints);

        let claimant = ctx.accounts.claimant.key();
        // The founder is refused on identity alone, before its proof is even
        // read (settled 2026-10-02). Paying it would be self-dealing from a
        // vault whose remainder is already its own, so its share simply waits
        // for `sweep`. This also removes the one void case the tax had: a
        // founder-claimant's tax would have been a transfer to itself.
        require!(claimant != a.founder, MarketingError::FounderCannotClaim);
        require!(
            merkle::verify(&a.snapshot_root, merkle::leaf(&claimant, points), &proof),
            MarketingError::InvalidProof
        );

        let entitlement = math::entitlement(a.reserved, points, a.total_points, a.wallet_cap_bps)?;
        let payout = entitlement.saturating_sub(ctx.accounts.claim.claimed);
        require!(payout > 0, MarketingError::NothingToClaim);
        let total_claimed = a
            .total_claimed
            .checked_add(payout)
            .ok_or(MarketingError::MathOverflow)?;
        require!(total_claimed <= a.reserved, MarketingError::Insolvent);
        require!(payout <= ctx.accounts.vault.amount, MarketingError::Insolvent);

        let mint_key = a.mint;
        let bump = a.bump;
        let decimals = ctx.accounts.mint.decimals;

        let claimed_total = {
            let a = &mut ctx.accounts.allocation;
            let c = &mut ctx.accounts.claim;
            // `payout > 0` above means a wallet's first successful claim is
            // the only one that sees `claimed == 0` — so this counts unique
            // wallets.
            if c.claimed == 0 {
                a.claimant_count = a
                    .claimant_count
                    .checked_add(1)
                    .ok_or(MarketingError::MathOverflow)?;
            }
            // Idempotent on a re-claim; on the init path this is what fills
            // the fresh account.
            c.allocation = a.key();
            c.claimant = claimant;
            c.bump = ctx.bumps.claim;
            c.claimed = c
                .claimed
                .checked_add(payout)
                .ok_or(MarketingError::MathOverflow)?;
            a.total_claimed = total_claimed;
            c.claimed
        };

        let seeds: &[&[u8]] = &[ALLOCATION_SEED, mint_key.as_ref(), &[bump]];
        // Tell the hook this wallet is now measured, at its new base. The
        // claimant's own signature carries through as the row's payer, so a
        // row can only ever be opened by the wallet it taxes.
        sigma_paperhands::cpi::enroll(
            CpiContext::new_with_signer(
                ctx.accounts.paperhands_program.to_account_info(),
                sigma_paperhands::cpi::accounts::Enroll {
                    allocation: ctx.accounts.allocation.to_account_info(),
                    payer: ctx.accounts.claimant.to_account_info(),
                    wallet: ctx.accounts.claimant.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    row: ctx.accounts.row.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                &[seeds],
            ),
            claimed_total,
        )?;
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.vault.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.claimant_token.to_account_info(),
            ctx.accounts.allocation.to_account_info(),
            ctx.remaining_accounts,
            payout,
            decimals,
            &[seeds],
        )?;

        emit!(Claimed {
            mint: mint_key,
            claimant,
            points,
            payout,
            total_claimed,
        });
        Ok(())
    }

    /// Return whatever is left to the founder and close the book. PERMISSIONLESS
    /// — the destination is pinned to the founder's ATA, so any cranker may fire
    /// it. Allowed at `claim_end` when the threshold was never met (no claims
    /// were ever possible), or 7 days after it when it was (every claimant has
    /// had a week to take their share). The transfer is hooked like every
    /// other move of the mint; the vault's owner has no row, so it passes.
    pub fn sweep<'info>(ctx: Context<'_, '_, '_, 'info, Sweep<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts.allocation;
        require!(!a.swept, MarketingError::AlreadySwept);
        require!(
            math::sweep_allowed(now, a.claim_end, a.threshold_met),
            MarketingError::SweepNotYetAllowed
        );

        let amount = ctx.accounts.vault.amount;
        if amount > 0 {
            let mint_key = a.mint;
            let seeds: &[&[u8]] = &[ALLOCATION_SEED, mint_key.as_ref(), &[a.bump]];
            transfer_launch_token(
                &ctx.accounts.token_program.to_account_info(),
                ctx.accounts.vault.to_account_info(),
                ctx.accounts.mint.to_account_info(),
                ctx.accounts.founder_token.to_account_info(),
                ctx.accounts.allocation.to_account_info(),
                ctx.remaining_accounts,
                amount,
                ctx.accounts.mint.decimals,
                &[seeds],
            )?;
        }

        let a = &mut ctx.accounts.allocation;
        a.swept = true;
        emit!(Swept {
            mint: a.mint,
            founder: a.founder,
            amount,
            threshold_met: a.threshold_met,
        });
        Ok(())
    }

    /// A claimant prepays the paper-hands tax on `excess` — the amount its
    /// next outflow would push past the free 20% of its claim in the live
    /// window. The hook cannot take the tax itself (a hook can refuse and
    /// record, never move tokens), so this program moves 33% of the excess to
    /// the founder and, FIRST, has the hook record the allowance: the grant
    /// re-anchors the window so this very tax transfer — which is itself an
    /// outflow the hook measures — and the sell that follows both land inside
    /// it and are covered by it (spec §2.1's worked row).
    ///
    /// Only a wallet with a Claim can owe this; a wallet that never claimed
    /// has no row and is never measured, so paying would only enrich the
    /// founder for nothing. The founder itself can never hold a Claim
    /// (`claim` refuses it), so it reads as `NotAClaimant` here like any
    /// stranger — there is no tax-to-self case left to special-case, and the
    /// tax is always a real transfer to someone else.
    pub fn pay_paper_hands_tax<'info>(
        ctx: Context<'_, '_, '_, 'info, PayPaperHandsTax<'info>>,
        excess: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts.allocation;
        require!(now < a.tax_end, MarketingError::NothingDue);
        require!(excess > 0, MarketingError::NothingDue);
        let wallet = ctx.accounts.payer.key();
        require_claimant(&ctx.accounts.claim.to_account_info(), a.key(), wallet)?;

        // `excess > 0` above makes this ≥ 1 (it rounds up), so the transfer
        // below is never a zero-amount no-op the hook would not see.
        let tax = math::tax_for_excess(excess)?;
        let mint_key = a.mint;
        let seeds: &[&[u8]] = &[ALLOCATION_SEED, mint_key.as_ref(), &[a.bump]];
        sigma_paperhands::cpi::grant_excess(
            CpiContext::new_with_signer(
                ctx.accounts.paperhands_program.to_account_info(),
                sigma_paperhands::cpi::accounts::GrantExcess {
                    allocation: ctx.accounts.allocation.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    row: ctx.accounts.row.to_account_info(),
                },
                &[seeds],
            ),
            excess,
            tax,
        )?;
        // The payer signs its own outflow; the hook sees a claimant moving
        // `tax` with `excess + tax` just granted, and lets it through.
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.payer_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.founder_token.to_account_info(),
            ctx.accounts.payer.to_account_info(),
            ctx.remaining_accounts,
            tax,
            ctx.accounts.mint.decimals,
            &[],
        )?;

        emit!(PaperHandsTaxPaid {
            mint: mint_key,
            wallet,
            excess,
            tax,
        });
        Ok(())
    }
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/// Move the launch mint. It carries the sigma-paperhands hook, and Token-2022
/// needs the hook's accounts appended to the transfer: they are resolved from
/// `extra` — the instruction's REMAINING accounts, which the client appends
/// off the mint's validation account (`addExtraAccountMetasForExecute`).
/// Mirrors the Bagwork launchpad's helper of the same name and sigma-dex's
/// `transfer_pool_token`, so the three programs move a hooked mint one way.
#[allow(clippy::too_many_arguments)]
fn transfer_launch_token<'info>(
    token_program: &AccountInfo<'info>,
    from: AccountInfo<'info>,
    mint: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    extra: &[AccountInfo<'info>],
    amount: u64,
    decimals: u8,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    anchor_spl::token_interface::spl_token_2022::onchain::invoke_transfer_checked(
        token_program.key,
        from,
        mint,
        to,
        authority,
        extra,
        amount,
        decimals,
        signer_seeds,
    )
    .map_err(Into::into)
}

/// The mint must be Token-2022 carrying exactly one extension: the
/// sigma-paperhands transfer hook with no authority. Exactly one, not "at
/// least": a transfer fee would make the vault disagree with `reserved` on
/// every claim, and any other hook or a mutable hook authority would put
/// code we did not audit on the value path. Read via `StateWithExtensions`
/// as the Bagwork hook's `initialize` does.
fn require_hooked_mint(mint: &AccountInfo) -> Result<()> {
    require!(*mint.owner == anchor_spl::token_2022::ID, MarketingError::MintNotHooked);
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
    let types = st.get_extension_types()?;
    require!(
        types.len() == 1 && types[0] == ExtensionType::TransferHook,
        MarketingError::MintNotHooked
    );
    let hook = st
        .get_extension::<TransferHook>()
        .map_err(|_| MarketingError::MintNotHooked)?;
    require!(
        Option::<Pubkey>::from(hook.program_id) == Some(sigma_paperhands::ID)
            && Option::<Pubkey>::from(hook.authority).is_none(),
        MarketingError::MintNotHooked
    );
    Ok(())
}

/// The payer's Claim for this allocation must exist and be theirs. Read by
/// hand rather than typed so a wallet that never claimed gets `NotAClaimant`
/// instead of Anchor's generic not-initialized; the PDA seeds already bind
/// the address to (allocation, payer), so the field checks are the belt to
/// that brace.
fn require_claimant(claim: &AccountInfo, allocation: Pubkey, wallet: Pubkey) -> Result<()> {
    require!(
        !claim.data_is_empty() && claim.owner == &crate::ID,
        MarketingError::NotAClaimant
    );
    let data = claim.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let c = Claim::try_deserialize(&mut slice).map_err(|_| MarketingError::NotAClaimant)?;
    require!(
        c.allocation == allocation && c.claimant == wallet && c.claimed > 0,
        MarketingError::NotAClaimant
    );
    Ok(())
}

/* ── Account contexts ───────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Anti-front-run: only the program's upgrade authority can claim the
    /// config singleton on a fresh deploy.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ MarketingError::Unauthorized)]
    pub program: Program<'info, crate::program::SigmaMarketing>,
    #[account(constraint = program_data.upgrade_authority_address == Some(payer.key()) @ MarketingError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ MarketingError::Unauthorized)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

/// Boxed throughout (as every context below that moves or creates token
/// accounts): the typed accounts plus two `init`s are past the BPF stack
/// frame on this toolchain, and boxing costs nothing on the wire.
#[derive(Accounts)]
pub struct InitAllocation<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// The launchpad's Market PDA for this mint, signing through the
    /// `create_launch_marketing` CPI: only the venue introduces a launch here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    /// The launch creator — pays every rent here and becomes `founder`.
    #[account(mut)]
    pub creator: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = creator,
        space = 8 + Allocation::INIT_SPACE,
        seeds = [ALLOCATION_SEED, mint.key().as_ref()],
        bump
    )]
    pub allocation: Box<Account<'info, Allocation>>,
    /// Custody for the whole allocation. Authority = the Allocation PDA, so
    /// only `claim` and `sweep` can ever sign tokens out of it.
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = allocation,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the hook's ["extra-account-metas", mint] under sigma-paperhands,
    /// created by the CPI below.
    #[account(
        mut,
        seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_paperhands::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub paperhands_program: Program<'info, SigmaPaperhands>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PublishSnapshot<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ MarketingError::Unauthorized)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
    #[account(mut, seeds = [ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Account<'info, Allocation>,
}

/// Named `ClaimAccounts` because the state struct is `Claim` and the two
/// cannot share one identifier; the instruction is still `claim`.
#[derive(Accounts)]
pub struct ClaimAccounts<'info> {
    #[account(mut, seeds = [ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, Allocation>>,
    /// Running tally for this wallet — created on its first claim (it pays
    /// the rent), reused on every later one.
    #[account(
        init_if_needed,
        payer = claimant,
        space = 8 + Claim::INIT_SPACE,
        seeds = [CLAIM_SEED, allocation.key().as_ref(), claimant.key().as_ref()],
        bump
    )]
    pub claim: Box<Account<'info, Claim>>,
    #[account(address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED, allocation.mint.as_ref()], bump = allocation.vault_bump)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub claimant: Signer<'info>,
    /// Destination — the claimant's ATA, created here if they have never held
    /// the coin (they pay that one-time rent themselves).
    #[account(
        init_if_needed,
        payer = claimant,
        associated_token::mint = mint,
        associated_token::authority = claimant,
        associated_token::token_program = token_program,
    )]
    pub claimant_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the claimant's ["ph", mint, claimant] under sigma-paperhands —
    /// empty on a first claim, created by the `enroll` CPI with the claimant
    /// paying; the hook program checks everything about it.
    #[account(
        mut,
        seeds = [ROW_SEED, mint.key().as_ref(), claimant.key().as_ref()],
        bump,
        seeds::program = sigma_paperhands::ID,
    )]
    pub row: UncheckedAccount<'info>,
    pub paperhands_program: Program<'info, SigmaPaperhands>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Sweep<'info> {
    #[account(mut, seeds = [ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, Allocation>>,
    #[account(address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED, allocation.mint.as_ref()], bump = allocation.vault_bump)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The ONLY destination sweeps can pay. Present as an account because the
    /// ATA program needs the wallet itself to create `founder_token`.
    /// CHECK: pinned to the allocation's founder.
    #[account(address = allocation.founder @ MarketingError::Unauthorized)]
    pub founder: UncheckedAccount<'info>,
    /// Founder's ATA for `mint`, created by the cranker if it does not exist
    /// yet — a founder who sold everything must still be payable.
    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = mint,
        associated_token::authority = founder,
        associated_token::token_program = token_program,
    )]
    pub founder_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// Anyone; pays the founder's one-time ATA rent when needed.
    #[account(mut)]
    pub caller: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PayPaperHandsTax<'info> {
    #[account(seeds = [ALLOCATION_SEED, allocation.mint.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, Allocation>>,
    #[account(address = allocation.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["claim", allocation, payer] — unchecked by type so a wallet
    /// that never claimed reads as `NotAClaimant`; owner, discriminator and
    /// fields are verified in the handler.
    #[account(seeds = [CLAIM_SEED, allocation.key().as_ref(), payer.key().as_ref()], bump)]
    pub claim: UncheckedAccount<'info>,
    /// The claimant paying its own tax — and the one-time rent of the
    /// founder's ATA if the founder has never held the coin.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The ONLY destination the tax can pay.
    /// CHECK: pinned to the allocation's founder.
    #[account(address = allocation.founder @ MarketingError::Unauthorized)]
    pub founder: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = founder,
        associated_token::token_program = token_program,
    )]
    pub founder_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the payer's ["ph", mint, payer] under sigma-paperhands; the
    /// `grant_excess` CPI requires it to exist (`RowMissing`) and writes it.
    #[account(
        mut,
        seeds = [ROW_SEED, mint.key().as_ref(), payer.key().as_ref()],
        bump,
        seeds::program = sigma_paperhands::ID,
    )]
    pub row: UncheckedAccount<'info>,
    pub paperhands_program: Program<'info, SigmaPaperhands>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
