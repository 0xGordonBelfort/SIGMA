// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title SigmaPool
/// @notice The post-graduation AMM for one Robinhood-chain token. Constant
///         product over REAL reserves — the opposite of the bonding curve,
///         which runs on virtual ones.
///
/// ============================================================================
/// WHY A POOL EXISTS AT ALL, GIVEN THE CURVE
/// ============================================================================
/// During bonding THE CURVE IS THE LIQUIDITY: every buy is against virtual
/// reserves, so there is nothing for a liquidity provider to provide and no
/// pool to provide it to. That is why the 0.20% LP leg of the bonding fee is
/// ACCRUED rather than paid out (SigmaBondingCurve.lpFeeReserve) — there is no
/// recipient yet.
///
/// At graduation that accrued leg, plus the raise, plus the reserved token
/// allocation, are handed here as the seed. From that moment liquidity is real,
/// LPs can add to it, and they earn from the pool's own swap fee.
///
/// ============================================================================
/// THE SEED IS LOCKED. LP-ADDED LIQUIDITY IS NOT.
/// ============================================================================
/// Seed shares are BURNED at seeding: counted in totalShares so every later LP
/// dilutes correctly, but credited to no address, so there is no holder who
/// could redeem them. That is the "locked pool at graduation" property, and it
/// holds as a fact about the ledger rather than as an argument about which
/// call paths are reachable — the launch's own liquidity cannot be pulled by
/// anyone, including the authority, including the creator.
///
/// NO EXTERNAL SEED. The pool is built entirely from what the curve collected:
/// the raise, the accrued LP leg, and the reserved token supply. There is no
/// creator deposit and no protocol top-up, and no function accepts one.
///
/// Shares minted by `addLiquidity` are ordinary and fully redeemable. An LP who
/// puts capital in after graduation is not donating it.
///
/// NO SUBSIDISED REWARDS. LPs earn the LP leg of the swap fee and nothing else.
/// There is no emission, no protocol-margin top-up, and no function that can
/// pay an LP out of the treasury's share — a reward funded from protocol margin
/// is a promise the protocol has to keep making, and this contract deliberately
/// cannot make it.
///
/// ============================================================================
/// FEES — 1.25%, MIRRORING THE SOLANA DEX TIER
/// ============================================================================
///     creator  0.35%  ( 35 bps) -> claimable, in ETH
///     lp       0.25%  ( 25 bps) -> STAYS IN THE POOL, growing every share
///     house    0.65%  ( 65 bps) -> Sigma treasury
///                        ------
///     total    1.25%  (125 bps)
///
/// Solana's equivalent tier is 35 / 15 referral / 50 house / 25 lp. There is no
/// referral programme on EVM, so that 15 bps is folded into house here rather
/// than left as a leg nothing pays — the same treatment Solana's bonding tier
/// gives its own unallocated referral leg. Total and LP share are identical
/// across the two chains, which is what a trader and an LP actually compare.
///
/// ⚠️ NO SNIPE TAX HERE. The Pons-style decaying tax is a BONDING-phase
/// mechanism and lives in SigmaBondingCurve. Applying it to pool swaps would
/// tax ordinary trading forever, which is not what it is for.
contract SigmaPool {
    error NotLaunchpad();
    error AlreadySeeded();
    error NotSeeded();
    error ZeroAmount();
    error SlippageExceeded();
    error InsufficientShares();
    error TransferFailed();
    error Reentrancy();
    error NothingToClaim();
    error FeeSplitMismatch();

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant SWAP_FEE_BPS = 125; // 1.25% total
    uint16 public constant CREATOR_FEE_BPS = 35; // 0.35%
    uint16 public constant LP_FEE_BPS = 25; // 0.25% — retained, grows every share
    uint16 public constant HOUSE_FEE_BPS = 65; // 0.65%

    /// @notice The bonding curve that seeds this pool. Only it may call `seed`.
    address public immutable launchpad;
    address public immutable token;
    /// @notice Provenance only — who launched this token. NOT the fee
    ///         recipient; see creatorLegRecipient.
    address public immutable creator;
    /// @notice Sigma's fee destination.
    ///
    /// ⚠️ MUTABLE, BY THE LAUNCHPAD ONLY. The curve's treasury is rotatable
    /// (setConfig), and a pool that pinned an immutable copy would strand every
    /// house fee at the old address the moment that rotation happened — in
    /// EVERY pool ever deployed, with no way to correct it. Only the launchpad
    /// may move it, so a pool cannot be re-pointed by its creator or by anyone
    /// who happens to hold the old key.
    address public treasury;

    /// @notice Who receives the 0.35% creator leg of every swap.
    ///
    /// ⚠️ SET BY THE LAUNCHPAD AT SEED, NOT BY THE DEPLOYER. The curve knows
    /// whether the market has a Big Red vault attached (Market.bigRed), and
    /// that redirect has to survive graduation — otherwise the buyback a
    /// creator advertised silently stops at exactly the moment volume moves to
    /// the AMM. Taking it from an operator CLI flag instead made the immutable
    /// on-chain redirect defeatable by a typo, and permanently: creator was
    /// immutable, seed() is one-shot and migrate() is one-shot, so a wrong
    /// value could never be corrected.
    address public creatorLegRecipient;

    bool public seeded;
    /// @notice Real reserves. Tracked rather than read from balanceOf so a
    ///         donated transfer cannot silently move the price — the classic
    ///         way a naive AMM gets its first trade stolen.
    uint256 public reserveQuote;
    uint256 public reserveToken;

    uint256 public totalShares;
    mapping(address => uint256) public shares;
    /// @notice Shares minted for the seed and BURNED — counted in totalShares
    ///         so later LPs dilute correctly, but credited to no address, so no
    ///         party can ever redeem them.
    uint256 public lockedShares;

    mapping(address => uint256) public claimable;

    uint256 private _lock = 1;

    event Seeded(uint256 quote, uint256 tokens, uint256 lockedShares);
    event Swap(address indexed trader, bool quoteIn, uint256 amountIn, uint256 amountOut, uint256 fee);
    event LiquidityAdded(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesMinted);
    event LiquidityRemoved(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesBurned);
    event Claimed(address indexed who, uint256 amount);
    event TreasuryUpdated(address treasury);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address launchpad_, address token_, address creator_, address treasury_) {
        if (CREATOR_FEE_BPS + LP_FEE_BPS + HOUSE_FEE_BPS != SWAP_FEE_BPS) revert FeeSplitMismatch();
        // All four are immutable, and seed() now routes the pre-seed donation
        // excess to `treasury` as well — a zero there would burn it on top of
        // every house fee. Deploy-time validation is the only chance to catch
        // a mistyped or omitted address.
        if (
            launchpad_ == address(0) || token_ == address(0) ||
            creator_ == address(0) || treasury_ == address(0)
        ) revert ZeroAmount();
        launchpad = launchpad_;
        token = token_;
        creator = creator_;
        treasury = treasury_;
    }

    /// @notice Receive the graduation seed. One-shot, launchpad-only.
    /// @dev    The launchpad transfers the tokens and the ETH BEFORE calling
    ///         this, and then tells us HOW MUCH it sent. Reading the balance
    ///         instead — which this used to do, and which the sentence here
    ///         used to describe — let anyone set the opening price by donating
    ///         to the address first. The balance is now only a floor.
    /// @param expectedQuote  Quote the launchpad actually sent.
    /// @param expectedTokens Tokens the launchpad actually sent.
    /// @param creatorLegRecipient_ Where the 0.35% creator leg goes. The
    ///        launchpad passes Market.bigRed when a vault is attached, else the
    ///        creator's own address.
    ///
    /// ⚠️ RESERVES COME FROM THE ARGUMENTS, NOT FROM THE BALANCE.
    /// This read `address(this).balance` and `balanceOf(address(this))`, so
    /// ANYONE could set the market's opening price by sending assets to the
    /// pool before migrate ran — and the address is derivable from the
    /// deployer's nonce, so it could be funded before the pool even existed.
    /// Private-relaying the migrate transaction would not have helped.
    ///
    /// Taking the amounts from the launchpad — which knows exactly what it
    /// transferred — makes the opening price the one the curve produced, and a
    /// donation cannot move it. The balance is still checked as a floor, so a
    /// launchpad that under-delivers still fails loudly.
    function seed(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient_)
        external
        nonReentrant
    {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (creatorLegRecipient_ == address(0)) revert ZeroAmount();
        creatorLegRecipient = creatorLegRecipient_;
        if (expectedQuote == 0 || expectedTokens == 0) revert ZeroAmount();
        uint256 quoteBal = address(this).balance;
        uint256 tokenBal = IERC20(token).balanceOf(address(this));
        if (quoteBal < expectedQuote || tokenBal < expectedTokens) revert ZeroAmount();

        uint256 quote = expectedQuote;
        uint256 tokens = expectedTokens;
        // Anything above the seed was donated before we were called. It is NOT
        // counted into the reserves — that is the whole point — but it is not
        // left stranded either: the excess quote is credited to the treasury so
        // it has an exit, per the standing rule that every bucket needs one.
        // Excess TOKENS stay put: they cannot move the price (reserveToken is
        // authoritative) and crediting them would need a token-claim path this
        // contract deliberately does not have.
        uint256 excessQuote = quoteBal - expectedQuote;
        if (excessQuote > 0) claimable[treasury] += excessQuote;

        reserveQuote = quote;
        reserveToken = tokens;
        // Geometric mean, the standard initial-share formula.
        //
        // BURNED, NOT HELD. The seed shares are counted in totalShares — so
        // they dilute correctly and every later LP's share is right — but they
        // are credited to NOBODY. An earlier version assigned them to
        // address(this), which is unredeemable in practice because the pool
        // cannot call removeLiquidity on itself; crediting no one removes even
        // that theoretical holder and makes the lock a property of the ledger
        // rather than of an argument about reachability.
        //
        // This is the pump.fun shape the seed rule names: the launch's own
        // liquidity is permanently locked, and no party — creator, authority,
        // or protocol — can withdraw it.
        uint256 minted = _sqrt(quote * tokens);
        lockedShares = minted;
        totalShares = minted;
        seeded = true;
        emit Seeded(quote, tokens, minted);
    }

    /* ── Swaps ─────────────────────────────────────────────────────────── */

    /// @notice Buy tokens with ETH.
    function swapQuoteForToken(uint256 minTokensOut) external payable nonReentrant returns (uint256 out) {
        if (!seeded) revert NotSeeded();
        if (msg.value == 0) revert ZeroAmount();

        uint256 fee = (msg.value * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        uint256 inAfterFee = msg.value - fee;
        // x*y=k on real reserves. The LP leg is added to the reserve below, so
        // k grows and every share is worth more — that is how an LP is paid,
        // rather than by a transfer to them.
        out = (reserveToken * inAfterFee) / (reserveQuote + inAfterFee);
        if (out == 0) revert ZeroAmount();
        if (out < minTokensOut) revert SlippageExceeded();

        uint256 lpCut = _routeFee(fee);
        reserveQuote += inAfterFee + lpCut;
        reserveToken -= out;

        if (!IERC20(token).transfer(msg.sender, out)) revert TransferFailed();
        emit Swap(msg.sender, true, msg.value, out, fee);
    }

    /// @notice Sell tokens for ETH.
    function swapTokenForQuote(uint256 tokensIn, uint256 minQuoteOut) external nonReentrant returns (uint256 out) {
        if (!seeded) revert NotSeeded();
        if (tokensIn == 0) revert ZeroAmount();
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensIn)) revert TransferFailed();

        uint256 gross = (reserveQuote * tokensIn) / (reserveToken + tokensIn);
        uint256 fee = (gross * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        out = gross - fee;
        if (out < minQuoteOut) revert SlippageExceeded();

        uint256 lpCut = _routeFee(fee);
        reserveToken += tokensIn;
        // The pool gives up `gross` and keeps the LP leg, exactly mirroring the
        // buy side.
        reserveQuote = reserveQuote - gross + lpCut;

        _send(msg.sender, out);
        emit Swap(msg.sender, false, tokensIn, out, fee);
    }

    /* ── Liquidity ─────────────────────────────────────────────────────── */

    /// @notice Add liquidity at the current ratio. Excess ETH is refunded, so a
    ///         caller never has to compute the exact pair off-chain.
    /// @notice Shares `addLiquidity` would mint for this pair right now.
    /// @dev    Shares are the SMALLER of what each side entitles you to, so an
    ///         unbalanced pair cannot mint against liquidity it did not supply.
    ///
    ///         ONE implementation of that rule, with two callers: addLiquidity
    ///         itself and anyone deriving a `minShares` floor before calling it.
    ///         A caller that re-implemented the formula would drift from the
    ///         one that executes, and a floor derived from a stale copy of the
    ///         rule is worse than no floor — it reads as protection.
    function quoteAddLiquidity(uint256 quoteIn, uint256 tokensIn)
        public
        view
        returns (uint256 minted)
    {
        if (!seeded || quoteIn == 0 || tokensIn == 0) return 0;
        if (reserveQuote == 0 || reserveToken == 0 || totalShares == 0) return 0;
        uint256 byQuote = (quoteIn * totalShares) / reserveQuote;
        uint256 byToken = (tokensIn * totalShares) / reserveToken;
        minted = byQuote < byToken ? byQuote : byToken;
    }

    function addLiquidity(uint256 tokensIn, uint256 minShares) external payable nonReentrant returns (uint256 minted) {
        if (!seeded) revert NotSeeded();
        if (tokensIn == 0 || msg.value == 0) revert ZeroAmount();

        minted = quoteAddLiquidity(msg.value, tokensIn);
        if (minted == 0) revert ZeroAmount();
        if (minted < minShares) revert SlippageExceeded();

        // Take only the matching amounts; refund the rest of the ETH.
        uint256 quoteUsed = (minted * reserveQuote) / totalShares;
        uint256 tokensUsed = (minted * reserveToken) / totalShares;
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensUsed)) revert TransferFailed();

        shares[msg.sender] += minted;
        totalShares += minted;
        reserveQuote += quoteUsed;
        reserveToken += tokensUsed;

        if (msg.value > quoteUsed) _send(msg.sender, msg.value - quoteUsed);
        emit LiquidityAdded(msg.sender, quoteUsed, tokensUsed, minted);
    }

    /// @notice Burn shares and take back the underlying pair.
    /// @dev    Seed shares have no holder, so the launch's own liquidity can
    ///         never be redeemed through here by anyone.
    function removeLiquidity(uint256 shareAmount) external nonReentrant returns (uint256 quoteOut, uint256 tokensOut) {
        if (shareAmount == 0) revert ZeroAmount();
        if (shares[msg.sender] < shareAmount) revert InsufficientShares();

        quoteOut = (shareAmount * reserveQuote) / totalShares;
        tokensOut = (shareAmount * reserveToken) / totalShares;

        shares[msg.sender] -= shareAmount;
        totalShares -= shareAmount;
        reserveQuote -= quoteOut;
        reserveToken -= tokensOut;

        if (!IERC20(token).transfer(msg.sender, tokensOut)) revert TransferFailed();
        _send(msg.sender, quoteOut);
        emit LiquidityRemoved(msg.sender, quoteOut, tokensOut, shareAmount);
    }

    /// @notice Withdraw accrued creator / treasury fees. Pull, not push.
    /// @notice Follow the launchpad's treasury rotation.
    function setTreasury(address treasury_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (treasury_ == address(0)) revert ZeroAmount();
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }

    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        _send(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /* ── Views ─────────────────────────────────────────────────────────── */

    function quoteSwapQuoteForToken(uint256 quoteIn) external view returns (uint256 out, uint256 fee) {
        fee = (quoteIn * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        uint256 inAfterFee = quoteIn - fee;
        out = (reserveToken * inAfterFee) / (reserveQuote + inAfterFee);
    }

    function quoteSwapTokenForQuote(uint256 tokensIn) external view returns (uint256 out, uint256 fee) {
        uint256 gross = (reserveQuote * tokensIn) / (reserveToken + tokensIn);
        fee = (gross * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        out = gross - fee;
    }

    /* ── Internals ─────────────────────────────────────────────────────── */

    /// @dev Credits the creator and house legs and RETURNS the LP leg, which
    ///      the caller folds back into the reserve. House takes the remainder
    ///      so integer division cannot strand wei in a contract nobody can
    ///      sweep — the lesson from the bonding curve's stalled LP reserve.
    function _routeFee(uint256 fee) private returns (uint256 lpCut) {
        if (fee == 0) return 0;
        uint256 creatorCut = (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS;
        lpCut = (fee * LP_FEE_BPS) / SWAP_FEE_BPS;
        uint256 houseCut = fee - creatorCut - lpCut;
        claimable[creatorLegRecipient] += creatorCut;
        claimable[treasury] += houseCut;
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _sqrt(uint256 y) private pure returns (uint256 z) {
        if (y > 3) {
            z = y;
            uint256 x = y / 2 + 1;
            while (x < z) {
                z = x;
                x = (y / x + x) / 2;
            }
        } else if (y != 0) {
            z = 1;
        }
    }

    /// @dev The launchpad sends the seed ETH with a plain transfer before
    ///      calling seed(), so this must accept it. It deliberately does NOT
    ///      credit reserves — `seed()` reads the balance, and a donation after
    ///      seeding is ignored by the tracked reserves rather than moving the
    ///      price.
    receive() external payable {}
}
