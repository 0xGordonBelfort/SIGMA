//! Sigma Bounty Escrow — per-bounty custody for Bag Work.
//!
//! A poster funds a fixed reward (native SOL or ANY SPL mint — USDC and
//! platform meme coins alike) into a per-bounty PDA at creation, atomically.
//! The poster approves up to `winners` claimers on-chain — each approval
//! mints a ClaimTicket PDA pinned to that claimer. `redeem` is then
//! PERMISSIONLESS but can only ever pay a ticket's recorded claimer their
//! fixed share; `refund` can only ever pay the poster. No instruction moves
//! funds anywhere else. See BOUNTY_ESCROW_SPEC.md.
//!
//! Trust model — the deadline is the boundary. Every bounty carries a
//! required `refund_after` (≤ 1 year). BEFORE it, the poster alone controls
//! approvals; the config authority cannot touch the bounty at all.
//! AFTER it, `refund` turns permissionless (to the poster only) and the
//! authority may arbitrate approvals/revokes/closes for vanished posters —
//! it still can't ticket itself or redirect funds, but it does choose who
//! gets paid past the deadline, so authority custody (multisig) matters.
//!
//! Approval model: option (b) from the spec — ON-CHAIN approve. Rationale:
//! the app's redeem is claimer-initiated (worker clicks "Redeem share" and
//! signs), so the chain must know who was approved; off-chain-only approval
//! would let any claimer pay themselves. The poster is already in-app when
//! they click Approve (SubmissionsModal), so poster-signed `approve_claim`
//! slots into the existing flow with one extra wallet signature.
//!
//! Invariants:
//!   • funds in  == `amount`, moved inside `create_bounty` (no fake deposits:
//!     a Bounty account existing IS proof the pool is in custody)
//!   • funds out == ticketed shares (floor(amount/winners) each, ≤ winners of
//!     them) to claimers + the remainder to the poster — nothing else, ever
//!   • a ticket pays once (closed on redeem) and only its own claimer
//!   • approve ≤ winners; paid ≤ approved; paid == winners → Released
//!   • refund only when nothing approved is unpaid; poster-signed, or
//!     permissionless after `refund_after` (funds still go to the poster)
//!   • a ticket can be revoked (slot + refund unblocked) only after the
//!     claimer had a 7-day grace window to redeem
//!   • no bounty can strand: the deadline is mandatory, so refund is always
//!     eventually permissionless and stuck tickets are always revocable
//!
//! ──────────────────────────────────────────────────────────────────────────
//! FIRST DRAFT for joint review. Before devnet deploy: `anchor build`, copy
//! the IDL into src/lib/bagwork/bounty_escrow.json, regenerate IX_DISC +
//! account metas in src/lib/bagwork/escrow.ts, wire approve_claim into the
//! SubmissionsModal approve flow, then threat-model + external audit before
//! mainnet (real funds).
//! ──────────────────────────────────────────────────────────────────────────

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer as SplTransfer};

pub mod constants;
pub mod errors;
pub mod events;
pub mod math;
pub mod state;

use constants::*;
use errors::BountyError;
use events::*;
use state::*;

declare_id!("j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma"); // devnet deploy keypair

#[program]
pub mod bounty_escrow {
    use super::*;

    /// One-time: create the global Config. `authority` is intended to be a
    /// multisig — ⚠️ multisig is deferred future work, not a current control (docs/custom-pairs.md §5.7e-f); today it is a
    /// plain keypair that is also the upgrade authority. It can pause new
    /// bounties and, ONLY after a bounty's refund
    /// deadline, arbitrate approvals/revokes — it has no path that moves
    /// funds anywhere but a ticketed claimer or a poster. Callable only by
    /// the program's upgrade authority, so the config slot can't be
    /// front-run on a fresh deploy.
    pub fn initialize_config(ctx: Context<InitializeConfig>, authority: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.authority = authority;
        c.paused = false;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Authority-only. Pausing blocks NEW bounties only — approvals, redeems
    /// and refunds always stay live so funds can never be trapped.
    pub fn set_paused(ctx: Context<AdminConfig>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        Ok(())
    }

    /// Authority-only handover (e.g. rotating to a multisig — see the note on
    /// `initialize_config`; that rotation has not happened).
    pub fn set_authority(ctx: Context<AdminConfig>, new_authority: Pubkey) -> Result<()> {
        ctx.accounts.config.authority = new_authority;
        Ok(())
    }

    /// Poster funds a bounty — atomically. The reward mint is expressed by
    /// ACCOUNTS, not ix data: no `mint` account → native SOL onto the Bounty
    /// PDA; `mint` present → SPL transfer into the ["vault", bounty] token
    /// account owned by the Bounty PDA.
    ///
    /// `winners` fixes the slot count; each winner's share is
    /// floor(amount / winners), snapshotted here. For native SOL that share
    /// must be at least `Rent::minimum_balance(0)` (`ShareBelowRentFloor`), or
    /// a fresh claimer wallet could never receive it. `refund_after` (unix
    /// time, required, ≤ 1 year out) is when `refund` turns permissionless.
    pub fn create_bounty(
        ctx: Context<CreateBounty>,
        bounty_id: String,
        amount: u64,
        winners: u16,
        refund_after: i64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, BountyError::Paused);
        require!(
            !bounty_id.is_empty() && bounty_id.len() <= MAX_BOUNTY_ID_LEN,
            BountyError::InvalidBountyId
        );
        // amount > 0, winners in 1..=50, share = floor(amount/winners) > 0.
        let share = math::share_for(amount, winners)?;
        // A real deadline is REQUIRED (≤ 1 year out): it's the escape hatch
        // (permissionless refund) AND the trust boundary (authority may only
        // arbitrate after it) — no bounty can ever strand.
        let now = Clock::get()?.unix_timestamp;
        require!(
            math::refund_deadline_ok(now, refund_after),
            BountyError::InvalidDeadline
        );
        // Checked after the deadline so the older guards keep their
        // precedence. A native-SOL share lands on the claimer's wallet; below the
        // rent-exempt minimum for an empty account it can never be credited
        // to a fresh wallet, so `redeem` would fail for ever (audit #23).
        if ctx.accounts.mint.is_none() {
            math::check_sol_share_rent_floor(share, Rent::get()?.minimum_balance(0))?;
        }

        // Move the pool into custody — inside this instruction, so a Bounty
        // account can never exist unfunded.
        let mint_key = match &ctx.accounts.mint {
            None => {
                // Native SOL: the SPL account set must be absent, and the pool
                // rides on the Bounty PDA above its rent reserve.
                require!(
                    ctx.accounts.poster_token.is_none() && ctx.accounts.vault_token.is_none(),
                    BountyError::WrongCurrencyAccounts
                );
                system_program::transfer(
                    CpiContext::new(
                        ctx.accounts.system_program.to_account_info(),
                        system_program::Transfer {
                            from: ctx.accounts.poster.to_account_info(),
                            to: ctx.accounts.bounty.to_account_info(),
                        },
                    ),
                    amount,
                )?;
                None
            }
            Some(mint) => {
                let poster_token = ctx
                    .accounts
                    .poster_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let vault = ctx
                    .accounts
                    .vault_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                // The vault's mint/authority are enforced by its init
                // constraints; the source must be the poster's account of the
                // same mint (its owner signs the transfer CPI).
                require!(
                    poster_token.mint == mint.key(),
                    BountyError::WrongTokenAccounts
                );
                token::transfer(
                    CpiContext::new(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: poster_token.to_account_info(),
                            to: vault.to_account_info(),
                            authority: ctx.accounts.poster.to_account_info(),
                        },
                    ),
                    amount,
                )?;
                Some(mint.key())
            }
        };

        let b = &mut ctx.accounts.bounty;
        b.poster = ctx.accounts.poster.key();
        b.mint = mint_key;
        b.amount = amount;
        b.share = share;
        b.winners = winners;
        b.approved = 0;
        b.paid = 0;
        b.state = BountyState::Funded;
        b.refund_after = refund_after;
        // The PDA was created rent-exempt this instruction; everything above
        // that floor is pool money. (SPL bounties simply never dip below it.)
        b.rent_reserve = Rent::get()?.minimum_balance(8 + Bounty::INIT_SPACE);
        b.bump = ctx.bumps.bounty;
        b.bounty_id = bounty_id;

        emit!(BountyCreated {
            bounty: b.key(),
            poster: b.poster,
            mint: b.mint,
            amount,
            share,
            winners,
            refund_after,
        });
        Ok(())
    }

    /// Approve ONE claimer, consuming a winner slot and minting the
    /// ClaimTicket that `redeem` will pay against. One ticket per claimer per
    /// bounty — the PDA seed makes double-approval impossible.
    ///
    /// Trust boundary: BEFORE `refund_after` only the POSTER can approve.
    /// AFTER it the config authority may arbitrate too (a worker whose
    /// poster vanished can still be paid) — but by then the poster has had
    /// the whole bounty lifetime to approve or permissionlessly-refundable
    /// funds are already reclaimable, so the authority can never front-run
    /// a live poster's slots. The authority can also never ticket itself.
    pub fn approve_claim(ctx: Context<ApproveClaim>) -> Result<()> {
        let b = &mut ctx.accounts.bounty;
        require!(b.state == BountyState::Funded, BountyError::WrongState);
        require!(b.approved < b.winners, BountyError::SlotsFull);
        let signer = ctx.accounts.approver.key();
        let authority = ctx.accounts.config.authority;
        let now = Clock::get()?.unix_timestamp;
        if signer != b.poster {
            require!(signer == authority, BountyError::Unauthorized);
            require!(math::deadline_passed(now, b.refund_after), BountyError::AuthorityTooEarly);
        }
        let claimer = ctx.accounts.claimer.key();
        require!(claimer != b.poster, BountyError::SelfAward);
        require!(claimer != authority, BountyError::SelfAward);

        b.approved = b.approved.checked_add(1).ok_or(BountyError::MathOverflow)?;

        let t = &mut ctx.accounts.ticket;
        t.bounty = b.key();
        t.claimer = claimer;
        t.share = b.share;
        t.approved_at = now;
        t.bump = ctx.bumps.ticket;

        emit!(ClaimApproved {
            bounty: b.key(),
            claimer: t.claimer,
            share: t.share,
            approved: b.approved,
            winners: b.winners,
        });
        Ok(())
    }

    /// Un-approve a stuck or mistaken ticket (e.g. a claimer address whose
    /// ATA can never init, or a fat-fingered wallet) so the slot — and
    /// eventually `refund` — unblocks. Poster or authority (authority again
    /// only after `refund_after`), and NEVER before the claimer has had a
    /// full 7-day grace window to redeem, so a real winner can't be stiffed
    /// by a quick approve→revoke. The ticket's rent returns to the poster.
    pub fn revoke_claim(ctx: Context<RevokeClaim>) -> Result<()> {
        let b = &mut ctx.accounts.bounty;
        require!(b.state == BountyState::Funded, BountyError::WrongState);
        let signer = ctx.accounts.caller.key();
        let now = Clock::get()?.unix_timestamp;
        if signer != b.poster {
            require!(
                signer == ctx.accounts.config.authority,
                BountyError::Unauthorized
            );
            require!(math::deadline_passed(now, b.refund_after), BountyError::AuthorityTooEarly);
        }
        require!(
            math::revoke_unlocked(now, ctx.accounts.ticket.approved_at),
            BountyError::RevokeTooSoon
        );

        b.approved = b.approved.checked_sub(1).ok_or(BountyError::MathOverflow)?;

        emit!(ClaimRevoked {
            bounty: b.key(),
            claimer: ctx.accounts.ticket.claimer,
            approved: b.approved,
        });
        Ok(())
    }

    /// PERMISSIONLESS settle of one approved ticket — any signer may crank it
    /// (normally the claimer themselves), but the share can only ever land on
    /// the ticket's recorded claimer: SOL to their wallet, SPL to their ATA
    /// (created here if they've never held the reward coin — the tx signer
    /// pays that one-time rent). The ticket closes on success (rent back to
    /// the poster), so it can never pay twice.
    pub fn redeem(ctx: Context<Redeem>) -> Result<()> {
        require!(
            ctx.accounts.bounty.state == BountyState::Funded,
            BountyError::WrongState
        );
        let share = ctx.accounts.ticket.share;

        match ctx.accounts.bounty.mint {
            None => {
                require!(
                    ctx.accounts.vault_token.is_none() && ctx.accounts.claimer_token.is_none(),
                    BountyError::WrongCurrencyAccounts
                );
                debit_bounty_lamports(
                    &ctx.accounts.bounty,
                    &ctx.accounts.claimer.to_account_info(),
                    share,
                )?;
            }
            Some(expected_mint) => {
                let mint = ctx
                    .accounts
                    .mint
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                require!(mint.key() == expected_mint, BountyError::WrongTokenAccounts);
                let vault = ctx
                    .accounts
                    .vault_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let claimer_token = ctx
                    .accounts
                    .claimer_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let b = &ctx.accounts.bounty;
                let seeds: &[&[u8]] = &[BOUNTY_SEED, b.bounty_id.as_bytes(), &[b.bump]];
                token::transfer(
                    CpiContext::new_with_signer(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: vault.to_account_info(),
                            to: claimer_token.to_account_info(),
                            authority: b.to_account_info(),
                        },
                        &[seeds],
                    ),
                    share,
                )?;
            }
        }

        let b = &mut ctx.accounts.bounty;
        b.paid = b.paid.checked_add(1).ok_or(BountyError::MathOverflow)?;
        let released = b.paid == b.winners;
        if released {
            b.state = BountyState::Released;
        }

        emit!(ShareRedeemed {
            bounty: b.key(),
            claimer: ctx.accounts.ticket.claimer,
            share,
            paid: b.paid,
            winners: b.winners,
            released,
        });
        Ok(())
    }

    /// Return everything still in custody to the poster and mark Refunded.
    /// Allowed while Funded with no approved-but-unpaid tickets outstanding
    /// (`approved == paid`) — so no worker who earned a share can be stiffed.
    /// Signed by the poster, or by ANYONE once `refund_after` has passed
    /// (the funds still go to the poster either way).
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let b = &ctx.accounts.bounty;
            require!(b.state == BountyState::Funded, BountyError::WrongState);
            require!(b.approved == b.paid, BountyError::UnpaidApprovals);
            let caller = ctx.accounts.caller.key();
            if caller != b.poster {
                // Deadline is guaranteed nonzero at create — a permissionless
                // escape hatch always eventually exists.
                require!(math::deadline_passed(now, b.refund_after), BountyError::RefundLocked);
            }
        }

        let returned = match ctx.accounts.bounty.mint {
            None => {
                require!(
                    ctx.accounts.vault_token.is_none(),
                    BountyError::WrongCurrencyAccounts
                );
                let b_ai = ctx.accounts.bounty.to_account_info();
                let remaining =
                    math::refundable_lamports(b_ai.lamports(), ctx.accounts.bounty.rent_reserve)?;
                debit_bounty_lamports(
                    &ctx.accounts.bounty,
                    &ctx.accounts.poster.to_account_info(),
                    remaining,
                )?;
                remaining
            }
            Some(expected_mint) => {
                let vault = ctx
                    .accounts
                    .vault_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let poster_token = ctx
                    .accounts
                    .poster_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                require!(
                    poster_token.mint == expected_mint
                        && poster_token.owner == ctx.accounts.bounty.poster,
                    BountyError::WrongTokenAccounts
                );
                let b = &ctx.accounts.bounty;
                let seeds: &[&[u8]] = &[BOUNTY_SEED, b.bounty_id.as_bytes(), &[b.bump]];
                let remaining = vault.amount;
                token::transfer(
                    CpiContext::new_with_signer(
                        token_program.to_account_info(),
                        SplTransfer {
                            from: vault.to_account_info(),
                            to: poster_token.to_account_info(),
                            authority: b.to_account_info(),
                        },
                        &[seeds],
                    ),
                    remaining,
                )?;
                // Close the emptied vault — its rent also returns to the poster.
                token::close_account(CpiContext::new_with_signer(
                    token_program.to_account_info(),
                    CloseAccount {
                        account: vault.to_account_info(),
                        destination: ctx.accounts.poster.to_account_info(),
                        authority: b.to_account_info(),
                    },
                    &[seeds],
                ))?;
                remaining
            }
        };

        let b = &mut ctx.accounts.bounty;
        b.state = BountyState::Refunded;
        emit!(BountyRefunded {
            bounty: b.key(),
            poster: b.poster,
            returned,
        });
        Ok(())
    }

    /// Reclaim what's left once the bounty is terminal (Released or
    /// Refunded): SPL dust (amount % winners) sweeps to the poster's token
    /// account and the vault closes; the Bounty account itself closes, which
    /// returns its rent plus any SOL dust to the poster automatically.
    /// Signed by the poster, or by the config authority as janitor for
    /// vanished posters — everything still lands on the poster regardless.
    pub fn close_bounty(ctx: Context<CloseBounty>) -> Result<()> {
        let b = &ctx.accounts.bounty;
        require!(
            matches!(b.state, BountyState::Released | BountyState::Refunded),
            BountyError::WrongState
        );
        let signer = ctx.accounts.caller.key();
        require!(
            signer == b.poster || signer == ctx.accounts.config.authority,
            BountyError::Unauthorized
        );

        if let Some(expected_mint) = b.mint {
            // A vault still exists only on the Released path (refund already
            // closed it) — and there it MUST be passed, swept and closed, or
            // the dust would strand forever behind a closed Bounty account.
            if b.state == BountyState::Released {
                require!(
                    ctx.accounts.vault_token.is_some(),
                    BountyError::WrongCurrencyAccounts
                );
            }
            if let Some(vault) = ctx.accounts.vault_token.as_ref() {
                let poster_token = ctx
                    .accounts
                    .poster_token
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                let token_program = ctx
                    .accounts
                    .token_program
                    .as_ref()
                    .ok_or(BountyError::WrongCurrencyAccounts)?;
                require!(
                    poster_token.mint == expected_mint && poster_token.owner == b.poster,
                    BountyError::WrongTokenAccounts
                );
                let seeds: &[&[u8]] = &[BOUNTY_SEED, b.bounty_id.as_bytes(), &[b.bump]];
                if vault.amount > 0 {
                    token::transfer(
                        CpiContext::new_with_signer(
                            token_program.to_account_info(),
                            SplTransfer {
                                from: vault.to_account_info(),
                                to: poster_token.to_account_info(),
                                authority: b.to_account_info(),
                            },
                            &[seeds],
                        ),
                        vault.amount,
                    )?;
                }
                token::close_account(CpiContext::new_with_signer(
                    token_program.to_account_info(),
                    CloseAccount {
                        account: vault.to_account_info(),
                        destination: ctx.accounts.poster.to_account_info(),
                        authority: b.to_account_info(),
                    },
                    &[seeds],
                ))?;
            }
        }

        emit!(BountyClosed {
            bounty: b.key(),
            poster: b.poster,
        });
        Ok(())
    }
}

/// Move lamports OUT of the program-owned Bounty PDA, never dipping below its
/// rent reserve. Direct manipulation is valid because this program owns the PDA.
fn debit_bounty_lamports<'info>(
    bounty: &Account<'info, Bounty>,
    dest: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bounty_ai = bounty.to_account_info();
    let after = math::lamports_after_debit(bounty_ai.lamports(), amount, bounty.rent_reserve)?;
    **bounty_ai.try_borrow_mut_lamports()? = after;
    **dest.try_borrow_mut_lamports()? = dest
        .lamports()
        .checked_add(amount)
        .ok_or(BountyError::MathOverflow)?;
    Ok(())
}

/* ── Account contexts ───────────────────────────────────────────────────── */

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Anti-front-run: only the program's upgrade authority can claim the
    /// config singleton on a fresh deploy.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ BountyError::Unauthorized)]
    pub program: Program<'info, crate::program::BountyEscrow>,
    #[account(constraint = program_data.upgrade_authority_address == Some(payer.key()) @ BountyError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ BountyError::Unauthorized)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(bounty_id: String)]
pub struct CreateBounty<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = poster,
        space = 8 + Bounty::INIT_SPACE,
        seeds = [BOUNTY_SEED, bounty_id.as_bytes()],
        bump
    )]
    pub bounty: Account<'info, Bounty>,
    #[account(mut)]
    pub poster: Signer<'info>,
    // ── SPL path (all None for native-SOL rewards) ──
    pub mint: Option<Account<'info, Mint>>,
    /// Poster's token account for `mint` — the deposit source.
    #[account(mut)]
    pub poster_token: Option<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = poster,
        seeds = [VAULT_SEED, bounty.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = bounty
    )]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ApproveClaim<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [BOUNTY_SEED, bounty.bounty_id.as_bytes()],
        bump = bounty.bump
    )]
    pub bounty: Account<'info, Bounty>,
    /// The winner being approved. Recorded on the ticket — redeem can only
    /// ever pay this account (or its ATA).
    /// CHECK: any wallet; validated socially by the approving poster.
    pub claimer: UncheckedAccount<'info>,
    #[account(
        init,
        payer = approver,
        space = 8 + ClaimTicket::INIT_SPACE,
        seeds = [CLAIM_SEED, bounty.key().as_ref(), claimer.key().as_ref()],
        bump
    )]
    pub ticket: Account<'info, ClaimTicket>,
    /// Poster or config.authority — enforced in the handler.
    #[account(mut)]
    pub approver: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeClaim<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [BOUNTY_SEED, bounty.bounty_id.as_bytes()],
        bump = bounty.bump
    )]
    pub bounty: Account<'info, Bounty>,
    #[account(
        mut,
        seeds = [CLAIM_SEED, bounty.key().as_ref(), ticket.claimer.as_ref()],
        bump = ticket.bump,
        constraint = ticket.bounty == bounty.key() @ BountyError::WrongTokenAccounts,
        close = poster
    )]
    pub ticket: Account<'info, ClaimTicket>,
    /// Receives the ticket's rent back on close.
    /// CHECK: pinned to the bounty's poster.
    #[account(mut, address = bounty.poster @ BountyError::Unauthorized)]
    pub poster: UncheckedAccount<'info>,
    /// Poster or config.authority (post-deadline) — enforced in the handler.
    pub caller: Signer<'info>,
}

#[derive(Accounts)]
pub struct Redeem<'info> {
    #[account(
        mut,
        seeds = [BOUNTY_SEED, bounty.bounty_id.as_bytes()],
        bump = bounty.bump
    )]
    pub bounty: Account<'info, Bounty>,
    #[account(
        mut,
        seeds = [CLAIM_SEED, bounty.key().as_ref(), ticket.claimer.as_ref()],
        bump = ticket.bump,
        constraint = ticket.bounty == bounty.key() @ BountyError::WrongTokenAccounts,
        close = poster
    )]
    pub ticket: Account<'info, ClaimTicket>,
    /// Receives the ticket's rent back on close.
    /// CHECK: pinned to the bounty's poster.
    #[account(mut, address = bounty.poster @ BountyError::Unauthorized)]
    pub poster: UncheckedAccount<'info>,
    /// The approved winner — SOL lands here directly; for SPL rewards this is
    /// the ATA authority.
    /// CHECK: pinned to the ticket's recorded claimer.
    #[account(mut, address = ticket.claimer @ BountyError::Unauthorized)]
    pub claimer: UncheckedAccount<'info>,
    /// Anyone may crank; pays the claimer's one-time ATA rent when needed.
    #[account(mut)]
    pub payer: Signer<'info>,
    // ── SPL path (all None for native-SOL rewards) ──
    pub mint: Option<Account<'info, Mint>>,
    #[account(mut, seeds = [VAULT_SEED, bounty.key().as_ref()], bump)]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = claimer
    )]
    pub claimer_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
    pub associated_token_program: Option<Program<'info, AssociatedToken>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(
        mut,
        seeds = [BOUNTY_SEED, bounty.bounty_id.as_bytes()],
        bump = bounty.bump
    )]
    pub bounty: Account<'info, Bounty>,
    /// Poster anytime; anyone once `refund_after` passes — handler-enforced.
    pub caller: Signer<'info>,
    /// The ONLY destination refunds can pay.
    /// CHECK: pinned to the bounty's poster.
    #[account(mut, address = bounty.poster @ BountyError::Unauthorized)]
    pub poster: UncheckedAccount<'info>,
    // ── SPL path (all None for native-SOL rewards) ──
    #[account(mut, seeds = [VAULT_SEED, bounty.key().as_ref()], bump)]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    /// Poster's token account for the reward mint — mint/owner checked in the
    /// handler.
    #[account(mut)]
    pub poster_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}

#[derive(Accounts)]
pub struct CloseBounty<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [BOUNTY_SEED, bounty.bounty_id.as_bytes()],
        bump = bounty.bump,
        close = poster
    )]
    pub bounty: Account<'info, Bounty>,
    /// Poster or config.authority — enforced in the handler.
    pub caller: Signer<'info>,
    /// Receives everything (rent + any dust) regardless of who signs.
    /// CHECK: pinned to the bounty's poster.
    #[account(mut, address = bounty.poster @ BountyError::Unauthorized)]
    pub poster: UncheckedAccount<'info>,
    // ── SPL Released path: sweep dust + close the vault ──
    #[account(mut, seeds = [VAULT_SEED, bounty.key().as_ref()], bump)]
    pub vault_token: Option<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub poster_token: Option<Account<'info, TokenAccount>>,
    pub token_program: Option<Program<'info, Token>>,
}
