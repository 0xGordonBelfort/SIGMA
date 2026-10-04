//! Sigma DEX — own constant-product AMM (SOL/token pools). Graduation target for
//! the launchpad. See SIGMA_DEX_SPEC.md.
//!
//! ── FIRST DRAFT — untested, for devnet. Audit + legal before mainnet. ──
//! The Pool PDA ["pool", token_mint] holds the SOL reserves as lamports
//! (program-owned; `sol_reserves` tracks the debitable amount above rent) AND is
//! the authority of both the pool token account and the LP mint.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
// ⚠️ `token_interface`, NOT `token` — see the note in sigma-launchpad's lib.rs.
// `anchor_spl::token::*` hardcodes `&spl_token::ID` into the instruction it builds
// and ignores `ctx.program`, so swapping only the ACCOUNT types would leave every
// CPI dispatching to legacy SPL Token with Token-2022 accounts.
use anchor_spl::token_interface::{
    self as token_interface, Burn, Mint, MintTo, TokenAccount, TokenInterface,
    TransferChecked,
};
use anchor_spl::token_interface::spl_token_2022::extension::{
    transfer_hook::TransferHook, BaseStateWithExtensions, ExtensionType, StateWithExtensions,
};

/// ── WHICH TOKEN-2022 MINTS MAY BACK A POOL ──────────────────────────────────
/// Founder decision, 2026-09-21: reject TRANSFER FEE and TRANSFER HOOK; allow
/// permanent-delegate, pausable and scaled-ui-amount.
///
/// The line is drawn at ACCOUNTING, not at trust. A transfer fee means the vault
/// receives less than the amount this program credits to `token_reserves`, so
/// every inbound transfer overstates the pool and it eventually cannot pay out
/// what it claims to hold — a silent drain that no amount of disclosure fixes. A
/// transfer hook can be installed or repointed AFTER a pool is live, at which
/// point every swap begins reverting against a pool nobody can drain or close.
/// Both corrupt the program's own arithmetic.
///
/// Permanent-delegate and pausable are different in kind: they are ISSUER TRUST
/// risks, they leave the arithmetic exact, and `src/lib/launchpad/quoteAssets.ts`
/// already discloses them per asset. Rejecting them here would also make the
/// tokenized-equity class ungraduatable (STRCx carries both), which is a product
/// decision this check has no business making.
///
/// ⚠️ THIS CHECK IS NEW BECAUSE THE TYPE SWAP DELETED ITS PREDECESSOR.
/// `seed_pool`'s two `require!`s (mint_authority.is_none, freeze_authority.is_none)
/// were SUFFICIENT only because legacy SPL has exactly two mint-level authorities
/// — the old comment there said Token-2022 mints "cannot reach this point at all"
/// because `Account<Mint>` would fail to deserialize them. `InterfaceAccount<Mint>`
/// accepts both programs, so that sentence stopped being true the moment the types
/// changed. None of TransferFee, TransferHook, PermanentDelegate or Pausable is an
/// "authority", so all four sail past both existing checks.
///
/// ── SIGMA'S OWN HOOK IS ADMITTED (2026-09-30, MARKETING_ALLOCATION_SPEC.md §2.4) ──
/// The founder's Bagwork decision applies here word for word: "The
/// reject_hazardous_mint_extensions guard exists to keep unknown extensions out
/// of the pool — Sigma's own hook is a known, audited extension, not a hazard."
/// A marketing-allocation launch mint carries exactly one extension: a transfer
/// hook whose program is sigma-paperhands with its authority BURNED, so it
/// cannot be repointed after the pool is live — which was the hazard the
/// docblock names. The accounting hazard is met on the DEX side: every transfer
/// of the pool's token passes the hook's accounts (`transfer_pool_token`), and
/// the hook only ever refuses, never skims, so the vault receives exactly what
/// the reserve is credited. A transfer fee stays refused (this mint never
/// carries one); any other hook, or a mutable hook authority, is refused
/// exactly as before.
///
/// ── AND SIGMA GOLD (2026-10-03, TOKEN_CONTRACTS_SPEC.md §3) ──
/// The same decision, the same shape: a Gold launch mint carries exactly one
/// extension, the sigma-gold hook with its authority burned. That hook
/// refuses nothing and skims nothing — it checkpoints holder rows so the
/// creator leg can reflect pro-rata — so the pool's accounting is as exact as
/// on a paper-hands mint. Two hooks are admitted now; everything else is
/// refused exactly as before.
fn reject_hazardous_mint_extensions(mint: &AccountInfo) -> Result<()> {
    // A legacy SPL mint has no extension data by construction — nothing to read.
    if *mint.owner == anchor_spl::token::ID {
        return Ok(());
    }
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(&data)?;
    for ext in state.get_extension_types()? {
        match ext {
            ExtensionType::TransferFeeConfig => return Err(DexError::MintHasTransferFee.into()),
            ExtensionType::TransferHook => {
                let h = state.get_extension::<TransferHook>()?;
                let program = Option::<Pubkey>::from(h.program_id);
                let sigmas_own = (program == Some(PAPERHANDS_PROGRAM_ID) || program == Some(GOLD_PROGRAM_ID))
                    && Option::<Pubkey>::from(h.authority).is_none();
                if !sigmas_own {
                    return Err(DexError::MintHasTransferHook.into());
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/* ── Gold (docs/TOKEN_CONTRACTS_SPEC.md §3) — APPENDED ────────────────────── */

/// `[hour:00:00, hour+1:00:00)` UTC by wall clock — the DEX's copy of
/// sigma-gold's `math::is_gold_hour` (no crate dependency, see constants.rs),
/// pinned equal on the same vectors by the unit tests below and by
/// scripts/verify-gold.ts.
fn is_gold_hour(now: i64, hour_utc: u8) -> bool {
    if hour_utc > 23 {
        return false;
    }
    (now.rem_euclid(SECONDS_PER_DAY) / SECONDS_PER_HOUR) as u8 == hour_utc
}

/// Whether `mint` is hooked by the Gold program with its authority burned.
/// An IMMUTABLE fact of the mint, so unlike an account the caller passes it
/// cannot be omitted — which is what makes "is this pool Gold" a question the
/// trader cannot answer for us.
fn mint_hooked_by_gold(mint: &AccountInfo) -> Result<bool> {
    if *mint.owner != anchor_spl::token_2022::ID {
        return Ok(false);
    }
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(&data)?;
    Ok(match state.get_extension::<TransferHook>() {
        Ok(h) => {
            Option::<Pubkey>::from(h.program_id) == Some(GOLD_PROGRAM_ID)
                && Option::<Pubkey>::from(h.authority).is_none()
        }
        Err(_) => false,
    })
}

/// `(hour_utc, bump, vault_bump)` out of a sigma-gold `GoldConfig` for `mint`,
/// read by offset (constants.rs), or None when `ai` is not that account.
fn read_gold_config(ai: &AccountInfo, mint: &Pubkey) -> Result<Option<(u8, u8, u8)>> {
    if ai.owner != &GOLD_PROGRAM_ID || ai.data_is_empty() {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    if data.len() < GOLD_CONFIG_LEN
        || data[..8] != GOLD_CONFIG_DISCRIMINATOR
        || data[GOLD_CONFIG_MINT_OFFSET..GOLD_CONFIG_MINT_OFFSET + 32] != mint.to_bytes()
    {
        return Ok(None);
    }
    Ok(Some((
        data[GOLD_CONFIG_HOUR_OFFSET],
        data[GOLD_CONFIG_BUMP_OFFSET],
        data[GOLD_CONFIG_VAULT_BUMP_OFFSET],
    )))
}

/// Where a Gold pool's creator leg goes, and the hour it is waived in.
struct GoldRoute<'a, 'info> {
    vault: &'a AccountInfo<'info>,
    hour_utc: u8,
}

/// Find the Gold config and vault for `mint` in the swap's REMAINING accounts
/// — the same list the hook's accounts ride in, where the gold hook's
/// validation list puts them first — or None for a pool that is not Gold.
/// Mirrors the launchpad's `find_gold_route`, including why: no named slot is
/// appended to `Swap` (every deployed swap caller keeps working), a Gold mint
/// whose accounts are absent is refused `GoldAccountsMissing` rather than
/// paid to the creator, and a forged config fails owner, discriminator, mint
/// and the seeds re-derived from its own stored bump.
fn find_gold_route<'a, 'info>(
    mint: &AccountInfo<'info>,
    remaining: &'a [AccountInfo<'info>],
) -> Result<Option<GoldRoute<'a, 'info>>> {
    if !mint_hooked_by_gold(mint)? {
        return Ok(None);
    }
    let mut found: Option<(u8, u8)> = None;
    for ai in remaining {
        if let Some((hour_utc, bump, vault_bump)) = read_gold_config(ai, mint.key)? {
            let expected = Pubkey::create_program_address(
                &[GOLD_CONFIG_SEED, mint.key.as_ref(), &[bump]],
                &GOLD_PROGRAM_ID,
            )
            .map_err(|_| DexError::GoldAccountsMissing)?;
            require_keys_eq!(*ai.key, expected, DexError::GoldAccountsMissing);
            found = Some((hour_utc, vault_bump));
            break;
        }
    }
    let (hour_utc, vault_bump) = found.ok_or(DexError::GoldAccountsMissing)?;
    let vault_key = Pubkey::create_program_address(
        &[GOLD_VAULT_SEED, mint.key.as_ref(), &[vault_bump]],
        &GOLD_PROGRAM_ID,
    )
    .map_err(|_| DexError::GoldAccountsMissing)?;
    let vault = remaining
        .iter()
        .find(|ai| *ai.key == vault_key)
        .ok_or(DexError::GoldAccountsMissing)?;
    require!(
        vault.owner == &system_program::ID && vault.data_is_empty(),
        DexError::GoldAccountsMissing
    );
    Ok(Some(GoldRoute { vault, hour_utc }))
}

/// Move the pool's token. A marketing-allocation mint carries Sigma's
/// paper-hands transfer hook, and Token-2022 needs the hook's accounts appended
/// to the transfer: they are resolved from `extra` — the instruction's REMAINING
/// accounts, which a hooked-mint caller passes (the client resolves them off the
/// mint's validation account) and every other caller leaves empty. A legacy or
/// hook-less mint ignores `extra` entirely, so no existing caller and no
/// existing pool changes. Named accounts stay where they are: nothing is
/// inserted, nothing is appended, no ordinal moves. The name is the Bagwork
/// branch's, so the eventual merge is one helper, not two.
#[allow(clippy::too_many_arguments)]
fn transfer_pool_token<'info>(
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

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::DexError;
use events::*;
use state::*;

declare_id!("dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma"); // devnet deploy keypair

#[program]
pub mod sigma_dex {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        authority: Pubkey,
        treasury: Pubkey,
        default_fee_bps: u16,
    ) -> Result<()> {
        require!(default_fee_bps <= MAX_FEE_BPS, DexError::FeeTooHigh);
        // House fees are sent here; a zero treasury would burn them to the
        // System Program. Require a real account up front.
        require!(treasury != Pubkey::default(), DexError::TreasuryNotSet);
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.treasury = treasury;
        c.default_fee_bps = default_fee_bps;
        c.paused = false;
        c.pool_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        default_fee_bps: Option<u16>,
        paused: Option<bool>,
        treasury: Option<Pubkey>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(v) = default_fee_bps {
            c.default_fee_bps = v;
        }
        if let Some(v) = paused {
            c.paused = v;
        }
        if let Some(v) = treasury {
            require!(v != Pubkey::default(), DexError::TreasuryNotSet);
            c.treasury = v;
        }
        require!(c.default_fee_bps <= MAX_FEE_BPS, DexError::FeeTooHigh);
        Ok(())
    }

    /// Create a SOL/token pool (empty). Permissionless; one per mint.
    pub fn init_pool(ctx: Context<InitPool>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let p = &mut ctx.accounts.pool;
        p.token_mint = ctx.accounts.token_mint.key();
        p.lp_mint = ctx.accounts.lp_mint.key();
        p.sol_reserves = 0;
        p.token_reserves = 0;
        p.lp_supply = 0;
        p.fee_bps = cfg.default_fee_bps;
        p.graduated = false;
        // Permissionless pools have no launchpad creator — creator share folds
        // to the House. The launchpad records the real creator at seed_pool.
        p.creator = Pubkey::default();
        p.large_cap = false; // STANDARD tier until the keeper flips it
        p.auth_bump = ctx.bumps.pool; // pool IS the authority
        p.bump = ctx.bumps.pool;

        let cfg_mut = &mut ctx.accounts.config;
        cfg_mut.pool_count = cfg_mut.pool_count.checked_add(1).ok_or(DexError::MathOverflow)?;

        emit!(PoolCreated {
            token_mint: ctx.accounts.token_mint.key(),
            pool: ctx.accounts.pool.key(),
            lp_mint: ctx.accounts.lp_mint.key(),
        });
        Ok(())
    }

    /// Add liquidity. First deposit sets the price (sol_in : token_in). Later
    /// deposits must match the pool ratio (token_in derived from sol_in).
    pub fn add_liquidity<'info>(
        ctx: Context<'_, '_, '_, 'info, ModifyLiquidity<'info>>,
        sol_in: u64,
        max_token_in: u64,
        min_lp_out: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DexError::Paused);
        // Liquidity can only be added AFTER graduation. This keeps seed_pool's
        // locked-liquidity invariant intact and closes the front-run vector where
        // an attacker add_liquidity's a freshly-init'd pool before migrate seeds
        // it (which would brick graduation via the empty-pool guard above).
        require!(ctx.accounts.pool.graduated, DexError::NotGraduated);
        require!(sol_in > 0 && max_token_in > 0, DexError::ZeroAmount);
        let (sol_res, token_res, lp_supply) = {
            let p = &ctx.accounts.pool;
            (p.sol_reserves, p.token_reserves, p.lp_supply)
        };

        // Determine the token side.
        let token_in = if lp_supply == 0 {
            max_token_in // first deposit: use exactly what's provided
        } else {
            let needed = math::token_for_sol(sol_in, sol_res, token_res)?;
            require!(needed <= max_token_in, DexError::ExcessTokenInput);
            needed
        };
        require!(token_in > 0, DexError::ZeroAmount);

        let lp_out = math::lp_to_mint(sol_in, token_in, sol_res, token_res, lp_supply, MIN_LIQUIDITY_LOCK)?;
        require!(lp_out > 0 && lp_out >= min_lp_out, DexError::SlippageExceeded);

        // SOL in: provider → pool PDA.
        // Quote pools deposit tokens; SOL pools move lamports. `pool_quote` is
        // required and seeds-bound, so this cannot be forced onto the lamport
        // path by omitting an account.
        if !ctx.accounts.pool_quote.data_is_empty() {
            let qm = ctx.accounts.quote_mint.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let uq = ctx.accounts.user_quote.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let pv = ctx.accounts.pool_quote_vault.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let qp = ctx.accounts.quote_token_program.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            token_interface::transfer_checked(
                CpiContext::new(
                    qp.to_account_info(),
                    TransferChecked {
                        from: uq.to_account_info(),
                        mint: qm.to_account_info(),
                        to: pv.to_account_info(),
                        authority: ctx.accounts.user.to_account_info(),
                    },
                ),
                sol_in,
                qm.decimals,
            )?;
        } else {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.user.to_account_info(),
                        to: ctx.accounts.pool.to_account_info(),
                    },
                ),
                sol_in,
            )?;
        }
        // Token in: provider → pool token vault.
        transfer_pool_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.token_mint.to_account_info(),
            ctx.accounts.pool_token.to_account_info(),
            ctx.accounts.user.to_account_info(),
            ctx.remaining_accounts,
            token_in,
            ctx.accounts.token_mint.decimals,
            &[],
        )?;
        // LP out: mint to provider (signed by pool).
        let mint_key = ctx.accounts.token_mint.key();
        let pool_seeds: &[&[u8]] = &[POOL_SEED, mint_key.as_ref(), &[ctx.accounts.pool.bump]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    to: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.pool.to_account_info(),
                },
                &[pool_seeds],
            ),
            lp_out,
        )?;

        let p = &mut ctx.accounts.pool;
        p.sol_reserves = p.sol_reserves.checked_add(sol_in).ok_or(DexError::MathOverflow)?;
        p.token_reserves = p.token_reserves.checked_add(token_in).ok_or(DexError::MathOverflow)?;
        // On first deposit, also account the permanently-locked minimum.
        // (checked_add for consistency with the rest of the module — not
        // reachable today since lp_out + lock reconstructs to <= u64::MAX, but
        // removes the lone unchecked `+`.)
        let minted = if lp_supply == 0 {
            lp_out.checked_add(MIN_LIQUIDITY_LOCK).ok_or(DexError::MathOverflow)?
        } else {
            lp_out
        };
        p.lp_supply = p.lp_supply.checked_add(minted).ok_or(DexError::MathOverflow)?;
        emit!(LiquidityChanged {
            pool: p.key(),
            provider: ctx.accounts.user.key(),
            is_add: true,
            sol_amount: sol_in,
            token_amount: token_in,
            lp_amount: lp_out,
            lp_supply: p.lp_supply,
        });
        Ok(())
    }

    /// Remove liquidity — burn LP, withdraw pro-rata SOL + token.
    pub fn remove_liquidity<'info>(
        ctx: Context<'_, '_, '_, 'info, ModifyLiquidity<'info>>,
        lp_in: u64,
        min_sol_out: u64,
        min_token_out: u64,
    ) -> Result<()> {
        require!(lp_in > 0, DexError::ZeroAmount);
        let (sol_res, token_res, lp_supply) = {
            let p = &ctx.accounts.pool;
            (p.sol_reserves, p.token_reserves, p.lp_supply)
        };
        require!(lp_supply > 0, DexError::EmptyPool);
        let sol_out = math::share_of(lp_in, sol_res, lp_supply)?;
        let token_out = math::share_of(lp_in, token_res, lp_supply)?;
        require!(sol_out >= min_sol_out && token_out >= min_token_out, DexError::SlippageExceeded);

        // Burn LP from the provider.
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    from: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            lp_in,
        )?;
        // Token out: pool vault → provider (signed by pool).
        let mint_key = ctx.accounts.token_mint.key();
        let pool_seeds: &[&[u8]] = &[POOL_SEED, mint_key.as_ref(), &[ctx.accounts.pool.bump]];
        transfer_pool_token(
            &ctx.accounts.token_program.to_account_info(),
            ctx.accounts.pool_token.to_account_info(),
            ctx.accounts.token_mint.to_account_info(),
            ctx.accounts.user_token.to_account_info(),
            ctx.accounts.pool.to_account_info(),
            ctx.remaining_accounts,
            token_out,
            ctx.accounts.token_mint.decimals,
            &[pool_seeds],
        )?;
        // ── QUOTE / SOL OUT: the mirror of add_liquidity's deposit branch ──
        // ⚠️ WITHOUT THIS BRANCH A QUOTE POOL IS A ONE-WAY DOOR.
        // `add_liquidity` already branches on `pool_quote`; this instruction did
        // not mention it, and paid the quote side with `debit_pool`. On a quote
        // pool `sol_out` counts QUOTE base units (~85e9 at graduation) while the
        // Pool PDA holds nothing but rent, so `checked_sub` underflowed and the
        // ENTIRE redemption reverted with MathOverflow. There is no other exit
        // in the program, so every LP position on every quote pool was
        // permanent — including the one Big Red's LEG B mints to the creator,
        // which means the feature handed them a position it could not return.
        //
        // Same direction as the token leg above: pool vault → provider, signed
        // by the Pool PDA, which already authorises `pool_token`.
        if !ctx.accounts.pool_quote.data_is_empty() {
            let qm = ctx.accounts.quote_mint.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let uq = ctx.accounts.user_quote.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let pv = ctx.accounts.pool_quote_vault.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let qp = ctx.accounts.quote_token_program.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    qp.to_account_info(),
                    TransferChecked {
                        from: pv.to_account_info(),
                        mint: qm.to_account_info(),
                        to: uq.to_account_info(),
                        authority: ctx.accounts.pool.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                sol_out,
                qm.decimals,
            )?;
        } else {
            // SOL out: pool PDA → provider (direct lamport debit).
            debit_pool(&ctx.accounts.pool, &ctx.accounts.user.to_account_info(), sol_out)?;
        }

        let p = &mut ctx.accounts.pool;
        p.sol_reserves = p.sol_reserves.checked_sub(sol_out).ok_or(DexError::MathOverflow)?;
        p.token_reserves = p.token_reserves.checked_sub(token_out).ok_or(DexError::MathOverflow)?;
        p.lp_supply = p.lp_supply.checked_sub(lp_in).ok_or(DexError::MathOverflow)?;
        emit!(LiquidityChanged {
            pool: p.key(),
            provider: ctx.accounts.user.key(),
            is_add: false,
            sol_amount: sol_out,
            token_amount: token_out,
            lp_amount: lp_in,
            lp_supply: p.lp_supply,
        });
        Ok(())
    }

    /// Constant-product swap WITH on-chain fee distribution.
    ///
    /// `sol_to_token`: true = pay SOL, get token (BUY); false = pay token, get
    /// SOL (SELL). The fee is ALWAYS denominated in SOL and charged as an
    /// explicit skim of `total_bps` on the SOL leg — the curve itself runs
    /// fee-free (`math::swap_out(.., 0)`). This keeps BUY and SELL symmetric (no
    /// fee-base arbitrage) and lets LPs keep EXACTLY `lp_bps` either way: the
    /// retained `lp_fee` stays in `sol_reserves`, so the invariant
    /// `k = sol_reserves * token_reserves` strictly grows by it each trade.
    ///
    /// The total splits into creator / referral / house(Sigma) / lp per the
    /// pool's tier (`large_cap` → `fee_split`). creator/referral/house are
    /// transferred OUT in SOL; lp stays in the pool. Folds: an un-seeded pool
    /// (`creator == default`) routes the creator share to the House; an absent
    /// or self-referral team wallet routes the referral share back to the
    /// CREATOR, whose leg it was carved from — so an unreferred trade pays the
    /// creator their FULL leg and House exactly its own constant. `lp` absorbs
    /// the rounding remainder so reserve deltas exactly equal the lamports
    /// moved.
    pub fn swap<'info>(
        ctx: Context<'_, '_, '_, 'info, Swap<'info>>,
        amount_in: u64,
        min_out: u64,
        sol_to_token: bool,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DexError::Paused);
        require!(amount_in > 0, DexError::ZeroAmount);
        // Treasury was guarded at init; re-check (defense in depth).
        require!(
            ctx.accounts.config.treasury != Pubkey::default(),
            DexError::TreasuryNotSet
        );

        let (sol_res, token_res, large_cap, graduated, creator_key) = {
            let p = &ctx.accounts.pool;
            (p.sol_reserves, p.token_reserves, p.large_cap, p.graduated, p.creator)
        };
        require!(sol_res > 0 && token_res > 0, DexError::EmptyPool);

        // TIER 1 vs TIER 2 is decided by `graduated` — true only when the
        // launchpad `migrate` CPI seeded this pool. An externally created pool
        // pays Tier 2 and never reaches the large-cap arm.
        let split = fee_split(large_cap, graduated);
        // Creator share only for launchpad-seeded pools; the account, when
        // required, must be exactly the recorded creator.
        let has_creator = creator_key != Pubkey::default();
        if has_creator {
            let c = ctx
                .accounts
                .creator
                .as_ref()
                .ok_or(DexError::BadCreatorAccount)?;
            require!(c.key() == creator_key, DexError::BadCreatorAccount);
        }
        // Team wallet is app-supplied (not trustless, accepted) and OPTIONAL.
        // THREE OUTCOMES, not two — this used to collapse into a single
        // `has_referrer` bool that sent every unpayable case to House. Under
        // creator-pays the slice is carved out of the CREATOR's leg, so where
        // it lands when it cannot be paid is a real economic choice:
        //   • missing account                 → None         → the CREATOR
        //   • not System-Program-owned        → None         → the CREATOR
        //   • self-referral (r.key == user)   → SelfReferral → the CREATOR
        // ⚠️ THE FIRST TWO SAID "House" AND THAT WAS WRONG — see compute_fees.
        // With no team wallet set the creator keeps their full 50 bps leg and
        // Sigma takes exactly its 60; House is a fold destination only on a
        // Tier 2 pool, which has no creator to fold to.
        // The System-owned requirement prevents aliasing the referrer to the
        // pool PDA (program-owned) or the pool token vault (token-program-
        // owned), which would otherwise desync sol_reserves / strand lamports.
        // Folding (rather than erroring) means a swap never reverts on a bad
        // referrer; legitimate referrer wallets (Privy embedded or external)
        // are always System-owned.
        //
        // ACCEPTED BOUNDARY, AND ITS SHAPE CHANGED WITH THE MODEL. A trader can
        // still pass a second wallet THEY control to capture the STANDARD-tier
        // 0.10% slice; the chain cannot distinguish it from a creator's real
        // team wallet. What that costs differs by case now:
        //   • forged (second wallet) — takes the 10 bps that would otherwise
        //     have folded to the CREATOR. The creator bears it, not Sigma —
        //     which is a consequence of the fold fix, and is the correct
        //     direction: the slice has always been the creator's to delegate.
        //     Making it non-forgeable needs the server-signed attestation
        //     deferred below; the launchpad's badge gate on setting a team
        //     wallet does not reach a trader-supplied account on `swap`.
        //   • honest (own address)   — folds to the creator, so the trader
        //     gains nothing at all. There is no longer any reason to pass your
        //     own address, which is precisely why it is safe to route it there.
        //     That holds on a Gold pool inside the creator's hour too: the
        //     hour waives the creator's OWN leg only (gold_hour_waiver), so
        //     the folded 10 bps still reaches the holders' vault.
        // LARGE-tier referral is 0 bps, so neither case applies above $15M.
        // Making the forged case non-forgeable would require a server-signed
        // attestation; deferred as a product decision.
        let referrer_kind = match ctx.accounts.referrer.as_ref() {
            None => Referrer::None,
            Some(r) if r.key() == ctx.accounts.user.key() => Referrer::SelfReferral,
            Some(r) if *r.to_account_info().owner != system_program::ID => Referrer::None,
            Some(_) => Referrer::Payable,
        };

        // For folding a fee to House when its recipient would be left sub-rent by
        // the credit (see fold_sub_rent_fees). Captured up front as plain u64s so
        // there's no lingering borrow during the transfers below.
        // ── Is this a quote-denominated pool? ─────────────────────────────
        // `pool_quote` is required and seeds-bound, so this cannot be forced
        // onto the lamport path by omitting an account.
        //
        // ⚠️ READ BEFORE THE LAMPORT BALANCES, AND THAT ORDER IS THE FIX.
        // This used to be computed AFTER them, which is how the rent test below
        // came to be applied to quote fees.
        let is_quote = !ctx.accounts.pool_quote.data_is_empty();
        let rent_min = Rent::get()?.minimum_balance(0);

        // ⚠️ A LAMPORT RENT TEST MUST NOT DECIDE A QUOTE FEE.
        // `fold_sub_rent_fees` diverts a fee to House when
        // `recipient_lamports + fee < rent_min`. That is correct for a LAMPORT
        // payout — crediting a system account below rent-exemption fails, so the
        // leg is folded rather than reverting the whole swap.
        //
        // On a QUOTE pool every fee leg is an SPL transfer into a token account
        // that already exists (`creator_quote` / `referrer_quote`, both checked
        // owner-correct above). The recipient's SOL balance has nothing to do
        // with whether it can be paid. Left as `Some(..)`, a creator whose wallet
        // happened to hold less than ~0.0009 SOL had their PAIR-ASSET fee taken
        // and given to House on EVERY trade, permanently, with nothing reverting
        // and nothing logged.
        //
        // `None` makes fold_sub_rent_fees a no-op for that leg — its guards are
        // `if let Some(bal)` — which is the honest encoding of "this question
        // does not apply to this asset", rather than a second branch that would
        // have to be kept in step.
        // ── Is this a Gold pool? (spec §3) ───────────────────────────────
        // Decided by the MINT's hook, found in the remaining accounts, read
        // before any leg moves. A Gold pool's creator leg goes to the Gold
        // vault (rent-exempt by construction, so the rent fold below does not
        // apply to it) or, inside the creator's hour, stays with the trader.
        // Gold is SOL-only in this release.
        let gold = find_gold_route(&ctx.accounts.token_mint.to_account_info(), ctx.remaining_accounts)?;
        require!(!(gold.is_some() && is_quote), DexError::GoldQuotePoolUnsupported);
        let (creator_lamports, referrer_lamports) = if is_quote {
            (None, None)
        } else {
            (
                if gold.is_some() { None } else { ctx.accounts.creator.as_ref().map(|c| c.lamports()) },
                ctx.accounts.referrer.as_ref().map(|r| r.lamports()),
            )
        };
        let now = Clock::get()?.unix_timestamp;
        let pool_bump = ctx.accounts.pool.bump;
        let tmint_key = ctx.accounts.token_mint.key();
        let pool_seeds: &[&[u8]] = &[POOL_SEED, tmint_key.as_ref(), &[pool_bump]];
        let qleg = if is_quote {
            let qm = ctx.accounts.quote_mint.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            let uq = ctx.accounts.user_quote.as_deref().ok_or(DexError::QuoteVaultMissing)?;
            let pv = ctx.accounts.pool_quote_vault.as_deref().ok_or(DexError::QuoteVaultMissing)?;
            let qp = ctx.accounts.quote_token_program.as_ref().ok_or(DexError::QuoteVaultMissing)?;
            // The fee recipients are WALLETS. Their quote accounts are passed by
            // the caller, so each authority is checked here — `treasury_quote`
            // by an Anchor constraint, these two by hand because the wallets
            // themselves are Optional and a constraint cannot reference them.
            if let (Some(cq), Some(c)) = (&ctx.accounts.creator_quote, &ctx.accounts.creator) {
                require!(cq.owner == c.key(), DexError::BadCreatorAccount);
            }
            if let (Some(rq), Some(r)) = (&ctx.accounts.referrer_quote, &ctx.accounts.referrer) {
                require!(rq.owner == r.key(), DexError::BadReferrerAccount);
            }
            Some(QuoteLeg {
                program: qp.to_account_info(),
                mint: qm.to_account_info(),
                user_quote: uq.to_account_info(),
                pool_vault: pv.to_account_info(),
                decimals: qm.decimals,
                _marker: core::marker::PhantomData,
            })
        } else {
            None
        };
        let q = qleg.as_ref();

        let (amount_out, fees, amount_in_charged) = if sol_to_token {
            // ── BUY: fee skimmed from the input SOL ──
            let mut fees = compute_fees(amount_in, &split, has_creator, referrer_kind)?;
            fold_sub_rent_fees(&mut fees, creator_lamports, referrer_lamports, rent_min)?;
            let principal = amount_in.checked_sub(fees.total).ok_or(DexError::MathOverflow)?;
            let out = math::swap_out(sol_res, token_res, principal, 0)?;
            // Reject a zero-output swap outright (dust, or a direct caller passing
            // min_out=0): paying fees for 0 tokens out is never intended. min_out
            // is caller-supplied slippage (0 = explicitly unprotected); tx
            // staleness is already bounded by blockhash expiry, so the program
            // needs no separate deadline.
            require!(out > 0, DexError::ZeroOutput);
            require!(out >= min_out && out < token_res, DexError::SlippageExceeded);

            // SOL the pool keeps = principal + lp = amount_in - (creator+ref+house).
            let to_pool = amount_in
                .checked_sub(fees.creator).ok_or(DexError::MathOverflow)?
                .checked_sub(fees.referral).ok_or(DexError::MathOverflow)?
                .checked_sub(fees.house).ok_or(DexError::MathOverflow)?;

            // Gold, in the hour: the creator's OWN leg never leaves the buyer.
            // Whatever `fees.creator` holds beyond that is a self-referral's
            // folded 10 bps, which is the REFERRAL leg and goes where it goes
            // outside the hour: the vault (gold_hour_waiver). Decided here,
            // before any lamport moves, as the sell branch does — the
            // SwapEvent below reports what the buyer was CHARGED and needs it.
            let gold_waived = match gold.as_ref() {
                Some(g) if fees.creator > 0 && is_gold_hour(now, g.hour_utc) => {
                    gold_hour_waiver(&fees, amount_in, &split)?
                }
                _ => 0,
            };

            let sys = ctx.accounts.system_program.to_account_info();
            let user_ai = ctx.accounts.user.to_account_info();
            // user → pool (principal + lp_fee), and user → each SOL fee recipient.
            // Every leg branches — pool, house, creator AND referral.
            pay_from_user(q, &sys, &user_ai, &ctx.accounts.pool.to_account_info(),
                ctx.accounts.pool_quote_vault.as_deref(), to_pool)?;
            pay_from_user(q, &sys, &user_ai, &ctx.accounts.treasury.to_account_info(),
                ctx.accounts.treasury_quote.as_deref(), fees.house)?;
            if fees.creator > 0 {
                if let Some(g) = gold.as_ref() {
                    // Gold: to the holders' vault, less what the hour waived.
                    // `to_pool` already excludes the whole leg either way, so
                    // the reserves see the same lamports.
                    let to_vault = fees.creator.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?;
                    pay_from_user(q, &sys, &user_ai, g.vault, None, to_vault)?;
                    fees.creator = to_vault;
                } else {
                    let c = ctx.accounts.creator.as_ref().unwrap().to_account_info();
                    pay_from_user(q, &sys, &user_ai, &c,
                        ctx.accounts.creator_quote.as_deref(), fees.creator)?;
                }
            }
            if fees.referral > 0 {
                let r = ctx.accounts.referrer.as_ref().unwrap().to_account_info();
                pay_from_user(q, &sys, &user_ai, &r,
                    ctx.accounts.referrer_quote.as_deref(), fees.referral)?;
            }
            // pool → user (tokens), signed by the pool PDA.
            transfer_pool_token(
                &ctx.accounts.token_program.to_account_info(),
                ctx.accounts.pool_token.to_account_info(),
                ctx.accounts.token_mint.to_account_info(),
                ctx.accounts.user_token.to_account_info(),
                ctx.accounts.pool.to_account_info(),
                ctx.remaining_accounts,
                out,
                ctx.accounts.token_mint.decimals,
                &[pool_seeds],
            )?;

            let p = &mut ctx.accounts.pool;
            p.sol_reserves = p.sol_reserves.checked_add(to_pool).ok_or(DexError::MathOverflow)?;
            p.token_reserves = p.token_reserves.checked_sub(out).ok_or(DexError::MathOverflow)?;
            // The buyer moved amount_in less the waived leg — nothing else.
            (out, fees, amount_in.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?)
        } else {
            // ── SELL: fee skimmed from the output SOL ──
            let out_gross = math::swap_out(token_res, sol_res, amount_in, 0)?;
            require!(out_gross > 0, DexError::ZeroOutput); // reject 0-output (dust / min_out=0)
            require!(out_gross < sol_res, DexError::SlippageExceeded);
            let mut fees = compute_fees(out_gross, &split, has_creator, referrer_kind)?;
            fold_sub_rent_fees(&mut fees, creator_lamports, referrer_lamports, rent_min)?;
            let trader_net = out_gross.checked_sub(fees.total).ok_or(DexError::MathOverflow)?;
            require!(trader_net >= min_out, DexError::SlippageExceeded);

            // token in: user → pool vault. On a hooked mint the paper-hands
            // check runs inside this transfer, before any lamport leaves the pool.
            transfer_pool_token(
                &ctx.accounts.token_program.to_account_info(),
                ctx.accounts.user_token.to_account_info(),
                ctx.accounts.token_mint.to_account_info(),
                ctx.accounts.pool_token.to_account_info(),
                ctx.accounts.user.to_account_info(),
                ctx.remaining_accounts,
                amount_in,
                ctx.accounts.token_mint.decimals,
                &[],
            )?;
            // Gold, in the hour: the creator's OWN leg is paid OUT with the
            // proceeds — the seller receives trader_net + that leg, and nobody
            // else receives it. Decided before the trader's payout so it is one
            // debit, not two. A self-referral's folded 10 bps is NOT part of
            // it (gold_hour_waiver) and reaches the vault below.
            let gold_waived = match gold.as_ref() {
                Some(g) if fees.creator > 0 && is_gold_hour(now, g.hour_utc) => {
                    gold_hour_waiver(&fees, out_gross, &split)?
                }
                _ => 0,
            };
            // SOL out from the pool PDA (each debit checks rent-exemption).
            pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &ctx.accounts.user.to_account_info(),
                ctx.accounts.user_quote.as_deref(),
                trader_net.checked_add(gold_waived).ok_or(DexError::MathOverflow)?)?;
            pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &ctx.accounts.treasury.to_account_info(),
                ctx.accounts.treasury_quote.as_deref(), fees.house)?;
            if fees.creator > 0 {
                if let Some(g) = gold.as_ref() {
                    // Outside the hour the whole leg; inside it, only what the
                    // hour did not waive — a self-referral's folded referral
                    // leg, to the holders exactly as it would be outside.
                    let to_vault = fees.creator.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?;
                    pay_from_pool(q, &ctx.accounts.pool, pool_seeds, g.vault, None, to_vault)?;
                    fees.creator = to_vault;
                } else {
                    let c = ctx.accounts.creator.as_ref().unwrap().to_account_info();
                    pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &c,
                        ctx.accounts.creator_quote.as_deref(), fees.creator)?;
                }
            }
            if fees.referral > 0 {
                let r = ctx.accounts.referrer.as_ref().unwrap().to_account_info();
                pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &r,
                    ctx.accounts.referrer_quote.as_deref(), fees.referral)?;
            }

            // SOL leaving the pool = trader_net + creator + ref + house = out_gross - lp.
            // A waived Gold leg went to the trader instead of the creator, so
            // the total leaving the pool is unchanged.
            let sol_out = out_gross.checked_sub(fees.lp).ok_or(DexError::MathOverflow)?;
            let p = &mut ctx.accounts.pool;
            p.token_reserves = p.token_reserves.checked_add(amount_in).ok_or(DexError::MathOverflow)?;
            p.sol_reserves = p.sol_reserves.checked_sub(sol_out).ok_or(DexError::MathOverflow)?;
            // Tokens in are exactly what the seller moved; nothing to net.
            (trader_net.checked_add(gold_waived).ok_or(DexError::MathOverflow)?, fees, amount_in)
        };

        let p = &ctx.accounts.pool;
        emit!(SwapEvent {
            pool: p.key(),
            trader: ctx.accounts.user.key(),
            sol_to_token,
            // What the trader actually MOVED, not what was offered. Inside a
            // Gold pool's hour the creator leg never left the buyer, and the
            // indexer reads this field straight into volume and realized
            // price — the launchpad's TradeEvent and both EVM venues net the
            // same leg out, and this used to be the one venue that did not.
            // It also keeps the event's own books straight on that path:
            // `amount_in − (creator + referral + house + lp)` is again the
            // principal that priced the fill. A value change only; the layout
            // is untouched (verify-deployed-idl-parity).
            amount_in: amount_in_charged,
            amount_out,
            sol_reserves: p.sol_reserves,
            token_reserves: p.token_reserves,
            creator_fee: fees.creator,
            referral_fee: fees.referral,
            house_fee: fees.house,
            lp_fee: fees.lp,
        });
        Ok(())
    }

    /// Seed a pool from a launchpad graduation. The caller (the launchpad) has
    /// ALREADY moved `sol_amount` lamports onto the pool PDA and `token_amount`
    /// tokens into the pool vault; this snapshots them as the reserves and
    /// permanently LOCKS the liquidity (sets lp_supply but mints no withdrawable
    /// LP, pump.fun-style). One-shot.
    ///
    /// Caller is authenticated in `SeedPool`: `authority` must be the launchpad's
    /// market PDA (PDA([LAUNCHPAD_MARKET_SEED, token_mint], LAUNCHPAD_PROGRAM_ID))
    /// AND sign — only the launchpad `migrate` CPI can satisfy both. The `creator`
    /// arg is therefore supplied solely by the launchpad (from its on-chain
    /// `market.creator`), never by an arbitrary caller, so it is trusted here by
    /// construction rather than re-derived (the DEX cannot read the launchpad's
    /// Market account without a circular crate dependency).
    pub fn seed_pool(
        ctx: Context<SeedPool>,
        sol_amount: u64,
        token_amount: u64,
        creator: Pubkey,
    ) -> Result<()> {
        let p = &ctx.accounts.pool;
        require!(!p.graduated, DexError::PoolExists);
        // Seed ONLY a fresh, never-traded pool. `!graduated` alone is not enough:
        // add_liquidity is gated to graduated pools, but require an empty pool
        // here too as defense-in-depth so a seed can never overwrite reserves /
        // lp_supply that already back outstanding LP tokens.
        require!(
            p.lp_supply == 0 && p.sol_reserves == 0 && p.token_reserves == 0,
            DexError::PoolNotEmpty
        );
        // The mint MUST be immutable + unfreezable before it can back a pool: a
        // live mint authority could inflate supply (mispricing the pool), and a
        // live freeze authority could freeze the pool's token vault and brick all
        // swaps/withdrawals. Launchpad tokens already satisfy both (create_launch
        // revokes MintTokens and never sets a freeze authority), so this never
        // trips on the happy path — it enforces those guarantees on-chain at the
        // DEX boundary as defense-in-depth.
        //
        // ⚠️ THE NOTE THAT USED TO BE HERE IS GONE BECAUSE IT STOPPED BEING TRUE.
        // It said Token-2022 mints "cannot reach this point at all" because every
        // DEX account was the legacy `Account<Mint>` / `Program<Token>` and a
        // Token-2022 mint would fail to deserialize. `InterfaceAccount<Mint>` and
        // `Interface<TokenInterface>` accept both programs, so that sentence died
        // with the type swap. The two checks below test AUTHORITIES, and none of
        // TransferFee, TransferHook, PermanentDelegate or Pausable is an
        // authority — they all pass both. `reject_hazardous_mint_extensions` is
        // the replacement, and it runs first.
        reject_hazardous_mint_extensions(&ctx.accounts.token_mint.to_account_info())?;
        require!(
            ctx.accounts.token_mint.mint_authority.is_none(),
            DexError::MintAuthorityNotRevoked
        );
        require!(
            ctx.accounts.token_mint.freeze_authority.is_none(),
            DexError::FreezeAuthoritySet
        );
        // Snapshot reserves from the ACTUAL on-chain balances the launchpad just
        // moved in. The caller-supplied `sol_amount`/`token_amount` are treated
        // only as a claimed UPPER BOUND (asserted below), never as the reserve
        // values themselves — so forged/inflated reserves are impossible even
        // under a buggy caller, and any stray pre-graduation donation is folded
        // into the reserves rather than stranded. The SOL reserve is the Pool
        // PDA's lamports ABOVE its rent-exempt minimum (the SOL-reserve convention).
        // ── SNAPSHOT THE QUOTE SIDE FROM WHEREVER IT ACTUALLY IS ──────────
        // seed_pool does not RECEIVE anything; it records what `migrate` has
        // already pushed. On a SOL pool that is lamports sitting on the Pool
        // PDA. On a quote pool it is tokens in ["pool_quote_vault", mint], and
        // reading lamports there would snapshot 0.
        //
        // ⚠️ THE QUOTE PATH CANNOT BE DECLINED. `pool_quote` is a REQUIRED,
        // seeds-bound account read for existence only, so a caller can neither
        // substitute it nor omit it to force the lamport branch on a pool that
        // is quote-denominated. If it exists, the vault must be passed too.
        let is_quote = !ctx.accounts.pool_quote.data_is_empty();
        let actual_sol = if is_quote {
            let v = ctx
                .accounts
                .pool_quote_vault
                .as_ref()
                .ok_or(DexError::QuoteVaultMissing)?;
            v.amount
        } else {
            let rent_min =
                Rent::get()?.minimum_balance(ctx.accounts.pool.to_account_info().data_len());
            ctx.accounts
                .pool
                .to_account_info()
                .lamports()
                .checked_sub(rent_min)
                .ok_or(DexError::InsufficientLiquidity)?
        };
        let actual_token = ctx.accounts.pool_token.amount;
        require!(actual_sol > 0 && actual_token > 0, DexError::ZeroAmount);
        // The caller must not claim MORE than is actually present (donations only
        // make `actual` larger, so this never trips on the happy path).
        require!(
            sol_amount <= actual_sol && token_amount <= actual_token,
            DexError::InsufficientLiquidity
        );
        let lp = math::integer_sqrt((actual_sol as u128).checked_mul(actual_token as u128).ok_or(DexError::MathOverflow)?);
        let lp = u64::try_from(lp).map_err(|_| DexError::MathOverflow)?;

        let p = &mut ctx.accounts.pool;
        p.sol_reserves = actual_sol;
        p.token_reserves = actual_token;
        p.lp_supply = lp; // locked — no LP tokens minted to anyone
        p.graduated = true;
        // Record the launchpad token creator so swaps can pay the creator fee.
        p.creator = creator;
        emit!(LiquidityChanged {
            pool: p.key(),
            provider: ctx.accounts.authority.key(),
            is_add: true,
            sol_amount: actual_sol,
            token_amount: actual_token,
            lp_amount: lp,
            lp_supply: lp,
        });
        Ok(())
    }

    /// Flip a pool's fee tier (STANDARD ↔ LARGE). Authority-gated; the Sigma
    /// keeper calls this when the off-chain indexer's USD market cap crosses the
    /// $15M boundary (the chain can't read USD). Idempotent. `pool.fee_bps` is
    /// updated to the tier total for off-chain display only — the swap fee math
    /// derives EVERY bps from `large_cap`, so there is no dual-source drift.
    ///
    /// SECURITY (trusted-oracle boundary — by design, cannot be removed
    /// on-chain): tier is a trusted off-chain input because the chain cannot read
    /// USD market cap. The blast radius is bounded: the arg is a `bool`, so every
    /// bps comes from the fixed `constants.rs` split — a wrong/stale/compromised
    /// flip can only mischarge between the two LEGITIMATE tier totals (125 ↔ 30
    /// bps), never an arbitrary fee (the `MAX_FEE_BPS` check below holds for both)
    /// and never trader/LP principal. The control is therefore the authority key
    /// itself.
    ///
    /// ⚠️ THE CONTROL THIS NAMES DOES NOT EXIST. It said the key "MUST be the
    /// Squads multisig". There is no multisig: the authority is a plain keypair
    /// that is also the upgrade authority, and multisig is deferred by founder
    /// decision (docs/custom-pairs.md §5.7e-f). So the bound stated above — that
    /// a compromised flip can only mischarge between two legitimate tiers — is
    /// the ONLY control on this boundary today. It is a real bound and it still
    /// holds; it is simply not backed by the key custody this comment claimed.
    ///
    /// Every change emits `PoolTierChanged` so the keeper can be
    /// reconciled against the indexer off-chain. An on-chain rate-limit is
    /// deliberately NOT added — it would risk delaying a legitimate correction
    /// when market cap oscillates around the boundary.
    pub fn set_pool_tier(ctx: Context<SetPoolTier>, large_cap: bool) -> Result<()> {
        // Read the tier flag BEFORE the mutable borrow below.
        //
        // A TIER 2 pool has exactly one rate (0.70%), so flipping `large_cap`
        // on it would change nothing a trader pays while still emitting
        // PoolTierChanged and rewriting `fee_bps` — a no-op that looks like it
        // worked. Refuse it outright so an operator who tiers the wrong pool
        // gets an error instead of silence.
        let graduated = ctx.accounts.pool.graduated;
        require!(graduated, DexError::NotGraduated);
        let split = fee_split(large_cap, graduated);
        require!(split.total <= MAX_FEE_BPS, DexError::FeeTooHigh);
        let p = &mut ctx.accounts.pool;
        p.large_cap = large_cap;
        p.fee_bps = split.total;
        emit!(PoolTierChanged {
            pool: p.key(),
            large_cap,
            fee_bps: split.total,
        });
        Ok(())
    }

    /// PHASE I — name this pool's quote asset and open its vault.
    /// ["pool_quote", token_mint] + ["pool_quote_vault", token_mint].
    ///
    /// ⚠️ LAUNCHPAD-ONLY, THE SAME GATE `seed_pool` USES. `authority` must be
    /// the launchpad's market PDA for this mint, derived with
    /// `seeds::program = LAUNCHPAD_PROGRAM_ID`, so only a `migrate` CPI can
    /// designate a pool's quote asset. If anyone could attach a PoolQuote to an
    /// arbitrary pool they would reinterpret its `sol_reserves` as token units
    /// and drain it through the branch that reads them.
    ///
    /// ⚠️ BEFORE THE POOL HOLDS ANYTHING, OR NOT AT ALL. Naming a quote asset on
    /// a pool with live reserves would reinterpret lamports already in it as
    /// quote base units — the same 100,000x revaluation `init_quote_config`
    /// refuses on the launchpad side.
    pub fn init_pool_quote(ctx: Context<InitPoolQuote>) -> Result<()> {
        let p = &ctx.accounts.pool;
        require!(!p.graduated, DexError::PoolExists);
        require!(
            p.lp_supply == 0 && p.sol_reserves == 0 && p.token_reserves == 0,
            DexError::PoolNotEmpty
        );
        reject_hazardous_mint_extensions(&ctx.accounts.quote_mint.to_account_info())?;

        let q = &mut ctx.accounts.pool_quote;
        q.token_mint = ctx.accounts.token_mint.key();
        q.quote_mint = ctx.accounts.quote_mint.key();
        q.quote_decimals = ctx.accounts.quote_mint.decimals;
        q.quote_token_program = ctx.accounts.quote_token_program.key();
        q.vault_bump = ctx.bumps.pool_quote_vault;
        q.bump = ctx.bumps.pool_quote;
        Ok(())
    }
}

/* ── Helpers: pay a leg in the pool's own quote asset ────────────────────── */

/// One swap leg, paid by the USER. Lamports on a SOL pool, quote tokens on a
/// quote pool.
///
/// ⚠️ EVERY LEG BRANCHES, INCLUDING THE REFERRAL ONE. A leg that quietly stays
/// on the lamport path while the pool is quote-denominated does not fail — it
/// pays the wrong asset out of the wrong balance. The referral programme in
/// particular is not live yet, so a half-branched version would pay nothing on
/// quote pools and nobody would notice until the day it launches.
#[allow(clippy::too_many_arguments)]
fn pay_from_user<'info>(
    q: Option<&QuoteLeg<'_, 'info>>,
    sys: &AccountInfo<'info>,
    user: &AccountInfo<'info>,
    dest_sol: &AccountInfo<'info>,
    dest_quote: Option<&InterfaceAccount<'info, TokenAccount>>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    match q {
        None => sol_transfer(sys, user, dest_sol, amount),
        Some(q) => {
            let to = dest_quote.ok_or(DexError::QuoteVaultMissing)?;
            token_interface::transfer_checked(
                CpiContext::new(
                    q.program.clone(),
                    TransferChecked {
                        from: q.user_quote.clone(),
                        mint: q.mint.clone(),
                        to: to.to_account_info(),
                        authority: user.clone(),
                    },
                ),
                amount,
                q.decimals,
            )
        }
    }
}

/// One swap leg, paid by the POOL. Lamports debited from the Pool PDA on a SOL
/// pool; quote tokens moved out of the pool's quote vault, Pool-PDA-signed, on
/// a quote pool.
#[allow(clippy::too_many_arguments)]
fn pay_from_pool<'info>(
    q: Option<&QuoteLeg<'_, 'info>>,
    pool: &Account<'info, Pool>,
    pool_seeds: &[&[u8]],
    dest_sol: &AccountInfo<'info>,
    dest_quote: Option<&InterfaceAccount<'info, TokenAccount>>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    match q {
        None => debit_pool(pool, dest_sol, amount),
        Some(q) => {
            let to = dest_quote.ok_or(DexError::QuoteVaultMissing)?;
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    q.program.clone(),
                    TransferChecked {
                        from: q.pool_vault.clone(),
                        mint: q.mint.clone(),
                        to: to.to_account_info(),
                        authority: pool.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                amount,
                q.decimals,
            )
        }
    }
}

/// The accounts a quote-denominated leg needs, gathered once so the eight call
/// sites take one argument instead of six.
pub struct QuoteLeg<'a, 'info> {
    pub program: AccountInfo<'info>,
    pub mint: AccountInfo<'info>,
    pub user_quote: AccountInfo<'info>,
    pub pool_vault: AccountInfo<'info>,
    pub decimals: u8,
    pub _marker: core::marker::PhantomData<&'a ()>,
}

/* ── Helper: debit SOL from the program-owned Pool PDA ───────────────────── */

fn debit_pool<'info>(
    pool: &Account<'info, Pool>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let pi = pool.to_account_info();
    let after = pi.lamports().checked_sub(amount).ok_or(DexError::MathOverflow)?;
    // Never let a payout drop the Pool PDA below rent-exemption — that would
    // fail the runtime (or, on old runtimes, mark the account for deletion).
    // `sol_reserves` is meant to sit ABOVE rent, so the happy path stays clear;
    // this is a hard backstop against any accounting drift.
    let rent_min = Rent::get()?.minimum_balance(pi.data_len());
    require!(after >= rent_min, DexError::BelowRentExempt);
    **pi.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(DexError::MathOverflow)?;
    Ok(())
}

/* ── Helper: System-Program SOL transfer (no-op on 0) ────────────────────── */

fn sol_transfer<'info>(
    system_program: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new(
            system_program.clone(),
            system_program::Transfer {
                from: from.clone(),
                to: to.clone(),
            },
        ),
        amount,
    )
}

/* ── Helper: split a SOL-leg fee into recipient amounts ──────────────────── */

struct FeeAmounts {
    total: u64,
    creator: u64,
    referral: u64,
    house: u64,
    lp: u64,
}

/// `floor(amount * bps / 10_000)` in u128 then back to u64. NOTE: for a tiny SOL
/// leg the fee floors to 0 (e.g. <80 lamports at 125 bps), so sub-threshold
/// trades are effectively fee-free. This is standard integer-fee-math behavior,
/// not a bug — `k` never shrinks (rounding favors the pool), and a 0-OUTPUT swap
/// is rejected separately by the `ZeroOutput` guards in `swap`. The fee math is
/// intentionally left unchanged.
fn bps_of(amount: u64, bps: u16) -> Result<u64> {
    u64::try_from(
        (amount as u128)
            .checked_mul(bps as u128)
            .ok_or(DexError::MathOverflow)?
            / BPS_DENOMINATOR as u128,
    )
    .map_err(|_| DexError::MathOverflow.into())
}

/// Why a referral share may not reach a third-party referrer — and therefore
/// WHERE it goes instead.
///
/// ⚠️ THIS REPLACED A `has_referrer: bool`, AND IT HAD TO. Under creator-pays
/// the unpayable cases are not merely "no third party": the 10 bps was carved
/// OUT OF THE CREATOR'S LEG, so when it cannot be paid it must return to the
/// leg it came from — never to House. One boolean cannot carry a destination at
/// all, and the enum is what makes the destination explicit at every call site.
///
/// ⚠️ `None` USED TO SEND THE SLICE TO HOUSE, AND THAT WAS THE DEFECT.
/// Every current client passes no team wallet, so that arm was THE live path:
/// Sigma realised 70 bps where its constant is 60, and the creator took 40
/// where their whole leg is 50. The slice is not Sigma's to keep — with no team
/// wallet set the creator keeps their FULL leg, exactly as the fee model says.
/// Both `None` and `SelfReferral` now fold to the creator; the ONLY case that
/// still reaches House is `!has_creator` (Tier 2), where there is no creator to
/// fold to. The two variants are kept distinct because they are distinct facts
/// about the trade — `swap`'s aliasing guard decides one and the trader decides
/// the other — and because collapsing them would erase the audit trail for why
/// each lands where it does.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Referrer {
    /// A real, payable third party — the leg is transferred to them.
    Payable,
    /// The trader passed their OWN address. The 10 bps was carved out of the
    /// creator's leg, so handing it back to the creator is a no-op rather than
    /// a diversion: the trader gains nothing, the creator loses nothing, and
    /// House is untouched.
    SelfReferral,
    /// No team wallet on the trade, or one this program will not pay (not
    /// System-Program-owned — see the aliasing guard in `swap`). The team
    /// wallet is OPTIONAL and most trades have none, so this is the ordinary
    /// path, not an error path: with nobody to delegate to, the creator simply
    /// keeps the slice they would have funded it from.
    None,
}

/// Split `sol_leg * total_bps` across creator / referral / house / lp. Each
/// recipient share is floored independently; the LP absorbs the rounding
/// remainder (`lp = total − creator − referral − house`), which is always
/// ≥ 0 because the three floored shares sum to ≤ the floored total (their bps
/// sum to `total_bps − lp_bps < total_bps`).
///
/// FOLD DESTINATIONS, and the ORDER MATTERS:
///   1. not `Payable` (`SelfReferral` or `None`) → the referral returns to
///      `creator`, the leg it was carved out of.
///   2. `!has_creator` → `creator` AND anything folded into it go to `house`.
/// Step 2 runs last on purpose. An unpayable referral on a pool with NO creator
/// must end in House, not be credited to a creator that does not exist —
/// running step 1 first and letting step 2 sweep the result is what guarantees
/// that. Step 2 also takes the referral itself when there is no creator: the
/// leg is carved OUT of the creator's share, so with no creator there is no
/// share for it to come from.
///
/// ⚠️ HOUSE IS NEVER A FOLD DESTINATION FOR A POOL THAT HAS A CREATOR, AND IT
/// USED TO BE. `None` folded to `house`, which handed Sigma 70 bps where its
/// constant is 60 and left the creator 40 where their whole leg is 50 — on the
/// path EVERY current client takes, since the team wallet is optional and
/// almost always unset. `house` is now `bps_of(.., split.house)` in every
/// reachable state except `!has_creator`; the regression tests below pin that
/// by absolute value, which is the only form of assert that catches it (a
/// sum-only invariant passed happily while the money was wrong).
fn compute_fees(
    sol_leg: u64,
    split: &FeeSplit,
    has_creator: bool,
    referrer: Referrer,
) -> Result<FeeAmounts> {
    let total = bps_of(sol_leg, split.total)?;
    let mut creator = bps_of(sol_leg, split.creator)?;
    let mut referral = bps_of(sol_leg, split.referral)?;
    let mut house = bps_of(sol_leg, split.house)?;
    if referrer != Referrer::Payable {
        creator = creator.checked_add(referral).ok_or(DexError::MathOverflow)?;
        referral = 0;
    }
    if !has_creator {
        house = house
            .checked_add(creator)
            .ok_or(DexError::MathOverflow)?
            .checked_add(referral)
            .ok_or(DexError::MathOverflow)?;
        creator = 0;
        referral = 0;
    }
    let non_lp = creator
        .checked_add(referral)
        .ok_or(DexError::MathOverflow)?
        .checked_add(house)
        .ok_or(DexError::MathOverflow)?;
    let lp = total.checked_sub(non_lp).ok_or(DexError::MathOverflow)?;
    Ok(FeeAmounts {
        total,
        creator,
        referral,
        house,
        lp,
    })
}

/// What Gold's hour waives out of `fees.creator`: the creator's OWN leg —
/// `split.creator` of the SOL leg — and nothing else (spec §3: "the creator
/// leg is Tier-1's `STD_CREATOR_FEE_BPS`; referral unchanged").
///
/// ⚠️ `fees.creator` CAN BE MORE THAN THAT, AND THE HOUR USED TO WAIVE ALL OF
/// IT. `compute_fees` folds a self-referral's 10 bps into `creator` before the
/// hour rule ever runs, so waiving `fees.creator` whole handed a self-referring
/// trader 50 bps back where every other referrer state got 40 — passing your
/// own address became the cheapest state by exactly the 10 bps the `Referrer`
/// docs promise it never buys, and those 10 bps came out of the holders' vault,
/// where the same trade sends them outside the hour. The fold is the REFERRAL
/// leg; the hour leaves that leg's routing alone, so the caller pays
/// `fees.creator − waived` to the vault. Capped at `fees.creator` so the hour
/// can never waive more than is being charged (no creator → nothing to waive).
fn gold_hour_waiver(fees: &FeeAmounts, sol_leg: u64, split: &FeeSplit) -> Result<u64> {
    Ok(bps_of(sol_leg, split.creator)?.min(fees.creator))
}

/// Fold the creator/referrer share into House when crediting that recipient would
/// leave it BELOW rent-exemption. The runtime rejects a System credit that leaves
/// a near-empty account sub-rent, which would otherwise fail the WHOLE swap — so a
/// trade must never depend on a fee recipient's wallet being funded (e.g. an
/// unfunded referrer Sigma Wallet on a small trade). House/treasury is a funded
/// account, so folding there is always safe. Preserves the total non-LP fee
/// (creator + referral + house unchanged), so the pool/output math is unaffected.
///
/// ⚠️ UNDER CREATOR-PAYS THIS IS NO LONGER NEUTRAL BOOKKEEPING. The referral is
/// carved out of the CREATOR's leg, so folding an unfunded referrer's share to
/// House moves money from the creator to Sigma — it is not merely relocating
/// Sigma's own share as it was under the old model. It stays the right call
/// (the alternative is the whole swap reverting on a fee recipient's balance),
/// but it is a third fold cause alongside "absent" and "self-referral", and it
/// is the only one of the three whose destination was never re-decided.
/// `*_lamports` is the recipient's CURRENT balance (None when the account is
/// absent — i.e. the share was already 0/folded by compute_fees).
fn fold_sub_rent_fees(
    fees: &mut FeeAmounts,
    creator_lamports: Option<u64>,
    referrer_lamports: Option<u64>,
    rent_min: u64,
) -> Result<()> {
    if fees.creator > 0 {
        if let Some(bal) = creator_lamports {
            if bal.checked_add(fees.creator).ok_or(DexError::MathOverflow)? < rent_min {
                fees.house = fees.house.checked_add(fees.creator).ok_or(DexError::MathOverflow)?;
                fees.creator = 0;
            }
        }
    }
    if fees.referral > 0 {
        if let Some(bal) = referrer_lamports {
            if bal.checked_add(fees.referral).ok_or(DexError::MathOverflow)? < rent_min {
                fees.house = fees.house.checked_add(fees.referral).ok_or(DexError::MathOverflow)?;
                fees.referral = 0;
            }
        }
    }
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
    // themselves. On sigma-dex that hands over the authority (pause,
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
        constraint = program_data.upgrade_authority_address == Some(payer.key()) @ DexError::Unauthorized,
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
pub struct InitPool<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = payer,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump
    )]
    pub pool: Account<'info, Pool>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    /// LP mint — authority = pool PDA.
    #[account(
        init,
        payer = payer,
        seeds = [LP_MINT_SEED, token_mint.key().as_ref()],
        bump,
        mint::decimals = LP_DECIMALS,
        mint::authority = pool,
    )]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    /// Pool token vault — ATA owned by the pool PDA.
    #[account(
        init,
        payer = payer,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub pool_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ModifyLiquidity<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
        has_one = lp_mint,
    )]
    pub pool: Box<Account<'info, Pool>>,
    pub token_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [LP_MINT_SEED, token_mint.key().as_ref()], bump)]
    pub lp_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user,
        associated_token::token_program = token_program,
    )]
    pub user_lp: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    // ── Phase I quote side, APPENDED (Anchor matches positionally) ──
    // LEG B of a Big Red fire calls add_liquidity, so this branches for the
    // same reason swap does: on a quote pool the deposit is quote tokens, and
    // `sol_reserves` mirrors LAMPORTS on the Pool PDA which cannot hold one.
    /// CHECK: ["pool_quote", token_mint]. Existence only — empty means SOL.
    #[account(seeds = [POOL_QUOTE_SEED, token_mint.key().as_ref()], bump)]
    pub pool_quote: UncheckedAccount<'info>,
    #[account(mut, seeds = [POOL_QUOTE_VAULT_SEED, token_mint.key().as_ref()], bump)]
    pub pool_quote_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub quote_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    #[account(mut, token::mint = quote_mint, token::authority = user)]
    pub user_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,
}

#[derive(Accounts)]
pub struct Swap<'info> {
    // ⚠️ EVERY TYPED ACCOUNT IS BOXED, AND THE BUILD SAYS WHY.
    // With the eight quote accounts added, cargo-build-sbf reported:
    //   "Swap::try_accounts overflows the maximum allowed frame space by
    //    accessing an offset 576 bytes greater than the maximum of 4096.
    //    Estimated function frame size: 4672 bytes. Exceeding the maximum
    //    stack offset may cause UNDEFINED BEHAVIOR during execution."
    // That undefined behaviour is not abstract: it surfaced as
    // ConstraintTokenOwner on `pool_token` with an owner whose first 24 bytes
    // matched `pool` and whose last 8 did not — a neighbouring stack slot read
    // as a pubkey. The address was right; the bytes were garbage.
    //
    // ⚠️ AND THE BUILD STILL EXITS 0. anchor build prints these as `Error:`
    // lines and succeeds anyway, so nothing fails until a transaction runs.
    // Grep the BUILD log for "exceeded max offset", not just the test output.
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
    )]
    pub pool: Box<Account<'info, Pool>>,
    pub token_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: SOL recipient of the House fee. Constrained to the configured
    /// treasury, so it cannot be redirected by the trader.
    #[account(mut, address = config.treasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: SOL recipient of the creator fee. Validated in the handler against
    /// `pool.creator`; required only for launchpad-seeded (creator-bearing)
    /// pools — omit it for permissionless pools (creator share folds to House).
    #[account(mut)]
    pub creator: Option<UncheckedAccount<'info>>,
    /// CHECK: app-supplied SOL recipient of the referral fee (accepted as not
    /// trustless). Omitting it or self-referring folds the share to the House.
    #[account(mut)]
    pub referrer: Option<UncheckedAccount<'info>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    // ⚠️ APPENDED AFTER system_program ON PURPOSE. ANCHOR MATCHES ACCOUNTS
    // POSITIONALLY. These were first inserted BEFORE token_program, which
    // shifted every later slot one position left — and the symptom was
    // `ConstraintTokenOwner` on `pool_token`, an account that was not the
    // problem, with two different pubkeys in Left/Right. The launchpad's Buy
    // struct carries the same warning for the same reason. Anything new goes
    // at the END.
    // ── Phase I: the quote side. `pool_quote` is REQUIRED and seeds-bound so
    // the branch cannot be declined by omitting an account; the rest are
    // Optional and needed only when it exists.
    /// CHECK: ["pool_quote", token_mint]. Existence only — empty means SOL.
    #[account(seeds = [POOL_QUOTE_SEED, token_mint.key().as_ref()], bump)]
    pub pool_quote: UncheckedAccount<'info>,
    #[account(mut, seeds = [POOL_QUOTE_VAULT_SEED, token_mint.key().as_ref()], bump)]
    pub pool_quote_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub quote_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    #[account(mut, token::mint = quote_mint, token::authority = user)]
    pub user_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    /// ⚠️ `token::authority` IS THE WHOLE POINT OF PASSING THESE. The fee
    /// recipients are WALLETS (treasury is pinned by `address = config.treasury`),
    /// so on a quote pool each fee needs a token account owned by that wallet.
    /// Verifying the authority is what stops a caller redirecting a fee leg to
    /// an account they control while still passing the right wallet.
    #[account(mut, token::mint = quote_mint, token::authority = treasury)]
    pub treasury_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(mut, token::mint = quote_mint)]
    pub creator_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(mut, token::mint = quote_mint)]
    pub referrer_quote: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub quote_token_program: Option<Interface<'info, TokenInterface>>,

}

#[derive(Accounts)]
pub struct SetPoolTier<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
    )]
    pub pool: Account<'info, Pool>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct InitPoolQuote<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
    )]
    pub pool: Account<'info, Pool>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    pub quote_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = payer,
        space = 8 + PoolQuote::INIT_SPACE,
        seeds = [POOL_QUOTE_SEED, token_mint.key().as_ref()],
        bump,
    )]
    pub pool_quote: Account<'info, PoolQuote>,
    /// The pool's quote vault. Authority is the Pool PDA, the same authority
    /// that already holds `pool_token`, so the pool signs both sides with one
    /// set of seeds.
    #[account(
        init,
        payer = payer,
        seeds = [POOL_QUOTE_VAULT_SEED, token_mint.key().as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = pool,
        token::token_program = quote_token_program,
    )]
    pub pool_quote_vault: InterfaceAccount<'info, TokenAccount>,
    /// The launchpad's market PDA for this mint — the same gate seed_pool uses.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, token_mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub authority: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SeedPool<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
    )]
    pub pool: Account<'info, Pool>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub pool_token: InterfaceAccount<'info, TokenAccount>,
    /// The migrator — MUST be the launchpad's market PDA for this mint, signing
    /// via CPI seeds. Constraining it to PDA([LAUNCHPAD_MARKET_SEED, token_mint],
    /// LAUNCHPAD_PROGRAM_ID) means ONLY the launchpad `migrate` CPI can seed a
    /// pool: a program can only sign for its own PDAs, and no unprivileged signer
    /// can forge a signature for this off-curve address. Closes the
    /// permissionless-seed exploit (creator hijack + graduation brick).
    ///
    /// ⚠️ THIS DOCBLOCK WAS ORPHANED ONTO `pool_quote` FOR THREE COMMITS.
    /// The quote accounts were inserted directly beneath it, so the security
    /// rationale for a PDA-constrained SIGNER sat above an UncheckedAccount read
    /// for existence — and the field it actually describes had no comment at
    /// all. That is its own hazard: the next reader looking for why `authority`
    /// is safe found a paragraph about a different account.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, token_mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub authority: Signer<'info>,
    /// REQUIRED, not Option<>: `associated_token::token_program` on `pool_token`
    /// above needs a field to point at, and a constraint cannot reference an
    /// `Option<>`. Safe only because `authority` is PDA-constrained to the
    /// launchpad's market, so the `migrate` CPI is the single possible caller.
    pub token_program: Interface<'info, TokenInterface>,

    // ── PHASE I, APPENDED AFTER EVERY PRE-EXISTING SLOT ──────────────────────
    // ⚠️ THESE WERE INSERTED AT ORDINALS 5 AND 6 AND THAT WAS A DEPLOY HAZARD.
    // Anchor matches POSITIONALLY. Sitting before `authority` they moved it
    // 5 -> 7 and `token_program` 6 -> 8, so a DEX deployed without the matching
    // launchpad would take `migrate`'s CPI and read an UncheckedAccount into the
    // slot where a PDA-constrained SIGNER is expected. The invariant below was
    // already written three lines from the code that broke it.
    //
    // Nothing could catch it: `seed_pool` has no TS caller (the market PDA must
    // sign), so verify-client-ordinals cannot reach it, and the launchpad's CPI
    // uses NAMED fields — the compiler renumbers both sides together and says
    // nothing. Only the deployed pair can disagree. tests/big-red.ts now pins
    // the six pre-Phase-I accounts to their original ordinals.
    //
    // ⚠️ DEPLOY THE LAUNCHPAD BEFORE THE DEX. Extra trailing accounts are
    // IGNORED — measured, a 14-key buy succeeded against 13-account bytecode —
    // but MISSING ones are not. New launchpad → old DEX works; old launchpad →
    // new DEX fails every graduation. That asymmetry is exactly why new accounts
    // go at the END: an append degrades in the safe direction, an insert does not.
    /// CHECK: ["pool_quote", token_mint]. Read for EXISTENCE ONLY — never
    /// deserialized. Empty => SOL-denominated pool. REQUIRED so the quote path
    /// cannot be skipped by omitting an account.
    #[account(seeds = [POOL_QUOTE_SEED, token_mint.key().as_ref()], bump)]
    pub pool_quote: UncheckedAccount<'info>,
    /// The quote vault, required when `pool_quote` exists. Seeds-bound, so it
    /// is this pool's vault or the instruction fails.
    #[account(
        mut,
        seeds = [POOL_QUOTE_VAULT_SEED, token_mint.key().as_ref()],
        bump,
    )]
    pub pool_quote_vault: Option<InterfaceAccount<'info, TokenAccount>>,
}

/* ── Unit tests: fee-split arithmetic (host `cargo test -p sigma-dex`) ────── */

#[cfg(test)]
mod tests {
    use super::*;

    /// Across every tier / fold combination, the four shares must sum EXACTLY
    /// to `total` (so reserve deltas equal lamports moved) and `lp` must be
    /// non-negative (it absorbs the rounding remainder).
    fn check_invariants(f: &FeeAmounts) {
        assert_eq!(
            f.creator + f.referral + f.house + f.lp,
            f.total,
            "shares must sum to total"
        );
    }

    #[test]
    fn standard_full_split() {
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        assert_eq!(f.total, 13_000); // 1.30%
        assert_eq!(f.creator, 4_000); // 0.40% — 50 bps less the 10 it funds
        assert_eq!(f.referral, 1_000); // 0.10% — carved from the creator's leg
        assert_eq!(f.house, 6_000); // 0.60% — Sigma's leg, whole
        assert_eq!(f.lp, 2_000); // 0.20%
        check_invariants(&f);
    }

    #[test]
    fn large_tier_split() {
        let s = fee_split(true, true);
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        assert_eq!(f.total, 3_000); // 0.30%
        assert_eq!(f.creator, 500); // 0.05%
        assert_eq!(f.referral, 0); // 0.00%
        assert_eq!(f.house, 500); // 0.05%
        assert_eq!(f.lp, 2_000); // 0.20%
        check_invariants(&f);
    }

    #[test]
    fn tier2_split_absolute_values() {
        // TIER 2 — a pair Sigma did NOT launch. Pinned by ABSOLUTE VALUE, not
        // merely by sum: `check_invariants` only proves the legs add up to
        // `total`, so a wrong-but-self-consistent split sails straight through
        // it. That is precisely how the launchpad's 45/15/70 fiction survived
        // review for as long as it did. This test is the one that would have
        // caught it.
        let s = fee_split(false, false);
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        assert_eq!(f.total, 7_000); // 0.70%
        assert_eq!(f.creator, 0); // no creator leg — not our launch
        assert_eq!(f.referral, 2_000); // 0.20%
        assert_eq!(f.house, 5_000); // 0.50%
        assert_eq!(f.lp, 0); // no LP leg — routing, not running the venue
        check_invariants(&f);
    }

    #[test]
    fn tier2_ignores_large_cap() {
        // `graduated` is tested FIRST in fee_split, so an external pool can
        // never be re-priced into the large-cap tier. This is what makes
        // set_pool_tier's outright refusal correct rather than merely tidy:
        // there is no large-cap arm for a Tier 2 pool to reach.
        let not_large = fee_split(false, false);
        let large = fee_split(true, false);
        assert_eq!(not_large.total, 70);
        assert_eq!(large.total, 70, "large_cap must not re-price a Tier 2 pool");
        assert_eq!(large.creator, 0);
        assert_eq!(large.referral, 20);
        assert_eq!(large.house, 50);
        assert_eq!(large.lp, 0);
    }

    #[test]
    fn fold_creator_into_house() {
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, false, Referrer::Payable).unwrap();
        assert_eq!(f.creator, 0);
        // Creator 4_000 AND the referral 1_000 carved from it both land in
        // House: with no creator there is no leg for the referral to come out
        // of, so a payable referrer is paid nothing here. 6_000 + 4_000 + 1_000.
        assert_eq!(f.house, 11_000);
        assert_eq!(f.referral, 0);
        assert_eq!(f.lp, 2_000); // LP unchanged by folding
        check_invariants(&f);
    }

    #[test]
    fn unreferred_folds_to_creator_not_house() {
        // ⚠️ THIS TEST USED TO ASSERT THE DEFECT. It read `house == 7_000` and
        // `creator == 4_000` and called that "no third party to pay", which
        // pinned the wrong direction of the fold on the ONE path every current
        // client takes: the team wallet is optional and almost nobody sets one.
        // The 10 bps is carved out of the creator's 50, so with nobody to
        // delegate to the creator keeps the whole 50 and Sigma takes its own 60
        // — not 70. Pinned by ABSOLUTE VALUE on every leg, because a sum-only
        // invariant passed throughout the defect's life.
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, true, Referrer::None).unwrap();
        assert_eq!(f.creator, 5_000, "the creator keeps their FULL 50 bps leg");
        assert_eq!(f.referral, 0, "nobody to pay");
        assert_eq!(f.house, 6_000, "Sigma's own 60 bps, never 70");
        assert_eq!(f.lp, 2_000);
        check_invariants(&f);
    }

    #[test]
    fn unreferred_matches_the_default_model_and_leaves_house_identical() {
        // THE FOUNDER'S MODEL, ASSERTED AS ONE STATEMENT: on an unreferred
        // STANDARD trade the split is creator 50 / LP 20 / Sigma 60 of a 130
        // bps total, and Sigma's figure is IDENTICAL to the referred case. The
        // second half is the half that matters — it is what makes "Sigma's
        // portion is never touched" a property of the code rather than a claim,
        // in both directions: delegating must not cost Sigma and NOT delegating
        // must not pay Sigma extra.
        let s = fee_split(false, true);
        let leg = 1_000_000u64;
        let unreferred = compute_fees(leg, &s, true, Referrer::None).unwrap();
        let referred = compute_fees(leg, &s, true, Referrer::Payable).unwrap();

        // Unreferred: the default model, to the lamport.
        assert_eq!(unreferred.creator, bps_of(leg, 50).unwrap());
        assert_eq!(unreferred.lp, bps_of(leg, 20).unwrap());
        assert_eq!(unreferred.house, bps_of(leg, 60).unwrap());
        assert_eq!(unreferred.referral, 0);
        assert_eq!(unreferred.total, bps_of(leg, 130).unwrap());

        // Referred: the 10 bps moves OUT OF THE CREATOR'S LEG and nowhere else.
        assert_eq!(referred.creator, bps_of(leg, 40).unwrap());
        assert_eq!(referred.referral, bps_of(leg, 10).unwrap());
        assert_eq!(
            referred.creator + referred.referral,
            unreferred.creator,
            "the creator's leg is conserved: 40 + 10 delegated == 50 kept"
        );

        // Sigma and the LPs cannot tell the two cases apart.
        assert_eq!(referred.house, unreferred.house, "Sigma's leg is untouched by delegation");
        assert_eq!(referred.lp, unreferred.lp);
        assert_eq!(referred.total, unreferred.total, "the trader pays 1.30% either way");
        check_invariants(&unreferred);
        check_invariants(&referred);
    }

    #[test]
    fn self_referral_and_unreferred_are_identical_splits() {
        // Both fold to the creator now, so they must produce byte-identical
        // amounts. Kept as its own test because the two variants remain
        // DISTINCT facts about the trade — if a later change gives one of them
        // a different destination, this is the test that says so out loud
        // rather than letting the pair drift apart silently.
        let s = fee_split(false, true);
        let a = compute_fees(1_000_000, &s, true, Referrer::None).unwrap();
        let b = compute_fees(1_000_000, &s, true, Referrer::SelfReferral).unwrap();
        assert_eq!((a.creator, a.referral, a.house, a.lp), (b.creator, b.referral, b.house, b.lp));
    }

    #[test]
    fn tier2_creatorless_pool_still_sweeps_the_slice_to_house() {
        // THE EXCEPTION, AND IT MUST SURVIVE THE FOLD FIX. A permissionless
        // Tier 2 pool is created with `creator = Pubkey::default()`
        // (has_creator false), so there is no creator to fold to and the slice
        // must keep going to House. Asserted for EVERY referrer state,
        // including Payable: with no creator leg there is nothing for a team
        // wallet to be carved out of, so even a real payable wallet is paid
        // nothing here.
        let s = fee_split(false, false); // Tier 2: 0 / 20 / 50 / 0
        for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
            let f = compute_fees(1_000_000, &s, false, rk).unwrap();
            assert_eq!(f.creator, 0, "{rk:?}: no creator exists");
            assert_eq!(f.referral, 0, "{rk:?}: nothing to carve a referral out of");
            assert_eq!(f.house, 7_000, "{rk:?}: the whole 0.70% sweeps to House");
            assert_eq!(f.lp, 0, "{rk:?}: Tier 2 has no LP leg");
            assert_eq!(f.total, 7_000);
            check_invariants(&f);
        }
        // And a STANDARD (graduated) pool that somehow has no creator behaves
        // the same way — the sweep is keyed on `has_creator`, not on the tier.
        let std = fee_split(false, true);
        let f = compute_fees(1_000_000, &std, false, Referrer::None).unwrap();
        assert_eq!((f.creator, f.referral), (0, 0));
        assert_eq!(f.house, 11_000); // 6_000 + (4_000 + 1_000)
        check_invariants(&f);
    }

    #[test]
    fn house_equals_its_own_constant_in_every_state_that_has_a_creator() {
        // The invariant the defect violated, stated directly and swept across
        // all three tiers and all three referrer states: wherever a creator
        // exists, House is EXACTLY `split.house` of the leg. Sigma never gains
        // from a fold. Only `!has_creator` may exceed it, and that case is
        // pinned by the test above.
        let leg = 1_000_000u64;
        for (large, graduated) in [(false, true), (true, true), (false, false)] {
            let s = fee_split(large, graduated);
            let want = bps_of(leg, s.house).unwrap();
            for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
                let f = compute_fees(leg, &s, true, rk).unwrap();
                assert_eq!(
                    f.house, want,
                    "large={large} graduated={graduated} {rk:?}: House must equal its own constant"
                );
                // And the creator's leg + whatever was delegated out of it is
                // always the whole creator leg — conserved, never shared.
                assert_eq!(f.creator + f.referral, bps_of(leg, s.creator + s.referral).unwrap());
                check_invariants(&f);
            }
        }
    }

    #[test]
    fn self_referral_folds_to_creator() {
        // The trader passed their OWN address. The 10 bps was carved out of the
        // creator's leg, so it returns there — NOT to House. That distinction
        // is the whole reason `Referrer` is an enum: under the old model both
        // this and "no referrer" went to House, and collapsing them now would
        // quietly move 10 bps of the creator's money to Sigma on every trade a
        // trader self-refers. House must be untouched at 6_000.
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, true, Referrer::SelfReferral).unwrap();
        assert_eq!(f.creator, 5_000); // 4_000 + the 1_000 it funded
        assert_eq!(f.referral, 0);
        assert_eq!(f.house, 6_000); // Sigma's leg, whole — no windfall
        assert_eq!(f.lp, 2_000);
        check_invariants(&f);
    }

    #[test]
    fn self_referral_with_no_creator_goes_to_house() {
        // The case the FOLD ORDER exists for. Step 1 returns the referral to
        // the creator's leg (4_000 + 1_000 = 5_000); step 3 then finds there is
        // no creator and sweeps the whole thing to House (6_000 + 5_000).
        // Reverse those two steps and this credits 5_000 to a creator account
        // that does not exist. Derived from its own inputs — it shares the
        // 11_000 figure with two other tests by three different routes.
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, false, Referrer::SelfReferral).unwrap();
        assert_eq!(f.creator, 0);
        assert_eq!(f.referral, 0);
        assert_eq!(f.house, 11_000); // 6000 + (4000 + 1000)
        assert_eq!(f.lp, 2_000);
        check_invariants(&f);
    }

    #[test]
    fn gold_hour_waives_the_creators_own_leg_only() {
        // The hour rule COMPOSED with the referrer folds. Each was pinned on
        // its own and the two were never put together, which is how a
        // self-referral came to be waived 50 bps inside the hour where every
        // other referrer state was waived 40: compute_fees folds the 10 bps
        // into `creator` first, and the hour used to waive the whole of
        // `creator`. Spec §3 pins the DEX's waived leg to STD_CREATOR_FEE_BPS
        // with the referral unchanged, so the trader's cost inside the hour
        // must be the same in all three states — self-referral buys nothing.
        let s = fee_split(false, true);
        let leg = 1_000_000u64;
        for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
            let f = compute_fees(leg, &s, true, rk).unwrap();
            let waived = gold_hour_waiver(&f, leg, &s).unwrap();
            assert_eq!(waived, 4_000, "{rk:?}: the hour waives STD_CREATOR_FEE_BPS, whoever the referrer is");
            let to_vault = f.creator - waived;
            match rk {
                // 4_000 + 1_000 folded; the 1_000 is the undelegated slice and
                // still reaches the holders, as it does outside the hour.
                //
                // ⚠️ `None` MOVED INTO THIS ARM WITH THE FOLD FIX. It used to
                // land `to_vault == 0` because the slice went to House; now it
                // folds to the creator, and on a Gold pool the creator's leg
                // belongs to the HOLDERS. So the 10 bps goes to the vault
                // instead of to Sigma. The trader's cost is unchanged (the
                // `f.total - waived` assert below is the same 9_000 in all
                // three states), which is the property the hour has to keep.
                Referrer::SelfReferral | Referrer::None => {
                    assert_eq!(to_vault, 1_000, "{rk:?}: the undelegated slice still reaches the vault")
                }
                // A real team wallet is paid its 1_000 directly; the creator
                // leg is exactly the 4_000 the hour waives.
                Referrer::Payable => {
                    assert_eq!(to_vault, 0);
                    assert_eq!(f.referral, 1_000);
                }
            }
            // Sigma's leg is its own constant inside the hour too — the hour
            // waives the CREATOR's money, never Sigma's, and never pays Sigma
            // a slice it failed to deliver to a team wallet.
            assert_eq!(f.house, 6_000, "{rk:?}: Sigma's 60 bps, untouched by the hour");
            assert_eq!(f.total - waived, 9_000, "{rk:?}: 130 − 40 bps, the same in every referrer state");
            check_invariants(&f);
        }
        // No creator: the leg was swept to House, so there is nothing to
        // waive — the cap at `fees.creator` is what keeps this at 0.
        let f = compute_fees(leg, &s, false, Referrer::SelfReferral).unwrap();
        assert_eq!(gold_hour_waiver(&f, leg, &s).unwrap(), 0, "capped at fees.creator");
        // LARGE tier: the referral is 0 bps, so `creator` IS the own leg and
        // the waiver equals it exactly (5 bps of the leg).
        let l = fee_split(true, true);
        let f = compute_fees(leg, &l, true, Referrer::SelfReferral).unwrap();
        assert_eq!(f.creator, 500);
        assert_eq!(gold_hour_waiver(&f, leg, &l).unwrap(), f.creator);
    }

    // Rent-min for a 0-data System account is ~890_880 lamports; use a round
    // value above the test fees (1_000 referral / 4_000 creator) as the threshold.
    const TEST_RENT_MIN: u64 = 890_880;

    #[test]
    fn fold_sub_rent_referral_to_house() {
        // Referrer wallet would be left sub-rent by the credit → referral folds to
        // House; a funded creator is untouched. Total preserved (invariant holds).
        let s = fee_split(false, true);
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        fold_sub_rent_fees(&mut f, Some(1_000_000_000), Some(0), TEST_RENT_MIN).unwrap();
        assert_eq!(f.referral, 0);
        assert_eq!(f.creator, 4_000); // funded → kept
        assert_eq!(f.house, 7_000); // 6000 + 1000
        assert_eq!(f.lp, 2_000); // LP never touched
        check_invariants(&f);
    }

    #[test]
    fn fold_sub_rent_noop_when_recipients_funded() {
        // Both recipients already rent-exempt → nothing folds.
        let s = fee_split(false, true);
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        fold_sub_rent_fees(&mut f, Some(1_000_000_000), Some(1_000_000_000), TEST_RENT_MIN).unwrap();
        assert_eq!(f.creator, 4_000);
        assert_eq!(f.referral, 1_000);
        assert_eq!(f.house, 6_000);
        check_invariants(&f);
    }

    #[test]
    fn fold_sub_rent_both_to_house() {
        // Both recipients fresh/0-balance → both fold; pool/output math (total) intact.
        let s = fee_split(false, true);
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable).unwrap();
        fold_sub_rent_fees(&mut f, Some(0), Some(0), TEST_RENT_MIN).unwrap();
        assert_eq!(f.creator, 0);
        assert_eq!(f.referral, 0);
        // Derived from THIS path's own inputs. Both recipients were payable at
        // compute_fees time, so nothing folded there: house starts at 6_000.
        // Then the rent folder runs — unfunded creator first (6_000 + 4_000 =
        // 10_000), then unfunded referrer onto that (+ 1_000). This is the RENT
        // path; fold_both_into_house reaches the same 11_000 by a different
        // route entirely, and the two are deliberately not cross-referenced.
        assert_eq!(f.house, 11_000);
        assert_eq!(f.lp, 2_000);
        check_invariants(&f);
    }

    #[test]
    fn fold_both_into_house() {
        let s = fee_split(false, true);
        let f = compute_fees(1_000_000, &s, false, Referrer::None).unwrap();
        assert_eq!(f.creator, 0);
        assert_eq!(f.referral, 0);
        // Same 11_000 as the sub-rent case, reached a DIFFERENT way and derived
        // here from its own inputs: no team wallet returns the 1_000 to the
        // creator's leg first (4_000 + 1_000 = 5_000), then step 2 finds no
        // creator and sweeps the whole leg into House (6_000 + 5_000). The
        // rent path reaches 11_000 by folding onto House twice instead.
        // Matching totals by different routes is exactly where a transcription
        // slip hides a routing bug.
        assert_eq!(f.house, 11_000); // 6000 + (4000 + 1000)
        assert_eq!(f.lp, 2_000);
        check_invariants(&f);
    }

    #[test]
    fn rounding_remainder_goes_to_lp_and_invariant_holds() {
        // Odd amounts where every sub-share floors — the LP must absorb the
        // remainder so the four shares still sum to `total`.
        for amount in [1u64, 7, 333, 999, 12_345, 1_000_001, 999_999_999] {
            for &large in &[false, true] {
                // `graduated` is swept as a fourth axis so TIER 2 gets the same
                // adversarial coverage as Tier 1 across every amount and fold
                // combination, rather than a single happy-path assertion.
                for &grad in &[false, true] {
                    for &hc in &[false, true] {
                        // ALL THREE referrer states, not two. Payable pays a
                        // third party while the other two return the slice to
                        // the creator, so a two-value sweep would leave the
                        // creator-return path unswept across every amount and
                        // tier — and that path is the one every live trade
                        // takes.
                        for &rk in
                            &[Referrer::Payable, Referrer::SelfReferral, Referrer::None]
                        {
                            let s = fee_split(large, grad);
                            let f = compute_fees(amount, &s, hc, rk).unwrap();
                            check_invariants(&f);
                            // total is exactly floor(amount * total_bps / 1e4)
                            let expect_total =
                                ((amount as u128) * (s.total as u128) / 10_000) as u64;
                            assert_eq!(
                                f.total, expect_total,
                                "total for amount={amount} large={large} grad={grad}"
                            );
                            // Folds zero the right legs.
                            if !hc {
                                assert_eq!(f.creator, 0);
                                // No creator means no leg for the referral to
                                // be carved from, so it folds too — whatever
                                // the referrer state was.
                                assert_eq!(f.referral, 0);
                            }
                            if rk != Referrer::Payable {
                                assert_eq!(f.referral, 0);
                            }
                            // SIGMA NEVER GAINS FROM A FOLD. Swept here across
                            // every amount, tier and referrer state rather
                            // than at one round number, because the defect
                            // this guards was a routing error that a
                            // sum-only invariant could not see: wherever a
                            // creator exists, House is exactly its own
                            // constant, and the creator's leg (kept plus
                            // delegated) is exactly its own.
                            if hc {
                                let want_house =
                                    ((amount as u128) * (s.house as u128) / 10_000) as u64;
                                assert_eq!(
                                    f.house, want_house,
                                    "house for amount={amount} large={large} grad={grad} {rk:?}"
                                );
                                let want_creator_leg = ((amount as u128)
                                    * ((s.creator + s.referral) as u128)
                                    / 10_000)
                                    as u64;
                                // Floored independently, so the two legs can
                                // sum to one lamport less than the combined
                                // bps floor — never more, and never less than
                                // that by more than the single rounding step.
                                let got_creator_leg = f.creator + f.referral;
                                assert!(
                                    got_creator_leg <= want_creator_leg
                                        && want_creator_leg - got_creator_leg <= 1,
                                    "creator leg for amount={amount} large={large} grad={grad} {rk:?}: got {got_creator_leg}, want {want_creator_leg}"
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn dust_amounts_collect_nothing() {
        // Below the smallest collectable unit, all fees floor to zero.
        let s = fee_split(false, true);
        let f = compute_fees(50, &s, true, Referrer::Payable).unwrap();
        assert_eq!(f.total, 0);
        check_invariants(&f);
    }

    /// The trader-facing output of `swap` (amount_out for BUY, trader_net for
    /// SELL) computed with the EXACT building blocks `swap` uses. Printed so a
    /// TS script (scripts/dex-quote-xcheck.ts) can diff the client quote math
    /// against these same vectors — a cross-language equivalence proof.
    /// Run: cargo test -p sigma-dex --lib swap_output_vectors -- --nocapture
    #[test]
    fn swap_output_vectors() {
        let vectors: [(u64, u64, u64, bool); 5] = [
            (100_000_000_000, 1_000_000_000_000, 1_000_000_000, false),
            (100_000_000_000, 1_000_000_000_000, 5_000_000_000, true),
            (250_000_000_000, 3_141_592_653_589, 777_777_777, false),
            (10_000_000_000, 1_000_000_000_000, 333, false),
            (999_999_999_999, 123_456_789_012, 49, true),
        ];
        for (sol_res, tok_res, amount, large) in vectors {
            let split = fee_split(large, true);
            // BUY: exactly lib.rs:311-313 (creator/referrer don't affect total).
            let fees_b = compute_fees(amount, &split, true, Referrer::Payable).unwrap();
            let principal = amount - fees_b.total;
            let buy_out = math::swap_out(sol_res, tok_res, principal, 0).unwrap();
            // SELL: exactly lib.rs:355-358.
            let og = math::swap_out(tok_res, sol_res, amount, 0).unwrap();
            let fees_s = compute_fees(og, &split, true, Referrer::Payable).unwrap();
            let sell_net = og - fees_s.total;
            println!(
                "VEC {} {} {} {} BUY {} SELL {}",
                sol_res, tok_res, amount, large, buy_out, sell_net
            );
        }
    }

    /* ── reject_hazardous_mint_extensions: the perimeter in bytes ───────────
     *
     * Synthetic Token-2022 mint buffers, no validator. The one mutation that
     * matters: drop the `authority.is_none()` clause from the guard and
     * `guard_refuses_paperhands_with_live_authority` goes red — a hook that
     * can be repointed after the pool is live is the hazard the docblock
     * names, whoever its program is today.
     */
    use anchor_lang::solana_program::{program_option::COption, program_pack::Pack};
    use anchor_spl::token_interface::spl_token_2022::{
        self,
        extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensionsMut, StateWithExtensionsMut},
        state::Mint as Mint2022,
    };

    fn bare_mint() -> Mint2022 {
        Mint2022 {
            mint_authority: COption::None,
            supply: 0,
            decimals: 6,
            is_initialized: true,
            freeze_authority: COption::None,
        }
    }

    /// A Token-2022 mint with exactly `exts`; `hook` fills the TransferHook
    /// as (program, authority).
    fn mint_buf(exts: &[ExtensionType], hook: Option<(Pubkey, Option<Pubkey>)>) -> Vec<u8> {
        let len = ExtensionType::try_calculate_account_len::<Mint2022>(exts).unwrap();
        let mut buf = vec![0u8; len];
        {
            let mut st = StateWithExtensionsMut::<Mint2022>::unpack_uninitialized(&mut buf).unwrap();
            for e in exts {
                match e {
                    ExtensionType::TransferHook => {
                        let (pid, auth) = hook.expect("a hook extension needs its fields");
                        let h = st.init_extension::<TransferHook>(true).unwrap();
                        h.program_id = Some(pid).try_into().unwrap();
                        h.authority = auth.try_into().unwrap();
                    }
                    ExtensionType::TransferFeeConfig => {
                        st.init_extension::<TransferFeeConfig>(true).unwrap();
                    }
                    other => unreachable!("not built here: {other:?}"),
                }
            }
            st.base = bare_mint();
            st.pack_base();
            st.init_account_type().unwrap();
        }
        buf
    }

    fn guard(owner: &Pubkey, buf: &mut [u8]) -> Result<()> {
        let key = Pubkey::new_unique();
        let mut lamports = 1u64;
        let ai = AccountInfo::new(&key, false, false, &mut lamports, buf, owner, false, 0);
        reject_hazardous_mint_extensions(&ai)
    }

    fn code(r: Result<()>) -> Option<u32> {
        match r {
            Ok(()) => None,
            Err(Error::AnchorError(e)) => Some(e.error_code_number),
            Err(e) => panic!("not an Anchor error: {e:?}"),
        }
    }

    const HOOK: u32 = 6000 + DexError::MintHasTransferHook as u32;
    const FEE: u32 = 6000 + DexError::MintHasTransferFee as u32;

    #[test]
    fn guard_legacy_mint_passes() {
        let mut b = vec![0u8; Mint2022::LEN];
        Mint2022::pack(bare_mint(), &mut b).unwrap();
        assert!(guard(&anchor_spl::token::ID, &mut b).is_ok());
    }

    #[test]
    fn guard_bare_token2022_passes() {
        let mut b = mint_buf(&[], None);
        assert!(guard(&spl_token_2022::ID, &mut b).is_ok());
    }

    #[test]
    fn guard_admits_paperhands_with_burned_authority() {
        let mut b = mint_buf(&[ExtensionType::TransferHook], Some((PAPERHANDS_PROGRAM_ID, None)));
        assert!(guard(&spl_token_2022::ID, &mut b).is_ok(), "Sigma's own hook, unrepointable");
    }

    #[test]
    fn guard_refuses_paperhands_with_live_authority() {
        let mut b = mint_buf(
            &[ExtensionType::TransferHook],
            Some((PAPERHANDS_PROGRAM_ID, Some(Pubkey::new_unique()))),
        );
        assert_eq!(code(guard(&spl_token_2022::ID, &mut b)), Some(HOOK), "right program, but it could be repointed");
    }

    #[test]
    fn guard_refuses_foreign_hook() {
        let mut b = mint_buf(&[ExtensionType::TransferHook], Some((Pubkey::new_unique(), None)));
        assert_eq!(code(guard(&spl_token_2022::ID, &mut b)), Some(HOOK));
    }

    #[test]
    fn guard_refuses_transfer_fee() {
        let mut b = mint_buf(&[ExtensionType::TransferFeeConfig], None);
        assert_eq!(code(guard(&spl_token_2022::ID, &mut b)), Some(FEE));
    }

    /* ── Gold (spec §3): the second admitted hook, and the pieces the DEX
     *    reads without a crate dependency ────────────────────────────────── */

    #[test]
    fn guard_admits_gold_with_burned_authority() {
        let mut b = mint_buf(&[ExtensionType::TransferHook], Some((GOLD_PROGRAM_ID, None)));
        assert!(guard(&spl_token_2022::ID, &mut b).is_ok(), "Sigma's gold hook, unrepointable");
    }

    #[test]
    fn guard_refuses_gold_with_live_authority() {
        let mut b = mint_buf(
            &[ExtensionType::TransferHook],
            Some((GOLD_PROGRAM_ID, Some(Pubkey::new_unique()))),
        );
        assert_eq!(code(guard(&spl_token_2022::ID, &mut b)), Some(HOOK), "right program, but it could be repointed");
    }

    #[test]
    fn guard_still_refuses_a_gold_mint_that_also_carries_a_transfer_fee() {
        let mut b = mint_buf(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((GOLD_PROGRAM_ID, None)),
        );
        assert_eq!(code(guard(&spl_token_2022::ID, &mut b)), Some(FEE), "the fee arm is checked whatever the hook is");
    }

    #[test]
    fn mint_hooked_by_gold_reads_the_hook_and_nothing_else() {
        let key = Pubkey::new_unique();
        let mut lamports = 1u64;
        let mut hooked = |buf: &mut [u8], owner: &Pubkey| -> bool {
            let ai = AccountInfo::new(&key, false, false, &mut lamports, buf, owner, false, 0);
            mint_hooked_by_gold(&ai).unwrap()
        };
        let mut gold = mint_buf(&[ExtensionType::TransferHook], Some((GOLD_PROGRAM_ID, None)));
        assert!(hooked(&mut gold, &spl_token_2022::ID));
        let mut live = mint_buf(&[ExtensionType::TransferHook], Some((GOLD_PROGRAM_ID, Some(Pubkey::new_unique()))));
        assert!(!hooked(&mut live, &spl_token_2022::ID), "a live authority is not Gold");
        let mut ph = mint_buf(&[ExtensionType::TransferHook], Some((PAPERHANDS_PROGRAM_ID, None)));
        assert!(!hooked(&mut ph, &spl_token_2022::ID), "paper-hands is not Gold");
        let mut bare = mint_buf(&[], None);
        assert!(!hooked(&mut bare, &spl_token_2022::ID));
        let mut legacy = vec![0u8; Mint2022::LEN];
        Mint2022::pack(bare_mint(), &mut legacy).unwrap();
        assert!(!hooked(&mut legacy, &anchor_spl::token::ID), "a legacy mint has no extensions");
    }

    /// The same vectors sigma-gold's math.rs pins; scripts/verify-gold.ts
    /// asserts the two functions agree on them as text, this asserts the
    /// DEX's copy behaves.
    #[test]
    fn gold_hour_window_is_half_open_and_wraps() {
        let t0: i64 = 1_700_000_000;
        let day_start = t0 - (t0 % 86_400);
        let nine = day_start + 9 * 3_600;
        assert!(is_gold_hour(nine, 9));
        assert!(is_gold_hour(nine + 3_599, 9));
        assert!(!is_gold_hour(nine + 3_600, 9));
        assert!(!is_gold_hour(nine - 1, 9));
        assert!(is_gold_hour(day_start + 23 * 3_600 + 3_599, 23));
        assert!(!is_gold_hour(day_start + 24 * 3_600, 23));
        assert!(is_gold_hour(day_start + 24 * 3_600, 0));
        assert!(is_gold_hour(day_start - 1, 23));
        assert!(!is_gold_hour(t0, 24), "an out-of-range hour never fires");
        assert!(is_gold_hour(-1, 23), "rem_euclid, not a panic, on a pre-epoch clock");
    }

    #[test]
    fn gold_config_discriminator_is_anchors() {
        let h = anchor_lang::solana_program::hash::hash(b"account:GoldConfig");
        assert_eq!(&h.to_bytes()[..8], &GOLD_CONFIG_DISCRIMINATOR);
    }

    /// A GoldConfig buffer laid out by hand in spec §3's field order; the
    /// offsets the DEX reads must land on the right bytes. (The IDL-level
    /// pin of the same offsets is scripts/verify-gold.ts.)
    fn gold_config_buf(mint: &Pubkey, hour: u8, bump: u8, vault_bump: u8) -> Vec<u8> {
        let mut b = Vec::with_capacity(GOLD_CONFIG_LEN);
        b.extend_from_slice(&GOLD_CONFIG_DISCRIMINATOR); // 0..8
        b.extend_from_slice(&mint.to_bytes()); // 8..40 mint
        b.extend_from_slice(&Pubkey::new_unique().to_bytes()); // 40..72 creator
        b.push(hour); // 72 hour_utc
        b.extend_from_slice(&[0u8; 32]); // 73..105 quote_mint (zero key = lamports)
        b.extend_from_slice(&[0u8; 16]); // 105..121 acc_per_share
        b.extend_from_slice(&[0u8; 8]); // 121..129 eligible_supply
        b.extend_from_slice(&[0u8; 8]); // 129..137 total_reflected
        b.extend_from_slice(&[0u8; 8]); // 137..145 accounted
        b.extend_from_slice(&[0u8; 4]); // 145..149 holders
        b.push(bump); // 149
        b.push(vault_bump); // 150
        assert_eq!(b.len(), GOLD_CONFIG_LEN);
        b
    }

    #[test]
    fn read_gold_config_by_offset() {
        let mint = Pubkey::new_unique();
        let key = Pubkey::new_unique();
        let mut lamports = 1u64;
        let mut buf = gold_config_buf(&mint, 17, 254, 253);
        let ai = AccountInfo::new(&key, false, false, &mut lamports, &mut buf, &GOLD_PROGRAM_ID, false, 0);
        assert_eq!(read_gold_config(&ai, &mint).unwrap(), Some((17, 254, 253)));
        assert_eq!(read_gold_config(&ai, &Pubkey::new_unique()).unwrap(), None, "another mint's config is not ours");
        let mut foreign = gold_config_buf(&mint, 17, 254, 253);
        let other_owner = Pubkey::new_unique();
        let ai2 = AccountInfo::new(&key, false, false, &mut lamports, &mut foreign, &other_owner, false, 0);
        assert_eq!(read_gold_config(&ai2, &mint).unwrap(), None, "not owned by the Gold program");
        let mut wrong_disc = gold_config_buf(&mint, 17, 254, 253);
        wrong_disc[0] ^= 1;
        let ai3 = AccountInfo::new(&key, false, false, &mut lamports, &mut wrong_disc, &GOLD_PROGRAM_ID, false, 0);
        assert_eq!(read_gold_config(&ai3, &mint).unwrap(), None, "a holder row or the validation account is not a config");
    }
}
