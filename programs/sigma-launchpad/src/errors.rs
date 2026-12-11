use anchor_lang::prelude::*;

/// ⚠️ THE FIRST 21 VARIANTS ARE THE MAIN PROGRAM'S, IN THE MAIN PROGRAM'S ORDER.
/// FORK-ONLY VARIANTS ARE APPENDED AFTER THEM. DO NOT INSERT.
///
/// Anchor derives each code as `6000 + variant index`, which the main program's
/// own errors.rs spells out ("inserting mid-enum would silently renumber every
/// variant below it").
///
/// ⚠️ PAST TENSE — THIS BLOCK DESCRIBED A DEFECT THAT IS ALREADY FIXED.
/// This fork ONCE inserted `FeeBelowCreatorSlice` and `BelowRentExempt` at
/// indices 2 and 3, shifting all seventeen shared variants below them by two.
/// That drift is FIXED and verify-fork-parity asserts it on every run — but
/// this block kept stating it in the PRESENT tense, with a worked example that
/// no longer decodes. This file is what an operator reads while mapping a live
/// error code during an incident, and it would have sent them to the wrong
/// variant.
///
/// What it looked like WHEN IT WAS BROKEN, kept because the shape is the hazard
/// and the next inserted variant reproduces it exactly:
///
/// ```text
///     6002  Unauthorized     (main)  vs  FeeBelowCreatorSlice  (fork)
///     6009  SlippageExceeded (main)  vs  AlreadyGraduated      (fork)
/// ```
///
/// What it is TODAY — read out of both enums, not asserted:
///
/// ```text
///     6002  Unauthorized     (main)  ==  Unauthorized     (fork)
///     6009  SlippageExceeded (main)  ==  SlippageExceeded (fork)
/// ```
///
/// constants.rs says this fork is meant to be DEPLOYED AT THE ORIGINAL
/// LAUNCHPAD'S PROGRAM ID, and src/lib/solana/marketDecode.ts already treats
/// target/idl/sigma_launchpad.json as the canonical artifact for that id — so
/// an IDL or error map built from one program and used against the other
/// mislabels every revert from 6002 up. A failed slippage check would be
/// reported to a user as "Market has already graduated".
///
/// Nothing decodes these numerically in src/ today, so this was latent rather
/// than live. It is the kind of thing that only surfaces during an incident,
/// which is the worst time to discover the error map is off by two.
#[error_code]
pub enum LaunchpadError {
    // ── Shared with programs/sigma-launchpad, in ITS order. ──
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee bps exceed the safety cap")]
    FeeTooHigh,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Market is not active (graduated or finalized)")]
    NotActive,
    #[msg("Market has already graduated")]
    AlreadyGraduated,
    #[msg("Wrong launch mode for this instruction")]
    WrongMode,
    #[msg("Buyer is not on the whitelist")]
    NotWhitelisted,
    #[msg("Invalid merkle proof")]
    InvalidProof,
    #[msg("Trade below the minimum")]
    TradeTooSmall,
    #[msg("Slippage: output below the minimum requested")]
    SlippageExceeded,
    #[msg("Not enough curve tokens remaining")]
    InsufficientCurveTokens,
    #[msg("Fixed-raise cap reached")]
    RaiseCapReached,
    #[msg("Graduation threshold not yet met")]
    NotGraduatable,
    #[msg("Presale not graduated yet")]
    PresaleNotGraduated,
    #[msg("Contribution already claimed")]
    AlreadyClaimed,
    #[msg("No contribution to claim")]
    NothingToClaim,
    #[msg("Selling is disabled for fixed-raise presales")]
    SellDisabled,
    #[msg("Wrong token accounts / mint")]
    WrongTokenAccounts,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Operation would drop a program account below rent-exemption")]
    BelowRentExempt,
    #[msg("Market is not stalled yet — the LP reserve can only be swept after the stall period.")]
    NotStalled,

    // ── Fork-only, APPENDED. Anything added here must go at the END. ──
    #[msg("trade_fee_bps must be 0 or at least the creator slice (CREATOR_FEE_BPS)")]
    FeeBelowCreatorSlice,

    // ── Big Red V2 ──
    #[msg("Big Red is not enabled for this launch")]
    BigRedDisabled,
    #[msg("Big Red buyback bps out of range (max 10000)")]
    BigRedBadConfig,
    #[msg("Big Red auto trigger already fired (once per token)")]
    BigRedAutoAlreadyFired,
    #[msg("Big Red auto threshold not yet reached")]
    BigRedThresholdNotMet,
    #[msg("Big Red vault is underfunded for a fire")]
    BigRedUnderfunded,
    #[msg("Big Red requires a graduated DEX pool")]
    BigRedPoolNotReady,
    #[msg("Big Red vault account missing")]
    BigRedVaultMissing,
    #[msg("Big Red is not available for fixed-raise presales")]
    BigRedWrongMode,
    #[msg("Big Red vault is not reclaimable: it is enabled and has a live (migrated) DEX pool — fire execute_big_red, or call configure_big_red(enabled=false) first")]
    BigRedNotReclaimable,
    #[msg("sweeping the LP leg needs the lp_mint account: pass it whenever vault_lp and creator_lp are passed")]
    LpMintRequired,
    // ── Phase I — non-native quote assets ──
    #[msg("quote config already exists for this market")]
    QuoteConfigExists,
    #[msg("a quote asset can only be set before the curve has taken any funds")]
    QuoteConfigTooLate,
    #[msg("the quote mint charges a transfer fee: stored reserves would drift from the vault every transfer")]
    QuoteMintHasTransferFee,
    #[msg("the quote mint has a transfer hook: arbitrary code on the value path is not auditable from here")]
    QuoteMintHasTransferHook,
    #[msg("the quote vault does not belong to this market")]
    QuoteVaultMismatch,
    #[msg("Big Red is SOL-native on Solana: this market has a non-SOL quote asset, so its pool is not SOL-denominated and Big Red cannot fire against it")]
    BigRedSolOnly,
    #[msg("buy_v2 is FairLaunch-only: a quote-denominated presale is a separate product decision")]
    QuoteBuyFairLaunchOnly,
    #[msg("this market is quote-denominated: use buy_v2 / sell_v2, the v1 lamport path would credit SOL to a quote-denominated curve")]
    QuoteMarketUseV2,
    #[msg("this pair asset's decimals are not 9: the curve's scale constants are lamport literals, so its graduation bar would be wrong by 10^(9-decimals)")]
    QuoteScaleUnsupported,
    #[msg("trading has not opened on this market yet: every swap is refused before Market.trading_starts_at")]
    TradingNotOpen,
    #[msg("launch delay exceeds MAX_LAUNCH_DELAY_SECONDS (24 hours)")]
    DelayTooLong,
    // ── Marketing allocation (docs/MARKETING_ALLOCATION_SPEC.md §2.3) — APPENDED ──
    #[msg("the airdrop allocation is whole percents of the curve supply, 1% to 20% — marketing_bps 100..=2000 in steps of 100")]
    MarketingBpsOutOfRange,
    #[msg("the marketing launch mint is not fresh: it needs supply 0, 6 decimals, mint authority = this market PDA and no freeze authority")]
    MarketingMintNotFresh,
    #[msg("the marketing launch mint must be Token-2022 carrying exactly one extension: the sigma-paperhands transfer hook with no authority")]
    MarketingMintExtensions,
    // ── Gold (docs/TOKEN_CONTRACTS_SPEC.md §3) — APPENDED ──
    #[msg("hour_utc must be 0..=23")]
    GoldHourOutOfRange,
    #[msg("the Gold launch mint is not fresh: it needs supply 0, 6 decimals, mint authority = this market PDA and no freeze authority")]
    GoldMintNotFresh,
    #[msg("the Gold launch mint must be Token-2022 carrying exactly one extension: the sigma-gold transfer hook with no authority")]
    GoldMintExtensions,
    #[msg("this is a Gold market: the creator leg reflects to holders, so Big Red cannot be enabled on it")]
    GoldMarket,
    #[msg("this is a Gold market: pass its gold config and gold vault (the hook's accounts) with the trade")]
    GoldAccountsMissing,
    #[msg("a Gold market is SOL-denominated in this release: a non-SOL quote asset is not supported on it")]
    GoldQuoteMarketUnsupported,
    // ── Launch referral (docs/TOKEN_CONTRACTS_SPEC.md §1.6) — APPENDED ──
    #[msg("the referral wallet cannot be the creator: delegating your own 0.1% to yourself is a no-op that reads on chain as a partnership")]
    SelfReferral,
    #[msg("this launch has a referral partner: pass its ['referral', mint] account AND the partner's destination (the wallet on a SOL market, its quote ATA on a pair market) in the remaining accounts")]
    ReferralWalletMismatch,
    // ── Bagwork (BAGWORK_CONTRACT_SPEC.md) — APPENDED ──
    // ⚠️ APPENDED AFTER EVERY PRE-EXISTING VARIANT, AND THAT IS WIRE.
    // Anchor numbers these POSITIONALLY from 6000. A variant inserted above
    // renumbers every code below it, and src/lib/describeTxError.ts maps codes
    // to prose — so an insert makes every later failure name the wrong cause.
    // verify-deployed-idl-parity §B gates exactly this.
    #[msg("the reflection tax is bounded at 300 bps")]
    BagworkTaxTooHigh,
    #[msg("a Bagwork launch needs a fresh Token-2022 mint: supply 0, 6 decimals, mint authority = this market PDA, no freeze authority")]
    BagworkMintNotFresh,
    #[msg("a Bagwork launch mint must be Token-2022 carrying exactly two extensions: the sigma-bagwork transfer hook and its transfer-fee config, both with their authorities burned")]
    BagworkMintExtensions,
    #[msg("nothing to claim")]
    BagworkNothingToClaim,
    #[msg("this is a Bagwork market: pass the sigma-bagwork program and its ['bagwork', mint] config (the hook's own accounts) with the graduation")]
    BagworkAccountsMissing,
    #[msg("a fixed-raise presale cannot be a Bagwork launch: claim_presale pays each contributor through a taxed transfer and does not gross it up, so every allocation would be short by the tax rate")]
    BagworkPresaleFixedUnsupported,
    // ── Bagwork open items — APPENDED AFTER `BagworkPresaleFixedUnsupported`. ──
    // The two below are ordinals 60 and 61, i.e. codes 6060 and 6061. Read off
    // the enum, not asserted: the variant above this comment is index 59 /
    // code 6059 in target/idl/sigma_launchpad.json, which has 60 entries.
    #[msg("a Bagwork launch cannot be quoted in an asset sigma-bagwork has no §4.6 floor for: the floor reads FloorStatus::QuoteHasNoFloor, so the 20% hard wall stands at EVERY bag size for EVERY holder for the life of the launch and no exit can ever lift it. Only a native-SOL-quoted Bagwork launch has a floor (sigma_bagwork::floor_for_quote has exactly one arm, NATIVE_QUOTE), which on this venue means a Bagwork market with no QuoteConfig at all")]
    BagworkQuoteHasNoFloor,
    #[msg("the accumulator vault holds less than this claim's grossed-up payout, so the harvest crank has not run: the tax is still withheld inside the accounts that received the taxed transfers, where no claim can reach it. Run harvest_withheld_tokens_to_mint over the holding accounts, then sigma_bagwork::withdraw_withheld_to_vault, then claim again — this is a LAG, not a shortfall, and nothing on the claim path can clear it because withdraw_withheld_to_vault needs the mint writable and ClaimReflections cannot carry it")]
    BagworkAccumulatorShort,
    // ── Fee split (docs/fee-split-pivot-2026-10-11.md §6.5) — APPENDED AFTER `BagworkAccumulatorShort`. ──
    // Ordinals 62–71, codes 6062–6071, read off the enum; verify-deployed-idl-parity
    // §B requires every new code to follow the deployed roster.
    #[msg("the split must divide the whole creator leg: team + dev + holders must equal 50 bps, in whole bps")]
    SplitSumMismatch,
    #[msg("a team share needs a team wallet: name one that is not the creator, or set the team share to 0")]
    SplitTeamWalletRequired,
    #[msg("the Golden Hour must be 0–23 when holders have a share, and 255 (none) when they do not")]
    SplitHourInvalid,
    #[msg("this market pays a team wallet on every trade: pass the team wallet's account (the ['split', mint] config names it) — the split is locked and cannot be routed around")]
    TeamWalletMissing,
    #[msg("a split with a holders share cannot trade against a pair asset yet: the holders vault is SOL-denominated — set holders to 0 on a pair market")]
    SplitHoldersOnQuoteMarket,
    #[msg("Big Red redirects the dev share and this split gives the dev 0 bps: there is nothing to redirect")]
    BigRedNothingToRedirect,
    #[msg("the mint must be fresh: zero supply, 6 decimals, mint authority = the market, no freeze authority")]
    SplitMintNotFresh,
    #[msg("the mint must carry exactly one extension — TransferHook → sigma_gold with no authority — the composite hook every launch wears")]
    SplitMintExtensions,
    #[msg("a fixed-raise presale charges no trade fee, so it has no leg to divide and nothing to reflect: holders and marketing must be 0 on one")]
    SplitPresaleFixedUnsupported,
    #[msg("an account posing as this market's ['split', mint] config does not derive from its stored bump: pass the real config")]
    SplitConfigMismatch,
    // ── fee-split errors (6062–6071) — Stream L appends above this line ──
    // ── marketing bolt-on errors (6072+) — Stream M appends below this line ──
    // Ordinals 72–89, codes 6072–6089, in the order docs/fee-split-pivot-2026-10-11.md
    // §6.5 lists them. Ported from sigma_marketing's roster (6005–6020) with the
    // pivot's renames (sweep → settle, ClaimWindowClosed → ClaimsClosed) and the
    // per-launch window's bound first. APPEND ONLY below `MarketingAllocationMissing`.
    #[msg("the airdrop window must be 24 hours to 21 days (86_400..=1_814_400 seconds)")]
    MarketingWindowOutOfRange,
    #[msg("the airdrop window has closed: no snapshot can be published after claim_end — the threshold verdict is final")]
    MarketingSnapshotClosed,
    #[msg("a snapshot needs a non-zero root, total points and participant count")]
    MarketingInvalidSnapshot,
    #[msg("no snapshot has been published for this allocation yet: claims open once the marketing authority publishes one that meets the wallet threshold")]
    MarketingNoSnapshot,
    #[msg("the wallet threshold has not been met: claims open only once a snapshot counts five real wallets per percent of the allocation")]
    MarketingThresholdNotMet,
    #[msg("claims have closed: the window and its 7-day grace have both passed — the remainder burns at settle")]
    MarketingClaimsClosed,
    #[msg("the merkle proof does not match the published snapshot for this wallet and points")]
    MarketingInvalidProof,
    #[msg("points must be non-zero and at most the snapshot's total")]
    MarketingInvalidPoints,
    #[msg("nothing to claim: this wallet has already taken its whole entitlement under the current snapshot")]
    MarketingNothingToClaim,
    #[msg("the payout would exceed the allocation or what the vault holds")]
    MarketingInsolvent,
    #[msg("this allocation has already been settled: its remainder was burned")]
    MarketingAlreadySettled,
    #[msg("settle is not allowed yet: the vault burns at claim_end when the threshold was never met, or 7 days after it when it was")]
    MarketingSettleNotYetAllowed,
    #[msg("only a wallet that has claimed from this allocation can owe the paper-hands tax")]
    MarketingNotAClaimant,
    #[msg("no paper-hands tax is due: the excess is zero")]
    MarketingNothingDue,
    #[msg("the founder cannot claim from its own airdrop allocation")]
    MarketingFounderCannotClaim,
    #[msg("a replacement snapshot cannot shrink total_points: it is the denominator of every entitlement")]
    MarketingSnapshotNotMonotonic,
    #[msg("only the marketing authority may publish snapshots, and only the launchpad config authority may set it")]
    MarketingUnauthorized,
    #[msg("this launch has a marketing allocation: pass its ['allocation', mint] account and ['marketing_vault', mint] vault")]
    MarketingAllocationMissing,
    // ── 6090 — appended after the marketing bolt-on's roster. ──
    #[msg("create_launch_marketing is retired: launch with create_launch_split and set marketing_bps there — the allocation rides the same composite hook as every launch")]
    MarketingRetiredUseSplit,
    // ── 6091, 6092 — appended after the retirement of the marketing create. ──
    #[msg("create_launch_gold is retired: a holders-only launch is create_launch_split with team 0 / dev 0 / holders 50 and an hour — every launch is a split now")]
    GoldRetiredUseSplit,
    #[msg("this mint is a split launch: pass its ['split', mint] record with the trade — omitting it would route the creator leg around the locked split")]
    SplitMissing,
    // ── 6093–6102 — pre-launch marketing's three modes (founder, 2026-10-17;
    // docs/pre-launch-marketing-2026-10-17.md §3.3), appended after SplitMissing
    // in the design's order; 6102 appended the same day by the review's fix
    // wave (publish_curated_snapshot's compare-and-swap on total_claimed).
    // APPEND ONLY below `MarketingCuratedClaimsMoved`. ──
    #[msg("marketing_mode must be 0 (farmed) or 1 (founder-curated, which needs an allocation); a gate mode must be 0 (open) or 1 (whitelist); a member status must be 0 (cleared), 1 (approved) or 2 (removed)")]
    MarketingModeInvalid,
    #[msg("a founder-curated allocation has no open/whitelist switch and no member list: its slices are the founder's own published snapshot")]
    MarketingGateCurated,
    #[msg("this allocation is in whitelist mode and this wallet is not on the founder's approved list")]
    MarketingNotWhitelisted,
    #[msg("the founder removed this wallet from the allocation's list: it cannot claim in either mode")]
    MarketingMemberRemoved,
    #[msg("claim_marketing is retired: claim with claim_marketing_v2, which carries the allocation's gate and this wallet's member account")]
    MarketingClaimUseV2,
    #[msg("the gate's version moved since it was read: re-read the gate and sign the mode change again")]
    MarketingGateStale,
    #[msg("whitelist mode needs at least one approved wallet on chain: save the list first, then switch")]
    MarketingWhitelistEmpty,
    #[msg("a founder-curated allocation's snapshot is published by the founder's own signature (publish_curated_snapshot), never by the marketing authority")]
    MarketingCuratedFounderPublish,
    #[msg("publish_curated_snapshot is for a founder-curated allocation only: a farmed allocation's snapshot comes from the marketing authority")]
    MarketingNotCurated,
    #[msg("a claim landed after the founder read the claims: total_claimed no longer equals expected_total_claimed — re-read the claims, re-check the slices and publish again")]
    MarketingCuratedClaimsMoved,
    // ── 2026-11-01 security-review fix wave (H-1, H-2, M-2, L-3, L-4, L-5).
    // APPEND ONLY below `MarketingCuratedClaimsMoved` — error codes are positional. ──
    #[msg("the recipient's fee vault [\"fee_vault\", recipient] must ride in the remaining accounts, writable")]
    FeeVaultMissing,
    #[msg("nothing above the fee vault's rent floor to claim")]
    FeeVaultEmpty,
    #[msg("presale duration out of bounds (PRESALE_MIN_DURATION_SECONDS..=PRESALE_MAX_DURATION_SECONDS)")]
    PresaleDurationInvalid,
    #[msg("the presale deadline has passed: no further contributions")]
    PresaleDeadlinePassed,
    #[msg("refunds open only after the presale deadline, and only if the target was not reached")]
    PresaleNotRefundable,
    #[msg("this contribution record still backs an unclaimed presale allocation and cannot be closed")]
    ContributionNotClosable,
    #[msg("the curve has not sold out: graduation requires real_token_reserves == 0")]
    CurveNotSoldOut,
    #[msg("the quote mint has a live mint or freeze authority, or a permanent-delegate / frozen-by-default / non-transferable extension")]
    QuoteMintHasAuthority,
    #[msg("the sale is worth zero lamports after rounding")]
    SellWorthNothing,
    #[msg("the proceeds do not cover the one-time rent top-up of a recipient fee vault")]
    FeeVaultTopUpExceedsProceeds,
    #[msg("the graduated liquidity cannot cover the migration fee")]
    MigrationFeeExceedsLiquidity,
    /// 6114. Appended — never renumber the codes above it.
    #[msg("min_tokens_out must be greater than zero: a zero floor lets a bad fill settle silently")]
    MinTokensOutZero,
    // ── 6115 — Zero Capital (founder, 2026-11-06; docs/zero-capital-launch-
    // 2026-11-06.md §8.1), appended after MinTokensOutZero (6114). The
    // grant's own refusals (Locked, AlreadyClaimed, BadUnlock…) are
    // sigma_zerocap's; this is the launchpad's one word for a Zero Capital
    // create whose zerocap accounts are not usable — on the wire by address
    // (Anchor checked the seeds) but with no config behind them.
    // APPEND ONLY below `ZeroCapAccountsMissing`. ──
    #[msg("a Zero Capital launch needs the zerocap config, grant and vault accounts on the wire")]
    ZeroCapAccountsMissing,
    // ── 6116–6119 — fee sharing (founder, 2026-11-15), appended after
    // ZeroCapAccountsMissing (6115). APPEND ONLY below `HandoffAccountsMissing`. ──
    /// 6116. `configure_big_red` (enable or disable alike — it would overwrite
    /// the flag), once the leg is handed over. `init_quote_config` is closed
    /// too, but NOT by this code: its account list is frozen, so the handover
    /// squats its quote vault and it fails in the system program instead.
    #[msg("this market's creator fees were handed over to a sharing config: Big Red can no longer be configured")]
    CreatorFeesHandedOver,
    /// 6117.
    #[msg("creator fees cannot be handed over while Big Red is enabled: disable it first")]
    HandoffBigRedEnabled,
    /// 6118.
    #[msg("creator fees cannot be handed over on a pair market: the sharing config holds SOL only")]
    HandoffQuoteMarket,
    /// 6119.
    #[msg("this market's creator fees were handed over: the trade needs its creator_handoff record on the wire")]
    HandoffAccountsMissing,
    // ── 6120 — audit #20 (2026-11-12): an admin setter handed the default
    // pubkey (an uninitialised client field) would point the treasury or the
    // snapshot publisher at the System Program's address — fees burned, the
    // publisher unrecoverable. Appended after fee sharing's deployed 6116–6119.
    // APPEND ONLY below `AdminKeyIsDefault`. ──
    /// 6120.
    #[msg("an authority or treasury cannot be set to the default (all-zero) pubkey")]
    AdminKeyIsDefault,
}

#[cfg(test)]
mod audit_2026_11_12_tests {
    use super::LaunchpadError;

    /// Audit #20: the appended refusal sits at 6120, right after fee sharing's
    /// HandoffAccountsMissing (6119), which is deployed — an append, never a
    /// renumbering.
    #[test]
    fn admin_key_is_default_is_appended_at_6120() {
        assert_eq!(u32::from(LaunchpadError::HandoffAccountsMissing), 6119);
        assert_eq!(u32::from(LaunchpadError::AdminKeyIsDefault), 6120);
    }
}
