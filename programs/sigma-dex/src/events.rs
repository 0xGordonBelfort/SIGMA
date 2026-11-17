use anchor_lang::prelude::*;

#[event]
pub struct PoolCreated {
    pub token_mint: Pubkey,
    pub pool: Pubkey,
    pub lp_mint: Pubkey,
}

#[event]
pub struct SwapEvent {
    pub pool: Pubkey,
    pub trader: Pubkey,
    /// true = SOL→token, false = token→SOL.
    pub sol_to_token: bool,
    pub amount_in: u64,
    pub amount_out: u64,
    pub sol_reserves: u64,
    pub token_reserves: u64,
    // ── Fee breakdown (lamports, SOL-denominated) — APPENDED so existing
    //    decoders that read up to `token_reserves` are unaffected. ──
    //
    // On a SPLIT pool (docs/fee-split-pivot-2026-10-11.md §6.4) `creator_fee`
    // is the DEV cut and `referral_fee` the TEAM cut, both as actually paid;
    // the HOLDERS cut is not in this event at all — `SplitPaid`, emitted right
    // after it, carries holders and what the hour waived. So on such a pool
    // `amount_in − (creator + referral + house + lp)` is the principal PLUS
    // the holders cut; add `SplitPaid.holders` to close the books.
    pub creator_fee: u64,
    pub referral_fee: u64,
    pub house_fee: u64,
    pub lp_fee: u64,
}

/// RETIRED WITH `set_pool_tier` (2026-11-15) — never emitted any more: the
/// fee tier is computed per swap from the reserves and nothing flips it. The
/// definition stays so the deployed IDL's event roster is unchanged.
#[event]
pub struct PoolTierChanged {
    pub pool: Pubkey,
    pub large_cap: bool,
    pub fee_bps: u16,
}

#[event]
pub struct LiquidityChanged {
    pub pool: Pubkey,
    pub provider: Pubkey,
    /// true = add, false = remove.
    pub is_add: bool,
    pub sol_amount: u64,
    pub token_amount: u64,
    pub lp_amount: u64,
    pub lp_supply: u64,
}

// ── The per-launch fee split (docs/fee-split-pivot-2026-10-11.md §6.4) —
//    APPENDED. ──

/// Emitted after `SwapEvent` on every swap of a pool whose launch recorded a
/// `LaunchSplit`: the three cuts of the creator leg as they were actually
/// paid on THIS trade, so the indexer can count team / dev / holders per
/// launch from the log stream without re-deriving the ratio.
///
/// `team` and `dev` are post-fold (a cut whose recipient would have been left
/// sub-rent went to House and shows in `SwapEvent.house_fee`, exactly as the
/// referral and creator legs do today), and they equal `SwapEvent.referral_fee`
/// and `creator_fee` respectively. `holders` is what reached the Gold vault;
/// `waived` is what the Golden Hour handed back to the trader instead —
/// `holders + waived` is the holders cut the ratio carved. Team and dev are
/// paid in the hour; only the holders cut is waived.
///
/// A HANDED-OVER pool (fee sharing) emits it only INSIDE its Golden Hour, as
/// `team = dev = holders = 0` and `waived` = the WHOLE gross creator leg: the
/// sharing config received nothing on that swap. Outside the hour it emits
/// `FeeVaultCredited` role 3 instead and no `SplitPaid`.
#[event]
pub struct SplitPaid {
    pub pool: Pubkey,
    pub mint: Pubkey,
    pub trader: Pubkey,
    /// In the pool's quote denomination — lamports on a SOL pool, base units
    /// of the pair asset on a quote pool (where `holders` and `waived` are
    /// always 0: the launchpad refuses a holders cut on a pair market).
    pub team: u64,
    pub dev: u64,
    pub holders: u64,
    pub waived: u64,
}

// ── Recipient fee vaults (review 2026-11-01, DEX H-2) — APPENDED. ──

/// A creator / team / referral cut credited to its ["fee_vault", recipient]
/// PDA under THIS program instead of to the wallet. `role`: 0 creator (dev),
/// 1 team (split pool), 2 referral (legacy recorded LaunchReferral wallet).
/// 3 = sharing config (whole creator leg) — a handed-over pool, where
/// `recipient` is the fee program's config for the mint and no `SplitPaid`
/// follows (the launchpad's event of the same name uses the same number).
/// `rent_top_up` is the one-time amount added so the vault ends rent-exempt
/// (paid by the buyer on a buy, out of the seller's proceeds on a sell).
#[event]
pub struct FeeVaultCredited {
    pub pool: Pubkey,
    pub recipient: Pubkey,
    pub role: u8,
    pub amount: u64,
    pub rent_top_up: u64,
}

#[event]
pub struct FeeVaultClaimed {
    pub recipient: Pubkey,
    pub amount: u64,
}

// ── Fee sharing (2026-11-15) — APPENDED. ──

/// `pool.creator` rewritten to the fee-sharing config for the pool's mint
/// (`set_pool_creator`, the launchpad's handover of an already-graduated
/// market). One-way. Fees credited before this stay in the old creator's
/// vault, theirs to claim.
#[event]
pub struct PoolCreatorSet {
    pub pool: Pubkey,
    pub mint: Pubkey,
    pub old_creator: Pubkey,
    pub new_creator: Pubkey,
}
