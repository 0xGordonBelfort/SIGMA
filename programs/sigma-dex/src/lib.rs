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
    transfer_fee::{TransferFee, TransferFeeConfig},
    transfer_hook::TransferHook,
    BaseStateWithExtensions, ExtensionType, StateWithExtensions,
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
///
/// ── AND BAGWORK — THE FIRST FEE CONFIG EVER ADMITTED (BAGWORK_CONTRACT_SPEC.md §7) ──
/// A Bagwork launch mint carries a transfer-FEE config by construction: the
/// creator-set reflection tax IS the mechanism, not an attribute of it. So
/// unlike paper-hands and Gold this is not another hook to allowlist — it is
/// the one case the paragraph at the top of this docblock refused outright,
/// and it is admitted only because every clause of that refusal is answered:
///
///   "A transfer fee means the vault receives less than the amount this
///    program credits to `token_reserves`." — ANSWERED, and not by argument:
///    `add_liquidity` and `swap`'s sell leg now MEASURE the vault across the
///    inbound transfer and credit what ARRIVED, and the sell leg prices the
///    fill on the arrived amount too. That change is not optional decoration
///    around this one. Admitting a fee config without it is a guaranteed,
///    repeatable drain — the curve would pay out SOL for tokens the vault
///    never received, k would inflate on both sides, and the pool would end
///    bricked with the last LP out paid nothing. The two changes ship
///    together or neither ships.
///   "A transfer hook can be installed or repointed AFTER a pool is live." —
///    ANSWERED the same way it is for the other two: the hook authority is
///    burned, asserted here and again by sigma_bagwork::initialize.
///   And the hazard the fee config adds that no hook does — a rate that can be
///    RAISED after the pool is live, or a live fee authority that could tax the
///    pool's own transfers — cannot arise: `transfer_fee_config_authority` must
///    be None, so `set_transfer_fee` is unreachable for the life of the mint,
///    and `older`/`newer` are pinned to the same rate so there is no pending
///    epoch window either.
///
/// THE ADMISSION IS DELIBERATELY NARROWER THAN THE BAGWORK BRANCH'S. That
/// version checked the two authorities and nothing else, which admits a mint
/// with a 100% fee; and the clause that looks like proof of a Bagwork launch
/// — withdraw-withheld == PDA(["bagwork", mint]) — is derivable by anyone from
/// any mint, with nobody having to call `initialize`. Four things are added:
/// the rate is bounded by the literal `BAGWORK_MAX_TAX_BPS` (see the long note
/// on that constant — it is the real security margin); `maximum_fee` is pinned
/// at u64::MAX, so the tax stays proportional and can never degenerate into a
/// flat skim that rounds small transfers to nothing; fee and hook are required
/// TOGETHER, in both directions, as an EXACT extension set of two, so neither
/// half is admitted alone and no third extension rides in beside them; and the
/// whole admission is scoped to the POOL TOKEN mint.
///
/// WHY THAT LAST SCOPING MATTERS MORE THAN IT LOOKS. This one function guards
/// two very different mints: `seed_pool`'s pool token, which only the
/// launchpad's market PDA can bring here, and `init_pool_quote`'s QUOTE mint,
/// which the launchpad itself documents as creator-supplied with no allowlist
/// anywhere on the path. A widening that reached the quote side would let a
/// creator point a pool at a quote asset that taxes the pool's own quote
/// transfers. The quote mint keeps the absolute refusal it has today.
///
/// WHAT IS NOT WIDENED: the `_ => {}` arm. Permanent-delegate, pausable and
/// scaled-ui-amount still pass on their own, per the founder's 2026-09-21
/// decision at the top of this docblock — narrowing that would make the
/// tokenized-equity class ungraduatable, which is the product decision this
/// check has no business making. The exact-set clause above is scoped to the
/// Bagwork admission, so it closes that arm for a FEE mint without touching
/// what a plain or hooked mint may carry.
///
/// ── Review M-2 (2026-11-01): QUOTE MINT ISSUER POWERS ──
/// When `!is_pool_token_mint` (the QUOTE mint), a live mint/freeze authority,
/// a PermanentDelegate, NonTransferable, or DefaultAccountState=Frozen is
/// refused (DexError::QuoteMintHasAuthority), legacy SPL mints included —
/// each lets the issuer freeze, seize or inflate the pool's quote side. Policy
/// knobs: DEX_QUOTE_ALLOW_* / DEX_QUOTE_TRUSTED_ISSUER_MINTS. The POOL TOKEN
/// path is unchanged (the founder's tokenized-equity decision above stands).
/// Pausable: unknown to spl-token-2022 6.0.0, so such a mint already fails
/// `get_extension_types` and is refused on both paths.
fn reject_hazardous_mint_extensions(mint: &AccountInfo, is_pool_token_mint: bool) -> Result<()> {
    use anchor_spl::token_interface::spl_token_2022::extension::default_account_state::DefaultAccountState;
    use anchor_spl::token_interface::spl_token_2022::state::AccountState;
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<anchor_spl::token_interface::spl_token_2022::state::Mint>::unpack(&data)?;
    let quote_untrusted =
        !is_pool_token_mint && !DEX_QUOTE_TRUSTED_ISSUER_MINTS.iter().any(|k| k == mint.key);
    if quote_untrusted {
        require!(
            DEX_QUOTE_ALLOW_MINT_AUTHORITY || state.base.mint_authority.is_none(),
            DexError::QuoteMintHasAuthority
        );
        require!(
            DEX_QUOTE_ALLOW_FREEZE_AUTHORITY || state.base.freeze_authority.is_none(),
            DexError::QuoteMintHasAuthority
        );
    }
    // A legacy SPL mint has no extension data by construction — nothing more to read.
    if *mint.owner == anchor_spl::token::ID {
        return Ok(());
    }
    let exts = state.get_extension_types()?;
    if !is_pool_token_mint {
        for ext in &exts {
            match ext {
                // A SET delegate only: an extension with a zeroed delegate
                // grants nobody anything.
                ExtensionType::PermanentDelegate if quote_untrusted && !DEX_QUOTE_ALLOW_PERMANENT_DELEGATE => {
                    use anchor_spl::token_interface::spl_token_2022::extension::permanent_delegate::PermanentDelegate;
                    let d = state.get_extension::<PermanentDelegate>()?;
                    require!(
                        Option::<Pubkey>::from(d.delegate).is_none(),
                        DexError::QuoteMintHasAuthority
                    );
                }
                ExtensionType::NonTransferable => return Err(DexError::QuoteMintHasAuthority.into()),
                ExtensionType::DefaultAccountState => {
                    let d = state.get_extension::<DefaultAccountState>()?;
                    require!(d.state != AccountState::Frozen as u8, DexError::QuoteMintHasAuthority);
                }
                _ => {}
            }
        }
    }
    // Decided ONCE, before the loop, because it is a fact about the whole
    // extension set and not about any single extension: checking it per-arm is
    // how the branch's version ended up admitting each half on its own.
    let bagwork = is_pool_token_mint && is_bagwork_mint_shape(&state, mint.key, &exts)?;
    for ext in &exts {
        match ext {
            ExtensionType::TransferFeeConfig => {
                if !bagwork {
                    return Err(DexError::MintHasTransferFee.into());
                }
            }
            ExtensionType::TransferHook => {
                let h = state.get_extension::<TransferHook>()?;
                let program = Option::<Pubkey>::from(h.program_id);
                let sigmas_own = (program == Some(PAPERHANDS_PROGRAM_ID) || program == Some(GOLD_PROGRAM_ID))
                    && Option::<Pubkey>::from(h.authority).is_none();
                if !(sigmas_own || bagwork) {
                    return Err(DexError::MintHasTransferHook.into());
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// Whether `mint` carries EXACTLY the extension set a Bagwork launch mint
/// carries, configured exactly the way `sigma_bagwork::initialize` demands.
///
/// Every clause mirrors one in that program's own `initialize` (its lib.rs,
/// the `require!` on the mint), with ONE deliberate difference: it cannot
/// check `bps == tax_bps` for a specific launch, because the DEX does not read
/// `BagworkConfig` — it has no crate dependency on sigma-bagwork, for the same
/// reason it has none on the launchpad or sigma-gold. So where the hook pins
/// the rate to the launch's own figure, this pins it to the ceiling that
/// figure is itself bounded by. Returns false — never an error — for every
/// non-match, so the caller decides which error the shape earns.
///
/// THE AVAILABLE HARDENING, NOT TAKEN HERE. The rate could be pinned exactly
/// rather than bounded, by requiring the real `BagworkConfig` in the
/// instruction's remaining accounts and checking owner + discriminator +
/// stored mint + `tax_bps` against the fee — which is precisely what
/// `read_gold_config` does a few functions down, and it would also turn "this
/// PDA address derives" into "this launch exists". It is not taken because it
/// changes what `seed_pool` requires on the wire, and the launchpad's
/// `migrate` CPI is the only caller that could supply it: a bigger, deployed-
/// program-shaped change than the guard itself. Recorded as the next
/// narrowing, not as a gap this version leaves open — the bound below holds
/// without it.
fn is_bagwork_mint_shape(
    state: &StateWithExtensions<anchor_spl::token_interface::spl_token_2022::state::Mint>,
    mint_key: &Pubkey,
    exts: &[ExtensionType],
) -> Result<bool> {
    // EXACTLY these two, in either order. Not "contains" — an extra extension
    // beside them is a shape this program has never seen and has not reasoned
    // about, and a Bagwork mint never has one.
    //
    // ⚠️ A FORWARD CONSTRAINT WORTH KNOWING ABOUT, NOT A BUG. This makes the
    // admitted shape brittle BY DESIGN: the day a Bagwork launch mint wants a
    // MetadataPointer or TokenMetadata extension, every Bagwork pool stops
    // being seedable until this list grows to match — loudly, at the
    // graduation that is refused, not quietly in the arithmetic. That is the
    // right direction for the trade to fail, but it means "add on-chain
    // metadata to Bagwork mints" is a change to THIS function too.
    if exts.len() != 2
        || !exts.contains(&ExtensionType::TransferFeeConfig)
        || !exts.contains(&ExtensionType::TransferHook)
    {
        return Ok(false);
    }
    let h = state.get_extension::<TransferHook>()?;
    if Option::<Pubkey>::from(h.program_id) != Some(BAGWORK_PROGRAM_ID)
        || Option::<Pubkey>::from(h.authority).is_some()
    {
        return Ok(false);
    }
    let f = state.get_extension::<TransferFeeConfig>()?;
    // The rate can never be raised: with no config authority there is no
    // signer for `set_transfer_fee`, for the life of the mint.
    if Option::<Pubkey>::from(f.transfer_fee_config_authority).is_some() {
        return Ok(false);
    }
    // The withheld tax is collectable only by the launch's own config PDA —
    // never a wallet. Weak on its own (the address derives for any mint); it
    // earns its place next to the rate bound, not instead of it.
    let (config, _) =
        Pubkey::find_program_address(&[BAGWORK_CONFIG_SEED, mint_key.as_ref()], &BAGWORK_PROGRAM_ID);
    if Option::<Pubkey>::from(f.withdraw_withheld_authority) != Some(config) {
        return Ok(false);
    }
    let shape_ok = |t: &TransferFee| {
        u16::from(t.transfer_fee_basis_points) <= BAGWORK_MAX_TAX_BPS
            && u64::from(t.maximum_fee) == u64::MAX
    };
    // BOTH epochs, pinned to the same rate. `get_epoch_fee` picks between them
    // by epoch, so checking only one would leave a mint whose rate changes by
    // itself at a future slot — the raise this whole arm exists to forbid,
    // arriving without anybody signing anything.
    Ok(shape_ok(&f.older_transfer_fee)
        && shape_ok(&f.newer_transfer_fee)
        && u16::from(f.older_transfer_fee.transfer_fee_basis_points)
            == u16::from(f.newer_transfer_fee.transfer_fee_basis_points))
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

/* ── The launch team wallet on the AMM (spec §1.6 D8) — APPENDED ─────────── */

/// `(wallet, bump)` out of a launchpad `LaunchReferral` for `mint`, read by
/// offset (constants.rs), or None when `ai` is not that account.
///
/// Four independent checks, the same four `read_gold_config` makes: the OWNER
/// is the pinned launchpad program (only it can write an account it owns), the
/// DISCRIMINATOR is `LaunchReferral`'s (Market, Contribution, BigRedState,
/// QuoteConfig and Config are all launchpad-owned and all ride other
/// instructions' remaining accounts — a discriminator mismatch is "not this",
/// not an error), the stored `mint` is THIS pool's mint, and the caller gets
/// the bump back so `find_launch_team_wallet` can re-derive the address.
fn read_launch_referral(ai: &AccountInfo, mint: &Pubkey) -> Result<Option<(Pubkey, u8)>> {
    if ai.owner != &LAUNCHPAD_PROGRAM_ID || ai.data_is_empty() {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    if data.len() < LAUNCH_REFERRAL_LEN
        || data[..8] != LAUNCH_REFERRAL_DISCRIMINATOR
        || data[LAUNCH_REFERRAL_MINT_OFFSET..LAUNCH_REFERRAL_MINT_OFFSET + 32] != mint.to_bytes()
    {
        return Ok(None);
    }
    let mut wallet = [0u8; 32];
    wallet.copy_from_slice(&data[LAUNCH_REFERRAL_WALLET_OFFSET..LAUNCH_REFERRAL_WALLET_OFFSET + 32]);
    Ok(Some((
        Pubkey::new_from_array(wallet),
        data[LAUNCH_REFERRAL_BUMP_OFFSET],
    )))
}

/// The wallet this launch recorded as its team wallet, found in the swap's
/// REMAINING accounts, or None for a launch that recorded none.
///
/// ── WHY REMAINING ACCOUNTS AND NOT AN APPENDED `Option<>` SLOT ──
/// Two independent reasons, either one decisive.
///
/// 1. IT WOULD BRICK EVERY DEPLOYED SWAP CALLER ON ITS NEXT TRADE. This crate
///    deliberately dropped `allow-missing-optionals` (Cargo.toml), so a
///    trailing `Option<T>` is NOT optional on the wire: an exhausted account
///    slice is `AccountNotEnoughKeys`, not `Ok(None)`. `swap` is LIVE on
///    devnet and no deployed client sends a slot that does not exist yet.
///    This is the failure mode §10a records Gold hitting, and the launchpad's
///    own `find_launch_referral` carries the same note for the same reason.
/// 2. IT WOULD FAIL `verify:deployed-idl-parity` §B. That gate compares each
///    pre-existing instruction's WHOLE definition — `canon(b, NON_WIRE)`, which
///    includes `accounts` — against the deployed commit's IDL. Appending an
///    account to `swap` changes `swap`, and §B reports exactly that:
///    `accounts: baseline [...] → current [..., launch_referral]`. "Append an
///    optional account to `swap`" and "§B stays fully green" cannot both hold.
///    Remaining accounts are not in the IDL at all, so `swap` stays
///    BYTE-IDENTICAL on the wire rather than merely compatible.
///
/// A forged account is refused by owner, by discriminator, by its stored
/// `mint` (all three in `read_launch_referral`) and by re-deriving
/// ["referral", mint] under the pinned launchpad id from its own stored bump —
/// so a launchpad-owned buffer parked at a non-canonical address cannot name a
/// team wallet.
fn find_launch_team_wallet(mint: &Pubkey, remaining: &[AccountInfo]) -> Result<Option<Pubkey>> {
    for ai in remaining {
        if let Some((wallet, bump)) = read_launch_referral(ai, mint)? {
            let expected = Pubkey::create_program_address(
                &[LAUNCHPAD_REFERRAL_SEED, mint.as_ref(), &[bump]],
                &LAUNCHPAD_PROGRAM_ID,
            )
            .map_err(|_| DexError::BadReferrerAccount)?;
            require_keys_eq!(*ai.key, expected, DexError::BadReferrerAccount);
            return Ok(Some(wallet));
        }
    }
    Ok(None)
}

/// The referrer a swap actually HONOURS, and the account it is paid through.
struct ReferralRoute<'info> {
    kind: Referrer,
    /// The lamport destination on a SOL pool, `Some` when `kind` is `Payable`
    /// there: the honoured wallet's ["fee_vault", wallet] PDA on a market Sigma
    /// launched (review 2026-11-01), the per-trade referrer's own account on a
    /// Tier 2 pool. `None` on a quote pool — the leg is an SPL transfer into
    /// `referrer_quote`, checked against `wallet`.
    dest: Option<AccountInfo<'info>>,
    /// The honoured WALLET's key, `Some` exactly when `kind` is `Payable`.
    /// `referrer_quote` must be owned by it on a quote pool.
    wallet: Option<Pubkey>,
    /// `dest` is a fee vault (rent top-up, no rent fold) rather than a wallet.
    via_vault: bool,
}

impl<'info> ReferralRoute<'info> {
    fn nobody(kind: Referrer) -> Self {
        ReferralRoute { kind, dest: None, wallet: None, via_vault: false }
    }
}

/// `init_pool`'s idempotent-vault check: the account is a token account of
/// `mint`, owned (authority) by `pool`, held by `token_program`, with no
/// delegate and no close authority. Pure, so it is unit-tested directly.
fn pool_token_is_clean(
    acct: &TokenAccount,
    pool: &Pubkey,
    mint: &Pubkey,
    account_program_owner: &Pubkey,
    token_program: &Pubkey,
) -> bool {
    acct.mint == *mint
        && acct.owner == *pool
        && account_program_owner == token_program
        && acct.delegate.is_none()
        && acct.delegated_amount == 0
        && acct.close_authority.is_none()
}

/* ── Recipient fee vaults (review 2026-11-01, DEX H-2) ─────────────────────
 * See FEE_VAULT_SEED for why these live under the DEX's own id. */

/// ["fee_vault", recipient] under this program.
fn dex_fee_vault_address(recipient: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[FEE_VAULT_SEED, recipient.as_ref()], &crate::ID).0
}

/// The recipient's vault, wherever the caller put it — the optional `slot`
/// (the `referrer` slot, for clients that fill it) or the remaining accounts —
/// accepted only at its derived address, writable, System-owned and data-less.
/// The owner/data checks cannot be failed by an outsider: an unfunded PDA
/// reads System-owned with no data, and only THIS program could sign an
/// `assign`/`allocate` for it, which it never does. So unlike a wallet, the
/// recipient cannot make it unpayable.
fn find_dex_fee_vault<'info>(
    recipient: &Pubkey,
    slot: Option<&UncheckedAccount<'info>>,
    remaining: &[AccountInfo<'info>],
) -> Option<AccountInfo<'info>> {
    let key = dex_fee_vault_address(recipient);
    slot.map(|r| r.to_account_info())
        .filter(|ai| *ai.key == key)
        .or_else(|| remaining.iter().find(|ai| *ai.key == key).cloned())
        .filter(|ai| ai.is_writable && *ai.owner == system_program::ID && ai.data_is_empty())
}

/// Lamports a credit of `amount` into a fee vault holding `vault_lamports`
/// must be topped up by so it ends rent-exempt. Non-zero only on the first
/// credit of a fresh vault; `claim_fee_vault` always leaves the floor.
fn vault_rent_top_up(vault_lamports: u64, amount: u64, rent_min: u64) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    let after = vault_lamports.checked_add(amount).ok_or(DexError::MathOverflow)?;
    Ok(rent_min.saturating_sub(after))
}

/// One fee leg paid by the TRADER on a buy. SOL pool → `sol_dest` (a vault
/// gets `amount + top_up`, the buyer paying the top-up exactly as pump's
/// `ensure_rent_exempt` makes them); quote pool → `dest_quote`. Returns the
/// top-up.
#[allow(clippy::too_many_arguments)]
fn credit_leg_from_user<'info>(
    q: Option<&QuoteLeg<'_, 'info>>,
    sys: &AccountInfo<'info>,
    user: &AccountInfo<'info>,
    sol_dest: Option<&AccountInfo<'info>>,
    via_vault: bool,
    dest_quote: Option<&InterfaceAccount<'info, TokenAccount>>,
    amount: u64,
    rent_min: u64,
) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    if q.is_some() {
        // `dest_sol` is unused on the quote branch of pay_from_user.
        pay_from_user(q, sys, user, user, dest_quote, amount)?;
        return Ok(0);
    }
    let d = sol_dest.ok_or(DexError::FeeVaultMissing)?;
    let top = if via_vault { vault_rent_top_up(d.lamports(), amount, rent_min)? } else { 0 };
    sol_transfer(sys, user, d, amount.checked_add(top).ok_or(DexError::MathOverflow)?)?;
    Ok(top)
}

/// One fee leg paid by the POOL on a sell. A vault's top-up is debited from
/// the pool on top of `amount`; the CALLER takes it out of the seller's
/// proceeds, so the pool's total outflow (out_gross − lp) is unchanged.
#[allow(clippy::too_many_arguments)]
fn credit_leg_from_pool<'info>(
    q: Option<&QuoteLeg<'_, 'info>>,
    pool: &Account<'info, Pool>,
    pool_seeds: &[&[u8]],
    sol_dest: Option<&AccountInfo<'info>>,
    via_vault: bool,
    dest_quote: Option<&InterfaceAccount<'info, TokenAccount>>,
    amount: u64,
    rent_min: u64,
) -> Result<u64> {
    if amount == 0 {
        return Ok(0);
    }
    if q.is_some() {
        let pi = pool.to_account_info();
        pay_from_pool(q, pool, pool_seeds, &pi, dest_quote, amount)?;
        return Ok(0);
    }
    let d = sol_dest.ok_or(DexError::FeeVaultMissing)?;
    let top = if via_vault { vault_rent_top_up(d.lamports(), amount, rent_min)? } else { 0 };
    debit_pool(pool, d, amount.checked_add(top).ok_or(DexError::MathOverflow)?)?;
    Ok(top)
}

/* ── Fee sharing (2026-11-15): a handed-over pool ─────────────────────────
 * The creator handed the WHOLE creator leg to the fee program's config for
 * this mint; `pool.creator` IS that config. */

/// ["sharing-config", mint] under the fee-sharing program — the only value
/// `set_pool_creator` will write, and the only `pool.creator` `swap` treats
/// as handed over.
fn sharing_config_address(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[SHARING_CONFIG_SEED, mint.as_ref()], &FEE_SHARING_PROGRAM_ID).0
}

/// Is `creator` — already checked to BE `pool.creator` — the fee program's
/// config for `mint`?
///
/// THE ADDRESS DECIDES, NOT THE OWNER. A wallet can `assign` itself to any
/// program id, so "owned by the fee program" proves nothing on its own; the
/// derivation under the pinned id does, and it needs no knowledge of the
/// config's layout (this crate cannot depend on the fee program's, and a
/// byte-offset read would be one more thing to drift).
///
/// The owner is only the cheap way OUT, and it is sound in that direction: a
/// config is created by the fee program in the same transaction that hands the
/// market over and that program has no instruction that closes or re-assigns
/// it, so `pool.creator == config` implies the account is fee-program-owned
/// for as long as the pool exists. A pool that was never handed over — every
/// pool today, its creator a System-owned wallet — therefore pays one 32-byte
/// compare and no syscall. Only a handed-over pool pays the derivation: one
/// `find_program_address`, 1,500 CU per bump tried (most keys land on the
/// first or second), against a swap that already spends well over 100k on a
/// hooked mint.
fn is_handed_over(creator: &AccountInfo, mint: &Pubkey) -> bool {
    *creator.owner == FEE_SHARING_PROGRAM_ID && *creator.key == sharing_config_address(mint)
}

/// The split a handed-over pool trades under: nobody's ratio, the whole leg
/// in the DEV position — so `apply_split` puts the gross creator leg (50 bps
/// standard, 5 large) in `fees.creator`, `resolve_split_team` names nobody,
/// the holders cut is 0 (no Gold route is DEMANDED), and the existing dev
/// path pays ["fee_vault", pool.creator] — the config's vault. Inside the
/// launch's Golden Hour that whole dev-position leg is waived instead
/// (`waived_in_hour`, second-round decision 2). Never read from an account,
/// so there is no record a caller could omit or substitute.
fn handed_over_split() -> Split {
    Split {
        team_wallet: Pubkey::default(),
        team_bps: 0,
        dev_bps: SPLIT_LEG_BPS,
        holders_bps: 0,
        bump: 0,
    }
}

/// WHOSE 10 bps this is — spec §1.6 D8, the whole rule in one place.
///
/// ── A SPLIT POOL NEVER REACHES THIS FUNCTION ──
/// A launch that recorded a `LaunchSplit` (pivot §6.4) has no 10-bps slice:
/// its whole creator leg is divided by the recorded ratio, the team cut's
/// destination comes from `resolve_split_team` (a refusal where this folds),
/// and the `LaunchReferral` PDA is not consulted. Everything below is the
/// LEGACY rule, for pools whose launch recorded no split.
///
/// ── THE RULE ──
/// A SIGMA-LAUNCHED market is one that HAS a creator (`pool.creator !=
/// Pubkey::default()`; only `seed_pool`, reachable only from the launchpad's
/// `migrate` CPI, ever records one). On such a market the ONLY referrer this
/// program honours is the wallet `LaunchReferral` recorded at creation:
///   · creator + a seeds-checked `LaunchReferral`  → that wallet is paid. The
///     caller's `referrer` slot IS read on this arm — but only as one of the
///     two places the RECORDED wallet's own `AccountInfo` is allowed to ride.
///     It survives exactly one test, `*ai.key == team` (the `.filter` below),
///     and when it fails that test the remaining accounts are searched for the
///     same key instead. So the slot can SUPPLY the account but never CHOOSE
///     it: a nominee that is not the recorded wallet is discarded, and if the
///     recorded wallet's account rides nowhere at all the slice folds to the
///     CREATOR — never to the nominee, never to House;
///   · creator + no `LaunchReferral`               → nobody; `compute_fees`
///     returns the slice to the creator's leg. This arm returns before
///     `nominee` is ever touched, so here the caller's slot genuinely is not
///     read at all;
///   · NO creator (Tier 2 permissionless pool)     → the per-trade referrer,
///     byte-for-byte the behaviour that shipped, untouched. This is the ONLY
///     arm on which the caller's slot decides WHO is paid, and the only one
///     that reads `user` — for the self-referral guard below.
///
/// ── `user` IS DELIBERATELY UNUSED ON THE SIGMA ARM ──
/// The self-referral guard asks "is the trader paying themselves?", which was
/// the right question when the trader CHOSE the referrer. The team wallet is
/// chosen by the creator, once, at launch, and `set_launch_referral` already
/// refuses the creator's own wallet. If the trader happens to BE the team
/// wallet they are paid the slice — correctly: it is the partner's slice no
/// matter who is on the other side of the trade, it comes out of the creator's
/// leg by the creator's own one-shot choice, and the trader still pays the
/// full 1.30%. Routing it to the creator instead would silently cancel a
/// partnership whenever the partner traded their own token.
///
/// ── HOW A CALLER "PROVES ABSENCE", AND WHY OMISSION IS NOT AN ATTACK ──
/// There is no proof of absence and there cannot be: the account's EXISTENCE
/// is the entire flag (the launchpad stores no `referral_wallet: Option<..>`
/// anywhere), and a program cannot enumerate accounts it was not handed. So
/// omitting it IS how the no-team-wallet case is expressed, and a malicious
/// caller can force the no-referrer branch on a referred market by simply not
/// passing the PDA. That is reasoned, not overlooked, and it is safe in the
/// only direction that matters:
///   · the TRADER pays exactly the same. Their debit is `bps_of(leg,
///     split.total)` — read off `split.total` before any fold runs — and every
///     fold only moves lamports BETWEEN creator / referral / house, with `lp`
///     absorbing the remainder as `total − (creator + referral + house)`.
///     No referrer state can change `fees.total`, so none can change what the
///     trade costs.
///   · Sigma and the LPs are untouched: `house` is `bps_of(.., split.house)`
///     and `lp` the remainder, in every state a pool WITH a creator can reach.
///   · the 10 bps goes to the CREATOR — the party it was carved from, and the
///     party that chose to delegate it. Omitting the account pays the creator
///     MORE (50 instead of 40) and the partner less. It is a creator-versus-
///     partner question, settled off chain by the creator's own client, with
///     `LaunchReferralSet` making a market whose trades never pay its partner
///     visible to the indexer.
/// It therefore CANNOT pay the caller more, which is the test that would make
/// it an attack. The one place a referrer state reaches the trader's own debit
/// is a Gold pool inside the creator's hour, and that is already closed:
/// `gold_hour_waiver` waives `bps_of(sol_leg, split.creator)` — the 40 bps
/// constant, capped at `fees.creator` — not `fees.creator` itself, so the
/// waiver is 40 bps whether the slice folded into that leg or not. Omitting
/// the PDA there moves the 10 bps to the holders' vault instead of the
/// partner, and the buyer is debited `amount_in − 40 bps` either way.
///
/// Half-present needs no refusal here, unlike the launchpad's curve path: the
/// honoured wallet's key comes out of the PDA, so a caller who passes the
/// config and then withholds the destination cannot keep the slice — it folds
/// to the creator, exactly as omitting both does.
fn resolve_referral<'info>(
    has_creator: bool,
    is_quote: bool,
    mint: &Pubkey,
    user: &Pubkey,
    nominee: Option<&UncheckedAccount<'info>>,
    remaining: &[AccountInfo<'info>],
) -> Result<ReferralRoute<'info>> {
    let nobody = ReferralRoute::nobody;

    // ── NOT A SIGMA LAUNCH: the per-trade referrer, exactly as it shipped ──
    // A Tier 2 permissionless pool is created with `creator == default`, and
    // `compute_fees` sweeps creator AND referral to House there because there
    // is no creator's leg for the slice to be carved out of. The branch is
    // preserved verbatim so that pool class keeps the behaviour it was given.
    if !has_creator {
        return Ok(match nominee {
            None => nobody(Referrer::None),
            Some(r) if r.key() == *user => nobody(Referrer::SelfReferral),
            Some(r) if *r.to_account_info().owner != system_program::ID => nobody(Referrer::None),
            Some(r) => ReferralRoute {
                kind: Referrer::Payable,
                dest: Some(r.to_account_info()),
                wallet: Some(r.key()),
                via_vault: false,
            },
        });
    }

    // ── A SIGMA LAUNCH: the recorded team wallet, or nobody ──
    let Some(team) = find_launch_team_wallet(mint, remaining)? else {
        return Ok(nobody(Referrer::None));
    };
    // ── QUOTE POOL: the leg is an SPL transfer into `referrer_quote`, which the
    // swap checks is owned by `team`. The wallet's own account is not needed,
    // and its owner is irrelevant (review 2026-11-01). The swap folds this to
    // the creator if `referrer_quote` was not passed — omission still folds.
    if is_quote {
        return Ok(ReferralRoute { kind: Referrer::Payable, dest: None, wallet: Some(team), via_vault: false });
    }
    // ── SOL POOL: the recorded wallet's ["fee_vault", team] PDA under this
    // program (review 2026-11-01). It used to be the WALLET, which had to be
    // System-owned and writable — so the team keyholder could `Assign` it away
    // (or leave it below rent, which folded the cut to House). The vault can be
    // neither. WHERE it rides (the `referrer` slot or the remaining accounts)
    // cannot change who is paid: its address is derived from `team`.
    // Absent or unwritable → the slice folds to the CREATOR, exactly as the
    // missing wallet did: omission pays the creator more and the caller nothing.
    Ok(match find_dex_fee_vault(&team, nominee, remaining) {
        Some(v) => ReferralRoute { kind: Referrer::Payable, dest: Some(v), wallet: Some(team), via_vault: true },
        None => nobody(Referrer::None),
    })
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

/* ── The per-launch fee split (docs/fee-split-pivot-2026-10-11.md §6.4) —
 *    APPENDED ──────────────────────────────────────────────────────────────── */

/// The launchpad's `LaunchSplit` for a mint, as the DEX reads it: how the
/// creator leg is divided, locked at creation, no setter. `team_bps + dev_bps
/// + holders_bps == SPLIT_LEG_BPS` — the launchpad refuses anything else at
/// creation and `find_launch_split` re-checks it before the ratio is applied.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Split {
    team_wallet: Pubkey,
    team_bps: u16,
    dev_bps: u16,
    holders_bps: u16,
    bump: u8,
}

/// `Split` out of a launchpad `LaunchSplit` for `mint`, read by offset
/// (constants.rs), or None when `ai` is not that account — the same four
/// checks `read_launch_referral` makes, for the same reason: this crate
/// cannot depend on the launchpad's (the launchpad depends on it). A
/// discriminator mismatch is "not this", not an error: Market, Contribution,
/// BigRedState, QuoteConfig, LaunchReferral and Config are all launchpad-owned
/// and ride other instructions' remaining accounts.
fn read_launch_split(ai: &AccountInfo, mint: &Pubkey) -> Result<Option<Split>> {
    if ai.owner != &LAUNCHPAD_PROGRAM_ID || ai.data_is_empty() {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    if data.len() < LAUNCH_SPLIT_LEN
        || data[..8] != LAUNCH_SPLIT_DISCRIMINATOR
        || data[LAUNCH_SPLIT_MINT_OFFSET..LAUNCH_SPLIT_MINT_OFFSET + 32] != mint.to_bytes()
    {
        return Ok(None);
    }
    let mut wallet = [0u8; 32];
    wallet.copy_from_slice(
        &data[LAUNCH_SPLIT_TEAM_WALLET_OFFSET..LAUNCH_SPLIT_TEAM_WALLET_OFFSET + 32],
    );
    let u16_at = |at: usize| u16::from_le_bytes([data[at], data[at + 1]]);
    Ok(Some(Split {
        team_wallet: Pubkey::new_from_array(wallet),
        team_bps: u16_at(LAUNCH_SPLIT_TEAM_BPS_OFFSET),
        dev_bps: u16_at(LAUNCH_SPLIT_DEV_BPS_OFFSET),
        holders_bps: u16_at(LAUNCH_SPLIT_HOLDERS_BPS_OFFSET),
        bump: data[LAUNCH_SPLIT_BUMP_OFFSET],
    }))
}

/// The split this launch recorded, found in the swap's REMAINING accounts, or
/// None for a launch that recorded none — a LEGACY pool, which trades exactly
/// as it did before the split existed. Remaining accounts and not an appended
/// slot for the two reasons `find_launch_team_wallet` gives: a deployed `swap`
/// has no optional trailing slots (`allow-missing-optionals` is gone), and §B
/// of verify-deployed-idl-parity would see the append.
///
/// A forged record is refused by owner, by discriminator and by its stored
/// `mint` (all in `read_launch_split`), and by re-deriving ["split", mint]
/// under the pinned launchpad id from its own stored bump — a hard error, not
/// a fold: a launchpad-owned buffer at a non-canonical address is a forgery,
/// not a market state. The sum is re-checked too, so the ratio arithmetic can
/// never be handed three numbers that do not make a leg.
///
/// Omission is NOT an attack here either, and for a sharper reason than the
/// team wallet's: a caller who leaves the record out gets the LEGACY path,
/// where the creator is paid the whole leg (or the holders' vault is, on a
/// Gold-hooked mint). The trader pays the same total, Sigma and the LPs are
/// untouched, and the only parties who lose are the team wallet and the
/// holders — whose cuts the CREATOR receives instead, never the caller. The
/// honest client always passes it, and a launch whose trades never pay its
/// team is visible to the indexer as swaps with no `SplitPaid` beside them.
fn find_launch_split(mint: &Pubkey, remaining: &[AccountInfo]) -> Result<Option<Split>> {
    for ai in remaining {
        if let Some(s) = read_launch_split(ai, mint)? {
            let expected = Pubkey::create_program_address(
                &[LAUNCHPAD_SPLIT_SEED, mint.as_ref(), &[s.bump]],
                &LAUNCHPAD_PROGRAM_ID,
            )
            .map_err(|_| DexError::SplitConfigMismatch)?;
            require_keys_eq!(*ai.key, expected, DexError::SplitConfigMismatch);
            require!(
                s.team_bps as u32 + s.dev_bps as u32 + s.holders_bps as u32
                    == SPLIT_LEG_BPS as u32,
                DexError::SplitConfigMismatch
            );
            return Ok(Some(s));
        }
    }
    Ok(None)
}

/// The team leg's destination on a SPLIT pool — `resolve_referral`'s Sigma
/// arm with the fold replaced by a refusal (pivot decision O2).
///
/// On a legacy market the 10-bps slice folds to the creator when the team
/// wallet's account is not on the wire, because omission there pays the
/// creator MORE and the caller nothing. On a split market the team's cut is
/// not the creator's to receive — the creator chose the ratio once and the
/// partner agreed to it knowing the number — so a trade that cannot pay it
/// does not happen: `TeamWalletMissing`. The account may ride in the named
/// `referrer` slot (so a client that already fills it needs no change) or in
/// the remaining accounts; WHERE it rides cannot change WHO is paid, since the
/// key is pinned to the recorded wallet either way, and a nominee that is
/// anyone else is ignored. The System-owned + writable requirement is the
/// aliasing guard the referral path has always carried, for the same two
/// reasons (a program-owned "wallet" would desync `sol_reserves`; an
/// unwritable one would fail inside the system program) — only the outcome
/// changes, from a fold to a refusal. `team_bps == 0` needs nothing on the
/// wire and pays nobody. The `LaunchReferral` PDA is never consulted here.
fn resolve_split_team<'info>(
    s: &Split,
    is_quote: bool,
    nominee: Option<&UncheckedAccount<'info>>,
    remaining: &[AccountInfo<'info>],
) -> Result<ReferralRoute<'info>> {
    if s.team_bps == 0 {
        return Ok(ReferralRoute::nobody(Referrer::None));
    }
    // ── Review 2026-11-01 (DEX H-2): THE TEAM WALLET'S OWNER NO LONGER
    // MATTERS. This required the recorded WALLET to be System-owned and
    // writable on every swap of a split pool — and a split record cannot be
    // omitted on a Gold-hooked mint (SplitMissing), i.e. every new launch — so
    // whoever held the team key could `SystemProgram::Assign` the wallet to any
    // program and every buy and sell on the pool reverted, permanently.
    //
    // SOL pool: the cut goes to ["fee_vault", team_wallet] under this program,
    // which no outsider can re-assign; `claim_fee_vault` drains it. Still a
    // refusal (not a fold) when the vault is not on the wire — the team's cut
    // is not the creator's to receive — but only the transaction's own builder
    // can omit it, so that blocks nobody else.
    // Quote pool: an SPL transfer into `referrer_quote`, owner-checked against
    // the wallet KEY; the wallet's account is not needed at all.
    if is_quote {
        return Ok(ReferralRoute { kind: Referrer::Payable, dest: None, wallet: Some(s.team_wallet), via_vault: false });
    }
    let v = find_dex_fee_vault(&s.team_wallet, nominee, remaining).ok_or(DexError::FeeVaultMissing)?;
    Ok(ReferralRoute { kind: Referrer::Payable, dest: Some(v), wallet: Some(s.team_wallet), via_vault: true })
}

/// The three cuts of a split pool's gross creator leg, in the leg's unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SplitCuts {
    team: u64,
    dev: u64,
    holders: u64,
}

/// `team = gross × team_bps / 50`, `holders = gross × holders_bps / 50`, `dev
/// = gross − team − holders` — the dust from both floors goes to the dev, so
/// the three always sum to `gross` exactly, and a tiny leg (the LARGE tier's
/// 5 bps on a small trade) can floor team and holders to 0 while the dev
/// still receives the lamports that were charged.
fn split_cuts(gross: u64, s: &Split) -> Result<SplitCuts> {
    let cut = |bps: u16| -> Result<u64> {
        u64::try_from((gross as u128) * (bps as u128) / (SPLIT_LEG_BPS as u128))
            .map_err(|_| DexError::MathOverflow.into())
    };
    let team = cut(s.team_bps)?;
    let holders = cut(s.holders_bps)?;
    let dev = gross
        .checked_sub(team)
        .and_then(|v| v.checked_sub(holders))
        .ok_or(DexError::MathOverflow)?;
    Ok(SplitCuts { team, dev, holders })
}

/// Re-carve `fees` for a SPLIT pool — after `compute_fees`, before
/// `fold_sub_rent_fees`. The GROSS creator leg for this tier is
/// `bps_of(leg, tier.creator + tier.referral)` — standard 40 + 10 = 50, large
/// 5 + 0 = 5; ONE floor of the combined bps, as the pivot contract words it,
/// where the legacy path floors the two legs separately and can land one
/// lamport lower — divided by the launch's locked ratio. `fees.creator`
/// becomes the DEV cut and `fees.referral` the TEAM cut, so the rent fold and
/// the payment legs treat them exactly as they treat the creator and referral
/// legs today; the HOLDERS cut is returned beside them and routed by the
/// caller. House is untouched, and `lp` re-absorbs the remainder so `creator
/// + referral + holders + house + lp == total` — the trader's debit, `total`,
/// is `trade_fee_total(leg, tier.total, graduated)` before and after, so a split
/// can never change what a trade costs.
fn apply_split(fees: &mut FeeAmounts, sol_leg: u64, tier: &FeeSplit, s: &Split) -> Result<SplitCuts> {
    let gross = bps_of(sol_leg, tier.creator + tier.referral)?;
    let cuts = split_cuts(gross, s)?;
    fees.creator = cuts.dev;
    fees.referral = cuts.team;
    let non_lp = gross.checked_add(fees.house).ok_or(DexError::MathOverflow)?;
    fees.lp = fees.total.checked_sub(non_lp).ok_or(DexError::MathOverflow)?;
    Ok(cuts)
}

/// What the Golden Hour hands back to the trader on this swap. `hour_utc` is
/// the Gold route's hour, None when the pool has no Gold route (then nothing
/// is ever waived). On a SPLIT pool it is the HOLDERS cut and nothing else —
/// team and dev are paid in the hour (pivot decision O4: Gold waives what Gold
/// receives), and a launch with `holders_bps == 0` carries `hour_utc = 255`,
/// which `is_gold_hour` never matches. On a LEGACY Gold pool it is
/// `gold_hour_waiver` of the post-fold fees, exactly as before. Decided before
/// any lamport moves, so the event can report what the trader was charged.
///
/// On a HANDED-OVER pool (fee sharing; founder, 2026-11-15, second round) it
/// is the WHOLE gross creator leg — every cut `apply_split` carved, which on
/// the synthetic split is the one dev-position cut: inside the launch's hour
/// the creator's cut is zero, so the sharing config receives nothing, and it
/// resumes the second the hour ends. The hour is still the Gold route's, so a
/// handed-over pool whose mint has no hour (no route, or 255) waives nothing.
/// Sigma's leg and the LP leg are not in `SplitCuts` and cannot be reached.
fn waived_in_hour(
    cuts: Option<&SplitCuts>,
    hour_utc: Option<u8>,
    now: i64,
    fees: &FeeAmounts,
    sol_leg: u64,
    tier: &FeeSplit,
    handed_over: bool,
) -> Result<u64> {
    let Some(hour) = hour_utc else { return Ok(0) };
    if !is_gold_hour(now, hour) {
        return Ok(0);
    }
    match cuts {
        Some(c) if handed_over => c
            .team
            .checked_add(c.dev)
            .and_then(|v| v.checked_add(c.holders))
            .ok_or_else(|| DexError::MathOverflow.into()),
        Some(c) => Ok(c.holders),
        None if fees.creator > 0 => gold_hour_waiver(fees, sol_leg, tier),
        None => Ok(0),
    }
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
        // Idempotent vault creation (see InitPool::pool_token): a vault that
        // already existed must still be a clean vault for THIS pool.
        require!(
            pool_token_is_clean(
                &ctx.accounts.pool_token,
                &ctx.accounts.pool.key(),
                &ctx.accounts.token_mint.key(),
                &ctx.accounts.pool_token.to_account_info().owner,
                &ctx.accounts.token_program.key(),
            ),
            DexError::PoolTokenAccountTampered
        );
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
        p.large_cap = false; // inert leftover: the tier is computed per swap (state.rs)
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
        // ── TOKEN IN: MEASURED, NOT ASSUMED ──────────────────────────────
        // Provider → pool token vault. A Bagwork mint withholds its tax on the
        // way in, so the vault receives the NET of `token_in` — and this
        // program's own guard docblock names crediting the requested amount as
        // the "silent drain that no amount of disclosure fixes". So read the
        // vault across the transfer and credit what ARRIVED.
        //
        // For every mint live today `received == token_in` to the unit (a plain
        // or hook-only mint withholds nothing), so this is value-identical on
        // the whole deployed surface — one extra account read, one `reload`,
        // and the same numbers. It is the fee mints that do not exist yet which
        // need it, and the guard will not admit one until it does.
        let vault_before = ctx.accounts.pool_token.amount;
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
        ctx.accounts.pool_token.reload()?;
        let received = ctx
            .accounts
            .pool_token
            .amount
            .checked_sub(vault_before)
            .ok_or(DexError::MathOverflow)?;
        require!(received > 0, DexError::ZeroAmount);
        // The LP share is what the deposit actually bought. Recomputed only
        // when the two differ, so the plain-mint path runs the identical
        // arithmetic it always has and cannot pick up a rounding difference
        // from being routed through the same expression twice. `min_lp_out` is
        // re-asserted on the new figure: a taxed deposit buys less LP than the
        // quote implied, and the provider's slippage bound is the right place
        // for them to say how much less is acceptable.
        let lp_out = if received == token_in {
            lp_out
        } else {
            let lp = math::lp_to_mint(sol_in, received, sol_res, token_res, lp_supply, MIN_LIQUIDITY_LOCK)?;
            require!(lp > 0 && lp >= min_lp_out, DexError::SlippageExceeded);
            lp
        };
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
        // `received`, never `token_in` — the reserve must equal what the vault
        // can actually pay out. This is the line the guard docblock's "silent
        // drain" paragraph is about.
        p.token_reserves = p.token_reserves.checked_add(received).ok_or(DexError::MathOverflow)?;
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
            // `received`, to stay consistent with the two fields beside it:
            // `lp_amount` and `lp_supply` are derived from what arrived, so
            // reporting the requested amount here would make the event
            // internally inconsistent and an indexer reconstructing reserves
            // from the event stream would drift by exactly the tax. Identical
            // to `token_in` on every mint that exists today. `seed_pool`'s
            // LiquidityChanged already reports the measured vault balance, so
            // this is the same convention, not a new one.
            token_amount: received,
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
    /// pool's tier — computed HERE, per swap, from the PRE-TRADE reserves and
    /// the mint's live supply (`swap_tier_is_large` → `fee_split`); the stored
    /// `Pool.large_cap` is never read. creator/referral/house are
    /// transferred OUT in SOL; lp stays in the pool. Folds: an un-seeded pool
    /// (`creator == default`) routes the creator share to the House; an absent
    /// or unpayable team wallet routes the referral share back to the
    /// CREATOR, whose leg it was carved from — so an unreferred trade pays the
    /// creator their FULL leg and House exactly its own constant. `lp` absorbs
    /// the rounding remainder so reserve deltas exactly equal the lamports
    /// moved.
    ///
    /// WHO THE REFERRAL LEG IS PAID TO (spec §1.6 D8): on a market Sigma
    /// launched — one that HAS a creator — it is the team wallet the launchpad
    /// recorded at creation and nothing else; the `referrer` account slot is
    /// not read there. A Tier 2 permissionless pool keeps its per-trade
    /// referrer. The rule and its security argument live in
    /// `resolve_referral`.
    ///
    /// THE PER-LAUNCH SPLIT (docs/fee-split-pivot-2026-10-11.md §6.4): a
    /// launch created through `create_launch_split` recorded, once, how its
    /// creator leg divides — TEAM / DEV / HOLDERS, whole bps of 50. When that
    /// record (["split", mint], launchpad-owned) rides in the remaining
    /// accounts of a creator-bearing pool, the GROSS creator leg for this tier
    /// (`creator + referral` bps — 50 standard, 5 large) is carved by that
    /// ratio: team → the recorded team wallet, paid directly or the trade is
    /// refused (`TeamWalletMissing`; the `resolve_referral` fold never applies
    /// and the caller's nominee is ignored); holders → the Gold vault, or
    /// WAIVED inside the hour (buy: not charged; sell: added to the payout —
    /// team and dev are paid in the hour); dev → `creator`, with the rent fold
    /// applied to it as to the creator leg today and to the team cut as to the
    /// referral leg. House and LP are the full fee's, untouched. `SwapEvent`
    /// reports dev as `creator_fee` and team as `referral_fee`; `SplitPaid`
    /// follows it with all three. No record → the legacy path, byte for byte.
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

        let (sol_res, token_res, graduated, creator_key) = {
            let p = &ctx.accounts.pool;
            (p.sol_reserves, p.token_reserves, p.graduated, p.creator)
        };
        require!(sol_res > 0 && token_res > 0, DexError::EmptyPool);

        // `pool_quote` is required and seeds-bound, so this cannot be forced
        // onto the lamport path by omitting an account. Read here (it was
        // lower) because the tier below depends on it.
        let is_quote = !ctx.accounts.pool_quote.data_is_empty();

        // TIER 1 vs TIER 2 is decided by `graduated` — true only when the
        // launchpad `migrate` CPI seeded this pool. An externally created pool
        // pays Tier 2 and never reaches the large-cap arm.
        //
        // STANDARD vs LARGE inside Tier 1 is decided HERE, on every swap, from
        // the PRE-TRADE stored reserves read just above and the mint's live
        // supply — before a lamport or a token moves, so the trade that
        // crosses the line is charged the tier it started in, and the next
        // one is charged the other. No oracle, no keeper, no signature; the
        // stored `Pool.large_cap` is not read. A pool Sigma did not launch
        // and a quote (pair) pool never reach the maths.
        let large_cap = swap_tier_is_large(
            graduated,
            is_quote,
            ctx.accounts.token_mint.supply,
            sol_res,
            token_res,
        );
        let split = fee_split(large_cap, graduated);
        // Creator share only for launchpad-seeded pools; the account, when
        // required, must be exactly the recorded creator.
        let has_creator = creator_key != Pubkey::default();
        // ── HANDED OVER? (fee sharing, 2026-11-15) ───────────────────────
        // Decided from `pool.creator` itself — a fact of the Pool account and
        // a pinned id, read through the named `creator` slot that the check
        // just above it makes mandatory on every creator-bearing pool. So
        // there is no account a trader could leave out to get the old routing
        // back, which is the property a marker in the remaining accounts
        // could not have. `false` for every pool that was not handed over,
        // and then nothing below differs by a byte.
        let mut handed_over = false;
        if has_creator {
            let c = ctx
                .accounts
                .creator
                .as_ref()
                .ok_or(DexError::BadCreatorAccount)?;
            require!(c.key() == creator_key, DexError::BadCreatorAccount);
            handed_over = is_handed_over(c.as_ref(), &ctx.accounts.token_mint.key());
        }
        // ⚠️ THE TEAM WALLET IS NO LONGER THE CALLER'S TO CHOOSE (spec §1.6 D8).
        // This block used to read `ctx.accounts.referrer` directly: whoever SENT
        // the swap named the referrer, so a team wallet a creator recorded at
        // launch did NOT survive graduation — the moment a market migrated to
        // this AMM, any trader's word won and 10 bps of the CREATOR's leg could
        // be pointed at an arbitrary wallet, with no badge check in the path.
        // The accepted boundary that documented it ("a trader can still pass a
        // second wallet THEY control to capture the 0.10% slice") is now closed
        // for every market Sigma launched.
        //
        // `resolve_referral` holds the rule and the reasoning — including why
        // omitting the PDA is safe (it pays the CREATOR more and the trader the
        // same, so it cannot pay the caller more) and why a Tier 2 pool keeps
        // its per-trade referrer untouched. The ONLY thing decided here is
        // which pool class this is, and that is `pool.creator`, written solely
        // by `seed_pool` under the launchpad's `migrate` CPI.
        //
        // ── Does this launch carry a FEE SPLIT? (pivot §6.4) ─────────────
        // Decided BEFORE any leg moves, from the launchpad's ["split", mint]
        // in the remaining accounts. Only a launch Sigma seeded can have one
        // (`has_creator`); a Tier 2 pool is never looked at. `Some` → the
        // creator leg is divided team / dev / holders by the ratio the creator
        // locked at creation, the `LaunchReferral` PDA is NOT consulted and
        // the fold rules below never apply; `None` → the legacy path, exactly
        // as it shipped.
        //
        // HANDED OVER → the launch's record is NOT read, present or not: the
        // creator gave the whole leg — team and holders cuts included — to the
        // sharing config, and that irreversible act supersedes the ratio. The
        // synthetic split below sends it down the SAME arms a real split
        // takes, as one dev cut to ["fee_vault", pool.creator]: no team leg,
        // no holders cut, so no Gold route is demanded and `SplitMissing`
        // (which guards a split against omission) has nothing left to guard.
        // Inside the launch's Golden Hour that one cut is WAIVED whole
        // (`waived_in_hour`): the hour comes from the Gold route the hooked
        // mint's own transfer already carries, so a pool with no hour never
        // waives.
        let launch_split = if handed_over {
            Some(handed_over_split())
        } else if has_creator {
            find_launch_split(&ctx.accounts.token_mint.key(), ctx.remaining_accounts)?
        } else {
            None
        };
        // What `FeeVaultCredited` calls the dev-position credit: 3 = the
        // sharing config's whole leg (the launchpad's number for it), 0 = the
        // creator's dev cut.
        let creator_role: u8 = if handed_over { 3 } else { 0 };
        // `is_quote` is read at the top (the tier and the fee-vault routing
        // both depend on it).
        let mut route = match launch_split.as_ref() {
            // The team's fee vault (SOL) / quote account (pair), or a refusal —
            // never a fold and never the caller's nominee. See `resolve_split_team`.
            Some(s) => resolve_split_team(s, is_quote, ctx.accounts.referrer.as_ref(), ctx.remaining_accounts)?,
            None => resolve_referral(
                has_creator,
                is_quote,
                &ctx.accounts.token_mint.key(),
                &ctx.accounts.user.key(),
                ctx.accounts.referrer.as_ref(),
                ctx.remaining_accounts,
            )?,
        };
        // Legacy Sigma quote pool whose recorded wallet's quote account was not
        // passed: fold to the creator, as omitting the wallet always did. (A
        // split pool keeps its refusal: the transfer fails QuoteVaultMissing.)
        if is_quote && has_creator && launch_split.is_none() && route.via_vault == false
            && route.kind == Referrer::Payable && ctx.accounts.referrer_quote.is_none()
        {
            route = ReferralRoute::nobody(Referrer::None);
        }
        let referrer_kind = route.kind;
        // The creator's (dev's) ["fee_vault", creator] on a SOL pool Sigma
        // seeded (review 2026-11-01). Optional here; REQUIRED at the payment
        // below whenever a non-zero creator cut is paid to it (FeeVaultMissing).
        let creator_vault = if has_creator && !is_quote {
            find_dex_fee_vault(&creator_key, None, ctx.remaining_accounts)
        } else {
            None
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
        match launch_split.as_ref() {
            // LEGACY: a plain mint. A Gold-hooked mint is a SPLIT launch (the
            // launchpad retired its Gold create and no Gold pool pre-dates the
            // pivot), so a hooked pool whose split is not on the wire is
            // REFUSED — omitting it would route the whole leg to the holders
            // and short the team and the dev (O2).
            None => {
                require!(gold.is_none(), DexError::SplitMissing);
            }
            // SPLIT: every new launch mint carries the (composite) Gold hook,
            // holders cut or not, so "the mint is Gold-hooked" no longer means
            // "the creator leg is the holders'" — the RATIO says what is. A
            // holders cut needs the Gold route (vault + hour), and cannot be
            // on a quote pool (the launchpad refuses it at creation, O6; this
            // re-states it, since the vault takes lamports). With no holders
            // cut the route — present anyway for the hook's own transfer — is
            // simply unused, on a SOL pool and on a quote pool alike.
            Some(s) if s.holders_bps > 0 => {
                require!(gold.is_some(), DexError::GoldAccountsMissing);
                require!(!is_quote, DexError::GoldQuotePoolUnsupported);
            }
            Some(_) => {}
        }
        // ── THE RENT FOLD NOW ASKS ONLY ABOUT A TIER 2 PER-TRADE REFERRER ──
        // Review 2026-11-01: `fold_sub_rent_fees` used to hand a creator / team
        // / recorded-referral cut to House whenever the recipient WALLET would
        // be left below rent by the credit — silently, every trade, for any
        // empty wallet (a 10-bps team cut folded on every trade under ~0.89
        // SOL). Those legs now go to fee vaults that are topped up to
        // rent-exempt on first credit, so the question no longer arises for
        // them (`None`). The only wallet still credited directly is a Tier 2
        // pool's per-trade referrer — a recipient the TRADER chooses, who can
        // pass a funded account — so it keeps the fold. Quote legs: `None`,
        // as before (an SPL credit has no rent rule).
        let creator_lamports: Option<u64> = None;
        let referrer_lamports: Option<u64> = if is_quote || route.via_vault {
            None
        } else {
            route.dest.as_ref().map(|d| d.lamports())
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
            // ⚠️ AGAINST THE HONOURED WALLET, NOT THE CALLER'S NOMINEE. This
            // read `ctx.accounts.referrer`, which on a Sigma market is no
            // longer who gets paid — a caller could pass their own wallet
            // plus their own quote account and satisfy a self-consistent
            // pair. `route.dest` is `None` unless the leg is payable, so a
            // nominee nobody honours is simply not checked and not paid.
            if let (Some(rq), Some(w)) = (&ctx.accounts.referrer_quote, route.wallet) {
                require!(rq.owner == w, DexError::BadReferrerAccount);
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

        // `split_paid` is `Some((holders_to_vault, waived))` on a split pool —
        // the two figures `SplitPaid` needs that `fees` does not carry — and
        // None on every other pool.
        let (amount_out, fees, amount_in_charged, split_paid) = if sol_to_token {
            // ── BUY: fee skimmed from the input SOL ──
            let mut fees = compute_fees(amount_in, &split, has_creator, referrer_kind, graduated)?;
            // SPLIT: re-carve the gross creator leg by the launch's ratio
            // BEFORE the rent fold, so the fold sees the dev cut where it
            // expects the creator leg and the team cut where it expects the
            // referral leg, and treats each exactly as it does today.
            let cuts = match launch_split.as_ref() {
                Some(s) => Some(apply_split(&mut fees, amount_in, &split, s)?),
                None => None,
            };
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

            // SOL the pool keeps = principal + lp = amount_in - (creator+ref+house)
            // — less, on a split pool, the holders cut, which `fees` does not
            // carry (0 on every other pool, so the legacy sum is untouched).
            let holders_cut = cuts.as_ref().map_or(0, |c| c.holders);
            let to_pool = amount_in
                .checked_sub(fees.creator).ok_or(DexError::MathOverflow)?
                .checked_sub(fees.referral).ok_or(DexError::MathOverflow)?
                .checked_sub(fees.house).ok_or(DexError::MathOverflow)?
                .checked_sub(holders_cut).ok_or(DexError::MathOverflow)?;

            // Gold, in the hour: the creator's OWN leg never leaves the buyer.
            // Whatever `fees.creator` holds beyond that is a self-referral's
            // folded 10 bps, which is the REFERRAL leg and goes where it goes
            // outside the hour: the vault (gold_hour_waiver). Decided here,
            // before any lamport moves, as the sell branch does — the
            // SwapEvent below reports what the buyer was CHARGED and needs it.
            // On a SPLIT pool the hour waives the HOLDERS cut and nothing
            // else; team and dev are paid in the hour (`waived_in_hour`).
            let gold_waived = waived_in_hour(
                cuts.as_ref(),
                gold.as_ref().map(|g| g.hour_utc),
                now,
                &fees,
                amount_in,
                &split,
                handed_over,
            )?;
            // Whose cut the hour waived: the dev-position leg on a handed-over
            // pool (the config's whole leg), the holders cut on every other.
            let (dev_waived, holders_waived) = if handed_over { (gold_waived, 0) } else { (0, gold_waived) };

            let sys = ctx.accounts.system_program.to_account_info();
            let user_ai = ctx.accounts.user.to_account_info();
            // user → pool (principal + lp_fee), and user → each SOL fee recipient.
            // Every leg branches — pool, house, creator AND referral.
            pay_from_user(q, &sys, &user_ai, &ctx.accounts.pool.to_account_info(),
                ctx.accounts.pool_quote_vault.as_deref(), to_pool)?;
            pay_from_user(q, &sys, &user_ai, &ctx.accounts.treasury.to_account_info(),
                ctx.accounts.treasury_quote.as_deref(), fees.house)?;
            let mut holders_to_vault = 0u64;
            if let Some(c) = cuts.as_ref() {
                // SPLIT: the dev cut to the creator (the rent fold may already
                // have sent it to House, leaving 0 here), the holders cut to
                // the Gold vault less what the hour waived. `to_pool` already
                // excludes all three cuts, so the reserves see the same
                // lamports as on a plain pool. The team cut is paid through
                // the referral leg below — `route.dest` is the team wallet.
                //
                // HANDED OVER, in the hour: the dev-position leg is the
                // config's whole leg and the hour waived all of it
                // (`dev_waived`), so nothing is credited — but the config's
                // vault must still be on the wire, so a swap is refused
                // without it in the hour exactly as it is outside. `to_pool`
                // already excludes the leg, so the buyer simply keeps it.
                if dev_waived > 0 {
                    require!(creator_vault.is_some(), DexError::FeeVaultMissing);
                }
                fees.creator = fees.creator.checked_sub(dev_waived).ok_or(DexError::MathOverflow)?;
                if fees.creator > 0 {
                    // Review 2026-11-01: the creator's fee vault (SOL), not
                    // the wallet; the creator's quote account on a pair pool.
                    let top = credit_leg_from_user(q, &sys, &user_ai, creator_vault.as_ref(), true,
                        ctx.accounts.creator_quote.as_deref(), fees.creator, rent_min)?;
                    if q.is_none() {
                        emit!(FeeVaultCredited { pool: ctx.accounts.pool.key(), recipient: creator_key, role: creator_role, amount: fees.creator, rent_top_up: top });
                    }
                }
                holders_to_vault = c.holders.checked_sub(holders_waived).ok_or(DexError::MathOverflow)?;
                if holders_to_vault > 0 {
                    // Required above whenever `holders_bps > 0`; re-stated as
                    // an error rather than an unwrap, as the referral leg is.
                    let g = gold.as_ref().ok_or(DexError::GoldAccountsMissing)?;
                    pay_from_user(q, &sys, &user_ai, g.vault, None, holders_to_vault)?;
                }
            } else if fees.creator > 0 {
                if let Some(g) = gold.as_ref() {
                    // Gold: to the holders' vault, less what the hour waived.
                    // `to_pool` already excludes the whole leg either way, so
                    // the reserves see the same lamports.
                    let to_vault = fees.creator.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?;
                    pay_from_user(q, &sys, &user_ai, g.vault, None, to_vault)?;
                    fees.creator = to_vault;
                } else {
                    // Review 2026-11-01: the creator's fee vault, not the wallet.
                    let top = credit_leg_from_user(q, &sys, &user_ai, creator_vault.as_ref(), true,
                        ctx.accounts.creator_quote.as_deref(), fees.creator, rent_min)?;
                    if q.is_none() {
                        emit!(FeeVaultCredited { pool: ctx.accounts.pool.key(), recipient: creator_key, role: 0, amount: fees.creator, rent_top_up: top });
                    }
                }
            }
            if fees.referral > 0 {
                // `fees.referral > 0` holds only for `Referrer::Payable`
                // (compute_fees zeroes it in every other state, and a split's
                // team cut is 0 unless `resolve_split_team` found the vault),
                // and both resolvers set `dest` (SOL) / `wallet` (quote) then.
                // On a Sigma SOL pool `dest` is the wallet's fee vault.
                if q.is_none() {
                    require!(route.dest.is_some(), DexError::BadReferrerAccount);
                }
                let top = credit_leg_from_user(q, &sys, &user_ai, route.dest.as_ref(), route.via_vault,
                    ctx.accounts.referrer_quote.as_deref(), fees.referral, rent_min)?;
                if route.via_vault {
                    emit!(FeeVaultCredited {
                        pool: ctx.accounts.pool.key(),
                        recipient: route.wallet.unwrap_or_default(),
                        role: if launch_split.is_some() { 1 } else { 2 },
                        amount: fees.referral,
                        rent_top_up: top,
                    });
                }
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
            // (On a split pool that waived leg is the holders cut.)
            (
                out,
                fees,
                amount_in.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?,
                cuts.map(|_| (holders_to_vault, gold_waived)),
            )
        } else {
            // ── SELL: fee skimmed from the output SOL ──
            //
            // ⚠️ MOVE THE TOKENS FIRST, THEN PRICE WHAT ARRIVED. The transfer
            // used to happen after the curve had already quoted `amount_in`
            // and the slippage bound had passed. On a taxed mint that order is
            // the drain itself, and twice over: the pool would credit a reserve
            // it never received AND pay the seller for tokens that never came,
            // so lamports leave faster than tokens arrive on every sale. It
            // compounds — k inflates, the quoted price falls, and a sell/buy
            // loop extracts against a vault that cannot cover its own reserve
            // until `pool_token.amount < out` bricks every buy and every
            // withdrawal, with the first LPs out paid in full and the last paid
            // nothing. Measuring is what turns the admitted fee config from a
            // vulnerability into an accounting detail.
            //
            // Reordering costs nothing anywhere else: a slippage or zero-output
            // failure below now reverts a transaction that had moved tokens,
            // and a revert unwinds that CPI exactly as it unwinds everything
            // else. It also strengthens the note that was already here — the
            // hook's refusal now lands before the curve has committed to a
            // price, not merely before the lamports move.
            let vault_before = ctx.accounts.pool_token.amount;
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
            ctx.accounts.pool_token.reload()?;
            let received = ctx
                .accounts
                .pool_token
                .amount
                .checked_sub(vault_before)
                .ok_or(DexError::MathOverflow)?;
            // A mint that delivers nothing at all gets no fill. Dust that
            // rounds entirely into the tax is a zero-output sale, not a free
            // one, and `swap_out(…, 0, …)` would quote 0 and trip ZeroOutput
            // below anyway — this just names the cause.
            require!(received > 0, DexError::ZeroAmount);

            let out_gross = math::swap_out(token_res, sol_res, received, 0)?;
            require!(out_gross > 0, DexError::ZeroOutput); // reject 0-output (dust / min_out=0)
            require!(out_gross < sol_res, DexError::SlippageExceeded);
            let mut fees = compute_fees(out_gross, &split, has_creator, referrer_kind, graduated)?;
            // SPLIT: as on the buy leg — re-carved before the rent fold.
            let cuts = match launch_split.as_ref() {
                Some(s) => Some(apply_split(&mut fees, out_gross, &split, s)?),
                None => None,
            };
            fold_sub_rent_fees(&mut fees, creator_lamports, referrer_lamports, rent_min)?;
            let trader_net = out_gross.checked_sub(fees.total).ok_or(DexError::MathOverflow)?;
            // The total is rounded UP on a Sigma-launched pool, so a sale whose
            // gross output is a single base unit is all fee. That is a
            // zero-output sale and is refused as one, rather than taking the
            // seller's tokens for nothing. (out_gross ≥ 2 always nets ≥ 1.)
            require!(trader_net > 0, DexError::ZeroOutput);
            // Slippage is checked below, AFTER the fee legs, on what the seller
            // actually receives: a fresh fee vault's one-time rent top-up comes
            // out of the proceeds (review 2026-11-01).
            let mut seller_top_up: u64 = 0;
            // Gold, in the hour: the creator's OWN leg is paid OUT with the
            // proceeds — the seller receives trader_net + that leg, and nobody
            // else receives it. Decided before the trader's payout so it is one
            // debit, not two. A self-referral's folded 10 bps is NOT part of
            // it (gold_hour_waiver) and reaches the vault below. On a SPLIT
            // pool it is the HOLDERS cut that is paid out with the proceeds,
            // and only that (`waived_in_hour`).
            let gold_waived = waived_in_hour(
                cuts.as_ref(),
                gold.as_ref().map(|g| g.hour_utc),
                now,
                &fees,
                out_gross,
                &split,
                handed_over,
            )?;
            // See the buy leg: dev-position leg when handed over, else holders.
            let (dev_waived, holders_waived) = if handed_over { (gold_waived, 0) } else { (0, gold_waived) };
            // SOL out from the pool PDA (each debit checks rent-exemption).
            // The SELLER's payout moved below the fee legs (review 2026-11-01)
            // so the vault top-ups are known; the transaction is atomic either way.
            pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &ctx.accounts.treasury.to_account_info(),
                ctx.accounts.treasury_quote.as_deref(), fees.house)?;
            let mut holders_to_vault = 0u64;
            if let Some(c) = cuts.as_ref() {
                // SPLIT: the mirror of the buy leg — dev to the creator,
                // holders to the vault less what the hour already paid out to
                // the seller above, team through the referral leg below.
                // HANDED OVER, in the hour: as on the buy leg — nothing to the
                // config's vault (still required on the wire); the leg goes
                // out to the seller with `seller_payout` below.
                if dev_waived > 0 {
                    require!(creator_vault.is_some(), DexError::FeeVaultMissing);
                }
                fees.creator = fees.creator.checked_sub(dev_waived).ok_or(DexError::MathOverflow)?;
                if fees.creator > 0 {
                    let top = credit_leg_from_pool(q, &ctx.accounts.pool, pool_seeds, creator_vault.as_ref(), true,
                        ctx.accounts.creator_quote.as_deref(), fees.creator, rent_min)?;
                    seller_top_up = seller_top_up.checked_add(top).ok_or(DexError::MathOverflow)?;
                    if q.is_none() {
                        emit!(FeeVaultCredited { pool: ctx.accounts.pool.key(), recipient: creator_key, role: creator_role, amount: fees.creator, rent_top_up: top });
                    }
                }
                holders_to_vault = c.holders.checked_sub(holders_waived).ok_or(DexError::MathOverflow)?;
                if holders_to_vault > 0 {
                    let g = gold.as_ref().ok_or(DexError::GoldAccountsMissing)?;
                    pay_from_pool(q, &ctx.accounts.pool, pool_seeds, g.vault, None, holders_to_vault)?;
                }
            } else if fees.creator > 0 {
                if let Some(g) = gold.as_ref() {
                    // Outside the hour the whole leg; inside it, only what the
                    // hour did not waive — a self-referral's folded referral
                    // leg, to the holders exactly as it would be outside.
                    let to_vault = fees.creator.checked_sub(gold_waived).ok_or(DexError::MathOverflow)?;
                    pay_from_pool(q, &ctx.accounts.pool, pool_seeds, g.vault, None, to_vault)?;
                    fees.creator = to_vault;
                } else {
                    let top = credit_leg_from_pool(q, &ctx.accounts.pool, pool_seeds, creator_vault.as_ref(), true,
                        ctx.accounts.creator_quote.as_deref(), fees.creator, rent_min)?;
                    seller_top_up = seller_top_up.checked_add(top).ok_or(DexError::MathOverflow)?;
                    if q.is_none() {
                        emit!(FeeVaultCredited { pool: ctx.accounts.pool.key(), recipient: creator_key, role: 0, amount: fees.creator, rent_top_up: top });
                    }
                }
            }
            if fees.referral > 0 {
                // Same invariant as the buy leg above.
                if q.is_none() {
                    require!(route.dest.is_some(), DexError::BadReferrerAccount);
                }
                let top = credit_leg_from_pool(q, &ctx.accounts.pool, pool_seeds, route.dest.as_ref(), route.via_vault,
                    ctx.accounts.referrer_quote.as_deref(), fees.referral, rent_min)?;
                seller_top_up = seller_top_up.checked_add(top).ok_or(DexError::MathOverflow)?;
                if route.via_vault {
                    emit!(FeeVaultCredited {
                        pool: ctx.accounts.pool.key(),
                        recipient: route.wallet.unwrap_or_default(),
                        role: if launch_split.is_some() { 1 } else { 2 },
                        amount: fees.referral,
                        rent_top_up: top,
                    });
                }
            }
            // The seller: trader_net (+ the hour's waived leg), less any vault
            // top-up the legs above took out of the proceeds. Slippage applies
            // to what actually lands (gold_waived excluded, as before).
            let trader_receives = trader_net
                .checked_sub(seller_top_up)
                .ok_or(DexError::FeeVaultTopUpExceedsProceeds)?;
            require!(trader_receives >= min_out, DexError::SlippageExceeded);
            let seller_payout = trader_receives.checked_add(gold_waived).ok_or(DexError::MathOverflow)?;
            pay_from_pool(q, &ctx.accounts.pool, pool_seeds, &ctx.accounts.user.to_account_info(),
                ctx.accounts.user_quote.as_deref(), seller_payout)?;

            // SOL leaving the pool = trader_net + creator + ref + house = out_gross - lp.
            // A waived Gold leg went to the trader instead of the creator, so
            // the total leaving the pool is unchanged. On a split pool the
            // same sum reads trader_net + dev + team + holders + house, and
            // `apply_split` set `lp` so that it is still out_gross − lp.
            let sol_out = out_gross.checked_sub(fees.lp).ok_or(DexError::MathOverflow)?;
            let p = &mut ctx.accounts.pool;
            // `received`, which is also what the fill above was priced on — so
            // the reserve and the price agree with the vault, which is the
            // whole property. The sentence that used to sit here said "tokens
            // in are exactly what the seller moved; nothing to net", and that
            // was true of every mint the guard admitted at the time. It stops
            // being true the moment a fee config is admitted, so it is gone.
            p.token_reserves = p.token_reserves.checked_add(received).ok_or(DexError::MathOverflow)?;
            p.sol_reserves = p.sol_reserves.checked_sub(sol_out).ok_or(DexError::MathOverflow)?;
            // The event's `amount_in` stays `amount_in`: the trader really did
            // move that many tokens out of their wallet, the tax was withheld
            // in transit, and this field is documented just below as what the
            // trader MOVED. `received` is what the POOL gained — a different
            // quantity, and the one the reserve above is credited with.
            (
                seller_payout,
                fees,
                amount_in,
                cuts.map(|_| (holders_to_vault, gold_waived)),
            )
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
        // A handed-over pool emits NO `SplitPaid` outside its Golden Hour:
        // nothing was split, and the role-3 `FeeVaultCredited` above already
        // says where the leg went. INSIDE the hour nothing was credited, so
        // `SplitPaid { 0, 0, 0, waived }` is the one report (`fees.creator` is
        // already 0 there) — the launchpad's convention on both counts, so the
        // indexer reads both venues alike.
        let split_paid = if handed_over { split_paid.filter(|(_, waived)| *waived > 0) } else { split_paid };
        if let Some((holders, waived)) = split_paid {
            emit!(SplitPaid {
                pool: p.key(),
                mint: p.token_mint,
                trader: ctx.accounts.user.key(),
                // Post-fold — the same two figures SwapEvent just reported as
                // `referral_fee` and `creator_fee`.
                team: fees.referral,
                dev: fees.creator,
                holders,
                waived,
            });
        }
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
        // `true` — this is the POOL TOKEN mint, the one side where the Bagwork
        // fee-config shape is admitted. It can only arrive here through the
        // launchpad's market PDA (the `authority` constraint below), and the
        // measured reserve writes in `add_liquidity` and `swap` are what make
        // a taxed mint safe to hold.
        reject_hazardous_mint_extensions(&ctx.accounts.token_mint.to_account_info(), true)?;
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

    /// RETIRED (founder, 2026-11-15): THIS INSTRUCTION CAN NO LONGER AFFECT A
    /// FEE, AND IT SAYS SO BY REFUSING.
    ///
    /// It used to flip `Pool.large_cap` (STANDARD ↔ LARGE) on the authority's
    /// word, off an off-chain USD market cap — a trusted-oracle boundary whose
    /// keeper was never built, so on chain every pool was STANDARD forever.
    /// The tier is now computed on every swap from the pool's own pre-trade
    /// reserves and the mint's live supply (`constants::swap_tier_is_large`):
    /// no oracle, no keeper, no authority signature. Nothing reads the stored
    /// flag to price anything.
    ///
    /// WHY IT REFUSES rather than staying a "display" setter: a call that
    /// succeeded, rewrote `large_cap` / `fee_bps` and emitted
    /// `PoolTierChanged` while changing nothing a trader pays would be a
    /// no-op that looks like it worked — the exact thing this handler used to
    /// refuse on a Tier 2 pool. And the instruction is not deleted, because
    /// the deployed IDL's roster is append-only: it keeps its name, its
    /// accounts (so the authority gate still answers `Unauthorized` /
    /// `ConstraintHasOne` first) and its argument, and returns
    /// `TierIsReserveDerived` — appended LAST to the error roster — for every
    /// caller, every pool and either value of the argument. It writes
    /// nothing and emits nothing.
    pub fn set_pool_tier(_ctx: Context<SetPoolTier>, large_cap: bool) -> Result<()> {
        // The argument keeps its wire name (`large_cap`, not `_large_cap`): the
        // IDL takes argument names from here, and the deployed one is pinned.
        let _ = large_cap;
        err!(DexError::TierIsReserveDerived)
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
    /// Review 2026-11-01 (DEX H-2) — the recipient drains their DEX fee vault.
    /// Everything above the rent-exempt floor goes to the signing recipient;
    /// the floor stays so the next credit never meets the rent-state rule.
    pub fn claim_fee_vault(ctx: Context<ClaimFeeVault>) -> Result<()> {
        let rent_min = Rent::get()?.minimum_balance(0);
        let amount = ctx.accounts.fee_vault.lamports().saturating_sub(rent_min);
        require!(amount > 0, DexError::FeeVaultEmpty);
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

    pub fn init_pool_quote(ctx: Context<InitPoolQuote>) -> Result<()> {
        let p = &ctx.accounts.pool;
        require!(!p.graduated, DexError::PoolExists);
        require!(
            p.lp_supply == 0 && p.sol_reserves == 0 && p.token_reserves == 0,
            DexError::PoolNotEmpty
        );
        // `false` — the QUOTE mint, and the Bagwork fee-config admission does
        // NOT reach it. A transfer fee stays refused here absolutely, exactly
        // as it was before Bagwork existed. The quote asset is creator-chosen
        // with no allowlist on any path (the launchpad says so in its own
        // `reject_hazardous_quote_mint`, which also refuses a fee config
        // outright), so a mint admitted here could tax the pool's own quote
        // transfers — and the measured reserve writes that make a taxed POOL
        // TOKEN safe cover the token legs only, not the quote vault.
        reject_hazardous_mint_extensions(&ctx.accounts.quote_mint.to_account_info(), false)?;

        let q = &mut ctx.accounts.pool_quote;
        q.token_mint = ctx.accounts.token_mint.key();
        q.quote_mint = ctx.accounts.quote_mint.key();
        q.quote_decimals = ctx.accounts.quote_mint.decimals;
        q.quote_token_program = ctx.accounts.quote_token_program.key();
        q.vault_bump = ctx.bumps.pool_quote_vault;
        q.bump = ctx.bumps.pool_quote;
        Ok(())
    }

    /// Fee sharing (2026-11-15) — repoint a graduated pool's creator leg at
    /// the fee-sharing config for its mint. The launchpad's
    /// `hand_over_creator_fees` CPIs this when the market has already
    /// migrated; a market handed over BEFORE graduation never needs it
    /// (`migrate` passes the config as `seed_pool`'s creator).
    ///
    /// ⚠️ LAUNCHPAD-ONLY, THE SAME GATE `seed_pool` USES — `authority` is the
    /// launchpad's market PDA for this mint and must sign, so only launchpad
    /// code that holds the market's seeds can reach it, and the launchpad's
    /// `has_one = creator` is what makes it the creator's own act.
    ///
    /// ⚠️ AND THE DESTINATION IS NOT THE CALLER'S TO CHOOSE EITHER. `seed_pool`
    /// trusts its `creator` arg; this does not trust `new_creator`. It must be
    /// the config PDA derived here under the pinned fee-program id, so even a
    /// launchpad bug cannot point a live pool's creator leg at a wallet — the
    /// worst a wrong caller can do is the handover itself.
    ///
    /// ONE-WAY BY CONSTRUCTION: the only value this can ever write is that
    /// one address, so nothing — not this instruction, not any other — can set
    /// a handed-over pool back to a wallet. Calling it twice writes the same
    /// bytes. Fees already credited to the old creator's vault stay there.
    pub fn set_pool_creator(ctx: Context<SetPoolCreator>, new_creator: Pubkey) -> Result<()> {
        let mint = ctx.accounts.token_mint.key();
        // No new error code (the roster tail is gate-pinned): a creator that
        // is not this mint's config is a bad creator account, and a pool the
        // launchpad never seeded has no creator leg to hand over.
        require_keys_eq!(new_creator, sharing_config_address(&mint), DexError::BadCreatorAccount);
        let p = &mut ctx.accounts.pool;
        require!(p.graduated && p.creator != Pubkey::default(), DexError::NotGraduated);
        let old_creator = p.creator;
        p.creator = new_creator;
        emit!(PoolCreatorSet { pool: p.key(), mint, old_creator, new_creator });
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

/// `floor(amount * bps / 10_000)` in u128 then back to u64 — the rounding of
/// every RECIPIENT leg (creator / referral / house, and the split's gross
/// leg). For a tiny SOL leg a recipient's share floors to 0; that is standard
/// integer-fee-math behavior, not a bug — `k` never shrinks (rounding favors
/// the pool), and a 0-OUTPUT swap is rejected separately by the `ZeroOutput`
/// guards in `swap`.
///
/// The TOTAL is not computed here any more: on a Sigma-launched pool it is
/// rounded UP (`constants::trade_fee_total`), so a tiny trade is no longer
/// fee-free — the lamport it pays stays in the pool as the LP remainder.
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
    ///
    /// Reachable only on a TIER 2 permissionless pool now (spec §1.6 D8). On a
    /// market Sigma launched the trader does not choose the referrer at all,
    /// so "the trader referred themselves" is not a fact about that trade —
    /// see `resolve_referral`, which also explains why a trader who IS the
    /// recorded team wallet is paid rather than folded.
    SelfReferral,
    /// No team wallet to pay, or one this program will not pay (not
    /// System-Program-owned — see the aliasing guard in `resolve_referral`).
    /// The team wallet is OPTIONAL and most launches have none, so this is the
    /// ordinary path, not an error path: with nobody to delegate to, the
    /// creator simply keeps the slice they would have funded it from.
    ///
    /// On a Sigma-launched market this now also covers "the caller nominated
    /// someone, and this program does not honour nominations here" — the
    /// nominee is not read, and the slice goes to the creator exactly as if no
    /// account had been passed.
    None,
}

/// Split `sol_leg * total_bps` across creator / referral / house / lp. Each
/// recipient share is floored independently; the LP absorbs the rounding
/// remainder (`lp = total − creator − referral − house`), which is always
/// ≥ 0 because the three floored shares sum to ≤ the floored total (their bps
/// sum to `total_bps − lp_bps ≤ total_bps`) and the total is never below its
/// own floor.
///
/// THE TOTAL (founder, 2026-11-15): `constants::trade_fee_total(sol_leg,
/// total_bps, graduated)` — rounded UP on a Sigma-launched pool, floored on
/// the Tier 2 arm exactly as before. The legs did not move, so the one extra
/// lamport a ceil can add lands in `lp`, i.e. in the pool, and every
/// conservation identity (`creator + referral + house + lp == total`,
/// `to_pool = amount − non-lp`, `sol_out = out_gross − lp`) holds unchanged.
/// `total ≤ sol_leg` always, so `sol_leg − total` cannot underflow.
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
    graduated: bool,
) -> Result<FeeAmounts> {
    let total = trade_fee_total(sol_leg, split.total, graduated).ok_or(DexError::MathOverflow)?;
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
///
/// ── 2026-11-01 (review): NOW REACHED ONLY BY A TIER 2 PER-TRADE REFERRER ──
/// Creator, team and recorded-referral cuts on a SOL pool go to fee vaults
/// topped up to rent-exempt on first credit, so `swap` passes `None` for
/// them and nothing is ever folded to House on their account any more.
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
    ///
    /// ⚠️ `init_if_needed`, NOT `init` (review 2026-11-01, DEX graduation
    /// blocking). ATA creation is permissionless, so anyone could create the
    /// pool PDA's ATA ahead of `init_pool` — and Anchor's `init` emits a
    /// NON-idempotent `associated_token::create`, which then failed and left a
    /// graduated market with no pool to migrate into (curve closed, ~85 SOL and
    /// the LP tokens stuck in launchpad PDAs). pump's `migrate` creates its pool
    /// ATAs with the ATA program's CreateIdempotent (pumpfun-source
    /// programs/pump/src/migrate.rs `create_token_account`, ix data `1`).
    ///
    /// On the existing-account path Anchor still checks the address is the
    /// canonical ATA of (pool, token_mint, token_program), that its owner is
    /// the pool and its mint `token_mint`, and that it is owned by
    /// `token_program`. `init_pool` then re-checks `pool_token_is_clean` —
    /// no delegate, no close authority (an ATA is initialized BY the ATA
    /// program, so a stranger cannot set either, and only the pool PDA could
    /// later; the check is belt-and-braces). A pre-existing BALANCE is a
    /// donation: `seed_pool` snapshots the vault's actual balance, so it is
    /// folded into the reserves exactly as a donation made after `init_pool`
    /// always was.
    #[account(
        init_if_needed,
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
    /// CHECK: SOL recipient of the referral fee.
    ///
    /// ⚠️ READ ONLY AS A PLACE TO FIND AN ACCOUNT, NOT AS A CHOICE OF WALLET
    /// (spec §1.6 D8). On a market Sigma launched (`pool.creator != default`)
    /// the honoured wallet is the one the launchpad's `LaunchReferral` PDA
    /// records, passed in the REMAINING accounts; this slot is accepted only
    /// when its key already equals that wallet, and is otherwise ignored
    /// entirely — the share then folds to the creator, whose leg it came from.
    /// A Tier 2 permissionless pool (no creator) still takes its per-trade
    /// referrer here, where omitting it or self-referring folds the share.
    /// The slot is kept so clients that already fill it correctly need no
    /// change, and because it is on the wire of a DEPLOYED instruction and
    /// cannot be removed.
    ///
    /// On a SPLIT pool (pivot §6.4) the same slot carries the TEAM WALLET the
    /// launch's `LaunchSplit` names — accepted only when its key equals that
    /// wallet, else the remaining accounts are searched for it, and if it is
    /// nowhere the trade is refused (`TeamWalletMissing`) rather than folded.
    /// `referrer_quote` is then the team wallet's quote account.
    ///
    /// ── 2026-11-01 (review): on a SOL pool Sigma seeded the account this slot
    /// (or the remaining accounts) must carry is the honoured wallet's
    /// ["fee_vault", wallet] PDA under THIS program, not the wallet; a split
    /// pool without it is refused with `FeeVaultMissing`, a legacy referral
    /// folds to the creator. The creator's own ["fee_vault", creator] rides in
    /// the remaining accounts. Quote pools need no wallet account at all.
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
pub struct ClaimFeeVault<'info> {
    #[account(mut)]
    pub recipient: Signer<'info>,
    #[account(mut, seeds = [FEE_VAULT_SEED, recipient.key().as_ref()], bump)]
    pub fee_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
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
    // ⚠️ WHEN A RELEASE APPENDS ACCOUNTS TO `SeedPool`: DEPLOY THE LAUNCHPAD
    // BEFORE THE DEX. Extra trailing accounts are
    // IGNORED — measured, a 14-key buy succeeded against 13-account bytecode —
    // but MISSING ones are not. New launchpad → old DEX works; old launchpad →
    // new DEX fails every graduation. That asymmetry is exactly why new accounts
    // go at the END: an append degrades in the safe direction, an insert does not.
    //
    // ⚠️ THAT ORDER IS ABOUT ACCOUNT APPENDS ONLY — IT IS NOT A RULE FOR EVERY
    // RELEASE. FEE SHARING (2026-11-15) APPENDS NOTHING HERE AND GOES THE OTHER
    // WAY: THE DEX IS UPGRADED BEFORE THE LAUNCHPAD (clients → DEX → launchpad →
    // fee program; docs/fee-split-pivot-2026-10-11.md §6.9.8). Why: the new
    // launchpad's `migrate` passes a handed-over market's sharing config as
    // `seed_pool`'s `creator`, and this struct's wire is unchanged, so an OLD
    // DEX accepts it — but only the NEW `swap` recognises `pool.creator` as a
    // sharing config and routes the WHOLE creator leg to it. An old DEX would
    // carve the leg by the real LaunchSplit: the dev cut alone would reach the
    // config's vault while the team and holders cuts were paid around the locked
    // share list, on every swap, with no error, until the DEX was upgraded.
    // (A handover of an already-migrated market fails atomically on an old DEX
    // — it has no `set_pool_creator` — so that direction is safe.)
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

/// Fee sharing (2026-11-15) — APPENDED AFTER EVERY PRE-EXISTING STRUCT.
#[derive(Accounts)]
pub struct SetPoolCreator<'info> {
    #[account(
        mut,
        seeds = [POOL_SEED, token_mint.key().as_ref()],
        bump = pool.bump,
        has_one = token_mint,
    )]
    pub pool: Account<'info, Pool>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    /// The launchpad's market PDA for this mint, signing via CPI seeds —
    /// exactly `SeedPool.authority`'s guard, for exactly its reason: a program
    /// can only sign for its own PDAs, so the launchpad is the single possible
    /// caller.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, token_mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub authority: Signer<'info>,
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
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, true, Referrer::Payable, false).unwrap();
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
        // never be re-priced into the large-cap tier — whatever bool reaches
        // it. (`swap_tier_is_large` never even computes one for such a pool;
        // see `an_ungraduated_pool_is_never_tiered`.)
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
        let f = compute_fees(1_000_000, &s, false, Referrer::Payable, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, true, Referrer::None, true).unwrap();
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
        let unreferred = compute_fees(leg, &s, true, Referrer::None, true).unwrap();
        let referred = compute_fees(leg, &s, true, Referrer::Payable, true).unwrap();

        // Unreferred: the default model, to the lamport.
        assert_eq!(unreferred.creator, bps_of(leg, 50).unwrap());
        assert_eq!(unreferred.lp, bps_of(leg, 20).unwrap());
        assert_eq!(unreferred.house, bps_of(leg, 60).unwrap());
        assert_eq!(unreferred.referral, 0);
        assert_eq!(unreferred.total, trade_fee_total(leg, 130, true).unwrap());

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
        let a = compute_fees(1_000_000, &s, true, Referrer::None, true).unwrap();
        let b = compute_fees(1_000_000, &s, true, Referrer::SelfReferral, true).unwrap();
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
            let f = compute_fees(1_000_000, &s, false, rk, false).unwrap();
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
        let f = compute_fees(1_000_000, &std, false, Referrer::None, true).unwrap();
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
                let f = compute_fees(leg, &s, true, rk, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, true, Referrer::SelfReferral, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, false, Referrer::SelfReferral, true).unwrap();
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
            let f = compute_fees(leg, &s, true, rk, true).unwrap();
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
        let f = compute_fees(leg, &s, false, Referrer::SelfReferral, true).unwrap();
        assert_eq!(gold_hour_waiver(&f, leg, &s).unwrap(), 0, "capped at fees.creator");
        // LARGE tier: the referral is 0 bps, so `creator` IS the own leg and
        // the waiver equals it exactly (5 bps of the leg).
        let l = fee_split(true, true);
        let f = compute_fees(leg, &l, true, Referrer::SelfReferral, true).unwrap();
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
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable, true).unwrap();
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
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable, true).unwrap();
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
        let mut f = compute_fees(1_000_000, &s, true, Referrer::Payable, true).unwrap();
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
        let f = compute_fees(1_000_000, &s, false, Referrer::None, true).unwrap();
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
                            let f = compute_fees(amount, &s, hc, rk, grad).unwrap();
                            check_invariants(&f);
                            // total is exactly ceil(amount * total_bps / 1e4)
                            // on a Sigma-launched pool and exactly the floor on
                            // the Tier 2 arm, which this change does not touch.
                            let num = (amount as u128) * (s.total as u128);
                            let expect_total =
                                (if grad { (num + 9_999) / 10_000 } else { num / 10_000 }) as u64;
                            assert!(f.total <= amount, "a fee can never exceed the leg it is charged on");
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
    fn dust_amounts_pay_one_lamport_to_the_pool_and_nothing_to_any_recipient() {
        // ⚠️ THIS TEST WAS `dust_amounts_collect_nothing` AND ASSERTED total ==
        // 0. The total is rounded UP now (founder, 2026-11-15), so a dust
        // trade on a Sigma-launched pool pays exactly ONE lamport — and every
        // recipient leg still floors to zero, so that lamport is the LP
        // remainder: it stays in the pool. Nobody is paid a rounded-up cut.
        for large in [false, true] {
            let s = fee_split(large, true);
            for amount in [1u64, 2, 49, 50, 76] {
                let f = compute_fees(amount, &s, true, Referrer::Payable, true).unwrap();
                assert_eq!(f.total, 1, "amount={amount} large={large}");
                assert_eq!((f.creator, f.referral, f.house), (0, 0, 0), "amount={amount} large={large}");
                assert_eq!(f.lp, 1, "amount={amount} large={large}: the lamport lands in the pool");
                assert!(f.total <= amount);
                check_invariants(&f);
            }
        }
        // The Tier 2 arm is untouched: floored, so dust is still fee-free.
        let t2 = fee_split(false, false);
        let f = compute_fees(50, &t2, false, Referrer::Payable, false).unwrap();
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
            let fees_b = compute_fees(amount, &split, true, Referrer::Payable, true).unwrap();
            let principal = amount - fees_b.total;
            let buy_out = math::swap_out(sol_res, tok_res, principal, 0).unwrap();
            // SELL: exactly lib.rs:355-358.
            let og = math::swap_out(tok_res, sol_res, amount, 0).unwrap();
            let fees_s = compute_fees(og, &split, true, Referrer::Payable, true).unwrap();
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
        extension::{
            permanent_delegate::PermanentDelegate, transfer_fee::TransferFeeConfig,
            BaseStateWithExtensionsMut, StateWithExtensionsMut,
        },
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

    /// The fields of a `TransferFeeConfig` the fixture can build, in the order
    /// the guard reads them: (config authority, withdraw-withheld authority,
    /// older (bps, maximum_fee), newer (bps, maximum_fee)).
    ///
    /// ⚠️ THIS PARAMETER IS WHY THE FEE TESTS BELOW ARE NEW RATHER THAN EDITED.
    /// `mint_buf` used to build a fee config with a bare
    /// `init_extension::<TransferFeeConfig>(true)` and no fields at all, which
    /// zeroes every byte — both authorities None, both rates 0, both maximums
    /// 0. Against the widened guard that mint is STILL refused (a zero
    /// withdraw authority is not the Bagwork config PDA), so the old
    /// `guard_refuses_transfer_fee` would have stayed green while proving
    /// nothing about the admission it was supposed to be guarding: the fixture
    /// could not express the admitted shape, so no test could have failed if
    /// the shape check were deleted outright. A green test that cannot go red
    /// is the failure mode the whole block below exists to close.
    #[derive(Clone, Copy)]
    struct Fee {
        config_authority: Option<Pubkey>,
        withdraw_authority: Option<Pubkey>,
        older: (u16, u64),
        newer: (u16, u64),
    }

    /// Exactly the fee config a Bagwork launch mint for `mint` carries: both
    /// authorities as `sigma_bagwork::initialize` demands, `maximum_fee`
    /// uncapped, and one rate on both epochs.
    fn bagwork_fee(mint: &Pubkey, bps: u16) -> Fee {
        let (config, _) =
            Pubkey::find_program_address(&[BAGWORK_CONFIG_SEED, mint.as_ref()], &BAGWORK_PROGRAM_ID);
        Fee {
            config_authority: None,
            withdraw_authority: Some(config),
            older: (bps, u64::MAX),
            newer: (bps, u64::MAX),
        }
    }

    /// A Token-2022 mint with exactly `exts`; `hook` fills the TransferHook as
    /// (program, authority) and nothing fills the TransferFeeConfig, so it is
    /// all zeroes — the fixture every test above the Bagwork block uses, and
    /// the shape it has always built.
    fn mint_buf(exts: &[ExtensionType], hook: Option<(Pubkey, Option<Pubkey>)>) -> Vec<u8> {
        mint_buf_with_fee(exts, hook, None)
    }

    /// The same, with the TransferFeeConfig's fields spelled out.
    fn mint_buf_with_fee(
        exts: &[ExtensionType],
        hook: Option<(Pubkey, Option<Pubkey>)>,
        fee: Option<Fee>,
    ) -> Vec<u8> {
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
                        let f = st.init_extension::<TransferFeeConfig>(true).unwrap();
                        // `None` keeps the all-zero config the fixture built
                        // before this parameter existed, so the pre-Bagwork
                        // callers below are unchanged in meaning.
                        if let Some(spec) = fee {
                            f.transfer_fee_config_authority =
                                spec.config_authority.try_into().unwrap();
                            f.withdraw_withheld_authority =
                                spec.withdraw_authority.try_into().unwrap();
                            f.older_transfer_fee.transfer_fee_basis_points = spec.older.0.into();
                            f.older_transfer_fee.maximum_fee = spec.older.1.into();
                            f.newer_transfer_fee.transfer_fee_basis_points = spec.newer.0.into();
                            f.newer_transfer_fee.maximum_fee = spec.newer.1.into();
                        }
                    }
                    // Built only so the exact-extension-set clause can be
                    // falsified: it is an extension the guard's `_ => {}` arm
                    // admits on its own and must keep admitting (the founder's
                    // 2026-09-21 decision — STRCx carries it), which makes it
                    // the right third extension to try smuggling in beside the
                    // Bagwork pair. Its delegate is left zeroed; no clause of
                    // the guard reads it.
                    ExtensionType::PermanentDelegate => {
                        st.init_extension::<PermanentDelegate>(true).unwrap();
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

    /// The POOL TOKEN path — `seed_pool`'s call, the one side the Bagwork
    /// fee-config shape is admitted on. Takes the mint's own key because the
    /// admitted shape is keyed to it (the withdraw authority is a PDA of it),
    /// which is exactly why `guard` cannot keep inventing a fresh key.
    fn guard_at(owner: &Pubkey, key: &Pubkey, buf: &mut [u8]) -> Result<()> {
        let mut lamports = 1u64;
        let ai = AccountInfo::new(key, false, false, &mut lamports, buf, owner, false, 0);
        reject_hazardous_mint_extensions(&ai, true)
    }

    fn guard(owner: &Pubkey, buf: &mut [u8]) -> Result<()> {
        guard_at(owner, &Pubkey::new_unique(), buf)
    }

    /// The QUOTE path — `init_pool_quote`'s call, where nothing was widened.
    fn guard_quote(owner: &Pubkey, key: &Pubkey, buf: &mut [u8]) -> Result<()> {
        let mut lamports = 1u64;
        let ai = AccountInfo::new(key, false, false, &mut lamports, buf, owner, false, 0);
        reject_hazardous_mint_extensions(&ai, false)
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

    /// A fee config ON ITS OWN is still refused, whatever its fields say —
    /// the admission pairs it with the Bagwork hook, so no fee mint is
    /// admitted without one. Three shapes, one verdict: the all-zero config
    /// this test checked before Bagwork existed, a conforming Bagwork fee
    /// config with no hook beside it, and a config pointed at a wallet.
    #[test]
    fn guard_refuses_transfer_fee() {
        let mint = Pubkey::new_unique();
        let mut zeroed = mint_buf(&[ExtensionType::TransferFeeConfig], None);
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut zeroed)),
            Some(FEE),
            "a fee config with every field zeroed is not a Bagwork mint"
        );
        let mut unpaired = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig],
            None,
            Some(bagwork_fee(&mint, 300)),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut unpaired)),
            Some(FEE),
            "Bagwork's exact fee config, but no Bagwork hook to make it one — \
             the tax would be withheld and nothing would account for it"
        );
        let mut to_a_wallet = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig],
            None,
            Some(Fee {
                config_authority: None,
                withdraw_authority: Some(Pubkey::new_unique()),
                older: (100, u64::MAX),
                newer: (100, u64::MAX),
            }),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut to_a_wallet)),
            Some(FEE)
        );
    }

    /* ── Bagwork (BAGWORK_CONTRACT_SPEC.md §7): the third admitted hook, and
     *    the FIRST transfer-fee config this guard has ever admitted.
     *
     *    The one admission and nine refusals below are the whole predicate.
     *    Every refusal names the single clause it removes from the admitted
     *    shape, so deleting any clause of `is_bagwork_mint_shape` turns
     *    exactly one of them red — which is the property the old
     *    `guard_refuses_transfer_fee` could not have, since its fixture could
     *    not build an admitted mint in the first place. ───────────────────── */

    /// The shape, admitted. Three rates: the ceiling, a middling one, and
    /// zero — a Bagwork launch may set no tax at all, and a 0 bps fee config
    /// is still a fee config the guard has to decide about.
    #[test]
    fn guard_admits_the_bagwork_shape() {
        for bps in [BAGWORK_MAX_TAX_BPS, 100, 0] {
            let mint = Pubkey::new_unique();
            let mut b = mint_buf_with_fee(
                &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
                Some((BAGWORK_PROGRAM_ID, None)),
                Some(bagwork_fee(&mint, bps)),
            );
            assert!(
                guard_at(&spl_token_2022::ID, &mint, &mut b).is_ok(),
                "Sigma's own hook and Sigma's own fee, both unrepointable, at {bps} bps"
            );
        }
    }

    /// Order-independence: Token-2022 stores extensions in the order they were
    /// initialized, and a mint built hook-first is the same mint. `exts.len()
    /// == 2` plus two `contains` is what makes this hold; an implementation
    /// that pattern-matched positionally would pass the test above and fail
    /// here.
    #[test]
    fn guard_admits_the_bagwork_shape_with_the_extensions_in_either_order() {
        let mint = Pubkey::new_unique();
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferHook, ExtensionType::TransferFeeConfig],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(bagwork_fee(&mint, 250)),
        );
        assert!(guard_at(&spl_token_2022::ID, &mint, &mut b).is_ok());
    }

    /// A LIVE fee authority — the vulnerability the admission would be if this
    /// clause were missing. `set_transfer_fee` would have a signer, so the
    /// rate could be raised after the pool was live and the pool's own
    /// transfers taxed at the new rate.
    #[test]
    fn guard_refuses_a_bagwork_mint_whose_fee_authority_is_live() {
        let mint = Pubkey::new_unique();
        let mut fee = bagwork_fee(&mint, 300);
        fee.config_authority = Some(Pubkey::new_unique());
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(fee),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut b)),
            Some(FEE),
            "a rate that can be raised later is the hazard, whoever holds the pen"
        );
    }

    /// The rate, bounded. 301 bps is one step over sigma-bagwork's own
    /// `MAX_TAX_BPS`, and 10_000 is the shape the Bagwork branch's guard would
    /// have admitted: a 100% tax, with both authorities exactly as the spec
    /// wants them.
    #[test]
    fn guard_refuses_a_bagwork_mint_whose_rate_is_above_the_ceiling() {
        for bps in [BAGWORK_MAX_TAX_BPS + 1, 1_000, 10_000] {
            let mint = Pubkey::new_unique();
            let mut b = mint_buf_with_fee(
                &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
                Some((BAGWORK_PROGRAM_ID, None)),
                Some(bagwork_fee(&mint, bps)),
            );
            assert_eq!(
                code(guard_at(&spl_token_2022::ID, &mint, &mut b)),
                Some(FEE),
                "{bps} bps is past the ceiling sigma-bagwork itself enforces"
            );
        }
    }

    /// The two epochs, pinned equal. `get_epoch_fee` picks between them by
    /// epoch, so a mint with different rates on older and newer raises its own
    /// tax at a future slot with nobody signing anything — the same hazard as
    /// a live authority, arriving by the clock instead.
    #[test]
    fn guard_refuses_a_bagwork_mint_whose_two_epochs_disagree() {
        let mint = Pubkey::new_unique();
        let mut fee = bagwork_fee(&mint, 100);
        fee.newer = (300, u64::MAX);
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(fee),
        );
        assert_eq!(code(guard_at(&spl_token_2022::ID, &mint, &mut b)), Some(FEE));
    }

    /// `maximum_fee` uncapped. A capped maximum makes the tax a flat skim
    /// above the cap instead of a proportional rate, which is not the
    /// mechanism sigma-bagwork's `initialize` accepts and not what the
    /// accumulator's arithmetic assumes.
    #[test]
    fn guard_refuses_a_bagwork_mint_whose_maximum_fee_is_capped() {
        let mint = Pubkey::new_unique();
        let mut fee = bagwork_fee(&mint, 100);
        fee.older = (100, 1_000_000);
        fee.newer = (100, 1_000_000);
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(fee),
        );
        assert_eq!(code(guard_at(&spl_token_2022::ID, &mint, &mut b)), Some(FEE));
    }

    /// The withheld tax must be collectable only by the launch's own config
    /// PDA. Two misses: a wallet, and the RIGHT PDA derived for a DIFFERENT
    /// mint — which is the one a copy-paste launch script would produce.
    #[test]
    fn guard_refuses_a_bagwork_mint_whose_withdraw_authority_is_wrong() {
        let mint = Pubkey::new_unique();
        let mut to_wallet = bagwork_fee(&mint, 100);
        to_wallet.withdraw_authority = Some(Pubkey::new_unique());
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(to_wallet),
        );
        assert_eq!(code(guard_at(&spl_token_2022::ID, &mint, &mut b)), Some(FEE));

        let other = bagwork_fee(&Pubkey::new_unique(), 100);
        let mut b = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(other),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut b)),
            Some(FEE),
            "another launch's config PDA collects nothing for this one"
        );
    }

    /// The hook half of the pair: Bagwork's fee config with a live hook
    /// authority, and with somebody else's hook program.
    #[test]
    fn guard_refuses_a_bagwork_fee_config_behind_the_wrong_hook() {
        let mint = Pubkey::new_unique();
        let mut live = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((BAGWORK_PROGRAM_ID, Some(Pubkey::new_unique()))),
            Some(bagwork_fee(&mint, 100)),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut live)),
            Some(FEE),
            "a repointable hook unmakes the pair, and the fee arm is reached first"
        );
        let mut foreign = mint_buf_with_fee(
            &[ExtensionType::TransferFeeConfig, ExtensionType::TransferHook],
            Some((Pubkey::new_unique(), None)),
            Some(bagwork_fee(&mint, 100)),
        );
        assert_eq!(code(guard_at(&spl_token_2022::ID, &mint, &mut foreign)), Some(FEE));
    }

    /// The Bagwork HOOK on its own, with no fee config: refused. Pairing runs
    /// in both directions. sigma-bagwork's accumulator is funded by the
    /// withheld tax, so a hooked mint with no fee is a hook that will refuse
    /// and throttle transfers while crediting reflections nothing ever funds.
    #[test]
    fn guard_refuses_the_bagwork_hook_without_its_fee_config() {
        let mint = Pubkey::new_unique();
        let mut b = mint_buf(&[ExtensionType::TransferHook], Some((BAGWORK_PROGRAM_ID, None)));
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut b)),
            Some(HOOK),
            "paper-hands and Gold are admitted alone; Bagwork is not"
        );
    }

    /// THE QUOTE PATH IS NOT WIDENED. The same mint the admission test above
    /// accepts as a pool token is refused as a quote asset — the quote mint is
    /// creator-chosen with no allowlist, and the measured reserve writes that
    /// make a taxed pool token safe cover the token legs, not the quote vault.
    #[test]
    fn guard_refuses_the_bagwork_shape_on_the_quote_mint() {
        let mint = Pubkey::new_unique();
        let exts = [ExtensionType::TransferFeeConfig, ExtensionType::TransferHook];
        let hook = Some((BAGWORK_PROGRAM_ID, None));
        let fee = Some(bagwork_fee(&mint, 100));
        let mut as_pool_token = mint_buf_with_fee(&exts, hook, fee);
        assert!(guard_at(&spl_token_2022::ID, &mint, &mut as_pool_token).is_ok());
        let mut as_quote = mint_buf_with_fee(&exts, hook, fee);
        assert_eq!(
            code(guard_quote(&spl_token_2022::ID, &mint, &mut as_quote)),
            Some(FEE),
            "admitted as a pool token, refused as a quote asset — the same bytes"
        );
    }

    /// EXACTLY two extensions. A third one beside the admitted pair is a mint
    /// this program has never reasoned about, and a Bagwork mint never has
    /// one. `PermanentDelegate` is the sharpest case available: it is admitted
    /// on its own (asserted below, so this test cannot be read as narrowing
    /// it), and a permanent delegate can move the pool's tokens out of the
    /// pool's own vault — which the measured reserve writes do NOT see, since
    /// they only bracket this program's own transfers.
    #[test]
    fn guard_refuses_the_bagwork_shape_with_a_third_extension() {
        let mint = Pubkey::new_unique();
        let mut b = mint_buf_with_fee(
            &[
                ExtensionType::TransferFeeConfig,
                ExtensionType::TransferHook,
                ExtensionType::PermanentDelegate,
            ],
            Some((BAGWORK_PROGRAM_ID, None)),
            Some(bagwork_fee(&mint, 100)),
        );
        assert_eq!(
            code(guard_at(&spl_token_2022::ID, &mint, &mut b)),
            Some(FEE),
            "the pair is admitted as a set of two, not as two things that are present"
        );
    }

    /// The `_ => {}` arm is UNCHANGED, which the test above must not be
    /// allowed to obscure. Permanent-delegate on its own still passes, on both
    /// paths — 2026-11-01 (review M-2): on the QUOTE path only while the
    /// delegate is ZEROED, as this fixture's is; a set delegate on a quote mint
    /// is now refused, see `quote_mint_issuer_powers_are_refused` below — the founder's 2026-09-21 decision, and the reason the
    /// tokenized-equity class (STRCx carries permanent-delegate and pausable)
    /// can graduate and be quoted against at all. The exact-set clause is
    /// scoped to the Bagwork admission and reaches nothing else.
    #[test]
    fn widening_for_bagwork_did_not_narrow_the_permissive_arm() {
        let mint = Pubkey::new_unique();
        let mut b = mint_buf(&[ExtensionType::PermanentDelegate], None);
        assert!(guard_at(&spl_token_2022::ID, &mint, &mut b).is_ok());
        let mut q = mint_buf(&[ExtensionType::PermanentDelegate], None);
        assert!(
            guard_quote(&spl_token_2022::ID, &mint, &mut q).is_ok(),
            "a stock-paired quote asset is still quotable"
        );
    }

    /// Review M-2: issuer powers on the QUOTE mint are refused; the POOL TOKEN
    /// path is untouched (tokenized-equity decision).
    #[test]
    fn quote_mint_issuer_powers_are_refused() {
        use anchor_spl::token_interface::spl_token_2022::extension::permanent_delegate::PermanentDelegate;
        const AUTH: u32 = 6000 + DexError::QuoteMintHasAuthority as u32;
        let set_base = |buf: &mut Vec<u8>, mint_auth: bool, freeze: bool| {
            let mut st = StateWithExtensionsMut::<Mint2022>::unpack(buf).unwrap();
            let mut b = bare_mint();
            if mint_auth { b.mint_authority = COption::Some(Pubkey::new_unique()); }
            if freeze { b.freeze_authority = COption::Some(Pubkey::new_unique()); }
            st.base = b;
            st.pack_base();
        };
        // Freeze authority on a Token-2022 quote mint.
        let mint = Pubkey::new_unique();
        let mut q = mint_buf(&[], None);
        set_base(&mut q, false, true);
        assert_eq!(code(guard_quote(&spl_token_2022::ID, &mint, &mut q)), Some(AUTH));
        let mut p = q.clone();
        assert!(guard_at(&spl_token_2022::ID, &mint, &mut p).is_ok(), "pool path unchanged");
        // Mint authority.
        let mut q = mint_buf(&[], None);
        set_base(&mut q, true, false);
        assert_eq!(code(guard_quote(&spl_token_2022::ID, &mint, &mut q)), Some(AUTH));
        // A LEGACY SPL quote mint with a freeze authority (USDC's shape) — it
        // used to return early.
        let mut legacy = vec![0u8; Mint2022::LEN];
        let mut b = bare_mint();
        b.freeze_authority = COption::Some(Pubkey::new_unique());
        Mint2022::pack(b, &mut legacy).unwrap();
        assert_eq!(code(guard_quote(&anchor_spl::token::ID, &mint, &mut legacy)), Some(AUTH));
        let mut clean = vec![0u8; Mint2022::LEN];
        Mint2022::pack(bare_mint(), &mut clean).unwrap();
        assert!(guard_quote(&anchor_spl::token::ID, &mint, &mut clean).is_ok());
        // A SET permanent delegate.
        let mut q = mint_buf(&[ExtensionType::PermanentDelegate], None);
        {
            let mut st = StateWithExtensionsMut::<Mint2022>::unpack(&mut q).unwrap();
            let d = st.get_extension_mut::<PermanentDelegate>().unwrap();
            d.delegate = Some(Pubkey::new_unique()).try_into().unwrap();
        }
        let mut p = q.clone();
        assert_eq!(code(guard_quote(&spl_token_2022::ID, &mint, &mut q)), Some(AUTH));
        assert!(guard_at(&spl_token_2022::ID, &mint, &mut p).is_ok(), "pool path unchanged");
    }

    #[test]
    fn quote_mint_has_authority_is_appended() {
        assert_eq!(6000 + DexError::SplitMissing as u32, 6028);
        assert_eq!(6000 + DexError::QuoteMintHasAuthority as u32, 6029);
    }

    /// The marketing and Gold hooks keep working on BOTH paths, which is the
    /// regression the Bagwork branch's own guard would have shipped: its hook
    /// arm admitted Bagwork and nothing else, so every paper-hands and every
    /// sigma-gold mint — both live on devnet — would have been refused
    /// `MintHasTransferHook` on `seed_pool`, a one-shot path, with the market
    /// already finalized.
    #[test]
    fn widening_for_bagwork_did_not_un_admit_paperhands_or_gold() {
        for pid in [PAPERHANDS_PROGRAM_ID, GOLD_PROGRAM_ID] {
            let mint = Pubkey::new_unique();
            let mut b = mint_buf(&[ExtensionType::TransferHook], Some((pid, None)));
            assert!(
                guard_at(&spl_token_2022::ID, &mint, &mut b).is_ok(),
                "{pid} is still admitted as a pool token"
            );
            let mut q = mint_buf(&[ExtensionType::TransferHook], Some((pid, None)));
            assert!(
                guard_quote(&spl_token_2022::ID, &mint, &mut q).is_ok(),
                "{pid} is still admitted as a quote mint"
            );
        }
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

    /* ── The launch team wallet on the AMM — spec §1.6 D8 ─────────────────── */

    #[test]
    fn launch_referral_discriminator_is_anchors() {
        let h = anchor_lang::solana_program::hash::hash(b"account:LaunchReferral");
        assert_eq!(&h.to_bytes()[..8], &LAUNCH_REFERRAL_DISCRIMINATOR);
    }

    /// A `LaunchReferral` buffer in sigma-launchpad/src/state.rs's field order.
    /// The DEX reads this account BY OFFSET (it cannot depend on the launchpad
    /// crate — the launchpad depends on it), so the offsets must land on the
    /// right bytes or a team wallet is read out of the wrong 32.
    fn launch_referral_buf(mint: &Pubkey, wallet: &Pubkey, bump: u8) -> Vec<u8> {
        let mut b = Vec::with_capacity(LAUNCH_REFERRAL_LEN);
        b.extend_from_slice(&LAUNCH_REFERRAL_DISCRIMINATOR); // 0..8
        b.extend_from_slice(&mint.to_bytes()); // 8..40   mint
        b.extend_from_slice(&wallet.to_bytes()); // 40..72  wallet
        b.push(bump); // 72
        assert_eq!(b.len(), LAUNCH_REFERRAL_LEN);
        b
    }

    /// The canonical ["referral", mint] address under the PINNED launchpad id.
    fn referral_pda(mint: &Pubkey) -> (Pubkey, u8) {
        Pubkey::find_program_address(&[LAUNCHPAD_REFERRAL_SEED, mint.as_ref()], &LAUNCHPAD_PROGRAM_ID)
    }

    #[test]
    fn read_launch_referral_by_offset() {
        let mint = Pubkey::new_unique();
        let wallet = Pubkey::new_unique();
        let (key, bump) = referral_pda(&mint);
        let mut lamports = 1u64;

        let mut buf = launch_referral_buf(&mint, &wallet, bump);
        let ai = AccountInfo::new(&key, false, false, &mut lamports, &mut buf, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            read_launch_referral(&ai, &mint).unwrap(),
            Some((wallet, bump)),
            "the wallet comes out of bytes 40..72 and the bump out of 72"
        );
        assert_eq!(
            read_launch_referral(&ai, &Pubkey::new_unique()).unwrap(),
            None,
            "another launch's referral is not ours — the stored mint is checked"
        );

        let mut foreign = launch_referral_buf(&mint, &wallet, bump);
        let other_owner = Pubkey::new_unique();
        let ai2 = AccountInfo::new(&key, false, false, &mut lamports, &mut foreign, &other_owner, false, 0);
        assert_eq!(
            read_launch_referral(&ai2, &mint).unwrap(),
            None,
            "only the launchpad program can have written it"
        );

        let mut wrong_disc = launch_referral_buf(&mint, &wallet, bump);
        wrong_disc[0] ^= 1;
        let ai3 = AccountInfo::new(&key, false, false, &mut lamports, &mut wrong_disc, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            read_launch_referral(&ai3, &mint).unwrap(),
            None,
            "a Market, Contribution or QuoteConfig is launchpad-owned too and must not decode as one"
        );

        let mut short = launch_referral_buf(&mint, &wallet, bump);
        short.truncate(LAUNCH_REFERRAL_LEN - 1);
        let ai4 = AccountInfo::new(&key, false, false, &mut lamports, &mut short, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(read_launch_referral(&ai4, &mint).unwrap(), None, "a truncated buffer is refused, not read short");
    }

    /// Every branch of the D8 rule, assembled out of real `AccountInfo`s so the
    /// seeds check and the owner guards are exercised and not merely described.
    ///
    /// `nominee` is what the caller put in the `referrer` slot. On a Sigma
    /// market it must make NO difference to who is honoured — that is the whole
    /// residual being closed — so every case below states the outcome for the
    /// nominee the attacker would choose.
    #[test]
    fn sigma_market_honours_only_the_recorded_team_wallet() {
        let mint = Pubkey::new_unique();
        let team = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let attacker = Pubkey::new_unique();
        let (pda, bump) = referral_pda(&mint);

        let mut cfg_data = launch_referral_buf(&mint, &team, bump);
        let mut cfg_lam = 1u64;
        let cfg = AccountInfo::new(&pda, false, false, &mut cfg_lam, &mut cfg_data, &LAUNCHPAD_PROGRAM_ID, false, 0);

        // Review 2026-11-01: a Sigma SOL pool pays the recorded wallet's DEX
        // fee vault, so the "team account" on the wire is ["fee_vault", team].
        let team_vault = dex_fee_vault_address(&team);
        let mut team_data: Vec<u8> = vec![];
        let mut team_lam = 2_000_000u64;
        let team_ai = AccountInfo::new(&team_vault, false, true, &mut team_lam, &mut team_data, &system_program::ID, false, 0);

        let mut atk_data: Vec<u8> = vec![];
        let mut atk_lam = 2_000_000u64;
        let atk_ai = AccountInfo::new(&attacker, false, true, &mut atk_lam, &mut atk_data, &system_program::ID, false, 0);
        let atk_nominee = UncheckedAccount::try_from(&atk_ai);

        // ── config + the team vault present, NO nominee → the team vault ──
        let remaining = [cfg.clone(), team_ai.clone()];
        let r = resolve_referral(true, false, &mint, &trader, None, &remaining).unwrap();
        assert_eq!(r.kind, Referrer::Payable);
        assert!(r.via_vault);
        assert_eq!(r.wallet, Some(team));
        assert_eq!(*r.dest.unwrap().key, team_vault, "the wallet the launch recorded, via its vault");
        // A QUOTE pool needs no account for the wallet at all: the leg is an
        // SPL transfer checked against the wallet KEY.
        let r = resolve_referral(true, true, &mint, &trader, None, std::slice::from_ref(&cfg)).unwrap();
        assert_eq!((r.kind, r.wallet, r.dest.is_none()), (Referrer::Payable, Some(team), true));

        // ── THE RESIDUAL: the caller nominates THEIR OWN wallet and the team
        //    wallet is still the one paid. Before this change the nominee won.
        let r = resolve_referral(true, false, &mint, &trader, Some(&atk_nominee), &remaining).unwrap();
        assert_eq!(r.kind, Referrer::Payable);
        assert_eq!(
            *r.dest.unwrap().key, team_vault,
            "a caller-supplied referrer must NOT be able to point the creator's 10 bps at itself"
        );

        // ── the team wallet arrives in the `referrer` SLOT rather than the
        //    remaining accounts — the same wallet, so the same outcome.
        let team_nominee = UncheckedAccount::try_from(&team_ai);
        let only_cfg = [cfg.clone()];
        let r = resolve_referral(true, false, &mint, &trader, Some(&team_nominee), &only_cfg).unwrap();
        assert_eq!(r.kind, Referrer::Payable);
        assert_eq!(*r.dest.unwrap().key, team_vault, "where the account rides cannot change who is paid");

        // ── HALF-PRESENT: the config rides along but the wallet's own account
        //    does not, so the leg cannot be paid. It folds to the CREATOR —
        //    never to the caller and never to House — so withholding the
        //    destination cannot let a caller keep the slice.
        let r = resolve_referral(true, false, &mint, &trader, Some(&atk_nominee), &only_cfg).unwrap();
        assert_eq!(r.kind, Referrer::None);
        assert!(r.dest.is_none(), "nothing to pay, so nothing is paid");

        // ── the trader IS the recorded team wallet: paid, not folded. The
        //    creator chose them, one-shot, out of the creator's own leg.
        let r = resolve_referral(true, false, &mint, &team, None, &remaining).unwrap();
        assert_eq!(r.kind, Referrer::Payable);
        assert_eq!(*r.dest.unwrap().key, team_vault, "a partner trading their own token is still the partner");
    }

    #[test]
    fn sigma_market_with_no_launch_referral_ignores_the_nominee() {
        let mint = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let attacker = Pubkey::new_unique();

        let mut atk_data: Vec<u8> = vec![];
        let mut atk_lam = 2_000_000u64;
        let atk_ai = AccountInfo::new(&attacker, false, true, &mut atk_lam, &mut atk_data, &system_program::ID, false, 0);
        let nominee = UncheckedAccount::try_from(&atk_ai);

        // No `LaunchReferral` for this mint anywhere in the accounts. The
        // creator delegated nothing, so they keep their full leg and the
        // caller's word changes nothing at all.
        for remaining in [vec![], vec![atk_ai.clone()]] {
            let r = resolve_referral(true, false, &mint, &trader, Some(&nominee), &remaining).unwrap();
            assert_eq!(r.kind, Referrer::None, "an unreferred Sigma market honours nobody");
            assert!(r.dest.is_none());
        }
        let r = resolve_referral(true, false, &mint, &trader, None, &[]).unwrap();
        assert_eq!(r.kind, Referrer::None);
    }

    #[test]
    fn a_recorded_wallet_assigned_away_still_gets_paid_through_its_vault() {
        // Review 2026-11-01 (DEX H-2). This used to be
        // `a_recorded_wallet_that_is_not_system_owned_folds_to_the_creator`:
        // the WALLET had to be System-owned, so re-assigning it silently moved
        // the partner's slice. Now the wallet account is not on the wire at
        // all — a program-owned account at the wallet's own key is ignored, and
        // the vault (which only this program could ever re-assign) is paid.
        let mint = Pubkey::new_unique();
        let team = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let (pda, bump) = referral_pda(&mint);

        let mut cfg_data = launch_referral_buf(&mint, &team, bump);
        let mut cfg_lam = 1u64;
        let cfg = AccountInfo::new(&pda, false, false, &mut cfg_lam, &mut cfg_data, &LAUNCHPAD_PROGRAM_ID, false, 0);

        let mut w_data: Vec<u8> = vec![0u8; 8];
        let mut w_lam = 2_000_000u64;
        let not_system = Pubkey::new_unique();
        let wallet_ai = AccountInfo::new(&team, false, true, &mut w_lam, &mut w_data, &not_system, false, 0);
        let vault = dex_fee_vault_address(&team);
        let mut v_data: Vec<u8> = vec![];
        let mut v_lam = 0u64;
        let vault_ai = AccountInfo::new(&vault, false, true, &mut v_lam, &mut v_data, &system_program::ID, false, 0);

        let r = resolve_referral(true, false, &mint, &trader, None, &[cfg.clone(), wallet_ai.clone(), vault_ai]).unwrap();
        assert_eq!(r.kind, Referrer::Payable, "the wallet's owner no longer matters");
        assert_eq!(*r.dest.unwrap().key, vault);
        // The wallet alone (old clients) → the vault is missing → folds to the creator.
        let r = resolve_referral(true, false, &mint, &trader, None, &[cfg, wallet_ai]).unwrap();
        assert_eq!(r.kind, Referrer::None);
    }

    #[test]
    fn a_read_only_destination_folds_instead_of_reverting_the_swap() {
        // `Swap::referrer` is `#[account(mut)]`, so this could not happen while
        // the destination only ever came through that slot. It can now arrive
        // in the REMAINING accounts, which carry no constraints — and paying an
        // unwritable account fails inside the system program, taking the whole
        // swap with it. Folding keeps the rule the enum exists for, and costs
        // the caller rather than paying them: the slice goes to the creator.
        let mint = Pubkey::new_unique();
        let team = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let (pda, bump) = referral_pda(&mint);

        let mut cfg_data = launch_referral_buf(&mint, &team, bump);
        let mut cfg_lam = 1u64;
        let cfg = AccountInfo::new(&pda, false, false, &mut cfg_lam, &mut cfg_data, &LAUNCHPAD_PROGRAM_ID, false, 0);

        let mut team_data: Vec<u8> = vec![];
        let mut team_lam = 2_000_000u64;
        // is_writable = false — the only difference from the payable case.
        let team_vault = dex_fee_vault_address(&team);
        let team_ai = AccountInfo::new(&team_vault, false, false, &mut team_lam, &mut team_data, &system_program::ID, false, 0);

        let remaining = [cfg, team_ai];
        let r = resolve_referral(true, false, &mint, &trader, None, &remaining).unwrap();
        assert_eq!(r.kind, Referrer::None, "not payable, so the creator keeps the slice");
        assert!(r.dest.is_none(), "and no destination is handed to pay_from_user");
    }

    #[test]
    fn a_launch_referral_at_a_non_canonical_address_is_refused() {
        // A launchpad-owned buffer with the right discriminator and the right
        // stored mint, parked at an address that is NOT ["referral", mint].
        // Owner and discriminator alone would admit it; re-deriving the seeds
        // from its own stored bump is what refuses it. A hard error, not a
        // fold: this is not a market state, it is a forgery.
        let mint = Pubkey::new_unique();
        let team = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let (_, bump) = referral_pda(&mint);
        let wrong_address = Pubkey::new_unique();

        let mut cfg_data = launch_referral_buf(&mint, &team, bump);
        let mut cfg_lam = 1u64;
        let cfg = AccountInfo::new(&wrong_address, false, false, &mut cfg_lam, &mut cfg_data, &LAUNCHPAD_PROGRAM_ID, false, 0);

        let remaining = [cfg];
        assert!(
            resolve_referral(true, false, &mint, &trader, None, &remaining).is_err(),
            "a forged config must not be able to name a team wallet"
        );
    }

    #[test]
    fn tier2_creatorless_pool_keeps_the_per_trade_referrer() {
        // THE EXCEPTION D8 HAD TO PRESERVE. A permissionless pool is created
        // with `creator == Pubkey::default()`; it is not a Sigma launch, has no
        // `LaunchReferral` and never will, and its per-trade referrer behaviour
        // is untouched. (`compute_fees` then sweeps the slice to House, because
        // there is no creator's leg for it to come out of — proven by
        // `tier2_creatorless_pool_still_sweeps_the_slice_to_house`.)
        let mint = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let partner = Pubkey::new_unique();

        let mut p_data: Vec<u8> = vec![];
        let mut p_lam = 2_000_000u64;
        let p_ai = AccountInfo::new(&partner, false, true, &mut p_lam, &mut p_data, &system_program::ID, false, 0);
        let p_nom = UncheckedAccount::try_from(&p_ai);

        let r = resolve_referral(false, false, &mint, &trader, Some(&p_nom), &[]).unwrap();
        assert_eq!(r.kind, Referrer::Payable, "a third party the caller named is still honoured here");
        assert_eq!(*r.dest.unwrap().key, partner);

        let r = resolve_referral(false, false, &mint, &trader, None, &[]).unwrap();
        assert_eq!(r.kind, Referrer::None, "omitted, as before");

        let mut s_data: Vec<u8> = vec![];
        let mut s_lam = 2_000_000u64;
        let self_ai = AccountInfo::new(&trader, false, true, &mut s_lam, &mut s_data, &system_program::ID, false, 0);
        let s_nom = UncheckedAccount::try_from(&self_ai);
        let r = resolve_referral(false, false, &mint, &trader, Some(&s_nom), &[]).unwrap();
        assert_eq!(r.kind, Referrer::SelfReferral, "self-referral is still its own fact here");

        let mut o_data: Vec<u8> = vec![0u8; 8];
        let mut o_lam = 2_000_000u64;
        let prog = Pubkey::new_unique();
        let owned_ai = AccountInfo::new(&partner, false, true, &mut o_lam, &mut o_data, &prog, false, 0);
        let o_nom = UncheckedAccount::try_from(&owned_ai);
        let r = resolve_referral(false, false, &mint, &trader, Some(&o_nom), &[]).unwrap();
        assert_eq!(r.kind, Referrer::None, "the aliasing guard is unchanged here too");
    }

    /// Someone else's `LaunchReferral` cannot be pointed at this pool. The
    /// account is genuine, canonical and launchpad-owned — for a DIFFERENT
    /// mint — so only the stored-mint check stands between it and a redirected
    /// fee leg. It is ignored (not an error): it is simply not this market's
    /// account, exactly like any other launchpad account riding along.
    #[test]
    fn another_launchs_referral_cannot_redirect_this_pools_slice() {
        let mint = Pubkey::new_unique();
        let other_mint = Pubkey::new_unique();
        let stranger = Pubkey::new_unique();
        let trader = Pubkey::new_unique();
        let (other_pda, other_bump) = referral_pda(&other_mint);

        let mut cfg_data = launch_referral_buf(&other_mint, &stranger, other_bump);
        let mut cfg_lam = 1u64;
        let cfg = AccountInfo::new(&other_pda, false, false, &mut cfg_lam, &mut cfg_data, &LAUNCHPAD_PROGRAM_ID, false, 0);

        let mut s_data: Vec<u8> = vec![];
        let mut s_lam = 2_000_000u64;
        let s_ai = AccountInfo::new(&stranger, false, true, &mut s_lam, &mut s_data, &system_program::ID, false, 0);

        let remaining = [cfg, s_ai];
        let r = resolve_referral(true, false, &mint, &trader, None, &remaining).unwrap();
        assert_eq!(r.kind, Referrer::None, "not this market's referral, so nobody is honoured");
        assert!(r.dest.is_none());
    }

    /// THE SAFETY ARGUMENT FOR OMISSION, AS ARITHMETIC.
    ///
    /// Omitting the `LaunchReferral` is how "this launch has no team wallet" is
    /// expressed — the account's existence is the entire flag — so a caller CAN
    /// force the no-referrer branch on a referred market. That is only
    /// acceptable while it cannot pay the caller more, which is what this pins.
    #[test]
    fn omitting_the_launch_referral_cannot_pay_the_caller_more() {
        const LEG: u64 = 1_000_000;
        let s = fee_split(false, true);
        let honoured = compute_fees(LEG, &s, true, Referrer::Payable, true).unwrap();
        let omitted = compute_fees(LEG, &s, true, Referrer::None, true).unwrap();

        assert_eq!(
            honoured.total, omitted.total,
            "the TRADER'S DEBIT is bps_of(leg, split.total) and no referrer state can move it — \
             if this ever differs, omitting the account becomes a discount and the omission IS an attack"
        );
        assert_eq!(omitted.house, honoured.house, "Sigma cannot tell the two apart");
        assert_eq!(omitted.lp, honoured.lp, "nor can the LPs");
        assert_eq!(
            omitted.creator,
            honoured.creator + honoured.referral,
            "the 10 bps went to the CREATOR — the leg it was carved from, and the party that chose to delegate it"
        );
        assert_eq!(omitted.referral, 0);

        // A GOLD POOL INSIDE THE CREATOR'S HOUR is the one place a referrer
        // state reaches the trader's own debit: the hour hands `gold_waived`
        // back to them. The waiver is `split.creator` (the 40 bps constant)
        // capped at `fees.creator`, NOT `fees.creator` itself — so it is the
        // same figure whether the slice folded into that leg or not, and
        // omitting the account buys the trader nothing there either. Were this
        // `fees.creator`, omission would be worth a 10 bps discount.
        assert_eq!(
            gold_hour_waiver(&honoured, LEG, &s).unwrap(),
            gold_hour_waiver(&omitted, LEG, &s).unwrap(),
            "the Gold hour must waive the creator's OWN leg, never a folded referral slice"
        );
    }

    /* ── The per-launch fee split (docs/fee-split-pivot-2026-10-11.md §6.4) ── */

    const TEAM_MISSING: u32 = 6000 + DexError::TeamWalletMissing as u32;
    const SPLIT_MISMATCH: u32 = 6000 + DexError::SplitConfigMismatch as u32;

    #[test]
    fn split_errors_are_appended_after_gold_quote_pool_unsupported() {
        // The deployed IDL ends at 6025; the pivot's two errors follow it.
        assert_eq!(6000 + DexError::GoldQuotePoolUnsupported as u32, 6025);
        assert_eq!(TEAM_MISSING, 6026);
        assert_eq!(SPLIT_MISMATCH, 6027);
    }

    #[test]
    fn launch_split_discriminator_is_anchors() {
        let h = anchor_lang::solana_program::hash::hash(b"account:LaunchSplit");
        assert_eq!(&h.to_bytes()[..8], &LAUNCH_SPLIT_DISCRIMINATOR);
    }

    /// A `LaunchSplit` buffer in the launchpad's field order (pivot §6.2):
    /// 8 disc + 32 mint + 32 team_wallet + 2 team + 2 dev + 2 holders + 1 bump.
    /// The DEX reads this account BY OFFSET (it cannot depend on the launchpad
    /// crate — the launchpad depends on it), so the offsets must land on the
    /// right bytes or a rate is read out of the wallet.
    fn launch_split_buf(mint: &Pubkey, team_wallet: &Pubkey, team: u16, dev: u16, holders: u16, bump: u8) -> Vec<u8> {
        let mut b = Vec::with_capacity(LAUNCH_SPLIT_LEN);
        b.extend_from_slice(&LAUNCH_SPLIT_DISCRIMINATOR); // 0..8
        b.extend_from_slice(&mint.to_bytes()); // 8..40   mint
        b.extend_from_slice(&team_wallet.to_bytes()); // 40..72  team_wallet
        b.extend_from_slice(&team.to_le_bytes()); // 72..74  team_bps
        b.extend_from_slice(&dev.to_le_bytes()); // 74..76  dev_bps
        b.extend_from_slice(&holders.to_le_bytes()); // 76..78  holders_bps
        b.push(bump); // 78
        assert_eq!(b.len(), LAUNCH_SPLIT_LEN);
        b
    }

    /// The canonical ["split", mint] address under the PINNED launchpad id.
    fn split_pda(mint: &Pubkey) -> (Pubkey, u8) {
        Pubkey::find_program_address(&[LAUNCHPAD_SPLIT_SEED, mint.as_ref()], &LAUNCHPAD_PROGRAM_ID)
    }

    fn split(team: u16, dev: u16, holders: u16) -> Split {
        Split { team_wallet: Pubkey::new_unique(), team_bps: team, dev_bps: dev, holders_bps: holders, bump: 255 }
    }

    #[test]
    fn launch_split_offsets_land_on_the_right_bytes() {
        let mint = Pubkey::new_unique();
        let wallet = Pubkey::new_unique();
        let buf = launch_split_buf(&mint, &wallet, 10, 20, 20, 253);
        let u16_at = |at: usize| u16::from_le_bytes([buf[at], buf[at + 1]]);
        assert_eq!(&buf[LAUNCH_SPLIT_MINT_OFFSET..LAUNCH_SPLIT_MINT_OFFSET + 32], &mint.to_bytes());
        assert_eq!(&buf[LAUNCH_SPLIT_TEAM_WALLET_OFFSET..LAUNCH_SPLIT_TEAM_WALLET_OFFSET + 32], &wallet.to_bytes());
        assert_eq!(u16_at(LAUNCH_SPLIT_TEAM_BPS_OFFSET), 10);
        assert_eq!(u16_at(LAUNCH_SPLIT_DEV_BPS_OFFSET), 20);
        assert_eq!(u16_at(LAUNCH_SPLIT_HOLDERS_BPS_OFFSET), 20);
        assert_eq!(buf[LAUNCH_SPLIT_BUMP_OFFSET], 253);
        assert_eq!(LAUNCH_SPLIT_BUMP_OFFSET + 1, LAUNCH_SPLIT_LEN, "bump is the last byte");
        assert_eq!(
            (
                LAUNCH_SPLIT_MINT_OFFSET,
                LAUNCH_SPLIT_TEAM_WALLET_OFFSET,
                LAUNCH_SPLIT_TEAM_BPS_OFFSET,
                LAUNCH_SPLIT_DEV_BPS_OFFSET,
                LAUNCH_SPLIT_HOLDERS_BPS_OFFSET,
                LAUNCH_SPLIT_BUMP_OFFSET,
                LAUNCH_SPLIT_LEN,
            ),
            (8, 40, 72, 74, 76, 78, 79),
            "the contract's layout, literally (pivot §6.2)"
        );
        assert_eq!(SPLIT_LEG_BPS, 50);
    }

    /// Through the READER, not around it: a real AccountInfo at the canonical
    /// address, owned by the launchpad, yields the split; a stranger's owner,
    /// a stranger's mint, a sibling discriminator or a short buffer yields
    /// None; a wrong bump, a non-canonical address or a bad sum is REFUSED.
    #[test]
    fn read_launch_split_by_offset_and_refuses_strangers() {
        let mint = Pubkey::new_unique();
        let wallet = Pubkey::new_unique();
        let (key, bump) = split_pda(&mint);
        let want = Split { team_wallet: wallet, team_bps: 10, dev_bps: 20, holders_bps: 20, bump };
        let mut lamports = 1u64;

        let mut buf = launch_split_buf(&mint, &wallet, 10, 20, 20, bump);
        let ai = AccountInfo::new(&key, false, false, &mut lamports, &mut buf, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(read_launch_split(&ai, &mint).unwrap(), Some(want), "every field, by offset");
        assert_eq!(
            read_launch_split(&ai, &Pubkey::new_unique()).unwrap(),
            None,
            "another launch's split is not ours — the stored mint is checked"
        );
        assert_eq!(
            find_launch_split(&mint, std::slice::from_ref(&ai)).unwrap(),
            Some(want),
            "and the address re-derives from the stored bump"
        );
        assert_eq!(find_launch_split(&mint, &[]).unwrap(), None, "no record on the wire → a legacy pool");

        let mut foreign = launch_split_buf(&mint, &wallet, 10, 20, 20, bump);
        let other_owner = Pubkey::new_unique();
        let ai2 = AccountInfo::new(&key, false, false, &mut lamports, &mut foreign, &other_owner, false, 0);
        assert_eq!(read_launch_split(&ai2, &mint).unwrap(), None, "the right bytes under the wrong owner are nobody's split");
        assert_eq!(find_launch_split(&mint, std::slice::from_ref(&ai2)).unwrap(), None);

        let mut as_referral = launch_split_buf(&mint, &wallet, 10, 20, 20, bump);
        as_referral[..8].copy_from_slice(&LAUNCH_REFERRAL_DISCRIMINATOR);
        let ai3 = AccountInfo::new(&key, false, false, &mut lamports, &mut as_referral, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            read_launch_split(&ai3, &mint).unwrap(),
            None,
            "a LaunchReferral, Market or QuoteConfig is launchpad-owned too and must not decode as a split"
        );

        let mut short = launch_split_buf(&mint, &wallet, 10, 20, 20, bump);
        short.truncate(LAUNCH_SPLIT_LEN - 1);
        let ai4 = AccountInfo::new(&key, false, false, &mut lamports, &mut short, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(read_launch_split(&ai4, &mint).unwrap(), None, "a truncated buffer is refused, not read short");

        let mut wrong_bump = launch_split_buf(&mint, &wallet, 10, 20, 20, bump.wrapping_sub(1));
        let ai5 = AccountInfo::new(&key, false, false, &mut lamports, &mut wrong_bump, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            code(find_launch_split(&mint, std::slice::from_ref(&ai5)).map(|_| ())),
            Some(SPLIT_MISMATCH),
            "a bump that does not derive to the address is refused, not skipped"
        );

        let wrong_address = Pubkey::new_unique();
        let mut parked = launch_split_buf(&mint, &wallet, 10, 20, 20, bump);
        let ai6 = AccountInfo::new(&wrong_address, false, false, &mut lamports, &mut parked, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            code(find_launch_split(&mint, std::slice::from_ref(&ai6)).map(|_| ())),
            Some(SPLIT_MISMATCH),
            "a launchpad-owned buffer at a non-canonical address is a forgery"
        );

        let mut bad_sum = launch_split_buf(&mint, &wallet, 10, 20, 30, bump);
        let ai7 = AccountInfo::new(&key, false, false, &mut lamports, &mut bad_sum, &LAUNCHPAD_PROGRAM_ID, false, 0);
        assert_eq!(
            code(find_launch_split(&mint, std::slice::from_ref(&ai7)).map(|_| ())),
            Some(SPLIT_MISMATCH),
            "three numbers that do not make a leg are never handed to the ratio arithmetic"
        );
    }

    #[test]
    fn split_carves_the_standard_tier_leg_ten_twenty_twenty_on_one_sol() {
        // 1 SOL, standard tier: the gross creator leg is 50 bps = 5_000_000
        // lamports, divided 10 / 20 / 20 of 50.
        let tier = fee_split(false, true);
        let s = split(10, 20, 20);
        let leg = 1_000_000_000u64;
        let mut f = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, leg, &tier, &s).unwrap();
        assert_eq!(c, SplitCuts { team: 1_000_000, dev: 2_000_000, holders: 2_000_000 });
        assert_eq!(f.creator, 2_000_000, "SwapEvent.creator_fee reports the DEV cut");
        assert_eq!(f.referral, 1_000_000, "SwapEvent.referral_fee reports the TEAM cut");
        assert_eq!(f.house, 6_000_000, "Sigma's 60 bps, untouched by the split");
        assert_eq!(f.lp, 2_000_000, "the LPs' 20 bps, untouched by the split");
        assert_eq!(f.total, 13_000_000, "the trader pays 1.30% either way");
        assert_eq!(f.creator + f.referral + c.holders + f.house + f.lp, f.total);
    }

    #[test]
    fn split_carves_the_large_tier_leg_as_a_ratio_of_its_five_bps() {
        // Above $15M the gross creator leg is 5 bps (5 + 0), not 50: 1 SOL →
        // 500_000 lamports, divided 10 / 20 / 20 of 50. Were the ratio applied
        // as bps of the trade it would take 50 bps out of a 30-bps total.
        let tier = fee_split(true, true);
        let s = split(10, 20, 20);
        let leg = 1_000_000_000u64;
        let mut f = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, leg, &tier, &s).unwrap();
        assert_eq!(c, SplitCuts { team: 100_000, dev: 200_000, holders: 200_000 });
        assert_eq!(c.team + c.dev + c.holders, 500_000, "5 bps of 1 SOL");
        assert_eq!(f.house, 500_000);
        assert_eq!(f.lp, 2_000_000);
        assert_eq!(f.total, 3_000_000);
        assert_eq!(f.creator + f.referral + c.holders + f.house + f.lp, f.total);
    }

    #[test]
    fn split_dust_goes_to_the_dev_when_the_large_tier_leg_floors() {
        let tier = fee_split(true, true);
        let s = split(10, 20, 20);
        // 4_000 lamports at 5 bps: gross 2 → team 2×10/50 = 0, holders 2×20/50
        // = 0, and the 2 lamports that were charged go to the dev.
        let mut f = compute_fees(4_000, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, 4_000, &tier, &s).unwrap();
        assert_eq!(c, SplitCuts { team: 0, dev: 2, holders: 0 });
        assert_eq!((f.creator, f.referral), (2, 0));
        // 10_000: gross 5 → team 1, holders 2, dev 2 (5 − 1 − 2).
        let mut f = compute_fees(10_000, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, 10_000, &tier, &s).unwrap();
        assert_eq!(c, SplitCuts { team: 1, dev: 2, holders: 2 });
        // A launch with dev_bps == 0 still receives the dust: 10 / 0 / 40 on a
        // gross of 7 → team 1 (1.4), holders 5 (5.6), dev 1 — the lamport
        // neither floor took.
        let s0 = split(10, 0, 40);
        let mut f = compute_fees(14_000, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, 14_000, &tier, &s0).unwrap();
        assert_eq!(c, SplitCuts { team: 1, dev: 1, holders: 5 });
        // Zeros are allowed (O8) and read as zeros: 0 / 50 / 0 is the plain
        // creator, 0 / 0 / 50 the pure holders launch.
        let mut f = compute_fees(1_000_000, &tier, true, Referrer::None, true).unwrap();
        assert_eq!(apply_split(&mut f, 1_000_000, &tier, &split(0, 50, 0)).unwrap(), SplitCuts { team: 0, dev: 500, holders: 0 });
        let mut f = compute_fees(1_000_000, &tier, true, Referrer::None, true).unwrap();
        assert_eq!(apply_split(&mut f, 1_000_000, &tier, &split(0, 0, 50)).unwrap(), SplitCuts { team: 0, dev: 0, holders: 500 });
    }

    #[test]
    fn split_invariants_hold_across_amounts_tiers_and_ratios() {
        // Swept the way `rounding_remainder_goes_to_lp_and_invariant_holds`
        // sweeps the legacy split: the three cuts sum to the gross leg, the
        // five figures sum to the trader's debit, House is its own constant,
        // and the trader's debit is identical to the legacy path on the same
        // leg. `lp` may sit ONE lamport below the legacy figure: the contract
        // floors the combined 50 bps once where the legacy path floors 40 and
        // 10 separately, and the LP absorbs that as it absorbs every remainder.
        let ratios = [(10, 20, 20), (0, 50, 0), (50, 0, 0), (0, 0, 50), (25, 25, 0), (1, 1, 48), (0, 25, 25)];
        for amount in [1u64, 7, 199, 250, 333, 999, 1_999, 12_345, 1_000_001, 999_999_999, 1_000_000_000] {
            for large in [false, true] {
                let tier = fee_split(large, true);
                let gross = bps_of(amount, tier.creator + tier.referral).unwrap();
                for (t, d, h) in ratios {
                    let s = split(t, d, h);
                    for rk in [Referrer::Payable, Referrer::None] {
                        let mut f = compute_fees(amount, &tier, true, rk, true).unwrap();
                        let c = apply_split(&mut f, amount, &tier, &s).unwrap();
                        let tag = format!("amount={amount} large={large} ratio={t}/{d}/{h} {rk:?}");
                        assert_eq!(c.team + c.dev + c.holders, gross, "{tag}: the cuts make the gross leg");
                        assert_eq!(f.creator + f.referral + c.holders + f.house + f.lp, f.total, "{tag}: five shares sum to total");
                        assert_eq!(f.total, trade_fee_total(amount, tier.total, true).unwrap(), "{tag}: the trader's debit");
                        assert_eq!(f.house, bps_of(amount, tier.house).unwrap(), "{tag}: House is its own constant");
                        assert_eq!((f.creator, f.referral), (c.dev, c.team), "{tag}: dev rides as creator, team as referral");
                        if t == 0 {
                            assert_eq!(c.team, 0, "{tag}");
                        }
                        if h == 0 {
                            assert_eq!(c.holders, 0, "{tag}");
                        }
                        let legacy = compute_fees(amount, &tier, true, rk, true).unwrap();
                        assert_eq!(legacy.total, f.total, "{tag}: a split cannot change what a trade costs");
                        assert_eq!(legacy.house, f.house, "{tag}: nor what Sigma receives");
                        assert!(legacy.lp >= f.lp && legacy.lp - f.lp <= 1, "{tag}: lp within the one-lamport gross rounding");
                    }
                }
            }
        }
    }

    #[test]
    fn the_hour_waives_the_holders_cut_only_on_a_split_pool() {
        let tier = fee_split(false, true);
        let s = split(10, 20, 20);
        let leg = 1_000_000_000u64;
        let t0: i64 = 1_700_000_000;
        let day_start = t0 - (t0 % 86_400);
        let nine = day_start + 9 * 3_600;
        let mut f = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
        let c = apply_split(&mut f, leg, &tier, &s).unwrap();

        // Inside the hour: the holders cut, and only that — team and dev
        // stay exactly what the ratio gave them (O4: Gold waives what Gold
        // receives).
        let w = waived_in_hour(Some(&c), Some(9), nine, &f, leg, &tier, false).unwrap();
        assert_eq!(w, c.holders);
        assert_eq!(w, 2_000_000);
        assert_eq!(f.creator, 2_000_000, "the dev is paid in the hour");
        assert_eq!(f.referral, 1_000_000, "the team is paid in the hour");
        assert_eq!(f.house, 6_000_000, "Sigma's leg is never the hour's to waive");
        assert_eq!(c.holders - w, 0, "nothing reaches the vault in the hour");
        // Outside the hour, with no Gold route, and with hour 255 ("no hour"):
        // nothing.
        assert_eq!(waived_in_hour(Some(&c), Some(9), nine + 3_600, &f, leg, &tier, false).unwrap(), 0);
        assert_eq!(waived_in_hour(Some(&c), Some(9), nine - 1, &f, leg, &tier, false).unwrap(), 0);
        assert_eq!(waived_in_hour(Some(&c), None, nine, &f, leg, &tier, false).unwrap(), 0);
        assert_eq!(waived_in_hour(Some(&c), Some(255), nine, &f, leg, &tier, false).unwrap(), 0);
        // holders_bps == 0: the hour has nothing to waive even if it fires.
        let s0 = split(10, 40, 0);
        let mut f0 = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
        let c0 = apply_split(&mut f0, leg, &tier, &s0).unwrap();
        assert_eq!(c0.holders, 0);
        assert_eq!(waived_in_hour(Some(&c0), Some(9), nine, &f0, leg, &tier, false).unwrap(), 0);
        assert_eq!((f0.creator, f0.referral), (4_000_000, 1_000_000));

        // LEGACY Gold pool: `gold_hour_waiver` of the post-fold fees, in
        // every referrer state, byte for byte — the own-leg rule the test
        // `gold_hour_waives_the_creators_own_leg_only` pins.
        for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
            let lf = compute_fees(leg, &tier, true, rk, true).unwrap();
            let in_hour = waived_in_hour(None, Some(9), nine, &lf, leg, &tier, false).unwrap();
            assert_eq!(in_hour, gold_hour_waiver(&lf, leg, &tier).unwrap(), "{rk:?}");
            assert_eq!(in_hour, 4_000_000, "{rk:?}: STD_CREATOR_FEE_BPS of the leg");
            assert_eq!(waived_in_hour(None, Some(9), nine + 3_600, &lf, leg, &tier, false).unwrap(), 0, "{rk:?}");
            assert_eq!(waived_in_hour(None, None, nine, &lf, leg, &tier, false).unwrap(), 0, "{rk:?}: not a Gold pool");
        }
        // Legacy with no creator: swept to House, nothing to waive.
        let nc = compute_fees(leg, &tier, false, Referrer::None, true).unwrap();
        assert_eq!(waived_in_hour(None, Some(9), nine, &nc, leg, &tier, false).unwrap(), 0);
    }

    #[test]
    fn the_rent_fold_treats_dev_as_the_creator_leg_and_team_as_the_referral_leg() {
        // On a 1_000_000-lamport leg the gross is 5_000: team 1_000, dev
        // 2_000, holders 2_000. The fold runs on `fees` AFTER `apply_split`,
        // so it sees dev where it expects the creator leg and team where it
        // expects the referral leg — and never touches holders, which go to a
        // rent-exempt vault.
        let tier = fee_split(false, true);
        let s = split(10, 20, 20);
        let leg = 1_000_000u64;
        let carve = || {
            let mut f = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
            let c = apply_split(&mut f, leg, &tier, &s).unwrap();
            (f, c)
        };
        let check = |f: &FeeAmounts, c: &SplitCuts| {
            assert_eq!(c.holders, 2_000, "holders are never folded");
            assert_eq!(f.lp, 2_000, "LP never touched");
            assert_eq!(f.creator + f.referral + c.holders + f.house + f.lp, f.total);
        };

        let (mut f, c) = carve();
        fold_sub_rent_fees(&mut f, Some(1_000_000_000), Some(1_000_000_000), TEST_RENT_MIN).unwrap();
        assert_eq!((f.creator, f.referral, f.house), (2_000, 1_000, 6_000), "both funded → nothing folds");
        check(&f, &c);

        let (mut f, c) = carve();
        fold_sub_rent_fees(&mut f, Some(0), Some(1_000_000_000), TEST_RENT_MIN).unwrap();
        assert_eq!((f.creator, f.referral, f.house), (0, 1_000, 8_000), "an unfunded creator: the dev cut folds to House");
        check(&f, &c);

        let (mut f, c) = carve();
        fold_sub_rent_fees(&mut f, Some(1_000_000_000), Some(0), TEST_RENT_MIN).unwrap();
        assert_eq!((f.creator, f.referral, f.house), (2_000, 0, 7_000), "an unfunded team wallet: the team cut folds to House");
        check(&f, &c);

        let (mut f, c) = carve();
        fold_sub_rent_fees(&mut f, Some(0), Some(0), TEST_RENT_MIN).unwrap();
        assert_eq!((f.creator, f.referral, f.house), (0, 0, 9_000), "both unfunded → both fold; holders still 2_000");
        check(&f, &c);

        // A quote pool asks neither question (None, None) — nothing folds.
        let (mut f, c) = carve();
        fold_sub_rent_fees(&mut f, None, None, TEST_RENT_MIN).unwrap();
        assert_eq!((f.creator, f.referral, f.house), (2_000, 1_000, 6_000));
        check(&f, &c);
    }

    /// O2, assembled out of real `AccountInfo`s — after review 2026-11-01:
    /// the team cut is paid to the recorded wallet's ["fee_vault", team] PDA
    /// wherever it rides, a nominee that is anyone else is ignored, and a vault
    /// that is not on the wire REFUSES the trade (FeeVaultMissing) rather than
    /// folding. THE WALLET'S OWN ACCOUNT, AND ITS OWNER, NO LONGER MATTER —
    /// which is the freeze this closes.
    #[test]
    fn a_split_pool_pays_the_recorded_team_wallets_vault_or_refuses_the_trade() {
        const VAULT_MISSING: u32 = 6000 + DexError::FeeVaultMissing as u32;
        let team = Pubkey::new_unique();
        let attacker = Pubkey::new_unique();
        let s = Split { team_wallet: team, team_bps: 10, dev_bps: 20, holders_bps: 20, bump: 255 };
        let vault = dex_fee_vault_address(&team);

        let mut v_data: Vec<u8> = vec![];
        let mut v_lam = 0u64;
        let vault_ai = AccountInfo::new(&vault, false, true, &mut v_lam, &mut v_data, &system_program::ID, false, 0);
        let vault_nominee = UncheckedAccount::try_from(&vault_ai);
        let mut atk_data: Vec<u8> = vec![];
        let mut atk_lam = 2_000_000u64;
        let atk_ai = AccountInfo::new(&attacker, false, true, &mut atk_lam, &mut atk_data, &system_program::ID, false, 0);
        let atk_nominee = UncheckedAccount::try_from(&atk_ai);
        // THE FREEZE: the team wallet re-assigned to some program. Irrelevant now.
        let mut w_data: Vec<u8> = vec![0u8; 8];
        let mut w_lam = 2_000_000u64;
        let assigned = Pubkey::new_unique();
        let wallet_ai = AccountInfo::new(&team, false, true, &mut w_lam, &mut w_data, &assigned, false, 0);

        let r = resolve_split_team(&s, false, None, &[wallet_ai.clone(), vault_ai.clone()]).unwrap();
        assert_eq!(r.kind, Referrer::Payable);
        assert!(r.via_vault);
        assert_eq!(*r.dest.unwrap().key, vault, "an assigned-away team wallet cannot stop the trade");
        let r = resolve_split_team(&s, false, Some(&vault_nominee), &[]).unwrap();
        assert_eq!(*r.dest.unwrap().key, vault, "the vault may ride in the referrer slot");
        let r = resolve_split_team(&s, false, Some(&atk_nominee), std::slice::from_ref(&vault_ai)).unwrap();
        assert_eq!(*r.dest.unwrap().key, vault, "a nominee can supply the account, never choose it");
        assert_eq!(code(resolve_split_team(&s, false, Some(&atk_nominee), &[]).map(|_| ())), Some(VAULT_MISSING));
        assert_eq!(code(resolve_split_team(&s, false, None, std::slice::from_ref(&wallet_ai)).map(|_| ())), Some(VAULT_MISSING),
            "the wallet itself is no longer accepted as the destination");
        // A read-only vault is not payable → refused.
        let mut r_data: Vec<u8> = vec![];
        let mut r_lam = 0u64;
        let ro = AccountInfo::new(&vault, false, false, &mut r_lam, &mut r_data, &system_program::ID, false, 0);
        assert_eq!(code(resolve_split_team(&s, false, None, std::slice::from_ref(&ro)).map(|_| ())), Some(VAULT_MISSING));
        // QUOTE pool: no account needed; the quote account is checked against the key.
        let r = resolve_split_team(&s, true, None, &[]).unwrap();
        assert_eq!((r.kind, r.wallet, r.dest.is_none()), (Referrer::Payable, Some(team), true));
        // `team_bps == 0`: nobody to pay, nothing required.
        let s0 = Split { team_bps: 0, dev_bps: 30, ..s };
        let r = resolve_split_team(&s0, false, Some(&atk_nominee), &[]).unwrap();
        assert_eq!(r.kind, Referrer::None);
        assert!(r.dest.is_none());
    }

    #[test]
    fn vault_rent_top_up_only_on_a_fresh_vault() {
        const R: u64 = 890_880;
        assert_eq!(vault_rent_top_up(0, 0, R).unwrap(), 0, "no credit, no top-up");
        assert_eq!(vault_rent_top_up(0, 1_000, R).unwrap(), R - 1_000);
        assert_eq!(vault_rent_top_up(0, R, R).unwrap(), 0);
        assert_eq!(vault_rent_top_up(R, 1, R).unwrap(), 0, "a claimed vault keeps its floor");
        assert_eq!(vault_rent_top_up(0, 5_000_000, R).unwrap(), 0);
    }

    #[test]
    fn dex_fee_vaults_are_this_programs_and_never_alias_the_launchpads() {
        let r = Pubkey::new_unique();
        let dex = dex_fee_vault_address(&r);
        let lp = Pubkey::find_program_address(&[FEE_VAULT_SEED, r.as_ref()], &LAUNCHPAD_PROGRAM_ID).0;
        assert_ne!(dex, lp);
        assert_eq!(dex, Pubkey::find_program_address(&[b"fee_vault", r.as_ref()], &crate::ID).0);
    }

    #[test]
    fn pool_token_clean_check() {
        use anchor_lang::solana_program::program_option::COption;
        use anchor_spl::token_interface::spl_token_2022::state::{Account as Tok, AccountState};
        let (pool, mint, prog) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        let base = Tok {
            mint, owner: pool, amount: 123, delegate: COption::None, state: AccountState::Initialized,
            is_native: COption::None, delegated_amount: 0, close_authority: COption::None,
        };
        let wrap = |t: Tok| -> TokenAccount {
            let mut b = vec![0u8; Tok::LEN];
            anchor_lang::solana_program::program_pack::Pack::pack(t, &mut b).unwrap();
            TokenAccount::try_deserialize_unchecked(&mut &b[..]).unwrap()
        };
        assert!(pool_token_is_clean(&wrap(base), &pool, &mint, &prog, &prog), "a pre-existing clean vault with a donated balance passes");
        assert!(!pool_token_is_clean(&wrap(Tok { delegate: COption::Some(Pubkey::new_unique()), delegated_amount: 1, ..base }), &pool, &mint, &prog, &prog));
        assert!(!pool_token_is_clean(&wrap(Tok { close_authority: COption::Some(Pubkey::new_unique()), ..base }), &pool, &mint, &prog, &prog));
        assert!(!pool_token_is_clean(&wrap(Tok { owner: Pubkey::new_unique(), ..base }), &pool, &mint, &prog, &prog));
        assert!(!pool_token_is_clean(&wrap(Tok { mint: Pubkey::new_unique(), ..base }), &pool, &mint, &prog, &prog));
        assert!(!pool_token_is_clean(&wrap(base), &pool, &mint, &Pubkey::new_unique(), &prog), "wrong token program");
    }

    #[test]
    fn fee_vault_errors_are_appended() {
        assert_eq!(6000 + DexError::FeeVaultMissing as u32, 6030);
        assert_eq!(6000 + DexError::PoolTokenAccountTampered as u32, 6033);
    }

    /* ── Fee sharing (2026-11-15) ───────────────────────────────────────── */

    #[test]
    fn fee_sharing_program_id_is_the_literal() {
        // The launchpad and the fee program's `declare_id!` must carry this
        // exact id (verify-launchpad-id-parity compares the crates); a
        // mismatch does not fail a swap, it routes the leg by the old split.
        assert_eq!(
            FEE_SHARING_PROGRAM_ID.to_string(),
            "EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo"
        );
        assert_eq!(SHARING_CONFIG_SEED, b"sharing-config");
        let mint = Pubkey::new_unique();
        assert_eq!(
            sharing_config_address(&mint),
            Pubkey::find_program_address(&[b"sharing-config", mint.as_ref()], &FEE_SHARING_PROGRAM_ID).0
        );
    }

    #[test]
    fn fee_sharing_adds_no_error_code() {
        // `set_pool_creator` reuses BadCreatorAccount / NotGraduated, so the
        // roster tail the gates pin is where it was.
        assert_eq!(6000 + DexError::NotGraduated as u32, 6006);
        assert_eq!(6000 + DexError::BadCreatorAccount as u32, 6017);
        assert_eq!(6000 + DexError::PoolTokenAccountTampered as u32, 6033);
    }

    #[test]
    fn handed_over_is_the_derived_config_and_nothing_else() {
        let mint = Pubkey::new_unique();
        let config = sharing_config_address(&mint);
        let mut lam = 7_000_000u64;
        let mut data = vec![0u8; 1024];

        // The fee program's config for this mint.
        let ai = AccountInfo::new(&config, false, false, &mut lam, &mut data, &FEE_SHARING_PROGRAM_ID, false, 0);
        assert!(is_handed_over(&ai, &mint));
        // …is not another mint's.
        assert!(!is_handed_over(&ai, &Pubkey::new_unique()));

        // A WALLET ASSIGNED TO THE FEE PROGRAM IS NOT A CONFIG. `assign` is
        // open to any signer, so ownership alone must never flip the routing.
        let wallet = Pubkey::new_unique();
        let (mut w_lam, mut w_data) = (1u64, vec![0u8; 1024]);
        let assigned = AccountInfo::new(&wallet, false, false, &mut w_lam, &mut w_data, &FEE_SHARING_PROGRAM_ID, false, 0);
        assert!(!is_handed_over(&assigned, &mint));

        // An ordinary creator: System-owned, some other key — today's pools.
        let (mut c_lam, mut c_data) = (1u64, vec![]);
        let creator = AccountInfo::new(&wallet, false, false, &mut c_lam, &mut c_data, &system_program::ID, false, 0);
        assert!(!is_handed_over(&creator, &mint));

        // The config PDA under a DIFFERENT program id is a different address.
        let other = Pubkey::find_program_address(&[SHARING_CONFIG_SEED, mint.as_ref()], &LAUNCHPAD_PROGRAM_ID).0;
        let (mut o_lam, mut o_data) = (1u64, vec![0u8; 1024]);
        let foreign = AccountInfo::new(&other, false, false, &mut o_lam, &mut o_data, &FEE_SHARING_PROGRAM_ID, false, 0);
        assert!(!is_handed_over(&foreign, &mint));
    }

    #[test]
    fn a_handed_over_pool_pays_the_whole_gross_leg_as_one_dev_cut() {
        let s = handed_over_split();
        assert_eq!((s.team_bps, s.dev_bps, s.holders_bps), (0, SPLIT_LEG_BPS, 0));
        assert_eq!(s.team_bps + s.dev_bps + s.holders_bps, SPLIT_LEG_BPS, "a whole leg, as find_launch_split demands of a real one");

        // Standard tier, 1 SOL: 50 bps to the config, nothing to a team or
        // the holders; Sigma 60 and the LPs 20, as on every other pool.
        let tier = fee_split(false, true);
        let leg = 1_000_000_000u64;
        // `Referrer::None` is what `resolve_split_team` hands swap at team 0.
        let mut f = compute_fees(leg, &tier, true, Referrer::None, true).unwrap();
        let c = apply_split(&mut f, leg, &tier, &s).unwrap();
        assert_eq!((c.team, c.dev, c.holders), (0, 5_000_000, 0));
        assert_eq!((f.creator, f.referral, f.house, f.lp, f.total), (5_000_000, 0, 6_000_000, 2_000_000, 13_000_000));

        // Swept: the whole gross leg, on both tiers; the trader's debit and
        // Sigma's leg are what a pool that was never handed over charges.
        for amount in [1u64, 7, 199, 250, 333, 999, 1_999, 12_345, 1_000_001, 999_999_999, 1_000_000_000] {
            for large in [false, true] {
                let tier = fee_split(large, true);
                let gross = bps_of(amount, tier.creator + tier.referral).unwrap();
                let mut f = compute_fees(amount, &tier, true, Referrer::None, true).unwrap();
                let c = apply_split(&mut f, amount, &tier, &s).unwrap();
                let tag = format!("amount={amount} large={large}");
                assert_eq!((c.team, c.dev, c.holders), (0, gross, 0), "{tag}");
                assert_eq!((f.creator, f.referral), (gross, 0), "{tag}");
                assert_eq!(f.creator + f.house + f.lp, f.total, "{tag}: three shares sum to total");
                assert_eq!(f.total, trade_fee_total(amount, tier.total, true).unwrap(), "{tag}: the trader's debit");
                assert_eq!(f.house, bps_of(amount, tier.house).unwrap(), "{tag}: Sigma unmoved");
                // The same figures a real 0/50/0 split gives — the synthetic
                // one is that ratio, not a new arithmetic.
                let mut r = compute_fees(amount, &tier, true, Referrer::None, true).unwrap();
                let rc = apply_split(&mut r, amount, &tier, &split(0, 50, 0)).unwrap();
                assert_eq!((rc, r.creator, r.lp), (c, f.creator, f.lp), "{tag}");
            }
        }
    }

    #[test]
    fn a_handed_over_pool_names_no_team_and_the_hour_waives_its_whole_leg() {
        let s = handed_over_split();
        // No team leg: nothing needed on the wire, on a SOL pool or a pair
        // pool, and a caller's nominee is not honoured.
        let nominee = Pubkey::new_unique();
        let (mut n_lam, mut n_data) = (1_000_000u64, vec![]);
        let n_ai = AccountInfo::new(&nominee, false, true, &mut n_lam, &mut n_data, &system_program::ID, false, 0);
        let slot = UncheckedAccount::try_from(&n_ai);
        for is_quote in [false, true] {
            let r = resolve_split_team(&s, is_quote, Some(&slot), &[]).unwrap();
            assert!(r.kind == Referrer::None && r.dest.is_none() && r.wallet.is_none() && !r.via_vault);
        }

        // Second round, decision 2: inside the launch's Golden Hour the
        // creator's cut is ZERO — the whole gross leg is waived, the config
        // is paid nothing, and it resumes the second the hour ends.
        let t0: i64 = 1_700_000_000;
        let day = t0 - (t0 % 86_400);
        let nine = day + 9 * 3_600;
        for large in [false, true] {
            let tier = fee_split(large, true);
            for leg in [1u64, 199, 250, 1_999, 12_345, 1_000_001, 1_000_000_000] {
                let tag = format!("leg={leg} large={large}");
                let gross = bps_of(leg, tier.creator + tier.referral).unwrap();
                let mut f = compute_fees(leg, &tier, true, Referrer::None, true).unwrap();
                let c = apply_split(&mut f, leg, &tier, &s).unwrap();
                // In [09:00:00, 10:00:00): all of it, first second to last.
                for now in [nine, nine + 3_599] {
                    let w = waived_in_hour(Some(&c), Some(9), now, &f, leg, &tier, true).unwrap();
                    assert_eq!(w, gross, "{tag}: the whole gross creator leg");
                    assert_eq!(w, f.creator, "{tag}: exactly what the config would have been paid");
                    // What the trade still pays is Sigma's leg and the LP
                    // leg, to the lamport what they are outside the hour.
                    assert_eq!(f.total - w, f.house + f.lp, "{tag}");
                    assert_eq!(f.house, bps_of(leg, tier.house).unwrap(), "{tag}: Sigma unmoved");
                }
                // The second before and the second after: nothing waived.
                for now in [nine - 1, nine + 3_600] {
                    assert_eq!(waived_in_hour(Some(&c), Some(9), now, &f, leg, &tier, true).unwrap(), 0, "{tag}");
                }
                // No hour — no Gold route, or the no-hour marker — never.
                for h in 0..24i64 {
                    let now = day + h * 3_600;
                    assert_eq!(waived_in_hour(Some(&c), None, now, &f, leg, &tier, true).unwrap(), 0, "{tag} h={h}");
                    assert_eq!(waived_in_hour(Some(&c), Some(255), now, &f, leg, &tier, true).unwrap(), 0, "{tag} h={h}");
                }
            }
        }
        // The flag is what widens it: the SAME cuts on a pool that was not
        // handed over (a real 0/50/0 split) waive the holders cut — nothing.
        let tier = fee_split(false, true);
        let leg = 1_000_000_000u64;
        let mut f = compute_fees(leg, &tier, true, Referrer::None, true).unwrap();
        let c = apply_split(&mut f, leg, &tier, &s).unwrap();
        assert_eq!(f.creator, 5_000_000);
        assert_eq!(waived_in_hour(Some(&c), Some(9), nine, &f, leg, &tier, false).unwrap(), 0);
        assert_eq!(waived_in_hour(Some(&c), Some(9), nine, &f, leg, &tier, true).unwrap(), 5_000_000);
        // And a real split pool is untouched by the flag being false: the
        // hour still waives its holders cut and only that.
        let mut rf = compute_fees(leg, &tier, true, Referrer::Payable, true).unwrap();
        let rc = apply_split(&mut rf, leg, &tier, &split(10, 20, 20)).unwrap();
        assert_eq!(waived_in_hour(Some(&rc), Some(9), nine, &rf, leg, &tier, false).unwrap(), rc.holders);
    }

    /* ── The reserve-derived fee tier (founder, 2026-11-15) ────────────────
     *
     * `swap` picks STANDARD vs LARGE from the pool's PRE-TRADE reserves and
     * the mint's live supply on every trade (`swap_tier_is_large`), and
     * rounds the TOTAL fee up on a Sigma-launched pool (`trade_fee_total`).
     * `Model` below is `swap`'s own arithmetic with the transfers taken out:
     * the same helper picks the tier from the same pre-trade numbers, the
     * same `compute_fees` prices it, and the same two reserve writes follow.
     * Two mutations these are written to catch, both proven red by the gate
     * (scripts/verify-fee-invariants.ts §4f): comparing the threshold against
     * POST-trade reserves, and letting an un-graduated pool reach the maths.
     */
    const T: u64 = LARGE_TIER_MARKET_CAP_LAMPORTS;
    const SUPPLY: u64 = 1_000_000_000_000_000; // 1e9 tokens at 6 dp

    #[test]
    fn the_threshold_is_170_455_sol_in_lamports() {
        assert_eq!(T, 170_455 * 1_000_000_000);
        assert_eq!(T, 170_455_000_000_000);
    }

    #[test]
    fn is_large_cap_at_the_boundary_to_the_lamport() {
        // token_reserves == supply makes the cap EQUAL the SOL reserves, so
        // one lamport of reserves is one lamport of cap.
        assert!(!is_large_cap(SUPPLY, T - 1, SUPPLY), "one lamport of cap below");
        assert!(is_large_cap(SUPPLY, T, SUPPLY), "exactly at the threshold is LARGE (>=)");
        assert!(is_large_cap(SUPPLY, T + 1, SUPPLY), "one lamport above");
        // The same line on a pool shaped like a real one: supply 1e15, and
        // reserves chosen so supply × sol == T × token EXACTLY
        // (1e15 × 1_704_550_000_000 == 170_455e9 × 1e13).
        let (sol, tok) = (1_704_550_000_000u64, 10_000_000_000_000u64);
        assert_eq!((SUPPLY as u128) * (sol as u128), (T as u128) * (tok as u128));
        assert!(is_large_cap(SUPPLY, sol, tok), "equality");
        assert!(!is_large_cap(SUPPLY, sol - 1, tok), "one lamport of SOL short");
        assert!(!is_large_cap(SUPPLY, sol, tok + 1), "one base unit of token too many");
        assert!(is_large_cap(SUPPLY, sol, tok - 1));
        // Supply is the LIVE supply: a burn of one base unit at the line
        // drops the pool to STANDARD — toward the HIGHER fee, never the lower.
        assert!(!is_large_cap(SUPPLY - 1, sol, tok), "a burn lowers the cap");
        assert!(is_large_cap(SUPPLY + 1, sol, tok));
        // And the cross-multiplied compare agrees with the division it
        // replaces wherever the division is exact enough to say.
        for (su, so, to) in [(SUPPLY, 85_000_000_000u64, 206_900_000_000_000u64), (SUPPLY, 1_731_000_000_000, 10_160_000_000_000), (1_030_900_000_000_000, 1_700_000_000_000, 10_345_000_000_000)] {
            let cap = (su as u128) * (so as u128) / (to as u128);
            let rem = (su as u128) * (so as u128) % (to as u128);
            if cap >= T as u128 {
                assert!(is_large_cap(su, so, to));
            } else if cap + 1 < T as u128 || rem == 0 {
                assert!(!is_large_cap(su, so, to));
            }
        }
    }

    #[test]
    fn is_large_cap_is_false_on_an_empty_side_and_on_a_zero_supply() {
        assert!(!is_large_cap(SUPPLY, 0, 0));
        assert!(!is_large_cap(SUPPLY, 0, 1));
        // The dangerous one: no tokens in the pool would make ANY cap "≥ T ×
        // 0" under the bare cross-multiplication. It is refused first.
        assert!(!is_large_cap(SUPPLY, u64::MAX, 0));
        assert!(!is_large_cap(u64::MAX, u64::MAX, 0));
        assert!(!is_large_cap(0, u64::MAX, 1), "nothing outstanding is a zero cap");
        assert!(!is_large_cap(0, 0, 0));
    }

    #[test]
    fn is_large_cap_cannot_overflow() {
        // Debug builds panic on arithmetic overflow, so reaching the asserts
        // IS the proof for these inputs; the bound in the docblock is why it
        // holds for all of them: (2^64−1)^2 < 2^128 and T × (2^64−1) < 2^112.
        assert!((u64::MAX as u128).checked_mul(u64::MAX as u128).is_some());
        assert!((T as u128).checked_mul(u64::MAX as u128).is_some());
        assert!(is_large_cap(u64::MAX, u64::MAX, u64::MAX));
        assert!(is_large_cap(u64::MAX, u64::MAX, 1));
        assert!(!is_large_cap(1, 1, u64::MAX));
        assert!(!is_large_cap(u64::MAX, 1, u64::MAX));
        assert!(is_large_cap(u64::MAX, T, u64::MAX), "cap == sol reserves when token == supply");
        assert!(!is_large_cap(u64::MAX, T - 1, u64::MAX));
        // The total-fee helper at the top of its range: never above the leg.
        for bps in [30u16, 70, 130, 10_000] {
            for g in [false, true] {
                let v = trade_fee_total(u64::MAX, bps, g).unwrap();
                assert!(v <= u64::MAX);
                if bps == 10_000 {
                    assert_eq!(v, u64::MAX);
                }
            }
        }
    }

    #[test]
    fn a_quote_pool_is_pinned_to_standard() {
        // A pair pool's "sol_reserves" are quote base units; a lamport
        // threshold means nothing there. Whatever the numbers say: STANDARD.
        for (so, to) in [(T, SUPPLY), (u64::MAX, 1), (T + 1, SUPPLY)] {
            assert!(is_large_cap(SUPPLY, so, to), "precondition: the numbers alone would say LARGE");
            assert!(swap_tier_is_large(true, false, SUPPLY, so, to));
            assert!(!swap_tier_is_large(true, true, SUPPLY, so, to), "quote pool");
            let s = fee_split(swap_tier_is_large(true, true, SUPPLY, so, to), true);
            assert_eq!((s.total, s.creator, s.referral, s.house, s.lp), (130, 40, 10, 60, 20));
        }
    }

    #[test]
    fn an_ungraduated_pool_is_never_tiered() {
        // "Launched on Sigma" is `Pool.graduated`, and for any other pool the
        // helper answers false before a reserve is looked at — so the split is
        // Tier 2's and its total is FLOORED, exactly as before this change.
        for is_quote in [false, true] {
            for (su, so, to) in [(SUPPLY, T, SUPPLY), (u64::MAX, u64::MAX, 1), (SUPPLY, T * 100, SUPPLY)] {
                assert!(!swap_tier_is_large(false, is_quote, su, so, to));
                let s = fee_split(swap_tier_is_large(false, is_quote, su, so, to), false);
                assert_eq!((s.total, s.creator, s.referral, s.house, s.lp), (70, 0, 20, 50, 0));
            }
        }
        // Byte-for-byte the old arithmetic: floor, on every amount.
        let t2 = fee_split(false, false);
        for amount in [1u64, 7, 142, 143, 333, 999, 12_345, 1_000_001, 999_999_999] {
            for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
                let f = compute_fees(amount, &t2, false, rk, false).unwrap();
                assert_eq!(f.total, bps_of(amount, 70).unwrap(), "amount={amount}: Tier 2 total is the floor");
                assert_eq!(f.lp, f.total - f.house - f.referral - f.creator);
                check_invariants(&f);
            }
        }
    }

    #[test]
    fn the_total_is_rounded_up_and_the_lp_absorbs_the_remainder() {
        for large in [false, true] {
            let s = fee_split(large, true);
            // Every amount in a dense low range (where rounding is everything)
            // and a spread of awkward large ones.
            let big = [12_345u64, 1_000_001, 76_923_077, 999_999_999, 1_000_000_007, 123_456_789_123, u64::MAX / 10_000, u64::MAX];
            for amount in (1u64..=20_000).chain(big) {
                for rk in [Referrer::Payable, Referrer::None, Referrer::SelfReferral] {
                    let f = compute_fees(amount, &s, true, rk, true).unwrap();
                    let num = (amount as u128) * (s.total as u128);
                    let ceil = ((num + 9_999) / 10_000) as u64;
                    let floor = (num / 10_000) as u64;
                    assert_eq!(f.total, ceil, "amount={amount} large={large}");
                    assert!(f.total - floor <= 1, "a ceil adds at most one lamport");
                    assert_eq!(f.total == floor, num % 10_000 == 0, "…and exactly when the division is not exact");
                    assert!(f.total >= 1, "no trade is fee-free any more");
                    assert!(f.total <= amount, "amount={amount}: never more than the amount");
                    // The recipient legs did not move: floors, as before.
                    assert_eq!(f.house, bps_of(amount, s.house).unwrap());
                    assert_eq!(f.creator + f.referral, bps_of(amount, s.creator).unwrap() + bps_of(amount, s.referral).unwrap());
                    // …so LP is the remainder and is never below its own floor.
                    assert_eq!(f.lp, f.total - f.house - f.creator - f.referral);
                    assert!(f.lp >= bps_of(amount, s.lp).unwrap());
                    check_invariants(&f);
                }
            }
        }
        // By absolute value, on an awkward amount: 1_000_001 lamports.
        //   STANDARD 130 bps → 13_000.013 → 13_001 (was 13_000);
        //   legs 4_000 / 1_000 / 6_000 floored; lp = 13_001 − 11_000 = 2_001.
        let f = compute_fees(1_000_001, &fee_split(false, true), true, Referrer::Payable, true).unwrap();
        assert_eq!((f.total, f.creator, f.referral, f.house, f.lp), (13_001, 4_000, 1_000, 6_000, 2_001));
        //   LARGE 30 bps → 3_000.003 → 3_001; legs 500 / 0 / 500; lp 2_001.
        let f = compute_fees(1_000_001, &fee_split(true, true), true, Referrer::Payable, true).unwrap();
        assert_eq!((f.total, f.creator, f.referral, f.house, f.lp), (3_001, 500, 0, 500, 2_001));
        // A 1-lamport trade pays a 1-lamport fee where it used to pay 0.
        let f = compute_fees(1, &fee_split(false, true), true, Referrer::None, true).unwrap();
        assert_eq!((f.total, f.creator, f.referral, f.house, f.lp), (1, 0, 0, 0, 1));
        // An exact amount is unchanged by the rule.
        let f = compute_fees(1_000_000, &fee_split(false, true), true, Referrer::Payable, true).unwrap();
        assert_eq!(f.total, 13_000);
    }

    #[test]
    fn the_split_and_the_handed_over_leg_follow_the_ceiled_total_on_both_tiers() {
        // `apply_split` re-derives lp from `fees.total`, so the ceil's lamport
        // lands in lp on a split pool and on a handed-over pool too; the cuts
        // and House are what they were.
        for large in [false, true] {
            let tier = fee_split(large, true);
            for amount in [1u64, 199, 200, 201, 1_999, 2_001, 12_345, 1_000_001, 999_999_999] {
                for sp in [split(10, 20, 20), split(0, 50, 0), handed_over_split()] {
                    let mut f = compute_fees(amount, &tier, true, Referrer::None, true).unwrap();
                    let c = apply_split(&mut f, amount, &tier, &sp).unwrap();
                    let gross = bps_of(amount, tier.creator + tier.referral).unwrap();
                    assert_eq!(c.team + c.dev + c.holders, gross);
                    assert_eq!(f.total, trade_fee_total(amount, tier.total, true).unwrap());
                    assert_eq!(f.house, bps_of(amount, tier.house).unwrap());
                    assert_eq!(f.creator + f.referral + c.holders + f.house + f.lp, f.total);
                    assert!(f.total <= amount);
                }
            }
        }
    }

    /// `swap`'s arithmetic with the transfers taken out. Returns the bps total
    /// the trade was charged at and the fee amounts.
    struct Model {
        sol: u64,
        tok: u64,
        supply: u64,
        graduated: bool,
        is_quote: bool,
    }
    impl Model {
        fn large(&self) -> bool {
            swap_tier_is_large(self.graduated, self.is_quote, self.supply, self.sol, self.tok)
        }
        fn has_creator(&self) -> bool {
            self.graduated
        }
        /// BUY `amount_in` of SOL. → (tier total bps, fees, tokens out)
        fn buy(&mut self, amount_in: u64) -> (u16, FeeAmounts, u64) {
            // PRE-trade: decided before anything below moves a reserve.
            let split = fee_split(self.large(), self.graduated);
            let f = compute_fees(amount_in, &split, self.has_creator(), Referrer::None, self.graduated).unwrap();
            let principal = amount_in - f.total;
            let out = math::swap_out(self.sol, self.tok, principal, 0).unwrap();
            assert!(out > 0 && out < self.tok);
            let to_pool = amount_in - f.creator - f.referral - f.house;
            // Conservation: the pool keeps principal + lp, to the lamport.
            assert_eq!(to_pool, principal + f.lp);
            assert_eq!(to_pool + f.creator + f.referral + f.house, amount_in);
            let k0 = (self.sol as u128) * (self.tok as u128);
            self.sol += to_pool;
            self.tok -= out;
            assert!((self.sol as u128) * (self.tok as u128) >= k0, "k never shrinks");
            (split.total, f, out)
        }
        /// SELL `tokens`. → (tier total bps, fees, lamports to the seller)
        fn sell(&mut self, tokens: u64) -> (u16, FeeAmounts, u64) {
            let split = fee_split(self.large(), self.graduated);
            let out_gross = math::swap_out(self.tok, self.sol, tokens, 0).unwrap();
            assert!(out_gross > 0 && out_gross < self.sol);
            let f = compute_fees(out_gross, &split, self.has_creator(), Referrer::None, self.graduated).unwrap();
            let net = out_gross - f.total;
            // Conservation: what leaves the pool is out_gross − lp.
            assert_eq!(net + f.creator + f.referral + f.house + f.lp, out_gross);
            let k0 = (self.sol as u128) * (self.tok as u128);
            self.tok += tokens;
            self.sol -= out_gross - f.lp;
            assert!((self.sol as u128) * (self.tok as u128) >= k0, "k never shrinks");
            (split.total, f, net)
        }
    }

    /// A graduated pool sitting `below` lamports of SOL reserves under the
    /// line: token reserves 1e13 (10M tokens), supply 1e15, so the cap is
    /// exactly `100 × sol_reserves` and the line is at 1_704.55 SOL.
    fn pool_near_line(sol: u64) -> Model {
        Model { sol, tok: 10_000_000_000_000, supply: SUPPLY, graduated: true, is_quote: false }
    }
    const LINE_SOL: u64 = 1_704_550_000_000;

    #[test]
    fn the_crossing_swap_pays_the_pre_trade_tier_and_the_tier_snaps_back() {
        // 1 SOL under the line.
        let mut m = pool_near_line(LINE_SOL - 1_000_000_000);
        assert!(!m.large());

        // (1) Below the line: 1.30% with the STANDARD legs, to the lamport.
        let (bps, f, _) = m.buy(100_000_000);
        assert_eq!(bps, 130);
        assert_eq!((f.total, f.creator, f.referral, f.house, f.lp), (1_300_000, 500_000, 0, 600_000, 200_000));
        assert!(!m.large(), "0.1 SOL does not cross");

        // (2) The swap that CROSSES is still charged the pre-trade tier —
        // STANDARD on its whole size — though it ends above the line.
        let (bps, f, _) = m.buy(5_000_000_000);
        assert_eq!(bps, 130, "the crossing swap is priced where it STARTED");
        assert_eq!((f.total, f.creator, f.house, f.lp), (65_000_000, 25_000_000, 30_000_000, 10_000_000));
        assert!(m.large(), "…and it did cross");

        // (3) The NEXT swap is 0.30% with the LARGE legs.
        let (bps, f, out) = m.buy(1_000_000_000);
        assert_eq!(bps, 30);
        assert_eq!((f.total, f.creator, f.referral, f.house, f.lp), (3_000_000, 500_000, 0, 500_000, 2_000_000));
        assert!(m.large());

        // (4) A sell that drops the cap back under the line is charged the
        // LARGE tier (pre-trade) on its whole size…
        let big_sell = out * 40;
        let (bps, f, net) = m.sell(big_sell);
        assert_eq!(bps, 30, "the sell that falls through the line is priced where it STARTED");
        let og = net + f.total;
        assert_eq!(f.total, trade_fee_total(og, 30, true).unwrap());
        assert_eq!((f.creator, f.referral, f.house), (bps_of(og, 5).unwrap(), 0, bps_of(og, 5).unwrap()));
        assert!(!m.large(), "…and it did fall through");

        // (5) …and the swap after it is 1.30% again. Nothing is stored: there
        // is no latch and no hysteresis.
        let (bps, f, net) = m.sell(1_000_000);
        assert_eq!(bps, 130, "snap-back");
        let og = net + f.total;
        assert_eq!(f.total, trade_fee_total(og, 130, true).unwrap());
        assert_eq!((f.creator, f.referral, f.house), (bps_of(og, 40).unwrap() + bps_of(og, 10).unwrap(), 0, bps_of(og, 60).unwrap()));
        let (bps, _, _) = m.buy(1_000);
        assert_eq!(bps, 130);
    }

    #[test]
    fn exactly_on_the_line_is_large_and_one_lamport_under_is_standard() {
        let mut at = pool_near_line(LINE_SOL);
        assert!(at.large());
        assert_eq!(at.buy(1_000_000).0, 30);
        let mut under = pool_near_line(LINE_SOL - 1);
        assert!(!under.large());
        // This 1-SOL buy crosses by a mile and is still STANDARD.
        assert_eq!(under.buy(1_000_000_000).0, 130);
        assert_eq!(under.buy(1_000_000).0, 30);
    }

    #[test]
    fn conservation_holds_on_both_tiers_and_across_the_line() {
        // `Model::buy` / `sell` assert the identities on every call; this
        // walks a pool up through the line and back down with awkward sizes,
        // and checks the lamports end to end: SOL in − SOL out − every
        // recipient leg == the change in reserves.
        let mut m = pool_near_line(LINE_SOL - 3_000_000_007);
        let start = m.sol;
        let (mut paid_in, mut paid_out, mut legs) = (0u128, 0u128, 0u128);
        let mut seen = [false, false];
        let mut bag = 0u64;
        for amount in [2u64, 77, 1_000_001, 999_999_999, 1_234_567_891, 3_000_000_007, 76_923_077, 13] {
            let (bps, f, out) = m.buy(amount);
            seen[(bps == 30) as usize] = true;
            paid_in += amount as u128;
            legs += (f.creator + f.referral + f.house) as u128;
            bag += out;
            assert!(f.total <= amount);
        }
        for part in [bag / 3, bag / 3, bag / 7, 1_000, 999_999] {
            let (bps, f, net) = m.sell(part);
            seen[(bps == 30) as usize] = true;
            paid_out += net as u128;
            legs += (f.creator + f.referral + f.house) as u128;
        }
        assert!(seen[0] && seen[1], "both tiers were exercised");
        assert_eq!(start as u128 + paid_in - paid_out - legs, m.sol as u128);
    }

    #[test]
    fn a_quote_pool_and_an_ungraduated_pool_never_tier_whatever_they_hold() {
        // Far above the line by the numbers.
        let mut q = pool_near_line(LINE_SOL * 50);
        q.is_quote = true;
        assert_eq!(q.buy(1_000_000_000).0, 130);
        assert_eq!(q.sell(1_000_000).0, 130);
        let mut ext = pool_near_line(LINE_SOL * 50);
        ext.graduated = false;
        let (bps, f, _) = ext.buy(1_000_001);
        assert_eq!(bps, 70);
        assert_eq!(f.total, 7_000, "Tier 2: floored, as it always was (7_000.007)");
        assert_eq!((f.creator, f.referral, f.house, f.lp), (0, 0, 7_000, 0));
        assert_eq!(ext.sell(1_000_000).0, 70);
    }

    #[test]
    fn a_one_lamport_buy_is_all_fee_and_buys_nothing() {
        // 1 lamport in → 1 lamport of fee → principal 0 → `swap_out` quotes 0
        // → `swap` refuses it with ZeroOutput, as it refuses every 0-output
        // buy. It used to be a fee-FREE lamport of principal; either way the
        // fee is never more than the amount, so `amount − total` cannot
        // underflow.
        for large in [false, true] {
            let f = compute_fees(1, &fee_split(large, true), true, Referrer::None, true).unwrap();
            assert_eq!(f.total, 1);
            assert_eq!(math::swap_out(LINE_SOL, 10_000_000_000_000, 1 - f.total, 0).unwrap(), 0);
        }
    }

    #[test]
    fn a_one_unit_sale_is_all_fee_and_two_units_nets_one() {
        // `swap` refuses `trader_net == 0` (ZeroOutput). With a ceiled total
        // that is exactly the out_gross == 1 sale and no other.
        for large in [false, true] {
            let s = fee_split(large, true);
            let f = compute_fees(1, &s, true, Referrer::None, true).unwrap();
            assert_eq!(1 - f.total, 0, "out_gross 1: the whole lamport is the fee → refused");
            for og in [2u64, 3, 76, 77, 78, 10_000, 1_000_001] {
                let f = compute_fees(og, &s, true, Referrer::None, true).unwrap();
                assert!(og - f.total >= 1, "out_gross={og} large={large} nets at least one");
            }
        }
    }
}
