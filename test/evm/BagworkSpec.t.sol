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
/// and all seventeen specs run against the real thing. scripts/evm/forge-test.mjs
/// refuses to run while a Bagwork contract exists under contracts/evm with no
/// such binding, so this file cannot be left silently dormant.
///
/// ── WHAT IS PINNED, AND WHAT IS DELIBERATELY NOT ──
/// Pinned: the founder's numbers and consequences — tax 0–300 bps, immutable,
/// sole source of the accumulator, never the creator's; a HARD WALL at 20% of
/// the window base that REVERTS, and a SOFT LINE at 5% that permanently
/// DISQUALIFIES while the sell goes through. Not pinned: the reward asset, the
/// venue mechanics, the accumulator arithmetic, forfeiture of accrued balances.
/// Those are open in spec §6 and the hooks are written so either answer binds.
///
/// ── THE MEASUREMENT (spec §4.1, assumption A1) ──
/// The window opens on a wallet's first sell and lasts 24 h; the BASE is the
/// balance at that moment; every sell in the window accumulates against it.
/// `test_hardWall_isCumulativeOnTheWindowBase` is the test that would fail under
/// the per-sell reading (20% of whatever is left, again and again).
abstract contract BagworkSpec is Test {
    uint256 internal constant BPS = 10_000;
    uint16 internal constant MAX_TAX_BPS = 300; // spec §2
    uint256 internal constant HARD_WALL_BPS = 2_000; // spec §4.2 — reverts above
    uint256 internal constant SOFT_LINE_BPS = 500; // spec §4.3 — disqualifies above
    uint256 internal constant WINDOW = 24 hours; // spec §4.1

    address internal constant CREATOR = address(0xC0FFEE);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant CAROL = address(0xCA201);

    /// A buy big enough that percentages of the resulting balance are whole
    /// tokens and never round to zero. Units are the venue's quote asset.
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

    /// `wallet` sells exactly `tokens` through a venue swap. MUST revert when
    /// gate 1 refuses it. Reverting for any other reason is a binding bug.
    function _sell(address wallet, uint256 tokens) internal virtual;

    function _balance(address wallet) internal view virtual returns (uint256);

    /// Reflections `wallet` could claim right now, in the reward asset's units.
    function _claimable(address wallet) internal view virtual returns (uint256);

    /// Has gate 2 struck this wallet?
    function _disqualified(address wallet) internal view virtual returns (bool);

    /// Cumulative tax routed into the reflection pool since deployment, in the
    /// reward asset's units. Monotone non-decreasing.
    function _accumulator() internal view virtual returns (uint256);

    /// Everything Bagwork has ever paid the CREATOR as creator. Must stay 0.
    function _creatorProceedsFromBagwork() internal view virtual returns (uint256);

    /// The venue's own fee take so far (the 1.30% stream), in its own units.
    /// Read from the venue, never from Bagwork — Bagwork does not reference it.
    function _platformFeeCollected() internal view virtual returns (uint256);

    /* ── Helpers ─────────────────────────────────────────────────────────── */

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
        vm.warp(block.timestamp + WINDOW + 1);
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

        vm.warp(block.timestamp + WINDOW - 1);
        assertFalse(_trySell(ALICE, 1), "the window is 24 h; 23:59:59 is still inside it");

        vm.warp(block.timestamp + 1);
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
        vm.warp(block.timestamp + WINDOW);
        _sell(BOB, _pct(_balance(BOB), 300));
        assertFalse(_disqualified(BOB), "3% then, a window later, 3% must not disqualify");
    }

    /// I15
    function test_disqualification_isPermanent() public {
        uint256 base = _aliceFunded(MAX_TAX_BPS);
        _sell(ALICE, _pct(base, 1_000));
        assertTrue(_disqualified(ALICE));

        vm.warp(block.timestamp + 30 days);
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
}
