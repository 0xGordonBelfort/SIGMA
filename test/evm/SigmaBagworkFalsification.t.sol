// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MarketTestBase} from "./MarketTestBase.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {SigmaBagworkToken} from "../../contracts/evm/SigmaBagworkToken.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// What BagworkSpec.t.sol does NOT pin, and an implementation could still get
/// wrong: the accumulator's solvency, the eligibility bookkeeping the O(1)
/// index depends on, the venue's reserve accounting under a tax carved from
/// every movement, the shape of the venue's two introductions, and — since
/// 2026-10-05 — the floor's denomination and the inclusiveness of its
/// comparison. Each test here states the invariant it tries to break and the
/// way a wrong build would break it.
///
/// Fixtures are the binding's (see SigmaBagworkSpec.t.sol) — the Solana 30/85
/// curve shape in ETH units, on the per-token venue: SigmaLaunchFactory
/// creates the launch and its own SigmaMarket is the token's venue (`curve`
/// below is that market, re-read on every _launch). No dollar-stable pool: the floor is
/// `SigmaBagworkToken.FLOOR_ETH`, a compiled native-asset constant.
contract SigmaBagworkFalsificationTest is MarketTestBase {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant WINDOW = 24 hours;
    uint256 internal constant INIT_VQ = 30 ether;
    uint256 internal constant FLOOR_WEI = 0.5 ether;

    address internal constant AUTHORITY_TREASURY = address(0x7EEA);
    address internal constant CREATOR = address(0xC0FFEE);

    SigmaLaunchFactory internal launchpad;
    SigmaMarketLens internal lens;
    /// The current launch's own market (set by _launch).
    SigmaMarket internal curve;
    SigmaBagworkFactory internal factory;
    SigmaBagworkToken internal token;
    SigmaPool internal pool;

    address[] internal actors;

    function setUp() public {
        launchpad = _newFactory(
            address(this), AUTHORITY_TREASURY, INIT_VQ, 1 wei, 0, false, address(0), address(new SigmaPoolFactory())
        );
        lens = _lens(launchpad);
        factory = new SigmaBagworkFactory();
        launchpad.setBagworkConfig(address(factory));
        for (uint160 i = 1; i <= 4; i++) {
            actors.push(address(uint160(0xA0000) + i));
        }
    }

    function _launch(uint16 taxBps) internal {
        vm.prank(CREATOR);
        token = SigmaBagworkToken(launchpad.createBagworkLaunch("Bagwork", "BAG", 0, 0, taxBps, 0));
        curve = _mkt(launchpad, address(token));
        vm.warp(vm.getBlockTimestamp() + 3);
        pool = SigmaPool(payable(address(0)));
    }

    function _buy(address w, uint256 q) internal {
        vm.deal(w, w.balance + q);
        vm.prank(w);
        if (address(pool) != address(0)) pool.swapQuoteForToken{value: q}(0, address(0), type(uint256).max);
        else curve.buy{value: q}(address(token), 1, address(0), type(uint256).max);
    }

    function _sell(address w, uint256 t) internal {
        address venue = address(pool) != address(0) ? address(pool) : address(curve);
        vm.prank(w);
        token.approve(venue, t);
        vm.prank(w);
        if (venue == address(pool)) pool.swapTokenForQuote(t, 0, address(0), type(uint256).max);
        else curve.sell(address(token), t, 0, address(0), type(uint256).max);
    }

    function _graduate() internal {
        (,,, uint256 refund) = lens.quoteBuy(address(token), 1_000 ether);
        uint256 crossing = 1_000 ether - refund;
        vm.deal(address(curve), address(curve).balance + crossing);
        // ⚠️ THE VENUE BUYING FROM ITSELF CAN NAME NO FLOOR (review 2026-11-04).
        // The curve's tokens move curve -> curve, so the buyer's balance delta
        // the floor is measured on is 0, and a zero floor now reverts
        // MinTokensOutZero (Solana 6114 parity). This device is test-only — no
        // production path has the curve call its own buy() — so the floor read
        // is satisfied by mocking ONLY the two balanceOf(curve) reads _buy makes
        // (before/after), then cleared. Nothing the specs measure reads them.
        {
            bytes[] memory reads = new bytes[](2);
            reads[0] = abi.encode(uint256(0));
            reads[1] = abi.encode(uint256(1));
            vm.mockCalls(address(token), abi.encodeWithSignature("balanceOf(address)", address(curve)), reads);
        }
        vm.prank(address(curve));
        curve.buy{value: crossing}(address(token), 1, address(0), type(uint256).max);
        vm.clearMockedCalls();
        curve.graduate(address(token));
        pool = SigmaPool(payable(curve.migrate(address(token))));
    }

    /// An outflow the wall cannot refuse: what is left of 20% of the live
    /// window's base, or 20% of the balance if no window is live. The wall
    /// itself is the spec's; the harness only has to stay inside it.
    function _safeOutflow(address w, uint256 seed) internal view returns (uint256) {
        uint256 bal = token.balanceOf(w);
        if (bal == 0) return 0;
        (uint256 base, uint256 out, uint64 last,) = token.windowOf(w);
        uint256 room;
        if (last == 0 || vm.getBlockTimestamp() >= uint256(last) + WINDOW) {
            room = (bal * 2_000) / BPS;
        } else {
            uint256 cap = (base * 2_000) / BPS;
            room = cap > out ? cap - out : 0;
        }
        if (room > bal) room = bal;
        if (room == 0) return 0;
        return (room * ((seed % BPS) + 1)) / BPS;
    }

    /* ── F1/F2: solvency and the eligibility ledger under random activity ── */

    /// The accumulator must always be able to pay every claim, and the index
    /// must be over exactly the balances that can still earn. A build that
    /// double-counted eligibleSupply on a same-movement disqualification, or
    /// forgot to retire a wallet's bag when the line struck, would fail one of
    /// the two; a build that distributed a tax the contract does not hold
    /// would fail the first.
    function testFuzz_solvencyAndEligibilityLedger(uint256 seed, uint16 taxBps) public {
        taxBps = uint16(bound(taxBps, 0, 300));
        _launch(taxBps);
        uint256 rng = seed;
        for (uint256 step = 0; step < 24; step++) {
            rng = uint256(keccak256(abi.encode(rng, step)));
            address w = actors[rng % actors.length];
            uint256 op = (rng >> 8) % 6;
            if (op == 0) {
                _buy(w, ((rng >> 16) % 2 ether) + 0.01 ether);
            } else if (op == 1) {
                uint256 t = _safeOutflow(w, rng >> 24);
                if (t > 0) _sell(w, t);
            } else if (op == 2) {
                address to = actors[(rng >> 32) % actors.length];
                uint256 t = _safeOutflow(w, rng >> 40);
                if (t > 0 && to != w) {
                    vm.prank(w);
                    token.transfer(to, t);
                }
            } else if (op == 3) {
                if (token.claimable(w) > 0) {
                    vm.prank(w);
                    token.claim();
                }
            } else if (op == 4) {
                vm.warp(vm.getBlockTimestamp() + ((rng >> 48) % (2 * WINDOW)));
            } else if (address(pool) == address(0) && step > 12) {
                _graduate();
            }
            _assertLedger();
        }
        // Every open claim is payable, in full, right now.
        uint256 owed;
        for (uint256 i = 0; i < actors.length; i++) {
            owed += token.claimable(actors[i]);
        }
        assertLe(owed, token.accumulatorBalance(), "claims exceed what the accumulator holds");
        for (uint256 i = 0; i < actors.length; i++) {
            uint256 c = token.claimable(actors[i]);
            if (c == 0) continue;
            uint256 before = token.balanceOf(actors[i]);
            vm.prank(actors[i]);
            uint256 paid = token.claim();
            assertEq(paid, c, "a claim must pay exactly what was claimable");
            assertEq(token.balanceOf(actors[i]) - before, paid, "paid in launch tokens, untaxed");
        }
    }

    function _assertLedger() internal view {
        uint256 eligible;
        for (uint256 i = 0; i < actors.length; i++) {
            if (!token.disqualified(actors[i])) eligible += token.balanceOf(actors[i]);
        }
        assertEq(token.eligibleSupply(), eligible, "eligibleSupply is not the sum of eligible wallets' balances");
        // Everything ever collected is either still held or was paid out; the
        // contract never holds less than it owes.
        uint256 owed;
        for (uint256 i = 0; i < actors.length; i++) {
            owed += token.claimable(actors[i]);
        }
        assertLe(owed, token.accumulatorBalance(), "the accumulator owes more than it holds");
        // The venue holds exactly what it accounts for: measured arrivals.
        if (address(pool) != address(0)) {
            assertEq(pool.reserveToken(), token.balanceOf(address(pool)), "the pool's reserve drifted from what it holds");
        } else {
            (,,,,, uint256 realTok, uint256 lpTok,,,,,,,,,,,) = curve.markets(address(token));
            assertEq(realTok + lpTok, token.balanceOf(address(curve)), "the curve's reserve drifted from what it holds");
        }
    }

    /* ── F3: the tax, exactly, at every rate and every size ─────────────── */

    /// The sender parts with exactly the amount; the receiver gets the amount
    /// less floor(amount × tax / 10,000); the accumulator grows by exactly the
    /// difference. A build that taxed on top, or rounded the other way, or
    /// leaked a wei, fails here at some rate or size.
    function testFuzz_transferTaxIsExact(uint16 taxBps, uint256 slice) public {
        taxBps = uint16(bound(taxBps, 0, 300));
        _launch(taxBps);
        address a = actors[0];
        address b = actors[1];
        _buy(a, 1 ether);
        uint256 bal = token.balanceOf(a);
        // Inside the wall of a fresh window: at most 20% of the base.
        uint256 amount = bound(slice, 1, (bal * 2_000) / BPS);
        uint256 acc0 = token.totalTaxCollected();
        uint256 held0 = token.accumulatorBalance();
        vm.prank(a);
        token.transfer(b, amount);
        uint256 tax = (amount * taxBps) / BPS;
        assertEq(bal - token.balanceOf(a), amount, "sender must part with exactly the amount");
        assertEq(token.balanceOf(b), amount - tax, "receiver gets the net");
        assertEq(token.totalTaxCollected() - acc0, tax, "the accumulator's intake is exactly the tax");
        assertEq(token.accumulatorBalance() - held0, tax, "and the contract actually holds it");
    }

    /* ── F4: the wall, over every partition of a window's 20% ───────────── */

    /// Any sequence of outflows that sums to at most 20% of the base inside one
    /// window goes through, by either route; the outflow that carries the
    /// total past 20% is refused, and refused outflows leave no trace.
    function testFuzz_wallHoldsOverAnyPartition(uint256 seed) public {
        _launch(300);
        address a = actors[0];
        address b = actors[1];
        _buy(a, 2 ether);
        uint256 base = token.balanceOf(a);
        assertGe(token.holdingsWei(a), FLOOR_WEI, "precondition: walled");
        uint256 cap = (base * 2_000) / BPS;
        uint256 spent;
        uint256 rng = seed;
        for (uint256 i = 0; i < 6 && spent < cap; i++) {
            rng = uint256(keccak256(abi.encode(rng, i)));
            uint256 piece = (rng % (cap - spent)) + 1;
            if (rng % 2 == 0) _sell(a, piece);
            else {
                vm.prank(a);
                token.transfer(b, piece);
            }
            spent += piece;
            vm.warp(vm.getBlockTimestamp() + (rng % 3 hours));
        }
        // Whatever is left of the 20% fits; one wei more does not.
        if (cap > spent) {
            vm.prank(a);
            token.transfer(b, cap - spent);
        }
        (, uint256 out,,) = token.windowOf(a);
        assertEq(out, cap, "the window's total must be exactly the cap");
        uint256 balBefore = token.balanceOf(a);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(SigmaBagworkToken.HardWall.selector, a, cap + 1, base));
        token.transfer(b, 1);
        assertEq(token.balanceOf(a), balBefore, "a refused outflow must move nothing");
        (, uint256 outAfter,,) = token.windowOf(a);
        assertEq(outAfter, cap, "a refused outflow must not be counted");
    }

    /* ── F5: the two introductions are one-shot and the venue's alone ───── */

    function test_introductions_areLaunchpadOnlyAndOneShot() public {
        _launch(100);
        vm.expectRevert(SigmaBagworkToken.NotLaunchpad.selector);
        token.setPool(address(0xBEEF));
        vm.expectRevert(SigmaBagworkToken.NotLaunchpad.selector);
        token.setBigRed(address(0xBEEF));

        vm.prank(address(curve));
        token.setBigRed(address(0xB16));
        vm.prank(address(curve));
        vm.expectRevert(SigmaBagworkToken.AlreadySet.selector);
        token.setBigRed(address(0xB17));

        _graduate();
        assertEq(token.pool(), address(pool), "migrate introduced the pool");
        vm.prank(address(curve));
        vm.expectRevert(SigmaBagworkToken.AlreadySet.selector);
        token.setPool(address(0xBEEF));
    }

    /* ── F6: a counterparty named while holding tokens leaves eligibility ── */

    /// Nothing stops a transfer to an address the venue will later name. The
    /// index must not keep counting that bag: eligibleSupply drops by exactly
    /// its balance, its future accrual stops, and nothing else moves.
    function test_counterpartyIntroduction_retiresItsBag() public {
        _launch(300);
        address a = actors[0];
        address vault = address(0xB16);
        _buy(a, 1 ether);
        uint256 slice = (token.balanceOf(a) * 400) / BPS; // inside the line
        vm.prank(a);
        token.transfer(vault, slice);
        uint256 vaultBag = token.balanceOf(vault);
        uint256 eligibleBefore = token.eligibleSupply();
        assertGt(vaultBag, 0);

        vm.prank(address(curve));
        token.setBigRed(vault);
        assertEq(token.eligibleSupply(), eligibleBefore - vaultBag, "the named counterparty's bag must leave eligibility");
        uint256 frozen = token.claimable(vault);
        _buy(actors[1], 1 ether);
        assertEq(token.claimable(vault), frozen, "a counterparty accrues nothing new");
        assertFalse(token.disqualified(vault), "a counterparty is not a disqualified wallet");
    }

    /* ── F7: a self-transfer moves nothing and is measured as nothing ────── */

    function test_selfTransfer_isNotAMovement() public {
        _launch(300);
        address a = actors[0];
        _buy(a, 1 ether);
        uint256 bal = token.balanceOf(a);
        uint256 acc0 = token.totalTaxCollected();
        vm.prank(a);
        token.transfer(a, bal); // 100% "out" — to itself
        assertEq(token.balanceOf(a), bal, "a self-transfer must not tax");
        assertEq(token.totalTaxCollected(), acc0);
        assertFalse(token.disqualified(a), "a self-transfer is not an outflow");
        (,, uint64 last,) = token.windowOf(a);
        assertEq(last, 0, "and opens no window");
    }

    /* ── F8: prospective disqualification, to the wei ───────────────────── */

    /// The pending balance folded at the breaching movement is paid in full
    /// and is the LAST thing the wallet earns; its bag is out of the index
    /// from the same movement, so the tax of that very movement goes to the
    /// others only.
    function test_disqualification_freezesExactlyAtTheBreach() public {
        _launch(300);
        address a = actors[0];
        address b = actors[1];
        _buy(a, 1 ether);
        _buy(b, 1 ether);
        uint256 owedBefore = token.claimable(a);
        uint256 eligibleBefore = token.eligibleSupply();
        uint256 balA = token.balanceOf(a);
        uint256 balB = token.balanceOf(b);
        uint256 ownedByOthers = token.claimable(b);

        _sell(a, (balA * 1_000) / BPS); // over the line
        assertTrue(token.disqualified(a));
        assertEq(token.eligibleSupply(), eligibleBefore - balA, "the whole bag leaves eligibility at the breach");
        // What a earned up to the breach is what it can claim, no more.
        uint256 frozen = token.claimable(a);
        assertGe(frozen, owedBefore);
        // The breaching sale's own tax went to b alone: b's claimable grew by
        // exactly tax × (balB / eligibleSupply after), within index rounding.
        uint256 tax = (((balA * 1_000) / BPS) * 300) / BPS;
        uint256 expectedGain = (tax * balB) / (eligibleBefore - balA);
        // The index is scaled by 1e18: its one-unit floor costs a holder at
        // most balance / 1e18 of a distribution, and no more.
        assertApproxEqAbs(
            token.claimable(b) - ownedByOthers, expectedGain, balB / 1e18 + 2, "the breach's tax went to the remaining holders"
        );
        _buy(b, 1 ether);
        assertEq(token.claimable(a), frozen, "nothing accrues after the breach");
        vm.prank(a);
        uint256 paid = token.claim();
        assertEq(paid, frozen);
    }

    /* ── F9: tax with nobody eligible waits, and is not lost ────────────── */

    function test_undistributedTax_reachesTheNextEligibleHolder() public {
        _launch(300);
        address a = actors[0];
        address b = actors[1];
        _buy(a, 1 ether);
        // The only holder disqualifies itself: from here no wallet is eligible.
        _sell(a, (token.balanceOf(a) * 1_000) / BPS);
        assertEq(token.eligibleSupply(), 0, "precondition: nobody is eligible");
        uint256 frozen = token.claimable(a);
        _sell(a, (token.balanceOf(a) * 500) / BPS); // still inside the wall: 10% + 4.5%
        assertGt(token.undistributedTax(), 0, "a tax with no eligible recipient waits");
        assertEq(token.claimable(a), frozen, "and does not go to the disqualified wallet");
        uint256 waiting = token.undistributedTax();
        _buy(b, 1 ether);
        assertEq(token.undistributedTax(), 0, "the next distribution folds it in");
        // b, the only eligible holder, is owed the waiting tax plus its own buy's tax.
        uint256 ownTax = (((token.balanceOf(b) * BPS) / (BPS - 300)) * 300) / BPS;
        assertApproxEqAbs(token.claimable(b), waiting + ownTax, ownTax / 100 + 2, "the waiting tax reached the next eligible holder");
    }

    /* ── F10: the venue's LP path measures arrivals too ─────────────────── */

    /// addLiquidity with a tax-on-movement token: the pool credits what
    /// arrived and mints shares for it, so a later removal is paid from
    /// tokens the pool actually holds.
    function test_addLiquidity_creditsWhatArrived() public {
        _launch(300);
        address lp = actors[0];
        _graduate();
        _buy(lp, 1 ether);
        uint256 tokens = (token.balanceOf(lp) * 1_500) / BPS; // inside the wall
        vm.prank(lp);
        token.approve(address(pool), tokens);
        vm.deal(lp, lp.balance + 10 ether);
        vm.prank(lp);
        uint256 minted = pool.addLiquidity{value: 10 ether}(tokens, 1, type(uint256).max);
        assertGt(minted, 0);
        assertEq(pool.reserveToken(), token.balanceOf(address(pool)), "the reserve is what the pool holds");
        // Removing the whole position pays out of what is held, never more.
        vm.prank(lp);
        (, uint256 tokensOut) = pool.removeLiquidity(minted, 0, 0, type(uint256).max);
        assertLe(tokensOut, tokens - (tokens * 300) / BPS, "shares were minted for what arrived, not what was sent");
        assertEq(pool.reserveToken(), token.balanceOf(address(pool)));
    }

    /* ── F11: no claim on nothing; no tax rate above the ceiling ────────── */

    function test_claim_onNothing_reverts() public {
        _launch(300);
        vm.prank(actors[0]);
        vm.expectRevert(SigmaBagworkToken.NothingToClaim.selector);
        token.claim();
    }

    function test_factory_refusesAboveTheCeiling() public {
        vm.expectRevert(abi.encodeWithSelector(SigmaBagworkToken.TaxTooHigh.selector, uint16(301)));
        factory.create("x", "x", 1e27, CREATOR, 301);
        address t = factory.create("x", "x", 1e27, CREATOR, 300);
        assertEq(SigmaBagworkToken(t).taxBps(), 300);
        assertEq(SigmaBagworkToken(t).launchpad(), address(this), "the factory's caller is the venue");
    }

    /* ── F12: a plain launch is untouched by all of this ────────────────── */

    function test_plainLaunch_hasNoBagworkBehaviour() public {
        vm.prank(CREATOR);
        address plain = launchpad.createLaunchSplit("Plain", "PLN", 0, 255, address(0), 0, 70, 0, 0, 0);
        SigmaMarket plainMarket = _mkt(launchpad, plain); // the plain launch's own venue
        vm.warp(vm.getBlockTimestamp() + 3);
        assertFalse(plainMarket.isBagwork(plain));
        address a = actors[0];
        vm.deal(a, 1 ether);
        vm.prank(a);
        plainMarket.buy{value: 1 ether}(plain, 1, address(0), type(uint256).max);
        uint256 bal = SigmaBagworkToken(plain).balanceOf(a);
        // 100% out, by transfer then by sale, with no wall, no tax, no line.
        vm.prank(a);
        SigmaBagworkToken(plain).transfer(actors[1], bal / 2);
        assertEq(SigmaBagworkToken(plain).balanceOf(actors[1]), bal / 2, "a plain token carves no tax");
        vm.prank(a);
        SigmaBagworkToken(plain).approve(address(plainMarket), bal - bal / 2);
        vm.prank(a);
        plainMarket.sell(plain, bal - bal / 2, 0, address(0), type(uint256).max);
        assertEq(SigmaBagworkToken(plain).balanceOf(a), 0, "and has no wall");
    }

    /* ── F13: the floor is INCLUSIVE, to the wei ─────────────────────────── */

    /// `_throttle` compares with `>=`, and that single character is the
    /// difference between "a bag worth exactly the floor is protected" and "a
    /// bag worth exactly the floor clips out". Nothing in the suite above can
    /// see it: every other floor spec funds through a real curve buy, which
    /// lands on an arbitrary wei and never on the boundary itself.
    ///
    /// So this test puts the valuation on the boundary EXACTLY. With the
    /// launch's own spot set to (FLOOR_WEI, bag), the valuation
    /// `mulDiv(bag, FLOOR_WEI, bag)` is FLOOR_WEI to the wei — then one wei is
    /// taken off the quote reserve and the same outflow is retried.
    ///
    /// ⚠️ A BUILD THAT WEAKENED `>=` TO `>` PASSES EVERY OTHER TEST IN THIS
    /// REPO AND FAILS THIS ONE. That is the only reason it exists.
    function test_floor_isInclusiveAtExactlyTheFloor() public {
        // Zero tax on purpose: the throttle stays ON at zero tax (spec §2), and
        // an untaxed hand-out makes the bag an exact figure, so the valuation
        // lands on the boundary rather than near it.
        MockFloorVenue venue = new MockFloorVenue();
        SigmaBagworkToken t = venue.launch(0);
        address whale = actors[0];
        address sink = actors[1];
        // One whole token: since EVM-4 the valuation is `bag × price / 1e18`
        // with an 18-decimal price, so a 1e18 bag makes the valuation the price
        // itself and "one wei under the floor" stays exactly one wei.
        uint256 bag = 1e18;
        venue.handOut(whale, bag);
        assertEq(t.balanceOf(whale), bag, "precondition: an untaxed hand-out is exact");

        // Worth EXACTLY the floor.
        venue.setSpot(FLOOR_WEI, bag);
        assertEq(t.holdingsWei(whale), FLOOR_WEI, "precondition: the bag is worth exactly FLOOR_WEI");

        uint256 outflow = (bag * 2_500) / BPS; // 25%: over the 20% wall
        vm.prank(whale);
        vm.expectRevert(abi.encodeWithSelector(SigmaBagworkToken.HardWall.selector, whale, outflow, bag));
        t.transfer(sink, outflow);
        assertEq(t.balanceOf(whale), bag, "the refused outflow moved nothing");

        // One wei below the floor: the wall lifts, and nothing else changed.
        venue.setSpot(FLOOR_WEI - 1, bag);
        assertEq(t.holdingsWei(whale), FLOOR_WEI - 1, "precondition: one wei under the floor");
        vm.prank(whale);
        t.transfer(sink, outflow);
        assertEq(t.balanceOf(whale), bag - outflow, "one wei under the floor, 25% must clip out");
        assertTrue(t.disqualified(whale), "and the LINE still measured it: the floor lifts the wall only");
    }

    /* ── F14: the two attacks the retired dollar valuation carried ───────── */

    /// THE RETIRED ARITHMETIC, reproduced exactly as it stood in
    /// `SigmaBagworkToken._valuation` before 2026-10-05, so the attacks below
    /// are demonstrated against the real former code rather than described in
    /// a comment. The same treatment `former_valuation_usd_e6` gets on the
    /// Solana side (programs/sigma-bagwork/src/lib.rs). Nothing in the live
    /// contract calls this, and that is the point.
    function _formerValuationUsdE6(
        uint8 stableDecimals,
        uint256 balance,
        uint256 quoteReserve,
        uint256 tokenReserve,
        uint256 stableQuote,
        uint256 stableUsd
    ) internal pure returns (uint256) {
        uint256 quoteWei = Math.mulDiv(balance, quoteReserve, tokenReserve);
        uint256 stableUsdE6 =
            stableDecimals >= 6 ? stableUsd / (10 ** (stableDecimals - 6)) : stableUsd * (10 ** (6 - stableDecimals));
        return Math.mulDiv(quoteWei, stableUsdE6, stableQuote);
    }

    /// ATTACK 1 — THE HOSTILE (OR MERELY ROTATED) STABLE POOL. The floor used
    /// to read a venue-level pool named by `setBagworkConfig`, an onlyAuthority
    /// setter with deliberately no AlreadySet guard. Whoever held that address
    /// held EVERY live launch's wall: point it at a pool quoting ETH at a
    /// trillion dollars and every bag reads astronomically above the floor so
    /// every wall stands; point it at one quoting ETH at a fraction of a cent
    /// and every bag reads sub-floor so every wall LIFTS AT ONCE, across all
    /// launches, in one transaction.
    ///
    /// The first half of this test is that attack landing on the former
    /// arithmetic. The second half is why it is now unreachable: there is no
    /// venue input to the valuation at all — the getter is gone from the venue,
    /// and the live figure is exactly `mulDiv(balance, ownQuote, ownToken)` on
    /// the launch's OWN pool, asserted to the wei.
    function test_retiredDesign_aHostileStablePoolMovedEveryWall_theConstantCannot() public {
        uint256 bag = 1_000_000e18;
        uint256 ownQuote = 2 ether;
        uint256 ownToken = 2_000_000e18; // the bag is worth 1 ETH of the pool

        // The honest fixture this suite used to seed: 100 ETH : 300,000 MUSD.
        uint256 honest = _formerValuationUsdE6(6, bag, ownQuote, ownToken, 100 ether, 300_000e6);
        assertGt(honest, 1_000e6, "the former design walled this bag under an honest stable pool");

        // The SAME bag, the SAME own pool, one venue-level write different.
        uint256 underHostile = _formerValuationUsdE6(6, bag, ownQuote, ownToken, 100 ether, 1e6);
        assertLt(underHostile, 1_000e6, "and one re-point of a venue address lifted its wall");
        assertGt(honest / underHostile, 100_000, "by five orders of magnitude, on a bag nobody touched");

        // Why that is now unreachable. 1: the venue no longer exposes the read —
        // neither the launch factory (which holds the admin setters) nor a
        // launch's own market (the token's venue).
        (bool found,) = address(launchpad).staticcall(abi.encodeWithSignature("quoteUsdPool()"));
        assertFalse(found, "the venue must expose NO pool the floor reads: that surface is retired");
        vm.prank(CREATOR);
        address someLaunch = launchpad.createBagworkLaunch("Bagwork", "BAG", 0, 0, 300, 0);
        (found,) = address(_mkt(launchpad, someLaunch)).staticcall(abi.encodeWithSignature("quoteUsdPool()"));
        assertFalse(found, "nor may a launch's own market: that surface is retired");

        // 2: the live valuation is the launch's own spot and nothing else —
        // pinned as an exact equality, so any second input would break it.
        MockFloorVenue venue = new MockFloorVenue();
        SigmaBagworkToken t = venue.launch(0);
        venue.handOut(actors[0], bag);
        venue.setSpot(ownQuote, ownToken);
        assertEq(
            t.holdingsWei(actors[0]),
            Math.mulDiv(bag, ownQuote, ownToken),
            "the live valuation must be the launch's own spot, exactly, with no other input"
        );
        assertGe(t.holdingsWei(actors[0]), FLOOR_WEI, "and this bag is walled, with nothing able to say otherwise");
    }

    /// ATTACK 2 — LYING DECIMALS. The former design made a LIVE
    /// `IERC20Metadata(stablePool.token()).decimals()` call and rescaled the
    /// reserve by it. `decimals()` is an optional, unauthenticated ERC-20
    /// hint that the token itself answers, so a stable whose token reported 18
    /// where the reserve was really 6-decimal moved every floor reading by 1e12
    /// — and a token may change its answer between blocks, so even a pool
    /// vetted at configuration time could start lying afterwards.
    ///
    /// This attack is now STRUCTURALLY IMPOSSIBLE rather than mitigated: the
    /// valuation makes no external call other than the launch's own reserves,
    /// so there is no `decimals()` to lie to. Asserted here the only way a
    /// Solidity test can assert the absence of a read — by pinning the live
    /// figure to a closed-form expression that contains no decimals term, and
    /// showing it does not move when a would-be hostile token's answer would
    /// have moved the retired one by twelve orders of magnitude.
    function test_retiredDesign_lyingDecimalsMovedTheFloor_nowThereIsNothingToLieTo() public {
        uint256 bag = 1_000_000e18;
        uint256 ownQuote = 2 ether;
        uint256 ownToken = 2_000_000e18;

        uint256 honest = _formerValuationUsdE6(6, bag, ownQuote, ownToken, 100 ether, 300_000e6);
        uint256 lied = _formerValuationUsdE6(18, bag, ownQuote, ownToken, 100 ether, 300_000e6);
        assertEq(lied, honest / 1e12, "the former design scaled the whole floor reading by a token's own claim");
        assertGt(honest, 1_000e6, "walled when the token told the truth");
        assertLt(lied, 1_000e6, "and unwalled when it did not: same bag, same pools");

        // The live path: one read, no decimals term, and the figure is the same
        // whatever any other contract in the world would answer.
        MockFloorVenue venue = new MockFloorVenue();
        SigmaBagworkToken t = venue.launch(0);
        venue.handOut(actors[0], bag);
        venue.setSpot(ownQuote, ownToken);
        assertEq(
            t.holdingsWei(actors[0]),
            Math.mulDiv(bag, ownQuote, ownToken),
            "no decimals term exists in the live valuation to be lied to"
        );
    }

    /* ── F15: an empty pool prices nothing, and is WALLED ────────────────── */

    /// The strictest case, and the one a reader is most likely to assume is a
    /// gap: a launch whose pool has no reserves cannot value a bag, so
    /// `_valuation` returns priced=false — and a non-priced reading is WALLED,
    /// not waved through. A floor can only ever lift a wall.
    function test_unpriceablePool_isWalled_notExempt() public {
        MockFloorVenue venue = new MockFloorVenue();
        SigmaBagworkToken t = venue.launch(0);
        address whale = actors[0];
        uint256 bag = 1_000_000e18;
        venue.handOut(whale, bag);

        venue.setSpot(0, 0); // nothing to read
        assertEq(t.holdingsWei(whale), 0, "an unpriceable bag reads zero");
        uint256 outflow = (bag * 2_500) / BPS;
        vm.prank(whale);
        vm.expectRevert(abi.encodeWithSelector(SigmaBagworkToken.HardWall.selector, whale, outflow, bag));
        t.transfer(actors[1], outflow);
        assertEq(t.balanceOf(whale), bag, "zero worth must NOT be read as 'under the floor, clip out'");
    }

    /* ── F16: a counterparty cannot claim, and the pot stays solvent ─────── */

    /// `claim()` AND `claimable()` MUST BE ONE STATEMENT, NOT TWO. The view has
    /// always gated counterparties (SigmaBagworkToken.claimable, the
    /// `!_isCounterparty` arm); the state-changing path did not, and the gap
    /// was a drain rather than a cosmetic divergence.
    ///
    /// ⚠️ WHY THE FOLD WAS UNBOUNDED, WHICH IS THE PART THAT IS NOT OBVIOUS.
    /// `_update` skips `_checkpoint` for a counterparty — correctly: it earns
    /// nothing. So a counterparty's `accPaid` FREEZES at whatever it was when
    /// it was named and never moves again, while `accPerShare` keeps climbing
    /// with every tax. `_checkpoint` gates on `disqualified`, not on
    /// counterparty status, so a counterparty reaching it was credited
    /// `balance × (accPerShare − accPaid)` — the whole index growth since
    /// launch — out of a pot holding only what the eligible holders are owed.
    ///
    /// Both shapes below start from `accPaid == 0`, by two different routes,
    /// and both are reachable without any privileged action:
    ///   (a) THE LAUNCHPAD, which is never retired at all: `_isCounterparty`
    ///       hardcodes it, so `_retireFromEligibility` never runs on it, and
    ///       the constructor's mint early-returns out of `_update` before any
    ///       checkpoint. Measured on the old code: paid 11.45% of the pot.
    ///   (b) A COUNTERPARTY NAMED WHILE EMPTY, FUNDED AFTERWARDS — the POOL's
    ///       real shape, since `setPool` is called at graduation BEFORE the
    ///       seed moves. `_retireFromEligibility` returns early on a zero
    ///       balance without stamping `accPaid`, so the bag that arrives next
    ///       carries the full index. Measured on the old code: 3.88% of the pot.
    /// In both cases the holder's own claim then reverted with
    /// ERC20InsufficientBalance — a solvency failure, not a rounding one.
    ///
    /// ⚠️ THIS IS NOT THE SOLANA GROSS-UP BUG AND THE SOLANA FIX IS NOT THE
    /// FIX. `claim_reflections` there withdrew `owed/(1-rate)` because
    /// Token-2022's fee config lives on the MINT and taxes the payout
    /// physically; the hold-back in `take_income` exists to cover that. On EVM
    /// the tax lives in this token's own `_update` OVERRIDE and `claim` pays
    /// through `super._update`, so a payout is never taxed and there is
    /// nothing to gross up: the EVM claim pays FLAT and that IS exact (F17).
    /// The defect here is an access gate, and the fix is one.
    function test_counterparty_cannotClaim_andTheAccumulatorStaysSolvent() public {
        ClaimingVenue venue = new ClaimingVenue();
        SigmaBagworkToken t = venue.launch(300);
        address whale = actors[0];
        uint256 supply = t.totalSupply();

        // ── (a) the launchpad: holds 10%, accPaid never stamped ──
        venue.handOut(whale, (supply * 90) / 100);
        uint256 pot = t.accumulatorBalance();
        assertGt(t.claimable(whale), 0, "precondition: the eligible holder accrued");
        assertGt(t.balanceOf(address(venue)), 0, "precondition: the launchpad still holds a bag");
        assertEq(t.claimable(address(venue)), 0, "the VIEW says a counterparty is owed nothing");

        uint256 venueBag = t.balanceOf(address(venue));
        uint256 acc0 = t.accPerShare();
        vm.expectRevert(SigmaBagworkToken.NothingToClaim.selector);
        venue.claimAsLaunchpad();
        assertEq(t.balanceOf(address(venue)), venueBag, "a refused claim must move nothing");
        assertEq(t.accumulatorBalance(), pot, "nor take anything out of the pot");
        assertEq(t.accPerShare(), acc0, "nor move the index");

        // ── (b) the pool's shape: named while empty, funded afterwards ──
        Counterparty cp = new Counterparty(t);
        venue.nameBigRed(address(cp));
        // Hoisted: a `balanceOf` between the prank and the transfer would eat
        // the prank, and the transfer would run as the test contract.
        uint256 slice = (t.balanceOf(whale) * 400) / BPS; // 4%: inside both gates
        vm.prank(whale);
        t.transfer(address(cp), slice);
        uint256 cpBag = t.balanceOf(address(cp));
        assertGt(cpBag, 0, "precondition: the named counterparty holds a bag");
        assertEq(t.claimable(address(cp)), 0, "the VIEW says it too is owed nothing");

        uint256 potAfterFunding = t.accumulatorBalance();
        vm.expectRevert(SigmaBagworkToken.NothingToClaim.selector);
        cp.claim();
        assertEq(t.balanceOf(address(cp)), cpBag, "a counterparty named while empty must not claim either");
        assertEq(t.accumulatorBalance(), potAfterFunding, "and the pot is untouched");

        // THE INVARIANT THE UNGATED PATH BROKE: an eligible holder is paid in
        // full, from a pot that still covers what it owes.
        uint256 owed = t.claimable(whale);
        assertLe(owed, t.accumulatorBalance(), "the accumulator must still cover every open claim");
        uint256 bal0 = t.balanceOf(whale);
        vm.prank(whale);
        uint256 paid = t.claim();
        assertEq(paid, owed, "the eligible holder is paid in full after both refusals");
        assertEq(t.balanceOf(whale) - bal0, paid, "in launch tokens, untaxed");
    }

    /* ── F17: the near-sole holder's FIRST claim — the Solana shape ──────── */

    /// THE SHAPE THAT BROKE SOLANA, PINNED HERE DETERMINISTICALLY. There,
    /// `claim_reflections` withdrew `owed/(1-rate)` from an accumulator holding
    /// exactly `total owed`, so it overdrew whenever `owed_share > 1 - rate`:
    /// at 300 bps a near-sole holder's FIRST claim failed with a bare
    /// Token-2022 0x1 — measured failing at 97.4032% of the pot and succeeding
    /// at 96.6696%.
    ///
    /// EVM has no such bracket, and this test is the proof rather than the
    /// claim: `claim` pays `h.pending` FLAT through `super._update`, which
    /// bypasses this token's taxing `_update` override entirely, so there is no
    /// fee on a payout to gross up and no shortfall to protect against. Swept
    /// from half the eligible supply to ALL of it — straight through Solana's
    /// failure region and past it to the 100% limit, where one wallet is owed
    /// the whole pot — every claim is paid in full.
    ///
    /// ⚠️ ADDING A SOLANA-STYLE GROSS-UP HERE WOULD GO RED AT EVERY POINT IN
    /// THE SWEEP ABOVE ~97%, and holding back a tax-on-the-tax instead would go
    /// red at ALL of them by short-paying 3%. Both are mutations this test
    /// exists to refuse: FLAT IS EXACT on this chain.
    ///
    /// Also pins the half of Solana's `is_claim_payout` that EVM does need to
    /// be true: the payout must not re-enter the index as income. It cannot,
    /// for the same `super._update` reason — asserted, not assumed.
    function test_nearSoleHolder_firstClaimIsPaidInFull_atEveryShare() public {
        // No spot is set: nothing here reads the valuation. The whale never
        // sends, and a hand-out is a counterparty's outflow, so no wall and no
        // window is ever reached — only the accumulator's arithmetic is.
        MockFloorVenue venue = new MockFloorVenue();
        SigmaBagworkToken t = venue.launch(300);
        address whale = actors[0];
        address minnow = actors[1];
        uint256 budget = t.totalSupply() / 2;

        uint256[11] memory sharesBps =
            [uint256(5_000), 8_000, 9_000, 9_500, 9_700, 9_800, 9_900, 9_950, 9_990, 9_999, 10_000];
        for (uint256 i = 0; i < sharesBps.length; i++) {
            uint256 snap = vm.snapshotState();
            uint256 cut = (budget * sharesBps[i]) / BPS;
            venue.handOut(whale, cut);
            if (sharesBps[i] < BPS) venue.handOut(minnow, budget - cut);

            uint256 pot = t.accumulatorBalance();
            uint256 owed = t.claimable(whale);
            uint256 acc0 = t.accPerShare();
            uint256 intake0 = t.totalTaxCollected();
            uint256 bal0 = t.balanceOf(whale);
            assertLe(owed, pot, "a holder must never be owed more than the accumulator holds");

            vm.prank(whale);
            uint256 paid = t.claim();
            emit log_named_uint("share of eligible supply (bps)", sharesBps[i]);
            emit log_named_uint("  owed as a share of the pot (bps)", (owed * BPS) / pot);
            emit log_named_uint("  dust the vault keeps (wei)", pot - owed);
            assertEq(paid, owed, "the first claim must pay exactly what is owed, at every share");
            assertEq(t.balanceOf(whale) - bal0, paid, "FLAT and untaxed: no gross-up, no haircut");
            assertEq(t.accumulatorBalance(), pot - paid, "the pot gives up exactly what it paid");
            assertEq(t.accPerShare(), acc0, "a payout is not a distribution: the index must not move");
            assertEq(t.totalTaxCollected(), intake0, "nor re-enter the accumulator as income");
            vm.revertToState(snap);
        }

        // And the region Solana failed in is genuinely reached, not stepped
        // around: at the sole-eligible-holder limit one wallet is owed
        // essentially the whole pot, far past `1 - rate`.
        venue.handOut(whale, budget);
        uint256 solePot = t.accumulatorBalance();
        uint256 soleOwed = t.claimable(whale);
        assertGt((soleOwed * BPS) / solePot, BPS - 300, "precondition: inside Solana's failure region");
        vm.prank(whale);
        assertEq(t.claim(), soleOwed, "and paid in full on the first claim");
    }

    /* ── F18: credit-what-arrived on both SELL paths, deterministically ──── */

    /// F10 pins the LP path. These two pin the SELL paths, which are the ones a
    /// Bagwork token's carve actually reaches on every trade: the venue must
    /// credit what LANDED, never the `tokensIn` the caller named. Covered until
    /// now only as a reserve-drift invariant inside the fuzz — which does fire,
    /// but names nothing and would not say which of the three sites broke.
    ///
    /// A build crediting `tokensIn` fails the first assertion by exactly the
    /// tax, and then holds less than it claims to hold — the drain the comment
    /// at SigmaPool.sol's sell path describes.
    function test_poolSell_creditsWhatArrived_notWhatWasSent() public {
        _launch(300);
        address seller = actors[0];
        _graduate();
        _buy(seller, 1 ether);
        uint256 tokens = (token.balanceOf(seller) * 1_500) / BPS; // inside the wall
        uint256 tax = (tokens * 300) / BPS;
        assertGt(tax, 0, "precondition: the carve is non-zero");

        uint256 res0 = pool.reserveToken();
        uint256 held0 = token.balanceOf(address(pool));
        _sell(seller, tokens);

        assertEq(pool.reserveToken() - res0, tokens - tax, "the pool credited what ARRIVED, not what was sent");
        assertEq(token.balanceOf(address(pool)) - held0, tokens - tax, "and that is exactly what arrived");
        assertEq(pool.reserveToken(), token.balanceOf(address(pool)), "so the reserve never drifts from the holdings");
    }

    function test_curveSell_creditsWhatArrived_notWhatWasSent() public {
        _launch(300);
        address seller = actors[0];
        _buy(seller, 1 ether);
        uint256 tokens = (token.balanceOf(seller) * 1_500) / BPS; // inside the wall
        uint256 tax = (tokens * 300) / BPS;
        assertGt(tax, 0, "precondition: the carve is non-zero");

        (,,,,, uint256 realTok0, uint256 lpTok0,,,,,,,,,,,) = curve.markets(address(token));
        uint256 held0 = token.balanceOf(address(curve));
        _sell(seller, tokens);
        (,,,,, uint256 realTok1, uint256 lpTok1,,,,,,,,,,,) = curve.markets(address(token));

        assertEq(realTok1 - realTok0, tokens - tax, "the curve credited what ARRIVED, not what was sent");
        assertEq(lpTok1, lpTok0, "a sell does not touch the LP reserve");
        assertEq(token.balanceOf(address(curve)) - held0, tokens - tax, "and that is exactly what arrived");
        assertEq(realTok1 + lpTok1, token.balanceOf(address(curve)), "so the reserve never drifts from the holdings");
    }
}

/// A venue whose only job is to answer `curveSpot` with figures a test chose,
/// so the floor's comparison can be driven to the wei. SigmaBagworkToken reads
/// its own pool when one has been introduced and the launchpad's `curveSpot`
/// before that, so leaving `pool` unset makes this the whole price oracle.
contract MockFloorVenue {
    uint256 public quoteReserve;
    uint256 public tokenReserve;
    SigmaBagworkToken public token;

    function launch(uint16 taxBps) external returns (SigmaBagworkToken) {
        // The supply mints to this contract (the launchpad) — a counterparty,
        // so handing it out is not a throttled outflow.
        token = new SigmaBagworkToken("Bagwork", "BAG", 1_000_000_000e18, msg.sender, taxBps, address(this));
        return token;
    }

    function curveSpot(address) external view returns (uint256, uint256) {
        return (quoteReserve, tokenReserve);
    }

    /// The token now values bags at its venue's TWAP (review 2026-11-01); a
    /// mock venue's "average" is just the figures the test set.
    function twapPrice(address) external view returns (uint256) {
        if (quoteReserve == 0 || tokenReserve == 0) return 0;
        return (quoteReserve * 1e18) / tokenReserve;
    }

    function setSpot(uint256 quoteReserve_, uint256 tokenReserve_) external {
        quoteReserve = quoteReserve_;
        tokenReserve = tokenReserve_;
    }

    function handOut(address to, uint256 amount) external {
        token.transfer(to, amount);
    }
}

/// MockFloorVenue plus the two things F16 needs and the floor tests must not
/// have: a launchpad that can CALL the token's own `claim()`, and one that can
/// name a Big Red vault. Kept as a subclass on purpose — the retired-design
/// attack demonstrations above drive MockFloorVenue, and nothing about them
/// should move to make room for a claim test.
contract ClaimingVenue is MockFloorVenue {
    function claimAsLaunchpad() external returns (uint256) {
        return token.claim();
    }

    function nameBigRed(address a) external {
        token.setBigRed(a);
    }
}

/// A named counterparty that holds a bag and can call `claim()` — the pool's
/// shape, reduced to the one capability that matters.
contract Counterparty {
    SigmaBagworkToken private immutable _token;

    constructor(SigmaBagworkToken token_) {
        _token = token_;
    }

    function claim() external returns (uint256) {
        return _token.claim();
    }
}
