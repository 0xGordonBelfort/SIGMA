//! Sigma launchpad — pump.fun-style bonding curve + two presale modes, with
//! graduation to the Sigma DEX. See SIGMA_LAUNCHPAD_SPEC.md.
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
//!
//! ══════════════════════════════════════════════════════════════════════════
//!  ⛔ MAINNET BLOCKER: A SUB-TARGET PresaleFixed RAISE CANNOT BE REFUNDED.
//! ══════════════════════════════════════════════════════════════════════════
//! `buy` accepts PresaleFixed contributions while `contributed < target`, and
//! the ONLY exits are `graduate` (which requires `total_contrib >= target`) and
//! `claim_presale` (which requires status == Graduated). This program exposes
//! eight instructions and NONE of them refunds. So a raise that stops short of
//! its target is terminal: contributors can neither claim tokens nor recover
//! SOL, and their lamports stay in the Market PDA permanently.
//!
//! The app makes this worse by implying otherwise — it stamps a 10-day
//! `presaleEndsAt` on every pump_max launch, which reads as a deadline after
//! which something happens. Nothing happens; the chain has no deadline and no
//! refund window. src/lib/pump-max.ts records the same gap ("the on-chain
//! deadline + refund-all enforcement is a separate (pre-mainnet) program
//! change").
//!
//! DELIBERATELY NOT FIXED HERE. A refund path is new program surface — an
//! instruction, a deadline field, and a per-contributor accounting rule — not
//! a correction to existing logic, and it cannot be exercised on this pass
//! (source-only, no deploys). It is recorded here rather than only in a
//! TypeScript comment so it is in front of whoever deploys this program.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{
    self, Mint, Token, TokenAccount, MintTo, Transfer as SplTransfer, SetAuthority,
};
use anchor_spl::token::spl_token::instruction::AuthorityType;
use sigma_dex::program::SigmaDex;

pub mod constants;
pub mod curve;
pub mod errors;
pub mod events;
pub mod state;

use constants::*;
use errors::LaunchpadError;
use events::*;
use state::*;

declare_id!("3oh7iNomCCoDbWnu9HxQxxKFhLduPihVKYnE2PT7C6jN"); // devnet deploy keypair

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
        // ⚠️ THE SPLIT IS DENOMINATED BY THE CONSTANT, SO THE RATE MUST EQUAL IT.
        // split_trade_fee divides by TRADE_FEE_BPS. If the config charged a
        // different rate, every leg would be scaled by
        // config.trade_fee_bps / TRADE_FEE_BPS — a config at 100 bps pays the
        // creator 0.385% while every surface says 0.50%, and the legs no longer
        // sum to the fee. scripts/launchpad-e2e.ts really does initialize at 100.
        // Pinning them equal is what makes "enforced on chain" true; a
        // configurable total and a constant split cannot both be authoritative.
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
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
        // Same pin as initialize_config — see the note there. update_config must
        // not be able to walk the rate away from the split's denominator.
        require!(c.trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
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
        let cfg = &ctx.accounts.config;

        // Mint the full supply into the vault token account, then lock the mint.
        let mint_key = ctx.accounts.mint.key();
        let market_seeds: &[&[u8]] =
            &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];
        token::mint_to(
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
        token::set_authority(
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

        let m = &mut ctx.accounts.market;
        m.mint = mint_key;
        m.creator = ctx.accounts.creator.key();
        m.launch_mode = mode;
        m.virtual_sol = cfg.init_virtual_sol;
        m.virtual_token = cfg.init_virtual_token;
        m.real_sol_reserves = 0;
        m.real_token_reserves = cfg.curve_tokens; // tokens sellable on the curve
        m.lp_reserved_tokens = cfg.lp_reserved_tokens;
        m.fixed_raise_target =
            if matches!(mode, LaunchMode::PresaleFixed) {
                cfg.presale_fixed_target
            } else {
                0
            };
        m.total_contributed = 0;
        m.whitelist_root =
            if matches!(mode, LaunchMode::PresaleWhitelist) {
                whitelist_root
            } else {
                [0u8; 32]
            };
        m.status = MarketStatus::Active;
        m.finalized = false;
        m.migrated = false;
        m.lp_reserved_sol = 0;
        m.lp_fee_reserve = 0;
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = 0;
        m.vault_bump = ctx.bumps.vault;
        m.bump = ctx.bumps.market;

        let cfg_mut = &mut ctx.accounts.config;
        cfg_mut.launch_count = cfg_mut.launch_count.checked_add(1).ok_or(LaunchpadError::MathOverflow)?;

        emit!(MarketCreated {
            mint: mint_key,
            creator: m.creator,
            launch_mode: mode,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
        });
        Ok(())
    }

    /// Buy: curve buy (FairLaunch / PresaleWhitelist) OR a fixed-raise
    /// contribution (PresaleFixed). `proof` is required for PresaleWhitelist.
    pub fn buy(
        ctx: Context<Buy>,
        sol_in: u64,
        min_tokens_out: u64,
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        // Defence in depth: a Config written by a PREVIOUS deploy of this
        // program can hold any rate <= MAX_FEE_BPS, and the pins above only
        // guard writes made by THIS build. Refusing here fails the trade
        // closed rather than silently mis-splitting real money.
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
        let mut fee = curve::fee_cut(sol_in, trade_fee_bps)?;
        let mut sol_for_curve = sol_in.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        let mut tokens_out = curve::buy_tokens_out(virtual_sol, virtual_token, sol_for_curve)?;
        // ── A CLAMPED FILL MUST COST A CLAMPED PRICE ──
        // tokens_out was clamped here while the SOL leg was NOT: the fee was
        // taken on the full sol_in and the whole sol_for_curve went to the
        // Market PDA, with no refund. min_tokens_out could not catch it either,
        // because marketDecode.ts's quote applies the identical clamp — so the
        // floor the client computes is already below the clamped fill and the
        // slippage check passes.
        //
        // This is not an edge case: it is DETERMINISTIC on the graduating buy
        // of every FairLaunch, since the curve exhausts exactly at
        // GRADUATION_SOL_THRESHOLD. A buyer sending 5 SOL into a market at
        // ~84.9 SOL received a fill worth ~0.45 SOL and paid all 5; the excess
        // landed in real_sol_reserves and was swept into the DEX pool as LP the
        // buyer owns no share of. Unbounded in the buyer's own sol_in, silent,
        // once per market.
        //
        // So invert the curve for the clamped amount and charge only that. The
        // PresaleFixed branch above already does the equivalent
        // (`let amount = sol_in.min(remaining);`); this brings the curve branch
        // into line. `.min(sol_in)` is belt-and-braces — the inverse is
        // ceiling-rounded and could otherwise exceed what the user authorised.
        if tokens_out > curve_tokens_left {
            tokens_out = curve_tokens_left; // never over-sell the curve
            let needed = curve::sol_in_for_tokens(virtual_sol, virtual_token, tokens_out)?;
            let charged = curve::gross_up(needed, trade_fee_bps)?.min(sol_in);
            fee = curve::fee_cut(charged, trade_fee_bps)?;
            sol_for_curve = charged.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        }
        require!(tokens_out > 0, LaunchpadError::InsufficientCurveTokens);
        require!(tokens_out >= min_tokens_out, LaunchpadError::SlippageExceeded);

        // SOL in, split four ways per constants.rs:
        //   curve principal + LP leg → Market PDA  (the LP leg STAYS here; it is
        //                                           the pool seed, not a payout)
        //   creator leg              → the creator's wallet
        //   referral + treasury legs → platform treasury
        //
        // The LP leg rides along in the same transfer as the curve principal
        // rather than taking its own CPI: both land in the same account, and one
        // transfer is one fewer failure mode as well as cheaper.
        // Founder rule: the creator is paid in real time during bonding;
        // EVERYTHING ELSE is held until graduation. So the LP leg and the
        // protocol leg (referral + treasury) both ride into the Market PDA and
        // only the creator's leg leaves on this trade.
        let legs = split_trade_fee(fee)?;
        let held = legs
            .lp
            .checked_add(legs.treasury)
            .and_then(|v| v.checked_add(legs.referral))
            .ok_or(LaunchpadError::MathOverflow)?;
        let to_market = sol_for_curve
            .checked_add(held)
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
        if legs.creator > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.user.to_account_info(),
                        to: ctx.accounts.creator.to_account_info(),
                    },
                ),
                legs.creator,
            )?;
        }
        // The treasury is NOT paid here. Referral + treasury accrue in
        // protocol_fee_reserve and are released at graduation — see the field's
        // note in state.rs. Referral stays a separate constant so switching the
        // programme on is a destination change, not a fee change.

        // Tokens out: vault_token → user, signed by the vault PDA.
        let mint_key = ctx.accounts.market.mint;
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), b"auth", &[ctx.accounts.market.vault_bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.vault_token.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[vault_seeds],
            ),
            tokens_out,
        )?;

        let m = &mut ctx.accounts.market;
        m.virtual_sol = m.virtual_sol.checked_add(sol_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_token = m.virtual_token.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_add(sol_for_curve).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_sub(tokens_out).ok_or(LaunchpadError::MathOverflow)?;
        // Tracked apart from real_sol_reserves on purpose: the graduation
        // trigger must keep meaning "85 SOL of curve principal", not "85 SOL of
        // principal plus accumulated fees".
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(legs.lp).ok_or(LaunchpadError::MathOverflow)?;
        // Every trade resets the stall clock — that is what makes the
        // sweep measure staleness rather than age.
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(legs.treasury)
            .and_then(|v| v.checked_add(legs.referral))
            .ok_or(LaunchpadError::MathOverflow)?;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: true,
            // What the buyer ACTUALLY paid. On a clamped fill this is less
            // than the sol_in they submitted, and the indexer's volume,
            // raisedLamports and price all derive from this field — reporting
            // the offer would overstate every one of them.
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
    pub fn sell(ctx: Context<Sell>, tokens_in: u64, min_sol_out: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
            require!(!matches!(m.launch_mode, LaunchMode::PresaleFixed), LaunchpadError::SellDisabled);
        }
        require!(tokens_in > 0, LaunchpadError::TradeTooSmall);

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
        // SigmaBondingCurve.sol:601 already clamps for exactly this reason (the old citation, :579-585, is the tail of buy()'s event emit);
        // the port got it right and the original did not. Clamping pays out
        // everything the curve actually holds.
        //
        // The fee is cut from the CLAMPED gross, and min_sol_out is checked
        // AFTER, so the legs still sum and the caller's slippage floor is
        // applied to what they will actually receive.
        let mut sol_out_gross = curve::sell_sol_out(virtual_sol, virtual_token, tokens_in)?;
        {
            let m = &ctx.accounts.market;
            if sol_out_gross > m.real_sol_reserves {
                sol_out_gross = m.real_sol_reserves;
            }
        }
        let fee = curve::fee_cut(sol_out_gross, trade_fee_bps)?;
        let sol_out = sol_out_gross.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        require!(sol_out >= min_sol_out, LaunchpadError::SlippageExceeded);

        // Tokens in: user → vault_token (signed by user).
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.user_token.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            tokens_in,
        )?;

        // SOL out: market PDA → user, then the fee legs (direct lamport debit).
        // The LP leg is NOT debited — it simply stays in the PDA as the pool
        // seed, so the PDA gives up `sol_out_gross - legs.lp` in total while
        // real_sol_reserves drops by the full gross. That gap IS the accrued LP
        // reserve, and `graduate` folds it back in.
        let legs = split_trade_fee(fee)?;
        debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), sol_out)?;
        if legs.creator > 0 {
            debit_market(&ctx.accounts.market, &ctx.accounts.creator, legs.creator)?;
        }
        // Not debited: referral + treasury are HELD, exactly as the LP leg is.
        // The PDA therefore gives up sol_out + creator only, while
        // real_sol_reserves drops by the full gross — the difference is the two
        // reserves.

        let m = &mut ctx.accounts.market;
        m.virtual_token = m.virtual_token.checked_add(tokens_in).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_sol = m.virtual_sol.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_add(tokens_in).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(legs.lp).ok_or(LaunchpadError::MathOverflow)?;
        // Every trade resets the stall clock — that is what makes the
        // sweep measure staleness rather than age.
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(legs.treasury)
            .and_then(|v| v.checked_add(legs.referral))
            .ok_or(LaunchpadError::MathOverflow)?;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: false,
            sol_amount: sol_out,
            token_amount: tokens_in,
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
        let (mode, real_sol, total_contrib, threshold, target, grad_fee_bps) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active, LaunchpadError::AlreadyGraduated);
            (
                m.launch_mode,
                m.real_sol_reserves,
                m.total_contributed,
                ctx.accounts.config.graduation_sol_threshold,
                m.fixed_raise_target,
                ctx.accounts.config.graduation_fee_bps,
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
        if grad_fee > 0 {
            debit_market(&ctx.accounts.market, &ctx.accounts.treasury, grad_fee)?;
        }
        // The LP leg accrued across bonding joins the pool seed here. This is
        // the moment the 0.20% stops being "held" and becomes liquidity.
        // Release the held protocol leg now. This is the moment the founder
        // rule names: the LP leg becomes liquidity, the protocol leg becomes
        // revenue, and both stop being held.
        let accrued_protocol = ctx.accounts.market.protocol_fee_reserve;
        if accrued_protocol > 0 {
            debit_market(&ctx.accounts.market, &ctx.accounts.treasury, accrued_protocol)?;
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
    pub fn claim_presale(ctx: Context<ClaimPresale>) -> Result<()> {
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
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.vault_token.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[vault_seeds],
            ),
            allocation,
        )?;
        ctx.accounts.contribution.claimed = true;
        Ok(())
    }

    /// Migrate a graduated market's reserved liquidity into the Sigma DEX. Moves
    /// the LP SOL (market PDA → pool PDA) + LP tokens (vault → pool vault), then
    /// CPIs the DEX `seed_pool` to snapshot them as locked liquidity. One-shot.
    /// (The DEX pool must already be `init_pool`'d — the client does that first.)
    pub fn migrate(ctx: Context<Migrate>) -> Result<()> {
        let (lp_sol, lp_tokens, mint_key, vault_bump, market_bump, creator) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Graduated, LaunchpadError::NotGraduatable);
            require!(!m.migrated, LaunchpadError::AlreadyGraduated);
            require!(m.lp_reserved_sol > 0, LaunchpadError::NothingToClaim);
            (m.lp_reserved_sol, m.lp_reserved_tokens, m.mint, m.vault_bump, m.bump, m.creator)
        };

        // 1. Move LP tokens: launchpad vault → DEX pool vault (signed by vault PDA).
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), b"auth", &[vault_bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.vault_token.to_account_info(),
                    to: ctx.accounts.pool_token.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[vault_seeds],
            ),
            lp_tokens,
        )?;

        // 2. Move LP SOL: market PDA → DEX pool PDA (direct lamport transfer;
        //    the launchpad owns the market PDA, crediting the pool is allowed).
        {
            let market_ai = ctx.accounts.market.to_account_info();
            let pool_ai = ctx.accounts.pool.to_account_info();
            let m_after = market_ai.lamports().checked_sub(lp_sol).ok_or(LaunchpadError::MathOverflow)?;
            **market_ai.try_borrow_mut_lamports()? = m_after;
            **pool_ai.try_borrow_mut_lamports()? = pool_ai
                .lamports()
                .checked_add(lp_sol)
                .ok_or(LaunchpadError::MathOverflow)?;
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
                    authority: ctx.accounts.market.to_account_info(),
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
            // BOTH held reserves. protocol_fee_reserve would otherwise be a
            // second bucket with no path out of a market that never graduates —
            // the exact trap this instruction exists to close.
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

        debit_market(&ctx.accounts.market, &ctx.accounts.treasury, amount)?;
        let m = &mut ctx.accounts.market;
        m.lp_fee_reserve = 0;
        m.protocol_fee_reserve = 0;
        emit!(StalledReserveSwept { mint: m.mint, amount });
        Ok(())
    }
}

/* ── Helper: the four legs of the trade fee ──────────────────────────────── */

/// One trade's fee, split per constants.rs. All amounts in lamports.
pub struct FeeLegs {
    pub creator: u64,
    pub referral: u64,
    pub lp: u64,
    pub treasury: u64,
}

/// Split `fee` into creator / referral / LP / treasury.
///
/// THE REMAINDER GOES TO THE TREASURY, BY CONSTRUCTION. Three legs are computed
/// by multiplication and the fourth is `fee` minus the other three, so integer
/// division can never strand a lamport in the Market PDA or over-pay past the
/// fee. Computing all four independently would leave up to 3 lamports per trade
/// unaccounted — small, but it accumulates in a program-owned account nobody
/// can sweep, and it would make the on-chain totals stop matching the ledger.
///
/// Arithmetic is u128 because `fee * CREATOR_FEE_BPS` overflows u64 for fees
/// above ~3.7e17 lamports. That is far larger than any real trade, but the whole
/// point of this rewrite is that the split is enforced rather than assumed.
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

/* ── Helper: debit curve SOL from the program-owned Market PDA ───────────── */

fn debit_market<'info>(
    market: &Account<'info, Market>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    // ⚠️ THE STATED INVARIANT WAS WRONG, AND SO WAS THE ARGUMENT ON TOP OF IT.
    // This read "Curve SOL on the PDA = rent + real_sol_reserves". The PDA also
    // holds the two accrued fee reserves, which state.rs is explicit are tracked
    // SEPARATELY from real_sol_reserves precisely so held fees cannot push a
    // market over the graduation threshold. The true invariant is:
    //
    //   PDA lamports = rent + real_sol_reserves + lp_fee_reserve + protocol_fee_reserve
    let mi = market.to_account_info();
    let after = mi.lamports().checked_sub(amount).ok_or(LaunchpadError::MathOverflow)?;
    // Defense-in-depth (mirrors sigma-launchpad-bigred's debit_market and the
    // DEX's debit_pool): the invariant above is enforced by CALLER arithmetic
    // only. The old note here enumerated TWO of this helper's FIVE call sites
    // and concluded "no path can reach this today". All five, so the claim can
    // be checked:
    //   :495 sell   -> sol_out,           bounded by real_sol_reserves
    //   :497 sell   -> legs.creator,      bounded by the same
    //   :557 graduate -> grad_fee,        cut from `raised`
    //   :566 graduate -> accrued_protocol, the HELD protocol leg
    //   :737 sweep    -> lp_fee_reserve + protocol_fee_reserve, both HELD
    // The last two are the ones the old invariant could not describe: their
    // amounts are by construction NOT part of real_sol_reserves. They are still
    // each bounded by the reserve they drain, and each zeroes it immediately
    // after, so no path reaches this require today — but that is a property of
    // five call sites, not two. It is here so future accounting drift reverts
    // the tx instead of dropping a program-owned PDA below rent-exemption.
    // (`migrate` moves LP SOL with its own inline lamport swap and does not
    // pass through here, same as in the fork.)
    let rent_min = Rent::get()?.minimum_balance(mi.data_len());
    require!(after >= rent_min, LaunchpadError::BelowRentExempt);
    **mi.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(())
}

/* ── Accounts ───────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    // ── ONLY THE PROGRAM'S UPGRADE AUTHORITY MAY INITIALIZE THE CONFIG ──
    //
    // This instruction takes `authority` and `treasury` as ARGUMENTS while the
    // sole signer was `payer`, who merely funds the rent. The Config sits at a
    // fixed PDA ([CONFIG_SEED]) and is `init`, i.e. one-shot — so between
    // deployment and our own init call, ANYONE could call this first and name
    // themselves. On sigma-launchpad that hands over the authority (pause,
    // fee changes, treasury reassignment) AND the treasury that receives every
    // fee the program collects. A total takeover of the fee stream, needing no
    // exploit — just being earlier.
    //
    // The window is small by hand and reliably winnable by a bot watching for
    // the deploy transaction, which is exactly how this is taken on mainnet.
    //
    // Binding it to the BPF upgrade authority is the canonical Anchor answer
    // and needs no new secret: whoever can upgrade the program is already
    // trusted with strictly more power than this instruction grants.
    // The ProgramData account is bound by its OWN derivation — it is the
    // PDA of [program_id] under the BPF upgradeable loader — so a caller
    // cannot substitute some other program's ProgramData on which THEY are
    // the upgrade authority. Deriving it here is a tighter check than
    // comparing a passed-in program account, and needs one fewer account.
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
    pub mint: Account<'info, Mint>,
    /// Vault token account holding the full supply. Authority = Vault PDA.
    #[account(
        init,
        payer = creator,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault,
    )]
    pub vault_token: Account<'info, TokenAccount>,
    /// CHECK: Vault PDA — token-account authority + signer seed only (no data).
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub token_program: Program<'info, Token>,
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
    pub vault_token: Account<'info, TokenAccount>,
    /// CHECK: Vault PDA authority (signer seeds).
    #[account(seeds = [VAULT_SEED, market.mint.as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Account<'info, TokenAccount>,
    /// CHECK: fee recipient = config.platform_treasury. Enforced by the
    /// `address =` constraint on the next line, not in the handler.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    /// CHECK: creator fee recipient, pinned to `market.creator` by the `address`
    /// constraint below. Unpinned, a caller could name any wallet and redirect
    /// the 0.50% creator leg to themselves — the same class of hole the
    /// `treasury` pin closes, and the reason this is a constraint rather than a
    /// handler check.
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
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Sell<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Account<'info, TokenAccount>,
    /// CHECK: fee recipient = config.platform_treasury.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: AccountInfo<'info>,
    /// CHECK: creator fee recipient, pinned to `market.creator`. See Buy.
    #[account(mut, address = market.creator)]
    pub creator: AccountInfo<'info>,
    pub token_program: Program<'info, Token>,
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
}

#[derive(Accounts)]
pub struct ClaimPresale<'info> {
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [VAULT_SEED, market.mint.as_ref()], bump)]
    pub vault_token: Account<'info, TokenAccount>,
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
    pub user_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Migrate<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, mint.key().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub mint: Account<'info, Mint>,
    /// CHECK: launchpad vault authority PDA (signs the token move).
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump = market.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// Launchpad token vault holding the LP-reserved tokens.
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault_token: Account<'info, TokenAccount>,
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
    pub token_program: Program<'info, Token>,
}
