// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// The venue that created this token — SigmaBondingCurve. Read for the
/// pre-graduation spot price, and for nothing else: the floor is a constant in
/// this contract, so the venue holds no figure the floor depends on.
interface IBagworkVenue {
    /// Time-weighted price, wei per base unit x 1e18 (SigmaBondingCurve.twapPrice).
    function twapPrice(address token) external view returns (uint256);
}

/// A SigmaPool: this token's AMM after graduation. Its time-weighted price
/// only — no swap path is ever called.
interface IBagworkPool {
    function twapPrice() external view returns (uint256);
}

/// @title SigmaBagworkToken
/// @notice A Sigma launch token that carries the Bagwork rules in its own
///         transfer path: a creator-set reflection tax on every movement, a
///         two-gate sell throttle on every movement OUT of a wallet, and a
///         reflection accumulator that holds and pays this token.
///         Spec: BAGWORK_CONTRACT_SPEC.md. Executable half: test/evm/BagworkSpec.t.sol.
///
/// ============================================================================
/// WHERE THE RULES LIVE, AND WHY IT IS HERE
/// ============================================================================
/// The rules follow the wallet, not the pool (spec, decided 2026-09-30). The
/// only place every movement of the token passes — a sale on the curve, a sale
/// on the AMM, a buy from either, a wallet-to-wallet transfer — is this
/// contract's `_update`. So the tax, the wall, the line and the floor are
/// enforced here and nowhere else: SigmaPool carries no Bagwork code, and the
/// curve's only Bagwork duty is to tell this token which addresses are the
/// venue's own reserves (A9), at creation and at graduation.
///
/// ============================================================================
/// THE THREE RULES, IN ONE PLACE
/// ============================================================================
///   TAX   (§2)  `taxBps` of every movement is carved from the amount moved and
///               lands in the accumulator — this contract's own balance. The
///               sender parts with exactly what it sent; the receiver gets the
///               net. Not taxed: the venue's own tokens moving between the
///               venue's own accounts (graduation's seed), and a claim's payout
///               (A6). No other exemption exists, and no setter exists.
///   WALL  (§4.2) Cumulative outflows in a window may not exceed 20% of the
///               window's base. Over it: REVERT. Lifted — the wall only — while
///               the wallet's current holdings are worth under FLOOR_ETH (half
///               an ETH), valued live from the token's own pool (§4.6).
///   LINE  (§4.3) Cumulative outflows over 5% of the base permanently end the
///               wallet's future reflections. The movement itself goes through.
///               Prospective: everything accrued before the breach stays
///               claimable (§3). Per wallet and permanent: a rebuy inherits it.
///
/// A window opens at a wallet's first outflow when none is live, its base is
/// the balance at that moment, and it stays live until 24 h after the wallet's
/// LAST outflow — every outflow re-anchors the clock (A8).
///
/// ============================================================================
/// THE ACCUMULATOR — O(1) PER MOVEMENT, CONSTANT STORAGE PER HOLDER
/// ============================================================================
/// One global index, `accPerShare`, grows by tax / eligibleSupply on every
/// taxed movement. Each holder carries the index at its last checkpoint and a
/// pending balance; a checkpoint (every movement touching the holder, and a
/// claim) folds balance × (index − paid) into pending. No loop over holders
/// anywhere. `eligibleSupply` is the total held by wallets that can still
/// earn: counterparties (the curve, the pool, Big Red, this contract) and
/// disqualified wallets are outside it, so their share of every tax stays
/// with the remaining eligible holders by the arithmetic itself (§3).
///
/// ============================================================================
/// IMMUTABLE. NO ADMIN. NO UPGRADE.
/// ============================================================================
/// `taxBps` is a constructor immutable bounded at 300. The 20%, the 5%, the
/// 24 h and the half-ETH floor are constants — and the floor being a COMPILED
/// CONSTANT rather than a venue lookup is what makes this sentence true of the
/// floor too: there is no address anyone can re-point to move it. The only
/// writes anyone but a holder can perform are the venue's two one-shot
/// introductions: the pool at graduation and the Big Red vault at creation.
/// Neither changes a rule.
contract SigmaBagworkToken is ERC20 {
    // ── Errors ──────────────────────────────────────────────────────────────
    error TaxTooHigh(uint16 taxBps);
    error HardWall(address wallet, uint256 outflowInWindow, uint256 windowBase);
    error NotLaunchpad();
    error AlreadySet();
    error ZeroAddress();
    error NothingToClaim();

    // ── Constants (spec §2, §4.1, §4.2, §4.3, §4.6) ─────────────────────────
    uint256 public constant BPS = 10_000;
    uint16 public constant MAX_TAX_BPS = 300;
    uint256 public constant HARD_WALL_BPS = 2_000;
    uint256 public constant SOFT_LINE_BPS = 500;
    uint256 public constant WINDOW = 24 hours;
    /// @notice THE FLOOR, AND THE ONLY ONE: half an ETH, in wei (§4.6, decided
    ///         2026-10-05). The EVM counterpart of Solana's `FLOOR_SOL` — the
    ///         product rule is a NATIVE-ASSET CONSTANT, not a dollar peg.
    ///
    /// Every Sigma pool on this chain is ETH-quoted: `SigmaPool.buy` and
    /// `swapQuoteForToken` are payable and credit `reserveQuote` from
    /// `msg.value`, and the curve's entry points are payable the same way.
    /// There is no quote-asset choice to make, so a pool's reserve ratio is
    /// already a price in wei and a bag's value compares against this constant
    /// with no conversion of any kind. The wall therefore applies to EVERY EVM
    /// Bagwork launch, exactly as it does on Solana.
    ///
    /// ⚠️ THE DRIFT IS THE DECISION, NOT AN OVERSIGHT. At $4,000/ETH this
    /// floor is $2,000 of protection; at $1,500/ETH it is $750 and the wall
    /// loosens. That is accepted, and it is the same drift 10 SOL carries on
    /// Solana. The alternative is worse, not better: a dollar figure baked into
    /// a deployed contract is a reading of a market taken on one day and then
    /// frozen, so the same bag is walled on one launch and clips out of
    /// another and nothing on chain notices or can correct it. The retired
    /// design read a venue-level dollar-stable pool to avoid that — and bought
    /// a worse problem, documented in SigmaBondingCurve's history: a single
    /// authority-repointable address that moved EVERY live launch's wall at
    /// once. A constant has no such surface.
    uint256 public constant FLOOR_ETH = 0.5 ether;
    /// @dev Index scale. With balances at 1e18 decimals and Math.mulDiv on
    ///      every product, nothing here can overflow at any realistic size.
    uint256 private constant ACC_PRECISION = 1e18;

    // ── Immutables ──────────────────────────────────────────────────────────
    /// @notice The bonding curve that created this token. Counterparty #1 and
    ///         the only address that may introduce the pool and the Big Red vault.
    address public immutable launchpad;
    /// @notice Provenance only. The creator holds NO privilege here — it cannot
    ///         change the tax, exempt an address, pause, or touch a balance.
    address public immutable creator;
    /// @notice The creator's reflection tax, 0..300 bps, fixed at creation.
    uint16 public immutable taxBps;

    // ── The venue's own accounts (A9): counterparties, not holders ──────────
    /// @notice The AMM pool, introduced once by the curve at graduation.
    address public pool;
    /// @notice The Big Red vault, introduced once by the curve at creation.
    ///         The venue's own buyback engine: its movements are taxed like
    ///         any other, but it is never throttled and never earns — see
    ///         docs/bagwork-architecture.md (decision D-BR).
    address public bigRed;

    // ── Accumulator ─────────────────────────────────────────────────────────
    uint256 public accPerShare;
    uint256 public eligibleSupply;
    /// @notice Cumulative tax ever routed into the accumulator, in this token.
    ///         Monotone; unchanged by claims.
    uint256 public totalTaxCollected;
    /// @notice Tax collected while no wallet was eligible. Folded into the
    ///         index at the next distribution rather than stranded.
    uint256 public undistributedTax;

    struct Holder {
        uint256 accPaid;
        uint128 pending;
        uint64 lastOutflowAt;
        bool disqualified;
    }

    struct Window {
        uint128 base;
        uint128 outflow;
    }

    mapping(address => Holder) private _holders;
    mapping(address => Window) private _windows;

    // ── Events ──────────────────────────────────────────────────────────────
    event Taxed(address indexed from, address indexed to, uint256 amount, uint256 tax);
    event WindowOpened(address indexed wallet, uint256 base, uint64 at);
    event Disqualified(address indexed wallet, uint256 outflowInWindow, uint256 windowBase);
    event Claimed(address indexed wallet, uint256 amount);
    event PoolSet(address indexed pool);
    event BigRedSet(address indexed bigRed);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 totalSupply_,
        address creator_,
        uint16 taxBps_,
        address launchpad_
    ) ERC20(name_, symbol_) {
        if (taxBps_ > MAX_TAX_BPS) revert TaxTooHigh(taxBps_);
        if (launchpad_ == address(0) || creator_ == address(0)) revert ZeroAddress();
        launchpad = launchpad_;
        creator = creator_;
        taxBps = taxBps_;
        // The whole supply to the venue's curve reserve. Not a movement of a
        // holder's tokens: no tax, no window, no reflection.
        _mint(launchpad_, totalSupply_);
    }

    /* ── The venue's introductions (A9) ─────────────────────────────────── */

    /// @notice Told once, by the curve, at graduation — before the seed moves.
    function setPool(address pool_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (pool != address(0)) revert AlreadySet();
        if (pool_ == address(0)) revert ZeroAddress();
        _retireFromEligibility(pool_);
        pool = pool_;
        emit PoolSet(pool_);
    }

    /// @notice Told once, by the curve, at creation when a vault is attached.
    function setBigRed(address bigRed_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (bigRed != address(0)) revert AlreadySet();
        if (bigRed_ == address(0)) revert ZeroAddress();
        _retireFromEligibility(bigRed_);
        bigRed = bigRed_;
        emit BigRedSet(bigRed_);
    }

    /* ── Claims (§3) ────────────────────────────────────────────────────── */

    /// @notice Pay the caller everything it can claim, in this token. The
    ///         payout is the tax's destination, not a taxed movement (A6): no
    ///         tax, no window, and it does not touch eligibility.
    ///
    /// ⚠️ IT PAYS `pending` FLAT, AND FLAT IS EXACT. No gross-up, deliberately:
    /// `super._update` is ERC20's ledger, NOT this contract's taxing `_update`
    /// override, so a payout never reaches the tax line in `_update` and there
    /// is no fee on it to compensate for. This is where the EVM and Solana
    /// shapes genuinely differ — Token-2022's fee config lives on the MINT, so
    /// a Solana payout IS taxed physically and `claim_reflections` has to
    /// withdraw `owed/(1-rate)` and hold back a tax-on-the-tax to stay solvent.
    /// Porting either half of that here would short-pay every holder by the tax
    /// rate. F17 sweeps the claim to the 100% limit to keep it that way.
    function claim() external returns (uint256 paid) {
        address who = msg.sender;
        // ⚠️ THE VENUE'S OWN ACCOUNTS CLAIM NOTHING, AND THIS IS THE GATE THAT
        // SAYS SO. The `claimable` view has always refused them (A9: they earn
        // nothing); this path did not, and the gap was a drain, not a cosmetic
        // divergence. `_update` skips `_checkpoint` for a counterparty —
        // correctly, it earns nothing — so its `accPaid` FREEZES when it is
        // named and never moves again while `accPerShare` keeps climbing. The
        // checkpoint below gates on `disqualified`, not on counterparty status,
        // so a counterparty reaching it was credited `balance × the whole index
        // growth since launch` out of a pot holding only what the eligible
        // holders are owed. Measured on the ungated code: the launchpad (never
        // retired at all — `_isCounterparty` hardcodes it, so
        // `_retireFromEligibility` never runs on it) took 11.45% of the pot,
        // and a vault named while empty took 3.88%, after which a real holder's
        // claim reverted for insufficient balance.
        //
        // NothingToClaim, not an error of its own: `claimable` reports 0 for
        // these addresses, and a claim on nothing is what that reverts with
        // already (F11). One rule, one revert — F16 pins the agreement.
        if (_isCounterparty(who, pool, bigRed)) revert NothingToClaim();
        _checkpoint(who, balanceOf(who));
        Holder storage h = _holders[who];
        paid = h.pending;
        if (paid == 0) revert NothingToClaim();
        h.pending = 0;
        // Straight to ERC20's ledger: this contract's own `_update` is the
        // rule path, and a payout is not a movement the rules apply to.
        super._update(address(this), who, paid);
        // The gate above already established `who` is no counterparty, so
        // eligibility turns on the line alone.
        if (!h.disqualified) eligibleSupply += paid;
        emit Claimed(who, paid);
    }

    /* ── Views ──────────────────────────────────────────────────────────── */

    /// @notice Reflections `wallet` could claim right now, in this token.
    function claimable(address wallet) external view returns (uint256) {
        Holder storage h = _holders[wallet];
        uint256 owed = h.pending;
        if (!h.disqualified && !_isCounterparty(wallet, pool, bigRed)) {
            uint256 acc = accPerShare;
            if (acc > h.accPaid) owed += Math.mulDiv(balanceOf(wallet), acc - h.accPaid, ACC_PRECISION);
        }
        return owed;
    }

    /// @notice Has the 5% line struck this wallet? Permanent.
    function disqualified(address wallet) external view returns (bool) {
        return _holders[wallet].disqualified;
    }

    /// @notice The window a wallet is in: its base, what has left in it, and
    ///         when it expires (0 = no window has ever opened).
    function windowOf(address wallet)
        external
        view
        returns (uint256 base, uint256 outflow, uint64 lastOutflowAt, uint64 expiresAt)
    {
        Window storage w = _windows[wallet];
        Holder storage h = _holders[wallet];
        base = w.base;
        outflow = w.outflow;
        lastOutflowAt = h.lastOutflowAt;
        expiresAt = lastOutflowAt == 0 ? 0 : lastOutflowAt + uint64(WINDOW);
    }

    /// @notice This contract's OWN valuation of `wallet`'s current holdings, in
    ///         WEI, read LIVE from the token's own pool: the curve before
    ///         graduation, the AMM after. No external oracle, no fixed rate, no
    ///         conversion (§4.6) — the pool is ETH-quoted, so its reserve ratio
    ///         is the price. Returns 0 when that pool has nothing to read — see
    ///         `_valuation` for what the wall does then.
    function holdingsWei(address wallet) external view returns (uint256 valueWei) {
        (valueWei,) = _valuation(balanceOf(wallet));
    }

    /// @notice The venue's own accounts: they never earn and are never measured.
    function isCounterparty(address a) external view returns (bool) {
        return _isCounterparty(a, pool, bigRed);
    }

    /// @notice What the accumulator holds right now, in this token.
    function accumulatorBalance() external view returns (uint256) {
        return balanceOf(address(this));
    }

    /* ── The rule path ──────────────────────────────────────────────────── */

    /// @dev Every movement of the token comes through here. The order is
    ///      load-bearing: checkpoints on the PRE-movement balances at the
    ///      CURRENT index, then the throttle (which may revert or disqualify),
    ///      then the ledger, then eligibility, then the distribution of this
    ///      movement's own tax — so the receiver's new tokens and the sender's
    ///      remaining ones both share in it, and a wallet disqualified by this
    ///      very movement does not.
    function _update(address from, address to, uint256 value) internal override {
        // Minting the supply at construction, or a self-transfer: not a
        // movement of a holder's tokens.
        if (from == address(0) || from == to) {
            super._update(from, to, value);
            return;
        }
        address pool_ = pool;
        address bigRed_ = bigRed;
        bool fromCp = _isCounterparty(from, pool_, bigRed_);
        bool toCp = _isCounterparty(to, pool_, bigRed_);
        uint256 fromBal = balanceOf(from);
        uint256 toBal = balanceOf(to);

        if (!fromCp) _checkpoint(from, fromBal);
        if (!toCp) _checkpoint(to, toBal);

        // The throttle measures every movement OUT of a wallet — a sale at
        // either venue or a transfer, alike, with no venue check (§4.5).
        if (!fromCp) _throttle(from, fromBal, value);

        // The tax fires on every movement — sell, buy, transfer — except the
        // venue's own tokens moving between the venue's own accounts (A9).
        uint256 tax = (fromCp && toCp) ? 0 : (value * taxBps) / BPS;

        super._update(from, to, value - tax);
        if (tax > 0) super._update(from, address(this), tax);

        if (!fromCp && !_holders[from].disqualified) eligibleSupply -= value;
        if (!toCp && !_holders[to].disqualified) eligibleSupply += value - tax;

        if (tax > 0) {
            totalTaxCollected += tax;
            _distribute(tax);
            emit Taxed(from, to, value, tax);
        }
    }

    /// @dev Fold what `wallet` has earned since its last checkpoint into its
    ///      pending balance and stamp the index. A disqualified wallet earns
    ///      nothing new, so nothing is folded.
    function _checkpoint(address wallet, uint256 balance) private {
        Holder storage h = _holders[wallet];
        if (h.disqualified) return;
        uint256 acc = accPerShare;
        uint256 paid = h.accPaid;
        if (acc == paid) return;
        if (balance > 0) {
            h.pending += uint128(Math.mulDiv(balance, acc - paid, ACC_PRECISION));
        }
        h.accPaid = acc;
    }

    /// @dev Both gates, on the window's running total. `balanceBefore` is the
    ///      bag as it stood before this movement: the base if a window opens
    ///      now, the floor's valuation basis either way (§4.6).
    function _throttle(address wallet, uint256 balanceBefore, uint256 amount) private {
        Holder storage h = _holders[wallet];
        Window storage w = _windows[wallet];
        uint64 nowTs = uint64(block.timestamp);
        uint64 last = h.lastOutflowAt;
        if (last == 0 || nowTs >= last + uint64(WINDOW)) {
            w.base = uint128(balanceBefore);
            w.outflow = 0;
            emit WindowOpened(wallet, balanceBefore, nowTs);
        }
        uint256 base = w.base;
        uint256 outflow = uint256(w.outflow) + amount;
        w.outflow = uint128(outflow);
        // Every outflow re-anchors the clock, cap hit or not (A8).
        h.lastOutflowAt = nowTs;

        // Gate 1 — the hard wall, lifted (and only the wall) under the floor.
        // The valuation is only read when the wall would bind: an outflow
        // inside the 20% never pays for a price read.
        if (outflow > (base * HARD_WALL_BPS) / BPS) {
            (uint256 valueWei, bool priced) = _valuation(balanceBefore);
            // Unpriceable is walled: a venue with no pool to read is a venue
            // where nothing has been sold yet, and the wall is the default.
            // ⚠️ `>=` IS THE FLOOR BEING INCLUSIVE, AND IT IS PINNED BY A SPEC
            // (test_floor_isInclusiveAtExactlyTheFloor): a bag worth exactly
            // FLOOR_ETH is walled, one wei below it is not. Weakening this to
            // `>` goes red there. Mirrors Solana's `FloorReading::walled()`.
            if (!priced || valueWei >= FLOOR_ETH) revert HardWall(wallet, outflow, base);
        }

        // Gate 2 — the soft line. The movement goes through; eligibility does not.
        if (!h.disqualified && outflow > (base * SOFT_LINE_BPS) / BPS) {
            h.disqualified = true;
            // The whole bag leaves eligibility. Pending, folded at the
            // checkpoint just before this, stays claimable (§3).
            eligibleSupply -= balanceBefore;
            emit Disqualified(wallet, outflow, base);
        }
    }

    /// @dev Grow the index by this tax over the eligible supply. With nobody
    ///      eligible the tax waits in `undistributedTax` for the next
    ///      distribution that has a recipient.
    function _distribute(uint256 tax) private {
        uint256 supply = eligibleSupply;
        if (supply == 0) {
            undistributedTax += tax;
            return;
        }
        uint256 amount = tax + undistributedTax;
        undistributedTax = 0;
        accPerShare += Math.mulDiv(amount, ACC_PRECISION, supply);
    }

    /// @dev An address the venue is about to name a counterparty may already
    ///      hold tokens as a wallet (nothing stops a transfer to it). Its bag
    ///      leaves eligibility so the index stays exact; anything it had
    ///      earned stays pending, which it can never claim — and it is `claim`'s
    ///      counterparty gate, not this function, that makes that last clause
    ///      true. Without it this sentence was false: the pending stayed, and
    ///      the address could walk up and take it along with the whole index
    ///      growth since (F16).
    ///
    ///      ⚠️ THE EARLY RETURN LEAVES `accPaid` UNSTAMPED, which is why the
    ///      gate and not a stamp here is the fix. Retiring an address holding
    ///      NOTHING is the pool's own shape — `setPool` runs at graduation
    ///      before the seed moves — so the bag that arrives afterwards carries
    ///      an `accPaid` of 0 and would fold the entire index if anything ever
    ///      folded for it again. Stamping here would close that one route;
    ///      refusing the claim closes every route, including the launchpad,
    ///      which this function never sees at all.
    function _retireFromEligibility(address a) private {
        uint256 bal = balanceOf(a);
        if (bal == 0) return;
        Holder storage h = _holders[a];
        if (h.disqualified) return;
        _checkpoint(a, bal);
        eligibleSupply -= bal;
    }

    function _isCounterparty(address a, address pool_, address bigRed_) private view returns (bool) {
        if (a == address(0) || a == launchpad || a == address(this)) return true;
        if (pool_ != address(0) && a == pool_) return true;
        if (bigRed_ != address(0) && a == bigRed_) return true;
        return false;
    }

    /// @dev holdings × (token price in wei, from the live pool). ONE read, and
    ///      the whole valuation: the pool is ETH-quoted, so the reserve ratio
    ///      is the price and `balance × quoteReserve / tokenReserve` is already
    ///      wei — directly comparable to FLOOR_ETH with no conversion.
    ///      `priced` is false when that pool has nothing to read.
    ///
    ///      An EMPTY bag is `(0, true)`, not `(0, false)`: zero is a known
    ///      valuation, not a missing one, and it is below the floor. Nothing
    ///      can leave a wallet holding nothing, so no outflow reaches this —
    ///      but a view caller asking what an empty bag is worth gets the
    ///      honest answer rather than the walled one.
    ///
    ///      ⚠️ TIME-AVERAGED, NOT SPOT (review 2026-11-01, EVM-3). The floor
    ///      exemption is the one place a holder's own trade size is waived, and
    ///      spot let a second wallet push the price down in the same block so
    ///      a whale's bag read "under 0.5 ETH" and walked through the 20% wall.
    ///      The price is now the venue's TWAP (30-minute window): a price set
    ///      inside the current second has no weight, and moving the average
    ///      means holding the price down, in public, against every arbitrageur.
    function _valuation(uint256 balance) private view returns (uint256 valueWei, bool priced) {
        if (balance == 0) return (0, true);
        uint256 price = _price();
        // A venue with no price prices nothing — and an unpriceable bag is
        // WALLED at the caller above, which is the strictest outcome, not a
        // gap. A floor can only ever LIFT the wall.
        if (price == 0) return (0, false);
        valueWei = Math.mulDiv(balance, price, 1e18);
        priced = true;
    }

    /// @dev The token's own venue's TWAP: the curve's before graduation, the
    ///      AMM's after.
    function _price() private view returns (uint256) {
        address p = pool;
        if (p != address(0)) return IBagworkPool(p).twapPrice();
        return IBagworkVenue(launchpad).twapPrice(address(this));
    }
}
