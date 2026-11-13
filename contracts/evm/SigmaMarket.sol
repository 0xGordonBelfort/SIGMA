// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {
    ISigmaBigRedFactory,
    ISigmaPoolFactory,
    ISigmaPool,
    ISigmaGoldFactory,
    ISigmaGoldLaunch,
    ISigmaBagworkFactory,
    ISigmaBagworkToken,
    ISigmaLaunchTokenFactory
} from "./SigmaLaunchInterfaces.sol";
import {SigmaFeeSplit} from "./SigmaFeeSplit.sol";
import {SigmaCurveMath} from "./SigmaCurveMath.sol";
import {SigmaQuoteTransfer} from "./SigmaQuoteTransfer.sol";

/// What a market reads LIVE from the factory that registered it: the global
/// pause (creates and buys only), the treasury (where Sigma's legs are
/// credited), and the authority (who may run the normal migrate).
interface ISigmaLaunchFactoryLive {
    function paused() external view returns (bool);
    function treasury() external view returns (address);
    function authority() external view returns (address);
}

/// @title SigmaMarket
/// @notice ONE bonding-curve market for ONE token, deployed per launch by
///         SigmaLaunchFactory through SigmaMarketDeployer (CREATE2) — the
///         Pons shape, which escapes the EIP-170 cap the shared
///         SigmaBondingCurve was pressed against (22,580 of 24,576 B).
///
/// ============================================================================
/// SAME MECHANICS AS THE SHARED CURVE, AND AS SOLANA v3
/// ============================================================================
/// Every number and every rule is the shared curve's, through the SAME inlined
/// libraries: SigmaFeeSplit (130 = 70 creator leg / 20 LP / 40 Sigma, the leg
/// divided team / dev / holders, dust to the dev), SigmaCurveMath (the 85/30
/// constant product over virtual reserves, the snipe tax — 99% halving each
/// step, zero at the window — and the clamped-fill pricing). Graduation is at
/// SELLOUT, so the raise is always initVirtualQuote × 85/30 (founder
/// 2026-11-06: the threshold stays that fixed ratio). The token's whole supply
/// is minted to this contract by a token that has no mint function — the EVM
/// form of Solana's revoked mint authority.
///
/// ── WHAT IS DIFFERENT, AND WHY ──
/// · Configuration is IMMUTABLE. The split, the curve's opening reserve, the
///   minimum buy, the graduation fee, the snipe step and the open time are
///   compiled into this contract's bytecode at deploy. There is no setter and
///   no admin key over any of them: "locked forever" is structural.
/// · The ABI the siblings read is KEPT, keyed by token: `markets(token)` (the
///   18-tuple), `splits(token)` (5 words, read by SigmaPool by staticcall),
///   `claimable` / `claim` (Gold, Big Red), `twapPrice(token)` (Bagwork), and
///   `buy` / `sell(token, …)`. Every keyed entry point REVERTS UnknownMarket on
///   any key but this market's own token, so a look-alike query cannot read
///   another market's data back.
/// · Three things are read LIVE from the factory (ISigmaLaunchFactoryLive):
///   the pause, the treasury, the authority. Nothing else about a live market
///   can be changed by anyone.
///
/// ── THE DELAY (founder 2026-11-06, decision item 6) ──
/// Before `tradingStartsAt` NOTHING trades — buy and sell, for everyone, the
/// creator included — with ONE exception by call shape: `openingBuy`, the
/// creator's buy bundled inside the create transaction. It is callable only by
/// the factory, only once, and only in the block the market was created in,
/// so no transaction can be ordered between the create and that buy. Any
/// separate buy transaction during the delay is refused, the creator's too.
/// Solana's twin is lib.rs `is_bundled_creator_first_buy`.
///
/// ── PAYOUTS ARE PULL ──
/// Creator, team, holders (the Gold token), Big Red and treasury balances
/// accrue in `claimable` and are withdrawn by their owner, exactly as on the
/// shared curve.
contract SigmaMarket {
    // ── Errors (the shared curve's names, so selectors match) ──────────────
    error Paused();
    error NotAuthority();
    error NotActive();
    error UnknownMarket();
    error TradeTooSmall();
    error TradingNotOpen();
    error DelayTooLong();
    error SlippageExceeded();
    error MinTokensOutZero();
    error InsufficientCurveTokens();
    error NotGraduatable();
    error AlreadyGraduated();
    error FeeTooHigh();
    error ZeroAddress();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();
    error NotStalled();
    error Expired();
    error AlreadySet();
    /// @notice `openingBuy` was called by something other than the factory,
    ///         twice, or outside the block the market was created in.
    error NotOpeningBuy();
    /// @notice The token kind disagrees with the split: Gold iff a holders
    ///         share, and Bagwork only with the all-dev split it records.
    error KindMismatch();
    /// @notice The call's quote does not match this market's: the native
    ///         `buy` on an ERC-20 market, `buyWithQuote` on a native one, or
    ///         ETH sent where the quote is an ERC-20 (or a value mismatch).
    error QuoteMismatch();
    /// @notice An ERC-20 quote market asked for something that is native-only:
    ///         Gold (holders share — its reflections are paid in ETH) or
    ///         Bagwork (its floor is in ETH). Fail closed, never routed around.
    ///         Big Red and migration work on every quote (the quote-generic
    ///         SigmaBigRed and SigmaPool).
    error QuoteUnsupported();

    // Not public: the factory publishes the shared constants, and every
    // getter here is deposited once per launch.
    uint32 internal constant MAX_LAUNCH_DELAY = 24 hours;
    uint32 internal constant STALL_PERIOD = 90 days;
    uint32 internal constant TWAP_PERIOD = 30 minutes;
    /// The price scale at 18 quote decimals. A market's own scale is
    /// `priceScale = PRICE_SCALE × 10^(18 − quoteDecimals)`, exactly 1e18 for
    /// native ETH, so a 6-decimal quote's spot is not truncated.
    uint256 internal constant PRICE_SCALE = 1e18;

    uint8 internal constant KIND_PLAIN = 0; // SigmaLaunchToken (holdersBps == 0)
    uint8 internal constant KIND_GOLD = 1; //  SigmaGoldToken   (holdersBps  > 0)
    uint8 internal constant KIND_BAGWORK = 2; // SigmaBagworkToken (all-dev split)

    /// Everything a market is built from. Assembled and validated by the
    /// factory; the constructor re-checks the split and the delay itself, so a
    /// market can never exist with a split the rules refuse.
    struct Init {
        address factory;
        address creator;
        string name;
        string symbol;
        uint8 kind;
        // the split of the 70 bps creator leg
        address teamWallet;
        uint16 teamBps;
        uint16 devBps;
        uint16 holdersBps;
        uint8 hourUtc;
        // Big Red: the DEV share's redirect (0 = none)
        uint16 bigRedBuybackBps;
        uint256 bigRedAutoTriggerMcap;
        uint16 bagworkTaxBps;
        uint32 delaySeconds;
        // the curve, snapshotted from the factory at create
        uint256 initVirtualQuote;
        uint256 minBuyQuote;
        uint16 graduationFeeBps;
        bool snipeTaxToLp;
        // the quote: address(0) = native ETH (decimals 18); otherwise an
        // ERC-20 from the factory's approved-quote registry, snapshotted
        uint8 quoteDecimals;
        address quote;
        // sibling factories, snapshotted from the factory at create
        address tokenFactory;
        address goldFactory;
        address bagworkFactory;
        address bigRedFactory;
        address poolFactory;
    }

    // ── Immutable configuration ─────────────────────────────────────────────
    address public immutable factory;
    address public immutable token;
    address public immutable creator;
    /// The Big Red vault taking the DEV share, or address(0).
    address public immutable bigRed;
    address internal immutable poolFactory;
    uint256 public immutable initVirtualQuote;
    uint256 public immutable minBuyQuote;
    uint32 public immutable snipeTaxStep;
    bool internal immutable snipeTaxToLp;
    uint16 public immutable graduationFeeBps;
    uint64 internal immutable createdAt;
    /// The open, and the snipe-tax epoch. Rounded UP to a whole snipe step.
    uint64 public immutable tradingStartsAt;
    uint8 public immutable kind;
    /// The quote asset: address(0) = native ETH, else the approved ERC-20.
    address public immutable quote;
    /// Spot and TWAP scale: 1e18 × 10^(18 − quote decimals).
    uint256 public immutable priceScale;
    address private immutable _teamWallet;
    uint16 private immutable _teamBps;
    uint16 private immutable _devBps;
    uint16 private immutable _holdersBps;
    uint8 private immutable _hourUtc;

    // ── Mutable curve state ─────────────────────────────────────────────────
    // Read through `markets(token)`: a public getter per field would be
    // deposited again with every launch.
    uint256 internal virtualQuote;
    uint256 internal virtualToken;
    uint256 internal realQuoteReserves;
    uint256 internal realTokenReserves;
    uint256 internal lpFeeReserve;
    uint256 internal protocolFeeReserve;
    uint256 internal lpReservedQuote;
    uint64 internal lastActivityAt;
    bool internal graduated;
    bool internal migrated;
    bool public openingBuyDone;
    address internal pool;

    struct PriceObs {
        uint256 cumulative;
        uint64 timestamp;
    }

    uint256 private _twapCumulative;
    uint64 private _twapLastUpdate;
    PriceObs private _twapOlder;
    PriceObs private _twapNewer;
    uint256 private _openPrice;

    /// @notice Pull-payment balances, in the quote's smallest unit.
    mapping(address => uint256) public claimable;

    uint256 private _lock;

    // ── Events (the shared curve's, so one indexer shape reads both) ────────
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

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier beforeDeadline(uint256 deadline) {
        if (block.timestamp > deadline) revert Expired();
        _;
    }

    /// @dev Every keyed entry point names THIS market's token or nothing.
    modifier onlyToken(address t) {
        if (t != token) revert UnknownMarket();
        _;
    }

    /// Deploys the token (the whole fixed supply lands HERE), wires the Big
    /// Red vault and the Gold / Bagwork introductions to this market, and
    /// opens the curve. Every binding that keys on `msg.sender` is made from
    /// this constructor, so it binds to the market and not to the factory.
    constructor(Init memory p) {
        if (p.factory == address(0) || p.creator == address(0) || p.poolFactory == address(0)) revert ZeroAddress();
        if (p.delaySeconds > MAX_LAUNCH_DELAY) revert DelayTooLong();
        // The split rules, the shared copy (same errors, same order).
        SigmaFeeSplit.checkSplit(
            p.teamWallet, p.teamBps, p.devBps, p.holdersBps, p.hourUtc, p.creator, p.bigRedBuybackBps
        );
        // The kind follows the split: Gold iff a holders share; Bagwork only
        // with the all-dev split it records (its holders' reward is the
        // token's own tax).
        if (p.kind == KIND_BAGWORK ? (p.teamBps != 0 || p.holdersBps != 0) : ((p.kind == KIND_GOLD) != (p.holdersBps > 0)))
        {
            revert KindMismatch();
        }
        if (p.bigRedBuybackBps > SigmaFeeSplit.BPS_DENOMINATOR) revert FeeTooHigh();
        // ERC-20 quotes: plain tokens only — Gold reflects in ETH and Bagwork's
        // floor is ETH (KindMismatch above already ties holders to Gold). Big
        // Red is quote-generic and allowed.
        if (p.quote != address(0) && p.kind != KIND_PLAIN) revert QuoteUnsupported();
        uint256 scale = PRICE_SCALE * 10 ** (18 - uint256(p.quote == address(0) ? 18 : p.quoteDecimals));

        uint256 supply = SigmaCurveMath.TOTAL_SUPPLY;
        address t;
        if (p.kind == KIND_BAGWORK) {
            if (p.bagworkFactory == address(0)) revert ZeroAddress();
            t = ISigmaBagworkFactory(p.bagworkFactory).create(p.name, p.symbol, supply, p.creator, p.bagworkTaxBps);
            // `<`, not `!=`: this market is the accumulator's destination too.
            if (IERC20(t).balanceOf(address(this)) < supply) revert TransferFailed();
        } else if (p.kind == KIND_GOLD) {
            if (p.goldFactory == address(0)) revert ZeroAddress();
            t = ISigmaGoldFactory(p.goldFactory).create(p.name, p.symbol, supply, p.creator, p.hourUtc);
            if (IERC20(t).balanceOf(address(this)) != supply) revert TransferFailed();
        } else {
            if (p.tokenFactory == address(0)) revert ZeroAddress();
            t = ISigmaLaunchTokenFactory(p.tokenFactory).create(p.name, p.symbol, supply, p.creator);
            if (IERC20(t).balanceOf(address(this)) != supply) revert TransferFailed();
        }

        address vault;
        if (p.bigRedBuybackBps > 0) {
            if (p.bigRedFactory == address(0)) revert ZeroAddress();
            vault = p.quote == address(0)
                ? ISigmaBigRedFactory(p.bigRedFactory).create(
                    p.creator, t, address(this), p.bigRedBuybackBps, p.bigRedAutoTriggerMcap
                )
                : ISigmaBigRedFactory(p.bigRedFactory).createWithQuote(
                    p.creator, t, address(this), p.bigRedBuybackBps, p.bigRedAutoTriggerMcap, p.quote
                );
            // The vault is a venue, not a holder — told before any trade.
            if (p.kind == KIND_GOLD) ISigmaGoldLaunch(t).setBigRed(vault);
            else if (p.kind == KIND_BAGWORK) ISigmaBagworkToken(t).setBigRed(vault);
        }

        factory = p.factory;
        token = t;
        creator = p.creator;
        bigRed = vault;
        poolFactory = p.poolFactory;
        initVirtualQuote = p.initVirtualQuote;
        minBuyQuote = p.minBuyQuote;
        snipeTaxToLp = p.snipeTaxToLp;
        graduationFeeBps = p.graduationFeeBps;
        kind = p.kind;
        quote = p.quote;
        priceScale = scale;
        _teamWallet = p.teamWallet;
        _teamBps = p.teamBps;
        _devBps = p.devBps;
        _holdersBps = p.holdersBps;
        _hourUtc = p.hourUtc;

        uint32 step = SigmaCurveMath.snipeStepFor(block.chainid);
        snipeTaxStep = step;
        uint64 nowTs = uint64(block.timestamp);
        createdAt = nowTs;
        // Rounded UP to a whole step, so the first tradable block is AT the
        // open (parity E1). A no-op where the step is 1.
        tradingStartsAt = nowTs + ((uint64(p.delaySeconds) + step - 1) / step) * step;

        virtualQuote = p.initVirtualQuote;
        virtualToken = SigmaCurveMath.INIT_VIRTUAL_TOKEN;
        realTokenReserves = SigmaCurveMath.CURVE_TOKENS;
        lastActivityAt = nowTs;
        _twapLastUpdate = nowTs;
        _twapNewer = PriceObs(0, nowTs);
        _openPrice = (p.initVirtualQuote * scale) / SigmaCurveMath.INIT_VIRTUAL_TOKEN;
        _lock = 1;
    }

    // ── Trading ─────────────────────────────────────────────────────────────

    /// @notice Buy on a NATIVE market with msg.value. Same selector as the
    ///         shared curve; the third argument (the retired per-trade
    ///         referrer) is ignored — the partner is the split's team wallet,
    ///         locked at create.
    function buy(address token_, uint256 minTokensOut, address, /* referrer */ uint256 deadline)
        external
        payable
        nonReentrant
        beforeDeadline(deadline)
        onlyToken(token_)
    {
        if (quote != address(0)) revert QuoteMismatch();
        _buy(msg.sender, msg.value, minTokensOut, false);
    }

    /// @notice Buy on an ERC-20 quote market: exactly `quoteIn` is pulled from
    ///         the caller (approve this market first), measured, then priced
    ///         by the same core as the native buy. Refunds are paid in the quote.
    function buyWithQuote(address token_, uint256 quoteIn, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        beforeDeadline(deadline)
        onlyToken(token_)
    {
        if (quote == address(0)) revert QuoteMismatch();
        SigmaQuoteTransfer.pullExact(quote, msg.sender, quoteIn);
        _buy(msg.sender, quoteIn, minTokensOut, false);
    }

    /// @notice THE CREATOR'S BUY BUNDLED INSIDE THE CREATE (decision item 6).
    ///         Factory-only, one-shot, and only in the creation block — the
    ///         one path that skips `tradingStartsAt`. The buyer is the
    ///         creator: tokens and any refund go to them, never to the factory,
    ///         and the creator's snipe-tax exemption applies as on every buy.
    ///         Native: msg.value must equal `quoteIn`. ERC-20: the factory has
    ///         already pulled the creator's quote and approved this market for
    ///         it; exactly `quoteIn` is pulled from the factory and measured.
    function openingBuy(uint256 quoteIn, uint256 minTokensOut) external payable nonReentrant {
        if (msg.sender != factory || openingBuyDone || block.timestamp != createdAt) revert NotOpeningBuy();
        openingBuyDone = true;
        if (quote == address(0)) {
            if (msg.value != quoteIn) revert QuoteMismatch();
        } else {
            if (msg.value != 0) revert QuoteMismatch();
            SigmaQuoteTransfer.pullExact(quote, msg.sender, quoteIn);
        }
        _buy(creator, quoteIn, minTokensOut, true);
    }

    /// @dev The body of both buys. `buyer` pays the tax rate, receives the
    ///      tokens and the refund, and is the Trade event's trader.
    function _buy(address buyer, uint256 quoteIn, uint256 minTokensOut, bool atCreate) private {
        if (ISigmaLaunchFactoryLive(factory).paused()) revert Paused();
        if (graduated) revert NotActive();
        if (!atCreate && block.timestamp < tradingStartsAt) revert TradingNotOpen();
        if (quoteIn < minBuyQuote) revert TradeTooSmall();
        _twapAccumulate();

        // Snipe tax off the gross, then the 1.30% fee, then the curve; a
        // clamped fill costs a clamped price and the tax follows the charge.
        //   quoteForCurve + fee + snipeTax + refund == quoteIn
        SigmaCurveMath.BuyFill memory f = SigmaCurveMath.priceBuy(
            virtualQuote, virtualToken, realTokenReserves, quoteIn, snipeTaxBpsFor(buyer)
        );
        if (f.tokensOut == 0) revert InsufficientCurveTokens();
        if (minTokensOut == 0) revert MinTokensOutZero();

        uint256 goldRefund = _routeFee(f.fee, f.snipeTax);

        virtualQuote += f.quoteForCurve;
        virtualToken -= f.tokensOut;
        realQuoteReserves += f.quoteForCurve;
        realTokenReserves -= f.tokensOut;
        lastActivityAt = uint64(block.timestamp);

        // The floor is on what ARRIVES (a Bagwork token taxes this transfer).
        uint256 held = IERC20(token).balanceOf(buyer);
        if (!IERC20(token).transfer(buyer, f.tokensOut)) revert TransferFailed();
        if (IERC20(token).balanceOf(buyer) - held < minTokensOut) revert SlippageExceeded();
        if (f.refund + goldRefund > 0) SigmaQuoteTransfer.push(quote, buyer, f.refund + goldRefund);

        emit Trade(
            token,
            buyer,
            true,
            f.quoteForCurve + f.fee - goldRefund,
            f.tokensOut,
            f.fee - goldRefund,
            f.snipeTax,
            virtualQuote,
            virtualToken,
            realQuoteReserves
        );
    }

    /// @notice Sell back to the curve. Ignores the pause (exits are never
    ///         trapped); gated by the open like every buy; locked at sellout.
    function sell(address token_, uint256 tokensIn, uint256 minQuoteOut, address, /* referrer */ uint256 deadline)
        external
        nonReentrant
        beforeDeadline(deadline)
        onlyToken(token_)
    {
        if (graduated) revert NotActive();
        if (realTokenReserves == 0) revert NotActive();
        if (block.timestamp < tradingStartsAt) revert TradingNotOpen();
        if (tokensIn == 0) revert TradeTooSmall();

        _twapAccumulate();
        // Measure what arrives, then price it (a Bagwork token's tax and its
        // wall act inside this transferFrom).
        uint256 held = IERC20(token).balanceOf(address(this));
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensIn)) revert TransferFailed();
        uint256 received = IERC20(token).balanceOf(address(this)) - held;
        if (received == 0) revert TradeTooSmall();

        uint256 quoteOutGross = SigmaCurveMath.sellQuoteOut(virtualQuote, virtualToken, received);
        if (quoteOutGross > realQuoteReserves) quoteOutGross = realQuoteReserves;
        if (quoteOutGross == 0) revert TradeTooSmall();
        uint256 fee = SigmaFeeSplit.feeCut(quoteOutGross, SigmaFeeSplit.TRADE_FEE_BPS);
        uint256 quoteOut = quoteOutGross - fee;
        if (quoteOut < minQuoteOut) revert SlippageExceeded();

        uint256 goldRefund = _routeFee(fee, 0);

        virtualToken += received;
        virtualQuote -= quoteOutGross;
        realQuoteReserves -= quoteOutGross;
        realTokenReserves += received;
        // Only a sell at least the size of the minimum buy resets the stall
        // clock (review #7), so dust cannot keep a dead market "alive".
        if (quoteOutGross >= minBuyQuote) lastActivityAt = uint64(block.timestamp);

        SigmaQuoteTransfer.push(quote, msg.sender, quoteOut + goldRefund);

        emit Trade(
            token,
            msg.sender,
            false,
            quoteOut + goldRefund,
            received,
            fee - goldRefund,
            0,
            virtualQuote,
            virtualToken,
            realQuoteReserves
        );
    }

    // ── Graduation and migration ────────────────────────────────────────────

    /// @notice Permissionless at SELLOUT (review #8, the Solana L-4 choice).
    function graduate(address token_) external nonReentrant onlyToken(token_) {
        if (graduated) revert AlreadyGraduated();
        if (realTokenReserves != 0) revert NotGraduatable();

        uint256 raised = realQuoteReserves;
        uint256 gradFee = SigmaFeeSplit.feeCut(raised, graduationFeeBps);
        uint256 heldProtocol = protocolFeeReserve;
        protocolFeeReserve = 0;
        if (gradFee + heldProtocol > 0) {
            claimable[ISigmaLaunchFactoryLive(factory).treasury()] += gradFee + heldProtocol;
        }
        uint256 lpQuote = raised - gradFee + lpFeeReserve;
        lpFeeReserve = 0;
        lpReservedQuote = lpQuote;
        realQuoteReserves = 0;
        graduated = true;

        emit Graduated(token, raised, lpQuote, SigmaCurveMath.LP_RESERVED_TOKENS);
    }

    /// @notice Seed the locked pool, deployed through the pool factory so a
    ///         wrong destination is not expressible. PERMISSIONLESS (founder
    ///         spec 2026-11-13: match pump.fun): anyone may call it once the
    ///         market has graduated; the caller chooses nothing. No pause check.
    function migrate(address token_) external nonReentrant onlyToken(token_) returns (address pool_) {
        pool_ = _deployPool();
        _migrateInto(pool_);
    }

    /// @notice Permissionless fallback once a graduated market has sat
    ///         un-migrated for STALL_PERIOD.
    function migrateStalled(address token_) external nonReentrant onlyToken(token_) {
        if (!graduated) revert NotGraduatable();
        if (migrated) revert AlreadyGraduated();
        if (block.timestamp < uint256(lastActivityAt) + STALL_PERIOD) revert NotStalled();
        _migrateInto(_deployPool());
    }

    function _deployPool() private returns (address) {
        if (!graduated) revert NotGraduatable();
        if (migrated) revert AlreadyGraduated();
        address treasury_ = ISigmaLaunchFactoryLive(factory).treasury();
        if (quote == address(0)) {
            return ISigmaPoolFactory(poolFactory).create(address(this), token, creator, treasury_);
        }
        return ISigmaPoolFactory(poolFactory).createWithQuote(address(this), token, creator, treasury_, quote);
    }

    function _migrateInto(address pool_) private {
        if (pool_ == address(0) || pool_.code.length == 0) revert ZeroAddress();
        if (lpReservedQuote == 0) revert NothingToClaim();

        uint256 lpQuote = lpReservedQuote;
        uint256 lpTokens = SigmaCurveMath.LP_RESERVED_TOKENS;
        lpReservedQuote = 0;
        migrated = true;
        pool = pool_;

        // The introductions, BEFORE anything moves (see SigmaBondingCurve).
        if (_holdersBps > 0) {
            ISigmaGoldLaunch(token).setPool(pool_);
            ISigmaPool(pool_).setGoldToken(token);
        }
        if (kind == KIND_BAGWORK) ISigmaBagworkToken(token).setPool(pool_);

        if (!IERC20(token).transfer(pool_, lpTokens)) revert TransferFailed();
        SigmaQuoteTransfer.push(quote, pool_, lpQuote);
        ISigmaPool(pool_).seed(lpQuote, lpTokens, bigRed == address(0) ? creator : bigRed);
        if (!ISigmaPool(pool_).seeded()) revert TransferFailed();

        emit Migrated(token, pool_, lpQuote, lpTokens);
    }

    /// @notice Push the factory's CURRENT treasury to this market's pool.
    ///         Permissionless: it can only ever write the live treasury.
    function syncPoolTreasury() external {
        if (pool == address(0)) revert ZeroAddress();
        ISigmaPool(pool).setTreasury(ISigmaLaunchFactoryLive(factory).treasury());
    }

    /// @notice Sweep a stalled, un-graduated market's held LP and protocol
    ///         legs to the treasury. Permissionless after STALL_PERIOD without
    ///         a qualifying trade; never touches the curve reserve.
    function sweepStalledReserve(address token_) external nonReentrant onlyToken(token_) {
        if (graduated) revert AlreadyGraduated();
        if (realTokenReserves == 0) revert NotStalled();
        if (block.timestamp < uint256(lastActivityAt) + STALL_PERIOD) revert NotStalled();
        uint256 amount = lpFeeReserve + protocolFeeReserve;
        if (amount == 0) revert NothingToClaim();
        lpFeeReserve = 0;
        protocolFeeReserve = 0;
        claimable[ISigmaLaunchFactoryLive(factory).treasury()] += amount;
        emit StalledReserveSwept(token, amount);
    }

    // ── Claims ──────────────────────────────────────────────────────────────

    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        SigmaQuoteTransfer.push(quote, msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice The CALLER's balance, paid to another address.
    function claimTo(address payable to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        SigmaQuoteTransfer.push(quote, to, amount);
        emit Claimed(msg.sender, amount);
    }

    // ── The kept ABI (keyed by token, this market's only) ───────────────────

    /// @notice The shared curve's 18-component Market tuple, in its order.
    function markets(address token_)
        external
        view
        onlyToken(token_)
        returns (
            address token__,
            address creator_,
            uint256 virtualQuote_,
            uint256 virtualToken_,
            uint256 realQuoteReserves_,
            uint256 realTokenReserves_,
            uint256 lpReservedTokens_,
            uint256 lpFeeReserve_,
            uint256 protocolFeeReserve_,
            uint256 lpReservedQuote_,
            uint64 createdAt_,
            address bigRed_,
            bool graduated_,
            bool finalized_,
            bool migrated_,
            uint64 lastActivityAt_,
            address pool_,
            uint64 tradingStartsAt_
        )
    {
        return (
            token,
            creator,
            virtualQuote,
            virtualToken,
            realQuoteReserves,
            realTokenReserves,
            SigmaCurveMath.LP_RESERVED_TOKENS,
            lpFeeReserve,
            protocolFeeReserve,
            lpReservedQuote,
            createdAt,
            bigRed,
            graduated,
            graduated,
            migrated,
            lastActivityAt,
            pool,
            tradingStartsAt
        );
    }

    /// @notice The locked split, exactly 5 words (SigmaPool reads it by
    ///         staticcall after graduation).
    function splits(address token_)
        external
        view
        onlyToken(token_)
        returns (address teamWallet, uint16 teamBps, uint16 devBps, uint16 holdersBps, uint8 hourUtc)
    {
        return (_teamWallet, _teamBps, _devBps, _holdersBps, _hourUtc);
    }

    function isBagwork(address token_) external view onlyToken(token_) returns (bool) {
        return kind == KIND_BAGWORK;
    }

    function curveSpot(address token_) external view onlyToken(token_) returns (uint256, uint256) {
        return (virtualQuote, virtualToken);
    }

    /// @notice Time-weighted average price, quote units per base unit ×
    ///         `priceScale` (wei × 1e18 on a native market), over the last one
    ///         to two TWAP_PERIODs. What Bagwork values bags at.
    function twapPrice(address token_) external view onlyToken(token_) returns (uint256) {
        uint256 cum = _twapCumulative + _spotPrice() * (block.timestamp - _twapLastUpdate);
        PriceObs memory ref = (block.timestamp - _twapNewer.timestamp >= TWAP_PERIOD || _twapOlder.timestamp == 0)
            ? _twapNewer
            : _twapOlder;
        if (block.timestamp <= ref.timestamp) return _openPrice;
        return (cum - ref.cumulative) / (block.timestamp - ref.timestamp);
    }

    /// @notice The snipe-tax rate `buyer` pays now: zero for the creator at
    ///         every point, the schedule from the open for everyone else
    ///         (elapsed clamped to 0 before the open, for quotes).
    function snipeTaxBpsFor(address buyer) public view returns (uint16) {
        if (buyer == creator) return 0;
        uint64 nowTs = uint64(block.timestamp);
        return SigmaCurveMath.snipeTaxBps(nowTs < tradingStartsAt ? 0 : nowTs - tradingStartsAt, snipeTaxStep);
    }

    /// @notice The HOLDERS cut a Golden Hour waives on a fee of `fee`, or zero.
    ///         One definition, read by `_routeFee` and by SigmaMarketLens.
    function goldWaived(uint256 fee) public view returns (uint256) {
        if (_holdersBps == 0 || fee == 0) return 0;
        if (!ISigmaGoldLaunch(token).isGoldHour()) return 0;
        return SigmaFeeSplit.holdersCutOf(fee, _holdersBps);
    }

    // ── Internals ───────────────────────────────────────────────────────────

    function _spotPrice() private view returns (uint256) {
        return (virtualQuote * priceScale) / virtualToken;
    }

    function _twapAccumulate() private {
        uint64 nowTs = uint64(block.timestamp);
        uint64 dt = nowTs - _twapLastUpdate;
        if (dt > 0) {
            _twapCumulative += _spotPrice() * dt;
            _twapLastUpdate = nowTs;
        }
        if (nowTs - _twapNewer.timestamp >= TWAP_PERIOD) {
            _twapOlder = _twapNewer;
            _twapNewer = PriceObs(_twapCumulative, nowTs);
        }
    }

    /// @dev The fee's legs and the leg's split, from SigmaFeeSplit, credited
    ///      from IMMUTABLES — no trade argument reaches any destination.
    /// @return goldRefund The holders cut a Golden Hour waived, owed back to
    ///         the trader by the caller in the same call.
    function _routeFee(uint256 fee, uint256 snipeTax) private returns (uint256 goldRefund) {
        if (fee > 0) {
            (uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut) = SigmaFeeSplit.legs(fee);
            (uint256 teamCut, uint256 holdersCut, uint256 devCut) =
                SigmaFeeSplit.cuts(creatorLeg, _teamBps, _holdersBps);
            if (teamCut > 0) {
                claimable[_teamWallet] += teamCut;
            }
            goldRefund = goldWaived(fee);
            if (goldRefund == 0 && holdersCut > 0) {
                claimable[token] += holdersCut;
            }
            if (devCut > 0) {
                claimable[bigRed == address(0) ? creator : bigRed] += devCut;
            }
            // Held, not credited. Released by graduate() or the stall sweep.
            lpFeeReserve += lpCut;
            protocolFeeReserve += treasuryCut;
        }
        if (snipeTax > 0) {
            if (snipeTaxToLp) {
                lpFeeReserve += snipeTax;
            } else {
                claimable[ISigmaLaunchFactoryLive(factory).treasury()] += snipeTax;
            }
        }
    }
}
