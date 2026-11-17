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
    /// Movable by the creator until the creator fees are handed over, frozen
    /// from then on (`set_gold_hour`, D4 2026-11-16). No other write exists.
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

/// PDA ["ph", mint, wallet] — the paper-hands row (fee-split pivot §6.3,
/// ported from sigma-paperhands). Created by `enroll_allocation` (the
/// launchpad's `claim_marketing` CPI; the claimant pays) on the wallet's first
/// claim from the launch's marketing allocation; never created by the hook.
/// Absent ⇒ the wallet never claimed ⇒ never measured: the hook passes every
/// outflow from a wallet with no row, which is how regular curve and AMM
/// buyers stay untouched without a venue check.
///
/// APPENDED after `HolderState`; `GoldConfig` (151 B) and `HolderState`
/// (73 B) are unchanged — the DEX and the app client read them by offset.
/// Discriminator `sha256("account:PaperHandsRow")[..8]` =
/// `[140, 56, 121, 173, 249, 65, 151, 235]` — the same bytes the retired
/// sigma-paperhands program used, since the struct name is the same; the
/// test below pins it.
#[account]
#[derive(InitSpace)]
pub struct PaperHandsRow {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    /// Cumulative allocation claimed — the base the free 20% is taken of.
    /// Only ever grows (`enroll_allocation` on a re-claim raises it).
    pub claimed: u64,
    /// When the row was created = the wallet's first claim. The tax period is
    /// `TAX_PERIOD_SECONDS` from here (O11), not from launch: a late claimant
    /// is measured for its own 7 days.
    pub first_claim_at: i64,
    /// The rolling clock: 0 = no window yet. Re-anchored by every outflow and
    /// by every grant, so a 24 h quiet spell resets the window.
    pub last_outflow_at: i64,
    /// Outflow inside the live window, tax payments included — the tax leaves
    /// the wallet through the same hook, so it is counted and prepaid for.
    pub window_outflow: u64,
    /// Allowance bought in the live window: Σ(excess + tax) over its grants.
    pub prepaid_excess: u64,
    pub bump: u8,
}

/* ── Layout pins: the three accounts' sizes and the new row's discriminator.
 *    GoldConfig and HolderState are read BY OFFSET by the DEX and the app
 *    client, so their sizes are wire; PaperHandsRow's discriminator is what
 *    the pivot contract names and what the client will key on. ──────────── */
#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::Discriminator;

    #[test]
    fn gold_config_is_151_bytes_and_unchanged() {
        assert_eq!(8 + GoldConfig::INIT_SPACE, 151);
    }

    #[test]
    fn holder_state_is_73_bytes_and_unchanged() {
        assert_eq!(8 + HolderState::INIT_SPACE, 73);
    }

    #[test]
    fn paper_hands_row_is_113_bytes() {
        // 8 + 32 mint + 32 wallet + 8 claimed + 8 first_claim_at
        //   + 8 last_outflow_at + 8 window_outflow + 8 prepaid_excess + 1 bump
        assert_eq!(8 + PaperHandsRow::INIT_SPACE, 113);
    }

    #[test]
    fn paper_hands_row_discriminator_is_the_contracts() {
        assert_eq!(PaperHandsRow::DISCRIMINATOR, &[140, 56, 121, 173, 249, 65, 151, 235]);
    }

    #[test]
    fn the_two_deployed_discriminators_did_not_move() {
        // From the deployed IDL (target/idl-baseline/f6a5597a…/sigma_gold.json).
        assert_eq!(GoldConfig::DISCRIMINATOR, &[133, 168, 47, 77, 130, 154, 152, 41]);
        assert_eq!(HolderState::DISCRIMINATOR, &[222, 82, 176, 75, 3, 75, 155, 184]);
    }
}
