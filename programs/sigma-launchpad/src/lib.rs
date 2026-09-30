//! Sigma launchpad (Big Red V2) — pump.fun-style bonding curve + two presale
//! modes, with graduation to the Sigma DEX, EXTENDED with the Big Red automated
//! buyback + liquidity feature. See SIGMA_LAUNCHPAD_SPEC.md.
//!
//! ── MERGE NOTE (Phase C, 2026-09-21) ───────────────────────────────────────
//! This WAS two crates. `sigma-launchpad-bigred` was a faithful copy of this
//! program plus the Big Red additions, carried separately so the original was
//! never modified while Big Red was unproven.
//!
//! It could never actually fire. `sigma-dex` hardcodes THIS program's id as the
//! only authorized `seed_pool` caller — deliberately, so a compromised
//! Config.authority cannot repoint it — and a program can only sign for its own
//! PDAs. So the fork's `migrate` could not graduate its launches, and
//! `execute_big_red` requires a graduated pool. Fee ACCRUAL worked; firing did
//! not, on any market the fork created.
//!
//! The documented fix was to deploy the fork's bytecode AT this id. Anchor pins
//! `declare_id!` into the binary, so there is no artifact that can sit at both —
//! which made this a SOURCE merge, not a deploy toggle. That merge is this file.
//!
//! ⚠️ SOURCE ONLY. Nothing has been deployed. The in-place upgrade still needs
//! `solana program extend` (the merged binary is ~172 KB larger than the
//! programdata allocated for the original) and a backfill for every market that
//! predates `BigRedState` — see docs/custom-pairs-plan.md Phase C.
//!
//! ── FIRST DRAFT — untested, for devnet. Needs audit + legal before mainnet. ──
//! SOL custody: curve SOL lives as lamports on the Market PDA (program-owned;
//! `real_sol_reserves` tracks the debitable amount above rent). Tokens live in a
//! vault token account whose authority is the Vault PDA ["vault", mint]; the
//! program signs token transfers out with the vault seeds. The mint's authority
//! is set to None after the fixed supply is minted (no further inflation).
//!
//! Graduation is finalize-and-reserve: it locks the curve, reserves the LP SOL +
//! tokens, and emits `Graduated`. The actual pool open is a CPI into the Sigma
//! DEX program (built next) — wired via the `migrate` seam.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
// ⚠️ `token_interface`, NOT `token`. The difference is not stylistic and it is not
// covered by changing the ACCOUNT types alone: `anchor_spl::token::transfer` builds
// its instruction as `spl_token::instruction::transfer(&spl_token::ID, ..)`
// (anchor-spl-0.31.1/src/token.rs:15) — a HARDCODED program id that ignores
// `ctx.program` entirely. Solana dispatches on `ix.program_id`, so retyping the
// accounts to `InterfaceAccount` while leaving these calls as `token::*` would make
// the program ACCEPT Token-2022 accounts and then CPI into legacy SPL Token with
// them. The type swap and the call swap are one change, not two.
use anchor_spl::token_interface::{
    self as token_interface, Mint, TokenAccount, TokenInterface, MintTo, SetAuthority,
    TransferChecked, Transfer as SplTransfer,
};
// AuthorityType comes from spl_token_2022 now: `token_interface::set_authority`
// takes THAT enum. Importing spl_token's is a type error, not a silent mismatch.
use anchor_spl::token_interface::spl_token_2022::instruction::AuthorityType;
use anchor_spl::token_interface::spl_token_2022::extension::{
    transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions,
};
use anchor_lang::solana_program::program_option::COption;
use sigma_dex::program::SigmaDex;
use sigma_bagwork::program::SigmaBagwork;



pub mod big_red;
pub mod constants;
pub mod curve;
pub mod errors;
pub mod events;
pub mod state;

use constants::*;
use errors::LaunchpadError;
use events::*;
use state::*;

declare_id!("G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c"); // devnet deploy keypair

/// The trade fee, split into its four legs.
///
/// ⚠️ IDENTICAL TO programs/sigma-launchpad. THAT IS THE POINT.
/// This fork computed its legs as `fee_cut(base, BPS)` — a slice of the trade
/// NOTIONAL — while the main program computes `fee * BPS / TRADE_FEE_BPS`, a
/// slice of the FEE. Those are algebraically equal only while
/// `config.trade_fee_bps == TRADE_FEE_BPS`, which both programs do pin at all
/// four sites (initialize, update, buy, sell) — but they still round
/// differently, because one floors once and the other floors twice. Brute
/// forcing every trade size from 0 to 200,000 lamports: the creator and LP legs
/// disagree by up to one lamport in about 19% of them, first at 200 lamports,
/// where main pays the creator 0 and this fork paid 1.
///
/// Neither loses money — both derive the last leg as a remainder, so the legs
/// always sum to the fee — but the fork is deployed AT THE MAIN PROGRAM'S ID,
/// so flipping NEXT_PUBLIC_LAUNCHPAD_BIGRED changed the dust economics of every
/// trade. Two formulas for one shared surface is the two-writers shape; there
/// is one now.
///
/// It also deletes a hazard this fork documented at length: taking a slice of
/// `fee_base` meant the base and the fee had to be kept literally the same
/// variable, or a curve-exhausting buy would carve the creator's slice out of a
/// larger base than the fee it came from and `.min(fee)` would hand them the
/// whole thing. Deriving from `fee` itself makes that unrepresentable.
pub struct FeeLegs {
    pub creator: u64,
    pub referral: u64,
    pub lp: u64,
    pub treasury: u64,
}

fn split_trade_fee(fee: u64) -> Result<FeeLegs> {
    let leg = |bps: u16| -> u64 {
        ((fee as u128)
            .saturating_mul(bps as u128)
            .saturating_div(TRADE_FEE_BPS as u128)) as u64
    };
    let creator = leg(CREATOR_FEE_BPS);
    let referral = leg(REFERRAL_FEE_BPS);
    let lp = leg(LP_FEE_BPS);
    let treasury = fee
        .checked_sub(creator)
        .and_then(|v| v.checked_sub(referral))
        .and_then(|v| v.checked_sub(lp))
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(FeeLegs { creator, referral, lp, treasury })
}

/// Move the launch mint. A Bagwork mint carries Sigma's transfer hook, and
/// Token-2022 needs the hook's accounts appended to the transfer: they are
/// resolved from `extra` — the instruction's REMAINING accounts, which a
/// Bagwork caller passes (resolved off the mint's validation account) and every
/// other caller leaves empty. A legacy or hook-less mint ignores `extra`, so no
/// named account moves and no existing caller changes. Mirrors sigma-dex's
/// `transfer_pool_token`.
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

/// Everything a launch writes into its Market and BigRedState. ONE writer,
/// shared by `create_launch` and `create_launch_bagwork`, so the two launch
/// kinds cannot drift — the same rule as `split_trade_fee`.
#[allow(clippy::too_many_arguments)]
fn open_market(
    m: &mut Market,
    brs: &mut BigRedState,
    cfg: &Config,
    mint: Pubkey,
    creator: Pubkey,
    mode: LaunchMode,
    whitelist_root: [u8; 32],
    vault_bump: u8,
    market_bump: u8,
    brs_bump: u8,
) -> Result<()> {
    m.mint = mint;
    m.creator = creator;
    m.launch_mode = mode;
    m.virtual_sol = cfg.init_virtual_sol;
    m.virtual_token = cfg.init_virtual_token;
    m.real_sol_reserves = 0;
    m.real_token_reserves = cfg.curve_tokens; // tokens sellable on the curve
    m.lp_reserved_tokens = cfg.lp_reserved_tokens;
    m.fixed_raise_target =
        if matches!(mode, LaunchMode::PresaleFixed) { cfg.presale_fixed_target } else { 0 };
    m.total_contributed = 0;
    m.whitelist_root =
        if matches!(mode, LaunchMode::PresaleWhitelist) { whitelist_root } else { [0u8; 32] };
    m.status = MarketStatus::Active;
    m.finalized = false;
    m.migrated = false;
    m.lp_reserved_sol = 0;
    m.lp_fee_reserve = 0;
    m.last_activity_at = Clock::get()?.unix_timestamp;
    m.protocol_fee_reserve = 0;
    m.vault_bump = vault_bump;
    m.bump = market_bump;

    // Big Red V2 — off until the creator opts in via configure_big_red.
    // The Big Red config lives in its own PDA — see state.rs for why it is
    // not four fields on Market. Initialised for every launch so buy/sell
    // can require it.
    brs.mint = mint;
    brs.enabled = false;
    brs.buyback_bps = 0;
    brs.target_sol = 0;
    brs.auto_fired = false;
    brs.bump = brs_bump;
    Ok(())
}

#[program]
pub mod sigma_launchpad {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        authority: Pubkey,
        platform_treasury: Pubkey,
        trade_fee_bps: u16,
        graduation_fee_bps: u16,
    ) -> Result<()> {
        require!(
            trade_fee_bps <= MAX_FEE_BPS && graduation_fee_bps <= MAX_FEE_BPS,
            LaunchpadError::FeeTooHigh
        );
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        // Big Red redirects the creator's leg of the trade fee. Kept as belt and
        // braces: split_trade_fee makes every leg PROPORTIONAL to `fee`, so a
        // low total can no longer starve the treasury the way the old
        // fee_base-derived slice could — and trade_fee_bps is pinned to
        // TRADE_FEE_BPS one line above regardless. Require 0 (no fee) or at
        // least the creator slice.
        require!(
            trade_fee_bps == 0 || trade_fee_bps >= CREATOR_FEE_BPS,
            LaunchpadError::FeeBelowCreatorSlice
        );
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.platform_treasury = platform_treasury;
        c.trade_fee_bps = trade_fee_bps;
        c.graduation_fee_bps = graduation_fee_bps;
        c.init_virtual_sol = INIT_VIRTUAL_SOL;
        c.init_virtual_token = INIT_VIRTUAL_TOKEN;
        c.curve_tokens = CURVE_TOKENS;
        c.lp_reserved_tokens = LP_RESERVED_TOKENS;
        c.graduation_sol_threshold = GRADUATION_SOL_THRESHOLD;
        c.presale_fixed_target = PRESALE_FIXED_TARGET_LAMPORTS;
        c.paused = false;
        c.launch_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        platform_treasury: Option<Pubkey>,
        trade_fee_bps: Option<u16>,
        graduation_fee_bps: Option<u16>,
        paused: Option<bool>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(v) = platform_treasury {
            c.platform_treasury = v;
        }
        if let Some(v) = trade_fee_bps {
            c.trade_fee_bps = v;
        }
        if let Some(v) = graduation_fee_bps {
            c.graduation_fee_bps = v;
        }
        if let Some(v) = paused {
            c.paused = v;
        }
        require!(
            c.trade_fee_bps <= MAX_FEE_BPS && c.graduation_fee_bps <= MAX_FEE_BPS,
            LaunchpadError::FeeTooHigh
        );
        require!(c.trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        // See initialize_config: keep the total trade fee at or above the Big Red
        // creator slice so the treasury is never starved by the redirect.
        require!(
            c.trade_fee_bps == 0 || c.trade_fee_bps >= CREATOR_FEE_BPS,
            LaunchpadError::FeeBelowCreatorSlice
        );
        Ok(())
    }

    /// Create a launch (any of the three modes). Mints the fixed supply into the
    /// vault, locks the mint, and seeds the bonding curve.
    pub fn create_launch(
        ctx: Context<CreateLaunch>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);

        // Mint the full supply into the vault token account, then lock the mint.
        let mint_key = ctx.accounts.mint.key();
        let market_seeds: &[&[u8]] =
            &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            TOTAL_SUPPLY,
        )?;
        // Revoke mint authority → fixed supply forever.
        token_interface::set_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    current_authority: ctx.accounts.market.to_account_info(),
                    account_or_mint: ctx.accounts.mint.to_account_info(),
                },
                &[market_seeds],
            ),
            AuthorityType::MintTokens,
            None,
        )?;

        let cfg_snapshot: Config = Config::clone(&ctx.accounts.config);
        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &cfg_snapshot,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            ctx.bumps.vault,
            ctx.bumps.market,
            ctx.bumps.big_red_state,
        )?;

        let cfg_mut = &mut ctx.accounts.config;
        cfg_mut.launch_count = cfg_mut.launch_count.checked_add(1).ok_or(LaunchpadError::MathOverflow)?;

        let m = &ctx.accounts.market;
        emit!(MarketCreated {
            mint: mint_key,
            creator: m.creator,
            launch_mode: mode,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
        });
        Ok(())
    }

    /// Create a BAGWORK launch (BAGWORK_CONTRACT_SPEC.md): the same curve and
    /// the same fee model, on a Token-2022 mint that carries Sigma's own
    /// transfer hook and transfer-fee config. Extensions must be initialized
    /// before a mint is, and Anchor's `init` cannot express them, so the
    /// CLIENT creates the mint in the same transaction with exactly:
    ///   • TransferFeeConfig — rate `tax_bps`, maximum fee u64::MAX, config
    ///     authority NONE (burned), withdraw authority = the Bagwork config PDA;
    ///   • TransferHook — program sigma_bagwork, authority NONE;
    ///   • the mint itself — TOKEN_DECIMALS, authority = this market PDA,
    ///     no freeze authority, supply 0.
    /// This instruction verifies the base mint, mints the supply and revokes
    /// the authority exactly as `create_launch` does (mint-to is not a
    /// transfer: no hook, no fee), opens the market through the same writer,
    /// and then tells the token its venue — the `sigma_bagwork::initialize`
    /// CPI, signed by the market PDA, which verifies both extensions and
    /// records the counterparties (A9). `quote_usd_pool` is the venue's own
    /// dollar-stable pool on the DEX, read live for the $1,000 floor (§4.6).
    pub fn create_launch_bagwork(
        ctx: Context<CreateLaunchBagwork>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        tax_bps: u16,
        stable_decimals: u8,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        require!(tax_bps <= BAGWORK_MAX_TAX_BPS, LaunchpadError::BagworkTaxTooHigh);
        let mint_key = ctx.accounts.mint.key();
        {
            let mint = &ctx.accounts.mint;
            require!(
                mint.supply == 0
                    && mint.decimals == TOKEN_DECIMALS
                    && mint.mint_authority == COption::Some(ctx.accounts.market.key())
                    && mint.freeze_authority.is_none(),
                LaunchpadError::BagworkMintNotFresh
            );
        }

        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            TOTAL_SUPPLY,
        )?;
        token_interface::set_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    current_authority: ctx.accounts.market.to_account_info(),
                    account_or_mint: ctx.accounts.mint.to_account_info(),
                },
                &[market_seeds],
            ),
            AuthorityType::MintTokens,
            None,
        )?;

        let cfg_snapshot: Config = Config::clone(&ctx.accounts.config);
        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &cfg_snapshot,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            ctx.bumps.vault,
            ctx.bumps.market,
            ctx.bumps.big_red_state,
        )?;
        let cfg_mut = &mut ctx.accounts.config;
        cfg_mut.launch_count = cfg_mut.launch_count.checked_add(1).ok_or(LaunchpadError::MathOverflow)?;

        // The venue tells the token who its counterparties are (A9).
        sigma_bagwork::cpi::initialize(
            CpiContext::new_with_signer(
                ctx.accounts.bagwork_program.to_account_info(),
                sigma_bagwork::cpi::accounts::Initialize {
                    authority: ctx.accounts.market.to_account_info(),
                    payer: ctx.accounts.creator.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    config: ctx.accounts.bagwork_config.to_account_info(),
                    extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                    accumulator_authority: ctx.accounts.accumulator_authority.to_account_info(),
                    accumulator_vault: ctx.accounts.accumulator_vault.to_account_info(),
                    quote_usd_pool: ctx.accounts.quote_usd_pool.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                &[market_seeds],
            ),
            tax_bps,
            stable_decimals,
        )?;

        let m = &ctx.accounts.market;
        emit!(MarketCreated {
            mint: mint_key,
            creator: m.creator,
            launch_mode: mode,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
        });
        emit!(BagworkLaunched { mint: mint_key, creator: m.creator, tax_bps });
        Ok(())
    }

    /// Pay a wallet its reflections in the launch token (spec §3). The hook
    /// program settles the amount — it cannot pay, since a hook program cannot
    /// transfer the mint it hooks — and this program, whose PDA owns the
    /// accumulator vault, pays it GROSSED UP so the wallet nets the amount
    /// after the extension's withheld slice (A10 (d)). That slice is not
    /// income (the hook sees the vault as the source) and returns to the vault
    /// on the next harvest. Not a taxed movement, not an outflow: a claim's
    /// payout is the tax's destination (A6).
    pub fn claim_reflections<'info>(ctx: Context<'_, '_, '_, 'info, ClaimReflections<'info>>) -> Result<()> {
        let due = sigma_bagwork::cpi::settle_claim(CpiContext::new(
            ctx.accounts.bagwork_program.to_account_info(),
            sigma_bagwork::cpi::accounts::SettleClaim {
                owner: ctx.accounts.owner.to_account_info(),
                config: ctx.accounts.bagwork_config.to_account_info(),
                holder: ctx.accounts.holder.to_account_info(),
            },
        ))?
        .get();
        require!(due > 0, LaunchpadError::BagworkNothingToClaim);

        // Gross up on the mint's own fee schedule: the smallest payout whose
        // net after the withheld fee is at least `due`.
        let (gross, netted) = {
            let mint_ai = ctx.accounts.mint.to_account_info();
            let data = mint_ai.try_borrow_data()?;
            let st = StateWithExtensions::<
                anchor_spl::token_interface::spl_token_2022::state::Mint,
            >::unpack(&data)?;
            match st.get_extension::<TransferFeeConfig>() {
                Ok(fee_cfg) => {
                    let epoch = Clock::get()?.epoch;
                    let bps = u16::from(fee_cfg.get_epoch_fee(epoch).transfer_fee_basis_points) as u128;
                    let mut g = ((due as u128) * 10_000 + (10_000 - bps) - 1) / (10_000 - bps);
                    let mut fee = fee_cfg
                        .calculate_epoch_fee(epoch, g as u64)
                        .ok_or(LaunchpadError::MathOverflow)?;
                    while (g as u64).saturating_sub(fee) < due {
                        g += 1;
                        fee = fee_cfg
                            .calculate_epoch_fee(epoch, g as u64)
                            .ok_or(LaunchpadError::MathOverflow)?;
                    }
                    (g as u64, (g as u64) - fee)
                }
                Err(_) => (due, due),
            }
        };
        let mint_key = ctx.accounts.mint.key();
        let seeds: &[&[u8]] = &[BAGWORK_VAULT_SEED, mint_key.as_ref(), &[ctx.bumps.accumulator_authority]];
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.accumulator_vault.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.owner_token.to_account_info(),
            ctx.accounts.accumulator_authority.to_account_info(),
            ctx.remaining_accounts,
            gross,
            ctx.accounts.mint.decimals,
            &[seeds],
        )?;
        emit!(ReflectionsClaimed { mint: mint_key, owner: ctx.accounts.owner.key(), amount: netted });
        Ok(())
    }

    /// Buy: curve buy (FairLaunch / PresaleWhitelist) OR a fixed-raise
    /// contribution (PresaleFixed). `proof` is required for PresaleWhitelist.
    pub fn buy<'info>(
        ctx: Context<'_, '_, '_, 'info, Buy<'info>>,
        sol_in: u64,
        min_tokens_out: u64,
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        // ⚠️ THE V1 LAMPORT PATH IS CLOSED ON A QUOTE MARKET.
        // Everything below moves LAMPORTS and mutates `virtual_sol`,
        // `real_sol_reserves` and the fee reserves — the same u64s `buy_v2` and
        // `sell_v2` denominate in QUOTE BASE UNITS once a QuoteConfig exists.
        // Left open, this instruction prices lamports as if they were the pair
        // asset (1 SOL read as 1,000 units of a 6-decimal quote) and the
        // attacker exits through sell_v2 against the honest buyers' quote
        // vault. With no attacker it is still terminal: `graduate` sets
        // lp_reserved_sol from these counters and `migrate` transfers exactly
        // that out of the quote vault, so ONE lamport buy leaves migrate owing
        // more than the vault holds — permanently, because migrate is ONE-SHOT.
        //
        // Measured, not argued: with the gate removed, `buy(1 SOL)` on a quote
        // market SUCCEEDED and credited 987,000,000 to `real_sol_reserves`.
        //
        // FIRST, before any transfer or token CPI. A revert that lands after
        // the token program has already refused for its own reasons is
        // indistinguishable from no gate at all, which is why the test asserts
        // on THIS error and not merely on failure.
        require!(
            ctx.accounts.quote_config.data_is_empty(),
            LaunchpadError::QuoteMarketUseV2
        );
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        // The split legs are ABSOLUTE bps against a fee taken at the CONFIG
        // rate, so the two must be equal or every leg is scaled by
        // config.trade_fee_bps / TRADE_FEE_BPS.
        //
        // ⚠️ THIS SAID "the fork inherited none of them", one line above the
        // fork's OWN fourth pin. The fork pins it at :117, :169, :290 and here
        // at :534 — and the module comment at :60 already says "both programs
        // do pin at all" of them. The sentence described a state of the code
        // that was fixed before it was written, in the file that fixed it.
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        let mode = ctx.accounts.market.launch_mode;
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
        }
        require!(sol_in >= MIN_BUY_LAMPORTS, LaunchpadError::TradeTooSmall);

        // ── Fixed-raise presale: a capped contribution, not a curve trade. ──
        if matches!(mode, LaunchMode::PresaleFixed) {
            let (target, contributed) = {
                let m = &ctx.accounts.market;
                (m.fixed_raise_target, m.total_contributed)
            };
            require!(contributed < target, LaunchpadError::RaiseCapReached);
            let remaining = target - contributed;
            let amount = sol_in.min(remaining);
            // Move SOL to the market PDA (curve/raise vault).
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.user.to_account_info(),
                        to: ctx.accounts.market.to_account_info(),
                    },
                ),
                amount,
            )?;
            let pos = &mut ctx.accounts.contribution;
            pos.market = ctx.accounts.market.key();
            pos.user = ctx.accounts.user.key();
            pos.amount = pos.amount.checked_add(amount).ok_or(LaunchpadError::MathOverflow)?;
            pos.bump = ctx.bumps.contribution;

            let m = &mut ctx.accounts.market;
            m.total_contributed = m.total_contributed.checked_add(amount).ok_or(LaunchpadError::MathOverflow)?;
            m.real_sol_reserves = m.real_sol_reserves.checked_add(amount).ok_or(LaunchpadError::MathOverflow)?;
            emit!(PresaleContributed {
                mint: m.mint,
                contributor: pos.user,
                amount,
                total_contributed: m.total_contributed,
            });
            return Ok(());
        }

        // ── Whitelist gate ──
        if matches!(mode, LaunchMode::PresaleWhitelist) {
            let m = &ctx.accounts.market;
            let leaf = curve::whitelist_leaf(&ctx.accounts.user.key());
            require!(
                curve::verify_merkle(&m.whitelist_root, leaf, &proof),
                LaunchpadError::NotWhitelisted
            );
        }

        // ── Curve buy ──
        let (virtual_sol, virtual_token, curve_tokens_left) = {
            let m = &ctx.accounts.market;
            (m.virtual_sol, m.virtual_token, m.real_token_reserves)
        };
        // The amount the fee is actually charged ON. Equals sol_in on a normal
        // buy, and the CLAMPED total on a curve-exhausting one — see below.
        // Every downstream slice of the fee must use this, not sol_in.
        let mut fee_base = sol_in;
        let mut fee = curve::fee_cut(fee_base, trade_fee_bps)?;
        let mut sol_for_curve = sol_in.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        let mut tokens_out = curve::buy_tokens_out(virtual_sol, virtual_token, sol_for_curve)?;
        // ── CLAMPING THE TOKENS MUST ALSO CLAMP THE CHARGE ──
        // This fork was branched before the original fixed exactly this, and
        // the fix never came across: tokens_out was capped at the curve's
        // remaining supply while the FULL sol_in was still taken — the excess
        // landing in real_sol_reserves and later swept into the DEX pool as LP
        // the buyer owns no share of. Silent, unbounded in the buyer's own
        // sol_in, and reachable on the GRADUATING buy of every launch, because
        // the curve exhausts deterministically at the graduation threshold.
        //
        // NOT gated on launch type, deliberately. An earlier attempt to scope
        // the equivalent cap to fair launches re-enabled the overcharge for
        // whitelist launches; the curve branch is the curve branch whatever
        // opened it. (The PresaleFixed branch above already does the
        // equivalent with `sol_in.min(remaining)`.)
        //
        // So invert the curve for the clamped amount and charge only that.
        // `.min(sol_in)` is belt-and-braces — the inverse is ceiling-rounded
        // and could otherwise exceed what the user authorised.
        if tokens_out > curve_tokens_left {
            tokens_out = curve_tokens_left; // never over-sell the curve
            let needed = curve::sol_in_for_tokens(virtual_sol, virtual_token, tokens_out)?;
            let charged = curve::gross_up(needed, trade_fee_bps)?.min(sol_in);
            fee_base = charged;
            fee = curve::fee_cut(fee_base, trade_fee_bps)?;
            sol_for_curve = charged.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        }
        require!(tokens_out > 0, LaunchpadError::InsufficientCurveTokens);
        require!(tokens_out >= min_tokens_out, LaunchpadError::SlippageExceeded);

        // SOL in: (curve principal + LP leg) → market PDA, then the rest of the
        // fee. The LP leg is accrued here rather than paid out for the same
        // reason as in the main program — during bonding the curve IS the
        // liquidity, so there is no pool to pay yet — and `graduate` folds it
        // into the pool seed.
        // All three legs are computed BEFORE the transfer, because the market
        // PDA now receives the held ones too and the amount has to be known up
        // front. Founder rule: only the creator's leg leaves during bonding.
        // ONE formula, shared with the main program. See split_trade_fee.
        // `fee` is already re-based onto the CLAMPED amount on a curve-exhausting
        // buy, and deriving every leg from it means there is no second base that
        // could drift away from it.
        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        // Referral is HELD in the treasury until the programme ships, exactly as
        // in the main program — it is a named leg, not a separate destination.
        let treasury_cut = legs
            .referral
            .checked_add(legs.treasury)
            .ok_or(LaunchpadError::MathOverflow)?;
        let to_market = sol_for_curve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(treasury_cut))
            .ok_or(LaunchpadError::MathOverflow)?;
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.market.to_account_info(),
                },
            ),
            to_market,
        )?;
        if fee > 0 {
            // Big Red V2: when enabled, the creator's OWN leg is redirected into
            // the launch's ["bigred", mint] vault instead of their wallet. It
            // never comes out of the treasury's share — a redirect, not an
            // extra fee. Disabled => the creator is paid directly, exactly as
            // in the main program.
            //
            // ⚠️ THIS COMMENT DESCRIBED CODE THAT NO LONGER EXISTS.
            // It explained a `.min(fee)` clamp and a slice carved from
            // `fee_base`, and warned at length that the base had to stay
            // literally the same variable as the fee. Both were deleted when the
            // fork adopted the main program's split_trade_fee: every leg is now
            // derived from `fee` itself, so there is no second base to drift and
            // no clamp to swallow an overflow. The hazard is unrepresentable
            // rather than guarded, which is the better outcome — but a comment
            // still describing the guard sends the next reader looking for it.
            if creator_slice > 0 {
                // BIG RED IS A REDIRECT, NOT AN EXTRA FEE. Enabled, the
                // creator's own leg goes into the ["bigred", mint] vault to fund
                // the buyback; disabled, it goes to the creator's wallet exactly
                // as in the main program. It never comes out of the treasury's
                // share, which is what "same mechanics as Solana" has to mean.
                if ctx.accounts.big_red_state.enabled {
                    let vault = ctx
                        .accounts
                        .big_red_vault
                        .as_ref()
                        .ok_or(LaunchpadError::BigRedVaultMissing)?;
                    system_program::transfer(
                        CpiContext::new(
                            ctx.accounts.system_program.to_account_info(),
                            system_program::Transfer {
                                from: ctx.accounts.user.to_account_info(),
                                to: vault.to_account_info(),
                            },
                        ),
                        creator_slice,
                    )?;
                } else {
                    system_program::transfer(
                        CpiContext::new(
                            ctx.accounts.system_program.to_account_info(),
                            system_program::Transfer {
                                from: ctx.accounts.user.to_account_info(),
                                to: ctx.accounts.creator.to_account_info(),
                            },
                        ),
                        creator_slice,
                    )?;
                }
            }
            // treasury_cut is NOT transferred — it rode into the market PDA
            // above and accrues in protocol_fee_reserve until graduation.
        }

        // Tokens out: vault_token → user, signed by the vault PDA.
        let mint_key = ctx.accounts.market.mint;
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), b"auth", &[ctx.accounts.market.vault_bump]];
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.vault.to_account_info(),
            ctx.remaining_accounts,
            tokens_out,
            ctx.accounts.mint.decimals,
            &[vault_seeds],
        )?;

        let m = &mut ctx.accounts.market;
        m.virtual_sol = m.virtual_sol.checked_add(sol_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_token = m.virtual_token.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_add(sol_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        // Tracked apart from real_sol_reserves so the graduation trigger keeps
        // meaning "curve principal", not "principal plus accumulated fees".
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        // Every trade resets the stall clock — that is what makes the
        // sweep measure staleness rather than age.
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(treasury_cut)
            .ok_or(LaunchpadError::MathOverflow)?;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: true,
            // What was ACTUALLY taken, not what was offered. On a clamped
            // graduating buy these differ, and the indexer reads this field
            // straight into raisedLamports/volume.
            sol_amount: sol_for_curve
                .checked_add(fee)
                .ok_or(LaunchpadError::MathOverflow)?,
            token_amount: tokens_out,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
        });
        Ok(())
    }

    /// Sell tokens back to the curve (FairLaunch / PresaleWhitelist only).
    pub fn sell<'info>(
        ctx: Context<'_, '_, '_, 'info, Sell<'info>>,
        tokens_in: u64,
        min_sol_out: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        // ⚠️ THE V1 LAMPORT PATH IS CLOSED ON A QUOTE MARKET.
        // Everything below moves LAMPORTS and mutates `virtual_sol`,
        // `real_sol_reserves` and the fee reserves — the same u64s `buy_v2` and
        // `sell_v2` denominate in QUOTE BASE UNITS once a QuoteConfig exists.
        // Left open, this instruction prices lamports as if they were the pair
        // asset (1 SOL read as 1,000 units of a 6-decimal quote) and the
        // attacker exits through sell_v2 against the honest buyers' quote
        // vault. With no attacker it is still terminal: `graduate` sets
        // lp_reserved_sol from these counters and `migrate` transfers exactly
        // that out of the quote vault, so ONE lamport buy leaves migrate owing
        // more than the vault holds — permanently, because migrate is ONE-SHOT.
        //
        // Measured, not argued: with the gate removed, `buy(1 SOL)` on a quote
        // market SUCCEEDED and credited 987,000,000 to `real_sol_reserves`.
        //
        // FIRST, before any transfer or token CPI. A revert that lands after
        // the token program has already refused for its own reasons is
        // indistinguishable from no gate at all, which is why the test asserts
        // on THIS error and not merely on failure.
        require!(
            ctx.accounts.quote_config.data_is_empty(),
            LaunchpadError::QuoteMarketUseV2
        );
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        // The split legs are ABSOLUTE bps against a fee taken at the CONFIG
        // rate, so the two must be equal or every leg is scaled by
        // config.trade_fee_bps / TRADE_FEE_BPS. The main program pins this at
        // four sites; the fork inherited none of them.
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
            require!(!matches!(m.launch_mode, LaunchMode::PresaleFixed), LaunchpadError::SellDisabled);
        }
        require!(tokens_in > 0, LaunchpadError::TradeTooSmall);

        // ── MEASURE WHAT ARRIVES, THEN PRICE IT ──
        // Tokens in: user → vault_token (signed by user), FIRST. A Bagwork
        // mint withholds its tax on the way in (spec §2), so the curve must
        // price what it actually received; and a Bagwork wall refuses the
        // sale inside this transfer, before anything here has moved. For a
        // plain mint `received == tokens_in` and nothing below changes.
        let vault_before = ctx.accounts.vault_token.amount;
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.user.to_account_info(),
            ctx.remaining_accounts,
            tokens_in,
            ctx.accounts.mint.decimals,
            &[],
        )?;
        ctx.accounts.vault_token.reload()?;
        let received = ctx
            .accounts
            .vault_token
            .amount
            .checked_sub(vault_before)
            .ok_or(LaunchpadError::MathOverflow)?;
        require!(received > 0, LaunchpadError::TradeTooSmall);

        let (virtual_sol, virtual_token) = {
            let m = &ctx.accounts.market;
            (m.virtual_sol, m.virtual_token)
        };
        // ⚠️ CLAMP, DO NOT REVERT — and re-derive the fee on the clamped gross.
        // buy_tokens_out FLOORS new_vt in the buyer's favour (curve.rs:36-39),
        // so k = virtual_sol * virtual_token shrinks by (k mod new_vs) on every
        // buy, while real_sol_reserves is exactly virtual_sol - INIT_VIRTUAL_SOL.
        // Selling the entire circulating supply returns virtual_token to
        // INIT_VIRTUAL_TOKEN, so the quote comes out STRICTLY GREATER than
        // real_sol_reserves — by the accumulated rounding dust the buyer was
        // given.
        //
        // Measured against the real constants (VS0=30e9, VT0=1.073e15, 130 bps):
        //   after ONE 1 SOL buy   real=987,000,000  sell 100% quotes 987,000,001
        //   after fifty 1 SOL buys the holder must leave 50 base units behind
        // — so `require!(sol_out_gross <= real_sol_reserves)` made "sell 100%",
        // the most common sell there is, impossible for the sole or final
        // holder, permanently, with an error that named arithmetic and not the
        // cause. That is a fund trap: a full-balance sell must not revert.
        //
        // SigmaBondingCurve.sol:579-585 already clamps for exactly this reason;
        // the port got it right and the original did not. Clamping pays out
        // everything the curve actually holds.
        //
        // The fee is cut from the CLAMPED gross, and min_sol_out is checked
        // AFTER, so the legs still sum and the caller's slippage floor is
        // applied to what they will actually receive.
        let mut sol_out_gross = curve::sell_sol_out(virtual_sol, virtual_token, received)?;
        {
            let m = &ctx.accounts.market;
            if sol_out_gross > m.real_sol_reserves {
                sol_out_gross = m.real_sol_reserves;
            }
        }
        let fee = curve::fee_cut(sol_out_gross, trade_fee_bps)?;
        let sol_out = sol_out_gross.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        require!(sol_out >= min_sol_out, LaunchpadError::SlippageExceeded);

        // SOL out: market PDA → user, fee → treasury (direct lamport debit).
        debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), sol_out)?;
        // Mirrors buy() exactly. Leaving sell on the old shape would have made
        // the two directions charge DIFFERENT splits: buy carving 20 bps for the
        // LP reserve and paying the creator, sell doing neither and handing the
        // creator's share to the treasury whenever Big Red was off.
        // Hoisted out of the `if fee > 0` block: treasury_cut is accrued into
        // protocol_fee_reserve in the state update below, so it has to outlive
        // the branch that computes it.
        // ONE formula, shared with the main program. See split_trade_fee.
        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        let treasury_cut = legs
            .referral
            .checked_add(legs.treasury)
            .ok_or(LaunchpadError::MathOverflow)?;
        if fee > 0 {
            if creator_slice > 0 {
                // Big Red redirects the creator's OWN leg; with it off the
                // creator is paid directly, as in the main program.
                if ctx.accounts.big_red_state.enabled {
                    let vault = ctx
                        .accounts
                        .big_red_vault
                        .as_ref()
                        .ok_or(LaunchpadError::BigRedVaultMissing)?;
                    debit_market(&ctx.accounts.market, &vault.to_account_info(), creator_slice)?;
                } else {
                    debit_market(&ctx.accounts.market, &ctx.accounts.creator, creator_slice)?;
                }
            }
            // Not debited: HELD in protocol_fee_reserve until graduation.
            // lp_cut is deliberately NOT debited: it stays in the Market PDA as
            // the pool seed, so the PDA gives up sol_out_gross - lp_cut while
            // real_sol_reserves drops by the full gross.
        }

        let m = &mut ctx.accounts.market;
        m.virtual_token = m.virtual_token.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_sol = m.virtual_sol.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        // Every trade resets the stall clock — that is what makes the
        // sweep measure staleness rather than age.
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(treasury_cut)
            .ok_or(LaunchpadError::MathOverflow)?;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: false,
            sol_amount: sol_out,
            // What the curve absorbed: equal to tokens_in for a plain mint,
            // net of the Bagwork tax for a Bagwork one.
            token_amount: received,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
        });
        Ok(())
    }

    /// Graduate — permissionless once the threshold (curve) or cap (fixed) is
    /// met. Locks the curve, reserves LP SOL + tokens, emits `Graduated`.
    /// (Pool open = the Sigma DEX `migrate` CPI, wired once that program lands.)
    pub fn graduate(ctx: Context<Graduate>) -> Result<()> {
        let (mode, real_sol, total_contrib, threshold, target, grad_fee_bps, mint_key, market_bump) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active, LaunchpadError::AlreadyGraduated);
            (
                m.launch_mode,
                m.real_sol_reserves,
                m.total_contributed,
                ctx.accounts.config.graduation_sol_threshold,
                m.fixed_raise_target,
                ctx.accounts.config.graduation_fee_bps,
                m.mint,
                m.bump,
            )
        };
        let raised = if matches!(mode, LaunchMode::PresaleFixed) {
            require!(total_contrib >= target, LaunchpadError::NotGraduatable);
            total_contrib
        } else {
            require!(real_sol >= threshold, LaunchpadError::NotGraduatable);
            real_sol
        };

        let grad_fee = curve::fee_cut(raised, grad_fee_bps)?;
        // The accrued LP leg joins the pool seed here, exactly as in the main
        // program. Without this the fork would strand it — the fund-trap shape
        // this branch has already had to fix once.
        let accrued_protocol = ctx.accounts.market.protocol_fee_reserve;

        // ── THE TREASURY LEG, IN THE ASSET IT WAS COLLECTED IN ──────────────
        // ⚠️ ON A QUOTE MARKET THIS USED TO BE TWO LAMPORT DEBITS AND
        //    GRADUATION SIMPLY REVERTED.
        // `protocol_fee_reserve` is a u64 of the MARKET'S asset — quote base
        // units once a QuoteConfig exists, exactly as `real_sol_reserves` is.
        // `debit_market` moves lamports off the Market PDA, which on a quote
        // market holds nothing but rent. So `checked_sub` underflowed and every
        // graduation of every quote market failed with MathOverflow. Not a
        // partial payment, not a wrong number: no quote market could graduate.
        //
        // The two debits are merged into one because the quote branch pays one
        // transfer, and because two sequential lamport debits against the same
        // account are arithmetically identical to one of their sum — the
        // intermediate rent check is never the binding one.
        let treasury_leg = grad_fee
            .checked_add(accrued_protocol)
            .ok_or(LaunchpadError::MathOverflow)?;
        if treasury_leg > 0 {
            if !ctx.accounts.quote_config.data_is_empty() {
                // Owned deserialize, not Account::try_from — the latter borrows
                // an AccountInfo for 'info and this one is local. Same shape as
                // `migrate`.
                let qc: QuoteConfig = {
                    let data = ctx.accounts.quote_config.try_borrow_data()?;
                    let mut slice: &[u8] = &data;
                    QuoteConfig::try_deserialize(&mut slice)?
                };
                let from = ctx
                    .accounts
                    .market_quote_vault
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let to = ctx
                    .accounts
                    .treasury_quote
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let qmint = ctx
                    .accounts
                    .quote_mint
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let qprog = ctx
                    .accounts
                    .quote_token_program
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                require!(qmint.key() == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
                // WHERE the money lands, checked against the treasury the config
                // pins — not merely that the account is shaped like a token
                // account. `treasury` is already `address = config.platform_treasury`,
                // so pinning the destination's OWNER to it pins the destination.
                require!(to.mint == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
                require!(
                    to.owner == ctx.accounts.treasury.key(),
                    LaunchpadError::QuoteVaultMismatch
                );
                let seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        qprog.to_account_info(),
                        TransferChecked {
                            from: from.to_account_info(),
                            mint: qmint.to_account_info(),
                            to: to.to_account_info(),
                            authority: ctx.accounts.market.to_account_info(),
                        },
                        &[seeds],
                    ),
                    treasury_leg,
                    qc.quote_decimals,
                )?;
            } else {
                debit_market(&ctx.accounts.market, &ctx.accounts.treasury, treasury_leg)?;
            }
        }
        let accrued_lp = ctx.accounts.market.lp_fee_reserve;
        let lp_sol = raised
            .checked_sub(grad_fee)
            .ok_or(LaunchpadError::MathOverflow)?
            .checked_add(accrued_lp)
            .ok_or(LaunchpadError::MathOverflow)?;

        let m = &mut ctx.accounts.market;
        m.lp_fee_reserve = 0;
        m.protocol_fee_reserve = 0;
        m.lp_reserved_sol = lp_sol;
        m.status = MarketStatus::Graduated;
        m.finalized = true;
        emit!(Graduated {
            mint: m.mint,
            total_sol: raised,
            lp_sol,
            lp_tokens: m.lp_reserved_tokens,
        });
        Ok(())
    }

    /// PRESALE_FIXED: a contributor claims their pro-rata curve tokens after the
    /// presale graduates.
    pub fn claim_presale<'info>(ctx: Context<'_, '_, '_, 'info, ClaimPresale<'info>>) -> Result<()> {
        let (mode, status, total_contributed, curve_pool) = {
            let m = &ctx.accounts.market;
            (m.launch_mode, m.status, m.total_contributed, m.real_token_reserves)
        };
        require!(matches!(mode, LaunchMode::PresaleFixed), LaunchpadError::WrongMode);
        require!(status == MarketStatus::Graduated, LaunchpadError::PresaleNotGraduated);
        let pos = &ctx.accounts.contribution;
        require!(!pos.claimed, LaunchpadError::AlreadyClaimed);
        require!(pos.amount > 0, LaunchpadError::NothingToClaim);

        // Pro-rata of the curve token pool (LP-reserved stays for the DEX).
        let allocation = (pos.amount as u128)
            .checked_mul(curve_pool as u128)
            .ok_or(LaunchpadError::MathOverflow)?
            .checked_div(total_contributed.max(1) as u128)
            .ok_or(LaunchpadError::MathOverflow)?;
        let allocation = u64::try_from(allocation).map_err(|_| LaunchpadError::MathOverflow)?;

        let mint_key = ctx.accounts.market.mint;
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), b"auth", &[ctx.accounts.market.vault_bump]];
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.vault.to_account_info(),
            ctx.remaining_accounts,
            allocation,
            ctx.accounts.mint.decimals,
            &[vault_seeds],
        )?;
        ctx.accounts.contribution.claimed = true;
        Ok(())
    }

    /// Migrate a graduated market's reserved liquidity into the Sigma DEX. Moves
    /// the LP SOL (market PDA → pool PDA) + LP tokens (vault → pool vault), then
    /// CPIs the DEX `seed_pool` to snapshot them as locked liquidity. One-shot.
    /// (The DEX pool must already be `init_pool`'d — the client does that first.)
    pub fn migrate<'info>(ctx: Context<'_, '_, '_, 'info, Migrate<'info>>) -> Result<()> {
        let (lp_sol, lp_tokens, mint_key, vault_bump, market_bump, creator) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Graduated, LaunchpadError::NotGraduatable);
            require!(!m.migrated, LaunchpadError::AlreadyGraduated);
            require!(m.lp_reserved_sol > 0, LaunchpadError::NothingToClaim);
            (m.lp_reserved_sol, m.lp_reserved_tokens, m.mint, m.vault_bump, m.bump, m.creator)
        };

        // 1. Move LP tokens: launchpad vault → DEX pool vault (signed by vault PDA).
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), b"auth", &[vault_bump]];
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.pool_token.to_account_info(),
            ctx.accounts.vault.to_account_info(),
            ctx.remaining_accounts,
            lp_tokens,
            ctx.accounts.mint.decimals,
            &[vault_seeds],
        )?;
        // A Bagwork mint withheld its tax on that move. The seed is the venue's
        // own tokens moving between its own accounts — not a taxed movement
        // (A9's corollary, I38) — so the withheld slice goes straight back into
        // the pool's vault, BEFORE seed_pool snapshots it. The hook counted no
        // income on it. Passed only for Bagwork launches; a plain launch has no
        // config to name.
        if let (Some(bagwork_program), Some(bagwork_config)) =
            (ctx.accounts.bagwork_program.as_ref(), ctx.accounts.bagwork_config.as_ref())
        {
            let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
            sigma_bagwork::cpi::restore_venue_transfer(CpiContext::new_with_signer(
                bagwork_program.to_account_info(),
                sigma_bagwork::cpi::accounts::RestoreVenueTransfer {
                    authority: ctx.accounts.market.to_account_info(),
                    config: bagwork_config.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    token_account: ctx.accounts.pool_token.to_account_info(),
                    token_program: ctx.accounts.token_program.to_account_info(),
                },
                &[market_seeds],
            ))?;
        }

        // 2. Move LP SOL: market PDA → DEX pool PDA (direct lamport transfer;
        //    the launchpad owns the market PDA, crediting the pool is allowed).
        {
            // ⚠️ THE QUOTE BRANCH AND seed_pool MUST MOVE TOGETHER. seed_pool
            // does not receive — it SNAPSHOTS whatever is already in the pool.
            // If this pushed lamports while seed_pool read the quote vault (or
            // the reverse) the pool would be seeded from an empty account, and
            // migrate is ONE-SHOT on a finalized market: there is no second
            // attempt. The DEX's CPI struct now requires the quote accounts, so
            // the compiler refuses to let the two sides diverge.
            if !ctx.accounts.quote_config.data_is_empty() {
                // QUOTE MARKET — the LP leg is quote tokens in the market's own
                // quote vault, moved into the pool's, signed by the Market PDA.
                // `lp_sol` counts quote base units here, exactly as the rest of
                // Market's u64s do once a QuoteConfig exists.
                // Owned deserialize, not Account::try_from: the latter borrows
                // an AccountInfo for 'info and this one is local. Same shape as
                // read_pool further down this file.
                let qc: QuoteConfig = {
                    let data = ctx.accounts.quote_config.try_borrow_data()?;
                    let mut slice: &[u8] = &data;
                    QuoteConfig::try_deserialize(&mut slice)?
                };
                let from = ctx
                    .accounts
                    .market_quote_vault
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let to = ctx
                    .accounts
                    .pool_quote_vault
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let qmint = ctx
                    .accounts
                    .quote_mint
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                require!(qmint.key() == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
                let qprog = ctx
                    .accounts
                    .quote_token_program
                    .as_ref()
                    .ok_or(LaunchpadError::QuoteVaultMismatch)?;
                let seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];

                // ── 2a. NAME THE POOL'S QUOTE ASSET, BEFORE ANYTHING MOVES ──
                // ⚠️ THIS CPI IS WHY A QUOTE MARKET DOES NOT GRADUATE INTO A
                //    SOL POOL, AND NOTHING ELSE CAN MAKE IT.
                // `init_pool_quote` takes the launchpad's market PDA as a
                // Signer — deliberately, so only a graduation can designate a
                // pool's quote asset. That also means the DEX cannot create
                // PoolQuote on its own and no client can call it: if `migrate`
                // does not, nobody does. Then `pool_quote` is empty when
                // seed_pool reads it, seed_pool takes the LAMPORT branch, and
                // the pool is SOL-denominated for good — `migrate` is ONE-SHOT
                // on a finalized market.
                //
                // Every source- and IDL-reading gate passed through that gap:
                // the instruction existed, seed_pool's branch existed, the
                // accounts were threaded. Only a market that actually graduated
                // could tell that nothing reached it.
                //
                // BEFORE the transfer below, not after: the destination is
                // `pool_quote_vault`, which this CPI creates. And before
                // seed_pool, which snapshots what the vault holds.
                sigma_dex::cpi::init_pool_quote(CpiContext::new_with_signer(
                    ctx.accounts.dex_program.to_account_info(),
                    sigma_dex::cpi::accounts::InitPoolQuote {
                        config: ctx.accounts.dex_config.to_account_info(),
                        pool: ctx.accounts.pool.to_account_info(),
                        token_mint: ctx.accounts.mint.to_account_info(),
                        quote_mint: qmint.to_account_info(),
                        pool_quote: ctx.accounts.pool_quote.to_account_info(),
                        pool_quote_vault: to.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                        payer: ctx.accounts.payer.to_account_info(),
                        quote_token_program: qprog.to_account_info(),
                        system_program: ctx.accounts.system_program.to_account_info(),
                    },
                    &[seeds],
                ))?;

                // ── 2b. Move the LP quote leg into the vault just created. ──
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        qprog.to_account_info(),
                        TransferChecked {
                            from: from.to_account_info(),
                            mint: qmint.to_account_info(),
                            to: to.to_account_info(),
                            authority: ctx.accounts.market.to_account_info(),
                        },
                        &[seeds],
                    ),
                    lp_sol,
                    qc.quote_decimals,
                )?;
            } else {
                let market_ai = ctx.accounts.market.to_account_info();
                let pool_ai = ctx.accounts.pool.to_account_info();
                let m_after = market_ai.lamports().checked_sub(lp_sol).ok_or(LaunchpadError::MathOverflow)?;
                **market_ai.try_borrow_mut_lamports()? = m_after;
                **pool_ai.try_borrow_mut_lamports()? = pool_ai
                    .lamports()
                    .checked_add(lp_sol)
                    .ok_or(LaunchpadError::MathOverflow)?;
            }
        }

        // 3. CPI the DEX to snapshot the seeded reserves + lock the LP.
        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
        sigma_dex::cpi::seed_pool(
            CpiContext::new_with_signer(
                ctx.accounts.dex_program.to_account_info(),
                sigma_dex::cpi::accounts::SeedPool {
                    config: ctx.accounts.dex_config.to_account_info(),
                    pool: ctx.accounts.pool.to_account_info(),
                    token_mint: ctx.accounts.mint.to_account_info(),
                    pool_token: ctx.accounts.pool_token.to_account_info(),
                    pool_quote: ctx.accounts.pool_quote.to_account_info(),
                    pool_quote_vault: ctx
                        .accounts
                        .pool_quote_vault
                        .as_ref()
                        .map(|a| a.to_account_info()),
                    authority: ctx.accounts.market.to_account_info(),
                    // Forwarded so the DEX derives pool_token's ATA with the
                    // program that owns the mint. Migrate already holds it.
                    token_program: ctx.accounts.token_program.to_account_info(),
                },
                &[market_seeds],
            ),
            lp_sol,
            lp_tokens,
            creator,
        )?;

        let m = &mut ctx.accounts.market;
        m.migrated = true;
        m.lp_reserved_sol = 0;
        m.lp_fee_reserve = 0;
        Ok(())
    }

    // ────────────────────────────────────────────────────────────────────────
    // Big Red V2 — automated buyback + two-sided liquidity (FORK-ONLY).
    // ────────────────────────────────────────────────────────────────────────

    /// Creator opts a launch into (or out of) Big Red, sets the buyback slider
    /// (bps) and the AUTO market-cap-proxy threshold. On first enable it funds
    /// the system-owned vault to its rent floor so it persists as a SOL custody
    /// PDA. NEVER clears the terminal AUTO latch.
    /// Create the ["bigred_state", mint] PDA for a market that predates it.
    ///
    /// ⚠️ WITHOUT THIS, THE IN-PLACE V2 UPGRADE BRICKS EVERY EXISTING MARKET.
    /// This fork deploys at the SAME program id as sigma-launchpad (the DEX
    /// hardcodes that id), and buy/sell REQUIRE the BigRedState PDA — correctly,
    /// because reading its absence as "disabled" is a routing bypass a caller
    /// could forge by omission (see the comment on CreateLaunch). But only
    /// `create_launch` can `init` it, so a market created by the program this
    /// one replaces has none: after the upgrade every buy and sell on it fails
    /// with AccountNotInitialized, permanently, with no instruction able to fix
    /// it. Option A moved the Market LAYOUT break out of existence and put this
    /// one in its place; this is the other half of that migration.
    ///
    /// PERMISSIONLESS and it grants nothing. The state it writes is byte-identical
    /// to what `create_launch` writes — `enabled: false`, every field zero — which
    /// is "Big Red off", the only truthful state for a market created before the
    /// feature existed. Turning it ON is `configure_big_red`, which is
    /// `has_one = creator`. So anyone may unbrick a market and nobody can
    /// configure one they do not own.
    ///
    /// `init` (not `init_if_needed`) on purpose: calling it twice fails harmlessly
    /// rather than opening a re-initialisation path that could clear a live latch.
    pub fn init_big_red_state(ctx: Context<InitBigRedState>) -> Result<()> {
        let brs = &mut ctx.accounts.big_red_state;
        brs.mint = ctx.accounts.market.mint;
        brs.enabled = false;
        brs.buyback_bps = 0;
        brs.target_sol = 0;
        brs.auto_fired = false;
        brs.bump = ctx.bumps.big_red_state;
        Ok(())
    }

    pub fn configure_big_red(
        ctx: Context<ConfigureBigRed>,
        enabled: bool,
        buyback_bps: u16,
        target_sol: u64,
    ) -> Result<()> {
        require!(buyback_bps <= 10_000, LaunchpadError::BigRedBadConfig);
        // Fixed-raise presales charge no trade fee, so the vault could never
        // accrue from the curve — disallow enabling Big Red there (avoids an
        // inert, one-shot-burning config).
        require!(
            !enabled || !matches!(ctx.accounts.market.launch_mode, LaunchMode::PresaleFixed),
            LaunchpadError::BigRedWrongMode
        );
        // The AUTO trigger is a terminal one-shot. Once it has fired, refuse a new
        // non-zero target_sol so configure can't advertise an AUTO threshold that
        // will never honor (MANUAL stays available regardless).
        require!(
            !(ctx.accounts.big_red_state.auto_fired && target_sol != 0),
            LaunchpadError::BigRedAutoAlreadyFired
        );

        if enabled {
            // Make the system-owned vault rent-exempt so it persists between the
            // accrual (curve) phase and the fire (post-graduation) phase.
            let rent_min = Rent::get()?.minimum_balance(0);
            let have = ctx.accounts.big_red_vault.lamports();
            if have < rent_min {
                system_program::transfer(
                    CpiContext::new(
                        ctx.accounts.system_program.to_account_info(),
                        system_program::Transfer {
                            from: ctx.accounts.creator.to_account_info(),
                            to: ctx.accounts.big_red_vault.to_account_info(),
                        },
                    ),
                    rent_min - have,
                )?;
            }
        }

        let m = &mut ctx.accounts.market;
        let brs = &mut ctx.accounts.big_red_state;
        brs.enabled = enabled;
        brs.buyback_bps = buyback_bps;
        brs.target_sol = target_sol;
        // auto_fired is intentionally untouched — the AUTO latch is terminal.
        emit!(BigRedConfigured {
            mint: m.mint,
            creator: m.creator,
            enabled,
            buyback_bps,
            target_sol,
        });
        Ok(())
    }

    /// Permissionless secondary funding: deposit extra funds into a launch's Big
    /// Red vault (e.g. to refuel post-graduation, where curve fees no longer
    /// accrue).
    ///
    /// ⚠️ IN THE MARKET'S OWN ASSET, AND THIS USED TO BE LAMPORTS UNCONDITIONALLY.
    /// The previous docblock ended "the pot is ALWAYS derived from the vault's
    /// lamports, so there is no stored counter that could desync" — true when it
    /// was written, false the moment quote markets existed. `execute_big_red`
    /// reads the pot from `big_red_quote_vault` on a quote market, so a lamport
    /// top-up credited an account the fire never looks at: Ok returned, SOL gone
    /// from the payer, buyback exactly as funded as before. The lamports stayed
    /// recoverable through reclaim's lamport sweep, so it was a capability
    /// failure rather than a loss — a quote market simply could not be refuelled,
    /// which every SOL market can do.
    ///
    /// Gated on the REQUIRED `quote_config`, not on which accounts the caller
    /// passed, so the branch cannot be skipped by omission.
    pub fn top_up_big_red(ctx: Context<TopUpBigRed>, amount: u64) -> Result<()> {
        require!(amount > 0, LaunchpadError::TradeTooSmall);
        if !ctx.accounts.quote_config.data_is_empty() {
            // QUOTE MARKET — `amount` counts the pair asset's base units, the
            // same reinterpretation every other u64 on this market takes.
            let qc: QuoteConfig = {
                let data = ctx.accounts.quote_config.try_borrow_data()?;
                let mut slice: &[u8] = &data;
                QuoteConfig::try_deserialize(&mut slice)?
            };
            let pot = ctx
                .accounts
                .big_red_quote_vault
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let from = ctx
                .accounts
                .payer_quote
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qmint = ctx
                .accounts
                .quote_mint
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qprog = ctx
                .accounts
                .quote_token_program
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            require!(qmint.key() == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
            require!(pot.mint == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
            // The payer signs for their own account; no PDA signature here.
            token_interface::transfer_checked(
                CpiContext::new(
                    qprog.to_account_info(),
                    TransferChecked {
                        from: from.to_account_info(),
                        mint: qmint.to_account_info(),
                        to: pot.to_account_info(),
                        authority: ctx.accounts.payer.to_account_info(),
                    },
                ),
                amount,
                qc.quote_decimals,
            )?;
        } else {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.payer.to_account_info(),
                        to: ctx.accounts.big_red_vault.to_account_info(),
                    },
                ),
                amount,
            )?;
        }
        Ok(())
    }

    /// Fire Big Red. Spends up to a depth-capped slice of the vault on:
    ///   LEG A — a pure buyback delivered to the creator as tokens
    ///           (`big_red_buyback_bps` of the pot), and
    ///   LEG B — a buy + two-sided LP add whose LP is delivered to the creator
    ///           (the complement, `10_000 - big_red_buyback_bps`).
    /// AUTO path is permissionless and fires AT MOST ONCE per token, once the
    /// pool's SOL reserves cross `big_red_target_sol` — but ONLY for STANDARD-tier
    /// pools (a LARGE-tier pool's thin fee can't be protected by the size cap, so
    /// it requires a MANUAL fire). MANUAL path requires the creator (or config
    /// authority) and is repeatable, gated by a minimum re-accumulated pot.
    ///
    /// Anti-sandwich: the per-fire size is capped to MAX_BIGRED_POOL_FRACTION_BPS
    /// of pool depth so the buyback's own impact stays under the STANDARD
    /// round-trip fee. `min_out`/`min_lp` are derived on-chain (never caller-set)
    /// purely to stop a `min_out = 0` fill — they are NOT a front-run defense.
    ///
    /// Atomicity: one instruction; a revert in any leg rolls back the whole fire,
    /// and the AUTO latch is written only after a fire that actually deployed
    /// funds. Within LEG B the buy and the LP-add are best-effort — if the post-buy
    /// pairing rounds to zero the LP-add is skipped and the surplus token/SOL
    /// stays in the vault to be swept by the next fire (no loss, no strand).
    pub fn execute_big_red(ctx: Context<ExecuteBigRed>) -> Result<()> {
        let (enabled, buyback_bps, target_sol, auto_fired, creator_key, mint_key) = {
            let m = &ctx.accounts.market;
            // Config and latch from the sibling PDA; identity from Market.
            let brs = &ctx.accounts.big_red_state;
            (
                brs.enabled,
                brs.buyback_bps,
                brs.target_sol,
                brs.auto_fired,
                m.creator,
                m.mint,
            )
        };
        require!(enabled, LaunchpadError::BigRedDisabled);

        // Typed snapshot of the DEX pool (consumed as UncheckedAccount; see read_pool).
        let pool0 = read_pool(&ctx.accounts.pool.to_account_info())?;
        require!(pool0.graduated, LaunchpadError::BigRedPoolNotReady);

        // Pot = lamports above the vault's rent floor, clamped to a small
        // fraction of pool depth (MAX_BIGRED_POOL_FRACTION_BPS). For a STANDARD
        // pool that keeps the buyback's OWN price impact under the DEX round-trip
        // fee, so an atomic sandwich is not profitable. LARGE-tier pools (thin
        // fee) are NOT protected by the cap and are keeper-gated below. Excess
        // over the cap carries forward in the vault for the next fire.
        // ⚠️ THE POT LIVES WHERE buy_v2 PUT IT.
        // On a quote market the creator's fee leg accrued into
        // ["bigred_vault", mint] as TOKENS; the ["bigred", mint] SystemAccount
        // holds only its rent. Reading lamports there would compute pot = 0 and
        // fail BigRedUnderfunded on a market that has been accruing all along.
        let is_quote_mkt = !ctx.accounts.quote_config.data_is_empty();
        let raw_pot = if is_quote_mkt {
            ctx.accounts
                .big_red_quote_vault
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?
                .amount
        } else {
            let rent_min = Rent::get()?.minimum_balance(0);
            ctx.accounts.big_red_vault.lamports().saturating_sub(rent_min)
        };
        let depth_cap = big_red::mul_div(
            pool0.sol_reserves,
            MAX_BIGRED_POOL_FRACTION_BPS as u64,
            BPS_DENOMINATOR,
        )?;
        let pot = raw_pot.min(depth_cap);

        // Trigger / authorization. The permissionless AUTO path is restricted to
        // STANDARD-tier pools: a LARGE-tier pool's DEX fee is too thin for the
        // size cap to make a sandwich unprofitable, so LARGE pools must be fired
        // by the creator/keeper (MANUAL).
        let large_cap = pool0.large_cap;
        let threshold_met = target_sol > 0 && pool0.sol_reserves >= target_sol;
        let is_keeper = ctx.accounts.cranker.key() == creator_key
            || ctx.accounts.cranker.key() == ctx.accounts.config.authority;
        let manual = if !auto_fired && threshold_met && !large_cap {
            // AUTO — permissionless, one-shot per token, STANDARD-tier only.
            require!(pot >= MIN_BIGRED_POT_LAMPORTS, LaunchpadError::BigRedUnderfunded);
            false
        } else {
            // MANUAL — creator/keeper, repeatable, anti-spam floor doubles as the
            // re-arm gate. Also the only path for LARGE-tier pools.
            require!(is_keeper, LaunchpadError::Unauthorized);
            // ⚠️ THE CLAMP WINS, AND THE FLOOR YIELDS TO IT.
            // `pot` is already clamped to depth_cap = 0.5% of pool depth, and
            // the anti-spam floor is an ABSOLUTE 0.1 SOL. Those two are jointly
            // unsatisfiable below 20 SOL of pool depth: 0.5% of anything under
            // 20 SOL is under 0.1 SOL, so `pot` can never reach the floor no
            // matter how much the vault holds. Graduation seeds 85 SOL, so a
            // fresh pool is fine — but a pool that trades down past 20 SOL
            // leaves the creator's accrued fees behind a feature they paid for,
            // firable only by reclaiming the vault.
            //
            // The clamp is the MEV bound and is not negotiable; the floor is
            // anti-spam on a path that is creator/keeper-only and self-funded.
            // So the floor is capped by the clamp, which makes both
            // simultaneously satisfiable at every depth by construction.
            //
            // NOT applied to the AUTO arm above, deliberately: there, failing
            // closed is the CORRECT failure. An auto-fire that cannot reach its
            // floor simply does not happen and the one-shot latch stays armed,
            // which is exactly what the minimum-fill guard exists to protect.
            // Yielding there would let a thin pool burn the latch on dust.
            let manual_floor = MIN_BIGRED_MANUAL_REFIRE_LAMPORTS.min(depth_cap);
            require!(pot >= manual_floor, LaunchpadError::BigRedUnderfunded);
            true
        };

        let buyback_sol = big_red::mul_div(pot, buyback_bps as u64, BPS_DENOMINATOR)?;
        let liquidity_sol = pot.checked_sub(buyback_sol).ok_or(LaunchpadError::MathOverflow)?;

        let vault_bump = ctx.bumps.big_red_vault;
        let seeds: &[&[u8]] = &[BIG_RED_SEED, mint_key.as_ref(), &[vault_bump]];

        // Track ACTUAL deployment so the AUTO one-shot latch is only consumed by a
        // fire that moved funds, and the event reports the real spend (not the
        // pre-deploy budget). `spent` accumulates lamports that actually left the
        // vault; `deployed` guards the no-op-fire case.
        let mut spent: u64 = 0;
        let mut deployed = false;

        // ── LEG A: pure buyback → creator's token ATA ──
        if buyback_sol >= MIN_BUY_LAMPORTS {
            let (sr, tr) = (pool0.sol_reserves, pool0.token_reserves);
            let quote =
                big_red::expected_buy_out(buyback_sol, sr, tr, large_cap, pool0.graduated)?;
            let min_out = big_red::floor_with_band(quote)?;
            sigma_dex::cpi::swap(
                CpiContext::new_with_signer(
                    ctx.accounts.dex_program.to_account_info(),
                    sigma_dex::cpi::accounts::Swap {
                        config: ctx.accounts.dex_config.to_account_info(),
                        pool: ctx.accounts.pool.to_account_info(),
                        token_mint: ctx.accounts.mint.to_account_info(),
                        pool_token: ctx.accounts.pool_token.to_account_info(),
                        user: ctx.accounts.big_red_vault.to_account_info(),
                        user_token: ctx.accounts.creator_token.to_account_info(),
                        treasury: ctx.accounts.dex_treasury.to_account_info(),
                        creator: Some(ctx.accounts.creator.to_account_info()),
                        referrer: None,
                        // Spec 5 wires these to the Big Red quote vault. Until
                        // then Big Red fires on SOL pools only — and `pool_quote`
                        // being REQUIRED means a quote pool cannot be paid by
                        // accident: swap would reject the None quote accounts.
                        pool_quote: ctx.accounts.pool_quote.to_account_info(),
                        pool_quote_vault: ctx.accounts.pool_quote_vault.as_ref().map(|a| a.to_account_info()),
                        quote_mint: ctx.accounts.quote_mint.as_ref().map(|a| a.to_account_info()),
                        // THE POT IS THE PAYER. On a quote market Big Red spends
                        // its token vault, not the user's account.
                        user_quote: ctx.accounts.big_red_quote_vault.as_ref().map(|a| a.to_account_info()),
                        treasury_quote: ctx.accounts.dex_treasury_quote.as_ref().map(|a| a.to_account_info()),
                        creator_quote: ctx.accounts.creator_quote.as_ref().map(|a| a.to_account_info()),
                        referrer_quote: ctx.accounts.referrer_quote.as_ref().map(|a| a.to_account_info()),
                        quote_token_program: ctx.accounts.quote_token_program.as_ref().map(|a| a.to_account_info()),
                        token_program: ctx.accounts.token_program.to_account_info(),
                        system_program: ctx.accounts.system_program.to_account_info(),
                    },
                    &[seeds],
                ),
                buyback_sol,
                min_out,
                true,
            )?;
            spent = spent.checked_add(buyback_sol).ok_or(LaunchpadError::MathOverflow)?;
            deployed = true;
        }

        // ── LEG B: buy + two-sided LP → creator's LP ATA ──
        let mut lp_to_creator: u64 = 0;
        if liquidity_sol > 0 {
            let lp_buy_sol = liquidity_sol / 2;
            let lp_rest = liquidity_sol
                .checked_sub(lp_buy_sol)
                .ok_or(LaunchpadError::MathOverflow)?;
            if lp_buy_sol >= MIN_BUY_LAMPORTS && lp_rest > 0 {
                // Refresh reserves after LEG A and quote the lp-buy.
                let pool1 = read_pool(&ctx.accounts.pool.to_account_info())?;
                let (sr, tr) = (pool1.sol_reserves, pool1.token_reserves);
                let quote =
                    big_red::expected_buy_out(lp_buy_sol, sr, tr, large_cap, pool1.graduated)?;
                let min_out = big_red::floor_with_band(quote)?;
                sigma_dex::cpi::swap(
                    CpiContext::new_with_signer(
                        ctx.accounts.dex_program.to_account_info(),
                        sigma_dex::cpi::accounts::Swap {
                            config: ctx.accounts.dex_config.to_account_info(),
                            pool: ctx.accounts.pool.to_account_info(),
                            token_mint: ctx.accounts.mint.to_account_info(),
                            pool_token: ctx.accounts.pool_token.to_account_info(),
                            user: ctx.accounts.big_red_vault.to_account_info(),
                            user_token: ctx.accounts.vault_token.to_account_info(),
                            treasury: ctx.accounts.dex_treasury.to_account_info(),
                            creator: Some(ctx.accounts.creator.to_account_info()),
                            referrer: None,
                        // Spec 5 wires these to the Big Red quote vault. Until
                        // then Big Red fires on SOL pools only — and `pool_quote`
                        // being REQUIRED means a quote pool cannot be paid by
                        // accident: swap would reject the None quote accounts.
                        pool_quote: ctx.accounts.pool_quote.to_account_info(),
                        pool_quote_vault: ctx.accounts.pool_quote_vault.as_ref().map(|a| a.to_account_info()),
                        quote_mint: ctx.accounts.quote_mint.as_ref().map(|a| a.to_account_info()),
                        // THE POT IS THE PAYER. On a quote market Big Red spends
                        // its token vault, not the user's account.
                        user_quote: ctx.accounts.big_red_quote_vault.as_ref().map(|a| a.to_account_info()),
                        treasury_quote: ctx.accounts.dex_treasury_quote.as_ref().map(|a| a.to_account_info()),
                        creator_quote: ctx.accounts.creator_quote.as_ref().map(|a| a.to_account_info()),
                        referrer_quote: ctx.accounts.referrer_quote.as_ref().map(|a| a.to_account_info()),
                        quote_token_program: ctx.accounts.quote_token_program.as_ref().map(|a| a.to_account_info()),
                            token_program: ctx.accounts.token_program.to_account_info(),
                            system_program: ctx.accounts.system_program.to_account_info(),
                        },
                        &[seeds],
                    ),
                    lp_buy_sol,
                    min_out,
                    true,
                )?;
                spent = spent.checked_add(lp_buy_sol).ok_or(LaunchpadError::MathOverflow)?;
                deployed = true;

                // Size the SOL side so the matched token amount never exceeds what
                // we actually bought (no ExcessTokenInput revert). Any surplus
                // token/SOL stays in the vault and is swept into the next fire.
                let pool2 = read_pool(&ctx.accounts.pool.to_account_info())?;
                ctx.accounts.vault_token.reload()?;
                let (sr2, tr2) = (pool2.sol_reserves, pool2.token_reserves);
                let available_tokens = ctx.accounts.vault_token.amount;
                let sol_pair_cap = big_red::mul_div(available_tokens, sr2, tr2)?;
                let sol_in = lp_rest.min(sol_pair_cap);
                if sol_in > 0 && available_tokens > 0 {
                    let token_in = sigma_dex::math::token_for_sol(sol_in, sr2, tr2)
                        .map_err(|_| LaunchpadError::MathOverflow)?;
                    let lp_supply = pool2.lp_supply;
                    if token_in > 0 {
                        let lp_quote = sigma_dex::math::lp_to_mint(
                            sol_in,
                            token_in,
                            sr2,
                            tr2,
                            lp_supply,
                            sigma_dex::constants::MIN_LIQUIDITY_LOCK,
                        )
                        .map_err(|_| LaunchpadError::MathOverflow)?;
                        let min_lp = big_red::floor_with_band(lp_quote)?;
                        sigma_dex::cpi::add_liquidity(
                            CpiContext::new_with_signer(
                                ctx.accounts.dex_program.to_account_info(),
                                sigma_dex::cpi::accounts::ModifyLiquidity {
                                    config: ctx.accounts.dex_config.to_account_info(),
                                    pool: ctx.accounts.pool.to_account_info(),
                                    token_mint: ctx.accounts.mint.to_account_info(),
                                    lp_mint: ctx.accounts.lp_mint.to_account_info(),
                                    pool_token: ctx.accounts.pool_token.to_account_info(),
                                    user: ctx.accounts.big_red_vault.to_account_info(),
                                    user_token: ctx.accounts.vault_token.to_account_info(),
                                    user_lp: ctx.accounts.vault_lp.to_account_info(),
                                    token_program: ctx.accounts.token_program.to_account_info(),
                                    associated_token_program: ctx
                                        .accounts
                                        .associated_token_program
                                        .to_account_info(),
                                    system_program: ctx.accounts.system_program.to_account_info(),
                                    // LEG B on a quote pool deposits the pot's
                                    // own asset. `user` above is the Big Red
                                    // PDA, so `user_quote` is its token vault.
                                    pool_quote: ctx.accounts.pool_quote.to_account_info(),
                                    pool_quote_vault: ctx.accounts.pool_quote_vault.as_ref().map(|a| a.to_account_info()),
                                    quote_mint: ctx.accounts.quote_mint.as_ref().map(|a| a.to_account_info()),
                                    user_quote: ctx.accounts.big_red_quote_vault.as_ref().map(|a| a.to_account_info()),
                                    quote_token_program: ctx.accounts.quote_token_program.as_ref().map(|a| a.to_account_info()),
                                },
                                &[seeds],
                            ),
                            sol_in,
                            available_tokens,
                            min_lp,
                        )?;
                        spent = spent.checked_add(sol_in).ok_or(LaunchpadError::MathOverflow)?;

                        // Sweep ALL minted LP (incl. any prior-round residue) to
                        // the creator's LP ATA. Vault signs.
                        ctx.accounts.vault_lp.reload()?;
                        lp_to_creator = ctx.accounts.vault_lp.amount;
                        if lp_to_creator > 0 {
                            token_interface::transfer_checked(
                                CpiContext::new_with_signer(
                                    ctx.accounts.token_program.to_account_info(),
                                    TransferChecked {
                                        from: ctx.accounts.vault_lp.to_account_info(),
                                        mint: ctx.accounts.lp_mint.to_account_info(),
                                        to: ctx.accounts.creator_lp.to_account_info(),
                                        authority: ctx.accounts.big_red_vault.to_account_info(),
                                    },
                                    &[seeds],
                                ),
                                lp_to_creator,
                                ctx.accounts.lp_mint.decimals,
                            )?;
                        }
                    }
                }
            }
        }

        // A fire must actually deploy funds — otherwise an extreme slider /
        // dust pot could let a cranker burn the AUTO one-shot (or waste a tx)
        // on a no-op. Reverting here keeps the pot and the latch intact.
        require!(deployed, LaunchpadError::BigRedUnderfunded);

        // Latch (AUTO only) + event. Written AFTER the CPIs so any revert rolls
        // the flag back too (no fired-but-undeployed strand).
        if !manual {
            ctx.accounts.big_red_state.auto_fired = true;
        }
        emit!(BigRedFired {
            mint: mint_key,
            creator: creator_key,
            manual,
            // Real lamports deployed this fire (residue carries forward), not the
            // pre-deploy budget.
            pot_spent: spent,
            buyback_sol,
            liquidity_sol,
            lp_to_creator,
        });
        Ok(())
    }

    /// Creator-only escape hatch: reclaim the vault's spendable lamports AND any
    /// stranded SPL token / LP residue back to the creator when Big Red is
    /// disabled OR no live DEX pool exists (`!migrated`), so `execute_big_red`
    /// can never deploy the pot. Gated on `migrated` (the real "a DEX pool exists"
    /// signal) rather than the launchpad's local `status`, so a graduated-but-not-
    /// migrated launch can reclaim directly without the disable dance. Leaves the
    /// vault rent-exempt. The SPL accounts are OPTIONAL — omit them when there is
    /// no token/LP residue to sweep (e.g. a never-fired launch).
    pub fn reclaim_big_red<'info>(ctx: Context<'_, '_, '_, 'info, ReclaimBigRed<'info>>) -> Result<()> {
        require!(
            !ctx.accounts.big_red_state.enabled
                || ctx.accounts.market.status != MarketStatus::Graduated
                || !ctx.accounts.market.migrated,
            LaunchpadError::BigRedNotReclaimable
        );

        let mint_key = ctx.accounts.market.mint;
        let vault_bump = ctx.bumps.big_red_vault;
        let seeds: &[&[u8]] = &[BIG_RED_SEED, mint_key.as_ref(), &[vault_bump]];
        let vault_ai = ctx.accounts.big_red_vault.to_account_info();

        // Sweep surplus tokens left in the vault token ATA by LEG B buys.
        if let (Some(vt), Some(dest)) =
            (ctx.accounts.vault_token.as_ref(), ctx.accounts.creator_token.as_ref())
        {
            if vt.amount > 0 {
                transfer_launch_token(
                    &ctx.accounts.token_program.to_account_info(),
                    vt.to_account_info(),
                    ctx.accounts.mint.to_account_info(),
                    dest.to_account_info(),
                    vault_ai.clone(),
                    ctx.remaining_accounts,
                    vt.amount,
                    ctx.accounts.mint.decimals,
                    &[seeds],
                )?;
            }
        }
        // Sweep any LP residue (rare — LEG B normally forwards all LP to the
        // creator each fire). LP mint is a DEX PDA not modeled here; the signed
        // transfer authenticates the source and SPL enforces matching mints, and
        // we require the destination to be creator-owned.
        if let (Some(vl), Some(dest)) =
            (ctx.accounts.vault_lp.as_ref(), ctx.accounts.creator_lp.as_ref())
        {
            require!(dest.owner == ctx.accounts.creator.key(), LaunchpadError::WrongTokenAccounts);
            if vl.amount > 0 {
                // ⚠️ lp_mint IS OPTIONAL AND MUST STAY SO, unlike the three mint
                // slots stage 2 made required. Those sit on buy / sell /
                // claim_presale, whose transfers ALWAYS run. This one does not:
                // reclaim is reachable on a launch that never graduated, and the
                // LP mint is created by the DEX's init_pool — so on a
                // non-graduated launch there is no account to pass and requiring
                // it fails with AccountNotInitialized (3012) on a legitimate
                // call. It is optional for exactly the reason vault_lp and
                // creator_lp are, and it is required only in here, where the LP
                // leg actually runs.
                let lp_mint = ctx
                    .accounts
                    .lp_mint
                    .as_ref()
                    .ok_or(LaunchpadError::LpMintRequired)?;
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.to_account_info(),
                        TransferChecked {
                            from: vl.to_account_info(),
                            mint: lp_mint.to_account_info(),
                            to: dest.to_account_info(),
                            authority: vault_ai.clone(),
                        },
                        &[seeds],
                    ),
                    vl.amount,
                    lp_mint.decimals,
                )?;
            }
        }

        // ── Sweep the QUOTE pot, if this market has one. ────────────────────
        // ⚠️ THE CREATOR'S ACCRUED FEES LIVE HERE ON A QUOTE MARKET, AND THIS
        //    INSTRUCTION USED TO IGNORE THEM ENTIRELY.
        // The legs above sweep the launch mint and the LP mint; the one below
        // sweeps lamports. On a quote market the redirect the creator opted into
        // put every accrued fee into ["bigred_vault", mint] as PAIR-ASSET
        // tokens, and none of those three touches it — so reclaim returned Ok
        // having moved nothing. Measured before the fix: a 50,000,000-unit pot
        // was still 50,000,000 after a successful reclaim.
        //
        // Gated on the REQUIRED quote_config rather than on whether the caller
        // bothered to pass the optionals, so a quote market cannot be reclaimed
        // as if it were a SOL one.
        if !ctx.accounts.quote_config.data_is_empty() {
            let pot = ctx
                .accounts
                .big_red_quote_vault
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let dest = ctx
                .accounts
                .creator_quote
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qmint = ctx
                .accounts
                .quote_mint
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qprog = ctx
                .accounts
                .quote_token_program
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            // WHERE it lands, checked against the creator this market recorded —
            // the same check the LP leg makes, for the same reason: a seeds
            // constraint cannot reach a caller-supplied destination.
            require!(
                dest.owner == ctx.accounts.creator.key(),
                LaunchpadError::WrongTokenAccounts
            );
            require!(pot.mint == qmint.key(), LaunchpadError::QuoteVaultMismatch);
            if pot.amount > 0 {
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        qprog.to_account_info(),
                        TransferChecked {
                            from: pot.to_account_info(),
                            mint: qmint.to_account_info(),
                            to: dest.to_account_info(),
                            authority: vault_ai.clone(),
                        },
                        &[seeds],
                    ),
                    pot.amount,
                    qmint.decimals,
                )?;
            }
        }

        // Sweep spendable lamports (above rent) last.
        let rent_min = Rent::get()?.minimum_balance(0);
        let amount = vault_ai.lamports().saturating_sub(rent_min);
        if amount > 0 {
            system_program::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: vault_ai.clone(),
                        to: ctx.accounts.creator.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
            )?;
        }
        Ok(())
    }

    /// Sweep a stalled market's accrued LP reserve to the platform treasury.
    ///
    /// ── WHY THIS EXISTS ──
    /// `lp_fee_reserve` had exactly one exit — `graduate` — which requires the
    /// curve to be bought out. Most launches never get there, so without this
    /// the 0.20% LP leg of every trade on every failed launch is stranded in a
    /// program-owned PDA that nobody can reach. That is the same fund trap
    /// already closed on the EVM curve (sweepStalledReserve), and it is a
    /// standing rule: a bucket whose only exit is a threshold most launches
    /// never cross is a permanent loss.
    ///
    /// ── PERMISSIONLESS, AND TIME-BOXED ──
    /// Anyone may call it, but only once the market is BOTH un-graduated and
    /// older than STALL_PERIOD_SECONDS. Authority-only would be a standing
    /// claim on live markets' funds; the age gate is what stops it being usable
    /// against a launch that is merely slow.
    ///
    /// It cannot touch `real_sol_reserves`, so holders keep their ability to
    /// sell back to the curve at every point, and it cannot run after
    /// graduation, where that SOL is already committed to `lp_reserved_sol`.
    pub fn sweep_stalled_lp_reserve(ctx: Context<SweepStalledLpReserve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (last_activity_at, status, amount) = {
            let m = &ctx.accounts.market;
            (
                m.last_activity_at,
                m.status,
                m.lp_fee_reserve
                    .checked_add(m.protocol_fee_reserve)
                    .ok_or(LaunchpadError::MathOverflow)?,
            )
        };
        require!(status == MarketStatus::Active, LaunchpadError::AlreadyGraduated);
        require!(
            now.saturating_sub(last_activity_at) >= STALL_PERIOD_SECONDS,
            LaunchpadError::NotStalled
        );
        require!(amount > 0, LaunchpadError::NothingToClaim);

        // ── PAY IN THE ASSET THE FEES WERE COLLECTED IN ──────────────────────
        // ⚠️ THIS WAS `debit_market` UNCONDITIONALLY, AND ON A QUOTE MARKET IT
        //    TURNED THE FUND TRAP THIS INSTRUCTION EXISTS TO CLOSE BACK ON.
        // `lp_fee_reserve` + `protocol_fee_reserve` hold PAIR-ASSET base units
        // once a QuoteConfig exists, and `debit_market` moves LAMPORTS off a
        // Market PDA that then holds nothing but rent. So every call reverted —
        // MathOverflow when the amount exceeded the spare lamports, otherwise
        // BelowRentExempt — and a stalled quote market's fees were stranded
        // permanently. Exactly what the docblock above calls "a standing rule: a
        // bucket whose only exit is a threshold most launches never cross is a
        // permanent loss."
        //
        // The one non-reverting path was worse: donate lamports to the Market PDA
        // and the sweep SUCCEEDED, paid the treasury in SOL, and zeroed both
        // quote counters — while the quote tokens stayed in the vault with
        // nothing tracking them.
        //
        // Same branch as `graduate`, including the two destination checks, for
        // the same reason: the caller here is ANONYMOUS, so an unpinned
        // destination would let them name themselves.
        let mint_key = ctx.accounts.market.mint;
        let market_bump = ctx.accounts.market.bump;
        if !ctx.accounts.quote_config.data_is_empty() {
            let qc: QuoteConfig = {
                let data = ctx.accounts.quote_config.try_borrow_data()?;
                let mut slice: &[u8] = &data;
                QuoteConfig::try_deserialize(&mut slice)?
            };
            let from = ctx
                .accounts
                .market_quote_vault
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let to = ctx
                .accounts
                .treasury_quote
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qmint = ctx
                .accounts
                .quote_mint
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            let qprog = ctx
                .accounts
                .quote_token_program
                .as_ref()
                .ok_or(LaunchpadError::QuoteVaultMismatch)?;
            require!(qmint.key() == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
            require!(to.mint == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
            require!(
                to.owner == ctx.accounts.treasury.key(),
                LaunchpadError::QuoteVaultMismatch
            );
            let seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    qprog.to_account_info(),
                    TransferChecked {
                        from: from.to_account_info(),
                        mint: qmint.to_account_info(),
                        to: to.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
                qc.quote_decimals,
            )?;
        } else {
            debit_market(&ctx.accounts.market, &ctx.accounts.treasury, amount)?;
        }
        let m = &mut ctx.accounts.market;
        m.lp_fee_reserve = 0;
        m.protocol_fee_reserve = 0;
        emit!(StalledReserveSwept { mint: m.mint, amount });
        Ok(())
    }

    /// PHASE I — buy on a QUOTE-DENOMINATED market. The buyer spends the pair
    /// asset, not SOL.
    ///
    /// ⚠️ A NEW INSTRUCTION, NOT A BRANCH IN `buy`. This mirrors the upstream
    /// shape we are copying — pump.fun kept legacy `buy` and added `buy_v2`,
    /// "a single unified interface for both SOL-paired and non-SOL-paired
    /// coins" — and it means the SOL path is not modified by quote support at
    /// all: zero changed transfer sites, zero changed ordinals, nothing to
    /// re-audit on the instruction that currently holds live markets.
    ///
    /// ⚠️ THE FEE POLICY IS NOT DUPLICATED HERE. `split_trade_fee` and
    /// `curve::*` are the same functions `buy` calls. Only the PLUMBING differs
    /// — transfer_checked instead of system_program::transfer — because only
    /// the plumbing genuinely differs. Copying the four-leg split into a second
    /// instruction would be a second source of truth about fees, which is the
    /// drift this repo has already paid for more than once.
    ///
    /// Amounts are QUOTE BASE UNITS throughout, and the Market's u64s count
    /// them: `virtual_sol`, `real_sol_reserves`, `lp_fee_reserve` and
    /// `protocol_fee_reserve` are reinterpreted, not redefined. Market keeps
    /// all 190 of its bytes; QuoteConfig names the unit.
    ///
    /// FAIRLAUNCH ONLY, DELIBERATELY. Presale modes carry a lamport-denominated
    /// hard cap and a per-contributor record, and whether a quote-denominated
    /// presale should exist is a product decision nobody has made. Refused
    /// loudly rather than half-supported.
    pub fn buy_v2<'info>(
        ctx: Context<'_, '_, '_, 'info, BuyV2<'info>>,
        quote_in: u64,
        min_tokens_out: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        {
            let m = &ctx.accounts.market;
            require!(
                m.status == MarketStatus::Active && !m.finalized,
                LaunchpadError::NotActive
            );
            require!(
                matches!(m.launch_mode, LaunchMode::FairLaunch),
                LaunchpadError::QuoteBuyFairLaunchOnly
            );
        }
        // The quote asset is the MARKET'S, never the caller's: QuoteConfig is
        // seeds-bound to this market and the mint is checked against it, so a
        // caller cannot pay in an asset of their choosing.
        require!(
            ctx.accounts.quote_config.quote_mint == ctx.accounts.quote_mint.key(),
            LaunchpadError::QuoteVaultMismatch
        );
        // ⚠️ v1 HAS A DUST FLOOR AND buy_v2 HAD ONLY `> 0`.
        // `buy` requires `sol_in >= MIN_BUY_LAMPORTS` (constants.rs:101). buy_v2
        // required merely non-zero, so the quote path had no floor at all. Every
        // buy writes the Market, both vaults, Big Red's vault and the creator's
        // ATA, and rewrites `last_activity_at` — which is the same clock
        // `sweep_stalled_lp_reserve` reads, so one-unit trades could hold a dead
        // market off the 90-day sweep indefinitely.
        //
        // MIRRORED, not chosen: the identical MIN_BUY_LAMPORTS v1 uses. That is
        // only sound because `init_quote_config` now admits 9-decimal pair assets
        // only (QUOTE_DECIMALS_SUPPORTED), so 1_000_000 raw is the same relative
        // floor here as on a SOL market. Against a 6-decimal asset the same
        // constant would have been a 1000x stricter floor in real terms — the
        // scale defect this branch closed one commit earlier.
        require!(quote_in >= MIN_BUY_LAMPORTS, LaunchpadError::TradeTooSmall);

        let (virtual_quote, virtual_token, real_token_reserves) = {
            let m = &ctx.accounts.market;
            (m.virtual_sol, m.virtual_token, m.real_token_reserves)
        };

        // The amount the fee is charged ON — `quote_in` on a normal buy, the
        // CLAMPED total on a curve-exhausting one. Every leg derives from it.
        let mut fee_base = quote_in;
        let mut fee = curve::fee_cut(fee_base, trade_fee_bps)?;
        let mut quote_for_curve = quote_in.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        let mut tokens_out = curve::buy_tokens_out(virtual_quote, virtual_token, quote_for_curve)?;

        // ── THE GRADUATING BUY. WITHOUT THIS CLAMP A QUOTE MARKET CANNOT
        //    GRADUATE AT ALL. ──
        // This began life as `require!(tokens_out <= real_token_reserves,
        // InsufficientCurveTokens)` — the strict half of the hazard `buy`
        // documents at length a thousand lines up. `buy` clamps the tokens AND
        // re-bases the charge; buy_v2 did neither, it simply refused.
        //
        // That is not a conservative choice, it is a dead end. The curve
        // exhausts DETERMINISTICALLY at the graduation threshold, so the buy
        // that would carry `real_sol_reserves` across the line is exactly the
        // buy whose `tokens_out` exceeds what is left. Every such buy reverted,
        // `graduate` requires `real_sol >= threshold`, and no sequence of buys
        // reaches it except one that lands on the boundary to the base unit.
        // A quote market was unbuyable-out and therefore ungraduatable — found
        // by a runtime test, invisible to every source-reading gate, because
        // the instruction is present and correct-looking.
        //
        // Same fix as `buy`: sell only what remains, invert the curve for that
        // amount, and charge only that. `.min(quote_in)` because `gross_up`
        // rounds up and must never exceed what the user authorised.
        if tokens_out > real_token_reserves {
            tokens_out = real_token_reserves; // never over-sell the curve
            let needed = curve::sol_in_for_tokens(virtual_quote, virtual_token, tokens_out)?;
            let charged = curve::gross_up(needed, trade_fee_bps)?.min(quote_in);
            fee_base = charged;
            fee = curve::fee_cut(fee_base, trade_fee_bps)?;
            quote_for_curve = charged.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        }
        require!(tokens_out > 0, LaunchpadError::InsufficientCurveTokens);
        require!(tokens_out >= min_tokens_out, LaunchpadError::SlippageExceeded);

        // ONE formula, the same one `buy` uses. See split_trade_fee.
        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        let treasury_cut = legs
            .referral
            .checked_add(legs.treasury)
            .ok_or(LaunchpadError::MathOverflow)?;
        let to_vault = quote_for_curve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(treasury_cut))
            .ok_or(LaunchpadError::MathOverflow)?;

        let qdec = ctx.accounts.quote_config.quote_decimals;

        // Principal + the HELD legs ride into the curve's quote vault, exactly
        // as they ride into the Market PDA's lamports on a SOL market.
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.quote_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.user_quote.to_account_info(),
                    mint: ctx.accounts.quote_mint.to_account_info(),
                    to: ctx.accounts.quote_vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            to_vault,
            qdec,
        )?;

        // ── The creator leg. THE ONLY LEG THAT LEAVES DURING BONDING. ──
        // Big Red enabled: into ["bigred_vault", mint], the creator's buyback
        // pot in the pair asset. Disabled: straight to the creator's own quote
        // account. Custody never leaves the creator either way.
        if creator_slice > 0 {
            let dest = if ctx.accounts.big_red_state.enabled {
                ctx.accounts.big_red_quote_vault.to_account_info()
            } else {
                ctx.accounts.creator_quote.to_account_info()
            };
            token_interface::transfer_checked(
                CpiContext::new(
                    ctx.accounts.quote_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.user_quote.to_account_info(),
                        mint: ctx.accounts.quote_mint.to_account_info(),
                        to: dest,
                        authority: ctx.accounts.user.to_account_info(),
                    },
                ),
                creator_slice,
                qdec,
            )?;
        }

        // Tokens out: identical to `buy` — the launch token side does not care
        // what the quote asset is.
        let mint_key = ctx.accounts.market.mint;
        let vault_seeds: &[&[u8]] = &[
            VAULT_SEED,
            mint_key.as_ref(),
            b"auth",
            &[ctx.accounts.market.vault_bump],
        ];
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.vault.to_account_info(),
            ctx.remaining_accounts,
            tokens_out,
            ctx.accounts.mint.decimals,
            &[vault_seeds],
        )?;

        let m = &mut ctx.accounts.market;
        m.virtual_sol = m.virtual_sol.checked_add(quote_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_token = m.virtual_token.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_add(quote_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(treasury_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.last_activity_at = Clock::get()?.unix_timestamp;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: true,
            sol_amount: quote_for_curve.checked_add(fee).ok_or(LaunchpadError::MathOverflow)?,
            token_amount: tokens_out,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
        });
        Ok(())
    }

    /// PHASE I — sell back to a QUOTE-DENOMINATED market. The symmetric exit
    /// to `buy_v2`: the seller receives the pair asset, not SOL.
    ///
    /// Same shape and same reasons as buy_v2 — a NEW instruction so `sell` is
    /// untouched, and the SAME `split_trade_fee` / `curve::*` helpers so the
    /// fee policy is not duplicated.
    ///
    /// ⚠️ THE DIRECTION OF THE QUOTE LEG IS THE ONE REAL DIFFERENCE FROM
    /// buy_v2. On a buy the payer is the USER and signs for themselves. On a
    /// sell the payer is the CURVE, so every quote transfer is signed by the
    /// Market PDA — the same authority `debit_market` uses to move lamports on
    /// the SOL path, which is why the quote vault was given that authority at
    /// init rather than a vault-specific one.
    pub fn sell_v2<'info>(
        ctx: Context<'_, '_, '_, 'info, SellV2<'info>>,
        tokens_in: u64,
        min_quote_out: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        {
            let m = &ctx.accounts.market;
            require!(
                m.status == MarketStatus::Active && !m.finalized,
                LaunchpadError::NotActive
            );
            require!(
                matches!(m.launch_mode, LaunchMode::FairLaunch),
                LaunchpadError::QuoteBuyFairLaunchOnly
            );
        }
        require!(
            ctx.accounts.quote_config.quote_mint == ctx.accounts.quote_mint.key(),
            LaunchpadError::QuoteVaultMismatch
        );
        require!(tokens_in > 0, LaunchpadError::TradeTooSmall);

        // ── MEASURE WHAT ARRIVES, THEN PRICE IT — exactly as `sell` does. ──
        let vault_before = ctx.accounts.vault_token.amount;
        transfer_launch_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.vault_token.to_account_info(),
            ctx.accounts.user.to_account_info(),
            ctx.remaining_accounts,
            tokens_in,
            ctx.accounts.mint.decimals,
            &[],
        )?;
        ctx.accounts.vault_token.reload()?;
        let received = ctx
            .accounts
            .vault_token
            .amount
            .checked_sub(vault_before)
            .ok_or(LaunchpadError::MathOverflow)?;
        require!(received > 0, LaunchpadError::TradeTooSmall);

        let (virtual_quote, virtual_token, reserves) = {
            let m = &ctx.accounts.market;
            (m.virtual_sol, m.virtual_token, m.real_sol_reserves)
        };
        // CLAMP, DO NOT REVERT — and re-derive the fee on the clamped gross,
        // exactly as `sell` does. Deriving the legs from the clamped figure is
        // what stops a second base drifting away from the fee.
        let mut quote_out_gross = curve::sell_sol_out(virtual_quote, virtual_token, received)?;
        if quote_out_gross > reserves {
            quote_out_gross = reserves;
        }
        let fee = curve::fee_cut(quote_out_gross, trade_fee_bps)?;
        let quote_out = quote_out_gross.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        require!(quote_out >= min_quote_out, LaunchpadError::SlippageExceeded);

        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        let treasury_cut = legs
            .referral
            .checked_add(legs.treasury)
            .ok_or(LaunchpadError::MathOverflow)?;

        let mint_key = ctx.accounts.market.mint;
        let market_bump = ctx.accounts.market.bump;
        let qdec = ctx.accounts.quote_config.quote_decimals;
        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];

        // Quote out: curve vault -> seller. Signed by the Market PDA.
        if quote_out > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.quote_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.quote_vault.to_account_info(),
                        mint: ctx.accounts.quote_mint.to_account_info(),
                        to: ctx.accounts.user_quote.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[market_seeds],
                ),
                quote_out,
                qdec,
            )?;
        }

        // The creator leg — again the ONLY leg that leaves during bonding, and
        // again into the creator's own custody on both branches.
        if creator_slice > 0 {
            let dest = if ctx.accounts.big_red_state.enabled {
                ctx.accounts.big_red_quote_vault.to_account_info()
            } else {
                ctx.accounts.creator_quote.to_account_info()
            };
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.quote_token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.quote_vault.to_account_info(),
                        mint: ctx.accounts.quote_mint.to_account_info(),
                        to: dest,
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[market_seeds],
                ),
                creator_slice,
                qdec,
            )?;
        }

        let m = &mut ctx.accounts.market;
        m.virtual_token = m.virtual_token.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_sol = m.virtual_sol.checked_sub(quote_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(quote_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(treasury_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.last_activity_at = Clock::get()?.unix_timestamp;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: false,
            sol_amount: quote_out_gross,
            // What the curve absorbed: equal to tokens_in for a plain mint,
            // net of the Bagwork tax for a Bagwork one.
            token_amount: received,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
        });
        Ok(())
    }

    /// PHASE I — name this market's quote asset. ["quote", mint].
    ///
    /// Creates three accounts in ONE instruction, and the bundling is the
    /// point: `QuoteConfig`, the curve's quote vault, and BIG RED's quote
    /// vault. A quote market therefore cannot exist in a state where the
    /// creator's fee leg — which is denominated in the pair asset, per
    /// pump.fun's own FAQ — has nowhere to land.
    ///
    /// ⚠️ BEFORE ANY FUNDS, OR NOT AT ALL. Switching denomination mid-curve
    /// would reinterpret reserves already collected: 30_000_000_000 lamports
    /// silently becoming 30_000_000_000 USDC base units is a 100,000x
    /// revaluation of a live market. Refused unless the curve is untouched.
    pub fn init_quote_config(ctx: Context<InitQuoteConfig>) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
        // ⚠️ FAIRLAUNCH ONLY, BECAUSE THE OTHER MODES HAVE NO BUY PATH AT ALL.
        // buy_v2's own docblock already settled the policy — "FAIRLAUNCH ONLY,
        // DELIBERATELY … whether a quote-denominated presale should exist is a
        // product decision nobody has made. Refused loudly rather than
        // half-supported." This is the boundary where that refusal belongs.
        // Enforced only at buy time, it produced exactly the half-support the
        // docblock says it avoided:
        //   • `buy_v2` refuses a presale mode (QuoteBuyFairLaunchOnly)
        //   • `buy` is the ONLY contribution path for PresaleFixed and
        //     PresaleWhitelist, and refuses a quote market (QuoteMarketUseV2)
        //     because it would credit LAMPORTS to a quote-denominated curve
        // Both doors shut, by two correct changes that never met. The market was
        // bricked at creation with no instruction able to take money, while the
        // creator had already paid non-refundable rent for QuoteConfig, the
        // curve's quote vault and Big Red's quote vault — none of which has a
        // close path. `init` means there was no second attempt on that mint.
        //
        // Same error as buy_v2, deliberately: one restriction stated once, so the
        // message at creation is the message the first buy would have given. A
        // new variant would let the two drift.
        require!(
            matches!(m.launch_mode, LaunchMode::FairLaunch),
            LaunchpadError::QuoteBuyFairLaunchOnly
        );
        // "Untouched" measured on every accumulator that can hold value, not
        // just the headline one. A presale contribution is funds too.
        require!(
            m.real_sol_reserves == 0
                && m.total_contributed == 0
                && m.lp_fee_reserve == 0
                && m.protocol_fee_reserve == 0,
            LaunchpadError::QuoteConfigTooLate
        );
        // ⚠️ THE SCALE IS NOT EXPRESSIBLE FOR AN ASSET THAT IS NOT 9-DECIMAL, SO
        //    THE ASSET IS REFUSED RATHER THAN HALF-SUPPORTED.
        // This program carries the curve's scale as two LAMPORT LITERALS:
        // INIT_VIRTUAL_SOL (30 * 1e9) seeds `m.virtual_sol` at creation, and
        // GRADUATION_SOL_THRESHOLD (85 * 1e9) is what `graduate` compares
        // `real_sol_reserves` against. Neither is rescaled here — QuoteConfig has
        // no scale field — so on a quote market those same raw u64s are
        // reinterpreted as the pair asset's base units. The curve's SHAPE survives
        // (85/30 either way); its ABSOLUTE SCALE becomes SOL's nine decimals.
        //
        // Measured against this repo's own registry, src/lib/launchpad/quoteAssets.ts,
        // whose `initVirtualQuoteRaw` is 2_700_000_000 for a $1-pegged 6dp asset:
        //   9dp   bar 85_000_000_000 = 85 SOL          — exact, the constants' own basis
        //   6dp   bar 85_000_000_000 = 85,000 USDC     — registry calls for 7,650. 11.11x
        //   18dp  bar 85e9 / 1e18 ≈ 0.000000085 units  — graduates on the first dust buy
        //
        // Both directions are reachable: the creator supplies `quote_mint` and
        // nothing constrains it. `InitQuoteConfig` has no allowlist, and
        // `reject_hazardous_quote_mint` below inspects mint EXTENSIONS only, never
        // decimals. So the low direction is attacker-chosen.
        //
        // contracts/evm/SigmaBondingCurve.sol:57 already states the principle this
        // breaks: "The quote scale is a DEPLOY PARAMETER (`initVirtualQuote`), not a
        // constant, because the GRADUATION POINT IS PER-CHAIN while the curve's
        // shape is not." That contract keeps only the RATIO as a constant
        // (GRADUATION_NUM / GRADUATION_DEN = 85/30) and takes the scale in.
        //
        // Wiring the registry's per-asset scale in here is a SEPARATE, SEQUENCED
        // ROUND: it needs a per-asset scale the program can trust, which means an
        // authority-written on-chain registry — a new account, a new admin
        // instruction and an appended account on this struct. Shipping that
        // mid-review is how the next critical arrives; this branch has already had
        // two account-ordinal incidents. So the boundary holds the line instead,
        // exactly as the FairLaunch-only refusal above does: one restriction,
        // stated once, at creation, rather than a market that can take money it
        // cannot price.
        //
        // REMOVING THIS require! WITHOUT SHIPPING THE SCALE re-opens both
        // directions. scripts/verify-quote-registry.ts §9 is the gate that says so:
        // it binds every calibrated asset in the registry to the constants this
        // program actually applies, and it fails unless the asset's scale reaches
        // the program OR the program refuses that asset.
        require!(
            ctx.accounts.quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED,
            LaunchpadError::QuoteScaleUnsupported
        );
        reject_hazardous_quote_mint(&ctx.accounts.quote_mint.to_account_info())?;

        let qc = &mut ctx.accounts.quote_config;
        qc.mint = m.mint;
        qc.quote_mint = ctx.accounts.quote_mint.key();
        // READ FROM THE MINT AND STORED. Re-deriving decimals per trade from a
        // passed account is a decimals value the caller chooses.
        qc.quote_decimals = ctx.accounts.quote_mint.decimals;
        // Likewise the token program: a CPI's dispatch target must be pinned by
        // the market, never by whoever builds the transaction.
        qc.quote_token_program = ctx.accounts.quote_token_program.key();
        qc.vault_bump = ctx.bumps.quote_vault;
        qc.big_red_vault_bump = ctx.bumps.big_red_quote_vault;
        qc.bump = ctx.bumps.quote_config;

        emit!(QuoteConfigInitialised {
            mint: qc.mint,
            quote_mint: qc.quote_mint,
            quote_decimals: qc.quote_decimals,
            quote_token_program: qc.quote_token_program,
        });
        Ok(())
    }
}

/// The quote asset's mint must not be able to move value behind the curve's
/// back. Mirrors sigma-dex's `reject_hazardous_mint_extensions`, applied to the
/// QUOTE side — a transfer fee makes the stored reserve disagree with the vault
/// on every single transfer, and a transfer hook puts arbitrary code on the
/// value path.
fn reject_hazardous_quote_mint(mint: &AccountInfo) -> Result<()> {
    use anchor_spl::token_interface::spl_token_2022::extension::{
        BaseStateWithExtensions, ExtensionType, StateWithExtensions,
    };
    if *mint.owner == anchor_spl::token::ID {
        return Ok(());
    }
    let data = mint.try_borrow_data()?;
    let state =
        StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(
            &data,
        )?;
    for ext in state.get_extension_types()? {
        match ext {
            ExtensionType::TransferFeeConfig => {
                return Err(LaunchpadError::QuoteMintHasTransferFee.into())
            }
            ExtensionType::TransferHook => {
                return Err(LaunchpadError::QuoteMintHasTransferHook.into())
            }
            _ => {}
        }
    }
    Ok(())
}

/* ── Helper: debit curve SOL from the program-owned Market PDA ───────────── */

fn debit_market<'info>(
    market: &Account<'info, Market>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    // Curve SOL on the PDA = rent + real_sol_reserves; debiting against the
    // tracked reserves never dips into rent.
    let mi = market.to_account_info();
    let after = mi.lamports().checked_sub(amount).ok_or(LaunchpadError::MathOverflow)?;
    // Defense-in-depth (mirrors the DEX's debit_pool): never let a lamport debit
    // drop the program-owned Market PDA below rent-exemption, regardless of any
    // reserve-accounting drift in the callers.
    let rent_min = Rent::get()?.minimum_balance(mi.data_len());
    require!(after >= rent_min, LaunchpadError::BelowRentExempt);
    **mi.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(())
}

/* ── Helper: read a typed snapshot of the Sigma DEX pool ─────────────────────
 * `execute_big_red` consumes the DEX pool as an UncheckedAccount (so the foreign
 * `Pool`/`Config` type names can't collide with the launchpad's own in the IDL),
 * then deserializes a snapshot here to read its reserves/tier. The account is
 * seed-bound to market.mint under the DEX program, and `try_deserialize` checks
 * the account discriminator, so a non-pool account is rejected. Returns an OWNED
 * copy and releases the data borrow, so subsequent CPIs can re-borrow it. */
fn read_pool(ai: &AccountInfo) -> Result<sigma_dex::state::Pool> {
    // Self-defending owner check so the helper is safe even if a future caller
    // passes an account that isn't seed-bound to the DEX program. A PDA of
    // sigma_dex::ID can only be owned by the DEX, so this closes any spoofed-pool
    // vector independent of the caller's account constraints.
    require!(ai.owner == &sigma_dex::ID, LaunchpadError::BigRedPoolNotReady);
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    sigma_dex::state::Pool::try_deserialize(&mut slice)
        .map_err(|_| LaunchpadError::BigRedPoolNotReady.into())
}

/* ── Accounts ───────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    // ── ONLY THE UPGRADE AUTHORITY MAY CLAIM THIS CONFIG ──
    // Without this, the config PDA is claimable by whoever calls first after a
    // fresh deploy: they name themselves `authority` and `platform_treasury`, which is
    // a total takeover of the fee stream needing no exploit — just being
    // earlier. The window is small by hand and reliably winnable by a bot
    // watching for the deploy transaction.
    //
    // Binding it to the BPF upgrade authority needs no new secret: whoever can
    // upgrade the program is already trusted with strictly more power than
    // this instruction grants. The ProgramData account is bound by its OWN
    // derivation — the PDA of [program_id] under the BPF upgradeable loader —
    // so a caller cannot substitute another program's ProgramData on which
    // THEY are the upgrade authority.
    //
    // Three sibling programs already carried this; these two were missed.
    #[account(
        seeds = [crate::ID.as_ref()],
        seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        bump,
        constraint = program_data.upgrade_authority_address == Some(payer.key()) @ LaunchpadError::Unauthorized,
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct CreateLaunch<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, mint.key().as_ref()],
        bump
    )]
    pub market: Account<'info, Market>,
    /// New SPL mint (client supplies a fresh keypair). Authority = market PDA,
    /// revoked after the supply is minted.
    #[account(
        init,
        payer = creator,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = market,
    )]
    pub mint: InterfaceAccount<'info, Mint>,
    /// Vault token account holding the full supply. Authority = Vault PDA.
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault,
    )]
    pub vault_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Vault PDA — token-account authority + signer seed only (no data).
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// Big Red config + latch for this launch. Created for EVERY launch, Big Red
    /// on or off, so buy/sell can REQUIRE it rather than read its absence as
    /// "disabled" — which a caller could then forge by omission.
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Account<'info, BigRedState>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct Buy<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Vault PDA authority (signer seeds).
    #[account(seeds = [VAULT_SEED, market.mint.as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: fee recipient = config.platform_treasury. Enforced by the
    /// `address =` constraint on the next line, not in the handler.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    /// CHECK: creator fee recipient, pinned to `market.creator` by the
    /// `address =` constraint below, so it cannot be redirected by a caller.
    ///
    /// ⚠️ ORDINAL 7, AND THE ORDINAL IS THE ABI. Anchor matches accounts
    /// POSITIONALLY: drop this slot and every later account shifts one position
    /// left, which surfaces as the `contribution` SEED CHECK failing on every
    /// buy — an error naming an account that is not the problem. This docblock
    /// used to justify the slot by fork/main parity; the fork is gone (Phase C
    /// merged it in) and the reason is now simpler and stronger — it is a live
    /// instruction's wire format.
    ///
    /// `address =` is a PINNED ADDRESS, NOT A PDA, so no client can derive it.
    /// `accountsPartial` throws "Account `creator` not provided" if it is
    /// omitted, which is exactly how four tests in tests/big-red.ts failed the
    /// first time that suite was ever executed. Callers must read it off the
    /// Market. Anything appended for Token-2022 goes AFTER system_program.
    #[account(mut, address = market.creator)]
    pub creator: AccountInfo<'info>,
    /// Per-contributor record — WRITTEN by PRESALE_FIXED only, but CREATED on
    /// every launch mode. `init_if_needed` is an ACCOUNT CONSTRAINT: Anchor runs
    /// it before the handler and cannot see `launch_mode`, so a FairLaunch /
    /// PresaleWhitelist buy initialises this PDA too, at the buyer's expense
    /// (8 + Contribution::INIT_SPACE = 82 bytes ≈ 0.00146 SOL rent), and the
    /// curve branch never writes it — it is left zeroed (market/user =
    /// Pubkey::default, amount = 0, bump = 0). Once per (market, buyer), not per
    /// buy: the PDA is reused after the first. No instruction in this program
    /// closes a Contribution, so that rent is unrecoverable, and a buyer funded
    /// for exactly `sol_in` + tx fee fails their FIRST buy on the rent, not on
    /// anything the error text names. `claim_presale` can never reach one of
    /// these rows (WrongMode, then `has_one = user` vs a default pubkey).
    /// The real fix is `Option<Account<'info, Contribution>>`, but that changes
    /// the IDL and the account ORDINALS `buildBuyInstruction` /
    /// `bigRedVaultKeys` emit (src/lib/solana/programs.ts), so it is gated on a
    /// redeploy, not a source edit. Do not read this slot as presale-only.
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Contribution::INIT_SPACE,
        seeds = [CONTRIBUTION_SEED, market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub contribution: Account<'info, Contribution>,
    /// Big Red vault — present (and seed-checked) only when this launch has Big
    /// Red enabled; the redirected creator slice is credited here. Optional so
    /// non-Big-Red callers need not pass it (disabled path is unchanged).
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: Option<SystemAccount<'info>>,
    /// Big Red config + latch — PDA ["bigred_state", mint]. REQUIRED, not
    /// optional: it decides whether the creator's fee slice goes to their
    /// buyback vault or their wallet, and that is not a trader's choice to make
    /// by omitting an account. Created for every launch by create_launch, so it
    /// always exists.
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Account<'info, BigRedState>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    /// ── REQUIRED SINCE STAGE 2 ──────────────────────────────────────────
    /// `transfer_checked` needs the mint and its decimals, and every client now
    /// sends it (shipped to production in the same release as the stage-1
    /// program). Stage 1 carried this as `Option<>` plus the crate's
    /// `allow-missing-optionals` feature so unredeployed clients kept working;
    /// both are gone. THE ACCOUNT COUNT IS UNCHANGED — this was already the
    /// last slot, so making it required moves no ordinal and breaks no caller
    /// that was already sending it.
    #[account(address = market.mint @ LaunchpadError::WrongTokenAccounts)]
    pub mint: InterfaceAccount<'info, Mint>,
    // ── APPENDED, AND REQUIRED. ──────────────────────────────────────────
    /// CHECK: ["quote", mint] on THIS program. Existence only — empty means
    /// the market is SOL-denominated and this instruction is the right one.
    ///
    /// ⚠️ NOT `Option<>`, AND THAT IS THE ENTIRE GATE.
    /// An optional slot is one the caller closes by passing null, which is the
    /// exact bypass it exists to stop — the same reasoning already written on
    /// `big_red_state` a few slots up. Seeds-bound, so Anchor DERIVES the
    /// address from `market.mint`; a caller cannot substitute an unrelated
    /// empty account to pose as a SOL market.
    ///
    /// Appended after `mint`, which was already the last slot: no existing
    /// ordinal moves.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Sell<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: fee recipient = config.platform_treasury.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    /// CHECK: creator fee recipient, pinned to `market.creator`. See Buy.
    #[account(mut, address = market.creator)]
    pub creator: AccountInfo<'info>,
    /// Big Red vault — credited the redirected creator slice when enabled.
    /// Optional; absent on the disabled path.
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: Option<SystemAccount<'info>>,
    /// Big Red config + latch — PDA ["bigred_state", mint]. REQUIRED, not
    /// optional: it decides whether the creator's fee slice goes to their
    /// buyback vault or their wallet, and that is not a trader's choice to make
    /// by omitting an account. Created for every launch by create_launch, so it
    /// always exists.
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Account<'info, BigRedState>,
    pub token_program: Interface<'info, TokenInterface>,
    /// ── REQUIRED SINCE STAGE 2 ──────────────────────────────────────────
    /// `transfer_checked` needs the mint and its decimals, and every client now
    /// sends it (shipped to production in the same release as the stage-1
    /// program). Stage 1 carried this as `Option<>` plus the crate's
    /// `allow-missing-optionals` feature so unredeployed clients kept working;
    /// both are gone. THE ACCOUNT COUNT IS UNCHANGED — this was already the
    /// last slot, so making it required moves no ordinal and breaks no caller
    /// that was already sending it.
    #[account(address = market.mint @ LaunchpadError::WrongTokenAccounts)]
    pub mint: InterfaceAccount<'info, Mint>,
    // ── APPENDED, AND REQUIRED. ──────────────────────────────────────────
    /// CHECK: ["quote", mint] on THIS program. Existence only — empty means
    /// the market is SOL-denominated and this instruction is the right one.
    ///
    /// ⚠️ NOT `Option<>`, AND THAT IS THE ENTIRE GATE.
    /// An optional slot is one the caller closes by passing null, which is the
    /// exact bypass it exists to stop — the same reasoning already written on
    /// `big_red_state` a few slots up. Seeds-bound, so Anchor DERIVES the
    /// address from `market.mint`; a caller cannot substitute an unrelated
    /// empty account to pose as a SOL market.
    ///
    /// Appended after `mint`, which was already the last slot: no existing
    /// ordinal moves.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Graduate<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: fee recipient = config.platform_treasury.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    pub signer: Signer<'info>,
    // ── Phase I quote accounts (APPENDED — ordinals above are unchanged) ──
    /// CHECK: ["quote", mint] on THIS program. Existence only: empty means the
    /// market is SOL-denominated. REQUIRED, and seeds-bound so the client
    /// DERIVES it — a caller cannot skip the quote branch by omitting it.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// The curve's quote vault — source of the treasury leg on a quote market.
    #[account(mut, seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()], bump)]
    pub market_quote_vault: Option<InterfaceAccount<'info, TokenAccount>>,
    /// A token account the PINNED treasury owns, in the market's quote asset.
    /// Checked in the handler against `config.platform_treasury` and the
    /// QuoteConfig's mint, not merely typed.
    ///
    /// NOT `init_if_needed`: `graduate` is retryable, so a missing destination
    /// is a revert-and-retry, never a fund trap. The keeper creates it
    /// idempotently before it cranks.
    #[account(mut)]
    pub treasury_quote: Option<InterfaceAccount<'info, TokenAccount>>,
    pub quote_mint: Option<InterfaceAccount<'info, Mint>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
}

#[derive(Accounts)]
pub struct SweepStalledLpReserve<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: pinned to config.platform_treasury, exactly as on buy/sell. The
    /// caller is anonymous, so an unpinned destination would let them name
    /// themselves.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    pub caller: Signer<'info>,
    // ── PHASE I, APPENDED AFTER EVERY PRE-EXISTING SLOT ──────────────────────
    /// CHECK: ["quote", mint]. Existence only — empty means the fee reserves are
    /// lamports. REQUIRED and seeds-bound: an optional probe is one an anonymous
    /// caller closes by omitting it, which would re-open the lamport path on a
    /// quote market.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// The curve's quote vault — where a quote market's fee reserves actually sit.
    #[account(mut, seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()], bump)]
    pub market_quote_vault: Option<InterfaceAccount<'info, TokenAccount>>,
    /// Destination. Checked in the handler against the PINNED treasury by OWNER
    /// and against the QuoteConfig's mint — the caller is anonymous, so an
    /// unpinned destination would let them name themselves.
    #[account(mut)]
    pub treasury_quote: Option<InterfaceAccount<'info, TokenAccount>>,
    pub quote_mint: Option<InterfaceAccount<'info, Mint>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
}

#[derive(Accounts)]
pub struct ClaimPresale<'info> {
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Vault PDA authority (signer seeds).
    #[account(seeds = [VAULT_SEED, market.mint.as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [CONTRIBUTION_SEED, market.key().as_ref(), user.key().as_ref()],
        bump = contribution.bump,
        has_one = user,
    )]
    pub contribution: Account<'info, Contribution>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    /// ── REQUIRED SINCE STAGE 2 ──────────────────────────────────────────
    /// `transfer_checked` needs the mint and its decimals, and every client now
    /// sends it (shipped to production in the same release as the stage-1
    /// program). Stage 1 carried this as `Option<>` plus the crate's
    /// `allow-missing-optionals` feature so unredeployed clients kept working;
    /// both are gone. THE ACCOUNT COUNT IS UNCHANGED — this was already the
    /// last slot, so making it required moves no ordinal and breaks no caller
    /// that was already sending it.
    #[account(address = market.mint @ LaunchpadError::WrongTokenAccounts)]
    pub mint: InterfaceAccount<'info, Mint>,
}

#[derive(Accounts)]
pub struct Migrate<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, mint.key().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub mint: InterfaceAccount<'info, Mint>,
    /// CHECK: launchpad vault authority PDA (signs the token move).
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// Launchpad token vault holding the LP-reserved tokens.
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault_token: InterfaceAccount<'info, TokenAccount>,
    // ── Sigma DEX side (pool must already be init_pool'd by the client) ──
    pub dex_program: Program<'info, SigmaDex>,
    /// CHECK: DEX config PDA — validated by the DEX seed_pool CPI.
    pub dex_config: UncheckedAccount<'info>,
    /// CHECK: DEX pool PDA — validated by the DEX seed_pool CPI; receives LP SOL.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: DEX pool token vault — validated by the DEX seed_pool CPI.
    #[account(mut)]
    pub pool_token: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,

    // ── PHASE I, APPENDED AFTER EVERY PRE-EXISTING SLOT ──────────────────────
    // ⚠️ THESE SIX WERE INSERTED AT ORDINAL 9, WHICH MOVED token_program 9 -> 15.
    // Anchor matches POSITIONALLY. The FIRST review of this branch raised it and
    // REFUTED it; `git show 678bda46` says the refutation was wrong, and the
    // second review raised it again. Re-appended for the same reason SeedPool was
    // (7e7443d1): a client built against the pre-Phase-I IDL sends ten accounts,
    // and under the inserted order its `token_program` landed in the
    // `quote_config` slot — a seeds-checked UncheckedAccount — so the failure
    // surfaced as a seed error naming an account that was not the problem.
    //
    // Every TS caller moved in the same commit as the insert, so nothing was
    // broken in this tree. The invariant is the point: an append degrades in the
    // SAFE direction — extra trailing accounts are IGNORED, measured, a 14-key
    // buy succeeded against 13-account bytecode — and an insert does not.
    /// CHECK: ["quote", mint] on THIS program. Existence only — empty means the
    /// market is SOL-denominated. REQUIRED so the quote path cannot be skipped.
    #[account(seeds = [QUOTE_SEED, mint.key().as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// The market's quote vault — source of the LP quote leg on a quote market.
    #[account(mut, seeds = [QUOTE_VAULT_SEED, mint.key().as_ref()], bump)]
    pub market_quote_vault: Option<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: ["pool_quote", mint] on the DEX — passed through to seed_pool.
    /// Seeds given so a client can DERIVE it rather than having to know the
    /// DEX's seed scheme; without them every existing migrate caller would have
    /// to be edited to pass an account it cannot compute.
    #[account(
        mut,
        seeds = [sigma_dex::constants::POOL_QUOTE_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub pool_quote: UncheckedAccount<'info>,
    /// CHECK: the pool's quote vault — destination, and what seed_pool snapshots.
    #[account(mut)]
    pub pool_quote_vault: Option<UncheckedAccount<'info>>,
    pub quote_mint: Option<InterfaceAccount<'info, Mint>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
    /// Rent for the PoolQuote + its vault on a quote market. Pays and receives
    /// nothing else — `migrate` grants no authority to whoever signs it.
    /// Required rather than Optional: every transaction already has a fee
    /// payer, and a conditional ordinal is a worse trade than one account.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
    // ── BAGWORK, APPENDED AFTER EVERY PRE-EXISTING SLOT, BOTH OPTIONAL ──────
    // Present on a Bagwork launch so the graduation seed can be made whole
    // (see the handler). Absent on a plain launch: an omitted optional
    // resolves to None, and an append degrades in the safe direction.
    pub bagwork_program: Option<Program<'info, SigmaBagwork>>,
    /// CHECK: ["bagwork", mint] on sigma_bagwork, verified by the CPI.
    #[account(mut)]
    pub bagwork_config: Option<UncheckedAccount<'info>>,
}

#[derive(Accounts)]
pub struct CreateLaunchBagwork<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, mint.key().as_ref()],
        bump
    )]
    pub market: Box<Account<'info, Market>>,
    /// The Token-2022 mint the client initialized in this transaction with
    /// Sigma's two extensions; authority = the market PDA, revoked in the
    /// handler after the supply is minted.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Vault token account holding the full supply. Authority = Vault PDA.
    /// Created under the mint's token program, so it carries the account
    /// extensions the mint's extensions require.
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault,
        token::token_program = token_program,
    )]
    pub vault_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: Vault PDA — token-account authority + signer seed only (no data).
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["bagwork", mint] on sigma_bagwork — created by the CPI.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::BAGWORK_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub bagwork_config: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_bagwork — created by the CPI.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// CHECK: ["bagwork_vault", mint] — owns the accumulator vault, signs claims.
    #[account(seeds = [BAGWORK_VAULT_SEED, mint.key().as_ref()], bump)]
    pub accumulator_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = accumulator_authority,
        associated_token::token_program = token_program,
    )]
    pub accumulator_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the venue's dollar-stable pool on the DEX; the CPI verifies it.
    pub quote_usd_pool: UncheckedAccount<'info>,
    pub bagwork_program: Program<'info, SigmaBagwork>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ClaimReflections<'info> {
    pub owner: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["bagwork", mint] on sigma_bagwork.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::BAGWORK_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub bagwork_config: UncheckedAccount<'info>,
    /// CHECK: ["holder", mint, owner] on sigma_bagwork.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::HOLDER_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub holder: UncheckedAccount<'info>,
    /// CHECK: ["bagwork_vault", mint] — the accumulator vault's authority.
    #[account(seeds = [BAGWORK_VAULT_SEED, mint.key().as_ref()], bump)]
    pub accumulator_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = accumulator_authority,
        associated_token::token_program = token_program,
    )]
    pub accumulator_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = owner)]
    pub owner_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub bagwork_program: Program<'info, SigmaBagwork>,
    pub token_program: Interface<'info, TokenInterface>,
}

/* ── Big Red V2 accounts ────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitBigRedState<'info> {
    /// The market this state belongs to. Read-only: proves the mint is a launch
    /// of THIS program, so the PDA cannot be created for an arbitrary key.
    #[account(seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = payer,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()],
        bump
    )]
    pub big_red_state: Account<'info, BigRedState>,
    /// Anyone. They pay the rent and receive nothing.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SellV2<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump, has_one = mint, has_one = creator)]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump = quote_config.bump)]
    pub quote_config: Box<Account<'info, QuoteConfig>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = quote_config.quote_mint)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()], bump = quote_config.vault_bump)]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()], bump = quote_config.big_red_vault_bump)]
    pub big_red_quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub user_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: pinned to market.creator by `has_one = creator`.
    pub creator: AccountInfo<'info>,
    #[account(mut, token::mint = quote_mint, token::authority = creator)]
    pub creator_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BuyV2<'info> {
    // Boxed for the same reason ExecuteBigRed boxes: typed accounts land on the
    // 4 KB BPF frame in the generated `try_accounts`.
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump, has_one = mint, has_one = creator)]
    pub market: Box<Account<'info, Market>>,
    /// Seeds-bound to this market, so the quote asset is the MARKET'S.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump = quote_config.bump)]
    pub quote_config: Box<Account<'info, QuoteConfig>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = quote_config.quote_mint)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: Vault PDA authority (signer seeds).
    #[account(seeds = [VAULT_SEED, market.mint.as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// The curve's quote vault — principal and the HELD legs land here.
    #[account(mut, seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()], bump = quote_config.vault_bump)]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// Big Red's quote vault — the creator's leg when Big Red is enabled.
    #[account(mut, seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()], bump = quote_config.big_red_vault_bump)]
    pub big_red_quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub user_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: pinned to market.creator by `has_one = creator` above, so a
    /// caller cannot redirect the creator leg.
    pub creator: AccountInfo<'info>,
    /// The creator's own quote account — destination when Big Red is OFF.
    /// Custody never leaves the creator on either branch.
    #[account(mut, token::mint = quote_mint, token::authority = creator)]
    pub creator_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitQuoteConfig<'info> {
    #[account(
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
    )]
    pub market: Account<'info, Market>,
    pub quote_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = creator,
        space = 8 + QuoteConfig::INIT_SPACE,
        seeds = [QUOTE_SEED, market.mint.as_ref()],
        bump,
    )]
    pub quote_config: Account<'info, QuoteConfig>,
    /// The CURVE's quote vault. Authority is the Market PDA, which is what lets
    /// the curve sign its own payouts with the seeds it already has.
    #[account(
        init,
        payer = creator,
        seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = market,
        token::token_program = quote_token_program,
    )]
    pub quote_vault: InterfaceAccount<'info, TokenAccount>,
    /// BIG RED's quote vault. Authority is the ["bigred", mint] PDA — the same
    /// identity that custodies lamports on a SOL market, so Big Red signs with
    /// one set of seeds either way. Created here so a quote market cannot exist
    /// with the creator's fee leg having nowhere to land.
    #[account(
        init,
        payer = creator,
        seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = big_red_vault,
        token::token_program = quote_token_program,
    )]
    pub big_red_quote_vault: InterfaceAccount<'info, TokenAccount>,
    #[account(seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: SystemAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ConfigureBigRed<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
    )]
    pub market: Account<'info, Market>,
    /// Big Red SOL vault — system-owned, dataless PDA ["bigred", mint].
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: SystemAccount<'info>,
    /// Big Red config + latch — PDA ["bigred_state", mint].
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Account<'info, BigRedState>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TopUpBigRed<'info> {
    #[account(seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: SystemAccount<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
    // ── PHASE I, APPENDED AFTER EVERY PRE-EXISTING SLOT ──────────────────────
    /// CHECK: ["quote", mint]. Existence only — empty means the pot is lamports.
    /// REQUIRED, so the branch cannot be skipped by omitting the accounts below.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// THE POT on a quote market: ["bigred_vault", mint], in the pair asset.
    #[account(mut, seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()], bump)]
    pub big_red_quote_vault: Option<InterfaceAccount<'info, TokenAccount>>,
    /// Source. The payer signs for it themselves, so no ownership constraint is
    /// needed — SPL refuses a transfer the signer does not own.
    #[account(mut)]
    pub payer_quote: Option<InterfaceAccount<'info, TokenAccount>>,
    pub quote_mint: Option<InterfaceAccount<'info, Mint>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
}

#[derive(Accounts)]
pub struct ExecuteBigRed<'info> {
    // Heap-box the deserialized accounts: 19 accounts on the BPF stack overflow
    // the 4 KB frame in the generated `try_accounts`, so Box each typed account.
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
        has_one = mint,
    )]
    pub market: Box<Account<'info, Market>>,
    /// The launch mint — bound to market via has_one; derives all DEX PDAs.
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: creator wallet — swap creator-fee recipient + ATA authority,
    /// bound to market.creator via the market `has_one = creator`.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,

    /// Big Red SOL vault — funds + signs the CPIs (system-owned dataless PDA).
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: SystemAccount<'info>,
    /// Big Red config + latch — PDA ["bigred_state", mint].
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// The cranker. Permissionless for AUTO; must be creator/keeper for MANUAL.
    /// Pays rent for any ATA created here so the vault's pot stays intact.
    #[account(mut)]
    pub cranker: Signer<'info>,

    // ── Sigma DEX (read-only consumed; every account bound to market.mint) ──
    pub dex_program: Program<'info, SigmaDex>,
    /// CHECK: DEX config PDA — bound by seeds + re-validated by the DEX CPIs.
    /// Kept UncheckedAccount (not Account<sigma_dex::state::Config>) so the DEX's
    /// `Config` type name doesn't collide with the launchpad's own in the IDL.
    #[account(
        seeds = [sigma_dex::constants::CONFIG_SEED],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_config: UncheckedAccount<'info>,
    /// CHECK: DEX pool PDA — bound by seeds, deserialized by hand in the handler
    /// (read_pool) and re-validated by the DEX CPIs. UncheckedAccount for the same
    /// IDL reason as dex_config.
    #[account(
        mut,
        seeds = [sigma_dex::constants::POOL_SEED, market.mint.as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub pool: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [sigma_dex::constants::LP_MINT_SEED, market.mint.as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub lp_mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: DEX house-fee recipient. The DEX swap CPI enforces it equals the
    /// DEX config.treasury, so it cannot be redirected by the cranker.
    #[account(mut)]
    pub dex_treasury: UncheckedAccount<'info>,

    // ── Output ATAs (cranker-funded so the vault never pays ATA rent) ──
    /// LEG A destination — bought tokens go straight to the creator.
    #[account(
        init_if_needed,
        payer = cranker,
        associated_token::mint = mint,
        associated_token::authority = creator,
        associated_token::token_program = token_program,
    )]
    pub creator_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// LEG B working token account — the vault's token ATA (lp-buy dest + the
    /// add_liquidity token source).
    #[account(
        init_if_needed,
        payer = cranker,
        associated_token::mint = mint,
        associated_token::authority = big_red_vault,
        associated_token::token_program = token_program,
    )]
    pub vault_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// LEG B LP — add_liquidity mints here (pre-created so the DEX init_if_needed
    /// is a no-op and the vault pays nothing).
    #[account(
        init_if_needed,
        payer = cranker,
        associated_token::mint = lp_mint,
        associated_token::authority = big_red_vault,
        associated_token::token_program = token_program,
    )]
    pub vault_lp: Box<InterfaceAccount<'info, TokenAccount>>,
    /// LEG B final destination — the creator's LP ATA.
    #[account(
        init_if_needed,
        payer = cranker,
        associated_token::mint = lp_mint,
        associated_token::authority = creator,
        associated_token::token_program = token_program,
    )]
    pub creator_lp: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    // ⚠️ APPENDED, NOT INSERTED. ANCHOR MATCHES POSITIONALLY and this struct
    // has nineteen accounts. Putting this after `mint` shifted every later
    // slot one left; the symptom was ConstraintTokenOwner on `pool_token`
    // inside the DEX — an account that was not the problem — with two
    // near-identical pubkeys in Left/Right. Same mistake the Buy struct warns
    // about, made twice in one round. New accounts go at the END.
    /// CHECK: ["pool_quote", mint] on the DEX. Passed through to swap, which
    /// requires it. Seeds given so a client derives it rather than needing to
    /// know the DEX's seed scheme. Empty => the pool is SOL-denominated.
    #[account(
        seeds = [sigma_dex::constants::POOL_QUOTE_SEED, market.mint.as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub pool_quote: UncheckedAccount<'info>,
    /// CHECK: ["quote", mint] on THIS program. Existence only — empty means
    /// the market is SOL-denominated and the pot is lamports as before.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// THE POT on a quote market. Boxed with everything else typed here.
    #[account(mut, seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()], bump)]
    pub big_red_quote_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// CHECK: the DEX pool's quote vault — destination for both legs.
    #[account(mut)]
    pub pool_quote_vault: Option<UncheckedAccount<'info>>,
    pub quote_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    /// CHECK: fee-leg quote accounts, verified by the DEX, passed through.
    #[account(mut)]
    pub dex_treasury_quote: Option<UncheckedAccount<'info>>,
    /// CHECK: as above.
    #[account(mut)]
    pub creator_quote: Option<UncheckedAccount<'info>>,
    /// CHECK: as above.
    #[account(mut)]
    pub referrer_quote: Option<UncheckedAccount<'info>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,

}

#[derive(Accounts)]
pub struct ReclaimBigRed<'info> {
    #[account(
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
        has_one = mint,
    )]
    pub market: Box<Account<'info, Market>>,
    /// The launch mint — binds the vault/creator token ATAs for the residue sweep.
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [BIG_RED_SEED, market.mint.as_ref()], bump)]
    pub big_red_vault: SystemAccount<'info>,
    /// Big Red config + latch — PDA ["bigred_state", mint].
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    #[account(mut)]
    pub creator: Signer<'info>,

    // ── Optional SPL residue sweep (post-fire). Omit all when there is none. ──
    /// Vault's token ATA — surplus tokens from LEG B buys not consumed by add_liquidity.
    #[account(mut, associated_token::mint = mint, associated_token::authority = big_red_vault, associated_token::token_program = token_program)]
    pub vault_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// Creator's token ATA — residue destination (created on demand at creator's expense).
    #[account(
        init_if_needed,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = creator,
        associated_token::token_program = token_program,
    )]
    pub creator_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// Vault's LP ATA — LP residue from a partial add_liquidity (rare). LP mint is
    /// a DEX PDA not modeled here; the signed transfer + SPL same-mint check
    /// authenticate it, and the handler requires creator_lp be creator-owned.
    #[account(mut)]
    pub vault_lp: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(mut)]
    pub creator_lp: Option<Box<InterfaceAccount<'info, TokenAccount>>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// ── APPENDED FOR TOKEN-2022 (the LP leg) ──────────────────────────────
    /// THE ONE THE ORIGINAL PLAN MISSED. reclaim_big_red sweeps TWO mints: the
    /// launch mint (already here as `mint`) and the LP mint, which this struct
    /// did not carry at all. `transfer_checked` on the LP leg needs it, so the
    /// append set is FOUR instructions, not the three the plan named.
    ///
    /// Deliberately NOT pinned with `address =`: the LP mint is the DEX's
    /// PDA-derived mint and this program does not model the DEX's seeds.
    /// `transfer_checked` reads decimals off whatever is passed, so a wrong mint
    /// fails inside Token-2022 rather than misrouting — the LP token account is
    /// still seed-bound to the vault.
    ///
    /// STAYS OPTIONAL — see the note at the LP sweep. reclaim is reachable on a
    /// launch that never graduated, where the DEX has created no LP mint at all.
    pub lp_mint: Option<InterfaceAccount<'info, Mint>>,

    // ── PHASE I: THE QUOTE POT. APPENDED AFTER EVERY PRE-EXISTING SLOT. ─────
    /// CHECK: ["quote", mint] on THIS program. Existence only — empty means the
    /// market is SOL-denominated and there is no quote pot to return.
    ///
    /// ⚠️ REQUIRED, so the quote sweep CANNOT BE SKIPPED BY OMISSION. Without
    /// it the four Optionals below could all be left null on a quote market and
    /// reclaim would report SUCCESS having moved none of the creator's pot —
    /// which is what it did before this commit, and is worse than a revert
    /// because the creator is told they reclaimed.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// THE POT on a quote market: ["bigred_vault", mint], in the PAIR ASSET.
    /// Its authority is `big_red_vault` — the same PDA this instruction already
    /// signs for with [BIG_RED_SEED, mint] — so the quote leg needs no new
    /// authority, only these accounts.
    #[account(mut, seeds = [BIG_RED_VAULT_SEED, market.mint.as_ref()], bump)]
    pub big_red_quote_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// Destination. Checked creator-owned in the handler, exactly as the LP leg
    /// checks `creator_lp` — a seeds constraint cannot reach it.
    #[account(mut)]
    pub creator_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub quote_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
}
