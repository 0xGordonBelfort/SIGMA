//! Sigma Gold — the Token-2022 transfer hook on a Gold launch mint
//! (docs/TOKEN_CONTRACTS_SPEC.md §1.2, §3).
//!
//! All of the creator's fee leg reflects back to holders, constantly, forever:
//! the launchpad (on the curve) and the DEX (after graduation) route the 0.5%
//! creator leg into this market's vault instead of the creator's wallet, and
//! every enrolled holder earns a pro-rata share by TRACKED balance through one
//! accumulator (`acc_per_share`, 2^64-scaled — the house precedent). One hour
//! a day, chosen by the creator in UTC, the creator leg is not charged at all:
//! the trader pays 0.8% and nobody receives the other 0.5% — not the creator,
//! not holders. Sigma's and the liquidity legs never change.
//!
//! ── WHY A HOOK ──
//!   Pro-rata needs balances this program can trust. Token-2022 invokes a
//!   mint's transfer hook on EVERY transfer with the source and destination
//!   token accounts in hand, so `execute` below checkpoints the two owners'
//!   rows and moves `tracked_balance` between them — which is how a buyer who
//!   sells on the AMM stops earning and the wallet that bought from them
//!   starts, without either venue knowing this program exists. The hook
//!   REFUSES NOTHING and CREATES NOTHING: an owner with no row is simply
//!   untracked (opt-in eligibility, spec D4). One hook per mint is a
//!   Token-2022 fact, which is why Gold and Marketing Allocation (the
//!   paper-hands hook) are mutually exclusive on Solana (D2a).
//!
//! ── WHY NO CPI ON THE HOT PATH ──
//!   The venues only move lamports into the vault. This program notices the
//!   vault grew (`available − accounted`) on its next `sync` — inside the hook,
//!   an `enroll`, a `claim`, or a permissionless `sync` — and folds the
//!   difference into the index. No venue needs to know the accumulator, and a
//!   venue that forgets to call anything loses nothing: the income waits in
//!   the vault until someone touches the market.
//!
//! ── WHY THE VAULT IS SYSTEM-OWNED ──
//!   The launchpad feeds it exactly as it feeds Big Red's vault — a system
//!   transfer from the buyer, a direct lamport credit from the Market PDA on a
//!   sell — and both of those credit any account. Paying a claim OUT of it is
//!   a system transfer signed by the vault's own seeds, which a dataless
//!   system PDA can do and a program-owned data account cannot be the source
//!   of. Its rent floor is paid once at `initialize` so a one-lamport
//!   reflection never has to be the one that makes it rent-exempt.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::spl_token_2022::{
    extension::{
        transfer_hook::{TransferHook, TransferHookAccount},
        BaseStateWithExtensions, StateWithExtensions,
    },
    state::{Account as Token2022Account, Mint as Token2022Mint},
};
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};
use spl_tlv_account_resolution::{account::ExtraAccountMeta, seeds::Seed, state::ExtraAccountMetaList};
use spl_transfer_hook_interface::instruction::ExecuteInstruction;

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::GoldError;
use events::*;
use state::*;

declare_id!("9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz");

#[program]
pub mod sigma_gold {
    use super::*;

    /// Told by the launchpad at creation: `create_launch_gold` CPIs this with
    /// the market PDA signing, before it mints the supply. Writes the
    /// GoldConfig, funds the vault's rent floor from the creator, and writes
    /// the hook's validation account — what Token-2022 appends to every
    /// transfer of the mint. The mint must already carry THIS program as its
    /// hook with the authority burned: a repointable hook would let someone
    /// else's code take over the value path after launch.
    pub fn initialize(ctx: Context<Initialize>, hour_utc: u8) -> Result<()> {
        require!(hour_utc <= MAX_HOUR_UTC, GoldError::BadHour);
        require_gold_hooked_mint(&ctx.accounts.mint.to_account_info())?;
        let mint_key = ctx.accounts.mint.key();

        let c = &mut ctx.accounts.config;
        c.mint = mint_key;
        c.creator = ctx.accounts.payer.key();
        c.hour_utc = hour_utc;
        c.quote_mint = Pubkey::default(); // lamports — see state.rs
        c.acc_per_share = 0;
        c.eligible_supply = 0;
        c.total_reflected = 0;
        c.accounted = 0;
        c.holders = 0;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;

        // The vault's rent floor, paid once by the creator (Big Red's
        // configure_big_red does the same for its vault). `math::available`
        // subtracts this floor on every read, so it is never mistaken for
        // income.
        let rent_min = Rent::get()?.minimum_balance(0);
        let have = ctx.accounts.vault.lamports();
        if have < rent_min {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.payer.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                rent_min - have,
            )?;
        }

        // Execute's fixed accounts are 0 source, 1 mint, 2 destination,
        // 3 owner, 4 this list; the extras start at 5. Every extra is a PDA
        // of THIS program, derived by Token-2022 from the mint and the two
        // token accounts' owner bytes (32..64 of a token account), so the
        // client needs no RPC to resolve them and the launchpad / DEX find
        // the config and vault in the same remaining accounts the hook needs.
        let metas = [
            // 5: ["gold", mint] — the config. Writable: sync and checkpoints write it.
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: CONFIG_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                true,
            )?,
            // 6: ["gold_vault", mint] — read for its balance here, but
            // WRITABLE in the list: the launchpad and the DEX credit the
            // creator leg to it in the same transaction, and the accounts a
            // hooked trade carries are exactly these.
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: VAULT_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                true,
            )?,
            // 7: ["holder", mint, source owner] — tolerated absent.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 0, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
            // 8: ["holder", mint, destination owner] — tolerated absent.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 2, data_index: 32, length: 32 },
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

    /// The creator moves the hour. Any time, any number of times: the window
    /// is read live by every trade, so the change is effective on the next
    /// one.
    pub fn set_gold_hour(ctx: Context<SetGoldHour>, hour_utc: u8) -> Result<()> {
        require!(hour_utc <= MAX_HOUR_UTC, GoldError::BadHour);
        let c = &mut ctx.accounts.config;
        c.hour_utc = hour_utc;
        emit!(GoldHourSet { mint: c.mint, hour_utc });
        Ok(())
    }

    /// A wallet opts in. Its tracked balance starts at its ATA balance and
    /// its index at the current accumulator — after a `sync`, so income that
    /// landed while OTHER holders were eligible folds to them first and is
    /// not shared with a wallet that was not there for it. Income that
    /// landed while NOBODY was eligible is different: `sync` cannot fold it
    /// (math.rs — it waits), so it is still unaccounted after this call and
    /// folds, in full, to this wallet alone on the next touch if it is the
    /// first to hold a balance (spec §3; pinned in math.rs and tests/gold.ts).
    /// The wallet pays its own row's rent.
    pub fn enroll(ctx: Context<Enroll>) -> Result<()> {
        let holder = &mut ctx.accounts.holder;
        // `init_if_needed` gives the named error instead of Anchor's generic
        // "already in use" — a fresh row reads a zero wallet.
        require!(holder.wallet == Pubkey::default(), GoldError::AlreadyEnrolled);
        let c = &mut ctx.accounts.config;
        sync_config(c, &ctx.accounts.vault.to_account_info())?;
        // A wallet with no ATA yet enrolls at zero and starts tracking on its
        // first inbound transfer.
        let balance = ctx.accounts.holder_token.as_ref().map(|t| t.amount).unwrap_or(0);
        holder.wallet = ctx.accounts.wallet.key();
        holder.tracked_balance = balance;
        holder.acc_paid = c.acc_per_share;
        holder.pending = 0;
        holder.bump = ctx.bumps.holder;
        c.eligible_supply = c.eligible_supply.checked_add(balance).ok_or(GoldError::MathOverflow)?;
        c.holders = c.holders.checked_add(1).ok_or(GoldError::MathOverflow)?;
        emit!(GoldEnrolled {
            mint: c.mint,
            wallet: holder.wallet,
            tracked_balance: balance,
            eligible_supply: c.eligible_supply,
        });
        Ok(())
    }

    /// THE HOOK. Token-2022 invokes this after moving the tokens, with the
    /// accounts the validation list names. Folds any new income, then
    /// checkpoints whichever of the two owners is enrolled and moves the
    /// tracked balance. Never refuses, never creates: a missing or foreign
    /// row is an untracked owner.
    #[interface(spl_transfer_hook_interface::execute)]
    pub fn execute(ctx: Context<Execute>, amount: u64) -> Result<()> {
        // Only inside a real transfer: Token-2022 flags both accounts while it
        // calls us, and nothing else can set that flag.
        require_transferring(&ctx.accounts.source_token.to_account_info())?;

        let c = &mut ctx.accounts.config;
        sync_config(c, &ctx.accounts.vault.to_account_info())?;

        let src_owner = ctx.accounts.source_token.owner;
        let dst_owner = ctx.accounts.destination_token.owner;
        let src_ai = ctx.accounts.source_holder.to_account_info();
        let dst_ai = ctx.accounts.destination_holder.to_account_info();

        if src_owner == dst_owner {
            // A wallet moving between its own accounts: the owner's holdings
            // did not change, so checkpoint once (the index may have moved)
            // and leave the balances. Both resolved rows are the same account.
            if let Some(mut h) = load_holder(&src_ai, &src_owner)? {
                math::checkpoint(c, &mut h);
                store_holder(&src_ai, &h)?;
            }
            return Ok(());
        }

        let mut src = load_holder(&src_ai, &src_owner)?;
        let mut dst = load_holder(&dst_ai, &dst_owner)?;
        math::apply_transfer(c, src.as_mut(), dst.as_mut(), amount);
        if let Some(h) = src {
            store_holder(&src_ai, &h)?;
        }
        if let Some(h) = dst {
            store_holder(&dst_ai, &h)?;
        }
        Ok(())
    }

    /// Pay what the wallet has earned, out of the vault, signed by the
    /// vault's seeds. `accounted` falls with the vault so the next `sync`
    /// sees no phantom income.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let vault_ai = ctx.accounts.vault.to_account_info();
        sync_config(c, &vault_ai)?;
        let available = math::available(vault_ai.lamports(), Rent::get()?.minimum_balance(0));
        let pay = math::settle_claim(c, &mut ctx.accounts.holder, available);
        require!(pay > 0, GoldError::NothingToClaim);

        let mint_key = c.mint;
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), &[c.vault_bump]];
        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: vault_ai,
                    to: ctx.accounts.wallet.to_account_info(),
                },
                &[vault_seeds],
            ),
            pay,
        )?;
        emit!(GoldClaimed { mint: mint_key, wallet: ctx.accounts.wallet.key(), amount: pay });
        Ok(())
    }

    /// Permissionless: fold the vault's unaccounted income into the index.
    /// The hook, `enroll` and `claim` all do this on their way through; this
    /// is for a reader who wants `total_reflected` current with no trade.
    pub fn sync(ctx: Context<Sync>) -> Result<()> {
        sync_config(&mut ctx.accounts.config, &ctx.accounts.vault.to_account_info())?;
        Ok(())
    }
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */

/// `math::sync` against the vault's live balance; emits when it folded.
fn sync_config(c: &mut GoldConfig, vault: &AccountInfo) -> Result<u64> {
    let available = math::available(vault.lamports(), Rent::get()?.minimum_balance(0));
    let delta = math::sync(c, available);
    if delta > 0 {
        emit!(GoldSynced {
            mint: c.mint,
            delta,
            eligible_supply: c.eligible_supply,
            total_reflected: c.total_reflected,
        });
    }
    Ok(delta)
}

fn require_transferring(token_account: &AccountInfo) -> Result<()> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    let ext = st
        .get_extension::<TransferHookAccount>()
        .map_err(|_| GoldError::NotTransferring)?;
    require!(bool::from(ext.transferring), GoldError::NotTransferring);
    Ok(())
}

/// The mint hooks to THIS program with no authority. Not "exactly one
/// extension" — that stricter shape is the launchpad's check
/// (`GoldMintExtensions`); this program only needs to know the hook it will
/// be invoked through is its own and cannot be moved.
fn require_gold_hooked_mint(mint: &AccountInfo) -> Result<()> {
    require!(mint.owner == &anchor_spl::token_2022::ID, GoldError::MintNotHooked);
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
    let hook = st.get_extension::<TransferHook>().map_err(|_| GoldError::MintNotHooked)?;
    require!(
        Option::<Pubkey>::from(hook.program_id) == Some(crate::ID)
            && Option::<Pubkey>::from(hook.authority).is_none(),
        GoldError::MintNotHooked
    );
    Ok(())
}

/// A row this program wrote for `owner`, or None when the resolved address
/// is empty or not ours (never enrolled). The address was derived by
/// Token-2022 from ["holder", mint, owner], so the wallet check is belt to
/// the seeds' braces.
fn load_holder(ai: &AccountInfo, owner: &Pubkey) -> Result<Option<HolderState>> {
    if ai.data_is_empty() || ai.owner != &crate::ID {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let h = HolderState::try_deserialize(&mut slice)?;
    if h.wallet != *owner {
        return Ok(None);
    }
    Ok(Some(h))
}

fn store_holder(ai: &AccountInfo, h: &HolderState) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut slice: &mut [u8] = &mut data;
    h.try_serialize(&mut slice)?;
    Ok(())
}

/* ── Accounts ─────────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct Initialize<'info> {
    /// The launchpad's Market PDA for this mint, signing through the
    /// `create_launch_gold` CPI: only the venue opens a Gold market here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    /// The launch creator, whose signature carries through the CPI chain:
    /// pays the config, the vault's rent floor and the validation account,
    /// and becomes `GoldConfig.creator`.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = payer,
        space = 8 + GoldConfig::INIT_SPACE,
        seeds = [CONFIG_SEED, mint.key().as_ref()],
        bump
    )]
    pub config: Box<Account<'info, GoldConfig>>,
    /// The reflection vault — system-owned, dataless. See the module header.
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] — created and written here.
    #[account(mut, seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetGoldHour<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED, config.mint.as_ref()],
        bump = config.bump,
        has_one = creator @ GoldError::Unauthorized,
    )]
    pub config: Account<'info, GoldConfig>,
    pub creator: Signer<'info>,
}

#[derive(Accounts)]
pub struct Enroll<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump, has_one = mint)]
    pub config: Box<Account<'info, GoldConfig>>,
    #[account(seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// The wallet enrolling itself — pays its row and is the only identity
    /// that can be enrolled by this signature, so nobody opens a row on
    /// someone else.
    #[account(mut)]
    pub wallet: Signer<'info>,
    /// The wallet's ATA of the mint — the balance tracking starts from.
    /// Optional: a wallet that holds nothing yet has no ATA and enrolls at 0.
    #[account(
        associated_token::mint = mint,
        associated_token::authority = wallet,
        associated_token::token_program = token_program,
    )]
    pub holder_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(
        init_if_needed,
        payer = wallet,
        space = 8 + HolderState::INIT_SPACE,
        seeds = [HOLDER_SEED, config.mint.as_ref(), wallet.key().as_ref()],
        bump
    )]
    pub holder: Box<Account<'info, HolderState>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Execute's account list: the interface's five, then this program's four in
/// the order `initialize` wrote them.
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
    /// ["gold", mint] (extra 5) — exists for every hooked mint, written by
    /// `initialize` before a single unit was minted.
    #[account(mut, seeds = [CONFIG_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, GoldConfig>>,
    /// ["gold_vault", mint] (extra 6) — read for its balance.
    #[account(seeds = [VAULT_SEED, mint.key().as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: ["holder", mint, source owner] (extra 7), resolved by
    /// Token-2022 from the validation list; empty when never enrolled.
    #[account(mut)]
    pub source_holder: UncheckedAccount<'info>,
    /// CHECK: ["holder", mint, destination owner] (extra 8); same rule.
    #[account(mut)]
    pub destination_holder: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, GoldConfig>>,
    #[account(mut, seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(
        mut,
        seeds = [HOLDER_SEED, config.mint.as_ref(), wallet.key().as_ref()],
        bump = holder.bump,
        has_one = wallet @ GoldError::Unauthorized,
    )]
    pub holder: Box<Account<'info, HolderState>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Sync<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Account<'info, GoldConfig>,
    #[account(seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
}
