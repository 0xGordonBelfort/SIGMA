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
    /// ⚠️ TAKES NO FLOOR INPUT, DELIBERATELY. It used to take `stable_decimals`
    /// and a `quote_usd_pool` account, both of them the creator's to choose and
    /// neither of them checked against anything — see `valuation_usd_e6` for
    /// what that bought an attacker. The floor now reads this launch's OWN pool
    /// and PDAs derived from this launch's OWN mint, so there is nothing left
    /// here for a creator to supply.
    pub fn initialize(ctx: Context<Initialize>, tax_bps: u16) -> Result<()> {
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
        // No outflow has reached the wall yet, so the floor has not been asked.
        c.floor_status = FloorStatus::Unconsulted as u8;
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
            // 12: the launchpad's QuoteConfig — WHICH ASSET the curve's
            // reserves are counted in. Seeds-derived from the mint at index 1,
            // so the creator cannot name a different launch's quote asset.
            // Empty before `init_quote_config`, and empty MEANS SOL.
            ExtraAccountMeta::new_external_pda_with_seeds(
                8,
                &[Seed::Literal { bytes: LAUNCHPAD_QUOTE_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                false,
            )?,
            // 13: the DEX's PoolQuote — the same fact for the graduated venue.
            ExtraAccountMeta::new_external_pda_with_seeds(
                10,
                &[Seed::Literal { bytes: DEX_POOL_QUOTE_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                false,
            )?,
            // 14: the venue's dollar-stable set — THIS program's single global
            // PDA, written only by the launchpad authority. Literal seeds, so
            // it resolves identically for every launch and no account on the
            // floor's path is ever named by whoever builds the transfer.
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: USD_STABLES_SEED.to_vec() }],
                false,
                false,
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

    /// Create the venue's dollar-stable set — ["usd_stables"], once for the
    /// deployment. Only the launchpad's `Config.authority` may do it, and the
    /// set starts EMPTY: until a stable is registered, no launch can be valued
    /// and therefore no launch's wall can be lifted (the safe direction).
    pub fn init_usd_stables(ctx: Context<InitUsdStables>) -> Result<()> {
        require_launchpad_authority(
            &ctx.accounts.launchpad_config.to_account_info(),
            &ctx.accounts.authority.key(),
        )?;
        let s = &mut ctx.accounts.usd_stables;
        s.governed_by = ctx.accounts.launchpad_config.key();
        s.mints = [Pubkey::default(); MAX_USD_STABLES];
        s.decimals = [0u8; MAX_USD_STABLES];
        s.count = 0;
        s.bump = ctx.bumps.usd_stables;
        Ok(())
    }

    /// Name a dollar stable, or withdraw one. Launchpad authority only.
    ///
    /// ⚠️ THE DECIMALS COME FROM THE MINT ACCOUNT, NOT FROM AN ARGUMENT. There
    /// is no `decimals: u8` parameter here and there never will be: the handler
    /// reads `stable_mint.decimals` off a real `Mint` account, which is the one
    /// place that number cannot be a lie. The floor then re-checks the stored
    /// value against the launch's own quote descriptor before it uses it, so a
    /// stale registration shows up as `StableDecimalsMismatch` rather than as a
    /// power-of-ten error in somebody's valuation.
    ///
    /// Removal exists because an issuer can depeg, and a wall priced off a
    /// broken peg is a wall priced off nothing. Removing swaps in the last
    /// entry — order carries no meaning, `decimals_of` is a scan.
    pub fn set_usd_stable(ctx: Context<SetUsdStable>, remove: bool) -> Result<()> {
        require_launchpad_authority(
            &ctx.accounts.launchpad_config.to_account_info(),
            &ctx.accounts.authority.key(),
        )?;
        let mint = ctx.accounts.stable_mint.key();
        require_keys_neq!(mint, NATIVE_QUOTE, BagworkError::StableCannotBeNative);
        let decimals = ctx.accounts.stable_mint.decimals;
        require!(
            decimals <= MAX_STABLE_DECIMALS,
            BagworkError::StableDecimalsUnsupported
        );
        let s = &mut ctx.accounts.usd_stables;
        let live = (s.count as usize).min(MAX_USD_STABLES);
        let at = (0..live).find(|&i| s.mints[i] == mint);
        if remove {
            let i = at.ok_or(BagworkError::StableNotRegistered)?;
            let last = live - 1;
            s.mints[i] = s.mints[last];
            s.decimals[i] = s.decimals[last];
            s.mints[last] = Pubkey::default();
            s.decimals[last] = 0;
            s.count = last as u8;
        } else if let Some(i) = at {
            // Re-registering re-reads the mint: the one way a stored decimals
            // value is corrected if it was ever written against a different
            // mint account.
            s.decimals[i] = decimals;
        } else {
            require!(live < MAX_USD_STABLES, BagworkError::StableSetFull);
            s.mints[live] = mint;
            s.decimals[live] = decimals;
            s.count = (live + 1) as u8;
        }
        emit!(UsdStableSetChanged { stable_mint: mint, decimals, removed: remove, count: s.count });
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
            let market = &ctx.accounts.market;
            let pool = &ctx.accounts.pool;
            let quote_config = &ctx.accounts.quote_config;
            let pool_quote = &ctx.accounts.pool_quote;
            let usd_stables = &ctx.accounts.usd_stables;
            let prev = c.floor_status;
            throttle_core(c, h, amount, now, |balance_before| {
                let (usd, status) = valuation_usd_e6(
                    balance_before,
                    &mint_key,
                    market,
                    pool,
                    quote_config,
                    pool_quote,
                    usd_stables,
                )?;
                // ⚠️ NO SILENT DISABLE. A floor that cannot be computed is
                // LOUD in three places and lifts nothing: it is logged here,
                // stamped on the config by `throttle_core`, and the wall stays
                // on because `walled` is true for every non-`Priced` status.
                if status != FloorStatus::Priced && status as u8 != prev {
                    emit!(BagworkFloorStatusChanged {
                        mint: mint_key,
                        owner: src_owner,
                        status: status as u8,
                        previous: prev,
                    });
                }
                Ok((status != FloorStatus::Priced || usd >= FLOOR_USD_E6, status))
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

    /// The contract's OWN valuation of `balance` in micro-dollars, read off
    /// THIS LAUNCH'S OWN POOL (§4.6) — the same function the hook judges the
    /// floor by, over the same seeds-bound accounts.
    ///
    /// Returns a `FloorQuote` — the valuation AND the status. The old signature
    /// returned a bare `u64` and collapsed the two, which is the shape of the
    /// defect this round removed: a caller could not tell a $0 bag from a floor
    /// that had quietly stopped working.
    pub fn quote_holdings_usd(ctx: Context<QuoteHoldingsUsd>, balance: u64) -> Result<FloorQuote> {
        let (usd, status) = valuation_usd_e6(
            balance,
            &ctx.accounts.config.mint,
            &ctx.accounts.market,
            &ctx.accounts.pool,
            &ctx.accounts.quote_config,
            &ctx.accounts.pool_quote,
            &ctx.accounts.usd_stables,
        )?;
        Ok(FloorQuote { usd_e6: u64::try_from(usd).unwrap_or(u64::MAX), status })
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
///
/// It returns `(walled, status)`, and the status is STAMPED ON THE CONFIG
/// whenever the floor is consulted. That is the "explicit readable state" half
/// of §4.6's no-silent-disable rule: there is no path through this function on
/// which the floor is asked and the answer is not recorded.
fn throttle_core(
    c: &mut BagworkConfig,
    h: &mut HolderState,
    amount: u64,
    now: i64,
    wall_applies: impl FnOnce(u64) -> Result<(bool, FloorStatus)>,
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
        // Unpriceable is walled. A floor that cannot be computed never lifts
        // the wall — it can only leave it standing — so no failure of the
        // valuation is ever an escape from the protection, and the reason is
        // recorded on the config either way.
        let (walled, status) = wall_applies(balance_before)?;
        c.floor_status = status as u8;
        if walled {
            // The refusal NAMES THE REASON. `HardWall` means the bag really is
            // worth $1,000 or more; any other variant means the floor could not
            // be computed and says which input was missing. A caller never has
            // to guess whether the wall bound or the oracle broke.
            return Err(floor_refusal(status));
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

/// Which error a non-liftable floor refuses with. `HardWall` only when the bag
/// genuinely is worth $1,000 or more; every other variant says the valuation
/// failed and names the input that was missing.
fn floor_refusal(status: FloorStatus) -> Error {
    match status {
        FloorStatus::NoVenueReserves => BagworkError::FloorNoVenueReserves.into(),
        FloorStatus::NoStableSet => BagworkError::FloorNoStableSet.into(),
        FloorStatus::QuoteNotStable => BagworkError::FloorQuoteNotStable.into(),
        FloorStatus::StableDecimalsMismatch => BagworkError::FloorDecimalsMismatch.into(),
        // Priced (over the floor), EmptyBag and Unconsulted cannot reach here
        // walled for any reason but the wall itself.
        _ => BagworkError::HardWall.into(),
    }
}

/// THE FLOOR (§4.6) — what `balance` is worth in micro-dollars, read off THIS
/// LAUNCH'S OWN POOL, with the status that says whether the reading is usable.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  WHAT THIS USED TO READ, AND WHY IT WAS A DESIGN FLAW                    ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
/// Until this round the dollar leg rested on TWO CREATOR-SUPPLIED, UNVALIDATED
/// INPUTS, and either one switched §4.6's hard wall off for the life of the
/// launch with no error, no log and no visible state:
///
///   • `stable_decimals: u8` — a raw integer passed to
///     `create_launch_bagwork` and stored verbatim. Nothing compared it to any
///     mint. Passing 18 where the stable has 6 divided every valuation by
///     10^12, so a $40,000 bag priced at $0.00000004, sat below the floor, and
///     was NEVER WALLED. Passing 0 did the reverse.
///   • `quote_usd_pool` — an account the creator named, checked only for
///     "owned by the DEX and not empty". A creator could `init_pool` a
///     worthless mint of their own, seed it at any ratio they liked, and hand
///     that in as the venue's dollar basis. The wall then lifted or bound at
///     whatever price they had chosen.
///
/// A creator could therefore opt their own launch out of the one protection the
/// feature exists to provide, and nothing on chain said so.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  WHAT IT READS NOW — AND WHY THE CREATOR CANNOT REACH ANY OF IT          ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
///   1. THE PRICE, from the launch's OWN pool reserves. The AMM pool
///      ["pool", mint] once graduated, the curve's Market ["market", mint]
///      before. Both are PDAs OF THIS MINT under the venue's own program ids,
///      resolved by Token-2022 from the validation list this program wrote at
///      `initialize`, and both are re-checked below against `mint`. The pool
///      whose trades the wall governs is the pool whose reserves value them.
///   2. THE DENOMINATION, from the launch's own quote descriptor — the
///      launchpad's `QuoteConfig` ["quote", mint] pre-graduation, the DEX's
///      `PoolQuote` ["pool_quote", mint] after. Both PDAs of this mint. Absent
///      means SOL, the venue's own convention. On a quote market `virtual_sol`
///      and `sol_reserves` already COUNT QUOTE BASE UNITS (QuoteConfig's own
///      docblock), so the reserve ratio is a price in the quote asset directly.
///   3. THE DECIMALS, from the QUOTE MINT ACCOUNT — read off a real `Mint` by
///      the venue, never passed as an integer. Two independent readings have to
///      agree: `init_quote_config` / `init_pool_quote` stored
///      `quote_mint.decimals` for this launch, and `set_usd_stable` stored
///      `stable_mint.decimals` for the asset. They are compared below, and a
///      disagreement REFUSES rather than picks one.
///   4. THE DOLLAR, from ["usd_stables"] — this program's single global PDA,
///      written only by the launchpad `Config.authority`. The one fact reserves
///      cannot supply (see `UsdStableSet`), and the only one taken from outside
///      them.
///
/// No creator-supplied pubkey and no creator-supplied integer survives on this
/// path. What a creator CAN still do is move their own pool's spot price with
/// their own money — which §4.6 decided and I31 pins ("A live spot price is a
/// price that can be moved inside a transaction"). That residual costs real
/// capital; a lied-about `u8` cost nothing.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  NO SILENT DISABLE                                                       ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
/// Every way the floor can fail returns a NAMED `FloorStatus`, never a bare
/// "unpriced" bool, and a non-`Priced` status cannot lift the wall — it leaves
/// it standing, `throttle_core` stamps the reason on the config, and the
/// refusal carries the reason as its own error (`floor_refusal`). A client
/// reads the live status for free from `quote_holdings_usd`. There is no
/// outcome in which the wall stops existing quietly.
fn valuation_usd_e6(
    balance: u64,
    mint: &Pubkey,
    market: &AccountInfo,
    pool: &AccountInfo,
    quote_config: &AccountInfo,
    pool_quote: &AccountInfo,
    usd_stables: &AccountInfo,
) -> Result<(u128, FloorStatus)> {
    // ⚠️ THIS FUNCTION READS ACCOUNTS AND DECIDES NOTHING. Every status and
    // every multiplication belongs to `floor_usd_e6` below, which takes plain
    // numbers — so there is exactly one place the floor is decided and the
    // in-crate tests reach all of it. An empty bag short-circuits the reads
    // (compute, in a hook) and still gets its status from the same place.
    if balance == 0 {
        return floor_usd_e6(0, None, &NATIVE_QUOTE, 0, None);
    }

    // 1 + 2. The launch's own pool, and the descriptor that names the asset its
    //        quote side is counted in. Graduated → the AMM and its PoolQuote;
    //        otherwise the curve and its QuoteConfig. Each account is bound to
    //        THIS launch by its own self-describing field: the validation list
    //        already derives all four from the mint, and this is the free
    //        second check that says so in the program rather than in a comment.
    let graduated = match read_prefix::<PoolPrefix>(pool, &DEX_PROGRAM_ID)? {
        Some(p) => {
            require_keys_eq!(p.token_mint, *mint, BagworkError::WrongVenueAccount);
            if p.graduated && p.sol_reserves > 0 && p.token_reserves > 0 {
                Some((p.sol_reserves as u128, p.token_reserves as u128))
            } else {
                None
            }
        }
        None => None,
    };
    let (reserves, quote_mint, quote_decimals) = match graduated {
        Some(r) => {
            let (qm, qd) = match read_prefix::<PoolQuotePrefix>(pool_quote, &DEX_PROGRAM_ID)? {
                Some(q) => {
                    require_keys_eq!(q.token_mint, *mint, BagworkError::WrongVenueAccount);
                    (q.quote_mint, q.quote_decimals)
                }
                None => (NATIVE_QUOTE, SOL_DECIMALS),
            };
            (Some(r), qm, qd)
        }
        None => match read_prefix::<MarketPrefix>(market, &LAUNCHPAD_PROGRAM_ID)? {
            Some(m) => {
                require_keys_eq!(m.mint, *mint, BagworkError::WrongVenueAccount);
                let (qm, qd) = match read_prefix::<QuoteConfigPrefix>(quote_config, &LAUNCHPAD_PROGRAM_ID)? {
                    Some(q) => {
                        require_keys_eq!(q.mint, *mint, BagworkError::WrongVenueAccount);
                        (q.quote_mint, q.quote_decimals)
                    }
                    None => (NATIVE_QUOTE, SOL_DECIMALS),
                };
                (Some((m.virtual_sol as u128, m.virtual_token as u128)), qm, qd)
            }
            // Nothing on either venue: unseeded, not worthless.
            None => (None, NATIVE_QUOTE, SOL_DECIMALS),
        },
    };

    // 3 + 4. The venue's dollar-stable set, and then the decision.
    let set = read_account::<UsdStableSet>(usd_stables, &crate::ID)?;
    floor_usd_e6(balance, reserves, &quote_mint, quote_decimals, set.as_ref())
}

/// The floor's DECISION AND ARITHMETIC, with the accounts already read — so
/// every branch, the boundary included, is falsifiable in-crate without a
/// validator. `reserves` is `(quote, token)` off the launch's own pool, `None`
/// when neither venue had anything to read; `quote_mint` / `quote_decimals` are
/// the launch's own descriptor (`NATIVE_QUOTE` / 9 when it has none, i.e. SOL);
/// `stables` is the venue's set, `None` when it does not exist.
fn floor_usd_e6(
    balance: u64,
    reserves: Option<(u128, u128)>,
    quote_mint: &Pubkey,
    quote_decimals: u8,
    stables: Option<&UsdStableSet>,
) -> Result<(u128, FloorStatus)> {
    if balance == 0 {
        return Ok((0, FloorStatus::EmptyBag));
    }
    // Unseeded, not worthless: a venue with nothing to read is a venue where
    // nothing has been traded, and the wall is the default.
    let (quote_reserves, token_reserves) = match reserves {
        Some((q, t)) if q > 0 && t > 0 => (q, t),
        _ => return Ok((0, FloorStatus::NoVenueReserves)),
    };
    // Is the quote asset a dollar, and do the TWO INDEPENDENT READINGS of its
    // decimals agree? Native SOL is never in the set (`decimals_of` refuses it
    // outright), so a SOL-quoted launch answers `QuoteNotStable` and stays
    // walled rather than being valued in a unit nobody named.
    let set = match stables {
        Some(s) => s,
        None => return Ok((0, FloorStatus::NoStableSet)),
    };
    let registered = match set.decimals_of(quote_mint) {
        Some(d) => d,
        None => return Ok((0, FloorStatus::QuoteNotStable)),
    };
    // ⚠️ THE CROSS-CHECK THAT REPLACES THE CREATOR'S `stable_decimals`. Two
    // programs each read this asset's decimals off its real mint account — the
    // launchpad/DEX at registration of THIS LAUNCH'S quote, the authority at
    // registration of the STABLE — and the floor refuses to value anything
    // unless those readings agree. There is no third reading and no argument.
    if registered != quote_decimals || registered > MAX_STABLE_DECIMALS {
        return Ok((0, FloorStatus::StableDecimalsMismatch));
    }

    // `quote_reserves / token_reserves` is the token's price in quote base
    // units; the bag's worth in those units rescales to the repo's six-decimal
    // USD basis. For a 6-decimal stable — every stable in
    // src/lib/launchpad/quoteAssets.ts — the rescale is the identity, and the
    // division by `token_reserves` is the only rounding on the whole path.
    let quote_amount = (balance as u128)
        .checked_mul(quote_reserves)
        .ok_or(BagworkError::MathOverflow)?
        / token_reserves;
    let usd = rescale_to_usd_e6(quote_amount, registered).ok_or(BagworkError::MathOverflow)?;
    Ok((usd, FloorStatus::Priced))
}

/// `amount` base units of an asset with `decimals` decimals, in micro-dollars.
/// `decimals` is bounded by `MAX_STABLE_DECIMALS` at registration AND re-checked
/// by the caller, so neither `pow` can take an attacker-chosen exponent.
fn rescale_to_usd_e6(amount: u128, decimals: u8) -> Option<u128> {
    if decimals > MAX_STABLE_DECIMALS {
        return None;
    }
    if decimals >= USD_DECIMALS {
        Some(amount / 10u128.pow((decimals - USD_DECIMALS) as u32))
    } else {
        amount.checked_mul(10u128.pow((USD_DECIMALS - decimals) as u32))
    }
}

/// The launchpad's own `Config.authority`, and nobody else, writes the stable
/// set. Read from the venue's deployed `Config` by seeds — this program adds no
/// field to it, never writes it, and keeps no authority of its own to drift.
fn require_launchpad_authority(launchpad_config: &AccountInfo, signer: &Pubkey) -> Result<()> {
    let cfg = read_prefix::<LaunchpadConfigPrefix>(launchpad_config, &LAUNCHPAD_PROGRAM_ID)?
        .ok_or(BagworkError::NotLaunchpadAuthority)?;
    require_keys_eq!(cfg.authority, *signer, BagworkError::NotLaunchpadAuthority);
    Ok(())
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

/// Read one of THIS program's own accounts, discriminator checked. Unlike
/// `read_prefix` — which decodes a foreign program's leading fields by order —
/// this verifies the account really is the type asked for, which is what makes
/// "the stable set does not exist" distinguishable from "something else lives
/// at that address".
fn read_account<T: AccountDeserialize>(ai: &AccountInfo, program: &Pubkey) -> Result<Option<T>> {
    if ai.data_is_empty() || ai.owner != program {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    Ok(Some(T::try_deserialize(&mut slice)?))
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

/* ── Events ───────────────────────────────────────────────────────────────── */

/// Emitted when an outflow consults the floor and the floor cannot value the
/// bag — the LOUD half of §4.6's no-silent-disable rule. `status` is a
/// `FloorStatus`; `previous` is what the config said before. The wall is ON
/// whenever this fires: the floor failing never lifts it.
#[event]
pub struct BagworkFloorStatusChanged {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub status: u8,
    pub previous: u8,
}

/// Emitted when the launchpad authority names or withdraws a dollar stable.
/// `decimals` is what the handler read off the mint account, not a parameter.
#[event]
pub struct UsdStableSetChanged {
    pub stable_mint: Pubkey,
    pub decimals: u8,
    pub removed: bool,
    pub count: u8,
}

/* ── Accounts ─────────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitUsdStables<'info> {
    /// The launchpad's `Config.authority`, checked in the handler against the
    /// venue's own config rather than against anything stored here.
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: the launchpad's ["config"] — read-only, for its `authority`.
    #[account(
        seeds = [LAUNCHPAD_CONFIG_SEED],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub launchpad_config: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + UsdStableSet::INIT_SPACE,
        seeds = [USD_STABLES_SEED],
        bump
    )]
    pub usd_stables: Box<Account<'info, UsdStableSet>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetUsdStable<'info> {
    pub authority: Signer<'info>,
    /// CHECK: the launchpad's ["config"] — read-only, for its `authority`.
    #[account(
        seeds = [LAUNCHPAD_CONFIG_SEED],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub launchpad_config: UncheckedAccount<'info>,
    #[account(mut, seeds = [USD_STABLES_SEED], bump = usd_stables.bump)]
    pub usd_stables: Box<Account<'info, UsdStableSet>>,
    /// THE MINT ITSELF. `decimals` is read off this account — the whole point
    /// of the round: there is no `decimals` argument to get wrong or to lie
    /// about. An `InterfaceAccount<Mint>` cannot be anything but a real mint.
    pub stable_mint: Box<InterfaceAccount<'info, Mint>>,
}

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
    /// CHECK: the launchpad's QuoteConfig ["quote", mint] — names the asset the
    /// curve's quote side is counted in. EMPTY MEANS SOL. Seeds-derived by the
    /// validation list from the mint, and re-bound to it in `valuation_usd_e6`.
    pub quote_config: UncheckedAccount<'info>,
    /// CHECK: the DEX's PoolQuote ["pool_quote", mint] — the same for the
    /// graduated venue. EMPTY MEANS SOL.
    pub pool_quote: UncheckedAccount<'info>,
    /// CHECK: ["usd_stables"] — the venue's dollar-stable set, written only by
    /// the launchpad authority. The floor's only input that is not this
    /// launch's own reserves, and the only one a creator has no hand in.
    pub usd_stables: UncheckedAccount<'info>,
}

/// The read-only view of the floor. EVERY account is seeds-bound here, not
/// merely documented: this is the instruction clients and indexers quote the
/// floor with, so it must be impossible to hand it a flattering pool. The hook
/// gets the same addresses from its own validation list (which Token-2022
/// checks against what the transaction supplied) plus the self-identity checks
/// in `valuation_usd_e6`; here there is compute to spare for the seeds too.
#[derive(Accounts)]
pub struct QuoteHoldingsUsd<'info> {
    #[account(seeds = [BAGWORK_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    /// CHECK: the curve's Market PDA ["market", mint] on the launchpad.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, config.mint.as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: UncheckedAccount<'info>,
    /// CHECK: the DEX pool PDA ["pool", mint] — empty before graduation.
    #[account(
        seeds = [DEX_POOL_SEED, config.mint.as_ref()],
        bump,
        seeds::program = DEX_PROGRAM_ID,
    )]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: the launchpad's QuoteConfig ["quote", mint] — empty means SOL.
    #[account(
        seeds = [LAUNCHPAD_QUOTE_SEED, config.mint.as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub quote_config: UncheckedAccount<'info>,
    /// CHECK: the DEX's PoolQuote ["pool_quote", mint] — empty means SOL.
    #[account(
        seeds = [DEX_POOL_QUOTE_SEED, config.mint.as_ref()],
        bump,
        seeds::program = DEX_PROGRAM_ID,
    )]
    pub pool_quote: UncheckedAccount<'info>,
    /// CHECK: ["usd_stables"] — the venue's dollar-stable set.
    #[account(seeds = [USD_STABLES_SEED], bump)]
    pub usd_stables: UncheckedAccount<'info>,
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
            floor_status: FloorStatus::Unconsulted as u8,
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
        match throttle_core(c, h, amount, T0 + at, |_| Ok((walled, FloorStatus::Priced))) {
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

    /* ═══════════════════════════════════════════════════════════════════════
       §4.6 — THE FLOOR, AND THE ATTACK IT USED TO ALLOW
       ═══════════════════════════════════════════════════════════════════════
       The fixture below is a launch quoted in a 6-decimal dollar stable the
       venue has registered, whose own pool holds 2,000,000 stable units
       against 1,000 tokens — $2,000 a token at 6 decimals on both sides. A
       bag of `n` micro-tokens is therefore worth $2n/1,000,000.               */

    /// A 6-decimal stable the venue has named, and nothing else.
    fn stable_set(mint: Pubkey, decimals: u8) -> UsdStableSet {
        let mut s = UsdStableSet {
            governed_by: Pubkey::new_unique(),
            mints: [Pubkey::default(); MAX_USD_STABLES],
            decimals: [0u8; MAX_USD_STABLES],
            count: 1,
            bump: 255,
        };
        s.mints[0] = mint;
        s.decimals[0] = decimals;
        s
    }

    /// Reserves that price one whole token (1e6 micro-tokens) at $2.00, in a
    /// 6-decimal stable: 2,000,000 stable units against 1,000,000 micro-tokens.
    const QUOTE_RESERVES: u128 = 2_000_000;
    const TOKEN_RESERVES: u128 = 1_000_000;

    /// The bag, in micro-tokens, that the fixture prices at exactly `usd`.
    fn bag_worth(usd: u64) -> u64 {
        (usd as u64) * 1_000_000 / 2
    }

    fn priced(balance: u64, stable: Pubkey, set: &UsdStableSet, descriptor_decimals: u8) -> (u128, FloorStatus) {
        floor_usd_e6(
            balance,
            Some((QUOTE_RESERVES, TOKEN_RESERVES)),
            &stable,
            descriptor_decimals,
            Some(set),
        )
        .unwrap()
    }

    /// What the hook actually does with the floor's answer.
    fn wall_applies(usd: u128, status: FloorStatus) -> bool {
        status != FloorStatus::Priced || usd >= FLOOR_USD_E6
    }

    // §4.6 — "$1,000 or more is inclusive: a bag worth exactly $1,000.00 is walled."
    #[test]
    fn the_floor_is_inclusive_at_exactly_one_thousand_dollars() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6);

        let (usd, st) = priced(bag_worth(999), stable, &set, 6);
        assert_eq!(st, FloorStatus::Priced);
        assert_eq!(usd, 999_000_000, "$999 in micro-dollars");
        assert!(!wall_applies(usd, st), "$999 is below the floor: no wall");

        let (usd, st) = priced(bag_worth(1_000), stable, &set, 6);
        assert_eq!(usd, FLOOR_USD_E6, "$1,000.00 exactly");
        assert!(wall_applies(usd, st), "exactly $1,000 is WALLED — the floor is inclusive");

        let (usd, st) = priced(bag_worth(1_001), stable, &set, 6);
        assert_eq!(usd, 1_001_000_000);
        assert!(wall_applies(usd, st), "$1,001 is walled");

        // One micro-dollar either side of the line, so the comparison is pinned
        // at the unit and not merely at the dollar.
        let one_micro_under = bag_worth(1_000) - 1; // 2 µ$ a micro-token: 1 step = 2 µ$
        let (usd, st) = priced(one_micro_under, stable, &set, 6);
        assert_eq!(usd, FLOOR_USD_E6 - 2);
        assert!(!wall_applies(usd, st), "$999.999998 is below the floor");
        let (usd, st) = priced(bag_worth(1_000) + 1, stable, &set, 6);
        assert_eq!(usd, FLOOR_USD_E6 + 2);
        assert!(wall_applies(usd, st), "$1,000.000002 is above it");
    }

    /* ── THE ATTACK, BEFORE AND AFTER ─────────────────────────────────────── */

    /// The valuation EXACTLY AS IT WAS, so the attack is demonstrated against
    /// the real former arithmetic rather than asserted about it. `stable_decimals`
    /// was a `u8` the creator passed to `create_launch_bagwork`; `usd_pool` was
    /// an account the creator named, checked only for "owned by the DEX and not
    /// empty". Deleted from the program; kept here as the thing being falsified.
    fn former_valuation_usd_e6(
        creator_supplied_stable_decimals: u8,
        balance: u64,
        reserves: (u128, u128),
        creator_named_usd_pool: (u128, u128), // (sol_reserves, token_reserves)
    ) -> u128 {
        let (q, t) = reserves;
        let lamports = (balance as u128) * q / t;
        let (pool_sol, pool_stable) = creator_named_usd_pool;
        let d = creator_supplied_stable_decimals;
        let stable_e6 = if d >= 6 {
            pool_stable / 10u128.pow((d - 6) as u32)
        } else {
            pool_stable * 10u128.pow((6 - d) as u32)
        };
        lamports * stable_e6 / pool_sol
    }

    /// ATTACK 1 — the creator lies about the stable's decimals.
    /// A $40,000 bag, a stable that really has 6 decimals, and a creator who
    /// passes 18. The old path divided the valuation by 10^12 and the wall was
    /// gone for the life of the launch, silently.
    #[test]
    fn attack_lying_about_stable_decimals_can_no_longer_disable_the_wall() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6); // the TRUTH, read off the mint account
        let whale = bag_worth(40_000);

        // ── BEFORE: the lie worked. ──
        let honest = former_valuation_usd_e6(6, whale, (QUOTE_RESERVES, TOKEN_RESERVES), (1, 1_000_000));
        let lied = former_valuation_usd_e6(18, whale, (QUOTE_RESERVES, TOKEN_RESERVES), (1, 1_000_000));
        assert!(honest >= FLOOR_USD_E6, "a $40,000 bag is over the floor when told the truth");
        assert!(
            lied < FLOOR_USD_E6,
            "the former path priced the same bag at {} µ$ on a lied-about 18 — under the floor, wall off",
            lied
        );

        // ── AFTER: there is no decimals argument. The only way to get 18 onto
        //    this path is for the LAUNCH'S OWN descriptor to claim 18 while the
        //    venue's registration says 6 — and the two must agree.
        let (usd, st) = priced(whale, stable, &set, 18);
        assert_eq!(st, FloorStatus::StableDecimalsMismatch, "a disagreement is refused, not resolved");
        assert_eq!(usd, 0, "and no number is handed out from a refused reading");
        assert!(wall_applies(usd, st), "THE WALL STANDS: the lie cannot lift it");

        // 0 in the other direction is refused the same way — the old path used
        // it to multiply every bag by 1e6 and wall everyone.
        let (usd, st) = priced(whale, stable, &set, 0);
        assert_eq!(st, FloorStatus::StableDecimalsMismatch);
        assert!(wall_applies(usd, st));

        // Told the truth, the new path agrees with the honest old one and the
        // wall binds on its merits.
        let (usd, st) = priced(whale, stable, &set, 6);
        assert_eq!(st, FloorStatus::Priced);
        assert_eq!(usd, 40_000_000_000);
        assert!(wall_applies(usd, st));
    }

    /// ATTACK 2 — the creator names a hostile pool as the venue's dollar basis.
    /// They `init_pool` a worthless mint of their own, seed it at any ratio
    /// they like, and hand it in as `quote_usd_pool`. The old path believed it.
    #[test]
    fn attack_naming_a_hostile_usd_pool_can_no_longer_disable_the_wall() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6);
        let whale = bag_worth(40_000);

        // ── BEFORE: a pool seeded 1e12 : 1 priced the whale at nothing. ──
        let real = former_valuation_usd_e6(6, whale, (QUOTE_RESERVES, TOKEN_RESERVES), (1, 1_000_000));
        let hostile = former_valuation_usd_e6(6, whale, (QUOTE_RESERVES, TOKEN_RESERVES), (1_000_000_000_000, 1));
        assert!(real >= FLOOR_USD_E6);
        assert!(
            hostile < FLOOR_USD_E6,
            "the former path priced the whale at {} µ$ off a pool the creator seeded — wall off",
            hostile
        );

        // ── AFTER: there is no second pool on the path AT ALL. The only
        //    reserves the floor reads are this launch's own, and the only
        //    naming fact is the authority's set. A creator's own mint — the
        //    "stable" side of their hostile pool — is simply not in it.
        let creators_own_mint = Pubkey::new_unique();
        let (usd, st) = priced(whale, creators_own_mint, &set, 6);
        assert_eq!(st, FloorStatus::QuoteNotStable, "an unregistered asset is not a dollar");
        assert_eq!(usd, 0);
        assert!(wall_applies(usd, st), "THE WALL STANDS");

        // Nor can they get there by registering it themselves: `decimals_of`
        // is a lookup in an account only the launchpad authority can write
        // (`require_launchpad_authority`), and the creator is not it.
        assert_eq!(set.decimals_of(&creators_own_mint), None);
    }

    /// ATTACK 3 — quote the launch in native SOL and hope the floor guesses a
    /// dollar rate. SOL is never a registered stable, so the answer is a named
    /// refusal and the wall stands.
    #[test]
    fn native_sol_is_never_a_dollar_and_the_wall_stays_on() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6);
        let (usd, st) = priced(bag_worth(40_000), NATIVE_QUOTE, &set, SOL_DECIMALS);
        assert_eq!(st, FloorStatus::QuoteNotStable);
        assert!(wall_applies(usd, st));
        // Even if NATIVE_QUOTE somehow sat in the set, the lookup refuses it.
        let mut forged = stable_set(NATIVE_QUOTE, 9);
        forged.count = 1;
        assert_eq!(forged.decimals_of(&NATIVE_QUOTE), None, "SOL cannot be looked up as a dollar");
    }

    /* ── EVERY PATH WHERE A FLOOR CANNOT BE COMPUTED ──────────────────────── */

    #[test]
    fn every_uncomputable_floor_is_named_and_leaves_the_wall_standing() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6);
        let bag = bag_worth(40_000);

        // The venue has nothing to read: no pool, no curve reserves.
        for reserves in [None, Some((0u128, 1u128)), Some((1u128, 0u128))] {
            let (usd, st) = floor_usd_e6(bag, reserves, &stable, 6, Some(&set)).unwrap();
            assert_eq!(st, FloorStatus::NoVenueReserves, "{:?}", reserves);
            assert_eq!(usd, 0);
            assert!(wall_applies(usd, st));
        }

        // The set does not exist.
        let (usd, st) = floor_usd_e6(bag, Some((QUOTE_RESERVES, TOKEN_RESERVES)), &stable, 6, None).unwrap();
        assert_eq!(st, FloorStatus::NoStableSet);
        assert!(wall_applies(usd, st));

        // The set exists and is empty — the venue has named no dollar yet.
        let empty = UsdStableSet {
            governed_by: Pubkey::new_unique(),
            mints: [Pubkey::default(); MAX_USD_STABLES],
            decimals: [0u8; MAX_USD_STABLES],
            count: 0,
            bump: 255,
        };
        let (usd, st) =
            floor_usd_e6(bag, Some((QUOTE_RESERVES, TOKEN_RESERVES)), &stable, 6, Some(&empty)).unwrap();
        assert_eq!(st, FloorStatus::QuoteNotStable);
        assert!(wall_applies(usd, st));

        // A registration above the bound cannot be used even if it is stored,
        // so no `pow` ever takes an attacker-chosen exponent.
        let absurd = stable_set(stable, MAX_STABLE_DECIMALS + 1);
        let (usd, st) = floor_usd_e6(
            bag,
            Some((QUOTE_RESERVES, TOKEN_RESERVES)),
            &stable,
            MAX_STABLE_DECIMALS + 1,
            Some(&absurd),
        )
        .unwrap();
        assert_eq!(st, FloorStatus::StableDecimalsMismatch);
        assert!(wall_applies(usd, st));

        // An empty bag is the one unpriced status that does NOT wall: there is
        // nothing to sell, and §4.6's dust case is the reason the floor exists.
        let (usd, st) = floor_usd_e6(0, Some((QUOTE_RESERVES, TOKEN_RESERVES)), &stable, 6, Some(&set)).unwrap();
        assert_eq!(st, FloorStatus::EmptyBag);
        assert_eq!(usd, 0);
    }

    /// Each uncomputable status refuses with its OWN error, so a caller is told
    /// which input was missing rather than being handed a generic wall hit.
    #[test]
    fn a_refusal_names_the_reason_rather_than_reading_as_an_ordinary_wall_hit() {
        let named = [
            (FloorStatus::NoVenueReserves, BagworkError::FloorNoVenueReserves),
            (FloorStatus::NoStableSet, BagworkError::FloorNoStableSet),
            (FloorStatus::QuoteNotStable, BagworkError::FloorQuoteNotStable),
            (FloorStatus::StableDecimalsMismatch, BagworkError::FloorDecimalsMismatch),
        ];
        for (status, want) in named {
            let got = format!("{:?}", floor_refusal(status));
            assert!(
                got.contains(&format!("{:?}", want)),
                "{:?} must refuse with {:?}, got {}",
                status,
                want,
                got
            );
            assert_ne!(
                format!("{:?}", floor_refusal(FloorStatus::Priced)),
                got,
                "an uncomputable floor must not be indistinguishable from a real wall hit"
            );
        }
        // A bag genuinely over the floor is the ordinary wall.
        assert!(format!("{:?}", floor_refusal(FloorStatus::Priced)).contains("HardWall"));
    }

    /// The floor's status is STAMPED whenever it is consulted — the readable
    /// half of the no-silent-disable rule — and never when it is not.
    #[test]
    fn consulting_the_floor_records_the_reason_on_the_config() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert_eq!(c.floor_status, FloorStatus::Unconsulted as u8);

        // An outflow under the wall never asks: nothing to record.
        throttle_core(&mut c, &mut h, pct(BASE, 1_000), T0, |_| {
            panic!("the floor must not be consulted below the wall")
        })
        .unwrap();
        assert_eq!(c.floor_status, FloorStatus::Unconsulted as u8);

        // One that reaches the wall and CAN be priced below the floor records
        // `Priced` and goes through.
        throttle_core(&mut c, &mut h, pct(BASE, 1_500), T0, |_| Ok((false, FloorStatus::Priced))).unwrap();
        assert_eq!(c.floor_status, FloorStatus::Priced as u8);

        // One that reaches the wall and cannot be priced is REFUSED, by name.
        let (mut c2, mut h2) = (config(), holder(&config(), BASE));
        let e = throttle_core(&mut c2, &mut h2, pct(BASE, 2_500), T0, |_| {
            Ok((true, FloorStatus::QuoteNotStable))
        })
        .expect_err("an unpriceable bag over the wall must be refused");
        assert!(
            format!("{:?}", e).contains("FloorQuoteNotStable"),
            "the refusal must name the reason: {:?}",
            e
        );
        assert_eq!(
            c2.floor_status,
            FloorStatus::QuoteNotStable as u8,
            "the status is stamped before the refusal, so a caller that inspects state sees why"
        );
    }

    /// `BagworkConfig.floor_status` is written with `as u8` and `FloorQuote` is
    /// written by Borsh, which uses the VARIANT INDEX. They must agree, or an
    /// account reader and an instruction-return reader see different statuses
    /// for the same launch. This is the test that keeps the discriminants
    /// sequential.
    #[test]
    fn the_stored_floor_status_byte_and_the_borsh_encoding_are_the_same_number() {
        for st in [
            FloorStatus::Priced,
            FloorStatus::EmptyBag,
            FloorStatus::NoVenueReserves,
            FloorStatus::NoStableSet,
            FloorStatus::QuoteNotStable,
            FloorStatus::StableDecimalsMismatch,
            FloorStatus::Unconsulted,
        ] {
            let encoded = st.try_to_vec().unwrap();
            assert_eq!(encoded.len(), 1, "{:?} must encode in one byte", st);
            assert_eq!(
                encoded[0], st as u8,
                "{:?}: Borsh wrote {} but `as u8` is {} — the discriminants have drifted apart",
                st, encoded[0], st as u8
            );
        }
    }

    /// The rescale is the identity for a 6-decimal stable and exact either way.
    #[test]
    fn the_usd_rescale_is_exact_and_refuses_an_unbounded_exponent() {
        assert_eq!(rescale_to_usd_e6(1_000_000_000, 6), Some(1_000_000_000), "6dp is the identity");
        assert_eq!(rescale_to_usd_e6(1_000, 3), Some(1_000_000), "3dp scales up by 1e3");
        assert_eq!(
            rescale_to_usd_e6(1_000_000_000_000_000_000, 18),
            Some(1_000_000),
            "18dp scales down by 1e12: 1.0 unit is $1.00"
        );
        assert_eq!(rescale_to_usd_e6(1, MAX_STABLE_DECIMALS + 1), None, "bounded, never a free pow");
        assert_eq!(rescale_to_usd_e6(1, 255), None);
    }

    /// Overflow on the floor's multiply is an ERROR, not a wrap — and an error
    /// in the hook reverts the transfer, which is the walled direction.
    #[test]
    fn an_overflowing_valuation_errors_rather_than_wrapping_under_the_floor() {
        let stable = Pubkey::new_unique();
        let set = stable_set(stable, 6);
        let r = floor_usd_e6(u64::MAX, Some((u128::MAX, 1)), &stable, 6, Some(&set));
        assert!(r.is_err(), "u64::MAX x u128::MAX must not wrap into a sub-floor valuation");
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
