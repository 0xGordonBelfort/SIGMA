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
use anchor_spl::token::{
    self, Burn, Mint, MintTo, Token, TokenAccount, Transfer as SplTransfer,
};

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::DexError;
use events::*;
use state::*;

declare_id!("yF5dQ4Jh6zYZJG7Nfi6tfQJ1ohvSAqMzG4nXqdfvLfb"); // devnet deploy keypair

#[program]
pub mod sigma_dex {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        authority: Pubkey,
        default_fee_bps: u16,
    ) -> Result<()> {
        require!(default_fee_bps <= MAX_FEE_BPS, DexError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.authority = authority;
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
    ) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(v) = default_fee_bps {
            c.default_fee_bps = v;
        }
        if let Some(v) = paused {
            c.paused = v;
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
    pub fn add_liquidity(
        ctx: Context<ModifyLiquidity>,
        sol_in: u64,
        max_token_in: u64,
        min_lp_out: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DexError::Paused);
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
        // Token in: provider → pool token vault.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.user_token.to_account_info(),
                    to: ctx.accounts.pool_token.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            token_in,
        )?;
        // LP out: mint to provider (signed by pool).
        let mint_key = ctx.accounts.token_mint.key();
        let pool_seeds: &[&[u8]] = &[POOL_SEED, mint_key.as_ref(), &[ctx.accounts.pool.bump]];
        token::mint_to(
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
        let minted = if lp_supply == 0 { lp_out + MIN_LIQUIDITY_LOCK } else { lp_out };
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
    pub fn remove_liquidity(
        ctx: Context<ModifyLiquidity>,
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
        token::burn(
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
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SplTransfer {
                    from: ctx.accounts.pool_token.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.pool.to_account_info(),
                },
                &[pool_seeds],
            ),
            token_out,
        )?;
        // SOL out: pool PDA → provider (direct lamport debit).
        debit_pool(&ctx.accounts.pool, &ctx.accounts.user.to_account_info(), sol_out)?;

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

    /// Constant-product swap. `sol_to_token`: true = pay SOL get token; false =
    /// pay token get SOL.
    pub fn swap(
        ctx: Context<Swap>,
        amount_in: u64,
        min_out: u64,
        sol_to_token: bool,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, DexError::Paused);
        require!(amount_in > 0, DexError::ZeroAmount);
        let (sol_res, token_res, fee_bps) = {
            let p = &ctx.accounts.pool;
            (p.sol_reserves, p.token_reserves, p.fee_bps)
        };
        require!(sol_res > 0 && token_res > 0, DexError::EmptyPool);

        let mint_key = ctx.accounts.token_mint.key();
        let pool_seeds: &[&[u8]] = &[POOL_SEED, mint_key.as_ref(), &[ctx.accounts.pool.bump]];

        let amount_out = if sol_to_token {
            let out = math::swap_out(sol_res, token_res, amount_in, fee_bps)?;
            require!(out >= min_out && out < token_res, DexError::SlippageExceeded);
            // SOL in → pool; token out → user.
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.user.to_account_info(),
                        to: ctx.accounts.pool.to_account_info(),
                    },
                ),
                amount_in,
            )?;
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    SplTransfer {
                        from: ctx.accounts.pool_token.to_account_info(),
                        to: ctx.accounts.user_token.to_account_info(),
                        authority: ctx.accounts.pool.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                out,
            )?;
            let p = &mut ctx.accounts.pool;
            p.sol_reserves = p.sol_reserves.checked_add(amount_in).ok_or(DexError::MathOverflow)?;
            p.token_reserves = p.token_reserves.checked_sub(out).ok_or(DexError::MathOverflow)?;
            out
        } else {
            let out = math::swap_out(token_res, sol_res, amount_in, fee_bps)?;
            require!(out >= min_out && out < sol_res, DexError::SlippageExceeded);
            // Token in → pool; SOL out → user.
            token::transfer(
                CpiContext::new(
                    ctx.accounts.token_program.to_account_info(),
                    SplTransfer {
                        from: ctx.accounts.user_token.to_account_info(),
                        to: ctx.accounts.pool_token.to_account_info(),
                        authority: ctx.accounts.user.to_account_info(),
                    },
                ),
                amount_in,
            )?;
            debit_pool(&ctx.accounts.pool, &ctx.accounts.user.to_account_info(), out)?;
            let p = &mut ctx.accounts.pool;
            p.token_reserves = p.token_reserves.checked_add(amount_in).ok_or(DexError::MathOverflow)?;
            p.sol_reserves = p.sol_reserves.checked_sub(out).ok_or(DexError::MathOverflow)?;
            out
        };

        let p = &ctx.accounts.pool;
        emit!(SwapEvent {
            pool: p.key(),
            trader: ctx.accounts.user.key(),
            sol_to_token,
            amount_in,
            amount_out,
            sol_reserves: p.sol_reserves,
            token_reserves: p.token_reserves,
        });
        Ok(())
    }

    /// Seed a pool from a launchpad graduation. The caller (the launchpad) has
    /// ALREADY moved `sol_amount` lamports onto the pool PDA and `token_amount`
    /// tokens into the pool vault; this snapshots them as the reserves and
    /// permanently LOCKS the liquidity (sets lp_supply but mints no withdrawable
    /// LP, pump.fun-style). One-shot.
    ///
    /// AUDITOR: restrict the caller to the launchpad program id (e.g. via the
    /// instructions sysvar or a configured migrate authority) before mainnet —
    /// today any signer who pre-funds the pool could seed it.
    pub fn seed_pool(ctx: Context<SeedPool>, sol_amount: u64, token_amount: u64) -> Result<()> {
        let p = &ctx.accounts.pool;
        require!(!p.graduated, DexError::PoolExists);
        require!(sol_amount > 0 && token_amount > 0, DexError::ZeroAmount);
        // Funds must already be in the pool.
        require!(ctx.accounts.pool_token.amount >= token_amount, DexError::InsufficientLiquidity);
        require!(
            ctx.accounts.pool.to_account_info().lamports() >= sol_amount,
            DexError::InsufficientLiquidity
        );
        let lp = math::integer_sqrt((sol_amount as u128).checked_mul(token_amount as u128).ok_or(DexError::MathOverflow)?);
        let lp = u64::try_from(lp).map_err(|_| DexError::MathOverflow)?;

        let p = &mut ctx.accounts.pool;
        p.sol_reserves = sol_amount;
        p.token_reserves = token_amount;
        p.lp_supply = lp; // locked — no LP tokens minted to anyone
        p.graduated = true;
        emit!(LiquidityChanged {
            pool: p.key(),
            provider: ctx.accounts.authority.key(),
            is_add: true,
            sol_amount,
            token_amount,
            lp_amount: lp,
            lp_supply: lp,
        });
        Ok(())
    }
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
    **pi.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(DexError::MathOverflow)?;
    Ok(())
}

/* ── Accounts ───────────────────────────────────────────────────────────── */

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
    pub token_mint: Account<'info, Mint>,
    /// LP mint — authority = pool PDA.
    #[account(
        init,
        payer = payer,
        seeds = [LP_MINT_SEED, token_mint.key().as_ref()],
        bump,
        mint::decimals = LP_DECIMALS,
        mint::authority = pool,
    )]
    pub lp_mint: Account<'info, Mint>,
    /// Pool token vault — ATA owned by the pool PDA.
    #[account(
        init,
        payer = payer,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ModifyLiquidity<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [POOL_SEED, token_mint.key().as_ref()], bump = pool.bump)]
    pub pool: Account<'info, Pool>,
    pub token_mint: Account<'info, Mint>,
    #[account(mut, seeds = [LP_MINT_SEED, token_mint.key().as_ref()], bump)]
    pub lp_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user,
    )]
    pub user_lp: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Swap<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [POOL_SEED, token_mint.key().as_ref()], bump = pool.bump)]
    pub pool: Account<'info, Pool>,
    pub token_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub user_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SeedPool<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [POOL_SEED, token_mint.key().as_ref()], bump = pool.bump)]
    pub pool: Account<'info, Pool>,
    pub token_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = token_mint,
        associated_token::authority = pool,
    )]
    pub pool_token: Account<'info, TokenAccount>,
    /// The migrator (the launchpad's market PDA, signing via CPI seeds).
    pub authority: Signer<'info>,
}
