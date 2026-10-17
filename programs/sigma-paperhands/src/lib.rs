//! Sigma paper-hands — the Token-2022 transfer hook on a marketing-allocation
//! launch mint (docs/MARKETING_ALLOCATION_SPEC.md §2.1).
//!
//! For the first 7 days after launch a wallet that has CLAIMED from the
//! marketing vault may move 20% of its claimed amount out per rolling 24 h
//! free; anything beyond that in the window is excess, taxed 33% to the
//! founder. Every outflow of the mint — a sell on the curve, a sell on the
//! AMM, a plain transfer — passes `execute`, with no venue check: the rule
//! follows the wallet, not the pool. A wallet with no row never claimed and
//! is never measured, which is how curve and AMM buyers stay untouched. A
//! claimant's move between its own accounts is exempt only when the
//! destination carries `ImmutableOwner` (every ATA does): a mutable-owner
//! account can be handed to a fresh key with `SetAuthority`, which is not a
//! transfer and never reaches this hook, so a self-move into one is measured
//! like any other outflow.
//!
//! ── WHY THE TAX IS PREPAID ──
//!   A hook is invoked by Token-2022 with every account de-escalated: it can
//!   refuse a transfer and write its own PDAs, and nothing else. It cannot
//!   move tokens, so it cannot carve a tax from the transfer it is judging.
//!   The marketing program's `pay_paper_hands_tax` moves the 33% to the
//!   founder and CPIs `grant_excess` here to record the allowance; an
//!   outflow that would exceed the free 20% without a matching allowance is
//!   refused with `PaperHandsTaxDue`. Sigma's own sell path prepays
//!   automatically; a wallet-app transfer that trips it fails with that error
//!   until the tax is paid through Sigma.
//!
//! ── WHY THIS IS ITS OWN PROGRAM ──
//!   Solana forbids A → Token-2022 → A re-entry, so the program that owns the
//!   vault and transfers the hooked mint (sigma-marketing's `claim`, `sweep`,
//!   `pay_paper_hands_tax`) cannot be the mint's hook program. The rules live
//!   here, the money lives there, and the three CPI-only instructions below
//!   are signed by the marketing program's Allocation PDA — the only account
//!   that may open a mint here, enroll a claimant or grant an allowance.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token_interface::spl_token_2022::{
    extension::{
        immutable_owner::ImmutableOwner, transfer_hook::TransferHookAccount, BaseStateWithExtensions,
        StateWithExtensions,
    },
    state::Account as Token2022Account,
};
use anchor_spl::token_interface::{Mint, TokenAccount};
use spl_tlv_account_resolution::{account::ExtraAccountMeta, seeds::Seed, state::ExtraAccountMetaList};
use spl_transfer_hook_interface::instruction::ExecuteInstruction;

pub mod constants;
pub mod errors;
pub mod math;
pub mod state;

use constants::*;
use errors::PaperHandsError;
use state::*;

declare_id!("NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2");

#[program]
pub mod sigma_paperhands {
    use super::*;

    /// Told by the marketing program at creation: `init_allocation` CPIs this
    /// with the Allocation PDA signing, right before the launchpad mints the
    /// reserved bucket into the vault. Writes the hook's validation account —
    /// what Token-2022 appends to every transfer of the mint. That the mint
    /// actually hooks to this program is the marketing program's check
    /// (`MintNotHooked`, spec §2.2.3.2); a list for an unhooked mint is inert.
    pub fn initialize_extra_account_metas(ctx: Context<InitializeExtraAccountMetas>) -> Result<()> {
        let mint_key = ctx.accounts.mint.key();

        // Execute's fixed accounts are 0 source, 1 mint, 2 destination,
        // 3 owner, 4 this list; the extras start at 5.
        let metas = [
            // 5: this mint's Allocation — read for `launch_at`. A literal key,
            // not an external-PDA seed rule: that rule names the owning
            // program by its INDEX in the account list, which would make the
            // marketing program a third extra and shift the Execute order
            // every caller mirrors. The Allocation signs this very
            // instruction, so its key is exactly PDA(["allocation", mint],
            // MARKETING_PROGRAM_ID) and fixed for the mint's life.
            ExtraAccountMeta::new_with_pubkey(&ctx.accounts.allocation.key(), false, false)?,
            // 6: the SOURCE owner's row — owner is at bytes 32..64 of a token
            // account. Writable: the hook writes the window into it.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: ROW_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 0, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
        ];
        let size = ExtraAccountMetaList::size_of(metas.len())?;
        let lamports = Rent::get()?.minimum_balance(size);
        let bump = ctx.bumps.extra_account_meta_list;
        let seeds: &[&[u8]] = &[EXTRA_ACCOUNT_METAS_SEED, mint_key.as_ref(), &[bump]];
        system_program::create_account(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::CreateAccount {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.extra_account_meta_list.to_account_info(),
                },
                &[seeds],
            ),
            lamports,
            size as u64,
            &crate::ID,
        )?;
        let mut data = ctx.accounts.extra_account_meta_list.try_borrow_mut_data()?;
        ExtraAccountMetaList::init::<ExecuteInstruction>(&mut data, &metas)?;
        Ok(())
    }

    /// Record a claimant. The marketing program's `claim` CPIs this after
    /// each payout with the wallet's cumulative claimed total, the claimant's
    /// own signature carrying through as `payer`. A first claim creates the
    /// row; a re-claim only raises `claimed` — the live window's tallies are
    /// the wallet's own history and stay.
    pub fn enroll(ctx: Context<Enroll>, claimed_total: u64) -> Result<()> {
        let row = &mut ctx.accounts.row;
        // `claimed` is the base of the free 20%: it may only grow. A fresh row
        // reads 0 here, so this also refuses enrolling a wallet that has
        // claimed nothing (free would be 0 and every outflow taxed).
        require!(claimed_total > 0 && claimed_total >= row.claimed, PaperHandsError::InvalidAmount);
        row.mint = ctx.accounts.mint.key();
        row.wallet = ctx.accounts.wallet.key();
        row.claimed = claimed_total;
        row.bump = ctx.bumps.row;
        Ok(())
    }

    /// Buy allowance. The marketing program's `pay_paper_hands_tax` CPIs this
    /// before it moves the tax to the founder, so the tax transfer and the
    /// sell it covers both land inside the window this grant anchors.
    pub fn grant_excess(ctx: Context<GrantExcess>, excess: u64, tax: u64) -> Result<()> {
        require!(excess > 0, PaperHandsError::InvalidAmount);
        let row_ai = ctx.accounts.row.to_account_info();
        require!(
            !row_ai.data_is_empty() && row_ai.owner == &crate::ID,
            PaperHandsError::RowMissing
        );
        let mut row = load_row(&row_ai, &ctx.accounts.mint.key())?;
        let now = Clock::get()?.unix_timestamp;
        math::apply_grant(&mut row, excess, tax, now)?;
        store_row(&row_ai, &row)
    }

    /// THE HOOK. Token-2022 invokes this after moving the tokens, with the
    /// accounts the validation list names. Passes anything that is not a
    /// claimant's outflow inside the tax period; otherwise refuses when the
    /// window's excess is not prepaid, and accounts for the movement.
    #[interface(spl_transfer_hook_interface::execute)]
    pub fn execute(ctx: Context<Execute>, amount: u64) -> Result<()> {
        // Only inside a real transfer: Token-2022 flags both accounts while it
        // calls us, and nothing else can set that flag.
        require_transferring(&ctx.accounts.source_token.to_account_info())?;
        let mint_key = ctx.accounts.mint.key();

        // No row ⇒ never claimed ⇒ never measured. This is the common path:
        // every curve buy (source: the curve vault) and every AMM trade
        // (source: the pool) exits here.
        let row_ai = ctx.accounts.row.to_account_info();
        if row_ai.data_is_empty() || row_ai.owner != &crate::ID {
            return Ok(());
        }

        let launch_at = read_allocation_launch_at(&ctx.accounts.allocation.to_account_info(), &mint_key)?;
        let now = Clock::get()?.unix_timestamp;
        if math::period_over(launch_at, now) {
            // The row is left as is: a stale window is harmless once nothing
            // reads it again.
            return Ok(());
        }

        // A claimant moving between its own accounts is not an outflow — but
        // only when the destination can never change hands. Token-2022
        // refuses SetAuthority(AccountOwner) solely for accounts carrying
        // ImmutableOwner (ATAs always do); a plain account without it could be
        // handed to a fresh key with no transfer and no hook, so a self-move
        // into one is a handover in two steps and is measured like any other
        // outflow.
        let src_owner = ctx.accounts.source_token.owner;
        if src_owner == ctx.accounts.destination_token.owner
            && has_immutable_owner(&ctx.accounts.destination_token.to_account_info())?
        {
            return Ok(());
        }

        let mut row = load_row(&row_ai, &mint_key)?;
        require!(row.wallet == src_owner, PaperHandsError::Unauthorized);
        let free = math::free_amount(row.claimed);
        math::apply_outflow(&mut row, amount, now, free)?;
        store_row(&row_ai, &row)
    }
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */

fn require_transferring(token_account: &AccountInfo) -> Result<()> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    let ext = st
        .get_extension::<TransferHookAccount>()
        .map_err(|_| PaperHandsError::NotTransferring)?;
    require!(bool::from(ext.transferring), PaperHandsError::NotTransferring);
    Ok(())
}

/// Whether a token account carries `ImmutableOwner` — the one extension
/// that makes Token-2022 refuse `SetAuthority(AccountOwner)` on it.
fn has_immutable_owner(token_account: &AccountInfo) -> Result<bool> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    Ok(st.get_extension::<ImmutableOwner>().is_ok())
}

/// `launch_at` out of sigma-marketing's Allocation for this mint, by offset
/// (constants.rs). Owner, discriminator and mint together pin the account:
/// only the marketing program can own an account with that discriminator,
/// and it keys exactly one Allocation per mint.
fn read_allocation_launch_at(ai: &AccountInfo, mint: &Pubkey) -> Result<i64> {
    require!(ai.owner == &MARKETING_PROGRAM_ID, PaperHandsError::BadAllocation);
    let data = ai.try_borrow_data()?;
    require!(data.len() >= ALLOCATION_LEN, PaperHandsError::BadAllocation);
    require!(data[..8] == ALLOCATION_DISCRIMINATOR, PaperHandsError::BadAllocation);
    require!(
        data[ALLOCATION_MINT_OFFSET..ALLOCATION_MINT_OFFSET + 32] == mint.to_bytes(),
        PaperHandsError::BadAllocation
    );
    let mut raw = [0u8; 8];
    raw.copy_from_slice(&data[ALLOCATION_LAUNCH_AT_OFFSET..ALLOCATION_LAUNCH_AT_OFFSET + 8]);
    Ok(i64::from_le_bytes(raw))
}

/// A row this program wrote, for this mint. The caller has already ruled
/// out an empty account; the discriminator check inside `try_deserialize`
/// rules out anything else we own.
fn load_row(ai: &AccountInfo, mint: &Pubkey) -> Result<PaperHandsRow> {
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let row = PaperHandsRow::try_deserialize(&mut slice)?;
    require!(row.mint == *mint, PaperHandsError::Unauthorized);
    Ok(row)
}

fn store_row(ai: &AccountInfo, row: &PaperHandsRow) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut slice: &mut [u8] = &mut data;
    row.try_serialize(&mut slice)?;
    Ok(())
}

/* ── Accounts ─────────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeExtraAccountMetas<'info> {
    /// The marketing program's Allocation PDA for this mint, signing through
    /// the `init_allocation` CPI: only the marketing program opens a mint here.
    #[account(
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump,
        seeds::program = MARKETING_PROGRAM_ID,
    )]
    pub allocation: Signer<'info>,
    /// The launch creator, whose signature carries through the CPI chain.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["extra-account-metas", mint] — created and written here.
    #[account(mut, seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Enroll<'info> {
    #[account(
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump,
        seeds::program = MARKETING_PROGRAM_ID,
    )]
    pub allocation: Signer<'info>,
    /// The claimant: pays its own row's rent, and its signature is what
    /// proves the wallet asked to be measured.
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the wallet being enrolled — the claimant itself, never a third
    /// party, so nobody can open a row (and a tax) on someone else.
    #[account(constraint = wallet.key() == payer.key() @ PaperHandsError::Unauthorized)]
    pub wallet: UncheckedAccount<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + PaperHandsRow::INIT_SPACE,
        seeds = [ROW_SEED, mint.key().as_ref(), wallet.key().as_ref()],
        bump
    )]
    pub row: Box<Account<'info, PaperHandsRow>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GrantExcess<'info> {
    #[account(
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump,
        seeds::program = MARKETING_PROGRAM_ID,
    )]
    pub allocation: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["ph", mint, payer] — unchecked so a missing row reads as
    /// `RowMissing` rather than Anchor's generic not-initialized; ownership
    /// and mint are verified in the handler.
    #[account(mut)]
    pub row: UncheckedAccount<'info>,
}

/// Execute's account list: the interface's five, then this program's two in
/// the order `initialize_extra_account_metas` wrote them.
#[derive(Accounts)]
pub struct Execute<'info> {
    #[account(token::mint = mint)]
    pub source_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(token::mint = mint)]
    pub destination_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the transfer's authority, de-escalated by Token-2022.
    pub owner: UncheckedAccount<'info>,
    /// CHECK: the validation account, seed-bound to the mint.
    #[account(seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// CHECK: sigma-marketing's ["allocation", mint] (extra 5) — verified by
    /// owner, discriminator and mint when read.
    pub allocation: UncheckedAccount<'info>,
    /// CHECK: ["ph", mint, source owner] (extra 6), resolved by Token-2022
    /// from the validation list; empty when the source never claimed.
    #[account(mut)]
    pub row: UncheckedAccount<'info>,
}
