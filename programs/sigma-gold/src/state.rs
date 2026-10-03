use anchor_lang::prelude::*;

/// PDA ["gold", mint]. One per Gold market, written by the launchpad's CPI at
/// creation. Field order is load-bearing: the DEX (no crate dependency) and
/// the app client read `mint`, `hour_utc`, `bump` and `vault_bump` by OFFSET
/// — scripts/verify-gold.ts pins those offsets against the IDL this struct
/// builds to.
#[account]
#[derive(InitSpace)]
pub struct GoldConfig {
    pub mint: Pubkey,
    /// The launch creator — the only signer of `set_gold_hour`.
    pub creator: Pubkey,
    /// The one UTC hour (0–23) in which the creator leg is not charged.
    pub hour_utc: u8,
    /// The zero key = the market's fee currency is lamports and the vault is
    /// the ["gold_vault", mint] system PDA. A real mint here is RESERVED for
    /// quote markets, which this cut refuses at the launchpad (spec §3: SOL
    /// markets fully, quote markets a clear refusal); kept in the layout so
    /// admitting them later is an append of behaviour, not of bytes.
    ///
    /// A `Pubkey` with a sentinel, NOT the spec's `Option<Pubkey>`, on
    /// purpose: borsh encodes `None` as ONE byte and `Some` as 33, so an
    /// Option here would shift every field after it by 32 bytes depending on
    /// its value — and the DEX and the app client read this account BY OFFSET
    /// (no crate dependency). A fixed-width field is what makes those offsets
    /// a fact rather than a case analysis.
    pub quote_mint: Pubkey,
    /// Lamports earned per tracked base unit, × 2^64 (ACC_PRECISION).
    pub acc_per_share: u128,
    /// Σ tracked_balance over enrolled holders — the accumulator's divisor.
    pub eligible_supply: u64,
    /// Every lamport ever folded into the index — "total reflected so far".
    pub total_reflected: u64,
    /// Lamports of the vault's balance above its rent floor that have been
    /// folded into the index and not yet claimed: `available − accounted` is
    /// exactly the income `sync` has not seen. Claims debit it with the vault.
    pub accounted: u64,
    /// Enrolled wallets.
    pub holders: u32,
    pub bump: u8,
    pub vault_bump: u8,
}

/// PDA ["holder", mint, wallet]. Created by `enroll` (the wallet pays its own
/// rent); never created by the hook. The mint is bound by the seeds, not a
/// field — the hook only ever reaches a row through the address Token-2022
/// resolved from ["holder", mint, <token account owner>].
#[account]
#[derive(InitSpace)]
pub struct HolderState {
    pub wallet: Pubkey,
    /// The balance this program has SEEN move: the ATA balance at enrollment,
    /// then ± every hooked transfer. Token-2022 runs the hook on transfers
    /// only, never on burn, so a holder that burns after enrolling keeps a
    /// tracked balance it no longer holds — and keeps earning on it, since
    /// with nothing left it never transfers again. That drift is the OTHER
    /// enrolled holders' loss, not the burner's: `eligible_supply` overstates
    /// real holdings, so every later `sync` grows the index by less for
    /// everyone else. Tolerated because nobody is paid to cause it — burning
    /// is strictly dominated by holding (keep the tokens AND the share) or
    /// selling (hooked, so tracked falls). A permissionless reconcile that
    /// clamps tracked DOWN to the live ATA balance would close it; that is a
    /// product call, not something spec §3 asks for. Mint-to would be the
    /// mirror case (tracked low, the minter under-paid — its own loss) but
    /// the launchpad revokes the mint authority at launch, so it cannot happen.
    pub tracked_balance: u64,
    /// The index at the last checkpoint; `tracked × (acc − acc_paid) / 2^64`
    /// is what has accrued since.
    pub acc_paid: u128,
    /// Folded, unclaimed lamports.
    pub pending: u64,
    pub bump: u8,
}
