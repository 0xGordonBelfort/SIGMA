//! Sigma Bagwork — the Solana half of BAGWORK_CONTRACT_SPEC.md.
//!
//! A Solana mint has no code, so the rules cannot live "in the token" the way
//! SigmaBagworkToken.sol carries them on EVM. They live in the next best place
//! the founder decided on (2026-09-30, §7): the mint carries Sigma's own
//! TRANSFER HOOK (this program) and Sigma's own TRANSFER-FEE CONFIG. Every
//! transfer of the mint — a sale to the venue, a buy from it, a wallet-to-wallet
//! send — invokes `execute` here, and Token-2022 withholds the tax on the way.
//!
//! ── WHAT EACH HALF DOES ──
//!   The FEE CONFIG collects: `tax_bps` of every transfer, carved from the
//!   amount moved (the receiver gets the net), withheld in the receiving
//!   account, harvested to the mint by anyone, and withdrawn into the
//!   accumulator vault by `withdraw_withheld_to_vault` — this program is the
//!   withdraw-withheld authority and nobody else is. Rate fixed at creation,
//!   config authority burned, maximum fee unbounded (A10 (a), (b), (c)).
//!   The HOOK enforces and accounts: the 20% wall (revert), the 5% line
//!   (disqualify, the transfer goes through), the $1,000 floor (lifts the
//!   wall only), the rolling 24 h window, and the O(1) accumulator index.
//!
//! ── WHAT A HOOK CANNOT DO, AND HOW THAT SHAPES THE BUILD ──
//!   A hook is invoked by Token-2022 with every account de-escalated: it can
//!   refuse a transfer and write its own PDAs, and nothing else. It cannot
//!   move tokens, cannot create accounts (no payer), and cannot be re-entered
//!   through Token-2022 from its own instructions (Solana forbids A→B→A). So:
//!   • holder rows are created by `enroll`, not by the hook — a wallet must be
//!     enrolled before its first movement OUT (the hook refuses otherwise), and
//!     a wallet that receives before enrolling earns nothing until it does;
//!   • claims are settled here (`settle_claim`) and PAID by the launchpad's
//!     `claim_reflections`, whose PDA owns the accumulator vault;
//!   • the three untaxed movements the spec names are made whole rather than
//!     exempted, because the fee extension exempts nothing (A10 (d)): a claim
//!     is grossed up and its withheld fee is not counted as income; the
//!     graduation seed and any venue↔venue move have their withheld fee
//!     restored by `restore_venue_transfer`, and the hook counts no income on
//!     them.
//!
//! Same rules, same numbers, same accumulator arithmetic as the EVM token —
//! the localnet suite mirrors the 38 specs by name (tests/bagwork.ts).

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token_2022_extensions::transfer_fee::{
    withdraw_withheld_tokens_from_accounts, withdraw_withheld_tokens_from_mint,
    WithdrawWithheldTokensFromAccounts, WithdrawWithheldTokensFromMint,
};
use anchor_spl::token_interface::spl_token_2022::{
    extension::{
        transfer_fee::TransferFeeConfig,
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
pub mod state;

use constants::*;
use errors::BagworkError;
use state::*;

declare_id!("6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm");

#[program]
pub mod sigma_bagwork {
    use super::*;

    /// Told by the venue at creation (A9): the launchpad's `create_launch_bagwork`
    /// CPIs this with the market PDA signing. Verifies the mint carries exactly
    /// the two extensions the spec requires, configured immutably, records the
    /// counterparties, and writes the hook's validation account.
    pub fn initialize(
        ctx: Context<Initialize>,
        tax_bps: u16,
        stable_decimals: u8,
    ) -> Result<()> {
        require!(tax_bps <= MAX_TAX_BPS, BagworkError::TaxTooHigh);
        let mint_key = ctx.accounts.mint.key();
        let config_key = ctx.accounts.config.key();

        // ── The mint: Sigma's hook, Sigma's fee, both immutable ──
        {
            let mint_ai = ctx.accounts.mint.to_account_info();
            let data = mint_ai.try_borrow_data()?;
            let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
            let hook = st
                .get_extension::<TransferHook>()
                .map_err(|_| BagworkError::MintHookMismatch)?;
            require!(
                Option::<Pubkey>::from(hook.program_id) == Some(crate::ID)
                    && Option::<Pubkey>::from(hook.authority).is_none(),
                BagworkError::MintHookMismatch
            );
            let fee = st
                .get_extension::<TransferFeeConfig>()
                .map_err(|_| BagworkError::MintFeeConfigMismatch)?;
            let rate_ok = |f: &anchor_spl::token_interface::spl_token_2022::extension::transfer_fee::TransferFee| {
                u16::from(f.transfer_fee_basis_points) == tax_bps && u64::from(f.maximum_fee) == u64::MAX
            };
            require!(
                Option::<Pubkey>::from(fee.transfer_fee_config_authority).is_none()
                    && Option::<Pubkey>::from(fee.withdraw_withheld_authority) == Some(config_key)
                    && rate_ok(&fee.older_transfer_fee)
                    && rate_ok(&fee.newer_transfer_fee),
                BagworkError::MintFeeConfigMismatch
            );
        }
        require!(
            *ctx.accounts.quote_usd_pool.owner == DEX_PROGRAM_ID
                && !ctx.accounts.quote_usd_pool.data_is_empty(),
            BagworkError::WrongQuoteUsdPool
        );

        // ── The counterparties, derived from the venue's own seeds ──
        let (curve_vault_authority, _) = Pubkey::find_program_address(
            &[LAUNCHPAD_VAULT_SEED, mint_key.as_ref(), LAUNCHPAD_VAULT_AUTH_SUFFIX],
            &LAUNCHPAD_PROGRAM_ID,
        );
        let (pool, _) = Pubkey::find_program_address(&[DEX_POOL_SEED, mint_key.as_ref()], &DEX_PROGRAM_ID);
        let (big_red, _) =
            Pubkey::find_program_address(&[LAUNCHPAD_BIG_RED_SEED, mint_key.as_ref()], &LAUNCHPAD_PROGRAM_ID);

        let c = &mut ctx.accounts.config;
        c.mint = mint_key;
        c.tax_bps = tax_bps;
        c.curve_vault_authority = curve_vault_authority;
        c.pool = pool;
        c.big_red = big_red;
        c.accumulator_authority = ctx.accounts.accumulator_authority.key();
        c.accumulator_vault = ctx.accounts.accumulator_vault.key();
        c.quote_usd_pool = ctx.accounts.quote_usd_pool.key();
        c.stable_decimals = stable_decimals;
        c.acc_per_share = 0;
        c.eligible_supply = 0;
        c.total_tax_collected = 0;
        c.undistributed_tax = 0;
        c.bump = ctx.bumps.config;

        // ── The validation account: what Token-2022 appends to every transfer ──
        // Execute's fixed accounts are 0 source, 1 mint, 2 destination,
        // 3 authority, 4 this list; the extras start at 5.
        let metas = [
            // 5: this launch's config
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: BAGWORK_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                true,
            )?,
            // 6: the SOURCE owner's row — owner is at bytes 32..64 of a token account
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 0, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
            // 7: the DESTINATION owner's row
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 2, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
            // 8: the launchpad program, so 9 can be derived under it
            ExtraAccountMeta::new_with_pubkey(&LAUNCHPAD_PROGRAM_ID, false, false)?,
            // 9: the curve's Market — the token's price before graduation
            ExtraAccountMeta::new_external_pda_with_seeds(
                8,
                &[Seed::Literal { bytes: LAUNCHPAD_MARKET_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                false,
            )?,
            // 10: the DEX program, so 11 can be derived under it
            ExtraAccountMeta::new_with_pubkey(&DEX_PROGRAM_ID, false, false)?,
            // 11: the DEX pool — the token's price after graduation (empty before)
            ExtraAccountMeta::new_external_pda_with_seeds(
                10,
                &[Seed::Literal { bytes: DEX_POOL_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                false,
            )?,
            // 12: the venue's dollar-stable pool — SOL's dollar price
            ExtraAccountMeta::new_with_pubkey(&ctx.accounts.quote_usd_pool.key(), false, false)?,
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

    /// Create a wallet's row. Anyone may pay it for any wallet; it grants
    /// nothing but a ledger entry. Enrolling with the wallet's token account
    /// counts its balance into the eligible supply from now on — never
    /// retroactively: `acc_paid` starts at the current index.
    pub fn enroll(ctx: Context<Enroll>) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        let c = &mut ctx.accounts.config;
        require!(!is_counterparty(c, &owner), BagworkError::CounterpartyCannotEnroll);
        let balance = ctx.accounts.owner_token.as_ref().map(|t| t.amount).unwrap_or(0);
        let h = &mut ctx.accounts.holder;
        h.mint = c.mint;
        h.owner = owner;
        h.acc_paid = c.acc_per_share;
        h.pending = 0;
        h.tracked_balance = balance;
        h.disqualified = false;
        h.last_outflow_at = 0;
        h.window_base = 0;
        h.window_outflow = 0;
        h.bump = ctx.bumps.holder;
        c.eligible_supply = c.eligible_supply.checked_add(balance).ok_or(BagworkError::MathOverflow)?;
        Ok(())
    }

    /// THE HOOK. Token-2022 invokes this after moving the tokens and withholding
    /// the fee, with the accounts the validation list names. Refuses when the
    /// wall binds; otherwise accounts for the movement in O(1).
    #[interface(spl_transfer_hook_interface::execute)]
    pub fn transfer_hook(ctx: Context<TransferHookExecute>, amount: u64) -> Result<()> {
        // Only inside a real transfer: Token-2022 flags both accounts while it
        // calls us, and nothing else can set that flag.
        require_transferring(&ctx.accounts.source_token.to_account_info())?;
        let c = &mut ctx.accounts.config;
        let mint_key = ctx.accounts.mint.key();
        require_keys_eq!(c.mint, mint_key);

        let src_owner = ctx.accounts.source_token.owner;
        let dst_owner = ctx.accounts.destination_token.owner;
        let fee = withheld_fee(&ctx.accounts.mint.to_account_info(), amount)?;
        let net = amount.checked_sub(fee).ok_or(BagworkError::MathOverflow)?;
        let src_cp = is_counterparty(c, &src_owner);
        let dst_cp = is_counterparty(c, &dst_owner);
        let now = Clock::get()?.unix_timestamp;

        // A wallet moving tokens between its own accounts: nothing left the
        // wallet, so no window and no line. The extension withheld the fee
        // regardless, and it is income like any other (a Solana-only cost of
        // consolidating accounts, stated in the architecture doc).
        if src_owner == dst_owner {
            if !src_cp {
                let mut h = load_holder(&ctx.accounts.holder_source, &src_owner, &mint_key)?
                    .ok_or(BagworkError::NotEnrolled)?;
                checkpoint(c, &mut h);
                let dec = fee.min(h.tracked_balance);
                h.tracked_balance -= dec;
                if !h.disqualified {
                    c.eligible_supply = c.eligible_supply.saturating_sub(dec);
                }
                store_holder(&ctx.accounts.holder_source, &h)?;
                take_income(c, fee)?;
            }
            return Ok(());
        }

        // 1. Checkpoints at the current index, on pre-movement balances.
        let mut src = if src_cp {
            None
        } else {
            let mut h = load_holder(&ctx.accounts.holder_source, &src_owner, &mint_key)?
                .ok_or(BagworkError::NotEnrolled)?;
            checkpoint(c, &mut h);
            Some(h)
        };
        let mut dst = if dst_cp {
            None
        } else {
            match load_holder(&ctx.accounts.holder_destination, &dst_owner, &mint_key)? {
                Some(mut h) => {
                    checkpoint(c, &mut h);
                    Some(h)
                }
                None => None, // receiving before enrolling: holds, earns nothing until enrolled
            }
        };

        // 2. The throttle on the movement OUT of a wallet — a sale or a
        //    transfer alike, with no venue check (§4.5). The wall applies while
        //    the bag is worth $1,000 or more, valued live — or cannot be valued.
        if let Some(h) = src.as_mut() {
            let stable_decimals = c.stable_decimals;
            let market = &ctx.accounts.market;
            let pool = &ctx.accounts.pool;
            let usd_pool = &ctx.accounts.quote_usd_pool;
            throttle_core(c, h, amount, now, |balance_before| {
                let (usd, priced) = valuation_usd_e6(stable_decimals, balance_before, market, pool, usd_pool)?;
                Ok(!priced || usd >= FLOOR_USD_E6)
            })?;
        }

        // 3. The ledger. The sender parts with the gross; the receiver gets the net.
        if let Some(h) = src.as_mut() {
            let dec = amount.min(h.tracked_balance);
            h.tracked_balance -= dec;
            if !h.disqualified {
                c.eligible_supply = c.eligible_supply.saturating_sub(dec);
            }
            store_holder(&ctx.accounts.holder_source, h)?;
        }
        if let Some(h) = dst.as_mut() {
            h.tracked_balance = h.tracked_balance.checked_add(net).ok_or(BagworkError::MathOverflow)?;
            if !h.disqualified {
                c.eligible_supply = c.eligible_supply.checked_add(net).ok_or(BagworkError::MathOverflow)?;
            }
            store_holder(&ctx.accounts.holder_destination, h)?;
        }

        // 4. Income. Not on the venue's own tokens moving between its own
        //    accounts (their withheld fee is restored), and not on a claim's
        //    payout (its withheld fee comes back to the vault it left).
        let is_claim_payout = src_owner == c.accumulator_authority;
        if !(src_cp && dst_cp) && !is_claim_payout {
            take_income(c, fee)?;
        }
        Ok(())
    }

    /// Fold what the wallet has earned into its pending balance, zero it, and
    /// return the amount due. The launchpad's `claim_reflections` calls this
    /// and then pays that amount, grossed up, from the accumulator vault.
    pub fn settle_claim(ctx: Context<SettleClaim>) -> Result<u64> {
        let c = &mut ctx.accounts.config;
        let h = &mut ctx.accounts.holder;
        checkpoint(c, h);
        let due = h.pending;
        h.pending = 0;
        Ok(due)
    }

    /// Permissionless: move everything harvested to the mint into the
    /// accumulator vault. Anyone may first run Token-2022's own
    /// `harvest_withheld_tokens_to_mint` over any receiving accounts; this
    /// program is the withdraw authority and the vault the only destination.
    pub fn withdraw_withheld_to_vault(ctx: Context<WithdrawWithheldToVault>) -> Result<()> {
        let mint_key = ctx.accounts.mint.key();
        let bump = ctx.accounts.config.bump;
        let seeds: &[&[u8]] = &[BAGWORK_SEED, mint_key.as_ref(), &[bump]];
        withdraw_withheld_tokens_from_mint(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            WithdrawWithheldTokensFromMint {
                token_program_id: ctx.accounts.token_program.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                destination: ctx.accounts.accumulator_vault.to_account_info(),
                authority: ctx.accounts.config.to_account_info(),
            },
            &[seeds],
        ))
    }

    /// The contract's OWN valuation of `balance` in micro-dollars — the token's
    /// price from its live pool and SOL's dollar price from the venue's
    /// dollar-stable pool (§4.6) — the same function the hook judges the floor
    /// by. For clients and the localnet suite; 0 when nothing is priced.
    pub fn quote_holdings_usd(ctx: Context<QuoteHoldingsUsd>, balance: u64) -> Result<u64> {
        let (usd, priced) = valuation_usd_e6(
            ctx.accounts.config.stable_decimals,
            balance,
            &ctx.accounts.market,
            &ctx.accounts.pool,
            &ctx.accounts.quote_usd_pool,
        )?;
        Ok(if priced { u64::try_from(usd).unwrap_or(u64::MAX) } else { 0 })
    }

    /// Make a venue↔venue movement whole (A9's corollary, A10 (d)): the fee
    /// Token-2022 withheld in one of the venue's own accounts goes straight
    /// back into that account. Only the launchpad's market PDA may ask, and
    /// only for an account the venue owns, so nothing can be routed anywhere else.
    pub fn restore_venue_transfer(ctx: Context<RestoreVenueTransfer>) -> Result<()> {
        let c = &ctx.accounts.config;
        let owner = ctx.accounts.token_account.owner;
        require!(
            owner == c.curve_vault_authority || owner == c.pool || owner == c.accumulator_authority,
            BagworkError::NotAVenueAccount
        );
        let mint_key = ctx.accounts.mint.key();
        let bump = c.bump;
        let seeds: &[&[u8]] = &[BAGWORK_SEED, mint_key.as_ref(), &[bump]];
        withdraw_withheld_tokens_from_accounts(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                WithdrawWithheldTokensFromAccounts {
                    token_program_id: ctx.accounts.token_program.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    destination: ctx.accounts.token_account.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            vec![ctx.accounts.token_account.to_account_info()],
        )
    }
}

/* ── The rules, shared by the hook and the settlement ─────────────────────── */

fn is_counterparty(c: &BagworkConfig, owner: &Pubkey) -> bool {
    *owner == c.curve_vault_authority
        || *owner == c.pool
        || *owner == c.big_red
        || *owner == c.accumulator_authority
}

/// Fold balance × (index − paid) into pending and stamp the index. A
/// disqualified wallet earns nothing new (§3), so nothing is folded.
fn checkpoint(c: &BagworkConfig, h: &mut HolderState) {
    if h.disqualified {
        return;
    }
    let acc = c.acc_per_share;
    if acc == h.acc_paid {
        return;
    }
    if h.tracked_balance > 0 {
        let earned = (h.tracked_balance as u128) * (acc - h.acc_paid) / ACC_PRECISION;
        h.pending = h.pending.saturating_add(earned as u64);
    }
    h.acc_paid = acc;
}

/// Both gates on the window's running total (§4.1–§4.3). `wall_applies` is
/// asked only when the wall would bind — it is the floor's live valuation in
/// the hook, and a stub in the unit tests below, which is what lets the
/// clock rules be tested without a validator that can move its clock.
fn throttle_core(
    c: &mut BagworkConfig,
    h: &mut HolderState,
    amount: u64,
    now: i64,
    wall_applies: impl FnOnce(u64) -> Result<bool>,
) -> Result<()> {
    let balance_before = h.tracked_balance;
    if h.last_outflow_at == 0 || now >= h.last_outflow_at.saturating_add(WINDOW_SECONDS) {
        h.window_base = balance_before;
        h.window_outflow = 0;
    }
    let outflow = h.window_outflow.checked_add(amount).ok_or(BagworkError::MathOverflow)?;
    h.window_outflow = outflow;
    // Every outflow re-anchors the clock, cap hit or not (A8).
    h.last_outflow_at = now;
    let base = h.window_base as u128;

    if (outflow as u128) > base * (HARD_WALL_BPS as u128) / (BPS as u128) {
        // Unpriceable is walled: a venue with nothing to read is a venue where
        // nothing has been sold, and the wall is the default.
        if wall_applies(balance_before)? {
            return err!(BagworkError::HardWall);
        }
    }
    if !h.disqualified && (outflow as u128) > base * (SOFT_LINE_BPS as u128) / (BPS as u128) {
        h.disqualified = true;
        // The whole bag leaves eligibility; what was folded stays claimable.
        c.eligible_supply = c.eligible_supply.saturating_sub(balance_before);
    }
    Ok(())
}

/// Grow the index by this tax over the eligible supply; with nobody eligible
/// the tax waits for the next distribution that has a recipient.
fn take_income(c: &mut BagworkConfig, fee: u64) -> Result<()> {
    if fee == 0 {
        return Ok(());
    }
    c.total_tax_collected = c.total_tax_collected.checked_add(fee).ok_or(BagworkError::MathOverflow)?;
    if c.eligible_supply == 0 {
        c.undistributed_tax = c.undistributed_tax.checked_add(fee).ok_or(BagworkError::MathOverflow)?;
        return Ok(());
    }
    let amount = (fee as u128) + (c.undistributed_tax as u128);
    c.undistributed_tax = 0;
    c.acc_per_share = c
        .acc_per_share
        .checked_add(amount * ACC_PRECISION / (c.eligible_supply as u128))
        .ok_or(BagworkError::MathOverflow)?;
    Ok(())
}

/// holdings × (token price in SOL, from the live venue pool) × (SOL's dollar
/// price, from the venue's own dollar-stable pool), in micro-dollars. `priced`
/// is false when any of those has nothing to read.
fn valuation_usd_e6(
    stable_decimals: u8,
    balance: u64,
    market: &AccountInfo,
    pool: &AccountInfo,
    quote_usd_pool: &AccountInfo,
) -> Result<(u128, bool)> {
    if balance == 0 {
        return Ok((0, true));
    }
    // The token's own pool: the DEX pool once graduated, the curve before.
    let (q, t): (u128, u128) = match read_prefix::<PoolPrefix>(pool, &DEX_PROGRAM_ID)? {
        Some(p) if p.graduated && p.sol_reserves > 0 && p.token_reserves > 0 => {
            (p.sol_reserves as u128, p.token_reserves as u128)
        }
        _ => match read_prefix::<MarketPrefix>(market, &LAUNCHPAD_PROGRAM_ID)? {
            Some(m) if m.virtual_sol > 0 && m.virtual_token > 0 => (m.virtual_sol as u128, m.virtual_token as u128),
            _ => return Ok((0, false)),
        },
    };
    let lamports = (balance as u128) * q / t;
    let usd = match read_prefix::<PoolPrefix>(quote_usd_pool, &DEX_PROGRAM_ID)? {
        Some(p) if p.sol_reserves > 0 && p.token_reserves > 0 => p,
        _ => return Ok((0, false)),
    };
    let stable_e6: u128 = if stable_decimals >= 6 {
        (usd.token_reserves as u128) / 10u128.pow((stable_decimals - 6) as u32)
    } else {
        (usd.token_reserves as u128) * 10u128.pow((6 - stable_decimals) as u32)
    };
    Ok((lamports * stable_e6 / (usd.sol_reserves as u128), true))
}

/// Read another program's account by its leading fields. `None` when the
/// account does not exist yet (a pool before graduation).
fn read_prefix<T: AnchorDeserialize>(ai: &AccountInfo, program: &Pubkey) -> Result<Option<T>> {
    if ai.data_is_empty() || ai.owner != program {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    if data.len() < 8 {
        return Ok(None);
    }
    let mut slice: &[u8] = &data[8..];
    Ok(Some(T::deserialize(&mut slice)?))
}

fn load_holder(ai: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> Result<Option<HolderState>> {
    if ai.data_is_empty() || ai.owner != &crate::ID {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let h = HolderState::try_deserialize(&mut slice)?;
    require!(h.owner == *owner && h.mint == *mint, BagworkError::WrongHolder);
    Ok(Some(h))
}

fn store_holder(ai: &AccountInfo, h: &HolderState) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut slice: &mut [u8] = &mut data;
    h.try_serialize(&mut slice)?;
    Ok(())
}

fn require_transferring(token_account: &AccountInfo) -> Result<()> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    let ext = st
        .get_extension::<TransferHookAccount>()
        .map_err(|_| BagworkError::NotTransferring)?;
    require!(bool::from(ext.transferring), BagworkError::NotTransferring);
    Ok(())
}

/// What Token-2022 withheld on this transfer: the mint's own fee schedule at
/// the current epoch, applied to the gross amount (ceiling division, the
/// extension's arithmetic — see docs/bagwork-architecture.md for the one-unit
/// difference from the EVM floor).
fn withheld_fee(mint: &AccountInfo, amount: u64) -> Result<u64> {
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
    let cfg = st
        .get_extension::<TransferFeeConfig>()
        .map_err(|_| BagworkError::MintFeeConfigMismatch)?;
    let epoch = Clock::get()?.epoch;
    cfg.calculate_epoch_fee(epoch, amount).ok_or_else(|| BagworkError::MathOverflow.into())
}

/* ── Accounts ─────────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct Initialize<'info> {
    /// The launchpad's market PDA for this mint, signing through the
    /// `create_launch_bagwork` CPI: only the venue introduces a launch here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub authority: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = payer,
        space = 8 + BagworkConfig::INIT_SPACE,
        seeds = [BAGWORK_SEED, mint.key().as_ref()],
        bump
    )]
    pub config: Box<Account<'info, BagworkConfig>>,
    /// CHECK: ["extra-account-metas", mint] — created and written here.
    #[account(mut, seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// CHECK: the launchpad's ["bagwork_vault", mint] PDA — owns the accumulator
    /// vault and signs claim payouts.
    #[account(
        seeds = [LAUNCHPAD_BAGWORK_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub accumulator_authority: UncheckedAccount<'info>,
    #[account(token::mint = mint, token::authority = accumulator_authority)]
    pub accumulator_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: a Sigma DEX pool whose token is the venue's dollar stable.
    pub quote_usd_pool: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Enroll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the wallet being enrolled. Anyone may enroll any wallet.
    pub owner: UncheckedAccount<'info>,
    #[account(address = config.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BAGWORK_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    #[account(
        init,
        payer = payer,
        space = 8 + HolderState::INIT_SPACE,
        seeds = [HOLDER_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub holder: Box<Account<'info, HolderState>>,
    /// The wallet's token account for the mint, if it already holds: its
    /// balance joins the eligible supply from now on.
    #[account(token::mint = mint, token::authority = owner)]
    pub owner_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub system_program: Program<'info, System>,
}

/// Execute's account list: the interface's five, then this program's eight
/// in the order `initialize` wrote them.
#[derive(Accounts)]
pub struct TransferHookExecute<'info> {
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
    #[account(mut, seeds = [BAGWORK_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    /// CHECK: ["holder", mint, source owner], resolved by Token-2022 from the
    /// validation list; may be uninitialized (then the source is a
    /// counterparty, or the transfer is refused as NotEnrolled).
    #[account(mut)]
    pub holder_source: UncheckedAccount<'info>,
    /// CHECK: ["holder", mint, destination owner]; uninitialized means the
    /// receiver has not enrolled and earns nothing until it does.
    #[account(mut)]
    pub holder_destination: UncheckedAccount<'info>,
    /// CHECK: the launchpad program id, a literal in the validation list.
    pub launchpad_program: UncheckedAccount<'info>,
    /// CHECK: the curve's Market PDA — read for the pre-graduation price.
    pub market: UncheckedAccount<'info>,
    /// CHECK: the DEX program id, a literal in the validation list.
    pub dex_program: UncheckedAccount<'info>,
    /// CHECK: the DEX pool PDA — empty before graduation.
    pub pool: UncheckedAccount<'info>,
    /// CHECK: the venue's dollar-stable pool.
    pub quote_usd_pool: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct QuoteHoldingsUsd<'info> {
    #[account(seeds = [BAGWORK_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    /// CHECK: the curve's Market PDA.
    pub market: UncheckedAccount<'info>,
    /// CHECK: the DEX pool PDA — empty before graduation.
    pub pool: UncheckedAccount<'info>,
    /// CHECK: the venue's dollar-stable pool, pinned to the config.
    #[account(address = config.quote_usd_pool)]
    pub quote_usd_pool: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleClaim<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [BAGWORK_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    #[account(
        mut,
        seeds = [HOLDER_SEED, config.mint.as_ref(), owner.key().as_ref()],
        bump = holder.bump,
        has_one = owner,
    )]
    pub holder: Box<Account<'info, HolderState>>,
}

#[derive(Accounts)]
pub struct WithdrawWithheldToVault<'info> {
    #[account(seeds = [BAGWORK_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    #[account(mut, address = config.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, address = config.accumulator_vault)]
    pub accumulator_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct RestoreVenueTransfer<'info> {
    /// The launchpad's market PDA, signing through `migrate`.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub authority: Signer<'info>,
    #[account(seeds = [BAGWORK_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    /// Read-only: `withdraw_withheld_tokens_from_accounts` moves withheld fees
    /// between token accounts and never writes the mint — and `migrate` holds
    /// the mint read-only, so asking for it writable here would be an
    /// escalation the runtime refuses.
    #[account(address = config.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint)]
    pub token_account: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/* ── The rules, falsified without a validator ───────────────────────────────
 * solana-test-validator cannot move its clock, so the window and rolling-clock
 * specs (I11, I14, I15, I32–I34 and the §4.4 rows that span windows) are
 * pinned HERE, against the very functions the hook runs, with `now` supplied.
 * Names mirror BagworkSpec.t.sol; the localnet suite (tests/bagwork.ts) covers
 * everything that needs no clock end to end. */
#[cfg(test)]
mod tests {
    use super::*;

    const H: i64 = 60 * 60;
    /// A real clock never reads 0 — 0 is the row's "no window has ever
    /// opened" sentinel — so every `now` below sits on a plausible epoch.
    const T0: i64 = 1_700_000_000;
    const BASE: u64 = 1_000_000_000; // 1,000 tokens at 6 decimals

    fn config() -> BagworkConfig {
        BagworkConfig {
            mint: Pubkey::new_unique(),
            tax_bps: 300,
            curve_vault_authority: Pubkey::new_unique(),
            pool: Pubkey::new_unique(),
            big_red: Pubkey::new_unique(),
            accumulator_authority: Pubkey::new_unique(),
            accumulator_vault: Pubkey::new_unique(),
            quote_usd_pool: Pubkey::new_unique(),
            stable_decimals: 6,
            acc_per_share: 0,
            eligible_supply: BASE,
            total_tax_collected: 0,
            undistributed_tax: 0,
            bump: 255,
        }
    }

    fn holder(c: &BagworkConfig, balance: u64) -> HolderState {
        HolderState {
            mint: c.mint,
            owner: Pubkey::new_unique(),
            acc_paid: 0,
            pending: 0,
            tracked_balance: balance,
            disqualified: false,
            last_outflow_at: 0,
            window_base: 0,
            window_outflow: 0,
            bump: 255,
        }
    }

    /// One movement out of a wallet at T0 + `at`, exactly as the hook applies
    /// it, with the runtime's rollback: an instruction that errors persists
    /// nothing, so a refused outflow leaves the rows as they were.
    fn movement(c: &mut BagworkConfig, h: &mut HolderState, amount: u64, at: i64, walled: bool) -> bool {
        let (c0, h0) = (c.clone(), h.clone());
        match throttle_core(c, h, amount, T0 + at, |_| Ok(walled)) {
            Ok(()) => {
                let dec = amount.min(h.tracked_balance);
                h.tracked_balance -= dec;
                if !h.disqualified {
                    c.eligible_supply = c.eligible_supply.saturating_sub(dec);
                }
                true
            }
            Err(_) => {
                *c = c0;
                *h = h0;
                false
            }
        }
    }

    /// An outflow by a walled wallet (holdings at or above the floor).
    fn out(c: &mut BagworkConfig, h: &mut HolderState, amount: u64, at: i64) -> bool {
        movement(c, h, amount, at, true)
    }

    /// An outflow by a wallet the floor has unwalled.
    fn out_unwalled(c: &mut BagworkConfig, h: &mut HolderState, amount: u64, at: i64) -> bool {
        movement(c, h, amount, at, false)
    }

    fn pct(base: u64, bps: u64) -> u64 {
        base * bps / BPS
    }

    // I8 / I9
    #[test]
    fn hard_wall_exactly_20pct_is_allowed_and_one_more_reverts() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 2_000), 0));
        assert!(!out(&mut c, &mut h, 1, 1), "1 unit past the wall must revert");
        assert_eq!(h.window_outflow, pct(BASE, 2_000), "a refused outflow is not counted");
    }

    #[test]
    fn hard_wall_above_20pct_reverts_and_moves_nothing() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(!out(&mut c, &mut h, pct(BASE, 2_000) + 1, 0));
        assert_eq!(h.tracked_balance, BASE);
        assert!(!h.disqualified, "a reverted outflow disqualifies nobody");
    }

    // I10
    #[test]
    fn hard_wall_is_cumulative_on_the_window_base() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 1_000), 0));
        assert!(out(&mut c, &mut h, pct(BASE, 1_000), 1), "another 10% (cumulative 20%) is allowed");
        assert!(!out(&mut c, &mut h, 1, 2), "1 unit past a cumulative 20% must revert");
    }

    // I11
    #[test]
    fn hard_wall_resets_after_24h_not_before() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 2_000), 0));
        assert!(!out(&mut c, &mut h, 1, WINDOW_SECONDS - 1), "23:59:59 is still inside the window");
        let new_base = h.tracked_balance;
        assert!(out(&mut c, &mut h, pct(new_base, 2_000), WINDOW_SECONDS), "a new window has a fresh 20% of the NEW base");
        assert!(!out(&mut c, &mut h, 1, WINDOW_SECONDS + 1), "and its own wall");
    }

    // I12 / I13
    #[test]
    fn soft_line_exactly_5pct_keeps_reflections_and_one_more_disqualifies_but_goes_through() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 500), 0));
        assert!(!h.disqualified, "exactly 5% must not disqualify");
        let (mut c2, mut h2) = (config(), holder(&config(), BASE));
        assert!(out(&mut c2, &mut h2, pct(BASE, 500) + 1, 0), "5% + 1 is under the wall and goes through");
        assert!(h2.disqualified, "and over the line");
        assert_eq!(c2.eligible_supply, 0, "the whole bag left eligibility at the breach");
    }

    // I14
    #[test]
    fn soft_line_is_cumulative_within_the_window_and_clean_in_the_next() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 300), 0));
        assert!(!h.disqualified, "3% is under the line");
        assert!(out(&mut c, &mut h, pct(BASE, 300), 1));
        assert!(h.disqualified, "3% + 3% in one window is 6%: over the line");

        let (mut c2, mut h2) = (config(), holder(&config(), BASE));
        assert!(out(&mut c2, &mut h2, pct(BASE, 300), 0));
        let b = h2.tracked_balance;
        assert!(out(&mut c2, &mut h2, pct(b, 300), WINDOW_SECONDS));
        assert!(!h2.disqualified, "3% then, a window later, 3% must not disqualify");
    }

    // I15 / I17
    #[test]
    fn disqualification_is_permanent_and_the_wall_still_holds() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 1_000), 0));
        assert!(h.disqualified);
        assert!(out(&mut c, &mut h, pct(BASE, 1_000), 1), "up to the wall is still allowed");
        assert!(!out(&mut c, &mut h, 1, 2), "the wall holds for a disqualified wallet");
        assert!(out(&mut c, &mut h, 1, 30 * 24 * H), "a month later, a new window");
        assert!(h.disqualified, "disqualification lapsed with time");
    }

    // I16
    #[test]
    fn gates_are_distinct_15pct_disqualifies_25pct_reverts() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 1_500), 0), "15% must succeed (under the wall)");
        assert!(h.disqualified, "15% must disqualify (over the line)");
        let (mut c2, mut h2) = (config(), holder(&config(), BASE));
        assert!(!out(&mut c2, &mut h2, pct(BASE, 2_500), 0), "25% must revert (over the wall)");
        assert!(!h2.disqualified, "a reverted outflow must not disqualify");
        assert_eq!(h2.tracked_balance, BASE, "a reverted outflow must move nothing");
    }

    // I19 / I20 / I22 — the floor lifts the wall only
    #[test]
    fn below_the_floor_the_whole_bag_clips_out_and_the_line_still_measures() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out_unwalled(&mut c, &mut h, BASE, 0), "100% of a sub-floor bag must be allowed, in one movement");
        assert_eq!(h.tracked_balance, 0);
        assert!(h.disqualified, "but 100% is over the 5% line");
        h.tracked_balance = BASE; // rebought, same second: inside the window the exit opened
        assert!(out_unwalled(&mut c, &mut h, BASE, 0), "a second sub-floor exit in the same 24 h: still no wall");
        assert!(h.disqualified, "and still disqualified");
    }

    // I32 — the rolling clock, by sale
    #[test]
    fn window_runs_24h_from_the_last_outflow() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        let x = pct(BASE, 1_000);
        assert!(out(&mut c, &mut h, x, 0)); // hour 0: the window opens
        assert!(out(&mut c, &mut h, pct(BASE, 2_000) - x, 12 * H), "hour 12: the rest of the 20% is exactly the cap");
        assert!(!out(&mut c, &mut h, 1, 24 * H), "hour 24 is 24 h after the window opened but 12 h after the last outflow: still walled");
        assert!(!out(&mut c, &mut h, 1, 36 * H - 1), "23:59:59 after the last outflow is still inside the window");
        let new_base = h.tracked_balance;
        assert!(out(&mut c, &mut h, pct(new_base, 2_000), 36 * H), "24 h after the last outflow: a fresh window, a fresh 20% of the NEW base");
        assert!(!out(&mut c, &mut h, 1, 36 * H + 1), "and its own wall");
    }

    // I34 — every outflow re-anchors the clock, not only a cap hit
    #[test]
    fn any_outflow_reanchors_the_clock_not_only_a_cap_hit() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, 500), 0)); // hour 0: 5%, the window opens
        assert!(out(&mut c, &mut h, pct(BASE, 100), 23 * H), "hour 23: 1% is nowhere near the cap");
        let bal = h.tracked_balance;
        assert!(!out(&mut c, &mut h, pct(bal, 2_000), 24 * H), "hour 24 is one hour after the last outflow: the same window, and 20% of the new base does not fit");
        let remaining = pct(BASE, 2_000) - pct(BASE, 500) - pct(BASE, 100);
        assert!(out(&mut c, &mut h, remaining, 24 * H), "what fits is the rest of the OLD base's 20%");
        assert!(!out(&mut c, &mut h, 1, 24 * H), "and then nothing");
        let bal2 = h.tracked_balance;
        assert!(out(&mut c, &mut h, pct(bal2, 2_000), 48 * H), "24 h after the last outflow: a fresh window");
    }

    // §4.4 row: 50, 23 h later 10, 1 h later 200 → third reverts; second disqualifies
    #[test]
    fn worked_example_50_then_10_at_hour_23_then_200_at_hour_24() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        let unit = BASE / 1_000; // "base = 1,000 tokens"
        assert!(out(&mut c, &mut h, 50 * unit, 0));
        assert!(!h.disqualified, "exactly 5% keeps eligibility");
        assert!(out(&mut c, &mut h, 10 * unit, 23 * H));
        assert!(h.disqualified, "60 > 50: disqualified on the second");
        assert!(!out(&mut c, &mut h, 200 * unit, 24 * H), "an outflow of any size re-anchors the clock: 200 does not fit");
        assert!(out(&mut c, &mut h, 140 * unit, 24 * H), "140 still fits");
        // The row keeps "base = 1,000" for illustration; the fresh window's 20%
        // is of the bag as it stands (A1), which two sales have reduced.
        let fresh = pct(h.tracked_balance, 2_000);
        assert!(out(&mut c, &mut h, fresh, 48 * H), "a fresh 20% comes 24 h after the last outflow");
        assert!(!out(&mut c, &mut h, 1, 48 * H + 1), "and it is a wall again");
    }

    // §3 — the index: prospective disqualification, exact to the unit
    #[test]
    fn checkpoint_folds_exactly_and_a_disqualified_wallet_earns_nothing_new() {
        let mut c = config();
        c.eligible_supply = 2 * BASE;
        let mut a = holder(&c, BASE);
        let mut b = holder(&c, BASE);
        take_income(&mut c, 3_000_000).unwrap(); // a tax of 3 tokens over 2,000
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        // The index floors at 2^-64 of a unit: a checkpoint is exact to one unit.
        assert!((1_499_999..=1_500_000).contains(&a.pending), "{}", a.pending);
        assert!((1_499_999..=1_500_000).contains(&b.pending), "{}", b.pending);
        // a breaches the line; its bag leaves the index; b takes the next tax whole.
        assert!(out(&mut c, &mut a, pct(BASE, 1_000), 0));
        assert!(a.disqualified);
        assert_eq!(c.eligible_supply, BASE);
        let a_frozen = a.pending;
        take_income(&mut c, 1_000_000).unwrap();
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, a_frozen, "nothing accrues after the breach; what was folded stays claimable");
        assert!((2_499_998..=2_500_000).contains(&b.pending), "the remaining holder took the whole tax: {}", b.pending);
        assert_eq!(c.total_tax_collected, 4_000_000, "the intake is monotone and exact");
    }

    #[test]
    fn income_with_nobody_eligible_waits_for_the_next_holder() {
        let mut c = config();
        c.eligible_supply = 0;
        take_income(&mut c, 500).unwrap();
        assert_eq!(c.undistributed_tax, 500, "a tax with no eligible recipient waits");
        assert_eq!(c.acc_per_share, 0);
        let mut b = holder(&c, BASE);
        c.eligible_supply = BASE;
        take_income(&mut c, 500).unwrap();
        checkpoint(&c, &mut b);
        assert!((999..=1_000).contains(&b.pending), "the waiting tax reached the next eligible holder: {}", b.pending);
        assert_eq!(c.undistributed_tax, 0);
    }
}
