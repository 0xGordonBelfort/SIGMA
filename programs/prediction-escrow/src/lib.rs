//! Sigma Prediction Escrow — trustless parimutuel escrow for prediction markets.
//!
//! Users bet SOL or USDC; winners split the pot minus a 5% fee (4% platform /
//! 1% creator); SOL & BTC price markets resolve trustlessly from Pyth on-chain;
//! host markets resolve via the market creator. Funds live in per-market PDA
//! vaults — NO instruction lets anyone (incl. the authority) withdraw user
//! stakes. See ESCROW_PROGRAM_SPEC.md.
//!
//! ──────────────────────────────────────────────────────────────────────────
//! FIRST DRAFT — for review/audit, NOT yet built/tested (no Anchor toolchain in
//! this environment). Before building, a Rust/Anchor dev should verify:
//!   1. `declare_id!` + Anchor.toml ids → run `anchor keys sync`.
//!   2. The Squads multisig pubkey (passed to `initialize_config` as authority).
//!   3. The exact `pyth-solana-receiver-sdk` API (`get_price_no_older_than`,
//!      `FeedId`) against the pinned version; SOL/USD + BTC/USD feed ids.
//!   4. The dual-currency OPTIONAL token accounts on place_bet/resolve/claim —
//!      the SOL path uses native lamports on the Market PDA; the USDC path uses
//!      a PDA token vault. Optional-account constraint wiring is the #1 thing to
//!      unit-test on localnet.
//!   5. `init-if-needed` is enabled (Cargo features) and reviewed for re-init.
//! ──────────────────────────────────────────────────────────────────────────

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer as SplTransfer};

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod pyth;
pub mod state;

use constants::*;
use errors::EscrowError;
use events::*;
use state::*;

declare_id!("HFdqwhtv6f4wFqWVyjS6Vx933TCvz1y3MXCZPQrLeLq1"); // devnet deploy keypair

const VAULT_SEED: &[u8] = b"vault";

#[program]
pub mod prediction_escrow {
    use super::*;

    /// One-time: create the global Config. `authority` should be the Squads
    /// multisig. Params are validated against the fee cap.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        authority: Pubkey,
        platform_wallet: Pubkey,
        usdc_mint: Pubkey,
        platform_fee_bps: u16,
        creator_fee_bps: u16,
        create_fee_lamports: u64,
        min_bet_lamports: u64,
        min_bet_usdc: u64,
    ) -> Result<()> {
        require!(
            (platform_fee_bps as u32 + creator_fee_bps as u32) <= MAX_TOTAL_FEE_BPS as u32,
            EscrowError::FeeTooHigh
        );
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.platform_wallet = platform_wallet;
        c.usdc_mint = usdc_mint;
        c.platform_fee_bps = platform_fee_bps;
        c.creator_fee_bps = creator_fee_bps;
        c.create_fee_lamports = create_fee_lamports;
        c.min_bet_lamports = min_bet_lamports;
        c.min_bet_usdc = min_bet_usdc;
        c.paused = false;
        c.market_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Authority-only param updates (partial). Can NEVER touch markets/funds.
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        platform_wallet: Option<Pubkey>,
        platform_fee_bps: Option<u16>,
        creator_fee_bps: Option<u16>,
        create_fee_lamports: Option<u64>,
        min_bet_lamports: Option<u64>,
        min_bet_usdc: Option<u64>,
        paused: Option<bool>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(v) = platform_wallet {
            c.platform_wallet = v;
        }
        if let Some(v) = platform_fee_bps {
            c.platform_fee_bps = v;
        }
        if let Some(v) = creator_fee_bps {
            c.creator_fee_bps = v;
        }
        if let Some(v) = create_fee_lamports {
            c.create_fee_lamports = v;
        }
        if let Some(v) = min_bet_lamports {
            c.min_bet_lamports = v;
        }
        if let Some(v) = min_bet_usdc {
            c.min_bet_usdc = v;
        }
        if let Some(v) = paused {
            c.paused = v;
        }
        require!(
            (c.platform_fee_bps as u32 + c.creator_fee_bps as u32) <= MAX_TOTAL_FEE_BPS as u32,
            EscrowError::FeeTooHigh
        );
        emit!(ConfigUpdated {
            authority: c.authority,
            platform_wallet: c.platform_wallet,
            platform_fee_bps: c.platform_fee_bps,
            creator_fee_bps: c.creator_fee_bps,
            paused: c.paused,
        });
        Ok(())
    }

    /// Create a market. `duration_secs` in [5min, 24h]; betting closes a small
    /// buffer before `resolves_at`. A flat SOL create fee → platform wallet.
    #[allow(clippy::too_many_arguments)]
    pub fn create_market(
        ctx: Context<CreateMarket>,
        currency: Currency,
        resolution: Resolution,
        feed_id: [u8; 32],
        comparator: Comparator,
        threshold_e6: i64,
        duration_secs: i64,
    ) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.paused, EscrowError::Paused);
        require!(
            (MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&duration_secs),
            EscrowError::InvalidDuration
        );
        if matches!(resolution, Resolution::PricePyth) {
            require!(feed_id != [0u8; 32], EscrowError::InvalidPriceConfig);
        }

        let now = Clock::get()?.unix_timestamp;
        let resolves_at = now
            .checked_add(duration_secs)
            .ok_or(EscrowError::MathOverflow)?;
        let closes_at = resolves_at
            .checked_sub(RESOLVE_BUFFER_SECS)
            .ok_or(EscrowError::MathOverflow)?;
        require!(closes_at > now, EscrowError::InvalidWindow);

        // Flat create fee (anti-spam) → platform wallet.
        if config.create_fee_lamports > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.creator.to_account_info(),
                        to: ctx.accounts.platform_wallet.to_account_info(),
                    },
                ),
                config.create_fee_lamports,
            )?;
        }

        let market_id = config.market_count;
        let market = &mut ctx.accounts.market;
        market.market_id = market_id;
        market.creator = ctx.accounts.creator.key();
        market.currency = currency;
        market.resolution = resolution;
        market.feed_id = feed_id;
        market.comparator = comparator;
        market.threshold_e6 = threshold_e6;
        market.resolver = ctx.accounts.creator.key(); // creator resolves host markets
        market.closes_at = closes_at;
        market.resolves_at = resolves_at;
        market.resolved_at = 0;
        market.status = MarketStatus::Open;
        market.winning_side = WinningSide::None;
        // Optimistic-oracle slots stay empty until someone proposes.
        market.proposed_side = WinningSide::None;
        market.proposer = Pubkey::default();
        market.proposed_at = 0;
        market.disputer = Pubkey::default();
        market.bond_lamports = 0;
        market.pool_yes = 0;
        market.pool_no = 0;
        market.fee_total = 0;
        // Lamports already on the PDA are its rent-exemption — never part of pot.
        market.rent_reserve_lamports = market.to_account_info().lamports();
        market.bump = ctx.bumps.market;

        let cfg = &mut ctx.accounts.config;
        cfg.market_count = cfg.market_count.checked_add(1).ok_or(EscrowError::MathOverflow)?;

        emit!(MarketCreated {
            market: market.key(),
            market_id,
            creator: market.creator,
            currency,
            resolution,
            feed_id,
            comparator,
            threshold_e6,
            closes_at,
            resolves_at,
        });
        Ok(())
    }

    /// Place a bet. Transfers `amount` into the market vault (native SOL onto
    /// the Market PDA, or USDC into the PDA token vault) and records the
    /// per-(market,user,side) Position.
    pub fn place_bet(ctx: Context<PlaceBet>, side: Side, amount: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, EscrowError::Paused);
        let now = Clock::get()?.unix_timestamp;
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Open, EscrowError::MarketNotOpen);
            require!(now < m.closes_at, EscrowError::MarketClosed);
            let min = match m.currency {
                Currency::Sol => ctx.accounts.config.min_bet_lamports,
                Currency::Usdc => ctx.accounts.config.min_bet_usdc,
            };
            require!(amount >= min, EscrowError::BetTooSmall);
        }

        // Move funds in.
        match ctx.accounts.market.currency {
            Currency::Sol => {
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
            }
            Currency::Usdc => {
                let vault = ctx
                    .accounts
                    .vault_token
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                let user_token = ctx
                    .accounts
                    .user_token
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                require!(
                    vault.mint == ctx.accounts.config.usdc_mint,
                    EscrowError::InvalidMint
                );
                token::transfer(
                    CpiContext::new(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: user_token.to_account_info(),
                            to: vault.to_account_info(),
                            authority: ctx.accounts.user.to_account_info(),
                        },
                    ),
                    amount,
                )?;
            }
        }

        // Update pools + position.
        let market = &mut ctx.accounts.market;
        match side {
            Side::Yes => {
                market.pool_yes = market.pool_yes.checked_add(amount).ok_or(EscrowError::MathOverflow)?
            }
            Side::No => {
                market.pool_no = market.pool_no.checked_add(amount).ok_or(EscrowError::MathOverflow)?
            }
        }

        let pos = &mut ctx.accounts.position;
        pos.market = market.key();
        pos.user = ctx.accounts.user.key();
        pos.side = side;
        pos.amount = pos.amount.checked_add(amount).ok_or(EscrowError::MathOverflow)?;
        // `claimed` defaults false on first init; never reset here.
        pos.bump = ctx.bumps.position;

        emit!(BetPlaced {
            market: market.key(),
            user: pos.user,
            side,
            amount,
            pool_yes: market.pool_yes,
            pool_no: market.pool_no,
        });
        Ok(())
    }

    /// Trustless path — PRICE_PYTH markets ONLY. Permissionless: anyone may
    /// crank it once `resolves_at` passes, because the outcome is READ from an
    /// on-chain Pyth account rather than asserted by the caller.
    ///
    /// HOST/COMMUNITY markets no longer resolve here. A single trusted key
    /// declaring the outcome is precisely what the optimistic oracle replaces:
    /// they settle via `propose` → challenge window → `finalize`, escalating to
    /// `adjudicate` only when someone bonds a challenge.
    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (resolution, comparator, threshold_e6, pool_yes, pool_no, feed_id) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Open, EscrowError::AlreadyResolved);
            require!(now >= m.resolves_at, EscrowError::NotResolvable);
            (
                m.resolution,
                m.comparator,
                m.threshold_e6,
                m.pool_yes,
                m.pool_no,
                m.feed_id,
            )
        };
        require!(
            resolution == Resolution::PricePyth,
            EscrowError::WrongResolutionKind
        );

        let pu = ctx
            .accounts
            .price_update
            .as_ref()
            .ok_or(EscrowError::WrongPythFeed)?;
        // SECURITY: permissionless instruction, CALLER-SUPPLIED price account.
        // Voiding on a read failure (the old behaviour) let any stranger cancel
        // a live market one second past `resolves_at` by passing a junk or
        // deliberately stale account — wiping the creator's fee and every
        // position. A failed read now REVERTS, so a bad caller changes nothing
        // and an honest caller simply posts a fresh update first. A feed that
        // never recovers is swept up by `void_expired`.
        let value_e6 = pyth::read_price_e6(&pu.to_account_info(), &feed_id)?;
        let yes = match comparator {
            Comparator::Gte => value_e6 >= threshold_e6,
            Comparator::Lte => value_e6 <= threshold_e6,
        };
        let outcome = if yes { Side::Yes } else { Side::No };

        // A one-sided pool has no losers to pay the winners, so it voids for
        // full refunds. Derived purely from on-chain pool state — a caller
        // cannot induce it.
        if pool_yes == 0 || pool_no == 0 {
            void_market(&mut ctx.accounts.market, VOID_ONE_SIDED, now);
            return Ok(());
        }

        let sinks = FeeSinks {
            platform_wallet: ctx.accounts.platform_wallet.as_ref().map(|a| a.to_account_info()),
            creator: ctx.accounts.creator.as_ref().map(|a| a.to_account_info()),
            vault_token: ctx.accounts.vault_token.as_ref().map(|a| a.to_account_info()),
            platform_token: ctx.accounts.platform_token.as_ref().map(|a| a.to_account_info()),
            creator_token: ctx.accounts.creator_token.as_ref().map(|a| a.to_account_info()),
            token_program: ctx.accounts.token_program.as_ref().map(|a| a.to_account_info()),
        };
        let fee_total = take_fees(&ctx.accounts.market, &ctx.accounts.config, &sinks)?;
        mark_resolved(&mut ctx.accounts.market, outcome, fee_total, now)
    }

    /* ── Optimistic oracle ──────────────────────────────────────────────── */

    /// Assert the outcome of a HOST/COMMUNITY market. Permissionless — anyone,
    /// including the resolver cron, may propose once `resolves_at` passes.
    ///
    /// The proposer posts PROPOSAL_BOND_LAMPORTS. That bond is the entire
    /// economic security of this design: returned if the assertion survives the
    /// challenge window, forfeited to the disputer if adjudication finds it
    /// wrong. Without a bond at risk, lying would be free and the window would
    /// only protect markets somebody happened to be watching.
    pub fn propose(ctx: Context<Propose>, outcome: Side) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Open, EscrowError::AlreadyProposed);
            require!(now >= m.resolves_at, EscrowError::NotResolvable);
            require!(
                resolution_is_optimistic(m.resolution),
                EscrowError::WrongResolutionKind
            );
        }

        // The bond rides on the Market PDA alongside the pot; `bond_lamports`
        // tracks it and `debit_market_lamports` refuses to pay it out as winnings.
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.proposer.to_account_info(),
                    to: ctx.accounts.market.to_account_info(),
                },
            ),
            PROPOSAL_BOND_LAMPORTS,
        )?;

        let challenge_ends_at = now
            .checked_add(CHALLENGE_WINDOW_SECS)
            .ok_or(EscrowError::MathOverflow)?;
        let proposer = ctx.accounts.proposer.key();
        let m = &mut ctx.accounts.market;
        m.proposed_side = match outcome {
            Side::Yes => WinningSide::Yes,
            Side::No => WinningSide::No,
        };
        m.proposer = proposer;
        m.proposed_at = now;
        m.bond_lamports = m
            .bond_lamports
            .checked_add(PROPOSAL_BOND_LAMPORTS)
            .ok_or(EscrowError::MathOverflow)?;
        m.status = MarketStatus::Proposed;
        emit!(OutcomeProposed {
            market: m.key(),
            proposer,
            side: outcome,
            bond_lamports: PROPOSAL_BOND_LAMPORTS,
            proposed_at: now,
            challenge_ends_at,
        });
        Ok(())
    }

    /// Challenge a proposed outcome inside the window, matching the proposer's
    /// bond. Permissionless by design — anyone who spots a false assertion can
    /// stop it, and that is exactly what makes the optimistic assumption safe.
    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Proposed, EscrowError::NotProposed);
            let deadline = m
                .proposed_at
                .checked_add(CHALLENGE_WINDOW_SECS)
                .ok_or(EscrowError::MathOverflow)?;
            require!(now < deadline, EscrowError::ChallengeWindowClosed);
        }

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.disputer.to_account_info(),
                    to: ctx.accounts.market.to_account_info(),
                },
            ),
            PROPOSAL_BOND_LAMPORTS,
        )?;

        let disputer = ctx.accounts.disputer.key();
        let m = &mut ctx.accounts.market;
        m.disputer = disputer;
        m.bond_lamports = m
            .bond_lamports
            .checked_add(PROPOSAL_BOND_LAMPORTS)
            .ok_or(EscrowError::MathOverflow)?;
        m.status = MarketStatus::Disputed;
        let disputed_side = if m.proposed_side == WinningSide::No {
            Side::No
        } else {
            Side::Yes
        };
        emit!(OutcomeDisputed {
            market: m.key(),
            disputer,
            disputed_side,
            bond_lamports: PROPOSAL_BOND_LAMPORTS,
            disputed_at: now,
        });
        Ok(())
    }

    /// Settle an unchallenged proposal once the window elapses. Permissionless
    /// (in practice the cron). Returns the proposer's bond, then resolves the
    /// market to the proposed outcome.
    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (proposed_side, pool_yes, pool_no, bond) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Proposed, EscrowError::NotProposed);
            let deadline = m
                .proposed_at
                .checked_add(CHALLENGE_WINDOW_SECS)
                .ok_or(EscrowError::MathOverflow)?;
            require!(now >= deadline, EscrowError::ChallengeWindowOpen);
            require_keys_eq!(
                ctx.accounts.proposer.key(),
                m.proposer,
                EscrowError::WrongFeeRecipient
            );
            (m.proposed_side, m.pool_yes, m.pool_no, m.bond_lamports)
        };

        // Return the bond FIRST so the pot accounting below sees a clean PDA.
        refund_bond(
            &ctx.accounts.market,
            &ctx.accounts.proposer.to_account_info(),
            bond,
        )?;
        ctx.accounts.market.bond_lamports = 0;

        if pool_yes == 0 || pool_no == 0 {
            void_market(&mut ctx.accounts.market, VOID_ONE_SIDED, now);
            return Ok(());
        }

        let outcome = if proposed_side == WinningSide::No {
            Side::No
        } else {
            Side::Yes
        };
        let sinks = FeeSinks {
            platform_wallet: ctx.accounts.platform_wallet.as_ref().map(|a| a.to_account_info()),
            creator: ctx.accounts.creator.as_ref().map(|a| a.to_account_info()),
            vault_token: ctx.accounts.vault_token.as_ref().map(|a| a.to_account_info()),
            platform_token: ctx.accounts.platform_token.as_ref().map(|a| a.to_account_info()),
            creator_token: ctx.accounts.creator_token.as_ref().map(|a| a.to_account_info()),
            token_program: ctx.accounts.token_program.as_ref().map(|a| a.to_account_info()),
        };
        let fee_total = take_fees(&ctx.accounts.market, &ctx.accounts.config, &sinks)?;
        mark_resolved(&mut ctx.accounts.market, outcome, fee_total, now)
    }

    /// Settle a disputed market. Config-authority only — the escalation
    /// backstop, and deliberately the ONLY place a platform key can decide an
    /// outcome, reachable only after someone staked a bond to challenge.
    ///
    /// `Some(side)` resolves and awards BOTH bonds to whichever party was right.
    /// `None` voids and returns both bonds — the honest answer when the question
    /// itself turned out to be unresolvable.
    pub fn adjudicate(ctx: Context<Adjudicate>, outcome: Option<Side>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (proposed_side, pool_yes, pool_no, bond) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Disputed, EscrowError::NotDisputed);
            require_keys_eq!(
                ctx.accounts.proposer.key(),
                m.proposer,
                EscrowError::WrongFeeRecipient
            );
            require_keys_eq!(
                ctx.accounts.disputer.key(),
                m.disputer,
                EscrowError::WrongFeeRecipient
            );
            (m.proposed_side, m.pool_yes, m.pool_no, m.bond_lamports)
        };

        let Some(side) = outcome else {
            // Unresolvable question → void, both bonds returned intact.
            let half = bond / 2;
            refund_bond(
                &ctx.accounts.market,
                &ctx.accounts.proposer.to_account_info(),
                half,
            )?;
            refund_bond(
                &ctx.accounts.market,
                &ctx.accounts.disputer.to_account_info(),
                bond.checked_sub(half).ok_or(EscrowError::MathOverflow)?,
            )?;
            ctx.accounts.market.bond_lamports = 0;
            void_market(&mut ctx.accounts.market, VOID_ADJUDICATED, now);
            return Ok(());
        };

        // The assertion stood iff the adjudicated side matches it.
        let upheld = matches!(
            (proposed_side, side),
            (WinningSide::Yes, Side::Yes) | (WinningSide::No, Side::No)
        );
        let winner = if upheld {
            ctx.accounts.proposer.to_account_info()
        } else {
            ctx.accounts.disputer.to_account_info()
        };
        let bond_winner = winner.key();
        refund_bond(&ctx.accounts.market, &winner, bond)?;
        ctx.accounts.market.bond_lamports = 0;
        emit!(DisputeAdjudicated {
            market: ctx.accounts.market.key(),
            upheld,
            bond_winner,
            bond_lamports: bond,
            resolved_at: now,
        });

        if pool_yes == 0 || pool_no == 0 {
            void_market(&mut ctx.accounts.market, VOID_ONE_SIDED, now);
            return Ok(());
        }
        let sinks = FeeSinks {
            platform_wallet: ctx.accounts.platform_wallet.as_ref().map(|a| a.to_account_info()),
            creator: ctx.accounts.creator.as_ref().map(|a| a.to_account_info()),
            vault_token: ctx.accounts.vault_token.as_ref().map(|a| a.to_account_info()),
            platform_token: ctx.accounts.platform_token.as_ref().map(|a| a.to_account_info()),
            creator_token: ctx.accounts.creator_token.as_ref().map(|a| a.to_account_info()),
            token_program: ctx.accounts.token_program.as_ref().map(|a| a.to_account_info()),
        };
        let fee_total = take_fees(&ctx.accounts.market, &ctx.accounts.config, &sinks)?;
        mark_resolved(&mut ctx.accounts.market, side, fee_total, now)
    }


    /// Winner pulls their pro-rata payout. One tx per winner (no unbounded loop).
    pub fn claim(ctx: Context<Claim>, side: Side) -> Result<()> {
        let (winning_side, pool_yes, pool_no, fee_total) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Resolved, EscrowError::NotResolved);
            (m.winning_side, m.pool_yes, m.pool_no, m.fee_total)
        };
        let pos = &ctx.accounts.position;
        require!(!pos.claimed, EscrowError::AlreadyClaimed);
        let is_winner = matches!(
            (winning_side, side),
            (WinningSide::Yes, Side::Yes) | (WinningSide::No, Side::No)
        );
        require!(is_winner, EscrowError::NotWinningSide);

        let pot = pool_yes.checked_add(pool_no).ok_or(EscrowError::MathOverflow)?;
        let distributable = pot.checked_sub(fee_total).ok_or(EscrowError::MathOverflow)?;
        let winning_pool = match side {
            Side::Yes => pool_yes,
            Side::No => pool_no,
        };
        let amount = math::payout(pos.amount, distributable, winning_pool)?;

        pay_out(&ctx.accounts.market, &ctx.accounts, amount)?;

        ctx.accounts.position.claimed = true;
        emit!(PayoutClaimed {
            market: ctx.accounts.market.key(),
            user: ctx.accounts.user.key(),
            amount,
        });
        Ok(())
    }

    /// Refund a stake from a voided market (full, no fee).
    pub fn claim_refund(ctx: Context<Claim>, side: Side) -> Result<()> {
        {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Voided, EscrowError::NotVoided);
        }
        let pos = &ctx.accounts.position;
        require!(!pos.claimed, EscrowError::AlreadyClaimed);
        require!(pos.side == side, EscrowError::NotWinningSide);
        let amount = pos.amount;

        pay_out(&ctx.accounts.market, &ctx.accounts, amount)?;

        ctx.accounts.position.claimed = true;
        emit!(RefundClaimed {
            market: ctx.accounts.market.key(),
            user: ctx.accounts.user.key(),
            amount,
        });
        Ok(())
    }

    /// Permissionless escape hatch. A market still `Open` well past its resolve
    /// time is abandoned — the host lost their key, changed wallets, or simply
    /// walked away; or a PRICE_PYTH feed never produced a usable update. Anyone
    /// may void it after `ABANDON_GRACE_SECS` so every bettor can pull a full
    /// refund via `claim_refund`. No fee is taken and no outcome is declared.
    ///
    /// This is the only thing standing between a lost creator key and user funds
    /// locked in the vault forever, and it is deliberately permissionless: a
    /// rescue that only the platform could trigger would be another single point
    /// of failure. It cannot be used to grief a live market — the grace window
    /// is far longer than any legitimate resolution delay, and an honest host
    /// keeps exclusive control of the outcome for the whole of it.
    pub fn void_expired(ctx: Context<VoidExpired>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (status, resolves_at, proposed_at, bond, proposer, disputer) = {
            let m = &ctx.accounts.market;
            (
                m.status,
                m.resolves_at,
                m.proposed_at,
                m.bond_lamports,
                m.proposer,
                m.disputer,
            )
        };

        match status {
            // Nobody ever asserted an outcome.
            MarketStatus::Open => {
                let deadline = resolves_at
                    .checked_add(ABANDON_GRACE_SECS)
                    .ok_or(EscrowError::MathOverflow)?;
                require!(now >= deadline, EscrowError::NotAbandoned);
                void_market(&mut ctx.accounts.market, VOID_ABANDONED, now);
            }
            // Challenged, and the authority never adjudicated. Return both
            // bonds and refund every bettor — the alternative is user funds
            // held hostage by an unresponsive authority, which is exactly the
            // failure mode this whole escape hatch exists to prevent.
            MarketStatus::Disputed => {
                let deadline = proposed_at
                    .checked_add(CHALLENGE_WINDOW_SECS)
                    .and_then(|t| t.checked_add(ADJUDICATION_GRACE_SECS))
                    .ok_or(EscrowError::MathOverflow)?;
                require!(now >= deadline, EscrowError::NotAbandoned);
                let p = ctx
                    .accounts
                    .proposer
                    .as_ref()
                    .ok_or(EscrowError::WrongFeeRecipient)?;
                let d = ctx
                    .accounts
                    .disputer
                    .as_ref()
                    .ok_or(EscrowError::WrongFeeRecipient)?;
                require_keys_eq!(p.key(), proposer, EscrowError::WrongFeeRecipient);
                require_keys_eq!(d.key(), disputer, EscrowError::WrongFeeRecipient);
                let half = bond / 2;
                refund_bond(&ctx.accounts.market, &p.to_account_info(), half)?;
                refund_bond(
                    &ctx.accounts.market,
                    &d.to_account_info(),
                    bond.checked_sub(half).ok_or(EscrowError::MathOverflow)?,
                )?;
                ctx.accounts.market.bond_lamports = 0;
                void_market(&mut ctx.accounts.market, VOID_ABANDONED, now);
            }
            // Proposed is NOT stuck — anyone may `finalize` it once the
            // challenge window closes. Resolved/Voided are already terminal.
            _ => return Err(EscrowError::AlreadyResolved.into()),
        }
        Ok(())
    }

    /// Authority-only janitor: after the long claim grace, sweep any residual
    /// dust (floor remainders + unclaimed stakes) to the platform wallet and
    /// close the Market PDA, reclaiming rent. Closing makes remaining Positions
    /// unclaimable — only callable past CLAIM_GRACE_SECS so winners have had
    /// ample time. For USDC, the caller must also close the vault token account
    /// in the same tx (see CloseMarket notes).
    ///
    /// NOTE (auditor): confirm the product wants forfeiture of unclaimed winnings
    /// vs. an indefinitely-open claim. This is the only path that touches funds
    /// without a matching Position, so it is authority-gated + time-locked.
    pub fn close_market(ctx: Context<CloseMarket>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.market;
        require!(
            matches!(m.status, MarketStatus::Resolved | MarketStatus::Voided),
            EscrowError::NotCloseable
        );
        require!(
            m.resolved_at != 0 && now >= m.resolved_at + CLAIM_GRACE_SECS,
            EscrowError::NotCloseable
        );

        // SOL: the `close = platform_wallet` constraint sweeps the Market PDA's
        // entire lamport balance (rent reserve + any dust/unclaimed) to the
        // platform wallet and zeroes the account — nothing to do in the handler.
        //
        // USDC: the Market PDA holds no lamports beyond rent; the funds live in
        // the vault token account. NOTE (Rust dev): add a `close_account` CPI
        // (authority = market PDA signer seeds) here to drain the USDC vault to
        // the platform token account and reclaim its rent. Left out of this draft
        // to avoid guessing the SPL close-account wiring.
        Ok(())
    }
}

/* ── resolution helpers (shared by resolve / finalize / adjudicate) ─────── */

/// True for the resolution kinds that settle through the optimistic oracle.
fn resolution_is_optimistic(r: Resolution) -> bool {
    matches!(r, Resolution::Host | Resolution::Community)
}

/// Fee recipients for the currency-aware settlement paths. Holds cloned
/// `AccountInfo`s rather than a `&Context<_>` because `Context` is invariant
/// over `'info`, which makes passing it to a shared helper ill-typed — the
/// reason this logic used to be copy-pasted inline.
struct FeeSinks<'info> {
    platform_wallet: Option<AccountInfo<'info>>,
    creator: Option<AccountInfo<'info>>,
    vault_token: Option<AccountInfo<'info>>,
    platform_token: Option<AccountInfo<'info>>,
    creator_token: Option<AccountInfo<'info>>,
    token_program: Option<AccountInfo<'info>>,
}

/// Take the platform + creator cut from the pot, returning the combined total.
/// Fee bps are read LIVE from Config, matching what the mirror records.
fn take_fees<'info>(
    market: &Account<'info, Market>,
    config: &Account<'info, Config>,
    sinks: &FeeSinks<'info>,
) -> Result<u64> {
    let pot = market
        .pool_yes
        .checked_add(market.pool_no)
        .ok_or(EscrowError::MathOverflow)?;
    let platform_cut = math::fee_cut(pot, config.platform_fee_bps)?;
    let creator_cut = math::fee_cut(pot, config.creator_fee_bps)?;
    let fee_total = platform_cut
        .checked_add(creator_cut)
        .ok_or(EscrowError::MathOverflow)?;

    match market.currency {
        Currency::Sol => {
            let platform = sinks
                .platform_wallet
                .as_ref()
                .ok_or(EscrowError::WrongFeeRecipient)?;
            let creator = sinks.creator.as_ref().ok_or(EscrowError::WrongFeeRecipient)?;
            require_keys_eq!(
                platform.key(),
                config.platform_wallet,
                EscrowError::WrongFeeRecipient
            );
            require_keys_eq!(creator.key(), market.creator, EscrowError::WrongFeeRecipient);
            debit_market_lamports(market, platform, platform_cut)?;
            debit_market_lamports(market, creator, creator_cut)?;
        }
        Currency::Usdc => {
            // Recipient identity is enforced by the `token::mint` +
            // `token::authority` constraints on every context that carries
            // these accounts — see the note on `Resolve`.
            let vault = sinks
                .vault_token
                .as_ref()
                .ok_or(EscrowError::WrongTokenAccounts)?;
            let platform_token = sinks
                .platform_token
                .as_ref()
                .ok_or(EscrowError::WrongTokenAccounts)?;
            let creator_token = sinks
                .creator_token
                .as_ref()
                .ok_or(EscrowError::WrongTokenAccounts)?;
            let token_program = sinks
                .token_program
                .as_ref()
                .ok_or(EscrowError::WrongTokenAccounts)?;
            let id = market.market_id.to_le_bytes();
            let seeds: &[&[u8]] = &[MARKET_SEED, id.as_ref(), &[market.bump]];
            let signer = &[seeds];
            token::transfer(
                CpiContext::new_with_signer(
                    token_program.clone(),
                    SplTransfer {
                        from: vault.clone(),
                        to: platform_token.clone(),
                        authority: market.to_account_info(),
                    },
                    signer,
                ),
                platform_cut,
            )?;
            token::transfer(
                CpiContext::new_with_signer(
                    token_program.clone(),
                    SplTransfer {
                        from: vault.clone(),
                        to: creator_token.clone(),
                        authority: market.to_account_info(),
                    },
                    signer,
                ),
                creator_cut,
            )?;
        }
    }
    Ok(fee_total)
}

/// Flip a market to Resolved and announce it. Call AFTER `take_fees`.
fn mark_resolved(
    market: &mut Account<Market>,
    win: Side,
    fee_total: u64,
    now: i64,
) -> Result<()> {
    let pot = market
        .pool_yes
        .checked_add(market.pool_no)
        .ok_or(EscrowError::MathOverflow)?;
    market.fee_total = fee_total;
    market.winning_side = match win {
        Side::Yes => WinningSide::Yes,
        Side::No => WinningSide::No,
    };
    market.status = MarketStatus::Resolved;
    market.resolved_at = now;
    emit!(MarketResolved {
        market: market.key(),
        winning_side: market.winning_side,
        pot,
        fee_total,
        resolved_at: now,
    });
    Ok(())
}

/// Flip a market to Voided (full refunds, no fee) and announce it.
fn void_market(market: &mut Account<Market>, reason: u8, now: i64) {
    market.status = MarketStatus::Voided;
    market.resolved_at = now;
    emit!(MarketVoided {
        market: market.key(),
        reason,
        resolved_at: now,
    });
}

/// Return bond lamports. Distinct from `debit_market_lamports` because this is
/// the ONE path allowed to spend the bond reserve — everything else is fenced
/// out of it so a bond can never be paid out as somebody's winnings.
fn refund_bond<'info>(
    market: &Account<'info, Market>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let market_ai = market.to_account_info();
    let cur = market_ai.lamports();
    let after = cur.checked_sub(amount).ok_or(EscrowError::MathOverflow)?;
    require!(
        after >= market.rent_reserve_lamports,
        EscrowError::MathOverflow
    );
    **market_ai.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(EscrowError::MathOverflow)?;
    Ok(())
}

/* ── payout helpers (currency-aware) ────────────────────────────────────── */

/// Pay `amount` to the user from the market vault (claim/refund). Generic over
/// the Claim context (SOL via lamports, USDC via token CPI).
fn pay_out<'info>(
    market: &Account<'info, Market>,
    accounts: &Claim<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    match market.currency {
        Currency::Sol => {
            debit_market_lamports(market, &accounts.user.to_account_info(), amount)?;
        }
        Currency::Usdc => {
            let vault = accounts.vault_token.as_ref().ok_or(EscrowError::WrongTokenAccounts)?;
            let user_token = accounts.user_token.as_ref().ok_or(EscrowError::WrongTokenAccounts)?;
            let token_program = accounts.token_program.as_ref().ok_or(EscrowError::WrongTokenAccounts)?;
            let id = market.market_id.to_le_bytes();
            let seeds: &[&[u8]] = &[MARKET_SEED, id.as_ref(), &[market.bump]];
            token::transfer(
                CpiContext::new_with_signer(
                    token_program.to_account_info(),
                    SplTransfer {
                        from: vault.to_account_info(),
                        to: user_token.to_account_info(),
                        authority: market.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
            )?;
        }
    }
    Ok(())
}

/// Move lamports OUT of the program-owned Market PDA, never dipping below its
/// rent reserve. Direct manipulation is valid because this program owns the PDA.
fn debit_market_lamports<'info>(
    market: &Account<'info, Market>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let market_ai = market.to_account_info();
    let cur = market_ai.lamports();
    let after = cur.checked_sub(amount).ok_or(EscrowError::MathOverflow)?;
    // Floor = rent reserve PLUS any live optimistic-oracle bond. Bonds sit on
    // this PDA but are not part of the pot, so no payout, fee or refund may
    // ever reach into them — only `refund_bond` can.
    let floor = market
        .rent_reserve_lamports
        .checked_add(market.bond_lamports)
        .ok_or(EscrowError::MathOverflow)?;
    require!(after >= floor, EscrowError::MathOverflow);
    **market_ai.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(EscrowError::MathOverflow)?;
    Ok(())
}

/* ── Account contexts ───────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &config.market_count.to_le_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// Must match config.platform_wallet — receives the create fee.
    #[account(mut, address = config.platform_wallet @ EscrowError::WrongFeeRecipient)]
    pub platform_wallet: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(side: Side)]
pub struct PlaceBet<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), user.key().as_ref(), side.as_seed()],
        bump
    )]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub user: Signer<'info>,
    // ── USDC path (None for SOL markets) ──
    pub usdc_mint: Option<Account<'info, Mint>>,
    #[account(mut)]
    pub user_token: Option<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = user,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = market
    )]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Permissionless for PRICE_PYTH; must equal market.resolver for HOST.
    pub signer: Signer<'info>,
    /// CHECK: Pyth receiver `PriceUpdateV2` account (PRICE_PYTH only). Owner +
    /// feed id + freshness are verified in `pyth::read_price_e6`.
    pub price_update: Option<UncheckedAccount<'info>>,
    // ── SOL fee recipients ──
    #[account(mut)]
    pub platform_wallet: Option<SystemAccount<'info>>,
    #[account(mut)]
    pub creator: Option<SystemAccount<'info>>,
    // ── USDC fee path ──
    // Every one of these is constrained to the configured USDC mint AND to the
    // expected owner. Without the owner checks the resolver — who for HOST
    // markets IS the creator — could pass their own token account as
    // `platform_token` and take the platform's cut on top of their own.
    #[account(
        mut,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = config.usdc_mint,
        token::authority = market
    )]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    /// Must be owned by `config.platform_wallet` — receives the platform cut.
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = config.platform_wallet
    )]
    pub platform_token: Option<Account<'info, TokenAccount>>,
    /// Must be owned by `market.creator` — receives the creator cut.
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = market.creator
    )]
    pub creator_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}

#[derive(Accounts)]
#[instruction(side: Side)]
pub struct Claim<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.key().as_ref(), user.key().as_ref(), side.as_seed()],
        bump = position.bump,
        has_one = user,
        has_one = market,
    )]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub user: Signer<'info>,
    // ── USDC path ──
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump)]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub user_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}

#[derive(Accounts)]
pub struct VoidExpired<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Permissionless — anyone may rescue an abandoned market. Bettors still
    /// pull their own refunds via `claim_refund`, so the only funds this can
    /// move are the two bonds, and both go back to the keys that posted them.
    pub signer: Signer<'info>,
    /// Required only on the Disputed path — must equal `market.proposer`.
    #[account(mut)]
    pub proposer: Option<SystemAccount<'info>>,
    /// Required only on the Disputed path — must equal `market.disputer`.
    #[account(mut)]
    pub disputer: Option<SystemAccount<'info>>,
}

#[derive(Accounts)]
pub struct Propose<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Anyone. Pays the bond, which is why this must be `mut`.
    #[account(mut)]
    pub proposer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Dispute<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Anyone. Matches the proposer's bond.
    #[account(mut)]
    pub disputer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Permissionless crank — settling an unchallenged assertion is a public
    /// good, so anyone (in practice the cron) may trigger it.
    pub signer: Signer<'info>,
    /// Must equal `market.proposer`; receives the bond back.
    #[account(mut)]
    pub proposer: SystemAccount<'info>,
    // ── SOL fee recipients ──
    #[account(mut)]
    pub platform_wallet: Option<SystemAccount<'info>>,
    #[account(mut)]
    pub creator: Option<SystemAccount<'info>>,
    // ── USDC fee path — same owner/mint fencing as `Resolve` ──
    #[account(
        mut,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = config.usdc_mint,
        token::authority = market
    )]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = config.platform_wallet
    )]
    pub platform_token: Option<Account<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = market.creator
    )]
    pub creator_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}

#[derive(Accounts)]
pub struct Adjudicate<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// The config authority (Squads multisig). The ONLY key that can decide a
    /// disputed outcome, and only once a bond has been staked against it.
    pub authority: Signer<'info>,
    /// Must equal `market.proposer`.
    #[account(mut)]
    pub proposer: SystemAccount<'info>,
    /// Must equal `market.disputer`.
    #[account(mut)]
    pub disputer: SystemAccount<'info>,
    // ── SOL fee recipients ──
    #[account(mut)]
    pub platform_wallet: Option<SystemAccount<'info>>,
    #[account(mut)]
    pub creator: Option<SystemAccount<'info>>,
    // ── USDC fee path — same owner/mint fencing as `Resolve` ──
    #[account(
        mut,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
        token::mint = config.usdc_mint,
        token::authority = market
    )]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = config.platform_wallet
    )]
    pub platform_token: Option<Account<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = config.usdc_mint,
        token::authority = market.creator
    )]
    pub creator_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}

#[derive(Accounts)]
pub struct CloseMarket<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    /// `close = platform_wallet` returns the Market PDA rent to the platform
    /// wallet once the grace has elapsed.
    #[account(
        mut,
        seeds = [MARKET_SEED, &market.market_id.to_le_bytes()],
        bump = market.bump,
        close = platform_wallet,
    )]
    pub market: Account<'info, Market>,
    pub authority: Signer<'info>,
    #[account(mut, address = config.platform_wallet @ EscrowError::WrongFeeRecipient)]
    pub platform_wallet: SystemAccount<'info>,
}
