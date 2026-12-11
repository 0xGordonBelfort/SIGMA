//! Sigma Zero Capital — the creator's grant on a Zero Capital launch
//! (docs/zero-capital-launch-2026-11-06.md, §8 "FINALIZED").
//!
//! A Zero Capital launch is the Gold Standard create plus one extra mint-to:
//! on top of the one-billion curve supply the launchpad mints exactly three
//! percent of curve + grant — 30,927,835.05… tokens, one constant — for the
//! creator, who puts no SOL in. The curve math never sees the grant; with no
//! marketing bucket the curve's billion is 97.000% of the final supply
//! instead of all of it (a bucket dilutes both; the grant does not move with
//! that slider). This program
//! holds what the launchpad cannot: the grant's record, its vault, and the
//! rule for when it is liquid.
//!
//! ── WHY THE GRANT IS NOT MINTED TO THE CREATOR'S WALLET ──
//!   The founder's rule: frozen until a $30K market cap (raised from $10K on
//!   2026-11-08), then liquid. A launch
//!   opens near $3K FDV, and a Token-2022 mint with no freeze authority has
//!   nothing that can hold tokens still in someone's ATA. So the launchpad
//!   mints the grant into `["zerocap_vault", mint]`, whose authority is the
//!   grant PDA, and the creator `claim`s it once the curve's FDV crosses the
//!   unlock — or the market has graduated, which is far past it.
//!
//! ── WHY THE THRESHOLD IS A PROGRAM FACT ──
//!   There is no SOL/USD rate on chain. A creator-supplied threshold would let
//!   a hand-built create stamp a one-lamport unlock. `ZeroCapConfig` carries
//!   the lamport figure, tuned by Sigma's authority as SOL moves, and
//!   `record_grant` COPIES it into the grant: a later retune never moves an
//!   existing launch's unlock in either direction. The create keeps exactly
//!   the eleven arguments of `create_launch_split_v2`.
//!
//! ── WHY `record_grant` IS CPI-ONLY ──
//!   The grant must be minted by the market PDA between the curve mint and the
//!   revoke, inside the launchpad's create body — there is no other moment at
//!   which anything can mint. So the record is written by the same signer, the
//!   way sigma-gold's `initialize` is: `market` must be the PDA signing under
//!   the pinned `LAUNCHPAD_PROGRAM_ID`. Order matters as it did for the
//!   marketing bucket: `record_grant` runs BEFORE the grant's mint-to because
//!   it creates the vault the launchpad mints into, and it requires the mint
//!   authority to still be the market so a grant can only be recorded for a
//!   mint the create is about to fill.
//!
//! ── WHAT THE UNLOCK IS, AND IS NOT (founder change 2: SUSTAINED, not spot) ──
//!   A spot test — FDV at the instant of `claim` — is a fee, not a lock: on a
//!   constant-product curve the creator carries the price across the unlock
//!   with a buy, claims, and sells back in the SAME transaction for ≈1.3% of
//!   the ≈16 SOL round trip. So the rule is an optimistic hold: anyone `arm`s
//!   the grant while the FDV is at or above the unlock (stamping `armed_at`),
//!   anyone `challenge`s it while the FDV is below the challenge level
//!   (unlock less a band), which zeroes `armed_at`, and `claim` opens only
//!   when the FDV is at or above the unlock NOW and the window has elapsed
//!   since an un-challenged arm. The chain samples the price at arm, at each
//!   challenge and at claim — never continuously — so "sustained" means
//!   "nobody could show it fell". LIVENESS IS SIGMA'S: without a challenger
//!   during a dip the rule degrades to two spot reads a window apart, so the
//!   indexer runs a challenge crank off every launchpad Buy/Sell (the doc's
//!   tradeoff table). The window and band live on the config, are stamped
//!   per grant at `record_grant`, and the figures are seconds of validator
//!   wall time, not slots.
//!
//! ── WHY `claim` READS THE MARKET BY OFFSET ──
//!   The launchpad depends on this crate for the CPI, so this crate cannot
//!   depend on the launchpad. The DEX reads launchpad accounts the same way;
//!   the three offsets are pinned here and re-derived in the unit tests from
//!   the launchpad's field order.
//!
//! ── THE PAYOUT IS HOOKED ──
//!   Every launch mint carries the sigma-gold transfer hook, so the claim's
//!   transfer_checked needs the hook's extras appended — the launchpad's
//!   `transfer_launch_token` shape: Token-2022's on-chain helper resolves them
//!   from this instruction's REMAINING accounts. The vault's owner (the grant
//!   PDA) has no holder row and no paper-hands row; the hook tolerates both
//!   absent, so the grant moves untracked and untaxed, as the founder decided
//!   ("no paper-hands tax; that rule only measures marketing claims").

use anchor_lang::prelude::*;
use anchor_lang::solana_program::program_option::COption;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::ZeroCapError;
use events::*;
use state::*;

declare_id!("4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2"); // target/deploy/sigma_zerocap-keypair.json (2026-11-06)

#[program]
pub mod sigma_zerocap {
    use super::*;

    /// Sigma's authority opens the config with the first unlock threshold.
    /// Once: the PDA is a singleton and `init` refuses a second. Only the
    /// program's upgrade authority may be that first caller (see
    /// `InitializeConfig.program_data`).
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        unlock_fdv_lamports: u64,
        unlock_window_seconds: i64,
        challenge_band_bps: u16,
    ) -> Result<()> {
        check_rule(unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps)?;
        let c = &mut ctx.accounts.config;
        c.authority = ctx.accounts.authority.key();
        c.unlock_fdv_lamports = unlock_fdv_lamports;
        c.bump = ctx.bumps.config;
        c.unlock_window_seconds = unlock_window_seconds;
        c.challenge_band_bps = challenge_band_bps;
        emit!(ZeroCapUnlockSet { unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps });
        Ok(())
    }

    /// Retune the rule — the threshold as SOL moves, the window and the band
    /// as the founder dials them. Affects grants recorded from now on only —
    /// every existing grant keeps the values it was stamped with.
    pub fn set_unlock(
        ctx: Context<SetUnlock>,
        unlock_fdv_lamports: u64,
        unlock_window_seconds: i64,
        challenge_band_bps: u16,
    ) -> Result<()> {
        check_rule(unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps)?;
        let c = &mut ctx.accounts.config;
        c.unlock_fdv_lamports = unlock_fdv_lamports;
        c.unlock_window_seconds = unlock_window_seconds;
        c.challenge_band_bps = challenge_band_bps;
        emit!(ZeroCapUnlockSet { unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps });
        Ok(())
    }

    /// Hand the config to another key — the launchpad's `update_config` shape.
    /// The authority signs; the new key is not required to sign, so the
    /// authority can be moved to a multisig or a cold key that never signs a
    /// localnet transaction. A wrong key here is recoverable only by that key,
    /// so the caller sends the key it has already verified.
    pub fn set_authority(ctx: Context<SetAuthority>, new_authority: Pubkey) -> Result<()> {
        require!(new_authority != Pubkey::default(), ZeroCapError::Unauthorized);
        ctx.accounts.config.authority = new_authority;
        emit!(ZeroCapAuthoritySet { authority: new_authority });
        Ok(())
    }

    /// Told by the launchpad at creation (`create_launch_zerocap`), the market
    /// PDA signing, BEFORE the grant is minted: creates the grant row and the
    /// vault, stamps the unlock, the window and the band, and records
    /// `amount` — the figure the launchpad mints into the vault in the same
    /// instruction. The creator pays both accounts' rent through the CPI
    /// chain, as for Gold's config.
    pub fn record_grant(ctx: Context<RecordGrant>, amount: u64) -> Result<()> {
        require!(amount > 0, ZeroCapError::BadAmount);
        // The create has not revoked the authority yet — this runs between
        // "mint is fresh" and "mint TOTAL_SUPPLY". A mint already closed could
        // never receive the grant, so a record for it would be a lie.
        require!(
            ctx.accounts.mint.mint_authority == COption::Some(ctx.accounts.market.key()),
            ZeroCapError::MintAuthorityNotMarket
        );
        let config = &ctx.accounts.config;
        let unlock_fdv_lamports = config.unlock_fdv_lamports;
        let unlock_window_seconds = config.unlock_window_seconds;
        let challenge_band_bps = config.challenge_band_bps;
        // A config written by an older binary (zeros where the rule should
        // be) is refused here, never stamped into a grant that then has no
        // way to be claimed or no way to be challenged.
        check_rule(unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps)?;

        let g = &mut ctx.accounts.grant;
        g.mint = ctx.accounts.mint.key();
        g.creator = ctx.accounts.payer.key();
        g.amount = amount;
        g.unlock_fdv_lamports = unlock_fdv_lamports;
        g.granted_at = Clock::get()?.unix_timestamp;
        g.claimed_at = 0;
        g.bump = ctx.bumps.grant;
        g.vault_bump = ctx.bumps.vault;
        g.unlock_window_seconds = unlock_window_seconds;
        g.challenge_band_bps = challenge_band_bps;
        g.armed_at = 0;
        g.armed_fdv_lamports = 0;

        emit!(ZeroCapGranted {
            mint: g.mint,
            creator: g.creator,
            amount,
            unlock_fdv_lamports,
            unlock_window_seconds,
            challenge_band_bps,
        });
        Ok(())
    }

    /// Start the hold: anyone may, while the curve's FDV is at or above the
    /// unlock and the market is still Active. Permissionless and unpaid so a
    /// stranger's arm costs the creator nothing — `claim` re-reads the price
    /// anyway, so a clock started on a pump the creator did not choose only
    /// ever helps them. Named `caller` so the crank is attributable
    /// (`sweep_stalled_lp_reserve`'s shape). A refused arm writes nothing.
    pub fn arm(ctx: Context<Arm>) -> Result<()> {
        let grant = &ctx.accounts.grant;
        require!(grant.claimed_at == 0, ZeroCapError::AlreadyClaimed);
        let (virtual_sol, virtual_token, status) = read_curve(&ctx.accounts.market)?;
        require!(status == MARKET_STATUS_ACTIVE, ZeroCapError::MarketNotActive);
        require!(grant.armed_at == 0, ZeroCapError::AlreadyArmed);
        let fdv = math::fdv_lamports(ctx.accounts.mint.supply, virtual_sol, virtual_token)
            .ok_or(ZeroCapError::MathOverflow)?;
        require!(fdv >= grant.unlock_fdv_lamports, ZeroCapError::Locked);

        let now = Clock::get()?.unix_timestamp;
        let g = &mut ctx.accounts.grant;
        g.armed_at = now;
        g.armed_fdv_lamports = fdv;
        emit!(ZeroCapArmed { mint: g.mint, fdv_lamports: fdv, armed_at: now });
        Ok(())
    }

    /// Reset the hold: anyone may, while the curve's FDV is below the
    /// challenge level (the unlock less the grant's band) and the market is
    /// still Active. This is the crank's instruction — it runs off every
    /// launchpad Buy/Sell on an armed mint — but a holder who just sold can
    /// send it in the same transaction. A refused challenge writes nothing
    /// (a named error, no burnt state), so the crank can fire on every dip
    /// it sees without reading the grant first.
    pub fn challenge(ctx: Context<Arm>) -> Result<()> {
        let grant = &ctx.accounts.grant;
        require!(grant.claimed_at == 0, ZeroCapError::AlreadyClaimed);
        let (virtual_sol, virtual_token, status) = read_curve(&ctx.accounts.market)?;
        require!(status == MARKET_STATUS_ACTIVE, ZeroCapError::MarketNotActive);
        require!(grant.armed_at != 0, ZeroCapError::NotArmed);
        let fdv = math::fdv_lamports(ctx.accounts.mint.supply, virtual_sol, virtual_token)
            .ok_or(ZeroCapError::MathOverflow)?;
        let level = math::challenge_level(grant.unlock_fdv_lamports, grant.challenge_band_bps)
            .ok_or(ZeroCapError::MathOverflow)?;
        require!(fdv < level, ZeroCapError::NotBelowUnlock);

        let g = &mut ctx.accounts.grant;
        g.armed_at = 0;
        g.armed_fdv_lamports = 0;
        emit!(ZeroCapChallenged { mint: g.mint, fdv_lamports: fdv, challenge_level_lamports: level });
        Ok(())
    }

    /// The creator takes the grant, once, when it is liquid: the curve's FDV
    /// (mint.supply × virtual_sol / virtual_token) is at or above the stamped
    /// unlock NOW and the stamped window has elapsed since an un-challenged
    /// `arm` — or the market is no longer Active. The level at claim is the
    /// full unlock; the band only softens `challenge`. Moves the vault's
    /// WHOLE balance to the creator's ATA with a hooked transfer_checked
    /// signed by the grant PDA; the hook's extras ride in `remaining_accounts`.
    /// `armed_at` is left as it was: the record of the hold that paid out.
    pub fn claim<'info>(ctx: Context<'_, '_, 'info, 'info, Claim<'info>>) -> Result<()> {
        let grant = &ctx.accounts.grant;
        require!(grant.claimed_at == 0, ZeroCapError::AlreadyClaimed);

        let (virtual_sol, virtual_token, status) = read_curve(&ctx.accounts.market)?;
        let fdv = math::fdv_lamports(ctx.accounts.mint.supply, virtual_sol, virtual_token)
            .ok_or(ZeroCapError::MathOverflow)?;
        let now = Clock::get()?.unix_timestamp;
        match math::unlock_state(
            fdv,
            grant.unlock_fdv_lamports,
            status,
            grant.armed_at,
            now,
            grant.unlock_window_seconds,
        ) {
            math::UnlockState::Locked => return err!(ZeroCapError::Locked),
            math::UnlockState::NotArmed => return err!(ZeroCapError::NotArmed),
            math::UnlockState::WindowNotElapsed => return err!(ZeroCapError::WindowNotElapsed),
            math::UnlockState::Unlocked => {}
        }

        let amount = ctx.accounts.vault.amount;
        require!(amount > 0, ZeroCapError::NothingToClaim);

        let mint_key = ctx.accounts.mint.key();
        let bump = grant.bump;
        let seeds: &[&[u8]] = &[GRANT_SEED, mint_key.as_ref(), &[bump]];
        // The launchpad's `transfer_launch_token`, verbatim in shape: Token-2022's
        // on-chain helper appends the hook's accounts resolved from `extra`.
        anchor_spl::token_interface::spl_token_2022::onchain::invoke_transfer_checked(
            ctx.accounts.token_program.key,
            ctx.accounts.vault.to_account_info(),
            ctx.accounts.mint.to_account_info(),
            ctx.accounts.creator_token.to_account_info(),
            ctx.accounts.grant.to_account_info(),
            ctx.remaining_accounts,
            amount,
            ctx.accounts.mint.decimals,
            &[seeds],
        )?;

        let g = &mut ctx.accounts.grant;
        g.claimed_at = now;
        emit!(ZeroCapClaimed {
            mint: mint_key,
            creator: g.creator,
            amount,
        });
        Ok(())
    }
}

/// The rule's three checks, in the order the errors are named: unlock, then
/// window, then band. Shared by the two writers and by `record_grant`.
fn check_rule(unlock_fdv_lamports: u64, unlock_window_seconds: i64, challenge_band_bps: u16) -> Result<()> {
    require!(unlock_fdv_lamports > 0, ZeroCapError::BadUnlock);
    require!(
        (MIN_UNLOCK_WINDOW_SECONDS..=MAX_UNLOCK_WINDOW_SECONDS).contains(&unlock_window_seconds),
        ZeroCapError::BadWindow
    );
    require!(challenge_band_bps <= MAX_CHALLENGE_BAND_BPS, ZeroCapError::BadBand);
    debug_assert!(math::rule_in_range(unlock_window_seconds, challenge_band_bps));
    Ok(())
}

/// `(virtual_sol, virtual_token, status)` from the constrained Market slot.
fn read_curve(market: &UncheckedAccount<'_>) -> Result<(u64, u64, u8)> {
    let data = market.try_borrow_data()?;
    Ok(math::read_market_curve(&data).ok_or(ZeroCapError::BadMarket)?)
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + ZeroCapConfig::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, ZeroCapConfig>,
    pub system_program: Program<'info, System>,
    // ── ONLY THE UPGRADE AUTHORITY MAY CLAIM THIS CONFIG ──
    // Without this the singleton is claimable by whoever calls first after
    // the deploy: they name themselves `authority` and pick the unlock. That
    // is not a fee stream, as the launchpad's Config is, but it sits on the
    // value path of EVERY Zero Capital launch — `record_grant` stamps
    // `unlock_fdv_lamports` into each grant and the launchpad refuses the
    // create until this account exists — so a one-lamport unlock would void
    // the F2 freeze for every launch, forever, and `set_unlock` is `has_one =
    // authority`, so Sigma could never take it back. Recovery would be a new
    // program id, a launchpad redeploy (it pins `Program<SigmaZerocap>`) and
    // a client re-pin. The launchpad's own InitializeConfig closes this with
    // the same account, and its comment records the race as reliably
    // bot-winnable; this program was the one sibling that had missed it.
    //
    // Binding to the BPF upgrade authority needs no new secret: whoever can
    // upgrade this program already holds strictly more power than this
    // instruction grants. ProgramData is bound by its OWN derivation — the
    // PDA of [program_id] under the upgradeable loader — so a caller cannot
    // substitute another program's ProgramData on which THEY are the upgrade
    // authority. APPENDED to the account list (the IDL shape only grows).
    #[account(
        seeds = [crate::ID.as_ref()],
        seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        bump,
        constraint = program_data.upgrade_authority_address == Some(authority.key()) @ ZeroCapError::Unauthorized,
    )]
    pub program_data: Account<'info, ProgramData>,
}

#[derive(Accounts)]
pub struct SetAuthority<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ ZeroCapError::Unauthorized,
    )]
    pub config: Account<'info, ZeroCapConfig>,
}

#[derive(Accounts)]
pub struct SetUnlock<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = authority @ ZeroCapError::Unauthorized,
    )]
    pub config: Account<'info, ZeroCapConfig>,
}

#[derive(Accounts)]
pub struct RecordGrant<'info> {
    /// The launchpad's Market PDA for this mint, signing through the
    /// `create_launch_zerocap` CPI: only the venue records a grant here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    /// The launch creator, whose signature carries through the CPI chain:
    /// pays the grant row and the vault, and becomes `ZeroCapGrant.creator`.
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Still under the market's authority at this point of the create.
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Read for the unlock to stamp.
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ZeroCapConfig>>,
    #[account(
        init,
        payer = payer,
        space = 8 + ZeroCapGrant::INIT_SPACE,
        seeds = [GRANT_SEED, mint.key().as_ref()],
        bump
    )]
    pub grant: Box<Account<'info, ZeroCapGrant>>,
    /// The vault the launchpad mints the grant into, right after this CPI
    /// returns. Authority = the grant PDA: only `claim` can sign it out.
    #[account(
        init,
        payer = payer,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = grant,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// Token-2022: every launch mint is one (the Gold hook is an extension).
    #[account(address = anchor_spl::token_2022::ID)]
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// `arm` and `challenge`: the same four slots. Neither pays, neither is
/// gated on the creator — the hold is a public fact about the curve, so the
/// people with a reason to touch it (the creator, the crank, a holder who
/// just sold) are not enumerable.
#[derive(Accounts)]
pub struct Arm<'info> {
    /// Anyone; a signer so the arm or challenge is attributable on chain.
    pub caller: Signer<'info>,
    #[account(
        mut,
        seeds = [GRANT_SEED, mint.key().as_ref()],
        bump = grant.bump,
        has_one = mint @ ZeroCapError::BadMarket,
    )]
    pub grant: Box<Account<'info, ZeroCapGrant>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: `Claim.market`, verbatim — owner and address constrained, bytes
    /// read by the pinned offsets after a length check.
    #[account(
        owner = LAUNCHPAD_PROGRAM_ID @ ZeroCapError::BadMarket,
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    /// The grant's creator — the only wallet that may claim, and the only
    /// authority the destination ATA may have (the associated-token
    /// constraints below), so no account the creator does not own can
    /// receive the grant.
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        mut,
        seeds = [GRANT_SEED, mint.key().as_ref()],
        bump = grant.bump,
        has_one = mint @ ZeroCapError::BadMarket,
        has_one = creator @ ZeroCapError::NotCreator,
    )]
    pub grant: Box<Account<'info, ZeroCapGrant>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump = grant.vault_bump,
        token::mint = mint,
        token::authority = grant,
        token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The destination. `init_if_needed`: the grant never sat in the
    /// creator's wallet, so there may be no ATA yet; the creator pays it.
    #[account(
        init_if_needed,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = creator,
        associated_token::token_program = token_program,
    )]
    pub creator_token: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: the launchpad's Market for this mint — owner and address are
    /// both constrained, and the body reads `virtual_sol`, `virtual_token`
    /// and `status` by the pinned offsets after a length check. No crate
    /// dependency in this direction (module header).
    #[account(
        owner = LAUNCHPAD_PROGRAM_ID @ ZeroCapError::BadMarket,
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: UncheckedAccount<'info>,
    #[account(address = anchor_spl::token_2022::ID)]
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    // remaining_accounts: the Gold hook's extras for a vault → creator transfer
    // (validation list, then ["gold", mint], ["gold_vault", mint], the two
    // holder rows, the source's paper-hands row — resolved off the mint's
    // ["extra-account-metas", mint] exactly as the launchpad's claim_marketing
    // client does). Absent holder / ph rows are tolerated by the hook.
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::hash::hash;
    use anchor_lang::Discriminator;

    /// The launchpad's figures (programs/sigma-launchpad/src/constants.rs):
    /// TOTAL_SUPPLY 1e9 × 10^6, INIT_VIRTUAL_SOL 30 SOL, INIT_VIRTUAL_TOKEN 1.073e9 × 10^6.
    const TOTAL_SUPPLY: u64 = 1_000_000_000_000_000;
    const INIT_VIRTUAL_SOL: u64 = 30_000_000_000;
    const INIT_VIRTUAL_TOKEN: u64 = 1_073_000_000_000_000;

    #[test]
    fn grant_is_three_percent_of_final_supply() {
        let g = math::grant_amount(TOTAL_SUPPLY).unwrap();
        assert_eq!(g, 30_927_835_051_546);
        // Floored: the division is not exact (1e15 × 300 = 3e17; 3e17 mod 9_700 ≠ 0).
        assert_ne!((TOTAL_SUPPLY as u128 * GRANT_BPS as u128) % (BPS - GRANT_BPS as u64) as u128, 0);
        let final_supply = TOTAL_SUPPLY as u128 + g as u128;
        assert_eq!(final_supply, 1_030_927_835_051_546);
        // Honest to nine decimals: the grant is 2.999999999% and the curve
        // 97.000000000% of what exists after the create.
        assert_eq!(g as u128 * 100_000_000_000 / final_supply, 2_999_999_999);
        assert_eq!(TOTAL_SUPPLY as u128 * 100_000_000_000 / final_supply, 97_000_000_000);
        // One more base unit would tip the grant past three percent.
        assert!((g as u128 + 1) * BPS as u128 > (final_supply + 1) * GRANT_BPS as u128);
        // 300 / 9_700 shrinks its input, so the Option never trips for a u64
        // supply; the exact-ratio cases show the formula is g / (t + g) = 3%.
        assert_eq!(math::grant_amount(9_700), Some(300));
        assert_eq!(math::grant_amount(0), Some(0));
        assert!(math::grant_amount(u64::MAX).is_some());
    }

    #[test]
    fn fdv_at_launch_is_pinned() {
        // 1_030_927_835_051_546 × 30e9 / 1.073e15, floored — ≈ 28.82 SOL ≈ $3K (F2).
        let supply = TOTAL_SUPPLY + math::grant_amount(TOTAL_SUPPLY).unwrap();
        assert_eq!(math::fdv_lamports(supply, INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN), Some(28_823_704_614));
        // A standard launch at the same price reads 3.09% lower.
        assert_eq!(math::fdv_lamports(TOTAL_SUPPLY, INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN), Some(27_958_993_476));
        assert_eq!(math::fdv_lamports(supply, INIT_VIRTUAL_SOL, 0), None);
        assert_eq!(math::fdv_lamports(u64::MAX, u64::MAX, 1), None);
    }

    #[test]
    fn challenge_level_is_the_unlock_less_the_band() {
        let unlock = 200_000_000_000; // ≈ the $30K FDV at $150 SOL (founder 2026-11-08; was $10K ≈ 67e9)
        assert_eq!(math::challenge_level(unlock, 0), Some(unlock));
        assert_eq!(math::challenge_level(unlock, 1_000), Some(180_000_000_000));
        assert_eq!(math::challenge_level(unlock, MAX_CHALLENGE_BAND_BPS), Some(100_000_000_000));
        assert_eq!(math::challenge_level(1, 1), Some(0)); // floored
        assert_eq!(math::challenge_level(u64::MAX, 0), Some(u64::MAX)); // u128 inside
    }

    #[test]
    fn window_elapsed_rule() {
        let w = 3_600;
        assert!(!math::window_elapsed(0, 1_000_000, w)); // never armed
        assert!(!math::window_elapsed(1_000, 1_000 + w - 1, w));
        assert!(math::window_elapsed(1_000, 1_000 + w, w));
        assert!(math::window_elapsed(1_000, 1_000 + w + 1, w));
        // A stamp from the future never counts as elapsed; a stamp at i64::MIN
        // cannot wrap now − armed_at into a small number.
        assert!(!math::window_elapsed(2_000, 1_000, w));
        assert!(math::window_elapsed(i64::MIN + 1, 0, w));
        assert!(!math::window_elapsed(i64::MAX, 0, w));
    }

    #[test]
    fn rule_range() {
        assert!(math::rule_in_range(MIN_UNLOCK_WINDOW_SECONDS, 0));
        assert!(math::rule_in_range(MAX_UNLOCK_WINDOW_SECONDS, MAX_CHALLENGE_BAND_BPS));
        assert!(math::rule_in_range(3_600, 1_000)); // the production floor
        assert!(!math::rule_in_range(MIN_UNLOCK_WINDOW_SECONDS - 1, 0));
        assert!(!math::rule_in_range(MAX_UNLOCK_WINDOW_SECONDS + 1, 0));
        assert!(!math::rule_in_range(0, 0));
        assert!(!math::rule_in_range(-1, 0));
        assert!(!math::rule_in_range(3_600, MAX_CHALLENGE_BAND_BPS + 1));
        assert_eq!((MAX_UNLOCK_WINDOW_SECONDS, MAX_CHALLENGE_BAND_BPS), (2_592_000, 5_000));
    }

    /// Audit #10: a default (deployable) build floors the window at an hour;
    /// only `--features localnet` gets the seconds-long floor.
    #[cfg(not(feature = "localnet"))]
    #[test]
    fn min_window_default_is_an_hour() {
        assert_eq!(MIN_UNLOCK_WINDOW_SECONDS, 3_600);
        assert_eq!(MIN_UNLOCK_WINDOW_SECONDS, DEFAULT_MIN_UNLOCK_WINDOW_SECONDS);
        assert!(!math::rule_in_range(2, 0), "the localnet floor is refused by a default build");
        assert!(!math::rule_in_range(3_599, 0));
        assert!(math::rule_in_range(3_600, 0));
    }

    #[cfg(feature = "localnet")]
    #[test]
    fn min_window_localnet_is_seconds() {
        assert_eq!(MIN_UNLOCK_WINDOW_SECONDS, 2);
        assert_eq!(MIN_UNLOCK_WINDOW_SECONDS, LOCALNET_MIN_UNLOCK_WINDOW_SECONDS);
    }

    #[test]
    fn unlock_state_in_order() {
        use math::UnlockState::*;
        let unlock = 100_000_000_000; // 100 SOL of FDV, say
        let w = 3_600;
        let armed = 1_000;
        // Graduated wins over everything, including zero FDV and no arm.
        assert_eq!(math::unlock_state(0, unlock, 1, 0, 0, w), Unlocked);
        // Below the unlock is Locked regardless of the arm — the band only
        // softens `challenge`; the level at claim is the full unlock.
        assert_eq!(math::unlock_state(unlock - 1, unlock, MARKET_STATUS_ACTIVE, armed, armed + w, w), Locked);
        // At the unlock but never armed.
        assert_eq!(math::unlock_state(unlock, unlock, MARKET_STATUS_ACTIVE, 0, armed + w, w), NotArmed);
        // Armed, window still running.
        assert_eq!(math::unlock_state(unlock, unlock, MARKET_STATUS_ACTIVE, armed, armed + w - 1, w), WindowNotElapsed);
        // Armed, window elapsed, level held.
        assert_eq!(math::unlock_state(unlock, unlock, MARKET_STATUS_ACTIVE, armed, armed + w, w), Unlocked);
        assert_eq!(math::unlock_state(unlock + 1, unlock, MARKET_STATUS_ACTIVE, armed, armed + w + 1, w), Unlocked);
        // A challenge zeroed the arm: back to NotArmed even at the level.
        assert_eq!(math::unlock_state(unlock, unlock, MARKET_STATUS_ACTIVE, 0, armed + 2 * w, w), NotArmed);
    }

    /// sha256("event:ZeroCapAuthoritySet")[..8], pinned so a rename fails here.
    const ZEROCAP_AUTHORITY_SET_DISC: [u8; 8] = [158, 219, 54, 203, 59, 67, 36, 94];

    #[test]
    fn account_sizes_and_discriminators_are_pinned() {
        // 8 + 32 + 8 + 1, then the appended i64 + u16 — every pre-existing
        // client offset (authority @8, unlock @40, bump @48) stays true.
        assert_eq!(8 + ZeroCapConfig::INIT_SPACE, 59);
        // 8 + 32 + 32 + 8 + 8 + 8 + 8 + 1 + 1, then i64 + u16 + i64 + u64 appended.
        assert_eq!(8 + ZeroCapGrant::INIT_SPACE, 132);
        // The byte offsets src/lib/zerocap/pda.ts reads, re-derived from the
        // field order — Borsh, no padding.
        let (mint, creator, amount, unlock, granted, claimed, bump, vault_bump) = (8, 40, 72, 80, 88, 96, 104, 105);
        assert_eq!((mint + 32, creator + 32, amount + 8, unlock + 8, granted + 8, claimed + 8, bump + 1), (creator, amount, unlock, granted, claimed, bump, vault_bump));
        let (window, band, armed_at, armed_fdv) = (vault_bump + 1, vault_bump + 1 + 8, vault_bump + 1 + 8 + 2, vault_bump + 1 + 8 + 2 + 8);
        assert_eq!((window, band, armed_at, armed_fdv, armed_fdv + 8), (106, 114, 116, 124, 132));
        assert_eq!((8 + 32, 40 + 8, 48 + 1, 49 + 8, 57 + 2), (40, 48, 49, 57, 59));
        // sha256("account:<Name>")[..8] — what the IDL carries and the indexer
        // keys on. Re-derived from the hash AND pinned as literals so a rename
        // fails here before it fails on chain.
        for (name, disc, pin) in [
            ("ZeroCapConfig", ZeroCapConfig::DISCRIMINATOR, [114u8, 13, 242, 146, 187, 68, 163, 17]),
            ("ZeroCapGrant", ZeroCapGrant::DISCRIMINATOR, [187u8, 216, 221, 56, 97, 3, 61, 162]),
        ] {
            let h = hash(format!("account:{name}").as_bytes()).to_bytes();
            assert_eq!(disc, &h[..8], "{name}");
            assert_eq!(disc, &pin[..], "{name} pin");
        }
        for (name, disc, pin) in [
            ("ZeroCapGranted", ZeroCapGranted::DISCRIMINATOR, [100u8, 150, 250, 119, 42, 193, 88, 215]),
            ("ZeroCapClaimed", ZeroCapClaimed::DISCRIMINATOR, [162u8, 187, 11, 82, 88, 51, 48, 32]),
            ("ZeroCapUnlockSet", ZeroCapUnlockSet::DISCRIMINATOR, [202u8, 224, 68, 34, 147, 168, 135, 115]),
            ("ZeroCapAuthoritySet", ZeroCapAuthoritySet::DISCRIMINATOR, ZEROCAP_AUTHORITY_SET_DISC),
            ("ZeroCapArmed", ZeroCapArmed::DISCRIMINATOR, [130u8, 72, 254, 209, 248, 185, 200, 250]),
            ("ZeroCapChallenged", ZeroCapChallenged::DISCRIMINATOR, [15u8, 15, 207, 47, 52, 139, 243, 122]),
        ] {
            let h = hash(format!("event:{name}").as_bytes()).to_bytes();
            assert_eq!(disc, &h[..8], "{name}");
            assert_eq!(disc, &pin[..], "{name} pin");
        }
        // sha256("global:<ix>")[..8] — what the client builders send.
        for (name, pin) in [
            ("arm", [230u8, 51, 249, 116, 166, 65, 21, 70]),
            ("challenge", [16u8, 107, 14, 39, 244, 150, 81, 187]),
        ] {
            let h = hash(format!("global:{name}").as_bytes()).to_bytes();
            assert_eq!(&h[..8], &pin[..], "{name} ix pin");
        }
    }

    #[test]
    fn market_offsets_follow_the_launchpad_field_order() {
        // programs/sigma-launchpad/src/state.rs `Market`, in order:
        let disc = 8;
        let mint = 32;
        let creator = 32;
        let launch_mode = 1; // a 3-variant borsh enum
        let virtual_sol = disc + mint + creator + launch_mode;
        assert_eq!(virtual_sol, MARKET_VIRTUAL_SOL_OFFSET);
        let virtual_token = virtual_sol + 8;
        assert_eq!(virtual_token, MARKET_VIRTUAL_TOKEN_OFFSET);
        // real_sol_reserves, real_token_reserves, lp_reserved_tokens,
        // fixed_raise_target, total_contributed: five u64s; whitelist_root [u8; 32].
        let status = virtual_token + 8 + 5 * 8 + 32;
        assert_eq!(status, MARKET_STATUS_OFFSET);
        assert_eq!(status + 1, MARKET_MIN_LEN);
        // And what src/lib/solana/marketDecode.ts reads at the same bytes.
        assert_eq!((MARKET_VIRTUAL_SOL_OFFSET, MARKET_VIRTUAL_TOKEN_OFFSET, MARKET_STATUS_OFFSET), (73, 81, 161));
    }

    #[test]
    fn read_market_curve_reads_the_pinned_bytes_and_refuses_short_data() {
        let mut data = vec![0u8; MARKET_MIN_LEN];
        data[MARKET_VIRTUAL_SOL_OFFSET..MARKET_VIRTUAL_SOL_OFFSET + 8].copy_from_slice(&INIT_VIRTUAL_SOL.to_le_bytes());
        data[MARKET_VIRTUAL_TOKEN_OFFSET..MARKET_VIRTUAL_TOKEN_OFFSET + 8].copy_from_slice(&INIT_VIRTUAL_TOKEN.to_le_bytes());
        data[MARKET_STATUS_OFFSET] = 1;
        assert_eq!(math::read_market_curve(&data), Some((INIT_VIRTUAL_SOL, INIT_VIRTUAL_TOKEN, 1)));
        assert_eq!(math::read_market_curve(&data[..MARKET_MIN_LEN - 1]), None);
    }

    #[test]
    fn seeds_and_pins_are_the_spec_strings() {
        assert_eq!(CONFIG_SEED, b"zerocap_config");
        assert_eq!(GRANT_SEED, b"zerocap");
        assert_eq!(VAULT_SEED, b"zerocap_vault");
        assert_eq!(LAUNCHPAD_MARKET_SEED, b"market");
        assert_eq!(GRANT_BPS, 300);
        assert_eq!(ID.to_string(), "4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2");
    }
}
