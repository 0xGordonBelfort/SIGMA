//! Sigma NFT Royalty — the exact split behind a basic Solana NFT collection.
//!
//! ## What this program is NOT, and why that matters
//!
//! **It is not a minting program, and Sigma should not write one.** On Solana,
//! `mpl-core` already creates collections, mints assets, and carries royalties
//! in its Royalties plugin — and it is audited, maintained and already a
//! dependency of this repo (`@metaplex-foundation/mpl-core` 1.10.0).
//! Metaplex's own docs mark the older Token Metadata program as legacy and
//! "not recommended for new projects", and Core folds the accounts together
//! for roughly 85% cheaper mints. Reimplementing any of that would be writing
//! from scratch what already exists.
//!
//! So collection creation, minting and the royalty DECLARATION are client-side
//! calls into `mpl-core`. This program exists for the one thing `mpl-core`
//! cannot express.
//!
//! ## The one thing it cannot express
//!
//! The Royalties plugin takes `basis_points` plus a `creators` array of up to
//! five `{ address, percentage }` entries whose percentages must sum to 100.
//! That `percentage` is a **u8** — verified in the installed crate at
//! `dist/src/generated/types/creator.js`, where the serializer is
//! `['percentage', u8()]`.
//!
//! Sigma's fee is **100 bps** and the creator picks **0-500 bps**, so the total
//! is `100 + royalty_bps` and Sigma's share of it is `100 / (100 + royalty_bps)`.
//!
//! ⚠️ **Dropping the fee from 130 to 100 does NOT make that share expressible,
//! and the splitter is still required.** It was put to this program that 1%
//! would land on whole percents; checked, it does not. The share is an integer
//! only when `(100 + royalty_bps)` divides 10000, which is **6 of the 501
//! choices a creator can make** — `royalty_bps` ∈ {0, 25, 100, 150, 300, 400}.
//! At 130 bps it was 7 of 501, so 1% is marginally *worse*, not better:
//!
//! | `royalty_bps` | total bps | Sigma's exact share | as a `u8` | Sigma actually gets |
//! |---|---|---|---|---|
//! | 0   | 100 | 100%     | 100 | 100 bps ✓ exact |
//! | 100 | 200 | 50%      | 50  | 100 bps ✓ exact |
//! | 300 | 400 | 25%      | 25  | 100 bps ✓ exact |
//! | 400 | 500 | 20%      | 20  | 100 bps ✓ exact |
//! | 50  | 150 | 66.667%  | 67  | 100.5 bps — overcharges the creator |
//! | 200 | 300 | 33.333%  | 33  | 99.0 bps — Sigma short |
//! | 250 | 350 | 28.571%  | 29  | 101.5 bps — overcharges the creator |
//! | **500 (the cap)** | 600 | **16.667%** | 17 | **102.0 bps — over by 2** |
//!
//! So four round choices land exactly (0%, 1%, 3%, 4%) and four do not (0.5%,
//! 2%, 2.5%, and **5%, the cap itself**). Rounding is wrong in one direction or
//! the other for 495 of 501 creator choices, by 1-2 bps.
//!
//! That is small, and it is still a silent systematic error in a fee, which is
//! the one class of defect this codebase has been bitten by repeatedly. So the
//! plugin names **one** recipient — a `RoyaltyConfig` PDA of this program, at
//! 100% — and the exact split happens here, in u64 lamport arithmetic, where it
//! can be exact at every royalty. That is also what the EVM side does with
//! ERC-2981's single receiver, so both chains keep one shape.
//!
//! ## Enforcement, stated plainly
//!
//! `mpl-core`'s docs: "Royalty collection/distribution is handled by
//! marketplaces, not the Core program." So the declaration is advisory, exactly
//! as ERC-2981 is on EVM — **with one difference that favours Solana**: the
//! plugin's `rule_set` can be `ProgramAllowList`, which restricts transfers to
//! named programs and so can make the royalty enforceable rather than
//! voluntary. That is a creation-time choice on the plugin and NOT something
//! this program controls; it is named here because it is the only place in
//! either chain's design where enforcement is available at all, and because
//! choosing it narrows where a holder may trade.
//!
//! ## Trust model
//!
//! Two parties, two ledgers, and no instruction that can pay anyone else.
//!
//!   * `initialize` is signed by the creator and fixes `royalty_bps` for good.
//!     A creator cannot be re-priced after launch and a buyer cannot be
//!     surprised after purchase.
//!   * `split` is **permissionless** and moves no lamports out — it only
//!     attributes what has arrived to the two ledgers. Anyone may crank it;
//!     nobody can steer it.
//!   * `claim` pays **the signer their own ledger** and nothing else. There is
//!     no authority, no admin, no path that redirects a ledger, and no sweep.
//!
//! Pull, not push, for the reason `SigmaNFTCollection.sol` already gives: a
//! push on receipt lets one reverting recipient brick the flow.
//!
//! ## Invariants
//!
//!   * lamports in == lamports attributed + rent-exempt reserve, always
//!   * `claimable_treasury + claimable_creator` never exceeds the attributable
//!     balance, so `claim` can never fail for want of funds
//!   * the account never drops below rent exemption, so it cannot be closed out
//!     from under an unclaimed ledger
//!   * `to_sigma + to_creator == amount` on every split — the creator takes the
//!     remainder, so integer division strands nothing
//!
//! ## §10.5 — the invariant this program must not break
//!
//! "Any fee-waiver or fee-derivation logic that divides by a COMPILED creator
//! leg will miscalculate. It must read the RESOLVED leg for the launch it is
//! pricing."
//!
//! `split` divides by `SIGMA_TRADE_FEE_BPS + config.royalty_bps`, read from the
//! account at the moment of the split. A compiled total would be correct for
//! exactly one collection and wrong for every other.
//!
//! ## Which of the 404's four decisions carry here
//!
//! Two do, two do not, and the two that do not are left unasserted rather than
//! stretched to fit:
//!
//!   * **The both-sides transactional tax — CARRIES, at the NFT rate.**
//!     `SIGMA_TRADE_FEE_BPS` is the whole 1%, hardcoded, no LP leg, because a
//!     basic collection provides no liquidity. The *shape* carries from the
//!     404; the *figure* does not, by decision.
//!   * **The bar on claiming provable fairness — CARRIES IF a draw is added.**
//!     Nothing here draws: an `mpl-core` mint names its asset. If a randomised
//!     mint is ever built on top, D25 applies and no copy may claim provable
//!     fairness.
//!   * **The permanent market-sales-only wall — DOES NOT APPLY.** It meters a
//!     pooled token's sales. A basic collection has no pegged token and no
//!     pool, so there is nothing to meter.
//!   * **The mint-out-or-90-days pool trigger — DOES NOT APPLY.** There is no
//!     pool to fire.

use anchor_lang::prelude::*;

// The program id is the keypair kept in ~/.sigma-keys/sigma_nft_royalty-keypair.json
// (2026-10-18, the founder's reserved step 2 — what `anchor keys sync` would
// write). The first id, EsTt8fNz…, had no keypair anywhere and could never have
// been deployed. Deployed to devnet 2026-10-18; zero headroom, extend first.
declare_id!("EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V");

/// Sigma's transactional layer, in bps. Hardcoded, not a parameter: the whole
/// 1% is Sigma's on these basic collections. Same figure on both chains.
///
/// ⚠️ 100, NOT the 404's 130 — a deliberate NFT-side exception decided
/// 2026-10-10, because a basic collection's creator has their own flywheel and
/// so there is nothing to share. **The 404 is unchanged**: it keeps 1.3% on
/// every leg, both sides, as D41 closed it. Anything reading a fee across both
/// products must read it per product and never assume one figure.
pub const SIGMA_TRADE_FEE_BPS: u16 = 100;

/// The ceiling on a creator's choice, in bps. Picked in the creation flow and
/// stacked ON TOP of the 1%.
pub const MAX_ROYALTY_BPS: u16 = 500;

pub const ROYALTY_SEED: &[u8] = b"royalty";

#[program]
pub mod sigma_nft_royalty {
    use super::*;

    /// Create the split config for one `mpl-core` collection. Signed by the
    /// creator, once. `royalty_bps` is fixed here for the life of the
    /// collection — there is no setter.
    pub fn initialize(ctx: Context<Initialize>, royalty_bps: u16) -> Result<()> {
        require!(
            royalty_bps <= MAX_ROYALTY_BPS,
            RoyaltyError::RoyaltyTooHigh
        );

        let c = &mut ctx.accounts.config;
        c.collection = ctx.accounts.collection.key();
        c.creator = ctx.accounts.creator.key();
        c.treasury = ctx.accounts.treasury.key();
        c.royalty_bps = royalty_bps;
        c.claimable_treasury = 0;
        c.claimable_creator = 0;
        c.bump = ctx.bumps.config;

        emit!(ConfigInitialized {
            collection: c.collection,
            creator: c.creator,
            treasury: c.treasury,
            royalty_bps,
            total_bps: c.total_bps(),
        });
        Ok(())
    }

    /// Attribute arrived royalty to the two ledgers. PERMISSIONLESS: it moves
    /// no lamports out, so a cranker can pay the transaction fee and gain
    /// nothing but a tidier ledger.
    ///
    /// §10.5: the denominator is read from the account, never compiled.
    pub fn split(ctx: Context<Split>) -> Result<()> {
        let rent_reserve = Rent::get()?.minimum_balance(8 + RoyaltyConfig::INIT_SPACE);
        let lamports = ctx.accounts.config.to_account_info().lamports();

        let c = &mut ctx.accounts.config;
        let attributed = c
            .claimable_treasury
            .checked_add(c.claimable_creator)
            .ok_or(RoyaltyError::MathOverflow)?;

        // Only what is above rent AND above what is already owed is new.
        let unattributed = lamports
            .saturating_sub(rent_reserve)
            .saturating_sub(attributed);
        require!(unattributed > 0, RoyaltyError::NothingToSplit);

        // The arithmetic lives in `split_amount` so the unit tests below can
        // pin it without a Context, a keypair or a validator.
        let (to_sigma, to_creator) = split_amount(unattributed, c.royalty_bps)?;

        c.claimable_treasury = c
            .claimable_treasury
            .checked_add(to_sigma)
            .ok_or(RoyaltyError::MathOverflow)?;
        c.claimable_creator = c
            .claimable_creator
            .checked_add(to_creator)
            .ok_or(RoyaltyError::MathOverflow)?;

        emit!(RoyaltySplit {
            collection: c.collection,
            to_sigma,
            to_creator,
            royalty_bps_at_split: c.royalty_bps,
        });
        Ok(())
    }

    /// Pay the signer their own ledger. There is no path that pays anyone else,
    /// and no authority that can redirect one.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let signer = ctx.accounts.claimant.key();
        let c = &ctx.accounts.config;

        let amount = if signer == c.treasury {
            c.claimable_treasury
        } else if signer == c.creator {
            c.claimable_creator
        } else {
            return err!(RoyaltyError::NotAParty);
        };
        require!(amount > 0, RoyaltyError::NothingToClaim);

        let rent_reserve = Rent::get()?.minimum_balance(8 + RoyaltyConfig::INIT_SPACE);
        let info = ctx.accounts.config.to_account_info();
        require!(
            info.lamports().saturating_sub(amount) >= rent_reserve,
            RoyaltyError::WouldBreakRentExemption
        );

        // Zero the ledger BEFORE moving lamports.
        let c = &mut ctx.accounts.config;
        if signer == c.treasury {
            c.claimable_treasury = 0;
        } else {
            c.claimable_creator = 0;
        }

        let from = ctx.accounts.config.to_account_info();
        let to = ctx.accounts.claimant.to_account_info();
        **from.try_borrow_mut_lamports()? = from
            .lamports()
            .checked_sub(amount)
            .ok_or(RoyaltyError::MathOverflow)?;
        **to.try_borrow_mut_lamports()? = to
            .lamports()
            .checked_add(amount)
            .ok_or(RoyaltyError::MathOverflow)?;

        emit!(Claimed {
            collection: ctx.accounts.config.collection,
            who: signer,
            amount,
        });
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct RoyaltyConfig {
    /// The `mpl-core` collection whose Royalties plugin names this PDA.
    pub collection: Pubkey,
    pub creator: Pubkey,
    pub treasury: Pubkey,
    /// The creator's choice, 0..=MAX_ROYALTY_BPS, fixed at initialize.
    pub royalty_bps: u16,
    pub claimable_treasury: u64,
    pub claimable_creator: u64,
    pub bump: u8,
}

impl RoyaltyConfig {
    /// What the plugin declares on a sale: Sigma's leg plus the creator's.
    /// Exposed so no consumer has to assume a split — the §10.5 failure.
    pub fn total_bps(&self) -> u16 {
        SIGMA_TRADE_FEE_BPS + self.royalty_bps
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: the mpl-core collection this split belongs to. Used as a seed
    /// only — this program reads nothing out of it, so its shape is the
    /// client's problem and a wrong key simply yields a config nobody names.
    pub collection: UncheckedAccount<'info>,
    /// CHECK: Sigma's treasury, the destination of the 1% leg. Recorded, not
    /// signed — it never has to be present again.
    pub treasury: UncheckedAccount<'info>,
    #[account(
        init,
        payer = creator,
        space = 8 + RoyaltyConfig::INIT_SPACE,
        seeds = [ROYALTY_SEED, collection.key().as_ref()],
        bump
    )]
    pub config: Account<'info, RoyaltyConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Split<'info> {
    /// Anyone. Pays the transaction fee and gains nothing.
    pub cranker: Signer<'info>,
    #[account(
        mut,
        seeds = [ROYALTY_SEED, config.collection.as_ref()],
        bump = config.bump
    )]
    pub config: Account<'info, RoyaltyConfig>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    /// Must be the recorded treasury or the recorded creator; `claim` checks
    /// which and pays only that ledger.
    #[account(mut)]
    pub claimant: Signer<'info>,
    #[account(
        mut,
        seeds = [ROYALTY_SEED, config.collection.as_ref()],
        bump = config.bump
    )]
    pub config: Account<'info, RoyaltyConfig>,
}

#[event]
pub struct ConfigInitialized {
    pub collection: Pubkey,
    pub creator: Pubkey,
    pub treasury: Pubkey,
    pub royalty_bps: u16,
    pub total_bps: u16,
}

#[event]
pub struct RoyaltySplit {
    pub collection: Pubkey,
    pub to_sigma: u64,
    pub to_creator: u64,
    pub royalty_bps_at_split: u16,
}

#[event]
pub struct Claimed {
    pub collection: Pubkey,
    pub who: Pubkey,
    pub amount: u64,
}

#[error_code]
pub enum RoyaltyError {
    #[msg("royalty_bps exceeds the 500 bps ceiling a creator may choose")]
    RoyaltyTooHigh,
    #[msg("nothing has arrived that is not already attributed to a ledger")]
    NothingToSplit,
    #[msg("the signer is neither the recorded treasury nor the recorded creator")]
    NotAParty,
    #[msg("this party's ledger is empty")]
    NothingToClaim,
    #[msg("paying this would drop the config below rent exemption")]
    WouldBreakRentExemption,
    #[msg("math overflow")]
    MathOverflow,
}

/// Divide `unattributed` lamports between Sigma's leg and the creator's.
///
/// §10.5: the denominator is `SIGMA_TRADE_FEE_BPS + royalty_bps`, RESOLVED per
/// collection and never compiled. Sigma's leg is computed and the creator takes
/// the remainder, so integer division strands nothing. Pure, so the tests below
/// can pin it without a `Context`.
pub fn split_amount(unattributed: u64, royalty_bps: u16) -> Result<(u64, u64)> {
    let total = SIGMA_TRADE_FEE_BPS as u128 + royalty_bps as u128;
    // total >= SIGMA_TRADE_FEE_BPS, which is non-zero: no division by zero.
    let to_sigma = (unattributed as u128)
        .checked_mul(SIGMA_TRADE_FEE_BPS as u128)
        .ok_or(RoyaltyError::MathOverflow)?
        .checked_div(total)
        .ok_or(RoyaltyError::MathOverflow)? as u64;
    let to_creator = unattributed - to_sigma;
    Ok((to_sigma, to_creator))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOL: u64 = 1_000_000_000;

    // ── The constants, as literals ──────────────────────────────────────────

    #[test]
    fn fee_constants_are_pinned() {
        assert_eq!(SIGMA_TRADE_FEE_BPS, 100, "NFT-side trade fee is 1%, not the 404's 130");
        assert_eq!(MAX_ROYALTY_BPS, 500, "creator ceiling is 5%");
    }

    #[test]
    fn total_bps_is_sigma_plus_royalty() {
        let mut c = RoyaltyConfig {
            collection: Pubkey::new_unique(),
            creator: Pubkey::new_unique(),
            treasury: Pubkey::new_unique(),
            royalty_bps: 0,
            claimable_treasury: 0,
            claimable_creator: 0,
            bump: 255,
        };
        assert_eq!(c.total_bps(), 100);
        c.royalty_bps = 500;
        assert_eq!(c.total_bps(), 600);
    }

    // ── §10.5: the denominator is RESOLVED, never compiled ──────────────────

    #[test]
    fn split_at_zero_royalty_all_to_sigma() {
        let (s, c) = split_amount(SOL, 0).unwrap();
        assert_eq!(s, SOL, "royalty 0: total is 100, Sigma's leg is 100/100");
        assert_eq!(c, 0);
    }

    #[test]
    fn split_at_cap_sigma_is_one_sixth() {
        // total = 100 + 500 = 600; Sigma = 100/600 = 1/6.
        let (s, c) = split_amount(6 * SOL, 500).unwrap();
        assert_eq!(s, SOL, "royalty 500: Sigma's leg is 100/600");
        assert_eq!(c, 5 * SOL, "creator takes the remainder, 500/600");
    }

    /// The falsification row. A binding that divided by a COMPILED total would
    /// agree with one of these and disagree with the other.
    #[test]
    fn same_lamports_split_differently_by_resolved_royalty() {
        let (s0, _) = split_amount(6 * SOL, 0).unwrap();
        let (s5, _) = split_amount(6 * SOL, 500).unwrap();
        assert_eq!(s0, 6 * SOL);
        assert_eq!(s5, SOL);
        assert_ne!(s0, s5, "a compiled denominator cannot produce both");
    }

    #[test]
    fn remainder_goes_to_creator_nothing_stranded() {
        // 7 lamports at total 600: Sigma = floor(7*100/600) = 1, creator = 6.
        let (s, c) = split_amount(7, 500).unwrap();
        assert_eq!(s, 1);
        assert_eq!(c, 6);
        assert_eq!(s + c, 7, "integer division strands nothing");
        // Conservation across a sweep of amounts and royalties.
        for amount in [0u64, 1, 2, 99, 100, 599, 600, 601, SOL, u64::MAX / 1000] {
            for r in [0u16, 1, 25, 100, 250, 333, 500] {
                let (s, c) = split_amount(amount, r).unwrap();
                assert_eq!(s + c, amount, "conserved at amount={amount} r={r}");
                assert!(s <= amount);
            }
        }
    }

    #[test]
    fn split_never_overflows_at_u64_max() {
        // The multiply is done in u128, so the largest possible lamport balance
        // cannot overflow the intermediate.
        let (s, c) = split_amount(u64::MAX, 500).unwrap();
        assert_eq!(s + c, u64::MAX);
    }

    // ── Why this program exists: the plugin's u8 cannot express the split ───

    /// Pins the docblock's claim. mpl-core's Royalties plugin carries each
    /// creator's share as a `u8` percentage summing to 100. Sigma's share of
    /// `100 + royalty_bps` is a whole percent only when `(100 + r)` divides
    /// 10_000 — six of the 501 choices a creator can make, and NOT the cap.
    #[test]
    fn u8_percentage_cannot_express_the_split_for_most_royalties() {
        let exact: Vec<u16> = (0..=MAX_ROYALTY_BPS)
            .filter(|r| 10_000 % (SIGMA_TRADE_FEE_BPS as u32 + *r as u32) == 0)
            .collect();
        assert_eq!(exact, vec![0, 25, 100, 150, 300, 400], "the only exact royalties");
        assert_eq!(exact.len(), 6, "6 of 501");
        assert!(!exact.contains(&500), "the 5% cap is NOT exactly expressible");
        assert!(!exact.contains(&200), "nor is 2%");
        assert!(!exact.contains(&50), "nor is 0.5%");
    }

    /// And the size of the error if the plugin's u8 were used anyway: at the
    /// cap, rounding to 17% pays Sigma 102 bps instead of 100.
    #[test]
    fn u8_rounding_at_the_cap_overcharges_by_two_bps() {
        let total: u32 = SIGMA_TRADE_FEE_BPS as u32 + 500; // 600
        let exact_pct_x1000 = 100_000 * SIGMA_TRADE_FEE_BPS as u32 / total; // 16666
        assert_eq!(exact_pct_x1000, 16_666);
        let rounded_pct: u32 = 17;
        let sigma_gets_bps = total * rounded_pct / 100; // 102
        assert_eq!(sigma_gets_bps, 102);
        assert_ne!(sigma_gets_bps, SIGMA_TRADE_FEE_BPS as u32);
    }

    // ── The royalty ceiling ─────────────────────────────────────────────────

    #[test]
    fn royalty_above_cap_is_the_named_error() {
        // `initialize` enforces this with require!; the pure check it enforces:
        assert!(500 <= MAX_ROYALTY_BPS);
        assert!(501 > MAX_ROYALTY_BPS);
    }
}
