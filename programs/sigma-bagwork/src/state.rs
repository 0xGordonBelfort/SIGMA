use anchor_lang::prelude::*;

/// Per-launch config and the reflection accumulator's index — PDA ["bagwork", mint].
///
/// One row for the whole launch. The index is the Synthetix/MasterChef shape:
/// `acc_per_share` grows by tax × 2^64 / eligible_supply on every taxed
/// movement, and a holder's claimable is pending + tracked_balance ×
/// (acc_per_share − acc_paid) / 2^64. Nothing loops over holders.
#[account]
#[derive(InitSpace)]
pub struct BagworkConfig {
    pub mint: Pubkey,
    /// The creator's reflection tax, 0..=300 bps. Immutable: the mint's
    /// transfer-fee config carries the same rate with its authority burned.
    pub tax_bps: u16,
    // ── The venue's own accounts (A9): counterparties, never holders ──
    pub curve_vault_authority: Pubkey,
    pub pool: Pubkey,
    pub big_red: Pubkey,
    pub accumulator_authority: Pubkey,
    pub accumulator_vault: Pubkey,
    // ── The floor's last reading (spec §4.6) ──
    /// ⚠️ THE FLOOR'S STATE IS RECORDED, NOT INFERRED. The `FloorStatus` of the
    /// last outflow that consulted the floor — `Priced` (0) when the wall is
    /// live, and otherwise WHICH reason the launch could not be valued. A wall
    /// that stops existing quietly is worse than no wall, so there is no path
    /// on which the floor fails without leaving this field and a
    /// `BagworkFloorStatusChanged` event behind. `FloorStatus::Unconsulted`
    /// until the first outflow large enough to reach the wall.
    ///
    /// A non-`Priced` status never LIFTS the wall — an unpriceable bag is
    /// walled (`throttle_core`) — so this field reads "the wall is on and the
    /// floor cannot lift it", never "the protection is off".
    pub floor_status: u8,
    // ── The accumulator ──
    pub acc_per_share: u128,
    pub eligible_supply: u64,
    /// Cumulative tax ever WITHHELD and counted here, in base units — the whole
    /// fee of every taxed movement, including the slice held back as gross-up
    /// float. Monotone; unchanged by claims.
    ///
    /// ⚠️ NOT THE SAME AS WHAT HOLDERS WERE CREDITED. The hold-back
    /// (`retained_float`) is counted here and never distributed, so the figure
    /// credited to `acc_per_share` is
    /// `total_tax_collected − retained_float − undistributed_tax`.
    pub total_tax_collected: u64,
    /// Tax counted while no wallet was eligible; folded in at the next
    /// distribution with a recipient rather than stranded. Net of the
    /// hold-back: only distributable tax ever waits here.
    pub undistributed_tax: u64,
    pub bump: u8,
    // ── The gross-up float (appended 2026-10-05) ──
    /// Cumulative tax-on-the-tax HELD BACK from `acc_per_share`, in base units.
    /// Monotone, never spent, and the reason the accumulator vault holds MORE
    /// than the sum of pending entitlements.
    ///
    /// ⚠️ WHY A FIELD AND NOT A COMMENT. The vault pays claims in the taxed
    /// mint, so a claim must be GROSSED UP (`claim_reflections`) to land what
    /// is owed — and a vault holding exactly what it owes cannot fund the
    /// gross-up. `take_income` therefore credits only `fee − fee_on_fee` and
    /// leaves `fee_on_fee` behind, which makes `vault >= grossup(owed)` an
    /// invariant instead of a hope (see `WithheldFee` in lib.rs). The surplus
    /// that creates is DESIGNED, and without this field it would not be
    /// DERIVABLE: no event records per-transfer income, so an auditor holding
    /// only the vault balance and this account could not tell designed float
    /// from an unharvested fee, a stray donation, or a leak. Those readings
    /// have opposite consequences, so the number is stored rather than
    /// reconstructed.
    ///
    /// The identity to audit a fully-harvested vault against:
    ///   `vault == retained_float + undistributed_tax + Σ pending entitlements
    ///             + per-share flooring dust`
    /// and the dust is always in the vault's favour.
    ///
    /// ⚠️ APPENDED AT THE END, AFTER `bump`, ON PURPOSE. Borsh reads fields in
    /// declaration order, so an append is the only layout change that is safe
    /// even for an account that already exists. No `BagworkConfig` exists today
    /// (no Bagwork mint has been created), so the position costs nothing — and
    /// this program is OUTSIDE the §B parity gate, so nothing but discipline
    /// would have caught a mid-struct insert. Taking the safe form was free.
    pub retained_float: u64,
}

/// Why the floor could — or could not — value a bag, recorded on the config and
/// returned by `quote_holdings`. Only `Priced` can lift the wall.
///
/// ⚠️ NO STATUS HERE IS "THE WALL IS OFF". Every non-`Priced` variant leaves
/// the wall STANDING and refuses with its own named error (`floor_refusal`).
/// There is no value of this enum that disables §4.6's protection, which is the
/// property the founder asked for in so many words: "empty means no wall can be
/// lifted, which is the loud refusal, not a silent disable."
///
/// ⚠️ THE DISCRIMINANTS ARE SEQUENTIAL AND MUST STAY SEQUENTIAL. Borsh writes
/// an enum's VARIANT INDEX, while `status as u8` writes the declared
/// discriminant; the two agree only while they are the same number, and
/// `BagworkConfig.floor_status` (a stored `u8`, written with `as u8`) has to
/// mean the same thing as this enum on the wire. A gap here would make a client
/// decoding the account and a client decoding `FloorQuote` disagree silently —
/// which is the class of defect this whole round removed.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum FloorStatus {
    /// Valued from this launch's own pool reserves, against the floor its quote
    /// asset has. `FloorQuote.unit` says which floor that was.
    Priced = 0,
    /// The bag is empty. Nothing to value.
    EmptyBag = 1,
    /// Neither the curve nor the AMM has reserves on both sides: the venue is
    /// unseeded, so there is no price to read. The wall is the default.
    NoVenueReserves = 2,
    /// The launch is quoted in an asset THIS PROGRAM HAS NO FLOOR FOR — which
    /// is EVERY asset but native SOL. `FLOOR_SOL` is the only floor, so there is
    /// no constant to compare a dollar- or equity-quoted bag against and the
    /// wall stands. This is the variant that replaced the former registry's "not
    /// a registered stable", and it is deliberately the default for anything but
    /// SOL: a quote with no floor cannot lift a wall, it can only fail to lift
    /// one, so this is the STRICTEST outcome rather than a gap.
    QuoteHasNoFloor = 3,
    /// The quote IS native SOL, but the launch's own quote descriptor disagrees
    /// with `SOL_DECIMALS` about its scale. Refused rather than guessed at — the
    /// cross-check that replaced the creator's `stable_decimals`, kept now that
    /// the registry is gone and repointed at the one leg that has a floor. An
    /// 8-decimal equity quote or a 6-decimal stable must never be valued as
    /// though it were SOL's 9.
    QuoteDecimalsMismatch = 4,
    /// No outflow has yet reached the wall, so the floor has not been asked.
    Unconsulted = 5,
}

/// WHICH FLOOR a reading was measured against, and therefore what unit its two
/// numbers are in.
///
/// ⚠️ THE UNIT IS STATED EVEN THOUGH THERE IS ONLY ONE FLOOR, AND DELIBERATELY.
/// The former `FloorQuote` carried a single `usd_e6`, so every reading was
/// micro-dollars and the unit was implicit — a client that assumed the wrong
/// basis was out by a factor of a thousand with nothing to warn it. `FLOOR_SOL`
/// is now the only floor, so every `Priced` reading is `NativeSol` and in
/// lamports; the enum stays because an IMPLICIT unit is exactly the defect this
/// round removed, and because `None` carries a real distinction — a reading with
/// no floor applied is not a reading of zero lamports. Sequential discriminants,
/// same rule as `FloorStatus`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum FloorUnit {
    /// No floor applied: the reading is not `Priced` and both numbers are 0.
    /// EVERY non-SOL quote lands here, because no other asset has a floor.
    None = 0,
    /// Lamports, compared against `FLOOR_SOL`. The only priced unit there is.
    NativeSol = 1,
}

/// What `quote_holdings` answers: the valuation, THE FLOOR IT WAS MEASURED
/// AGAINST, the unit both are in, and why the reading is or is not usable. A
/// named struct rather than a tuple because Anchor drops a tuple return from the
/// IDL — the return type would silently not exist for clients.
///
/// A zero `value` with a non-`Priced` status is NOT "worth nothing": it is
/// "not valuable from here, and here is why".
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct FloorQuote {
    /// The bag's value in `unit`'s base units. 0 unless `status` is `Priced`.
    pub value: u64,
    /// The floor it was compared against, in the SAME base units — so a caller
    /// never has to know which constant applied to check the comparison, and a
    /// redeploy that moves a floor is visible in the answer. 0 unless `Priced`.
    pub floor: u64,
    /// Which floor that was, and hence the unit of both numbers above.
    pub unit: FloorUnit,
    pub status: FloorStatus,
}

/// The prefix of sigma-launchpad's `QuoteConfig` (state.rs): mint, quote_mint,
/// quote_decimals. ⚠️ MUST track that struct's leading fields — same rule, and
/// the same reason for no crate dependency, as `MarketPrefix` below.
///
/// `quote_decimals` is the launchpad's own line "READ FROM THE MINT AND STORED.
/// Re-deriving decimals per trade from a passed account is a decimals value the
/// caller chooses." That is exactly why the floor reads it from HERE — a PDA of
/// the launch mint — instead of from a mint account handed to the hook.
#[derive(AnchorDeserialize)]
pub struct QuoteConfigPrefix {
    pub mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_decimals: u8,
}

/// The prefix of sigma-dex's `PoolQuote` (state.rs): token_mint, quote_mint,
/// quote_decimals. Same rule, same reasoning as `QuoteConfigPrefix`.
#[derive(AnchorDeserialize)]
pub struct PoolQuotePrefix {
    pub token_mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_decimals: u8,
}

/// One wallet's row — PDA ["holder", mint, wallet]. Constant size, created by
/// `enroll` (anyone may pay the rent for any wallet; it grants nothing).
///
/// `tracked_balance` is the sum of the wallet's token accounts for this mint as
/// seen through the hook since enrollment: every movement of the mint passes
/// the hook, so it stays exact for any account enrolled with its balance.
#[account]
#[derive(InitSpace)]
pub struct HolderState {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub acc_paid: u128,
    pub pending: u64,
    pub tracked_balance: u64,
    pub disqualified: bool,
    /// The wallet's last outflow; the window stays live 24 h from it (A8).
    pub last_outflow_at: i64,
    pub window_base: u64,
    pub window_outflow: u64,
    pub bump: u8,
}

/// The prefix of sigma-launchpad's `Market` (state.rs), read by field order
/// after the 8-byte discriminator. ⚠️ MUST track that struct's leading fields:
/// mint, creator, launch_mode, virtual_sol, virtual_token, real_sol_reserves,
/// real_token_reserves, lp_reserved_tokens, fixed_raise_target,
/// total_contributed, whitelist_root, status, finalized, migrated. No crate
/// dependency, deliberately: the launchpad depends on this crate for its CPIs,
/// and a cycle is not expressible.
#[derive(AnchorDeserialize)]
pub struct MarketPrefix {
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub launch_mode: u8,
    pub virtual_sol: u64,
    pub virtual_token: u64,
    pub real_sol_reserves: u64,
    pub real_token_reserves: u64,
    pub lp_reserved_tokens: u64,
    pub fixed_raise_target: u64,
    pub total_contributed: u64,
    pub whitelist_root: [u8; 32],
    pub status: u8,
    pub finalized: bool,
    pub migrated: bool,
}

/// The prefix of sigma-dex's `Pool` (state.rs): token_mint, lp_mint,
/// sol_reserves, token_reserves, lp_supply, fee_bps, graduated. Same rule.
#[derive(AnchorDeserialize)]
pub struct PoolPrefix {
    pub token_mint: Pubkey,
    pub lp_mint: Pubkey,
    pub sol_reserves: u64,
    pub token_reserves: u64,
    pub lp_supply: u64,
    pub fee_bps: u16,
    pub graduated: bool,
}
