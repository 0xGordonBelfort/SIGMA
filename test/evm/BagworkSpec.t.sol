// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

/// The executable half of BAGWORK_CONTRACT_SPEC.md — the Bagwork CONTRACT
/// (creator-set swap tax reflected to holders, two-gate sell throttle), NOT the
/// Bag Work bounty board.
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
/// and all twenty-nine specs run against the real thing. scripts/evm/forge-test.mjs
/// refuses to run while a Bagwork contract exists under contracts/evm with no
/// such binding, so this file cannot be left silently dormant.
///
/// ── WHAT IS PINNED, AND WHAT IS DELIBERATELY NOT ──
/// Pinned: the founder's numbers and consequences — tax 0–300 bps, immutable,
/// sole source of the accumulator, never the creator's, charged on EVERY
/// movement of the token (sell, buy, transfer) with no exemption; a HARD WALL
/// at 20% of the window base that REVERTS for a wallet whose current holdings
/// are worth $500 or more and is lifted below that — the wall ONLY: a sub-floor
/// sell is still taxed and still measured; a SOFT LINE at 5% that permanently
/// DISQUALIFIES while the sell goes through — PROSPECTIVELY (the pre-breach
/// balance stays claimable and is paid in full) and PER WALLET (a rebuy after
/// selling to zero inherits it); transfers taxed but never throttled, the tax
/// carved from the amount moved so the sender parts with exactly what it sent
/// and the receiver gets the net (decided 2026-09-29); the accumulator holds
/// and pays the LAUNCH TOKEN — it grows by exactly each tax in tokens, and a
/// claim grows the claimer's balance by exactly the amount paid, untaxed
/// (decided 2026-09-29). Not pinned: the venue mechanics, the accumulator's
/// pro-rata arithmetic, and HOW holdings are valued in dollars — the floor
/// specs judge by the contract's OWN valuation (_holdingsUsd). Those are open
/// in spec §6 and the hooks are written so either answer binds.
///
/// ── THE MEASUREMENT (spec §4.1, assumption A1 — confirmed 2026-09-28) ──
/// The window opens on a wallet's first sell and lasts 24 h; the BASE is the
/// balance at that moment; every sell in the window accumulates against it.
/// Four specs fail under the other reading (20% of whatever is left, again and
/// again): test_hardWall_above20pct_reverts, test_hardWall_isCumulativeOnTheWindowBase,
/// test_hardWall_resetsAfter24h and test_disqualified_isStillBoundByTheHardWall.
/// Measured against a throwaway binding of each reading, never committed.
abstract contract BagworkSpec is Test {
    uint256 internal constant BPS = 10_000;
    uint16 internal constant MAX_TAX_BPS = 300; // spec §2
    uint256 internal constant HARD_WALL_BPS = 2_000; // spec §4.2 — reverts above
    uint256 internal constant SOFT_LINE_BPS = 500; // spec §4.3 — disqualifies above
    uint256 internal constant WINDOW = 24 hours; // spec §4.1
    /// spec §4.6 — $500.00 in micro-dollars (1e6 = $1.00), the repo's USD basis.
    uint256 internal constant FLOOR_USD = 500_000_000;

    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant CAROL = address(0xCA201);

    /// A buy big enough that percentages of the resulting balance are whole
    /// tokens and never round to zero, AND that lands the wallet well above the
    /// $500 floor (spec §4.6) — the binding must make it worth several times
    /// FLOOR_USD, and _aliceFunded checks, or every wall spec would pass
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
    /// CONTRACT'S OWN valuation of its holdings afterwards (_holdingsUsd)
    /// lands close to `usdE6` — within the binding's tolerance, which the floor
    /// specs make explicit with a precondition on each side of $500. Taxed
    /// like `_buy`.
    function _buyWorth(address wallet, uint256 usdE6) internal virtual;

    /// The contract's own valuation of `wallet`'s current holdings, in
    /// micro-dollars — the figure the floor is judged on. HOW it is computed
    /// (spot price, rate, oracle) is the binding's; see spec §4.6 / A4.
    function _holdingsUsd(address wallet) internal view virtual returns (uint256);

    /// `wallet` sells exactly `tokens` through a venue swap. MUST revert when
    /// gate 1 refuses it. Reverting for any other reason is a binding bug.
    function _sell(address wallet, uint256 tokens) internal virtual;

    /// `from` moves `tokens` to `to` by a plain token transfer — NOT through the
    /// venue. Taxed like any movement (spec §2); never throttled (spec §4.5).
    /// The tax is carved from the amount moved (spec §2, decided 2026-09-29):
    /// `from` parts with exactly `tokens`, `to` receives `tokens` minus the tax.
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

    /// Everything Bagwork has ever paid the CREATOR as creator. Must stay 0.
    function _creatorProceedsFromBagwork() internal view virtual returns (uint256);

    /// The venue's own fee take so far (the 1.30% stream), in its own units.
    /// Read from the venue, never from Bagwork — Bagwork does not reference it.
    function _platformFeeCollected() internal view virtual returns (uint256);

    /* ── Helpers ─────────────────────────────────────────────────────────── */
    //
    // ⚠️ EVERY WARP READS vm.getBlockTimestamp(), NEVER block.timestamp.
    // foundry.toml compiles with via_ir, and the IR optimizer treats
    // block.timestamp as invariant within one call — which it is on a real
    // chain — so in a loop it reads it ONCE and every `vm.warp(block.timestamp
    // + WINDOW)` after the first warped to the same second. Measured: the
    // sell-down helper's second window never opened and the wall reverted on
    // the second sell. The cheatcode reads the warped value each time.

    /// External re-entry so a revert anywhere inside `_sell` — approve, router,
    /// venue — is caught as one outcome. `vm.expectRevert` would bind to the
    /// first external call the binding happens to make, which is not the point.
    function __spec_sell(address wallet, uint256 tokens) external {
        require(msg.sender == address(this), "spec: internal");
        _sell(wallet, tokens);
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

    function _tryDeploy(uint16 taxBps) internal returns (bool ok) {
        try this.__spec_deploy(taxBps) {
            ok = true;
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
            _holdingsUsd(ALICE),
            FLOOR_USD,
            "binding: QUOTE_IN must land ALICE at or above the $500 floor, or every wall spec passes vacuously"
        );
    }

    /* ── §2 The tax ──────────────────────────────────────────────────────── */

    /// I1
    function test_taxBps_isBoundedAt300() public {
        assertTrue(_tryDeploy(MAX_TAX_BPS), "300 bps is the ceiling and must deploy");
        assertEq(_taxBps(), MAX_TAX_BPS);
        assertFalse(_tryDeploy(MAX_TAX_BPS + 1), "301 bps must be refused at creation");
        assertTrue(_tryDeploy(0), "0 bps (feature off) must deploy");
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

    /// I3 — assumption A3: at zero tax nothing accrues AND the throttle is off.
    function test_taxZero_isFeatureOff() public {
        uint256 base = _aliceFunded(0);
        assertEq(_accumulator(), 0, "a buy at 0 bps must route nothing to the accumulator");
        // The whole balance in one sell: gate 1 would refuse 100% if it were live.
        assertTrue(_trySell(ALICE, base), "at 0 bps the feature is off: no wall");
        assertFalse(_disqualified(ALICE), "at 0 bps the feature is off: no line");
        assertEq(_accumulator(), 0);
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
        assertGe(_holdingsUsd(BOB), FLOOR_USD, "binding: BOB must be at or above the floor for the wall to apply");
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

    /* ── §4.6 The floor: $500 of current holdings ────────────────────────── */

    /// Fund `wallet` to a target worth and assert which side of the floor the
    /// CONTRACT puts it on. The binding lands within its own tolerance; the
    /// targets used below sit far enough from $500 that any sane tolerance
    /// holds, and the precondition is what makes a miss loud rather than a
    /// vacuous pass.
    function _fundAbove(address wallet, uint256 usdE6) internal {
        _buyWorth(wallet, usdE6);
        assertGe(_holdingsUsd(wallet), FLOOR_USD, "binding: expected holdings at or above the $500 floor");
    }

    function _fundBelow(address wallet, uint256 usdE6) internal {
        _buyWorth(wallet, usdE6);
        assertLt(_holdingsUsd(wallet), FLOOR_USD, "binding: expected holdings below the $500 floor");
    }

    /// Sell 20% per window until the contract values the bag below the floor.
    /// The first sell may already have done it; a binding whose valuation
    /// carries price impact may need one more window.
    function _wallDownBelowTheFloor(address wallet) internal {
        while (_holdingsUsd(wallet) >= FLOOR_USD) {
            vm.warp(vm.getBlockTimestamp() + WINDOW);
            _sell(wallet, _pct(_balance(wallet), HARD_WALL_BPS));
        }
    }

    /// I19 — at or above $500 the wall holds.
    function test_floor_wallHoldsAtOrAbove500Usd_25pctReverts() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, 2_000_000_000);
        uint256 bag = _balance(ALICE);
        assertFalse(_trySell(ALICE, _pct(bag, 2_500)), "25% must revert at or above the floor");
        assertEq(_balance(ALICE), bag, "a reverted sell must move nothing");
    }

    /// I20 — below $500 the whole bag clips out in ONE sell: no wall.
    function test_floor_below500Usd_clipsOutInOneSell() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, 300_000_000);
        uint256 bag = _balance(BOB);
        assertTrue(_trySell(BOB, bag), "100% of a sub-floor bag must be allowed, in one sell");
        assertEq(_balance(BOB), 0, "the whole bag must leave");
    }

    /// I21 — below $500 the floor lifts the WALL ONLY: the sell still pays the
    /// Bagwork tax, and the venue's own fee still accrues (spec §1: two
    /// streams, neither exempts the other).
    function test_floor_below500Usd_sellIsTaxed_platformFeeToo() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, 300_000_000);
        uint256 accBefore = _accumulator();
        uint256 feeBefore = _platformFeeCollected();
        _sell(BOB, _balance(BOB));
        assertGt(_accumulator(), accBefore, "a sub-floor sell must still route tax to the accumulator");
        assertGt(_platformFeeCollected(), feeBefore, "and the platform fee is the venue's, unaffected by the floor");
    }

    /// I22 — below $500 the line still measures. A 100% exit is far over 5%:
    /// it disqualifies. The wall stays lifted for a rebought sub-floor bag, and
    /// the status stays (spec §3).
    function test_floor_below500Usd_lineStillMeasures_100pctExitDisqualifies() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, 300_000_000);
        assertTrue(_trySell(BOB, _balance(BOB)), "100% of a sub-floor bag: no wall");
        assertTrue(_disqualified(BOB), "but 100% is over the 5% line: a sub-floor exit disqualifies");
        _fundBelow(BOB, 300_000_000); // same second: inside the window the exit opened
        assertTrue(_trySell(BOB, _balance(BOB)), "a second sub-floor exit in the same 24 h: still no wall");
        assertTrue(_disqualified(BOB), "and still disqualified");
    }

    /// I23 — the rules compose: the wall lands a bag below the floor, and from
    /// there the remainder clips out — in one sell, TAXED, in the same window
    /// whose wall the crossing sell exhausted.
    function test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, 600_000_000);
        uint256 bag = _balance(ALICE);
        assertTrue(_trySell(ALICE, _pct(bag, HARD_WALL_BPS)), "20% at $600 is inside the wall");
        assertTrue(_disqualified(ALICE), "and over the line: a measured sell");
        _wallDownBelowTheFloor(ALICE); // usually a no-op: 20% off $600 is $480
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
        _fundAbove(ALICE, 600_000_000);
        _sell(ALICE, _pct(_balance(ALICE), 1_000)); // 10%: over the line
        assertTrue(_disqualified(ALICE), "precondition: 10% disqualifies");
        _wallDownBelowTheFloor(ALICE);
        _sell(ALICE, _balance(ALICE)); // the remainder clips out
        assertEq(_balance(ALICE), 0, "precondition: sold to zero");

        vm.warp(vm.getBlockTimestamp() + 30 days);
        _fundAbove(ALICE, 2_000_000_000); // a fresh, larger bag, a month later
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

    /* ── §2 The tax fires on every movement: transfers ──────────────────── */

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
        assertEq(_transferTaxPaid(ALICE, BOB, x), 0, "at 0 bps the feature is off: a transfer pays nothing");
        assertEq(_accumulator(), acc0);
    }

    /// I27 — the floor lifts the wall, never the tax: a sub-floor holder
    /// transferring out pays it in full.
    function test_transfer_belowTheFloor_stillPaysTheTax() public {
        _deploy(MAX_TAX_BPS);
        _fundBelow(BOB, 300_000_000);
        uint256 bag = _balance(BOB);
        uint256 acc0 = _accumulator();
        uint256 tax = _transferTaxPaid(BOB, CAROL, bag);
        assertEq(tax, _pct(bag, MAX_TAX_BPS), "a sub-floor transfer must be taxed at the creator rate");
        assertEq(_accumulator() - acc0, tax, "and the accumulator grows by exactly it, in launch tokens");
        assertEq(_balance(BOB), 0, "the whole bag left in one transfer");
    }

    /// I28 — transfers are not sells for the throttle: 100% of a walled bag
    /// leaves in one transaction, and neither wallet is disqualified by it.
    function test_transfer_isNotThrottled_andDoesNotDisqualify() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, 2_000_000_000);
        uint256 bag = _balance(ALICE);
        _transfer(ALICE, BOB, bag); // reverting here fails the test outright
        assertEq(_balance(ALICE), 0, "a transfer of the whole bag must not be walled");
        assertFalse(_disqualified(ALICE), "sending 100% is not a sell: the line does not measure it");
        assertFalse(_disqualified(BOB), "nor does receiving");
        // The receiver's bag is a normal bag: at or above the floor, it is walled.
        assertGe(_holdingsUsd(BOB), FLOOR_USD, "precondition: the received bag is worth $500 or more");
        assertFalse(_trySell(BOB, _pct(_balance(BOB), 2_500)), "the receiver is walled like any holder");
    }

    /// I29 — the laundering path the universal tax closes. A whale moves a
    /// sub-floor slice to a fresh wallet, which clips it out: the transfer is
    /// taxed, the sell is taxed again, the fresh wallet is disqualified, and
    /// the whale is still walled. Laundering costs at least what dumping costs
    /// and buys nothing.
    function test_launder_viaFreshWallet_isTaxedTwice_andTheWhaleStaysWalled() public {
        _deploy(MAX_TAX_BPS);
        _fundAbove(ALICE, 2_000_000_000); // the whale
        uint256 slice = _pct(_balance(ALICE), 1_000); // ~$200 of a $2,000 bag

        uint256 acc0 = _accumulator();
        uint256 transferTax = _transferTaxPaid(ALICE, CAROL, slice);
        assertEq(transferTax, _pct(slice, MAX_TAX_BPS), "the transfer to the fresh wallet is taxed");
        uint256 acc1 = _accumulator();
        assertEq(acc1 - acc0, transferTax, "and the accumulator grew by exactly it, in launch tokens");
        assertLt(_holdingsUsd(CAROL), FLOOR_USD, "precondition: the fresh wallet is below the floor");

        uint256 carolBag = _balance(CAROL);
        assertTrue(_trySell(CAROL, carolBag), "the fresh wallet clips out in one sell: no wall");
        assertEq(
            _accumulator() - acc1,
            _pct(carolBag, MAX_TAX_BPS),
            "and pays the tax again on the sell: the creator rate on the tokens sold, in launch tokens"
        );
        assertTrue(_disqualified(CAROL), "and is disqualified: 100% is over the line");

        assertFalse(_disqualified(ALICE), "the whale's transfer was not a sell");
        assertFalse(
            _trySell(ALICE, _pct(_balance(ALICE), 2_500)),
            "and the whale is still walled: the transfer bought no way past the wall"
        );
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

        uint256 paid = _claim(ALICE);
        assertEq(paid, owed, "a claim pays everything claimable");
        assertEq(_balance(ALICE) - bal0, paid, "in LAUNCH TOKENS: the balance grows by exactly the amount paid");
        assertEq(_accumulator(), acc0, "a payout is the tax's destination, not a taxed movement");
        assertEq(_claimable(ALICE), 0, "and drains the balance");
        assertFalse(_disqualified(ALICE), "claiming is not a sell");
    }
}
