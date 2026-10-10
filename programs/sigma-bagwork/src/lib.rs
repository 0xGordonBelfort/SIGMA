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
//!   (disqualify, the transfer goes through), the 10 SOL floor (lifts the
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
    /// neither of them checked against anything — see `floor_reading` for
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
        c.retained_float = 0;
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
            // ⚠️ THERE IS NO 14. The venue's dollar-stable set used to sit here
            // — this program's single global ["usd_stables"] PDA, the one fact
            // the floor took from outside the launch's own reserves. The floor
            // is one compiled constant now, so there is no account left on its
            // path that is not a PDA of this launch's own mint.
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

    // ⚠️ `init_usd_stables` AND `set_usd_stable` ARE GONE, WITH THE ACCOUNT
    // THEY WROTE. They created and maintained ["usd_stables"] — the venue's
    // dollar-stable set, the floor's one input that was not this launch's own
    // reserves. The floor is ONE compiled constant now (`FLOOR_SOL`), applying
    // to native-SOL quotes and to nothing else, so there is no registry to
    // initialize, no authority to hold, no mint to recognise by name, and no
    // admin instruction on the floor's path at all.
    //
    // ⚠️ DELETING THEM IS A WIRE CHANGE, AND THE SENTENCE THAT PERMITTED IT HAS
    // BEEN CORRECTED. It read "which is permitted: sigma_bagwork has never been
    // deployed", and that was true when written and is not now: this program
    // was first deployed to devnet 2026-10-05 and its programdata extended
    // 2026-10-06 (scripts/verify-deployed-idl-parity.ts's PROGRAMDATA table).
    // What actually permits a wire change here is NARROWER and still holds:
    // sigma_bagwork is CAPACITY-CHECKED ONLY, outside §A/§B wire parity — it is
    // absent from that gate's PROGRAMS list and from the §C fingerprint
    // lockfile, has no baseline IDL at DEPLOYED_COMMIT and never can (it did not
    // exist at 8d86e23b) — and it is upgradeable, with nothing on mainnet. So a
    // wire change costs a redeploy and the callers, not a migration. `resync`
    // below and `Enroll.owner`'s signer bit are the second such change, taken on
    // that reading rather than on this comment's old one.

    /// Create a wallet's row. THE WALLET SIGNS; a sponsor may pay the rent.
    /// Enrolling with the wallet's token account counts its balance into the
    /// eligible supply from now on — never retroactively: `acc_paid` starts at
    /// the current index. Enrolling WITHOUT it starts the row at zero, which is
    /// right for a wallet that holds nothing yet (its first inbound transfer
    /// tracks) and is a desynced row for a wallet that already holds — the
    /// wallet's own choice to make now that nobody else can make it, and
    /// `resync` is the way back from it.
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

    /// Re-read the wallet's token account and make its row agree with the
    /// chain. The wallet's own instruction — nobody else's — and the answer to
    /// `FloorEmptyBag`: a row that tracks less than the wallet holds measures
    /// the window against the smaller figure, and this is what moves it back.
    ///
    /// Earned reflections are folded at the OLD balance before the new one
    /// lands, so a resync pays nothing retroactively and costs nothing already
    /// earned. The window and the soft line are untouched — see `resync_core`
    /// for why both would be unsound here.
    pub fn resync(ctx: Context<Resync>) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        let c = &mut ctx.accounts.config;
        // A venue account cannot hold a row (`enroll` refuses one), so this can
        // only fire if a wallet with a row were later named a counterparty.
        // Refusing is the strict direction: the venue's reserves are not a bag.
        require!(!is_counterparty(c, &owner), BagworkError::CounterpartyCannotEnroll);
        let balance = ctx.accounts.owner_token.amount;
        resync_core(c, &mut ctx.accounts.holder, balance)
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
        let net = amount.checked_sub(fee.total).ok_or(BagworkError::MathOverflow)?;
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
                let dec = fee.total.min(h.tracked_balance);
                h.tracked_balance -= dec;
                if !h.disqualified {
                    c.eligible_supply = c.eligible_supply.saturating_sub(dec);
                }
                store_holder(&ctx.accounts.holder_source, &h)?;
                take_income(c, &fee)?;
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
        //    the bag is worth its quote asset's floor or more, valued live — or
        //    cannot be valued at all.
        if let Some(h) = src.as_mut() {
            let market = &ctx.accounts.market;
            let pool = &ctx.accounts.pool;
            let quote_config = &ctx.accounts.quote_config;
            let pool_quote = &ctx.accounts.pool_quote;
            let prev = c.floor_status;
            throttle_core(c, h, amount, now, |balance_before| {
                let r = floor_reading(
                    balance_before,
                    &mint_key,
                    market,
                    pool,
                    quote_config,
                    pool_quote,
                )?;
                // ⚠️ NO SILENT DISABLE. A floor that cannot be read is LOUD in
                // three places and lifts nothing: it is logged here, stamped on
                // the config by `throttle_core`, and the wall stays on because
                // `walled` is true for every non-`Priced` status.
                if r.status != FloorStatus::Priced && r.status as u8 != prev {
                    emit!(BagworkFloorStatusChanged {
                        mint: mint_key,
                        owner: src_owner,
                        status: r.status as u8,
                        previous: prev,
                    });
                }
                Ok((r.walled(), r.status))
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
            take_income(c, &fee)?;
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

    /// The contract's OWN valuation of `balance`, read off THIS LAUNCH'S OWN
    /// POOL (§4.6) — the same function the hook judges the floor by, over the
    /// same seeds-bound accounts.
    ///
    /// Returns a `FloorQuote`: the value, THE FLOOR IT IS MEASURED AGAINST, the
    /// unit both are in, and the status. The original signature returned a bare
    /// `u64` of micro-dollars and collapsed all four, which is the shape of the
    /// defect this round removed — a caller could not tell a worthless bag from
    /// a floor that had quietly stopped working, nor a priced reading from one
    /// measured against no floor at all.
    ///
    /// ⚠️ RENAMED from `quote_holdings_usd`: the answer is no longer in dollars
    /// on any path — `FLOOR_SOL` is the only floor, so a `Priced` reading is
    /// lamports and nothing else is priced. A wire change, permitted because
    /// this program has never been deployed.
    pub fn quote_holdings(ctx: Context<QuoteHoldings>, balance: u64) -> Result<FloorQuote> {
        let r = floor_reading(
            balance,
            &ctx.accounts.config.mint,
            &ctx.accounts.market,
            &ctx.accounts.pool,
            &ctx.accounts.quote_config,
            &ctx.accounts.pool_quote,
        )?;
        Ok(r.quote())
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

/// MAKE A ROW AGREE WITH THE CHAIN — the whole of `resync`, with the balance
/// already read off the wallet's own token account, so every branch is
/// falsifiable in-crate without a validator.
///
/// ⚠️ WHY A REPAIR EXISTS AT ALL. `tracked_balance` was written once, by
/// `enroll`, and thereafter moved only by the movements the hook saw. There was
/// no path that re-read the chain and no `close =` on the row, so a row that
/// started out disagreeing with the wallet's real balance disagreed with it for
/// the life of the mint — and `FloorEmptyBag`'s message claimed to say "how to
/// fix it" when no fix existed. This is that fix. It cannot be needed by
/// anybody else's row any more (`Enroll.owner` is a `Signer`), but a wallet can
/// still desync its OWN: enrolling while holding tokens in a token account it
/// does not pass, `owner_token` being optional, is one way, and holding in two
/// accounts and enrolling against one of them is the other.
///
/// ⚠️ WHAT IT DOES NOT TOUCH, WHICH IS THE WHOLE OF ITS SAFETY.
///   • THE WINDOW — `window_base`, `window_outflow`, `last_outflow_at`. Writing
///     any of them here would make this a throttle reset: zeroing
///     `last_outflow_at` alone re-opens the 24 h window on the next outflow
///     (`throttle_core`'s first branch), which is a fresh 20% on demand. The
///     base belongs to the window that is live, not to the row's balance, and
///     §4.1's base is "the wallet's balance at the moment the window opens" —
///     so a resync inside a live window is correctly ignored by it and is read
///     by the NEXT window, which is also why the row stays `init` and there is
///     no `init_if_needed` re-enrolment path.
///   • `disqualified`. The soft line is permanent, per wallet, with no path
///     back (§3), so a repair that cleared it would be an escape from it.
///
/// ⚠️ AND IT CANNOT INFLATE A BASE. The new balance is one token account's
/// `amount`, which is at most everything the wallet holds, so a row can only
/// ever be moved to a figure the chain already shows. Under-counting (a wallet
/// resyncing against the smaller of two accounts) is the strict direction on
/// both gates and the stingy one on reflections; over-counting is unreachable.
fn resync_core(c: &mut BagworkConfig, h: &mut HolderState, balance: u64) -> Result<()> {
    // Everything earned AT THE OLD BALANCE is folded first, at the index as it
    // stands — so the new balance earns from here on and never retroactively,
    // which is the rule `enroll` already states for a row's birth.
    checkpoint(c, h);
    let before = h.tracked_balance;
    h.tracked_balance = balance;
    // A disqualified row's balance is NOT in the eligible supply — `throttle_core`
    // took it out when the line was struck — so there is nothing here to adjust,
    // and adding the new balance in would quietly re-admit the wallet to the pool.
    if !h.disqualified {
        c.eligible_supply = c
            .eligible_supply
            .saturating_sub(before)
            .checked_add(balance)
            .ok_or(BagworkError::MathOverflow)?;
    }
    Ok(())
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
            // at or above its quote asset's floor; any other variant means the
            // floor could not be read and says which fact was missing. A caller
            // never has to guess whether the wall bound or the floor broke.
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

/// One transfer's withheld fee, split into the part that becomes reflections
/// and the part the vault KEEPS so that claims can be grossed up.
///
/// ⚠️ WHY A SPLIT EXISTS AT ALL — THE DEFECT IT REMOVES.
/// The accumulator vault pays claims in the taxed mint, so the mint taxes its
/// own payouts: `claim_reflections` (sigma-launchpad) withdraws
/// `grossup(owed)` — the smallest gross whose net is `owed` — to land `owed`
/// in the claimant's account. This function used to credit the WHOLE withheld
/// fee to `acc_per_share`, which made the vault hold EXACTLY the sum of what
/// it owed and not one unit more: `grossup(owed)` is strictly larger than
/// `owed` at any non-zero rate, so the withdrawal OVERDREW whenever one
/// wallet's share of the pot exceeded `1 − rate`. Reproduced on a validator at
/// 300 bps: a claim of 97.4032% of the pot fails, 96.6696% succeeds, and the
/// sole holder — share 100% — fails every single time. Token-2022 refuses at
/// its own debit check, BEFORE it computes the fee and BEFORE it resolves this
/// hook, so the failure presents as a bare `InsufficientFunds` (0x1) with no
/// hook involvement at all. That is why the hook was the wrong suspect.
///
/// ⚠️ THE FIX IS HERE AND NOWHERE ELSE, DELIBERATELY. Crediting
/// `total − fee_on_fee` makes `vault >= grossup(credited)` an INVARIANT OF THE
/// ACCOUNTING rather than a hope about holder concentration, and it does so
/// without touching `claim_reflections`' arithmetic and without moving one
/// instruction, account, type, event or error — the reason the founder chose it
/// (2026-10-05). Verified: with `retained_float` held out, this change alone
/// rebuilds `target/idl/sigma_bagwork.json` BYTE-IDENTICAL to the deployed one.
/// `retained_float` is the single deliberate IDL delta, and `BagworkConfig`
/// carries the argument for it.
/// The proof: `total − fee_on_fee` is a net that a transfer of `total` itself
/// achieves, so `grossup(total − fee_on_fee) <= total`; `F` is subadditive
/// (`ceil(a) + ceil(b) >= ceil(a+b)`, and `min(·, maximum_fee)` preserves
/// that), so the sum over many fees inherits it. Exhaustively checked in
/// `the_grossup_always_fits_for_every_share_and_every_rate`.
///
/// ⚠️ AND THE COST IS REAL AND INTENDED: holders receive 97% of each tax
/// instead of 100% at a 300 bps rate. The retained 3% is permanent working
/// float, not a leak — it is what makes every claim payable — and
/// `BagworkConfig.retained_float` names it on chain.
struct WithheldFee {
    /// Everything Token-2022 withheld on the transfer. The amount that reaches
    /// the vault on the next harvest, and the figure `total_tax_collected`
    /// counts.
    total: u64,
    /// What the mint will withhold AGAIN when `total` is paid out: the
    /// tax-on-the-tax. Held back from the index, never distributed.
    fee_on_fee: u64,
}

impl WithheldFee {
    /// The part that becomes reflections: the largest net a transfer of
    /// `total` can deliver, so the vault can always pay it back out.
    ///
    /// `saturating_sub` cannot bind — `fee_on_fee` is the fee on `total` and a
    /// fee never exceeds its own base — and if it somehow did (a 100% rate,
    /// which `initialize` refuses and a burned config authority cannot
    /// introduce) it would retain EVERYTHING rather than credit a wrapped
    /// number. Saturating here can only over-retain, which keeps the
    /// invariant; a wrap would break it.
    fn distributable(&self) -> u64 {
        self.total.saturating_sub(self.fee_on_fee)
    }
}

/// Grow the index by this tax over the eligible supply, LESS the tax-on-the-tax
/// the vault keeps back; with nobody eligible the distributable part waits for
/// the next distribution that has a recipient.
///
/// The three figures it maintains add up, and that is the auditable identity:
/// `total_tax_collected − retained_float − undistributed_tax` is everything
/// ever credited to `acc_per_share` (bar the per-share flooring dust, which
/// only ever leaves MORE in the vault). See `WithheldFee` for why the hold-back
/// exists.
fn take_income(c: &mut BagworkConfig, fee: &WithheldFee) -> Result<()> {
    if fee.total == 0 {
        return Ok(());
    }
    c.total_tax_collected =
        c.total_tax_collected.checked_add(fee.total).ok_or(BagworkError::MathOverflow)?;
    // The gross-up float. Taken off the top, before anything is distributed,
    // so no path through this function can credit it by accident.
    let distributable = fee.distributable();
    let held = fee.total - distributable;
    c.retained_float = c.retained_float.checked_add(held).ok_or(BagworkError::MathOverflow)?;
    if c.eligible_supply == 0 {
        c.undistributed_tax =
            c.undistributed_tax.checked_add(distributable).ok_or(BagworkError::MathOverflow)?;
        return Ok(());
    }
    // ⚠️ NO EARLY RETURN ON A ZERO `distributable`. A fee small enough that the
    // whole of it is tax-on-tax (1 unit at 300 bps) still has to let any
    // waiting `undistributed_tax` through to the eligible supply it has just
    // found — bailing out here would strand it.
    let amount = (distributable as u128) + (c.undistributed_tax as u128);
    c.undistributed_tax = 0;
    c.acc_per_share = c
        .acc_per_share
        .checked_add(amount * ACC_PRECISION / (c.eligible_supply as u128))
        .ok_or(BagworkError::MathOverflow)?;
    Ok(())
}

/// Which error a non-liftable floor refuses with. `HardWall` only when the bag
/// genuinely is at or above its floor; every other variant says the reading
/// failed and names the fact that was missing.
///
/// ⚠️ EXHAUSTIVE, AND THAT IS THE FIX RATHER THAN AN AESTHETIC. This match used
/// to end in `_ => BagworkError::HardWall`, under a comment claiming that
/// "Priced, EmptyBag and Unconsulted cannot reach here walled for any reason but
/// the wall itself". EmptyBag CAN reach here — `FloorEmptyBag`'s docblock walks
/// the permissionless-`enroll` chain that gets it here — and it was answering
/// with a message about a bag "worth 10 SOL or more" for a row tracked at zero.
/// A wildcard is how a status acquires somebody else's message silently, so
/// there is no wildcard: a new `FloorStatus` variant is a COMPILE ERROR here
/// until it is given its own name, which is what makes "a distinct named error
/// per status" a property of the program instead of a claim in a comment.
fn floor_refusal(status: FloorStatus) -> Error {
    match status {
        // The ONLY status whose message may speak about the bag's value, because
        // it is the only one where a value was successfully read.
        FloorStatus::Priced => BagworkError::HardWall.into(),
        FloorStatus::EmptyBag => BagworkError::FloorEmptyBag.into(),
        FloorStatus::NoVenueReserves => BagworkError::FloorNoVenueReserves.into(),
        FloorStatus::QuoteHasNoFloor => BagworkError::FloorQuoteHasNoFloor.into(),
        FloorStatus::QuoteDecimalsMismatch => BagworkError::FloorQuoteDecimalsMismatch.into(),
        FloorStatus::Unconsulted => BagworkError::FloorUnconsulted.into(),
    }
}

/// What one reading of the floor says: the bag's value, the floor it is measured
/// against, the unit both are in, and whether the reading is usable at all.
///
/// Carried as a struct rather than a tuple because there are now FOUR facts and
/// a tuple of four would be positional at every call site.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FloorReading {
    /// The bag's value in `unit`'s base units. 0 unless `status` is `Priced`.
    pub value: u128,
    /// The constant it is compared against, same units. 0 unless `Priced`.
    pub floor: u128,
    pub unit: FloorUnit,
    pub status: FloorStatus,
}

impl FloorReading {
    fn unpriced(status: FloorStatus) -> Self {
        Self { value: 0, floor: 0, unit: FloorUnit::None, status }
    }

    /// ⚠️ THE ONE PLACE THE WALL IS DECIDED, AND IT CAN ONLY SAY "STANDING"
    /// FOR AN UNUSABLE READING. A non-`Priced` status is walled — every one of
    /// them — so no failure of the floor is ever an escape from the protection.
    /// A `Priced` reading is walled only on its own merits, against its own
    /// floor, inclusively ("at or above" — §4.6's figure is inclusive).
    pub fn walled(&self) -> bool {
        self.status != FloorStatus::Priced || self.value >= self.floor
    }

    /// The same reading as the IDL type clients see. `u128` saturates to
    /// `u64::MAX` rather than wrapping: a bag too large to express is reported
    /// as enormous, which is the walled direction.
    pub fn quote(&self) -> FloorQuote {
        FloorQuote {
            value: u64::try_from(self.value).unwrap_or(u64::MAX),
            floor: u64::try_from(self.floor).unwrap_or(u64::MAX),
            unit: self.unit,
            status: self.status,
        }
    }
}

/// THE FLOOR (§4.6) — what `balance` is worth, read off THIS LAUNCH'S OWN POOL,
/// against the constant floor its quote asset has.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  WHAT THIS USED TO READ, IN TWO EARLIER REVISIONS                        ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
/// REVISION 1 — the dollar leg rested on TWO CREATOR-SUPPLIED, UNVALIDATED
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
/// Both attacks are still EXECUTED, not described, in this crate's tests —
/// `former_valuation_usd_e6` is the real former arithmetic, kept so the defect
/// stays demonstrated rather than asserted.
///
/// REVISION 2 — one dollar figure (`FLOOR_USD_E6`) plus ["usd_stables"], an
/// authority-written registry naming which mints were dollars. That took the
/// naming fact out of the creator's hands, which was the point, but left the
/// venue holding an admin account that could change every launch's wall, and a
/// floor whose value still depended on an account rather than on the program.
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
///      means SOL, the venue's own convention — and that default is the one
///      place on this path where THIS CRATE ALONE IS NOT SUFFICIENT; see the
///      block below. On a quote market `virtual_sol` and `sol_reserves` already
///      COUNT QUOTE BASE UNITS (QuoteConfig's own docblock), so the reserve
///      ratio is a price in the quote asset directly and NOTHING IS CONVERTED
///      ANYWHERE ON THIS PATH. On the one leg that has a floor the quote asset
///      IS SOL, so the ratio is lamports — the unit `FLOOR_SOL` is already
///      written in.
///   3. THE FLOOR ITSELF, from ONE COMPILED CONSTANT — `FLOOR_SOL`, 10 SOL in
///      lamports, applying to a SOL-quoted launch and to nothing else. Not an
///      argument, not an account, not a feed, and no longer a registry either.
///      The only way that number moves is a redeploy of this program.
///   4. NOTHING ELSE. There is no fourth input. Every account on this path is a
///      PDA of this launch's own mint under the venue's own program ids.
///
/// A quote asset that is NOT native SOL has no floor constant — there is only
/// the one — so the reading is `QuoteHasNoFloor` and THE WALL STANDS, at every
/// bag size, for the life of the launch. That is the loud refusal and not a
/// disable, and it is the STRICTER direction rather than a gap: a floor can only
/// ever lift the wall, so an asset with no floor is an asset whose wall never
/// lifts. A USDC-quoted or stock-paired launch is exactly this case, which is
/// why deleting the former dollar floor needed no replacement — see
/// constants.rs's floor block for why no rate can reach a transfer hook.
///
/// No creator-supplied pubkey and no creator-supplied integer survives on this
/// path. What a creator CAN still do is move their own pool's spot price with
/// their own money — which §4.6 decided and I31 pins ("A live spot price is a
/// price that can be moved inside a transaction"). That residual costs real
/// capital; a lied-about `u8` cost nothing.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  THE ONE THING THIS CRATE DOES NOT PROVE ABOUT ITSELF:                   ║
/// ║  AN ABSENT QUOTE DESCRIPTOR *GRANTS* THE 10 SOL FLOOR                    ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
/// `read_prefix` answers `None` for an account that `data_is_empty()` or is
/// owned by someone else, and both descriptor arms below map `None` to
/// `(NATIVE_QUOTE, SOL_DECIMALS)`. So a MISSING descriptor does not refuse —
/// it FABRICATES the one quote asset that has a floor, at the one scale the
/// floor accepts, and the launch is then valued in "lamports" that may be any
/// asset's base units at all.
///
/// ⚠️ AND `QuoteDecimalsMismatch` CANNOT CATCH THAT. The cross-check in
/// `floor_decide` compares the DESCRIPTOR'S decimals against the expected 9 —
/// but with the descriptor absent the fabricated default IS 9, so the check
/// compares 9 against 9 and passes. It guards a descriptor that EXISTS and
/// claims the wrong scale; it is structurally incapable of guarding one that is
/// not there. An earlier revision of this docblock credited it with preventing
/// the power-of-ten misvaluation on this path, and that was wrong.
///
/// WHAT ACTUALLY PREVENTS IT IS AN ORDERING INVARIANT THAT LIVES IN TWO OTHER
/// CRATES — i.e. nothing in this file:
///
///   (a) A DESCRIPTOR IS CREATED BEFORE THE VENUE CAN HOLD ANYTHING.
///       `sigma_launchpad::init_quote_config` require!s
///       `real_sol_reserves == 0 && total_contributed == 0 && lp_fee_reserve == 0
///       && protocol_fee_reserve == 0` (`QuoteConfigTooLate`), and
///       `sigma_dex::init_pool_quote` require!s `!graduated` plus
///       `lp_supply == 0 && sol_reserves == 0 && token_reserves == 0`.
///   (b) A DESCRIPTOR IS NEVER REMOVED. Both are `init` (not
///       `init_if_needed`) and neither program has a `close =` constraint
///       anywhere, so descriptor existence is MONOTONE for the life of the mint.
///
/// (a) and (b) together mean "descriptor absent" can only ever coincide with "no
/// quote funds have ever existed", and a launch with no quote funds is SOL-
/// denominated — so the default is a true reading rather than a fabrication.
/// Note it is NOT the empty-reserves branch in `floor_decide` that saves this:
/// `INIT_VIRTUAL_SOL` seeds `m.virtual_sol` at market creation, so a curve has
/// non-zero reserves from birth. The protection is entirely (a) + (b).
///
/// ⚠️ EITHER OF THOSE CRATES COULD DROP ITS HALF ALONE AND NOTHING HERE WOULD
/// FAIL — the three are separately upgradeable and the hazard is a SILENTLY
/// GRANTED floor, the permissive direction, which no other test exercises. So
/// the invariant is pinned from outside: scripts/verify-quote-registry.ts § 12
/// parses (a), (b) and this crate's two `None =>` arms out of source and fails
/// if any of the three moves. `absent_descriptor_default_is_pinned_by_the_venue_
/// ordering_invariant_not_by_the_decimals_check` in this crate's tests is the
/// arithmetic half: it shows the fabricated default passing the decimals check
/// and granting the floor to a six-decimal bag.
///
/// ╔══════════════════════════════════════════════════════════════════════════╗
/// ║  NO SILENT DISABLE                                                       ║
/// ╚══════════════════════════════════════════════════════════════════════════╝
/// Every way the floor can fail returns a NAMED `FloorStatus`, never a bare
/// "unpriced" bool, and a non-`Priced` status cannot lift the wall — it leaves
/// it standing (`FloorReading::walled`), `throttle_core` stamps the reason on
/// the config, and the refusal carries the reason as its own error
/// (`floor_refusal`). A client reads the live status for free from
/// `quote_holdings`. There is no outcome in which the wall stops existing
/// quietly.
fn floor_reading(
    balance: u64,
    mint: &Pubkey,
    market: &AccountInfo,
    pool: &AccountInfo,
    quote_config: &AccountInfo,
    pool_quote: &AccountInfo,
) -> Result<FloorReading> {
    // ⚠️ THIS FUNCTION READS ACCOUNTS AND DECIDES NOTHING. Every status and
    // every multiplication belongs to `floor_decide` below, which takes plain
    // numbers — so there is exactly one place the floor is decided and the
    // in-crate tests reach all of it. An empty bag short-circuits the reads
    // (compute, in a hook) and still gets its status from the same place.
    if balance == 0 {
        return floor_decide(0, None, &NATIVE_QUOTE, 0);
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
                // ⚠️ ABSENT GRANTS THE FLOOR, AND NOTHING IN THIS CRATE EARNS
                // THAT. Safe only because sigma_dex's `init_pool_quote` creates
                // this descriptor while the pool is empty and ungraduated and
                // never closes it — see this function's docblock, and
                // scripts/verify-quote-registry.ts § 12, which pins both halves.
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
                    // ⚠️ SAME DEFAULT, SAME DEBT: safe only because
                    // sigma_launchpad's `init_quote_config` refuses once the
                    // curve has taken anything (`QuoteConfigTooLate`) and the
                    // descriptor has no close path. § 12 of
                    // scripts/verify-quote-registry.ts is what holds that.
                    None => (NATIVE_QUOTE, SOL_DECIMALS),
                };
                (Some((m.virtual_sol as u128, m.virtual_token as u128)), qm, qd)
            }
            // Nothing on either venue: unseeded, not worthless.
            None => (None, NATIVE_QUOTE, SOL_DECIMALS),
        },
    };

    // 3. The decision, against the compiled floor for this quote asset.
    floor_decide(balance, reserves, &quote_mint, quote_decimals)
}

/// WHICH FLOOR APPLIES TO THIS QUOTE ASSET, and what scale its descriptor must
/// claim for the floor to be usable. `None` means the program has no floor for
/// it, which leaves the wall standing.
///
/// ⚠️ ONE ARM. `FLOOR_SOL` IS THE ONLY FLOOR, AND NATIVE SOL IS THE ONLY QUOTE
/// THAT HAS ONE. Everything else returns `None`, lands on
/// `FloorStatus::QuoteHasNoFloor` and is WALLED ALWAYS with its own named error
/// — stricter than any floor, because a floor's only power is to lift the wall.
/// A dollar-quoted launch is deliberately in that set: see constants.rs's floor
/// block for why a dollar floor is a price rather than a policy, and why no
/// SOL/USD rate can reach a Token-2022 transfer hook even though this repo does
/// read Pyth elsewhere.
///
/// ⚠️ THE WHOLE "WHICH ASSET IS THIS" QUESTION, IN ONE FUNCTION OF ONE PUBKEY.
/// It reads no account, takes no authority and holds no state: one comparison
/// against one compiled constant. That is what makes the floor unreachable by a
/// creator — not a check somewhere that they are not the authority, but the
/// absence of any writable thing to reach.
fn floor_for_quote(quote_mint: &Pubkey) -> Option<(u128, FloorUnit, u8)> {
    if *quote_mint == NATIVE_QUOTE {
        // A SOL-quoted launch's reserves ARE lamports, so the comparison is
        // direct: no conversion, no rate, no rescale.
        Some((FLOOR_SOL, FloorUnit::NativeSol, SOL_DECIMALS))
    } else {
        None
    }
}

/// The floor's DECISION AND ARITHMETIC, with the accounts already read — so
/// every branch, both boundaries included, is falsifiable in-crate without a
/// validator. `reserves` is `(quote, token)` off the launch's own pool, `None`
/// when neither venue had anything to read; `quote_mint` / `quote_decimals` are
/// the launch's own descriptor (`NATIVE_QUOTE` / 9 when it has none, i.e. SOL).
fn floor_decide(
    balance: u64,
    reserves: Option<(u128, u128)>,
    quote_mint: &Pubkey,
    quote_decimals: u8,
) -> Result<FloorReading> {
    if balance == 0 {
        return Ok(FloorReading::unpriced(FloorStatus::EmptyBag));
    }
    // Unseeded, not worthless: a venue with nothing to read is a venue where
    // nothing has been traded, and the wall is the default.
    let (quote_reserves, token_reserves) = match reserves {
        Some((q, t)) if q > 0 && t > 0 => (q, t),
        _ => return Ok(FloorReading::unpriced(FloorStatus::NoVenueReserves)),
    };
    // Does this program have a floor for the asset this launch is quoted in?
    // Only native SOL does. Anything else gets nothing — and nothing means the
    // wall stands, permanently, which is the strict direction.
    let (floor, unit, expect_decimals) = match floor_for_quote(quote_mint) {
        Some(f) => f,
        None => return Ok(FloorReading::unpriced(FloorStatus::QuoteHasNoFloor)),
    };
    // ⚠️ THE CROSS-CHECK THAT REPLACED THE CREATOR'S `stable_decimals`, KEPT
    // NOW THAT THE REGISTRY IS GONE AND REPOINTED AT THE NATIVE LEG. The
    // launch's own descriptor carries the quote asset's decimals as the VENUE
    // read them off a real mint account (`init_quote_config` /
    // `init_pool_quote`), and `floor_for_quote` carries what the scale must be
    // for the floor that applies — `SOL_DECIMALS`, 9. If the two disagree, the
    // reserve ratio is not in the units `FLOOR_SOL` is written in, and the floor
    // REFUSES rather than valuing the bag off by a power of ten.
    //
    // ⚠️ THE 9 IS CHECKED, NOT ASSUMED, AND THE OTHER SCALES ARE REAL: equity
    // quote assets carry 8 decimals and dollar stables 6. Neither can reach the
    // SOL floor today — they have no floor at all and are walled outright one
    // branch above — and this check is what makes that an EXPLICIT REFUSAL on
    // the one priced leg instead of an assumption waiting to be inherited. There
    // is no third reading and no argument anywhere on this path.
    //
    // ⚠️ AND HERE IS EXACTLY WHAT THIS CHECK DOES *NOT* DO, BECAUSE THE CLAIM
    // THAT IT DID WAS THE LAST THING ANYBODY GOT WRONG ABOUT THE FLOOR. It
    // catches a descriptor that EXISTS and claims a scale other than 9. It
    // cannot catch a descriptor that is ABSENT: `floor_reading` maps a missing
    // descriptor to `(NATIVE_QUOTE, SOL_DECIMALS)`, so `quote_decimals` arrives
    // here already equal to `expect_decimals` and the comparison is 9 against 9.
    // A missing descriptor therefore GRANTS the SOL floor rather than being
    // refused by this line. What keeps that from being a power-of-ten
    // misvaluation is the launchpad's and the DEX's create-before-funds,
    // never-close ordering on the descriptor — read `floor_reading`'s docblock
    // for the two require!s by name, and scripts/verify-quote-registry.ts § 12
    // for the gate that fails if either crate drops its half.
    if quote_decimals != expect_decimals {
        return Ok(FloorReading::unpriced(FloorStatus::QuoteDecimalsMismatch));
    }

    // `quote_reserves / token_reserves` is the token's price in quote base
    // units, which — the decimals having just been checked — is the unit the
    // floor constant is already written in — lamports, because native SOL is
    // the only quote with a floor. So the bag's value is one multiply and one
    // divide, and THERE IS NO RESCALE AND NO CONVERSION AT ALL:
    // `rescale_to_usd_e6` went with the dollar basis. The division by
    // `token_reserves` is the only rounding on the whole path.
    let value = (balance as u128)
        .checked_mul(quote_reserves)
        .ok_or(BagworkError::MathOverflow)?
        / token_reserves;
    Ok(FloorReading { value, floor, unit, status: FloorStatus::Priced })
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
///
/// Returns BOTH legs the accounting needs, from ONE unpack of ONE schedule at
/// ONE epoch — see `WithheldFee` for why the second leg exists.
fn withheld_fee(mint: &AccountInfo, amount: u64) -> Result<WithheldFee> {
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
    let cfg = st
        .get_extension::<TransferFeeConfig>()
        .map_err(|_| BagworkError::MintFeeConfigMismatch)?;
    let epoch = Clock::get()?.epoch;
    let total = cfg
        .calculate_epoch_fee(epoch, amount)
        .ok_or(BagworkError::MathOverflow)?;
    // ⚠️ THE SAME SCHEDULE, THE SAME EPOCH, THE EXTENSION'S OWN FUNCTION.
    // `fee_on_fee` is not re-derived from `tax_bps` and not hand-rolled from
    // bps arithmetic: it is what Token-2022 WILL charge when `total` is paid
    // out, asked of the extension that will charge it. A stored bps can drift
    // from the live schedule, and a hand-rolled `ceil(x·bps/10_000)` can drift
    // from `TransferFee::calculate_fee`'s own rounding and cap by a unit —
    // and a unit is the whole margin at the boundary (see
    // `the_grossup_always_fits_...` below).
    let fee_on_fee = cfg
        .calculate_epoch_fee(epoch, total)
        .ok_or(BagworkError::MathOverflow)?;
    Ok(WithheldFee { total, fee_on_fee })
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

/* ── Accounts ─────────────────────────────────────────────────────────────── */

// ⚠️ `InitUsdStables` AND `SetUsdStable` ARE GONE with the instructions that
// used them, and with them the last account context in this program that took
// an authority at all. `UsdStableSetChanged` went with the event.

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
    /// ⚠️ THE WALLET'S OWN SIGNATURE, AND IT CLOSES A THIRD-PARTY GRIEF.
    /// This was `UncheckedAccount` under the comment "Anyone may enroll any
    /// wallet", and that permissionlessness was not free the way the enroll
    /// docblock claimed ("it grants nothing but a ledger entry"). It granted a
    /// row, and a row is the only thing the throttle measures: `owner_token`
    /// below is an `Option`, so a STRANGER could enroll a wallet that already
    /// held tokens, omit the token account, and write `tracked_balance = 0` for
    /// it. `throttle_core` takes the window base from that row, 20% of zero is
    /// zero, and the victim's FIRST movement out — any size, one unit — hit the
    /// wall and refused with `FloorEmptyBag`. Permanently: the row is `init`
    /// below, so it could not be re-enrolled, and nothing moved
    /// `tracked_balance` but the movements the hook saw. Cost to the attacker:
    /// the rent. `resync` is the repair, and this signature is why nobody else
    /// can need it.
    ///
    /// ⚠️ AND IT IS THE SHAPE THE OTHER TWO PROGRAMS ALREADY HAD, which is what
    /// makes this an un-ported divergence rather than a design: sigma-gold's
    /// `Enroll.wallet` is a `Signer` ("the only identity that can be enrolled by
    /// this signature, so nobody opens a row on someone else") and
    /// sigma-paperhands' constrains `wallet.key() == payer.key()` ("never a
    /// third party, so nobody can open a row (and a tax) on someone else"). This
    /// crate's own `settle_claim` already requires `owner: Signer` — the claim
    /// was gated and the row that governs the claim was not.
    ///
    /// ⚠️ `payer` STAYS A SEPARATE SIGNER, DELIBERATELY. Consent and rent are
    /// two different things: gating the rent as well (gold's and paperhands'
    /// shape, where payer IS the wallet) would make a sponsored enrollment
    /// impossible, and Sigma sponsors costs when the margin allows. A sponsor
    /// may still pay; what it may no longer do is enroll a wallet that did not
    /// ask. Pass the same key twice — every caller in this repo already does.
    pub owner: Signer<'info>,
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

/// `enroll`'s accounts minus the rent and plus a REQUIRED token account: the
/// row already exists, so there is nothing to pay for and nothing to derive —
/// only a balance to read. `owner` signs, like `settle_claim`'s: a resync moves
/// the figure both gates are measured against, and which of its token accounts
/// a wallet is measured by is the wallet's own choice to make.
#[derive(Accounts)]
pub struct Resync<'info> {
    pub owner: Signer<'info>,
    #[account(address = config.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BAGWORK_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, BagworkConfig>>,
    #[account(
        mut,
        seeds = [HOLDER_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump = holder.bump,
        has_one = owner,
    )]
    pub holder: Box<Account<'info, HolderState>>,
    /// ⚠️ REQUIRED, UNLIKE `enroll`'S. Reading it IS the instruction: an
    /// optional account here would re-create exactly the defect this repairs,
    /// one instruction further on — `.unwrap_or(0)` would let a wallet move its
    /// own row to zero.
    #[account(token::mint = mint, token::authority = owner)]
    pub owner_token: Box<InterfaceAccount<'info, TokenAccount>>,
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
    /// validation list from the mint, and re-bound to it in `floor_reading`.
    pub quote_config: UncheckedAccount<'info>,
    /// CHECK: the DEX's PoolQuote ["pool_quote", mint] — the same for the
    /// graduated venue. EMPTY MEANS SOL.
    ///
    /// ⚠️ THIS IS THE LAST ACCOUNT ON THE FLOOR'S PATH. ["usd_stables"] used to
    /// follow it; the floor is one compiled constant now, so every account the
    /// floor reads is a PDA of this launch's own mint.
    pub pool_quote: UncheckedAccount<'info>,
}

/// The read-only view of the floor. EVERY account is seeds-bound here, not
/// merely documented: this is the instruction clients and indexers quote the
/// floor with, so it must be impossible to hand it a flattering pool. The hook
/// gets the same addresses from its own validation list (which Token-2022
/// checks against what the transaction supplied) plus the self-identity checks
/// in `floor_reading`; here there is compute to spare for the seeds too.
#[derive(Accounts)]
pub struct QuoteHoldings<'info> {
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
    use anchor_spl::token_interface::spl_token_2022::extension::transfer_fee::TransferFee;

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
            retained_float: 0,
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

    /* ── The fee schedule, and the two functions that read it ────────────────
       EVERY fee number below comes out of `spl_token_2022`'s OWN
       `TransferFee::calculate_fee` — the function Token-2022 will actually
       charge with — rather than a hand-rolled `ceil(x·bps/10_000)`. There is
       therefore nothing in this file that can drift from the extension's
       rounding or its `maximum_fee` cap, and a one-unit drift is the entire
       margin at the boundary these tests exist to pin. */

    /// The schedule `initialize` admits and nothing else: the creator's rate on
    /// both epochs with `maximum_fee` UNBOUNDED (A10 (c), checked by
    /// `initialize`'s `rate_ok` with the fee-config authority burned).
    ///
    /// ⚠️ THE UNBOUNDED CAP IS LOAD-BEARING FOR EVERYTHING BELOW.
    /// `claim_reflections` seeds its gross-up from the uncapped closed form and
    /// then corrects by counting UP only; under a CAPPED schedule that seed can
    /// start above the vault's whole balance and the correction never comes
    /// back down. The proofs here are stated for the uncapped schedule because
    /// that is the only schedule that can reach `take_income` — a capped one is
    /// refused at `initialize`, before a launch exists.
    fn schedule(bps: u16) -> TransferFee {
        TransferFee {
            epoch: 0u64.into(),
            maximum_fee: u64::MAX.into(),
            transfer_fee_basis_points: bps.into(),
        }
    }

    /// `withheld_fee`'s two legs, without a mint account: one schedule, one
    /// epoch, `calculate_fee` twice — which is exactly what
    /// `calculate_epoch_fee` resolves to on a mint whose two epochs agree.
    fn withheld(f: &TransferFee, amount: u64) -> WithheldFee {
        let total = f.calculate_fee(amount).expect("fee fits u64");
        WithheldFee { total, fee_on_fee: f.calculate_fee(total).expect("fee-on-fee fits u64") }
    }

    /// A withheld fee of `fee` base units on the fixture's own 300 bps mint —
    /// for the tests that start from the fee rather than from the transfer.
    fn fee_of(fee: u64) -> WithheldFee {
        let f = schedule(MAX_TAX_BPS);
        WithheldFee { total: fee, fee_on_fee: f.calculate_fee(fee).expect("fee-on-fee fits u64") }
    }

    /// sigma-launchpad's `claim_reflections` gross-up, MIRRORED EXACTLY
    /// (lib.rs 1305–1347): the closed form, then corrected one unit at a time
    /// against the extension's own `calculate_fee` until the net reaches `due`.
    ///
    /// Mirrored rather than imported because the launchpad depends on THIS
    /// crate — a cycle is not expressible, the same reason `MarketPrefix`
    /// exists. The point of every assertion below is that this function's
    /// answer FITS IN THE VAULT, so it has to be the launchpad's arithmetic and
    /// not a tidier one.
    fn grossup(f: &TransferFee, due: u64) -> u64 {
        let bps = u16::from(f.transfer_fee_basis_points) as u128;
        assert!(bps < BPS as u128, "a 100% rate has no finite gross-up; claim_reflections refuses it");
        let denom = BPS as u128 - bps;
        let seed = ((due as u128) * BPS as u128 + denom - 1) / denom;
        let mut g = u64::try_from(seed).expect("gross fits u64");
        let mut fee = f.calculate_fee(g).expect("fee fits u64");
        while g.saturating_sub(fee) < due {
            g += 1;
            fee = f.calculate_fee(g).expect("fee fits u64");
        }
        g
    }

    /// What one holder is owed at the current index, given its balance.
    fn owed(c: &BagworkConfig, balance: u64) -> u64 {
        let mut h = holder(c, balance);
        checkpoint(c, &mut h);
        h.pending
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
        // A tax of 3 tokens over 2,000. 90,000 units of it — the tax-on-the-tax
        // at 300 bps — stay in the vault as gross-up float (`WithheldFee`), so
        // 2,910,000 reaches the index.
        take_income(&mut c, &fee_of(3_000_000)).unwrap();
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        // The index floors at 2^-64 of a unit: a checkpoint is exact to one unit.
        assert!((1_454_999..=1_455_000).contains(&a.pending), "{}", a.pending);
        assert!((1_454_999..=1_455_000).contains(&b.pending), "{}", b.pending);
        // a breaches the line; its bag leaves the index; b takes the next tax whole.
        assert!(out(&mut c, &mut a, pct(BASE, 1_000), 0));
        assert!(a.disqualified);
        assert_eq!(c.eligible_supply, BASE);
        let a_frozen = a.pending;
        take_income(&mut c, &fee_of(1_000_000)).unwrap();
        checkpoint(&c, &mut a);
        checkpoint(&c, &mut b);
        assert_eq!(a.pending, a_frozen, "nothing accrues after the breach; what was folded stays claimable");
        assert!((2_424_998..=2_425_000).contains(&b.pending), "the remaining holder took the whole tax: {}", b.pending);
        assert_eq!(c.total_tax_collected, 4_000_000, "the intake is monotone and exact");
        assert_eq!(c.retained_float, 120_000, "3% of each fee was held back: 90,000 + 30,000");
        assert_eq!(
            c.total_tax_collected - c.retained_float - c.undistributed_tax,
            3_880_000,
            "and the identity holds: collected − float − waiting is what the index was given"
        );
    }

    /* ═══════════════════════════════════════════════════════════════════════
       §4.6 — THE FLOOR, AND THE ATTACKS TWO EARLIER REVISIONS ALLOWED
       ═══════════════════════════════════════════════════════════════════════
       THERE IS ONE FLOOR — `FLOOR_SOL`, 10 SOL in lamports — AND NATIVE SOL IS
       THE ONLY QUOTE ASSET THAT HAS ONE. A revision of this file carried a
       second constant, `FLOOR_QUOTE` = 900 USDC; it is gone, because a dollar
       figure is a price rather than a policy and no SOL/USD rate can reach a
       transfer hook anyway (constants.rs states both reasons). A launch quoted
       in anything but SOL now has NO floor, which leaves its wall standing
       always — strictly stronger protection than the deleted constant gave.

       The SOL fixture prices one whole token (1e6 micro-tokens, 6 dp) at TWO
       SOL, so a bag of `n` micro-tokens is worth 2,000n lamports and ONE
       MICRO-TOKEN IS 2,000 UNITS OF THE FLOOR'S OWN SCALE. That is what makes
       "just under / exactly at / just over" testable at the lamport.

         · SOL-quoted: 2 SOL (2e9 lamports) against 1 token  →  2,000 lamports
                       a micro-token, floor FLOOR_SOL = 10e9 lamports.

       The SIX-DECIMAL fixture below is not a second floor — nothing with six
       decimals has one. It exists only so the `QuoteHasNoFloor` tests have a
       non-SOL launch to read.

       ⚠️ THE TWO ATTACK TESTS NOW RUN ON THE *SOL* FIXTURE, NOT ON THAT ONE.
       They used to price the launch through `QUOTE_RESERVES`, which
       `former_valuation_usd_e6` reads as a LAMPORT reserve — mixing the two
       fixtures — and then through a "dollar pool" of one lamport per dollar.
       The honest leg came out at $40 BILLION under a comment calling it a
       $40,000 bag, and cleared the $1,000 floor by 40,000,000x. One launch
       pool, one real $90/SOL dollar pool, and a bag sized to the boundary:
       see `FORMER_USD_POOL` and `bag_at_the_former_floor`.                   */

    /// A SOL-quoted launch's reserves: lamports against micro-tokens. The ONLY
    /// launch pool in this module now, the attack fixtures included.
    const SOL_QUOTE_RESERVES: u128 = 2_000_000_000;
    /// A six-decimal-quoted launch's reserves: quote base units against
    /// micro-tokens. No floor is measured against it — every asset but native
    /// SOL is walled outright for having none — so this is purely the shape of a
    /// non-SOL launch for the `QuoteHasNoFloor` tests to read. It is NOT the
    /// former dollar fixture: that pool is `FORMER_USD_POOL`, and conflating the
    /// two is what made the old attack legs pass by seven orders of magnitude.
    const QUOTE_RESERVES: u128 = 2_000_000;
    const TOKEN_RESERVES: u128 = 1_000_000;

    /// The bag, in micro-tokens, this SOL fixture prices at exactly `lamports`.
    fn sol_bag(lamports: u128) -> u64 {
        (lamports / 2_000) as u64
    }

    /// The bag, in micro-tokens, the six-decimal fixture prices at exactly
    /// `units` of the QUOTE ASSET'S base units — $`units`/1e6 if that asset is a
    /// dollar stable. It says nothing about the former dollar VALUATION, which
    /// went through a second pool: see `former_honest` for that number.
    fn e6_bag(units: u128) -> u64 {
        (units / 2) as u64
    }

    /// A SOL-quoted reading: the descriptor is absent, which the venue spells
    /// `NATIVE_QUOTE` with SOL's own 9 decimals.
    fn priced_sol(balance: u64) -> FloorReading {
        floor_decide(
            balance,
            Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES)),
            &NATIVE_QUOTE,
            SOL_DECIMALS,
        )
        .unwrap()
    }

    /// A reading for a launch quoted in `quote`, whose own descriptor claims
    /// `descriptor_decimals`.
    fn priced_quote(balance: u64, quote: Pubkey, descriptor_decimals: u8) -> FloorReading {
        floor_decide(
            balance,
            Some((QUOTE_RESERVES, TOKEN_RESERVES)),
            &quote,
            descriptor_decimals,
        )
        .unwrap()
    }

    /// A quote asset that is NOT native SOL — the shape of a dollar stable, an
    /// equity quote, or a mint of a creator's own. Its IDENTITY IS IRRELEVANT,
    /// which is the point: `floor_for_quote` knows exactly one asset and this is
    /// not it, so every mint that is not `NATIVE_QUOTE` behaves identically.
    fn non_sol_quote() -> Pubkey {
        Pubkey::new_unique()
    }

    // §4.6 — the figure is inclusive: a bag worth exactly the floor is walled.
    #[test]
    fn the_sol_floor_is_inclusive_at_exactly_ten_sol() {
        let r = priced_sol(sol_bag(FLOOR_SOL - 2_000));
        assert_eq!(r.status, FloorStatus::Priced);
        assert_eq!(r.unit, FloorUnit::NativeSol, "lamports, and the answer says so");
        assert_eq!(r.floor, FLOOR_SOL, "the reading carries the floor it was measured against");
        assert_eq!(r.value, FLOOR_SOL - 2_000);
        assert!(!r.walled(), "one micro-token under 10 SOL is below the floor: no wall");

        let r = priced_sol(sol_bag(FLOOR_SOL));
        assert_eq!(r.value, FLOOR_SOL, "10.000000000 SOL exactly");
        assert!(r.walled(), "EXACTLY 10 SOL IS WALLED — the floor is inclusive");

        let r = priced_sol(sol_bag(FLOOR_SOL) + 1);
        assert_eq!(r.value, FLOOR_SOL + 2_000);
        assert!(r.walled(), "and anything above it");

        // Far below and far above, so the comparison is not an accident of the
        // boundary arithmetic.
        assert!(!priced_sol(sol_bag(1_000_000_000)).walled(), "1 SOL is nowhere near the floor");
        assert!(priced_sol(sol_bag(400 * LAMPORTS_PER_SOL)).walled(), "400 SOL is walled");
    }

    /// THE DELETED DOLLAR FLOOR, AND WHY NOTHING REPLACED IT. `FLOOR_QUOTE` =
    /// 900 USDC used to govern a dollar-quoted launch, and a bag below it was
    /// NOT walled. There is no dollar floor now, so a dollar-quoted launch is
    /// walled at EVERY size — including the sizes the old constant let through.
    /// Deleting a floor can only ever make the wall stand more often, because a
    /// floor's one power is to lift it.
    #[test]
    fn a_dollar_quoted_launch_has_no_floor_at_all_and_is_walled_at_every_size() {
        // The former dollar floor was 900e6 base units. A bag just UNDER it was
        // the case that used to escape the wall; it does not any more.
        let just_under = e6_bag(900_000_000 - 2);
        let r = priced_quote(just_under, non_sol_quote(), 6);
        assert_eq!(
            r.status,
            FloorStatus::QuoteHasNoFloor,
            "a six-decimal quote asset has no floor to be under"
        );
        assert_eq!(r.floor, 0, "and the answer does not invent the deleted constant");
        assert_eq!(r.unit, FloorUnit::None);
        assert!(r.walled(), "THE WALL STANDS — where the old dollar floor would have lifted it");

        // Every other size, including the ones the old constant walled anyway.
        for units in [2u128, 1_000_000, 900_000_000, 900_000_002, 40_000_000_000] {
            let r = priced_quote(e6_bag(units), non_sol_quote(), 6);
            assert_eq!(r.status, FloorStatus::QuoteHasNoFloor, "{} base units", units);
            assert!(r.walled(), "{} base units must stay walled", units);
        }

        // And the deleted constant is not reachable through `floor_for_quote`
        // under any spelling of a non-SOL mint: there is one arm.
        assert_eq!(floor_for_quote(&non_sol_quote()), None);
    }

    /// NATIVE SOL IS THE ONLY QUOTE ASSET WITH A FLOOR, and a `Priced` reading
    /// says so in its unit. `FloorUnit` stays even with one floor, because an
    /// IMPLICIT unit is the defect this round removed — and `None` carries a
    /// real distinction: no floor applied is not a floor of zero.
    #[test]
    fn native_sol_is_the_only_quote_asset_with_a_floor() {
        // The one arm, in full: SOL gets the floor, its unit and its scale.
        assert_eq!(
            floor_for_quote(&NATIVE_QUOTE),
            Some((FLOOR_SOL, FloorUnit::NativeSol, SOL_DECIMALS))
        );

        // And a `match` on one compiled constant, reading nothing, answers
        // `None` for every other asset — a dollar stable, an equity quote, a
        // creator's own mint, all identical because none of them is SOL.
        for _ in 0..16 {
            assert_eq!(floor_for_quote(&non_sol_quote()), None);
        }

        // The SAME bag: priced in lamports on the SOL leg, unpriced anywhere
        // else. The unit is stated on both answers rather than inferred.
        let bag = e6_bag(900_000_000);
        let sol = priced_sol(bag);
        assert_eq!(sol.status, FloorStatus::Priced);
        assert_eq!(sol.unit, FloorUnit::NativeSol, "lamports, and the answer says so");
        assert_eq!(sol.value, (bag as u128) * 2_000);
        assert_eq!(sol.floor, FLOOR_SOL);

        let other = priced_quote(bag, non_sol_quote(), 6);
        assert_eq!(other.unit, FloorUnit::None, "no floor applied, and the answer says that too");
        assert!(other.walled());
    }

    /// FLOOR_SOL really is ten whole SOL, in lamports. A silent edit to the one
    /// remaining floor fails here — and so does reintroducing a second one,
    /// because every non-SOL asset must still answer `None`.
    #[test]
    fn the_floor_is_the_number_the_docblock_claims() {
        assert_eq!(FLOOR_SOL, 10 * LAMPORTS_PER_SOL, "10 SOL, in lamports");
        assert_eq!(FLOOR_SOL, 10_000_000_000);
        // The floor is a POLICY IN SOL, so there is no SOL/USD reference left on
        // this path to be stale — the deleted `FLOOR_QUOTE` was 10 SOL at a
        // $90/SOL snapshot, and a snapshot is what disqualified it.
        for dp in [0u8, 6, 8, 9, 18, 255] {
            assert_eq!(
                floor_for_quote(&non_sol_quote()),
                None,
                "a second floor must not come back at any scale ({} dp)",
                dp
            );
        }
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

    /// The former dollar floor, $1,000.00 in micro-dollars. Kept HERE and only
    /// here, beside the arithmetic it belonged to, so the two attacks below
    /// still compare against the number the old path actually used.
    const FORMER_FLOOR_USD_E6: u128 = 1_000_000_000;

    /// ╔══════════════════════════════════════════════════════════════════════╗
    /// ║  THE FIXTURE THE TWO ATTACKS RUN ON, AND WHY IT IS SIZED AT THE      ║
    /// ║  BOUNDARY RATHER THAN SOMEWHERE SAFE                                 ║
    /// ╚══════════════════════════════════════════════════════════════════════╝
    /// ⚠️ A PREVIOUS REVISION OF THIS FIXTURE PASSED BY SEVEN ORDERS OF
    /// MAGNITUDE AND ITS COMMENTS WERE WRONG ABOUT BOTH LEGS. It priced the
    /// launch through `(QUOTE_RESERVES, TOKEN_RESERVES)` — read by
    /// `former_valuation_usd_e6` as a LAMPORT reserve — against a "dollar pool"
    /// of `(1, 1_000_000)`, i.e. ONE LAMPORT FOR ONE DOLLAR, which is SOL at a
    /// billion dollars. The honest leg then came out at 40_000_000_000_000_000
    /// µ$ — FORTY BILLION DOLLARS, 40,000,000x the $1,000 floor it was asserted
    /// to clear — under a comment calling it "a $40,000 bag". An assertion with
    /// 10^7 of slack does not demonstrate a boundary; it cannot distinguish the
    /// attack from an arithmetic error of six decimal places in either
    /// direction.
    ///
    /// So the fixture now uses the SAME launch pool as every other test here
    /// (`SOL_QUOTE_RESERVES` — 2 SOL a whole token, 2,000 lamports a
    /// micro-token) and a REAL SOL/USD pool, and the bag is sized so the honest
    /// valuation lands 80 µ$ — eight hundredths of one cent — over the former
    /// floor. Every figure below is exact under the integer arithmetic in
    /// `former_valuation_usd_e6`, not approximate:
    ///
    ///   bag 5_555_556 µtok  →  11_111_112_000 lamports (11.111112 SOL)
    ///                       →  1_000_000_080 µ$ at $90/SOL  ($1,000.00008)
    ///   bag 5_555_555 µtok  →    999_999_900 µ$             (UNDER the floor)
    ///
    /// One micro-token either side of the floor, so the BEFORE leg's
    /// `>= FORMER_FLOOR_USD_E6` is a real boundary and any drift in the
    /// arithmetic breaks it. The same bag is also only 1.11x over `FLOOR_SOL`,
    /// so the AFTER leg sits near its boundary too.
    ///
    /// The creator-named dollar pool, as a REAL pool rather than an absurd one:
    /// 1 SOL against 90 USDC base units at 6 decimals — $90/SOL, which is
    /// `SOL_USD_POLICY_REFERENCE` in src/lib/launchpad/quoteAssets.ts, the one
    /// SOL/USD anchor recorded anywhere in this repo (and the snapshot the
    /// deleted `FLOOR_QUOTE` was derived from). `(sol_reserves, stable_reserves)`,
    /// in `former_valuation_usd_e6`'s own argument order.
    const FORMER_USD_POOL: (u128, u128) = (1_000_000_000, 90_000_000);

    /// The bag whose HONEST former valuation is 1_000_000_080 µ$ — 80 µ$ over
    /// `FORMER_FLOOR_USD_E6`, the tightest the integer arithmetic allows. One
    /// micro-token less is 999_999_900 µ$ and under the floor;
    /// `the_attack_fixture_sits_on_the_former_floor_to_the_micro_token` asserts
    /// both, so this is a boundary rather than a comfortable margin.
    fn bag_at_the_former_floor() -> u64 {
        5_555_556
    }

    /// The former valuation of `balance` on this fixture, told the truth: the
    /// real 6 for a six-decimal stable, the launch's own SOL pool, and a $90/SOL
    /// dollar pool. The one number both attacks move away from.
    fn former_honest(balance: u64) -> u128 {
        former_valuation_usd_e6(6, balance, (SOL_QUOTE_RESERVES, TOKEN_RESERVES), FORMER_USD_POOL)
    }

    /// The fixture is ON the former floor, to the micro-token — the assertion
    /// the two attack tests' BEFORE legs rest on, made once and exactly rather
    /// than inherited as a `>=` with seven orders of magnitude of slack.
    #[test]
    fn the_attack_fixture_sits_on_the_former_floor_to_the_micro_token() {
        let bag = bag_at_the_former_floor();
        // The intermediate, so a drift in the launch pool is distinguishable
        // from a drift in the dollar pool.
        assert_eq!(
            (bag as u128) * SOL_QUOTE_RESERVES / TOKEN_RESERVES,
            11_111_112_000,
            "11.111112 SOL — 2,000 lamports a micro-token, the fixture every other test here uses"
        );
        assert_eq!(former_honest(bag), 1_000_000_080, "$1,000.00008, exact");
        assert_eq!(
            former_honest(bag) - FORMER_FLOOR_USD_E6,
            80,
            "80 µ$ over the floor: the BEFORE legs clear it by eight hundredths of a cent"
        );
        assert_eq!(former_honest(bag - 1), 999_999_900, "and one micro-token less is UNDER");
        assert!(former_honest(bag - 1) < FORMER_FLOOR_USD_E6);
        // And the SAME bag is just over the floor that replaced it, so the AFTER
        // legs are near their boundary too rather than miles above it.
        let r = priced_sol(bag);
        assert_eq!(r.value, 11_111_112_000, "the one pool, in lamports");
        assert!(r.value > FLOOR_SOL && r.value < 2 * FLOOR_SOL, "1.11x FLOOR_SOL, not 1,000x");
    }

    /// ATTACK 1 — the creator lies about the stable's decimals.
    /// A bag sitting 80 µ$ over the former $1,000 floor, a quote asset that
    /// really has 6 decimals, and a creator who passes 18.
    ///
    /// ⚠️ WHAT THE LIE ACTUALLY DID, CORRECTED. An earlier comment here said it
    /// "divided the valuation by 10^12". It did not: `former_valuation_usd_e6`
    /// rescales THE POOL'S STABLE RESERVE first — `pool_stable / 10^(d-6)` —
    /// so a claimed 18 against a 90_000_000-unit reserve truncates that reserve
    /// to ZERO in integer arithmetic, and the bag then prices at EXACTLY 0 µ$,
    /// not at a 10^12-scaled figure. Strictly worse than described, and the
    /// numbers below assert it exactly rather than paraphrasing it.
    ///
    /// ⚠️ AND THE LIE DOES NOT NEED TO BE LARGE. At this fixture's boundary a
    /// claimed 7 — ONE decimal place, the kind of thing that reads like a typo —
    /// already prices the bag at 100_000_008 µ$, a tenth of the floor, wall off.
    #[test]
    fn attack_lying_about_stable_decimals_can_no_longer_disable_the_wall() {
        let whale = bag_at_the_former_floor();

        // ── BEFORE: the lie worked. Against the real former arithmetic, on a
        //    bag whose honest valuation is 80 µ$ OVER the floor — so what flips
        //    the wall off below is the lie and not the fixture's slack. ──
        let honest = former_honest(whale);
        let lied = former_valuation_usd_e6(18, whale, (SOL_QUOTE_RESERVES, TOKEN_RESERVES), FORMER_USD_POOL);
        assert_eq!(honest, 1_000_000_080, "$1,000.00008 told the truth");
        assert!(
            honest >= FORMER_FLOOR_USD_E6 && honest - FORMER_FLOOR_USD_E6 == 80,
            "over the former floor, and by 80 µ$ — a boundary, not a margin"
        );
        assert_eq!(
            lied, 0,
            "the lie does not scale the valuation, it ANNIHILATES it: 90_000_000 / 10^12 \
             truncates the pool's stable reserve to 0 before the multiply"
        );
        assert!(lied < FORMER_FLOOR_USD_E6, "under the floor, wall off");
        // The MINIMAL lie — one decimal place — is already enough at this
        // boundary. This is the assertion the old 10^7-slack fixture could not
        // make at all, because a 10x error vanished inside its own margin.
        let off_by_one_decimal =
            former_valuation_usd_e6(7, whale, (SOL_QUOTE_RESERVES, TOKEN_RESERVES), FORMER_USD_POOL);
        assert_eq!(off_by_one_decimal, 100_000_008, "a tenth of the honest figure");
        assert!(
            off_by_one_decimal < FORMER_FLOOR_USD_E6,
            "6 -> 7 is the whole attack: one digit, and the wall is off for the life of the launch"
        );

        // ── AFTER, PART 1: the asset the attack was about has NO FLOOR AT ALL.
        //    A six-decimal dollar stable never reaches a decimals check now,
        //    because `floor_for_quote` answers `None` one branch earlier. The
        //    lie has nothing left to lie TO, and the wall stands at every size.
        for claimed in [0u8, 6, 18, 255] {
            let r = priced_quote(whale, non_sol_quote(), claimed);
            assert_eq!(
                r.status,
                FloorStatus::QuoteHasNoFloor,
                "a non-SOL quote has no floor, whatever its descriptor claims ({} dp)",
                claimed
            );
            assert!(r.walled(), "THE WALL STANDS: the lie cannot lift it");
        }

        // ── AFTER, PART 2: there is no decimals ARGUMENT anywhere either, and
        //    the cross-check that replaced it still guards the one leg that has
        //    a floor. The only way to get 18 onto this path is for the LAUNCH'S
        //    OWN descriptor to claim 18 while the PROGRAM'S CONSTANT says a
        //    SOL-quoted launch is counted at `SOL_DECIMALS` — and the two must
        //    agree before the floor is used. 9 IS CHECKED, NOT ASSUMED.
        let lie_on_the_native_leg = |claimed: u8| {
            floor_decide(whale, Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES)), &NATIVE_QUOTE, claimed)
                .unwrap()
        };
        let r = lie_on_the_native_leg(18);
        assert_eq!(r.status, FloorStatus::QuoteDecimalsMismatch, "a disagreement is refused, not resolved");
        assert_eq!(r.value, 0, "and no number is handed out from a refused reading");
        assert_eq!(r.unit, FloorUnit::None, "nor a unit");
        assert!(r.walled(), "THE WALL STANDS: the lie cannot lift it");

        // 0 in the other direction is refused the same way — the old path used
        // it to multiply every bag by 1e6 and wall everyone. So are the two
        // scales that are REAL on other assets: an equity quote's 8 and a
        // stable's 6 are each their own branch, never an assumed 9.
        for claimed in [0u8, 6, 8] {
            let r = lie_on_the_native_leg(claimed);
            assert_eq!(r.status, FloorStatus::QuoteDecimalsMismatch, "{} dp", claimed);
            assert!(r.walled());
        }

        // Told the truth, the new path values the bag off the launch's own
        // reserves alone and the wall binds on its merits. It does NOT agree
        // numerically with `honest` and should not: the former path multiplied
        // through a SECOND pool's ratio (the `creator_named_usd_pool` leg), and
        // deleting that leg is the point — a bag is now worth what this
        // launch's own reserves say and nothing else.
        let r = priced_sol(whale);
        assert_eq!(r.status, FloorStatus::Priced);
        assert_eq!(r.unit, FloorUnit::NativeSol);
        assert_eq!(r.value, (whale as u128) * 2_000, "lamports, from one pool");
        assert_eq!(r.value, 11_111_112_000, "11.111112 SOL");
        assert!(r.walled(), "and over FLOOR_SOL — by 1.11x, not by seven orders of magnitude");
    }

    /// ATTACK 2 — the creator names a hostile pool as the venue's dollar basis.
    /// They `init_pool` a worthless mint of their own, seed it at any ratio
    /// they like, and hand it in as `quote_usd_pool`. The old path believed it.
    ///
    /// ⚠️ THE RATIO DOES NOT HAVE TO BE ABSURD, AND THAT IS THE POINT THE OLD
    /// FIXTURE COULD NOT MAKE. Its honest leg cleared the floor by 40,000,000x,
    /// so only a 10^12 : 1 pool — a pool that prices the bag at exactly 0 — was
    /// visibly hostile. At the real boundary, UNDERSTATING THE POOL'S STABLE
    /// RESERVE BY EIGHT BASE UNITS OUT OF NINETY MILLION (0.0000089%) is already
    /// enough to put the bag under the floor and switch the wall off. Both are
    /// asserted below, the imperceptible one first.
    #[test]
    fn attack_naming_a_hostile_usd_pool_can_no_longer_disable_the_wall() {
        let whale = bag_at_the_former_floor();

        // ── BEFORE: the creator chose the pool, so they chose the valuation. ──
        let real = former_honest(whale);
        assert_eq!(real, 1_000_000_080, "told the truth: 80 µ$ over the floor");
        assert!(real >= FORMER_FLOOR_USD_E6);

        // The MINIMAL hostile pool: the same 1 SOL, eight stable base units
        // short of honest. Nothing about it looks seeded or worthless.
        let barely = former_valuation_usd_e6(
            6,
            whale,
            (SOL_QUOTE_RESERVES, TOKEN_RESERVES),
            (1_000_000_000, 90_000_000 - 8),
        );
        assert_eq!(barely, 999_999_991, "eight base units of understatement, exact");
        assert!(
            barely < FORMER_FLOOR_USD_E6,
            "and that is the wall off — a 0.0000089% lie about a pool the creator seeded"
        );

        // And the extreme, which is what the old fixture demonstrated: a pool
        // seeded 1e12 : 1 priced the bag at EXACTLY nothing.
        let hostile = former_valuation_usd_e6(
            6,
            whale,
            (SOL_QUOTE_RESERVES, TOKEN_RESERVES),
            (1_000_000_000_000, 1),
        );
        assert_eq!(hostile, 0, "exactly zero, by integer truncation — not merely 'approximately nothing'");
        assert!(
            hostile < FORMER_FLOOR_USD_E6,
            "the former path priced the whale at {} µ$ off a pool the creator seeded — wall off",
            hostile
        );

        // ── AFTER: there is no second pool on the path AT ALL, and no registry
        //    to name one into. The only reserves the floor reads are this
        //    launch's own, and the floor itself is a compiled constant. A
        //    creator's own mint — the "stable" side of their hostile pool —
        //    simply has no floor.
        let creators_own_mint = Pubkey::new_unique();
        let r = priced_quote(whale, creators_own_mint, 6);
        assert_eq!(r.status, FloorStatus::QuoteHasNoFloor, "an unknown asset has no floor");
        assert_eq!(r.value, 0);
        assert!(r.walled(), "THE WALL STANDS");

        // Nor can they get there by registering it: THERE IS NOWHERE TO
        // REGISTER. `floor_for_quote` reads no account — it is one comparison
        // against one compiled constant, so the set of assets with a floor is
        // fixed at build time, and it has exactly one member, for the creator,
        // the venue and the venue's authority alike.
        assert_eq!(floor_for_quote(&creators_own_mint), None);
    }

    /// NATIVE SOL IS NO LONGER REFUSED, AND THAT IS THE CHANGE THIS ROUND MADE.
    /// Under the registry it answered `QuoteNotStable` — SOL is not a dollar and
    /// nothing could name it one — so §4.6's wall was unliftable on every
    /// SOL-quoted launch, which is every launch that exists. `FLOOR_SOL` is the
    /// floor it was missing, and the wall now binds on the bag's merits.
    #[test]
    fn a_sol_quoted_launch_now_has_a_floor_instead_of_a_permanent_refusal() {
        let r = priced_sol(sol_bag(400 * LAMPORTS_PER_SOL));
        assert_eq!(r.status, FloorStatus::Priced, "a SOL-quoted launch is priceable now");
        assert!(r.walled(), "and a 400 SOL bag is over the floor");

        // The sub-floor direction is the one the floor exists for: a small bag
        // clips out in one movement rather than being walled by a refusal.
        let r = priced_sol(sol_bag(LAMPORTS_PER_SOL));
        assert_eq!(r.status, FloorStatus::Priced);
        assert!(!r.walled(), "a 1 SOL bag is under the floor: no wall");
    }

    /// A NON-SOL QUOTE CANNOT LIFT THE WALL — the founder's "empty means no
    /// wall can be lifted, which is the loud refusal, not a silent disable",
    /// now that "empty" is "not native SOL".
    ///
    /// This is EVERY non-SOL launch, not a corner: `FLOOR_SOL` is the only
    /// floor, so a USDC-quoted launch, a stock-paired launch and a launch quoted
    /// in a creator's own mint all land here together. The 9-decimal non-SOL
    /// quote asset the chain admits today (`init_quote_config` requires 9) is
    /// this branch too, and so is the 6-decimal stable it does not yet admit.
    #[test]
    fn a_non_sol_quote_asset_can_never_lift_the_wall_at_any_size() {
        for descriptor_decimals in [0u8, 6, 8, 9, 18, 255] {
            for bag in [1u64, e6_bag(1_000_000), bag_at_the_former_floor(), u64::MAX / 4] {
                let r = priced_quote(bag, non_sol_quote(), descriptor_decimals);
                assert_eq!(
                    r.status,
                    FloorStatus::QuoteHasNoFloor,
                    "{} dp, bag {}",
                    descriptor_decimals,
                    bag
                );
                assert_eq!(r.unit, FloorUnit::None);
                assert_eq!(r.floor, 0, "no floor was applied, and the answer does not invent one");
                assert!(r.walled(), "A NON-SOL QUOTE LEAVES THE WALL STANDING, at every size");
            }
        }
        // And it refuses by its OWN name, not as an ordinary wall hit.
        assert!(format!("{:?}", floor_refusal(FloorStatus::QuoteHasNoFloor))
            .contains("FloorQuoteHasNoFloor"));
    }

    /* ── EVERY PATH WHERE A FLOOR CANNOT BE COMPUTED ──────────────────────── */

    #[test]
    fn every_path_without_a_usable_floor_is_named_and_leaves_the_wall_standing() {
        let bag = bag_at_the_former_floor();

        // The venue has nothing to read: no pool, no curve reserves. On a
        // non-SOL quote as well as on SOL, because this branch is BEFORE the
        // floor is chosen — an unseeded venue is `NoVenueReserves` and not
        // `QuoteHasNoFloor`, so the refusal still names the fact that is missing.
        for (quote, dp) in [(NATIVE_QUOTE, SOL_DECIMALS), (non_sol_quote(), 6)] {
            for reserves in [None, Some((0u128, 1u128)), Some((1u128, 0u128))] {
                let r = floor_decide(bag, reserves, &quote, dp).unwrap();
                assert_eq!(r.status, FloorStatus::NoVenueReserves, "{:?} {:?}", quote, reserves);
                assert_eq!(r.value, 0);
                assert_eq!(r.floor, 0);
                assert!(r.walled());
            }
        }

        // The quote asset has no floor constant — the branch that replaced both
        // "no stable set" and "not a registered stable", and that now catches
        // every asset but SOL. There is no account to be missing any more, so
        // they collapse into one honest status.
        let r = priced_quote(bag, non_sol_quote(), 6);
        assert_eq!(r.status, FloorStatus::QuoteHasNoFloor);
        assert!(r.walled());

        // The quote IS native SOL — the one leg with a floor — but its own
        // descriptor disagrees on the scale: refused rather than valued off by a
        // power of ten. 6 and 8 are in this list because they are the scales
        // real quote assets carry (stables and equities); neither is ever
        // treated as SOL's 9.
        for wrong in [0u8, 5, 6, 7, 8, 10, 18, 255] {
            let r = floor_decide(bag, Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES)), &NATIVE_QUOTE, wrong)
                .unwrap();
            assert_eq!(r.status, FloorStatus::QuoteDecimalsMismatch, "{} dp", wrong);
            assert_eq!(r.floor, 0, "a refused reading hands out no floor");
            assert!(r.walled());
        }

        // An empty bag: nothing to value, with or without a floor. It reaches
        // the wall only when a wallet with no tracked balance moves tokens out
        // at all, which is a desynced row, and walling that is the safe
        // direction — but it is NOT a 10 SOL wall hit, and it has its own named
        // error now. `an_empty_tracked_row_refuses_by_its_own_name_not_as_a_ten_
        // sol_wall_hit` executes the whole reachable chain that gets here.
        for (quote, dp, reserves) in [
            (NATIVE_QUOTE, SOL_DECIMALS, (SOL_QUOTE_RESERVES, TOKEN_RESERVES)),
            (non_sol_quote(), 6, (QUOTE_RESERVES, TOKEN_RESERVES)),
        ] {
            let r = floor_decide(0, Some(reserves), &quote, dp).unwrap();
            assert_eq!(r.status, FloorStatus::EmptyBag);
            assert_eq!(r.value, 0);
            assert_eq!(r.unit, FloorUnit::None);
            // ⚠️ AND IT IS WALLED, ASSERTED RATHER THAN LEFT TO `0 >= 0`.
            // Nothing in this module used to assert this for `EmptyBag`, and a
            // mutation run found why that mattered: an `unpriced` reading
            // carries value 0 AND floor 0, so a `walled()` that deliberately
            // excluded `EmptyBag` still answered true through the `value >=
            // floor` clause. The outcome is now pinned directly.
            assert!(r.walled(), "an empty bag leaves the wall STANDING");
        }
        // The same with no reserves at all, so the empty-bag branch is shown to
        // be reached BEFORE the venue is consulted rather than masked by
        // `NoVenueReserves`.
        let r = floor_decide(0, None, &NATIVE_QUOTE, SOL_DECIMALS).unwrap();
        assert_eq!(r.status, FloorStatus::EmptyBag, "the bag is tested before the venue");
        assert!(r.walled());
    }

    /// ⚠️ THE REACHABLE MISLEADING REFUSAL, EXECUTED. A wallet whose row tracks
    /// ZERO while tokens move out of it reaches the wall and used to be refused
    /// with `HardWall`, whose message says "while the bag is worth 10 SOL or
    /// more". For a row the program tracks at zero that message is simply false.
    ///
    /// The chain is NOT hypothetical, and every step is in this crate:
    ///   1. `enroll` requires the enrolled wallet's own signature, so the row
    ///      below is one the WALLET opened. ⚠️ STEP 1 USED TO READ "`enroll` is
    ///      permissionless — `payer: Signer`, `owner: UncheckedAccount`, 'Anyone
    ///      may enroll any wallet'", and step 2 "by anyone, for the price of the
    ///      rent". It was true: this row could be opened on a FUNDED STRANGER'S
    ///      WALLET, and the refusal below was then that wallet's permanent
    ///      condition. `owner` is a `Signer` now, which is the only reason this
    ///      is a wallet's own doing; the way back is pinned by
    ///      `the_griefed_row_a_stranger_could_open_is_repaired_by_resync`.
    ///      Nothing about the refusal itself changed, and nothing should: an
    ///      empty tracked row still refuses by its own name.
    ///   2. Its `owner_token` is `Option<...>`, and omitting it takes the
    ///      balance from `.unwrap_or(0)`. A wallet that ALREADY HOLDS TOKENS is
    ///      therefore tracked at 0.
    ///   3. On that wallet's first movement out `last_outflow_at == 0`, so
    ///      `throttle_core` sets `window_base = balance_before = 0`.
    ///   4. 20% of zero is zero, so ANY non-zero outflow is over the wall and
    ///      the floor is consulted with `balance_before == 0`.
    ///   5. `floor_reading`'s empty-bag short-circuit and `floor_decide`'s first
    ///      branch both answer `EmptyBag`, which `walled()` treats as standing.
    ///
    /// This test runs 3, 4 and 5 for real — the actual `throttle_core` with a
    /// base of zero, the actual `floor_decide`, the actual `floor_refusal` — so
    /// the path is demonstrated rather than read off the source.
    #[test]
    fn an_empty_tracked_row_refuses_by_its_own_name_not_as_a_ten_sol_wall_hit() {
        let (mut c, mut h) = (config(), holder(&config(), 0));
        assert_eq!(h.tracked_balance, 0, "step 2: `enroll` without `owner_token`");
        assert_eq!(h.last_outflow_at, 0, "step 3: no outflow yet");

        let mut consulted_with = None;
        let e = throttle_core(&mut c, &mut h, 1, T0, |balance_before| {
            consulted_with = Some(balance_before);
            // Step 5, through the real decision function. Reserves are present
            // and the quote is SOL with the right scale: NOTHING about the floor
            // is broken here — it is the BAG that is empty.
            let r = floor_decide(
                balance_before,
                Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES)),
                &NATIVE_QUOTE,
                SOL_DECIMALS,
            )
            .unwrap();
            assert_eq!(r.status, FloorStatus::EmptyBag);
            Ok((r.walled(), r.status))
        })
        .expect_err("an outflow of 1 against a window base of 0 is over the wall and must refuse");

        assert_eq!(consulted_with, Some(0), "step 4: the floor was asked about an EMPTY bag");
        assert_eq!(h.window_base, 0, "step 3: the window base is the tracked balance, which is 0");
        let msg = format!("{:?}", e);
        assert!(msg.contains("FloorEmptyBag"), "the refusal must name the empty row: {}", msg);
        assert!(
            !msg.contains("HardWall"),
            "AND MUST NOT CLAIM A 10 SOL BAG. `HardWall`'s message is \
             'while the bag is worth 10 SOL or more', which is false here: {}",
            msg
        );
        assert_eq!(
            c.floor_status,
            FloorStatus::EmptyBag as u8,
            "and the reason is stamped, like every other consulted status"
        );
        // The message HardWall would have given, so the falsehood this test
        // prevents is recorded rather than described.
        assert!(
            format!("{:?}", floor_refusal(FloorStatus::Priced)).contains("10 SOL or more"),
            "HardWall still carries the 10 SOL claim — which is why EmptyBag must not borrow it"
        );
    }

    /// ⚠️ THE GRIEF, AND THE WAY BACK FROM IT — the arithmetic half of the
    /// `Enroll.owner` signer gate. Until that gate landed a stranger could
    /// enroll a FUNDED wallet without its token account and leave it with the
    /// row this test starts from: `tracked_balance == 0` against a real bag of
    /// `BASE`. The victim's whole position was then unsellable, one unit at a
    /// time, with `FloorEmptyBag` — and it did not heal, because nothing in the
    /// crate re-read the chain.
    ///
    /// Nobody can open that row for somebody else any more. This test pins the
    /// OTHER half of the fix — that a row in that state is now REPAIRABLE, by
    /// the wallet, with no loss and no appeal to anybody's authority — because a
    /// wallet can still reach it on its own (enrolling against an empty account
    /// while holding in another), and because `FloorEmptyBag`'s message now
    /// promises exactly this and must not be able to lie about it again.
    #[test]
    fn the_griefed_row_a_stranger_could_open_is_repaired_by_resync() {
        let (mut c, mut h) = (config(), holder(&config(), 0));
        // The row a third party could write: zero tracked, while the wallet
        // holds BASE on chain. `eligible_supply` never counted it either.
        c.eligible_supply = 0;
        let (c0, h0) = (c.clone(), h.clone());

        // BEFORE: the wall binds on the FIRST unit out, at any bag size, and
        // the refusal is the empty-row one — through the real `floor_decide`,
        // with reserves present and the quote SOL at the right scale, so
        // nothing about the FLOOR is broken here. It is the row.
        let e = throttle_core(&mut c, &mut h, 1, T0, |b| {
            let r = floor_decide(b, Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES)), &NATIVE_QUOTE, SOL_DECIMALS)
                .unwrap();
            Ok((r.walled(), r.status))
        })
        .expect_err("the griefed row refuses every outflow");
        assert!(format!("{:?}", e).contains("FloorEmptyBag"), "{:?}", e);
        assert_eq!(h.window_base, 0, "the base came from the row, and the row said zero");
        // `throttle_core` stamps the clock BEFORE it refuses, so the state it
        // leaves behind is only ever seen by a caller that commits it — and an
        // erroring instruction persists nothing. Restored here for the same
        // reason `movement` restores: the victim walks up to the wall as often
        // as it likes and changes nothing by doing so.
        assert_eq!(h.last_outflow_at, T0, "stamped, and then discarded with the rest");
        c = c0;
        h = h0;

        // THE REPAIR: the wallet passes the token account it actually holds in.
        resync_core(&mut c, &mut h, BASE).unwrap();
        assert_eq!(h.tracked_balance, BASE, "the row is on the real balance");
        assert_eq!(c.eligible_supply, BASE, "and the bag joins the eligible supply it was never counted in");

        // AFTER: the victim is not walled. The window opens on the REAL bag, so
        // the full 20% goes through — and the wall is still a wall at 20% + 1,
        // which is the proof the repair restored the rule rather than removing it.
        assert!(out(&mut c, &mut h, pct(BASE, HARD_WALL_BPS), 0), "20% of the real bag goes through");
        assert_eq!(h.window_base, BASE, "§4.1's base is the real balance, as the spec says it is");
        assert!(!out(&mut c, &mut h, 1, 1), "and one unit past 20% still refuses");
    }

    /// ⚠️ THE SECOND OUTCOME OF A ZERO-BASE ROW, AND THE ONE NO REPAIR REACHES —
    /// which is why `Enroll.owner`'s signature is the fix and `resync` is only
    /// the way back from what a wallet does to itself.
    ///
    /// BELOW THE FLOOR THE WALL LIFTS (§4.6), so a zero-base row is not refused
    /// at all: `throttle_core` runs on to the soft line, where any outflow is
    /// more than 5% of zero, and the wallet is PERMANENTLY disqualified from
    /// reflections (§3 — per wallet, no path back, not by time and not by a
    /// rebuy). `resync` deliberately does not clear that flag, because clearing
    /// it would be the path back §3 says does not exist. So while a third party
    /// could open the row, a third party could end a sub-floor wallet's
    /// reflections outright, with one transaction and no way to undo it.
    #[test]
    fn a_zero_base_row_below_the_floor_is_not_walled_but_is_disqualified_by_its_first_outflow() {
        let (mut c, mut h) = (config(), holder(&config(), 0));
        c.eligible_supply = 0;
        // The floor lifts the wall: the outflow SUCCEEDS.
        assert!(out_unwalled(&mut c, &mut h, 1, 0), "below the floor nothing is walled, zero base included");
        assert!(h.disqualified, "but one unit is over 5% of a zero base, and the line is permanent");

        // And the repair cannot undo it — only put the row back on the bag, so
        // that the WALL measures the wallet honestly from here on.
        resync_core(&mut c, &mut h, BASE).unwrap();
        assert!(h.disqualified, "resync is not an escape from the soft line");
        assert_eq!(c.eligible_supply, 0, "and the disqualified bag does not re-enter the pool");
    }

    /// A resync is NOT a window reset, and this is the test that would fail if
    /// it ever became one. Zeroing `last_outflow_at` would hand a capped wallet
    /// a fresh 20% on demand — the throttle's whole purpose, undone by a repair.
    #[test]
    fn resync_leaves_the_live_window_alone_so_it_is_never_a_fresh_twenty_percent() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        assert!(out(&mut c, &mut h, pct(BASE, HARD_WALL_BPS), 0), "the window opens and takes its whole 20%");
        let (base, outflow, anchored) = (h.window_base, h.window_outflow, h.last_outflow_at);
        assert!(!out(&mut c, &mut h, 1, H), "capped: one more unit refuses");

        // The wallet resyncs mid-window — truthfully: it holds 20% less now.
        let held = h.tracked_balance;
        resync_core(&mut c, &mut h, held).unwrap();
        assert_eq!((h.window_base, h.window_outflow, h.last_outflow_at), (base, outflow, anchored),
            "the window is untouched: base, running total and clock all stand");
        assert!(!out(&mut c, &mut h, 1, H), "so the cap still binds after the resync");
        // And the next window — 24 h after the last outflow — reads the row the
        // resync left, which is the only place a resync is allowed to show up.
        let standing = h.tracked_balance;
        assert!(out(&mut c, &mut h, pct(standing, HARD_WALL_BPS), H + WINDOW_SECONDS),
            "a fresh window takes 20% of the bag as it then stands");
    }

    /// Reflections are folded at the OLD balance first, so a resync pays
    /// nothing retroactively — the same rule `enroll` states for a row's birth
    /// (`acc_paid` starts at the current index). A resync that skipped the
    /// checkpoint would pay the whole accrued index over the NEW balance, which
    /// on a repair from zero is the difference between "nothing" and
    /// "everything the pool ever earned".
    #[test]
    fn resync_folds_at_the_old_balance_and_accrues_on_the_new_one() {
        let (mut c, mut h) = (config(), holder(&config(), BASE / 2));
        c.eligible_supply = BASE / 2;
        // One unit of index per tracked unit.
        c.acc_per_share = ACC_PRECISION;
        resync_core(&mut c, &mut h, BASE).unwrap();
        assert_eq!(h.pending, BASE / 2, "folded at the OLD balance, not the new one");
        assert_eq!(h.acc_paid, c.acc_per_share, "and the row is stamped at the index it was paid to");
        assert_eq!(c.eligible_supply, BASE, "the supply moves by the delta, not by the new balance");

        // The next unit of index accrues on the new balance.
        c.acc_per_share += ACC_PRECISION;
        checkpoint(&c, &mut h);
        assert_eq!(h.pending, BASE / 2 + BASE, "from here on the new balance is what earns");
    }

    /// A disqualified row can still be resynced — it must be, because the hard
    /// wall binds a disqualified wallet too (§4.3) and the wall needs a truthful
    /// base — but it does NOT come back into the eligible supply. The soft line
    /// is permanent with no path back (§3), and a repair that re-admitted the
    /// bag would be that path.
    #[test]
    fn resync_does_not_readmit_a_disqualified_row_to_the_eligible_supply() {
        let (mut c, mut h) = (config(), holder(&config(), BASE));
        // Over the line: the bag leaves eligibility, the sale goes through.
        assert!(out(&mut c, &mut h, pct(BASE, SOFT_LINE_BPS) + 1, 0));
        assert!(h.disqualified);
        let supply = c.eligible_supply;

        resync_core(&mut c, &mut h, BASE).unwrap();
        assert_eq!(h.tracked_balance, BASE, "the row tracks the real bag, for the wall's sake");
        assert_eq!(c.eligible_supply, supply, "and the disqualified bag stays out of the pool");
        assert_eq!(h.pending, 0, "a disqualified row earns nothing new, so nothing folded");
        // The wall still measures it, on the resynced base, in the next window.
        assert!(out(&mut c, &mut h, pct(BASE, HARD_WALL_BPS), WINDOW_SECONDS));
        assert!(!out(&mut c, &mut h, 1, WINDOW_SECONDS), "disqualified is not unwalled");
    }

    /// ⚠️ AN ABSENT QUOTE DESCRIPTOR GRANTS THE 10 SOL FLOOR, AND THE DECIMALS
    /// CROSS-CHECK CANNOT SEE IT. `floor_reading` maps a missing descriptor to
    /// `(NATIVE_QUOTE, SOL_DECIMALS)`, so by the time `floor_decide` compares
    /// the descriptor's scale against the expected one it is comparing 9 with 9.
    /// The check passes BY CONSTRUCTION; it guards a descriptor that exists and
    /// lies, never one that is not there.
    ///
    /// What makes the grant correct is an ordering invariant in TWO OTHER
    /// CRATES — `init_quote_config`'s `QuoteConfigTooLate`, `init_pool_quote`'s
    /// `!graduated` plus empty-pool gate, and the absence of a close path on
    /// either descriptor — pinned from outside by
    /// scripts/verify-quote-registry.ts § 12, because nothing in this crate can
    /// observe it. This test is the arithmetic half: it shows the misvaluation
    /// that invariant is the only thing standing between.
    #[test]
    fn absent_descriptor_default_is_pinned_by_the_venue_ordering_invariant_not_by_the_decimals_check()
    {
        // A six-decimal-quoted launch whose reserves hold 11_111_112_000 of the
        // QUOTE asset's base units — 11,111.112 USDC, a ~$11k pool side.
        let bag = bag_at_the_former_floor();
        let reserves = Some((SOL_QUOTE_RESERVES, TOKEN_RESERVES));

        // WITH the descriptor: refused, because a 6dp asset has no floor.
        let honest = floor_decide(bag, reserves, &non_sol_quote(), 6).unwrap();
        assert_eq!(honest.status, FloorStatus::QuoteHasNoFloor);
        assert!(honest.walled(), "a quote asset with no floor is walled at every size");

        // WITHOUT it: `floor_reading` substitutes `(NATIVE_QUOTE, SOL_DECIMALS)`
        // — this is that substitution, spelled out — and the SAME reserves are
        // now read as lamports.
        let fabricated = floor_decide(bag, reserves, &NATIVE_QUOTE, SOL_DECIMALS).unwrap();
        assert_eq!(
            fabricated.status,
            FloorStatus::Priced,
            "THE DECIMALS CROSS-CHECK PASSED: with the descriptor absent the default IS 9, \
             so `quote_decimals != expect_decimals` compares 9 against 9 and lets it through"
        );
        assert_eq!(fabricated.unit, FloorUnit::NativeSol, "and the floor APPLIES");
        assert_eq!(fabricated.floor, FLOOR_SOL);

        // On this bag the fabricated reading happens to land ABOVE the floor, so
        // it is walled anyway — which is exactly why the hazard is invisible to
        // a test that only checks `walled()`. The defect is that a floor was
        // APPLIED to an asset that has none, so bag size now decides the wall.
        assert!(fabricated.walled());
        // One thousandth of the bag: 11_111_112 "lamports", 0.011 SOL. Under the
        // floor, so the wall LIFTS — on a launch that is not SOL-denominated and
        // whose real wall must never lift at any size.
        let small = floor_decide(bag / 1_000, reserves, &NATIVE_QUOTE, SOL_DECIMALS).unwrap();
        assert_eq!(small.status, FloorStatus::Priced);
        assert!(
            !small.walled(),
            "THE WALL IS OFF. A missing descriptor on a non-SOL launch lifts §4.6's wall for \
             any bag the quote asset's base units price under 10e9 — the permissive direction, \
             which no other test in this crate exercises."
        );
        // And the honest reading of the same bag is walled, so the two differ in
        // OUTCOME and not merely in status: the default is load-bearing.
        assert!(floor_decide(bag / 1_000, reserves, &non_sol_quote(), 6).unwrap().walled());

        // THE CROSS-CHECK'S REAL SCOPE, for contrast: a descriptor that EXISTS
        // and claims anything but 9 is refused. That is the whole of what it
        // does, and it is not this hazard.
        for claimed in [0u8, 6, 8, 18, 255] {
            let r = floor_decide(bag, reserves, &NATIVE_QUOTE, claimed).unwrap();
            assert_eq!(r.status, FloorStatus::QuoteDecimalsMismatch, "{} dp", claimed);
        }
    }

    /// Each unusable status refuses with its OWN error, so a caller is told
    /// which fact was missing rather than being handed a generic wall hit.
    #[test]
    fn a_refusal_names_the_reason_rather_than_reading_as_an_ordinary_wall_hit() {
        let named = [
            // `EmptyBag` is FIRST because it is the one that used to fall through
            // a `_ =>` arm into `HardWall`'s "worth 10 SOL or more" message.
            (FloorStatus::EmptyBag, BagworkError::FloorEmptyBag),
            (FloorStatus::NoVenueReserves, BagworkError::FloorNoVenueReserves),
            (FloorStatus::QuoteHasNoFloor, BagworkError::FloorQuoteHasNoFloor),
            (FloorStatus::QuoteDecimalsMismatch, BagworkError::FloorQuoteDecimalsMismatch),
            (FloorStatus::Unconsulted, BagworkError::FloorUnconsulted),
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

        // ⚠️ AND THE MAPPING IS INJECTIVE OVER EVERY STATUS, which is the
        // property the `_ =>` arm broke: two statuses sharing one error is one
        // of them wearing the other's message. `floor_refusal`'s match is
        // exhaustive, so adding a `FloorStatus` fails to COMPILE until it has
        // its own arm; this asserts that the arms are also distinct.
        let all = [
            FloorStatus::Priced,
            FloorStatus::EmptyBag,
            FloorStatus::NoVenueReserves,
            FloorStatus::QuoteHasNoFloor,
            FloorStatus::QuoteDecimalsMismatch,
            FloorStatus::Unconsulted,
        ];
        for (i, a) in all.iter().enumerate() {
            for b in &all[i + 1..] {
                assert_ne!(
                    format!("{:?}", floor_refusal(*a)),
                    format!("{:?}", floor_refusal(*b)),
                    "{:?} and {:?} refuse with the SAME error, so one of them is \
                     reporting the other's reason",
                    a,
                    b
                );
            }
        }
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
            Ok((true, FloorStatus::QuoteHasNoFloor))
        })
        .expect_err("an unpriceable bag over the wall must be refused");
        assert!(
            format!("{:?}", e).contains("FloorQuoteHasNoFloor"),
            "the refusal must name the reason: {:?}",
            e
        );
        assert_eq!(
            c2.floor_status,
            FloorStatus::QuoteHasNoFloor as u8,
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
            FloorStatus::QuoteHasNoFloor,
            FloorStatus::QuoteDecimalsMismatch,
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
        // `FloorUnit` is stored nowhere, but it rides the same IDL and the same
        // rule keeps it readable beside the status. `Usdc = 2` was deleted with
        // the dollar floor; the two survivors must stay 0 and 1.
        for u in [FloorUnit::None, FloorUnit::NativeSol] {
            let encoded = u.try_to_vec().unwrap();
            assert_eq!(encoded.len(), 1);
            assert_eq!(encoded[0], u as u8, "{:?} drifted", u);
        }
    }

    /// Overflow on the floor's multiply is an ERROR, not a wrap — and an error
    /// in the hook reverts the transfer, which is the walled direction.
    #[test]
    fn an_overflowing_valuation_errors_rather_than_wrapping_under_the_floor() {
        let r = floor_decide(u64::MAX, Some((u128::MAX, 1)), &NATIVE_QUOTE, SOL_DECIMALS);
        assert!(
            r.is_err(),
            "u64::MAX x u128::MAX must not wrap into a sub-floor valuation"
        );

        // A non-SOL quote never reaches the multiply at all: it is refused one
        // branch earlier for having no floor, which is also walled. So the
        // overflow guard has exactly one leg to guard, and this is it.
        let r = floor_decide(u64::MAX, Some((u128::MAX, 1)), &non_sol_quote(), 6).unwrap();
        assert_eq!(r.status, FloorStatus::QuoteHasNoFloor);
        assert!(r.walled());
    }

    /// A value too large for `u64` SATURATES in the IDL answer rather than
    /// wrapping — a bag reported as enormous is the walled direction, and the
    /// wall itself was already decided in `u128` before the narrowing.
    #[test]
    fn the_idl_answer_saturates_rather_than_wrapping() {
        let huge = FloorReading {
            value: (u64::MAX as u128) + 1,
            floor: FLOOR_SOL,
            unit: FloorUnit::NativeSol,
            status: FloorStatus::Priced,
        };
        assert!(huge.walled(), "the wall is decided in u128, before any narrowing");
        assert_eq!(huge.quote().value, u64::MAX, "and the narrowed answer saturates");
        assert_eq!(huge.quote().floor, FLOOR_SOL as u64);
    }

    #[test]
    fn income_with_nobody_eligible_waits_for_the_next_holder() {
        let mut c = config();
        c.eligible_supply = 0;
        take_income(&mut c, &fee_of(500)).unwrap();
        // 485 of the 500 waits: the other 15 is the hold-back, and ONLY the
        // distributable part is ever parked here.
        assert_eq!(c.undistributed_tax, 485, "a tax with no eligible recipient waits");
        assert_eq!(c.retained_float, 15, "the tax-on-the-tax never waits — it stays");
        assert_eq!(c.acc_per_share, 0);
        let mut b = holder(&c, BASE);
        c.eligible_supply = BASE;
        take_income(&mut c, &fee_of(500)).unwrap();
        checkpoint(&c, &mut b);
        assert!((969..=970).contains(&b.pending), "the waiting tax reached the next eligible holder: {}", b.pending);
        assert_eq!(c.undistributed_tax, 0);
        assert_eq!(c.retained_float, 30);
    }

    /* ═══════════════════════════════════════════════════════════════════════
       THE GROSS-UP FLOAT — why the vault now holds more than it owes
       ═══════════════════════════════════════════════════════════════════════
       The accumulator vault pays reflections IN THE TAXED MINT, so the mint
       taxes its own payouts and `claim_reflections` must withdraw
       `grossup(owed)` to land `owed`. Crediting the WHOLE withheld fee to the
       index made the vault hold exactly what it owed and not one unit more, so
       `grossup` overdrew for any wallet whose share exceeded `1 − rate`.
       Token-2022 refuses at its own debit check — BEFORE it computes the fee
       and BEFORE it resolves this hook — so it presented as a bare 0x1.

       `take_income` now credits `fee − fee_on_fee` and leaves `fee_on_fee`
       behind. These specs prove that makes the gross-up fit, in units, for
       EVERY holder share and EVERY admissible rate — not by assertion in a
       comment. They are stated for the UNCAPPED schedule because that is the
       only schedule `initialize` admits; see `schedule`. */

    #[test]
    fn the_sole_holder_claim_that_fails_today_now_fits_and_the_old_credit_is_why() {
        let f = schedule(MAX_TAX_BPS);
        let mut c = config();
        // One taxed transfer of the fixture's whole supply, harvested.
        let w = withheld(&f, BASE);
        let vault = w.total;
        assert_eq!((w.total, w.fee_on_fee, w.distributable()), (30_000_000, 900_000, 29_100_000));

        // THE DEFECT, in units. Under the old rule the sole holder was owed the
        // vault's entire balance, and the smallest gross that nets that is
        // strictly larger — so the withdrawal could not be funded, ever.
        assert!(
            grossup(&f, w.total) > vault,
            "crediting the whole fee owes {} but only {} is there to pay it",
            grossup(&f, w.total),
            vault
        );

        // THE FIX. Credit the distributable part and the gross-up fits exactly.
        take_income(&mut c, &w).unwrap();
        let due = owed(&c, BASE);
        // The sole holder is owed the whole distributable part, less the index's
        // own 2^-64 flooring — one unit here, and always in the VAULT'S favour,
        // which is the direction that keeps the invariant.
        assert_eq!(due, w.distributable() - 1, "the sole holder is owed the distributable part bar the dust");
        assert!(due <= w.distributable(), "flooring can only ever leave more behind");
        assert_eq!(grossup(&f, due), 29_999_999, "and the gross-up fits the vault, with a unit to spare");
        assert!(grossup(&f, due) <= vault);
        assert_eq!(c.retained_float, w.fee_on_fee, "the held-back sliver is named on chain");
        assert_eq!(c.total_tax_collected, w.total, "the whole fee is still counted as collected");
    }

    #[test]
    fn the_measured_validator_boundary_was_the_old_accountings_boundary_at_one_minus_the_rate() {
        let f = schedule(MAX_TAX_BPS);
        let vault = withheld(&f, BASE).total;
        // Under the old rule a wallet's owed share WAS its share of the vault.
        let old_owed = |ppm: u128| (vault as u128 * ppm / 1_000_000) as u64;
        assert!(grossup(&f, old_owed(974_032)) > vault, "97.4032% of the pot failed on the validator");
        assert!(grossup(&f, old_owed(966_696)) <= vault, "96.6696% succeeded on the validator");
        // And the crossing is exactly `1 − rate`, which is what makes the
        // measurement a consequence of the accounting rather than a coincidence.
        assert!(grossup(&f, old_owed(970_000)) <= vault, "97% is the last share that fits");
        assert!(grossup(&f, old_owed(970_001)) > vault, "and one part-per-million past it does not");
    }

    /// EXHAUSTIVE: every rate `initialize` admits × every holder share, to the
    /// basis point. 301 × 10,001 = 3,011,301 cases, including share 0 and the
    /// sole-holder case at 100% — which fails on every one of the 301 rates
    /// under the old rule.
    #[test]
    fn the_grossup_always_fits_for_every_share_and_every_rate() {
        // ⚠️ THE COVERAGE IS ASSERTED, NOT CLAIMED. A loop bound that silently
        // collapsed (an `as` narrowing, a changed constant) would leave this
        // spec passing on nothing at all, which is the worst kind of green.
        let mut cases = 0u64;
        let mut sole_holder_cases = 0u64;
        for bps in 0..=MAX_TAX_BPS {
            let f = schedule(bps);
            let mut c = config();
            c.tax_bps = bps;
            let w = withheld(&f, BASE);
            let vault = w.total;
            take_income(&mut c, &w).unwrap();
            // `holder` is built once per rate and reset per share: the three
            // fields `checkpoint` reads are all that distinguish the cases.
            let mut h = holder(&c, 0);
            for share_bps in 0..=BPS {
                h.tracked_balance = (BASE as u128 * share_bps as u128 / BPS as u128) as u64;
                h.pending = 0;
                h.acc_paid = 0;
                checkpoint(&c, &mut h);
                let g = grossup(&f, h.pending);
                assert!(
                    g <= vault,
                    "bps {bps}, share {share_bps}: owed {} needs a gross of {g} but the vault holds {vault}",
                    h.pending
                );
                cases += 1;
                if share_bps == BPS {
                    assert_eq!(h.tracked_balance, c.eligible_supply, "share 10,000 bps IS the sole holder");
                    sole_holder_cases += 1;
                }
            }
            assert_eq!(
                c.retained_float,
                w.fee_on_fee,
                "bps {bps}: the float is the tax-on-the-tax and nothing else"
            );
        }
        assert_eq!(cases, 301 * 10_001, "every rate 0..=300 bps × every share 0..=10,000 bps");
        assert_eq!(sole_holder_cases, 301, "the sole holder — the case that fails today — on every rate");
    }

    /// The invariant is not a property of ONE fee: it survives an arbitrary
    /// run of them, because `ceil` is superadditive (so the extension's fee is
    /// subadditive) and the gross-up inherits that. Checked after EVERY event
    /// at the worst share there is — the sole holder.
    #[test]
    fn the_grossup_fits_across_a_long_run_of_fees_not_only_one() {
        for bps in [1u16, 2, 7, 33, 50, 100, 199, 250, 299, MAX_TAX_BPS] {
            let f = schedule(bps);
            let mut c = config();
            c.tax_bps = bps;
            let mut vault = 0u64;
            let mut collected = 0u64;
            let mut distributable = 0u64;
            for amount in [1u64, 2, 3, 33, 34, 35, 99, 100, 101, 333, 1_000, 999_999, 1_000_000, BASE] {
                let w = withheld(&f, amount);
                vault += w.total;
                collected += w.total;
                distributable += w.distributable();
                take_income(&mut c, &w).unwrap();
                let due = owed(&c, BASE);
                assert!(
                    grossup(&f, due) <= vault,
                    "bps {bps} after a fee on {amount}: owed {due} needs {} of {vault}",
                    grossup(&f, due)
                );
            }
            assert_eq!(c.total_tax_collected, collected, "bps {bps}: the whole fee is counted");
            // THE AUDITABLE IDENTITY: the three stored figures add up, so an
            // auditor holding only this account can separate designed float
            // from anything else the vault might be carrying.
            assert_eq!(
                c.total_tax_collected - c.retained_float,
                distributable,
                "bps {bps}: collected − float is exactly what was distributable"
            );
            assert_eq!(c.undistributed_tax, 0, "bps {bps}: a holder was eligible throughout");
        }
    }

    #[test]
    fn a_fee_entirely_eaten_by_the_hold_back_still_releases_what_was_waiting() {
        let f = schedule(MAX_TAX_BPS);
        // A one-unit fee is wholly tax-on-the-tax: `ceil(1 × 300 / 10_000)` = 1.
        assert_eq!(withheld(&f, 34).total, 2, "34 units move, 2 are withheld");
        assert_eq!(fee_of(1).distributable(), 0, "a 1-unit fee distributes nothing");

        let mut c = config();
        c.eligible_supply = 0;
        take_income(&mut c, &fee_of(500)).unwrap();
        assert_eq!(c.undistributed_tax, 485);
        c.eligible_supply = BASE;
        take_income(&mut c, &fee_of(1)).unwrap();
        assert_eq!(c.undistributed_tax, 0, "a zero-distributable fee must not strand what waited");
        assert!(c.acc_per_share > 0, "the waiting 485 reached the index");
        assert_eq!(c.retained_float, 16, "15 from the first fee, the whole of the second");
    }

    /// ⚠️ THE ONE BOUND THE FLOAT DOES NOT COVER, STATED RATHER THAN IMPLIED.
    /// A claim's own payout fee is funded by the float and comes BACK to the
    /// vault on the next harvest (`withdraw_withheld_to_vault`, permissionless).
    /// Between harvests each claim costs `grossup(due)` rather than `due`, so
    /// enough DUST claims in a row — where `ceil` rounding makes the payout fee
    /// a large fraction of the claim — can outrun the float until someone
    /// harvests. It is a liveness bound on unharvested dust claims, never a
    /// shortfall in what is owed.
    #[test]
    fn the_float_funds_claims_between_harvests_and_the_dust_bound_is_named() {
        let f = schedule(MAX_TAX_BPS);
        let mut c = config();
        let w = withheld(&f, 3_333);
        assert_eq!((w.total, w.fee_on_fee, w.distributable()), (100, 3, 97));
        let vault = w.total;
        c.eligible_supply = 97;
        take_income(&mut c, &w).unwrap();

        // 97 wallets of one base unit each: every one of them is owed exactly 1.
        let due = owed(&c, 1);
        assert_eq!(due, 1);
        let g = grossup(&f, due);
        assert_eq!(g, 2, "a 1-unit claim costs 2 of vault and returns 1 on the next harvest");

        // WITH a harvest after each claim the float is untouched: all 97 pay,
        // and the vault ends holding exactly the float it started with.
        let mut v = vault;
        for _ in 0..97 {
            v -= g;
            v += f.calculate_fee(g).unwrap(); // the payout's own withheld fee, harvested back
        }
        assert_eq!(v, vault - 97, "97 claims drain exactly the 97 units owed");
        assert_eq!(v, w.fee_on_fee, "and what is left is the float, to the unit");

        // WITHOUT one, each claim costs the full gross and the 51st must wait.
        let mut v = vault;
        let mut paid = 0;
        while v >= g {
            v -= g;
            paid += 1;
        }
        assert_eq!(paid, 50, "the 51st unharvested dust claim waits for a harvest, it is not lost");
    }
}
