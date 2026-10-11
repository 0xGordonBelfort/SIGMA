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
///     creator  0.60%  ( 60 bps) -> claimable, in ETH
///     lp       0.20%  ( 20 bps) -> STAYS IN THE POOL, growing every share
///     referral 0.10%  ( 10 bps) -> claimable by the LAUNCH TEAM WALLET the
///                                  creator named at creation — not by anyone
///                                  a swapper names. See _resolvedReferrer.
///     house    0.40%  ( 40 bps) -> Sigma treasury
///                        ------
///     total    1.30%  (130 bps)
///
/// The referral leg is CARVED OUT OF THE CREATOR'S LEG, never added on top:
/// the creator went 0.70% -> 0.60% to fund it, and house is whole at 0.40%.
///
/// ⚠️ THIS BLOCK PREVIOUSLY SAID THE OPPOSITE — that house went 0.65% -> 0.30%
/// to fund the leg. That was the model this migration replaced. The trader's
/// total is the one thing that did not move through either change.
///
/// BOTH UNPAYABLE CASES FOLD TO THE CREATOR, and house is whole at 0.40% in
/// every one of them. With NO TEAM WALLET SET — the state of every pool whose
/// creator has not delegated, and so the path of every current client — the
/// creator keeps their FULL 0.70%. On a SELF-REFERRAL the slice likewise
/// returns to the creator (0.70%), so a trader passing their own address gains
/// nothing. House is a function of the fee alone, never of what a caller
/// passed. See _routeFee.
///
/// ============================================================================
/// ⚠️ THE TEAM WALLET IS THE MARKET'S, NOT THE SWAPPER'S (D8)
/// ============================================================================
/// THE REFERRER ARGUMENT ON BOTH SWAPS IS RETIRED AND IGNORED. This pool used
/// to honour whatever address the sender of the swap put in that argument, and
/// that is how a team wallet FAILED TO SURVIVE GRADUATION: the creator named it
/// once on the curve (`setLaunchReferral`), every bonding trade paid it, and
/// then the market migrated here and the next trader's word won. 10 bps of the
/// CREATOR's leg — on a market the creator had already delegated, in public,
/// to a partner who had already promoted the launch — could be pointed at any
/// address by anybody, every swap, with no badge check anywhere in the path.
///
/// The only referrer this pool honours is now the one the curve recorded at
/// creation: `referralWallet(token)` on the launchpad. The caller's argument
/// changes nothing in either state —
///   · team wallet named -> that wallet takes the 10 bps;
///   · none named        -> the creator keeps their whole 0.70%.
/// The argument stays in the ABI, ignored, exactly as the curve kept it on
/// `buy`/`sell` for the same reason — see _resolvedReferrer.
///
/// THE SOLANA SIDE OF THIS RULE HAS A CASE EVM DOES NOT. sigma-dex's Tier 2
/// pools are permissionless and created with `creator = Pubkey::default()`:
/// they are not Sigma-launched, they have no recorded team wallet, and their
/// per-trade referrer is deliberately left alone. There is no such pool here —
/// the constructor rejects a zero `creator_` — so this contract needs no
/// branch for it, which is the same thing _routeFee already says about the
/// creatorless fold.
///
/// ⚠️ THIS BLOCK PREVIOUSLY SAID NO REFERRER MADE HOUSE TAKE 0.50%. That was
/// the implemented behaviour and it was the defect: Sigma realised 50 bps and
/// the creator 60 on the unreferred path, 10 bps short of the model above.
///
/// Solana's equivalent standard tier is 40 creator / 10 referral / 20 lp / 60
/// house. Both chains now total 130 bps, both carry a 10 bps referral leg,
/// both give LPs 20 bps, and on BOTH the referral is carved out of the
/// creator's leg rather than Sigma's. Only the creator/house division differs,
/// and it differs because the two chains started from different places: EVM's
/// house was already 0.40% and never funded a referral, so it stays there and
/// the 10 bps comes out of EVM's 0.70% creator leg. Solana's house had been
/// funding the leg, so it returns to 0.60% as the creator drops to 0.40%.
///
/// ⚠️ DO NOT "HARMONIZE" THESE. The end states are 60/20/10/40 here and
/// 40/20/10/60 there, on purpose. Total and LP share are what a trader and an
/// LP actually compare, and those match across the two chains.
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
    /// @dev Cashback and Gold both claim the creator leg — Cashback redirects
    ///      it to the trader, Gold waives it inside the hour and streams it to
    ///      holders outside — so a pool holds at most one, and each
    ///      post-splitter hook assumes the other is a no-op.
    error KindConflict();

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant SWAP_FEE_BPS = 130; // 1.30% total
    uint16 public constant CREATOR_FEE_BPS = 60; // 0.60% — 70 less the 10 it funds
    uint16 public constant LP_FEE_BPS = 20; // 0.20% — retained, grows every share
    uint16 public constant REFERRAL_FEE_BPS = 10; // 0.10% — carved out of the CREATOR's leg
    uint16 public constant HOUSE_FEE_BPS = 40; // 0.40% — Sigma's leg, whole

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

    /// @notice Who receives the creator leg of every swap: 0.60% when a team
    ///         wallet takes its slice, and the whole 0.70% whenever that slice
    ///         folds back — no team wallet named, or a trader self-referring.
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
    /// @notice Cashback launch kind — a binary fork locked at creation: the
    ///         creator's leg (the 70, or 60 beside a named partner's 10) is
    ///         redirected to the trader who paid it, pull-claimable. Sigma's
    ///         40 and the LP's 20 are a plain pool's to the wei. Told by the
    ///         launchpad BEFORE seed(), the `goldToken` precedent. When set,
    ///         seed() rewrites `creatorLegRecipient` to address(this) — a
    ///         STAGING slot nothing can ever claim — so the pinned splitter
    ///         still credits exactly one recipient, and `_rebateCashbackLeg`
    ///         moves that credit to the trader after every swap.
    bool public cashback;

    /// @notice Set when this pool's token is a SigmaGoldToken: the creator leg
    ///         reflects to holders and is WAIVED inside the creator's hour.
    ///         address(0) for every other market.
    ///
    /// ⚠️ TOLD BY THE LAUNCHPAD BEFORE seed(), AND READ BY seed(). For a Gold
    /// market the creator leg's recipient IS the token — that is where the
    /// holders' reflections are pulled from. The launchpad's seed call still
    /// names the market's creator (its recipient expression is pinned by
    /// scripts/verify-bigred.mjs §C4 and cannot grow a third arm), so seed()
    /// reads THIS field and overrides the argument. One write to
    /// creatorLegRecipient, as that gate also requires; the Gold case changes
    /// what is written, not where.
    ///
    /// The hour rule runs AFTER `_routeFee`, never inside it: that splitter is
    /// pinned line by line by scripts/evm/harness-fee-split.mjs so no second
    /// rate can hide in it. So the splitter credits the full leg to the token
    /// as on every other swap — and the referral slice carved from it to
    /// whoever the splitter paid — and `_takeBackGoldLeg` then reverses
    /// exactly those two cuts and hands them to the trader in the same call.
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
    ///    One dust add every 599 blocks (~60s) pinned the bound at the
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
    ///         the Big Red fire bound. ~60s at Robinhood's MEASURED 0.1009
    ///         s/block (860,000 blocks = 24h, so 600 = 60.5s).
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

    event Seeded(uint256 quote, uint256 tokens, uint256 lockedShares);
    event Swap(address indexed trader, bool quoteIn, uint256 amountIn, uint256 amountOut, uint256 fee);
    event LiquidityAdded(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesMinted);
    event LiquidityRemoved(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesBurned);
    event Claimed(address indexed who, uint256 amount);
    event TokensClaimed(address indexed who, uint256 amount);
    event Skimmed(uint256 surplusQuote, uint256 surplusToken);
    event TreasuryUpdated(address treasury);
    event GoldTokenSet(address token);
    event CashbackSet();
    event CashbackAccrued(address indexed trader, uint256 amount);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address launchpad_, address token_, address creator_, address treasury_) {
        // FOUR terms since the referral became a real on-chain leg. At three it
        // would revert here on every deploy: 60 + 20 + 40 = 120 != 130.
        if (
            CREATOR_FEE_BPS + LP_FEE_BPS + REFERRAL_FEE_BPS + HOUSE_FEE_BPS != SWAP_FEE_BPS
        ) revert FeeSplitMismatch();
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
    }

    /// @notice Receive the graduation seed. One-shot, launchpad-only.
    /// @dev    The launchpad transfers the tokens and the ETH BEFORE calling
    ///         this, and then tells us HOW MUCH it sent. Reading the balance
    ///         instead — which this used to do, and which the sentence here
    ///         used to describe — let anyone set the opening price by donating
    ///         to the address first. The balance is now only a floor.
    /// @param expectedQuote  Quote the launchpad actually sent.
    /// @param expectedTokens Tokens the launchpad actually sent.
    /// @param creatorLegRecipient_ Where the 0.60% creator leg goes. The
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
        _touch();
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (creatorLegRecipient_ == address(0)) revert ZeroAmount();
        // GOLD: the leg goes to the token, which reflects it to holders. The
        // launchpad told us so before this call (setGoldToken) and its seed
        // argument still names the creator — see the field for why the
        // override lives here. The parameter is rewritten so the ONE write
        // below stays the one write.
        if (goldToken != address(0)) creatorLegRecipient_ = goldToken;
        // THE SENTINEL. The parameter is rewritten so the one write below stays
        // the one write (verify-bigred C4 counts it). The pool itself is a
        // recipient nothing can claim, so the splitter's creator-leg credit is
        // staged here and `_rebateCashbackLeg` moves it to the trader after
        // every swap. Gold is exclusive (setCashback / setGoldToken), so the
        // two rewrites never meet.
        if (cashback) creatorLegRecipient_ = address(this);
        creatorLegRecipient = creatorLegRecipient_;
        if (expectedQuote == 0 || expectedTokens == 0) revert ZeroAmount();
        uint256 quoteBal = address(this).balance;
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

        uint256 quote = expectedQuote;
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
    ///
    /// ⚠️ THE THIRD ARGUMENT IS RETIRED AND IGNORED (D8). It used to name a
    /// per-trade referrer who took the 10 bps. The slice now goes to the team
    /// wallet the creator recorded at creation, or stays with the creator if
    /// they recorded none — never to an address a swapper passes. Whatever is
    /// put here changes nothing; see `_resolvedReferrer`. House is 0.40% either
    /// way.
    ///
    /// KEPT IN THE SIGNATURE RATHER THAN REMOVED, and UNNAMED, both for the
    /// reasons the curve's `buy` gives: dropping it moves the selector, and a
    /// short call to a missing selector hits `receive()` or reverts with NO
    /// DATA, which surfaces as a bare failure with nothing to read. The name is
    /// commented out because solc is right that it is unused — that unusedness
    /// is the point, and it is load-bearing here: with no `referrer` in scope,
    /// an edit that re-routes the slice to a caller's word cannot compile.
    function swapQuoteForToken(uint256 minTokensOut, address /* referrer */ )
        external
        payable
        nonReentrant
        returns (uint256 out)
    {
        _touch();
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

        // ONE resolution, TWO readers — the splitter and the Gold reversal, so
        // the debit cannot be taken from a different party than the credit.
        address paidReferrer = _resolvedReferrer();
        uint256 lpCut = _routeFee(fee, paidReferrer);
        // Gold, inside the hour: the creator leg the splitter just credited
        // comes back to the buyer. The fill above was priced on the FULL fee,
        // so `out` is what any other buyer gets; only what this one keeps
        // changes. Zero on every other pool.
        uint256 waived = _takeBackGoldLeg(fee, paidReferrer);
        _rebateCashbackLeg();
        reserveQuote += inAfterFee + lpCut;
        reserveToken -= out;

        if (!IERC20(token).transfer(msg.sender, out)) revert TransferFailed();
        if (waived > 0) _send(msg.sender, waived);
        // amountIn and fee are what the buyer was CHARGED, net of a waived
        // leg, so amountIn − fee is still exactly what reached the reserve.
        emit Swap(msg.sender, true, msg.value - waived, out, fee - waived);
    }

    /// @notice Sell tokens for ETH.
    ///
    /// ⚠️ THE FOURTH ARGUMENT IS RETIRED AND IGNORED (D8), exactly as on the
    /// buy side — see there for why the slice moved to the recorded team wallet
    /// and why the slot is kept and unnamed. Retiring it on `swapQuoteForToken`
    /// alone would leave half of production volume redirectable while every
    /// assertion about the other half passed: the two paths share `_routeFee`,
    /// and one of them still honouring a caller's word is how an integrator
    /// learns the wrong rule from the ABI. The same mistake the curve's own
    /// `sell` comment records.
    function swapTokenForQuote(uint256 tokensIn, uint256 minQuoteOut, address /* referrer */ )
        external
        nonReentrant
        returns (uint256 out)
    {
        _touch();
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
        uint256 fee = (gross * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        out = gross - fee;
        if (out < minQuoteOut) revert SlippageExceeded();

        // Resolved once and handed to both, as on the buy side.
        address paidReferrer = _resolvedReferrer();
        uint256 lpCut = _routeFee(fee, paidReferrer);
        // Gold, inside the hour: the seller is paid the creator leg together
        // with the net quote — it was cut from THEIR gross and nobody keeps
        // it. The floor above was checked on the net figure, so this only
        // ever pays more than was promised.
        uint256 waived = _takeBackGoldLeg(fee, paidReferrer);
        _rebateCashbackLeg();
        reserveToken += received;
        // The pool gives up `gross` and keeps the LP leg, exactly mirroring the
        // buy side.
        reserveQuote = reserveQuote - gross + lpCut;

        out += waived;
        _send(msg.sender, out);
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

    function addLiquidity(uint256 tokensIn, uint256 minShares) external payable nonReentrant returns (uint256 minted) {
        _touch();
        if (!seeded) revert NotSeeded();
        if (tokensIn == 0 || msg.value == 0) revert ZeroAmount();

        minted = quoteAddLiquidity(msg.value, tokensIn);
        if (minted == 0) revert ZeroAmount();
        if (minted < minShares) revert SlippageExceeded();

        // Take only the matching amounts; refund the rest of the ETH.
        uint256 quoteUsed = (minted * reserveQuote) / totalShares;
        uint256 tokensUsed = (minted * reserveToken) / totalShares;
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
            minted = quoteAddLiquidity(msg.value, received);
            if (minted == 0) revert ZeroAmount();
            if (minted < minShares) revert SlippageExceeded();
            quoteUsed = (minted * reserveQuote) / totalShares;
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
    function removeLiquidity(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 quoteOut, uint256 tokensOut)
    {
        _touch();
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
        _send(msg.sender, quoteOut);
        emit LiquidityRemoved(msg.sender, quoteOut, tokensOut, shareAmount);
    }

    /// @notice Withdraw accrued creator / treasury fees. Pull, not push.
    /// @notice Follow the launchpad's treasury rotation.
    function setTreasury(address treasury_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (treasury_ == address(0)) revert ZeroAmount();
        // The pool is Cashback's staging slot: a treasury of address(this)
        // would hand Sigma's leg to traders through `_rebateCashbackLeg`.
        if (treasury_ == address(this)) revert ZeroAmount();
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }

    /// @notice Told once, by the launchpad, BEFORE seed(): this pool's token is
    ///         a SigmaGoldToken. See `goldToken` for what that changes.
    /// @dev    Takes the address rather than a bare flag so a trace says which
    ///         token the pool was told about — and refuses any address but its
    ///         own token, since there is exactly one it could be. Pre-seed only:
    ///         seed() fixes the creator-leg recipient from this, and a Gold flag
    ///         arriving after the recipient was fixed would describe a pool
    ///         that routes somewhere else.
    function setGoldToken(address token_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (goldToken != address(0)) revert AlreadySet();
        if (cashback) revert KindConflict();
        if (token_ == address(0)) revert ZeroAmount();
        if (token_ != token) revert WrongToken();
        goldToken = token_;
        emit GoldTokenSet(token_);
    }

    /// @notice Mark this pool as a Cashback pool. Launchpad-only, pre-seed,
    ///         one-shot — `setGoldToken`'s guards verbatim — plus the kind check:
    ///         Cashback and Gold both claim the creator leg, the DB holds them
    ///         mutually exclusive, and the two post-splitter hooks each assume
    ///         the other is a no-op.
    function setCashback() external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (seeded) revert AlreadySeeded();
        if (cashback) revert AlreadySet();
        if (goldToken != address(0)) revert KindConflict();
        cashback = true;
        emit CashbackSet();
    }

    function claim() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        _send(msg.sender, amount);
        emit Claimed(msg.sender, amount);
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
        uint256 quoteHeld = address(this).balance;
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

    /* ── Views ─────────────────────────────────────────────────────────── */

    /// @notice The ONE address this pool will ever pay the 0.10% slice to: the
    ///         team wallet the creator named on the curve at creation, or
    ///         address(0) when they named none and the creator keeps the whole
    ///         0.70%.
    ///
    /// @dev    Exposed because the pool's referrer ARGUMENT no longer answers
    ///         this question and a client reading the ABI would otherwise have
    ///         to guess which of the two surfaces is authoritative. A UI that
    ///         shows "your team wallet earns 0.10% of every trade" reads it
    ///         here for the AMM and `referralWallet(token)` on the curve, and
    ///         the two are the same storage slot.
    function launchTeamWallet() public view returns (address) {
        return _launchTeamWallet();
    }

    /// @dev On a Gold pool inside the hour `fee` is what the buyer actually
    ///      keeps paying; the waived leg comes back to them and is not part of
    ///      the fill, so `out` is unchanged. Zero adjustment everywhere else.
    function quoteSwapQuoteForToken(uint256 quoteIn) external view returns (uint256 out, uint256 fee) {
        fee = (quoteIn * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        uint256 inAfterFee = quoteIn - fee;
        out = (reserveToken * inAfterFee) / (reserveQuote + inAfterFee);
        fee -= _goldWaived(fee);
    }

    /// @dev Mirror of swapTokenForQuote: the waived leg is paid out with the net.
    function quoteSwapTokenForQuote(uint256 tokensIn) external view returns (uint256 out, uint256 fee) {
        uint256 gross = (reserveQuote * tokensIn) / (reserveToken + tokensIn);
        fee = (gross * SWAP_FEE_BPS) / BPS_DENOMINATOR;
        out = gross - fee;
        uint256 waived = _goldWaived(fee);
        fee -= waived;
        out += waived;
    }

    /* ── Internals ─────────────────────────────────────────────────────── */

    /// @dev The launch team wallet recorded for THIS pool's token, read live
    ///      from the launchpad, or address(0) if there is none.
    ///
    ///      ⚠️ READ FROM THE CURVE, NOT PUSHED AT seed(). The curve already
    ///      hands this pool `creatorLegRecipient` at seed() and the obvious
    ///      symmetry would be a fourth argument beside it. It is the wrong
    ///      choice here, for a reason specific to this field:
    ///      `setLaunchReferral` has NO LIFECYCLE GATE — it is deliberately
    ///      callable on a graduated, finalized, migrated market, because the
    ///      post-launch transaction can fail on its own and a creator must be
    ///      able to retry it (see that function). A value pushed at seed()
    ///      would be blind to exactly that retry, and `seed()` is one-shot, so
    ///      the delegation could never arrive: the creator would have named a
    ///      partner the curve honoured, the pool would pay the creator
    ///      instead, and nothing on chain could correct it. Reading the slot
    ///      means the pool and the curve cannot disagree about who the partner
    ///      is, in any order of operations.
    ///
    ///      It also keeps the handover ABI still. `ISigmaPool.seed`'s three
    ///      arguments and the exact expression the curve calls it with are
    ///      pinned by scripts/verify-bigred.mjs §C4, which also refuses a
    ///      second `seed(` call site — so a fourth parameter is a change to
    ///      SigmaBondingCurve.sol, to the interface, to that gate, and to
    ///      every already-deployed pool's view of its own launchpad.
    ///
    ///      GAS, MEASURED AND NOT ESTIMATED: +5,693 on swapQuoteForToken and
    ///      +5,669 on swapTokenForQuote (forge --gas-report, minimum case),
    ///      which is the 2,600 cold-account charge, the curve's own 2,100 cold
    ///      SLOAD and about 1k of encode/decode. A pushed copy would be one
    ///      cold SLOAD here, ~2,100, so the live read costs roughly 3.6k more
    ///      per swap — about 2% of a 180k swap. That is the price of the
    ///      correctness above, paid by the trader, and it is worth it: the
    ///      alternative mispays a creator's partner for the life of the market.
    ///      Not cached either: a cache costs a 20k SSTORE on first read and
    ///      reintroduces the staleness window this read exists to remove.
    ///
    ///      ⚠️ A STATICCALL, NOT AN INTERFACE, FOR THE REASON `_goldWaived`
    ///      GIVES AT LENGTH: this file must declare exactly ONE top-level
    ///      contract, because scripts/evm/verify-attestation.mjs §5 plants a
    ///      shadow copy under contracts/evm/mocks and requires the refusal to
    ///      name "SigmaPool" — a second declaration collides first and sends
    ///      that gate red for an unrelated reason.
    ///
    ///      FAILS CLOSED, like `_goldWaived`. A launchpad that does not answer
    ///      `referralWallet(address)` — an EOA, or a pool deployed against
    ///      something that is not this curve — returns empty returndata, which
    ///      is treated as "no team wallet": the creator keeps their whole leg
    ///      and no swap can revert on this read.
    function _launchTeamWallet() private view returns (address) {
        (bool ok, bytes memory ret) =
            launchpad.staticcall(abi.encodeWithSignature("referralWallet(address)", token));
        if (!ok || ret.length < 32) return address(0);
        return abi.decode(ret, (address));
    }

    /// @dev The referrer the splitter is actually given — the market's own
    ///      record, and NOTHING a caller supplied. On a Sigma-launched market,
    ///      which on EVM is every market since the constructor rejects a zero
    ///      `creator_`, there are exactly two states and the caller's word
    ///      reaches neither:
    ///
    ///        · a team wallet is recorded -> that wallet takes the 10 bps,
    ///          whatever the swapper passed, including a different address;
    ///        · none is recorded          -> address(0), so `_routeFee` folds
    ///          the slice into the creator's cut and they keep the whole 0.70%.
    ///          A caller's word cannot create a payee out of nothing either.
    ///
    ///      ⚠️ IT TAKES NO ARGUMENT, AND THAT IS THE GUARD. The swaps' referrer
    ///      slot is unnamed, so there is no `referrer` identifier in scope
    ///      anywhere in this contract outside `_routeFee`'s own parameter — an
    ///      edit that re-routes the slice to what a caller passed has nothing
    ///      to name and does not compile. A resolver that ACCEPTED the caller's
    ///      address and discarded it would make that same regression a
    ///      one-character change.
    ///
    ///      ⚠️ AND THE SPLITTER IS LEFT ALONE ON PURPOSE. `_routeFee`'s body is
    ///      pinned line by line by scripts/evm/harness-fee-split.mjs so that no
    ///      second rate and no second DESTINATION can hide in it. Resolving the
    ///      payee BEFORE the call leaves every one of those statements
    ///      untouched: the fold, the credit, and `_takeBackGoldLeg`'s mirror of
    ///      the fold all keep working, on one value. Both swaps hand the SAME
    ///      resolved address to the splitter and to the Gold reversal, which is
    ///      what keeps the reversal debiting the party that was credited — an
    ///      in-hour swap underflows and reverts the moment those two disagree.
    ///
    ///      ⚠️ `_routeFee`'s `referrer == msg.sender` ARM NOW MEANS SOMETHING
    ///      NARROWER THAN IT DID. It was an anti-gaming guard: a trader naming
    ///      themselves to dodge their own fee got the slice folded back to the
    ///      creator, so the dodge paid nothing. No caller can name anyone now,
    ///      so the only way that arm fires is when the TEAM WALLET ITSELF is
    ///      the swapper — and the slice then folds into the creator's cut for
    ///      that trade. The creator leg is 70 bps either way, house is its own
    ///      40 either way, and the trader pays 1.30% either way, so the fee
    ///      model is untouched; it is 10 bps of one trade moving between two
    ///      parties who are already partners. Left standing rather than removed
    ///      because removing it would edit the pinned splitter body to change
    ///      nothing a trader or Sigma can observe.
    function _resolvedReferrer() private view returns (address) {
        return _launchTeamWallet();
    }

    /// @dev Credits the creator and house legs and RETURNS the LP leg, which
    ///      the caller folds back into the reserve. House takes the remainder
    ///      so integer division cannot strand wei in a contract nobody can
    ///      sweep — the lesson from the bonding curve's stalled LP reserve.
    ///
    ///      ⚠️ `referrer` HERE IS THE MARKET'S, NEVER THE CALLER'S. Both swaps
    ///      resolve it through `_resolvedReferrer` first, so by the time this
    ///      runs it is the team wallet the creator recorded at creation or
    ///      address(0) — a swapper's argument has already been discarded. This
    ///      body is pinned line by line and is unchanged by that: what moved is
    ///      where the argument comes from, not what is done with it.
    function _routeFee(uint256 fee, address referrer) private returns (uint256 lpCut) {
        if (fee == 0) return 0;
        uint256 creatorCut = (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS;
        lpCut = (fee * LP_FEE_BPS) / SWAP_FEE_BPS;
        uint256 referralCut = (fee * REFERRAL_FEE_BPS) / SWAP_FEE_BPS;
        // ONE DESTINATION FOR BOTH UNPAYABLE CASES, AND IT IS THE CREATOR.
        // The 10 bps is carved OUT OF the creator's 70, never out of Sigma's
        // 40, so when it cannot be paid it belongs back in the leg it was cut
        // from. Both arms fold it to the creator:
        //   · msg.sender — once an anti-gaming guard against a trader
        //     self-referring to dodge their own fee. Since D8 no caller can
        //     name anyone, so this can only fire when the recorded TEAM WALLET
        //     is itself the swapper; the slice then stays inside the creator
        //     leg for that trade. See _resolvedReferrer.
        //   · address(0) — no team wallet recorded, which is EVERY trade on a
        //     pool whose creator has not delegated. The creator simply keeps
        //     their whole 70.
        //
        // ⚠️ THE address(0) ARM USED TO ZERO THE SLICE AND LET HOUSE TAKE IT
        // VIA THE REMAINDER. That made Sigma's leg a function of whether a
        // caller typed an address — 50 bps unreferred, 40 bps referred — and
        // the unreferred path is the one every current client takes, so the
        // realised split was 60/20/50 and the creator was 10 bps short of the
        // 70 the fee model promises. Sigma's portion is never touched by this
        // feature; the only question the arms answer is which part of the
        // CREATOR's leg goes where. 50 reappearing in house on an unreferred
        // swap is that defect returning.
        //
        // A creatorless pool would have nobody to fold to, and there is no
        // such pool on EVM: the constructor rejects a zero `creator_` and
        // seed() rejects a zero `creatorLegRecipient_`, and no swap can run
        // before seed() (`if (!seeded) revert NotSeeded()`). So
        // `creatorLegRecipient` is non-zero wherever this runs. sigma-dex's
        // permissionless Tier 2 pools DO have `creator = Pubkey::default()`
        // and must keep sweeping the slice to house there; this contract has
        // no equivalent case to preserve.
        //
        // Neither arm had to catch a second wallet the trader controls, and
        // since D8 there is nothing to catch: the payee is the market's own
        // record, so a trader holding a hundred addresses can name none of
        // them. What the arms decide is only whether the slice sits with the
        // creator or with the partner the creator chose, and both are inside
        // the same 70 bps.
        if (referrer == msg.sender || referrer == address(0)) {
            creatorCut += referralCut;
            referralCut = 0;
        }
        // House takes the REMAINDER so integer division cannot strand wei in a
        // contract nobody can sweep. With both unpayable cases folded into
        // creatorCut above, that remainder is now exactly HOUSE_FEE_BPS of the
        // fee plus whatever dust the three floors left — never a leg that
        // belonged to someone else.
        uint256 houseCut = fee - creatorCut - lpCut - referralCut;
        claimable[creatorLegRecipient] += creatorCut;
        claimable[treasury] += houseCut;
        if (referralCut > 0) {
            claimable[referrer] += referralCut;
        }
        // ONE accumulator site, not one per leg. Every wei of the fee except
        // the LP's stays claimable, and house is the remainder, so this total
        // is exact in every branch — including a folded referral, which is
        // already zero by the time it is added. A second `totalClaimable +=`
        // inside the branch above would be a fourth credit site, and the
        // solvency invariant is easier to hold to when there is only one.
        totalClaimable += creatorCut + houseCut + referralCut;
    }

    /// @dev The creator leg a Gold pool's hour waives on a fee of `fee`, or
    ///      zero: not a Gold pool, or outside the hour. ONE definition with
    ///      THREE readers — the swaps (through _takeBackGoldLeg) and both
    ///      quote views — so the figure the UI shows and the figure the swap
    ///      returns cannot drift.
    ///
    ///      ⚠️ THE WHOLE 70, NOT THE CREATOR'S 60. This waived CREATOR_FEE_BPS
    ///      alone and kept charging the 10 bps referral slice, so a Robinhood
    ///      trader paid 0.70% in the hour while every fee surface promised
    ///      0.60%. The creator leg here is 0.7 with the referral carved OUT OF
    ///      IT (the constants above; spec §0.1); the hour drops "the whole
    ///      creator leg including the referral slice — nobody is paid"
    ///      (§1.6), so the trader pays 1.3% − 0.7% = 0.6% (§1.2, D3) — on the
    ///      pool exactly as on the curve (§4: "the same hour rule"). Two
    ///      floors rather than one 70/130, so the figure equals to the wei the
    ///      creatorCut and referralCut _routeFee just cut, and house keeps
    ///      exactly its own 40. Self-referral still buys nothing: in the hour
    ///      every trader gets the same 70 back whoever `referrer` is.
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
    function _goldWaived(uint256 fee) private view returns (uint256) {
        address gold = goldToken;
        if (gold == address(0) || fee == 0) return 0;
        (bool ok, bytes memory ret) = gold.staticcall(abi.encodeWithSignature("isGoldHour()"));
        if (!ok || ret.length < 32 || !abi.decode(ret, (bool))) return 0;
        return (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS + (fee * REFERRAL_FEE_BPS) / SWAP_FEE_BPS;
    }

    /// @dev Reverse the creator leg `_routeFee` just credited — the creator's
    ///      60 to the Gold token, and the 10 bps referral slice to whoever the
    ///      splitter paid it to — so the caller can hand the whole leg to the
    ///      trader. Runs AFTER the splitter and never inside it — see
    ///      `goldToken` for why: the splitter's body is pinned line by line,
    ///      so the hour cannot be a branch in it. The slice is debited from
    ///      the SAME party the pinned fold credited, mirroring its arms: a
    ///      named referrer takes it; msg.sender and address(0) both fold it
    ///      into the creator cut, which on a Gold pool is the token itself
    ///      (seed() made it the recipient). Each debit reverses a credit made
    ///      a moment ago in this call on the same fee, so none can underflow.
    ///
    ///      ⚠️ AND IT MUST BE HANDED THE SAME RESOLVED ADDRESS THE SPLITTER
    ///      WAS. Since D8 the swaps call `_resolvedReferrer` once and pass the
    ///      result to both. Passing the raw argument here while the splitter
    ///      got the resolved one is precisely the credit/debit mismatch this
    ///      comment warns about: on a market WITH a team wallet the splitter
    ///      credits that wallet while this debits whoever the caller typed, and
    ///      every in-hour swap underflows and reverts.
    ///
    ///      ⚠️ address(0) USED TO DEBIT `treasury` HERE, because the splitter
    ///      used to leak that slice into the house remainder. It folds to the
    ///      creator now, so this must debit the creator leg recipient — a
    ///      stale `treasury` here would underflow a house balance that was
    ///      never credited the slice, reverting every unreferred swap in a
    ///      Gold hour.
    function _takeBackGoldLeg(uint256 fee, address referrer) private returns (uint256 waived) {
        waived = _goldWaived(fee);
        if (waived == 0) return 0;
        uint256 referralCut = (fee * REFERRAL_FEE_BPS) / SWAP_FEE_BPS;
        address paidTheSlice = (referrer == address(0) || referrer == msg.sender)
            ? creatorLegRecipient
            : referrer;
        claimable[paidTheSlice] -= referralCut;
        claimable[goldToken] -= waived - referralCut;
        totalClaimable -= waived;
    }

    /// @dev Cashback: move the creator leg the pinned splitter staged under
    ///      address(this) to the trader who paid it. A move between two keys of
    ///      ONE total — `totalClaimable` is unchanged, so skim()'s surplus and
    ///      verify-bigred's accumulator-site count both hold. No division
    ///      anywhere: the figure moved is exactly what `_routeFee` resolved —
    ///      the creator's 60 plus the folded 10 when no partner was paid, the 60
    ///      alone when one was (§1.6: the slice is taken first, the rest follows
    ///      the kind's rule). Sigma's 40 and the LP's 20 are never read here.
    ///      Gold and Cashback are exclusive by `setCashback` / `setGoldToken`,
    ///      so of this and `_takeBackGoldLeg` one is always a no-op.
    function _rebateCashbackLeg() private returns (uint256 r) {
        if (!cashback) return 0;
        r = claimable[address(this)];
        if (r == 0) return 0;
        claimable[address(this)] = 0;
        claimable[msg.sender] += r;
        emit CashbackAccrued(msg.sender, r);
    }
    /// @dev Record the pre-block reserve on the FIRST mutating call of a block.
    ///      Called before any reserve write, so the snapshot is the value as of
    ///      the end of the previous block.
    function _touch() private {
        if (block.number != _lastTouchBlock) {
            _prevBlockReserveQuote = reserveQuote;
            _lastTouchBlock = block.number;
        }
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
    ///      credit reserves — a donation after seeding must not move the price.
    ///      "Not credited" used to mean "stranded forever", which is a different
    ///      thing and a worse one; skim() gives it an exit without giving it
    ///      influence over the price.
    receive() external payable {}
}
