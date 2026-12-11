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
    TransferChecked,
};
// AuthorityType comes from spl_token_2022 now: `token_interface::set_authority`
// takes THAT enum. Importing spl_token's is a type error, not a silent mismatch.
use anchor_spl::token_interface::spl_token_2022::instruction::AuthorityType;
// Extension readers for the marketing launch's mint check: the client builds
// that mint with exactly one extension, and the program verifies it is the
// paper-hands hook and nothing else before it mints a single unit.
use anchor_spl::token_interface::spl_token_2022::extension::{
    transfer_fee::TransferFeeConfig, transfer_hook::TransferHook, BaseStateWithExtensions,
    ExtensionType, StateWithExtensions,
};
use anchor_lang::solana_program::program_option::COption;
use sigma_dex::program::SigmaDex;
use sigma_marketing::program::SigmaMarketing;
use sigma_paperhands::program::SigmaPaperhands;
use sigma_gold::program::SigmaGold;
use sigma_bagwork::program::SigmaBagwork;
use sigma_zerocap::program::SigmaZerocap;



pub mod big_red;
pub mod constants;
pub mod curve;
pub mod errors;
pub mod events;
pub mod marketing;
pub mod state;

use constants::*;
use errors::LaunchpadError;
use events::*;
use marketing::*;
use state::*;

declare_id!("NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma"); // devnet deploy keypair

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
    /// The creator's whole leg, REFERRAL SLICE INCLUDED. Every destination rule
    /// (wallet / Big Red vault / Gold vault, and Gold's waived hour) applies to
    /// this figure; the referral is carved out of it at the point of payment,
    /// not here.
    pub creator: u64,
    /// The slice of `creator` owed to the launch's referral partner, computed
    /// on every trade whether or not one exists. It is a SUBSET of `creator`,
    /// never an addition to it — summing the two over-pays by 10 bps, which is
    /// what the pre-2026-10-03 shape of this struct invited by listing the
    /// referral beside the other legs instead of inside one.
    pub referral: u64,
    pub lp: u64,
    pub treasury: u64,
}

/// ⚠️ THREE LEGS, AND THE TREASURY NO LONGER ABSORBS THE REFERRAL.
/// This used to subtract a fourth `referral` term here and every call site then
/// added it straight back onto the treasury's cut — Sigma collecting 60 bps
/// while the constants and the docblocks said 50 and promised the other 10 to a
/// referral programme that did not exist. §1.6 gives the 10 a real destination
/// out of the CREATOR's leg, so the treasury's share is spelled once, in
/// TREASURY_FEE_BPS, and derived here as the remainder exactly as before.
///
/// The remainder is still the treasury's and not the creator's on purpose: the
/// three `leg()` calls each floor, so up to 2 lamports of a trade's fee are
/// unassigned, and the house absorbing its own rounding is the only split where
/// the legs provably sum to `fee` without a second pass.
fn split_trade_fee(fee: u64) -> Result<FeeLegs> {
    let leg = |bps: u16| -> u64 {
        ((fee as u128)
            .saturating_mul(bps as u128)
            .saturating_div(TRADE_FEE_BPS as u128)) as u64
    };
    let creator = leg(CREATOR_FEE_BPS);
    // Floored from the same `fee` by the same formula, and REFERRAL_FEE_BPS <
    // CREATOR_FEE_BPS is asserted at compile time (constants.rs), so this is
    // always <= `creator` and `creator - referral` can never underflow.
    let referral = leg(REFERRAL_FEE_BPS);
    let lp = leg(LP_FEE_BPS);
    let treasury = fee
        .checked_sub(creator)
        .and_then(|v| v.checked_sub(lp))
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(FeeLegs { creator, referral, lp, treasury })
}

/// Move the launch mint. A marketing-allocation mint carries Sigma's
/// paper-hands transfer hook, and Token-2022 needs the hook's accounts appended
/// to the transfer: they are resolved from `extra` — the instruction's REMAINING
/// accounts, which a hooked-mint caller passes (resolved off the mint's
/// validation account) and every other caller leaves empty. A legacy or
/// hook-less mint ignores `extra`, so no named account moves and no existing
/// caller changes. Mirrors sigma-dex's `transfer_pool_token`; the name and shape
/// are the Bagwork branch's, so the eventual merge is one helper, not two.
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

/* ── Gold (docs/TOKEN_CONTRACTS_SPEC.md §3) — APPENDED ────────────────────── */

/// Whether `mint` is a Token-2022 mint whose TransferHook points at `program`
/// with its authority burned. A legacy mint has no extension data and is
/// never hooked. This is how a venue knows a market is Gold: the hook is an
/// IMMUTABLE fact of the mint, set before the first unit was minted and
/// unrepointable, so unlike an account a caller passes it cannot be omitted.
fn mint_hooked_by(mint: &AccountInfo, program: &Pubkey) -> Result<bool> {
    if *mint.owner != anchor_spl::token_2022::ID {
        return Ok(false);
    }
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(&data)?;
    Ok(match st.get_extension::<TransferHook>() {
        Ok(h) => {
            Option::<Pubkey>::from(h.program_id) == Some(*program)
                && Option::<Pubkey>::from(h.authority).is_none()
        }
        Err(_) => false,
    })
}

/// Where a Gold market's creator leg goes, and the hour it is waived in.
struct GoldRoute<'a, 'info> {
    vault: &'a AccountInfo<'info>,
    hour_utc: u8,
}

/// Find the Gold config and vault for `market_mint` in the instruction's
/// REMAINING accounts, or None for a market that is not Gold.
///
/// ── WHY REMAINING ACCOUNTS, NOT TWO NEW NAMED SLOTS ──
/// Spec §3 sketches `gold_config` as an `Option<Account>` appended to
/// buy/sell. This crate deliberately dropped `allow-missing-optionals`
/// (Cargo.toml), so a trailing optional slot is NOT optional on the wire: an
/// omitted one is AccountNotEnoughKeys, and every deployed client, test and
/// keeper that sends `buy` today would break — exactly what "appends only,
/// nothing pre-existing moves" (scripts/verify-deployed-idl-parity.ts) exists
/// to forbid. A Gold mint is a hooked mint, and every hooked transfer ALREADY
/// carries the hook's accounts as remaining accounts — the gold hook's
/// validation list names its config and vault first, so they are present on
/// every Gold trade by construction, resolved by the one path every
/// hooked-mint client has. The venue reads them from there.
///
/// ── WHY OMISSION IS NOT A BYPASS ──
/// `is Gold` comes from the MINT's hook extension (`mint_hooked_by`), which
/// the caller cannot leave out. A Gold mint whose accounts are absent is
/// refused `GoldAccountsMissing` — and would fail inside Token-2022 a few
/// lines later anyway, since the hook needs the same accounts. A forged
/// config is refused by owner, discriminator (`try_deserialize`), `mint` and
/// the seeds re-derived from its own stored bump.
fn find_gold_route<'a, 'info>(
    mint: &AccountInfo<'info>,
    market_mint: &Pubkey,
    remaining: &'a [AccountInfo<'info>],
) -> Result<Option<GoldRoute<'a, 'info>>> {
    if !mint_hooked_by(mint, &GOLD_PROGRAM_ID)? {
        return Ok(None);
    }
    let mut found: Option<(u8, u8)> = None;
    for ai in remaining {
        if ai.owner != &GOLD_PROGRAM_ID || ai.data_is_empty() {
            continue;
        }
        let cfg: sigma_gold::state::GoldConfig = {
            let data = ai.try_borrow_data()?;
            let mut slice: &[u8] = &data;
            match sigma_gold::state::GoldConfig::try_deserialize(&mut slice) {
                Ok(c) => c,
                Err(_) => continue, // a holder row or the validation account
            }
        };
        if cfg.mint != *market_mint {
            continue;
        }
        let expected = Pubkey::create_program_address(
            &[GOLD_CONFIG_SEED, market_mint.as_ref(), &[cfg.bump]],
            &GOLD_PROGRAM_ID,
        )
        .map_err(|_| LaunchpadError::GoldAccountsMissing)?;
        require_keys_eq!(*ai.key, expected, LaunchpadError::GoldAccountsMissing);
        found = Some((cfg.hour_utc, cfg.vault_bump));
        break;
    }
    let (hour_utc, vault_bump) = found.ok_or(LaunchpadError::GoldAccountsMissing)?;
    let vault_key = Pubkey::create_program_address(
        &[GOLD_VAULT_SEED, market_mint.as_ref(), &[vault_bump]],
        &GOLD_PROGRAM_ID,
    )
    .map_err(|_| LaunchpadError::GoldAccountsMissing)?;
    let vault = remaining
        .iter()
        .find(|ai| *ai.key == vault_key)
        .ok_or(LaunchpadError::GoldAccountsMissing)?;
    // The vault is system-owned and dataless by construction (sigma-gold's
    // `initialize` funds it as a SystemAccount); a credit to anything else
    // would be a credit to the wrong account.
    require!(
        vault.owner == &system_program::ID && vault.data_is_empty(),
        LaunchpadError::GoldAccountsMissing
    );
    Ok(Some(GoldRoute { vault, hour_utc }))
}

/// Instructions that cannot name the launch mint (configure_big_red,
/// init_quote_config) accept it as a remaining account: when the caller
/// passes it, a Gold mint is refused with `err`. A caller that omits it only
/// bricks its own market — the money path enforces the same exclusivity on
/// every trade — so this is a clean refusal for honest clients, not a gate
/// for adversarial ones.
fn refuse_gold_mint_if_passed(
    market_mint: &Pubkey,
    remaining: &[AccountInfo],
    err: LaunchpadError,
) -> Result<()> {
    if let Some(mint) = remaining.iter().find(|ai| *ai.key == *market_mint) {
        if mint_hooked_by(mint, &GOLD_PROGRAM_ID)? {
            return Err(err.into());
        }
    }
    Ok(())
}

/* ── Launch referral (docs/TOKEN_CONTRACTS_SPEC.md §1.6) — APPENDED ───────── */

/// Find the destination for this launch's referral slice in the instruction's
/// REMAINING accounts, or None for a launch that named no partner.
///
/// `quote` is `Some((quote mint, quote token program))` on a pair market and
/// None on a SOL market; it decides what shape the destination has to be.
///
/// ── WHY REMAINING ACCOUNTS, NOT TWO APPENDED `Option<>` SLOTS ──
/// Spec §1.6 sketches `launch_referral` and `referral_wallet` as two optional
/// accounts on buy/sell/buy_v2/sell_v2. This crate deliberately dropped
/// `allow-missing-optionals` (Cargo.toml), so a trailing `Option<T>` is NOT
/// optional on the wire: an exhausted account slice is AccountNotEnoughKeys,
/// not `Ok(None)`. All four instructions are LIVE on devnet, so appending two
/// Option slots would break every deployed client, test and keeper on the very
/// next trade — the failure mode §10a records Gold hitting, and the exact thing
/// scripts/verify-deployed-idl-parity.ts exists to forbid. Gold solved it with
/// remaining accounts; this follows it, and gets the stronger property for free:
/// remaining accounts are not in the IDL at all, so all four instructions stay
/// byte-identical on the wire rather than merely compatible.
///
/// ── WHY OMISSION IS NOT A BYPASS, AND WHO IT COULD COST ──
/// Unlike Gold, "is referred" is NOT an immutable fact of the mint — it is this
/// PDA's existence, and a caller who omits it is simply not read. That is the
/// spec's own semantics ("when absent, the creator receives the full creator
/// leg"), and it is safe in the direction that matters: the trader pays the
/// same 1.30% either way, Sigma's 60 bps and the LP's 20 are computed from the
/// full fee and never touched, and the 10 bps cannot be stolen — it can only
/// fail to be split off and stay with the creator, who is the party that chose
/// to delegate it. The partner's recourse is the creator's own client, and
/// `LaunchReferralSet` makes a market whose trades never pay it visible.
///
/// Half-present is a different thing and is REFUSED: once the PDA is passed,
/// the partner's destination must be passed too, or the trade fails with
/// `ReferralWalletMismatch`. A caller cannot hand us the config and then quietly
/// keep the slice.
///
/// A forged config is refused by owner, by discriminator (`try_deserialize`),
/// by its stored `mint`, and by re-deriving ["referral", mint] from its own
/// stored bump — the same four checks `find_gold_route` makes.
fn find_launch_referral<'a, 'info>(
    market_mint: &Pubkey,
    quote: Option<(&Pubkey, &Pubkey)>,
    remaining: &'a [AccountInfo<'info>],
) -> Result<Option<(Pubkey, &'a AccountInfo<'info>)>> {
    let mut partner: Option<Pubkey> = None;
    for ai in remaining {
        if ai.owner != &crate::ID || ai.data_is_empty() {
            continue;
        }
        let referral: LaunchReferral = {
            let data = ai.try_borrow_data()?;
            let mut slice: &[u8] = &data;
            match LaunchReferral::try_deserialize(&mut slice) {
                Ok(r) => r,
                // Market, BigRedState, Contribution, QuoteConfig and Config are
                // all owned by this program and all ride other instructions'
                // remaining accounts; a discriminator mismatch is "not this", not
                // an error.
                Err(_) => continue,
            }
        };
        if referral.mint != *market_mint {
            continue;
        }
        let expected = Pubkey::create_program_address(
            &[REFERRAL_SEED, market_mint.as_ref(), &[referral.bump]],
            &crate::ID,
        )
        .map_err(|_| LaunchpadError::ReferralWalletMismatch)?;
        require_keys_eq!(*ai.key, expected, LaunchpadError::ReferralWalletMismatch);
        partner = Some(referral.wallet);
        break;
    }
    let Some(partner) = partner else {
        return Ok(None);
    };
    let dest = match quote {
        // SOL market: the partner's ["fee_vault", partner] PDA — NOT the
        // partner's wallet (review H-1/M-1). A wallet is an outside account:
        // its owner can re-assign it or drain it below the rent floor, and
        // either made every trade that credited it revert. The vault is
        // signable by this program alone; the partner drains it with
        // `claim_fee_vault`.
        None => Some(find_fee_vault(&partner, remaining)?),
        // Pair market: a token account of the MARKET'S quote mint whose
        // AUTHORITY is the partner. Address-checked by mint + owner rather than
        // by re-deriving the ATA, matching the `creator_quote` slot two
        // instructions over (`token::mint` + `token::authority`): what has to be
        // true is that the units land in the partner's custody in the market's
        // asset, and an ATA derivation would additionally forbid a partner whose
        // quote account is not the canonical one.
        Some((quote_mint, quote_program)) => remaining.iter().find(|ai| {
            if ai.owner != quote_program || ai.data_is_empty() {
                return false;
            }
            let Ok(data) = ai.try_borrow_data() else {
                return false;
            };
            let mut slice: &[u8] = &data;
            match TokenAccount::try_deserialize(&mut slice) {
                Ok(ta) => ta.mint == *quote_mint && ta.owner == partner,
                Err(_) => false,
            }
        }),
    };
    let dest = dest.ok_or(LaunchpadError::ReferralWalletMismatch)?;
    // A read-only destination cannot be credited. Caught here so the trade
    // names the referral rather than failing inside a CPI.
    require!(dest.is_writable, LaunchpadError::ReferralWalletMismatch);
    Ok(Some((partner, dest)))
}

/* ── Fee split (docs/fee-split-pivot-2026-10-11.md §6.2) — APPENDED ──────── */

/// Is this a SPLIT market? The fact is the EXISTENCE of ["split", mint] on this
/// program, which rides in the remaining accounts exactly as the launch
/// referral and the Gold config do — the Market layout is frozen and every
/// trading instruction's account list is wire. Verified by discriminator,
/// stored mint and re-derived address, so a stranger's account cannot pose as
/// it. `None` is a LEGACY market (created before the split existed, or by the
/// deployed `create_launch` / `create_launch_gold`), which trades exactly as it
/// always has: the fixed 10-bps team wallet, the Gold whole-leg route, Big
/// Red, the creator. The honest client always passes the split when there is
/// one — and on a split market with a team share, the trade is REFUSED without
/// the team wallet (`find_team_destination`): the split is locked, and a lock a
/// third-party client could route around would not be one.
/// The ONE buy the open gate admits before `Market.trading_starts_at`: the
/// creator's atomic first buy, bundled with the delayed create.
///
/// True only when ALL of these hold:
///   · the buyer is the market's creator;
///   · the Instructions sysvar is among the remaining accounts (the client adds
///     it only for this shape — every other buy carries nothing new);
///   · THIS buy is a top-level instruction of this program (not reached by CPI
///     from some other program's instruction);
///   · the instruction IMMEDIATELY BEFORE it is this program's
///     `create_launch_split_v3`, and that create names this market's mint
///     (account 2 of its list: config, market, mint, …).
/// Anything else — a separate transaction, another instruction in between, a
/// different mint, a different signer — is the plain TradingNotOpen path.
fn is_bundled_creator_first_buy(user: &Pubkey, creator: &Pubkey, mint: &Pubkey, remaining: &[AccountInfo]) -> Result<bool> {
    use anchor_lang::solana_program::sysvar::instructions::{load_current_index_checked, load_instruction_at_checked, ID as IX_SYSVAR};
    use anchor_lang::Discriminator;
    if user != creator {
        return Ok(false);
    }
    let Some(ix_sysvar) = remaining.iter().find(|a| a.key == &IX_SYSVAR) else {
        return Ok(false);
    };
    let current = load_current_index_checked(ix_sysvar)? as usize;
    if current == 0 {
        return Ok(false);
    }
    let this_ix = load_instruction_at_checked(current, ix_sysvar)?;
    if this_ix.program_id != crate::ID || this_ix.data.get(..8) != Some(instruction::Buy::DISCRIMINATOR) {
        return Ok(false);
    }
    let prev = load_instruction_at_checked(current - 1, ix_sysvar)?;
    if prev.program_id != crate::ID || prev.data.get(..8) != Some(instruction::CreateLaunchSplitV3::DISCRIMINATOR) {
        return Ok(false);
    }
    Ok(prev.accounts.get(2).map(|a| a.pubkey == *mint).unwrap_or(false))
}

fn find_launch_split(market_mint: &Pubkey, remaining: &[AccountInfo]) -> Result<Option<LaunchSplit>> {
    for ai in remaining {
        if ai.owner != &crate::ID || ai.data_is_empty() {
            continue;
        }
        let s: LaunchSplit = {
            let data = ai.try_borrow_data()?;
            let mut slice: &[u8] = &data;
            match LaunchSplit::try_deserialize(&mut slice) {
                Ok(s) => s,
                // Every other account this program owns rides other
                // instructions' remaining accounts; a discriminator mismatch
                // is "not this", not an error.
                Err(_) => continue,
            }
        };
        if s.mint != *market_mint {
            continue;
        }
        let expected = Pubkey::create_program_address(
            &[SPLIT_SEED, market_mint.as_ref(), &[s.bump]],
            &crate::ID,
        )
        .map_err(|_| LaunchpadError::SplitConfigMismatch)?;
        require_keys_eq!(*ai.key, expected, LaunchpadError::SplitConfigMismatch);
        return Ok(Some(s));
    }
    Ok(None)
}

/// The three cuts of a split market's creator leg. Each share is a RATIO of
/// the leg (`share / LEG_BPS`), never an absolute number of bps, so the same
/// split divides the curve's 50-bps leg here and the DEX's 5-bps large-tier
/// leg there; team and holders floor, the dev takes the remainder — dust goes
/// to the dev, never to Sigma and never into thin air.
struct SplitCuts {
    team: u64,
    dev: u64,
    holders: u64,
}
fn split_cuts(creator_slice: u64, s: &LaunchSplit) -> Result<SplitCuts> {
    let team = big_red::mul_div(creator_slice, s.team_bps as u64, LEG_BPS as u64)?;
    let holders = big_red::mul_div(creator_slice, s.holders_bps as u64, LEG_BPS as u64)?;
    let dev = creator_slice
        .checked_sub(team)
        .and_then(|v| v.checked_sub(holders))
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(SplitCuts { team, dev, holders })
}

/// Where a split market's TEAM share goes — REQUIRED whenever `team_bps > 0`.
/// On a SOL market the team's ["fee_vault", team] PDA; on a pair
/// market a token account of the market's quote mint whose authority is the
/// partner (matched by content, exactly as `find_launch_referral` matches it).
/// Absent or unwritable, the trade is refused (`TeamWalletMissing`): unlike the
/// legacy referral, whose omission folded the slice to the creator, a locked
/// split has no fold — the partner's cut is the partner's on every trade.
fn find_team_destination<'a, 'info>(
    s: &LaunchSplit,
    quote: Option<(&Pubkey, &Pubkey)>,
    remaining: &'a [AccountInfo<'info>],
) -> Result<&'a AccountInfo<'info>> {
    let team = s.team_wallet;
    let dest = match quote {
        // SOL market: the team's ["fee_vault", team] PDA, never the team
        // wallet itself. Review H-1: this used to require the WALLET to be
        // system-owned on every buy and sell, so whoever held the team key could
        // `SystemProgram::Assign` it away and make every trade on the market
        // revert (TeamWalletMissing) — a creator-controlled freeze of all exits.
        // The vault cannot be re-assigned by anyone but this program, which
        // never does.
        None => Some(find_fee_vault(&team, remaining)?),
        Some((quote_mint, quote_program)) => remaining.iter().find(|ai| {
            if ai.owner != quote_program || ai.data_is_empty() {
                return false;
            }
            let Ok(data) = ai.try_borrow_data() else {
                return false;
            };
            let mut slice: &[u8] = &data;
            match TokenAccount::try_deserialize(&mut slice) {
                Ok(ta) => ta.mint == *quote_mint && ta.owner == team,
                Err(_) => false,
            }
        }),
    };
    let dest = dest.ok_or(LaunchpadError::TeamWalletMissing)?;
    require!(dest.is_writable, LaunchpadError::TeamWalletMissing);
    Ok(dest)
}

/* ── Fee sharing (founder, 2026-11-15) — APPENDED ─────────────────────────── */

/// Is this market's creator leg HANDED OVER to a sharing config? Read off the
/// one per-market account every SOL trade already requires by seeds, so the
/// answer cannot be changed by leaving an account out. See
/// `BIG_RED_HANDED_OVER_SENTINEL`.
fn creator_fees_handed_over(brs: &BigRedState) -> bool {
    brs.buyback_bps == BIG_RED_HANDED_OVER_SENTINEL
}

/// The ["creator_handoff", mint] record of a handed-over market, from the
/// remaining accounts — the shape of `find_launch_split`: owned by this
/// program, the record's discriminator, the market's mint, and the address
/// re-derived from the stored bump, so a stranger's account cannot pose as it.
/// `None` is NOT "not handed over" (that is the sentinel's job); the caller
/// turns it into `HandoffAccountsMissing`.
fn find_creator_handoff(market_mint: &Pubkey, remaining: &[AccountInfo]) -> Result<Option<CreatorHandoff>> {
    for ai in remaining {
        if ai.owner != &crate::ID || ai.data_is_empty() {
            continue;
        }
        let h: CreatorHandoff = {
            let data = ai.try_borrow_data()?;
            let mut slice: &[u8] = &data;
            match CreatorHandoff::try_deserialize(&mut slice) {
                Ok(h) => h,
                // Another of this program's accounts riding the same list.
                Err(_) => continue,
            }
        };
        if h.mint != *market_mint {
            continue;
        }
        let expected = Pubkey::create_program_address(
            &[HANDOFF_SEED, market_mint.as_ref(), &[h.bump]],
            &crate::ID,
        )
        .map_err(|_| LaunchpadError::HandoffAccountsMissing)?;
        require_keys_eq!(*ai.key, expected, LaunchpadError::HandoffAccountsMissing);
        return Ok(Some(h));
    }
    Ok(None)
}

/// Where a handed-over market's WHOLE creator leg goes: this program's
/// ["fee_vault", recipient] of the recorded sharing config. Returns the
/// recipient with the vault for the event. The record is required — without
/// it the leg has no destination, and folding to anyone else would be the
/// routing-around the handover exists to end.
fn find_handoff_vault<'a, 'info>(
    market_mint: &Pubkey,
    remaining: &'a [AccountInfo<'info>],
) -> Result<(Pubkey, &'a AccountInfo<'info>)> {
    let h = find_creator_handoff(market_mint, remaining)?
        .ok_or(LaunchpadError::HandoffAccountsMissing)?;
    Ok((h.recipient, find_fee_vault(&h.recipient, remaining)?))
}

/// What the Golden Hour waives of a handed-over market's creator leg: ALL of
/// it inside the launch's hour, nothing outside it (founder, 2026-11-15,
/// second round). `hour_utc` is the Gold route's hour — `None` when the mint
/// carries no Gold hook, 255 when the launch has no hour — and neither ever
/// waives. All-or-nothing by construction: the sharing config either receives
/// the whole leg or none of it, never a part. Sigma's leg and the LP leg are
/// not arguments here, so the hour cannot reach them.
fn handed_over_leg_waived(creator_slice: u64, hour_utc: Option<u8>, now: i64) -> u64 {
    match hour_utc {
        Some(h) if sigma_gold::math::is_gold_hour(now, h) => creator_slice,
        _ => 0,
    }
}

/// BUY on a handed-over market: the buyer pays the whole leg into the sharing
/// config's fee vault — or, inside the launch's Golden Hour, is not charged
/// it at all. Returns what the hour WAIVED (the whole `creator_slice`, or 0).
/// The handoff record and the config's vault are resolved BEFORE the hour is
/// consulted, so a trade is refused without them in the hour exactly as it is
/// outside it — the hour changes what is charged, never what must be shown.
/// Its own frame, kept out of `buy`'s.
#[inline(never)]
fn pay_handed_over_leg_from_user<'info>(
    market_mint: &Pubkey,
    system_program_ai: &AccountInfo<'info>,
    user: &AccountInfo<'info>,
    remaining: &[AccountInfo<'info>],
    creator_slice: u64,
    hour_utc: Option<u8>,
) -> Result<u64> {
    let (recipient, v) = find_handoff_vault(market_mint, remaining)?;
    let waived = handed_over_leg_waived(creator_slice, hour_utc, Clock::get()?.unix_timestamp);
    if waived > 0 {
        // Waived: the lamports never leave the buyer, and the vault is not
        // touched (no rent top-up either — nothing was credited).
        return Ok(waived);
    }
    let top = credit_vault_from_user(system_program_ai, user, v, creator_slice)?;
    emit!(FeeVaultCredited { mint: *market_mint, recipient, role: 3, amount: creator_slice, rent_top_up: top });
    Ok(0)
}

/// SELL on a handed-over market: the curve pays the whole leg into the
/// sharing config's fee vault — or, inside the launch's Golden Hour, back to
/// the SELLER with their proceeds. Returns `(top_up, waived)`: the rent top-up
/// the caller takes out of the seller's proceeds (zero in practice: the
/// handover funds the vault) and what the hour waived (the whole
/// `creator_slice`, or 0). Record and vault are required either way — see the
/// buy twin.
#[inline(never)]
fn pay_handed_over_leg_from_market<'info>(
    market: &Account<'info, Market>,
    seller: &AccountInfo<'info>,
    remaining: &[AccountInfo<'info>],
    creator_slice: u64,
    hour_utc: Option<u8>,
) -> Result<(u64, u64)> {
    let (recipient, v) = find_handoff_vault(&market.mint, remaining)?;
    let waived = handed_over_leg_waived(creator_slice, hour_utc, Clock::get()?.unix_timestamp);
    if waived > 0 {
        debit_market(market, seller, waived)?;
        return Ok((0, waived));
    }
    let top = credit_vault_from_market(market, v, creator_slice)?;
    emit!(FeeVaultCredited { mint: market.mint, recipient, role: 3, amount: creator_slice, rent_top_up: top });
    Ok((top, 0))
}

/// Does ["quote_vault", mint] ALREADY hold this market's `NativeQuoteLock`?
/// `Ok(true)` — it does (a Zero Capital launch creates one at birth, and a
/// Zero Capital launch is a split market, so it can be handed over).
/// `Ok(false)` — the address is the untouched system-owned, dataless PDA and
/// the handover creates the lock. Anything else is refused: the only other
/// thing this program ever puts there is a pair market's quote TOKEN account,
/// and a handover onto one of those is `HandoffQuoteMarket` already.
///
/// The address is seeds-checked by `HandOverCreatorFees`, so "owned by this
/// program" can only mean an account this program created at that seed — which
/// is a `NativeQuoteLock` and nothing else; the decode and the mint match are
/// belt and braces, not the authority.
fn quote_lock_exists(lock: &AccountInfo, mint: &Pubkey) -> Result<bool> {
    if lock.owner == &crate::ID {
        let data = lock.try_borrow_data()?;
        let mut slice: &[u8] = &data;
        let l = NativeQuoteLock::try_deserialize(&mut slice)
            .map_err(|_| error!(LaunchpadError::HandoffQuoteMarket))?;
        require_keys_eq!(l.mint, *mint, LaunchpadError::HandoffQuoteMarket);
        return Ok(true);
    }
    require!(
        lock.owner == &system_program::ID && lock.data_is_empty(),
        LaunchpadError::HandoffQuoteMarket
    );
    Ok(false)
}

/// THE HANDOVER'S NATIVE-SOL QUOTE LOCK. A handed-over market must stay
/// lamport-denominated for life — the sharing config holds SOL only — and
/// `init_quote_config` is LIVE with a frozen account list (verify-quote-registry
/// §13c), so it cannot be taught to read the handed-over flag. Instead the
/// handover squats the address that instruction must `init`, exactly as
/// `create_launch_bagwork` and `create_launch_zerocap` do: once a
/// `NativeQuoteLock` sits at ["quote_vault", mint], `init_quote_config` fails
/// in the system program's `allocate` during `try_accounts`, whoever calls it
/// and whatever they leave out. `NativeQuoteLock`'s docblock (state.rs) has
/// the mechanism and why the squat must carry DATA under THIS program.
///
/// ⚠️ WHY NOT ANCHOR `init`, WHICH THE OTHER TWO CREATORS USE. They run at the
/// market's birth, when the address cannot be occupied. A handover runs on a
/// market that already exists, and a Zero Capital launch already holds its
/// lock — `init` there would fail and make every Zero Capital market
/// impossible to hand over. `init_if_needed` is not the answer either: it
/// would re-run on every call and re-initialisation is the class of bug the
/// handoff record's plain `init` exists to rule out (verify-fee-invariants
/// §4e refuses the constraint anywhere on this struct). So: accept an
/// existing lock as it stands, never rewriting it, and create one only on
/// the untouched address.
///
/// ⚠️ THE CREATE IS ANCHOR'S OWN SEQUENCE, FOR ANCHOR'S OWN REASON. Anyone can
/// send lamports to a PDA's address, and `create_account` refuses a target
/// that holds any — a one-lamport gift would block every handover on that
/// market for ever. So a funded address is topped up to rent exemption,
/// `allocate`d and `assign`ed (signed by the PDA's seeds) instead; a gift is
/// kept as part of the rent, never refunded.
#[inline(never)]
fn ensure_quote_lock<'info>(
    lock: &AccountInfo<'info>,
    payer: &AccountInfo<'info>,
    system_program_ai: &AccountInfo<'info>,
    mint: &Pubkey,
    bump: u8,
) -> Result<()> {
    if quote_lock_exists(lock, mint)? {
        return Ok(());
    }
    let space = 8 + NativeQuoteLock::INIT_SPACE;
    let rent_min = Rent::get()?.minimum_balance(space);
    let seeds: &[&[u8]] = &[QUOTE_VAULT_SEED, mint.as_ref(), &[bump]];
    let have = lock.lamports();
    if have == 0 {
        system_program::create_account(
            CpiContext::new_with_signer(
                system_program_ai.clone(),
                system_program::CreateAccount { from: payer.clone(), to: lock.clone() },
                &[seeds],
            ),
            rent_min,
            space as u64,
            &crate::ID,
        )?;
    } else {
        if have < rent_min {
            system_program::transfer(
                CpiContext::new(
                    system_program_ai.clone(),
                    system_program::Transfer { from: payer.clone(), to: lock.clone() },
                ),
                rent_min - have,
            )?;
        }
        system_program::allocate(
            CpiContext::new_with_signer(
                system_program_ai.clone(),
                system_program::Allocate { account_to_allocate: lock.clone() },
                &[seeds],
            ),
            space as u64,
        )?;
        system_program::assign(
            CpiContext::new_with_signer(
                system_program_ai.clone(),
                system_program::Assign { account_to_assign: lock.clone() },
                &[seeds],
            ),
            &crate::ID,
        )?;
    }
    // Discriminator + fields: the same bytes `create_launch_bagwork`'s lock
    // carries, so every reader of one reads the other.
    let mut data = lock.try_borrow_mut_data()?;
    let mut out: &mut [u8] = &mut data;
    NativeQuoteLock { mint: *mint, bump }.try_serialize(&mut out)?;
    Ok(())
}

/* ── Bagwork (BAGWORK_CONTRACT_SPEC.md) — APPENDED ────────────────────────── */

/// The ONE thing the venue must check about a Bagwork mint that nothing else
/// can: that it carries EXACTLY the two extensions, and no third.
///
/// ── WHY ONLY THE CARDINALITY, WHEN THE SHAPE HAS SEVEN CLAUSES ──
/// Everything else about the mint — the hook points at sigma_bagwork with its
/// authority burned, the fee config's authority is burned, the withheld tax is
/// collectable only by the launch's own config PDA, and BOTH fee epochs carry
/// `tax_bps` at `maximum_fee = u64::MAX` — is verified by
/// `sigma_bagwork::initialize`, which this instruction CPIs before a unit is
/// minted. Restating those here would be two writers for one rule, and the
/// copy that drifts is the one that stops being read.
///
/// The cardinality is different: the hook program checks its own two
/// extensions are PRESENT and never that nothing else is, because a hook has
/// no opinion about extensions it does not own. The DEX does have one —
/// `is_bagwork_mint_shape` admits `exts.len() == 2` and nothing else — and
/// that check runs at `seed_pool`, which is GRADUATION: one-shot, on a
/// finalized market, with no second attempt. A mint created with a third
/// extension would therefore trade its whole curve and then be unable to
/// graduate, permanently. This is the only place that failure can be moved to
/// creation, where it costs the creator a transaction instead of a launch.
///
/// ⚠️ SO THIS LIST AND `is_bagwork_mint_shape`'s MOVE TOGETHER. The day a
/// Bagwork mint wants a MetadataPointer, both grow or neither does; growing
/// only this one re-opens exactly the brick described above.
fn require_bagwork_extension_set(mint: &AccountInfo) -> Result<()> {
    require!(
        *mint.owner == anchor_spl::token_2022::ID,
        LaunchpadError::BagworkMintExtensions
    );
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(
        &data,
    )?;
    let exts = st.get_extension_types()?;
    require!(
        exts.len() == 2
            && exts.contains(&ExtensionType::TransferFeeConfig)
            && exts.contains(&ExtensionType::TransferHook),
        LaunchpadError::BagworkMintExtensions
    );
    Ok(())
}

/// The sigma-bagwork program and this launch's config, found in the
/// instruction's REMAINING accounts, or None for a market that is not Bagwork.
///
/// ── WHY REMAINING ACCOUNTS, NOT TWO NEW OPTIONAL SLOTS ON `migrate` ──
/// The Bagwork branch appended `Option<Program<SigmaBagwork>>` and
/// `Option<UncheckedAccount>` to `Migrate` and that cannot ship here. This
/// crate deliberately dropped `allow-missing-optionals` (Cargo.toml), so a
/// trailing optional is NOT optional on the wire: an omitted one is
/// AccountNotEnoughKeys, so every deployed client and keeper that calls
/// `migrate` today would break on a plain launch. It would also fail
/// verify-deployed-idl-parity §B, which compares `migrate`'s account list
/// against the deployed IDL and permits appends to the PROGRAM, not to an
/// instruction already on chain. Gold reached the same conclusion for the same
/// reason — see `find_gold_route`.
///
/// ── WHY OMISSION IS NOT A BYPASS ──
/// Nothing here is a permission. `is Bagwork` comes from the MINT's hook
/// extension (`mint_hooked_by`), which the caller cannot leave out, and a
/// Bagwork mint whose accounts are absent is refused BagworkAccountsMissing
/// rather than silently taking the plain path. The accounts are present by
/// construction anyway: the token movement in `migrate` is a HOOKED transfer,
/// so Token-2022 requires the hook program, its validation account and every
/// resolved extra in the remaining accounts or the transfer itself fails — and
/// the config PDA is extra meta #5 on every Bagwork transfer. A forged config
/// is refused by owner, discriminator, its `mint` field and seeds re-derived
/// from its own stored bump.
fn find_bagwork_route<'a, 'info>(
    mint: &AccountInfo<'info>,
    market_mint: &Pubkey,
    remaining: &'a [AccountInfo<'info>],
) -> Result<Option<(&'a AccountInfo<'info>, &'a AccountInfo<'info>)>> {
    if !mint_hooked_by(mint, &BAGWORK_PROGRAM_ID)? {
        return Ok(None);
    }
    let mut config: Option<&AccountInfo<'info>> = None;
    for ai in remaining {
        if ai.owner != &BAGWORK_PROGRAM_ID || ai.data_is_empty() {
            continue;
        }
        let cfg: sigma_bagwork::state::BagworkConfig = {
            let data = ai.try_borrow_data()?;
            let mut slice: &[u8] = &data;
            match sigma_bagwork::state::BagworkConfig::try_deserialize(&mut slice) {
                Ok(c) => c,
                Err(_) => continue, // a holder row or the validation account
            }
        };
        if cfg.mint != *market_mint {
            continue;
        }
        let expected = Pubkey::create_program_address(
            &[sigma_bagwork::constants::BAGWORK_SEED, market_mint.as_ref(), &[cfg.bump]],
            &BAGWORK_PROGRAM_ID,
        )
        .map_err(|_| LaunchpadError::BagworkAccountsMissing)?;
        require_keys_eq!(*ai.key, expected, LaunchpadError::BagworkAccountsMissing);
        // The CPI writes withheld fees into a token account it names; a
        // read-only config cannot sign for them.
        require!(ai.is_writable, LaunchpadError::BagworkAccountsMissing);
        config = Some(ai);
        break;
    }
    let config = config.ok_or(LaunchpadError::BagworkAccountsMissing)?;
    let program = remaining
        .iter()
        .find(|ai| *ai.key == BAGWORK_PROGRAM_ID)
        .ok_or(LaunchpadError::BagworkAccountsMissing)?;
    require!(program.executable, LaunchpadError::BagworkAccountsMissing);
    Ok(Some((program, config)))
}

/// Does sigma-bagwork have a §4.6 FLOOR for a launch quoted in `quote_mint`?
///
/// ⚠️ BY CONSTRUCTION FROM BAGWORK'S OWN ONE ARM, NOT A LIST COPIED OVER HERE.
/// `sigma_bagwork::floor_for_quote` is the single arbiter of whether a quote
/// asset has a floor at all, and it is one `if`:
///
/// ```text
///     if *quote_mint == NATIVE_QUOTE { Some((FLOOR_SOL, NativeSol, SOL_DECIMALS)) }
///     else { None }
/// ```
///
/// It is a private `fn`, so this cannot CALL it — but its arm's key is
/// `sigma_bagwork::constants::NATIVE_QUOTE`, which is `pub`. So the comparison
/// below is bagwork's OWN constant against the descriptor bagwork itself would
/// read, never a restated set of mints. Repoint or rename that constant and this
/// stops compiling; there is no copy here to drift.
///
/// ⚠️ WHAT MUST CHANGE HERE IF BAGWORK EVER GAINS A SECOND ARM.
/// This function, and ONLY this function: add the new arm's key beside
/// NATIVE_QUOTE (or, better, make `floor_for_quote` `pub` in that crate and
/// delegate to it outright, which is the version that cannot drift at all).
/// Leaving it alone makes this venue REFUSE a launch bagwork would happily
/// floor — safe, but a silently deleted product capability. The gate that
/// notices is scripts/verify-quote-registry.ts §11, which brace-matches
/// `floor_for_quote`'s body and parses out its `Some((_, _, decimals))` arms;
/// note its coupling is on DECIMALS only, so it will not notice a second arm at
/// the same 9-decimal scale. That case is this comment's job.
///
/// ⚠️ AND NOTE WHICH DIRECTION "NATIVE SOL" IS EXPRESSED IN ON THIS SIDE.
/// `NATIVE_QUOTE` is the all-zero pubkey — the ABSENCE of a quote descriptor,
/// not a mint anybody can pass. `InitQuoteConfig.quote_mint` is a real
/// `InterfaceAccount<Mint>`, and the all-zero address is the System Program:
/// owned by the native loader, never a token account, so it can never
/// deserialize there. A QuoteConfig that EXISTS therefore always names a quote
/// with no floor, and "has a floor" on this venue means "has no QuoteConfig at
/// all" — which is exactly the convention QuoteConfig's own docblock states
/// ("ABSENT MEANS SOL") and that verify-quote-registry.ts §12 pins.
fn quote_has_bagwork_floor(quote_mint: &Pubkey) -> bool {
    *quote_mint == sigma_bagwork::constants::NATIVE_QUOTE
}

/// Refuse TRADING a Bagwork launch whose quote asset has no §4.6 floor —
/// LAYER 2 of the unfloored-quote refusal, and the one that cannot be omitted.
///
/// ── THE DEFECT THIS CLOSES ──
/// A Bagwork launch quoted in an asset bagwork has no floor for answers
/// `FloorStatus::QuoteHasNoFloor` on every floor reading, so §4.6's sub-floor
/// relief is shut and the 20% hard wall stands at every bag size, for every
/// holder, for the life of the launch. Nothing said so at creation; holders
/// discovered it on their first attempted exit.
///
/// ── WHY THIS ONE IS NOT OMITTABLE, UNLIKE THE CREATION-TIME CLAUSE BELOW ──
/// `buy_v2` and `sell_v2` NAME the launch mint in a required slot
/// (`BuyV2.mint` / `SellV2.mint`, plain `InterfaceAccount<Mint>`), so "is this
/// a Bagwork launch" — a fact of the mint's TransferHook extension, immutable
/// and set before the first unit existed — is readable without a single new
/// account and without touching either frozen account list. Exactly the route
/// `GoldQuoteMarketUnsupported` already takes two lines earlier in both
/// instructions.
///
/// ── AND WHY THE TWO INSTRUCTIONS ARE THE COMPLETE TRADE SURFACE ──
/// `BuyV2.quote_config` and `SellV2.quote_config` are REQUIRED
/// `Account<'info, QuoteConfig>` — a deserialized account, not an existence
/// probe — so these two instructions are reachable ONLY on a market that has a
/// QuoteConfig. The lamport path (`buy` / `sell`) refuses such a market outright
/// with `QuoteMarketUseV2`. So every trade an unfloored Bagwork launch could
/// ever take passes through here, in both directions.
///
/// ── COST ON THE COMMON PATH ──
/// The floor check is a PUBKEY COMPARE and runs first, before any account is
/// inspected: a launch whose quote has a floor returns having unpacked nothing.
/// It is expressed against `quote_has_bagwork_floor` rather than hard-coded to
/// "any QuoteConfig at all" so that if bagwork ever gains a second
/// `floor_for_quote` arm, this gate widens with it instead of refusing a launch
/// bagwork would happily floor.
fn refuse_unfloored_bagwork_trade(mint: &AccountInfo, quote_mint: &Pubkey) -> Result<()> {
    if quote_has_bagwork_floor(quote_mint) {
        return Ok(());
    }
    require!(
        !mint_hooked_by(mint, &BAGWORK_PROGRAM_ID)?,
        LaunchpadError::BagworkQuoteHasNoFloor
    );
    Ok(())
}

/// Refuse naming `quote_mint` as the quote asset of a BAGWORK launch when
/// bagwork has no §4.6 floor for it — BELT AND BRACES, LAYER 3, AND NOTHING
/// REACHES IT THAT LAYERS 1 AND 2 HAVE NOT ALREADY REFUSED.
///
/// ⚠️ READ THIS BEFORE TRUSTING IT. THIS CLAUSE IS NOT WHAT CLOSES THE TRAP.
/// It reads the launch mint out of `ctx.remaining_accounts`, so a caller who
/// omits it is simply not read — and `InitQuoteConfig` cannot be made to name
/// the mint, because that instruction is LIVE at the deployed commit and
/// verify-deployed-idl-parity §B freezes its account list. An earlier revision
/// of this program relied on this clause alone and said so in its own docblock:
/// every caller omitted, so it refused nobody. That is fixed, but NOT here.
/// What closes the trap is:
///
///   LAYER 1 — the NATIVE-SOL QUOTE LOCK. `create_launch_bagwork` funds
///   ["quote_vault", mint], the address `InitQuoteConfig.quote_vault` is `init`
///   on, so a later `init_quote_config` on a Bagwork market fails inside the
///   system program's `create_account` ("account already in use") before this
///   program's handler runs at all. Enforcement by the runtime account model,
///   which no caller can skip and no omitted account can soften. See that
///   slot's docblock on `CreateLaunchBagwork`, including why it is that seed
///   and not ["quote", mint].
///
///   LAYER 2 — `refuse_unfloored_bagwork_trade`, above, on `buy_v2` and
///   `sell_v2`, where the mint is a REQUIRED slot. Defence in depth: even if a
///   Bagwork launch somehow acquired a QuoteConfig, it could not trade.
///
/// ── SO WHY IS IT STILL HERE ──
/// One configuration reaches neither layer: a Bagwork-HOOKED mint launched
/// through plain `create_launch` (or `create_launch_gold` / `_marketing`)
/// instead of `create_launch_bagwork`. Those instructions do not check the
/// mint's hook, so no quote lock is funded, and layer 1 never applies. Such a
/// market is already inert — `sigma_bagwork::initialize` never ran, so there is
/// no ["bagwork", mint] config and every hooked transfer reverts inside the hook
/// program, which means the curve can never move a token — but that inertness is
/// a property of ANOTHER program's behaviour, not of this one. This clause is
/// the cheap local refusal for it, and it costs one pubkey compare on the
/// common path.
///
/// It is therefore kept as belt-and-braces and labelled as such, NOT presented
/// as the refusal. If a future round makes `create_launch` reject a hooked mint,
/// this function becomes provably dead and should be deleted outright.
fn refuse_unfloored_bagwork_quote(
    market_mint: &Pubkey,
    quote_mint: &Pubkey,
    remaining: &[AccountInfo],
) -> Result<()> {
    // A floored quote is fine for every launch kind, Bagwork included, and is
    // the overwhelmingly common case — so this costs a pubkey compare and no
    // account scan at all on a SOL launch.
    if quote_has_bagwork_floor(quote_mint) {
        return Ok(());
    }
    if let Some(mint) = remaining.iter().find(|ai| *ai.key == *market_mint) {
        if mint_hooked_by(mint, &BAGWORK_PROGRAM_ID)? {
            return Err(LaunchpadError::BagworkQuoteHasNoFloor.into());
        }
    }
    Ok(())
}

/// Everything a launch writes into its Market and BigRedState. ONE writer,
/// shared by `create_launch` and `create_launch_marketing`, so the two launch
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
    delay_seconds: u32,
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
    let now = Clock::get()?.unix_timestamp;
    m.last_activity_at = now;
    // Two more clocks, and they are never written again. `created_at` survives
    // trades so elapsed-since-creation stays derivable; `trading_starts_at` is
    // the open AND the snipe-fee anchor. See state.rs for why both are needed.
    m.created_at = now;
    m.trading_starts_at = now
        .checked_add(delay_seconds as i64)
        .ok_or(LaunchpadError::MathOverflow)?;
    // PresaleFixed deadline (review H-2) — see `presale_deadline`. The create
    // argument's first four bytes are the duration; the rest must be zero so a
    // client that meant to send a merkle root fails loudly instead of getting
    // a 4-billion-second presale.
    if matches!(mode, LaunchMode::PresaleFixed) {
        require!(
            whitelist_root[4..].iter().all(|b| *b == 0),
            LaunchpadError::PresaleDurationInvalid
        );
        let mut d = [0u8; 4];
        d.copy_from_slice(&whitelist_root[0..4]);
        let mut duration = u32::from_le_bytes(d);
        if duration == 0 {
            duration = PRESALE_DEFAULT_DURATION_SECONDS;
        }
        require!(
            (PRESALE_MIN_DURATION_SECONDS..=PRESALE_MAX_DURATION_SECONDS).contains(&duration),
            LaunchpadError::PresaleDurationInvalid
        );
        let deadline = m
            .trading_starts_at
            .checked_add(duration as i64)
            .ok_or(LaunchpadError::MathOverflow)?;
        m.whitelist_root[0..8].copy_from_slice(&deadline.to_le_bytes());
    }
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

/// The Zero Capital bolt-on's accounts, handed to the shared create body as
/// `Some(...)` by `create_launch_zerocap` and `None` by `create_launch_split`
/// / `_v2` / `_v3` — the same Option-shaped seam the marketing bucket uses, so
/// the deployed doors keep their exact behaviour and wire. Plain AccountInfos,
/// because the grant and the vault do not exist yet when the body starts (the
/// `record_grant` CPI creates them) and `config` is sigma_zerocap's account,
/// which this program only forwards (docs/zero-capital-launch-2026-11-06.md §8.1).
pub(crate) struct ZerocapGrantAccounts<'info> {
    pub config: AccountInfo<'info>,
    pub grant: AccountInfo<'info>,
    pub vault: AccountInfo<'info>,
    pub zerocap_program: AccountInfo<'info>,
}

impl<'info> CreateLaunchZerocap<'info> {
    /// The four Zero Capital accounts as the body wants them.
    pub(crate) fn grant_accounts(&self) -> ZerocapGrantAccounts<'info> {
        ZerocapGrantAccounts {
            config: self.zerocap_config.to_account_info(),
            grant: self.zerocap_grant.to_account_info(),
            vault: self.zerocap_vault.to_account_info(),
            zerocap_program: self.zerocap_program.to_account_info(),
        }
    }
}

/// The ONE create body behind `create_launch_split` (v1, farmed) and
/// `create_launch_split_v2` (any mode) — moved here VERBATIM from the v1
/// handler on 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md §3.3) so the
/// two doors cannot drift, the same rule as `open_market`. Crate-level and
/// OUTSIDE `pub mod sigma_launchpad` on purpose: Anchor 0.31.1 turns every fn
/// inside the program mod into an instruction (or the fallback), whatever its
/// visibility, so a helper there would be a third public create door. Two
/// lines are new against the v1 body: the curated-needs-an-allocation refusal
/// beside the args/accounts agreement, and `curated` passed into the fill
/// (which sets threshold 0 / cap 10_000 BEFORE `MarketingAllocated` is
/// emitted).
/// The ONE create body behind `create_launch_split` (v1, farmed),
/// `create_launch_split_v2` (any mode) and `create_launch_split_v3` (t35u:
/// the program creates the hooked mint itself, create_v2 style). A macro, not
/// a fn, because v1/v2 and v3 have different `Accounts` types (v3's mint is
/// `init`); every account and bump is reached by the SAME field name, so the
/// three doors expand the identical body and cannot drift. Moved here verbatim
/// from `create_launch_split_impl` (2026-10-17); only `ctx`/argument names are
/// macro parameters.
/// 2026-11-06: a 13th parameter, `$grant: Option<ZerocapGrantAccounts>` —
/// `None` from the three split doors (every statement runs exactly as before),
/// `Some` from `create_launch_zerocap`: steps 2b and 4b below record and mint
/// the creator's 3%-of-final-supply grant (docs/zero-capital-launch-2026-11-06.md §8).
macro_rules! create_launch_split_body {
    ($ctx:ident, $mode:ident, $whitelist_root:ident, $delay_seconds:ident, $hour_utc:ident, $team_wallet:ident, $team_bps:ident, $dev_bps:ident, $holders_bps:ident, $marketing_bps:ident, $marketing_window_seconds:ident, $curated:ident, $grant:expr) => {{
    // Rebound to their plain names so the body reads exactly as the fn it
    // was (and as verify-fee-invariants pins it).
    let (ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, curated) = ($ctx, $mode, $whitelist_root, $delay_seconds, $hour_utc, $team_wallet, $team_bps, $dev_bps, $holders_bps, $marketing_bps, $marketing_window_seconds, $curated);
    let grant: Option<ZerocapGrantAccounts> = $grant;
    require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
    require!(
        (delay_seconds as i64) <= MAX_LAUNCH_DELAY_SECONDS,
        LaunchpadError::DelayTooLong
    );
    // The split: whole bps summing to the leg; a team share needs a real
    // wallet that is not the creator; the hour exists iff holders do.
    let sum = (team_bps as u32) + (dev_bps as u32) + (holders_bps as u32);
    require!(sum == LEG_BPS as u32, LaunchpadError::SplitSumMismatch);
    if team_bps > 0 {
        require!(
            team_wallet != Pubkey::default() && team_wallet != ctx.accounts.creator.key(),
            LaunchpadError::SplitTeamWalletRequired
        );
    }
    if holders_bps > 0 {
        require!(hour_utc <= 23, LaunchpadError::SplitHourInvalid);
    } else {
        require!(hour_utc == NO_GOLD_HOUR, LaunchpadError::SplitHourInvalid);
    }
    // A fixed-raise presale charges no trade fee: nothing to reflect to
    // holders, and no leg for the marketing tax to ride — both must be 0.
    if matches!(mode, LaunchMode::PresaleFixed) {
        require!(holders_bps == 0 && marketing_bps == 0, LaunchpadError::SplitPresaleFixedUnsupported);
    }
    require!(
        ctx.accounts.token_program.key() == anchor_spl::token_2022::ID,
        LaunchpadError::SplitMintExtensions
    );
    let mint_key = ctx.accounts.mint.key();
    {
        let mint = &ctx.accounts.mint;
        require!(
            mint.supply == 0
                && mint.decimals == TOKEN_DECIMALS
                && mint.mint_authority == COption::Some(ctx.accounts.market.key())
                && mint.freeze_authority.is_none(),
            LaunchpadError::SplitMintNotFresh
        );
    }
    {
        // Exactly [TransferHook → sigma_gold, authority None]: the one hook
        // every launch wears. A second extension or a mutable hook
        // authority would put unaudited code on the value path.
        let mint_ai = ctx.accounts.mint.to_account_info();
        let data = mint_ai.try_borrow_data()?;
        let st = StateWithExtensions::<
            anchor_spl::token_interface::spl_token_2022::state::Mint,
        >::unpack(&data)?;
        let types = st.get_extension_types()?;
        require!(
            types.len() == 1 && types[0] == ExtensionType::TransferHook,
            LaunchpadError::SplitMintExtensions
        );
        let hook = st
            .get_extension::<TransferHook>()
            .map_err(|_| LaunchpadError::SplitMintExtensions)?;
        require!(
            Option::<Pubkey>::from(hook.program_id) == Some(sigma_gold::ID)
                && Option::<Pubkey>::from(hook.authority).is_none(),
            LaunchpadError::SplitMintExtensions
        );
    }
    // The marketing bolt-on's arguments and accounts agree: both present,
    // or neither.
    let marketing_on = marketing_bps > 0;
    require!(
        ctx.accounts.marketing_allocation.is_some() == marketing_on
            && ctx.accounts.marketing_vault.is_some() == marketing_on,
        LaunchpadError::MarketingAllocationMissing
    );
    // Founder-curated is a mode OF an allocation: with none there is nothing
    // to curate, and a curated flag that quietly did nothing would be a lie on
    // the wire (2026-10-17).
    require!(marketing_on || !curated, LaunchpadError::MarketingModeInvalid);

    let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];

    // 1. Open the Gold config (the hour, or 255), fund its vault's rent
    //    floor and write the composite hook's validation account. The
    //    market PDA signs — the Gold program accepts no other opener.
    sigma_gold::cpi::initialize(
        CpiContext::new_with_signer(
            ctx.accounts.gold_program.to_account_info(),
            sigma_gold::cpi::accounts::Initialize {
                market: ctx.accounts.market.to_account_info(),
                payer: ctx.accounts.creator.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                config: ctx.accounts.gold_config.to_account_info(),
                vault: ctx.accounts.gold_vault.to_account_info(),
                extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
            &[market_seeds],
        ),
        hour_utc,
    )?;

    // 2. The split — once, for the life of the token.
    {
        let s = &mut ctx.accounts.launch_split;
        s.mint = mint_key;
        s.team_wallet = if team_bps > 0 { team_wallet } else { Pubkey::default() };
        s.team_bps = team_bps;
        s.dev_bps = dev_bps;
        s.holders_bps = holders_bps;
        s.bump = ctx.bumps.launch_split;
    }

    // 2b. Zero Capital: tell sigma_zerocap about the grant BEFORE any supply
    //     exists. `record_grant` creates the grant row AND the vault the
    //     grant is minted into (step 4b), so it has to run first — the same
    //     ordering the marketing bucket needs between its ledger and its
    //     mint-to. It also checks the mint's authority is still this market,
    //     which is only true between "mint is fresh" and the revoke. The
    //     amount is computed HERE from the zerocap program's constant rather
    //     than taken as an argument: a figure on the wire is a figure a
    //     hand-built create can mis-send, and the launchpad has no second
    //     copy of it to drift from — `grant_amount` is the one source.
    let grant_amount: u64 = match &grant {
        Some(g) => {
            // Present by address — Anchor checked the seeds — but a config no
            // one initialized on this cluster is not there as an account;
            // refusing here names the fix instead of a bare
            // AccountNotInitialized three frames down.
            require!(!g.config.data_is_empty(), LaunchpadError::ZeroCapAccountsMissing);
            let amount = sigma_zerocap::math::grant_amount(TOTAL_SUPPLY)
                .ok_or(LaunchpadError::MathOverflow)?;
            sigma_zerocap::cpi::record_grant(
                CpiContext::new_with_signer(
                    g.zerocap_program.clone(),
                    sigma_zerocap::cpi::accounts::RecordGrant {
                        market: ctx.accounts.market.to_account_info(),
                        payer: ctx.accounts.creator.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        config: g.config.clone(),
                        grant: g.grant.clone(),
                        vault: g.vault.clone(),
                        token_program: ctx.accounts.token_program.to_account_info(),
                        system_program: ctx.accounts.system_program.to_account_info(),
                    },
                    &[market_seeds],
                ),
                amount,
            )?;
            amount
        }
        None => 0,
    };

    // 3. The curve's supply, exactly as `create_launch` mints it. Mint-to
    //    is not a transfer, so the hook does not run.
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

    // 4. The marketing allocation: the ledger, then the bucket minted on
    //    top of the curve supply into the vault the market PDA controls.
    let now = Clock::get()?.unix_timestamp;
    if marketing_on {
        let alloc = ctx.accounts.marketing_allocation.as_mut().ok_or(LaunchpadError::MarketingAllocationMissing)?;
        let vault = ctx.accounts.marketing_vault.as_ref().ok_or(LaunchpadError::MarketingAllocationMissing)?;
        let marketing_reserved = marketing::reserved_for(marketing_bps)?;
        let alloc_bump = ctx.bumps.marketing_allocation.ok_or(LaunchpadError::MarketingAllocationMissing)?;
        let vault_bump = ctx.bumps.marketing_vault.ok_or(LaunchpadError::MarketingAllocationMissing)?;
        marketing::init_allocation(
            &mut ***alloc,
            mint_key,
            ctx.accounts.creator.key(),
            marketing_bps,
            marketing_reserved,
            marketing_window_seconds,
            now,
            alloc_bump,
            vault_bump,
            curated,
        )?;
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: vault.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            marketing_reserved,
        )?;
    }

    // 4b. Zero Capital: the grant, minted on top of the curve supply (and the
    //     marketing bucket, if any) into the vault `record_grant` just
    //     created — the market PDA is the mint authority for one more step.
    //     Mint-to is not a transfer, so the Gold hook does not run; the vault
    //     is the grant PDA's, so nothing moves it until `claim` says the
    //     curve's FDV has crossed the stamped unlock.
    if let Some(g) = &grant {
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: g.vault.clone(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            grant_amount,
        )?;
    }

    // 5. Revoke mint authority → fixed supply forever.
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

    open_market(
        &mut ctx.accounts.market,
        &mut ctx.accounts.big_red_state,
        &ctx.accounts.config,
        mint_key,
        ctx.accounts.creator.key(),
        mode,
        whitelist_root,
        delay_seconds,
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
    emit!(LaunchSplitSet {
        mint: mint_key,
        creator: m.creator,
        team_wallet: ctx.accounts.launch_split.team_wallet,
        team_bps,
        dev_bps,
        holders_bps,
        hour_utc,
    });
    // `marketing::init_allocation` emitted MarketingAllocated itself.
    Ok(())
    }};
}

#[allow(clippy::too_many_arguments)]
fn create_launch_split_impl(
    ctx: Context<CreateLaunchSplit>,
    mode: LaunchMode,
    whitelist_root: [u8; 32],
    delay_seconds: u32,
    hour_utc: u8,
    team_wallet: Pubkey,
    team_bps: u16,
    dev_bps: u16,
    holders_bps: u16,
    marketing_bps: u16,
    marketing_window_seconds: u32,
    curated: bool,
) -> Result<()> {
    create_launch_split_body!(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, curated, None)
}

/// `create_launch_split_v3`'s body: the same create, on a mint the program
/// created in this instruction (Anchor `init` + TransferHook → sigma_gold,
/// authority None, mint authority = market PDA, no freeze authority). The
/// fresh-mint and extension checks inside the body still run and still hold —
/// by construction now, not by trusting the client's three setup instructions.
#[allow(clippy::too_many_arguments)]
fn create_launch_split_v3_impl(
    ctx: Context<CreateLaunchSplitV3>,
    mode: LaunchMode,
    whitelist_root: [u8; 32],
    delay_seconds: u32,
    hour_utc: u8,
    team_wallet: Pubkey,
    team_bps: u16,
    dev_bps: u16,
    holders_bps: u16,
    marketing_bps: u16,
    marketing_window_seconds: u32,
    curated: bool,
) -> Result<()> {
    create_launch_split_body!(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, curated, None)
}


/// `create_launch_zerocap`'s body: the v2 create (client-initialized hooked
/// mint, same accounts plus the four Zero Capital slots and the native-SOL
/// quote lock) with the grant recorded and minted — steps 2b / 4b of the
/// shared body. Crate-level, outside the program mod, for the same reason as
/// the others (docs/zero-capital-launch-2026-11-06.md §8.1).
#[allow(clippy::too_many_arguments)]
fn create_launch_zerocap_impl(
    ctx: Context<CreateLaunchZerocap>,
    mode: LaunchMode,
    whitelist_root: [u8; 32],
    delay_seconds: u32,
    hour_utc: u8,
    team_wallet: Pubkey,
    team_bps: u16,
    dev_bps: u16,
    holders_bps: u16,
    marketing_bps: u16,
    marketing_window_seconds: u32,
    curated: bool,
) -> Result<()> {
    // The native-SOL quote lock was created by the `init` on `quote_lock`
    // before this handler ran (see the slot's docblock); make it
    // self-describing, as the Bagwork create does.
    {
        let mint_key = ctx.accounts.mint.key();
        let lock = &mut ctx.accounts.quote_lock;
        lock.mint = mint_key;
        lock.bump = ctx.bumps.quote_lock;
    }
    let grant = ctx.accounts.grant_accounts();
    create_launch_split_body!(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, curated, Some(grant))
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
        // Audit #20: the same refusal as update_config, at the one-time init
        // (a zero authority would leave the config with no key that can sign).
        require_keys_neq!(authority, Pubkey::default(), LaunchpadError::AdminKeyIsDefault);
        require_keys_neq!(platform_treasury, Pubkey::default(), LaunchpadError::AdminKeyIsDefault);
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
            // Audit #20: every fee site pins `address = config.platform_treasury`,
            // so a zero key here would route the house leg to the System
            // Program's address on every trade until the next update.
            require_keys_neq!(v, Pubkey::default(), LaunchpadError::AdminKeyIsDefault);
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
        // Seconds to hold trading closed after creation, 0..=MAX_LAUNCH_DELAY_SECONDS.
        // 0 opens immediately, which is what every launch did before this existed.
        // A plain comment, not a doc comment: `///` on a parameter desugars to
        // `#[doc]`, which Rust rejects there and Anchor's derive then panics on.
        delay_seconds: u32,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        require!(
            (delay_seconds as i64) <= MAX_LAUNCH_DELAY_SECONDS,
            LaunchpadError::DelayTooLong
        );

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

        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &ctx.accounts.config,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            delay_seconds,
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

    /// Create a launch with a MARKETING ALLOCATION (docs/MARKETING_ALLOCATION_SPEC.md
    /// §2.3): the same curve and the same fee model as `create_launch`, on a
    /// Token-2022 mint that carries Sigma's paper-hands transfer hook, with an
    /// ADDITIONAL `marketing_bps` of the curve supply minted into the marketing
    /// program's vault. The curve still receives its full TOTAL_SUPPLY and
    /// prices against it; the vault's bucket is a separate pool of tokens that
    /// only the marketing program's `claim` and `sweep` can move.
    ///
    /// Extensions must be initialized before a mint is, and Anchor's `init`
    /// cannot express them, so the CLIENT creates the mint in the same
    /// transaction with exactly one extension — TransferHook, program
    /// sigma_paperhands, authority NONE — and the base mint at TOKEN_DECIMALS,
    /// authority = this market PDA, no freeze authority. This instruction
    /// verifies all of that before anything is minted: the hook is what makes
    /// the paper-hands tax enforceable at all, and a second extension or a
    /// mutable hook authority would put code nobody audited on the value path.
    ///
    /// Order matters: the marketing program's `init_allocation` runs FIRST,
    /// because it creates the vault this instruction mints into and because it
    /// refuses a paused program, a stale slider or an un-hooked mint before
    /// any supply exists. Mint-to is not a transfer, so the hook does not run
    /// on either mint; the authority is revoked after both, and no second mint
    /// authority ever exists.
    pub fn create_launch_marketing(
        ctx: Context<CreateLaunchMarketing>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        marketing_bps: u16,
    ) -> Result<()> {
        // RETIRED (docs/fee-split-pivot-2026-10-11.md §6.2, 2026-10-11): the
        // marketing bolt-on rides `create_launch_split` on the composite hook;
        // this instruction minted a paperhands-hooked mint, a second mint shape
        // the pivot removed. The wire stays (it is deployed); the behaviour is
        // a refusal before any account is written.
        if true {
            return Err(LaunchpadError::MarketingRetiredUseSplit.into());
        }
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        require!(
            (delay_seconds as i64) <= MAX_LAUNCH_DELAY_SECONDS,
            LaunchpadError::DelayTooLong
        );
        require!(
            marketing_bps >= 1 && marketing_bps <= sigma_marketing::constants::MAX_ALLOCATION_BPS,
            LaunchpadError::MarketingBpsOutOfRange
        );
        // The hook is a Token-2022 extension; a legacy mint cannot carry it.
        require!(
            ctx.accounts.token_program.key() == anchor_spl::token_2022::ID,
            LaunchpadError::MarketingMintExtensions
        );
        let mint_key = ctx.accounts.mint.key();
        {
            let mint = &ctx.accounts.mint;
            require!(
                mint.supply == 0
                    && mint.decimals == TOKEN_DECIMALS
                    && mint.mint_authority == COption::Some(ctx.accounts.market.key())
                    && mint.freeze_authority.is_none(),
                LaunchpadError::MarketingMintNotFresh
            );
        }
        {
            // Exactly [TransferHook → sigma_paperhands, authority None]. Read
            // the way Bagwork's hook reads its mint; the borrow is dropped
            // before the CPIs below re-borrow the account.
            let mint_ai = ctx.accounts.mint.to_account_info();
            let data = mint_ai.try_borrow_data()?;
            let st = StateWithExtensions::<
                anchor_spl::token_interface::spl_token_2022::state::Mint,
            >::unpack(&data)?;
            let types = st.get_extension_types()?;
            require!(
                types.len() == 1 && types[0] == ExtensionType::TransferHook,
                LaunchpadError::MarketingMintExtensions
            );
            let hook = st
                .get_extension::<TransferHook>()
                .map_err(|_| LaunchpadError::MarketingMintExtensions)?;
            require!(
                Option::<Pubkey>::from(hook.program_id) == Some(sigma_paperhands::ID)
                    && Option::<Pubkey>::from(hook.authority).is_none(),
                LaunchpadError::MarketingMintExtensions
            );
        }

        // The bucket: an EXTRA `bps` of the CURVE supply, minted on top of it
        // (spec §1 / §11.1): at 2000 bps a 1e9 curve supply puts exactly 2e8
        // into the vault. The slider is never a fraction of the total.
        let reserved = big_red::mul_div(TOTAL_SUPPLY, marketing_bps as u64, BPS_DENOMINATOR)?;
        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];

        // 1. Open the allocation. The market PDA signs — the marketing program
        //    accepts no other introducer — and the creator pays the rent and
        //    becomes the allocation's founder. This creates `marketing_vault`.
        sigma_marketing::cpi::init_allocation(
            CpiContext::new_with_signer(
                ctx.accounts.marketing_program.to_account_info(),
                sigma_marketing::cpi::accounts::InitAllocation {
                    config: ctx.accounts.marketing_config.to_account_info(),
                    market: ctx.accounts.market.to_account_info(),
                    creator: ctx.accounts.creator.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    allocation: ctx.accounts.marketing_allocation.to_account_info(),
                    vault: ctx.accounts.marketing_vault.to_account_info(),
                    extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                    paperhands_program: ctx.accounts.paperhands_program.to_account_info(),
                    token_program: ctx.accounts.token_program.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                &[market_seeds],
            ),
            marketing_bps,
            reserved,
        )?;

        // 2. The curve's supply, exactly as `create_launch` mints it.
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
        // 3. The bucket, into the vault the CPI just created.
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.marketing_vault.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[market_seeds],
            ),
            reserved,
        )?;
        // 4. Revoke mint authority → fixed supply forever.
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

        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &ctx.accounts.config,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            delay_seconds,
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
        emit!(MarketingLaunched { mint: mint_key, creator: m.creator, marketing_bps, reserved });
        Ok(())
    }

    /// Create a GOLD launch (docs/TOKEN_CONTRACTS_SPEC.md §1.2, §3): the same
    /// curve, the same 1.3% total fee and the same supply as `create_launch`,
    /// on a Token-2022 mint that carries Sigma's gold transfer hook. The
    /// creator's 0.5% leg reflects to enrolled holders through the Gold
    /// program's vault, and for `hour_utc` (UTC) each day it is not charged
    /// at all. Sigma's and the liquidity legs are untouched by any of it.
    ///
    /// Same shape as `create_launch_marketing`, for the same reasons: the
    /// CLIENT creates the mint in this transaction with exactly one extension
    /// (TransferHook → sigma_gold, authority NONE), this instruction verifies
    /// the mint is fresh and hooked by the right program before minting a
    /// unit, CPIs the Gold program's `initialize` with the market PDA
    /// signing, mints the full TOTAL_SUPPLY into the curve, revokes the
    /// authority and opens the market through the shared `open_market`.
    pub fn create_launch_gold(
        ctx: Context<CreateLaunchGold>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        hour_utc: u8,
    ) -> Result<()> {
        // RETIRED (docs/fee-split-pivot-2026-10-11.md §6.2, 2026-10-11): a
        // holders-only launch is `create_launch_split` with 0/0/50; keeping a
        // second Gold-hooked shape would let a client mint a market whose
        // creator leg has no split on the wire. The wire stays (deployed); the
        // body refuses before any account is written. sigma_gold owned no
        // account on devnet when this landed, so no market is stranded.
        if true {
            return Err(LaunchpadError::GoldRetiredUseSplit.into());
        }
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        require!(
            (delay_seconds as i64) <= MAX_LAUNCH_DELAY_SECONDS,
            LaunchpadError::DelayTooLong
        );
        require!(hour_utc <= 23, LaunchpadError::GoldHourOutOfRange);
        // Fixed-raise presales charge no trade fee, so there would be no
        // creator leg to reflect — the same reason Big Red refuses them.
        require!(
            !matches!(mode, LaunchMode::PresaleFixed),
            LaunchpadError::GoldMintExtensions
        );
        require!(
            ctx.accounts.token_program.key() == anchor_spl::token_2022::ID,
            LaunchpadError::GoldMintExtensions
        );
        let mint_key = ctx.accounts.mint.key();
        {
            let mint = &ctx.accounts.mint;
            require!(
                mint.supply == 0
                    && mint.decimals == TOKEN_DECIMALS
                    && mint.mint_authority == COption::Some(ctx.accounts.market.key())
                    && mint.freeze_authority.is_none(),
                LaunchpadError::GoldMintNotFresh
            );
        }
        {
            // Exactly [TransferHook → sigma_gold, authority None]: a second
            // extension or a mutable hook authority would put unaudited code
            // on the value path, and a paper-hands hook here would be a
            // Marketing mint posing as Gold (one hook per mint, D2a).
            let mint_ai = ctx.accounts.mint.to_account_info();
            let data = mint_ai.try_borrow_data()?;
            let st = StateWithExtensions::<
                anchor_spl::token_interface::spl_token_2022::state::Mint,
            >::unpack(&data)?;
            let types = st.get_extension_types()?;
            require!(
                types.len() == 1 && types[0] == ExtensionType::TransferHook,
                LaunchpadError::GoldMintExtensions
            );
            let hook = st
                .get_extension::<TransferHook>()
                .map_err(|_| LaunchpadError::GoldMintExtensions)?;
            require!(
                Option::<Pubkey>::from(hook.program_id) == Some(sigma_gold::ID)
                    && Option::<Pubkey>::from(hook.authority).is_none(),
                LaunchpadError::GoldMintExtensions
            );
        }

        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];

        // 1. Open the Gold config, fund its vault's rent floor and write the
        //    hook's validation account. The market PDA signs — the Gold
        //    program accepts no other opener — and the creator pays.
        sigma_gold::cpi::initialize(
            CpiContext::new_with_signer(
                ctx.accounts.gold_program.to_account_info(),
                sigma_gold::cpi::accounts::Initialize {
                    market: ctx.accounts.market.to_account_info(),
                    payer: ctx.accounts.creator.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    config: ctx.accounts.gold_config.to_account_info(),
                    vault: ctx.accounts.gold_vault.to_account_info(),
                    extra_account_meta_list: ctx.accounts.extra_account_meta_list.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                &[market_seeds],
            ),
            hour_utc,
        )?;

        // 2. The curve's supply, exactly as `create_launch` mints it. Mint-to
        //    is not a transfer, so the hook does not run.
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
        // 3. Revoke mint authority → fixed supply forever.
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

        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &ctx.accounts.config,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            delay_seconds,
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
        emit!(GoldLaunched { mint: mint_key, creator: m.creator, hour_utc });
        Ok(())
    }

    /* ── Fee split (docs/fee-split-pivot-2026-10-11.md §6.2) — APPENDED ───── */

    /// Create a launch with its creator leg DIVIDED at creation — the ONE
    /// create for every launch since the fee-split pivot (founder,
    /// 2026-10-11). `team_bps + dev_bps + holders_bps` must equal the 50-bps
    /// creator leg in whole bps; the division is written to ["split", mint]
    /// once and never again: no setter, no admin key, no governance. The team
    /// wallet IS the referral, at the team rate; the dev is `Market.creator`;
    /// the holders are paid through Gold — so every launch is a Gold-hooked
    /// Token-2022 mint (ONE mint shape, the composite hook that also enforces
    /// the paper-hands rule), `holders_bps == 0` included, with `hour_utc =
    /// 255` encoding "no Golden Hour" exactly then. Sigma's leg and the LP leg
    /// are untouched by any of it.
    ///
    /// The marketing bolt-on rides the same create: `marketing_bps > 0`
    /// (whole percents, 1–20%) mints that share of the curve supply on top of
    /// it into the ["marketing_vault", mint] token account and opens the
    /// ["allocation", mint] ledger with a creator-chosen window (24 h–21 d)
    /// and a wallet threshold of five per percent; 0 leaves both accounts
    /// uncreated (the client passes the program id in their slots).
    ///
    /// Same shape as `create_launch_gold`, for the same reasons: the client
    /// initialises the mint with the hook in this transaction; the market PDA
    /// signs the Gold CPI; the supply is minted and the authority revoked
    /// here. A deployed `create_launch_gold` / `create_launch` market has no
    /// split and keeps trading as a LEGACY market.
    #[allow(clippy::too_many_arguments)]
    pub fn create_launch_split(
        ctx: Context<CreateLaunchSplit>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        hour_utc: u8,
        team_wallet: Pubkey,
        team_bps: u16,
        dev_bps: u16,
        holders_bps: u16,
        marketing_bps: u16,
        marketing_window_seconds: u32,
    ) -> Result<()> {
        create_launch_split_impl(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, false)
    }

    /// `create_launch_split` with the pre-launch marketing MODE (founder,
    /// 2026-10-17): the same accounts and ten arguments, then `marketing_mode:
    /// u8` — 0 farmed (Open or Whitelist; the five-wallets-per-percent
    /// threshold and the 5% per-wallet cap), 1 founder-curated (threshold 0,
    /// cap 10_000: the founder's slices, published by the founder's own
    /// signature with `publish_curated_snapshot`). A NEW instruction rather
    /// than an eleventh arg on v1, because v1 is deployed wire and Anchor's
    /// dispatch ignores trailing bytes: a curated request sent to the old
    /// program would silently become a farmed allocation. With v2, a client
    /// that ships before the redeploy fails loudly (InstructionFallbackNotFound,
    /// nothing written). A mode off the roster, or curated with no allocation,
    /// is `MarketingModeInvalid`.
    #[allow(clippy::too_many_arguments)]
    pub fn create_launch_split_v2(
        ctx: Context<CreateLaunchSplit>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        hour_utc: u8,
        team_wallet: Pubkey,
        team_bps: u16,
        dev_bps: u16,
        holders_bps: u16,
        marketing_bps: u16,
        marketing_window_seconds: u32,
        marketing_mode: u8,
    ) -> Result<()> {
        create_launch_split_impl(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, marketing::curated_from_mode(marketing_mode)?)
    }

    /* ── Zero Capital (founder, 2026-11-06; docs/zero-capital-launch-2026-11-06.md
       §8.1) — APPENDED after create_launch_split_v2's roster. ──────────────── */

    /// `create_launch_split_v2` plus the creator's grant: the same eleven
    /// arguments in the same order and the same accounts, then sigma_zerocap's
    /// config, the grant row, the grant vault and the program. The body is v2's
    /// body with two steps inside it — `record_grant` CPI'd right after the
    /// split is written (the market PDA signs; it creates the grant row and the
    /// vault and stamps the unlock), and the grant minted into that vault after
    /// the curve supply, before the mint authority is revoked. The mint's final
    /// supply is the curve's 1e9, the grant on top — sized so that
    /// grant / (curve + grant) is exactly 3%, so with no marketing bucket
    /// curve holders own exactly 97.0% of the ≈1.031e9 — and any marketing
    /// bucket, which dilutes the curve and the grant alike (the grant does not
    /// move with that slider; `zerocap_grant_share_tests` pins the share at
    /// each end of it).
    ///
    /// A NEW instruction rather than a flag on v2 for the reason v2 was not a
    /// flag on v1: v2 is deployed wire, and Anchor's dispatch ignores trailing
    /// bytes, so a grant request sent to the old program would silently become
    /// a plain split launch. With its own door, a client that ships before the
    /// redeploy fails loudly (InstructionFallbackNotFound, nothing written).
    ///
    /// The grant's size is not an argument: it is sigma_zerocap's `GRANT_BPS`
    /// (300 bps of curve + grant: 30,927,835.05… tokens, 1e15 × 300 / 9_700
    /// floored — founder change 3, "exactly 3%, not 30 million flat"; the
    /// founder named the figure, so it is one constant and does not scale
    /// with a marketing bucket), computed by its
    /// `math::grant_amount` — one constant, overruled in one place, never
    /// mis-sent by a hand-built create. The unlock (the FDV in lamports at
    /// which `claim` opens, ≈ $30K) is likewise not an argument: there is no
    /// SOL/USD rate on chain, so it sits on sigma_zerocap's authority-tuned
    /// `ZeroCapConfig` and `record_grant` stamps the value into the grant,
    /// which a later retune never moves. `initialize_config` must have run on
    /// the cluster first; otherwise `ZeroCapAccountsMissing`.
    ///
    /// The fee split is Gold's — 130 bps, 60 Sigma / 20 LP / 50 creator leg
    /// across the three free sliders — and trades route by the split record:
    /// a Zero Capital market IS a split market on every other path — except
    /// one: like a Bagwork market it carries the native-SOL quote lock, so
    /// `init_quote_config` can never re-denominate it (the `quote_lock` slot
    /// says why: the grant's unlock is a lamport figure).
    #[allow(clippy::too_many_arguments)]
    pub fn create_launch_zerocap(
        ctx: Context<CreateLaunchZerocap>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        hour_utc: u8,
        team_wallet: Pubkey,
        team_bps: u16,
        dev_bps: u16,
        holders_bps: u16,
        marketing_bps: u16,
        marketing_window_seconds: u32,
        marketing_mode: u8,
    ) -> Result<()> {
        create_launch_zerocap_impl(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, marketing::curated_from_mode(marketing_mode)?)
    }

    /// `create_launch_split_v2` with the MINT CREATED HERE (t35u, the
    /// pump.fun `create_v2` shape): the program `init`s the Token-2022 mint
    /// with the sigma_gold hook (authority None) and the market PDA as mint
    /// authority, instead of trusting three client instructions to have done
    /// it. Same eleven arguments as v2, same body (`create_launch_split_body!`),
    /// same accounts minus the Rent sysvar, and the mint now SIGNS. Exists so
    /// the creator's create, ATA and first buy fit ONE transaction (v0 + the
    /// shared SIGMA lookup table): with the hook kept, the client-side mint
    /// setup was what pushed it past 1,232 bytes. A NEW instruction, not a
    /// change to v1/v2, because those are deployed wire.
    #[allow(clippy::too_many_arguments)]
    pub fn create_launch_split_v3(
        ctx: Context<CreateLaunchSplitV3>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        hour_utc: u8,
        team_wallet: Pubkey,
        team_bps: u16,
        dev_bps: u16,
        holders_bps: u16,
        marketing_bps: u16,
        marketing_window_seconds: u32,
        marketing_mode: u8,
    ) -> Result<()> {
        create_launch_split_v3_impl(ctx, mode, whitelist_root, delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps, marketing_bps, marketing_window_seconds, marketing::curated_from_mode(marketing_mode)?)
    }

    /* ── Marketing bolt-on (docs/marketing-pivot-2026-10-11.md) — the handlers
       live in `marketing/`; these are the program's one-line doors. ───── */

    pub fn set_marketing_authority(ctx: Context<SetMarketingAuthority>, new_authority: Pubkey) -> Result<()> {
        marketing::set_marketing_authority(ctx, new_authority)
    }
    pub fn publish_marketing_snapshot(
        ctx: Context<PublishMarketingSnapshot>,
        root: [u8; 32],
        total_points: u64,
        participant_count: u32,
    ) -> Result<()> {
        marketing::publish_marketing_snapshot(ctx, root, total_points, participant_count)
    }
    // RETIRED 2026-10-17 — refuses `MarketingClaimUseV2` before any write
    // (a `//` comment, not `///`: the deployed instruction's IDL docs stay as
    // they were).
    pub fn claim_marketing<'info>(
        ctx: Context<'_, '_, '_, 'info, ClaimMarketing<'info>>,
        points: u64,
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        marketing::claim_marketing(ctx, points, proof)
    }
    pub fn settle_marketing(ctx: Context<SettleMarketing>) -> Result<()> {
        marketing::settle_marketing(ctx)
    }
    pub fn pay_paper_hands_tax<'info>(
        ctx: Context<'_, '_, '_, 'info, PayPaperHandsTax<'info>>,
        excess: u64,
    ) -> Result<()> {
        marketing::pay_paper_hands_tax(ctx, excess)
    }

    /* ── Pre-launch marketing — the three modes (founder, 2026-10-17;
       docs/pre-launch-marketing-2026-10-17.md §3.3). APPENDED; the handlers
       live in `marketing/`, these are one-line doors. ───────────────────── */

    pub fn set_marketing_mode(ctx: Context<SetMarketingMode>, expected_version: u32, mode: u8) -> Result<()> {
        marketing::set_marketing_mode(ctx, expected_version, mode)
    }
    pub fn set_marketing_member(ctx: Context<SetMarketingMember>, wallet: Pubkey, status: u8) -> Result<()> {
        marketing::set_marketing_member(ctx, wallet, status)
    }
    pub fn claim_marketing_v2<'info>(
        ctx: Context<'_, '_, '_, 'info, ClaimMarketingV2<'info>>,
        points: u64,
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        marketing::claim_marketing_v2(ctx, points, proof)
    }
    /// The founder publishes a curated allocation's slices. `expected_total_claimed`
    /// is the allocation's `total_claimed` as the founder's plan read it — a
    /// compare-and-swap, refused (`MarketingCuratedClaimsMoved`) when a claim
    /// landed since (marketing::publish_curated_snapshot).
    pub fn publish_curated_snapshot(
        ctx: Context<PublishCuratedSnapshot>,
        root: [u8; 32],
        participant_count: u32,
        expected_total_claimed: u64,
    ) -> Result<()> {
        marketing::publish_curated_snapshot(ctx, root, participant_count, expected_total_claimed)
    }

    /// Create a BAGWORK launch (BAGWORK_CONTRACT_SPEC.md): the same curve, the
    /// same 1.3% total fee and the same supply as `create_launch`, on a
    /// Token-2022 mint that carries Sigma's own transfer hook AND a
    /// transfer-fee config. The creator's reflection tax — `tax_bps`, bounded
    /// at BAGWORK_MAX_TAX_BPS — is withheld by the extension on every transfer
    /// and reflects to enrolled holders through the accumulator this
    /// instruction creates. It is NOT charged on top of the platform fee: the
    /// 1.3% split is untouched by any of it (§2).
    ///
    /// Same shape as `create_launch_gold`, for the same reasons. Extensions
    /// must be initialized before a mint is and Anchor's `init` cannot express
    /// them, so the CLIENT creates the mint in this transaction with exactly:
    ///   • TransferFeeConfig — rate `tax_bps` in BOTH epochs, maximum fee
    ///     u64::MAX, config authority NONE (burned: the rate can never be
    ///     raised, because no signer for `set_transfer_fee` will ever exist),
    ///     withdraw authority = the Bagwork config PDA;
    ///   • TransferHook — program sigma_bagwork, authority NONE;
    ///   • the base mint — TOKEN_DECIMALS, authority = this market PDA, no
    ///     freeze authority, supply 0.
    ///
    /// ⚠️ ORDER: THE CPI RUNS BEFORE A SINGLE UNIT IS MINTED, as it does for
    /// Gold and Marketing. `sigma_bagwork::initialize` is what verifies both
    /// extensions and records the counterparties (A9) — the curve's vault
    /// authority, the DEX pool, Big Red and the accumulator, all derived from
    /// the venue's own seeds rather than passed in — and it refuses a mint that
    /// is not shaped right. Failing before any supply exists is the difference
    /// between a refused transaction and a half-built launch.
    ///
    /// Mint-to is not a transfer, so neither the hook nor the fee runs on it;
    /// the authority is revoked after, and no second mint authority ever
    /// exists.
    ///
    /// ⚠️ THE CREATOR SUPPLIES NOTHING THE §4.6 FLOOR READS, AND THAT IS A
    /// DELIBERATE REMOVAL FROM AN EARLIER REVISION OF THIS INSTRUCTION.
    /// It used to take `stable_decimals: u8` and a `quote_usd_pool` account,
    /// pass both to `sigma_bagwork::initialize`, and have them stored verbatim
    /// as the dollar leg of §4.6's valuation. Neither was checked against
    /// anything a creator did not control, so either one — a wrong `u8`, a
    /// pool of their own naming — priced every bag on the launch at
    /// approximately nothing, put it below the floor, and SWITCHED THE HARD
    /// WALL OFF for the life of the launch with no error and no visible state.
    /// The floor now reads this launch's OWN pool reserves and the launch's own
    /// quote descriptor — both PDAs of this mint, neither nameable here — and
    /// compares them against ONE COMPILED CONSTANT, `sigma_bagwork::FLOOR_SOL`
    /// (10 SOL, in lamports), which is the only floor there is: a launch not
    /// quoted in native SOL has no floor at all and is therefore walled always,
    /// which is the stricter direction rather than a gap. A later revision's
    /// authority-written dollar-stable set is gone too, as is the dollar floor
    /// that went with it: there is no account anywhere on the floor's path that
    /// anyone can write, and no rate for anyone to move. See
    /// `sigma_bagwork::floor_reading`.
    ///
    /// Dropping the argument and the account is a WIRE CHANGE to this
    /// instruction, which is permitted because `create_launch_bagwork` is an
    /// APPEND relative to the deployed baseline and has never shipped. Every
    /// pre-existing instruction is untouched.
    pub fn create_launch_bagwork(
        ctx: Context<CreateLaunchBagwork>,
        mode: LaunchMode,
        whitelist_root: [u8; 32],
        delay_seconds: u32,
        tax_bps: u16,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, LaunchpadError::Paused);
        require!(
            (delay_seconds as i64) <= MAX_LAUNCH_DELAY_SECONDS,
            LaunchpadError::DelayTooLong
        );
        // Checked here as well as in the hook program: refusing at creation
        // keeps an over-taxed mint from existing at all, and the DEX would
        // refuse to seed its pool anyway (`is_bagwork_mint_shape`).
        require!(tax_bps <= BAGWORK_MAX_TAX_BPS, LaunchpadError::BagworkTaxTooHigh);
        // ⚠️ FIXED-RAISE PRESALES ARE REFUSED, AND NOT FOR GOLD'S REASON.
        // Gold and Big Red refuse PresaleFixed because it charges no trade fee,
        // so there is no creator leg to redirect. That argument does NOT apply
        // here: a Bagwork tax is a property of the MINT, not a slice of the
        // trade fee, so it would be collected on a presale launch just the same.
        //
        // The real defect is the payout. A fixed-raise settles through
        // `claim_presale`, which transfers each contributor's pro-rata
        // allocation out of the curve vault — on a Bagwork mint that is a TAXED
        // transfer, and `claim_presale` does not gross it up the way
        // `claim_reflections` does. Every contributor would silently receive
        // their allocation minus the tax, with no instruction able to make them
        // whole afterwards. Refused here rather than shipped short: grossing up
        // `claim_presale` is a change to a DEPLOYED instruction's arithmetic and
        // is not this port's to make.
        require!(
            !matches!(mode, LaunchMode::PresaleFixed),
            LaunchpadError::BagworkPresaleFixedUnsupported
        );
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
        // Exactly two extensions, and no third — see the function's docblock
        // for why this clause lives here and the other six live in the hook.
        require_bagwork_extension_set(&ctx.accounts.mint.to_account_info())?;

        let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.bumps.market]];

        // 1. The venue tells the token who its counterparties are (A9), and the
        //    token refuses a mint it does not recognise. The market PDA signs —
        //    the Bagwork program accepts no other opener — and the creator pays.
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
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
                &[market_seeds],
            ),
            tax_bps,
        )?;

        // 2. The curve's supply, exactly as `create_launch` mints it.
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
        // 3. Revoke mint authority → fixed supply forever.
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

        // 4. THE NATIVE-SOL QUOTE LOCK — created by the `init` on the
        //    `quote_lock` slot before this handler ran; all that is left is to
        //    make it self-describing. Its address is ["quote_vault", mint],
        //    which is the address `init_quote_config` must `init` — so from
        //    here on that instruction can never succeed on this market. See
        //    the slot's docblock for why it is that seed and not ["quote",
        //    mint], and `init_quote_config`'s docblock for what a caller sees.
        //
        //    THIS IS THE LAYER THAT MAKES THE UNFLOORED CONFIGURATION
        //    UNREACHABLE, and it is also why the launch stays FLOORED: with no
        //    QuoteConfig, `sigma_bagwork::floor_reading` takes its
        //    `None => (NATIVE_QUOTE, SOL_DECIMALS)` arm, `floor_for_quote`
        //    answers `Some((FLOOR_SOL, NativeSol, 9))`, and §4.6's sub-floor
        //    relief stays available at every bag size. The alternative — a
        //    QuoteConfig written as a native-SOL "sentinel" — would read the
        //    same to bagwork and still brick every trade on this venue, because
        //    six call sites here read a QuoteConfig's mere existence as "this
        //    market is quote-denominated".
        {
            let lock = &mut ctx.accounts.quote_lock;
            lock.mint = mint_key;
            lock.bump = ctx.bumps.quote_lock;
        }

        open_market(
            &mut ctx.accounts.market,
            &mut ctx.accounts.big_red_state,
            &ctx.accounts.config,
            mint_key,
            ctx.accounts.creator.key(),
            mode,
            whitelist_root,
            delay_seconds,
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
        emit!(BagworkLaunched { mint: mint_key, creator: m.creator, tax_bps });
        Ok(())
    }

    /// Pay a wallet its reflections in the launch token (spec §3).
    ///
    /// TWO PROGRAMS, ONE CLAIM, and the split is forced by Solana rather than
    /// chosen: the hook program SETTLES the amount — it keeps the accumulator's
    /// index and each wallet's row — but it cannot PAY, because a transfer hook
    /// cannot transfer the mint it hooks (the runtime refuses the
    /// A→Token-2022→A re-entry). So the venue owns the accumulator vault and
    /// pays what the hook settles.
    ///
    /// ⚠️ THE PAYOUT IS GROSSED UP, AND THE EVENT REPORTS THE NET.
    /// The mint taxes its own claim: a payout of `due` would land `due` minus
    /// the rate in the wallet, so every claim would silently underpay by the
    /// tax (A10 (d)). This pays the smallest gross whose net is at least `due`,
    /// computed on the MINT'S OWN fee schedule for the CURRENT epoch rather
    /// than from `tax_bps`, so it stays correct whatever the extension says.
    /// The withheld slice is not income — the hook sees the vault, a
    /// counterparty, as the source and counts nothing — and it returns to the
    /// vault on the next harvest. A claim's payout is the tax's destination
    /// (A6), not an outflow: it is neither taxed as one nor measured by the
    /// window.
    pub fn claim_reflections<'info>(
        ctx: Context<'_, '_, '_, 'info, ClaimReflections<'info>>,
    ) -> Result<()> {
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
        // net after the withheld fee is at least `due`. The closed form can
        // land one unit short through the extension's own rounding, so it is
        // CORRECTED against `calculate_epoch_fee` rather than trusted — and
        // the correction is bounded (the fee is monotone in the amount and the
        // rate is at most 3%, so at most a couple of steps), never a search.
        let (gross, netted) = {
            let mint_ai = ctx.accounts.mint.to_account_info();
            let data = mint_ai.try_borrow_data()?;
            let st = StateWithExtensions::<
                anchor_spl::token_interface::spl_token_2022::state::Mint,
            >::unpack(&data)?;
            match st.get_extension::<TransferFeeConfig>() {
                Ok(fee_cfg) => {
                    let epoch = Clock::get()?.epoch;
                    let bps =
                        u16::from(fee_cfg.get_epoch_fee(epoch).transfer_fee_basis_points) as u128;
                    // A 100% rate has no finite gross-up. Unreachable on a mint
                    // this program created (tax_bps <= 300, both epochs, and the
                    // config authority is burned) but the arithmetic below
                    // divides by (10_000 - bps), so it is refused rather than
                    // divided by zero.
                    require!(bps < 10_000, LaunchpadError::BagworkMintExtensions);
                    let denom = 10_000u128 - bps;
                    let seed = ((due as u128) * 10_000 + denom - 1) / denom;
                    let mut g = u64::try_from(seed).map_err(|_| LaunchpadError::MathOverflow)?;
                    let mut fee = fee_cfg
                        .calculate_epoch_fee(epoch, g)
                        .ok_or(LaunchpadError::MathOverflow)?;
                    while g.saturating_sub(fee) < due {
                        g = g.checked_add(1).ok_or(LaunchpadError::MathOverflow)?;
                        fee = fee_cfg
                            .calculate_epoch_fee(epoch, g)
                            .ok_or(LaunchpadError::MathOverflow)?;
                    }
                    (g, g.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?)
                }
                // No fee config: nothing is withheld, so the gross IS the net.
                // Not reachable through `create_launch_bagwork`, which refuses
                // a mint without one; kept so the handler is total.
                Err(_) => (due, due),
            }
        };
        // ⚠️ THE POT IS CHECKED BEFORE IT IS SPENT, BECAUSE THE BARE TOKEN-2022
        //    FAILURE IS UNDIAGNOSABLE AND THE FIX IS A CRANK NOBODY CAN GUESS AT.
        // Until the permissionless harvest crank has run, the accumulator vault's
        // SPENDABLE balance is 0 while the entire tax sits as `withheld_amount`
        // inside the TransferFeeAmount extension of whichever accounts received
        // the taxed transfers. Withheld is not spendable: `transfer_checked` reads
        // only the base `amount`, which is why `.amount` below is the right — and
        // the only correct — quantity to compare. So EVERY claim, of any size,
        // fails with a bare Token-2022 `0x1` (insufficient funds) that names
        // neither the vault nor the crank.
        //
        // ⚠️ AND NOTHING ON THIS PATH CAN RUN THAT CRANK. The settlement is
        // two-legged by construction — `withdraw_withheld_to_vault` needs `mint`
        // WRITABLE, `ClaimReflections` carries `mint` read-only, and flipping that
        // flag on an instruction already in the deployed IDL is precisely what
        // verify-deployed-idl-parity §B forbids. A harvest CPI from here is
        // therefore not merely absent, it is unavailable. The honest move is to
        // name the lag and point at the two instructions that clear it.
        //
        // ⚠️ "SHORT" NOW MEANS EXACTLY ONE THING, AND THE MESSAGE SAYS SO.
        // There used to be a second way to get here: the gross-up could ask the
        // vault for more than it held even AFTER a harvest, because the payout is
        // itself taxed and the tax-on-the-tax has to be funded from somebody
        // else's accrual. The founder's hold-back decision closes that mode in
        // sigma-bagwork, and closes it BY CONSTRUCTION rather than by margin:
        // `take_income` credits the index only `WithheldFee::distributable()` —
        // the tax LESS the fee the mint will withhold again when that tax is paid
        // back out — and books the difference as `BagworkConfig.retained_float`.
        // So what every holder is collectively owed is, by that subtraction, never
        // more than a grossed-up payout can deliver. The retained slice is
        // permanent working float, not a leak: holders receive 97% of each tax
        // rather than 100% at a 300 bps rate, which is the documented economics.
        // With mode 2 gone, a short pot IS an un-run crank, and this error says
        // that and nothing else. If it ever fires on a launch whose crank
        // demonstrably ran, the hold-back has regressed — do not widen this
        // check, go read `take_income`.
        require!(
            ctx.accounts.accumulator_vault.amount >= gross,
            LaunchpadError::BagworkAccumulatorShort
        );
        let mint_key = ctx.accounts.mint.key();
        let seeds: &[&[u8]] =
            &[BAGWORK_VAULT_SEED, mint_key.as_ref(), &[ctx.bumps.accumulator_authority]];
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
        emit!(ReflectionsClaimed {
            mint: mint_key,
            owner: ctx.accounts.owner.key(),
            amount: netted,
        });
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
        // Seconds since the market OPENED — the snipe fee's epoch, and the one
        // quantity the gate below has to hand back rather than discard.
        let since_open = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
            // ⚠️ THE OPEN GATE. Every swap, both directions — a gate on buy alone
            // leaves the pre-open window one-directional, which is not a closed
            // market. Placed with the other lifecycle guards so a closed market and
            // a graduated one are refused at the same point.
            //
            // ONE EXCEPTION, by transaction SHAPE (founder 2026-11-06): the
            // creator's buy that is the instruction IMMEDIATELY AFTER this
            // market's create_launch_split_v3 in the SAME transaction — the
            // atomic first buy. Any buy in a separate transaction before the
            // open, the creator's included, is still TradingNotOpen: nothing
            // trades, charts or shows until the delay expires.
            let now = Clock::get()?.unix_timestamp;
            if now < m.trading_starts_at {
                require!(
                    is_bundled_creator_first_buy(&ctx.accounts.user.key(), &m.creator, &m.mint, ctx.remaining_accounts)?,
                    LaunchpadError::TradingNotOpen
                );
            }
            // Clamped at 0: the bundled creator buy runs BEFORE the open, and
            // the snipe fee is measured from it (the creator pays none anyway).
            now.saturating_sub(m.trading_starts_at).max(0)
        };
        require!(sol_in >= MIN_BUY_LAMPORTS, LaunchpadError::TradeTooSmall);

        // ── Fixed-raise presale: a capped contribution, not a curve trade. ──
        if matches!(mode, LaunchMode::PresaleFixed) {
            let (target, contributed) = {
                let m = &ctx.accounts.market;
                (m.fixed_raise_target, m.total_contributed)
            };
            require!(contributed < target, LaunchpadError::RaiseCapReached);
            // Review H-2: the raise has a deadline. After it, money only flows
            // OUT (`refund_presale`) — a contribution that could land after
            // refunds opened would race them and could lift a failed raise over
            // its target with the refunded contributors' tokens.
            require!(
                Clock::get()?.unix_timestamp < presale_deadline(&ctx.accounts.market)?,
                LaunchpadError::PresaleDeadlinePassed
            );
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
        // ── THE SNIPE FEE: OFF THE GROSS, AND BEFORE THE TRADE FEE ──
        // It prices entering early, so it must not be discounted by the trade
        // fee that follows it. Anchored to the OPEN and not to creation: with a
        // creation anchor any delay >= SNIPE_FEE_WINDOW_SECONDS means trading
        // opens after the fee has already decayed to zero, and the anti-snipe is
        // dead code for every delayed launch. That is EVM's E3 defect; see the
        // COUPLING spec in tests/big-red.ts, which is unsatisfiable under it.
        //
        // ⚠️ THE CREATOR IS EXEMPT (review 2026-11-01, mirrors EVM
        // `launchAndBuySplit` / `_buy(.., applySnipeTax=false)`). The creator's
        // first buy rides in the create transaction (or the one right after it),
        // i.e. at since_open 0-2, so without this the party who made the coin
        // paid 99% to hold it. EVERY creator-signed buy in the window is exempt,
        // not only the first: a "first buy" rule lets a bot strip the exemption
        // with a 0.001 SOL buy. `user` is a Signer and `market.creator` is
        // written once at create, so only the creator's own key qualifies;
        // every other signer keeps the exact 9900/4950/2475/0 schedule.
        let buyer_is_creator = ctx.accounts.user.key() == ctx.accounts.market.creator;
        let tax_bps = curve::snipe_fee_bps_for(since_open, buyer_is_creator);
        // The whole fill — snipe fee, trade fee, curve leg, tokens, and the
        // partial-fill clamp that re-prices all three — is ONE pure function
        // shared with buy_v2 and pinned by host tests (curve::quote_buy).
        let curve::BuyFill { snipe_fee, fee, sol_for_curve, tokens_out, .. } = curve::quote_buy(
            virtual_sol,
            virtual_token,
            curve_tokens_left,
            sol_in,
            trade_fee_bps,
            tax_bps,
        )?;
        // InsufficientCurveTokens → MinTokensOutZero → SlippageExceeded, all
        // AFTER the clamp re-pricing. A zero floor is no floor: it let a
        // 99%-taxed creator buy settle silently. (PresaleFixed contributions
        // returned above and are not affected.)
        curve::check_buy_floor(tokens_out, min_tokens_out)?;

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
        // Sigma's leg, and nothing else. It used to be `legs.referral +
        // legs.treasury` — the referral booked as the treasury's — and §1.6
        // moved the referral inside the creator's leg, so this figure must be
        // IDENTICAL whether or not the launch has a partner. verify:fees asserts
        // exactly that on both chains.
        let treasury_cut = legs.treasury;
        // The snipe fee is HELD, exactly like the LP and treasury legs: it rides
        // into the Market PDA now and is released by `graduate` into the pool
        // seed. Accruing it without funding it would leave lp_fee_reserve
        // claiming lamports the PDA does not hold.
        let to_market = sol_for_curve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(treasury_cut))
            .and_then(|v| v.checked_add(snipe_fee))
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
        // Gold (spec §3): a Gold mint's config and vault ride in the remaining
        // accounts with the hook's; None for every other market. Read BEFORE
        // the creator leg moves, so the leg has a destination decided.
        let gold = find_gold_route(
            &ctx.accounts.mint.to_account_info(),
            &ctx.accounts.market.mint,
            ctx.remaining_accounts,
        )?;
        // The fee split (docs/fee-split-pivot-2026-10-11.md): ["split", mint]
        // rides in the remaining accounts too. Some → the creator leg is
        // divided team / dev / holders by the launch's locked ratios, below;
        // None → the LEGACY path, byte for byte what deployed markets trade on.
        let split = find_launch_split(&ctx.accounts.market.mint, ctx.remaining_accounts)?;
        // Every Gold-hooked mint is a SPLIT launch (the Gold create is retired
        // and sigma_gold owned no account when the pivot landed), so a hooked
        // mint whose split is not on the wire is REFUSED — otherwise omitting
        // the split would route the whole leg to the holders and short the
        // team and the dev, which is exactly the routing-around O2 forbids.
        require!(split.is_some() || gold.is_none(), LaunchpadError::SplitMissing);
        // Launch referral (spec §1.6): ["referral", mint] and the partner's
        // wallet ride in the remaining accounts too, and None is the common
        // case. Read beside Gold and for the same reason — the leg's
        // destinations have to be settled before a lamport moves. A split
        // market never reads it: its team wallet IS the referral, at its rate.
        let referral_dest = if split.is_none() {
            find_launch_referral(&ctx.accounts.market.mint, None, ctx.remaining_accounts)?
        } else {
            None
        };
        // The creator leg the trader KEPT: non-zero only inside a Gold
        // market's hour, when nobody is paid it. Reported in the TradeEvent
        // so `sol_amount` stays "what was actually taken". On a split market
        // the hour waives the HOLDERS share only (O4) — team and dev are paid.
        let mut creator_leg_waived: u64 = 0;
        // What a split market paid, for the SplitPaid event: (team, dev, holders).
        let mut split_paid: Option<(u64, u64, u64)> = None;
        if fee > 0 && creator_slice > 0 {
            if creator_fees_handed_over(&ctx.accounts.big_red_state) {
                // ── HANDED OVER (fee sharing): the WHOLE leg to the sharing
                // config's fee vault. Decided BEFORE the split and the legacy
                // arm so nothing below can take a cut: no team, no holders, no
                // dev, no Big Red, no referral.
                //
                // THE GOLDEN HOUR WAIVES THE WHOLE LEG (founder, 2026-11-15,
                // second round): inside the launch's hour the creator's cut is
                // zero, so the config receives nothing and the lamports never
                // leave the buyer; it resumes the second the hour ends. A
                // handed-over market with no hour (no Gold route, or hour 255)
                // never waives. Sigma's and the LP legs rode into the market
                // above from the full `fee` either way.
                //
                // Outside the hour there is no SplitPaid: role 3 of
                // FeeVaultCredited is the whole report, and both would
                // double-count. INSIDE it nothing is credited, so SplitPaid
                // (0, 0, 0, waived) is the one report — the same event, and
                // the same `waived` field, an indexer already reads for the
                // split arm's hour. ──
                creator_leg_waived = pay_handed_over_leg_from_user(
                    &ctx.accounts.market.mint,
                    &ctx.accounts.system_program.to_account_info(),
                    &ctx.accounts.user.to_account_info(),
                    ctx.remaining_accounts,
                    creator_slice,
                    gold.as_ref().map(|g| g.hour_utc),
                )?;
                if creator_leg_waived > 0 {
                    split_paid = Some((0, 0, 0));
                }
            } else if let Some(s) = split.as_ref() {
                // ── SPLIT MARKET: three cuts by ratio, each to its own place. ──
                let cuts = split_cuts(creator_slice, s)?;
                let now = Clock::get()?.unix_timestamp;
                let mut holders_paid: u64 = 0;
                if cuts.holders > 0 {
                    // The holders' share needs the Gold route; a split with a
                    // holders share is a Gold-hooked mint whose config and
                    // vault ride with the hook's accounts on every trade.
                    let g = gold.as_ref().ok_or(LaunchpadError::GoldAccountsMissing)?;
                    if sigma_gold::math::is_gold_hour(now, g.hour_utc) {
                        // Waived: the lamports never leave the buyer.
                        creator_leg_waived = cuts.holders;
                    } else {
                        system_program::transfer(
                            CpiContext::new(
                                ctx.accounts.system_program.to_account_info(),
                                system_program::Transfer {
                                    from: ctx.accounts.user.to_account_info(),
                                    to: g.vault.clone(),
                                },
                            ),
                            cuts.holders,
                        )?;
                        holders_paid = cuts.holders;
                    }
                }
                if s.team_bps > 0 {
                    // Keyed on the SHARE, not the lamport figure — the DEX does
                    // the same — so a trade too small to carry a team lamport
                    // still has to show the team's vault (O2). Review H-1: the
                    // destination is the team's ["fee_vault", team] PDA, which no
                    // outside party can make unpayable.
                    let dest = find_team_destination(s, None, ctx.remaining_accounts)?;
                    if cuts.team > 0 {
                        let top = credit_vault_from_user(
                            &ctx.accounts.system_program.to_account_info(),
                            &ctx.accounts.user.to_account_info(),
                            dest,
                            cuts.team,
                        )?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: s.team_wallet, role: 1, amount: cuts.team, rent_top_up: top });
                    }
                }
                if cuts.dev > 0 {
                    // Big Red redirects the DEV share only (O3): the team's is
                    // the partner's by contract, the holders' is Gold's.
                    if ctx.accounts.big_red_state.enabled {
                        // Rent-funded at enable (configure_big_red) and never
                        // drained below its floor (execute/reclaim), so a
                        // small credit cannot trip the rent-state rule.
                        system_program::transfer(
                            CpiContext::new(
                                ctx.accounts.system_program.to_account_info(),
                                system_program::Transfer {
                                    from: ctx.accounts.user.to_account_info(),
                                    to: ctx
                                        .accounts
                                        .big_red_vault
                                        .as_ref()
                                        .ok_or(LaunchpadError::BigRedVaultMissing)?
                                        .to_account_info(),
                                },
                            ),
                            cuts.dev,
                        )?;
                    } else {
                        // Review H-1/M-1: the creator's ["fee_vault", creator],
                        // not the creator wallet.
                        let creator_key = ctx.accounts.market.creator;
                        let v = find_fee_vault(&creator_key, ctx.remaining_accounts)?;
                        let top = credit_vault_from_user(
                            &ctx.accounts.system_program.to_account_info(),
                            &ctx.accounts.user.to_account_info(),
                            v,
                            cuts.dev,
                        )?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: creator_key, role: 0, amount: cuts.dev, rent_top_up: top });
                    }
                }
                split_paid = Some((cuts.team, cuts.dev, holders_paid));
            } else {
            // ── LEGACY MARKET (no split): exactly the deployed behaviour. ──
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
                // THE REFERRAL SLICE IS TAKEN FIRST, AND OUT OF THIS LEG (§1.6).
                // Whatever destination the launch chose then applies to the
                // remainder — so the three branches below keep their rule
                // untouched and simply route a smaller number. No partner means
                // referral_cut = 0 and every branch is byte-for-byte the
                // behaviour that is live on devnet today.
                let referral_cut = if referral_dest.is_some() { legs.referral } else { 0 };
                let creator_cut = creator_slice
                    .checked_sub(referral_cut)
                    .ok_or(LaunchpadError::MathOverflow)?;
                // GOLD TAKES THE LEG FIRST (D1: one destination per launch, and
                // a Gold mint's hook is not something Big Red's flag can
                // override). Inside the creator's hour the leg is not charged:
                // the lamports simply never leave the buyer. Outside it, the
                // leg goes to the Gold vault for the holders. Sigma's and the
                // LP legs above are computed from the full `fee` either way.
                //
                // ⚠️ THE HOUR DROPS THE WHOLE LEG, PARTNER INCLUDED (§1.2/§1.6).
                // The referral is a slice OF the creator's leg, so a leg that is
                // never charged has no slice to pay out — nobody is paid, and
                // the buyer keeps all 50 bps. Paying the partner inside the hour
                // would mean charging the trader for a leg we just told them was
                // waived.
                let gold_hour = match gold.as_ref() {
                    Some(g) => sigma_gold::math::is_gold_hour(Clock::get()?.unix_timestamp, g.hour_utc),
                    None => false,
                };
                if gold_hour {
                    creator_leg_waived = creator_slice;
                } else {
                    if referral_cut > 0 {
                        // The partner's ["fee_vault", partner] (H-1/M-1).
                        let (partner, rv) =
                            referral_dest.ok_or(LaunchpadError::ReferralWalletMismatch)?;
                        let top = credit_vault_from_user(
                            &ctx.accounts.system_program.to_account_info(),
                            &ctx.accounts.user.to_account_info(),
                            rv,
                            referral_cut,
                        )?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: partner, role: 2, amount: referral_cut, rent_top_up: top });
                    }
                    if creator_cut > 0 {
                        // Where the creator's own remainder goes. Resolved only
                        // when it is used, so a Big Red flag flipped on for a
                        // market whose leg never reaches the vault cannot brick
                        // an honest trade. A failure here still unwinds the
                        // partner's transfer above — the transaction is one.
                        // Gold vault and Big Red vault are PDAs rent-funded at
                        // setup and never drained below their floor, so a
                        // direct credit is safe. The creator's own leg goes to
                        // their ["fee_vault", creator] (H-1/M-1), never the
                        // wallet.
                        let pda_dest = if let Some(g) = gold.as_ref() {
                            Some(g.vault.clone())
                        } else if ctx.accounts.big_red_state.enabled {
                            // BIG RED IS A REDIRECT, NOT AN EXTRA FEE. Enabled, the
                            // creator's own leg goes into the ["bigred", mint] vault to fund
                            // the buyback. It never comes out of the treasury's share.
                            Some(
                                ctx.accounts
                                    .big_red_vault
                                    .as_ref()
                                    .ok_or(LaunchpadError::BigRedVaultMissing)?
                                    .to_account_info(),
                            )
                        } else {
                            None
                        };
                        if let Some(dest) = pda_dest {
                            system_program::transfer(
                                CpiContext::new(
                                    ctx.accounts.system_program.to_account_info(),
                                    system_program::Transfer {
                                        from: ctx.accounts.user.to_account_info(),
                                        to: dest,
                                    },
                                ),
                                creator_cut,
                            )?;
                        } else {
                            let creator_key = ctx.accounts.market.creator;
                            let v = find_fee_vault(&creator_key, ctx.remaining_accounts)?;
                            let top = credit_vault_from_user(
                                &ctx.accounts.system_program.to_account_info(),
                                &ctx.accounts.user.to_account_info(),
                                v,
                                creator_cut,
                            )?;
                            emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: creator_key, role: 0, amount: creator_cut, rent_top_up: top });
                        }
                    }
                }
            }
            }
            // treasury_cut is NOT transferred — it rode into the market PDA
            // above and accrues in protocol_fee_reserve until graduation.
        }

        // The buyer's ATA, created here when it does not exist yet (a no-op
        // when it does) — the client no longer sends its own create-ATA
        // instruction ahead of the creator's atomic first buy.
        anchor_spl::associated_token::create_idempotent(CpiContext::new(
            ctx.accounts.associated_token_program.to_account_info(),
            anchor_spl::associated_token::Create {
                payer: ctx.accounts.user.to_account_info(),
                associated_token: ctx.accounts.user_token.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
            },
        ))?;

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
        //
        // THE SNIPE FEE LANDS HERE, which is EVM's `snipeTaxToLp` deploy
        // default: what the snipers pay seeds the pool the market graduates
        // into, rather than leaving as protocol revenue. There is deliberately
        // NO flag — EVM's is an immutable constructor argument, and the Solana
        // twin would be a new Config field, i.e. a second layout change and a
        // parameter with no product decision behind it.
        m.lp_fee_reserve = m
            .lp_fee_reserve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(snipe_fee))
            .ok_or(LaunchpadError::MathOverflow)?;
        // Every trade resets the stall clock — that is what makes the
        // sweep measure staleness rather than age.
        m.last_activity_at = Clock::get()?.unix_timestamp;
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(treasury_cut)
            .ok_or(LaunchpadError::MathOverflow)?;
        // Review L-4: the curve SOLD OUT. Lock it (pump.fun's `complete`) so
        // `graduate` sees exactly zero curve tokens left — graduation now
        // requires full sellout, so no unsold curve inventory is ever left
        // stranded in the vault after migrate. Status stays Active until
        // `graduate` runs; buys/sells are refused meanwhile (`!finalized`).
        if m.real_token_reserves == 0 && !matches!(m.launch_mode, LaunchMode::PresaleFixed) {
            m.finalized = true;
            emit!(CurveSoldOut { mint: m.mint, real_sol_reserves: m.real_sol_reserves });
        }
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: true,
            // What was ACTUALLY taken, not what was offered. On a clamped
            // graduating buy these differ, and the indexer reads this field
            // straight into raisedLamports/volume. Inside a Gold market's
            // hour the creator leg was never taken, so it is not counted.
            sol_amount: sol_for_curve
                .checked_add(fee)
                .and_then(|v| v.checked_sub(creator_leg_waived))
                .ok_or(LaunchpadError::MathOverflow)?,
            token_amount: tokens_out,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
            // NOT folded into sol_amount. That field is what the curve consumed
            // and the indexer reads it straight into raisedLamports and volume;
            // the tax is neither. EVM's Trade event splits them the same way.
            snipe_fee,
        });
        if let Some((team, dev, holders)) = split_paid {
            emit!(SplitPaid { mint: m.mint, trader: ctx.accounts.user.key(), is_buy: true, team, dev, holders, waived: creator_leg_waived });
        }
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
            // ⚠️ THE OPEN GATE. Every swap, both directions — a gate on buy alone
            // leaves the pre-open window one-directional, which is not a closed
            // market. Placed with the other lifecycle guards so a closed market and
            // a graduated one are refused at the same point.
            require!(
                Clock::get()?.unix_timestamp >= m.trading_starts_at,
                LaunchpadError::TradingNotOpen
            );
            require!(!matches!(m.launch_mode, LaunchMode::PresaleFixed), LaunchpadError::SellDisabled);
        }
        require!(tokens_in > 0, LaunchpadError::TradeTooSmall);

        // ── MEASURE WHAT ARRIVES, THEN PRICE IT ──
        // ⚠️ THIS MOVE USED TO HAPPEN AFTER THE PRICING, AND ON A BAGWORK MINT
        // THAT IS A DRAIN. A Bagwork mint's transfer-fee extension WITHHOLDS
        // its tax on the way in (spec §2), so the vault receives
        // `tokens_in - tax` while the old order priced, credited
        // `real_token_reserves` and paid lamports out on the full `tokens_in`.
        // Every sell would have taken SOL for up to 3% of tokens the curve
        // never received, and `real_token_reserves` would have claimed a
        // balance the vault does not hold — the launchpad's half of exactly the
        // defect the DEX's `swap` had, and the reason the guard widening and
        // this fix are ONE DEPLOY. Admitting Bagwork mints without this
        // bricks pools; shipping this without the guard changes nothing.
        //
        // Measuring the DELTA rather than computing `tokens_in - fee` is
        // deliberate: the extension's rounding, its maximum-fee cap and any
        // future fee shape are then facts we read instead of arithmetic we
        // mirror. For a plain mint `received == tokens_in` and nothing below
        // changes.
        //
        // It is also the right ORDER for the hook: a Bagwork wall or a
        // paper-hands excess refuses the sale inside this transfer, before any
        // lamport has moved. The seller's slippage floor is still checked
        // against what they will actually receive — `min_sol_out` is applied to
        // `sol_out` below, which is now derived from `received`.
        //
        // THE ONE OBSERVABLE DIFFERENCE FOR A PLAIN MINT is which error a
        // doomed sell reports, not whether it is refused: a seller who is both
        // short of tokens and past their slippage floor used to see
        // SlippageExceeded and now sees the token program's insufficient-funds
        // error. Either way the transaction reverts atomically and nothing
        // moves — the transfer cannot be "already done" when a later line
        // fails. The client reads better for it, not worse:
        // describeTxError.ts gives SPL code 1 the sentence "this wallet does
        // not hold enough of the token", while SlippageExceeded is not in its
        // launchpad map at all and falls through to the generic sentence.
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
        // `.amount` is a snapshot taken at deserialization; without this it
        // still reads `vault_before` and `received` is always 0.
        ctx.accounts.vault_token.reload()?;
        let received = ctx
            .accounts
            .vault_token
            .amount
            .checked_sub(vault_before)
            .ok_or(LaunchpadError::MathOverflow)?;
        // A transfer whose entire amount was withheld buys nothing.
        // ⚠️ THIS USED TO CLAIM IT ALSO STOPPED DUST SELLS FROM REWRITING
        // `last_activity_at`. It did not — a 1-base-unit sell passed this and
        // reset the stall clock (review L-3). That job is now done by
        // MIN_ACTIVITY_LAMPORTS at the state update below.
        require!(received > 0, LaunchpadError::TradeTooSmall);

        let (virtual_sol, virtual_token) = {
            let m = &ctx.accounts.market;
            (m.virtual_sol, m.virtual_token)
        };
        // ⚠️ CLAMP, DO NOT REVERT — and re-derive the fee on the clamped gross.
        // ── 2026-11-01 (review L-1): the drift described below NO LONGER
        // EXISTS. curve.rs now rounds every division in the curve's favour, so
        // k never shrinks and a full-circulating-supply sell quotes AT MOST
        // real_sol_reserves (sigma_curve_fuzz.py §3 measures 0 over-quotes).
        // The clamp is kept as a pure safety net — it can no longer bind on a
        // market created after the fix, and on a pre-fix market it still pays
        // out exactly what the curve holds. Historical note follows.
        // buy_tokens_out USED TO FLOOR new_vt in the buyer's favour,
        // so k = virtual_sol * virtual_token shrank by (k mod new_vs) on every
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
        // `received`, NOT `tokens_in` — see the measurement above.
        let mut sol_out_gross = curve::sell_sol_out(virtual_sol, virtual_token, received)?;
        {
            let m = &ctx.accounts.market;
            if sol_out_gross > m.real_sol_reserves {
                sol_out_gross = m.real_sol_reserves;
            }
        }
        // Review L-1: with the payout floored, a dust sell can be worth 0
        // lamports. Refused rather than settled for nothing (it would otherwise
        // move tokens into the curve for free and, pre-L-3, reset the clock).
        require!(sol_out_gross > 0, LaunchpadError::SellWorthNothing);
        let fee = curve::fee_cut(sol_out_gross, trade_fee_bps)?;
        let sol_out = sol_out_gross.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        // Slippage is checked AFTER the fee legs are paid (below), on what the
        // seller actually receives: a one-time recipient-vault rent top-up
        // comes out of the proceeds (review M-1), so it must be inside the floor.
        // Sum of every vault top-up this sell paid out of the seller's proceeds.
        let mut seller_top_up: u64 = 0;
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
        // Sigma's leg alone — see `buy`. Identical with and without a partner.
        let treasury_cut = legs.treasury;
        // Gold (spec §3) — see `buy`. On a sell the waived leg is paid OUT
        // with the proceeds: the seller receives sol_out + the creator leg.
        let gold = find_gold_route(
            &ctx.accounts.mint.to_account_info(),
            &ctx.accounts.market.mint,
            ctx.remaining_accounts,
        )?;
        // The fee split — see `buy`. Some → three cuts debited from the
        // market; None → the legacy path. A hooked mint must show its split
        // (`SplitMissing`) — see `buy`.
        let split = find_launch_split(&ctx.accounts.market.mint, ctx.remaining_accounts)?;
        require!(split.is_some() || gold.is_none(), LaunchpadError::SplitMissing);
        // Launch referral (spec §1.6) — see `buy`. Same accounts, same None in
        // the common case; the only difference is that the payer here is the
        // curve, not the trader. Never read on a split market.
        let referral_dest = if split.is_none() {
            find_launch_referral(&ctx.accounts.market.mint, None, ctx.remaining_accounts)?
        } else {
            None
        };
        let mut creator_leg_waived: u64 = 0;
        let mut split_paid: Option<(u64, u64, u64)> = None;
        if fee > 0 && creator_slice > 0 {
            if creator_fees_handed_over(&ctx.accounts.big_red_state) {
                // ── HANDED OVER — see `buy`. The curve pays the whole leg
                // to the config's vault; inside the launch's Golden Hour it
                // pays it back to the SELLER instead, and SplitPaid
                // (0, 0, 0, waived) reports it. ──
                let (top, waived) = pay_handed_over_leg_from_market(
                    &ctx.accounts.market,
                    &ctx.accounts.user.to_account_info(),
                    ctx.remaining_accounts,
                    creator_slice,
                    gold.as_ref().map(|g| g.hour_utc),
                )?;
                seller_top_up = seller_top_up.checked_add(top).ok_or(LaunchpadError::MathOverflow)?;
                creator_leg_waived = waived;
                if waived > 0 {
                    split_paid = Some((0, 0, 0));
                }
            } else if let Some(s) = split.as_ref() {
                // ── SPLIT MARKET — see `buy`. The holders cut, inside the
                // hour, goes BACK to the seller with their proceeds. ──
                let cuts = split_cuts(creator_slice, s)?;
                let now = Clock::get()?.unix_timestamp;
                let mut holders_paid: u64 = 0;
                if cuts.holders > 0 {
                    let g = gold.as_ref().ok_or(LaunchpadError::GoldAccountsMissing)?;
                    if sigma_gold::math::is_gold_hour(now, g.hour_utc) {
                        debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), cuts.holders)?;
                        creator_leg_waived = cuts.holders;
                    } else {
                        debit_market(&ctx.accounts.market, g.vault, cuts.holders)?;
                        holders_paid = cuts.holders;
                    }
                }
                if s.team_bps > 0 {
                    // The team's ["fee_vault", team] (H-1/M-1).
                    let dest = find_team_destination(s, None, ctx.remaining_accounts)?;
                    if cuts.team > 0 {
                        let top = credit_vault_from_market(&ctx.accounts.market, dest, cuts.team)?;
                        seller_top_up = seller_top_up.checked_add(top).ok_or(LaunchpadError::MathOverflow)?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: s.team_wallet, role: 1, amount: cuts.team, rent_top_up: top });
                    }
                }
                if cuts.dev > 0 {
                    if ctx.accounts.big_red_state.enabled {
                        let dest = ctx
                            .accounts
                            .big_red_vault
                            .as_ref()
                            .ok_or(LaunchpadError::BigRedVaultMissing)?
                            .to_account_info();
                        debit_market(&ctx.accounts.market, &dest, cuts.dev)?;
                    } else {
                        let creator_key = ctx.accounts.market.creator;
                        let v = find_fee_vault(&creator_key, ctx.remaining_accounts)?;
                        let top = credit_vault_from_market(&ctx.accounts.market, v, cuts.dev)?;
                        seller_top_up = seller_top_up.checked_add(top).ok_or(LaunchpadError::MathOverflow)?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: creator_key, role: 0, amount: cuts.dev, rent_top_up: top });
                    }
                }
                split_paid = Some((cuts.team, cuts.dev, holders_paid));
            } else {
            // ── LEGACY MARKET (no split): exactly the deployed behaviour. ──
            if creator_slice > 0 {
                // The partner's slice comes out of this leg and is taken first;
                // the destination rule below then applies to the remainder. See
                // the long note in `buy`.
                let referral_cut = if referral_dest.is_some() { legs.referral } else { 0 };
                let creator_cut = creator_slice
                    .checked_sub(referral_cut)
                    .ok_or(LaunchpadError::MathOverflow)?;
                let gold_hour = match gold.as_ref() {
                    Some(g) => sigma_gold::math::is_gold_hour(Clock::get()?.unix_timestamp, g.hour_utc),
                    None => false,
                };
                if gold_hour {
                    // The whole leg goes back to the seller with their proceeds,
                    // partner's slice included (§1.2): a leg that is not charged
                    // has no slice to pay.
                    debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), creator_slice)?;
                    creator_leg_waived = creator_slice;
                } else {
                    if referral_cut > 0 {
                        // The partner's ["fee_vault", partner] (H-1/M-1).
                        let (partner, rv) =
                            referral_dest.ok_or(LaunchpadError::ReferralWalletMismatch)?;
                        let top = credit_vault_from_market(&ctx.accounts.market, rv, referral_cut)?;
                        seller_top_up = seller_top_up.checked_add(top).ok_or(LaunchpadError::MathOverflow)?;
                        emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: partner, role: 2, amount: referral_cut, rent_top_up: top });
                    }
                    if creator_cut > 0 {
                        if let Some(g) = gold.as_ref() {
                            debit_market(&ctx.accounts.market, g.vault, creator_cut)?;
                        } else if ctx.accounts.big_red_state.enabled {
                            // Big Red redirects the creator's OWN leg.
                            let dest = ctx
                                .accounts
                                .big_red_vault
                                .as_ref()
                                .ok_or(LaunchpadError::BigRedVaultMissing)?
                                .to_account_info();
                            debit_market(&ctx.accounts.market, &dest, creator_cut)?;
                        } else {
                            // The creator's ["fee_vault", creator] (H-1/M-1).
                            let creator_key = ctx.accounts.market.creator;
                            let v = find_fee_vault(&creator_key, ctx.remaining_accounts)?;
                            let top = credit_vault_from_market(&ctx.accounts.market, v, creator_cut)?;
                            seller_top_up = seller_top_up.checked_add(top).ok_or(LaunchpadError::MathOverflow)?;
                            emit!(FeeVaultCredited { mint: ctx.accounts.market.mint, recipient: creator_key, role: 0, amount: creator_cut, rent_top_up: top });
                        }
                    }
                }
            }
            }
            // Not debited: HELD in protocol_fee_reserve until graduation.
            // lp_cut is deliberately NOT debited: it stays in the Market PDA as
            // the pool seed, so the PDA gives up sol_out_gross - lp_cut while
            // real_sol_reserves drops by the full gross.
        }

        // SOL out: market PDA → user, LESS any one-time vault rent top-up the
        // legs above took out of the proceeds. Moved AFTER the legs (it used to
        // run first) so that figure is known; the transaction is atomic either
        // way. The slippage floor applies to what actually lands.
        let seller_receives = sol_out
            .checked_sub(seller_top_up)
            .ok_or(LaunchpadError::FeeVaultTopUpExceedsProceeds)?;
        require!(seller_receives >= min_sol_out, LaunchpadError::SlippageExceeded);
        debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), seller_receives)?;

        let m = &mut ctx.accounts.market;
        m.virtual_token = m.virtual_token.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_sol = m.virtual_sol.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(sol_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        // Only a MEANINGFUL sell resets the stall clock (review L-3): buys are
        // floored at MIN_BUY_LAMPORTS, and a sell must carry the same gross
        // value, or one dust sell per 89 days held a dead market off the sweep.
        if sol_out_gross >= MIN_ACTIVITY_LAMPORTS {
            m.last_activity_at = Clock::get()?.unix_timestamp;
        }
        m.protocol_fee_reserve = m
            .protocol_fee_reserve
            .checked_add(treasury_cut)
            .ok_or(LaunchpadError::MathOverflow)?;
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: false,
            // What the seller actually received: inside a Gold market's hour
            // the creator leg came back to them with the proceeds.
            sol_amount: seller_receives
                .checked_add(creator_leg_waived)
                .ok_or(LaunchpadError::MathOverflow)?,
            // What the curve ABSORBED — equal to tokens_in for a plain mint,
            // net of the Bagwork tax for a Bagwork one. Reporting tokens_in
            // would publish a volume the reserves never saw.
            token_amount: received,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
            // A sell is never sniped. Taxing the exit would charge the victims
            // of the snipe rather than the snipers.
            snipe_fee: 0,
        });
        if let Some((team, dev, holders)) = split_paid {
            emit!(SplitPaid { mint: m.mint, trader: ctx.accounts.user.key(), is_buy: false, team, dev, holders, waived: creator_leg_waived });
        }
        Ok(())
    }

    /// Graduate — permissionless once the threshold (curve) or cap (fixed) is
    /// met. Locks the curve, reserves LP SOL + tokens, emits `Graduated`.
    /// (Pool open = the Sigma DEX `migrate` CPI, wired once that program lands.)
    pub fn graduate(ctx: Context<Graduate>) -> Result<()> {
        let (mode, real_sol, real_tokens, total_contrib, target, grad_fee_bps) = {
            let m = &ctx.accounts.market;
            require!(m.status == MarketStatus::Active, LaunchpadError::AlreadyGraduated);
            (
                m.launch_mode,
                m.real_sol_reserves,
                m.real_token_reserves,
                m.total_contributed,
                m.fixed_raise_target,
                ctx.accounts.config.graduation_fee_bps,
            )
        };
        let raised = if matches!(mode, LaunchMode::PresaleFixed) {
            require!(total_contrib >= target, LaunchpadError::NotGraduatable);
            total_contrib
        } else {
            // Review L-4: a curve graduates at FULL SELLOUT, not at the SOL
            // threshold. Graduating at `real_sol >= threshold` left up to
            // ~13,043 whole tokens of curve inventory in the vault after
            // migrate with no instruction that could ever move them — supply
            // that was minted, counted as circulating by indexers, and owned by
            // nobody. Sellout is pump.fun's own trigger (`complete`), and the
            // curve constants put the sellout raise at ≈85.005 SOL, i.e. at or
            // above the old threshold (sigma_curve_fuzz.py §6), so the pool is
            // seeded with at least what the threshold promised. It is also
            // denomination-agnostic, which the lamport threshold never was for
            // a quote market. `graduation_sol_threshold` is no longer read here.
            require!(real_tokens == 0, LaunchpadError::CurveNotSoldOut);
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
        // ONE helper, shared with `sweep_stalled_lp_reserve`: the branch that
        // used to live inline here was copied into the sweep, where nothing
        // could execute it. See pay_treasury_leg for the checks (mint, token
        // program, destination owner) and for why the two must not each carry
        // a copy.
        pay_treasury_leg(
            &ctx.accounts.market,
            &ctx.accounts.treasury,
            &ctx.accounts.quote_config,
            ctx.accounts.market_quote_vault.as_ref(),
            ctx.accounts.treasury_quote.as_ref(),
            ctx.accounts.quote_mint.as_ref(),
            ctx.accounts.quote_token_program.as_ref(),
            treasury_leg,
        )?;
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

    /// Review H-2 (2026-11-01) — refund a FAILED fixed raise.
    ///
    /// Callable by each contributor for their own row once the raise's
    /// deadline has passed without reaching `fixed_raise_target`. Returns the
    /// full contribution — PresaleFixed takes NO trade, snipe or creator fee on
    /// the way in (the branch in `buy` moves `amount` and nothing else into
    /// the Market PDA), so there is no fee to return or to keep — and closes the
    /// Contribution row to the contributor, returning its rent too.
    ///
    /// `total_contributed` and `real_sol_reserves` are decremented so the
    /// market's books still balance against its lamports, and so a market whose
    /// every contributor has refunded reads as an empty raise.
    pub fn refund_presale(ctx: Context<RefundPresale>) -> Result<()> {
        let amount = ctx.accounts.contribution.amount;
        {
            let m = &ctx.accounts.market;
            require!(matches!(m.launch_mode, LaunchMode::PresaleFixed), LaunchpadError::WrongMode);
            require!(m.status == MarketStatus::Active, LaunchpadError::PresaleNotRefundable);
            require!(
                Clock::get()?.unix_timestamp >= presale_deadline(m)?,
                LaunchpadError::PresaleNotRefundable
            );
            require!(m.total_contributed < m.fixed_raise_target, LaunchpadError::PresaleNotRefundable);
        }
        require!(!ctx.accounts.contribution.claimed, LaunchpadError::AlreadyClaimed);
        require!(amount > 0, LaunchpadError::NothingToClaim);

        // The user is the transaction's own signer and is credited a sum that
        // is at least rent of the closed Contribution row, so this credit can
        // never trip the rent-state rule (M-1).
        debit_market(&ctx.accounts.market, &ctx.accounts.user.to_account_info(), amount)?;

        ctx.accounts.contribution.amount = 0;
        let m = &mut ctx.accounts.market;
        m.total_contributed = m.total_contributed.checked_sub(amount).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(amount).ok_or(LaunchpadError::MathOverflow)?;
        emit!(PresaleRefunded {
            mint: m.mint,
            contributor: ctx.accounts.user.key(),
            amount,
            total_contributed: m.total_contributed,
        });
        Ok(())
    }

    /// Review L-5 (2026-11-01) — close a Contribution row that can no longer
    /// matter and return its rent to the user.
    ///
    /// `Buy` carries `contribution` as `init_if_needed` on EVERY buy (the slot
    /// is part of the frozen wire format, see the Buy struct), so every curve
    /// buyer pays ~0.0012 SOL rent for a row that stays all-zero forever.
    /// Closable when it holds nothing (`amount == 0`: every curve-mode row, and
    /// a refunded presale row) or when its presale allocation has been claimed.
    ///
    /// CLAIM ACCOUNTING IS UNAFFECTED: `claim_presale` prices each row as
    /// `amount * real_token_reserves / total_contributed`, and none of those
    /// three is changed by a close; a closed claimed row cannot be re-claimed
    /// because a re-created row starts at amount 0 (`NothingToClaim`), and a
    /// graduated presale refuses new contributions.
    pub fn close_contribution(ctx: Context<CloseContribution>) -> Result<()> {
        let c = &ctx.accounts.contribution;
        require!(c.amount == 0 || c.claimed, LaunchpadError::ContributionNotClosable);
        emit!(ContributionClosed {
            market: ctx.accounts.market.key(),
            user: ctx.accounts.user.key(),
        });
        Ok(())
    }

    /// Review H-1 (2026-11-01) — the recipient drains their fee vault.
    ///
    /// ["fee_vault", recipient] accrues the creator / team / referral shares of
    /// every SOL-market trade in place of a direct transfer to the wallet (see
    /// FEE_VAULT_SEED). Everything above the rent-exempt floor goes to the
    /// recipient, who must sign; the floor stays so the vault is never left
    /// in the 0 < lamports < rent state the next trade's credit would trip on.
    pub fn claim_fee_vault(ctx: Context<ClaimFeeVault>) -> Result<()> {
        let rent_min = Rent::get()?.minimum_balance(0);
        let have = ctx.accounts.fee_vault.lamports();
        let amount = have.saturating_sub(rent_min);
        require!(amount > 0, LaunchpadError::FeeVaultEmpty);
        let recipient = ctx.accounts.recipient.key();
        let seeds: &[&[u8]] = &[FEE_VAULT_SEED, recipient.as_ref(), &[ctx.bumps.fee_vault]];
        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.fee_vault.to_account_info(),
                    to: ctx.accounts.recipient.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        emit!(FeeVaultClaimed { recipient, amount });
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
        // Fee sharing: a market handed over BEFORE it migrates seeds its pool
        // with the sharing config as the creator, so the DEX pays the whole
        // leg there from the first swap. (One handed over AFTER has its pool
        // repointed by `hand_over_creator_fees` itself.) The slot is
        // seeds-bound, so the keeper cannot leave the record out.
        let creator = migrate_pool_creator(&ctx.accounts.creator_handoff, &mint_key, creator)?;
        // ── 0. THE MIGRATION FEE (review 2026-11-01) — see MIGRATION_FEE_LAMPORTS.
        // Decided before anything moves. On a SOL market it comes off the
        // curve's SOL first, so everything below seeds `pool_sol`, not
        // `lp_sol`; on a quote market the payer pays it in SOL and the quote
        // leg is untouched.
        let is_quote_market = !ctx.accounts.quote_config.data_is_empty();
        let pool_sol = migration_pool_sol(lp_sol, is_quote_market)?;
        if is_quote_market {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.payer.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                ),
                MIGRATION_FEE_LAMPORTS,
            )?;
        } else {
            // Market PDA → treasury, lamport debit. The treasury receives
            // 0.015 SOL, above the rent-exempt minimum of an empty account, so
            // this credit can never trip the rent-state rule; `debit_market`
            // keeps the Market PDA itself rent-exempt.
            //
            // ⚠️ DEBITED AFTER seed_pool, NOT HERE (2026-11-06). A direct
            // lamport move whose two sides straddle a CPI unbalances the
            // caller: seed_pool is passed the market (its authority) but not
            // the treasury, so at that CPI the runtime would see the market's
            // debit synced and the treasury's credit not —
            // UnbalancedInstruction ("sum of account balances before and after
            // instruction do not match"), and no SOL market could migrate
            // (tests/full-cycle.ts STAGE 4). The amount is decided here; the
            // lamports move at the end, after the last CPI.
        }
        emit!(MigrationFeePaid {
            mint: mint_key,
            fee: MIGRATION_FEE_LAMPORTS,
            from_curve: !is_quote_market,
            pool_sol,
        });
        let lp_sol = pool_sol;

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
        // 1a. ── MAKE THE SEED WHOLE ON A BAGWORK MINT ────────────────────────
        // A Bagwork mint's fee extension just withheld its tax on that move,
        // inside the DESTINATION — the pool's own vault. That is the venue's
        // own tokens moving between the venue's own accounts, which is not a
        // taxed movement (A9's corollary, I38), and the hook counted no income
        // on it. So the withheld slice goes straight back into the account it
        // was taken from, and it must happen HERE: `seed_pool` does not
        // receive, it SNAPSHOTS whatever the vault already holds, and `migrate`
        // is ONE-SHOT on a finalized market. A pool seeded short is seeded
        // short forever, with up to 3% of the launch's liquidity stranded as
        // withheld fees and the locked-liquidity figure overstating the vault.
        //
        // None on a plain launch — `find_bagwork_route` reads the MINT, so this
        // is unreachable for a mint that is not hooked by sigma_bagwork, and no
        // pre-existing caller passes anything new.
        if let Some((bagwork_program, bagwork_config)) = find_bagwork_route(
            &ctx.accounts.mint.to_account_info(),
            &mint_key,
            ctx.remaining_accounts,
        )? {
            let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market_bump]];
            sigma_bagwork::cpi::restore_venue_transfer(CpiContext::new_with_signer(
                bagwork_program.clone(),
                sigma_bagwork::cpi::accounts::RestoreVenueTransfer {
                    authority: ctx.accounts.market.to_account_info(),
                    config: bagwork_config.clone(),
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

        // 4. The SOL market's migration fee — moved after every CPI (see 0.).
        if !is_quote_market {
            debit_market(&ctx.accounts.market, &ctx.accounts.treasury.to_account_info(), MIGRATION_FEE_LAMPORTS)?;
        }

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
        // Fee sharing: a handed-over market's Big Red is closed for good —
        // enable AND disable alike, because either call rewrites
        // `buyback_bps`, which is where the handed-over flag lives.
        // INVARIANT: handed over ⇒ Big Red can never be enabled ⇒
        // `execute_big_red` (which requires `enabled`) never reaches the DEX
        // with a `creator` that is no longer `pool.creator`.
        require!(
            !creator_fees_handed_over(&ctx.accounts.big_red_state),
            LaunchpadError::CreatorFeesHandedOver
        );
        // Also what keeps the sentinel (u16::MAX) unwritable from here.
        require!(buyback_bps <= 10_000, LaunchpadError::BigRedBadConfig);
        // Fixed-raise presales charge no trade fee, so the vault could never
        // accrue from the curve — disallow enabling Big Red there (avoids an
        // inert, one-shot-burning config).
        require!(
            !enabled || !matches!(ctx.accounts.market.launch_mode, LaunchMode::PresaleFixed),
            LaunchpadError::BigRedWrongMode
        );
        // Gold and Big Red are exclusive (D1): a Gold market's creator leg
        // reflects to holders on every trade whatever this flag says, so
        // enabling Big Red here would only ever buy an inert config. This
        // struct cannot name the mint without moving its wire, so the client
        // passes it as a remaining account and a Gold mint is refused.
        if enabled {
            // A SPLIT market (every launch since the fee-split pivot) is a
            // Gold-hooked mint whose creator leg is divided team / dev /
            // holders: Big Red redirects the DEV share, so it needs one (O3).
            // The Gold refusal below is for LEGACY Gold markets, whose whole
            // leg already has a destination. The client appends the mint and,
            // when the market has one, the ["split", mint] config.
            match find_launch_split(&ctx.accounts.market.mint, ctx.remaining_accounts)? {
                Some(s) => require!(s.dev_bps > 0, LaunchpadError::BigRedNothingToRedirect),
                None => refuse_gold_mint_if_passed(
                    &ctx.accounts.market.mint,
                    ctx.remaining_accounts,
                    LaunchpadError::GoldMarket,
                )?,
            }
        }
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
    /// pool's SOL reserves cross `big_red_target_sol` — but ONLY while the pool
    /// is in the STANDARD tier (a LARGE-tier pool's thin fee can't be protected
    /// by the size cap, so it requires a MANUAL fire). The tier is the DEX's
    /// own per-swap computation from the pool's reserves and the mint's supply
    /// at the moment of the fire (`big_red::pool_is_large`) — never the stored
    /// `Pool.large_cap`. MANUAL path requires the creator (or config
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
    pub fn execute_big_red<'info>(ctx: Context<'_, '_, '_, 'info, ExecuteBigRed<'info>>) -> Result<()> {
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
        // fee, so an atomic sandwich is not profitable. A pool in the LARGE
        // tier (thin fee) is NOT protected by the cap and is keeper-gated below. Excess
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
        //
        // ⚠️ `large_cap` IS COMPUTED, NOT READ. It was `pool0.large_cap` — a
        // stored flag the DEX no longer prices anything from, `false` on every
        // pool, which would have left this gate permanently open on pools the
        // DEX charges 30 bps. It is now the tier the DEX will charge the very
        // next swap: the same helper, the same pre-trade reserves, the same
        // live supply. A quote pool is never LARGE (the DEX pins it to
        // STANDARD), decided as the DEX decides it — by its own
        // ["pool_quote", mint] account, not by this program's quote config.
        // Why a tier that a trade can move still protects AUTO: constants.rs,
        // MAX_BIGRED_POOL_FRACTION_BPS.
        let pool_is_quote = !ctx.accounts.pool_quote.data_is_empty();
        let large_cap = big_red::pool_is_large(&pool0, pool_is_quote, ctx.accounts.mint.supply);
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
            // LEG A is the first swap after `pool0` was read, so `large_cap`
            // above IS its pre-trade tier.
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
                )
                // The pool moves the launch mint inside this CPI; on a hooked
                // mint it needs the hook's accounts, which arrive here as this
                // instruction's remaining accounts and are forwarded whole.
                .with_remaining_accounts(ctx.remaining_accounts.to_vec()),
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
                //
                // THE TIER IS RECOMPUTED TOO. LEG A was a buy: it can carry the
                // pool across the line, and the DEX prices this swap from the
                // reserves as LEG A left them. Reusing LEG A's tier here (as
                // this line did while the tier was a stored flag) would quote
                // 130 bps against a 30-bps fill or the reverse. The mint is
                // reloaded for the same reason the pool is re-read: the DEX
                // reads the LIVE supply, so this does.
                let pool1 = read_pool(&ctx.accounts.pool.to_account_info())?;
                ctx.accounts.mint.reload()?;
                let large_b = big_red::pool_is_large(&pool1, pool_is_quote, ctx.accounts.mint.supply);
                let (sr, tr) = (pool1.sol_reserves, pool1.token_reserves);
                let quote =
                    big_red::expected_buy_out(lp_buy_sol, sr, tr, large_b, pool1.graduated)?;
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
                    )
                    .with_remaining_accounts(ctx.remaining_accounts.to_vec()),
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
                            )
                            .with_remaining_accounts(ctx.remaining_accounts.to_vec()),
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
        // ── THE SAME HELPER `graduate` PAYS THROUGH, NOT A COPY OF ITS BRANCH ──
        // ⚠️ RUNTIME COVERAGE: SHARED-HELPER IDENTITY, NOT DIRECT EXECUTION.
        // No test executes this instruction on a quote market (the 90-day gate
        // above cannot be warped on a test validator). The branch used to be an
        // inline copy of graduate's, with the two destination checks — correct
        // by reading, executed by nothing. Now it IS graduate's: pay_treasury_leg
        // is one function, and graduate's quote path is driven for real
        // (freshQuoteGraduated in tests/big-red.ts). The suite pins that
        // identity structurally. The caller here is ANONYMOUS, so the helper's
        // destination pinning is what stops them naming their own account.
        pay_treasury_leg(
            &ctx.accounts.market,
            &ctx.accounts.treasury,
            &ctx.accounts.quote_config,
            ctx.accounts.market_quote_vault.as_ref(),
            ctx.accounts.treasury_quote.as_ref(),
            ctx.accounts.quote_mint.as_ref(),
            ctx.accounts.quote_token_program.as_ref(),
            amount,
        )?;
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
        // Gold is SOL-denominated in this release (spec §3: SOL markets fully,
        // quote markets a clear refusal): the reflection vault holds lamports
        // and the hour rule is wired into `buy`/`sell`. A LEGACY Gold mint on
        // the quote path is refused before anything moves. A SPLIT market is
        // Gold-hooked by construction and may pair exactly when it gives the
        // holders nothing (O6) — `init_quote_config` refused it otherwise, and
        // the arm below refuses a holders cut again, belt and braces.
        let split = find_launch_split(&ctx.accounts.market.mint, ctx.remaining_accounts)?;
        // A hooked mint is a split launch and must show its split (SplitMissing);
        // a split may pair exactly when it gives the holders nothing (O6).
        require!(
            split.is_some() || !mint_hooked_by(&ctx.accounts.mint.to_account_info(), &GOLD_PROGRAM_ID)?,
            LaunchpadError::SplitMissing
        );
        refuse_unfloored_bagwork_trade(
            &ctx.accounts.mint.to_account_info(),
            &ctx.accounts.quote_config.quote_mint,
        )?;
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        // Seconds since the market OPENED — the snipe fee's epoch, identical to
        // v1's. The quote path is a separate instruction and inherits nothing
        // from `buy` by being next to it: it shipped without `buy`'s clamp and a
        // quote market was ungraduatable for it.
        let since_open = {
            let m = &ctx.accounts.market;
            require!(
                m.status == MarketStatus::Active && !m.finalized,
                LaunchpadError::NotActive
            );
            // ⚠️ THE OPEN GATE. Every swap, both directions — a gate on buy alone
            // leaves the pre-open window one-directional, which is not a closed
            // market. Placed with the other lifecycle guards so a closed market and
            // a graduated one are refused at the same point.
            let now = Clock::get()?.unix_timestamp;
            require!(now >= m.trading_starts_at, LaunchpadError::TradingNotOpen);
            require!(
                matches!(m.launch_mode, LaunchMode::FairLaunch),
                LaunchpadError::QuoteBuyFairLaunchOnly
            );
            now.checked_sub(m.trading_starts_at).ok_or(LaunchpadError::MathOverflow)?
        };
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

        // ── THE SNIPE FEE, IN PAIR-ASSET BASE UNITS ──
        // Same shape as v1's, and correct at this scale only because
        // `init_quote_config` admits 9-decimal pair assets alone
        // (QUOTE_DECIMALS_SUPPORTED) — the fee is a bps CUT rather than an
        // absolute amount, so it is actually scale-free, but the surrounding
        // MIN_BUY floor it interacts with is not.
        // Creator exemption — identical rule to `buy` (see the note there).
        let buyer_is_creator = ctx.accounts.user.key() == ctx.accounts.market.creator;
        let tax_bps = curve::snipe_fee_bps_for(since_open, buyer_is_creator);
        // The graduating buy is CLAMPED, never refused: quote_buy sells only
        // what remains, inverts the curve for that amount and charges only
        // that (the snipe fee following the charge). Without the clamp a quote
        // market could never be bought out, and therefore never graduate.
        let curve::BuyFill {
            snipe_fee,
            fee,
            sol_for_curve: quote_for_curve,
            tokens_out,
            ..
        } = curve::quote_buy(
            virtual_quote,
            virtual_token,
            real_token_reserves,
            quote_in,
            trade_fee_bps,
            tax_bps,
        )?;
        curve::check_buy_floor(tokens_out, min_tokens_out)?;

        // ONE formula, the same one `buy` uses. See split_trade_fee.
        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        // Sigma's leg alone — see `buy`. Identical with and without a partner.
        let treasury_cut = legs.treasury;
        // The snipe fee is held here exactly as it is held in the Market PDA's
        // lamports on a SOL market — the quote vault is that PDA's analogue.
        let to_vault = quote_for_curve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(treasury_cut))
            .and_then(|v| v.checked_add(snipe_fee))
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
        //
        // Launch referral (spec §1.6): on a pair market the partner is paid in
        // the PAIR ASSET, because that is what the fee was charged in — the
        // destination is a quote-mint token account they own, found in the
        // remaining accounts. No Gold branch here: a Gold market is refused a
        // quote asset outright (`GoldQuoteMarketUnsupported`, above), so the
        // waived-hour case cannot arise on this path.
        let mut split_paid: Option<(u64, u64, u64)> = None;
        if creator_slice > 0 {
            // The dev's destination — Big Red's quote vault or the creator's
            // own quote account — is the same on both paths.
            let dest = if ctx.accounts.big_red_state.enabled {
                ctx.accounts.big_red_quote_vault.to_account_info()
            } else {
                ctx.accounts.creator_quote.to_account_info()
            };
            // The two cuts a pair market pays: (team, dev). On a split market
            // the holders cut is 0 by construction (SplitHoldersOnQuoteMarket).
            let (team_cut, dev_cut, team_dest): (u64, u64, Option<AccountInfo>) = if let Some(s) = split.as_ref() {
                let cuts = split_cuts(creator_slice, s)?;
                require!(cuts.holders == 0, LaunchpadError::SplitHoldersOnQuoteMarket);
                let td = if s.team_bps > 0 {
                    Some(
                        find_team_destination(
                            s,
                            Some((&ctx.accounts.quote_mint.key(), &ctx.accounts.quote_token_program.key())),
                            ctx.remaining_accounts,
                        )?
                        .clone(),
                    )
                } else {
                    None
                };
                split_paid = Some((cuts.team, cuts.dev, 0));
                (cuts.team, cuts.dev, td)
            } else {
                // LEGACY: the fixed 10-bps team wallet, folded to the creator
                // when absent.
                let referral_dest = find_launch_referral(
                    &ctx.accounts.market.mint,
                    Some((
                        &ctx.accounts.quote_mint.key(),
                        &ctx.accounts.quote_token_program.key(),
                    )),
                    ctx.remaining_accounts,
                )?;
                let referral_cut = if referral_dest.is_some() { legs.referral } else { 0 };
                let creator_cut = creator_slice
                    .checked_sub(referral_cut)
                    .ok_or(LaunchpadError::MathOverflow)?;
                let rd = if referral_cut > 0 {
                    Some(referral_dest.ok_or(LaunchpadError::ReferralWalletMismatch)?.1.clone())
                } else {
                    None
                };
                (referral_cut, creator_cut, rd)
            };
            if team_cut > 0 {
                token_interface::transfer_checked(
                    CpiContext::new(
                        ctx.accounts.quote_token_program.to_account_info(),
                        TransferChecked {
                            from: ctx.accounts.user_quote.to_account_info(),
                            mint: ctx.accounts.quote_mint.to_account_info(),
                            to: team_dest.ok_or(LaunchpadError::TeamWalletMissing)?,
                            authority: ctx.accounts.user.to_account_info(),
                        },
                    ),
                    team_cut,
                    qdec,
                )?;
            }
            if dev_cut > 0 {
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
                    dev_cut,
                    qdec,
                )?;
            }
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
        // lp_cut + the snipe fee, exactly as v1 accrues them.
        m.lp_fee_reserve = m
            .lp_fee_reserve
            .checked_add(lp_cut)
            .and_then(|v| v.checked_add(snipe_fee))
            .ok_or(LaunchpadError::MathOverflow)?;
        m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(treasury_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.last_activity_at = Clock::get()?.unix_timestamp;
        // Review L-4: the curve SOLD OUT. Lock it (pump.fun's `complete`) so
        // `graduate` sees exactly zero curve tokens left — graduation now
        // requires full sellout, so no unsold curve inventory is ever left
        // stranded in the vault after migrate. Status stays Active until
        // `graduate` runs; buys/sells are refused meanwhile (`!finalized`).
        if m.real_token_reserves == 0 && !matches!(m.launch_mode, LaunchMode::PresaleFixed) {
            m.finalized = true;
            emit!(CurveSoldOut { mint: m.mint, real_sol_reserves: m.real_sol_reserves });
        }
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: true,
            sol_amount: quote_for_curve.checked_add(fee).ok_or(LaunchpadError::MathOverflow)?,
            token_amount: tokens_out,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
            snipe_fee,
        });
        if let Some((team, dev, holders)) = split_paid {
            emit!(SplitPaid { mint: m.mint, trader: ctx.accounts.user.key(), is_buy: true, team, dev, holders, waived: 0 });
        }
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
        // Same refusal as buy_v2: a LEGACY Gold mint is SOL-only; a split
        // market pairs when its holders share is 0.
        let split = find_launch_split(&ctx.accounts.market.mint, ctx.remaining_accounts)?;
        // A hooked mint is a split launch and must show its split (SplitMissing);
        // a split may pair exactly when it gives the holders nothing (O6).
        require!(
            split.is_some() || !mint_hooked_by(&ctx.accounts.mint.to_account_info(), &GOLD_PROGRAM_ID)?,
            LaunchpadError::SplitMissing
        );
        // And the same unfloored-Bagwork refusal, in BOTH directions. A gate on
        // the buy alone would leave an existing bag sellable into a market the
        // floor cannot read — which is the exit the §4.6 wall is about.
        refuse_unfloored_bagwork_trade(
            &ctx.accounts.mint.to_account_info(),
            &ctx.accounts.quote_config.quote_mint,
        )?;
        let trade_fee_bps = ctx.accounts.config.trade_fee_bps;
        require!(trade_fee_bps == TRADE_FEE_BPS, LaunchpadError::FeeTooHigh);
        {
            let m = &ctx.accounts.market;
            require!(
                m.status == MarketStatus::Active && !m.finalized,
                LaunchpadError::NotActive
            );
            // ⚠️ THE OPEN GATE. Every swap, both directions — a gate on buy alone
            // leaves the pre-open window one-directional, which is not a closed
            // market. Placed with the other lifecycle guards so a closed market and
            // a graduated one are refused at the same point.
            require!(
                Clock::get()?.unix_timestamp >= m.trading_starts_at,
                LaunchpadError::TradingNotOpen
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

        // ── MEASURE WHAT ARRIVES, THEN PRICE IT — exactly as `sell` does, and
        // for exactly the same reason. See the long note there: a Bagwork
        // mint withholds its tax on the way in, so pricing `tokens_in` pays
        // the seller for tokens the curve never received. The two directions
        // must agree or the quote path becomes the cheaper drain.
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
        // `received`, NOT `tokens_in` — see the measurement above.
        let mut quote_out_gross = curve::sell_sol_out(virtual_quote, virtual_token, received)?;
        if quote_out_gross > reserves {
            quote_out_gross = reserves;
        }
        // Review L-1/L-3 — see `sell`.
        require!(quote_out_gross > 0, LaunchpadError::SellWorthNothing);
        let fee = curve::fee_cut(quote_out_gross, trade_fee_bps)?;
        let quote_out = quote_out_gross.checked_sub(fee).ok_or(LaunchpadError::MathOverflow)?;
        require!(quote_out >= min_quote_out, LaunchpadError::SlippageExceeded);

        let legs = split_trade_fee(fee)?;
        let lp_cut = legs.lp;
        let creator_slice = legs.creator;
        // Sigma's leg alone — see `buy`. Identical with and without a partner.
        let treasury_cut = legs.treasury;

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
        //
        // Launch referral (spec §1.6) — see `buy_v2`. The payer is the curve's
        // quote vault rather than the seller, so the partner's slice is signed
        // by the Market PDA like every other outgoing quote transfer here.
        let mut split_paid: Option<(u64, u64, u64)> = None;
        if creator_slice > 0 {
            let dest = if ctx.accounts.big_red_state.enabled {
                ctx.accounts.big_red_quote_vault.to_account_info()
            } else {
                ctx.accounts.creator_quote.to_account_info()
            };
            // (team, dev, team destination) — see `buy_v2`.
            let (team_cut, dev_cut, team_dest): (u64, u64, Option<AccountInfo>) = if let Some(s) = split.as_ref() {
                let cuts = split_cuts(creator_slice, s)?;
                require!(cuts.holders == 0, LaunchpadError::SplitHoldersOnQuoteMarket);
                let td = if s.team_bps > 0 {
                    Some(
                        find_team_destination(
                            s,
                            Some((&ctx.accounts.quote_mint.key(), &ctx.accounts.quote_token_program.key())),
                            ctx.remaining_accounts,
                        )?
                        .clone(),
                    )
                } else {
                    None
                };
                split_paid = Some((cuts.team, cuts.dev, 0));
                (cuts.team, cuts.dev, td)
            } else {
                let referral_dest = find_launch_referral(
                    &ctx.accounts.market.mint,
                    Some((
                        &ctx.accounts.quote_mint.key(),
                        &ctx.accounts.quote_token_program.key(),
                    )),
                    ctx.remaining_accounts,
                )?;
                let referral_cut = if referral_dest.is_some() { legs.referral } else { 0 };
                let creator_cut = creator_slice
                    .checked_sub(referral_cut)
                    .ok_or(LaunchpadError::MathOverflow)?;
                let rd = if referral_cut > 0 {
                    Some(referral_dest.ok_or(LaunchpadError::ReferralWalletMismatch)?.1.clone())
                } else {
                    None
                };
                (referral_cut, creator_cut, rd)
            };
            if team_cut > 0 {
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        ctx.accounts.quote_token_program.to_account_info(),
                        TransferChecked {
                            from: ctx.accounts.quote_vault.to_account_info(),
                            mint: ctx.accounts.quote_mint.to_account_info(),
                            to: team_dest.ok_or(LaunchpadError::TeamWalletMissing)?,
                            authority: ctx.accounts.market.to_account_info(),
                        },
                        &[market_seeds],
                    ),
                    team_cut,
                    qdec,
                )?;
            }
            if dev_cut > 0 {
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
                    dev_cut,
                    qdec,
                )?;
            }
        }

        let m = &mut ctx.accounts.market;
        m.virtual_token = m.virtual_token.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.virtual_sol = m.virtual_sol.checked_sub(quote_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_sol_reserves = m.real_sol_reserves.checked_sub(quote_out_gross).ok_or(LaunchpadError::MathOverflow)?;
        m.real_token_reserves = m.real_token_reserves.checked_add(received).ok_or(LaunchpadError::MathOverflow)?;
        m.lp_fee_reserve = m.lp_fee_reserve.checked_add(lp_cut).ok_or(LaunchpadError::MathOverflow)?;
        m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(treasury_cut).ok_or(LaunchpadError::MathOverflow)?;
        // Review L-3: same floor buy_v2 applies to buys (MIN_BUY_LAMPORTS in
        // raw quote base units), so dust cannot hold the stall clock.
        if quote_out_gross >= MIN_ACTIVITY_LAMPORTS {
            m.last_activity_at = Clock::get()?.unix_timestamp;
        }
        emit!(TradeEvent {
            mint: m.mint,
            trader: ctx.accounts.user.key(),
            is_buy: false,
            sol_amount: quote_out_gross,
            // What the curve ABSORBED — see `sell`.
            token_amount: received,
            virtual_sol: m.virtual_sol,
            virtual_token: m.virtual_token,
            real_sol_reserves: m.real_sol_reserves,
            snipe_fee: 0,
        });
        if let Some((team, dev, holders)) = split_paid {
            emit!(SplitPaid { mint: m.mint, trader: ctx.accounts.user.key(), is_buy: false, team, dev, holders, waived: 0 });
        }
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
    ///
    /// ⚠️ ON A BAGWORK MARKET THIS INSTRUCTION CANNOT SUCCEED, AND THE ERROR
    ///    YOU WILL SEE DOES NOT COME FROM THIS FILE. Read this before hunting
    ///    for the bug.
    /// `create_launch_bagwork` creates a `NativeQuoteLock` at
    /// ["quote_vault", mint] — the address the `quote_vault` slot below is
    /// `init` on — so Anchor's `init` fails inside the SYSTEM PROGRAM with
    ///
    /// ```text
    ///     Allocate: account {...} already in use
    ///     (SystemError::AccountAlreadyInUse, 0x0)
    /// ```
    ///
    /// (fenced as `text` because rustdoc reads an indented block as a Rust
    /// doctest and `cargo test` compiled this log line as code and failed)
    /// during `try_accounts`, BEFORE the handler body runs. There is no
    /// `LaunchpadError` for it and there deliberately cannot be: the refusal is
    /// the runtime account model rather than a branch in this program, which is
    /// precisely why it cannot be skipped by omitting an account. The clause in
    /// the handler that LOOKS like the refusal
    /// (`refuse_unfloored_bagwork_quote`) is belt-and-braces and reads the mint
    /// from the remaining accounts, so it refuses nobody who omits it — see its
    /// docblock, which names all three layers.
    pub fn init_quote_config(ctx: Context<InitQuoteConfig>) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(m.status == MarketStatus::Active && !m.finalized, LaunchpadError::NotActive);
        // Gold is SOL-only in this release; this struct cannot name the launch
        // mint, so the client passes it as a remaining account and a Gold mint
        // is refused here, before a QuoteConfig exists that buy_v2/sell_v2
        // would then refuse on every trade.
        // A SPLIT market is Gold-hooked by construction, so the Gold refusal
        // is only for LEGACY Gold mints; a split may pair against a quote
        // asset exactly when it gives the holders nothing (O6) — the holders'
        // vault is SOL-denominated until Gold admits the pair asset.
        match find_launch_split(&m.mint, ctx.remaining_accounts)? {
            Some(s) => require!(s.holders_bps == 0, LaunchpadError::SplitHoldersOnQuoteMarket),
            None => refuse_gold_mint_if_passed(
                &m.mint,
                ctx.remaining_accounts,
                LaunchpadError::GoldQuoteMarketUnsupported,
            )?,
        }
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
        // directions. scripts/verify-quote-registry.ts §10 is the gate that says
        // so: it binds every calibrated asset in the registry to the constants
        // this program actually applies, and it fails unless the asset's scale
        // reaches the program OR the program refuses that asset. (It cited §9
        // until that file's two sections — both of which shipped printed as
        // "9." — were renumbered; §9 is the probe-shape section and has nothing
        // to do with the scale binding.) §11 then couples the scale admitted
        // here to a scale sigma-bagwork has a FLOOR for, and §12 pins the
        // create-before-funds, never-close ordering on `quote_config` that
        // bagwork's "an absent descriptor means SOL" default rests on.
        require!(
            ctx.accounts.quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED,
            LaunchpadError::QuoteScaleUnsupported
        );
        reject_hazardous_quote_mint(&ctx.accounts.quote_mint.to_account_info())?;
        // ⚠️ A BAGWORK LAUNCH MAY NOT BE DENOMINATED IN AN ASSET THAT HAS NO
        //    §4.6 FLOOR. BELT AND BRACES ONLY — a Bagwork launch created by
        //    `create_launch_bagwork` never reaches this line, because the
        //    native-SOL quote lock already failed the transaction in
        //    `try_accounts` (see this instruction's docblock). This clause reads
        //    the mint from the remaining accounts and so refuses nobody who
        //    omits it; `refuse_unfloored_bagwork_quote`'s own docblock names all
        //    three layers and the one narrow configuration this one covers.
        //
        // ⚠️ DELIBERATELY *AFTER* THE SCALE GATE, AND THE ORDER IS THE ERROR MAP
        //    — FOR THE NON-BAGWORK MARKETS THAT CAN STILL REACH IT.
        // A 6-decimal (every dollar stable) or 8-decimal (tokenised equity)
        // quote has no floor either, so this clause would refuse it too — but
        // `QuoteScaleUnsupported` one line above names a NARROWER and more
        // actionable fact about those assets, so it runs first.
        //
        // ⚠️ AND THE ERROR MAP ON A BAGWORK MARKET IS NOW THE LOCK'S, NOT THIS
        //    ORDERING'S — SAID PLAINLY, BECAUSE A SPEC USED TO PIN THE OLD ONE.
        // Since `create_launch_bagwork` started creating the `NativeQuoteLock`,
        // NONE of this instruction's handler gates — the Gold refusal, the
        // FairLaunch-only clause, `QuoteConfigTooLate`, `QuoteScaleUnsupported`,
        // the hazardous-extension check or this line — is reachable on a Bagwork
        // market: `try_accounts` fails first with the system program's
        // `AccountAlreadyInUse`. So a Bagwork launch no longer gets
        // `QuoteScaleUnsupported` for a 6-dp quote; it gets the lock's refusal
        // for every quote, which is the stricter direction and the intended one.
        // Non-Bagwork markets keep every error they had, unchanged.
        //
        // NOT a blanket allowlist on this instruction, deliberately. The §4.6
        // floor only exists for Bagwork launches — a plain quote market has no
        // hard wall to lift, so no floor to miss — and a blanket refusal would
        // delete the quote-market feature outright. Scoped to Bagwork; plain
        // quote markets are untouched by this line.
        refuse_unfloored_bagwork_quote(
            &m.mint,
            &ctx.accounts.quote_mint.key(),
            ctx.remaining_accounts,
        )?;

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

    /// Name this launch's referral partner — ["referral", mint], creator-signed,
    /// ONE SHOT. docs/TOKEN_CONTRACTS_SPEC.md §1.6.
    ///
    /// From here on, REFERRAL_FEE_BPS of every curve trade's fee — 10 of the
    /// creator's own 50 — is paid to `wallet` instead of the creator. Sigma's
    /// 60 and the LP's 20 are not touched, and the trader pays the same 1.30%
    /// they paid before. This is a DELEGATION OF THE CREATOR'S CUT, which is
    /// why only the creator can sign it.
    ///
    /// ⚠️ ONE SHOT IS THE `init`, NOT A CHECK. `init` (never
    /// `init_if_needed`) means the runtime refuses the second call on the
    /// account already existing, so there is no code path that can change or
    /// clear a partner — see the note on `LaunchReferral` for why that is the
    /// product rule and not an omission.
    ///
    /// ⚠️ NO LIFECYCLE GATE, DELIBERATELY. A market's status is not checked:
    /// the client sends this right after the launch confirms, and a second
    /// transaction can fail for reasons that have nothing to do with the
    /// market (fee payer, blockhash), so a creator must be able to retry it.
    /// Setting it late only shortens the window in which the partner is paid,
    /// and setting it after graduation pays nobody anything — the curve is the
    /// only venue that reads this account, and the DEX keeps its own separate
    /// per-trade referral (§1.6 D8).
    ///
    /// ⚠️ THE BADGE RULE IS NOT HERE AND CANNOT BE. Who may be named — a Sigma
    /// profile holding a verification badge — is checked by
    /// GET /api/launchpad/referral/check and re-checked by the metadata route
    /// before the wallet is persisted. A program cannot read a profile. This
    /// instruction stores the wallet it is handed; it is honest about that
    /// rather than carrying a field that would always say yes.
    pub fn set_launch_referral(ctx: Context<SetLaunchReferral>, wallet: Pubkey) -> Result<()> {
        // Delegating your own cut to yourself is a no-op that reads on chain,
        // and on every surface built off it, as a partnership. Refused so the
        // record cannot say something the money does not.
        require_keys_neq!(
            wallet,
            ctx.accounts.creator.key(),
            LaunchpadError::SelfReferral
        );
        // The default pubkey is the system program's own address: a partner set
        // to it would route 10 bps per trade somewhere unspendable, forever and
        // irreversibly (one shot, no setter). Almost certainly an uninitialised
        // client field rather than a choice.
        require_keys_neq!(
            wallet,
            Pubkey::default(),
            LaunchpadError::ReferralWalletMismatch
        );
        let r = &mut ctx.accounts.launch_referral;
        r.mint = ctx.accounts.market.mint;
        r.wallet = wallet;
        r.bump = ctx.bumps.launch_referral;
        emit!(LaunchReferralSet {
            mint: r.mint,
            creator: ctx.accounts.creator.key(),
            wallet,
        });
        Ok(())
    }

    /// Fee sharing (founder, 2026-11-15) — hand the market's WHOLE creator leg
    /// (team + dev + holders cuts) to the fee-sharing program's config for
    /// this mint, on the curve and on the DEX. One-shot and irreversible: the
    /// record is `init`-once with no setter and no close, and nothing can
    /// clear the flag.
    ///
    /// REACHABLE ONLY THROUGH THE FEE PROGRAM: `sharing_config` must SIGN, and
    /// a PDA signs only inside its own program's CPI. The creator signs too
    /// (`has_one`), so nobody can hand over a market that is not theirs, even
    /// through that program.
    ///
    /// Refused while Big Red is enabled (its vault would stop accruing under a
    /// config that still says "on") and on a pair market (the config holds SOL
    /// only). And it KEEPS the market off a pair asset afterwards without
    /// touching `init_quote_config`, whose account list is frozen: the handover
    /// leaves a `NativeQuoteLock` at ["quote_vault", mint], the address that
    /// instruction must `init`, so it fails in `try_accounts` from here on
    /// (`ensure_quote_lock`). Works on an Active, a Graduated and a migrated market: a
    /// migrated one has its pool's creator repointed here, an unmigrated one
    /// by `migrate` when it runs.
    pub fn hand_over_creator_fees(ctx: Context<HandOverCreatorFees>) -> Result<()> {
        require!(!ctx.accounts.big_red_state.enabled, LaunchpadError::HandoffBigRedEnabled);
        require!(ctx.accounts.quote_config.data_is_empty(), LaunchpadError::HandoffQuoteMarket);
        let mint_key = ctx.accounts.market.mint;
        let recipient = ctx.accounts.sharing_config.key();

        // SOL for life: squat the address `init_quote_config` must `init`, so
        // a handed-over market can never become a pair market. That
        // instruction's wire is frozen and is NOT touched; the refusal is the
        // runtime's. See `ensure_quote_lock`.
        ensure_quote_lock(
            &ctx.accounts.quote_lock.to_account_info(),
            &ctx.accounts.creator.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
            &mint_key,
            ctx.bumps.quote_lock,
        )?;

        // Both venues' fee vaults of the config are brought to their rent
        // floor by the creator, now, so no trader on either venue ever pays a
        // first-credit top-up (which a tight slippage floor would refuse).
        let rent_min = Rent::get()?.minimum_balance(0);
        for vault in [
            ctx.accounts.recipient_fee_vault.to_account_info(),
            ctx.accounts.dex_fee_vault.to_account_info(),
        ] {
            let have = vault.lamports();
            if have < rent_min {
                system_program::transfer(
                    CpiContext::new(
                        ctx.accounts.system_program.to_account_info(),
                        system_program::Transfer {
                            from: ctx.accounts.creator.to_account_info(),
                            to: vault,
                        },
                    ),
                    rent_min - have,
                )?;
            }
        }

        let h = &mut ctx.accounts.creator_handoff;
        h.mint = mint_key;
        h.recipient = recipient;
        h.bump = ctx.bumps.creator_handoff;
        // The flag every trade reads. `enabled` is false (checked above) and
        // stays false: `configure_big_red` refuses from here on.
        ctx.accounts.big_red_state.buyback_bps = BIG_RED_HANDED_OVER_SENTINEL;

        // Already on the DEX: repoint the pool's creator, signed by the market
        // PDA exactly as `migrate` signs `seed_pool`. The DEX re-derives the
        // config itself, so this can only ever name the sharing config.
        //
        // ⚠️ DEPLOY ORDER — NOTHING ON CHAIN ENFORCES IT. This CPI runs only
        // on a migrated market, so a handover BEFORE graduation never touches
        // the DEX and succeeds whatever DEX build is live. `migrate` then
        // seeds the pool with the config as its creator, and a DEX from before
        // fee sharing would carve the leg by the real LaunchSplit — only the
        // dev cut reaching the config, team and holders paid around the locked
        // share list on every swap, silently. This program cannot see which
        // DEX is deployed. THE REQUIRED ORDER IS: clients → DEX → launchpad →
        // fee program. The DEX is upgraded BEFORE this program; and since
        // `sharing_config` must SIGN this instruction and only the fee program
        // can sign for it, no handover can exist before the fee program is
        // deployed — so deploying the fee program LAST makes the leak
        // unreachable: by the time the first handover is possible, both
        // venues already route a handed-over market's whole leg.
        if ctx.accounts.market.migrated {
            let market_seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[ctx.accounts.market.bump]];
            sigma_dex::cpi::set_pool_creator(
                CpiContext::new_with_signer(
                    ctx.accounts.dex_program.to_account_info(),
                    sigma_dex::cpi::accounts::SetPoolCreator {
                        pool: ctx.accounts.dex_pool.to_account_info(),
                        token_mint: ctx.accounts.mint.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[market_seeds],
                ),
                recipient,
            )?;
        }

        emit!(CreatorFeesHandedOver {
            mint: mint_key,
            creator: ctx.accounts.creator.key(),
            recipient,
        });
        Ok(())
    }

}

/// The quote asset's mint must not be able to move value behind the curve's
/// back. Mirrors sigma-dex's `reject_hazardous_mint_extensions`, applied to the
/// QUOTE side — a transfer fee makes the stored reserve disagree with the vault
/// on every single transfer, and a transfer hook puts arbitrary code on the
/// value path.
///
/// ── Review M-2 (2026-11-01): AUTHORITIES TOO, AND LEGACY SPL MINTS TOO ──
/// The extension list alone let through every issuer power that matters more
/// than a fee: a PermanentDelegate can transfer or burn the curve's quote
/// vault outright; a freeze authority can freeze the vault (no sell ever pays
/// again) or freeze sellers; a mint authority can mint unbounded quote and buy
/// out the curve; DefaultAccountState=Frozen makes every new vault/ATA
/// unusable without the issuer; NonTransferable makes the vault unspendable.
/// A legacy SPL Token mint returned early before — it has no extensions, but
/// it has both authorities, so it is now checked too.
///
/// ⚠️ THIS REFUSES USDC / USDT / PYUSD (all keep a freeze authority, PYUSD a
/// PermanentDelegate). Those are already refused today by
/// QUOTE_DECIMALS_SUPPORTED = 9, so nothing live changes — but whoever lifts
/// the decimals gate must decide here: QUOTE_ALLOW_FREEZE_AUTHORITY /
/// QUOTE_ALLOW_MINT_AUTHORITY (any issuer) or QUOTE_TRUSTED_ISSUER_MINTS
/// (named mints only) in constants.rs.
///
/// Pausable: spl-token-2022 6.0.0 has no Pausable variant, so a pausable mint's
/// unknown extension type makes `get_extension_types` fail and the mint is
/// refused (fail closed). Re-check when bumping spl-token-2022.
fn reject_hazardous_quote_mint(mint: &AccountInfo) -> Result<()> {
    use anchor_spl::token_interface::spl_token_2022::extension::{
        default_account_state::DefaultAccountState, BaseStateWithExtensions, ExtensionType,
        StateWithExtensions,
    };
    use anchor_spl::token_interface::spl_token_2022::state::{AccountState, Mint as MintState};
    let trusted = QUOTE_TRUSTED_ISSUER_MINTS.iter().any(|k| k == mint.key);
    let data = mint.try_borrow_data()?;
    // StateWithExtensions unpacks a plain 82-byte legacy SPL mint as a base
    // with no extensions (same base layout), so one path covers both programs.
    let state = StateWithExtensions::<MintState>::unpack(&data)?;
    if !trusted {
        require!(
            QUOTE_ALLOW_MINT_AUTHORITY || state.base.mint_authority.is_none(),
            LaunchpadError::QuoteMintHasAuthority
        );
        require!(
            QUOTE_ALLOW_FREEZE_AUTHORITY || state.base.freeze_authority.is_none(),
            LaunchpadError::QuoteMintHasAuthority
        );
    }
    if *mint.owner == anchor_spl::token::ID {
        return Ok(());
    }
    for ext in state.get_extension_types()? {
        match ext {
            ExtensionType::TransferFeeConfig => {
                return Err(LaunchpadError::QuoteMintHasTransferFee.into())
            }
            ExtensionType::TransferHook => {
                return Err(LaunchpadError::QuoteMintHasTransferHook.into())
            }
            // A SET delegate only: a zeroed delegate grants nobody anything.
            ExtensionType::PermanentDelegate if !trusted && !QUOTE_ALLOW_PERMANENT_DELEGATE => {
                use anchor_spl::token_interface::spl_token_2022::extension::permanent_delegate::PermanentDelegate;
                let d = state.get_extension::<PermanentDelegate>()?;
                require!(
                    Option::<Pubkey>::from(d.delegate).is_none(),
                    LaunchpadError::QuoteMintHasAuthority
                );
            }
            ExtensionType::NonTransferable => {
                return Err(LaunchpadError::QuoteMintHasAuthority.into())
            }
            ExtensionType::DefaultAccountState => {
                let d = state.get_extension::<DefaultAccountState>()?;
                require!(
                    d.state != AccountState::Frozen as u8,
                    LaunchpadError::QuoteMintHasAuthority
                );
            }
            _ => {}
        }
    }
    Ok(())
}

/// What the pool is seeded with after the migration fee: `lp_sol - fee` on a
/// SOL market (deducted from the curve, as pump does), `lp_sol` unchanged on a
/// quote market (the payer pays the fee in SOL). Refuses a SOL market whose
/// liquidity would not survive the fee.
pub fn migration_pool_sol(lp_sol: u64, is_quote_market: bool) -> Result<u64> {
    if is_quote_market {
        return Ok(lp_sol);
    }
    require!(lp_sol > MIGRATION_FEE_LAMPORTS, LaunchpadError::MigrationFeeExceedsLiquidity);
    Ok(lp_sol - MIGRATION_FEE_LAMPORTS)
}

/// Who `migrate` names as the pool's creator: the handoff's recipient when
/// ["creator_handoff", mint] exists, otherwise the market's creator. The
/// account's ADDRESS is already seeds-checked by `Migrate`, so existence under
/// this program is the whole question; the record is `init`-once and never
/// closed, and is written in the same instruction as the sentinel.
fn migrate_pool_creator(handoff: &AccountInfo, mint: &Pubkey, market_creator: Pubkey) -> Result<Pubkey> {
    if handoff.owner != &crate::ID || handoff.data_is_empty() {
        return Ok(market_creator);
    }
    let h: CreatorHandoff = {
        let data = handoff.try_borrow_data()?;
        let mut slice: &[u8] = &data;
        CreatorHandoff::try_deserialize(&mut slice)?
    };
    require_keys_eq!(h.mint, *mint, LaunchpadError::HandoffAccountsMissing);
    Ok(h.recipient)
}

/* ── Recipient fee vaults (review H-1 / M-1, 2026-11-01) ─────────────────── */

/// ["fee_vault", recipient] on this program. See FEE_VAULT_SEED.
fn fee_vault_address(recipient: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[FEE_VAULT_SEED, recipient.as_ref()], &crate::ID).0
}

/// The recipient's fee vault, found in the REMAINING accounts by its derived
/// address. Present-and-writable is required: the only party who can omit it
/// is the transaction's own builder, so omission blocks nobody else.
///
/// The owner check cannot be failed by an outsider: an unfunded PDA reads as
/// System-owned with 0 lamports, and only this program could sign an
/// `assign`/`allocate` for it — which it never does.
fn find_fee_vault<'a, 'info>(
    recipient: &Pubkey,
    remaining: &'a [AccountInfo<'info>],
) -> Result<&'a AccountInfo<'info>> {
    let key = fee_vault_address(recipient);
    let v = remaining
        .iter()
        .find(|ai| *ai.key == key)
        .ok_or(LaunchpadError::FeeVaultMissing)?;
    require!(
        v.is_writable && v.owner == &system_program::ID && v.data_is_empty(),
        LaunchpadError::FeeVaultMissing
    );
    Ok(v)
}

/// Lamports a credit of `amount` into `vault` must be topped up by so the
/// vault ends rent-exempt. Non-zero only on the FIRST credit(s) of a fresh or
/// fully drained vault — after that `claim_fee_vault` always leaves the floor.
/// (The runtime refuses any transaction that leaves a previously-empty account
/// holding 0 < lamports < rent-exempt minimum — the M-1 brick.)
fn vault_rent_top_up(vault: &AccountInfo, amount: u64) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    let rent_min = Rent::get()?.minimum_balance(0);
    let after = vault
        .lamports()
        .checked_add(amount)
        .ok_or(LaunchpadError::MathOverflow)?;
    Ok(rent_min.saturating_sub(after))
}

/// BUY side: the trader pays `amount` (+ any one-time rent top-up — pump.fun's
/// `ensure_rent_exempt` makes the trader pay the same) into the vault.
/// Returns the top-up paid.
fn credit_vault_from_user<'info>(
    system_program_ai: &AccountInfo<'info>,
    user: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    amount: u64,
) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    let top_up = vault_rent_top_up(vault, amount)?;
    system_program::transfer(
        CpiContext::new(
            system_program_ai.clone(),
            system_program::Transfer { from: user.clone(), to: vault.clone() },
        ),
        amount.checked_add(top_up).ok_or(LaunchpadError::MathOverflow)?,
    )?;
    Ok(top_up)
}

/// SELL side: the curve pays `amount` into the vault, plus any one-time rent
/// top-up, which the CALLER must take out of the seller's proceeds (so the
/// curve's own accounting is untouched and the seller pays it exactly as a
/// buyer would). Returns the top-up.
fn credit_vault_from_market<'info>(
    market: &Account<'info, Market>,
    vault: &AccountInfo<'info>,
    amount: u64,
) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    let top_up = vault_rent_top_up(vault, amount)?;
    debit_market(market, vault, amount.checked_add(top_up).ok_or(LaunchpadError::MathOverflow)?)?;
    Ok(top_up)
}

/* ── PresaleFixed deadline (review H-2, 2026-11-01) ────────────────────────── */
//
// ⚠️ STORED IN `Market.whitelist_root[0..8]`, NOT A NEW FIELD. Market's layout
// is frozen (marketDecode.ts reads it by offset and pins MARKET_ACCOUNT_LEN;
// sigma-bagwork mirrors its prefix), and `whitelist_root` is unused — written
// as all-zero by `open_market` — on every PresaleFixed market. So a PresaleFixed
// market carries its deadline there as an i64 LE unix timestamp, bytes 8..32
// stay zero. No byte moves, no account grows, no reader of any other mode sees
// a change. The CREATE argument rides the same way: `create_launch*`'s
// `whitelist_root` argument was ignored for PresaleFixed, and now its first
// four bytes carry the raise duration in seconds (u32 LE; 0 = default).
// A legacy PresaleFixed market (created before this) reads deadline 0 and is
// treated as `trading_starts_at + PRESALE_DEFAULT_DURATION_SECONDS`, so its
// contributors gain a refund path too.

fn presale_deadline(m: &Market) -> Result<i64> {
    let mut b = [0u8; 8];
    b.copy_from_slice(&m.whitelist_root[0..8]);
    let stored = i64::from_le_bytes(b);
    if stored != 0 {
        return Ok(stored);
    }
    m.trading_starts_at
        .checked_add(PRESALE_DEFAULT_DURATION_SECONDS as i64)
        .ok_or_else(|| LaunchpadError::MathOverflow.into())
}

/// Encode a PresaleFixed raise duration into the `whitelist_root` create
/// argument (for clients and tests). Bytes 4..32 must be zero.
pub fn encode_presale_duration_arg(duration_seconds: u32) -> [u8; 32] {
    let mut r = [0u8; 32];
    r[0..4].copy_from_slice(&duration_seconds.to_le_bytes());
    r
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

/* ── Helper: pay the protocol/treasury leg in the MARKET'S asset ─────────── */
//
// Shared by `graduate` (graduation fee + the held protocol reserve) and
// `sweep_stalled_lp_reserve` (the held LP + protocol reserves of a launch that
// died). ONE function, deliberately: these two instructions are the only exits
// for the reserves the curve holds back during bonding, and the sweep's quote
// branch was a second inline copy of graduate's. A copy is code the suite
// cannot execute — the sweep's 90-day stall gate cannot be driven on a test
// validator — so it had no runtime evidence at all. Sharing the helper is what
// makes the runtime coverage `graduate` has (freshQuoteGraduated in
// tests/big-red.ts) count for the sweep's value path: the evidence is by
// shared-helper identity, not by direct execution, and the suite pins that
// identity structurally.
//
// SOL market: a lamport debit off the Market PDA, as before. Quote market: a
// `transfer_checked` out of the market's quote vault, signed by the Market PDA,
// into a token account the PINNED treasury owns in the QuoteConfig's mint. The
// mint AND the token program are checked against what the market recorded — a
// CPI's dispatch target is the market's choice, never the caller's.
#[allow(clippy::too_many_arguments)]
fn pay_treasury_leg<'info>(
    market: &Account<'info, Market>,
    treasury: &AccountInfo<'info>,
    quote_config: &UncheckedAccount<'info>,
    market_quote_vault: Option<&InterfaceAccount<'info, TokenAccount>>,
    treasury_quote: Option<&InterfaceAccount<'info, TokenAccount>>,
    quote_mint: Option<&InterfaceAccount<'info, Mint>>,
    quote_token_program: Option<&Interface<'info, TokenInterface>>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    if quote_config.data_is_empty() {
        return debit_market(market, treasury, amount);
    }
    // Owned deserialize, not Account::try_from — the latter borrows an
    // AccountInfo for 'info and this one is local. Same shape as `migrate`.
    let qc: QuoteConfig = {
        let data = quote_config.try_borrow_data()?;
        let mut slice: &[u8] = &data;
        QuoteConfig::try_deserialize(&mut slice)?
    };
    let from = market_quote_vault.ok_or(LaunchpadError::QuoteVaultMismatch)?;
    let to = treasury_quote.ok_or(LaunchpadError::QuoteVaultMismatch)?;
    let qmint = quote_mint.ok_or(LaunchpadError::QuoteVaultMismatch)?;
    let qprog = quote_token_program.ok_or(LaunchpadError::QuoteVaultMismatch)?;
    require!(qmint.key() == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
    require!(
        qprog.key() == qc.quote_token_program,
        LaunchpadError::QuoteVaultMismatch
    );
    // WHERE the money lands, checked against the treasury the config pins —
    // not merely that the account is shaped like a token account. `treasury`
    // is `address = config.platform_treasury` in both callers, so pinning the
    // destination's OWNER to it pins the destination.
    require!(to.mint == qc.quote_mint, LaunchpadError::QuoteVaultMismatch);
    require!(to.owner == treasury.key(), LaunchpadError::QuoteVaultMismatch);
    let mint_key = market.mint;
    let seeds: &[&[u8]] = &[MARKET_SEED, mint_key.as_ref(), &[market.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            qprog.to_account_info(),
            TransferChecked {
                from: from.to_account_info(),
                mint: qmint.to_account_info(),
                to: to.to_account_info(),
                authority: market.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        qc.quote_decimals,
    )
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

/// `create_launch_marketing` — spec §2.3.3, accounts in this exact order.
/// Every typed account is Boxed: sixteen accounts with three `init`s put the
/// generated `try_accounts` past the 4 KB BPF frame otherwise, and boxing
/// costs nothing on the wire.
#[derive(Accounts)]
pub struct CreateLaunchMarketing<'info> {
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
    /// The Token-2022 mint the client initialized in this transaction with the
    /// paper-hands hook; authority = the market PDA, revoked in the handler
    /// after both mints. Not `init`: Anchor cannot express the extension.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Vault token account holding the curve's supply. Authority = Vault PDA.
    /// Created under the mint's token program, so it carries the account
    /// extension the hook requires.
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
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["config"] on sigma_marketing. Unchecked here so the marketing
    /// program's `Config` type does not collide with this program's own in the
    /// IDL (the same reason ExecuteBigRed reads the DEX config unchecked); the
    /// CPI deserializes and validates it.
    #[account(
        seeds = [sigma_marketing::constants::CONFIG_SEED],
        bump,
        seeds::program = sigma_marketing::ID,
    )]
    pub marketing_config: UncheckedAccount<'info>,
    /// CHECK: ["allocation", mint] on sigma_marketing — created by the CPI.
    #[account(
        mut,
        seeds = [sigma_marketing::constants::ALLOCATION_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_marketing::ID,
    )]
    pub marketing_allocation: UncheckedAccount<'info>,
    /// CHECK: ["marketing_vault", mint] on sigma_marketing — created by the
    /// CPI, then minted into by this instruction.
    #[account(
        mut,
        seeds = [sigma_marketing::constants::VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_marketing::ID,
    )]
    pub marketing_vault: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_paperhands — the hook's
    /// validation account, created by the marketing program's CPI into the hook.
    #[account(
        mut,
        seeds = [sigma_paperhands::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_paperhands::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub marketing_program: Program<'info, SigmaMarketing>,
    pub paperhands_program: Program<'info, SigmaPaperhands>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

/// `create_launch_gold` — spec §3, accounts in this exact order: the
/// create_launch prefix (the mint not signing, as for the marketing launch),
/// then the Gold program's three PDAs and the program itself. Every typed
/// account is Boxed for the same 4 KB-frame reason as CreateLaunchMarketing.
#[derive(Accounts)]
pub struct CreateLaunchGold<'info> {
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
    /// The Token-2022 mint the client initialized in this transaction with the
    /// gold hook; authority = the market PDA, revoked in the handler after the
    /// mint. Not `init`: Anchor cannot express the extension.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Vault token account holding the curve's supply. Authority = Vault PDA.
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
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    /// Inert on a Gold market (D1), but its presence is what buy/sell require.
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["gold", mint] on sigma_gold — created by the CPI. Unchecked so
    /// the Gold program's types stay out of this IDL (the ExecuteBigRed /
    /// CreateLaunchMarketing precedent).
    #[account(
        mut,
        seeds = [GOLD_CONFIG_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_config: UncheckedAccount<'info>,
    /// CHECK: ["gold_vault", mint] on sigma_gold — the reflection vault, a
    /// system-owned PDA the CPI makes rent-exempt.
    #[account(
        mut,
        seeds = [GOLD_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_vault: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_gold — the hook's
    /// validation account, created by the CPI.
    #[account(
        mut,
        seeds = [sigma_gold::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

/* ── Fee split accounts (docs/fee-split-pivot-2026-10-11.md §6.2) — APPENDED ── */

/// `create_launch_split` — the `CreateLaunchGold` list VERBATIM, then the
/// split, then the marketing bolt-on's two OPTIONAL accounts (the program id
/// in their slots when `marketing_bps == 0`). Typed accounts are Boxed for the
/// same 4 KB-frame reason as CreateLaunchGold; boxing changes nothing on the
/// wire.
#[derive(Accounts)]
pub struct CreateLaunchSplit<'info> {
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
    /// The Token-2022 mint the client initialized in this transaction with the
    /// composite (sigma_gold) hook; authority = the market PDA, revoked in the
    /// handler after the mint. Not `init`: Anchor cannot express the extension.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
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
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    /// Armed later only when the split gives the dev a share (O3).
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["gold", mint] on sigma_gold — created by the CPI.
    #[account(
        mut,
        seeds = [GOLD_CONFIG_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_config: UncheckedAccount<'info>,
    /// CHECK: ["gold_vault", mint] on sigma_gold — the holders' vault, a
    /// system-owned PDA the CPI makes rent-exempt.
    #[account(
        mut,
        seeds = [GOLD_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_vault: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_gold — the composite
    /// hook's validation account, created by the CPI.
    #[account(
        mut,
        seeds = [sigma_gold::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// The locked division of the creator leg.
    #[account(
        init,
        payer = creator,
        space = 8 + LaunchSplit::INIT_SPACE,
        seeds = [SPLIT_SEED, mint.key().as_ref()],
        bump
    )]
    pub launch_split: Box<Account<'info, LaunchSplit>>,
    /// The marketing ledger — present exactly when `marketing_bps > 0`.
    #[account(
        init,
        payer = creator,
        space = 8 + marketing::MarketingAllocation::INIT_SPACE,
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump
    )]
    pub marketing_allocation: Option<Box<Account<'info, marketing::MarketingAllocation>>>,
    /// The airdrop bucket — authority = the MARKET PDA, which signs every
    /// claim transfer and the settle burn. Present exactly when the ledger is.
    #[account(
        init,
        payer = creator,
        seeds = [MARKETING_VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub marketing_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

/// `create_launch_split_v3` (t35u) — `CreateLaunchSplit` with the mint
/// CREATED by the program (the only difference) and no Rent sysvar. Same
/// field names, so `create_launch_split_body!` expands unchanged.
#[derive(Accounts)]
pub struct CreateLaunchSplitV3<'info> {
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
    /// The launch mint, CREATED HERE (create_v2 style, t35u): a fresh
    /// Token-2022 mint whose keypair signs the transaction, with exactly one
    /// extension — TransferHook → sigma_gold, authority None (nobody can ever
    /// repoint it) — decimals TOKEN_DECIMALS, mint authority = the market PDA
    /// (revoked in the body after the supply is minted), no freeze authority.
    /// Replaces the three client instructions (createAccount,
    /// initializeTransferHook, initializeMint2) v1/v2 trust the client to
    /// send, which is what lets create + ATA + first buy fit one transaction.
    /// Declared after `market` (its authority) and before `vault_token`
    /// (which Anchor initializes against it).
    #[account(
        init,
        payer = creator,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = market,
        mint::token_program = token_program,
        extensions::transfer_hook::program_id = gold_program,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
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
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    /// Armed later only when the split gives the dev a share (O3).
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["gold", mint] on sigma_gold — created by the CPI.
    #[account(
        mut,
        seeds = [GOLD_CONFIG_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_config: UncheckedAccount<'info>,
    /// CHECK: ["gold_vault", mint] on sigma_gold — the holders' vault, a
    /// system-owned PDA the CPI makes rent-exempt.
    #[account(
        mut,
        seeds = [GOLD_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_vault: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_gold — the composite
    /// hook's validation account, created by the CPI.
    #[account(
        mut,
        seeds = [sigma_gold::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// The locked division of the creator leg.
    #[account(
        init,
        payer = creator,
        space = 8 + LaunchSplit::INIT_SPACE,
        seeds = [SPLIT_SEED, mint.key().as_ref()],
        bump
    )]
    pub launch_split: Box<Account<'info, LaunchSplit>>,
    /// The marketing ledger — present exactly when `marketing_bps > 0`.
    #[account(
        init,
        payer = creator,
        space = 8 + marketing::MarketingAllocation::INIT_SPACE,
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump
    )]
    pub marketing_allocation: Option<Box<Account<'info, marketing::MarketingAllocation>>>,
    /// The airdrop bucket — authority = the MARKET PDA, which signs every
    /// claim transfer and the settle burn. Present exactly when the ledger is.
    #[account(
        init,
        payer = creator,
        seeds = [MARKETING_VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub marketing_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    // No `rent` sysvar: nothing here reads it as an account (Anchor's `init`
    // and the Gold CPI use `Rent::get()`), and one account less is 32 bytes
    // less in the atomic create + ATA + buy transaction.
}

/* ── Zero Capital accounts (docs/zero-capital-launch-2026-11-06.md §8.1) — APPENDED ── */

/// `create_launch_zerocap` — the `CreateLaunchSplit` list VERBATIM (same
/// order, same constraints, so the doors share one body through
/// `create_launch_split_body!`), then the four Zero Capital accounts. Flat rather than a
/// nested `CreateLaunchSplit` field so the IDL shows the same account names a
/// split create has, plus four, and the client's instruction builder is the
/// split builder plus four keys. Typed accounts Boxed for the same 4 KB-frame
/// reason; boxing changes nothing on the wire.
#[derive(Accounts)]
pub struct CreateLaunchZerocap<'info> {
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
    /// The Token-2022 mint the client initialized in this transaction with the
    /// composite (sigma_gold) hook; authority = the market PDA, revoked in the
    /// handler after the mint. Not `init`: Anchor cannot express the extension.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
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
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    /// Armed later only when the split gives the dev a share (O3).
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["gold", mint] on sigma_gold — created by the CPI.
    #[account(
        mut,
        seeds = [GOLD_CONFIG_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_config: UncheckedAccount<'info>,
    /// CHECK: ["gold_vault", mint] on sigma_gold — the holders' vault, a
    /// system-owned PDA the CPI makes rent-exempt.
    #[account(
        mut,
        seeds = [GOLD_VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub gold_vault: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_gold — the composite
    /// hook's validation account, created by the CPI.
    #[account(
        mut,
        seeds = [sigma_gold::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_gold::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// The locked division of the creator leg.
    #[account(
        init,
        payer = creator,
        space = 8 + LaunchSplit::INIT_SPACE,
        seeds = [SPLIT_SEED, mint.key().as_ref()],
        bump
    )]
    pub launch_split: Box<Account<'info, LaunchSplit>>,
    /// The marketing ledger — present exactly when `marketing_bps > 0`.
    #[account(
        init,
        payer = creator,
        space = 8 + marketing::MarketingAllocation::INIT_SPACE,
        seeds = [MARKETING_ALLOCATION_SEED, mint.key().as_ref()],
        bump
    )]
    pub marketing_allocation: Option<Box<Account<'info, marketing::MarketingAllocation>>>,
    /// The airdrop bucket — authority = the MARKET PDA, which signs every
    /// claim transfer and the settle burn. Present exactly when the ledger is.
    #[account(
        init,
        payer = creator,
        seeds = [MARKETING_VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
        token::token_program = token_program,
    )]
    pub marketing_vault: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub gold_program: Program<'info, SigmaGold>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
    /// CHECK: ["zerocap_config"] on sigma_zerocap — Sigma's authority-tuned
    /// unlock, read by the `record_grant` CPI and stamped into the grant. Must
    /// already exist (`initialize_config`); refused `ZeroCapAccountsMissing`
    /// when it does not.
    #[account(
        seeds = [sigma_zerocap::constants::CONFIG_SEED],
        bump,
        seeds::program = sigma_zerocap::ID,
    )]
    pub zerocap_config: UncheckedAccount<'info>,
    /// CHECK: ["zerocap", mint] on sigma_zerocap — the grant row, created by
    /// the CPI (mint, creator, amount, the stamped unlock, timestamps).
    #[account(
        mut,
        seeds = [sigma_zerocap::constants::GRANT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_zerocap::ID,
    )]
    pub zerocap_grant: UncheckedAccount<'info>,
    /// CHECK: ["zerocap_vault", mint] on sigma_zerocap — the Token-2022
    /// account the CPI creates with the grant PDA as authority and this
    /// handler then mints the grant into. Only `claim` can sign it out.
    #[account(
        mut,
        seeds = [sigma_zerocap::constants::VAULT_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_zerocap::ID,
    )]
    pub zerocap_vault: UncheckedAccount<'info>,
    pub zerocap_program: Program<'info, SigmaZerocap>,
    /// THE NATIVE-SOL QUOTE LOCK, as `create_launch_bagwork` carries it — a
    /// squat on ["quote_vault", mint], the address `InitQuoteConfig.quote_vault`
    /// is `init` on, so `init_quote_config` fails in the system program's
    /// `allocate` for the rest of this market's life (`NativeQuoteLock`'s
    /// docblock in state.rs has the mechanism; the Bagwork slot's docblock has
    /// why it is this seed and not ["quote", mint]).
    ///
    /// WHY A ZERO CAPITAL LAUNCH NEEDS IT. sigma_zerocap's `claim` reads
    /// `virtual_sol` as LAMPORTS and compares the FDV it computes against an
    /// unlock stamped in lamports. `init_quote_config` is creator-gated and
    /// admits a split market whose `holders_bps` is 0 — a split the free
    /// sliders (F1) allow — after which `virtual_sol` counts a 9-decimal
    /// quote asset's base units instead. A quote worth a fraction of SOL (or
    /// one the creator minted) then carries the "FDV" past the unlock at a
    /// market cap of cents, and the F2 freeze is void. The spec is SOL-only
    /// for v1, so the denomination is locked at create rather than policed
    /// at claim: the refusal is the runtime account model, which no caller
    /// can skip and no omitted account can soften. APPENDED after the four
    /// zerocap slots so the IDL's list only grows.
    #[account(
        init,
        payer = creator,
        space = 8 + NativeQuoteLock::INIT_SPACE,
        seeds = [QUOTE_VAULT_SEED, mint.key().as_ref()],
        bump
    )]
    pub quote_lock: Box<Account<'info, NativeQuoteLock>>,
}

/* ── Bagwork accounts (BAGWORK_CONTRACT_SPEC.md) — APPENDED ───────────────── */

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
    /// Sigma's TWO extensions — the transfer hook and the transfer-fee config.
    /// Authority = the market PDA, revoked in the handler after the mint. Not
    /// `init`: Anchor cannot express either extension.
    #[account(mut)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Vault token account holding the curve's supply. Authority = Vault PDA.
    /// Created under the MINT'S token program, so anchor-spl sizes it for the
    /// account extensions the mint's extensions require — TransferFeeAmount,
    /// without which this account could not hold a taxed transfer at all.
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
    /// Its address is also what the hook program records as the curve
    /// counterparty, derived from these same seeds on its side.
    #[account(seeds = [VAULT_SEED, mint.key().as_ref(), b"auth"], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// Big Red config + latch, created for every launch — see CreateLaunch.
    #[account(
        init,
        payer = creator,
        space = 8 + BigRedState::INIT_SPACE,
        seeds = [BIG_RED_STATE_SEED, mint.key().as_ref()],
        bump
    )]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["bagwork", mint] on sigma_bagwork — created by the CPI, which
    /// is also the withdraw-withheld authority the mint's fee config names.
    /// Unchecked so the Bagwork program's types stay out of this IDL (the
    /// CreateLaunchGold / CreateLaunchMarketing precedent).
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::BAGWORK_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub bagwork_config: UncheckedAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] on sigma_bagwork — the hook's
    /// validation account, created by the CPI. Every Bagwork transfer resolves
    /// its extra accounts from this.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    /// CHECK: ["bagwork_vault", mint] — a PDA of THIS program that owns the
    /// accumulator vault and signs claim payouts. It is the venue, not the
    /// hook, that holds the tax: a hook cannot transfer the mint it hooks.
    #[account(seeds = [BAGWORK_VAULT_SEED, mint.key().as_ref()], bump)]
    pub accumulator_authority: UncheckedAccount<'info>,
    /// The accumulator: every unit of tax the extension withholds is harvested
    /// into this ATA and paid out of it by `claim_reflections`. An ATA rather
    /// than a seeded account because the ATA program sizes it for the mint's
    /// extensions without this program restating them.
    #[account(
        init,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = accumulator_authority,
        associated_token::token_program = token_program,
    )]
    pub accumulator_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// THE NATIVE-SOL QUOTE LOCK — the ONE account on this struct that is not
    /// here to hold anything. `NativeQuoteLock`'s docblock (state.rs) carries
    /// the mechanism; what matters HERE is the address and the two choices
    /// behind it.
    ///
    /// ⚠️ THIS IS NOT A VAULT, DESPITE THE SEED. It is a SQUAT on the address
    /// `InitQuoteConfig.quote_vault` is `init` on, so that `init_quote_config`
    /// fails in the system program's `allocate` — during `try_accounts`,
    /// before any handler of ours runs — for the rest of this market's life.
    /// The refusal is the RUNTIME ACCOUNT MODEL rather than a branch in this
    /// program, which is exactly why no caller can skip it and no omitted
    /// account can soften it. That is what makes a Bagwork launch's native-SOL
    /// quote, and therefore its §4.6 floor, permanent rather than conventional.
    ///
    /// ⚠️ WHY ["quote_vault", mint] AND EMPHATICALLY NOT ["quote", mint].
    /// Squatting ["quote", mint] — the QuoteConfig address itself — is the
    /// version that reads better and is CATASTROPHIC. "QuoteConfig is absent"
    /// is this program's definition of "this market is lamport-denominated",
    /// tested as `quote_config.data_is_empty()` at six sites (`buy`, `sell`,
    /// `migrate`, `top_up_big_red`, `execute_big_red`, `reclaim_big_red`), and
    /// every one of them takes the QUOTE branch when it is occupied and then
    /// unwraps `Option` quote accounts a SOL launch does not have. Occupying it
    /// would close `buy`/`sell` with `QuoteMarketUseV2` on EVERY Bagwork launch
    /// while `buy_v2` demanded a quote vault that does not exist — a market
    /// bricked at creation, far worse than the trap it would close.
    /// ["quote_vault", mint] carries none of that meaning: NOTHING anywhere
    /// reads its existence, because every slot that names it is an
    /// `Option<InterfaceAccount<TokenAccount>>` consulted only INSIDE the
    /// `!quote_config.data_is_empty()` branch, and a client on a SOL market
    /// passes Anchor's None for it exactly as it does today. Occupying it
    /// blocks `init` and changes no reading of the market's denomination at all.
    ///
    /// ⚠️ AND WHY IT IS A TYPED, PROGRAM-OWNED ACCOUNT RATHER THAN A FUNDED
    /// DATALESS PDA (the BIG_RED_SEED / GOLD_VAULT_SEED shape). Anchor 0.31's
    /// generated `init` does not blindly call `create_account`: on a target
    /// that already holds lamports it tops up to rent exemption and then calls
    /// `allocate` + `assign`, which CONVERTS a lamport-only squat into the very
    /// account it was meant to block. `allocate` refuses only on non-empty data
    /// or a non-system owner. This account is both.
    #[account(
        init,
        payer = creator,
        space = 8 + NativeQuoteLock::INIT_SPACE,
        seeds = [QUOTE_VAULT_SEED, mint.key().as_ref()],
        bump
    )]
    pub quote_lock: Box<Account<'info, NativeQuoteLock>>,
    // ⚠️ THERE IS NO `quote_usd_pool` HERE ANY MORE. It was a creator-named
    // account that became the dollar leg of §4.6's valuation, and naming a
    // pool of their own switched the hard wall off. The floor reads this
    // launch's own pool instead — see the handler's docblock.
    pub bagwork_program: Program<'info, SigmaBagwork>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ClaimReflections<'info> {
    /// The claimant. A signer because the holder row is theirs to settle; the
    /// payout can only reach `owner_token`, whose authority is this key.
    pub owner: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: ["bagwork", mint] on sigma_bagwork — settled by the CPI.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::BAGWORK_SEED, mint.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub bagwork_config: UncheckedAccount<'info>,
    /// CHECK: ["holder", mint, owner] on sigma_bagwork — the claimant's row.
    /// Seeds bind it to THIS owner, so no wallet can settle another's.
    #[account(
        mut,
        seeds = [sigma_bagwork::constants::HOLDER_SEED, mint.key().as_ref(), owner.key().as_ref()],
        bump,
        seeds::program = sigma_bagwork::ID,
    )]
    pub holder: UncheckedAccount<'info>,
    /// CHECK: ["bagwork_vault", mint] — the accumulator vault's authority, and
    /// the signer for the payout below.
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
    /// CHECK: the buyer's ASSOCIATED token account for `mint`. Unchecked so a
    /// first buy can name an ATA that does not exist yet: the handler creates
    /// it (idempotent) through `associated_token_program` right before the
    /// tokens move, and the ATA program refuses any address that is not
    /// ATA(user, mint, token_program) or an existing account that is not that
    /// ATA. A PresaleFixed contribution returns before that point and never
    /// touches it. Saves the client's separate create-ATA instruction (≈40
    /// bytes) in the atomic create + buy.
    #[account(mut)]
    pub user_token: UncheckedAccount<'info>,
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
    // ── APPENDED, AND REQUIRED. ──────────────────────────────────────────
    /// The ATA program, for the idempotent create of `user_token` in the
    /// handler. Appended after `quote_config`, the last slot: no existing
    /// ordinal moves.
    pub associated_token_program: Program<'info, AssociatedToken>,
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
pub struct RefundPresale<'info> {
    #[account(mut, seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [CONTRIBUTION_SEED, market.key().as_ref(), user.key().as_ref()],
        bump = contribution.bump,
        has_one = user,
        close = user,
    )]
    pub contribution: Account<'info, Contribution>,
    #[account(mut)]
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct CloseContribution<'info> {
    #[account(seeds = [MARKET_SEED, market.mint.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// Canonical bump, NOT `contribution.bump`: a row created by a curve-mode
    /// buy is never written, so its stored bump (and `user`) read zero. The
    /// seeds bind the row to this signer, which `has_one` would otherwise do.
    #[account(
        mut,
        seeds = [CONTRIBUTION_SEED, market.key().as_ref(), user.key().as_ref()],
        bump,
        close = user,
    )]
    pub contribution: Account<'info, Contribution>,
    #[account(mut)]
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct ClaimFeeVault<'info> {
    #[account(mut)]
    pub recipient: Signer<'info>,
    #[account(mut, seeds = [FEE_VAULT_SEED, recipient.key().as_ref()], bump)]
    pub fee_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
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
    /// CHECK: migration-fee recipient (review 2026-11-01), pinned to
    /// `config.platform_treasury`. APPENDED LAST — ordinals above unmoved.
    #[account(mut, address = config.platform_treasury)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: ["creator_handoff", mint] on THIS program (fee sharing).
    /// Existence only — empty means the market was not handed over and the
    /// pool is seeded with `market.creator`, as before. REQUIRED and
    /// seeds-bound, not `Option<>` and not a remaining account: a keeper that
    /// could omit it would seed a handed-over market's pool with the wallet.
    /// APPENDED LAST — ordinals above unmoved.
    #[account(seeds = [HANDOFF_SEED, mint.key().as_ref()], bump)]
    pub creator_handoff: UncheckedAccount<'info>,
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

/// `set_launch_referral` — four accounts, and every one of them load-bearing.
///
/// The referral WALLET is NOT an account here: it is an instruction ARGUMENT.
/// It has to be, because the partner never signs and may not exist on chain
/// yet (a funded-on-first-trade wallet has no account until it is credited),
/// and because an account slot would invite a client to pass the partner's ATA
/// or their profile PDA by mistake. A 32-byte argument has exactly one reading.
#[derive(Accounts)]
pub struct SetLaunchReferral<'info> {
    /// Seeds-bound and `has_one = creator`: the signer below must be THIS
    /// market's creator, so nobody can delegate a cut that is not theirs.
    #[account(
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
    )]
    pub market: Account<'info, Market>,
    /// ["referral", mint]. `init` — not `init_if_needed` — is what makes this
    /// one-shot: a second call fails in the runtime, before the handler runs.
    #[account(
        init,
        payer = creator,
        space = 8 + LaunchReferral::INIT_SPACE,
        seeds = [REFERRAL_SEED, market.mint.as_ref()],
        bump,
    )]
    pub launch_referral: Account<'info, LaunchReferral>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// `hand_over_creator_fees` — see the instruction. Typed accounts are boxed to
/// keep `try_accounts` inside the 4 KB frame.
#[derive(Accounts)]
pub struct HandOverCreatorFees<'info> {
    /// Read only. `has_one = creator`: the signer below is THIS market's
    /// creator. Also the DEX CPI's authority (signed by its seeds).
    #[account(
        seeds = [MARKET_SEED, market.mint.as_ref()],
        bump = market.bump,
        has_one = creator,
    )]
    pub market: Box<Account<'info, Market>>,
    /// CHECK: the launch mint, pinned to the market's. Forwarded to the DEX,
    /// which re-derives the pool and the config from it.
    #[account(address = market.mint @ LaunchpadError::WrongTokenAccounts)]
    pub mint: UncheckedAccount<'info>,
    /// Pays the record's rent, the quote lock's and both vault top-ups.
    #[account(mut)]
    pub creator: Signer<'info>,
    /// THE CPI GUARD. The fee program's ["sharing-config", mint] must sign,
    /// and no one can forge a signature for that off-curve address: this
    /// instruction runs only inside that program's CPI, for this mint.
    #[account(
        seeds = [SHARING_CONFIG_SEED, market.mint.as_ref()],
        bump,
        seeds::program = FEE_SHARING_PROGRAM_ID,
    )]
    pub sharing_config: Signer<'info>,
    /// ["split", mint] — SPLIT MARKETS ONLY. A legacy market (plain or
    /// Bagwork) has no such account and fails here: its leg carries a
    /// referral partner's slice and Bagwork's own rules, which the handover
    /// was not designed against. Named and typed rather than looked up in the
    /// remaining accounts, so it cannot be omitted.
    #[account(seeds = [SPLIT_SEED, market.mint.as_ref()], bump = launch_split.bump)]
    pub launch_split: Box<Account<'info, LaunchSplit>>,
    /// Receives the handed-over flag (`BIG_RED_HANDED_OVER_SENTINEL`).
    #[account(mut, seeds = [BIG_RED_STATE_SEED, market.mint.as_ref()], bump = big_red_state.bump)]
    pub big_red_state: Box<Account<'info, BigRedState>>,
    /// CHECK: ["quote", mint] on THIS program. Existence only, Buy's shape —
    /// non-empty is a pair market, which is refused.
    #[account(seeds = [QUOTE_SEED, market.mint.as_ref()], bump)]
    pub quote_config: UncheckedAccount<'info>,
    /// ["creator_handoff", mint]. `init` — not `init_if_needed` — is what
    /// makes the handover one-shot: a second call fails before the handler.
    #[account(
        init,
        payer = creator,
        space = 8 + CreatorHandoff::INIT_SPACE,
        seeds = [HANDOFF_SEED, market.mint.as_ref()],
        bump,
    )]
    pub creator_handoff: Box<Account<'info, CreatorHandoff>>,
    /// This program's ["fee_vault", sharing_config] — where the curve's leg
    /// accrues from now on.
    #[account(mut, seeds = [FEE_VAULT_SEED, sharing_config.key().as_ref()], bump)]
    pub recipient_fee_vault: SystemAccount<'info>,
    /// The DEX's ["fee_vault", sharing_config] — same seed bytes, the DEX's id.
    #[account(
        mut,
        seeds = [sigma_dex::constants::FEE_VAULT_SEED, sharing_config.key().as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_fee_vault: SystemAccount<'info>,
    /// CHECK: the DEX pool of this mint — validated by the DEX in the CPI,
    /// and touched only when the market has migrated.
    #[account(
        mut,
        seeds = [sigma_dex::constants::POOL_SEED, market.mint.as_ref()],
        bump,
        seeds::program = sigma_dex::ID,
    )]
    pub dex_pool: UncheckedAccount<'info>,
    pub dex_program: Program<'info, SigmaDex>,
    pub system_program: Program<'info, System>,
    /// CHECK: THE NATIVE-SOL QUOTE LOCK — ["quote_vault", mint], the address
    /// `InitQuoteConfig.quote_vault` is `init` on. Created here as a
    /// `NativeQuoteLock` when the address is untouched, accepted as it stands
    /// when the market already has one (a Zero Capital launch), refused when
    /// it is anything else. Untyped and NOT `init` for exactly that reason —
    /// `ensure_quote_lock` carries the argument and does the checking.
    /// Seeds-bound and required, so a handover cannot leave it out. LAST, so
    /// the thirteen slots above keep their ordinals.
    #[account(mut, seeds = [QUOTE_VAULT_SEED, market.mint.as_ref()], bump)]
    pub quote_lock: UncheckedAccount<'info>,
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

/* ── Fee-split units — docs/TOKEN_CONTRACTS_SPEC.md §1.6 ─────────────────── */

/// `split_trade_fee` is the one place the 1.30% becomes money, and the launch
/// referral changed what the legs MEAN without changing a single transfer's
/// arithmetic. These pin the three properties that change was supposed to have,
/// at the only altitude where they are cheap to check: pure maths, no validator,
/// no accounts.
///
/// Why these and not a localnet suite: tests/launch-referral.ts proves the
/// lamports land in the right wallets, which needs a chain. What it CANNOT
/// cheaply prove is that no trade size anywhere makes the treasury's cut depend
/// on whether a partner exists — that is a sweep over every fee, and it belongs
/// here.
#[cfg(test)]
mod zerocap_grant_share_tests {
    use super::*;

    /// The mint's supply after `create_launch_zerocap`, as `create_launch_split_impl`
    /// mints it: the curve's billion, the grant `grant_amount(TOTAL_SUPPLY)`,
    /// and the marketing bucket `reserved_for(bps)` when the slider is on.
    fn final_supply(marketing_bps: u16) -> (u128, u128) {
        let grant = sigma_zerocap::math::grant_amount(TOTAL_SUPPLY).unwrap() as u128;
        let bucket = if marketing_bps > 0 { marketing::reserved_for(marketing_bps).unwrap() as u128 } else { 0 };
        (grant, TOTAL_SUPPLY as u128 + grant + bucket)
    }

    /// THE RULE, PINNED AT BOTH ENDS OF THE SLIDER: the grant is ONE constant
    /// (the founder named 30,927,835 tokens — change 3), exactly 3% of
    /// curve + grant, and it does NOT scale with the marketing bucket — a
    /// bucket dilutes the curve and the grant alike. Every surface that says
    /// "3% of supply" means this: 3% of the curve plus the grant, which is
    /// 3% of the final supply only with the bucket off. A future change that
    /// made the grant follow the slider, or one that made the copy promise 3%
    /// of a marketing-on final supply, fails here rather than drifting.
    #[test]
    fn the_grant_is_three_percent_of_curve_plus_grant_at_every_slider_position() {
        for (bps, share_e9) in [(0u16, 2_999_999_999u128), (500, 2_861_230_329), (2_000, 2_512_562_814)] {
            let (grant, supply) = final_supply(bps);
            assert_eq!(grant, 30_927_835_051_546, "marketing {bps} bps: the grant moved");
            // grant / final supply, in billionths of a percent, floored.
            assert_eq!(grant * 100_000_000_000 / supply, share_e9, "marketing {bps} bps: the share");
            // Of curve + grant the share is 3% at every slider position.
            assert_eq!(grant * 100_000_000_000 / (TOTAL_SUPPLY as u128 + grant), 2_999_999_999, "marketing {bps} bps");
        }
        assert_eq!(final_supply(0).1, 1_030_927_835_051_546);
        assert_eq!(final_supply(MARKETING_MAX_BPS).1, 1_230_927_835_051_546);
    }
}

#[cfg(test)]
mod fee_split_tests {
    use super::*;

    /// What each recipient actually receives from one trade's fee, modelling
    /// the four handlers' branch rather than re-deriving `split_trade_fee`:
    /// `referred` is the only input that differs between a launch with a
    /// partner and one without.
    ///
    /// (to_creator, to_partner, to_lp, to_treasury)
    fn payouts(fee: u64, referred: bool) -> (u64, u64, u64, u64) {
        let legs = split_trade_fee(fee).unwrap();
        let partner = if referred { legs.referral } else { 0 };
        (legs.creator - partner, partner, legs.lp, legs.treasury)
    }

    /// THE PROPERTY THE WHOLE PASS TURNS ON: naming a partner moves money
    /// between the creator and the partner and NOWHERE ELSE. Sigma's leg and
    /// the LP's are bit-identical in both worlds, and both worlds still hand
    /// out exactly `fee`.
    ///
    /// Asserted over every fee rather than argued, because the shape this
    /// replaced made the same decision at four call sites — each adding the
    /// referral onto the treasury in its own expression — and four copies of a
    /// policy is how the referral came to be Sigma's 10 bps under the creator's
    /// name in the first place.
    #[test]
    fn a_referral_moves_money_only_between_the_creator_and_the_partner() {
        for fee in 0u64..20_000 {
            let (creator, partner, lp, treasury) = payouts(fee, true);
            let (solo_creator, solo_partner, solo_lp, solo_treasury) = payouts(fee, false);
            assert_eq!(solo_partner, 0, "fee {fee}: an unreferred launch paid a partner");
            assert_eq!(treasury, solo_treasury, "fee {fee}: Sigma's leg moved with the referral");
            assert_eq!(lp, solo_lp, "fee {fee}: the LP leg moved with the referral");
            assert_eq!(
                creator + partner,
                solo_creator,
                "fee {fee}: the delegated pair does not add up to the undelegated creator leg"
            );
            assert_eq!(
                creator + partner + lp + treasury,
                fee,
                "fee {fee}: a referred trade did not hand out the whole fee"
            );
            assert_eq!(
                solo_creator + solo_lp + solo_treasury,
                fee,
                "fee {fee}: an unreferred trade did not hand out the whole fee"
            );
        }
    }

    /// Creator + referral == the creator-leg constant's share, to the lamport:
    /// the partner's slice is carved OUT of the creator's leg, never added to
    /// it. Stated as the identity the handlers actually evaluate
    /// (`creator - referral` paid to the creator, `referral` to the partner) so
    /// a regression in either direction shows up as unpaid or over-paid money.
    #[test]
    fn creator_plus_referral_is_the_creator_leg_and_never_more() {
        for fee in 0u64..20_000 {
            let legs = split_trade_fee(fee).unwrap();
            assert!(
                legs.referral <= legs.creator,
                "fee {fee}: the referral slice ({}) exceeded the leg it comes out of ({})",
                legs.referral,
                legs.creator
            );
            let paid_to_creator = legs.creator - legs.referral;
            assert_eq!(
                paid_to_creator + legs.referral,
                legs.creator,
                "fee {fee}: the two halves of the creator leg do not reassemble"
            );
        }
    }

    /// The legs still exhaust the fee — unchanged from before the referral, and
    /// restated because the referral is now INSIDE `creator` and a reader who
    /// adds all four fields gets 140 bps' worth of nonsense.
    #[test]
    fn the_three_legs_exhaust_the_fee_and_the_referral_is_not_a_fourth() {
        for fee in 0u64..20_000 {
            let legs = split_trade_fee(fee).unwrap();
            assert_eq!(
                legs.creator + legs.lp + legs.treasury,
                fee,
                "fee {fee}: the legs did not sum to the fee"
            );
        }
    }

    /// The headline numbers, on a fee big enough that flooring is invisible:
    /// 1.30% of 1 SOL is 13,000,000 lamports, and the split is 50 / 20 / 60 of
    /// 130 with 10 of the creator's 50 delegable. Written as PRODUCT figures
    /// rather than as expressions over the constants, for the reason
    /// curve.rs's snipe table gives: a test that restates the implementation
    /// agrees with it no matter what it becomes.
    #[test]
    fn one_sol_of_trade_splits_into_the_published_figures() {
        let fee = 13_000_000u64; // 1.30% of 1 SOL
        let legs = split_trade_fee(fee).unwrap();
        assert_eq!(legs.creator, 5_000_000, "the creator's 0.50%");
        assert_eq!(legs.referral, 1_000_000, "the partner's 0.10%, out of that 0.50%");
        assert_eq!(legs.lp, 2_000_000, "the LP's 0.20%");
        assert_eq!(legs.treasury, 6_000_000, "Sigma's 0.60%");
        assert_eq!(legs.creator - legs.referral, 4_000_000, "the creator's 0.40% when delegated");
    }

    /// Sigma's take did not move on the day the referral landed. The old shape
    /// charged TREASURY_FEE_BPS = 50 and then handed the treasury the 10 bps
    /// referral leg as well; the new one charges 60 and hands it nothing. Pinned
    /// against the OLD formula computed here, because the only way to show two
    /// models agree is to evaluate both.
    #[test]
    fn sigma_collects_exactly_what_it_collected_before_the_referral_landed() {
        for fee in 0u64..20_000 {
            let legs = split_trade_fee(fee).unwrap();
            // The superseded four-leg split, written out: creator 50, referral
            // 10, LP 20, and the treasury's own 50 derived as the remainder.
            let old_leg = |bps: u64| (fee as u128 * bps as u128 / TRADE_FEE_BPS as u128) as u64;
            let old_creator = old_leg(50);
            let old_referral = old_leg(10);
            let old_lp = old_leg(20);
            let old_treasury = fee - old_creator - old_referral - old_lp;
            // And what the four call sites then actually credited the treasury:
            // its own leg PLUS the referral leg, because nothing else could
            // receive the latter.
            let old_treasury_cut = old_treasury + old_referral;
            assert_eq!(
                legs.treasury, old_treasury_cut,
                "fee {fee}: Sigma's total take changed"
            );
        }
    }
}

/* ── Layer 2 units — the REFUSING arm of `refuse_unfloored_bagwork_trade` ──
 *
 * ⚠️ WHY THIS BLOCK EXISTS AT ALL, AND WHY IT IS THE ONLY PLACE IT CAN.
 * `refuse_unfloored_bagwork_trade` runs on every `buy_v2` and every `sell_v2`.
 * Its PASS-THROUGH arm is therefore covered to death by accident of being on
 * the money path — the sixteen quote-trade call sites across tests/big-red.ts
 * and tests/launch-referral.ts drive its `Ok(())` on an unhooked mint on every
 * localnet run, which is the regression that would hurt a live market most.
 *
 * Its REFUSING arm had NO coverage anywhere, and could not get any on chain.
 * The state it refuses — a market whose mint carries sigma-bagwork's hook AND
 * which holds a `QuoteConfig` — is structurally unconstructible: layer 1 (the
 * ["quote_vault", mint] lock funded by `create_launch_bagwork`) makes
 * `init_quote_config` fail inside `system_program::allocate` during
 * `try_accounts`, and `CreateLaunch.mint` being Anchor `init` makes the
 * complementary ordering fail the same way. tests/bagwork.ts's
 * `test_creation_theLayer2TradeGateHasNoReachableState_*` drives both closures
 * on a real validator and asserts exactly that. So there is no fixture a
 * localnet suite could build, and WEAKENING LAYER 1 TO MAKE LAYER 2 REACHABLE
 * WOULD BE RE-OPENING THE TRAP TO TEST THE BACKSTOP.
 *
 * A unit test has the one capability the chain no longer does: it can hand the
 * function the mint BYTES directly. `refuse_unfloored_bagwork_trade` takes
 * `&AccountInfo` and a `&Pubkey` and touches no other account, no sysvar and no
 * CPI, so a synthetic Token-2022 mint buffer and a borrowed `AccountInfo` are a
 * complete, honest driver for it — the same technique sigma-dex's
 * `reject_hazardous_mint_extensions` block already uses, for the same reason.
 * NO PRODUCTION CODE WAS CHANGED TO MAKE THIS TESTABLE.
 *
 * What these units CANNOT prove, said plainly rather than left to be assumed:
 * that `buy_v2` and `sell_v2` actually CALL the function (asserted by
 * scripts/verify-quote-registry.ts §13c, which greps both bodies
 * comment-stripped), and that the mint slot they read it off is non-omittable
 * (asserted by §13c and by tests/bagwork.ts off the built IDL).
 */
#[cfg(test)]
mod unfloored_bagwork_trade_tests {
    use super::*;
    use anchor_lang::solana_program::{program_option::COption, program_pack::Pack};
    use anchor_spl::token_interface::spl_token_2022::{
        extension::{BaseStateWithExtensionsMut, StateWithExtensionsMut},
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

    /// A Token-2022 mint's bytes carrying exactly one TransferHook extension,
    /// `(program_id, authority)` spelled out.
    ///
    /// The AUTHORITY is a parameter rather than hard-wired to `None` because
    /// `mint_hooked_by` reads it: a hook whose authority is still live does NOT
    /// count as hooked, so it is a boundary of the refusal and not a detail of
    /// the fixture. See `a_bagwork_hook_with_a_live_authority_is_not_a_bagwork_launch`.
    fn hook_mint_buf(program_id: Pubkey, authority: Option<Pubkey>) -> Vec<u8> {
        let len =
            ExtensionType::try_calculate_account_len::<Mint2022>(&[ExtensionType::TransferHook])
                .unwrap();
        let mut buf = vec![0u8; len];
        {
            let mut st = StateWithExtensionsMut::<Mint2022>::unpack_uninitialized(&mut buf).unwrap();
            let h = st.init_extension::<TransferHook>(true).unwrap();
            h.program_id = Some(program_id).try_into().unwrap();
            h.authority = authority.try_into().unwrap();
            st.base = bare_mint();
            st.pack_base();
            st.init_account_type().unwrap();
        }
        buf
    }

    /// A Token-2022 mint with NO extensions at all — the shape every plain,
    /// Gold-less, Bagwork-less launch mint has, and the one the sixteen
    /// on-chain quote trades drive.
    fn plain_mint_buf() -> Vec<u8> {
        let mut buf = vec![0u8; Mint2022::LEN];
        Mint2022::pack(bare_mint(), &mut buf).unwrap();
        buf
    }

    /// Drive the function under test. `owner` is the mint account's program
    /// owner, which `mint_hooked_by` checks FIRST.
    fn trade(owner: &Pubkey, buf: &mut [u8], quote_mint: &Pubkey) -> Result<()> {
        let key = Pubkey::new_unique();
        let mut lamports = 1u64;
        let ai = AccountInfo::new(&key, false, false, &mut lamports, buf, owner, false, 0);
        refuse_unfloored_bagwork_trade(&ai, quote_mint)
    }

    /// The same, on a Token-2022-owned mint — the only owner that can carry a
    /// hook at all, and therefore the owner of every interesting case.
    fn trade_2022(buf: &mut [u8], quote_mint: &Pubkey) -> Result<()> {
        trade(&anchor_spl::token_2022::ID, buf, quote_mint)
    }

    fn code(r: Result<()>) -> Option<u32> {
        match r {
            Ok(()) => None,
            Err(Error::AnchorError(e)) => Some(e.error_code_number),
            Err(e) => panic!("not an Anchor error: {e:?}"),
        }
    }

    /// 6060. Written as `6000 + the variant` rather than as the literal, so a
    /// mid-enum insertion in errors.rs renumbers this test's expectation
    /// alongside the program's — the ordinal itself is pinned by
    /// scripts/verify-client-ordinals and by the deployed-IDL parity gate,
    /// which is where that belongs.
    const NO_FLOOR: u32 = 6000 + LaunchpadError::BagworkQuoteHasNoFloor as u32;

    /// A quote asset that is not native SOL. Any non-zero pubkey is one: the
    /// floor predicate is a compare against the all-zero sentinel, so there is
    /// nothing special about which non-zero key this is.
    fn unfloored_quote() -> Pubkey {
        Pubkey::new_unique()
    }

    /* ── The predicate the whole gate turns on ──────────────────────────── */

    /// `quote_has_bagwork_floor` is bagwork's own one arm, read through
    /// bagwork's own `pub` constant. Pinned here as well as in
    /// verify-quote-registry §11/§13a because the units below are only
    /// meaningful if "has a floor" means what it says.
    #[test]
    fn only_the_native_sentinel_has_a_floor() {
        assert!(
            quote_has_bagwork_floor(&sigma_bagwork::constants::NATIVE_QUOTE),
            "native SOL must have a §4.6 floor, or every Bagwork launch is unfloored"
        );
        assert!(
            quote_has_bagwork_floor(&Pubkey::default()),
            "and the sentinel must still be the all-zero key — the ABSENCE of a quote \
             descriptor, which is what 'a Bagwork market with no QuoteConfig' is on the wire"
        );
        for _ in 0..64 {
            let k = Pubkey::new_unique();
            assert!(
                !quote_has_bagwork_floor(&k),
                "a real quote mint ({k}) must NOT read as floored: bagwork's floor_for_quote \
                 has exactly one arm and this is not it"
            );
        }
    }

    /* ── THE REFUSING ARM — the whole reason this module exists ─────────── */

    /// THE CASE WITH NO OTHER COVERAGE ANYWHERE IN THE REPO: a Bagwork launch
    /// mint, a quote asset bagwork cannot floor, and the refusal that keeps
    /// holders out of a market whose 20% wall could never lift.
    #[test]
    fn a_bagwork_mint_with_an_unfloored_quote_is_refused() {
        let mut buf = hook_mint_buf(BAGWORK_PROGRAM_ID, None);
        assert_eq!(
            code(trade_2022(&mut buf, &unfloored_quote())),
            Some(NO_FLOOR),
            "a Bagwork launch quoted in an asset with no §4.6 floor must be refused \
             BagworkQuoteHasNoFloor on both trade legs — this arm has no on-chain spec \
             because layer 1 makes the state unconstructible, so this unit is the ONLY \
             thing standing between a deleted gate and a silent green suite"
        );
    }

    /// And the refusal is not a lucky by-product of the error being the only
    /// one in the function: the same mint and the FLOORED quote passes, so the
    /// refusal is keyed to the quote and not to the hook alone.
    #[test]
    fn the_same_bagwork_mint_passes_on_the_floored_quote() {
        let mut buf = hook_mint_buf(BAGWORK_PROGRAM_ID, None);
        assert!(
            trade_2022(&mut buf, &sigma_bagwork::constants::NATIVE_QUOTE).is_ok(),
            "a native-SOL-quoted Bagwork launch is the ONLY Bagwork launch there is, and it \
             must trade: a gate that refused it would brick every Bagwork market ever made"
        );
    }

    /* ── AND THE REFUSAL STAYS NARROW ──────────────────────────────────────
     *
     * Every case below is a market that MUST keep trading. They are not
     * padding: a §4.6 wall only exists on a Bagwork launch, so a gate that
     * widened to any of these would refuse trades on launches that have no
     * floor to be denied in the first place — and three of the four are shapes
     * that exist on devnet today.
     */

    /// A NON-BAGWORK LAUNCH ON AN UNFLOORED QUOTE MUST TRADE. This is the case
    /// that keeps the refusal narrow, and the one the money path depends on:
    /// every plain quote-denominated market is this shape, and it is exactly
    /// the shape the sixteen on-chain quote trades drive.
    #[test]
    fn a_plain_mint_with_an_unfloored_quote_passes() {
        let mut buf = plain_mint_buf();
        assert!(
            trade_2022(&mut buf, &unfloored_quote()).is_ok(),
            "a launch with no Bagwork hook has no §4.6 wall, so there is nothing for this \
             gate to refuse — refusing here would take down every plain USDC-quoted market"
        );
    }

    /// The same, for a mint owned by LEGACY SPL Token, which cannot carry an
    /// extension at all. `mint_hooked_by` returns on the owner compare before
    /// it borrows a byte, and this pins that early return.
    #[test]
    fn a_legacy_spl_mint_with_an_unfloored_quote_passes() {
        let mut buf = vec![0u8; Mint2022::LEN];
        Mint2022::pack(bare_mint(), &mut buf).unwrap();
        assert!(
            trade(&anchor_spl::token::ID, &mut buf, &unfloored_quote()).is_ok(),
            "a legacy SPL-Token mint has no TransferHook extension by construction"
        );
    }

    /// THE BOUNDARY THE SIGNATURE ACTUALLY EXPOSES: a hook that is PRESENT but
    /// points at a DIFFERENT program. Driven with the venue's two other real
    /// hook programs — Gold and paper-hands — because those are live launch
    /// kinds on this venue and not invented ids, plus a random id for the
    /// general case.
    #[test]
    fn a_hook_pointing_at_another_program_passes() {
        for (label, pid) in [
            ("sigma_gold", GOLD_PROGRAM_ID),
            ("sigma_paperhands", sigma_paperhands::ID),
            ("an unrelated program", Pubkey::new_unique()),
        ] {
            let mut buf = hook_mint_buf(pid, None);
            assert!(
                trade_2022(&mut buf, &unfloored_quote()).is_ok(),
                "{label}: a hooked mint is not a BAGWORK mint, and only a Bagwork launch has a \
                 §4.6 floor to be denied. A gate keyed to 'has any hook' would refuse every \
                 Gold and every marketing launch on a quote market"
            );
        }
    }

    /// AND A BAGWORK HOOK WHOSE AUTHORITY IS STILL LIVE DOES NOT COUNT, which
    /// is `mint_hooked_by`'s second clause and is deliberate rather than a
    /// hole: such a mint is not a Bagwork launch this venue made.
    /// `BagworkMintExtensions` refuses it at `create_launch_bagwork` — the hook
    /// must be sigma-bagwork's AND its authority burned — so no market can
    /// exist on it, and a repointable hook is a hazard the DEX side refuses
    /// outright (`reject_hazardous_mint_extensions`).
    ///
    /// Pinned so that the day `mint_hooked_by` drops the authority clause, the
    /// change shows up as a test that has to be edited rather than as a
    /// widening nobody priced.
    #[test]
    fn a_bagwork_hook_with_a_live_authority_is_not_a_bagwork_launch() {
        let mut buf = hook_mint_buf(BAGWORK_PROGRAM_ID, Some(Pubkey::new_unique()));
        assert!(
            trade_2022(&mut buf, &unfloored_quote()).is_ok(),
            "mint_hooked_by requires the hook authority to be burned; a mint that still has \
             one never passed create_launch_bagwork's BagworkMintExtensions check, so it is \
             not a Bagwork market and this gate is not what stops it"
        );
    }

    /* ── THE ORDER OF THE TWO CHECKS, WHICH IS A COST PROMISE ──────────── */

    /// The docblock promises the floor compare runs FIRST, "before any account
    /// is inspected", so a floored launch "returns having unpacked nothing".
    /// That is a claim about the common path's compute cost on every buy and
    /// sell this program serves, and it is measurable: hand the function a mint
    /// account whose bytes CANNOT be unpacked at all.
    ///
    ///   · with the floored quote it still returns `Ok(())` — it never looked;
    ///   · with an unfloored quote it fails, and NOT with BagworkQuoteHasNoFloor
    ///     — it looked, and the look is what failed.
    ///
    /// Reorder the two statements and the first half goes red. Nothing else in
    /// the repo would notice.
    #[test]
    fn the_floored_quote_returns_before_the_mint_is_ever_unpacked() {
        let mut garbage = vec![0u8; 3];
        assert!(
            trade_2022(&mut garbage, &sigma_bagwork::constants::NATIVE_QUOTE).is_ok(),
            "an unpackable mint must still pass on the floored quote, or the pubkey compare \
             is no longer first and every buy and sell on this venue pays to unpack a mint \
             extension it does not need"
        );
        // And on an unfloored quote the same unpackable mint must FAIL, with
        // the DESERIALIZE error rather than the §4.6 refusal — if an unreadable
        // mint produced BagworkQuoteHasNoFloor, the gate would be refusing
        // launches on the strength of bytes it never understood. Matched on the
        // error's own shape rather than through `code`, because this one is a
        // bare `ProgramError` from Token-2022's unpack and has no Anchor
        // ordinal at all — which is itself the distinction being asserted.
        match trade_2022(&mut garbage, &unfloored_quote()) {
            Ok(()) => panic!(
                "an unfloored quote on an unpackable mint must NOT pass: the function has to \
                 READ the mint to decide, so it cannot admit what it cannot read"
            ),
            Err(Error::ProgramError(e)) => assert_eq!(
                e.program_error,
                ProgramError::InvalidAccountData,
                "expected Token-2022's unpack to be what failed"
            ),
            Err(Error::AnchorError(e)) => panic!(
                "expected the mint unpack to fail, got Anchor error {} ({}){}",
                e.error_code_number,
                e.error_name,
                if e.error_code_number == NO_FLOOR {
                    " — the §4.6 refusal fired on bytes that were never understood"
                } else {
                    ""
                }
            ),
        }
    }

    /* ── Fee split (docs/fee-split-pivot-2026-10-11.md §6.2) ───────────── */

    fn split(team: u16, dev: u16, holders: u16) -> LaunchSplit {
        LaunchSplit { mint: Pubkey::default(), team_wallet: Pubkey::default(), team_bps: team, dev_bps: dev, holders_bps: holders, bump: 255 }
    }

    /// The founder's example — 0.1 to the team, 0.2 to the dev, 0.2 to holders —
    /// on the 10 SOL trade whose 50-bps leg is 50,000,000 lamports: the cuts
    /// are the published figures to the lamport and sum to the whole leg.
    #[test]
    fn split_cuts_divide_the_leg_by_ratio_to_the_lamport() {
        let c = split_cuts(50_000_000, &split(10, 20, 20)).unwrap();
        assert_eq!((c.team, c.dev, c.holders), (10_000_000, 20_000_000, 20_000_000));
        assert_eq!(c.team + c.dev + c.holders, 50_000_000);
    }

    /// Sigma's leg and the LP leg are computed from the FULL fee by
    /// split_trade_fee and never touched by the division — only the creator
    /// slice is divided.
    #[test]
    fn a_split_moves_nothing_but_the_creator_slice() {
        let legs = split_trade_fee(130_000_000).unwrap();
        let c = split_cuts(legs.creator, &split(25, 25, 0)).unwrap();
        assert_eq!(legs.treasury, 60_000_000);
        assert_eq!(legs.lp, 20_000_000);
        assert_eq!(c.team + c.dev + c.holders, legs.creator);
        assert_eq!((c.team, c.dev, c.holders), (25_000_000, 25_000_000, 0));
    }

    /// Dust goes to the DEV: team and holders floor, the dev takes the
    /// remainder, so the three always sum to the slice and nothing vanishes.
    #[test]
    fn split_dust_lands_on_the_dev_and_the_sum_is_exact() {
        for slice in [1u64, 3, 7, 49, 51, 999, 1_000_001] {
            for s in [split(10, 20, 20), split(1, 48, 1), split(49, 1, 0), split(0, 0, 50), split(0, 50, 0), split(50, 0, 0)] {
                let c = split_cuts(slice, &s).unwrap();
                assert_eq!(c.team + c.dev + c.holders, slice, "slice {slice}, split {:?}", (s.team_bps, s.dev_bps, s.holders_bps));
                assert_eq!(c.team, slice * s.team_bps as u64 / 50);
                assert_eq!(c.holders, slice * s.holders_bps as u64 / 50);
            }
        }
    }

    /// A zero share pays nobody: no team wallet needed, no Gold route needed.
    #[test]
    fn zero_shares_are_zero_cuts() {
        let c = split_cuts(50_000_000, &split(0, 50, 0)).unwrap();
        assert_eq!((c.team, c.dev, c.holders), (0, 50_000_000, 0));
        let c = split_cuts(50_000_000, &split(0, 0, 50)).unwrap();
        assert_eq!((c.team, c.dev, c.holders), (0, 0, 50_000_000));
    }

    /// The account the DEX reads by offset: 79 bytes, the fields where the
    /// contract says (mint @8, team_wallet @40, team_bps @72, dev_bps @74,
    /// holders_bps @76, bump @78), and Anchor's discriminator for the name.
    #[test]
    fn launch_split_layout_is_the_wire_the_dex_pins() {
        assert_eq!(8 + LaunchSplit::INIT_SPACE, 79);
        let s = LaunchSplit { mint: Pubkey::new_unique(), team_wallet: Pubkey::new_unique(), team_bps: 10, dev_bps: 20, holders_bps: 20, bump: 251 };
        let mut buf = Vec::new();
        s.try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), 79);
        assert_eq!(&buf[..8], &[22, 202, 94, 61, 172, 64, 92, 193]);
        assert_eq!(&buf[8..40], s.mint.as_ref());
        assert_eq!(&buf[40..72], s.team_wallet.as_ref());
        assert_eq!(u16::from_le_bytes([buf[72], buf[73]]), 10);
        assert_eq!(u16::from_le_bytes([buf[74], buf[75]]), 20);
        assert_eq!(u16::from_le_bytes([buf[76], buf[77]]), 20);
        assert_eq!(buf[78], 251);
    }
}

/// Review 2026-11-01: the PumpSwap-equivalent migration fee.
#[cfg(test)]
mod migration_fee_tests {
    use super::*;

    #[test]
    fn the_fee_is_pumps_documented_pool_migration_fee() {
        // pump-public-docs docs/PUMP_PROGRAM_README.md:65-67 — "15000001".
        assert_eq!(MIGRATION_FEE_LAMPORTS, 15_000_001);
    }

    #[test]
    fn sol_market_seeds_the_pool_net_of_the_fee() {
        // The post-L-4 sellout raise (GRADUATION_FEE_BPS is 0; the real
        // lp_reserved_sol also adds the accrued LP leg). Whatever it is, the
        // pool opens on exactly lp_sol - fee: 0.0176% less SOL here.
        let lp = 85_005_359_057u64;
        assert_eq!(migration_pool_sol(lp, false).unwrap(), lp - 15_000_001);
        assert!(migration_pool_sol(15_000_001, false).is_err(), "would seed a pool with 0 SOL");
        assert!(migration_pool_sol(1, false).is_err());
        assert_eq!(migration_pool_sol(15_000_002, false).unwrap(), 1);
    }

    #[test]
    fn quote_market_pool_is_untouched_the_payer_pays() {
        assert_eq!(migration_pool_sol(7_650_000_000, true).unwrap(), 7_650_000_000);
        assert_eq!(migration_pool_sol(1, true).unwrap(), 1);
    }

    #[test]
    fn the_fee_cannot_leave_the_treasury_sub_rent() {
        // A credit from 0 must reach the rent-exempt minimum of a 0-data
        // account (890_880 lamports at the default rent) or the runtime
        // rejects the transaction.
        assert!(MIGRATION_FEE_LAMPORTS > Rent::default().minimum_balance(0));
    }
}

/// t35u: `create_launch_split_v3` — the program-created hooked mint (pump.fun
/// create_v2 style) that lets create + ATA + first buy fit ONE v0
/// transaction with the shared lookup table. Pins the wire the client
/// (`buildCreateLaunchSplitV3Instruction`) encodes: discriminator, the v2
/// argument bytes unchanged, 16 accounts in v2's order minus `rent`, and the
/// mint a SIGNER (it is `init`ed here).
#[cfg(test)]
mod create_launch_split_v3_tests {
    use super::*;
    use anchor_lang::{Discriminator, InstructionData, ToAccountMetas};

    #[test]
    fn discriminator_is_anchors_for_the_name() {
        assert_eq!(
            crate::instruction::CreateLaunchSplitV3::DISCRIMINATOR,
            &[78, 146, 57, 173, 178, 67, 64, 195]
        );
    }

    #[test]
    fn arguments_are_v2s_bytes_unchanged() {
        let v2 = crate::instruction::CreateLaunchSplitV2 {
            mode: LaunchMode::FairLaunch,
            whitelist_root: [7u8; 32],
            delay_seconds: 0,
            hour_utc: 14,
            team_wallet: Pubkey::new_unique(),
            team_bps: 15,
            dev_bps: 15,
            holders_bps: 20,
            marketing_bps: 500,
            marketing_window_seconds: 86_400,
            marketing_mode: 1,
        };
        let v3 = crate::instruction::CreateLaunchSplitV3 {
            mode: LaunchMode::FairLaunch,
            whitelist_root: v2.whitelist_root,
            delay_seconds: v2.delay_seconds,
            hour_utc: v2.hour_utc,
            team_wallet: v2.team_wallet,
            team_bps: v2.team_bps,
            dev_bps: v2.dev_bps,
            holders_bps: v2.holders_bps,
            marketing_bps: v2.marketing_bps,
            marketing_window_seconds: v2.marketing_window_seconds,
            marketing_mode: v2.marketing_mode,
        };
        let (a, b) = (v2.data(), v3.data());
        // 8 discriminator + 1 + 32 + 4 + 1 + 32 + 2·4 + 4 + 1 = 91 (CREATE_LAUNCH_SPLIT_V3_DATA_BYTES)
        assert_eq!(b.len(), 91);
        assert_eq!(a[8..], b[8..]);
    }

    #[test]
    fn accounts_are_v2s_minus_rent_with_the_mint_signing() {
        let mint = Pubkey::new_unique();
        let v3 = crate::accounts::CreateLaunchSplitV3 {
            config: Pubkey::new_unique(),
            market: Pubkey::new_unique(),
            mint,
            vault_token: Pubkey::new_unique(),
            vault: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            big_red_state: Pubkey::new_unique(),
            gold_config: Pubkey::new_unique(),
            gold_vault: Pubkey::new_unique(),
            extra_account_meta_list: Pubkey::new_unique(),
            launch_split: Pubkey::new_unique(),
            marketing_allocation: None,
            marketing_vault: None,
            gold_program: Pubkey::new_unique(),
            token_program: Pubkey::new_unique(),
            system_program: Pubkey::new_unique(),
        }
        .to_account_metas(None);
        // Optional accounts encode as the program-id placeholder: always 16 metas.
        assert_eq!(v3.len(), 16);
        assert_eq!(v3[2].pubkey, mint);
        assert!(v3[2].is_signer && v3[2].is_writable, "the mint is init'ed by v3, so it signs");
        assert!(!v3.iter().any(|x| x.pubkey == anchor_lang::solana_program::sysvar::rent::ID));
    }
}

/// Fee sharing (founder, 2026-11-15): the handoff record's wire, the flag a
/// trade reads, and the lookups that find the record.
#[cfg(test)]
mod creator_handoff_tests {
    use super::*;
    use anchor_lang::{Discriminator, InstructionData, ToAccountMetas};

    fn handoff_pda(mint: &Pubkey) -> (Pubkey, u8) {
        Pubkey::find_program_address(&[HANDOFF_SEED, mint.as_ref()], &crate::ID)
    }

    fn record_bytes(h: &CreatorHandoff) -> Vec<u8> {
        let mut buf = Vec::new();
        h.try_serialize(&mut buf).unwrap();
        buf
    }

    fn brs(enabled: bool, buyback_bps: u16) -> BigRedState {
        BigRedState { mint: Pubkey::new_unique(), enabled, buyback_bps, target_sol: 0, auto_fired: false, bump: 255 }
    }

    /// 8 + 65 bytes: mint @8, recipient @40, bump @72, under Anchor's
    /// discriminator for the name — the layout the client and the fee program
    /// decode by offset.
    #[test]
    fn record_layout_is_73_bytes_mint_recipient_bump() {
        assert_eq!(CreatorHandoff::INIT_SPACE, 65);
        let h = CreatorHandoff { mint: Pubkey::new_unique(), recipient: Pubkey::new_unique(), bump: 253 };
        let buf = record_bytes(&h);
        assert_eq!(buf.len(), 73);
        let disc = anchor_lang::solana_program::hash::hash(b"account:CreatorHandoff").to_bytes();
        assert_eq!(&buf[..8], &disc[..8]);
        assert_eq!(&buf[..8], CreatorHandoff::DISCRIMINATOR);
        assert_eq!(&buf[8..40], h.mint.as_ref());
        assert_eq!(&buf[40..72], h.recipient.as_ref());
        assert_eq!(buf[72], 253);
    }

    #[test]
    fn seeds_and_fee_program_id_are_the_pinned_literals() {
        assert_eq!(HANDOFF_SEED, b"creator_handoff");
        assert_eq!(SHARING_CONFIG_SEED, b"sharing-config");
        assert_eq!(FEE_SHARING_PROGRAM_ID.to_string(), "EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo");
        // The DEX re-derives the config from ITS copy; the two must agree or
        // a handed-over pool trades on the ordinary split.
        assert_eq!(FEE_SHARING_PROGRAM_ID, sigma_dex::constants::FEE_SHARING_PROGRAM_ID);
        assert_eq!(SHARING_CONFIG_SEED, sigma_dex::constants::SHARING_CONFIG_SEED);
    }

    /// The sentinel is outside everything `configure_big_red` can write: its
    /// guard is `buyback_bps <= 10_000`, and both inits write 0. So the flag
    /// reads true for the sentinel and for nothing a creator can configure.
    #[test]
    fn sentinel_is_unrepresentable_through_configure_big_red() {
        assert_eq!(BIG_RED_HANDED_OVER_SENTINEL, u16::MAX);
        assert!(BIG_RED_HANDED_OVER_SENTINEL > 10_000);
        for bps in [0u16, 1, 5_000, 9_999, 10_000] {
            assert!(!creator_fees_handed_over(&brs(true, bps)));
            assert!(!creator_fees_handed_over(&brs(false, bps)));
        }
        assert!(creator_fees_handed_over(&brs(false, BIG_RED_HANDED_OVER_SENTINEL)));
        // The wire cannot carry the sentinel past the guard: every u16 the
        // instruction accepts is at most 10_000.
        let accepted = (0..=u16::MAX).filter(|b| *b <= 10_000).max().unwrap();
        assert!(accepted < BIG_RED_HANDED_OVER_SENTINEL);
    }

    /// Second round, decision 2: inside the launch's Golden Hour a handed-over
    /// market's WHOLE creator leg is waived — all of it or none of it, never a
    /// part — and a market with no hour never waives.
    #[test]
    fn the_hour_waives_a_handed_over_markets_whole_leg_and_nothing_else() {
        let day = 1_760_000_000i64 - 1_760_000_000i64.rem_euclid(86_400);
        let nine = day + 9 * 3_600;
        let fee = 13_000_000u64; // 1.30% of 1 SOL
        let legs = split_trade_fee(fee).unwrap();
        let slice = legs.creator;
        assert_eq!(slice, 5_000_000, "the 50 bps creator leg");
        // Inside [09:00:00, 10:00:00): the whole leg, first second to last.
        assert_eq!(handed_over_leg_waived(slice, Some(9), nine), slice);
        assert_eq!(handed_over_leg_waived(slice, Some(9), nine + 3_599), slice);
        // The second before and the second after: nothing.
        assert_eq!(handed_over_leg_waived(slice, Some(9), nine - 1), 0);
        assert_eq!(handed_over_leg_waived(slice, Some(9), nine + 3_600), 0);
        // No hour: no Gold route (None) or the no-hour marker (255) — never,
        // at any second of the day.
        for h in 0..24i64 {
            assert_eq!(handed_over_leg_waived(slice, None, day + h * 3_600), 0);
            assert_eq!(handed_over_leg_waived(slice, Some(255), day + h * 3_600), 0);
            assert_eq!(handed_over_leg_waived(slice, Some(24), day + h * 3_600), 0);
        }
        // It is the CREATOR leg and only that: what the trade still pays in
        // the hour is exactly Sigma's leg plus the LP leg, untouched.
        let waived = handed_over_leg_waived(slice, Some(9), nine);
        assert_eq!(fee - waived, legs.treasury + legs.lp);
        assert_eq!(legs.treasury + legs.lp, 8_000_000, "80 bps: Sigma 60 + LP 20");
        // Never more than the leg, on any size — a dust trade included.
        for f in [0u64, 1, 2, 3, 129, 130, 131, 1_000_003, u64::MAX / 2] {
            let l = split_trade_fee(f).unwrap();
            let w = handed_over_leg_waived(l.creator, Some(9), nine);
            assert_eq!(w, l.creator);
            assert_eq!(f - w, l.treasury + l.lp);
        }
    }

    /// The flag sits in the existing BigRedState bytes — the account does not
    /// grow and an old decoder still reads it (as 65535).
    #[test]
    fn sentinel_lives_in_the_existing_big_red_state_bytes() {
        assert_eq!(8 + BigRedState::INIT_SPACE, 53);
        let mut buf = Vec::new();
        brs(false, BIG_RED_HANDED_OVER_SENTINEL).try_serialize(&mut buf).unwrap();
        assert_eq!(buf.len(), 53);
        assert_eq!(buf[40], 0, "enabled stays false");
        assert_eq!(&buf[41..43], &[0xff, 0xff]);
    }

    #[test]
    fn find_creator_handoff_takes_the_real_record_and_nothing_else() {
        let mint = Pubkey::new_unique();
        let (key, bump) = handoff_pda(&mint);
        let recipient = Pubkey::new_unique();
        let mut data = record_bytes(&CreatorHandoff { mint, recipient, bump });
        let mut lamports = 1_000_000u64;
        let owner = crate::ID;
        let ai = AccountInfo::new(&key, false, false, &mut lamports, &mut data, &owner, false, 0);

        let found = find_creator_handoff(&mint, &[ai.clone()]).unwrap().unwrap();
        assert_eq!((found.mint, found.recipient, found.bump), (mint, recipient, bump));
        // Not on the wire, or another mint's record: None — which the trade
        // turns into HandoffAccountsMissing, never into "not handed over".
        assert!(find_creator_handoff(&mint, &[]).unwrap().is_none());
        assert!(find_creator_handoff(&Pubkey::new_unique(), &[ai]).unwrap().is_none());
    }

    #[test]
    fn find_creator_handoff_refuses_impostors() {
        let mint = Pubkey::new_unique();
        let (key, bump) = handoff_pda(&mint);
        let bytes = record_bytes(&CreatorHandoff { mint, recipient: Pubkey::new_unique(), bump });

        // Right bytes at the WRONG address (this program's, not the PDA).
        let stray = Pubkey::new_unique();
        let (mut d, mut l) = (bytes.clone(), 1u64);
        let owner = crate::ID;
        let ai = AccountInfo::new(&stray, false, false, &mut l, &mut d, &owner, false, 0);
        assert!(find_creator_handoff(&mint, &[ai]).is_err());

        // Right bytes at the right address under ANOTHER owner: skipped.
        let (mut d, mut l) = (bytes.clone(), 1u64);
        let other = Pubkey::new_unique();
        let ai = AccountInfo::new(&key, false, false, &mut l, &mut d, &other, false, 0);
        assert!(find_creator_handoff(&mint, &[ai]).unwrap().is_none());

        // Another of this program's accounts (a LaunchSplit): skipped.
        let mut d = Vec::new();
        LaunchSplit { mint, team_wallet: Pubkey::default(), team_bps: 0, dev_bps: 50, holders_bps: 0, bump: 255 }
            .try_serialize(&mut d)
            .unwrap();
        let mut l = 1u64;
        let ai = AccountInfo::new(&key, false, false, &mut l, &mut d, &owner, false, 0);
        assert!(find_creator_handoff(&mint, &[ai]).unwrap().is_none());
    }

    /// `migrate` seeds the pool with the wallet until a record exists, and
    /// with the record's recipient after.
    #[test]
    fn migrate_names_the_recipient_only_when_the_record_exists() {
        let mint = Pubkey::new_unique();
        let (key, bump) = handoff_pda(&mint);
        let wallet = Pubkey::new_unique();
        let recipient = Pubkey::new_unique();

        // Never handed over: the PDA is an unfunded, system-owned address.
        let (mut d, mut l) = (Vec::<u8>::new(), 0u64);
        let sys = system_program::ID;
        let empty = AccountInfo::new(&key, false, false, &mut l, &mut d, &sys, false, 0);
        assert_eq!(migrate_pool_creator(&empty, &mint, wallet).unwrap(), wallet);

        let (mut d, mut l) = (record_bytes(&CreatorHandoff { mint, recipient, bump }), 1u64);
        let owner = crate::ID;
        let ai = AccountInfo::new(&key, false, false, &mut l, &mut d, &owner, false, 0);
        assert_eq!(migrate_pool_creator(&ai, &mint, wallet).unwrap(), recipient);
        // A record for another mint in the slot is refused, not followed.
        assert!(migrate_pool_creator(&ai, &Pubkey::new_unique(), wallet).is_err());
    }

    /// The whole leg, to the lamport: what a handed-over trade pays the config
    /// is exactly what a split would have divided three ways.
    #[test]
    fn the_whole_leg_is_what_the_three_cuts_summed_to() {
        for fee in [0u64, 1, 129, 130, 131, 1_300, 999_999, 130_000_000] {
            let legs = split_trade_fee(fee).unwrap();
            let s = LaunchSplit { mint: Pubkey::default(), team_wallet: Pubkey::default(), team_bps: 10, dev_bps: 20, holders_bps: 20, bump: 255 };
            let c = split_cuts(legs.creator, &s).unwrap();
            assert_eq!(c.team + c.dev + c.holders, legs.creator);
            assert_eq!(legs.creator + legs.lp + legs.treasury, fee);
        }
    }

    /// The wire the fee program's CPI and the client build: no arguments, 14
    /// accounts in this order, only `creator` and `sharing_config` signing.
    #[test]
    fn hand_over_wire_is_fourteen_accounts_and_no_arguments() {
        assert_eq!(crate::instruction::HandOverCreatorFees {}.data().len(), 8);
        let disc = anchor_lang::solana_program::hash::hash(b"global:hand_over_creator_fees").to_bytes();
        assert_eq!(crate::instruction::HandOverCreatorFees::DISCRIMINATOR, &disc[..8]);
        let k: Vec<Pubkey> = (0..14).map(|_| Pubkey::new_unique()).collect();
        let metas = crate::accounts::HandOverCreatorFees {
            market: k[0],
            mint: k[1],
            creator: k[2],
            sharing_config: k[3],
            launch_split: k[4],
            big_red_state: k[5],
            quote_config: k[6],
            creator_handoff: k[7],
            recipient_fee_vault: k[8],
            dex_fee_vault: k[9],
            dex_pool: k[10],
            dex_program: k[11],
            system_program: k[12],
            quote_lock: k[13],
        }
        .to_account_metas(None);
        assert_eq!(metas.iter().map(|m| m.pubkey).collect::<Vec<_>>(), k);
        let signers: Vec<usize> = metas.iter().enumerate().filter(|(_, m)| m.is_signer).map(|(i, _)| i).collect();
        assert_eq!(signers, vec![2, 3]);
        let writable: Vec<usize> = metas.iter().enumerate().filter(|(_, m)| m.is_writable).map(|(i, _)| i).collect();
        assert_eq!(writable, vec![2, 5, 7, 8, 9, 10, 13]);
    }

    /// The lock the handover leaves is `create_launch_bagwork`'s account at
    /// `InitQuoteConfig.quote_vault`'s address: same seed, same 41 bytes.
    #[test]
    fn the_handover_lock_is_the_native_quote_lock_at_the_quote_vault_seed() {
        assert_eq!(QUOTE_VAULT_SEED, b"quote_vault");
        assert_eq!(8 + NativeQuoteLock::INIT_SPACE, 41);
        let mint = Pubkey::new_unique();
        let mut buf = vec![0u8; 41];
        let mut out: &mut [u8] = &mut buf;
        NativeQuoteLock { mint, bump: 254 }.try_serialize(&mut out).unwrap();
        assert_eq!(&buf[..8], NativeQuoteLock::DISCRIMINATOR);
        assert_eq!(&buf[8..40], mint.as_ref());
        assert_eq!(buf[40], 254);
    }

    /// An existing lock is accepted (Zero Capital), the untouched address is
    /// "create it", and anything else at that address is a pair market.
    #[test]
    fn quote_lock_probe_accepts_a_lock_creates_on_empty_and_refuses_the_rest() {
        let mint = Pubkey::new_unique();
        let (key, bump) = Pubkey::find_program_address(&[QUOTE_VAULT_SEED, mint.as_ref()], &crate::ID);
        let owner = crate::ID;
        let sys = system_program::ID;

        let mut lock_bytes = Vec::new();
        NativeQuoteLock { mint, bump }.try_serialize(&mut lock_bytes).unwrap();

        // This market's lock, already there.
        let (mut d, mut l) = (lock_bytes.clone(), 1u64);
        let ai = AccountInfo::new(&key, false, true, &mut l, &mut d, &owner, false, 0);
        assert!(quote_lock_exists(&ai, &mint).unwrap());
        // The same bytes named for another mint: refused, not accepted.
        assert!(quote_lock_exists(&ai, &Pubkey::new_unique()).is_err());

        // Untouched, and gifted lamports: both are "create it".
        for gift in [0u64, 1, 5_000_000] {
            let (mut d, mut l) = (Vec::<u8>::new(), gift);
            let ai = AccountInfo::new(&key, false, true, &mut l, &mut d, &sys, false, 0);
            assert!(!quote_lock_exists(&ai, &mint).unwrap());
        }

        // A token account (a pair market's quote vault): refused.
        let (mut d, mut l) = (vec![0u8; 165], 1u64);
        let token = Pubkey::new_unique();
        let ai = AccountInfo::new(&key, false, true, &mut l, &mut d, &token, false, 0);
        assert!(quote_lock_exists(&ai, &mint).is_err());

        // Another of this program's accounts at the address: refused.
        let mut d = Vec::new();
        CreatorHandoff { mint, recipient: Pubkey::new_unique(), bump }.try_serialize(&mut d).unwrap();
        let mut l = 1u64;
        let ai = AccountInfo::new(&key, false, true, &mut l, &mut d, &owner, false, 0);
        assert!(quote_lock_exists(&ai, &mint).is_err());
    }

    /// `migrate`'s appended slot is LAST, so no earlier ordinal moved — and
    /// `init_quote_config`, which is live with a frozen list, gained NOTHING:
    /// the handover closes it by squatting its quote vault instead.
    #[test]
    fn migrate_appends_last_and_init_quote_config_is_untouched() {
        let k = Pubkey::new_unique();
        let handoff = Pubkey::new_unique();
        let m = crate::accounts::Migrate {
            config: k, market: k, mint: k, vault: k, vault_token: k, dex_program: k, dex_config: k,
            pool: k, pool_token: k, token_program: k, quote_config: k, market_quote_vault: None,
            pool_quote: k, pool_quote_vault: None, quote_mint: None, quote_token_program: None,
            payer: k, system_program: k, treasury: k, creator_handoff: handoff,
        }
        .to_account_metas(None);
        assert_eq!(m.len(), 20);
        assert_eq!(m[19].pubkey, handoff);
        assert!(!m[19].is_writable && !m[19].is_signer);

        let q = crate::accounts::InitQuoteConfig {
            market: k, quote_mint: k, quote_config: k, quote_vault: k, big_red_quote_vault: k,
            big_red_vault: k, creator: k, quote_token_program: k, system_program: k,
        }
        .to_account_metas(None);
        assert_eq!(q.len(), 9);
    }
}
