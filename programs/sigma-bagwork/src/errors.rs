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
    #[msg("only the launchpad authority may write the venue's dollar-stable set")]
    NotLaunchpadAuthority,
    #[msg("the dollar-stable set is full")]
    StableSetFull,
    #[msg("native SOL is not a dollar stable and cannot be registered as one")]
    StableCannotBeNative,
    #[msg("a dollar stable's decimals must not exceed 18")]
    StableDecimalsUnsupported,
    #[msg("that mint is not in the venue's dollar-stable set")]
    StableNotRegistered,
    #[msg("a venue account on the floor's path does not belong to this launch")]
    WrongVenueAccount,
    #[msg("execute may only run inside a Token-2022 transfer of this mint")]
    NotTransferring,
    #[msg("the wallet is not enrolled: enroll it before its first movement out")]
    NotEnrolled,
    #[msg("holder row does not belong to this wallet and mint")]
    WrongHolder,
    #[msg("a counterparty (the venue's own account) cannot be enrolled")]
    CounterpartyCannotEnroll,
    #[msg("hard wall: cumulative outflows in this window would exceed 20% of the window base while the bag is worth $1,000 or more")]
    HardWall,
    // ── The wall standing because the FLOOR could not be computed (§4.6).
    // Separate variants so a refusal says WHICH input was missing instead of
    // reading as an ordinary wall hit. None of these is a silent disable: the
    // wall is ON, and the floor cannot lift it.
    #[msg("the wall stands and the $1,000 floor cannot lift it: neither the curve nor the AMM has reserves on both sides, so this launch has no price yet")]
    FloorNoVenueReserves,
    #[msg("the wall stands and the $1,000 floor cannot lift it: the venue has not created its dollar-stable set (['usd_stables'])")]
    FloorNoStableSet,
    #[msg("the wall stands and the $1,000 floor cannot lift it: this launch is quoted in an asset the venue has not named a dollar stable (native SOL included), so there is no dollar to value the bag in")]
    FloorQuoteNotStable,
    #[msg("the wall stands and the $1,000 floor cannot lift it: the venue's stable registration and this launch's own quote descriptor disagree on the quote asset's decimals")]
    FloorDecimalsMismatch,
    #[msg("the token account's owner is not one of the venue's own accounts")]
    NotAVenueAccount,
    #[msg("math overflow")]
    MathOverflow,
}
