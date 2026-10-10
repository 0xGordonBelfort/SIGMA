use anchor_lang::prelude::*;

#[error_code]
pub enum BagworkError {
    #[msg("the reflection tax is bounded at 300 bps")]
    TaxTooHigh,
    #[msg("the mint does not carry Sigma's transfer hook, or its hook authority is not burned")]
    MintHookMismatch,
    #[msg("the mint's transfer-fee config does not match: rate must equal the tax, maximum fee unbounded, config authority burned, withdraw authority the Bagwork PDA")]
    MintFeeConfigMismatch,
    #[msg("the accumulator vault is not owned by the launchpad's bagwork vault authority for this mint")]
    WrongAccumulatorVault,
    #[msg("a venue account on the floor's path does not belong to this launch")]
    WrongVenueAccount,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("the wallet is not enrolled: enroll it before its first movement out")]
    NotEnrolled,
    #[msg("holder row does not belong to this wallet and mint")]
    WrongHolder,
    #[msg("a counterparty (the venue's own account) cannot be enrolled, and a row that became one cannot be resynced")]
    CounterpartyCannotEnroll,
    #[msg("hard wall: cumulative outflows in this window would exceed 20% of the window base while the bag is worth 10 SOL or more — 10 SOL is the only floor, and a launch not quoted in SOL has none at all, so its wall never lifts")]
    HardWall,
    // ── The wall standing because the FLOOR could not be read (§4.6).
    // Separate variants so a refusal says WHICH fact was missing instead of
    // reading as an ordinary wall hit. None of these is a silent disable: the
    // wall is ON, and the floor cannot lift it.
    //
    // ⚠️ ONE NAMED ERROR PER `FloorStatus`, AND `floor_refusal`'S MATCH IS
    // EXHAUSTIVE SO IT STAYS THAT WAY. It used to end in a `_ =>` arm that sent
    // every unlisted status to `HardWall`, and `EmptyBag` REACHED IT — see
    // `FloorEmptyBag` below. A wildcard there means the next `FloorStatus`
    // variant inherits a message about a bag worth 10 SOL for free; without one
    // the compiler makes that a decision somebody has to take on purpose.
    #[msg("the wall stands and the 10 SOL floor cannot lift it: neither the curve nor the AMM has reserves on both sides, so this launch has no price yet")]
    FloorNoVenueReserves,
    #[msg("the wall stands and no floor can lift it: this launch is quoted in an asset the program has no floor constant for — 10 SOL on a SOL-quoted launch is the only floor, and every other quote asset has none")]
    FloorQuoteHasNoFloor,
    #[msg("the wall stands and the 10 SOL floor cannot lift it: this launch's own quote descriptor disagrees with the program's SOL_DECIMALS about the quote asset's scale")]
    FloorQuoteDecimalsMismatch,
    /// ⚠️ THIS IS A REACHABLE PATH AND IT USED TO ANSWER `HardWall`, WHOSE
    /// MESSAGE WAS THEN SIMPLY FALSE — it says "while the bag is worth 10 SOL
    /// or more" about a row the program tracks at zero.
    ///
    /// The chain, every step in this crate: `enroll`'s `owner_token` is an
    /// `Option`, so enrolling a wallet WITHOUT its token account records
    /// `tracked_balance = 0` (`.unwrap_or(0)`) even when that wallet already
    /// holds tokens. On its first movement out `last_outflow_at == 0`, so
    /// `throttle_core` sets `window_base = balance_before = 0`; the 20% of zero
    /// is zero, so ANY non-zero outflow reaches the wall, and `floor_reading`'s
    /// empty-bag short-circuit hands `floor_refusal` a `FloorStatus::EmptyBag`.
    ///
    /// ⚠️ THIS DOCBLOCK CALLED THAT OUTCOME "RIGHT", AND THAT WAS ONLY HALF
    /// TRUE — THE HALF THAT WAS WRONG HAS BEEN FIXED IN THE PROGRAM. It read:
    ///
    ///   "Walling it is right — a row that disagrees with the chain is not a bag
    ///    anyone should be able to clip out against — but it is NOT a 10 SOL
    ///    wall hit, and the message now says what actually happened and how to
    ///    fix it."
    ///
    /// Two things were wrong with it, and neither was the wall.
    ///
    /// FIRST, "anyone" was doing real work in that sentence. `enroll` used to
    /// take `owner: UncheckedAccount` under the comment "Anyone may enroll any
    /// wallet", so the row that disagreed with the chain NEED NOT HAVE BEEN
    /// OPENED BY ITS OWNER: a stranger could enroll a funded wallet, omit the
    /// token account, and put it behind this refusal for the price of the rent.
    /// Walling a wallet that desynced its own row is a defensible reading of
    /// "not a bag anyone should clip out against"; walling one a third party
    /// desynced is a griefing vector wearing that reading as cover. `owner` is a
    /// `Signer` now (sigma-gold's and sigma-paperhands' shape, which this crate
    /// had diverged from), so the induced case is gone and only the wallet's own
    /// choice remains.
    ///
    /// AND THE INDUCED CASE HAD A SECOND OUTCOME THAT NO REPAIR COULD HAVE
    /// REACHED, which is why the gate is the fix and not only the repair below.
    /// A griefed bag BELOW its floor is not walled — the floor lifts the wall —
    /// so `throttle_core` runs on to the soft line, where any outflow against a
    /// zero base is over 5% of zero, and the victim is PERMANENTLY disqualified
    /// from reflections (§3: per wallet, no path back). That is irreversible by
    /// design, and a stranger could cause it.
    ///
    /// SECOND, "how to fix it" was not true of the message, and could not be:
    /// there was no fix. The row was `init` (no re-enrolment), nothing re-read
    /// the chain, and no instruction closed it — so the state never healed, and
    /// an inflow raised `tracked_balance` by the inflow alone, leaving the base
    /// as wrong as before. `resync` is the fix now, the message names it, and
    /// the claim is true as stated.
    #[msg("the wall stands and no floor can lift it: this wallet's ledger row tracks a zero balance while tokens are moving out of it, so there is nothing to value — the row was enrolled without the wallet's token account and is behind the chain. Call `resync` with that token account to put the row back on the real balance; the next window is then measured against it")]
    FloorEmptyBag,
    /// The floor was never consulted, which `throttle_core` cannot produce: it
    /// only calls `floor_refusal` with a status the reading just returned, and
    /// `floor_decide` never returns `Unconsulted`. Named anyway rather than
    /// folded into a wildcard — an impossible state that fires wants to say so,
    /// not to be reported as a bag worth 10 SOL.
    #[msg("internal: the wall refused without the floor having been consulted — this is a bug in sigma-bagwork, not a statement about the bag")]
    FloorUnconsulted,
    #[msg("the token account's owner is not one of the venue's own accounts")]
    NotAVenueAccount,
    #[msg("math overflow")]
    MathOverflow,
}
