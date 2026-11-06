// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SigmaQuoteTransfer} from "./SigmaQuoteTransfer.sol";

interface ISigmaCurve {
    function claimable(address who) external view returns (uint256);
    function claim() external;
}

interface ISigmaPoolFull {
    function seeded() external view returns (bool);
    function token() external view returns (address);
    function launchpad() external view returns (address);
    function reserveQuote() external view returns (uint256);
    function reserveQuotePrevBlock() external view returns (uint256);
    /// The only depth a permissionless caller's size may be derived from —
    /// excludes liquidity that has not yet survived LIQUIDITY_MATURITY_BLOCKS.
    function reserveQuoteForSizeBound() external view returns (uint256);
    function reserveToken() external view returns (uint256);
    /// Time-weighted price, quote units per token base unit × the pool's
    /// priceScale (wei × 1e18 on ETH) — SigmaPool.twapPrice.
    function twapPrice() external view returns (uint256);
    function SWAP_FEE_BPS() external view returns (uint16);
    function swapQuoteForToken(uint256 minTokensOut, address referrer, uint256 deadline)
        external
        payable
        returns (uint256);
    function swapExactQuoteForToken(uint256 quoteIn, uint256 minTokensOut, uint256 deadline)
        external
        returns (uint256);
    function quoteSwapQuoteForToken(uint256 quoteIn) external view returns (uint256, uint256);
    function addLiquidity(uint256 tokensIn, uint256 minShares, uint256 deadline) external payable returns (uint256);
    function addLiquidityWithQuote(uint256 quoteIn, uint256 tokensIn, uint256 minShares, uint256 deadline)
        external
        returns (uint256);
    function quote() external view returns (address);
    function quoteAddLiquidity(uint256 quoteIn, uint256 tokensIn) external view returns (uint256);
    function removeLiquidity(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline)
        external
        returns (uint256, uint256);
    function shares(address who) external view returns (uint256);
}

/// @title SigmaBigRed
/// @notice The EVM port of the Solana Big Red buyback. One vault per launch.
///
/// ============================================================================
/// WHAT IT IS, AND WHAT IT IS NOT
/// ============================================================================
/// It is a REDIRECT of the DEV SHARE of the creator's 0.70% fee leg into an
/// automated buyback — `devBps` of the leg, as the launch's split fixed it at
/// creation (docs/fee-split-pivot-2026-10-11.md, decision O3: the vault takes
/// the dev share ONLY; the team wallet's share is the partner's by contract
/// and the holders' share is the Gold token's). It is NOT an extra fee on
/// traders and NOT a claim on the treasury's, the team wallet's or the
/// holders' shares — SigmaBondingCurve credits the dev share to
/// `claimable[market.bigRed]` instead of `claimable[market.creator]`, and
/// nothing else changes. A trader pays 1.30% either way. A launch with
/// `devBps == 0` cannot attach a vault at all (`BigRedNothingToRedirect`):
/// there would be nothing to redirect.
///
/// THE BOUGHT TOKENS ARE NOT BURNED. They are held here and withdrawable by the
/// creator. Burning would make the buyback a donation to every other holder;
/// the Solana design deliberately sweeps the proceeds to the creator, and this
/// mirrors it.
///
/// ============================================================================
/// THE SPLIT IS IMMUTABLE, SET AT CREATION
/// ============================================================================
/// `buybackBps` decides how much of each firing buys tokens outright versus
/// seeding two-sided liquidity. It is `immutable`: a creator picks it once, on
/// the create screen, and buyers can price the launch knowing it cannot move.
/// A mutable split would let a creator advertise "100% buyback" and quietly
/// switch to taking LP once volume arrived.
///
/// ============================================================================
/// FUND-TRAP DISCIPLINE
/// ============================================================================
/// Every asset this contract can hold has a permissionless-to-the-owner exit
/// that does NOT depend on any threshold being reached:
///   • ETH        -> withdrawQuote(), creator, any time
///   • tokens     -> withdrawTokens(), creator, any time
///   • LP shares  -> removeLiquidityToCreator(), creator, any time. These are
///                   ORDINARY shares the vault bought with the creator's fee
///                   stream, not the pool's locked seed shares.
/// Nothing here is gated on a market cap that a launch might never reach. That
/// is the lpFeeReserve lesson applied up front: a bucket whose only exit is a
/// threshold most launches never cross is a permanent loss.
///
/// ============================================================================
/// ANY QUOTE ASSET (Stage 4, 2026-11-06)
/// ============================================================================
/// `quote` is address(0) for native ETH, or the ERC-20 a SigmaMarket launched
/// against — Big Red must work on every pool, stock-paired ones included
/// (CLAUDE.md). The fee stream arrives in the quote (the market's and pool's
/// `claim` pay it), the budget is this vault's QUOTE balance, LEG A buys with
/// `swapExactQuoteForToken` and LEG B adds with `addLiquidityWithQuote` (each
/// approved for exactly its amount and the approval cleared after), and the
/// creator exits are paid in the quote. Every bound — the 0.5% depth clamp,
/// the AUTO floor, the 1% slippage band, the 2% TWAP band — is a RATIO in the
/// quote's own units and is unchanged. The market-cap trigger divides by
/// `priceScale` (1e18 × 10^(18 − decimals), exactly 1e18 on ETH), the scale
/// the pool's TWAP is reported in, so `autoTriggerMarketCap` is in quote units.
/// setPool also requires the pool's quote to be this vault's.
contract SigmaBigRed {
    using SafeERC20 for IERC20;

    error NotCreator();
    error ZeroAddress();
    error BadSplit();
    error NothingToFire();
    error TargetNotReached();
    error NoPool();
    error Reentrancy();
    error TransferFailed();
    error NothingToClaim();
    error AlreadySet();
    /// ⚠️ THREE GUARDS, THREE ERRORS — THEY ALL USED TO BE `WrongPool()`.
    /// setPool rejects a pool for the wrong token, one seeded by a different
    /// launchpad, and one the launchpad never seeded at all. Sharing one error
    /// made them indistinguishable from outside, and that is not cosmetic: a
    /// harness decoy that is wrong in TWO of the three ways still reverts
    /// `WrongPool` after the guard it was built to drive is DELETED, so neither
    /// identity guard was actually pinned by execution. Distinct errors make
    /// each guard independently observable — and tell an operator which of the
    /// three they tripped, on a one-shot setter with no override.
    error WrongPool();
    error WrongPoolToken();
    error WrongPoolLaunchpad();
    error PoolNotSeeded();
    error AutoAlreadyFired();
    error SlippageExceeded();
    /// @notice The firing would move no money — below the AUTO floor, or the
    ///         buyback split rounded the buy leg to zero, or the legs
    ///         deployed nothing at execution.
    error FireTooSmall();
    error Expired();
    error PriceOffTwap();
    /// @notice setPool: the pool trades a different quote than this vault holds.
    error WrongPoolQuote();
    /// @notice ETH sent to an ERC-20 vault, or a quote that is not 0..18 decimals.
    error QuoteMismatch();

    uint16 public constant BPS_DENOMINATOR = 10_000;

    /// @notice A single firing may spend at most this share of the pool's quote
    ///         depth. Mirrors the Solana program, which clamps a Big Red
    ///         execution to 0.5% of pool depth for exactly this reason.
    ///
    /// ⚠️ THIS IS THE MEV BOUND, NOT A TUNING KNOB. An auto-firing is
    /// permissionless and its trigger reads SPOT reserves, so an attacker can
    /// move the price, trip the trigger, and have the vault buy at their price
    /// in the same transaction. Nothing can stop them moving the price; what
    /// stops it being profitable is that the vault's trade is too small to pay
    /// for the round trip. Without this clamp the vault spends its whole
    /// balance at an attacker-chosen price on every accrual.
    uint16 public constant MAX_FIRE_BPS_OF_DEPTH = 50; // 0.50%

    /// @notice Auto-firings are allowed a fixed slippage floor against the
    ///         pool's quote at execution. The caller does NOT choose it.
    uint16 public constant AUTO_MAX_SLIPPAGE_BPS = 100; // 1.00%
    /// How far above its 30-minute TWAP the pool's spot may sit for a
    /// permissionless AUTO firing to proceed (EVM-9). 2.00%.
    uint16 public constant AUTO_TWAP_BAND_BPS = 200;

    /// @notice An AUTO firing must be able to spend at least this share of pool
    ///         depth, or the one-shot latch does not arm.
    ///
    /// ⚠️ THIS EXISTS BECAUSE THE LATCH IS THE SCARCE THING, NOT THE MONEY.
    /// `canAutoFire` only asked that the vault hold a non-zero balance, so a
    /// firing funded with 1 wei satisfied it: the split rounded the buy leg to
    /// zero, the liquidity leg found no tokens to pair, and the call spent
    /// nothing — while permanently consuming the one auto-firing the creator
    /// paid for. Anyone could burn the feature for the price of the gas.
    ///
    /// The Anchor program has stopped this since it was written
    /// (MIN_BIGRED_POT_LAMPORTS, programs/sigma-launchpad/src/constants.rs,
    /// checked in `execute_big_red` BEFORE the AUTO latch write — the citation
    /// before this one named sigma-launchpad-bigred, the Big Red fork crate
    /// merged into sigma_launchpad and retired in 5768bf17, and the one before
    /// THAT said :103, the doc comment for an unrelated slippage constant,
    /// naming no file at all. Named by symbol rather than line this time,
    /// because both earlier citations rotted as a line number);
    /// the Solidity port carried the mechanism across and left the rail behind.
    ///
    /// AUTHORSHIP OF THE NUMBER, since the two chains do not share one: Solana
    /// uses an absolute 0.01 SOL floor. An absolute floor cannot be ported —
    /// 0.01 ETH is roughly twelve times the value, and pinning either to a
    /// dollar figure would need an oracle inside the vault. So this is
    /// expressed against pool depth instead, which needs no price at all, and
    /// derived from the clamp rather than picked: a firing may spend at most
    /// MAX_FIRE_BPS_OF_DEPTH, and must be worth at least a tenth of that. The
    /// divisor is mine; the 50 bps it divides is the Rust's.
    uint16 public constant MIN_AUTO_FIRE_BPS_OF_DEPTH = MAX_FIRE_BPS_OF_DEPTH / 10; // 5 bps

    address public immutable creator;
    address public immutable token;
    address public immutable curve;
    /// @notice Share of each firing spent on an outright buyback; the remainder
    ///         seeds liquidity. Immutable — see the header.
    uint16 public immutable buybackBps;
    /// @notice Auto-fire threshold, as a market cap in the quote's smallest
    ///         unit (wei on ETH). 0 disables auto-firing; manual firing always works.
    uint256 public immutable autoTriggerMarketCap;
    /// @notice address(0) = native ETH; otherwise the ERC-20 quote.
    address public immutable quote;
    /// @notice The scale the pool's TWAP is in: 1e18 × 10^(18 − decimals).
    uint256 public immutable priceScale;

    /// @notice Set once the AMM exists. Before that, firing is impossible —
    ///         there is nothing to buy from, since the curve is the liquidity.
    address public pool;

    /// @notice Auto-firing is ONE-SHOT, latched here. Manual firing stays
    ///         repeatable for the creator.
    ///
    /// The Solana program latches its auto path the same way. Leaving auto
    /// repeatable turns every fee accrual into a fresh MEV opportunity that
    /// anyone can trigger on demand; latching means an attacker gets at most
    /// one bounded attempt, while the creator keeps the repeatable path the
    /// feature is actually for.
    bool public autoFired;

    uint256 public totalFired;
    uint256 public totalTokensBought;
    uint256 public firings;

    uint256 private _lock = 1;

    event Pulled(uint256 amount);
    event Fired(bool auto_, uint256 quoteSpent, uint256 tokensBought, uint256 quoteToLiquidity);
    event PoolSet(address pool);
    event WithdrawnQuote(uint256 amount);
    event WithdrawnTokens(uint256 amount);
    event LiquidityRedeemed(uint256 shares, uint256 quoteOut, uint256 tokensOut);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyCreator() {
        if (msg.sender != creator) revert NotCreator();
        _;
    }

    constructor(
        address creator_,
        address token_,
        address curve_,
        uint16 buybackBps_,
        uint256 autoTriggerMarketCap_,
        address quote_
    ) {
        if (creator_ == address(0) || curve_ == address(0)) revert ZeroAddress();
        if (buybackBps_ > BPS_DENOMINATOR) revert BadSplit();
        creator = creator_;
        token = token_;
        curve = curve_;
        buybackBps = buybackBps_;
        autoTriggerMarketCap = autoTriggerMarketCap_;
        quote = quote_;
        uint256 dec = 18;
        if (quote_ != address(0)) {
            (bool ok, bytes memory ret) = quote_.staticcall(abi.encodeWithSignature("decimals()"));
            if (!ok || ret.length < 32) revert QuoteMismatch();
            dec = abi.decode(ret, (uint256));
            if (dec > 18) revert QuoteMismatch();
        }
        priceScale = 1e18 * 10 ** (18 - dec);
    }

    /// @notice Point this vault at the token's AMM. Callable once, by the
    ///         creator, after graduation.
    /// @dev    Not set in the constructor because the pool does not exist yet
    ///         when the launch is created — the curve IS the liquidity during
    ///         bonding, and the pool is only deployed at graduation.
    function setPool(address pool_) external onlyCreator {
        if (pool_ == address(0)) revert ZeroAddress();
        if (pool != address(0)) revert AlreadySet();
        // VALIDATE, do not just accept. This is one-shot, and every later
        // fire() converts the vault's ETH into whatever the named contract
        // hands back — so a wrong pool turns the creator's accrued fee stream
        // into an asset no exit can return. Checking that the pool is for THIS
        // token AND was seeded by the same launchpad this vault reports to
        // rules out both a typo and another token's pool.
        if (ISigmaPoolFull(pool_).token() != token) revert WrongPoolToken();
        if (ISigmaPoolFull(pool_).launchpad() != curve) revert WrongPoolLaunchpad();
        // AND IT MUST BE THE LIVE ONE. token()/launchpad() only prove the pool
        // was CONSTRUCTED for this pair — anyone can deploy such a pool, and a
        // candidate left over from a failed migrate matches too. Pointing this
        // one-shot setter at a well-formed pool the launchpad never seeded
        // strands the creator's whole post-graduation fee stream: migrate() sets
        // the REAL pool's creatorLegRecipient to this vault, so every later swap
        // credits claimable[vault] there, while claimFromPool() calls the stored
        // pool and reverts NothingToClaim forever. setPool cannot be redone and
        // there is no override.
        //
        // seed() is launchpad-only and one-shot, so a SEEDED pool for this token
        // can only be the one migrate() chose. That single read pins it.
        if (!ISigmaPoolFull(pool_).seeded()) revert PoolNotSeeded();
        // The pool must trade the quote this vault holds, or every firing
        // would spend an asset the pool does not take.
        if (ISigmaPoolFull(pool_).quote() != quote) revert WrongPoolQuote();
        pool = pool_;
        emit PoolSet(pool_);
    }

    /// @notice Sweep this vault's accrued fee out of the curve and into here.
    ///         Permissionless: it moves money only from the curve's ledger for
    ///         THIS address into this contract, so there is no one it could
    ///         benefit but the vault.
    function pull() external nonReentrant {
        uint256 owed = ISigmaCurve(curve).claimable(address(this));
        if (owed == 0) revert NothingToClaim();
        ISigmaCurve(curve).claim();
        emit Pulled(owed);
    }

    /// @notice The token's market cap in quote wei, from whichever venue is
    ///         live. Post-graduation that is the pool's real reserves.
    /// @dev    Returns 0 when no pool is set, which makes `canAutoFire` false —
    ///         fail closed rather than firing against a price nobody quoted.
    ///
    /// ⚠️ TIME-AVERAGED, NOT SPOT (review 2026-11-01). This is the AUTO
    /// trigger, which anyone may pull; at spot, one swap in the same block
    /// pushed the cap over `autoTriggerMarketCap` and burned the one-shot
    /// latch at a price of the caller's choosing.
    function marketCapQuote() public view returns (uint256) {
        if (pool == address(0)) return 0;
        ISigmaPoolFull p = ISigmaPoolFull(pool);
        if (!p.seeded()) return 0;
        return (p.twapPrice() * IERC20(token).totalSupply()) / priceScale;
    }

    /// @notice The SPOT market cap, for display only. Never a trigger.
    function spotMarketCapQuote() external view returns (uint256) {
        if (pool == address(0)) return 0;
        ISigmaPoolFull p = ISigmaPoolFull(pool);
        if (!p.seeded()) return 0;
        uint256 rt = p.reserveToken();
        if (rt == 0) return 0;
        uint256 supply = IERC20(token).totalSupply();
        // price = reserveQuote / reserveToken; cap = price * supply.
        return (p.reserveQuote() * supply) / rt;
    }

    /// @dev The quote a firing would actually spend, and the floor an AUTO
    ///      firing has to clear. ONE implementation with TWO callers —
    ///      `canAutoFire` and `fire` — so the trigger the UI offers and the
    ///      trigger the contract honours cannot drift apart. Splitting this in
    ///      two is how the UI ends up advertising a button that always reverts.
    function _sizeFiring(address p)
        internal
        view
        returns (uint256 budget, uint256 minAutoFire)
    {
        // ⚠️ THE SMALLER OF SPOT AND PRE-BLOCK DEPTH.
        // MAX_FIRE_BPS_OF_DEPTH is this file's declared MEV bound, and it is
        // only a bound if the denominator is honest. Spot reserveQuote is not:
        // fire(true, ...) is permissionless, so an attacker can pump the price,
        // add flash-loaned JIT liquidity until 0.5% of the inflated depth
        // exceeds the vault's ENTIRE balance, fire, take the other side as the
        // majority LP, and unwind — all in one transaction. The cap that makes
        // a sandwich unprofitable disappears the moment its denominator can be
        // inflated by the same caller.
        //
        // ⚠️ AND ONE BLOCK OF RESISTANCE WAS NOT ENOUGH.
        // min(spot, prevBlock) — the previous fix — resists liquidity added
        // inside the FIRING block only. The pre-block snapshot is refreshed to
        // the END of the previous block, so JIT depth added ONE BLOCK EARLIER
        // was laundered straight into the "honest" denominator. Measured
        // against the compiled bytecode: 400 ETH added in block N, fire in
        // block N+1, and the vault spends its entire 1.994 ETH balance against
        // an honest 0.021 ETH cap — 94.76x. The comment claiming the snapshot
        // "cannot be moved" was true and irrelevant: it did not have to be
        // moved, only waited out.
        //
        // reserveQuoteForSizeBound() excludes depth that has not yet survived
        // LIQUIDITY_MATURITY_BLOCKS, so new liquidity raises nobody's cap until
        // it has sat in public, exposed to everyone else's trades. Every term
        // in it is a minimum, so draining depth only SHRINKS the cap, which was
        // already safe.
        uint256 depth = ISigmaPoolFull(p).reserveQuoteForSizeBound();
        uint256 depthCap = (depth * MAX_FIRE_BPS_OF_DEPTH) / BPS_DENOMINATOR;
        budget = _quoteBalance();
        // A zero depthCap (no pool depth yet) clamps the budget to zero, which
        // fails every test below. Fail closed rather than firing into nothing.
        if (budget > depthCap) budget = depthCap;
        minAutoFire = (depth * MIN_AUTO_FIRE_BPS_OF_DEPTH) / BPS_DENOMINATOR;
    }

    /// @dev Would an AUTO firing of `budget` move money? Two ways it would not:
    ///      the fill is under the floor, or the buyback split rounds the buy leg
    ///      to zero. The second matters on its own because the liquidity leg
    ///      pairs against the tokens THIS firing bought — buy nothing and the
    ///      liquidity leg is skipped too, so the whole call is a no-op.
    function _autoFillIsReal(uint256 budget, uint256 minAutoFire)
        internal
        view
        returns (bool)
    {
        if (minAutoFire == 0) return false;
        if (budget < minAutoFire) return false;
        return (budget * buybackBps) / BPS_DENOMINATOR > 0;
    }

    function canAutoFire() public view returns (bool) {
        if (autoFired) return false;
        if (autoTriggerMarketCap == 0) return false;
        address p = pool;
        if (p == address(0)) return false;
        (uint256 budget, uint256 minAutoFire) = _sizeFiring(p);
        // Replaces `balance == 0`. A non-zero balance was never the question —
        // whether the firing does anything is.
        if (!_autoFillIsReal(budget, minAutoFire)) return false;
        return marketCapQuote() >= autoTriggerMarketCap;
    }

    /// @dev The pool's own quote for `quoteIn`, less a fixed band. NOT a
    ///      sandwich defence on its own — the quote reads the same reserves
    ///      the swap will execute against. Its job is narrower: stop a fill at
    ///      an arbitrary price. The anti-manipulation controls are the SIZE
    ///      clamp (MAX_FIRE_BPS_OF_DEPTH) and, on the permissionless AUTO path,
    ///      `_requireSpotNearTwap` (review 2026-11-01, EVM-9).
    function _derivedFloor(address p, uint256 quoteIn) private view returns (uint256) {
        (uint256 expected,) = ISigmaPoolFull(p).quoteSwapQuoteForToken(quoteIn);
        return (expected * (BPS_DENOMINATOR - AUTO_MAX_SLIPPAGE_BPS)) / BPS_DENOMINATOR;
    }

    /// @dev EVM-9 (review 2026-11-01). The spot floor above moves with a
    ///      front-run, so an anonymous auto-firing must first prove the pool is
    ///      trading near its 30-minute TWAP: spot more than AUTO_TWAP_BAND_BPS
    ///      above the average reverts (the latch stays armed — it is set in the
    ///      same call, so the revert undoes it). Checked ONCE, before LEG A:
    ///      LEG A's own move is the vault's, not an attacker's, and LEG B's
    ///      floor is quoted after it exactly as before.
    function _requireSpotNearTwap(address p) private view {
        uint256 twap = ISigmaPoolFull(p).twapPrice();
        uint256 rt = ISigmaPoolFull(p).reserveToken();
        if (twap == 0 || rt == 0) revert NoPool();
        uint256 spot = (ISigmaPoolFull(p).reserveQuote() * priceScale) / rt;
        if (spot * BPS_DENOMINATOR > twap * (BPS_DENOMINATOR + AUTO_TWAP_BAND_BPS)) revert PriceOffTwap();
    }

    function _swap(address p, uint256 quoteIn, uint256 floor_) private returns (uint256 out) {
        // address(0) — the buyback names no team wallet, which is the honest
        // declaration: there is no partner to pay on a vault's own trade. It
        // is also, since D8, the only thing this argument can be: inert.
        // swapQuoteForToken leaves the slot UNNAMED and resolves the market's
        // split itself — `_launchSplit`, a staticcall to `splits(token)` on
        // the curve. Nothing this vault passes reaches _routeFee, so
        // address(0) causes nothing; Big Red's own address would be discarded
        // just the same.
        //
        // So what the vault takes on its OWN swap depends on the curve, not on
        // this argument, and it is the same thing it takes on every swap: the
        // DEV SHARE of the creator leg — `devBps` of the 70, as the launch's
        // split fixed it (fee-split pivot O3) — credited to
        // `creatorLegRecipient`, which migrate() set to this contract when it
        // seeded the pool. The team wallet takes its `teamBps` and the Gold
        // token its `holdersBps` beside it, out of the same leg, and house
        // takes its own 40 and no more. The vault is a redirect of the
        // creator's own share and never a claim on the partner's or the
        // holders'; a launch with `devBps == 0` cannot have a vault at all.
        //
        // WHERE THIS IS PINNED. test_CreatorLegAccruesToVault_AndPull pins
        // the all-dev case on the curve against the whole leg and
        // test_PoolLegAccruesToVault_AndClaimFromPool pins the redirect
        // surviving into the pool; the 2b section of SigmaBigRed.t.sol pins a
        // vault beside a team wallet (dev to the vault, team to the wallet,
        // both sweeps, the sell path); ReferralSurvivesGraduation.t.sol drives
        // a vault market WITH a team wallet through a POOL swap — the arm this
        // function takes — and a Gold-plus-vault market through its hour.
        //
        // The settled model, for the reader who got here from the old text:
        // 1.3% total, never on top. EVM pool — creator 70 · LP 20 · Sigma 40,
        // the 70 divided team / dev / holders by the launch's own split.
        // Sigma's take is identical whatever the split says.
        //
        // This interface is a LOCAL redeclaration — solc never checks it
        // against SigmaPool, so a stale arity here compiles clean and reverts
        // only at runtime, with no fallback to absorb it. Big Red and the pool
        // must ship in the SAME deploy.
        //
        // ── MEASURE WHAT ARRIVES ──
        // A token that carves a tax from every movement (SigmaBagworkToken)
        // delivers LESS than the pool's `out`, and LEG B approves and pairs
        // what this returns — so returning the pool's own figure would approve
        // tokens the vault does not hold and revert the liquidity add on every
        // firing with a small buyback leg. The pool's figure is still held to
        // the floor; what the vault can SPEND is what landed. Equal for a plain
        // or Gold token, and the same discipline SigmaPool.swapTokenForQuote
        // and SigmaBondingCurve.sell apply to their own inflows.
        uint256 held = IERC20(token).balanceOf(address(this));
        if (quote == address(0)) {
            out = ISigmaPoolFull(p).swapQuoteForToken{value: quoteIn}(floor_, address(0), block.timestamp);
        } else {
            // Approved for exactly this leg, cleared after: the pool pulls
            // exactly `quoteIn` (measured) or reverts.
            IERC20(quote).forceApprove(p, quoteIn);
            out = ISigmaPoolFull(p).swapExactQuoteForToken(quoteIn, floor_, block.timestamp);
            IERC20(quote).forceApprove(p, 0);
        }
        // The floor is checked against the POOL's figure, deliberately: the
        // floor is this vault's statement about the price it will accept, and a
        // token's own tax on the delivery is not the pool moving the price.
        // Checking the net against it would make every Bagwork firing fail a
        // floor the pool honoured.
        if (out < floor_) revert SlippageExceeded();
        out = IERC20(token).balanceOf(address(this)) - held;
    }

    /// @notice Fire the buyback. REPEATABLE — every firing spends whatever has
    ///         accrued since the last one, so a launch with steady volume fires
    ///         again and again rather than once.
    /// @param  auto_ true = permissionless, allowed only once the market-cap
    ///         trigger is met. false = manual, creator only, any time.
    function fire(bool auto_, uint256 minTokensOut) external nonReentrant {
        address p = pool;
        if (p == address(0)) revert NoPool();

        // SIZE THE FIRING BEFORE THE LATCH IS TOUCHED. This used to happen
        // after, which is the whole defect: the auto branch armed the one-shot
        // latch and only then discovered it had nothing to spend.
        //
        // The clamp itself is unchanged. See MAX_FIRE_BPS_OF_DEPTH — it is what
        // makes a permissionless firing unprofitable to sandwich, because the
        // vault's trade is too small to pay for the attacker's round trip. It
        // applies to the manual path too: a creator firing into a thin pool is
        // buying their own token at a price they just made.
        (uint256 budget, uint256 minAutoFire) = _sizeFiring(p);
        if (budget == 0) revert NothingToFire();

        if (auto_) {
            if (autoFired) revert AutoAlreadyFired();
            // Size before trigger, deliberately. `canAutoFire` returns false for
            // either reason, so asking it first would report every dust firing
            // as TargetNotReached and hide the cause this guard exists to name.
            if (!_autoFillIsReal(budget, minAutoFire)) revert FireTooSmall();
            if (!canAutoFire()) revert TargetNotReached();
            _requireSpotNearTwap(p);
            autoFired = true;
        } else if (msg.sender != creator) {
            // NOT PORTED, ON PURPOSE: the Rust also carries
            // MIN_BIGRED_MANUAL_REFIRE_LAMPORTS (0.1 SOL), an anti-spam floor on
            // the creator's repeatable press. It has no job here — the manual
            // path is creator-only and the creator pays the gas, so a small
            // manual firing costs nobody else anything, and the `spent == 0`
            // guard at the bottom already rejects the ones that do nothing.
            // Recording this so the next reader sees a decision, not an
            // omission; the AUTO floor is the one that had to come across,
            // because there the caller is anonymous and the cost lands on the
            // creator.
            revert NotCreator();
        }

        uint256 toBuy = (budget * buybackBps) / BPS_DENOMINATOR;
        uint256 toLiquidity = budget - toBuy;

        // MEASURE WHAT LEAVES; do not add up what was offered. Every leg below
        // either refunds an unmatched remainder or is skipped, so the balance
        // delta across the whole firing is the only honest figure for "spent".
        uint256 balanceBefore = _quoteBalance();

        // ── LEG A: the buyback. Its tokens are the CREATOR'S HOLDING. ──
        // An AUTO caller does not choose the slippage floor; handing an
        // anonymous caller minTokensOut let them pass 0 and take the vault's
        // balance at any price.
        uint256 bought = 0;
        if (toBuy > 0) {
            bought = _swap(p, toBuy, auto_ ? _derivedFloor(p, toBuy) : minTokensOut);
            totalTokensBought += bought;
        }

        // ── LEG B: buys its OWN token side, then pairs. ──
        // ⚠️ THE TWO LEGS MUST NOT SHARE TOKENS, AND THEY USED TO.
        // This paired against `min(bought, balance)` — exactly the tokens LEG A
        // had just bought. SigmaPool mints min(byQuote, byToken) and takes the
        // matching token side, and byToken is the smaller whenever
        // (1 - poolFee) * toBuy < toLiquidity, i.e. for every buybackBps at or
        // below ~5031. So for any split at or under 50/50 the ENTIRE buyback
        // holding was consumed by the liquidity add and the vault ended the
        // firing holding nothing. The immutable split the creator chose — the
        // one thing about Big Red they can never change afterwards — described
        // where none of the money went.
        //
        // Anchor cannot express that bug: LEG A swaps into the creator's own
        // token account (lib.rs:917) and LEG B buys separately into the vault's
        // (lib.rs:956), so LEG B physically cannot reach LEG A's output. Here
        // both live in this contract, so the separation has to be built: LEG B
        // spends half its own budget on its own tokens, mirroring
        // `lp_buy_sol = liquidity_sol / 2` (lib.rs:938).
        if (toLiquidity > 0) {
            uint256 lpBuy = toLiquidity / 2;
            uint256 lpQuote = toLiquidity - lpBuy;
            uint256 lpTokens = lpBuy > 0 ? _swap(p, lpBuy, _derivedFloor(p, lpBuy)) : 0;
            if (lpTokens > 0 && lpQuote > 0) {
                IERC20(token).approve(p, lpTokens);
                // A REAL floor. This passed the literal `1`, which SigmaPool
                // treats identically to 0 — it reverts on `minted == 0` before
                // the `minted < minShares` comparison is ever reached — while
                // the comment here claimed a derived floor. It is derived now,
                // from the pool's OWN minting rule (quoteAddLiquidity) and the
                // same band as the buy leg, which is what the Rust does with
                // floor_with_band over lp_to_mint (lib.rs:995).
                uint256 expectedShares = ISigmaPoolFull(p).quoteAddLiquidity(lpQuote, lpTokens);
                uint256 minShares =
                    (expectedShares * (BPS_DENOMINATOR - AUTO_MAX_SLIPPAGE_BPS)) / BPS_DENOMINATOR;
                if (minShares == 0) minShares = 1;
                if (quote == address(0)) {
                    ISigmaPoolFull(p).addLiquidity{value: lpQuote}(lpTokens, minShares, block.timestamp);
                } else {
                    IERC20(quote).forceApprove(p, lpQuote);
                    ISigmaPoolFull(p).addLiquidityWithQuote(lpQuote, lpTokens, minShares, block.timestamp);
                    IERC20(quote).forceApprove(p, 0);
                }
                IERC20(token).approve(p, 0);
            }
        }

        // A FIRING MUST ACTUALLY DEPLOY FUNDS — the Rust's `require!(deployed)`
        // (lib.rs:1049), which the port also dropped. The size gate above rules
        // out the predictable no-op; this catches the ones only execution can
        // show, such as a swap that returns zero into an empty vault.
        //
        // Reverting here is what lets `autoFired = true` stay where
        // checks-effects-interactions wants it, ahead of the external calls: the
        // revert rolls the latch back with everything else. Anchor writes its
        // latch after the CPIs for the same reason, expressed the other way
        // round; both chains latch only on a firing that moved money.
        uint256 spent = balanceBefore - _quoteBalance();
        if (spent == 0) revert FireTooSmall();

        totalFired += spent;
        firings += 1;
        // Each field is what it says: the buyback leg's quote, the tokens THAT
        // leg bought and the vault still holds, and everything the liquidity
        // leg actually consumed (its own buy plus the matched quote side).
        emit Fired(auto_, toBuy, bought, spent - toBuy);
    }

    /* ── Creator exits. None is gated on a threshold. ──────────────────── */

    function withdrawTokens(uint256 amount) external nonReentrant onlyCreator {
        if (amount == 0) revert NothingToClaim();
        if (!IERC20(token).transfer(creator, amount)) revert TransferFailed();
        emit WithdrawnTokens(amount);
    }

    function withdrawQuote(uint256 amount) external nonReentrant onlyCreator {
        if (amount == 0 || amount > _quoteBalance()) revert NothingToClaim();
        SigmaQuoteTransfer.push(quote, creator, amount);
        emit WithdrawnQuote(amount);
    }

    /// @notice Redeem LP shares this vault holds and hand the proceeds to the
    ///         creator.
    ///
    /// ⚠️ WITHOUT THIS, THE LIQUIDITY LEG OF EVERY FIRING WAS A PERMANENT LOSS.
    /// fire() calls pool.addLiquidity, which mints shares to THIS contract —
    /// and nothing else here could redeem them. That is precisely the shape the
    /// standing rule forbids: an asset whose only exit does not exist. The
    /// header of this file claimed the exit was `removeLiquidityToCreator()`
    /// while no such function had been written, which made the comment worse
    /// than useless — it asserted a safeguard a reader would have believed.
    ///
    /// Unlike the POOL's own seed shares, these are ordinary LP shares the vault
    /// bought with the creator's fee stream, so redeeming them is returning the
    /// creator's capital, not unlocking the launch's liquidity.
    /// @param minQuoteOut  Floors on the redeemed pair, passed straight through
    /// @param minTokensOut to the pool. Creator-only, so the creator chooses
    ///        them — unlike the AUTO fire path, where an anonymous caller
    ///        must not be trusted with a floor and it is derived instead.
    /// @param deadline NEW (review 2026-11-01): the call reverts after it.
    function removeLiquidityToCreator(
        uint256 shareAmount,
        uint256 minQuoteOut,
        uint256 minTokensOut,
        uint256 deadline
    ) external nonReentrant onlyCreator {
        if (block.timestamp > deadline) revert Expired();
        address p = pool;
        if (p == address(0)) revert NoPool();
        if (shareAmount == 0) revert NothingToClaim();
        (uint256 quoteOut, uint256 tokensOut) = ISigmaPoolFull(p).removeLiquidity(shareAmount, minQuoteOut, minTokensOut, block.timestamp);
        if (tokensOut > 0 && !IERC20(token).transfer(creator, tokensOut)) revert TransferFailed();
        if (quoteOut > 0) SigmaQuoteTransfer.push(quote, creator, quoteOut);
        emit LiquidityRedeemed(shareAmount, quoteOut, tokensOut);
    }

    /// @notice LP shares this vault currently holds in the pool.
    function poolShares() external view returns (uint256) {
        if (pool == address(0)) return 0;
        return ISigmaPoolFull(pool).shares(address(this));
    }

    /// @notice The pool credits creator/house swap fees to THIS address when it
    ///         is the market's creator-leg recipient. Sweep them out too.
    function claimFromPool() external nonReentrant {
        if (pool == address(0)) revert NoPool();
        ISigmaCurve(pool).claim();
    }

    /// @dev This vault's quote balance — its budget, and what `fire` measures.
    function _quoteBalance() private view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
    }

    receive() external payable {
        // An ERC-20 vault has no ETH leg: ETH sent here would have no exit.
        if (quote != address(0)) revert QuoteMismatch();
    }
}
