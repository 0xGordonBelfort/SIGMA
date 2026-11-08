// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BagworkSpec} from "./BagworkSpec.t.sol";
import {SigmaLaunchFactory} from "../../contracts/evm/SigmaLaunchFactory.sol";
import {SigmaMarket} from "../../contracts/evm/SigmaMarket.sol";
import {SigmaMarketLens} from "../../contracts/evm/SigmaMarketLens.sol";
import {SigmaPoolFactory} from "../../contracts/evm/SigmaPoolFactory.sol";
import {SigmaPool} from "../../contracts/evm/SigmaPool.sol";
import {SigmaBagworkFactory} from "../../contracts/evm/SigmaBagworkFactory.sol";
import {SigmaBagworkToken} from "../../contracts/evm/SigmaBagworkToken.sol";

/// The binding of BagworkSpec.t.sol to the real thing: SigmaBagworkToken,
/// created through SigmaLaunchFactory.createBagworkLaunch onto its own
/// SigmaMarket (the token's venue: it reads that market's `twapPrice`) and
/// graduated into a SigmaPool through the market's own migrate. Every one of the thirty-eight
/// specs runs against these contracts; nothing here re-implements a rule.
///
/// ── FIXTURES ARE FIXTURES ──
/// The numbers below are the test's venue state, not product parameters:
///   • INIT_VQ = 30 ether puts the curve on the Solana 30/85 shape in ETH
///     units, so graduation is 85 ETH away and six 1-ETH buys (I7) cannot
///     exhaust it. The product's Robinhood scale is 4.2 ETH; the curve's shape
///     is scale-invariant (scripts/evm/verify-curve-parity.mjs), so nothing a
///     spec measures depends on this.
///   • QUOTE_IN (1 ETH) lands roughly 0.96 ETH of holdings — the spend less the
///     venue's 1.30% fee, the 3% Bagwork tax and the buy's own price impact —
///     which is comfortably over the half-ETH floor, as _aliceFunded requires.
///     THERE IS NO DOLLAR-STABLE POOL IN THIS FIXTURE ANY MORE: the floor is a
///     constant in the token (FLOOR_ETH) and the valuation reads one pool, the
///     launch's own, so the venue has no second pool to seed.
///   • A WHALE buys 20 ETH at every deploy, before any watched wallet. It is
///     the third party _crashTokenPrice needs: the only way to move a price
///     DOWN on the venue is to sell, and only a wallet that bought earlier can.
///     Its 20% per window is enough to move the curve's spot more than 30%.
///
/// ── THE GRADUATION CROSSING (I35–I38) ──
/// The curve graduates at 85 ETH of real reserve, and the curve's identity
/// exhausts its tokens at exactly that point. I38 pins that graduation grows
/// the accumulator by nothing, so the buy that crosses the threshold cannot be
/// a taxed one: the binding makes it AS THE VENUE — a curve→curve movement is
/// the venue's own tokens between its own accounts (A9), and the token taxes
/// and measures nothing on it. Sized exactly so no refund is sent to a
/// contract with no receive().
contract SigmaBagworkSpecTest is BagworkSpec {
    uint256 internal constant INIT_VQ = 30 ether;
    uint256 internal constant MIN_BUY = 1 wei;
    uint256 internal constant WHALE_BUY = 20 ether;
    uint256 internal constant SNIPE_WINDOW = 3 seconds;
    uint256 internal constant CROSSING_PROBE = 1_000 ether;

    address internal constant TREASURY = address(0x7EEA);
    address internal constant WHALE = address(0x3A1E);

    SigmaLaunchFactory internal launchpad;
    SigmaMarketLens internal lens;
    /// The token's own market: the venue before graduation.
    SigmaMarket internal curve;
    SigmaBagworkFactory internal factory;
    SigmaBagworkToken internal token;
    SigmaPool internal pool;
    /// Seeded lazily by the first _buyWorth of a deployment — see that hook.
    bool internal whaleSeeded;

    /* ── The binding ─────────────────────────────────────────────────────── */

    function _deploy(uint16 taxBps) internal override {
        launchpad = new SigmaLaunchFactory(
            address(this), // authority: this test migrates and configures
            TREASURY,
            INIT_VQ + _exactnessOffset(),
            MIN_BUY,
            0, // graduationFeeBps
            false, // snipeTaxToLp
            address(0), // bigRedFactory: no vault in these specs
            address(new SigmaPoolFactory()) // poolFactory: graduation goes through migrate()
        );
        lens = new SigmaMarketLens(address(launchpad));
        _assertCurveMirror();
        factory = new SigmaBagworkFactory();
        launchpad.setBagworkConfig(address(factory));

        pool = SigmaPool(payable(address(0)));
        whaleSeeded = false;

        vm.prank(CREATOR);
        token = SigmaBagworkToken(launchpad.createBagworkLaunch("Bagwork", "BAG", 0, 0, taxBps, 0));
        curve = SigmaMarket(launchpad.marketOf(address(token)));
        require(address(curve) != address(0), "binding: no market registered for the launch");

        // Past the 3-second snipe window, or the 99% opening tax is what every
        // spec would be measuring.
        vm.warp(vm.getBlockTimestamp() + SNIPE_WINDOW);
    }

    function _taxBps() internal view override returns (uint16) {
        return token.taxBps();
    }

    function _buy(address wallet, uint256 quoteIn) internal override {
        vm.deal(wallet, wallet.balance + quoteIn);
        vm.prank(wallet);
        if (_graduated()) {
            pool.swapQuoteForToken{value: quoteIn}(0, address(0), type(uint256).max);
        } else {
            curve.buy{value: quoteIn}(address(token), 1, address(0), type(uint256).max);
        }
    }

    /// ⚠️ THE ABSTRACT SUITE NEEDS ONE BALANCE TO BE "BPS-EXACT". _aliceFunded
    /// asks for a base "so bps fractions are exact", and I10 and I17 sum two
    /// 10% slices of ALICE's base and expect the very next wei to hit the 20%
    /// wall. With floor division that holds only when floor(0.2·b) equals
    /// 2·floor(0.1·b), i.e. b mod 10 < 5: for b = 15 the slices are 1 + 1 and
    /// the wall is 3. A real curve pays arbitrary wei, so the VENUE FIXTURE is
    /// nudged instead of the spend: the curve's initial virtual quote is
    /// INIT_VQ plus the smallest offset, in wei, for which ALICE's base at the
    /// 300 bps rate lands on such a residue. Pure arithmetic on the curve's own
    /// formulas (SigmaMarket.buy, snipe tax zero after _deploy's warp),
    /// identical at every tax rate — so I4 and I6, which compare the same
    /// spend across rates, see the same venue every time. Measured before
    /// this existed: at INIT_VQ exactly, ALICE's base ended in a digit ≥ 5 and
    /// both specs failed by one wei; sizing the SPEND instead broke I4 and I6.
    ///
    /// ⚠️ THE TWO CURVE FIGURES BELOW ARE A MIRROR, AND `_assertCurveMirror`
    /// IS WHAT MAKES IT ONE. They are plain literals because this has to run
    /// BEFORE the curve exists — its value is a constructor argument — and
    /// because `SigmaLaunchFactory.TRADE_FEE_BPS` is not reachable as a type
    /// member: the factory declares its fee constants `public`, so they are
    /// readable only through an instance getter, which a `pure` function
    /// computing a constructor argument cannot have. Naming the constant in a
    /// trailing comment is NOT reading it, and the venue's fee schedule has
    /// already moved under this file twice (the creator leg became
    /// CREATOR_FEE_BPS + REFERRAL_FEE_BPS, then the single gross 70 divided by
    /// a per-launch split). A silently stale 130 here would not fail
    /// anything — the offset only has to be SOME residue-satisfying epsilon,
    /// so a wrong one still returns a number and every spec still passes while
    /// ALICE's base is no longer bps-exact and I10/I17 fail by one wei for a
    /// reason that names nothing. So `_deploy` asserts the mirror against the
    /// live factory on every deployment: if either figure moves, this file goes
    /// red at the mirror, not three specs later at an off-by-one.
    uint256 internal constant MIRROR_INIT_VIRTUAL_TOKEN = 1_073_000_000e18;
    uint256 internal constant MIRROR_TRADE_FEE_BPS = 130;

    function _exactnessOffset() internal pure returns (uint256 eps) {
        uint256 vt0 = MIRROR_INIT_VIRTUAL_TOKEN;
        uint256 fee = MIRROR_TRADE_FEE_BPS;
        for (eps = 0; eps < 10_000; eps++) {
            uint256 vq0 = INIT_VQ + eps;
            // ALICE's QUOTE_IN as the first buy on the curve (_aliceFunded),
            // taxed at the 300 bps rate I10 and I17 use.
            uint256 vt1 = (vq0 * vt0) / (vq0 + (QUOTE_IN - (QUOTE_IN * fee) / BPS));
            uint256 out = vt0 - vt1;
            uint256 base = out - (out * MAX_TAX_BPS) / BPS;
            if (base % 10 < 5) return eps;
        }
        revert("binding: no exactness offset within 10,000 wei of INIT_VQ");
    }

    /// The other half of the mirror above. Also pins the three fee legs as a
    /// SUM rather than one by one: this file has no business asserting what the
    /// creator's share is — SigmaGold.t.sol and FeeSplit.t.sol own that — but
    /// `_platformFeeCollected` adds the creator's and the treasury's claims to
    /// the two held legs and calls the total "the venue's 1.30%", and that
    /// sentence is only true while the legs still sum to TRADE_FEE_BPS.
    /// Re-derived from the curve's own constants, never re-pinned: the legs
    /// moved to 60 + 10 / 20 / 40 and then to 70 / 20 / 40 under this branch,
    /// and only the fee-split pivot's retirement of REFERRAL_FEE_BPS as a
    /// constant made this line move — by dropping a term, not a number.
    function _assertCurveMirror() internal view {
        assertEq(launchpad.INIT_VIRTUAL_TOKEN(), MIRROR_INIT_VIRTUAL_TOKEN, "mirror: INIT_VIRTUAL_TOKEN moved");
        assertEq(uint256(launchpad.TRADE_FEE_BPS()), MIRROR_TRADE_FEE_BPS, "mirror: TRADE_FEE_BPS moved");
        assertEq(
            uint256(launchpad.CREATOR_FEE_BPS()) + uint256(launchpad.LP_FEE_BPS())
                + uint256(launchpad.TREASURY_FEE_BPS()),
            uint256(launchpad.TRADE_FEE_BPS()),
            "mirror: the fee legs no longer sum to the trade fee"
        );
    }

    /// Binary search over the quote spent, judged by the contract's OWN
    /// valuation after the buy, on a state snapshot each probe. Exact for the
    /// price impact and the tax because it runs the real buy.
    ///
    /// The WHALE is seeded here, once per deployment, before the first dollar-
    /// sized bag exists — not in _deploy, because I4 tolerates the rounding of
    /// exactly one taxed movement between _deploy and its assertion, and every
    /// floor spec that could need a price crash (I31) funds its bag through
    /// this hook first.
    function _buyWorth(address wallet, uint256 targetWei) internal override {
        if (!whaleSeeded) {
            whaleSeeded = true;
            _buy(WHALE, WHALE_BUY);
        }
        uint256 lo = 0;
        uint256 hi = 50 ether;
        for (uint256 i = 0; i < 48; i++) {
            uint256 mid = (lo + hi) / 2;
            if (mid == lo) break;
            uint256 snap = vm.snapshotState();
            _buy(wallet, mid);
            _settleTwap();
            uint256 worth = _holdingsWei(wallet);
            vm.revertToState(snap);
            if (worth < targetWei) lo = mid;
            else hi = mid;
        }
        _buy(wallet, hi);
        _settleTwap();
    }

    /// EVM-4 (review 2026-11-01): the wall values a bag at the venue's
    /// 30-minute TWAP, so a buy's own price move reaches the valuation only
    /// once it has held. The binding lets it hold, so "worth" is the settled
    /// figure the spec means. 30 minutes is far inside the 24h window.
    function _settleTwap() internal {
        vm.warp(vm.getBlockTimestamp() + 30 minutes + 1);
    }

    function _holdingsWei(address wallet) internal view override returns (uint256) {
        return token.holdingsWei(wallet);
    }

    /// The whale sells its window's 20% until the token's own pool has moved
    /// down by at least `bps`. Wallets the spec watches are never touched.
    function _crashTokenPrice(uint256 bps) internal override {
        require(whaleSeeded, "binding: no whale to sell; fund a bag with _buyWorth first");
        uint256 start = _spotPriceE18();
        uint256 target = (start * (BPS - bps)) / BPS;
        for (uint256 i = 0; i < 12 && _spotPriceE18() > target; i++) {
            vm.warp(vm.getBlockTimestamp() + WINDOW);
            _sell(WHALE, _pct(_balance(WHALE), HARD_WALL_BPS));
        }
        require(_spotPriceE18() <= target, "binding: the whale could not move the price far enough");
        // EVM-4: the wall values bags at the venue's 30-minute TWAP, not spot.
        // The price has to HOLD for a window before the valuation follows it.
        _settleTwap();
    }

    function _sell(address wallet, uint256 tokens) internal override {
        if (_graduated()) {
            vm.prank(wallet);
            token.approve(address(pool), tokens);
            vm.prank(wallet);
            pool.swapTokenForQuote(tokens, 0, address(0), type(uint256).max);
        } else {
            vm.prank(wallet);
            token.approve(address(curve), tokens);
            vm.prank(wallet);
            curve.sell(address(token), tokens, 0, address(0), type(uint256).max);
        }
    }

    function _transfer(address from, address to, uint256 tokens) internal override {
        vm.prank(from);
        token.transfer(to, tokens);
    }

    function _balance(address wallet) internal view override returns (uint256) {
        return token.balanceOf(wallet);
    }

    function _claimable(address wallet) internal view override returns (uint256) {
        return token.claimable(wallet);
    }

    function _claim(address wallet) internal override returns (uint256 paid) {
        vm.prank(wallet);
        paid = token.claim();
    }

    function _disqualified(address wallet) internal view override returns (bool) {
        return token.disqualified(wallet);
    }

    function _accumulator() internal view override returns (uint256) {
        return token.totalTaxCollected();
    }

    /// The pot a claim is actually paid out of — the token's own balance of
    /// itself. Deliberately NOT totalTaxCollected(), which never moves on a
    /// claim; see `_pot`'s declaration in BagworkSpec for why conflating the
    /// two turns a solvency assertion into a tautology.
    function _pot() internal view override returns (uint256) {
        return token.accumulatorBalance();
    }

    /// The token has no path that pays the creator as creator, so anything
    /// Bagwork ever handed CREATOR would show up as launch tokens it holds.
    /// CREATOR never buys in these specs.
    function _creatorProceedsFromBagwork() internal view override returns (uint256) {
        return token.balanceOf(CREATOR);
    }

    /// Every leg of the venue's 1.30%: the creator's and treasury's pull
    /// balances on the curve plus the two legs the curve holds to graduation,
    /// and after graduation the pool's open claims on top. Read from the venue.
    function _platformFeeCollected() internal view override returns (uint256 fee) {
        (,,,,,,, uint256 lpRes, uint256 protoRes,,,,,,,,,) = curve.markets(address(token));
        fee = curve.claimable(CREATOR) + curve.claimable(TREASURY) + lpRes + protoRes;
        if (_graduated()) fee += pool.totalClaimable();
    }

    function _graduate() internal override {
        require(!_graduated(), "binding: already graduated");

        // Cross the threshold as the venue: see the contract docblock. The
        // probe returns the refund a huge send would get back; sending exactly
        // the executed amount means no refund and no reverting _send.
        (,,, uint256 refund) = lens.quoteBuy(address(token), CROSSING_PROBE);
        uint256 crossing = CROSSING_PROBE - refund;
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
        require(pool.seeded(), "binding: the pool did not take the seed");
    }

    function _graduated() internal view override returns (bool) {
        return address(pool) != address(0);
    }

    function _venue() internal view override returns (address) {
        return _graduated() ? address(pool) : address(curve);
    }

    /* ── Helpers ─────────────────────────────────────────────────────────── */

    function _spotPriceE18() internal view returns (uint256) {
        uint256 q;
        uint256 t;
        if (_graduated()) {
            q = pool.reserveQuote();
            t = pool.reserveToken();
        } else {
            (q, t) = curve.curveSpot(address(token));
        }
        return (q * 1e18) / t;
    }
}
