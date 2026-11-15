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
/// FEES — 1.30%, TIER 1 (PLATFORM-LAUNCHED)
/// ============================================================================
///     creator  0.70%  ( 70 bps) -> THE CREATOR LEG, claimable in ETH, divided
///                                  three ways by the market's split (below)
///     lp       0.20%  ( 20 bps) -> STAYS IN THE POOL, growing every share
///     house    0.40%  ( 40 bps) -> Sigma treasury
///                        ------
///     total    1.30%  (130 bps)
///
/// THE CREATOR LEG IS DIVIDED BY THE LAUNCH'S SPLIT, NEVER ADDED TO. The curve
/// recorded three whole-bps shares at creation — `teamBps` to the team wallet,
/// `devBps` to the creator (or their Big Red vault), `holdersBps` to the
/// token's holders — summing to CREATOR_FEE_BPS, and this pool reads that
/// record from its launchpad on every swap (`splits(address)`, by staticcall)
/// and cuts each share as a RATIO of the leg: `cut = leg × share / 70`, team
/// and holders floored, dev the remainder. House is whole at 0.40% whatever
/// the split says; the trader pays 1.30% whatever the split says.
///
/// THREE RECIPIENTS — ONE FIXED HERE, TWO READ LIVE:
///   · dev     -> `creatorLegRecipient`, set ONCE by the launchpad at seed():
///                the creator, or the Big Red vault when one is attached, so
///                the redirect survives graduation;
///   · holders -> `goldToken`, told by the launchpad before seed() on a market
///                with a holders share; the token pulls it and reflects it,
///                and inside the token's hour it is WAIVED back to the trader;
///   · team    -> the split's `teamWallet`, read from the curve on each swap.
///
/// ⚠️ THIS BLOCK PREVIOUSLY DESCRIBED A FOUR-LEG 60/20/10/40, the 10 bps
/// "referral" carved from the creator and folded back when nobody was named —
/// and before that a house that went 0.65% -> 0.30% to fund the leg. The
/// fee-split pivot (docs/fee-split-pivot-2026-10-11.md §6.6) retired the
/// referral constant on both venues: the partner's share is `teamBps` of the
/// leg, whatever the creator chose. The trader's total is the one thing that
/// did not move through any of these changes.
///
/// ============================================================================
/// ⚠️ THE SPLIT IS THE MARKET'S, NOT THE SWAPPER'S (D8)
/// ============================================================================
/// THE REFERRER ARGUMENT ON BOTH SWAPS IS RETIRED AND IGNORED. This pool used
/// to honour whatever address the sender of the swap put in that argument, and
/// that is how a team wallet FAILED TO SURVIVE GRADUATION: the creator named it
/// once on the curve, every bonding trade paid it, and then the market migrated
/// here and the next trader's word won — the creator's own money, on a market
/// already delegated in public, pointed anywhere by anybody, every swap. The
/// only partner this pool honours is the one the curve recorded at creation,
/// in the split. The argument stays in the ABI, ignored, exactly as the curve
/// kept it on `buy`/`sell` for the same reason — see `_launchSplit`.
///
/// THE SOLANA SIDE OF THIS RULE HAS A CASE EVM DOES NOT. sigma-dex's Tier 2
/// pools are permissionless and created with `creator = Pubkey::default()`:
/// they are not Sigma-launched, they have no split, and their per-trade
/// referrer is deliberately left alone. There is no such pool here — the
/// constructor rejects a zero `creator_` — so this contract needs no branch
/// for it.
///
/// Solana's equivalent standard tier is 50 creator / 20 lp / 60 house, divided
/// by the same three-way split with LEG_BPS = 50. Both chains total 130 bps,
/// both give LPs 20 bps, and on both the split divides the creator leg and
/// never Sigma's. ⚠️ DO NOT "HARMONIZE" THESE. The end states are 70/20/40
/// here and 50/20/60 there, on purpose. Total and LP share are what a trader
/// and an LP actually compare, and those match across the two chains.
///
/// ============================================================================
/// ANY QUOTE ASSET (Stage 4, 2026-11-06)
/// ============================================================================
/// `quote` is address(0) for native ETH — every pool the shared curve deploys,
/// and every native SigmaMarket's — or the approved ERC-20 a SigmaMarket was
/// launched against (a stock token, a stablecoin). One code path: the swap,
/// liquidity, claim and skim bodies take an AMOUNT instead of reading
/// msg.value, and the only branch is in `_pullQuote` / `_pushQuote` /
/// `_quoteBalance`. The ETH entry points keep their selectors and refuse an
/// ERC-20 pool; `swapExactQuoteForToken` and `addLiquidityWithQuote` are the
/// ERC-20 twins and refuse a native pool. An ERC-20 pull is MEASURED and must
/// deliver exactly what was asked (a fee-on-transfer quote reverts). Prices are
/// quote units per token base unit × `priceScale` = 1e18 × 10^(18 − decimals),
/// exactly 1e18 on ETH, so a 6-decimal quote's TWAP is not truncated and a
/// quote-generic SigmaBigRed reads the same scale.
///
/// The ERC-20 calls are inlined rather than imported from SigmaQuoteTransfer:
/// scripts/evm/verify-attestation.mjs §5 compiles a shadow copy of this file
/// from contracts/evm/mocks, where a relative import does not resolve.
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
    /// @notice A one-shot configuration was written a second time.
    error AlreadySet();
    /// @notice setGoldToken was handed an address that is not this pool's token.
    error WrongToken();
    /// @notice A swap or liquidity call landed after its caller's deadline.
    error Expired();
    /// @notice The call's quote does not match this pool's: an ETH entry point
    ///         on an ERC-20 pool, an ERC-20 one on a native pool, or ETH sent
    ///         to an ERC-20 pool.
    error QuoteMismatch();
    /// @notice An ERC-20 quote delivered a different amount than was moved
    ///         (fee-on-transfer, or a hook that moved balance).
    error QuoteDeliveryMismatch();
    /// @notice The quote does not answer decimals() with a value in 0..18.
    error QuoteInvalid();

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant SWAP_FEE_BPS = 130; // 1.30% total
    uint16 public constant CREATOR_FEE_BPS = 70; // 0.70% — the creator leg, and the denominator of its split
    uint16 public constant LP_FEE_BPS = 20; // 0.20% — retained, grows every share
    uint16 public constant HOUSE_FEE_BPS = 40; // 0.40% — Sigma's leg, whole
    /// @notice Averaging window of `twapPrice` (one to two windows of history).
    uint32 public constant TWAP_PERIOD = 30 minutes;
    /// @notice The price scale at 18 quote decimals. This pool's own scale is
    ///         `priceScale`; on ETH they are equal.
    uint256 public constant PRICE_SCALE = 1e18;
    /// @notice address(0) = native ETH; otherwise the ERC-20 quote.
    address public immutable quote;
    /// @notice Every price this pool reports is quote units per token base
    ///         unit × priceScale (= wei × 1e18 on ETH): 1e18 × 10^(18 − decimals).
    uint256 public immutable priceScale;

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

    /// @notice Who receives the DEV SHARE of every swap's creator leg: the
    ///         creator, or the Big Red vault when the market has one.
    ///
    /// ⚠️ SET BY THE LAUNCHPAD AT SEED, NOT BY THE DEPLOYER. The curve knows
    /// whether the market has a Big Red vault attached (Market.bigRed), and
    /// that redirect has to survive graduation — otherwise the buyback a
    /// creator advertised silently stops at exactly the moment volume moves to
    /// the AMM. Taking it from an operator CLI flag instead made the immutable
    /// on-chain redirect defeatable by a typo, and permanently: creator was
    /// immutable, seed() is one-shot and migrate() is one-shot, so a wrong
    /// value could never be corrected.
    ///
    /// ⚠️ THE DEV SHARE ONLY, WRITTEN AS HANDED. seed() used to REWRITE the
    /// argument to `goldToken` on a Gold pool (and to the pool itself on a
    /// rebate-kind pool) so the splitter could credit "the one recipient". Under
    /// the split a Gold pool has THREE recipients and the holders' is
    /// `goldToken`'s own field, so the argument is written as the curve handed
    /// it — one write, no rewrite — and a 0/35/35 launch's dev share reaches
    /// its creator rather than its holders.
    address public creatorLegRecipient;

    /// @notice Set when this pool's token is a SigmaGoldToken — the market has
    ///         a holders share. That share is credited HERE on every swap,
    ///         pulled by the token and reflected, and WAIVED back to the
    ///         trader inside the token's hour. address(0) for a market with no
    ///         holders share, where `_launchSplit` folds any holders figure
    ///         into the dev share rather than credit an address nothing claims.
    ///
    /// ⚠️ TOLD BY THE LAUNCHPAD BEFORE seed(), one-shot. The hour rule runs
    /// AFTER `_routeFee`, never inside it: that splitter is pinned line by line
    /// by scripts/evm/harness-fee-split.mjs so no second rate can hide in it.
    /// So the splitter credits the holders share here as on every other swap,
    /// and `_takeBackGoldLeg` then reverses exactly that credit and hands it to
    /// the trader in the same call.
    address public goldToken;
    bool public seeded;
    /// @notice Real reserves. Tracked rather than read from balanceOf so a
    ///         donated transfer cannot silently move the price — the classic
    ///         way a naive AMM gets its first trade stolen.
    uint256 public reserveQuote;
    uint256 public reserveToken;

    uint256 public totalShares;

    /// @notice `reserveQuote` as it stood at the END of the previous block, for
    ///         any caller that must not be fooled by same-block depth.
    ///
    /// ⚠️ SPOT DEPTH IS CALLER-INFLATABLE AND SigmaBigRed's MEV BOUND DEPENDS ON IT.
    /// MAX_FIRE_BPS_OF_DEPTH caps a permissionless Big Red firing at 0.5% of
    /// pool depth, which is only a bound if depth is honest. It is a spot
    /// reserve, so an attacker can add JIT liquidity in the SAME transaction to
    /// raise it arbitrarily: pump the price, add flash-loaned liquidity until
    /// 0.5% of the inflated depth exceeds the vault's whole balance, fire, take
    /// the other side as the majority LP, unwind. The size cap is what makes a
    /// sandwich unprofitable, and inflating the denominator removes it.
    ///
    /// A snapshot cannot be manipulated by anything inside one block: the first
    /// mutating call of a block records the reserve as it was BEFORE that
    /// block's changes, and later calls in the same block do not move it.
    uint256 private _prevBlockReserveQuote;
    uint256 private _lastTouchBlock;

    /// ⚠️ THE PRE-BLOCK SNAPSHOT IS SCOPED TO ONE BLOCK, AND THAT IS NOT ENOUGH.
    /// The comment above is true as far as it goes — nothing inside a block can
    /// move `_prevBlockReserveQuote`. But the snapshot is refreshed to the END
    /// of the previous block, so it INHERITS any depth added in that block.
    ///
    /// Measured against the compiled bytecode: attacker adds 400 ETH of JIT
    /// liquidity in block N (spot 4.209 -> 463.609 ETH; a same-block fire is
    /// still clamped, which is the shipped fix working). In block N+1, nothing
    /// has touched the pool, so reserveQuotePrevBlock() returns the LIVE,
    /// inflated reserve — and if the attacker trades first instead, the
    /// snapshot becomes the END of block N, also inflated. Either way a
    /// permissionless AUTO firing then spends the vault's entire balance:
    /// 1.994 ETH against an honest 0.021 ETH cap, 94.76x.
    ///
    /// So depth that is NEW does not count toward the bound at all until it has
    /// survived LIQUIDITY_MATURITY_BLOCKS. `_preAddReserveQuote` is the reserve
    /// as it stood before the most recent liquidity addition, and while that
    /// addition is still maturing it is a third floor under the bound.
    uint256 private _preAddReserveQuote;
    uint256 private _lastAddBlock;
    /// @dev The block at which `_preAddReserveQuote` was FIRST taken.
    ///
    /// ⚠️ WITHOUT THIS THE CARRY RENEWED ITSELF FOREVER. The anti-laundering
    ///    rule kept the older, lower snapshot whenever the previous add was
    ///    still maturing — and then reset `_lastAddBlock` to the current block,
    ///    which re-opened a fresh window around the SAME old figure. There was
    ///    no chain-length cap and no minimum add size, and `addLiquidity` mints
    ///    on `min(byQuote, byToken)`, so `addLiquidity{value: 1}(6900, 0)`
    ///    succeeds for gas plus dust and the wei is refunded on the same call.
    ///    One dust add every 599 blocks (~2 h of L1 blocks on Robinhood) pinned the bound at the
    ///    graduation seed permanently. Simulated against this exact arithmetic,
    ///    seed 4.2 ETH with 100 ETH of real liquidity added and 80 dust adds:
    ///
    ///      unbounded carry : bound   4.20 ETH -> Big Red cap 0.0210 ETH
    ///      bounded by age  : bound 104.20 ETH -> Big Red cap 0.5210 ETH
    ///
    ///    and the suppression grows without limit as the pool deepens. That is
    ///    a gas-only throttle on every firing, and because `minAutoFire` scales
    ///    off the SAME depth, `_autoFillIsReal` still passes — so the one-shot
    ///    AUTO latch burns at an attacker-chosen size and `autoFired` is set
    ///    permanently. The comment above says a wrong value "costs a
    ///    conservative firing and never an oversized one"; that reasoning
    ///    assumes the depression is transient, which is exactly what the
    ///    unbounded chain defeated.
    ///
    ///    Measured from the FIRST snapshot in a chain and never renewed, so the
    ///    carry expires after LIQUIDITY_MATURITY_BLOCKS however many adds land
    ///    inside it. Laundering across tranches is still blocked within the
    ///    window; past it, every tranche has served the full maturity the rule
    ///    asks for, which is the property being bought.
    uint256 private _preAddBlock;

    /// @dev Quote put in by liquidity additions in the chain that began at
    ///      `_preAddBlock`, in total and per provider.
    ///
    /// ⚠️ A RESTART USED TO PROMOTE THE EXPIRING CHAIN'S OWN TRANCHES. When a
    ///    chain aged out, the next add snapshotted the LIVE reserve — every
    ///    tranche the old chain had added included, one added a single block
    ///    earlier among them. 400 ETH at chain-age 599 and a dust add at 600
    ///    made the bound read 404.2 ETH: a permissionless AUTO firing could
    ///    spend the vault's whole 1.994 ETH against an honest 0.021 ETH cap,
    ///    ~95x, for ONE block of capital exposure. The restart now subtracts
    ///    what the chain added while its newest addition is still maturing.
    ///    The per-provider figure lets a withdrawal take its OWN tranche back
    ///    out, so add-X-remove-X leaves nothing behind to throttle a restart.
    uint256 private _chainAddedQuote;
    mapping(address => uint256) private _chainAddedBy;
    mapping(address => uint256) private _chainStartOf;

    /// @notice Blocks a liquidity addition must survive before it counts toward
    ///         the Big Red fire bound, as counted by Solidity's `block.number`.
    ///
    /// ⚠️ ON ROBINHOOD (ARBITRUM NITRO) `block.number` IS ETHEREUM'S L1 BLOCK,
    ///    NOT ROBINHOOD'S 0.1 s BLOCK. Measured 2026-11-14 on 4663 and 46630
    ///    (NUMBER opcode == header l1BlockNumber; ~12.1 s per L1 block), so 600
    ///    here is ~2 HOURS, not the ~60 s an earlier note claimed. Founder
    ///    decision 2026-11-14 (docs/robinhood-block-clock-2026-11-14.md): keep
    ///    the Ethereum clock. It is strictly more conservative (see below),
    ///    and the same bytecode means the same thing on Ethereum mainnet. A
    ///    retune of this constant ships with a pool redeploy, never as a patch.
    ///
    /// @dev    This bounds SIZE, not correctness: it can only ever LOWER the
    ///         cap, never raise it, so a wrong value costs a conservative
    ///         firing and never an oversized one. A firing clamped to nothing
    ///         REVERTS on the `_autoFillIsReal` floor with the latch still
    ///         armed, so waiting is always available and nothing is burned.
    uint256 public constant LIQUIDITY_MATURITY_BLOCKS = 600;
    mapping(address => uint256) public shares;
    /// @notice Shares minted for the seed and BURNED — counted in totalShares
    ///         so later LPs dilute correctly, but credited to no address, so no
    ///         party can ever redeem them.
    uint256 public lockedShares;

    mapping(address => uint256) public claimable;

    /// @notice Sum of every open `claimable` balance.
    ///
    /// ⚠️ WITHOUT THIS, skim() COULD NOT TELL A DONATION FROM SOMEONE'S FEES.
    /// The contract's ETH balance is reserveQuote PLUS every unclaimed fee leg,
    /// so `balance - reserveQuote` is not surplus — it is surplus plus other
    /// people's money. Tracking the total is what makes the surplus a real
    /// figure rather than an over-estimate that would drain claim balances.
    uint256 public totalClaimable;

    /// @notice Token-denominated pull balances. Mirrors `claimable`, and exists
    ///         for exactly one reason: skim() needs somewhere to put surplus
    ///         TOKENS, and pushing them to the treasury would be a transfer to
    ///         an address this contract cannot verify accepts them.
    mapping(address => uint256) public claimableToken;

    /// @notice Sum of every open `claimableToken` balance, for the same reason
    ///         `totalClaimable` exists: without it skim() would re-credit a
    ///         surplus it had already routed, on every call.
    uint256 public totalClaimableToken;

    uint256 private _lock = 1;

    /// @dev Uniswap-v2-style cumulative price plus two checkpoints at least
    ///      TWAP_PERIOD apart. See `twapPrice`.
    uint256 private _priceCumulative;
    uint64 private _cumulativeUpdatedAt;
    uint256 private _olderCumulative;
    uint64 private _olderAt;
    uint256 private _newerCumulative;
    uint64 private _newerAt;
    uint256 private _seedPrice;

    event Seeded(uint256 quote, uint256 tokens, uint256 lockedShares);
    event Swap(address indexed trader, bool quoteIn, uint256 amountIn, uint256 amountOut, uint256 fee);
    event LiquidityAdded(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesMinted);
    event LiquidityRemoved(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesBurned);
    event Claimed(address indexed who, uint256 amount);
    event TokensClaimed(address indexed who, uint256 amount);
    event Skimmed(uint256 surplusQuote, uint256 surplusToken);
    event TreasuryUpdated(address treasury);
    event GoldTokenSet(address token);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address launchpad_, address token_, address creator_, address treasury_, address quote_) {
        // THREE terms: 70 + 20 + 40. It was four while the referral was its own
        // 10 bps constant; the fee-split pivot made the partner's share a ratio
        // of the 70 recorded per launch, so there is no fourth leg to sum.
        if (CREATOR_FEE_BPS + LP_FEE_BPS + HOUSE_FEE_BPS != SWAP_FEE_BPS) revert FeeSplitMismatch();
        // ⚠️ "All four are immutable" WAS FALSE OF ONE OF THEM. `treasury` has a
        // setter twelve lines below (setTreasury) and is reassigned there; the
        // other three are. The sentence told the deploying operator this was
        // their only chance to get all four right, which overstates the stakes
        // for the one that can be corrected and understates nothing — but it is
        // not true, and the operator acts on it.
        // Three are immutable; seed() also routes the pre-seed donation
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
        quote = quote_;
        uint256 dec = 18;
        if (quote_ != address(0)) {
            (bool ok, bytes memory ret) = quote_.staticcall(abi.encodeWithSignature("decimals()"));
            if (!ok || ret.length < 32) revert QuoteInvalid();
            dec = abi.decode(ret, (uint256));
            if (dec > 18) revert QuoteInvalid();
        }
        priceScale = PRICE_SCALE * 10 ** (18 - dec);
    }

    /// @notice Receive the graduation seed. One-shot, launchpad-only.
    /// @dev    The launchpad transfers the tokens and the ETH BEFORE calling
    ///         this, and then tells us HOW MUCH it sent. Reading the balance
    ///         instead — which this used to do, and which the sentence here
    ///         used to describe — let anyone set the opening price by donating
    ///         to the address first. The balance is now only a floor.
    /// @param expectedQuote  Quote the launchpad actually sent.
    /// @param expectedTokens Tokens the launchpad actually sent.
    /// @param creatorLegRecipient_ Where the DEV SHARE of the creator leg goes.
    ///        The launchpad passes Market.bigRed when a vault is attached, else
    ///        the creator's own address. The team wallet and the holders share
    ///        are not handed over: the pool reads the split from the curve.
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
        _touch();
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (creatorLegRecipient_ == address(0)) revert ZeroAmount();
        // THE ONE WRITE, AS HANDED. No rewrite of the parameter: the holders
        // share goes to `goldToken` by its own field and the team share to the
        // split's wallet, so this is the DEV recipient and nothing else.
        // scripts/verify-bigred.mjs §C4 counts this write and refuses a rewrite
        // of the parameter before it — a rewrite is a re-point by another
        // spelling.
        creatorLegRecipient = creatorLegRecipient_;
        if (expectedQuote == 0 || expectedTokens == 0) revert ZeroAmount();
        uint256 quoteBal = _quoteBalance();
        uint256 tokenBal = IERC20(token).balanceOf(address(this));
        // ⚠️ WHAT IS ALREADY OWED IS NOT PART OF THE SEED, AND NOT SURPLUS.
        // skim() is permissionless and has no `seeded` gate — deliberately, so a
        // donation sent before migration still has an exit. That means a
        // donation can ALREADY have been credited to claimable[treasury] by the
        // time this runs, while still sitting in this contract's balance. The
        // floor below used to compare the raw balance against expectedQuote, and
        // the excess below used to be `quoteBal - expectedQuote` — so the same
        // wei was credited twice, once by skim and once here.
        //
        // The result was insolvency, not merely double-counting: claimable would
        // exceed the balance, claim() sends the full amount in one _send and
        // would revert TransferFailed with no partial-claim path, and once the
        // treasury did drain, every later removeLiquidity or large sell would
        // revert too. Subtracting the open claims is what keeps
        // `balance >= reserveQuote + totalClaimable` true from the first block.
        uint256 owedQuote = totalClaimable;
        uint256 owedToken = totalClaimableToken;
        if (quoteBal < expectedQuote + owedQuote || tokenBal < expectedTokens + owedToken) {
            revert ZeroAmount();
        }

        uint256 seedQuote = expectedQuote;
        uint256 tokens = expectedTokens;
        // Anything above the seed was donated before we were called. It is NOT
        // counted into the reserves — that is the whole point — but it is not
        // left stranded either: the excess quote is credited to the treasury so
        // it has an exit, per the standing rule that every bucket needs one.
        //
        // The excess TOKENS have one now too. This used to read "crediting them
        // would need a token-claim path this contract deliberately does not
        // have", which invoked the standing rule for one asset and created an
        // exception to it for the other in the same breath. skim() routes both,
        // permissionlessly, and claimTokens() pays the token side.
        uint256 excessQuote = quoteBal - expectedQuote - owedQuote;
        if (excessQuote > 0) {
            claimable[treasury] += excessQuote;
            totalClaimable += excessQuote;
        }

        reserveQuote = seedQuote;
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
        uint256 minted = _sqrt(seedQuote * tokens);
        lockedShares = minted;
        totalShares = minted;
        seeded = true;
        // TWAP origin: the graduation price, observed at seed.
        _seedPrice = (seedQuote * priceScale) / tokens;
        _cumulativeUpdatedAt = uint64(block.timestamp);
        _newerAt = uint64(block.timestamp);
        emit Seeded(seedQuote, tokens, minted);
    }

    /* ── Swaps ─────────────────────────────────────────────────────────── */

    /// @notice Buy tokens with ETH.
    ///
    /// ⚠️ THE THIRD ARGUMENT IS RETIRED AND IGNORED (D8). It used to name a
    /// per-trade referrer who took 10 bps. The team share now goes to the
    /// wallet the creator locked into the split at creation, at the share they
    /// chose — never to an address a swapper passes. Whatever is put here
    /// changes nothing; see `_launchSplit`. House is 0.40% either way.
    ///
    /// KEPT IN THE SIGNATURE RATHER THAN REMOVED, and UNNAMED, both for the
    /// reasons the curve's `buy` gives: dropping it moves the selector, and a
    /// short call to a missing selector hits `receive()` or reverts with NO
    /// DATA, which surfaces as a bare failure with nothing to read. The name is
    /// commented out because solc is right that it is unused — that unusedness
    /// is the point, and it is load-bearing here: with no `referrer` in scope,
    /// an edit that re-routes the slice to a caller's word cannot compile.
    ///
    /// ⚠️ `deadline` IS NEW (review 2026-11-01): selector is now
    /// swapQuoteForToken(uint256,address,uint256). And `minTokensOut` is held
    /// against what the buyer RECEIVES (a Bagwork token taxes the pool ->
    /// buyer leg), which is also what this returns.
    function swapQuoteForToken(uint256 minTokensOut, address, /* referrer */ uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 out)
    {
        if (quote != address(0)) revert QuoteMismatch();
        out = _swapQuoteIn(msg.value, minTokensOut, deadline);
    }

    /// @notice Buy tokens with exactly `quoteIn` of this pool's ERC-20 quote
    ///         (approve the pool first). The same body as the ETH buy.
    function swapExactQuoteForToken(uint256 quoteIn, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 out)
    {
        if (quote == address(0)) revert QuoteMismatch();
        out = _swapQuoteIn(quoteIn, minTokensOut, deadline);
    }

    /// @dev The buy body, for either quote. `quoteIn` is msg.value on ETH and
    ///      the measured pull on an ERC-20, taken before any reserve moves.
    function _swapQuoteIn(uint256 quoteIn, uint256 minTokensOut, uint256 deadline) private returns (uint256 out) {
        _touch();
        _twapAccumulate();
        if (block.timestamp > deadline) revert Expired();
        if (!seeded) revert NotSeeded();
        if (quoteIn == 0) revert ZeroAmount();
        _pullQuote(msg.sender, quoteIn);

        // Rounded UP (review #6): no swap of any size is fee-free.
        uint256 fee = _feeUp(quoteIn);
        uint256 inAfterFee = quoteIn - fee;
        // x*y=k on real reserves. The LP leg is added to the reserve below, so
        // k grows and every share is worth more — that is how an LP is paid,
        // rather than by a transfer to them.
        out = (reserveToken * inAfterFee) / (reserveQuote + inAfterFee);
        if (out == 0) revert ZeroAmount();

        // ONE resolution, TWO readers — the splitter and the Gold reversal, so
        // the debit cannot be taken from a different party than the credit.
        (address teamWallet, uint16 teamBps, uint16 holdersBps) = _launchSplit();
        uint256 lpCut = _routeFee(fee, teamWallet, teamBps, holdersBps);
        // Gold, inside the hour: the HOLDERS share the splitter just credited
        // comes back to the buyer. The fill above was priced on the FULL fee,
        // so `out` is what any other buyer gets; only what this one keeps
        // changes. Zero on a pool with no holders share.
        uint256 waived = _takeBackGoldLeg(fee, holdersBps);
        reserveQuote += inAfterFee + lpCut;
        reserveToken -= out;

        uint256 held = IERC20(token).balanceOf(msg.sender);
        if (!IERC20(token).transfer(msg.sender, out)) revert TransferFailed();
        uint256 delivered = IERC20(token).balanceOf(msg.sender) - held;
        if (delivered < minTokensOut) revert SlippageExceeded();
        if (waived > 0) _pushQuote(msg.sender, waived);
        // amountIn and fee are what the buyer was CHARGED, net of a waived
        // leg, so amountIn − fee is still exactly what reached the reserve.
        emit Swap(msg.sender, true, quoteIn - waived, out, fee - waived);
        out = delivered;
    }

    /// @notice Sell tokens for ETH.
    ///
    /// ⚠️ THE FOURTH ARGUMENT IS RETIRED AND IGNORED (D8), exactly as on the
    /// buy side — see there for why the team share is the split's and why the
    /// slot is kept and unnamed. Retiring it on `swapQuoteForToken`
    /// alone would leave half of production volume redirectable while every
    /// assertion about the other half passed: the two paths share `_routeFee`,
    /// and one of them still honouring a caller's word is how an integrator
    /// learns the wrong rule from the ABI. The same mistake the curve's own
    /// `sell` comment records.
    ///
    /// ⚠️ `deadline` IS NEW: selector is now
    /// swapTokenForQuote(uint256,uint256,address,uint256).
    function swapTokenForQuote(uint256 tokensIn, uint256 minQuoteOut, address, /* referrer */ uint256 deadline)
        external
        nonReentrant
        returns (uint256 out)
    {
        _touch();
        _twapAccumulate();
        if (block.timestamp > deadline) revert Expired();
        if (!seeded) revert NotSeeded();
        if (tokensIn == 0) revert ZeroAmount();
        // ── PRICE WHAT ARRIVED, NOT WHAT WAS SENT ──
        // A token that carves a tax from the amount moved (SigmaBagworkToken)
        // delivers the NET of `tokensIn`. Crediting `tokensIn` to the reserve
        // would overstate it on every sell AND pay the seller for tokens the
        // pool never received, until the pool could not cover what it claims
        // to hold — the same drain programs/sigma-dex/src/lib.rs names in its
        // mint-extension guard, and the same fix.
        //
        // For a plain token `received == tokensIn` and nothing below changes.
        // This is not Bagwork code and it exempts nothing: it is the pool
        // declining to believe a number it did not measure. The view quote
        // further down is deliberately NOT changed — a quote prices the amount
        // the caller asks about, which is what they will send.
        uint256 held = IERC20(token).balanceOf(address(this));
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensIn)) revert TransferFailed();
        uint256 received = IERC20(token).balanceOf(address(this)) - held;
        if (received == 0) revert ZeroAmount();

        uint256 gross = (reserveQuote * received) / (reserveToken + received);
        // ⚠️ REJECT A ZERO-OUTPUT SELL. The buy side has this
        // (`if (out == 0) revert ZeroAmount();`) and the sell side did not, so a
        // sell whose gross floors to 0 SUCCEEDED: the trader's tokens were
        // absorbed into reserveToken and they received nothing, with
        // minQuoteOut = 0 the default. Guarding `gross` rather than the
        // post-fee `out` mirrors programs/sigma-dex/src/lib.rs:398
        // (`require!(out_gross > 0, DexError::ZeroOutput)`).
        //
        // ⚠️ THE SECOND BENEFIT THIS USED TO CLAIM DESCRIBES AN EMPTY SET.
        // It said guarding `gross` "also rejects a trade whose entire output is
        // eaten by the fee". At SWAP_FEE_BPS = 130 with floor division,
        // `gross - (gross * 130) / 10000` is zero for exactly one input: zero.
        // That holds for ANY rate below 10000 — floor division cannot take the
        // whole of a positive gross — so it survived the referral carve-out
        // moving the legs, and it is a stronger statement than the hand-checked
        // 1..200,000 range this used to cite, which was computed at the old 125
        // and would have quietly gone stale. So the two guards are equivalent
        // here and
        // the sentence advertised a property that cannot occur, which reads as
        // extra coverage the guard does not have. The mirror to the DEX is the
        // real reason, and it is enough.
        if (gross == 0) revert ZeroAmount();
        uint256 fee = _feeUp(gross);
        out = gross - fee;
        // With the fee rounded UP a 1-wei gross is all fee; refuse it rather
        // than take the seller's tokens for nothing.
        if (out == 0) revert ZeroAmount();
        if (out < minQuoteOut) revert SlippageExceeded();

        // Resolved once and handed to both, as on the buy side.
        (address teamWallet, uint16 teamBps, uint16 holdersBps) = _launchSplit();
        uint256 lpCut = _routeFee(fee, teamWallet, teamBps, holdersBps);
        // Gold, inside the hour: the seller is paid the HOLDERS share together
        // with the net quote — it was cut from THEIR gross and nobody keeps
        // it. The floor above was checked on the net figure, so this only
        // ever pays more than was promised.
        uint256 waived = _takeBackGoldLeg(fee, holdersBps);
        reserveToken += received;
        // The pool gives up `gross` and keeps the LP leg, exactly mirroring the
        // buy side.
        reserveQuote = reserveQuote - gross + lpCut;

        out += waived;
        _pushQuote(msg.sender, out);
        // `received`, not `tokensIn`: what the pool absorbed, so amountIn /
        // amountOut is the price it actually traded at. Equal for a plain
        // token, and the Solana venue's SwapEvent keeps the same discipline.
        emit Swap(msg.sender, false, received, out, fee - waived);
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

    ///
    /// ⚠️ `deadline` IS NEW: selector is now addLiquidity(uint256,uint256,uint256).
    /// ⚠️ THE AMOUNTS TAKEN ROUND UP (review EVM-8): `quoteUsed`/`tokensUsed`
    /// were floored, so a dust add could mint shares worth ~1 wei for 0 quote.
    /// Ceiling them is still within what was sent: minted <= floor(q*S/R), so
    /// ceil(minted*R/S) <= q.
    function addLiquidity(uint256 tokensIn, uint256 minShares, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 minted)
    {
        if (quote != address(0)) revert QuoteMismatch();
        minted = _addLiquidity(msg.value, tokensIn, minShares, deadline);
    }

    /// @notice `addLiquidity` on an ERC-20 pool: offers up to `quoteIn` (approve
    ///         the pool first); only the matching amount is pulled, so there is
    ///         no refund leg.
    function addLiquidityWithQuote(uint256 quoteIn, uint256 tokensIn, uint256 minShares, uint256 deadline)
        external
        nonReentrant
        returns (uint256 minted)
    {
        if (quote == address(0)) revert QuoteMismatch();
        minted = _addLiquidity(quoteIn, tokensIn, minShares, deadline);
    }

    /// @dev The add body, for either quote. `quoteIn` is what was OFFERED: on
    ///      ETH it arrived as msg.value and the excess is refunded; on an
    ///      ERC-20 exactly `quoteUsed` is pulled, after the amounts are final.
    function _addLiquidity(uint256 quoteIn, uint256 tokensIn, uint256 minShares, uint256 deadline)
        private
        returns (uint256 minted)
    {
        _touch();
        _twapAccumulate();
        if (block.timestamp > deadline) revert Expired();
        if (!seeded) revert NotSeeded();
        if (tokensIn == 0 || quoteIn == 0) revert ZeroAmount();

        minted = quoteAddLiquidity(quoteIn, tokensIn);
        if (minted == 0) revert ZeroAmount();
        if (minted < minShares) revert SlippageExceeded();

        // Take only the matching amounts; refund the rest of the ETH.
        uint256 quoteUsed = _mulDivUp(minted, reserveQuote, totalShares);
        uint256 tokensUsed = _mulDivUp(minted, reserveToken, totalShares);
        uint256 held = IERC20(token).balanceOf(address(this));
        if (!IERC20(token).transferFrom(msg.sender, address(this), tokensUsed)) revert TransferFailed();
        uint256 received = IERC20(token).balanceOf(address(this)) - held;
        if (received != tokensUsed) {
            // A tax-on-movement token delivered less than was asked for. Mint
            // shares for what ARRIVED, re-derived by the one minting rule
            // above, and take the matching quote for that; the reserve below is
            // credited with `received`, which is what the pool holds. Re-checks
            // `minShares`, because a taxed deposit buys fewer shares than the
            // quote implied and the provider's bound is where they say how many
            // fewer is acceptable. A plain token never enters this branch.
            minted = quoteAddLiquidity(quoteIn, received);
            if (minted == 0) revert ZeroAmount();
            if (minted < minShares) revert SlippageExceeded();
            quoteUsed = _mulDivUp(minted, reserveQuote, totalShares);
            tokensUsed = received;
        }

        // ── RECORD THE PRE-ADD DEPTH, AND DO NOT LET TRANCHES LAUNDER IT ──
        // Taken BEFORE the reserve grows. If an addition is already maturing,
        // the OLDER (lower) figure is kept: otherwise an attacker splits the
        // add in two and the second tranche's "pre-add" snapshot already
        // contains the first, which is the same laundering one level down.
        {
            uint256 preAdd = reserveQuote;
            // Carry the older, lower figure only while THAT SNAPSHOT is itself
            // still inside the maturity window. Keying this on _lastAddBlock
            // let each new add re-arm the window around the same old figure,
            // which made the carry unbounded — see _preAddBlock above.
            if (
                _preAddBlock != 0 &&
                block.number - _preAddBlock < LIQUIDITY_MATURITY_BLOCKS &&
                _preAddReserveQuote < preAdd
            ) {
                preAdd = _preAddReserveQuote;
                // _preAddBlock deliberately NOT touched: the carry does not
                // renew itself. This is the whole fix.
            } else {
                // Exclude what the expiring chain added while its newest
                // addition is still maturing. Conservative — an early tranche
                // may already have served its window — and a MINIMUM, so it can
                // only lower the bound. Once the newest is mature, all are.
                uint256 immature =
                    _preAddBlock != 0 && block.number - _lastAddBlock < LIQUIDITY_MATURITY_BLOCKS
                        ? _chainAddedQuote
                        : 0;
                preAdd = preAdd > immature ? preAdd - immature : 0;
                _preAddBlock = block.number;
                _chainAddedQuote = 0;
            }
            _preAddReserveQuote = preAdd;
            _lastAddBlock = block.number;
            _chainAddedQuote += quoteUsed;
            if (_chainStartOf[msg.sender] != _preAddBlock) {
                _chainStartOf[msg.sender] = _preAddBlock;
                _chainAddedBy[msg.sender] = 0;
            }
            _chainAddedBy[msg.sender] += quoteUsed;
        }

        // ERC-20: pull exactly the matching side, measured, before the
        // reserves are credited. ETH: it is already here (msg.value).
        if (quote != address(0)) _pullQuote(msg.sender, quoteUsed);

        shares[msg.sender] += minted;
        totalShares += minted;
        reserveQuote += quoteUsed;
        reserveToken += tokensUsed;

        if (quote == address(0) && quoteIn > quoteUsed) _pushQuote(msg.sender, quoteIn - quoteUsed);
        emit LiquidityAdded(msg.sender, quoteUsed, tokensUsed, minted);
    }

    /// @notice Burn shares and take back the underlying pair.
    /// @dev    Seed shares have no holder, so the launch's own liquidity can
    ///         never be redeemed through here by anyone.
    /// @param minQuoteOut  Floor on the ETH leg. `remove_liquidity` in
    ///        programs/sigma-dex takes `min_sol_out` and `min_token_out` and
    ///        enforces both; the port took neither, so a burn was priced at
    ///        whatever ratio the pool happened to be in when the call landed.
    ///        A swap earlier in the same block skews it and the withdrawal
    ///        returns an arbitrarily different composition with no way to say
    ///        no. Pro-rata redemption is close to value-neutral, so this is a
    ///        composition guard rather than a theft guard — but it is a
    ///        `require!` the Rust has and the port did not.
    /// @param minTokensOut Floor on the token leg.
    /// @param deadline NEW: selector is now
    ///        removeLiquidity(uint256,uint256,uint256,uint256).
    function removeLiquidity(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 quoteOut, uint256 tokensOut)
    {
        _touch();
        _twapAccumulate();
        if (block.timestamp > deadline) revert Expired();
        if (shareAmount == 0) revert ZeroAmount();
        if (shares[msg.sender] < shareAmount) revert InsufficientShares();

        quoteOut = (shareAmount * reserveQuote) / totalShares;
        tokensOut = (shareAmount * reserveToken) / totalShares;
        if (quoteOut < minQuoteOut || tokensOut < minTokensOut) revert SlippageExceeded();

        // A provider withdrawing inside the chain their tranche was added in
        // takes it back out of the chain's immature total — never more than
        // they put in, and never another provider's. See _chainAddedQuote.
        if (_preAddBlock != 0 && _chainStartOf[msg.sender] == _preAddBlock) {
            uint256 mine = _chainAddedBy[msg.sender];
            uint256 taken = quoteOut < mine ? quoteOut : mine;
            _chainAddedBy[msg.sender] = mine - taken;
            _chainAddedQuote = _chainAddedQuote > taken ? _chainAddedQuote - taken : 0;
        }

        shares[msg.sender] -= shareAmount;
        totalShares -= shareAmount;
        reserveQuote -= quoteOut;
        reserveToken -= tokensOut;

        if (!IERC20(token).transfer(msg.sender, tokensOut)) revert TransferFailed();
        _pushQuote(msg.sender, quoteOut);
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

    /// @notice Told once, by the launchpad, BEFORE seed(): this pool's token is
    ///         a SigmaGoldToken and the market has a holders share. See
    ///         `goldToken` for what that changes.
    /// @dev    Takes the address rather than a bare flag so a trace says which
    ///         token the pool was told about — and refuses any address but its
    ///         own token, since there is exactly one it could be. Pre-seed only:
    ///         the rule a pool routes by must be fixed before its first swap,
    ///         or the holders share would reach the dev on the swaps before the
    ///         flag arrived and the token on the swaps after it.
    function setGoldToken(address token_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (goldToken != address(0)) revert AlreadySet();
        if (token_ == address(0)) revert ZeroAmount();
        if (token_ != token) revert WrongToken();
        goldToken = token_;
        emit GoldTokenSet(token_);
    }
    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        _pushQuote(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice Withdraw the CALLER's ETH balance to `to` (review #12/#13): a
    ///         recipient contract that cannot receive ETH is no longer stuck.
    function claimTo(address payable to) external nonReentrant {
        if (to == address(0)) revert ZeroAmount();
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        _pushQuote(to, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice Withdraw the CALLER's token balance to `to`.
    function claimTokensTo(address to) external nonReentrant {
        if (to == address(0)) revert ZeroAmount();
        uint256 amount = claimableToken[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimableToken[msg.sender] = 0;
        totalClaimableToken -= amount;
        if (!IERC20(token).transfer(to, amount)) revert TransferFailed();
        emit TokensClaimed(msg.sender, amount);
    }

    /// @notice Claim token-denominated balances (surplus routed by `skim`).
    function claimTokens() external nonReentrant {
        uint256 amount = claimableToken[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimableToken[msg.sender] = 0;
        totalClaimableToken -= amount;
        if (!IERC20(token).transfer(msg.sender, amount)) revert TransferFailed();
        emit TokensClaimed(msg.sender, amount);
    }

    /// @notice Route anything this contract holds beyond its tracked reserves
    ///         and open claims to the treasury's pull balance. Permissionless.
    ///
    /// ⚠️ THIS IS THE EXIT THE DONATED ASSETS DID NOT HAVE.
    /// `seed()` takes its reserves from the launchpad's ARGUMENTS, not from the
    /// balance, which is what stops a pre-seed donation setting the opening
    /// price. The cost of that is a surplus the reserves do not account for:
    ///   • tokens sent to this address before seeding — the pool address is
    ///     derivable from the deployer's nonce, so anyone could park them there;
    ///   • ETH sent to `receive()` at any time after seeding.
    /// Neither could leave. Not through a swap (bounded by the reserves), not
    /// through removeLiquidity (pro-rata of the reserves), not through claim()
    /// (which pays only credited legs). seed()'s own comment credited the excess
    /// QUOTE to the treasury "per the standing rule that every bucket needs an
    /// exit" and in the same breath left the TOKEN side with none.
    ///
    /// It does NOT fold the surplus into the reserves. That would move the
    /// price — a token donation down, an ETH donation up — which is the exact
    /// vector seed() was rewritten to close, and re-opening it after graduation
    /// is no better than before it.
    ///
    /// PULL, NOT PUSH, on both legs: the treasury is an operator-set address
    /// this contract cannot verify will accept a transfer, and a push that
    /// reverts would make the surplus unrecoverable a second time.
    function skim() external nonReentrant {
        // `totalClaimable` is what makes this subtraction honest: the ETH here
        // is the reserve PLUS everyone's unclaimed fees, and without the second
        // term "surplus" would include other people's money.
        uint256 quoteHeld = _quoteBalance();
        uint256 quoteOwed = reserveQuote + totalClaimable;
        uint256 surplusQuote = quoteHeld > quoteOwed ? quoteHeld - quoteOwed : 0;

        uint256 tokenHeld = IERC20(token).balanceOf(address(this));
        uint256 tokenOwed = reserveToken + totalClaimableToken;
        uint256 surplusToken = tokenHeld > tokenOwed ? tokenHeld - tokenOwed : 0;

        if (surplusQuote == 0 && surplusToken == 0) revert NothingToClaim();
        if (surplusQuote > 0) {
            claimable[treasury] += surplusQuote;
            totalClaimable += surplusQuote;
        }
        if (surplusToken > 0) {
            claimableToken[treasury] += surplusToken;
            totalClaimableToken += surplusToken;
        }
        emit Skimmed(surplusQuote, surplusToken);
    }

    /// @notice Depth as of the end of the previous block.
    /// @dev    If nothing has mutated the pool in THIS block, the live reserve
    ///         already IS last block's value — returning the stored snapshot
    ///         unconditionally would freeze a quiet pool at whatever it held the
    ///         last time anyone traded, and a Big Red vault could then never
    ///         fire against it.
    function reserveQuotePrevBlock() public view returns (uint256) {
        return block.number == _lastTouchBlock ? _prevBlockReserveQuote : reserveQuote;
    }

    /// @notice The depth a size bound may be taken against: the smallest of the
    ///         spot reserve, the pre-block snapshot, and — while any liquidity
    ///         addition is still maturing — the reserve as it stood BEFORE that
    ///         addition.
    ///
    /// ⚠️ THIS IS THE ONLY DEPTH A PERMISSIONLESS CALLER'S SIZE MAY BE DERIVED
    /// FROM. min(spot, prevBlock) resists liquidity added inside the firing
    /// block and nothing more; JIT depth added ONE BLOCK EARLIER was laundered
    /// straight into the "honest" denominator. Excluding immature depth is what
    /// makes the bound hold across blocks: an attacker must leave the liquidity
    /// in place for LIQUIDITY_MATURITY_BLOCKS, in public, exposed to everyone
    /// else's trades, before it raises anyone's firing cap.
    ///
    /// Every term is a MINIMUM, so this can only shrink the cap. Draining depth
    /// is therefore already safe and needs no separate handling.
    function reserveQuoteForSizeBound() public view returns (uint256) {
        uint256 depth = reserveQuote;
        uint256 prev = reserveQuotePrevBlock();
        if (prev < depth) depth = prev;
        if (_lastAddBlock != 0 && block.number - _lastAddBlock < LIQUIDITY_MATURITY_BLOCKS) {
            if (_preAddReserveQuote < depth) depth = _preAddReserveQuote;
        }
        return depth;
    }

    /// @notice Time-weighted average price: quote units per token base unit ×
    ///         `priceScale` (wei × 1e18 on ETH),
    ///         over the last one to two TWAP_PERIODs (or since seed). A price
    ///         set inside the current second carries zero weight.
    ///
    /// ⚠️ THE PRICE A PERMISSIONLESS DECISION MAY READ (review 2026-11-01).
    /// A Bagwork bag's wall valuation and a Big Red auto-fire's trigger and
    /// slippage floor all read spot before, and spot is one swap away from any
    /// value the caller likes. Zero before seed.
    function twapPrice() public view returns (uint256) {
        if (!seeded || reserveToken == 0) return 0;
        uint256 cum = _priceCumulative + _spotPriceX18() * (block.timestamp - _cumulativeUpdatedAt);
        // Newest checkpoint at least TWAP_PERIOD old (see the curve's twapPrice).
        (uint256 refCum, uint64 refAt) = (block.timestamp - _newerAt >= TWAP_PERIOD || _olderAt == 0)
            ? (_newerCumulative, _newerAt)
            : (_olderCumulative, _olderAt);
        if (block.timestamp <= refAt) return _seedPrice;
        return (cum - refCum) / (block.timestamp - refAt);
    }

    /* ── Views ─────────────────────────────────────────────────────────── */

    /// @notice The market's split as THIS POOL applies it — the team wallet
    ///         and its share, and the holders share — read live from the
    ///         launchpad, after the fail-closed folds `_launchSplit` makes. The
    ///         dev share is the leg's remainder and its recipient is
    ///         `creatorLegRecipient`.
    ///
    /// @dev    Exposed because the pool's referrer ARGUMENT no longer answers
    ///         this question and a client reading the ABI would otherwise have
    ///         to guess which surface is authoritative. A UI that shows "your
    ///         team wallet earns N bps of every trade" reads it here for the
    ///         AMM and `splits(token)` on the curve, and the two are the same
    ///         storage slot.
    function launchSplit() external view returns (address teamWallet, uint16 teamBps, uint16 holdersBps) {
        return _launchSplit();
    }

    /// @notice The ONE address this pool will ever pay a team share to: the
    ///         wallet the creator locked into the split at creation, or
    ///         address(0) when the launch has no team share.
    function launchTeamWallet() public view returns (address) {
        (address teamWallet,,) = _launchSplit();
        return teamWallet;
    }
    /// @dev On a Gold pool inside the hour `fee` is what the buyer actually
    ///      keeps paying; the waived leg comes back to them and is not part of
    ///      the fill, so `out` is unchanged. Zero adjustment everywhere else.
    ///      `out` is NET of the token's own transfer tax (a Bagwork token
    ///      taxes the pool -> buyer leg): what the buyer receives, which is
    ///      what swapQuoteForToken holds `minTokensOut` against.
    function quoteSwapQuoteForToken(uint256 quoteIn) external view returns (uint256 out, uint256 fee) {
        fee = _feeUp(quoteIn);
        uint256 inAfterFee = quoteIn - fee;
        out = (reserveToken * inAfterFee) / (reserveQuote + inAfterFee);
        out -= _tokenTax(out);
        (,, uint16 holdersBps) = _launchSplit();
        fee -= _goldWaived(fee, holdersBps);
    }

    /// @dev Mirror of swapTokenForQuote: the waived leg is paid out with the net.
    ///      Priced on what the pool RECEIVES (net of a Bagwork tax).
    function quoteSwapTokenForQuote(uint256 tokensIn) external view returns (uint256 out, uint256 fee) {
        uint256 net = tokensIn - _tokenTax(tokensIn);
        uint256 gross = (reserveQuote * net) / (reserveToken + net);
        fee = _feeUp(gross);
        out = gross - fee;
        (,, uint16 holdersBps) = _launchSplit();
        uint256 waived = _goldWaived(fee, holdersBps);
        fee -= waived;
        out += waived;
    }

    /* ── Internals ─────────────────────────────────────────────────────── */

    /// @dev The split recorded for THIS pool's token, read live from the
    ///      launchpad — `splits(address)` on SigmaBondingCurve — reduced to
    ///      what the splitter needs: the team wallet and its share, and the
    ///      holders share. The dev share is the remainder, so it is never read.
    ///
    ///      ⚠️ READ FROM THE CURVE, NOT PUSHED AT seed(). The curve already
    ///      hands this pool `creatorLegRecipient` at seed() and the obvious
    ///      symmetry would be three more arguments beside it. It is the wrong
    ///      choice: one record read by both venues cannot disagree with
    ///      itself in any order of operations, and the handover ABI stays
    ///      still — `ISigmaPool.seed`'s three arguments and the exact
    ///      expression the curve calls it with are pinned by
    ///      scripts/verify-bigred.mjs §C4, which also refuses a second `seed(`
    ///      call site. The split has no setter, so unlike the retired
    ///      `setLaunchReferral` there is no post-migration write for a pushed
    ///      copy to miss; the live read is kept for the ABI and the single
    ///      source of truth, not for staleness.
    ///
    ///      GAS: one cold external account, one cold SLOAD on the curve and
    ///      ~1k of encode/decode — the same shape as the `referralWallet(address)`
    ///      read it replaces (measured then at +5.7k on a swap, about 2% of a
    ///      180k swap). The record packs into ONE storage slot (address +
    ///      3×uint16 + uint8 = 27 bytes), so the split costs the curve one
    ///      SLOAD, not five.
    ///
    ///      ⚠️ A STATICCALL, NOT AN INTERFACE, FOR THE REASON `_goldWaived`
    ///      GIVES AT LENGTH: this file must declare exactly ONE top-level
    ///      contract, because scripts/evm/verify-attestation.mjs §5 plants a
    ///      shadow copy under contracts/evm/mocks and requires the refusal to
    ///      name "SigmaPool" — a second declaration collides first and sends
    ///      that gate red for an unrelated reason.
    ///
    ///      FAILS CLOSED, INTO THE DEV SHARE, AND CAN NEVER REVERT A SWAP. A
    ///      launchpad that does not answer `splits(address)` — an EOA, or a
    ///      pool deployed against something that is not this curve — returns
    ///      empty returndata, which reads as the all-dev split: the creator
    ///      keeps the whole leg. The five words are decoded as plain uint256
    ///      and narrowed by cast, so no returndata shape can revert here. And
    ///      two of the record's own invariants are re-checked rather than
    ///      trusted: a team share with no wallet, or a holders share on a pool
    ///      that was never told its Gold token, would credit address(0) —
    ///      money nobody can claim — so each folds into the dev share. The
    ///      curve writes neither (`createLaunchSplit` refuses the first and
    ///      `_migrateInto` always makes the second introduction), so on a
    ///      Sigma-launched market both folds are dead code; they are here for
    ///      the pool that is not.
    function _launchSplit() private view returns (address teamWallet, uint16 teamBps, uint16 holdersBps) {
        (bool ok, bytes memory ret) =
            launchpad.staticcall(abi.encodeWithSignature("splits(address)", token));
        if (!ok || ret.length < 160) return (address(0), 0, 0);
        (uint256 w0, uint256 w1,, uint256 w3,) =
            abi.decode(ret, (uint256, uint256, uint256, uint256, uint256));
        teamWallet = address(uint160(w0));
        teamBps = uint16(w1);
        holdersBps = uint16(w3);
        if (teamWallet == address(0)) teamBps = 0;
        if (goldToken == address(0)) holdersBps = 0;
    }

    /// @dev Credits the three shares of the creator leg and the house leg, and
    ///      RETURNS the LP leg, which the caller folds back into the reserve.
    ///      House takes the REMAINDER of the fee so integer division cannot
    ///      strand wei in a contract nobody can sweep — the lesson from the
    ///      bonding curve's stalled LP reserve — and the dev share takes the
    ///      remainder of the LEG for the same reason (T1: dust to the dev).
    ///
    ///      ⚠️ THE SPLIT HERE IS THE MARKET'S, NEVER THE CALLER'S. Both swaps
    ///      resolve it through `_launchSplit` first, so by the time this runs
    ///      it is what the creator locked in at creation (after the fail-closed
    ///      folds) — a swapper's argument has already been discarded. This
    ///      body is pinned line by line by scripts/evm/harness-fee-split.mjs
    ///      so that no second rate and no second DESTINATION can hide in it:
    ///      the only rates are the three constants, the only recipients are
    ///      the four named here.
    ///
    ///      ONE accumulator site, not one per leg. Every wei of the fee except
    ///      the LP's stays claimable — the leg's three shares and the house
    ///      remainder — so `creatorLeg + houseCut` is exact in every branch,
    ///      and the solvency invariant is easier to hold to when there is only
    ///      one credit site for the total.
    function _routeFee(uint256 fee, address teamWallet, uint16 teamBps, uint16 holdersBps)
        private
        returns (uint256 lpCut)
    {
        if (fee == 0) return 0;
        uint256 creatorLeg = (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS;
        lpCut = (fee * LP_FEE_BPS) / SWAP_FEE_BPS;
        uint256 houseCut = fee - creatorLeg - lpCut;
        uint256 teamCut = (creatorLeg * teamBps) / CREATOR_FEE_BPS;
        uint256 holdersCut = (creatorLeg * holdersBps) / CREATOR_FEE_BPS;
        uint256 devCut = creatorLeg - teamCut - holdersCut;
        if (teamCut > 0) {
            claimable[teamWallet] += teamCut;
        }
        if (holdersCut > 0) {
            claimable[goldToken] += holdersCut;
        }
        claimable[creatorLegRecipient] += devCut;
        claimable[treasury] += houseCut;
        totalClaimable += creatorLeg + houseCut;
    }

    /// @dev The HOLDERS share a Gold pool's hour waives on a fee of `fee`, or
    ///      zero: no holders share, or outside the hour. ONE definition with
    ///      THREE readers — the swaps (through _takeBackGoldLeg) and both
    ///      quote views — so the figure the UI shows and the figure the swap
    ///      returns cannot drift.
    ///
    ///      ⚠️ THE HOLDERS CUT ONLY, NOT THE WHOLE LEG (O4, 2026-10-11). This
    ///      waived the whole 70 — "nobody is paid" — which under a split would
    ///      have taken the partner's locked share away one hour a day. The
    ///      team wallet and the dev are paid inside the hour exactly as
    ///      outside; the trader's discount is `holdersBps` of the leg. The
    ///      same two-step floor as `_routeFee` (`leg = fee × 70 / 130`, then
    ///      `leg × holdersBps / 70`), so the figure equals to the wei the
    ///      holders cut the splitter just credited — on the pool exactly as
    ///      on the curve (§4: "the same hour rule").
    ///
    ///      ⚠️ A STATICCALL, NOT AN INTERFACE, AND THIS FILE DECLARES EXACTLY
    ///      ONE CONTRACT ON PURPOSE. scripts/evm/verify-attestation.mjs §5
    ///      plants a shadow copy of THIS source under contracts/evm/mocks and
    ///      requires compile.mjs to refuse on the name "SigmaPool". A second
    ///      top-level declaration here — an `interface ISigmaGoldHour` was the
    ///      first draft — is copied into the shadow too and collides FIRST,
    ///      so the refusal names the interface and the gate goes red for a
    ///      reason that has nothing to do with the attestation. The rule is
    ///      still written once, in SigmaGoldToken.isGoldHourAt; only the
    ///      binding is untyped. Fails CLOSED: a token that does not answer
    ///      waives nothing, so a swap can never revert on this read.
    function _goldWaived(uint256 fee, uint16 holdersBps) private view returns (uint256) {
        address gold = goldToken;
        if (gold == address(0) || holdersBps == 0 || fee == 0) return 0;
        (bool ok, bytes memory ret) = gold.staticcall(abi.encodeWithSignature("isGoldHour()"));
        if (!ok || ret.length < 32 || !abi.decode(ret, (bool))) return 0;
        return (((fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS) * holdersBps) / CREATOR_FEE_BPS;
    }

    /// @dev Reverse the holders share `_routeFee` just credited to the Gold
    ///      token so the caller can hand it to the trader. Runs AFTER the
    ///      splitter and never inside it — see `goldToken` for why: the
    ///      splitter's body is pinned line by line, so the hour cannot be a
    ///      branch in it. ONE debit, from the ONE party the splitter credited
    ///      the holders share to, of exactly the figure it credited a moment
    ///      ago in this call on the same fee — so it cannot underflow, and
    ///      there is no second party whose credit could be mismatched with
    ///      the debit (the shape that used to revert every in-hour swap on a
    ///      delegated market when the slice was debited from the wrong one).
    ///      The team wallet and the dev keep what the splitter gave them.
    function _takeBackGoldLeg(uint256 fee, uint16 holdersBps) private returns (uint256 waived) {
        waived = _goldWaived(fee, holdersBps);
        if (waived == 0) return 0;
        claimable[goldToken] -= waived;
        totalClaimable -= waived;
    }
    /// @dev Record the pre-block reserve on the FIRST mutating call of a block.
    ///      Called before any reserve write, so the snapshot is the value as of
    ///      the end of the previous block. On Robinhood (Nitro) "block" is
    ///      Ethereum's ~12 s L1 block, so one snapshot window spans ~110
    ///      Robinhood blocks — a stricter snapshot, kept on purpose
    ///      (docs/robinhood-block-clock-2026-11-14.md).
    function _touch() private {
        if (block.number != _lastTouchBlock) {
            _prevBlockReserveQuote = reserveQuote;
            _lastTouchBlock = block.number;
        }
    }

    function _spotPriceX18() private view returns (uint256) {
        return (reserveQuote * priceScale) / reserveToken;
    }

    /// @dev Fold the price that held since the last update into the
    ///      cumulative and roll the checkpoints. Called at the top of every
    ///      reserve-moving entrypoint, BEFORE the reserves change.
    function _twapAccumulate() private {
        if (!seeded || reserveToken == 0) return;
        uint64 nowTs = uint64(block.timestamp);
        uint64 dt = nowTs - _cumulativeUpdatedAt;
        if (dt > 0) {
            _priceCumulative += _spotPriceX18() * dt;
            _cumulativeUpdatedAt = nowTs;
        }
        if (nowTs - _newerAt >= TWAP_PERIOD) {
            _olderCumulative = _newerCumulative;
            _olderAt = _newerAt;
            _newerCumulative = _priceCumulative;
            _newerAt = nowTs;
        }
    }

    /// @dev Swap fee rounded UP. Rate unchanged (SWAP_FEE_BPS).
    function _feeUp(uint256 amount) private pure returns (uint256) {
        return (amount * SWAP_FEE_BPS + BPS_DENOMINATOR - 1) / BPS_DENOMINATOR;
    }

    function _mulDivUp(uint256 a, uint256 b, uint256 d) private pure returns (uint256) {
        return (a * b + d - 1) / d;
    }

    /// @dev The token's own transfer tax on `amount` when it is a Bagwork
    ///      token (answers taxBps()), else 0. Staticcall, fail-closed to 0,
    ///      for the one-contract-per-file reason `_goldWaived` gives.
    function _tokenTax(uint256 amount) private view returns (uint256) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSignature("taxBps()"));
        if (!ok || ret.length < 32) return 0;
        return (amount * abi.decode(ret, (uint256))) / BPS_DENOMINATOR;
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @dev Pay `amount` of the quote: ETH by `_send`, an ERC-20 by transfer
    ///      (a missing return value is accepted, a `false` one reverts).
    function _pushQuote(address to, uint256 amount) private {
        if (quote == address(0)) return _send(to, amount);
        _erc20Call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
    }

    /// @dev ERC-20 only (a no-op on ETH, which arrived as msg.value): pull
    ///      exactly `amount` from `from`, MEASURED on this pool's own balance
    ///      around a transfer it makes itself — so a donation already here is
    ///      never compared against, and a short delivery reverts.
    function _pullQuote(address from, uint256 amount) private {
        if (quote == address(0)) return;
        uint256 before = IERC20(quote).balanceOf(address(this));
        _erc20Call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
        if (IERC20(quote).balanceOf(address(this)) - before != amount) revert QuoteDeliveryMismatch();
    }

    function _erc20Call(bytes memory data) private {
        (bool ok, bytes memory ret) = quote.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    /// @dev What this pool holds of its quote. Reserves and claims are tracked
    ///      internally; this is only ever a floor (seed) or a surplus (skim).
    function _quoteBalance() private view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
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
    ///      credit reserves — a donation after seeding must not move the price.
    ///      "Not credited" used to mean "stranded forever", which is a different
    ///      thing and a worse one; skim() gives it an exit without giving it
    ///      influence over the price.
    receive() external payable {
        // An ERC-20 pool has no ETH leg: ETH sent here would have no exit.
        if (quote != address(0)) revert QuoteMismatch();
    }
}
