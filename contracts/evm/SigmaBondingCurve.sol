// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaLaunchToken} from "./SigmaLaunchToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// The graduation target. Only `seed()` is needed here; the pool is deployed
/// and owned separately, and the launchpad deliberately knows nothing else
/// about it.
/// Deploys Big Red vaults. Kept behind an interface so the vault's creation
/// bytecode is NOT embedded here — inlining `new SigmaBigRed(...)` took this
/// contract from 10.86 KB to 16.38 KB, and the curve is the thing every trade
/// touches.
interface ISigmaBigRedFactory {
    function create(
        address creator,
        address token,
        address curve,
        uint16 buybackBps,
        uint256 autoTriggerMarketCap
    ) external returns (address);
}

interface ISigmaPoolFactory {
    function create(address launchpad, address token, address creator, address treasury)
        external
        returns (address);
}

interface ISigmaPool {
    function seed(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient) external;
    function setTreasury(address treasury) external;
    /// Read back to PROVE the seed took. See the note in migrate().
    function seeded() external view returns (bool);
    /// Gold only: tells the pool its creator leg reflects to holders and is
    /// waived inside the hour. Launchpad-only, pre-seed, one-shot.
    function setGoldToken(address token) external;
    function setCashback() external;
}

/// Deploys Gold tokens — the ERC-20 that reflects the creator leg to its own
/// holders. Behind an interface for the same reason the Big Red factory is:
/// an OpenZeppelin ERC-20 plus an accumulator is creation bytecode that must
/// not ride inside the contract every trade touches.
interface ISigmaGoldFactory {
    function create(
        string calldata name_,
        string calldata symbol_,
        uint256 totalSupply_,
        address creator,
        uint8 hourUtc
    ) external returns (address);
}

/// What the curve needs from a Gold token it created: the hour rule on every
/// trade, and the pool introduction at graduation. Nothing else — the token's
/// accumulator is its own business.
interface ISigmaGoldLaunch {
    function isGoldHour() external view returns (bool);
    function setPool(address pool_) external;
}

/// Deploys Bagwork launch tokens (BAGWORK_CONTRACT_SPEC.md). Behind an
/// interface for the same reason the Big Red and Gold factories are: the
/// token's creation bytecode must not ride inside the contract every trade
/// touches.
interface ISigmaBagworkFactory {
    function create(
        string calldata name,
        string calldata symbol,
        uint256 totalSupply,
        address creator,
        uint16 taxBps
    ) external returns (address);
}

/// The two one-shot introductions a Bagwork token takes from its venue (spec
/// §4.5, reading A9): the venue's reserves and its buyback vault are
/// counterparties, not holders, and the token has to be told which they are.
interface ISigmaBagworkToken {
    function setPool(address pool) external;
    function setBigRed(address bigRed) external;
}

/// @title SigmaBondingCurve
/// @notice The EVM twin of `programs/sigma-launchpad` (Solana). One contract
///         holds many markets, exactly as the Solana program holds many Market
///         PDAs — a factory-per-token would multiply deploy gas for no gain.
///
/// ============================================================================
/// CURVE SHAPE — WHY THIS IS A MIRROR AND NOT A REIMPLEMENTATION
/// ============================================================================
/// The Rust curve (programs/sigma-launchpad/src/curve.rs) is a constant product
/// over VIRTUAL reserves: k = virtual_sol * virtual_token, recomputed per trade.
/// Its shape is fixed by three ratios, not by three absolute numbers:
///
///     virtual_token / virtual_quote = 1.073e15 / 3.0e10   (constants.rs:17-18)
///     curve_tokens  / total_supply  = 7.931e14 / 1.0e15  = 0.7931
///     graduation    / virtual_quote = 8.5e10  / 3.0e10   = 85/30
///
/// Every one of those is preserved here EXACTLY. What changes is denomination:
/// Solana prices in lamports (1e9) against 6-decimal tokens; this prices in wei
/// (1e18) against 18-decimal tokens.
///
/// The quote scale is a DEPLOY PARAMETER (`initVirtualQuote`), not a constant,
/// because the GRADUATION POINT IS PER-CHAIN while the curve's shape is not.
///
/// ⚠️ EACH CHAIN MATCHES ITS OWN REFERENCE VENUE. NOT EACH OTHER.
///     Solana graduates at 85 SOL   — Pump.fun's point. The Rust is the spec;
///                                    a token-count invariant, never
///                                    redenominated to a dollar figure.
///     Robinhood graduates at 4.2 ETH — PONS's point, native, founder-locked.
///
/// The numbers differ because the reference implementations differ. They are
/// NOT a conversion of one another, and equalising the dollar raise across
/// chains is explicitly not the goal — an earlier version derived this scale
/// from a $7,800 USD target chosen to match 85 SOL in dollars, which made an
/// immutable on-chain constant depend on a price typed at a command line.
///
/// What IS identical on both chains is everything that is not a number: the
/// 85/30 curve shape, no external seed, no creator deposit, no protocol
/// top-up, LP burned, liquidity locked permanently. The pool is built entirely
/// from what the curve collected, the same shape as Pons and Pump.fun.
///
/// scripts/evm/deploy-launchpad.ts holds the 4.2 ETH target and derives the
/// scale from it as `target * 30 / 85`.
///
/// ============================================================================
/// FEE MODEL — 1.30% TOTAL, ENFORCED HERE, NOT IN APP CODE
/// ============================================================================
/// Robinhood platform-launched split (founder-locked 2026-09-06):
///     creator  0.70%  ( 70 bps)  -> paid in the QUOTE ASSET (ETH), never the
///                                   launched token. 0.10% of it is the launch
///                                   referral slice below.
///     lp       0.20%  ( 20 bps)  -> accrues to this market's LP reserve and
///                                   seeds the locked pool at graduation
///     treasury 0.40%  ( 40 bps)  -> Sigma treasury
///                        ------
///     total    1.30%  (130 bps)
///
/// The referral is a SLICE OF THE CREATOR'S 0.70%, never a fifth leg and never
/// added on top: with a partner named the creator takes 0.60% and the partner
/// 0.10%; with none the creator takes the whole 0.70%. The trader pays 1.30%
/// either way and Sigma's 0.40% is a function of the fee alone — no contract
/// touches it (spec §0.1). CREATOR_FEE_BPS below is the creator NET of the
/// slice, so CREATOR_FEE_BPS + REFERRAL_FEE_BPS is the 70 bps creator leg.
///
/// ⚠️ THE REFERRAL IS NAMED AT CREATION NOW, NOT PER TRADE (spec §1.6).
/// It used to be an argument on buy/sell, which is the AMM's model on the
/// wrong venue: on a curve the party owed the introduction brought the LAUNCH,
/// not the swap. So the creator names ONE partner once through
/// `setLaunchReferral`, and every curve trade on that market pays the slice
/// there instead of to them. `referrer` survives on buy/sell for client
/// compatibility and is IGNORED — see the comment on `buy`. SigmaPool is
/// untouched: per-trade referral is the right model on an AMM, and that is
/// where it stays.
///
/// ⚠️ THIS BLOCK PREVIOUSLY SPLIT THE TWO UNPAYABLE PER-TRADE CASES: no
/// referrer folded the slice to TREASURY (0.50% on that trade) and a
/// self-referral returned it to the creator. Neither survives, and the first
/// is the shape every warning in this file exists to prevent — Sigma's portion
/// moving because a referral did or did not fire. There is no per-trade case
/// left to be unpayable: the slice is the creator's either way.
///
/// The constructor asserts the legs sum to TRADE_FEE_BPS.
///
/// That guard exists because of a defect the Solana program HAD, and which the
/// same branch as this file fixed: TRADE_FEE_BPS and the split constants had
/// zero readers, the runtime rate was config.trade_fee_bps, and the whole fee
/// went to one treasury with no split at all. Both programs now enforce their
/// split on chain. Stated in the past tense deliberately — an auditor reading
/// this in the present tense would go looking for a live bug that is not there.
///
/// ⚠️ THE TWO CHAINS SPLIT DIFFERENTLY, ON PURPOSE (founder 2026-09-06).
/// Solana is 50 creator / 20 lp / 60 Sigma (programs/sigma-launchpad
/// constants.rs, where §1.6 moved the 10 the treasury used to hold INTO
/// TREASURY_FEE_BPS = 60 and took the referral slice out of the creator's 50
/// instead — Sigma's total take did not move). This contract is 60 creator +
/// 10 referral / 20 lp / 40 treasury, i.e. a 70 bps creator leg with the slice
/// inside it. Both total 130 bps and on both the slice comes out of the
/// creator; it is the creator/Sigma division that differs: 0.5/0.6 there,
/// 0.7/0.4 here.
///
/// ⚠️ THIS BLOCK USED TO SAY "70 creator / 20 lp / 10 referral / 30 treasury".
/// That also sums to 130, which is exactly why the constructor's sum guard
/// could not catch it — and it is the retired treasury-pays model the FEE MODEL
/// block above repudiates. A 30 here would read as Sigma's portion having been
/// touched, which no contract does (spec §0.1).
///
/// src/lib/launchpad/fees.ts carries BOTH schedules: FEE_TIERS.bonding (Solana)
/// and FEE_TIERS.bonding_evm (this contract's four numbers), reached through
/// bondingTierFor(chain) / creatorFeeLabelFor(chain). The bare CREATOR_FEE_LABEL
/// is still the SOLANA constant, so no Robinhood fee disclosure may read it —
/// it would understate the creator's share by 10 bps (0.50% against 0.60%).
///
/// FLAT FOREVER, NO CLIFF — during bonding AND after it. This sentence used to
/// read "the $15M tier applies only after graduation, on the AMM", which is the
/// SOLANA rule copied onto the wrong chain. Robinhood has one schedule for the
/// life of the token: 1.30% on the curve, then SigmaPool's flat 1.30% on the
/// AMM. SigmaPool has no tier mechanism and must not grow one — it never reads
/// a market cap, and harness-fee-split asserts that it cannot.
///
/// The $15M cliff is a Solana-only construct (programs/sigma-dex tiers a pool
/// STANDARD/LARGE). Two chains, two schedules, never blended — and a comment
/// that blends them is how the blending starts.
///
/// ============================================================================
/// PAYOUTS ARE PULL, NOT PUSH
/// ============================================================================
/// Creator and treasury balances accrue in `claimable` and are withdrawn by
/// their owner. A push would let one reverting recipient (a contract creator, a
/// treasury multisig with an expensive fallback) brick every trade on the
/// market. The Solana program can push safely because a system transfer to a
/// wallet cannot execute code; on EVM it can.
contract SigmaBondingCurve {
    // ── Errors ──────────────────────────────────────────────────────────────
    error Paused();
    error NotAuthority();
    error NotActive();
    error AlreadyExists();
    error UnknownMarket();
    error TradeTooSmall();
    /// @notice A swap was attempted before `Market.tradingStartsAt`.
    error TradingNotOpen();
    /// @notice A launch delay above MAX_LAUNCH_DELAY was requested.
    error DelayTooLong();
    error SlippageExceeded();
    error InsufficientCurveTokens();
    error NotGraduatable();
    error AlreadyGraduated();
    error FeeSplitMismatch();
    error FeeTooHigh();
    error ZeroAddress();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();
    error MathError();
    error NotStalled();
    /// @notice A one-shot configuration was written a second time.
    error AlreadySet();
    /// @notice A Gold hour outside 0–23 was requested.
    error BadHour();
    /// @notice Only the market's creator may do this.
    error NotCreator();
    /// @notice A creator named THEMSELVES as the launch referral partner. The
    ///         slice already belongs to them; routing it through a second
    ///         payee would only cost them a claim.
    error SelfReferral();

    // ── Fee constants (bps). These are READ by the fee math below. ──────────
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant TRADE_FEE_BPS = 130; // 1.30% total
    /// @notice The creator NET of the referral slice. The creator LEG is
    ///         CREATOR_FEE_BPS + REFERRAL_FEE_BPS = 70; this is what is left
    ///         once a named partner takes its 10, and an unreferred market
    ///         pays its creator both numbers.
    ///
    ///         ⚠️ 60, NOT 70, AND IT IS NOT GOING TO 70. Spelling the leg as a
    ///         single 70 would be the honest reading of "the creator's 0.70%",
    ///         but these four constants are pinned by absolute value in
    ///         test/evm/SigmaGold.t.sol and read as a four-term sum by the
    ///         constructor, verify-curve-parity and harness-fee-split. The
    ///         split that moved in §1.6 is WHO the 10 is paid to, not the
    ///         arithmetic of the legs, so the constants hold still and the
    ///         sentence above carries the meaning.
    uint16 public constant CREATOR_FEE_BPS = 60; // 0.60% -> creator, in ETH
    uint16 public constant LP_FEE_BPS = 20; // 0.20% -> LP reserve
    /// @notice A SLICE OF the creator's 70 bps leg, never added on top and
    ///         never taken from Sigma: with a launch referral named the creator
    ///         takes 60 and the partner 10, with none the creator takes all 70.
    ///         TRADE_FEE_BPS is 130 in both worlds and the trader pays the
    ///         same.
    ///
    ///         ⚠️ IT HAS NOW BEEN WRONG IN BOTH DIRECTIONS, AND NEITHER
    ///         CORRECTION WAS THE LAST ONE. It first read "treasury went 40 ->
    ///         30 to fund it" (the referral out of Sigma's share); that was
    ///         inverted to "the creator went 70 -> 60 to fund it", which is
    ///         the arithmetic here and still describes a PER-TRADE referrer
    ///         who could fold the slice back to Sigma. §1.6 removed the folding
    ///         entirely: the slice belongs to the creator leg and the only
    ///         question is whether a partner was named at creation.
    uint16 public constant REFERRAL_FEE_BPS = 10; // 0.10% -> launch referral partner
    uint16 public constant TREASURY_FEE_BPS = 40; // 0.40% -> Sigma treasury
    /// @notice Safety ceiling on the configurable graduation fee. Mirrors
    ///         constants.rs:47 MAX_FEE_BPS.
    uint16 public constant MAX_FEE_BPS = 500;

    // ── Curve constants, token side (mirrors constants.rs at 1e18) ──────────
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18; // 1e9 * 1e18
    uint256 public constant INIT_VIRTUAL_TOKEN = 1_073_000_000e18; // 1.073e9
    uint256 public constant CURVE_TOKENS = 793_100_000e18; // 7.931e8
    uint256 public constant LP_RESERVED_TOKENS = TOTAL_SUPPLY - CURVE_TOKENS; // 206.9e6

    /// @notice Graduation as a ratio of the virtual quote reserve: 85/30,
    ///         identical to GRADUATION_SOL_THRESHOLD / INIT_VIRTUAL_SOL
    ///         (constants.rs:26 / :17).
    uint256 public constant GRADUATION_NUM = 85;
    uint256 public constant GRADUATION_DEN = 30;

    // ── Snipe tax (Pons-style), EVM only ────────────────────────────────────
    /// @notice Opening rate, 99%. Decays by half each whole second and is hard
    ///         cut to zero once the window closes, so it reaches zero at 3s
    ///         rather than merely approaching it.
    /// @notice Longest launch delay a creator may set.
    ///
    /// ⚠️ LIFTED, NOT CHOSEN. `launchTimerHours` in
    /// src/app/api/launchpad/evm/record/route.ts:109 is
    /// `z.number().int().min(0).max(24)` — the advisory off-chain field this gate
    /// replaces. Relocating its existing bound introduces no new parameter; picking
    /// a fresh number would have. 0 is allowed and means "open immediately", which
    /// is the behaviour every launch had before this existed.
    uint32 public constant MAX_LAUNCH_DELAY = 24 hours;

    uint16 public constant SNIPE_TAX_OPENING_BPS = 9_900;
    uint32 public constant SNIPE_TAX_WINDOW = 3 seconds;
    uint32 public constant SNIPE_TAX_HALF_LIFE = 1 seconds;

    /// @notice After this long without graduating, a market's accrued LP
    ///         reserve can be swept to the treasury by anyone.
    ///
    /// ⚠️ THIS EXISTS BECAUSE THE RESERVE WAS OTHERWISE UNRECOVERABLE.
    /// `lpFeeReserve` had exactly one exit — graduate() — which is gated on
    /// reaching the graduation threshold. Most bonding launches never graduate,
    /// and the snipe tax routes up to 99% of an opening buy into that same
    /// reserve, so a single early trade could strand an unbounded amount of ETH
    /// in this contract with no function able to move it: not to the buyer, not
    /// to the treasury, not to the authority. There is no proxy, so no upgrade
    /// could add a rescue later either.
    ///
    /// Permissionless and time-boxed rather than authority-only, deliberately:
    /// an authority-only sweep would be a standing claim on live markets' funds,
    /// and this must not be usable against a launch that is merely slow.
    uint32 public constant STALL_PERIOD = 90 days;

    // ── Config (mirrors the Solana ["config"] PDA singleton) ────────────────
    address public authority;
    address public treasury;
    uint16 public graduationFeeBps;
    bool public paused;
    uint64 public launchCount;

    /// @notice Virtual quote reserve every new market starts at, in wei. Sets
    ///         the curve's denomination; see the CURVE SHAPE note above.
    uint256 public immutable initVirtualQuote;
    /// @notice Derived, never stored per market: initVirtualQuote * 85 / 30.
    uint256 public immutable graduationQuote;
    /// @notice Minimum buy, mirrors MIN_BUY_LAMPORTS (constants.rs:50) scaled
    ///         to this chain's quote denomination.
    uint256 public immutable minBuyQuote;
    /// @notice Where the snipe tax goes. Defaults to the market's LP reserve so
    ///         it deepens the pool every holder eventually trades against,
    ///         rather than being extracted. `false` routes it to the treasury.
    bool public immutable snipeTaxToLp;

    /// @notice Deploys Big Red vaults on request. address(0) means Big Red is
    ///         unavailable in this deployment, and asking for it reverts rather
    ///         than silently creating a market without one.
    address public immutable bigRedFactory;

    /// @notice Deploys the AMM pool for the permissionless migrate fallback.
    ///         See SigmaPoolFactory for why the fallback deploys rather than
    ///         accepts an address.
    address public immutable poolFactory;

    /// @notice Deploys Gold tokens on request. address(0) means Gold is
    ///         unavailable in this deployment, and asking for it reverts rather
    ///         than silently creating a plain market — exactly bigRedFactory's
    ///         rule.
    ///
    /// ⚠️ SET ONCE BY THE AUTHORITY, NOT IN THE CONSTRUCTOR. The constructor's
    /// eight arguments are encoded POSITIONALLY by every Foundry suite under
    /// test/evm, by both ethereumjs-VM harnesses (scripts/evm/harness-*.mjs)
    /// and by scripts/evm/deploy-launchpad.ts; a ninth would re-index all of them
    /// for a feature none of them exercise. `setGoldFactory` refuses a second
    /// write, so this carries the same cannot-be-re-pointed property the
    /// `immutable` keyword gives bigRedFactory — a factory that could be
    /// swapped is a factory whose future tokens' code is chosen after the
    /// venue was priced on the old one.
    address public goldFactory;

    /// @notice Markets whose token is a SigmaGoldToken: the creator leg is
    ///         credited to the TOKEN (which reflects it to holders) and is
    ///         waived inside the creator's hour. Read by _routeFee on every
    ///         trade and by _migrateInto once.
    ///
    /// A mapping rather than a Market field, deliberately. `markets(address)`
    /// returns the struct as a tuple that test/evm/FeeSplit.t.sol destructures
    /// at EXACT arity and that the harnesses read positionally — an appended
    /// bool would still compile the harnesses and fail the suite. The pool
    /// address and the open time went INTO the struct because readers needed
    /// them off chain; nothing off chain needs this bit from the tuple, since
    /// `isGold(token)` is its own getter.
    mapping(address => bool) public isGold;
    /// @notice Cashback launch kind — a binary fork locked at creation: the
    ///         creator's leg is redirected to the trader who paid it,
    ///         pull-claimable; Sigma's 40 and the LP's 20 are a plain market's.
    ///         A standalone mapping beside `isGold` for the reason
    ///         its docblock records — `markets(address)`'s tuple is destructured
    ///         positionally by the harnesses. Written in exactly one place
    ///         (`_createCashbackLaunch`); no setter.
    mapping(address => bool) public isCashback;

    // ── Bagwork (BAGWORK_CONTRACT_SPEC.md) ──────────────────────────────────
    /// @notice Deploys Bagwork launch tokens for `createBagworkLaunch`. Venue
    ///         plumbing, set by the authority like `treasury`: it decides which
    ///         token bytecode FUTURE Bagwork launches get and nothing about a
    ///         token already created, whose rules are immutable.
    ///
    /// ⚠️ UNLIKE `goldFactory`, THIS IS RE-POINTABLE, and `setBagworkConfig`
    /// has no AlreadySet guard — so that the venue can ship a later token
    /// implementation for FUTURE launches without redeploying the curve. What
    /// that re-pointing can reach is bounded by the field's own scope: the
    /// bytecode the NEXT `createBagworkLaunch` deploys, and nothing about a
    /// token already created, whose rules are immutable once its constructor
    /// has run.
    ///
    /// ⚠️ IT USED TO REACH FURTHER, AND THAT IS WHY THE FLOOR IS A CONSTANT.
    /// This setter also wrote a `quoteUsdPool` — a venue-level dollar-stable
    /// pool every live Bagwork token read on every walled outflow — which made
    /// one `onlyAuthority` call move EVERY existing launch's wall at once, and
    /// the missing AlreadySet guard was justified BY that reach (the pool had
    /// to stay rotatable). The floor is now `SigmaBagworkToken.FLOOR_ETH`, a
    /// compiled native-asset constant on the same rule as Solana's 10 SOL, so
    /// the pool and that reach are gone. Do not reintroduce a venue-level
    /// figure the floor reads: the authority would own every launch's wall
    /// again.
    address public bagworkFactory;

    /// @notice Which markets are Bagwork launches — the tokens `_migrateInto`
    ///         must introduce the pool to BEFORE the seed moves (A9).
    ///
    /// A mapping rather than a `Market` field for exactly the reason recorded
    /// on `isGold` above: the struct's tuple arity is destructured by suites
    /// under test/evm and read positionally by both ethereumjs harnesses, and
    /// `isBagwork(token)` is its own getter.
    mapping(address => bool) public isBagwork;

    /// @notice The launch referral partner for a market, or address(0) when the
    ///         creator named none. While the token trades on this curve, 10 bps
    ///         of every trade's fee — a SLICE of the creator's own 70, never an
    ///         addition and never out of Sigma's 40 — is credited here instead
    ///         of to the creator. Set once by the creator through
    ///         `setLaunchReferral`; see there for why it cannot be changed.
    ///
    /// ⚠️ A MAPPING, NOT A `Market` FIELD, AND SPEC §1.6 CALLS IT
    /// `Market.referralWallet`. `markets(address)` returns the struct as a
    /// tuple and two suites destructure it at EXACT ARITY — SigmaGold.t.sol's
    /// `_reserves` and SigmaBigRed.t.sol's vault read, 18 components each — so
    /// a nineteenth field does not fail those files' assertions, it stops them
    /// COMPILING, and forge builds the whole test tree before it runs any of
    /// it. The fix is in files this pass does not own, so the field would take
    /// the entire suite red to move one address into a tuple nothing off chain
    /// reads positionally. `isGold` above is the same decision for the same
    /// reason and records it in the same words; `referralWallet(token)` is the
    /// getter, so every off-chain reader gets the spec's field by name.
    mapping(address => address) public referralWallet;

    // ── Market (mirrors the Solana Market account, state.rs:44-77) ──────────
    struct Market {
        address token;
        address creator;
        uint256 virtualQuote;
        uint256 virtualToken;
        /// @dev Real quote collected on the curve. THE GRADUATION TRIGGER, and
        ///      it accumulates the POST-FEE amount, exactly as lib.rs:345 adds
        ///      `sol_for_curve` and not `sol_in`.
        uint256 realQuoteReserves;
        uint256 realTokenReserves;
        uint256 lpReservedTokens;
        /// @dev The 0.20% LP leg, accrued during bonding. During bonding the
        ///      curve IS the liquidity, so this is held rather than paid out,
        ///      and it seeds the locked pool at graduation.
        uint256 lpFeeReserve;
        /// @dev The treasury leg, accrued and HELD. Founder rule: during
        ///      bonding the creator is paid in real time and everything else is
        ///      held until graduation. Released to the treasury by graduate(),
        ///      and swept alongside lpFeeReserve by sweepStalledReserve() so it
        ///      is never a second bucket with no exit.
        uint256 protocolFeeReserve;
        uint256 lpReservedQuote;
        uint64 createdAt;
        /// @dev Optional Big Red vault. When non-zero the creator's leg is
        ///      credited HERE instead of to the creator's wallet — a REDIRECT
        ///      of their own share, never an extra fee and never out of the
        ///      treasury's. It is the leg NET of any launch referral: §1.6
        ///      takes the partner's 10 bps first and the remainder follows the
        ///      destination's rule, so the vault takes 0.60% on a referred
        ///      market and the whole 0.70% on an unreferred one. Set once at
        ///      createLaunch and never again: a mutable destination would let a
        ///      creator's fee stream be re-pointed after buyers had priced the
        ///      launch on it — the same reason `referralWallet` is one-shot.
        address bigRed;
        bool graduated;
        bool finalized;
        bool migrated;
        /// @dev Unix seconds of the LAST ACTIVITY — stamped at creation and on
        ///      every buy and sell.
        ///
        /// ⚠️ STALENESS, NOT AGE, AND NOT `createdAt`. sweepStalledReserve used
        /// to measure `block.timestamp - createdAt`, which fires on any market
        /// older than the stall period REGARDLESS of whether it is still
        /// trading — so a healthy 91-day-old launch would have its held LP and
        /// protocol legs swept to the treasury, and again on every subsequent
        /// accrual, right up to the graduating trade. The sweep is for launches
        /// that DIED, and "died" is measured from the last trade.
        ///
        /// `createdAt` cannot simply be re-stamped: it is the snipe-tax epoch
        /// (see snipeTaxBps call sites), so moving it would re-arm a 99% tax on
        /// a live market. Two clocks, two jobs — which is exactly why the
        /// Anchor program carries `last_activity_at` alongside its own
        /// creation time (state.rs:94-106, lib.rs:400 and :486).
        ///
        /// APPENDED, deliberately: `markets(address)` is a public getter whose
        /// tuple ordering is consumed positionally (scripts/evm/harness-*.mjs,
        /// src/lib/treasury/report.ts). Inserting mid-struct would silently
        /// renumber every field after it.
        uint64 lastActivityAt;
        /// @dev The AMM pool this market migrated into, or address(0) before
        ///      migration.
        ///
        /// ⚠️ RECORDED ON CHAIN BECAUSE THE PERMISSIONLESS EXIT HAS NO WRITER.
        /// migrateStalled() deploys its own pool through the factory and only
        /// EMITTED the address. Nothing in this repo indexes that event, and
        /// TokenLaunch.poolAddress had exactly one writer at the time —
        /// scripts/evm/deploy-pool.ts, the AUTHORITY flow migrateStalled exists
        /// to replace. ⚠️ IT NOW HAS TWO: src/lib/evm/indexMarkets.ts heals the
        /// row from this very field (patchPoolAddress), which is what this
        /// field was added to make possible. The present-tense "exactly one
        /// writer" was made false by the same change that wrote this comment. So a market that
        /// took the fallback had a real, seeded pool that no off-chain reader
        /// could ever learn: the indexer hit GRADUATED_POOL_UNKNOWN and skipped
        /// it forever, leaving the row unpriced and stuck at LIVE.
        ///
        /// APPENDED, never inserted: the public getter returns this struct as a
        /// tuple and callers read it positionally, so a field added anywhere
        /// else silently re-indexes every reader.
        address pool;
        /// @dev Unix seconds before which EVERY swap on this market reverts. Stamped
        ///      once at creation as `block.timestamp + delaySeconds` and never
        ///      written again — a mutable open time would let a creator re-close a
        ///      market buyers had already priced.
        ///
        /// ⚠️ ALSO THE SNIPE-TAX EPOCH, WHICH `createdAt` USED TO BE.
        /// The tax is measured from HERE, not from creation. With the old anchor a
        /// delay of 3 seconds or more meant trading opened after the tax had already
        /// decayed to zero, so E3 would have silently disabled it — the two features
        /// cancelling rather than composing. "Early" means early relative to the
        /// actual open. With `delaySeconds == 0` the two timestamps are equal and the
        /// behaviour is identical to before this field existed, which is what
        /// test_ZeroDelayIsTodaysBehaviour pins.
        ///
        /// APPENDED for the same reason `lastActivityAt` and `pool` were: the
        /// `markets(address)` getter's tuple is consumed positionally
        /// (scripts/evm/harness-fee-split.mjs reads fields 4, 7 and 8;
        /// src/lib/treasury/report.ts reads m[8]). Appending leaves every existing
        /// index where it was; inserting would silently renumber them.
        uint64 tradingStartsAt;
    }

    mapping(address => Market) public markets;
    address[] public allMarkets;

    /// @notice Pull-payment balances, in wei. Creator, treasury, anyone owed.
    mapping(address => uint256) public claimable;

    uint256 private _lock = 1;

    // ── Events (mirror events.rs) ───────────────────────────────────────────
    event MarketCreated(
        address indexed token,
        address indexed creator,
        uint256 virtualQuote,
        uint256 virtualToken,
        address bigRed
    );
    event Trade(
        address indexed token,
        address indexed trader,
        bool isBuy,
        uint256 quoteAmount,
        uint256 tokenAmount,
        uint256 feePaid,
        uint256 snipeTaxPaid,
        uint256 virtualQuote,
        uint256 virtualToken,
        uint256 realQuoteReserves
    );
    event Graduated(address indexed token, uint256 totalQuote, uint256 lpQuote, uint256 lpTokens);
    event Migrated(address indexed token, address indexed pool, uint256 lpQuote, uint256 lpTokens);
    event Claimed(address indexed who, uint256 amount);
    event StalledReserveSwept(address indexed token, uint256 amount);
    event ConfigUpdated(address treasury, uint16 graduationFeeBps, bool paused);
    /// @notice Emitted ALONGSIDE MarketCreated for a Gold launch — the plain
    ///         event still fires so every existing indexer sees the market;
    ///         this one carries what is Gold-specific.
    event GoldLaunched(address indexed token, address indexed creator, uint8 hourUtc);
    event GoldFactorySet(address goldFactory);
    /// @notice The creator named their launch referral partner. Mirrors the
    ///         Solana `LaunchReferralSet` event field for field, so one indexer
    ///         shape serves both chains.
    event LaunchReferralSet(address indexed token, address indexed creator, address indexed wallet);
    /// @notice Emitted ALONGSIDE MarketCreated for a Bagwork launch, exactly as
    ///         GoldLaunched is: the plain event still fires so every existing
    ///         indexer sees the market, and this one carries the one choice the
    ///         creator made.
    event BagworkLaunch(address indexed token, uint16 taxBps);
    event BagworkConfigUpdated(address bagworkFactory);
    event CashbackLaunched(address indexed token, address indexed creator);
    event CashbackAccrued(address indexed token, address indexed trader, uint256 amount);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyAuthority() {
        if (msg.sender != authority) revert NotAuthority();
        _;
    }

    constructor(
        address authority_,
        address treasury_,
        uint256 initVirtualQuote_,
        uint256 minBuyQuote_,
        uint16 graduationFeeBps_,
        bool snipeTaxToLp_,
        address bigRedFactory_,
        address poolFactory_
    ) {
        if (authority_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (initVirtualQuote_ == 0) revert MathError();
        if (graduationFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        // The invariant the Solana program does not have: the legs must sum to
        // the total, checked at construction rather than asserted in a comment.
        if (CREATOR_FEE_BPS + LP_FEE_BPS + REFERRAL_FEE_BPS + TREASURY_FEE_BPS != TRADE_FEE_BPS) {
            revert FeeSplitMismatch();
        }
        authority = authority_;
        treasury = treasury_;
        initVirtualQuote = initVirtualQuote_;
        graduationQuote = (initVirtualQuote_ * GRADUATION_NUM) / GRADUATION_DEN;
        minBuyQuote = minBuyQuote_;
        graduationFeeBps = graduationFeeBps_;
        snipeTaxToLp = snipeTaxToLp_;
        bigRedFactory = bigRedFactory_;
        poolFactory = poolFactory_;
    }

    // ── Curve math — the exact semantics of curve.rs ────────────────────────
    // Forward helpers FLOOR (Solidity integer division already does). The two
    // inverses round UP. That asymmetry is load-bearing and is copied
    // deliberately: see curve.rs:36-43. Flooring `newVt` makes the fill up to
    // one base unit larger, so rounding runs in the BUYER's favour and k shrinks
    // very slightly per buy; `quoteInForTokens` is the exact inverse of that
    // floor and is only safe because of it.

    /// @dev `amount * bps / 10_000`, floored. Mirrors curve.rs:14-21.
    function feeCut(uint256 amount, uint16 bps) public pure returns (uint256) {
        return (amount * bps) / BPS_DENOMINATOR;
    }

    /// @dev out = vt - floor(k / (vs + dQuote)). Mirrors curve.rs:25-47.
    function buyTokensOut(uint256 vs, uint256 vt, uint256 quoteForCurve) public pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVs = vs + quoteForCurve;
        uint256 newVt = k / newVs;
        return vt - newVt;
    }

    /// @dev Smallest quote that buys AT LEAST `tokensOut`. Rounds UP so it can
    ///      only ever over-deliver. Mirrors curve.rs:58-78.
    function quoteInForTokens(uint256 vs, uint256 vt, uint256 tokensOut) public pure returns (uint256) {
        uint256 targetVt = vt - tokensOut;
        if (targetVt == 0) revert MathError();
        uint256 k = vs * vt;
        uint256 newVs = (k + targetVt - 1) / targetVt; // ceilDiv
        return newVs - vs;
    }

    /// @dev Smallest fee-inclusive amount whose net is at least `net`. Buys are
    ///      quoted GROSS — the user names a total and the fee comes out of it —
    ///      so a clamped fill must shrink the fee too. Mirrors curve.rs:85-98.
    function grossUp(uint256 net, uint16 bps) public pure returns (uint256) {
        uint256 denom = BPS_DENOMINATOR - bps;
        if (denom == 0) revert MathError();
        return (net * BPS_DENOMINATOR + denom - 1) / denom; // ceilDiv
    }

    /// @dev out = vs - floor(k / (vt + dTok)). Mirrors curve.rs:102-116.
    function sellQuoteOut(uint256 vs, uint256 vt, uint256 tokensIn) public pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVt = vt + tokensIn;
        uint256 newVs = k / newVt;
        return vs - newVs;
    }

    /// @notice Snipe tax in bps for a buy `elapsed` seconds after creation.
    ///         99% at t=0, halving each whole second, hard zero at >= 3s.
    function snipeTaxBps(uint64 elapsed) public pure returns (uint16) {
        if (elapsed >= SNIPE_TAX_WINDOW) return 0;
        uint256 halvings = elapsed / SNIPE_TAX_HALF_LIFE;
        return uint16(uint256(SNIPE_TAX_OPENING_BPS) >> halvings);
    }

    // ── Instructions ────────────────────────────────────────────────────────

    /// @notice Mirrors `create_launch` (lib.rs:120-198): mint the fixed supply
    ///         to the vault (this contract), seed the curve, emit. CHARGES NO
    ///         CREATION FEE — like the Solana original, there is no fee
    ///         destination in this path at all.
    /// @notice Create a market, optionally with a Big Red buyback vault attached.
    ///
    /// ⚠️ THE VAULT IS DEPLOYED HERE, IN THE SAME TRANSACTION. Taking a
    /// pre-deployed ADDRESS instead made the feature unreachable in practice:
    /// the only caller is a browser flow with one embedded wallet, so there was
    /// no step at which a vault could have been deployed and its address passed
    /// in, and every EVM market was created with address(0). Deploying it here
    /// keeps the promise the create flow makes — one wallet, one transaction,
    /// no second address to manage.
    ///
    /// @param bigRedBuybackBps Share of each firing spent on an outright
    ///        buyback; the rest seeds liquidity. Pass 0 with a 0 trigger for no
    ///        Big Red at all.
    /// @param bigRedAutoTriggerMcap Market cap (in quote wei) at which anyone
    ///        may fire once. 0 disables auto-firing; manual stays creator-only.
    function createLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint32 delaySeconds
    ) external nonReentrant returns (address token) {
        return _createLaunch(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, delaySeconds);
    }

    /// @notice Create a market AND take the creator's first position, in one call.
    ///
    /// ── WHY THIS EXISTS ──
    /// `createLaunch` is not payable and `buy` is separate, so an EOA needed two
    /// transactions with a public mempool between them. The opening snipe tax decays
    /// to nothing in three seconds, so the creator's choice was: pay 99% to be first,
    /// or wait and let someone else be first. There is no multicall, batch or
    /// delegatecall in this tree, so the bundle could not be assembled off-chain
    /// either. Solana gets this free — one transaction carries both instructions.
    ///
    /// ⚠️ THE CREATOR'S BUY IS EXEMPT FROM THE SNIPE TAX; NOBODY ELSE'S IS.
    /// `m.createdAt` is left at the creation timestamp on purpose, so every other
    /// buyer in that same block still faces snipeTaxBps(0). Backdating createdAt
    /// would have been simpler and would have exempted the snipers too — the
    /// anti-snipe deleted rather than bypassed for one party. The asymmetry is
    /// asserted from both sides in test/evm/LaunchAndBuy.t.sol.
    ///
    /// ── WHY THE AMOUNT IS msg.value AND NOT A PARAMETER ──
    /// A `buyAmount` argument alongside a payable call has two sources of truth for
    /// one quantity, and the failure is silent: send more than you declare and the
    /// excess sticks to the contract; declare more than you send and the arithmetic
    /// runs on money that never arrived. msg.value is the amount, so there is nothing
    /// to reconcile. The create arguments stay typed rather than an opaque `bytes`
    /// blob for the same reason — an abi.decode here would move a compile-time check
    /// to runtime and strip the ABI of its own documentation.
    ///
    /// @param minTokensOut Slippage floor for the creator's buy. A revert here undoes
    ///        the launch too, which is the point of it being one call.
    function launchAndBuy(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint256 minTokensOut,
        uint32 delaySeconds
    ) external payable nonReentrant returns (address token) {
        token = _createLaunch(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, delaySeconds);
        // The launch referral cannot be set yet — setLaunchReferral is a separate
        // transaction and this one has not returned — so the creator's own first buy
        // always pays its whole 70 bps leg to the creator. That is the same answer
        // the retired per-trade referrer gave for this call site.
        _buy(token, msg.value, minTokensOut, false);
    }

    function _createLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint32 delaySeconds
    ) internal returns (address token) {
        if (paused) revert Paused();
        if (delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();

        SigmaLaunchToken t = new SigmaLaunchToken(name_, symbol_, TOTAL_SUPPLY, msg.sender);
        token = address(t);
        Market storage m = _openMarket(token, delaySeconds);
        // A vault is attached only when the creator actually asked for one.
        // `bigRedBuybackBps > 0` is the request; a bare trigger with a zero
        // split would deploy a vault that can only ever add liquidity, which is
        // not what anyone means by "Big Red".
        if (bigRedBuybackBps > 0) {
            if (bigRedBuybackBps > BPS_DENOMINATOR) revert FeeTooHigh();
            // Refuse rather than create a market that silently has no vault —
            // the creator asked for one and would have no way to tell.
            if (bigRedFactory == address(0)) revert ZeroAddress();
            m.bigRed = ISigmaBigRedFactory(bigRedFactory).create(
                msg.sender, token, address(this), bigRedBuybackBps, bigRedAutoTriggerMcap
            );
        }

        allMarkets.push(token);
        unchecked {
            launchCount += 1;
        }
        emit MarketCreated(token, msg.sender, m.virtualQuote, m.virtualToken, m.bigRed);
    }

    /// @dev The Market record every launch gets, whichever token stands behind
    ///      it. ONE writer for the struct, two callers (plain and Gold), so the
    ///      curve shape, the open time and the stall clock cannot drift between
    ///      the two kinds of launch — the same reason `_buy` is one body with
    ///      two entry points.
    function _openMarket(address token, uint32 delaySeconds) private returns (Market storage m) {
        if (markets[token].token != address(0)) revert AlreadyExists();

        m = markets[token];
        m.token = token;
        m.creator = msg.sender;
        m.virtualQuote = initVirtualQuote;
        m.virtualToken = INIT_VIRTUAL_TOKEN;
        m.realQuoteReserves = 0;
        m.realTokenReserves = CURVE_TOKENS;
        m.lpReservedTokens = LP_RESERVED_TOKENS;
        m.createdAt = uint64(block.timestamp);
        // The open, and the snipe-tax epoch with it. Equal to createdAt when the
        // creator asks for no delay, so a zero-delay launch behaves exactly as it
        // did before this field existed.
        m.tradingStartsAt = uint64(block.timestamp) + delaySeconds;
        // The stall clock starts here and is reset by every trade below.
        m.lastActivityAt = uint64(block.timestamp);
    }

    /// @notice Create a GOLD market: the creator leg reflects to the token's
    ///         holders instead of to the creator, and is not charged at all
    ///         during the creator's chosen UTC hour. Same curve, same fee
    ///         total, same open-time rule as createLaunch — only the token
    ///         behind the market and the leg's destination differ.
    ///
    /// NO Big Red parameters, by construction. The creator leg has exactly one
    /// destination per launch (spec D1) and this entry point IS the Gold
    /// choice, so there is no argument through which a vault could be asked
    /// for as well. A later "Gold with Big Red" would be a new function, not a
    /// flag here.
    ///
    /// @param hourUtc The UTC hour (0–23) in which the creator leg is waived.
    ///        Changeable afterwards by the creator on the token (setGoldHour).
    function createGoldLaunch(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc
    ) external nonReentrant returns (address token) {
        return _createGoldLaunch(name_, symbol_, delaySeconds, hourUtc);
    }

    /// @notice Create a Gold market AND take the creator's first position in one
    ///         call. The twin of launchAndBuy, for the same reason it exists:
    ///         the snipe tax decays in three seconds and there is no multicall
    ///         in this tree. The creator's buy is exempt from the TAX and bound
    ///         by the OPEN, exactly as there.
    function launchAndBuyGold(
        string calldata name_,
        string calldata symbol_,
        uint256 minTokensOut,
        uint32 delaySeconds,
        uint8 hourUtc
    ) external payable nonReentrant returns (address token) {
        token = _createGoldLaunch(name_, symbol_, delaySeconds, hourUtc);
        // No partner can exist yet — setLaunchReferral is a later transaction —
        // so this buy's creator leg is whole, or waived if the hour is open.
        _buy(token, msg.value, minTokensOut, false);
    }

    function _createGoldLaunch(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc
    ) internal returns (address token) {
        if (paused) revert Paused();
        if (delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();
        if (hourUtc > 23) revert BadHour();
        // Refuse rather than create a plain market the creator did not ask for
        // — they would have no way to tell until the first trade paid them.
        if (goldFactory == address(0)) revert ZeroAddress();

        token = ISigmaGoldFactory(goldFactory).create(name_, symbol_, TOTAL_SUPPLY, msg.sender, hourUtc);
        // The factory is a CONFIGURED address where SigmaLaunchToken is embedded
        // bytecode, so the one assumption the curve makes about a fresh token —
        // that the whole supply now sits here — is checked rather than trusted.
        // One balance read; a misconfigured factory fails the launch, not the
        // first buyer.
        if (IERC20(token).balanceOf(address(this)) != TOTAL_SUPPLY) revert TransferFailed();

        Market storage m = _openMarket(token, delaySeconds);
        isGold[token] = true;

        allMarkets.push(token);
        unchecked {
            launchCount += 1;
        }
        // bigRed is address(0) here and always will be: D1 makes the two
        // exclusive, and there is no path that attaches a vault afterwards.
        emit MarketCreated(token, msg.sender, m.virtualQuote, m.virtualToken, address(0));
        emit GoldLaunched(token, msg.sender, hourUtc);
    }

    /// @notice Create a CASHBACK market: a plain token on the same curve, where
    ///         the creator's fee leg is redirected to the trader who paid it
    ///         instead of to the creator — a binary fork, locked for the life of
    ///         the token. The 1.3% total, Sigma's 40 and the LP's 20 are exactly
    ///         a plain market's; only the creator leg's destination moves. No
    ///         Big Red (the parameter does not exist on this path, so
    ///         `Market.bigRed` is address(0) for life) and no Gold.
    function createCashbackLaunch(string calldata name_, string calldata symbol_, uint32 delaySeconds)
        external
        nonReentrant
        returns (address token)
    {
        token = _createCashbackLaunch(name_, symbol_, delaySeconds);
    }

    /// @notice Create a Cashback market and make the first buy. The creator's
    ///         own first buy earns the creator the leg as the TRADER — there is
    ///         no path on a Cashback market that pays the creator a fee as
    ///         creator.
    function launchAndBuyCashback(
        string calldata name_,
        string calldata symbol_,
        uint256 minTokensOut,
        uint32 delaySeconds
    ) external payable nonReentrant returns (address token) {
        token = _createCashbackLaunch(name_, symbol_, delaySeconds);
        _buy(token, msg.value, minTokensOut, false);
    }

    function _createCashbackLaunch(string calldata name_, string calldata symbol_, uint32 delaySeconds)
        internal
        returns (address token)
    {
        if (paused) revert Paused();
        if (delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();
        // A plain token, exactly as `_createLaunch` mints one — never the Gold
        // factory, never the Big Red branch.
        SigmaLaunchToken t = new SigmaLaunchToken(name_, symbol_, TOTAL_SUPPLY, msg.sender);
        token = address(t);
        if (IERC20(token).balanceOf(address(this)) != TOTAL_SUPPLY) revert TransferFailed();
        Market storage m = _openMarket(token, delaySeconds);
        isCashback[token] = true;
        allMarkets.push(token);
        unchecked {
            launchCount += 1;
        }
        // bigRed is address(0) here and always will be: Cashback takes no Big
        // Red arguments and no path attaches a vault afterwards.
        emit MarketCreated(token, msg.sender, m.virtualQuote, m.virtualToken, address(0));
        emit CashbackLaunched(token, msg.sender);
    }

    /// @notice Create a BAGWORK market: the same curve, the same open-time rule
    ///         and the same fee model, with a token whose own transfer path
    ///         carries the Bagwork rules (BAGWORK_CONTRACT_SPEC.md). `taxBps`
    ///         is the creator's one choice, 0-300, immutable from here on; the
    ///         throttle is not a choice and is on at every rate, zero included.
    ///
    /// The venue's introductions (A9) happen here and in `_migrateInto`: the
    /// token learns the curve at construction (the curve is the factory's
    /// caller and receives the supply), the Big Red vault just below, and the
    /// pool at graduation. Nothing else about the launch differs, and
    /// `createLaunch` stays exactly as it was for plain tokens.
    ///
    /// ⚠️ `delaySeconds` IS NOT ON THE SOURCE BRANCH'S VERSION OF THIS
    /// FUNCTION, AND IS NOT OPTIONAL HERE. `_openMarket` sets
    /// `Market.tradingStartsAt` from it and both `buy` and `sell` gate on that
    /// field; a Bagwork launch that passed a hard-coded 0 would be the one
    /// launch kind whose creator cannot close the pre-open window, which is a
    /// snipe surface the other three do not have. Same position and same bound
    /// as on `createGoldLaunch`.
    ///
    /// ⚠️ THE FEE LEGS ARE THE PLAIN ONES. A Bagwork token's `taxBps` is the
    /// TOKEN's own tax on movement, paid in the token to its own holders; it is
    /// not a fifth leg of TRADE_FEE_BPS and it does not touch the 60/10/20/40
    /// above. The trader still pays 1.30% in the quote asset, Sigma still takes
    /// 40 bps of it, and a Bagwork market with a launch referral partner splits
    /// the creator's 70 exactly as a plain one does.
    function createBagworkLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds
    ) external nonReentrant returns (address token) {
        if (paused) revert Paused();
        if (delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();
        // No factory, no bytecode to deploy. Nothing else is required to value
        // a bag: the floor is a constant compiled into the token
        // (SigmaBagworkToken.FLOOR_ETH) and the price comes from the launch's
        // OWN pool, so there is no venue-level figure that could be unset here.
        // This gate used to also require a `quoteUsdPool` — see the
        // `bagworkFactory` docblock for what that pool was and why it is gone.
        if (bagworkFactory == address(0)) revert ZeroAddress();

        token = ISigmaBagworkFactory(bagworkFactory).create(name_, symbol_, TOTAL_SUPPLY, msg.sender, taxBps);
        // The factory mints the supply to its caller, so this contract is the
        // curve's reserve exactly as for a plain token — verified, not assumed,
        // for the same reason _createGoldLaunch verifies it.
        //
        // `<` rather than `!=`, unlike Gold: this contract is counterparty #1
        // on a Bagwork token and the mint to it is untaxed, so the balance is
        // TOTAL_SUPPLY here — but it is the accumulator's destination too, and
        // an equality check would make this launch the one place a future
        // credit to the venue turns a correct mint into a revert.
        if (IERC20(token).balanceOf(address(this)) < TOTAL_SUPPLY) revert TransferFailed();

        Market storage m = _openMarket(token, delaySeconds);
        isBagwork[token] = true;

        // A vault is attached only when the creator actually asked for one —
        // the same request shape and the same refusals as `_createLaunch`.
        if (bigRedBuybackBps > 0) {
            if (bigRedBuybackBps > BPS_DENOMINATOR) revert FeeTooHigh();
            if (bigRedFactory == address(0)) revert ZeroAddress();
            m.bigRed = ISigmaBigRedFactory(bigRedFactory).create(
                msg.sender, token, address(this), bigRedBuybackBps, bigRedAutoTriggerMcap
            );
            // A9, introduction #2: the vault is a counterparty, not a holder.
            // Told now, before any trade can move tokens through it, so its
            // buybacks are never taxed and it never accrues reflections it
            // cannot claim.
            ISigmaBagworkToken(token).setBigRed(m.bigRed);
        }

        allMarkets.push(token);
        unchecked {
            launchCount += 1;
        }
        emit MarketCreated(token, msg.sender, m.virtualQuote, m.virtualToken, m.bigRed);
        emit BagworkLaunch(token, taxBps);
    }

    /// @notice Name the ONE launch referral partner for this market. Creator
    ///         only, once, and it delegates 10 bps of every curve trade — a
    ///         slice of the creator's own 70, not an extra charge on anyone.
    ///         Leaving it unset keeps the whole 70. Mirrors the Solana
    ///         `set_launch_referral(wallet)` instruction, spec §1.6.
    ///
    /// ⚠️ A SEPARATE CALL, NOT A createLaunch ARGUMENT. The constructor's and
    /// createLaunch's parameter lists are encoded POSITIONALLY by both
    /// ethereumjs harnesses, by every suite under test/evm, by
    /// deploy-launchpad.ts and by the hand-written ABI literal in
    /// src/lib/evm/useEvmLaunch.ts — the last of which has already shipped one
    /// silent break when `delaySeconds` was appended to createLaunch and the
    /// literal did not follow (verify-curve-parity §7 exists because of it).
    /// A new entry point breaks nothing and is one transaction either way:
    /// Solana sends `set_launch_referral` right after the launch confirms, and
    /// the EVM client does the same.
    ///
    /// ── WHY ONE-SHOT ──
    /// Buyers can read the partner before they trade, and a creator who could
    /// re-point it could sell "I will route my referral to you" twice, or move
    /// it after a partner had promoted the launch. Same reasoning as
    /// `Market.bigRed` being set once at creation and `setGoldFactory`
    /// refusing a second write; `AlreadySet` is the shared refusal.
    ///
    /// ── WHY NO LIFECYCLE GATE ──
    /// Deliberately callable on a graduated or finalized market, matching the
    /// Solana instruction. The post-launch transaction can fail on its own
    /// (a dropped tx, a rejected signature) and a creator must be able to
    /// retry it; a gate on `graduated` would turn a transient failure into a
    /// permanent loss of the delegation. It cannot route money on a market
    /// that no longer trades here — `_routeFee` is only reached from buy and
    /// sell, both of which revert with NotActive after graduation.
    ///
    /// @param wallet The partner. Must not be the creator (`SelfReferral`) and
    ///        must not be zero — `address(0)` IS the unset state, so accepting
    ///        it would burn the one-shot while changing nothing, and a client
    ///        with an empty field would do exactly that. It may be a contract:
    ///        payouts are pull, so a partner that cannot receive ETH strands
    ///        only its own claim.
    function setLaunchReferral(address token, address wallet) external {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (msg.sender != m.creator) revert NotCreator();
        if (wallet == address(0)) revert ZeroAddress();
        if (wallet == m.creator) revert SelfReferral();
        if (referralWallet[token] != address(0)) revert AlreadySet();
        referralWallet[token] = wallet;
        emit LaunchReferralSet(token, m.creator, wallet);
    }

    /// @notice Buy on the curve. Mirrors `buy` (lib.rs:202-367) including the
    ///         clamped-fill re-pricing at lib.rs:294-300.
    /// @param minTokensOut Slippage floor, checked against the CLAMPED fill.
    ///
    /// ⚠️ THE THIRD ARGUMENT IS RETIRED AND IGNORED. It used to name a
    /// per-trade referrer who took 10 bps. §1.6 moved that slice to the LAUNCH
    /// referral — one partner, named once by the creator through
    /// `setLaunchReferral` — because on a bonding curve the introduction being
    /// paid for is the launch, not the swap, and a per-trade field let any
    /// trader redirect the creator's money to a wallet the creator never
    /// chose. Whatever is passed here now changes nothing: the slice goes to
    /// `referralWallet[token]` if the creator named one and stays with the
    /// creator if they did not.
    ///
    /// KEPT IN THE SIGNATURE RATHER THAN REMOVED. Dropping it changes the
    /// selector, and `buy(address,uint256,address)` is encoded by both
    /// ethereumjs harnesses, the client ABI literals and anything already
    /// pointed at a deployed instance; a short call hits the fallback and
    /// reverts with NO DATA, which surfaces as a bare failure with nothing to
    /// read (verify-curve-parity §7's own account of the delaySeconds break).
    /// The name is commented out because solc is right that it is unused —
    /// that unusedness is the point, and the ABI keeps the type and position.
    /// SigmaPool's per-trade referrer is NOT retired: on an AMM the swap IS
    /// the thing being introduced.
    function buy(address token, uint256 minTokensOut, address /* referrer */ )
        external
        payable
        nonReentrant
    {
        _buy(token, msg.value, minTokensOut, true);
    }

    /// The body of `buy`, parameterised on the amount and on whether the opening
    /// snipe tax applies.
    ///
    /// ── WHY IT IS EXTRACTED AND NOT DUPLICATED ──
    /// `launchAndBuy` needs this exact arithmetic — the clamped-fill re-pricing, the
    /// tax-follows-the-charge correction, the conservation identity. A second copy is
    /// how those three diverge, and the middle one is a defect this file already had
    /// to fix once (see the comment inside the clamp). One body, two entry points.
    ///
    /// @param applySnipeTax False ONLY for the creator's buy inside `launchAndBuy`.
    ///        `m.createdAt` is deliberately left at the creation timestamp, so every
    ///        other buyer in that same block still faces snipeTaxBps(0). Backdating
    ///        createdAt instead would have exempted the snipers too, which is the
    ///        anti-snipe deleted rather than bypassed for one party.
    function _buy(address token, uint256 quoteIn, uint256 minTokensOut, bool applySnipeTax)
        internal
    {
        if (paused) revert Paused();
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated || m.finalized) revert NotActive();
        // ⚠️ THE CLOCK GATE, AND IT BINDS launchAndBuy TOO. E1 exempts the creator
        // from the snipe TAX, never from the open — a creator buying in the creation
        // block of a delayed launch is buying into a closed market, and the delay
        // would be advisory for exactly the party who set it. One gate, no special
        // case: test_LaunchAndBuyRespectsTheGate asserts the whole call reverts, which
        // atomically undoes the launch as well.
        if (block.timestamp < m.tradingStartsAt) revert TradingNotOpen();
        if (quoteIn < minBuyQuote) revert TradeTooSmall();

        // Snipe tax first, off the gross. It is a tax on entering early, so it
        // must not be discounted by the trade fee that follows it.
        // Anchored to the OPEN, not to creation. See Market.tradingStartsAt: with the
        // old createdAt anchor, any delay >= SNIPE_TAX_WINDOW meant trading opened
        // after the tax had already decayed to zero. The gate above guarantees
        // block.timestamp >= tradingStartsAt here, so this cannot underflow.
        uint16 taxBps =
            applySnipeTax ? snipeTaxBps(uint64(block.timestamp) - m.tradingStartsAt) : 0;
        uint256 snipeTax = taxBps == 0 ? 0 : feeCut(quoteIn, taxBps);
        uint256 afterTax = quoteIn - snipeTax;

        uint256 fee = feeCut(afterTax, TRADE_FEE_BPS);
        uint256 quoteForCurve = afterTax - fee;
        uint256 tokensOut = buyTokensOut(m.virtualQuote, m.virtualToken, quoteForCurve);

        // A CLAMPED FILL MUST COST A CLAMPED PRICE. Without this, the buy that
        // exhausts the curve is charged in full for a partial fill and the
        // excess is swept into the LP the buyer owns no share of — deterministic
        // on the graduating buy of every launch. Invert the curve for the
        // clamped amount and charge only that; refund the rest.
        uint256 refund = 0;
        if (tokensOut > m.realTokenReserves) {
            tokensOut = m.realTokenReserves;
            uint256 needed = quoteInForTokens(m.virtualQuote, m.virtualToken, tokensOut);
            uint256 charged = grossUp(needed, TRADE_FEE_BPS);
            if (charged > afterTax) charged = afterTax;
            fee = feeCut(charged, TRADE_FEE_BPS);
            quoteForCurve = charged - fee;
            // ⚠️ THE SNIPE TAX MUST FOLLOW THE CHARGE, NOT THE SEND.
            // `fee` is re-cut from `charged` two lines up; `snipeTax` was left
            // on the FULL amount in, and the refund only returned the after-tax
            // remainder — so the tax on the refunded wei was kept. The buyer was
            // taxed on money the contract handed straight back, and with the
            // deploy default (snipeTaxToLp = true) it went to m.lpFeeReserve:
            // the same "LP the buyer owns no share of" the comment above says
            // this refund exists to prevent.
            //
            // It is unbounded in the buyer's own amount in and deterministic on
            // the graduating buy, the largest of every launch. At the 4.2 ETH
            // Robinhood scale, 2s after creation (2475 bps): a 50 ETH send that
            // fills exactly as a 5.66 ETH send does cost 16.63 ETH instead of
            // 5.66 — 10.97 ETH of tax on refunded money.
            //
            // Re-derive the gross that corresponds to what was actually spent.
            // grossUp is the exact ceiling inverse of feeCut, so
            // executedGross - charged is the tax on the executed amount alone.
            uint256 executedGross = taxBps == 0 ? charged : grossUp(charged, taxBps);
            if (executedGross > quoteIn) executedGross = quoteIn;
            snipeTax = executedGross - charged;
            // Conservation, and it is worth stating because the four terms must
            // still sum to what the buyer sent:
            //   quoteForCurve + fee + snipeTax + refund == quoteIn
            refund = quoteIn - executedGross;
        }
        if (tokensOut == 0) revert InsufficientCurveTokens();
        if (tokensOut < minTokensOut) revert SlippageExceeded();

        // Gold, inside the hour: the creator leg comes back to the buyer with
        // the clamp refund. The curve still received `quoteForCurve` computed
        // from the FULL fee, so the fill is identical to any other buy; only
        // what the buyer keeps changes. Zero for every other market.
        uint256 goldRefund = _routeFee(m, fee, snipeTax);

        m.virtualQuote += quoteForCurve;
        m.virtualToken -= tokensOut;
        m.realQuoteReserves += quoteForCurve;
        m.realTokenReserves -= tokensOut;
        // Reset the stall clock. sweepStalledReserve measures staleness, not
        // age, so every trade has to push it forward or a live market
        // eventually looks abandoned.
        m.lastActivityAt = uint64(block.timestamp);

        if (!IERC20(token).transfer(msg.sender, tokensOut)) revert TransferFailed();
        if (refund + goldRefund > 0) _send(msg.sender, refund + goldRefund);

        // quoteAmount and feePaid are what the buyer was CHARGED, net of a
        // waived Gold leg, so quoteAmount − feePaid is still exactly what
        // reached the curve. An indexer summing volume from this event must not
        // count money the buyer got back.
        emit Trade(
            token,
            msg.sender,
            true,
            quoteForCurve + fee - goldRefund,
            tokensOut,
            fee - goldRefund,
            snipeTax,
            m.virtualQuote,
            m.virtualToken,
            m.realQuoteReserves
        );
    }

    /// @notice Sell back to the curve. Mirrors `sell` (lib.rs:369-430): the fee
    ///         is taken on the gross quote OUT, i.e. still the quote leg, never
    ///         the token leg.
    ///
    /// ⚠️ THE FOURTH ARGUMENT IS RETIRED AND IGNORED, exactly as on `buy` —
    /// see there for why the slice moved to the launch referral and why the
    /// selector is kept. Retiring it on `buy` alone would have been worse than
    /// retiring it nowhere: the two paths share `_routeFee`, and one of them
    /// still claiming to honour a per-trade referrer is how a caller learns
    /// the wrong rule from the ABI.
    function sell(address token, uint256 tokensIn, uint256 minQuoteOut, address /* referrer */ )
        external
        nonReentrant
    {
        if (paused) revert Paused();
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated || m.finalized) revert NotActive();
        // Both directions. A gate on buy alone leaves the pre-open window
        // one-directional, which is not a closed market.
        if (block.timestamp < m.tradingStartsAt) revert TradingNotOpen();
        if (tokensIn == 0) revert TradeTooSmall();

        // ── MEASURE WHAT ARRIVES, THEN PRICE IT ──
        // A Bagwork token carves its tax from the amount moved (spec §2), so
        // the curve receives the NET of `tokensIn`. The transfer therefore
        // comes FIRST and the quote is computed on what actually landed —
        // otherwise the reserve is credited with tokens that went to the
        // accumulator and every later trade is priced against tokens the curve
        // does not hold, which is the drain SigmaPool.swapTokenForQuote and
        // programs/sigma-dex's mint-extension guard name in the same words.
        //
        // For a plain SigmaLaunchToken or a Gold token `received == tokensIn`
        // and the arithmetic below is byte-for-byte what it was. This is not
        // Bagwork code and it exempts nothing: it is the curve declining to
        // believe a number it did not measure.
        //
        // It is also where a Bagwork token's 20% wall reverts a sale: inside
        // this transferFrom, before anything here has moved.
        //
        // ⚠️ THE SLIPPAGE CHECK NOW SITS AFTER THE TRANSFER, where it used to
        // sit before it. Harmless and unavoidable: the floor cannot be checked
        // against a figure that is not known until the tokens land, and a
        // revert below unwinds the transfer with it.
        uint256 held = IERC20(token).balanceOf(address(this));
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensIn)) revert TransferFailed();
        uint256 received = IERC20(token).balanceOf(address(this)) - held;
        if (received == 0) revert TradeTooSmall();

        uint256 quoteOutGross = sellQuoteOut(m.virtualQuote, m.virtualToken, received);
        // CLAMP, do not revert. buyTokensOut floors in the buyer's favour, so k
        // shrinks a little on every buy and the curve can owe the last holder
        // one wei more than was ever paid in. Reverting on that made "sell
        // 100%" — the most common sell there is — impossible for the sole or
        // final holder, permanently, with a MathError that named nothing.
        // Clamping pays out everything the curve actually holds.
        if (quoteOutGross > m.realQuoteReserves) quoteOutGross = m.realQuoteReserves;
        uint256 fee = feeCut(quoteOutGross, TRADE_FEE_BPS);
        uint256 quoteOut = quoteOutGross - fee;
        if (quoteOut < minQuoteOut) revert SlippageExceeded();

        // Gold, inside the hour: the seller is paid the creator leg together with
        // the net quote — the leg was taken out of THEIR gross, and in the hour
        // nobody keeps it. The slippage floor above was checked on the net
        // figure, so the waiver can only ever pay more than was promised.
        uint256 goldRefund = _routeFee(m, fee, 0);

        m.virtualToken += received;
        m.virtualQuote -= quoteOutGross;
        m.realQuoteReserves -= quoteOutGross;
        m.realTokenReserves += received;
        // Reset the stall clock. sweepStalledReserve measures staleness, not
        // age, so every trade has to push it forward or a live market
        // eventually looks abandoned.
        m.lastActivityAt = uint64(block.timestamp);

        _send(msg.sender, quoteOut + goldRefund);

        emit Trade(
            token,
            msg.sender,
            false,
            quoteOut + goldRefund,
            // What the curve absorbed. Equal to tokensIn for a plain or Gold
            // token; net of the Bagwork tax for a Bagwork one, so quote/token
            // from this event is the price the curve actually traded at.
            received,
            fee - goldRefund,
            0,
            m.virtualQuote,
            m.virtualToken,
            m.realQuoteReserves
        );
    }

    /// @notice Permissionless once the curve reserve reaches the threshold.
    ///         Mirrors `graduate` (lib.rs:432-469).
    function graduate(address token) external nonReentrant {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated) revert AlreadyGraduated();
        if (m.realQuoteReserves < graduationQuote) revert NotGraduatable();

        uint256 raised = m.realQuoteReserves;
        uint256 gradFee = feeCut(raised, graduationFeeBps);
        // Graduation is where the held legs stop being held: the protocol leg
        // becomes revenue, the LP leg becomes liquidity.
        uint256 heldProtocol = m.protocolFeeReserve;
        m.protocolFeeReserve = 0;
        if (gradFee + heldProtocol > 0) {
            claimable[treasury] += gradFee + heldProtocol;
        }
        // The LP leg accrued through bonding is added to the pool seed here.
        uint256 lpQuote = raised - gradFee + m.lpFeeReserve;
        m.lpFeeReserve = 0;
        m.lpReservedQuote = lpQuote;
        m.realQuoteReserves = 0;
        m.graduated = true;
        m.finalized = true;

        emit Graduated(token, raised, lpQuote, m.lpReservedTokens);
    }

    /// @notice Seed the locked pool. Mirrors `migrate` (lib.rs:515-575): move
    ///         the LP tokens and the LP quote to the pool, one-shot.
    /// @dev    `pool` is the AMM pool contract for this token. The pool's own
    ///         `seed` entrypoint is what locks the liquidity; this contract
    ///         only hands over the assets and marks the market migrated.
    function migrate(address token, address pool) external nonReentrant onlyAuthority {
        _migrateInto(token, pool);
    }

    /// @notice PERMISSIONLESS FALLBACK. Migrate a market that graduated long ago
    ///         and was never migrated, into a pool this contract deploys itself.
    ///
    /// ⚠️ THIS IS THE EXIT lpReservedQuote DID NOT HAVE.
    /// `migrate` is authority-only on purpose — an automatic migrate means a hot
    /// key with standing authority over every market, and that trade-off is the
    /// founder's. But it was the ONLY exit. If that key is lost, rotated to a
    /// wrong address, or simply stops being operated, the entire raise plus the
    /// accrued LP leg is unreachable by every function here:
    /// `sweepStalledReserve` refuses graduated markets, buy/sell revert
    /// NotActive, nothing is credited to `claimable`, and there is no proxy to
    /// add a rescue to later. An asset whose only exit depends on one key being
    /// alive is exactly the shape the standing rule forbids.
    ///
    /// IT TAKES NO POOL ADDRESS, and that is the point. A permissionless
    /// migrate that accepted one would be strictly worse than no fallback:
    /// anyone could pass a pool of their own — or a contract that merely answers
    /// token(), launchpad(), creator() and treasury() correctly — and the whole
    /// raise would move there. A fake can answer any getter, so no amount of
    /// getter-checking closes it. Deploying the pool is the EVM equivalent of
    /// Anchor deriving it as a PDA from the mint: a wrong destination is not
    /// expressible.
    ///
    /// The window reuses STALL_PERIOD and `lastActivityAt`, which after
    /// graduation is frozen at the graduating trade — so this cannot race a
    /// market the operator is about to migrate normally.
    function migrateStalled(address token) external nonReentrant {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (!m.graduated) revert NotGraduatable();
        if (m.migrated) revert AlreadyGraduated();
        if (m.lastActivityAt == 0) revert NotStalled();
        if (block.timestamp < uint256(m.lastActivityAt) + STALL_PERIOD) revert NotStalled();
        if (poolFactory == address(0)) revert ZeroAddress();

        address pool = ISigmaPoolFactory(poolFactory).create(
            address(this),
            token,
            m.creator,
            treasury
        );
        _migrateInto(token, pool);
    }

    function _migrateInto(address token, address pool) private {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (!m.graduated) revert NotGraduatable();
        if (m.migrated) revert AlreadyGraduated();
        if (pool == address(0)) revert ZeroAddress();
        // The pool must be a CONTRACT. This is the whole raise plus the LP token
        // allocation moving in one irreversible, one-shot call, and the
        // difference between the right pool and a mistyped-but-valid address is
        // invisible to a plain non-zero check — an EOA typo would accept both
        // transfers and succeed. A codesize check cannot prove it is the RIGHT
        // pool, but it eliminates the entire class of address typos, which is
        // what actually goes wrong here.
        if (pool.code.length == 0) revert ZeroAddress();
        if (m.lpReservedQuote == 0) revert NothingToClaim();

        uint256 lpQuote = m.lpReservedQuote;
        uint256 lpTokens = m.lpReservedTokens;
        m.lpReservedQuote = 0;
        m.migrated = true;
        // Written for BOTH paths — the authority migrate() and the
        // permissionless migrateStalled() — so the record does not depend on
        // which one ran.
        m.pool = pool;

        // GOLD: two introductions, BEFORE anything moves. The token must know
        // the pool is a venue before the LP allocation lands there, or that
        // allocation would enter eligibility and the pool would be owed
        // reflections it can never claim. And the pool must know it is a Gold
        // pool before seed() fixes the creator-leg recipient, because seed()
        // reads it to override the recipient with the token — see the note in
        // SigmaPool.seed on why the override lives there and not in this call.
        // Both are launchpad-only and one-shot, so a pool handed in by the
        // authority that is not a SigmaPool fails here, atomically, with the
        // raise still on the curve.
        if (isGold[token]) {
            ISigmaGoldLaunch(token).setPool(pool);
            ISigmaPool(pool).setGoldToken(token);
        }
        // Before seed(), the `setGoldToken` precedent: seed() installs the
        // staging recipient only once the pool knows its kind. The pinned
        // seed() expression below is untouched.
        if (isCashback[token]) ISigmaPool(pool).setCashback();

        // BAGWORK, A9: the token is told its pool BEFORE the seed moves, so the
        // move is the venue's own tokens between the venue's own accounts —
        // untaxed, unmeasured, outside the throttle — and not a sale by the
        // curve to a stranger. Introduction #3 and the last one; the curve and
        // the vault were named at creation.
        //
        // No pool-side counterpart, unlike Gold: the pool needs to know a Gold
        // token is reflecting so seed() can override the creator-leg recipient,
        // and a Bagwork token changes nothing about where the creator leg goes.
        // The pool's own protection against the tax is `received`, which it
        // measures for every token without being told which kind it holds.
        if (isBagwork[token]) ISigmaBagworkToken(token).setPool(pool);

        if (!IERC20(token).transfer(pool, lpTokens)) revert TransferFailed();
        _send(pool, lpQuote);
        // CALL the pool, do not merely fund it. Assets sitting in a pool that
        // never recorded them are invisible to its reserves and to every LP,
        // and `seed()` reads balances rather than arguments precisely so this
        // ordering is the only correct one. A pool that cannot be seeded — an
        // EOA, or the wrong contract — reverts the whole migration here rather
        // than stranding the entire raise, which the codesize check above
        // cannot catch on its own.
        // Hand over the creator-leg recipient with the assets. If the market
        // has a Big Red vault, the redirect must survive graduation — the pool
        // has no other way to learn it, and an operator flag was defeating an
        // on-chain immutable with a CLI typo.
        // Pass the EXACT amounts just transferred. The pool sets its reserves
        // from these rather than from its balance, so a pre-seed donation
        // cannot set the opening price.
        ISigmaPool(pool).seed(lpQuote, lpTokens, m.bigRed == address(0) ? m.creator : m.bigRed);
        // VERIFY, do not assume. A call to a contract with a payable fallback
        // and no matching selector SUCCEEDS and returns nothing — so the seed()
        // above is a silent no-op against a proxy, a Safe, or any address that
        // merely has code. The codesize check cannot tell those apart from a
        // real pool, and this is the entire raise plus the LP allocation moving
        // one-shot: `migrated` is already true, so there is no second attempt.
        //
        // Reading `seeded()` back closes it. A fallback returns EMPTY
        // returndata, which the ABI decoder rejects for a bool, so the call
        // reverts rather than returning false — either way the migration
        // reverts and nothing moves.
        if (!ISigmaPool(pool).seeded()) revert TransferFailed();

        emit Migrated(token, pool, lpQuote, lpTokens);
    }

    /// @notice Sweep a stalled market's LP reserve to the treasury.
    ///
    /// Callable by ANYONE, and only once the market is both un-graduated and
    /// older than STALL_PERIOD. See the constant for why this exists at all —
    /// without it the reserve, including any snipe tax, is unrecoverable for
    /// every launch that never graduates, which is most of them.
    ///
    /// It cannot touch a graduated market (that ETH is already committed to
    /// lpReservedQuote and belongs to the pool), and it cannot touch
    /// realQuoteReserves, so holders' ability to sell back to the curve is
    /// unaffected at every point.
    function sweepStalledReserve(address token) external nonReentrant {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated) revert AlreadyGraduated();
        // A market with no activity stamp is not provably stalled. Without
        // this, an unstamped (zero) clock reads as "last traded at the epoch"
        // and the sweep would be open immediately — a guard that fails OPEN is
        // worse than none.
        if (m.lastActivityAt == 0) revert NotStalled();
        if (block.timestamp < uint256(m.lastActivityAt) + STALL_PERIOD) revert NotStalled();
        // BOTH held reserves. Sweeping only the LP leg would leave
        // protocolFeeReserve as a second bucket whose only exit is a
        // graduation that never comes.
        uint256 amount = m.lpFeeReserve + m.protocolFeeReserve;
        if (amount == 0) revert NothingToClaim();
        m.lpFeeReserve = 0;
        m.protocolFeeReserve = 0;
        claimable[treasury] += amount;
        emit StalledReserveSwept(token, amount);
    }

    /// @notice Withdraw accrued fees. Pull, not push — see the header note.
    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        _send(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    // ── Authority ───────────────────────────────────────────────────────────

    function setConfig(address treasury_, uint16 graduationFeeBps_, bool paused_) external onlyAuthority {
        if (treasury_ == address(0)) revert ZeroAddress();
        if (graduationFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        treasury = treasury_;
        graduationFeeBps = graduationFeeBps_;
        paused = paused_;
        emit ConfigUpdated(treasury_, graduationFeeBps_, paused_);
    }

    /// @notice Push this contract's current treasury to a pool it seeded.
    ///
    /// Pools are per-token and this contract does not index them, so rotation
    /// is applied pool by pool rather than in a loop that could run out of gas
    /// halfway and leave the set half-rotated. Without it, `setConfig` moving
    /// the treasury would strand every future house fee in every already-
    /// deployed pool at the old address, permanently.
    function syncPoolTreasury(address pool) external onlyAuthority {
        if (pool == address(0)) revert ZeroAddress();
        ISigmaPool(pool).setTreasury(treasury);
    }

    function transferAuthority(address next) external onlyAuthority {
        if (next == address(0)) revert ZeroAddress();
        authority = next;
    }

    /// @notice Name the Gold factory. Once. See the field for why this is a
    ///         setter and not a constructor argument, and why it refuses a
    ///         second write.
    /// @dev    Requires CODE at the address, as deploy-launchpad.ts does for
    ///         the two immutable factories: an EOA or a wrong-chain address
    ///         passes every shape check and makes every Gold launch revert —
    ///         and with one write allowed, this is the only moment the mistake
    ///         is fixable.
    function setGoldFactory(address factory) external onlyAuthority {
        if (factory == address(0)) revert ZeroAddress();
        if (factory.code.length == 0) revert ZeroAddress();
        if (goldFactory != address(0)) revert AlreadySet();
        goldFactory = factory;
        emit GoldFactorySet(factory);
    }

    /// @notice Name the venue's Bagwork factory. Venue plumbing for FUTURE
    ///         Bagwork launches, not a Bagwork rule: no tax, wall, line or
    ///         floor moves, and NO TOKEN ALREADY CREATED CHANGES IN ANY WAY.
    ///         That last clause is unqualified now — it used to carry an
    ///         exception for the dollar-stable pool this call also wrote. See
    ///         `bagworkFactory`'s docblock for that history, and for why this
    ///         is not one-shot the way `setGoldFactory` is.
    function setBagworkConfig(address bagworkFactory_) external onlyAuthority {
        if (bagworkFactory_ == address(0)) revert ZeroAddress();
        // Must be a CONTRACT, the same check setGoldFactory makes and for the
        // same reason: an EOA typo passes a non-zero check, and the failure
        // surfaces as every Bagwork launch reverting rather than at this call.
        if (bagworkFactory_.code.length == 0) revert ZeroAddress();
        bagworkFactory = bagworkFactory_;
        emit BagworkConfigUpdated(bagworkFactory_);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function marketCount() external view returns (uint256) {
        return allMarkets.length;
    }

    /// @notice The curve's virtual reserves: a Bagwork token's spot price
    ///         before graduation (spec §4.6, "the token's price from its
    ///         pool" — the curve IS the pool until the AMM exists). Read by
    ///         SigmaBagworkToken._spot through IBagworkVenue.
    function curveSpot(address token) external view returns (uint256 virtualQuote, uint256 virtualToken) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        return (m.virtualQuote, m.virtualToken);
    }

    /// @notice Quote a buy without sending value. The UI prices from this so the
    ///         displayed total and the on-chain charge come from one source.
    function quoteBuy(address token, uint256 quoteIn)
        external
        view
        returns (uint256 tokensOut, uint256 fee, uint256 snipeTax, uint256 refund)
    {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated || m.finalized) revert NotActive();
        // ⚠️ GUARDED, BECAUSE THIS VIEW HAS NO CLOCK GATE. Before the open,
        // block.timestamp < tradingStartsAt and the unsigned subtraction would
        // revert — turning a price preview into an error for every pre-open market,
        // which is precisely when a UI most wants to show one. Quoting elapsed 0
        // returns the opening rate, which is what a buyer would actually pay at the
        // open, so the preview stays honest rather than optimistic.
        uint64 sinceOpen = uint64(block.timestamp) < m.tradingStartsAt
            ? 0
            : uint64(block.timestamp) - m.tradingStartsAt;
        uint16 taxBps = snipeTaxBps(sinceOpen);
        snipeTax = taxBps == 0 ? 0 : feeCut(quoteIn, taxBps);
        uint256 afterTax = quoteIn - snipeTax;
        fee = feeCut(afterTax, TRADE_FEE_BPS);
        tokensOut = buyTokensOut(m.virtualQuote, m.virtualToken, afterTax - fee);
        // Mirror buy()'s clamped re-pricing, or the quoted fee is wrong by an
        // order of magnitude on precisely the fill that gets clamped — the
        // graduating buy of every market. Clamping tokensOut alone (as this did)
        // reported the fee for a trade that will not happen.
        if (tokensOut > m.realTokenReserves) {
            tokensOut = m.realTokenReserves;
            uint256 needed = quoteInForTokens(m.virtualQuote, m.virtualToken, tokensOut);
            uint256 charged = grossUp(needed, TRADE_FEE_BPS);
            if (charged > afterTax) charged = afterTax;
            fee = feeCut(charged, TRADE_FEE_BPS);
            // ⚠️ AND THE SNIPE TAX, RE-DERIVED ON THE EXECUTED AMOUNT — the half
            // of buy()'s clamp fix that this mirror did not carry.
            //
            // The fee re-cut above was ported and the tax re-derivation was not,
            // so this quoted `snipeTax` as a slice of the FULL send while buy()
            // charges it only on what was actually spent, and `refund` counted
            // back only the fee half. Measured in @ethereumjs/vm at the
            // Robinhood scale, 2s after creation (2475 bps), a 50 ETH send on a
            // clamped fill: this returned snipeTax 12.375 ETH / refund 33.369
            // ETH — a net cost of 16.630 — while buy() takes 1.400 ETH and
            // refunds 44.345, a net cost of 5.655. The pre-trade surface
            // overstated what the buyer pays by 10.975 ETH, on the graduating
            // buy of every market.
            //
            // Identical arithmetic to buy() (function at :497; the old citation :455-535 began 42 lines before it and ended before the block it claims to mirror), deliberately — the whole
            // point of a quote is that it agrees with the transaction.
            uint256 executedGross = taxBps == 0 ? charged : grossUp(charged, taxBps);
            if (executedGross > quoteIn) executedGross = quoteIn;
            snipeTax = executedGross - charged;
            // quoteForCurve + fee + snipeTax + refund == quoteIn
            refund = quoteIn - executedGross;
        }
        // Gold, inside the hour: the quote shows what _buy will do — the
        // creator leg comes back as refund, and the fee the buyer keeps paying
        // is the rest. Applied AFTER the clamp so it is cut from the fee that
        // will actually be charged. Zero on every other market.
        uint256 waived = _goldWaived(token, fee);
        fee -= waived;
        refund += waived;
    }

    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        uint256 gross = sellQuoteOut(m.virtualQuote, m.virtualToken, tokensIn);
        fee = feeCut(gross, TRADE_FEE_BPS);
        quoteOut = gross - fee;
        // Mirror of sell(): the waived Gold leg is paid out with the net quote.
        uint256 waived = _goldWaived(token, fee);
        fee -= waived;
        quoteOut += waived;
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /// @dev The creator leg a Gold market's hour waives on a fee of `fee`, or
    ///      zero: not a Gold market, or outside the hour. ONE definition with
    ///      THREE readers — _routeFee, quoteBuy, quoteSell — so the figure the
    ///      UI shows and the figure the trade returns cannot drift.
    ///
    ///      ⚠️ THE WHOLE 70, NOT THE CREATOR'S 60. This waived CREATOR_FEE_BPS
    ///      alone and kept charging the 10 bps referral slice — reading D3's
    ///      "referral unchanged" as a slice that survives the hour — so a
    ///      Robinhood trader paid 0.70% in the hour while every fee surface
    ///      (badges.ts goldHourFeeLabelFor, the create form, the dashboard)
    ///      promised 0.60%, and both gates were green on opposite numbers.
    ///      The creator leg on Robinhood is 0.7 with the referral CARVED OUT
    ///      OF IT (the constants above; spec §0.1), and the hour drops "the
    ///      whole creator leg including the referral slice — nobody is paid"
    ///      (§1.6), so the trader pays 1.3% − 0.7% = 0.6% (§1.2, D3). What D3
    ///      leaves unchanged is the referral RULE — still carved from the
    ///      creator, still following the leg wherever it goes.
    ///
    ///      TWO FLOORS, NOT ONE 70/130, so the figure equals to the wei the
    ///      creatorCut and referralCut _routeFee cuts from the same fee, and
    ///      the treasury remainder inside the hour is exactly what it is
    ///      outside it.
    ///
    ///      THE PARTNER IS NOT PAID IN THE HOUR EITHER. §1.6: "Gold's hour
    ///      drops the WHOLE creator leg including the referral slice — nobody
    ///      is paid". The slice is part of this figure whether or not a partner
    ///      was named, which is what makes the hour one rule rather than two:
    ///      the trader gets the same 70 bps back on a referred market as on an
    ///      unreferred one.
    ///
    ///      The hour is read from the token so the curve and the pool apply
    ///      one rule, written once (SigmaGoldToken.isGoldHourAt).
    function _goldWaived(address token, uint256 fee) private view returns (uint256) {
        if (!isGold[token] || fee == 0) return 0;
        if (!ISigmaGoldLaunch(token).isGoldHour()) return 0;
        return (fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS + (fee * REFERRAL_FEE_BPS) / TRADE_FEE_BPS;
    }

    /// @dev Splits the trade fee into its legs and credits them. The creator
    ///      leg is credited in the QUOTE ASSET, never the launched token — a
    ///      creator's earnings must not be denominated in the thing whose price
    ///      they control.
    /// @return goldRefund The creator leg a Gold market's hour waived — the
    ///         creator's 60 and the referral 10 sliced from it — owed back to
    ///         the trader by the caller, in the same call. Zero on every
    ///         other market and outside the hour.
    function _routeFee(Market storage m, uint256 fee, uint256 snipeTax)
        private
        returns (uint256 goldRefund)
    {
        if (fee > 0) {
            // Derive legs from the total so rounding dust cannot strand value:
            // creator, lp and referral are computed, treasury takes the
            // remainder. The referral is a SLICE OF the CREATOR's leg — the
            // creator constant above is already net of it (70 -> 60) — so the
            // treasury accrual is whole at 40 and TRADE_FEE_BPS never moves.
            uint256 creatorCut = (fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS;
            uint256 lpCut = (fee * LP_FEE_BPS) / TRADE_FEE_BPS;
            uint256 referralCut = (fee * REFERRAL_FEE_BPS) / TRADE_FEE_BPS;
            goldRefund = _goldWaived(m.token, fee);
            // ONE PAYEE OR TWO, INSIDE THE SAME 70 BPS. The market's partner is
            // read from storage, never from a caller's argument, so no trade can
            // redirect the creator's slice to a wallet the creator did not
            // choose — the defect the retired per-trade `referrer` had by
            // construction.
            //
            // THE FOLD IS NOW SAFE UNCONDITIONALLY, AND IT USED TO BE GUARDED BY
            // `if (goldRefund == 0)`. That guard existed because the old fold had
            // two different landing places — creator on a self-referral, the
            // treasury REMAINDER on address(0) — so folding inside Gold's hour
            // would have handed Sigma the slice of a fee the trader was told was
            // waived. This fold moves money only WITHIN the creator leg:
            // creatorCut + referralCut is the same 70 bps before and after it, so
            // the remainder below is Sigma's own 40 to the wei with a partner,
            // without one, inside the hour and outside it — which is the whole
            // property §1.6 asks for and what FeeSplit.t.sol pins.
            //
            // It also makes the hour one rule rather than two: `goldRefund`
            // equals creatorCut + referralCut however they are divided, so the
            // zeroing below gives the trader back exactly what was cut.
            address partner = referralWallet[m.token];
            if (partner == address(0)) {
                creatorCut += referralCut;
                referralCut = 0;
            }
            uint256 treasuryCut = fee - creatorCut - lpCut - referralCut;
            // ONLY the creator's leg is paid during bonding. Redirected when
            // Big Red is attached — reading the market's own field rather than
            // a parameter means no call site can route it anywhere else.
            //
            // GOLD takes the leg's third destination: the token itself, which
            // reflects it to holders (it pulls claimable[token] through its own
            // pull(); pull, never push — a token's receive() in the trade path
            // would be a second contract every buy depends on). Inside the
            // creator's hour the leg is not charged: it goes back to the trader
            // as `goldRefund`, and NOBODY receives it — not the creator, not the
            // holders, not the launch referral partner. The leg is the WHOLE
            // 0.7: the creator's 60 and the 10 bps slice, which is exactly
            // creatorCut + referralCut as they stand here however the fold left
            // them, so `goldRefund` equals the two to the wei — and both are
            // zeroed so nobody is credited them. lp and treasury's own 40 are
            // untouched, so TRADE_FEE_BPS and the constructor's sum assertion
            // are exactly as they were. Big Red and Gold never both apply (D1):
            // a Gold market has no vault to be redirected to.
            if (isGold[m.token]) {
                if (goldRefund > 0) {
                    creatorCut = 0;
                    referralCut = 0;
                } else if (creatorCut > 0) {
                    claimable[m.token] += creatorCut;
                }
            } else if (isCashback[m.token]) {
                // CASHBACK takes the leg's fourth destination: the trader who
                // paid it. The figure is the RESOLVED creator leg — the local
                // `creatorCut`, which is the 60 plus the folded 10 when no
                // partner is named and the 60 alone when one is (§1.6: the
                // slice is taken first, the rest follows the kind's rule) —
                // never a recomputed `fee * CREATOR_FEE_BPS / ...` (§10.5).
                // lpCut and the treasury remainder are untouched, so Sigma's
                // 40 and the LP's 20 are a plain market's to the wei.
                // msg.sender is the trader at every call site: _routeFee is
                // private and reached only from _buy and sell.
                if (creatorCut > 0) {
                    claimable[msg.sender] += creatorCut;
                    emit CashbackAccrued(m.token, msg.sender, creatorCut);
                }
            } else {
                claimable[m.bigRed == address(0) ? m.creator : m.bigRed] += creatorCut;
            }
            // Paid live alongside the creator, NOT held to graduate(). A partner
            // on a launch that never graduates would otherwise never be paid at
            // all, and most launches never graduate. Zero here means either no
            // partner (the slice is in creatorCut) or Gold's hour (nobody is
            // paid), so `partner` is never credited while address(0).
            if (referralCut > 0) {
                claimable[partner] += referralCut;
            }
            // Held, not credited. Both are released by graduate().
            m.lpFeeReserve += lpCut;
            m.protocolFeeReserve += treasuryCut;
        }
        if (snipeTax > 0) {
            if (snipeTaxToLp) {
                m.lpFeeReserve += snipeTax;
            } else {
                claimable[treasury] += snipeTax;
            }
        }
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
