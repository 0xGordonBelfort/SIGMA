//! Sigma fee sharing — a launch's whole creator leg, split among up to ten
//! shareholders by a list that is written once and never again.
//!
//! ── WHAT IT DOES ──
//!   `create_fee_sharing_config`  the market's creator opens the per-mint
//!       config and, in the same instruction, CPIs the launchpad's
//!       `hand_over_creator_fees` with the config PDA signing. From then on
//!       the launchpad and (after graduation) the DEX credit the WHOLE creator
//!       leg — the dev, team and holders cuts alike — to their own
//!       ["fee_vault", config]. The list starts as [(creator, 10_000)].
//!   `update_fee_shares_v2`       the creator writes the real list. Once. That
//!       write IS the lock (`admin_revoked = true`): there is no second
//!       writer, no reset key, no transfer of the admin role and no standalone
//!       revoke, so a shareholder's cut can never be edited away.
//!   `distribute_creator_fees_v2` anyone sweeps both venues' vaults into the
//!       config and pays every shareholder their cut.
//!   Exactly these three. In particular nothing closes or reassigns a config:
//!   the DEX reads "pool.creator is this program's config for the mint" as
//!   proof of a handed-over pool.
//!
//! ── THE CONFIG IS THE VAULT ──
//!   Each venue's `claim_fee_vault` pays whoever signs as the vault's
//!   recipient, so the config PDA signs and the lamports land in the config
//!   account itself. Payouts are direct debits of the config (this program
//!   owns it) credited to the shareholders' wallets.
//!
//!   ⚠️ ORDER, IN EVERY INSTRUCTION: all CPIs first, then direct lamport
//!   moves, and NO CPI after the first direct move. A CPI checks that the
//!   lamports of the accounts it is handed still sum to what they did, and it
//!   is not handed the wallet a direct move just credited — so a claim CPI
//!   after a payout fails UnbalancedInstruction (the launchpad measured this
//!   in `migrate`). `emit!` is a log syscall, not a CPI, and is safe anywhere.
//!
//! ── WHY ONE EMPTY WALLET CANNOT STALL OR SHRINK ANYONE ──
//!   A direct credit that leaves a System account between zero and its
//!   rent-exempt minimum aborts the whole transaction. So before paying a
//!   shareholder the distribution asks whether the credit can land; if it
//!   cannot (an empty wallet whose cut is below the minimum, or an address
//!   that has become program-owned), that shareholder's cut stays in the
//!   config, EARMARKED in `owed`, excluded from every later split, and paid
//!   to them alone the first time they can be credited. Everyone else is paid
//!   in full in the same call. Skipping the whole payout instead would let
//!   one shareholder who keeps their wallet empty hold up the rest forever —
//!   and the list cannot be edited to remove them.
//!
//!   The one thing the CALLER controls about a recipient is whether it is
//!   passed writable, so that is a hard error and never a deferral: a
//!   deferral the caller could force would let anyone postpone a
//!   shareholder's money at will.
//!
//! ── WHY THE VENUE ACCOUNTS ARE UNTYPED ──
//!   The launchpad's and DEX's accounts are named here as `UncheckedAccount` /
//!   `SystemAccount` bound by `seeds::program`, never `Account<their::Type>`:
//!   a foreign account type in an Accounts struct lands in THIS program's IDL
//!   under a name the other program's IDL already uses. The venues validate
//!   their own accounts inside the CPI; the creator check on the handover is
//!   the launchpad's `has_one = creator`.

use anchor_lang::prelude::*;
use sigma_dex::program::SigmaDex;
use sigma_launchpad::program::SigmaLaunchpad;

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::FeeSharingError;
use events::*;
use state::*;

declare_id!("EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo"); // target/deploy/sigma_fee_sharing-keypair.json (2026-11-15)

#[program]
pub mod sigma_fee_sharing {
    use super::*;

    /// The market's creator hands the launch's whole creator leg to a new
    /// config. One instruction, all or nothing: if the launchpad refuses
    /// (not the creator, Big Red enabled, a pair market, already handed over)
    /// the config is not created and the rent is not spent.
    ///
    /// This program checks nothing about the market itself. The launchpad's
    /// instruction requires the creator's signature AND this config's — which
    /// only this program can produce, only for the mint in the seeds — so the
    /// two signatures together are the whole authorization.
    pub fn create_fee_sharing_config(ctx: Context<CreateFeeSharingConfig>) -> Result<()> {
        let mint = ctx.accounts.mint.key();
        let creator = ctx.accounts.creator.key();
        let bump = ctx.bumps.sharing_config;

        let cfg = &mut ctx.accounts.sharing_config;
        cfg.bump = bump;
        cfg.version = CONFIG_VERSION;
        cfg.status = STATUS_ACTIVE;
        cfg.mint = mint;
        cfg.admin = creator;
        cfg.admin_revoked = false;
        cfg.shareholders = vec![Shareholder { address: creator, share_bps: BPS }];
        cfg.owed = vec![0];
        // Written to the account NOW rather than at exit: the handover below
        // can repoint a DEX pool at this address, and nothing downstream
        // should ever observe the config as a blank account.
        cfg.exit(&crate::ID)?;

        let seeds: &[&[u8]] = &[SHARING_CONFIG_SEED, mint.as_ref(), &[bump]];
        sigma_launchpad::cpi::hand_over_creator_fees(CpiContext::new_with_signer(
            ctx.accounts.launchpad_program.to_account_info(),
            sigma_launchpad::cpi::accounts::HandOverCreatorFees {
                market: ctx.accounts.market.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                creator: ctx.accounts.creator.to_account_info(),
                sharing_config: ctx.accounts.sharing_config.to_account_info(),
                launch_split: ctx.accounts.launch_split.to_account_info(),
                big_red_state: ctx.accounts.big_red_state.to_account_info(),
                quote_config: ctx.accounts.quote_config.to_account_info(),
                creator_handoff: ctx.accounts.creator_handoff.to_account_info(),
                recipient_fee_vault: ctx.accounts.launchpad_fee_vault.to_account_info(),
                dex_fee_vault: ctx.accounts.dex_fee_vault.to_account_info(),
                dex_pool: ctx.accounts.dex_pool.to_account_info(),
                dex_program: ctx.accounts.dex_program.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                quote_lock: ctx.accounts.quote_lock.to_account_info(),
            },
            &[seeds],
        ))?;

        emit!(FeeSharingConfigCreated {
            mint,
            config: ctx.accounts.sharing_config.key(),
            admin: creator,
        });
        Ok(())
    }

    /// The admin writes the share list — once. The new shareholders' wallets
    /// follow as remaining accounts, writable, in the list's order.
    ///
    /// The order below is the rule, not a convenience:
    ///   (a) the list and the wallets are checked before any lamport moves;
    ///   (b) both venues are swept, so every lamport earned under the old
    ///       list is in the config;
    ///   (c) the old shareholder — always the admin alone — is paid all of it;
    ///   (d) only then is the list replaced and locked.
    /// The vaults are named, address-pinned accounts, so (b) cannot be left
    /// out by the caller, and (c) before (d) means the new shareholders never
    /// receive, and the admin never loses, a fee from before the lock.
    pub fn update_fee_shares_v2(
        ctx: Context<UpdateFeeSharesV2>,
        shareholders: Vec<Shareholder>,
    ) -> Result<()> {
        // (a)
        let forbidden = [
            ctx.accounts.sharing_config.key(),
            ctx.accounts.launchpad_fee_vault.key(),
            ctx.accounts.dex_fee_vault.key(),
            ctx.accounts.launchpad_program.key(),
            ctx.accounts.dex_program.key(),
            ctx.accounts.system_program.key(),
            crate::ID,
        ];
        math::validate_shares(&shareholders, &forbidden)?;
        require!(
            ctx.remaining_accounts.len() == shareholders.len(),
            FeeSharingError::ShareholderAccountsMismatch
        );
        let rent = Rent::get()?;
        for (s, acc) in shareholders.iter().zip(ctx.remaining_accounts) {
            require_keys_eq!(acc.key(), s.address, FeeSharingError::ShareholderAccountsMismatch);
            // A key the runtime will not lock for writing (a reserved or
            // sysvar address) could never be credited: locked into the list
            // it would fail every distribution for everyone, forever.
            require!(acc.is_writable, FeeSharingError::ShareholderNotWritable);
            // EXACTLY three things are checked: System-owned, not executable,
            // and holding at least the rent-exempt minimum for its own size.
            // An address with no account reads as System-owned and empty, so
            // the balance is what refuses a typo, an uncreated token account
            // and an UNFUNDED PDA.
            //
            // What this does NOT check is that anyone can sign for the
            // address. A FUNDED System-owned account off the ed25519 curve
            // passes — deliberately: a multisig vault (a Squads vault is one)
            // is a legitimate shareholder and is exactly that shape. So is
            // another program's dataless PDA (a fee vault, a Big Red vault),
            // which may never be spendable, and the lock makes the entry
            // permanent. The chain cannot tell the two apart; the client's
            // list validation is the only place a mistaken PDA is questioned.
            require!(
                acc.owner == &System::id()
                    && !acc.executable
                    && acc.lamports() >= rent.minimum_balance(acc.data_len()),
                FeeSharingError::ShareholderNotFundedWallet
            );
        }

        // (b) CPIs — before any direct lamport move.
        let config_info = ctx.accounts.sharing_config.to_account_info();
        let mint = ctx.accounts.sharing_config.mint;
        let (launchpad_amount, dex_amount) = sweep(
            &config_info,
            &mint,
            ctx.accounts.sharing_config.bump,
            &ctx.accounts.launchpad_fee_vault,
            &ctx.accounts.dex_fee_vault,
            &ctx.accounts.launchpad_program,
            &ctx.accounts.dex_program,
            &ctx.accounts.system_program,
            rent.minimum_balance(0),
        )?;

        // (c) Everything above the config's own floor is the admin's: the old
        // list is [(admin, 10_000)], so any earmark in `owed[0]` is theirs too.
        let floor = rent.minimum_balance(config_info.data_len());
        let paid_to_admin = config_info
            .lamports()
            .checked_sub(floor)
            .ok_or(FeeSharingError::MathOverflow)?;
        if paid_to_admin > 0 {
            // The admin signs but need not pay the transaction's fee (a relayed
            // or sponsored lock), so their wallet can be EMPTY here. A credit
            // that leaves it between zero and its rent-exempt minimum aborts
            // the whole transaction with the runtime's unnamed rent error —
            // refuse by name instead. Not deferred as a distribution would:
            // after the lock the admin has no earmark slot, so an amount left
            // in the config would be nobody's. Fund the wallet and retry.
            let admin = ctx.accounts.admin.to_account_info();
            require!(
                admin
                    .lamports()
                    .checked_add(paid_to_admin)
                    .map_or(false, |after| after >= rent.minimum_balance(admin.data_len())),
                FeeSharingError::AdminNotPayable
            );
            pay(&config_info, &admin, paid_to_admin)?;
        }

        // (d)
        let cfg = &mut ctx.accounts.sharing_config;
        cfg.owed = vec![0; shareholders.len()];
        cfg.shareholders = shareholders.clone();
        cfg.admin_revoked = true;

        if launchpad_amount > 0 || dex_amount > 0 {
            emit!(CreatorFeesSwept { mint, config: config_info.key(), launchpad_amount, dex_amount });
        }
        emit!(FeeSharesLocked {
            mint,
            config: config_info.key(),
            admin: ctx.accounts.admin.key(),
            paid_to_admin,
            shareholders,
        });
        Ok(())
    }

    /// Anyone pays the shareholders. Both venues are swept first, then every
    /// shareholder is due their earmark plus their floored share of what the
    /// config holds above its rent floor and the earmarks. The shareholders'
    /// wallets follow as remaining accounts, writable, in the config's order.
    ///
    /// A shareholder who cannot be credited is earmarked, not skipped and not
    /// a failure (see the crate header). Works before the lock as well: the
    /// list is then the admin alone.
    pub fn distribute_creator_fees_v2(ctx: Context<DistributeCreatorFeesV2>) -> Result<()> {
        // What the caller chose — which accounts, and their writable flags —
        // is settled before anything moves, and is never a reason to defer.
        let n = ctx.accounts.sharing_config.shareholders.len();
        require!(ctx.remaining_accounts.len() == n, FeeSharingError::ShareholderAccountsMismatch);
        for (s, acc) in ctx.accounts.sharing_config.shareholders.iter().zip(ctx.remaining_accounts) {
            require_keys_eq!(acc.key(), s.address, FeeSharingError::ShareholderAccountsMismatch);
            require!(acc.is_writable, FeeSharingError::ShareholderNotWritable);
        }

        // CPIs — before any direct lamport move.
        let rent = Rent::get()?;
        let config_info = ctx.accounts.sharing_config.to_account_info();
        let mint = ctx.accounts.sharing_config.mint;
        let (launchpad_amount, dex_amount) = sweep(
            &config_info,
            &mint,
            ctx.accounts.sharing_config.bump,
            &ctx.accounts.launchpad_fee_vault,
            &ctx.accounts.dex_fee_vault,
            &ctx.accounts.launchpad_program,
            &ctx.accounts.dex_program,
            &ctx.accounts.system_program,
            rent.minimum_balance(0),
        )?;

        let cfg = &mut ctx.accounts.sharing_config;
        let floor = rent.minimum_balance(config_info.data_len());
        let distributable = math::distributable(config_info.lamports(), floor, &cfg.owed)
            .ok_or(FeeSharingError::MathOverflow)?;
        let (dues, dust) = math::dues(distributable, &cfg.shareholders, &cfg.owed)
            .ok_or(FeeSharingError::MathOverflow)?;

        let (mut paid, mut owed_total) = (0u64, 0u64);
        for (i, acc) in ctx.remaining_accounts.iter().enumerate() {
            let due = dues[i];
            // Judged against the recipient's own size: a System-owned account
            // carrying data (a nonce account) has a higher minimum than a
            // bare wallet.
            let payable = math::is_payable(
                acc.owner == &System::id(),
                acc.executable,
                acc.lamports(),
                due,
                rent.minimum_balance(acc.data_len()),
            );
            let (pay_now, owed_after) = math::ledger_step(due, payable);
            if pay_now > 0 {
                pay(&config_info, acc, pay_now)?;
                paid = paid.checked_add(pay_now).ok_or(FeeSharingError::MathOverflow)?;
            }
            if owed_after > 0 {
                owed_total = owed_total.checked_add(owed_after).ok_or(FeeSharingError::MathOverflow)?;
                emit!(ShareDeferred { mint, shareholder: acc.key(), owed: owed_after });
            }
            cfg.owed[i] = owed_after;
        }

        if launchpad_amount > 0 || dex_amount > 0 {
            emit!(CreatorFeesSwept { mint, config: config_info.key(), launchpad_amount, dex_amount });
        }
        emit!(CreatorFeesDistributed {
            mint,
            config: config_info.key(),
            distributable,
            paid,
            owed: owed_total,
            dust,
        });
        Ok(())
    }
}

/// Claims both venues' ["fee_vault", config] into the config, the config PDA
/// signing as each vault's recipient. Returns (launchpad, DEX) lamports moved.
///
/// A venue is skipped only when its vault holds nothing above its rent floor:
/// `claim_fee_vault` refuses an empty vault (FeeVaultEmpty), and that refusal
/// must not fail a lock or a distribution on a launch that has only ever
/// traded on the other venue.
///
/// CPIs only — callers run this BEFORE their first direct lamport move.
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn sweep<'info>(
    config: &AccountInfo<'info>,
    mint: &Pubkey,
    bump: u8,
    launchpad_fee_vault: &SystemAccount<'info>,
    dex_fee_vault: &SystemAccount<'info>,
    launchpad_program: &Program<'info, SigmaLaunchpad>,
    dex_program: &Program<'info, SigmaDex>,
    system_program: &Program<'info, System>,
    vault_rent_min: u64,
) -> Result<(u64, u64)> {
    let seeds: &[&[u8]] = &[SHARING_CONFIG_SEED, mint.as_ref(), &[bump]];

    let launchpad_amount = launchpad_fee_vault.lamports().saturating_sub(vault_rent_min);
    if launchpad_amount > 0 {
        sigma_launchpad::cpi::claim_fee_vault(CpiContext::new_with_signer(
            launchpad_program.to_account_info(),
            sigma_launchpad::cpi::accounts::ClaimFeeVault {
                recipient: config.clone(),
                fee_vault: launchpad_fee_vault.to_account_info(),
                system_program: system_program.to_account_info(),
            },
            &[seeds],
        ))?;
    }

    let dex_amount = dex_fee_vault.lamports().saturating_sub(vault_rent_min);
    if dex_amount > 0 {
        sigma_dex::cpi::claim_fee_vault(CpiContext::new_with_signer(
            dex_program.to_account_info(),
            sigma_dex::cpi::accounts::ClaimFeeVault {
                recipient: config.clone(),
                fee_vault: dex_fee_vault.to_account_info(),
                system_program: system_program.to_account_info(),
            },
            &[seeds],
        ))?;
    }

    Ok((launchpad_amount, dex_amount))
}

/// Direct debit of the config, direct credit of `to`. Legal because this
/// program owns the config and any program may credit any writable account.
/// No CPI may follow a call to this in the same instruction (crate header).
fn pay(config: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    let from_after = config.lamports().checked_sub(amount).ok_or(FeeSharingError::MathOverflow)?;
    let to_after = to.lamports().checked_add(amount).ok_or(FeeSharingError::MathOverflow)?;
    **config.try_borrow_mut_lamports()? = from_after;
    **to.try_borrow_mut_lamports()? = to_after;
    Ok(())
}

#[derive(Accounts)]
pub struct CreateFeeSharingConfig<'info> {
    /// The market's creator — the launchpad's `has_one = creator` is the
    /// check. Pays the config's rent here and, inside the launchpad, the
    /// handoff record's rent, the quote lock's and both fee vaults' rent
    /// floors.
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: the launch mint. Only its key is used, as the config's seed; the
    /// launchpad refuses unless it is the mint of a market this creator owns.
    pub mint: UncheckedAccount<'info>,
    /// ["sharing-config", mint]. `init` makes creation one-shot per mint.
    #[account(
        init,
        payer = creator,
        space = CONFIG_SPACE,
        seeds = [SHARING_CONFIG_SEED, mint.key().as_ref()],
        bump,
    )]
    pub sharing_config: Box<Account<'info, SharingConfig>>,
    /// CHECK: the launchpad's Market of this mint; the launchpad deserializes
    /// and checks it.
    #[account(
        seeds = [sigma_launchpad::constants::MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub market: UncheckedAccount<'info>,
    /// CHECK: the launchpad's LaunchSplit of this mint. A market without one
    /// (a legacy or Bagwork launch) is refused by the launchpad.
    #[account(
        seeds = [sigma_launchpad::constants::SPLIT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub launch_split: UncheckedAccount<'info>,
    /// CHECK: the launchpad's BigRedState of this mint — where it records the
    /// handover.
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub big_red_state: UncheckedAccount<'info>,
    /// CHECK: the launchpad's ["quote", mint]. Existence probe: a pair market
    /// is refused by the launchpad.
    #[account(
        seeds = [sigma_launchpad::constants::QUOTE_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub quote_config: UncheckedAccount<'info>,
    /// CHECK: the launchpad's ["creator_handoff", mint], created in the CPI.
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::HANDOFF_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub creator_handoff: UncheckedAccount<'info>,
    /// The launchpad's ["fee_vault", config] — where the curve's leg accrues.
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub launchpad_fee_vault: SystemAccount<'info>,
    /// The DEX's ["fee_vault", config] — where the pool's leg accrues.
    #[account(
        mut,
        seeds = [sigma_dex::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_fee_vault: SystemAccount<'info>,
    /// CHECK: the DEX pool of this mint. Written only when the market has
    /// already migrated; absent (an empty address) before that.
    #[account(
        mut,
        seeds = [sigma_dex::constants::POOL_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_pool: UncheckedAccount<'info>,
    pub launchpad_program: Program<'info, SigmaLaunchpad>,
    pub dex_program: Program<'info, SigmaDex>,
    pub system_program: Program<'info, System>,
    /// CHECK: the launchpad's ["quote_vault", mint] — the address its
    /// `init_quote_config` must create. The handover leaves a
    /// `NativeQuoteLock` there (or finds the one a Zero Capital launch already
    /// has), which is what keeps a handed-over market on SOL for life: this
    /// config holds lamports only. The launchpad creates and checks it; here
    /// it is only pinned to the mint so the CPI cannot be handed another
    /// market's. LAST, so the slots above keep their ordinals.
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::QUOTE_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub quote_lock: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct UpdateFeeSharesV2<'info> {
    /// Receives everything accrued under the old list.
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut,
        seeds = [SHARING_CONFIG_SEED, sharing_config.mint.as_ref()],
        bump = sharing_config.bump,
        has_one = admin @ FeeSharingError::NotAdmin,
        constraint = !sharing_config.admin_revoked @ FeeSharingError::AdminRevoked,
    )]
    pub sharing_config: Box<Account<'info, SharingConfig>>,
    /// The launchpad's ["fee_vault", config]. Required and address-pinned:
    /// the lock cannot be written with this venue unswept.
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub launchpad_fee_vault: SystemAccount<'info>,
    /// The DEX's ["fee_vault", config]. Required and address-pinned likewise.
    #[account(
        mut,
        seeds = [sigma_dex::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_fee_vault: SystemAccount<'info>,
    pub launchpad_program: Program<'info, SigmaLaunchpad>,
    pub dex_program: Program<'info, SigmaDex>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DistributeCreatorFeesV2<'info> {
    /// Anyone. Signs the transaction and pays its fee; holds no power here.
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [SHARING_CONFIG_SEED, sharing_config.mint.as_ref()],
        bump = sharing_config.bump,
    )]
    pub sharing_config: Box<Account<'info, SharingConfig>>,
    /// The launchpad's ["fee_vault", config].
    #[account(
        mut,
        seeds = [sigma_launchpad::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_launchpad::ID,
    )]
    pub launchpad_fee_vault: SystemAccount<'info>,
    /// The DEX's ["fee_vault", config].
    #[account(
        mut,
        seeds = [sigma_dex::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_fee_vault: SystemAccount<'info>,
    pub launchpad_program: Program<'info, SigmaLaunchpad>,
    pub dex_program: Program<'info, SigmaDex>,
    pub system_program: Program<'info, System>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::hash::hash;
    use anchor_lang::Discriminator;

    fn full_config() -> SharingConfig {
        SharingConfig {
            bump: 254,
            version: CONFIG_VERSION,
            status: STATUS_ACTIVE,
            mint: Pubkey::new_from_array([7; 32]),
            admin: Pubkey::new_from_array([9; 32]),
            admin_revoked: true,
            shareholders: (0..MAX_SHAREHOLDERS as u8)
                .map(|i| Shareholder { address: Pubkey::new_from_array([i + 1; 32]), share_bps: 1_000 })
                .collect(),
            owed: vec![u64::MAX; MAX_SHAREHOLDERS],
        }
    }

    #[test]
    fn ten_shareholders_and_their_earmarks_fit_the_allocation() {
        let mut bytes = Vec::new();
        full_config().try_serialize(&mut bytes).unwrap();
        // disc 8 + bump/version/status 3 + mint 32 + admin 32 + revoked 1
        // + (4 + 10 × 34) shareholders + (4 + 10 × 8) owed.
        assert_eq!(bytes.len(), 8 + 3 + 32 + 32 + 1 + 4 + 10 * 34 + 4 + 10 * 8);
        assert_eq!(bytes.len(), 504);
        assert!(bytes.len() <= CONFIG_SPACE);
        assert_eq!(CONFIG_SPACE, 1024);
        // And it reads back out of the full 1024-byte account, zero tail and all.
        bytes.resize(CONFIG_SPACE, 0);
        let back = SharingConfig::try_deserialize(&mut &bytes[..]).unwrap();
        assert_eq!(back.shareholders, full_config().shareholders);
        assert_eq!(back.owed, full_config().owed);
    }

    #[test]
    fn the_fixed_fields_sit_where_the_readers_expect() {
        let mut bytes = Vec::new();
        full_config().try_serialize(&mut bytes).unwrap();
        assert_eq!(&bytes[..8], SharingConfig::DISCRIMINATOR);
        assert_eq!((bytes[8], bytes[9], bytes[10]), (254, 1, 0));
        // mint at 8 + 3 — the offset the build spec names for outside readers.
        assert_eq!(&bytes[11..43], &[7u8; 32]);
        assert_eq!(&bytes[43..75], &[9u8; 32]);
        assert_eq!(bytes[75], 1);
        // The list's length prefix follows directly.
        assert_eq!(&bytes[76..80], &10u32.to_le_bytes());
    }

    #[test]
    fn a_fresh_config_is_the_creator_alone_and_unlocked() {
        // What create writes, at its smallest: one shareholder, one earmark.
        let creator = Pubkey::new_from_array([3; 32]);
        let list = vec![Shareholder { address: creator, share_bps: BPS }];
        assert!(math::validate_shares(&list, &[]).is_ok());
        assert_eq!(math::dues(1_000, &list, &[0]), Some((vec![1_000], 0)));
    }

    #[test]
    fn discriminators_are_pinned() {
        // sha256("account:SharingConfig")[..8] — re-derived AND a literal, so
        // a rename fails here before it fails on chain.
        let h = hash(b"account:SharingConfig").to_bytes();
        assert_eq!(SharingConfig::DISCRIMINATOR, &h[..8]);
        assert_eq!(SharingConfig::DISCRIMINATOR, &[216u8, 74, 9, 0, 56, 140, 93, 75]);
        for (name, disc) in [
            ("FeeSharingConfigCreated", FeeSharingConfigCreated::DISCRIMINATOR),
            ("FeeSharesLocked", FeeSharesLocked::DISCRIMINATOR),
            ("CreatorFeesSwept", CreatorFeesSwept::DISCRIMINATOR),
            ("CreatorFeesDistributed", CreatorFeesDistributed::DISCRIMINATOR),
            ("ShareDeferred", ShareDeferred::DISCRIMINATOR),
        ] {
            let h = hash(format!("event:{name}").as_bytes()).to_bytes();
            assert_eq!(disc, &h[..8], "{name}");
        }
        // sha256("global:<ix>")[..8] — what the client builders send. The
        // names are the wire: exactly these three.
        for (name, disc, pin) in [
            ("create_fee_sharing_config", instruction::CreateFeeSharingConfig::DISCRIMINATOR, [195u8, 78, 86, 76, 111, 52, 251, 213]),
            ("update_fee_shares_v2", instruction::UpdateFeeSharesV2::DISCRIMINATOR, [111u8, 251, 49, 6, 78, 78, 106, 18]),
            ("distribute_creator_fees_v2", instruction::DistributeCreatorFeesV2::DISCRIMINATOR, [255u8, 203, 19, 79, 244, 68, 8, 159]),
        ] {
            let h = hash(format!("global:{name}").as_bytes()).to_bytes();
            assert_eq!(disc, &h[..8], "{name}");
            assert_eq!(disc, &pin[..], "{name} pin");
        }
    }

    #[test]
    fn id_and_seed_equal_both_venues_copies() {
        assert_eq!(ID.to_string(), "EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo");
        assert_eq!(SHARING_CONFIG_SEED, b"sharing-config");
        // The launchpad admits this program's CPI by deriving the config from
        // its own copies; the DEX recognises a handed-over pool the same way.
        assert_eq!(sigma_launchpad::constants::FEE_SHARING_PROGRAM_ID, ID);
        assert_eq!(sigma_dex::constants::FEE_SHARING_PROGRAM_ID, ID);
        assert_eq!(sigma_launchpad::constants::SHARING_CONFIG_SEED, SHARING_CONFIG_SEED);
        assert_eq!(sigma_dex::constants::SHARING_CONFIG_SEED, SHARING_CONFIG_SEED);
        // Both venues' fee vaults are ["fee_vault", recipient] under their own id.
        assert_eq!(sigma_launchpad::constants::FEE_VAULT_SEED, b"fee_vault");
        assert_eq!(sigma_dex::constants::FEE_VAULT_SEED, b"fee_vault");
    }

    #[test]
    fn error_codes_are_the_wire() {
        let code = |e: FeeSharingError| u32::from(e);
        assert_eq!(code(FeeSharingError::NotAdmin), 6000);
        assert_eq!(code(FeeSharingError::AdminRevoked), 6001);
        assert_eq!(code(FeeSharingError::BadShareholderCount), 6002);
        assert_eq!(code(FeeSharingError::ZeroShare), 6003);
        assert_eq!(code(FeeSharingError::SharesNotWhole), 6004);
        assert_eq!(code(FeeSharingError::DuplicateShareholder), 6005);
        assert_eq!(code(FeeSharingError::ForbiddenShareholder), 6006);
        assert_eq!(code(FeeSharingError::ShareholderAccountsMismatch), 6007);
        assert_eq!(code(FeeSharingError::ShareholderNotWritable), 6008);
        assert_eq!(code(FeeSharingError::ShareholderNotFundedWallet), 6009);
        assert_eq!(code(FeeSharingError::MathOverflow), 6010);
        assert_eq!(code(FeeSharingError::AdminNotPayable), 6011);
    }
}
