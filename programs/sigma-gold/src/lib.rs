//! Sigma Gold — the ONE Token-2022 transfer hook on every Sigma launch mint
//! (docs/TOKEN_CONTRACTS_SPEC.md §1.2, §3; docs/fee-split-pivot-2026-10-11.md §6.3).
//!
//! A COMPOSITE hook: two rules, one program, one validation list.
//!
//! 1. HOLDER TRACKING (Gold). The HOLDERS SHARE of the creator's fee leg —
//!    `holders_bps` of the 50-bps leg, fixed per launch in the launchpad's
//!    `LaunchSplit` (team / dev / holders) — reflects back to holders,
//!    constantly, forever: the launchpad (on the curve) and the DEX (after
//!    graduation) route that share into this market's vault instead of the
//!    creator's wallet, and every enrolled holder earns a pro-rata share by
//!    TRACKED balance through one accumulator (`acc_per_share`, 2^64-scaled —
//!    the house precedent). One hour a day, chosen by the creator in UTC, the
//!    holders share is not charged at all: the trader pays that much less and
//!    nobody receives it — not the creator, not holders; team and dev are paid
//!    in the hour. A launch whose split gives holders nothing records
//!    `hour_utc = 255` (no hour) and STILL carries this hook — one mint shape
//!    for every launch (pivot O1) — with the holder half inert. Sigma's and
//!    the liquidity legs never change.
//!
//! 2. THE PAPER-HANDS RULE (ported from the retired sigma-paperhands program).
//!    For 7 days after a wallet's FIRST claim from the launch's marketing
//!    allocation (O11), that wallet may move 20% of its claimed amount out per
//!    rolling 24 h free; anything beyond that in the window is excess, taxed
//!    33%. The tax is PREPAID through the launchpad (`pay_paper_hands_tax` →
//!    `grant_excess` here) because a hook can refuse a transfer and write its
//!    own PDAs but cannot move tokens. Every outflow of the mint — a sell on
//!    the curve, a sell on the AMM, a plain transfer — passes `execute` with
//!    no venue check: the rule follows the wallet, not the pool. A wallet with
//!    no row never claimed and is never measured.
//!
//! ── WHY A HOOK ──
//!   Pro-rata needs balances this program can trust. Token-2022 invokes a
//!   mint's transfer hook on EVERY transfer with the source and destination
//!   token accounts in hand, so `execute` below checkpoints the two owners'
//!   rows and moves `tracked_balance` between them — which is how a buyer who
//!   sells on the AMM stops earning and the wallet that bought from them
//!   starts, without either venue knowing this program exists. The holder
//!   half REFUSES NOTHING and CREATES NOTHING: an owner with no row is simply
//!   untracked (opt-in eligibility, spec D4). The paper-hands half refuses
//!   exactly one thing — an outflow whose excess is not prepaid
//!   (`PaperHandsTaxDue`) — and creates nothing either. One hook per mint is a
//!   Token-2022 fact, which is why both rules live in ONE program under the
//!   deployed `sigma_gold` id instead of two: the venues' `GOLD_PROGRAM_ID`
//!   pins and the DEX's hook admission keep working, and a marketing
//!   allocation no longer costs a launch its holders.
//!
//! ── THE WIRE ──
//!   The six instructions that were deployed (`initialize`, `set_gold_hour`,
//!   `enroll`, `execute`, `claim`, `sync`) keep their accounts and args
//!   byte-for-byte (scripts/verify-deployed-idl-parity.ts §B). The paper-hands
//!   instructions (`enroll_allocation`, `grant_excess`), the `PaperHandsRow`
//!   account, three errors and two events are APPENDED. The validation list
//!   `initialize` writes grew from four extras to five; `execute` reads the
//!   fifth from `remaining_accounts`, so its named account list did not move.
//!   2026-11-16 (D4): `set_gold_hour` gained a third, required, read-only
//!   account — the launchpad's ["creator_handoff", mint] — APPENDED last, and
//!   `HourFrozenAtHandover` was appended to the errors. Its args did not move.
//!   A client built before that sends two accounts and is refused
//!   (`AccountNotEnoughKeys`) until it is updated: fail closed.
//!
//! ── WHY NO CPI ON THE HOT PATH ──
//!   The venues only move lamports into the vault. This program notices the
//!   vault grew (`available − accounted`) on its next `sync` — inside the hook,
//!   an `enroll`, a `claim`, or a permissionless `sync` — and folds the
//!   difference into the index. No venue needs to know the accumulator, and a
//!   venue that forgets to call anything loses nothing: the income waits in
//!   the vault until someone touches the market.
//!
//! ── WHY THE VAULT IS SYSTEM-OWNED ──
//!   The launchpad feeds it exactly as it feeds Big Red's vault — a system
//!   transfer from the buyer, a direct lamport credit from the Market PDA on a
//!   sell — and both of those credit any account. Paying a claim OUT of it is
//!   a system transfer signed by the vault's own seeds, which a dataless
//!   system PDA can do and a program-owned data account cannot be the source
//!   of. Its rent floor is paid once at `initialize` so a one-lamport
//!   reflection never has to be the one that makes it rent-exempt.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::spl_token_2022::{
    extension::{
        immutable_owner::ImmutableOwner,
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
pub mod events;
pub mod math;
pub mod paperhands;
pub mod state;

use constants::*;
use errors::GoldError;
use events::*;
use state::*;

declare_id!("9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz");

#[program]
pub mod sigma_gold {
    use super::*;

    /// Told by the launchpad at creation: `create_launch_gold` (deployed) and
    /// `create_launch_split` (the pivot's one create) CPI this with the market
    /// PDA signing, before the supply is minted. Writes the GoldConfig, funds
    /// the vault's rent floor from the creator, and writes the hook's
    /// COMPOSITE validation account — what Token-2022 appends to every
    /// transfer of the mint. The mint must already carry THIS program as its
    /// hook with the authority burned: a repointable hook would let someone
    /// else's code take over the value path after launch.
    ///
    /// `hour_utc` is 0..=23, or `NO_HOUR_UTC` (255) for a launch whose split
    /// gives holders nothing (pivot O4); 24..=254 is `BadHour`. The wire
    /// (accounts and the one `u8`) is the deployed one, unchanged.
    pub fn initialize(ctx: Context<Initialize>, hour_utc: u8) -> Result<()> {
        require!(math::is_valid_initial_hour(hour_utc), GoldError::BadHour);
        require_gold_hooked_mint(&ctx.accounts.mint.to_account_info())?;
        let mint_key = ctx.accounts.mint.key();

        let c = &mut ctx.accounts.config;
        c.mint = mint_key;
        c.creator = ctx.accounts.payer.key();
        c.hour_utc = hour_utc;
        c.quote_mint = Pubkey::default(); // lamports — see state.rs
        c.acc_per_share = 0;
        c.eligible_supply = 0;
        c.total_reflected = 0;
        c.accounted = 0;
        c.holders = 0;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;

        // The vault's rent floor, paid once by the creator (Big Red's
        // configure_big_red does the same for its vault). `math::available`
        // subtracts this floor on every read, so it is never mistaken for
        // income.
        let rent_min = Rent::get()?.minimum_balance(0);
        let have = ctx.accounts.vault.lamports();
        if have < rent_min {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.payer.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                rent_min - have,
            )?;
        }

        // Execute's fixed accounts are 0 source, 1 mint, 2 destination,
        // 3 owner, 4 this list; the extras start at 5. Every extra is a PDA
        // of THIS program, derived by Token-2022 from the mint and the two
        // token accounts' owner bytes (32..64 of a token account), so the
        // client needs no RPC to resolve them and the launchpad / DEX find
        // the config and vault in the same remaining accounts the hook needs.
        // THE COMPOSITE LIST (pivot §6.3): Gold's four, then the paper-hands
        // row as the fifth. Order is load-bearing — `Execute` names the first
        // four and reads the fifth from `remaining_accounts[0]`.
        let metas = [
            // 5: ["gold", mint] — the config. Writable: sync and checkpoints write it.
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: CONFIG_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                true,
            )?,
            // 6: ["gold_vault", mint] — read for its balance here, but
            // WRITABLE in the list: the launchpad and the DEX credit the
            // creator leg to it in the same transaction, and the accounts a
            // hooked trade carries are exactly these.
            ExtraAccountMeta::new_with_seeds(
                &[Seed::Literal { bytes: VAULT_SEED.to_vec() }, Seed::AccountKey { index: 1 }],
                false,
                true,
            )?,
            // 7: ["holder", mint, source owner] — tolerated absent.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 0, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
            // 8: ["holder", mint, destination owner] — tolerated absent.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: HOLDER_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 2, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
            // 9: ["ph", mint, source owner] — the paper-hands row, tolerated
            // absent (no row ⇒ never claimed ⇒ never measured). Writable: the
            // hook writes the window into it. Only the SOURCE owner's row:
            // the rule measures outflows, and an inflow to a claimant is not
            // one.
            ExtraAccountMeta::new_with_seeds(
                &[
                    Seed::Literal { bytes: PH_SEED.to_vec() },
                    Seed::AccountKey { index: 1 },
                    Seed::AccountData { account_index: 0, data_index: 32, length: 32 },
                ],
                false,
                true,
            )?,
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

    /// The creator moves the hour — any number of times, effective on the next
    /// trade (the window is read live) — UNTIL the creator fees are handed
    /// over. From then on the hour is frozen at whatever it holds, for good
    /// (founder, 2026-11-16, D4; pivot doc §6.9.1b).
    ///
    /// Why: on a handed-over market the WHOLE creator leg is waived to the
    /// trader inside this hour, on the curve and on the DEX. The creator who
    /// handed the leg over no longer earns it, but could still point the hour
    /// at the busiest hour of the day and starve the locked shareholders. The
    /// share list is locked forever; the hour that decides what the list
    /// earns is now locked with it.
    ///
    /// How: the launchpad's ["creator_handoff", mint] is a REQUIRED account
    /// here, pinned by seeds under the launchpad's id — it cannot be omitted
    /// and no other address can stand in for it. "Handed over" is that address
    /// being OWNED BY THE LAUNCHPAD with data: only the launchpad's
    /// `hand_over_creator_fees` can make it so (`init`), and nothing closes
    /// it. Lamports sent to the address by anyone leave it system-owned and
    /// dataless, which is not a handover and freezes nothing.
    ///
    /// The hour may be moved in the same transaction BEFORE the handover
    /// instruction: it freezes at the value it holds when the record appears.
    pub fn set_gold_hour(ctx: Context<SetGoldHour>, hour_utc: u8) -> Result<()> {
        require!(hour_utc <= MAX_HOUR_UTC, GoldError::BadHour);
        let handoff = &ctx.accounts.creator_handoff;
        require!(
            !math::is_handed_over(handoff.owner, &LAUNCHPAD_PROGRAM_ID, handoff.data_is_empty()),
            GoldError::HourFrozenAtHandover
        );
        let c = &mut ctx.accounts.config;
        c.hour_utc = hour_utc;
        emit!(GoldHourSet { mint: c.mint, hour_utc });
        Ok(())
    }

    /// A wallet opts in. Its tracked balance starts at its ATA balance and
    /// its index at the current accumulator — after a `sync`, so income that
    /// landed while OTHER holders were eligible folds to them first and is
    /// not shared with a wallet that was not there for it. Income that
    /// landed while NOBODY was eligible is different: `sync` cannot fold it
    /// (math.rs — it waits), so it is still unaccounted after this call and
    /// folds, in full, to this wallet alone on the next touch if it is the
    /// first to hold a balance (spec §3; pinned in math.rs and tests/gold.ts).
    /// The wallet pays its own row's rent.
    pub fn enroll(ctx: Context<Enroll>) -> Result<()> {
        let holder = &mut ctx.accounts.holder;
        // `init_if_needed` gives the named error instead of Anchor's generic
        // "already in use" — a fresh row reads a zero wallet.
        require!(holder.wallet == Pubkey::default(), GoldError::AlreadyEnrolled);
        let c = &mut ctx.accounts.config;
        sync_config(c, &ctx.accounts.vault.to_account_info())?;
        // A wallet with no ATA yet enrolls at zero and starts tracking on its
        // first inbound transfer.
        let balance = ctx.accounts.holder_token.as_ref().map(|t| t.amount).unwrap_or(0);
        holder.wallet = ctx.accounts.wallet.key();
        holder.tracked_balance = balance;
        holder.acc_paid = c.acc_per_share;
        holder.pending = 0;
        holder.bump = ctx.bumps.holder;
        c.eligible_supply = c.eligible_supply.checked_add(balance).ok_or(GoldError::MathOverflow)?;
        c.holders = c.holders.checked_add(1).ok_or(GoldError::MathOverflow)?;
        emit!(GoldEnrolled {
            mint: c.mint,
            wallet: holder.wallet,
            tracked_balance: balance,
            eligible_supply: c.eligible_supply,
        });
        Ok(())
    }

    /// THE HOOK. Token-2022 invokes this after moving the tokens, with the
    /// accounts the validation list names. Two halves, in this order:
    ///
    /// 1. Gold's holder tracking: fold any new income, then checkpoint
    ///    whichever of the two owners is enrolled and move the tracked
    ///    balance — for a side whose token account is the owner's canonical
    ///    ATA only (audit #6). Never refuses, never creates: a missing or
    ///    foreign row is an untracked owner.
    /// 2. The paper-hands rule, when the SOURCE owner has a row (extra 9,
    ///    non-empty and ours): pass if the wallet's 7-day period is over or
    ///    this is a self-move into an `ImmutableOwner` account; otherwise
    ///    account for the outflow and REFUSE with `PaperHandsTaxDue` when the
    ///    window's excess is not prepaid. A refusal fails the transfer, so
    ///    half 1's writes are rolled back with it.
    #[interface(spl_transfer_hook_interface::execute)]
    pub fn execute(ctx: Context<Execute>, amount: u64) -> Result<()> {
        // Only inside a real transfer: Token-2022 flags both accounts while it
        // calls us, and nothing else can set that flag.
        require_transferring(&ctx.accounts.source_token.to_account_info())?;

        let src_owner = ctx.accounts.source_token.owner;
        let dst_owner = ctx.accounts.destination_token.owner;

        // ── 1. Holder tracking ─────────────────────────────────────────────
        // Audit #6: a side moves TRACKED balance only when its token account
        // is its owner's canonical ATA (`math::tracked_sides`). Rows are keyed
        // by owner, and a non-ATA account can be re-owned with
        // SetAuthority(AccountOwner) without this hook running — counting it
        // let the same tokens be tracked by two wallets. Tracked balance is
        // now exactly the enrolled wallet's ATA balance, which is also what
        // `enroll` starts it from.
        {
            let mint_key = ctx.accounts.mint.key();
            let src_tok_ai = ctx.accounts.source_token.to_account_info();
            let dst_tok_ai = ctx.accounts.destination_token.to_account_info();
            let sides = math::tracked_sides(
                is_canonical_ata(&src_tok_ai, &src_owner, &mint_key),
                is_canonical_ata(&dst_tok_ai, &dst_owner, &mint_key),
                src_owner == dst_owner,
            );
            let c = &mut ctx.accounts.config;
            sync_config(c, &ctx.accounts.vault.to_account_info())?;
            let src_ai = ctx.accounts.source_holder.to_account_info();
            let dst_ai = ctx.accounts.destination_holder.to_account_info();

            if src_owner == dst_owner {
                // A wallet moving between its own accounts: both resolved rows
                // are the same account, so load it once. ATA → side account
                // releases, side account → ATA tracks, anything else only
                // checkpoints (the index may have moved).
                if let Some(mut h) = load_holder(&src_ai, &src_owner)? {
                    math::apply_own_move(c, sides, &mut h, amount);
                    store_holder(&src_ai, &h)?;
                }
            } else {
                let mut src = load_holder(&src_ai, &src_owner)?;
                let mut dst = load_holder(&dst_ai, &dst_owner)?;
                math::apply_hooked_transfer(c, sides, src.as_mut(), dst.as_mut(), amount);
                if let Some(h) = src {
                    store_holder(&src_ai, &h)?;
                }
                if let Some(h) = dst {
                    store_holder(&dst_ai, &h)?;
                }
            }
        }

        // ── 2. The paper-hands rule ────────────────────────────────────────
        // Extra 9, ["ph", mint, source owner], is the first account past the
        // named list (see `Execute` for why it is not a field). No row ⇒
        // never claimed ⇒ never measured — the common path: every curve buy
        // (source: the curve vault) and every AMM trade (source: the pool)
        // exits here. A list without a fifth extra (none exists on chain)
        // exits the same way.
        let Some(row_ai) = ctx.remaining_accounts.first() else {
            return Ok(());
        };
        if row_ai.data_is_empty() || row_ai.owner != &crate::ID {
            return Ok(());
        }
        let mut row = load_row(row_ai)?;
        // Token-2022 derived the address from ["ph", mint, source owner], so
        // both hold for every row this program wrote; fail closed otherwise.
        require!(
            row.mint == ctx.accounts.mint.key() && row.wallet == src_owner,
            GoldError::BadRow
        );
        let now = Clock::get()?.unix_timestamp;
        // The decision itself (period over → pass; self-move into an
        // ImmutableOwner account → pass; otherwise measure against 20 % of
        // the claim per 24 h unless the excess is prepaid) is the pure
        // `paperhands::on_outflow`, host-tested there (t35u: moved verbatim
        // out of this handler so a claimer → fresh-wallet move is pinned by
        // a test, not only by reading). It reads the ImmutableOwner flag only
        // when the owners match, as before.
        let dst_ai = ctx.accounts.destination_token.to_account_info();
        if paperhands::on_outflow(
            &mut row,
            &src_owner,
            &dst_owner,
            || has_immutable_owner(&dst_ai),
            row_ai.is_writable,
            amount,
            now,
        )? {
            store_row(row_ai, &row)?;
        }
        Ok(())
    }

    /// Pay what the wallet has earned, out of the vault, signed by the
    /// vault's seeds. `accounted` falls with the vault so the next `sync`
    /// sees no phantom income.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let vault_ai = ctx.accounts.vault.to_account_info();
        sync_config(c, &vault_ai)?;
        let available = math::available(vault_ai.lamports(), Rent::get()?.minimum_balance(0));
        let pay = math::settle_claim(c, &mut ctx.accounts.holder, available);
        require!(pay > 0, GoldError::NothingToClaim);

        let mint_key = c.mint;
        let vault_seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), &[c.vault_bump]];
        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: vault_ai,
                    to: ctx.accounts.wallet.to_account_info(),
                },
                &[vault_seeds],
            ),
            pay,
        )?;
        emit!(GoldClaimed { mint: mint_key, wallet: ctx.accounts.wallet.key(), amount: pay });
        Ok(())
    }

    /// Permissionless: fold the vault's unaccounted income into the index.
    /// The hook, `enroll` and `claim` all do this on their way through; this
    /// is for a reader who wants `total_reflected` current with no trade.
    pub fn sync(ctx: Context<Sync>) -> Result<()> {
        sync_config(&mut ctx.accounts.config, &ctx.accounts.vault.to_account_info())?;
        Ok(())
    }

    // ── Appended by the fee-split pivot (§6.3): the paper-hands rule. Both
    //    are CPI-only — the launchpad's Market PDA signs, exactly as
    //    `initialize` requires — and both sit AFTER the six deployed
    //    instructions; never reorder. ──────────────────────────────────────

    /// Record a marketing-allocation claimant. The launchpad's
    /// `claim_marketing` CPIs this after each payout with the wallet's
    /// CUMULATIVE claimed total, the market PDA signing and the claimant's
    /// own signature carrying through as `payer`. A first claim creates the
    /// row and stamps `first_claim_at` — the tax period runs 7 days from here
    /// (O11); a re-claim only raises `claimed` — the live window's tallies
    /// are the wallet's own history and stay.
    pub fn enroll_allocation(ctx: Context<EnrollAllocation>, claimed_total: u64) -> Result<()> {
        let row = &mut ctx.accounts.row;
        // `claimed` is the base of the free 20%: it may only grow. A fresh row
        // reads 0 here, so this also refuses enrolling a wallet that has
        // claimed nothing (free would be 0 and every outflow taxed).
        require!(claimed_total > 0 && claimed_total >= row.claimed, GoldError::BadAmount);
        let mint_key = ctx.accounts.mint.key();
        let wallet_key = ctx.accounts.wallet.key();
        if row.wallet == Pubkey::default() {
            // Fresh (`init_if_needed` zero-fills): identity, bump and the
            // period's anchor are written exactly once.
            row.mint = mint_key;
            row.wallet = wallet_key;
            row.bump = ctx.bumps.row;
            row.first_claim_at = Clock::get()?.unix_timestamp;
        } else {
            // The seeds already bind both; the check makes a posing account a
            // named refusal instead of a silent re-key.
            require!(row.mint == mint_key && row.wallet == wallet_key, GoldError::BadRow);
        }
        row.claimed = claimed_total;
        emit!(RowEnrolled { mint: mint_key, wallet: wallet_key, claimed: claimed_total });
        Ok(())
    }

    /// Buy allowance. The launchpad's `pay_paper_hands_tax` CPIs this FIRST,
    /// then moves the tax out of the payer's account (three ways by the
    /// launch's split), so the tax transfer and the sell it covers both land
    /// inside the window this grant anchors. The row must exist: a wallet
    /// that never claimed has nothing to buy allowance against (`BadRow`).
    pub fn grant_excess(ctx: Context<GrantExcess>, excess: u64, tax: u64) -> Result<()> {
        let row_ai = ctx.accounts.row.to_account_info();
        require!(!row_ai.data_is_empty() && row_ai.owner == &crate::ID, GoldError::BadRow);
        let mint_key = ctx.accounts.mint.key();
        let wallet_key = ctx.accounts.wallet.key();
        let mut row = load_row(&row_ai)?;
        require!(row.mint == mint_key && row.wallet == wallet_key, GoldError::BadRow);
        let now = Clock::get()?.unix_timestamp;
        paperhands::apply_grant(&mut row, excess, tax, now)?;
        store_row(&row_ai, &row)?;
        emit!(ExcessGranted { mint: mint_key, wallet: wallet_key, excess, tax });
        Ok(())
    }
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */

/// `math::sync` against the vault's live balance; emits when it folded.
fn sync_config(c: &mut GoldConfig, vault: &AccountInfo) -> Result<u64> {
    let available = math::available(vault.lamports(), Rent::get()?.minimum_balance(0));
    let delta = math::sync(c, available);
    if delta > 0 {
        emit!(GoldSynced {
            mint: c.mint,
            delta,
            eligible_supply: c.eligible_supply,
            total_reflected: c.total_reflected,
        });
    }
    Ok(delta)
}

fn require_transferring(token_account: &AccountInfo) -> Result<()> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    let ext = st
        .get_extension::<TransferHookAccount>()
        .map_err(|_| GoldError::NotTransferring)?;
    require!(bool::from(ext.transferring), GoldError::NotTransferring);
    Ok(())
}

/// The mint hooks to THIS program with no authority. Not "exactly one
/// extension" — that stricter shape is the launchpad's check
/// (`GoldMintExtensions`); this program only needs to know the hook it will
/// be invoked through is its own and cannot be moved.
fn require_gold_hooked_mint(mint: &AccountInfo) -> Result<()> {
    require!(mint.owner == &anchor_spl::token_2022::ID, GoldError::MintNotHooked);
    let data = mint.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Mint>::unpack(&data)?;
    let hook = st.get_extension::<TransferHook>().map_err(|_| GoldError::MintNotHooked)?;
    require!(
        Option::<Pubkey>::from(hook.program_id) == Some(crate::ID)
            && Option::<Pubkey>::from(hook.authority).is_none(),
        GoldError::MintNotHooked
    );
    Ok(())
}

/// A row this program wrote for `owner`, or None when the resolved address
/// is empty or not ours (never enrolled). The address was derived by
/// Token-2022 from ["holder", mint, owner], so the wallet check is belt to
/// the seeds' braces.
fn load_holder(ai: &AccountInfo, owner: &Pubkey) -> Result<Option<HolderState>> {
    if ai.data_is_empty() || ai.owner != &crate::ID {
        return Ok(None);
    }
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let h = HolderState::try_deserialize(&mut slice)?;
    if h.wallet != *owner {
        return Ok(None);
    }
    Ok(Some(h))
}

fn store_holder(ai: &AccountInfo, h: &HolderState) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut slice: &mut [u8] = &mut data;
    h.try_serialize(&mut slice)?;
    Ok(())
}

/// Whether `token_account` is `owner`'s canonical associated token account
/// for `mint` under the token program that owns it (Token-2022 here). Such an
/// account is created `ImmutableOwner`, so it can never change hands without
/// a hooked transfer — the only kind of account whose balance the holder
/// tracking may follow (audit #6).
fn is_canonical_ata(token_account: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> bool {
    anchor_spl::associated_token::get_associated_token_address_with_program_id(
        owner,
        mint,
        token_account.owner,
    ) == *token_account.key
}

/// Whether a token account carries `ImmutableOwner` — the one extension
/// that makes Token-2022 refuse `SetAuthority(AccountOwner)` on it.
fn has_immutable_owner(token_account: &AccountInfo) -> Result<bool> {
    let data = token_account.try_borrow_data()?;
    let st = StateWithExtensions::<Token2022Account>::unpack(&data)?;
    Ok(st.get_extension::<ImmutableOwner>().is_ok())
}

/// A paper-hands row this program wrote. The caller has already ruled out an
/// empty or foreign account; the discriminator check inside
/// `try_deserialize` rules out anything else we own (a `HolderState` cannot
/// sit at a ["ph", …] address — different seeds — but fail closed anyway).
/// Mint and wallet are the caller's checks, with the named `BadRow`.
fn load_row(ai: &AccountInfo) -> Result<PaperHandsRow> {
    let data = ai.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    Ok(PaperHandsRow::try_deserialize(&mut slice)?)
}

fn store_row(ai: &AccountInfo, row: &PaperHandsRow) -> Result<()> {
    let mut data = ai.try_borrow_mut_data()?;
    let mut slice: &mut [u8] = &mut data;
    row.try_serialize(&mut slice)?;
    Ok(())
}

/* ── Accounts ─────────────────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct Initialize<'info> {
    /// The launchpad's Market PDA for this mint, signing through the
    /// `create_launch_gold` CPI: only the venue opens a Gold market here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    /// The launch creator, whose signature carries through the CPI chain:
    /// pays the config, the vault's rent floor and the validation account,
    /// and becomes `GoldConfig.creator`.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = payer,
        space = 8 + GoldConfig::INIT_SPACE,
        seeds = [CONFIG_SEED, mint.key().as_ref()],
        bump
    )]
    pub config: Box<Account<'info, GoldConfig>>,
    /// The reflection vault — system-owned, dataless. See the module header.
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: ["extra-account-metas", mint] — created and written here.
    #[account(mut, seeds = [EXTRA_ACCOUNT_METAS_SEED, mint.key().as_ref()], bump)]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetGoldHour<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED, config.mint.as_ref()],
        bump = config.bump,
        has_one = creator @ GoldError::Unauthorized,
    )]
    pub config: Account<'info, GoldConfig>,
    pub creator: Signer<'info>,
    /// CHECK: the launchpad's ["creator_handoff", mint] — APPENDED 2026-11-16
    /// (D4), read only. The seeds pin the one address for this config's mint
    /// under the launchpad's id, so it can be neither left out nor swapped;
    /// the handler reads only its owner and whether it holds data.
    #[account(
        seeds = [LAUNCHPAD_HANDOFF_SEED, config.mint.as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub creator_handoff: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Enroll<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump, has_one = mint)]
    pub config: Box<Account<'info, GoldConfig>>,
    #[account(seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// The wallet enrolling itself — pays its row and is the only identity
    /// that can be enrolled by this signature, so nobody opens a row on
    /// someone else.
    #[account(mut)]
    pub wallet: Signer<'info>,
    /// The wallet's ATA of the mint — the balance tracking starts from.
    /// Optional: a wallet that holds nothing yet has no ATA and enrolls at 0.
    #[account(
        associated_token::mint = mint,
        associated_token::authority = wallet,
        associated_token::token_program = token_program,
    )]
    pub holder_token: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(
        init_if_needed,
        payer = wallet,
        space = 8 + HolderState::INIT_SPACE,
        seeds = [HOLDER_SEED, config.mint.as_ref(), wallet.key().as_ref()],
        bump
    )]
    pub holder: Box<Account<'info, HolderState>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Execute's NAMED account list: the interface's five, then the first four of
/// this program's five extras in the order `initialize` wrote them.
///
/// The FIFTH extra — 9: ["ph", mint, source owner], the paper-hands row — is
/// deliberately NOT a field: it arrives in `ctx.remaining_accounts[0]`. The
/// deployed `execute` definition (these nine accounts) is pinned byte-for-
/// byte by scripts/verify-deployed-idl-parity.ts §B, and Anchor hands every
/// account past the named list to `remaining_accounts` untouched, so the
/// hook reads extra 9 there under the same "empty ⇒ absent" rule the holder
/// rows use (and checks the writable flag itself — see `execute`). Token-2022
/// resolves and verifies extra 9 against the validation list before it
/// invokes this program, exactly as it does the other four; a client that
/// builds the list by hand (`goldHookAccountMetas`) must now derive five.
#[derive(Accounts)]
pub struct Execute<'info> {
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
    /// ["gold", mint] (extra 5) — exists for every hooked mint, written by
    /// `initialize` before a single unit was minted.
    #[account(mut, seeds = [CONFIG_SEED, mint.key().as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, GoldConfig>>,
    /// ["gold_vault", mint] (extra 6) — read for its balance.
    #[account(seeds = [VAULT_SEED, mint.key().as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: ["holder", mint, source owner] (extra 7), resolved by
    /// Token-2022 from the validation list; empty when never enrolled.
    #[account(mut)]
    pub source_holder: UncheckedAccount<'info>,
    /// CHECK: ["holder", mint, destination owner] (extra 8); same rule.
    #[account(mut)]
    pub destination_holder: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Box<Account<'info, GoldConfig>>,
    #[account(mut, seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(
        mut,
        seeds = [HOLDER_SEED, config.mint.as_ref(), wallet.key().as_ref()],
        bump = holder.bump,
        has_one = wallet @ GoldError::Unauthorized,
    )]
    pub holder: Box<Account<'info, HolderState>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Sync<'info> {
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref()], bump = config.bump)]
    pub config: Account<'info, GoldConfig>,
    #[account(seeds = [VAULT_SEED, config.mint.as_ref()], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
}

/* ── Appended by the fee-split pivot (§6.3) ───────────────────────────────── */

/// `enroll_allocation`'s accounts. CPI-only by construction: `market` must be
/// the launchpad's signing Market PDA for this mint.
#[derive(Accounts)]
pub struct EnrollAllocation<'info> {
    /// The launchpad's Market PDA for this mint, signing through the
    /// `claim_marketing` CPI: only the venue records a claimant here.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    /// Pays the row's rent on its first creation — today the claimant itself,
    /// whose signature carries through the CPI chain. Who pays is the
    /// launchpad's call per trade, NOT a rule of this program: the payer is
    /// not bound to `wallet` so a sponsored row stays possible without a
    /// redeploy (CLAUDE.md: gas policy is a business decision, never a
    /// contract constant).
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the wallet being enrolled — the claimant. Key only; it is the
    /// row's seed and its `wallet` field. The market signature is what
    /// authorises naming it.
    pub wallet: UncheckedAccount<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + PaperHandsRow::INIT_SPACE,
        seeds = [PH_SEED, mint.key().as_ref(), wallet.key().as_ref()],
        bump
    )]
    pub row: Box<Account<'info, PaperHandsRow>>,
    pub system_program: Program<'info, System>,
}

/// `grant_excess`'s accounts. CPI-only by construction, as above.
#[derive(Accounts)]
pub struct GrantExcess<'info> {
    /// The launchpad's Market PDA for this mint, signing through the
    /// `pay_paper_hands_tax` CPI.
    #[account(
        seeds = [LAUNCHPAD_MARKET_SEED, mint.key().as_ref()],
        bump,
        seeds::program = LAUNCHPAD_PROGRAM_ID,
    )]
    pub market: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: the wallet whose window is being granted — key only; it seeds
    /// `row` below and must match the row's `wallet` field.
    pub wallet: UncheckedAccount<'info>,
    /// CHECK: ["ph", mint, wallet] — address-bound by the seeds, but
    /// UNCHECKED so a missing row reads as the named `BadRow` rather than
    /// Anchor's generic not-initialised; ownership, discriminator, mint and
    /// wallet are verified in the handler.
    #[account(mut, seeds = [PH_SEED, mint.key().as_ref(), wallet.key().as_ref()], bump)]
    pub row: UncheckedAccount<'info>,
}
