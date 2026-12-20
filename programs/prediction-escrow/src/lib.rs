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
//!   2. The authority pubkey (passed to `initialize_config`).
//!      ⚠️ multisig is deferred future work, not a current control (docs/custom-pairs.md §5.7e-f).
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

declare_id!("j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma"); // devnet deploy keypair

const VAULT_SEED: &[u8] = b"vault";

#[program]
pub mod prediction_escrow {
    use super::*;

    /// One-time: create the global Config. `authority` is intended to be a
    /// multisig — ⚠️ multisig is deferred future work, not a current control (docs/custom-pairs.md §5.7e-f); today it is a
    /// plain keypair that is also the upgrade authority. Params are validated
    /// against the fee cap.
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

    /// Create a market. `duration_secs` in [MIN_DURATION_SECS, MAX_DURATION_SECS]
    /// = [5 min, 7 days] (constants.rs); betting closes a small buffer before
    /// `resolves_at`. A flat SOL create fee → platform wallet.
    /// ⚠️ SOURCE bound only. The build currently DEPLOYED still enforces the old
    /// 24h cap, so the app clamps to DEPLOYED_MAX_DURATION_SEC = 86_400
    /// (src/lib/predictions/duration.ts) until this program is redeployed —
    /// raise that constant only together with the redeploy.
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

    /// Resolve after `resolves_at`. PRICE_PYTH is permissionless (reads the
    /// uniquely pinned Pyth print; a bad price account REVERTS);
    /// HOST/COMMUNITY must be signed by the market `resolver`. One-sided pools
    /// or an unreliable pinned print → VOID (full refunds, no fee).
    pub fn resolve(ctx: Context<Resolve>, host_outcome: Option<Side>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (resolution, comparator, threshold_e6, pool_yes, pool_no, resolver, feed_id, resolves_at) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Open, EscrowError::AlreadyResolved);
            require!(now >= m.resolves_at, EscrowError::NotResolvable);
            (
                m.resolution,
                m.comparator,
                m.threshold_e6,
                m.pool_yes,
                m.pool_no,
                m.resolver,
                m.feed_id,
                m.resolves_at,
            )
        };

        // A one-sided pot voids whatever the price says, so it must not wait
        // on (or be blocked by) the oracle: before audit #4 a one-sided Pyth
        // market voided immediately, and requiring the pinned print here
        // would strand it Open until void_expired.
        let one_sided = pool_yes == 0 || pool_no == 0;

        // Determine the outcome (or None → void).
        let outcome: Option<Side> = match resolution {
            Resolution::PricePyth if one_sided => None,
            Resolution::PricePyth => {
                let pu = ctx
                    .accounts
                    .price_update
                    .as_ref()
                    .ok_or(EscrowError::WrongPythFeed)?;
                // Pinned to the FIRST print at/after the market's own
                // resolves_at (see pyth.rs). Every read error PROPAGATES: a
                // wrong-owner / wrong-feed / unpinned / Partial account is the
                // CALLER's mistake and must revert, never void the market
                // (audit #4 — that was a permissionless force-void). The only
                // void from here is the unique print itself being unreliable;
                // a market with no usable print voids via `void_expired` after
                // PYTH_VOID_GRACE_SECS.
                match pyth::read_price_e6(&pu.to_account_info(), &feed_id, resolves_at)? {
                    pyth::PriceVerdict::Price(value_e6) => {
                        let yes = match comparator {
                            Comparator::Gte => value_e6 >= threshold_e6,
                            Comparator::Lte => value_e6 <= threshold_e6,
                        };
                        Some(if yes { Side::Yes } else { Side::No })
                    }
                    pyth::PriceVerdict::Unreliable => None,
                }
            }
            // ⛔ MAINNET NOTE — THE CREATOR IS THE ORACLE HERE, WITH NO BOND.
            // `resolver` is set to the creator at create_market and
            // `host_outcome` is caller-supplied, so for Host and Community
            // markets the creator alone names the winning side: they can bet
            // heavily, then resolve their own way and take the pot minus fees.
            // There is no dispute period, no bond and no independent oracle.
            //
            // This is the DOCUMENTED design for host-resolved markets, not an
            // oversight, which is why it is annotated rather than changed —
            // adding a bond or challenge window is a product decision with its
            // own economics, and it contradicts the project's stated UMA-style
            // "creator has NO special power" intent, so the two need
            // reconciling before mainnet rather than being silently picked
            // between here. Pyth-resolved markets are unaffected.
            Resolution::Host | Resolution::Community => {
                require_keys_eq!(ctx.accounts.signer.key(), resolver, EscrowError::Unauthorized);
                Some(host_outcome.ok_or(EscrowError::MissingOutcome)?)
            }
        };

        if outcome.is_none() || one_sided {
            let m = &mut ctx.accounts.market;
            m.status = MarketStatus::Voided;
            m.resolved_at = now;
            emit!(MarketVoided {
                market: m.key(),
                reason: if one_sided { 1 } else { 0 },
                resolved_at: now,
            });
            return Ok(());
        }

        // Two-sided resolution → take fees, set winner.
        let pot = pool_yes.checked_add(pool_no).ok_or(EscrowError::MathOverflow)?;
        let platform_cut = math::fee_cut(pot, ctx.accounts.config.platform_fee_bps)?;
        let creator_cut = math::fee_cut(pot, ctx.accounts.config.creator_fee_bps)?;
        let fee_total = platform_cut.checked_add(creator_cut).ok_or(EscrowError::MathOverflow)?;

        // Pay the platform + creator fee in the market currency. Inlined (not a
        // helper taking &Context) because Context is invariant over 'info, which
        // makes passing &Context<Resolve> to a function ill-typed.
        match ctx.accounts.market.currency {
            Currency::Sol => {
                let platform = ctx
                    .accounts
                    .platform_wallet
                    .as_ref()
                    .ok_or(EscrowError::WrongFeeRecipient)?;
                let creator = ctx
                    .accounts
                    .creator
                    .as_ref()
                    .ok_or(EscrowError::WrongFeeRecipient)?;
                require_keys_eq!(
                    platform.key(),
                    ctx.accounts.config.platform_wallet,
                    EscrowError::WrongFeeRecipient
                );
                require_keys_eq!(
                    creator.key(),
                    ctx.accounts.market.creator,
                    EscrowError::WrongFeeRecipient
                );
                debit_market_lamports(&ctx.accounts.market, &platform.to_account_info(), platform_cut)?;
                debit_market_lamports(&ctx.accounts.market, &creator.to_account_info(), creator_cut)?;
            }
            Currency::Usdc => {
                let vault = ctx.accounts.vault_token.as_ref().ok_or(EscrowError::WrongTokenAccounts)?;
                let platform_token = ctx
                    .accounts
                    .platform_token
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                let creator_token = ctx
                    .accounts
                    .creator_token
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(EscrowError::WrongTokenAccounts)?;
                // ── THE FEE RECIPIENTS MUST BE WHO THE CONFIG SAYS ──
                // The SOL arm above require_keys_eq!s both recipients; this arm
                // had NO constraint of any kind, on the accounts struct or
                // here. `platform_token` and `creator_token` are plain
                // `#[account(mut)] Account<TokenAccount>` — caller-supplied.
                //
                // Since `resolve` is PERMISSIONLESS for PRICE_PYTH markets, any
                // passer-by could, once `now >= resolves_at`, call it with two
                // token accounts THEY own and receive the entire platform +
                // creator fee out of the vault. On a 1,000 USDC pot at the
                // documented 4% / 1% that is 50 USDC per market, repeatable
                // against every USDC price market on the program.
                //
                // Owner AND mint are both checked: the owner is what stops the
                // theft, and the mint stops a same-owner account of a different
                // SPL token being used to misdirect the transfer. The vault
                // already gets the identical mint treatment at :259.
                require_keys_eq!(
                    platform_token.owner,
                    ctx.accounts.config.platform_wallet,
                    EscrowError::WrongFeeRecipient
                );
                require_keys_eq!(
                    creator_token.owner,
                    ctx.accounts.market.creator,
                    EscrowError::WrongFeeRecipient
                );
                require!(
                    platform_token.mint == ctx.accounts.config.usdc_mint
                        && creator_token.mint == ctx.accounts.config.usdc_mint,
                    EscrowError::WrongTokenAccounts
                );

                let m = &ctx.accounts.market;
                let id = m.market_id.to_le_bytes();
                let seeds: &[&[u8]] = &[MARKET_SEED, id.as_ref(), &[m.bump]];
                let signer = &[seeds];
                token::transfer(
                    CpiContext::new_with_signer(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: vault.to_account_info(),
                            to: platform_token.to_account_info(),
                            authority: m.to_account_info(),
                        },
                        signer,
                    ),
                    platform_cut,
                )?;
                token::transfer(
                    CpiContext::new_with_signer(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: vault.to_account_info(),
                            to: creator_token.to_account_info(),
                            authority: m.to_account_info(),
                        },
                        signer,
                    ),
                    creator_cut,
                )?;
            }
        }

        let win = outcome.unwrap();
        let m = &mut ctx.accounts.market;
        m.fee_total = fee_total;
        m.winning_side = match win {
            Side::Yes => WinningSide::Yes,
            Side::No => WinningSide::No,
        };
        m.status = MarketStatus::Resolved;
        m.resolved_at = now;
        emit!(MarketResolved {
            market: m.key(),
            winning_side: m.winning_side,
            pot,
            fee_total,
            resolved_at: now,
        });
        Ok(())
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

    /// Authority-only janitor: after the long claim grace, sweep whatever SOL is
    /// left on the Market PDA to the platform wallet and close it, reclaiming
    /// rent. Read that literally — it is NOT only floor dust: for a SOL market
    /// the PDA's lamports ARE the pot, so an unclaimed WINNER's entire payout is
    /// forfeited to the platform along with the remainders. Closing makes
    /// remaining Positions unclaimable — only callable past CLAIM_GRACE_SECS
    /// (90 days) so winners have had ample time.
    ///
    /// SOL ONLY. A USDC market is REFUSED (UsdcVaultWouldStrand): closing the
    /// Market PDA destroys the vault's signing authority, so any USDC still in
    /// it would be unreachable forever. This line previously said the caller
    /// "must also close the vault token account in the same tx" — CloseMarket
    /// has no vault, token-program or platform-token account to do that with,
    /// so the instruction could not honour its own instruction.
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
        // ══════════════════════════════════════════════════════════════════
        //  USDC: REFUSE. CLOSING WOULD STRAND THE VAULT FOREVER.
        // ══════════════════════════════════════════════════════════════════
        // The Market PDA holds no lamports beyond rent for a USDC market — the
        // funds live in a separate vault token account whose AUTHORITY is this
        // PDA. `close = platform_wallet` zeroes the PDA, so after this
        // instruction nothing can ever sign for that vault again: every USDC
        // still in it (floor dust, and any entire unclaimed winner payout)
        // becomes permanently unreachable. That is not a dust write-off, it is
        // destroying user funds, and it is irreversible.
        //
        // The handler used to be a bare `Ok(())` under a NOTE asking a Rust dev
        // to add a close_account CPI "left out of this draft". A NOTE does not
        // stop the instruction: the draft SUCCEEDED and stranded the vault.
        //
        // Refusing is the fail-closed direction (checklist G): the cost is that
        // a USDC market's rent stays unreclaimed and its row stays open — and
        // an open market is one whose winners can still CLAIM. The cost of
        // proceeding is unrecoverable user money. The drain path is the
        // separate, appended `close_market_usdc` (audit #5b), so CloseMarket's
        // account list and its callers are unchanged.
        require!(
            !matches!(m.currency, Currency::Usdc),
            EscrowError::UsdcVaultWouldStrand
        );
        Ok(())
    }

    /// APPENDED (audit #4 + #5a). Permissionless liveness valve: void an Open
    /// market nobody resolved, so its stakes refund instead of locking forever.
    ///   PRICE_PYTH       — after resolves_at + PYTH_VOID_GRACE_SECS (24h).
    ///                      The ONLY way a Pyth market voids without a price;
    ///                      `resolve` with a bad account reverts.
    ///   HOST/COMMUNITY   — after resolves_at + RESOLVE_DEADLINE_SECS (7d),
    ///                      covering a resolver who vanished.
    /// Moves no funds; refunds go through `claim_refund` as for any void.
    pub fn void_expired(ctx: Context<VoidExpired>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.status == MarketStatus::Open, EscrowError::AlreadyResolved);
        require!(
            void_expired_allowed(m.resolution, m.resolves_at, now)?,
            EscrowError::VoidTooEarly
        );
        m.status = MarketStatus::Voided;
        m.resolved_at = now;
        emit!(MarketVoided {
            market: m.key(),
            reason: 2,
            resolved_at: now,
        });
        Ok(())
    }

    /// APPENDED (audit #5b). The USDC twin of `close_market`: after the same
    /// CLAIM_GRACE_SECS, sweep the vault's remaining USDC to the platform
    /// wallet's USDC account, close the vault (rent → platform wallet) signed
    /// by the market seeds, then close the Market PDA. Same authority gate and
    /// the same forfeiture semantics as the SOL path (unclaimed winnings after
    /// 90 days go to the platform). A USDC market that never took a bet has no
    /// vault; the vault slot is still bound to its PDA address, so passing
    /// "no vault" for a market that HAS one is impossible.
    pub fn close_market_usdc(ctx: Context<CloseMarketUsdc>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let m = &ctx.accounts.market;
            require!(matches!(m.currency, Currency::Usdc), EscrowError::NotUsdcMarket);
            require!(
                matches!(m.status, MarketStatus::Resolved | MarketStatus::Voided),
                EscrowError::NotCloseable
            );
            require!(
                m.resolved_at != 0
                    && now
                        >= m
                            .resolved_at
                            .checked_add(CLAIM_GRACE_SECS)
                            .ok_or(EscrowError::MathOverflow)?,
                EscrowError::NotCloseable
            );
        }

        let vault_ai = ctx.accounts.vault_token.to_account_info();
        let vault_exists = vault_ai.owner == &token::ID && !vault_ai.data_is_empty();
        if vault_exists {
            let vault: TokenAccount = {
                let data = vault_ai.try_borrow_data()?;
                TokenAccount::try_deserialize(&mut &data[..])?
            };
            require!(
                vault.mint == ctx.accounts.config.usdc_mint,
                EscrowError::InvalidMint
            );
            require_keys_eq!(
                vault.owner,
                ctx.accounts.market.key(),
                EscrowError::WrongTokenAccounts
            );
            let m = &ctx.accounts.market;
            let id = m.market_id.to_le_bytes();
            let seeds: &[&[u8]] = &[MARKET_SEED, id.as_ref(), &[m.bump]];
            let signer = &[seeds];
            if vault.amount > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.to_account_info(),
                        SplTransfer {
                            from: vault_ai.clone(),
                            to: ctx.accounts.platform_token.to_account_info(),
                            authority: m.to_account_info(),
                        },
                        signer,
                    ),
                    vault.amount,
                )?;
            }
            token::close_account(CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token::CloseAccount {
                    account: vault_ai.clone(),
                    destination: ctx.accounts.platform_wallet.to_account_info(),
                    authority: m.to_account_info(),
                },
                signer,
            ))?;
        } else {
            // No vault ever created: the PDA address must hold no account
            // data. Stray lamports are tolerated — anyone can system-transfer
            // to the address, and requiring zero would let them block this
            // market's close forever. The PDA cannot sign, so they stay put.
            require!(vault_ai.data_is_empty(), EscrowError::WrongTokenAccounts);
        }
        // The Market PDA itself closes via `close = platform_wallet`.
        Ok(())
    }

    // ── APPENDED: thesis markets (THESIS-BOOK-SPEC.md), one USDC order book per
    // market. The accounts and handlers are in thesis.rs; the rules are book.rs.

    pub fn init_thesis_config(ctx: Context<InitThesisConfig>, args: ThesisConfigArgs) -> Result<()> {
        thesis::run_init_config(ctx, args)
    }

    pub fn update_thesis_config(ctx: Context<UpdateThesisConfig>, args: ThesisConfigUpdate) -> Result<()> {
        thesis::run_update_config(ctx, args)
    }

    pub fn propose_thesis_authority(ctx: Context<UpdateThesisConfig>, new_authority: Pubkey) -> Result<()> {
        thesis::run_propose_authority(ctx, new_authority)
    }

    pub fn accept_thesis_authority(ctx: Context<AcceptThesisRole>) -> Result<()> {
        thesis::run_accept_authority(ctx)
    }

    pub fn propose_thesis_override(ctx: Context<UpdateThesisConfig>, new_override: Pubkey) -> Result<()> {
        thesis::run_propose_override(ctx, new_override)
    }

    pub fn accept_thesis_override(ctx: Context<AcceptThesisRole>) -> Result<()> {
        thesis::run_accept_override(ctx)
    }

    pub fn create_thesis_market(ctx: Context<CreateThesisMarket>, args: CreateThesisArgs) -> Result<()> {
        thesis::run_create(ctx, args)
    }

    /// Remaining accounts: the positions of the fills' makers and of any
    /// eviction victim, found by owner in any order, extras ignored
    /// (MakerAccountMismatch if one is missing: the book has moved).
    pub fn place_order<'info>(
        ctx: Context<'_, '_, 'info, 'info, PlaceOrder<'info>>,
        kind: OrderKind,
        price: u8,
        qty: u64,
        tif: OrderTif,
    ) -> Result<()> {
        thesis::run_place_order(ctx, kind, price, qty, tif)
    }

    pub fn cancel_order(ctx: Context<CancelOrder>, id: u64) -> Result<()> {
        thesis::run_cancel_order(ctx, id)
    }

    pub fn cancel_thesis_market(ctx: Context<CancelThesisMarket>) -> Result<()> {
        thesis::run_cancel_market(ctx)
    }

    /// At most 32 orders a call (a larger max is clamped). Remaining accounts: their owners' positions, in crank order.
    pub fn close_orders<'info>(ctx: Context<'_, '_, 'info, 'info, CloseOrders<'info>>, max: u8) -> Result<()> {
        thesis::run_close_orders(ctx, max)
    }

    pub fn resolve_thesis(ctx: Context<ResolveThesis>) -> Result<()> {
        thesis::run_resolve(ctx)
    }

    pub fn advance_thesis_anchor(ctx: Context<ResolveThesis>) -> Result<()> {
        thesis::run_advance_anchor(ctx)
    }

    pub fn admin_void_thesis(ctx: Context<AdminVoidThesis>) -> Result<()> {
        thesis::run_admin_void(ctx)
    }

    pub fn withdraw_credit(ctx: Context<PayPosition>) -> Result<()> {
        thesis::run_withdraw_credit(ctx)
    }

    pub fn claim_thesis(ctx: Context<PayPosition>) -> Result<()> {
        thesis::run_claim(ctx)
    }

    pub fn distribute_thesis_fee(ctx: Context<DistributeThesisFee>, leg: FeeLeg) -> Result<()> {
        thesis::run_distribute_fee(ctx, leg)
    }

    pub fn close_thesis_book(ctx: Context<CloseThesisBook>) -> Result<()> {
        thesis::run_close_book(ctx)
    }

    /// The authority's allowlist of settlement sources: create_thesis_market
    /// takes only an enabled feed. Disabling a feed halts it at once: its live
    /// markets refuse every buy (FeedHalted), while sells, cancels, the crank
    /// and settlement go on. `session`: false = 24/7, true = session hours.
    pub fn set_thesis_feed(ctx: Context<SetThesisFeed>, feed_id: [u8; 32], enabled: bool, session: bool) -> Result<()> {
        thesis::run_set_feed(ctx, feed_id, enabled, session)
    }

    /// By anyone, on a settled market: closes a position R10 owes nothing (empty, or losing shares only:
    /// no claim, no token account) and whose owner rests no order; the rent goes back to its payer.
    pub fn close_thesis_position(ctx: Context<CloseThesisPosition>) -> Result<()> {
        thesis::run_close_position(ctx)
    }

    /// By anyone, once the book and every position are closed and every leg
    /// is paid: sweeps stray USDC to the treasury, then closes the vault and
    /// the market, their rent to the market's payer.
    pub fn close_thesis_market(ctx: Context<CloseThesisMarket>) -> Result<()> {
        thesis::run_close_market(ctx)
    }
}

/// When may an Open market be voided without being resolved?
pub fn void_expired_allowed(resolution: Resolution, resolves_at: i64, now: i64) -> Result<bool> {
    let grace = match resolution {
        Resolution::PricePyth => PYTH_VOID_GRACE_SECS,
        Resolution::Host | Resolution::Community => RESOLVE_DEADLINE_SECS,
    };
    let deadline = resolves_at.checked_add(grace).ok_or(EscrowError::MathOverflow)?;
    Ok(now >= deadline)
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
    require!(after >= market.rent_reserve_lamports, EscrowError::MathOverflow);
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
    // ── ONLY THE UPGRADE AUTHORITY MAY CLAIM THIS CONFIG ──
    // Without this, the config PDA is claimable by whoever calls first after a
    // fresh deploy: they name themselves `authority` and `platform_wallet`, which is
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
        constraint = program_data.upgrade_authority_address == Some(payer.key()) @ EscrowError::Unauthorized,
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
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump)]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub platform_token: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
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

#[derive(Accounts)]
pub struct VoidExpired<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct CloseMarketUsdc<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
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
    /// CHECK: the market's USDC vault PDA, bound by its seeds. May not exist
    /// (a USDC market that never took a bet); the handler deserializes it as a
    /// TokenAccount when it does and checks mint + authority.
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump)]
    pub vault_token: UncheckedAccount<'info>,
    /// The platform wallet's USDC account — receives the swept balance.
    #[account(
        mut,
        constraint = platform_token.owner == config.platform_wallet @ EscrowError::WrongFeeRecipient,
        constraint = platform_token.mint == config.usdc_mint @ EscrowError::InvalidMint,
    )]
    pub platform_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[cfg(test)]
mod void_tests {
    use super::*;

    const R: i64 = 1_800_000_000;

    #[test]
    fn pyth_grace_boundary() {
        assert!(!void_expired_allowed(Resolution::PricePyth, R, R).unwrap());
        assert!(!void_expired_allowed(Resolution::PricePyth, R, R + PYTH_VOID_GRACE_SECS - 1).unwrap());
        assert!(void_expired_allowed(Resolution::PricePyth, R, R + PYTH_VOID_GRACE_SECS).unwrap());
    }

    #[test]
    fn host_and_community_deadline_boundary() {
        for res in [Resolution::Host, Resolution::Community] {
            assert!(!void_expired_allowed(res, R, R + PYTH_VOID_GRACE_SECS).unwrap());
            assert!(!void_expired_allowed(res, R, R + RESOLVE_DEADLINE_SECS - 1).unwrap());
            assert!(void_expired_allowed(res, R, R + RESOLVE_DEADLINE_SECS).unwrap());
        }
    }

    #[test]
    fn deadline_overflow_is_error_not_true() {
        assert!(void_expired_allowed(Resolution::Host, i64::MAX, i64::MAX).is_err());
    }

    #[test]
    fn defaults_are_the_flagged_values() {
        assert_eq!(PYTH_VOID_GRACE_SECS, 24 * 3600);
        assert_eq!(RESOLVE_DEADLINE_SECS, 7 * 24 * 3600);
        // A void can never pre-empt the betting window or the pin window.
        assert!(PYTH_VOID_GRACE_SECS > MAX_PRICE_AGE_SECS as i64);
        assert!(RESOLVE_BUFFER_SECS > 0);
    }

    /// The new errors are APPENDED: every deployed ordinal is unchanged.
    #[test]
    fn error_ordinals_are_append_only() {
        assert_eq!(EscrowError::Paused as u32, 0);
        assert_eq!(EscrowError::UsdcVaultWouldStrand as u32, 24);
        assert_eq!(EscrowError::NotPythPriceUpdate as u32, 25);
        assert_eq!(EscrowError::PartialVerification as u32, 26);
        assert_eq!(EscrowError::PriceNotPinned as u32, 27);
        assert_eq!(EscrowError::VoidTooEarly as u32, 28);
        assert_eq!(EscrowError::NotUsdcMarket as u32, 29);
    }
}

// The thesis order book (docs/platform-audit-2026-12-08/THESIS-BOOK-SPEC.md),
// not yet called by any instruction. Declared last so that no line above it
// moves: Anchor's error origins carry source line numbers.
pub mod book;

// The shared vectors file, regenerated from `book` and byte-compared (tests only).
#[cfg(test)]
mod book_vectors;

// The thesis markets' accounts and handlers, over `book`.
pub mod thesis;
pub use thesis::*;
