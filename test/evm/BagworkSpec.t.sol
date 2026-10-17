// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

/// The executable half of BAGWORK_CONTRACT_SPEC.md — the Bagwork CONTRACT
/// (creator-set tax on every token movement reflected to holders, two-gate
/// throttle on every movement OUT of a wallet), NOT the Bag Work bounty board.
///
/// ── ABSTRACT ON PURPOSE. NOTHING HERE RUNS UNTIL AN IMPLEMENTATION BINDS IT. ──
/// No contract implements Bagwork yet (spec §0). A test that imported one would
/// not compile and would take `forge test` — and verify:all behind it — down
/// with it. A test that stubbed one would test the stub. So the specs live in an
/// abstract contract that forge compiles but cannot deploy, and every observation
/// goes through the virtual hooks below. When the contract lands, the
/// implementer adds ONE concrete contract:
///
///     contract SigmaBagworkSpecTest is BagworkSpec { …bind the hooks… }
///
/// and all thirty-eight specs run against the real thing. scripts/evm/forge-test.mjs
/// refuses to run while a Bagwork contract exists under contracts/evm with no
/// such binding, so this file cannot be left silently dormant.
///
/// ── WHAT IS PINNED, AND WHAT IS DELIBERATELY NOT ──
/// Pinned: the founder's numbers and consequences — tax 0–300 bps, immutable,
/// sole source of the accumulator, never the creator's, charged on EVERY
/// movement of the token (sell, buy, transfer) with no exemption; a HARD WALL
/// at 20% of the window base that REVERTS for a wallet whose current holdings
/// are worth FLOOR_WEI or more and is lifted below that — the wall ONLY: a sub-floor
/// outflow is still taxed and still measured; a SOFT LINE at 5% that
/// permanently DISQUALIFIES while the outflow goes through — PROSPECTIVELY
/// (the pre-breach balance stays claimable and is paid in full) and PER WALLET
/// (a rebuy after selling to zero inherits it); both gates measure OUTFLOWS —
/// a sell at the venue or a transfer to another wallet, alike, in one window
/// against one base, with no venue check (decided 2026-09-29, reversing
/// revision 4's "taxed but not throttled"; "both routes share one window",
/// confirmed 2026-09-29); receiving is never an outflow; the window runs 24 h
/// from the wallet's LAST outflow, any route, any size, so a transfer that
/// hits the cap resets it exactly as a sale does (A8, confirmed 2026-09-30); the
/// transfer tax carved from the amount moved so the sender parts with exactly
/// what it sent and the receiver gets the net (decided 2026-09-29); the
/// accumulator holds and pays the LAUNCH TOKEN — it grows by exactly each tax
/// in tokens, and a claim grows the claimer's balance by exactly the amount
/// paid, untaxed (decided 2026-09-29); at zero tax the reflection pool is off
/// and the throttle stays ON, both gates, both routes — it is a separate
/// anti-dump mechanism, not part of the tax system (decided 2026-09-29, the
/// founder's last word on it, superseding the same day's "switches the
/// throttle off too"); and holdings are valued LIVE from the token's own
/// pool, so the floor follows the price (decided 2026-09-29) — the floor
/// specs judge by the contract's OWN valuation (_holdingsWei) and I31 pins
/// that it moves with the pool, while the floor that valuation is compared
/// against is a NATIVE-ASSET CONSTANT — half an ETH, the EVM counterpart of
/// Solana's 10 SOL (decided 2026-10-05, replacing a $1,000 figure read from a
/// venue-level dollar-stable pool). Not pinned: the venue mechanics, the
/// accumulator's pro-rata arithmetic, and the pool-reading arithmetic itself —
/// the hooks are written so any of those bind.
///
/// ── THE MEASUREMENT (spec §4.1, assumption A1 — confirmed 2026-09-28) ──
/// The window opens on a wallet's first outflow and lasts 24 h; the BASE is
/// the balance at that moment; every outflow in the window — sells and
/// transfers out alike (spec §4.1, reading A7) — accumulates against it.
/// Ten specs fail under the other reading (20% of whatever is left, again and
/// again): test_hardWall_above20pct_reverts, test_hardWall_isCumulativeOnTheWindowBase,
/// test_hardWall_resetsAfter24h, test_disqualified_isStillBoundByTheHardWall,
/// test_transfer_isAnOutflow_walledAndMeasuredLikeASell's shared-total
/// assertion, the three clock specs below, and the two venue specs that reach
/// the cap on the AMM. Measured against a throwaway binding of each reading,
/// never committed.
///
/// ── THE CLOCK (spec §4.1, A8 — stated 2026-09-29, confirmed 2026-09-30) ──
/// The window stays live until 24 h after the wallet's LAST outflow, not 24 h
/// after it opened. A sale and a transfer re-anchor it alike
/// (test_window_runs24hFromTheLastOutflow_bySale,
/// test_window_runs24hFromTheLastOutflow_aTransferHittingTheCapResetsItLikeASale),
/// and so does an outflow of any size
/// (test_window_anyOutflowReanchorsTheClock_notOnlyACapHit). Under the
/// narrower reading — only a cap-hitting outflow re-anchors — the last of
/// those fails, and 20% minus one wei at hour 23 buys a fresh 20% at hour 24.
/// With no rolling clock at all (expiry fixed 24 h after the window opened)
/// all three fail.
///
/// ── THE VENUES (decided 2026-09-30) ──
/// The rules follow the wallet, not the pool. The bonding curve and the AMM
/// are both the venue's own, and every rule binds on either — the wall, the
/// line, the floor and the tax — with one window per wallet spanning
/// graduation (test_venue_afterGraduation_theWallAndTheLineBindOnTheAmm,
/// test_venue_theWindowFollowsTheWallet_acrossGraduation,
/// test_venue_afterGraduation_theFloorAndTheTaxBindOnTheAmm). The venue's
/// reserves and the accumulator are counterparties, not holders: they earn
/// nothing, before or after graduation, and graduation itself — the venue's
/// tokens moving between its own accounts — is not a taxed movement (A9,
/// confirmed 2026-09-30, test_venue_reservesAreCounterparties_notHolders).
abstract contract BagworkSpec is Test {
    uint256 internal constant BPS = 10_000;
    uint16 internal constant MAX_TAX_BPS = 300; // spec §2
    uint256 internal constant HARD_WALL_BPS = 2_000; // spec §4.2 — reverts above
    uint256 internal constant SOFT_LINE_BPS = 500; // spec §4.3 — disqualifies above
    uint256 internal constant WINDOW = 24 hours; // spec §4.1
    /// spec §4.6 — THE FLOOR: half an ETH, in wei. A NATIVE-ASSET CONSTANT on
    /// the same rule as Solana's 10 SOL (decided 2026-10-05), replacing the
    /// $1,000 micro-dollar figure this suite measured until then. No USD, no
    /// oracle, no venue registry: a Sigma pool is ETH-quoted, so the reserve
    /// ratio is a price in wei already and a bag's worth compares against this
    /// directly. The suite's own history: $500 → $1,000 (2026-09-30) → 0.5 ETH.
    uint256 internal constant FLOOR_WEI = 0.5 ether;

    /// The three worths the floor specs fund to, as ratios of the floor rather
    /// than literals — which is what let them survive the move off dollars
    /// unchanged in meaning. 4× is "well above", 1.2× is "just above, and 20%
    /// off it lands below", 0.6× is "below".
    uint256 internal constant WORTH_WELL_ABOVE = FLOOR_WEI * 4; // was $4,000
    uint256 internal constant WORTH_JUST_ABOVE = (FLOOR_WEI * 12) / 10; // was $1,200
    uint256 internal constant WORTH_BELOW = (FLOOR_WEI * 6) / 10; // was $600

    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant CAROL = address(0xCA201);

    /// A buy big enough that percentages of the resulting balance are whole
    /// tokens and never round to zero, AND that lands the wallet well above the
    /// floor (spec §4.6) — the binding must make it worth several times
    /// FLOOR_WEI, and _aliceFunded checks, or every wall spec would pass
    /// vacuously through the sub-floor exemption. Units are the venue's quote.
    uint256 internal constant QUOTE_IN = 1 ether;

    /* ── The binding surface ─────────────────────────────────────────────── */

    /// Deploy a fresh Bagwork market whose creator is CREATOR with this tax.
    /// MUST revert for taxBps > MAX_TAX_BPS.
    function _deploy(uint16 taxBps) internal virtual;

    /// The tax the live market carries.
    function _taxBps() internal view virtual returns (uint16);

    /// `wallet` acquires tokens through a venue swap spending `quoteIn`. The
    /// swap is taxed like any other; whatever lands is what the tests measure.
    function _buy(address wallet, uint256 quoteIn) internal virtual;

    /// `wallet` acquires tokens through a venue buy sized so that the
    /// CONTRACT'S OWN valuation of its holdings afterwards (_holdingsWei)
    /// lands close to `targetWei` — within the binding's tolerance, which the
    /// floor specs make explicit with a precondition on each side of the floor.
    /// Taxed like `_buy`.
    function _buyWorth(address wallet, uint256 targetWei) internal virtual;

    /// The contract's own valuation of `wallet`'s current holdings, IN WEI —
    /// the figure the floor is judged on. Decided 2026-09-29 (spec §4.6, was
    /// A4): LIVE, from the token's own pool. Denominated in the native asset
    /// since 2026-10-05: the pool is ETH-quoted, so its reserve ratio is the
    /// price and ONE read is the whole valuation — no dollar conversion, no
    /// second pool, no oracle, no fixed rate. The pool-reading arithmetic is
    /// the binding's; I31 pins that the figure follows the pool.
    function _holdingsWei(address wallet) internal view virtual returns (uint256);

    /// Move the token's spot price in ITS OWN pool down by at least `bps` of
    /// the current price, by whatever the venue allows — a third party's dump,
    /// a liquidity move — without touching any wallet the spec is watching.
    /// The specs never read the price; they read the valuation that follows
    /// from it (_holdingsWei). Spec §4.6, decided 2026-09-29.
    function _crashTokenPrice(uint256 bps) internal virtual;

    /// `wallet` sells exactly `tokens` through a venue swap. MUST revert when
    /// gate 1 refuses it. Reverting for any other reason is a binding bug.
    function _sell(address wallet, uint256 tokens) internal virtual;

    /// `from` moves `tokens` to `to` by a plain token transfer — NOT through the
    /// venue. Taxed like any movement (spec §2) and THROTTLED like a sell (spec
    /// §4.5, decided 2026-09-29): an outflow, walled and measured, with no
    /// venue check. MUST revert when gate 1 refuses it; reverting for any
    /// other reason is a binding bug. The tax is carved from the amount moved
    /// (spec §2, decided 2026-09-29): `from` parts with exactly `tokens`, `to`
    /// receives `tokens` minus the tax.
    function _transfer(address from, address to, uint256 tokens) internal virtual;

    function _balance(address wallet) internal view virtual returns (uint256);

    /// Reflections `wallet` could claim right now, in LAUNCH TOKENS — the
    /// reward asset, decided 2026-09-29 (spec §3).
    function _claimable(address wallet) internal view virtual returns (uint256);

    /// Claims everything `wallet` can claim, as `wallet`, and returns the amount
    /// paid, in launch tokens: the wallet's balance grows by exactly `paid`, and
    /// the payout is not a taxed movement (spec §3, reading A6). MUST succeed
    /// for a disqualified wallet with a non-zero balance — disqualification is
    /// prospective.
    function _claim(address wallet) internal virtual returns (uint256 paid);

    /// Has gate 2 struck this wallet?
    function _disqualified(address wallet) internal view virtual returns (bool);

    /// Cumulative tax routed into the reflection pool since deployment, in
    /// launch tokens. Monotone non-decreasing; unchanged by claims.
    function _accumulator() internal view virtual returns (uint256);

    /// The accumulator's ACTUAL HOLDINGS — the pot a claim is paid out of, not
    /// the cumulative tax ever routed into it.
    ///
    /// ⚠️ DISTINCT FROM `_accumulator()` ON PURPOSE, and conflating them makes a
    /// solvency assertion inert. `_accumulator()` is monotone non-decreasing and
    /// unchanged by claims by design, so `assertEq(_accumulator(), before)`
    /// after a claim CANNOT FAIL — not for a refused claim, a successful one, or
    /// one that drains the pot. A spec written that way reads as a solvency
    /// check and asserts nothing. This hook is the balance that actually moves.
    function _pot() internal view virtual returns (uint256);

    /// Everything Bagwork has ever paid the CREATOR as creator. Must stay 0.
    function _creatorProceedsFromBagwork() internal view virtual returns (uint256);

    /// The venue's own fee take so far (the 1.30% stream), in its own units.
    /// Read from the venue, never from Bagwork — Bagwork does not reference it.
    function _platformFeeCollected() internal view virtual returns (uint256);

    /// Graduates the market from the bonding curve to the AMM pool through the
    /// venue's own graduation path. Afterwards `_buy` / `_sell` are AMM swaps
    /// and `_platformFeeCollected` reads the pool's fee take. MUST NOT change
    /// any watched wallet's balance, and MUST NOT grow the accumulator: the
    /// venue's own tokens moving between its own accounts are not a taxed
    /// movement (A9, confirmed 2026-09-30). Spec: the rules follow the wallet,
    /// not the pool (decided 2026-09-30) — I35–I38.
    function _graduate() internal virtual;

    /// Has the market graduated to the AMM?
    function _graduated() internal view virtual returns (bool);

    /// The address holding the live venue's token reserve — the curve before
    /// graduation, the pool after. A9, confirmed 2026-09-30 (spec §4.5): a
    /// counterparty, not a holder — it earns no reflections, and a movement
    /// out of it is a buy.
    function _venue() internal view virtual returns (address);

    /* ── Helpers ─────────────────────────────────────────────────────────── */
    //
    // ⚠️ EVERY WARP READS vm.getBlockTimestamp(), NEVER block.timestamp.
    // foundry.toml compiles with via_ir, and the IR optimizer treats
    // block.timestamp as invariant within one call — which it is on a real
    // chain — so in a loop it reads it ONCE and every `vm.warp(block.timestamp
    // + WINDOW)` after the first warped to the same second. Measured: the
    // sell-down helper's second window never opened and the wall reverted on
    // the second sell. The cheatcode reads the warped value each time.

    /// External re-entry so a revert anywhere inside `_sell` / `_transfer` —
    /// approve, router, venue, token — is caught as one outcome.
    /// `vm.expectRevert` would bind to the first external call the binding
    /// happens to make, which is not the point.
    function __spec_sell(address wallet, uint256 tokens) external {
        require(msg.sender == address(this), "spec: internal");
        _sell(wallet, tokens);
    }

    function __spec_transfer(address from, address to, uint256 tokens) external {
        require(msg.sender == address(this), "spec: internal");
        _transfer(from, to, tokens);
    }

    function __spec_deploy(uint16 taxBps) external {
        require(msg.sender == address(this), "spec: internal");
        _deploy(taxBps);
    }

    function _trySell(address wallet, uint256 tokens) internal returns (bool ok) {
        try this.__spec_sell(wallet, tokens) {
            ok = true;
        } catch {
            ok = false;
        }
    }

    function _tryTransfer(address from, address to, uint256 tokens) internal returns (bool ok) {
        try this.__spec_transfer(from, to, tokens) {
            ok = true;
        } catch {
            ok = false;
        }
    }

    function _tryDeploy(uint16 taxBps) internal returns (bool ok) {
        try this.__spec_deploy(taxBps) {
            ok = true;
        } catch {
            ok = false;
        }
    }

    function __spec_claim(address wallet) external returns (uint256) {
        require(msg.sender == address(this), "spec: internal");
        return _claim(wallet);
    }

    /// `_claim` for a wallet the spec expects to be REFUSED. Same external
    /// re-entry as `_trySell`, and for the same reason: a refusal may come from
    /// the token, from a gate, or from the ledger running out, and all three are
    /// one outcome here — nothing was paid.
    function _tryClaim(address wallet) internal returns (bool ok, uint256 paid) {
        try this.__spec_claim(wallet) returns (uint256 p) {
            ok = true;
            paid = p;
        } catch {
            ok = false;
        }
    }

    function _pct(uint256 base, uint256 bps) internal pure returns (uint256) {
        return (base * bps) / BPS;
    }

    /// A fresh market at `taxBps` with ALICE holding a window-sized balance.
    function _aliceFunded(uint16 taxBps) internal returns (uint256 base) {
        _deploy(taxBps);
        _buy(ALICE, QUOTE_IN);
        base = _balance(ALICE);
        assertGt(base, BPS, "binding: ALICE's balance must be > 10_000 units so bps fractions are exact");
        assertGe(
            _holdingsWei(ALICE),
            FLOOR_WEI,
            "binding: QUOTE_IN must land ALICE at or above the half-ETH floor, or every wall spec passes vacuously"
        );
    }

    /* ── §2 The tax ──────────────────────────────────────────────────────── */

    /// I1
    function test_taxBps_isBoundedAt300() public {
        assertTrue(_tryDeploy(MAX_TAX_BPS), "300 bps is the ceiling and must deploy");
        assertEq(_taxBps(), MAX_TAX_BPS);
        assertFalse(_tryDeploy(MAX_TAX_BPS + 1), "301 bps must be refused at creation");
        assertTrue(_tryDeploy(0), "0 bps (reflections off) must deploy");
        assertEq(_taxBps(), 0);
    }

    /// I2 — the observable half. The absence of a setter / admin path is a
    /// source-level requirement (spec §2) checked at review; an abstract suite
    /// cannot prove a function does not exist.
    function test_taxBps_isImmutableAcrossActivity() public {
        uint256 base = _aliceFunded(250);
        assertEq(_taxBps(), 250);
        _sell(ALICE, _pct(base, 100));
        _buy(BOB, QUOTE_IN);
        vm.warp(vm.getBlockTimestamp() +WINDOW + 1);
        _sell(ALICE, _pct(_balance(ALICE), 100));
        assertEq(_taxBps(), 250, "taxBps moved after trading / a window rollover");
    }

    /// I3 — decided 2026-09-29 (was assumption A3, the other way): zero tax
    /// switches off the REFLECTIONS ONLY — nothing accrues, nothing is owed —
    /// and the throttle stays on, both gates, by sale or by transfer. "The
    /// throttle is not part of the tax system. It's a separate anti-dump
    /// mechanism that protects the market regardless of whether the creator
    /// wants reflections."
    function test_taxZero_isReflectionsOff_theThrottleStaysOn() public {
        uint256 base = _aliceFunded(0);
        assertEq(_accumulator(), 0, "a buy at 0 bps must route nothing to the accumulator");
        assertFalse(_trySell(ALICE, _pct(base, 2_500)), "at 0 bps the wall is still up: 25% by sale must revert");
        assertFalse(_tryTransfer(ALICE, BOB, _pct(base, 2_500)), "and 25% by transfer must revert");
        assertEq(_balance(ALICE), base, "a reverted outflow must move nothing");
        assertTrue(_trySell(ALICE, _pct(base, 1_000)), "10% is under the wall: allowed");
        assertTrue(_disqualified(ALICE), "and over the line: the line still strikes at 0 bps");
        _buy(BOB, QUOTE_IN); // a movement by someone else, untaxed
        assertEq(_accumulator(), 0, "zero tax is the reflection pool off: nothing ever accrues");
        assertEq(_claimable(BOB), 0, "and nobody is owed anything");
    }

    /// I4 — same swap, three rates: the accumulator's take scales with taxBps.
    function test_tax_isLinearInRate() public {
        _deploy(100);
        _buy(ALICE, QUOTE_IN);
        uint256 at100 = _accumulator();
        assertGt(at100, 0, "a taxed buy must route something to the accumulator");

        _deploy(300);
        _buy(ALICE, QUOTE_IN);
        uint256 at300 = _accumulator();
        // Integer floors can differ by a couple of wei between 3·floor(x) and floor(3x).
        assertApproxEqAbs(at300, 3 * at100, 2, "the tax is not linear in taxBps");
    }

    /// I5
    function test_creator_receivesNoneOfTheTax() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _buy(BOB, QUOTE_IN);
        _sell(ALICE, _pct(base, 100));
        assertGt(_accumulator(), 0, "precondition: tax flowed");
        assertEq(_creatorProceedsFromBagwork(), 0, "the creator was paid from the tax");
        assertEq(_claimable(CREATOR), 0, "a creator holding nothing accrued reflections");
    }

    /// I6 — the two streams do not interact: the venue's take for the same
    /// swap is identical whatever the tax is.
    function test_platformFee_isIndependentOfTheTax() public {
        _deploy(0);
        _buy(ALICE, QUOTE_IN);
        uint256 feeAt0 = _platformFeeCollected();

        _deploy(100);
        _buy(ALICE, QUOTE_IN);
        uint256 feeAt100 = _platformFeeCollected();

        _deploy(MAX_TAX_BPS);
        _buy(ALICE, QUOTE_IN);
        uint256 feeAt300 = _platformFeeCollected();

        assertGt(feeAt0, 0, "precondition: the venue charges its fee");
        assertEq(feeAt100, feeAt0, "the platform fee moved with the tax");
        assertEq(feeAt300, feeAt0, "the platform fee moved with the tax");
    }

    /* ── §4.5 Buys ───────────────────────────────────────────────────────── */

    /// I7
    function test_buys_areNeverThrottled() public {
        _deploy(MAX_TAX_BPS);
        for (uint256 i = 0; i < 6; i++) {
            _buy(ALICE, QUOTE_IN); // reverting here fails the test outright
        }
        assertFalse(_disqualified(ALICE), "buying disqualified a wallet");
    }

    /* ── §4.2 Gate 1, the hard wall ──────────────────────────────────────── */

    /// I8
    function test_hardWall_exactly20pct_isAllowed() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS)), "exactly 20% must be allowed");
    }

    /// I9
    function test_hardWall_above20pct_reverts() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertFalse(_trySell(ALICE, _pct(base, HARD_WALL_BPS) + 1), "20% + 1 wei must revert");
        // And the wall is a wall: nothing more fits once it is reached.
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS)));
        assertFalse(_trySell(ALICE, 1), "1 wei past the wall must revert");
    }

    /// I10 — cumulative on the base fixed when the window opened. The second
    /// 10% is 12.5% of the THEN-current balance; a per-sell reading would let a
    /// third sell through, and a fourth, for ever.
    function test_hardWall_isCumulativeOnTheWindowBase() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertTrue(_trySell(ALICE, _pct(base, 1_000)), "10% must be allowed");
        assertTrue(_trySell(ALICE, _pct(base, 1_000)), "another 10% (cumulative 20%) must be allowed");
        assertFalse(_trySell(ALICE, 1), "1 wei past a cumulative 20% must revert");
    }

    /// I11
    function test_hardWall_resetsAfter24h() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS)));

        vm.warp(vm.getBlockTimestamp() +WINDOW - 1);
        assertFalse(_trySell(ALICE, 1), "the window is 24 h; 23:59:59 is still inside it");

        vm.warp(vm.getBlockTimestamp() +1);
        uint256 newBase = _balance(ALICE);
        assertTrue(_trySell(ALICE, _pct(newBase, HARD_WALL_BPS)), "a new window has a fresh 20% of the NEW base");
        assertFalse(_trySell(ALICE, 1), "and its own wall");
    }

    /* ── §4.1 The clock: the window runs 24 h from the last outflow (A8) ── */

    /// I32 — the rolling clock, by sale: the window stays live until 24 h
    /// after the wallet's LAST outflow, not 24 h after it opened. 10% at hour
    /// 0 opens it; 10% at hour 12 hits the cap; hour 24 is only 12 h after
    /// that, so nothing fits by either route; hour 36 is a fresh window.
    function test_window_runs24hFromTheLastOutflow_bySale() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        uint256 x = _pct(base, 1_000);
        _sell(ALICE, x); // hour 0: the window opens
        vm.warp(vm.getBlockTimestamp() + 12 hours);
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS) - x), "hour 12: the rest of the 20% is exactly the cap");
        vm.warp(vm.getBlockTimestamp() + 12 hours); // hour 24
        assertFalse(_trySell(ALICE, 1), "hour 24 is 24 h after the window opened but 12 h after the last outflow: still walled");
        assertFalse(_tryTransfer(ALICE, BOB, 1), "by either route");
        vm.warp(vm.getBlockTimestamp() + 12 hours - 1); // hour 36 less one second
        assertFalse(_trySell(ALICE, 1), "23:59:59 after the last outflow is still inside the window");
        vm.warp(vm.getBlockTimestamp() + 1); // hour 36
        uint256 newBase = _balance(ALICE);
        assertTrue(_trySell(ALICE, _pct(newBase, HARD_WALL_BPS)), "24 h after the last outflow: a fresh window, a fresh 20% of the NEW base");
        assertFalse(_trySell(ALICE, 1), "and its own wall");
    }

    /// I33 — the founder's asked-for pin: a transfer that hits the cap resets
    /// the window exactly as a sale would. The clock of I32 with the
    /// cap-hitting outflow a transfer, and the fresh window then used by sale.
    function test_window_runs24hFromTheLastOutflow_aTransferHittingTheCapResetsItLikeASale() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        uint256 x = _pct(base, 1_000);
        _sell(ALICE, x); // hour 0: the window opens
        vm.warp(vm.getBlockTimestamp() + 12 hours);
        assertTrue(_tryTransfer(ALICE, BOB, _pct(base, HARD_WALL_BPS) - x), "hour 12: the rest of the 20% out by transfer is exactly the cap");
        vm.warp(vm.getBlockTimestamp() + 12 hours); // hour 24
        assertFalse(_trySell(ALICE, 1), "hour 24: the transfer re-anchored the clock; a sale is still walled");
        assertFalse(_tryTransfer(ALICE, BOB, 1), "and so is a transfer");
        vm.warp(vm.getBlockTimestamp() + 12 hours); // hour 36
        assertTrue(_trySell(ALICE, _pct(_balance(ALICE), HARD_WALL_BPS)), "hour 36: 24 h after the transfer, a fresh 20%");
        assertFalse(_trySell(ALICE, 1), "and its own wall");
    }

    /// I34 — A8, confirmed 2026-09-30 (the part the founder's first sentence
    /// did not spell out): EVERY outflow re-anchors the clock, not only one
    /// that hits the cap. 5%
    /// at hour 0, 1% at hour 23: hour 24 is one hour after the last outflow,
    /// so it is the same window — the remaining 14% of the OLD base fits, 20%
    /// of the new base does not, and the fresh window comes 24 h after
    /// whichever outflow is last. Under the narrower reading 20% minus one wei
    /// at hour 23 would not be a cap hit, the window would expire at hour 24,
    /// and a fresh 20% would follow an hour later: 40% in an hour.
    function test_window_anyOutflowReanchorsTheClock_notOnlyACapHit() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, 500)); // hour 0: 5%, the window opens
        vm.warp(vm.getBlockTimestamp() + 23 hours);
        assertTrue(_trySell(ALICE, _pct(base, 100)), "hour 23: 1% is nowhere near the cap");
        vm.warp(vm.getBlockTimestamp() + 1 hours); // hour 24
        assertFalse(
            _trySell(ALICE, _pct(_balance(ALICE), HARD_WALL_BPS)),
            "hour 24 is one hour after the last outflow: the same window, and 20% of the new base does not fit"
        );
        assertFalse(_tryTransfer(ALICE, BOB, _pct(_balance(ALICE), HARD_WALL_BPS)), "by either route");
        uint256 remaining = _pct(base, HARD_WALL_BPS) - _pct(base, 500) - _pct(base, 100);
        assertTrue(_trySell(ALICE, remaining), "what fits is the rest of the OLD base's 20%");
        assertFalse(_trySell(ALICE, 1), "and then nothing");
        vm.warp(vm.getBlockTimestamp() + 24 hours); // hour 48: 24 h after the hour-24 outflow
        assertTrue(_trySell(ALICE, _pct(_balance(ALICE), HARD_WALL_BPS)), "24 h after the last outflow: a fresh window");
    }

    /* ── The venues: the rules follow the wallet, not the pool (2026-09-30) ── */

    /// I35 — after graduation the wall and the line bind on the AMM exactly as
    /// on the curve: 25% reverts, 15% succeeds and disqualifies, the cap is
    /// the cap, by sale or by transfer. No AMM-only path around the discipline.
    function test_venue_afterGraduation_theWallAndTheLineBindOnTheAmm() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _graduate();
        assertTrue(_graduated(), "precondition: the market is on the AMM");
        assertEq(_balance(ALICE), base, "precondition: graduation moved no holder's tokens");
        assertFalse(_trySell(ALICE, _pct(base, 2_500)), "25% on the AMM must revert: the wall follows the wallet");
        assertFalse(_tryTransfer(ALICE, BOB, _pct(base, 2_500)), "and 25% out by transfer after graduation");
        assertTrue(_trySell(ALICE, _pct(base, 1_500)), "15% on the AMM must succeed (under the wall)");
        assertTrue(_disqualified(ALICE), "and disqualify (over the line): the line follows the wallet");
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS) - _pct(base, 1_500)), "up to the cap is still allowed");
        assertFalse(_trySell(ALICE, 1), "and the cap is the cap on the AMM");
    }

    /// I36 — one window per wallet, spanning graduation: 10% on the curve and
    /// the rest of the 20% on the AMM is the cap, and one more wei on the AMM
    /// reverts. The window is the wallet's, not the pool's.
    function test_venue_theWindowFollowsTheWallet_acrossGraduation() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        uint256 x = _pct(base, 1_000);
        _sell(ALICE, x); // on the curve
        _graduate();
        assertTrue(_graduated(), "precondition: the market is on the AMM");
        assertTrue(_trySell(ALICE, _pct(base, HARD_WALL_BPS) - x), "10% on the curve then the rest of the 20% on the AMM: allowed");
        assertFalse(_trySell(ALICE, 1), "1 wei more on the AMM must revert: one window, both venues");
        assertFalse(_tryTransfer(ALICE, BOB, 1), "and by transfer");
    }

    /// I37 — after graduation the floor and the tax bind on the AMM: a
    /// sub-floor bag bought on the AMM clips out in one AMM sale, taxed at the
    /// creator rate into the accumulator, disqualified, and the pool's own fee
    /// accrues beside it (two streams, spec §1).
    function test_venue_afterGraduation_theFloorAndTheTaxBindOnTheAmm() public {
        _deploy(MAX_TAX_BPS);
        _graduate();
        assertTrue(_graduated(), "precondition: the market is on the AMM");
        _fundBelow(BOB, WORTH_BELOW); // bought on the AMM
        uint256 bag = _balance(BOB);
        uint256 acc0 = _accumulator();
        uint256 fee0 = _platformFeeCollected();
        assertTrue(_trySell(BOB, bag), "below the floor, on the AMM, the whole bag clips out in one sale");
        assertEq(_balance(BOB), 0);
        assertEq(_accumulator() - acc0, _pct(bag, MAX_TAX_BPS), "taxed at the creator rate, in launch tokens, on the AMM");
        assertTrue(_disqualified(BOB), "and 100% is over the line, on the AMM");
        assertGt(_platformFeeCollected(), fee0, "the pool's own fee accrues beside it: two streams");
    }

    /// I38 — A9, confirmed 2026-09-30: the venue's reserves are counterparties,
    /// not holders. Neither the curve's reserve nor the pool's earns
    /// reflections, neither is measured (a movement out of a reserve is a buy),
    /// and graduation — the venue's tokens moving between its own accounts — is
    /// not a taxed movement.
    function test_venue_reservesAreCounterparties_notHolders() public {
        _aliceFunded(MAX_TAX_BPS);
        _buy(BOB, QUOTE_IN); // taxed movements: holders accrue
        assertGt(_claimable(ALICE), 0, "precondition: a holder accrued");
        assertEq(_claimable(_venue()), 0, "the curve's reserve is not a holder: it earns nothing");
        assertFalse(_disqualified(_venue()), "and its outflows are buys: never measured");
        _assertAReserveCannotClaim();
        uint256 acc0 = _accumulator();
        uint256 owed0 = _claimable(ALICE);
        _graduate();
        assertEq(_accumulator(), acc0, "graduation moves the venue's own tokens between its own accounts: not a taxed movement");
        assertEq(_claimable(ALICE), owed0, "and nobody accrues on it");
        _buy(CAROL, QUOTE_IN);
        _sell(ALICE, _pct(_balance(ALICE), 100));
        assertEq(_claimable(_venue()), 0, "nor is the pool's reserve a holder");
        assertFalse(_disqualified(_venue()), "nor is it measured");
        _assertAReserveCannotClaim();
    }

    /// "Earns nothing" has to hold of the CLAIM PATH and not only of the view —
    /// a reserve holds most of the supply, so an implementation whose claim and
    /// whose `claimable` disagree about it does not short-change anyone by a
    /// rounding error, it empties the accumulator and leaves the real holders'
    /// claims unpayable.
    ///
    /// ⚠️ THIS ASSERTION PASSED ON THE BUILD THAT HAD EXACTLY THAT BUG, and it
    /// is recorded here so nobody reads it as the proof. In this fixture the
    /// reserve's bag dwarfs the eligible supply, so the bogus credit exceeded
    /// the pot and the ledger refused it — a refusal for the wrong reason, and
    /// indistinguishable from the right one here. The drain is only visible
    /// where the bogus credit is small enough to be payable, which takes a
    /// chosen fixture: SigmaBagworkFalsification's F16, which went red on that
    /// build. What this one does rule out is a build that cheerfully pays a
    /// reserve whatever the pot can cover.
    /// ⚠️ WHY THERE IS NO "STATE DID NOT MOVE" ASSERTION HERE, THOUGH ONE READS
    /// AS THE OBVIOUS THING TO WRITE. Once `assertFalse(ok)` holds, the claim
    /// REVERTED, and an EVM revert rolls every state change back atomically —
    /// so `assertEq(_balance(reserve), bag)`, `assertEq(_accumulator(), acc0)`
    /// and `assertEq(_pot(), pot0)` are all TRUE BY CONSTRUCTION after it and
    /// cannot fail for any build. This helper carried one such line
    /// (`_accumulator()`, which is `totalTaxCollected()` and never moves on a
    /// claim at all, so it was doubly inert) and it read as a solvency check
    /// while asserting nothing. Solvency on a SUCCESSFUL claim is I30's
    /// `pot0 - _pot() == paid`, and the drain itself is F16/F17.
    ///
    /// What IS falsifiable here, and is not implied by the revert, is that the
    /// VIEW AGREES WITH THE REFUSAL. The defect this guards against diverged
    /// exactly there: `claimable()` gated counterparties and returned 0 while
    /// `claim()` had no gate and paid out — the view said "owed nothing" about
    /// an address the ledger would pay. One of those two had to be wrong, and
    /// a spec that only checks the refusal would not notice the disagreement.
    function _assertAReserveCannotClaim() internal {
        address reserve = _venue();
        assertEq(_claimable(reserve), 0, "a venue reserve must be owed nothing by the view");
        (bool ok, uint256 paid) = _tryClaim(reserve);
        assertFalse(ok, "a venue reserve's claim must be refused outright");
        assertEq(paid, 0, "and pay it nothing");
        assertEq(_claimable(reserve), 0, "and the view must still agree after the refusal");
    }

    /* ── §4.3 Gate 2, the soft line ──────────────────────────────────────── */

    /// I12 — exactly 5% is "not more than 5%": reflections continue.
    function test_softLine_exactly5pct_keepsReflections() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, SOFT_LINE_BPS));
        assertFalse(_disqualified(ALICE), "exactly 5% must not disqualify");

        uint256 before = _claimable(ALICE);
        _buy(BOB, QUOTE_IN); // a taxed swap by someone else
        assertGt(_claimable(ALICE), before, "an eligible holder must keep accruing reflections");
    }

    /// I13 — the sell goes through; eligibility does not.
    function test_softLine_above5pct_disqualifies_butTheSellSucceeds() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertTrue(_trySell(ALICE, _pct(base, SOFT_LINE_BPS) + 1), "5% + 1 wei is under the wall and MUST succeed");
        assertTrue(_disqualified(ALICE), "5% + 1 wei must disqualify");

        uint256 frozen = _claimable(ALICE);
        _buy(BOB, QUOTE_IN);
        _buy(CAROL, QUOTE_IN);
        assertEq(_claimable(ALICE), frozen, "a disqualified wallet accrued more reflections");
    }

    /// I14 — cumulative within the window; a new window starts clean.
    function test_softLine_isCumulativeWithinTheWindow() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, 300));
        assertFalse(_disqualified(ALICE), "3% is under the line");
        _sell(ALICE, _pct(base, 300));
        assertTrue(_disqualified(ALICE), "3% + 3% in one window is 6%: over the line");

        // A different wallet, the same two sells a window apart.
        _buy(BOB, QUOTE_IN);
        uint256 bobBase = _balance(BOB);
        _sell(BOB, _pct(bobBase, 300));
        vm.warp(vm.getBlockTimestamp() +WINDOW);
        _sell(BOB, _pct(_balance(BOB), 300));
        assertFalse(_disqualified(BOB), "3% then, a window later, 3% must not disqualify");
    }

    /// I15
    function test_disqualification_isPermanent() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, 1_000));
        assertTrue(_disqualified(ALICE));

        vm.warp(vm.getBlockTimestamp() +30 days);
        assertTrue(_disqualified(ALICE), "disqualification lapsed with time");
        uint256 frozen = _claimable(ALICE);
        _buy(BOB, QUOTE_IN);
        assertEq(_claimable(ALICE), frozen, "a permanently disqualified wallet accrued again");
    }

    /* ── §4 The two gates are two gates ──────────────────────────────────── */

    /// I16 — THE UN-CONFLATION TEST. A 15% sell is over the line and under the
    /// wall: it succeeds and disqualifies. A 25% sell is over the wall: it
    /// reverts, and a reverted sell disqualifies nobody.
    function test_gatesAreDistinct_15pctDisqualifies_25pctReverts() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        assertTrue(_trySell(ALICE, _pct(base, 1_500)), "15% must succeed (under the wall)");
        assertTrue(_disqualified(ALICE), "15% must disqualify (over the line)");

        _buy(BOB, QUOTE_IN);
        assertGe(_holdingsWei(BOB), FLOOR_WEI, "binding: BOB must be at or above the floor for the wall to apply");
        uint256 bobBase = _balance(BOB);
        assertFalse(_trySell(BOB, _pct(bobBase, 2_500)), "25% must revert (over the wall)");
        assertFalse(_disqualified(BOB), "a reverted sell must not disqualify");
        assertEq(_balance(BOB), bobBase, "a reverted sell must move nothing");
    }

    /// I17 — losing reflections does not buy a way past the wall.
    function test_disqualified_isStillBoundByTheHardWall() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, 1_000));
        assertTrue(_disqualified(ALICE));
        assertTrue(_trySell(ALICE, _pct(base, 1_000)), "up to the wall is still allowed");
        assertFalse(_trySell(ALICE, 1), "the wall holds for a disqualified wallet");
    }

    /* ── §3 Disqualification is prospective only ─────────────────────────── */

    /// I18 — the breach ends FUTURE earnings. Everything earned before it is
    /// still there, is paid out in full on claim, and nothing accrues after.
    function test_disqualification_isProspective_accruedStaysClaimable() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _buy(BOB, QUOTE_IN); // a taxed swap by someone else: ALICE, eligible, accrues
        uint256 accrued = _claimable(ALICE);
        assertGt(accrued, 0, "precondition: an eligible holder accrued reflections");

        _sell(ALICE, _pct(base, 1_000)); // 10%: over the line, under the wall
        assertTrue(_disqualified(ALICE), "precondition: 10% disqualifies");
        uint256 atBreach = _claimable(ALICE);
        assertGe(atBreach, accrued, "the breach forfeited reflections already earned");

        uint256 bal0 = _balance(ALICE);
        uint256 paid = _claim(ALICE);
        assertEq(paid, atBreach, "a disqualified wallet must be paid its whole pre-breach balance");
        assertEq(_balance(ALICE) - bal0, paid, "and paid in launch tokens: the balance grows by exactly the amount paid");
        assertEq(_claimable(ALICE), 0, "claiming must drain the balance");
        assertTrue(_disqualified(ALICE), "claiming must not restore eligibility");

        _buy(BOB, QUOTE_IN);
        _buy(CAROL, QUOTE_IN);
        _sell(BOB, _pct(_balance(BOB), 100));
        assertEq(_claimable(ALICE), 0, "a disqualified wallet earned on subsequent taxed transfers");
    }

    /* ── §4.6 The floor: half an ETH of current holdings ─────────────────── */

    /// Fund `wallet` to a target worth and assert which side of the floor the
    /// CONTRACT puts it on. The binding lands within its own tolerance; the
    /// three WORTH_* targets sit far enough from the floor that any sane
    /// tolerance holds, and the precondition is what makes a miss loud rather
    /// than a vacuous pass.
    function _fundAbove(address wallet, uint256 targetWei) internal {
        _buyWorth(wallet, targetWei);
        assertGe(_holdingsWei(wallet), FLOOR_WEI, "binding: expected holdings at or above the half-ETH floor");
    }

    function _fundBelow(address wallet, uint256 targetWei) internal {
        _buyWorth(wallet, targetWei);
        assertLt(_holdingsWei(wallet), FLOOR_WEI, "binding: expected holdings below the half-ETH floor");
    }

    /// Sell 20% per window until the contract values the bag below the floor.
    /// The first sell may already have done it; a binding whose valuation
    /// carries price impact may need one more window.
    function _wallDownBelowTheFloor(address wallet) internal {
        while (_holdingsWei(wallet) >= FLOOR_WEI) {
            vm.warp(vm.getBlockTimestamp() + WINDOW);
            _sell(wallet, _pct(_balance(wallet), HARD_WALL_BPS));
        }
    }

    /// I19 — at or above the floor (half an ETH) the wall holds.
    function test_floor_wallHoldsAtOrAboveTheFloor_25pctReverts() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_WELL_ABOVE);
        uint256 bag = _balance(ALICE);
        assertFalse(_trySell(ALICE, _pct(bag, 2_500)), "25% must revert at or above the floor");
        assertEq(_balance(ALICE), bag, "a reverted sell must move nothing");
    }

    /// I20 — below the floor the whole bag clips out in ONE sell: no wall.
    function test_floor_belowTheFloor_clipsOutInOneSell() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, WORTH_BELOW);
        uint256 bag = _balance(BOB);
        assertTrue(_trySell(BOB, bag), "100% of a sub-floor bag must be allowed, in one sell");
        assertEq(_balance(BOB), 0, "the whole bag must leave");
    }

    /// I21 — below the floor the floor lifts the WALL ONLY: the sell still pays the
    /// Bagwork tax, and the venue's own fee still accrues (spec §1: two
    /// streams, neither exempts the other).
    function test_floor_belowTheFloor_sellIsTaxed_platformFeeToo() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, WORTH_BELOW);
        uint256 accBefore = _accumulator();
        uint256 feeBefore = _platformFeeCollected();
        _sell(BOB, _balance(BOB));
        assertGt(_accumulator(), accBefore, "a sub-floor sell must still route tax to the accumulator");
        assertGt(_platformFeeCollected(), feeBefore, "and the platform fee is the venue's, unaffected by the floor");
    }

    /// I22 — below the floor the line still measures. A 100% exit is far over 5%:
    /// it disqualifies. The wall stays lifted for a rebought sub-floor bag, and
    /// the status stays (spec §3).
    function test_floor_belowTheFloor_lineStillMeasures_100pctExitDisqualifies() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, WORTH_BELOW);
        assertTrue(_trySell(BOB, _balance(BOB)), "100% of a sub-floor bag: no wall");
        assertTrue(_disqualified(BOB), "but 100% is over the 5% line: a sub-floor exit disqualifies");
        _fundBelow(BOB, WORTH_BELOW); // same second: inside the window the exit opened
        assertTrue(_trySell(BOB, _balance(BOB)), "a second sub-floor exit in the same 24 h: still no wall");
        assertTrue(_disqualified(BOB), "and still disqualified");
    }

    /// I23 — the rules compose: the wall lands a bag below the floor, and from
    /// there the remainder clips out — in one sell, TAXED, in the same window
    /// whose wall the crossing sell exhausted.
    function test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_JUST_ABOVE);
        uint256 bag = _balance(ALICE);
        assertTrue(_trySell(ALICE, _pct(bag, HARD_WALL_BPS)), "20% at 1.2x the floor is inside the wall");
        assertTrue(_disqualified(ALICE), "and over the line: a measured sell");
        _wallDownBelowTheFloor(ALICE); // usually a no-op: 20% off 1.2x the floor is 0.96x it
        uint256 accBefore = _accumulator();
        uint256 remainder = _balance(ALICE);
        assertTrue(_trySell(ALICE, remainder), "below the floor the remainder must clip out in one sell");
        assertEq(_balance(ALICE), 0);
        assertGt(_accumulator(), accBefore, "and taxed: the floor lifts the wall, never the tax");
    }

    /* ── §3 Disqualification is per wallet and permanent ─────────────────── */

    /// I24 — a disqualified wallet that sells to zero and rebuys is still
    /// disqualified: the new bag inherits the status. No path back.
    function test_disqualification_isPerWallet_aRebuyInheritsIt() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_JUST_ABOVE);
        _sell(ALICE, _pct(_balance(ALICE), 1_000)); // 10%: over the line
        assertTrue(_disqualified(ALICE), "precondition: 10% disqualifies");
        _wallDownBelowTheFloor(ALICE);
        _sell(ALICE, _balance(ALICE)); // the remainder clips out
        assertEq(_balance(ALICE), 0, "precondition: sold to zero");

        vm.warp(vm.getBlockTimestamp() + 30 days);
        _fundAbove(ALICE, WORTH_WELL_ABOVE); // a fresh, larger bag, a month later
        assertTrue(_disqualified(ALICE), "the new bag inherited the old status");
        uint256 frozen = _claimable(ALICE);
        _buy(BOB, QUOTE_IN);
        _buy(CAROL, QUOTE_IN);
        assertEq(_claimable(ALICE), frozen, "a rebought bag earned reflections");
        assertFalse(
            _trySell(ALICE, _pct(_balance(ALICE), 2_500)),
            "and it is walled like any other bag at or above the floor"
        );
    }

    /* ── §2 / §4.5 Transfers: taxed like every movement, throttled on the way out ── */

    /// The tax a transfer of `tokens` paid. Decided 2026-09-29 (spec §2): the
    /// tax is carved from the amount moved, so the sender parts with EXACTLY
    /// `tokens` and the receiver gets `tokens` minus the tax. Pinned to that
    /// convention: a binding that debits the sender the tax on top fails here.
    function _transferTaxPaid(address from, address to, uint256 tokens) internal returns (uint256 tax) {
        uint256 a0 = _balance(from);
        uint256 b0 = _balance(to);
        _transfer(from, to, tokens);
        uint256 loss = a0 - _balance(from);
        uint256 gain = _balance(to) - b0;
        assertEq(loss, tokens, "the sender parts with exactly what it sent: the tax is carved from the amount moved");
        assertLe(gain, tokens, "the receiver must not receive more than was sent");
        tax = tokens - gain;
    }

    /// I25 — a plain transfer is taxed at the creator rate; the tax is kept by
    /// neither party and lands in the accumulator — not with the creator.
    function test_transfer_isTaxedAtTheCreatorRate_intoTheAccumulator() public {
        _aliceFunded(MAX_TAX_BPS);
        _buy(BOB, QUOTE_IN);
        uint256 x = _pct(_balance(ALICE), 1_000);
        uint256 acc0 = _accumulator();
        uint256 tax = _transferTaxPaid(ALICE, BOB, x);
        assertEq(tax, _pct(x, MAX_TAX_BPS), "a transfer must be taxed at exactly the creator rate");
        assertEq(_accumulator() - acc0, tax, "the accumulator holds launch tokens: it grows by exactly the transfer's tax");
        assertEq(_creatorProceedsFromBagwork(), 0, "and never with the creator");
    }

    /// I26 — the transfer tax is linear in taxBps, and there is none at zero.
    function test_transfer_taxIsLinearInRate_andZeroAtZero() public {
        _deploy(MAX_TAX_BPS);
        _buy(ALICE, QUOTE_IN);
        uint256 x = _pct(_balance(ALICE), 1_000); // fixed amount, reused at every rate
        uint256 at300 = _transferTaxPaid(ALICE, BOB, x);
        assertGt(at300, 0, "precondition: a transfer at 300 bps is taxed");

        _deploy(100);
        _buy(ALICE, QUOTE_IN);
        uint256 at100 = _transferTaxPaid(ALICE, BOB, x);
        assertApproxEqAbs(at300, 3 * at100, 2, "the transfer tax is not linear in taxBps");

        _deploy(0);
        _buy(ALICE, QUOTE_IN);
        uint256 acc0 = _accumulator();
        assertEq(_transferTaxPaid(ALICE, BOB, x), 0, "at 0 bps the tax is off: a transfer pays nothing");
        assertEq(_accumulator(), acc0);
    }

    /// I27 — the floor lifts the wall, never the tax: a sub-floor holder
    /// transferring out pays it in full — and the floor lifts the wall ONLY:
    /// 100% out is over the line, transfer or sale.
    function test_transfer_belowTheFloor_stillPaysTheTax() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, WORTH_BELOW);
        uint256 bag = _balance(BOB);
        uint256 acc0 = _accumulator();
        uint256 tax = _transferTaxPaid(BOB, CAROL, bag);
        assertEq(tax, _pct(bag, MAX_TAX_BPS), "a sub-floor transfer must be taxed at the creator rate");
        assertEq(_accumulator() - acc0, tax, "and the accumulator grows by exactly it, in launch tokens");
        assertEq(_balance(BOB), 0, "the whole bag left in one transfer: below the floor, no wall");
        assertTrue(_disqualified(BOB), "and 100% out is over the line: a transfer out is measured, floor or no floor");
        assertFalse(_disqualified(CAROL), "receiving is not an outflow");
    }

    /// I28 — a transfer out is an OUTFLOW for the throttle (decided 2026-09-29,
    /// reversing revision 4's "taxed but not throttled", which this spec pinned
    /// until then): walled at or above the floor exactly like a sell, measured
    /// against the line exactly like a sell, in the same window against the
    /// same base (spec §4.1, reading A7). Receiving is not an outflow.
    function test_transfer_isAnOutflow_walledAndMeasuredLikeASell() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_WELL_ABOVE);
        uint256 bag = _balance(ALICE);
        assertFalse(_tryTransfer(ALICE, BOB, _pct(bag, 2_500)), "25% out by transfer must revert: the wall asks no venue");
        assertEq(_balance(ALICE), bag, "a reverted transfer must move nothing");
        assertFalse(_disqualified(ALICE), "a reverted transfer disqualifies nobody");

        uint256 x = _pct(bag, 1_000); // 10%: under the wall, over the line
        uint256 acc0 = _accumulator();
        uint256 tax = _transferTaxPaid(ALICE, BOB, x);
        assertEq(tax, _pct(x, MAX_TAX_BPS), "the allowed transfer is taxed at the creator rate");
        assertEq(_accumulator() - acc0, tax, "into the accumulator, in launch tokens");
        assertTrue(_disqualified(ALICE), "10% out by transfer is over the line: the sender is disqualified");
        assertFalse(_disqualified(BOB), "receiving is not an outflow: the receiver is not");

        // One window, one base, one total (A7): the transfer and a sell share the 20%.
        assertTrue(_trySell(ALICE, _pct(bag, HARD_WALL_BPS) - x), "10% by transfer then 10% by sale is exactly 20%: allowed");
        assertFalse(_trySell(ALICE, 1), "1 wei past a cumulative 20% must revert by sale");
        assertFalse(_tryTransfer(ALICE, BOB, 1), "and by transfer: sells and transfers share the window");
    }

    /// I29 — the laundering path the universal tax closes. A whale moves a
    /// sub-floor slice to a fresh wallet, which clips it out: the transfer is
    /// taxed, the sell is taxed again, the fresh wallet is disqualified, the
    /// whale is disqualified too (10% out is over the line, transfer or sale —
    /// decided 2026-09-29) and is still walled. Laundering costs at least what
    /// dumping costs and buys nothing.
    function test_launder_viaFreshWallet_isTaxedTwice_andTheWhaleStaysWalled() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_WELL_ABOVE); // the whale
        uint256 slice = _pct(_balance(ALICE), 1_000); // 10% of a 4x-the-floor bag: lands the fresh wallet well below it

        uint256 acc0 = _accumulator();
        uint256 transferTax = _transferTaxPaid(ALICE, CAROL, slice);
        assertEq(transferTax, _pct(slice, MAX_TAX_BPS), "the transfer to the fresh wallet is taxed");
        uint256 acc1 = _accumulator();
        assertEq(acc1 - acc0, transferTax, "and the accumulator grew by exactly it, in launch tokens");
        assertLt(_holdingsWei(CAROL), FLOOR_WEI, "precondition: the fresh wallet is below the floor");

        uint256 carolBag = _balance(CAROL);
        assertTrue(_trySell(CAROL, carolBag), "the fresh wallet clips out in one sell: no wall");
        assertEq(
            _accumulator() - acc1,
            _pct(carolBag, MAX_TAX_BPS),
            "and pays the tax again on the sell: the creator rate on the tokens sold, in launch tokens"
        );
        assertTrue(_disqualified(CAROL), "and is disqualified: 100% is over the line");

        assertTrue(_disqualified(ALICE), "the whale's transfer is an outflow over the line: 10% of the bag");
        assertFalse(
            _trySell(ALICE, _pct(_balance(ALICE), 2_500)),
            "and the whale is still walled: the transfer spent half the window and bought no way past the wall"
        );
    }

    /* ── §4.6 Valuation is live, from the venue's own pools ──────────────── */

    /// I31 — decided 2026-09-29 (was assumption A4): the floor reads the bag's
    /// worth LIVE from the venue's own pools, not a rate fixed at creation. The
    /// same bag, untouched, is walled at 1.2x the floor and clips out after the pool
    /// price falls 30%: the wall followed the price down, and only the price
    /// moved. (The rising direction follows from the same read: a bag pushed
    /// to the floor or above by the price is walled from its next outflow.)
    function test_floor_readsLivePoolPrices_aPriceDropLiftsTheWall() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, WORTH_JUST_ABOVE);
        uint256 bag = _balance(ALICE);
        assertFalse(_trySell(ALICE, _pct(bag, 2_500)), "precondition: at 1.2x the floor the wall holds");
        uint256 worthBefore = _holdingsWei(ALICE);

        _crashTokenPrice(3_000); // the pool moves; ALICE does nothing
        assertEq(_balance(ALICE), bag, "precondition: the bag is untouched");
        assertLt(_holdingsWei(ALICE), worthBefore, "the contract's valuation must follow the pool down: it is read live");
        assertLt(_holdingsWei(ALICE), FLOOR_WEI, "binding: a 30% drop from 1.2x the floor must land below it");
        assertTrue(_trySell(ALICE, bag), "below the floor, read live, the whole bag clips out in one sell");
        assertEq(_balance(ALICE), 0);
    }

    /* ── §3 The reward asset is the launch token ─────────────────────────── */

    /// I30 — reflections are paid in the launch token, and the payout is not a
    /// taxed movement: the claimer's balance grows by exactly what was paid,
    /// the accumulator's cumulative intake is unchanged by a claim, and
    /// claiming is not a sell.
    function test_claim_paysLaunchTokens_untaxed() public {
        _aliceFunded(MAX_TAX_BPS);
        _buy(BOB, QUOTE_IN); // a taxed movement by someone else: ALICE accrues
        uint256 owed = _claimable(ALICE);
        assertGt(owed, 0, "precondition: ALICE accrued reflections");
        uint256 bal0 = _balance(ALICE);
        uint256 acc0 = _accumulator();
        uint256 pot0 = _pot();

        uint256 paid = _claim(ALICE);
        assertEq(paid, owed, "a claim pays everything claimable");
        assertEq(_balance(ALICE) - bal0, paid, "in LAUNCH TOKENS: the balance grows by exactly the amount paid");
        assertEq(_accumulator(), acc0, "a payout is the tax's destination, not a taxed movement");
        // SOLVENCY, on the path where it can actually fail. The pot must fund
        // the payout exactly — no more, no less. This is the assertion the
        // reserve-refusal helper cannot make: after a reverted claim EVM rolls
        // all state back, so every post-revert state check there is true by
        // construction. Here the claim SUCCEEDS, so the arithmetic is live, and
        // a build paying out of the wrong balance or debiting the wrong amount
        // goes red.
        assertEq(pot0 - _pot(), paid, "and the pot it is paid from falls by exactly that much");
        assertEq(_claimable(ALICE), 0, "and drains the balance");
        assertFalse(_disqualified(ALICE), "claiming is not a sell");
    }
}
