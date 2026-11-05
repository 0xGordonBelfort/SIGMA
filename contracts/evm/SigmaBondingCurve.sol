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
    /// Gold only (a launch with a holders share): tells the pool which token
    /// its holders share is credited to and whose hour waives it.
    /// Launchpad-only, pre-seed, one-shot.
    function setGoldToken(address token) external;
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
/// trade, the pool introduction at graduation, and the Big Red vault's
/// introduction at creation (the vault is a counterparty that cannot claim
/// reflections, so its bought tokens must never enter eligibility). Nothing
/// else — the token's accumulator is its own business.
interface ISigmaGoldLaunch {
    function isGoldHour() external view returns (bool);
    function setPool(address pool_) external;
    function setBigRed(address bigRed_) external;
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
    /// The token's own transfer tax, 0-300 bps. Read so a buy's slippage
    /// floor and the quote views can speak in what the buyer RECEIVES.
    function taxBps() external view returns (uint16);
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
/// Robinhood platform-launched split (founder-locked 2026-09-06; the division
/// of the creator leg per launch founder-locked 2026-10-11 —
/// docs/fee-split-pivot-2026-10-11.md §6.6):
///     creator  0.70%  ( 70 bps)  -> THE CREATOR LEG, paid in the QUOTE ASSET
///                                   (ETH), never the launched token, and
///                                   divided THREE ways by the launch's own
///                                   split (see `splits` below)
///     lp       0.20%  ( 20 bps)  -> accrues to this market's LP reserve and
///                                   seeds the locked pool at graduation
///     treasury 0.40%  ( 40 bps)  -> Sigma treasury
///                        ------
///     total    1.30%  (130 bps)
///
/// THE CREATOR LEG IS DIVIDED, NEVER ADDED TO. At creation the creator fixes
/// three whole-bps shares that sum to CREATOR_FEE_BPS — `teamBps` to a named
/// team wallet, `devBps` to themselves (or to their Big Red vault), and
/// `holdersBps` reflected to the token's holders through a SigmaGoldToken —
/// and `_routeFee` cuts each as a RATIO of the leg: `cut = leg × share / 70`,
/// team and holders floored, the dev share the remainder (T1). The split is
/// written once by `createLaunchSplit` into `splits[token]` and has no
/// setter: a buyer and a partner can both read it before they commit, and
/// neither side can change it afterwards. The trader pays 1.30% whatever the
/// split says, and Sigma's 0.40% is a function of the fee alone — no split,
/// no vault and no hour ever reaches it (spec §0.1).
///
/// ⚠️ THE LAUNCH REFERRAL IS THE TEAM SHARE NOW. §1.6's `setLaunchReferral`
/// (a one-shot 10 bps slice named AFTER the launch) and the REFERRAL_FEE_BPS
/// constant beside it are retired, undeployed: the partner is
/// `splits[token].teamWallet`, named IN the create, paid `teamBps` of the leg,
/// and locked with it. `referrer` survives on buy/sell for selector
/// compatibility and is IGNORED — see the comment on `buy`. SigmaPool reads
/// the same `splits(address)` record by staticcall after graduation, so one
/// record serves both venues.
///
/// ⚠️ THE REBATE KIND IS GONE (2026-10-11). The binary "redirect the leg to the
/// trader" kind was removed before anything deployed it; a creator who wants
/// to keep nothing sets `holdersBps = 70` and lets the token reflect it.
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
/// constants.rs); this contract is 70 creator / 20 lp / 40 treasury. Both
/// total 130 bps, on both the creator leg is the thing the split divides
/// (constants.rs LEG_BPS is its 50; here the denominator is this file's 70),
/// and it is only the creator/Sigma division that differs: 0.5/0.6 there,
/// 0.7/0.4 here.
///
/// ⚠️ THIS BLOCK USED TO SAY "70 creator / 20 lp / 10 referral / 30 treasury".
/// That also sums to 130, which is exactly why the constructor's sum guard
/// could not catch it — and it is the retired treasury-pays model this block
/// repudiates. A 30 here would read as Sigma's portion having been touched,
/// which no contract does (spec §0.1). It then read "60 creator + 10 referral
/// / 20 lp / 40 treasury" — §1.6's spelling of the same 70 with the slice as
/// its own constant. The pivot spells the leg as the single gross 70 it
/// always was and lets the split divide it.
///
/// src/lib/launchpad/fees.ts carries BOTH schedules: FEE_TIERS.bonding (Solana)
/// and FEE_TIERS.bonding_evm (this contract's three numbers), reached through
/// bondingTierFor(chain) / creatorFeeLabelFor(chain). The bare CREATOR_FEE_LABEL
/// is still the SOLANA constant, so no Robinhood fee disclosure may read it —
/// it would understate the creator leg by 20 bps (0.50% against 0.70%).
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
    /// @notice A curve buy named no slippage floor (minTokensOut == 0). Mirrors
    ///         Solana's MinTokensOutZero (6114, curve.rs `check_buy_floor`):
    ///         a zero floor is no floor, and on a public mempool it is a free
    ///         sandwich. Checked AFTER the clamp re-pricing, before the fill
    ///         is compared with the floor (review 2026-11-04, parity item 2).
    error MinTokensOutZero();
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
    /// @notice A creator named THEMSELVES as the team wallet. The dev share
    ///         already belongs to them; routing a second share through the
    ///         same address would only cost them a claim.
    error SelfReferral();
    /// @notice `teamBps + devBps + holdersBps != CREATOR_FEE_BPS`.
    error SplitSumMismatch();
    /// @notice `teamBps > 0` without a team wallet, or a team wallet with
    ///         `teamBps == 0`: the wallet and the share come together or not
    ///         at all, so a client with one field empty cannot name a payee of
    ///         nothing or a share of nobody (O7).
    error SplitTeamWalletRequired();
    /// @notice `holdersBps > 0` needs an hour 0–23; `holdersBps == 0` needs
    ///         NO_GOLD_HOUR. A launch with no holders share has no hour and
    ///         must say so rather than carry a stray value (O4).
    error SplitHourInvalid();
    /// @notice A Big Red vault was asked for on a launch with `devBps == 0`.
    ///         The vault redirects the DEV share only (O3), so it would be
    ///         inert — refused for the same reason a bare trigger is.
    error BigRedNothingToRedirect();
    /// @notice A trade or liquidity call landed after its caller's deadline.
    error Expired();
    /// @notice A timelocked admin function was called other than through
    ///         `executeAdmin` (or an op that is not timelockable was queued).
    error NotTimelock();
    error TimelockOpNotAllowed();
    error TimelockNotQueued();
    error TimelockNotReady();
    error TimelockExpired();
    /// @notice `acceptAuthority` was called by someone other than the
    ///         pending authority.
    error NotPendingAuthority();

    // ── Fee constants (bps). These are READ by the fee math below. ──────────
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant TRADE_FEE_BPS = 130; // 1.30% total
    /// @notice THE GROSS CREATOR LEG — and the denominator of every split
    ///         share: `team + dev + holders == CREATOR_FEE_BPS` at creation,
    ///         `cut = leg × share / CREATOR_FEE_BPS` on every trade.
    ///
    ///         ⚠️ 70 NOW, NOT 60. This read 60 as "the creator NET of the
    ///         referral slice", with `REFERRAL_FEE_BPS = 10` beside it and a
    ///         docblock promising it was "NOT GOING TO 70" because four pins
    ///         (SigmaGold.t.sol's absolute constants, the constructor's
    ///         four-term sum, verify-curve-parity, harness-fee-split) read the
    ///         leg as a pair. The fee-split pivot (2026-10-11) retired the
    ///         slice as a constant — the team share is a per-launch figure in
    ///         `splits[token]` — and moved all four pins to the three-term
    ///         130 = 70 + 20 + 40 in the same change. Nothing was deployed on
    ///         the 60 + 10 spelling.
    uint16 public constant CREATOR_FEE_BPS = 70; // 0.70% -> the creator leg, in ETH, divided by the split
    uint16 public constant LP_FEE_BPS = 20; // 0.20% -> LP reserve
    uint16 public constant TREASURY_FEE_BPS = 40; // 0.40% -> Sigma treasury
    /// @notice `hourUtc` sentinel for "this launch has no Golden Hour":
    ///         REQUIRED when `holdersBps == 0` and refused when it is not, so
    ///         a split record never carries an hour nothing reads. Mirrors
    ///         constants.rs NO_GOLD_HOUR; SigmaGoldToken.isGoldHourAt never
    ///         fires for it.
    uint8 public constant NO_GOLD_HOUR = 255;
    /// @notice Safety ceiling on the configurable graduation fee. Mirrors
    ///         constants.rs:47 MAX_FEE_BPS.
    uint16 public constant MAX_FEE_BPS = 500;
    /// @notice HARD CEILING on the graduation fee, 1.00%. Enforced by the
    ///         constructor and by the (timelocked) setConfig.
    ///
    /// ⚠️ WHY 100 AND NOT MAX_FEE_BPS (500). The graduation fee is taken from
    /// the raise in one shot, at the moment every holder's liquidity is being
    /// locked, so a 5% ceiling let one key move 5% of every graduating raise
    /// to the treasury. The deploy default is 0 (scripts/evm/deploy-launchpad.ts,
    /// `--graduation-fee-bps` default) and Solana's GRADUATION_FEE_BPS is 0;
    /// the only non-zero value anywhere in the tree is FeeSplit.t.sol's 100.
    /// 100 keeps that configuration legal and nothing above it. The value a
    /// market graduates at is ALSO snapshotted per market at creation
    /// (`marketGraduationFeeBps`), so a change only affects future launches.
    uint16 public constant MAX_GRADUATION_FEE_BPS = 100;

    /// @notice Minimum delay between `scheduleAdmin` and `executeAdmin`.
    ///         48h: long enough for holders and indexers to see a queued
    ///         treasury / fee / authority change and react (exits are never
    ///         paused — see `sell`), short enough for routine operations.
    uint256 public constant TIMELOCK_DELAY = 48 hours;
    /// @notice A queued op not executed within this window after its ETA is
    ///         dead and must be re-queued, so a forgotten op cannot be fired
    ///         months later in a different context.
    uint256 public constant TIMELOCK_GRACE_PERIOD = 14 days;

    /// @notice Averaging window for the per-market TWAP (`twapPrice`). The
    ///         average covers between one and two windows of history.
    uint32 public constant TWAP_PERIOD = 30 minutes;
    /// @notice Fixed-point scale of every price this contract reports:
    ///         wei of quote per base unit of token, times 1e18.
    uint256 public constant PRICE_SCALE = 1e18;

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
    /// @notice Set by a (timelocked) `transferAuthority`; becomes `authority`
    ///         only when it calls `acceptAuthority` itself.
    address public pendingAuthority;
    /// @notice keccak256(calldata) => earliest execution time, for every
    ///         admin op queued through `scheduleAdmin`. Zero = not queued.
    mapping(bytes32 => uint256) public timelockEta;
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

    /// @notice Seconds per snipe-tax TIER on this chain (review 2026-11-04,
    ///         parity E1). The schedule is three tiers — 99%, 49.5%, 24.75% —
    ///         then zero; each tier lasts `SNIPE_TAX_HALF_LIFE * snipeTaxStep`
    ///         and the window `SNIPE_TAX_WINDOW * snipeTaxStep`.
    ///
    /// ⚠️ WHY A STEP AND NOT SECONDS. The tiers were written for sub-second
    /// blocks (Solana, BSC, Robinhood/Orbit). On Ethereum every block is 12 s
    /// apart, so the 1 s tiers collapsed to "the creation block pays 99%, the
    /// next block pays 0" — and a DELAYED open that landed mid-slot (any
    /// delaySeconds with delay mod 12 in 1..9) put the first tradable block 3+
    /// seconds past the open: NO tax for anyone. A step equal to the chain's
    /// slot time gives every tier exactly one block, and `_openMarket` rounds
    /// the open up to a step multiple so the open is always a block boundary.
    ///
    /// Derived from block.chainid at construction (`_snipeStepFor`), not a
    /// constructor argument and not a setter: immutable, not admin-tunable, and
    /// the eight positional constructor arguments every harness encodes stay
    /// unchanged. scripts/evm/chainTargets.ts carries the same figure per chain
    /// and deploy-launchpad.ts refuses a deploy whose read-back disagrees.
    /// 1 on every fast chain, i.e. bit-for-bit the Solana schedule there.
    uint32 public immutable snipeTaxStep;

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

    /// @notice The per-launch division of the creator leg, locked at creation.
    ///
    ///         `teamWallet` — the launch partner (the founder's "team wallet",
    ///         the referral system's successor), paid `teamBps` of the leg;
    ///         address(0) with `teamBps == 0`. `devBps` is the creator's own
    ///         share, credited to them or to their Big Red vault. `holdersBps`
    ///         is reflected to the token's holders: when it is non-zero the
    ///         token behind the market is a SigmaGoldToken, deployed by the
    ///         Gold factory, and inside the token's UTC hour that share is
    ///         WAIVED back to the trader — team and dev are paid in the hour
    ///         exactly as outside it (O4). `hourUtc` is the hour the creator
    ///         chose at creation (NO_GOLD_HOUR when `holdersBps == 0`); the
    ///         LIVE rule is the token's `goldHourUtc`, which its creator may
    ///         move with `setGoldHour`, so a reader wanting the current hour
    ///         asks the token.
    ///
    /// Written by `_createLaunchSplit` (and, as the all-dev default, by
    /// `createBagworkLaunch`) and never again — there is no setter, which is
    /// what "neither side can change it after launch" means on the wire.
    ///
    /// A mapping rather than a `Market` field, deliberately. `markets(address)`
    /// returns the struct as an 18-component tuple that SigmaGold.t.sol,
    /// SigmaBigRed.t.sol and FeeSplit.t.sol destructure at EXACT ARITY and that
    /// both ethereumjs harnesses and src/lib/treasury/report.ts read
    /// positionally — a nineteenth component stops the suites COMPILING, and
    /// forge builds the whole test tree before it runs any of it. `splits(token)`
    /// is its own getter, so every off-chain reader gets the record by name,
    /// and SigmaPool reads it by staticcall after graduation.
    struct LaunchSplit {
        address teamWallet;
        uint16 teamBps;
        uint16 devBps;
        uint16 holdersBps;
        uint8 hourUtc;
    }

    mapping(address => LaunchSplit) public splits;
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
    /// on `splits` above: the struct's tuple arity is destructured by suites
    /// under test/evm and read positionally by both ethereumjs harnesses, and
    /// `isBagwork(token)` is its own getter.
    mapping(address => bool) public isBagwork;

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
        /// @dev Optional Big Red vault. When non-zero the DEV SHARE of the
        ///      creator leg is credited HERE instead of to the creator's wallet
        ///      — a REDIRECT of the creator's own share, never an extra fee,
        ///      never out of the treasury's, and never out of the team wallet's
        ///      or the holders' shares (O3: the vault takes the dev share
        ///      ONLY, so `createLaunchSplit` refuses a vault when `devBps` is
        ///      0). Set once at creation and never again: a mutable
        ///      destination would let a creator's fee stream be re-pointed
        ///      after buyers had priced the launch on it — the same reason the
        ///      split has no setter.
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

    /// @notice The graduation fee each market will pay, SNAPSHOTTED at
    ///         creation from `graduationFeeBps`. A mapping, not a Market
    ///         field, for the tuple-arity reason recorded on `splits`.
    ///
    /// ⚠️ THIS IS WHAT graduate() READS. It used to read the live config,
    /// which the authority could raise (to MAX_FEE_BPS = 5%) in the block
    /// before a graduation and take 5% of the raise. Now a change — which is
    /// itself timelocked and capped at MAX_GRADUATION_FEE_BPS — only reaches
    /// launches created after it.
    mapping(address => uint16) public marketGraduationFeeBps;

    /// @dev Per-market time-weighted average price state. Uniswap-v2-style
    ///      cumulative price plus two checkpoints at least TWAP_PERIOD apart.
    struct PriceObs {
        uint256 cumulative;
        uint64 timestamp;
    }
    struct Twap {
        uint256 cumulative;
        uint64 lastUpdate;
        PriceObs older;
        PriceObs newer;
        uint256 openPrice;
    }
    mapping(address => Twap) private _twap;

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
    /// @notice Emitted ALONGSIDE MarketCreated for every split launch — the
    ///         plain event still fires so every existing indexer sees the
    ///         market; this one carries the split. Mirrors the Solana
    ///         `LaunchSplitSet` event field for field, so one indexer shape
    ///         serves both chains.
    event LaunchSplitSet(
        address indexed token,
        address indexed creator,
        address indexed teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint8 hourUtc
    );
    event GoldFactorySet(address goldFactory);
    /// @notice Emitted ALONGSIDE MarketCreated for a Bagwork launch, exactly as
    ///         LaunchSplitSet is: the plain event still fires so every existing
    ///         indexer sees the market, and this one carries the one choice the
    ///         creator made.
    event BagworkLaunch(address indexed token, uint16 taxBps);
    event BagworkConfigUpdated(address bagworkFactory);
    event PausedSet(bool paused);
    event AdminScheduled(bytes32 indexed id, bytes data, uint256 eta);
    event AdminExecuted(bytes32 indexed id, bytes data);
    event AdminCancelled(bytes32 indexed id);
    event AuthorityProposed(address indexed pending);
    event AuthorityTransferred(address indexed previous, address indexed next);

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

    /// @dev Reachable ONLY through `executeAdmin`, i.e. after TIMELOCK_DELAY.
    modifier onlyTimelock() {
        if (msg.sender != address(this)) revert NotTimelock();
        _;
    }

    modifier beforeDeadline(uint256 deadline) {
        if (block.timestamp > deadline) revert Expired();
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
        if (graduationFeeBps_ > MAX_GRADUATION_FEE_BPS) revert FeeTooHigh();
        // The pool factory is now the ONLY way a raise leaves the curve —
        // migrate() and migrateStalled() both deploy through it — so a curve
        // built without one could never migrate anything. Refused here, at
        // the one moment the mistake is free.
        if (poolFactory_ == address(0) || poolFactory_.code.length == 0) revert ZeroAddress();
        // The invariant the Solana program does not have: the legs must sum to
        // the total, checked at construction rather than asserted in a comment.
        // THREE terms: 70 + 20 + 40. The fourth (REFERRAL_FEE_BPS) retired with
        // the pivot — the team share is a per-launch ratio of the 70, not a leg.
        if (CREATOR_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS != TRADE_FEE_BPS) {
            revert FeeSplitMismatch();
        }
        authority = authority_;
        treasury = treasury_;
        initVirtualQuote = initVirtualQuote_;
        graduationQuote = (initVirtualQuote_ * GRADUATION_NUM) / GRADUATION_DEN;
        minBuyQuote = minBuyQuote_;
        graduationFeeBps = graduationFeeBps_;
        snipeTaxToLp = snipeTaxToLp_;
        snipeTaxStep = _snipeStepFor(block.chainid);
        bigRedFactory = bigRedFactory_;
        poolFactory = poolFactory_;
    }

    // ── Curve math ──────────────────────────────────────────────────────────
    // ⚠️ EVERY ROUNDING NOW RUNS IN THE CURVE'S FAVOUR (review 2026-11-01,
    // findings #5/#6, the EVM twin of Solana L-1/L-2). The forward helpers used
    // to FLOOR the new reserve, which handed the trader up to one base unit /
    // one wei per trade and shrank k on every buy AND every sell (measured:
    // 50 of 50 of each). Both now CEIL the new reserve, so k never decreases.
    // `quoteInForTokens` and `grossUp` are unchanged: ceil(k / targetVt) is
    // still the exact smallest input under a ceiled forward, and with fees
    // rounded UP, ceil(net * 1e4 / (1e4 - bps)) is the exact smallest gross.

    /// @dev `ceil(amount * bps / 10_000)` — fees round UP, so no trade of any
    ///      size is fee-free (a 76-wei sell used to pay 0). Rates unchanged.
    function feeCut(uint256 amount, uint16 bps) public pure returns (uint256) {
        return (amount * bps + BPS_DENOMINATOR - 1) / BPS_DENOMINATOR;
    }

    /// @dev out = vt - ceil(k / (vs + dQuote)).
    function buyTokensOut(uint256 vs, uint256 vt, uint256 quoteForCurve) public pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVs = vs + quoteForCurve;
        uint256 newVt = (k + newVs - 1) / newVs; // ceilDiv: the curve keeps the dust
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

    /// @dev out = vs - ceil(k / (vt + dTok)).
    function sellQuoteOut(uint256 vs, uint256 vt, uint256 tokensIn) public pure returns (uint256) {
        uint256 k = vs * vt;
        uint256 newVt = vt + tokensIn;
        uint256 newVs = (k + newVt - 1) / newVt; // ceilDiv: the curve keeps the dust
        return vs - newVs;
    }

    /// @notice Snipe tax in bps for a buy `elapsed` seconds after the OPEN
    ///         (`Market.tradingStartsAt`). 99%, halving each tier, hard zero
    ///         from the window on. A tier is `SNIPE_TAX_HALF_LIFE * snipeTaxStep`
    ///         seconds: 1 s on fast chains (the Solana schedule), one 12 s slot
    ///         on Ethereum, one 2 s block on Base.
    function snipeTaxBps(uint64 elapsed) public view returns (uint16) {
        uint256 step = snipeTaxStep;
        if (elapsed >= SNIPE_TAX_WINDOW * step) return 0;
        uint256 halvings = elapsed / (SNIPE_TAX_HALF_LIFE * step);
        return uint16(uint256(SNIPE_TAX_OPENING_BPS) >> halvings);
    }

    /// @dev Seconds per snipe-tax tier for a chain id. Ethereum mainnet and its
    ///      testnets: 12 (one slot). Base and Base Sepolia: 2 (one block).
    ///      Everything else — BSC (~0.45 s), Robinhood/Orbit (~0.25 s), local
    ///      devnets — 1, which is exactly Solana's schedule. Mirrored by
    ///      scripts/evm/chainTargets.ts `snipeTaxStepSeconds`.
    function _snipeStepFor(uint256 chainId) private pure returns (uint32) {
        if (chainId == 1 || chainId == 11155111 || chainId == 17000 || chainId == 560048) return 12;
        if (chainId == 8453 || chainId == 84532) return 2;
        return 1;
    }

    /// @dev The snipe-tax rate THIS buyer pays now: zero for the market's
    ///      creator at every point of the window (Solana `snipe_fee_bps_for`,
    ///      curve.rs:192 — every creator-signed buy, not only the first, so a
    ///      dust buy cannot strip it), the schedule for everyone else. Guarded
    ///      for a pre-open read (quotes): elapsed is clamped to 0.
    function _taxBpsFor(Market storage m, address buyer) private view returns (uint16) {
        if (buyer == m.creator) return 0;
        uint64 nowTs = uint64(block.timestamp);
        return snipeTaxBps(nowTs < m.tradingStartsAt ? 0 : nowTs - m.tradingStartsAt);
    }

    // ── Instructions ────────────────────────────────────────────────────────

    /// @notice THE ONE CREATE. Mirrors `create_launch_split`
    ///         (docs/fee-split-pivot-2026-10-11.md §6.2): mint the fixed
    ///         supply to the vault (this contract), record the creator leg's
    ///         split, seed the curve, emit. CHARGES NO CREATION FEE — like the
    ///         Solana original, there is no fee destination in this path at
    ///         all.
    ///
    /// ── THE SPLIT, CHECKED IN THIS ORDER ──
    ///   · teamBps + devBps + holdersBps == CREATOR_FEE_BPS   (SplitSumMismatch)
    ///   · teamBps > 0  iff  teamWallet != address(0)         (SplitTeamWalletRequired)
    ///   · teamWallet != msg.sender                           (SelfReferral)
    ///   · holdersBps > 0 ? hourUtc <= 23 : hourUtc == NO_GOLD_HOUR (SplitHourInvalid)
    ///   · bigRedBuybackBps > 0  =>  devBps > 0               (BigRedNothingToRedirect)
    /// Any share may be zero (O8); the sum is the only constraint on the three.
    ///
    /// ── TWO TOKEN SHAPES, ONE MARKET SHAPE ──
    /// `holdersBps > 0` deploys a SigmaGoldToken through the Gold factory — the
    /// ERC-20 whose accumulator reflects the holders share — and anything else
    /// deploys the plain SigmaLaunchToken. The EVM has no hook-slot problem to
    /// force one mint shape (the Solana lock O1 does), so a launch with no
    /// holders share does not pay the accumulator's gas on every transfer.
    /// Either way `_openMarket` writes the one Market record, so the curve
    /// shape, the open time and the stall clock cannot drift between them.
    ///
    /// ── BIG RED REDIRECTS THE DEV SHARE ONLY (O3) ──
    /// ⚠️ THE VAULT IS DEPLOYED HERE, IN THE SAME TRANSACTION. Taking a
    /// pre-deployed ADDRESS instead made the feature unreachable in practice:
    /// the only caller is a browser flow with one embedded wallet, so there was
    /// no step at which a vault could have been deployed and its address passed
    /// in, and every EVM market was created with address(0). The vault takes
    /// `devBps` of the leg — the team wallet is the partner's by contract and
    /// the holders share is the token's — so it is refused when `devBps == 0`,
    /// where it could only ever be inert. A Gold token is told about its vault
    /// at once (`setBigRed`): the vault cannot call the token's `claim()`, so
    /// the tokens it buys must be inventory and never enter eligibility — the
    /// same introduction Bagwork makes for A9.
    ///
    /// ── WHY THE SPLIT IS NAMED HERE AND NOT SET AFTERWARDS ──
    /// The retired `setLaunchReferral` named the partner in a SECOND
    /// transaction, so for one window the creator banked the whole leg and
    /// "locked at creation" was not atomic. Here the record is written before
    /// the first trade can happen; `launchAndBuySplit` proves it by paying the
    /// creator's own opening buy by the split.
    ///
    /// @param hourUtc The UTC hour (0–23) in which the holders share is waived,
    ///        or NO_GOLD_HOUR (255) when there is no holders share. Changeable
    ///        afterwards by the creator on the token (setGoldHour).
    /// @param teamWallet The partner. address(0) iff `teamBps == 0`. It may be
    ///        a contract: payouts are pull, so a partner that cannot receive
    ///        ETH strands only its own claim.
    /// @param bigRedBuybackBps Share of each firing spent on an outright
    ///        buyback; the rest seeds liquidity. Pass 0 with a 0 trigger for no
    ///        Big Red at all.
    /// @param bigRedAutoTriggerMcap Market cap (in quote wei) at which anyone
    ///        may fire once. 0 disables auto-firing; manual stays creator-only.
    function createLaunchSplit(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap
    ) external nonReentrant returns (address token) {
        return _createLaunchSplit(
            name_,
            symbol_,
            delaySeconds,
            LaunchSplit(teamWallet, teamBps, devBps, holdersBps, hourUtc),
            bigRedBuybackBps,
            bigRedAutoTriggerMcap
        );
    }

    /// @notice Create a split market AND take the creator's first position, in
    ///         one call. The same ten arguments as `createLaunchSplit`, then
    ///         the slippage floor; the amount is msg.value.
    ///
    /// ── WHY THIS EXISTS ──
    /// `createLaunchSplit` is not payable and `buy` is separate, so an EOA
    /// needed two transactions with a public mempool between them. The opening
    /// snipe tax decays to nothing in three seconds, so the creator's choice
    /// was: pay 99% to be first, or wait and let someone else be first. There
    /// is no multicall, batch or delegatecall in this tree, so the bundle could
    /// not be assembled off-chain either. Solana gets this free — one
    /// transaction carries both instructions.
    ///
    /// ── DELAYED LAUNCHES (review 2026-11-04, parity item 4) ──
    /// The creator's buy executes HERE, at the opening price, even when
    /// `delaySeconds > 0` — it used to revert TradingNotOpen, which forced a
    /// delayed launch's creator into a second transaction at the open with the
    /// public mempool between them. Everyone else still waits for the open, and
    /// the creator's SELLS are gated by it too, so the delay still binds exits.
    ///
    /// ⚠️ THE CREATOR'S BUY IS EXEMPT FROM THE SNIPE TAX; NOBODY ELSE'S IS.
    /// `m.createdAt` is left at the creation timestamp on purpose, so every
    /// other buyer in that same block still faces snipeTaxBps(0). Backdating
    /// createdAt would have been simpler and would have exempted the snipers
    /// too — the anti-snipe deleted rather than bypassed for one party. The
    /// asymmetry is asserted from both sides in test/evm/LaunchAndBuy.t.sol.
    ///
    /// ── WHY THE AMOUNT IS msg.value AND NOT A PARAMETER ──
    /// A `buyAmount` argument alongside a payable call has two sources of truth
    /// for one quantity, and the failure is silent: send more than you declare
    /// and the excess sticks to the contract; declare more than you send and
    /// the arithmetic runs on money that never arrived. msg.value is the
    /// amount, so there is nothing to reconcile. The create arguments stay
    /// typed rather than an opaque `bytes` blob for the same reason — an
    /// abi.decode here would move a compile-time check to runtime and strip
    /// the ABI of its own documentation.
    ///
    /// @param minTokensOut Slippage floor for the creator's buy, on what the
    ///        creator RECEIVES. A revert here undoes the launch too.
    /// @param deadline Unix seconds after which the whole call reverts.
    function launchAndBuySplit(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        uint8 hourUtc,
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (address token) {
        token = _createLaunchSplit(
            name_,
            symbol_,
            delaySeconds,
            LaunchSplit(teamWallet, teamBps, devBps, holdersBps, hourUtc),
            bigRedBuybackBps,
            bigRedAutoTriggerMcap
        );
        // The split is already on the record, so the creator's own opening buy
        // pays the team wallet and the holders exactly as every later trade
        // does — there is no window in which the creator banks the leg whole,
        // which the retired two-transaction referral had by construction.
        _buy(token, msg.value, minTokensOut, true);
    }

    function _createLaunchSplit(
        string calldata name_,
        string calldata symbol_,
        uint32 delaySeconds,
        LaunchSplit memory s,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap
    ) internal returns (address token) {
        if (paused) revert Paused();
        if (delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();
        // uint256 arithmetic so three uint16s cannot wrap past the check.
        if (uint256(s.teamBps) + s.devBps + s.holdersBps != CREATOR_FEE_BPS) revert SplitSumMismatch();
        if ((s.teamBps > 0) != (s.teamWallet != address(0))) revert SplitTeamWalletRequired();
        if (s.teamWallet == msg.sender) revert SelfReferral();
        if (s.holdersBps > 0 ? s.hourUtc > 23 : s.hourUtc != NO_GOLD_HOUR) revert SplitHourInvalid();
        if (bigRedBuybackBps > 0 && s.devBps == 0) revert BigRedNothingToRedirect();

        if (s.holdersBps > 0) {
            // Refuse rather than create a plain market the creator did not ask
            // for — they would have no way to tell until the first trade paid
            // the wrong party.
            if (goldFactory == address(0)) revert ZeroAddress();
            token = ISigmaGoldFactory(goldFactory).create(name_, symbol_, TOTAL_SUPPLY, msg.sender, s.hourUtc);
            // The factory is a CONFIGURED address where SigmaLaunchToken is
            // embedded bytecode, so the one assumption the curve makes about a
            // fresh token — that the whole supply now sits here — is checked
            // rather than trusted. One balance read; a misconfigured factory
            // fails the launch, not the first buyer.
            if (IERC20(token).balanceOf(address(this)) != TOTAL_SUPPLY) revert TransferFailed();
        } else {
            token = address(new SigmaLaunchToken(name_, symbol_, TOTAL_SUPPLY, msg.sender));
        }

        Market storage m = _openMarket(token, delaySeconds);
        splits[token] = s;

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
            // A Gold token's vault is a venue, not a holder — told now, before
            // any trade can move tokens through it, so the tokens it buys back
            // never accrue reflections nothing can claim.
            if (s.holdersBps > 0) ISigmaGoldLaunch(token).setBigRed(m.bigRed);
        }

        allMarkets.push(token);
        unchecked {
            launchCount += 1;
        }
        emit MarketCreated(token, msg.sender, m.virtualQuote, m.virtualToken, m.bigRed);
        emit LaunchSplitSet(token, msg.sender, s.teamWallet, s.teamBps, s.devBps, s.holdersBps, s.hourUtc);
    }
    /// @dev The Market record every launch gets, whichever token stands behind
    ///      it. ONE writer for the struct, two callers (the split create and
    ///      the Bagwork create), so the curve shape, the open time and the
    ///      stall clock cannot drift between the two kinds of launch — the same
    ///      reason `_buy` is one body with two entry points.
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
        // Rounded UP to a whole snipe-tax step (parity E1): block timestamps
        // on Ethereum (12 s) and Base (2 s) sit on a fixed grid, `createdAt` is
        // on it, so the open is on it too and the first tradable block is AT
        // the open (elapsed 0, the 99% tier) rather than up to 11 s past it.
        // A no-op where the step is 1 (Solana-equivalent chains).
        {
            uint64 step = snipeTaxStep;
            m.tradingStartsAt = uint64(block.timestamp) + ((uint64(delaySeconds) + step - 1) / step) * step;
        }
        // The stall clock starts here and is reset by every trade below.
        m.lastActivityAt = uint64(block.timestamp);
        // The graduation fee this market will pay, fixed now (see the field).
        marketGraduationFeeBps[token] = graduationFeeBps;
        // TWAP origin: the opening price, observed at creation.
        Twap storage t = _twap[token];
        t.lastUpdate = uint64(block.timestamp);
        t.newer = PriceObs(0, uint64(block.timestamp));
        t.openPrice = _spotPrice(m);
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
    /// `createLaunchSplit` is untouched by it.
    ///
    /// ⚠️ `delaySeconds` IS NOT ON THE SOURCE BRANCH'S VERSION OF THIS
    /// FUNCTION, AND IS NOT OPTIONAL HERE. `_openMarket` sets
    /// `Market.tradingStartsAt` from it and both `buy` and `sell` gate on that
    /// field; a Bagwork launch that passed a hard-coded 0 would be the one
    /// launch kind whose creator cannot close the pre-open window, which is a
    /// snipe surface the other kind does not have. Same position and same
    /// bound as on `createLaunchSplit`.
    ///
    /// ⚠️ THE FEE LEGS ARE THE PLAIN ONES. A Bagwork token's `taxBps` is the
    /// TOKEN's own tax on movement, paid in the token to its own holders; it is
    /// not a fourth leg of TRADE_FEE_BPS and it does not touch the 70/20/40
    /// above. The trader still pays 1.30% in the quote asset, Sigma still takes
    /// 40 bps of it, and the creator leg routes whole to the creator (or the
    /// vault): a Bagwork launch records the ALL-DEV split, since its holders'
    /// reward is the token's own tax and it names no team wallet here.
    function createBagworkLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds
    ) external nonReentrant returns (address token) {
        return _createBagworkLaunch(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, taxBps, delaySeconds);
    }

    /// @notice Create a BAGWORK market AND take the creator's first position in
    ///         the SAME call — `launchAndBuySplit`'s twin for the other token
    ///         shape (review 2026-11-04, parity item 4: every launch path has an
    ///         atomic create-and-buy). Same six create arguments, then the floor
    ///         and the deadline; the amount is msg.value. The creator's buy is
    ///         exempt from the snipe tax, must name a non-zero floor (measured on
    ///         what ARRIVES, net of the token's own tax), executes even if the
    ///         open is delayed, and a clamped fill refunds the excess. Any revert
    ///         undoes the launch with it.
    function launchAndBuyBagwork(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds,
        uint256 minTokensOut,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (address token) {
        token = _createBagworkLaunch(name_, symbol_, bigRedBuybackBps, bigRedAutoTriggerMcap, taxBps, delaySeconds);
        _buy(token, msg.value, minTokensOut, true);
    }

    function _createBagworkLaunch(
        string calldata name_,
        string calldata symbol_,
        uint16 bigRedBuybackBps,
        uint256 bigRedAutoTriggerMcap,
        uint16 taxBps,
        uint32 delaySeconds
    ) internal returns (address token) {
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
        // for the same reason _createLaunchSplit verifies it.
        //
        // `<` rather than `!=`, unlike Gold: this contract is counterparty #1
        // on a Bagwork token and the mint to it is untaxed, so the balance is
        // TOTAL_SUPPLY here — but it is the accumulator's destination too, and
        // an equality check would make this launch the one place a future
        // credit to the venue turns a correct mint into a revert.
        if (IERC20(token).balanceOf(address(this)) < TOTAL_SUPPLY) revert TransferFailed();

        Market storage m = _openMarket(token, delaySeconds);
        isBagwork[token] = true;
        // The all-dev split, RECORDED rather than left at zero, so `splits(token)`
        // is a true record for every market and the pool's reader never meets
        // an unwritten slot: no team wallet, no holders share, no hour.
        splits[token] = LaunchSplit(address(0), 0, CREATOR_FEE_BPS, 0, NO_GOLD_HOUR);

        // A vault is attached only when the creator actually asked for one —
        // the same request shape and the same refusals as `_createLaunchSplit`.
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

    /// @notice Buy on the curve. Mirrors `buy` (lib.rs:202-367) including the
    ///         clamped-fill re-pricing at lib.rs:294-300.
    /// @param minTokensOut Slippage floor, checked against the CLAMPED fill.
    ///
    /// ⚠️ THE THIRD ARGUMENT IS RETIRED AND IGNORED. It used to name a
    /// per-trade referrer who took 10 bps; §1.6 moved that to a one-shot launch
    /// referral, and the fee-split pivot moved it again into the split itself:
    /// the partner is `splits[token].teamWallet`, named by the creator IN the
    /// create and paid `teamBps` of the leg. A per-trade field let any trader
    /// redirect the creator's money to a wallet the creator never chose, so
    /// whatever is passed here changes nothing.
    ///
    /// KEPT IN THE SIGNATURE RATHER THAN REMOVED. Dropping it changes the
    /// selector, and `buy(address,uint256,address)` is encoded by both
    /// ethereumjs harnesses and the client ABI literals; a short call hits the
    /// fallback and reverts with NO DATA, which surfaces as a bare failure with
    /// nothing to read (verify-curve-parity §7's own account of the
    /// delaySeconds break). The name is commented out because solc is right
    /// that it is unused — that unusedness is the point, and the ABI keeps the
    /// type and position. SigmaPool's slot is the same: it reads this curve's
    /// split by staticcall and honours nothing a swapper passes.
    ///
    /// ⚠️ `deadline` IS NEW (review 2026-11-01) AND CHANGES THE SELECTOR, from
    /// buy(address,uint256,address) to buy(address,uint256,address,uint256).
    /// A transaction held by a wallet or a sequencer used to execute whenever
    /// it landed; now it reverts `Expired` once block.timestamp > deadline.
    function buy(address token, uint256 minTokensOut, address, /* referrer */ uint256 deadline)
        external
        payable
        nonReentrant
        beforeDeadline(deadline)
    {
        _buy(token, msg.value, minTokensOut, false);
    }

    /// The body of `buy`, parameterised on the amount and on whether the opening
    /// snipe tax applies.
    ///
    /// ── WHY IT IS EXTRACTED AND NOT DUPLICATED ──
    /// `launchAndBuySplit` needs this exact arithmetic — the clamped-fill re-pricing, the
    /// tax-follows-the-charge correction, the conservation identity. A second copy is
    /// how those three diverge, and the middle one is a defect this file already had
    /// to fix once (see the comment inside the clamp). One body, two entry points.
    ///
    /// @param atCreate True ONLY inside `launchAndBuySplit` / `launchAndBuyBagwork`,
    ///        in the call that created the market: the creator's opening buy skips
    ///        the open gate (it is minted at the opening price even on a delayed
    ///        launch). The snipe-tax exemption is NOT this flag — it is
    ///        `_taxBpsFor`, keyed on msg.sender == m.creator, so it holds for the
    ///        creator's plain buy() too, and every other buyer in the same block
    ///        still faces the opening tier (tradingStartsAt is never backdated).
    function _buy(address token, uint256 quoteIn, uint256 minTokensOut, bool atCreate)
        internal
    {
        if (paused) revert Paused();
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated || m.finalized) revert NotActive();
        // ⚠️ THE CLOCK GATE, AND IT BINDS launchAndBuySplit TOO. E1 exempts the creator
        // from the snipe TAX, never from the open — a creator buying in the creation
        // block of a delayed launch is buying into a closed market, and the delay
        // would be advisory for exactly the party who set it. One gate, no special
        // case: test_LaunchAndBuyRespectsTheGate asserts the whole call reverts, which
        // atomically undoes the launch as well.
        // `atCreate` is true ONLY inside launchAndBuySplit / launchAndBuyBagwork,
        // i.e. in the very call that created this market, for its creator
        // (parity item 4). The creator's opening position is minted there, at
        // the opening price, whatever the delay: the create and the buy are one
        // call, so no transaction can be ordered between them. Every other
        // buyer — and the creator's own later buys — still faces the gate.
        if (!atCreate && block.timestamp < m.tradingStartsAt) revert TradingNotOpen();
        if (quoteIn < minBuyQuote) revert TradeTooSmall();
        // Fold the pre-trade price into the TWAP before anything moves it.
        _twapAccumulate(token, m);

        // Snipe tax first, off the gross. It is a tax on entering early, so it
        // must not be discounted by the trade fee that follows it.
        // Anchored to the OPEN, not to creation. See Market.tradingStartsAt: with the
        // old createdAt anchor, any delay >= SNIPE_TAX_WINDOW meant trading opened
        // after the tax had already decayed to zero. The gate above guarantees
        // block.timestamp >= tradingStartsAt here, so this cannot underflow.
        // ⚠️ THE CREATOR IS EXEMPT ON EVERY BUY IN THE WINDOW (parity item 1),
        // not only inside launch-and-buy: plain buy(), a delayed open, a
        // Bagwork launch. Mirrors Solana curve.rs `snipe_fee_bps_for`.
        uint16 taxBps = _taxBpsFor(m, msg.sender);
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
        // Solana's order (curve.rs `check_buy_floor`): nothing delivered →
        // InsufficientCurveTokens, then a zero floor → MinTokensOutZero, then the
        // fill against the floor → SlippageExceeded (below, on what arrives).
        if (minTokensOut == 0) revert MinTokensOutZero();
        // The slippage floor is checked BELOW, on what the buyer receives.

        // Gold, inside the hour: the HOLDERS share of the creator leg comes
        // back to the buyer with the clamp refund. The curve still received
        // `quoteForCurve` computed from the FULL fee, so the fill is identical
        // to any other buy; only what the buyer keeps changes. Zero for a
        // market with no holders share and outside the hour.
        uint256 goldRefund = _routeFee(m, fee, snipeTax);

        m.virtualQuote += quoteForCurve;
        m.virtualToken -= tokensOut;
        m.realQuoteReserves += quoteForCurve;
        m.realTokenReserves -= tokensOut;
        // Reset the stall clock. sweepStalledReserve measures staleness, not
        // age, so every trade has to push it forward or a live market
        // eventually looks abandoned.
        m.lastActivityAt = uint64(block.timestamp);

        // ── THE FLOOR IS ON WHAT ARRIVES (review #13) ──
        // A Bagwork token taxes the curve -> buyer transfer, so `tokensOut`
        // overstated the fill by up to 3% and a buyer whose floor was the exact
        // quote landed 3% under it. Measure the buyer's balance across the
        // transfer and hold the floor against that. Plain and Gold tokens
        // deliver `tokensOut` exactly, so nothing changes for them.
        uint256 held = IERC20(token).balanceOf(msg.sender);
        if (!IERC20(token).transfer(msg.sender, tokensOut)) revert TransferFailed();
        if (IERC20(token).balanceOf(msg.sender) - held < minTokensOut) revert SlippageExceeded();
        if (refund + goldRefund > 0) _send(msg.sender, refund + goldRefund);

        // quoteAmount and feePaid are what the buyer was CHARGED, net of a
        // waived holders share, so quoteAmount − feePaid is still exactly what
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
    /// see there for why the partner lives in the split and why the selector
    /// is kept. Retiring it on `buy` alone would have been worse than retiring
    /// it nowhere: the two paths share `_routeFee`, and one of them still
    /// claiming to honour a per-trade referrer is how a caller learns the
    /// wrong rule from the ABI.
    ///
    /// ⚠️ SELLS IGNORE `paused` (review 2026-11-01). Pause stops NEW risk
    /// entering — creates and buys — and never traps holders: it used to gate
    /// this function too, with no expiry, so one key could freeze every exit
    /// on every bonding market indefinitely. The AMM has no pause at all, so
    /// after this change no venue can hold a holder's exit hostage.
    ///
    /// ⚠️ `deadline` IS NEW and changes the selector to
    /// sell(address,uint256,uint256,address,uint256).
    function sell(
        address token,
        uint256 tokensIn,
        uint256 minQuoteOut,
        address, /* referrer */
        uint256 deadline
    ) external nonReentrant beforeDeadline(deadline) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (m.graduated || m.finalized) revert NotActive();
        // LOCKED AT SELLOUT (review #8, mirrors the Solana L-4 fix). Once the
        // curve has sold its last token the market waits only for graduate();
        // a sell here would re-open the curve and let anyone keep a market
        // from ever reaching the sellout graduation now requires.
        if (m.realTokenReserves == 0) revert NotActive();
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
        // TWAP first, so a Bagwork wall valuation inside the transfer below
        // reads an average whose newest second is already closed.
        _twapAccumulate(token, m);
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
        // A sell worth nothing is refused rather than absorbed: the seller's
        // tokens would vanish into the reserve for 0 wei.
        if (quoteOutGross == 0) revert TradeTooSmall();
        uint256 fee = feeCut(quoteOutGross, TRADE_FEE_BPS);
        uint256 quoteOut = quoteOutGross - fee;
        if (quoteOut < minQuoteOut) revert SlippageExceeded();

        // Gold, inside the hour: the seller is paid the HOLDERS share together
        // with the net quote — it was taken out of THEIR gross, and in the hour
        // nobody keeps it. The slippage floor above was checked on the net
        // figure, so the waiver can only ever pay more than was promised.
        uint256 goldRefund = _routeFee(m, fee, 0);

        m.virtualToken += received;
        m.virtualQuote -= quoteOutGross;
        m.realQuoteReserves -= quoteOutGross;
        m.realTokenReserves += received;
        // Reset the stall clock — but ONLY for a sell at least the size of the
        // minimum buy (review #7, mirrors the Solana L-3 fix). A 1-base-unit
        // sell for 0 wei used to stamp it, so anyone could keep a dead market
        // "alive" for gas every 89 days and hold its LP / protocol / snipe-tax
        // reserves out of sweepStalledReserve forever.
        if (quoteOutGross >= minBuyQuote) m.lastActivityAt = uint64(block.timestamp);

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
        // ⚠️ AT SELLOUT, NOT AT THE QUOTE THRESHOLD (review #8, the Solana L-4
        // choice). Graduating on `realQuoteReserves >= graduationQuote` fired
        // up to ~13,043 tokens before the curve emptied, and _migrateInto moves
        // only lpReservedTokens — so those tokens stayed in this contract with
        // no function able to move them. The sellout raise is the 85/30 point
        // (>= graduationQuote by construction of the curve shape), the last
        // buy is clamped and re-priced, and sell() locks at sellout, so this
        // cannot be raced.
        if (m.realTokenReserves != 0) revert NotGraduatable();

        uint256 raised = m.realQuoteReserves;
        uint256 gradFee = feeCut(raised, marketGraduationFeeBps[token]);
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
    ///
    /// ⚠️ IT NO LONGER TAKES A POOL (review 2026-11-01). It accepted any
    /// address that had code, answered seed() and returned true from
    /// seeded() — which a 20-line contract does — so the authority key alone
    /// stood between the whole raise and an attacker's "pool". It now deploys
    /// the pool through `poolFactory`, exactly as migrateStalled does, so a
    /// wrong destination is not expressible. Selector changed to
    /// migrate(address). Returns the pool it deployed (also on Market.pool).
    function migrate(address token) external nonReentrant onlyAuthority returns (address pool) {
        pool = _deployPool(token);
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
        _migrateInto(token, _deployPool(token));
    }

    /// @dev The ONE way a pool comes into existence for a market: the
    ///      immutable factory, with this contract as launchpad and the live
    ///      treasury. Both migrate paths use it.
    function _deployPool(address token) private returns (address) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        if (!m.graduated) revert NotGraduatable();
        if (m.migrated) revert AlreadyGraduated();
        return ISigmaPoolFactory(poolFactory).create(address(this), token, m.creator, treasury);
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

        // GOLD (a launch with a holders share): two introductions, BEFORE
        // anything moves. The token must know the pool is a venue before the
        // LP allocation lands there, or that allocation would enter
        // eligibility and the pool would be owed reflections it can never
        // claim. And the pool must know its Gold token before its first swap,
        // because its splitter credits the holders share to `goldToken` — told
        // here, pre-seed and one-shot, so a pool handed in by the authority
        // that is not a SigmaPool fails atomically with the raise still on the
        // curve. The DEV share's recipient travels separately, in seed() below.
        if (splits[token].holdersBps > 0) {
            ISigmaGoldLaunch(token).setPool(pool);
            ISigmaPool(pool).setGoldToken(token);
        }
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
        // Hand over the DEV share's recipient with the assets. If the market
        // has a Big Red vault, the redirect must survive graduation — the pool
        // has no other way to learn it, and an operator flag was defeating an
        // on-chain immutable with a CLI typo. The team wallet and the holders
        // share are NOT handed over: the pool reads `splits(token)` from this
        // contract on every swap, so one record serves both venues.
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
        // A SOLD-OUT market is not stalled, it is graduatable (anyone may call
        // graduate()); its held legs belong to the pool seed.
        if (m.realTokenReserves == 0) revert NotStalled();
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

    /// @notice Withdraw the CALLER's accrued fees to another address (review
    ///         #12/#13). A team wallet, creator or vault that is a contract
    ///         unable to receive ETH could only ever call claim() and revert,
    ///         stranding its balance forever. Only the owner of the balance
    ///         can move it; `to` is just where it goes.
    function claimTo(address payable to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        _send(to, amount);
        emit Claimed(msg.sender, amount);
    }

    // ── Authority ───────────────────────────────────────────────────────────

    // ── Timelock (review 2026-11-01) ──
    // Sensitive admin ops — treasury, graduation fee, authority hand-over,
    // re-pointing the Bagwork factory — are `onlyTimelock`: callable only by
    // this contract itself, which happens only inside `executeAdmin`, at least
    // TIMELOCK_DELAY after the exact calldata was queued with `scheduleAdmin`.
    // The authority is expected to be a Safe multisig (see
    // docs in evm-fixes-summary / deploy-launchpad.ts); the delay is enforced
    // here so it holds whatever the authority is. Routine and emergency ops
    // stay immediate: setPaused (which can no longer trap exits),
    // migrate (which can no longer choose a destination), syncPoolTreasury
    // (which can only push the CURRENT treasury), and the one-shot
    // setGoldFactory / first setBagworkConfig used at bring-up.

    /// @notice Queue an admin call. `data` is the full calldata of one of the
    ///         timelocked functions. Returns its id, keccak256(data).
    function scheduleAdmin(bytes calldata data) external onlyAuthority returns (bytes32 id) {
        if (data.length < 4) revert TimelockOpNotAllowed();
        bytes4 sel = bytes4(data[:4]);
        if (
            sel != this.setConfig.selector && sel != this.transferAuthority.selector
                && sel != this.setBagworkConfig.selector
        ) revert TimelockOpNotAllowed();
        id = keccak256(data);
        // A live entry cannot be re-queued (that would reset its clock); an
        // EXPIRED one can, so a lapsed op does not need a cancel first.
        uint256 queued = timelockEta[id];
        if (queued != 0 && block.timestamp <= queued + TIMELOCK_GRACE_PERIOD) revert AlreadySet();
        uint256 eta = block.timestamp + TIMELOCK_DELAY;
        timelockEta[id] = eta;
        emit AdminScheduled(id, data, eta);
    }

    /// @notice Run a queued admin call once its delay has passed.
    function executeAdmin(bytes calldata data) external onlyAuthority {
        bytes32 id = keccak256(data);
        uint256 eta = timelockEta[id];
        if (eta == 0) revert TimelockNotQueued();
        if (block.timestamp < eta) revert TimelockNotReady();
        if (block.timestamp > eta + TIMELOCK_GRACE_PERIOD) revert TimelockExpired();
        delete timelockEta[id];
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) {
            // memory-safe: only reads `ret`. Unannotated assembly turns off
            // via_ir's stack-to-memory mover and the 18-word `markets` getter
            // then fails with stack-too-deep.
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        emit AdminExecuted(id, data);
    }

    /// @notice Drop a queued admin call.
    function cancelAdmin(bytes32 id) external onlyAuthority {
        if (timelockEta[id] == 0) revert TimelockNotQueued();
        delete timelockEta[id];
        emit AdminCancelled(id);
    }

    /// @notice Treasury and graduation fee. TIMELOCKED. The fee is capped at
    ///         MAX_GRADUATION_FEE_BPS and reaches only markets created after
    ///         it (see marketGraduationFeeBps).
    ///
    /// ⚠️ SIGNATURE CHANGED from setConfig(address,uint16,bool): pause is its
    /// own immediate call now, so an emergency never waits 48h.
    function setConfig(address treasury_, uint16 graduationFeeBps_) external onlyTimelock {
        if (treasury_ == address(0)) revert ZeroAddress();
        if (graduationFeeBps_ > MAX_GRADUATION_FEE_BPS) revert FeeTooHigh();
        treasury = treasury_;
        graduationFeeBps = graduationFeeBps_;
        emit ConfigUpdated(treasury_, graduationFeeBps_, paused);
    }

    /// @notice Emergency stop for creates and buys. IMMEDIATE, and cannot
    ///         trap anyone: sells, claims, graduation and migration ignore it.
    function setPaused(bool paused_) external onlyAuthority {
        paused = paused_;
        emit PausedSet(paused_);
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

    /// @notice Step 1 of 2, TIMELOCKED: propose the next authority. It takes
    ///         effect only when `next` calls `acceptAuthority` — a typo can no
    ///         longer hand the contract to an address nobody controls.
    function transferAuthority(address next) external onlyTimelock {
        if (next == address(0)) revert ZeroAddress();
        pendingAuthority = next;
        emit AuthorityProposed(next);
    }

    /// @notice Step 2 of 2: the proposed authority takes over.
    function acceptAuthority() external {
        if (msg.sender != pendingAuthority || msg.sender == address(0)) revert NotPendingAuthority();
        emit AuthorityTransferred(authority, msg.sender);
        authority = msg.sender;
        pendingAuthority = address(0);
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
    ///
    /// ⚠️ FIRST WRITE IMMEDIATE, RE-POINTS TIMELOCKED (review 2026-11-01). The
    /// bring-up binding needs no wait; every later re-point decides the code
    /// of future launches and so goes through scheduleAdmin/executeAdmin.
    function setBagworkConfig(address bagworkFactory_) external {
        if (bagworkFactory == address(0) ? msg.sender != authority : msg.sender != address(this)) {
            revert NotTimelock();
        }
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
        return _quoteBuy(token, quoteIn, address(0));
    }

    /// @notice `quoteBuy` for a NAMED buyer: the market's creator is quoted
    ///         with the snipe tax at zero, exactly as `_buy` will charge them
    ///         (parity item 1c, mirrors the Solana client's creator-aware
    ///         `quoteBuyFill`). Any other address returns what quoteBuy does.
    function quoteBuyFor(address token, uint256 quoteIn, address buyer)
        external
        view
        returns (uint256 tokensOut, uint256 fee, uint256 snipeTax, uint256 refund)
    {
        return _quoteBuy(token, quoteIn, buyer);
    }

    function _quoteBuy(address token, uint256 quoteIn, address buyer)
        private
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
        uint16 taxBps = _taxBpsFor(m, buyer);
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
        // holders share comes back as refund, and the fee the buyer keeps
        // paying is the rest. Applied AFTER the clamp so it is cut from the fee
        // that will actually be charged. Zero on every other market.
        uint256 waived = _goldWaived(token, fee);
        fee -= waived;
        refund += waived;
        // NET of a Bagwork token's transfer tax: what the buyer will RECEIVE,
        // which is what buy() now holds the slippage floor against.
        tokensOut -= _bagworkTax(token, tokensOut);
    }

    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        // Priced on what the curve will RECEIVE (net of a Bagwork tax) and
        // clamped exactly as sell() clamps, so the preview is the trade.
        uint256 gross = sellQuoteOut(m.virtualQuote, m.virtualToken, tokensIn - _bagworkTax(token, tokensIn));
        if (gross > m.realQuoteReserves) gross = m.realQuoteReserves;
        fee = feeCut(gross, TRADE_FEE_BPS);
        quoteOut = gross - fee;
        // Mirror of sell(): the waived holders share is paid out with the net quote.
        uint256 waived = _goldWaived(token, fee);
        fee -= waived;
        quoteOut += waived;
    }

    /// @notice Time-weighted average price of `token` on the curve: wei of
    ///         quote per base unit, x PRICE_SCALE, averaged over the last one
    ///         to two TWAP_PERIODs (or since creation, if younger).
    ///
    /// ⚠️ THIS, NOT `curveSpot`, IS WHAT A BAGWORK TOKEN VALUES BAGS AT
    /// (review 2026-11-01, EVM-3). Spot could be pushed down in the same block
    /// by a second wallet so a whale's bag read "under the 0.5 ETH floor" and
    /// escaped the 20%/24h wall. A price moved inside the current second has
    /// zero weight here, and moving the average needs the price HELD for a
    /// meaningful part of the window against every arbitrageur.
    function twapPrice(address token) public view returns (uint256) {
        Market storage m = markets[token];
        if (m.token == address(0)) revert UnknownMarket();
        Twap storage t = _twap[token];
        uint256 cum = t.cumulative + _spotPrice(m) * (block.timestamp - t.lastUpdate);
        // The NEWEST checkpoint at least TWAP_PERIOD old, so the window is
        // [30 min, ~60 min] while the market trades and never stretches back
        // over a long-stale history when it goes quiet (a quiet market's
        // price since its last checkpoint is its spot, held).
        PriceObs memory ref =
            (block.timestamp - t.newer.timestamp >= TWAP_PERIOD || t.older.timestamp == 0) ? t.newer : t.older;
        if (block.timestamp <= ref.timestamp) return t.openPrice;
        return (cum - ref.cumulative) / (block.timestamp - ref.timestamp);
    }

    // ── Internals ───────────────────────────────────────────────────────────

    function _spotPrice(Market storage m) private view returns (uint256) {
        return (m.virtualQuote * PRICE_SCALE) / m.virtualToken;
    }

    /// @dev Fold the price that has held since the last update into the
    ///      cumulative, and roll the checkpoints once TWAP_PERIOD has passed.
    ///      Called BEFORE a trade moves the reserves.
    function _twapAccumulate(address token, Market storage m) private {
        Twap storage t = _twap[token];
        uint64 nowTs = uint64(block.timestamp);
        uint64 dt = nowTs - t.lastUpdate;
        if (dt > 0) {
            t.cumulative += _spotPrice(m) * dt;
            t.lastUpdate = nowTs;
        }
        if (nowTs - t.newer.timestamp >= TWAP_PERIOD) {
            t.older = t.newer;
            t.newer = PriceObs(t.cumulative, nowTs);
        }
    }

    /// @dev A Bagwork token's transfer tax on `amount` (the token's own floor
    ///      formula, SigmaBagworkToken._update), zero for every other kind.
    function _bagworkTax(address token, uint256 amount) private view returns (uint256) {
        if (!isBagwork[token]) return 0;
        return (amount * ISigmaBagworkToken(token).taxBps()) / BPS_DENOMINATOR;
    }


    /// @dev The HOLDERS share a Gold market's hour waives on a fee of `fee`, or
    ///      zero: no holders share, or outside the hour. ONE definition with
    ///      THREE readers — _routeFee, quoteBuy, quoteSell — so the figure the
    ///      UI shows and the figure the trade returns cannot drift.
    ///
    ///      ⚠️ THE HOLDERS CUT ONLY, NOT THE WHOLE LEG (O4, 2026-10-11). This
    ///      waived the whole 70 — "nobody is paid" — which under a split would
    ///      have taken the partner's locked share away one hour a day. The
    ///      hour is Gold's promise to the trader about what GOLD receives: the
    ///      team wallet and the dev are paid inside it exactly as outside, and
    ///      the trader's discount is `holdersBps` of the leg — 0 when the
    ///      launch has no holders share. The same two-step floor as _routeFee
    ///      (`leg = fee × 70 / 130`, then `leg × holdersBps / 70` through
    ///      _shareOfLeg), so the refund equals the cut to the wei and the
    ///      treasury remainder inside the hour is exactly what it is outside.
    ///
    ///      The hour is read from the token so the curve and the pool apply
    ///      one rule, written once (SigmaGoldToken.isGoldHourAt).
    function _goldWaived(address token, uint256 fee) private view returns (uint256) {
        uint16 holdersBps = splits[token].holdersBps;
        if (holdersBps == 0 || fee == 0) return 0;
        if (!ISigmaGoldLaunch(token).isGoldHour()) return 0;
        return _shareOfLeg((fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS, holdersBps);
    }

    /// @dev `share` bps of a creator leg already cut from the fee — the ONE
    ///      formula every split cut is computed by, here and in SigmaPool, so
    ///      a share can never be a different number on two venues or in two
    ///      readers of this file.
    function _shareOfLeg(uint256 creatorLeg, uint16 share) private pure returns (uint256) {
        return (creatorLeg * share) / CREATOR_FEE_BPS;
    }

    /// @dev Splits the trade fee into its legs and credits them. The creator
    ///      leg is credited in the QUOTE ASSET, never the launched token — a
    ///      creator's earnings must not be denominated in the thing whose price
    ///      they control — and is divided by the market's split: team, holders,
    ///      dev, the dev share taking the leg's rounding dust (T1).
    /// @return goldRefund The holders share a Gold market's hour waived, owed
    ///         back to the trader by the caller, in the same call. Zero on a
    ///         market with no holders share and outside the hour.
    function _routeFee(Market storage m, uint256 fee, uint256 snipeTax)
        private
        returns (uint256 goldRefund)
    {
        if (fee > 0) {
            // Derive legs from the total so rounding dust cannot strand value:
            // the creator leg and lp are computed, treasury takes the
            // remainder. Sigma's 40 is a function of the fee alone — nothing
            // below this line can move it (spec §0.1).
            uint256 creatorLeg = (fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS;
            uint256 lpCut = (fee * LP_FEE_BPS) / TRADE_FEE_BPS;
            uint256 treasuryCut = fee - creatorLeg - lpCut;
            // THE SPLIT, READ FROM STORAGE, never from a caller's argument, so
            // no trade can redirect any part of the leg to a wallet the creator
            // did not choose — the defect the retired per-trade `referrer` had
            // by construction. Team and holders are floored shares of the leg;
            // the dev share is the remainder, so the three sum to the leg to
            // the wei and the dust lands with the creator.
            LaunchSplit storage s = splits[m.token];
            uint256 teamCut = _shareOfLeg(creatorLeg, s.teamBps);
            uint256 holdersCut = _shareOfLeg(creatorLeg, s.holdersBps);
            uint256 devCut = creatorLeg - teamCut - holdersCut;
            // ONLY the creator leg is paid during bonding, and all three of its
            // shares are paid LIVE — a partner on a launch that never graduates
            // would otherwise never be paid at all, and most launches never
            // graduate. Pull, never push: a wallet's or a token's receive() in
            // the trade path would be a second contract every buy depends on.
            //
            // TEAM: the partner's share, to the wallet the creator locked in.
            if (teamCut > 0) {
                claimable[s.teamWallet] += teamCut;
            }
            // HOLDERS: to the token itself, which reflects it (it pulls
            // claimable[token] through its own pull()) — or, inside the
            // creator's hour, WAIVED: it goes back to the trader as
            // `goldRefund` and nobody receives it. `goldRefund` IS this cut by
            // construction (see _goldWaived), so skipping the credit gives the
            // trader back exactly what was cut and no more; team, dev, lp and
            // the treasury's own 40 are untouched by the hour.
            goldRefund = _goldWaived(m.token, fee);
            if (goldRefund == 0 && holdersCut > 0) {
                claimable[m.token] += holdersCut;
            }
            // DEV: the creator's own share — redirected to the Big Red vault
            // when one is attached (O3: the vault takes the dev share ONLY).
            // Reading the market's own field rather than a parameter means no
            // call site can route it anywhere else.
            if (devCut > 0) {
                claimable[m.bigRed == address(0) ? m.creator : m.bigRed] += devCut;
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
