use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    // 7 days = MAX_DURATION_SECS (constants.rs), which is what create_market
    // actually validates against. The build currently DEPLOYED still enforces
    // the old 24h bound and carries the old text — see the constants.rs
    // docblock and DEPLOYED_MAX_DURATION_SEC in src/lib/predictions/duration.ts.
    #[msg("Duration must be between 5 minutes and 7 days")]
    InvalidDuration,
    #[msg("closes_at must be before resolves_at (minus the resolve buffer)")]
    InvalidWindow,
    #[msg("Threshold/comparator required for a Pyth price market")]
    InvalidPriceConfig,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Betting has closed for this market")]
    MarketClosed,
    #[msg("Bet is below the minimum")]
    BetTooSmall,
    #[msg("Market is not resolvable yet")]
    NotResolvable,
    #[msg("Market already resolved or voided")]
    AlreadyResolved,
    #[msg("Not authorized")]
    Unauthorized,
    #[msg("Missing the host outcome for a host/community market")]
    MissingOutcome,
    #[msg("Pyth price update is for the wrong feed")]
    WrongPythFeed,
    #[msg("Pyth price is stale")]
    StalePrice,
    #[msg("Pyth price confidence is too low")]
    LowConfidence,
    #[msg("Market is not resolved")]
    NotResolved,
    #[msg("Market is not voided")]
    NotVoided,
    #[msg("Position is not on the winning side")]
    NotWinningSide,
    #[msg("Position already settled")]
    AlreadyClaimed,
    #[msg("Wrong or missing token accounts for this currency")]
    WrongTokenAccounts,
    #[msg("Token mint does not match the configured USDC mint")]
    InvalidMint,
    #[msg("Wrong fee recipient account")]
    WrongFeeRecipient,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Market not eligible to close yet")]
    NotCloseable,
    #[msg("USDC markets cannot be closed until the vault is drained by a vault-aware close instruction")]
    UsdcVaultWouldStrand,
    // ── APPENDED (audit #4/#5). Ordinals above are deployed; append only. ──
    #[msg("Account is not a Pyth receiver PriceUpdateV2")]
    NotPythPriceUpdate,
    #[msg("Pyth price update is not fully verified")]
    PartialVerification,
    #[msg("Pyth update is not the first print at/after resolves_at (within the max age)")]
    PriceNotPinned,
    #[msg("Market cannot be voided yet: its resolve deadline has not passed")]
    VoidTooEarly,
    #[msg("Not a USDC market")]
    NotUsdcMarket,
    // ── APPENDED: thesis markets' order book (THESIS-BOOK-SPEC.md). R3's and
    // R8's refusals keep the spec's names; the shared vectors record them by
    // name, because the OP escrow numbers its errors differently. R8's
    // MarketNotOpen is the existing ordinal 5. No key is carved out and the
    // seed is an ordinary order, so the first version's AuthorNoSide and
    // SeedLocked do not exist. ──
    #[msg("Trading has closed for this market")]
    TradingClosed,
    #[msg("Price must be a whole number of cents from 1 to 99")]
    PriceOutOfRange,
    #[msg("Quantity must be a positive whole number of lots, at most the maximum")]
    BadQuantity,
    #[msg("This market does not take sell orders")]
    SellsClosed,
    #[msg("Order value is below the minimum trade")]
    BelowMinimum,
    #[msg("Not enough free shares to sell")]
    NotEnoughShares,
    #[msg("The order would fill against its own owner's order")]
    SelfTrade,
    #[msg("No resting order has that id")]
    NotResting,
    #[msg("Only the order's owner may cancel it")]
    NotOrderOwner,
    #[msg("Only the market's creator may do this")]
    NotCreator,
    #[msg("The market has traded: it can no longer be cancelled")]
    MarketTraded,
    #[msg("Seed amount is outside the configured range")]
    SeedOutOfRange,
    #[msg("A maker or owner account does not match the book: re-read the book and retry")]
    MakerAccountMismatch,
    #[msg("The order book account fails its own checks")]
    BookCorrupt,
    #[msg("Thesis config value is outside its compiled bounds")]
    BadThesisConfig,
    #[msg("Trading is still open: the close crank runs from closes_at")]
    TradingOpen,
    #[msg("The settlement print is unusable: show it to advance_thesis_anchor")]
    PriceUnreliable,
    #[msg("The settlement print is usable: resolve with it")]
    PriceUsable,
    #[msg("No retry rung is left: the market waits for the override")]
    NoRungLeft,
    #[msg("Only the pending key may accept this role")]
    NotPendingAuthority,
    #[msg("This fee leg has already been paid")]
    LegAlreadyPaid,
    #[msg("The book still holds resting orders")]
    BookNotEmpty,
    // ── APPENDED: thesis creation guards. ──
    #[msg("A thesis market's author cannot be the null key")]
    NullAuthor,
    #[msg("This price feed is not on the thesis allowlist")]
    FeedNotAllowed,
    // ── APPENDED: the founder's third decision (THESIS-BOOK-SPEC.md, R3.2 and
    // R12), under the spec's names. ──
    #[msg("The market's price feed is halted: no new buys, exits and cancels go on")]
    FeedHalted,
    #[msg("Too many orders and cancels from this key in this market: wait for the window to reset")]
    RateLimited,
    // ── APPENDED: rent and stray USDC (THESIS-BOOK-SPEC.md, Solana item 9):
    // the position close and the market close. ──
    #[msg("The position still holds shares or credit: claim it first")]
    PositionNotEmpty,
    #[msg("Positions are still open in this market: close them first")]
    PositionsOpen,
    #[msg("A fee leg is still unpaid: distribute it first")]
    LegUnpaid,
    #[msg("The market's book is not closed: close it first")]
    BookOpen,
}
