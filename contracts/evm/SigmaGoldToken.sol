// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// A venue that holds this token's creator leg in a pull balance — the bonding
/// curve during bonding, the AMM pool after graduation. Both expose the same
/// two calls, which is what lets one `_pull()` sweep either.
interface ISigmaGoldVenue {
    function claimable(address who) external view returns (uint256);
    function claim() external;
}

/// @title SigmaGoldToken
/// @notice The Gold launch token on an EVM chain: the ERC-20 whose creator fee
///         leg reflects back to its own holders, in the fee currency (ETH),
///         constantly — with one creator-chosen UTC hour a day in which that leg
///         is not charged at all. The EVM twin of `programs/sigma-gold`.
///
/// ============================================================================
/// WHAT IT IS, AND WHAT IT IS NOT
/// ============================================================================
/// It is a REDIRECT of the creator's own leg — 0.70% on Robinhood (spec §0.1),
/// with the 0.10% referral slice carved OUT OF IT when a referrer is named —
/// from the creator's wallet to the holders of the token. Outside the hour the
/// holders receive what the creator would have: the 0.60% beside a paid
/// referrer, or the whole 0.70% when the slice folds back. BOTH unpayable
/// cases fold back now — a self-referral AND no referrer at all — so the
/// holders of an undelegated Gold market receive the whole 0.70%, and the
/// treasury is its own 0.40% in every one of those states.
///
/// ⚠️ THIS SAID THE UNREFERRED SLICE FOLDS TO THE TREASURY "TODAY". That was
/// the implemented behaviour and it was the defect: the slice is carved out of
/// the CREATOR's leg, so sending it to Sigma took 0.50% on the unreferred path
/// — every trade on a market whose creator has not named a team wallet — and
/// paid the holders 0.60% where this header promised 0.70%. Both venues now
/// fold it back into the leg it was cut from; see SigmaPool._routeFee and the
/// curve's launch-referral split. It is NOT an extra fee on traders
/// and NOT a claim on the treasury's or the LP's share: SigmaBondingCurve and
/// SigmaPool credit `claimable[token]` where they would have credited
/// `claimable[creator]`, and nothing else moves. A trader pays 1.30% either
/// way — except inside the hour, when they pay 1.30% − 0.70% = 0.60% (§1.2,
/// D3): the hour waives the WHOLE creator leg, the referral slice carved from
/// it included (§1.6), and nobody receives it — not the creator, not the
/// holders, not the referrer. The venues' `_goldWaived` is that one figure,
/// so a header that said "0.60% leg" here while they waived 70 was the kind
/// of drift this file exists to prevent.
///
/// Reflections are paid in ETH, never in this token. A reward denominated in
/// the thing whose price the reward's recipients control is not a reward.
///
/// ============================================================================
/// WHERE THE MONEY COMES FROM — PULL, NEVER PUSH
/// ============================================================================
/// The venues keep their pull-payment rule (see SigmaBondingCurve's header: a
/// pushed payout lets one reverting recipient brick every trade). So the leg
/// accrues in the venue's `claimable[address(this)]` and anyone may `pull()` it
/// here; `claim()` pulls first so a holder never has to know. ETH arriving at
/// `receive()` — a pull, or a plain donation — is folded into the accumulator
/// at once. `sync()` folds in anything that arrived without touching
/// `receive()` (a forced send) on the next call, so nothing is ever stranded.
///
/// ============================================================================
/// THE ACCUMULATOR — O(1) PER TRANSFER, CONSTANT STORAGE PER HOLDER
/// ============================================================================
/// One global index, `accPerShare` (wei per token-wei, 2^64-scaled — the Solana
/// program's `acc_per_share` at the same scale), grows by amount / eligibleSupply
/// on every distribution. Each holder carries the index at its last checkpoint
/// and a pending balance; every transfer touching the holder — and every claim —
/// folds balance × (index − paid) into pending before the balance moves. No loop
/// over holders anywhere, which is what makes this affordable inside the
/// curve's `transfer` on every buy.
///
/// `eligibleSupply` is what the venues do NOT hold. The curve's unsold supply
/// and the pool's reserve are the market's own inventory, not holdings, and if
/// they shared in the reflection the venue would be paying itself out of what
/// the holders are owed. Venues are excluded by address: the curve is pinned at
/// construction (the factory's caller), the pool is introduced once by the
/// curve at graduation (`setPool`, one-shot like SigmaBigRed's). A Big Red
/// vault never appears here because Gold and Big Red are one-of (spec D1).
///
/// ============================================================================
/// WHY THERE IS NO `enroll` HERE WHEN SOLANA HAS ONE (D4 on that chain)
/// ============================================================================
/// On Solana a per-holder state row costs rent and must be created by a signer,
/// so the transfer hook cannot create one and eligibility is opt-in: a wallet
/// earns from the moment it `enroll`s and an un-enrolled wallet is untracked.
/// On the EVM a holder's slot is written by the transfer that gives them the
/// balance — there is no account to create and no payer to find — so every
/// non-venue holder is tracked automatically from the first wei they hold.
/// Same accumulator, same arithmetic, one fewer instruction.
///
/// ============================================================================
/// ROUNDING — THE INDEX HANDS OUT NO MORE THAN IT WAS GIVEN
/// ============================================================================
/// `inc = floor(amount × 2^64 / supply)` means the index can distribute
/// slightly LESS than `amount`; the remainder waits in `undistributed` and rides
/// the next distribution rather than being lost. A per-holder fold floors too,
/// so the sum of every claim is at most what was distributed. Both floors go
/// the same way, so `balance ≥ accounted ≥ Σ pending` holds from the first wei.
contract SigmaGoldToken is ERC20 {
    // ── Errors ──────────────────────────────────────────────────────────────
    error NotCreator();
    error NotLaunchpad();
    error AlreadySet();
    error ZeroAddress();
    error BadHour();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();

    // ── Constants ───────────────────────────────────────────────────────────
    /// @notice Index scale. 2^64, matching `programs/sigma-gold`'s u128
    ///         `acc_per_share` so the two chains' figures are comparable
    ///         number for number.
    uint256 public constant ACC_SCALE = 2 ** 64;

    // ── Immutables ──────────────────────────────────────────────────────────
    /// @notice The bonding curve that created this token and holds the curve
    ///         supply. Venue #1, and the only address that may introduce the
    ///         pool.
    address public immutable launchpad;
    /// @notice The wallet that created the launch. Its one privilege here is
    ///         `setGoldHour`; it cannot mint, pause, exempt an address or move
    ///         anyone's balance — and it is not paid by this contract at all.
    address public immutable creator;

    // ── Config ──────────────────────────────────────────────────────────────
    /// @notice The UTC hour (0–23) during which the creator leg is not charged
    ///         on any venue. `[hour:00, hour+1:00)`. Set at creation, changeable
    ///         by the creator — the only thing about this token that can change.
    uint8 public goldHourUtc;
    /// @notice The AMM pool after graduation. Venue #2. Zero until the curve
    ///         migrates — the curve IS the liquidity until then.
    address public pool;

    // ── Accumulator ─────────────────────────────────────────────────────────
    uint256 public accPerShare;
    uint256 public eligibleSupply;
    /// @notice Cumulative ETH handed to holders through the index. Monotone;
    ///         claims do not reduce it. The token page's "total reflected".
    uint256 public totalReflected;
    /// @notice ETH received that the index has not yet distributed — rounding
    ///         remainder, or income that arrived while nobody was eligible.
    ///         Rides the next distribution; never lost.
    uint256 public undistributed;
    /// @notice ETH this contract holds that the ledger already knows about:
    ///         outstanding claims plus `undistributed`. `sync()` distributes
    ///         anything the balance holds above this.
    uint256 public accounted;

    struct Holder {
        uint256 accPaid;
        uint256 pending;
    }

    mapping(address => Holder) private _holders;

    uint256 private _lock = 1;

    // ── Events ──────────────────────────────────────────────────────────────
    event GoldHourSet(uint8 hourUtc);
    event PoolSet(address indexed pool);
    event Pulled(uint256 fromCurve, uint256 fromPool);
    event Reflected(uint256 amount, uint256 accPerShare, uint256 eligibleSupply);
    event Claimed(address indexed wallet, uint256 amount);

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

    /// @param launchpad_ The curve. The factory passes its own `msg.sender`, so
    ///        the venue is whoever asked the factory — never a typed address.
    constructor(
        string memory name_,
        string memory symbol_,
        uint256 totalSupply_,
        address creator_,
        uint8 hourUtc_,
        address launchpad_
    ) ERC20(name_, symbol_) {
        if (creator_ == address(0) || launchpad_ == address(0)) revert ZeroAddress();
        if (hourUtc_ > 23) revert BadHour();
        launchpad = launchpad_;
        creator = creator_;
        goldHourUtc = hourUtc_;
        // Entire supply to the curve, exactly as SigmaLaunchToken does. The mint
        // is to a venue, so `_update` leaves eligibility at zero — and there is
        // no other mint anywhere in this contract.
        _mint(launchpad_, totalSupply_);
    }

    /* ── The hour ────────────────────────────────────────────────────────── */

    /// @notice Is `timestamp` inside UTC hour `hourUtc`? `[hour:00:00, hour+1:00:00)`.
    /// @dev    Pure so the boundaries can be pinned in a test without warping
    ///         the chain, and so the curve and the pool read ONE rule rather
    ///         than each carrying a copy.
    function isGoldHourAt(uint256 timestamp, uint8 hourUtc) public pure returns (bool) {
        return (timestamp / 1 hours) % 24 == hourUtc;
    }

    /// @notice Is the creator leg waived right now?
    function isGoldHour() external view returns (bool) {
        return isGoldHourAt(block.timestamp, goldHourUtc);
    }

    /// @notice Move the hour. Creator only, any time — the one mutable thing.
    function setGoldHour(uint8 hourUtc) external onlyCreator {
        if (hourUtc > 23) revert BadHour();
        goldHourUtc = hourUtc;
        emit GoldHourSet(hourUtc);
    }

    /* ── The venue's introduction ────────────────────────────────────────── */

    /// @notice Told once, by the curve, at graduation — BEFORE the seed moves,
    ///         so the LP allocation lands in a venue and never enters
    ///         eligibility.
    /// @dev    An address about to become the pool may already hold tokens: the
    ///         pool is deployed before migrate() in the authority flow, so a
    ///         transfer could have reached it. Its balance leaves eligibility
    ///         and whatever it had accrued returns to the pot for real holders
    ///         — a contract that cannot call claim() must not be left owed.
    function setPool(address pool_) external {
        if (msg.sender != launchpad) revert NotLaunchpad();
        if (pool != address(0)) revert AlreadySet();
        if (pool_ == address(0)) revert ZeroAddress();
        _retire(pool_);
        pool = pool_;
        emit PoolSet(pool_);
    }

    /* ── Income ──────────────────────────────────────────────────────────── */

    /// @notice Sweep whatever the venues hold for this token into the pot and
    ///         distribute it. Permissionless: it moves money only from the
    ///         venues' ledgers for THIS address into this contract, so there is
    ///         nobody it could benefit but the holders.
    function pull() external nonReentrant {
        (uint256 fromCurve, uint256 fromPool) = _pull();
        if (fromCurve + fromPool == 0) revert NothingToClaim();
        sync();
    }

    /// @notice Fold any ETH the ledger does not yet know about into the index.
    ///         Called by `receive()` on every arrival; callable by anyone for
    ///         the arrivals that bypass it.
    function sync() public {
        uint256 bal = address(this).balance;
        uint256 known = accounted;
        if (bal > known) {
            accounted = bal;
            _distribute(bal - known);
        }
    }

    /* ── Claims ──────────────────────────────────────────────────────────── */

    /// @notice Pay the caller everything they are owed, in ETH. Pulls from the
    ///         venues first, so a holder sees the leg from the trade a moment
    ///         ago without anyone having called pull().
    function claim() external nonReentrant returns (uint256 paid) {
        _pull();
        sync();
        _checkpoint(msg.sender);
        Holder storage h = _holders[msg.sender];
        paid = h.pending;
        if (paid == 0) revert NothingToClaim();
        h.pending = 0;
        accounted -= paid;
        (bool ok,) = payable(msg.sender).call{value: paid}("");
        if (!ok) revert TransferFailed();
        emit Claimed(msg.sender, paid);
    }

    /* ── Views ───────────────────────────────────────────────────────────── */

    /// @notice What `wallet` could claim right now from what has ALREADY been
    ///         distributed. Add `unpulled()` for what the venues still hold.
    function claimable(address wallet) external view returns (uint256) {
        if (_isVenue(wallet)) return 0;
        Holder storage h = _holders[wallet];
        uint256 owed = h.pending;
        uint256 acc = accPerShare;
        if (acc > h.accPaid) {
            owed += Math.mulDiv(balanceOf(wallet), acc - h.accPaid, ACC_SCALE);
        }
        return owed;
    }

    /// @notice The creator leg sitting at the venues, not yet pulled here. The
    ///         honest "pending" figure for a UI: claimable() alone understates
    ///         until someone pulls.
    function unpulled() external view returns (uint256) {
        uint256 owed = ISigmaGoldVenue(launchpad).claimable(address(this));
        address p = pool;
        if (p != address(0)) owed += ISigmaGoldVenue(p).claimable(address(this));
        return owed;
    }

    /// @notice A holder's checkpoint — the index it was last folded at and what
    ///         it has folded so far.
    function holderOf(address wallet) external view returns (uint256 accPaid, uint256 pending) {
        Holder storage h = _holders[wallet];
        return (h.accPaid, h.pending);
    }

    /// @notice The venues: they hold the market's inventory, not a position.
    function isVenue(address a) external view returns (bool) {
        return _isVenue(a);
    }

    /* ── The tracked transfer ────────────────────────────────────────────── */

    /// @dev Every movement of the token comes through here. Checkpoints on the
    ///      PRE-movement balances at the CURRENT index, then the ledger, then
    ///      eligibility — so a receiver's new tokens earn from the next
    ///      distribution and never from this one, and a sender's departing
    ///      tokens earned up to this moment and no further.
    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0)) {
            // The constructor's mint to the curve. A venue by definition, and
            // `launchpad` is not readable yet, so it is handled before any
            // venue test runs.
            super._update(from, to, value);
            return;
        }
        bool fromVenue = _isVenue(from);
        bool toVenue = _isVenue(to);
        if (!fromVenue) _checkpoint(from);
        if (!toVenue && to != from) _checkpoint(to);
        super._update(from, to, value);
        // A self-transfer moves nothing between parties: one checkpoint above,
        // and eligibility is left exactly where it was.
        if (from != to) {
            if (!fromVenue) eligibleSupply -= value;
            if (!toVenue) eligibleSupply += value;
        }
    }

    /// @dev Fold what `wallet` has earned since its last checkpoint into its
    ///      pending balance and stamp the index. Venues are never folded: their
    ///      balance is inventory, and folding it would hand the pot to a
    ///      contract that cannot claim.
    function _checkpoint(address wallet) private {
        if (_isVenue(wallet)) return;
        Holder storage h = _holders[wallet];
        uint256 acc = accPerShare;
        uint256 paid = h.accPaid;
        if (acc == paid) return;
        uint256 bal = balanceOf(wallet);
        if (bal > 0) {
            h.pending += Math.mulDiv(bal, acc - paid, ACC_SCALE);
        }
        h.accPaid = acc;
    }

    /// @dev Grow the index by `amount` plus whatever was waiting, over the
    ///      eligible supply. With nobody eligible the whole sum waits — the
    ///      Solana program's "the delta stays unaccounted until a holder
    ///      enrolls", expressed as a balance here.
    function _distribute(uint256 amount) private {
        uint256 total = amount + undistributed;
        if (total == 0) return;
        uint256 supply = eligibleSupply;
        if (supply == 0) {
            undistributed = total;
            return;
        }
        uint256 inc = Math.mulDiv(total, ACC_SCALE, supply);
        // What the index can actually hand out at this supply. At most `total`
        // — both divisions floor the same way — and the difference waits.
        uint256 spread = Math.mulDiv(inc, supply, ACC_SCALE);
        accPerShare += inc;
        totalReflected += spread;
        undistributed = total - spread;
        emit Reflected(spread, accPerShare, supply);
    }

    /// @dev Sweep both venues' pull balances for this address. Each claim()
    ///      lands in receive(), which syncs, so the accumulator is current by
    ///      the time this returns. Reverts on nothing to pull are swallowed by
    ///      checking first — a claim with an empty venue is not an error.
    function _pull() private returns (uint256 fromCurve, uint256 fromPool) {
        fromCurve = ISigmaGoldVenue(launchpad).claimable(address(this));
        if (fromCurve > 0) ISigmaGoldVenue(launchpad).claim();
        address p = pool;
        if (p != address(0)) {
            fromPool = ISigmaGoldVenue(p).claimable(address(this));
            if (fromPool > 0) ISigmaGoldVenue(p).claim();
        }
        if (fromCurve + fromPool > 0) emit Pulled(fromCurve, fromPool);
    }

    /// @dev An address becoming a venue leaves eligibility with its balance,
    ///      and anything it had folded goes back to the pot — see setPool.
    function _retire(address a) private {
        Holder storage h = _holders[a];
        uint256 bal = balanceOf(a);
        if (bal > 0) {
            _checkpoint(a);
            eligibleSupply -= bal;
        }
        uint256 owed = h.pending;
        if (owed > 0) {
            h.pending = 0;
            undistributed += owed;
            // The ETH is still here (accounted is unchanged); only its
            // destination moved. Re-spread it now if anyone can take it.
            _distribute(0);
        }
    }

    function _isVenue(address a) private view returns (bool) {
        return a == address(0) || a == launchpad || a == pool;
    }

    /// @dev Where every pull lands, and where a donation to the holders lands.
    ///      Distributes on arrival so a claim() in the same block sees it.
    receive() external payable {
        sync();
    }
}
